import { describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import { distanceToBox } from "../../../../components/viz/label-board";
import { tableMeasure } from "../../../../components/viz/font-metrics";
import { createGraphPhysics } from "../../../../components/graph/physics";
import { fallbackGraphPalette } from "../../../../components/graph/graph-tokens";
import { graphLayoutRadius } from "../../../../components/graph/layout-contract";
import { toBranchResult, densityScopeId, type DensityInput } from "./__fixtures__/density-fixtures";
import {
  clusterMarks,
  layoutBranchLabels,
  topicLeaderMax,
  type BranchLabelMark
} from "./branch-labels";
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
  const k = Math.min(
    (size.width - 96) / Math.max(1, right - left),
    (size.height - 96) / Math.max(1, bottom - top)
  );
  const cx = size.width / 2 - ((left + right) / 2) * k;
  const cy = size.height / 2 - ((top + bottom) / 2) * k;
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

describe("a topic's name stands at a note of its own topic (round 4, item 1)", () => {
  for (const variant of ["density-10", "density-100", "density-1000"] as const)
    for (const size of frames)
      it(`${variant} at ${size.width}x${size.height}: the nearest note of every name is of its topic, within 30 px, and no other topic's medoid is nearer`, async () => {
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
        for (const cluster of clusters) {
          const label = result.placed.find((entry) => entry.id === `cluster:${cluster.id}`);
          expect(label, `${groups.get(cluster.id)} is unnamed`).toBeDefined();
          console.log(
            groups.get(cluster.id),
            label!.anchorName,
            JSON.stringify(label!.box),
            cluster.alternatives.length,
            label!.leader ? "leader" : ""
          );
          const box = label!.box;
          // The nearest note dot to the name's box, over every note drawn.
          let nearest = marks[0]!;
          let nearestAt = Infinity;
          for (const mark of marks) {
            const at = distanceToBox(mark, box) - mark.r;
            if (at < nearestAt - 1e-9) {
              nearest = mark;
              nearestAt = at;
            }
          }
          expect(
            nearest.group,
            `${groups.get(cluster.id)} stands at a note of ${groups.get(nearest.group ?? "")}`
          ).toBe(cluster.id);
          expect(nearestAt, `${groups.get(cluster.id)}`).toBeLessThanOrEqual(30);
          // No other topic's medoid is nearer the name than the nearest note of its own topic.
          const own = Math.min(
            ...marks
              .filter((mark) => mark.group === cluster.id)
              .map((mark) => distanceToBox(mark, box) - mark.r)
          );
          for (const other of clusters)
            if (other.id !== cluster.id)
              expect(
                distanceToBox(other, box) - other.r,
                `${groups.get(cluster.id)} vs ${groups.get(other.id)}`
              ).toBeGreaterThanOrEqual(own - 1e-9);
          expect(own).toBeLessThanOrEqual(topicLeaderMax + 6);
        }
      }, 60_000);
});
