import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Translator } from "@app/i18n";

import { Button } from "../ui/button";
import { StanceGlyph } from "../ui/glyphs";
import { Skeleton } from "../ui/skeleton";
import {
  round3Centre,
  round3Geometry,
  round3Groups,
  round3Neighbours11,
  round3Neighbours40,
  round3PlacesEn,
  round3Rings,
  round3TitlesEn,
  fixtureId,
  type Band,
  type FixtureKind,
  type FixtureNeighbour
} from "./__fixtures__/round3-dial";
import { DialBackdrop } from "./backdrop";
import { ChartFrame, type ChartState, type ChartView } from "./chart-frame";
import { SvgFocusRing } from "./focus-ring";
import {
  baselineOf,
  otherBranchArrow,
  withArrowSlot,
  tableMeasure,
  useVizMeasureState,
  vizTextStyle,
  type VizMeasureState,
  type MeasureText,
  type VizFont
} from "./font-metrics";
import {
  countPhrase,
  formatCount,
  joinPhrases,
  pluralize,
  sentenceCase,
  vizHeadlineTemplates,
  type VizCountName
} from "./headline";
import {
  BandStrip,
  HowToRead,
  KindMark,
  SwatchArc,
  SwatchBox,
  SwatchKindMark,
  SwatchLine,
  SwatchOtherBranch,
  SwatchSpoke,
  otherBranchPath
} from "./how-to-read";
import {
  bindFunctionWords,
  labelClearance,
  placeRingWord,
  round1,
  sweepDialLabels,
  sweepOrder,
  sweepStyles,
  type Box,
  type PlacedRingWord,
  type SweepLayout
} from "./label-board";
import { Readout, ReadoutList, ReadoutSection, type ReadoutRow } from "./readout";
import {
  band,
  bandFills,
  bandPhrase,
  bandWord,
  bandWords,
  cell,
  confidenceWord,
  delta,
  kind,
  kindOrder,
  kindPhrase,
  kindWord,
  leaderToken,
  seq,
  type ConfidenceBand,
  type RelationKind
} from "./scales";
import { Sparkline } from "./sparkline";

/**
 * The primitives screen (F6 T200): every visualization primitive on the tokens, for the screens
 * tool and for the cards that build charts on them. The sample chart frame is live: it loads the
 * record's round-3 neighbours (11 and 40) through the fake `window.app` and shows the loading,
 * empty, error or success state of that load, which is what the sheet reports. The screen module
 * (`viz-primitives.screen.tsx`) only supplies the fixtures and the load.
 *
 * The sample is the LabelBoard's dial sweep, not the dial: it draws no spokes, no centre card and no
 * kind arcs (T212's), so its leaders are `--viz-leader` at every density, the leader being the only
 * tie between a label and its mark here.
 *
 * The sample lays out with the committed table (`font-metrics.ts`, round 5 A1): every string it
 * draws is bundled, so its layout is the tests' layout on any machine. `data-label-drift-px` on the
 * root is the probe: the largest gap, in CSS px, between the canvas and the table over every label
 * and ring word the sheet drew (Inter at 11-13 px, in the screen's language), so a table that no
 * longer matches the drawn faces shows. It does not cover the reading face or tracked capitals.
 * When the canvas failed it reads "unmeasured", and the sheet reports the error state with an
 * alert, so the screens tool's success check fails instead of logging a false 0.00.
 */

export interface VizSample {
  neighbours11: readonly FixtureNeighbour[];
  neighbours40: readonly FixtureNeighbour[];
  /** A 90-day series for the sparkline. */
  sparkline: readonly number[];
}

/**
 * A fixed 90-day series (no random numbers) whose shape reads at a glance: from 1 note a day to 9,
 * rising faster in the last month, with a small slow wobble (never a weekly saw-tooth).
 */
export const sampleSparkline: readonly number[] = Array.from({ length: 90 }, (_, day) =>
  Math.max(0, Math.round(1 + 8 * (day / 89) ** 1.5 + 0.6 * Math.sin(day / 4)))
);

/** The record's round-3 neighbours and the series: what the success fixture answers. */
export const fullSample: VizSample = {
  neighbours11: round3Neighbours11,
  neighbours40: round3Neighbours40,
  sparkline: sampleSparkline
};

export const emptySample: VizSample = { neighbours11: [], neighbours40: [], sparkline: [] };

export const stanceOf: Readonly<Record<FixtureKind, RelationKind>> = {
  sup: "supports",
  ext: "extends",
  exa: "example_of",
  dep: "depends_on",
  rel: "related",
  con: "contradicts"
};

/**
 * A meta line that names another branch starts with this; the sheet draws the arrow as a path in
 * the slot `withArrowSlot` gives it (a primitive, so no wrap candidate reaches the canvas).
 */
const otherBranchMark = `${otherBranchArrow} `;

const english = (locale: string) => locale !== "pt-BR";
const titleIn = (locale: string, title: string) =>
  english(locale) ? (round3TitlesEn[title] ?? title) : title;
const placeIn = (locale: string, place: string) =>
  english(locale) ? (round3PlacesEn[place] ?? place) : place;
const isCross = (item: FixtureNeighbour) => item.path[0] !== round3Centre.path[0];

function metaFor(translator: Translator, item: FixtureNeighbour): string {
  const same = item.path.join("›") === round3Centre.path.join("›");
  const place = same
    ? null
    : isCross(item)
      ? `${otherBranchMark}${placeIn(translator.locale, item.path[0] ?? "")}`
      : translator("viz.sample.inPlace", {
          values: { place: placeIn(translator.locale, item.path.at(-1) ?? "") }
        });
  return [item.suggested ? translator("viz.sample.suggested") : null, place]
    .filter(Boolean)
    .join(" · ");
}

/** The sample's sweep, in the translator's language, measured by `measure`. */
export function sampleLayout(
  translator: Translator,
  list: readonly FixtureNeighbour[],
  measure: MeasureText
): SweepLayout {
  const dense = list.length > 12;
  const groups = round3Groups(list, {
    header: (k, count) => kindPhrase(translator, stanceOf[k], count, "header"),
    meta: (item) => metaFor(translator, item),
    title: (item) => titleIn(translator.locale, item.title)
  });
  return sweepDialLabels({
    groups,
    geometry: round3Geometry(dense),
    // No kind arcs here: each header stands on its column's text edge (round 3, item 2).
    style: { ...sweepStyles[dense ? "dense" : "full"], headerAnchor: "column" },
    measure: withArrowSlot(measure),
    locale: translator.locale
  });
}

/** Every text the sample drew, with its font: what the drift check measures twice. */
function drawnTexts(layout: SweepLayout, dense: boolean): { text: string; font: VizFont }[] {
  const style = sweepStyles[dense ? "dense" : "full"];
  return [
    ...layout.headers.map((header) => ({ text: header.text, font: style.header })),
    ...layout.labels.flatMap((label) => [
      ...label.lines.map((text) => ({
        text,
        font: label.selected ? style.labelSelected : style.label
      })),
      // A meta line's "↗ " is drawn as a path: only its words are text.
      ...label.meta.flatMap((text) =>
        text
          .split(otherBranchMark)
          .filter(Boolean)
          .map((part) => ({ text: part, font: style.meta }))
      )
    ])
  ];
}

/** The largest gap, in CSS pixels, between `measure` and the committed table over the texts. */
export function labelDrift(
  measure: MeasureText,
  texts: readonly { text: string; font: VizFont }[]
): number {
  return texts.reduce(
    (most, { text, font }) =>
      Math.max(most, Math.abs(measure(text, font) - tableMeasure(text, font))),
    0
  );
}

/** A confidence word on the dial: placed (`placeRingWord`) on a knock-out filled `fill`. */
export interface RingWord extends PlacedRingWord {
  /** The fill under the word: the band its ring sits in, so the ring line stops at the word. */
  fill: string;
}

/** The ring words' font: Inter 11, regular, in `--text-tertiary` (≥4.78:1 on every band). */
export const ringWordFont: VizFont = { family: "ui", size: 11, weight: 400 };

/**
 * What a ring word's knock-out keeps from a mark's edge, a leader and a label box, at the least:
 * the board's own `labelClearance` (2 px), so "medium" fits at 40 between a contradicting mark
 * 12 px from its ink and a supporting leader.
 */
export const ringWordClearance = labelClearance;

/** What a ring word's ink keeps from a mark's edge where the ring has room (round 5, C3). */
export const ringWordMarkClearance = 12;

/** The fixture's band words ("alta", "média", "baixa") as the primitives' bands. */
export const bandOf: Readonly<Record<Band, ConfidenceBand>> = {
  alta: "high",
  média: "medium",
  baixa: "low"
};

/**
 * The confidence words where the mock names the bands (design §5.1 round 3; T200 review rounds 4-5):
 * one form at every density, "confiança" over the disc and "baixa", "média", "alta" on their rings
 * (C3: "confiança baixa" did not fit on the outer ring at 13-40 between two leaders), each on a
 * knock-out of its band, at 12 o'clock. `placeRingWord` slides a word along its ring to the first
 * spot clear of every mark, leader and label, its ink 12 px from the nearest mark where the ring
 * has room, else 3 px, and reports a defect when nothing is clear. A pure function of the layout.
 */
export function ringWordsOf(
  translator: Translator,
  dense: boolean,
  measure: MeasureText,
  layout: SweepLayout
): RingWord[] {
  const { cx, cy } = round3Geometry(dense);
  const rings = dense ? round3Rings.dense : round3Rings.full;
  const options = {
    font: ringWordFont,
    clearance: ringWordClearance,
    markClearance: ringWordMarkClearance
  };
  const onRing = (value: ConfidenceBand, r: number): RingWord => ({
    ...placeRingWord(bandWord(translator, value), { cx, cy, r }, layout, measure, options),
    fill: bandFills[value]
  });
  return [
    onRing("high", rings.alta),
    onRing("medium", rings.média),
    onRing("low", rings.baixa),
    {
      ...placeRingWord(
        confidenceWord(translator),
        { cx, y: cy - discOf(dense) - 12 },
        layout,
        measure,
        options
      ),
      fill: "--surface-raised"
    }
  ];
}

/** What the dial draws, padded by 8 px: the viewBox (C1-4), a pure function of the layout. */
function drawnBox(
  layout: SweepLayout,
  cx: number,
  cy: number,
  disc: number,
  extra: readonly Box[] = []
): Box {
  const boxes = [
    ...layout.headers.map((header) => header.box),
    ...layout.labels.map((label) => label.box),
    { x0: cx - disc, y0: cy - disc, x1: cx + disc, y1: cy + disc },
    ...extra
  ];
  return {
    x0: Math.floor(Math.min(...boxes.map((box) => box.x0)) - 8),
    y0: Math.floor(Math.min(...boxes.map((box) => box.y0)) - 8),
    x1: Math.ceil(Math.max(...boxes.map((box) => box.x1)) + 8),
    y1: Math.ceil(Math.max(...boxes.map((box) => box.y1)) + 8)
  };
}

/** The sample dial's disc radius: the outer band's edge, 12 px past the outer ring. */
const discOf = (dense: boolean) => (dense ? 188 : 212);

/**
 * The sample dial: bands, rings, leaders, marks, the kind headers with their glyphs and the sweep's
 * labels, in SVG. A pure function of the layout and the measure (one decimal), so two renders of
 * the same input are the same string (A7). `debug` draws the LabelBoard's boxes over it.
 */
export function DialSample({
  layout,
  list,
  label,
  measure,
  ringWords = [],
  debug = false
}: {
  layout: SweepLayout;
  list: readonly FixtureNeighbour[];
  label: string;
  measure: MeasureText;
  /** The confidence words on the rings (`ringWordsOf`); none by default. */
  ringWords?: readonly RingWord[];
  debug?: boolean;
}) {
  const dense = list.length > 12;
  const geometry = round3Geometry(dense);
  const style = sweepStyles[dense ? "dense" : "full"];
  const rings = dense ? round3Rings.dense : round3Rings.full;
  const zones = dense ? [128, 160] : [146, 182];
  const disc = discOf(dense);
  const kinds = new Map(list.map((item, index) => [fixtureId(item, index), item] as const));
  const { cx, cy } = geometry;
  const view = drawnBox(
    layout,
    cx,
    cy,
    disc,
    ringWords.map((word) => word.box)
  );
  const width = view.x1 - view.x0;
  const height = view.y1 - view.y0;
  const ink = (token: string) => `var(${token})`;
  const glyphSize = 12;
  return (
    <svg
      role="img"
      aria-label={label}
      width={width}
      height={height}
      viewBox={`${view.x0} ${view.y0} ${width} ${height}`}
      className="mx-auto block h-auto max-w-full"
      data-contrast-drawing=""
    >
      <circle
        cx={cx}
        cy={cy}
        r={disc}
        style={{ fill: ink("--surface-raised"), stroke: ink("--thread"), strokeWidth: 1 }}
      />
      <circle cx={cx} cy={cy} r={zones[1]} style={{ fill: ink(band(2)) }} />
      <circle cx={cx} cy={cy} r={zones[0]} style={{ fill: ink(band(1)) }} />
      {Object.values(rings).map((r) => (
        <circle
          key={r}
          cx={cx}
          cy={cy}
          r={r}
          style={{ fill: "none", stroke: ink("--thread"), strokeWidth: 1 }}
        />
      ))}
      {ringWords.map((word) => (
        <g key={word.text} data-viz-ring-word="">
          <rect
            x={word.box.x0}
            y={word.box.y0}
            width={round1(word.box.x1 - word.box.x0)}
            height={round1(word.box.y1 - word.box.y0)}
            rx={3}
            style={{ fill: ink(word.fill) }}
          />
          <text
            x={round1(word.x)}
            y={word.baseline}
            textAnchor="middle"
            style={{ ...vizTextStyle(ringWordFont), fill: ink("--text-tertiary") }}
          >
            {word.text}
          </text>
        </g>
      ))}
      {layout.leaders.map((leader) => (
        <line
          key={leader.id}
          x1={round1(leader.x1)}
          y1={round1(leader.y1)}
          x2={round1(leader.x2)}
          y2={round1(leader.y2)}
          style={{ stroke: ink(leaderToken), strokeWidth: 1 }}
        />
      ))}
      {layout.marks.map((mark) => {
        const item = kinds.get(mark.id);
        const relation = stanceOf[item?.kind ?? "rel"];
        const hue = kind(relation).color;
        const selected = layout.labels.find((each) => each.id === mark.id)?.selected ?? false;
        const r = style.markRadius;
        return (
          <g key={mark.id}>
            {selected ? (
              <circle
                cx={round1(mark.x)}
                cy={round1(mark.y)}
                r={r + 3}
                style={{ fill: ink("--surface-raised"), stroke: ink("--accent"), strokeWidth: 2 }}
              />
            ) : null}
            {/* ≤12: the disc carries its kind glyph (knocked out, or in the hue when hollow); at
                13-40 the record draws an 8 px dot with no glyph (design §5.1 round 3). */}
            {!dense ? (
              <KindMark
                kind={relation}
                cx={mark.x}
                cy={mark.y}
                r={r}
                hollow={item?.suggested ?? false}
              />
            ) : item?.suggested ? (
              <circle
                cx={round1(mark.x)}
                cy={round1(mark.y)}
                r={r - 1}
                style={{ fill: ink("--surface-raised"), stroke: hue, strokeWidth: 1.75 }}
              />
            ) : (
              <circle cx={round1(mark.x)} cy={round1(mark.y)} r={r} style={{ fill: hue }} />
            )}
          </g>
        );
      })}
      {layout.headers.map((header) => {
        const scale = kind(stanceOf[header.groupId as FixtureKind]);
        const right = header.side === "R";
        // The glyph stands in the slot the sweep reserved: at the column's edge on the right, at
        // the box's far edge on the left (gen-relations.mjs:551).
        const glyphX = right ? header.x : header.box.x0;
        const glyphY = header.top + (header.height - glyphSize) / 2;
        return (
          <g key={`${header.groupId}${header.side}`} data-viz-header={header.groupId}>
            <g
              transform={`translate(${round1(glyphX)} ${round1(glyphY)})`}
              style={{ color: scale.color }}
              data-viz-header-glyph=""
            >
              <StanceGlyph stance={scale.glyph} size={glyphSize} />
            </g>
            <text
              x={round1(right ? header.x + style.headerGlyph : header.x)}
              y={round1(baselineOf(header.top, header.height, style.header))}
              textAnchor={right ? "start" : "end"}
              style={{ ...vizTextStyle(style.header), fill: scale.color }}
            >
              {header.text}
            </text>
          </g>
        );
      })}
      {layout.labels.map((each) => {
        const right = each.side === "R";
        const item = kinds.get(each.id);
        const cross = item ? isCross(item) : false;
        return (
          <g key={each.id}>
            {each.selected ? (
              <rect
                x={round1(right ? each.x - 5 : each.x + 3)}
                y={round1(each.top)}
                width={2}
                height={round1(each.height)}
                rx={1}
                style={{ fill: ink("--accent") }}
              />
            ) : null}
            {each.lines.map((line, index) => (
              <text
                key={`t${index}`}
                x={round1(each.x)}
                y={round1(
                  baselineOf(each.top + index * style.lineHeight, style.lineHeight, style.label)
                )}
                textAnchor={each.align}
                style={{
                  ...vizTextStyle(each.selected ? style.labelSelected : style.label),
                  fill: ink("--text-primary")
                }}
              >
                {line}
              </text>
            ))}
            {each.meta.map((line, index) => {
              const top =
                each.top + each.lines.length * style.lineHeight + index * style.metaLineHeight;
              const baseline = round1(baselineOf(top, style.metaLineHeight, style.meta));
              const fill = ink(cross ? "--text-secondary" : "--text-tertiary");
              const at = line.indexOf(otherBranchMark);
              if (at < 0)
                return (
                  <text
                    key={`m${index}`}
                    x={round1(each.x)}
                    y={baseline}
                    textAnchor={each.align}
                    style={{ ...vizTextStyle(style.meta), fill }}
                  >
                    {line}
                  </text>
                );
              // "… ↗ área": the arrow is a path in the slot the measure gave "↗ ", never a
              // system font's character; the words before and after it are text.
              const before = line.slice(0, at);
              const rest = line.slice(at + otherBranchMark.length);
              const slot = tableMeasure(otherBranchMark, style.meta);
              const beforeWidth = measure(before, style.meta);
              const total = beforeWidth + slot + measure(rest, style.meta);
              const start = right ? each.x : each.x - total;
              const size = style.meta.size;
              const arrowX = start + beforeWidth;
              return (
                <g key={`m${index}`}>
                  {before ? (
                    <text
                      x={round1(start)}
                      y={baseline}
                      textAnchor="start"
                      style={{ ...vizTextStyle(style.meta), fill }}
                    >
                      {before}
                    </text>
                  ) : null}
                  <path
                    d={otherBranchPath(
                      round1(arrowX + (slot - size) / 2 - 1),
                      round1(top + (style.metaLineHeight - size) / 2),
                      size
                    )}
                    style={{
                      fill: "none",
                      stroke: fill,
                      strokeWidth: 1.25,
                      strokeLinecap: "round",
                      strokeLinejoin: "round"
                    }}
                  />
                  <text
                    x={round1(arrowX + slot)}
                    y={baseline}
                    textAnchor="start"
                    style={{ ...vizTextStyle(style.meta), fill }}
                  >
                    {rest}
                  </text>
                </g>
              );
            })}
          </g>
        );
      })}
      {debug ? (
        <g aria-hidden="true" data-label-board-debug="">
          {layout.labels.map((each) => (
            <rect
              key={`l${each.id}`}
              x={round1(each.box.x0)}
              y={round1(each.box.y0)}
              width={round1(each.box.x1 - each.box.x0)}
              height={round1(each.box.y1 - each.box.y0)}
              style={{
                fill: "none",
                stroke: ink("--accent"),
                strokeWidth: 1,
                strokeDasharray: "3 2"
              }}
            />
          ))}
          {layout.headers.map((header) => (
            <rect
              key={`h${header.groupId}${header.side}`}
              x={round1(header.box.x0)}
              y={round1(header.box.y0)}
              width={round1(header.box.x1 - header.box.x0)}
              height={round1(header.box.y1 - header.box.y0)}
              style={{
                fill: "none",
                stroke: ink("--text-tertiary"),
                strokeWidth: 1,
                strokeDasharray: "2 2"
              }}
            />
          ))}
          {layout.marks.map((mark) => (
            <rect
              key={`k${mark.id}`}
              x={round1(mark.x - mark.outer)}
              y={round1(mark.y - mark.outer)}
              width={round1(mark.outer * 2)}
              height={round1(mark.outer * 2)}
              style={{ fill: "none", stroke: ink("--border-strong"), strokeWidth: 1 }}
            />
          ))}
        </g>
      ) : null}
    </svg>
  );
}

function Block({
  title,
  note,
  children,
  className,
  id
}: {
  title: string;
  /** A line under the title. */
  note?: string;
  children: ReactNode;
  className?: string;
  /** A target the screens tool's `--focus` can scroll to (focusable by script only). */
  id?: string;
}) {
  return (
    <section
      {...(id === undefined ? {} : { id, tabIndex: -1 })}
      className={`grid min-w-0 content-start gap-3 rounded-lg border border-border bg-surface p-4 [box-shadow:var(--shadow-sheet)] focus:outline-none ${className ?? ""}`}
    >
      <div className="grid gap-1">
        <h2 className="m-0 text-xs font-semibold text-secondary-foreground">{title}</h2>
        {note ? <p className="m-0 text-xs text-muted-foreground">{note}</p> : null}
      </div>
      {children}
    </section>
  );
}

/**
 * The height the sheet reserves for the sample frame in every state (`ChartFrame.reservedHeight`),
 * so empty, error and loading match the ready frame (round 4, item 3). Measured in the captures
 * (pt-BR and en, 960 and 1440): the ready frame's own content is 704 px and the loading skeleton's
 * 694; at 1440 the details card beside it is up to 814 px in success, so 750 keeps the frame card
 * (750 + 65 of padding, title and border) the taller of the two and the row one height everywhere.
 */
export const sampleFrameHeight = 750;

/**
 * Loading in the dial's own shape and size: the standfirst's line, two label columns around the
 * 424 px disc (C1-13), and the "Como ler" and footer lines, so the frame keeps the loaded height
 * (round 3, item 15: it was 35 px short) and nothing below it jumps.
 */
function DialSkeleton() {
  const column = (side: string) => (
    <div className={`grid w-48 content-center gap-5 ${side}`}>
      {["w-40", "w-32", "w-44", "w-36", "w-40", "w-28", "w-44"].map((width, index) => (
        <Skeleton key={index} className={width} />
      ))}
    </div>
  );
  return (
    <div className="grid gap-3" data-viz-dial-skeleton="">
      <Skeleton className="h-4 w-3/5" />
      <div className="flex h-[518px] items-center justify-center gap-6">
        {column("justify-items-end")}
        <Skeleton className="h-[424px] w-[424px] shrink-0" style={{ borderRadius: "50%" }} />
        {column("justify-items-start")}
      </div>
      <Skeleton className="h-3 w-2/5" />
      <Skeleton className="h-3 w-1/4" />
    </div>
  );
}

/**
 * The list twin's rows in the dial's reading order: clockwise from 12 o'clock (`sweepOrder`, the
 * order the keyboard cursor steps in; round 5, B4), or the sectors' order before there is a layout.
 */
export function rowsOf(
  translator: Translator,
  list: readonly FixtureNeighbour[],
  layout: SweepLayout | null = null
): ReadoutRow[] {
  const order = layout
    ? sweepOrder(layout)
    : round3Groups(list).flatMap((group) => group.items.map((item) => item.id));
  const indexed = list.map((item, index) => ({ item, index }));
  indexed.sort(
    (a, b) => order.indexOf(fixtureId(a.item, a.index)) - order.indexOf(fixtureId(b.item, b.index))
  );
  return indexed.map(({ item, index }) => {
    return {
      id: fixtureId(item, index),
      // The browser wraps a row's title: bound function words keep a line from ending on one.
      title: bindFunctionWords(titleIn(translator.locale, item.title), translator.locale),
      lead: <SwatchKindMark kind={stanceOf[item.kind]} hollow={item.suggested} size={18} />,
      // "sugerida" joins the kind on the meta line, as on the dial, so the right column holds one
      // short word and the title keeps its width (a 118 px column wrapped "even" alone in en).
      meta: item.suggested
        ? `${kindWord(translator, stanceOf[item.kind], 1)} · ${translator("viz.sample.suggested")}`
        : kindWord(translator, stanceOf[item.kind], 1),
      trailing: bandWord(translator, bandOf[item.band])
    };
  });
}

/**
 * The standfirst from the sample's own numbers (C1-10), adding to the headline, never repeating it
 * (round 3, item 4): "Apoiada por 3 notas e ligada a 2 outros ramos; pendentes: 1 apoio, 1
 * exemplo, 1 contradição." Each part drops when its count is zero; with nothing to say it is "".
 */
export function standfirstOf(translator: Translator, list: readonly FixtureNeighbour[]): string {
  const { locale } = translator;
  const supports = list.filter((item) => item.kind === "sup" && !item.suggested).length;
  const branches = new Set(list.filter(isCross).map((item) => item.path[0])).size;
  const facts = joinPhrases(locale, [
    supports > 0
      ? translator("viz.sample.supportedBy", {
          values: { notes: countPhrase(translator, "notes", supports) }
        })
      : "",
    branches > 0
      ? pluralize(
          translator,
          { one: "viz.sample.otherBranchesOne", other: "viz.sample.otherBranchesOther" },
          branches
        )
      : ""
  ]);
  const suggested = list.filter((item) => item.suggested);
  const byKind = kindOrder.flatMap((k) => {
    const count = suggested.filter((item) => stanceOf[item.kind] === k).length;
    return count > 0
      ? [`${formatCount(locale, count)}\u00a0${kindWord(translator, k, count)}`]
      : [];
  });
  const pending =
    byKind.length > 0
      ? translator("viz.sample.pending", { values: { kinds: byKind.join(", ") } })
      : "";
  const text = [facts, pending].filter(Boolean).join("; ");
  return text ? `${sentenceCase(text, locale)}.` : "";
}

function ScalesBlock({ translator }: { translator: Translator }) {
  const cells = [
    { step: 0, key: "viz.sample.cellNone" },
    { step: 1, key: "viz.sample.cellSome" },
    { step: 2, key: "viz.sample.cellMany" }
  ] as const;
  const deltaFont: VizFont = { family: "ui", size: 12, weight: 400 };
  return (
    <Block title={translator("viz.sample.blocks.scales")} className="@container">
      {/* Two columns once the card is wide (960 px, the card alone on its row); one at 1440. */}
      <div className="grid min-w-0 content-start gap-4 @3xl:grid-cols-2 @3xl:gap-x-8">
        <div className="grid min-w-0 content-start gap-4">
          {/* The kinds in the dial's clockwise order, read down each column (C1-11). */}
          <ul className="m-0 grid list-none grid-flow-col grid-rows-3 gap-x-4 gap-y-2 p-0 text-sm">
            {kindOrder.map((k) => {
              const scale = kind(k);
              return (
                <li key={k} className="flex items-center gap-2">
                  <span aria-hidden="true" className="inline-flex" style={{ color: scale.color }}>
                    <StanceGlyph stance={scale.glyph} />
                  </span>
                  <span style={{ color: scale.color }}>{kindWord(translator, k, 1)}</span>
                  <SwatchLine token={scale.token} />
                </li>
              );
            })}
          </ul>
          <div className="flex flex-wrap items-start gap-6 text-xs text-secondary-foreground">
            <figure className="m-0 grid gap-1">
              {/* One drawing of the five steps, with one caption: a sample of the ramp, not a key. */}
              <svg
                aria-hidden="true"
                width={126}
                height={14}
                viewBox="0 0 126 14"
                className="block"
                data-contrast-drawing=""
              >
                {[1, 2, 3, 4, 5].map((step, index) => (
                  <rect
                    key={step}
                    x={index * 26 + 0.5}
                    y={0.5}
                    width={21}
                    height={13}
                    rx={2}
                    style={{
                      fill: `var(${seq(step)})`,
                      stroke: step < 3 ? "var(--thread)" : "none",
                      strokeWidth: 1
                    }}
                  />
                ))}
              </svg>
              <figcaption>{translator("viz.sample.ramp")}</figcaption>
            </figure>
            <figure className="m-0 grid gap-1">
              {/* Equal columns, so each word sits under its own cell, and the caption centred under
              the three. The key cells keep the record's 1 px `--thread` outline; "nenhuma" (1.10:1)
              takes `--border-strong`, so it does not vanish on the light card (round 4, item 7). */}
              <span className="grid grid-cols-[repeat(3,4rem)] items-start">
                {cells.map(({ step, key }) => (
                  <span key={step} className="grid justify-items-center gap-1">
                    <SwatchBox
                      token={cell(step)}
                      outlined
                      strong={step === 0}
                      width={22}
                      height={14}
                    />
                    <span>{translator(key)}</span>
                  </span>
                ))}
              </span>
              <figcaption className="text-center" data-viz-cells-caption="">
                {translator("viz.sample.cells")}
              </figcaption>
            </figure>
          </div>
          <figure className="m-0 grid gap-1 text-xs text-secondary-foreground">
            {/* Each number stands at its bar's end: right of a rise, left of a fall, beside zero. */}
            <svg
              aria-hidden="true"
              width={160}
              height={54}
              viewBox="0 0 160 54"
              className="block"
              data-viz-delta=""
            >
              <line
                x1={80}
                y1={0}
                x2={80}
                y2={54}
                style={{ stroke: "var(--text-tertiary)", strokeWidth: 1 }}
              />
              {[3, -2, 0].map((value, row) => {
                const change = delta(value, { locale: translator.locale, pxPerUnit: 12 });
                const y = row * 18;
                const end = change.sign > 0 ? 80 + change.length : 80 - change.length;
                return (
                  <g key={value}>
                    {change.token ? (
                      <rect
                        x={change.sign > 0 ? 80 : end}
                        y={y + 5}
                        width={change.length}
                        height={8}
                        style={{ fill: `var(${change.token})` }}
                      />
                    ) : null}
                    <text
                      x={change.sign < 0 ? end - 4 : end + 4}
                      y={y + 13}
                      textAnchor={change.sign < 0 ? "end" : "start"}
                      style={{
                        ...vizTextStyle(deltaFont),
                        fill: "var(--text-secondary)",
                        fontVariantNumeric: "tabular-nums"
                      }}
                    >
                      {change.text}
                    </text>
                  </g>
                );
              })}
            </svg>
            <figcaption>{translator("viz.sample.delta")}</figcaption>
          </figure>
        </div>
        <div className="grid content-start gap-1 border-t border-border pt-3 @3xl:border-t-0 @3xl:border-l @3xl:pt-0 @3xl:pl-6">
          {/* The key of the full dial (T212): it draws spokes and arcs the sample above does not,
              so its "decidida" is a disc and spoke, not the sample's disc (round 4, item 12). */}
          <h3 className="m-0 text-xs font-semibold text-secondary-foreground">
            {translator("viz.sample.blocks.legend")}
          </h3>
          <p className="m-0 text-xs text-muted-foreground">{translator("viz.sample.legendNote")}</p>
          <HowToRead
            label={translator("viz.howToRead.label")}
            items={[
              {
                id: "decided",
                mark: <SwatchSpoke token={kind("supports").token} />,
                text: translator("viz.sample.decided")
              },
              {
                id: "suggested",
                mark: <SwatchSpoke token={kind("supports").token} dashed />,
                text: translator("viz.sample.suggested")
              },
              {
                id: "arc",
                mark: <SwatchArc tokens={[kind("supports").token, kind("contradicts").token]} />,
                text: translator("viz.sample.arc")
              },
              {
                id: "band",
                mark: <BandStrip words={bandWords(translator)} />,
                markText: bandWords(translator).join(", "),
                text: translator("viz.sample.ring")
              },
              {
                id: "branch",
                mark: <SwatchOtherBranch />,
                text: translator("viz.sample.otherBranch")
              }
            ]}
          />
        </div>
      </div>
    </Block>
  );
}

function HeadlinesBlock({ translator }: { translator: Translator }) {
  const names: VizCountName[] = [
    "notes",
    "connections",
    "suggestions",
    "topics",
    "subtopics",
    "andMore",
    "newThisWeek"
  ];
  return (
    <Block
      title={translator("viz.sample.blocks.headlines")}
      // What the table is for, so the card stretched to its row's height is not bare (round 5, C5).
      note={translator("viz.sample.headlinesNote")}
    >
      {/* Four equal columns. */}
      <table className="w-full table-fixed border-collapse text-xs text-secondary-foreground">
        <thead>
          <tr className="border-b border-border text-left text-muted-foreground">
            {[0, 1, 2, 40].map((count) => (
              <th key={count} scope="col" className="w-1/4 py-1 pr-3 font-normal tabular-nums">
                {formatCount(translator.locale, count)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {names.map((name) => (
            <tr key={name} className="border-b border-border last:border-b-0">
              {[0, 1, 2, 40].map((count) => (
                <td key={count} className="py-1 pr-3 align-top tabular-nums">
                  {pluralize(translator, vizHeadlineTemplates[name], count) || "—"}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </Block>
  );
}

/**
 * The reading panel while the sample loads, in the loaded panel's shape and height (title, path,
 * kind line, five rows, the "e mais" line, the sparkline), so the row it shares with the frame
 * does not grow when the sample arrives (round 3, item 15).
 */
function ReadoutSkeleton() {
  return (
    <div className="grid content-start gap-3" aria-hidden="true">
      <Skeleton className="h-5 w-11/12" />
      <Skeleton className="h-5 w-3/5" />
      <Skeleton className="h-3 w-4/5" />
      <Skeleton className="h-3 w-3/5" />
      <Skeleton className="mt-2 h-3 w-1/2" />
      <Skeleton className="mt-4 h-3 w-2/5" />
      {[0, 1, 2, 3, 4].map((row) => (
        <Skeleton key={row} className="h-14 w-full" />
      ))}
      <Skeleton className="h-3 w-2/5" />
      <Skeleton className="mt-4 h-6 w-3/4" />
    </div>
  );
}

/**
 * The reading panel's bare rows behind its empty or failed line (round 5, C1): five list rows drawn
 * as 1 px `--border-subtle` outlines, not in the skeleton's fill, so a still image does not read as
 * loading (round 6), hidden from assistive technology.
 */
function ListBackdrop() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 grid content-center gap-3"
      data-viz-list-backdrop=""
    >
      {[0, 1, 2, 3, 4].map((row) => (
        // Outlines only: filled rows read as the loading skeleton (round 6).
        <div key={row} className="h-14 rounded-md border border-border" />
      ))}
    </div>
  );
}

/** The reading panel lists this many rows, then "e mais N · Ver como lista". */
const readoutRows = 5;

/**
 * What a card that shows the sample says when the sample has nothing to show (round 3, item 6): a
 * skeleton while it loads, its own line when it is empty or failed, so no caption claims a drawing
 * that is not there.
 */
function StateLine({
  translator,
  status,
  skeleton
}: {
  translator: Translator;
  status: ChartState["status"];
  skeleton?: ReactNode;
}) {
  if (status === "ready") return null;
  if (status === "loading")
    return (
      skeleton ?? (
        <div className="grid gap-2" aria-hidden="true">
          <Skeleton className="h-4 w-4/5" />
          <Skeleton className="h-3 w-3/5" />
          <Skeleton className="h-3 w-2/3" />
        </div>
      )
    );
  return (
    <p className="m-0 text-sm text-secondary-foreground" data-viz-state-line={status}>
      {translator(status === "empty" ? "viz.sample.stateEmpty" : "viz.sample.stateError")}
    </p>
  );
}

type SampleState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; sample: VizSample };

/**
 * The sheet. `load` answers the sample (the screen module's fake `window.app`). `preloaded` starts
 * it in the ready (a sample) or error (an Error) state without loading, so a server render shows
 * that state (the tests'; the screen never passes it). `measureState` stands for the hook's answer
 * in a test (a canvas that failed: "unmeasured").
 */
export function VizPrimitivesSheet({
  translator,
  load: loadSample,
  preloaded,
  measureState
}: {
  translator: Translator;
  load: () => Promise<VizSample>;
  preloaded?: VizSample | Error;
  measureState?: VizMeasureState;
}) {
  const [state, setState] = useState<SampleState>(() =>
    preloaded === undefined
      ? { status: "loading" }
      : preloaded instanceof Error
        ? { status: "error", message: preloaded.message }
        : { status: "ready", sample: preloaded }
  );
  const [view, setView] = useState<ChartView>("chart");
  // The table lays out every bundled text; the canvas is the drift probe (round 5, A1).
  const hooked = useVizMeasureState(tableMeasure);
  const { measure, probe, source } = measureState ?? hooked;
  // The canvas failed in a renderer (not a server render, where the table is the measure).
  const canvasFailed = source === "failed";
  const fetchSample = useCallback(() => {
    loadSample().then(
      (sample) => setState({ status: "ready", sample }),
      (error: unknown) =>
        setState({
          status: "error",
          message: error instanceof Error ? error.message : String(error)
        })
    );
  }, [loadSample]);
  const loadOnMount = preloaded === undefined;
  useEffect(() => {
    if (loadOnMount) fetchSample();
  }, [fetchSample, loadOnMount]);
  const retry = useCallback(() => {
    setState({ status: "loading" });
    fetchSample();
  }, [fetchSample]);

  const sample = state.status === "ready" ? state.sample : null;
  const layouts = useMemo(() => {
    if (!sample || !measure || sample.neighbours11.length === 0) return null;
    const full = sampleLayout(translator, sample.neighbours11, measure);
    const dense = sampleLayout(translator, sample.neighbours40, measure);
    // The ring words with their layouts, once per layout (round 5, B1).
    return {
      full,
      dense,
      fullWords: ringWordsOf(translator, false, measure, full),
      denseWords: ringWordsOf(translator, true, measure, dense)
    };
  }, [sample, measure, translator]);
  // The probe: the canvas against the table over every drawn text (the table where there is no
  // canvas, a server render, so it reads 0.00 there).
  const driftMeasure = probe ?? (canvasFailed ? null : measure);
  const drift = useMemo(
    () =>
      layouts && driftMeasure
        ? labelDrift(driftMeasure, [
            ...drawnTexts(layouts.full, false),
            ...drawnTexts(layouts.dense, true),
            ...[...layouts.fullWords, ...layouts.denseWords].map((word) => ({
              text: word.text,
              font: ringWordFont
            }))
          ])
        : null,
    [layouts, driftMeasure]
  );

  const kickerPlain = translator("viz.sample.kickerPlain");
  const centreTitle = titleIn(translator.locale, round3Centre.title);
  const chartState: ChartState =
    state.status === "error"
      ? {
          status: "error",
          // One cause on the whole sheet: the load failed (round 4, item 4).
          message: translator("viz.sample.loadFailed"),
          kept: translator("viz.states.errorKept"),
          details: state.message,
          onRetry: retry
        }
      : !sample || !measure
        ? { status: "loading" }
        : sample.neighbours11.length === 0
          ? {
              status: "empty",
              headline: translator("viz.sample.emptyHeadline"),
              body: translator("viz.sample.emptyBody"),
              action: <Button variant="secondary">{translator("viz.sample.emptyAction")}</Button>
            }
          : { status: "ready" };
  const sheetState = canvasFailed
    ? "error"
    : chartState.status === "ready"
      ? "success"
      : chartState.status;
  const list = sample?.neighbours11 ?? [];
  const suggestions = list.filter((item) => item.suggested).length;
  const ready = chartState.status === "ready";
  // Kicker and headline stay in empty and error, so the person knows which chart it is (C2-12).
  const kicker = ready
    ? translator("viz.sample.kicker", {
        values: { connections: countPhrase(translator, "connections", list.length) }
      })
    : chartState.status === "loading"
      ? ""
      : kickerPlain;
  const headline = ready
    ? sentenceCase(
        pluralize(
          translator,
          { one: "viz.sample.headlineOne", other: "viz.sample.headlineOther" },
          suggestions,
          {
            suggestions: countPhrase(translator, "suggestions", suggestions),
            connections: countPhrase(translator, "connections", list.length)
          }
        ),
        translator.locale
      )
    : chartState.status === "loading"
      ? ""
      : centreTitle;
  const rows = rowsOf(translator, list, layouts?.full ?? null);
  const selectedId = layouts?.full.labels.find((each) => each.selected)?.id ?? null;
  const selected = list.find((item, index) => fixtureId(item, index) === selectedId);
  const footer = list.length
    ? `${countPhrase(translator, "connections", list.length)}, ${pluralize(
        translator,
        { one: "viz.sample.footerSuggestedOne", other: "viz.sample.footerSuggestedOther" },
        suggestions
      )}`
    : "";
  const driftText =
    drift === null
      ? null
      : new Intl.NumberFormat(translator.locale, {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2
        }).format(drift);
  const driftAttribute = canvasFailed ? "unmeasured" : drift === null ? null : drift.toFixed(2);
  const lastValue = sample?.sparkline.at(-1) ?? 0;

  return (
    <div
      data-surface="viz-primitives"
      data-state={sheetState}
      {...(driftAttribute === null ? {} : { "data-label-drift-px": driftAttribute })}
      // The gallery is its own scroll container with a stable gutter, so a state with less to
      // scroll (error) does not widen every card by the scrollbar's width (round 4, item 3).
      className="grid h-full min-w-0 content-start gap-4 overflow-y-auto bg-background p-6 text-foreground [scrollbar-gutter:stable]"
    >
      <h1 className="m-0 font-reading text-2xl font-semibold">{translator("viz.sample.title")}</h1>
      {canvasFailed ? (
        <p role="alert" className="m-0 text-sm text-secondary-foreground">
          {translator("viz.sample.driftUnmeasured")}
        </p>
      ) : null}
      <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <Block id="viz-frame" title={translator("viz.sample.blocks.chart")}>
          <ChartFrame
            t={translator}
            label={translator("viz.sample.blocks.chart")}
            kicker={kicker}
            headline={headline}
            standfirst={layouts ? standfirstOf(translator, list) : ""}
            state={chartState}
            reservedHeight={sampleFrameHeight}
            backdrop={
              <DialBackdrop
                bands={[146, 182]}
                rings={[round3Rings.full.alta, round3Rings.full.média, round3Rings.full.baixa]}
                disc={discOf(false)}
              />
            }
            chart={
              layouts && measure ? (
                // Centred in what the reserved height leaves the body (round 4, item 3).
                <div className="flex flex-1 items-center">
                  <DialSample
                    layout={layouts.full}
                    list={list}
                    label={headline}
                    measure={measure}
                    ringWords={layouts.fullWords}
                  />
                </div>
              ) : null
            }
            table={<ReadoutList label={translator("viz.sample.listLabel")} rows={rows} />}
            twin="list"
            view={view}
            onViewChange={setView}
            howToRead={
              <HowToRead
                label={translator("viz.howToRead.label")}
                items={[
                  {
                    id: "decided",
                    mark: <SwatchKindMark kind="supports" />,
                    text: translator("viz.sample.decided")
                  },
                  {
                    // An open ring in the key, so it reads as hollow beside the solid disc at 1x;
                    // on the dial the hollow disc keeps its glyph in the hue (round 4, item 1).
                    id: "suggested",
                    mark: <SwatchKindMark kind="supports" hollow glyph={false} />,
                    text: translator("viz.sample.suggested")
                  },
                  {
                    id: "ring",
                    mark: <BandStrip words={bandWords(translator)} />,
                    markText: bandWords(translator).join(", "),
                    text: translator("viz.sample.ring")
                  },
                  {
                    id: "branch",
                    mark: <SwatchOtherBranch />,
                    text: translator("viz.sample.otherBranch")
                  }
                ]}
              />
            }
            footer={footer}
            skeleton={<DialSkeleton />}
          />
        </Block>
        <Block title={translator("viz.sample.blocks.details")}>
          {/* As tall in every state and language, so the row it shares with the frame never
              moves (round 3, item 15; round 4, item 3); empty or failed, its line sits centred
              over the list's bare rows, as the frame's block over the bare dial (round 5, C1). */}
          <div
            className={`relative grid min-h-[670px] gap-3 ${
              chartState.status === "empty" || chartState.status === "error"
                ? "content-center"
                : "content-start"
            }`}
          >
            {selected && layouts ? (
              <Readout
                label={translator("viz.readout.label")}
                title={titleIn(translator.locale, selected.title)}
                path={selected.path.map((place) => placeIn(translator.locale, place))}
                lines={[
                  `${kindPhrase(translator, stanceOf[selected.kind], 1, "readout")} · ${bandPhrase(
                    translator,
                    bandOf[selected.band]
                  )}`
                ]}
              >
                <ReadoutSection
                  title={translator("viz.sample.listLabel")}
                  count={formatCount(translator.locale, rows.length)}
                >
                  <p className="m-0 text-xs tabular-nums text-secondary-foreground">
                    {`${pluralize(
                      translator,
                      { one: "viz.sample.decidedCountOne", other: "viz.sample.decidedCountOther" },
                      list.length - suggestions
                    )} · ${pluralize(
                      translator,
                      {
                        one: "viz.sample.suggestedCountOne",
                        other: "viz.sample.suggestedCountOther"
                      },
                      suggestions
                    )}`}
                  </p>
                  <ReadoutList
                    label={translator("viz.sample.listLabel")}
                    rows={rows.slice(0, readoutRows)}
                    selectedId={selectedId}
                  />
                  {rows.length > readoutRows ? (
                    // The rest is one switch away: the same twin switch as the frame's footer, so
                    // the count in the section's title and what shows agree (round 3, item 3).
                    <p
                      className="m-0 flex flex-wrap items-center gap-x-1 text-xs text-secondary-foreground"
                      data-viz-readout-more=""
                    >
                      <span>{countPhrase(translator, "andMore", rows.length - readoutRows)}</span>
                      <span aria-hidden="true">·</span>
                      <Button variant="link" size="sm" onClick={() => setView("table")}>
                        {translator("viz.chart.showList")}
                      </Button>
                    </p>
                  ) : null}
                </ReadoutSection>
              </Readout>
            ) : chartState.status === "empty" || chartState.status === "error" ? (
              <>
                <ListBackdrop />
                <div className="relative rounded-lg border border-border bg-surface p-4">
                  <StateLine translator={translator} status={chartState.status} />
                </div>
              </>
            ) : (
              <StateLine
                translator={translator}
                status={chartState.status}
                skeleton={<ReadoutSkeleton />}
              />
            )}
            {sample && sample.sparkline.length > 0 ? (
              <figure className="m-0 grid gap-1">
                <Sparkline
                  values={sample.sparkline}
                  label={translator("viz.sample.sparkline", {
                    values: {
                      first: formatCount(translator.locale, sample.sparkline[0] ?? 0),
                      last: formatCount(translator.locale, lastValue)
                    }
                  })}
                  lastText={translator("viz.sample.today", {
                    values: { count: formatCount(translator.locale, lastValue) }
                  })}
                  width={220}
                />
                <figcaption className="text-xs text-secondary-foreground">
                  {translator("viz.sample.sparklineCaption")}
                </figcaption>
              </figure>
            ) : null}
          </div>
          {/* A pinned 48 px swatch column: the caption starts at the same x in every language. */}
          <figure className="m-0 grid grid-cols-[48px_minmax(0,1fr)] items-center gap-3 text-xs text-secondary-foreground">
            <svg aria-hidden="true" width={48} height={48} viewBox="0 0 48 48" className="block">
              <circle cx={24} cy={24} r={8} style={{ fill: kind("extends").color }} />
              <SvgFocusRing shape={{ kind: "circle", cx: 24, cy: 24, r: 8 }} />
            </svg>
            <figcaption>{translator("viz.sample.focus")}</figcaption>
          </figure>
        </Block>
      </div>
      <Block
        id="viz-label-board"
        title={translator("viz.sample.blocks.board")}
        // The note claims the drawing below: only when it is drawn (round 3, item 6).
        {...(layouts && measure ? { note: translator("viz.sample.boardNote") } : {})}
      >
        {!(layouts && measure) ? (
          <StateLine
            translator={translator}
            status={chartState.status === "ready" ? "loading" : chartState.status}
            skeleton={<Skeleton className="h-[480px] w-full" />}
          />
        ) : null}
        {layouts && measure ? (
          <>
            <DialSample
              layout={layouts.dense}
              list={sample?.neighbours40 ?? []}
              label={translator("viz.sample.blocks.board")}
              measure={measure}
              ringWords={layouts.denseWords}
              debug
            />
            <HowToRead
              label={translator("viz.howToRead.label")}
              items={[
                {
                  id: "labels",
                  mark: <SwatchLine token="--accent" dashed strokeWidth={1} />,
                  text: translator("viz.sample.debugLabels")
                },
                {
                  id: "marks",
                  // The square the board draws around each mark.
                  mark: (
                    <svg width={12} height={12} viewBox="0 0 12 12" className="block">
                      <rect
                        x={2.5}
                        y={2.5}
                        width={7}
                        height={7}
                        style={{ fill: "none", stroke: "var(--border-strong)", strokeWidth: 1 }}
                      />
                    </svg>
                  ),
                  text: translator("viz.sample.debugMarks")
                },
                {
                  id: "lines",
                  // The dial's dense-regime leaders are registered at 2:1 (D21, `vizLeaderOnBands`).
                  mark: (
                    <SwatchLine token={leaderToken} strokeWidth={1} exception="vizLeaderOnBands" />
                  ),
                  text: translator("viz.sample.debugLines")
                }
              ]}
            />
            {driftText !== null ? (
              <p className="m-0 text-xs tabular-nums text-secondary-foreground">
                {translator("viz.sample.drift", { values: { px: driftText } })}
              </p>
            ) : null}
          </>
        ) : null}
      </Block>
      <div
        id="viz-lower"
        tabIndex={-1}
        // One row, tops aligned, the shorter card stretched to the taller (round 4, item 10).
        className="grid min-w-0 gap-4 focus:outline-none xl:grid-cols-2"
      >
        <ScalesBlock translator={translator} />
        <HeadlinesBlock translator={translator} />
      </div>
    </div>
  );
}
