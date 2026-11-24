import { useEffect, useState, type CSSProperties, type RefObject } from "react";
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
  /** The footer's height: the rows keep it as their scroll margin, so a focused field never ends behind it (P4). */
  space: number;
  /**
   * What the hidden rows carry, counted by their `data-below-note` (G2, H1: "kept", "waiting",
   * "library"): the cue names the decisions the fold holds.
   */
  notes: Readonly<Record<string, number>>;
  /** Brings one row into view above the footer and focuses its first control (H1's "Ver a linha"). */
  show: (row: Element | null) => void;
}

type Measured = {
  key: unknown;
  count: number;
  rest: number;
  space: number;
  notes: Record<string, number>;
};

const sameNotes = (left: Record<string, number>, right: Record<string, number>) =>
  Object.keys(left).length === Object.keys(right).length &&
  Object.entries(left).every(([note, count]) => right[note] === count);

function scrollerOf(node: HTMLElement): HTMLElement | null {
  for (let parent = node.parentElement; parent; parent = parent.parentElement) {
    const style = window.getComputedStyle(parent);
    if (/(auto|scroll)/u.test(`${style.overflowY} ${style.overflow}`)) return parent;
  }
  return null;
}

/**
 * The most space the footer adds at rest: a row cut deeper stays cut, in sight, rather than leave a
 * gap that big (T243: a 240 px allowance hid three rows behind 150 px of blank footer at 960 x 900;
 * the rows are in sight, the cue counts only what the window really cuts).
 */
const restMax = 48;
/**
 * The blank under a row's last line: its bottom padding and border, or its drawn box's (a list item
 * that wraps the row). The cue counts the rows whose content the footer cuts, not their padding.
 */
function blankEdge(row: Element): number {
  const of = (node: Element | null) => {
    if (!node) return 0;
    const style = window.getComputedStyle(node);
    return (parseFloat(style.paddingBottom) || 0) + (parseFloat(style.borderBottomWidth) || 0);
  };
  return Math.max(of(row), of(row.firstElementChild));
}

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

/**
 * B-resume: a block the footer cuts at rest is never left cut: brought whole above the footer when
 * that keeps `keep` (the row the paste landed on) whole in view, otherwise scrolled just out of
 * sight below the footer's edge (`keep` sits above the block, so it stays whole).
 */
export function wholeOrBelowFooter(
  block: Element | null,
  footer: Element | null,
  keep: Element | null
) {
  if (!block || !footer) return;
  const scroller = scrollerOf(block as HTMLElement);
  if (!scroller) return;
  const edge = footer.getBoundingClientRect().top;
  const box = block.getBoundingClientRect();
  if (box.top >= edge || box.bottom <= edge) return;
  const need = Math.ceil(box.bottom - edge) + 12;
  const room = (keep ?? block).getBoundingClientRect().top - scroller.getBoundingClientRect().top;
  scroller.scrollBy({ top: need <= room ? need : -Math.ceil(edge - box.top), behavior: "auto" });
}

export function useRowsBelow(
  list: RefObject<HTMLElement | null>,
  footer: RefObject<HTMLElement | null>,
  /** What makes the list change: a new paste, a new view. */
  key: unknown,
  /**
   * `rest: false` (T243, the bulk paste): the footer never grows over a cut row; the list keeps the
   * window's height to the footer's edge, and a row the edge cuts is counted below.
   */
  options: { rest?: boolean } = {}
): RowsBelow {
  const withRest = options.rest ?? true;
  // The count belongs to the list it was measured on: a new list reads 0 until measured.
  const [measured, setMeasured] = useState<Measured>({
    key,
    count: 0,
    rest: 0,
    space: 0,
    notes: {}
  });
  const own = measured.key === key;
  const count = own ? measured.count : 0;
  const rest = own ? measured.rest : 0;
  const space = own ? measured.space : 0;
  const notes = own ? measured.notes : noNotes;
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
      if (!withRest) next = 0;
      else if (whole) {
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
      const found: Record<string, number> = {};
      // T243: a row whose words are all in sight is not "below": only its blank edge may be cut.
      for (const row of Array.from(listNode.children))
        if (row.getBoundingClientRect().bottom - blankEdge(row) > edge + 1) {
          hidden += 1;
          for (const note of (row.getAttribute("data-below-note") ?? "").split(" "))
            if (note) found[note] = (found[note] ?? 0) + 1;
        }
      const height = Math.ceil(footerNode.getBoundingClientRect().height - shown);
      setMeasured((current) =>
        current.key === key &&
        current.count === hidden &&
        current.rest === next &&
        current.space === height &&
        sameNotes(current.notes, found)
          ? current
          : { key, count: hidden, rest: next, space: height, notes: found }
      );
    };
    const schedule = () => {
      if (frame === 0) frame = window.requestAnimationFrame(() => measure(true));
    };
    // A scroll, or the list changing under a field being typed in (a clash line appearing, P4): the
    // count follows at once, the footer's height only after 160 ms of quiet.
    const onScroll = () => {
      if (frame === 0) frame = window.requestAnimationFrame(() => measure(false));
      window.clearTimeout(still);
      still = window.setTimeout(schedule, settle);
    };
    measure(true);
    scroller?.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", schedule);
    // The window's box is followed at once. The footer is watched too (a status line that wraps moves
    // its edge, as the clash line does while a number is typed): like the list, it is measured whole
    // only after 160 ms of quiet (P4); its rest changes its size but not the base, so a new measure
    // finds the same rest.
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    if (scroller) observer?.observe(scroller);
    const listObserver =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(onScroll);
    listObserver?.observe(listNode);
    listObserver?.observe(footerNode);
    return () => {
      if (frame !== 0) window.cancelAnimationFrame(frame);
      window.clearTimeout(still);
      scroller?.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", schedule);
      observer?.disconnect();
      listObserver?.disconnect();
    };
  }, [list, footer, key, withRest]);
  const reveal = () => {
    const listNode = list.current;
    const footerNode = footer.current;
    if (!listNode || !footerNode) return;
    const scroller = scrollerOf(listNode);
    const edge = footerNode.getBoundingClientRect().top;
    const first = Array.from(listNode.children).find(
      (row) => row.getBoundingClientRect().bottom - blankEdge(row) > edge + 1
    );
    if (!scroller || !first) return;
    // The first hidden row comes to the top of the view, a little below the panel's own header.
    const top = first.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 48;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    scroller.scrollBy({ top: Math.max(top, 0), behavior: reduce ? "auto" : "smooth" });
  };
  const show = (row: Element | null) => {
    if (!(row instanceof HTMLElement)) return;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    row.scrollIntoView?.({ block: "center", behavior: reduce ? "auto" : "smooth" });
    // The row's choice first (a checked radio), else its first control.
    const control =
      row.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]') ??
      row.querySelector<HTMLElement>("input, button, [tabindex]:not([tabindex='-1'])");
    control?.focus({ preventScroll: true });
  };
  return { count, reveal, rest, space, notes, show };
}

const noNotes: Readonly<Record<string, number>> = {};

/**
 * The footer's cue: "+3 linhas abaixo", a link that scrolls to them, then every kind it hides
 * counted (S4, W6: "+3 linhas abaixo: 2 capítulos e 1 mantida sem número", "+2 linhas abaixo: 2
 * capítulos"); nothing when no row is hidden.
 */
export function RowsBelowCue({
  t,
  below,
  noteText,
  plainText,
  order = []
}: {
  t: Translator;
  below: RowsBelow;
  /** The words of one note for its count ("1 mantida sem número"). */
  noteText?: (note: string, count: number) => string | null;
  /** The words for the hidden rows with no note ("2 capítulos"). */
  plainText?: (count: number) => string;
  /** The notes' order in the sentence (a note not listed comes after, by name). */
  order?: readonly string[];
}) {
  if (below.count === 0) return null;
  const rank = (note: string) => (order.includes(note) ? order.indexOf(note) : order.length);
  const noted = Object.entries(below.notes)
    .sort(([left], [right]) => rank(left) - rank(right) || left.localeCompare(right))
    .flatMap(([note, count]) => {
      const text = noteText?.(note, count);
      return text ? [{ count, text }] : [];
    });
  const plain = below.count - noted.reduce((sum, note) => sum + note.count, 0);
  // W6: the plain rows are named too ("+2 linhas abaixo: 2 capítulos"), with or without a note.
  const kinds = [
    ...(plain > 0 && plainText ? [plainText(plain)] : []),
    ...noted.map((note) => note.text)
  ];
  const extra =
    kinds.length > 0
      ? new Intl.ListFormat(t.locale, { style: "long", type: "conjunction" }).format(kinds)
      : null;
  // One sentence per locale ("+3 linhas abaixo: {kinds}"), the kinds drawn in the quiet ink: the
  // sentence is read around a marker that stands where the kinds go.
  const marker = "\u0000";
  const sentence = t(
    below.count === 1 ? "sourcePage.plan.belowWithOne" : "sourcePage.plan.belowWith",
    {
      values: { count: below.count, kinds: marker }
    }
  ).split(marker);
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
      {/* One run of text: the button's gap would otherwise open a space before the colon. */}
      <span>
        {extra === null ? (
          t(below.count === 1 ? "sourcePage.plan.belowOne" : "sourcePage.plan.below", {
            values: { count: below.count }
          })
        ) : (
          <>
            {sentence[0]}
            <span className="text-secondary-foreground" data-rows-below-note="">
              {extra}
            </span>
            {sentence[1]}
          </>
        )}
      </span>
    </Button>
  );
}

/**
 * The footer's rest (M1): its bottom padding (`pb-1`) grows by the rest, so the footer's edge rises over
 * the row it would cut and the blank lies under the buttons, where the panel ends. No fade sits over
 * the list: it would cover the last whole row's controls; the edge and the cue say rows continue.
 */
/**
 * The list's scroll margin (P4): every control in it keeps the footer's height below it when the
 * browser scrolls it into view (Tab), so a focused field never ends behind the sticky footer.
 */
export const listSpaceProps = (below: RowsBelow) => ({
  className: "[&_*]:scroll-mb-(--rows-footer-space)",
  style: { "--rows-footer-space": `${below.space + 8}px` } as CSSProperties
});

export const restProps = (below: RowsBelow) => ({
  "data-rows-rest": below.rest,
  style: below.rest > 0 ? { paddingBottom: `calc(0.25rem + ${below.rest}px)` } : undefined
});
