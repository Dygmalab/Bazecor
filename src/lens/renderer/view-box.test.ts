import { describe, expect, it } from "vitest";
import { LENS_VIEW_BOX, lensViewBoxFor } from "../shared/constants";
import type { LensViewBox } from "../shared/constants";
import { SONSEI_KEYS } from "./geometry-sonsei";
import { DEFY_KEYS } from "./geometry-defy";
import { RAISE2_ANSI_KEYS } from "./geometry-raise2-ansi";
import { RAISE2_ISO_KEYS } from "./geometry-raise2-iso";

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

type Point = [number, number];

function corners({ x, y, w, h }: Box): Point[] {
  return [
    [x, y],
    [x + w, y],
    [x, y + h],
    [x + w, y + h],
  ];
}

/** SVG `rotate(degrees, cx, cy)`. */
function rotate([x, y]: Point, degrees: number, cx: number, cy: number): Point {
  const a = (degrees * Math.PI) / 180;
  return [cx + (x - cx) * Math.cos(a) - (y - cy) * Math.sin(a), cy + (x - cx) * Math.sin(a) + (y - cy) * Math.cos(a)];
}

/** The margin `viewBox` leaves around `points`: above them, and on either side. */
function margins(points: Point[], viewBox: LensViewBox) {
  const xs = points.map(p => p[0]);
  const ys = points.map(p => p[1]);
  return {
    top: Math.min(...ys) - viewBox.y,
    left: Math.min(...xs) - viewBox.x,
    right: viewBox.x + viewBox.width - Math.max(...xs),
  };
}

// The outermost and topmost keys of every board are plain rectangles, so their
// corners are the extent of the drawing on those three sides. (The bottom edge
// belongs to the thumb keys, which are paths, and is not what this is about.)
const BOARDS: [string, LensViewBox, Point[]][] = [
  [
    "Sonsei",
    LENS_VIEW_BOX.Sonsei,
    // KeyboardView draws each half rotated 10° about these pivots.
    SONSEI_KEYS.flatMap(key =>
      corners(key).map(point => (key.group === "left" ? rotate(point, 10, 320, 680) : rotate(point, -10, 960, 680))),
    ),
  ],
  ["Defy", LENS_VIEW_BOX.Defy, DEFY_KEYS.flatMap(corners)],
  ["Raise 2 ANSI", LENS_VIEW_BOX.Raise2, RAISE2_ANSI_KEYS.flatMap(corners)],
  ["Raise 2 ISO", LENS_VIEW_BOX.Raise2, RAISE2_ISO_KEYS.flatMap(corners)],
];

describe("Lens view boxes", () => {
  it.each(BOARDS)("%s: the margin beside the keys matches the one above them", (_name, viewBox, points) => {
    const { top, left, right } = margins(points, viewBox);

    expect(top).toBeGreaterThan(0);
    expect(Math.abs(left - top)).toBeLessThanOrEqual(1);
    expect(Math.abs(right - top)).toBeLessThanOrEqual(1);
  });

  it("falls back to the Sonsei for a product it does not know, as the renderer does", () => {
    expect(lensViewBoxFor("defy")).toBe(LENS_VIEW_BOX.Defy);
    expect(lensViewBoxFor("Raise2")).toBe(LENS_VIEW_BOX.Raise2);
    expect(lensViewBoxFor("Raise")).toBe(LENS_VIEW_BOX.Sonsei);
    expect(lensViewBoxFor(null)).toBe(LENS_VIEW_BOX.Sonsei);
    expect(lensViewBoxFor(undefined)).toBe(LENS_VIEW_BOX.Sonsei);
  });
});
