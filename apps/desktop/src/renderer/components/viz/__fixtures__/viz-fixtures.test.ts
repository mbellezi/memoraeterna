import { describe, expect, it } from "vitest";

import {
  ChangesDiffSchema,
  ObjectNeighborhoodSchema,
  changeSetReadLimits,
  topicReadLimits
} from "@app/domain";

import {
  cappedFlowsDiff,
  clampedCountDiff,
  deepPlaceNeighbourhood,
  legacyEdgeNeighbourhood,
  unnamedTopicDiff,
  unnamedTopicNeighbourhood,
  type TopicDiff
} from "./contract-edge-fixtures";
import { toTopicDiff, type DiffFixtureInput } from "./diff-fixtures";
import { nameId, topicIdOfPath } from "./id-fixtures";
import { toObjectNeighborhood, type NeighboursFixtureInput } from "./neighbours-fixtures";

// The adapters and edge cases of the dial, the branch lens and the alluvial hold the contracts
// they were written for. The harness's whole library (`neighbours-*`, `panel-*`, `diff-*`) is run
// through them by `scripts/screens/fixtures/contract.test.ts`; here a small input of the same shape
// proves each rule, and every edge case parses.
const library: NeighboursFixtureInput = {
  variant: "neighbours-test",
  center: {
    id: "00000000-0000-4000-8000-000000001000",
    title: "A medida de savings estima a reaprendizagem",
    path: ["Memória e aprendizagem", "Modelos", "Medida de savings"]
  },
  neighbours: [
    ["supports", "high", false, "2026-11-03"],
    ["extends", "medium", true, null],
    ["exampleOf", "low", false, null],
    ["dependsOn", "high", false, null],
    ["related", "medium", false, null],
    ["contradicts", "low", true, null]
  ].map(([kind, band, suggested, keptOn], index) => ({
    id: `00000000-0000-4000-8000-${String(1001 + index).padStart(12, "0")}`,
    kind: kind as "supports",
    title: `Nota ${index}`,
    band: band as "high",
    path: ["Memória e aprendizagem", index % 2 === 0 ? "Modelos" : "Repetição espaçada"],
    suggested: suggested as boolean,
    confidencePercent: null,
    keptOn: keptOn as string | null,
    quote: null
  })),
  total: 6
};

describe("the neighbours adapter", () => {
  it("answers the contract, the same twice, with the focus first and a canonical pair on every edge", () => {
    const answer = ObjectNeighborhoodSchema.parse(toObjectNeighborhood(library));
    expect(toObjectNeighborhood(library)).toEqual(answer);
    expect(answer.nodes).toHaveLength(7);
    expect(answer.nodes[0]?.id).toBe(library.center.id);
    for (const edge of answer.edges) expect(edge.lo < edge.hi).toBe(true);
    expect(new Set(answer.edges.map((edge) => edge.id)).size).toBe(6);
    expect(answer).toMatchObject({ neighbourTotal: 6, truncated: false });
    expect(toObjectNeighborhood({ ...library, total: 57 })).toMatchObject({
      neighbourTotal: 57,
      truncated: true
    });
  });

  it("reads a suggestion as a suggestion with no direction yet, and a decided relation with the one it was given", () => {
    const answer = toObjectNeighborhood(library);
    const byTitle = (title: string) => {
      const id = answer.nodes.find((node) => node.title === title)!.id;
      return answer.edges.find((edge) => edge.lo === id || edge.hi === id)!;
    };
    expect(byTitle("Nota 0")).toMatchObject({
      state: "kept",
      band: "apply",
      confidence: "high",
      type: "supports"
    });
    expect(byTitle("Nota 1")).toMatchObject({
      state: "suggested",
      band: "suggest",
      direction: "unknown"
    });
    expect(byTitle("Nota 2")).toMatchObject({ state: "applied", type: "example_of" });
    // The focus has the lower id: the neighbour is the subject of "supports" (hi to lo); the focus
    // is the subject of "depends_on" (lo to hi); "related" and "contradicts" read both ways.
    expect(byTitle("Nota 0").direction).toBe("hi_to_lo");
    expect(byTitle("Nota 3").direction).toBe("lo_to_hi");
    expect(byTitle("Nota 4").direction).toBe("symmetric");
    expect(byTitle("Nota 5").direction).toBe("symmetric");
  });

  it("places a note by its path: one id for one path, the area first and the topic last", () => {
    const answer = toObjectNeighborhood(library);
    const [first, second] = [answer.nodes[1]!.place!, answer.nodes[2]!.place!];
    expect(first.areaId).toBe(second.areaId);
    expect(first.areaId).toBe(topicIdOfPath(["Memória e aprendizagem"]));
    expect(first.topicId).not.toBe(second.topicId);
    expect(first.pathIds[0]).toBe(first.areaId);
    expect(first.pathIds.at(-1)).toBe(first.topicId);
    expect(
      toObjectNeighborhood({ ...library, neighbours: [{ ...library.neighbours[0]!, path: [] }] })
        .nodes[1]?.place
    ).toBeNull();
  });
});

describe("the neighbourhood edge cases", () => {
  it("holds a deep place whole, an unnamed topic and a legacy edge", () => {
    const deep = ObjectNeighborhoodSchema.parse(deepPlaceNeighbourhood(library, 12));
    expect(deep.nodes[1]?.place?.pathIds).toHaveLength(12);
    expect(
      deepPlaceNeighbourhood(library, topicReadLimits.depthCeiling).nodes[1]?.place?.pathIds
    ).toHaveLength(16);
    // The focus beside the deep neighbour keeps its own place.
    expect(deep.nodes[0]?.place?.pathIds).toHaveLength(3);

    const unnamed = ObjectNeighborhoodSchema.parse(unnamedTopicNeighbourhood(library));
    expect(unnamed.nodes.some((node) => node.place && node.place.topicTitle === null)).toBe(true);
    for (const node of unnamed.nodes) if (node.place) expect(node.place.areaTitle).not.toBeNull();

    const legacy = ObjectNeighborhoodSchema.parse(legacyEdgeNeighbourhood(library));
    expect(
      legacy.edges.filter((edge) => edge.band === null && edge.confidence === "unknown")
    ).toHaveLength(1);
    expect(legacy.edges.find((edge) => edge.band === null)).toMatchObject({
      state: "applied",
      direction: "unknown"
    });
  });
});

const small: DiffFixtureInput = {
  variant: "diff-test",
  scope: "Memória e aprendizagem",
  before: [
    { id: "a", name: "Modelos", notes: 10, tag: null },
    { id: "b", name: "Repetição", notes: 6, tag: null },
    { id: "c", name: "Diversos", notes: 3, tag: null }
  ],
  after: [
    { id: "a", name: "Modelos", notes: 8, tag: null },
    { id: "b2", name: "Repetição espaçada", notes: 9, tag: "renamed" },
    { id: "n", name: "Retenção", tag: "new", notes: 2 }
  ],
  flows: [
    { from: "a", to: "a", notes: 8, moved: false },
    { from: "a", to: "n", notes: 2, moved: true },
    { from: "b", to: "b2", notes: 6, moved: false },
    { from: "c", to: "b2", notes: 3, moved: true }
  ]
};

/** The invariant of the read: in minus out is after minus before, on every listed topic. */
function flowInvariant(diff: TopicDiff): void {
  for (const node of diff.nodes) {
    const into = diff.flows.filter((flow) => flow.to === node.id);
    const out = diff.flows.filter((flow) => flow.from === node.id);
    const net =
      into.reduce((sum, flow) => sum + flow.items, 0) -
      out.reduce((sum, flow) => sum + flow.items, 0);
    expect(node.itemsAfter - node.itemsBefore, node.titleAfter ?? node.titleBefore ?? node.id).toBe(
      net
    );
  }
}

describe("the diff adapter", () => {
  const diff = toTopicDiff(small);
  const byTitle = (title: string) =>
    diff.nodes.find((node) => node.titleAfter === title || node.titleBefore === title)!;

  it("answers the contract, the same twice, and holds the flow invariant", () => {
    expect(ChangesDiffSchema.parse(diff)).toEqual(diff);
    expect(toTopicDiff(small)).toEqual(diff);
    flowInvariant(diff);
  });

  it("keeps a renamed topic's id with its two titles, and reads stay flows as counts, not flows", () => {
    const renamed = byTitle("Repetição espaçada");
    expect(renamed).toMatchObject({
      change: "renamed",
      titleBefore: "Repetição",
      titleAfter: "Repetição espaçada",
      existedBefore: true,
      existsAfter: true,
      itemsBefore: 6,
      itemsAfter: 9,
      pathChanged: 9
    });
    // Only the moved flows are flows: a stay and a rename's own flow are the counts.
    expect(diff.flows).toEqual([
      { from: byTitle("Diversos").id, to: renamed.id, items: 3 },
      { from: byTitle("Modelos").id, to: byTitle("Retenção").id, items: 2 }
    ]);
    expect(byTitle("Modelos")).toMatchObject({
      change: "items",
      itemsBefore: 10,
      itemsAfter: 8,
      itemsOut: 2
    });
  });

  it("marks a new topic as added and one that leaves as removed, under one scope that hangs from a root", () => {
    expect(byTitle("Retenção")).toMatchObject({
      change: "added",
      existedBefore: false,
      itemsBefore: 0,
      itemsAfter: 2
    });
    expect(byTitle("Diversos")).toMatchObject({
      change: "removed",
      existsAfter: false,
      itemsAfter: 0
    });
    const scope = byTitle("Memória e aprendizagem");
    expect(scope.change).toBe("context");
    expect(diff.nodes[0]?.parentAfter).toBeNull();
    expect(diff.nodes[1]?.id).toBe(scope.id);
    // The scope and the root count the notes of the subtree whose path changes, once.
    expect(scope.pathChanged).toBe(2 + 9);
    expect(diff.nodes[0]?.pathChanged).toBe(scope.pathChanged);
  });
});

describe("the diff edge cases", () => {
  it("parse through the contract", () => {
    for (const diff of [cappedFlowsDiff(), clampedCountDiff(), unnamedTopicDiff()])
      expect(ChangesDiffSchema.parse(diff)).toEqual(diff);
  });

  it("list 400 flows with the rest counted, from counts that come from every pair; the invariant is exempt there", () => {
    const capped = cappedFlowsDiff();
    expect(capped.flows).toHaveLength(changeSetReadLimits.diffFlowsMax);
    expect(capped.flowsHidden).toBe(20);
    expect(capped.nodes.length).toBeLessThanOrEqual(changeSetReadLimits.diffNodesMax);
    // The node counts are the sum over all 420 pairs: the listed flows cover 400 of them, so the
    // invariant fails on exactly the topics that have a pair left out, and holds where none is.
    const broken = capped.nodes.filter((node) => {
      const into = capped.flows.filter((flow) => flow.to === node.id).length;
      const out = capped.flows.filter((flow) => flow.from === node.id).length;
      return node.itemsAfter - node.itemsBefore !== into - out;
    });
    expect(broken.length).toBeGreaterThan(0);
    expect(capped.flowsHidden).toBeGreaterThan(0);
    // The invariant is exempt only while flows are hidden or a count is held at zero.
    for (const diff of [clampedCountDiff(), unnamedTopicDiff(), toTopicDiff(small)]) {
      if (diff.flowsHidden === 0 && !diff.countsClamped) flowInvariant(diff);
    }
  });

  it("hold a clamped count and an unnamed topic", () => {
    const clamped = clampedCountDiff();
    expect(clamped.countsClamped).toBe(true);
    const target = clamped.nodes.find((node) => node.itemsIn === 1)!;
    // One note flowed in, yet after minus before is 0: the count was held at zero.
    expect(target.itemsAfter - target.itemsBefore).toBe(0);
    const unnamed = unnamedTopicDiff().nodes.find((node) => node.change === "added")!;
    expect(unnamed).toMatchObject({ titleBefore: null, titleAfter: null, existsAfter: true });
    expect(nameId("a")).not.toBe(nameId("b"));
  });
});
