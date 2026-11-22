import { delta as deltaScale } from "../scales";
import type { MeasureText, VizFont } from "../font-metrics";
import { measureMargin } from "../font-metrics";
import {
  fitText,
  LabelBoard,
  round1,
  wrapTextBalanced,
  type Box,
  type FittedText,
  type TextSpec
} from "../label-board";
import { ribbonsAt, type AlluvialBlock, type AlluvialModel } from "./alluvial-model";

/**
 * The alluvial's geometry (F6 T215, design §5.5, round 3's geometry): one scale `k` for both sides,
 * 14 px rails, the ribbons as cubic links between them, moved ribbons drawn last; the "Antes" names
 * in a column of their own (balanced, two lines at most), the "Depois" labels beside theirs; on the
 * right a label's second line is its count and its change (a bar from a zero tick, 4 px per note
 * while the longest bar fits, and the signed number), its third the provenance. Pure: the same
 * input gives the same output, to the tenth of a pixel (A7).
 *
 * Round 2: every label stands centred on its block; where labels need more room than the blocks,
 * the gaps between blocks grow (the scale stays one and true), so no label drifts from its block
 * and no leader hooks across. The provenance prints only beside a block of 30 px or more.
 *
 * Three forms by the width the host gives, never one drawn smaller than it is (the chart re-flows
 * instead):
 *   - `full` (≥ 720 px): the record's geometry; the ribbons take what the label columns leave, and
 *     the right labels' slack in their column too.
 *   - `compact` (≥ 440 px): two-line names with the count on their last line; no Δ column and no
 *     provenance (the table has both), so the drawing and its key fit the Inbox's first screen.
 *   - `mini` (narrower: a 300 px inspector): blocks and ribbons only, no label, a thumbnail of the
 *     chart beside its full-window button, its table holding the words (design §5.5, "no chart at
 *     304 px": the drawing with words opens in the window).
 * Every label goes through the LabelBoard: fitted there (`fitText`), registered with the ribbons as
 * a zone and the rails, bars and leaders as marks and lines, and audited (`defects`: none expected).
 */

export type AlluvialForm = "full" | "compact" | "mini";

/** The widths and steps of the record (gen-diff.mjs round 3), in CSS px. */
export const alluvialGeometry = {
  fullFrom: 720,
  compactFrom: 440,
  /** The "Antes" names column in the full form. */
  leftColumn: 200,
  /** Between a left label's end and its rail; between a right rail and its label. */
  labelGap: 10,
  rail: 14,
  rightGap: 14,
  /** The record's ribbon length; the full form never draws shorter ones. */
  ribbonMin: 200,
  ribbonRecord: 348,
  /** The right column of the full form: at least the record's, at most this. */
  rightMin: 296,
  rightMax: 420,
  blockGap: 12,
  labelSpacing: 6,
  lineHeight: 16,
  headHeight: 16,
  headGap: 8,
  /** A topic name takes up to this many lines before it would be cut (a name of 120 characters). */
  nameLinesMost: 8,
  /** Labels may stand this far past the plot's ends (the record's relaxation). */
  overhang: 8,
  /** The plot's least height per form. */
  minPlot: { full: 360, compact: 200, mini: 132 },
  /** Δ: px per note while the longest bar is at most `deltaMaxBar`. */
  deltaUnit: 4,
  deltaMaxBar: 56,
  /** A drawn block or ribbon end is never thinner than this (its scale height may be). */
  minDrawn: 2,
  hitMin: 24
} as const;

export const alluvialFonts = {
  nameLeft: { family: "ui", size: 13, weight: 500 },
  nameRight: { family: "ui", size: 13, weight: 550 },
  meta: { family: "ui", size: 12, weight: 400 },
  head: { family: "ui", size: 12, weight: 550 },
  number: { family: "ui", size: 12, weight: 550 }
} as const satisfies Readonly<Record<string, VizFont>>;

/** The words of one block, made by the caller (`alluvial-copy.ts`). */
export interface AlluvialBlockText {
  name: string;
  /** "46 notas", "21 notas · sai". */
  meta: string;
  /** The compact form's tail after the name: "46", "21 · sai", "9 · novo". */
  short: string;
  /** "novo", "renomeado", "movido", or null. */
  tag: string | null;
  /** The provenance forms, most detailed first (the right side, full form only). */
  provenance: readonly string[];
  /** The signed change as printed ("+9", "−6", "0"), or null for no change column. */
  delta: string | null;
}

export interface AlluvialTexts {
  heads: { before: string; after: string; delta: string };
  blocks: ReadonlyMap<string, AlluvialBlockText>;
}

export interface AlluvialLayoutInput {
  model: AlluvialModel;
  width: number;
  measure: MeasureText;
  locale: string;
  text: AlluvialTexts;
  /** The plot height the host offers (the full window); the natural height is the floor. */
  plotHeight?: number;
}

export interface LaidRun {
  text: string;
  font: VizFont;
  /** The token it is drawn in. */
  ink: string;
}

/** One line of text: `x` is where `anchor` puts it, `top` its line box's top. */
export interface LaidLine {
  x: number;
  top: number;
  anchor: "start" | "end" | "middle";
  runs: LaidRun[];
  /** The measured width (no margin). */
  width: number;
}

export interface LaidDelta {
  /** The zero tick, from `y0` to `y1` at `x`; none on a row with no change. */
  tick: { x: number; y0: number; y1: number } | null;
  bar: { x: number; y: number; width: number; height: number; token: string } | null;
  number: LaidLine;
}

export interface LaidBlock {
  key: string;
  side: AlluvialBlock["side"];
  kind: AlluvialBlock["kind"];
  /** The rail. */
  x: number;
  y: number;
  width: number;
  /** The scale height (`notes × k`). */
  height: number;
  /** The drawn height (never under `minDrawn`). */
  drawn: number;
  lines: LaidLine[];
  /** The label's box (with the board's margin), or null in the mini form. */
  labelBox: Box | null;
  /** The text was cut (a topic name wider than its lines; the whole name is on hover and focus). */
  cut: boolean;
  /** The elbow leader's path, when the label left its block's centre. */
  leader: string | null;
  delta: LaidDelta | null;
  /** Where the pointer reaches the block: its label and its rail, each ≥24 px tall. */
  hits: Box[];
  /** Around the rail and the label: the focus ring's and the selection's shape. */
  ring: Box;
}

export interface LaidRibbon {
  key: string;
  kind: "moved" | "stay" | "path";
  from: string;
  to: string;
  notes: number;
  d: string;
  /** The two dashed edges of a "path" ribbon (stays in a renamed or moved topic). */
  edges: string | null;
  /** Its two curves alone, never the ends on the rails: the lit ribbon's strong edge. */
  outline: string;
}

export interface AlluvialLayout {
  form: AlluvialForm;
  width: number;
  height: number;
  plotTop: number;
  plotBottom: number;
  /** Notes to px: the one scale of both sides. */
  k: number;
  heads: LaidLine[];
  blocks: LaidBlock[];
  /** Stay ribbons first, the moved ones last (drawn over). */
  ribbons: LaidRibbon[];
  /** The x of the zero tick and the px per note of the Δ bars (null without a change column). */
  deltaAxis: { x: number; unit: number } | null;
  /** The keyboard's order: "Antes" top to bottom, then "Depois". */
  order: string[];
  /** The LabelBoard's audit: overlaps between labels, marks, the ribbons and lines. Empty. */
  defects: string[];
}

const r = round1;

/** The form a width takes. */
export function alluvialForm(width: number): AlluvialForm {
  if (width >= alluvialGeometry.fullFrom) return "full";
  if (width >= alluvialGeometry.compactFrom) return "compact";
  return "mini";
}

interface Columns {
  leftColumn: number;
  rightColumn: number;
  /** Left rail's x, right rail's x, the right labels' x. */
  leftRail: number;
  rightRail: number;
  rightLabel: number;
  rail: number;
}

function columnsOf(form: AlluvialForm, width: number): Columns {
  const g = alluvialGeometry;
  if (form === "mini") {
    const rail = 8;
    return {
      leftColumn: 0,
      rightColumn: 0,
      leftRail: 0,
      rightRail: width - rail,
      rightLabel: width,
      rail
    };
  }
  const fixed = g.labelGap + g.rail + g.rail + g.rightGap;
  let leftColumn: number;
  let rightColumn: number;
  if (form === "full") {
    leftColumn = g.leftColumn;
    rightColumn = Math.min(
      g.rightMax,
      Math.max(g.rightMin, width - leftColumn - fixed - g.ribbonRecord)
    );
  } else {
    leftColumn = Math.round(Math.min(200, Math.max(132, width * 0.27)));
    rightColumn = Math.round(Math.min(260, Math.max(190, width * 0.38)));
  }
  const leftRail = leftColumn + g.labelGap;
  const ribbon = width - leftColumn - fixed - rightColumn;
  const rightRail = leftRail + g.rail + ribbon;
  return {
    leftColumn,
    rightColumn,
    leftRail,
    rightRail,
    rightLabel: rightRail + g.rail + g.rightGap,
    rail: g.rail
  };
}

const lineWidth = (runs: readonly LaidRun[], measure: MeasureText) =>
  runs.reduce((sum, run) => sum + measure(run.text, run.font), 0);

interface Label {
  block: AlluvialBlock;
  /** Lines relative to the label's top. */
  lines: { dy: number; runs: LaidRun[]; width: number }[];
  height: number;
  cut: boolean;
  /** The line (relative) that carries the Δ, on the right. */
  deltaLine: number | null;
}

function nameSpec(text: string, font: VizFont, maxLines: number, width: number, tail?: LaidRun) {
  const spec: TextSpec = {
    text,
    font,
    lineHeight: alluvialGeometry.lineHeight,
    maxLines,
    maxWidth: width,
    balanced: true,
    breakLongWords: true,
    ...(tail
      ? { tail: [{ text: tail.text, font: tail.font, role: "meta" as const, ink: tail.ink }] }
      : {})
  };
  return spec;
}

function fitted(
  text: string,
  font: VizFont,
  maxLines: number,
  width: number,
  measure: MeasureText,
  locale: string,
  ink: string,
  tail?: LaidRun
): { lines: { runs: LaidRun[]; width: number }[]; cut: boolean } {
  const fit: FittedText | null = fitText(
    nameSpec(text, font, maxLines, width, tail),
    width,
    measure,
    locale
  );
  if (!fit) {
    // Not even one grapheme fits: the name alone, as it is (never reached at these widths).
    return { lines: [{ runs: [{ text, font, ink }], width: measure(text, font) }], cut: false };
  }
  return {
    cut: fit.cut,
    lines: fit.lines.map((line) => {
      const runs = line.runs.map((run) => ({
        text: run.text,
        font: run.font,
        ink: run.role === "name" ? ink : (run.ink ?? ink)
      }));
      // The width as drawn, every run of the line measured (the tail included): the label's box,
      // the full form's spread and the frame check all read it (round 3, item 7).
      return { width: Math.max(line.width, lineWidth(runs, measure)), runs };
    })
  };
}

/** Lays the alluvial out at `width`. */
export function layoutAlluvial(input: AlluvialLayoutInput): AlluvialLayout {
  const { model, measure, locale, text } = input;
  const g = alluvialGeometry;
  const width = Math.max(1, Math.round(input.width));
  const form = alluvialForm(width);
  const cols = columnsOf(form, width);
  const labelled = form !== "mini";
  const fonts = alluvialFonts;

  // Labels first: their heights set the gaps between the blocks, never the scale.
  const textOf = (block: AlluvialBlock): AlluvialBlockText =>
    text.blocks.get(block.key) ?? {
      name: block.name,
      meta: "",
      short: "",
      tag: null,
      provenance: [],
      delta: null
    };
  const compact = form === "compact";
  /**
   * A name fitted to its column, in two lines, or more where two would cut it: no topic name ends
   * in "…" in the drawing (round 3, item 4). When a long word with its tail still spans past the
   * column (a name with no space), fitted again narrower by what it overflowed, so no label leaves
   * its column (A4).
   */
  const fitName = (
    words: string,
    font: VizFont,
    fewest: number,
    column: number,
    ink: string,
    tail?: LaidRun
  ) => {
    const fit = (maxLines: number) => {
      let room = column;
      let name = fitted(words, font, maxLines, room, measure, locale, ink, tail);
      for (let pass = 0; pass < 3; pass += 1) {
        // As the label's box reads it: the drawn width with the measuring margin.
        const widest = Math.max(...name.lines.map((line) => line.width)) * measureMargin;
        if (widest <= column + 0.5) break;
        room = Math.max(24, room - (widest - column) - 2);
        name = fitted(words, font, maxLines, room, measure, locale, ink, tail);
      }
      return name;
    };
    let name = fit(fewest);
    for (let lines = fewest + 1; name.cut && lines <= g.nameLinesMost; lines += 1)
      name = fit(lines);
    return name.cut ? hardWrap(words, font, column, ink, tail) : name;
  };
  /**
   * A name the wrap still cuts holds a word wider than its column (a title with no space): it is
   * broken between graphemes, line by line, and the tail closes its last line (or a line of its own
   * with the name's last graphemes), so the whole name is drawn and nothing ends in "…".
   */
  const hardWrap = (
    words: string,
    font: VizFont,
    column: number,
    ink: string,
    tail?: LaidRun
  ): { lines: { runs: LaidRun[]; width: number }[]; cut: boolean } => {
    const graphemes = [
      ...new Intl.Segmenter(locale, { granularity: "grapheme" }).segment(words.trim())
    ].map((part) => part.segment);
    const room = column / measureMargin;
    const rows: string[] = [];
    let current = "";
    for (const grapheme of graphemes) {
      const candidate = current + grapheme;
      if (current === "" || measure(candidate, font) <= room) current = candidate;
      else {
        rows.push(current.trimEnd());
        current = grapheme.trimStart();
      }
    }
    if (current) rows.push(current);
    const tailWidth = tail ? measure(tail.text, tail.font) : 0;
    if (tail && rows.length > 0 && measure(rows.at(-1)!, font) + tailWidth > room) {
      const last = [...rows.pop()!];
      const moved: string[] = [];
      while (last.length > 1 && measure(moved.join(""), font) + tailWidth <= room)
        moved.unshift(last.pop()!);
      if (measure(moved.join(""), font) + tailWidth > room && moved.length > 1)
        last.push(moved.shift()!);
      rows.push(last.join(""), moved.join(""));
    }
    return {
      cut: false,
      lines: rows.map((row, i) => {
        const runs: LaidRun[] = [{ text: row, font, ink }];
        if (tail && i === rows.length - 1) runs.push(tail);
        return { runs, width: lineWidth(runs, measure) };
      })
    };
  };
  const leftLabels: Label[] = labelled
    ? model.before.map((block) => {
        const words = textOf(block);
        const nameInk = block.kind === "fold" ? "--text-secondary" : "--text-primary";
        const metaInk = block.kind === "leaves" ? "--text-secondary" : "--text-tertiary";
        // Compact: the count rides on the name's last line ("Repetição espaçada  31"), two lines.
        const name = fitName(
          words.name,
          fonts.nameLeft,
          2,
          cols.leftColumn,
          nameInk,
          compact
            ? { text: `\u00a0\u00a0${words.short}`, font: fonts.meta, ink: metaInk }
            : undefined
        );
        const metaRuns = [{ text: words.meta, font: fonts.meta, ink: metaInk }];
        const lines = name.lines.map((line, i) => ({ dy: i * g.lineHeight, ...line }));
        if (!compact)
          lines.push({
            dy: lines.length * g.lineHeight,
            runs: metaRuns,
            width: lineWidth(metaRuns, measure)
          });
        return {
          block,
          lines,
          height: lines.length * g.lineHeight,
          cut: name.cut,
          deltaLine: null
        };
      })
    : [];
  // The Δ column (full form): shared by every right label, its bars on one unit.
  const hasDelta = form === "full" && model.after.some((block) => textOf(block).delta !== null);
  const withDelta = model.after.filter((block) => textOf(block).delta !== null);
  const deltas = withDelta.map((block) => block.delta ?? 0);
  const maxGain = Math.max(0, ...deltas);
  const maxLoss = Math.max(0, ...deltas.map((d) => -d));
  // Only the counts that sit on a Δ line set where the column starts (A3): a block with no change
  // (the notes that leave the tree) keeps its longer words on a line of their own.
  const countWidth = Math.max(
    0,
    ...withDelta.map((block) => measure(textOf(block).meta, fonts.meta))
  );
  const numberWidth = Math.max(
    0,
    ...withDelta.map((block) => measure(textOf(block).delta!, fonts.number))
  );
  // 4 px a note while the longest bar is at most 56 px and both bars fit the column beside the
  // count and the number; past that one smaller unit for every bar (the scale stays shared).
  const barRoom = Math.max(8, cols.rightColumn - countWidth - 12 - 8 - numberWidth);
  const unit = Math.min(
    g.deltaUnit,
    g.deltaMaxBar / Math.max(1, maxGain, maxLoss),
    barRoom / Math.max(1, maxGain + maxLoss)
  );
  const deltaOffset = countWidth + 12 + maxLoss * unit;
  const numberOffset = deltaOffset + maxGain * unit + 8 + numberWidth;
  const rightLabels: Label[] = labelled
    ? model.after.map((block) => {
        const words = textOf(block);
        const nameInk = block.kind === "fold" ? "--text-secondary" : "--text-primary";
        const tailWords = compact ? words.short : words.tag;
        const tail = tailWords
          ? { text: `\u00a0\u00a0${tailWords}`, font: fonts.meta, ink: "--text-secondary" }
          : undefined;
        const name = fitName(words.name, fonts.nameRight, 2, cols.rightColumn, nameInk, tail);
        const lines: Label["lines"] = name.lines.map((line, i) => ({
          dy: i * g.lineHeight,
          ...line
        }));
        let deltaLine: number | null = null;
        if (!compact) {
          const countRuns = [{ text: words.meta, font: fonts.meta, ink: "--text-secondary" }];
          deltaLine = lines.length;
          lines.push({
            dy: deltaLine * g.lineHeight,
            runs: countRuns,
            width: lineWidth(countRuns, measure)
          });
        }
        return {
          block,
          lines,
          height: lines.length * g.lineHeight,
          cut: name.cut,
          deltaLine: words.delta === null || !hasDelta ? null : deltaLine
        };
      })
    : [];

  // One scale for both sides, from the plot's least height; the host may offer more (the window).
  const plotTop = labelled ? g.headHeight + g.headGap : g.headHeight + 6;
  const gap = form === "mini" ? 4 : g.blockGap;
  const baseOf = (plot: number) => {
    const room = (count: number) => plot - gap * Math.max(0, count - 1);
    const scaleOf = (notes: number, count: number) =>
      notes > 0 ? room(count) / notes : Number.POSITIVE_INFINITY;
    const raw = Math.min(
      scaleOf(model.notes.before, model.before.length),
      scaleOf(model.notes.after, model.after.length)
    );
    return Number.isFinite(raw) ? Math.max(0, raw) : 0;
  };
  const natural = Math.max(
    g.minPlot[form],
    gap * Math.max(model.before.length, model.after.length) + 2 * g.minDrawn
  );
  const kFloor = baseOf(natural);

  // A label's third line, the provenance, prints only beside a block of 30 px or more; smaller
  // blocks say it on focus and in the table (B5). It takes one line when it fits the column.
  const withProvenance = (k: number) =>
    rightLabels.map((label) => {
      const words = textOf(label.block);
      if (form !== "full" || words.provenance.length === 0 || label.block.notes * k < 30)
        return label;
      const options = { measure, font: fonts.meta, locale, maxLines: 2 } as const;
      const room = cols.rightColumn / measureMargin;
      // The most detailed form that fits: on one line when it does (no early wrap), else in two
      // balanced lines; the counts-only form last.
      const chosen =
        words.provenance
          .map((each) =>
            measure(each, fonts.meta) <= room
              ? { lines: [each], cut: false }
              : wrapTextBalanced(each, room, options)
          )
          .find((wrapped) => !wrapped.cut) ??
        wrapTextBalanced(words.provenance.at(-1)!, room, options);
      const lines = [...label.lines];
      for (const line of chosen.lines) {
        const runs = [{ text: line, font: fonts.meta, ink: "--text-tertiary" }];
        lines.push({ dy: lines.length * g.lineHeight, runs, width: lineWidth(runs, measure) });
      }
      return { ...label, lines, height: lines.length * g.lineHeight };
    });

  /**
   * Blocks stacked from the plot's top with at least `gap` between them; a gap grows where the
   * label needs the room, so every label stands centred on its block (B5: within 12 px of it) and
   * two small blocks never share a label's height (B8). The scale stays true: only gaps grow.
   */
  const stackSide = (
    blocks: readonly AlluvialBlock[],
    labels: ReadonlyMap<string, Label>,
    x: number,
    k: number
  ) => {
    let bottom = plotTop - gap;
    let labelFloor = plotTop - g.overhang;
    let previousDrawn = Number.POSITIVE_INFINITY;
    return blocks.map((block, index) => {
      const height = block.notes * k;
      const drawn = Math.max(height, g.minDrawn);
      let y = index === 0 ? plotTop : bottom + gap;
      if (labelled && index > 0 && drawn < 12 && previousDrawn < 12) y = Math.max(y, bottom + 24);
      const label = labels.get(block.key);
      let labelTop: number | null = null;
      if (label) {
        const wanted = y + drawn / 2 - label.height / 2;
        if (wanted < labelFloor) y += labelFloor - wanted;
        labelTop = y + drawn / 2 - label.height / 2;
        labelFloor = labelTop + label.height + g.labelSpacing;
      }
      bottom = y + drawn;
      previousDrawn = drawn;
      return { block, x, y, height, drawn, labelTop };
    });
  };
  const leftRailX = labelled ? cols.leftRail : 0;
  const leftOf = new Map(leftLabels.map((label) => [label.block.key, label]));
  const stackAt = (k: number) => {
    const right = withProvenance(k);
    const rightOf = new Map(right.map((label) => [label.block.key, label]));
    const sides = [
      stackSide(model.before, leftOf, leftRailX, k),
      stackSide(model.after, rightOf, cols.rightRail, k)
    ];
    const end = Math.max(
      plotTop,
      ...sides.flat().map((entry) => entry.y + entry.drawn),
      ...sides
        .flat()
        .map((entry) =>
          entry.labelTop === null
            ? plotTop
            : entry.labelTop +
              (leftOf.get(entry.block.key) ?? rightOf.get(entry.block.key))!.height -
              g.overhang
        )
    );
    return { right, rails: [...sides[0]!, ...sides[1]!], plotBottom: end };
  };
  // The window offers a height: the scale grows into it, and shrinks back to its floor when the
  // grown gaps would pass it (a chart with many blocks then takes the height it needs; the layer
  // scrolls).
  let k = input.plotHeight === undefined ? kFloor : Math.max(kFloor, baseOf(input.plotHeight));
  let stacked = stackAt(k);
  if (input.plotHeight !== undefined)
    for (let pass = 0; pass < 12 && k > kFloor; pass += 1) {
      if (stacked.plotBottom - plotTop <= input.plotHeight + 0.5) break;
      k = Math.max(kFloor, k * 0.92);
      stacked = stackAt(k);
    }
  const plotBottom = Math.max(
    stacked.plotBottom,
    input.plotHeight === undefined ? 0 : plotTop + input.plotHeight
  );
  const rails = stacked.rails;
  const rightFinal = stacked.right;

  // The full form spreads: the right labels' slack in their column goes to the ribbons (B9).
  let shift = 0;
  if (form === "full") {
    const extent = Math.max(
      0,
      ...rightFinal.map((label) =>
        Math.max(...label.lines.map((line) => line.width * measureMargin))
      ),
      hasDelta ? numberOffset : 0
    );
    shift = Math.max(0, Math.floor(cols.rightColumn - extent));
  }
  const rightRail = cols.rightRail + shift;
  const rightLabelX = cols.rightLabel + shift;
  const deltaX = rightLabelX + deltaOffset;
  const numberX = rightLabelX + numberOffset;
  for (const entry of rails) if (entry.block.side === "after") entry.x = rightRail;
  const railOf = new Map(rails.map((entry) => [entry.block.key, entry]));

  // Ribbons: stacked on each side in the other side's order.
  const ends = new Map<string, { y0: number; y1: number }>();
  const startsAt = new Map<string, { y0: number; y1: number }>();
  for (const entry of rails) {
    let y = entry.y;
    for (const ribbon of ribbonsAt(model, entry.block)) {
      const span = { y0: y, y1: y + ribbon.notes * k };
      if (entry.block.side === "before") startsAt.set(ribbon.key, span);
      else ends.set(ribbon.key, span);
      y = span.y1;
    }
  }
  const xa = leftRailX + cols.rail;
  const xb = rightRail;
  const xm = (xa + xb) / 2;
  const ribbonPath = (l0: number, l1: number, r0: number, r1: number) =>
    `M${r(xa)} ${r(l0)}C${r(xm)} ${r(l0)} ${r(xm)} ${r(r0)} ${r(xb)} ${r(r0)}` +
    `L${r(xb)} ${r(r1)}C${r(xm)} ${r(r1)} ${r(xm)} ${r(l1)} ${r(xa)} ${r(l1)}Z`;
  const edgePath = (y0: number, y1: number) =>
    `M${r(xa)} ${r(y0)}C${r(xm)} ${r(y0)} ${r(xm)} ${r(y1)} ${r(xb)} ${r(y1)}`;
  const thin = (span: { y0: number; y1: number }) =>
    span.y1 - span.y0 >= g.minDrawn
      ? span
      : {
          y0: (span.y0 + span.y1) / 2 - g.minDrawn / 2,
          y1: (span.y0 + span.y1) / 2 + g.minDrawn / 2
        };
  const ribbons: LaidRibbon[] = [];
  for (const ribbon of model.ribbons) {
    const left = startsAt.get(ribbon.key);
    const right = ends.get(ribbon.key);
    if (!left || !right || ribbon.notes <= 0 || k === 0) continue;
    const a = thin(left);
    const b = thin(right);
    ribbons.push({
      key: ribbon.key,
      kind: ribbon.kind,
      from: ribbon.from,
      to: ribbon.to,
      notes: ribbon.notes,
      d: ribbonPath(a.y0, a.y1, b.y0, b.y1),
      edges:
        ribbon.kind === "path"
          ? `${edgePath(a.y0 + 0.75, b.y0 + 0.75)}${edgePath(a.y1 - 0.75, b.y1 - 0.75)}`
          : null,
      outline: `${edgePath(a.y0, b.y0)}${edgePath(a.y1, b.y1)}`
    });
  }
  // The quiet ribbons first; the moved notes are the point of the picture (drawn over).
  ribbons.sort((p, q) => Number(p.kind === "moved") - Number(q.kind === "moved"));

  const labelOf = new Map<string, { label: Label; top: number }>();
  for (const label of [...leftLabels, ...rightFinal]) {
    const top = railOf.get(label.block.key)?.labelTop;
    if (top !== null && top !== undefined) labelOf.set(label.block.key, { label, top });
  }

  const blocks: LaidBlock[] = rails.map((entry) => {
    const { block } = entry;
    const left = block.side === "before";
    const railBox: Box = {
      x0: entry.x,
      y0: entry.y,
      x1: entry.x + cols.rail,
      y1: entry.y + entry.drawn
    };
    const found = labelOf.get(block.key);
    const centre = entry.y + entry.drawn / 2;
    // The rail's own hit area: ≥24 px each way around its centre.
    const railHit: Box = {
      x0: r(entry.x - (g.hitMin - cols.rail) / 2),
      y0: r(Math.min(entry.y, centre - g.hitMin / 2)),
      x1: r(entry.x + cols.rail + (g.hitMin - cols.rail) / 2),
      y1: r(Math.max(entry.y + entry.drawn, centre + g.hitMin / 2))
    };
    if (!found) {
      return {
        key: block.key,
        side: block.side,
        kind: block.kind,
        x: r(entry.x),
        y: r(entry.y),
        width: cols.rail,
        height: r(entry.height),
        drawn: r(entry.drawn),
        lines: [],
        labelBox: null,
        cut: false,
        leader: null,
        delta: null,
        hits: [railHit],
        ring: { x0: r(railBox.x0), y0: r(railBox.y0), x1: r(railBox.x1), y1: r(railBox.y1) }
      };
    }
    const { label, top } = found;
    const x = left ? cols.leftColumn : rightLabelX;
    const anchor = left ? ("end" as const) : ("start" as const);
    const lines: LaidLine[] = label.lines.map((line) => ({
      x: r(x),
      top: r(top + line.dy),
      anchor,
      runs: line.runs,
      width: r(line.width)
    }));
    const widest = Math.max(...label.lines.map((line) => line.width)) * measureMargin;
    const labelBox: Box = left
      ? { x0: r(x - widest), y0: r(top), x1: r(x), y1: r(top + label.height) }
      : { x0: r(x), y0: r(top), x1: r(x + widest), y1: r(top + label.height) };
    let delta: LaidDelta | null = null;
    if (label.deltaLine !== null && hasDelta) {
      const lineTop = top + label.deltaLine * g.lineHeight;
      const value = block.delta ?? 0;
      const scale = deltaScale(value, { locale, pxPerUnit: unit });
      const words = textOf(block).delta ?? scale.text;
      const numberRuns = [{ text: words, font: fonts.number, ink: "--text-primary" }];
      delta = {
        // A row with no change prints its "0" and draws no stub (B6).
        tick: value === 0 ? null : { x: r(deltaX), y0: r(lineTop + 2), y1: r(lineTop + 14) },
        bar:
          value === 0
            ? null
            : {
                x: r(value > 0 ? deltaX : deltaX - scale.length),
                y: r(lineTop + 4),
                width: r(scale.length),
                height: 8,
                // Gain and loss apart in lightness in both themes (greyscale tells them apart),
                // neither the ribbon's step: seq-5 is darker than loss-1 in light, lighter in dark.
                token: value > 0 ? "--viz-seq-5" : "--viz-loss-1"
              },
        number: {
          x: r(numberX),
          top: r(lineTop),
          anchor: "end",
          runs: numberRuns,
          width: r(measure(words, fonts.number))
        }
      };
      labelBox.x1 = Math.max(labelBox.x1, r(numberX));
    }
    // A leader only where a label could not stand beside its block (centred, it always does).
    const labelBottom = top + label.height;
    const apart = labelBottom < entry.y || top > entry.y + entry.drawn;
    const ly = top + label.height / 2;
    const leader = apart
      ? left
        ? `M${r(cols.leftColumn + 2)} ${r(ly)}L${r(cols.leftRail - 2)} ${r(centre)}`
        : `M${r(rightRail + cols.rail + 2)} ${r(centre)}L${r(rightLabelX - 4)} ${r(ly)}`
      : null;
    const ring: Box = {
      x0: r(Math.min(labelBox.x0, railBox.x0) - 2),
      y0: r(Math.min(labelBox.y0, railBox.y0) - 2),
      x1: r(Math.max(labelBox.x1, railBox.x1) + 2),
      y1: r(Math.max(labelBox.y1, railBox.y1) + 2)
    };
    return {
      key: block.key,
      side: block.side,
      kind: block.kind,
      x: r(entry.x),
      y: r(entry.y),
      width: cols.rail,
      height: r(entry.height),
      drawn: r(entry.drawn),
      lines,
      labelBox,
      cut: label.cut,
      leader,
      delta,
      hits: [labelBox, railHit],
      ring
    };
  });

  const layoutCols = { ...cols, rightRail, rightLabel: rightLabelX };

  // The heads: "Antes" over the left rail's end, "Depois" from the right rail, "Variação de notas" on
  // the tick, in this order (the chart reads the Δ head as the third).
  const heads: LaidLine[] = [];
  const head = (words: string, x: number, anchor: LaidLine["anchor"]) => {
    const runs = [{ text: words, font: fonts.head, ink: "--text-secondary" }];
    heads.push({ x: r(x), top: 0, anchor, runs, width: r(measure(words, fonts.head)) });
  };
  head(text.heads.before, labelled ? leftRailX + cols.rail : 0, labelled ? "end" : "start");
  head(text.heads.after, labelled ? rightRail : width, labelled ? "start" : "end");
  if (labelled && hasDelta) head(text.heads.delta, deltaX, "middle");

  const height = r(plotBottom + (labelled ? g.overhang : 0));
  const defects = labelled
    ? audit(
        width,
        height,
        measure,
        locale,
        blocks,
        heads,
        layoutCols,
        plotTop,
        plotBottom,
        leftRailX
      )
    : [];
  return {
    form,
    width,
    height,
    plotTop,
    plotBottom,
    k,
    heads,
    blocks,
    ribbons,
    deltaAxis: labelled && hasDelta ? { x: r(deltaX), unit } : null,
    order: [...model.before, ...model.after].map((block) => block.key),
    defects
  };
}

/**
 * Every label on one board with what it may not touch: the ribbons' band (a zone: no label under a
 * ribbon, design §5.5), the rails, the Δ marks and the leaders (each its label's own), the heads.
 */
function audit(
  width: number,
  height: number,
  measure: MeasureText,
  locale: string,
  blocks: readonly LaidBlock[],
  heads: readonly LaidLine[],
  cols: Columns,
  plotTop: number,
  plotBottom: number,
  leftRailX: number
): string[] {
  const board = new LabelBoard({ width, height, measure, locale });
  board.addZone("ribbons", {
    x0: leftRailX + cols.rail + 0.5,
    y0: plotTop,
    x1: cols.rightRail - 0.5,
    y1: plotBottom
  });
  for (const block of blocks) {
    board.addMark(
      `rail:${block.key}`,
      { x0: block.x, y0: block.y, x1: block.x + block.width, y1: block.y + block.drawn },
      block.key
    );
    if (block.labelBox) board.addLabel(`label:${block.key}`, block.labelBox, block.key);
    if (block.delta?.bar)
      board.addMark(
        `bar:${block.key}`,
        {
          x0: block.delta.bar.x,
          y0: block.delta.bar.y,
          x1: block.delta.bar.x + block.delta.bar.width,
          y1: block.delta.bar.y + block.delta.bar.height
        },
        block.key
      );
    if (block.leader) {
      const points = [...block.leader.matchAll(/-?\d+(?:\.\d+)?/gu)].map((m) => Number(m[0]));
      // M x y L x y: one straight segment from the label to its block.
      const segment = { x1: points[0]!, y1: points[1]!, x2: points[2]!, y2: points[3]! };
      board.addLine(`leader:${block.key}`, segment, block.key);
    }
  }
  heads.forEach((line, index) => {
    const w = line.width * measureMargin;
    const x0 =
      line.anchor === "start" ? line.x : line.anchor === "end" ? line.x - w : line.x - w / 2;
    board.addLabel(
      `head:${index}`,
      { x0, y0: line.top, x1: x0 + w, y1: line.top + 16 },
      `head:${index}`
    );
  });
  return board.audit();
}
