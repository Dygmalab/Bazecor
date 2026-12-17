import { describe, expect, it } from "vitest";
import { SleeveTracker } from "./tracker";
import { CalibrationSession } from "./calibration";
import { columnSpans, mapCursor, positionToY, resolveX, yToPosition } from "./mapper";
import { Rect, SensorDelta, TrollCalibration } from "./types";

const calibration: TrollCalibration = {
  travel: 1000,
  sensors: [
    { slideAxis: "y", slideSign: 1, rotateSign: 1, scale: 1 },
    { slideAxis: "y", slideSign: 1, rotateSign: 1, scale: 1 },
  ],
};

describe("SleeveTracker", () => {
  // No edge margin and a 10 ms fusion window unless a test says otherwise.
  const make = (start: number) => new SleeveTracker(calibration, 0, start, 10);

  it("integrates slide deltas into a normalized position", () => {
    const tracker = make(0);
    tracker.feed({ sensor: 0, dx: 0, dy: 250, t: 0 });
    tracker.flush(10);
    expect(tracker.getPosition()).toBeCloseTo(0.25);
  });

  it("clamps at the stops so drift is discarded there", () => {
    const tracker = make(0.5);
    tracker.feed({ sensor: 0, dx: 0, dy: -5000, t: 0 });
    tracker.flush(10);
    expect(tracker.getPosition()).toBe(0);
    // Back down from the stop: counts from exactly 0, the overshoot is gone.
    tracker.feed({ sensor: 0, dx: 0, dy: 100, t: 20 });
    tracker.flush(30);
    expect(tracker.getPosition()).toBeCloseTo(0.1);
  });

  it("does not double-count while two sensors see the sleeve", () => {
    const tracker = make(0);
    tracker.feed({ sensor: 0, dx: 0, dy: 100, t: 0 });
    tracker.feed({ sensor: 1, dx: 0, dy: 95, t: 2 });
    tracker.feed({ sensor: 0, dx: 0, dy: 100, t: 10 });
    tracker.feed({ sensor: 1, dx: 0, dy: 98, t: 12 });
    tracker.flush(20);
    expect(tracker.getPosition()).toBeCloseTo(0.2);
  });

  it("keeps the real motion when the other sensor only sends noise", () => {
    // The sensor the sleeve has left keeps reporting ±1: it must not win.
    const tracker = make(0);
    for (let t = 0; t < 100; t += 9) {
      tracker.feed({ sensor: 0, dx: 1, dy: 0, t });
      tracker.feed({ sensor: 1, dx: 0, dy: 30, t: t + 1 });
    }
    tracker.flush(1000);
    expect(tracker.getPosition()).toBeCloseTo(0.36, 2);
  });

  it("applies the last window when the sleeve stops (flush)", () => {
    const tracker = make(0);
    const first = tracker.feed({ sensor: 1, dx: 0, dy: 120, t: 0 });
    expect(first).toBeNull();
    expect(tracker.flush(5)).toBeNull();
    expect(tracker.flush(10)?.position).toBeCloseTo(0.12);
  });

  it("saturates before the stop with an edge margin", () => {
    // 10% at each end: 800 of the 1000 counts span the screen.
    const tracker = new SleeveTracker(calibration, 0.1, 0, 10);
    tracker.feed({ sensor: 0, dx: 0, dy: 800, t: 0 });
    tracker.flush(10);
    expect(tracker.getPosition()).toBe(1);
  });

  it("reports rotation on the axis that is not the slide one", () => {
    const tracker = new SleeveTracker(
      { travel: 1000, sensors: [{ slideAxis: "x", slideSign: -1, rotateSign: -1, scale: 1 }] },
      0,
      0.5,
      10,
    );
    tracker.feed({ sensor: 0, dx: -100, dy: 7, t: 0 });
    const motion = tracker.flush(10);
    expect(motion?.rotate).toBe(-7);
    expect(motion?.position).toBeCloseTo(0.6);
  });
});

describe("SleeveTracker.setPosition", () => {
  it("re-anchors the position and drops the motion still pending", () => {
    const tracker = new SleeveTracker(calibration, 0, 0.9, 10);
    tracker.feed({ sensor: 0, dx: 50, dy: 50, t: 0 });
    tracker.setPosition(0.25);
    expect(tracker.flush(100)).toBeNull();
    expect(tracker.getPosition()).toBeCloseTo(0.25);
  });
});

describe("CalibrationSession", () => {
  // Sensor 0 is mounted with the slide on -X; sensor 1 rotated 180° (slide on +X).
  const slide = (from: number, to: number, t0: number): SensorDelta[] => {
    const events: SensorDelta[] = [];
    const step = from < to ? 10 : -10;
    let t = t0;
    for (let p = from; p !== to; p += step) {
      t += 8;
      // Sleeve over sensor 0 on the top half, over sensor 1 on the bottom half.
      if (p < 600) events.push({ sensor: 0, dx: -step, dy: 0, t });
      if (p >= 400) events.push({ sensor: 1, dx: step, dy: 0, t: t + 1 });
    }
    return events;
  };

  it("derives axes, directions and travel", () => {
    const session = new CalibrationSession(2);
    slide(0, 1000, 0).forEach(e => session.add(e));
    session.next();
    slide(1000, 0, 10000).forEach(e => session.add(e));
    session.next();
    // Rotate right at the top: only sensor 0 sees it, on its Y axis, negative.
    for (let i = 0; i < 10; i += 1) session.add({ sensor: 0, dx: 0, dy: -10, t: 20000 + i * 8 });
    session.next();
    expect(session.step).toBe("done");

    const { calibration: result, travelDown, travelUp } = session.finish();
    expect(result.sensors[0]).toMatchObject({ slideAxis: "x", slideSign: -1, rotateSign: -1 });
    expect(result.sensors[1]).toMatchObject({ slideAxis: "x", slideSign: 1, rotateSign: 1 });
    // The handoff may count at most one report (10 counts here) twice.
    [travelDown, travelUp, result.travel].forEach(v => expect(Math.abs(v - 1000)).toBeLessThanOrEqual(15));
  });

  it("fails with a clear message when a sensor never saw the sleeve", () => {
    const session = new CalibrationSession(2);
    session.add({ sensor: 0, dx: 0, dy: 500, t: 0 });
    session.next();
    session.next();
    session.next();
    expect(() => session.finish()).toThrow(/Sensor 2/);
  });
});

describe("mapper", () => {
  // 27" 1440p on the left, 24" 1080p on the right, bottoms not aligned.
  const sideBySide: Rect[] = [
    { x: 0, y: 0, width: 2560, height: 1440 },
    { x: 2560, y: 200, width: 1920, height: 1080 },
  ];
  // A 1080p monitor stacked on top of a 1440p one.
  const stacked: Rect[] = [
    { x: 0, y: 0, width: 2560, height: 1440 },
    { x: 320, y: -1080, width: 1920, height: 1080 },
  ];

  it("maps the stops to the first and last row of the monitor under the cursor", () => {
    expect(mapCursor(sideBySide, 100, 100, 0)).toEqual({ x: 100, y: 0 });
    expect(mapCursor(sideBySide, 100, 100, 1)).toEqual({ x: 100, y: 1439 });
    expect(mapCursor(sideBySide, 3000, 3000, 0)).toEqual({ x: 3000, y: 200 });
    expect(mapCursor(sideBySide, 3000, 3000, 1)).toEqual({ x: 3000, y: 1279 });
  });

  it("keeps the proportion when crossing to a monitor of another height", () => {
    const left = mapCursor(sideBySide, 2550, 2550, 0.5);
    const right = mapCursor(sideBySide, 2550, 2570, 0.5);
    expect(left.y).toBe(Math.round(0.5 * 1439));
    expect(right.y).toBe(200 + Math.round(0.5 * 1079));
  });

  it("spans stacked monitors in one column", () => {
    expect(columnSpans(stacked, 1000)).toEqual([[-1080, 1440]]);
    expect(mapCursor(stacked, 1000, 1000, 0).y).toBe(-1080);
    expect(mapCursor(stacked, 1000, 1000, 1).y).toBe(1439);
    // Outside the top monitor's width only the bottom one is in the column.
    expect(columnSpans(stacked, 100)).toEqual([[0, 1440]]);
  });

  it("skips vertical gaps between monitors", () => {
    const spans = columnSpans(
      [
        { x: 0, y: 0, width: 100, height: 100 },
        { x: 0, y: 150, width: 100, height: 100 },
      ],
      50,
    );
    expect(spans).toEqual([
      [0, 100],
      [150, 250],
    ]);
    expect(positionToY(spans, 0.5)).toBe(150);
    expect(positionToY(spans, 1)).toBe(249);
  });

  it("inverts the mapping to start from the current cursor row", () => {
    const spans = columnSpans(stacked, 1000);
    [0, 0.25, 0.5, 1].forEach(p => expect(yToPosition(spans, positionToY(spans, p))).toBeCloseTo(p, 3));
  });

  it("clamps horizontal moves to the desktop", () => {
    expect(resolveX(sideBySide, 100, -50)).toBe(0);
    expect(resolveX(sideBySide, 4000, 9999)).toBe(4479);
  });
});

describe("describeHardwareId", () => {
  it("reads Bluetooth and USB vendor ids", async () => {
    const { describeHardwareId } = await import("./windows/hardwareId");
    expect(describeHardwareId("HID\\{00001812-0000-1000-8000-00805f9b34fb}_Dev_VID&02046d_PID&b041_REV&0009&Col01")).toBe(
      "Logitech (046D:B041) · Bluetooth",
    );
    expect(describeHardwareId("HID\\VID_046D&PID_C52B&MI_01&Col01")).toBe("Logitech (046D:C52B)");
  });
});
