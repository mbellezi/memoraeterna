import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent
} from "react";
import type { TopicHealth } from "@app/domain";
import type { Translator } from "@app/i18n";

import { graphTopicTokenName } from "../../../../components/graph/graph-tokens";
import { countLabel } from "../../../../components/topic-page/topic-page-model";
import { cn } from "../../../../lib/cn";
import { fitLabel, fitLines } from "../../explore/label-fit";
import { toneClass, toneIcon } from "./health-marks";
import {
  fitMapLabel,
  labelPadding,
  mapLabelMinHeight,
  mapLineHeight,
  mapOutlineAir,
  type MapLabelForm,
  type MeasureText
} from "./icicle-fit";
import { mapBlockFill, moveFocus, type FocusMove, type IcicleLayout } from "./icicle-layout";
import { mapBoxes, mapGap, mapTopicColours, type MapBox } from "./map-icicle";
import { cellLabel, cellName, shapeHealth } from "./shape-model";
import { useMeasure } from "./use-measure";

/** The chart's height is layout, not copy: 440 px holds a few hundred notes legibly. */
export const mapChartHeight = 440;
/** The width assumed before the chart has been measured (and when it cannot be). */
const defaultAreaWidth = 560;
/** The labels' fonts, in the interface's family (tokens.css), so the canvas measures what is drawn. */
const labelFamily = '"Inter Variable", Inter, ui-sans-serif, system-ui, sans-serif';
const labelFont = `500 12px ${labelFamily}`;
/** The first column's names are semibold. */
const areaFont = `600 12px ${labelFamily}`;
/** A block's name takes at most this many lines. */
const maxNameLines = 3;
/** The health glyph (16 px, solid) and the gap after it, beside a name. */
const glyphRoom = 22;

/** Depth runs left to right, so the vertical arrows move along a column and the horizontal ones between levels. */
const keyMoves: Partial<Record<string, FocusMove>> = {
  ArrowUp: "left",
  ArrowDown: "right",
  ArrowLeft: "up",
  ArrowRight: "down",
  Home: "home",
  End: "end"
};

/**
 * How much of its topic's colour a block's fill takes, in percent: a tint the words stay clear on.
 * At 12 the primary and secondary text keep 7.8:1 and 5.3:1 on every topic colour and column fill
 * in both themes (the warning text 4.8:1). The accent's "aqui" text would fall to 4.1:1 in light, so
 * the block that holds where the person was keeps its plain fill (its accent bar marks it).
 */
export const mapTopicTint = 12;

/**
 * Deeper columns are paler surfaces, each tinted with its topic's colour (owner 2026-11-14: topics
 * stay coloured); the words carry the meaning. The selected block takes the selection's fill.
 */
export function fillOf(row: number, selected: boolean, colour?: number): string {
  if (selected) return "var(--surface-selected)";
  const surface = mapBlockFill(row);
  return colour === undefined
    ? surface
    : `color-mix(in srgb, var(${graphTopicTokenName(colour)}) ${mapTopicTint}%, ${surface})`;
}

/** The 2 px edge in the topic's full colour, on the block's left, under every ring. */
export const topicEdge = (colour: number): string =>
  `inset 2px 0 0 0 var(${graphTopicTokenName(colour)})`;

const ringColour: Record<TopicHealth, string | null> = {
  good: null,
  attention: "var(--state-warning)",
  violation: "var(--state-danger)"
};

/**
 * The block's rings: the selection's 2 px accent outline with the health ring inside it (both show
 * at once), and the 3 px bar of the ancestor that holds where the person was. `outlinePx` is how
 * thick the outline is all round, so the label can keep clear of it.
 */
export function ringsOf(
  selected: boolean,
  health: TopicHealth,
  here: boolean,
  heightPx: number
): { shadow: string | undefined; outlinePx: number } {
  const rings: string[] = [];
  let outlinePx = 0;
  if (selected) {
    rings.push("inset 0 0 0 2px var(--accent)");
    outlinePx = 2;
  }
  const mark = ringColour[health];
  // A block too short for two rings keeps the selection's: its glyph and word carry the health.
  const room = heightPx >= mapLabelMinHeight(4);
  if (mark && (!selected || room)) {
    outlinePx = selected ? 4 : 2;
    rings.push(`inset 0 0 0 ${outlinePx}px ${mark}`);
  }
  // The ancestor that holds where the person was: a 3 px bar on its left edge.
  if (here) rings.push("inset 3px 0 0 0 var(--accent)");
  return { shadow: rings.length === 0 ? undefined : rings.join(", "), outlinePx };
}

export interface MapChartProps {
  t: Translator;
  layout: IcicleLayout;
  /** The chart starts at the root of the tree, not at a branch. */
  wholeTree: boolean;
  /** The level of the chart's root in the whole tree. */
  levelOffset: number;
  /** The block shown as selected; always one of the layout's blocks. */
  selectedKey: string | null;
  /** The drawn blocks that hold where the person came from (the "aqui" marker). */
  hereKeys: ReadonlySet<string>;
  /** The read stopped at its depth or node limit. */
  truncated: boolean;
  onSelect: (key: string) => void;
  /** Enter or a double click on a block: show its branch alone. */
  onZoomInto: (key: string) => void;
}

/**
 * The tree chart of the Map (design record §7.5): depth runs left to right (Áreas | Tópicos |
 * Subtópicos), a block is as tall as the notes it holds, siblings are sorted by size and a run of
 * blocks under 18 px is one dashed "mais N" block. Every block that is drawn on its own is a button
 * (one tab stop; arrows move, Enter zooms in). The table beside it lists every topic.
 */
export function MapChart({
  t,
  layout,
  wholeTree,
  levelOffset,
  selectedKey,
  hereKeys,
  truncated,
  onSelect,
  onZoomInto
}: MapChartProps) {
  const areaRef = useRef<HTMLDivElement>(null);
  const [areaWidth, setAreaWidth] = useState(defaultAreaWidth);
  useEffect(() => {
    const area = areaRef.current;
    if (!area || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? 0;
      // Coarse steps: a few pixels of window resize redraw nothing.
      if (width > 0) setAreaWidth(Math.max(16, Math.round(width / 8) * 8));
    });
    observer.observe(area);
    return () => observer.disconnect();
  }, []);
  const measure = useMeasure(labelFont);
  const measureArea = useMeasure(areaFont);

  const { boxes, reachable, deeper, shares } = useMemo(
    () => mapBoxes(layout, { widthPx: areaWidth, heightPx: mapChartHeight }),
    [layout, areaWidth]
  );
  const stop = selectedKey !== null && reachable.has(selectedKey) ? selectedKey : null;
  const firstReachable = stop ?? boxes.find((box) => box.cell && reachable.has(box.id))?.id ?? null;
  const colours = useMemo(() => mapTopicColours(layout), [layout]);
  const columnNames = mapColumnNames(t, shares.length, wholeTree && levelOffset === 0);
  const hidden = boxes.filter((box) => box.kind === "merged").length;
  const keys = legendKeys(boxes, selectedKey);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const from = (event.target as HTMLElement).closest<HTMLElement>("[data-cell]")?.dataset.cell;
    if (!from) return;
    if (event.key === "Enter") {
      event.preventDefault();
      onZoomInto(from);
      return;
    }
    const move = keyMoves[event.key];
    if (!move) return;
    const to = moveFocus(layout, from, move, reachable);
    event.preventDefault();
    if (to === null) return;
    areaRef.current?.querySelector<HTMLElement>(`[data-cell="${to}"]`)?.focus();
  };

  return (
    <figure className="m-0 flex min-w-0 flex-col gap-3">
      <div ref={areaRef} className="min-w-0">
        <div
          aria-hidden="true"
          className="mb-1 flex text-xs font-semibold text-secondary-foreground"
        >
          {shares.map((share, column) => (
            <span
              key={column}
              className="min-w-0 truncate px-2"
              style={{ width: `${share * 100}%` }}
            >
              {columnNames[column] ??
                t("topics.shape.chart.level", { values: { level: levelOffset + column + 1 } })}
            </span>
          ))}
        </div>
        <div
          role="group"
          aria-label={t("map.chart.label")}
          onKeyDown={onKeyDown}
          className="relative"
          style={{ height: mapChartHeight }}
        >
          {boxes.map((box) =>
            box.kind === "merged" ? (
              <MergedBlock key={box.id} t={t} box={box} />
            ) : box.kind === "direct" ? (
              <div
                key={box.id}
                aria-hidden="true"
                className="absolute rounded-md border border-dashed border-border-strong"
                style={rect(box)}
              />
            ) : (
              <Block
                key={box.id}
                t={t}
                box={box}
                wholeTree={wholeTree}
                levelOffset={levelOffset}
                measure={box.column === 0 ? measureArea : measure}
                colour={colours.get(box.id)}
                selected={box.id === selectedKey}
                here={hereKeys.has(box.id)}
                stop={box.id === firstReachable}
                onSelect={onSelect}
                onZoomInto={onZoomInto}
              />
            )
          )}
        </div>
      </div>
      <figcaption className="flex flex-wrap gap-x-5 gap-y-2 text-xs text-secondary-foreground">
        {/* Only the keys of marks the chart draws now (gate U2): no "selecionado" while the
            selection is the undrawn root, no "precisa de atenção" on a tree in good shape. */}
        <span>{t("map.chart.legend.height")}</span>
        {keys.attention ? (
          <span className="inline-flex items-center gap-1.5">
            <WarningGlyph />
            {t("map.chart.legend.attention")}
          </span>
        ) : null}
        {keys.selected ? (
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="h-3 w-4 rounded-sm"
              style={{ boxShadow: "inset 0 0 0 2px var(--accent)" }}
            />
            {t("map.chart.legend.selected")}
          </span>
        ) : null}
        {hereKeys.size > 0 ? (
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="h-3 w-4 rounded-sm bg-surface-selected"
              style={{ boxShadow: "inset 3px 0 0 0 var(--accent)" }}
            />
            {t("map.chart.legend.here")}
          </span>
        ) : null}
        {keys.direct ? (
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="h-3 w-4 rounded-sm border border-dashed border-border-strong"
            />
            {t("map.chart.legend.direct")}
          </span>
        ) : null}
      </figcaption>
      {truncated ? (
        <p className="m-0 text-xs text-muted-foreground">{t("topics.shape.chart.truncated")}</p>
      ) : null}
      {deeper > 0 ? (
        <p className="m-0 text-xs text-muted-foreground">
          {t(deeper === 1 ? "map.chart.deeperOne" : "map.chart.deeper", {
            values: { count: new Intl.NumberFormat(t.locale).format(deeper) }
          })}
        </p>
      ) : null}
      {hidden > 0 ? (
        <p className="m-0 text-xs text-muted-foreground">{t("map.chart.merged")}</p>
      ) : null}
    </figure>
  );
}

/**
 * Which of the legend's marks the chart draws: a block that needs attention (its health glyph), the
 * selected block (a selected root is not drawn), a dashed block of direct items.
 */
export function legendKeys(
  boxes: readonly MapBox[],
  selectedKey: string | null
): { attention: boolean; selected: boolean; direct: boolean } {
  const drawn = boxes.filter((box) => box.kind === "topic" || box.kind === "unsorted");
  return {
    attention: drawn.some((box) => (box.cell?.node?.health ?? "good") !== "good"),
    selected: selectedKey !== null && drawn.some((box) => box.id === selectedKey),
    direct: boxes.some((box) => box.kind === "direct")
  };
}

/**
 * The column headers of the whole tree from its root, one per level drawn: "Tópicos" for a tree of
 * one level, "Áreas | Tópicos" for two, the record's "Áreas | Tópicos | Subtópicos" for three. A
 * branch names its levels by number (null).
 */
export function mapColumnNames(
  t: Translator,
  levels: number,
  fromRoot: boolean
): (string | null)[] {
  if (!fromRoot) return Array.from({ length: levels }, () => null);
  const names = [
    t("map.chart.columns.areas"),
    t("map.chart.columns.topics"),
    t("map.chart.columns.subtopics")
  ];
  return levels <= 1 ? [names[1]!] : names.slice(0, levels);
}

/**
 * The lines of a block's name in the room it has (design record §5.3 rule 4): whole words, on as
 * many lines as the block's height holds above its count (at most three); a name that needs more
 * keeps its end on the last line ("Replicação experimental / do…esquecimento"), and a one-line
 * form is cut only between words. A single word wider than the block keeps the CSS tail ellipsis,
 * the last resort.
 */
export function mapNameLines(input: {
  form: MapLabelForm;
  name: string;
  count: string;
  widthPx: number;
  heightPx: number;
  outlinePx: number;
  /** Room beside the name for the health glyph and the "aqui" mark, in px. */
  besidePx: number;
  measure: MeasureText;
}): string[] {
  const { form, name, count, widthPx, heightPx, outlinePx, besidePx, measure } = input;
  if (form === "none") return [];
  const room = widthPx - labelPadding - besidePx;
  if (form === "nameCount") return [fitLabel(name, measure, room - measure(count) - 6).text];
  if (form === "name") return [fitLabel(name, measure, room).text];
  // Stacked: the count's line and the gap above it come off the height first.
  const text = heightPx - 2 * outlinePx - mapOutlineAir - mapLineHeight - 2;
  const lines = Math.min(maxNameLines, Math.max(1, Math.floor(text / mapLineHeight)));
  return fitLines(name, measure, room, lines, true).lines;
}

const rect = (box: MapBox): CSSProperties => ({
  left: box.x + mapGap / 2,
  top: box.y + mapGap / 2,
  width: Math.max(0, box.w - mapGap),
  height: Math.max(1, box.h - mapGap)
});

function WarningGlyph() {
  const Icon = toneIcon.warning;
  return <Icon className={toneClass.warning} />;
}

/** A run of small blocks as one dashed block: how many and how many notes; the table lists them. */
function MergedBlock({ t, box }: { t: Translator; box: MapBox }) {
  const notes = countLabel(t, "items", box.items);
  const names = box.members.map((cell) => cellName(t, cell, false)).join(", ");
  const label = t("map.chart.moreTopics", {
    values: { count: new Intl.NumberFormat(t.locale).format(box.members.length), notes }
  });
  return (
    <div
      title={`${label}: ${names}`}
      className="absolute flex items-center overflow-hidden rounded-md border border-dashed border-border-strong px-2 text-xs text-secondary-foreground"
      style={rect(box)}
    >
      <span aria-hidden="true" className="truncate">
        {label}
      </span>
      <span className="sr-only">{`${label}: ${names}`}</span>
    </div>
  );
}

function Block({
  t,
  box,
  wholeTree,
  levelOffset,
  measure,
  colour,
  selected,
  here,
  stop,
  onSelect,
  onZoomInto
}: {
  t: Translator;
  box: MapBox;
  wholeTree: boolean;
  levelOffset: number;
  measure: MeasureText;
  /** The block's topic colour index (`--graph-topic-<i + 1>`), none for a pseudo block. */
  colour: number | undefined;
  selected: boolean;
  here: boolean;
  stop: boolean;
  onSelect: (key: string) => void;
  onZoomInto: (key: string) => void;
}) {
  const cell = box.cell!;
  const node = cell.node;
  const health = node?.health ?? "good";
  const name = cellName(t, cell, wholeTree);
  const count = countLabel(t, "items", cell.value);
  const rings = ringsOf(selected, health, here, box.h - mapGap);
  const form = fitMapLabel({
    widthPx: box.w - mapGap,
    heightPx: box.h - mapGap,
    outlinePx: rings.outlinePx,
    name,
    count,
    measure
  });
  const label = cellLabel(t, cell, wholeTree, levelOffset);
  const HealthIcon = health === "good" ? null : toneIcon[shapeHealth[health].tone];
  const hereBeside = here && form !== "stacked";
  const lines = mapNameLines({
    form,
    name,
    count,
    widthPx: box.w - mapGap,
    heightPx: box.h - mapGap,
    outlinePx: rings.outlinePx,
    besidePx:
      (HealthIcon ? glyphRoom : 0) + (hereBeside ? measure(`${t("map.chart.here")} ↳`) + 6 : 0),
    measure
  });
  return (
    <button
      type="button"
      data-cell={cell.key}
      data-form={form}
      aria-label={here ? `${label}, ${t("map.chart.here")}` : label}
      aria-pressed={selected}
      title={label}
      tabIndex={stop ? 0 : -1}
      onClick={() => onSelect(cell.key)}
      onDoubleClick={() => onZoomInto(cell.key)}
      style={{
        ...rect(box),
        background: fillOf(cell.row, selected, here ? undefined : colour),
        // The topic's edge lies under the rings: the selection's outline and the "aqui" bar cover it.
        boxShadow:
          [rings.shadow, colour === undefined ? undefined : topicEdge(colour)]
            .filter((shadow) => shadow !== undefined)
            .join(", ") || undefined
      }}
      className={cn(
        "absolute flex min-w-0 overflow-hidden rounded-md border-0 px-2 text-left text-xs text-foreground",
        form === "stacked"
          ? "flex-col justify-center gap-0.5 leading-4"
          : "items-center gap-1.5 leading-none",
        // The focus is a second, outer accent ring: the selection's own ring stays visible.
        "focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      )}
    >
      {form === "none" ? null : (
        <>
          <span className="flex min-w-0 items-center gap-1.5">
            <span className={cn("block min-w-0", cell.row <= 1 ? "font-semibold" : "font-medium")}>
              {lines.map((line, at) => (
                <span key={at} className="block overflow-hidden text-ellipsis whitespace-nowrap">
                  {line}
                </span>
              ))}
            </span>
            {HealthIcon ? <HealthIcon className={toneClass[shapeHealth[health].tone]} /> : null}
            {hereBeside ? (
              <span className="shrink-0 font-semibold text-accent">{`${t("map.chart.here")} ↳`}</span>
            ) : null}
          </span>
          {form === "nameCount" || form === "stacked" ? (
            <span className="flex shrink-0 items-center gap-1.5 whitespace-nowrap text-secondary-foreground tabular-nums">
              {count}
              {here && form === "stacked" ? (
                <span className="font-semibold text-accent">{`${t("map.chart.here")} ↳`}</span>
              ) : null}
            </span>
          ) : null}
        </>
      )}
    </button>
  );
}
