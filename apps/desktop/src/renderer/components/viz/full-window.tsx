import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject
} from "react";
import { createPortal, flushSync } from "react-dom";
import { Maximize2, Minimize2 } from "lucide-react";
import type { Translator } from "@app/i18n";

import { cn } from "../../lib/cn";
import { holdPage, insideOpenLayer, isInsideLayer, pageStaysActive } from "../../lib/page-layers";
import { Button } from "../ui/button";
import { Kbd } from "../ui/kbd";

/**
 * The full-window layer of a chart (F6 T214 round 2 and FULLW, the owner's rule: every graph window has
 * an icon to fill the window and a way back by an icon or Esc). Parts, used together:
 *
 *   - `FullWindowButton`: the maximize glyph, at rest, at the top right corner of the chart's outer
 *     card (`fullWindowCorner`; the small dial's at the right end of its links row), so it is in the
 *     same place on every graph. `useFullWindow` keeps the state; its `corner` says when to draw it.
 *   - `FullWindow`: wraps the chart (its frame, controls, "Como ler" and readout, all of it as one
 *     `children`). Closed it renders them in place; open it lays them over the APP WINDOW (a fixed
 *     layer in the document, never the OS full screen, no new window, no Electron API). The chart is
 *     not mounted again: its DOM is moved into the layer, so its state, its selection and its renderer
 *     carry over both ways, and it lays out again for the larger frame (its own resize observer; the
 *     layer's body hands its whole height down). The layer is a modal dialog for assistive technology
 *     named by `title`; on open the focus lands on the chart's own first control (`data-full-window-first`
 *     marks its main stop), never on the exit; Tab stays inside, through the toasts' buttons after the
 *     layer's own; on close focus returns to what opened it; the page behind does not scroll; there is
 *     no transition, so none to turn off for reduced motion.
 *   - The layer's ONE exit is its own, at the window's top right, in every state of the chart (loading,
 *     empty, failed): the icon, the words and the Esc key. The chart's corner button is not drawn in it.
 *     The layer sits in the app's z scale BELOW the dialogs, the command palette, the popovers and the
 *     toasts (z-40 and over), so a dialog opened from the chart, a menu or a toast is never behind it.
 *   - Over the layer the app's toasts stay usable (the toast viewport is a child of the page that the
 *     page registry leaves out of what it makes inert), and the activity drawer is closed when a layer
 *     opens and cannot be opened while one stands (`lib/page-layers.ts`). Two layers at once share one
 *     counted registry: the app stays inert until the last one closes, whatever the order, and the
 *     hold is taken once per opening, never again by a re-render of the chart's surface.
 *
 * Esc: what happens in the layer never reaches a handler of the page beneath it. The chart's own
 * handlers run first and consume the key when they have something to undo (a chosen mark, a filter);
 * otherwise the layer asks the chart (`onEscape`), and closes when it undid nothing. The first Esc
 * undoes, the next closes. An Esc with the focus on a toast or on the body after one went is the
 * layer's too.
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

/** Whether an overlay of the app (a dialog, the command palette, a menu) is open over `layer`. */
const overlayOpenAbove = (layer: HTMLElement) =>
  [...document.querySelectorAll<HTMLElement>(overlayAbove)].some(
    (item) => !layer.contains(item) && item.closest("[data-full-window]") === null
  );

const isVisible = (item: HTMLElement) =>
  item.offsetParent !== null || item === document.activeElement;

/**
 * Where the focus lands when a layer opens: the chart's own first control (`data-full-window-first`
 * marks the chart's main stop, its drawing), else the first control in the chart, never the exit.
 */
function firstControl(body: HTMLElement): HTMLElement | null {
  const marked = body.querySelector<HTMLElement>("[data-full-window-first]");
  const inside = marked?.matches(focusable)
    ? marked
    : marked?.querySelector<HTMLElement>(focusable);
  // A scroller that takes the focus only while it scrolls (`data-readout-scroll`) is not a first control.
  const controls = [...body.querySelectorAll<HTMLElement>(focusable)].filter(
    (item) => isVisible(item) && !item.hasAttribute("data-readout-scroll")
  );
  return inside ?? controls[0] ?? null;
}

/** The toasts' buttons (a dismiss, an action): the layer's tab order goes through them after its own. */
const toastItems = () =>
  [...document.querySelectorAll<HTMLElement>(`${pageStaysActive} :is(${focusable})`)].filter(
    isVisible
  );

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
  // Stops the wait for a chart's late first control (a function: an observer, a timer, a listener).
  const watching = useRef<(() => void) | null>(null);
  // What had the focus when the layer opened: it gets it back.
  const opener = useRef<HTMLElement | null>(null);
  // The latest of the caller's choices, read when the layer closes or Esc comes: no stale closure.
  // The page's hold while the layer is open (inert app, scroll lock): given back before the focus is.
  const hold = useRef<(() => void) | null>(null);
  const choices = useRef({ restoreFocus, fallbackFocus, onEscape, onOpenChange });
  // Written before the layer's own layout effect below reads it (effects run in the order declared).
  useLayoutEffect(() => {
    choices.current = { restoreFocus, fallbackFocus, onEscape, onOpenChange };
  });
  // Esc inside the layer, seen through the React tree (the chart's handlers ran first, deeper down):
  // handled or closed here and never passed on, so a handler of the page beneath (a context panel's
  // overlay) does not see it. A dialog opened from the chart is outside the layer's DOM and is left alone.
  const onLayerKey = useCallback((event: ReactKeyboardEvent) => {
    if (event.key !== "Escape" || !opened.current || !isInsideLayer(event.target as Node)) return;
    event.stopPropagation();
    if (event.defaultPrevented) return;
    event.preventDefault();
    if (choices.current.onEscape?.() !== true) choices.current.onOpenChange(false);
  }, []);

  // It moves between the page and the layer, never re-created.
  useLayoutEffect(() => {
    if (!host) return;
    // Read before the chart's DOM moves: a node that moves drops its focus.
    const focused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const toggle = moveHost(host, open, open ? body.current : anchor.current);
    if (open) {
      if (!opened.current) {
        opener.current = focused && focused !== document.body ? focused : toggle;
        // The chart's own first control takes the focus, not the exit (the layer's container when the
        // chart has none, a loading or empty state): the dialog is announced, then the chart.
        (body.current ? firstControl(body.current) : null)?.focus();
        if (
          document.activeElement !== layer.current &&
          !layer.current?.contains(document.activeElement)
        )
          layer.current?.focus();
        // A chart that draws its first control a moment later (a dial measuring its text) gets the
        // focus when it appears, if the person has not moved it on: the wait ends at the first focus
        // move, after two seconds, or when the layer closes.
        if (document.activeElement === layer.current && body.current) {
          const watch = new MutationObserver(() => {
            const first = body.current ? firstControl(body.current) : null;
            if (!first) return;
            first.focus();
            stop();
          });
          const stop = () => {
            watch.disconnect();
            clearTimeout(timer);
            document.removeEventListener("focusin", stop);
            watching.current = null;
          };
          const timer = setTimeout(stop, 2000);
          watch.observe(body.current, { childList: true, subtree: true });
          document.addEventListener("focusin", stop);
          watching.current = stop;
        }
      }
      opened.current = true;
    } else if (opened.current) {
      opened.current = false;
      watching.current?.();
      hold.current?.();
      hold.current = null;
      // What opened the layer, else the chart's own toggle, else the caller's stated fallback: never `body`. A
      // close that came from going elsewhere (W3) restores nothing.
      if (choices.current.restoreFocus) {
        const fallback = choices.current.fallbackFocus?.current;
        const back = opener.current?.isConnected
          ? opener.current
          : toggle?.isConnected
            ? toggle
            : fallback?.isConnected
              ? fallback
              : null;
        back?.focus();
        // The chart may take what had the focus away a moment later (a toggle that goes with a chart
        // being read again): then the focus goes to the stated fallback, never to `body`.
        requestAnimationFrame(() => {
          const lost = !document.activeElement || document.activeElement === document.body;
          if (lost && fallback?.isConnected) fallback.focus();
        });
      }
      opener.current = null;
    }
  }, [open, host]);

  // Unmounted while open (the chart's lens was put away or started over): the page is given back and
  // the focus goes to the stated fallback, never to `body` (the opener went with the lens).
  useLayoutEffect(
    () => () => {
      if (!opened.current) return;
      opened.current = false;
      watching.current?.();
      hold.current?.();
      hold.current = null;
      const fallback = choices.current.fallbackFocus?.current;
      if (choices.current.restoreFocus && fallback?.isConnected) fallback.focus();
    },
    []
  );

  // Esc closes; Tab stays inside; the page behind does not scroll.
  useEffect(() => {
    if (!open) return undefined;
    const node = layer.current;
    if (!node) return undefined;
    // The rest of the app does not take the focus, a key or a click while the layer is open (W2c):
    // everything in the page but the layer (and the toasts) is inert, and given back on close and on
    // unmount. The registry is shared and counted: with two layers open, the app stays inert until
    // the last one closes (G2).
    hold.current = holdPage(node);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        event.stopPropagation();
        // The chart undoes first (a chosen note, a pressed kind); the layer closes on the Esc after.
        if (choices.current.onEscape?.() !== true) choices.current.onOpenChange(false);
        return;
      }
      if (event.key !== "Tab") return;
      const items = [...node.querySelectorAll<HTMLElement>(focusable)].filter(isVisible);
      const toasts = toastItems();
      // The tab order is the layer's controls, then the toasts', then round again: a toast that
      // appears over the layer is reachable without leaving the trap for good.
      const ring = [...items, ...toasts];
      if (ring.length === 0) return;
      const first = ring[0]!;
      const last = ring[ring.length - 1]!;
      const active = document.activeElement;
      // From the layer's own container the way in is the first control, the way back the last (W2b).
      if (active === node) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && active === items[0]) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === items.at(-1) && toasts.length > 0) {
        event.preventDefault();
        toasts[0]!.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };
    // Keys that come from outside the layer on purpose: a focused toast (its buttons are in the tab
    // order), or the body after a focused toast was dismissed. Esc closes from there; Tab goes round.
    const onOutsideKey = (event: KeyboardEvent) => {
      const target = event.target;
      if (!(target instanceof Element) || node.contains(target) || event.defaultPrevented) return;
      const inToasts = target.closest(pageStaysActive) !== null;
      const lost = target === document.body || target === document.documentElement;
      if (!inToasts && !lost) return;
      // A dialog, the command palette or a menu stands over the layer (V6): Esc is that overlay's,
      // even when the focus fell to the body, so the layer neither closes nor consumes the key.
      if (event.key === "Escape" && overlayOpenAbove(node)) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        if (choices.current.onEscape?.() !== true) choices.current.onOpenChange(false);
        return;
      }
      if (event.key !== "Tab") return;
      const items = [...node.querySelectorAll<HTMLElement>(focusable)].filter(isVisible);
      const toasts = toastItems();
      if (items.length === 0) return;
      if (lost) {
        event.preventDefault();
        (event.shiftKey ? items.at(-1)! : items[0]!).focus();
        return;
      }
      const at = toasts.indexOf(target as HTMLElement);
      if (event.shiftKey && at === 0) {
        event.preventDefault();
        items.at(-1)!.focus();
      } else if (!event.shiftKey && at === toasts.length - 1) {
        event.preventDefault();
        items[0]!.focus();
      }
    };
    // Focus that leaves the layer comes back, unless it went to a layer above it (a dialog, the
    // command palette, a menu opened from the chart): those are over the full window on purpose (V6).
    // What had the focus in the layer last, and the wait for a focused toast to go (V3): a toast
    // dismissed, or gone by itself, leaves the focus on the body, and the chart's keys would be dead.
    let lastInside: HTMLElement | null = null;
    let toastGone: MutationObserver | null = null;
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target;
      toastGone?.disconnect();
      toastGone = null;
      // A layer already taken out of the page, or being closed by its unmount, pulls nothing back.
      if (!opened.current || !node.isConnected || !(target instanceof Element)) return;
      if (node.contains(target)) {
        if (target instanceof HTMLElement && target !== node) lastInside = target;
        return;
      }
      if (target.closest(overlayAbove)) return;
      // A toast is reachable by Tab (its keys are handled above): the focus may rest on it.
      if (target.closest(pageStaysActive)) {
        toastGone = new MutationObserver(() => {
          if (target.isConnected) return;
          toastGone?.disconnect();
          toastGone = null;
          const lost = !document.activeElement || document.activeElement === document.body;
          if (!lost || !opened.current) return;
          const back = lastInside?.isConnected ? lastInside : null;
          (back ?? (body.current ? firstControl(body.current) : null) ?? node).focus();
        });
        toastGone.observe(document.body, { childList: true, subtree: true });
        return;
      }
      // Another layer's own focus is its trap's to keep, not this one's to pull back.
      if (insideOpenLayer(target)) return;
      node.focus();
    };
    node.addEventListener("keydown", onKey);
    // Capture: Esc and Tab from a toast or the body reach the layer before any handler of the page.
    document.addEventListener("keydown", onOutsideKey, true);
    document.addEventListener("focusin", onFocusIn);
    return () => {
      node.removeEventListener("keydown", onKey);
      document.removeEventListener("keydown", onOutsideKey, true);
      document.removeEventListener("focusin", onFocusIn);
      toastGone?.disconnect();
      hold.current?.();
      hold.current = null;
    };
    // Once per opening and per closing: the callbacks are read from `choices`, so a re-render of the
    // chart's surface never releases and takes the page again (a dialog opened over the layer would be
    // made inert by the second hold).
  }, [open]);

  return (
    <>
      <div
        ref={anchor}
        className={cn("flex min-h-0 min-w-0 flex-1 flex-col", className)}
        onKeyDown={onLayerKey}
      >
        {host ? createPortal(children, host) : null}
      </div>
      {host ? null : children}
      {open
        ? createPortal(
            <div
              ref={layer}
              role="dialog"
              aria-modal="true"
              aria-label={title}
              tabIndex={-1}
              data-full-window=""
              className="fixed inset-0 z-30 flex flex-col overflow-y-auto overscroll-contain bg-background px-6 pb-6 outline-none max-[1199px]:px-4 max-[1199px]:pb-4"
            >
              {/* Sticky at the window's top right: whatever scrolls in the layer (the layer as a
                  whole, the dial's at 960), the exit stays in view. */}
              <div
                data-full-window-header=""
                className="sticky top-0 z-10 flex shrink-0 justify-end bg-background pb-3 pt-6 max-[1199px]:pt-4"
              >
                {/* The one exit, whatever the chart shows (loading, empty, failed): the icon, the words
                    and the key. The chart's own corner button is not drawn in here. */}
                <Button
                  type="button"
                  variant="secondary"
                  aria-label={t("viz.fullWindow.exit")}
                  aria-keyshortcuts="Escape"
                  data-full-window-close=""
                  size="compact"
                  className="focus-ring gap-2"
                  onClick={() => choices.current.onOpenChange(false)}
                >
                  <Minimize2 aria-hidden="true" />
                  <span>{t("viz.fullWindow.exit")}</span>
                  <Kbd aria-hidden="true">Esc</Kbd>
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
      className={cn("focus-ring", className)}
      onClick={onClick}
    >
      {open ? <Minimize2 aria-hidden="true" /> : <Maximize2 aria-hidden="true" />}
    </Button>
  );
}

/** The corner every graph keeps its button in: the top right of the chart's frame, 8 px in. */
export const fullWindowCorner = "absolute right-2 top-2 z-10";

/**
 * What `useFullWindow` hands a chart: its state, the button's and the layer's props, the way out. The
 * chart's root (`tabIndex={-1}`, a ref of its own) is the layer's `fallbackFocus`: where the focus goes
 * when what opened the layer is gone.
 */
export interface FullWindowControl {
  /** Whether the layer is open now. */
  open: boolean;
  /** Whether the chart is on screen. */
  live: boolean;
  /** Whether the chart's corner button is drawn: the chart is on screen at rest. In the layer the layer's own exit is the only one. */
  corner: boolean;
  /** Props of `FullWindowButton`. */
  button: { open: boolean; onClick: () => void };
  /** Props of `FullWindow` (the caller adds `t`, `title`, `onEscape` and its children). */
  layer: Required<Pick<FullWindowProps, "open" | "onOpenChange" | "restoreFocus">>;
  /**
   * Wraps a navigation that leaves the chart (a note opens, the lens changes, the Map opens): the
   * layer closes first, at once, and restores no focus, so the page that opens keeps it (W3).
   */
  leave: <Args extends unknown[]>(go: (...args: Args) => void) => (...args: Args) => void;
}

/**
 * What a chart is doing, as far as its layer is concerned: on screen (`ready`), being read again
 * (`loading`: the layer stays and shows the chart's own loading state), or not a chart now (`gone`:
 * empty, failed, the table alone, a lens put away).
 */
export type FullWindowChart = "ready" | "loading" | "gone";

/** A chart's status (loading, empty, error, ready or success) as its layer sees it; `shown` false is never a chart. */
export function chartPhase(status: string, shown = true): FullWindowChart {
  if (!shown) return "gone";
  return status === "ready" || status === "success"
    ? "ready"
    : status === "loading"
      ? "loading"
      : "gone";
}

/**
 * The state every graph surface keeps for its full window (FULLW). A chart that is `gone`, or a
 * `scope` that changed since the layer opened, ends the layer and the focus goes to the stated
 * fallback (never `body`); it stays closed when the chart comes back. A re-read of the same scope
 * (`loading`) keeps the layer open. The handlers are stable: a re-render of the surface never changes
 * them.
 */
export function useFullWindow(chart: FullWindowChart, scope = ""): FullWindowControl {
  // The scope the layer was opened in, or null while it is closed.
  const [openedIn, setOpenedIn] = useState<string | null>(null);
  // Going anywhere else closes the layer first, so the page that opens is the one in view (V6).
  const [leaving, setLeaving] = useState(false);
  if (openedIn !== null && (chart === "gone" || openedIn !== scope)) {
    setOpenedIn(null);
    setLeaving(false);
  }
  const open = openedIn !== null;
  const latest = useRef({ open, scope });
  useLayoutEffect(() => {
    latest.current = { open, scope };
  });
  const onOpenChange = useCallback((next: boolean) => {
    if (next) setLeaving(false);
    setOpenedIn(next ? latest.current.scope : null);
  }, []);
  const onClick = useCallback(() => {
    setLeaving(false);
    setOpenedIn(latest.current.open ? null : latest.current.scope);
  }, []);
  const leave = useCallback(
    <Args extends unknown[]>(go: (...args: Args) => void) =>
      (...args: Args) => {
        // Closed for good and at once, before the navigation runs: the layer's focus trap must not
        // pull the focus back from the page that opens, and it restores nothing over it.
        if (latest.current.open)
          flushSync(() => {
            setLeaving(true);
            setOpenedIn(null);
          });
        go(...args);
      },
    []
  );
  return {
    open,
    live: chart === "ready",
    corner: chart === "ready" && !open,
    button: { open, onClick },
    layer: { open, onOpenChange, restoreFocus: !leaving },
    leave
  };
}
