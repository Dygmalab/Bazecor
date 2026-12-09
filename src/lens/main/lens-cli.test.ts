import { describe, expect, it } from "vitest";
import { needsRunningInstance, parseLensCommands, resolveSwitch } from "./lens-cli";

describe("Reading the Lens flags from a command line", () => {
  it("finds nothing in an ordinary launch", () => {
    const parsed = parseLensCommands(["/opt/Bazecor/Bazecor", "--hidden", "--ozone-platform=wayland"]);

    expect(parsed).toEqual({ commands: [], rejected: [] });
    expect(needsRunningInstance(parsed)).toBe(false);
  });

  it("reads --toggle-lens", () => {
    expect(parseLensCommands(["Bazecor", "--toggle-lens"]).commands).toEqual([{ kind: "toggle-overlay" }]);
  });

  it("reads --quit", () => {
    expect(parseLensCommands(["Bazecor", "--quit"]).commands).toEqual([{ kind: "quit" }]);
  });

  it.each(["on", "off", "toggle"] as const)("reads --lens-resize-mode=%s", value => {
    expect(parseLensCommands([`--lens-resize-mode=${value}`]).commands).toEqual([{ kind: "resize-mode", value }]);
  });

  it.each(["on", "off", "toggle"] as const)("reads --lens-auto-show=%s", value => {
    expect(parseLensCommands([`--lens-auto-show=${value}`]).commands).toEqual([{ kind: "auto-show", value }]);
  });

  it.each(["on", "off", "toggle"] as const)("reads --tray-icon=%s", value => {
    expect(parseLensCommands([`--tray-icon=${value}`]).commands).toEqual([{ kind: "tray-icon", value }]);
  });

  it("reads the display time in seconds and hands it on in milliseconds", () => {
    expect(parseLensCommands(["--lens-display-time=4"]).commands).toEqual([{ kind: "display-time", ms: 4000 }]);
    expect(parseLensCommands(["--lens-display-time=2.5"]).commands).toEqual([{ kind: "display-time", ms: 2500 }]);
  });

  it("reads the opacity in percent and hands it on as a fraction", () => {
    expect(parseLensCommands(["--lens-opacity=80"]).commands).toEqual([{ kind: "opacity", opacity: 0.8 }]);
    expect(parseLensCommands(["--lens-opacity=100"]).commands).toEqual([{ kind: "opacity", opacity: 1 }]);
  });

  it("keeps several flags, in the order they were given", () => {
    const { commands } = parseLensCommands(["Bazecor", "--lens-opacity=50", "--some-chromium-switch", "--lens-auto-show=off"]);

    expect(commands).toEqual([
      { kind: "opacity", opacity: 0.5 },
      { kind: "auto-show", value: "off" },
    ]);
  });

  it.each([
    "--lens-resize-mode",
    "--lens-resize-mode=",
    "--lens-resize-mode=yes",
    "--lens-auto-show=ON",
    "--lens-display-time=",
    "--lens-display-time=soon",
    "--lens-display-time=-3",
    "--lens-display-time=1e3",
    "--lens-opacity",
    "--lens-opacity=0x50",
    "--lens-opacity= 50",
    "--lens-opacity=50%",
    "--tray-icon",
    "--tray-icon=hidden",
  ])("rejects %s without turning it into a command", arg => {
    expect(parseLensCommands(["Bazecor", arg])).toEqual({ commands: [], rejected: [arg] });
  });

  it("leaves flags that only start like one of ours alone", () => {
    expect(
      parseLensCommands(["--lens-opacity-max=50", "--toggle-lens=1", "--quit=now", "--quitting", "--tray-icons=off"]),
    ).toEqual({
      commands: [],
      rejected: [],
    });
  });
});

describe("Flags that need a Bazecor already running", () => {
  it.each([
    "--quit",
    "--lens-opacity=80",
    "--lens-resize-mode=on",
    "--lens-auto-show=toggle",
    "--lens-display-time=4",
    "--tray-icon=off",
  ])("%s does", arg => {
    expect(needsRunningInstance(parseLensCommands(["Bazecor", arg]))).toBe(true);
  });

  it("a flag of ours with a bad value does too, so a typo never opens the app", () => {
    expect(needsRunningInstance(parseLensCommands(["Bazecor", "--lens-opacity=lots"]))).toBe(true);
  });

  it("--toggle-lens alone does not: it starts Bazecor as it always has", () => {
    expect(needsRunningInstance(parseLensCommands(["Bazecor", "--toggle-lens"]))).toBe(false);
  });

  it("--toggle-lens beside a setting does", () => {
    expect(needsRunningInstance(parseLensCommands(["Bazecor", "--toggle-lens", "--lens-opacity=80"]))).toBe(true);
  });
});

describe("Turning a switch flag into a state", () => {
  it("on and off ignore the current state", () => {
    expect(resolveSwitch("on", false)).toBe(true);
    expect(resolveSwitch("on", true)).toBe(true);
    expect(resolveSwitch("off", true)).toBe(false);
    expect(resolveSwitch("off", false)).toBe(false);
  });

  it("toggle flips it", () => {
    expect(resolveSwitch("toggle", false)).toBe(true);
    expect(resolveSwitch("toggle", true)).toBe(false);
  });
});
