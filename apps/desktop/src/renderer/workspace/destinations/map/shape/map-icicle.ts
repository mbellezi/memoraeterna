import type { TopicHealth, TopicShapeNode } from "@app/domain";

import {
  measureMargin,
  round1,
  wrapTextBalanced,
  type MeasureText,
  type VizFont
} from "../../../../components/viz";

/**
 * The Árvore's layout (F6 D9, design §5.2 round 4): the topic tree as an icicle whose depth runs left
 * to right (Áreas · Tópicos · Subtópicos, 25 / 37.5 / 37.5 %), one note scale for the height of every
 * part, and the fill of every drawn part from its own share of notes that arrived in 7 days. Pure
 * over the committed metrics table (`MeasureText`), so two renders of one input are one layout.
 *
 * **One scale** (round 4, §1). Every block of every column is drawn at the frame's one linear scale
 * (px per note) and the ruler's ticks are evenly spaced, so a part with more notes is never drawn
 * shorter than a sibling with fewer. A child is its own block when it reaches 16 px at that scale;
 * the smaller siblings share one roll that names them in size order ("A 12 · B 9 · e mais 3 · notas
 * diretas 9"). The only distortion is local (round 5, B): a protected cell (the origin, the
 * selection, the headline's subject and the cells on the way to them) is lifted to 16 px (the origin
 * and the selection to their whole name's lines, two at most when the list cannot pay more), an area
 * row to 20 px, direct notes and a roll to 16-18 px, and every other part of the same parent gives
 * the pixels in proportion to its notes, so order is kept and no unprotected block loses more than
 * 15 % of its height. A list that cannot keep that does not open (its row names or counts its
 * parts), except that the first column always draws and a list with a protected cell opens down to
 * 70 %. The origin and the selection are never rolled. Parts with no notes are named in their roll,
 * or listed under the chart.
 */

/** A part drawn shorter than this joins a roll (design §5.2 round 4: was 14). */
export const arvoreRowMin = 16;
/** Parts are this far apart: each is inset by half of it at its top and bottom. */
export const arvoreGap = 2;
/** Text sits this far inside a part. */
export const arvorePad = 10;
/** Rows from this drawn height set 13/18 type; under it 12/16, centred. */
export const arvoreTallRow = 22;
/** Direct notes drawn as their own dashed block keep this height, so the words clear the border. */
export const arvoreDirectMin = 18;
/** A row opens its children only from this nominal height. */
export const arvoreOpenMin = 18;
/** The fill's boundary (D9): under 15 % new is the quiet step, 15 % or more the loud one. */
export const arvoreLoudShare = 0.15;
/** The ruler's gutter left of the chart and the row of column heads above it. */
export const arvoreGutter = 48;
export const arvoreHeadHeight = 24;
/** The widest column split; fewer levels share the width 40 / 60 or take all of it. */
export const arvoreColumnShares = [0.25, 0.375, 0.375] as const;

export type CellStep = 0 | 1 | 2;

/** The fill step of a part from its own notes and the ones that arrived in 7 days (D9). */
export function cellStepOf(grow: number, notes: number): CellStep {
  if (!(grow > 0) || !(notes > 0)) return 0;
  return grow / notes < arvoreLoudShare ? 1 : 2;
}

export function arvoreColumnSharesFor(levels: number): readonly number[] {
  if (levels <= 1) return [1];
  if (levels === 2) return [0.4, 0.6];
  return arvoreColumnShares;
}

// ---------------------------------------------------------------------------------------------
// The tree

export interface ArvNode {
  /** `topic:<id>`, `direct:<id>`, or `unsorted` (the whole tree's notes waiting for a place). */
  key: string;
  kind: "topic" | "direct";
  topicId: string;
  /** The topic's name (the locale's "unnamed topic" for a null title); "" for a direct part. */
  name: string;
  notes: number;
  /** Notes that arrived in 7 days, the topic and everything under it (a direct part: its own). */
  grow: number;
  health: TopicHealth;
  /** Topics directly below, as the read counts them (listed or not). */
  subtopics: number;
  /** Children in drawing order: topics by notes (then name), the direct notes last. */
  children: ArvNode[];
  /** Absolute depth: 1 for an area, 2 for a topic, 3 and more for subtopics. */
  depth: number;
  /** Every child is listed and the notes add up, so the node can open. */
  complete: boolean;
  /** The whole tree's direct notes (Sem lugar), drawn as a direct part. */
  unsorted?: boolean;
}

export const topicKey = (id: string): string => `topic:${id}`;

const byNotesThenName = (a: ArvNode, b: ArvNode): number =>
  b.notes - a.notes || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) || (a.key < b.key ? -1 : 1);

/**
 * The tree of a `topics.shape` read (F6 D9, refresh 2026-11-20): each part's growth is the read's own
 * `newNotesThisWeek` (the topic and everything under it), so the "+N" and the fill never wait for, or
 * fall back to zero without, the history read (which feeds the sparkline only). A topic with
 * subtopics and notes filed on itself gets a direct part, whose growth is the topic's less its
 * children's. Every count is of notes (`notes`, `directNotes`: the current notes placed there, as
 * Home and the Grafo count them), never of items: a source placed in a topic is not a note (V2,
 * 2026-11-26). Returns null for an empty or rootless read.
 */
export function buildArvTree(
  nodes: readonly TopicShapeNode[],
  nameOf: (node: TopicShapeNode) => string,
  options: { wholeTree: boolean; baseDepth?: number } = { wholeTree: true }
): ArvNode | null {
  const baseDepth = options.baseDepth ?? 0;
  const root = nodes.find((node) => node.parentId === null);
  if (!root) return null;
  const below = new Map<string, TopicShapeNode[]>();
  for (const node of nodes) {
    if (node.parentId === null) continue;
    const list = below.get(node.parentId);
    if (list) list.push(node);
    else below.set(node.parentId, [node]);
  }
  const seen = new Set<string>();
  const build = (node: TopicShapeNode, depth: number): ArvNode => {
    seen.add(node.id);
    const children: ArvNode[] = [];
    let listedNotes = 0;
    for (const child of below.get(node.id) ?? []) {
      if (seen.has(child.id)) continue;
      const built = build(child, depth + 1);
      children.push(built);
      listedNotes += built.notes;
    }
    children.sort(byNotesThenName);
    const grow = Math.max(0, node.newNotesThisWeek);
    const childGrow = children.reduce((sum, child) => sum + child.grow, 0);
    if (children.length > 0 && node.directNotes > 0) {
      children.push({
        key: depth === baseDepth && options.wholeTree ? "unsorted" : `direct:${node.id}`,
        kind: "direct",
        topicId: node.id,
        name: "",
        notes: node.directNotes,
        grow: Math.max(0, grow - childGrow),
        health: "good",
        subtopics: 0,
        children: [],
        depth: depth + 1,
        complete: true,
        ...(depth === baseDepth && options.wholeTree ? { unsorted: true } : {})
      });
      listedNotes += node.directNotes;
    }
    return {
      key: topicKey(node.id),
      kind: "topic",
      topicId: node.id,
      name: nameOf(node),
      notes: node.notes,
      grow,
      health: node.health,
      subtopics: node.children,
      children,
      depth,
      complete:
        children.length === 0 ||
        (listedNotes === node.notes &&
          children.filter((child) => child.kind === "topic").length === node.children)
    };
  };
  return build(root, baseDepth);
}

/** The node of a key below `root` (itself included), or null. */
export function findArvNode(root: ArvNode, key: string): ArvNode | null {
  if (root.key === key) return root;
  for (const child of root.children) {
    const found = findArvNode(child, key);
    if (found) return found;
  }
  return null;
}

/** The keys from `root` down to `key` (both included), or [] when it is not below. */
export function arvPath(root: ArvNode, key: string): ArvNode[] {
  if (root.key === key) return [root];
  for (const child of root.children) {
    const path = arvPath(child, key);
    if (path.length > 0) return [root, ...path];
  }
  return [];
}

/**
 * The area a hoisted Árvore opens at: the area of the first key that lies in one (where the person
 * was, then the selection), else the area with the most new notes. Only an area with parts below
 * it qualifies: hoisted into a leaf, the chart would draw nothing but its ruler (T233 V2, a flat
 * tree at 960). Null when no area has parts: the whole tree is drawn.
 */
export function hoistArea(tree: ArvNode, ...keys: readonly (string | null)[]): ArvNode | null {
  const drawable = (node: ArvNode | undefined): node is ArvNode =>
    node !== undefined && node.kind === "topic" && node.children.length > 0;
  for (const key of keys) {
    if (!key) continue;
    const area = arvPath(tree, key)[1];
    if (drawable(area)) return area;
  }
  return tree.children.reduce<ArvNode | null>(
    (best, area) => (drawable(area) && (best === null || area.grow > best.grow) ? area : best),
    null
  );
}

/**
 * The topic the person has chosen in the Árvore, which the Ramo and the Grafo open on (F7 finding 8):
 * the selected part's topic (a direct part stands for its topic), else the branch opened alone in the
 * page, else the branch zoomed into. The root of the whole tree and its notes with no place are no
 * topic, and a hoist the view made by itself is no choice: null then.
 */
export function arvChosenTopic(
  tree: ArvNode | null,
  selectedKey: string | null,
  viewKey: string | null,
  zoomed: boolean
): string | null {
  if (!tree) return null;
  const topicOf = (key: string | null): string | null => {
    const node = key === null ? null : findArvNode(tree, key);
    if (!node || node.unsorted) return null;
    // The whole tree's root is the library, not a topic of it.
    if (node === tree && !zoomed) return null;
    return node.topicId;
  };
  return topicOf(selectedKey) ?? topicOf(viewKey) ?? (zoomed ? tree.topicId : null);
}

/** Every topic below a node, at any depth (the node excluded). */
export function countTopicsBelow(node: ArvNode): number {
  let count = 0;
  for (const child of node.children)
    if (child.kind === "topic") count += 1 + countTopicsBelow(child);
  return count;
}

/** Topics below a node by absolute depth (`[depth, count]`), for the kicker's split. */
export function topicsByDepth(node: ArvNode): Map<number, number> {
  const counts = new Map<number, number>();
  const walk = (at: ArvNode) => {
    for (const child of at.children) {
      if (child.kind !== "topic") continue;
      counts.set(child.depth, (counts.get(child.depth) ?? 0) + 1);
      walk(child);
    }
  };
  walk(node);
  return counts;
}

// ---------------------------------------------------------------------------------------------
// The layout

/** The words a part says, in the interface language. */
export interface ArvWords {
  locale: string;
  number: (n: number) => string;
  /** "27 notas". */
  notes: (n: number) => string;
  /** "4 subtópicos" or "1 tópico", by the children's absolute depth. */
  fold: (n: number, childDepth: number) => string;
  /** "e mais 3". */
  andMore: (n: number) => string;
  /** "notas diretas 12". */
  direct: (n: number) => string;
  /** "sem lugar 3". */
  unsorted: (n: number) => string;
  /** "+1 no grupo". */
  plusGroup: (n: number) => string;
  /** "+17 em 7 dias": a block tall and wide enough says what its "+N" counts (T233 round 4). */
  plusWeek?: (n: number) => string;
  /**
   * Set by `layoutArvore` when every note shown is new (one class, which the key announces): no
   * block draws its "+N", which would only repeat its count (T233 round 4).
   */
  quietPlus?: boolean;
  /** "aqui". */
  here: string;
  /** "entre eles Medida de savings": the path's child named after a folded row's count. */
  among: (name: string) => string;
}

export type ArvInk = "primary" | "secondary" | "tertiary";

export interface ArvRun {
  text: string;
  font: VizFont;
  ink: ArvInk;
  /** Room for a drawn mark (the direct notes' dashed mini-swatch); its x is in the line's `swatches`. */
  swatch?: "direct";
}

export interface ArvLine {
  /** Where the line starts (or ends, for `anchor: "end"`). */
  x: number;
  top: number;
  lh: number;
  runs: ArvRun[];
  /** Drawn width of the runs, no margin. */
  width: number;
  anchor: "start" | "end";
  /** Where each swatch run starts (x), for the drawing. */
  swatches?: number[];
}

export interface ArvMark {
  kind: "warn" | "aqui";
  x: number;
  y: number;
  w: number;
  h: number;
}

export type ArvPartKind = "row" | "roll" | "direct";

export interface ArvPart {
  id: string;
  kind: ArvPartKind;
  /** The column: 0 for the first one drawn. */
  column: number;
  /** The drawn box (gaps already taken off). */
  x: number;
  y: number;
  w: number;
  h: number;
  /** The row's or the direct part's node; null for a roll. */
  node: ArvNode | null;
  /** A roll's members, in size order (the direct notes last). */
  members: ArvNode[];
  /** The row whose children this part is among; null in the first column. */
  parentId: string | null;
  notes: number;
  grow: number;
  step: CellStep;
  /** Spans to the right edge: nothing of it is drawn further right. */
  leaf: boolean;
  /** Children a leaf row names itself (all of them would have fallen into one roll). */
  inline: ArvNode[] | null;
  /** Topics below a folded row that are counted, not drawn (" · 4 subtópicos"). */
  folded: number;
  lines: ArvLine[];
  marks: ArvMark[];
  /** "+N" as printed: the right-hand words and the number they say (0 when none). */
  plus: ArvLine | null;
  printed: number;
  /** Members a roll or an inline list names by name. */
  named: number;
  path: boolean;
  here: boolean;
  selected: boolean;
  /** A name had to be cut with "…" (the person's own text; whole on hover and focus). */
  cut: boolean;
  /** A folded row's subtopic strip is drawn under its words (round 3, §2). */
  strip: boolean;
  /** The part has words drawn in it. */
  labelled: boolean;
  /**
   * Drawn at the frame's one scale (round 4, §1); false for a roll, a protected or floored cell
   * lifted to its least height, and the block that lent a first-column roll its missing pixels.
   */
  scaled: boolean;
}

export interface ArvColumn {
  x: number;
  w: number;
  /** Absolute depth of the column's parts. */
  depth: number;
  /** Something is drawn in it. */
  used: boolean;
}

export interface ArvTick {
  y: number;
  label: string | null;
  major: boolean;
}

export interface ArvLayoutStats {
  /** Drawn parts with no words (must be 0). */
  unlabelled: number;
  /** Parts under 16 px drawn alone (must be 0). */
  aloneSmall: number;
  /** Names cut with "…" (0 on the fixtures). */
  cutNames: number;
  /** Rows that should name their children inline and could not (they stay counted). */
  inlineCounted: number;
  /** Topics drawn as their own row, and topics that share a line (a roll or a row's list). */
  rowTopics: number;
  sharedTopics: number;
  /** Rows a roll or a list names. */
  rolls: number;
  /** Origins or selections whose floor paid two lines only (their names wrap in what they have). */
  cappedNames: number;
  /** Two-line rolls whose second member is cut at a word to stay named (whole in the tooltip). */
  cutRollNames: number;
  /** Sum checks that failed (data): "+N" or notes of a row's parts against the row. */
  sumErrors: string[];
}

export interface ArvLayout {
  parts: ArvPart[];
  byId: ReadonlyMap<string, ArvPart>;
  /** Keyboard order: depth first, top to bottom (each row before its children). */
  order: string[];
  columns: ArvColumn[];
  /** The chart's box in the SVG (the ruler sits in the gutter left of x0). */
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  total: number;
  ticks: ArvTick[];
  /** The area names' one size for the frame (Source Serif 4). */
  areaSize: 17 | 15 | 13;
  /** The deepest drawn row on the way to where the person was, or null. */
  hereId: string | null;
  /** The frame's one scale, px per note (round 4, §1). */
  k: number;
  /** Parts with no notes that no roll names (the chart lists them under it, round 4, §5). */
  unnamed: ArvNode[];
  stats: ArvLayoutStats;
}

export interface ArvInput {
  /** The first column's nodes (the areas, or a branch's topics when it is opened alone). */
  roots: readonly ArvNode[];
  /** The SVG's width (gutter included) and the chart's height (column heads excluded). */
  width: number;
  height: number;
  /** Whether a row may open its children here (`column` of the row, 0 first). */
  open: (node: ArvNode, column: number) => boolean;
  /** The selected topic, where the person was (its key) and the keys on the way to it. */
  selectedKey: string | null;
  originKey: string | null;
  pathKeys: ReadonlySet<string>;
  /** Other parts drawn as their own blocks (the ones the headline names). */
  alsoKeep?: ReadonlySet<string>;
  measure: MeasureText;
  words: ArvWords;
  /** At most this many columns (2 in a narrow frame, so the first keeps 40 % of the width). */
  maxLevels?: number;
}

const ui = (size: number, weight: 400 | 500 | 550 | 650): VizFont => ({
  family: "ui",
  size,
  weight
});
const metaFont = ui(12, 400);
const plusFont = ui(12, 550);
export const arvorePillFont = ui(12, 550);
const pillFont = arvorePillFont;
const areaFont = (size: number): VizFont => ({ family: "reading", size, weight: 550 });
const areaLineHeight: Readonly<Record<17 | 15 | 13, number>> = { 17: 22, 15: 20, 13: 18 };
/** An area row's least height: its serif name at 13 px on one line (round 3, §4). */
const areaRowMin = areaLineHeight[13] + 2;
/** The origin's and the selection's least height: 20 px, the 13 px pill 1.5 px clear of the 2 px
 * selection line (round 6, §6). */
const ownRowMin = 20;
const separator = " · ";
const small = (drawn: number) => drawn < arvoreRowMin - 0.05;

interface Placed {
  node: ArvNode;
  /** The drawn span in px (gap included). */
  h: number;
  /** Drawn taller than its share of the list (a floor): it never opens. */
  lifted: boolean;
}
type PlanItem = { roll: false; p: Placed } | { roll: true; run: ArvNode[]; h: number };
interface Plan {
  ok: boolean;
  out: PlanItem[];
  /** Every child is in the one roll: the parent names them instead. */
  whole: boolean;
  /** Children with no notes and no roll to name them in (the chart lists them under it). */
  unnamed: ArvNode[];
  /** The origin or the selection drawn under its whole name's lines (it wraps in what it has). */
  capped: ArvNode[];
}

/** A roll's and a block's least span (16 px drawn, plus the gap). */
const blockSpan = arvoreRowMin + arvoreGap;
/** The origin's or the selection's floor when its list cannot pay more: two lines (36 px drawn). */
const cappedSpan = 2 * arvoreRowMin + 4 + arvoreGap;
/** The least share of its true height an unprotected block keeps before the list falls back. */
export const arvoreLeastShare = 0.85;
/** The same for a deeper list that holds the origin, the selection or a cell on the way to them. */
export const arvoreProtectedShare = 0.7;

/**
 * How much of its name a floor pays for: 0 every line of the origin's and the selection's names,
 * 1 at most two lines (36 px), 2 none (the base floor of its kind).
 */
export type FloorLevel = 0 | 1 | 2;

export interface PlanRules {
  /** Protected: never rolled, lifted to its floor (the origin, the selection, the headline's
   * subject and the cells on the way to them). */
  protect: (node: ArvNode) => boolean;
  /** The origin and the selection: never rolled, in any fallback (the weaker protections may go). */
  strong?: (node: ArvNode) => boolean;
  /** A block's least span; a block under it is lifted to it, its siblings paying in proportion. */
  floor: (node: ArvNode, level?: FloorLevel) => number;
  /** The first column, which has no parent to name its parts: it always draws. */
  forced?: boolean;
  /** The span the list fills (its parent's drawn span); the sum of its true spans by default. */
  room?: number;
}

interface Payer {
  node: ArvNode | null;
  t: number;
  f: number;
  prot: boolean;
}

/**
 * Spans for blocks and a roll filling `room`: one shrink factor for every payer, the ones that would
 * fall under their floor fixed at it (and an unprotected block never shorter than a smaller one fixed
 * before it), so heights keep the notes' order. Null when the floors alone overflow the room.
 */
function fillRoom(payers: Payer[], room: number): { spans: Map<Payer, number>; s: number } | null {
  const fixed = new Map<Payer, number>();
  const ascending = [...payers].sort((a, b) => a.t - b.t);
  const plain = (payer: Payer) => payer.node !== null && !payer.prot;
  let s: number;
  for (;;) {
    const free = payers.filter((payer) => !fixed.has(payer));
    const fixedSum = [...fixed.values()].reduce((sum, h) => sum + h, 0);
    const freeTrue = free.reduce((sum, payer) => sum + payer.t, 0);
    if (fixedSum > room + 1e-6) return null;
    s = freeTrue > 0 ? (room - fixedSum) / freeTrue : 1;
    let changed = false;
    let least = 0;
    for (const payer of ascending) {
      const at = fixed.get(payer);
      if (at !== undefined) {
        if (plain(payer)) least = Math.max(least, at);
        continue;
      }
      const need = plain(payer) ? Math.max(payer.f, least) : payer.f;
      if (payer.t * s < need - 1e-9) {
        fixed.set(payer, need);
        if (plain(payer)) least = Math.max(least, need);
        changed = true;
      }
    }
    if (!changed) break;
  }
  const spans = new Map<Payer, number>();
  const free = payers.filter((payer) => !fixed.has(payer));
  if (free.length > 0) for (const payer of free) spans.set(payer, payer.t * s);
  for (const [payer, h] of fixed) spans.set(payer, h);
  if (free.length === 0) {
    // Every payer at its floor and room to spare: the spare goes in proportion to the notes.
    const fixedSum = [...fixed.values()].reduce((sum, h) => sum + h, 0);
    const allTrue = payers.reduce((sum, payer) => sum + payer.t, 0);
    const spare = room - fixedSum;
    if (spare < -1e-6) return null;
    for (const payer of payers) spans.set(payer, spans.get(payer)! + (spare * payer.t) / allTrue);
    s = Math.min(1, ...payers.filter(plain).map((payer) => spans.get(payer)! / payer.t));
  }
  return { spans, s };
}

/**
 * The blocks and the roll of a list of siblings (round 5, B). A child is its own block when it
 * reaches 16 px at the list's scale, or when it is protected; the other children roll beside it. A
 * block under its floor (a protected cell under 16 px or its name's lines, an area under 20 px,
 * direct notes under 18 px, the roll under 16 px) is lifted to it, and every other part of the list
 * gives the pixels in proportion to its notes, so a part with more notes is never drawn shorter than
 * an unprotected sibling with fewer. Where that would shrink a block under 85 % of its true height,
 * the smallest lifted blocks join the roll, then the origin's and the selection's names pay for two
 * lines at most (they wrap in what they have, and are cut last); a deeper list that still cannot keep
 * 85 % does not open (`ok` false: its parent names or counts it), or 70 % with a protected cell. The
 * first column always draws: its weaker protections go before the origin and the selection, which
 * are never rolled.
 */
export function planSiblings(nodes: readonly ArvNode[], k: number, rules: PlanRules): Plan {
  const drawn = nodes.filter((node) => node.notes > 0);
  const empty = nodes.filter((node) => node.notes <= 0);
  const notes = drawn.reduce((sum, node) => sum + node.notes, 0);
  const room = rules.room ?? notes * k;
  const kl = notes > 0 ? room / notes : k;
  const trueSpan = (node: ArvNode) => node.notes * kl;
  const strong = rules.strong ?? (() => false);
  const forced = rules.forced === true;

  interface Fit {
    rolled: Set<ArvNode>;
    spans: Map<ArvNode | "roll", number>;
    s: number;
    level: FloorLevel;
  }
  // Against the frame's scale `k`: a list inside a shrunk parent has that much less to give.
  const keeps = (result: Fit) => result.s * Math.min(1, kl / k) >= arvoreLeastShare - 1e-9;
  const fit = (protect: (node: ArvNode) => boolean, level: FloorLevel): Fit | null => {
    const floorOf = (node: ArvNode) => rules.floor(node, strong(node) ? level : 0);
    const rolled = new Set<ArvNode>(
      drawn.filter((node) => !protect(node) && trueSpan(node) < blockSpan - 1e-9)
    );
    let last: Fit | null = null;
    for (;;) {
      const blocks = drawn.filter((node) => !rolled.has(node));
      const rollTrue = [...rolled].reduce((sum, node) => sum + trueSpan(node), 0);
      const payers: Payer[] = blocks.map((node) => ({
        node,
        t: trueSpan(node),
        f: floorOf(node),
        prot: protect(node)
      }));
      if (rolled.size > 0 && blocks.length > 0)
        payers.push({ node: null, t: rollTrue, f: blockSpan, prot: false });
      const filled =
        blocks.length > 0 ? fillRoom(payers, room) : { spans: new Map<Payer, number>(), s: 1 };
      const result: Fit | null = filled
        ? {
            rolled: new Set(rolled),
            spans: new Map(
              [...filled.spans].map(([payer, h]) => [payer.node ?? ("roll" as const), h])
            ),
            s: filled.s,
            level
          }
        : null;
      if (result && keeps(result)) return result;
      if (result) last = result;
      // The smallest lifted unprotected block joins the roll; with none lifted, a lifted roll (or a
      // list its floors overflow) takes the smallest unprotected block.
      const liftedPayer = (payer: Payer) =>
        filled !== null && filled.spans.get(payer)! > payer.t * filled.s + 1e-6;
      const open = blocks
        .filter((node) => !protect(node))
        .filter((node) => forced || trueSpan(node) < 2 * blockSpan)
        .sort((a, b) => a.notes - b.notes || (a.key < b.key ? 1 : -1));
      const lifted = open.filter((node) =>
        liftedPayer(payers.find((payer) => payer.node === node)!)
      );
      const rollPayer = payers.find((payer) => payer.node === null);
      const next =
        lifted[0] ??
        (filled === null || (rollPayer !== undefined && liftedPayer(rollPayer))
          ? open[0]
          : undefined);
      if (!next) return last;
      rolled.add(next);
    }
  };

  const hasProtected = drawn.some(rules.protect);
  const tries: Array<[(node: ArvNode) => boolean, FloorLevel]> = [
    [rules.protect, 0],
    [rules.protect, 1]
  ];
  if (forced) tries.push([strong, 1], [strong, 2]);
  let chosen: Fit | null = null;
  let fallback: Fit | null = null;
  for (const [protect, level] of tries) {
    const result = fit(protect, level);
    if (!result) continue;
    if (keeps(result)) {
      chosen = result;
      break;
    }
    // Below 85 %: the fit that keeps the most of the scale, should nothing reach it.
    if (!fallback || result.s > fallback.s + 1e-9) fallback = result;
  }
  // A deeper list with a protected cell opens down to 70 % of its scale; past that it does not open and
  // its row carries the cell ("aqui", "entre eles …"). The first column always draws.
  if (
    !chosen &&
    fallback &&
    (forced || (hasProtected && fallback.s * Math.min(1, kl / k) >= arvoreProtectedShare - 1e-9))
  )
    chosen = fallback;
  if (!chosen && forced) {
    // The last resort: the origin and the selection at their base floors, everything else rolled.
    const keep = drawn.filter(strong);
    const rest = drawn.filter((node) => !strong(node));
    const payers: Payer[] = keep.map((node) => ({
      node,
      t: trueSpan(node),
      f: rules.floor(node, 2),
      prot: true
    }));
    if (rest.length > 0 && keep.length > 0)
      payers.push({
        node: null,
        t: rest.reduce((sum, node) => sum + trueSpan(node), 0),
        f: blockSpan,
        prot: false
      });
    const filled = keep.length > 0 ? fillRoom(payers, room) : null;
    chosen = {
      rolled: new Set(filled ? rest : drawn),
      spans: filled
        ? new Map([...filled.spans].map(([payer, h]) => [payer.node ?? ("roll" as const), h]))
        : new Map(),
      s: filled?.s ?? 1,
      level: 2
    };
  }
  if (!chosen) return { ok: false, out: [], whole: false, unnamed: [], capped: [] };

  const { rolled, spans } = chosen;
  const whole = drawn.length > 0 && rolled.size === drawn.length;
  const run = [
    ...drawn.filter((node) => rolled.has(node) && node.kind === "topic"),
    ...drawn.filter((node) => rolled.has(node) && node.kind === "direct")
  ];
  const rollSpan = whole ? room : (spans.get("roll") ?? 0);
  const one = (node: ArvNode): PlanItem => {
    const h = spans.get(node)!;
    return { roll: false, p: { node, h, lifted: h > trueSpan(node) + 0.5 } };
  };
  const out: PlanItem[] = drawn
    .filter((node) => !rolled.has(node) && node.kind === "topic")
    .map(one);
  // One member and nothing else to name: drawn as itself (a row or direct notes), not a roll of one.
  if (run.length === 1 && empty.length === 0)
    out.push({
      roll: false,
      p: { node: run[0]!, h: rollSpan, lifted: rollSpan > trueSpan(run[0]!) + 0.5 }
    });
  else if (run.length > 0) out.push({ roll: true, run: [...run, ...empty], h: rollSpan });
  out.push(...drawn.filter((node) => !rolled.has(node) && node.kind === "direct").map(one));
  const capped =
    chosen.level === 0
      ? []
      : drawn.filter(
          (node) =>
            strong(node) &&
            !rolled.has(node) &&
            rules.floor(node, chosen.level) < rules.floor(node, 0) - 0.5 &&
            spans.get(node)! < rules.floor(node, 0) - 0.5
        );
  return { ok: true, out, whole, unnamed: run.length > 0 ? [] : empty, capped };
}

/** The room before inline direct notes where the drawing puts their dashed mini-swatch. */
export const directSwatchRoom = "\u00a0\u00a0\u00a0\u00a0\u00a0\u00a0";

/** A run list's width, no margin. */
const runsWidth = (runs: readonly ArvRun[], measure: MeasureText) =>
  runs.reduce((sum, run) => sum + measure(run.text, run.font), 0);

/** Whether runs fit a room, with the 3 % safety margin every measured box carries. */
const fitsRoom = (width: number, room: number) => width * measureMargin <= room + 0.05;

interface ListPart {
  runs: ArvRun[];
  width: number;
}
interface ListLayout {
  lines: ListPart[][];
  shown: number;
  total: number;
}

/**
 * Members over `maxLines` lines ("A 12 · B 9 · e mais 3 · notas diretas 9"): the first line `first`
 * px wide, the others `rest`; members drop from the end into "e mais N" until it fits; never empty.
 */
function layoutList(
  members: readonly ArvNode[],
  options: { first: number; rest: number; maxLines: number; ink: ArvInk },
  measure: MeasureText,
  words: ArvWords
): ListLayout | null {
  const tops = members.filter((member) => member.kind === "topic");
  const direct = members.find((member) => member.kind === "direct");
  const sepWidth = measure(separator, metaFont);
  const part = (runs: ArvRun[]): ListPart => ({ runs, width: runsWidth(runs, measure) });
  const memberPart = (member: ArvNode): ListPart =>
    member.kind === "direct"
      ? part([
          { text: directSwatchRoom, font: metaFont, ink: options.ink, swatch: "direct" },
          {
            text: member.unsorted ? words.unsorted(member.notes) : words.direct(member.notes),
            font: metaFont,
            ink: options.ink
          }
        ])
      : part([
          { text: member.name, font: metaFont, ink: "primary" },
          { text: ` ${words.number(member.notes)}`, font: metaFont, ink: options.ink }
        ]);
  const minShown = Math.min(1, tops.length);
  // Measured once (a roll of 500 siblings tries every count).
  const topParts = tops.map(memberPart);
  const directPart = direct ? memberPart(direct) : null;
  for (let shown = tops.length; shown >= minShown; shown -= 1) {
    const parts = topParts.slice(0, shown);
    if (shown < tops.length)
      parts.push(
        part([{ text: words.andMore(tops.length - shown), font: metaFont, ink: options.ink }])
      );
    if (directPart) parts.push(directPart);
    const lines: ListPart[][] = [[]];
    let used = 0;
    let ok = true;
    for (const each of parts) {
      const line = lines.at(-1)!;
      const add = (line.length > 0 ? sepWidth : 0) + each.width;
      if (fitsRoom(used + add, lines.length === 1 ? options.first : options.rest)) {
        line.push(each);
        used += add;
      } else if (lines.length < options.maxLines && fitsRoom(each.width, options.rest)) {
        lines.push([each]);
        used = each.width;
      } else {
        ok = false;
        break;
      }
    }
    if (ok && lines[0]!.length > 0) return { lines, shown, total: tops.length };
  }
  return null;
}

const listRuns = (line: readonly ListPart[], ink: ArvInk): ArvRun[] =>
  line.flatMap((each, index) =>
    index === 0 ? each.runs : [{ text: separator, font: metaFont, ink }, ...each.runs]
  );

/** Counts and separators: the secondary ink, the primary on the loud step (design §3.3). */
const metaInk = (step: CellStep): ArvInk => (step === 2 ? "primary" : "secondary");

function line(
  x: number,
  top: number,
  lh: number,
  runs: ArvRun[],
  measure: MeasureText,
  anchor: "start" | "end" = "start"
): ArvLine {
  const swatches: number[] = [];
  let at = 0;
  for (const run of runs) {
    if (run.swatch) swatches.push(round1(x + at));
    at += measure(run.text, run.font);
  }
  return {
    x: round1(x),
    top: round1(top),
    lh,
    runs,
    width: runsWidth(runs, measure),
    anchor,
    ...(swatches.length > 0 && anchor === "start" ? { swatches } : {})
  };
}

/** "+N" (or "+N no grupo") at the right end of a part, on a 16 px line from `top`. */
function plusLine(part: ArvPart, top: number, text: string, measure: MeasureText): ArvLine {
  return line(
    part.x + part.w - arvorePad,
    top,
    16,
    [{ text, font: plusFont, ink: metaInk(part.step) }],
    measure,
    "end"
  );
}

const plusText = (grow: number, words: ArvWords) => `+${words.number(grow)}`;
const plusWidth = (grow: number, words: ArvWords, measure: MeasureText) =>
  grow > 0 && !words.quietPlus ? measure(plusText(grow, words), plusFont) * measureMargin + 12 : 0;
const pillWidth = (words: ArvWords, measure: MeasureText) => measure(words.here, pillFont) + 12;

/** A topic with a warning (the ⚠ is drawn wherever it is drawn or named: S10). */
const warned = (node: ArvNode) => node.kind === "topic" && node.health !== "good";
/** A row carries the ⚠ for itself and for the children it names inline. */
const rowWarns = (part: ArvPart) =>
  part.kind === "row" &&
  part.node !== null &&
  (warned(part.node) || (part.inline ?? []).some(warned));

/** Room the marks after a name need: ⚠ (14 + 6) and the "aqui" pill (+ 6). */
function marksWidth(part: ArvPart, words: ArvWords, measure: MeasureText): number {
  const warn = rowWarns(part) ? 20 : 0;
  return warn + (part.here ? pillWidth(words, measure) + 6 : 0);
}

/** The marks after a name's last line, at the measured width of its runs (no margin). */
function marksAfter(
  part: ArvPart,
  x: number,
  top: number,
  lh: number,
  words: ArvWords,
  measure: MeasureText
): ArvMark[] {
  const marks: ArvMark[] = [];
  let at = x;
  if (rowWarns(part)) {
    const size = Math.min(14, lh);
    marks.push({ kind: "warn", x: round1(at), y: round1(top + (lh - size) / 2), w: size, h: size });
    at += 20;
  }
  if (part.here)
    marks.push({
      kind: "aqui",
      x: round1(at),
      // 13 px tall (round 6, §6): on the origin's 20 px row it sits 1.5 px clear of the 2 px
      // selection line.
      y: round1(top + (lh - Math.min(13, lh)) / 2),
      w: round1(pillWidth(words, measure)),
      h: Math.min(13, lh)
    });
  return marks;
}

/** A roll's words: members in size order, "e mais N", and its "+N" (see `layoutList`). */
function labelRoll(part: ArvPart, measure: MeasureText, words: ArvWords): void {
  const ink = metaInk(part.step);
  const lineCount = part.h >= 28 ? Math.max(1, Math.floor((part.h - 1) / 14)) : 1;
  const lh = Math.min(16, (part.h - 1) / lineCount);
  // A rolled member with a warning: the ⚠ after the roll's words, its room kept (S10).
  const warnRoll = part.members.some(warned);
  const room = part.w - 2 * arvorePad - (warnRoll ? 20 : 0);
  const group = part.grow > 0 && !words.quietPlus ? words.plusGroup(part.grow) : "";
  const bare = part.grow > 0 && !words.quietPlus ? plusText(part.grow, words) : "";
  const widthOf = (text: string) => (text ? measure(text, plusFont) * measureMargin + 12 : 0);
  // Tries, best first (S1: a bare "+N" beside a member reads as that member's): "+N no grupo" at
  // on its own line under the members (a taller roll), else at the end of the last line; a bare "+N" only
  // on a one-line roll. Fewer members ("e mais N") come before the "+N" ever moves.
  type Try = { plus: string; where: "last" | "own" };
  const tries: Try[] =
    part.grow === 0 || words.quietPlus
      ? [{ plus: "", where: "last" }]
      : part.members.filter((member) => member.notes > 0).length === 1
        ? // One member with notes: its own "+N", never "no grupo".
          [{ plus: bare, where: "last" }]
        : lineCount === 1
          ? [
              { plus: group, where: "last" },
              { plus: bare, where: "last" }
            ]
          : [
              { plus: group, where: "own" },
              { plus: group, where: "last" }
            ];
  let chosen: { lay: ListLayout; plus: Try } | null = null;
  for (const option of tries) {
    const reserve = widthOf(option.plus);
    const own = option.where === "own";
    const first = !own && lineCount === 1 ? room - reserve : room;
    const rest = own ? room : room - reserve;
    const maxLines = own ? lineCount - 1 : lineCount;
    const lay = layoutList(part.members, { first, rest, maxLines, ink }, measure, words);
    // One whole member and "e mais N" over two lines beats any cut name (S1, round 3); of the
    // placements of the "+N", the one that names the most members wins (round 4, §4).
    if (lay && lay.shown >= Math.min(1, lay.total) && (!chosen || lay.shown > chosen.lay.shown))
      chosen = { lay, plus: option };
  }
  // A roll of two lines or more names at least two members (round 5): the first whole on line 1, the
  // next on line 2 (cut at a word if it must be) with "e mais N" and "+N no grupo" at its right.
  const named = part.members.filter((member) => member.kind === "topic" && member.notes > 0);
  if (
    lineCount >= 2 &&
    named.length >= 2 &&
    !part.members.some((member) => member.kind === "direct") &&
    (!chosen || chosen.lay.shown < 2)
  ) {
    const [a, b] = named as [ArvNode, ArvNode];
    const headRuns: ArvRun[] = [
      { text: a.name, font: metaFont, ink: "primary" },
      { text: ` ${words.number(a.notes)}`, font: metaFont, ink }
    ];
    const more = part.members.filter((member) => member.kind === "topic").length - 2;
    const tail = ` ${words.number(b.notes)}${more > 0 ? `${separator}${words.andMore(more)}` : ""}`;
    const second = wrapTextBalanced(
      b.name,
      (room - widthOf(group)) / measureMargin - measure(tail, metaFont),
      { measure, font: metaFont, locale: words.locale, maxLines: 1 }
    );
    const secondName = second.lines[0] ?? "";
    if (fitsRoom(runsWidth(headRuns, measure), room) && secondName !== "" && secondName !== "…") {
      const top = part.y + Math.max(0, Math.min(4, (part.h - 2 * lh) / 2));
      part.lines = [
        line(part.x + arvorePad, top, lh, headRuns, measure),
        line(
          part.x + arvorePad,
          top + lh,
          lh,
          [
            { text: secondName, font: metaFont, ink: "primary" },
            { text: tail, font: metaFont, ink }
          ],
          measure
        )
      ];
      part.named = 2;
      part.cut = second.cut;
      part.labelled = true;
      if (part.grow > 0 && !words.quietPlus) {
        part.plus = plusLine(part, top + lh + (lh - 16) / 2, group, measure);
        part.printed = part.grow;
      }
      return;
    }
  }
  if (!chosen) {
    // The last resort: the first member's name cut at a word, so the roll still names one.
    const first = part.members.find((member) => member.kind === "topic") ?? part.members[0]!;
    const tail = ` ${words.number(first.notes)}${separator}${words.andMore(part.members.length - 1)}`;
    const reserve = widthOf(bare);
    const cut = wrapTextBalanced(
      first.name,
      (room - reserve) / measureMargin - measure(tail, metaFont),
      {
        measure,
        font: metaFont,
        locale: words.locale,
        maxLines: 1
      }
    ).lines[0];
    const runs: ArvRun[] = [
      { text: cut ?? "", font: metaFont, ink: "primary" },
      { text: tail, font: metaFont, ink }
    ];
    const top = part.y + Math.max(0, (part.h - 16) / 2);
    part.lines = [line(part.x + arvorePad, top, 16, runs, measure)];
    part.named = 1;
    part.cut = true;
    part.labelled = true;
    if (part.grow > 0 && !words.quietPlus) {
      // A bare "+N" only on a one-line roll; a taller one gives "+N no grupo" its own line.
      part.plus =
        lineCount > 1
          ? plusLine(part, Math.min(top + 16, part.y + part.h - 16), group, measure)
          : plusLine(part, top, bare, measure);
      part.printed = part.grow;
    }
    return;
  }
  const { lay, plus } = chosen;
  // "+N no grupo" under a one-line list in a taller roll takes a line of its own.
  const ownLine =
    part.grow > 0 &&
    !words.quietPlus &&
    lineCount > 1 &&
    (plus.where === "own" || lay.lines.length === 1);
  const blockLines = lay.lines.length + (ownLine ? 1 : 0);
  const top = part.y + Math.max(0, Math.min(4, (part.h - blockLines * lh) / 2));
  part.lines = lay.lines.map((members, index) =>
    line(part.x + arvorePad, top + index * lh, lh, listRuns(members, ink), measure)
  );
  part.named = lay.shown;
  part.labelled = true;
  if (part.grow > 0 && !words.quietPlus) {
    const lastTop = top + (blockLines - 1) * lh;
    part.plus = plusLine(part, lastTop + (lh - 16) / 2, plus.plus, measure);
    part.printed = part.grow;
  }
}

/** The ⚠ of a roll that holds a member with a warning, after its last line's words (S10). */
function warnAfterRoll(part: ArvPart): void {
  const last = part.lines.at(-1);
  if (!last || !part.members.some(warned)) return;
  part.marks.push({
    kind: "warn",
    x: round1(last.x + last.width + 6),
    y: round1(last.top + (last.lh - 14) / 2),
    w: 14,
    h: 14
  });
}

/** A direct-notes part: "notas diretas 12" (one form) and its "+N". */
function labelDirect(part: ArvPart, measure: MeasureText, words: ArvWords): void {
  const node = part.node!;
  const top = part.y + Math.max(0, Math.min(4, (part.h - 16) / 2));
  const text = node.unsorted ? words.unsorted(node.notes) : words.direct(node.notes);
  part.lines = [
    line(
      part.x + arvorePad + 2,
      top,
      16,
      [{ text, font: metaFont, ink: metaInk(part.step) }],
      measure
    )
  ];
  part.labelled = true;
  if (part.grow > 0 && !words.quietPlus) {
    part.plus = plusLine(part, top, plusText(part.grow, words), measure);
    part.printed = part.grow;
  }
}

/** The name of the child on the way to where the person was, for a folded path row. */
function pathChildOf(part: ArvPart, pathKeys: ReadonlySet<string>): ArvNode | null {
  return part.node?.children.find((child) => pathKeys.has(child.key)) ?? null;
}

/** The strip under a folded row 24 px or taller (its subtopics' notes, round 3, §2): 8 px kept. */
export const arvoreStripMin = 24;
/** The strip's geometry (round 5, §1): 6 px high, 4 px above the row's bottom, 8 px inside its sides,
 * segments 2 px apart and at least 4 px wide (narrower ones merge into one tail segment). */
export const arvoreStripHeight = 6;
/** The track the segments sit in (round 6, §1): 8 px of `--surface-canvas`, the segments 1 px inside. */
export const arvoreStripTrack = 8;
export const arvoreStripBottom = 4;
export const arvoreStripInset = 8;
export const arvoreStripGap = 2;
export const arvoreStripLeast = 4;
/** The room a folded row keeps at its bottom for its strip (a row that names its subtopics in words
 * draws none: `labelRow`). */
export function arvStripRoom(part: ArvPart): number {
  const node = part.node;
  if (part.kind !== "row" || !node || !part.leaf || part.h < arvoreStripMin) return 0;
  return node.children.some((child) => child.kind === "topic" && child.notes > 0)
    ? arvoreStripTrack + arvoreStripBottom
    : 0;
}

/** The strip's segments for a part (see `SubtopicStrip` in `MapChart.tsx`). */
export function stripSegments(
  part: ArvPart,
  originKey: string | null
): { key: string; x: number; w: number; step: CellStep; origin: boolean }[] {
  const node = part.node;
  if (!node || !part.strip) return [];
  const kids = node.children.filter((child) => child.kind === "topic" && child.notes > 0);
  if (kids.length === 0) return [];
  // Inside the track: 1 px from its ends.
  const x0 = part.x + arvoreStripInset + 1;
  const width = part.w - 2 * arvoreStripInset - 2;
  const total = kids.reduce((sum, child) => sum + child.notes, 0);
  const gaps = (count: number) => Math.max(0, count - 1) * arvoreStripGap;
  // Which subtopics stand alone: 4 px or wider at the strip's scale, or the origin.
  const share = (notes: number, count: number) => (notes / total) * (width - gaps(count));
  let alone = kids;
  for (let pass = 0; pass < 4; pass += 1) {
    const count = alone.length + (alone.length < kids.length ? 1 : 0);
    const next = kids.filter(
      (child) => child.key === originKey || share(child.notes, count) >= arvoreStripLeast
    );
    if (next.length === alone.length) break;
    alone = next;
  }
  const rest = kids.filter((child) => !alone.includes(child));
  const items = [
    ...alone.map((child) => ({
      key: child.key,
      notes: child.notes,
      grow: child.grow,
      origin: child.key === originKey
    })),
    ...(rest.length > 0
      ? [
          {
            key: "tail:" + node.key,
            notes: rest.reduce((sum, child) => sum + child.notes, 0),
            grow: rest.reduce((sum, child) => sum + child.grow, 0),
            origin: false
          }
        ]
      : [])
  ];
  const free = width - gaps(items.length);
  // The origin keeps at least 4 px; the others share what is left by their notes.
  const originItem = items.find((item) => item.origin);
  const originW = originItem ? Math.max(arvoreStripLeast, (originItem.notes / total) * free) : 0;
  const othersNotes = items
    .filter((item) => !item.origin)
    .reduce((sum, item) => sum + item.notes, 0);
  let x = x0;
  return items.map((item) => {
    const w = item.origin
      ? originW
      : othersNotes > 0
        ? (item.notes / othersNotes) * (free - originW)
        : 0;
    const segment = {
      key: item.key,
      x,
      w,
      step: cellStepOf(item.grow, item.notes),
      origin: item.origin
    };
    x += w + arvoreStripGap;
    return segment;
  });
}

/**
 * A topic or subtopic row: its name (13/18 from 22 px, else 12/16 centred) with its count after it
 * on its last line; a folded row adds " · N subtópicos"; a row that names its children lists them
 * on the next lines, or after a colon on its own line when all of them fit there. Fallbacks, in
 * order: the smaller size, two balanced lines, the list counted instead of named, the name cut at a
 * word (the person's own text, whole on hover and focus).
 */
/** A name of two words or more in two lines of the closest widths (one line when it is one word). */
function splitInTwo(name: string, measure: MeasureText, font: VizFont): string[] {
  const parts = name.split(" ");
  if (parts.length < 2) return [name];
  let best: string[] = [name];
  let bestWidth = Number.POSITIVE_INFINITY;
  for (let at = 1; at < parts.length; at += 1) {
    const lines = [parts.slice(0, at).join(" "), parts.slice(at).join(" ")];
    const widest = Math.max(...lines.map((line) => measure(line, font)));
    if (widest < bestWidth) {
      bestWidth = widest;
      best = lines;
    }
  }
  return best;
}

function labelRow(
  part: ArvPart,
  measure: MeasureText,
  words: ArvWords,
  pathKeys: ReadonlySet<string>,
  stats: ArvLayoutStats,
  whole = false
): void {
  const counted = stats.inlineCounted;
  const reset = () => {
    Object.assign(part, { lines: [], marks: [], plus: null, printed: 0, named: 0, cut: false });
    stats.inlineCounted = counted;
  };
  // One rule for a row's detail (round 7, §1). A topic row with subtopics, 24 px or taller:
  // 1. names its subtopics where they fit;
  // 2. else carries their strip where its whole name leaves 12 px under the drawn name block (the
  //    8 px track and 4 px);
  // 3. a row whose own name is cut keeps it on one line and carries the strip.
  // The only rows with neither are those under 24 px, or whose whole name leaves less than 12 px.
  if (part.inline && arvStripRoom(part) > 0) {
    labelRowIn(part, measure, words, pathKeys, stats, false, whole);
    if (part.named > 0) return;
    reset();
  }
  if (arvStripRoom(part) > 0) {
    labelRowIn(part, measure, words, pathKeys, stats, true, whole);
    // Names that fit only over the strip (a smaller size) do not take it: the strip counts them.
    if (part.named > 0) {
      reset();
      labelRowIn(part, measure, words, pathKeys, stats, true, whole, true);
    }
    if (part.named === 0 && !part.cut) {
      part.strip = true;
      return;
    }
    const cutAbove = part.named === 0 && part.cut;
    reset();
    // A name never yields to the strip: where it is whole without it, it keeps the row.
    labelRowIn(part, measure, words, pathKeys, stats, false, whole);
    if (!cutAbove || !part.cut) return;
    reset();
    labelRowIn(part, measure, words, pathKeys, stats, true, whole);
    // ...unless the "aqui" pill cannot keep its 3 px above the track there (round 7, §2).
    const track = part.y + part.h - arvStripRoom(part);
    if (
      part.marks.some(
        (mark) =>
          mark.kind === "aqui" && (mark.y < part.y + pillClear - 0.05 || mark.y + mark.h > track)
      )
    ) {
      reset();
      labelRowIn(part, measure, words, pathKeys, stats, false, whole);
      return;
    }
    part.strip = true;
    return;
  }
  labelRowIn(part, measure, words, pathKeys, stats, false, whole);
}

/** The "aqui" pill's least distance to its row's edges (round 7, §2). */
const pillClear = 3;
/**
 * The room a name block of `count` lines of `lh` px keeps above and below itself so the "aqui" pill,
 * centred on its last line, stays `pillClear` from the row's edges (over a strip, the track is below
 * the block: only the top counts).
 */
function pillRoom(
  part: ArvPart,
  lh: number,
  count: number,
  strip: number
): { top: number; bottom: number } {
  if (!part.here) return { top: 0, bottom: 0 };
  const inset = (lh - Math.min(13, lh)) / 2;
  return {
    top: Math.max(0, pillClear - inset - (count - 1) * lh),
    bottom: strip > 0 ? 0 : Math.max(0, pillClear - inset)
  };
}
/** How far a name block may overrun its row: half a pixel, none where it carries the pill. */
function pillSlack(part: ArvPart): number {
  return part.here ? 0.05 : 0.5;
}
/** A block's top inside its row: `wanted`, moved to keep the pill's room (`pillRoom`). */
function pillTop(wanted: number, room: { top: number; bottom: number }, free: number): number {
  if (room.top === 0 && room.bottom === 0) return wanted;
  return Math.max(room.top, Math.min(wanted, free - room.bottom));
}

function labelRowIn(
  part: ArvPart,
  measure: MeasureText,
  words: ArvWords,
  pathKeys: ReadonlySet<string>,
  stats: ArvLayoutStats,
  withStrip: boolean,
  whole = false,
  counted = false
): void {
  const node = part.node!;
  // Three lines at most, but the origin and the selection take every line their block holds (S2).
  const lineCap = whole ? 99 : 3;
  const ink = metaInk(part.step);
  const weight = part.column === 0 ? 550 : node.depth <= 2 ? 550 : 500;
  const childDepth = node.depth + 1;
  const foldCount = part.inline
    ? part.inline.filter((child) => child.kind === "topic").length
    : part.folded;
  const foldWords = foldCount > 0 ? `${separator}${words.fold(foldCount, childDepth)}` : "";
  const pathChild = part.leaf && !part.inline && part.here ? pathChildOf(part, pathKeys) : null;
  const plusW = plusWidth(part.grow, words, measure);
  const room = part.w - 2 * arvorePad - plusW - marksWidth(part, words, measure);
  // A folded row 24 px or taller keeps its bottom 8 px for the subtopic strip (round 3, §2): its
  // words sit at the top of what is left.
  const strip = withStrip ? arvStripRoom(part) : 0;
  const rowH = part.h - strip;
  const sizes: [number, number][] = [
    ...(rowH >= arvoreTallRow
      ? ([
          [13, 18],
          [12, 16]
        ] as [number, number][])
      : // A thin row over its strip (24 px: the name line, the 8 px track, 4 px): one 12 px line.
        rowH >= 16 || strip === 0
        ? ([[12, 16]] as [number, number][])
        : ([[12, 12]] as [number, number][])),
    // Over a strip, a name of two lines or more may close to 14 px lines (round 7, §1), and a one-line
    // name with the pill to a 12 px line.
    ...(strip > 0 && rowH >= 16
      ? ([
          [12, 14],
          [12, 12]
        ] as [number, number][])
      : [])
  ];
  const tailRuns = (colon: boolean, withChild: boolean, withFold = true): ArvRun[] => [
    { text: ` ${words.number(node.notes)}`, font: metaFont, ink },
    ...(foldWords && withFold
      ? [{ text: foldWords + (colon ? ":" : ""), font: metaFont, ink }]
      : []),
    ...(withChild && pathChild
      ? [
          {
            text:
              foldWords && withFold
                ? `, ${words.among(pathChild.name)}`
                : `${separator}${pathChild.name}`,
            font: metaFont,
            ink: "primary" as const
          }
        ]
      : [])
  ];
  // S2: a name is never cut to keep words after it: drop the path child, then the fold words, and
  // only then wrap to more lines or smaller type (the loops below), before any cut.
  const variants: [boolean, boolean][] = [
    ...(pathChild ? ([[true, true]] as [boolean, boolean][]) : []),
    [false, true],
    ...(foldWords && !part.inline ? ([[false, false]] as [boolean, boolean][]) : [])
  ];
  for (const [withChild, withFold] of variants) {
    for (const [size, lh] of sizes) {
      const font = ui(size, weight);
      // Up to three lines where the row is tall enough (a long name in a narrow column, 960 px).
      const maxNameLines = Math.max(
        1,
        lh === 12 ? 1 : Math.min(lineCap, Math.floor((rowH - (lh === 14 ? 0 : 2)) / lh))
      );
      for (let nameLines = 1; nameLines <= maxNameLines; nameLines += 1) {
        let wrapped = wrapTextBalanced(node.name, room / measureMargin, {
          measure,
          font,
          locale: words.locale,
          maxLines: nameLines
        });
        // A name that fits on one line but not with its count: two lines, the count after the second.
        if (!wrapped.cut && nameLines === 2 && wrapped.lines.length === 1)
          wrapped = { ...wrapped, lines: splitInTwo(node.name, measure, font) };
        if (wrapped.cut || wrapped.lines.length !== nameLines) continue;
        const lastWidth = measure(wrapped.lines.at(-1)!, font);
        if (!fitsRoom(lastWidth + runsWidth(tailRuns(false, withChild, withFold), measure), room))
          continue;
        const blockH = nameLines * lh;
        let list: ListLayout | null = null;
        let below = false;
        if (part.inline && !counted) {
          const linesBelow = Math.floor((rowH - 2 - blockH) / 16);
          if (linesBelow >= 1) {
            list = layoutList(
              part.inline,
              {
                first: part.w - 2 * arvorePad,
                rest: part.w - 2 * arvorePad,
                maxLines: linesBelow,
                ink
              },
              measure,
              words
            );
            below = list !== null;
          }
          if (!list) {
            const after =
              room -
              (lastWidth + runsWidth(tailRuns(true, withChild, withFold), measure)) *
                measureMargin -
              6;
            list = layoutList(
              part.inline,
              { first: after, rest: 0, maxLines: 1, ink },
              measure,
              words
            );
            if (list && list.shown < list.total) list = null;
          }
        }
        const totalH = blockH + (below && list ? list.lines.length * 16 : 0);
        const pill = pillRoom(part, lh, nameLines, strip);
        if (totalH + pill.top + pill.bottom > rowH + pillSlack(part)) continue;
        const top =
          part.y +
          pillTop(
            strip > 0
              ? Math.max(rowH < 16 ? 1 : 0, Math.min(4, (rowH - totalH) / 2))
              : rowH < arvoreTallRow
                ? (rowH - totalH) / 2
                : Math.max(0, Math.min(6, (rowH - totalH) / 2)),
            pill,
            rowH - totalH
          );
        const lines: ArvLine[] = wrapped.lines.map((text, index) => {
          const runs: ArvRun[] = [{ text, font, ink: "primary" }];
          if (index === nameLines - 1) {
            runs.push(...tailRuns(list !== null && !below, withChild, withFold));
            if (list && !below)
              runs.push({ text: " ", font: metaFont, ink }, ...listRuns(list.lines[0]!, ink));
          }
          return line(part.x + arvorePad, top + index * lh, lh, runs, measure);
        });
        const last = lines.at(-1)!;
        part.marks = marksAfter(part, last.x + last.width + 6, last.top, lh, words, measure);
        if (below && list)
          for (const [index, members] of list.lines.entries())
            lines.push(
              line(
                part.x + arvorePad,
                top + blockH + index * 16,
                16,
                listRuns(members, ink),
                measure
              )
            );
        part.lines = lines;
        part.labelled = true;
        part.named = list ? list.shown : 0;
        if (part.inline && !list) stats.inlineCounted += 1;
        if (part.grow > 0 && !words.quietPlus) {
          part.plus = plusLine(part, top + (lh - 16) / 2, plusText(part.grow, words), measure);
          part.printed = part.grow;
        }
        return;
      }
    }
  }
  // The whole name alone before any cut (S2): the count stays in the readout and the table.
  const font = ui(12, weight);
  const aloneLines = Math.max(1, Math.min(lineCap, Math.floor((rowH - 2) / 16)));
  const alone = wrapTextBalanced(node.name, room / measureMargin, {
    measure,
    font,
    locale: words.locale,
    maxLines: aloneLines
  });
  // The whole name in 16 px lines, else (over a strip, or to keep the pill's 3 px) 14 px lines;
  // 12 px in a thin row over a strip (round 7, §1-2).
  const fitsAlone = (count: number, lh: number) => {
    const pill = pillRoom(part, lh, count, strip);
    return count * lh + pill.top + pill.bottom <= rowH + pillSlack(part);
  };
  const aloneLh = (count: number) =>
    strip === 0
      ? part.here && !fitsAlone(count, 16) && fitsAlone(count, 14)
        ? 14
        : 16
      : ((rowH < 16 ? [12] : count === 1 ? [16, 14, 12] : [16, 14]).find((lh) =>
          fitsAlone(count, lh)
        ) ?? 0);
  const aloneOver =
    strip > 0
      ? wrapTextBalanced(node.name, room / measureMargin, {
          measure,
          font,
          locale: words.locale,
          maxLines: Math.max(1, Math.min(lineCap, Math.floor((rowH + 0.5) / 14)))
        })
      : alone;
  if (!aloneOver.cut && aloneOver.lines.length > 0 && aloneLh(aloneOver.lines.length) > 0) {
    const lh = aloneLh(aloneOver.lines.length);
    const blockH = aloneOver.lines.length * lh;
    const top =
      part.y +
      pillTop(
        strip > 0
          ? Math.max(rowH < 16 ? 1 : 0, Math.min(4, (rowH - blockH) / 2))
          : Math.max(0, (rowH - blockH) / 2),
        pillRoom(part, lh, aloneOver.lines.length, strip),
        rowH - blockH
      );
    part.lines = aloneOver.lines.map((text, index) =>
      line(part.x + arvorePad, top + index * lh, lh, [{ text, font, ink: "primary" }], measure)
    );
    const shown = part.lines.at(-1)!;
    part.marks = marksAfter(part, shown.x + shown.width + 6, shown.top, lh, words, measure);
    part.labelled = true;
    if (part.inline) stats.inlineCounted += 1;
    if (part.grow > 0 && !words.quietPlus) {
      part.plus = plusLine(part, top, plusText(part.grow, words), measure);
      part.printed = part.grow;
    }
    return;
  }
  // Nothing whole fits in two lines or more: the name fills every line, cut last (round 5, B). Over
  // a strip a cut name keeps one line (round 7, §1).
  if (strip === 0 && aloneLines >= 2 && alone.lines.length > 0) {
    const top = part.y + Math.max(0, (rowH - alone.lines.length * 16) / 2);
    part.lines = alone.lines.map((text, index) =>
      line(part.x + arvorePad, top + index * 16, 16, [{ text, font, ink: "primary" }], measure)
    );
    const shown = part.lines.at(-1)!;
    part.marks = marksAfter(part, shown.x + shown.width + 6, shown.top, 16, words, measure);
    part.labelled = true;
    part.cut = true;
    if (part.inline) stats.inlineCounted += 1;
    if (part.grow > 0 && !words.quietPlus) {
      part.plus = plusLine(part, top, plusText(part.grow, words), measure);
      part.printed = part.grow;
    }
    return;
  }
  // Nothing whole fits: one line, the name cut at a word, the count and the fold kept.
  const tail = tailRuns(false, false, false);
  const cut = wrapTextBalanced(node.name, room / measureMargin - runsWidth(tail, measure), {
    measure,
    font,
    locale: words.locale,
    maxLines: 1
  });
  const cutLh = strip > 0 && rowH < 16 ? 12 : 16;
  const top =
    part.y +
    pillTop(
      strip > 0
        ? Math.max(rowH < 16 ? 1 : 0, Math.min(4, (rowH - cutLh) / 2))
        : Math.max(0, (rowH - 16) / 2),
      pillRoom(part, cutLh, 1, strip),
      rowH - cutLh
    );
  // Never a bare "…": at least the first word stands before it.
  const head = cut.lines[0] ?? "";
  const named = head === "" || head === "…" ? `${node.name.split(" ")[0] ?? node.name}…` : head;
  const runs: ArvRun[] = [{ text: named, font, ink: "primary" }, ...tail];
  const shown = line(part.x + arvorePad, top, cutLh, runs, measure);
  part.lines = [shown];
  part.marks = marksAfter(part, shown.x + shown.width + 6, top, cutLh, words, measure);
  part.labelled = true;
  // Over a strip, a line that cannot keep the pill's 3 px counts as cut: the row goes without the
  // strip unless its name is cut there too (`labelRow`).
  const pillRoomCut = pillRoom(part, cutLh, 1, strip);
  part.cut = cut.cut || (strip > 0 && cutLh + pillRoomCut.top > rowH + pillSlack(part));
  if (part.inline) stats.inlineCounted += 1;
  if (part.grow > 0 && !words.quietPlus) {
    part.plus = plusLine(part, top, plusText(part.grow, words), measure);
    part.printed = part.grow;
  }
}

interface AreaFit {
  form: "below" | "inline";
  lines: string[];
  lh: number;
}

/** Whether an area's serif name fits at `size`: two lines at most with "N notas" below, or one line with it. */
function areaFits(
  part: ArvPart,
  size: 17 | 15 | 13,
  measure: MeasureText,
  words: ArvWords,
  whole = false
): AreaFit | null {
  const node = part.node!;
  const lh = areaLineHeight[size];
  const font = areaFont(size);
  const room = part.w - 2 * arvorePad - marksWidth(part, words, measure);
  const countWidth = measure(words.notes(node.notes), metaFont) * measureMargin;
  const plusW = plusWidth(part.grow, words, measure);
  const inlineWidth = (measure(node.name, font) + 8) * measureMargin + countWidth + plusW;
  if (part.inline) {
    if (!(inlineWidth <= room && lh + 2 <= part.h)) return null;
    // The children are named on a line below, or all of them after a colon on the name's line
    // (`labelArea`); where neither fits the row keeps the one area form and they are counted.
    return { form: "inline", lines: [node.name], lh };
  }
  // Two lines at most, but the origin and the selection take every line their block holds (S2).
  const most = whole ? Math.max(2, Math.floor((part.h - 18) / lh)) : 2;
  for (let count = 1; count <= most; count += 1) {
    const wrapped = wrapTextBalanced(node.name, room / measureMargin, {
      measure,
      font,
      locale: words.locale,
      maxLines: count
    });
    if (
      !wrapped.cut &&
      wrapped.lines.length === count &&
      count * lh + 16 + 2 <= part.h &&
      countWidth + plusW <= part.w - 2 * arvorePad
    )
      return { form: "below", lines: wrapped.lines, lh };
  }
  if (inlineWidth <= room && lh + 2 <= part.h) return { form: "inline", lines: [node.name], lh };
  return null;
}

/** An area: its serif name at the frame's size, "N notas" below with "+N" at its right (or after the name). */
function labelArea(
  part: ArvPart,
  size: 17 | 15 | 13,
  measure: MeasureText,
  words: ArvWords,
  stats: ArvLayoutStats,
  whole = false
): boolean {
  const fit = areaFits(part, size, measure, words, whole);
  if (!fit) return false;
  const node = part.node!;
  const ink = metaInk(part.step);
  const font = areaFont(size);
  const count = words.notes(node.notes);
  if (fit.form === "below") {
    const top = part.y + Math.max(1, Math.min(6, (part.h - fit.lines.length * fit.lh - 16) / 2));
    part.lines = fit.lines.map((text, index) =>
      line(
        part.x + arvorePad,
        top + index * fit.lh,
        fit.lh,
        [{ text, font, ink: "primary" }],
        measure
      )
    );
    const countTop = top + fit.lines.length * fit.lh;
    const countLine = line(
      part.x + arvorePad,
      countTop,
      16,
      [{ text: count, font: metaFont, ink }],
      measure
    );
    part.lines.push(countLine);
    // An area's ⚠ sits right after its name (round 5, §2), on the name's last line.
    const lastName = part.lines[fit.lines.length - 1]!;
    part.marks = marksAfter(
      part,
      lastName.x + lastName.width + 6,
      lastName.top,
      fit.lh,
      words,
      measure
    );
    if (part.grow > 0 && !words.quietPlus) {
      part.plus = plusLine(part, countTop, plusText(part.grow, words), measure);
      part.printed = part.grow;
    }
    part.labelled = true;
    return true;
  }
  const lh = fit.lh;
  // Every area row has one form, the serif name and "N notas" (round 3, §4); its marks sit right
  // after the name (round 5, §2: "Fermentação ⚠ 27 notas: …"), in room the words keep for them.
  const marksW = marksWidth(part, words, measure);
  const spacer =
    marksW > 0
      ? "\u00a0".repeat(Math.ceil((marksW + 2) / Math.max(1, measure("\u00a0", metaFont))))
      : "";
  const head = (colon: boolean): ArvRun[] => [
    { text: node.name, font, ink: "primary" },
    ...(spacer ? [{ text: `\u00a0${spacer}`, font: metaFont, ink }] : []),
    { text: `${spacer ? "" : "  "}${count}${colon ? ":" : ""}`, font: metaFont, ink }
  ];
  const plusW = plusWidth(part.grow, words, measure);
  let list: ListLayout | null = null;
  let below = false;
  if (part.inline) {
    const linesBelow = Math.floor((part.h - 2 - lh) / 16);
    if (linesBelow >= 1) {
      list = layoutList(
        part.inline,
        { first: part.w - 2 * arvorePad, rest: part.w - 2 * arvorePad, maxLines: linesBelow, ink },
        measure,
        words
      );
      below = list !== null;
    }
    if (!list) {
      const after =
        part.w -
        2 * arvorePad -
        plusW -
        marksWidth(part, words, measure) -
        runsWidth(head(true), measure) * measureMargin -
        8;
      list = layoutList(part.inline, { first: after, rest: 0, maxLines: 1, ink }, measure, words);
      if (list && list.shown < list.total) list = null;
    }
    if (!list) stats.inlineCounted += 1;
  }
  const totalH = lh + (below && list ? list.lines.length * 16 : 0);
  const top = part.y + Math.max(0, Math.min(6, (part.h - totalH) / 2));
  const runs =
    list && !below
      ? [...head(true), { text: " ", font: metaFont, ink }, ...listRuns(list.lines[0]!, ink)]
      : head(false);
  const first = line(part.x + arvorePad, top, lh, runs, measure);
  part.lines = [first];
  const nameEnd = first.x + measure(node.name, font);
  part.marks = marksAfter(part, nameEnd + measure("\u00a0", metaFont) + 2, top, lh, words, measure);
  if (below && list)
    for (const [index, members] of list.lines.entries())
      part.lines.push(
        line(part.x + arvorePad, top + lh + index * 16, 16, listRuns(members, ink), measure)
      );
  part.named = list ? list.shown : 0;
  if (part.grow > 0 && !words.quietPlus) {
    part.plus = plusLine(part, top + (lh - 16) / 2, plusText(part.grow, words), measure);
    part.printed = part.grow;
  }
  part.labelled = true;
  return true;
}

/** "Nice" ruler steps: 1, 2, 2.5 and 5 times a power of ten, so 4-8 labels fit the height. */
export function rulerStep(total: number): { step: number; label: number } {
  const raw = total / 6;
  const power = 10 ** Math.floor(Math.log10(Math.max(1, raw)));
  const label =
    [1, 2, 2.5, 5, 10].map((m) => m * power).find((value) => value >= raw) ?? 10 * power;
  const step = label / 2;
  return { step: Math.max(1, step), label: Math.max(1, label) };
}

function rulerTicks(
  total: number,
  y0: number,
  y1: number,
  words: ArvWords,
  yOf: (value: number) => number = (value) => y0 + (value * (y1 - y0)) / total
): ArvTick[] {
  const { step, label } = rulerStep(total);
  const ticks: ArvTick[] = [];
  for (let value = 0; value < total; value += step) {
    const major = Math.abs(value / label - Math.round(value / label)) < 1e-9;
    ticks.push({
      y: round1(yOf(value)),
      major,
      label: major && total - value > label * 0.35 ? words.number(value) : null
    });
  }
  ticks.push({ y: round1(y1), major: true, label: words.number(total) });
  return ticks;
}

/** The parts of the tree's drawing, every label fitted (see the file's comment). */
export function layoutArvore(input: ArvInput): ArvLayout {
  const { roots, measure } = input;
  const total = roots.reduce((sum, node) => sum + node.notes, 0);
  // Every note shown is new: each block's "+N" would equal its count, so none is drawn (the key
  // says it once; the accessible names and the readout keep the number).
  const quietPlus = total > 0 && roots.every((node) => node.grow >= node.notes);
  const words: ArvWords = quietPlus ? { ...input.words, quietPlus } : input.words;
  const x0 = arvoreGutter;
  const x1 = Math.max(x0 + 120, input.width);
  const y0 = arvoreHeadHeight;
  const y1 = y0 + Math.max(60, input.height);
  const stats: ArvLayoutStats = {
    unlabelled: 0,
    aloneSmall: 0,
    cutNames: 0,
    inlineCounted: 0,
    rowTopics: 0,
    sharedTopics: 0,
    rolls: 0,
    cappedNames: 0,
    cutRollNames: 0,
    sumErrors: []
  };
  const empty: ArvLayout = {
    parts: [],
    byId: new Map(),
    order: [],
    columns: [],
    x0,
    x1,
    y0,
    y1,
    total,
    ticks: [],
    areaSize: 13,
    hereId: null,
    k: 0,
    unnamed: [],
    stats
  };
  if (total <= 0 || roots.length === 0) return empty;
  /** The frame's one linear scale: px per note, for every column and the ruler (round 4, §1). */
  const k = (y1 - y0) / total;
  const yOf = (off: number) => y0 + off * k;
  // Levels: how deep the drawing could go (three columns at most).
  const deepest = (node: ArvNode, level: number): number =>
    node.children.some((child) => child.kind === "topic")
      ? Math.max(...node.children.map((child) => deepest(child, level + 1)))
      : level;
  const levels = Math.min(
    input.maxLevels ?? 3,
    3,
    Math.max(...roots.map((root) => deepest(root, 1)))
  );
  const shares = arvoreColumnSharesFor(levels);
  const columnX = [x0];
  for (const share of shares) columnX.push(columnX.at(-1)! + share * (x1 - x0));
  // Protected: the selection, where the person was, the headline's subject and the cells on the way
  // to them. They are never rolled, and lifted to 16 px (their names' lines for the origin and the
  // selection) from their own siblings' roll; a protected row opens whatever the view's rule says.
  const keptKeys = new Set<string>(input.pathKeys);
  for (const key of [input.selectedKey, input.originKey, ...(input.alsoKeep ?? [])]) {
    if (!key) continue;
    for (const root of roots) {
      const path = arvPath(root, key);
      if (path.length > 0) for (const node of path) keptKeys.add(node.key);
    }
  }
  const keep = (node: ArvNode) => keptKeys.has(node.key);
  /** Never cut (S2): the origin, the selection and the cells on the way to the origin. */
  const named = (node: ArvNode) =>
    node.key === input.originKey || node.key === input.selectedKey || input.pathKeys.has(node.key);
  /**
   * A block's least span in a column: an area keeps its serif name on one line (20 px), direct notes
   * their words clear of the dashed border (18 px), a row 16 px; the origin and the selection as many
   * lines as their whole name takes in the column (S2: never cut), at most the frame.
   */
  const floorIn = (column: number) => {
    const width = columnX[column + 1]! - columnX[column]! - arvoreGap;
    return (node: ArvNode, level: FloorLevel = 0): number => {
      const own = node.key === input.originKey || node.key === input.selectedKey;
      // The headline's subject, off the origin's path, keeps the 24 px its subtopic strip needs
      // (round 6, §2: its detail comes first).
      const headed =
        !own &&
        node.kind === "topic" &&
        (input.alsoKeep?.has(node.key) ?? false) &&
        !input.pathKeys.has(node.key) &&
        node.children.some((child) => child.kind === "topic" && child.notes > 0);
      const base = Math.max(
        node.kind === "direct"
          ? arvoreDirectMin + arvoreGap
          : node.depth === 1
            ? areaRowMin + arvoreGap
            : arvoreRowMin + arvoreGap,
        // The origin, the selection and every cell on the origin's way keep 20 px: whichever of
        // them is drawn deepest carries the "aqui" pill, 3 px clear of its edges (round 7, §2).
        (own || input.pathKeys.has(node.key)) && node.kind !== "direct" ? ownRowMin + arvoreGap : 0,
        headed ? arvoreStripMin + arvoreGap : 0
      );
      // Only the origin and the selection take their name's lines: a lifted row cannot open, and the
      // cells on the way must open toward them.
      if (!own || node.kind === "direct" || level === 2) return base;
      const room = Math.max(
        1,
        width -
          2 * arvorePad -
          plusWidth(node.grow, words, measure) -
          (input.pathKeys.has(node.key) ? pillWidth(words, measure) + 6 : 0) -
          (warned(node) ? 22 : 0)
      );
      const linesOf = (font: VizFont) => {
        for (let count = 1; count <= 6; count += 1) {
          const wrapped = wrapTextBalanced(node.name, room / measureMargin, {
            measure,
            font,
            locale: words.locale,
            maxLines: count
          });
          if (!wrapped.cut && wrapped.lines.length <= count) return wrapped.lines.length;
        }
        return 6;
      };
      // As `labelRow` sets it (the sans-serif name alone), and an area's serif form with its count.
      const sans = linesOf(ui(12, column === 0 || node.depth <= 2 ? 550 : 500)) * 16 + 2;
      const serif = node.depth === 1 ? linesOf(areaFont(13)) * areaLineHeight[13] + 16 + 2 : 0;
      const lines = Math.max(base, Math.max(sans, serif) + arvoreGap);
      // When the list cannot pay more: two lines' worth (36 px), the name wraps in what it has.
      return Math.min(y1 - y0, level === 1 ? Math.min(lines, cappedSpan) : lines);
    };
  };
  const strong = (node: ArvNode) => node.key === input.originKey || node.key === input.selectedKey;
  const rulesIn = (column: number, room: number): PlanRules => ({
    protect: keep,
    strong,
    floor: floorIn(column),
    room
  });

  const parts: ArvPart[] = [];
  /** Parts with no notes that no roll names: the chart lists them under it. */
  const unnamed: ArvNode[] = [];
  const newPart = (
    kind: ArvPartKind,
    column: number,
    top: number,
    h: number,
    right: number,
    node: ArvNode | null,
    members: ArvNode[],
    parentId: string | null
  ): ArvPart => {
    const notes = node ? node.notes : members.reduce((sum, member) => sum + member.notes, 0);
    const grow = node ? node.grow : members.reduce((sum, member) => sum + member.grow, 0);
    return {
      id: node ? node.key : `roll:${members[0]!.key}`,
      kind,
      column,
      x: round1(columnX[column]! + arvoreGap / 2),
      y: round1(top + arvoreGap / 2),
      w: round1(right - columnX[column]! - arvoreGap),
      h: round1(Math.max(0.5, h - arvoreGap)),
      node,
      members,
      parentId,
      notes,
      grow,
      step: cellStepOf(grow, notes),
      leaf: true,
      inline: null,
      folded: 0,
      lines: [],
      marks: [],
      plus: null,
      printed: 0,
      named: 0,
      path: false,
      here: false,
      selected: node !== null && node.key === input.selectedKey,
      cut: false,
      strip: false,
      labelled: false,
      scaled: node !== null && Math.abs(h - node.notes * k) < 0.5
    };
  };

  const place = (
    items: readonly PlanItem[],
    column: number,
    top0: number,
    parentId: string | null
  ) => {
    let top = top0;
    for (const item of items) {
      const span = item.roll ? item.h : item.p.h;
      const at = top;
      top += span;
      if (item.roll) {
        const part = newPart("roll", column, at, span, x1, null, item.run, parentId);
        parts.push(part);
        stats.rolls += 1;
        stats.sharedTopics += item.run.filter((node) => node.kind === "topic").length;
        if (small(part.h)) stats.aloneSmall += 1;
        continue;
      }
      const { node } = item.p;
      if (node.kind === "direct") {
        const part = newPart("direct", column, at, span, x1, node, [], parentId);
        parts.push(part);
        if (small(part.h)) stats.aloneSmall += 1;
        continue;
      }
      const kids = node.children;
      // A row lifted to its floor never opens (its children would leave the list's scale); a row
      // that gave pixels opens into exactly its drawn span.
      const lifted = item.p.lifted;
      const canOpen =
        kids.some((child) => child.kind === "topic") &&
        node.complete &&
        column < shares.length - 1 &&
        !lifted &&
        span - arvoreGap >= arvoreOpenMin &&
        (input.open(node, column) || keep(node));
      let sub: Plan | null = canOpen ? planSiblings(kids, k, rulesIn(column + 1, span)) : null;
      if (sub && !sub.ok) sub = null;
      const inline = sub?.whole ? kids : null;
      if (inline) sub = null;
      const part = newPart(
        "row",
        column,
        at,
        span,
        sub ? columnX[column + 1]! : x1,
        node,
        [],
        parentId
      );
      part.leaf = sub === null;
      part.inline = inline;
      part.folded = sub || inline ? 0 : node.subtopics;
      parts.push(part);
      stats.rowTopics += 1;
      if (inline) {
        stats.sharedTopics += inline.filter((child) => child.kind === "topic").length;
        stats.rolls += 1;
      }
      if (small(part.h)) stats.aloneSmall += 1;
      if (sub) {
        unnamed.push(...sub.unnamed);
        stats.cappedNames += sub.capped.length;
        place(sub.out, column + 1, at, part.id);
      }
    }
  };
  let areaSize: 17 | 15 | 13 = 13;
  let hereId: string | null = null;
  // The first column always draws: its weaker protections go before the origin and the selection's,
  // and it is one roll when nothing else fits.
  const first = planSiblings(roots, k, { ...rulesIn(0, y1 - y0), forced: true });
  if (first.ok) {
    unnamed.push(...first.unnamed);
    stats.cappedNames += first.capped.length;
    place(first.out, 0, y0, null);
  } else place([{ roll: true, run: [...roots], h: y1 - y0 }], 0, y0, null);
  const label = () => {
    // Where the person was: the path's rows get the accent bar, the deepest one the "aqui" pill.
    hereId = null;
    let hereDepth = -1;
    for (const part of parts) {
      if (part.kind !== "row" || !part.node || !input.pathKeys.has(part.node.key)) continue;
      part.path = true;
      if (part.node.depth > hereDepth) {
        hereDepth = part.node.depth;
        hereId = part.id;
      }
    }
    if (hereId !== null) parts.find((part) => part.id === hereId)!.here = true;

    // One serif size for every area in the frame: the largest at which all of them fit.
    const areas = parts.filter((part) => part.kind === "row" && part.node!.depth === 1);
    areaSize =
      ([17, 15, 13] as const).find((size) =>
        areas.every((part) => areaFits(part, size, measure, words, named(part.node!)))
      ) ?? 13;
    for (const part of parts) {
      if (small(part.h)) continue;
      const whole = part.node !== null && named(part.node);
      if (part.kind === "roll") {
        labelRoll(part, measure, words);
        warnAfterRoll(part);
      } else if (part.kind === "direct") labelDirect(part, measure, words);
      else if (part.node!.depth === 1) {
        if (!labelArea(part, areaSize, measure, words, stats, whole))
          labelRow(part, measure, words, input.pathKeys, stats, whole);
      } else labelRow(part, measure, words, input.pathKeys, stats, whole);
      if (part.cut && part.kind === "roll" && part.named >= 2) stats.cutRollNames += 1;
      else if (part.cut) stats.cutNames += 1;
    }
    for (const part of parts) if (!part.labelled) stats.unlabelled += 1;
  };

  // Heights alone decided the blocks; the words come once, on the last placement.
  label();
  // When the classes differ, a bare "+17" on a block at least 34 px tall and 150 px wide says
  // "+17 em 7 dias", where the longer words clear the block's own lines and marks (T233 round 4).
  if (words.plusWeek)
    for (const part of parts) {
      const plus = part.plus;
      if (!plus || part.h < 34 || part.w < 150) continue;
      if (plus.runs.length !== 1 || plus.runs[0]!.text !== plusText(part.grow, words)) continue;
      const long = words.plusWeek(part.grow);
      const left = plus.x - measure(long, plusFont) * measureMargin - 8;
      const band = (top: number, h: number) => top < plus.top + plus.lh && top + h > plus.top;
      const clear =
        part.lines.every(
          (row) =>
            !band(row.top, row.lh) || (row.anchor === "end" ? row.x : row.x + row.width) <= left
        ) && part.marks.every((mark) => !band(mark.y, mark.h) || mark.x + mark.w <= left);
      if (clear) part.plus = plusLine(part, plus.top, long, measure);
    }

  // The sums the drawing promises: a row's parts print its "+N" and hold its notes.
  for (const part of parts) {
    if (part.kind === "row" && !part.leaf) {
      const children = parts.filter((child) => child.parentId === part.id);
      const printed = children.reduce((sum, child) => sum + child.printed, 0);
      const notes = children.reduce((sum, child) => sum + child.notes, 0);
      if (printed !== part.printed)
        stats.sumErrors.push(`${part.id}: parts print +${printed}, the row +${part.printed}`);
      if (notes !== part.notes)
        stats.sumErrors.push(`${part.id}: parts hold ${notes}, the row ${part.notes}`);
    }
    if (part.grow > 0 && !words.quietPlus && part.printed !== part.grow)
      stats.sumErrors.push(`${part.id}: +${part.grow} not printed`);
  }

  const byId = new Map(parts.map((part) => [part.id, part]));
  const order: string[] = [];
  const childrenOf = new Map<string | null, ArvPart[]>();
  for (const part of parts) {
    const list = childrenOf.get(part.parentId);
    if (list) list.push(part);
    else childrenOf.set(part.parentId, [part]);
  }
  const walk = (parentId: string | null) => {
    for (const part of [...(childrenOf.get(parentId) ?? [])].sort((a, b) => a.y - b.y)) {
      if (part.kind === "direct") continue;
      order.push(part.id);
      walk(part.id);
    }
  };
  walk(null);

  const columns: ArvColumn[] = shares.map((share, column) => ({
    x: round1(columnX[column]!),
    w: round1(share * (x1 - x0)),
    depth: (roots[0]?.depth ?? 1) + column,
    used: parts.some((part) => part.column === column)
  }));
  return {
    parts,
    byId,
    order,
    columns,
    x0,
    x1,
    y0,
    y1,
    total,
    ticks: rulerTicks(total, y0, y1, words, yOf),
    areaSize,
    hereId,
    k,
    unnamed: [...unnamed].sort(byNotesThenName),
    stats
  };
}

/** The structural neighbours of a part for the arrow keys (design §4.3: ↑↓ siblings, → child, ← parent). */
export function arvoreMove(layout: ArvLayout, from: string, key: string): string | null {
  const part = layout.byId.get(from);
  if (!part) return null;
  const focusable = (candidate: ArvPart) => candidate.kind !== "direct";
  const siblings = layout.parts
    .filter((candidate) => candidate.parentId === part.parentId && focusable(candidate))
    .sort((a, b) => a.y - b.y);
  const at = siblings.findIndex((candidate) => candidate.id === from);
  switch (key) {
    case "ArrowUp":
      return siblings[at - 1]?.id ?? null;
    case "ArrowDown":
      return siblings[at + 1]?.id ?? null;
    case "Home":
      return siblings[0]?.id ?? null;
    case "End":
      return siblings.at(-1)?.id ?? null;
    case "ArrowLeft":
      return part.parentId;
    case "ArrowRight":
      return (
        layout.parts
          .filter((candidate) => candidate.parentId === from && focusable(candidate))
          .sort((a, b) => a.y - b.y)[0]?.id ?? null
      );
    default:
      return null;
  }
}

export type TipSide = "top" | "bottom" | "right" | "left";
/** A roll's tooltip box at most: `max-w-[17.5rem]` and its offset. */
const tipWidth = 280 + 6;

/**
 * A roll's tooltip side (round 5, D): the first of below, above, right and left whose box stays inside
 * the drawing (no part of it past the chart's edges) and covers no protected cell (the selection, the
 * origin, the way to it); else, of the sides inside the drawing, the one that covers the least of them.
 * `fixed` says the side was chosen inside the drawing, so the tooltip does not flip away from it.
 */
export function tipSideOf(
  layout: ArvLayout,
  roll: ArvPart,
  lines: number
): { side: TipSide; fixed: boolean } {
  const height = lines * 18 + 24 + 6;
  const frameBottom = Math.ceil(layout.y1 + 2);
  const guarded = layout.parts.filter((part) => part.selected || part.path || part.here);
  const boxes: Record<TipSide, { x0: number; x1: number; y0: number; y1: number }> = {
    bottom: {
      x0: roll.x,
      x1: roll.x + tipWidth,
      y0: roll.y + roll.h,
      y1: roll.y + roll.h + height
    },
    top: { x0: roll.x, x1: roll.x + tipWidth, y0: roll.y - height, y1: roll.y },
    right: { x0: roll.x + roll.w, x1: roll.x + roll.w + tipWidth, y0: roll.y, y1: roll.y + height },
    left: { x0: roll.x - tipWidth, x1: roll.x, y0: roll.y, y1: roll.y + height }
  };
  const inside = (box: (typeof boxes)[TipSide]) =>
    box.x0 >= 0 && box.x1 <= layout.x1 + 0.5 && box.y0 >= 0 && box.y1 <= frameBottom + 0.5;
  const covered = (box: (typeof boxes)[TipSide]) =>
    guarded.reduce((sum, part) => {
      const w = Math.min(box.x1, part.x + part.w) - Math.max(box.x0, part.x);
      const h = Math.min(box.y1, part.y + part.h) - Math.max(box.y0, part.y);
      return sum + (w > 0 && h > 0 ? w * h : 0);
    }, 0);
  const order: TipSide[] = ["bottom", "top", "right", "left"];
  const fits = order.filter((side) => inside(boxes[side]));
  const clear = fits.find((side) => covered(boxes[side]) === 0);
  if (clear) return { side: clear, fixed: true };
  if (fits.length > 0) {
    const least = [...fits].sort((a, b) => covered(boxes[a]) - covered(boxes[b]))[0]!;
    return { side: least, fixed: true };
  }
  return { side: "bottom", fixed: false };
}
