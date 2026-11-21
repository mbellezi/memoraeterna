import { useCallback, useRef, useState, type KeyboardEvent } from "react";

/**
 * The keyboard cursor every chart shares (F6 T200; review N7): the marks are one tab stop (roving
 * tabindex), arrows move along the chart's reading order, Home and End go to the ends, Enter or
 * Space selects the mark under the cursor, Esc clears the selection. The order is the caller's: the
 * dial's sweep order, the tree's rows, the lens's ranks. The cursor never wraps around.
 */

export type CursorKey =
  "ArrowRight" | "ArrowDown" | "ArrowLeft" | "ArrowUp" | "Home" | "End" | "Enter" | " " | "Escape";

export type CursorAction =
  | { kind: "move"; id: string }
  | { kind: "select"; id: string }
  | { kind: "clear" }
  | { kind: "none" };

/**
 * What a key does to the cursor over `ids` (in reading order) from `current`: a pure function, so
 * every chart moves the same way. An unknown or stale `current` starts from the first mark.
 */
export function cursorStep(
  ids: readonly string[],
  current: string | null,
  key: string
): CursorAction {
  if (ids.length === 0) return key === "Escape" ? { kind: "clear" } : { kind: "none" };
  const at = current === null ? -1 : ids.indexOf(current);
  const here = at < 0 ? 0 : at;
  switch (key) {
    case "ArrowRight":
    case "ArrowDown":
      return { kind: "move", id: ids[at < 0 ? 0 : Math.min(ids.length - 1, at + 1)]! };
    case "ArrowLeft":
    case "ArrowUp":
      return { kind: "move", id: ids[at < 0 ? 0 : Math.max(0, at - 1)]! };
    case "Home":
      return { kind: "move", id: ids[0]! };
    case "End":
      return { kind: "move", id: ids.at(-1)! };
    case "Enter":
    case " ":
      return { kind: "select", id: ids[here]! };
    case "Escape":
      return { kind: "clear" };
    default:
      return { kind: "none" };
  }
}

/** The props a mark takes from the cursor: one tab stop, its key handler and its focus. */
export interface CursorItemProps {
  tabIndex: 0 | -1;
  "data-cursor"?: "";
  onKeyDown: (event: KeyboardEvent) => void;
  onFocus: () => void;
  ref: (element: Element | null) => void;
}

export interface ChartCursor {
  /** The mark under the cursor (the tab stop), or null before the chart was entered. */
  activeId: string | null;
  setActiveId: (id: string | null) => void;
  /** Spread on each mark (an SVG `<g>` or an HTML row). */
  itemProps: (id: string) => CursorItemProps;
  /** The tab stop: the cursor's mark, or the first one. */
  stopId: string | null;
  /** Focuses a mark through the cursor's own elements (never a document query). */
  focus: (id: string) => void;
}

/**
 * The cursor over a chart's marks. The first mark is the tab stop until another one is reached;
 * moving focuses the mark (so the focus ring and the readout follow), `onFocus` writes the readout
 * and the live region, `onSelect` selects, `onClear` clears. A key steps from the mark that has the
 * focus (the one whose handler runs), not from a stale cursor. Escape is the chart's only when it
 * has something to clear (`canClear` and an `onClear`); otherwise it is left to bubble, so the
 * panel or the zoomed-out band above can take it (T200 review round 5, B4).
 */
export function useChartCursor({
  ids,
  onSelect,
  onClear,
  onFocus,
  canClear = true
}: {
  /** The marks in reading order (the dial's `sweepOrder`, the tree's rows, the lens's ranks). */
  ids: readonly string[];
  onSelect: (id: string) => void;
  onClear?: () => void;
  onFocus?: (id: string) => void;
  /** Whether there is a selection for Escape to clear. Default true. */
  canClear?: boolean;
}): ChartCursor {
  const [activeId, setActiveId] = useState<string | null>(null);
  const elements = useRef(new Map<string, Element>());
  const stop = activeId !== null && ids.includes(activeId) ? activeId : (ids[0] ?? null);
  const focus = useCallback((id: string) => {
    const element = elements.current.get(id);
    if (element && "focus" in element && typeof element.focus === "function")
      (element as HTMLElement).focus();
  }, []);
  const itemProps = (id: string): CursorItemProps => ({
    tabIndex: id === stop ? 0 : -1,
    ...(id === activeId ? { "data-cursor": "" as const } : {}),
    onKeyDown: (event) => {
      const action = cursorStep(ids, id, event.key);
      if (action.kind === "none") return;
      if (action.kind === "clear" && !(canClear && onClear)) return;
      event.preventDefault();
      if (action.kind === "move") {
        setActiveId(action.id);
        focus(action.id);
      } else if (action.kind === "select") onSelect(action.id);
      else onClear!();
    },
    onFocus: () => {
      setActiveId(id);
      onFocus?.(id);
    },
    ref: (element) => {
      if (element) elements.current.set(id, element);
      else elements.current.delete(id);
    }
  });
  return { activeId, setActiveId, itemProps, stopId: stop, focus };
}
