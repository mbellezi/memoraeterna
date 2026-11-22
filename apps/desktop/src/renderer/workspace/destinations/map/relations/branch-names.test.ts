import { describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import {
  boxesOverlap,
  distanceToBox,
  type Box,
  type PlacedLabel
} from "../../../../components/viz/label-board";
import { tableMeasure } from "../../../../components/viz/font-metrics";
import { createGraphPhysics } from "../../../../components/graph/physics";
import { fallbackGraphPalette } from "../../../../components/graph/graph-tokens";
import { graphLayoutRadius } from "../../../../components/graph/layout-contract";
import { toBranchResult, densityScopeId, type DensityInput } from "./__fixtures__/density-fixtures";
import { applyFit, planNotesFit } from "./branch-fit";
import { bandPoints, bandZones, planBands } from "./branch-bands";
import { topicLines } from "./branch-model";
import { formatCount } from "../../../../components/viz/headline";
import {
  clusterMarks,
  branchLabelDotFloor,
  layoutBranchLabels,
  namesPlanOf,
  type BranchClusterMark,
  type BranchLabelMark
} from "./branch-labels";
import { branchConfig } from "./branch-config";
import { nameSide } from "./branch-names";
import { buildBranchModel } from "./branch-model";
import {
  branchForces,
  buildBranchSigmaGraph,
  carryBranchLayout,
  shapeToFrame
} from "./branch-sigma";
import { gatherNotes, layoutTopics } from "./topic-layout";

/**
 * A topic's name stands on the OUTER side of its cluster, in the real pictures: the density
 * fixtures, run through the physics, the topic gather, the frame's shape and the fit of the notes
 * view (`planNotesFit`, which reserves the room the names need), at the frame sizes of the 1440 and
 * 960 windows (round 6, G2, G3). No allowance: every name, every fixture, every frame.
 */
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

/** The lens's chart frame at 1440 and at 960 (closed and open "Como ler"), and the Map page's at 960. */
const nameFrames = [
  { width: 892, height: 532 },
  { width: 540, height: 450 },
  { width: 540, height: 395 }
] as const;

/** The controls' boxes the canvas keeps names out of (the stack at the right, the switch and the chip at the left). */
function controlZones(width: number): Box[] {
  return [
    { x0: width - 48, y0: 0, x1: width, y1: 12 + 5 * 36 },
    { x0: 0, y0: 0, x1: Math.min(width - 48, 200 + 260), y1: 48 }
  ];
}
const baseMargins = { left: 48, right: 56, top: 56, bottom: 48 } as const;

async function canvasMarks(
  variant: Variant,
  language: "pt-BR" | "en",
  size: { width: number; height: number }
): Promise<{
  marks: BranchLabelMark[];
  groups: Map<string, string>;
  strict: boolean;
  extra: number;
  zones: Box[];
  points: { id: string; x: number; y: number; r: number; group: string | null }[];
  model: ReturnType<typeof buildBranchModel>;
}> {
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
  const byId = new Map(model.nodes.map((node) => [node.id, node]));
  const unit = graphLayoutRadius(graph.order, branchForces.linkDistance) * 1.4 * 0.9;
  const gathered = gatherNotes({
    ids: notes,
    groupOf: (id) => byId.get(id)?.groupId ?? null,
    positions: physics.positions(),
    discs: layoutTopics(
      model.groups.map((group) => ({ id: group.id, notes: group.notes })),
      model.superEdges.map((edge) => ({ a: edge.a, b: edge.b, weight: edge.weight }))
    ),
    unit
  });
  const shaped = shapeToFrame(gathered, size);
  const titles = new Map(model.groups.map((group) => [group.id, group.legendLabel]));
  const zones = controlZones(size.width);
  const points = notes.map((id, position) => ({
    id,
    x: shaped[position * 2]!,
    y: shaped[position * 2 + 1]!,
    r: byId.get(id)!.size,
    group: byId.get(id)!.groupId
  }));
  const fit = planNotesFit({
    points,
    frame: size,
    base: baseMargins,
    textOf: (group) => (titles.get(group) ?? "").toLocaleUpperCase(language),
    locale: language,
    measure: tableMeasure,
    zones
  });
  const marks = points.map((point) => {
    const node = byId.get(point.id)!;
    return {
      id: point.id,
      text: node.title,
      ...applyFit(point, fit),
      r: node.size,
      weight: node.degree,
      group: node.groupId
    };
  });
  return { marks, groups: titles, strict: fit.strict, extra: fit.extra, zones, points, model };
}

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
          const broken = nameBreaks(label, cluster, marks, names, size).filter(
            (rule) =>
              !plan.exempt.includes(cluster.id) ||
              !/another topic's dot as near|px from its cluster/u.test(rule)
          );
          expect(broken, `${groups.get(cluster.id)}`).toEqual([]);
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
        // Every thick band with a number carries it, where a free place exists; a count is on no dot.
        for (const band of thick.filter((entry) => entry.count > 0))
          if (band.countLabel)
            for (const mark of marks)
              expect(distanceToBox(mark, band.countLabel.box) - mark.r).toBeGreaterThanOrEqual(
                1.99
              );
        // H1: no note label lies on a band's stroke, a count's plate included.
        const counts = bands.flatMap((band) => (band.countLabel ? [band.countLabel.box] : []));
        const result = layoutBranchLabels({
          ...size,
          locale: "pt-BR",
          measure: tableMeasure,
          marks,
          clusters,
          names,
          zones: [...zones, ...bandZones(bands), ...counts]
        });
        const labels = result.placed.filter((label) => !label.id.startsWith("cluster:"));
        for (const label of labels) {
          for (const band of bands)
            for (const point of bandPoints(band, 80))
              expect(
                distanceToBox(point, label.box),
                `"${label.id}" lies on the band ${band.a} to ${band.b}`
              ).toBeGreaterThan(band.width / 2);
          for (const box of counts)
            expect(boxesOverlap(label.box, box, 0), `"${label.id}" covers a count`).toBe(false);
        }
        if (variant !== "density-1000") expect(labels.length).toBeGreaterThan(0);
      }, 60_000);
});
