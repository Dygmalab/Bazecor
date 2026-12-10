import { describe, expect, it } from "vitest";
import { AutoLayer, AutoLayerChange, DEFAULT_AUTO_LAYER } from "./autoLayer";

const setup = (overrides = {}) => {
  const changes: AutoLayerChange[] = [];
  const auto = new AutoLayer({ ...DEFAULT_AUTO_LAYER, enabled: true, ...overrides }, c => changes.push(c));
  return { auto, changes };
};

describe("AutoLayer", () => {
  it("turns the layer on once motion passes the threshold within the window", () => {
    const { auto, changes } = setup();
    auto.motion(3, 0, 0);
    auto.motion(0, 3, 50);
    expect(changes).toEqual([]);
    auto.motion(2, 2, 100);
    expect(changes).toEqual([{ active: true, layer: 8 }]);
  });

  it("ignores small bumps spread out beyond the window", () => {
    const { auto, changes } = setup();
    auto.motion(6, 0, 0);
    auto.motion(6, 0, 400); // the first bump has expired
    expect(changes).toEqual([]);
  });

  it("turns the layer off after the idle timeout", () => {
    const { auto, changes } = setup();
    auto.motion(20, 0, 0);
    auto.tick(300, false);
    expect(auto.active).toBe(true);
    auto.motion(1, 0, 350); // still moving: the timeout restarts
    auto.tick(700, false);
    expect(auto.active).toBe(true);
    auto.tick(800, false);
    expect(changes).toEqual([
      { active: true, layer: 8 },
      { active: false, layer: 8 },
    ]);
  });

  it("keeps the layer on while a mouse button is held", () => {
    const { auto } = setup();
    auto.motion(20, 0, 0);
    auto.tick(2000, true);
    expect(auto.active).toBe(true);
    auto.tick(2300, false);
    expect(auto.active).toBe(true);
    auto.tick(2500, false);
    expect(auto.active).toBe(false);
  });

  it("does nothing while disabled", () => {
    const { auto, changes } = setup({ enabled: false });
    auto.motion(100, 100, 0);
    expect(changes).toEqual([]);
  });

  it("turns the old layer off when the layer setting changes", () => {
    const { auto, changes } = setup();
    auto.motion(20, 0, 0);
    auto.setConfig({ ...DEFAULT_AUTO_LAYER, enabled: true, layer: 5 });
    expect(changes).toEqual([
      { active: true, layer: 8 },
      { active: false, layer: 8 },
    ]);
    auto.motion(20, 0, 10);
    expect(changes[2]).toEqual({ active: true, layer: 5 });
  });
});
