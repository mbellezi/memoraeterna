import { describe, expect, it } from "vitest";

import { branchConfig, branchDotSize, branchTopicsFirstAbove } from "./branch-config";

describe("the Grafo's typed configuration (A1, B2, A3)", () => {
  it("opens a branch above 48 notes on the topic view, and names the numbers the layout and labels read", () => {
    expect(branchTopicsFirstAbove).toBe(48);
    expect(branchConfig.topicsFirstAbove).toBe(branchTopicsFirstAbove);
    expect(branchConfig.hubLabels).toBe(8);
    expect(branchConfig.minCutWords).toBe(3);
    expect(branchConfig.fitShare).toBeGreaterThanOrEqual(0.7);
  });

  it("draws a note's dot small, with a floor and a ceiling (T233 round 3)", () => {
    expect(branchDotSize(0)).toBe(branchConfig.dot.min);
    expect(branchDotSize(1)).toBeGreaterThan(branchDotSize(0));
    expect(branchDotSize(1000)).toBe(branchConfig.dot.max);
    expect(branchConfig.dot.max).toBeLessThan(13);
  });
});
