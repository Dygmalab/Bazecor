import { app, autoUpdater, Menu, powerMonitor } from "electron";
import log from "electron-log/main";
import createWindow from "./createWindow";
import { setTheme } from "./setup/theme";
import setBackup from "./setup/setBackup";
import GlobalRecording from "./managers/GlobalRecording";
import Window from "./managers/Window";
import { addUSBListeners, removeUSBListeners } from "./setup/configureUSB";
import { removeIPCs } from "./setup/configureIPCs";
import configureAutoUpdate from "./setup/configureAutoUpdate";
import configureLens from "./setup/configureLens";
import configureTray, { applyTrayIcon, openMainWindow } from "./setup/configureTray";
import { getLensSettings, getRunInBackground, getTrayIcon } from "../lens/main/lens-settings";
import {
  overlayController,
  setOverlayAutoShow,
  setOverlayAutoShowDuration,
  setOverlayOpacity,
  setResizeMode,
} from "../lens/main/overlay-controller";
import { LensCommand, needsRunningInstance, parseLensCommands, resolveSwitch } from "../lens/main/lens-cli";
import { isAppQuitting, markAppQuitting } from "./managers/AppLifecycle";
import configureTroll from "./troll/configureTroll";
import trollService from "./troll/TrollService";

if (process.env.NODE_ENV === "development") {
  log.transports.console.level = "verbose";
} else {
  log.transports.console.level = "info";
}
log.initialize();
configureAutoUpdate();
log.info(app.getPath("userData"));
// Handle creating/removing shortcuts on Windows when installing/uninstalling.
// eslint-disable-next-line global-require
if (require("electron-squirrel-startup")) {
  app.quit();
}

/** Carries out one flag handed over by a second launch (see lens-cli.ts). The
 * Lens ones go through the functions the tray items call, so a setting is
 * saved, applied and shown everywhere the same way. */
function runLensCommand(command: LensCommand): void {
  switch (command.kind) {
    case "toggle-overlay":
      overlayController.toggleOverlay();
      break;
    case "resize-mode":
      setResizeMode(resolveSwitch(command.value, getLensSettings().resizeMode));
      break;
    case "auto-show":
      setOverlayAutoShow(resolveSwitch(command.value, getLensSettings().overlayAutoShow));
      break;
    case "display-time":
      setOverlayAutoShowDuration(command.ms);
      break;
    case "opacity":
      setOverlayOpacity(command.opacity);
      break;
    case "tray-icon":
      applyTrayIcon(resolveSwitch(command.value, getTrayIcon()));
      break;
    case "quit":
      markAppQuitting();
      app.quit();
      break;
    default:
  }
}

// A second launch (e.g. from the login item while already tray-resident) must
// focus the existing instance instead of spawning a second overlay/tray.
if (!app.requestSingleInstanceLock()) {
  // exit() rather than quit(): this runs before "ready", and a quit() requested
  // that early is not guaranteed to take — the app carries on to ready and
  // becomes exactly the second copy the lock exists to prevent (a second tray, a
  // second overlay, a second HID listener fighting the first for the keyboard).
  // The primary instance has already been handed our argv by then, so there is
  // nothing left for this process to do.
  app.exit(0);
} else if (needsRunningInstance(parseLensCommands(process.argv))) {
  // We got the lock, so no Bazecor is running, and these flags only talk to one
  // that is. Starting the whole app because a script asked it to quit, or to
  // change the overlay's opacity, would be the opposite of what was asked.
  process.stderr.write("Bazecor is not running\n");
  app.exit(1);
} else {
  app.on("second-instance", (_event, argv) => {
    // Relaunching with a flag is how the outside world drives Layer Lens: the
    // single-instance lock hands the arguments to the running app, so
    // `Bazecor --toggle-lens` from a keybind, a script, or a desktop shell
    // toggles the overlay instead of opening a second copy. The tray menu and
    // the keyboard's own Lens key are otherwise the only ways in, on every
    // platform. lens-cli.ts lists the flags.
    const { commands, rejected } = parseLensCommands(argv);
    rejected.forEach(arg => log.warn(`[Lens] Ignoring ${arg}: not a value this flag takes`));
    if (commands.length === 0 && rejected.length === 0) {
      openMainWindow();
      return;
    }
    commands.forEach(runLensCommand);
  });
}

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
// Some APIs can only be used after this event occurs.
app.on("ready", async () => {
  addUSBListeners();
  setBackup();
  setTheme();
  configureLens();
  configureTray();
  configureTroll();
  // Logout/restart/shutdown (NSWorkspaceWillPowerOffNotification on macOS) is
  // a real quit, not a Dock "Quit" to redirect into a window close: mark it so
  // the before-quit handler below lets it through instead of cancelling it.
  powerMonitor.on("shutdown", () => {
    log.info("System shutdown requested, quitting");
    markAppQuitting();
  });
  // Same for "Restart" on an auto-update: quitAndInstall() goes through
  // before-quit too, and swallowing it would leave the update uninstalled.
  autoUpdater.on("before-quit-for-update", () => markAppQuitting());
  // Login-item launches pass --hidden (or wasOpenedAsHidden on macOS): start
  // tray-resident with the overlay available but no main window.
  const startHidden = process.argv.includes("--hidden") || app.getLoginItemSettings().wasOpenedAsHidden;
  if (startHidden && getRunInBackground()) {
    // No window to go with it, so no Dock icon either — the tray icon is the
    // only entry point until createWindow() brings it back.
    app.dock?.hide();
  } else {
    createWindow();
  }
  // we do not want a menu on top of the window
  Menu.setApplicationMenu(null);
});

// Emitted before the application starts closing its windows.
// Calling event.preventDefault() will prevent the default behavior,
// which is terminating the application.
app.on("before-quit", event => {
  // macOS delivers Cmd+Q (and Dock "Quit") straight to the app as a terminate
  // request — it never goes through a window's own "close" event, so it skips
  // right past onClose.ts's "keep running in background" handling and tears
  // down everything, including a live Lens overlay. isAppQuitting() is only
  // true here if something in our own code (tray Quit) already called
  // markAppQuitting() before requesting the quit, so this only catches the
  // OS-level trigger. Redirect it to a normal window close instead, which
  // mac's onClose.ts already handles correctly (close the window, leave the
  // app + overlay running, same as clicking the red button or Cmd+W).
  //
  // Only when background mode is actually on, though: without it there is no
  // tray icon to bring Bazecor back, so swallowing the quit would strand the
  // app running with no way to reach or close it. And only while there is a
  // window to close: tray-resident, the only quits left are ours (already
  // marked) or the system's (logout/restart/shutdown), and swallowing those
  // makes macOS abort the whole shutdown with "Bazecor interrupted it".
  // System shutdowns with a window open are let through by the powerMonitor
  // "shutdown" handler below, which marks the quit before this runs.
  const win = Window.getWindow();
  if (process.platform === "darwin" && !isAppQuitting() && getRunInBackground() && win && !win.isDestroyed()) {
    event.preventDefault();
    win.close();
    return;
  }
  removeUSBListeners();
});

// The quit is held until the Lens HID device is really closed: quitting with a
// node-hid read still in flight aborts the process on macOS. The second
// app.quit() goes through before-quit again, already marked as quitting.
let hidReleased = false;
app.on("will-quit", event => {
  if (hidReleased) return;
  event.preventDefault();
  // Give the Troll's sensors back to the system before anything else goes.
  trollService.dispose();
  overlayController
    .shutdown()
    .catch(err => log.warn("Error shutting down the Lens overlay", err))
    .finally(() => {
      hidReleased = true;
      // Not from here. With no HID device open there is nothing to wait for, so
      // this runs before the will-quit we just cancelled has returned. Electron
      // ignores a quit asked for while it is still inside one and then clears
      // the cancelled one, which would leave the app up until it is asked a
      // second time. Ask once that event is over.
      setImmediate(() => app.quit());
    });
});

// NOTE: with the Lens overlay window alive this event never fires — the real
// "main window closed" handling lives in setup/onClose.ts. This stays as the
// quit path for sessions where the overlay was never created.
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    if (!getRunInBackground()) {
      app.quit();
    }
  } else {
    removeIPCs();
  }
});

app.on("activate", async () => {
  // On OS X it's common to re-create a window in the app when the
  // dock icon is clicked and there are no other windows open.
  const win = Window.getWindow();
  if (!win || win.isDestroyed()) {
    addUSBListeners();
    createWindow();
  } else {
    win.show();
  }
});

app.on("web-contents-created", (_, wc) => {
  wc.on("before-input-event", (__, input) => {
    const globalRecording = GlobalRecording.getInstance();
    if (!globalRecording.getRecording() && input.type === "keyDown" && input.control) {
      if (input.shift && input.code === "KeyI") {
        wc.openDevTools();
      }
      if (input.code === "KeyR") {
        wc.reload();
      }
    }
  });
});
