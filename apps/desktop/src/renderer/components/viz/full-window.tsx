import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Maximize2, Minimize2 } from "lucide-react";
import type { Translator } from "@app/i18n";

import { cn } from "../../lib/cn";
import { Button } from "../ui/button";

/**
 * The full-window layer of a chart (F6 T214 round 2, the owner's rule: every graph window has an icon
 * to fill the window and one to go back, or Esc). Two parts, used together:
 *
 *   - `FullWindowButton`: the maximize glyph, ALWAYS the first of the chart's control stack at its top
 *     right corner, so it is in the same place on every graph. Open, the same button is the exit,
 *     with the minimize glyph, in the same corner of the same frame.
 *   - `FullWindow`: wraps the chart (its frame, controls, "Como ler" and readout, all of it as one
 *     `children`). Closed it renders them in place; open it lays them over the APP WINDOW (a fixed
 *     layer in the document, never the OS full screen, no new window, no Electron API). The chart
 *     is not mounted again: its DOM is moved into the layer, so its state, its selection and its
 *     renderer carry over both ways and it only re-fits to the larger frame (its own resize
 *     observer). Focus moves into the layer on open and returns to the button on close; the layer
 *     is a dialog for assistive technology named by `title` (the chart's headline) and traps focus;
 *     the page behind does not scroll; there is no transition, so none to turn off for reduced motion.
 *
 * Esc closes the layer unless the chart consumed the key first: a chart that has something to
 * undo on Esc (a chosen mark, a filter) handles the key and stops its propagation, so the first
 * Esc undoes that and the second closes. A key pressed with the focus on another control of the
 * layer reaches the layer directly and closes it.
 */

export interface FullWindowProps {
  t: Translator;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The layer's accessible name: the chart's headline. */
  title: string;
  /** The chart, whole. */
  children: ReactNode;
  /** Classes of the chart's place in the page (its height chain), kept while it is closed. */
  className?: string;
}

const focusable =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Puts the chart's host in `place` (the page or the layer) and returns the chart's toggle button. */
function moveHost(host: HTMLElement, open: boolean, place: HTMLElement | null) {
  host.className = open ? "flex h-full min-h-0 min-w-0 flex-col" : "contents";
  if (place && host.parentElement !== place) place.appendChild(host);
  return host.querySelector<HTMLElement>("[data-full-window-toggle]");
}

export function FullWindow({ open, onOpenChange, title, children, className }: FullWindowProps) {
  const anchor = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  // The chart's DOM lives in `host` (there is none while a server renders: no document).
  const [host] = useState<HTMLDivElement | null>(() =>
    typeof document === "undefined" ? null : document.createElement("div")
  );
  const opened = useRef(false);

  // It moves between the page and the layer, never re-created.
  useLayoutEffect(() => {
    if (!host) return;
    const toggle = moveHost(host, open, open ? body.current : anchor.current);
    if (open) {
      opened.current = true;
      toggle?.focus();
    } else if (opened.current) {
      opened.current = false;
      toggle?.focus();
    }
  }, [open, host]);

  // Esc closes; Tab stays inside; the page behind does not scroll.
  useEffect(() => {
    if (!open) return undefined;
    const node = layer.current;
    if (!node) return undefined;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        event.stopPropagation();
        onOpenChange(false);
        return;
      }
      if (event.key !== "Tab") return;
      const items = [...node.querySelectorAll<HTMLElement>(focusable)].filter(
        (item) => item.offsetParent !== null || item === document.activeElement
      );
      if (items.length === 0) return;
      const first = items[0]!;
      const last = items[items.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    const onFocusIn = (event: FocusEvent) => {
      if (event.target instanceof Node && !node.contains(event.target))
        node.querySelector<HTMLElement>("[data-full-window-toggle]")?.focus();
    };
    node.addEventListener("keydown", onKey);
    document.addEventListener("focusin", onFocusIn);
    return () => {
      node.removeEventListener("keydown", onKey);
      document.removeEventListener("focusin", onFocusIn);
      document.body.style.overflow = previous;
    };
  }, [open, onOpenChange]);

  return (
    <>
      <div ref={anchor} className={cn("flex min-h-0 min-w-0 flex-1 flex-col", className)} />
      {host ? createPortal(children, host) : children}
      {open
        ? createPortal(
            <div
              ref={layer}
              role="dialog"
              aria-modal="true"
              aria-label={title}
              data-full-window=""
              className="fixed inset-0 z-[70] flex flex-col bg-background p-6 max-[1199px]:p-4"
            >
              <div ref={body} className="flex min-h-0 flex-1 flex-col" />
            </div>,
            document.body
          )
        : null}
    </>
  );
}

export function FullWindowButton({
  t,
  open,
  onClick,
  className
}: {
  t: Translator;
  open: boolean;
  onClick: () => void;
  className?: string;
}) {
  const label = t(open ? "viz.fullWindow.exit" : "viz.fullWindow.enter");
  return (
    <Button
      type="button"
      variant="secondary"
      size="icon"
      aria-label={label}
      title={open ? `${label} (Esc)` : label}
      aria-expanded={open}
      data-full-window-toggle=""
      className={className}
      onClick={onClick}
    >
      {open ? <Minimize2 aria-hidden="true" /> : <Maximize2 aria-hidden="true" />}
    </Button>
  );
}
