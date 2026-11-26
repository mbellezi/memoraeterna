import type { TopicShape, TopicShapeNode, TopicShapeWarning } from "@app/domain";

import type { TopicHistorySeries } from "../../../../../../shared/ipc-topics-history";
import { fanOutLimits } from "../shape-model";

/**
 * `toArvoreFixture`: the harness's Árvore fixtures (`scripts/screens/fixtures/tree.ts`: `topics-30`,
 * `topics-300`, the record's `TREE30` and `TREE300`, and the synthetic `topics-1975`) as the reads
 * Map › Árvore makes: one `topics.shape` of the whole tree and the `topics.history` of its topics.
 * The renderer does not import from `scripts/`, so the input is a structural copy of the harness's
 * `TreeFixture` (the same fields); a screen module hands it the variant's data.
 *
 * - A node's `notes` are its items; its "notas diretas" child becomes its `directItems`; `deep`
 *   stands for nodes below it the record does not list: they are made here, splitting its notes.
 * - Growth is the record's subtree growth: a topic's own 7-day arrivals are its growth less its
 *   children's, laid one a day backwards from today, and a third of its own notes arrived earlier
 *   in the 90 days (so the sparkline rises), deterministically.
 * - Warnings follow the product rule (I3, the topic-tree configuration's fan-out band: outside
 *   `fanOut.min..max` soft, above `hardMax` hard), never the record's `warn` flags: the record's
 *   limit (6) is not the configuration's (12), and the renderer reads the limit from it (S5).
 * - `selected` is the selection the record's frame shows; where the person was is the `here` node,
 *   else the first child of the deepest node on the path (the 300 set's Medida de savings), else
 *   (the synthetic 1975 set, which has neither) the first subtopic of the busiest area's largest
 *   topic, so its hoisted view draws the path and "aqui".
 * - Made-up `deep` nodes stop at the third level (subtopics): the Árvore draws three.
 */
export interface TreeFixtureNode {
  id: string;
  name: string;
  notes: number;
  growth: number;
  direct: boolean;
  deep: number;
  onPath: boolean;
  selected: boolean;
  warn: boolean;
  here: boolean;
  children: TreeFixtureNode[];
}

export interface TreeFixtureInput {
  variant: string;
  areas: TreeFixtureNode[];
}

export interface ArvoreFixture {
  shape: TopicShape;
  /** Each topic's own arrivals over 90 days, oldest first (`topics.history` with days 90). */
  daily: ReadonlyMap<string, number[]>;
  /** The topic the record's frame shows selected, or null (the whole tree). */
  selectedId: string | null;
  /** Where the person was (the "aqui"), or null. */
  originId: string | null;
  /** Its title, for the zoom-out band. */
  originTitle: string | null;
}

const days = 90;
const rootId = "00000000-0000-4000-8000-00000000f000";
/** The made-up nodes below a `deep` node: their own id range, numbered in reading order. */
const deepId = (n: number) => `00000000-0000-4000-9000-${n.toString(16).padStart(12, "0")}`;

/** The day `index` days before today in a 90-day series (oldest first) as an ISO date. */
export function fixtureDay(index: number, today = "2026-11-21"): string {
  const at = new Date(`${today}T12:00:00Z`);
  at.setUTCDate(at.getUTCDate() - (days - 1 - index));
  return at.toISOString().slice(0, 10);
}

/** I3 on a node's fan-out (not the root's: the Areas band is its own rule): the warning code, or null. */
function fanOutCode(count: number): TopicShapeWarning["code"] | null {
  const fanOut = fanOutLimits;
  if (count === 0) return null;
  if (count > fanOut.hardMax) return "fan-out-above-hard-max";
  return count < fanOut.min || count > fanOut.max ? "fan-out-outside-range" : null;
}

const healthOf = (code: TopicShapeWarning["code"] | null): TopicShapeNode["health"] =>
  code === null ? "good" : code === "fan-out-above-hard-max" ? "violation" : "attention";

export function toArvoreFixture(fixture: TreeFixtureInput): ArvoreFixture {
  const nodes: TopicShapeNode[] = [];
  const daily = new Map<string, number[]>();
  const warnings: TopicShapeWarning[] = [];
  let selectedId: string | null = null;
  let here: TreeFixtureNode | null = null;
  let deepestPath: { node: TreeFixtureNode; depth: number } | null = null;
  let deepCounter = 0;

  const series = (own7: number, ownNotes: number): number[] => {
    const values = Array.from({ length: days }, () => 0);
    for (let n = 0; n < own7; n += 1) values[days - 1 - (n % 7)]! += 1;
    // A third of what is left arrived earlier in the window, spread over days 8-90.
    const earlier = Math.floor(Math.max(0, ownNotes - own7) / 3);
    for (let n = 0; n < earlier; n += 1) values[(n * 37) % (days - 7)]! += 1;
    return values;
  };

  const add = (node: TreeFixtureNode, parentId: string, depth: number): void => {
    const topics = node.children.filter((child) => !child.direct);
    const directs = node.children.filter((child) => child.direct);
    const directNotes = directs.reduce((sum, child) => sum + child.notes, 0);
    const childGrowth = topics.reduce((sum, child) => sum + child.growth, 0);
    const deepCount = topics.length === 0 && depth < 3 ? node.deep : 0;
    const ownGrowth = Math.max(0, node.growth - childGrowth);
    // `deep` nodes split the notes; the remainder stays on the node itself.
    const deepShare = deepCount > 0 ? Math.max(1, Math.floor(node.notes / (deepCount + 1))) : 0;
    const ownNotes =
      topics.length > 0
        ? directNotes
        : deepCount > 0
          ? node.notes - deepShare * deepCount
          : node.notes;
    nodes.push({
      id: node.id,
      parentId,
      depth,
      title: node.name,
      management: "ai",
      items: node.notes,
      directItems: ownNotes,
      notes: node.notes,
      directNotes: ownNotes,
      children: topics.length + deepCount,
      health: healthOf(fanOutCode(topics.length + deepCount)),
      newThisWeek: node.growth,
      newNotesThisWeek: node.growth,
      coherence: 0.8
    });
    daily.set(node.id, series(ownGrowth, ownNotes));
    const code = fanOutCode(topics.length + deepCount);
    if (code !== null)
      warnings.push({
        topicId: node.id,
        code,
        params: {
          invariant: "I3",
          severity: code === "fan-out-above-hard-max" ? "hard" : "soft",
          awaitingApproval: false,
          value: topics.length + deepCount
        },
        changeSetId: null,
        pendingReview: false
      });
    if (node.selected) selectedId = node.id;
    if (node.here) here = node;
    if (node.onPath && (deepestPath === null || depth > deepestPath.depth))
      deepestPath = { node, depth };
    for (const child of topics) add(child, node.id, depth + 1);
    for (let index = 0; index < deepCount; index += 1) {
      const id = deepId((deepCounter += 1));
      nodes.push({
        id,
        parentId: node.id,
        depth: depth + 1,
        title: `${node.name} ${index + 1}`,
        management: "ai",
        items: deepShare,
        directItems: deepShare,
        notes: deepShare,
        directNotes: deepShare,
        children: 0,
        health: "good",
        newThisWeek: 0,
        newNotesThisWeek: 0,
        coherence: 0.8
      });
      daily.set(id, series(0, deepShare));
    }
  };

  const total = fixture.areas.reduce((sum, area) => sum + area.notes, 0);
  const growth = fixture.areas.reduce((sum, area) => sum + area.growth, 0);
  nodes.push({
    id: rootId,
    parentId: null,
    depth: 0,
    title: null,
    management: "ai",
    items: total,
    directItems: 0,
    notes: total,
    directNotes: 0,
    children: fixture.areas.length,
    health: "good",
    newThisWeek: growth,
    newNotesThisWeek: growth,
    coherence: null
  });
  for (const area of fixture.areas) add(area, rootId, 1);

  const origin: TreeFixtureNode | null =
    here ??
    (deepestPath === null
      ? null
      : ((deepestPath as { node: TreeFixtureNode }).node.children.find((child) => !child.direct) ??
        (deepestPath as { node: TreeFixtureNode }).node));
  // A tree with no "here" and no path (the synthetic set): the busiest area's largest topic's first
  // subtopic, so the hoisted view opens where the person was and draws the way there.
  const fallback = (): TreeFixtureNode | null => {
    const area = fixture.areas.reduce<TreeFixtureNode | null>(
      (best, each) => (best === null || each.growth > best.growth ? each : best),
      null
    );
    const topic = area?.children
      .filter((child) => !child.direct)
      .sort((a, b) => b.notes - a.notes)[0];
    return topic?.children.find((child) => !child.direct) ?? topic ?? null;
  };
  const where = origin ?? fallback();
  const topics = nodes.length - 1;
  const shape: TopicShape = {
    generation: 1,
    summary: {
      items: total,
      notes: total,
      topics,
      meanDepth: 2.4,
      reachable: 1,
      unsortedShare: 0,
      needsVector: 0,
      soft: warnings.filter((each) => each.params.severity === "soft").length,
      hard: warnings.filter((each) => each.params.severity === "hard").length
    },
    nodes,
    truncated: false,
    warnings,
    changedToday: []
  };
  return {
    shape,
    daily,
    selectedId,
    originId: where?.id ?? null,
    originTitle: where?.name ?? null
  };
}

/** The `topics.history` answer for some topics of a fixture (days ≤ 90: the last days). */
export function fixtureHistory(
  daily: ReadonlyMap<string, readonly number[]>,
  input: { topicIds: readonly string[]; days: number }
): TopicHistorySeries[] {
  const count = Math.min(days, Math.max(1, input.days));
  return [...new Set(input.topicIds)].map((topicId) => {
    const values = (daily.get(topicId) ?? []).slice(-count);
    return {
      topicId,
      daily: Array.from({ length: count }, (_, index) => ({
        day: fixtureDay(days - count + index),
        arrivals: values[index] ?? 0
      }))
    };
  });
}
