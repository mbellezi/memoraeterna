import { useLayoutEffect, useRef, type RefObject } from "react";

/** The fade lies over this much of the last row's lower edge, in px (1rem). */
export const wholeRowsFadePx = 16;

/**
 * The height a scroller takes so that it ends exactly on a whole row: the largest bottom edge of a
 * row that fits, or null when everything fits (or no row ends early enough). Nothing of the next row
 * is inside the viewport. Pure, so the rule is tested without a layout engine.
 */
export function wholeRowsHeight(
  rowBottoms: readonly number[],
  available: number,
  contentHeight: number
): number | null {
  if (contentHeight <= available + 1) return null;
  let best: number | null = null;
  for (const bottom of rowBottoms) if (bottom <= available && bottom > 0) best = bottom;
  return best;
}

/** A row's place in the scroller's content, in px. */
export interface RowBox {
  top: number;
  bottom: number;
}

/**
 * Where a scrolled list comes to rest: the scroll position, nearest the current one, at which the
 * viewport's lower edge is a row's bottom edge (so it still ends on a whole row while scrolled), the
 * start, or the end of the content. A selected row must lie wholly in the viewport at that position:
 * a position that would hide it is not offered. Null when the current position is already one, or no
 * position can show the selected row.
 */
export function snapScroll(
  rowBottoms: readonly number[],
  viewport: number,
  current: number,
  contentHeight: number,
  selected: RowBox | null = null
): number | null {
  const end = Math.max(0, contentHeight - viewport);
  const candidates = new Set<number>([0, end]);
  for (const bottom of rowBottoms) {
    const position = bottom - viewport;
    if (position > 0 && position < end) candidates.add(position);
  }
  const fits = (position: number) =>
    selected === null ||
    selected.bottom - selected.top > viewport ||
    (selected.top >= position - 0.5 && selected.bottom <= position + viewport + 0.5);
  let best: number | null = null;
  for (const position of candidates)
    if (
      fits(position) &&
      (best === null || Math.abs(position - current) < Math.abs(best - current))
    )
      best = position;
  if (best === null) return null;
  return Math.abs(best - current) <= 1 ? null : best;
}

/** Whether the fade would lie over the selected row: its lower part is inside the faded strip. */
export function fadeCoversSelected(
  selected: RowBox | null,
  scrollTop: number,
  viewport: number,
  fade: number = wholeRowsFadePx
): boolean {
  return selected !== null && selected.bottom > scrollTop + viewport - fade;
}

/** What the fit reads and writes of its scroller: a DOM element, or a stand-in in a test. */
export interface WholeRowsElement {
  scrollTop: number;
  readonly clientHeight: number;
  readonly scrollHeight: number;
  style: { maxHeight: string };
  querySelectorAll(selector: string): ArrayLike<{ offsetTop: number; offsetHeight: number }>;
  querySelector(selector: string): { offsetTop: number; offsetHeight: number } | null;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
}

/** The selected row's mark, in a list (`aria-selected`, as cmdk and the Inbox's options carry it). */
const selectedRow = '[aria-selected="true"]';

/**
 * What a fit remembers between two runs of the hook's effect (the rows changing rebuilds the fit).
 * `released`: the person scrolled the selected row out of the window, so the list rests where they
 * left it and is never pulled back to the selection, by a settle or by a refit, until the selected
 * row is wholly in the window again (an arrow key brings it there).
 */
export interface WholeRowsMemory {
  released: boolean;
}

/** Whether a row lies wholly inside the window at this scroll position. */
export function rowInView(row: RowBox, scrollTop: number, viewport: number): boolean {
  return row.top >= scrollTop - 0.5 && row.bottom <= scrollTop + viewport + 0.5;
}

/**
 * The fit of one scroller. `available` is the height the layout would give it, read without
 * touching the scroller (so a trim never has to be undone to measure, and the scroll position is
 * never clamped by a refit). `fit` trims it to a whole row and keeps `scrollTop`; `snap` brings a
 * scrolled list to rest on a row edge, with the selected row in view unless the person scrolled it
 * away (`memory.released`); `settle` is the snap after a scroll came to rest, and is where that is
 * read; `mark` says whether there is more below and keeps the fade off the selected row.
 */
export function createWholeRows(
  element: WholeRowsElement,
  rows: string,
  available: () => number,
  memory: WholeRowsMemory = { released: false }
) {
  const bottoms = () =>
    Array.from(element.querySelectorAll(rows), (row) => row.offsetTop + row.offsetHeight);
  const selected = (): RowBox | null => {
    const row = element.querySelector(selectedRow);
    return row ? { top: row.offsetTop, bottom: row.offsetTop + row.offsetHeight } : null;
  };
  let trimmed = "";
  const api = {
    mark() {
      const more = element.scrollTop + element.clientHeight < element.scrollHeight - 1;
      const covered = fadeCoversSelected(selected(), element.scrollTop, element.clientHeight);
      if (more && !covered) element.setAttribute("data-more", "");
      else element.removeAttribute("data-more");
    },
    fit() {
      const height = wholeRowsHeight(bottoms(), available(), element.scrollHeight);
      const next = height === null ? "" : `${height}px`;
      if (next !== trimmed) {
        const top = element.scrollTop;
        element.style.maxHeight = next;
        trimmed = next;
        element.scrollTop = top;
      }
      api.snap();
      api.mark();
    },
    snap() {
      const target = snapScroll(
        bottoms(),
        element.clientHeight,
        element.scrollTop,
        element.scrollHeight,
        memory.released ? null : selected()
      );
      if (target !== null) element.scrollTop = target;
    },
    settle() {
      // A scroll came to rest. With the selected row wholly in the window the list keeps it there
      // (an arrow key at the list's end); with it scrolled out, the person is reading elsewhere: the
      // list rests on the nearest row edge and stays (owner's trial, 2026-11-29: a wheel scroll
      // away from the selected first item jumped back to the start).
      const row = selected();
      memory.released =
        row !== null &&
        row.bottom - row.top <= element.clientHeight &&
        !rowInView(row, element.scrollTop, element.clientHeight);
      api.snap();
      api.mark();
    }
  };
  return api;
}

/**
 * Keeps a scrolling list from being cut through a row (gate U2, rounds 2 and 3): the scroller ends
 * on a whole row, nothing of the next one drawn, with a short fade over that row's lower edge that
 * never lies over the selected row; scrolled, it comes to rest on a row edge. `rows` names the
 * elements whose bottoms are the places to stop at; `available` is the height the layout gives the
 * scroller; `watch` names what else changes that height (the parent is always watched). The fit
 * runs when `deps` change (name what changes the rows, never the selection) and when something
 * watched changes size, a frame later; it never clears its trim, so a refit leaves `scrollTop`
 * where it is. A list the person scrolled away from its selected row stays where they left it, across
 * refits and across `deps` changes (a refresh of the rows), until the selection is in view again.
 * The scroller must be `relative` (its rows are measured from it).
 */
export function useWholeRows(
  scroller: RefObject<HTMLElement | null>,
  rows: string,
  deps: readonly unknown[],
  available: (scroller: HTMLElement) => number,
  watch: (scroller: HTMLElement) => readonly Element[] = () => []
): void {
  const memory = useRef<WholeRowsMemory>({ released: false });
  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element) return undefined;
    const whole = createWholeRows(element, rows, () => available(element), memory.current);
    whole.fit();
    let frame = 0;
    let settle = 0;
    const onScroll = () => {
      whole.mark();
      window.clearTimeout(settle);
      settle = window.setTimeout(() => whole.settle(), 120);
    };
    element.addEventListener("scroll", onScroll, { passive: true });
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(() => {
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(() => whole.fit());
          });
    for (const target of [
      ...(element.parentElement ? [element.parentElement] : []),
      ...Array.from(element.children),
      ...watch(element)
    ])
      observer?.observe(target);
    return () => {
      element.removeEventListener("scroll", onScroll);
      window.clearTimeout(settle);
      cancelAnimationFrame(frame);
      observer?.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `deps` name what changes the rows
  }, deps);
}

/**
 * The fade: the last 1rem of a scroller that has more below it, drawn as a mask (no ink is changed,
 * so no contrast is judged on a faded colour). A class for the scroller, with `data-more`.
 */
export const wholeRowsFadeClass =
  "data-[more]:[mask-image:linear-gradient(to_top,transparent,black_1rem)]";
