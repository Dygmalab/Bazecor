import { Rect } from "./types";

/** A vertical span [top, bottom) of desktop pixels. */
export type Span = [number, number];

const containsX = (r: Rect, x: number) => x >= r.x && x < r.x + r.width;

/** The vertical spans covered by monitors at column x, sorted and merged.
 * Side-by-side monitors give one span per column; stacked monitors merge into
 * one tall span; a vertical gap between monitors stays as two spans. */
export function columnSpans(displays: Rect[], x: number): Span[] {
  const spans = displays
    .filter(d => containsX(d, x))
    .map((d): Span => [d.y, d.y + d.height])
    .sort((a, b) => a[0] - b[0]);
  const merged: Span[] = [];
  spans.forEach(span => {
    const last = merged[merged.length - 1];
    if (last && span[0] <= last[1]) last[1] = Math.max(last[1], span[1]);
    else merged.push([...span]);
  });
  return merged;
}

/** Maps a normalized sleeve position (0 = top stop, 1 = bottom stop) onto the
 * column's spans laid end to end, so the stops land on the column's first and
 * last pixel rows and any gap between monitors is skipped. */
export function positionToY(spans: Span[], position: number): number {
  const total = spans.reduce((acc, [top, bottom]) => acc + (bottom - top), 0);
  if (total <= 0) return 0;
  const clamped = Math.min(1, Math.max(0, position));
  let offset = Math.round(clamped * (total - 1));
  for (let i = 0; i < spans.length; i += 1) {
    const [top, bottom] = spans[i];
    const height = bottom - top;
    if (offset < height) return top + offset;
    offset -= height;
  }
  const last = spans[spans.length - 1];
  return last[1] - 1;
}

/** The inverse of positionToY: where the sleeve would be for a cursor row.
 * Used to start tracking from wherever the cursor already is. */
export function yToPosition(spans: Span[], y: number): number {
  const total = spans.reduce((acc, [top, bottom]) => acc + (bottom - top), 0);
  if (total <= 1) return 0;
  let offset = 0;
  for (let i = 0; i < spans.length; i += 1) {
    const [top, bottom] = spans[i];
    if (y < top) break;
    if (y < bottom) return (offset + (y - top)) / (total - 1);
    offset += bottom - top;
  }
  return Math.min(1, offset / (total - 1));
}

/** Picks the column the cursor ends up in after a horizontal move. Moves into
 * horizontal gaps or past the outer edges are held at the last valid column. */
export function resolveX(displays: Rect[], currentX: number, targetX: number): number {
  if (displays.length === 0) return targetX;
  const left = Math.min(...displays.map(d => d.x));
  const right = Math.max(...displays.map(d => d.x + d.width)) - 1;
  const x = Math.round(Math.min(right, Math.max(left, targetX)));
  if (displays.some(d => containsX(d, x))) return x;
  if (displays.some(d => containsX(d, currentX))) return currentX;
  // Neither is on a monitor: fall back to the nearest monitor edge.
  const nearest = displays.reduce((best, d) => {
    const dist = (r: Rect) => Math.min(Math.abs(r.x - x), Math.abs(r.x + r.width - 1 - x));
    return dist(d) < dist(best) ? d : best;
  });
  return Math.min(nearest.x + nearest.width - 1, Math.max(nearest.x, x));
}

/** Where the cursor goes for a sleeve position and a horizontal move. */
export function mapCursor(displays: Rect[], currentX: number, targetX: number, position: number): { x: number; y: number } {
  const x = resolveX(displays, currentX, targetX);
  return { x, y: positionToY(columnSpans(displays, x), position) };
}
