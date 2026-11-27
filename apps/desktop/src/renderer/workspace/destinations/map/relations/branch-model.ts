import type { Translator } from "@app/i18n";

import {
  relationsBranchLimits,
  type RelationBranchStance,
  type RelationsBranchResult
} from "../../../../../shared/ipc-relations-branch";
import { branchDotSize } from "./branch-config";
import { graphTopicColourCount } from "../../../../components/graph/graph-tokens";
import { topicHueIndices } from "../../../../components/graph/topic-hue";
import { connectionCountWords } from "../../../../lib/connection-words";
import { relationTypeView, stances } from "../../../../lib/relation-stance";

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

/**
 * The reserved id of the group the notes the tree has not placed form (V9): a real group, named
 * "Sem tópico", in neutral ink, never an empty id. No topic of the read can take it.
 */
export const branchUnplacedId = "branch:unplaced";

export interface BranchGroup {
  /** The topic that gives the colour (the group's own ID). */
  id: string;
  /** The topic's name, or the localized name of an unnamed topic. */
  title: string;
  /** The name the legend gives it: the scope topic's own notes say so. */
  legendLabel: string;
  /** The topic colour (`--graph-topic-N`); null for the group of unplaced notes (neutral ink). */
  colourIndex: number | null;
  /** The notes the tree has not placed (V9). */
  unplaced?: boolean;
  /** Notes drawn in the group. */
  notes: number;
}

/**
 * Gives each drawn topic its own `--graph-topic-*` token while tokens remain (F6 T214 E1). `groups`
 * come in the branch's order (the read's colour index, then the title); a topic keeps the index the
 * read gave it unless an earlier topic already took it, and then takes the lowest token not yet
 * used. With more topics than the six tokens (D84 (1)) the rest keep their own index and share a
 * colour: `shared` says so, and the key says it.
 */
export function assignHues(
  groups: readonly { id: string; colourIndex: number }[],
  count = graphTopicColourCount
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

/**
 * The relations drawn between the notes of two topics, counted per pair from the SAME drawn relations
 * the readout, the table and the headline count (V1): `weight` is all of them, `suggested` of them
 * are suggestions; the connections are the rest, and a line's number is the connections only.
 */
export interface BranchSuperEdge {
  a: string;
  b: string;
  weight: number;
  /** How many of `weight` are suggestions: the rest are connections (said apart, gate U2). */
  suggested: number;
}

/** The pairs of topics the drawn relations join, from the drawn relations, strongest first. */
export function topicPairs(
  edges: readonly { a: string; b: string; suggested: boolean }[],
  groupOf: (note: string) => string | null
): BranchSuperEdge[] {
  const pairs = new Map<string, BranchSuperEdge>();
  for (const edge of edges) {
    const [one, two] = [groupOf(edge.a), groupOf(edge.b)];
    if (one === null || two === null || one === two) continue;
    const [a, b] = one < two ? [one, two] : [two, one];
    const pair = pairs.get(`${a}|${b}`) ?? { a, b, weight: 0, suggested: 0 };
    pair.weight += 1;
    if (edge.suggested) pair.suggested += 1;
    pairs.set(`${a}|${b}`, pair);
  }
  return [...pairs.values()].sort(
    (x, y) => y.weight - x.weight || (x.a < y.a ? -1 : x.a > y.a ? 1 : x.b < y.b ? -1 : 1)
  );
}

/** A kind or the suggestions chosen in the readout: what the lines between topics count (V10). */
export type TopicLineFilter = { type: "kind" | "suggested"; key: string };

/** One line between two topics as the topic view draws it. */
export interface TopicLine {
  a: string;
  b: string;
  /** The number the line prints and its thickness follows: connections, or suggestions under the suggestions filter. */
  count: number;
  /** The connections of the pair that pass the filter. */
  decided: number;
  /** The suggestions of the pair that pass the filter. */
  suggested: number;
  /** A line of suggestions only is dashed, like every suggestion (U2). */
  dashed: boolean;
}

/**
 * The lines the topic view draws: the SAME drawn relations the readout, the table and the headline
 * count (V1), between the notes drawn, a connection and a suggestion never in one sum (D1). A kind or
 * the suggestions filter narrows them (V10): the numbers and thicknesses follow what passes, a pair
 * with nothing that passes draws no line, and a pair of suggestions only is dashed and prints no number.
 */
export function topicLines(model: BranchModel, filter: TopicLineFilter | null = null): TopicLine[] {
  const groupOf = new Map(model.nodes.map((node) => [node.id, node.groupId]));
  const passes = (edge: BranchEdge) =>
    filter === null || (filter.type === "suggested" ? edge.suggested : edge.stance === filter.key);
  return topicPairs(model.edges.filter(passes), (note) => groupOf.get(note) ?? null).map((pair) => {
    const decided = pair.weight - pair.suggested;
    const count = filter?.type === "suggested" ? pair.suggested : decided;
    return {
      a: pair.a,
      b: pair.b,
      count,
      decided,
      suggested: pair.suggested,
      dashed: count === 0 || filter?.type === "suggested"
    };
  });
}

/** The drawn relations that touch one topic: one end or both in it (what its notes view lists, V8c). */
export function edgesTouching(model: BranchModel, topicId: string): BranchEdge[] {
  const groupOf = new Map(model.nodes.map((node) => [node.id, node.groupId]));
  return model.edges.filter(
    (edge) => groupOf.get(edge.a) === topicId || groupOf.get(edge.b) === topicId
  );
}

/** The drawn relations that reach out of one topic: one end in it, the other in another topic (V8c). */
export function linksOutOf(model: BranchModel, topicId: string): number {
  const groupOf = new Map(model.nodes.map((node) => [node.id, node.groupId]));
  return model.edges.filter(
    (edge) => (groupOf.get(edge.a) === topicId) !== (groupOf.get(edge.b) === topicId)
  ).length;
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
  /** Which limit the read applied (V4): the whole branch's note limit, or the limit for each topic; null when nothing was left out. */
  capReason: "global" | "perTopic" | "both" | null;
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
  input: {
    scope: BranchScope;
    colourDepth: number;
    sourceTitle?: string | null;
    t: Translator;
    /**
     * Each topic's hue (`topicHueIndices` over the full sibling lists, ruling 1) when the lens has
     * read them; else the ranks among the siblings the answer carries.
     */
    topicHues?: ReadonlyMap<string, number>;
  }
): BranchModel {
  const { scope, colourDepth, t } = input;
  const topicsById = new Map(answer.topics.map((topic) => [topic.id, topic]));
  const ranked = topicHueIndices(answer.topics);
  const hueOf: ReadonlyMap<string, number> = input.topicHues
    ? new Map([...ranked, ...input.topicHues])
    : ranked;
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
    // A note the tree has not placed belongs to the reserved group, never to an empty id (V9).
    const groupId = topic ? (groupOf.get(topic.id) ?? topic.id) : branchUnplacedId;
    const group = topic ? topicsById.get(groupId) : undefined;
    if (!topic) unplaced += 1;
    groupNotes.set(groupId, (groupNotes.get(groupId) ?? 0) + 1);
    nodes.push({
      id: node.id,
      title: node.title,
      topicId: topic?.id ?? null,
      groupId,
      colourIndex: topic ? (hueOf.get(group?.id ?? topic.id) ?? 0) : null,
      degree: node.degree,
      size: branchDotSize(node.degree)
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

  const realGroups: BranchGroup[] = [...groupNotes.entries()]
    .filter(([id]) => id !== branchUnplacedId)
    .map(([id, notes]) => {
      const topic = topicsById.get(id)!;
      const title = topicLabel(t, topic.title);
      const direct = scopeTopic !== null && id === scopeTopic.id;
      return {
        id,
        title,
        legendLabel: direct ? t("mapRelations.legend.direct", { values: { topic: title } }) : title,
        colourIndex: (hueOf.get(id) ?? 0) as number | null,
        notes
      };
    });
  // One topic, one hue (ruling 1): each group keeps its topic's own hue, the one every other screen
  // gives it; two groups of one hue (siblings past six, or topics of different parents) are named
  // by the key, which says the colours repeat.
  // The scope's own notes ("Fermentação (notas diretas)") are drawn as a peer of its children, which
  // the ruling never makes peers: that one group takes the first hue none of the children drawn
  // uses, while one is free, so a parent and a child never read as one group in the key.
  const direct = scopeTopic ? realGroups.find((group) => group.id === scopeTopic.id) : undefined;
  if (direct) {
    const taken = new Set(realGroups.filter((g) => g !== direct).map((g) => g.colourIndex!));
    if (taken.has(direct.colourIndex!)) {
      const free = Array.from({ length: graphTopicColourCount }, (_, i) => i).find(
        (i) => !taken.has(i)
      );
      if (free !== undefined) direct.colourIndex = free;
    }
  }
  const hues = new Map(realGroups.map((group) => [group.id, group.colourIndex!]));
  const shared = new Set(hues.values()).size < hues.size;
  // While every topic has its own colour the key reads in colour order. Once colours repeat the
  // groups go parent by parent in sibling order, so the hues cycle and two topics of one colour are
  // never next to each other in the key or on the layout's spiral.
  const codeUnits = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  const parentOf = (id: string) => topicsById.get(id)?.parentId ?? "";
  const rawTitle = (id: string) => topicsById.get(id)?.title ?? "";
  realGroups.sort((left, right) =>
    shared
      ? codeUnits(parentOf(left.id), parentOf(right.id)) ||
        codeUnits(rawTitle(left.id), rawTitle(right.id)) ||
        codeUnits(left.id, right.id)
      : left.colourIndex! - right.colourIndex! || left.title.localeCompare(right.title)
  );
  for (const node of nodes)
    if (node.groupId !== null && node.groupId !== branchUnplacedId)
      node.colourIndex = hues.get(node.groupId) ?? node.colourIndex;
  // The notes the tree has not placed are a group of their own, last, in neutral ink (V9).
  const unplacedGroup: BranchGroup[] =
    unplaced > 0
      ? [
          {
            id: branchUnplacedId,
            title: t("mapRelations.group.unplaced"),
            legendLabel: t("mapRelations.group.unplaced"),
            colourIndex: null,
            unplaced: true,
            notes: unplaced
          }
        ]
      : [];
  const groups: BranchGroup[] = [...realGroups, ...unplacedGroup];
  const groupById = new Map(nodes.map((node) => [node.id, node.groupId]));
  // The lines between topics are counted from the drawn relations, like everything else (V1).
  const superEdges = topicPairs(edges, (note) => groupById.get(note) ?? null);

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
    capReason: capReasonOf(answer, nodes.length),
    // The read's true total of the scope's notes (V3); an answer without it holds what it drew.
    totalNotes: Math.max(nodes.length, answer.noteTotal ?? nodes.length),
    capped: (answer.noteTotal ?? nodes.length) > nodes.length,
    hueShared: shared
  };
}

/**
 * Which limit the read applied (V4, W8): the whole branch's note limit, the limit for each topic, or
 * both (a topic held back at its own limit inside a branch held back at the whole one).
 */
function capReasonOf(
  answer: RelationsBranchResult,
  drawn: number
): "global" | "perTopic" | "both" | null {
  if ((answer.noteTotal ?? drawn) <= drawn) return null;
  const global = drawn >= relationsBranchLimits.noteMax;
  const perTopicDrawn = new Map<string, number>();
  for (const note of answer.nodes)
    if (note.topicId !== null)
      perTopicDrawn.set(note.topicId, (perTopicDrawn.get(note.topicId) ?? 0) + 1);
  const held = answer.topics.some((topic) => {
    const shown = perTopicDrawn.get(topic.id) ?? 0;
    return shown >= relationsBranchLimits.perTopicMax && (topic.noteCount ?? shown + 1) > shown;
  });
  return global && held ? "both" : global ? "global" : "perTopic";
}

/** Whether the branch has anything to draw: a graph is its connections. */
export function hasConnections(model: BranchModel): boolean {
  return model.edges.length > 0;
}

/** The name of a note's group for a sentence, or the words for a note with no place. */
export function nodeGroupLabel(model: BranchModel, node: BranchNode, t: Translator): string {
  const group = node.groupId ? model.groups.find((entry) => entry.id === node.groupId) : undefined;
  return group?.title ?? t("mapRelations.group.unplaced");
}

/** What a compact card or a screen reader says about one note. */
export function branchNodeDescription(
  model: BranchModel,
  node: BranchNode,
  tally: ConnectionTally,
  t: Translator
): string {
  return t("mapRelations.node.description", {
    values: {
      title: node.title,
      topic: nodeGroupLabel(model, node, t),
      connections: connectionCountWords(t, tally.decided, tally.suggested)
    }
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

/** A note's drawn relations: the decided connections and the suggestions, never one sum (D1). */
export interface ConnectionTally {
  decided: number;
  suggested: number;
}

/** The relations drawn per note, decided and suggested apart. */
export function connectionCounts(model: BranchModel): Map<string, ConnectionTally> {
  const counts = new Map<string, ConnectionTally>();
  for (const edge of model.edges)
    for (const end of [edge.a, edge.b]) {
      const tally = counts.get(end) ?? { decided: 0, suggested: 0 };
      if (edge.suggested) tally.suggested += 1;
      else tally.decided += 1;
      counts.set(end, tally);
    }
  return counts;
}
