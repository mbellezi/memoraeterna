import { describe, expect, it } from "vitest";

import {
  ChangesDiffSchema,
  ObjectNeighborhoodSchema,
  changeSetReadLimits,
  objectNeighborhoodLimits,
  topicReadLimits
} from "@app/domain";

import {
  cappedFlowsDiff,
  regroupingDiff,
  renameDiff,
  type TopicDiff
} from "./change-diff-fixtures";
import {
  neighbourhood11,
  neighbourhood40,
  neighbourhood57,
  neighbourhoodAlone,
  neighbourhoodDepth2,
  neighbourhoodFixture,
  vizRelationTypes
} from "./neighbourhood-fixtures";

// The fixtures of the dial, the branch lens and the alluvial stand inside the contract they were
// written for: the schemas parse them and the invariants the reads promise hold on them.
describe("the neighbourhood fixtures", () => {
  const answers = {
    alone: neighbourhoodAlone(),
    eleven: neighbourhood11(),
    forty: neighbourhood40(),
    fiftySeven: neighbourhood57(),
    depthTwo: neighbourhoodDepth2()
  };

  it("parse through the contract and are the same twice", () => {
    for (const [name, answer] of Object.entries(answers)) {
      expect(ObjectNeighborhoodSchema.parse(answer), name).toEqual(answer);
    }
    expect(neighbourhood11()).toEqual(neighbourhood11());
    expect(neighbourhoodFixture({ neighbours: 99 }).nodes).toHaveLength(
      objectNeighborhoodLimits.nodes
    );
  });

  it("hold the focus first, canonical pairs, edges among their own nodes and the count the dial writes", () => {
    for (const [name, answer] of Object.entries(answers)) {
      expect(answer.nodes[0]?.id, name).toBe(answer.focus);
      expect(answer.nodes[0]?.depth).toBe(0);
      const ids = new Set(answer.nodes.map((node) => node.id));
      expect(ids.size).toBe(answer.nodes.length);
      for (const edge of answer.edges) {
        expect(edge.lo < edge.hi).toBe(true);
        expect(ids.has(edge.lo) && ids.has(edge.hi)).toBe(true);
      }
      expect(new Set(answer.edges.map((edge) => edge.id)).size).toBe(answer.edges.length);
    }
    expect(answers.alone.nodes).toHaveLength(1);
    expect(answers.alone.edges).toEqual([]);
    expect(answers.eleven.nodes).toHaveLength(12);
    expect(answers.forty.nodes).toHaveLength(41);
    expect(answers.fiftySeven).toMatchObject({ neighbourTotal: 57, truncated: true });
    expect(answers.forty).toMatchObject({ neighbourTotal: 40, truncated: false });
    expect(answers.depthTwo.nodes.some((node) => node.depth === 2)).toBe(true);
  });

  it("show every confidence word, state, kind and place the dial draws, and a legacy row", () => {
    const edges = answers.forty.edges;
    expect(new Set(edges.map((edge) => edge.confidence))).toEqual(
      new Set(["high", "medium", "low", "unknown"])
    );
    expect(new Set(edges.map((edge) => edge.state))).toEqual(
      new Set(["applied", "kept", "suggested"])
    );
    expect(new Set(edges.map((edge) => edge.type))).toEqual(new Set(vizRelationTypes));
    expect(new Set(edges.map((edge) => edge.direction))).toEqual(
      new Set(["lo_to_hi", "hi_to_lo", "symmetric", "unknown"])
    );
    // A row from before migration 0056: applied, no band, no probability, so no confidence.
    expect(
      edges.some(
        (edge) => edge.band === null && edge.state === "applied" && edge.confidence === "unknown"
      )
    ).toBe(true);
    // A suggestion has the suggest band; a decided relation never does.
    for (const edge of edges) expect(edge.state === "suggested").toBe(edge.band === "suggest");
    const places = answers.forty.nodes.map((node) => node.place);
    expect(places.some((place) => place === null)).toBe(true);
    expect(places.some((place) => place?.topicTitle === null)).toBe(true);
    for (const place of places) {
      if (!place) continue;
      expect(place.pathIds[0]).toBe(place.areaId);
      expect(place.pathIds.at(-1)).toBe(place.topicId);
      expect(place.pathIds.length).toBeLessThanOrEqual(topicReadLimits.shapeDepthMax);
    }
  });
});

describe("the change-set diff fixtures", () => {
  const diffs: Record<string, TopicDiff> = {
    regrouping: regroupingDiff(),
    regroupingWide: regroupingDiff({ includeSiblings: true }),
    rename: renameDiff(),
    renameWide: renameDiff({ includeSiblings: true }),
    capped: cappedFlowsDiff()
  };

  it("parse through the contract", () => {
    for (const [name, diff] of Object.entries(diffs))
      expect(ChangesDiffSchema.parse(diff), name).toEqual(diff);
  });

  it("hold the flow invariant on every listed topic: in minus out is itemsAfter minus itemsBefore", () => {
    for (const [name, diff] of Object.entries(diffs))
      for (const node of diff.nodes) {
        const into = diff.flows.filter((flow) => flow.to === node.id);
        const out = diff.flows.filter((flow) => flow.from === node.id);
        const net =
          into.reduce((sum, flow) => sum + flow.items, 0) -
          out.reduce((sum, flow) => sum + flow.items, 0);
        expect(node.itemsAfter - node.itemsBefore, `${name} ${node.titleAfter ?? node.id}`).toBe(
          net
        );
        expect(node.itemsIn).toBeGreaterThanOrEqual(0);
      }
  });

  it("list the flows sorted, none from a topic to itself, within the cap", () => {
    for (const [name, diff] of Object.entries(diffs)) {
      expect(diff.flows.length, name).toBeLessThanOrEqual(changeSetReadLimits.diffFlowsMax);
      const sorted = [...diff.flows].sort(
        (a, b) =>
          b.items - a.items ||
          (a.from ?? "").localeCompare(b.from ?? "") ||
          (a.to ?? "").localeCompare(b.to ?? "")
      );
      expect(diff.flows, name).toEqual(sorted);
      for (const flow of diff.flows) expect(flow.from).not.toBe(flow.to);
    }
    expect(diffs.capped!.flows).toHaveLength(changeSetReadLimits.diffFlowsMax);
    expect(diffs.capped!.flowsHidden).toBe(20);
    expect(diffs.rename!.flows).toEqual([]);
  });

  it("list ancestors before what hangs from them, and the siblings only when asked", () => {
    for (const [name, diff] of Object.entries(diffs)) {
      const seen = new Set<string>();
      for (const node of diff.nodes) {
        const parent = node.parentAfter ?? node.parentBefore;
        if (parent && node.change !== "removed") expect(seen.has(parent), `${name}`).toBe(true);
        seen.add(node.id);
      }
      expect(diff.nodes.length).toBeLessThanOrEqual(changeSetReadLimits.diffNodesMax);
    }
    const stay = diffs.regroupingWide!.nodes.filter(
      (node) =>
        node.change === "context" && node.itemsBefore === node.itemsAfter && node.itemsBefore > 0
    );
    expect(stay.map((node) => node.titleAfter)).toEqual(["Atenção"]);
    expect(diffs.regrouping!.nodes.some((node) => node.titleAfter === "Atenção")).toBe(false);
    expect(diffs.regroupingWide!.nodes).toHaveLength(diffs.regrouping!.nodes.length + 1);
  });

  it("count each subtree's changed paths without counting a note below two changed topics twice", () => {
    const root = diffs.regrouping!.nodes[0]!;
    expect(root.pathChanged).toBe(32);
    // The root counts what Memória (29) and Linguagem (3) count, nothing more.
    const memory = diffs.regrouping!.nodes.find(
      (node) => node.titleAfter === "Memória e aprendizagem"
    );
    const language = diffs.regrouping!.nodes.find((node) => node.titleAfter === "Linguagem");
    expect((memory?.pathChanged ?? 0) + (language?.pathChanged ?? 0)).toBe(root.pathChanged);
  });
});
