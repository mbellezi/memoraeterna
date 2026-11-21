import { describe, expect, it } from "vitest";
import type { TopicShapeNode } from "@app/domain";
import { createTranslator, supportedLanguageCodes } from "@app/i18n";

import { tableMeasure } from "../../../../components/viz";
import {
  arvoreMove,
  arvoreRowMin,
  arvPath,
  buildArvTree,
  cellStepOf,
  layoutArvore,
  planSiblings,
  topicKey,
  type ArvLayout,
  type ArvNode
} from "./map-icicle";
import {
  toArvoreFixture,
  type ArvoreFixture,
  type TreeFixtureInput
} from "./__fixtures__/tree-fixtures";
import { growthRequests, ownGrowth, subtreeDaily } from "./shape-growth";
import { arvHeadline, arvWords, nodeName } from "./shape-model";

/**
 * The Árvore's layout on the record's trees (`scripts/screens/fixtures/tree.ts`: topics-30 and
 * topics-300, the mock's two frames, and the synthetic topics-1975). The renderer does not import
 * from `scripts/`; the test reads the harness's generator at run time.
 */
type Variant = "topics-30" | "topics-300" | "topics-1975";
const generator = new URL(
  "../../../../../../../../scripts/screens/fixtures/tree.ts",
  import.meta.url
).pathname;
async function fixture(
  variant: Variant,
  language: "pt-BR" | "en" = "pt-BR"
): Promise<ArvoreFixture> {
  const module = (await import(/* @vite-ignore */ generator)) as {
    buildTree: (variant: string, language: string) => TreeFixtureInput;
  };
  return toArvoreFixture(module.buildTree(variant, language));
}

const pt = createTranslator("pt-BR");

/** The record's frames: 832 px of SVG (48 of gutter), 533 and 550 px of drawing. */
const frame: Readonly<Record<Variant, { width: number; height: number }>> = {
  "topics-30": { width: 832, height: 533 },
  "topics-300": { width: 832, height: 550 },
  "topics-1975": { width: 832, height: 533 }
};

interface Built {
  fx: ArvoreFixture;
  tree: ArvNode;
  layout: ArvLayout;
  ms: number;
}

async function build(variant: Variant, language: "pt-BR" | "en" = "pt-BR"): Promise<Built> {
  const fx = await fixture(variant, language);
  const t = language === "pt-BR" ? pt : createTranslator("en");
  const tree = buildArvTree(fx.shape.nodes, ownGrowth(fx.daily), (node) =>
    nodeName(t, node, true)
  )!;
  const originKey = fx.originId ? topicKey(fx.originId) : null;
  const path = originKey ? arvPath(tree, originKey) : [];
  const pathKeys = new Set(path.map((node) => node.key));
  const areaKids = new Set((path[1]?.children ?? []).map((node) => node.key));
  const openAll = variant === "topics-30";
  const started = performance.now();
  const layout = layoutArvore({
    roots: tree.children,
    ...frame[variant],
    open: (node, column) => openAll || column === 0 || areaKids.has(node.key),
    selectedKey: fx.selectedId ? topicKey(fx.selectedId) : null,
    originKey,
    pathKeys,
    measure: tableMeasure,
    words: arvWords(t)
  });
  return { fx, tree, layout, ms: performance.now() - started };
}

const text = (layout: ArvLayout, id: string) =>
  layout.byId
    .get(id)!
    .lines.map((line) => line.runs.map((run) => run.text).join(""))
    .join(" / ");
const named = (layout: ArvLayout, name: string) =>
  layout.parts.find((part) => part.node?.name === name);

describe("cellStepOf (D9)", () => {
  it("steps a part's fill by its own share new in 7 days, 15 % the boundary", () => {
    expect(cellStepOf(0, 40)).toBe(0);
    expect(cellStepOf(5, 40)).toBe(1);
    expect(cellStepOf(6, 40)).toBe(2);
    expect(cellStepOf(14, 100)).toBe(1);
    expect(cellStepOf(15, 100)).toBe(2);
    expect(cellStepOf(3, 0)).toBe(0);
  });
});

describe("layoutArvore on the record's trees", () => {
  for (const variant of ["topics-30", "topics-300", "topics-1975"] as const) {
    it(`names every drawn part, none under 16 px alone, and keeps its sums (${variant})`, async () => {
      const { layout, ms } = await build(variant);
      expect(layout.stats.unlabelled).toBe(0);
      expect(layout.stats.aloneSmall).toBe(0);
      expect(layout.stats.sumErrors).toEqual([]);
      for (const part of layout.parts) {
        expect(part.labelled, part.id).toBe(true);
        expect(part.h, part.id).toBeGreaterThanOrEqual(arvoreRowMin - 2.05);
        // Every grown part prints its "+N" ("+N no grupo" or bare).
        if (part.grow > 0) expect(part.printed, part.id).toBe(part.grow);
        expect(part.step).toBe(cellStepOf(part.grow, part.notes));
      }
      // One area-name size for the frame.
      const areaFonts = new Set(
        layout.parts
          .filter((part) => part.kind === "row" && part.node?.depth === 1)
          .flatMap((part) =>
            part.lines[0]?.runs[0]?.font.family === "reading"
              ? [part.lines[0]!.runs[0]!.font.size]
              : []
          )
      );
      expect(areaFonts.size).toBeLessThanOrEqual(1);
      expect(ms).toBeLessThan(variant === "topics-1975" ? 400 : 200);
    });
  }

  it("rolls list their members in size order, the direct notes last, at least two and 16 px", async () => {
    for (const variant of ["topics-30", "topics-300", "topics-1975"] as const) {
      const { layout } = await build(variant);
      for (const part of layout.parts.filter((each) => each.kind === "roll")) {
        expect(part.members.length, part.id).toBeGreaterThanOrEqual(2);
        expect(part.h + 2, part.id).toBeGreaterThanOrEqual(arvoreRowMin);
        const topics = part.members.filter((member) => member.kind === "topic");
        for (let at = 1; at < topics.length; at += 1)
          expect(topics[at - 1]!.notes).toBeGreaterThanOrEqual(topics[at]!.notes);
        const directAt = part.members.findIndex((member) => member.kind === "direct");
        if (directAt >= 0) expect(directAt).toBe(part.members.length - 1);
        // A roll names at least one member.
        expect(part.named, part.id).toBeGreaterThanOrEqual(1);
      }
    }
  });

  it("draws topics-30 as the record's first frame", async () => {
    const { layout, fx } = await build("topics-30");
    expect([17, 15]).toContain(layout.areaSize);
    const here = layout.byId.get(layout.hereId!)!;
    expect(here.node!.name).toBe("Medida de savings");
    expect(here.marks.some((mark) => mark.kind === "aqui")).toBe(true);
    expect(text(layout, here.id)).toBe("Medida de savings 14");
    const roll = layout.parts.find(
      (part) => part.kind === "roll" && part.members[0]?.name === "Sílabas sem sentido"
    )!;
    expect(text(layout, roll.id)).toContain("Intervalos de retenção 11");
    expect(roll.plus!.runs[0]!.text).toBe("+1 no grupo");
    // The one form of the direct notes.
    const direct = layout.parts.find((part) => part.kind === "direct" && part.notes === 27)!;
    expect(text(layout, direct.id)).toBe("notas diretas 27");
    expect(fx.selectedId).not.toBeNull();
    expect(named(layout, "Ciência aberta")!.marks.some((mark) => mark.kind === "warn")).toBe(true);
  });

  it("states D9's headline on both frames", async () => {
    const thirty = await build("topics-30");
    expect(arvHeadline(pt, thirty.tree, thirty.layout)).toBe(
      "Medida de savings recebeu 9 das 25 notas novas da semana"
    );
    const three = await build("topics-300");
    expect(arvHeadline(pt, three.tree, three.layout)).toBe(
      "Métodos de pesquisa recebeu 60 das 212 notas novas da semana, 24 delas em Métodos bayesianos"
    );
  });

  it("names the path's subtopic with its pill at 300, inside its topic's row or its own", async () => {
    const { layout } = await build("topics-300");
    const here = layout.byId.get(layout.hereId!)!;
    expect(here.marks.some((mark) => mark.kind === "aqui")).toBe(true);
    expect(text(layout, here.id)).toContain("Modelos da curva do esquecimento");
  });

  it("lays out the same input to the same parts", async () => {
    const a = await build("topics-300");
    const b = await build("topics-300");
    expect(JSON.stringify(a.layout.parts)).toBe(JSON.stringify(b.layout.parts));
  });

  it("states the headline in every locale", async () => {
    for (const code of supportedLanguageCodes) {
      const t = createTranslator(code);
      const { tree, layout } = await build("topics-30", code === "pt-BR" ? "pt-BR" : "en");
      const headline = arvHeadline(t, tree, layout);
      expect(headline).toMatch(/9/u);
      expect(headline).not.toMatch(/\{|\}/u);
    }
  });
});

describe("planSiblings", () => {
  const node = (key: string, notes: number, kind: ArvNode["kind"] = "topic"): ArvNode => ({
    key,
    kind,
    topicId: key,
    name: key,
    notes,
    grow: 0,
    health: "good",
    subtopics: 0,
    children: [],
    depth: 2,
    complete: true
  });

  it("gives a lone small tail the smallest named sibling before it, never a kept one", () => {
    // At 1 px a note: d (3 px drawn 1) cannot stand alone; c (18, drawn 16) can, and joins it.
    const kids = [node("a", 40), node("b", 20), node("c", 18), node("d", 3)];
    const plan = planSiblings(kids, 1, () => false);
    expect(plan.ok).toBe(true);
    const roll = plan.out.find((item) => item.roll);
    expect(roll && roll.roll ? roll.run.map((p) => p.node.key) : []).toEqual(["c", "d"]);
    // A kept c is never rolled: the parent folds instead (no valid roll).
    const kept = planSiblings(kids, 1, (each) => each.key === "c");
    const keptRoll = kept.out.find((item) => item.roll);
    expect(
      kept.ok && keptRoll && keptRoll.roll ? keptRoll.run.map((p) => p.node.key) : []
    ).not.toContain("c");
  });

  it("joins the direct notes into the roll when it is too short", () => {
    const kids = [node("a", 40), node("b", 20), node("direct:x", 3, "direct")];
    const plan = planSiblings(kids, 1, () => false);
    const roll = plan.out.find((item) => item.roll);
    expect(roll && roll.roll ? roll.run.map((p) => p.node.key) : []).toEqual(["b", "direct:x"]);
  });
});

describe("the Árvore's keyboard", () => {
  it("moves along siblings, into the first child and back to the parent", async () => {
    const { layout } = await build("topics-30");
    const first = layout.order[0]!;
    const down = arvoreMove(layout, first, "ArrowDown")!;
    expect(layout.byId.get(down)!.parentId).toBe(layout.byId.get(first)!.parentId);
    const child = arvoreMove(layout, first, "ArrowRight")!;
    expect(layout.byId.get(child)!.parentId).toBe(first);
    expect(arvoreMove(layout, child, "ArrowLeft")).toBe(first);
    expect(arvoreMove(layout, first, "ArrowUp")).toBeNull();
    // The keyboard order follows the drawing: depth first, top to bottom.
    expect(layout.order.indexOf(child)).toBe(1);
  });
});

describe("the growth read", () => {
  it("asks for 300 topics in two batches and sums each subtree's arrivals", async () => {
    const fx = await fixture("topics-300");
    const nodes: TopicShapeNode[] = fx.shape.nodes;
    expect(growthRequests(nodes).map((batch) => batch.length)).toEqual([200, nodes.length - 200]);
    const tree = buildArvTree(nodes, ownGrowth(fx.daily), (node) => node.title ?? "")!;
    for (const area of tree.children.filter((child) => child.kind === "topic")) {
      const daily = subtreeDaily(nodes, fx.daily, area.topicId);
      expect(daily.slice(-7).reduce((sum, value) => sum + value, 0)).toBe(area.grow);
    }
  });
});
