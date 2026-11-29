import { useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import {
  ChevronRight,
  CornerDownRight,
  Hourglass,
  LoaderCircle,
  MoreHorizontal,
  Pin,
  RotateCw,
  TriangleAlert,
  UserRound
} from "lucide-react";
import type { TopicHealth, TopicItemLeaf } from "@app/domain";
import type { Translator } from "@app/i18n";
import { cn } from "../../lib/cn";
import { isSingular } from "../../lib/plural";
import { FittedLabel, WrappedLabel } from "../../workspace/destinations/explore/FittedLabel";
import { TopicSwatch } from "../graph/topic-swatch";
import { ObjectKindGlyph, objectKindTextClass } from "../ui/glyphs";
import { InlineTitleEditor } from "./ops/InlineTitleEditor";
import { actionRowOf, actionsLabelKey, itemIdentity, type NavRowOps } from "./ops/nav-ops";
import { isExpandableRow, nodeNotes, type NavRow, type PlaceEntry } from "./topic-navigation";

/** Indent per outline level (`--ind`, design record 5.3), and the first level's inset. */
const levelIndent = 12;
const compactIndent = 8;
const baseInset = 4;
/** The lines a topic's name takes, whole, before its head and its end are kept instead. */
export const topicNameLines = 3;

export interface NavRowProps {
  t: Translator;
  row: NavRow;
  /** Formats a count in the interface language. */
  format: (value: number) => string;
  /** The one row of the tree that is in the tab order. */
  tabStop: boolean;
  /** The object that is open: a topic, or the note or source the tree follows. */
  selected: boolean;
  /** An ancestor of the open object: its name is set semibold (design record 5.3). */
  onPath?: boolean;
  /**
   * The open topic: the open topic row, or the topic whose window holds the open note or source. It
   * keeps its count in sight at the compact width (design record 5.3, step 2).
   */
  openTopic?: boolean;
  /**
   * The row shows its whole name on up to two lines (the open row, its ancestors and the places; a topic takes three), and
   * tells the list how many it drew so the list can place the rows below it.
   */
  wrap?: boolean;
  onLines?: ((key: string, lines: number) => void) | undefined;
  /** The names of the rows beside it under the same parent: a cut name never reads like theirs. */
  siblings?: readonly string[] | undefined;
  /**
   * Compact windows (960-1179 px): a count shows on hover and focus, and on the open row, so the
   * name has the width.
   */
  quietCounts?: boolean;
  /** Absolute placement inside a windowed list. */
  style?: CSSProperties | undefined;
  /** Renaming in place and the actions of a topic (T26); absent, the row is read-only. */
  ops?: NavRowOps | undefined;
  onToggle: (row: NavRow) => void;
  onActivate: (row: NavRow) => void;
  onFocusRow: (key: string) => void;
  onKeyDown: (event: KeyboardEvent<HTMLDivElement>, row: NavRow) => void;
  /** A topic row's own hue index (`topicHueIndices`, ruling 1); none draws the kind's colour. */
  hue?: number | undefined;
}

/** A glyph beside a title that stands for a state; the words are read, not the picture. */
function Mark({
  label,
  className,
  children
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    // As tall as a line of the name, so it sits on the first line of a name that wraps.
    <span title={label} className={cn("inline-flex h-5 shrink-0 items-center", className)}>
      {children}
      <span className="sr-only">{label}</span>
    </span>
  );
}

function HealthMark({ t, health }: { t: Translator; health: TopicHealth | null }) {
  if (health === null || health === "good") return null;
  const violation = health === "violation";
  return (
    <Mark
      label={t(violation ? "topics.navigator.marks.violation" : "topics.navigator.marks.attention")}
      className={violation ? "text-danger" : "text-warning"}
    >
      <TriangleAlert aria-hidden="true" className="size-3" />
    </Mark>
  );
}

function PinMark({ t }: { t: Translator }) {
  return (
    <Mark label={t("topics.navigator.marks.pinned")} className="text-muted-foreground">
      <Pin aria-hidden="true" className="size-3" />
    </Mark>
  );
}

function Count({
  value,
  spoken,
  format,
  onDemand = false,
  menuRoom = false
}: {
  value: number | null;
  spoken: string;
  format: (value: number) => string;
  /** Drawn over the row's end on hover and focus only, taking no width from the name. */
  onDemand?: boolean;
  /** The row has its actions button at the end: the count stops short of it, never over it. */
  menuRoom?: boolean;
}) {
  if (value === null) return null;
  return (
    <>
      <span
        aria-hidden="true"
        className={cn(
          "min-w-5 text-right text-xs tabular-nums text-muted-foreground",
          onDemand
            ? cn(
                // Inside the 2 px focus ring, on the first line, so the ring stays whole.
                "pointer-events-none absolute top-[3px] flex h-[22px] items-center rounded-sm bg-(--row-fill) pl-1 opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100",
                menuRoom ? "right-8" : "right-2"
              )
            : cn(
                "shrink-0 leading-5",
                // The actions button takes the count's place while the row is hovered or focused.
                menuRoom && "group-hover/row:opacity-0 group-focus-within/row:opacity-0"
              )
        )}
      >
        {format(value)}
      </span>
      <span className="sr-only">{spoken}</span>
    </>
  );
}

/** The chevron column: a control for the pointer only, the keyboard opens with the arrows. */
function Chevron({ row, onToggle }: { row: NavRow; onToggle: (row: NavRow) => void }) {
  const expandable = isExpandableRow(row);
  return (
    <span
      aria-hidden="true"
      className={cn(
        // 16 wide (design record 5.3) and as tall as a line of the name.
        "flex h-5 w-4 shrink-0 items-center justify-center rounded text-muted-foreground",
        expandable && "hover:bg-surface-hover"
      )}
      onClick={
        expandable
          ? (event) => {
              event.stopPropagation();
              onToggle(row);
            }
          : undefined
      }
    >
      {expandable ? (
        <ChevronRight className={cn("size-3 transition-transform", row.expanded && "rotate-90")} />
      ) : null}
    </span>
  );
}

function leafLabel(t: Translator, leaf: TopicItemLeaf) {
  return leaf.title === "" ? t("topics.navigator.untitled") : leaf.title;
}

function placeCountLabel(t: Translator, place: PlaceEntry) {
  return place.count === null
    ? ""
    : t("topics.navigator.itemCount", { values: { count: place.count } });
}

/**
 * One row of the outline. Topics, leaves, the Unsorted group, places and the "more" and status rows
 * share the frame (indent, chevron column, focus ring, 28 px height) and differ in their content.
 */
export function TopicNavRow({
  t,
  row,
  format,
  tabStop,
  selected,
  onPath = false,
  openTopic = false,
  wrap = false,
  onLines,
  siblings,
  quietCounts = false,
  style,
  ops,
  onToggle,
  onActivate,
  onFocusRow,
  onKeyDown,
  hue
}: NavRowProps) {
  const expandable = isExpandableRow(row);
  const title = rowTitle(t, row);
  const actionRow = ops ? actionRowOf(row) : null;
  // A topic always shows its name on up to three lines (design record 5.3, step 3, amended 2026-11-22); a leaf takes a
  // second line when one cannot tell it apart from its siblings, so its row is laid out for two.
  const wraps = wrap || row.type === "topic";
  const tall = wraps || row.type === "leaf";
  // The rows that keep their count in sight at the compact width: the open topic and an open place.
  // An open note or source leaf never does: a source's count is its notes placed on this topic, and
  // beside the source's own page it would read as the source's size (gate U2, sixth reading).
  const keepsCount = openTopic || (selected && row.type === "place");
  return (
    <div
      role="treeitem"
      data-nav-key={row.key}
      tabIndex={tabStop ? 0 : -1}
      aria-level={row.level}
      aria-posinset={row.posInSet}
      aria-setsize={row.setSize}
      aria-expanded={expandable ? row.expanded : undefined}
      aria-selected={
        row.type === "topic" || row.type === "place" || row.type === "leaf" ? selected : undefined
      }
      aria-current={selected ? "true" : undefined}
      aria-busy={row.type === "status" && row.state === "loading" ? true : undefined}
      title={title?.tooltip}
      style={{
        ...style,
        // The compact tier (its counts are quiet) indents by 8 (design record 4.9).
        paddingLeft: baseInset + (row.level - 1) * (quietCounts ? compactIndent : levelIndent)
      }}
      className={cn(
        "group/row relative flex gap-1 rounded-md pr-1.5 text-sm",
        // A row that a click opens says so under the pointer; without it the name's text shows the
        // I-beam, as if it were only to be selected (owner's trial, 2026-11-29). A status line opens
        // nothing.
        row.type === "status" ? "cursor-default" : "cursor-pointer",
        // The row's own fill in each state, which what is drawn over its end (a count on demand, the
        // actions button) takes as its ground, so it never shows as a grey plate.
        "[--row-fill:var(--surface-canvas)]",
        // A name on two lines keeps the chevron, the glyph and the count on its first line.
        tall ? "min-h-7 items-start py-1" : "h-7 items-center",
        // One declaration for the ring: two utilities for `outline-style` would be decided by the
        // stylesheet's order, and the ring would not show.
        "focus-visible:[outline-offset:-2px] focus-visible:[outline:2px_solid_var(--accent)]",
        // The open row: the soft accent fill and the 2 px accent bar (design record 5.3); its
        // ancestors are semibold.
        selected
          ? cn(
              "bg-accent-soft font-semibold text-foreground [--row-fill:var(--surface-selected)]",
              "before:absolute before:inset-y-1 before:left-0 before:w-0.5 before:rounded-full before:bg-accent before:content-['']"
            )
          : cn(
              "text-foreground hover:bg-soft hover:[--row-fill:var(--surface-soft)]",
              onPath && "font-semibold"
            )
      )}
      onClick={() => onActivate(row)}
      onFocus={() => onFocusRow(row.key)}
      onKeyDown={(event) => onKeyDown(event, row)}
      onContextMenu={
        ops && actionRow
          ? (event) => {
              event.preventDefault();
              ops.onOpenMenu(actionRow, { x: event.clientX, y: event.clientY });
            }
          : undefined
      }
    >
      <Chevron row={row} onToggle={onToggle} />
      <RowContent
        t={t}
        row={row}
        format={format}
        ops={ops}
        wrap={wraps}
        tall={tall}
        onLines={onLines}
        siblings={siblings}
        quietCount={quietCounts && !keepsCount}
        openLeaf={selected && row.type === "leaf"}
        menuRoom={Boolean(ops && actionRow)}
        hue={hue}
      />
      {ops && actionRow ? (
        <button
          type="button"
          tabIndex={-1}
          aria-label={t(actionsLabelKey(actionRow))}
          title={t(actionsLabelKey(actionRow))}
          aria-haspopup="menu"
          className={cn(
            // Drawn over the row's end on hover and focus: hidden, it takes no width from the name.
            "absolute top-1 right-1 flex size-5 items-center justify-center rounded text-muted-foreground opacity-0",
            "bg-(--row-fill)",
            "hover:bg-surface-hover hover:text-foreground focus-visible:opacity-100",
            "group-focus-within/row:opacity-100 group-hover/row:opacity-100"
          )}
          onClick={(event) => {
            event.stopPropagation();
            const box = event.currentTarget.getBoundingClientRect();
            ops.onOpenMenu(actionRow, { x: box.left, y: box.bottom + 2 });
          }}
        >
          <MoreHorizontal aria-hidden="true" className="size-3.5" />
        </button>
      ) : null}
    </div>
  );
}

/** The name and tooltip a row has apart from its parts (titles can be cut by the width). */
function rowTitle(t: Translator, row: NavRow): { tooltip: string } | null {
  switch (row.type) {
    case "topic":
      return { tooltip: row.node.title ?? t("topics.navigator.unnamed") };
    case "leaf":
      return {
        tooltip:
          row.leaf.kind === "note" && row.leaf.sourceTitle
            ? `${leafLabel(t, row.leaf)} · ${row.leaf.sourceTitle}`
            : leafLabel(t, row.leaf)
      };
    case "place":
      return { tooltip: row.place.title ?? t("topics.navigator.unnamed") };
    case "unnamed":
      return {
        tooltip: t("topics.navigator.unnamedFoldHint", {
          values: { count: row.topicIds.length, notes: row.items }
        })
      };
    default:
      return null;
  }
}

/**
 * A row's name: whole on up to two lines (the open row, its ancestors, the places; a topic: three), or
 * cut at word boundaries by its width, never reading like a sibling's. The two never share a node,
 * so a row that starts to wrap is fitted again in the weight it is drawn in.
 */
function NameLabel({
  text,
  unnamed,
  wrap,
  keepEnd = false,
  keepPart = false,
  onLines,
  countRoom,
  onDropCount,
  siblings,
  maxLines = 1,
  wrapLines
}: {
  text: string;
  unnamed: boolean;
  wrap: boolean;
  /** A wrapped name that does not fit keeps its end on its last line (a topic's). */
  keepEnd?: boolean;
  /** A wrapped source place ("<work> › <part>") cuts its work and keeps the part's name whole. */
  keepPart?: boolean;
  onLines: ((lines: number) => void) | undefined;
  countRoom: number;
  onDropCount: (dropped: boolean) => void;
  siblings?: readonly string[] | undefined;
  /** Lines a fitted name may take to be told apart from its siblings (a leaf's: two). */
  maxLines?: number;
  /** Lines a wrapped name may take before its end is kept instead (a topic's: three). */
  wrapLines?: number;
}) {
  const className = unnamed ? "italic text-muted-foreground" : undefined;
  return wrap ? (
    <WrappedLabel
      text={text}
      onLines={onLines}
      countRoom={countRoom}
      onDropCount={onDropCount}
      keepEnd={keepEnd}
      keepPart={keepPart}
      contentEnd
      {...(wrapLines === undefined ? {} : { maxLines: wrapLines })}
      {...(className ? { className } : {})}
    />
  ) : (
    <FittedLabel
      text={text}
      countRoom={countRoom}
      onDropCount={onDropCount}
      siblings={siblings}
      maxLines={maxLines}
      onLines={maxLines > 1 ? onLines : undefined}
      {...(className ? { className } : {})}
    />
  );
}

/**
 * The room a count takes beside a name: its digits and the gap before it; none for a count drawn on
 * demand. A topic row keeps its count beside its name while the whole name fits beside it on two
 * lines (design record 5.3, step 3 over step 2): otherwise the count sits at the end of the name's
 * last line when that line leaves room for it, and goes to hover and focus only when not.
 */
export function countRoomFor(
  value: number | null,
  format: (value: number) => string,
  { quiet }: { quiet: boolean }
): number {
  return quiet || value === null ? 0 : 4 + Math.max(20, format(value).length * 7);
}

function RowContent({
  t,
  row,
  format,
  ops,
  wrap,
  tall,
  onLines,
  siblings,
  quietCount,
  openLeaf = false,
  menuRoom,
  hue
}: {
  hue?: number | undefined;
  t: Translator;
  row: NavRow;
  format: (value: number) => string;
  ops?: NavRowOps | undefined;
  wrap: boolean;
  /** The row is laid out for a name on two lines: the glyph sits on the first. */
  tall: boolean;
  onLines: ((key: string, lines: number) => void) | undefined;
  siblings: readonly string[] | undefined;
  /** Counts on hover and focus only (the compact width), except the open topic's or place's. */
  quietCount: boolean;
  /** The open note or source leaf: its count is on hover and focus only, at every width. */
  openLeaf?: boolean;
  menuRoom: boolean;
}) {
  const [countDropped, setCountDropped] = useState(false);
  const roomFor = (value: number | null) => countRoomFor(value, format, { quiet: quietCount });
  const onDemand = quietCount || countDropped;
  const key = row.key;
  const reportLines = onLines ? (lines: number) => onLines(key, lines) : undefined;
  // A 14 px glyph sits on the first 20 px line of a name that wraps.
  const glyphClass = (kind: keyof typeof objectKindTextClass) =>
    cn("shrink-0", objectKindTextClass[kind], tall && "mt-[3px]");
  switch (row.type) {
    case "topic": {
      const { node } = row;
      return (
        <>
          {hue === undefined ? (
            <ObjectKindGlyph kind="topic" className={glyphClass("topic")} />
          ) : (
            // The topic's own hue on its mark (ruling 1), never on its name: option B's tinted
            // swatch with its ink dot, in the glyph's place.
            <TopicSwatch hue={hue} className={cn(tall && "mt-[3px]")} />
          )}
          <span className="sr-only">{t("topics.navigator.kinds.topic")}: </span>
          {ops?.renamingKey === row.key ? (
            <InlineTitleEditor
              initial={node.title ?? ""}
              label={t("topics.ops.rename.label")}
              invalid={ops.invalid}
              busy={ops.busy}
              onCommit={(title) => ops.onCommitRename(row, title)}
              onCancel={ops.onCancelRename}
            />
          ) : (
            // One rule for every topic row (seventh reading): its count is beside the name on the
            // first line, so the count column is never ragged, and the name wraps before it (whole
            // on up to three lines, else its head and its end). The count leaves the flow only where
            // every count is on demand (the compact width), never to the end of a last line.
            <NameLabel
              text={node.title ?? t("topics.navigator.unnamed")}
              unnamed={node.title === null}
              wrap={wrap}
              keepEnd
              wrapLines={topicNameLines}
              onLines={reportLines}
              countRoom={0}
              onDropCount={setCountDropped}
            />
          )}
          {node.management === "human" ? (
            <Mark
              label={t("topics.navigator.marks.createdByYou")}
              className="text-muted-foreground"
            >
              <UserRound aria-hidden="true" className="size-3" />
            </Mark>
          ) : null}
          {node.management === "pinned" || ops?.pinnedItems.has(itemIdentity("topic", node.id)) ? (
            <PinMark t={t} />
          ) : null}
          <HealthMark t={t} health={node.health} />
          <Count
            value={nodeNotes(node)}
            spoken={t("topics.navigator.noteCount", { values: { count: nodeNotes(node) } })}
            format={format}
            onDemand={onDemand}
            menuRoom={menuRoom}
          />
        </>
      );
    }
    case "leaf": {
      const { leaf } = row;
      return (
        <>
          <ObjectKindGlyph kind={leaf.kind} className={glyphClass(leaf.kind)} />
          <span className="sr-only">{t(`topics.navigator.kinds.${leaf.kind}`)}: </span>
          <NameLabel
            text={leafLabel(t, leaf)}
            unnamed={false}
            wrap={wrap}
            onLines={reportLines}
            countRoom={
              openLeaf
                ? 0
                : roomFor(leaf.kind === "source" && leaf.noteCount > 0 ? leaf.noteCount : null)
            }
            onDropCount={setCountDropped}
            siblings={siblings}
            maxLines={2}
          />
          {leaf.role === "secondary" ? (
            <Mark label={t("topics.navigator.marks.alsoHere")} className="text-muted-foreground">
              <CornerDownRight aria-hidden="true" className="size-3" />
            </Mark>
          ) : null}
          {row.waiting ? (
            <Mark label={t("topics.navigator.marks.waiting")} className="text-muted-foreground">
              <Hourglass aria-hidden="true" className="size-3" />
            </Mark>
          ) : null}
          {ops?.pinnedItems.has(itemIdentity(leaf.kind, leaf.id)) ? <PinMark t={t} /> : null}
          {leaf.kind === "source" && leaf.noteCount > 0 ? (
            <Count
              value={leaf.noteCount}
              spoken={t("topics.navigator.noteCount", { values: { count: leaf.noteCount } })}
              format={format}
              onDemand={onDemand || openLeaf}
              menuRoom={menuRoom}
            />
          ) : null}
        </>
      );
    }
    case "unsorted":
      return (
        <>
          <ObjectKindGlyph kind="topic" className={objectKindTextClass.topic} />
          <span className="min-w-0 flex-1 truncate">{t("topics.navigator.unsorted")}</span>
          {/* Notes, as every count of the tree and Home's "sem lugar" (its group lists every item). */}
          <Count
            value={row.count}
            spoken={t("topics.navigator.noteCount", { values: { count: row.count } })}
            format={format}
            onDemand={onDemand}
            menuRoom={menuRoom}
          />
        </>
      );
    case "unnamed":
      // Quiet like an unnamed topic's own name: italic and muted, its count in the column.
      return (
        <>
          <ObjectKindGlyph kind="topic" className="shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate italic text-muted-foreground">
            {t("topics.navigator.unnamedFold", {
              values: { count: format(row.topicIds.length) }
            })}
          </span>
          <Count
            value={row.items}
            spoken={t("topics.navigator.noteCount", { values: { count: row.items } })}
            format={format}
            onDemand={onDemand}
            menuRoom={menuRoom}
          />
        </>
      );
    case "place": {
      const { place } = row;
      return (
        <>
          <ObjectKindGlyph kind={place.kind} className={glyphClass(place.kind)} />
          <span className="sr-only">{t(`topics.navigator.kinds.${place.kind}`)}: </span>
          <NameLabel
            text={place.title ?? t("topics.navigator.unnamed")}
            unnamed={place.title === null}
            wrap={wrap}
            keepPart={place.kind === "source"}
            // A topic in Pinned or Recents is fitted as the same topic is in the tree: whole on up
            // to three lines, else its head and its end (never "Modelagem matemática…" above a
            // tree that shows the name whole).
            {...(place.kind === "topic" ? { keepEnd: true, wrapLines: topicNameLines } : {})}
            onLines={reportLines}
            countRoom={roomFor(place.count)}
            onDropCount={setCountDropped}
          />
          {place.pinned || place.management === "pinned" ? <PinMark t={t} /> : null}
          <HealthMark t={t} health={place.health} />
          <Count
            value={place.count}
            spoken={placeCountLabel(t, place)}
            format={format}
            onDemand={onDemand}
            menuRoom={menuRoom}
          />
        </>
      );
    }
    case "more": {
      const failed = row.state === "error";
      const busy = row.state === "loading";
      // The open topic's leaves are in its panel: the row says where they are, in a quiet voice.
      if (row.inPanel) {
        const remaining = row.remaining ?? 0;
        return (
          <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
            {t(
              isSingular(t.locale, remaining)
                ? "topics.navigator.inPanelOne"
                : "topics.navigator.inPanel",
              { values: { count: format(remaining) } }
            )}
          </span>
        );
      }
      // The window under an open object opens the topic page, and says so ("Abrir o tópico · mais 8
      // itens"); a topic's own list shows its next items here ("Mostrar mais · 6 itens"): two
      // actions, one shape, a verb and a count of items, so the words say what each does (gate U2,
      // sixth and seventh readings).
      const remaining = row.remaining ?? 0;
      const singular = isSingular(t.locale, remaining);
      const moreKey = row.window
        ? singular
          ? "topics.navigator.moreInTopicOne"
          : "topics.navigator.moreInTopic"
        : singular
          ? "topics.navigator.moreItemsOne"
          : "topics.navigator.moreItems";
      return (
        <span
          className={cn("min-w-0 flex-1 truncate text-xs", failed ? "text-danger" : "text-accent")}
        >
          {busy
            ? t("topics.navigator.loadingBranch")
            : failed
              ? t("topics.navigator.moreFailed")
              : row.what === "topics"
                ? t("topics.navigator.moreTopics")
                : t(moreKey, { values: { count: format(remaining) } })}
        </span>
      );
    }
    case "status":
      return row.state === "loading" ? (
        <span className="flex min-w-0 flex-1 items-center gap-1.5 text-xs text-muted-foreground">
          <LoaderCircle
            aria-hidden="true"
            className="size-3 animate-spin motion-reduce:animate-none"
          />
          {t("topics.navigator.loadingBranch")}
        </span>
      ) : (
        <span className="flex min-w-0 flex-1 items-center gap-1.5 text-xs text-danger">
          <RotateCw aria-hidden="true" className="size-3 shrink-0" />
          <span className="truncate">{t("topics.navigator.branchError")}</span>
        </span>
      );
  }
}
