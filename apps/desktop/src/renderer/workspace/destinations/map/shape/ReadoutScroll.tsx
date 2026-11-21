import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

/**
 * The readout's lists in their own scroll (round 3b): the native bar hidden, the sheet's 4 px thumb
 * in its place (a mark of where the list is, not a control). Focusable only while it scrolls, so a
 * keyboard reaches what lies below without a row to land on. The scroller is positioned: the rows'
 * screen-reader words (`sr-only`, absolute) then scroll with it, never past the page's end. One
 * helper for the Ramo's readout (F6 T216 round 3b) and the Árvore's inspector table (F6 OVF).
 */
export function ReadoutScroll({ label, children }: { label: string; children: ReactNode }) {
  const scroller = useRef<HTMLDivElement | null>(null);
  const [thumb, setThumb] = useState<{ top: number; h: number } | null>(null);
  useLayoutEffect(() => {
    const node = scroller.current;
    if (!node) return undefined;
    const read = () => {
      const { scrollTop, scrollHeight, clientHeight } = node;
      const max = scrollHeight - clientHeight;
      if (clientHeight <= 0 || max <= 1) {
        setThumb((before) => (before === null ? before : null));
        return;
      }
      const h = Math.max(32, (clientHeight * clientHeight) / scrollHeight);
      const top = Math.round((scrollTop / max) * (clientHeight - h) * 10) / 10;
      setThumb((before) => (before && before.top === top && before.h === h ? before : { top, h }));
    };
    read();
    node.addEventListener("scroll", read, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(read);
    observer?.observe(node);
    if (node.firstElementChild) observer?.observe(node.firstElementChild);
    return () => {
      node.removeEventListener("scroll", read);
      observer?.disconnect();
    };
  }, []);
  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={scroller}
        className="relative h-full overflow-x-hidden overflow-y-auto overscroll-contain pr-3 [scrollbar-width:none] focus-visible:outline-2 focus-visible:outline-accent [&::-webkit-scrollbar]:hidden"
        data-readout-scroll=""
        // Named, so a keyboard that lands on it hears what it holds (round 4 item 8).
        role="group"
        aria-label={label}
        {...(thumb ? { tabIndex: 0 } : {})}
      >
        <div className="grid min-w-0 content-start gap-4">{children}</div>
      </div>
      {thumb ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute right-0 w-1 rounded-sm bg-border-strong"
          style={{ top: thumb.top, height: thumb.h }}
          data-thumb=""
        />
      ) : null}
    </div>
  );
}
