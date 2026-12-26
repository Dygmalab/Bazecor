import { describe, expect, it } from "vitest";
import { quoteDesktopExecArg } from "./desktopEntry";

describe("quoteDesktopExecArg", () => {
  it("wraps a plain path in double quotes", () => {
    expect(quoteDesktopExecArg("/opt/Bazecor/Bazecor")).toBe(`"/opt/Bazecor/Bazecor"`);
  });

  it("keeps a path with spaces as a single argument", () => {
    expect(quoteDesktopExecArg("/home/me/My Apps/Bazecor 1.13.0.AppImage")).toBe(`"/home/me/My Apps/Bazecor 1.13.0.AppImage"`);
  });

  it("leaves characters that are only special outside quotes alone", () => {
    expect(quoteDesktopExecArg("/home/me/apps (old)/it's & co/Bazecor")).toBe(`"/home/me/apps (old)/it's & co/Bazecor"`);
  });

  // The spec's own examples: inside a quoted argument a literal dollar sign is
  // written \\$ and a literal backslash is written as four.
  it("escapes a dollar sign", () => {
    expect(quoteDesktopExecArg("/home/me/$HOME/Bazecor")).toBe(String.raw`"/home/me/\\$HOME/Bazecor"`);
  });

  it("writes a literal backslash as four", () => {
    expect(quoteDesktopExecArg(String.raw`/home/me/a\b/Bazecor`)).toBe(String.raw`"/home/me/a\\\\b/Bazecor"`);
  });

  it("escapes a double quote", () => {
    expect(quoteDesktopExecArg('/home/me/"q"/Bazecor')).toBe(String.raw`"/home/me/\\"q\\"/Bazecor"`);
  });

  it("escapes a backtick", () => {
    expect(quoteDesktopExecArg("/home/me/`b`/Bazecor")).toBe('"/home/me/\\\\`b\\\\`/Bazecor"');
  });

  it("doubles a percent sign so it is not read as a field code", () => {
    expect(quoteDesktopExecArg("/home/me/100%/Bazecor")).toBe(`"/home/me/100%%/Bazecor"`);
  });
});
