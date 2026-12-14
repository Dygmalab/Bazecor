/* Sends the Troll's auto-layer to the connected keyboard.
 *
 * The main process decides when the layer goes on and off (src/main/troll/autoLayer.ts);
 * the keyboard connection lives here in the renderer, so this component turns those
 * decisions into Focus `layer.activate` / `layer.deactivate` commands on Bazecor's own
 * connection (serial, or HID over Bluetooth). It is mounted once, for the whole app,
 * so the layer keeps working on every page. */
import { useEffect, useRef } from "react";
import { ipcRenderer } from "electron";
import log from "electron-log/renderer";
import { useDevice } from "@Renderer/DeviceContext";
import type Device from "../../../api/comms/Device";
import type { AutoLayerChange } from "../../../main/troll/autoLayer";

/** The keyboard is connected and can take Focus commands now. */
export const canTalkTo = (device: Device | undefined): device is Device =>
  device !== undefined && !device.isClosed && device.type !== "virtual" && !device.device?.bootloader;

const send = async (device: Device, command: "layer.activate" | "layer.deactivate", layer: number) => {
  try {
    // noCacheCommand: command() skips a write whose arguments it has cached, and the
    // same "layer.activate 8" is sent again every time the sleeve moves.
    const started = performance.now();
    const reply = await device.noCacheCommand(command, String(layer));
    log.info(`[Troll] ${command} ${layer} → "${reply ?? "no connection"}" in ${Math.round(performance.now() - started)} ms`);
  } catch (error) {
    log.warn(`[Troll] ${command} ${layer} failed`, error);
  }
};

const TrollAutoLayerBridge = (): null => {
  const { state } = useDevice();
  const deviceRef = useRef<Device | undefined>(state.currentDevice);
  /** The keyboard and layer we turned on, so it is turned off on the same keyboard. */
  const activeRef = useRef<{ device: Device; layer: number } | null>(null);

  useEffect(() => {
    const previous = activeRef.current;
    // Another keyboard was selected while the layer was on: release the old one.
    if (previous && previous.device !== state.currentDevice) {
      if (canTalkTo(previous.device)) send(previous.device, "layer.deactivate", previous.layer);
      activeRef.current = null;
    }
    deviceRef.current = state.currentDevice;
  }, [state.currentDevice]);

  useEffect(() => {
    const onChange = (_e: unknown, change: AutoLayerChange) => {
      if (change.active) {
        const device = deviceRef.current;
        if (!canTalkTo(device)) {
          log.warn("[Troll] auto-layer on, but the keyboard is not connected: nothing sent");
          return;
        }
        activeRef.current = { device, layer: change.layer };
        send(device, "layer.activate", change.layer);
      } else {
        const active = activeRef.current;
        activeRef.current = null;
        if (active && canTalkTo(active.device)) send(active.device, "layer.deactivate", active.layer);
      }
    };
    // Closing or reloading the window must not leave the keyboard on the layer.
    const onUnload = () => {
      const active = activeRef.current;
      if (active && canTalkTo(active.device)) send(active.device, "layer.deactivate", active.layer);
      activeRef.current = null;
    };
    ipcRenderer.on("troll-autolayer", onChange);
    window.addEventListener("beforeunload", onUnload);
    return () => {
      ipcRenderer.off("troll-autolayer", onChange);
      window.removeEventListener("beforeunload", onUnload);
    };
  }, []);

  return null;
};

export default TrollAutoLayerBridge;
