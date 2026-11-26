import { describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import { tableMeasure } from "../../../../components/viz";
import { buildArvTree, layoutArvore, type ArvLayout, type ArvNode } from "./map-icicle";
import { firstImportShape, sampleShape } from "./shape-fixtures";
import { arvHeadline, arvHeadlineKeys, arvUniformStep, arvWords, nodeName } from "./shape-model";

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
});
