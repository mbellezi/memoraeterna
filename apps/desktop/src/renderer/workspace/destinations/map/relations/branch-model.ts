import type { Translator } from "@app/i18n";

import type {
  RelationBranchStance,
  RelationsBranchResult
} from "../../../../../shared/ipc-relations-branch";
import { relationTypeView, stances } from "../../../../lib/relation-stance";
import { graphNodeSize } from "../../../../components/graph/view-model";

/**
 * The Map › Grafo of one branch as data (F5 D19, design record 7.5), built from a
 * `relations.branch` answer with no DOM, no WebGL and no colour: the canvas, the legend, the table
 * (T152) and the tests read the same model.
 *
 *   - a topic's colour group is its ancestor-or-self at the colour depth, as the read model says;
 *     a group is named in the legend with the colour it is drawn in, never by colour alone;
 *   - a note's dot takes its group's colour index; a note the tree has not placed has none;
 *   - a suggestion (suggest band) is drawn dashed, apart from an applied or kept relation;
 *   - the super-nodes of the zoomed-out canvas are the colour groups, their lines the super-edges.
 */

export type BranchScope = { kind: "topic"; id: string } | { kind: "source"; id: string };

export interface BranchGroup {
  /** The topic that gives the colour (the group's own ID). */
  id: string;
  /** The topic's name, or the localized name of an unnamed topic. */
  title: string;
  /** The name the legend gives it: the scope topic's own notes say so. */
  legendLabel: string;
  colourIndex: number;
  /** Notes drawn in the group. */
  notes: number;
}

/**
 * Gives each drawn topic its own `--graph-topic-*` token while tokens remain (F6 T214 E1). `groups`
 * come in the branch's order (the read's colour index, then the title); a topic keeps the index the
 * read gave it unless an earlier topic already took it, and then takes the lowest token not yet
 * used. With more topics than the twelve tokens the rest keep their own index and share a colour:
 * `shared` says so, and the key says it.
 */
export function assignHues(
  groups: readonly { id: string; colourIndex: number }[],
  count = 12
): { hues: Map<string, number>; shared: boolean } {
  const hues = new Map<string, number>();
  const used = new Set<number>();
  let shared = false;
  for (const group of groups) {
    const wanted = ((group.colourIndex % count) + count) % count;
    let hue = wanted;
    if (used.has(wanted)) {
      const free = Array.from({ length: count }, (_, index) => index).find(
        (index) => !used.has(index)
      );
      if (free === undefined) shared = true;
      else hue = free;
    }
    used.add(hue);
    hues.set(group.id, hue);
  }
  return { hues, shared };
}

export interface BranchNode {
  id: string;
  title: string;
  /** The note's primary topic, null when the tree has not placed it. */
  topicId: string | null;
  /** The colour group, null when the tree has not placed the note. */
  groupId: string | null;
  colourIndex: number | null;
  degree: number;
  size: number;
}

/** How a relation reads (F6 ND17): from the first note to the second, both ways, or no direction given. */
export type BranchDirection = RelationsBranchResult["edges"][number]["direction"];

export interface BranchEdge {
  id: string;
  /** The endpoints as stored: the lower ID first. */
  a: string;
  b: string;
  type: string;
  stance: RelationBranchStance;
  suggested: boolean;
  direction: BranchDirection;
  /**
   * The subject and the object of a relation whose direction an owner or a decider gave (`lo_to_hi`
   * reads a to b, `hi_to_lo` b to a); for every other direction the stored order, which says nothing.
   */
  from: string;
  to: string;
  /** The table's De and Para and the sentence's subject and object are given, not the stored order. */
  directed: boolean;
}

/** The two endpoints of a relation in reading order, and whether that order is given. */
export function readingOrder(edge: { a: string; b: string; direction: BranchDirection }): {
  from: string;
  to: string;
  directed: boolean;
} {
  if (edge.direction === "hi_to_lo") return { from: edge.b, to: edge.a, directed: true };
  return { from: edge.a, to: edge.b, directed: edge.direction === "lo_to_hi" };
}

/**
 * A relation seen from one of its notes: "in" when the other note is the subject (it points at this
 * note), "out" when this note is the subject, "none" when the direction is not given. The dial's
 * words for it (`relationPhrase`) read the same.
 */
export function directionFrom(
  edge: Pick<BranchEdge, "from" | "to" | "directed">,
  noteId: string
): "in" | "out" | "none" {
  if (!edge.directed) return "none";
  return edge.from === noteId ? "out" : "in";
}

export interface BranchSuperEdge {
  a: string;
  b: string;
  weight: number;
  /** How many of `weight` are suggestions: the rest are connections (said apart, gate U2). */
  suggested: number;
}

/** A topic outside the scope that the drawn notes connect to, and how many relations reach it. */
export interface BranchOutside {
  topicId: string;
  title: string;
  edgeCount: number;
  /** How many of `edgeCount` are suggestions: the rest are connections (said apart, gate U2). */
  suggestedCount: number;
}

/**
 * How many outside topics and group-to-group lines one answer holds at most. The read model caps
 * both lists (`relationBranchLimits.outsideMax` and `.superEdgeMax` in `relationBranchRepository.ts`,
 * which `branch-limits.test.ts` keeps in step) without setting `truncated`: a list at its cap may
 * have left some out.
 */
export const branchListCaps = { outside: 40, superEdges: 500 } as const;

export interface BranchModel {
  scope: BranchScope;
  /** The name of the scope: the topic's, or the source's when the caller knows it. */
  scopeTitle: string;
  /** The scope topic's direct subtopics, for the branch picker (topic scope only). */
  children: { id: string; title: string }[];
  /** The scope topic's parent, null for a source or a top-level topic's root. */
  parentId: string | null;
  /** In legend order: by colour index, then name. Only groups with a drawn note. */
  groups: BranchGroup[];
  nodes: BranchNode[];
  edges: BranchEdge[];
  superEdges: BranchSuperEdge[];
  /** Notes drawn that the tree has not placed (a source scope). */
  unplaced: number;
  /** The stances drawn, in legend order. */
  stances: RelationBranchStance[];
  /** One stored type per stance drawn: the first an edge of that stance carries. */
  stanceTypes: Partial<Record<RelationBranchStance, string>>;
  hasSuggestions: boolean;
  /** Notes or relations were left out by the read's limits. */
  truncated: boolean;
  /** Topics outside the scope the drawn notes connect to, most connected first. */
  outside: BranchOutside[];
  /** The outside list is at its cap: more topics may connect than it names. */
  outsideCapped: boolean;
  /** The group-to-group lines are at their cap: the lightest may be left out. */
  superEdgesCapped: boolean;
  /** The notes the branch holds in all (the read's per-topic counts), at least the ones drawn. */
  totalNotes: number;
  /** The branch holds more notes than the read drew: the picture is the most connected of them. */
  capped: boolean;
  /** More topics are drawn than there are colours: some share one (the key says so). */
  hueShared: boolean;
}

/** The interface's name for a topic: its title, or the words for an unnamed one. */
export function topicLabel(t: Translator, title: string): string {
  const trimmed = title.trim();
  return trimmed === "" ? t("mapRelations.untitledTopic") : trimmed;
}

/**
 * Each topic's depth in a branch's list: a topic whose parent is not listed stands at `base` (0 for
 * the scope topic of a branch, 1 for a source, whose list stops below the tree root), and each
 * listed parent adds one. The one rule `colourGroups` and `branchLevels` share.
 */
function topicDepths(
  topics: readonly { id: string; parentId: string | null }[],
  base: number
): (id: string) => number {
  const byId = new Map(topics.map((topic) => [topic.id, topic]));
  const depths = new Map<string, number>();
  const depthOf = (id: string, guard = 0): number => {
    const known = depths.get(id);
    if (known !== undefined) return known;
    const parent = byId.get(id)?.parentId ?? null;
    const depth =
      parent !== null && byId.has(parent) && guard < 32 ? depthOf(parent, guard + 1) + 1 : base;
    depths.set(id, depth);
    return depth;
  };
  return (id) => depthOf(id);
}

/**
 * Each topic's colour group: its ancestor-or-self at `colourDepth`, or itself when shallower. A
 * topic whose parent is not listed starts at `base` (0 for the scope topic of a branch, 1 for a
 * source, whose list stops below the tree root), the same rule the read model colours by.
 */
export function colourGroups(
  topics: readonly { id: string; parentId: string | null }[],
  colourDepth: number,
  base: number
): Map<string, string> {
  const byId = new Map(topics.map((topic) => [topic.id, topic]));
  const depthOf = topicDepths(topics, base);
  const groups = new Map<string, string>();
  const groupOf = (id: string, guard = 0): string => {
    const known = groups.get(id);
    if (known !== undefined) return known;
    const parent = byId.get(id)?.parentId ?? null;
    const group =
      depthOf(id) > colourDepth && parent !== null && byId.has(parent) && guard < 32
        ? groupOf(parent, guard + 1)
        : id;
    groups.set(id, group);
    return group;
  };
  for (const topic of topics) groupOf(topic.id);
  return groups;
}

/**
 * How many grouping levels a branch has: the depth of its deepest topic by the rule `colourGroups`
 * uses (the scope topic at 0, a source's topics from 1), at least 1. Grouping by a deeper level
 * colours exactly as this one does, so the lens offers no level beyond it (gate U2: "2º nível" on a
 * one-level tree promised a change it could not make).
 */
export function branchLevels(
  topics: readonly { id: string; parentId: string | null }[],
  base: number
): number {
  const depthOf = topicDepths(topics, base);
  let deepest = 1;
  for (const topic of topics) deepest = Math.max(deepest, depthOf(topic.id));
  return deepest;
}

/** The model of an answer; defensive about what the answer should already guarantee. */
export function buildBranchModel(
  answer: RelationsBranchResult,
  input: { scope: BranchScope; colourDepth: number; sourceTitle?: string | null; t: Translator }
): BranchModel {
  const { scope, colourDepth, t } = input;
  const topicsById = new Map(answer.topics.map((topic) => [topic.id, topic]));
  const groupOf = colourGroups(answer.topics, colourDepth, scope.kind === "topic" ? 0 : 1);
  const scopeTopic = scope.kind === "topic" ? (answer.topics[0] ?? null) : null;

  const nodeIds = new Set<string>();
  const nodes: BranchNode[] = [];
  const groupNotes = new Map<string, number>();
  let unplaced = 0;
  for (const node of answer.nodes) {
    if (nodeIds.has(node.id)) continue;
    nodeIds.add(node.id);
    const topic = node.topicId === null ? undefined : topicsById.get(node.topicId);
    const groupId = topic ? (groupOf.get(topic.id) ?? topic.id) : null;
    const group = groupId === null ? undefined : topicsById.get(groupId);
    if (groupId === null) unplaced += 1;
    else groupNotes.set(groupId, (groupNotes.get(groupId) ?? 0) + 1);
    nodes.push({
      id: node.id,
      title: node.title,
      topicId: topic?.id ?? null,
      groupId,
      colourIndex: group?.colourIndex ?? topic?.colourIndex ?? null,
      degree: node.degree,
      size: graphNodeSize(node.degree)
    });
  }

  const edgeIds = new Set<string>();
  const edges: BranchEdge[] = [];
  for (const edge of answer.edges) {
    if (edgeIds.has(edge.id) || edge.a === edge.b) continue;
    if (!nodeIds.has(edge.a) || !nodeIds.has(edge.b)) continue;
    edgeIds.add(edge.id);
    edges.push({
      id: edge.id,
      a: edge.a,
      b: edge.b,
      type: edge.type,
      stance: edge.stance,
      suggested: edge.suggested,
      direction: edge.direction,
      ...readingOrder(edge)
    });
  }

  const groups: BranchGroup[] = [...groupNotes.entries()]
    .map(([id, notes]) => {
      const topic = topicsById.get(id)!;
      const title = topicLabel(t, topic.title);
      const direct = scopeTopic !== null && id === scopeTopic.id;
      return {
        id,
        title,
        legendLabel: direct ? t("mapRelations.legend.direct", { values: { topic: title } }) : title,
        colourIndex: topic.colourIndex,
        notes
      };
    })
    .sort(
      (left, right) => left.colourIndex - right.colourIndex || left.title.localeCompare(right.title)
    );
  // One colour for each topic of the branch while there are colours left (E1).
  const { hues, shared } = assignHues(groups);
  for (const group of groups) group.colourIndex = hues.get(group.id) ?? group.colourIndex;
  groups.sort(
    (left, right) => left.colourIndex - right.colourIndex || left.title.localeCompare(right.title)
  );
  for (const node of nodes)
    if (node.groupId !== null) node.colourIndex = hues.get(node.groupId) ?? node.colourIndex;
  const drawnGroups = new Set(groups.map((group) => group.id));
  const superEdges = answer.superEdges.filter(
    (edge) => edge.a !== edge.b && drawnGroups.has(edge.a) && drawnGroups.has(edge.b)
  );

  const stanceTypes: Partial<Record<RelationBranchStance, string>> = {};
  for (const edge of edges) stanceTypes[edge.stance] ??= edge.type;
  const drawnStances = stances.filter((stance) => stanceTypes[stance] !== undefined);

  return {
    scope,
    scopeTitle:
      scope.kind === "topic"
        ? topicLabel(t, scopeTopic?.title ?? "")
        : (input.sourceTitle ?? t("mapRelations.scope.sourceUnnamed")),
    children: scopeTopic
      ? answer.topics
          .filter((topic) => topic.parentId === scopeTopic.id)
          .map((topic) => ({ id: topic.id, title: topicLabel(t, topic.title) }))
      : [],
    parentId: scopeTopic?.parentId ?? null,
    groups,
    nodes,
    edges,
    superEdges,
    unplaced,
    stances: drawnStances,
    stanceTypes,
    hasSuggestions: edges.some((edge) => edge.suggested),
    truncated: answer.truncated,
    outside: answer.outside
      .filter((entry) => entry.edgeCount > 0)
      .map((entry) => ({
        topicId: entry.topicId,
        title: topicLabel(t, entry.title),
        edgeCount: entry.edgeCount,
        suggestedCount: Math.min(entry.suggestedCount, entry.edgeCount)
      })),
    outsideCapped: answer.outside.length >= branchListCaps.outside,
    superEdgesCapped: answer.superEdges.length >= branchListCaps.superEdges,
    totalNotes: Math.max(
      nodes.length,
      answer.topics.reduce((sum, topic) => sum + topic.noteCount, 0)
    ),
    capped:
      answer.topics.reduce((sum, topic) => sum + topic.noteCount, 0) > nodes.length &&
      answer.truncated,
    hueShared: shared
  };
}

/** Whether the branch has anything to draw: a graph is its connections. */
export function hasConnections(model: BranchModel): boolean {
  return model.edges.length > 0;
}

/** The name of a note's group for a sentence, or the words for a note with no place. */
export function nodeGroupLabel(model: BranchModel, node: BranchNode, t: Translator): string {
  const group = node.groupId ? model.groups.find((entry) => entry.id === node.groupId) : undefined;
  return group?.title ?? t("mapRelations.legend.unplaced");
}

/** What a compact card or a screen reader says about one note. */
export function branchNodeDescription(
  model: BranchModel,
  node: BranchNode,
  connections: number,
  t: Translator
): string {
  return t("mapRelations.node.description", {
    values: { title: node.title, topic: nodeGroupLabel(model, node, t), count: connections }
  });
}

/**
 * What the readout, the table's row and a screen reader say about one relation: its sentence, read
 * from the subject to the object when a direction was given (F6 ND17), as "one of them ... the other"
 * for a directed kind nobody gave a direction (the typer's guess is never shown, decision 31b), and
 * its state.
 */
export function branchEdgeDescription(
  edge: BranchEdge,
  titleOf: (id: string) => string,
  t: Translator
): string {
  const view = relationTypeView(edge.type);
  const sentence =
    edge.direction === "unknown" && view.linkedKey
      ? t("mapRelations.edge.linked", {
          values: { first: titleOf(edge.a), second: titleOf(edge.b), linked: t(view.linkedKey) }
        })
      : t("mapRelations.edge.description", {
          values: { first: titleOf(edge.from), verb: t(view.verbKey), second: titleOf(edge.to) }
        });
  return edge.suggested ? `${sentence} ${t("mapRelations.edge.suggested")}` : sentence;
}

/** What a super-node says: the group, its notes drawn and how many lines leave it. */
export function groupDescription(group: BranchGroup, model: BranchModel, t: Translator): string {
  const weight = model.superEdges
    .filter((edge) => edge.a === group.id || edge.b === group.id)
    .reduce((sum, edge) => sum + edge.weight, 0);
  return t("mapRelations.group.description", {
    values: { topic: group.legendLabel, notes: group.notes, count: weight }
  });
}

/** An item the keyboard cursor can stand on: the notes (most connected first), then the relations. */
export interface BranchCursorItem {
  type: "node" | "edge";
  id: string;
}

export function branchCursorItems(model: BranchModel): BranchCursorItem[] {
  return [
    ...[...model.nodes]
      .sort((left, right) => right.degree - left.degree)
      .map((node) => ({ type: "node" as const, id: node.id })),
    ...model.edges.map((edge) => ({ type: "edge" as const, id: edge.id }))
  ];
}

/** Where the cursor stands among `items` once they are read again: on the same item, or nowhere. */
export function keptCursor(
  items: readonly BranchCursorItem[],
  item: BranchCursorItem | null
): number | null {
  if (!item) return null;
  const index = items.findIndex((other) => other.type === item.type && other.id === item.id);
  return index < 0 ? null : index;
}

/** The number of relations drawn per note. */
export function connectionCounts(model: BranchModel): Map<string, number> {
  const counts = new Map<string, number>();
  for (const edge of model.edges) {
    counts.set(edge.a, (counts.get(edge.a) ?? 0) + 1);
    counts.set(edge.b, (counts.get(edge.b) ?? 0) + 1);
  }
  return counts;
}
