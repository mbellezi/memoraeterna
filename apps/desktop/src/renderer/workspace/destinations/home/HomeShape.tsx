import { useCallback, useLayoutEffect, useState } from "react";
import type { Translator } from "@app/i18n";

import { SolidTriangle } from "../../../components/ui/solid-glyphs";
import { cn } from "../../../lib/cn";
import {
  foldShape,
  segmentFloor,
  shapeSegments,
  tooBigTopics,
  type FoldedShape,
  type ShapeSegment
} from "./home-model";
import { countText, pluralKey } from "./home-text";
import { nameLines, useFittedLines, type Measure } from "../fitted-lines";
import type { HomeShape } from "../../../../shared/ipc-home";

const nbsp = "\u00a0";

/**
 * The plan's Shape lens on Home, as one strip (design record §7.1): the tree's size in a line, one
 * segment per root topic with its width following its notes, a solid triangle and a warning outline
 * on a root that is too big, the count of topics too big anywhere in the tree, and the way to the
 * Map. A segment's full name and count are also its hover text and its screen-reader name.
 */
export function ShapeStrip({
  t,
  shape,
  onOpenMap,
  onOpenRoot
}: {
  t: Translator;
  shape: HomeShape;
  onOpenMap?: (() => void) | undefined;
  onOpenRoot?: ((id: string) => void) | undefined;
}) {
  const [room, setStrip] = useStripWidth();
  const folded = foldShape(shapeSegments(shape), room, {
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
  const summary = [
    t("home.shape.summary", {
      values: {
        notes: countText(t, "notes", shape.notes),
        topics: countText(t, "topics", shape.topics)
      }
    }),
    shape.depth > 0 ? countText(t, "levels", shape.depth) : null,
    // No week count over tiles that show no growth: the Home read carries none per root (T213).
    null
  ].filter((part): part is string => part !== null);
  return (
    <section aria-label={t("home.shape.label")} className="grid min-w-0 gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="m-0 min-w-0 text-sm text-muted-foreground [text-wrap:pretty]">
          <span className="font-medium text-foreground">{t("home.shape.title")}</span>
          {summary.map((part) => (
            <span key={part} className="whitespace-nowrap">
              {`${nbsp}·${nbsp}${part}`}
            </span>
          ))}
        </p>
        <p className="m-0 flex min-w-0 flex-wrap items-center gap-x-1.5 text-sm text-secondary-foreground">
          {tooBig > 0 ? (
            <>
              <SolidTriangle className="size-3.5 text-warning" />
              <span className="font-medium text-foreground">
                {t(pluralKey(t.locale, tooBig, "home.shape.tooBigOne", "home.shape.tooBigOther"), {
                  values: { count: new Intl.NumberFormat(t.locale).format(tooBig) }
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
      {/* One row once folded, each cell as wide as its share; the wrap only catches a misestimate. */}
      <ul ref={setStrip} className="m-0 flex min-w-0 list-none flex-wrap gap-0.5 p-0">
        {folded.segments.map((segment) => (
          <Segment
            key={segment.id}
            t={t}
            segment={segment}
            countsBelow={countsBelow}
            onNeedsBelow={onNeedsBelow}
            onOpen={onOpenRoot}
          />
        ))}
        {folded.more ? <MoreSegment t={t} more={folded.more} onOpen={onOpenMap} /> : null}
      </ul>
    </section>
  );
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

const cellClass = cn(
  "flex h-full min-h-11 w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-md border-[1.5px] px-3 py-2 text-left text-sm text-foreground",
  "hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-default"
);

/**
 * A root's chip: in light, a raised sheet on the desk (the soft fill on the light desk read as faint
 * grey boxes, gate U2); in dark, the soft fill that already stands clear of the desk.
 */
const rootChipClass =
  "bg-surface [box-shadow:var(--shadow-sheet)] dark:bg-soft dark:[box-shadow:none]";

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
              <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">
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
  onOpen
}: {
  t: Translator;
  segment: ShapeSegment;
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
        flex: `${Math.max(1, segment.notes)} 1 0%`,
        minWidth: segmentFloor(title, segment.tooBig)
      }}
    >
      <button
        type="button"
        title={label}
        aria-label={label}
        onClick={onOpen ? () => onOpen(segment.id) : undefined}
        disabled={!onOpen}
        className={cn(
          cellClass,
          rootChipClass,
          // A hairline frame keeps the cell visible on the light page; too big is the warning one.
          segment.tooBig ? "border-warning" : "border-border"
        )}
      >
        {segment.tooBig ? <SolidTriangle className="size-3.5 shrink-0 text-warning" /> : null}
        {/* The person's title on at most two lines, cut only between words; the count whole
            after its last line or under it. The button's label says both to a screen reader. */}
        <SegmentLabel
          title={title}
          count={String(segment.notes)}
          countsBelow={countsBelow}
          onNeedsBelow={report}
        />
      </button>
    </li>
  );
}

/** The smallest roots, folded into one dashed cell that opens the Map ("mais 3 tópicos · 31 notas"). */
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
  return (
    <li
      data-shape-more=""
      // No topic, so no share of the notes: as wide as its own words on two lines (the fold's
      // width), and the named roots share the rest (gate U2, fifth reading).
      // To scale like the named roots (its notes), never narrower than its two lines of words.
      style={{ flex: `${Math.max(1, more.notes)} 1 0%`, minWidth: more.width }}
    >
      <button
        type="button"
        title={label}
        aria-label={label}
        onClick={onOpen}
        disabled={!onOpen}
        className={cn(
          cellClass,
          // A solid chip: the dashed outline means notes filed on a topic itself, on the Map.
          "border-border-strong bg-soft text-secondary-foreground"
        )}
      >
        {/* Two lines, the two counts: no "·" left dangling at the end of the first (T213 polish). */}
        <span className="grid min-w-0">
          <span className="whitespace-nowrap">{moreParts(t, more.count, more.notes)[0]}</span>
          <span className="whitespace-nowrap">{moreParts(t, more.count, more.notes)[1]}</span>
        </span>
      </button>
    </li>
  );
}
