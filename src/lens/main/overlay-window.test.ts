import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

// The overlay window, reduced to what showing, hiding and fading touch.
const fake = vi.hoisted(() => {
  let opacity = 1;
  let visible = false;
  let resizable = false;
  const send = vi.fn();
  const hide = vi.fn(() => {
    visible = false;
  });
  const show = vi.fn(() => {
    visible = true;
  });
  const setResizable = vi.fn((v: boolean) => {
    resizable = v;
  });
  const win = {
    isDestroyed: () => false,
    isVisible: () => visible,
    isResizable: () => resizable,
    setResizable,
    show,
    showInactive: show,
    hide,
    // Windows and macOS fade the window itself; Linux tells the page.
    getOpacity: () => opacity,
    setOpacity: (v: number) => {
      opacity = v;
    },
    getBounds: () => ({ x: 0, y: 0, width: 997, height: 462 }),
    setBounds: vi.fn(),
    setAlwaysOnTop: vi.fn(),
    setIgnoreMouseEvents: vi.fn(),
    on: vi.fn(),
    removeListener: vi.fn(),
    webContents: { send, invalidate: vi.fn(), executeJavaScript: vi.fn(async () => undefined) },
  };
  return {
    win,
    send,
    hide,
    setResizable,
    // What Chromium reports as --ozone-platform; "wayland" is the native backend.
    ozonePlatform: "",
    // Not in overlay mode by default, which keeps showOverlay() clear of the window styling.
    settings: { overlayMode: false, opacity: 1, resizeMode: false },
  };
});

vi.mock("electron", () => ({
  app: { commandLine: { getSwitchValue: () => fake.ozonePlatform } },
  BrowserWindow: class {},
  screen: {},
}));

vi.mock("electron-log/main", () => ({
  default: { info: vi.fn(), verbose: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock("../../main/managers/LensOverlay", () => ({ default: { getWindow: () => fake.win } }));
vi.mock("../../main/managers/Window", () => ({ default: { getWindow: (): null => null } }));

vi.mock("./lens-settings", () => ({
  getLensSettings: () => fake.settings,
  getOverlayBounds: (): null => null,
  setOverlayBounds: vi.fn(),
}));

const FADE_OUT_MS = 150;
const REPAINT_MS = 100;
// The fade steps on a 16 ms tick, so it ends on the first tick past its length.
const FADE_OUT_DONE_MS = FADE_OUT_MS + 16;

/** The layers the renderer has been sent, in order. */
const layersSent = () => fake.send.mock.calls.filter(([channel]) => channel === "lens:active-layer").map(([, layer]) => layer);

/** A fresh window module with the overlay on screen and fully faded in. */
async function shownOverlay() {
  vi.resetModules();
  const overlay = await import("./overlay-window");
  overlay.showOverlay();
  vi.advanceTimersByTime(3000);
  fake.send.mockClear();
  fake.hide.mockClear();
  return overlay;
}

describe("hiding the overlay on a layer change", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test("the new layer waits for the fade, then gets a moment to be painted before the window hides", async () => {
    const { hideOverlay, isOverlayVisible } = await shownOverlay();

    hideOverlay(0);
    expect(isOverlayVisible()).toBe(false);

    vi.advanceTimersByTime(FADE_OUT_MS - 20);
    expect(layersSent()).toEqual([]);
    expect(fake.hide).not.toHaveBeenCalled();

    // Faded out: now the renderer hears of it, with the window still up...
    vi.advanceTimersByTime(FADE_OUT_DONE_MS - (FADE_OUT_MS - 20));
    expect(layersSent()).toEqual([0]);
    expect(fake.hide).not.toHaveBeenCalled();

    // ...because a hidden window would not repaint.
    vi.advanceTimersByTime(REPAINT_MS);
    expect(fake.hide).toHaveBeenCalledTimes(1);
    expect(layersSent()).toEqual([0]);
  });

  test("a hide with no layer to hand over goes as soon as the fade is done", async () => {
    const { hideOverlay } = await shownOverlay();

    hideOverlay();
    vi.advanceTimersByTime(FADE_OUT_DONE_MS);

    expect(fake.hide).toHaveBeenCalledTimes(1);
    expect(layersSent()).toEqual([]);
  });

  test("shown again mid-fade, the overlay gets the held layer at once and stays up", async () => {
    const { hideOverlay, showOverlay } = await shownOverlay();

    hideOverlay(0);
    vi.advanceTimersByTime(50);
    showOverlay();
    expect(layersSent()).toEqual([0]);

    vi.advanceTimersByTime(3000);
    expect(fake.hide).not.toHaveBeenCalled();
    expect(layersSent()).toEqual([0]);
  });

  test("shown again while the new layer is being painted, it is not hidden afterwards", async () => {
    const { hideOverlay, showOverlay } = await shownOverlay();

    hideOverlay(0);
    vi.advanceTimersByTime(FADE_OUT_DONE_MS);
    expect(layersSent()).toEqual([0]);
    showOverlay();

    vi.advanceTimersByTime(3000);
    expect(fake.hide).not.toHaveBeenCalled();
  });

  test("a layer that arrives during the fade replaces the one being held", async () => {
    const { hideOverlay, pushActiveLayer } = await shownOverlay();

    hideOverlay(0);
    vi.advanceTimersByTime(50);
    // The layer key went down again before the overlay had gone.
    pushActiveLayer(2);
    vi.advanceTimersByTime(3000);

    expect(layersSent()).toEqual([2]);
  });
});

describe("lifting the fixed-size hints on Wayland", () => {
  const realPlatform = process.platform;
  const lifts = () => fake.setResizable.mock.calls.filter(([resizable]) => resizable).length;

  /** A fresh window module whose window has never been shown. */
  async function newOverlay() {
    vi.resetModules();
    fake.setResizable.mockClear();
    return import("./overlay-window");
  }

  beforeEach(() => {
    vi.useFakeTimers();
    Object.defineProperty(process, "platform", { value: "linux" });
    fake.ozonePlatform = "wayland";
    fake.settings = { overlayMode: true, opacity: 1, resizeMode: true };
  });

  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(process, "platform", { value: realPlatform });
    fake.ozonePlatform = "";
    fake.settings = { overlayMode: false, opacity: 1, resizeMode: false };
  });

  test("a window's first show waits out the first-frame schedule, later shows only a second", async () => {
    const { showOverlay, hideOverlay } = await newOverlay();

    // A lift before the surface has mapped gets the overlay tiled, and a first
    // show can take more than a second to map.
    showOverlay();
    vi.advanceTimersByTime(2900);
    expect(lifts()).toBe(0);
    vi.advanceTimersByTime(200);
    expect(lifts()).toBe(1);

    hideOverlay();
    vi.advanceTimersByTime(1000);
    fake.setResizable.mockClear();

    showOverlay();
    vi.advanceTimersByTime(900);
    expect(lifts()).toBe(0);
    vi.advanceTimersByTime(200);
    expect(lifts()).toBe(1);
  });

  test("hidden again before that first lift, the next show still counts as a first one", async () => {
    const { showOverlay, hideOverlay } = await newOverlay();

    showOverlay();
    vi.advanceTimersByTime(500);
    hideOverlay();
    vi.advanceTimersByTime(1000);

    showOverlay();
    vi.advanceTimersByTime(1500);
    expect(lifts()).toBe(0);
    vi.advanceTimersByTime(1600);
    expect(lifts()).toBe(1);
  });

  test("turning Resize Mode on during the wait does not lift early", async () => {
    fake.settings.resizeMode = false;
    const { showOverlay, applyResizeModeLive } = await newOverlay();

    showOverlay();
    vi.advanceTimersByTime(500);
    fake.settings.resizeMode = true;
    applyResizeModeLive(true);
    expect(lifts()).toBe(0);

    // The pending sync picks the setting up when it fires.
    vi.advanceTimersByTime(2600);
    expect(lifts()).toBe(1);
  });

  test("once the window has been up, turning Resize Mode on lifts at once", async () => {
    fake.settings.resizeMode = false;
    const { showOverlay, applyResizeModeLive } = await newOverlay();

    showOverlay();
    vi.advanceTimersByTime(3100);
    expect(lifts()).toBe(0);

    fake.settings.resizeMode = true;
    applyResizeModeLive(true);
    expect(lifts()).toBe(1);
  });
});
