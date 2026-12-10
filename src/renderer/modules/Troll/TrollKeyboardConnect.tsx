/* Connects the keyboard from the Troll page, so the auto-layer can be set up
 * without going through Keyboard Manager. Same calls as Keyboard Manager
 * (DeviceTools.list / connect, then App's onConnect), but App is asked to stay
 * on this page instead of opening the Layout Editor. */
import React, { useCallback, useEffect, useState } from "react";
import log from "electron-log/renderer";
import { Button } from "@Renderer/components/atoms/Button";
import { useDevice, DeviceTools, dedupeDevicesByChipId } from "@Renderer/DeviceContext";
import type Device from "../../../api/comms/Device";
import { canTalkTo } from "./TrollAutoLayerBridge";

const nameOf = (device: Device | undefined) => device?.device?.info?.displayName ?? "Dygma keyboard";

const TrollKeyboardConnect = ({ onConnect }: { onConnect: (device: Device) => Promise<void> }) => {
  const { state, dispatch } = useDevice();
  const [found, setFound] = useState<Device[] | null>(null);
  /** "scan" while searching, or the index of the keyboard being connected. */
  const [busy, setBusy] = useState<"scan" | number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const connected = canTalkTo(state.currentDevice);

  const scan = useCallback(async () => {
    setBusy("scan");
    setError(null);
    try {
      const list = dedupeDevicesByChipId((await DeviceTools.list()) as Device[]);
      dispatch({ type: "addDevicesList", payload: list });
      setFound(list);
    } catch (e) {
      log.warn("[Troll] Keyboard scan failed", e);
      setError(String(e));
      setFound([]);
    }
    setBusy(null);
  }, [dispatch]);

  // Look for keyboards as soon as the page opens without one.
  useEffect(() => {
    if (!connected) scan();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const connect = async (index: number) => {
    const wanted = found?.[index];
    if (!wanted) return;
    // Connect the very object in the app's device list: changeCurrent makes that
    // entry the current keyboard. When the list was already there, the reducer
    // keeps its old objects instead of the ones this scan returned, and opening
    // the scanned copy left the current keyboard a closed one (no layer commands).
    const sameKeyboard = (d: Device) =>
      d.path === wanted.path && (d.device?.chipId ?? d.serialNumber) === (wanted.device?.chipId ?? wanted.serialNumber);
    let selected = state.deviceList.findIndex(sameKeyboard);
    if (selected < 0) {
      dispatch({ type: "addDevice", payload: wanted });
      selected = state.deviceList.length;
    }
    const target = state.deviceList[selected] ?? wanted;
    setBusy(index);
    setError(null);
    try {
      const response = await DeviceTools.connect(target);
      dispatch({ type: "changeCurrent", payload: { selected, device: response } });
      await onConnect(response);
    } catch (e) {
      log.warn("[Troll] Keyboard connect failed", e);
      setError(String(e));
    }
    setBusy(null);
  };

  if (connected) {
    return (
      <p className="text-sm">
        Keyboard: <span className="text-green-200">{nameOf(state.currentDevice)} · connected</span>
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-2 text-sm">
      <div className="flex items-center gap-3">
        <span>
          Keyboard: <span className="text-red-200">not connected</span>
        </span>
        <Button variant="secondary" size="sm" onClick={scan} disabled={busy !== null}>
          {busy === "scan" ? "Searching…" : "Search keyboards"}
        </Button>
      </div>
      {found?.length === 0 && busy === null && (
        <p className="text-gray-300 dark:text-gray-200">No keyboard found. Plug it in (or wake it up) and search again.</p>
      )}
      {found?.map((device, index) => (
        <div key={device.serialNumber ?? device.path ?? index} className="flex items-center gap-3">
          <span>
            {nameOf(device)}
            {device.device?.bootloader ? " (bootloader)" : ""}
          </span>
          <Button
            variant="primary"
            size="sm"
            onClick={() => connect(index)}
            disabled={busy !== null || Boolean(device.device?.bootloader)}
          >
            {busy === index ? "Connecting…" : "Connect"}
          </Button>
        </div>
      ))}
      {error && <p className="text-red-200">{error}</p>}
    </div>
  );
};

export default TrollKeyboardConnect;
