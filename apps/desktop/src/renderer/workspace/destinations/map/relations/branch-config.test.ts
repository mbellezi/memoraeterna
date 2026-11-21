import { describe, expect, it } from "vitest";

import { branchConfig, branchTopicsFirstAbove } from "./branch-config";

describe("the Grafo's typed configuration (A1, B2, A3)", () => {
  it("opens a branch above 48 notes on the topic view, and names the numbers the layout and labels read", () => {
    expect(branchTopicsFirstAbove).toBe(48);
    expect(branchConfig.topicsFirstAbove).toBe(branchTopicsFirstAbove);
    expect(branchConfig.hubLabels).toBe(8);
    expect(branchConfig.minCutWords).toBe(3);
    expect(branchConfig.fitShare).toBeGreaterThanOrEqual(0.7);
  });
});
