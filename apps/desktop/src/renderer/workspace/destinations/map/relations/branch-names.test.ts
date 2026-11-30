import { describe, expect, it } from "vitest";

import {
  boxesOverlap,
  distanceToBox,
  distanceToSegment,
  segmentLengthInBox,
  type PlacedLabel
} from "../../../../components/viz/label-board";
import { boxToHull, topicHulls } from "./branch-hulls";
import { tableMeasure } from "../../../../components/viz/font-metrics";
import { newWorkCounter } from "../../../../components/viz/label-board";
import { canvasMarks, nameFrames } from "./__fixtures__/canvas-marks";
import { bandPoints, bandZones, planBands } from "./branch-bands";
import { topicLines } from "./branch-model";
import { rankedNotes } from "./branch-words";
import { formatCount } from "../../../../components/viz/headline";
import {
  clusterMarks,
  branchLabelDotFloor,
  clusterDiscs,
  layoutBranchLabels,
  namesPlanOf,
  restNamesOf,
  type BranchClusterMark,
  type BranchLabelMark
} from "./branch-labels";
import { branchConfig } from "./branch-config";
import { nameSide } from "./branch-names";

/**
 * A topic's name stands on the OUTER side of its cluster, in the real pictures: the density
 * fixtures, run through the physics, the topic gather, the frame's shape and the fit of the notes
 * view (`planNotesFit`, which reserves the room the names need), at the frame sizes of the 1440 and
 * 960 windows (round 6, G2, G3). No allowance: every name, every fixture, every frame.
 */
/** One name judged against every rule of round 6, G2 and G3; the messages of the rules it breaks. */
function nameBreaks(
  label: PlacedLabel,
  cluster: BranchClusterMark,
  marks: readonly BranchLabelMark[],
  others: readonly PlacedLabel[],
  size: { width: number; height: number }
): string[] {
  const broken: string[] = [];
  const box = label.box;
  const text = label.text.lines.map((line) => line.runs.map((run) => run.text).join("")).join(" ");
  if (text.includes("…")) broken.push(`is cut ("${text}")`);
  if (label.text.lines.length > 3) broken.push("has more than three lines");
  if (box.x0 < 0 || box.y0 < 0 || box.x1 > size.width || box.y1 > size.height)
    broken.push("is cut by the frame");
  let own = Infinity;
  let foreign = Infinity;
  for (const mark of marks) {
    const gap = distanceToBox(mark, box) - mark.r;
    if (mark.group === cluster.id) own = Math.min(own, gap);
    else foreign = Math.min(foreign, gap);
    if (gap < 2 - 0.01) broken.push(`covers the dot of "${mark.text}"`);
  }
  if (!(foreign > own))
    broken.push(`has another topic's dot as near as its own (${foreign} vs ${own})`);
  const touching = own <= branchConfig.nameTouchGap + 0.01;
  const led =
    own >= branchConfig.nameLeaderGap[0] - 0.01 && own <= branchConfig.nameLeaderGap[1] + 0.01;
  if (!touching && !led) broken.push(`is ${own.toFixed(1)} px from its cluster`);
  if (touching && label.leader) broken.push("draws a leader though it touches its cluster");
  if (!touching && label.leader) {
    const length = Math.hypot(label.leader.x2 - label.leader.x1, label.leader.y2 - label.leader.y1);
    if (length < branchConfig.nameLeaderGap[0] - 0.01)
      broken.push(`has a ${length.toFixed(1)} px leader`);
    const end = marks.find(
      (mark) =>
        mark.group === cluster.id &&
        Math.abs(Math.hypot(label.leader!.x1 - mark.x, label.leader!.y1 - mark.y) - mark.r) < 1.5
    );
    if (!end || !cluster.outer.some((dot) => dot.id === end.id))
      broken.push("has a leader that ends on no dot of the cluster's rim");
  }
  if (!touching && !label.leader) broken.push("stands apart with no leader");
  if (!cluster.central && nameSide(cluster, box) === "inward")
    broken.push("stands on the inward side");
  for (const other of others)
    if (other.id !== label.id && boxesOverlap(box, other.box, branchConfig.nameApart - 0.01))
      broken.push(`is within ${branchConfig.nameApart} px of ${other.id}`);
  return broken;
}

describe("a topic's name stands on the outer side of its cluster, whole, near it (round 6, G2, G3)", () => {
  for (const variant of ["density-10", "density-100", "density-1000"] as const)
    for (const size of nameFrames)
      it(`${variant} at ${size.width}x${size.height}: every name keeps every rule, none allowed to break one`, async () => {
        const { marks, groups, strict, zones } = await canvasMarks(variant, "pt-BR", size);
        const clusters = clusterMarks(marks, size, (group) =>
          (groups.get(group) ?? "").toLocaleUpperCase("pt-BR")
        );
        expect(clusters.length).toBe(groups.size);
        const plan = namesPlanOf(
          { ...size, locale: "pt-BR", measure: tableMeasure, zones },
          marks,
          clusters
        );
        expect(strict, "the fit found no reserve at which every name holds").toBe(true);
        expect(plan.relaxed).toEqual([]);
        // A cluster at the graph's centre, enclosed by the others, may have no free side: its name then
        // stands at the nearest free cell on a leader (said plainly in the report), every other rule held.
        expect(plan.exempt.length).toBeLessThanOrEqual(1);
        const result = layoutBranchLabels({
          ...size,
          locale: "pt-BR",
          measure: tableMeasure,
          marks,
          clusters,
          zones
        });
        const names = result.placed.filter((label) => label.id.startsWith("cluster:"));
        expect(names).toHaveLength(clusters.length);
        for (const cluster of clusters) {
          const label = names.find((entry) => entry.id === `cluster:${cluster.id}`)!;
          if (plan.exempt.includes(cluster.id)) {
            // The one exception (round 8, J1): an enclosed centre's name stands ON its own cluster, on a
            // plate, no leader; it covers dots of its OWN topic only and no other topic's dot or name.
            const box = label.box;
            const own = marks.filter((mark) => mark.group === cluster.id);
            const reaches = own
              .map(
                (mark) => Math.hypot(mark.x - cluster.centre.x, mark.y - cluster.centre.y) + mark.r
              )
              .sort((p, q) => p - q);
            const disc = reaches[reaches.length - 1]! + 2;
            const far = Math.hypot(
              Math.max(box.x1 - cluster.centre.x, cluster.centre.x - box.x0),
              Math.max(box.y1 - cluster.centre.y, cluster.centre.y - box.y0)
            );
            expect(
              far,
              `${groups.get(cluster.id)} is not inside its cluster's clipped disc`
            ).toBeLessThanOrEqual(disc);
            expect(label.leader, "an exempt name draws no leader").toBeUndefined();
            for (const mark of marks.filter((entry) => entry.group !== cluster.id))
              expect(distanceToBox(mark, box) - mark.r).toBeGreaterThanOrEqual(1.99);
            for (const other of names.filter((entry) => entry.id !== label.id))
              expect(boxesOverlap(box, other.box, branchConfig.nameApart - 0.01)).toBe(false);
            expect(box.x0).toBeGreaterThanOrEqual(0);
            expect(box.x1).toBeLessThanOrEqual(size.width);
          } else
            expect(
              nameBreaks(label, cluster, marks, names, size),
              `${groups.get(cluster.id)}`
            ).toEqual([]);
        }
      }, 60_000);
});

describe("a note's label never stands on a dot (round 5, R4)", () => {
  for (const variant of ["density-10", "density-100", "density-1000"] as const)
    for (const size of nameFrames)
      it(`${variant} at ${size.width}x${size.height}: no note label covers any dot, its own included`, async () => {
        const { marks, groups, zones } = await canvasMarks(variant, "pt-BR", size);
        const clusters = clusterMarks(marks, size, (group) =>
          (groups.get(group) ?? "").toLocaleUpperCase("pt-BR")
        );
        const result = layoutBranchLabels({
          ...size,
          locale: "pt-BR",
          measure: tableMeasure,
          marks,
          clusters,
          zones
        });
        const notes = result.placed.filter((label) => !label.id.startsWith("cluster:"));
        // A thousand notes in a small frame name none of them: the topics' names are the labels then.
        if (variant !== "density-1000") expect(notes.length).toBeGreaterThan(0);
        // Never on a dot, and 2 px clear of any dot that is not its own (round 7, H1).
        for (const label of notes)
          for (const mark of marks)
            expect(
              distanceToBox(mark, label.box) - mark.r,
              `"${label.id}" covers or crowds the dot of "${mark.text}"`
            ).toBeGreaterThanOrEqual(mark.id === label.id ? -0.5 : branchLabelDotFloor - 0.01);
      }, 60_000);
});

describe("the bands at rest: labels keep off their strokes, the counts, the hairlines (round 7, H1, H2)", () => {
  for (const variant of ["density-10", "density-100", "density-1000"] as const)
    for (const size of nameFrames)
      it(`${variant} at ${size.width}x${size.height}`, async () => {
        const { marks, groups, zones, model } = await canvasMarks(variant, "pt-BR", size);
        const clusters = clusterMarks(marks, size, (group) =>
          (groups.get(group) ?? "").toLocaleUpperCase("pt-BR")
        );
        const names = namesPlanOf(
          { ...size, locale: "pt-BR", measure: tableMeasure, zones },
          marks,
          clusters
        ).placed;
        const lines = topicLines(model, null);
        const byGroup = new Map<string, { x: number; y: number; r: number }[]>();
        for (const mark of marks) {
          const list = byGroup.get(mark.group!) ?? [];
          list.push({ x: mark.x, y: mark.y, r: mark.r });
          byGroup.set(mark.group!, list);
        }
        const bands = planBands({
          clusters: [...byGroup].map(([id, dots]) => ({ id, dots })),
          lines,
          locale: "pt-BR",
          measure: tableMeasure,
          obstacles: [...zones, ...names.map((label) => label.box)],
          frame: size
        });
        // H2: the thickest pairs (at most 12) are bands with the topic view's number; the rest are hairlines.
        const thick = bands.filter((band) => band.thick);
        expect(thick.length).toBe(Math.min(bands.length, branchConfig.bandsCounted));
        for (const band of bands) {
          const line = lines.find((entry) => entry.a === band.a && entry.b === band.b)!;
          expect(band.count).toBe(line.count);
          if (band.countLabel) expect(band.countLabel.text).toBe(formatCount("pt-BR", line.count));
          if (!band.thick) {
            expect(band.width).toBe(1);
            expect(band.countLabel).toBeUndefined();
          }
        }
        // J3: a count's plate keeps 4 px from every dot and 20 px (box to box) from another count; in a
        // frame narrower than 600 px at most 8 are printed; hairlines never bend (J4).
        const counts = bands.flatMap((band) => (band.countLabel ? [band.countLabel.box] : []));
        for (const box of counts) {
          for (const mark of marks)
            expect(distanceToBox(mark, box) - mark.r).toBeGreaterThanOrEqual(
              branchConfig.countDotGap - 0.01
            );
          for (const other of counts)
            if (other !== box)
              expect(boxesOverlap(box, other, branchConfig.countApart - 0.01)).toBe(false);
        }
        // M2a: nor on a crossing: 6 px from the stroke of every other band (2 px from a hairline).
        for (const band of bands.filter((entry) => entry.countLabel))
          for (const other of bands.filter((entry) => entry !== band))
            for (const point of bandPoints(other, 40))
              expect(distanceToBox(point, band.countLabel!.box)).toBeGreaterThanOrEqual(
                other.width / 2 + (other.thick ? branchConfig.countStrokeGap : 2) - 0.01
              );
        // M1: no band bends in a narrow frame, and none round the enclosed cluster; every control point is in the frame.
        for (const band of bands)
          if (band.control) {
            expect(size.width).toBeGreaterThanOrEqual(branchConfig.bendMinWidth);
            expect(band.control.x).toBeGreaterThanOrEqual(0);
            expect(band.control.x).toBeLessThanOrEqual(size.width);
            expect(band.control.y).toBeGreaterThanOrEqual(0);
            expect(band.control.y).toBeLessThanOrEqual(size.height);
          }
        if (size.width < 600) expect(counts.length).toBeLessThanOrEqual(branchConfig.countsNarrow);
        // A narrow frame with more pairs than bands prints no count at all.
        if (size.width < 600 && bands.some((entry) => !entry.thick)) expect(counts.length).toBe(0);
        for (const band of bands.filter((entry) => !entry.thick))
          expect(band.control, "a hairline bends").toBeUndefined();
        // H1: no note label lies on a band's stroke, a count's plate included. The notes carry the weights of
        // the overview's ranked list (H5), so the leading ones may be led by a leader (J2).
        const weights = new Map(
          rankedNotes(model).map(({ node }, index, all) => [node.id, all.length - index] as const)
        );
        const ranked = marks.map((mark) => ({ ...mark, weight: weights.get(mark.id) ?? 0 }));
        const result = layoutBranchLabels({
          ...size,
          locale: "pt-BR",
          measure: tableMeasure,
          marks: ranked,
          clusters,
          names,
          fixed: counts,
          zones: [...zones, ...bandZones(bands)]
        });
        const labels = result.placed.filter((label) => !label.id.startsWith("cluster:"));
        const discs = clusterDiscs(marks);
        for (const label of labels) {
          for (const band of bands)
            for (const point of bandPoints(band, 80))
              expect(
                distanceToBox(point, label.box),
                `"${label.id}" lies on the band ${band.a} to ${band.b}`
              ).toBeGreaterThan(band.width / 2);
          for (const box of counts)
            expect(boxesOverlap(label.box, box, 0), `"${label.id}" covers a count`).toBe(false);
          const leader = label.leader;
          const length = leader ? Math.hypot(leader.x2 - leader.x1, leader.y2 - leader.y1) : 0;
          // M3: a ranked note named by a leader stands where the nearest dot to its box is its own topic's,
          // and its leader crosses no control, no caption and no band's stroke.
          if (leader && length >= branchConfig.rankedLeaderMin) {
            const home = marks.find((mark) => mark.id === label.id)!.group;
            let nearest: (typeof marks)[number] | null = null;
            let least = Infinity;
            for (const mark of marks) {
              const gap = distanceToBox(mark, label.box) - mark.r;
              if (gap < least) {
                least = gap;
                nearest = mark;
              }
            }
            expect(nearest!.group, `"${label.id}" stands under another topic`).toBe(home);
            for (const zone of [...zones, ...bandZones(bands)])
              expect(
                segmentLengthInBox(leader, zone, 0),
                `"${label.id}"'s leader crosses a control or a band`
              ).toBe(0);
          }
          if (leader && length >= branchConfig.rankedLeaderMin) {
            // J2: at most 60 px; never across a topic's name, another label, a count, or another topic's cluster.
            expect(
              length,
              `"${label.id}" hangs on a ${length.toFixed(0)} px leader`
            ).toBeLessThanOrEqual(branchConfig.rankedLeaderMax + 0.01);
            for (const other of [...names, ...labels.filter((entry) => entry !== label)])
              expect(
                segmentLengthInBox(leader, other.box, 0),
                `"${label.id}"'s leader crosses a label`
              ).toBe(0);
            for (const box of counts)
              expect(
                segmentLengthInBox(leader, box, 0),
                `"${label.id}"'s leader crosses a count`
              ).toBe(0);
            const home = marks.find((mark) => mark.id === label.id)!.group;
            for (const [group, disc] of discs)
              if (group !== home)
                expect(
                  distanceToSegment(disc, leader),
                  `"${label.id}"'s leader crosses another cluster`
                ).toBeGreaterThanOrEqual(disc.r);
          }
        }
        // At rest only the most connected fifth of the notes is named, each title whole (T233 round 3c).
        expect(labels.length).toBeLessThanOrEqual(
          Math.max(1, Math.ceil(marks.length * branchConfig.restShare))
        );
      }, 60_000);
});

describe("a name with no place is not drawn, and the fit looks for more room first (round 9, M4)", () => {
  it("leaves out a name that fits nowhere without a foreign dot under it, marked relaxed", () => {
    // Two topics interleaved on one lattice across the whole frame: no free cell, no cluster of one
    // topic that is free of the other's dots.
    const size = { width: 300, height: 200 };
    const marks: BranchLabelMark[] = [];
    for (let x = 6; x < size.width; x += 9)
      for (let y = 6; y < size.height; y += 9)
        marks.push({
          id: `m${x}-${y}`,
          text: "n",
          x,
          y,
          r: 4,
          weight: 1,
          group: (x / 9 + y / 9) % 2 < 1 ? "a" : "b"
        });
    const clusters = clusterMarks(marks, size, (group) => `TOPIC ${group.toUpperCase()}`);
    const counter = newWorkCounter();
    const plan = namesPlanOf(
      { ...size, locale: "en", measure: tableMeasure, work: counter },
      marks,
      clusters
    );
    expect(plan.placed.length).toBeLessThan(clusters.length);
    expect(plan.relaxed.length + plan.exempt.length).toBeGreaterThan(0);
    expect(plan.strict).toBe(false);
    // No placed name stands over another topic's dot.
    for (const label of plan.placed)
      for (const mark of marks.filter((entry) => `cluster:${entry.group}` !== label.id))
        expect(distanceToBox(mark, label.box) - mark.r).toBeGreaterThanOrEqual(0);
    // The ring search is inside the budget: no name weighs more boxes than the bound.
    expect(counter.candidates).toBeLessThanOrEqual(branchConfig.nameCandidates * clusters.length);
  });
});

describe("a name keeps off a connection drawn at rest where its level has a free place (T233 V2, 4.1)", () => {
  it("moves off a line through its first place, and keeps every other rule", () => {
    const size = { width: 480, height: 320 };
    const marks: BranchLabelMark[] = [];
    for (let index = 0; index < 12; index += 1) {
      const angle = (index / 12) * Math.PI * 2;
      marks.push({
        id: `a${index}`,
        text: "n",
        x: 240 + Math.cos(angle) * 30,
        y: 160 + Math.sin(angle) * 30,
        r: 4,
        weight: 1,
        group: "a"
      });
    }
    const clusters = clusterMarks(marks, size, () => "DECAY MODELS");
    const frame = { ...size, locale: "en", measure: tableMeasure };
    const before = namesPlanOf(frame, marks, clusters);
    const first = before.placed[0]!.box;
    const middle = (first.y0 + first.y1) / 2;
    const line = { x1: first.x0 - 6, y1: middle, x2: first.x1 + 6, y2: middle };
    expect(segmentLengthInBox(line, first, 0)).toBeGreaterThan(0);
    const after = namesPlanOf({ ...frame, softLines: [line] }, marks, clusters);
    expect(after.placed).toHaveLength(1);
    expect(segmentLengthInBox(line, after.placed[0]!.box, 0)).toBe(0);
    expect(after.relaxed).toEqual(before.relaxed);
    expect(after.exempt).toEqual(before.exempt);
    expect(nameBreaks(after.placed[0]!, clusters[0]!, marks, after.placed, size)).toEqual([]);
  });
});

describe("every drawn cluster carries its name at rest (the live 960 capture, Sat 2026-11-28)", () => {
  // The deep library's branch "Curva do esquecimento" at 960: four topics of 20, 9, 7 and 4 notes, the
  // olive one ("MÉTODOS E GENERALIZAÇÃO DE EBBINGHAUS", 9 notes) below the middle between the others.
  // Its name was not drawn: "MODELAGEM…" was placed before it (by id) under its own hull, on the one
  // room "MÉTODOS…" had. Every order of the ids must name all four, in both languages.
  const topics = {
    "pt-BR": {
      rep: ["Replicação da curva do esquecimento", "20 notas"],
      met: ["Métodos e generalização de Ebbinghaus", "9 notas"],
      mod: ["Modelagem matemática do esquecimento", "7 notas"],
      var: ["Variações temporais da retenção", "4 notas"]
    },
    en: {
      rep: ["Replication of the forgetting curve", "20 notes"],
      met: ["Methods and generalisation of Ebbinghaus", "9 notes"],
      mod: ["Mathematical modelling of forgetting", "7 notes"],
      var: ["Temporal variations in retention", "4 notes"]
    }
  } as const;
  type Topic = keyof (typeof topics)["en"];
  const spread = (
    group: string,
    count: number,
    centre: { x: number; y: number },
    reach: { x: number; y: number },
    r: number
  ): BranchLabelMark[] =>
    Array.from({ length: count }, (_, index) => {
      const turn = (index / count) * Math.PI * 6;
      const share = Math.sqrt(((index % 4) + 1) / 4);
      return {
        id: `${group}:${index}`,
        text: "",
        weight: 0,
        r: r - (index % 3),
        group,
        x: centre.x + Math.cos(turn) * reach.x * share,
        y: centre.y + Math.sin(turn) * reach.y * share
      };
    });
  const orders = (list: readonly Topic[]): Topic[][] =>
    list.length <= 1
      ? [[...list]]
      : list.flatMap((first, index) =>
          orders([...list.slice(0, index), ...list.slice(index + 1)]).map((rest) => [
            first,
            ...rest
          ])
        );
  // The capture's chart frame (508 x 274), and the 520 x 380 a taller window gives.
  for (const size of [
    { width: 508, height: 274 },
    { width: 520, height: 380 }
  ])
    for (const locale of ["pt-BR", "en"] as const)
      it(`names all four topics at ${size.width}x${size.height} in ${locale}, whatever the order of their ids`, () => {
        const zones = [
          { x0: size.width - 48, y0: 0, x1: size.width, y1: 12 + 4 * 36 },
          { x0: 0, y0: 0, x1: 200, y1: 48 }
        ];
        const sy = size.height / 274;
        for (const order of orders(["rep", "met", "mod", "var"])) {
          const id = (topic: Topic) => `${order.indexOf(topic)}-${topic}`;
          const topicOf = (group: string) => group.slice(2) as Topic;
          const marks = [
            ...spread(id("rep"), 20, { x: 205, y: 90 * sy }, { x: 70, y: 28 }, 8),
            ...spread(id("met"), 9, { x: 250, y: 195 * sy }, { x: 25, y: 20 }, 7),
            ...spread(id("mod"), 7, { x: 395, y: 150 * sy }, { x: 32, y: 18 }, 7),
            ...spread(id("var"), 4, { x: 105, y: 167 * sy }, { x: 30, y: 9 }, 6)
          ];
          const words = (group: string) => topics[locale][topicOf(group)];
          const bare = (group: string) => words(group)[0].toLocaleUpperCase(locale);
          const clusters = clusterMarks(marks, size, (group) =>
            `${words(group)[0]} · ${words(group)[1]}`.toLocaleUpperCase(locale)
          );
          const frame = { ...size, locale, measure: tableMeasure, zones };
          const rest = restNamesOf(frame, marks, clusters, bare);
          const label = order.join(",");
          expect(
            rest.placed.map((entry) => entry.id).sort(),
            `${label}: a cluster has no name`
          ).toEqual(clusters.map((cluster) => `cluster:${cluster.id}`).sort());
          // Deterministic: the same frame gives the same names.
          expect(restNamesOf(frame, marks, clusters, bare).placed).toEqual(rest.placed);
          const hulls = topicHulls(marks, () => 0);
          for (const entry of rest.placed) {
            const box = entry.box;
            expect(
              box.x0 >= 0 && box.y0 >= 0 && box.x1 <= size.width && box.y1 <= size.height,
              `${label}: ${entry.id} leaves the frame`
            ).toBe(true);
            for (const other of rest.placed)
              if (other.id !== entry.id)
                expect(
                  boxesOverlap(box, other.box, 0),
                  `${label}: ${entry.id} on ${other.id}`
                ).toBe(false);
            for (const mark of marks.filter((mark) => `cluster:${mark.group}` !== entry.id))
              expect(
                distanceToBox(mark, box) - mark.r,
                `${label}: ${entry.id} on a dot`
              ).toBeGreaterThan(0);
            // Whole, on three lines at most.
            expect(
              entry.text.lines.some((line) => line.runs.some((run) => run.text.includes("…")))
            ).toBe(false);
            expect(entry.text.lines.length).toBeLessThanOrEqual(3);
            // Off every other topic's area, unless the frame had no such place (the plan says so; the
            // fit then reserves more room).
            if (rest.relaxed.includes(entry.id.slice("cluster:".length))) continue;
            for (const hull of hulls.filter((hull) => `cluster:${hull.id}` !== entry.id))
              expect(
                boxToHull(box, hull.points),
                `${label}: ${entry.id} sits on the hull of ${hull.id}`
              ).toBeGreaterThanOrEqual(hull.pad - 0.01);
          }
        }
      });
});
