import { describe, expect, it } from "vitest";

import {
  round3Geometry,
  round3Groups,
  round3Neighbours11,
  round3Neighbours40,
  round3Rings,
  round3TitlesEn
} from "./__fixtures__/round3-dial";
import { danglingWords } from "./__fixtures__/dangling-words";
import { tableMeasure, type MeasureText, type VizFont } from "./font-metrics";
import {
  LabelBoard,
  anchorsAround,
  bindFunctionWords,
  boxesOverlap,
  distanceToBox,
  fitText,
  isFunctionWord,
  labelClearance,
  labelForeignGap,
  labelLineLeft,
  labelOwnership,
  leadersOverHeaders,
  placeRingWord,
  segmentLengthInBox,
  shownWordCount,
  sidesByClearance,
  sidesOutward,
  sweepDialLabels,
  sweepOrder,
  sweepStyles,
  textForms,
  textWords,
  wrapText,
  wrapTextBalanced,
  type Box,
  type Dot,
  type LabelRequest,
  type PlacedLabel,
  type Segment,
  type SweepGroup,
  type SweepLayout
} from "./label-board";

const ui12: VizFont = { family: "ui", size: 12, weight: 400 };
const ui13: VizFont = { family: "ui", size: 13, weight: 400 };
/** About Inter's average advance at 12 px, so widths read like the canvas's (EGOLBL's fake measure). */
const fake: MeasureText = (value) => value.length * 6.4;
const danglingPt = danglingWords["pt-BR"]!;
const wrapOptions = (maxLines?: number) => ({
  measure: tableMeasure,
  font: ui13,
  locale: "pt-BR",
  ...(maxLines === undefined ? {} : { maxLines })
});

describe("the board's counts and refusals stay true (round 6, W6)", () => {
  const request = (id: string, x: number): LabelRequest => ({
    id,
    text: { text: "Hello", font: ui12, lineHeight: 14, maxLines: 1, maxWidth: 80 },
    anchors: [{ x, y: 20, align: "start", vertical: "top" }]
  });
  const board = (work?: import("./label-board").WorkCounter) =>
    new LabelBoard({
      width: 300,
      height: 100,
      measure: fake,
      locale: "en",
      ...(work ? { work } : {})
    });

  it("counts nothing unless a counter is passed in", () => {
    const counter = { boards: 0, marks: 0, places: 0, options: 0, candidates: 0 };
    const counted = board(counter);
    counted.addMark("m", { x: 200, y: 80, r: 4 });
    counted.place(request("a", 10));
    expect(counter).toMatchObject({ boards: 1, marks: 1, places: 1 });
    expect(counter.options).toBeGreaterThan(0);
    const plain = board();
    plain.addMark("m", { x: 200, y: 80, r: 4 });
    plain.place(request("a", 10));
    expect(counter.boards).toBe(1);
  });

  it("does not leave an id among the refused once it is placed, or taken back", () => {
    const b = board();
    b.addLabel("blocker", { x0: 0, y0: 0, x1: 120, y1: 60 });
    expect(b.place(request("a", 10))).toBeNull();
    expect(b.refused).toEqual(["a"]);
    // The same request asked again where there is room is placed, and is no longer refused.
    expect(b.place(request("a", 150))).not.toBeNull();
    expect(b.refused).toEqual([]);
    b.unplace("a");
    expect(b.refused).toEqual([]);
    expect(b.placed).toEqual([]);
  });
});

describe("words, wrapping and cuts", () => {
  it("splits at spaces, binds a no-break space and keeps a number with its percent sign", () => {
    expect(textWords("  Savings  cresce 15 % em 7 dias ")).toEqual([
      "Savings",
      "cresce",
      "15 %",
      "em",
      "7 dias"
    ]);
  });

  it("wraps at words, never inside one, and keeps every word of the text", () => {
    const title = "A economia na reaprendizagem cai rápido nas primeiras horas";
    const wrapped = wrapText(title, 150, wrapOptions());
    expect(wrapped.cut).toBe(false);
    expect(wrapped.lines.join(" ")).toBe(title);
    for (const line of wrapped.lines) expect(tableMeasure(line, ui13)).toBeLessThanOrEqual(150);
  });

  it("cuts on the last line at a word with an ellipsis, never after a function word", () => {
    const wrapped = wrapText(
      "Savings cresce com o número de repetições iniciais",
      150,
      wrapOptions(1)
    );
    expect(wrapped.cut).toBe(true);
    expect(wrapped.lines).toHaveLength(1);
    const line = wrapped.lines[0]!;
    expect(line.endsWith("…")).toBe(true);
    const lastWord = line.slice(0, -1).split(" ").at(-1)!;
    expect(isFunctionWord(lastWord, "pt-BR")).toBe(false);
    expect(tableMeasure(line, ui13)).toBeLessThanOrEqual(150);
  });

  it("knows the function words of each interface language", () => {
    for (const [word, locale] of [
      ["com", "pt-BR"],
      ["the", "en"],
      ["del", "es"],
      ["avec", "fr"],
      ["della", "it"]
    ] as const)
      expect(isFunctionWord(word, locale), `${word} in ${locale}`).toBe(true);
    expect(isFunctionWord("savings", "pt-BR")).toBe(false);
  });

  it("balances lines so no last line is one word where another split fits", () => {
    const title = "Sílabas sem sentido controlam o conhecimento prévio do sujeito";
    const greedy = wrapText(title, 190, wrapOptions(3));
    const balanced = wrapTextBalanced(title, 190, wrapOptions(3));
    expect(balanced.lines).toHaveLength(greedy.lines.length);
    expect(balanced.lines.join(" ")).toBe(title);
    const widths = balanced.lines.map((line) => tableMeasure(line, ui13));
    const greedyWidths = greedy.lines.map((line) => tableMeasure(line, ui13));
    expect(Math.max(...widths) - Math.min(...widths)).toBeLessThanOrEqual(
      Math.max(...greedyWidths) - Math.min(...greedyWidths)
    );
  });

  it("never cuts a number and never separates a tail from the end of its name", () => {
    const spec = {
      text: "Métodos bayesianos para dados de replicação",
      font: ui13,
      tail: [{ text: " · 104", font: ui12, role: "count" as const }],
      lineHeight: 18,
      maxLines: 2,
      maxWidth: 140
    };
    for (const form of textForms(spec, 140, tableMeasure, "pt-BR")) {
      const last = form.lines.at(-1)!;
      expect(last.runs.at(-1)!.text).toBe(" · 104");
      expect(form.boxWidth).toBeLessThanOrEqual(140);
    }
    // The count's own run is never cut, so a box too narrow for it holds no form at all.
    expect(textForms({ ...spec, text: "Medida" }, 50, tableMeasure, "pt-BR")).toEqual([]);
  });

  it("offers no one-word stub and no form whose word is wider than the room (EGOLBL)", () => {
    const title = "Bactérias láticas toleram meio ácido durante semanas inteiras";
    const spec = {
      text: title,
      font: ui12,
      lineHeight: 14,
      maxLines: 2,
      maxWidth: 112 * 1.03,
      balanced: false
    };
    const forms = textForms(spec, 112 * 1.03, fake, "en");
    expect(forms.length).toBeGreaterThan(0);
    for (const form of forms) {
      expect(
        shownWordCount(form.lines.map((line) => line.runs.map((run) => run.text).join("")))
      ).toBeGreaterThanOrEqual(2);
      for (const line of form.lines) expect(line.width).toBeLessThanOrEqual(112 + 1e-6);
    }
    // A one-line form that keeps two words and half the title follows the two-line one.
    const kimchi = textForms(
      { ...spec, text: "Kimchi ripening time", minCutShare: 0.5 },
      112 * 1.03,
      fake,
      "en"
    ).map((form) => form.lines.map((line) => line.runs.map((run) => run.text).join("")));
    expect(kimchi).toEqual([["Kimchi ripening", "time"], ["Kimchi ripening…"]]);
    expect(textForms({ ...spec, text: "Antidisestablishmentarianisms" }, 60, fake, "en")).toEqual(
      []
    );
    expect(textForms({ ...spec, text: "   " }, 112, fake, "en")).toEqual([]);
  });

  it("refuses to cut a name that must stay whole", () => {
    const spec = {
      text: "Modelos da curva do esquecimento",
      font: ui13,
      lineHeight: 18,
      maxLines: 1,
      maxWidth: 120,
      noCut: true
    };
    expect(fitText(spec, 120, tableMeasure, "pt-BR")).toBeNull();
    expect(fitText({ ...spec, maxLines: 2 }, 160, tableMeasure, "pt-BR")?.cut).toBe(false);
  });
});

describe("the board refuses what it does not own", () => {
  const label = (
    id: string,
    x: number,
    y: number,
    extra: Partial<LabelRequest> = {}
  ): LabelRequest => ({
    id,
    text: { text: "Fermentação lática", font: ui12, lineHeight: 16, maxLines: 1, maxWidth: 200 },
    anchors: [{ x, y, align: "start", vertical: "top" }],
    ...extra
  });

  it("never lets two labels overlap", () => {
    const board = new LabelBoard({
      width: 400,
      height: 200,
      measure: tableMeasure,
      locale: "pt-BR"
    });
    expect(board.place(label("a", 10, 10))).not.toBeNull();
    expect(board.place(label("b", 20, 14))).toBeNull();
    expect(board.refused).toEqual(["b"]);
    expect(board.audit()).toEqual([]);
  });

  it("keeps off foreign marks, lines and zones, and may touch its own", () => {
    const board = new LabelBoard({
      width: 400,
      height: 200,
      measure: tableMeasure,
      locale: "pt-BR"
    });
    board.addMark("dot", { x: 40, y: 18, r: 4 }, "other");
    expect(board.place(label("a", 10, 10))).toBeNull();
    board.addMark("own", { x: 240, y: 18, r: 4 }, "b");
    expect(board.place(label("b", 210, 10))).not.toBeNull();
    board.addLine("edge", { x1: 0, y1: 60, x2: 400, y2: 60 }, "edge");
    expect(board.place(label("c", 10, 52))).toBeNull();
    board.addZone("controls", { x0: 0, y0: 100, x1: 400, y1: 140 });
    expect(board.place(label("d", 10, 110))).toBeNull();
    expect(board.place(label("e", 10, 150))).not.toBeNull();
    expect(board.audit()).toEqual([]);
  });

  it("stays inside its frame and its container", () => {
    const board = new LabelBoard({
      width: 200,
      height: 100,
      measure: tableMeasure,
      locale: "pt-BR",
      margin: 4
    });
    expect(board.place(label("a", 150, 10))).toBeNull();
    expect(
      board.place(label("b", 10, 10, { within: { x0: 0, y0: 0, x1: 60, y1: 100 } }))
    ).toBeNull();
    expect(board.place(label("c", 10, 10))).not.toBeNull();
  });

  it("places by priority, then id, whatever the input order", () => {
    const requests = [
      label("z", 10, 10, { priority: 0 }),
      label("a", 12, 12, { priority: 1 }),
      label("m", 14, 14, { priority: 1 })
    ];
    const first = new LabelBoard({
      width: 400,
      height: 200,
      measure: tableMeasure,
      locale: "pt-BR"
    }).placeAll(requests);
    const again = new LabelBoard({
      width: 400,
      height: 200,
      measure: tableMeasure,
      locale: "pt-BR"
    }).placeAll([...requests].reverse());
    expect([...first.keys()]).toEqual(["z"]);
    expect(JSON.stringify([...again.entries()])).toBe(JSON.stringify([...first.entries()]));
  });

  it("places the whole text at every anchor before it offers a cut one", () => {
    const board = new LabelBoard({
      width: 400,
      height: 200,
      measure: tableMeasure,
      locale: "pt-BR"
    });
    const placed = board.place({
      id: "t",
      text: {
        text: "Replicação de Murre e Dros confirma a curva de 1885",
        font: ui13,
        lineHeight: 19.5,
        maxLines: 1,
        maxWidth: 400
      },
      anchors: [
        { x: 10, y: 10, align: "start", vertical: "top", maxWidth: 120 },
        { x: 10, y: 60, align: "start", vertical: "top", maxWidth: 380 }
      ]
    });
    expect(placed?.anchor).toBe(1);
    expect(placed?.text.cut).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------
// EGOLBL's placement cases, ported (worktree-wf_b0200ab0-052-4, ego-label-placement.test.ts)

const titles = [
  "Fermentação lática em vegetais",
  "O ácido lático inibe patógenos",
  "Temperatura controla a acidez",
  "Sal seleciona bactérias láticas",
  "Kefir de água",
  "Chucrute caseiro passo a passo",
  "Bactérias láticas toleram meio ácido",
  "Kimchi e o tempo de maturação",
  "Oxigênio e fungos na superfície",
  "Salmoura a dois por cento",
  "Vegetais crocantes depois de semanas",
  "pH abaixo de 4,6 é seguro",
  "Fermentação espontânea"
];

interface StarNode extends Dot {
  id: string;
  depth: 0 | 1;
  degree: number;
  rank: number;
  title: string;
  angle: number;
}

/** A focus at the canvas centre and `count` related notes on a ring, as the panel's fit draws them. */
function star(count: number, width: number, height: number, ring: number): StarNode[] {
  const cx = width / 2;
  const cy = height / 2;
  const centre: StarNode = {
    id: "n00",
    x: cx,
    y: cy,
    r: 12,
    depth: 0,
    degree: count,
    rank: 0,
    title: titles[0]!,
    angle: 0
  };
  const nodes = Array.from({ length: count }, (_, index): StarNode => {
    const angle = (index / count) * Math.PI * 2;
    return {
      id: `n${String(index + 1).padStart(2, "0")}`,
      x: cx + Math.cos(angle) * ring,
      y: cy + Math.sin(angle) * ring,
      r: 6,
      depth: 1,
      degree: 1 + (index % 3 === 0 ? 1 : 0),
      rank: index + 1,
      title: titles[(index % (titles.length - 1)) + 1]!,
      angle
    };
  });
  return [centre, ...nodes];
}

function spokes(nodes: readonly StarNode[]): (Segment & { hidden?: number })[] {
  const [centre, ...ring] = nodes;
  return ring.map((node) => ({ x1: centre!.x, y1: centre!.y, x2: node.x, y2: node.y }));
}

interface StarOptions {
  width: number;
  height: number;
  obstacles?: readonly Box[];
  promoted?: string;
  previous?: ReadonlyMap<string, PlacedLabel>;
  centreText?: string;
  segments?: readonly (Segment & { hidden?: number })[];
}

/** Places a star's labels the way the ego graph asked for: the centre, a promoted note, then ring, degree, rank. */
function placeStar(nodes: readonly StarNode[], options: StarOptions) {
  const board = new LabelBoard({
    width: options.width,
    height: options.height,
    measure: fake,
    locale: "en",
    margin: 4
  });
  nodes.forEach((node) => board.addMark(`dot:${node.id}`, node, node.id));
  (options.segments ?? spokes(nodes)).forEach((segment, index) =>
    board.addLine(`edge:${index}`, segment, "edges", segment.hidden ?? 0)
  );
  (options.obstacles ?? []).forEach((box, index) => board.addZone(`controls:${index}`, box));
  const centre = nodes[0]!;
  const requests = nodes.map((node): LabelRequest => {
    const sides =
      node.depth === 0
        ? sidesByClearance(
            nodes.slice(1).map((other) => Math.atan2(other.y - node.y, other.x - node.x))
          )
        : sidesOutward(Math.atan2(node.y - centre.y, node.x - centre.x));
    const before = options.previous?.get(node.id);
    return {
      id: node.id,
      priority:
        node.depth === 0
          ? 0
          : node.id === options.promoted
            ? 1
            : before
              ? 2
              : 3 + node.degree * -0.01 + node.rank * 0.0001,
      text: {
        text: node.depth === 0 ? (options.centreText ?? node.title) : node.title,
        font: ui12,
        lineHeight: 14,
        maxLines: 2,
        maxWidth: (node.depth === 0 ? 148 : 112) * 1.03,
        balanced: false,
        minCutShare: 0.5
      },
      anchors: anchorsAround(node, { sides, gap: labelClearance }),
      ...(node.depth === 0 ? { required: true } : { target: node }),
      ...(node.id === options.promoted ? { insist: true } : {}),
      ...(before
        ? { previous: { anchor: before.anchorName ?? before.anchor, form: before.form } }
        : {})
    };
  });
  return { board, placed: board.placeAll(requests) };
}

function expectNoOverlap(placed: Iterable<PlacedLabel>) {
  const all = [...placed];
  for (let i = 0; i < all.length; i += 1)
    for (let j = i + 1; j < all.length; j += 1)
      expect(boxesOverlap(all[i]!.box, all[j]!.box), `${all[i]!.id} × ${all[j]!.id}`).toBe(false);
}

function expectInside(placed: Iterable<PlacedLabel>, width: number, height: number) {
  for (const label of placed) {
    expect(label.box.x0).toBeGreaterThanOrEqual(0);
    expect(label.box.y0).toBeGreaterThanOrEqual(0);
    expect(label.box.x1).toBeLessThanOrEqual(width);
    expect(label.box.y1).toBeLessThanOrEqual(height);
  }
}

const narrow = { width: 270, height: 352, ring: 85 };
const controls: Box = { x0: 270 - 44, y0: 0, x1: 270, y1: 116 };

describe("EGOLBL's cases: the ego labels in the 270 px context panel", () => {
  for (const count of [8, 10, 12])
    it(`names the centre, never overlaps and stays inside with a star of ${count}`, () => {
      const nodes = star(count, narrow.width, narrow.height, narrow.ring);
      const { placed, board } = placeStar(nodes, {
        width: narrow.width,
        height: narrow.height,
        obstacles: [controls]
      });
      expect(placed.has("n00")).toBe(true);
      expectNoOverlap(placed.values());
      expectInside(placed.values(), narrow.width, narrow.height);
      expect(placed.size).toBeGreaterThan(1);
      expect(placed.size).toBeLessThan(count + 1);
      for (const label of placed.values())
        expect(boxesOverlap(label.box, controls), label.id).toBe(false);
      // No related note's label covers another note's dot.
      for (const label of placed.values())
        if (label.id !== "n00")
          for (const other of nodes)
            if (other.id !== label.id)
              expect(
                distanceToBox(other, label.box),
                `${label.id} over ${other.id}`
              ).toBeGreaterThanOrEqual(other.r);
      // The required centre may sit over a line or a dot (EGOLBL); every other label overlaps nothing.
      expect(board.audit().filter((defect) => !/\bn00\b/u.test(defect))).toEqual([]);
    });

  it("is deterministic: the same input, in any order, gives the same labels", () => {
    const nodes = star(12, narrow.width, narrow.height, narrow.ring);
    const first = placeStar(nodes, {
      width: narrow.width,
      height: narrow.height,
      obstacles: [controls]
    }).placed;
    const again = placeStar([nodes[0]!, ...nodes.slice(1).reverse()], {
      width: narrow.width,
      height: narrow.height,
      obstacles: [controls]
    }).placed;
    const sorted = (map: ReadonlyMap<string, PlacedLabel>) =>
      JSON.stringify([...map.entries()].sort(([a], [b]) => (a < b ? -1 : 1)));
    expect(sorted(again)).toBe(sorted(first));
  });

  it("names more related notes in a wider panel", () => {
    const small = placeStar(star(12, narrow.width, narrow.height, narrow.ring), {
      width: narrow.width,
      height: narrow.height
    }).placed;
    const wide = placeStar(star(12, 640, 420, 150), { width: 640, height: 420 }).placed;
    expectNoOverlap(wide.values());
    expectInside(wide.values(), 640, 420);
    expect(wide.size).toBeGreaterThan(small.size);
  });

  it("names a hovered or focused note whose label was hidden, over its neighbours", () => {
    const nodes = star(12, narrow.width, narrow.height, narrow.ring);
    const options = { width: narrow.width, height: narrow.height, obstacles: [controls] };
    const resting = placeStar(nodes, options).placed;
    const hidden = nodes.find((node) => !resting.has(node.id))!;
    expect(hidden).toBeDefined();
    const hovered = placeStar(nodes, { ...options, promoted: hidden.id }).placed;
    expect(hovered.has(hidden.id)).toBe(true);
    expect(hovered.has("n00")).toBe(true);
    expectNoOverlap(hovered.values());
  });

  it("puts a label on the side away from its own lines, under the dot on a tie", () => {
    expect(sidesByClearance([-Math.PI / 2])[0]).toBe("below");
    expect(sidesByClearance([Math.PI / 2])[0]).toBe("above");
    expect(sidesByClearance([Math.PI / 2, Math.PI])[0]).toBe("above");
    expect(sidesByClearance([])[0]).toBe("below");
  });

  it("puts a related note's label on the side away from the centre first", () => {
    expect(sidesOutward(0)[0]).toBe("right");
    expect(sidesOutward(Math.PI)[0]).toBe("left");
    expect(sidesOutward(-Math.PI / 2)[0]).toBe("above");
    expect(sidesOutward(Math.PI / 2)[0]).toBe("below");
    const placed = placeStar(star(8, 640, 420, 150), { width: 640, height: 420 }).placed;
    expect(placed.get("n01")?.anchorName).toBe("right");
    expect(placed.get("n05")?.anchorName).toBe("left");
  });

  it("never lets a related note's label cross a relation: a star of 12 at 270 px", () => {
    const nodes = star(12, narrow.width, narrow.height, narrow.ring);
    const placed = placeStar(nodes, {
      width: narrow.width,
      height: narrow.height,
      obstacles: [controls]
    }).placed;
    for (const label of placed.values()) {
      if (label.id === "n00") continue;
      for (const segment of spokes(nodes))
        expect(segmentLengthInBox(segment, label.box, 0), label.id).toBe(0);
      expect(distanceToBox(nodes[0]!, label.box)).toBeGreaterThan(nodes[0]!.r);
    }
  });

  it("names a related note only where its own dot is plainly the nearest", () => {
    for (const [count, width, height, ring] of [
      [12, narrow.width, narrow.height, narrow.ring],
      [8, narrow.width, narrow.height, 80],
      [12, 640, 420, 150]
    ] as const) {
      const nodes = star(count, width, height, ring);
      const placed = placeStar(nodes, { width, height }).placed;
      expect(placed.size).toBeGreaterThan(1);
      for (const label of placed.values()) {
        if (label.id === "n00") continue;
        const own = nodes.find((node) => node.id === label.id)!;
        const meet = {
          x: Math.max(label.box.x0, Math.min(label.box.x1, own.x)),
          y: Math.max(label.box.y0, Math.min(label.box.y1, own.y))
        };
        const ownGap = Math.hypot(meet.x - own.x, meet.y - own.y) - own.r;
        for (const other of nodes)
          if (other !== own) {
            expect(
              distanceToBox(other, label.box) - other.r,
              `${label.id} close to ${other.id}`
            ).toBeGreaterThanOrEqual(labelForeignGap);
            expect(Math.hypot(meet.x - other.x, meet.y - other.y) - other.r).toBeGreaterThanOrEqual(
              ownGap * labelOwnership - 1e-6
            );
          }
      }
    }
  });

  it("keeps the same notes named on the same sides when the dots move by a few pixels (hysteresis)", () => {
    const nodes = star(12, narrow.width, narrow.height, narrow.ring);
    const options = { width: narrow.width, height: narrow.height, obstacles: [controls] };
    const first = placeStar(nodes, options).placed;
    const sides = (placed: ReadonlyMap<string, PlacedLabel>) =>
      [...placed.values()].map((each) => `${each.id}:${each.anchorName}:${each.form}`).sort();
    let previous = first;
    for (let step = 1; step <= 6; step += 1) {
      const moved = nodes.map((node, index) => ({
        ...node,
        x: node.x + (((index * 7 + step * 3) % 5) - 2) * 0.75 + (step % 2 ? 1 : -1),
        y: node.y + (((index * 3 + step * 5) % 5) - 2) * 0.75
      }));
      const next = placeStar(moved, { ...options, previous }).placed;
      expect(sides(next)).toEqual(sides(first));
      previous = next;
    }
  });

  it("names the centre of a graph with no related note, below it", () => {
    const [centre] = star(0, narrow.width, narrow.height, narrow.ring);
    const { placed } = placeStar([centre!], { width: narrow.width, height: narrow.height });
    expect([...placed.keys()]).toEqual(["n00"]);
    expect(placed.get("n00")?.anchorName).toBe("below");
  });

  it("never lets the required centre label hide a relation's whole line", () => {
    const [centre] = star(1, narrow.width, narrow.height, narrow.ring);
    const at = (id: string, degrees: number, reach: number): StarNode => ({
      ...centre!,
      id,
      x: centre!.x + Math.cos((degrees * Math.PI) / 180) * reach,
      y: centre!.y + Math.sin((degrees * Math.PI) / 180) * reach,
      r: 6,
      depth: 1
    });
    const related = [
      at("n01", -80, 120),
      at("n02", -90, 120),
      at("n03", -100, 120),
      at("n04", 95, 58)
    ];
    const segments = related.map((dot) => ({
      x1: centre!.x,
      y1: centre!.y,
      x2: dot.x,
      y2: dot.y,
      hidden: centre!.r + dot.r + 8.8
    }));
    const { placed } = placeStar([centre!, ...related.map((node) => ({ ...node, title: "" }))], {
      width: narrow.width,
      height: narrow.height,
      segments,
      centreText: "Lactic acid inhibits pathogens by lowering the pH"
    });
    const label = placed.get("n00")!;
    for (const segment of segments) {
      const length = Math.hypot(segment.x2 - segment.x1, segment.y2 - segment.y1);
      const under = segmentLengthInBox(segment, label.box);
      if (under > 0) expect(length - segment.hidden - under).toBeGreaterThanOrEqual(labelLineLeft);
    }
  });
});

// ---------------------------------------------------------------------------------------------
// The dial's sweep on the record's round-3 fixtures

function sweep(list: typeof round3Neighbours11, translate = false): SweepLayout {
  const dense = list.length > 12;
  const groups: SweepGroup[] = round3Groups(list).map((group) => ({
    ...group,
    items: group.items.map((item) =>
      translate ? { ...item, title: round3TitlesEn[item.title] ?? item.title } : item
    )
  }));
  return sweepDialLabels({
    groups,
    geometry: round3Geometry(dense),
    style: sweepStyles[dense ? "dense" : "full"],
    measure: tableMeasure,
    locale: translate ? "en" : "pt-BR"
  });
}

/** Every box and line of a sweep on one board; its audit is the zero-overlap bar (A2). */
function auditSweep(layout: SweepLayout): string[] {
  const board = new LabelBoard({
    width: 1440,
    height: 900,
    measure: tableMeasure,
    locale: "pt-BR"
  });
  for (const header of layout.headers)
    board.addLabel(`head:${header.groupId}:${header.side}`, header.box);
  for (const label of layout.labels) board.addLabel(`label:${label.id}`, label.box, label.id);
  for (const mark of layout.marks)
    board.addMark(`mark:${mark.id}`, { x: mark.x, y: mark.y, r: mark.outer }, mark.id);
  for (const leader of layout.leaders) board.addLine(`leader:${leader.id}`, leader, leader.id);
  return board.audit();
}

describe("the dial's curve-hugging sweep on the record's round-3 fixtures", () => {
  it("draws the 11-neighbour frame as the record does: all named in full, leaders under 140 px", () => {
    const layout = sweep(round3Neighbours11);
    expect(layout.defects).toEqual([]);
    expect(layout.labels).toHaveLength(11);
    expect(layout.stats.cut).toBe(0);
    expect(layout.stats.minWidth).toBeGreaterThanOrEqual(186);
    expect(layout.stats.maxWidth).toBeLessThanOrEqual(224);
    expect(layout.stats.leaderMax).toBeLessThanOrEqual(140);
    expect(layout.stats.oneWordLast).toBe(0);
    // The record's numbers (round3-notes / round4-notes: leaders max 128.6, median 60.0; marks 43 px apart).
    expect(layout.stats.leaderMax).toBeCloseTo(128.6, 0);
    expect(layout.stats.leaderMedian).toBeCloseTo(60.0, 0);
    expect(layout.stats.minMarkDistance).toBeGreaterThan(40);
    expect(auditSweep(layout)).toEqual([]);
  });

  it("draws the 40-neighbour frame: all named, the shortest cut keeps 4 words, labels 3 px apart", () => {
    const layout = sweep(round3Neighbours40);
    expect(layout.defects).toEqual([]);
    expect(layout.labels).toHaveLength(40);
    expect(layout.stats.cutWordsMin).toBeGreaterThanOrEqual(4);
    expect(layout.stats.minWidth).toBeGreaterThanOrEqual(206);
    expect(layout.stats.leaderMax).toBeLessThanOrEqual(140);
    // The dense gap is 3 px (the record's 1 px made a column read as one paragraph): 4 more cut
    // titles and 4 fewer two-line ones than the record's frame 2.
    expect(sweepStyles.dense.gapItem).toBe(3);
    expect(layout.stats.cut).toBe(23);
    expect(layout.stats.twoLine).toBe(13);
    expect(layout.stats.maxShiftAlongRing).toBeLessThanOrEqual(13.3);
    expect(auditSweep(layout)).toEqual([]);
    for (const label of layout.labels)
      for (const line of label.lines) {
        if (!line.endsWith("…")) continue;
        const last = line.slice(0, -1).split(" ").at(-1)!.toLowerCase();
        expect(danglingPt.has(last), line).toBe(false);
      }
  });

  it("reproduces the record's frame 2 numbers with the record's 1 px gap", () => {
    const layout = sweepDialLabels({
      groups: round3Groups(round3Neighbours40),
      geometry: round3Geometry(true),
      style: { ...sweepStyles.dense, gapItem: 1 },
      measure: tableMeasure,
      locale: "pt-BR"
    });
    expect(layout.defects).toEqual([]);
    expect(layout.stats.cut).toBe(19);
    expect(layout.stats.twoLine).toBe(17);
    expect(layout.stats.maxShiftAlongRing).toBeCloseTo(13.3, 0);
    expect(layout.stats.leaderMax).toBeCloseTo(132.8, 0);
  });

  it("reports the smallest gap between adjacent leaders, and can push leaders apart (Annex E P6)", () => {
    const loose = sweep(round3Neighbours11);
    expect(loose.stats.leaderGapMin).toBeGreaterThan(40);
    const dense = sweep(round3Neighbours40);
    expect(dense.stats.leaderGapMin).toBeGreaterThan(0);
    expect(dense.stats.leaderGapMin).toBeLessThan(12);
    const spread = sweepDialLabels({
      groups: round3Groups(round3Neighbours40),
      geometry: round3Geometry(true),
      style: { ...sweepStyles.dense, leaderGap: 6 },
      measure: tableMeasure,
      locale: "pt-BR"
    });
    expect(spread.stats.leaderGapMin).toBeGreaterThanOrEqual(6 - 1e-6);
    for (const mark of spread.marks)
      expect(Math.hypot(mark.x - 544, mark.y - 540)).toBeCloseTo(mark.ring, 9);
    // A gap the geometry cannot give is reported, never hidden.
    const tight = sweepDialLabels({
      groups: round3Groups(round3Neighbours40),
      geometry: round3Geometry(true),
      style: { ...sweepStyles.dense, leaderGap: 12 },
      measure: tableMeasure,
      locale: "pt-BR"
    });
    expect(tight.defects.length).toBeGreaterThan(0);
  });

  it("keeps every mark exactly on its ring", () => {
    for (const list of [round3Neighbours11, round3Neighbours40]) {
      const dense = list.length > 12;
      const rings = Object.values(dense ? round3Rings.dense : round3Rings.full) as number[];
      for (const mark of sweep(list).marks) {
        expect(rings).toContain(mark.ring);
        expect(Math.hypot(mark.x - 544, mark.y - 540)).toBeCloseTo(mark.ring, 9);
      }
    }
  });

  it("places the English titles with no overlap and no defect", () => {
    for (const list of [round3Neighbours11, round3Neighbours40]) {
      const layout = sweep(list, true);
      expect(layout.defects).toEqual([]);
      expect(auditSweep(layout)).toEqual([]);
      expect(layout.labels).toHaveLength(list.length);
    }
  });

  it("is deterministic: two layouts of the same input are identical", () => {
    for (const list of [round3Neighbours11, round3Neighbours40])
      expect(JSON.stringify(sweep(list))).toBe(JSON.stringify(sweep(list)));
  });
});

// ---------------------------------------------------------------------------------------------
// Density: many labels on one board

/** A fixed pseudo-random scatter (a linear congruential generator, so no Math.random). */
function scatter(count: number, width: number, height: number): Dot[] {
  let seed = 20261114;
  const next = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  return Array.from({ length: count }, () => ({
    x: 20 + next() * (width - 40),
    y: 20 + next() * (height - 40),
    r: 4
  }));
}

describe("density: zero overlaps at 10, 100 and 400 dots", () => {
  for (const count of [10, 100, 400])
    it(`names what fits and overlaps nothing at ${count}`, () => {
      const dots = scatter(count, 1100, 700);
      const run = (order: readonly Dot[]) => {
        const board = new LabelBoard({
          width: 1100,
          height: 700,
          measure: tableMeasure,
          locale: "pt-BR",
          margin: 4
        });
        dots.forEach((dot, index) => board.addMark(`dot:${index}`, dot, `n${index}`));
        const requests = order.map((dot): LabelRequest => {
          const index = dots.indexOf(dot);
          return {
            id: `n${index}`,
            priority: index % 7,
            text: {
              text: titles[index % titles.length]!,
              font: ui12,
              lineHeight: 16,
              maxLines: 2,
              maxWidth: 140
            },
            anchors: anchorsAround(dot, { sides: ["right", "left", "below", "above"] }),
            target: dot
          };
        });
        return { board, placed: board.placeAll(requests) };
      };
      const { board, placed } = run(dots);
      expect(board.audit()).toEqual([]);
      expect(placed.size).toBeGreaterThan(0);
      expect(placed.size + board.refused.length).toBe(count);
      const reversed = run([...dots].reverse()).placed;
      expect(JSON.stringify([...reversed.entries()].sort())).toBe(
        JSON.stringify([...placed.entries()].sort())
      );
    });
});

describe("round 5 of the review: the sweep's order, ring words, defects, long numbers", () => {
  const layoutOf = (dense: boolean) =>
    sweepDialLabels({
      groups: round3Groups(dense ? round3Neighbours40 : round3Neighbours11),
      geometry: round3Geometry(dense),
      style: { ...sweepStyles[dense ? "dense" : "full"], headerAnchor: "column" },
      measure: tableMeasure,
      locale: "pt-BR"
    });

  it("orders the marks clockwise from 12 o'clock (B4)", () => {
    for (const dense of [false, true]) {
      const layout = layoutOf(dense);
      const order = sweepOrder(layout);
      expect([...order].sort()).toEqual(layout.marks.map((mark) => mark.id).sort());
      const turn = (id: string) => {
        const mark = layout.marks.find((each) => each.id === id)!;
        // Clockwise from 12 o'clock with y down: atan2(x, -y) from the centre, in [0, 2π).
        const angle = Math.atan2(mark.x - 544, 540 - mark.y);
        return angle < 0 ? angle + 2 * Math.PI : angle;
      };
      const turns = order.map(turn);
      for (let i = 1; i < turns.length; i += 1)
        expect(turns[i]!).toBeGreaterThanOrEqual(turns[i - 1]!);
    }
  });

  it("fires 'leader over a header' when a leader runs through a header's box (B7)", () => {
    const header = { groupId: "sup", box: { x0: 100, y0: 100, x1: 200, y1: 116 } };
    const across = { id: "sup-01", x1: 90, y1: 108, x2: 210, y2: 108, length: 120 };
    const beside = { id: "sup-02", x1: 90, y1: 130, x2: 210, y2: 130, length: 120 };
    expect(leadersOverHeaders([across, beside], [header])).toEqual([
      "leader over a header: sup-01 / sup"
    ]);
    for (const dense of [false, true])
      expect(leadersOverHeaders(layoutOf(dense).leaders, layoutOf(dense).headers)).toEqual([]);
  });

  it("slides a ring word clear of a mark, and reports a defect when nothing is clear (B1)", () => {
    const font: VizFont = { family: "ui", size: 11, weight: 400 };
    const empty = { marks: [], leaders: [], labels: [], headers: [] };
    const centred = placeRingWord("média", { cx: 500, cy: 500, r: 144 }, empty, tableMeasure, {
      font
    });
    expect(centred.x).toBe(500);
    expect(centred.defect).toBeNull();
    const mark = (id: string, x: number) => ({
      id,
      angle: 0,
      rayAngle: 0,
      ring: 144,
      x,
      y: 356,
      outer: 4
    });
    const pushed = placeRingWord(
      "média",
      { cx: 500, cy: 500, r: 144 },
      { ...empty, marks: [mark("a", 500)] },
      tableMeasure,
      { font, markClearance: 12 }
    );
    expect(pushed.defect).toBeNull();
    expect(distanceToBox({ x: 500, y: 356 }, pushed.ink) - 4).toBeGreaterThanOrEqual(12);
    // Marks every 8 px along the ring's top: nowhere is clear.
    const crowded = Array.from({ length: 30 }, (_, i) => mark(`m${i}`, 380 + i * 8));
    const stuck = placeRingWord(
      "média",
      { cx: 500, cy: 500, r: 144 },
      { ...empty, marks: crowded },
      tableMeasure,
      { font }
    );
    expect(stuck.defect).toMatch(/no clear spot/u);
  });

  it("gives a required label whose first word is a number wider than the room a broken form (B7)", () => {
    const spec = {
      text: "1234567890123456789012345 notas",
      font: { family: "ui", size: 12, weight: 400 } as VizFont,
      lineHeight: 16,
      maxLines: 1,
      maxWidth: 60,
      breakLongWords: true
    };
    const forms = textForms(spec, 60, tableMeasure, "pt-BR");
    expect(forms).toHaveLength(1);
    expect(forms[0]!.broken).toBe(true);
    expect(forms[0]!.lines[0]!.runs[0]!.text).toMatch(/^\d+…$/u);
    // Words before a number still stop the line before it.
    const later = textForms(
      { ...spec, text: "notas 1234567890123456789012345", maxWidth: 80 },
      80,
      tableMeasure,
      "pt-BR"
    );
    expect(later[0]?.lines[0]?.runs[0]?.text).toBe("notas…");
  });
});

describe("bindFunctionWords (T200 review round 4, item 8)", () => {
  it("joins each function word to the word after it with a no-break space", () => {
    expect(bindFunctionWords("Sílabas sem sentido controlam o conhecimento", "pt-BR")).toBe(
      "Sílabas sem sentido controlam o conhecimento"
    );
    expect(bindFunctionWords("Spacing beats massing in the lab", "en")).toBe(
      "Spacing beats massing in the lab"
    );
  });

  it("never binds the last word to nothing", () => {
    expect(bindFunctionWords("a ideia de", "pt-BR").endsWith("de")).toBe(true);
    expect(bindFunctionWords("a ideia de", "pt-BR")).not.toMatch(/\s$/u);
  });
});
