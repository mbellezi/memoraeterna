import { describe, expect, it } from "vitest";

import { convexHull, topicHullPad, topicHulls } from "./branch-hulls";

describe("the Grafo's topic hulls (option B: a topic is an area)", () => {
  it("wraps a topic's dots in their convex hull, the inner dots left out", () => {
    const hull = convexHull([
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
      { x: 0, y: 10 },
      { x: 5, y: 5 },
      { x: 10, y: 0 }
    ]);
    expect(hull).toHaveLength(4);
    expect(hull).not.toContainEqual({ x: 5, y: 5 });
  });

  it("gives one hull per coloured topic, in the topics' id order, padded past the largest dot", () => {
    const dots = [
      { x: 0, y: 0, r: 4, group: "b" },
      { x: 30, y: 0, r: 6, group: "b" },
      { x: 100, y: 100, r: 3, group: "a" },
      { x: 50, y: 50, r: 3, group: null },
      { x: 70, y: 70, r: 3, group: "c" }
    ];
    const colours = new Map([
      ["a", 2],
      ["b", 0]
    ]);
    const hulls = topicHulls(dots, (group) => colours.get(group));
    // "c" has no colour (the notes with no place): no area of its own.
    expect(hulls.map((hull) => hull.id)).toEqual(["a", "b"]);
    expect(hulls[0]!.points).toEqual([{ x: 100, y: 100 }]);
    expect(hulls[1]!.pad).toBe(6 + topicHullPad);
    expect(hulls[1]!.colourIndex).toBe(0);
  });

  it("is the same for the same dots in any order (no per-frame randomness)", () => {
    const dots = [
      { x: 3, y: 9, r: 4, group: "t" },
      { x: 12, y: 1, r: 4, group: "t" },
      { x: 20, y: 14, r: 4, group: "t" },
      { x: 9, y: 6, r: 4, group: "t" }
    ];
    const colourOf = () => 1;
    expect(topicHulls([...dots].reverse(), colourOf)).toEqual(topicHulls(dots, colourOf));
  });
});
