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
  flattenSpans,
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
import { growthRequests, subtreeDaily } from "./shape-growth";
import { arvHeadline, arvHeadlineKeys, arvWords, nodeName } from "./shape-model";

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
  const tree = buildArvTree(fx.shape.nodes, (node) => nodeName(t, node, true))!;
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
    alsoKeep: arvHeadlineKeys(tree),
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

describe("the hoisted view of topics-1975 (the page's default over 300 topics)", () => {
  for (const width of [832, 560]) {
    it(`opens at the area where the person was, its path and "aqui" drawn, every part named (${width} px)`, async () => {
      const fx = await fixture("topics-1975");
      const tree = buildArvTree(fx.shape.nodes, (node) => nodeName(pt, node, true))!;
      const originKey = topicKey(fx.originId!);
      const path = arvPath(tree, originKey);
      const area = path[1]!;
      const layout = layoutArvore({
        roots: area.children,
        width,
        height: 533,
        // Over 60 topics: only the first column opens (ShapeView's rule).
        open: (_node, column) => column === 0,
        selectedKey: null,
        originKey,
        pathKeys: new Set(path.map((node) => node.key)),
        measure: tableMeasure,
        words: arvWords(pt),
        maxLevels: width < 640 ? 2 : 3
      });
      expect(layout.stats.unlabelled).toBe(0);
      expect(layout.stats.aloneSmall).toBe(0);
      expect(layout.stats.cutNames).toBe(0);
      expect(layout.stats.sumErrors).toEqual([]);
      expect(layout.hereId).not.toBeNull();
      expect(layout.parts.some((part) => part.path)).toBe(true);
      // The product rule's warnings (15 and 16 children) are drawn wherever they fall in view.
      const warned = area.children.filter((child) => child.health !== "good");
      for (const child of warned) {
        const drawn = layout.byId.get(child.key);
        if (drawn) expect(drawn.marks.some((mark) => mark.kind === "warn")).toBe(true);
      }
      // A folded row 34 px or taller keeps 9 px under its words for the subtopic strip (§3 b).
      for (const part of layout.parts) {
        if (part.kind !== "row" || part.folded === 0 || part.h < 34) continue;
        const bottom = Math.max(...part.lines.map((line) => line.top + line.lh));
        expect(
          part.y + part.h - 9 - bottom,
          `${part.node!.name} h=${part.h}`
        ).toBeGreaterThanOrEqual(2);
      }
    });
  }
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

  it("rolls list their members in size order, the direct notes last, 16 px, never the direct notes alone", async () => {
    for (const variant of ["topics-30", "topics-300", "topics-1975"] as const) {
      const { layout } = await build(variant);
      for (const part of layout.parts.filter((each) => each.kind === "roll")) {
        // A roll holds only small parts (round 3): one member is fine, the direct notes alone never.
        expect(part.members.length, part.id).toBeGreaterThanOrEqual(1);
        expect(part.members.some((member) => member.kind === "topic")).toBe(true);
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
    expect([17, 15, 13]).toContain(layout.areaSize);
    const here = layout.byId.get(layout.hereId!)!;
    expect(here.node!.name).toBe("Medida de savings");
    expect(here.marks.some((mark) => mark.kind === "aqui")).toBe(true);
    expect(text(layout, here.id)).toBe("Medida de savings 14");
    // The origin is its own block, two lines tall (S2), at the record's frame.
    expect(here.kind).toBe("row");
    expect(here.h).toBeGreaterThanOrEqual(32);
    // S1: a two-line roll names one whole member and "e mais N" before any cut; its "+N no grupo"
    // ends the last line, never beside a single member's count.
    const roll = layout.parts.find(
      (part) =>
        part.kind === "roll" && part.members[0]?.name === "Ajustes exponenciais e de potência"
    )!;
    expect(text(layout, roll.id)).toContain("Ajustes exponenciais e de potência 12");
    expect(text(layout, roll.id)).toMatch(/e mais\s\d/u);
    expect(roll.cut).toBe(false);
    expect(roll.plus!.runs[0]!.text).toBe("+2 no grupo");
    // A lone small sibling is a row of its own, never a roll of one, with a bare "+N".
    const lone = named(layout, "A Cartomante")!;
    expect(lone.kind).toBe("row");
    expect(lone.plus!.runs[0]!.text).toBe("+2");
    // The one form of the direct notes.
    const direct = layout.parts.find((part) => part.kind === "direct" && part.notes === 27)!;
    expect(text(layout, direct.id)).toBe("notas diretas 27");
    expect(fx.selectedId).not.toBeNull();
    // Warnings follow the product rule (I3: outside 2..12 children): Ciência aberta's 7 are inside.
    expect(named(layout, "Ciência aberta")!.marks.some((mark) => mark.kind === "warn")).toBe(false);
  });

  it("states D9's headline on both frames", async () => {
    const thirty = await build("topics-30");
    expect(arvHeadline(pt, thirty.tree, thirty.layout)).toBe(
      "Medida de savings recebeu 9 das 25 notas novas nos últimos 7 dias"
    );
    const three = await build("topics-300");
    expect(arvHeadline(pt, three.tree, three.layout)).toBe(
      "Métodos de pesquisa recebeu 60 das 212 notas novas nos últimos 7 dias, 24 delas em Métodos bayesianos"
    );
  });

  it("draws the origin subtopic at 300 as its own block, with its pill", async () => {
    const { layout, fx } = await build("topics-300");
    const here = layout.byId.get(layout.hereId!)!;
    expect(here.id).toBe(topicKey(fx.originId!));
    expect(here.kind).toBe("row");
    expect(here.marks.some((mark) => mark.kind === "aqui")).toBe(true);
    expect(text(layout, here.id)).toContain("Medida de savings");
    // The headline's area opens into topic blocks: its growing topic is a row of its own.
    expect(named(layout, "Métodos bayesianos")?.kind).toBe("row");
  });

  it("lays out the same input to the same parts", async () => {
    const a = await build("topics-300");
    const b = await build("topics-300");
    expect(JSON.stringify(a.layout.parts)).toBe(JSON.stringify(b.layout.parts));
  });

  /** The page's own view: 1975 hoisted at the origin's area, the headline's parts kept. */
  async function view(
    variant: Variant,
    language: "pt-BR" | "en",
    width: number,
    height: number
  ): Promise<ArvLayout> {
    const fx = await fixture(variant, language);
    const t = language === "pt-BR" ? pt : createTranslator("en");
    const tree = buildArvTree(fx.shape.nodes, (node) => nodeName(t, node, true))!;
    const originKey = fx.originId ? topicKey(fx.originId) : null;
    const path = originKey ? arvPath(tree, originKey) : [];
    const root = variant === "topics-1975" ? path[1]! : tree;
    const areaKids = new Set((path[1]?.children ?? []).map((node) => node.key));
    const pathKeys = new Set(path.map((node) => node.key));
    const headline = arvHeadlineKeys(root);
    // As ShapeView: the topics of the headline's area and of the origin's area are blocks.
    const blocks = new Set(
      root.children
        .filter((child) => headline.has(child.key) || pathKeys.has(child.key))
        .flatMap((area) => area.children.filter((child) => child.kind === "topic"))
        .map((child) => child.key)
    );
    return layoutArvore({
      roots: root.children,
      width,
      height,
      open: (node, column) => variant === "topics-30" || column === 0 || areaKids.has(node.key),
      selectedKey: null,
      originKey,
      pathKeys,
      alsoKeep: headline,
      blocks,
      measure: tableMeasure,
      words: arvWords(t),
      maxLevels: width < 640 ? 2 : 3
    });
  }

  it("draws the same blocks in every locale, and cuts no name (round 3, §1 and S1)", async () => {
    for (const variant of ["topics-30", "topics-300", "topics-1975"] as const)
      for (const width of [832, 560])
        for (const height of [533, 580]) {
          const ptLayout = await view(variant, "pt-BR", width, height);
          const enLayout = await view(variant, "en", width, height);
          const ids = (layout: ArvLayout) => layout.parts.map((part) => part.id).sort();
          expect(ids(enLayout), `${variant} ${width}×${height}`).toEqual(ids(ptLayout));
          expect(ptLayout.stats.cutNames, `${variant} ${width} pt`).toBe(0);
          expect(enLayout.stats.cutNames, `${variant} ${width} en`).toBe(0);
        }
  });

  it("draws the origin at 30 as a block of its own at the page's real heights (470-600 px)", async () => {
    for (const height of [470, 500, 533, 560, 580, 600]) {
      const layout = await view("topics-30", "pt-BR", 832, height);
      const origin = layout.byId.get(layout.hereId!)!;
      expect(origin.node!.name, `${height}`).toBe("Medida de savings");
      expect(origin.kind).toBe("row");
      expect(origin.h, `${height}`).toBeGreaterThanOrEqual(32);
    }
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

describe("flattenSpans", () => {
  it("keeps an inner span's need and gives its outer span's remainder to the rest, evenly", () => {
    const flat = flattenSpans([
      { a: 0, b: 10, need: 50 },
      { a: 2, b: 4, need: 34 },
      { a: 20, b: 22, need: 16 }
    ]);
    expect(flat).toEqual([
      { a: 0, b: 2, need: 4 },
      { a: 2, b: 4, need: 34 },
      { a: 4, b: 10, need: 12 },
      { a: 20, b: 22, need: 16 }
    ]);
    // An inner need above its outer's: the outer grows to hold it.
    const grown = flattenSpans([
      { a: 0, b: 4, need: 16 },
      { a: 0, b: 4, need: 34 }
    ]);
    expect(grown.reduce((sum, span) => sum + span.need, 0)).toBe(34);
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

  const rolled = (plan: ReturnType<typeof planSiblings>) => {
    const roll = plan.out.find((item) => item.roll);
    return roll && roll.roll ? roll.run.map((p) => p.node.key) : [];
  };
  const order = (plan: ReturnType<typeof planSiblings>) =>
    plan.out.map((item) => (item.roll ? `roll:${item.run[0]!.node.key}` : item.p.node.key));

  it("rolls only the small siblings, never absorbing a sibling that stands alone (round 3)", () => {
    // At 1 px a note: d (3 px) cannot stand alone; c (18 px, 16 drawn) can, so it stays a block.
    const kids = [node("a", 40), node("b", 20), node("c", 18), node("d", 3), node("e", 2)];
    const plan = planSiblings(kids, 1, () => false);
    expect(plan.ok).toBe(true);
    expect(rolled(plan)).toEqual(["d", "e"]);
    // One small sibling alone is a row of its own (the layout gives it 16 px), never a roll of one.
    expect(rolled(planSiblings(kids.slice(0, 4), 1, () => false))).toEqual([]);
    // A deeper list that may not keep a short roll folds instead.
    expect(planSiblings(kids, 1, () => false, false, false).ok).toBe(false);
    // The first column always has a plan.
    expect(planSiblings(kids, 1, () => false, true, false).ok).toBe(true);
  });

  it("moves a kept small part to the front of the small tail and never rolls it", () => {
    const kids = [node("a", 40), node("b", 6), node("c", 5), node("d", 4)];
    const plan = planSiblings(kids, 1, (each) => each.key === "c");
    expect(rolled(plan)).toEqual(["b", "d"]);
    expect(order(plan)).toEqual(["a", "c", "roll:b"]);
  });

  it("joins small direct notes into the roll, but never rolls the direct notes alone", () => {
    const withTopic = planSiblings(
      [node("a", 40), node("b", 6), node("direct:x", 3, "direct")],
      1,
      () => false
    );
    expect(rolled(withTopic)).toEqual(["b", "direct:x"]);
    const alone = planSiblings([node("a", 40), node("direct:x", 3, "direct")], 1, () => false);
    expect(rolled(alone)).toEqual([]);
    expect(order(alone)).toEqual(["a", "direct:x"]);
  });

  it("gives parts with no notes no height: they are named in the roll", () => {
    const plan = planSiblings([node("a", 40), node("b", 5), node("z", 0)], 1, () => false);
    const roll = plan.out.find((item) => item.roll);
    expect(roll && roll.roll ? roll.run.map((p) => [p.node.key, p.h]) : []).toEqual([
      ["b", 5],
      ["z", 0]
    ]);
    expect(plan.out.every((item) => (item.roll ? item.h : item.p.h) > 0)).toBe(true);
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
  it("asks for the topics in batches of 200 and sums each subtree's arrivals", async () => {
    const fx = await fixture("topics-300");
    const nodes: TopicShapeNode[] = fx.shape.nodes;
    const batches = growthRequests(nodes).map((batch) => batch.length);
    expect(Math.max(...batches)).toBeLessThanOrEqual(200);
    expect(batches.reduce((sum, n) => sum + n, 0)).toBe(nodes.length);
    const tree = buildArvTree(nodes, (node) => node.title ?? "")!;
    for (const area of tree.children.filter((child) => child.kind === "topic")) {
      const daily = subtreeDaily(nodes, fx.daily, area.topicId);
      expect(daily.slice(-7).reduce((sum, value) => sum + value, 0)).toBe(area.grow);
    }
  });
});
