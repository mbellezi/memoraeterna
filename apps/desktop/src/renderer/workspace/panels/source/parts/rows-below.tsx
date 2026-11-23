import { useEffect, useState, type RefObject } from "react";
import { ChevronDown } from "lucide-react";
import type { Translator } from "@app/i18n";

import { Button } from "../../../../components/ui/button";

/**
 * The rows a pinned footer hides (T242 H1): the planner's and the bulk paste's lists scroll above a
 * sticky footer, and the footer says when rows continue below it ("+3 linhas abaixo"), so no row is
 * hidden without a cue. Measured on the scroller's scroll and on size changes, never polled. At rest
 * no row is cut (M1): the footer grows over the row its edge would cut, which counts as hidden; the
 * cue names it and brings it into view.
 */
export interface RowsBelow {
  count: number;
  reveal: () => void;
  /**
   * The space the footer adds at rest (T242 M1): it hides the row its edge would cut, so
   * the list ends on a whole row and the cue sits below it. Pixels; 0 when no row is cut.
   */
  rest: number;
}

function scrollerOf(node: HTMLElement): HTMLElement | null {
  for (let parent = node.parentElement; parent; parent = parent.parentElement) {
    const style = window.getComputedStyle(parent);
    if (/(auto|scroll)/u.test(`${style.overflowY} ${style.overflow}`)) return parent;
  }
  return null;
}

/** The most space the footer adds at rest: a taller row stays cut rather than leave a gap that big. */
const restMax = 240;
/** How long the list must stay still after a scroll before its end is made whole again. */
const settle = 160;

/**
 * Brings one row whole into view above the footer (the resume lands on the row it is about).
 */
export function showAboveFooter(row: Element | null, footer: Element | null) {
  if (!row || !footer) return;
  const scroller = scrollerOf(row as HTMLElement);
  if (!scroller) return;
  const below = row.getBoundingClientRect().bottom - footer.getBoundingClientRect().top;
  if (below > 0) scroller.scrollBy({ top: Math.ceil(below) + 12, behavior: "auto" });
}

export function useRowsBelow(
  list: RefObject<HTMLElement | null>,
  footer: RefObject<HTMLElement | null>,
  /** What makes the list change: a new paste, a new view. */
  key: unknown
): RowsBelow {
  // The count belongs to the list it was measured on: a new list reads 0 until measured.
  const [measured, setMeasured] = useState<{ key: unknown; count: number; rest: number }>({
    key,
    count: 0,
    rest: 0
  });
  const count = measured.key === key ? measured.count : 0;
  const rest = measured.key === key ? measured.rest : 0;
  useEffect(() => {
    const listNode = list.current;
    const footerNode = footer.current;
    if (!listNode || !footerNode || typeof window === "undefined") return;
    const scroller = scrollerOf(listNode);
    let frame = 0;
    let still = 0;
    // `whole`: the list is at rest, so the row the edge cuts goes behind the footer (M1). While the
    // person scrolls, the footer keeps its height: it never jumps under a moving list.
    const measure = (whole: boolean) => {
      frame = 0;
      // The space the footer shows now (`restProps`, read from the page): without it, the list's end.
      const shown = Number(footerNode.getAttribute("data-rows-rest") ?? 0) || 0;
      const base = footerNode.getBoundingClientRect().top + shown;
      let next = shown;
      if (whole) {
        next = 0;
        for (const row of Array.from(listNode.children)) {
          const box = row.getBoundingClientRect();
          if (box.top < base - 1 && box.bottom > base + 1) {
            next = base - box.top <= restMax ? Math.ceil(base - box.top) : 0;
            break;
          }
        }
      }
      const edge = base - next;
      let hidden = 0;
      for (const row of Array.from(listNode.children))
        if (row.getBoundingClientRect().bottom > edge + 1) hidden += 1;
      setMeasured((current) =>
        current.key === key && current.count === hidden && current.rest === next
          ? current
          : { key, count: hidden, rest: next }
      );
    };
    const schedule = () => {
      if (frame === 0) frame = window.requestAnimationFrame(() => measure(true));
    };
    const onScroll = () => {
      if (frame === 0) frame = window.requestAnimationFrame(() => measure(false));
      window.clearTimeout(still);
      still = window.setTimeout(schedule, settle);
    };
    measure(true);
    scroller?.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", schedule);
    // The footer is watched too (a status line that wraps moves its edge); its rest changes its size
    // but not the base, so a new measure finds the same rest.
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    observer?.observe(listNode);
    observer?.observe(footerNode);
    if (scroller) observer?.observe(scroller);
    return () => {
      if (frame !== 0) window.cancelAnimationFrame(frame);
      window.clearTimeout(still);
      scroller?.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", schedule);
      observer?.disconnect();
    };
  }, [list, footer, key]);
  const reveal = () => {
    const listNode = list.current;
    const footerNode = footer.current;
    if (!listNode || !footerNode) return;
    const scroller = scrollerOf(listNode);
    const edge = footerNode.getBoundingClientRect().top;
    const first = Array.from(listNode.children).find(
      (row) => row.getBoundingClientRect().bottom > edge + 1
    );
    if (!scroller || !first) return;
    // The first hidden row comes to the top of the view, a little below the panel's own header.
    const top = first.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 48;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    scroller.scrollBy({ top: Math.max(top, 0), behavior: reduce ? "auto" : "smooth" });
  };
  return { count, reveal, rest };
}

/** The footer's cue: "+3 linhas abaixo", a link that scrolls to them; nothing when none is hidden. */
export function RowsBelowCue({ t, below }: { t: Translator; below: RowsBelow }) {
  if (below.count === 0) return null;
  return (
    <Button
      type="button"
      variant="link"
      size="sm"
      data-rows-below={below.count}
      className="justify-self-start"
      onClick={below.reveal}
    >
      <ChevronDown aria-hidden="true" />
      {t(below.count === 1 ? "sourcePage.plan.belowOne" : "sourcePage.plan.below", {
        values: { count: below.count }
      })}
    </Button>
  );
}

/**
 * The footer's rest (M1): its bottom padding (`pb-1`) grows by the rest, so the footer's edge rises over
 * the row it would cut and the blank lies under the buttons, where the panel ends. No fade sits over
 * the list: it would cover the last whole row's controls; the edge and the cue say rows continue.
 */
export const restProps = (below: RowsBelow) => ({
  "data-rows-rest": below.rest,
  style: below.rest > 0 ? { paddingBottom: `calc(0.25rem + ${below.rest}px)` } : undefined
});
