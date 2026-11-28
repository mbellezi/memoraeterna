import { createTranslator } from "@app/i18n";
import { describe, expect, it } from "vitest";

import { fallbackGraphPalette } from "../../../../components/graph/graph-tokens";
import { graphLayoutRadius } from "../../../../components/graph/layout-contract";
import { createGraphPhysics } from "../../../../components/graph/physics";
import { tableMeasure } from "../../../../components/viz/font-metrics";
import { applyFit, planNotesFit } from "./branch-fit";
import { branchConfig } from "./branch-config";
import { sampleBranch, branchTopics } from "./branch-fixtures";
import { buildBranchModel } from "./branch-model";
import {
  branchForces,
  buildBranchSigmaGraph,
  carryBranchLayout,
  shapeToFrame
} from "./branch-sigma";
import { densityScopeId, toBranchResult, type DensityInput } from "./__fixtures__/density-fixtures";
import { controlZones } from "./__fixtures__/canvas-marks";
import { denseClusterInput } from "./relations-dense.screen";
import { gatherNotes, layoutTopics, unitDisc } from "./topic-layout";

/**
 * T233 round 4 (Q4): the notes view of the two fixture screens through the canvas's own pipeline
 * (the physics, the gather into discs, the frame's shape, the fit with its names, and the second
 * gather at the distance the fit's scale needs): no two dots of one topic nearer than the larger's
 * diameter + 2 px, and the dots' extent fills most of the frame's shorter side.
 */

const baseMargins = { left: 48, right: 56, top: 56, bottom: 48 } as const;
/** The chart frame of the 960 window (the Map page) and of the 1440 one. */
const frames = [
  { name: "960", width: 540, height: 342 },
  { name: "1440", width: 892, height: 532 }
] as const;

/**
 * The live flat library's branch (T233 round 4, capture 73): one topic of 17 notes, 19 suggestions
 * among 12 of them and 5 notes with none, which the physics flung to the frame's corners.
 */
function flatInput(): DensityInput {
  const id = (n: number) => `00000000-0000-4000-8000-${String(800000000000 + n).padStart(12, "0")}`;
  const topic = { id: id(999), name: "Aprendizagem e retenção", colourIndex: 0 };
  const notes = Array.from({ length: 17 }, (_, k) => ({
    id: id(k),
    title: `Nota ${k + 1}`,
    topicId: topic.id,
    degree: 0
  }));
  const relations: DensityInput["relations"][number][] = [];
  for (let k = 0; relations.length < 19; k += 1) {
    const a = k % 12;
    const b = (k * 5 + 3) % 12;
    if (a !== b)
      relations.push({
        id: id(5000 + relations.length),
        from: notes[a]!.id,
        to: notes[b]!.id,
        kind: "extends",
        suggested: true
      });
  }
  for (const relation of relations)
    for (const end of [relation.from, relation.to]) {
      const note = notes.find((entry) => entry.id === end)!;
      note.degree += 1;
    }
  return { variant: "flat", topics: [topic], notes, relations, hubs: [], total: notes.length };
}

function picture(which: "sample" | "dense" | "flat", frame: { width: number; height: number }) {
  const t = createTranslator("pt-BR");
  const { result, scopeId } =
    which === "dense"
      ? { ...toBranchResult(denseClusterInput("pt-BR"), "pt-BR"), scopeId: densityScopeId }
      : which === "flat"
        ? { ...toBranchResult(flatInput(), "pt-BR"), scopeId: densityScopeId }
        : { result: sampleBranch(), scopeId: branchTopics.fermentation };
  const model = buildBranchModel(result, {
    scope: { kind: "topic", id: scopeId },
    colourDepth: 1,
    t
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
  const hasTopics = model.groups.length >= 2;
  const discs = hasTopics
    ? layoutTopics(
        model.groups.map((group) => ({ id: group.id, notes: group.notes })),
        model.superEdges.map((edge) => ({ a: edge.a, b: edge.b, weight: edge.weight }))
      )
    : [{ id: "", x: 0, y: 0, r: unitDisc.max }];
  const widest = Math.max(...model.nodes.map((node) => node.size));
  let apart = 0;
  let screen: { x: number; y: number; r: number; group: string | null }[] = [];
  for (let pass = 0; pass < 4; pass += 1) {
    const gathered = gatherNotes({
      ids: notes,
      groupOf: (id) => (hasTopics ? (byId.get(id)?.groupId ?? null) : ""),
      positions: physics.positions(),
      discs,
      unit,
      apart,
      isolated: (id) => byId.get(id)?.degree === 0
    });
    const shaped = shapeToFrame(gathered, frame);
    const points = notes.map((id, position) => ({
      id,
      x: shaped[position * 2]!,
      y: shaped[position * 2 + 1]!,
      r: byId.get(id)!.size,
      group: byId.get(id)!.groupId
    }));
    const titles = new Map(model.groups.map((group) => [group.id, group.legendLabel]));
    const fit = planNotesFit({
      points,
      frame,
      base: baseMargins,
      textOf: (group) => (titles.get(group) ?? "").toLocaleUpperCase("pt-BR"),
      locale: "pt-BR",
      measure: tableMeasure,
      zones: controlZones(frame.width)
    });
    screen = points.map((point) => ({ ...applyFit(point, fit), r: point.r, group: point.group }));
    // The canvas's rule (`RelationsCanvas.tsx`, `fit`): gather again only while the scale asks for more.
    const need = (2 * (widest + branchConfig.dotDrawnExtra) + branchConfig.dotGapPx) / fit.scale;
    if (need <= apart * 1.0001 || pass === 3) break;
    apart = need * 1.03;
  }
  let least = Infinity;
  for (let i = 0; i < screen.length; i += 1)
    for (let j = i + 1; j < screen.length; j += 1) {
      const a = screen[i]!;
      const b = screen[j]!;
      if (a.group !== b.group) continue;
      const gap = Math.hypot(a.x - b.x, a.y - b.y) - (2 * Math.max(a.r, b.r) + 2);
      least = Math.min(least, gap);
    }
  const x0 = Math.min(...screen.map((p) => p.x - p.r));
  const x1 = Math.max(...screen.map((p) => p.x + p.r));
  const y0 = Math.min(...screen.map((p) => p.y - p.r));
  const y1 = Math.max(...screen.map((p) => p.y + p.r));
  const shorter = Math.min(frame.width, frame.height);
  return {
    least,
    minCentre: Math.min(
      ...screen.flatMap((a, i) =>
        screen
          .slice(i + 1)
          .flatMap((b) => (a.group === b.group ? [Math.hypot(a.x - b.x, a.y - b.y)] : []))
      )
    ),
    fill: Math.min(x1 - x0, y1 - y0) / shorter
  };
}

describe("the fixture screens' notes view on the screen (T233 round 4, Q4)", () => {
  for (const which of ["sample", "dense", "flat"] as const)
    for (const frame of frames)
      it(`keeps the dots of ${which} apart and fills the ${frame.name} frame`, () => {
        const measured = picture(which, frame);
        expect(measured.least).toBeGreaterThanOrEqual(-0.01);
        // The dots alone (the names stand outside them and take the rest): 0.69 at 960, 0.80 at 1440.
        expect(measured.fill).toBeGreaterThan(0.65);
      });
});
