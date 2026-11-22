import {
  createContext,
  memo,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject
} from "react";
import { CornerDownLeft, Crosshair, ListChecks } from "lucide-react";
import type { RelationDetail } from "@app/domain";
import type { Translator } from "@app/i18n";

import { cn } from "../../../lib/cn";
import { useObjectChanged } from "../../../lib/object-events";
import { Button } from "../../ui/button";
import { StanceGlyph } from "../../ui/glyphs";
import { Skeleton, skeletonDelayMs, useAfterDelay } from "../../ui/skeleton";
import { Tooltip } from "../../ui/tooltip";
import { DialBackdrop } from "../backdrop";
import { ChartFrame, type ChartState, type ChartView } from "../chart-frame";
import { cursorStep, useChartCursor } from "../chart-cursor";
import { fullWindowCorner } from "../full-window";
import { SvgFocusRing } from "../focus-ring";
import {
  baselineOf,
  tableMeasure,
  useVizMeasureState,
  vizTextStyle,
  type MeasureText,
  type VizFont
} from "../font-metrics";
import { countPhrase, formatCount } from "../headline";
import {
  HowToRead,
  SwatchArc,
  SwatchKindMark,
  SwatchSpoke,
  otherBranchPath,
  type HowToReadItem
} from "../how-to-read";
import { round1, sweepStyles, type SweepLabel, type SweepMark } from "../label-board";
import { Readout, ReadoutList, type ReadoutRow } from "../readout";
import { bandFills, bandWord, bandWords, kind as kindScale, leaderToken } from "../scales";
import {
  centreCard,
  dialGeometry,
  dialRegime,
  ringWordFont,
  wideHostFrom,
  layoutDial,
  type DialLayout,
  type DialSize
} from "./dial-layout";
import {
  buildDialModel,
  confidenceText,
  connectionsLine,
  kicker as kickerText,
  openingSelection,
  otherBranchPrefix,
  plainKicker,
  relationPhrase,
  selectionPhrase,
  sectorHeader,
  sectorSuggested,
  sectors,
  standfirst,
  topicName,
  truncationNote,
  type DialBand,
  type DialModel,
  type DialNeighbour
} from "./dial-model";
import {
  useElementWidth,
  useKnownNote,
  useNeighbourhood,
  useRelationDetails,
  type KnownNote
} from "./dial-reads";

/**
 * Map › Grafo › "Centro: uma nota" (F6 T212, D7; design §5.1): the dial. One note at the centre,
 * its connections around it by kind (sectors clockwise from 12 o'clock, each with its arc and
 * header) and by confidence (the ring a mark sits on), every neighbour named by a placed label.
 * The figure is a chart on the sheet (kicker, the note's title as headline, the standfirst from its
 * own counts, "Como ler", the list twin), with the inspector beside it.
 *
 * Interaction (T212 round 2): the readout follows the SELECTION only. Arrows move the selection
 * (focus and selection are one for the keyboard), Page Up and Page Down jump by sector, Enter opens
 * the note, a click selects. Hover only rings the mark, lifts its label and leader and gives a cut
 * name its whole title as a tooltip. Up to 12 neighbours one is always selected; 13-40 open with
 * none ("Leitura") until the first arrow or click, and Esc goes back to it.
 */

export const dialSurfaceId = "map-dial";

const ink = (token: string) => `var(${token})`;

/** The fill of the band a radius lies in: alta, média, or the sheet. */
function bandFillAt(r: number, bands: readonly [number, number]): string {
  return r <= bands[0] ? "--viz-band-1" : r <= bands[1] ? "--viz-band-2" : "--surface-raised";
}

const cardHere: VizFont = { family: "ui", size: 12, weight: 550, tracking: 0.06, caps: true };
const cardTitle: VizFont = { family: "reading", size: 16, weight: 550 };
/** The centre card's faces, for the "no chart text under 12 px" test. */
export const centreCardFonts: readonly VizFont[] = [cardHere, cardTitle];

/** One neighbour's mark: a disc (≤12), a dot (13-40), or a square for an unknown confidence. */
function Mark({
  item,
  x,
  y,
  dense,
  sheet
}: {
  item: DialNeighbour;
  x: number;
  y: number;
  dense: boolean;
  sheet: string;
}) {
  const scale = kindScale(item.kind);
  const r = dense ? 4 : 8;
  const at = (value: number) => round1(value);
  if (item.band === "unknown") {
    const side = dense ? 8 : 14;
    const glyph = dense ? 0 : 10;
    return (
      <g data-viz-mark={item.kind} data-dial-unknown="">
        <rect
          x={at(x - side / 2 + (item.suggested ? 1 : 0))}
          y={at(y - side / 2 + (item.suggested ? 1 : 0))}
          width={item.suggested ? side - 2 : side}
          height={item.suggested ? side - 2 : side}
          rx={dense ? 1 : 2}
          style={
            item.suggested
              ? { fill: ink(sheet), stroke: scale.color, strokeWidth: dense ? 1.75 : 2 }
              : { fill: scale.color }
          }
        />
        {glyph > 0 ? (
          <g
            transform={`translate(${at(x - glyph / 2)} ${at(y - glyph / 2)})`}
            style={{ color: item.suggested ? scale.color : ink(sheet) }}
          >
            <StanceGlyph stance={scale.glyph} size={glyph} />
          </g>
        ) : null}
      </g>
    );
  }
  if (!dense) {
    // The knocked-out glyph of `KindMark`, drawn here so the hollow disc sits on its band.
    const glyph = 10;
    return (
      <g data-viz-mark={item.kind} {...(item.suggested ? { "data-viz-mark-hollow": "" } : {})}>
        {item.suggested ? (
          <circle
            cx={at(x)}
            cy={at(y)}
            r={r - 1}
            style={{ fill: ink(sheet), stroke: scale.color, strokeWidth: 2 }}
          />
        ) : (
          <circle cx={at(x)} cy={at(y)} r={r} style={{ fill: scale.color }} />
        )}
        <g
          transform={`translate(${at(x - glyph / 2)} ${at(y - glyph / 2)})`}
          style={{ color: item.suggested ? scale.color : ink(sheet) }}
        >
          <StanceGlyph stance={scale.glyph} size={glyph} />
        </g>
      </g>
    );
  }
  return item.suggested ? (
    <circle
      data-viz-mark={item.kind}
      data-viz-mark-hollow=""
      cx={at(x)}
      cy={at(y)}
      r={r - 0.5}
      style={{ fill: ink(sheet), stroke: scale.color, strokeWidth: 1.75 }}
    />
  ) : (
    <circle data-viz-mark={item.kind} cx={at(x)} cy={at(y)} r={r} style={{ fill: scale.color }} />
  );
}

/** A line of text; "↗ área" (or "↗ name" at density) draws its arrow as a path in its slot. */
function MetaLine({
  line,
  x,
  top,
  align,
  font,
  lineHeight,
  fill,
  measure
}: {
  line: string;
  x: number;
  top: number;
  align: "start" | "end";
  font: VizFont;
  lineHeight: number;
  fill: string;
  measure: MeasureText;
}) {
  const baseline = round1(baselineOf(top, lineHeight, font));
  // The arrow stands before a meta part ("↗ Ciência aberta") or after a dense name ("Título ↗").
  const at = line.indexOf(otherBranchPrefix.trim());
  if (at < 0)
    return (
      <text x={round1(x)} y={baseline} textAnchor={align} style={{ ...vizTextStyle(font), fill }}>
        {line}
      </text>
    );
  const before = line.slice(0, at);
  const rest = line.slice(at + 1).replace(/^ /u, "");
  const slot = tableMeasure(otherBranchPrefix, font);
  const beforeWidth = measure(before, font);
  const total = beforeWidth + slot + measure(rest, font);
  const start = align === "start" ? x : x - total;
  const arrowX = start + beforeWidth;
  return (
    <g>
      {before ? (
        <text
          x={round1(start)}
          y={baseline}
          textAnchor="start"
          style={{ ...vizTextStyle(font), fill }}
        >
          {before}
        </text>
      ) : null}
      <path
        d={otherBranchPath(
          round1(arrowX + (slot - font.size) / 2 - 1),
          round1(top + (lineHeight - font.size) / 2),
          font.size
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
        style={{ ...vizTextStyle(font), fill }}
      >
        {rest}
      </text>
    </g>
  );
}

/** The accessible name of one neighbour on the dial: its title, relation and confidence. */
export function itemLabel(t: Translator, item: DialNeighbour): string {
  return [
    item.title,
    relationPhrase(t, item.kind, item.direction),
    item.suggested ? t("map.grafo.center.meta.suggested") : null,
    confidenceText(t, item.band, null)
  ]
    .filter(Boolean)
    .join(", ");
}

/**
 * Everything of the dial that no selection or hover changes: the disc, bands and rings, leaders,
 * arcs, spokes (≤12), the ring words, the centre card and the kind headers. Memoised on the
 * layout, so a hover re-renders two marks and the overlay, never this.
 */
const DialBase = memo(function DialBase({ t, layout }: { t: Translator; layout: DialLayout }) {
  const { geometry, sweep } = layout;
  const { cx, cy, bands, rings, disc } = geometry;
  const dense = geometry.regime === "dense";
  const style = sweepStyles[geometry.regime];
  const cardX = cx - centreCard.width / 2;
  const cardY = cy - centreCard.height / 2;
  return (
    <g aria-hidden="true">
      <circle
        cx={cx}
        cy={cy}
        r={disc}
        style={{ fill: ink("--surface-raised"), stroke: ink("--thread"), strokeWidth: 1 }}
      />
      <circle cx={cx} cy={cy} r={bands[1]} style={{ fill: ink("--viz-band-2") }} />
      <circle cx={cx} cy={cy} r={bands[0]} style={{ fill: ink("--viz-band-1") }} />
      {[rings.high, rings.medium, rings.low].map((r) => (
        <circle
          key={r}
          cx={cx}
          cy={cy}
          r={r}
          style={{ fill: "none", stroke: ink("--thread"), strokeWidth: 1 }}
        />
      ))}
      {sweep.leaders.map((leader) => (
        <line
          key={leader.id}
          x1={round1(leader.x1)}
          y1={round1(leader.y1)}
          x2={round1(leader.x2)}
          y2={round1(leader.y2)}
          style={{ stroke: ink(dense ? leaderToken : "--thread"), strokeWidth: 1 }}
        />
      ))}
      {layout.arcs.map((arc) => (
        <path
          key={`${arc.kind}${arc.side}`}
          d={arc.d}
          data-dial-arc={arc.kind}
          style={{
            fill: "none",
            stroke: kindScale(arc.kind as DialNeighbour["kind"]).color,
            strokeWidth: geometry.arcWidth
          }}
        />
      ))}
      {dense
        ? null
        : layout.spokes.map((spoke) => (
            <line
              key={spoke.id}
              x1={spoke.x1}
              y1={spoke.y1}
              x2={spoke.x2}
              y2={spoke.y2}
              data-dial-spoke=""
              style={{
                stroke: ink("--border-strong"),
                strokeWidth: spoke.width,
                ...(spoke.dashed ? { strokeDasharray: "6 4" } : {})
              }}
            />
          ))}
      {layout.ringWords.map((word) => (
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
      {/* The centre card: "Você está aqui" over "esta nota"; the title is the headline above. */}
      <rect
        x={cardX - centreCard.halo}
        y={cardY - centreCard.halo}
        width={centreCard.width + 2 * centreCard.halo}
        height={centreCard.height + 2 * centreCard.halo}
        rx={centreCard.radius + centreCard.halo}
        style={{ fill: ink("--surface-selected") }}
      />
      <rect
        x={cardX}
        y={cardY}
        width={centreCard.width}
        height={centreCard.height}
        rx={centreCard.radius}
        style={{ fill: ink("--surface-raised"), stroke: ink("--accent"), strokeWidth: 2 }}
      />
      <text
        x={cx}
        y={round1(baselineOf(cardY + 11, 16, cardHere))}
        textAnchor="middle"
        style={{ ...vizTextStyle(cardHere), fill: ink("--accent") }}
      >
        {t("map.grafo.center.card.here").toLocaleUpperCase(t.locale)}
      </text>
      <text
        x={cx}
        y={round1(baselineOf(cardY + 29, 21, cardTitle))}
        textAnchor="middle"
        style={{ ...vizTextStyle(cardTitle), fill: ink("--text-primary") }}
      >
        {t("map.grafo.center.card.thisNote")}
      </text>
      {sweep.headers.map((header) => {
        const scale = kindScale(header.groupId as DialNeighbour["kind"]);
        const right = header.side === "R";
        const glyphSize = 12;
        const lineHeight = header.height / header.lines.length;
        // The glyph touches the first line's words (T212 round 4): on the left it stands before
        // the right-aligned phrase, not at the box's far edge; a second line aligns with the text.
        const firstWidth = header.lineWidths[0] ?? header.width;
        return (
          <g key={`${header.groupId}${header.side}`} data-viz-header={header.groupId}>
            <g
              transform={`translate(${round1(
                right ? header.x : header.x - firstWidth - style.headerGlyph
              )} ${round1(header.top + (lineHeight - glyphSize) / 2)})`}
              style={{ color: scale.color }}
            >
              <StanceGlyph stance={scale.glyph} size={glyphSize} />
            </g>
            {header.lines.map((line, index) => {
              const secondary = header.subheader && index > 0;
              return (
                <text
                  key={index}
                  x={round1(right ? header.x + style.headerGlyph : header.x)}
                  y={round1(baselineOf(header.top + index * lineHeight, lineHeight, style.header))}
                  textAnchor={right ? "start" : "end"}
                  data-viz-subheader={secondary ? "" : undefined}
                  style={{
                    ...vizTextStyle(secondary ? { ...style.header, weight: 400 } : style.header),
                    fill: secondary ? ink("--text-secondary") : scale.color
                  }}
                >
                  {line}
                </text>
              );
            })}
          </g>
        );
      })}
    </g>
  );
});

/** The selected neighbour's accent leader and spoke, and the hovered one's lifted leader. */
function DialOverlay({
  layout,
  selectedId,
  hoverId
}: {
  layout: DialLayout;
  selectedId: string | null;
  hoverId: string | null;
}) {
  const leader = (id: string | null) =>
    id ? layout.sweep.leaders.find((each) => each.id === id) : undefined;
  const spoke = selectedId ? layout.spokes.find((each) => each.id === selectedId) : undefined;
  const hovered = hoverId !== selectedId ? leader(hoverId) : undefined;
  const selected = leader(selectedId);
  return (
    <g aria-hidden="true" data-dial-overlay="">
      {hovered ? (
        <line
          x1={round1(hovered.x1)}
          y1={round1(hovered.y1)}
          x2={round1(hovered.x2)}
          y2={round1(hovered.y2)}
          style={{ stroke: ink("--text-tertiary"), strokeWidth: 1.25 }}
        />
      ) : null}
      {selected ? (
        <line
          x1={round1(selected.x1)}
          y1={round1(selected.y1)}
          x2={round1(selected.x2)}
          y2={round1(selected.y2)}
          style={{ stroke: ink("--accent"), strokeWidth: 1.25 }}
        />
      ) : null}
      {spoke ? (
        <line
          x1={spoke.x1}
          y1={spoke.y1}
          x2={spoke.x2}
          y2={spoke.y2}
          data-dial-spoke-selected=""
          style={{
            stroke: ink("--accent"),
            strokeWidth: 2.5,
            ...(spoke.dashed ? { strokeDasharray: "6 4" } : {})
          }}
        />
      ) : null}
    </g>
  );
}

/** What a neighbour's group hands back to the dial: its key, focus, pointer and element. */
interface ItemHandlers {
  onKey: (id: string, event: KeyboardEvent) => void;
  onFocus: (id: string) => void;
  onPick: (id: string) => void;
  /** A pointer press: the focus it brings is the click's, which selects and speaks once. */
  onPress: (id: string) => void;
  onHover: (id: string | null) => void;
  onRef: (id: string, element: Element | null) => void;
}

/**
 * One neighbour: its mark, label and hit area, a focusable group. Selection draws the accent ring,
 * the label bar; hover a neutral ring and a lifted label; keyboard focus (focus-visible) a 2 px
 * accent ring outside the mark with its gap, and a 1 px accent outline around the label. Memoised:
 * only the neighbours whose state changed re-render.
 */
/** The chart card a cut label's tooltip stays inside (T212 round 4). */
const DialBoundary = createContext<Element | null>(null);

const DialItem = memo(function DialItem({
  t,
  item,
  label,
  mark,
  dense,
  bands,
  measure,
  selected,
  hovered,
  tabStop,
  handlers
}: {
  t: Translator;
  item: DialNeighbour;
  label: SweepLabel;
  mark: SweepMark;
  dense: boolean;
  bands: readonly [number, number];
  measure: MeasureText;
  selected: boolean;
  hovered: boolean;
  tabStop: boolean;
  handlers: ItemHandlers;
}) {
  const style = sweepStyles[dense ? "dense" : "full"];
  const boundary = useContext(DialBoundary);
  const right = label.side === "R";
  const sheet = bandFillAt(mark.ring, bands);
  const r = dense ? 4 : 8;
  const ref = useCallback(
    (element: Element | null) => handlers.onRef(item.id, element),
    [handlers, item.id]
  );
  const box = label.box;
  // The sweep's own line height (above 30 neighbours it is 15, not the face's 16).
  const lineHeight = dense ? label.height / Math.max(1, label.lines.length) : style.lineHeight;
  const group = (
    <g
      ref={ref}
      role="button"
      tabIndex={tabStop ? 0 : -1}
      aria-label={itemLabel(t, item)}
      aria-pressed={selected}
      data-dial-item={item.id}
      data-dial-selected={selected ? "" : undefined}
      data-dial-hover={hovered ? "" : undefined}
      data-dial-suggested={item.suggested ? "" : undefined}
      className="group cursor-pointer outline-none"
      onKeyDown={(event) => handlers.onKey(item.id, event)}
      onFocus={() => handlers.onFocus(item.id)}
      onClick={() => handlers.onPick(item.id)}
      onPointerDown={() => handlers.onPress(item.id)}
      onPointerEnter={() => handlers.onHover(item.id)}
      onPointerLeave={() => handlers.onHover(null)}
    >
      {hovered && !selected ? (
        <rect
          x={round1(box.x0 - 3)}
          y={round1(box.y0 - 1)}
          width={round1(box.x1 - box.x0 + 6)}
          height={round1(box.y1 - box.y0 + 2)}
          rx={3}
          data-dial-hover-plate=""
          style={{ fill: ink("--surface-hover") }}
        />
      ) : null}
      {selected ? (
        <circle
          cx={round1(mark.x)}
          cy={round1(mark.y)}
          r={r + 3}
          data-dial-selection-ring=""
          style={{ fill: ink(sheet), stroke: ink("--accent"), strokeWidth: 2 }}
        />
      ) : hovered ? (
        <circle
          cx={round1(mark.x)}
          cy={round1(mark.y)}
          r={r + 3}
          style={{ fill: ink(sheet), stroke: ink("--border-strong"), strokeWidth: 1.5 }}
        />
      ) : null}
      <Mark item={item} x={mark.x} y={mark.y} dense={dense} sheet={sheet} />
      {selected ? (
        <rect
          x={round1(right ? label.x - 5 : label.x + 3)}
          y={round1(label.top)}
          width={2}
          height={round1(label.height)}
          rx={1}
          data-dial-selection-bar=""
          style={{ fill: ink("--accent") }}
        />
      ) : null}
      {label.lines.map((line, index) => (
        <MetaLine
          key={`t${index}`}
          line={line}
          x={label.x}
          top={label.top + index * lineHeight}
          align={label.align}
          font={style.label}
          lineHeight={lineHeight}
          fill={ink("--text-primary")}
          measure={measure}
        />
      ))}
      {label.meta.map((line, index) => (
        <MetaLine
          key={`m${index}`}
          line={line}
          x={label.x}
          top={label.top + label.lines.length * style.lineHeight + index * style.metaLineHeight}
          align={label.align}
          font={style.meta}
          lineHeight={style.metaLineHeight}
          fill={ink(
            item.otherBranch && line.includes(otherBranchPrefix)
              ? "--text-secondary"
              : "--text-tertiary"
          )}
          measure={measure}
        />
      ))}
      {/* The hit area: the label's box and a 24 px circle around the mark. */}
      <rect
        data-dial-hit=""
        x={round1(box.x0 - 4)}
        y={round1(box.y0 - 2)}
        width={round1(box.x1 - box.x0 + 8)}
        height={round1(box.y1 - box.y0 + 4)}
        style={{ fill: "none", pointerEvents: "all" }}
      />
      <circle
        cx={round1(mark.x)}
        cy={round1(mark.y)}
        r={12}
        style={{ fill: "none", pointerEvents: "all" }}
      />
      <g className="hidden group-focus-visible:inline" data-dial-focus="">
        <SvgFocusRing
          shape={{ kind: "circle", cx: round1(mark.x), cy: round1(mark.y), r: r + 5 }}
        />
        <rect
          x={round1(box.x0 - 4)}
          y={round1(box.y0 - 2)}
          width={round1(box.x1 - box.x0 + 8)}
          height={round1(box.y1 - box.y0 + 4)}
          rx={3}
          style={{ fill: "none", stroke: ink("--accent"), strokeWidth: 1 }}
        />
      </g>
    </g>
  );
  // A cut name's whole title in the app's tooltip, on hover and on keyboard focus (round 3), with
  // its kind and confidence under it; it stays inside the chart card, flipping to the side that
  // fits, on the raised surface (round 4).
  const words = selectionPhrase(t, item);
  return label.cut ? (
    <Tooltip
      label={
        <span className="grid gap-0.5" data-dial-tooltip="">
          <span className="text-sm font-medium text-foreground">{item.title}</span>
          <span className="font-normal text-secondary-foreground">
            {`${words.prefix}${words.phrase} · ${
              item.band === "unknown"
                ? t("map.grafo.center.readout.noData")
                : bandWord(t, item.band)
            }`}
          </span>
        </span>
      }
      tone="raised"
      side="top"
      align={right ? "start" : "end"}
      collisionBoundary={boundary}
    >
      {group}
    </Tooltip>
  ) : (
    group
  );
});

/**
 * The dial in SVG: the base (memoised on the layout), the selection and hover overlay, then one
 * focusable group per neighbour. A pure function of the layout and the state.
 */
export function DialFigure({
  t,
  model,
  layout,
  measure,
  selectedId,
  hoverId,
  stopId,
  label,
  handlers
}: {
  t: Translator;
  model: Pick<DialModel, "neighbours">;
  layout: DialLayout;
  measure: MeasureText;
  selectedId: string | null;
  hoverId: string | null;
  /** The keyboard's tab stop. */
  stopId: string | null;
  label: string;
  handlers: ItemHandlers;
}) {
  const { geometry, sweep, view } = layout;
  const dense = geometry.regime === "dense";
  const items = useMemo(
    () => new Map(model.neighbours.map((each) => [each.id, each] as const)),
    [model]
  );
  const markOf = useMemo(
    () => new Map(sweep.marks.map((mark) => [mark.id, mark] as const)),
    [sweep]
  );
  const width = view.x1 - view.x0;
  const height = view.y1 - view.y0;
  return (
    <svg
      role="group"
      aria-label={label}
      width={width}
      height={height}
      viewBox={`${view.x0} ${view.y0} ${width} ${height}`}
      className="mx-auto block h-auto max-w-none shrink-0"
      data-dial-regime={geometry.regime}
      data-dial-size={geometry.size}
    >
      <DialBase t={t} layout={layout} />
      <DialOverlay layout={layout} selectedId={selectedId} hoverId={hoverId} />
      {sweep.labels.map((each) => (
        <DialItem
          key={each.id}
          t={t}
          item={items.get(each.id)!}
          label={each}
          mark={markOf.get(each.id)!}
          dense={dense}
          bands={geometry.bands}
          measure={measure}
          selected={each.id === selectedId}
          hovered={each.id === hoverId}
          tabStop={each.id === stopId}
          handlers={handlers}
        />
      ))}
    </svg>
  );
}

/** Loading in the dial's own shape: rings and two label columns (design §4.5). */
function DialSkeleton() {
  const column = (side: string) => (
    <div className={`grid w-48 content-center gap-5 ${side}`}>
      {["w-40", "w-32", "w-44", "w-36", "w-40", "w-28", "w-44"].map((width, index) => (
        <Skeleton key={index} className={width} />
      ))}
    </div>
  );
  return (
    <div className="flex h-[560px] items-center justify-center gap-6" data-viz-dial-skeleton="">
      {column("justify-items-end max-[1100px]:hidden")}
      <Skeleton className="h-[424px] w-[424px] shrink-0" style={{ borderRadius: "50%" }} />
      {column("justify-items-start max-[1100px]:hidden")}
    </div>
  );
}

/** The inspector while the dial loads: the selection block and the list in their own shapes. */
function InspectorSkeleton() {
  return (
    <div className="grid content-start gap-4" aria-hidden="true" data-dial-inspector-skeleton="">
      <Skeleton className="w-24" />
      <Skeleton className="h-6 w-4/5" />
      <Skeleton className="w-3/5" />
      <Skeleton className="w-2/3" />
      <div className="grid gap-3 border-t border-border pt-4">
        {["w-4/5", "w-3/4", "w-5/6", "w-2/3", "w-3/4", "w-4/5"].map((width, index) => (
          <Skeleton key={index} className={width} />
        ))}
      </div>
    </div>
  );
}

/** The band word a list row ends with: "alta", "sugerida · baixa", "sem dado". */
function trailingWord(t: Translator, item: DialNeighbour): string {
  const word =
    item.band === "unknown" ? t("map.grafo.center.readout.noData") : bandWord(t, item.band);
  return item.suggested ? `${t("map.grafo.center.meta.suggested")} · ${word}` : word;
}

/**
 * A sector heading in the list: the kind's glyph and the dial's header on one line, where the
 * inspector has room ("apoiam esta nota · 4 · 1 sugerida", the suggestions in the secondary colour;
 * the chart's narrow column takes them on a second line).
 */
function SectorHeading({
  t,
  sector
}: {
  t: Translator;
  sector: ReturnType<typeof sectors>[number];
}) {
  const scale = kindScale(sector.kind);
  const suggested = sectorSuggested(t, sector.members);
  return (
    <h4 className="m-0 flex flex-wrap items-center gap-x-1.5 px-2 pt-1 pb-1 text-xs">
      <span className="flex items-center gap-1.5 font-semibold" style={{ color: scale.color }}>
        <StanceGlyph stance={scale.glyph} size={12} />
        {sectorHeader(t, sector.kind, sector.members)}
      </span>
      {suggested ? (
        <span className="font-normal text-secondary-foreground" data-dial-subheader="">
          {`· ${suggested}`}
        </span>
      ) : null}
    </h4>
  );
}

/**
 * The list twin (A4): the same neighbours by kind, titles whole, each with its band word; selecting
 * a row selects the mark, and the selection's row is highlighted at every count.
 */
export function DialList({
  t,
  model,
  selectedId,
  onSelect
}: {
  t: Translator;
  model: Pick<DialModel, "neighbours">;
  selectedId: string | null;
  onSelect?: (id: string) => void;
}) {
  return (
    <section className="grid min-w-0 gap-2" data-dial-list="">
      <div className="flex items-baseline justify-between gap-3 px-2 text-xs">
        <h3 className="m-0 font-semibold text-secondary-foreground">
          {t("map.grafo.center.readout.list")}
        </h3>
        <span className="text-muted-foreground">
          {t("map.grafo.center.readout.listConfidence")}
        </span>
      </div>
      {sectors(model).map((sector) => (
        <div key={sector.kind} className="grid min-w-0 gap-0.5">
          <SectorHeading t={t} sector={sector} />
          <ReadoutList
            label={[
              sectorHeader(t, sector.kind, sector.members),
              sectorSuggested(t, sector.members)
            ]
              .filter(Boolean)
              .join(" · ")}
            rows={sector.members.map((item): ReadoutRow => ({
              id: item.id,
              title: item.title,
              trailing: trailingWord(t, item)
            }))}
            selectedId={selectedId}
            {...(onSelect ? { onSelect } : {})}
          />
        </div>
      ))}
    </section>
  );
}

const shortDate = (t: Translator, iso: string) =>
  new Intl.DateTimeFormat(t.locale, { day: "numeric", month: "short", timeZone: "UTC" }).format(
    new Date(iso)
  );

/**
 * Who decided the connection, in the key's words: "mantida por você em 3 de nov.", "decidida pelo
 * Jardineiro"; for a suggestion, who suggested it ("sugerida pelo Jardineiro; ninguém decidiu
 * ainda"). Null while the detail is not read.
 */
export function verdictLine(
  t: Translator,
  item: Pick<DialNeighbour, "suggested">,
  detail: RelationDetail | undefined
): string | null {
  if (!detail) return null;
  const machine = detail.decider.kind === "model" || detail.decider.kind === "rule";
  if (item.suggested)
    return machine
      ? t("map.grafo.center.readout.suggestedByGardener")
      : t("map.grafo.center.readout.suggestedUnknown");
  if (detail.ownerVerdictAt)
    return t("map.grafo.center.readout.keptOn", {
      values: { date: shortDate(t, detail.ownerVerdictAt) }
    });
  if (machine) return t("map.grafo.center.readout.decidedByGardener");
  return t("map.grafo.center.readout.noDecider");
}

/** The neighbour's path down to its leaf topic: the detail's whole path, else what the place has. */
function pathOf(t: Translator, item: DialNeighbour, detail: RelationDetail | undefined): string[] {
  if (detail?.otherPath) return detail.otherPath;
  if (!item.place) return [];
  return [topicName(t, item.place.areaTitle), topicName(t, item.place.topicTitle)].filter(
    (each, index, all) => all.indexOf(each) === index
  );
}

/**
 * The selection block (round 2, the mock's order): "Selecionada", the title, the whole path, the
 * kind and confidence, who decided, then the actions. A suggestion says "sugerida" first and
 * offers where it is decided: the note's Conexões on its page (`onDecide`).
 */
function SelectionBlock({
  t,
  item,
  detail,
  onOpen,
  onCentre,
  onDecide
}: {
  t: Translator;
  item: DialNeighbour;
  detail: RelationDetail | undefined;
  onOpen: () => void;
  onCentre: () => void;
  onDecide: () => void;
}) {
  const scale = kindScale(item.kind);
  const verdict = verdictLine(t, item, detail);
  const words = selectionPhrase(t, item);
  return (
    <Readout
      label={t("viz.readout.label")}
      kicker={t("map.grafo.center.readout.selected")}
      title={item.title}
      path={pathOf(t, item, detail)}
    >
      <div
        className="-mt-2 grid gap-0.5 text-sm text-secondary-foreground"
        data-dial-readout-line=""
      >
        <p className="m-0 flex items-start gap-1.5">
          <span aria-hidden="true" className="mt-0.5 inline-flex" style={{ color: scale.color }}>
            <StanceGlyph stance={scale.glyph} size={14} />
          </span>
          <span>
            {words.prefix ? (
              <span className="font-semibold text-foreground">{words.prefix}</span>
            ) : null}
            <span className="font-semibold" style={{ color: scale.color }}>
              {words.phrase}
            </span>
            {" · "}
            <span className="whitespace-nowrap">
              {confidenceText(t, item.band, detail?.probability ?? null)}
            </span>
          </span>
        </p>
        {verdict ? (
          <p className="m-0 pl-5 text-xs text-muted-foreground" data-dial-verdict="">
            {verdict}
          </p>
        ) : null}
      </div>
      {/* A suggestion's one primary action alone on its row; then open and centre, both from the
          column's edge (round 3). */}
      <div className="grid justify-items-start gap-2">
        {item.suggested ? (
          <Button onClick={onDecide} data-dial-decide="">
            <ListChecks aria-hidden="true" />
            {t("map.grafo.center.readout.decide")}
          </Button>
        ) : null}
        <div className="flex flex-wrap items-center gap-2" data-dial-actions="">
          <Button variant="secondary" onClick={onOpen}>
            {t("map.grafo.center.readout.open")}
            <CornerDownLeft aria-hidden="true" />
          </Button>
          <Button variant="secondary" onClick={onCentre}>
            <Crosshair aria-hidden="true" />
            {t("map.grafo.center.readout.centre")}
          </Button>
        </div>
      </div>
    </Readout>
  );
}

/**
 * The selection above the fold when the inspector sits under the chart (T212 rounds 4-5): one line
 * under the standfirst, "Selecionada: <título> · apoia esta nota · confiança média (64%)", with
 * "Abrir ao lado" as a link; "Nada selecionado · escolha …" before the first selection at 13-40.
 * It is always there while stacked and ready and always two lines high (clamped, the whole text in
 * its `title`), so a selection never moves the chart. It stays in the header, before the chart in
 * the DOM: a screen reader reads the standfirst, then what is selected, then the figure, and Tab
 * reaches "Abrir ao lado" before the marks (the keyboard hint says so). Absent when the inspector
 * sits beside the chart.
 */
function SelectedStrip({
  t,
  item,
  detail,
  onOpen
}: {
  t: Translator;
  item: DialNeighbour | undefined;
  detail: RelationDetail | undefined;
  onOpen: () => void;
}) {
  if (!item)
    return (
      <div className="min-h-10 text-sm text-secondary-foreground" data-dial-selected-strip="">
        <p className="m-0 line-clamp-2">
          <span className="text-muted-foreground">
            {t("map.grafo.center.readout.nothingSelected")}
          </span>
          {` · ${t("map.grafo.center.readout.nothingStrip")}`}
        </p>
      </div>
    );
  const scale = kindScale(item.kind);
  const words = selectionPhrase(t, item);
  const confidence = confidenceText(t, item.band, detail?.probability ?? null);
  const label = t("map.grafo.center.readout.selectedStrip");
  return (
    <div
      className="grid min-h-10 min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 text-sm text-secondary-foreground"
      data-dial-selected-strip=""
    >
      <p
        className="m-0 line-clamp-2 min-w-0"
        title={`${label} ${item.title} · ${words.prefix}${words.phrase} · ${confidence}`}
      >
        <span className="text-muted-foreground">{label}</span>{" "}
        <span className="font-semibold text-foreground">{item.title}</span>
        {" · "}
        {words.prefix}
        <span style={{ color: scale.color }}>{words.phrase}</span>
        {" · "}
        <span className="whitespace-nowrap">{confidence}</span>
      </p>
      <button
        type="button"
        className="text-accent hover:underline focus-visible:outline-2 focus-visible:outline-accent"
        onClick={onOpen}
        data-dial-strip-open=""
      >
        {t("map.grafo.center.readout.open")}
      </button>
    </div>
  );
}

/** The 13-40 opening: nothing is selected yet, and how to pick. */
function NothingSelected({ t }: { t: Translator }) {
  return (
    <section className="grid gap-1" data-dial-nothing-selected="">
      <p className="m-0 text-xs text-muted-foreground">
        {t("map.grafo.center.readout.nothingSelected")}
      </p>
      <p className="m-0 text-sm text-secondary-foreground">
        {t("map.grafo.center.readout.nothingHint")}
      </p>
    </section>
  );
}

/** "Leitura" at 13-40 (design §5.1 "Readout"): counts by kind × band, suggestions, truncation. */
function DenseReading({
  t,
  model,
  onShowAll
}: {
  t: Translator;
  model: DialModel;
  onShowAll: () => void;
}) {
  const bands: DialBand[] = ["high", "medium", "low"];
  if (model.neighbours.some((each) => each.band === "unknown")) bands.push("unknown");
  const suggested = model.neighbours.filter((each) => each.suggested).length;
  // "40 de 57" is said by the kicker, the footer and the button: not again here (round 3).
  return (
    <section
      aria-label={t("viz.readout.label")}
      className="grid min-w-0 content-start gap-5 border-t border-border pt-4"
      data-dial-reading=""
    >
      <p className="m-0 text-xs font-semibold tracking-[0.06em] text-muted-foreground">
        {t("viz.readout.label").toLocaleUpperCase(t.locale)}
      </p>
      <table className="w-full border-collapse text-xs">
        <caption className="pb-2 text-left font-semibold text-secondary-foreground">
          {t("map.grafo.center.readout.byKind")}
        </caption>
        <thead>
          <tr className="text-muted-foreground">
            <th scope="col" className="sr-only">
              {t("map.grafo.center.chart.listLabel")}
            </th>
            {bands.map((value) => (
              <th key={value} scope="col" className="w-14 pb-1 text-right font-normal">
                {value === "unknown" ? t("map.grafo.center.readout.noData") : bandWord(t, value)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sectors(model).map((sector) => {
            const scale = kindScale(sector.kind);
            return (
              <tr key={sector.kind} className="border-t border-border">
                <th
                  scope="row"
                  className="w-px whitespace-nowrap py-1 pr-3 text-left font-semibold"
                  style={{ color: scale.color }}
                >
                  {/* No suggested suffix: "Sugestões no desenho · N" counts them below. */}
                  <span className="inline-flex items-center gap-1.5">
                    <StanceGlyph stance={scale.glyph} size={12} />
                    {sectorHeader(t, sector.kind, sector.members)}
                  </span>
                </th>
                {bands.map((value) => (
                  <td key={value} className="py-1 text-right tabular-nums text-foreground">
                    {formatCount(
                      t.locale,
                      sector.members.filter((each) => each.band === value).length
                    )}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
      {suggested > 0 ? (
        <div className="grid gap-1">
          <h3 className="m-0 text-xs font-semibold text-secondary-foreground">
            {`${t("map.grafo.center.readout.suggestionsInDrawing")} · ${formatCount(t.locale, suggested)}`}
          </h3>
          <p className="m-0 text-sm text-secondary-foreground">
            {t("map.grafo.center.readout.suggestionsBody")}
          </p>
        </div>
      ) : null}
      <div>
        <Button variant="secondary" onClick={onShowAll}>
          {t("map.grafo.center.seeAll", {
            values: { count: formatCount(t.locale, model.total) }
          })}
        </Button>
      </div>
    </section>
  );
}

/** The kinds' order of a model's sectors, for Page Up and Page Down. */
function sectorStarts(order: readonly string[], model: DialModel): string[] {
  const kindOf = new Map(model.neighbours.map((each) => [each.id, each.kind] as const));
  return order.filter(
    (id, index) => index === 0 || kindOf.get(order[index - 1]!) !== kindOf.get(id)
  );
}

/** Where Page Up or Page Down goes from `id`: the start of the sector before or after. */
export function sectorJump(
  order: readonly string[],
  model: DialModel,
  id: string,
  key: "PageUp" | "PageDown"
): string | null {
  const starts = sectorStarts(order, model);
  const here = starts.filter((start) => order.indexOf(start) <= order.indexOf(id)).at(-1);
  if (here === undefined) return null;
  const at = starts.indexOf(here);
  return (
    (key === "PageDown"
      ? starts[Math.min(starts.length - 1, at + 1)]
      : starts[Math.max(0, at - 1)]) ?? null
  );
}

/**
 * The confidence key (round 3): "mais perto do centro, mais confiança:", then the three-step strip
 * (a 1 px outline, so it holds on the light sheet), then "alta · média · baixa" in the strip's order.
 */
function BandSteps({ t }: { t: Translator }) {
  return (
    <span className="inline-flex items-center gap-1.5" data-dial-band-steps="">
      <span>{t("map.grafo.center.key.ring")}</span>
      <svg width={32} height={12} viewBox="0 0 32 12" aria-hidden="true" className="block">
        {(["high", "medium", "low"] as const).map((value, index) => (
          <rect
            key={value}
            x={1 + index * 10}
            y={1}
            width={10}
            height={10}
            style={{ fill: ink(bandFills[value]) }}
          />
        ))}
        <rect
          x={0.5}
          y={0.5}
          width={31}
          height={11}
          style={{ fill: "none", stroke: ink("--border-strong"), strokeWidth: 1 }}
        />
      </svg>
      <span>{bandWords(t).join(" · ")}</span>
    </span>
  );
}

/** "Como ler": the marks the dial draws, then their words (design §5.1 round 4; round 2). */
function DialKey({ t, model, dense }: { t: Translator; model: DialModel; dense: boolean }) {
  const items: HowToReadItem[] = [
    {
      id: "decided",
      mark: dense ? (
        <SwatchKindMark kind="supports" size={10} glyph={false} />
      ) : (
        <SwatchSpoke token={kindScale("supports").token} />
      ),
      text: t("map.grafo.center.key.decided")
    },
    {
      id: "suggested",
      mark: dense ? (
        <SwatchKindMark kind="supports" size={10} hollow glyph={false} />
      ) : (
        <SwatchSpoke token={kindScale("supports").token} dashed />
      ),
      text: t("map.grafo.center.key.suggested")
    },
    {
      id: "arc",
      mark: <SwatchArc tokens={[kindScale("supports").token, kindScale("extends").token]} />,
      text: t("map.grafo.center.key.arc")
    },
    {
      id: "ring",
      mark: <BandSteps t={t} />,
      markText: `${t("map.grafo.center.key.ring")} ${bandWords(t).join(", ")}`,
      text: ""
    }
  ];
  if (model.neighbours.some((each) => each.band === "unknown"))
    items.push({
      id: "unknown",
      mark: (
        <svg width={12} height={12} viewBox="0 0 12 12" className="block" data-dial-key-unknown="">
          <rect
            x={1}
            y={1}
            width={10}
            height={10}
            rx={1.5}
            style={{ fill: kindScale("supports").color }}
          />
        </svg>
      ),
      text: t("map.grafo.center.key.unknown")
    });
  return <HowToRead label={t("viz.howToRead.label")} items={items} />;
}

/** What the dial reports to its surface: the four states. */
export type DialState = "loading" | "empty" | "error" | "success";

/**
 * The selection the dial shows (round 2, item 4): the chosen id while it still names a neighbour,
 * else the opening one. Up to 12 neighbours the selection cannot be empty; at 13-40 a cleared
 * selection (null) stands.
 */
export function shownSelection(
  model: Pick<DialModel, "neighbours"> | null,
  chosen: string | null | undefined,
  opening: string | null
): string | null {
  if (!model) return null;
  const known = (id: string | null) =>
    id !== null && model.neighbours.some((each) => each.id === id);
  if (chosen === undefined) return known(opening) ? opening : openingSelection(model);
  if (chosen === null) return model.neighbours.length > 12 ? null : openingSelection(model);
  return known(chosen) ? chosen : known(opening) ? opening : openingSelection(model);
}

let loggedDefects = "";

/**
 * The dial's width from which the inspector sits beside the chart (T212 round 3, the one
 * breakpoint): the chart card must hold the wide figure at its own size (`wideHostFrom`, the card's
 * 24 px padding and border), then the 24 px gap and the 400 px inspector. Measured on the dial, not
 * the window. Below it the inspector goes under the chart, which takes the whole width: at 1200 px
 * a 685 px column cannot hold 40 names at 12 px without defects (measured: 19-28 defects at rings ×
 * 0.75, 9-10 at × 0.85, one-word cuts at × 1).
 */
export const inspectorBesideFrom = wideHostFrom + 2 * 24 + 2 + 24 + 400;

/**
 * The dial for one note's answer, with its inspector: everything but the read. `size` comes from
 * the width the figure is given (wide from 832 px).
 */
export function DialView({
  t,
  load,
  onRetry,
  onOpenNote,
  onCentre,
  view,
  onViewChange,
  initialSelection,
  onState,
  known = null,
  corner,
  escapeRef
}: {
  t: Translator;
  load: ReturnType<typeof useNeighbourhood>["load"];
  /**
   * The full-window button (`FullWindowButton`), drawn in the card's top right corner while the chart
   * shows (a list twin, loading, empty and failed states have none); the caller owns the layer.
   */
  corner?: ReactNode;
  /**
   * Where the dial leaves its own Esc: a function that undoes the selection (13-40 neighbours go back
   * to "Leitura") and says whether it did, for a layer that asks the chart before it closes.
   */
  escapeRef?: RefObject<(() => boolean) | null>;
  /** The note's heading when its neighbourhood read failed (`useKnownNote`). */
  known?: KnownNote | null;
  onState?: (state: DialState) => void;
  onRetry: () => void;
  onOpenNote: (noteId: string) => void;
  onCentre: (noteId: string) => void;
  view: ChartView;
  onViewChange: (view: ChartView) => void;
  /** A screen's opening selection (the 13-40 selected capture); the dial's own rule otherwise. */
  initialSelection?: string | null;
}) {
  const untitled = t("map.grafo.center.untitled");
  const answer = load.status === "ready" ? load.answer : null;
  const model = useMemo(
    () => (answer ? buildDialModel(answer, untitled) : null),
    [answer, untitled]
  );
  const { measure, probe } = useVizMeasureState(tableMeasure);
  const [widthRef, width] = useElementWidth<HTMLDivElement>();
  const size: DialSize = width === 0 || width >= wideHostFrom ? "wide" : "compact";
  const [outerRef, outerWidth] = useElementWidth<HTMLDivElement>();
  const beside = outerWidth === 0 || outerWidth >= inspectorBesideFrom;
  const count = model?.neighbours.length ?? 0;
  const focusId = model?.focus.id ?? "";
  const opening =
    initialSelection !== undefined ? initialSelection : model ? openingSelection(model) : null;
  const [chosen, setChosen] = useState<{ focus: string; id: string | null } | null>(null);
  const selectedId = shownSelection(
    model,
    chosen && chosen.focus === focusId ? chosen.id : undefined,
    opening
  );
  const [rawHover, setHoverId] = useState<string | null>(null);
  const byId = useMemo(
    () => new Map((model?.neighbours ?? []).map((each) => [each.id, each] as const)),
    [model]
  );
  const hoverId = rawHover && byId.has(rawHover) ? rawHover : null;
  const [announcement, setAnnouncement] = useState<{ id: string; text: string } | null>(null);
  // Each announcement is its own event: the same sentence said again is spoken again.
  const events = useRef(0);

  const layout = useMemo(
    () => (model && measure && count > 0 ? layoutDial({ t, model, size, measure }) : null),
    [model, measure, count, t, size]
  );
  const order = useMemo(() => layout?.order ?? [], [layout]);

  const announce = useCallback((key: string, text: string) => {
    setAnnouncement({ id: `${key}-${(events.current += 1)}`, text });
  }, []);
  const focusText = useCallback(
    (id: string) => {
      const item = byId.get(id);
      if (!item) return "";
      return t("map.grafo.center.announce.focus", {
        values: {
          title: item.title,
          relation: relationPhrase(t, item.kind, item.direction),
          confidence: confidenceText(t, item.band, null),
          index: formatCount(t.locale, order.indexOf(id) + 1),
          count: formatCount(t.locale, order.length)
        }
      });
    },
    [byId, order, t]
  );
  const select = useCallback((id: string | null) => setChosen({ focus: focusId, id }), [focusId]);

  const cursor = useChartCursor({ ids: order, onSelect: (id) => select(id) });
  const cursorRef = useRef(cursor);
  const state = useRef({ selectedId, order, model, count });
  useEffect(() => {
    cursorRef.current = cursor;
    state.current = { selectedId, order, model, count };
  });
  // The last key move: its focus event announces once, not twice.
  const keyMove = useRef<string | null>(null);
  useEffect(() => {
    if (!escapeRef) return undefined;
    escapeRef.current = () => {
      const { selectedId: selected, count: n } = state.current;
      if (n <= 12 || selected === null) return false;
      select(null);
      announce("clear", t("map.grafo.center.announce.cleared"));
      return true;
    };
    return () => {
      escapeRef.current = null;
    };
  }, [escapeRef, select, announce, t]);

  const handlers = useMemo<ItemHandlers>(() => {
    const moveTo = (next: string) => {
      keyMove.current = next;
      select(next);
      announce(`move-${next}`, focusText(next));
      cursorRef.current.setActiveId(next);
      cursorRef.current.focus(next);
    };
    return {
      onKey: (id, event) => {
        const { order: ids, model: current, count: n, selectedId: selected } = state.current;
        if (event.key === "Enter") {
          event.preventDefault();
          onOpenNote(id);
          return;
        }
        if (event.key === " ") {
          // Harmless: the arrows already select; Space keeps the page from scrolling.
          event.preventDefault();
          if (selected !== id) moveTo(id);
          return;
        }
        if (event.key === "Escape") {
          // At 13-40 Esc goes back to "Leitura"; up to 12 a selection always stands.
          if (n > 12 && selected !== null) {
            event.preventDefault();
            select(null);
            announce("clear", t("map.grafo.center.announce.cleared"));
          }
          return;
        }
        if ((event.key === "PageUp" || event.key === "PageDown") && current) {
          const next = sectorJump(ids, current, id, event.key);
          event.preventDefault();
          if (next && next !== id) moveTo(next);
          return;
        }
        const step = cursorStep(ids, id, event.key);
        if (step.kind === "move") {
          event.preventDefault();
          // At 13-40 with nothing selected the first arrow selects the mark that has the focus
          // (the first one, on the way in), not the one after it.
          if (selected === null) moveTo(id);
          else if (step.id !== id || selected !== id) moveTo(step.id);
        }
      },
      onFocus: (id) => {
        cursorRef.current.setActiveId(id);
        if (keyMove.current === id) {
          keyMove.current = null;
          return;
        }
        // Tabbing in: up to 12 the selection follows the focus; at 13-40 it waits for an arrow.
        const { selectedId: selected } = state.current;
        if (selected !== null && selected !== id) select(id);
        announce(`focus-${id}`, focusText(id));
      },
      onPick: (id) => {
        // A click on a mark that already had the focus fires no focus event to consume it.
        keyMove.current = null;
        select(id);
        const item = byId.get(id);
        if (item)
          announce(
            `select-${id}`,
            t("map.grafo.center.announce.selected", { values: { title: item.title } })
          );
      },
      onPress: (id) => {
        keyMove.current = id;
      },
      onHover: (id) => setHoverId(id),
      onRef: (id, element) => cursorRef.current.itemProps(id).ref(element)
    };
  }, [announce, byId, focusText, onOpenNote, select, t]);

  // A pushed revision (or a resize across the size threshold) that removed the focused mark: the
  // focus goes to the cursor's stop, never to the page's body. Only when the focus was inside the
  // chart: a click on the page's text, then a revision, never pulls the focus back (round 3).
  const svgHost = useRef<HTMLDivElement | null>(null);
  const [card, setCard] = useState<HTMLDivElement | null>(null);
  const cardRef = useCallback((element: HTMLDivElement | null) => {
    svgHost.current = element;
    setCard(element);
  }, []);
  const focusInside = useRef(false);
  const onHostFocus = useCallback(() => {
    focusInside.current = true;
  }, []);
  const onHostBlur = useCallback((event: FocusEvent<HTMLDivElement>) => {
    const next = event.relatedTarget as Node | null;
    const host = svgHost.current;
    // A focused mark that a re-render removed blurs while disconnected: the focus is still "ours".
    if (!(event.target as Node).isConnected) return;
    if (!next || !host || !host.contains(next)) focusInside.current = false;
  }, []);
  useEffect(() => {
    if (!focusInside.current || typeof document === "undefined") return;
    const host = svgHost.current;
    const active = document.activeElement;
    // The focused mark was removed when the focus sits on the body or on a node no longer there.
    const lost = !active || active === document.body || !active.isConnected;
    if (!lost && host?.contains(active)) return;
    if (!lost) {
      focusInside.current = false;
      return;
    }
    const stop = cursorRef.current.stopId;
    if (stop) cursorRef.current.focus(stop);
  }, [order]);

  const dense = layout?.geometry.regime === "dense";
  const detailIds = useMemo(() => {
    if (!model) return [];
    const wanted = dense
      ? model.neighbours.filter((each) => each.id === selectedId)
      : model.neighbours;
    return wanted.map((each) => each.edgeId);
  }, [model, dense, selectedId]);
  const details = useRelationDetails(detailIds, focusId, load.status === "ready", answer);

  // The drift probe: the canvas against the table over every label the dial drew.
  const drift = useMemo(() => {
    if (!layout || !probe) return null;
    const style = sweepStyles[layout.geometry.regime];
    const texts: { text: string; font: VizFont }[] = [
      ...layout.sweep.headers.flatMap((header) =>
        header.lines.map((text) => ({ text, font: style.header }))
      ),
      ...layout.sweep.labels.flatMap((label) => [
        ...label.lines.flatMap((text) =>
          text
            .split(/↗ ?/u)
            .filter(Boolean)
            .map((part) => ({ text: part, font: style.label }))
        ),
        ...label.meta.flatMap((text) =>
          text
            .split(/↗ ?/u)
            .filter(Boolean)
            .map((part) => ({ text: part, font: style.meta }))
        )
      ]),
      ...layout.ringWords.map((word) => ({ text: word.text, font: ringWordFont }))
    ];
    return texts.reduce(
      (most, { text, font }) =>
        Math.max(most, Math.abs(probe(text, font) - tableMeasure(text, font))),
      0
    );
  }, [layout, probe]);

  // A layout with defects is a bug to see: the harness fails on the attribute, the app logs once.
  const defects = layout?.defects.join(" | ") ?? "";
  useEffect(() => {
    if (!defects || defects === loggedDefects) return;
    loggedDefects = defects;
    console.error(`[dial] layout defects: ${defects}`);
  }, [defects]);

  const lensWord = t("map.lens.relations");
  const chartState: ChartState =
    load.status === "error"
      ? {
          status: "error",
          message: t("map.grafo.center.states.error"),
          kept: t("viz.states.errorKept"),
          onRetry
        }
      : load.status === "missing"
        ? {
            status: "empty",
            headline: t("map.grafo.center.states.missing"),
            body: t("map.grafo.center.states.missingBody")
          }
        : load.status === "loading" || !measure
          ? { status: "loading" }
          : count === 0
            ? {
                status: "empty",
                headline: t("map.grafo.center.states.emptyHeadline"),
                body: t("map.grafo.center.states.emptyBody"),
                action: (
                  <Button variant="secondary" onClick={() => onOpenNote(focusId)}>
                    {t("map.grafo.center.states.emptyAction")}
                  </Button>
                )
              }
            : { status: "ready" };
  const ready = chartState.status === "ready";
  const shownCorner = corner !== undefined && ready && view === "chart";
  const reservedGeometry = dialGeometry(size, dialRegime(Math.max(count, 1)));
  const errorKnown = chartState.status === "error" ? known : null;
  const headline = model ? model.focus.title : (errorKnown?.title ?? "");
  const figureLabel = t("map.grafo.center.chart.label", {
    values: { connections: countPhrase(t, "connections", count) }
  });
  const kicker =
    model && ready
      ? kickerText(t, model)
      : chartState.status === "loading"
        ? ""
        : model
          ? plainKicker(t, model.focus.place)
          : errorKnown
            ? t("map.grafo.center.kickerPlain", {
                values: { topic: topicName(t, errorKnown.topicTitle) }
              })
            : lensWord;
  const footer = model
    ? model.neighbours.some((each) => each.otherBranch)
      ? `${connectionsLine(t, model.neighbours)} · ${t("map.grafo.center.key.otherBranch")}`
      : connectionsLine(t, model.neighbours)
    : "";

  // The canvas probe failing is not the dial failing: the table measure drew it (round 2, item 7).
  const surfaceState: DialState = chartState.status === "ready" ? "success" : chartState.status;
  // The frame's skeleton waits out a short delay (LoadingState): the loading state is reported, and
  // the inspector's skeleton drawn, only once it shows, so a capture never takes the bare frame.
  const skeletonShown = useAfterDelay(skeletonDelayMs);
  const reported = surfaceState === "loading" && !skeletonShown ? null : surfaceState;
  useEffect(() => {
    if (reported !== null) onState?.(reported);
  }, [onState, reported]);

  const selected = selectedId ? byId.get(selectedId) : undefined;
  const loading = chartState.status === "loading";
  const inspector = loading ? (
    skeletonShown ? (
      <InspectorSkeleton />
    ) : null
  ) : chartState.status === "empty" || chartState.status === "error" ? (
    // Never a blank column (round 4): one muted paragraph says what will be read here.
    <p className="m-0 max-w-prose text-sm text-muted-foreground" data-dial-inspector-note="">
      {t(
        chartState.status === "error"
          ? "map.grafo.center.states.errorReading"
          : "map.grafo.center.states.emptyReading"
      )}
    </p>
  ) : !ready || !model ? null : (
    <div className="grid min-w-0 content-start gap-5" data-dial-inspector="">
      {selected ? (
        <SelectionBlock
          t={t}
          item={selected}
          detail={details.get(selected.edgeId)}
          onOpen={() => onOpenNote(selected.id)}
          onCentre={() => onCentre(selected.id)}
          onDecide={() => onOpenNote(focusId)}
        />
      ) : (
        <NothingSelected t={t} />
      )}
      {dense ? <DenseReading t={t} model={model} onShowAll={() => onOpenNote(focusId)} /> : null}
      <div className="border-t border-border pt-3">
        <DialList t={t} model={model} selectedId={selectedId} onSelect={handlers.onPick} />
      </div>
    </div>
  );
  // One grid in every state (round 3): the inspector beside the chart from `inspectorBesideFrom`,
  // measured on the dial's own width, else under it (at most 640 px wide, from the left).
  return (
    <div
      ref={outerRef}
      className={cn(
        "grid min-w-0 gap-6",
        beside ? "grid-cols-[minmax(0,1fr)_25rem]" : "grid-cols-1"
      )}
      data-dial-state={reported ?? undefined}
      data-dial-beside={beside ? "" : undefined}
      {...(drift === null ? {} : { "data-label-drift-px": drift.toFixed(2) })}
      {...(defects ? { "data-layout-defects": defects } : {})}
    >
      <div
        ref={cardRef}
        onFocus={onHostFocus}
        onBlur={onHostBlur}
        className={cn(
          "relative min-w-0 rounded-lg border border-border bg-surface [box-shadow:var(--shadow-sheet)]",
          beside ? "p-6" : "p-4",
          shownCorner && "[&_header]:pr-10"
        )}
      >
        {shownCorner ? <div className={fullWindowCorner}>{corner}</div> : null}
        <DialBoundary.Provider value={card}>
          <ChartFrame
            t={t}
            label={figureLabel}
            kicker={kicker}
            headline={headline}
            standfirst={model && ready ? standfirst(t, model) : ""}
            {...(!beside && model
              ? {
                  subhead: (
                    <SelectedStrip
                      t={t}
                      item={selected}
                      detail={selected ? details.get(selected.edgeId) : undefined}
                      onOpen={() => (selected ? onOpenNote(selected.id) : undefined)}
                    />
                  )
                }
              : {})}
            state={chartState}
            reservedHeight={reservedGeometry.height + 190}
            stateMaxWidth="26.25rem"
            backdrop={<DialBackdrop bands={[146, 182]} rings={[128, 164, 200]} disc={212} />}
            chart={
              // The figure is drawn at its own size, never scaled: a host narrower than it scrolls,
              // so no chart text falls under 12 px (round 3).
              <div ref={widthRef} className="flex w-full flex-1 items-center overflow-x-auto">
                {layout && model && measure ? (
                  <DialFigure
                    t={t}
                    model={model}
                    layout={layout}
                    measure={measure}
                    selectedId={selectedId}
                    hoverId={hoverId}
                    stopId={cursor.stopId}
                    label={figureLabel}
                    handlers={handlers}
                  />
                ) : null}
              </div>
            }
            table={
              model ? (
                <DialList t={t} model={model} selectedId={selectedId} onSelect={handlers.onPick} />
              ) : null
            }
            twin="list"
            view={view}
            onViewChange={onViewChange}
            howToRead={model ? <DialKey t={t} model={model} dense={dense} /> : null}
            {...(model ? { truncation: truncationNote(t, model) } : {})}
            footer={footer}
            skeleton={<DialSkeleton />}
            announcement={announcement}
          />
        </DialBoundary.Provider>
        <p className="sr-only">{t("map.grafo.center.chart.help")}</p>
      </div>
      <aside className={cn("min-w-0", beside ? "" : "max-w-[40rem]")}>{inspector}</aside>
    </div>
  );
}

/**
 * The dial for a note, with its reads: the neighbourhood while shown (again on a pushed change to
 * the note), the details the readout needs. It reports its state to the surface around it.
 */
export function DialLens({
  t,
  noteId,
  active,
  onOpenNote,
  onCentre,
  view,
  onViewChange,
  initialSelection,
  onState
}: {
  t: Translator;
  noteId: string;
  onState?: (state: DialState) => void;
  active: boolean;
  onOpenNote: (noteId: string) => void;
  onCentre: (noteId: string) => void;
  view: ChartView;
  onViewChange: (view: ChartView) => void;
  initialSelection?: string | null;
}): ReactNode {
  const [revision, setRevision] = useState(0);
  useObjectChanged([`memora://note/${noteId}`], () => setRevision((value) => value + 1), active);
  const { load, retry } = useNeighbourhood(noteId, active, revision);
  const known = useKnownNote(noteId, active && load.status === "error");
  return (
    <DialView
      known={known}
      key={noteId}
      t={t}
      load={load}
      onRetry={retry}
      onOpenNote={onOpenNote}
      onCentre={onCentre}
      view={view}
      onViewChange={onViewChange}
      {...(onState ? { onState } : {})}
      {...(initialSelection === undefined ? {} : { initialSelection })}
    />
  );
}
