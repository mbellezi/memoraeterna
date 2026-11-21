import type { ChangeSetSummary, TopicDiffFlow, TopicDiffNode } from "@app/domain";
import type { ChangesDiff } from "@app/domain";

import { nameId } from "./fixture-ids";

/**
 * `toTopicDiff`: the harness's alluvial fixtures (`scripts/screens/fixtures/diff.ts`: `diff-6`,
 * `diff-12`) as the topic `changes.diff` answer the Inbox's fake `window.app` returns. The harness
 * draws blocks and flows; the contract has topics with counts and net flows:
 *
 *   - a block that stands before and after is one topic; a rename (the after block was another
 *     name, the flow to it is no move) keeps the topic's id with the two titles;
 *   - a flow that does not move its notes (a stay, or the rename's) is no flow: it becomes the
 *     before and after counts of its topic; only the moved flows are `flows`;
 *   - a block that is new exists only after, one that leaves only before;
 *   - the blocks hang from one scope topic (the area or areas the proposal reorganises) under a
 *     root, both `context`; a block nothing happens to is a `context` node with equal counts.
 *
 * The renderer does not import from `scripts/`, so the input types are structural copies of the
 * harness's `DiffFixture`; `scripts/screens/fixtures/contract.test.ts` passes the harness's values.
 */
export interface DiffBlockInput {
  id: string;
  name: string;
  notes: number;
  tag: "new" | "renamed" | null;
}

export interface DiffFlowInput {
  from: string;
  to: string;
  notes: number;
  moved: boolean;
}

export interface DiffFixtureInput {
  variant: string;
  scope: string;
  before: readonly DiffBlockInput[];
  after: readonly DiffBlockInput[];
  flows: readonly DiffFlowInput[];
}

export const fixtureDiffSummary: ChangeSetSummary = {
  kind: "topic",
  id: nameId("diff-summary"),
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

type TopicDiff = Extract<ChangesDiff, { kind: "topic" }>;

export function toTopicDiff(input: DiffFixtureInput): TopicDiff {
  const topicOf = (side: "before" | "after", block: string) =>
    nameId(`${input.variant}:${side}:${block}`);
  const rootId = nameId(`${input.variant}:root`);
  const scopeId = nameId(`${input.variant}:scope`);
  // The topic an after block is: the one it was renamed from, else the same block id, else a new one.
  const renamedFrom = new Map<string, string>();
  for (const flow of input.flows)
    if (!flow.moved && flow.from !== flow.to && input.after.some((block) => block.id === flow.to))
      renamedFrom.set(flow.to, flow.from);
  const beforeIds = new Set(input.before.map((block) => block.id));
  const topicOfAfter = (block: string): string => {
    const from = renamedFrom.get(block);
    if (from !== undefined) return topicOf("before", from);
    return beforeIds.has(block) ? topicOf("before", block) : topicOf("after", block);
  };
  const topicOfBefore = (block: string): string => topicOf("before", block);

  const moves = input.flows.filter((flow) => flow.moved);
  const flows: TopicDiffFlow[] = moves
    .map((flow) => ({
      from: topicOfBefore(flow.from),
      to: topicOfAfter(flow.to),
      items: flow.notes
    }))
    .sort(
      (a, b) =>
        b.items - a.items ||
        (a.from ?? "").localeCompare(b.from ?? "") ||
        (a.to ?? "").localeCompare(b.to ?? "")
    );
  const movedInto = new Map<string, number>();
  const movedOutOf = new Map<string, number>();
  for (const flow of flows) {
    movedInto.set(flow.to!, (movedInto.get(flow.to!) ?? 0) + flow.items);
    movedOutOf.set(flow.from!, (movedOutOf.get(flow.from!) ?? 0) + flow.items);
  }

  const topics = new Map<
    string,
    { before: DiffBlockInput | undefined; after: DiffBlockInput | undefined }
  >();
  for (const block of input.before)
    topics.set(topicOfBefore(block.id), { before: block, after: undefined });
  for (const block of input.after) {
    const id = topicOfAfter(block.id);
    topics.set(id, { before: topics.get(id)?.before, after: block });
  }

  const nodes: TopicDiffNode[] = [...topics.entries()].map(([id, sides]) => {
    const { before, after } = sides;
    const renamed = before !== undefined && after !== undefined && before.name !== after.name;
    const itemsIn = movedInto.get(id) ?? 0;
    const itemsOut = movedOutOf.get(id) ?? 0;
    const change: TopicDiffNode["change"] =
      before === undefined
        ? "added"
        : after === undefined
          ? "removed"
          : renamed
            ? "renamed"
            : itemsIn + itemsOut > 0
              ? "items"
              : "context";
    return {
      id,
      change,
      existedBefore: before !== undefined,
      existsAfter: after !== undefined,
      parentBefore: before ? scopeId : null,
      parentAfter: after ? scopeId : null,
      titleBefore: before?.name ?? null,
      titleAfter: after?.name ?? null,
      itemsIn,
      itemsOut,
      itemsBefore: before?.notes ?? 0,
      itemsAfter: after?.notes ?? 0,
      // Notes with a new path: all of a renamed topic's, otherwise the ones that moved in.
      pathChanged: renamed ? (after?.notes ?? 0) : itemsIn
    };
  });
  const scopePath = nodes.reduce((sum, node) => sum + node.pathChanged, 0);
  const hanging: TopicDiffNode[] = [
    {
      id: rootId,
      change: "context",
      existedBefore: true,
      existsAfter: true,
      parentBefore: null,
      parentAfter: null,
      titleBefore: null,
      titleAfter: null,
      itemsIn: 0,
      itemsOut: 0,
      itemsBefore: 0,
      itemsAfter: 0,
      pathChanged: scopePath
    },
    {
      id: scopeId,
      change: "context",
      existedBefore: true,
      existsAfter: true,
      parentBefore: rootId,
      parentAfter: rootId,
      titleBefore: input.scope,
      titleAfter: input.scope,
      itemsIn: 0,
      itemsOut: 0,
      itemsBefore: 0,
      itemsAfter: 0,
      pathChanged: scopePath
    }
  ];
  const rank = { added: 0, removed: 1, moved: 2, renamed: 3, changed: 4, items: 5, context: 6 };
  return {
    kind: "topic",
    summary: fixtureDiffSummary,
    nodes: [
      ...hanging,
      ...nodes.sort(
        (a, b) =>
          rank[a.change] - rank[b.change] ||
          b.itemsIn + b.itemsOut - (a.itemsIn + a.itemsOut) ||
          (a.id < b.id ? -1 : 1)
      )
    ],
    hidden: 0,
    flows,
    flowsHidden: 0,
    countsClamped: false,
    siblingsHidden: { topics: 0, items: 0 }
  };
}
