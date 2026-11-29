import type { Translator } from "@app/i18n";

import {
  countPhrase,
  formatCount,
  measureMargin,
  round1,
  wrapText,
  wrapTextBalanced,
  type MeasureText,
  type RelationKind,
  type VizFont
} from "../../../../components/viz";
import { kindWord } from "../../../../components/viz/scales";
import {
  mixBreakdown,
  plainPhrase,
  ramoPhrase,
  restText,
  suggestionWords,
  type PhraseRun,
  type RamoModel,
  type RamoRow,
  type RamoTargetKind
} from "./ramo-model";

/**
 * Ramo's geometry (F6 T216; design §5.3 round 3 and the accepted 40-topic frame's items 2-8 and
 * repairs). A pure function of the model, the figure's width, the committed text metrics and the
 * translator: positions never come from the DOM, so two renders are one picture and the tests lay
 * out exactly what is drawn (D17 as amended by T200).
 *
 * The rules, each stated once here and pinned by `ramo-layout.test.ts` over generated branches:
 *
 * - **Width mode.** Wide (one column per topic level on a 152 px pitch, names wrapping at 110 px,
 *   the first column up to 30 px wider when the notes keep their 288 px) when the figure holds the
 *   levels the branch has; else compact: one outline column, 16 px a level, beside a notes column.
 * - **Rows top-align on their first child** (accepted frame, item 2): a parent's elbow anchor is
 *   its first child's; collapsed rows are 20 px, one-line notes 16, a line 16 more; 4 px between
 *   topic rows, 8 before a note, a "+k" row or an open sibling, 12 after an open subtree.
 * - **Text is fitted, never overlapped.** A name wraps in its column (three lines, then "…" with the
 *   whole name on hover); a note wraps to two lines (three when suggested), the selected one to as
 *   many as it needs, never cut; a word wider than its column breaks anywhere (URLs, DOIs).
 * - **The phrase sits on the row's last line**, right-aligned to the phrase edge, its glyph 4 px
 *   before it; when the line leaves it less than 22 px it takes a line of its own under the row
 *   (no leader then). On a note "sugerida" stands on the line above the phrase (the record); on a
 *   topic or "+k" row it follows the phrase (" · sugerida").
 * - **Only an anchored branch names its ends.** The selected note's row (or, its way closed, the
 *   deepest drawn topic of its way, tagged "esta nota") holds the ports; without it no row
 *   carries a phrase (no named row without a line).
 * - **Trunks nest** (`layoutArcs`): one line per end, or per side and kind past `arcsMax` ends,
 *   ticking into every member; ports 4 px apart, the nearest target on the outermost port; lanes
 *   `ramoLanes.gap` apart, nearer inside farther. The gutter widens to hold the lanes and, with
 *   merged trunks, the count column (`gutterOf`); it never squeezes them.
 */

export const ramoGeometry = {
  /** The figure's left inset: the root's spine runs 10 px left of the first column. */
  inset: 12,
  /** The topic columns' pitch and the name room inside it (the chevron 22, the spine gap 20). */
  pitch: 152,
  nameGap: 42,
  /** The first column grows up to this much when there is room ("about 140 px" names). */
  firstExtra: 30,
  /** The notes' text column keeps at least this much in the wide mode. */
  notesTextMin: 288,
  /** The note's text starts this far right of the notes column (the dot before it). */
  noteText: 18,
  /** The arc gutter: this far left of the figure's right edge. */
  arcRight: 58,
  /** The phrases' right edge: this far left of the gutter (the ties run between). */
  phraseGap: 24,
  /** Compact: the outline indent per level and its column's share of the figure. */
  indent: 16,
  outlineMin: 164,
  outlineMax: 240,
  outlineShare: 0.38,
  /** Content padding above the first row. */
  top: 8,
  /** Ports along the selected row. */
  portGap: 4,
  /** More targets than this merge per kind and side. */
  arcsMax: 8,
  /** The least room a phrase keeps from the row's text (its glyph sits in it). */
  phraseClear: 22,
  /** A dotted leader is drawn when the gap it spans is at least this. */
  leaderMin: 24,
  /** The hit area's least height. */
  hit: 24
} as const;

const g = ramoGeometry;

export const ramoFonts = {
  name1: { family: "ui", size: 13, weight: 550 },
  name: { family: "ui", size: 13, weight: 500 },
  meta: { family: "ui", size: 12, weight: 400 },
  note: { family: "ui", size: 13, weight: 400 },
  noteSelected: { family: "ui", size: 13, weight: 550 },
  phrase: { family: "ui", size: 12, weight: 550 },
  head: { family: "ui", size: 12, weight: 550 }
} as const satisfies Readonly<Record<string, VizFont>>;

export type RamoTone = "primary" | "secondary" | "tertiary" | "accent" | "kind";

export interface RamoTextRun {
  text: string;
  font: VizFont;
  tone: RamoTone;
}

export interface RamoLine {
  x: number;
  top: number;
  lh: number;
  anchor: "start" | "end";
  runs: RamoTextRun[];
  /** The measured width (no margin). */
  width: number;
}

export interface RamoPhrase {
  kind: RamoTargetKind;
  line: RamoLine;
  /** The kind glyph's box (12 px), 4 px before the phrase; none for a mixed row. */
  glyph: { x: number; y: number } | null;
  /** "sugerida", on the line above the phrase. */
  suggested: RamoLine | null;
  /**
   * The phrase's first lines when the row's column cannot hold it on one (a narrow figure): above
   * `line`, right-aligned with it; the glyph stands before the first.
   */
  lead: RamoLine[];
  /**
   * A mixed row's kinds before its "4 conexões" (round 3 item 2): each kind's glyph (12 px box at
   * `gx`) and its count (from `tx`), most frequent first, a "·" centred at each `dots` x; on the
   * phrase's line, or on a line of its own above it when the line cannot hold them.
   */
  mix: {
    items: { kind: RelationKind; gx: number; tx: number; text: string }[];
    dots: number[];
    top: number;
  } | null;
  /** The dotted leader from the row's text to the phrase. */
  leader: { x1: number; x2: number; y: number } | null;
  /** The y the arc ends at (the phrase line's middle). */
  y: number;
  /** The count a merged arc carries ("×3"), set by the arcs. */
  dashed: boolean;
}

export interface RamoLayoutRow {
  key: string;
  row: RamoRow;
  /** The row's mark column. */
  x: number;
  y: number;
  h: number;
  /** The elbow's y (absolute). */
  anchor: number;
  lines: RamoLine[];
  /** A topic's chevron box (16 px) at x, centred on `cy`. */
  chevron: { x: number; cy: number; open: boolean } | null;
  /** The dashed direct-notes box. */
  box: { x: number; cy: number } | null;
  dot: { cx: number; cy: number; r: number } | null;
  /** The selected note's band. */
  band: { x: number; y: number; w: number; h: number } | null;
  /** The selected note's tag ("esta nota"). */
  tag: RamoLine | null;
  phrase: RamoPhrase | null;
  /** Where the elbow to its children starts (a parent's name end + 4). */
  port: number;
  /** A name or title was cut ("…"): the whole one shows on hover and in the accessible name. */
  cut: boolean;
  /** The hit area and the focus ring's box. */
  hit: { x: number; y: number; w: number; h: number };
  /** The bottom of the row and everything below it. */
  bottom: number;
  /**
   * An open parent's plate when it sticks (round 3 item 4): opaque from `x0` to `x1` (its own
   * column only, never the notes' text), `h` high from the row's top − 2; its label in `lines`
   * (at 960 one line, the name cut to the outline column).
   */
  plate: {
    x0: number;
    x1: number;
    h: number;
    cy: number;
    lines: RamoLine[];
    /** The one-line form (24 px), for a subtree whose rest in view is shorter than `h`. */
    short: { h: number; cy: number; lines: RamoLine[] };
  } | null;
}

export interface RamoSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  path: boolean;
}

export interface RamoArc {
  key: string;
  kind: RamoTargetKind;
  dashed: boolean;
  port: number;
  /** The farthest row the trunk ends (its own end). */
  to: number;
  /** The lane: this far right of the arc start (`arcX`). */
  bulge: number;
  /** The rows the trunk stands for, nearest first (merged: more than one). */
  rows: string[];
  /** The other members' arc ends: a tick from each end dot to the lane. */
  ticks: number[];
  /** Per tick: that member is a suggestion (its tick and its end dot are dashed). */
  ticksDashed: boolean[];
  /** The whole trunk, and the same split: the port's run and the lane, then the last end's run. */
  d: string;
  dLane: string;
  dEnd: string;
  /** The last member is a suggestion inside a trunk that is not (its end's run is dashed). */
  endDashed: boolean;
  /**
   * "⊕ ×12" on a merged trunk: the kind glyph at `x`, the connections it holds after it; a box
   * `w` wide from `x - 2`, 16 high centred on `y`, in the count column (the count rule). Only a
   * merged trunk (two rows or more) counts, always with its glyph; a lane of one row carries none,
   * its row's phrase says the number (round 4b ruling).
   */
  count: { text: string; x: number; y: number; w: number; connections: number } | null;
}

export interface RamoHead {
  text: string;
  x: number;
  anchor: "start" | "end";
  /** The next action in the place of an empty column ("Conexões: escolha uma nota"), in the accent. */
  hint?: boolean;
}

export interface RamoLayout {
  mode: "wide" | "compact";
  width: number;
  height: number;
  heads: RamoHead[];
  /** The mark columns of the topic levels (wide) or of level 1 (compact). */
  columns: number[];
  notesX: number;
  wordRight: number;
  arcX: number;
  rows: RamoLayoutRow[];
  byKey: Map<string, RamoLayoutRow>;
  /** The rows a keyboard reaches, in reading order (a direct box is not one). */
  order: string[];
  segments: RamoSegment[];
  arcs: RamoArc[];
  /** The accent bar over the ports and the selected row's tie. */
  ports: { y1: number; y2: number; y: number } | null;
}

export interface RamoLayoutInput {
  model: RamoModel;
  width: number;
  t: Translator;
  measure: MeasureText;
  /** The column heads by absolute depth ("Tópicos", "Subtópicos", "3º nível"). */
  head: (depth: number) => string;
}

/** Whether the wide mode holds `levels` topic columns in `width` (the width-mode rule). */
export function wideFits(width: number, levels: number, gutter: number = g.arcRight): boolean {
  return wideExtra(width, levels, gutter) >= 0;
}

function wideExtra(width: number, levels: number, gutter: number): number {
  return width - gutter - g.phraseGap - g.noteText - g.notesTextMin - g.inset - levels * g.pitch;
}

/**
 * A text whose words fit `width`: a wider word (a URL, a DOI) is broken anywhere, each piece
 * leaving room for the "…" a cut line ends with.
 */
function breakLong(text: string, width: number, measure: MeasureText, font: VizFont): string {
  const room = Math.max(24, width - measure("…", font) * measureMargin - 2);
  return text
    .split(" ")
    .map((word) => {
      if (measure(word, font) * measureMargin <= room) return word;
      const parts: string[] = [];
      let current = "";
      for (const char of word) {
        if (current && measure(current + char, font) * measureMargin > room) {
          parts.push(current);
          current = char;
        } else current += char;
      }
      parts.push(current);
      return parts.join(" ");
    })
    .join(" ");
}

/**
 * A phrase's runs wrapped to a column `width` wide (each run keeps its font and tone): the lines
 * in order, a word wider than the column alone on its line. One line when it fits.
 */
function wrapRuns(
  runs: readonly RamoTextRun[],
  width: number,
  measure: MeasureText
): RamoTextRun[][] {
  const words: RamoTextRun[] = [];
  for (const run of runs)
    for (const piece of run.text.split(/(?<= )/u))
      if (piece !== "") words.push({ ...run, text: piece });
  const wide = (list: readonly RamoTextRun[]) =>
    list.reduce((sum, word) => sum + measure(word.text.trimEnd(), word.font), 0) * measureMargin;
  const lines: RamoTextRun[][] = [];
  let current: RamoTextRun[] = [];
  for (const word of words) {
    if (current.length > 0 && wide([...current, word]) > width) {
      lines.push(current);
      current = [];
    }
    current.push(word);
  }
  if (current.length > 0) lines.push(current);
  return lines.map((line) => {
    const out: RamoTextRun[] = [];
    for (const word of line) {
      const last = out.at(-1);
      if (last && last.tone === word.tone && last.font === word.font) last.text += word.text;
      else out.push({ ...word });
    }
    out.at(-1)!.text = out.at(-1)!.text.trimEnd();
    return out;
  });
}

interface Columns {
  mode: "wide" | "compact";
  /** Mark x per level (index 1..levels; compact: the outline's level x). */
  col: (level: number) => number;
  /** The width a name of an open topic wraps at, by level. */
  nameWidth: (level: number) => number;
  notesX: number;
  wordRight: number;
  arcX: number;
}

function columnsOf(width: number, levels: number, gutter: number, phrases = true): Columns {
  const arcX = width - gutter;
  // With no phrase drawn (no note picked) the notes reach the thumb's clear edge (T233 round 3c).
  const wordRight = arcX - (phrases ? g.phraseGap : 0);
  if (wideFits(width, levels, gutter)) {
    const extra = Math.min(g.firstExtra, wideExtra(width, levels, gutter));
    const col = (level: number) => g.inset + (level > 1 ? extra : 0) + (level - 1) * g.pitch;
    return {
      mode: "wide",
      col,
      nameWidth: (level) => (level === 1 ? g.pitch + extra : g.pitch) - g.nameGap,
      notesX: col(levels + 1),
      wordRight,
      arcX
    };
  }
  const outline = Math.round(
    Math.min(g.outlineMax, Math.max(g.outlineMin, width * g.outlineShare))
  );
  const notesX = g.inset + outline;
  const col = (level: number) => g.inset + (level - 1) * g.indent;
  return {
    mode: "compact",
    col,
    nameWidth: (level) => notesX - g.noteText - (col(level) + 22),
    notesX,
    wordRight,
    arcX
  };
}

const measured = (measure: MeasureText, text: string, font: VizFont) => measure(text, font);
/** A width with the LabelBoard's safety margin, for every room decision. */
const boxed = (measure: MeasureText, text: string, font: VizFont) =>
  measure(text, font) * measureMargin;

/** The runs of a phrase in the phrase font. */
function phraseTextRuns(runs: readonly PhraseRun[], mixed: boolean): RamoTextRun[] {
  return runs.map((run) => ({
    text: run.text,
    font: ramoFonts.phrase,
    tone: run.tone === "note" || mixed ? "secondary" : "kind"
  }));
}

interface Measured {
  h: number;
  anchor: number;
  lines: RamoLine[];
  chevron: RamoLayoutRow["chevron"];
  box: RamoLayoutRow["box"];
  dot: RamoLayoutRow["dot"];
  band: RamoLayoutRow["band"];
  tag: RamoLine | null;
  phrase: RamoPhrase | null;
  port: number;
  cut: boolean;
  /** Text right ends per line, for the phrase's room (relative tops). */
}

export function layoutRamo(input: RamoLayoutInput): RamoLayout {
  const { model, width, t, measure } = input;
  const locale = t.locale;
  // The anchor: the selected note's row, or the deepest drawn topic of its way. Without it no row
  // is named (the phrases need a line from the anchor).
  const anchorIndex = model.selectedKey
    ? model.flat.findIndex((row) => row.key === model.selectedKey)
    : -1;
  const anchored = anchorIndex >= 0;
  const plan = anchored
    ? arcPlan(
        model.targets.map((row) => {
          const index = model.flat.indexOf(row);
          return {
            key: row.key,
            kind: row.target!.kind,
            dashed: row.target!.suggested,
            y: index,
            weight: row.target!.members.length,
            side: index < anchorIndex ? ("above" as const) : ("below" as const)
          };
        }),
        anchorIndex
      )
    : { lanes: 0, merged: false, widest: 0 };
  // Before a note is picked no connection is drawn: the lanes' gutter goes back to the notes
  // (T233 round 3b item 4), leaving the scroll thumb its clear edge. The columns stand where they
  // stood before the pick (F7 finding 7: a pick moves no row): only the words' right edge steps in
  // for the lanes and the phrases.
  const restCols = columnsOf(width, model.levels, ramoThumbClear, false);
  const pickedCols = model.selected ? columnsOf(width, model.levels, gutterOf(plan)) : null;
  const drawnCols: Columns = pickedCols
    ? { ...restCols, wordRight: pickedCols.wordRight, arcX: pickedCols.arcX }
    : restCols;
  // A leaf drawn as the branch has no topic column: its notes hang close to the crumb's spine and
  // the titles take the room an empty column held (T233 round 4 item 3).
  const leafBranch = !model.flat.some((row) => row.kind === "topic");
  const cols: Columns = leafBranch
    ? { ...drawnCols, notesX: Math.min(drawnCols.notesX, drawnCols.col(1) + 28) }
    : drawnCols;
  const compact = cols.mode === "compact";
  const tag = t("map.ramo.thisNote");
  const suggestedWord = t("map.ramo.suggested");
  const sugW = boxed(measure, suggestedWord, ramoFonts.meta);
  const tagW = boxed(measure, tag, ramoFonts.phrase);
  /**
   * The tag column (T233 round 4 item 3): with a note picked, a note row's tag stands in its own
   * right-aligned column of one fixed width, the kind's glyph and noun ("⊡ exemplo"), "sugerida"
   * under it, "esta nota" on the picked row; every note title wraps in the clean column left of it
   * (two lines, then an ellipsis at a word). 0: no column (nothing picked, or no note row tied).
   */
  const nounOf = (kind: RelationKind) => kindWord(t, kind, 1);
  const tagCol = (() => {
    if (!anchored) return 0;
    const kinds = new Set<RelationKind>();
    for (const row of model.targets)
      if (row.kind === "note" && row.target && row.target.kind !== "mixed")
        kinds.add(row.target.kind);
    if (kinds.size === 0) return 0;
    const widest = Math.max(
      tagW,
      sugW,
      ...[...kinds].map((kind) => 16 + boxed(measure, nounOf(kind), ramoFonts.phrase))
    );
    return Math.ceil(widest) + 14;
  })();

  const markX = (row: RamoRow) =>
    row.kind === "note" || row.kind === "more" ? cols.notesX : cols.col(row.level);
  const textX = (row: RamoRow) =>
    row.kind === "note" || row.kind === "more"
      ? cols.notesX + g.noteText
      : cols.col(row.level) + 22;
  const nameFont = (row: RamoRow) => (row.level === 1 ? ramoFonts.name1 : ramoFonts.name);
  const hasTopicKids = (row: RamoRow) => row.children.some((kid) => kid.kind === "topic");
  /** A compact open parent of topics is one row; its children start below it. */
  const inlineOpen = (row: RamoRow) => compact && row.open && hasTopicKids(row);
  const widthOf = (runs: readonly RamoTextRun[]) =>
    runs.reduce((sum, run) => sum + measured(measure, run.text, run.font), 0);

  /**
   * The phrase a row says (the compact-phrase rule): the wide one, or at 960 the compact one
   * unless the wide one leaves the row's text `compactText` px.
   */
  const compactText = 120;
  const phraseOf = (row: RamoRow): PhraseRun[] => {
    const wide = ramoPhrase(t, row.target!, false);
    if (!compact) return wide;
    const room = cols.wordRight - textX(row);
    const wideW = boxed(measure, plainPhrase(wide), ramoFonts.phrase) + g.phraseClear;
    return room - wideW >= compactText ? wide : ramoPhrase(t, row.target!, true);
  };
  /**
   * A note row keeps "sugerida" above its phrase; any other row says its suggestions after the
   * phrase (" · sugerida", or " · 1 sugerida" when only some members are, round 3 item 3).
   */
  const inlineSuggestion = (row: RamoRow) => row.kind !== "note" && row.target!.suggestions > 0;
  const phraseRunsOf = (row: RamoRow): RamoTextRun[] => {
    const target = row.target!;
    // A mixed row says its total in the secondary ink after its kinds ("4 conexões").
    const runs =
      target.kind === "mixed"
        ? phraseTextRuns(ramoPhrase(t, target, true), true)
        : phraseTextRuns(phraseOf(row), false);
    const words = inlineSuggestion(row) ? suggestionWords(t, target) : null;
    if (words) runs.push({ text: ` · ${words}`, font: ramoFonts.meta, tone: "tertiary" });
    return runs;
  };
  /** A mixed row's kinds: glyph, 3 px, the count; 12 px between kinds; 8 px before the total. */
  const mixOf = (row: RamoRow) =>
    row.target!.kind === "mixed"
      ? mixBreakdown(row.target!).map((part) => {
          const text = formatCount(locale, part.count);
          return { kind: part.kind, text, w: 15 + measured(measure, text, ramoFonts.phrase) };
        })
      : [];
  const mixWidth = (parts: readonly { w: number }[]) =>
    parts.length === 0 ? 0 : parts.reduce((sum, part) => sum + part.w, 0) + 12 * (parts.length - 1);
  /** The room a row's phrase takes on its line (for the text's last-line reserve). */
  const phraseReserve = (row: RamoRow) => {
    if (!row.target || !anchored) return 0;
    const mix = mixWidth(mixOf(row));
    return (widthOf(phraseRunsOf(row)) + (mix > 0 ? mix + 8 : 0)) * measureMargin + g.phraseClear;
  };

  /**
   * The phrase of a target row placed against its text lines (relative tops): on the last line
   * when it leaves the phrase `phraseClear`, else on a line of its own; a note's "sugerida" on the
   * line above. Returns the phrase and the height the row grows to.
   */
  const placePhrase = (
    row: RamoRow,
    lines: RamoLine[],
    h: number,
    ownLine = false
  ): { phrase: RamoPhrase; h: number } => {
    const target = row.target!;
    const mixed = target.kind === "mixed";
    const runs = phraseRunsOf(row);
    const above = target.suggested && !inlineSuggestion(row);
    const parts = mixOf(row);
    const mixW = mixWidth(parts);
    const runsW = widthOf(runs);
    const drawn = runsW + (mixW > 0 ? mixW + 8 : 0);
    const room = drawn * measureMargin;
    let mixOwnLine = false;
    const x0 = cols.wordRight - room;
    const ends = lines.map((line) => line.x + line.width * measureMargin);
    const lastFits = (index: number) => ends[index]! <= x0 - g.phraseClear;
    const aboveFits = (index: number) =>
      !above || (index >= 1 && ends[index - 1]! <= cols.wordRight - sugW - 16);
    let lineIndex = lines.length - 1;
    let top: number;
    let lh: number;
    let grow = h;
    let sugTop: number | null = null;
    let leadRuns: RamoTextRun[][] = [];
    let lastRuns: RamoTextRun[] = runs;
    let leadTop: number | null = null;
    if (!ownLine && lines.length > 0 && lastFits(lineIndex) && aboveFits(lineIndex)) {
      top = lines[lineIndex]!.top;
      lh = lines[lineIndex]!.lh;
      if (above) sugTop = lines[lineIndex - 1]!.top + (lines[lineIndex - 1]!.lh - 16) / 2;
    } else {
      // A line of its own under the row (the record's second-line form); a phrase wider than the
      // row's own column takes two lines, never reaching into the columns on its left.
      const lastEnd = ends.at(-1) ?? 0;
      let next = h;
      const column = cols.wordRight - textX(row) - 16;
      if (room > column && mixW > 0) {
        // A mixed row's kinds take the line above its total.
        mixOwnLine = true;
        if (runsW * measureMargin > column) {
          const wrapped = wrapRuns(runs, column, measure);
          lastRuns = wrapped.at(-1)!;
          leadRuns = wrapped.slice(0, -1);
        }
      } else if (room > column) {
        const wrapped = wrapRuns(runs, column, measure);
        lastRuns = wrapped.at(-1)!;
        leadRuns = wrapped.slice(0, -1);
      }
      if (above && (ownLine || leadRuns.length > 0 || lastEnd > cols.wordRight - sugW - 16)) {
        sugTop = next;
        next += 16;
      } else if (above) sugTop = lines.at(-1)!.top + (lines.at(-1)!.lh - 16) / 2;
      if (mixOwnLine) next += 16;
      if (leadRuns.length > 0) {
        leadTop = next;
        next += 16 * leadRuns.length;
      }
      top = next;
      lh = 16;
      grow = next + 16;
      lineIndex = -1;
    }
    const y = top + lh / 2;
    const lastW = widthOf(lastRuns);
    const lead: RamoLine[] = leadRuns.map((each, index) => ({
      x: cols.wordRight,
      top: (leadTop ?? 0) + index * 16,
      lh: 16,
      anchor: "end",
      runs: each,
      width: widthOf(each)
    }));
    const glyphLine =
      lead.length === 0 ? { w: drawn, y } : { w: lead[0]!.width, y: lead[0]!.top + 8 };
    // The kinds end 8 px before the total's first line, or stand right-aligned on their own line.
    let mix: RamoPhrase["mix"] = null;
    if (parts.length > 0) {
      const lineTop = top + (lh - 16) / 2;
      const mixTop = mixOwnLine ? lineTop - 16 * (lead.length + 1) : lineTop;
      const firstW = lead.length > 0 ? lead[0]!.width : lastW;
      let x = mixOwnLine ? cols.wordRight - mixW : cols.wordRight - firstW - 8 - mixW;
      const items: NonNullable<RamoPhrase["mix"]>["items"] = [];
      const dots: number[] = [];
      parts.forEach((part, index) => {
        if (index > 0) {
          dots.push(round1(x + 6));
          x += 12;
        }
        items.push({ kind: part.kind, gx: round1(x), tx: round1(x + 15), text: part.text });
        x += part.w;
      });
      mix = { items, dots, top: mixTop };
    }
    // The leader runs from the end of the row's own text to the phrase, never under the text.
    const leaderX1 = lineIndex >= 0 ? ends[lineIndex]! + 8 : null;
    const leaderX2 = x0 - g.phraseClear;
    const phrase: RamoPhrase = {
      kind: target.kind,
      line: {
        x: cols.wordRight,
        top: top + (lh - 16) / 2,
        lh: 16,
        anchor: "end",
        runs: lastRuns,
        width: lastW
      },
      lead,
      mix,
      glyph: mixed
        ? null
        : { x: round1(cols.wordRight - glyphLine.w - 16), y: round1(glyphLine.y - 6) },
      suggested:
        above && sugTop !== null
          ? {
              x: cols.wordRight,
              top: sugTop,
              lh: 16,
              anchor: "end",
              runs: [{ text: suggestedWord, font: ramoFonts.meta, tone: "tertiary" }],
              width: measured(measure, suggestedWord, ramoFonts.meta)
            }
          : null,
      leader:
        leaderX1 !== null && leaderX2 - leaderX1 >= g.leaderMin
          ? { x1: round1(leaderX1), x2: round1(leaderX2), y: round1(y) }
          : null,
      y,
      dashed: target.suggested
    };
    return { phrase, h: grow };
  };

  const measureRow = (row: RamoRow): Measured => {
    const x = markX(row);
    const tx = textX(row);
    const base: Measured = {
      h: 20,
      anchor: 10,
      lines: [],
      chevron: null,
      box: null,
      dot: null,
      band: null,
      tag: null,
      phrase: null,
      port: tx,
      cut: false
    };
    if (row.kind === "more" || row.kind === "direct") {
      const text = restText(t, row);
      const more = row.kind === "more";
      const lh = more ? 16 : 20;
      // A "+k" row whose page the cap left unread offers "carregar" (round 3 D).
      const load = row.load ? ` · ${t("map.ramo.rows.load")}` : "";
      // The words wrap in their column (a narrow figure's "+85 notes dans les sous-sujets ›").
      const full = cols.wordRight - tx;
      const texts =
        boxed(measure, text + load, ramoFonts.meta) <= full
          ? [text]
          : wrapText(text, full, {
              measure: (each, f) => measure(each, f) * measureMargin,
              font: ramoFonts.meta,
              locale
            }).lines;
      const lines: RamoLine[] = (texts.length > 0 ? texts : [text]).map((each, index) => ({
        x: tx,
        top: index === 0 ? 0 : lh + (index - 1) * 16,
        lh: index === 0 ? lh : 16,
        anchor: "start",
        runs: [{ text: each, font: ramoFonts.meta, tone: "secondary" }],
        width: measured(measure, each, ramoFonts.meta)
      }));
      if (load) {
        const last = lines.at(-1)!;
        if (boxed(measure, last.runs[0]!.text + load, ramoFonts.meta) <= full) {
          last.runs.push({ text: load, font: ramoFonts.meta, tone: "accent" });
          last.width = measured(measure, last.runs[0]!.text + load, ramoFonts.meta);
        } else {
          const word = load.replace(/^ · /u, "");
          lines.push({
            x: tx,
            top: last.top + last.lh,
            lh: 16,
            anchor: "start",
            runs: [{ text: word, font: ramoFonts.meta, tone: "accent" }],
            width: measured(measure, word, ramoFonts.meta)
          });
        }
      }
      let h = lines.reduce((sum, line) => sum + line.lh, 0);
      let phrase: RamoPhrase | null = null;
      if (row.target && anchored) {
        const placed = placePhrase(row, lines, h);
        phrase = placed.phrase;
        h = placed.h;
      }
      return { ...base, h, anchor: lh / 2, box: more ? null : { x, cy: 10 }, lines, phrase };
    }
    if (row.kind === "note" && tagCol > 0 && tagCol < (cols.wordRight - tx) * 0.6) {
      // The tag column (round 4 item 3): the title in its own left column, the tag at the right.
      const font = row.selected ? ramoFonts.noteSelected : ramoFonts.note;
      const room = cols.wordRight - tx - tagCol;
      const wrapped = wrapTextBalanced(breakLong(row.title, room, measure, font), room, {
        measure: (text, f) => measure(text, f) * measureMargin,
        font,
        locale,
        // The picked note's title stays whole (the rule "selected cut"); the others two lines.
        ...(row.selected ? {} : { maxLines: 2 })
      });
      const texts = wrapped.lines.length > 0 ? wrapped.lines : [" "];
      const lines: RamoLine[] = texts.map((text, i) => ({
        x: tx,
        top: i * 16,
        lh: 16,
        anchor: "start",
        runs: [{ text, font, tone: "primary" }],
        width: measured(measure, text, font)
      }));
      let h = lines.length * 16;
      let tagLine: RamoLine | null = null;
      let phrase: RamoPhrase | null = null;
      if (row.selected)
        tagLine = {
          x: cols.wordRight,
          top: 0,
          lh: 16,
          anchor: "end",
          runs: [{ text: tag, font: ramoFonts.phrase, tone: "accent" }],
          width: measured(measure, tag, ramoFonts.phrase)
        };
      else if (row.target && row.target.kind !== "mixed") {
        const target = row.target;
        const noun = nounOf(row.target.kind);
        const nounW = measured(measure, noun, ramoFonts.phrase);
        const glyphX = round1(cols.wordRight - nounW * measureMargin - 16);
        // A dotted leader from the title's first line to its tag when they stand far apart (1440).
        const leaderX1 = lines[0]!.x + lines[0]!.width * measureMargin + 8;
        const leaderX2 = glyphX - 6;
        phrase = {
          kind: target.kind,
          line: {
            x: cols.wordRight,
            top: 0,
            lh: 16,
            anchor: "end",
            runs: [{ text: noun, font: ramoFonts.phrase, tone: "kind" }],
            width: nounW
          },
          lead: [],
          mix: null,
          glyph: { x: glyphX, y: 2 },
          suggested: target.suggested
            ? {
                x: cols.wordRight,
                top: 16,
                lh: 16,
                anchor: "end",
                runs: [{ text: suggestedWord, font: ramoFonts.meta, tone: "tertiary" }],
                width: measured(measure, suggestedWord, ramoFonts.meta)
              }
            : null,
          leader:
            leaderX2 - leaderX1 >= g.leaderMin * 2
              ? { x1: round1(leaderX1), x2: round1(leaderX2), y: 8 }
              : null,
          y: 8,
          dashed: target.suggested
        };
        if (target.suggested) h = Math.max(h, 32);
      }
      const dotR = row.selected ? 5 : 3;
      return {
        ...base,
        h,
        anchor: 8,
        lines,
        dot: { cx: x + 4, cy: 8, r: dotR },
        band: row.selected ? { x: x - 6, y: -6, w: cols.wordRight - x + 12, h: h + 12 } : null,
        tag: tagLine,
        phrase,
        port: tx,
        cut: wrapped.cut
      };
    }
    if (row.kind === "note") {
      const font = row.selected ? ramoFonts.noteSelected : ramoFonts.note;
      const full = cols.wordRight - tx;
      const reserve = row.selected ? tagW + 18 : phraseReserve(row);
      const maxLines = row.selected ? undefined : 2 + (row.target?.suggested ? 1 : 0);
      const wrapped = wrapTextBalanced(breakLong(row.title, full, measure, font), full, {
        measure: (text, f) => measure(text, f) * measureMargin,
        font,
        locale,
        ...(maxLines === undefined ? {} : { maxLines }),
        lastLineReserve: Math.min(reserve, full * 0.6)
      });
      const texts = wrapped.lines.length > 0 ? wrapped.lines : [" "];
      const lines: RamoLine[] = texts.map((text, i) => ({
        x: tx,
        top: i * 16,
        lh: 16,
        anchor: "start",
        runs: [{ text, font, tone: "primary" }],
        width: measured(measure, text, font)
      }));
      let h = lines.length * 16;
      let tagLine: RamoLine | null = null;
      let phrase: RamoPhrase | null = null;
      if (row.selected) {
        const last = lines.at(-1)!;
        const fits = last.x + last.width * measureMargin <= cols.wordRight - tagW - 18;
        const top = fits ? last.top : h;
        if (!fits) h += 16;
        tagLine = {
          x: cols.wordRight,
          top,
          lh: 16,
          anchor: "end",
          runs: [{ text: tag, font: ramoFonts.phrase, tone: "accent" }],
          width: measured(measure, tag, ramoFonts.phrase)
        };
      } else if (row.target && anchored) {
        const placed = placePhrase(row, lines, h);
        phrase = placed.phrase;
        h = placed.h;
      }
      const dotR = row.selected ? 5 : 3;
      return {
        ...base,
        h,
        anchor: 8,
        lines,
        dot: { cx: x + 4, cy: 8, r: dotR },
        band: row.selected ? { x: x - 6, y: -6, w: cols.wordRight - x + 12, h: h + 12 } : null,
        tag: tagLine,
        phrase,
        port: tx,
        cut: wrapped.cut
      };
    }
    // A topic.
    const font = nameFont(row);
    const count = countPhrase(t, "notes", row.count);
    const countW = measured(measure, count, ramoFonts.meta);
    const chevron = { x, cy: 10, open: row.open };
    if (row.open && !inlineOpen(row)) {
      // An open parent: its name wrapped in its column, then its count under it.
      const nameRoom = cols.nameWidth(row.level);
      const wrapped = wrapText(breakLong(row.title, nameRoom, measure, font), nameRoom, {
        measure: (text, f) => measure(text, f) * measureMargin,
        font,
        locale,
        maxLines: 2
      });
      const texts = wrapped.lines.length > 0 ? wrapped.lines : [" "];
      const lines: RamoLine[] = texts.map((text, i) => ({
        x: tx,
        top: i * 19.5,
        lh: 19.5,
        anchor: "start",
        runs: [{ text, font, tone: "primary" }],
        width: measured(measure, text, font)
      }));
      const nameRight = Math.max(...lines.map((line) => line.x + line.width));
      lines.push({
        x: tx,
        top: texts.length * 19.5,
        lh: 16,
        anchor: "start",
        runs: [{ text: count, font: ramoFonts.meta, tone: "tertiary" }],
        width: countW
      });
      return {
        ...base,
        h: texts.length * 19.5 + 16,
        anchor: 9.75,
        lines,
        chevron: { ...chevron, cy: 9.75 },
        port: Math.max(nameRight, tx + countW) + 4,
        cut: wrapped.cut
      };
    }
    // A collapsed topic (or a compact open parent of topics): name and count on one line, the
    // name wrapping to two lines when the line cannot hold it. The anchor topic (the selected
    // note's way closed here) carries the "esta nota" tag; its own phrase then takes a line below.
    const isAnchor = row.key === model.selectedKey;
    const full = cols.wordRight - tx;
    const reserve = isAnchor ? tagW + 18 : phraseReserve(row);
    const countRoom = 8 + countW * measureMargin;
    const oneLine = boxed(measure, row.title, font) + countRoom;
    let lines: RamoLine[];
    let cut = false;
    // An en space between a name and its count (the record's gap).
    const counted = `\u2002${count}`;
    const lineOf = (text: string, top: number, lh: number, withCount: boolean): RamoLine => {
      const nameW = measured(measure, text, font);
      const runs: RamoTextRun[] = [{ text, font, tone: "primary" }];
      if (withCount) runs.push({ text: counted, font: ramoFonts.meta, tone: "tertiary" });
      return {
        x: tx,
        top,
        lh,
        anchor: "start",
        runs,
        width: withCount ? nameW + measured(measure, counted, ramoFonts.meta) : nameW
      };
    };
    if (oneLine <= full - reserve || (oneLine <= full && !isAnchor && !row.target)) {
      lines = [lineOf(row.title, 0, 20, true)];
    } else if (oneLine <= full && !isAnchor) {
      // The line holds name and count but not the phrase: the phrase takes its own line.
      lines = [lineOf(row.title, 0, 20, true)];
    } else {
      // The anchor's name is never cut (it stands for the selected note); another topic's wraps
      // to two lines, then "…" with the whole name on hover.
      const room = isAnchor ? full - reserve : full;
      const wrapped = wrapText(breakLong(row.title, room, measure, font), room, {
        measure: (text, f) => measure(text, f) * measureMargin,
        font,
        locale,
        ...(isAnchor ? {} : { maxLines: 2 }),
        lastLineReserve: countRoom
      });
      cut = wrapped.cut;
      const texts = wrapped.lines.length > 0 ? wrapped.lines : [" "];
      lines = texts.map((text, i) =>
        lineOf(text, i * 19.5, i === 0 && texts.length === 1 ? 20 : 19.5, i === texts.length - 1)
      );
    }
    let h = lines.length === 1 ? 20 : lines.length * 19.5;
    let tagLine: RamoLine | null = null;
    if (isAnchor) {
      // On the name's last line when it leaves the tag room, else on a line of its own.
      const last = lines.at(-1)!;
      const fits = last.x + last.width * measureMargin <= cols.wordRight - tagW - 8;
      const top = fits ? last.top + (last.lh - 16) / 2 : h;
      if (!fits) h += 16;
      tagLine = {
        x: cols.wordRight,
        top,
        lh: 16,
        anchor: "end",
        runs: [{ text: tag, font: ramoFonts.phrase, tone: "accent" }],
        width: measured(measure, tag, ramoFonts.phrase)
      };
    }
    let phrase: RamoPhrase | null = null;
    if (row.target && anchored) {
      const placed = placePhrase(row, lines, h, isAnchor);
      phrase = placed.phrase;
      h = placed.h;
    }
    const nameRight = Math.max(...lines.map((line) => line.x + line.width));
    return {
      ...base,
      h,
      anchor: 10,
      lines,
      chevron: row.expandable || row.open ? chevron : { ...chevron, open: false },
      band: isAnchor ? { x: x - 6, y: -4, w: cols.wordRight - x + 12, h: h + 8 } : null,
      tag: tagLine,
      phrase,
      port: nameRight + 4,
      cut
    };
  };

  // ---- stack (content coordinates) ----
  const out: RamoLayoutRow[] = [];
  const byKey = new Map<string, RamoLayoutRow>();
  // The selected note's band reaches 6 px past it: 14 px either side, so a neighbour's focus ring
  // (4 px outside its box) keeps 4 px of sheet from the fill (round 4 item 7).
  const gap = (prev: RamoRow, cur: RamoRow) =>
    prev.selected || cur.selected
      ? 14
      : prev.open && prev.children.length > 0
        ? 12
        : (cur.open && cur.children.length > 0) ||
            cur.kind === "note" ||
            cur.kind === "more" ||
            prev.selected
          ? 8
          : 4;
  const place = (row: RamoRow, m: Measured, y: number): number => {
    const x = markX(row);
    const entry: RamoLayoutRow = {
      key: row.key,
      row,
      x,
      y: 0,
      h: m.h,
      anchor: 0,
      lines: m.lines,
      chevron: m.chevron,
      box: m.box,
      dot: m.dot,
      band: m.band,
      tag: m.tag,
      phrase: m.phrase,
      port: m.port,
      cut: m.cut,
      hit: { x: 0, y: 0, w: 0, h: 0 },
      bottom: 0,
      plate: null
    };
    out.push(entry);
    byKey.set(row.key, entry);
    const kids = row.children;
    let top = y;
    let childY = y;
    if (row.open && kids.length > 0) {
      const measuredKids = kids.map((kid) => measureRow(kid));
      if (inlineOpen(row)) {
        top = y;
        childY = y + m.h + 4;
      } else {
        const first = measuredKids[0]!;
        childY = y + Math.max(0, m.anchor - first.anchor);
        top = childY + first.anchor - m.anchor;
      }
      let bottom = childY;
      kids.forEach((kid, index) => {
        if (index > 0) childY = bottom + gap(kids[index - 1]!, kid);
        bottom = place(kid, measuredKids[index]!, childY);
      });
      entry.bottom = Math.max(top + m.h, bottom);
    } else entry.bottom = y + m.h;
    entry.y = top;
    entry.anchor = top + m.anchor;
    return entry.bottom;
  };
  let y: number = g.top;
  model.rows.forEach((row, index) => {
    if (index > 0) y += gap(model.rows[index - 1]!, row);
    y = place(row, measureRow(row), y);
  });
  const height = Math.ceil(y + g.top);

  // Absolute positions of everything measured relative to the row's top.
  for (const entry of out) {
    const dy = entry.y;
    for (const line of entry.lines) line.top += dy;
    if (entry.chevron) entry.chevron.cy += dy;
    if (entry.box) entry.box.cy += dy;
    if (entry.dot) entry.dot.cy += dy;
    if (entry.band) entry.band.y += dy;
    if (entry.tag) entry.tag.top += dy;
    if (entry.phrase) {
      const p = entry.phrase;
      p.line.top += dy;
      p.y += dy;
      if (p.glyph) p.glyph.y += dy;
      if (p.suggested) p.suggested.top += dy;
      for (const line of p.lead) line.top += dy;
      if (p.mix) p.mix.top += dy;
      if (p.leader) p.leader.y = round1(p.leader.y + dy);
    }
    const hitH = Math.max(g.hit, entry.h);
    entry.hit = {
      x: entry.x - 4,
      y: round1(entry.y + entry.h / 2 - hitH / 2),
      w: cols.wordRight - entry.x + 8,
      h: hitH
    };
  }
  // A parent's hit area covers its own block only (its name and count), not its children's rows.
  for (const entry of out)
    if (entry.row.kind === "topic" && entry.row.open && entry.row.children.length > 0) {
      const right = inlineOpen(entry.row)
        ? cols.wordRight
        : Math.max(...entry.lines.map((line) => line.x + line.width)) + 8;
      entry.hit = { ...entry.hit, w: right - entry.hit.x };
    }

  // ---- plates (an open parent's label when it sticks) ----
  /**
   * A one-line plate in a column ending at `x1`: the whole name and its count when both fit; else
   * the count kept and the name cut before it while the cut name keeps half the column (round 4
   * item 1: "68 notas" stays on the 960 bar); else the name alone, cut only when it is wider.
   */
  const oneLinePlate = (entry: RamoLayoutRow, x1: number) => {
    const row = entry.row;
    const tx = textX(row);
    const font = nameFont(row);
    const count = `\u2002${countPhrase(t, "notes", row.count)}`;
    const countW = measured(measure, count, ramoFonts.meta);
    const room = Math.max(24, x1 - tx);
    const nameBox = boxed(measure, row.title, font);
    const nameRoom = room - countW * measureMargin;
    const withCount = nameBox <= nameRoom || nameRoom >= room / 2;
    const fit = withCount ? nameRoom : room;
    const name =
      nameBox <= fit
        ? row.title
        : (wrapText(breakLong(row.title, fit, measure, font), fit, {
            measure: (text, f) => measure(text, f) * measureMargin,
            font,
            locale,
            maxLines: 1
          }).lines[0] ?? row.title);
    const nameW = measured(measure, name, font);
    const line: RamoLine = {
      x: tx,
      top: entry.y,
      lh: 20,
      anchor: "start",
      runs: [
        { text: name, font, tone: "primary" },
        ...(withCount ? [{ text: count, font: ramoFonts.meta, tone: "tertiary" as const }] : [])
      ],
      width: nameW + (withCount ? countW : 0)
    };
    return { h: 24, cy: entry.y + 10, lines: [line] };
  };
  /**
   * The compact plate (T233 round 4 item 2): the name on up to two lines, cut after a whole word
   * with "…" (never inside a word, never to a lone "Replicação…"), its count after the last line
   * while it fits there; a name that holds one line keeps the one-line plate.
   */
  const twoLinePlate = (entry: RamoLayoutRow, x1: number) => {
    const one = oneLinePlate(entry, x1);
    const row = entry.row;
    const tx = textX(row);
    const font = nameFont(row);
    const count = `\u2002${countPhrase(t, "notes", row.count)}`;
    const countW = measured(measure, count, ramoFonts.meta);
    const room = Math.max(24, x1 - tx);
    const wrap = (text: string) =>
      wrapText(text, room, {
        measure: (each, f) => measure(each, f) * measureMargin,
        font,
        locale,
        maxLines: 2
      }).lines;
    // Whole words first; a token wider than the column (a URL) is the only one ever broken.
    let names = wrap(row.title);
    if (names.some((name) => measured(measure, name, font) * measureMargin > room + 0.5))
      names = wrap(breakLong(row.title, room, measure, font));
    if (names.length <= 1) return one;
    // The whole name before its count: the count follows the last line only where it fits.
    const withCount = measured(measure, names.at(-1)!, font) + countW * measureMargin <= room;
    const lines: RamoLine[] = names.map((name, index) => {
      const last = index === names.length - 1 && withCount;
      return {
        x: tx,
        top: entry.y + index * 20,
        lh: 20,
        anchor: "start",
        runs: [
          { text: name, font, tone: "primary" },
          ...(last ? [{ text: count, font: ramoFonts.meta, tone: "tertiary" as const }] : [])
        ],
        width: measured(measure, name, font) + (last ? countW : 0)
      };
    });
    return { h: 4 + 20 * lines.length, cy: entry.y + 10, lines };
  };
  for (const entry of out) {
    const row = entry.row;
    if (row.kind !== "topic" || !row.open || row.children.length === 0) continue;
    const x0 = entry.x - 4;
    if (!compact) {
      // Wide: its own column, up to the spine of its children; its whole label, or one line when
      // the rest of its subtree in view is shorter than that (`short`).
      const next = row.level < model.levels ? cols.col(row.level + 1) : cols.notesX;
      const right = Math.max(...entry.lines.map((line) => line.x + line.width));
      const x1 = Math.max(right + 4, next - 12);
      entry.plate = {
        x0,
        x1,
        h: entry.h + 4,
        cy: entry.chevron?.cy ?? entry.y + 10,
        lines: entry.lines,
        short: oneLinePlate(entry, x1)
      };
      continue;
    }
    // Compact: the outline column only, the name on two lines at the most (one when the rest of
    // its subtree in view is shorter, `short`).
    const x1 = cols.notesX - 12;
    entry.plate = { x0, x1, ...twoLinePlate(entry, x1), short: oneLinePlate(entry, x1) };
  }

  // ---- elbows ----
  const segments: RamoSegment[] = [];
  const seg = (x1: number, y1: number, x2: number, y2: number, path: boolean) =>
    segments.push({ x1: round1(x1), y1: round1(y1), x2: round1(x2), y2: round1(y2), path });
  const leftEnd = (entry: RamoLayoutRow) => (entry.row.kind === "note" ? entry.x + 1 : entry.x + 1);
  const link = (parent: RamoLayoutRow | null, kids: readonly RamoRow[]) => {
    const real = kids
      .filter((kid) => kid.kind !== "more")
      .map((kid) => byKey.get(kid.key)!)
      .filter(Boolean);
    if (real.length === 0) return;
    const pathKid = real.find((entry) => entry.row.onPath) ?? null;
    const anchors = real.map((entry) => entry.anchor);
    if (parent === null) {
      const sx = cols.col(1) - 10;
      seg(sx, 0, sx, Math.max(...anchors), false);
      for (const entry of real) seg(sx, entry.anchor, leftEnd(entry), entry.anchor, false);
      if (pathKid) {
        seg(sx, 0, sx, pathKid.anchor, true);
        seg(sx, pathKid.anchor, leftEnd(pathKid), pathKid.anchor, true);
      }
      return;
    }
    if (inlineOpen(parent.row)) {
      const gx = parent.x + 9;
      const gy = parent.anchor + 8;
      seg(gx, gy, gx, Math.max(...anchors), false);
      for (const entry of real) seg(gx, entry.anchor, leftEnd(entry), entry.anchor, false);
      if (pathKid) {
        seg(gx, gy, gx, pathKid.anchor, true);
        seg(gx, pathKid.anchor, leftEnd(pathKid), pathKid.anchor, true);
      }
      return;
    }
    const sx = real[0]!.x - 10;
    const py = parent.anchor;
    seg(parent.port, py, sx, py, false);
    seg(sx, Math.min(py, ...anchors), sx, Math.max(py, ...anchors), false);
    for (const entry of real) seg(sx, entry.anchor, leftEnd(entry), entry.anchor, false);
    if (pathKid && parent.row.onPath) {
      seg(parent.port, py, sx, py, true);
      seg(sx, py, sx, pathKid.anchor, true);
      seg(sx, pathKid.anchor, leftEnd(pathKid), pathKid.anchor, true);
    }
  };
  link(null, model.rows);
  for (const entry of out)
    if (entry.row.open && entry.row.children.length > 0) link(entry, entry.row.children);

  // ---- arcs ----
  const selected = model.selectedKey ? byKey.get(model.selectedKey) : undefined;
  let arcs: RamoArc[] = [];
  let ports: RamoLayout["ports"] = null;
  if (selected) {
    const sy = selected.tag ? selected.tag.top + 8 : selected.anchor;
    const ends = out.filter((entry) => entry.phrase !== null);
    arcs = layoutArcs(
      ends.map((entry) => ({
        key: entry.key,
        kind: entry.phrase!.kind,
        dashed: entry.phrase!.dashed,
        y: entry.phrase!.y,
        weight: entry.row.target?.members.length ?? 1
      })),
      sy,
      cols.arcX,
      { top: 0, bottom: height, right: width }
    );
    if (arcs.length > 0) {
      const ys = arcs.map((arc) => arc.port);
      ports = { y1: Math.min(...ys), y2: Math.max(...ys), y: sy };
    }
  }

  const heads: RamoHead[] = [];
  // A leaf topic's branch has no topic column to name: its notes hang from the crumb (T233 V2).
  const topicHeads = model.branch.topics > 0;
  if (topicHeads && compact)
    heads.push({ text: input.head(model.rootDepth + 1), x: cols.col(1) + 22, anchor: "start" });
  else if (topicHeads)
    for (let level = 1; level <= model.levels; level += 1)
      heads.push({
        text: input.head(model.rootDepth + level),
        x: cols.col(level) + 22,
        anchor: "start"
      });
  heads.push({ text: t("map.ramo.columns.notes"), x: cols.notesX + g.noteText, anchor: "start" });
  // No column is headed while it is empty: "Conexões" only once a picked note's connections end on
  // rows (T233 V2 round 2: the head stood over an empty column before a note was chosen).
  // Its word is ruling 2's (T233 round 3b): decided "Conexões", proposed "Sugestões", or both.
  if (model.targets.length > 0) {
    const drawn = model.targets.flatMap((row) => row.target?.members ?? []);
    const suggested = drawn.filter((member) => member.suggested).length;
    const head =
      suggested === 0
        ? "map.ramo.columns.connections"
        : suggested === drawn.length
          ? "map.ramo.columns.suggestions"
          : "map.ramo.columns.both";
    heads.push({ text: t(head), x: width - 10, anchor: "end" });
  }
  // Before a note is picked the column's place says what fills it and how (T233 V2 round 3: the
  // first view read as a bare list; the next action is said in the drawing, where it happens).
  else if (!model.selected) {
    const headFont = { family: "ui", size: 12, weight: 550 } as const;
    const last = heads.at(-1)!;
    const notesEnd = last.x + measure(last.text, headFont) * measureMargin;
    // The long form when it clears "Notas" by 24 px, else the short one, else none.
    const hint = [t("map.ramo.columns.connectionsPick"), t("map.ramo.columns.connectionsPickShort")]
      .map((text) => ({ text, w: measure(text, headFont) * measureMargin }))
      .find((form) => width - 10 - form.w >= notesEnd + 24);
    if (hint) heads.push({ text: hint.text, x: width - 10, anchor: "end", hint: true });
  }

  return {
    mode: cols.mode,
    width,
    height,
    heads,
    columns: compact
      ? [cols.col(1)]
      : Array.from({ length: model.levels }, (_, i) => cols.col(i + 1)),
    notesX: cols.notesX,
    wordRight: cols.wordRight,
    arcX: cols.arcX,
    rows: out,
    byKey,
    order: out.filter((entry) => entry.row.kind !== "direct").map((entry) => entry.key),
    segments: [...segments.filter((s) => !s.path), ...segments.filter((s) => s.path)],
    arcs,
    ports
  };
}

export interface ArcEnd {
  key: string;
  kind: RamoTargetKind;
  /** Every connection the row ends is a suggestion. */
  dashed: boolean;
  y: number;
  /** Connections the row ends (a collapsed topic may end several); 1 when absent. */
  weight?: number;
}

/** The lanes: the nearest trunk this far right of the gutter, each next one `laneGap` further. */
export const ramoLanes = { first: 8, gap: 7, corner: 6 } as const;
/** The count column: this far right of the outermost lane; counts at least `countGap` apart. */
export const countGap = 18;
const countLead = 6;
const countGlyph = 12;
/** A count's box ends this far left of the figure's edge: its words 14 px clear (round 4 item 2). */
export const ramoCountClear = 12;

/** A count's box width: the kind glyph, a 3 px gap and "×N" at 12 px (tabular), 2 px each side. */
export function countWidth(count: number, locale: string): number {
  return 2 + countGlyph + 3 + 7.5 * (1 + new Intl.NumberFormat(locale).format(count).length) + 2;
}

interface ArcGroup {
  kind: RamoTargetKind;
  dashed: boolean;
  side: "above" | "below";
  /** Member rows, nearest to the selected row first, with their arc ends. */
  members: { key: string; y: number; weight: number; dashed: boolean }[];
}

/** The merge rule: more than `arcsMax` ends merge per side and kind into one trunk. */
function groupEnds(
  ends: readonly (ArcEnd & { side: "above" | "below" })[],
  sy: number
): ArcGroup[] {
  const member = (end: ArcEnd) => ({
    key: end.key,
    y: end.y,
    weight: end.weight ?? 1,
    dashed: end.dashed
  });
  // One neutral spine per side (T233 round 4 item 1): per-kind rails with "×N" were cryptic to a
  // first reader. The spine only ties the picked note to its rows; each row's own glyph and word
  // say the kind, and the headline's second line sums the kinds once, in words.
  const bySide = new Map<"above" | "below", ArcGroup>();
  for (const end of ends) {
    const group = bySide.get(end.side);
    if (!group)
      bySide.set(end.side, {
        kind: "mixed",
        dashed: end.dashed,
        side: end.side,
        members: [member(end)]
      });
    else {
      group.members.push(member(end));
      // Dashed only when every member is a suggestion.
      group.dashed = group.dashed && end.dashed;
    }
  }
  const groups = [...bySide.values()];
  for (const group of groups)
    group.members.sort((a, b) => Math.abs(a.y - sy) - Math.abs(b.y - sy) || a.y - b.y);
  return groups;
}

/** Merges the two outermost trunks of a side into one (kind kept when equal, else "mixed"). */
function mergeOuter(groups: ArcGroup[], side: "above" | "below", sy: number): ArcGroup[] {
  const far = (group: ArcGroup) => Math.abs(group.members.at(-1)!.y - sy);
  const mine = groups.filter((group) => group.side === side).sort((a, b) => far(b) - far(a));
  if (mine.length < 2) return groups;
  const [a, b] = [mine[0]!, mine[1]!];
  const joined: ArcGroup = {
    kind: a.kind === b.kind ? a.kind : "mixed",
    dashed: a.dashed && b.dashed,
    side,
    members: [...a.members, ...b.members].sort(
      (p, q) => Math.abs(p.y - sy) - Math.abs(q.y - sy) || p.y - q.y
    )
  };
  return [...groups.filter((group) => group !== a && group !== b), joined];
}

/** The most lanes a side holds and whether any trunk is merged, for the gutter's width. */
export function arcPlan(
  ends: readonly (ArcEnd & { side: "above" | "below" })[],
  sy = 0
): { lanes: number; merged: boolean; widest: number } {
  const groups = groupEnds(ends, sy);
  const lanes = Math.max(
    0,
    ...(["above", "below"] as const).map((side) => groups.filter((x) => x.side === side).length)
  );
  // The spine carries no count (T233 round 4 item 1): no count column.
  return { lanes, merged: false, widest: 0 };
}

/** The gutter right of the arc start: the lanes, then (merged trunks) the count column. */
export function gutterOf(plan: { lanes: number; merged: boolean; widest: number }): number {
  const lanes = plan.lanes === 0 ? 0 : ramoLanes.first + ramoLanes.gap * (plan.lanes - 1);
  // The box starts `countLead` right of the outermost lane and ends `ramoCountClear` from the edge.
  const counts = plan.merged ? lanes + countLead + plan.widest + ramoCountClear : 0;
  // One spine per side and no count column (T233 round 4 item 1): the gutter holds the spine and
  // the thumb's clear edge only, and gives the rest back to the titles (item 3).
  return Math.max(ramoSpineGutter, lanes + ramoThumbClear, counts);
}

/**
 * The outermost lane and the count column end this far left of the figure's edge (round 4 item 2):
 * the thumb's 4 px, 10 clear of it, and the widest stroke's half (a mixed lane's two rails, 2 px).
 */
export const ramoThumbClear = 16;
/** The least gutter with a note picked: the spine's lane and the thumb's clear edge. */
const ramoSpineGutter = 32;

/**
 * The arcs from the selected row (at `sy`) to the rows that end connections (the nesting rule).
 * Each is a trunk: out of its port, along its own vertical lane, back to the farthest row it ends;
 * a merged trunk (more than `arcsMax` ends: one per side and kind) ticks into every other member
 * on its way, so no named row is left without a line. Ports 4 px apart, the nearest target on the
 * outermost port; lanes `ramoLanes.gap` apart, nearer trunks inside farther ones (no crossing).
 * The port block slides to stay between the nearest targets; when it cannot, the outermost trunks
 * of the fuller side merge until it does. Counts sit in one column right of the outermost lane.
 */
export function layoutArcs(
  ends: readonly ArcEnd[],
  sy: number,
  arcX: number,
  bounds: { top: number; bottom: number; right?: number } = { top: -Infinity, bottom: Infinity }
): RamoArc[] {
  if (ends.length === 0) return [];
  let groups = groupEnds(
    ends.map((end) => ({ ...end, side: end.y < sy ? ("above" as const) : ("below" as const) })),
    sy
  );
  const nearest = (side: "above" | "below") => {
    const ys = groups.filter((x) => x.side === side).map((x) => x.members[0]!.y);
    return ys.length === 0 ? null : side === "above" ? Math.max(...ys) : Math.min(...ys);
  };
  let centre = sy;
  for (;;) {
    const span = g.portGap * (groups.length - 1);
    const above = nearest("above");
    const below = nearest("below");
    const lo = above === null ? -Infinity : above + 2 + span / 2;
    const hi = below === null ? Infinity : below - 2 - span / 2;
    if (lo <= hi) {
      centre = Math.min(hi, Math.max(lo, sy));
      break;
    }
    const counts = (side: "above" | "below") => groups.filter((x) => x.side === side).length;
    const side = counts("above") >= counts("below") ? "above" : "below";
    const next = mergeOuter(groups, side, sy);
    if (next.length === groups.length) {
      const other = mergeOuter(groups, side === "above" ? "below" : "above", sy);
      if (other.length === groups.length) break;
      groups = other;
    } else groups = next;
  }
  const span = g.portGap * (groups.length - 1);
  const far = (group: ArcGroup) => group.members.at(-1)!.y;
  const above = groups.filter((x) => x.side === "above").sort((a, b) => far(b) - far(a));
  const below = groups.filter((x) => x.side === "below").sort((a, b) => far(b) - far(a));
  const slot = new Map<ArcGroup, number>();
  [...above, ...below].forEach((group, index) => slot.set(group, index));
  const portOf = (group: ArcGroup) => centre - span / 2 + slot.get(group)! * g.portGap;
  const lane = new Map<ArcGroup, number>();
  for (const side of [above, below])
    [...side]
      .sort((a, b) => Math.abs(far(a) - sy) - Math.abs(far(b) - sy))
      .forEach((group, j) => lane.set(group, ramoLanes.first + j * ramoLanes.gap));
  const arcs = groups.map((group): RamoArc => {
    const port = round1(portOf(group));
    const b = lane.get(group)!;
    const last = group.members.at(-1)!;
    const to = round1(last.y);
    const [dLane, dEnd] = trunkParts(arcX, port, to, b);
    return {
      key: last.key,
      kind: group.kind,
      dashed: group.dashed,
      port,
      to,
      bulge: b,
      rows: group.members.map((each) => each.key),
      ticks: group.members.slice(0, -1).map((each) => round1(each.y)),
      ticksDashed: group.members.slice(0, -1).map((each) => each.dashed && !group.dashed),
      d: trunkPath(arcX, port, to, b),
      dLane,
      dEnd,
      endDashed: last.dashed && !group.dashed,
      // The spine carries no "×N" (T233 round 4 item 1): the rows and the headline say the kinds.
      count: null
    };
  });
  placeCounts(arcs, sy, bounds);
  return arcs.sort((a, b) => a.to - b.to);
}

/** A trunk's corner radius: at most `ramoLanes.corner`, half its lane and half its run. */
const cornerOf = (port: number, to: number, b: number) =>
  Math.max(0, Math.min(ramoLanes.corner, b / 2, Math.abs(to - port) / 2));

/** The trunk as an SVG path: out along the port's line, down its lane, back along the end's. */
function trunkPath(arcX: number, port: number, to: number, b: number): string {
  const r = cornerOf(port, to, b);
  const dir = Math.sign(to - port) || 1;
  const x = round1(arcX + b);
  const sweep = dir > 0 ? 1 : 0;
  return (
    `M${round1(arcX)} ${port}H${round1(x - r)}` +
    `A${r} ${r} 0 0 ${sweep} ${x} ${round1(port + dir * r)}` +
    `V${round1(to - dir * r)}` +
    `A${r} ${r} 0 0 ${sweep} ${round1(x - r)} ${to}H${round1(arcX)}`
  );
}

/** The trunk in two parts: the port's run and the lane, then the last end's corner and run. */
function trunkParts(arcX: number, port: number, to: number, b: number): [string, string] {
  const r = cornerOf(port, to, b);
  const dir = Math.sign(to - port) || 1;
  const x = round1(arcX + b);
  const sweep = dir > 0 ? 1 : 0;
  return [
    `M${round1(arcX)} ${port}H${round1(x - r)}` +
      `A${r} ${r} 0 0 ${sweep} ${x} ${round1(port + dir * r)}` +
      `V${round1(to - dir * r)}`,
    `M${x} ${round1(to - dir * r)}` +
      `A${r} ${r} 0 0 ${sweep} ${round1(x - r)} ${to}H${round1(arcX)}`
  ];
}

/**
 * The count rule: the counts stand in one column right of the outermost lane; below the selected
 * row they stack downwards from their trunk's port, above it upwards, `countGap` apart, inside
 * `bounds`.
 */
function placeCounts(
  arcs: readonly RamoArc[],
  sy: number,
  bounds: { top: number; bottom: number; right?: number }
) {
  const counted = arcs.filter((arc) => arc.count !== null);
  // One column, its boxes ending `ramoCountClear` inside the frame's right edge (the words 14 px
  // clear of it, round 4 item 2); a box runs from `x - 2`.
  const right = (bounds.right ?? Infinity) - ramoCountClear;
  const widest = Math.max(0, ...counted.map((arc) => arc.count!.w));
  for (const arc of counted) arc.count!.x = round1(Math.min(arc.count!.x, right - widest + 2));
  const below = counted.filter((arc) => arc.to >= sy).sort((a, b) => a.bulge - b.bulge);
  const above = counted.filter((arc) => arc.to < sy).sort((a, b) => a.bulge - b.bulge);
  let at = -Infinity;
  for (const arc of below) {
    const count = arc.count!;
    count.y = round1(Math.max(count.y, at + countGap));
    at = count.y;
  }
  at = Infinity;
  for (const arc of above) {
    const count = arc.count!;
    count.y = round1(Math.min(count.y, at - countGap));
    at = count.y;
  }
  // Inside the frame: a column pushed past an edge slides back as one.
  const ys = counted.map((arc) => arc.count!);
  ys.sort((a, b) => a.y - b.y);
  const top = bounds.top + 8;
  const bottom = bounds.bottom - 8;
  if (ys.length > 0 && ys[0]!.y < top) {
    let y = top;
    for (const count of ys) {
      count.y = round1(Math.max(count.y, y));
      y = count.y + countGap;
    }
  }
  if (ys.length > 0 && ys.at(-1)!.y > bottom) {
    let y = bottom;
    for (const count of [...ys].reverse()) {
      count.y = round1(Math.min(count.y, y));
      y = count.y - countGap;
    }
  }
}

/** A point of a trunk at the share `s` of its length (for the tests' crossing and frame checks). */
export function arcPoint(arc: RamoArc, arcX: number, s: number): { x: number; y: number } {
  const b = arc.bulge;
  const r = cornerOf(arc.port, arc.to, b);
  const dir = Math.sign(arc.to - arc.port) || 1;
  const run = Math.abs(arc.to - arc.port);
  const quarter = (Math.PI * r) / 2;
  const parts = [b - r, quarter, run - 2 * r, quarter, b - r];
  const total = parts.reduce((sum, part) => sum + part, 0);
  let d = Math.max(0, Math.min(1, s)) * total;
  const x0 = arcX + b - r;
  // 1: out along the port's line.
  if (d <= parts[0]!) return { x: arcX + d, y: arc.port };
  d -= parts[0]!;
  // 2: the first corner (centre x0, port + dir·r).
  if (d <= parts[1]!) {
    const a = r === 0 ? 0 : d / r;
    return { x: x0 + r * Math.sin(a), y: arc.port + dir * (r - r * Math.cos(a)) };
  }
  d -= parts[1]!;
  // 3: down the lane.
  if (d <= parts[2]!) return { x: arcX + b, y: arc.port + dir * (r + d) };
  d -= parts[2]!;
  // 4: the second corner (centre x0, to − dir·r).
  if (d <= parts[3]!) {
    const a = r === 0 ? 0 : d / r;
    return { x: x0 + r * Math.cos(a), y: arc.to - dir * r + dir * r * Math.sin(a) };
  }
  d -= parts[3]!;
  // 5: back along the end's line.
  return { x: arcX + b - r - d, y: arc.to };
}

/** Where a trunk's lane is at a height (for a tick): its lane's x. */
export function laneX(arc: RamoArc, arcX: number): number {
  return arcX + arc.bulge;
}

// ---------------------------------------------------------------------------------------------
// The view at a scroll position

export interface RamoView {
  /**
   * Open parents whose label scrolled away while a row of theirs is still in view, stuck at the
   * viewport's top (under the top strip when it shows): `top` in the viewport, the plate `height`
   * high from `x0` to `x1` (the layout's `plate`). A plate pushed up by the end of its subtree has
   * its top above the strip, which covers it.
   */
  stuck: { key: string; top: number; height: number; x0: number; x1: number; short: boolean }[];
  /**
   * At 960: the rest of a subtopic's words that a plate hides the start of (its name and count
   * running past the outline column, and its leader), covered too, so no half a row shows beside
   * a plate (viewport coordinates). The row's phrase stays.
   */
  covers: { x0: number; x1: number; top: number; height: number }[];
  /** How far below the strip the plates reach (the deepest plate's bottom), for the focus. */
  stuckHeight: number;
  /** Rows above and below the viewport: the fade bands. */
  fadeTop: boolean;
  fadeBottom: boolean;
  /** The strips over the rows: only when they have something to say (round 3 item 5). */
  strip: { top: boolean; bottom: boolean };
  /** The readable part of the viewport (viewport coordinates): net of the strips and fades. */
  readable: { top: number; bottom: number };
  /** Where each target row is: in view, above or below. */
  where: Map<string, "in" | "above" | "below">;
  /** Connections (not rows) whose ends are above and below the readable part. */
  above: number;
  below: number;
  /** Where the selected row is (null: none). */
  selected: "in" | "above" | "below" | null;
  /** The merged trunks' counts, pinned in the readable part (viewport y), by arc key. */
  counts: Map<string, number>;
}

/** The fade band's height at a scroll edge (frame, item 4); under a strip it is `ramoFadeShort`. */
export const ramoFade = 24;
export const ramoFadeShort = 12;
/** The edge strip's height: the "↑ 5 conexões acima" words over the rows. */
export const ramoBandStrip = 20;

/**
 * What a viewport of `height` px at `scrollTop` shows (frame items 4-6, round 3 items 4-5): the
 * rows' places are the layout's; only which rows stick and which ends are out of view change with
 * the scroll.
 *
 * - **Strips.** The top strip shows only when the branch is scrolled and something is above (a
 *   connection's end or the selected note); then it lies over the rows, opaque, with a short fade
 *   under it. With nothing above, the rows start right under the heads. The same at the bottom.
 * - **Above and below** are judged against the strips and the fades only: a row is out of view
 *   when its end is under a strip or in the dense half of a fade. A row beside or under a plate's
 *   free area is in view; plates never cover an end (they stand in the topic columns only).
 * - **Plates.** Every open parent whose label scrolled above the viewport's top while its subtree
 *   still reaches 8 px into it sticks: wide, side by side in their own columns; compact, stacked in
 *   the outline column. A plate never reaches past its subtree's end (it is pushed up).
 * - **Counts** stay in the readable part, in their order, `countGap` apart, while their trunk
 *   crosses it.
 */
/** A line's left edge (a right-aligned line ends at its `x`). */
const lineLeft = (line: RamoLine) => (line.anchor === "start" ? line.x : line.x - line.width);

export function ramoView(
  layout: RamoLayout,
  scrollTop: number,
  height: number,
  selectedKey: string | null,
  /**
   * The strips take their own room outside the viewport (T233 round 3c): they never cover a row,
   * so only the fades count as covers and the plates stick at the viewport's top.
   */
  stripsOutside = false
): RamoView {
  const stripRoom = stripsOutside ? 0 : ramoBandStrip;
  const fadeTop = scrollTop > 0.5;
  const fadeBottom = scrollTop + height < layout.height - 0.5;
  const own = selectedKey ? layout.byKey.get(selectedKey) : undefined;
  const ownY = own ? (own.tag ? own.tag.top + 8 : own.anchor) : null;
  const cover = (fade: boolean, strip: boolean) =>
    !fade ? 0 : strip ? stripRoom + ramoFadeShort / 2 : ramoFade / 2;
  /**
   * The plates for a top strip (or none), and the rows they take (round 4 item 1). One rule: a row
   * whose label lies even partly under a plate is wholly under it. The plate reaches down to that
   * row's bottom (the stack never ends inside a label) and the rest of the row's words are covered,
   * so it reads as above; every other row's label is clear of the plates.
   */
  const platesFor = (stripTop: boolean) => {
    const at0 = scrollTop + (stripTop ? stripRoom : 0);
    const placed: { entry: RamoLayoutRow; top: number; h: number; short: boolean }[] = [];
    let stack = at0;
    for (const entry of layout.rows) {
      const plate = entry.plate;
      if (!plate) continue;
      const at = layout.mode === "compact" ? stack : at0;
      // Its plate's top (the label's top - 2) has reached the strip or the viewport's top: any
      // label the edge would cut sticks instead.
      if (entry.y - 2 < at - 0.5 && entry.bottom > at + 8) {
        // A tall label over a short rest of its subtree takes its one-line form.
        const short = plate.h > plate.short.h && entry.bottom - at < plate.h;
        const h = short ? plate.short.h : plate.h;
        const top = Math.min(at, entry.bottom - h);
        placed.push({ entry, top, h, short });
        if (layout.mode === "compact") stack = top + h;
      }
    }
    const owners = new Set(placed.map((plate) => plate.entry.key));
    // Rows under a plate: `taken` (above, their words covered); a stuck parent's own label in the
    // flow is held the same way (its words covered, the stack past its last line) but stays a plate.
    const taken = new Set<string>();
    const held = new Set<string>();
    const viewBottom = scrollTop + height;
    for (let changed = placed.length > 0; changed;) {
      changed = false;
      for (const plate of placed) {
        const x0 = plate.entry.plate!.x0;
        const x1 = plate.entry.plate!.x1;
        for (const entry of layout.rows) {
          if (taken.has(entry.key) || held.has(entry.key)) continue;
          const y0 = plate.top;
          const y1 = plate.top + plate.h;
          if (entry.y >= y1 || entry.y + entry.h <= y0) continue;
          const under = entry.lines.some(
            (line) =>
              line.top < y1 &&
              line.top + line.lh > y0 &&
              lineLeft(line) < x1 &&
              lineLeft(line) + line.width > x0
          );
          if (!under) continue;
          (owners.has(entry.key) ? held : taken).add(entry.key);
          // The stack reaches the row's bottom: the last plate (compact), its own (wide).
          const reachTo = Math.min(viewBottom, entry.y + entry.h);
          const last = layout.mode === "compact" ? placed.at(-1)! : plate;
          if (reachTo > last.top + last.h) {
            last.h = reachTo - last.top;
            changed = true;
          }
        }
      }
    }
    return { at0, placed, taken, held };
  };
  const classify = (stripTop: boolean, stripBottom: boolean, taken: ReadonlySet<string>) => {
    const top = scrollTop + cover(fadeTop, stripTop);
    const bottom = scrollTop + height - cover(fadeBottom, stripBottom);
    const where = new Map<string, "in" | "above" | "below">();
    let above = 0;
    let below = 0;
    for (const entry of layout.rows) {
      if (!entry.phrase) continue;
      const y = entry.phrase.y;
      // A row under a plate has no readable line: it is above (its label scrolled under the stack).
      const place = taken.has(entry.key) || y < top ? "above" : y > bottom ? "below" : "in";
      where.set(entry.key, place);
      // The bands count connections: a row ends as many as its target holds.
      const weight = entry.row.target?.members.length ?? 1;
      if (place === "above") above += weight;
      else if (place === "below") below += weight;
    }
    const selectedTaken = selectedKey !== null && taken.has(selectedKey);
    const selected: RamoView["selected"] =
      ownY === null ? null : selectedTaken || ownY < top ? "above" : ownY > bottom ? "below" : "in";
    return { top, bottom, where, above, below, selected };
  };
  // Strips only ever turn on (each one only widens what it covers); plates follow the top strip,
  // and what they take is above: the three settle together.
  let stripTop = false;
  let stripBottom = false;
  let plates = platesFor(false);
  let pass = classify(false, false, plates.taken);
  for (let round = 0; round < 4; round += 1) {
    const nextTop: boolean = stripTop || (fadeTop && (pass.above > 0 || pass.selected === "above"));
    const nextBottom: boolean =
      stripBottom || (fadeBottom && (pass.below > 0 || pass.selected === "below"));
    if (nextTop === stripTop && nextBottom === stripBottom) break;
    stripTop = nextTop;
    stripBottom = nextBottom;
    plates = platesFor(stripTop);
    pass = classify(stripTop, stripBottom, plates.taken);
  }
  const at0 = plates.at0;
  const stuck: RamoView["stuck"] = plates.placed.map((plate) => ({
    key: plate.entry.key,
    top: round1(plate.top - scrollTop),
    height: round1(plate.h),
    x0: plate.entry.plate!.x0,
    x1: plate.entry.plate!.x1,
    short: plate.short
  }));
  const reach = Math.max(at0, ...plates.placed.map((plate) => plate.top + plate.h));
  // The taken rows' words outside the plates are covered (the lanes and their ticks stay).
  const covers: RamoView["covers"] = [];
  for (const key of [...plates.taken, ...plates.held]) {
    const entry = layout.byKey.get(key)!;
    const y0 = Math.max(entry.y - 2, scrollTop);
    const y1 = Math.min(entry.y + entry.h + 2, scrollTop + height);
    if (y1 <= y0) continue;
    const words = [
      ...entry.lines,
      ...(entry.phrase
        ? [
            entry.phrase.line,
            ...entry.phrase.lead,
            ...(entry.phrase.suggested ? [entry.phrase.suggested] : [])
          ]
        : []),
      ...(entry.tag ? [entry.tag] : [])
    ];
    // From just right of the parent's spine (its elbow goes too, never a stub), to its last word.
    const elbow = layout.segments.find(
      (segment) =>
        segment.y1 === segment.y2 &&
        Math.abs(segment.y1 - entry.anchor) < 0.6 &&
        Math.abs(segment.x2 - (entry.x + 1)) < 0.6
    );
    const left = Math.min(
      elbow ? elbow.x1 + 1 : entry.x - 2,
      ...words.map((line) => lineLeft(line))
    );
    const right = Math.min(
      layout.arcX - 4,
      Math.max(
        entry.x + 12,
        entry.phrase?.leader?.x2 ?? 0,
        ...words.map((line) => lineLeft(line) + line.width)
      ) + 4
    );
    if (right <= left) continue;
    covers.push({
      x0: round1(left),
      x1: round1(right),
      top: round1(y0 - scrollTop),
      height: round1(y1 - y0)
    });
  }

  // The counts, pinned in the readable part while their trunk crosses it.
  const counts = new Map<string, number>();
  const lo = pass.top - scrollTop + 10;
  const hi = pass.bottom - scrollTop - 10;
  const shown = layout.arcs
    .filter((arc) => {
      if (!arc.count) return false;
      const ys = [arc.port, arc.to, ...arc.ticks];
      return Math.max(...ys) >= pass.top && Math.min(...ys) <= pass.bottom;
    })
    .map((arc) => ({ key: arc.key, y: Math.min(hi, Math.max(lo, arc.count!.y - scrollTop)) }))
    .sort((a, b) => a.y - b.y);
  for (let i = 1; i < shown.length; i += 1)
    shown[i]!.y = Math.max(shown[i]!.y, shown[i - 1]!.y + countGap);
  for (let i = shown.length - 1; i >= 0; i -= 1) {
    const limit = i === shown.length - 1 ? hi : shown[i + 1]!.y - countGap;
    shown[i]!.y = Math.min(shown[i]!.y, limit);
  }
  for (const each of shown) counts.set(each.key, round1(each.y));

  return {
    stuck,
    covers,
    stuckHeight: Math.max(0, reach - at0),
    fadeTop,
    fadeBottom,
    strip: { top: stripTop, bottom: stripBottom },
    readable: { top: pass.top - scrollTop, bottom: pass.bottom - scrollTop },
    where: pass.where,
    above: pass.above,
    below: pass.below,
    selected: pass.selected,
    counts
  };
}

/**
 * The focus ring's box (round 4 item 7): the selected row rings its band, a "+N notas ›" row its
 * link (the words, 3 px each side), any other row its hit box. The ring reaches 4 px outside the
 * box (a 2 px gap, a 2 px stroke), so a box kept 8 px from the selected row's fill leaves at
 * least 4 px of sheet between the ring and the fill.
 */
export function ramoRingBox(
  layout: RamoLayout,
  entry: RamoLayoutRow,
  selectedKey: string | null
): { x: number; y: number; w: number; h: number } {
  if (entry.band) return { ...entry.band };
  const link = entry.row.kind === "more" ? entry.lines[0] : undefined;
  const own = link
    ? {
        x: (link.anchor === "start" ? link.x : link.x - link.width) - 3,
        y: link.top + 2,
        w: link.width + 6,
        h: link.lh - 4
      }
    : entry.hit;
  let { y, h } = own;
  const { x, w } = own;
  const band = selectedKey !== null ? layout.byKey.get(selectedKey)?.band : undefined;
  if (band) {
    const clear = 8;
    const bandBottom = band.y + band.h;
    if (y < band.y && y + h + clear > band.y) h = Math.max(8, band.y - clear - y);
    else if (y + h > bandBottom && y - clear < bandBottom) {
      const next = bandBottom + clear;
      h = Math.max(8, y + h - next);
      y = next;
    }
  }
  return { x, y, w, h };
}

/**
 * Which of a trunk's row marks are drawn in a view (round 4b): a tick, and the end's run and dot,
 * only for a row counted in view. A row under a plate or a strip is not readable, so nothing
 * reaches it; its lane just passes (the end's lane stops at its row's height).
 */
export function arcMarksInView(
  arc: Pick<RamoArc, "rows" | "ticks">,
  where: ReadonlyMap<string, "in" | "above" | "below">
): { ticks: boolean[]; end: boolean } {
  return {
    ticks: arc.ticks.map((_, index) => where.get(arc.rows[index]!) === "in"),
    end: where.get(arc.rows.at(-1)!) === "in"
  };
}

/** The scroll that brings a row into the viewport's readable part (a third from its top). */
export function scrollToRow(layout: RamoLayout, key: string, height: number): number {
  const entry = layout.byKey.get(key);
  if (!entry) return 0;
  const max = Math.max(0, layout.height - height);
  return Math.round(Math.min(max, Math.max(0, entry.y - height / 3)));
}
