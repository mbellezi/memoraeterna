import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject
} from "react";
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
 *     observer). The layer is a modal dialog for assistive technology named by `title` (the chart's
 *     headline): focus moves to the layer's own container (tabIndex -1) on open, Tab stays inside,
 *     and on close focus returns to the control that opened it; the page behind does not scroll;
 *     there is no transition, so none to turn off for reduced motion.
 *
 *   - The layer has a close button of its own, always present whatever the chart shows (loading,
 *     empty, failed): a chart that draws no stack still has its way out (V5). It sits in the app's
 *     z scale BELOW the dialogs, the command palette, the popovers and the toasts (z-40 and over),
 *     so a dialog opened from the chart, a menu or a toast is never behind it (V6).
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
  /**
   * The chart's own Esc (W2a): called first when Esc reaches the layer from a place the chart's
   * handlers do not see (the layer's container, its close button), and returns whether it undid
   * something. Esc closes the layer only when it did not: the first Esc undoes, the next closes.
   */
  onEscape?: () => boolean;
  /**
   * Whether closing gives the focus back to what opened the layer (W3). A close caused by going
   * somewhere else (a note opens) sets it false, so the layer does not steal the focus from there.
   */
  restoreFocus?: boolean;
  /** Where the focus goes on close when what opened the layer is gone (W2d): never `body`. */
  fallbackFocus?: RefObject<HTMLElement | null>;
}

const focusable =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** The layers the app stacks over the full window: a dialog, the command palette, a menu, a listbox, a popover. */
const overlayAbove =
  '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-radix-popper-content-wrapper]';

/** Puts the chart's host in `place` (the page or the layer) and returns the chart's toggle button. */
function moveHost(host: HTMLElement, open: boolean, place: HTMLElement | null) {
  host.className = open ? "flex h-full min-h-0 min-w-0 flex-col" : "contents";
  if (place && host.parentElement !== place) place.appendChild(host);
  return host.querySelector<HTMLElement>("[data-full-window-toggle]");
}

export function FullWindow({
  t,
  open,
  onOpenChange,
  title,
  children,
  className,
  onEscape,
  restoreFocus = true,
  fallbackFocus
}: FullWindowProps) {
  const anchor = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  // The chart's DOM lives in `host` (there is none while a server renders: no document).
  const [host] = useState<HTMLDivElement | null>(() =>
    typeof document === "undefined" ? null : document.createElement("div")
  );
  const opened = useRef(false);
  // What had the focus when the layer opened: it gets it back.
  const opener = useRef<HTMLElement | null>(null);
  // The latest of the caller's choices, read when the layer closes or Esc comes: no stale closure.
  // The parts of the page made inert while the layer is open: given back before the focus is.
  const inerted = useRef<Element[]>([]);
  const choices = useRef({ restoreFocus, fallbackFocus, onEscape });
  // Written before the layer's own layout effect below reads it (effects run in the order declared).
  useLayoutEffect(() => {
    choices.current = { restoreFocus, fallbackFocus, onEscape };
  });

  // It moves between the page and the layer, never re-created.
  useLayoutEffect(() => {
    if (!host) return;
    // Read before the chart's DOM moves: a node that moves drops its focus.
    const focused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const toggle = moveHost(host, open, open ? body.current : anchor.current);
    if (open) {
      if (!opened.current) {
        opener.current = focused && focused !== document.body ? focused : toggle;
        // The layer's own container takes the focus: nothing of the chart is announced before the dialog.
        layer.current?.focus();
      }
      opened.current = true;
    } else if (opened.current) {
      opened.current = false;
      for (const child of inerted.current) child.removeAttribute("inert");
      inerted.current = [];
      // What opened the layer, else the caller's stated fallback, else the toggle: never `body`. A
      // close that came from going elsewhere (W3) restores nothing.
      if (choices.current.restoreFocus) {
        const fallback = choices.current.fallbackFocus?.current;
        const back = opener.current?.isConnected
          ? opener.current
          : fallback?.isConnected
            ? fallback
            : toggle;
        back?.focus();
      }
      opener.current = null;
    }
  }, [open, host]);

  // Esc closes; Tab stays inside; the page behind does not scroll.
  useEffect(() => {
    if (!open) return undefined;
    const node = layer.current;
    if (!node) return undefined;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    // The rest of the app does not take the focus, a key or a click while the layer is open (W2c):
    // everything in the page but the layer is inert, and given back on close and on unmount.
    for (const child of [...document.body.children])
      if (child !== node && !child.contains(node) && !child.hasAttribute("inert")) {
        child.setAttribute("inert", "");
        inerted.current.push(child);
      }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        event.stopPropagation();
        // The chart undoes first (a chosen note, a pressed kind); the layer closes on the Esc after.
        if (choices.current.onEscape?.() !== true) onOpenChange(false);
        return;
      }
      if (event.key !== "Tab") return;
      const items = [...node.querySelectorAll<HTMLElement>(focusable)].filter(
        (item) => item.offsetParent !== null || item === document.activeElement
      );
      if (items.length === 0) return;
      const first = items[0]!;
      const last = items[items.length - 1]!;
      // From the layer's own container the way in is the first control, the way back the last (W2b).
      if (document.activeElement === node) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    // Focus that leaves the layer comes back, unless it went to a layer above it (a dialog, the
    // command palette, a menu opened from the chart): those are over the full window on purpose (V6).
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target;
      // A layer already taken out of the page (it is closing) pulls nothing back.
      if (!node.isConnected || !(target instanceof Element) || node.contains(target)) return;
      if (target.closest(overlayAbove)) return;
      node.focus();
    };
    node.addEventListener("keydown", onKey);
    document.addEventListener("focusin", onFocusIn);
    return () => {
      node.removeEventListener("keydown", onKey);
      document.removeEventListener("focusin", onFocusIn);
      document.body.style.overflow = previous;
      for (const child of inerted.current) child.removeAttribute("inert");
      inerted.current = [];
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
              tabIndex={-1}
              data-full-window=""
              className="fixed inset-0 z-30 flex flex-col bg-background p-6 outline-none max-[1199px]:p-4"
            >
              <div className="flex shrink-0 justify-end pb-3">
                <Button
                  type="button"
                  variant="secondary"
                  size="icon"
                  aria-label={t("viz.fullWindow.exit")}
                  title={`${t("viz.fullWindow.exit")} (Esc)`}
                  data-full-window-close=""
                  onClick={() => onOpenChange(false)}
                >
                  <Minimize2 aria-hidden="true" />
                </Button>
              </div>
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
