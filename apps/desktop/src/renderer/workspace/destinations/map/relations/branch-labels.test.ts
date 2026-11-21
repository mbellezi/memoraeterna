import { describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import {
  boxesOverlap,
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
  layoutBranchLabels,
  layoutTopicLabels,
  rankMarks,
  rememberPlaces,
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
    // Whole words of the title (a note told apart from another by its topic adds the topic's name).
    if (!lines.join(" ").includes(" · "))
      for (const word of words)
        if (!source.includes(bare(word)))
          found.push(
            `${label.id}: "${lines.join(" / ")}" holds "${word}", not a word of "${title}"`
          );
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
      expect(result.placed.length).toBeGreaterThan(0);
      if (variant === "density-10") expect(result.placed.length).toBeGreaterThanOrEqual(6);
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
  const topicFrames = [
    { width: 892, height: 465 },
    { width: 540, height: 355 },
    { width: 892, height: 500 }
  ];

  it("names every disc, no two names overlapping, a big disc carrying its own name in its middle when nothing beside it is free", () => {
    for (let seed = 3; seed < 43; seed += 1) {
      const next = random(seed);
      const count = 2 + Math.floor(next() * 9);
      const topics = Array.from({ length: count }, (_, index) => ({
        id: `t${String(index).padStart(2, "0")}`,
        notes: 3 + Math.floor(next() * 100)
      }));
      const links = topics.flatMap((a, i) =>
        topics.slice(i + 1).map((b) => ({ a: a.id, b: b.id, weight: 1 + Math.floor(next() * 40) }))
      );
      for (const size of topicFrames) {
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
        const where = `seed ${seed} ${size.width}x${size.height}`;
        expect(result.placed.map((label) => label.id).sort(), where).toEqual(
          discs.map((disc) => disc.id).sort()
        );
        for (let i = 0; i < result.placed.length; i += 1)
          for (let j = i + 1; j < result.placed.length; j += 1)
            expect(
              boxesOverlap(result.placed[i]!.box, result.placed[j]!.box, 0),
              `${where}: ${result.placed[i]!.id} and ${result.placed[j]!.id}`
            ).toBe(false);
      }
    }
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
