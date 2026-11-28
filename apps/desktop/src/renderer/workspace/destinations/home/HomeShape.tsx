import { useCallback, useLayoutEffect, useState, type CSSProperties } from "react";
import type { Translator } from "@app/i18n";

import { graphTopicTokenName } from "../../../components/graph/graph-tokens";
import { topicHueIndices } from "../../../components/graph/topic-hue";
import { useTopicHues } from "../../../components/graph/topic-hue-store";
import { SolidTriangle } from "../../../components/ui/solid-glyphs";
import { cn } from "../../../lib/cn";
import {
  biggestRoot,
  foldShape,
  segmentFloor,
  shapeSegments,
  shapeLabelMetrics,
  shapeTotals,
  stripWeight,
  tooBigTopics,
  type FoldedShape,
  type ShapeSegment
} from "./home-model";
import { countText, pluralKey } from "./home-text";
import { nameLines, useFittedLines, type Measure } from "../fitted-lines";
import type { HomeShape } from "../../../../shared/ipc-home";

const nbsp = " ";

/** The gap before the "Sem lugar" piece, in px: its `ml-2.5` and the strip's own 2 px gap. */
const unsortedGapPx = 12;

/** The words' right inset in the "Sem lugar" piece's room, in px (`pr-3`; `unsortedRoom` adds it). */
const unsortedInsetPx = 12;

/**
 * The plan's Shape lens on Home, as one small chart (design record §7.1; T233 round 3): a line with
 * the tree's size, a sentence with the one thing worth knowing (its biggest root), and a bar of the
 * notes, one piece per root with its width following its notes, the root's name and count printed
 * under its piece. The smallest roots fold into one "mais N tópicos" piece; the notes on the tree's
 * root, which have no place ("Sem lugar", as the Map's Árvore draws them), close the bar with a
 * dashed piece of their own that opens where they are listed, so the pieces add up to the total the
 * line prints. A root that is too big carries a solid triangle and a warning edge. A piece's full
 * name and count are also its hover text and its screen-reader name.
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
  const folded = foldShape(shapeSegments(shape), rootsRoom, {
    title: (segment) => segmentTitle(t, segment),
    more: (count, notes) => moreLabel(t, count, notes)
  });
  // The chips whose count has no room after their name: one of them puts every count under its name.
  const [needBelow, setNeedBelow] = useState<ReadonlySet<string>>(() => new Set());
  const onNeedsBelow = useCallback((id: string, needs: boolean) => {
    setNeedBelow((current) => {
      if (current.has(id) === needs) return current;
      const next = new Set(current);
      if (needs) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);
  const countsBelow = stripCountsBelow(
    folded.segments.map((segment) => segment.id),
    needBelow
  );
  const tooBig = tooBigTopics(shape);
  // Each named piece in its topic's own hue from the one hue map (finding 1), the one the Map,
  // Explore and the side panel give it; the folded "mais N tópicos" piece and "Sem lugar" stay
  // neutral.
  const hueOf = topicHueIndices(
    shape.roots.map((root) => ({ id: root.id, parentId: null, title: root.title }))
  );
  const rootHue = (id: string) => {
    const index = hueOf.get(id);
    return index === undefined ? null : graphTopicTokenName(index);
  };
  const n = (value: number) => new Intl.NumberFormat(t.locale).format(value);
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
          // Never narrower than its own words ("Sem lugar 3"), so the label and the number sit under
          // the piece and not beside a sliver (T233 round 3c).
          Math.max(
            unsortedWidth - unsortedInsetPx,
            Math.round((totals.unsorted * rootsRoom) / rootNotes)
          )
        );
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
      {/* One row once folded, each piece as wide as its share; the wrap only catches a misestimate. */}
      <ul ref={setStrip} className="m-0 flex min-w-0 list-none flex-wrap items-start gap-0.5 p-0">
        {folded.segments.map((segment) => (
          <Segment
            key={segment.id}
            t={t}
            segment={segment}
            hue={rootHue(segment.id)}
            countsBelow={countsBelow}
            onNeedsBelow={onNeedsBelow}
            onOpen={onOpenRoot}
          />
        ))}
        {folded.more ? <MoreSegment t={t} more={folded.more} onOpen={onOpenMap} /> : null}
        {totals.unsorted > 0 ? (
          <UnsortedSegment
            t={t}
            count={totals.unsorted}
            width={unsortedWidth}
            piece={unsortedPiece}
            countsBelow={countsBelow}
            onOpen={onOpenUnsorted}
          />
        ) : null}
      </ul>
    </section>
  );
}

/**
 * The room the "Sem lugar" piece's words take on one line ("Sem lugar 3"), with the words' right
 * inset: the app's own short words, so no two-line floor, and the roots keep the rest.
 */
function unsortedRoom(t: Translator, count: number): number {
  const { charPx, countGapPx: gap } = shapeLabelMetrics;
  const digits = new Intl.NumberFormat(t.locale).format(count).length;
  return Math.ceil((t("home.shape.unsorted").length + digits) * charPx + gap + 12);
}

const segmentTitle = (t: Translator, segment: ShapeSegment) =>
  segment.title === null || segment.title === "" ? t("topics.unnamed") : segment.title;

/**
 * "mais 3 tópicos · 31 notas": its one break falls after the "·" ("mais 3 tópicos ·" / "31
 * notas"), never inside either part, so the cell's two lines are the two counts.
 */
const moreLabel = (t: Translator, count: number, notes: number) => {
  const bound = (text: string) => text.replace(/ /gu, nbsp);
  const topics = t("home.shape.more", {
    values: { count: new Intl.NumberFormat(t.locale).format(count) }
  });
  return `${bound(topics)}${nbsp}· ${bound(countText(t, "notes", notes))}`;
};

/** The tile's two lines: "mais 3 tópicos" and "31 notas". */
const moreParts = (t: Translator, count: number, notes: number): [string, string] => [
  t("home.shape.more", { values: { count: new Intl.NumberFormat(t.locale).format(count) } }),
  countText(t, "notes", notes)
];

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
  "group flex w-full min-w-0 cursor-pointer flex-col gap-2 rounded-sm border-0 bg-transparent p-0 pb-0.5 text-left text-sm text-foreground",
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

/** A root's name in its cell: the topics' two lines of whole words (`nameLines`). */
export const segmentLines = nameLines;

/** The gap between a name's last line and the count after it, in px (the cell's gap-1.5). */
const countGapPx = 6;

/**
 * A root's name and its count in the cell's whole width (gate U2, fifth reading: a count in a
 * column of its own squeezed the names to "Desenho… / retenção"). The name takes its two lines of
 * whole words (`nameLines`); the count follows its last line when it fits there, else it takes a
 * line of its own under the name. The count is never cut.
 */
export function segmentLabel(
  title: string,
  count: string,
  measure: Measure,
  width: number
): { lines: string[]; countBelow: boolean } | null {
  const lines = nameLines(title, measure, width);
  if (lines === null) return null;
  // A narrower wrap would only lengthen the last line, so the full width's lines are the best.
  return { lines, countBelow: measure(lines.at(-1) ?? "") + countGapPx + measure(count) > width };
}

/** The marker `useFittedLines` carries after the name's lines: the count goes under the name. */
const below = "\u0000below";

/**
 * Where a strip's counts go, one rule for all its chips (gate U2, fifth reading: some chips carried
 * the count after the name and others on a line of its own): under the name in every chip as soon
 * as one chip has no room for it after its name's last line, else after the name in every chip.
 */
export function stripCountsBelow(
  shown: readonly string[],
  needBelow: ReadonlySet<string>
): boolean {
  return shown.some((id) => needBelow.has(id));
}

function SegmentLabel({
  title,
  count,
  countsBelow,
  onNeedsBelow
}: {
  title: string;
  count: string;
  /** The strip's rule: every chip puts its count under its name. */
  countsBelow: boolean;
  /** Tells the strip whether this chip's count fits after its name's last line. */
  onNeedsBelow: (needs: boolean) => void;
}) {
  const { box, lines } = useFittedLines(title, (measure, width) => {
    const label = segmentLabel(title, count, measure, width);
    return label === null ? null : label.countBelow ? [...label.lines, below] : label.lines;
  });
  const needsBelow = lines?.at(-1) === below;
  useLayoutEffect(() => {
    if (lines !== null) onNeedsBelow(needsBelow);
  }, [lines, needsBelow, onNeedsBelow]);
  const countBelow = needsBelow || countsBelow;
  const nameLinesShown = lines === null ? null : needsBelow ? lines.slice(0, -1) : lines;
  const countSpan = <span className="shrink-0 tabular-nums text-muted-foreground">{count}</span>;
  return (
    <span ref={box} data-name-lines="" className="block min-w-0 flex-1">
      {nameLinesShown === null ? (
        // Before the box is laid out: the plain clamp, the count after it.
        <span className="line-clamp-2 break-normal">
          {title} {countSpan}
        </span>
      ) : (
        <span aria-hidden="true">
          {nameLinesShown.map((line, at) => (
            <span key={at} className="flex min-w-0 items-baseline gap-1.5">
              <span
                data-piece-name=""
                className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap underline-offset-2"
              >
                {line}
              </span>
              {!countBelow && at === nameLinesShown.length - 1 ? countSpan : null}
            </span>
          ))}
          {countBelow ? <span className="block">{countSpan}</span> : null}
        </span>
      )}
    </span>
  );
}

function Segment({
  t,
  segment,
  countsBelow,
  onNeedsBelow,
  onOpen,
  hue
}: {
  t: Translator;
  segment: ShapeSegment;
  /** The root's own topic hue token (`topicHueIndices`, ruling 1), null for none. */
  hue: string | null;
  countsBelow: boolean;
  onNeedsBelow: (id: string, needs: boolean) => void;
  onOpen?: ((id: string) => void) | undefined;
}) {
  const report = useCallback(
    (needs: boolean) => onNeedsBelow(segment.id, needs),
    [onNeedsBelow, segment.id]
  );
  const title = segmentTitle(t, segment);
  const notes = countText(t, "notes", segment.notes);
  const label = [title, notes, segment.tooBig ? t("home.shape.rootTooBig") : null]
    .filter((part) => part !== null)
    .join(" · ");
  return (
    <li
      data-shape-segment=""
      // Width follows the notes: every segment starts from nothing and grows by its count, so the
      // strip draws the tree's shape. The fold keeps only roots whose share is at least this floor,
      // so the floor guards a misestimate and never decides a width.
      style={{
        flex: `${stripWeight(segment.notes)} 1 0%`,
        minWidth: segmentFloor(title, segment.tooBig)
      }}
    >
      <button
        type="button"
        title={label}
        aria-label={label}
        onClick={onOpen ? () => onOpen(segment.id) : undefined}
        disabled={!onOpen}
        className={columnClass}
      >
        {/* Option B: a root's piece is its topic's area tint with a thin outline (a tint alone is
            about 1.2 to 1.45:1 on the page) and one dot of the topic's ink at its start. */}
        <span
          aria-hidden="true"
          data-shape-piece=""
          className={cn(
            pieceClass,
            hue !== null && "flex items-center pl-[3px]",
            segment.tooBig ? "border-2 border-warning" : null
          )}
          style={
            hue === null
              ? rootFill
              : { background: `var(${hue})`, boxShadow: "inset 0 0 0 1px var(--border-strong)" }
          }
        >
          {hue === null ? null : (
            <span
              data-contrast-mark="topic-ink"
              className="block size-2 shrink-0 rounded-full"
              style={{ background: `var(${hue}-ink)` }}
            />
          )}
        </span>
        {/* The person's title on at most two lines, cut only between words; the count whole
            after its last line or under it. The button's label says both to a screen reader. */}
        <span className={cn(wordsClass, "flex items-start gap-1.5")}>
          {segment.tooBig ? (
            <SolidTriangle className="mt-[3px] size-3.5 shrink-0 text-warning" />
          ) : null}
          <SegmentLabel
            title={title}
            count={String(segment.notes)}
            countsBelow={countsBelow}
            onNeedsBelow={report}
          />
        </span>
      </button>
    </li>
  );
}

/** The smallest roots, folded into one quieter piece that opens the Map ("mais 3 tópicos · 31 notas"). */
function MoreSegment({
  t,
  more,
  onOpen
}: {
  t: Translator;
  more: NonNullable<FoldedShape["more"]>;
  onOpen?: (() => void) | undefined;
}) {
  const text = moreLabel(t, more.count, more.notes);
  const names = more.titles.map((title) =>
    title === null || title === "" ? t("topics.unnamed") : title
  );
  const label = `${text}: ${names.join(", ")}`;
  const [topics, notes] = moreParts(t, more.count, more.notes);
  return (
    <li
      data-shape-more=""
      // The width the fold gave it (`foldShape`): its notes' share where the named roots still hold
      // their names, never narrower than its two lines of words; the named roots share the rest by
      // their notes, so no root's floor decides its width (T233 V2).
      style={{ flex: `0 0 ${more.width}px` }}
    >
      <button
        type="button"
        title={label}
        aria-label={label}
        onClick={onOpen}
        disabled={!onOpen}
        className={columnClass}
      >
        <span aria-hidden="true" data-shape-piece="" className={pieceClass} style={moreFill} />
        {/* Two lines, the two counts: no "·" left dangling at the end of the first (T213 polish). */}
        <span className={cn(wordsClass, "grid text-secondary-foreground")}>
          <span data-piece-name="" className="whitespace-nowrap underline-offset-2">
            {topics}
          </span>
          <span className="whitespace-nowrap tabular-nums text-muted-foreground">{notes}</span>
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
  countsBelow,
  onOpen
}: {
  t: Translator;
  count: number;
  /** The room its words take, in px. */
  width: number;
  /** The piece's own length, in px: its notes on the roots' scale. */
  piece: number;
  countsBelow: boolean;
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
          <span className={countsBelow ? "grid" : "flex items-baseline gap-1.5"}>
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
