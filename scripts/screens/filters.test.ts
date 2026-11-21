import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

import {
  filterMatrices,
  filterRgb,
  parseVisionFilters,
  visionFilters,
  type ColourMatrix,
  type VisionFilter
} from "./filters";

interface Pixels {
  applyMatrix(bitmap: Uint8Array, matrix: ColourMatrix, order?: string): Uint8Array;
  firstPixelDifference(
    a: Uint8Array,
    b: Uint8Array,
    width: number,
    order?: string
  ): {
    reason: string;
    x: number;
    y: number;
    expected: number[] | null;
    actual: number[] | null;
  } | null;
  countPixelDifferences(a: Uint8Array, b: Uint8Array): number;
  comparePixels(
    a: Uint8Array,
    b: Uint8Array,
    width: number,
    order?: string
  ): { difference: { reason: string } | null; count: number; maxDelta: number; nearEqual: boolean };
  isFlat(bitmap: Uint8Array): boolean;
  inspectCapture(input: {
    empty: boolean;
    size: { width: number; height: number } | null;
    bitmap: Uint8Array | null;
    width: number;
    height: number;
    scale: number;
    expectsBlank?: boolean;
  }): string[];
}
const pixels = createRequire(import.meta.url)("./pixels.cjs") as Pixels;

const rowSum = (matrix: ColourMatrix, row: number) =>
  (matrix[row * 3] ?? 0) + (matrix[row * 3 + 1] ?? 0) + (matrix[row * 3 + 2] ?? 0);

describe("the vision filter matrices", () => {
  it("are the three the card names, with Machado 2009 severity-1 values for deutan and protan", () => {
    expect(visionFilters).toEqual(["greyscale", "deutan", "protan"]);
    // Machado, Oliveira, Fernandes (2009), Table 1, severity 1.0.
    expect(filterMatrices.deutan).toEqual([
      0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.01182, 0.04294, 0.968881
    ]);
    expect(filterMatrices.protan).toEqual([
      0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882, -0.048116, 1.051998
    ]);
  });

  it("keep white and every grey where it is (each row sums to one) and greyscale is luminance", () => {
    for (const filter of visionFilters)
      for (const row of [0, 1, 2])
        expect(rowSum(filterMatrices[filter], row), `${filter} row ${row}`).toBeCloseTo(1, 5);
    for (const filter of visionFilters) {
      expect(filterRgb([255, 255, 255], filter)).toEqual([255, 255, 255]);
      expect(filterRgb([128, 128, 128], filter)).toEqual([128, 128, 128]);
      expect(filterRgb([0, 0, 0], filter)).toEqual([0, 0, 0]);
    }
    expect(filterMatrices.greyscale.slice(0, 3)).toEqual(filterMatrices.greyscale.slice(3, 6));
  });

  it("give the values an independent calculation gives (linear light, rounded, clamped)", () => {
    const cases: [VisionFilter, [number, number, number], [number, number, number]][] = [
      ["deutan", [255, 0, 0], [163, 144, 0]],
      ["deutan", [0, 255, 0], [239, 214, 58]],
      ["deutan", [0, 0, 255], [0, 61, 251]],
      ["deutan", [101, 214, 232], [178, 192, 232]],
      ["protan", [255, 0, 0], [109, 95, 0]],
      ["protan", [0, 255, 0], [255, 229, 0]],
      ["protan", [0, 0, 255], [0, 89, 255]],
      ["protan", [101, 214, 232], [198, 207, 233]],
      ["greyscale", [255, 0, 0], [127, 127, 127]],
      ["greyscale", [0, 255, 0], [220, 220, 220]],
      ["greyscale", [0, 0, 255], [76, 76, 76]],
      ["greyscale", [101, 214, 232], [198, 198, 198]]
    ];
    for (const [filter, input, expected] of cases)
      expect(filterRgb(input, filter), `${filter} ${input.join(",")}`).toEqual(expected);
  });
});

describe("the filter names", () => {
  it("accept commas, repeats and all, drop duplicates and refuse an unknown name", () => {
    expect(parseVisionFilters(["greyscale,deutan", "deutan"])).toEqual(["greyscale", "deutan"]);
    expect(parseVisionFilters(["all"])).toEqual(["greyscale", "deutan", "protan"]);
    expect(() => parseVisionFilters(["tritan"])).toThrow("Unknown vision filter tritan");
  });
});

describe("applying a matrix to a bitmap", () => {
  const identity: ColourMatrix = [1, 0, 0, 0, 1, 0, 0, 0, 1];

  it("leaves every byte of an identity pass alone, for all 256 levels", () => {
    const bitmap = new Uint8Array(256 * 4);
    for (let level = 0; level < 256; level += 1)
      bitmap.set([level, 255 - level, (level * 7) % 256, 255], level * 4);
    const copy = Uint8Array.from(bitmap);
    pixels.applyMatrix(bitmap, identity);
    expect(Array.from(bitmap)).toEqual(Array.from(copy));
  });

  it("reads BGRA and writes BGRA, keeps alpha, and agrees with the per-colour function", () => {
    for (const filter of visionFilters) {
      // One pixel of the accent colour in BGRA, one of red, with alpha 255.
      const bitmap = Uint8Array.from([232, 214, 101, 255, 0, 0, 255, 255]);
      pixels.applyMatrix(bitmap, filterMatrices[filter], "bgra");
      const [r1, g1, b1] = filterRgb([101, 214, 232], filter);
      const [r2, g2, b2] = filterRgb([255, 0, 0], filter);
      expect(Array.from(bitmap)).toEqual([b1, g1, r1, 255, b2, g2, r2, 255]);
    }
  });

  it("reads RGBA when asked and refuses another order or a short matrix", () => {
    const bitmap = Uint8Array.from([255, 0, 0, 255]);
    pixels.applyMatrix(bitmap, filterMatrices.greyscale, "rgba");
    expect(Array.from(bitmap)).toEqual([127, 127, 127, 255]);
    expect(() => pixels.applyMatrix(bitmap, filterMatrices.greyscale, "argb")).toThrow(
      "Unknown channel order"
    );
    expect(() => pixels.applyMatrix(bitmap, [1, 0, 0] as unknown as ColourMatrix, "bgra")).toThrow(
      "nine numbers"
    );
  });
});

describe("comparing two bitmaps", () => {
  const solid = (width: number, height: number, value: number) =>
    new Uint8Array(width * height * 4).fill(value);

  it("says nothing for byte-identical bitmaps", () => {
    expect(pixels.firstPixelDifference(solid(4, 3, 9), solid(4, 3, 9), 4)).toBeNull();
  });

  it("names the first differing pixel, row-major, with both colours", () => {
    const a = solid(4, 3, 10);
    const b = solid(4, 3, 10);
    // Pixel (x 2, y 1) is index 6; change its green (BGRA: byte 1) and a later pixel too.
    b[6 * 4 + 1] = 200;
    b[11 * 4] = 1;
    expect(pixels.firstPixelDifference(a, b, 4, "bgra")).toEqual({
      reason: "pixel",
      x: 2,
      y: 1,
      expected: [10, 10, 10, 10],
      actual: [10, 200, 10, 10]
    });
    expect(pixels.countPixelDifferences(a, b)).toBe(2);
  });

  // T213 round 6: antialiasing of rounded corners between two renders (22 px a colour unit apart).
  const touched = (count: number, delta: number) => {
    const a = solid(40, 10, 100);
    const b = solid(40, 10, 100);
    for (let at = 0; at < count; at += 1) b[at * 4 + 2] = 100 + delta;
    return pixels.comparePixels(a, b, 40, "bgra");
  };
  it("calls two equal bitmaps equal, with nothing near about them", () => {
    expect(touched(0, 1)).toEqual({ difference: null, count: 0, maxDelta: 0, nearEqual: false });
  });
  it("calls 22 pixels at one colour unit near-equal, and counts them", () => {
    const result = touched(22, 1);
    expect(result.nearEqual).toBe(true);
    expect(result.count).toBe(22);
    expect(result.maxDelta).toBe(1);
  });
  it("fails 65 pixels at one unit, and one pixel at two", () => {
    expect(touched(65, 1).nearEqual).toBe(false);
    expect(touched(64, 1).nearEqual).toBe(true);
    const two = touched(1, 2);
    expect(two.nearEqual).toBe(false);
    expect(two.maxDelta).toBe(2);
  });

  it("calls two different sizes a difference", () => {
    expect(pixels.firstPixelDifference(solid(4, 3, 0), solid(4, 4, 0), 4)?.reason).toBe("size");
  });

  it("refuses an empty bitmap: two empty captures are not identical, they are not captures", () => {
    const empty = new Uint8Array(0);
    expect(() => pixels.firstPixelDifference(empty, empty, 4)).toThrow("empty bitmaps");
    expect(() => pixels.firstPixelDifference(solid(2, 2, 1), empty, 2)).toThrow("empty bitmaps");
  });
});

describe("judging a captured image", () => {
  /** A page with something on it: two colours. */
  const page = (width: number, height: number) => {
    const bitmap = new Uint8Array(width * height * 4).fill(20);
    bitmap.set([200, 200, 200, 255], 4 * (width + 3));
    return bitmap;
  };
  const judge = (patch: Partial<Parameters<Pixels["inspectCapture"]>[0]> = {}) =>
    pixels.inspectCapture({
      empty: false,
      size: { width: 20, height: 10 },
      bitmap: page(20, 10),
      width: 20,
      height: 10,
      scale: 1,
      ...patch
    });

  it("passes an image of the job's size that has something on it", () => {
    expect(judge()).toEqual([]);
  });

  it("fails an empty image, however it is reported", () => {
    expect(judge({ empty: true })).toEqual(["the capture is empty"]);
    expect(judge({ size: { width: 0, height: 0 }, bitmap: new Uint8Array(0) })).toEqual([
      "the capture is empty"
    ]);
    expect(judge({ bitmap: new Uint8Array(0) })).toEqual(["the capture is empty"]);
    expect(judge({ size: null })).toEqual(["the capture is empty"]);
  });

  it("fails an image that is not the size of the job's window, times the device pixel ratio", () => {
    expect(judge({ size: { width: 20, height: 12 }, bitmap: page(20, 12) })).toEqual([
      "the capture is 20x12, the job asked for 20x10"
    ]);
    expect(judge({ width: 10, height: 5, scale: 2 })).toEqual([]);
    expect(judge({ width: 10, height: 5, scale: 1 })[0]).toContain("asked for 10x5");
  });

  it("fails a bitmap whose byte count does not match its size", () => {
    expect(judge({ bitmap: new Uint8Array(20 * 10 * 4 - 4).fill(3) })).toEqual([
      `the bitmap is ${20 * 10 * 4 - 4} bytes for a 20x10 image`
    ]);
  });

  it("fails one flat colour over the whole page, unless the surface expects a blank page", () => {
    const flat = new Uint8Array(20 * 10 * 4).fill(17);
    expect(pixels.isFlat(flat)).toBe(true);
    expect(pixels.isFlat(page(20, 10))).toBe(false);
    expect(judge({ bitmap: flat })).toEqual([
      "the capture is one flat colour over the whole page (a blank root)"
    ]);
    expect(judge({ bitmap: flat, expectsBlank: true })).toEqual([]);
    // One different pixel is a page, not a blank: the check is for a blank root, not a sparse one.
    const almost = new Uint8Array(flat);
    almost[almost.length - 1] = 0;
    expect(judge({ bitmap: almost })).toEqual([]);
  });
});
