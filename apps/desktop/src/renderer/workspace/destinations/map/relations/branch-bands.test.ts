import { describe, expect, it } from "vitest";
import { createTranslator, supportedLanguageCodes } from "@app/i18n";

import { graphLabelFont, graphLabelLayout } from "../../../../components/graph/labels";
import { tableMeasure } from "../../../../components/viz/font-metrics";
import { boxesOverlap, distanceToBox, textForms } from "../../../../components/viz/label-board";
import { branchId, branchTopics, largeBranch, sampleBranch } from "./branch-fixtures";
import {
  bandPath,
  bandPoints,
  measureCluster,
  nextBandPlan,
  planBands,
  translateBands
} from "./branch-bands";
import { buildBranchModel, topicLines } from "./branch-model";
import { layoutBranchLabels, rankMarks, type BranchLabelMark } from "./branch-labels";
import { branchHeadline, drillChipLabel, rankedNotes } from "./branch-words";
import { branchConfig } from "./branch-config";

/** A cluster of dots round a middle: a disc of `radius` px (a ring of eight dots at it, one at the middle). */
function cluster(id: string, x: number, y: number, radius: number) {
  const dots = [{ x, y, r: 4 }];
  for (let index = 0; index < 8; index += 1) {
    const angle = (index / 8) * Math.PI * 2;
    dots.push({
      x: x + Math.cos(angle) * (radius - 4),
      y: y + Math.sin(angle) * (radius - 4),
      r: 4
    });
  }
  return { id, dots };
}

describe("a band that would cross a third cluster is bent around it (round 7, H4)", () => {
  const one = measureCluster(cluster("a", 100, 300, 30))!;
  const other = measureCluster(cluster("b", 700, 300, 30))!;

  it("keeps a straight band straight when nothing is in the way", () => {
    const path = bandPath(one, other, [measureCluster(cluster("c", 400, 500, 40))!])!;
    expect(path.control).toBeUndefined();
    expect(path.blocked).toBe(false);
  });

  it("bends once, to the side with more room, and no point of the curve is inside the third cluster's disc", () => {
    const third = measureCluster(cluster("c", 400, 310, 50))!;
    const path = bandPath(one, other, [third])!;
    expect(path.control).toBeDefined();
    expect(path.blocked).toBe(false);
    for (const point of bandPoints(path, 60))
      expect(Math.hypot(point.x - third.middle.x, point.y - third.middle.y)).toBeGreaterThanOrEqual(
        third.radius
      );
    // The third cluster stands a little below the straight line: the band goes round the top.
    expect(path.control!.y).toBeLessThan(300);
    // The other side is chosen when the blocker stands above.
    const above = measureCluster(cluster("c", 400, 290, 50))!;
    expect(bandPath(one, other, [above])!.control!.y).toBeGreaterThan(300);
  });

  it("is deterministic", () => {
    const third = measureCluster(cluster("c", 400, 310, 50))!;
    expect(bandPath(one, other, [third])).toEqual(bandPath(one, other, [third]));
  });

  it("keeps a band straight when one bend cannot clear every third cluster (an enclosed centre)", () => {
    // A wall of clusters across the way, taller than any one bend reaches.
    const wall = Array.from({ length: 12 }, (_, index) =>
      measureCluster(cluster(`w${index}`, 400, -100 + index * 90, 50))!
    );
    const path = bandPath(one, other, wall)!;
    expect(path.blocked).toBe(true);
    expect(path.control).toBeUndefined();
  });
});

describe("the pairs: thick bands carry the topic view's number, the rest are hairlines (round 7, H2)", () => {
  it("counts exactly the 12 thickest pairs among more, and draws the others as hairlines with no count", () => {
    // Eight clusters on a ring: 28 pairs.
    const clusters = Array.from({ length: 8 }, (_, index) => {
      const angle = (index / 8) * Math.PI * 2;
      return cluster(`t${index}`, 450 + Math.cos(angle) * 300, 300 + Math.sin(angle) * 200, 22);
    });
    const lines = clusters.flatMap((first, i) =>
      clusters.slice(i + 1).map((second, j) => ({
        a: first.id,
        b: second.id,
        count: 1 + ((i * 7 + j * 3) % 40),
        decided: 1 + ((i * 7 + j * 3) % 40),
        suggested: 0,
        dashed: false
      }))
    );
    expect(lines).toHaveLength(28);
    const bands = planBands({
      clusters,
      lines,
      locale: "pt-BR",
      measure: tableMeasure,
      frame: { width: 900, height: 600 }
    });
    const thick = bands.filter((band) => band.thick);
    expect(thick).toHaveLength(branchConfig.bandsCounted);
    // The thickest by count, and the numbers are the lines' own, locale formatted.
    const heaviestTwelve = [...lines].sort((p, q) => q.count - p.count).slice(0, 12);
    expect(Math.min(...thick.map((band) => band.count))).toBe(
      Math.min(...heaviestTwelve.map((line) => line.count))
    );
    for (const band of bands) {
      if (band.thick) {
        expect(band.width).toBeGreaterThan(1);
        if (band.countLabel) expect(band.countLabel.text).toBe(String(band.count));
      } else {
        expect(band.width).toBe(1);
        expect(band.countLabel).toBeUndefined();
      }
    }
    // Only the bands bend: a hairline is straight (round 8, J4).
    for (const band of bands.filter((entry) => !entry.thick)) expect(band.control).toBeUndefined();
    // A narrow frame prints at most 8 counts, and counts keep 20 px from each other (J3).
    const narrow = planBands({
      clusters,
      lines,
      locale: "pt-BR",
      measure: tableMeasure,
      frame: { width: 540, height: 420 }
    });
    const printed = narrow.flatMap((band) => (band.countLabel ? [band.countLabel.box] : []));
    expect(printed.length).toBeLessThanOrEqual(branchConfig.countsNarrow);
    for (const box of printed)
      for (const other of printed)
        if (box !== other)
          expect(boxesOverlap(box, other, branchConfig.countApart - 0.01)).toBe(false);
    // Fewer pairs than the limit: every pair is a band.
    const few = planBands({
      clusters: clusters.slice(0, 4),
      lines: lines.filter(
        (line) =>
          ["t0", "t1", "t2", "t3"].includes(line.a) && ["t0", "t1", "t2", "t3"].includes(line.b)
      ),
      locale: "pt-BR",
      measure: tableMeasure,
      frame: { width: 900, height: 600 }
    });
    expect(few.every((band) => band.thick)).toBe(true);
  });

  it("takes the counts from the same numbers as the topic view's lines", () => {
    const model = buildBranchModel(largeBranch(), {
      scope: { kind: "topic", id: branchTopics.fermentation },
      colourDepth: 1,
      t: createTranslator("en")
    });
    const lines = topicLines(model, null);
    expect(lines.length).toBeGreaterThan(0);
    const ids = lines.flatMap((line) => [line.a, line.b]);
    const clusters = [...new Set(ids)].map((id, index) =>
      cluster(id, 100 + index * 180, 200 + (index % 2) * 120, 20)
    );
    const bands = planBands({
      clusters,
      lines,
      locale: "en",
      measure: tableMeasure,
      frame: { width: 1000, height: 500 }
    });
    for (const band of bands)
      expect(band.count).toBe(lines.find((line) => line.a === band.a && line.b === band.b)!.count);
  });
});

describe("the caption under the switch: two lines at most, never a lone last word (round 7, H3; one line where the frame allows, round 8, J5)", () => {
  for (const code of supportedLanguageCodes)
    for (const room of [300, 360, 468, 560])
      it(`${code} in ${room} px`, () => {
        const text = createTranslator(code)("mapRelations.canvas.caption");
        const forms = textForms(
          {
            text,
            font: graphLabelFont,
            lineHeight: graphLabelLayout.lineHeight,
            maxLines: 2,
            maxWidth: room,
            noCut: true
          },
          room,
          tableMeasure,
          code
        );
        expect(forms.length).toBeGreaterThan(0);
        // The canvas takes the fewest lines the room allows (the last form).
        const form = forms.at(-1)!;
        expect(form.lines.length).toBeLessThanOrEqual(2);
        // At 1440 (a 560 px room) the caption stands on one line in the two languages it was written in.
        if (room === 560 && (code === "pt-BR" || code === "en")) expect(form.lines.length).toBe(1);
        const words = (index: number) =>
          form.lines[index]!.runs.map((run) => run.text)
            .join("")
            .trim()
            .split(/\s+/u);
        if (form.lines.length === 2) expect(words(1).length).toBeGreaterThan(1);
        expect(form.cut).toBe(false);
      });
});

describe("the notes the picture names first are the overview's ranked list (round 7, H5)", () => {
  it("orders every note by connections, then suggestions, then title, as the list does", () => {
    const model = buildBranchModel(sampleBranch(), {
      scope: { kind: "topic", id: branchTopics.fermentation },
      colourDepth: 1,
      t: createTranslator("en")
    });
    const ranked = rankedNotes(model);
    for (let index = 1; index < ranked.length; index += 1) {
      const before = ranked[index - 1]!;
      const after = ranked[index]!;
      expect(
        before.decided > after.decided ||
          (before.decided === after.decided && before.suggested >= after.suggested)
      ).toBe(true);
    }
    // The canvas gives each note the weight of its place in that order; the board ranks by it.
    const marks: BranchLabelMark[] = ranked.map(({ node }, index, all) => ({
      id: node.id,
      text: node.title,
      x: 0,
      y: 0,
      r: 4,
      weight: all.length - index
    }));
    expect(rankMarks([...marks].reverse()).map((mark) => mark.id)).toEqual(
      ranked.map(({ node }) => node.id)
    );
    expect(branchId("x")).toBeTruthy();
  });

  it("names the first of the list wherever a place exists, led by a leader when the cells beside it are taken", () => {
    // The first note sits in a ring of dots that leaves no cell beside it; free room lies further out.
    const hub: BranchLabelMark = {
      id: "hub",
      text: "Os dados abertos contradizem a escala",
      x: 300,
      y: 200,
      r: 6,
      weight: 100
    };
    const ring: BranchLabelMark[] = Array.from({ length: 6 }, (_, index) => {
      const angle = (index / 6) * Math.PI * 2;
      return {
        id: `d${index}`,
        text: `Dot ${index}`,
        x: 300 + Math.cos(angle) * 15,
        y: 200 + Math.sin(angle) * 15,
        r: 5,
        weight: 1
      };
    });
    const result = layoutBranchLabels({
      width: 600,
      height: 400,
      locale: "pt-BR",
      measure: tableMeasure,
      marks: [hub, ...ring]
    });
    const label = result.placed.find((entry) => entry.id === "hub");
    expect(label, "the first of the list is named").toBeDefined();
    expect(label!.leader).toBeDefined();
    const length = Math.hypot(
      label!.leader!.x2 - label!.leader!.x1,
      label!.leader!.y2 - label!.leader!.y1
    );
    expect(length).toBeGreaterThanOrEqual(branchConfig.rankedLeaderMin);
  });

  it("gives a ranked note no label when no place lies within 60 px, never a longer leader (round 8, J2)", () => {
    const hub: BranchLabelMark = {
      id: "hub",
      text: "Os dados abertos contradizem a escala",
      x: 300,
      y: 200,
      r: 6,
      weight: 100,
      group: "g"
    };
    // Every cell within 80 px of the hub is taken by dots of its own topic.
    const mass: BranchLabelMark[] = [];
    for (let x = 210; x <= 390; x += 9)
      for (let y = 110; y <= 290; y += 9)
        if (Math.hypot(x - 300, y - 200) > 12 && Math.hypot(x - 300, y - 200) < 92)
          mass.push({ id: `m${x}-${y}`, text: "x", x, y, r: 5, weight: 1, group: "g" });
    const result = layoutBranchLabels({
      width: 600,
      height: 400,
      locale: "pt-BR",
      measure: tableMeasure,
      marks: [hub, ...mass]
    });
    expect(result.placed.find((label) => label.id === "hub")).toBeUndefined();
    for (const label of result.placed)
      if (label.leader)
        expect(
          Math.hypot(label.leader.x2 - label.leader.x1, label.leader.y2 - label.leader.y1)
        ).toBeLessThanOrEqual(branchConfig.rankedLeaderMax + 0.01);
  });
});

describe("a band never bends round an enclosed cluster, in a narrow frame, or out of the frame (round 9, M1)", () => {
  /** Three clusters in a row: a, b and a third c standing a little below the straight line. */
  const row = (third: { x: number; y: number }, frame: { width: number; height: number }) => {
    const clusters = [
      cluster("a", 100, 300, 30),
      cluster("b", 700, 300, 30),
      cluster("c", third.x, third.y, 50),
      cluster("d", 420, 60, 20),
      cluster("e", 380, 60, 20)
    ];
    const lines = [
      { a: "a", b: "b", count: 9, decided: 9, suggested: 0, dashed: false },
      { a: "a", b: "c", count: 2, decided: 2, suggested: 0, dashed: false },
      { a: "b", b: "c", count: 2, decided: 2, suggested: 0, dashed: false }
    ];
    return planBands({ clusters, lines, locale: "en", measure: tableMeasure, frame });
  };

  it("bends round a third cluster that is not enclosed, in a wide frame", () => {
    // c is far from the graph's centre (the mean of the three): off to the side.
    const bands = row({ x: 400, y: 340 }, { width: 900, height: 600 });
    expect(bands.find((band) => band.a === "a" && band.b === "b")!.control).toBeDefined();
  });

  it("runs straight past an enclosed cluster: the one at the graph's centre", () => {
    // c stands at the middle of the three: the graph's centre.
    const clusters = [
      cluster("a", 100, 300, 30),
      cluster("b", 700, 300, 30),
      cluster("c", 400, 300, 50)
    ];
    const bands = planBands({
      clusters,
      lines: [{ a: "a", b: "b", count: 9, decided: 9, suggested: 0, dashed: false }],
      locale: "en",
      measure: tableMeasure,
      frame: { width: 900, height: 600 }
    });
    expect(bands[0]!.control).toBeUndefined();
  });

  it("bends no band in a frame narrower than 600 px", () => {
    const narrow = row({ x: 400, y: 340 }, { width: 590, height: 600 });
    expect(narrow.every((band) => band.control === undefined)).toBe(true);
  });

  it("drops a bend whose control point would leave the frame", () => {
    // A frame as tall as the band is: the bend would have to go out of it.
    const bands = row({ x: 400, y: 305 }, { width: 900, height: 330 });
    const through = bands.find((band) => band.a === "a" && band.b === "b")!;
    if (through.control) {
      expect(through.control.y).toBeGreaterThanOrEqual(0);
      expect(through.control.y).toBeLessThanOrEqual(330);
    }
  });
});

describe("a count keeps clear of every other band's stroke, and of the dots as they are drawn (round 9, M2a)", () => {
  it("is not on a crossing: every count's plate is 6 px from the other bands", () => {
    const clusters = Array.from({ length: 8 }, (_, index) => {
      const angle = (index / 8) * Math.PI * 2;
      return cluster(`t${index}`, 450 + Math.cos(angle) * 300, 300 + Math.sin(angle) * 200, 22);
    });
    const lines = clusters.flatMap((first, i) =>
      clusters.slice(i + 1).map((second, j) => ({
        a: first.id,
        b: second.id,
        count: 1 + ((i * 7 + j * 3) % 40),
        decided: 1,
        suggested: 0,
        dashed: false
      }))
    );
    const bands = planBands({
      clusters,
      lines,
      locale: "en",
      measure: tableMeasure,
      frame: { width: 900, height: 600 }
    });
    const counted = bands.filter((band) => band.countLabel);
    expect(counted.length).toBeGreaterThan(0);
    for (const band of counted)
      for (const other of bands.filter((entry) => entry !== band))
        for (const point of bandPoints(other, 40))
          expect(distanceToBox(point, band.countLabel!.box)).toBeGreaterThanOrEqual(
            other.width / 2 + (other.thick ? branchConfig.countStrokeGap : 2) - 0.01
          );
    // A dot is taken as drawn: its measured radius and a pixel of antialiasing.
    for (const band of counted)
      for (const dot of clusters.flatMap((entry) => entry.dots))
        expect(
          distanceToBox(dot, band.countLabel!.box) - (dot.r + branchConfig.dotDrawnExtra)
        ).toBeGreaterThanOrEqual(branchConfig.countDotGap - 0.01);
  });
});

describe("the bands are planned once for a settled camera, a pan costs none (round 9, M7)", () => {
  it("plans once for a key, carries the plan while the camera moves, and plans the settled camera once", () => {
    let plans = 0;
    const plan = () => {
      plans += 1;
      return [] as ReturnType<typeof planBands>;
    };
    const middles = new Map([["a", { x: 0, y: 0 }]]);
    let state = nextBandPlan(null, "k0", false, middles, plan);
    expect(plans).toBe(1);
    // The same frame again and again (a hover that changes nothing here): no plan.
    for (let frame = 0; frame < 20; frame += 1)
      state = nextBandPlan(state.session, "k0", false, middles, plan);
    expect(plans).toBe(1);
    // A pan of 60 frames, each a new camera: the plan is carried, none is made.
    for (let frame = 1; frame <= 60; frame += 1)
      state = nextBandPlan(
        state.session,
        `k${frame}`,
        true,
        new Map([["a", { x: frame, y: 0 }]]),
        plan
      );
    expect(plans).toBe(1);
    // The camera settles: one plan; and a second frame at rest costs none.
    state = nextBandPlan(state.session, "k61", false, middles, plan);
    nextBandPlan(state.session, "k61", false, middles, plan);
    expect(plans).toBe(2);
  });

  it("carries a band with its clusters while it is carried", () => {
    const moved = translateBands(
      [
        {
          a: "a",
          b: "b",
          count: 3,
          dashed: false,
          thick: true,
          width: 4,
          from: { x: 10, y: 10 },
          to: { x: 110, y: 10 },
          blocked: false
        }
      ],
      new Map([
        ["a", { x: 0, y: 0 }],
        ["b", { x: 100, y: 0 }]
      ]),
      new Map([
        ["a", { x: 5, y: 7 }],
        ["b", { x: 105, y: 7 }]
      ])
    );
    expect(moved[0]!.from).toEqual({ x: 15, y: 17 });
    expect(moved[0]!.to).toEqual({ x: 115, y: 17 });
  });
});

describe("the capped headline agrees in number with its connections, the drill chip is named by its visible text (round 9, M6, M5)", () => {
  it('says "que liga" after one connection and "que ligam" after more', () => {
    const base = sampleBranch();
    const cut = (edges: typeof base.edges) =>
      buildBranchModel(sampleBranch({ edges, noteTotal: 1000 }), {
        scope: { kind: "topic", id: branchTopics.fermentation },
        colourDepth: 1,
        t: createTranslator("pt-BR")
      });
    const one = cut(base.edges.filter((edge) => !edge.suggested).slice(0, 1));
    expect(branchHeadline(createTranslator("pt-BR"), one)).toMatch(
      /1\s+conexão em 3\s+tópicos, que liga 2 delas$/u
    );
    const many = cut(base.edges.filter((edge) => !edge.suggested).slice(0, 3));
    expect(branchHeadline(createTranslator("pt-BR"), many)).toMatch(/que ligam \d+ delas$/u);
  });

  for (const code of supportedLanguageCodes)
    it(`begins the chip's name with its visible text in ${code}`, () => {
      const t = createTranslator(code);
      const chip = t("mapRelations.drill.chip", {
        values: { topic: "Fermentação", notes: "29 notas" }
      });
      const name = drillChipLabel(t, chip);
      expect(name.startsWith(chip)).toBe(true);
      expect(name.length).toBeGreaterThan(chip.length + 3);
    });
});
