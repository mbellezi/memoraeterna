import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { Translator } from "@app/i18n";
import { internSiblings } from "../../workspace/destinations/explore/label-fit";
import { topicHueIndices } from "../graph/topic-hue";
import { useTopicHues } from "../graph/topic-hue-store";
import { TopicNavRow } from "./TopicNavRow";
import { actionRowOf, type NavRowOps } from "./ops/nav-ops";
import { useRowWindow } from "./row-window";
import {
  isFocusedLeaf,
  navOverscan,
  navigationAction,
  openPathKeys,
  rovingKey,
  rowTops,
  viewportByTops,
  windowIndexes,
  type LeafFocus,
  type NavRow
} from "./topic-navigation";

export interface NavTreeProps {
  t: Translator;
  rows: readonly NavRow[];
  /** The heading that names the tree. */
  labelledBy: string;
  /** Draw only the rows in view (long trees); short lists draw every row. */
  windowed?: boolean;
  /** The topic that is open. */
  selectedTopicId: string | null;
  /** The note or source that is open, which the tree follows; marked like an open topic. */
  selectedLeaf?: Pick<LeafFocus, "kind" | "id"> | null;
  /**
   * The open object is marked in this list (the tree). Pinned and Recents list it plainly, so the
   * navigator marks one row, not two.
   */
  marksOpen?: boolean;
  /** Compact windows: a row's count shows on hover, focus and the open row only. */
  quietCounts?: boolean;
  /** Place rows (Pinned, Recents) show their whole name on up to two lines (a list that is not windowed); a topic of the tree takes three. */
  wrapPlaces?: boolean;
  /** A row to scroll into view once it exists; the token tells repeated requests apart. */
  scrollTo?: { key: string; token: number } | null;
  /** Opening or closing a branch (the chevron and the arrow keys). */
  onToggle: (row: NavRow) => void;
  /** Opening what a row stands for (Enter, Space, a click). */
  onActivate: (row: NavRow) => void;
  /** Renaming in place and the actions of a topic (T26); absent, the tree is read-only. */
  ops?: NavRowOps | undefined;
}

const isSelected = (
  row: NavRow,
  selectedTopicId: string | null,
  selectedLeaf: Pick<LeafFocus, "kind" | "id"> | null
) =>
  (selectedTopicId !== null && row.type === "topic" && row.node.id === selectedTopicId) ||
  isFocusedLeaf(row, selectedLeaf);

/**
 * The names of the leaves under each parent, so a cut name never reads like a sibling's. Each group
 * is one array per content (`internSiblings`): rows drawn again with the same titles keep their
 * siblings, so no label is fitted again.
 */
function leafSiblings(rows: readonly NavRow[]): ReadonlyMap<string, readonly string[]> {
  const groups = new Map<string, string[]>();
  for (const row of rows) {
    if (row.type !== "leaf" || row.leaf.title === "") continue;
    const parent = row.parentKey ?? "";
    const group = groups.get(parent);
    if (group) group.push(row.leaf.title);
    else groups.set(parent, [row.leaf.title]);
  }
  return new Map([...groups].map(([parent, titles]) => [parent, internSiblings(titles)] as const));
}

/**
 * An ARIA tree with one tab stop: arrows, Home and End move, Right and Left open, close and enter or
 * leave a branch, Enter and Space open the row's object. A windowed tree draws the rows in view; the
 * row that holds focus is always drawn, so the tab stop never leaves the page.
 */
export function TopicNavTree({
  t,
  rows,
  labelledBy,
  windowed = false,
  selectedTopicId,
  selectedLeaf = null,
  marksOpen = true,
  quietCounts = false,
  wrapPlaces = false,
  scrollTo = null,
  onToggle,
  onActivate,
  ops
}: NavTreeProps) {
  const [remembered, setRemembered] = useState<string | null>(null);
  const stop = rovingKey(rows, remembered);
  const pendingFocus = useRef<string | null>(null);
  const { rows: rowWindow, viewport, attach } = useRowWindow(windowed);
  // Each topic row's mark in its topic's own hue from the one hue map (finding 1: the same hue the
  // Map, Home and Explore's cards give it); the local rank only before that map answers.
  const hueVersion = useTopicHues();
  const hueOf = useMemo(
    () =>
      topicHueIndices(
        rows.flatMap((row) =>
          row.type === "topic"
            ? [{ id: row.node.id, parentId: row.node.parentId, title: row.node.title }]
            : []
        )
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the hue map is read through the store
    [rows, hueVersion]
  );
  const format = useMemo(() => {
    const numbers = new Intl.NumberFormat(t.locale);
    return (value: number) => numbers.format(value);
  }, [t.locale]);

  // Topics (up to three lines), the open row and its ancestors (two) show their whole name, so they can be
  // taller than the others; the list places every row by what the rows above it drew.
  const openPath = useMemo(
    () => (marksOpen ? openPathKeys(rows, selectedTopicId, selectedLeaf) : new Set<string>()),
    [marksOpen, rows, selectedTopicId, selectedLeaf]
  );
  // The open topic keeps its count in sight at the compact width (design record 5.3, step 2): the
  // open topic row, or the topic whose window holds the open note or source. A leaf never does.
  const openTopicKey = useMemo(() => {
    if (!marksOpen) return null;
    const open = rows.find((row) => isSelected(row, selectedTopicId, selectedLeaf));
    if (open?.type === "topic") return open.key;
    if (open?.type === "leaf") return open.parentKey;
    return null;
  }, [marksOpen, rows, selectedTopicId, selectedLeaf]);
  const wraps = useCallback(
    (row: NavRow) =>
      row.type === "topic" || openPath.has(row.key) || (wrapPlaces && row.type === "place"),
    [openPath, wrapPlaces]
  );
  const siblings = useMemo(() => leafSiblings(rows), [rows]);
  const [drawnLines, setDrawnLines] = useState<ReadonlyMap<string, number>>(new Map());
  const onLines = useCallback((key: string, lines: number) => {
    setDrawnLines((current) => {
      if ((current.get(key) ?? 1) === lines) return current;
      return new Map(current).set(key, lines);
    });
  }, []);
  // A leaf takes a second line when one cannot tell it apart from its siblings: it says so too.
  const placed = useMemo(
    () =>
      rowTops(rows, (row) =>
        wraps(row) || row.type === "leaf" ? (drawnLines.get(row.key) ?? 1) : 1
      ),
    [rows, wraps, drawnLines]
  );

  const indexOfStop = stop === null ? -1 : rows.findIndex((row) => row.key === stop);
  const indexes = useMemo(
    () =>
      windowed
        ? windowIndexes(rows.length, viewportByTops(placed.tops, viewport), navOverscan, [
            indexOfStop
          ])
        : rows.map((_, index) => index),
    [windowed, rows, placed, viewport, indexOfStop]
  );

  // Focus follows the keyboard once the row it names is drawn (a windowed row may not be yet).
  useEffect(() => {
    const key = pendingFocus.current;
    if (key === null) return;
    const target = rowWindow.find(key);
    if (!target) return;
    pendingFocus.current = null;
    target.focus();
  });

  // A revealed row is scrolled into view; it is drawn by then or the window follows the scroll.
  const scrolled = useRef<number | null>(null);
  useEffect(() => {
    if (!windowed || !scrollTo || scrolled.current === scrollTo.token) return;
    const index = rows.findIndex((row) => row.key === scrollTo.key);
    if (index < 0) return;
    scrolled.current = scrollTo.token;
    rowWindow.scrollToRow(index, placed.tops[index]);
  }, [windowed, scrollTo, rows, rowWindow, placed]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>, row: NavRow) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    // F2 renames the topic in place; the menu key and Shift-F10 open its actions at the row.
    const actionRow = ops ? actionRowOf(row) : null;
    if (ops && actionRow) {
      if (event.key === "F2" && actionRow.type === "topic") {
        event.preventDefault();
        ops.onStartRename(actionRow);
        return;
      }
      if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) {
        event.preventDefault();
        const box = event.currentTarget.getBoundingClientRect();
        ops.onOpenMenu(actionRow, { x: box.left + 24, y: box.bottom });
        return;
      }
    }
    const index = rows.indexOf(row);
    const action = navigationAction(rows, index, event.key);
    if (action.type === "none") return;
    event.preventDefault();
    if (action.type === "focus") {
      pendingFocus.current = action.key;
      setRemembered(action.key);
    } else if (action.type === "activate") onActivate(row);
    else onToggle(row);
  };

  return (
    <div
      ref={attach}
      role="tree"
      aria-labelledby={labelledBy}
      className={windowed ? "relative min-w-0" : "min-w-0"}
      style={windowed ? { height: placed.height } : undefined}
    >
      {indexes.map((index) => {
        const row = rows[index]!;
        return (
          <TopicNavRow
            key={row.key}
            t={t}
            row={row}
            format={format}
            tabStop={row.key === stop}
            selected={marksOpen && isSelected(row, selectedTopicId, selectedLeaf)}
            onPath={openPath.has(row.key)}
            openTopic={row.type === "topic" && row.key === openTopicKey}
            wrap={wraps(row)}
            onLines={onLines}
            siblings={row.type === "leaf" ? siblings.get(row.parentKey ?? "") : undefined}
            quietCounts={quietCounts}
            hue={row.type === "topic" ? hueOf.get(row.node.id) : undefined}
            style={
              windowed
                ? { position: "absolute", insetInline: 0, top: placed.tops[index] ?? 0 }
                : undefined
            }
            ops={ops}
            onToggle={onToggle}
            onActivate={onActivate}
            onFocusRow={setRemembered}
            onKeyDown={onKeyDown}
          />
        );
      })}
    </div>
  );
}
