/**
 * The page-overflow check of the screens harness (F6 card OVF, "no lens outgrows its page"): after a
 * surface has settled, the page records how big its page is and how big its content is, and the
 * capture fails when the content is larger than the page by more than a pixel in either axis.
 *
 * Why it exists: a surface that outgrows its page scrolls, and a capture taken while the system
 * draws overlay scrollbars hides that (the bar is invisible and takes no width). The harness now
 * draws no scrollbar at all (`harnessScrollbarCss`), so the overflow has to be read as numbers.
 *
 * "The page" is read at three places, because the document itself never scrolls in the harness
 * (the stand clips it) and the real scroller of a screen is its own root:
 *   - `document`: `document.scrollingElement`, the page the stand sits in;
 *   - `stand`: the harness's window-sized box around the surface (it clips or scrolls what is larger);
 *   - `frame`: the surface's own root element (`[data-surface]`), where a destination's page scrolls.
 */

/**
 * The ONE scrollbar mode of every capture: no scrollbar, so no layout width is taken by one.
 *
 * macOS draws classic bars (the app's `scrollbar-width: thin` is 11 px wide) when the Mac is set to
 * "always show scroll bars" or has a mouse, and overlay bars (0 px) otherwise, and no Chromium
 * switch changes that on macOS (`OverlayScrollbar`, `force-overlay-scrollbars` and the others
 * measured 11 px under "Always"). A stylesheet is the one thing the system cannot override:
 * `scrollbar-width: none` with `!important` on every element, placed after the app's own CSS, gives
 * a 0 px gutter under every setting. A capture therefore lays out as an overlay-scrollbar Mac does,
 * and every page reads the gutter back (`rendered.scrollbarGutterPx`, must be 0) so a capture that
 * did not get the stylesheet fails instead of differing by 11 px.
 */
export const harnessScrollbarCss =
  "*,*::before,*::after{scrollbar-width:none!important}" +
  "::-webkit-scrollbar{display:none!important;width:0!important;height:0!important}";

/** One place's box: what it shows (`client*`) against what it holds (`scroll*`), in CSS pixels. */
export interface OverflowBox {
  scrollHeight: number;
  clientHeight: number;
  scrollWidth: number;
  clientWidth: number;
}

/** The page's own reading, taken in the document after the surface settled. */
export interface PageOverflowReading {
  document: OverflowBox;
  stand: OverflowBox | null;
  /** The surface's root element; null when the page has none. */
  frame: OverflowBox | null;
  /**
   * The element that reaches furthest past each place on an axis (not counting what a nearer
   * scroller already clips), as `tag.class (px past)`, so a failure names what to bound. Optional:
   * a reading without it still judges.
   */
  culprits?: Partial<Record<`${OverflowPlace}.${"x" | "y"}`, string>>;
}

/** A surface may outgrow its page by this much (a rounding step), never more. */
export const overflowTolerancePx = 1;

/**
 * The surfaces that are designed to scroll as a page, each with the reason it may. An entry is
 * added only for a surface whose design says its page scrolls, never to hide a surface that outgrows
 * its window by mistake; the app's own screens never qualify (the shell bounds them and each
 * scrolls inside itself). Today that means the specimen sheets: pages the design system draws to
 * show many components or states at once, read top to bottom by a person checking the tokens, that
 * no window of the app ever shows. Keys are surface ids.
 */
export const scrollingPages: Readonly<Record<string, string>> = {
  primitives:
    "The design-system specimen sheet: every first-party primitive of components/ui in its states on one page, a developer reference taller than any window and read top to bottom; no window of the app shows it.",
  "primitives-forms":
    "The forms gallery of the design system: the select, field and feedback primitives in each state on one page, a developer reference taller than a window and read top to bottom; not a screen of the app.",
  "viz-primitives":
    "The visualization specimen sheet: the chart frame in four states, the LabelBoard's debug overlay at density, the scales and the headline templates stacked on one page, a developer reference far taller than a window; not a screen of the app."
};

export type OverflowPlace = "document" | "stand" | "frame";

export interface PageOverflowVerdict {
  reading: PageOverflowReading;
  /** The most the content exceeds the page by, per axis, over the three places (never below 0). */
  overflowPx: { x: number; y: number };
  /** The place that exceeds the most on each axis, or null when none does. */
  worst: { x: OverflowPlace | null; y: OverflowPlace | null };
  /** The registered reason when the surface is allowed to scroll as a page, else null. */
  allowedBy: string | null;
  /** True when the page fits (within the tolerance) or the surface is registered as a scrolling page. */
  ok: boolean;
  /** One sentence per axis that overflows past the tolerance; empty when it fits. */
  reasons: string[];
}

const places: readonly OverflowPlace[] = ["document", "stand", "frame"];

const excess = (box: OverflowBox | null): { x: number; y: number } =>
  box === null
    ? { x: 0, y: 0 }
    : {
        x: Math.max(0, box.scrollWidth - box.clientWidth),
        y: Math.max(0, box.scrollHeight - box.clientHeight)
      };

/**
 * Judges one reading. Overflowing by the tolerance or less passes; by more fails, unless the
 * surface is in `allowlist` (it then passes, and the verdict says why so the run reports it).
 */
export function judgePageOverflow(
  surface: string,
  reading: PageOverflowReading,
  allowlist: Readonly<Record<string, string>> = scrollingPages,
  tolerancePx: number = overflowTolerancePx
): PageOverflowVerdict {
  const overflowPx = { x: 0, y: 0 };
  const worst: PageOverflowVerdict["worst"] = { x: null, y: null };
  for (const place of places) {
    const found = excess(reading[place]);
    if (found.x > overflowPx.x) {
      overflowPx.x = found.x;
      worst.x = place;
    }
    if (found.y > overflowPx.y) {
      overflowPx.y = found.y;
      worst.y = place;
    }
  }
  const reasons: string[] = [];
  const describe = (axis: "x" | "y"): string => {
    const place = worst[axis]!;
    const box = reading[place]!;
    const culprit = reading.culprits?.[`${place}.${axis}`];
    const named = culprit ? `; reaches furthest: ${culprit}` : "";
    return axis === "y"
      ? `the page outgrows its window by ${overflowPx.y} px vertically (${place}: content ${box.scrollHeight} px in ${box.clientHeight} px${named})`
      : `the page outgrows its window by ${overflowPx.x} px horizontally (${place}: content ${box.scrollWidth} px in ${box.clientWidth} px${named})`;
  };
  if (overflowPx.y > tolerancePx) reasons.push(describe("y"));
  if (overflowPx.x > tolerancePx) reasons.push(describe("x"));
  const allowedBy = Object.hasOwn(allowlist, surface) ? (allowlist[surface] ?? null) : null;
  return {
    reading,
    overflowPx,
    worst,
    allowedBy,
    ok: reasons.length === 0 || allowedBy !== null,
    reasons
  };
}

/** The verdict's failures: the reasons, unless the surface is a registered scrolling page. */
export const overflowFailures = (verdict: PageOverflowVerdict): string[] =>
  verdict.ok ? [] : verdict.reasons;

/** One console line per surface that overflows only because it is registered as a scrolling page. */
export function allowedScrollLines(
  verdicts: readonly { surface: string; verdict: PageOverflowVerdict }[]
): string[] {
  const most = new Map<string, { reason: string; px: number }>();
  for (const { surface, verdict } of verdicts) {
    if (verdict.allowedBy === null || verdict.reasons.length === 0) continue;
    const px = Math.max(verdict.overflowPx.x, verdict.overflowPx.y);
    if (px > (most.get(surface)?.px ?? -1)) most.set(surface, { reason: verdict.allowedBy, px });
  }
  return [...most].map(
    ([surface, { reason, px }]) => `  page scroll allowed ${surface}: ${reason} (up to ${px} px)`
  );
}
