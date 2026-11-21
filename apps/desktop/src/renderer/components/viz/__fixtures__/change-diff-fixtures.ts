import type { ChangeSetSummary, ChangesDiff, TopicDiffFlow, TopicDiffNode } from "@app/domain";

import { vizId } from "./neighbourhood-fixtures";

/**
 * Synthetic `changes.diff` answers of the topic kind for the alluvial (T215) and its table twin:
 * no real library content, deterministic, every value inside the contract (`ChangesDiffSchema`) and
 * holding its invariants (checked by `viz-fixtures.test.ts`): flows sorted by items then `from` then
 * `to`, no flow from a topic to itself, and for every listed topic the items in minus the items out
 * equal `itemsAfter - itemsBefore`. T201 owns the named density variants built on these.
 */
export type TopicDiff = Extract<ChangesDiff, { kind: "topic" }>;

export const diffTopic = {
  root: vizId(9100),
  memory: vizId(9101),
  models: vizId(9102),
  spacing: vizId(9103),
  language: vizId(9104),
  consolidation: vizId(9105),
  misc: vizId(9106),
  attention: vizId(9107)
} as const;

const summary: ChangeSetSummary = {
  kind: "topic",
  id: vizId(9900),
  titleKey: "topics.changeSets.rebalance",
  titleParams: {},
  risk: "medium",
  status: "pending_review",
  origin: "rebalance",
  subjectId: null,
  jobId: null,
  at: "2026-11-20T21:30:00.000Z",
  undoneAt: null,
  undo: "unavailable"
};

/** A topic that stands where it stood and keeps its name, with nothing moved. */
function standing(
  id: string,
  parent: string | null,
  title: string | null,
  extra: Partial<TopicDiffNode> = {}
): TopicDiffNode {
  return {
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
  };
}

/**
 * A regrouping of "Memória e aprendizagem": "Modelos" gives nine notes and "Repetição" six to the new
 * "Consolidação"; the retired "Diversos" gives three to "Linguagem" and two to "Modelos"; four notes
 * enter the tree in "Repetição", which is renamed "Repetição espaçada"; one note leaves the tree
 * from "Linguagem". Before: Modelos 26, Repetição 14, Linguagem 16, Diversos 5, Atenção 18 (not
 * touched). After: 19, 12, 18, 0, 15 for Consolidação. 32 notes get a new path, each once: the 24
 * moved or placed, and the 8 that stay in the renamed "Repetição espaçada"; "Memória" counts 29 of
 * them (its subtree) and the root all 32.
 *
 * `includeSiblings` lists "Atenção" beside the changed topics as a `context` node with equal
 * counts, as the read does for the alluvial's stay blocks.
 */
export function regroupingDiff(options: { includeSiblings?: boolean } = {}): TopicDiff {
  const nodes: TopicDiffNode[] = [
    standing(diffTopic.root, null, null, { itemsBefore: 0, itemsAfter: 0, pathChanged: 32 }),
    standing(diffTopic.memory, diffTopic.root, "Memória e aprendizagem", { pathChanged: 29 }),
    standing(diffTopic.models, diffTopic.memory, "Modelos da curva", {
      change: "items",
      itemsIn: 2,
      itemsOut: 9,
      itemsBefore: 26,
      itemsAfter: 19,
      pathChanged: 2
    }),
    standing(diffTopic.language, diffTopic.root, "Linguagem", {
      change: "items",
      itemsIn: 3,
      itemsOut: 1,
      itemsBefore: 16,
      itemsAfter: 18,
      pathChanged: 3
    }),
    {
      ...standing(diffTopic.consolidation, diffTopic.memory, "Consolidação"),
      change: "added",
      existedBefore: false,
      parentBefore: null,
      titleBefore: null,
      itemsIn: 15,
      itemsOut: 0,
      itemsBefore: 0,
      itemsAfter: 15,
      pathChanged: 15
    },
    {
      ...standing(diffTopic.spacing, diffTopic.memory, "Repetição espaçada"),
      change: "renamed",
      titleBefore: "Repetição",
      itemsIn: 4,
      itemsOut: 6,
      itemsBefore: 14,
      itemsAfter: 12,
      pathChanged: 12
    },
    {
      ...standing(diffTopic.misc, diffTopic.root, "Diversos"),
      change: "removed",
      existsAfter: false,
      parentAfter: null,
      titleAfter: null,
      itemsIn: 0,
      itemsOut: 5,
      itemsBefore: 5,
      itemsAfter: 0,
      pathChanged: 0
    },
    ...(options.includeSiblings
      ? [
          standing(diffTopic.attention, diffTopic.memory, "Atenção", {
            itemsBefore: 18,
            itemsAfter: 18
          })
        ]
      : [])
  ];
  const flows: TopicDiffFlow[] = [
    { from: diffTopic.models, to: diffTopic.consolidation, items: 9 },
    { from: diffTopic.spacing, to: diffTopic.consolidation, items: 6 },
    { from: null, to: diffTopic.spacing, items: 4 },
    { from: diffTopic.misc, to: diffTopic.language, items: 3 },
    { from: diffTopic.misc, to: diffTopic.models, items: 2 },
    { from: diffTopic.language, to: null, items: 1 }
  ];
  return {
    kind: "topic",
    summary,
    nodes: orderLikeTheRead(nodes),
    hidden: 0,
    flows,
    flowsHidden: 0
  };
}

/**
 * "Memória e aprendizagem" renamed and nothing moved: no flow, equal counts everywhere, and the
 * notes below the renamed topic (Modelos 26, Repetição 14, Atenção 18) are the ones with a new path.
 */
export function renameDiff(options: { includeSiblings?: boolean } = {}): TopicDiff {
  const nodes: TopicDiffNode[] = [
    standing(diffTopic.root, null, null, { pathChanged: 58 }),
    {
      ...standing(diffTopic.memory, diffTopic.root, "Memória e cognição"),
      change: "renamed",
      titleBefore: "Memória e aprendizagem",
      pathChanged: 58
    },
    ...(options.includeSiblings
      ? [
          standing(diffTopic.language, diffTopic.root, "Linguagem", {
            itemsBefore: 16,
            itemsAfter: 16
          })
        ]
      : [])
  ];
  return {
    kind: "topic",
    summary,
    nodes: orderLikeTheRead(nodes),
    hidden: 0,
    flows: [],
    flowsHidden: 0
  };
}

/**
 * The most the read answers: 400 pairs listed, the items of the pairs beyond them counted in
 * `flowsHidden`. Twenty source topics and twenty-one target topics, each source to each target
 * with one item, 400 of the 420 pairs; no topic hangs from another, so the nodes are the root and
 * 41 flat topics (the unlisted pairs' 20 items are the hidden ones).
 */
export function cappedFlowsDiff(): TopicDiff {
  const sources = Array.from({ length: 20 }, (_, n) => vizId(9200 + n));
  const targets = Array.from({ length: 21 }, (_, n) => vizId(9300 + n));
  const pairs: TopicDiffFlow[] = [];
  for (const from of sources) for (const to of targets) pairs.push({ from, to, items: 1 });
  const flows = pairs
    .sort((a, b) => (a.from! < b.from! ? -1 : a.from! > b.from! ? 1 : a.to! < b.to! ? -1 : 1))
    .slice(0, 400);
  const out = (id: string) => flows.filter((flow) => flow.from === id).length;
  const into = (id: string) => flows.filter((flow) => flow.to === id).length;
  const nodes: TopicDiffNode[] = [
    standing(diffTopic.root, null, null),
    ...sources.map((id, n) =>
      standing(id, diffTopic.root, `Origem ${n + 1}`, {
        change: "items",
        itemsOut: out(id),
        itemsBefore: out(id) + 5,
        itemsAfter: 5
      })
    ),
    ...targets.map((id, n) =>
      standing(id, diffTopic.root, `Destino ${n + 1}`, {
        change: "items",
        itemsIn: into(id),
        itemsBefore: 3,
        itemsAfter: 3 + into(id),
        pathChanged: into(id)
      })
    )
  ];
  nodes[0] = { ...nodes[0]!, pathChanged: 400 };
  return {
    kind: "topic",
    summary,
    nodes: orderLikeTheRead(nodes),
    hidden: 0,
    flows,
    flowsHidden: 20
  };
}

const rank: Record<TopicDiffNode["change"], number> = {
  added: 0,
  removed: 1,
  moved: 2,
  renamed: 3,
  changed: 4,
  items: 5,
  context: 6
};

/** The order the read lists nodes in: the shallowest first, then by change, items moved and ID. */
function orderLikeTheRead(nodes: TopicDiffNode[]): TopicDiffNode[] {
  const depth = new Map<string, number>();
  const parents = new Map(nodes.map((node) => [node.id, node.parentAfter ?? node.parentBefore]));
  const depthOf = (id: string): number => {
    const known = depth.get(id);
    if (known !== undefined) return known;
    const parent = parents.get(id);
    const value = parent ? depthOf(parent) + 1 : 0;
    depth.set(id, value);
    return value;
  };
  return [...nodes].sort(
    (a, b) =>
      depthOf(a.id) - depthOf(b.id) ||
      rank[a.change] - rank[b.change] ||
      b.itemsIn + b.itemsOut - (a.itemsIn + a.itemsOut) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}
