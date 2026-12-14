/** Makes a readable name out of a Windows PnP hardware id. */
export function describeHardwareId(hardwareId: string): string {
  // USB ids read VID_046D; Bluetooth ones VID&02046d, where the first two digits
  // say who assigned the id (01 Bluetooth SIG, 02 USB-IF) and are not part of it.
  const vidMatch = /VID&0[0-9a-f]([0-9a-f]{4})/i.exec(hardwareId) ?? /VID_([0-9a-f]{4})/i.exec(hardwareId);
  const vid = vidMatch?.[1]?.toUpperCase();
  const pid = /PID[_&]([0-9a-f]{4})/i.exec(hardwareId)?.[1]?.toUpperCase();
  let vendor = "Mouse";
  if (vid === "046D") vendor = "Logitech";
  else if (vid) vendor = `VID ${vid}`;
  const bus =
    /0000(1124|1812)-0000-1000-8000-00805f9b34fb/i.test(hardwareId) || /BTHENUM|BTH/i.test(hardwareId) ? " · Bluetooth" : "";
  return pid ? `${vendor} (${vid}:${pid})${bus}` : `${vendor}${bus}`;
}
