/* user32 calls the Troll needs on Windows, through koffi (no native build step).
 * Electron runs per-monitor DPI aware, so all coordinates here are physical
 * desktop pixels, the same space SetCursorPos and the monitor rects use. */
import koffi from "koffi";
import { Rect } from "../types";

const POINT = koffi.struct("TROLL_POINT", { x: "long", y: "long" });
const RECT = koffi.struct("TROLL_RECT", { left: "long", top: "long", right: "long", bottom: "long" });
const MonitorEnumProc = koffi.proto(
  "int __stdcall TrollMonitorEnumProc(void *monitor, void *hdc, TROLL_RECT *rect, intptr_t data)",
);

let api: {
  setCursorPos: (x: number, y: number) => number;
  getCursorPos: (point: { x?: number; y?: number }) => number;
  enumDisplayMonitors: (hdc: null, clip: null, proc: unknown, data: number) => number;
  getAsyncKeyState: (vk: number) => number;
} | null = null;

const load = () => {
  if (api) return api;
  const user32 = koffi.load("user32.dll");
  // Physical pixels everywhere: with mixed scaling (e.g. one monitor at 125%)
  // a process that is not per-monitor aware gets virtualized coordinates and
  // the mapping lands off the edges. Electron already declares this, and the
  // call then just fails harmlessly; the terminal probe needs it.
  try {
    const setAwareness = user32.func("int __stdcall SetProcessDpiAwarenessContext(intptr_t value)");
    setAwareness(-4); // DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2
  } catch {
    // Older Windows without the call: nothing to do.
  }
  api = {
    setCursorPos: user32.func("int __stdcall SetCursorPos(int x, int y)"),
    getCursorPos: user32.func("int __stdcall GetCursorPos(_Out_ TROLL_POINT *point)"),
    enumDisplayMonitors: user32.func(
      "int __stdcall EnumDisplayMonitors(void *hdc, void *clip, TrollMonitorEnumProc *proc, intptr_t data)",
    ),
    getAsyncKeyState: user32.func("int16_t __stdcall GetAsyncKeyState(int vk)"),
  };
  return api;
};

export function getCursorPos(): { x: number; y: number } {
  const point: { x?: number; y?: number } = {};
  load().getCursorPos(point);
  return { x: point.x ?? 0, y: point.y ?? 0 };
}

export function setCursorPos(x: number, y: number) {
  load().setCursorPos(Math.round(x), Math.round(y));
}

/** Left, right, middle, back and forward (VK_LBUTTON … VK_XBUTTON2). */
const MOUSE_BUTTONS = [0x01, 0x02, 0x04, 0x05, 0x06];

/** True while any mouse button is down, from any mouse, the keyboard's mouse
 * keys included (the same as auto-mouse-helper's any_mouse_button_down). */
export function anyMouseButtonDown(): boolean {
  const { getAsyncKeyState } = load();
  // eslint-disable-next-line no-bitwise
  return MOUSE_BUTTONS.some(vk => (getAsyncKeyState(vk) & 0x8000) !== 0);
}

/** All monitors, in physical desktop pixels. */
export function getMonitors(): Rect[] {
  const monitors: Rect[] = [];
  // The callback runs synchronously inside EnumDisplayMonitors, so a transient
  // JS function is enough (no koffi.register needed).
  const proc = (_monitor: unknown, _hdc: unknown, rectPtr: unknown) => {
    const r = koffi.decode(rectPtr, RECT) as { left: number; top: number; right: number; bottom: number };
    monitors.push({ x: r.left, y: r.top, width: r.right - r.left, height: r.bottom - r.top });
    return 1;
  };
  load().enumDisplayMonitors(null, null, proc, 0);
  return monitors;
}

// Keep the type objects referenced so tree-shaking or GC never drops them.
export const TYPES = { POINT, RECT, MonitorEnumProc };
