/* Tracking Roll (Troll) — shared types.
 *
 * The Troll is a sleeve that slides along a rod (cursor up/down, finite travel
 * with physical stops) and rotates around it (cursor left/right, endless). Its
 * motion is read by relative optical sensors, so the absolute sleeve position
 * is rebuilt on the host by integrating deltas (see tracker.ts) and then mapped
 * onto the monitor column under the cursor (see mapper.ts). */

import type { AutoLayerConfig } from "./autoLayer";
import type { TrollPermissions } from "./host";
import type { ScrollConfig } from "./scrollMode";
import type { FreezeConfig } from "./freezeKey";

/** A monitor in the coordinates the cursor uses: physical pixels on Windows,
 * points on macOS. */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type Axis = "x" | "y";
export type Sign = 1 | -1;

/** How one sensor's raw deltas turn into sleeve motion. Sensors are mounted
 * along the rod, so either of their axes may be the slide one, in either
 * direction; calibration works it out. */
export interface SensorConfig {
  /** Raw axis that follows the sleeve sliding along the rod. */
  slideAxis: Axis;
  /** +1 when a positive raw delta moves the sleeve towards the bottom stop. */
  slideSign: Sign;
  /** +1 when a positive raw delta on the other axis should move the cursor right. */
  rotateSign: Sign;
  /** Counts multiplier so all sensors share one unit (1 for identical sensors). */
  scale: number;
}

export interface TrollCalibration {
  sensors: SensorConfig[];
  /** Full sleeve travel, stop to stop, in sensor counts. */
  travel: number;
}

/** A raw relative report from one of the sensors. */
export interface SensorDelta {
  /** Index of the sensor in the configured order (0 has priority). */
  sensor: number;
  dx: number;
  dy: number;
  /** Timestamp in ms. */
  t: number;
}

/** A mouse the Troll can use as a sensor. */
export interface TrollMouse {
  /** Host device id: Interception device number on Windows, IORegistry entry id on macOS. */
  device: number;
  hardwareId: string;
  /** Short readable name, e.g. "Logitech (046D:B027) · Bluetooth". */
  label: string;
}

export type TrollMode = "idle" | "identify" | "calibrating" | "running";

/** What the Troll page shows; sent on every change over "troll-state". */
export interface TrollState {
  supported: boolean;
  platform: string;
  /** Why the backend is not usable, meant for the user. */
  error: string | null;
  /** Why the sensors could not be opened the last time, meant for the user. */
  captureError: string | null;
  /** macOS permissions; null on Windows. */
  permissions: TrollPermissions | null;
  dllPath: string | null;
  mice: TrollMouse[];
  /** Devices chosen as sensors, in priority order. */
  selected: number[];
  calibration: TrollCalibration | null;
  gainX: number;
  /** Share of the travel at each end that already counts as the edge. */
  edgeMargin: number;
  /** Keyboard layer turned on while the sleeve moves. */
  autoLayer: AutoLayerConfig;
  /** The auto-layer is on right now. */
  autoLayerActive: boolean;
  /** Scroll key: the sleeve's rotation scrolls while it is held. */
  scroll: ScrollConfig;
  /** Scrolling right now. */
  scrollActive: boolean;
  /** Freeze key: the sleeve doesn't move the cursor while it is held. */
  freeze: FreezeConfig;
  /** Frozen right now. */
  freezeActive: boolean;
  mode: TrollMode;
  calibrationStep: "toBottom" | "toTop" | "rotateRight" | "done" | null;
  calibrationError: string | null;
}

/** High-rate feedback, sent over "troll-live" (throttled). */
export interface TrollLive {
  /** Normalized sleeve position while running (0 = top stop). */
  position: number | null;
  /** Counts seen per device since the last message (identify / calibration). */
  activity: Record<number, number>;
}

/** Sleeve motion after fusion: absolute slide position and relative rotation. */
export interface SleeveMotion {
  /** 0 = top stop, 1 = bottom stop. */
  position: number;
  /** Rotation since the previous report, in sensor counts (+ = right). */
  rotate: number;
}
