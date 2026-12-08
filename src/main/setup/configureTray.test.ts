import { beforeEach, describe, expect, it, vi } from "vitest";

type FakeTray = { destroy: ReturnType<typeof vi.fn> };

const state = vi.hoisted(() => ({
  runInBackground: false,
  trayIcon: true,
  trays: [] as FakeTray[],
}));

vi.mock("electron", () => {
  const icon = { isEmpty: () => false, resize: () => icon };
  class Tray {
    setToolTip = vi.fn();

    setContextMenu = vi.fn();

    on = vi.fn();

    destroy = vi.fn();

    constructor() {
      state.trays.push(this);
    }
  }
  return {
    // Not packaged, so nothing here ever writes a login item.
    app: { isPackaged: false, getAppPath: () => "/app", on: vi.fn(), quit: vi.fn(), focus: vi.fn() },
    Menu: { buildFromTemplate: (template: unknown) => template },
    nativeImage: { createFromPath: () => icon },
    Tray,
  };
});
vi.mock("electron-log/main", () => ({ default: { warn: vi.fn() } }));
vi.mock("../managers/Window", () => ({ default: { getWindow: (): null => null } }));
vi.mock("../createWindow", () => ({ default: vi.fn() }));
vi.mock("../managers/AppLifecycle", () => ({ markAppQuitting: vi.fn() }));
vi.mock("../../lens/main/overlay-controller", () => ({
  overlayController: { toggleOverlay: vi.fn() },
  setOverlayAutoShow: vi.fn(),
  setOverlayAutoShowDuration: vi.fn(),
  setOverlayOpacity: vi.fn(),
  setResizeMode: vi.fn(),
}));
vi.mock("../../lens/main/lens-settings", () => ({
  getLensSettings: () => ({ overlayAutoShow: true, resizeMode: false, opacity: 0.85, overlayAutoShowDuration: 3000 }),
  onLensSettingsChanged: vi.fn(),
  getRunInBackground: () => state.runInBackground,
  setRunInBackground: (v: boolean) => {
    state.runInBackground = v;
  },
  getTrayIcon: () => state.trayIcon,
  setTrayIcon: (v: boolean) => {
    state.trayIcon = v;
  },
}));

/** How many tray icons exist right now. */
function iconsShown(): number {
  return state.trays.filter(tray => tray.destroy.mock.calls.length === 0).length;
}

/** configureTray.ts as it is right after Bazecor starts with these settings. */
async function start(settings: { runInBackground: boolean; trayIcon: boolean }) {
  Object.assign(state, settings);
  const tray = await import("./configureTray");
  tray.default();
  return tray;
}

describe("The tray icon", () => {
  beforeEach(() => {
    vi.resetModules();
    state.trays = [];
  });

  it("is there when Bazecor starts in background mode", async () => {
    await start({ runInBackground: true, trayIcon: true });

    expect(iconsShown()).toBe(1);
  });

  it("is not there when it was turned off", async () => {
    await start({ runInBackground: true, trayIcon: false });

    expect(state.trays).toHaveLength(0);
  });

  it("is not there outside background mode, whatever its own setting says", async () => {
    await start({ runInBackground: false, trayIcon: true });

    expect(state.trays).toHaveLength(0);
  });

  it("goes away when it is turned off, and the choice is saved", async () => {
    const { applyTrayIcon } = await start({ runInBackground: true, trayIcon: true });

    applyTrayIcon(false);

    expect(iconsShown()).toBe(0);
    expect(state.trayIcon).toBe(false);
    expect(state.runInBackground).toBe(true);
  });

  it("comes back when it is turned on again", async () => {
    const { applyTrayIcon } = await start({ runInBackground: true, trayIcon: false });

    applyTrayIcon(true);

    expect(iconsShown()).toBe(1);
    expect(state.trayIcon).toBe(true);
  });

  it("is not added a second time when it is turned on while it is there", async () => {
    const { applyTrayIcon } = await start({ runInBackground: true, trayIcon: true });

    applyTrayIcon(true);

    expect(state.trays).toHaveLength(1);
  });

  it("turning it on outside background mode only saves the choice", async () => {
    const { applyTrayIcon } = await start({ runInBackground: false, trayIcon: false });

    applyTrayIcon(true);

    expect(state.trays).toHaveLength(0);
    expect(state.trayIcon).toBe(true);
  });

  it("stays away when background mode is turned on while the icon is off", async () => {
    const { applyRunInBackground } = await start({ runInBackground: false, trayIcon: false });

    applyRunInBackground(true);

    expect(state.trays).toHaveLength(0);
    expect(state.runInBackground).toBe(true);
  });

  it("appears when background mode is turned on, and goes when it is turned off", async () => {
    const { applyRunInBackground } = await start({ runInBackground: false, trayIcon: true });

    applyRunInBackground(true);
    expect(iconsShown()).toBe(1);

    applyRunInBackground(false);
    expect(iconsShown()).toBe(0);
  });
});
