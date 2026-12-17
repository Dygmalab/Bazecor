/* Tracking Roll (Troll) prototype service.
 *
 * Runs in the main process. Owns the OS host (Interception on Windows, IOKit
 * and CoreGraphics on macOS, see host.ts), the calibration, the sleeve tracker
 * and the cursor output, and reports to the Troll page through "troll-state"
 * and "troll-live". */
import path from "path";
import fs from "fs";
import { app, screen, shell, systemPreferences } from "electron";
import ElectronStore from "electron-store";
import log from "electron-log/main";
import sendToRenderer from "../utils/sendToRenderer";
import { CalibrationSession } from "./calibration";
import { DEFAULT_EDGE_MARGIN, SleeveTracker } from "./tracker";
import { AutoLayer, AutoLayerConfig, DEFAULT_AUTO_LAYER } from "./autoLayer";
import { DEFAULT_SCROLL, SCROLL_KEYS, ScrollConfig, ScrollMode } from "./scrollMode";
import { DEFAULT_FREEZE, FreezeConfig } from "./freezeKey";
import { columnSpans, mapCursor, yToPosition } from "./mapper";
import { Rect, SleeveMotion, TrollCalibration, TrollLive, TrollMouse, TrollState, TrollMode } from "./types";
import type { CaptureMode, MotionHandler, TrollHost, TrollPermissions } from "./host";
import type { MacHost } from "./mac/host";
import { requestInputMonitoringAccess } from "../../lens/main/macos-permissions";

interface TrollSettings {
  dllPath?: string;
  devices: { device: number; hardwareId: string }[];
  calibration?: TrollCalibration;
  gainX: number;
  /** Share of the travel at each end that already counts as the edge (0–0.3). */
  edgeMargin: number;
  autoLayer: AutoLayerConfig;
  scroll: ScrollConfig;
  freeze: FreezeConfig;
}

const DEFAULT_GAIN_X = 1;

const LIVE_INTERVAL_MS = 33;
const IDENTIFY_TIMEOUT_MS = 60_000;
const FLUSH_INTERVAL_MS = 4;
const AUTO_LAYER_TICK_MS = 50;
const AUTO_LAYER_TEST_MS = 10_000;

const SUPPORTED = process.platform === "win32" || process.platform === "darwin";

const PERMISSION_SETTINGS: Record<keyof TrollPermissions, string> = {
  inputMonitoring: "x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent",
  accessibility: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility",
};

/** Diagnostic line for the auto-layer (goes to main.log). */
function diag(message: string) {
  log.info(`[Troll] ${message}`);
}

class TrollService {
  private readonly store = new ElectronStore<TrollSettings>({
    name: "troll",
    defaults: {
      devices: [],
      gainX: DEFAULT_GAIN_X,
      edgeMargin: DEFAULT_EDGE_MARGIN,
      autoLayer: DEFAULT_AUTO_LAYER,
      scroll: DEFAULT_SCROLL,
      freeze: DEFAULT_FREEZE,
    },
  });

  /** Scroll key held (or tapped): the sleeve's rotation scrolls instead of moving the cursor sideways. */
  private readonly scrollMode = new ScrollMode();

  /** Freeze key held: the sleeve doesn't move the cursor. */
  private frozen = false;

  /** The keys polled while running, cached: the store reads the disk. */
  private keys: { scroll: string; freeze: string } = { scroll: DEFAULT_SCROLL.key, freeze: DEFAULT_FREEZE.key };

  /** Turns a keyboard layer on while the sleeve moves; the renderer sends the commands. */
  private readonly autoLayer = new AutoLayer({ ...DEFAULT_AUTO_LAYER, ...this.store.get("autoLayer") }, change =>
    this.setLayer(change.active, change.layer, "sleeve"),
  );

  private autoLayerActive = false;

  private autoLayerTimer: NodeJS.Timeout | null = null;

  /** "Test layer": the layer turned on by hand for a few seconds, without the Troll. */
  private testTimer: NodeJS.Timeout | null = null;

  /** For the diagnostic log: when the layer went on, the last sleeve motion, the button state. */
  private layerOnAt = 0;

  private lastMotionAt = 0;

  private buttonWasDown = false;

  private host: TrollHost | null = null;

  /** Set on macOS only. */
  private macHost: MacHost | null = null;

  private error: string | null = null;

  /** Why the last capture failed (macOS refusing the sensor, …). */
  private captureError: string | null = null;

  private dllPath: string | null = null;

  private mice: TrollMouse[] = [];

  private selected: number[] = [];

  private mode: TrollMode = "idle";

  private session: CalibrationSession | null = null;

  private calibrationError: string | null = null;

  private tracker: SleeveTracker | null = null;

  private monitors: Rect[] = [];

  private fracX = 0;

  private activity: Record<number, number> = {};

  private liveTimer: NodeJS.Timeout | null = null;

  private identifyTimer: NodeJS.Timeout | null = null;

  private flushTimer: NodeJS.Timeout | null = null;

  private initialized = false;

  init() {
    if (this.initialized) return;
    this.initialized = true;
    if (!SUPPORTED) return;
    const refresh = () => this.refreshMonitors();
    screen.on("display-added", refresh);
    screen.on("display-removed", refresh);
    screen.on("display-metrics-changed", refresh);
    this.loadBackend();
  }

  getState(): TrollState {
    return {
      supported: SUPPORTED,
      platform: process.platform,
      error: SUPPORTED ? this.error : "The Troll prototype runs on Windows and macOS only.",
      captureError: this.captureError,
      permissions: this.macHost?.permissions() ?? null,
      dllPath: this.dllPath,
      mice: this.mice,
      selected: this.selected,
      calibration: this.store.get("calibration") ?? null,
      gainX: this.store.get("gainX"),
      edgeMargin: this.store.get("edgeMargin"),
      autoLayer: { ...DEFAULT_AUTO_LAYER, ...this.store.get("autoLayer") },
      autoLayerActive: this.autoLayerActive,
      scroll: this.scrollConfig(),
      scrollActive: this.scrollMode.active,
      freeze: this.freezeConfig(),
      freezeActive: this.frozen,
      mode: this.mode,
      calibrationStep: this.session ? this.session.step : null,
      calibrationError: this.calibrationError,
    };
  }

  setDllPath(dllPath: string) {
    this.store.set("dllPath", dllPath);
    this.reloadHost();
  }

  /** macOS: asks for a permission (system prompt) and opens its settings pane. */
  async requestPermission(kind: keyof TrollPermissions) {
    if (process.platform !== "darwin") return;
    if (kind === "inputMonitoring") await requestInputMonitoringAccess();
    else systemPreferences.isTrustedAccessibilityClient(true);
    if (!this.macHost?.permissions()[kind]) await shell.openExternal(PERMISSION_SETTINGS[kind]);
    this.reloadHost();
  }

  /** Reopens the host: after choosing another dll, or a permission change. */
  reloadHost() {
    this.stopAll();
    this.host?.dispose();
    this.host = null;
    this.macHost = null;
    this.loadBackend();
  }

  refreshMice() {
    if (!this.host) return;
    this.mice = this.host.listMice();
    this.restoreSelection();
    this.emitState();
  }

  setDevices(devices: number[]) {
    this.stopAll();
    this.selected = devices.filter(d => this.mice.some(m => m.device === d));
    this.store.set(
      "devices",
      this.selected.map(device => ({ device, hardwareId: this.mice.find(m => m.device === device)?.hardwareId ?? "" })),
    );
    this.emitState();
  }

  setScroll(change: Partial<ScrollConfig>) {
    const next = { ...this.scrollConfig(), ...change };
    if (!SCROLL_KEYS.includes(next.key) || next.key === this.freezeConfig().key || !(next.speed > 0 && next.speed <= 20)) return;
    this.store.set("scroll", next);
    this.keys.scroll = next.key;
    this.emitState();
  }

  setFreeze(change: Partial<FreezeConfig>) {
    const next = { ...this.freezeConfig(), ...change };
    if (!SCROLL_KEYS.includes(next.key) || next.key === this.scrollConfig().key) return;
    this.store.set("freeze", next);
    this.keys.freeze = next.key;
    this.emitState();
  }

  private freezeConfig(): FreezeConfig {
    return { ...DEFAULT_FREEZE, ...this.store.get("freeze") };
  }

  private scrollConfig(): ScrollConfig {
    return { ...DEFAULT_SCROLL, ...this.store.get("scroll") };
  }

  setGain(gainX: number) {
    if (!Number.isFinite(gainX) || gainX <= 0) return;
    this.store.set("gainX", gainX);
    this.emitState();
  }

  setAutoLayer(change: Partial<AutoLayerConfig>) {
    const next = { ...DEFAULT_AUTO_LAYER, ...this.store.get("autoLayer"), ...change };
    const valid =
      Number.isInteger(next.layer) &&
      next.layer >= 0 &&
      next.layer < 32 &&
      next.threshold > 0 &&
      next.windowMs > 0 &&
      next.idleMs > 0;
    if (!valid) return;
    this.store.set("autoLayer", next);
    this.autoLayer.setConfig(next);
    this.emitState();
  }

  setEdgeMargin(edgeMargin: number) {
    if (!Number.isFinite(edgeMargin) || edgeMargin < 0 || edgeMargin > 0.3) return;
    this.store.set("edgeMargin", edgeMargin);
    const calibration = this.store.get("calibration");
    if (this.tracker && calibration) this.tracker.setCalibration(calibration, edgeMargin);
    this.emitState();
  }

  /** Watches every mouse without blocking it, to show which one is which. */
  startIdentify() {
    if (!this.host) return;
    this.stopAll();
    this.refreshMice();
    if (
      !this.capture(
        this.mice.map(m => m.device),
        (device, dx, dy) => this.countActivity(device, dx, dy),
        "observe",
      )
    )
      return;
    this.mode = "identify";
    this.startLive();
    // Every mouse goes through Bazecor while identifying; never leave it that way.
    this.identifyTimer = setTimeout(() => {
      if (this.mode === "identify") this.stopAll();
    }, IDENTIFY_TIMEOUT_MS);
    this.emitState();
  }

  startCalibration() {
    if (!this.host || this.selected.length === 0) return;
    this.stopAll();
    this.calibrationError = null;
    this.session = new CalibrationSession(this.selected.length);
    // Sensors are seized so the cursor stays put while the sleeve is moved.
    const captured = this.capture(
      this.selected,
      (device, dx, dy) => {
        const sensor = this.selected.indexOf(device);
        if (sensor < 0) return;
        this.countActivity(device, dx, dy);
        this.session?.add({ sensor, dx, dy, t: performance.now() });
      },
      "seize",
    );
    if (!captured) {
      this.session = null;
      return;
    }
    this.mode = "calibrating";
    this.startLive();
    this.emitState();
  }

  nextCalibrationStep() {
    if (!this.session) return;
    this.session.next();
    if (this.session.step === "done") {
      try {
        const result = this.session.finish();
        this.store.set("calibration", result.calibration);
        log.info(
          `[Troll] Calibrated: travel ${result.calibration.travel.toFixed(0)} counts ` +
            `(down ${result.travelDown.toFixed(0)}, up ${result.travelUp.toFixed(0)})`,
          result.calibration.sensors,
        );
      } catch (e) {
        this.calibrationError = (e as Error).message;
      }
      this.stopCapture();
      this.session = null;
      this.mode = "idle";
    }
    this.emitState();
  }

  start() {
    const calibration = this.store.get("calibration");
    if (!this.host || !calibration || this.selected.length === 0) return;
    this.stopAll();
    this.refreshMonitors();
    // Start from wherever the cursor is, so turning the Troll on does not jump it.
    const cursor = this.host.getCursorPos();
    const start = yToPosition(columnSpans(this.monitors, cursor.x), cursor.y);
    this.tracker = new SleeveTracker(calibration, this.store.get("edgeMargin"), start);
    this.fracX = 0;
    if (!this.capture(this.selected, (device, dx, dy) => this.onRunningMotion(device, dx, dy), "seize")) {
      this.tracker = null;
      return;
    }
    this.mode = "running";
    // The fusion closes a window on the next report; when the sleeve stops
    // there is none, so the last window is closed here.
    this.scrollMode.reset();
    this.keys = { scroll: this.scrollConfig().key, freeze: this.freezeConfig().key };
    this.flushTimer = setInterval(() => {
      this.pollFreezeKey(this.keys.freeze);
      // The scroll key is polled here, every few ms, so a tap is never missed.
      if (this.host && this.scrollMode.key(this.host.isKeyDown(this.keys.scroll), performance.now())) {
        diag(`scroll ${this.scrollMode.active ? "ON" : "OFF"}`);
        this.emitState();
      }
      this.applyMotion(this.tracker?.flush(performance.now()) ?? null);
    }, FLUSH_INTERVAL_MS);
    // Idle timeout of the auto-layer; a held mouse button (from any mouse, or
    // the keyboard's own mouse keys) keeps it on.
    this.autoLayerTimer = setInterval(() => {
      const down = this.host?.anyMouseButtonDown() ?? false;
      this.logButton(down);
      // Scrolling and freezing keep the layer on too: their keys sit on it.
      if (this.autoLayer.active) this.autoLayer.tick(performance.now(), down || this.scrollMode.active || this.frozen);
    }, AUTO_LAYER_TICK_MS);
    this.startLive();
    this.emitState();
  }

  private pollFreezeKey(key: string) {
    if (!this.host || !this.tracker) return;
    const down = this.host.isKeyDown(key);
    if (down === this.frozen) return;
    this.frozen = down;
    if (!down) {
      // The sleeve was moved while frozen: wherever it is now stands for the
      // cursor's row, so the cursor doesn't jump.
      const cursor = this.host.getCursorPos();
      this.tracker.setPosition(yToPosition(columnSpans(this.monitors, cursor.x), cursor.y));
      this.fracX = 0;
    }
    diag(`freeze ${down ? "ON" : "OFF"}`);
    this.emitState();
  }

  /** Turns the auto-layer on for a few seconds without the Troll, to try its keys. */
  testAutoLayer() {
    if (this.mode === "running" || this.autoLayerActive) return;
    const { layer } = { ...DEFAULT_AUTO_LAYER, ...this.store.get("autoLayer") };
    this.setLayer(true, layer, "test");
    this.testTimer = setInterval(() => this.logButton(this.host?.anyMouseButtonDown() ?? false), AUTO_LAYER_TICK_MS);
    setTimeout(() => this.endTest(layer), AUTO_LAYER_TEST_MS);
  }

  private endTest(layer: number) {
    if (!this.testTimer) return;
    clearInterval(this.testTimer);
    this.testTimer = null;
    this.setLayer(false, layer, "test");
  }

  /** Tells the renderer to switch the keyboard layer, and logs it with its timing. */
  private setLayer(active: boolean, layer: number, why: "sleeve" | "test") {
    const now = performance.now();
    if (active) {
      this.layerOnAt = now;
      diag(`auto-layer ON (Layer ${layer + 1}, ${why})`);
    } else {
      const idle = why === "sleeve" ? `, ${Math.round(now - this.lastMotionAt)} ms after the last sleeve motion` : "";
      diag(`auto-layer OFF (Layer ${layer + 1}, ${why}) after ${Math.round(now - this.layerOnAt)} ms${idle}`);
    }
    this.autoLayerActive = active;
    sendToRenderer("troll-autolayer", { active, layer });
    this.emitState();
  }

  /** Clicks, from any mouse or the keyboard's mouse keys, with the layer state. */
  private logButton(down: boolean) {
    if (down === this.buttonWasDown) return;
    this.buttonWasDown = down;
    diag(`mouse button ${down ? "DOWN" : "UP"} (auto-layer ${this.autoLayerActive ? "on" : "off"})`);
  }

  stopAll() {
    if (this.testTimer) this.endTest(this.store.get("autoLayer").layer);
    this.stopCapture();
    this.session = null;
    this.tracker = null;
    this.mode = "idle";
    this.emitState();
  }

  dispose() {
    this.stopCapture();
    this.host?.dispose();
    this.host = null;
    this.macHost = null;
  }

  /** Starts reading the sensors; on failure tells the page why. */
  private capture(devices: number[], onMotion: MotionHandler, mode: CaptureMode): boolean {
    if (!this.host) return false;
    try {
      this.host.capture(devices, onMotion, mode);
      this.captureError = null;
      return true;
    } catch (e) {
      this.captureError = (e as Error).message;
      log.warn("[Troll] Capture failed:", this.captureError);
      this.emitState();
      return false;
    }
  }

  private onRunningMotion(device: number, dx: number, dy: number) {
    const sensor = this.selected.indexOf(device);
    if (sensor < 0 || !this.tracker) return;
    const t = performance.now();
    this.lastMotionAt = t;
    this.autoLayer.motion(dx, dy, t);
    this.applyMotion(this.tracker.feed({ sensor, dx, dy, t }));
  }

  private applyMotion(motion: SleeveMotion | null) {
    if (!motion || !this.host || this.frozen) return;
    // Rotation moves the cursor relative to wherever it is (another mouse may
    // have moved it); sub-pixel remainders are carried over. With the scroll key
    // it scrolls instead; the slide keeps placing the cursor, so the absolute
    // position is never lost.
    let stepX = 0;
    if (this.scrollMode.active) {
      const pixels = this.scrollMode.scroll(motion.rotate, this.scrollConfig());
      if (pixels !== 0) this.host.scroll(pixels);
    } else {
      this.fracX += motion.rotate * this.store.get("gainX");
      stepX = Math.trunc(this.fracX);
      this.fracX -= stepX;
    }
    const cursor = this.host.getCursorPos();
    const target = mapCursor(this.monitors, cursor.x, cursor.x + stepX, motion.position);
    this.host.setCursorPos(target.x, target.y);
  }

  private countActivity(device: number, dx: number, dy: number) {
    this.activity[device] = (this.activity[device] ?? 0) + Math.abs(dx) + Math.abs(dy);
  }

  private stopCapture() {
    this.host?.release();
    if (this.identifyTimer) clearTimeout(this.identifyTimer);
    this.identifyTimer = null;
    if (this.liveTimer) clearInterval(this.liveTimer);
    this.liveTimer = null;
    if (this.flushTimer) clearInterval(this.flushTimer);
    this.flushTimer = null;
    if (this.autoLayerTimer) clearInterval(this.autoLayerTimer);
    this.autoLayerTimer = null;
    // Never leave the keyboard on the auto-layer once the Troll stops.
    this.autoLayer.stop();
    this.scrollMode.reset();
    this.frozen = false;
    this.activity = {};
  }

  private startLive() {
    if (this.liveTimer) return;
    this.liveTimer = setInterval(() => {
      const live: TrollLive = { position: this.tracker?.getPosition() ?? null, activity: this.activity };
      this.activity = {};
      sendToRenderer("troll-live", live);
    }, LIVE_INTERVAL_MS);
  }

  private refreshMonitors() {
    if (!this.host) return;
    try {
      this.monitors = this.host.getMonitors();
      log.info(`[Troll] Monitors: ${this.monitors.map(m => `${m.width}x${m.height}@(${m.x},${m.y})`).join(" ")}`);
    } catch (e) {
      log.warn("[Troll] Could not read the monitor layout", e);
    }
  }

  private restoreSelection() {
    const saved = this.store.get("devices");
    const used = new Set<number>();
    this.selected = saved
      .map(({ device, hardwareId }) => {
        // Same device number and id first; else any unused mouse with that id
        // (device numbers can change after a reboot or reconnect).
        const exact = this.mice.find(m => m.device === device && m.hardwareId === hardwareId && !used.has(m.device));
        const match = exact ?? this.mice.find(m => m.hardwareId === hardwareId && !used.has(m.device));
        if (match) used.add(match.device);
        return match?.device;
      })
      .filter((d): d is number => d !== undefined);
  }

  private candidateDllPaths(): string[] {
    const saved = this.store.get("dllPath");
    return [
      saved,
      process.env.TROLL_INTERCEPTION_DLL,
      path.join(app.getPath("userData"), "interception.dll"),
      path.join(process.resourcesPath ?? "", "interception.dll"),
      "C:\\Interception\\library\\x64\\interception.dll",
    ].filter((p): p is string => Boolean(p));
  }

  private loadBackend() {
    if (process.platform === "darwin") this.loadMacHost();
    else this.loadWindowsHost();
    if (this.host) {
      this.refreshMonitors();
      this.refreshMice();
    }
    this.emitState();
  }

  private loadWindowsHost() {
    this.dllPath = this.candidateDllPaths().find(p => fs.existsSync(p)) ?? null;
    if (!this.dllPath) {
      this.error =
        "interception.dll was not found. Install the Interception driver and choose its interception.dll (library\\x64).";
      return;
    }
    try {
      // Loaded lazily so each OS only touches its own libraries.
      // eslint-disable-next-line global-require, @typescript-eslint/no-var-requires
      const { createWindowsHost } = require("./windows/host");
      this.host = createWindowsHost(this.dllPath) as TrollHost;
      this.error = null;
      log.info(`[Troll] Interception loaded from ${this.dllPath}`);
    } catch (e) {
      this.host = null;
      this.error = (e as Error).message;
      log.warn("[Troll] Backend unavailable:", this.error);
    }
  }

  private loadMacHost() {
    try {
      // eslint-disable-next-line global-require, @typescript-eslint/no-var-requires
      const { createMacHost } = require("./mac/host");
      this.macHost = createMacHost() as MacHost;
      this.host = this.macHost;
      const permissions = this.macHost.permissions();
      this.error = permissions.inputMonitoring
        ? null
        : "Bazecor can't read the sensors yet: allow it in System Settings → Privacy & Security → Input Monitoring, then quit and reopen Bazecor.";
      log.info("[Troll] macOS host loaded", permissions);
    } catch (e) {
      this.host = null;
      this.macHost = null;
      this.error = (e as Error).message;
      log.warn("[Troll] Backend unavailable:", this.error);
    }
  }

  private emitState() {
    sendToRenderer("troll-state", this.getState());
  }
}

const trollService = new TrollService();
export default trollService;
