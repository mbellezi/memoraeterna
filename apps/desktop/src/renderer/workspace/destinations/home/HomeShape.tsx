import { useLayoutEffect, useState, type CSSProperties, type ReactNode } from "react";
import type { Translator } from "@app/i18n";

import { graphTopicTokenName } from "../../../components/graph/graph-tokens";
import { topicHueIndices } from "../../../components/graph/topic-hue";
import { useTopicHues } from "../../../components/graph/topic-hue-store";
import { SolidTriangle } from "../../../components/ui/solid-glyphs";
import { cn } from "../../../lib/cn";
import {
  biggestRoot,
  pieceWidths,
  shapeSegments,
  shapeLabelMetrics,
  shapeTotals,
  stripWeight,
  tooBigTopics
} from "./home-model";
import { countText, pluralKey } from "./home-text";
import { nameLines } from "../fitted-lines";
import type { HomeShape } from "../../../../shared/ipc-home";

const nbsp = " ";

/** The narrowest piece that still carries its ink dot, in px (the dot is 8 px with 3 px before it). */
const dotRoomPx = 16;

/** The id the "Sem lugar" piece and its legend item share for the hover link between them. */
const unsortedId = "unsorted";

/** One first-level topic: its piece on the bar and its item in the legend under it. */
interface Cell {
  id: string;
  title: string;
  count: string;
  notes: number;
  tooBig: boolean;
  /** The topic's own hue token, or null for a neutral piece. */
  hue: string | null;
  /** The legend item's accessible name and hover text: the whole name, count and what else it says. */
  label: string;
}

/**
 * The plan's Shape lens on Home, as one small chart (design record §7.1; T233 rounds 3 and 4): a
 * line with the tree's size, a sentence with the one thing worth knowing (its biggest root), a bar
 * of the notes and ONE legend under it (T233 round 4b). The bar has one piece per first-level topic,
 * largest first, in its own tint with its ink dot and as wide as its share of the notes; the notes on
 * the tree's root, which have no place ("Sem lugar", as the Map's Árvore draws them), close it with a
 * dashed piece, so the pieces add up to the total the line prints. The legend reads in the bar's
 * order, every topic exactly once: its tinted tile with the ink dot, its whole name (wrapping, never
 * cut) and its count, "Sem lugar" last with its dashed tile. The legend items are the buttons (the
 * pieces are hidden from screen readers); pointing at one highlights the other. A root that is too
 * big carries a solid triangle and a warning edge.
 */
export function ShapeStrip({
  t,
  shape,
  onOpenMap,
  onOpenRoot,
  onOpenUnsorted
}: {
  t: Translator;
  shape: HomeShape;
  onOpenMap?: (() => void) | undefined;
  onOpenRoot?: ((id: string) => void) | undefined;
  onOpenUnsorted?: (() => void) | undefined;
}) {
  useTopicHues();
  const [room, setStrip] = useStripWidth();
  const [hover, setHover] = useState<string | null>(null);
  const totals = shapeTotals(shape);
  const segments = shapeSegments(shape);
  const tooBig = tooBigTopics(shape);
  // Each piece in its topic's own hue from the one hue map, the one the Map, Explore and the side
  // panel give it; "Sem lugar" stays neutral.
  const hueOf = topicHueIndices(
    shape.roots.map((root) => ({ id: root.id, parentId: null, title: root.title }))
  );
  const n = (value: number) => new Intl.NumberFormat(t.locale).format(value);
  const cells: Cell[] = segments.map((segment) => {
    const title =
      segment.title === null || segment.title === "" ? t("topics.unnamed") : segment.title;
    const index = hueOf.get(segment.id);
    return {
      id: segment.id,
      title,
      count: n(segment.notes),
      notes: segment.notes,
      tooBig: segment.tooBig,
      hue: index === undefined ? null : graphTopicTokenName(index),
      label: [
        title,
        countText(t, "notes", segment.notes),
        segment.tooBig ? t("home.shape.rootTooBig") : null
      ]
        .filter((part) => part !== null)
        .join(" · ")
    };
  });
  // One scale for the bar: every piece, "Sem lugar" too, as long as its notes.
  const weights = [
    ...cells.map((cell) => cell.notes),
    ...(totals.unsorted > 0 ? [totals.unsorted] : [])
  ];
  const widths = room === null ? null : pieceWidths(weights, room);
  // The tree's size alone (T213); with notes on the root, the sum the bar draws ("72 notas: 69 em 8
  // tópicos e 3 sem lugar").
  const summary =
    totals.unsorted > 0
      ? t("home.shape.summaryUnsorted", {
          values: {
            notes: countText(t, "notes", totals.total),
            placed: n(totals.placed),
            topics: countText(t, "topics", shape.topics),
            unsorted: t("home.shape.unsortedCount", { values: { count: n(totals.unsorted) } })
          }
        })
      : t("home.shape.summary", {
          values: {
            notes: countText(t, "notes", totals.total),
            topics: countText(t, "topics", shape.topics)
          }
        });
  const biggest = biggestRoot(shape);
  const headline =
    biggest === null || biggest.notes === 0
      ? null
      : t(biggest.area ? "home.shape.biggestArea" : "home.shape.biggestTopic", {
          values: {
            name:
              biggest.title === null || biggest.title === "" ? t("topics.unnamed") : biggest.title,
            notes: countText(t, "notes", biggest.notes)
          }
        });
  const open = (cell: Cell) => (onOpenRoot ? () => onOpenRoot(cell.id) : undefined);
  const unsortedName = t("home.shape.unsorted");
  const unsortedLabel = `${unsortedName} · ${countText(t, "notes", totals.unsorted)}${
    onOpenUnsorted ? `: ${t("home.shape.unsortedOpen")}` : ""
  }`;
  return (
    <section aria-label={t("home.shape.label")} className="grid min-w-0 gap-3">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
        <div className="grid min-w-0 gap-1">
          <p className="m-0 min-w-0 text-sm text-muted-foreground [text-wrap:pretty]">
            <span className="font-medium text-foreground">{t("home.shape.title")}</span>
            {`${nbsp}·${nbsp}`}
            {summary}
          </p>
          {headline === null ? null : (
            <p
              data-shape-headline=""
              className="m-0 min-w-0 font-reading text-base text-foreground [text-wrap:pretty]"
            >
              {headline}
            </p>
          )}
        </div>
        <p className="m-0 flex min-w-0 flex-wrap items-center gap-x-1.5 text-sm text-secondary-foreground">
          {tooBig > 0 ? (
            <>
              <SolidTriangle className="size-3.5 text-warning" />
              <span className="font-medium text-foreground">
                {t(pluralKey(t.locale, tooBig, "home.shape.tooBigOne", "home.shape.tooBigOther"), {
                  values: { count: n(tooBig) }
                })}
              </span>
              <span aria-hidden="true">·</span>
            </>
          ) : null}
          <button
            type="button"
            onClick={onOpenMap}
            disabled={!onOpenMap}
            className={cn(
              "cursor-pointer rounded-sm border-0 bg-transparent p-0 text-sm font-medium text-accent hover:text-accent-hover",
              "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-default"
            )}
          >
            {t("home.shape.seeInMap")}
          </button>
        </p>
      </div>
      {/* The bar: one row, each piece as wide as its share of the notes; a picture of the legend
          under it, so hidden from screen readers and out of the tab order. */}
      <ul
        ref={setStrip}
        aria-hidden="true"
        data-shape-bar=""
        className="m-0 flex min-w-0 list-none flex-nowrap items-stretch gap-0.5 p-0"
      >
        {cells.map((cell, at) => (
          <li
            key={cell.id}
            data-shape-segment=""
            data-hover={hover === cell.id ? "" : undefined}
            style={{
              flex: `${stripWeight(cell.notes)} 1 0%`,
              minWidth: shapeLabelMetrics.pieceMinPx
            }}
            onMouseEnter={() => setHover(cell.id)}
            onMouseLeave={() => setHover(null)}
            onClick={open(cell)}
            className={cn("min-w-0", onOpenRoot && "cursor-pointer")}
          >
            <span
              data-shape-piece=""
              className={cn(
                pieceClass,
                hover === cell.id && pieceHoverClass,
                cell.hue !== null && "flex items-center pl-[3px]",
                cell.tooBig ? "border-2 border-warning" : null
              )}
              style={tintOf(cell)}
            >
              {cell.hue === null || (widths !== null && (widths[at] ?? 0) < dotRoomPx) ? null : (
                <InkDot hue={cell.hue} />
              )}
            </span>
          </li>
        ))}
        {totals.unsorted > 0 ? (
          <li
            data-shape-unsorted=""
            data-hover={hover === unsortedId ? "" : undefined}
            className={cn("ml-2.5 min-w-0", onOpenUnsorted && "cursor-pointer")}
            style={{
              flex: `${stripWeight(totals.unsorted)} 1 0%`,
              minWidth: shapeLabelMetrics.pieceMinPx
            }}
            onMouseEnter={() => setHover(unsortedId)}
            onMouseLeave={() => setHover(null)}
            onClick={onOpenUnsorted}
          >
            <span
              data-shape-piece=""
              className={cn(
                pieceClass,
                hover === unsortedId && pieceHoverClass,
                "border border-dashed border-border-strong"
              )}
            />
          </li>
        ) : null}
      </ul>
      {/* The one legend: the bar's order, every topic once, its whole name and count. */}
      <ul
        data-shape-legend=""
        className="m-0 grid min-w-0 list-none grid-cols-[repeat(auto-fill,minmax(12.5rem,1fr))] gap-x-5 gap-y-1.5 p-0"
      >
        {cells.map((cell) => (
          <LegendItem
            key={cell.id}
            label={cell.label}
            name={cell.title}
            count={cell.count}
            tooBig={cell.tooBig}
            hovered={hover === cell.id}
            onHover={(on) => setHover(on ? cell.id : null)}
            onOpen={open(cell)}
            tile={
              <span
                aria-hidden="true"
                data-shape-tile=""
                className="mt-[3px] flex size-3.5 shrink-0 items-center justify-center rounded-[3px]"
                style={tintOf(cell)}
              >
                {cell.hue === null ? null : <InkDot hue={cell.hue} small />}
              </span>
            }
          />
        ))}
        {totals.unsorted > 0 ? (
          <LegendItem
            unsorted
            label={unsortedLabel}
            name={unsortedName}
            count={n(totals.unsorted)}
            tooBig={false}
            hovered={hover === unsortedId}
            onHover={(on) => setHover(on ? unsortedId : null)}
            onOpen={onOpenUnsorted}
            tile={
              <span
                aria-hidden="true"
                data-shape-tile=""
                className="mt-[3px] size-3.5 shrink-0 rounded-[3px] border border-dashed border-border-strong"
              />
            }
          />
        ) : null}
      </ul>
    </section>
  );
}

/** The strip's own width, read when it changes size (no timer); null until it is laid out. */
function useStripWidth(): [number | null, (node: HTMLUListElement | null) => void] {
  const [node, setNode] = useState<HTMLUListElement | null>(null);
  const [width, setWidth] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (!node || typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(([entry]) => {
      const next = entry ? Math.round(entry.contentRect.width) : 0;
      if (next > 0) setWidth(next);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [node]);
  return [width, setNode];
}

/** The bar's piece: the height of a bar; a root in its topic hue. */
const pieceClass = "block h-3.5 w-full rounded-[3px]";

/** A piece whose legend item is pointed at (or the piece itself). */
const pieceHoverClass = "outline outline-2 outline-offset-1 outline-accent";

const rootFill: CSSProperties = { background: "var(--viz-seq-3)" };

/** A piece's tint as a style: the topic's area tint with a thin outline (a tint alone is ~1.2 to 1.45:1 on the page). */
function tintOf(cell: Pick<Cell, "hue">): CSSProperties {
  return cell.hue === null
    ? rootFill
    : { background: `var(${cell.hue})`, boxShadow: "inset 0 0 0 1px var(--border-strong)" };
}

/** The topic's ink: one dot at a piece's start and inside its legend tile. */
function InkDot({ hue, small = false }: { hue: string; small?: boolean }) {
  return (
    <span
      data-contrast-mark="topic-ink"
      className={cn("block shrink-0 rounded-full", small ? "size-1.5" : "size-2")}
      style={{ background: `var(${hue}-ink)` }}
    />
  );
}

/** A root's name in its cell: the topics' two lines of whole words (`nameLines`). */
export const segmentLines = nameLines;

/**
 * One legend item, the button the piece stands for: its tile, its whole name (wrapping onto a
 * second line rather than cut) and its count after the name's end. Its hover and focus highlight
 * the piece.
 */
function LegendItem({
  label,
  name,
  count,
  tooBig,
  tile,
  hovered,
  onHover,
  onOpen,
  unsorted = false
}: {
  label: string;
  name: string;
  count: string;
  tooBig: boolean;
  tile: ReactNode;
  hovered: boolean;
  onHover: (on: boolean) => void;
  onOpen?: (() => void) | undefined;
  unsorted?: boolean;
}) {
  return (
    <li
      data-shape-legend-item=""
      data-shape-legend-unsorted={unsorted ? "" : undefined}
      className="min-w-0"
    >
      <button
        type="button"
        title={label}
        aria-label={label}
        onClick={onOpen}
        disabled={!onOpen}
        onMouseEnter={() => onHover(true)}
        onMouseLeave={() => onHover(false)}
        onFocus={() => onHover(true)}
        onBlur={() => onHover(false)}
        className={cn(
          "group flex w-full min-w-0 cursor-pointer items-start gap-2 rounded-sm border-0 bg-transparent p-0 text-left text-sm text-foreground",
          "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-default",
          unsorted && "text-secondary-foreground"
        )}
      >
        {tile}
        {tooBig ? <SolidTriangle className="mt-[3px] size-3.5 shrink-0 text-warning" /> : null}
        <span
          aria-hidden="true"
          className="min-w-0 flex-1 [overflow-wrap:normal] [text-wrap:pretty]"
        >
          <span
            data-piece-name=""
            className={cn("underline-offset-2 group-hover:underline", hovered && "underline")}
          >
            {name}
          </span>
          {nbsp}
          <span className="whitespace-nowrap tabular-nums text-muted-foreground">{count}</span>
        </span>
      </button>
    </li>
  );
}
