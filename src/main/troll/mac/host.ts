/* macOS host, through koffi (no native code to compile):
 *
 *  - IOKit HID reads each sensor mouse. While running or calibrating the device
 *    is opened with kIOHIDOptionsTypeSeizeDevice, so macOS stops moving the
 *    cursor with it; its buttons and wheel are then posted back as events.
 *    Needs Input Monitoring.
 *  - CoreGraphics moves the cursor by posting mouse-moved (or -dragged) events,
 *    so hover and drags work as with a real mouse. Posting needs Accessibility;
 *    without it the cursor is warped instead (moves, but apps see no events).
 *
 * HID callbacks are delivered on a private run-loop mode that a timer pumps,
 * the same in Electron's main process and in plain Node (the troll-probe),
 * where nothing else runs a CFRunLoop. */
import koffi from "koffi";
import type { CaptureMode, MotionHandler, TrollHost, TrollPermissions } from "../host";
import type { Rect, TrollMouse } from "../types";
import { ClickCounter, HidEvent, classifyHidValue, describeMacMouse, describeOpenError } from "./hid";

const FRAMEWORKS = "/System/Library/Frameworks";

// Types are registered once per process: koffi rejects a second declaration with the same name.
const CGPoint = koffi.struct("TrollCGPoint", { x: "double", y: "double" });
const CGSize = koffi.struct("TrollCGSize", { width: "double", height: "double" });
koffi.struct("TrollCGRect", { origin: CGPoint, size: CGSize });
const ValueCallback = koffi.proto("void TrollHIDValueCallback(intptr_t context, int result, void *sender, void *value)");

/** C prototypes per framework. Plain data so mac.test.ts can parse them on any OS. */
export const PROTOTYPES: Record<string, string[]> = {
  CoreFoundation: [
    "void *CFStringCreateWithCString(void *alloc, const char *cStr, uint32_t encoding)",
    "bool CFStringGetCString(void *str, void *buffer, long size, uint32_t encoding)",
    "bool CFNumberGetValue(void *number, long type, void *valuePtr)",
    "unsigned long CFGetTypeID(void *cf)",
    "unsigned long CFStringGetTypeID()",
    "unsigned long CFNumberGetTypeID()",
    "long CFSetGetCount(void *set)",
    "void CFSetGetValues(void *set, void *values)",
    "void *CFRetain(void *cf)",
    "void CFRelease(void *cf)",
    "void *CFRunLoopGetCurrent()",
    "int CFRunLoopRunInMode(void *mode, double seconds, bool returnAfterSourceHandled)",
  ],
  IOKit: [
    "void *IOHIDManagerCreate(void *alloc, uint32_t options)",
    "void IOHIDManagerSetDeviceMatching(void *manager, void *matching)",
    "void IOHIDManagerScheduleWithRunLoop(void *manager, void *runLoop, void *mode)",
    "void *IOHIDManagerCopyDevices(void *manager)",
    "bool IOHIDDeviceConformsTo(void *device, uint32_t usagePage, uint32_t usage)",
    "void *IOHIDDeviceGetProperty(void *device, void *key)",
    "uint32_t IOHIDDeviceGetService(void *device)",
    "int IORegistryEntryGetRegistryEntryID(uint32_t entry, void *entryID)",
    "int IOHIDDeviceOpen(void *device, uint32_t options)",
    "int IOHIDDeviceClose(void *device, uint32_t options)",
    "void IOHIDDeviceScheduleWithRunLoop(void *device, void *runLoop, void *mode)",
    "void IOHIDDeviceUnscheduleFromRunLoop(void *device, void *runLoop, void *mode)",
    "void IOHIDDeviceRegisterInputValueCallback(void *device, TrollHIDValueCallback *callback, intptr_t context)",
    "void *IOHIDValueGetElement(void *value)",
    "long IOHIDValueGetIntegerValue(void *value)",
    "uint32_t IOHIDElementGetUsagePage(void *element)",
    "uint32_t IOHIDElementGetUsage(void *element)",
    "int IOHIDCheckAccess(int requestType)",
  ],
  CoreGraphics: [
    "int CGGetActiveDisplayList(uint32_t maxDisplays, void *displays, void *count)",
    "TrollCGRect CGDisplayBounds(uint32_t display)",
    "void *CGEventCreate(void *source)",
    "TrollCGPoint CGEventGetLocation(void *event)",
    "void *CGEventCreateMouseEvent(void *source, uint32_t type, TrollCGPoint position, uint32_t button)",
    "void *CGEventCreateScrollWheelEvent2(void *source, uint32_t units, uint32_t wheelCount, int32_t wheel1, int32_t wheel2, int32_t wheel3)",
    "void CGEventSetIntegerValueField(void *event, uint32_t field, int64_t value)",
    "void CGEventPost(uint32_t tap, void *event)",
    "int CGWarpMouseCursorPosition(TrollCGPoint position)",
    "int CGAssociateMouseAndMouseCursorPosition(bool connected)",
    "bool CGEventSourceButtonState(int32_t stateID, uint32_t button)",
    "bool CGEventSourceKeyState(int32_t stateID, uint16_t key)",
  ],
  ApplicationServices: ["bool AXIsProcessTrusted()"],
};

export const functionName = (prototype: string) => /([A-Za-z0-9_]+)\(/.exec(prototype)?.[1] ?? "";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Fn = (...args: any[]) => any;

const UTF8 = 0x08000100; // kCFStringEncodingUTF8
const SINT64 = 4; // kCFNumberSInt64Type
const SEIZE = 0x01; // kIOHIDOptionsTypeSeizeDevice
const GENERIC_DESKTOP = 0x01;
const MOUSE = 0x02;
const LISTEN_EVENT = 1; // kIOHIDRequestTypeListenEvent
const HID_TAP = 0; // kCGHIDEventTap
const COMBINED_STATE = 0; // kCGEventSourceStateCombinedSessionState
const LINE_UNITS = 1; // kCGScrollEventUnitLine
const PIXEL_UNITS = 0; // kCGScrollEventUnitPixel
/** macOS virtual key codes of F13 … F20 (kVK_F13 …). */
const MAC_F_KEYS: Record<string, number> = {
  F13: 0x69,
  F14: 0x6b,
  F15: 0x71,
  F16: 0x6a,
  F17: 0x40,
  F18: 0x4f,
  F19: 0x50,
  F20: 0x5a,
};
const FIELD_CLICK_STATE = 1; // kCGMouseEventClickState
const FIELD_DELTA_X = 4; // kCGMouseEventDeltaX
const FIELD_DELTA_Y = 5; // kCGMouseEventDeltaY
const PUMP_MS = 1;

/** CGEventType per button: [down, up, dragged]. */
const BUTTON_EVENTS: Record<number, [number, number, number]> = {
  0: [1, 2, 6], // left
  1: [3, 4, 7], // right
};
const OTHER_EVENTS: [number, number, number] = [25, 26, 27];
const MOUSE_MOVED = 5;

export interface MacHost extends TrollHost {
  permissions(): TrollPermissions;
}

export function createMacHost(): MacHost {
  const api: Record<string, Fn> = {};
  Object.entries(PROTOTYPES).forEach(([framework, prototypes]) => {
    const lib = koffi.load(`${FRAMEWORKS}/${framework}.framework/${framework}`);
    prototypes.forEach(p => {
      api[functionName(p)] = lib.func(p);
    });
  });

  // Kept for the life of the process: a handful of constant strings.
  const cfString = (s: string) => api.CFStringCreateWithCString(null, s, UTF8);
  const MODE = cfString("TrollHIDMode");
  const KEY = {
    vendorId: cfString("VendorID"),
    productId: cfString("ProductID"),
    product: cfString("Product"),
    manufacturer: cfString("Manufacturer"),
    serial: cfString("SerialNumber"),
    locationId: cfString("LocationID"),
    transport: cfString("Transport"),
  };
  const STRING_TYPE = api.CFStringGetTypeID();
  const NUMBER_TYPE = api.CFNumberGetTypeID();
  const runLoop = api.CFRunLoopGetCurrent();

  const pump = () => api.CFRunLoopRunInMode(MODE, 0, false);

  // Matches every HID device; mice are picked with IOHIDDeviceConformsTo. Not
  // opened as a whole (like hidapi): only the sensors are opened, one by one.
  const manager = api.IOHIDManagerCreate(null, 0);
  api.IOHIDManagerSetDeviceMatching(manager, null);
  api.IOHIDManagerScheduleWithRunLoop(manager, runLoop, MODE);

  const stringProp = (device: unknown, key: unknown): string => {
    const value = api.IOHIDDeviceGetProperty(device, key);
    if (!value || api.CFGetTypeID(value) !== STRING_TYPE) return "";
    const buffer = Buffer.alloc(512);
    if (!api.CFStringGetCString(value, buffer, buffer.length, UTF8)) return "";
    return buffer.toString("utf8", 0, Math.max(0, buffer.indexOf(0)));
  };
  const numberProp = (device: unknown, key: unknown): number => {
    const value = api.IOHIDDeviceGetProperty(device, key);
    if (!value || api.CFGetTypeID(value) !== NUMBER_TYPE) return 0;
    const buffer = Buffer.alloc(8);
    return api.CFNumberGetValue(value, SINT64, buffer) ? Number(buffer.readBigInt64LE()) : 0;
  };
  const registryId = (device: unknown): number => {
    const buffer = Buffer.alloc(8);
    api.IORegistryEntryGetRegistryEntryID(api.IOHIDDeviceGetService(device), buffer);
    return Number(buffer.readBigUInt64LE());
  };

  /** Registry entry id → retained IOHIDDeviceRef. */
  const known = new Map<number, unknown>();

  // --- reading the sensors ---------------------------------------------------
  let handler: MotionHandler | null = null;
  let seized = false;
  /** Opened devices; a callback's context is the index here. */
  let open: { device: number; ref: unknown; options: number }[] = [];
  let pumpTimer: NodeJS.Timeout | null = null;
  const clicks = new ClickCounter();
  let trustedAt = Number.NEGATIVE_INFINITY;
  let trusted = false;

  /** Accessibility, re-read every few seconds (it can be granted while running). */
  const isTrusted = () => {
    const now = performance.now();
    if (now - trustedAt > 2000) {
      trusted = Boolean(api.AXIsProcessTrusted());
      trustedAt = now;
    }
    return trusted;
  };

  const cursor = (): { x: number; y: number } => {
    const event = api.CGEventCreate(null);
    const point = api.CGEventGetLocation(event);
    api.CFRelease(event);
    return point;
  };

  const post = (event: unknown) => {
    if (!event) return;
    api.CGEventPost(HID_TAP, event);
    api.CFRelease(event);
  };

  /** A seized device's buttons and wheel don't reach macOS: post them. */
  const forward = (event: HidEvent) => {
    if (!isTrusted()) return;
    const at = cursor();
    if (event.kind === "button") {
      const [down, up] = BUTTON_EVENTS[event.button] ?? OTHER_EVENTS;
      const mouse = api.CGEventCreateMouseEvent(null, event.down ? down : up, at, event.button);
      const count = event.down ? clicks.down(event.button, performance.now(), at.x, at.y) : clicks.up(event.button);
      api.CGEventSetIntegerValueField(mouse, FIELD_CLICK_STATE, count);
      post(mouse);
    } else if (event.kind === "wheel") {
      // HID pan is positive to the right, CoreGraphics' second wheel to the left.
      post(api.CGEventCreateScrollWheelEvent2(null, LINE_UNITS, 2, event.vertical, -event.horizontal, 0));
    }
  };

  const onValue = koffi.register((context: number, _result: number, _sender: unknown, value: unknown) => {
    const slot = open[Number(context)];
    if (!slot || !handler) return;
    const element = api.IOHIDValueGetElement(value);
    const event = classifyHidValue(
      api.IOHIDElementGetUsagePage(element),
      api.IOHIDElementGetUsage(element),
      Number(api.IOHIDValueGetIntegerValue(value)),
    );
    if (!event) return;
    if (event.kind === "move") handler(slot.device, event.dx, event.dy);
    else if (seized) forward(event);
  }, koffi.pointer(ValueCallback));

  const host: MacHost = {
    permissions: () => ({
      inputMonitoring: api.IOHIDCheckAccess(LISTEN_EVENT) === 0, // kIOHIDAccessTypeGranted
      accessibility: Boolean(api.AXIsProcessTrusted()),
    }),

    listMice(): TrollMouse[] {
      pump();
      const set = api.IOHIDManagerCopyDevices(manager);
      if (!set) return [];
      const count = Number(api.CFSetGetCount(set));
      const values = koffi.alloc("void *", Math.max(count, 1));
      api.CFSetGetValues(set, values);
      const refs: unknown[] = count > 0 ? koffi.decode(values, "void *", count) : [];
      koffi.free(values);
      const mice: TrollMouse[] = [];
      refs.forEach(ref => {
        if (!api.IOHIDDeviceConformsTo(ref, GENERIC_DESKTOP, MOUSE)) return;
        const device = registryId(ref);
        if (!known.has(device)) known.set(device, api.CFRetain(ref));
        const { hardwareId, label } = describeMacMouse({
          vendorId: numberProp(ref, KEY.vendorId),
          productId: numberProp(ref, KEY.productId),
          product: stringProp(ref, KEY.product),
          manufacturer: stringProp(ref, KEY.manufacturer),
          serial: stringProp(ref, KEY.serial),
          locationId: numberProp(ref, KEY.locationId),
          transport: stringProp(ref, KEY.transport),
        });
        mice.push({ device, hardwareId, label });
      });
      api.CFRelease(set);
      return mice.sort((a, b) => a.device - b.device);
    },

    capture(devices: number[], onMotion: MotionHandler, mode: CaptureMode) {
      host.release();
      seized = mode === "seize";
      const options = seized ? SEIZE : 0;
      let failure: number | null = null;
      devices.forEach(device => {
        const ref = known.get(device);
        if (!ref || failure !== null) return;
        api.IOHIDDeviceRegisterInputValueCallback(ref, onValue, open.length);
        api.IOHIDDeviceScheduleWithRunLoop(ref, runLoop, MODE);
        const result = api.IOHIDDeviceOpen(ref, options);
        if (result !== 0) {
          api.IOHIDDeviceRegisterInputValueCallback(ref, null, 0);
          api.IOHIDDeviceUnscheduleFromRunLoop(ref, runLoop, MODE);
          failure = result;
          return;
        }
        open.push({ device, ref, options });
      });
      if (failure !== null) {
        host.release();
        throw new Error(describeOpenError(failure, seized));
      }
      handler = onMotion;
      isTrusted();
      pumpTimer = setInterval(pump, PUMP_MS);
    },

    release() {
      if (pumpTimer) clearInterval(pumpTimer);
      pumpTimer = null;
      handler = null;
      open.forEach(({ ref, options }) => {
        api.IOHIDDeviceRegisterInputValueCallback(ref, null, 0);
        api.IOHIDDeviceUnscheduleFromRunLoop(ref, runLoop, MODE);
        api.IOHIDDeviceClose(ref, options);
      });
      open = [];
    },

    dispose() {
      host.release();
      koffi.unregister(onValue);
      known.forEach(ref => api.CFRelease(ref));
      known.clear();
      api.CFRelease(manager);
    },

    getCursorPos() {
      const { x, y } = cursor();
      return { x: Math.round(x), y: Math.round(y) };
    },

    setCursorPos(x: number, y: number) {
      const target = { x: Math.round(x), y: Math.round(y) };
      if (!isTrusted()) {
        api.CGWarpMouseCursorPosition(target);
        api.CGAssociateMouseAndMouseCursorPosition(true);
        return;
      }
      // A held button makes it a drag, so dragging with the Troll works.
      const held = [0, 1, 2].find(b => api.CGEventSourceButtonState(COMBINED_STATE, b));
      const type = held === undefined ? MOUSE_MOVED : (BUTTON_EVENTS[held] ?? OTHER_EVENTS)[2];
      const from = cursor();
      const event = api.CGEventCreateMouseEvent(null, type, target, held ?? 0);
      api.CGEventSetIntegerValueField(event, FIELD_DELTA_X, Math.round(target.x - from.x));
      api.CGEventSetIntegerValueField(event, FIELD_DELTA_Y, Math.round(target.y - from.y));
      post(event);
    },

    getMonitors(): Rect[] {
      const ids = Buffer.alloc(4 * 16);
      const count = Buffer.alloc(4);
      if (api.CGGetActiveDisplayList(16, ids, count) !== 0) return [];
      return Array.from({ length: count.readUInt32LE() }, (_, i) => {
        const { origin, size } = api.CGDisplayBounds(ids.readUInt32LE(i * 4));
        return { x: origin.x, y: origin.y, width: size.width, height: size.height };
      });
    },

    anyMouseButtonDown: () => [0, 1, 2, 3, 4].some(b => api.CGEventSourceButtonState(COMBINED_STATE, b)),

    isKeyDown: (key: string) => key in MAC_F_KEYS && Boolean(api.CGEventSourceKeyState(COMBINED_STATE, MAC_F_KEYS[key])),

    scroll(pixels: number) {
      const amount = Math.round(pixels);
      // CoreGraphics' wheel is positive upwards. Posting needs Accessibility.
      if (amount !== 0 && isTrusted()) post(api.CGEventCreateScrollWheelEvent2(null, PIXEL_UNITS, 1, -amount, 0, 0));
    },
  };
  return host;
}
