import { describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import { tableMeasure } from "../../../../components/viz";
import { layoutArvore, type ArvLayout, type ArvNode } from "./map-icicle";
import { arvWords } from "./shape-model";

/**
 * Properties of `layoutArvore` over generated trees (T213 round 2, §2): every part is drawn or
 * named once, nothing under 16 px stands alone, the sums hold, "+N" adds up to the kicker, the
 * selection is never rolled; and the review's B3 and S1 cases as fixed examples.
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
  return {
    key: `topic:${id}`,
    kind: "topic",
    topicId: id,
    name,
    notes,
    grow,
    health: "good",
    subtopics: children.length,
    // Sorted as `buildArvTree` sorts: notes, largest first.
    children: [...children]
      .sort((a, b) => b.notes - a.notes)
      .map((child) => withDepth(child, depth + 1)),
    depth,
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

/** A tree of 2-6 areas, 1-12 topics each, 0-8 subtopics each; notes skewed, growth up to a third. */
function generated(seed: number): ArvNode[] {
  const next = random(seed);
  const int = (min: number, max: number) => min + Math.floor(next() * (max - min + 1));
  const notes = () => Math.max(1, Math.round(Math.exp(next() * 5.5)));
  const grow = (n: number) => (next() < 0.4 ? 0 : int(0, Math.floor(n / 3)));
  const leaf = (index: number, depth: number) => {
    const n = notes();
    return node(`${names[index % names.length]} ${seed}.${index}`, n, [], grow(n), depth);
  };
  const areas = Array.from({ length: int(2, 6) }, (_, a) => {
    const topics = Array.from({ length: int(1, 12) }, (_, b) => {
      const subs = Array.from({ length: int(0, 8) }, (_, c) => leaf(a * 100 + b * 10 + c, 3));
      if (subs.length === 0) return leaf(a * 100 + b, 2);
      const sum = subs.reduce((total, each) => total + each.notes, 0);
      const growth = subs.reduce((total, each) => total + each.grow, 0);
      return node(`${names[(a + b) % names.length]} ${seed}.${a}.${b}`, sum, subs, growth, 2);
    });
    const sum = topics.reduce((total, each) => total + each.notes, 0);
    const growth = topics.reduce((total, each) => total + each.grow, 0);
    return node(`${names[a % names.length]} ${seed}.${a}`, sum, topics, growth, 1);
  });
  return areas.sort((a, b) => b.notes - a.notes);
}

const words = arvWords(createTranslator("pt-BR"));

function lay(
  roots: ArvNode[],
  options: { width?: number; height?: number; selectedKey?: string | null; levels?: number } = {}
): ArvLayout {
  return layoutArvore({
    roots,
    width: options.width ?? 832,
    height: options.height ?? 533,
    open: () => true,
    selectedKey: options.selectedKey ?? null,
    originKey: null,
    pathKeys: new Set(),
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

describe("layoutArvore over generated trees", () => {
  const seeds = Array.from({ length: 40 }, (_, index) => index + 1);

  it("draws or names every part once, and nothing under 16 px alone", () => {
    for (const seed of seeds) {
      const layout = lay(generated(seed));
      const seen = new Map<string, number>();
      const count = (key: string) => seen.set(key, (seen.get(key) ?? 0) + 1);
      for (const part of layout.parts) {
        if (part.kind === "row" && part.node) count(part.node.key);
        for (const member of part.members) count(member.key);
        for (const child of part.inline ?? []) count(child.key);
      }
      for (const [key, times] of seen) expect(times, `${seed} ${key}`).toBe(1);
      expect(layout.stats.aloneSmall, `seed ${seed}`).toBe(0);
      expect(layout.stats.unlabelled, `seed ${seed}`).toBe(0);
      expect(layout.stats.sumErrors, `seed ${seed}`).toEqual([]);
    }
  });

  it("prints a growth that adds up to the kicker's in the first column", () => {
    for (const seed of seeds) {
      const roots = generated(seed);
      const layout = lay(roots);
      const total = roots.reduce((sum, each) => sum + each.grow, 0);
      const printed = layout.parts
        .filter((part) => part.column === 0)
        .reduce((sum, part) => sum + part.printed, 0);
      expect(printed, `seed ${seed}`).toBe(total);
    }
  });

  it("stacks each column's heights to the chart's", () => {
    for (const seed of seeds) {
      const layout = lay(generated(seed));
      const first = layout.parts.filter((part) => part.column === 0);
      const top = Math.min(...first.map((part) => part.y));
      const bottom = Math.max(...first.map((part) => part.y + part.h));
      expect(bottom - top, `seed ${seed}`).toBeGreaterThan(533 - 4);
      expect(bottom - top, `seed ${seed}`).toBeLessThanOrEqual(533 + 0.5);
    }
  });

  it("never rolls the selection when it is tall enough to stand alone", () => {
    for (const seed of seeds) {
      const roots = generated(seed);
      const total = roots.reduce((sum, each) => sum + each.notes, 0);
      // A topic of the second column at 24 px or more of the chart's 533.
      const candidates = roots
        .flatMap((area) => area.children)
        .filter((each) => (each.notes / total) * 533 >= 24);
      const chosen = candidates[seed % Math.max(1, candidates.length)];
      if (!chosen) continue;
      const layout = lay(roots, { selectedKey: chosen.key });
      expect(layout.byId.get(chosen.key)?.kind, `seed ${seed}`).toBe("row");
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

  it("never absorbs a sibling that would open into a short roll (B3, deeper)", () => {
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
    expect(deeper.parts.find((part) => part.node?.name === "y")?.kind).toBe("row");
  });

  it("puts '+N no grupo' on a line of its own in a taller roll, a bare '+N' only on one line (S1)", () => {
    for (const seed of Array.from({ length: 40 }, (_, index) => index + 1)) {
      const layout = lay(generated(seed));
      for (const part of layout.parts) {
        if (part.kind !== "roll" || !part.plus) continue;
        const said = part.plus.runs.map((run) => run.text).join("");
        const lines = part.lines.length;
        if (!/no grupo/u.test(said)) expect(lines, `${seed} ${said}`).toBe(1);
        if (lines > 1) {
          const last = part.lines.at(-1)!;
          expect(part.plus.top, `${seed} ${part.id}`).toBeGreaterThanOrEqual(
            last.top + last.lh - 1.5
          );
        }
      }
    }
  });

  it("drops the fold words before it ever cuts a name (S2), and never prints a bare '…'", () => {
    const long = "Procedimentos experimentais de memória de longo prazo";
    for (const h of [24, 40, 56]) {
      const layout = lay([node("Área", 533, [node(long, h + 2, [], 0), node("resto", 531 - h)])], {
        width: 560,
        levels: 2
      });
      const row = layout.parts.find((part) => part.node?.name === long)!;
      // Built with 12 subtopics counted, not listed.
      const words = text(layout, row.id);
      if (row.cut) expect(words).not.toMatch(/subtópicos/u);
      expect(words).not.toMatch(/(^|\s)…/u);
    }
  });
});
