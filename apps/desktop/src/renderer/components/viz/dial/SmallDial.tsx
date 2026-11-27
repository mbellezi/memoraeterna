import { useMemo, useState, type ReactNode } from "react";
import { ArrowUpRight } from "lucide-react";
import type { Translator } from "@app/i18n";

import { cn } from "../../../lib/cn";
import { StanceGlyph } from "../../ui/glyphs";
import { Skeleton } from "../../ui/skeleton";
import { baselineOf, tableMeasure, vizTextStyle, type VizFont } from "../font-metrics";
import { formatCount } from "../headline";
import { round1 } from "../label-board";
import { kind as kindScale } from "../scales";
import { layoutSmallDial, smallDial, type SmallMark } from "./dial-layout";
import {
  confidenceText,
  connectionsLine,
  itemTitle,
  relationPhrase,
  type DialModel
} from "./dial-model";

/**
 * The small dial (F6 T212; design §5.1 "Context-panel variant", mock frame 3): the Map dial's bands,
 * rings and kind arcs at 304-320 px, each neighbour an 18 px disc in its kind's hue with its number
 * knocked out (hollow with a 2 px ring for a suggestion), its spoke weighted by band (dashed for a
 * suggestion), "esta nota" in the centre; below it one row per number with the same disc, the kind
 * glyph and the title (two lines, "· sugerida"). Above 12 the twelve strongest are numbered and a
 * caption says how many are drawn. The context panel's Grafo tab and the Note page draw it.
 */

const numberFont: VizFont = { family: "ui", size: 12, weight: 650 };
/** Two digits (10-12) keep 12 px with tighter tracking in the 20 px disc (round 4: no text under 12 px). */
const twoDigitFont: VizFont = { family: "ui", size: 12, weight: 650, tracking: -0.08 };
const pillFont: VizFont = { family: "ui", size: 12, weight: 550 };
const moreFont: VizFont = { family: "ui", size: 12, weight: 650 };
/** Every face the small dial draws, for the "no chart text under 12 px" test. */
export const smallDialFonts: readonly VizFont[] = [numberFont, twoDigitFont, pillFont, moreFont];
const ink = (token: string) => `var(${token})`;

function bandFillAt(r: number): string {
  return r <= smallDial.bands[0]
    ? "--viz-band-1"
    : r <= smallDial.bands[1]
      ? "--viz-band-2"
      : "--surface-raised";
}

/**
 * A numbered disc: filled in the kind's hue with the number knocked out, or hollow. In the figure (`marked`) the
 * contrast scan reads the disc (its fill, or the ring of a hollow one) against the band under it at 3:1; the
 * list's own copy is an icon beside a title and no mark.
 */
function NumberDisc({
  mark,
  x,
  y,
  sheet,
  ring,
  marked = false
}: {
  mark: Pick<SmallMark, "item" | "number">;
  x: number;
  y: number;
  /**
   * The hollow disc's inside: the sheet's token in the figure (it covers the bands and the spokes
   * under it), null in the list, where nothing lies under it and the row's own ground shows through.
   * A list disc filled with the sheet read as a 1:1 glyph in the journeys' scan, which takes an
   * icon's fill before its ring (T233 V2, live `context-graph`).
   */
  sheet: string | null;
  ring?: string | null;
  marked?: boolean;
}) {
  const scale = kindScale(mark.item.kind);
  const r = smallDial.markRadius;
  const markTag = marked ? { "data-contrast-mark": "neighbour" } : {};
  const inside = sheet === null ? "none" : ink(sheet);
  return (
    <g data-small-dial-mark={mark.number}>
      {ring ? (
        <circle
          cx={x}
          cy={y}
          r={r + 3}
          style={{ fill: inside, stroke: ink(ring), strokeWidth: 2 }}
        />
      ) : null}
      {mark.item.suggested ? (
        <circle
          {...markTag}
          cx={x}
          cy={y}
          r={r - 1}
          style={{ fill: inside, stroke: scale.color, strokeWidth: 2 }}
        />
      ) : (
        <circle {...markTag} cx={x} cy={y} r={r} style={{ fill: scale.color }} />
      )}
      <text
        x={x}
        y={round1(baselineOf(y - 8, 16, mark.number > 9 ? twoDigitFont : numberFont))}
        textAnchor="middle"
        style={{
          ...vizTextStyle(mark.number > 9 ? twoDigitFont : numberFont),
          // On the kind's fill the number takes the on-solid ink (4.5:1 on every `--stance-*`, the sheet's band
          // tone was 4.40:1 on two of them in light); on a hollow disc it is primary ink on the sheet.
          fill: ink(mark.item.suggested ? "--text-primary" : "--text-on-solid")
        }}
      >
        {mark.number}
      </text>
    </g>
  );
}

export function SmallDial({
  t,
  model,
  onOpenNote,
  onOpenMap,
  onShowList,
  side = false,
  corner
}: {
  t: Translator;
  model: Pick<DialModel, "neighbours"> & Partial<Pick<DialModel, "total">>;
  onOpenNote: (noteId: string) => void;
  onOpenMap?: () => void;
  onShowList?: () => void;
  /** The full-window button (`FullWindowButton`): the right end of the links row above the figure. */
  corner?: ReactNode;
  /**
   * On a wide page (the Note page): the dial at the left, at most 380 px, its rows in the width
   * left at its right (round 3), from a 640 px container; stacked below that.
   */
  side?: boolean;
}) {
  const layout = useMemo(() => layoutSmallDial(model), [model]);
  const [hover, setHover] = useState<string | null>(null);
  const { size, cx, cy, marks } = layout;
  const s = smallDial;
  // Above 12 the cut is said where the eye is (T233 round 3): a "+2" tag in the corridor at 12 o'clock,
  // where the clockwise run of numbers ends, and "12 de 14 no desenho" under the figure, which opens the
  // list twin when the host has one. The total is the note's whole count when the read was truncated.
  const total = Math.max(model.total ?? 0, model.neighbours.length);
  const rest = total - marks.length;
  const moreText = t("map.grafo.center.small.more", {
    values: { count: formatCount(t.locale, rest) }
  });
  // The tag's top: 4 px above the low ring (it was 10), so it keeps clear of the disc's upper edge,
  // which it touched at 12 o'clock (T233 round 3b); the dial's own geometry is not touched.
  const moreTop = cy - s.rings.low - 4;
  const moreWidth = Math.max(28, Math.ceil(tableMeasure(moreText, moreFont)) + 14);
  return (
    <div className={cn("min-w-0", side && "@container")} data-small-dial="">
      <div
        className={cn(
          "grid min-w-0 gap-3",
          side &&
            "@min-[640px]:grid-cols-[minmax(0,380px)_minmax(0,1fr)] @min-[640px]:items-start @min-[640px]:gap-x-6"
        )}
      >
        {/* "Abrir no Mapa" and "Ver como lista" right under the caption, never below the fold
          (round 3); the caption already says how many are drawn ("12 no desenho", round 4). */}
        <p className="col-span-full m-0 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          {onOpenMap ? (
            <button
              type="button"
              className="inline-flex items-center gap-1 text-accent hover:underline focus-visible:outline-2 focus-visible:outline-accent"
              onClick={onOpenMap}
            >
              {t("context.graph.openMap")}
              <ArrowUpRight aria-hidden="true" className="size-3.5" />
            </button>
          ) : null}
          {onShowList ? (
            <button
              type="button"
              className="text-accent hover:underline focus-visible:outline-2 focus-visible:outline-accent"
              onClick={onShowList}
            >
              {t("context.graph.showList")}
            </button>
          ) : null}
          {/* The full-window button: the right end of this row, level with the links, never over the figure. */}
          {corner ? <span className="ml-auto">{corner}</span> : null}
        </p>
        <div className="min-w-0">
          <svg
            aria-hidden="true"
            width={size}
            height={size}
            viewBox={`0 0 ${size} ${size}`}
            className="mx-auto block max-w-full"
            data-contrast-drawing=""
          >
            <circle
              cx={cx}
              cy={cy}
              r={s.disc}
              style={{ fill: ink("--surface-raised"), stroke: ink("--thread"), strokeWidth: 1 }}
            />
            <circle cx={cx} cy={cy} r={s.bands[1]} style={{ fill: ink("--viz-band-2") }} />
            <circle cx={cx} cy={cy} r={s.bands[0]} style={{ fill: ink("--viz-band-1") }} />
            {[s.rings.high, s.rings.medium, s.rings.low].map((r) => (
              <circle
                key={r}
                cx={cx}
                cy={cy}
                r={r}
                style={{ fill: "none", stroke: ink("--thread"), strokeWidth: 1 }}
              />
            ))}
            {layout.arcs.map((arc) => (
              <path
                key={arc.kind}
                d={arc.d}
                style={{
                  fill: "none",
                  stroke: kindScale(arc.kind as SmallMark["item"]["kind"]).color,
                  strokeWidth: s.arcWidth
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
                style={{
                  stroke: ink(hover === spoke.id ? "--accent" : "--border-strong"),
                  strokeWidth: spoke.width,
                  ...(spoke.dashed ? { strokeDasharray: "4 3" } : {})
                }}
              />
            ))}
            {marks.map((mark) => (
              <NumberDisc
                key={mark.item.id}
                mark={mark}
                x={mark.x}
                y={mark.y}
                sheet={bandFillAt(mark.ring)}
                ring={hover === mark.item.id ? "--accent" : null}
                marked
              />
            ))}
            <rect
              x={cx - s.pill.width / 2 - 4}
              y={cy - s.pill.height / 2 - 4}
              width={s.pill.width + 8}
              height={s.pill.height + 8}
              rx={s.pill.height / 2 + 4}
              style={{ fill: ink("--surface-selected") }}
            />
            <rect
              x={cx - s.pill.width / 2}
              y={cy - s.pill.height / 2}
              width={s.pill.width}
              height={s.pill.height}
              rx={s.pill.height / 2}
              style={{ fill: ink("--surface-raised"), stroke: ink("--accent"), strokeWidth: 2 }}
            />
            <text
              x={cx}
              y={round1(baselineOf(cy - 9, 18, pillFont))}
              textAnchor="middle"
              style={{ ...vizTextStyle(pillFont), fill: ink("--text-primary") }}
            >
              {t("map.grafo.center.card.thisNote")}
            </text>
            {rest > 0 ? (
              <g data-small-dial-more={rest}>
                <rect
                  x={round1(cx - moreWidth / 2)}
                  y={round1(moreTop)}
                  width={moreWidth}
                  height={20}
                  rx={10}
                  style={{
                    fill: ink("--surface-raised"),
                    stroke: ink("--border-strong"),
                    strokeWidth: 1,
                    strokeDasharray: "3 2"
                  }}
                />
                <text
                  x={cx}
                  y={round1(baselineOf(moreTop, 20, moreFont))}
                  textAnchor="middle"
                  style={{ ...vizTextStyle(moreFont), fill: ink("--text-secondary") }}
                >
                  {moreText}
                </text>
              </g>
            ) : null}
          </svg>
          {rest > 0 ? (
            <SmallDialCut t={t} shown={marks.length} total={total} onShowList={onShowList} />
          ) : null}
        </div>
        <ol aria-label={t("context.graph.listLabel")} className="m-0 grid list-none gap-0.5 p-0">
          {marks.map((mark) => {
            const scale = kindScale(mark.item.kind);
            const relation = `${relationPhrase(t, mark.item.kind, mark.item.direction)}, ${confidenceText(t, mark.item.band, null)}`;
            return (
              <li key={mark.item.id}>
                <button
                  type="button"
                  className="flex w-full min-w-0 items-start gap-2 rounded-md px-1 py-1 text-left hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-accent"
                  title={`${itemTitle(t, mark.item)} · ${relation}`}
                  onClick={() => onOpenNote(mark.item.id)}
                  onPointerEnter={() => setHover(mark.item.id)}
                  onPointerLeave={() => setHover(null)}
                  onFocus={() => setHover(mark.item.id)}
                  onBlur={() => setHover(null)}
                >
                  <svg
                    aria-hidden="true"
                    width={20}
                    height={20}
                    viewBox="0 0 20 20"
                    className="shrink-0"
                  >
                    <NumberDisc mark={mark} x={10} y={10} sheet={null} />
                  </svg>
                  <span
                    aria-hidden="true"
                    className="mt-1 inline-flex shrink-0"
                    style={{ color: scale.color }}
                  >
                    <StanceGlyph stance={scale.glyph} size={12} />
                  </span>
                  <span className="line-clamp-2 min-w-0 text-xs text-foreground">
                    {itemTitle(t, mark.item)}
                    <span className="sr-only">{`, ${relation}`}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}

/**
 * "12 de 14 no desenho · ver todas" centred under the figure: the cut, readable at the dial (not only in
 * the grey heading), and the way to the list twin that holds every connection.
 */
function SmallDialCut({
  t,
  shown,
  total,
  onShowList
}: {
  t: Translator;
  shown: number;
  total: number;
  onShowList: (() => void) | undefined;
}) {
  const cut = t("map.grafo.center.small.cut", {
    values: { shown: formatCount(t.locale, shown), total: formatCount(t.locale, total) }
  });
  return (
    <p className="m-0 mt-1 text-center text-xs text-secondary-foreground" data-small-dial-cut="">
      <span>{cut}</span>
      {onShowList ? (
        <>
          <span aria-hidden="true"> · </span>
          <button
            type="button"
            className="text-accent hover:underline focus-visible:outline-2 focus-visible:outline-accent"
            onClick={onShowList}
          >
            {t("map.grafo.center.small.seeAll")}
          </button>
        </>
      ) : null}
    </p>
  );
}

/** The small dial's heading: the counts ("11 conexões, 3 delas sugeridas") and the bands' rule. */
export function SmallDialCounts({
  t,
  model,
  className
}: {
  t: Translator;
  model: Pick<DialModel, "neighbours"> & Partial<Pick<DialModel, "total">>;
  className?: string;
}) {
  const total = Math.max(model.total ?? 0, model.neighbours.length);
  // The note's whole count when the read was truncated (57 related, 40 read): its suggestions are
  // known for the read ones only, so the line says the total alone (round 4). How many are drawn is
  // said at the figure ("12 de 14 no desenho", `SmallDialCut`, T233 round 3), not again here.
  const line =
    total > model.neighbours.length
      ? t("map.grafo.center.linksTotal", { values: { count: formatCount(t.locale, total) } })
      : connectionsLine(t, model.neighbours);
  return (
    <p className={cn("m-0 grid text-xs text-muted-foreground", className)}>
      <span>{line}</span>
      <span>{t("context.graph.hint")}</span>
    </p>
  );
}

/**
 * Loading in the small dial's shape and at its success height: the 202 px disc in the figure's
 * square, and six rows of a numbered disc and two lines of title.
 */
export function SmallDialSkeleton() {
  const box = (smallDial.arcRadius + smallDial.arcWidth) * 2 + 8;
  return (
    <div className="grid gap-3" aria-hidden="true" data-small-dial-skeleton="">
      <div className="mx-auto grid place-items-center" style={{ width: box, height: box }}>
        <Skeleton
          className="h-auto"
          style={{ width: smallDial.disc * 2, height: smallDial.disc * 2, borderRadius: "50%" }}
        />
      </div>
      <div className="grid gap-0.5">
        {["w-4/5", "w-3/4", "w-5/6", "w-2/3", "w-4/5", "w-3/5"].map((width, row) => (
          <div key={row} className="flex items-start gap-2 px-1 py-1">
            <Skeleton
              className="h-auto shrink-0"
              style={{ width: 18, height: 18, borderRadius: "50%" }}
            />
            <div className="grid min-w-0 flex-1 gap-1.5 pt-0.5">
              <Skeleton className={cn("h-3", width)} />
              <Skeleton className="h-3 w-1/2" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
