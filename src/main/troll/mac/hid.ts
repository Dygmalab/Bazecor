/* Pure helpers of the macOS host (no FFI), so they can be tested on any OS. */

/** One HID input value, turned into what the Troll cares about. */
export type HidEvent =
  | { kind: "move"; dx: number; dy: number }
  | { kind: "button"; button: number; down: boolean }
  | { kind: "wheel"; vertical: number; horizontal: number };

const GENERIC_DESKTOP = 0x01;
const BUTTON = 0x09;
const CONSUMER = 0x0c;
const X = 0x30;
const Y = 0x31;
const WHEEL = 0x38;
const AC_PAN = 0x238;

/** IOKit reports each element of a report on its own (X, then Y, then …), so a
 * move carries one axis; the tracker adds them up per window anyway. */
export function classifyHidValue(usagePage: number, usage: number, value: number): HidEvent | null {
  if (usagePage === GENERIC_DESKTOP && value !== 0) {
    if (usage === X) return { kind: "move", dx: value, dy: 0 };
    if (usage === Y) return { kind: "move", dx: 0, dy: value };
    if (usage === WHEEL) return { kind: "wheel", vertical: value, horizontal: 0 };
  }
  if (usagePage === CONSUMER && usage === AC_PAN && value !== 0) return { kind: "wheel", vertical: 0, horizontal: value };
  // Buttons 1–5: primary, secondary, middle, back, forward (CoreGraphics numbers them from 0).
  if (usagePage === BUTTON && usage >= 1 && usage <= 5) return { kind: "button", button: usage - 1, down: value !== 0 };
  return null;
}

export interface MacMouseProps {
  vendorId: number;
  productId: number;
  product: string;
  manufacturer: string;
  serial: string;
  locationId: number;
  transport: string;
}

const hex4 = (n: number) => n.toString(16).toUpperCase().padStart(4, "0");

/** Stable id (to restore the chosen sensors next time) and readable name.
 * Two identical Logis share vendor and product, so the serial number (or the
 * location, when there is none) tells them apart. */
export function describeMacMouse(p: MacMouseProps): { hardwareId: string; label: string } {
  const unique = p.serial || `loc-${p.locationId.toString(16)}`;
  const name = p.product || p.manufacturer || "Mouse";
  const bus = /bluetooth/i.test(p.transport) ? " · Bluetooth" : "";
  return {
    hardwareId: `${hex4(p.vendorId)}:${hex4(p.productId)}:${unique}`,
    label: `${name} (${hex4(p.vendorId)}:${hex4(p.productId)})${bus}`,
  };
}

/** Click count of a posted mouse-down: macOS apps read double and triple
 * clicks from it, a posted event doesn't get one by itself. */
export class ClickCounter {
  private button = -1;

  private t = Number.NEGATIVE_INFINITY;

  private x = 0;

  private y = 0;

  private count = 0;

  constructor(
    private readonly intervalMs = 500,
    private readonly slop = 4,
  ) {}

  down(button: number, t: number, x: number, y: number): number {
    const again =
      button === this.button &&
      t - this.t <= this.intervalMs &&
      Math.abs(x - this.x) <= this.slop &&
      Math.abs(y - this.y) <= this.slop;
    this.count = again ? this.count + 1 : 1;
    Object.assign(this, { button, t, x, y });
    return this.count;
  }

  /** The release carries the same count as its press. */
  up(button: number): number {
    return button === this.button ? this.count : 1;
  }
}

/** IOReturn codes from IOHIDDeviceOpen, explained for the Troll page. */
export function describeOpenError(code: number, seize: boolean): string {
  // eslint-disable-next-line no-bitwise
  const hex = `0x${(code >>> 0).toString(16)}`;
  // eslint-disable-next-line no-bitwise
  switch (code >>> 0) {
    case 0xe00002c5: // kIOReturnExclusiveAccess
      return `Another app holds the sensor exclusively (${hex}). Close the troll-probe or the other Bazecor and try again.`;
    case 0xe00002e2: // kIOReturnNotPermitted
    case 0xe00002c1: // kIOReturnNotPrivileged
      return seize
        ? `macOS refused exclusive access to the sensor (${hex}). Check that Input Monitoring is allowed and restart Bazecor; if it already is, tell the Troll team: seizing a mouse may need more than that on this macOS version.`
        : `macOS refused to open the sensor (${hex}). Allow Input Monitoring for Bazecor and restart it.`;
    default:
      return `macOS could not open the sensor (${hex}). Is it still connected?`;
  }
}
