import { describe, expect, it } from "vitest";
import type { TopicShapeNode } from "@app/domain";
import { createTranslator, supportedLanguageCodes } from "@app/i18n";

import { tableMeasure } from "../../../../components/viz";
import {
  arvChosenTopic,
  arvoreMove,
  arvoreRowMin,
  arvPath,
  buildArvTree,
  cellStepOf,
  findArvNode,
  layoutArvore,
  planSiblings,
  stripSegments,
  tipSideOf,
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
import { sample, sampleNodes, shapeId } from "./shape-fixtures";
import { arvHeadline, arvHeadlineKeys, arvKicker, arvWords, nodeName } from "./shape-model";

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

describe("the Árvore's notes (V2, 2026-11-26)", () => {
  it("counts the read's notes, never its items: a source placed in a topic is not a note", () => {
    const nodes = sampleNodes();
    const forgetting = nodes.find((node) => node.id === shapeId(sample.forgetting))!;
    // The fixture's one placed source, new this week, on Forgetting curve itself.
    expect([forgetting.items, forgetting.directItems, forgetting.newThisWeek]).toEqual([27, 7, 9]);
    const tree = buildArvTree(nodes, (node) => node.title ?? "")!;
    expect([tree.notes, tree.grow]).toEqual([161, 44]);
    const part = findArvNode(tree, topicKey(shapeId(sample.forgetting)))!;
    expect([part.notes, part.grow, part.complete]).toEqual([26, 8, true]);
    const direct = part.children.find((child) => child.kind === "direct")!;
    expect([direct.notes, direct.grow]).toEqual([6, 6]);
    expect(findArvNode(tree, topicKey(shapeId(sample.memory)))!.notes).toBe(90);
    // The kicker prints the notes as Home does: 161, not the 162 items.
    const kicker = arvKicker(pt, tree, true);
    expect(kicker).toMatch(/161\snotas/u);
    expect(kicker).toContain("+44");
    expect(kicker).not.toContain("162");
  });
});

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
    // The origin is its own block (a protected cell, 16 px at least: round 4, §1).
    expect(here.kind).toBe("row");
    expect(here.h).toBeGreaterThanOrEqual(16 - 0.05);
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

  it("draws the way to the origin at 300 as far as the true scale allows, with its pill", async () => {
    const { layout, fx, tree } = await build("topics-300");
    const here = layout.byId.get(layout.hereId!)!;
    // The origin's topic (120 notes, 22 px) cannot hold a 16 px origin and a 16 px roll: it stays a
    // row that names the subtopic where the person was.
    const path = arvPath(tree, topicKey(fx.originId!));
    expect(path.map((each) => each.key)).toContain(here.id);
    expect(here.kind).toBe("row");
    expect(here.marks.some((mark) => mark.kind === "aqui")).toBe(true);
    expect(text(layout, here.id)).toContain(here.node!.name.split(" ")[0]!);
    expect(here.cut).toBe(false);
    // The headline's grower is a protected cell: a row of its own.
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
    return layoutArvore({
      roots: root.children,
      width,
      height,
      open: (node, column) => variant === "topics-30" || column === 0 || areaKids.has(node.key),
      selectedKey: null,
      originKey,
      pathKeys,
      alsoKeep: headline,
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
      expect(origin.h, `${height}`).toBeGreaterThanOrEqual(16 - 0.05);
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
  const rules = (protect: (node: ArvNode) => boolean = () => false) => ({
    protect,
    floor: (each: ArvNode) => (each.kind === "direct" ? 20 : 18)
  });
  const rolled = (plan: ReturnType<typeof planSiblings>) => {
    const roll = plan.out.find((item) => item.roll);
    return roll && roll.roll ? roll.run.map((each) => each.key) : [];
  };
  const order = (plan: ReturnType<typeof planSiblings>) =>
    plan.out.map((item) => (item.roll ? `roll:${item.run[0]!.key}` : item.p.node.key));
  const heights = (plan: ReturnType<typeof planSiblings>) =>
    plan.out.map((item) => (item.roll ? item.h : item.p.h));

  it("draws every block at the one scale and rolls the parts under 16 px (round 4, §1)", () => {
    // At 1 px a note: c (18 px, 16 drawn) stands alone; d and e (3 + 15 px) share one roll.
    const kids = [node("a", 40), node("b", 20), node("c", 18), node("d", 15), node("e", 3)];
    const plan = planSiblings(kids, 1, rules());
    expect(plan.ok).toBe(true);
    expect(rolled(plan)).toEqual(["d", "e"]);
    expect(heights(plan)).toEqual([40, 20, 18, 18]);
  });

  it("takes the smallest block into a roll that would be under 16 px, at its own height", () => {
    const kids = [node("a", 40), node("b", 20), node("c", 3)];
    const plan = planSiblings(kids, 1, rules());
    expect(rolled(plan)).toEqual(["b", "c"]);
    expect(heights(plan)).toEqual([40, 23]);
  });

  it("lifts a protected cell to 16 px, every other part paying in proportion to its notes (round 5, B)", () => {
    const kids = [node("a", 40), node("b", 15), node("d", 11), node("c", 10)];
    const plan = planSiblings(
      kids,
      1,
      rules((each) => each.key === "c")
    );
    expect(order(plan)).toEqual(["a", "c", "roll:b"]);
    // c is lifted from 10 to 18 px; a (40) and the roll (b, d: 26) give the 8 px at one ratio.
    const [a, c, roll] = heights(plan) as [number, number, number];
    expect(c).toBe(18);
    expect(a / 40).toBeCloseTo(roll / 26, 6);
    expect(a + c + roll).toBeCloseTo(76, 6);
  });

  it("does not open a deeper list whose floors cost more than 15 %, and keeps the origin in any first column", () => {
    const strong = (each: ArvNode) => each.key === "o";
    // Every child protected and the floors over the room: a deeper list does not open.
    expect(
      planSiblings(
        [node("a", 8), node("b", 6)],
        1,
        rules(() => true)
      ).ok
    ).toBe(false);
    // The first column always draws, its origin never rolled, even when the floors cannot be paid
    // with every protection (the weaker ones go first).
    const first = planSiblings([node("big", 300), node("o", 9), node("p", 8), node("q", 4)], 1, {
      ...rules((each) => each.key === "o" || each.key === "big" || each.key === "p"),
      strong,
      forced: true
    });
    expect(first.ok).toBe(true);
    expect(rolled(first)).not.toContain("o");
    expect(order(first)).toContain("o");
  });

  it("rolls small direct notes with the small topics, and names the parts with no notes", () => {
    const plan = planSiblings(
      [node("a", 40), node("b", 9), node("z", 0), node("direct:x", 12, "direct")],
      1,
      rules()
    );
    expect(rolled(plan)).toEqual(["b", "direct:x", "z"]);
    expect(plan.unnamed).toEqual([]);
    const none = planSiblings([node("a", 40), node("z", 0)], 1, rules());
    expect(rolled(none)).toEqual([]);
    expect(none.unnamed.map((each) => each.key)).toEqual(["z"]);
  });

  it("names every child in the parent when all of them roll", () => {
    const plan = planSiblings([node("a", 6), node("b", 5)], 1, rules());
    expect(plan.whole).toBe(true);
  });
});

describe("the subtopic strip (round 5, §1)", () => {
  // The verifier's input (`p4.probe.ts`): 60 subtopics in one folded row, even and skewed.
  const words = arvWords(createTranslator("pt-BR"));
  let serial = 0;
  const node = (name: string, notes: number, children: ArvNode[] = [], grow = 0, depth = 1) => {
    serial += 1;
    const id = `s${serial}`;
    const fix = (each: ArvNode, at: number): ArvNode => ({
      ...each,
      depth: at,
      children: each.children.map((child) => fix(child, at + 1))
    });
    return {
      key: topicKey(id),
      kind: "topic",
      topicId: id,
      name,
      notes,
      grow,
      health: "good",
      subtopics: children.length,
      children: children.map((child) => fix(child, depth + 1)),
      depth,
      complete: true
    } satisfies ArvNode;
  };
  for (const skew of [false, true])
    it(`merges segments under 4 px into one tail and never drops the origin's (${skew ? "skewed" : "even"})`, () => {
      const subs = Array.from({ length: 60 }, (_, index) =>
        node(`s${index}`, skew ? (index === 0 ? 941 : 1) : 20, [], index % 3, 3)
      );
      const total = subs.reduce((sum, each) => sum + each.notes, 0);
      const topic = node("Tópico", total, subs, 0, 2);
      const area = node("Área", total, [topic]);
      const origin = subs[5]!.key;
      const layout = layoutArvore({
        roots: [area, node("Outra", Math.round(total * 0.1))],
        width: 1100,
        height: 360,
        open: () => true,
        selectedKey: null,
        originKey: origin,
        pathKeys: new Set([area.key, topic.key, origin]),
        measure: tableMeasure,
        words,
        maxLevels: 2
      });
      const part = layout.byId.get(topic.key)!;
      expect(part.strip).toBe(true);
      const segments = stripSegments(part, origin);
      // Every segment 4 px or wider (the tail too, here), 2 px apart, inside the row's 8 px insets.
      for (const segment of segments) expect(segment.w).toBeGreaterThanOrEqual(4 - 0.01);
      for (let at = 1; at < segments.length; at += 1)
        expect(segments[at]!.x - (segments[at - 1]!.x + segments[at - 1]!.w)).toBeCloseTo(2, 5);
      expect(segments[0]!.x).toBeCloseTo(part.x + 9, 5);
      const last = segments.at(-1)!;
      expect(last.x + last.w).toBeCloseTo(part.x + part.w - 9, 5);
      expect(segments.filter((segment) => segment.origin)).toHaveLength(1);
      expect(segments.filter((segment) => segment.key.startsWith("tail:")).length).toBe(
        skew ? 1 : 0
      );
    });
});

describe("a roll's tooltip side (round 5, D)", () => {
  // A roll spanning to the chart's right edge, protected cells right above and below it.
  const at = (id: string, x: number, y: number, w: number, h: number, extra = {}) =>
    ({
      id,
      x,
      y,
      w,
      h,
      selected: false,
      path: false,
      here: false,
      ...extra
    }) as ArvLayout["parts"][number];
  const roll = at("roll", 300, 200, 500, 30);
  const layoutWith = (parts: ArvLayout["parts"]) =>
    ({ parts, x1: 800, y1: 560 }) as unknown as ArvLayout;
  it("never opens past the chart's edge, and moves off the protected cells", () => {
    const guarded = layoutWith([
      roll,
      at("below", 300, 232, 500, 120, { selected: true }),
      at("above", 300, 60, 500, 138, { path: true })
    ]);
    // Below and above cover a protected cell, right leaves the chart: left is clear and inside.
    expect(tipSideOf(guarded, roll, 3)).toEqual({ side: "left", fixed: true });
    // Nothing protected: below, held there (no flip).
    expect(tipSideOf(layoutWith([roll]), roll, 3)).toEqual({ side: "bottom", fixed: true });
  });
  it("covers the least of them when no side inside the chart is clear", () => {
    const wide = at("roll", 0, 200, 800, 30);
    const choice = tipSideOf(
      layoutWith([
        wide,
        at("below", 0, 232, 800, 300, { selected: true }),
        at("above", 0, 150, 800, 48, { here: true })
      ]),
      wide,
      3
    );
    expect(choice.fixed).toBe(true);
    expect(choice.side).toBe("top");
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

describe("the topic chosen in the Árvore, which the Ramo and the Grafo open on (F7 finding 8)", () => {
  const t = createTranslator("en");
  const tree = buildArvTree(sampleNodes(), (node) => nodeName(t, node, true), { wholeTree: true })!;
  const id = (n: number) => shapeId(n);

  it("is the selected part's topic, a direct part standing for its own topic", () => {
    expect(arvChosenTopic(tree, topicKey(id(sample.machado)), null, false)).toBe(
      id(sample.machado)
    );
    expect(arvChosenTopic(tree, `direct:${id(sample.forgetting)}`, null, false)).toBe(
      id(sample.forgetting)
    );
    // The selection wins over the branch opened alone.
    expect(
      arvChosenTopic(tree, topicKey(id(sample.decay)), topicKey(id(sample.memory)), false)
    ).toBe(id(sample.decay));
  });

  it("is the branch opened alone, else the branch zoomed into, when nothing is selected", () => {
    expect(arvChosenTopic(tree, null, topicKey(id(sample.literature)), false)).toBe(
      id(sample.literature)
    );
    // A zoomed read is rooted at the branch ("Memory and learning" and what is under it).
    const memory: string[] = [
      sample.memory,
      sample.forgetting,
      sample.retrieval,
      sample.testing,
      sample.spacing,
      sample.language,
      sample.social,
      sample.decay,
      sample.replications
    ].map(id);
    const zoomed = buildArvTree(
      sampleNodes()
        .filter((node) => memory.includes(node.id))
        .map((node) => (node.id === id(sample.memory) ? { ...node, parentId: null } : node)),
      (node) => nodeName(t, node, false),
      { wholeTree: false, baseDepth: 1 }
    )!;
    expect(zoomed.topicId).toBe(id(sample.memory));
    // With nothing selected the branch is the choice; its root is a topic here, not the library.
    expect(arvChosenTopic(zoomed, null, null, true)).toBe(id(sample.memory));
    expect(arvChosenTopic(zoomed, zoomed.key, null, true)).toBe(id(sample.memory));
  });

  it("is none for the library's root, its notes with no place, a key the tree lacks or no tree", () => {
    expect(arvChosenTopic(tree, null, null, false)).toBeNull();
    expect(arvChosenTopic(tree, tree.key, tree.key, false)).toBeNull();
    expect(arvChosenTopic(tree, "unsorted", null, false)).toBeNull();
    expect(arvChosenTopic(tree, topicKey("gone"), null, false)).toBeNull();
    expect(arvChosenTopic(null, topicKey(id(sample.machado)), null, false)).toBeNull();
  });
});
