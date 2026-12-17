import { ipcMain } from "electron";
import trollService from "./TrollService";
import type { AutoLayerConfig } from "./autoLayer";
import type { TrollPermissions } from "./host";
import type { ScrollConfig } from "./scrollMode";
import type { FreezeConfig } from "./freezeKey";

const CHANNELS = [
  "troll-get-state",
  "troll-refresh-mice",
  "troll-set-dll",
  "troll-request-permission",
  "troll-reload",
  "troll-set-devices",
  "troll-set-gain",
  "troll-set-margin",
  "troll-set-autolayer",
  "troll-test-autolayer",
  "troll-set-scroll",
  "troll-set-freeze",
  "troll-identify",
  "troll-calibrate-start",
  "troll-calibrate-next",
  "troll-start",
  "troll-stop",
];

/** Registers the Troll page's IPC handlers. Safe to call more than once. */
const configureTroll = () => {
  trollService.init();
  CHANNELS.forEach(channel => ipcMain.removeHandler(channel));

  ipcMain.handle("troll-get-state", () => trollService.getState());
  ipcMain.handle("troll-refresh-mice", () => trollService.refreshMice());
  ipcMain.handle("troll-set-dll", (_e, dllPath: string) => trollService.setDllPath(dllPath));
  ipcMain.handle("troll-request-permission", (_e, kind: keyof TrollPermissions) => trollService.requestPermission(kind));
  ipcMain.handle("troll-reload", () => trollService.reloadHost());
  ipcMain.handle("troll-set-devices", (_e, devices: number[]) => trollService.setDevices(devices));
  ipcMain.handle("troll-set-gain", (_e, gain: number) => trollService.setGain(gain));
  ipcMain.handle("troll-set-margin", (_e, margin: number) => trollService.setEdgeMargin(margin));
  ipcMain.handle("troll-set-autolayer", (_e, change: Partial<AutoLayerConfig>) => trollService.setAutoLayer(change));
  ipcMain.handle("troll-set-scroll", (_e, change: Partial<ScrollConfig>) => trollService.setScroll(change));
  ipcMain.handle("troll-set-freeze", (_e, change: Partial<FreezeConfig>) => trollService.setFreeze(change));
  ipcMain.handle("troll-test-autolayer", () => trollService.testAutoLayer());
  ipcMain.handle("troll-identify", () => trollService.startIdentify());
  ipcMain.handle("troll-calibrate-start", () => trollService.startCalibration());
  ipcMain.handle("troll-calibrate-next", () => trollService.nextCalibrationStep());
  ipcMain.handle("troll-start", () => trollService.start());
  ipcMain.handle("troll-stop", () => trollService.stopAll());
};

export default configureTroll;
