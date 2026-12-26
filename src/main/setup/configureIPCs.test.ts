import { beforeEach, describe, expect, it, vi } from "vitest";
import { configureIPCs, removeIPCs } from "./configureIPCs";
import GlobalRecording from "../managers/GlobalRecording";

type Listener = (...args: unknown[]) => void;

const mocks = vi.hoisted(() => {
  const listeners = new Map<string, Listener[]>();
  const handlers = new Map<string, (...args: unknown[]) => unknown>();

  const ipcMain = {
    on: (channel: string, listener: Listener) => {
      const list = listeners.get(channel) ?? [];
      list.push(listener);
      listeners.set(channel, list);
    },
    removeListener: (channel: string, listener: Listener) => {
      const list = listeners.get(channel);
      if (!list) return;
      const index = list.indexOf(listener);
      if (index !== -1) {
        list.splice(index, 1);
      }
    },
    listenerCount: (channel: string) => (listeners.get(channel) ?? []).length,
    emit: (channel: string, ...args: unknown[]) => {
      const list = [...(listeners.get(channel) ?? [])];
      for (const listener of list) {
        listener(...args);
      }
    },
    removeAllListeners: () => {
      listeners.clear();
    },
    handle: (channel: string, handler: (...args: unknown[]) => unknown) => {
      if (handlers.has(channel)) {
        throw new Error(`Attempted to register a second handler for '${channel}'`);
      }
      handlers.set(channel, handler);
    },
    removeHandler: (channel: string) => {
      handlers.delete(channel);
    },
  };

  const uIOhook = {
    on: vi.fn(),
    off: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
  };

  const sendkeyDown = vi.fn();
  const sendKeyUp = vi.fn();

  return {
    ipcMain,
    handlers,
    uIOhook,
    sendkeyDown,
    sendKeyUp,
  };
});

vi.mock("electron", () => ({
  ipcMain: mocks.ipcMain,
  app: { getPath: vi.fn(), isPackaged: false, getAppPath: () => "/app", getLocale: () => "en-US" },
  dialog: { showOpenDialog: vi.fn(), showSaveDialogSync: vi.fn(), showMessageBox: vi.fn() },
  shell: { openExternal: vi.fn() },
  nativeTheme: { shouldUseDarkColors: false },
  systemPreferences: { isTrustedAccessibilityClient: vi.fn(() => true) },
}));
vi.mock("uiohook-napi", () => ({ uIOhook: mocks.uIOhook }));
vi.mock("electron-log/main", () => ({ default: { verbose: vi.fn(), info: vi.fn() } }));
vi.mock("./configureCaptureKeys", () => ({ sendkeyDown: mocks.sendkeyDown, sendKeyUp: mocks.sendKeyUp }));
vi.mock("../utils/listDrivesHandler", () => ({ listDrivesHandler: vi.fn() }));
vi.mock("../managers/Window", () => ({ default: { getWindow: (): null => null } }));

describe("configureIPCs / removeIPCs recording listeners", () => {
  beforeEach(() => {
    mocks.ipcMain.removeAllListeners();
    mocks.handlers.clear();
    mocks.uIOhook.on.mockClear();
    mocks.uIOhook.off.mockClear();
    mocks.uIOhook.start.mockClear();
    mocks.uIOhook.stop.mockClear();
    GlobalRecording.getInstance().setRecording(false);
  });

  it("removes start-recording and stop-recording listeners on removeIPCs", () => {
    configureIPCs();

    expect(mocks.ipcMain.listenerCount("start-recording")).toBe(1);
    expect(mocks.ipcMain.listenerCount("stop-recording")).toBe(1);

    removeIPCs();

    expect(mocks.ipcMain.listenerCount("start-recording")).toBe(0);
    expect(mocks.ipcMain.listenerCount("stop-recording")).toBe(0);
  });

  it("keeps listener count at 1 across repeated configureIPCs/removeIPCs cycles", () => {
    configureIPCs();
    removeIPCs();
    configureIPCs();
    removeIPCs();
    configureIPCs();

    expect(mocks.ipcMain.listenerCount("start-recording")).toBe(1);
    expect(mocks.ipcMain.listenerCount("stop-recording")).toBe(1);
  });

  it("fires uIOhook callbacks once per event after reopen cycles and updates GlobalRecording", () => {
    configureIPCs();
    removeIPCs();
    configureIPCs();
    removeIPCs();
    configureIPCs();

    mocks.ipcMain.emit("start-recording");

    expect(GlobalRecording.getInstance().getRecording()).toBe(true);
    expect(mocks.uIOhook.on).toHaveBeenCalledTimes(2);
    expect(mocks.uIOhook.on).toHaveBeenCalledWith("keydown", mocks.sendkeyDown);
    expect(mocks.uIOhook.on).toHaveBeenCalledWith("keyup", mocks.sendKeyUp);
    expect(mocks.uIOhook.start).toHaveBeenCalledTimes(1);

    mocks.ipcMain.emit("stop-recording");

    expect(GlobalRecording.getInstance().getRecording()).toBe(false);
    expect(mocks.uIOhook.off).toHaveBeenCalledTimes(2);
    expect(mocks.uIOhook.off).toHaveBeenCalledWith("keydown", mocks.sendkeyDown);
    expect(mocks.uIOhook.off).toHaveBeenCalledWith("keyup", mocks.sendKeyUp);
    expect(mocks.uIOhook.stop).toHaveBeenCalledTimes(1);
  });
});
