import type { ChangesDiff, TopicDiffFlow, TopicDiffNode } from "@app/domain";

/**
 * The Inbox alluvial's model (F6 T215, D11, design §5.5): a structure change-set's topics before
 * and after as blocks on one scale, and the notes between them as ribbons. Every number on the
 * drawing, in its table and in its readout comes from here, and here only from the read's net
 * numbers (`itemsBefore`, `itemsAfter`, `flows`, `pathChanged`; spec §3.2), so they reconcile:
 * the ribbons that leave a block sum to its notes before, the ribbons that reach a block to its
 * notes after.
 *
 *   - A block is a topic the change touches, or an unchanged sibling the read lists as `context`
 *     (`includeSiblings`). The other `context` nodes are the ancestors that hang the change from
 *     the root: they are no block, and the scope's name is their nearest one's.
 *   - A topic that stands on both sides keeps its notes that did not move: a "stay" ribbon, or a
 *     "path" ribbon when the topic itself is renamed or moved under another parent (its notes stay,
 *     their path changes). Each net flow is a "moved" ribbon. A flow from no topic (an item new in
 *     the tree) or to no topic (it left the tree) has a "Sem tópico" block on its side.
 *   - Past `alluvialLimits.topicsPerSide` topics on a side, the unchanged ones (the smallest first)
 *     fold into one block on each side, "mais N tópicos sem mudança · X notas", with the siblings
 *     the read left out for lack of room (`siblingsHidden`). The changed topics are always drawn.
 *   - Before is in tree order (by parent, then the Árvore's order: notes, then name); after is the
 *     barycentre of each block's sources (fewest crossings); the fold and "Sem tópico" end a side.
 */

/** The alluvial's numbers (typed configuration, not copy). */
export const alluvialLimits = {
  /** Topics drawn on a side before the unchanged ones fold (design §5.5: ≤8 blocks a side). */
  topicsPerSide: 8
} as const;

export type AlluvialSide = "before" | "after";

/**
 * `topic` stands on both sides; `new` only after (a topic the change creates); `leaves` only
 * before (one it retires); `fold` the unchanged topics folded together; `none` the notes with no
 * topic (new in the tree before, out of it after).
 */
export type AlluvialBlockKind = "topic" | "new" | "leaves" | "fold" | "none";

export interface AlluvialBlock {
  /** `b:<topic id>`, `a:<topic id>`, `b:fold`, `a:fold`, `b:none`, `a:none`. */
  key: string;
  side: AlluvialSide;
  kind: AlluvialBlockKind;
  /** The topic, or null for the fold and "Sem tópico". */
  topicId: string | null;
  /** The topic's name on this side (an unnamed topic: the caller's word); "" for fold and none. */
  name: string;
  /** Its notes on this side: primary placements directly in it (net, spec §3.2). */
  notes: number;
  /** After side: notes after minus before (a new topic: all its notes); null on the before side. */
  delta: number | null;
  /** The topic's own path changes on the after side: a new name, a new parent, or both. */
  path: { renamed: boolean; moved: boolean } | null;
  /** After side of a renamed topic: its name before. */
  wasName: string | null;
  /** After side of a moved topic: the name of its new parent (null when unknown or the root). */
  parentName: string | null;
  /** How many topics the block stands for: 1, or the fold's count. */
  topics: number;
  /** Nothing about the topic changes (it is drawn for context, or folded). */
  unchanged: boolean;
}

export type AlluvialRibbonKind = "moved" | "stay" | "path";

export interface AlluvialRibbon {
  key: string;
  /** Block keys. */
  from: string;
  to: string;
  notes: number;
  kind: AlluvialRibbonKind;
}

/** The impact numbers (design §5.5), all from the read. */
export interface AlluvialImpact {
  /** Notes whose path changes (`pathChanged` of the topmost listed topics). */
  newPath: number;
  /** Notes that change topic (the flows, the hidden ones included). */
  moved: number;
  /** Of `moved`, the notes that leave the tree (flows with no topic after): no path after. */
  outOfTree: number;
  /** Of `newPath`, those that change path without changing topic (a rename or a move above them). */
  pathOnly: number;
  newTopics: number;
  leaving: number;
  renamed: number;
  /** Topics moved under another parent. */
  relocated: number;
  /** A structure change removes no relation: a fixed fact, not a read (D11). */
  lostConnections: 0;
}

/** One topic of the "O que muda" table: every listed topic, the folded ones too. */
export interface AlluvialRow {
  key: string;
  topicId: string | null;
  /** The name after (before, for a topic that leaves). */
  name: string;
  /** Its name before, when it is renamed. */
  wasName: string | null;
  kind: AlluvialBlockKind;
  path: { renamed: boolean; moved: boolean } | null;
  unchanged: boolean;
  /** Null where the topic does not stand on that side. */
  before: number | null;
  after: number | null;
  delta: number;
  /** The blocks that draw it (a folded topic: the fold's), for the chart's selection. */
  blockKeys: string[];
  /** Notes that came in, by source (block key of the source), largest first. */
  sources: { key: string; name: string; notes: number; leaves: boolean }[];
  /** Notes that went out, by target, largest first. */
  targets: { key: string; name: string; notes: number; isNew: boolean }[];
  parentName: string | null;
}

export interface AlluvialModel {
  before: AlluvialBlock[];
  after: AlluvialBlock[];
  ribbons: AlluvialRibbon[];
  impact: AlluvialImpact;
  /** Topics on each side, the folded and the hidden siblings included ("Sem tópico" excluded). */
  topics: { before: number; after: number };
  /** Notes on each side, "Sem tópico" included (equal when the read reconciles). */
  notes: { before: number; after: number };
  /** The nearest ancestor's name: the scope the change reorganises, or null at the root. */
  scope: string | null;
  /** Renames, for the definition line ("só porque A vira B"). */
  renames: { from: string; to: string }[];
  /** Moved notes not in the listed flows (`flowsHidden`). */
  hiddenMoves: number;
  /** Topics the change touched beyond the listed ones (`hidden`). */
  hiddenTopics: number;
  /** A count was held at zero: the ribbons of that topic do not reconcile (`countsClamped`). */
  clamped: boolean;
  /** The table's rows: drawn topics in drawing order, then the folded ones. */
  rows: AlluvialRow[];
  /** The fold's hidden siblings (not in `rows`): how many topics and notes. */
  hiddenSiblings: { topics: number; items: number };
}

type TopicDiff = Extract<ChangesDiff, { kind: "topic" }>;

const sum = (values: readonly number[]): number => values.reduce((a, b) => a + b, 0);

const byKey = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The Árvore's order: notes, then name, then id (stable whatever the read's order). */
const treeOrder =
  (notes: (node: TopicDiffNode) => number, name: (node: TopicDiffNode) => string) =>
  (a: TopicDiffNode, b: TopicDiffNode): number =>
    notes(b) - notes(a) || name(a).localeCompare(name(b), "en") || byKey(a.id, b.id);

/** Whether the node is a topic the change touches. */
const touched = (node: TopicDiffNode): boolean => node.change !== "context";

export interface AlluvialModelOptions {
  /** The word for a topic with no name ("Tópico sem nome"). */
  unnamed: string;
}

/** The alluvial of a topic diff. Pure: the same diff gives the same model, in the same order. */
export function alluvialModel(diff: TopicDiff, options: AlluvialModelOptions): AlluvialModel {
  const nodes = diff.nodes;
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const parents = new Set<string>();
  for (const node of nodes) {
    if (node.parentBefore !== null && byId.has(node.parentBefore)) parents.add(node.parentBefore);
    if (node.parentAfter !== null && byId.has(node.parentAfter)) parents.add(node.parentAfter);
  }
  const flows: TopicDiffFlow[] = diff.flows;
  const flowTouches = new Set<string>();
  for (const flow of flows) {
    if (flow.from !== null) flowTouches.add(flow.from);
    if (flow.to !== null) flowTouches.add(flow.to);
  }
  // A block: a touched topic, a flow's end, or an unchanged sibling (a `context` node that hangs
  // nothing). The ancestors are the scope.
  const isBlock = (node: TopicDiffNode) =>
    touched(node) || flowTouches.has(node.id) || !parents.has(node.id);
  const blocks = nodes.filter(isBlock);
  const nameBefore = (node: TopicDiffNode) => node.titleBefore ?? options.unnamed;
  const nameAfter = (node: TopicDiffNode) => node.titleAfter ?? options.unnamed;
  const isUnchanged = (node: TopicDiffNode) =>
    !touched(node) &&
    !flowTouches.has(node.id) &&
    node.existedBefore &&
    node.existsAfter &&
    node.itemsBefore === node.itemsAfter;
  const pathOf = (node: TopicDiffNode) => {
    if (!node.existedBefore || !node.existsAfter) return null;
    const renamed = node.change === "renamed" || nameBefore(node) !== nameAfter(node);
    const moved = node.change === "moved" || node.parentBefore !== node.parentAfter;
    return renamed || moved ? { renamed, moved } : null;
  };

  // The scope: the nearest listed ancestor of the blocks (the parent most of them share).
  const parentCounts = new Map<string, number>();
  for (const node of blocks) {
    const parent = node.parentBefore ?? node.parentAfter;
    if (parent !== null && byId.has(parent))
      parentCounts.set(parent, (parentCounts.get(parent) ?? 0) + 1);
  }
  const scopeId =
    [...parentCounts.entries()].sort((a, b) => b[1] - a[1] || byKey(a[0], b[0]))[0]?.[0] ?? null;
  const scopeNode = scopeId === null ? null : byId.get(scopeId)!;
  const scope = scopeNode ? (scopeNode.titleAfter ?? scopeNode.titleBefore) : null;

  // The fold: the unchanged topics past the room the changed ones leave.
  const changedBefore = blocks.filter((node) => node.existedBefore && !isUnchanged(node)).length;
  const changedAfter = blocks.filter((node) => node.existsAfter && !isUnchanged(node)).length;
  const unchanged = blocks
    .filter(isUnchanged)
    .sort(treeOrder((node) => node.itemsBefore, nameBefore));
  const hiddenSiblings = {
    topics: diff.siblingsHidden.topics,
    items: diff.siblingsHidden.items
  };
  // The largest unchanged topics fill the room the changed ones leave; the smallest fold.
  const room = Math.max(0, alluvialLimits.topicsPerSide - Math.max(changedBefore, changedAfter));
  const overflow = unchanged.length > room || hiddenSiblings.topics > 0;
  let folded = overflow ? unchanged.slice(room) : [];
  // A fold of one listed topic and nothing hidden is that topic: it is drawn instead.
  if (folded.length === 1 && hiddenSiblings.topics === 0) folded = [];
  const foldTopics = folded.length + hiddenSiblings.topics;
  const foldNotes = sum(folded.map((node) => node.itemsBefore)) + hiddenSiblings.items;
  const foldedIds = new Set(folded.map((node) => node.id));
  const drawn = blocks.filter((node) => !foldedIds.has(node.id));

  // Before: tree order, by parent (the larger branch first), then the Árvore's order.
  const beforeNodes = drawn.filter((node) => node.existedBefore);
  const groupTotal = new Map<string, number>();
  for (const node of beforeNodes) {
    const group = node.parentBefore ?? "";
    groupTotal.set(group, (groupTotal.get(group) ?? 0) + node.itemsBefore);
  }
  const inTree = treeOrder((node) => node.itemsBefore, nameBefore);
  beforeNodes.sort((a, b) => {
    const ga = a.parentBefore ?? "";
    const gb = b.parentBefore ?? "";
    if (ga !== gb) return groupTotal.get(gb)! - groupTotal.get(ga)! || byKey(ga, gb);
    return inTree(a, b);
  });

  const before: AlluvialBlock[] = beforeNodes.map((node) => ({
    key: `b:${node.id}`,
    side: "before",
    kind: node.existsAfter ? "topic" : "leaves",
    topicId: node.id,
    name: nameBefore(node),
    notes: node.itemsBefore,
    delta: null,
    path: null,
    wasName: null,
    parentName: null,
    topics: 1,
    unchanged: isUnchanged(node)
  }));
  const fromNone = sum(flows.filter((flow) => flow.from === null).map((flow) => flow.items));
  const toNone = sum(flows.filter((flow) => flow.to === null).map((flow) => flow.items));
  const foldBlock = (side: AlluvialSide): AlluvialBlock => ({
    key: side === "before" ? "b:fold" : "a:fold",
    side,
    kind: "fold",
    topicId: null,
    name: "",
    notes: foldNotes,
    delta: side === "after" ? 0 : null,
    path: null,
    wasName: null,
    parentName: null,
    topics: foldTopics,
    unchanged: true
  });
  const noneBlock = (side: AlluvialSide, notes: number): AlluvialBlock => ({
    key: side === "before" ? "b:none" : "a:none",
    side,
    kind: "none",
    topicId: null,
    name: "",
    notes,
    delta: null,
    path: null,
    wasName: null,
    parentName: null,
    topics: 0,
    unchanged: false
  });
  if (foldTopics > 0) before.push(foldBlock("before"));
  if (fromNone > 0) before.push(noneBlock("before", fromNone));

  // Ribbons: the moved notes (the flows), then what stays in each topic that stands on both sides.
  const blockOf = (topicId: string | null, side: AlluvialSide): string | null => {
    if (topicId === null) return side === "before" ? "b:none" : "a:none";
    if (foldedIds.has(topicId)) return side === "before" ? "b:fold" : "a:fold";
    const node = byId.get(topicId);
    if (!node) return null;
    if (side === "before" ? !node.existedBefore : !node.existsAfter) return null;
    return `${side === "before" ? "b" : "a"}:${topicId}`;
  };
  const ribbons: AlluvialRibbon[] = [];
  let unplacedFlows = 0;
  for (const flow of flows) {
    const from = blockOf(flow.from, "before");
    const to = blockOf(flow.to, "after");
    if (from === null || to === null) {
      unplacedFlows += flow.items;
      continue;
    }
    ribbons.push({
      key: `m:${flow.from ?? "none"}:${flow.to ?? "none"}`,
      from,
      to,
      notes: flow.items,
      kind: "moved"
    });
  }
  const outOf = new Map<string, number>();
  const into = new Map<string, number>();
  for (const ribbon of ribbons) {
    outOf.set(ribbon.from, (outOf.get(ribbon.from) ?? 0) + ribbon.notes);
    into.set(ribbon.to, (into.get(ribbon.to) ?? 0) + ribbon.notes);
  }
  for (const node of drawn) {
    if (!node.existedBefore || !node.existsAfter) continue;
    const from = `b:${node.id}`;
    const to = `a:${node.id}`;
    const stay = Math.max(
      0,
      Math.min(node.itemsBefore - (outOf.get(from) ?? 0), node.itemsAfter - (into.get(to) ?? 0))
    );
    if (stay > 0)
      ribbons.push({
        key: `s:${node.id}`,
        from,
        to,
        notes: stay,
        kind: pathOf(node) ? "path" : "stay"
      });
  }
  if (foldNotes > 0)
    ribbons.push({ key: "s:fold", from: "b:fold", to: "a:fold", notes: foldNotes, kind: "stay" });

  // After: each block at the barycentre of its sources' places before (fewest crossings).
  const beforeIndex = new Map(before.map((block, index) => [block.key, index]));
  const afterNodes = drawn.filter((node) => node.existsAfter);
  const centre = new Map<string, number>();
  for (const node of afterNodes) {
    const key = `a:${node.id}`;
    let weight = 0;
    let total = 0;
    for (const ribbon of ribbons)
      if (ribbon.to === key) {
        weight += ribbon.notes;
        total += ribbon.notes * (beforeIndex.get(ribbon.from) ?? before.length);
      }
    centre.set(key, weight > 0 ? total / weight : Number.POSITIVE_INFINITY);
  }
  afterNodes.sort((a, b) => {
    const ca = centre.get(`a:${a.id}`)!;
    const cb = centre.get(`a:${b.id}`)!;
    if (ca !== cb) return ca < cb ? -1 : 1;
    return treeOrder((node) => node.itemsAfter, nameAfter)(a, b);
  });
  const after: AlluvialBlock[] = afterNodes.map((node) => {
    const path = pathOf(node);
    const parent = node.parentAfter === null ? null : byId.get(node.parentAfter);
    return {
      key: `a:${node.id}`,
      side: "after",
      kind: node.existedBefore ? "topic" : "new",
      topicId: node.id,
      name: nameAfter(node),
      notes: node.itemsAfter,
      delta: node.itemsAfter - (node.existedBefore ? node.itemsBefore : 0),
      path,
      wasName: path?.renamed ? nameBefore(node) : null,
      parentName: path?.moved ? (parent ? (parent.titleAfter ?? null) : null) : null,
      topics: 1,
      unchanged: isUnchanged(node)
    };
  });
  if (foldTopics > 0) after.push(foldBlock("after"));
  if (toNone > 0) after.push(noneBlock("after", toNone));
  // One order for the ribbons whatever the read's: by their ends' places.
  const afterIndex = new Map(after.map((block, index) => [block.key, index]));
  ribbons.sort(
    (a, b) =>
      (beforeIndex.get(a.from) ?? 0) - (beforeIndex.get(b.from) ?? 0) ||
      (afterIndex.get(a.to) ?? 0) - (afterIndex.get(b.to) ?? 0) ||
      byKey(a.key, b.key)
  );

  // Impact numbers.
  const top = nodes.filter(
    (node) =>
      (node.parentBefore === null || !byId.has(node.parentBefore)) &&
      (node.parentAfter === null || !byId.has(node.parentAfter))
  );
  const moved = sum(flows.map((flow) => flow.items)) + diff.flowsHidden;
  // A note that leaves the tree has no path after, so `pathChanged` never counts it.
  const outOfTree = sum(flows.filter((flow) => flow.to === null).map((flow) => flow.items));
  const newPath = sum(top.map((node) => node.pathChanged));
  const renames = blocks
    .filter((node) => pathOf(node)?.renamed)
    .map((node) => ({ from: nameBefore(node), to: nameAfter(node) }));
  const impact: AlluvialImpact = {
    newPath,
    moved,
    outOfTree,
    pathOnly: Math.max(0, newPath - (moved - outOfTree)),
    newTopics: blocks.filter((node) => !node.existedBefore && node.existsAfter).length,
    leaving: blocks.filter((node) => node.existedBefore && !node.existsAfter).length,
    renamed: renames.length,
    relocated: blocks.filter((node) => pathOf(node)?.moved).length,
    lostConnections: 0
  };

  // The table: the drawn topics in the order of the after side (the leaving ones where their
  // notes went), then the folded topics.
  const blockName = new Map<string, string>();
  for (const block of [...before, ...after]) blockName.set(block.key, block.name);
  const leaving = new Set(before.filter((block) => block.kind === "leaves").map((b) => b.key));
  const isNew = new Set(after.filter((block) => block.kind === "new").map((b) => b.key));
  const rowOf = (node: TopicDiffNode): AlluvialRow => {
    const b = `b:${node.id}`;
    const a = `a:${node.id}`;
    const sources = ribbons
      .filter((ribbon) => ribbon.kind === "moved" && ribbon.to === a)
      .map((ribbon) => ({
        key: ribbon.from,
        name: blockName.get(ribbon.from) ?? "",
        notes: ribbon.notes,
        leaves: leaving.has(ribbon.from)
      }))
      .sort((x, y) => y.notes - x.notes || byKey(x.key, y.key));
    const targets = ribbons
      .filter((ribbon) => ribbon.kind === "moved" && ribbon.from === b)
      .map((ribbon) => ({
        key: ribbon.to,
        name: blockName.get(ribbon.to) ?? "",
        notes: ribbon.notes,
        isNew: isNew.has(ribbon.to)
      }))
      .sort((x, y) => y.notes - x.notes || byKey(x.key, y.key));
    const path = pathOf(node);
    const parent = node.parentAfter === null ? null : byId.get(node.parentAfter);
    const folded = foldedIds.has(node.id);
    return {
      key: node.id,
      topicId: node.id,
      name: node.existsAfter ? nameAfter(node) : nameBefore(node),
      wasName: path?.renamed ? nameBefore(node) : null,
      kind: !node.existedBefore ? "new" : !node.existsAfter ? "leaves" : "topic",
      path,
      unchanged: isUnchanged(node),
      before: node.existedBefore ? node.itemsBefore : null,
      after: node.existsAfter ? node.itemsAfter : null,
      delta: (node.existsAfter ? node.itemsAfter : 0) - (node.existedBefore ? node.itemsBefore : 0),
      blockKeys: folded
        ? ["b:fold", "a:fold"]
        : [node.existedBefore ? b : null, node.existsAfter ? a : null].filter(
            (key): key is string => key !== null
          ),
      sources,
      targets,
      parentName: path?.moved ? (parent ? (parent.titleAfter ?? null) : null) : null
    };
  };
  const afterRank = new Map(after.map((block, index) => [block.key, index]));
  // A leaving topic sits in the table where most of its notes went.
  const rankOf = (node: TopicDiffNode): number => {
    if (node.existsAfter) return afterRank.get(`a:${node.id}`) ?? after.length;
    const main = ribbons
      .filter((ribbon) => ribbon.from === `b:${node.id}`)
      .sort((x, y) => y.notes - x.notes || byKey(x.to, y.to))[0];
    return main ? (afterRank.get(main.to) ?? after.length) + 0.5 : after.length;
  };
  const rows = [
    ...drawn
      .slice()
      .sort((a, b) => rankOf(a) - rankOf(b) || inTree(a, b))
      .map(rowOf),
    ...folded.map(rowOf)
  ];

  const notes = {
    before: sum(before.map((block) => block.notes)),
    after: sum(after.map((block) => block.notes))
  };
  const countTopics = (side: AlluvialBlock[]) =>
    sum(side.filter((block) => block.kind !== "none").map((block) => block.topics));
  return {
    before,
    after,
    ribbons,
    impact,
    topics: { before: countTopics(before), after: countTopics(after) },
    notes,
    scope,
    renames,
    hiddenMoves: diff.flowsHidden + unplacedFlows,
    hiddenTopics: diff.hidden,
    clamped: diff.countsClamped,
    rows,
    hiddenSiblings
  };
}

/** The ribbons that leave (`side` before) or reach (`side` after) a block, in drawing order. */
export function ribbonsAt(model: AlluvialModel, block: AlluvialBlock): AlluvialRibbon[] {
  const other = new Map(
    (block.side === "before" ? model.after : model.before).map((entry, index) => [entry.key, index])
  );
  const end = (ribbon: AlluvialRibbon) => (block.side === "before" ? ribbon.to : ribbon.from);
  return model.ribbons
    .filter((ribbon) => (block.side === "before" ? ribbon.from : ribbon.to) === block.key)
    .sort((a, b) => (other.get(end(a)) ?? 0) - (other.get(end(b)) ?? 0) || byKey(a.key, b.key));
}

/** Whether a diff is a topic diff (the only kind the alluvial draws). */
export function isTopicDiff(diff: ChangesDiff): diff is TopicDiff {
  return diff.kind === "topic";
}
