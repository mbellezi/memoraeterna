import { hierarchy } from "d3-hierarchy";
import type { MessageKey, Translator } from "@app/i18n";
import type { ObjectNeighborhoodPlace, TopicShapeNode } from "@app/domain";

import {
  countPhrase,
  formatCount,
  joinPhrases,
  kindOrder,
  kindPhrase,
  pluralize
} from "../../../../components/viz";
import type { RelationKind } from "../../../../components/viz";
import type { DialDirection, DialNeighbour } from "../../../../components/viz/dial/dial-model";
import { isSingular } from "../../../../lib/plural";

/**
 * Ramo's model (F6 T216, D10; design §5.3 and the accepted 40-topic frame,
 * `.cache/f6/design/ramo-40/notes.md`): one branch of the topic tree as an outline of rows, the
 * selected note's way to the root, and where each of its connections ends. A pure function of the
 * three reads (`topics.shape`, `topics.notes`, `objects.neighborhood`), the open topics and the
 * translator; the geometry is `ramo-layout.ts`'s.
 *
 * The rules, each stated once here and pinned by `ramo-model.test.ts`:
 *
 * - **Columns.** The branch draws at most `ramoLevels` (3) topic levels below its root, then the
 *   notes. The root itself has no column: it is named once, in the crumb line above the heads.
 * - **Hoist.** The drawn root is the branch's root unless the selected note sits deeper than the
 *   three levels hold; then it is the note's ancestor three levels above the note's topic, and the
 *   crumb names every topic from the area down to it (`drawnRootOf`).
 * - **Default open** (`defaultOpen`): every topic on the selected note's path, and each topic of
 *   the first level that has subtopics, one level down ("the path plus one level elsewhere"). A
 *   topic of the last level opens only to list its notes. With no note picked and nothing opened
 *   so, the largest first-level topic with notes of its own opens (the first view lists notes).
 * - **Listed notes** (`listedNotes`): an open topic lists the selected note when it is placed
 *   there, every connected note placed there, and, while fewer than `ramoMinListed` are listed,
 *   the first notes of its own page; the rest is one row ("+k notas ›" for a topic without
 *   subtopics, the dashed "notas diretas k" box for one with them). A topic of the last column
 *   with subtopics adds "+N notas em subtópicos ›" for the notes below them.
 * - **A pick keeps the outline still** (F7 finding 7: "ao clicar na nota, não
 *   deveria mudar de posição"): the notes an open topic listed when a note was picked (`kept`) stay
 *   listed, in their order; no connected note is added above them (a connection to a note not
 *   listed ends on the topic's remainder row), the picked note is added after them only when it
 *   was not listed, and the page fills after them up to the floor. The drawn root of the pick is
 *   kept too (`keptRoot`) while the picked note is placed under it.
 * - **One row per note.** A note is listed once, under its primary placement (`home`), and counted
 *   once; a page note placed elsewhere is skipped (secondary placements, round 2 item D).
 * - **Where a connection ends** (`targetKeyOf`): on the deepest drawn row of the neighbour's path:
 *   its own row when its topic is open, else the first collapsed topic on the way, else the
 *   "+N notas em subtópicos" row of the last drawn topic. A connection whose way is drawn is in
 *   the branch; only a neighbour placed outside the drawn root, or nowhere, is "fora deste ramo".
 * - **The anchor** (`selectedKey`): the selected note's row, or, its way closed, the collapsed
 *   topic that holds it; the anchor carries "esta nota" and the arcs' ports.
 * - **Blank titles** read as the placeholder (`untitled`), the selected note's too.
 * - **One arc per row.** A row's connections are one group: its kind (or "mixed" when several
 *   kinds end there), the one direction every member shares (else none), and "suggested" only
 *   when every member is a suggestion.
 * - **The headline counts the state**, never the viewport: connections to listed notes, to notes
 *   not listed (a "+k", "notas diretas" or "+N em subtópicos" row), to notes in collapsed topics
 *   and outside the branch (accepted frame, repair 1; round 3 D); a zero part is left out.
 */

/** The topic levels drawn below the root: Tópicos, Subtópicos, 3º nível (accepted frame, item 1). */
export const ramoLevels = 3;
/** An open topic lists at least this many notes when it has them (its connected ones first). */
export const ramoMinListed = 2;
/**
 * A branch that is one topic's notes (a leaf drawn as the branch: a flat tree's topic) lists this
 * many before its "+N notas" row: about what the card holds at 960 px (T233 V2 round 2: two notes
 * of seventeen, then "+15 notas", read as unfinished).
 */
export const ramoLeafListed = 12;
/** A page of a topic's own notes, read to fill an open topic (`topics.notes`). */
export const ramoFillPage = ramoLeafListed;
/**
 * Before a pick, the one leaf topic open under the drawn root lists this many: notes to pick, with
 * its sibling topics still in view under them at 960 px (T233 V2 round 3).
 */
export const ramoFirstViewListed = 6;

/** How many notes a topic lists at least: a branch that is only its notes lists a card's worth. */
export function ramoListedFloor(
  topic: Pick<RamoTopic, "id" | "children" | "directNotes">,
  drawnRootId: string,
  firstView: string | null = null
): number {
  const leaf = topic.children.length === 0;
  const floor =
    topic.id === drawnRootId && leaf
      ? ramoLeafListed
      : topic.id === firstView && leaf
        ? ramoFirstViewListed
        : ramoMinListed;
  return Math.min(floor, topic.directNotes);
}

/** A topic of the tree as Ramo reads it (`topics.shape`'s node with its absolute depth). */
export interface RamoTopic {
  id: string;
  parentId: string | null;
  /** Null while the topic is unnamed. */
  title: string | null;
  /** The library's root is 0, an area 1. */
  depth: number;
  /**
   * Current notes primarily placed in it and below it (`topics.shape`'s `notes`; a placed source is
   * an item of the read, not a note of the branch).
   */
  notes: number;
  /** Current notes primarily placed on it directly. */
  directNotes: number;
  /** Its child topics, in the read's order. */
  children: string[];
  /** The child topics the read says it has (more than `children` when the read was cut). */
  childCount?: number;
}

/** The tree's topics by id, from `topics.shape` nodes of the whole tree (or of a branch). */
export function ramoTopicsOf(
  nodes: readonly TopicShapeNode[],
  baseDepth = 0
): Map<string, RamoTopic> {
  const topics = new Map<string, RamoTopic>();
  for (const node of nodes)
    topics.set(node.id, {
      id: node.id,
      parentId: node.parentId,
      title: node.title,
      depth: node.depth + baseDepth,
      notes: node.notes,
      directNotes: node.directNotes,
      children: [],
      childCount: node.children
    });
  for (const node of nodes) {
    if (node.parentId === null) continue;
    topics.get(node.parentId)?.children.push(node.id);
  }
  return topics;
}

/** A note of a topic's page (`topics.notes`), or the selected note. */
export interface RamoNoteLeaf {
  id: string;
  title: string;
}

export interface RamoSelected {
  id: string;
  title: string;
  place: ObjectNeighborhoodPlace | null;
}

export type RamoTargetKind = RelationKind | "mixed";

/** The connections that end on one row. */
export interface RamoTarget {
  kind: RamoTargetKind;
  direction: DialDirection;
  /** Every member is a suggestion (dashed arc, "sugerida" above the phrase). */
  suggested: boolean;
  /** Suggestions among the members. */
  suggestions: number;
  members: DialNeighbour[];
}

export type RamoRowKind = "topic" | "note" | "more" | "direct";

export interface RamoRow {
  /** Topic rows: the topic id; notes `note:<id>`; `more:<topic>`; `deep:<topic>`; `direct:<topic>`. */
  key: string;
  kind: RamoRowKind;
  /** The topic's or the note's id; for "more" and "direct", the topic they belong to. */
  id: string;
  /** The drawn parent row (null: a child of the drawn root). */
  parentKey: string | null;
  /** The topic level of the row's column, 1-3; a note or "more" row: its parent's level + 1. */
  level: number;
  title: string;
  /** Notes in a topic; the notes a "more" or "direct" row stands for. */
  count: number;
  /** A topic that can open (it has subtopics within the levels, or notes). */
  expandable: boolean;
  open: boolean;
  /** Subtopics it has, drawn or not. */
  subtopics: number;
  onPath: boolean;
  selected: boolean;
  target: RamoTarget | null;
  children: RamoRow[];
  /** A "+k notas" row whose page the mount's cap left unread: it offers "carregar" (round 3 D). */
  load?: boolean;
}

export interface RamoOutside {
  neighbour: DialNeighbour;
  /** The place's topic name, or null when the note has no place in the tree. */
  placeTitle: string | null;
}

export interface RamoCounts {
  /** Connections that end on a listed note. */
  listed: number;
  /** Connections that end on a "+k notas", "notas diretas" or "+N em subtópicos" row. */
  unlisted: number;
  /** Connections that end on a collapsed topic. */
  collapsed: number;
  outside: number;
  total: number;
  /**
   * Proposed relations among `total` (ruling 2, T233 round 3b): "sugestões"; the rest, decided,
   * are "conexões". A count never puts both under one word.
   */
  suggested: number;
  /** Related notes the neighbourhood read did not hold (beyond its 40). */
  unread: number;
}

export interface RamoModel {
  /** The branch's root (the scope) and the drawn root (the hoist). */
  rootId: string;
  drawnRootId: string;
  /**
   * Before a pick, the one leaf topic open under the drawn root (the first view's, `defaultOpen`):
   * it lists a card's worth of notes, as a leaf drawn as the branch does (T233 V2 round 3). Null
   * otherwise. `ramoListedFloor` takes it.
   */
  firstView: string | null;
  /** From the area (or the branch's root) down to the drawn root: the crumb line. */
  crumb: RamoTopic[];
  /** Topic levels the drawn branch has below its root (1-3): the columns. */
  levels: number;
  /** The drawn root's absolute depth (an area is 1): names the columns. */
  rootDepth: number;
  rows: RamoRow[];
  /** Every row in reading order (depth first). */
  flat: RamoRow[];
  byKey: Map<string, RamoRow>;
  /** Rows that end connections, in reading order. */
  targets: RamoRow[];
  outside: RamoOutside[];
  counts: RamoCounts;
  selected: RamoSelected | null;
  /**
   * The anchor: the selected note's row key, or the collapsed topic of its way that holds it; null
   * with no selection or a note outside the drawn branch.
   */
  selectedKey: string | null;
  /** Notes and topics of the drawn branch, for the kicker. */
  branch: { notes: number; topics: number; subtopics: number };
}

export interface RamoModelInput {
  topics: ReadonlyMap<string, RamoTopic>;
  /** The branch's root: the scope topic, or the selected note's area. */
  rootId: string;
  selected: RamoSelected | null;
  /** The selected note's neighbours (`buildDialModel`), strongest first. */
  neighbours: readonly DialNeighbour[];
  /** Related notes in all (`neighbourTotal`). */
  neighbourTotal: number;
  /** Pages of topics' own notes (`topics.notes`), by topic id. */
  pages: ReadonlyMap<string, readonly RamoNoteLeaf[]>;
  /** The open topics; null takes `defaultOpen`. */
  open: ReadonlySet<string> | null;
  /** The name an unnamed topic shows. */
  untitled: string;
  locale: string;
  /** Topics whose page the cap left unread (`useTopicPages`): their "+k" row offers "carregar". */
  capped?: ReadonlySet<string>;
  /** The notes each topic listed when the person picked a note, in their order (`keptListing`). */
  kept?: ReadonlyMap<string, readonly RamoNoteLeaf[]>;
  /** The drawn root when the person picked a note: kept while the picked note is placed under it. */
  keptRoot?: string;
}

/** The ids from `ancestor` (excluded) down to `id` (included), or null when `id` is not below it. */
export function pathBelow(
  topics: ReadonlyMap<string, RamoTopic>,
  ancestor: string,
  id: string
): string[] | null {
  const chain: string[] = [];
  let at: string | null = id;
  const seen = new Set<string>();
  while (at !== null && at !== ancestor) {
    if (seen.has(at)) return null;
    seen.add(at);
    chain.unshift(at);
    at = topics.get(at)?.parentId ?? null;
  }
  return at === ancestor ? chain : null;
}

/** The topics of a place below `root` (root excluded), or null when the place is not in its branch. */
function placeBelow(
  topics: ReadonlyMap<string, RamoTopic>,
  root: string,
  place: ObjectNeighborhoodPlace | null
): string[] | null {
  if (place === null) return null;
  const at = place.pathIds.indexOf(root);
  if (at >= 0) return place.pathIds.slice(at + 1);
  // A place the read gave without the root's chain (a branch read): walk the tree instead.
  return topics.has(place.topicId) ? pathBelow(topics, root, place.topicId) : null;
}

/**
 * The drawn root (the hoist rule): the branch's root, or, when the selected note's topic is more
 * than `ramoLevels` levels below it, the note's ancestor `ramoLevels` levels above its topic.
 */
export function drawnRootOf(
  topics: ReadonlyMap<string, RamoTopic>,
  rootId: string,
  selected: RamoSelected | null
): string {
  const below = selected ? placeBelow(topics, rootId, selected.place) : null;
  if (below === null || below.length <= ramoLevels) return rootId;
  // The ancestor three levels above, or (a cut read) the nearest one above it the tree holds.
  for (let at = below.length - ramoLevels - 1; at >= 0; at -= 1)
    if (topics.has(below[at]!)) return below[at]!;
  return rootId;
}

/** The deepest topic level below `root` (0 for a root with no subtopics), at most `ramoLevels`. */
function levelsBelow(topics: ReadonlyMap<string, RamoTopic>, root: string): number {
  let deepest = 0;
  const walk = (id: string, level: number) => {
    if (level > deepest) deepest = level;
    if (level >= ramoLevels) return;
    for (const child of topics.get(id)?.children ?? []) walk(child, level + 1);
  };
  for (const child of topics.get(root)?.children ?? []) walk(child, 1);
  return deepest;
}

/** The default open topics: the selected note's path, and the first level's topics with subtopics. */
export function defaultOpen(
  topics: ReadonlyMap<string, RamoTopic>,
  drawnRootId: string,
  selected: RamoSelected | null
): Set<string> {
  const open = new Set<string>(
    selected ? (placeBelow(topics, drawnRootId, selected.place) ?? []) : []
  );
  const children = topics.get(drawnRootId)?.children ?? [];
  for (const child of children) if ((topics.get(child)?.children.length ?? 0) > 0) open.add(child);
  // With no note picked and no topic opened by the rule above (a root whose subtopics are leaves),
  // the largest of them opens, so the first view lists notes to pick (T233 V2 round 3: four closed
  // topics read as a bare list with nothing to do).
  if (!selected && open.size === 0) {
    let largest: RamoTopic | null = null;
    for (const child of children) {
      const topic = topics.get(child);
      if (topic && topic.directNotes > 0 && (largest === null || topic.notes > largest.notes))
        largest = topic;
    }
    if (largest) open.add(largest.id);
  }
  return open;
}

/** Whether a topic at `level` can open: it has subtopics a column can hold, or notes of its own. */
function canOpen(topic: RamoTopic, level: number): boolean {
  return (level < ramoLevels && topic.children.length > 0) || topic.directNotes > 0;
}

/** Order of rows of one kind: the locale's collation, then id. */
const byTitle = (locale: string) => (a: RamoNoteLeaf, b: RamoNoteLeaf) =>
  a.title.localeCompare(b.title, locale) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * The notes an open topic lists: the selected note when placed there and its connected notes,
 * ordered by title, then the topic's own first notes until `ramoMinListed` are listed.
 */
export function listedNotes(
  own: readonly RamoNoteLeaf[],
  page: readonly RamoNoteLeaf[] | undefined,
  directNotes: number,
  locale: string,
  floor = Math.min(ramoMinListed, directNotes)
): RamoNoteLeaf[] {
  const listed = [...own].sort(byTitle(locale));
  const seen = new Set(listed.map((note) => note.id));
  for (const note of page ?? []) {
    if (listed.length >= floor) break;
    if (seen.has(note.id)) continue;
    seen.add(note.id);
    listed.push(note);
  }
  return listed;
}

/**
 * The notes a topic lists after a pick (`kept`): the ones it listed, in their order; then the picked
 * note when it was not one of them; then its own first notes until `floor` are listed.
 */
export function keptNotes(
  kept: readonly RamoNoteLeaf[],
  picked: RamoNoteLeaf | null,
  page: readonly RamoNoteLeaf[],
  floor: number
): RamoNoteLeaf[] {
  const listed = [...kept];
  const seen = new Set(listed.map((note) => note.id));
  if (picked && !seen.has(picked.id)) {
    seen.add(picked.id);
    listed.push(picked);
  }
  for (const note of page) {
    if (listed.length >= floor) break;
    if (seen.has(note.id)) continue;
    seen.add(note.id);
    listed.push(note);
  }
  return listed;
}

/**
 * The listing a pick keeps (`kept`): the notes each open topic of the drawn branch lists, and the
 * drawn root's own, in reading order.
 */
export function keptListing(
  model: Pick<RamoModel, "flat" | "rows" | "drawnRootId">
): Map<string, RamoNoteLeaf[]> {
  const kept = new Map<string, RamoNoteLeaf[]>();
  const noteLeaves = (rows: readonly RamoRow[]) =>
    rows.filter((row) => row.kind === "note").map((row) => ({ id: row.id, title: row.title }));
  for (const row of model.flat)
    if (row.kind === "topic" && row.open) kept.set(row.id, noteLeaves(row.children));
  kept.set(model.drawnRootId, noteLeaves(model.rows));
  return kept;
}

/**
 * A mixed row's kinds, most frequent first (then in the dial's sector order): "⊕ 2 · ⟋ 1 · ⊂⊃ 1"
 * (round 3 item 2).
 */
export function mixBreakdown(target: RamoTarget): { kind: RelationKind; count: number }[] {
  const counts = new Map<RelationKind, number>();
  for (const member of target.members) counts.set(member.kind, (counts.get(member.kind) ?? 0) + 1);
  return [...counts.entries()]
    .map(([kind, count]) => ({ kind, count }))
    .sort((a, b) => b.count - a.count || kindOrder.indexOf(a.kind) - kindOrder.indexOf(b.kind));
}

/** A mixed row in words: "4 conexões com esta nota: 2 apoiam, 1 relacionada, 1 depende de 1". */
export function mixWords(t: Translator, target: RamoTarget): string {
  const parts = mixBreakdown(target).map(({ kind, count }) => kindPhrase(t, kind, count, "chip"));
  return pluralize(
    t,
    { one: "map.ramo.phrase.mixedAriaOne", other: "map.ramo.phrase.mixedAriaOther" },
    target.members.length,
    {
      parts: parts.join(", "),
      amount: ramoAmount(t, ramoSplit(target.members).decided, ramoSplit(target.members).suggested)
    }
  );
}

/** The suggestions among a row's members, as the row says them after its phrase. */
export function suggestionWords(t: Translator, target: RamoTarget): string | null {
  // A mixed row's total already says its suggestions apart (T233 round 3c).
  if (target.suggestions === 0 || target.kind === "mixed") return null;
  if (target.members.length === 1) return t("map.ramo.suggested");
  return pluralize(
    t,
    { one: "map.ramo.readout.suggestionsOne", other: "map.ramo.readout.suggestionsOther" },
    target.suggestions
  );
}

/** The connections ending on one row as one group (the "one arc per row" rule). */
export function targetOf(members: readonly DialNeighbour[]): RamoTarget {
  const kinds = new Set(members.map((member) => member.kind));
  const ways = new Set(members.map((member) => member.direction));
  const suggestions = members.filter((member) => member.suggested).length;
  return {
    kind: kinds.size === 1 ? [...kinds][0]! : "mixed",
    direction: kinds.size === 1 && ways.size === 1 ? [...ways][0]! : "none",
    suggested: suggestions === members.length,
    suggestions,
    members: [...members]
  };
}

export function buildRamoModel(input: RamoModelInput): RamoModel {
  const { topics, rootId, locale } = input;
  // A blank title reads as the placeholder the dial uses, the focus's too (never an empty row).
  const named = (title: string) => (title.trim() === "" ? input.untitled : title);
  const selected: RamoSelected | null = input.selected
    ? { ...input.selected, title: named(input.selected.title) }
    : null;
  const neighbours = input.neighbours.map((neighbour) =>
    neighbour.title.trim() === "" ? { ...neighbour, title: input.untitled } : neighbour
  );
  const drawnRootId =
    input.keptRoot !== undefined &&
    topics.has(input.keptRoot) &&
    (selected === null || placeBelow(topics, input.keptRoot, selected.place) !== null)
      ? input.keptRoot
      : drawnRootOf(topics, rootId, selected);
  const drawnRoot = topics.get(drawnRootId);
  const open = input.open ?? defaultOpen(topics, drawnRootId, selected);
  const openKids = (drawnRoot?.children ?? []).filter((id) => open.has(id));
  const firstView =
    !selected && openKids.length === 1 && (topics.get(openKids[0]!)?.children.length ?? 1) === 0
      ? openKids[0]!
      : null;
  const selectedPath = selected ? placeBelow(topics, drawnRootId, selected.place) : null;
  const onPath = new Set(selectedPath ?? []);
  const name = (topic: RamoTopic) =>
    topic.title === null || topic.title.trim() === "" ? input.untitled : topic.title;

  // Neighbours by the topic they are placed on (in the drawn branch), and those outside it.
  const inBranch = new Map<string, { neighbour: DialNeighbour; path: string[] }>();
  const outside: RamoOutside[] = [];
  for (const neighbour of neighbours) {
    const path = placeBelow(topics, drawnRootId, neighbour.place);
    if (path === null) outside.push({ neighbour, placeTitle: neighbour.place?.topicTitle ?? null });
    else inBranch.set(neighbour.id, { neighbour, path });
  }
  const notesOn = new Map<string, RamoNoteLeaf[]>();
  /** Where a note the model knows is placed (primary): it is listed there and nowhere else. */
  const home = new Map<string, string>();
  const addNote = (topicId: string, note: RamoNoteLeaf) => {
    if (home.has(note.id)) return;
    home.set(note.id, topicId);
    const list = notesOn.get(topicId);
    if (list) list.push(note);
    else notesOn.set(topicId, [note]);
  };
  if (selected && selectedPath !== null)
    addNote(selectedPath.at(-1) ?? drawnRootId, { id: selected.id, title: selected.title });
  for (const { neighbour, path } of inBranch.values())
    addNote(path.at(-1) ?? drawnRootId, { id: neighbour.id, title: neighbour.title });

  // Rows: the drawn root's children, depth first. A note is one row: a page note placed (or
  // already listed) elsewhere is skipped (a secondary placement lists nothing twice).
  const listedIds = new Set<string>();
  const noteRows = (topicId: string, level: number, parentKey: string | null): RamoRow[] => {
    const topic = topics.get(topicId);
    if (!topic) return [];
    const page = (input.pages.get(topicId) ?? [])
      .filter((note) => (home.get(note.id) ?? topicId) === topicId && !listedIds.has(note.id))
      .map((note) => ({ id: note.id, title: named(note.title) }));
    const floor = ramoListedFloor(topic, drawnRootId, firstView);
    const kept = input.kept?.get(topicId);
    const listed = (
      kept
        ? keptNotes(
            kept.map((note) => ({ id: note.id, title: named(note.title) })),
            selected && home.get(selected.id) === topicId
              ? { id: selected.id, title: selected.title }
              : null,
            page,
            floor
          )
        : listedNotes(notesOn.get(topicId) ?? [], page, topic.directNotes, locale, floor)
    ).filter((note) => !listedIds.has(note.id));
    for (const note of listed) listedIds.add(note.id);
    const rows: RamoRow[] = listed.map((note) => ({
      key: `note:${note.id}`,
      kind: "note",
      id: note.id,
      parentKey,
      level,
      title: note.title,
      count: 0,
      expandable: false,
      open: false,
      subtopics: 0,
      onPath: selected?.id === note.id,
      selected: selected?.id === note.id,
      target: null,
      children: []
    }));
    const rest = Math.max(0, topic.directNotes - listed.length);
    const hasSubtopicRows = level <= ramoLevels && topic.children.length > 0 && topicId !== "";
    // The dashed "notas diretas" box tells a topic's own notes from its subtopics'; a topic with
    // none (a leaf drawn as the branch) has only its notes, and its rest is "+15 notas ›", which
    // opens the topic (T233 V2: a lone "notas diretas" box beside two notes read as broken).
    const direct = hasSubtopicRows || (topicId === drawnRootId && topic.children.length > 0);
    if (rest > 0)
      rows.push({
        key: `${direct ? "direct" : "more"}:${topicId}`,
        kind: direct ? "direct" : "more",
        id: topicId,
        parentKey,
        level,
        title: "",
        count: rest,
        expandable: false,
        open: false,
        subtopics: 0,
        onPath: false,
        selected: false,
        target: null,
        children: [],
        ...(!direct && input.capped?.has(topicId) ? { load: true } : {})
      });
    // The notes below subtopics that draw no row (past the last column, or missing from a cut
    // read) are one row, where the connections to those notes end (`targetKeyOf`).
    const drawsChildren = level - 1 < ramoLevels;
    const drawnBelow = drawsChildren
      ? topic.children.reduce((sum, child) => sum + (topics.get(child)?.notes ?? 0), 0)
      : 0;
    const missing = drawsChildren && topic.children.length < (topic.childCount ?? 0);
    const deeper = Math.max(0, topic.notes - topic.directNotes - drawnBelow);
    // Notes counted below the topic that no drawn subtopic holds: past the last column, or under
    // subtopics a cut read left out (even when it left none of them).
    if (deeper > 0 || missing)
      rows.push({
        key: `deep:${topicId}`,
        kind: "more",
        id: topicId,
        parentKey,
        level,
        title: "",
        // The counts' own number: none known (a cut read) says "notas em subtópicos" with no
        // number, never "+1" (round 4 item 8).
        count: deeper,
        expandable: false,
        open: false,
        subtopics: topic.children.length,
        onPath: false,
        selected: false,
        target: null,
        children: []
      });
    return rows;
  };
  const topicRow = (topicId: string, level: number, parentKey: string | null): RamoRow => {
    const topic = topics.get(topicId)!;
    const expandable = canOpen(topic, level);
    const isOpen = expandable && open.has(topicId);
    const row: RamoRow = {
      key: topicId,
      kind: "topic",
      id: topicId,
      parentKey,
      level,
      title: name(topic),
      count: topic.notes,
      expandable,
      open: isOpen,
      subtopics: topic.children.length,
      onPath: onPath.has(topicId),
      selected: false,
      target: null,
      children: []
    };
    if (isOpen) {
      if (level < ramoLevels)
        for (const child of topic.children)
          if (topics.has(child)) row.children.push(topicRow(child, level + 1, topicId));
      row.children.push(...noteRows(topicId, level + 1, topicId));
    }
    return row;
  };
  const rows: RamoRow[] = [];
  for (const child of drawnRoot?.children ?? [])
    if (topics.has(child)) rows.push(topicRow(child, 1, null));
  // Notes placed on the drawn root itself, and its own "notas diretas" box.
  rows.push(...noteRows(drawnRootId, 1, null));

  // Reading order through d3-hierarchy (the record's model; the stacker is ramo-layout's).
  const flat: RamoRow[] = [];
  const top = hierarchy<{ children: RamoRow[] }>({ children: rows }, (row) => row.children);
  top.eachBefore((node) => {
    if (node.depth > 0) flat.push(node.data as RamoRow);
  });
  const byKey = new Map(flat.map((row) => [row.key, row] as const));

  // Where each connection ends: the deepest drawn row on its path.
  const ending = new Map<string, DialNeighbour[]>();
  for (const { neighbour, path } of inBranch.values()) {
    const key = targetKeyOf(byKey, path, neighbour.id, drawnRootId);
    if (key === null) {
      outside.push({ neighbour, placeTitle: neighbour.place?.topicTitle ?? null });
      continue;
    }
    const list = ending.get(key);
    if (list) list.push(neighbour);
    else ending.set(key, [neighbour]);
  }
  const targets: RamoRow[] = [];
  for (const row of flat) {
    const members = ending.get(row.key);
    if (!members) continue;
    row.target = targetOf(members);
    targets.push(row);
  }
  let listed = 0;
  let unlisted = 0;
  let collapsed = 0;
  for (const row of targets)
    if (row.kind === "note") listed += row.target!.members.length;
    else if (row.kind === "topic") collapsed += row.target!.members.length;
    else unlisted += row.target!.members.length;
  const drawn = input.neighbours.length;

  const crumb: RamoTopic[] = [];
  for (
    let at: RamoTopic | undefined = drawnRoot;
    at !== undefined && at.depth >= 1;
    at = at.parentId === null ? undefined : topics.get(at.parentId)
  )
    crumb.unshift(at);

  let topicCount = 0;
  let subtopicCount = 0;
  const count = (id: string, level: number) => {
    for (const child of topics.get(id)?.children ?? []) {
      if (!topics.has(child)) continue;
      if (level === 1) topicCount += 1;
      else subtopicCount += 1;
      count(child, level + 1);
    }
  };
  count(drawnRootId, 1);

  // The row that stands for the selected note: its own, or (a topic of its way closed) the deepest
  // drawn topic of its way, which then carries the "esta nota" tag and the arcs' ports.
  const selectedKey =
    selected && selectedPath !== null
      ? targetKeyOf(byKey, selectedPath, selected.id, drawnRootId)
      : null;
  return {
    rootId,
    drawnRootId,
    firstView,
    crumb,
    levels: Math.max(1, levelsBelow(topics, drawnRootId)),
    rootDepth: drawnRoot?.depth ?? 1,
    rows,
    flat,
    byKey,
    targets,
    outside: outside.sort(
      (a, b) =>
        a.neighbour.title.localeCompare(b.neighbour.title, locale) ||
        (a.neighbour.id < b.neighbour.id ? -1 : 1)
    ),
    counts: {
      listed,
      unlisted,
      collapsed,
      outside: outside.length,
      total: drawn,
      suggested: input.neighbours.filter((neighbour) => neighbour.suggested).length,
      unread: Math.max(0, input.neighbourTotal - drawn)
    },
    selected,
    selectedKey,
    branch: { notes: drawnRoot?.notes ?? 0, topics: topicCount, subtopics: subtopicCount }
  };
}

/**
 * The deepest drawn row of a note placed at `path` below the drawn root: its own row when listed,
 * else the first collapsed topic on its way; a topic below the last column has no row, so its
 * notes end on the "+N notas em subtópicos" row of its drawn ancestor; a note of an open topic
 * that is not listed ends on the topic's remainder row. Only when none of those is drawn does it
 * end on the deepest drawn topic of its way; null only when nothing of the way is drawn.
 */
export function targetKeyOf(
  byKey: ReadonlyMap<string, RamoRow>,
  path: readonly string[],
  noteId: string,
  rootId?: string
): string | null {
  let deepest: string | null = null;
  for (const topicId of path) {
    const row = byKey.get(topicId);
    if (!row) {
      const holder = deepest ?? rootId ?? null;
      if (holder !== null && byKey.has(`deep:${holder}`)) return `deep:${holder}`;
      return deepest;
    }
    if (!row.open) return row.key;
    deepest = row.key;
  }
  if (byKey.has(`note:${noteId}`)) return `note:${noteId}`;
  for (const prefix of ["more", "direct"])
    if (deepest !== null && byKey.has(`${prefix}:${deepest}`)) return `${prefix}:${deepest}`;
  return deepest;
}

// ---------------------------------------------------------------------------------------------
// Words

/** A run of a phrase: the kind's words (in the kind hue) or "esta nota" (in `--text-secondary`). */
export interface PhraseRun {
  text: string;
  tone: "kind" | "note";
}

/**
 * The runs of a message whose "esta nota" part is marked with brackets ("apoia [esta nota]"): the
 * marked part in `--text-secondary`, the rest in the kind hue (design §5.3 round 4: the accent
 * stays on the selected row's own tag, and the phrase still points at it by its words).
 */
export function phraseRuns(message: string): PhraseRun[] {
  const runs: PhraseRun[] = [];
  const pattern = /\[([^\]]*)\]/gu;
  let at = 0;
  for (const match of message.matchAll(pattern)) {
    if (match.index > at) runs.push({ text: message.slice(at, match.index), tone: "kind" });
    if (match[1]) runs.push({ text: match[1], tone: "note" });
    at = match.index + match[0].length;
  }
  if (at < message.length) runs.push({ text: message.slice(at), tone: "kind" });
  return runs;
}

/** The plain text of bracketed runs. */
export const plainPhrase = (runs: readonly { text: string }[]): string =>
  runs.map((run) => run.text).join("");

const kindStem: Readonly<Record<RamoTargetKind, string>> = {
  supports: "supports",
  contradicts: "contradicts",
  extends: "extends",
  depends_on: "dependsOn",
  example_of: "exampleOf",
  related: "related",
  mixed: "mixed"
};
const wayStem: Readonly<Record<DialDirection, string>> = { in: "In", out: "Out", none: "None" };

/**
 * A row's phrase about the selected note (design D-V12, by direction as D7's words): "apoia esta
 * nota", "esta nota depende de 2", "2 estendem esta nota". `compact` (960) keeps a short subject
 * when the selected note is the subject ("esta depende desta") and drops the object when the row is
 * ("contradiz", "2 apoiam"). Related and mixed rows have no direction.
 */
export function ramoPhrase(t: Translator, target: RamoTarget, compact: boolean): PhraseRun[] {
  const count = target.members.length;
  const way = target.kind === "related" || target.kind === "mixed" ? "none" : target.direction;
  const mode = compact ? "compact" : "wide";
  const stem = kindStem[target.kind];
  const dir = wayStem[way];
  const number = isSingular(t.locale, count) ? "One" : "Other";
  // One line, so the key-references scan sees the builder (round 4 item 8).
  const key = `map.ramo.phrase.${mode}.${stem}${dir}${number}` as MessageKey;
  // A mixed row's total says decided and proposed apart ("2 conexões e 1 sugestão", T233 round 3c).
  const split = ramoSplit(target.members);
  const amount = ramoAmount(t, split.decided, split.suggested);
  return phraseRuns(t(key, { values: { count: formatCount(t.locale, count), amount } }));
}

/** One group of the readout's list, as the headline counts it. */
export interface RamoReadoutGroup {
  id: "listed" | "collapsed" | "unlisted";
  /** Connections, as the headline counts them (a row may stand for several). */
  count: number;
  rows: RamoRow[];
}

/**
 * The readout's list in the headline's split and order (T233 V2 round 2): the connections that end
 * on a listed note, on a collapsed topic, on a "+k notas" row; each group's count is the headline's
 * number for it. A group with none is not shown.
 */
export function ramoReadoutGroups(
  model: Pick<RamoModel, "targets" | "counts">
): RamoReadoutGroup[] {
  const of = (row: RamoRow): RamoReadoutGroup["id"] =>
    row.kind === "note" ? "listed" : row.kind === "topic" ? "collapsed" : "unlisted";
  const order: RamoReadoutGroup["id"][] = ["listed", "unlisted", "collapsed"];
  return order
    .map((id) => ({
      id,
      count: model.counts[id],
      rows: model.targets.filter((row) => of(row) === id)
    }))
    .filter((group) => group.rows.length > 0);
}

/** The kicker: "Ramo · 405 notas em 40 tópicos" (the root is named in the crumb). "tópicos" counts
 * every topic below the root at every level, as Home and the Árvore say it (T233 V2 round 2).
 */
export function ramoKicker(
  t: Translator,
  model: Pick<RamoModel, "branch"> & Partial<Pick<RamoModel, "rootDepth">>
): string {
  const { notes, topics, subtopics } = model.branch;
  const total = topics + subtopics;
  // Below a topic or an area (not the library's root) its children are sub-topics (T233 round 4).
  const values = {
    notes: countPhrase(t, "notes", notes),
    topics: countPhrase(t, (model.rootDepth ?? 0) >= 1 ? "subtopics" : "topics", total)
  };
  // A leaf topic's branch is its notes: no "em 0 tópicos" (T233 V2, live on the flat base).
  if (total === 0) return t("map.ramo.kickerNotes", { values: { notes: values.notes } });
  return t("map.ramo.kicker", { values });
}

const headlineParts = {
  inBranch: { one: "map.ramo.headline.inBranchOne", other: "map.ramo.headline.inBranchOther" },
  outside: { one: "map.ramo.headline.outsideOne", other: "map.ramo.headline.outsideOther" }
} as const;

/**
 * A count of relations in ruling 2's words (T233 round 3b): decided ones are "conexões", proposed
 * ones "sugestões", a mix says both ("2 conexões e 7 sugestões"); none at all is "0 conexões".
 */
export function ramoAmount(t: Translator, decided: number, suggested: number): string {
  const connections = pluralize(
    t,
    { one: "map.ramo.amount.connectionsOne", other: "map.ramo.amount.connectionsOther" },
    decided
  );
  const suggestions = pluralize(
    t,
    { one: "map.ramo.amount.suggestionsOne", other: "map.ramo.amount.suggestionsOther" },
    suggested
  );
  if (suggested === 0) return connections;
  if (decided === 0) return suggestions;
  return t("map.ramo.amount.both", { values: { connections, suggestions } });
}

/** Decided and proposed among some relations (a row's members, a band's rows). */
export function ramoSplit(members: readonly Pick<DialNeighbour, "suggested">[]): {
  decided: number;
  suggested: number;
} {
  const suggested = members.filter((member) => member.suggested).length;
  return { decided: members.length - suggested, suggested };
}

/**
 * The headline from the counts of the state (accepted frame, repair 1; ruling 2 of T233 round
 * 3b): "Esta nota tem 9 sugestões: 7 com notas deste ramo e 2 fora dele", the Grafo's split in
 * the Grafo's words; `short` drops the subject ("9 sugestões: …") for a frame where two lines
 * cannot hold it. A count and its words are held by no-break spaces; a zero part is left out.
 */
export function ramoHeadline(
  t: Translator,
  model: Pick<RamoModel, "counts" | "selected">,
  short = false
): string {
  if (model.selected === null) return t("map.ramo.headline.noSelection");
  const { listed, unlisted, collapsed, outside, total, suggested } = model.counts;
  if (total === 0) return t("map.ramo.headline.none");
  const inBranch = listed + unlisted + collapsed;
  const parts = joinPhrases(t.locale, [
    inBranch > 0 ? pluralize(t, headlineParts.inBranch, inBranch) : "",
    outside > 0 ? pluralize(t, headlineParts.outside, outside) : ""
  ]);
  const amount = ramoAmount(t, total - suggested, suggested);
  return t(short ? "map.ramo.headline.short" : "map.ramo.headline.full", {
    values: { amount, parts }
  });
}

/** A column's head by the absolute depth it draws: Tópicos (2), Subtópicos (3), "4º nível"… */
export function columnHead(t: Translator, depth: number): string {
  if (depth <= 1) return t("map.chart.columns.areas");
  if (depth === 2) return t("map.ramo.columns.topics");
  if (depth === 3) return t("map.ramo.columns.subtopics");
  return t("map.ramo.columns.level", { values: { level: formatCount(t.locale, depth - 1) } });
}

/**
 * "+12 notas ›", "+30 notas em subtópicos ›", and the dashed box's "notas diretas 9": one form
 * with the Árvore's (`map.shape.direct`, design round 2 item 5).
 */
export function restText(t: Translator, row: RamoRow): string {
  const n = row.count;
  if (row.key.startsWith("deep:"))
    return n > 0
      ? pluralize(t, { one: "map.ramo.rows.deeperOne", other: "map.ramo.rows.deeperOther" }, n)
      : t("map.ramo.rows.deeperSome");
  if (row.kind === "more")
    return pluralize(t, { one: "map.ramo.rows.moreOne", other: "map.ramo.rows.moreOther" }, n);
  return t("map.shape.direct", { values: { count: formatCount(t.locale, n) } });
}
