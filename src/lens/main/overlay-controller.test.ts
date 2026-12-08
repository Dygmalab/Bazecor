import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { OVERLAY_EVENT_TAP } from "../shared/constants";
import type { KeyboardModel } from "../shared/types";

// The controller's collaborators, reduced to the state its gestures read and
// change: whether the overlay window exists, whether it is on screen, what the
// user's remembered choice is, and whether "Show on layer change" is on.
const fake = vi.hoisted(() => ({
  hid: null as { emit(event: string, payload: unknown): boolean } | null,
  alive: false,
  visible: false,
  rememberedShown: false,
  autoShow: true,
}));

const AUTO_SHOW_DURATION_MS = 3000;
const DEFAULT_LAYER = 0;
const LENS_KEY_LAYER = 4;

vi.mock("electron", () => ({ dialog: {}, shell: {}, powerMonitor: { on: vi.fn() } }));

vi.mock("electron-log/main", () => ({
  default: { info: vi.fn(), verbose: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock("./raw-hid-listener", async () => {
  const { EventEmitter } = await import("events");
  class RawHidListener extends EventEmitter {
    startWithRetry = vi.fn();

    stop = vi.fn();

    rescan = vi.fn();

    resume = vi.fn();

    suspend = vi.fn();

    release = vi.fn();

    getActiveProduct = vi.fn((): string | null => null);

    constructor() {
      super();
      fake.hid = this;
    }
  }
  return { RawHidListener };
});

vi.mock("./macos-permissions", () => ({
  getInputMonitoringStatus: vi.fn(async () => "authorized"),
  requestInputMonitoringAccess: vi.fn(),
}));

vi.mock("./lens-settings", () => ({
  getAllLensKeyboards: () => ({ Defy: { product: "Defy" } }),
  getLastOverlayShown: () => fake.rememberedShown,
  getLensKeyboard: () => ({ product: "Defy" }),
  getLensSettings: () => ({ overlayAutoShow: fake.autoShow, overlayAutoShowDuration: AUTO_SHOW_DURATION_MS }),
  hasAnyLensKeyboard: () => true,
  setLastOverlayShown: (shown: boolean) => {
    fake.rememberedShown = shown;
  },
  setLensSettings: vi.fn(),
}));

vi.mock("./backup-reader", () => ({
  readLatestModel: (): KeyboardModel => ({
    product: "Defy",
    keymap: [],
    palette: [],
    colormap: [],
    defaultLayer: DEFAULT_LAYER,
    superkeys: [],
    superkeyNames: [],
    macroNames: [],
    layerNames: [],
    combos: [],
  }),
}));

vi.mock("./overlay-window", () => ({
  applyAspectRatioFor: vi.fn(),
  applyOpacityLive: vi.fn(),
  applyResizeModeLive: vi.fn(),
  broadcastSettings: vi.fn(),
  broadcastState: vi.fn(),
  createOverlayWindow: vi.fn((onReady: () => void, showOnStart: boolean) => {
    fake.alive = true;
    fake.visible = showOnStart;
    onReady();
  }),
  destroyOverlayWindow: vi.fn(() => {
    fake.alive = false;
    fake.visible = false;
  }),
  hideOverlay: vi.fn(() => {
    fake.visible = false;
  }),
  isOverlayVisible: () => fake.visible,
  overlayAlive: () => fake.alive,
  pushActiveLayer: vi.fn(),
  pushModel: vi.fn(),
  pushState: vi.fn(),
  showOverlay: vi.fn(() => {
    fake.visible = true;
  }),
  stopFade: vi.fn(),
}));

/** A freshly enabled controller with the overlay hidden, as after a normal start. */
async function startLens() {
  vi.resetModules();
  const { overlayController } = await import("./overlay-controller");
  const { showOverlay } = await import("./overlay-window");
  overlayController.enable();
  return { overlayController, showOverlay: vi.mocked(showOverlay) };
}

const changeLayer = (layer: number) => fake.hid?.emit("layer-change", { layer });
const tapLensKey = () => fake.hid?.emit("overlay", { eventType: OVERLAY_EVENT_TAP });

describe("Lens key that lives on a layer", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    Object.assign(fake, { hid: null, alive: false, visible: false, rememberedShown: false, autoShow: true });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test("a tap keeps the overlay that the layer change put up", async () => {
    const { showOverlay } = await startLens();

    changeLayer(LENS_KEY_LAYER);
    expect(fake.visible).toBe(true);

    tapLensKey();
    expect(fake.visible).toBe(true);
    expect(fake.rememberedShown).toBe(true);
    // Kept, not shown a second time: a second show would restart the fade-in.
    expect(showOverlay).toHaveBeenCalledTimes(1);

    // Neither letting go of the layer key nor the auto-hide timeout removes it.
    changeLayer(DEFAULT_LAYER);
    vi.advanceTimersByTime(AUTO_SHOW_DURATION_MS * 2);
    expect(fake.visible).toBe(true);
  });

  test("the next tap hides it again", async () => {
    await startLens();
    changeLayer(LENS_KEY_LAYER);
    tapLensKey();
    changeLayer(DEFAULT_LAYER);

    changeLayer(LENS_KEY_LAYER);
    tapLensKey();
    expect(fake.visible).toBe(false);
    expect(fake.rememberedShown).toBe(false);

    changeLayer(DEFAULT_LAYER);
    expect(fake.visible).toBe(false);
  });

  test("the tray toggle follows the same rule as the tap", async () => {
    const { overlayController } = await startLens();

    changeLayer(LENS_KEY_LAYER);
    overlayController.toggleOverlay();
    changeLayer(DEFAULT_LAYER);
    expect(fake.visible).toBe(true);
    expect(fake.rememberedShown).toBe(true);

    overlayController.toggleOverlay();
    expect(fake.visible).toBe(false);
    expect(fake.rememberedShown).toBe(false);
  });

  test("a layer change on its own still shows the overlay only while the layer is held", async () => {
    await startLens();

    changeLayer(LENS_KEY_LAYER);
    expect(fake.visible).toBe(true);
    changeLayer(DEFAULT_LAYER);
    expect(fake.visible).toBe(false);

    // A layer that never comes back (a lock, not a hold) times out instead.
    changeLayer(LENS_KEY_LAYER);
    vi.advanceTimersByTime(AUTO_SHOW_DURATION_MS);
    expect(fake.visible).toBe(false);
    expect(fake.rememberedShown).toBe(false);
  });

  test("with Show on layer change off, a tap toggles what is on screen", async () => {
    fake.autoShow = false;
    await startLens();

    changeLayer(LENS_KEY_LAYER);
    expect(fake.visible).toBe(false);
    tapLensKey();
    changeLayer(DEFAULT_LAYER);
    expect(fake.visible).toBe(true);
    expect(fake.rememberedShown).toBe(true);

    changeLayer(LENS_KEY_LAYER);
    tapLensKey();
    expect(fake.visible).toBe(false);
  });
});
