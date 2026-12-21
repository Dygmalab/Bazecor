import { describe, expect, it } from "vitest";
import mouseSpeedBounds from "./mouseSpeedBounds";

describe("mouseSpeedBounds", () => {
  it("gives macOS the whole range of the firmware", () => {
    expect(mouseSpeedBounds("darwin")).toEqual({ min: 20, max: 5100, step: 20 });
  });

  it.each(["win32", "linux"] as const)("gives %s half of the range", platform => {
    expect(mouseSpeedBounds(platform)).toEqual({ min: 20, max: 2540, step: 20 });
  });

  it.each(["darwin", "win32", "linux"] as const)("ends on a speed the firmware can store on %s", platform => {
    const { max, step } = mouseSpeedBounds(platform);
    expect(max % step).toBe(0);
  });
});
