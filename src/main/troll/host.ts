/* What the Troll needs from the operating system, one implementation per OS:
 *   windows/host.ts  Interception driver + user32
 *   mac/host.ts      IOKit (HID) + CoreGraphics
 * Everything else (calibration, tracker, mapper, auto-layer) is shared. */
import type { Rect, TrollMouse } from "./types";

/** "seize": the mice's motion only reaches onMotion, so the OS cursor ignores them
 * (their buttons and wheel keep working); "observe": they still move the cursor. */
export type CaptureMode = "seize" | "observe";

export type MotionHandler = (device: number, dx: number, dy: number) => void;

export interface TrollHost {
  listMice(): TrollMouse[];
  /** Reads the given mice until release(). Throws, with a message meant for the
   * user, when the OS refuses. */
  capture(devices: number[], onMotion: MotionHandler, mode: CaptureMode): void;
  release(): void;
  dispose(): void;
  getCursorPos(): { x: number; y: number };
  setCursorPos(x: number, y: number): void;
  /** Monitors, in the coordinates setCursorPos uses. */
  getMonitors(): Rect[];
  /** Any mouse button held, from any mouse (keeps the auto-layer on). */
  anyMouseButtonDown(): boolean;
  /** Whether a key (F13–F20) is held on any keyboard: the scroll key. */
  isKeyDown(key: string): boolean;
  /** Scrolls the window under the cursor by pixels (+ = down). */
  scroll(pixels: number): void;
}

export interface TrollPermissions {
  /** macOS Input Monitoring: needed to read the sensors. */
  inputMonitoring: boolean;
  /** macOS Accessibility: needed to post cursor moves, clicks and scrolls as real events. */
  accessibility: boolean;
}
