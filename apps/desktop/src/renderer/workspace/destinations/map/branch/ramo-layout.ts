import type { Translator } from "@app/i18n";

import {
  countPhrase,
  measureMargin,
  round1,
  wrapText,
  wrapTextBalanced,
  type MeasureText,
  type VizFont
} from "../../../../components/viz";
import {
  listedBefore,
  plainPhrase,
  ramoPhrase,
  restText,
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
 *   many as it needs, never cut.
 * - **The phrase sits on the row's last line**, right-aligned to the phrase edge, its glyph 4 px
 *   before it; when the line leaves it less than 22 px it takes a line of its own under the row;
 *   "sugerida" stands on the line above the phrase, never beside it.
 * - **Arcs nest** (frame, item 7): ports 4 px apart on the selected row, on each side the nearest
 *   target on the outermost port; bulge min(40, 10 + 0.12·Δy), then per side each at least `fan`
 *   more than the next nearer one, the farthest held under `bulgeCap` so every arc stays inside the
 *   figure. More than `arcsMax` targets merge per kind and side into one arc with a count.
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
  /** Per side, each bulge at least this much more than the next nearer one. */
  fan: 7,
  /** The largest bulge: its peak (0.75 of it) stays 10 px inside the figure. */
  bulgeCap: 64,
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
  note: { family: "ui", size: 12, weight: 400 },
  noteSelected: { family: "ui", size: 12, weight: 550 },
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
  to: number;
  bulge: number;
  /** The rows the arc stands for (merged: more than one). */
  rows: string[];
  d: string;
  /**
   * "×3" on a merged arc: beside its peak, on a plate (`w` wide, 16 high, centred on `y`), held
   * inside the frame and at least `countGap` from another count (the count rule).
   */
  count: { text: string; x: number; y: number; w: number } | null;
}

export interface RamoHead {
  text: string;
  x: number;
  anchor: "start" | "end";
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
export function wideFits(width: number, levels: number): boolean {
  return wideExtra(width, levels) >= 0;
}

function wideExtra(width: number, levels: number): number {
  return (
    width - g.arcRight - g.phraseGap - g.noteText - g.notesTextMin - g.inset - levels * g.pitch
  );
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

function columnsOf(width: number, levels: number): Columns {
  const arcX = width - g.arcRight;
  const wordRight = arcX - g.phraseGap;
  if (wideFits(width, levels)) {
    const extra = Math.min(g.firstExtra, wideExtra(width, levels));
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
  const cols = columnsOf(width, model.levels);
  const compact = cols.mode === "compact";
  const locale = t.locale;
  const tag = t("map.ramo.thisNote");
  const suggestedWord = t("map.ramo.suggested");
  const sugW = boxed(measure, suggestedWord, ramoFonts.meta);
  const tagW = boxed(measure, tag, ramoFonts.phrase);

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

  /**
   * The phrase of a target row placed against its text lines (relative tops): on the last line
   * when it leaves the phrase `phraseClear`, else on a line of its own; "sugerida" on the line
   * above. Returns the phrase and the height the row grows to.
   */
  const placePhrase = (
    row: RamoRow,
    lines: RamoLine[],
    h: number
  ): { phrase: RamoPhrase; h: number } => {
    const target = row.target!;
    const mixed = target.kind === "mixed";
    const runs = phraseTextRuns(ramoPhrase(t, target, compact), mixed);
    const text = plainPhrase(runs);
    const drawn = measured(measure, text, ramoFonts.phrase);
    const room = boxed(measure, text, ramoFonts.phrase);
    const x0 = cols.wordRight - room;
    const ends = lines.map((line) => line.x + line.width * measureMargin);
    const lastFits = (index: number) => ends[index]! <= x0 - g.phraseClear;
    const aboveFits = (index: number) =>
      !target.suggested || (index >= 1 && ends[index - 1]! <= cols.wordRight - sugW - 16);
    let lineIndex = lines.length - 1;
    let top: number;
    let lh: number;
    let grow = h;
    let sugTop: number | null = null;
    if (lines.length > 0 && lastFits(lineIndex) && aboveFits(lineIndex)) {
      top = lines[lineIndex]!.top;
      lh = lines[lineIndex]!.lh;
      if (target.suggested)
        sugTop = lines[lineIndex - 1]!.top + (lines[lineIndex - 1]!.lh - 16) / 2;
    } else {
      // A line of its own under the row (the record's second-line form, 26 px under a row's top).
      const lastEnd = ends.at(-1) ?? 0;
      let next = h;
      if (target.suggested && lastEnd > cols.wordRight - sugW - 16) {
        sugTop = next;
        next += 16;
      } else if (target.suggested) sugTop = lines.at(-1)!.top + (lines.at(-1)!.lh - 16) / 2;
      top = next;
      lh = 16;
      grow = next + 16;
      lineIndex = -1;
    }
    const y = top + lh / 2;
    const textEnd = lineIndex >= 0 ? ends[lineIndex]! : null;
    const leaderX1 = textEnd !== null ? textEnd + 8 : textX(row);
    const leaderX2 = x0 - g.phraseClear;
    const phrase: RamoPhrase = {
      kind: target.kind,
      line: {
        x: cols.wordRight,
        top: top + (lh - 16) / 2,
        lh: 16,
        anchor: "end",
        runs,
        width: drawn
      },
      glyph: mixed ? null : { x: round1(cols.wordRight - drawn - 16), y: round1(y - 6) },
      suggested:
        target.suggested && sugTop !== null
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
        leaderX2 - leaderX1 >= g.leaderMin
          ? { x1: round1(leaderX1), x2: round1(leaderX2), y: round1(y) }
          : null,
      y,
      dashed: target.suggested
    };
    return { phrase, h: grow };
  };

  const measureRow = (row: RamoRow, index: number, siblings: readonly RamoRow[]): Measured => {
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
      const text = restText(t, row, model, listedBefore(siblings, index));
      const more = row.kind === "more";
      const lh = more ? 16 : 20;
      return {
        ...base,
        h: lh,
        anchor: lh / 2,
        box: more ? null : { x, cy: 10 },
        lines: [
          {
            x: tx,
            top: 0,
            lh,
            anchor: "start",
            runs: [{ text, font: ramoFonts.meta, tone: "secondary" }],
            width: measured(measure, text, ramoFonts.meta)
          }
        ]
      };
    }
    if (row.kind === "note") {
      const font = row.selected ? ramoFonts.noteSelected : ramoFonts.note;
      const full = cols.wordRight - tx;
      let reserve = 0;
      if (row.selected) reserve = tagW + 18;
      else if (row.target) {
        const text = plainPhrase(ramoPhrase(t, row.target, compact));
        reserve = boxed(measure, text, ramoFonts.phrase) + g.phraseClear;
      }
      const maxLines = row.selected
        ? undefined
        : (compact ? 3 : 2) + (row.target?.suggested ? 1 : 0);
      const wrapped = wrapTextBalanced(row.title, full, {
        measure: (text, f) => measure(text, f) * measureMargin,
        font,
        locale,
        ...(maxLines === undefined ? {} : { maxLines }),
        lastLineReserve: Math.min(reserve, full * 0.6)
      });
      const lines: RamoLine[] = wrapped.lines.map((text, i) => ({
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
      } else if (row.target) {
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
      const wrapped = wrapText(row.title, cols.nameWidth(row.level), {
        measure: (text, f) => measure(text, f) * measureMargin,
        font,
        locale,
        maxLines: 3
      });
      const lines: RamoLine[] = wrapped.lines.map((text, i) => ({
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
        top: wrapped.lines.length * 19.5,
        lh: 16,
        anchor: "start",
        runs: [{ text: count, font: ramoFonts.meta, tone: "tertiary" }],
        width: countW
      });
      return {
        ...base,
        h: wrapped.lines.length * 19.5 + 16,
        anchor: 9.75,
        lines,
        chevron: { ...chevron, cy: 9.75 },
        port: Math.max(nameRight, tx + countW) + 4,
        cut: wrapped.cut
      };
    }
    // A collapsed topic (or a compact open parent of topics): name and count on one line, the
    // name wrapping to two lines when the line cannot hold it.
    const full = cols.wordRight - tx;
    const phraseText = row.target ? plainPhrase(ramoPhrase(t, row.target, compact)) : "";
    const reserve = row.target ? boxed(measure, phraseText, ramoFonts.phrase) + g.phraseClear : 0;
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
    if (oneLine <= full - reserve || (oneLine <= full && row.target === null)) {
      lines = [lineOf(row.title, 0, 20, true)];
    } else if (oneLine <= full) {
      // The line holds name and count but not the phrase: the phrase takes its own line.
      lines = [lineOf(row.title, 0, 20, true)];
    } else {
      const wrapped = wrapText(row.title, full, {
        measure: (text, f) => measure(text, f) * measureMargin,
        font,
        locale,
        maxLines: 2,
        lastLineReserve: countRoom
      });
      cut = wrapped.cut;
      lines = wrapped.lines.map((text, i) =>
        lineOf(
          text,
          i * 19.5,
          i === 0 && wrapped.lines.length === 1 ? 20 : 19.5,
          i === wrapped.lines.length - 1
        )
      );
    }
    let h = lines.length === 1 ? 20 : lines.length * 19.5;
    let phrase: RamoPhrase | null = null;
    if (row.target) {
      const placed = placePhrase(row, lines, h);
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
      phrase,
      port: nameRight + 4,
      cut
    };
  };

  // ---- stack (content coordinates) ----
  const out: RamoLayoutRow[] = [];
  const byKey = new Map<string, RamoLayoutRow>();
  const gap = (prev: RamoRow, cur: RamoRow) =>
    prev.open && prev.children.length > 0
      ? 12
      : (cur.open && cur.children.length > 0) || cur.kind === "note" || cur.kind === "more"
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
      bottom: 0
    };
    out.push(entry);
    byKey.set(row.key, entry);
    const kids = row.children;
    let top = y;
    let childY = y;
    if (row.open && kids.length > 0) {
      const measuredKids = kids.map((kid, index) => measureRow(kid, index, kids));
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
    y = place(row, measureRow(row, index, model.rows), y);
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
        y: entry.phrase!.y
      })),
      sy,
      cols.arcX,
      locale
    );
    if (arcs.length > 0) {
      const ys = arcs.map((arc) => arc.port);
      ports = { y1: Math.min(...ys), y2: Math.max(...ys), y: sy };
    }
  }

  const heads: RamoHead[] = [];
  if (compact)
    heads.push({ text: input.head(model.rootDepth + 1), x: cols.col(1) + 22, anchor: "start" });
  else
    for (let level = 1; level <= model.levels; level += 1)
      heads.push({
        text: input.head(model.rootDepth + level),
        x: cols.col(level) + 22,
        anchor: "start"
      });
  heads.push({ text: t("map.ramo.columns.notes"), x: cols.notesX + g.noteText, anchor: "start" });
  heads.push({ text: t("map.ramo.columns.connections"), x: width - 10, anchor: "end" });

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
  dashed: boolean;
  y: number;
}

/**
 * The arcs from the selected row (at `sy`) to the rows that end connections (the nesting rule):
 * more than `arcsMax` ends merge per kind and side into one arc to the nearest of them, with a
 * count; ports 4 px apart, on each side the nearest target on the outermost port; bulges per side
 * at least `fan` apart, the farthest held at `bulgeCap`.
 */
export function layoutArcs(
  ends: readonly ArcEnd[],
  sy: number,
  arcX: number,
  locale = "pt-BR"
): RamoArc[] {
  type Group = { kind: RamoTargetKind; dashed: boolean; y: number; rows: string[]; key: string };
  let groups: Group[] = ends.map((end) => ({
    kind: end.kind,
    dashed: end.dashed,
    y: end.y,
    rows: [end.key],
    key: end.key
  }));
  if (groups.length > g.arcsMax) {
    const merged = new Map<string, Group>();
    for (const end of ends) {
      const side = end.y < sy ? "above" : "below";
      const id = `${side}:${end.kind}`;
      const group = merged.get(id);
      if (!group)
        merged.set(id, {
          kind: end.kind,
          dashed: end.dashed,
          y: end.y,
          rows: [end.key],
          key: end.key
        });
      else {
        group.rows.push(end.key);
        // Dashed only when every row is a suggestion; the arc ends at the nearest row.
        group.dashed = group.dashed && end.dashed;
        if (Math.abs(end.y - sy) < Math.abs(group.y - sy)) {
          group.y = end.y;
          group.key = end.key;
        }
      }
    }
    groups = [...merged.values()];
  }
  const n = groups.length;
  if (n === 0) return [];
  const span = g.portGap * (n - 1);
  const above = groups.filter((group) => group.y < sy).sort((a, b) => b.y - a.y);
  const below = groups.filter((group) => group.y >= sy).sort((a, b) => b.y - a.y);
  const slot = new Map<Group, number>();
  [...above, ...below].forEach((group, index) => slot.set(group, index));
  const portOf = (group: Group) => sy - span / 2 + slot.get(group)! * g.portGap;
  const bulge = new Map<Group, number>();
  for (const side of [above, below]) {
    const byDistance = [...side].sort(
      (a, b) => Math.abs(a.y - sy) - Math.abs(b.y - sy) || a.y - b.y
    );
    const fanned = (base: (group: Group) => number): number[] => {
      const values: number[] = [];
      byDistance.forEach((group, j) => {
        let value = base(group);
        if (j > 0) value = Math.max(value, values[j - 1]! + g.fan);
        // The nesting rule: each arc runs outside every nearer one (no crossing).
        for (let i = 0; i < j; i += 1)
          value = Math.max(
            value,
            enclosingBulge(
              { port: portOf(byDistance[i]!), to: byDistance[i]!.y, bulge: values[i]! },
              { port: portOf(group), to: group.y }
            )
          );
        values.push(value);
      });
      return values;
    };
    let values = fanned((group) => Math.min(40, 10 + 0.12 * Math.abs(group.y - portOf(group))));
    // Over the cap, the bulges start from the least one instead of growing with the distance;
    // still over, the side scales down as one (x is linear in the bulge, so nesting holds).
    if (values.length > 0 && values.at(-1)! > g.bulgeCap) values = fanned(() => g.fan + 1);
    const scale =
      values.length > 0 && values.at(-1)! > g.bulgeCap ? g.bulgeCap / values.at(-1)! : 1;
    byDistance.forEach((group, index) => bulge.set(group, values[index]! * scale));
  }
  const arcs = groups
    .map((group): RamoArc => {
      const py = round1(portOf(group));
      const b = round1(bulge.get(group)!);
      const to = round1(group.y);
      const merged = group.rows.length > 1;
      return {
        key: group.key,
        kind: group.kind,
        dashed: group.dashed,
        port: py,
        to,
        bulge: b,
        rows: group.rows,
        d: `M${round1(arcX)} ${py}C${round1(arcX + b)} ${py} ${round1(arcX + b)} ${to} ${round1(arcX)} ${to}`,
        count: merged
          ? {
              text: `×${new Intl.NumberFormat(locale).format(group.rows.length)}`,
              x: round1(arcX + b * 0.75 + 4),
              y: round1((py + to) / 2),
              w: countWidth(group.rows.length, locale)
            }
          : null
      };
    })
    .sort((a, b) => a.to - b.to);
  placeCounts(arcs, arcX + g.arcRight);
  return arcs;
}

/**
 * The room an outer arc keeps, across, from a nearer one it runs around (near the ports the two
 * also stand `portGap` apart vertically).
 */
const arcClear = 1;

/**
 * The least bulge that takes an arc from `outer.port` to `outer.to` around `inner` (both leave the
 * gutter at the same x): at every height the inner arc reaches, the outer one is `arcClear` further
 * out. An arc's x is linear in its bulge, so the bound is a maximum over the inner arc's points.
 */
function enclosingBulge(
  inner: { port: number; to: number; bulge: number },
  outer: { port: number; to: number }
): number {
  const ease = (s: number) => 3 * s * s - 2 * s * s * s;
  const span = outer.to - outer.port;
  let need = 0;
  for (let k = 1; k < 24; k += 1) {
    const s = k / 24;
    const x = inner.bulge * 3 * s * (1 - s);
    const y = inner.port + (inner.to - inner.port) * ease(s);
    const f = span === 0 ? -1 : (y - outer.port) / span;
    if (f <= 0 || f >= 1) continue;
    let lo = 0;
    let hi = 1;
    for (let step = 0; step < 32; step += 1) {
      const mid = (lo + hi) / 2;
      if (ease(mid) < f) lo = mid;
      else hi = mid;
    }
    const t = (lo + hi) / 2;
    need = Math.max(need, (x + arcClear) / (3 * t * (1 - t)));
  }
  return need;
}

/** Vertical room between two counts' centres whose plates share columns. */
export const countGap = 16;

/** A count's plate width: "×" and the digits at 12 px (tabular), with 2 px each side. */
function countWidth(count: number, locale: string): number {
  return 7.5 * (1 + new Intl.NumberFormat(locale).format(count).length) + 4;
}

/**
 * The count rule: a merged arc's count sits right of its peak, pulled left to stay inside the
 * frame (`right`), and lower when it would touch a count above it (`countGap`).
 */
function placeCounts(arcs: readonly RamoArc[], right: number) {
  const placed: NonNullable<RamoArc["count"]>[] = [];
  const counts = arcs
    .map((arc) => arc.count)
    .filter((count): count is NonNullable<RamoArc["count"]> => count !== null)
    .sort((a, b) => a.y - b.y || a.x - b.x);
  for (const count of counts) {
    count.x = round1(Math.min(count.x, right - count.w - 2));
    for (const other of placed)
      if (
        count.x < other.x + other.w + 2 &&
        other.x < count.x + count.w + 2 &&
        count.y - other.y < countGap
      )
        count.y = round1(other.y + countGap);
    placed.push(count);
  }
}

/** A point of a cubic arc at parameter `s` (for the tests' crossing and frame checks). */
export function arcPoint(arc: RamoArc, arcX: number, s: number): { x: number; y: number } {
  const u = 1 - s;
  const x =
    u * u * u * arcX +
    3 * u * u * s * (arcX + arc.bulge) +
    3 * u * s * s * (arcX + arc.bulge) +
    s * s * s * arcX;
  const y =
    u * u * u * arc.port + 3 * u * u * s * arc.port + 3 * u * s * s * arc.to + s * s * s * arc.to;
  return { x, y };
}

// ---------------------------------------------------------------------------------------------
// The view at a scroll position

export interface RamoView {
  /** Open parents whose label scrolled away while a child is still in view, stuck under the heads. */
  stuck: { key: string; top: number }[];
  /** The height the stuck parents take under the heads. */
  stuckHeight: number;
  /** The fade bands: content above and below the viewport. */
  fadeTop: boolean;
  fadeBottom: boolean;
  /** Where each target row is: in view, above or below. */
  where: Map<string, "in" | "above" | "below">;
  above: number;
  below: number;
  /** Where the selected row is (null: none). */
  selected: "in" | "above" | "below" | null;
}

/** The fade band's height at a scroll edge (frame, item 4). */
export const ramoFade = 24;

/**
 * What a viewport of `height` px at `scrollTop` shows (frame items 4-6): the rows' places are the
 * layout's; only which rows stick and which ends are out of view change with the scroll.
 */
export function ramoView(
  layout: RamoLayout,
  scrollTop: number,
  height: number,
  selectedKey: string | null
): RamoView {
  const fadeTop = scrollTop > 0.5;
  const fadeBottom = scrollTop + height < layout.height - 0.5;
  const top = scrollTop + (fadeTop ? ramoFade : 0);
  const stuck: { key: string; top: number }[] = [];
  let stackBottom = top;
  for (const entry of layout.rows) {
    const row = entry.row;
    if (row.kind !== "topic" || !row.open || row.children.length === 0) continue;
    // The label scrolled above the band while some of its children are still below it.
    const at = layout.mode === "compact" ? stackBottom : top;
    if (entry.y < at - 0.5 && entry.bottom - entry.h > at) {
      stuck.push({ key: entry.key, top: at - scrollTop });
      if (layout.mode === "compact") stackBottom = at + 20 + 2;
      else stackBottom = Math.max(stackBottom, at + Math.min(entry.h, 20 + 19.5));
    }
  }
  const visibleTop = Math.max(top, stackBottom);
  const visibleBottom = scrollTop + height - (fadeBottom ? ramoFade : 0);
  const where = new Map<string, "in" | "above" | "below">();
  let above = 0;
  let below = 0;
  for (const entry of layout.rows) {
    if (!entry.phrase) continue;
    const y = entry.phrase.y;
    const place = y < visibleTop ? "above" : y > visibleBottom ? "below" : "in";
    where.set(entry.key, place);
    if (place === "above") above += 1;
    else if (place === "below") below += 1;
  }
  let selected: RamoView["selected"] = null;
  const own = selectedKey ? layout.byKey.get(selectedKey) : undefined;
  if (own) {
    const y = own.tag ? own.tag.top + 8 : own.anchor;
    selected = y < visibleTop ? "above" : y > visibleBottom ? "below" : "in";
  }
  return {
    stuck,
    stuckHeight: Math.max(0, stackBottom - top),
    fadeTop,
    fadeBottom,
    where,
    above,
    below,
    selected
  };
}

/** The scroll that brings a row into the viewport's readable part (a third from its top). */
export function scrollToRow(layout: RamoLayout, key: string, height: number): number {
  const entry = layout.byKey.get(key);
  if (!entry) return 0;
  const max = Math.max(0, layout.height - height);
  return Math.round(Math.min(max, Math.max(0, entry.y - height / 3)));
}
