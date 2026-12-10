import { DEFAULT_WINDOW_MS, SensorFusion } from "./tracker";
import { Axis, SensorConfig, SensorDelta, Sign, TrollCalibration } from "./types";

/** The guided steps, in order. The user starts with the sleeve against the top stop. */
export const CALIBRATION_STEPS = ["toBottom", "toTop", "rotateRight"] as const;
export type CalibrationStep = (typeof CALIBRATION_STEPS)[number];

/** Below this many counts a sensor is considered not to have seen the motion. */
const MIN_COUNTS = 30;

export interface CalibrationResult {
  calibration: TrollCalibration;
  /** Travel measured on each pass, so the UI can show how consistent they were. */
  travelDown: number;
  travelUp: number;
}

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
const sign = (v: number): Sign => (v < 0 ? -1 : 1);

/** Integrates slide counts with the same sensor fusion as the tracker, but
 * without clamping (the stops are what we are measuring). */
export function integrateSlide(events: SensorDelta[], sensors: SensorConfig[], windowMs = DEFAULT_WINDOW_MS): number {
  const fusion = new SensorFusion(sensors, windowMs);
  const total = events.reduce((acc, e) => acc + (fusion.feed(e)?.slide ?? 0), 0);
  return total + (fusion.flush(Number.POSITIVE_INFINITY)?.slide ?? 0);
}

/**
 * Records the three calibration passes and derives, per sensor, which raw axis
 * is the slide one and in which direction, plus the full travel in counts.
 *
 *  1. toBottom: from the top stop, slide all the way to the bottom stop.
 *  2. toTop: slide back to the top stop.
 *  3. rotateRight: rotate the sleeve in the direction that should move the cursor right.
 */
export class CalibrationSession {
  private stepIndex = 0;

  private readonly events: Record<CalibrationStep, SensorDelta[]> = { toBottom: [], toTop: [], rotateRight: [] };

  constructor(private readonly sensorCount: number) {}

  get step(): CalibrationStep | "done" {
    return this.stepIndex < CALIBRATION_STEPS.length ? CALIBRATION_STEPS[this.stepIndex] : "done";
  }

  /** Raw counts recorded in the current step, per sensor (for live feedback). */
  activity(): number[] {
    const counts = new Array(this.sensorCount).fill(0);
    if (this.step === "done") return counts;
    this.events[this.step].forEach(e => {
      counts[e.sensor] += Math.abs(e.dx) + Math.abs(e.dy);
    });
    return counts;
  }

  add(delta: SensorDelta) {
    if (this.step === "done" || delta.sensor >= this.sensorCount) return;
    this.events[this.step].push(delta);
  }

  next() {
    if (this.stepIndex < CALIBRATION_STEPS.length) this.stepIndex += 1;
  }

  /** Derives the calibration. Throws with a message meant for the user. */
  finish(): CalibrationResult {
    const slideEvents = [...this.events.toBottom, ...this.events.toTop];
    const sensors: SensorConfig[] = [];

    for (let s = 0; s < this.sensorCount; s += 1) {
      const mine = slideEvents.filter(e => e.sensor === s);
      const absX = sum(mine.map(e => Math.abs(e.dx)));
      const absY = sum(mine.map(e => Math.abs(e.dy)));
      if (absX + absY < MIN_COUNTS) {
        throw new Error(`Sensor ${s + 1} did not see the sleeve slide. Check that it faces the sleeve along its travel.`);
      }
      const slideAxis: Axis = absX >= absY ? "x" : "y";
      const down = sum(this.events.toBottom.filter(e => e.sensor === s).map(e => (slideAxis === "x" ? e.dx : e.dy)));
      const up = sum(this.events.toTop.filter(e => e.sensor === s).map(e => (slideAxis === "x" ? e.dx : e.dy)));
      // Moving down should be positive; the return pass counts too, inverted.
      sensors.push({ slideAxis, slideSign: sign(down - up), rotateSign: 1, scale: 1 });
    }

    // Rotation direction: measured on the sensors that saw the sleeve turn.
    // A sensor that did not (the sleeve was not over it) is assumed mounted like
    // the first one that did, mirrored if its slide direction is mirrored.
    const rotateSums = sensors.map((config, s) =>
      sum(this.events.rotateRight.filter(e => e.sensor === s).map(e => (config.slideAxis === "x" ? e.dy : e.dx))),
    );
    const reference = rotateSums.findIndex(v => Math.abs(v) >= MIN_COUNTS);
    if (reference < 0) {
      throw new Error("No sensor saw the sleeve rotate. Rotate it a bit further while the step is active.");
    }
    const refSign = sign(rotateSums[reference]);
    sensors.forEach((config, s) => {
      // eslint-disable-next-line no-param-reassign
      config.rotateSign =
        Math.abs(rotateSums[s]) >= MIN_COUNTS
          ? sign(rotateSums[s])
          : ((refSign * sensors[reference].slideSign * config.slideSign) as Sign);
    });

    const travelDown = integrateSlide(this.events.toBottom, sensors);
    const travelUp = -integrateSlide(this.events.toTop, sensors);
    const passes = [travelDown, travelUp].filter(v => v > MIN_COUNTS);
    if (passes.length === 0) {
      throw new Error("The sleeve travel could not be measured. Slide it all the way from stop to stop.");
    }
    const travel = sum(passes) / passes.length;

    return { calibration: { sensors, travel }, travelDown, travelUp };
  }
}
