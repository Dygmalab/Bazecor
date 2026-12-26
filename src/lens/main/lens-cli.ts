/**
 * Layer Lens from the command line.
 *
 * A second launch of Bazecor never starts a second copy: the single-instance
 * lock hands its arguments to the copy that is already running (see
 * main/index.ts). These flags use that to let a keybind, a script or a desktop
 * shell do what the tray menu does:
 *
 *   --toggle-lens                      show or hide the overlay
 *   --lens-resize-mode=on|off|toggle   Resize Mode
 *   --lens-auto-show=on|off|toggle     "Show on layer change"
 *   --lens-display-time=<seconds>      how long a layer change keeps it up
 *   --lens-opacity=<percent>           overlay opacity
 *   --tray-icon=on|off|toggle          the tray icon itself
 *   --quit                             quit the running Bazecor
 *
 * This file only reads the arguments, so it can be tested without Electron.
 */

export type LensSwitch = "on" | "off" | "toggle";

export type LensCommand =
  | { kind: "toggle-overlay" }
  | { kind: "resize-mode"; value: LensSwitch }
  | { kind: "auto-show"; value: LensSwitch }
  | { kind: "display-time"; ms: number }
  | { kind: "opacity"; opacity: number }
  | { kind: "tray-icon"; value: LensSwitch }
  | { kind: "quit" };

export interface ParsedLensCommands {
  /** What to do, in the order the flags were given. */
  commands: LensCommand[];
  /** Flags that are ours but whose value could not be read, as given. */
  rejected: string[];
}

const SWITCH_VALUES: readonly string[] = ["on", "off", "toggle"];
// A plain decimal and nothing else: Number() would also take "", " 5", "0x10" and "1e3".
const DECIMAL = /^\d{1,3}(\.\d{1,3})?$/;

function readSwitch(value: string): LensSwitch | null {
  return SWITCH_VALUES.includes(value) ? (value as LensSwitch) : null;
}

function readDecimal(value: string): number | null {
  return DECIMAL.test(value) ? Number(value) : null;
}

/** The command a `--name=value` flag stands for, null if the value is no good,
 * undefined if the flag is not one of ours. */
function readValueFlag(name: string, value: string): LensCommand | null | undefined {
  switch (name) {
    case "--lens-resize-mode": {
      const v = readSwitch(value);
      return v && { kind: "resize-mode", value: v };
    }
    case "--lens-auto-show": {
      const v = readSwitch(value);
      return v && { kind: "auto-show", value: v };
    }
    case "--lens-display-time": {
      const seconds = readDecimal(value);
      return seconds === null ? null : { kind: "display-time", ms: Math.round(seconds * 1000) };
    }
    case "--lens-opacity": {
      const percent = readDecimal(value);
      return percent === null ? null : { kind: "opacity", opacity: percent / 100 };
    }
    case "--tray-icon": {
      const v = readSwitch(value);
      return v && { kind: "tray-icon", value: v };
    }
    default:
      return undefined;
  }
}

/**
 * Picks the Lens flags out of a command line and ignores everything else on
 * it: the executable, Chromium's own switches, --hidden. Values out of range
 * are left for the settings to clamp, as they are for the tray and Preferences.
 */
export function parseLensCommands(argv: readonly string[]): ParsedLensCommands {
  const commands: LensCommand[] = [];
  const rejected: string[] = [];
  for (const arg of argv) {
    if (arg === "--toggle-lens") {
      commands.push({ kind: "toggle-overlay" });
    } else if (arg === "--quit") {
      commands.push({ kind: "quit" });
    } else {
      const eq = arg.indexOf("=");
      const name = eq === -1 ? arg : arg.slice(0, eq);
      const command = readValueFlag(name, eq === -1 ? "" : arg.slice(eq + 1));
      if (command) commands.push(command);
      else if (command === null) rejected.push(arg);
    }
  }
  return { commands, rejected };
}

/**
 * True for a command line that only makes sense with a Bazecor already
 * running. --toggle-lens is left out on purpose: with nothing running it has
 * always started Bazecor, like a launch with no flag at all.
 */
export function needsRunningInstance({ commands, rejected }: ParsedLensCommands): boolean {
  return rejected.length > 0 || commands.some(c => c.kind !== "toggle-overlay");
}

/** The state a switch flag asks for, given the one it is in now. */
export function resolveSwitch(value: LensSwitch, current: boolean): boolean {
  if (value === "toggle") return !current;
  return value === "on";
}
