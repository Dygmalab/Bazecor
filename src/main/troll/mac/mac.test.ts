import { describe, expect, it } from "vitest";
import koffi from "koffi";
import { ClickCounter, classifyHidValue, describeMacMouse, describeOpenError } from "./hid";
// Only declares koffi types; the frameworks load in createMacHost(), so this runs on any OS.
import { PROTOTYPES, functionName } from "./host";

describe("macOS host prototypes", () => {
  it("are all valid C prototypes for koffi", () => {
    const all = Object.values(PROTOTYPES).flat();
    expect(all.length).toBeGreaterThan(30);
    all.forEach(prototype => {
      const name = functionName(prototype);
      expect(name).not.toBe("");
      // Renamed: koffi registers a prototype's name as a type, and these names must stay free.
      expect(() => koffi.proto(prototype.replace(`${name}(`, `TrollCheck_${name}(`))).not.toThrow();
    });
  });
});

describe("classifyHidValue", () => {
  it("turns X, Y, wheel, pan and buttons into Troll events", () => {
    expect(classifyHidValue(0x01, 0x30, -3)).toEqual({ kind: "move", dx: -3, dy: 0 });
    expect(classifyHidValue(0x01, 0x31, 5)).toEqual({ kind: "move", dx: 0, dy: 5 });
    expect(classifyHidValue(0x01, 0x38, 1)).toEqual({ kind: "wheel", vertical: 1, horizontal: 0 });
    expect(classifyHidValue(0x0c, 0x238, -1)).toEqual({ kind: "wheel", vertical: 0, horizontal: -1 });
    expect(classifyHidValue(0x09, 1, 1)).toEqual({ kind: "button", button: 0, down: true });
    expect(classifyHidValue(0x09, 2, 0)).toEqual({ kind: "button", button: 1, down: false });
  });

  it("ignores zero motion and other elements", () => {
    expect(classifyHidValue(0x01, 0x30, 0)).toBeNull();
    expect(classifyHidValue(0xff00, 1, 7)).toBeNull();
    expect(classifyHidValue(0x09, 9, 1)).toBeNull();
  });
});

describe("describeMacMouse", () => {
  const logi = {
    vendorId: 0x046d,
    productId: 0xb041,
    product: "ERGO M575",
    manufacturer: "Logitech",
    serial: "",
    locationId: 0x3a1b2c,
    transport: "Bluetooth Low Energy",
  };

  it("names the mouse and tells identical ones apart", () => {
    expect(describeMacMouse(logi)).toEqual({ hardwareId: "046D:B041:loc-3a1b2c", label: "ERGO M575 (046D:B041) · Bluetooth" });
    expect(describeMacMouse({ ...logi, serial: "AB12" }).hardwareId).toBe("046D:B041:AB12");
    expect(describeMacMouse({ ...logi, product: "", transport: "USB" }).label).toBe("Logitech (046D:B041)");
  });
});

describe("ClickCounter", () => {
  it("counts double clicks on the same spot only", () => {
    const clicks = new ClickCounter();
    expect(clicks.down(0, 0, 100, 100)).toBe(1);
    expect(clicks.up(0)).toBe(1);
    expect(clicks.down(0, 200, 101, 100)).toBe(2);
    expect(clicks.up(0)).toBe(2);
    expect(clicks.down(0, 1000, 101, 100)).toBe(1); // too late
    expect(clicks.down(0, 1100, 150, 100)).toBe(1); // moved
    expect(clicks.down(1, 1200, 150, 100)).toBe(1); // other button
  });
});

describe("describeOpenError", () => {
  it("explains the IOReturn codes the user can act on", () => {
    expect(describeOpenError(-536870203, false)).toMatch(/Another app holds the sensor/); // 0xe00002c5
    expect(describeOpenError(0xe00002e2, true)).toMatch(/exclusive access .*0xe00002e2/);
    expect(describeOpenError(0xe00002e2, false)).toMatch(/Input Monitoring/);
  });
});
