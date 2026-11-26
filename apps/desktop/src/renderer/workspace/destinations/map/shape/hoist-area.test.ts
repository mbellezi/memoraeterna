import { describe, expect, it } from "vitest";

import { buildArvTree, hoistArea, topicKey } from "./map-icicle";
import { oneLevelShape, sample, sampleNodes, shapeId, shapeNode } from "./shape-fixtures";

const name = (node: { title: string | null }) => node.title ?? "";
const key = (n: number) => topicKey(shapeId(n));

describe("the area a hoisted Árvore opens at (T233 V2)", () => {
  const deep = buildArvTree(sampleNodes(), name)!;

  it("opens where the person was, when that area has parts to draw", () => {
    expect(hoistArea(deep, key(sample.forgetting))?.key).toBe(key(sample.memory));
    // No origin: the selection's area.
    expect(hoistArea(deep, null, key(sample.machado))?.key).toBe(key(sample.literature));
  });

  it("never opens a leaf area: it would draw an empty chart", () => {
    // A flat tree (six topics under the root, none with a subtopic): nothing to hoist into.
    const flat = buildArvTree(oneLevelShape().nodes, name)!;
    expect(flat.children.every((area) => area.children.length === 0)).toBe(true);
    expect(hoistArea(flat)).toBeNull();
    expect(hoistArea(flat, flat.children[0]!.key)).toBeNull();
  });

  it("passes over a leaf origin to the busiest area that has parts", () => {
    // A fourth area with no subtopic and the most new notes, where the person was.
    const leaf = 40;
    const nodes = sampleNodes().map((node) =>
      node.parentId === null
        ? { ...node, children: 4, items: node.items + 5, notes: node.notes + 5 }
        : node
    );
    nodes.push(shapeNode(leaf, sample.root, 1, "Leaf area", 5, { newThisWeek: 99 }));
    const tree = buildArvTree(nodes, name)!;
    const area = hoistArea(tree, key(leaf));
    expect(area?.key).not.toBe(key(leaf));
    // Literature has the most new notes of the areas with parts (36).
    expect(area?.key).toBe(key(sample.literature));
  });
});
