import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

/**
 * The readout's lists in their own scroll (round 3b): the native bar hidden, the sheet's 4 px thumb
 * in its place (a mark of where the list is, not a control). Focusable only while it scrolls, so a
 * keyboard reaches what lies below without a row to land on. The scroller is positioned: the rows'
 * screen-reader words (`sr-only`, absolute) then scroll with it, never past the page's end. One
 * helper for the Ramo's readout (F6 T216 round 3b) and the Árvore's inspector (F6 OVF). `fade` adds
 * a 24 px fade in the page's ground at the bottom while more lies below (gone at the end), the cue
 * for a panel whose whole content scrolls; `className` sets the content wrapper's layout.
 */
export function ReadoutScroll({
  label,
  children,
  fade = false,
  gutter = "always",
  className = "grid min-w-0 content-start gap-4"
}: {
  label: string;
  children: ReactNode;
  fade?: boolean;
  /** "scrolling": the 12 px for the thumb is taken only while the content scrolls (a panel that mostly fits). */
  gutter?: "always" | "scrolling";
  className?: string;
}) {
  const scroller = useRef<HTMLDivElement | null>(null);
  const [thumb, setThumb] = useState<{ top: number; h: number; more: boolean } | null>(null);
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
      const more = max - scrollTop > 1;
      setThumb((before) =>
        before && before.top === top && before.h === h && before.more === more
          ? before
          : { top, h, more }
      );
    };
    read();
    node.addEventListener("scroll", read, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(read);
    observer?.observe(node);
    // The content's own box and each block in it: a wrapper of a fixed height (the Árvore's inspector)
    // keeps its size while its blocks, which spill below it, come and go and change.
    const watch = () => {
      const content = node.firstElementChild;
      if (!content) return;
      observer?.observe(content);
      for (const block of content.children) observer?.observe(block);
    };
    watch();
    const mutations =
      typeof MutationObserver === "undefined"
        ? null
        : new MutationObserver(() => {
            watch();
            read();
          });
    if (node.firstElementChild) mutations?.observe(node.firstElementChild, { childList: true });
    return () => {
      node.removeEventListener("scroll", read);
      observer?.disconnect();
      mutations?.disconnect();
    };
  }, []);
  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={scroller}
        className={`relative h-full overflow-x-hidden overflow-y-auto overscroll-contain ${gutter === "always" || thumb ? "pr-3" : ""} [scrollbar-width:none] focus-visible:outline-2 focus-visible:outline-accent [&::-webkit-scrollbar]:hidden`}
        data-readout-scroll=""
        // Named, so a keyboard that lands on it hears what it holds (round 4 item 8).
        role="group"
        aria-label={label}
        {...(thumb ? { tabIndex: 0 } : {})}
      >
        <div className={className}>{children}</div>
      </div>
      {fade && thumb?.more ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-6 [background:linear-gradient(to_top,var(--color-background),transparent)]"
          data-fade=""
        />
      ) : null}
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
