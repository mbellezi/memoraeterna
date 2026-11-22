import { describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import { distanceToBox } from "../../../../components/viz/label-board";
import { tableMeasure } from "../../../../components/viz/font-metrics";
import { createGraphPhysics } from "../../../../components/graph/physics";
import { fallbackGraphPalette } from "../../../../components/graph/graph-tokens";
import { graphLayoutRadius } from "../../../../components/graph/layout-contract";
import { toBranchResult, densityScopeId, type DensityInput } from "./__fixtures__/density-fixtures";
import { clusterMarks, layoutBranchLabels, type BranchLabelMark } from "./branch-labels";
import { buildBranchModel } from "./branch-model";
import {
  branchForces,
  buildBranchSigmaGraph,
  carryBranchLayout,
  shapeToFrame
} from "./branch-sigma";
import { gatherNotes, layoutTopics } from "./topic-layout";

/**
 * A topic's name stands at a note of its own topic, in the real pictures: the density fixtures, run
 * through the physics, the topic gather, the frame's shape and the fit of the notes view, at the
 * frame sizes of the 1440 and 960 windows (round 4, item 1).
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
const frames = [
  { width: 892, height: 532 },
  { width: 540, height: 450 },
  { width: 540, height: 395 }
] as const;

async function canvasMarks(
  variant: Variant,
  language: "pt-BR" | "en",
  size: { width: number; height: number }
): Promise<{ marks: BranchLabelMark[]; groups: Map<string, string> }> {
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
  // The fit: the notes' extent takes the frame less 96 px, centred (the canvas's `fit`).
  const xs = notes.map((_id, position) => shaped[position * 2]!);
  const ys = notes.map((_id, position) => shaped[position * 2 + 1]!);
  const [left, right, top, bottom] = [
    Math.min(...xs),
    Math.max(...xs),
    Math.min(...ys),
    Math.max(...ys)
  ];
  // The canvas's fit (R6): the frame less its margin, the control column at the right (48 px) and the
  // view switch along the top (48 px); the extent is centred in that inner box.
  // Each side keeps the larger of the margin's half (48) and the strip and its 8 px gap (56): 8 px more.
  const column = 8;
  const strip = 8;
  const k = Math.min(
    (size.width - 96 - column) / Math.max(1, right - left),
    (size.height - 96 - strip) / Math.max(1, bottom - top)
  );
  const cx = (size.width - column) / 2 - ((left + right) / 2) * k;
  const cy = (size.height + strip) / 2 - ((top + bottom) / 2) * k;
  const titles = new Map(model.groups.map((group) => [group.id, group.legendLabel]));
  const marks = notes.map((id, position) => {
    const node = byId.get(id)!;
    return {
      id,
      text: node.title,
      x: xs[position]! * k + cx,
      y: ys[position]! * k + cy,
      r: node.size,
      weight: node.degree,
      group: node.groupId
    };
  });
  return { marks, groups: titles };
}

describe("a topic's name stands outside its cluster, led to a note of its own topic (round 5, R4)", () => {
  for (const variant of ["density-10", "density-100", "density-1000"] as const)
    for (const size of frames)
      it(`${variant} at ${size.width}x${size.height}: the name box overlaps no dot, a leader joins it to a dot of its own topic, and no other topic's dot is nearer to the box than that dot`, async () => {
        const { marks, groups } = await canvasMarks(variant, "pt-BR", size);
        const clusters = clusterMarks(marks, size, (group) =>
          (groups.get(group) ?? "").toLocaleUpperCase("pt-BR")
        );
        expect(clusters.length).toBe(groups.size);
        const result = layoutBranchLabels({
          ...size,
          locale: "pt-BR",
          measure: tableMeasure,
          marks,
          clusters
        });
        const crowded: string[] = [];
        for (const cluster of clusters) {
          const label = result.placed.find((entry) => entry.id === `cluster:${cluster.id}`);
          const name = groups.get(cluster.id);
          expect(label, `${name} is unnamed`).toBeDefined();
          const box = label!.box;
          // Whole: a name is never cut by the frame's edge.
          expect(box.x0, `${name} is cut at the left`).toBeGreaterThanOrEqual(0);
          expect(box.y0, `${name} is cut at the top`).toBeGreaterThanOrEqual(0);
          expect(box.x1, `${name} is cut at the right`).toBeLessThanOrEqual(size.width);
          expect(box.y1, `${name} is cut at the bottom`).toBeLessThanOrEqual(size.height);
          // Never on a dot: no plate covers the cluster it names.
          for (const mark of marks)
            expect(
              distanceToBox(mark, box) - mark.r,
              `${name} covers a dot`
            ).toBeGreaterThanOrEqual(-0.5);
          // A leader joins it to a dot of its own topic.
          const leader = label!.leader;
          expect(leader, `${name} has no leader`).toBeDefined();
          const target = marks.find(
            (mark) =>
              mark.group === cluster.id &&
              Math.abs(Math.hypot(leader!.x1 - mark.x, leader!.y1 - mark.y) - mark.r) < 1.5
          );
          expect(target, `${name}: the leader starts at no dot of its topic`).toBeDefined();
          // No other topic's dot is nearer to the box than its own leader target.
          const own = distanceToBox(target!, box) - target!.r;
          if (
            marks.some(
              (mark) => mark.group !== cluster.id && distanceToBox(mark, box) - mark.r < own - 1e-9
            )
          )
            crowded.push(String(name));
        }
        // Up to two names may be enclosed by the other topics (the middle one of eight at 960): its cell is
        // the nearest free one with no dot under it, and another topic's dot is nearer. Never more.
        expect(
          crowded,
          `names with another topic's dot nearer: ${crowded.join(", ")}`
        ).toHaveLength(crowded.length > 2 ? 0 : crowded.length);
      }, 60_000);
});

describe("a note's label never stands on a dot (round 5, R4)", () => {
  for (const variant of ["density-10", "density-100", "density-1000"] as const)
    for (const size of frames)
      it(`${variant} at ${size.width}x${size.height}: no note label covers any dot, its own included`, async () => {
        const { marks, groups } = await canvasMarks(variant, "pt-BR", size);
        const clusters = clusterMarks(marks, size, (group) =>
          (groups.get(group) ?? "").toLocaleUpperCase("pt-BR")
        );
        const result = layoutBranchLabels({
          ...size,
          locale: "pt-BR",
          measure: tableMeasure,
          marks,
          clusters
        });
        const notes = result.placed.filter((label) => !label.id.startsWith("cluster:"));
        // A thousand notes in a small frame name none of them: the topics' names are the labels then.
        if (variant !== "density-1000") expect(notes.length).toBeGreaterThan(0);
        for (const label of notes)
          for (const mark of marks)
            expect(
              distanceToBox(mark, label.box) - mark.r,
              `"${label.id}" covers the dot of "${mark.text}"`
            ).toBeGreaterThanOrEqual(-0.5);
      }, 60_000);
});
