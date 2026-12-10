/* eslint-disable no-bitwise */
/* Interception (https://github.com/oblitum/Interception) driver access through
 * koffi.
 *
 * Interception is a filter driver that sits above mouclass, so every mouse
 * (Bluetooth HID ones included) goes through it. A device we put a filter on
 * no longer reaches the system on its own: its strokes come to us and only
 * move the cursor if we send them back. That is how the Troll's sensors are
 * read one by one and kept from moving the cursor themselves, while their
 * buttons and wheels are passed through untouched.
 *
 * Only the devices picked for the Troll are ever filtered, so if Bazecor hangs
 * or crashes every other mouse keeps working. The driver releases all filters
 * when the process exits. */
import fs from "fs";
import koffi from "koffi";

/** Interception numbers keyboards 1–10 and mice 11–20. */
export const FIRST_MOUSE = 11;
export const LAST_MOUSE = 20;

const FILTER_MOUSE_ALL = 0xffff;
const FILTER_NONE = 0x0000;
const MOUSE_MOVE_ABSOLUTE = 0x001;

export interface MouseStroke {
  state: number;
  flags: number;
  rolling: number;
  x: number;
  y: number;
  information: number;
}

export interface InterceptionMouse {
  /** Interception device number (11–20); stable while the system runs. */
  device: number;
  /** PnP hardware id, e.g. HID\{00001124-…}_VID&0002046d_PID&b027. */
  hardwareId: string;
}

// Struct and callback types are registered once per process: koffi rejects a
// second declaration with the same name.
const MouseStrokeType = koffi.struct("InterceptionMouseStroke", {
  state: "uint16_t",
  flags: "uint16_t",
  rolling: "int16_t",
  x: "int32_t",
  y: "int32_t",
  information: "uint32_t",
});
const Predicate = koffi.proto("int InterceptionPredicate(int device)");

type Fn = ((...args: unknown[]) => unknown) & { async: (...args: unknown[]) => void };

export class Interception {
  private readonly fns: Record<string, Fn>;

  private readonly context: unknown;

  private filtered: Set<number> = new Set();

  private onStroke: ((device: number, stroke: MouseStroke) => void) | null = null;

  private forwardMotion = false;

  private waiting = false;

  private disposed = false;

  constructor(dllPath: string) {
    if (!fs.existsSync(dllPath)) throw new Error(`interception.dll not found at ${dllPath}`);
    const lib = koffi.load(dllPath);
    this.fns = {
      createContext: lib.func("void *interception_create_context(void)"),
      destroyContext: lib.func("void interception_destroy_context(void *context)"),
      setFilter: lib.func("void interception_set_filter(void *context, InterceptionPredicate *predicate, uint16_t filter)"),
      waitWithTimeout: lib.func("int interception_wait_with_timeout(void *context, uint32_t milliseconds)"),
      receive: lib.func(
        "int interception_receive(void *context, int device, _Out_ InterceptionMouseStroke *stroke, uint32_t nstroke)",
      ),
      send: lib.func("int interception_send(void *context, int device, const InterceptionMouseStroke *stroke, uint32_t nstroke)"),
      getHardwareId: lib.func(
        "uint32_t interception_get_hardware_id(void *context, int device, _Out_ uint8_t *buffer, uint32_t size)",
      ),
    } as unknown as Record<string, Fn>;
    this.context = this.fns.createContext();
    // The DLL loads even with the driver missing; the context is null then.
    if (!this.context) {
      throw new Error("The Interception driver is not installed (or the PC was not restarted after installing it).");
    }
  }

  /** Mice currently known to the driver. */
  listMice(): InterceptionMouse[] {
    const mice: InterceptionMouse[] = [];
    const buffer = Buffer.alloc(1024);
    for (let device = FIRST_MOUSE; device <= LAST_MOUSE; device += 1) {
      buffer.fill(0);
      const size = this.fns.getHardwareId(this.context, device, buffer, buffer.length) as number;
      if (size > 0) {
        // A UTF-16 multi-string: the first entry is the most specific id.
        const hardwareId = buffer.toString("utf16le", 0, Math.min(size, buffer.length)).split("\0")[0];
        mice.push({ device, hardwareId });
      }
    }
    return mice;
  }

  /**
   * Captures the given mice. Every stroke from them goes to onStroke. Their
   * motion is kept from the system (buttons and wheel are passed on), unless
   * forwardMotion is set: then strokes are only observed, which is how the
   * device picker shows which mouse is which.
   */
  capture(devices: number[], onStroke: (device: number, stroke: MouseStroke) => void, forwardMotion = false) {
    this.filtered = new Set(devices);
    this.onStroke = onStroke;
    this.forwardMotion = forwardMotion;
    this.fns.setFilter(this.context, (device: number) => (this.filtered.has(device) ? 1 : 0), FILTER_MOUSE_ALL);
    // Devices no longer in the set must be released explicitly.
    this.fns.setFilter(this.context, (device: number) => (this.filtered.has(device) ? 0 : 1), FILTER_NONE);
    if (!this.waiting) this.wait();
  }

  /** Releases every mouse back to the system. */
  release() {
    this.filtered = new Set();
    this.onStroke = null;
    if (!this.disposed) this.fns.setFilter(this.context, () => 1, FILTER_NONE);
  }

  dispose() {
    if (this.disposed) return;
    this.release();
    this.disposed = true;
    // A wait may still be running on koffi's worker thread; destroy the context
    // once it has returned (it times out within 100 ms).
    if (!this.waiting) this.fns.destroyContext(this.context);
  }

  /** Forwards a stroke unchanged (used for devices we do not own). */
  private forward(device: number, stroke: MouseStroke) {
    this.fns.send(this.context, device, stroke, 1);
  }

  private wait() {
    this.waiting = true;
    // The blocking wait runs on a koffi worker thread so the main process stays responsive.
    this.fns.waitWithTimeout.async(this.context, 100, (err: Error | null, device: number) => {
      this.waiting = false;
      if (this.disposed) {
        this.fns.destroyContext(this.context);
        return;
      }
      if (!err && device > 0) this.drain(device);
      if (this.filtered.size > 0) this.wait();
    });
  }

  /** Handles the one stroke a wait() wake-up announced. receive() blocks when
   * nothing is queued, so it is only called right after a successful wait. */
  private drain(device: number) {
    const stroke = {} as MouseStroke;
    if ((this.fns.receive(this.context, device, stroke, 1) as number) <= 0) return;
    const handler = this.onStroke;
    const ours = handler !== null && this.filtered.has(device);
    if (ours) {
      try {
        handler(device, { ...stroke });
      } catch {
        // A bug in the handler must never swallow the user's clicks.
      }
    }
    if (!ours || this.forwardMotion) {
      this.forward(device, stroke);
    } else if (stroke.state !== 0 || stroke.rolling !== 0) {
      // Buttons and wheel keep working; the motion is ours.
      this.forward(device, { ...stroke, x: 0, y: 0, flags: stroke.flags & ~MOUSE_MOVE_ABSOLUTE });
    }
  }
}

// Keep the type objects referenced.
export const TYPES = { MouseStrokeType, Predicate };
