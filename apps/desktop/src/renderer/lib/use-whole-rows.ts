import { useLayoutEffect, type RefObject } from "react";

/** How much of the next row shows under the fade, in px. */
export const wholeRowsFadePx = 16;

/**
 * The height a scroller takes so that it ends on a whole row: the largest bottom edge of a row that
 * leaves room for the fade under it, or null when everything fits (or no row ends early enough).
 * Pure, so the rule is tested without a layout engine.
 */
export function wholeRowsHeight(
  rowBottoms: readonly number[],
  available: number,
  contentHeight: number,
  fade: number = wholeRowsFadePx
): number | null {
  if (contentHeight <= available + 1) return null;
  let best: number | null = null;
  for (const bottom of rowBottoms) if (bottom <= available - fade && bottom > 0) best = bottom;
  return best === null ? null : best + fade;
}

/** Writes the trimmed height onto the scroller (null gives the layout's own height back). */
function trim(element: HTMLElement, height: number | null): void {
  element.style.maxHeight = height === null ? "" : `${height}px`;
}

/**
 * Keeps a scrolling list from being cut through a row (gate U2, round 2): the scroller ends on a
 * whole row, with the first sixteen pixels of the next one under a fade that says there is more.
 * `rows` names the elements whose bottoms are the places to stop at. The scroller keeps the height
 * the layout gives it, trimmed to that row; it marks `data-more` while there is something below.
 * The scroller must be `relative` (its rows are measured from it), and `deps` name what changes the
 * rows.
 */
export function useWholeRows(
  scroller: RefObject<HTMLElement | null>,
  rows: string,
  deps: readonly unknown[],
  /** Watch the scroller's parent and the window: off where something else already watches the size. */
  watch = true
): void {
  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element) return undefined;
    const mark = () => {
      const more = element.scrollTop + element.clientHeight < element.scrollHeight - 1;
      if (more) element.setAttribute("data-more", "");
      else element.removeAttribute("data-more");
    };
    const fit = () => {
      trim(element, null);
      const bottoms = [...element.querySelectorAll<HTMLElement>(rows)].map(
        (row) => row.offsetTop + row.offsetHeight
      );
      const height = wholeRowsHeight(bottoms, element.clientHeight, element.scrollHeight);
      trim(element, height);
      mark();
    };
    fit();
    element.addEventListener("scroll", mark, { passive: true });
    // The fit changes the size the observer watches, so it runs a frame later (a refit inside the
    // callback is the "ResizeObserver loop" the page reports as an error).
    let frame = 0;
    const observer =
      !watch || typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(() => {
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(fit);
          });
    if (element.parentElement) observer?.observe(element.parentElement);
    if (watch) window.addEventListener("resize", fit);
    return () => {
      element.removeEventListener("scroll", mark);
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", fit);
      observer?.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `deps` name what changes the rows
  }, deps);
}

/**
 * The fade: the last sixteen pixels of a scroller that has more below it, drawn as a mask (no ink is
 * changed, so no contrast is judged on a faded colour). A class for the scroller, with `data-more`.
 */
export const wholeRowsFadeClass =
  "data-[more]:[mask-image:linear-gradient(to_top,transparent,black_1rem)]";
