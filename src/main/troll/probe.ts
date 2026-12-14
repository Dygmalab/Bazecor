/* eslint-disable no-console */
/* Troll probe: measures the sleeve from a terminal, outside Bazecor.
 *
 *   yarn troll-probe [--devices 16,17] [--margin 0.1] [--no-drive]
 *
 * Captures the two sensor mice (Interception on Windows, IOKit on macOS;
 * Bazecor must not be running the Troll at the same time), drives the cursor with the same
 * tracker and mapper as Bazecor, and prints a live line with each sensor's raw
 * counts, the fused position and where the cursor is.
 *
 * Keys while it runs:
 *   t  the sleeve is against the TOP stop now
 *   b  the sleeve is against the BOTTOM stop now
 *   z  zero the raw counters
 *   q  quit and print the summary (Ctrl+C too)
 *
 * Each t/b mark checks that the cursor really is on the edge and, between
 * marks, measures the pass length per sensor and fused, which is what shows
 * lost counts. Every report is also written to a CSV in the temp folder.
 *
 * macOS: the terminal app needs Input Monitoring (to read the sensors) and
 * Accessibility (to move the cursor as real events) in System Settings →
 * Privacy & Security. */
import fs from "fs";
import os from "os";
import path from "path";
import readline from "readline";
import type { TrollHost } from "./host";
import { DEFAULT_EDGE_MARGIN, SensorFusion, SleeveTracker, toSleeveAxes } from "./tracker";
import { columnSpans, mapCursor, positionToY, yToPosition } from "./mapper";
import { SensorConfig, SleeveMotion, TrollCalibration } from "./types";

interface Settings {
  dllPath?: string;
  devices?: { device: number; hardwareId: string }[];
  calibration?: TrollCalibration;
  gainX?: number;
  edgeMargin?: number;
}

const args = process.argv.slice(2);
const arg = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

// Bazecor's userData folder, where it keeps troll.json.
const userData =
  process.platform === "darwin"
    ? path.join(os.homedir(), "Library", "Application Support", "Bazecor")
    : path.join(process.env.APPDATA ?? "", "Bazecor");
const settingsPath = path.join(userData, "troll.json");
const settings: Settings = fs.existsSync(settingsPath) ? JSON.parse(fs.readFileSync(settingsPath, "utf8")) : {};

/* eslint-disable global-require, @typescript-eslint/no-var-requires */
const createHost = (): TrollHost => {
  if (process.platform === "darwin") {
    const { createMacHost } = require("./mac/host");
    const mac = createMacHost();
    const permissions = mac.permissions();
    console.log(
      `Input Monitoring: ${permissions.inputMonitoring ? "yes" : "NO"} · Accessibility: ${permissions.accessibility ? "yes" : "NO"}`,
    );
    if (!permissions.inputMonitoring || !permissions.accessibility) {
      console.log("  Allow this terminal app in System Settings → Privacy & Security, then reopen the terminal.");
    }
    return mac;
  }
  const dllPath = arg("--dll") ?? settings.dllPath;
  if (!dllPath) {
    console.error("No interception.dll: pass --dll <path> or choose it once in Bazecor's Troll page.");
    process.exit(1);
  }
  const { createWindowsHost } = require("./windows/host");
  return createWindowsHost(dllPath);
};
/* eslint-enable global-require, @typescript-eslint/no-var-requires */

const host = createHost();
const mice = host.listMice();
console.log("Mice:");
mice.forEach(m => console.log(`  #${m.device}  ${m.label}  ${m.hardwareId}`));

const devicesArg = arg("--devices");
const devices = devicesArg
  ? devicesArg.split(",").map(Number)
  : (settings.devices ?? []).map(d => d.device).filter(d => mice.some(m => m.device === d));
if (devices.length === 0) {
  console.error("No sensor devices: pass --devices <n>,<n> (numbers from the list above).");
  process.exit(1);
}

// Without a calibration, assume both sensors slide on +Y: raw counts are still
// meaningful, only the fused position and the cursor need the real one.
const fallbackSensor: SensorConfig = { slideAxis: "y", slideSign: 1, rotateSign: 1, scale: 1 };
const calibration: TrollCalibration = settings.calibration ?? {
  travel: 1000,
  sensors: devices.map(() => ({ ...fallbackSensor })),
};
const drive = !args.includes("--no-drive") && Boolean(settings.calibration);
const gainX = settings.gainX ?? 1;

console.log(`\nSensors: ${devices.map((d, i) => `S${i + 1}=#${d}`).join("  ")}`);
console.log(`Calibration: travel ${calibration.travel.toFixed(0)} counts, ${JSON.stringify(calibration.sensors)}`);
console.log(drive ? "Driving the cursor like Bazecor does." : "Not driving the cursor (--no-drive or no calibration).");
console.log("Keys: t = at TOP stop · b = at BOTTOM stop · z = zero counters · q = quit\n");

const monitors = host.getMonitors();
console.log(`Monitors: ${monitors.map(m => `${m.width}x${m.height}@(${m.x},${m.y})`).join("  ")}\n`);

// --- state ---------------------------------------------------------------
const start = host.getCursorPos();
const edgeMargin = arg("--margin") !== undefined ? Number(arg("--margin")) : (settings.edgeMargin ?? DEFAULT_EDGE_MARGIN);
console.log(`Edge margin: ${Math.round(edgeMargin * 100)}% at each end\n`);
const tracker = new SleeveTracker(calibration, edgeMargin, yToPosition(columnSpans(monitors, start.x), start.y));
const fusion = new SensorFusion(calibration.sensors); // unclamped, to measure passes
let fused = 0;
let fracX = 0;
const slideSum = devices.map(() => 0); // raw slide counts per sensor (signed, calibrated direction)
const rawSum = devices.map(() => ({ x: 0, y: 0 }));
const reports = devices.map(() => 0);
const lastT = devices.map(() => Number.NEGATIVE_INFINITY);
const maxGap = devices.map(() => 0);
const overlap = devices.map(() => 0); // |slide| while the other sensor also reports
const t0 = performance.now();

const csvPath = path.join(os.tmpdir(), `troll-probe-${new Date().toISOString().replace(/[:.]/g, "-")}.csv`);
const csv = fs.createWriteStream(csvPath);
csv.write("t_ms,sensor,dx,dy,slide,fused,position,cursor_x,cursor_y,mark\n");

interface Mark {
  kind: "top" | "bottom";
  fused: number;
  slide: number[];
  position: number;
  cursorY: number;
  expectedY: number;
}
const marks: Mark[] = [];

/** Moves the cursor for a closed fusion window, like Bazecor does. */
const applyMotion = (motion: SleeveMotion | null) => {
  const cursor = host.getCursorPos();
  if (!drive || !motion) return cursor;
  fracX += motion.rotate * gainX;
  const stepX = Math.trunc(fracX);
  fracX -= stepX;
  const target = mapCursor(monitors, cursor.x, cursor.x + stepX, motion.position);
  host.setCursorPos(target.x, target.y);
  return target;
};

const onMotion = (device: number, dx: number, dy: number) => {
  const s = devices.indexOf(device);
  if (s < 0) return;
  const stroke = { x: dx, y: dy };
  const t = performance.now() - t0;
  const config = calibration.sensors[s] ?? fallbackSensor;
  const { slide } = toSleeveAxes(config, stroke.x, stroke.y);

  if (reports[s] > 0) maxGap[s] = Math.max(maxGap[s], t - lastT[s]);
  reports[s] += 1;
  rawSum[s].x += stroke.x;
  rawSum[s].y += stroke.y;
  slideSum[s] += slide;
  if (lastT.some((lt, i) => i !== s && t - lt < 30)) overlap[s] += Math.abs(slide);
  lastT[s] = t;

  fused += fusion.feed({ sensor: s, dx: stroke.x, dy: stroke.y, t })?.slide ?? 0;
  const cursor = applyMotion(tracker.feed({ sensor: s, dx: stroke.x, dy: stroke.y, t }));
  csv.write(
    `${t.toFixed(1)},${s + 1},${stroke.x},${stroke.y},${slide},${fused},${tracker.getPosition().toFixed(4)},${cursor.x},${cursor.y},\n`,
  );
};

try {
  host.capture(devices, onMotion, "seize");
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}
// Close the last fusion window when the sleeve stops (no report follows it).
const flushTimer = setInterval(() => {
  const now = performance.now() - t0;
  fused += fusion.flush(now)?.slide ?? 0;
  applyMotion(tracker.flush(now));
}, 4);

// --- output --------------------------------------------------------------
const pad = (v: number | string, n: number) => String(v).padStart(n);

const liveLine = () => {
  const cursor = host.getCursorPos();
  const sensors = devices.map((_d, i) => `S${i + 1} ${pad(slideSum[i], 6)} (${pad(reports[i], 5)} rep)`).join(" | ");
  return `${sensors} | fused ${pad(Math.round(fused), 6)} | pos ${tracker.getPosition().toFixed(3)} | cursor ${pad(
    cursor.x,
    5,
  )},${pad(cursor.y, 5)}`;
};

const timer = setInterval(() => process.stdout.write(`\r${liveLine()}   `), 50);

const mark = (kind: "top" | "bottom") => {
  const cursor = host.getCursorPos();
  const spans = columnSpans(monitors, cursor.x);
  const expectedY = positionToY(spans, kind === "top" ? 0 : 1);
  const m: Mark = { kind, fused, slide: [...slideSum], position: tracker.getPosition(), cursorY: cursor.y, expectedY };
  const prev = marks[marks.length - 1];
  marks.push(m);
  csv.write(`${(performance.now() - t0).toFixed(1)},,,,,${fused},${m.position.toFixed(4)},${cursor.x},${cursor.y},${kind}\n`);

  const edgeOk = cursor.y === expectedY;
  let line = `\n[${kind.toUpperCase()}] cursor y=${cursor.y} (edge ${expectedY}) ${edgeOk ? "OK" : `OFF by ${cursor.y - expectedY}px`}`;
  line += ` · tracker pos ${m.position.toFixed(3)}`;
  if (reports.every(r => r === 0)) {
    line += "\n       WARNING: no reports from the sensors. Is the Troll running in Bazecor? Stop it (or close Bazecor).";
  }
  if (prev && prev.kind !== kind) {
    const passFused = Math.abs(m.fused - prev.fused);
    const passSensors = m.slide.map((v, i) => Math.abs(v - prev.slide[i]));
    line += `\n       pass ${prev.kind}→${kind}: fused ${passFused.toFixed(0)} (calibrated ${calibration.travel.toFixed(
      0,
    )}, ${((passFused / calibration.travel) * 100).toFixed(0)}%) · ${passSensors
      .map((v, i) => `S${i + 1} ${v.toFixed(0)}`)
      .join(" · ")}`;
  }
  console.log(line);
};

const summary = () => {
  console.log("\n\n===== Summary =====");
  devices.forEach((d, i) => {
    const secs = (performance.now() - t0) / 1000;
    console.log(
      `S${i + 1} (#${d}): ${reports[i]} reports (${(reports[i] / secs).toFixed(0)}/s avg), max gap ${maxGap[i].toFixed(
        0,
      )} ms, raw Σx=${rawSum[i].x} Σy=${rawSum[i].y}`,
    );
  });
  if (overlap.every(v => v > 50)) {
    console.log(
      `Overlap counts S1/S2: ${overlap[0]} / ${overlap[1]} → scale ratio S2÷S1 = ${(overlap[1] / overlap[0]).toFixed(3)}`,
    );
  }
  const passes: number[] = [];
  for (let i = 1; i < marks.length; i += 1) {
    if (marks[i].kind !== marks[i - 1].kind) passes.push(Math.abs(marks[i].fused - marks[i - 1].fused));
  }
  if (passes.length) {
    const mean = passes.reduce((a, b) => a + b, 0) / passes.length;
    const sd = Math.sqrt(passes.reduce((a, b) => a + (b - mean) ** 2, 0) / passes.length);
    console.log(
      `Passes (fused): ${passes.map(p => p.toFixed(0)).join(", ")} · mean ${mean.toFixed(0)} · sd ${sd.toFixed(
        0,
      )} (${((sd / mean) * 100).toFixed(1)}%) · calibrated ${calibration.travel.toFixed(0)}`,
    );
  }
  const off = marks.filter(m => m.cursorY !== m.expectedY);
  console.log(`Stop marks with the cursor off the edge: ${off.length} of ${marks.length}`);
  console.log(`CSV: ${csvPath}`);
};

let quitting = false;
const quit = () => {
  if (quitting) return;
  quitting = true;
  clearInterval(timer);
  clearInterval(flushTimer);
  host.release();
  summary();
  csv.end(() => {
    host.dispose();
    process.exit(0);
  });
};

readline.emitKeypressEvents(process.stdin);
if (process.stdin.isTTY) process.stdin.setRawMode(true);
process.stdin.on("keypress", (_s, key) => {
  if (!key) return;
  if (key.name === "q" || (key.ctrl && key.name === "c")) quit();
  else if (key.name === "t") mark("top");
  else if (key.name === "b") mark("bottom");
  else if (key.name === "z") {
    slideSum.fill(0);
    fused = 0;
    console.log("\n[zeroed]");
  }
});
process.on("SIGINT", quit);
process.on("uncaughtException", e => {
  console.error("\n", e);
  quit();
});
