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
  // The products there is a backup to draw. With more than one, which of them
  // to draw is not known until a keyboard has been found.
  keyboards: ["Defy"],
  // Holds the overlay window's "ready" back, as a page that is still loading
  // does; finishLoading() then lets it through.
  slowWindow: false,
  finishLoading: null as (() => void) | null,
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
  getAllLensKeyboards: () => Object.fromEntries(fake.keyboards.map(product => [product, { product }])),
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
    const ready = () => {
      fake.visible = showOnStart;
      onReady();
    };
    if (fake.slowWindow) fake.finishLoading = ready;
    else ready();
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
  const { showOverlay, hideOverlay, pushActiveLayer } = await import("./overlay-window");
  overlayController.enable();
  // The mocked window module outlives a test, and starting up already tells the
  // renderer the resting layer; the tests are about what happens after that.
  [showOverlay, hideOverlay, pushActiveLayer].forEach(mock => vi.mocked(mock).mockClear());
  return {
    overlayController,
    showOverlay: vi.mocked(showOverlay),
    hideOverlay: vi.mocked(hideOverlay),
    pushActiveLayer: vi.mocked(pushActiveLayer),
  };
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

describe("Letting go of the layer the overlay came up for", () => {
  const HELD_LAYER = 2;

  beforeEach(() => {
    vi.useFakeTimers();
    Object.assign(fake, { hid: null, alive: false, visible: false, rememberedShown: false, autoShow: true });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test("the overlay fades out on the layer that was held, and gets the new one with the hide", async () => {
    const { hideOverlay, pushActiveLayer } = await startLens();

    changeLayer(HELD_LAYER);
    expect(pushActiveLayer.mock.calls).toEqual([[HELD_LAYER]]);

    changeLayer(DEFAULT_LAYER);
    // Not sent ahead of the fade, which would repaint the overlay mid-fade...
    expect(pushActiveLayer.mock.calls).toEqual([[HELD_LAYER]]);
    // ...but passed along with the hide, to be sent once the fade is done.
    expect(hideOverlay.mock.calls).toEqual([[DEFAULT_LAYER]]);
  });

  test("an overlay the user put up follows the keyboard straight away", async () => {
    const { hideOverlay, pushActiveLayer } = await startLens();
    tapLensKey();
    expect(fake.visible).toBe(true);

    changeLayer(HELD_LAYER);
    changeLayer(DEFAULT_LAYER);

    expect(pushActiveLayer.mock.calls).toEqual([[HELD_LAYER], [DEFAULT_LAYER]]);
    expect(hideOverlay).not.toHaveBeenCalled();
    expect(fake.visible).toBe(true);
  });

  test("so does one that a tap kept after the layer change put it up", async () => {
    const { hideOverlay, pushActiveLayer } = await startLens();

    changeLayer(HELD_LAYER);
    tapLensKey();
    changeLayer(DEFAULT_LAYER);

    expect(pushActiveLayer.mock.calls).toEqual([[HELD_LAYER], [DEFAULT_LAYER]]);
    expect(hideOverlay).not.toHaveBeenCalled();
  });

  test("with the overlay hidden, the renderer is still told at once", async () => {
    fake.autoShow = false;
    const { hideOverlay, pushActiveLayer } = await startLens();

    changeLayer(HELD_LAYER);
    changeLayer(DEFAULT_LAYER);

    expect(pushActiveLayer.mock.calls).toEqual([[HELD_LAYER], [DEFAULT_LAYER]]);
    expect(hideOverlay).not.toHaveBeenCalled();
  });

  test("moving between two held layers repaints the overlay; only the return to rest waits", async () => {
    const { hideOverlay, pushActiveLayer } = await startLens();

    changeLayer(HELD_LAYER);
    changeLayer(HELD_LAYER + 1);
    changeLayer(HELD_LAYER);
    expect(pushActiveLayer.mock.calls).toEqual([[HELD_LAYER], [HELD_LAYER + 1], [HELD_LAYER]]);
    expect(hideOverlay).not.toHaveBeenCalled();

    changeLayer(DEFAULT_LAYER);
    expect(pushActiveLayer).toHaveBeenCalledTimes(3);
    expect(hideOverlay.mock.calls).toEqual([[DEFAULT_LAYER]]);
  });

  test("after the timeout has already hidden it, there is no fade to wait for", async () => {
    const { hideOverlay, pushActiveLayer } = await startLens();

    // A layer lock rather than a hold: the overlay times out while still on it.
    changeLayer(HELD_LAYER);
    vi.advanceTimersByTime(AUTO_SHOW_DURATION_MS);
    expect(hideOverlay.mock.calls).toEqual([[]]);

    changeLayer(DEFAULT_LAYER);
    expect(pushActiveLayer.mock.calls).toEqual([[HELD_LAYER], [DEFAULT_LAYER]]);
    expect(hideOverlay).toHaveBeenCalledTimes(1);
  });
});

describe("An overlay that was on screen when Bazecor was last closed", () => {
  /** Lens being enabled at startup, with nothing cleared afterwards. */
  async function enableLens() {
    vi.resetModules();
    const { overlayController } = await import("./overlay-controller");
    const { createOverlayWindow, showOverlay } = await import("./overlay-window");
    [createOverlayWindow, showOverlay].forEach(mock => vi.mocked(mock).mockClear());
    overlayController.enable();
    return { createOverlayWindow: vi.mocked(createOverlayWindow), showOverlay: vi.mocked(showOverlay) };
  }

  const findKeyboard = (product: string) => fake.hid?.emit("active-changed", product);

  beforeEach(() => {
    Object.assign(fake, { hid: null, alive: false, visible: false, rememberedShown: true, autoShow: true });
    Object.assign(fake, { keyboards: ["Defy", "Raise2"], slowWindow: true, finishLoading: null });
  });

  afterEach(() => {
    Object.assign(fake, { keyboards: ["Defy"], slowWindow: false, finishLoading: null });
  });

  test("with one keyboard registered, the window is created on screen", async () => {
    fake.keyboards = ["Defy"];
    const { createOverlayWindow, showOverlay } = await enableLens();
    fake.finishLoading?.();

    expect(createOverlayWindow.mock.calls[0][1]).toBe(true);
    expect(fake.visible).toBe(true);
    expect(showOverlay).not.toHaveBeenCalled();
  });

  test("with two, it waits for a keyboard and comes back when one is found", async () => {
    const { createOverlayWindow, showOverlay } = await enableLens();
    fake.finishLoading?.();

    // Nothing to draw yet, and the placeholder is not to be put on screen.
    expect(createOverlayWindow.mock.calls[0][1]).toBe(false);
    expect(fake.visible).toBe(false);

    findKeyboard("Defy");
    expect(showOverlay).toHaveBeenCalledTimes(1);
    expect(fake.visible).toBe(true);
  });

  test("it comes back just the same when the keyboard is found before the window has loaded", async () => {
    const { showOverlay } = await enableLens();

    // The usual order at startup: opening the keyboard takes a few
    // milliseconds, loading the overlay's page a good deal longer.
    findKeyboard("Defy");
    expect(showOverlay).not.toHaveBeenCalled();

    fake.finishLoading?.();
    expect(showOverlay).toHaveBeenCalledTimes(1);
    expect(fake.visible).toBe(true);
  });

  test("with no keyboard found, the loaded window stays hidden", async () => {
    const { showOverlay } = await enableLens();
    fake.finishLoading?.();

    expect(showOverlay).not.toHaveBeenCalled();
    expect(fake.visible).toBe(false);
  });

  test("an overlay that was hidden last time stays hidden", async () => {
    fake.rememberedShown = false;
    const { showOverlay } = await enableLens();

    findKeyboard("Defy");
    fake.finishLoading?.();

    expect(showOverlay).not.toHaveBeenCalled();
    expect(fake.visible).toBe(false);
  });
});
