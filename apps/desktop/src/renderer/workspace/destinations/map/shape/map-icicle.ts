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
 * **Rolls** (the record's `plan`, made total). Siblings are sorted by notes (then name), direct notes
 * last. A part whose *drawn* height (after the 2 px gaps) is under 16 px cannot be named on its own,
 * so the small tail of the siblings becomes one roll that names its members in size order ("A 12 ·
 * B 9 · e mais 3 · notas diretas 9"). A roll holds at least two items and 16 px: a lone small tail
 * takes the smallest named sibling before it, never a kept one (the "aqui", the selected or a path
 * part); a direct-notes part too short for its words joins it. When every child of a row would fall
 * into one roll, the roll is not drawn: the row becomes a leaf that names its children itself.
 *
 * Why it cannot fail as the record's generator did (round2-notes §3, twice): the record judged
 * "small" on the nominal height (14-16 px cells drew at 12-14 px and went unnamed), and a roll that
 * could not grow past a kept part stayed under 16 px or held one item. Here "small" is the drawn
 * height, a kept part is only kept when it can stand alone (≥16 px), a run that still cannot reach
 * two items and 16 px takes the parent's direct notes, and when even that fails the parent does not
 * open: it folds its children into its own row (" · 4 subtópicos"), which is always named. Only the
 * first column, which has no parent to fold into, may keep a short roll; `stats.aloneSmall` counts it.
 */

/** A part drawn shorter than this joins a roll (design §5.2 round 4: was 14). */
export const arvoreRowMin = 16;
/** Parts are this far apart: each is inset by half of it at its top and bottom. */
export const arvoreGap = 2;
/** Text sits this far inside a part. */
export const arvorePad = 10;
/** Rows from this drawn height set 13/18 type; under it 12/16, centred. */
export const arvoreTallRow = 22;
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
 * `newThisWeek` (the topic and everything under it), so the "+N" and the fill never wait for, or
 * fall back to zero without, the history read (which feeds the sparkline only). A topic with
 * subtopics and notes filed on itself gets a direct part, whose growth is the topic's less its
 * children's. Returns null for an empty or rootless read.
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
    const grow = Math.max(0, node.newThisWeek);
    const childGrow = children.reduce((sum, child) => sum + child.grow, 0);
    if (children.length > 0 && node.directItems > 0) {
      children.push({
        key: depth === baseDepth && options.wholeTree ? "unsorted" : `direct:${node.id}`,
        kind: "direct",
        topicId: node.id,
        name: "",
        notes: node.directItems,
        grow: Math.max(0, grow - childGrow),
        health: "good",
        subtopics: 0,
        children: [],
        depth: depth + 1,
        complete: true,
        ...(depth === baseDepth && options.wholeTree ? { unsorted: true } : {})
      });
      listedNotes += node.directItems;
    }
    return {
      key: topicKey(node.id),
      kind: "topic",
      topicId: node.id,
      name: nameOf(node),
      notes: node.items,
      grow,
      health: node.health,
      subtopics: node.children,
      children,
      depth,
      complete:
        children.length === 0 ||
        (listedNotes === node.items &&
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
  /**
   * Parts drawn as blocks of their own, never rolled, though they open only by the view's rule (the
   * topics of the areas the headline names and where the person was, round 3, §1).
   */
  blocks?: ReadonlySet<string>;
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
const separator = " · ";
const small = (drawn: number) => drawn < arvoreRowMin - 0.05;

interface Placed {
  node: ArvNode;
  off: number;
  h: number;
}
type PlanItem = { roll: false; p: Placed } | { roll: true; run: Placed[]; off: number; h: number };
interface Plan {
  ok: boolean;
  out: PlanItem[];
  /** Every child is in the one roll: the parent names them instead. */
  whole: boolean;
}

/**
 * The rows and the roll of a list of siblings, at `k` px per note (see the file's comment).
 *
 * Round 3 rules: a kept part (the selection, the origin, the way to it) is never small, so it is
 * always its own block; kept parts that fall in the small tail move to its front, so the roll stays
 * one run; only parts that are small themselves are ever rolled (a large sibling is never pulled in,
 * whatever its kind). A roll too short to read stays a roll: the layout widens it to 16 px. Where
 * widening would not fit (`allowShort` false) a deeper list with a short roll folds its parent
 * instead, unless the parent is kept or the list is the first column (`forced`). Parts with no notes
 * take no height: they join the roll by name, or are only counted by their parent.
 */
export function planSiblings(
  nodes: readonly ArvNode[],
  k: number,
  keep: (node: ArvNode) => boolean,
  forced = false,
  allowShort = true
): Plan {
  const drawn = nodes.filter((node) => node.notes > 0);
  const empty = nodes.filter((node) => node.notes <= 0);
  const isSmall = (node: ArvNode) => !keep(node) && small(node.notes * k - arvoreGap);
  const tops = drawn.filter((node) => node.kind === "topic");
  const directs = drawn.filter((node) => node.kind === "direct");
  // The first small topic starts the tail; kept topics inside it move to its front.
  const first = tops.findIndex(isSmall);
  const head = first < 0 ? tops : tops.slice(0, first);
  const tail = first < 0 ? [] : tops.slice(first);
  const ordered = [...head, ...tail.filter((node) => !isSmall(node)), ...tail.filter(isSmall)];
  const smallTops = tail.filter(isSmall);
  const smallDirects = directs.filter(isSmall);
  const placed: Placed[] = [];
  let cum = 0;
  for (const node of [...ordered, ...directs]) {
    placed.push({ node, off: cum, h: node.notes * k });
    cum += node.notes;
  }
  const at = (node: ArvNode) => placed.find((p) => p.node === node)!;
  const one = (p: Placed): PlanItem => ({ roll: false, p });
  const runNodes = [...smallTops, ...smallDirects];
  if (runNodes.length === 0) return { ok: true, out: placed.map(one), whole: false };
  // The roll is the small topics at the end of the topics, then the direct notes when they are
  // small too: one run, since the direct notes stand right after the topics.
  const run = [...smallTops.map(at), ...smallDirects.map(at)];
  // Direct notes alone are a direct part (dashed), never a roll; one small topic alone is its own
  // row (the layout gives it 16 px), never a roll of one.
  if (run.every((p) => p.node.kind === "direct") || (run.length === 1 && empty.length === 0))
    return { ok: true, out: placed.map(one), whole: false };
  const sum = run.reduce((total, p) => total + p.h, 0);
  const short = small(sum - arvoreGap);
  const whole = run.length === placed.length;
  if (short && !whole && !forced && !allowShort) return { ok: false, out: [], whole: false };
  // Parts with no notes are named in the roll (they take no height).
  const runAll: Placed[] = [...run, ...empty.map((node) => ({ node, off: cum, h: 0 }))];
  const rolled: PlanItem = { roll: true, run: runAll, off: run[0]!.off, h: sum };
  const inRun = new Set(run.map((p) => p.node));
  const out: PlanItem[] = [];
  for (const p of placed) {
    if (inRun.has(p.node)) {
      if (p === run[0]) out.push(rolled);
      continue;
    }
    out.push(one(p));
  }
  return { ok: true, out, whole };
}

/** The room before inline direct notes where the drawing puts their dashed mini-swatch. */
export const directSwatchRoom = "\u00a0\u00a0\u00a0\u00a0\u00a0";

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
  grow > 0 ? measure(plusText(grow, words), plusFont) * measureMargin + 12 : 0;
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
    marks.push({ kind: "warn", x: round1(at), y: round1(top + (lh - 14) / 2), w: 14, h: 14 });
    at += 20;
  }
  if (part.here)
    marks.push({
      kind: "aqui",
      x: round1(at),
      // 14 px tall, so a 16 px row's 2 px selection inset never clips it.
      y: round1(top + (lh - 14) / 2),
      w: round1(pillWidth(words, measure)),
      h: 14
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
  const group = part.grow > 0 ? words.plusGroup(part.grow) : "";
  const bare = part.grow > 0 ? plusText(part.grow, words) : "";
  const widthOf = (text: string) => (text ? measure(text, plusFont) * measureMargin + 12 : 0);
  // Tries, best first (S1: a bare "+N" beside a member reads as that member's): "+N no grupo" at
  // on its own line under the members (a taller roll), else at the end of the last line; a bare "+N" only
  // on a one-line roll. Fewer members ("e mais N") come before the "+N" ever moves.
  type Try = { plus: string; where: "last" | "own" };
  const tries: Try[] =
    part.grow === 0
      ? [{ plus: "", where: "last" }]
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
    // One whole member and "e mais N" over two lines beats any cut name (S1, round 3).
    if (lay && lay.shown >= Math.min(1, lay.total)) {
      chosen = { lay, plus: option };
      break;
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
    if (part.grow > 0) {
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
    part.grow > 0 && lineCount > 1 && (plus.where === "own" || lay.lines.length === 1);
  const blockLines = lay.lines.length + (ownLine ? 1 : 0);
  const top = part.y + Math.max(0, Math.min(4, (part.h - blockLines * lh) / 2));
  part.lines = lay.lines.map((members, index) =>
    line(part.x + arvorePad, top + index * lh, lh, listRuns(members, ink), measure)
  );
  part.named = lay.shown;
  part.labelled = true;
  if (part.grow > 0) {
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
  if (part.grow > 0) {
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
export function arvStripRoom(part: ArvPart): number {
  const node = part.node;
  if (part.kind !== "row" || !node || !part.leaf || part.h < arvoreStripMin) return 0;
  return node.children.some((child) => child.kind === "topic" && child.notes > 0) ? 8 : 0;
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
  stats: ArvLayoutStats
): void {
  // The strip is drawn only where the words keep whole above it; a name never yields to it.
  if (arvStripRoom(part) > 0) {
    labelRowIn(part, measure, words, pathKeys, stats, true);
    if (!part.cut) {
      part.strip = true;
      return;
    }
    Object.assign(part, { lines: [], marks: [], plus: null, printed: 0, named: 0, cut: false });
  }
  labelRowIn(part, measure, words, pathKeys, stats, false);
}

function labelRowIn(
  part: ArvPart,
  measure: MeasureText,
  words: ArvWords,
  pathKeys: ReadonlySet<string>,
  stats: ArvLayoutStats,
  withStrip: boolean
): void {
  const node = part.node!;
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
  const sizes: [number, number][] =
    rowH >= arvoreTallRow
      ? [
          [13, 18],
          [12, 16]
        ]
      : [[12, 16]];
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
      const maxNameLines = Math.max(1, Math.min(3, Math.floor((rowH - 2) / lh)));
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
        if (part.inline) {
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
        if (totalH > rowH + 0.5) continue;
        const top =
          part.y +
          (strip > 0
            ? Math.max(0, Math.min(4, (rowH - totalH) / 2))
            : rowH < arvoreTallRow
              ? (rowH - totalH) / 2
              : Math.max(0, Math.min(6, (rowH - totalH) / 2)));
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
        if (part.grow > 0) {
          part.plus = plusLine(part, top + (lh - 16) / 2, plusText(part.grow, words), measure);
          part.printed = part.grow;
        }
        return;
      }
    }
  }
  // The whole name alone before any cut (S2): the count stays in the readout and the table.
  const font = ui(12, weight);
  const aloneLines = Math.max(1, Math.min(3, Math.floor((rowH - 2) / 16)));
  const alone = wrapTextBalanced(node.name, room / measureMargin, {
    measure,
    font,
    locale: words.locale,
    maxLines: aloneLines
  });
  if (!alone.cut && alone.lines.length > 0) {
    const top = part.y + Math.max(0, (rowH - alone.lines.length * 16) / 2);
    part.lines = alone.lines.map((text, index) =>
      line(part.x + arvorePad, top + index * 16, 16, [{ text, font, ink: "primary" }], measure)
    );
    const shown = part.lines.at(-1)!;
    part.marks = marksAfter(part, shown.x + shown.width + 6, shown.top, 16, words, measure);
    part.labelled = true;
    if (part.inline) stats.inlineCounted += 1;
    if (part.grow > 0) {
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
  const top = part.y + Math.max(0, (rowH - 16) / 2);
  // Never a bare "…": at least the first word stands before it.
  const head = cut.lines[0] ?? "";
  const named = head === "" || head === "…" ? `${node.name.split(" ")[0] ?? node.name}…` : head;
  const runs: ArvRun[] = [{ text: named, font, ink: "primary" }, ...tail];
  const shown = line(part.x + arvorePad, top, 16, runs, measure);
  part.lines = [shown];
  part.marks = marksAfter(part, shown.x + shown.width + 6, top, 16, words, measure);
  part.labelled = true;
  part.cut = cut.cut;
  if (part.inline) stats.inlineCounted += 1;
  if (part.grow > 0) {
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
  words: ArvWords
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
  for (const count of [1, 2]) {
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
  stats: ArvLayoutStats
): boolean {
  const fit = areaFits(part, size, measure, words);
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
    // An area's ⚠ sits right after its "N notas" (round 3, §4).
    part.marks = marksAfter(part, countLine.x + countLine.width + 6, countTop, 16, words, measure);
    if (part.grow > 0) {
      part.plus = plusLine(part, countTop, plusText(part.grow, words), measure);
      part.printed = part.grow;
    }
    part.labelled = true;
    return true;
  }
  const lh = fit.lh;
  // Every area row has one form, the serif name and "N notas" (round 3, §4); its marks follow the
  // count, with room kept before a list on the same line.
  const marksW = marksWidth(part, words, measure);
  const spacer =
    marksW > 0 ? "\u00a0".repeat(Math.ceil(marksW / Math.max(1, measure("\u00a0", metaFont)))) : "";
  const head = (colon: boolean): ArvRun[] => [
    { text: node.name, font, ink: "primary" },
    { text: `  ${count}${colon ? ":" : ""}`, font: metaFont, ink },
    ...(colon && spacer ? [{ text: spacer, font: metaFont, ink }] : [])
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
  const countEnd = first.x + runsWidth(head(false), measure);
  part.marks = marksAfter(part, countEnd + 6, top, lh, words, measure);
  if (below && list)
    for (const [index, members] of list.lines.entries())
      part.lines.push(
        line(part.x + arvorePad, top + lh + index * 16, 16, listRuns(members, ink), measure)
      );
  part.named = list ? list.shown : 0;
  if (part.grow > 0) {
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

/** A span of notes (from the top) and the height it needs. */
interface NeedSpan {
  a: number;
  b: number;
  need: number;
}

/**
 * Nested or disjoint spans as disjoint segments, in order: an inner span keeps its need, and its
 * outer span's need beyond its children's goes to the rest of its notes, evenly.
 */
export function flattenSpans(spans: readonly NeedSpan[]): NeedSpan[] {
  type Tree = { span: NeedSpan; kids: Tree[] };
  const sorted = [...spans].sort((x, y) => x.a - y.a || y.b - y.a - (x.b - x.a));
  const roots: Tree[] = [];
  const stack: Tree[] = [];
  const inside = (inner: NeedSpan, outer: NeedSpan) =>
    inner.a >= outer.a - 1e-9 && inner.b <= outer.b + 1e-9;
  for (const each of sorted) {
    while (stack.length > 0 && !inside(each, stack.at(-1)!.span)) stack.pop();
    const siblings = stack.length > 0 ? stack.at(-1)!.kids : roots;
    // A partial overlap with the sibling before (not met in a tree's parts): start after it.
    const before = siblings.at(-1)?.span;
    const a = before && before.b > each.a ? before.b : each.a;
    if (each.b - a <= 1e-9) continue;
    const tree: Tree = { span: { a, b: each.b, need: each.need }, kids: [] };
    siblings.push(tree);
    stack.push(tree);
  }
  const resolve = (tree: Tree): NeedSpan[] => {
    const { span, kids } = tree;
    if (kids.length === 0) return [{ ...span }];
    const inner = kids.map(resolve);
    const innerNeed = inner.flat().reduce((sum, each) => sum + each.need, 0);
    const innerLength = kids.reduce((sum, kid) => sum + (kid.span.b - kid.span.a), 0);
    const restLength = span.b - span.a - innerLength;
    const remainder = Math.max(0, span.need - innerNeed);
    if (restLength <= 1e-9) {
      // Children fill the span: they share any need beyond theirs.
      const scale = innerNeed > 0 && span.need > innerNeed ? span.need / innerNeed : 1;
      return inner.flat().map((each) => ({ ...each, need: each.need * scale }));
    }
    const out: NeedSpan[] = [];
    let at = span.a;
    const gap = (to: number) => {
      if (to - at > 1e-9) out.push({ a: at, b: to, need: (remainder * (to - at)) / restLength });
    };
    for (const [index, kid] of kids.entries()) {
      gap(kid.span.a);
      out.push(...inner[index]!);
      at = kid.span.b;
    }
    gap(span.b);
    return out;
  };
  return roots.flatMap(resolve);
}

/** The parts of the tree's drawing, every label fitted (see the file's comment). */
export function layoutArvore(input: ArvInput): ArvLayout {
  const { roots, measure, words } = input;
  const total = roots.reduce((sum, node) => sum + node.notes, 0);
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
    stats
  };
  if (total <= 0 || roots.length === 0) return empty;
  let k = (y1 - y0) / total;
  /** Notes to y: one scale, but for a first-column roll too short to read (below). */
  let yOf = (off: number) => y0 + off * k;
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
  // Kept: the selection and the way to it, where the person was and the way there. They are always
  // their own blocks, and a kept row opens whatever the view's own rule says (round 3).
  const keptKeys = new Set<string>(input.pathKeys);
  for (const key of [input.selectedKey, input.originKey, ...(input.alsoKeep ?? [])]) {
    if (!key) continue;
    for (const root of roots) {
      const path = arvPath(root, key);
      if (path.length > 0) for (const node of path) keptKeys.add(node.key);
    }
  }
  /** How many columns keep their kept rows open: all, until the needs pass the frame (then one). */
  let keptLevels = Number.POSITIVE_INFINITY;
  const rootDepth = roots[0]?.depth ?? 1;
  const keep = (node: ArvNode) => keptKeys.has(node.key) && node.depth - rootDepth < keptLevels;
  const blocks = input.blocks ?? new Set<string>();
  /** Never rolled: kept, or a block of its own (until the needs pass the frame). */
  const block = (node: ArvNode) =>
    keep(node) || (blocks.has(node.key) && node.depth - rootDepth < keptLevels);

  const parts: ArvPart[] = [];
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
      labelled: false
    };
  };

  /**
   * Spans (in notes from the top) drawn too short for their words, with the height each needs, and
   * the spans widened so far.
   */
  type Span = { a: number; b: number; need: number };
  const thin: Span[] = [];
  const widened: Span[] = [];
  /** Whether a deeper list may keep a roll too short to read (the layout then widens it). */
  let allowShort = true;
  /** Each part's notes span, for the widening. */
  const partSpans = new Map<string, { a: number; b: number }>();
  const place = (
    items: readonly PlanItem[],
    column: number,
    base: number,
    parentId: string | null
  ) => {
    for (const item of items) {
      const start = base + (item.roll ? item.off : item.p.off);
      const notes = item.roll
        ? item.run.reduce((sum, p) => sum + p.node.notes, 0)
        : item.p.node.notes;
      const top = yOf(start);
      const span = yOf(start + notes) - top;
      if (item.roll) {
        const part = newPart(
          "roll",
          column,
          top,
          span,
          x1,
          null,
          item.run.map((p) => p.node),
          parentId
        );
        parts.push(part);
        partSpans.set(part.id, { a: start, b: start + notes });
        stats.rolls += 1;
        stats.sharedTopics += item.run.filter((p) => p.node.kind === "topic").length;
        if (small(part.h)) {
          stats.aloneSmall += 1;
          thin.push({ a: start, b: start + notes, need });
        }
        continue;
      }
      const { node } = item.p;
      const h = span;
      if (node.kind === "direct") {
        const part = newPart("direct", column, top, h, x1, node, [], parentId);
        parts.push(part);
        partSpans.set(part.id, { a: start, b: start + notes });
        if (small(part.h)) {
          stats.aloneSmall += 1;
          thin.push({ a: start, b: start + notes, need });
        }
        continue;
      }
      const kids = node.children;
      const canOpen =
        kids.some((child) => child.kind === "topic") &&
        node.complete &&
        column < shares.length - 1 &&
        h >= arvoreOpenMin &&
        (input.open(node, column) || keep(node));
      let sub: Plan | null = canOpen
        ? planSiblings(kids, k, block, false, allowShort || keep(node))
        : null;
      if (sub && !sub.ok) sub = null;
      const inline = sub?.whole ? kids : null;
      if (inline) sub = null;
      const part = newPart(
        "row",
        column,
        top,
        h,
        sub ? columnX[column + 1]! : x1,
        node,
        [],
        parentId
      );
      part.leaf = sub === null;
      part.inline = inline;
      part.folded = sub || inline ? 0 : node.subtopics;
      parts.push(part);
      partSpans.set(part.id, { a: start, b: start + notes });
      stats.rowTopics += 1;
      if (inline) {
        stats.sharedTopics += inline.filter((child) => child.kind === "topic").length;
        stats.rolls += 1;
      }
      if (small(part.h)) {
        stats.aloneSmall += 1;
        // A row is never small: a kept row (the selection, the origin, the way there) or a lone small
        // sibling gets 16 px.
        thin.push({ a: start, b: start + notes, need });
      } else if (node.depth === 1 && part.h < areaRowMin) {
        // An area row holds its serif name at the smallest size, so every area keeps one form.
        thin.push({ a: start, b: start + notes, need: areaRowMin + arvoreGap });
      }
      if (sub) place(sub.out, column + 1, base + item.p.off, part.id);
    }
  };
  // B3: no column folds a large sibling (or, in the first column, any area) into a roll to make a
  // tiny tail readable. A part too short for its words (a roll, a direct part, a kept row, or a
  // name that would be cut) gets the height it needs, taken evenly from every other note: the
  // mapping from notes to y is one scale with those spans widened, monotonic, so every column below
  // stays inside its row; the ruler follows it. The last step is always a placement, so the ticks
  // and the parts share one mapping; if the needs pass the frame, short rolls fold their parent.
  const need = arvoreRowMin + arvoreGap;
  const twoLines = 2 * 16 + 2 + arvoreGap;
  let areaSize: 17 | 15 | 13 = 13;
  let hereId: string | null = null;
  const placeAll = () => {
    parts.length = 0;
    thin.length = 0;
    partSpans.clear();
    Object.assign(stats, {
      unlabelled: 0,
      aloneSmall: 0,
      cutNames: 0,
      inlineCounted: 0,
      rowTopics: 0,
      sharedTopics: 0,
      rolls: 0,
      sumErrors: []
    });
    place(planSiblings(roots, k, block, true, allowShort).out, 0, 0, null);
  };
  const spanOf = (part: ArvPart) => partSpans.get(part.id) ?? null;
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
        areas.every((part) => areaFits(part, size, measure, words))
      ) ?? 13;
    for (const part of parts) {
      if (small(part.h)) continue;
      if (part.kind === "roll") {
        labelRoll(part, measure, words);
        warnAfterRoll(part);
      } else if (part.kind === "direct") labelDirect(part, measure, words);
      else if (part.node!.depth === 1) {
        if (!labelArea(part, areaSize, measure, words, stats))
          labelRow(part, measure, words, input.pathKeys, stats);
      } else labelRow(part, measure, words, input.pathKeys, stats);
      if (part.cut) stats.cutNames += 1;
    }
    for (const part of parts) if (!part.labelled) stats.unlabelled += 1;
  };
  for (let pass = 0; ; pass += 1) {
    placeAll();
    // The origin and the selection are never cut (S2): a kept leaf row gets two lines' height.
    // Heights alone decide it (never the words), so every language draws the same blocks.
    for (const part of parts)
      if (
        part.kind === "row" &&
        part.node &&
        (part.node.key === input.originKey || part.node.key === input.selectedKey) &&
        part.leaf &&
        part.h + arvoreGap < twoLines
      ) {
        const span = spanOf(part);
        if (span) thin.push({ ...span, need: twoLines });
      }
    // A kept row too short to open toward the origin or the selection gets the height to open.
    for (const part of parts)
      if (
        part.kind === "row" &&
        part.node &&
        part.leaf &&
        part.column < shares.length - 1 &&
        part.h < twoLines - arvoreGap &&
        part.node.children.some((child) => child.kind === "topic" && keep(child))
      ) {
        const span = spanOf(part);
        if (span) thin.push({ ...span, need: twoLines });
      }
    const fresh = thin.filter(
      (span) =>
        !widened.some(
          (each) =>
            Math.abs(each.a - span.a) < 1e-6 &&
            Math.abs(each.b - span.b) < 1e-6 &&
            each.need >= span.need
        )
    );
    // Stuck: nothing more to widen, yet a part is still too short to name.
    const stuck = fresh.length === 0 && parts.some((part) => small(part.h));
    if (fresh.length === 0 && !stuck) break;
    for (const span of fresh) {
      const same = widened.find(
        (each) => Math.abs(each.a - span.a) < 1e-6 && Math.abs(each.b - span.b) < 1e-6
      );
      if (same) same.need = Math.max(same.need, span.need);
      else widened.push({ ...span });
    }
    widened.sort((one, two) => one.a - two.a);
    // Nested spans (a kept row and the origin inside it) resolve to disjoint segments first.
    const flat = flattenSpans(widened);
    const narrow = flat.reduce((sum, span) => sum + (span.b - span.a), 0);
    const needs = flat.reduce((sum, span) => sum + span.need, 0);
    const room = y1 - y0 - needs;
    if (stuck || room < (y1 - y0) * 0.15 || pass >= 12) {
      // The needs pass the frame: fold the short rolls' parents instead, at one scale; then the kept
      // rows below the first column fold too (their names go to the readout), never a part unnamed.
      if (!allowShort) {
        if (keptLevels === 1) break;
        keptLevels = 1;
      }
      allowShort = false;
      widened.length = 0;
      k = (y1 - y0) / total;
      yOf = (off: number) => y0 + off * k;
      continue;
    }
    const k2 = room / Math.max(1e-9, total - narrow);
    k = k2;
    const spans = flat;
    yOf = (off: number) => {
      let y = y0;
      let at = 0;
      for (const span of spans) {
        if (off <= span.a) return y + (off - at) * k2;
        y += (span.a - at) * k2;
        if (off <= span.b)
          return y + ((off - span.a) / Math.max(1e-9, span.b - span.a)) * span.need;
        y += span.need;
        at = span.b;
      }
      return y + (off - at) * k2;
    };
  }

  // Heights alone decided the blocks; the words come once, on the last placement.
  label();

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
    if (part.grow > 0 && part.printed !== part.grow)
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
