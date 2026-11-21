import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode
} from "react";
import { CornerDownLeft, Crosshair } from "lucide-react";
import type { RelationDetail } from "@app/domain";
import type { Translator } from "@app/i18n";

import { cn } from "../../../lib/cn";
import { useObjectChanged } from "../../../lib/object-events";
import { Button } from "../../ui/button";
import { StanceGlyph } from "../../ui/glyphs";
import { Skeleton } from "../../ui/skeleton";
import { DialBackdrop } from "../backdrop";
import { ChartFrame, type ChartState, type ChartView } from "../chart-frame";
import { useChartCursor, type ChartCursor } from "../chart-cursor";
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
  BandStrip,
  HowToRead,
  SwatchArc,
  SwatchKindMark,
  SwatchOtherBranch,
  SwatchSpoke,
  otherBranchPath,
  type HowToReadItem
} from "../how-to-read";
import { round1, sweepStyles } from "../label-board";
import { Readout, ReadoutList, type ReadoutRow } from "../readout";
import { bandWord, bandWords, kind as kindScale, leaderToken } from "../scales";
import {
  centreCard,
  dialGeometry,
  dialRegime,
  ringWordFont,
  wideFigureWidth,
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
  relationPhrase,
  sectorHeader,
  sectors,
  standfirst,
  topicName,
  truncationNote,
  type DialBand,
  type DialModel,
  type DialNeighbour
} from "./dial-model";
import { useElementWidth, useNeighbourhood, useRelationDetails } from "./dial-reads";

/**
 * Map › Grafo › "Centro: uma nota" (F6 T212, D7; design §5.1): the dial. One note at the centre,
 * its connections around it by kind (sectors clockwise from 12 o'clock, each with its arc and
 * header) and by confidence (the ring a mark sits on), every neighbour named by a placed label.
 * The figure is a chart on the sheet (kicker, the note's title as headline, the standfirst from its
 * own counts, "Como ler", the list twin), with the readout beside it: the selected neighbour at
 * ≤12, "Leitura" at 13-40. Hover and focus write the readout; a click or Space selects; Enter opens
 * the note; the live region speaks on focus and selection only.
 */

export const dialSurfaceId = "map-dial";

const ink = (token: string) => `var(${token})`;

/** The fill of the band a radius lies in: alta, média, or the sheet. */
function bandFillAt(r: number, bands: readonly [number, number]): string {
  return r <= bands[0] ? "--viz-band-1" : r <= bands[1] ? "--viz-band-2" : "--surface-raised";
}

const cardHere: VizFont = { family: "ui", size: 12, weight: 550, tracking: 0.06, caps: true };
const cardTitle: VizFont = { family: "reading", size: 16, weight: 550 };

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

/** A meta line; "↗ área" draws its arrow as a path in the slot the measure gave it. */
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
  const at = line.indexOf(otherBranchPrefix);
  if (at < 0)
    return (
      <text x={round1(x)} y={baseline} textAnchor={align} style={{ ...vizTextStyle(font), fill }}>
        {line}
      </text>
    );
  const before = line.slice(0, at);
  const rest = line.slice(at + otherBranchPrefix.length);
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
 * The dial in SVG: the disc, bands and rings, the confidence words, leaders, arcs, spokes, marks,
 * the centre card, the kind headers and the labels, then one focusable group per neighbour (its
 * mark and label are its hit area). A pure function of the layout and the state.
 */
export function DialFigure({
  t,
  model,
  layout,
  measure,
  selectedId,
  hoverId,
  label,
  cursor,
  onPick,
  onHover,
  onKey
}: {
  t: Translator;
  model: Pick<DialModel, "neighbours">;
  layout: DialLayout;
  measure: MeasureText;
  selectedId: string | null;
  hoverId: string | null;
  label: string;
  cursor?: ChartCursor;
  onPick?: (id: string) => void;
  onHover?: (id: string | null) => void;
  onKey?: (id: string, event: KeyboardEvent) => boolean;
}) {
  const { geometry, sweep, view } = layout;
  const { cx, cy, bands, rings, disc } = geometry;
  const dense = geometry.regime === "dense";
  const style = sweepStyles[geometry.regime];
  const items = new Map(model.neighbours.map((each) => [each.id, each] as const));
  const width = view.x1 - view.x0;
  const height = view.y1 - view.y0;
  const cardX = cx - centreCard.width / 2;
  const cardY = cy - centreCard.height / 2;
  const markOf = new Map(sweep.marks.map((mark) => [mark.id, mark] as const));
  return (
    <svg
      role="group"
      aria-label={label}
      width={width}
      height={height}
      viewBox={`${view.x0} ${view.y0} ${width} ${height}`}
      className="mx-auto block h-auto max-w-full"
      data-dial-regime={geometry.regime}
      data-dial-size={geometry.size}
    >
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
      <g aria-hidden="true">
        {sweep.leaders.map((leader) => (
          <line
            key={leader.id}
            x1={round1(leader.x1)}
            y1={round1(leader.y1)}
            x2={round1(leader.x2)}
            y2={round1(leader.y2)}
            style={{
              stroke: ink(leader.id === selectedId ? "--accent" : dense ? leaderToken : "--thread"),
              strokeWidth: 1
            }}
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
        {layout.spokes.map((spoke) => (
          <line
            key={spoke.id}
            x1={spoke.x1}
            y1={spoke.y1}
            x2={spoke.x2}
            y2={spoke.y2}
            data-dial-spoke=""
            style={{
              stroke: ink(spoke.selected ? "--accent" : "--border-strong"),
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
          return (
            <g key={`${header.groupId}${header.side}`} data-viz-header={header.groupId}>
              <g
                transform={`translate(${round1(right ? header.x : header.box.x0)} ${round1(
                  header.top + (header.height - glyphSize) / 2
                )})`}
                style={{ color: scale.color }}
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
      </g>
      {sweep.labels.map((each) => {
        const item = items.get(each.id)!;
        const mark = markOf.get(each.id)!;
        const right = each.side === "R";
        const selected = each.id === selectedId;
        const sheet = bandFillAt(mark.ring, bands);
        const props = cursor?.itemProps(each.id);
        const r = dense ? 4 : 8;
        return (
          <g
            key={each.id}
            role="button"
            aria-label={itemLabel(t, item)}
            aria-pressed={selected}
            data-dial-item={each.id}
            data-dial-selected={selected ? "" : undefined}
            data-dial-hover={hoverId === each.id ? "" : undefined}
            className="group cursor-pointer outline-none"
            {...(props
              ? {
                  tabIndex: props.tabIndex,
                  ref: props.ref,
                  onFocus: props.onFocus,
                  onKeyDown: (event: KeyboardEvent) => {
                    if (onKey?.(each.id, event)) return;
                    props.onKeyDown(event);
                  },
                  ...(props["data-cursor"] === undefined ? {} : { "data-cursor": "" })
                }
              : {})}
            onClick={() => onPick?.(each.id)}
            onPointerEnter={() => onHover?.(each.id)}
            onPointerLeave={() => onHover?.(null)}
          >
            {selected ? (
              <circle
                cx={round1(mark.x)}
                cy={round1(mark.y)}
                r={r + 3}
                style={{ fill: ink(sheet), stroke: ink("--accent"), strokeWidth: 2 }}
              />
            ) : hoverId === each.id ? (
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
                style={{ ...vizTextStyle(style.label), fill: ink("--text-primary") }}
              >
                {line}
              </text>
            ))}
            {each.meta.map((line, index) => (
              <MetaLine
                key={`m${index}`}
                line={line}
                x={each.x}
                top={each.top + each.lines.length * style.lineHeight + index * style.metaLineHeight}
                align={each.align}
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
              x={round1(each.box.x0 - 4)}
              y={round1(each.box.y0 - 2)}
              width={round1(each.box.x1 - each.box.x0 + 8)}
              height={round1(each.box.y1 - each.box.y0 + 4)}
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
                shape={{
                  kind: "circle",
                  cx: round1(mark.x),
                  cy: round1(mark.y),
                  r: r + (selected ? 5 : 1)
                }}
              />
            </g>
          </g>
        );
      })}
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

/** The band word a list row ends with: "alta", "sugerida · baixa", "sem dado". */
function trailingWord(t: Translator, item: DialNeighbour): string {
  const word =
    item.band === "unknown" ? t("map.grafo.center.readout.noData") : bandWord(t, item.band);
  return item.suggested ? `${t("map.grafo.center.meta.suggested")} · ${word}` : word;
}

/** A sector heading in the list: the kind's glyph and the dial's own header words. */
function SectorHeading({
  t,
  sector
}: {
  t: Translator;
  sector: ReturnType<typeof sectors>[number];
}) {
  const scale = kindScale(sector.kind);
  return (
    <h4
      className="m-0 flex items-center gap-1.5 px-2 pt-1 text-xs font-semibold"
      style={{ color: scale.color }}
    >
      <StanceGlyph stance={scale.glyph} size={12} />
      {sectorHeader(t, sector.kind, sector.members)}
    </h4>
  );
}

/**
 * The list twin (A4): the same neighbours by kind, titles whole, each with its band word; selecting
 * a row selects the mark. The readout at ≤12 and the frame's "Ver como lista" show it.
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
            label={sectorHeader(t, sector.kind, sector.members)}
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

/** "você manteve em 3 nov.", "o Jardineiro decidiu", "o Jardineiro sugeriu; …". */
function verdictLine(t: Translator, item: DialNeighbour, detail: RelationDetail | undefined) {
  if (item.suggested) return t("map.grafo.center.readout.suggestedByGardener");
  if (!detail) return null;
  if (detail.ownerVerdictAt)
    return t("map.grafo.center.readout.keptOn", {
      values: {
        date: new Intl.DateTimeFormat(t.locale, {
          day: "numeric",
          month: "short",
          timeZone: "UTC"
        }).format(new Date(detail.ownerVerdictAt))
      }
    });
  if (detail.decider.kind === "model" || detail.decider.kind === "rule")
    return t("map.grafo.center.readout.decidedByGardener");
  return t("map.grafo.center.readout.noDecider");
}

/** One neighbour in the readout: title, path, relation and confidence, verdict, actions. */
function NeighbourReadout({
  t,
  item,
  detail,
  selected,
  onOpen,
  onCentre,
  children
}: {
  t: Translator;
  item: DialNeighbour;
  detail: RelationDetail | undefined;
  selected: boolean;
  onOpen: () => void;
  onCentre: () => void;
  children?: ReactNode;
}) {
  const scale = kindScale(item.kind);
  const path =
    detail?.otherPath ??
    (item.place
      ? [topicName(t, item.place.areaTitle), topicName(t, item.place.topicTitle)].filter(
          (each, index, all) => all.indexOf(each) === index
        )
      : []);
  const verdict = verdictLine(t, item, detail);
  return (
    <Readout
      label={t("viz.readout.label")}
      {...(selected ? { kicker: t("map.grafo.center.readout.selected") } : {})}
      title={item.title}
      path={path}
      actions={
        <>
          <Button variant="secondary" onClick={onOpen}>
            {t("map.grafo.center.readout.open")}
            <CornerDownLeft aria-hidden="true" />
          </Button>
          <Button variant="ghost" onClick={onCentre}>
            <Crosshair aria-hidden="true" />
            {t("map.grafo.center.readout.centre")}
          </Button>
        </>
      }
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
            <span className="font-semibold" style={{ color: scale.color }}>
              {relationPhrase(t, item.kind, item.direction)}
            </span>
            {` · ${confidenceText(t, item.band, detail?.probability ?? null)}`}
          </span>
        </p>
        {verdict ? <p className="m-0 pl-5 text-xs text-muted-foreground">{verdict}</p> : null}
      </div>
      {children}
    </Readout>
  );
}

/** "Leitura" at 13-40 (design §5.1 "Readout"): counts by kind × band, suggestions, names, list. */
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
  const strongest = model.neighbours.filter((each) => each.band === "high");
  const truncation = truncationNote(t, model);
  return (
    <section
      aria-label={t("viz.readout.label")}
      className="grid min-w-0 content-start gap-5"
      data-viz-readout=""
    >
      <div className="grid gap-2">
        <p className="m-0 text-xs font-semibold tracking-[0.06em] text-muted-foreground">
          {t("viz.readout.label").toLocaleUpperCase(t.locale)}
        </p>
        {truncation ? <p className="m-0 text-sm text-secondary-foreground">{truncation}</p> : null}
      </div>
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
                  className="py-1 text-left font-semibold"
                  style={{ color: scale.color }}
                >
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
      <div className="grid gap-1">
        <h3 className="m-0 text-xs font-semibold text-secondary-foreground">
          {t("map.grafo.center.readout.namesInDrawing")}
        </h3>
        <p className="m-0 text-sm text-secondary-foreground">
          {t("map.grafo.center.readout.namesBody")}
        </p>
      </div>
      {strongest.length > 0 ? (
        <div className="grid gap-1 border-t border-border pt-3">
          <h3 className="m-0 text-xs font-semibold text-secondary-foreground">
            {t("map.grafo.center.readout.strongest")}
          </h3>
          <ReadoutList
            label={t("map.grafo.center.readout.strongest")}
            rows={strongest.slice(0, 8).map((item) => ({
              id: item.id,
              title: item.title,
              lead: (
                <span style={{ color: kindScale(item.kind).color }} className="inline-flex">
                  <StanceGlyph stance={kindScale(item.kind).glyph} size={12} />
                </span>
              ),
              trailing: trailingWord(t, item)
            }))}
          />
        </div>
      ) : null}
      <div>
        <Button variant="secondary" onClick={onShowAll}>
          {t("map.grafo.center.seeAll", {
            values: { count: formatCount(t.locale, model.neighbours.length) }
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

/** "Como ler": the marks the dial draws, then their words (design §5.1 round 4). */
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
      mark: <BandStrip words={bandWords(t)} />,
      markText: bandWords(t).join(", "),
      text: t("map.grafo.center.key.ring")
    }
  ];
  if (model.neighbours.some((each) => each.band === "unknown"))
    items.push({
      id: "unknown",
      mark: (
        <svg width={12} height={12} viewBox="0 0 12 12" className="block">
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
  if (!dense && model.neighbours.some((each) => each.otherBranch))
    items.push({
      id: "branch",
      mark: <SwatchOtherBranch />,
      text: t("map.grafo.center.key.otherBranch")
    });
  return <HowToRead label={t("viz.howToRead.label")} items={items} />;
}

/** What the dial reports to its surface: the four states. */
export type DialState = "loading" | "empty" | "error" | "success";

/**
 * The dial for one note's answer, with its readout: everything but the read. `size` comes from the
 * width the figure is given (wide from 832 px).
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
  onState
}: {
  t: Translator;
  load: ReturnType<typeof useNeighbourhood>["load"];
  onState?: (state: DialState) => void;
  onRetry: () => void;
  onOpenNote: (noteId: string) => void;
  onCentre: (noteId: string) => void;
  view: ChartView;
  onViewChange: (view: ChartView) => void;
  /** A screen's opening selection (the 13-40 selected capture); the dial's own rule otherwise. */
  initialSelection?: string | null;
}) {
  const model = useMemo(
    () => (load.status === "ready" ? buildDialModel(load.answer) : null),
    [load]
  );
  const { measure, probe, source } = useVizMeasureState(tableMeasure);
  const [widthRef, width] = useElementWidth<HTMLDivElement>();
  const size: DialSize = width === 0 || width >= wideFigureWidth ? "wide" : "compact";
  const count = model?.neighbours.length ?? 0;
  const opening =
    initialSelection !== undefined ? initialSelection : model ? openingSelection(model) : null;
  const [chosen, setChosen] = useState<{ focus: string; id: string | null } | null>(null);
  const focusId = model?.focus.id ?? "";
  const selectedId = chosen && chosen.focus === focusId ? chosen.id : opening;
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState<{ id: string; text: string } | null>(null);
  // Each selection is its own event: the same sentence said again is spoken again.
  const events = useRef(0);

  const layout = useMemo(
    () =>
      model && measure && count > 0 ? layoutDial({ t, model, size, measure, selectedId }) : null,
    [model, measure, count, t, size, selectedId]
  );
  const order = useMemo(() => layout?.order ?? [], [layout]);
  const byId = useMemo(
    () => new Map((model?.neighbours ?? []).map((each) => [each.id, each] as const)),
    [model]
  );
  const select = useCallback(
    (id: string | null) => {
      setChosen({ focus: focusId, id });
      const item = id ? byId.get(id) : null;
      setAnnouncement({
        id: `select-${id ?? "none"}-${(events.current += 1)}`,
        text: item
          ? t("map.grafo.center.announce.selected", { values: { title: item.title } })
          : t("map.grafo.center.announce.cleared")
      });
    },
    [byId, focusId, t]
  );
  const cursor = useChartCursor({
    ids: order,
    onSelect: (id) => select(id),
    onClear: () => select(null),
    canClear: selectedId !== null,
    onFocus: (id) => {
      setFocused(id);
      const item = byId.get(id);
      if (!item) return;
      setAnnouncement({
        id: `focus-${id}`,
        text: t("map.grafo.center.announce.focus", {
          values: {
            title: item.title,
            relation: relationPhrase(t, item.kind, item.direction),
            confidence: confidenceText(t, item.band, null),
            index: formatCount(t.locale, order.indexOf(id) + 1),
            count: formatCount(t.locale, order.length)
          }
        })
      });
    }
  });
  const onKey = (id: string, event: KeyboardEvent): boolean => {
    if (event.key === "Enter") {
      event.preventDefault();
      onOpenNote(id);
      return true;
    }
    if (event.key === "PageDown" || event.key === "PageUp" || event.key === " ") {
      if (event.key === " ") {
        event.preventDefault();
        select(id);
        return true;
      }
      const starts = sectorStarts(order, model!);
      const here = starts.filter((start) => order.indexOf(start) <= order.indexOf(id)).at(-1)!;
      const at = starts.indexOf(here);
      const next =
        event.key === "PageDown"
          ? starts[Math.min(starts.length - 1, at + 1)]
          : starts[Math.max(0, at - 1)];
      if (next) {
        event.preventDefault();
        cursor.setActiveId(next);
        // Focus follows the cursor, as the arrows do.
        const element = document.querySelector(`[data-dial-item="${next}"]`);
        if (element instanceof SVGElement) element.focus();
      }
      return true;
    }
    return false;
  };

  // Hover, then keyboard focus, then the selection writes the readout.
  const targetId = hoverId ?? focused ?? selectedId;
  const target = targetId ? byId.get(targetId) : undefined;
  const dense = layout?.geometry.regime === "dense";
  const detailIds = useMemo(() => {
    if (!model) return [];
    const wanted = dense
      ? [target, selectedId ? byId.get(selectedId) : undefined].filter(
          (each): each is DialNeighbour => each !== undefined
        )
      : model.neighbours;
    return wanted.map((each) => each.edgeId);
  }, [model, dense, target, selectedId, byId]);
  const details = useRelationDetails(detailIds, focusId, load.status === "ready");

  // The drift probe: the canvas against the table over every label the dial drew.
  const drift = useMemo(() => {
    if (!layout || !probe) return null;
    const style = sweepStyles[layout.geometry.regime];
    const texts: { text: string; font: VizFont }[] = [
      ...layout.sweep.headers.map((header) => ({ text: header.text, font: style.header })),
      ...layout.sweep.labels.flatMap((label) => [
        ...label.lines.map((text) => ({ text, font: style.label })),
        ...label.meta.flatMap((text) =>
          text
            .split(otherBranchPrefix)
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

  const state: ChartState =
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
  const ready = state.status === "ready";
  const reservedGeometry = dialGeometry(size, dialRegime(Math.max(count, 1), size));
  const headline = model ? model.focus.title : "";
  const figureLabel = t("map.grafo.center.chart.label", {
    values: { connections: countPhrase(t, "connections", count) }
  });

  const surfaceState: DialState =
    source === "failed" ? "error" : state.status === "ready" ? "success" : state.status;
  useEffect(() => {
    onState?.(surfaceState);
  }, [onState, surfaceState]);

  const readout =
    !ready || !model ? null : target ? (
      <NeighbourReadout
        t={t}
        item={target}
        detail={details.get(target.edgeId)}
        selected={target.id === selectedId}
        onOpen={() => onOpenNote(target.id)}
        onCentre={() => onCentre(target.id)}
      >
        {dense ? null : (
          <div className="border-t border-border pt-3">
            <DialList t={t} model={model} selectedId={selectedId} onSelect={(id) => select(id)} />
          </div>
        )}
      </NeighbourReadout>
    ) : (
      <DenseReading t={t} model={model} onShowAll={() => onOpenNote(focusId)} />
    );

  return (
    <div
      className="grid min-w-0 gap-6 min-[1180px]:grid-cols-[minmax(0,1fr)_25rem]"
      data-dial-state={surfaceState}
      {...(drift === null ? {} : { "data-label-drift-px": drift.toFixed(2) })}
    >
      <div
        className="min-w-0 rounded-lg border border-border bg-surface p-6 [box-shadow:var(--shadow-sheet)] max-[1179px]:p-4"
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(null);
        }}
      >
        <ChartFrame
          t={t}
          label={figureLabel}
          kicker={
            model && ready
              ? kickerText(t, model)
              : state.status === "loading"
                ? ""
                : t("map.grafo.center.kickerPlain")
          }
          headline={headline}
          standfirst={model && ready ? standfirst(t, model) : ""}
          state={state}
          reservedHeight={reservedGeometry.height + 190}
          backdrop={<DialBackdrop bands={[146, 182]} rings={[128, 164, 200]} disc={212} />}
          chart={
            <div ref={widthRef} className="flex w-full flex-1 items-center">
              {layout && model && measure ? (
                <DialFigure
                  t={t}
                  model={model}
                  layout={layout}
                  measure={measure}
                  selectedId={selectedId}
                  hoverId={hoverId}
                  label={figureLabel}
                  cursor={cursor}
                  onPick={(id) => select(id)}
                  onHover={setHoverId}
                  onKey={onKey}
                />
              ) : null}
            </div>
          }
          table={
            model ? (
              <DialList t={t} model={model} selectedId={selectedId} onSelect={(id) => select(id)} />
            ) : null
          }
          twin="list"
          view={view}
          onViewChange={onViewChange}
          howToRead={model ? <DialKey t={t} model={model} dense={dense} /> : null}
          {...(model && dense ? { truncation: truncationNote(t, model) } : {})}
          footer={model ? connectionsLine(t, model.neighbours) : ""}
          skeleton={<DialSkeleton />}
          announcement={announcement}
        />
        <p className="sr-only">{t("map.grafo.center.chart.help")}</p>
      </div>
      <aside className={cn("min-w-0", ready ? "" : "hidden min-[1180px]:block")}>{readout}</aside>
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
}) {
  const [revision, setRevision] = useState(0);
  useObjectChanged([`memora://note/${noteId}`], () => setRevision((value) => value + 1), active);
  const { load, retry } = useNeighbourhood(noteId, active, revision);
  return (
    <DialView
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
