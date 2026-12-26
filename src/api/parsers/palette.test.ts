import { describe, expect, it, test } from "vitest";
import { parsePaletteRaw, fitPaletteToFormat } from "./palette";

describe("parsePaletteRaw", () => {
  it.each([
    {
      description: "should parse a simple RGB palette string",
      palette: "255 0 0 0 255 0",
      isRGBW: false,
      expected: [
        { r: 255, g: 0, b: 0, rgb: "rgb(255, 0, 0)" },
        { r: 0, g: 255, b: 0, rgb: "rgb(0, 255, 0)" },
      ],
    },
    {
      description: "should parse a simple RGBW palette string",
      palette: "200 0 0 55 0 200 0 55",
      isRGBW: true,
      expected: [
        { r: 255, g: 55, b: 55, rgb: "rgb(255, 55, 55)" },
        { r: 55, g: 255, b: 55, rgb: "rgb(55, 255, 55)" },
      ],
    },
    {
      description: "should handle empty string for RGB",
      palette: "",
      isRGBW: false,
      expected: [],
    },
    {
      description: "should handle empty string for RGBW",
      palette: "",
      isRGBW: true,
      expected: [],
    },
    {
      description: "should handle extra spaces for RGB",
      palette: " 255  0  0   0 255 0 ",
      isRGBW: false,
      expected: [
        { r: 255, g: 0, b: 0, rgb: "rgb(255, 0, 0)" },
        { r: 0, g: 255, b: 0, rgb: "rgb(0, 255, 0)" },
      ],
    },
    {
      description: "should handle extra spaces for RGBW",
      palette: " 200  0  0  55   0 200 0 55 ",
      isRGBW: true,
      expected: [
        { r: 255, g: 55, b: 55, rgb: "rgb(255, 55, 55)" },
        { r: 55, g: 255, b: 55, rgb: "rgb(55, 255, 55)" },
      ],
    },
    {
      description: "should handle incomplete data for RGB",
      palette: "255 0",
      isRGBW: false,
      expected: [{ r: 255, g: 0, b: undefined, rgb: "rgb(255, 0, undefined)" }],
    },
    {
      description: "should handle incomplete data for RGBW",
      palette: "200 0 0",
      isRGBW: true,
      expected: [
        {
          r: NaN,
          g: NaN,
          b: NaN,
          rgb: "rgb(NaN, NaN, NaN)",
        },
      ],
    },
  ])("$description", ({ palette, isRGBW, expected }) => {
    const result = parsePaletteRaw(palette, isRGBW);
    expect(result).toEqual(expected);
  });
});

const values = (palette: string) => palette.split(" ").map(Number);
const rgbw = (colors: number[][]) => colors.flat().join(" ");
const sixteen = <T>(color: T) => Array.from({ length: 16 }, () => color);

describe("fitPaletteToFormat()", () => {
  test("converts an RGBW palette for an RGB keyboard", () => {
    const palette = rgbw(sixteen([0, 0, 0, 255]));
    const out = values(fitPaletteToFormat(palette, false));
    expect(out).toHaveLength(48);
    // Pure white in RGBW comes out as white in RGB.
    expect(out.slice(0, 3)).toEqual([255, 255, 255]);
  });

  test("converts an RGB palette for an RGBW keyboard", () => {
    const palette = rgbw(sixteen([255, 0, 0]));
    const out = values(fitPaletteToFormat(palette, true));
    expect(out).toHaveLength(64);
    expect(out.slice(0, 4)).toEqual([255, 0, 0, 0]);
  });

  test("leaves a palette already in the target format alone", () => {
    const rgb = rgbw(sixteen([1, 2, 3]));
    const rgbwPalette = rgbw(sixteen([1, 2, 3, 4]));
    expect(fitPaletteToFormat(rgb, false)).toBe(rgb);
    expect(fitPaletteToFormat(rgbwPalette, true)).toBe(rgbwPalette);
  });

  test("leaves a palette of unknown length alone", () => {
    expect(fitPaletteToFormat("1 2 3", false)).toBe("1 2 3");
    expect(fitPaletteToFormat("", true)).toBe("");
  });
});
