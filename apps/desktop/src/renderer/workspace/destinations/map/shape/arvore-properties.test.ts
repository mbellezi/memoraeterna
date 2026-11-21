import { describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import { tableMeasure } from "../../../../components/viz";
import {
  arvoreGap,
  arvoreHeadHeight,
  arvoreRowMin,
  arvPath,
  layoutArvore,
  type ArvLayout,
  type ArvNode,
  type ArvPart
} from "./map-icicle";
import {
  toArvoreFixture,
  type ArvoreFixture,
  type TreeFixtureInput
} from "./__fixtures__/tree-fixtures";
import { arvHeadlineKeys, arvWords, nodeName } from "./shape-model";
import { buildArvTree, topicKey } from "./map-icicle";

/**
 * Properties of `layoutArvore` over generated trees (T213 round 3, §5): read from the rectangles
 * the layout draws, never from its own counters. No two parts overlap in a column; a row's parts
 * span it; every node is drawn, rolled, listed or under a folded row, once; the ruler's ticks fall
 * on the parts that hold their notes; the origin is a block. The review's B3, S1 and S2 cases follow
 * as fixed examples.
 */

/** A small deterministic generator (mulberry32). */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let serial = 0;
function node(name: string, notes: number, children: ArvNode[] = [], grow = 0, depth = 1): ArvNode {
  serial += 1;
  const id = `n${serial}`;
  const topics = children.filter((child) => child.kind === "topic");
  const directs = children.filter((child) => child.kind === "direct");
  return {
    key: `topic:${id}`,
    kind: "topic",
    topicId: id,
    name,
    notes,
    grow,
    health: "good",
    subtopics: topics.length,
    // Drawn as `buildArvTree` sorts: topics by notes, largest first, the direct notes last.
    children: [...topics.sort((a, b) => b.notes - a.notes), ...directs].map((child) =>
      withDepth(child, depth + 1)
    ),
    depth,
    complete: true
  };
}
function direct(notes: number, grow = 0): ArvNode {
  serial += 1;
  return {
    key: `direct:d${serial}`,
    kind: "direct",
    topicId: `d${serial}`,
    name: "",
    notes,
    grow,
    health: "good",
    subtopics: 0,
    children: [],
    depth: 1,
    complete: true
  };
}
function withDepth(each: ArvNode, depth: number): ArvNode {
  return { ...each, depth, children: each.children.map((child) => withDepth(child, depth + 1)) };
}

const names = [
  "Memória e aprendizagem",
  "Ciência aberta",
  "Curva do esquecimento",
  "Procedimentos experimentais de memória de longo prazo",
  "Intervalos",
  "Replicações de Ebbinghaus",
  "Sílabas sem sentido",
  "Poesia",
  "Métodos bayesianos",
  "Licenças"
];

type Shape = "mixed" | "one-area" | "wide" | "shallow" | "odd";
const shapes: readonly Shape[] = ["mixed", "one-area", "wide", "shallow", "odd"];

interface Generated {
  shape: Shape;
  roots: ArvNode[];
  originKey: string | null;
  pathKeys: ReadonlySet<string>;
}

/**
 * Trees of five shapes: mixed (2-6 areas, 1-12 topics, 0-8 subtopics), a single area, one area with
 * 500 siblings, one or two levels only, and odd ones (parts with no notes, growth above the count,
 * direct notes); each with an origin and its path.
 */
function generated(seed: number): Generated {
  const next = random(seed);
  const shape = shapes[seed % shapes.length]!;
  const int = (min: number, max: number) => min + Math.floor(next() * (max - min + 1));
  const odd = shape === "odd";
  const notes = () => (odd && next() < 0.12 ? 0 : Math.max(1, Math.round(Math.exp(next() * 5.5))));
  const grow = (n: number) =>
    odd && next() < 0.15 ? n + int(1, 9) : next() < 0.4 ? 0 : int(0, Math.floor(n / 3));
  const leaf = (index: number, depth: number) => {
    const n = notes();
    return node(`${names[index % names.length]} ${seed}.${index}`, n, [], grow(n), depth);
  };
  const parent = (name: string, kids: ArvNode[], depth: number) => {
    if (odd && kids.length > 0 && next() < 0.4) {
      const n = int(1, 40);
      kids.push(direct(n, next() < 0.5 ? int(0, n) : 0));
    }
    const sum = kids.reduce((total, each) => total + each.notes, 0);
    const growth = kids.reduce((total, each) => total + each.grow, 0);
    return node(name, sum, kids, growth, depth);
  };
  const topicCount = () => (shape === "wide" ? 500 : int(1, 12));
  const subCount = () => (shape === "wide" || shape === "shallow" ? 0 : int(0, 8));
  const areaCount = shape === "one-area" || shape === "wide" ? 1 : int(2, 6);
  const onlyAreas = shape === "shallow" && seed % 2 === 0;
  const areas = Array.from({ length: areaCount }, (_, a) => {
    if (onlyAreas) return leaf(a, 1);
    const topics = Array.from({ length: topicCount() }, (_, b) => {
      const subs = Array.from({ length: subCount() }, (_, c) => leaf(a * 100 + b * 10 + c, 3));
      if (subs.length === 0) return leaf(a * 100 + b, 2);
      return parent(`${names[(a + b) % names.length]} ${seed}.${a}.${b}`, subs, 2);
    });
    return parent(`${names[a % names.length]} ${seed}.${a}`, topics, 1);
  });
  const roots = areas.filter((area) => area.notes > 0).sort((a, b) => b.notes - a.notes);
  // The origin: a topic as deep as the tree goes, with notes, picked by the seed.
  const all: ArvNode[] = [];
  const walk = (each: ArvNode) => {
    if (each.kind === "topic" && each.notes > 0) all.push(each);
    each.children.forEach(walk);
  };
  roots.forEach(walk);
  const deepest = Math.max(...all.map((each) => each.depth));
  const deep = all.filter((each) => each.depth === deepest);
  const origin = deep[seed % deep.length] ?? null;
  const path = origin ? roots.flatMap((root) => arvPath(root, origin.key)) : [];
  return {
    shape,
    roots,
    originKey: origin?.key ?? null,
    pathKeys: new Set(path.map((each) => each.key))
  };
}

const words = arvWords(createTranslator("pt-BR"));

function lay(
  roots: ArvNode[],
  options: {
    width?: number;
    height?: number;
    selectedKey?: string | null;
    originKey?: string | null;
    pathKeys?: ReadonlySet<string>;
    alsoKeep?: ReadonlySet<string>;
    levels?: number;
  } = {}
): ArvLayout {
  return layoutArvore({
    roots,
    width: options.width ?? 832,
    height: options.height ?? 533,
    open: () => true,
    selectedKey: options.selectedKey ?? null,
    originKey: options.originKey ?? null,
    pathKeys: options.pathKeys ?? new Set(),
    ...(options.alsoKeep ? { alsoKeep: options.alsoKeep } : {}),
    measure: tableMeasure,
    words,
    maxLevels: options.levels ?? 3
  });
}

const text = (layout: ArvLayout, id: string) =>
  layout.byId
    .get(id)!
    .lines.map((line) => line.runs.map((run) => run.text).join(""))
    .join(" | ");

/** The rectangles' own properties, read from the drawing (round 3, §5). */
function checkRects(
  layout: ArvLayout,
  roots: readonly ArvNode[],
  height: number,
  label: string,
  kept: readonly (string | null)[] = []
) {
  const parts = layout.parts;
  const y0 = arvoreHeadHeight;
  const y1 = y0 + height;
  // Every part is named, at least 16 px tall; a cut name stays inside its box, and the origin and
  // the selection are never cut (S2).
  for (const part of parts) {
    expect(part.lines.length, `${label} ${part.id} unnamed`).toBeGreaterThan(0);
    expect(part.h, `${label} ${part.id} height`).toBeGreaterThanOrEqual(arvoreRowMin - 0.05);
    for (const line of part.lines)
      expect(line.x + line.width, `${label} ${part.id} past its box`).toBeLessThanOrEqual(
        part.x + part.w + 0.5
      );
    if (part.node && kept.includes(part.node.key))
      expect(text(layout, part.id), `${label} ${part.id} cut`).not.toMatch(/…/u);
  }
  // No two parts of a column overlap.
  const columns = new Map<number, ArvPart[]>();
  for (const part of parts) columns.set(part.column, [...(columns.get(part.column) ?? []), part]);
  for (const [column, list] of columns) {
    const sorted = [...list].sort((a, b) => a.y - b.y);
    for (let at = 1; at < sorted.length; at += 1) {
      const before = sorted[at - 1]!;
      const after = sorted[at]!;
      expect(
        after.y,
        `${label} c${column} ${before.id} overlaps ${after.id}`
      ).toBeGreaterThanOrEqual(before.y + before.h + arvoreGap - 0.15);
    }
  }
  // The first column spans the frame; a row's parts span the row, to its right.
  const first = columns.get(0) ?? [];
  expect(Math.min(...first.map((part) => part.y)), label).toBeCloseTo(y0 + arvoreGap / 2, 0);
  expect(Math.max(...first.map((part) => part.y + part.h)), label).toBeCloseTo(
    y1 - arvoreGap / 2,
    0
  );
  for (const part of parts) {
    if (part.kind !== "row" || part.leaf) continue;
    const kids = parts.filter((child) => child.parentId === part.id);
    expect(kids.length, `${label} ${part.id} opens to nothing`).toBeGreaterThan(0);
    expect(Math.abs(Math.min(...kids.map((kid) => kid.y)) - part.y), label).toBeLessThan(0.2);
    expect(
      Math.abs(Math.max(...kids.map((kid) => kid.y + kid.h)) - (part.y + part.h)),
      `${label} ${part.id} bottom`
    ).toBeLessThan(0.2);
    for (const kid of kids) expect(kid.x, label).toBeGreaterThan(part.x + part.w);
  }
  // Every node is drawn, rolled, listed or under a folded row, and only once.
  const seen = new Map<string, number>();
  const count = (key: string) => seen.set(key, (seen.get(key) ?? 0) + 1);
  for (const part of parts) {
    if (part.node) count(part.node.key);
    for (const member of part.members) count(member.key);
    for (const child of part.inline ?? []) count(child.key);
  }
  for (const [key, times] of seen) expect(times, `${label} ${key} twice`).toBe(1);
  const covered = (each: ArvNode, folded: boolean): void => {
    if (!folded && each.notes > 0)
      expect(seen.has(each.key), `${label} ${each.name || each.key} not drawn`).toBe(true);
    const drawn = layout.byId.get(each.key);
    // Under a row drawn as a leaf (folded or listed inline), or not drawn at all: folded.
    const below = folded || !drawn || drawn.leaf;
    for (const child of each.children) covered(child, below);
  };
  for (const root of roots) covered(root, false);
  // The ruler's ticks fall on the first-column part that holds their notes (one mapping).
  const ordered = [...first].sort((a, b) => a.y - b.y);
  let at = 0;
  const spans = ordered.map((part) => {
    const span = { part, a: at, b: at + part.notes };
    at += part.notes;
    return span;
  });
  // The ticks are linear (round 4, §1); a first-column cell lifted or lending moves its neighbours'
  // edges by its pixels, never more.
  const k = (layout.y1 - layout.y0) / layout.total;
  const slack =
    arvoreGap + first.reduce((sum, part) => sum + Math.abs(part.h + arvoreGap - part.notes * k), 0);
  for (const tick of layout.ticks) {
    if (tick.label === null) continue;
    const value = Number(tick.label.replace(/\D/gu, ""));
    const holder = spans.find((span) => value >= span.a && value <= span.b);
    expect(holder, `${label} tick ${value}`).toBeDefined();
    expect(tick.y, `${label} tick ${value}`).toBeGreaterThanOrEqual(holder!.part.y - slack);
    expect(tick.y, `${label} tick ${value}`).toBeLessThanOrEqual(
      holder!.part.y + holder!.part.h + slack
    );
  }
}

/**
 * The frame's one linear scale, read from the rectangles (round 4, §1): every unprotected block of a
 * column is drawn at (height + gap) / notes = the frame's px per note within 1 px, but for the floors
 * (an area under 20 px, direct notes under 18 px) and at most one lender per list (the largest block,
 * beside a roll, giving it at most 18 px); within a column no unprotected block is taller than one with
 * more notes; the ruler's ticks are evenly spaced. `protectedKeys` are the cells on the way to the
 * origin, the selection and the headline's subjects, computed here from the tree.
 */
function checkScale(
  layout: ArvLayout,
  roots: readonly ArvNode[],
  keys: readonly (string | null)[],
  label: string
) {
  const k = (layout.y1 - layout.y0) / layout.total;
  const protectedKeys = new Set<string>();
  for (const key of keys)
    if (key)
      for (const root of roots) for (const each of arvPath(root, key)) protectedKeys.add(each.key);
  const blocks = layout.parts.filter(
    (part) => part.kind !== "roll" && part.node && !protectedKeys.has(part.node.key)
  );
  const floorOf = (part: ArvPart) =>
    part.kind === "direct" ? 20 : part.node!.depth === 1 ? 22 : 18;
  const groups = new Map<string, ArvPart[]>();
  for (const part of layout.parts) {
    const id = part.parentId ?? "root";
    groups.set(id, [...(groups.get(id) ?? []), part]);
  }
  const lenders = new Set<string>();
  const lent = new Map<string, number>();
  for (const part of blocks) {
    const drawn = part.h + arvoreGap;
    const honest = part.notes * k;
    if (Math.abs(drawn - honest) <= 1) continue;
    if (honest < floorOf(part) && Math.abs(drawn - floorOf(part)) <= 1) continue;
    // A lender: shorter by at most 18 px, the largest unprotected block of a list with a roll.
    const siblings = groups.get(part.parentId ?? "root")!;
    const largest = siblings
      .filter((each) => each.kind !== "roll" && each.node && !protectedKeys.has(each.node.key))
      .sort((a, b) => b.notes - a.notes)[0];
    const lifted = siblings
      .filter((each) => each.kind !== "roll" && each.node && each.id !== part.id)
      .reduce((sum, each) => sum + Math.max(0, each.h + arvoreGap - each.notes * k), 0);
    // A lender's own largest child lends its parent's pixels in turn (one chain).
    const parent = part.parentId ? layout.byId.get(part.parentId) : undefined;
    const passed = parent ? Math.max(0, parent.notes * k - (parent.h + arvoreGap)) : 0;
    expect(
      // The largest block lending, or a roll of one drawn as its member (no roll in the list).
      ((part.id === largest?.id && drawn < honest) ||
        !siblings.some((each) => each.kind === "roll")) &&
        Math.abs(honest - drawn) <= 18 + lifted + passed + 0.5,
      `${label} ${part.node!.name}: ${drawn.toFixed(1)} px for ${part.notes} notes (${honest.toFixed(1)})`
    ).toBe(true);
    // At most the lender and the roll of one it pays, per list.
    const group = part.parentId ?? "root";
    lent.set(group, (lent.get(group) ?? 0) + 1);
    expect(lent.get(group)!, `${label} three off the scale`).toBeLessThanOrEqual(2);
    lenders.add(part.parentId ?? "root");
  }
  // Within a column, more notes is never shorter (lenders and floors aside).
  const byColumn = new Map<number, ArvPart[]>();
  for (const part of blocks)
    byColumn.set(part.column, [...(byColumn.get(part.column) ?? []), part]);
  for (const [column, list] of byColumn) {
    const honest = list
      .filter(
        (part) =>
          !lenders.has(part.parentId ?? "root") || part.notes * k - (part.h + arvoreGap) <= 1
      )
      .sort((a, b) => a.notes - b.notes);
    for (let at = 1; at < honest.length; at += 1)
      if (honest[at]!.notes > honest[at - 1]!.notes)
        expect(
          honest[at]!.h + 1,
          `${label} c${column} ${honest[at]!.id} vs ${honest[at - 1]!.id}`
        ).toBeGreaterThanOrEqual(
          Math.min(honest[at - 1]!.h, honest[at - 1]!.notes * k - arvoreGap)
        );
  }
  // Evenly spaced ticks: one step in px for every tick but the closing one.
  const ys = layout.ticks.slice(0, -1).map((tick) => tick.y);
  for (let at = 2; at < ys.length; at += 1)
    expect(
      Math.abs(ys[at]! - ys[at - 1]! - (ys[1]! - ys[0]!)),
      `${label} tick ${at}`
    ).toBeLessThanOrEqual(0.15);
}

/** The record's trees (`scripts/screens/fixtures/tree.ts`), read at run time as the screens do. */
type Variant = "topics-30" | "topics-300" | "topics-1975";
const generator = new URL(
  "../../../../../../../../scripts/screens/fixtures/tree.ts",
  import.meta.url
).pathname;
async function fixture(variant: Variant): Promise<ArvoreFixture> {
  const module = (await import(/* @vite-ignore */ generator)) as {
    buildTree: (variant: string, language: string) => TreeFixtureInput;
  };
  return toArvoreFixture(module.buildTree(variant, "pt-BR"));
}

describe("layoutArvore over generated trees", () => {
  const seeds = Array.from({ length: 150 }, (_, index) => index + 1);

  it("draws each tree as rectangles that hold: no overlap, rows spanned, every node, one ruler", () => {
    for (const seed of seeds) {
      const tree = generated(seed);
      for (const [width, levels] of [
        [832, 3],
        [560, 2]
      ] as const) {
        const layout = lay(tree.roots, {
          width,
          levels,
          originKey: tree.originKey,
          pathKeys: tree.pathKeys
        });
        const label = `seed ${seed} (${tree.shape}) ${width}`;
        checkRects(layout, tree.roots, 533, label, [tree.originKey]);
        checkScale(layout, tree.roots, [tree.originKey], label);
      }
    }
  });

  it("draws the origin, or the deepest cell on its way the scale allows, as a block never cut", () => {
    for (const seed of seeds) {
      const tree = generated(seed);
      if (!tree.originKey) continue;
      for (const [width, levels] of [
        [832, 3],
        [560, 2],
        [521, 2]
      ] as const) {
        const layout = lay(tree.roots, {
          width,
          levels,
          originKey: tree.originKey,
          pathKeys: tree.pathKeys
        });
        const here = layout.hereId ? layout.byId.get(layout.hereId) : undefined;
        expect(here?.kind, `seed ${seed} (${tree.shape}) ${width}`).toBe("row");
        expect(here!.h, `seed ${seed}`).toBeGreaterThanOrEqual(16 - 0.05);
        // S2 (round 4, §5): the origin wraps to its block's lines before any cut.
        const origin = layout.byId.get(tree.originKey);
        if (origin)
          expect(origin.cut, `seed ${seed} ${width}: ${text(layout, origin.id)}`).toBe(false);
        // Never in a roll: drawn, or under the deepest drawn cell on its way.
        expect(
          layout.parts.some((part) => part.members.some((m) => m.key === tree.originKey)),
          `seed ${seed} ${width} rolled`
        ).toBe(false);
      }
    }
  });

  it("prints a growth that adds up to the kicker's in the first column", () => {
    for (const seed of seeds) {
      const { roots } = generated(seed);
      const layout = lay(roots);
      const total = roots.reduce((sum, each) => sum + each.grow, 0);
      const printed = layout.parts
        .filter((part) => part.column === 0)
        .reduce((sum, part) => sum + part.printed, 0);
      expect(printed, `seed ${seed}`).toBe(total);
    }
  });

  it("never rolls the selection, and never cuts its name", () => {
    for (const seed of seeds) {
      const { roots, shape } = generated(seed);
      if (shape === "wide") continue;
      const candidates = roots.flatMap((area) =>
        area.children.filter((each) => each.kind === "topic" && each.notes > 0)
      );
      const chosen = candidates[seed % Math.max(1, candidates.length)];
      if (!chosen) continue;
      const layout = lay(roots, { selectedKey: chosen.key });
      const drawn = layout.byId.get(chosen.key);
      expect(
        layout.parts.some((part) => part.members.some((m) => m.key === chosen.key)),
        `seed ${seed} (${shape}) rolled`
      ).toBe(false);
      if (drawn) expect(drawn.cut, `seed ${seed} selection cut`).toBe(false);
      // Not drawn: its area could not pay the floors at the true scale, so it names or counts it.
      else
        expect(layout.byId.get(roots.find((a) => a.children.includes(chosen))!.key)?.leaf).toBe(
          true
        );
      checkScale(layout, roots, [chosen.key], `seed ${seed} selection`);
    }
  });
});

describe("the review's cases (B3, S1, S2)", () => {
  it("never folds a large first-column area into a roll with a tiny one (B3, forced)", () => {
    const layout = lay([
      node("Grande", 5000, [node("g1", 3000), node("g2", 2000)]),
      node("Pequena", 2)
    ]);
    const big = layout.parts.find((part) => part.node?.name === "Grande");
    expect(big?.kind).toBe("row");
    expect(
      layout.parts.some(
        (part) => part.kind === "roll" && part.members.some((m) => m.name === "Grande")
      )
    ).toBe(false);
  });

  it("never rolls a large sibling with a tiny one (B3): the first column lends, a deeper list names", () => {
    const three = lay([
      node("A", 400, [node("a1", 250), node("a2", 150)]),
      node("B", 300, [node("b1", 200), node("b2", 100)]),
      node("C", 2)
    ]);
    expect(three.parts.find((part) => part.node?.name === "B")?.kind).toBe("row");
    const deeper = lay([
      node("Área", 702, [
        node("x", 400),
        node("y", 300, [node("y1", 200), node("y2", 100)]),
        node("z", 2)
      ])
    ]);
    // z (1.5 px) cannot be read and y is far past the threshold: the area lists its topics itself.
    const area = deeper.parts.find((part) => part.node?.name === "Área")!;
    expect(area.leaf).toBe(true);
    expect(area.inline?.map((each) => each.name)).toBeUndefined();
    expect(
      deeper.parts.some((part) => part.kind === "roll" && part.members.some((m) => m.name === "y"))
    ).toBe(false);
  });

  it("keeps an origin with a long name whole in a narrow first column (the verifier's case, §5)", () => {
    const origin = node("Procedimentos experimentais de memória de longo prazo", 300, [
      node("filho grande", 200, [], 0, 2),
      node("filho menor", 100, [], 0, 2)
    ]);
    const roots = [origin, node("Outra área", 300), node("Mais uma área", 280)];
    const layout = lay(roots, {
      width: 521,
      height: 622,
      levels: 2,
      originKey: origin.key,
      pathKeys: new Set([origin.key])
    });
    const drawn = layout.byId.get(origin.key)!;
    expect(drawn.cut, text(layout, drawn.id)).toBe(false);
    expect(text(layout, drawn.id)).toContain("longo prazo");
  });

  it("says '+N no grupo' wherever a roll's lines are more than one, after its words (S1)", () => {
    for (const seed of Array.from({ length: 40 }, (_, index) => index + 1)) {
      const layout = lay(generated(seed).roots);
      for (const part of layout.parts) {
        if (part.kind !== "roll" || !part.plus) continue;
        const said = part.plus.runs.map((run) => run.text).join("");
        const members = part.members.filter((member) => member.notes > 0).length;
        if (part.lines.length > 1 && members > 1)
          expect(said, `${seed} ${part.id}`).toMatch(/no grupo/u);
        if (members === 1) expect(said, `${seed} ${part.id}`).not.toMatch(/no grupo/u);
        // Never beside a member's count: under the last line, or right of its words.
        const last = part.lines.at(-1)!;
        const below = part.plus.top >= last.top + last.lh - 1.5;
        const after = part.plus.x >= last.x + last.width;
        expect(below || after, `${seed} ${part.id}`).toBe(true);
      }
    }
  });

  it("keeps a long name whole in a narrow column, dropping its fold words first (S2)", () => {
    const long = "Procedimentos experimentais de memória de longo prazo";
    const subs = (total: number) =>
      Array.from({ length: 12 }, (_, index) => node(`sub ${index}`, index < 11 ? 1 : total - 11));
    for (const h of [24, 40, 56]) {
      const row = node(long, h + 2, subs(h + 2));
      const layout = lay([node("Área", 533, [row, node("resto", 531 - h)])], {
        width: 560,
        levels: 2
      });
      const drawn = layout.byId.get(row.key)!;
      // Two columns: the topic cannot open, so it folds its 12 subtopics.
      expect(drawn.folded).toBe(12);
      const said = text(layout, drawn.id);
      expect(said.startsWith("Procedimentos")).toBe(true);
      expect(said).not.toMatch(/(^|\s)…/u);
      // At 24 px one line cannot hold the name: it is cut at a word, and the fold words went first.
      // From 40 px the name wraps whole, and the subtopic strip yields to it where both cannot fit.
      expect(drawn.cut, `${h}: ${said}`).toBe(h < 40);
      if (h < 40) expect(said).not.toMatch(/subtópicos/u);
      if (drawn.strip) {
        const bottom = Math.max(...drawn.lines.map((line) => line.top + line.lh));
        expect(bottom).toBeLessThanOrEqual(drawn.y + drawn.h - 8 + 0.5);
      }
      for (const line of drawn.lines)
        expect(line.x + line.width).toBeLessThanOrEqual(drawn.x + drawn.w + 0.5);
    }
  });
});

describe("the record's trees at the one scale (round 4, §1)", () => {
  for (const variant of ["topics-30", "topics-300", "topics-1975"] as const)
    for (const [width, levels] of [
      [832, 3],
      [560, 2]
    ] as const)
      it(`draws every unprotected block at the frame's scale (${variant}, ${width} px)`, async () => {
        const fx = await fixture(variant);
        const t = createTranslator("pt-BR");
        const tree = buildArvTree(fx.shape.nodes, (each) => nodeName(t, each, true))!;
        const originKey = fx.originId ? topicKey(fx.originId) : null;
        const path = originKey ? tree.children.flatMap((root) => arvPath(root, originKey)) : [];
        const root = variant === "topics-1975" ? path[0]! : tree;
        const headline = arvHeadlineKeys(root);
        const layout = lay(root.children, {
          width,
          height: 580,
          levels,
          originKey,
          pathKeys: new Set(path.map((each) => each.key)),
          alsoKeep: headline
        });
        const label = `${variant} ${width}`;
        checkScale(layout, root.children, [originKey, ...headline], label);
        expect(layout.stats.cutNames, label).toBe(0);
        expect(layout.stats.unlabelled, label).toBe(0);
      });
});
