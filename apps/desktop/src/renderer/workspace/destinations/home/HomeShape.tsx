import { useLayoutEffect, useState, type CSSProperties } from "react";
import type { Translator } from "@app/i18n";

import { graphTopicTokenName } from "../../../components/graph/graph-tokens";
import { topicHueIndices } from "../../../components/graph/topic-hue";
import { useTopicHues } from "../../../components/graph/topic-hue-store";
import { SolidTriangle } from "../../../components/ui/solid-glyphs";
import { cn } from "../../../lib/cn";
import {
  biggestRoot,
  foldShape,
  labelFits,
  pieceWidths,
  shapeSegments,
  shapeLabelMetrics,
  shapeTotals,
  stripWeight,
  tooBigTopics
} from "./home-model";
import { countText, pluralKey } from "./home-text";
import { fitLines } from "../explore/label-fit";
import { nameLines, useFittedLines } from "../fitted-lines";
import type { HomeShape } from "../../../../shared/ipc-home";

const nbsp = " ";

/** The gap before the "Sem lugar" piece, in px: its `ml-2.5` and the strip's own 2 px gap. */
const unsortedGapPx = 12;

/** The narrowest piece that still carries its ink dot, in px (the dot is 8 px with 3 px before it). */
const dotRoomPx = 16;

/**
 * One piece of the bar and what stands for it: a first-level topic, or the "mais N tópicos" piece
 * that holds the smallest ones above eight.
 */
interface Cell {
  id: string;
  /** The name under the piece (the "more" piece's is "mais 3 tópicos"). */
  title: string;
  /** What is printed after the name: the notes' number, or "24 notas" for the "more" piece. */
  count: string;
  notes: number;
  tooBig: boolean;
  /** The topic's own hue token, or null for a neutral piece. */
  hue: string | null;
  /** The piece's accessible name and hover text: the whole name, count and what else it says. */
  label: string;
  /** The folded piece opens the Map, a topic its own place. */
  more: boolean;
}

/**
 * The plan's Shape lens on Home, as one small chart (design record §7.1; T233 rounds 3 and 4): a
 * line with the tree's size, a sentence with the one thing worth knowing (its biggest root), and a
 * bar of the notes, one piece per first-level topic in its own tint with its width following its
 * notes. The topic's name and count are printed under its piece, the name on one line (cut after a
 * whole word when it must) and the count under it; a piece too narrow for its label still shows as
 * a tinted piece, and its name and count follow after the bar in one compact line of tiles, so no
 * topic hides behind a "mais N" (only above eight topics the smallest fold into one such piece).
 * The notes on the tree's root, which have no place ("Sem lugar", as the Map's Árvore draws them),
 * close the bar with a dashed piece of their own that opens where they are listed, so the pieces
 * add up to the total the line prints. A root that is too big carries a solid triangle and a
 * warning edge. A piece's full name and count are also its hover text and its screen-reader name.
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
  const totals = shapeTotals(shape);
  // The "Sem lugar" piece keeps its words whole, after a wider gap that sets it apart from the
  // topics; the roots share what it leaves.
  const unsortedWidth = totals.unsorted > 0 ? unsortedRoom(t, totals.unsorted) : 0;
  const rootsRoom =
    room === null ? null : room - (totals.unsorted > 0 ? unsortedWidth + unsortedGapPx : 0);
  const folded = foldShape(shapeSegments(shape));
  const tooBig = tooBigTopics(shape);
  // Each named piece in its topic's own hue from the one hue map (finding 1), the one the Map,
  // Explore and the side panel give it; the folded "mais N tópicos" piece and "Sem lugar" stay
  // neutral.
  const hueOf = topicHueIndices(
    shape.roots.map((root) => ({ id: root.id, parentId: null, title: root.title }))
  );
  const n = (value: number) => new Intl.NumberFormat(t.locale).format(value);
  const cells: Cell[] = folded.segments.map((segment) => {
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
        .join(" · "),
      more: false
    };
  });
  if (folded.more) {
    const names = folded.more.titles.map((title) =>
      title === null || title === "" ? t("topics.unnamed") : title
    );
    const title = t("home.shape.more", { values: { count: n(folded.more.count) } });
    const count = countText(t, "notes", folded.more.notes);
    cells.push({
      id: "more",
      title,
      count,
      notes: folded.more.notes,
      tooBig: false,
      hue: null,
      // The hidden names are said where the piece is named: its label and its hover text.
      label: `${title} · ${count}: ${names.join(", ")}`,
      more: true
    });
  }
  // Which pieces have the room for their name under them (an estimate on the bar's width; before
  // it is measured every piece carries its label). The others follow after the bar as tiles.
  const widths =
    rootsRoom === null
      ? null
      : pieceWidths(
          cells.map((cell) => cell.notes),
          rootsRoom
        );
  const labelled = cells.map(
    (cell, at) =>
      widths === null || labelFits(cell.title, widths[at] ?? 0, cell.tooBig, cell.count.length)
  );
  const rest = cells.filter((_, at) => !labelled[at]);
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
  // One scale for the bar: the "Sem lugar" piece is as long as its notes on the roots' scale, inside
  // the room its words take.
  const rootNotes = shape.roots.reduce((sum, root) => sum + root.notes, 0);
  const unsortedPiece =
    rootsRoom === null || rootNotes === 0
      ? unsortedWidth
      : Math.min(
          unsortedWidth,
          // Never narrower than its own words ("Sem lugar" over "3"), so the label sits under the
          // piece and not beside a sliver (T233 round 3c).
          Math.max(
            unsortedWidth - shapeLabelMetrics.insetPx,
            Math.round((totals.unsorted * rootsRoom) / rootNotes)
          )
        );
  const open = (cell: Cell) =>
    cell.more ? onOpenMap : onOpenRoot ? () => onOpenRoot(cell.id) : undefined;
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
      {/* One row, each piece as wide as its share of the notes (a flex weight over nothing). */}
      <ul ref={setStrip} className="m-0 flex min-w-0 list-none flex-nowrap items-start gap-0.5 p-0">
        {cells.map((cell, at) => (
          <Segment
            key={cell.id}
            cell={cell}
            labelled={labelled[at] ?? true}
            dot={widths === null || (widths[at] ?? 0) >= dotRoomPx}
            onOpen={open(cell)}
          />
        ))}
        {totals.unsorted > 0 ? (
          <UnsortedSegment
            t={t}
            count={totals.unsorted}
            width={unsortedWidth}
            piece={unsortedPiece}
            onOpen={onOpenUnsorted}
          />
        ) : null}
      </ul>
      {rest.length > 0 ? (
        // The pieces with no room for their words under them: tint, name and count, all of them.
        <ul
          data-shape-rest=""
          className="-mt-1 mb-0 mx-0 grid min-w-0 list-none grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-x-4 gap-y-0.5 p-0"
        >
          {rest.map((cell) => (
            <RestTile key={cell.id} cell={cell} onOpen={open(cell)} />
          ))}
        </ul>
      ) : null}
    </section>
  );
}

/**
 * The room the "Sem lugar" piece's words take: its name over its count (the one rule of every
 * label on the strip), with the words' right inset. The app's own short words, so they are never cut.
 */
function unsortedRoom(t: Translator, count: number): number {
  const { charPx, insetPx } = shapeLabelMetrics;
  const digits = new Intl.NumberFormat(t.locale).format(count).length;
  return Math.ceil(Math.max(t("home.shape.unsorted").length, digits) * charPx + insetPx);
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

/**
 * A piece of the chart and its words under it, one button (T233 round 3: chips with a frame read as
 * a list of links, not as a chart). Hover and focus outline the piece and underline the name.
 */
const columnClass = cn(
  "group flex w-full min-w-0 cursor-pointer flex-col gap-1.5 rounded-sm border-0 bg-transparent p-0 text-left text-sm text-foreground",
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-default"
);

/** The bar's piece: the height of a bar; a root in its topic hue, the "more" piece in neutral ink. */
const pieceClass =
  "block h-3.5 w-full rounded-[3px] group-hover:outline group-hover:outline-2 group-hover:outline-offset-1 group-hover:outline-accent";

/** The words under a piece: a little inset from its right edge so neighbours never touch. */
const wordsClass = "block min-w-0 pr-3 group-hover:[&_[data-piece-name]]:underline";

const rootFill: CSSProperties = { background: "var(--viz-seq-3)" };
// Option B: the folded piece is a neutral area like the topics' tinted ones, never louder than them.
const moreFill: CSSProperties = {
  background: "var(--surface-hover)",
  boxShadow: "inset 0 0 0 1px var(--border-strong)"
};

/** A piece's tint as a style: the topic's area tint with a thin outline (a tint alone is ~1.2 to 1.45:1 on the page). */
function tintOf(cell: Pick<Cell, "hue" | "more">): CSSProperties {
  if (cell.more) return moreFill;
  return cell.hue === null
    ? rootFill
    : { background: `var(${cell.hue})`, boxShadow: "inset 0 0 0 1px var(--border-strong)" };
}

/** A root's name in its cell: the topics' two lines of whole words (`nameLines`). */
export const segmentLines = nameLines;

/** The marker `PieceLabel` carries after the name's lines: the count follows the last of them. */
const inline = "\u0000inline";

/**
 * A text width with a margin of 8 %: the canvas measure the labels are fitted with reads a little
 * under what the page draws (T233 round 4: a name fitted to the pixel was cut inside a word by the
 * CSS ellipsis), and a label cut one word early is better than one cut inside a word.
 */
const safe = (measure: (text: string) => number) => (text: string) => measure(text) * 1.08;

/** The gap between a name's last line and the count after it, in px (the label's gap-1.5). */
const countGapPx = 6;

/**
 * A piece's name and count under it, in two lines at the most (T233 round 4): the name whole on one
 * line with the count directly under it; else the name on two lines with the count after its end;
 * else the name on one line, cut after a whole word with an ellipsis (never inside a word, never on
 * a small word; its head and its last words when the cut would keep under half of it), the count
 * under it. Never a third line. The button's label says both to a screen
 * reader and the hover text says the whole name.
 */
export function pieceLabelLines(
  title: string,
  count: string,
  measure: (text: string) => number,
  width: number
): { lines: string[]; countInline: boolean } | null {
  if (width <= 0) return null;
  if (measure(title) <= width) return { lines: [title], countInline: false };
  const two = fitLines(title, measure, width, 2);
  const last = two.lines.at(-1) ?? "";
  if (!two.cut && measure(last) + countGapPx + measure(count) <= width)
    return { lines: two.lines, countInline: true };
  const one = fitLines(title, measure, width, 1, false, { contentEnd: true }).lines[0] ?? title;
  // A cut that keeps under half of the name tells nothing ("Procedimentos…"): the head words and
  // the last ones stand for it instead (the navigator's rule, design record §5.3 rule 4).
  const ends = fitLines(title, measure, width, 1, true).lines[0] ?? one;
  return {
    lines: [[...one].length * 2 < [...title].length ? ends : one],
    countInline: false
  };
}

function PieceLabel({ title, count }: { title: string; count: string }) {
  const { box, lines } = useFittedLines(title, (measure, width) => {
    const label = pieceLabelLines(title, count, safe(measure), width);
    return label === null ? null : label.countInline ? [...label.lines, inline] : label.lines;
  });
  const countInline = lines?.at(-1) === inline;
  const shown = lines === null ? null : countInline ? lines.slice(0, -1) : lines;
  const countSpan = (
    <span className="shrink-0 whitespace-nowrap tabular-nums text-muted-foreground">{count}</span>
  );
  return (
    <span ref={box} data-name-lines="" aria-hidden="true" className="block min-w-0">
      {(shown ?? [title]).map((line, at, all) => (
        <span key={at} className="flex min-w-0 items-baseline gap-1.5">
          <span
            data-piece-name=""
            className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap underline-offset-2"
          >
            {line}
          </span>
          {countInline && at === all.length - 1 ? countSpan : null}
        </span>
      ))}
      {countInline ? null : <span className="block">{countSpan}</span>}
    </span>
  );
}

function Segment({
  cell,
  labelled,
  dot,
  onOpen
}: {
  cell: Cell;
  /** The piece has the room for its name and count under it; else they follow after the bar. */
  labelled: boolean;
  /** The piece is wide enough for its ink dot. */
  dot: boolean;
  onOpen?: (() => void) | undefined;
}) {
  return (
    <li
      data-shape-segment={cell.more ? undefined : ""}
      data-shape-more={cell.more ? "" : undefined}
      // Width follows the notes: every piece starts from nothing and grows by its count, so the
      // strip draws the tree's shape; the narrowest is still a tinted piece a few pixels wide.
      style={{
        flex: `${stripWeight(cell.notes)} 1 0%`,
        minWidth: shapeLabelMetrics.pieceMinPx
      }}
    >
      <button
        type="button"
        title={cell.label}
        aria-label={cell.label}
        // A piece with no label under it is named, and reached by keyboard, in the list after the bar.
        {...(labelled ? {} : { tabIndex: -1, "aria-hidden": true })}
        onClick={onOpen}
        disabled={!onOpen}
        className={columnClass}
      >
        {/* Option B: a piece is its topic's area tint with a thin outline and one dot of the
            topic's ink at its start. */}
        <span
          aria-hidden="true"
          data-shape-piece=""
          className={cn(
            pieceClass,
            cell.hue !== null && dot && "flex items-center pl-[3px]",
            cell.tooBig ? "border-2 border-warning" : null
          )}
          style={tintOf(cell)}
        >
          {cell.hue === null || !dot ? null : (
            <span
              data-contrast-mark="topic-ink"
              className="block size-2 shrink-0 rounded-full"
              style={{ background: `var(${cell.hue}-ink)` }}
            />
          )}
        </span>
        {labelled ? (
          <span className={cn(wordsClass, "flex items-start gap-1.5")}>
            {cell.tooBig ? (
              <SolidTriangle className="mt-[3px] size-3.5 shrink-0 text-warning" />
            ) : null}
            <span className={cn("min-w-0 flex-1", cell.more && "text-secondary-foreground")}>
              <PieceLabel title={cell.title} count={cell.count} />
            </span>
          </span>
        ) : null}
      </button>
    </li>
  );
}

/**
 * A piece with no room for its words under it, listed after the bar: its tint, its name, its
 * count ("▪ Posição serial 8"). Nothing of the tree hides behind a "mais N". The name keeps its
 * head words and its last ones when the tile's column cannot hold it (the navigator's rule, design
 * record §5.3 rule 4); the hover text says it whole.
 */
function RestTile({ cell, onOpen }: { cell: Cell; onOpen?: (() => void) | undefined }) {
  // The name's room is the column's less the swatch's, the count's and the gaps (the count stays
  // right after the name, whole).
  const { box, lines } = useFittedLines(cell.title, (measure, width) => {
    const room = width - safe(measure)(cell.count) - countGapPx;
    return room <= 0
      ? null
      : [fitLines(cell.title, safe(measure), room, 1, true).lines[0] ?? cell.title];
  });
  return (
    <li data-shape-rest-tile="" className="min-w-0">
      <button
        type="button"
        title={cell.label}
        aria-label={cell.label}
        onClick={onOpen}
        disabled={!onOpen}
        className={cn(
          "group flex w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-sm border-0 bg-transparent p-0 text-left text-xs text-foreground",
          "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-default"
        )}
      >
        <span
          aria-hidden="true"
          data-shape-tile=""
          className="size-3 shrink-0 rounded-[3px]"
          style={tintOf(cell)}
        />
        {cell.tooBig ? <SolidTriangle className="size-3.5 shrink-0 text-warning" /> : null}
        <span ref={box} aria-hidden="true" className="flex min-w-0 flex-1 items-baseline gap-1.5">
          <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap underline-offset-2 group-hover:underline">
            {lines?.[0] ?? cell.title}
          </span>
          <span className="shrink-0 tabular-nums text-muted-foreground">{cell.count}</span>
        </span>
      </button>
    </li>
  );
}

/**
 * The notes on the tree's root, which have no place yet ("Sem lugar", the Map's Árvore's word and
 * Explore's): a dashed piece as long as its notes on the bar's scale, set apart by a wider gap, its
 * words whole under it. It opens the "Sem lugar" listing.
 */
function UnsortedSegment({
  t,
  count,
  width,
  piece,
  onOpen
}: {
  t: Translator;
  count: number;
  /** The room its words take, in px. */
  width: number;
  /** The piece's own length, in px: its notes on the roots' scale. */
  piece: number;
  onOpen?: (() => void) | undefined;
}) {
  const name = t("home.shape.unsorted");
  const notes = countText(t, "notes", count);
  // The visible words first (WCAG 2.5.3), then where the piece goes: the list of these notes.
  const label = `${name} · ${notes}${onOpen ? `: ${t("home.shape.unsortedOpen")}` : ""}`;
  const number = new Intl.NumberFormat(t.locale).format(count);
  return (
    <li data-shape-unsorted="" className="ml-2.5" style={{ flex: `0 0 ${width}px` }}>
      <button
        type="button"
        title={label}
        aria-label={label}
        onClick={onOpen}
        disabled={!onOpen}
        className={columnClass}
      >
        <span
          aria-hidden="true"
          data-shape-piece=""
          className={cn(pieceClass, "border border-dashed border-border-strong")}
          style={{ width: piece }}
        />
        <span className={cn(wordsClass, "text-secondary-foreground")} aria-hidden="true">
          <span className="grid">
            <span data-piece-name="" className="whitespace-nowrap underline-offset-2">
              {name}
            </span>
            <span className="tabular-nums text-muted-foreground">{number}</span>
          </span>
        </span>
      </button>
    </li>
  );
}
