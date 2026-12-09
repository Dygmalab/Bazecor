import type { LensViewBox } from "../shared/constants";

export interface OverlayBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Width over height of the window that shows `viewBox` with nothing to spare. */
export function aspectRatioOf(viewBox: LensViewBox): number {
  return viewBox.width / viewBox.height;
}

/**
 * `bounds` cut down to `ratio`, never grown. The drawing is fitted inside the
 * window, so it is already as large as the tighter side allows: taking the
 * spare off the other side leaves it the size it was and removes only the
 * empty band. Half of what comes off is added to the origin, which keeps the
 * keyboard where it was on screen (the drawing is centred in the window).
 */
export function trimToAspectRatio(bounds: OverlayBounds, ratio: number): OverlayBounds {
  const width = Math.min(bounds.width, Math.round(bounds.height * ratio));
  const height = Math.min(bounds.height, Math.round(width / ratio));
  return {
    x: bounds.x + Math.round((bounds.width - width) / 2),
    y: bounds.y + Math.round((bounds.height - height) / 2),
    width,
    height,
  };
}
