import { describe, expect, it } from "vitest";

import { livingForcesSchema } from "../../../../components/graph/living/contract";
import { livingPhysicsConfig } from "../../../../components/graph/living/physics-config";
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

  it("makes the notes view an elastic net: anchored, no repulsion, gravity or cluster pull, a click under 4 px (F7)", () => {
    const { elastic } = branchConfig;
    expect(livingForcesSchema.parse(elastic.forces)).toEqual(elastic.forces);
    expect(elastic.forces).toEqual({
      repulsion: 0,
      linkDistance: 30,
      linkStrength: 0.025,
      gravity: 0,
      cluster: 0,
      shell: 0,
      collide: 4,
      anchor: 0.6,
      damping: 0.2
    });
    expect(elastic.dragPx).toBe(4);
    expect(elastic.throwWindowMs).toBeGreaterThanOrEqual(60);
    expect(elastic.throwWindowMs).toBeLessThanOrEqual(80);
    expect(elastic.tickMs).toBe(livingPhysicsConfig.tickMs);
    expect(elastic.stillPx).toBe(0.15);
    expect(elastic.afterDragMs).toBe(400);
    expect(elastic.pinRing).toEqual({ gap: 1.5, width: 1.5 });
    expect(elastic.storage).toEqual({
      key: "memora.grafo.branchPins.v1",
      scopes: 24,
      notes: 400,
      maxShift: 6
    });
  });
});
