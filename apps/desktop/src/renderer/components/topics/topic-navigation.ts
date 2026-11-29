import type {
  TopicItemLeaf,
  TopicNodeSummary,
  TopicNotes,
  TopicPathEntry,
  TopicTree,
  TopicsChangedEvent
} from "@app/domain";
import type { RecentTarget } from "../../lib/view-history";

/**
 * The navigator's model, without React or the DOM: what a branch of the tree holds, how branches
 * flatten into outline rows, what a key does, which rows a scrolled list renders and which branches
 * a pushed change touches. The store loads and the views draw; both are driven by these functions.
 */

/**
 * A topic's notes, as every screen counts them (T233 round 3: the navigator printed items, 41 and
 * 21, where Home, the Map and the Grafo print notes, 40 and 20; a placed source is an item, never a
 * note). `noteItems` is the read's notes split (FU-09); an answer without it falls back to items.
 */
export const nodeNotes = (node: { items: number; noteItems?: number | undefined }): number =>
  node.noteItems ?? node.items;

/** Every row is this tall (the 4 px grid), which is what lets a long tree render only a window. */
export const navRowHeight = 28;
/** Children asked for per `topics.tree` page, leaves peeked per branch and leaves per page. */
export const navLimits = {
  children: 100,
  childrenMax: 200,
  peek: 5,
  peekMax: 50,
  page: 50
} as const;

/** Branches are keyed by their parent topic; the root's has this key. */
export const rootBranchKey = "root";
/** The expansion key of the Unsorted group (the root's own leaves). */
export const unsortedKey = "unsorted";
export const branchKeyOf = (parentId: string | null): string => parentId ?? rootBranchKey;

/** Pagination of something a branch holds beyond its first answer. */
export type MoreState = "idle" | "loading" | "error";

/** What one `topics.tree` answer gave, plus the pages read after it. */
export interface BranchData {
  parent: TopicNodeSummary;
  nodes: readonly TopicNodeSummary[];
  nextCursor: string | null;
  items: readonly TopicItemLeaf[];
  /** Leaves of the parent that `items` leaves out. */
  moreItems: number;
  /** The cursor of the next `topics.notes` page, once leaves were read past the peek. */
  itemsCursor: string | null;
  generation: number;
}

export interface Branch {
  phase: "loading" | "ready" | "error";
  /** The last answer. A failed refresh keeps showing it. */
  data: BranchData | null;
  moreTopics: MoreState;
  moreItems: MoreState;
}

export const emptyBranch = (phase: Branch["phase"], data: BranchData | null = null): Branch => ({
  phase,
  data,
  moreTopics: "idle",
  moreItems: "idle"
});

export function branchDataFromTree(tree: TopicTree): BranchData {
  return {
    parent: tree.parent,
    nodes: tree.nodes,
    nextCursor: tree.nextCursor,
    items: tree.items,
    moreItems: tree.moreItems,
    itemsCursor: null,
    generation: tree.generation
  };
}

const leafKey = (leaf: TopicItemLeaf) => `${leaf.kind}:${leaf.id}:${leaf.role}`;

/** More children appended; a topic that moved between two pages is listed once. */
export function appendNodes(data: BranchData, tree: TopicTree): BranchData {
  const known = new Set(data.nodes.map((node) => node.id));
  return {
    ...data,
    nodes: [...data.nodes, ...tree.nodes.filter((node) => !known.has(node.id))],
    nextCursor: tree.nextCursor,
    generation: Math.max(data.generation, tree.generation)
  };
}

/**
 * More leaves read. `first` is a page read from the start (it repeats the leaves already shown, in
 * the same order); later pages follow the cursor. The count of what is left follows the total the
 * first answer reported, and a cursor that is still set always leaves at least one.
 */
export function withItemsPage(data: BranchData, page: TopicNotes, first: boolean): BranchData {
  const total = data.items.length + data.moreItems;
  let items: TopicItemLeaf[];
  if (first) items = [...page.items];
  else {
    const known = new Set(data.items.map(leafKey));
    items = [...data.items, ...page.items.filter((leaf) => !known.has(leafKey(leaf)))];
  }
  const remaining = page.nextCursor === null ? 0 : Math.max(1, total - items.length);
  return { ...data, items, moreItems: remaining, itemsCursor: page.nextCursor };
}

// ---------------------------------------------------------------------------
// Rows

/** What the places above the tree (Pinned and Recents) list. */
export interface PlaceEntry {
  /** `memora://<kind>/<id>` as the history stores it. */
  address: string;
  /** An entity is listed too: it is opened like the rest and has no place in the tree. */
  kind: "topic" | "note" | "source" | "entity";
  /** For a topic: the live topic the entry leads to (a retired one resolves to its successor). */
  id: string;
  /** Null for a topic that is not named yet; the view says "Unnamed topic". */
  title: string | null;
  /** Pinned in the history (a pinned topic is also protected, docs D28). */
  pinned: boolean;
  /** Items in a topic's subtree; null for notes, sources and while unknown. */
  count: number | null;
  health: TopicNodeSummary["health"] | null;
  management: TopicNodeSummary["management"] | null;
  /** Where a note or source opens in the Library; null for topics. */
  source: RecentTarget | null;
}

interface RowBase {
  key: string;
  level: number;
  parentKey: string | null;
  posInSet: number;
  setSize: number;
}
export interface TopicRow extends RowBase {
  type: "topic";
  node: TopicNodeSummary;
  expandable: boolean;
  expanded: boolean;
}
export interface LeafRow extends RowBase {
  type: "leaf";
  leaf: TopicItemLeaf;
  /** The leaf waits at an internal topic (docs D27); the Unsorted group's leaves all do. */
  waiting: boolean;
}
export interface UnsortedRow extends RowBase {
  type: "unsorted";
  /** The notes with no place (the root's current notes, Home's "sem lugar"); its group lists every item. */
  count: number;
  expandable: true;
  expanded: boolean;
}
/**
 * Sibling topics that are not named yet, folded into one quiet row (gate U2, the interactions'
 * first reading: the first import drew five identical "Tópico sem nome" rows). The engine names a
 * topic after the import settles; until then the row says how many topics are being organised and
 * what they hold, and opens to their rows when the person asks. A topic leaves it once named.
 */
export interface UnnamedRow extends RowBase {
  type: "unnamed";
  /** The unnamed topics it holds, in the branch's order. */
  topicIds: string[];
  /** Notes placed in their subtrees (their rows' counts added up: `nodeNotes`). */
  items: number;
  expandable: true;
  expanded: boolean;
}
export interface MoreRow extends RowBase {
  type: "more";
  what: "topics" | "items";
  /** The topic whose children or leaves continue; null for the root. */
  parentId: string | null;
  remaining: number | null;
  state: MoreState;
  /**
   * The leaves are a window around the open leaf (design record 5.3): the rest is on the topic's
   * page, which this row opens, instead of reading more into the tree.
   */
  window?: boolean;
}
export interface StatusRow extends RowBase {
  type: "status";
  state: "loading" | "error";
  parentId: string | null;
}
export interface PlaceRow extends RowBase {
  type: "place";
  place: PlaceEntry;
}
export type NavRow = TopicRow | LeafRow | UnsortedRow | UnnamedRow | MoreRow | StatusRow | PlaceRow;

export type ExpandableRow = TopicRow | UnsortedRow | UnnamedRow;
export const isExpandableRow = (row: NavRow): row is ExpandableRow =>
  (row.type === "topic" || row.type === "unsorted" || row.type === "unnamed") && row.expandable;

export const topicKey = (id: string) => `t:${id}`;
/** The key of a branch's folded unnamed topics; it is also the key the expanded set keeps. */
export const unnamedKey = (owner: string) => `u:${owner}`;
/** Unnamed siblings fold into one row from two on: a lone one is no repetition, its row stays. */
export const unnamedFoldMin = 2;
const moreKey = (parentKey: string, what: MoreRow["what"]) => `m:${parentKey}:${what}`;
const statusKey = (parentKey: string) => `s:${parentKey}`;

/** A topic offers a chevron when it has subtopics or leaves of its own. */
export const topicExpandable = (node: TopicNodeSummary) =>
  node.children > 0 || node.directItems > 0;

type Draft = { row: NavRow; node?: TopicNodeSummary; members?: TopicNodeSummary[] };

/** The note or source open in the top panel, and the topic that holds it: the tree follows it. */
export interface LeafFocus {
  topicId: string;
  kind: "note" | "source";
  id: string;
  /**
   * The leaf the window is cut around (F7 finding 10): left out, the focused leaf itself; null, no
   * window (the person already sees the topic's list, which a switch of note leaves as it is); a
   * leaf, the window already on screen, kept while the focused leaf is inside it.
   */
  around?: { kind: "note" | "source"; id: string } | null;
}

/** The key of a leaf's row under a topic. */
export const leafRowKey = (
  topicId: string,
  leaf: Pick<TopicItemLeaf, "kind" | "id" | "role">
): string => `l:${topicKey(topicId)}:${leaf.kind}:${leaf.id}:${leaf.role}`;

/** A leaf row stands for this note or source. */
export const isFocusedLeaf = (row: NavRow, focus: Pick<LeafFocus, "kind" | "id"> | null) =>
  focus !== null && row.type === "leaf" && row.leaf.kind === focus.kind && row.leaf.id === focus.id;

/** Leaves the window around the open leaf draws: the open one and its two neighbours. */
const leafWindowSize = 3;

/**
 * The leaves a branch draws. Under the topic of the open object the tree shows a window, not the
 * list (design record 5.3): the open leaf, its two neighbours, and "more" for the rest. The window
 * is cut from the topic's own (primary) leaves, the set its row counts (`directItems`), so the
 * window's rows plus `hidden` always make that count; a note placed here only as "also in" is
 * listed under its own topic. Without the open leaf here the branch lists every leaf it read.
 */
export function leafWindow(
  items: readonly TopicItemLeaf[],
  parentId: string | null,
  focus: LeafFocus | null,
  directItems: number
): { items: readonly TopicItemLeaf[]; hidden: number; windowed: boolean } {
  const own = items.filter((leaf) => leaf.role === "primary");
  const anchor = focus === null ? null : focus.around === undefined ? focus : focus.around;
  const at =
    focus !== null && anchor !== null && focus.topicId === parentId
      ? own.findIndex((leaf) => leaf.kind === anchor.kind && leaf.id === anchor.id)
      : -1;
  if (at < 0) return { items, hidden: 0, windowed: false };
  const start = Math.max(0, Math.min(at - 1, own.length - leafWindowSize));
  const shown = own.slice(start, start + leafWindowSize);
  return { items: shown, hidden: Math.max(0, directItems - shown.length), windowed: true };
}

/** Outline rows of one parent's children: subtopics, then its leaves, each group with its "more". */
function branchRows(
  branches: ReadonlyMap<string, Branch>,
  expanded: ReadonlySet<string>,
  parentId: string | null,
  parentKey: string | null,
  level: number,
  out: NavRow[],
  options: {
    leaves: boolean;
    waiting: boolean;
    focus: LeafFocus | null;
    /** The topic open in the top panel: its leaves fold into one row. */
    openTopicId?: string | null;
    /** The summary the parent's own row draws (its count); the branch's `parent` when none. */
    node?: TopicNodeSummary;
  }
): void {
  const branchKey = branchKeyOf(parentId);
  const branch = branches.get(branchKey);
  const data = branch?.data ?? null;
  const owner = parentKey ?? rootBranchKey;
  const drafts: Draft[] = [];
  const base = (key: string): RowBase => ({ key, level, parentKey, posInSet: 0, setSize: 0 });
  if (!data) {
    if (branch?.phase !== "ready") {
      drafts.push({
        row: {
          ...base(statusKey(owner)),
          type: "status",
          state: branch?.phase === "error" ? "error" : "loading",
          parentId
        }
      });
    }
  } else {
    const unnamed = data.nodes.filter((node) => node.title === null);
    const folded = unnamed.length >= unnamedFoldMin;
    for (const node of data.nodes) {
      if (folded && node.title === null) continue;
      drafts.push({ node, row: topicRow(node, base(topicKey(node.id)), expanded) });
    }
    if (folded) {
      const key = unnamedKey(owner);
      // The fold opens when the person opens it, and on its own when the tree has to show what is
      // inside it: an open branch of one of its topics, the open topic, or the open note's topic.
      const holdsOpen = unnamed.some(
        (node) =>
          expanded.has(node.id) ||
          node.id === options.openTopicId ||
          node.id === options.focus?.topicId
      );
      drafts.push({
        members: unnamed,
        row: {
          ...base(key),
          type: "unnamed",
          topicIds: unnamed.map((node) => node.id),
          items: unnamed.reduce((total, node) => total + nodeNotes(node), 0),
          expandable: true,
          expanded: expanded.has(key) || holdsOpen
        }
      });
    }
    if (data.nextCursor !== null) {
      drafts.push({
        row: {
          ...base(moreKey(owner, "topics")),
          type: "more",
          what: "topics",
          parentId,
          remaining: null,
          state: branch?.moreTopics ?? "idle"
        }
      });
    }
    // The leaves the parent's row counts: its primary placements (`directItems`; a topic's row
    // counts them plus its subtopics' rows, so fold or window + subtopic rows = the row's count).
    // The branch's leaves also list notes placed here only as "also in", which no count holds.
    const own = (options.node ?? data.parent).directItems;
    // The open topic lists its leaves like any open branch. Until the owner's trial (2026-11-29) it
    // folded them into one row, "N itens no painel" (design record 5.3): he asked that opening a
    // topic never hide its notes in the tree.
    if (options.leaves) {
      const shown = leafWindow(data.items, parentId, options.focus, own);
      for (const leaf of shown.items) {
        drafts.push({
          row: {
            ...base(`l:${owner}:${leaf.kind}:${leaf.id}:${leaf.role}`),
            type: "leaf",
            leaf,
            waiting: options.waiting && leaf.unsorted
          }
        });
      }
      // The plain list's "mais N" counts the topic's own leaves not listed yet, so the rows it
      // lists of them plus N make the row's count; an "also in" row keeps its mark and is counted
      // under its own topic. The read lists the primary leaves first: once they are all listed,
      // nothing of the row's count is left to read.
      const primaries = shown.items.filter((leaf) => leaf.role === "primary").length;
      const remaining = shown.windowed
        ? shown.hidden
        : data.moreItems > 0
          ? Math.max(0, own - primaries)
          : 0;
      if (remaining > 0) {
        drafts.push({
          row: {
            ...base(moreKey(owner, "items")),
            type: "more",
            what: "items",
            parentId,
            remaining,
            state: shown.windowed ? "idle" : (branch?.moreItems ?? "idle"),
            ...(shown.windowed ? { window: true } : {})
          }
        });
      }
    }
  }
  const openBranch = (row: NavRow, node: TopicNodeSummary, at: number) => {
    if (row.type !== "topic" || !row.expanded) return;
    branchRows(branches, expanded, node.id, row.key, at + 1, out, {
      leaves: true,
      waiting: true,
      focus: options.focus,
      openTopicId: options.openTopicId ?? null,
      node
    });
  };
  drafts.forEach((draft, index) => {
    draft.row.posInSet = index + 1;
    draft.row.setSize = drafts.length;
    out.push(draft.row);
    if (draft.node) openBranch(draft.row, draft.node, level);
    if (draft.members && draft.row.type === "unnamed" && draft.row.expanded) {
      const group = draft.row.key;
      draft.members.forEach((node, at) => {
        const row = topicRow(
          node,
          {
            key: topicKey(node.id),
            level: level + 1,
            parentKey: group,
            posInSet: at + 1,
            setSize: draft.members!.length
          },
          expanded
        );
        out.push(row);
        openBranch(row, node, level + 1);
      });
    }
  });
}

/** One topic's row: a chevron when it has something inside, open when the person opened it. */
function topicRow(node: TopicNodeSummary, row: RowBase, expanded: ReadonlySet<string>): TopicRow {
  return {
    ...row,
    type: "topic",
    node,
    expandable: topicExpandable(node),
    expanded: topicExpandable(node) && expanded.has(node.id)
  };
}

/**
 * The Topics tree: the root's children as the top level, open topics showing their branch. A
 * hoisted tree (`hoistId`, "Show only this branch") starts at that topic: its subtopics and its
 * own leaves are the top level. `focus` is the note or source open in the top panel: its topic
 * draws a window of leaves around it. `openTopicId` is the topic open in the top panel: its leaves
 * fold into one row.
 */
export function topicRows(
  branches: ReadonlyMap<string, Branch>,
  expanded: ReadonlySet<string>,
  hoistId: string | null = null,
  focus: LeafFocus | null = null,
  openTopicId: string | null = null
): NavRow[] {
  const out: NavRow[] = [];
  if (hoistId !== null) {
    branchRows(branches, expanded, hoistId, null, 1, out, {
      leaves: true,
      waiting: true,
      focus,
      openTopicId
    });
    return out;
  }
  if (!branches.get(rootBranchKey)?.data) return out;
  branchRows(branches, expanded, null, null, 1, out, {
    leaves: false,
    waiting: false,
    focus,
    openTopicId
  });
  return out;
}

/** The Unsorted group (docs D27): the root's own leaves, shown only while there are some. */
export function unsortedRows(
  branches: ReadonlyMap<string, Branch>,
  expanded: ReadonlySet<string>
): NavRow[] {
  const data = branches.get(rootBranchKey)?.data;
  if (!data || data.parent.unsorted === 0) return [];
  const open = expanded.has(unsortedKey);
  const rows: NavRow[] = [
    {
      type: "unsorted",
      key: unsortedKey,
      level: 1,
      parentKey: null,
      posInSet: 1,
      setSize: 1,
      count: data.parent.directNoteItems ?? data.parent.unsorted,
      expandable: true,
      expanded: open
    }
  ];
  if (!open) return rows;
  const group: NavRow[] = [];
  const level = 2;
  const parentKey = unsortedKey;
  for (const leaf of data.items) {
    group.push({
      type: "leaf",
      key: `l:${unsortedKey}:${leaf.kind}:${leaf.id}:${leaf.role}`,
      level,
      parentKey,
      posInSet: 0,
      setSize: 0,
      leaf,
      waiting: false
    });
  }
  if (data.moreItems > 0) {
    group.push({
      type: "more",
      key: moreKey(unsortedKey, "items"),
      level,
      parentKey,
      posInSet: 0,
      setSize: 0,
      what: "items",
      parentId: null,
      remaining: data.moreItems,
      state: branches.get(rootBranchKey)?.moreItems ?? "idle"
    });
  }
  group.forEach((row, index) => {
    row.posInSet = index + 1;
    row.setSize = group.length;
  });
  return [...rows, ...group];
}

/** Pinned or recent entries as a flat outline. */
export function placeRows(places: readonly PlaceEntry[], group: "pinned" | "recents"): NavRow[] {
  return places.map((place, index) => ({
    type: "place",
    key: `p:${group}:${place.address}`,
    level: 1,
    parentKey: null,
    posInSet: index + 1,
    setSize: places.length,
    place
  }));
}

/** What the Topics section shows, from the root branch alone. */
export type RootState = "loading" | "error" | "preparing" | "empty" | "tree";

/**
 * `emptyLibrary`: the engine says the library holds nothing and is not building a tree, so a missing
 * tree is "empty" (nothing is running), not "preparing" (something is).
 */
export function rootState(root: Branch | undefined, emptyLibrary = false): RootState {
  if (!root) return "loading";
  if (!root.data) {
    if (root.phase === "error") return "error";
    if (root.phase === "loading") return "loading";
    return emptyLibrary ? "empty" : "preparing";
  }
  return root.data.parent.items === 0 && root.data.nodes.length === 0 ? "empty" : "tree";
}

// ---------------------------------------------------------------------------
// Keyboard

export type NavAction =
  | { type: "focus"; key: string }
  | { type: "expand" | "collapse"; key: string }
  | { type: "activate"; key: string }
  | { type: "none" };
const none: NavAction = { type: "none" };

/**
 * What a key does on the row at `index` (an ARIA tree with one tab stop): arrows move, Home and End
 * jump, Right opens a branch or enters it, Left closes it or goes to the parent, Enter and Space
 * open the row's object.
 */
export function navigationAction(rows: readonly NavRow[], index: number, key: string): NavAction {
  const row = rows[index];
  if (!row) return none;
  const focus = (target: NavRow | undefined): NavAction =>
    target ? { type: "focus", key: target.key } : none;
  switch (key) {
    case "ArrowDown":
      return focus(rows[index + 1]);
    case "ArrowUp":
      return focus(rows[index - 1]);
    case "Home":
      return focus(rows[0]);
    case "End":
      return focus(rows[rows.length - 1]);
    case "ArrowRight": {
      if (!isExpandableRow(row)) return none;
      if (!row.expanded) return { type: "expand", key: row.key };
      const next = rows[index + 1];
      return next?.parentKey === row.key ? focus(next) : none;
    }
    case "ArrowLeft": {
      if (isExpandableRow(row) && row.expanded) return { type: "collapse", key: row.key };
      return row.parentKey
        ? focus(rows.find((candidate) => candidate.key === row.parentKey))
        : none;
    }
    case "Enter":
    case " ":
      return { type: "activate", key: row.key };
    default:
      return none;
  }
}

/** The row to keep as the tab stop: the remembered one while it exists, else the first. */
export function rovingKey(rows: readonly NavRow[], remembered: string | null): string | null {
  if (remembered !== null && rows.some((row) => row.key === remembered)) return remembered;
  return rows[0]?.key ?? null;
}

// ---------------------------------------------------------------------------
// Windowing

/** The rows a scroll position shows: indexes of the first and the one after the last. */
export interface RowViewport {
  first: number;
  end: number;
}

/**
 * Rows between `top` and `top + height` pixels of a list of `count` rows. `top` may be negative
 * (the list starts below the visible area) and the answer is always inside the list.
 */
export function viewportRows(top: number, height: number, count: number): RowViewport {
  const first = Math.min(count, Math.max(0, Math.floor(top / navRowHeight)));
  const end = Math.min(count, Math.max(first, Math.ceil((top + height) / navRowHeight)));
  return { first, end };
}

/** A line of a row's name that wraps (a topic, the open row and its ancestors). */
export const navLineHeight = 20;
/** Rows drawn beyond the ones in view, so a fast scroll does not show blanks. */
export const navOverscan = 10;

/**
 * The rows that must show their whole name: the open object (a topic, or the note or source the
 * tree follows) and every ancestor of it in the list (the nearest earlier row of each lower level),
 * never cut by a width and set semibold (design record 5.3). A list without the open object has
 * none.
 */
export function openPathKeys(
  rows: readonly NavRow[],
  selectedTopicId: string | null,
  selectedLeaf: Pick<LeafFocus, "kind" | "id"> | null = null
): ReadonlySet<string> {
  const keys = new Set<string>();
  if (selectedTopicId === null && selectedLeaf === null) return keys;
  rows.forEach((row, index) => {
    const open =
      (selectedTopicId !== null &&
        ((row.type === "topic" && row.node.id === selectedTopicId) ||
          (row.type === "place" &&
            row.place.kind === "topic" &&
            row.place.id === selectedTopicId))) ||
      isFocusedLeaf(row, selectedLeaf);
    if (!open) return;
    keys.add(row.key);
    let level = row.level;
    for (let at = index - 1; at >= 0 && level > 1; at -= 1) {
      const earlier = rows[at]!;
      if (earlier.level < level) {
        keys.add(earlier.key);
        level = earlier.level;
      }
    }
  });
  return keys;
}

/**
 * Where each row of a windowed list sits, and the list's height: a row is `navRowHeight` tall plus
 * one `navLineHeight` for every extra line its name wraps to (`lines` is the line count of the rows
 * that wrap; any other row has one). Topics wrap, so the window finds its rows by these tops
 * ({@link viewportByTops}); a row not drawn yet counts as one line until it says otherwise.
 */
export function rowTops(
  rows: readonly NavRow[],
  lines: (row: NavRow) => number
): { tops: number[]; height: number } {
  const tops: number[] = [];
  let top = 0;
  for (const row of rows) {
    tops.push(top);
    top += navRowHeight + (Math.max(1, lines(row)) - 1) * navLineHeight;
  }
  return { tops, height: top };
}

/**
 * The rows of a list whose rows differ in height (`tops` from {@link rowTops}) that lie in a
 * viewport counted in `navRowHeight` steps of pixels (what the row window reports): the first row
 * that reaches into it and the one after the last that starts in it.
 */
export function viewportByTops(tops: readonly number[], viewport: RowViewport): RowViewport {
  const top = viewport.first * navRowHeight;
  const bottom = viewport.end * navRowHeight;
  // The last row that starts at or above the top, then the first that starts at or below the bottom.
  let low = 0;
  let high = tops.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((tops[middle] ?? 0) <= top) low = middle + 1;
    else high = middle;
  }
  const first = Math.max(0, low - 1);
  let end = first;
  while (end < tops.length && (tops[end] ?? 0) < bottom) end += 1;
  return { first: Math.min(first, tops.length), end: Math.max(end, Math.min(first, tops.length)) };
}

/**
 * The row indexes to render: the viewport with an overscan on both sides, and the rows that must
 * exist whatever the scroll (the one holding focus, so the tab stop never disappears).
 */
export function windowIndexes(
  count: number,
  viewport: RowViewport,
  overscan: number,
  forced: readonly number[] = []
): number[] {
  const indexes = new Set<number>();
  const from = Math.max(0, viewport.first - overscan);
  const to = Math.min(count, viewport.end + overscan);
  for (let index = from; index < to; index += 1) indexes.add(index);
  for (const index of forced) if (index >= 0 && index < count) indexes.add(index);
  return [...indexes].sort((a, b) => a - b);
}

// ---------------------------------------------------------------------------
// Pushed changes

/** Changes pushed while they could not be applied yet, merged. */
export interface PendingChange {
  /** The change was too broad to list (or a read failed): treat every branch as touched. */
  all: boolean;
  ids: ReadonlySet<string>;
}
export const noChange: PendingChange = { all: false, ids: new Set() };

export function mergeChange(pending: PendingChange, event: Pick<TopicsChangedEvent, "topicIds">) {
  if (pending.all) return pending;
  if (event.topicIds === null) return { all: true, ids: new Set<string>() };
  if (event.topicIds.length === 0) return pending;
  return { all: false, ids: new Set([...pending.ids, ...event.topicIds]) };
}
export const hasChange = (change: PendingChange) => change.all || change.ids.size > 0;
export const touches = (change: PendingChange, id: string) => change.all || change.ids.has(id);

/**
 * Whether the root has no tree to show yet: its read found none (the library has no tree), found
 * one with no topic and no item, or is still in flight with nothing shown (its answer may predate
 * the change). The first tree's change names topics the root never listed, so no listed id can
 * match it: any change reads such a root again. A failed read waits for its Try again.
 */
export function rootAwaitsTree(branches: ReadonlyMap<string, Branch>): boolean {
  const root = branches.get(rootBranchKey);
  if (!root || root.phase === "error") return false;
  return !root.data || (root.data.nodes.length === 0 && root.data.parent.items === 0);
}

/**
 * Branches whose own topic, or one of whose listed children, a change touched; and the root while
 * it awaits its first tree (`rootAwaitsTree`), which any change touches.
 */
export function touchedBranches(
  branches: ReadonlyMap<string, Branch>,
  change: PendingChange
): string[] {
  const keys: string[] = [];
  for (const [key, branch] of branches) {
    const data = branch.data;
    if (!data) continue;
    if (touches(change, data.parent.id) || data.nodes.some((node) => touches(change, node.id))) {
      keys.push(key);
    }
  }
  if (hasChange(change) && !keys.includes(rootBranchKey) && rootAwaitsTree(branches))
    keys.push(rootBranchKey);
  return keys;
}

/**
 * Branches whose rows are on screen: the root's (its tree, or the line or box that stands for it
 * while it has none), and the branch of every open topic whose own row is shown. Only these are
 * read again on a change; the others are dropped and read when opened.
 */
export function visibleBranchKeys(
  branches: ReadonlyMap<string, Branch>,
  expanded: ReadonlySet<string>
): Set<string> {
  const visible = new Set<string>();
  if (branches.has(rootBranchKey)) visible.add(rootBranchKey);
  const walk = (key: string) => {
    const data = branches.get(key)?.data;
    if (!data) return;
    visible.add(key);
    for (const node of data.nodes)
      if (expanded.has(node.id) && topicExpandable(node)) walk(node.id);
  };
  walk(rootBranchKey);
  return visible;
}

/** Open topics that are on screen but whose branch was never read (or was dropped). */
export function unreadOpenTopics(
  branches: ReadonlyMap<string, Branch>,
  expanded: ReadonlySet<string>
): string[] {
  const missing: string[] = [];
  const walk = (key: string) => {
    const data = branches.get(key)?.data;
    if (!data) return;
    for (const node of data.nodes) {
      if (!expanded.has(node.id) || !topicExpandable(node)) continue;
      if (!branches.has(node.id)) missing.push(node.id);
      else walk(node.id);
    }
  };
  walk(rootBranchKey);
  return missing;
}

/** The topics to open so that the last entry of `path` shows: its ancestors, root excluded. */
export function ancestorsToOpen(path: readonly TopicPathEntry[], rootId: string | null): string[] {
  return path
    .slice(0, -1)
    .map((entry) => entry.id)
    .filter((id) => id !== rootId);
}

/** A failure the read side reports for a cursor that no longer matches (reload from the start). */
export const isStaleCursor = (error: unknown) => String(error).includes("topics.errors.stale");
