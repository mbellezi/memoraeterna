import { describe, expect, it } from "vitest";

import { percentile, share, sumReported, summarize, tally, toSeconds } from "./stats.js";

describe("percentile", () => {
  it("interpolates linearly like SQL percentile_cont", () => {
    const sorted = [10, 20, 30, 40];
    expect(percentile(sorted, 0)).toBe(10);
    expect(percentile(sorted, 0.5)).toBe(25);
    expect(percentile(sorted, 0.95)).toBeCloseTo(38.5, 10);
    expect(percentile(sorted, 1)).toBe(40);
    expect(percentile([7], 0.95)).toBe(7);
  });

  it("returns null for no data and rejects fractions outside [0, 1]", () => {
    expect(percentile([], 0.5)).toBeNull();
    expect(() => percentile([1], 1.5)).toThrow(RangeError);
  });
});

describe("summarize", () => {
  it("summarizes unsorted values and ignores missing or non-finite ones", () => {
    const result = summarize([
      5,
      null,
      1,
      undefined,
      Number.NaN,
      3,
      Number.POSITIVE_INFINITY,
      2,
      4
    ]);
    expect(result).toEqual({ n: 5, min: 1, p50: 3, p95: 4.8, max: 5, mean: 3, sum: 15 });
  });

  it("returns null when nothing is measurable", () => {
    expect(summarize([])).toBeNull();
    expect(summarize([null, undefined])).toBeNull();
  });

  it("converts milliseconds to seconds", () => {
    expect(toSeconds(summarize([1000, 3000]))).toEqual({
      n: 2,
      min: 1,
      p50: 2,
      p95: 2.9,
      max: 3,
      mean: 2,
      sum: 4
    });
    expect(toSeconds(null)).toBeNull();
  });
});

describe("tally, share and sumReported", () => {
  it("counts by key and files empty keys under unknown", () => {
    expect(tally(["a", "b", "a", "", null], (value) => value)).toEqual({ a: 2, b: 1, unknown: 2 });
  });

  it("keeps unknown shares unknown", () => {
    expect(share(1, 4)).toBe(0.25);
    expect(share(0, 0)).toBeNull();
  });

  it("sums only the reported numbers and says how many there were", () => {
    expect(sumReported([1, null, 2.5, undefined, Number.NaN])).toEqual({ sum: 3.5, reported: 2 });
    expect(sumReported([])).toEqual({ sum: 0, reported: 0 });
  });
});
