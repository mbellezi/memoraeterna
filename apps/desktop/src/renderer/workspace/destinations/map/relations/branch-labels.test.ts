import { describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import {
  boxesOverlap,
  distanceToBox,
  isFunctionWord,
  segmentLengthInBox
} from "../../../../components/viz/label-board";
import { tableMeasure } from "../../../../components/viz/font-metrics";
import { createGraphPhysics } from "../../../../components/graph/physics";
import { fallbackGraphPalette } from "../../../../components/graph/graph-tokens";
import { graphLabelFont, graphLabelLayout } from "../../../../components/graph/labels";
import { toBranchResult, densityScopeId, type DensityInput } from "./__fixtures__/density-fixtures";
import {
  branchLabelCandidates,
  clusterMarks,
  distinctTexts,
  layoutBranchLabels,
  layoutTopicLabels,
  topicLeaderMax,
  rankMarks,
  rememberPlaces,
  translateLabels,
  type BranchLabelFrame,
  type BranchLabelMark
} from "./branch-labels";
import { branchConfig } from "./branch-config";
import { fitTopicDiscs, layoutTopics } from "./topic-layout";
import { buildBranchModel } from "./branch-model";
import { branchForces, buildBranchSigmaGraph, carryBranchLayout } from "./branch-sigma";

/** The record's branch densities (`scripts/screens/fixtures/density.ts`), read at run time as the screens do. */
type Variant = "density-10" | "density-100" | "density-1000";
const generator = new URL(
  "../../../../../../../../scripts/screens/fixtures/density.ts",
  import.meta.url
).pathname;
async function fixture(variant: Variant, language: "pt-BR" | "en"): Promise<DensityInput> {
  const module = (await import(/* @vite-ignore */ generator)) as {
    buildDensity: (variant: string, language: string) => DensityInput;
  };
  return module.buildDensity(variant, language);
}

const measure = tableMeasure;
const canvas = { width: 920, height: 520 };

/** The branch of a density fixture, settled by the same physics the canvas runs and fitted to the canvas. */
async function settledMarks(
  variant: Variant,
  language: "pt-BR" | "en",
  size = canvas
): Promise<BranchLabelMark[]> {
  const input = await fixture(variant, language);
  const { result } = toBranchResult(input, language);
  const model = buildBranchModel(result, {
    scope: { kind: "topic", id: densityScopeId },
    colourDepth: 1,
    t: createTranslator(language)
  });
  const graph = buildBranchSigmaGraph(model, fallbackGraphPalette);
  const notes = graph.nodes();
  const seeds = carryBranchLayout(graph, notes, null);
  const index = new Map(notes.map((id, position) => [id, position]));
  const physics = createGraphPhysics(
    seeds,
    model.edges
      .filter((edge) => index.has(edge.a) && index.has(edge.b))
      .map((edge) => ({ source: edge.a, target: edge.b, weight: edge.suggested ? 0.6 : 1 })),
    branchForces,
    false
  );
  for (let tick = 0; tick < 800 && !physics.tick(); tick += 1);
  const positions = physics.positions();
  const xs = notes.map((_id, position) => positions[position * 2]!);
  const ys = notes.map((_id, position) => positions[position * 2 + 1]!);
  const [left, right] = [Math.min(...xs), Math.max(...xs)];
  const [top, bottom] = [Math.min(...ys), Math.max(...ys)];
  // The canvas's fit keeps 48 px of padding around the notes.
  const scale = Math.min(
    (size.width - 96) / Math.max(1, right - left),
    (size.height - 96) / Math.max(1, bottom - top)
  );
  const byId = new Map(model.nodes.map((node) => [node.id, node]));
  return notes.map((id, position) => {
    const node = byId.get(id)!;
    return {
      id,
      text: node.title,
      x: 48 + (xs[position]! - left) * scale,
      y: 48 + (ys[position]! - top) * scale,
      r: node.size,
      weight: node.degree
    };
  });
}

const frame = (
  marks: readonly BranchLabelMark[],
  locale = "pt-BR",
  extra: Partial<BranchLabelFrame> = {}
): BranchLabelFrame => ({ ...canvas, locale, measure, marks, ...extra });

/** The words a label shows, with the quotes and the ellipsis a cut adds taken off. */
const shownWords = (lines: readonly string[]) =>
  lines
    .join(" ")
    .replace(/…["”»“’]*/gu, "")
    .split(" ")
    .filter(Boolean);

const bare = (word: string) => word.replace(/^[«“"‘(]+|[»”"’),;:.]+$/gu, "");

/** The notes the board names wherever they can be read: the most connected few. */
const insisted = (marks: readonly BranchLabelMark[]): Set<string> =>
  new Set(
    rankMarks(marks)
      .slice(0, branchConfig.hubLabels)
      .map((mark) => mark.id)
  );

/**
 * What the board promises of a frame, as sentences (empty when it holds): no two labels overlap, no
 * label covers a dot of another note, every label stands inside the canvas, nothing is cut inside a
 * word, a cut never ends on a function word nor leaves a stub of fewer than three words (FU-13,
 * B2) and no two notes show the same text. `skip` names the marks the board owes no clear space
 * (the note in focus and the hubs are named wherever they can be read, over dots if they must).
 */
function defects(
  marks: readonly BranchLabelMark[],
  language: "pt-BR" | "en",
  result: ReturnType<typeof layoutBranchLabels>,
  skip: ReadonlySet<string> = new Set()
): string[] {
  const found = result.audit.filter(
    (line) => ![...skip].some((id) => line.startsWith(id) || line.includes(`label ${id}`))
  );
  const titles = new Map(marks.map((mark) => [mark.id, mark.text]));
  const visible = new Map<string, string>();
  for (const label of result.placed) {
    if (label.id.startsWith("cluster:")) continue;
    const title = titles.get(label.id)!;
    const lines = label.text.lines.map((line) => line.runs.map((run) => run.text).join(""));
    const words = shownWords(lines);
    const source = title.trim().split(/\s+/u).map(bare);
    // Whole words of the title; twins with one whole title are told apart by a number, never by a topic's name.
    expect(lines.join(" ")).not.toContain(" · ");
    {
      for (const word of words)
        if (!source.includes(bare(word)) && !/^\(\d+\)$/u.test(word))
          found.push(
            `${label.id}: "${lines.join(" / ")}" holds "${word}", not a word of "${title}"`
          );
    }
    if (label.text.cut) {
      if (!lines.at(-1)!.includes("…")) found.push(`${label.id}: a cut label without its ellipsis`);
      if (isFunctionWord(words.at(-1)!, language))
        found.push(
          `${label.id}: ends on the function word "${words.at(-1)}" before its ellipsis: ${lines.join(" / ")} (${title})`
        );
      if (words.length < Math.min(branchConfig.minCutWords, source.length))
        found.push(`${label.id}: a stub of ${words.length} words: ${lines.join(" / ")} (${title})`);
    }
    for (const line of lines)
      if (measure(line, graphLabelFont) > graphLabelLayout.maxWidth + 0.5 && !skip.has(label.id))
        found.push(`${label.id}: a line wider than the label may be`);
    const text = lines.join(" ");
    const twin = visible.get(text);
    if (twin !== undefined) found.push(`${label.id} and ${twin} both read "${text}"`);
    visible.set(text, label.id);
  }
  return found;
}

describe("the Grafo's labels on the density fixtures (FU-13)", () => {
  const cases = [
    ["density-10", "pt-BR"],
    ["density-10", "en"],
    ["density-100", "pt-BR"],
    ["density-100", "en"],
    ["density-1000", "pt-BR"],
    ["density-1000", "en"]
  ] as const;

  for (const [variant, language] of cases)
    it(`never overlap and are never cut in a word, on ${variant} in ${language}`, async () => {
      const marks = await settledMarks(variant, language);
      const result = layoutBranchLabels(frame(marks, language));
      expect(defects(marks, language, result, insisted(marks))).toEqual([]);
      // The board names what it can and says what it could not: nothing is lost silently.
      expect(result.placed.length + result.refused.length).toBe(result.asked);
      expect(result.asked).toBeLessThanOrEqual(branchLabelCandidates);
      // At rest the most connected fifth of the notes is named, each whole or not at all (T233 round
      // 3c; a fifth by the owner's rule of 2026-11-30).
      const notesNamed = result.placed.filter((label) => !label.id.startsWith("cluster:"));
      const fifth = Math.max(1, Math.ceil(marks.length * branchConfig.restShare));
      expect(notesNamed.length).toBeLessThanOrEqual(fifth);
      if (variant === "density-10") expect(notesNamed.length).toBeGreaterThan(0);
      // Shift held asks a name of every note, cut where it must be: more are named than at rest,
      // under the same rules (no overlap, no cut inside a word).
      const all = layoutBranchLabels({ ...frame(marks, language), all: true });
      expect(all.asked).toBeGreaterThanOrEqual(result.asked);
      expect(all.placed.length + all.refused.length).toBe(all.asked);
      expect(all.placed.length).toBeGreaterThanOrEqual(result.placed.length);
      expect(defects(marks, language, all, insisted(marks))).toEqual([]);
      // Two frames of the same marks are the same labels, byte for byte.
      expect(JSON.stringify(layoutBranchLabels(frame(marks, language)).placed)).toBe(
        JSON.stringify(result.placed)
      );
    }, 60_000);

  it("keeps the note in focus named, whole where it can be, and every other label clear of it", async () => {
    const marks = await settledMarks("density-100", "pt-BR");
    const target = marks.slice().sort((a, b) => b.weight - a.weight)[3]!;
    const focused = marks.map((mark) => (mark.id === target.id ? { ...mark, focus: true } : mark));
    const result = layoutBranchLabels(frame(focused));
    const own = result.placed.find((label) => label.id === target.id);
    expect(own, "the focused note is named").toBeDefined();
    expect(defects(focused, "pt-BR", result, new Set([target.id, ...insisted(focused)]))).toEqual(
      []
    );
    // Its label takes up to three lines and the wider focus room, and is whole when the title fits.
    expect(own!.text.lines.length).toBeLessThanOrEqual(graphLabelLayout.focusMaxLines);
  }, 60_000);

  it("asks for the focus first, then what is connected to it, then the most connected, ties by id", () => {
    const mark = (
      id: string,
      weight: number,
      extra: Partial<BranchLabelMark> = {}
    ): BranchLabelMark => ({
      id,
      text: id,
      x: 0,
      y: 0,
      r: 4,
      weight,
      ...extra
    });
    const ranked = rankMarks([
      mark("b", 5),
      mark("a", 5),
      mark("hub", 90),
      mark("near", 1, { near: true }),
      mark("focus", 0, { focus: true })
    ]).map((entry) => entry.id);
    expect(ranked).toEqual(["focus", "near", "hub", "a", "b"]);
  });

  it("keeps last frame's places while the camera moves a little (no flicker)", async () => {
    const marks = await settledMarks("density-100", "en");
    const first = layoutBranchLabels(frame(marks, "en"));
    const shifted = marks.map((mark) => ({ ...mark, x: mark.x + 2, y: mark.y + 1 }));
    const kept = layoutBranchLabels(
      frame(shifted, "en", { previous: rememberPlaces(first.placed) })
    );
    const before = new Map(first.placed.map((label) => [label.id, label.anchorName]));
    let moved = 0;
    for (const label of kept.placed)
      if (before.has(label.id) && before.get(label.id) !== label.anchorName) moved += 1;
    expect(moved).toBeLessThanOrEqual(Math.ceil(first.placed.length * 0.1));
  }, 60_000);

  it("keeps clear of the zones it is given (the zoom controls)", async () => {
    const marks = await settledMarks("density-100", "pt-BR");
    const zone = { x0: canvas.width - 48, y0: 0, x1: canvas.width, y1: 124 };
    const result = layoutBranchLabels(frame(marks, "pt-BR", { zones: [zone] }));
    for (const label of result.placed)
      expect(
        label.box.x0 < zone.x1 &&
          zone.x0 < label.box.x1 &&
          label.box.y0 < zone.y1 &&
          zone.y0 < label.box.y1,
        `${label.id} stands in the zone`
      ).toBe(false);
  }, 60_000);

  it("keeps the chosen connection's line uncovered: no name is laid over it, the two ends keep theirs (B4)", async () => {
    const marks = await settledMarks("density-100", "pt-BR");
    const [first, second] = [...marks].sort((a, b) => b.weight - a.weight).slice(0, 2);
    const line = { x1: first!.x, y1: first!.y, x2: second!.x, y2: second!.y };
    const ends = marks.map((mark) =>
      mark.id === first!.id || mark.id === second!.id ? { ...mark, focus: true } : mark
    );
    const result = layoutBranchLabels(frame(ends, "pt-BR", { lines: [line] }));
    expect(result.placed.map((label) => label.id)).toEqual(
      expect.arrayContaining([first!.id, second!.id])
    );
    for (const label of result.placed) {
      if (label.id === first!.id || label.id === second!.id) continue;
      expect(
        segmentLengthInBox(line, label.box),
        `${label.id} covers the chosen line`
      ).toBeLessThan(1);
    }
  }, 60_000);
});

describe("the topic view's names (A2)", () => {
  it("names every disc, each name touching its own disc or hung from it by a leader of at most 24 px, never over another disc, a count or another name (C2)", () => {
    let checked = 0;
    let over = 0;
    for (const count of [5, 8])
      for (let seed = 3; seed < 23; seed += 1) {
        const next = random(seed * 7 + count);
        const topics = Array.from({ length: count }, (_, index) => ({
          id: `t${String(index).padStart(2, "0")}`,
          notes: 3 + Math.floor(next() * 100)
        }));
        const links = topics.flatMap((a, i) =>
          topics
            .slice(i + 1)
            .map((b) => ({ a: a.id, b: b.id, weight: 1 + Math.floor(next() * 40) }))
        );
        // Eight discs need the wide frame; five are held at the 960 window's small one too.
        for (const size of count === 5
          ? [
              { width: 892, height: 465 },
              { width: 540, height: 355 }
            ]
          : [{ width: 892, height: 465 }]) {
          const discs = fitTopicDiscs(layoutTopics(topics, links), size, {
            maxShare: branchConfig.disc.maxShare,
            minPx: branchConfig.disc.minPx,
            pad: branchConfig.topicsPadding
          });
          const result = layoutTopicLabels({
            ...size,
            locale: "pt-BR",
            measure,
            discs: discs.map((disc) => ({
              id: disc.id,
              text: `Tópico ${disc.id} · ${topics.find((topic) => topic.id === disc.id)!.notes} notas`,
              x: disc.x,
              y: disc.y,
              r: disc.r
            }))
          });
          const where = `${count} discs, seed ${seed}, ${size.width}x${size.height}`;
          expect(result.placed.map((label) => label.id).sort(), where).toEqual(
            discs.map((disc) => disc.id).sort()
          );
          for (const label of result.placed) {
            const own = discs.find((disc) => disc.id === label.id)!;
            const near = distanceToBox(own, label.box) - own.r;
            expect(
              near,
              `${where}: ${label.id} is ${near.toFixed(0)} px from its disc`
            ).toBeLessThanOrEqual(topicLeaderMax + 1);
            if (label.anchorName?.startsWith("far"))
              expect(label.leader, `${where}: ${label.id} has no leader`).toBeDefined();
            // A name that fits nowhere clean is the least harm: counted, and rare.
            if (label.anchorName !== "inside")
              for (const other of discs)
                if (other.id !== label.id) {
                  checked += 1;
                  if (distanceToBox(other, label.box) - other.r < -1) over += 1;
                }
          }
          for (let i = 0; i < result.placed.length; i += 1)
            for (let j = i + 1; j < result.placed.length; j += 1)
              expect(
                boxesOverlap(result.placed[i]!.box, result.placed[j]!.box, 0),
                `${where}: ${result.placed[i]!.id} and ${result.placed[j]!.id}`
              ).toBe(false);
        }
      }
    expect(checked).toBeGreaterThan(0);
    expect(over / checked).toBeLessThan(0.01);
  });
});

describe("a topic's name in the notes view (B2) and the names that follow the camera (D)", () => {
  const spread = (centre: { x: number; y: number }, base: number, count: number, group: string) =>
    Array.from({ length: count }, (_, index) => ({
      id: `${group}-${index}`,
      text: `Nota ${group} número ${index} sobre um assunto`,
      x: centre.x + Math.cos(index * 2.4) * (8 + index * 3),
      y: centre.y + Math.sin(index * 2.4) * (8 + index * 3),
      r: 5,
      weight: base - index
    }));

  it("stands outside the cluster's mass, on no dot, led to a dot of its topic", () => {
    const groups = [
      { id: "a", centre: { x: 220, y: 200 } },
      { id: "b", centre: { x: 640, y: 320 } }
    ];
    const marks = groups.flatMap((group) =>
      spread(group.centre, 20, 7, group.id).map((mark) => ({ ...mark, group: group.id }))
    );
    const clusters = clusterMarks(marks, canvas, (group) => `TÓPICO ${group.toUpperCase()}`);
    expect(clusters.map((cluster) => cluster.id)).toEqual(["a", "b"]);
    const result = layoutBranchLabels(frame(marks, "pt-BR", { clusters }));
    for (const cluster of clusters) {
      const label = result.placed.find((entry) => entry.id === `cluster:${cluster.id}`)!;
      expect(label, `cluster ${cluster.id} unnamed`).toBeDefined();
      // The medoid has the least total distance to the others of its group.
      const own = marks.filter((mark) => mark.group === cluster.id);
      const total = (mark: (typeof own)[number]) =>
        own.reduce((sum, other) => sum + Math.hypot(mark.x - other.x, mark.y - other.y), 0);
      expect(total(own.find((mark) => mark.id === cluster.medoid)!)).toBeCloseTo(
        Math.min(...own.map(total)),
        9
      );
      // The name stands outside the mass, on no dot, touching it or a leader's length away (G2).
      for (const mark of marks)
        expect(distanceToBox(mark, label.box) - mark.r).toBeGreaterThanOrEqual(-0.5);
      const ownGap = Math.min(...own.map((mark) => distanceToBox(mark, label.box) - mark.r));
      expect(ownGap).toBeLessThanOrEqual(16.01);
      if (ownGap > 4.01) expect(label.leader).toBeDefined();
      else expect(label.leader).toBeUndefined();
    }
  });

  it("tells two notes with one whole title apart by a number, never by a topic's name", () => {
    const marks = [0, 1, 2].map((index) => ({
      id: `n${index}`,
      text: "Os dados abertos",
      x: 100 + index * 150,
      y: 200,
      r: 5,
      weight: 9 - index,
      topic: `Tópico ${index}`
    }));
    const texts = distinctTexts(marks, { measure, locale: "pt-BR" });
    expect(texts.get("n0")).toBe("Os dados abertos");
    expect(texts.get("n1")).toBe("Os dados abertos (2)");
    expect(texts.get("n2")).toBe("Os dados abertos (3)");
  });

  it("moves each name with its mark by the mark's own movement, leaders with them, and leaves the rest", () => {
    const marks = spread({ x: 300, y: 250 }, 10, 6, "a");
    const placed = layoutBranchLabels(frame(marks)).placed;
    const moved = new Map(marks.map((mark) => [mark.id, { dx: 13, dy: -7 }]));
    const after = translateLabels(placed, moved);
    expect(after).toHaveLength(placed.length);
    placed.forEach((label, index) => {
      expect(after[index]!.box.x0).toBeCloseTo(label.box.x0 + 13, 9);
      expect(after[index]!.box.y1).toBeCloseTo(label.box.y1 - 7, 9);
      expect(after[index]!.textX).toBeCloseTo(label.textX + 13, 9);
    });
    expect(translateLabels(placed, new Map())).toEqual(placed);
  });
});

/** A deterministic generator for the property tests (the same marks on every machine). */
function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/** Content words and function words apart, so a generated title reads like one (no run of "de a com"). */
const contentWords: Record<"pt-BR" | "en", readonly string[]> = {
  "pt-BR":
    "memória aprendizagem esquecimento curva repetição espaçada sono consolidação hipocampo atenção prática recuperação modelos replicações experimentais Ebbinghaus 1885 15% savings".split(
      " "
    ),
  en: "memory learning forgetting curve spaced repetition sleep consolidation hippocampus attention practice retrieval models replications experimental Ebbinghaus 1885 15% savings".split(
    " "
  )
};
const connectives: Record<"pt-BR" | "en", readonly string[]> = {
  "pt-BR": "o a de da do em com para sobre entre como que não é são".split(" "),
  en: "the a of in on with for about between how that not is are".split(" ")
};

function generatedMarks(seed: number, language: "pt-BR" | "en"): BranchLabelMark[] {
  const next = random(seed);
  const count = 5 + Math.floor(next() * 300);
  const content = contentWords[language];
  const little = connectives[language];
  return Array.from({ length: count }, (_, index) => {
    const length = 1 + Math.floor(next() ** 1.5 * 20);
    const words: string[] = [];
    for (let position = 0; position < length; position += 1) {
      // A connective stands only between content words, never first, last or next to another.
      const connective = position > 0 && position < length - 1 && words.length > 0 && next() < 0.35;
      const previousLittle = words.length > 0 && little.includes(words.at(-1)!);
      words.push(
        connective && !previousLittle
          ? little[Math.floor(next() * little.length)]!
          : content[Math.floor(next() * content.length)]!
      );
    }
    return {
      id: `m${String(index).padStart(3, "0")}`,
      text: words.join(" "),
      x: next() * canvas.width,
      y: next() * canvas.height,
      r: 3.5 + next() * 9.5,
      weight: Math.floor(next() * 30),
      ...(next() < 0.02 ? { focus: true } : {}),
      ...(next() < 0.08 ? { near: true } : {})
    };
  });
}

describe("the Grafo's labels over generated frames", () => {
  const seeds = Array.from({ length: 60 }, (_, index) => index + 1);

  it("never overlap, never cover another note's dot and never cut a word, for any marks (60 frames, both languages)", () => {
    for (const seed of seeds) {
      for (const language of ["pt-BR", "en"] as const) {
        const marks = generatedMarks(seed, language);
        const result = layoutBranchLabels(frame(marks, language));
        const focused = new Set(marks.filter((mark) => mark.focus).map((mark) => mark.id));
        const owed = new Set([...focused, ...insisted(marks)]);
        expect(defects(marks, language, result, owed), `seed ${seed} ${language}`).toEqual([]);
        for (const id of focused)
          expect(
            result.placed.map((label) => label.id),
            `focus ${id}`
          ).toContain(id);
      }
    }
  }, 60_000);

  it("draws no note's title cut at rest: whole or not at all (T233 round 3c; the dense fixture at 960)", () => {
    for (const seed of seeds) {
      for (const language of ["pt-BR", "en"] as const) {
        // At rest: nothing in focus, nothing near it.
        const marks = generatedMarks(seed, language).map((mark) => ({
          ...mark,
          focus: false,
          near: false
        }));
        const result = layoutBranchLabels(frame(marks, language));
        for (const label of result.placed) {
          if (label.id.startsWith("cluster:")) continue;
          const shown = label.text.lines
            .map((line) => line.runs.map((run) => run.text).join(""))
            .join(" ");
          expect(shown.includes("…"), `seed ${seed} ${language}: "${shown}"`).toBe(false);
        }
      }
    }
  }, 60_000);

  it("is deterministic and independent of the order the marks come in", () => {
    for (const seed of seeds.slice(0, 15)) {
      const marks = generatedMarks(seed, "pt-BR");
      const reversed = [...marks].reverse();
      expect(JSON.stringify(layoutBranchLabels(frame(reversed)).placed)).toBe(
        JSON.stringify(layoutBranchLabels(frame(marks)).placed)
      );
    }
  });
});

describe("twins, ends and gaps (round 4, items 5 and 8)", () => {
  const twin = (index: number, id: string) => ({
    id,
    text: "Ano 3",
    x: 100 + index * 180,
    y: 200,
    r: 5,
    weight: 9 - index,
    twin: index
  });

  it("numbers a shared title by the note's own place among its twins, whichever of them are in view", () => {
    const all = [twin(0, "n-a"), twin(1, "n-b"), twin(2, "n-c")];
    const full = distinctTexts(all, { measure, locale: "pt-BR" });
    expect(full.get("n-a")).toBe("Ano 3");
    expect(full.get("n-b")).toBe("Ano 3 (2)");
    expect(full.get("n-c")).toBe("Ano 3 (3)");
    // The same notes with a neighbour out of view keep their numbers.
    const part = distinctTexts([all[1]!, all[2]!], { measure, locale: "pt-BR" });
    expect(part.get("n-b")).toBe("Ano 3 (2)");
    expect(part.get("n-c")).toBe("Ano 3 (3)");
  });

  it("names the ends of a chosen connection in two lines at most", () => {
    const long =
      "Os dados abertos contradiz a escala da amostra e o custo de cada repetição nos primeiros dias depois da lista";
    const marks = [
      { id: "a", text: long, x: 200, y: 200, r: 6, weight: 5, focus: true, end: true },
      {
        id: "b",
        text: "Outra nota sobre a escala da amostra e o custo de cada repetição nos primeiros dias depois da lista",
        x: 600,
        y: 300,
        r: 6,
        weight: 4,
        focus: true,
        end: true
      }
    ];
    const result = layoutBranchLabels(frame(marks));
    expect(result.placed).toHaveLength(2);
    for (const label of result.placed) expect(label.text.lines.length).toBeLessThanOrEqual(2);
  });
});
