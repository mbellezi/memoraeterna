import type { ChangesDiff, ObjectNeighborhood, TopicDiffFlow, TopicDiffNode } from "@app/domain";

import { fixtureDiffSummary } from "./diff-fixtures";
import { nameId } from "./id-fixtures";
import {
  placeOfPath,
  toObjectNeighborhood,
  type NeighboursFixtureInput
} from "./neighbours-fixtures";

/**
 * The contract's edge cases the harness's shared library does not hold (it reproduces the design
 * record's numbers; these reproduce what the reads can answer): a deep place, a legacy edge with no
 * probability, an unnamed topic, a capped flow list whose counts come from every pair, a clamped
 * count. Each takes the shared library's input (so the same notes draw) and changes only what it
 * names; T201 owns the named density variants built on these.
 */
export type TopicDiff = Extract<ChangesDiff, { kind: "topic" }>;

/** One neighbour, edited: the library's input with a deep path of `depth` levels (12 is a tree configured to 12). */
export function deepPlaceNeighbourhood(
  library: NeighboursFixtureInput,
  depth = 12
): ObjectNeighborhood {
  const path = Array.from({ length: depth }, (_, level) => `Nível ${level + 1}`);
  const answer = toObjectNeighborhood(library);
  const deep = answer.nodes[1];
  if (!deep) throw new Error("The library has no neighbour to place deep.");
  return {
    ...answer,
    nodes: answer.nodes.map((node) =>
      node.id === deep.id ? { ...node, place: placeOfPath(path) } : node
    )
  };
}

/** A topic that is not named yet: the neighbours' places end in an unnamed topic, their area still named. */
export function unnamedTopicNeighbourhood(library: NeighboursFixtureInput): ObjectNeighborhood {
  const answer = toObjectNeighborhood(library);
  return {
    ...answer,
    nodes: answer.nodes.map((node, index) => {
      const path = (index === 0 ? library.center.path : library.neighbours[index - 1]!.path) ?? [];
      return index % 2 === 1 && path.length > 1
        ? { ...node, place: placeOfPath(path, [path.length - 1]) }
        : node;
    })
  };
}

/** A relation from before migration 0056: applied, no band, no probability, so no confidence, no direction. */
export function legacyEdgeNeighbourhood(library: NeighboursFixtureInput): ObjectNeighborhood {
  const answer = toObjectNeighborhood(library);
  const first = answer.edges[0];
  if (!first) throw new Error("The library has no edge to make a legacy one.");
  return {
    ...answer,
    edges: answer.edges.map((edge) =>
      edge.id === first.id
        ? { ...edge, state: "applied", band: null, confidence: "unknown", direction: "unknown" }
        : edge
    )
  };
}

const node = (
  id: string,
  title: string,
  parent: string | null,
  extra: Partial<TopicDiffNode> = {}
): TopicDiffNode => ({
  id,
  change: "context",
  existedBefore: true,
  existsAfter: true,
  parentBefore: parent,
  parentAfter: parent,
  titleBefore: title,
  titleAfter: title,
  itemsIn: 0,
  itemsOut: 0,
  itemsBefore: 0,
  itemsAfter: 0,
  pathChanged: 0,
  ...extra
});

/**
 * The most the read lists: 400 (from, to) pairs of 20 source topics by 21 target topics, one note
 * each (420 pairs), and `flowsHidden` the 20 notes of the pairs left out. The nodes' counts come
 * from ALL 420 pairs, as the read's do, so the flow invariant does not hold on this fixture (it
 * holds only when `flowsHidden` is 0): the invariant test exempts it by name.
 */
export function cappedFlowsDiff(): TopicDiff {
  const root = nameId("capped:root");
  const sources = Array.from({ length: 20 }, (_, n) => nameId(`capped:source:${n}`));
  const targets = Array.from({ length: 21 }, (_, n) => nameId(`capped:target:${n}`));
  const all: TopicDiffFlow[] = [];
  for (const from of sources) for (const to of targets) all.push({ from, to, items: 1 });
  all.sort((a, b) => (a.from! < b.from! ? -1 : a.from! > b.from! ? 1 : a.to! < b.to! ? -1 : 1));
  const listed = all.slice(0, 400);
  const outOf = (id: string) => all.filter((flow) => flow.from === id).length;
  const into = (id: string) => all.filter((flow) => flow.to === id).length;
  return {
    kind: "topic",
    summary: fixtureDiffSummary,
    nodes: [
      node(root, "Área", null, { pathChanged: all.length }),
      ...sources.map((id, n) =>
        node(id, `Origem ${n + 1}`, root, {
          change: "items",
          itemsOut: outOf(id),
          itemsBefore: outOf(id) + 5,
          itemsAfter: 5
        })
      ),
      ...targets.map((id, n) =>
        node(id, `Destino ${n + 1}`, root, {
          change: "items",
          itemsIn: into(id),
          itemsBefore: 3,
          itemsAfter: 3 + into(id),
          pathChanged: into(id)
        })
      )
    ],
    hidden: 0,
    flows: listed,
    flowsHidden: all.length - listed.length,
    countsClamped: false,
    siblingsHidden: { topics: 0, items: 0 }
  };
}

/**
 * A count held at zero: a note placed by the change-set was deleted since, so the topic would have
 * had -1 notes before it. `countsClamped` says so, and the flow invariant does not hold there.
 */
export function clampedCountDiff(): TopicDiff {
  const root = nameId("clamped:root");
  const from = nameId("clamped:from");
  const to = nameId("clamped:to");
  return {
    kind: "topic",
    summary: fixtureDiffSummary,
    nodes: [
      node(root, "Área", null, { pathChanged: 1 }),
      node(from, "Origem", root, { change: "items", itemsOut: 1, itemsBefore: 4, itemsAfter: 3 }),
      node(to, "Destino", root, {
        change: "items",
        itemsIn: 1,
        itemsBefore: 0,
        itemsAfter: 0,
        pathChanged: 1
      })
    ],
    hidden: 0,
    flows: [{ from, to, items: 1 }],
    flowsHidden: 0,
    countsClamped: true,
    siblingsHidden: { topics: 0, items: 0 }
  };
}

/** A proposal that creates a topic with no name yet and places notes there: titles null on the after side. */
export function unnamedTopicDiff(): TopicDiff {
  const root = nameId("unnamed:root");
  const from = nameId("unnamed:from");
  const created = nameId("unnamed:created");
  return {
    kind: "topic",
    summary: fixtureDiffSummary,
    nodes: [
      node(root, "Área", null, { pathChanged: 6 }),
      node(created, "", root, {
        change: "added",
        existedBefore: false,
        parentBefore: null,
        titleBefore: null,
        titleAfter: null,
        itemsIn: 6,
        itemsBefore: 0,
        itemsAfter: 6,
        pathChanged: 6
      }),
      node(from, "Origem", root, { change: "items", itemsOut: 6, itemsBefore: 10, itemsAfter: 4 })
    ],
    hidden: 0,
    flows: [{ from, to: created, items: 6 }],
    flowsHidden: 0,
    countsClamped: false,
    siblingsHidden: { topics: 0, items: 0 }
  };
}
