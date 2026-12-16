/* Windows host: the Interception driver reads (and blocks) the sensor mice,
 * user32 moves the cursor. */
import type { TrollHost } from "../host";
import { Interception, MouseStroke } from "./interception";
import * as win32 from "./win32";
import { describeHardwareId } from "./hardwareId";

/** A relative motion stroke, what a mouse sensor reports (flag 0x001 = absolute). */
// eslint-disable-next-line no-bitwise
const isRelativeMove = (stroke: MouseStroke) => (stroke.flags & 0x001) === 0 && (stroke.x !== 0 || stroke.y !== 0);

export function createWindowsHost(dllPath: string): TrollHost {
  const interception = new Interception(dllPath);
  return {
    listMice: () => interception.listMice().map(m => ({ ...m, label: describeHardwareId(m.hardwareId) })),
    capture: (devices, onMotion, mode) =>
      interception.capture(
        devices,
        (device, stroke) => {
          if (isRelativeMove(stroke)) onMotion(device, stroke.x, stroke.y);
        },
        mode === "observe",
      ),
    release: () => interception.release(),
    dispose: () => interception.dispose(),
    getCursorPos: win32.getCursorPos,
    setCursorPos: win32.setCursorPos,
    getMonitors: win32.getMonitors,
    anyMouseButtonDown: win32.anyMouseButtonDown,
    isKeyDown: win32.isKeyDown,
    scroll: win32.scroll,
  };
}
