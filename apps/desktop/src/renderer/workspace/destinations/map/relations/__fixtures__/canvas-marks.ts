import { createTranslator } from "@app/i18n";

import type { Box } from "../../../../../components/viz/label-board";
import { tableMeasure } from "../../../../../components/viz/font-metrics";
import { createGraphPhysics } from "../../../../../components/graph/physics";
import { fallbackGraphPalette } from "../../../../../components/graph/graph-tokens";
import { graphLayoutRadius } from "../../../../../components/graph/layout-contract";
import { toBranchResult, densityScopeId, type DensityInput } from "./density-fixtures";
import { applyFit, planNotesFit } from "../branch-fit";
import type { BranchLabelMark } from "../branch-labels";
import { buildBranchModel } from "../branch-model";
import {
  branchForces,
  buildBranchSigmaGraph,
  carryBranchLayout,
  shapeToFrame
} from "../branch-sigma";
import { gatherNotes, layoutTopics } from "../topic-layout";

/**
 * The notes view's real pictures for the label tests: a density fixture run through the physics, the
 * topic gather, the frame's shape and the fit of the notes view (`planNotesFit`), at the chart frames
 * of the 1440 and 960 windows. Shared by the names' and the collisions' property tests.
 */
export type Variant = "density-10" | "density-100" | "density-1000";
const generator = new URL(
  "../../../../../../../../../scripts/screens/fixtures/density.ts",
  import.meta.url
).pathname;
export async function fixture(variant: Variant, language: "pt-BR" | "en"): Promise<DensityInput> {
  const module = (await import(/* @vite-ignore */ generator)) as {
    buildDensity: (variant: string, language: string) => DensityInput;
  };
  return module.buildDensity(variant, language);
}

/** The lens's chart frame at 1440 and at 960 (closed and open "Como ler"), and the Map page's at 960. */
export const nameFrames = [
  { width: 892, height: 532 },
  { width: 540, height: 450 },
  { width: 540, height: 395 }
] as const;

/** The controls' boxes the canvas keeps names out of (the stack at the right, the switch and the chip at the left). */
export function controlZones(width: number): Box[] {
  return [
    { x0: width - 48, y0: 0, x1: width, y1: 12 + 5 * 36 },
    { x0: 0, y0: 0, x1: Math.min(width - 48, 200 + 260), y1: 48 }
  ];
}
const baseMargins = { left: 48, right: 56, top: 56, bottom: 48 } as const;

export async function canvasMarks(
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
