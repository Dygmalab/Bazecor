import { describe, expect, it } from "vitest";
import { LENS_VIEW_BOX } from "../shared/constants";
import { aspectRatioOf, trimToAspectRatio } from "./overlay-bounds";

describe("trimToAspectRatio", () => {
  const sonsei = aspectRatioOf(LENS_VIEW_BOX.Sonsei);

  it("takes the spare off the width of a window that is too wide, and keeps the drawing where it was", () => {
    // Saved while the Sonsei's view box was the whole 1270-wide canvas.
    const fitted = trimToAspectRatio({ x: 100, y: 200, width: 1270, height: 462 }, sonsei);

    expect(fitted).toEqual({ x: 237, y: 200, width: 997, height: 462 });
  });

  it("takes the spare off the height of a window that is too tall", () => {
    const fitted = trimToAspectRatio({ x: 0, y: 0, width: 997, height: 560 }, sonsei);

    expect(fitted).toEqual({ x: 0, y: 49, width: 997, height: 462 });
  });

  it("never grows either side", () => {
    const sizes = [
      [1702, 619],
      [640, 480],
      [400, 200],
      [3000, 300],
      [300, 3000],
    ];
    Object.values(LENS_VIEW_BOX).forEach(viewBox => {
      sizes.forEach(([width, height]) => {
        const fitted = trimToAspectRatio({ x: 0, y: 0, width, height }, aspectRatioOf(viewBox));

        expect(fitted.width).toBeLessThanOrEqual(width);
        expect(fitted.height).toBeLessThanOrEqual(height);
        // Within the rounding of one pixel on either side.
        expect(Math.abs(fitted.width - fitted.height * aspectRatioOf(viewBox))).toBeLessThan(aspectRatioOf(viewBox));
      });
    });
  });

  it("leaves a window that is already the right shape alone", () => {
    Object.values(LENS_VIEW_BOX).forEach(viewBox => {
      const bounds = { x: 12, y: 34, width: viewBox.width, height: viewBox.height };

      expect(trimToAspectRatio(bounds, aspectRatioOf(viewBox))).toEqual(bounds);
      // And what it produces is stable: trimming twice changes nothing more.
      const once = trimToAspectRatio({ x: 0, y: 0, width: 1702, height: 619 }, aspectRatioOf(viewBox));
      expect(trimToAspectRatio(once, aspectRatioOf(viewBox))).toEqual(once);
    });
  });
});
