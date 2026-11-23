import { useEffect, useState, type RefObject } from "react";
import { ChevronDown } from "lucide-react";
import type { Translator } from "@app/i18n";

import { Button } from "../../../../components/ui/button";

/**
 * The rows a pinned footer hides (T242 H1): the planner's and the bulk paste's lists scroll above a
 * sticky footer, and the footer says when rows continue below it ("+3 linhas abaixo"), so no row is
 * hidden without a cue. Measured on the scroller's scroll and on size changes, never polled. A row
 * cut by the footer counts as hidden: the cue names it and its button brings it whole into view.
 */
export interface RowsBelow {
  count: number;
  reveal: () => void;
}

function scrollerOf(node: HTMLElement): HTMLElement | null {
  for (let parent = node.parentElement; parent; parent = parent.parentElement) {
    const style = window.getComputedStyle(parent);
    if (/(auto|scroll)/u.test(`${style.overflowY} ${style.overflow}`)) return parent;
  }
  return null;
}

/** The most a row may be cut at rest and still be brought whole by moving the view (one line). */
const nudgeMax = 32;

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
  const [measured, setMeasured] = useState<{ key: unknown; count: number }>({ key, count: 0 });
  const count = measured.key === key ? measured.count : 0;
  useEffect(() => {
    const listNode = list.current;
    const footerNode = footer.current;
    if (!listNode || !footerNode || typeof window === "undefined") return;
    const scroller = scrollerOf(listNode);
    let frame = 0;
    let first = true;
    const measure = () => {
      frame = 0;
      const edge = footerNode.getBoundingClientRect().top;
      let hidden = 0;
      let cut: number | null = null;
      for (const row of Array.from(listNode.children)) {
        const box = row.getBoundingClientRect();
        if (box.bottom > edge + 1) {
          hidden += 1;
          if (cut === null && box.top < edge) cut = box.bottom - edge;
        }
      }
      // At rest, a row the footer cuts by a line or less is shown whole: the view moves that little.
      if (first && scroller && cut !== null && cut <= nudgeMax) {
        first = false;
        scroller.scrollBy({ top: Math.ceil(cut) + 4, behavior: "auto" });
        return;
      }
      first = false;
      setMeasured((current) =>
        current.key === key && current.count === hidden ? current : { key, count: hidden }
      );
    };
    const schedule = () => {
      if (frame === 0) frame = window.requestAnimationFrame(measure);
    };
    measure();
    scroller?.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    observer?.observe(listNode);
    observer?.observe(footerNode);
    if (scroller) observer?.observe(scroller);
    return () => {
      if (frame !== 0) window.cancelAnimationFrame(frame);
      scroller?.removeEventListener("scroll", schedule);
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
  return { count, reveal };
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

/** The fade over the footer's top edge while rows continue below (the cut never reads as an end). */
export const belowFade =
  "before:pointer-events-none before:absolute before:inset-x-0 before:bottom-full before:h-6 before:bg-linear-to-t before:from-surface before:to-transparent";
