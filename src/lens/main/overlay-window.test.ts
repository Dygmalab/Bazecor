import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

// The overlay window, reduced to what showing, hiding and fading touch.
const fake = vi.hoisted(() => {
  let opacity = 1;
  const send = vi.fn();
  const hide = vi.fn();
  const win = {
    isDestroyed: () => false,
    isResizable: () => false,
    setResizable: vi.fn(),
    show: vi.fn(),
    showInactive: vi.fn(),
    hide,
    // Windows and macOS fade the window itself; Linux tells the page.
    getOpacity: () => opacity,
    setOpacity: (v: number) => {
      opacity = v;
    },
    webContents: { send, invalidate: vi.fn() },
  };
  return { win, send, hide };
});

vi.mock("electron", () => ({
  app: { commandLine: { getSwitchValue: () => "" } },
  BrowserWindow: class {},
  screen: {},
}));

vi.mock("electron-log/main", () => ({
  default: { info: vi.fn(), verbose: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock("../../main/managers/LensOverlay", () => ({ default: { getWindow: () => fake.win } }));
vi.mock("../../main/managers/Window", () => ({ default: { getWindow: (): null => null } }));

vi.mock("./lens-settings", () => ({
  // Not in overlay mode, which keeps showOverlay() clear of the window styling.
  getLensSettings: () => ({ overlayMode: false, opacity: 1, resizeMode: false }),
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
