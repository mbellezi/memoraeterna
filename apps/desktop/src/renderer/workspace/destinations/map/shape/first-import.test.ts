import { describe, expect, it } from "vitest";
import { topicHueIndices } from "../../../../components/graph/topic-hue";
import { createTranslator } from "@app/i18n";

import { tableMeasure } from "../../../../components/viz";
import { buildArvTree, layoutArvore, type ArvLayout, type ArvNode } from "./map-icicle";
import { firstImportShape, sampleShape } from "./shape-fixtures";
import {
  arvGroupHues,
  arvGroupWord,
  arvHeadline,
  arvHeadlineKeys,
  arvPartHue,
  arvUniformStep,
  arvWords,
  nodeName
} from "./shape-model";

/**
 * A first import (T233 V2 round 2): every note is new, so every block takes the same fill; the key
 * says that in one line instead of promising a scale, and the headline names the biggest part, not
 * one part's share of the new notes as if it were news.
 */
const pt = createTranslator("pt-BR");

function draw(shape = firstImportShape()): { tree: ArvNode; layout: ArvLayout } {
  const tree = buildArvTree(shape.nodes, (node) => nodeName(pt, node, true))!;
  const layout = layoutArvore({
    roots: tree.children,
    width: 832,
    height: 533,
    open: () => true,
    selectedKey: null,
    originKey: null,
    pathKeys: new Set(),
    alsoKeep: arvHeadlineKeys(tree),
    measure: tableMeasure,
    words: arvWords(pt)
  });
  return { tree, layout };
}

describe("the Árvore of a library where every note is new", () => {
  it("finds the one fill every drawn block shares, and none on a mixed tree", () => {
    const fresh = draw();
    expect(fresh.layout.parts.length).toBeGreaterThan(3);
    expect(arvUniformStep(fresh.layout)).toBe(2);
    expect(arvUniformStep(draw(sampleShape()).layout)).toBeNull();
  });

  it("names the biggest part instead of a share of the new notes", () => {
    const { tree, layout } = draw();
    const biggest = tree.children.reduce((best, node) => (node.notes > best.notes ? node : best));
    const headline = arvHeadline(pt, tree, layout);
    expect(headline).toContain(biggest.name);
    expect(headline).toMatch(/é a maior área|é o maior tópico/u);
    expect(headline).not.toMatch(/recebeu|notas novas/u);
    // A view of one part names it, so its numbers never read as the library's.
    const area = tree.children.find((node) => node.children.length > 0)!;
    expect(arvHeadline(pt, tree, layout, area.name)).toMatch(
      /é (a maior área|o maior tópico) de /u
    );
    // A tree whose colours differ keeps the news headline.
    const mixed = draw(sampleShape());
    expect(arvHeadline(pt, mixed.tree, mixed.layout)).toMatch(/recebeu/u);
    const scoped = arvHeadline(pt, mixed.tree, mixed.layout, "Memória");
    if (!/todas as|única/u.test(scoped)) expect(scoped).toMatch(/notas novas de Memória/u);
  });

  it("colours every part in its own topic's hue, an area and its sub-topics apart (finding 1)", () => {
    const shape = firstImportShape();
    const { tree, layout } = draw(shape);
    const hues = arvGroupHues(tree, shape.nodes);
    const groups = tree.children.filter((node) => node.kind === "topic");
    const titleOf = new Map(shape.nodes.map((node) => [node.id, node.title ?? ""]));
    const byTitle = [...groups].sort((x, y) =>
      titleOf.get(x.topicId)! < titleOf.get(y.topicId)! ? -1 : 1
    );
    byTitle.forEach((group, index) =>
      expect(hues.get(group.key)).toBe(`--graph-topic-${index + 1}`)
    );
    // Distinct groups, distinct colours; a topic below a group takes its OWN hue (the one every
    // lens gives it), and a topic's own notes take that topic's.
    expect(new Set(groups.map((group) => hues.get(group.key))).size).toBe(groups.length);
    const own = topicHueIndices(shape.nodes);
    for (const part of layout.parts) {
      if (!part.node || part.node.unsorted) continue;
      const index = own.get(part.node.topicId);
      expect(arvPartHue(part, hues)).toBe(
        index === undefined ? null : `--graph-topic-${index + 1}`
      );
    }
    // The key's word follows what the first level is.
    expect(["area", "mixed"]).toContain(arvGroupWord(tree));
    // A part never shares its parent topic's hue (T233 round 4).
    for (const node of shape.nodes)
      if (node.depth >= 2 && node.parentId !== null)
        expect(own.get(node.id)).not.toBe(own.get(node.parentId));
  });

  it('draws no block\'s "+N" when every note is new: it would only repeat the count (T233 round 4)', () => {
    const { layout } = draw();
    expect(layout.parts.some((part) => part.grow > 0)).toBe(true);
    expect(layout.parts.filter((part) => part.plus !== null)).toEqual([]);
    expect(layout.stats.sumErrors).toEqual([]);
  });

  it('says "+N em 7 dias" on a tall, wide block when the classes differ, a bare "+N" elsewhere', () => {
    const { layout } = draw(sampleShape());
    const drawn = layout.parts.filter((part) => part.plus !== null);
    expect(drawn.length).toBeGreaterThan(0);
    for (const part of drawn) {
      const text = part.plus!.runs.map((run) => run.text).join("");
      if (part.h < 34 || part.w < 150) expect(text).not.toMatch(/7 dias/u);
    }
    expect(
      drawn.some((part) =>
        /^\+\d+ em 7 dias$/u.test(part.plus!.runs.map((run) => run.text).join(""))
      )
    ).toBe(true);
  });
});
