import { ipcMain, app, dialog, shell, nativeTheme, systemPreferences } from "electron";
import { uIOhook } from "uiohook-napi";
import path from "path";
import log from "electron-log/main";
import { sendKeyUp, sendkeyDown } from "./configureCaptureKeys";
import { listDrivesHandler } from "../utils/listDrivesHandler";
import GlobalRecording from "../managers/GlobalRecording";
import Window from "../managers/Window";

const onStartRecording = () => {
  log.verbose("start-recording");
  GlobalRecording.getInstance().setRecording(true);
  uIOhook.on("keydown", sendkeyDown);
  uIOhook.on("keyup", sendKeyUp);
  uIOhook.start();
};

const onStopRecording = () => {
  log.verbose("stop-recording");
  GlobalRecording.getInstance().setRecording(false);
  uIOhook.off("keydown", sendkeyDown);
  uIOhook.off("keyup", sendKeyUp);
  uIOhook.stop();
};

const removeIPCs = () => {
  ipcMain.removeListener("start-recording", onStartRecording);
  ipcMain.removeListener("stop-recording", onStopRecording);
  ipcMain.removeHandler("list-drives");
  ipcMain.removeHandler("open-dialog");
  ipcMain.removeHandler("is-devtools-opened");
  ipcMain.removeHandler("save-dialog");
  ipcMain.removeHandler("show-message-box");
  ipcMain.removeHandler("manage-devtools");
  ipcMain.removeHandler("get-userPath");
  ipcMain.removeHandler("get-Locale");
  ipcMain.removeHandler("openExternal");
  ipcMain.removeHandler("get-NativeTheme");
  ipcMain.removeHandler("ask-for-accessibility");
  ipcMain.removeHandler("get-defaultBackupPath");
};

const configureIPCs = () => {
  ipcMain.on("start-recording", onStartRecording);

  ipcMain.on("stop-recording", onStopRecording);

  ipcMain.handle("list-drives", async (event, options) => {
    const data = await listDrivesHandler(event, options);
    return data;
  });

  ipcMain.handle("open-dialog", async (event, options) => {
    const window = Window.getWindow();
    const data = await dialog.showOpenDialog(window, options);
    return data;
  });

  ipcMain.handle("save-dialog", async (event, options) => {
    const window = Window.getWindow();
    const data = dialog.showSaveDialogSync(window, options);
    return data;
  });

  // The renderer's replacement for window.alert/window.confirm. Those block the
  // renderer and, on Windows, leave it without keyboard focus once closed: every
  // text field then ignores typing until the window is refocused by hand, which
  // is how new superkeys/combos ended up unnamed. A main-process message box
  // parented to the window doesn't, and focus is handed back explicitly anyway.
  ipcMain.handle("show-message-box", async (event, options: Electron.MessageBoxOptions) => {
    const window = Window.getWindow();
    const result = window ? await dialog.showMessageBox(window, options) : await dialog.showMessageBox(options);
    if (window && !window.isDestroyed()) {
      window.focus();
      window.webContents.focus();
    }
    return result;
  });

  ipcMain.handle("is-devtools-opened", async () => {
    const window = Window.getWindow();
    const data = window.webContents.isDevToolsOpened();
    return data;
  });

  ipcMain.handle("manage-devtools", (event, action) => {
    const window = Window.getWindow();
    if (action === true) {
      window.webContents.openDevTools();
    } else {
      window.webContents.closeDevTools();
    }
  });

  ipcMain.handle("get-userPath", (event, path) => app.getPath(path));

  ipcMain.handle("get-defaultBackupPath", (event, fileName) => {
    // defaultBackups is shipped as an extraResource, so it lives next to the app in resourcesPath
    const defaultBackupPath = app.isPackaged
      ? path.join(process.resourcesPath, "defaultBackups", fileName)
      : path.join(app.getAppPath(), "src", "defaultBackups", fileName);
    log.info("Default backup path requested:", defaultBackupPath, "isPackaged:", app.isPackaged);
    return defaultBackupPath;
  });

  ipcMain.handle("openExternal", (event, URI) => shell.openExternal(URI));

  ipcMain.handle("get-Locale", () => {
    const locale = app.getLocale();
    return locale;
  });

  ipcMain.handle("get-NativeTheme", () => nativeTheme.shouldUseDarkColors);

  ipcMain.handle("ask-for-accessibility", async () => {
    log.verbose("someone asked for accessibility", process.platform);
    if (process.platform !== "darwin") {
      return true;
    }
    const isTrusted = systemPreferences.isTrustedAccessibilityClient(false);
    log.verbose("isTrustedAccessibilityClient", isTrusted);
    if (isTrusted) {
      return true;
    }
    const clickedButton = await dialog.showMessageBox(null, {
      type: "warning",
      message: "Bazecor requires accessibility permissions",
      detail:
        "Bazecor uses accessibility to record macros and list Bluetooth-HID devices like the Defy wireless, please try again after authorizing the application if you want access to these features, you will need to restart the application after giving it permissions",
      defaultId: 1,
      cancelId: 0,
      buttons: ["Not Now", "Turn On Accessibility"],
    });
    log.verbose("checking return value: ", clickedButton);
    if (clickedButton.response === 1) {
      // Calling isTrustedAccessibilityClient with prompt=true has the side effect
      // of showing the native dialog that either denies access or opens System
      // Preferences.
      systemPreferences.isTrustedAccessibilityClient(true);
    }
    return false;
  });
};

export { configureIPCs, removeIPCs };
