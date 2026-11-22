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
 * in a column of their own (balanced, two lines at most), the "Depois" labels relaxed in one
 * dimension (6 px apart) with a short elbow leader when a label leaves its block's centre; on the
 * right a label's second line is its count and its change (a bar from a zero tick, 4 px per note
 * while the longest bar fits, and the signed number), its third the provenance. Pure: the same
 * input gives the same output, to the tenth of a pixel (A7).
 *
 * Three forms by the width the host gives, never one drawn smaller than it is (the chart re-flows
 * instead):
 *   - `full` (≥ 720 px): the record's geometry; the ribbons take what the label columns leave.
 *   - `compact` (≥ 440 px): the provenance moves to the table; names may take three lines.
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
  /** Labels may stand this far past the plot's ends (the record's relaxation). */
  overhang: 8,
  /** The plot's least height per form. */
  minPlot: { full: 360, compact: 300, mini: 132 },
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
  /** The zero tick, from `y0` to `y1` at `x`. */
  tick: { x: number; y0: number; y1: number };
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
    lines: fit.lines.map((line) => ({
      width: line.width,
      runs: line.runs.map((run) => ({
        text: run.text,
        font: run.font,
        ink: run.role === "name" ? ink : (run.ink ?? ink)
      }))
    }))
  };
}

/** The 1-D relaxation of the record: centred on the block, pushed apart, kept inside the plot. */
function relax(
  items: { centre: number; height: number }[],
  top: number,
  bottom: number,
  spacing: number
): number[] {
  const tops = items.map((item) => item.centre - item.height / 2);
  for (let i = 1; i < items.length; i += 1)
    tops[i] = Math.max(tops[i]!, tops[i - 1]! + items[i - 1]!.height + spacing);
  for (let i = 0; i < items.length; i += 1) tops[i] = Math.max(tops[i]!, top);
  for (let i = 1; i < items.length; i += 1)
    tops[i] = Math.max(tops[i]!, tops[i - 1]! + items[i - 1]!.height + spacing);
  const last = items.length - 1;
  if (last >= 0 && tops[last]! + items[last]!.height > bottom)
    for (let i = last; i >= 0; i -= 1) {
      const limit =
        i === last ? bottom - items[i]!.height : tops[i + 1]! - spacing - items[i]!.height;
      tops[i] = Math.min(tops[i]!, limit);
    }
  return tops;
}

const stackHeight = (heights: readonly number[], spacing: number) =>
  heights.reduce((sum, h) => sum + h, 0) + spacing * Math.max(0, heights.length - 1);

/** Lays the alluvial out at `width`. */
export function layoutAlluvial(input: AlluvialLayoutInput): AlluvialLayout {
  const { model, measure, locale, text } = input;
  const g = alluvialGeometry;
  const width = Math.max(1, Math.round(input.width));
  const form = alluvialForm(width);
  const cols = columnsOf(form, width);
  const labelled = form !== "mini";
  const gap = form === "mini" ? 4 : g.blockGap;
  const fonts = alluvialFonts;

  // Labels: fitted first, so the plot is tall enough for them.
  const textOf = (block: AlluvialBlock): AlluvialBlockText =>
    text.blocks.get(block.key) ?? {
      name: block.name,
      meta: "",
      tag: null,
      provenance: [],
      delta: null
    };
  const leftLabels: Label[] = labelled
    ? model.before.map((block) => {
        const words = textOf(block);
        const nameInk = block.kind === "fold" ? "--text-secondary" : "--text-primary";
        const name = fitted(
          words.name,
          fonts.nameLeft,
          form === "full" ? 2 : 3,
          cols.leftColumn,
          measure,
          locale,
          nameInk
        );
        const metaInk = block.kind === "leaves" ? "--text-secondary" : "--text-tertiary";
        const metaRuns = [{ text: words.meta, font: fonts.meta, ink: metaInk }];
        const lines = [
          ...name.lines.map((line, i) => ({ dy: i * g.lineHeight, ...line })),
          {
            dy: name.lines.length * g.lineHeight,
            runs: metaRuns,
            width: lineWidth(metaRuns, measure)
          }
        ];
        return {
          block,
          lines,
          height: lines.length * g.lineHeight,
          cut: name.cut,
          deltaLine: null
        };
      })
    : [];
  const hasDelta = model.after.some((block) => textOf(block).delta !== null);
  // The Δ column: shared by every right label, its bars on one unit.
  const deltas = model.after.map((block) =>
    textOf(block).delta === null ? 0 : (block.delta ?? 0)
  );
  const maxGain = Math.max(0, ...deltas);
  const maxLoss = Math.max(0, ...deltas.map((d) => -d));
  const countWidth = Math.max(
    0,
    ...model.after.map((block) => measure(textOf(block).meta, fonts.meta))
  );
  const numberWidth = Math.max(
    0,
    ...model.after.map((block) => {
      const d = textOf(block).delta;
      return d === null ? 0 : measure(d, fonts.number);
    })
  );
  // 4 px a note while the longest bar is at most 56 px and both bars fit the column beside the
  // count and the number; past that one smaller unit for every bar (the scale stays shared).
  const barRoom = Math.max(8, cols.rightColumn - countWidth - 12 - 8 - numberWidth);
  const unit = Math.min(
    g.deltaUnit,
    g.deltaMaxBar / Math.max(1, maxGain, maxLoss),
    barRoom / Math.max(1, maxGain + maxLoss)
  );
  const deltaX = cols.rightLabel + countWidth + 12 + maxLoss * unit;
  const numberX = deltaX + maxGain * unit + 8 + numberWidth;
  const rightLabels: Label[] = labelled
    ? model.after.map((block) => {
        const words = textOf(block);
        const nameInk = block.kind === "fold" ? "--text-secondary" : "--text-primary";
        const tail = words.tag
          ? { text: `\u00a0\u00a0${words.tag}`, font: fonts.meta, ink: "--text-secondary" }
          : undefined;
        const name = fitted(
          words.name,
          fonts.nameRight,
          form === "full" ? 2 : 3,
          cols.rightColumn,
          measure,
          locale,
          nameInk,
          tail
        );
        const countRuns = [{ text: words.meta, font: fonts.meta, ink: "--text-secondary" }];
        const lines: Label["lines"] = name.lines.map((line, i) => ({
          dy: i * g.lineHeight,
          ...line
        }));
        const deltaLine = lines.length;
        lines.push({
          dy: deltaLine * g.lineHeight,
          runs: countRuns,
          width: lineWidth(countRuns, measure)
        });
        if (form === "full" && words.provenance.length > 0) {
          const options = {
            measure,
            font: fonts.meta,
            locale,
            maxLines: 2
          } as const;
          const room = cols.rightColumn / measureMargin;
          const chosen =
            words.provenance
              .map((form) => wrapTextBalanced(form, room, options))
              .find((wrapped) => !wrapped.cut) ??
            wrapTextBalanced(words.provenance.at(-1)!, room, options);
          for (const line of chosen.lines) {
            const runs = [{ text: line, font: fonts.meta, ink: "--text-tertiary" }];
            lines.push({ dy: lines.length * g.lineHeight, runs, width: lineWidth(runs, measure) });
          }
        }
        return {
          block,
          lines,
          height: lines.length * g.lineHeight,
          cut: name.cut,
          deltaLine: words.delta === null ? null : deltaLine
        };
      })
    : [];

  // The plot: tall enough for every label and every gap; the host may offer more (the window).
  const plotTop = labelled ? g.headHeight + g.headGap : g.headHeight + 6;
  const natural = Math.max(
    g.minPlot[form],
    stackHeight(
      leftLabels.map((label) => label.height),
      g.labelSpacing
    ) -
      2 * g.overhang,
    stackHeight(
      rightLabels.map((label) => label.height),
      g.labelSpacing
    ) -
      2 * g.overhang,
    gap * Math.max(model.before.length, model.after.length) + 2 * g.minDrawn
  );
  const plotHeight = Math.round(Math.max(natural, input.plotHeight ?? 0));
  const plotBottom = plotTop + plotHeight;
  const room = (count: number) => plotHeight - gap * Math.max(0, count - 1);
  const scaleOf = (notes: number, count: number) =>
    notes > 0 ? room(count) / notes : Number.POSITIVE_INFINITY;
  const kRaw = Math.min(
    scaleOf(model.notes.before, model.before.length),
    scaleOf(model.notes.after, model.after.length)
  );
  const k = Number.isFinite(kRaw) ? kRaw : 0;

  // Blocks on each side, stacked from the plot's top.
  const place = (blocks: readonly AlluvialBlock[], x: number) => {
    let y = plotTop;
    return blocks.map((block) => {
      const height = block.notes * k;
      const placed = { block, x, y, height, drawn: Math.max(height, g.minDrawn) };
      y += height + gap;
      return placed;
    });
  };
  const leftRailX = labelled ? cols.leftRail : 0;
  const rails = [...place(model.before, leftRailX), ...place(model.after, cols.rightRail)];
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
  const xb = cols.rightRail;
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

  // Labels placed by relaxation; the leader when a label left its block's centre.
  const lo = plotTop - g.overhang;
  const hi = plotBottom + g.overhang;
  const placeSide = (labels: Label[]) =>
    relax(
      labels.map((label) => {
        const rail = railOf.get(label.block.key)!;
        return { centre: rail.y + rail.drawn / 2, height: label.height };
      }),
      lo,
      hi,
      g.labelSpacing
    );
  const leftTops = placeSide(leftLabels);
  const rightTops = placeSide(rightLabels);
  const labelOf = new Map<string, { label: Label; top: number }>();
  leftLabels.forEach((label, i) => labelOf.set(label.block.key, { label, top: leftTops[i]! }));
  rightLabels.forEach((label, i) => labelOf.set(label.block.key, { label, top: rightTops[i]! }));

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
    const x = left ? cols.leftColumn : cols.rightLabel;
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
        tick: { x: r(deltaX), y0: r(lineTop + 2), y1: r(lineTop + 14) },
        bar:
          scale.token === null
            ? null
            : {
                x: r(value > 0 ? deltaX : deltaX - scale.length),
                y: r(lineTop + 4),
                width: r(scale.length),
                height: 8,
                token: scale.token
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
    // The elbow leader (the record's): from the label's first line to the block, when they part.
    const ly = top + g.lineHeight / 2;
    const reach = Math.min(Math.max(ly, entry.y + 2), entry.y + entry.drawn - 2);
    const towards = entry.drawn < 4 ? centre : reach;
    const leader =
      Math.abs(ly - centre) > 3
        ? left
          ? `M${r(cols.leftColumn + 2)} ${r(ly)}h3L${r(cols.leftRail - 2)} ${r(towards)}`
          : `M${r(cols.rightRail + cols.rail + 2)} ${r(towards)}L${r(cols.rightLabel - 6)} ${r(ly)}h4`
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

  // The heads: "Antes" over the left rail's end, "Depois" from the right rail, "Δ notas" on the tick.
  const heads: LaidLine[] = [];
  const head = (words: string, x: number, anchor: LaidLine["anchor"]) => {
    const runs = [{ text: words, font: fonts.head, ink: "--text-secondary" }];
    heads.push({ x: r(x), top: 0, anchor, runs, width: r(measure(words, fonts.head)) });
  };
  head(text.heads.before, labelled ? leftRailX + cols.rail : 0, labelled ? "end" : "start");
  head(text.heads.after, labelled ? cols.rightRail : width, labelled ? "start" : "end");
  if (labelled && hasDelta) head(text.heads.delta, deltaX, "middle");

  const height = r(plotBottom + (labelled ? g.overhang : 0));
  const defects = labelled
    ? audit(width, height, measure, locale, blocks, heads, cols, plotTop, plotBottom, leftRailX)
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
      // M x y h dx L x y  (left)  or  M x y L x y h dx  (right): the long segment is the one to keep clear.
      const segment =
        block.side === "before"
          ? { x1: points[0]! + points[2]!, y1: points[1]!, x2: points[3]!, y2: points[4]! }
          : { x1: points[0]!, y1: points[1]!, x2: points[2]!, y2: points[3]! };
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
