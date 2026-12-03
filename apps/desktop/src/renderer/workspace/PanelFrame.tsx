import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, Maximize2, Pin, X } from "lucide-react";
import type { ObjectKind } from "@app/domain";
import type { Translator } from "@app/i18n";

import { ObjectKindGlyph, objectKindTextClass } from "../components/ui/glyphs";
import { Tooltip } from "../components/ui/tooltip";
import { cn } from "../lib/cn";
import { PartLine } from "./destinations/fitted-lines";
import { ObjectLinkProvider, type ObjectOpen } from "./ObjectLink";
import { PathRibbon, type RibbonPlace } from "./PathRibbon";

/**
 * The frame of one panel of a stack (design record §5.4, §8, §9): the 40 px header with the kind
 * glyph and word, the per-panel history arrows, Foco, the pin and close; the body with the path
 * ribbon above an object page; and the four-state contract. The frame writes `data-surface` and
 * `data-state` from the state the panel reports (loading, empty, error, success), so the screens
 * check and the journeys read each panel from its own frame.
 */

export const panelStates = ["loading", "empty", "error", "success"] as const;
export type PanelLoadState = (typeof panelStates)[number];

/** How a panel draws: the top panel takes the rest of the stack, the previous one its compact form. */
export type PanelFrameMode = "full" | "compact";

export interface PanelFrameProps {
  t: Translator;
  /** The surface id the frame reports (`data-surface`): the panel's kind of surface. */
  surface: string;
  /** The panel's address; an object address shows the path ribbon. */
  address: string;
  /** The object kind for the glyph and colour; null for a view panel (search, ask, import). */
  kind: ObjectKind | null;
  /** The kind word ("Nota"). */
  kindLabel: string;
  /** The panel's title, for its accessible name (the page shows its own heading). */
  title: string;
  mode: PanelFrameMode;
  /** The top panel: raised, focused, and the only one with the arrows, Foco and the pin. */
  top: boolean;
  /** What the panel reports of its own load. */
  state: PanelLoadState;
  /** The panel is on screen (its destination shown); a hidden one listens to nothing. */
  active?: boolean;
  canBack: boolean;
  canForward: boolean;
  onBack: () => void;
  onForward: () => void;
  onClose: () => void;
  /** Makes this panel the top (a click on the previous panel's body or header). */
  onFocus?: () => void;
  focusMode?: boolean;
  onToggleFocusMode?: () => void;
  /** "Fixar no navegador"; absent until the navigator's pins land, so no control does nothing. */
  onPin?: () => void;
  /** The object is pinned: the pin is drawn pressed (`aria-pressed`, the accent fill). */
  pinned?: boolean;
  /** Opens an address beside this panel (a ribbon crumb). */
  onOpen: ObjectOpen;
  ribbonPlace?: RibbonPlace;
  onChoosePlace?: () => void;
  /** The body's scroll offset to restore when the panel is shown again. */
  scroll?: number;
  /** The body stopped scrolling at `top` px. */
  onScrollEnd?: (top: number) => void;
  children: ReactNode;
}

/** The controls a press on the previous panel reaches as itself, without making the panel the top. */
const panelControls =
  'a[href], button, input, select, textarea, summary, [role="button"], [role="link"], ' +
  '[role="option"], [role="treeitem"], [role="menuitem"], [role="tab"], [contenteditable="true"]';

/** The part of an element a press lands on that `closest` reads (a DOM element, or a test double). */
interface PressTarget {
  closest: (selector: string) => unknown;
}

const isPressTarget = (target: unknown): target is PressTarget =>
  typeof target === "object" &&
  target !== null &&
  typeof (target as Partial<PressTarget>).closest === "function";

/**
 * Whether a press on a panel that is not the top makes it the top. A press on one of its controls
 * (a list row, a link, its ×) does not: the control acts on mouseup, and making the panel the top
 * on mousedown would redraw it full width and move the control from under the pointer (§8 rule 5:
 * a click on the previous panel's own surface returns to it).
 */
export function pressFocusesPanel(target: unknown, frame: unknown): boolean {
  if (!isPressTarget(target)) return true;
  const control = target.closest(panelControls);
  if (control === null || control === undefined || control === frame) return true;
  return false;
}

/**
 * Whether the page's heading has slid under the sticky ribbon (or the body's top edge when there is
 * no ribbon): its bottom is at or above the ribbon's bottom. No heading, nothing gone.
 */
export function headingScrolledAway(
  heading: Pick<DOMRect, "bottom"> | null,
  edge: Pick<DOMRect, "bottom">
): boolean {
  return heading !== null && heading.bottom <= edge.bottom;
}

/**
 * What a page puts on its heading (`data-header-context`) for the header to name the object by
 * once the heading has scrolled away: the work a part belongs to ("<paper> › <part>"), so the
 * header names what the tree marks.
 */
export const headerContextAttribute = "data-header-context";

/** A panel as its frame last saw it: whether it was the top, and at which address. */
export interface PanelShown {
  top: boolean;
  address: string;
}

/**
 * Whether the frame that takes focus as the top draws its ring: only when the same panel, at the
 * same address, was shown and not the top before (focus moved to it from another panel). A panel
 * that opens, or whose address changed, takes focus quietly: its raised sheet already marks it.
 */
export function ringsOnFocus(previous: PanelShown | null, next: PanelShown): boolean {
  return previous !== null && !previous.top && next.top && previous.address === next.address;
}

/**
 * The panel's focus ring (design record 4.8: 2 px accent, inset): only on keyboard focus
 * (`:focus-visible`) of a frame that `ringsOnFocus` marked, as an outline, so the top panel's
 * sheet shadow stays. The frame's base `outline-none` sets the outline style to none, and
 * `outline-2` keeps whatever style is set: the ring names its style (`outline-solid`) or it never
 * draws. A frame is an area: styles.css draws no ring on one since 2026-12-03 (the owner's ruling),
 * so this ring stays unseen unless that ruling is reversed.
 */
export const panelFocusRing = cn(
  "data-[focus-ring]:focus-visible:outline-2 data-[focus-ring]:focus-visible:outline-solid",
  "data-[focus-ring]:focus-visible:outline-offset-[-2px] data-[focus-ring]:focus-visible:outline-accent"
);

const iconButtonBase = cn(
  "inline-grid size-7 shrink-0 place-items-center rounded-md transition-colors",
  "focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent",
  "[&>svg]:size-4"
);
const iconButtonIdle = "text-secondary-foreground hover:bg-surface-hover hover:text-foreground";
const iconButton = cn(iconButtonBase, iconButtonIdle);
/** The pressed pin: the accent colour and its soft fill (the idle colours are not on it). */
const iconButtonPressed = cn(iconButtonBase, "bg-accent-soft text-accent hover:bg-accent-soft");

export function PanelFrame({
  t,
  surface,
  address,
  kind,
  kindLabel,
  title,
  mode,
  top,
  state,
  active = true,
  canBack,
  canForward,
  onBack,
  onForward,
  onClose,
  onFocus,
  focusMode = false,
  onToggleFocusMode,
  onPin,
  pinned = false,
  onOpen,
  ribbonPlace,
  onChoosePlace,
  scroll,
  onScrollEnd,
  children
}: PanelFrameProps) {
  const body = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLElement>(null);
  const compact = mode === "compact";
  const objectPanel = kind !== null && address.startsWith(`memora://${kind}/`);
  // A panel whose object failed says so once, in its body: the ribbon's own failure line is for a
  // place that fails while the object reads. An object that is gone has no place to show.
  const ribbon = objectPanel && state !== "error" && state !== "empty";
  // The ribbon draws an edge under it only while content slides beneath it.
  const [scrolled, setScrolled] = useState(false);
  // Once the page's heading has slid under the ribbon, the header names the object beside its kind
  // ("Fonte · Complete streets…"): a page scrolled or landed on a passage still says what is open.
  const [headingGone, setHeadingGone] = useState(false);
  // The work the object is a part of, as its heading names it: the header says "<work> › <title>".
  const [headerContext, setHeaderContext] = useState<string | null>(null);
  // Another object starts with its own heading in view, even one shown before (A, B, then A again
  // with no scroll between): the state is reset when the address changes, during the render.
  const [measuredAt, setMeasuredAt] = useState(address);
  if (measuredAt !== address) {
    setMeasuredAt(address);
    setHeadingGone(false);
    setHeaderContext(null);
  }
  const ribbonBox = useRef<HTMLDivElement>(null);

  // The body's scroll comes back where it was when the panel is shown again.
  useEffect(() => {
    const node = body.current;
    if (node && active && scroll !== undefined && Math.abs(node.scrollTop - scroll) > 1)
      node.scrollTop = scroll;
    // Only on being shown: a scroll the person makes is not undone.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, mode]);
  useEffect(() => {
    const node = body.current;
    if (!node || !onScrollEnd) return undefined;
    const end = () => onScrollEnd(Math.round(node.scrollTop));
    node.addEventListener("scrollend", end);
    return () => node.removeEventListener("scrollend", end);
  }, [onScrollEnd]);

  // The top panel holds keyboard focus when it becomes the top. Its frame is ringed only when the
  // person moved there from another panel (Ctrl-Tab), never when it opened.
  const shown = useRef<PanelShown | null>(null);
  useEffect(() => {
    const previous = shown.current;
    shown.current = { top, address };
    if (!top || !active) return;
    const node = frame.current;
    if (!node || node.contains(document.activeElement)) return;
    node.toggleAttribute("data-focus-ring", ringsOnFocus(previous, { top, address }));
    node.focus({ preventScroll: true });
  }, [top, active, address]);

  return (
    <section
      ref={frame}
      tabIndex={-1}
      // The name is the kind and the title as words: the header's visible "·" is decoration.
      aria-label={`${kindLabel}: ${title}`}
      data-surface={surface}
      data-state={state}
      data-panel-mode={mode}
      data-panel-top={top ? "" : undefined}
      onMouseDown={
        !top && onFocus
          ? (event) => {
              if (event.button === 0 && pressFocusesPanel(event.target, event.currentTarget))
                onFocus();
            }
          : undefined
      }
      className={cn(
        "flex h-full min-h-0 w-full min-w-0 flex-col bg-surface outline-none",
        panelFocusRing,
        top ? "relative z-[1] shadow-[var(--shadow-sheet)]" : "border-r border-border"
      )}
    >
      <header className="flex h-10 flex-none items-center gap-1 border-b border-border pr-2 pl-3">
        <span className="mr-1 inline-flex min-w-0 items-center gap-2 text-sm font-medium whitespace-nowrap text-secondary-foreground">
          {kind ? (
            <ObjectKindGlyph kind={kind} size={16} className={objectKindTextClass[kind]} />
          ) : null}
          <span>{kindLabel}</span>
          {headingGone && headerContext ? (
            // A part names its work first; the work is cut at a word, and goes when it must, before
            // a word of the part's name is (`partLines`, gate U2 11-18).
            <span
              aria-hidden="true"
              data-header-title=""
              title={`${headerContext} › ${title}`}
              className="flex min-w-0 font-normal text-foreground before:flex-none before:pr-1 before:text-muted-foreground before:content-['·']"
            >
              <PartLine label={`${headerContext} › ${title}`} />
            </span>
          ) : headingGone ? (
            // The frame's own name carries the title for a screen reader; this is for the eye.
            <span
              aria-hidden="true"
              data-header-title=""
              title={title}
              className="min-w-0 truncate font-normal text-foreground before:text-muted-foreground before:content-['·_']"
            >
              {title}
            </span>
          ) : null}
        </span>
        {top && canBack ? (
          <Tooltip label={t("panelFrame.back")} shortcut="⌘[">
            <button
              type="button"
              aria-label={t("panelFrame.back")}
              className={iconButton}
              onClick={onBack}
            >
              <ChevronLeft aria-hidden="true" />
            </button>
          </Tooltip>
        ) : null}
        {top && canForward ? (
          <Tooltip label={t("panelFrame.forward")} shortcut="⌘]">
            <button
              type="button"
              aria-label={t("panelFrame.forward")}
              className={iconButton}
              onClick={onForward}
            >
              <ChevronRight aria-hidden="true" />
            </button>
          </Tooltip>
        ) : null}
        <span className="flex-1" />
        {top && onToggleFocusMode ? (
          focusMode ? (
            <button
              type="button"
              aria-pressed="true"
              onClick={onToggleFocusMode}
              className={cn(
                "inline-flex h-7 shrink-0 items-center gap-2 rounded-md bg-surface-selected px-2 text-sm font-medium text-foreground",
                "shadow-[inset_0_0_0_1px_var(--accent)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              )}
            >
              <Maximize2 aria-hidden="true" className="size-3.5" />
              {t("panelFrame.focusOn")}
            </button>
          ) : (
            <Tooltip label={t("panelFrame.focus")} shortcut="⌘⇧F">
              <button
                type="button"
                aria-pressed="false"
                onClick={onToggleFocusMode}
                className={cn(
                  iconButton,
                  "w-auto grid-flow-col gap-1.5 px-2 text-sm font-medium [&>svg]:size-3.5"
                )}
              >
                <Maximize2 aria-hidden="true" />
                {t("panelFrame.focus")}
              </button>
            </Tooltip>
          )
        ) : null}
        {top && onPin ? (
          <Tooltip label={t("panelFrame.pin")} shortcut="⌘D">
            <button
              type="button"
              aria-label={t("panelFrame.pin")}
              aria-pressed={pinned}
              className={pinned ? iconButtonPressed : iconButton}
              onClick={onPin}
            >
              <Pin aria-hidden="true" className={cn(pinned && "fill-current")} />
            </button>
          </Tooltip>
        ) : null}
        <Tooltip label={t("panelFrame.close")} {...(top ? { shortcut: "⌘W" } : {})}>
          <button
            type="button"
            aria-label={t("panelFrame.close")}
            className={iconButton}
            onClick={onClose}
          >
            <X aria-hidden="true" />
          </button>
        </Tooltip>
      </header>
      <div
        ref={body}
        data-panel-body=""
        onScroll={(event) => {
          const node = event.currentTarget;
          setScrolled(node.scrollTop > 0);
          const heading = node.querySelector("h1");
          const gone =
            objectPanel &&
            headingScrolledAway(
              heading?.getBoundingClientRect() ?? null,
              (ribbonBox.current ?? node).getBoundingClientRect()
            );
          setHeadingGone(gone);
          setHeaderContext(gone ? heading?.getAttribute(headerContextAttribute) || null : null);
        }}
        className={cn(
          // `relative`: an absolutely positioned node of the page (a screen-reader-only label) is
          // held by the body's own scroll area and never lengthens the window.
          "relative min-h-0 flex-1 overflow-auto",
          compact ? "px-4 pb-8" : "px-(--top-pl) pb-12",
          // The ribbon holds the body's top padding itself, so its opaque box starts at the edge of
          // the scroll area and no text shows above it.
          !ribbon && (compact ? "pt-4" : "pt-5")
        )}
      >
        {ribbon ? (
          <div
            ref={ribbonBox}
            data-ribbon-stuck={scrolled ? "" : undefined}
            className={cn(
              // Full bleed (P5): the ribbon's ground takes back the body's side padding, so the band
              // a scrolled page slides under spans the panel's whole width, over the main column
              // and any margin column alike, at every width.
              "sticky top-0 z-[1] bg-surface",
              compact ? "-mx-4 px-4 pt-4" : "-mx-(--top-pl) px-(--top-pl) pt-5",
              // While the page slides beneath it, the ribbon's ground reaches 8 px below its line
              // of text, and its edge is drawn there (T241 round 2, D3): what scrolls under it is
              // cut on that ground, never right under the crumbs. At rest it takes no room.
              scrolled &&
                "after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-2 after:bg-surface after:[box-shadow:0_1px_0_0_var(--border-subtle)] after:content-['']"
            )}
          >
            <PathRibbon
              t={t}
              address={address}
              compact={compact}
              active={active}
              onOpen={onOpen}
              {...(ribbonPlace ? { place: ribbonPlace } : {})}
              {...(onChoosePlace ? { onChoosePlace } : {})}
            />
          </div>
        ) : null}
        {/* The links inside the page (a Markdown `memora://` link) open beside this panel. */}
        <ObjectLinkProvider t={t} onOpen={onOpen}>
          {children}
        </ObjectLinkProvider>
      </div>
    </section>
  );
}
