import { describe, expect, it } from "vitest";
import { DEFAULT_SCROLL, ScrollMode } from "./scrollMode";

describe("ScrollMode", () => {
  it("scrolls while the key is held (Drag Scroll)", () => {
    const mode = new ScrollMode();
    expect(mode.key(true, 0)).toBe(true);
    expect(mode.active).toBe(true);
    mode.scroll(50, DEFAULT_SCROLL); // rolled while held: not a tap
    expect(mode.key(false, 100)).toBe(true);
    expect(mode.active).toBe(false);
  });

  it("stays on after a tap until the next press ends it (Toggle Scroll)", () => {
    const mode = new ScrollMode();
    mode.key(true, 0);
    mode.key(false, 120);
    expect(mode.active).toBe(true);
    mode.key(true, 2000);
    expect(mode.active).toBe(true); // held: still scrolling
    mode.key(false, 2100); // that tap ends it, it doesn't toggle again
    expect(mode.active).toBe(false);
  });

  it("a long press is not a tap", () => {
    const mode = new ScrollMode();
    mode.key(true, 0);
    mode.key(false, 600);
    expect(mode.active).toBe(false);
  });

  it("turns rotation into whole pixels, keeping the fraction", () => {
    const mode = new ScrollMode();
    mode.key(true, 0);
    const config = { ...DEFAULT_SCROLL, speed: 0.4 };
    expect([1, 1, 1, 1, 1].map(() => mode.scroll(1, config))).toEqual([0, 0, 1, 0, 1]);
    expect(mode.scroll(10, { ...config, invert: true })).toBe(-4);
  });
});
