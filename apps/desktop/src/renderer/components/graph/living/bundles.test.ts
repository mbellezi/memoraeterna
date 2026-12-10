import { describe, expect, it } from "vitest";

import { bridgeBundles, bridgeSingles, bundleWidth } from "./bundles";
import { livingSceneConfig as config } from "./scene-config";

// Notes 0-1 in ramo 0, 2-3 in ramo 1, 4 in ramo 2, 5 without a place.
const nodeArea = Int32Array.from([0, 0, 1, 1, 2, -1]);
const edgesOf = (pairs: [number, number, number][]) => ({
  edges: pairs.length,
  edgeA: Uint32Array.from(pairs.map(([a]) => a)),
  edgeB: Uint32Array.from(pairs.map(([, b]) => b)),
  edgeSuggested: Uint8Array.from(pairs.map(([, , s]) => s)),
  nodeArea
});

describe("the bridges between ramos at the overview (bundles)", () => {
  it("makes one bundle per linked pair, counted, ordered by the pair, inner relations aside", () => {
    const model = edgesOf([
      [0, 1, 0], // inside ramo 0
      [3, 0, 0], // 0-1
      [1, 2, 1], // 0-1, a suggestion
      [4, 2, 1], // 1-2, a suggestion
      [4, 3, 1], // 1-2, a suggestion
      [0, 4, 0], // 0-2
      [5, 0, 0] // a note without a place: no bundle
    ]);
    const bundles = bridgeBundles(model, () => true);
    expect(bundles.map(({ a, b, count, suggestedOnly }) => [a, b, count, suggestedOnly])).toEqual([
      [0, 1, 2, false],
      [0, 2, 1, false],
      [1, 2, 2, true]
    ]);
  });

  it("counts only the relations the filter draws", () => {
    const model = edgesOf([
      [0, 2, 0],
      [1, 3, 1],
      [0, 3, 0]
    ]);
    expect(bridgeBundles(model, (edge) => edge !== 0)).toEqual([
      { a: 0, b: 1, count: 2, suggestedOnly: false, width: bundleWidth(2) }
    ]);
    expect(bridgeBundles(model, () => false)).toEqual([]);
  });

  it("widens with the square root of the count, from 1 to 4 px", () => {
    expect(bundleWidth(0)).toBe(1);
    expect(bundleWidth(1)).toBe(1);
    expect(bundleWidth(4)).toBe(2);
    expect(bundleWidth(9)).toBe(3);
    expect(bundleWidth(400)).toBe(4);
    expect(config.bundles.width).toEqual([1, 4]);
  });

  it("cross-fades continuously: bundles at the overview, singles from the middle distance in", () => {
    const [overview, middle] = config.bundles.crossFade;
    expect(bridgeSingles(1)).toBe(0);
    expect(bridgeSingles(overview)).toBe(0);
    expect(bridgeSingles(middle)).toBe(1);
    expect(bridgeSingles(0.1)).toBe(1);
    // Monotonic and without a jump: small zoom steps move it by a little.
    let last = bridgeSingles(1.2);
    for (let ratio = 1.2; ratio >= 0.2; ratio -= 0.01) {
      const now = bridgeSingles(ratio);
      expect(now).toBeGreaterThanOrEqual(last - 1e-12);
      expect(now - last).toBeLessThan(0.05);
      last = now;
    }
  });
});
