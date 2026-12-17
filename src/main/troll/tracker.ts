import { SensorDelta, SensorConfig, SleeveMotion, TrollCalibration } from "./types";

/** Length of the fusion window. The Logi sensors report every ~9 ms over
 * Bluetooth, so a 10 ms window holds about one report per sensor; replaying
 * recorded passes, longer windows lost more motion. */
export const DEFAULT_WINDOW_MS = 10;

/** Default share of the travel, at each end, that already counts as the edge.
 * The sensors lose counts on fast passes, and lost counts can never be made up
 * at a stop (a sensor reports nothing while the sleeve is pushed against it),
 * so the mapping saturates a little before the physical stop. */
export const DEFAULT_EDGE_MARGIN = 0.1;

type Motion = { slide: number; rotate: number };

/** Turns one sensor's raw deltas into (slide, rotate) counts in the shared unit. */
export function toSleeveAxes(config: SensorConfig, dx: number, dy: number): Motion {
  const slideRaw = config.slideAxis === "x" ? dx : dy;
  const rotateRaw = config.slideAxis === "x" ? dy : dx;
  return {
    slide: slideRaw * config.slideSign * config.scale,
    rotate: rotateRaw * config.rotateSign * config.scale,
  };
}

/**
 * Merges the sensors along the rod into one stream of sleeve motion.
 *
 * Reports are summed per sensor over a short window, and the window's motion
 * is taken from the sensor that saw the most of it. While the sleeve sits
 * over two sensors both see about the same motion, so either is right; a
 * sensor the sleeve has left (or only half covers) sees less, or just noise,
 * and loses. Nothing is held back across windows, so a fast pass through the
 * handoff is never dropped.
 *
 * An earlier version gave the sleeve to whichever sensor reported last. On
 * the prototype one Logi keeps sending ±1 noise while the sleeve is not over
 * it, so it never let go and the other sensor's real motion was discarded:
 * up to half a pass was lost (troll-probe recording, 2026-12-10).
 *
 * A window is closed by the first report after it ends, or by flush() when
 * motion stops, so callers must call flush() on a timer.
 */
export class SensorFusion {
  private windowStart: number | null = null;

  private acc: Motion[];

  constructor(
    private sensors: SensorConfig[],
    private readonly windowMs: number = DEFAULT_WINDOW_MS,
  ) {
    this.acc = sensors.map(() => ({ slide: 0, rotate: 0 }));
  }

  setSensors(sensors: SensorConfig[]) {
    this.sensors = sensors;
    this.windowStart = null;
    this.acc = sensors.map(() => ({ slide: 0, rotate: 0 }));
  }

  /** Adds a report. Returns the previous window's motion if this report closed it. */
  feed(delta: SensorDelta): Motion | null {
    const config = this.sensors[delta.sensor];
    if (!config) return null;
    const closed = this.flush(delta.t);
    if (this.windowStart === null) this.windowStart = delta.t;
    const m = toSleeveAxes(config, delta.dx, delta.dy);
    this.acc[delta.sensor].slide += m.slide;
    this.acc[delta.sensor].rotate += m.rotate;
    return closed;
  }

  /** Closes the current window if it has ended by `now` (Infinity forces it). */
  flush(now: number): Motion | null {
    if (this.windowStart === null || now - this.windowStart < this.windowMs) return null;
    let best = this.acc[0];
    this.acc.forEach(m => {
      if (Math.abs(m.slide) + Math.abs(m.rotate) > Math.abs(best.slide) + Math.abs(best.rotate)) best = m;
    });
    const result = { ...best };
    this.acc = this.sensors.map(() => ({ slide: 0, rotate: 0 }));
    this.windowStart = null;
    return result;
  }
}

/**
 * Rebuilds the absolute sleeve position from relative sensor reports.
 *
 * The position is integrated and clamped to [0, travel]: whenever the user
 * pushes the sleeve against a stop, any drift accumulated so far is discarded
 * and the position snaps to exactly that edge. The stops are the points that
 * must line up with the screen edges, so the error is corrected exactly where
 * it matters. With an edge margin the clamped range is shorter than the real
 * travel, which absorbs counts the sensors lose on the way to a stop.
 */
export class SleeveTracker {
  private position: number;

  private readonly fusion: SensorFusion;

  private span: number;

  constructor(
    private calibration: TrollCalibration,
    private edgeMargin: number = DEFAULT_EDGE_MARGIN,
    startPosition = 0.5,
    windowMs: number = DEFAULT_WINDOW_MS,
  ) {
    this.span = SleeveTracker.spanFor(calibration, edgeMargin);
    this.position = startPosition * this.span;
    this.fusion = new SensorFusion(calibration.sensors, windowMs);
  }

  private static spanFor(calibration: TrollCalibration, edgeMargin: number) {
    const margin = Math.min(0.4, Math.max(0, edgeMargin));
    return calibration.travel * (1 - 2 * margin);
  }

  setCalibration(calibration: TrollCalibration, edgeMargin = this.edgeMargin) {
    const normalized = this.getPosition();
    this.calibration = calibration;
    this.edgeMargin = edgeMargin;
    this.span = SleeveTracker.spanFor(calibration, edgeMargin);
    this.position = normalized * this.span;
    this.fusion.setSensors(calibration.sensors);
  }

  /** Normalized position: 0 = top stop, 1 = bottom stop. */
  getPosition(): number {
    return this.span > 0 ? this.position / this.span : 0;
  }

  /** Declares where the sleeve is now (0–1), dropping any motion not yet applied. */
  setPosition(normalized: number) {
    this.fusion.flush(Infinity);
    this.position = Math.min(1, Math.max(0, normalized)) * this.span;
  }

  /** Feeds one report. Returns motion when a fusion window closed. */
  feed(delta: SensorDelta): SleeveMotion | null {
    return this.apply(this.fusion.feed(delta));
  }

  /** Closes a finished fusion window; call it on a timer (every few ms). */
  flush(now: number): SleeveMotion | null {
    return this.apply(this.fusion.flush(now));
  }

  private apply(motion: Motion | null): SleeveMotion | null {
    if (!motion) return null;
    this.position = Math.min(this.span, Math.max(0, this.position + motion.slide));
    return { position: this.getPosition(), rotate: motion.rotate };
  }
}
