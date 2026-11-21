import { useLayoutEffect, useState } from "react";

/**
 * The bottom of a lens's host, in the same frame as `useChartTop` (the nearest scrolling ancestor's
 * content, or the page): a lens is bounded by its host, never by the window alone (F6 T216 round 3b
 * for the Ramo, F6 OVF for the Árvore). The host is a box the height chain bounds (`flex-1`,
 * `min-h-0`), so its bottom does not depend on what the lens draws in it. Null before the first
 * measure and where nothing is laid out (a DOM test).
 */
export function useHostBottom(): [number | null, (node: HTMLDivElement | null) => void] {
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  const [bottom, setBottom] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (!node) return undefined;
    // From the host's parent, as `useChartTop` searches from the chart's: the host's own scroll
    // (a narrow host scrolls) never moves its bottom edge (round 4 item 8).
    let scroller: HTMLElement | null = node.parentElement;
    while (scroller && scroller !== document.body) {
      const overflow = getComputedStyle(scroller).overflowY;
      if (overflow === "auto" || overflow === "scroll") break;
      scroller = scroller.parentElement;
    }
    const read = () => {
      const rect = node.getBoundingClientRect();
      if (rect.height <= 0) return;
      const scrolled =
        scroller && scroller !== document.body ? scroller.scrollTop : (window.scrollY ?? 0);
      const next = Math.floor(rect.bottom + scrolled);
      setBottom((before) => (before === next ? before : next));
    };
    read();
    window.addEventListener("resize", read);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(read);
    observer?.observe(node);
    return () => {
      window.removeEventListener("resize", read);
      observer?.disconnect();
    };
  }, [node]);
  return [bottom, setNode];
}
