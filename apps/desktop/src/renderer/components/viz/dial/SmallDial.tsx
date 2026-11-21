import { useMemo, useState } from "react";
import { ArrowUpRight } from "lucide-react";
import type { Translator } from "@app/i18n";

import { cn } from "../../../lib/cn";
import { StanceGlyph } from "../../ui/glyphs";
import { Skeleton } from "../../ui/skeleton";
import { baselineOf, vizTextStyle, type VizFont } from "../font-metrics";
import { round1 } from "../label-board";
import { kind as kindScale } from "../scales";
import { layoutSmallDial, smallDial, type SmallMark } from "./dial-layout";
import { connectionsLine, itemTitle, type DialModel } from "./dial-model";

/**
 * The small dial (F6 T212; design §5.1 "Context-panel variant", mock frame 3): the Map dial's bands,
 * rings and kind arcs at 304-320 px, each neighbour an 18 px disc in its kind's hue with its number
 * knocked out (hollow with a 2 px ring for a suggestion), its spoke weighted by band (dashed for a
 * suggestion), "esta nota" in the centre; below it one row per number with the same disc, the kind
 * glyph and the title (two lines, "· sugerida"). Above 12 the twelve strongest are numbered and a
 * row says "e mais N". The context panel's Grafo tab and the Note page draw it.
 */

const numberFont: VizFont = { family: "ui", size: 12, weight: 650 };
const pillFont: VizFont = { family: "ui", size: 12, weight: 550 };
const ink = (token: string) => `var(${token})`;

function bandFillAt(r: number): string {
  return r <= smallDial.bands[0]
    ? "--viz-band-1"
    : r <= smallDial.bands[1]
      ? "--viz-band-2"
      : "--surface-raised";
}

/** A numbered disc: filled in the kind's hue with the number knocked out, or hollow. */
function NumberDisc({
  mark,
  x,
  y,
  sheet,
  ring
}: {
  mark: Pick<SmallMark, "item" | "number">;
  x: number;
  y: number;
  sheet: string;
  ring?: string | null;
}) {
  const scale = kindScale(mark.item.kind);
  const r = smallDial.markRadius;
  return (
    <g data-small-dial-mark={mark.number}>
      {ring ? (
        <circle
          cx={x}
          cy={y}
          r={r + 3}
          style={{ fill: ink(sheet), stroke: ink(ring), strokeWidth: 2 }}
        />
      ) : null}
      {mark.item.suggested ? (
        <circle
          cx={x}
          cy={y}
          r={r - 1}
          style={{ fill: ink(sheet), stroke: scale.color, strokeWidth: 2 }}
        />
      ) : (
        <circle cx={x} cy={y} r={r} style={{ fill: scale.color }} />
      )}
      <text
        x={x}
        y={round1(baselineOf(y - 8, 16, numberFont))}
        textAnchor="middle"
        style={{
          ...vizTextStyle(numberFont),
          fill: ink(mark.item.suggested ? "--text-primary" : sheet)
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
  onShowList
}: {
  t: Translator;
  model: Pick<DialModel, "neighbours">;
  onOpenNote: (noteId: string) => void;
  onOpenMap?: () => void;
  onShowList?: () => void;
}) {
  const layout = useMemo(() => layoutSmallDial(model), [model]);
  const [hover, setHover] = useState<string | null>(null);
  const { size, cx, cy, marks } = layout;
  const s = smallDial;
  return (
    <div className="grid min-w-0 gap-3" data-small-dial="">
      <svg
        aria-hidden="true"
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        className="mx-auto block max-w-full"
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
      </svg>
      <ol aria-label={t("context.graph.listLabel")} className="m-0 grid list-none gap-0.5 p-0">
        {marks.map((mark) => {
          const scale = kindScale(mark.item.kind);
          return (
            <li key={mark.item.id}>
              <button
                type="button"
                className="flex w-full min-w-0 items-start gap-2 rounded-md px-1 py-1 text-left hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-accent"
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
                  <NumberDisc mark={mark} x={10} y={10} sheet="--surface-raised" />
                </svg>
                <span
                  aria-hidden="true"
                  className="mt-1 inline-flex shrink-0"
                  style={{ color: scale.color }}
                >
                  <StanceGlyph stance={scale.glyph} size={12} />
                </span>
                <span
                  className="line-clamp-2 min-w-0 text-xs text-foreground"
                  title={itemTitle(t, mark.item)}
                >
                  {itemTitle(t, mark.item)}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
      <p className="m-0 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        {layout.rest > 0 ? (
          <span className="text-muted-foreground">
            {t("context.graph.more", { values: { count: String(layout.rest) } })}
          </span>
        ) : null}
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
      </p>
    </div>
  );
}

/** The small dial's heading: the counts ("11 conexões, 3 delas sugeridas") and the bands' rule. */
export function SmallDialCounts({
  t,
  model,
  className
}: {
  t: Translator;
  model: Pick<DialModel, "neighbours">;
  className?: string;
}) {
  return (
    <p className={cn("m-0 grid text-xs text-muted-foreground", className)}>
      <span>{connectionsLine(t, model.neighbours)}</span>
      <span>{t("context.graph.hint")}</span>
    </p>
  );
}

/** Loading in the small dial's shape: the disc and four rows. */
export function SmallDialSkeleton() {
  return (
    <div className="grid gap-3" aria-hidden="true" data-small-dial-skeleton="">
      <Skeleton className="mx-auto size-[218px]" style={{ borderRadius: "50%" }} />
      {[0, 1, 2, 3].map((row) => (
        <Skeleton key={row} className="h-8 w-full" />
      ))}
    </div>
  );
}
