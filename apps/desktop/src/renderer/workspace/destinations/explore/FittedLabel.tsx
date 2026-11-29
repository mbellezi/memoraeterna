import { useLayoutEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";

import { cn } from "../../../lib/cn";
import { partLines } from "../fitted-lines";
import {
  fitAmongBesideCount,
  fitEnd,
  fitLabel,
  fitLinesBesideCount,
  type Measure
} from "./label-fit";

/**
 * A list label that never ends inside a word (design record 5.3): it is cut at word boundaries,
 * keeping its distinguishing end, and only the rows that are drawn are fitted (a virtualized tree
 * of 3,000 topics draws a window, so it fits a window). The widths of strings are measured once per
 * font and kept; the labels are fitted again when the row is resized, when the fonts finish
 * loading and when the theme changes. The full text stays in the row's accessible name and the
 * caller gives the tooltip. The CSS tail ellipsis is the last resort for a single long word. Given
 * its siblings' labels, a label is never drawn the same as one of theirs (a leaf takes a second line
 * when one line cannot tell it apart). A row that must show its
 * name (a topic, the open row and its ancestors) uses {@link WrappedLabel}: whole words on at most
 * two lines.
 */

// ---------------------------------------------------------------------------
// One epoch for the page: fonts loaded, theme changed. Labels fit again when it moves.

let epoch = 0;
const listeners = new Set<() => void>();
const widths = new Map<string, number>();
let stopObserving: (() => void) | null = null;

function bump(): void {
  epoch += 1;
  widths.clear();
  for (const listener of [...listeners]) listener();
}

function observe(): () => void {
  const fonts = typeof document === "undefined" ? undefined : document.fonts;
  const onLoaded = () => bump();
  fonts?.addEventListener("loadingdone", onLoaded);
  void fonts?.ready.then(onLoaded);
  const themes =
    typeof MutationObserver === "undefined" || typeof document === "undefined"
      ? null
      : new MutationObserver(onLoaded);
  themes?.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class", "data-theme", "lang"]
  });
  return () => {
    fonts?.removeEventListener("loadingdone", onLoaded);
    themes?.disconnect();
  };
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  stopObserving ??= observe();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      stopObserving?.();
      stopObserving = null;
    }
  };
}
const snapshot = () => epoch;

/** Counts how many strings were measured, for the test of the 3,000-topic window. */
export const labelFitStats = { measured: 0, fitted: 0 };

let canvas: CanvasRenderingContext2D | null | undefined;
function context(): CanvasRenderingContext2D | null {
  if (canvas !== undefined) return canvas;
  try {
    canvas =
      typeof document === "undefined" ? null : document.createElement("canvas").getContext("2d");
  } catch {
    canvas = null;
  }
  return canvas;
}

/** A measure that asks `raw` once per string, however many labels share it. */
export function cachedMeasure(raw: Measure): Measure {
  const known = new Map<string, number>();
  return (text) => {
    let width = known.get(text);
    if (width === undefined) {
      width = raw(text);
      known.set(text, width);
    }
    return width;
  };
}

/** A measure for one font: the canvas's, or an average glyph width where there is no canvas. */
function measureFor(font: string, size: number): Measure {
  return (text) => {
    const key = `${font}\u0000${text}`;
    const known = widths.get(key);
    if (known !== undefined) return known;
    labelFitStats.measured += 1;
    const ctx = context();
    let width: number;
    if (ctx) {
      ctx.font = font;
      width = ctx.measureText(text).width;
    } else width = [...text].length * size * 0.55;
    widths.set(key, width);
    return width;
  };
}

function fontOf(node: Element): { font: string; size: number } {
  const style = getComputedStyle(node);
  const size = Number.parseFloat(style.fontSize) || 13;
  return {
    font: `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`,
    size
  };
}

/** The label fitted into `width` for a font; the strings it measures are counted in the stats. */
export function fitInto(text: string, font: string, size: number, width: number) {
  return fitLabel(text, measureFor(font, size), width);
}

/** The label cut at its end into `width` for a font (`fitEnd`): head words, then "…". */
export function fitEndInto(text: string, font: string, size: number, width: number) {
  return fitEnd(text, measureFor(font, size), width);
}

/**
 * The label fitted into `width` among its siblings, beside a count that is dropped before any word
 * is cut; on up to `maxLines` lines when one line cannot tell it apart from a sibling.
 */
export function fitBeside(
  text: string,
  font: string,
  size: number,
  width: number,
  countRoom: number,
  siblings: readonly string[] = [],
  maxLines = 1
) {
  // A row's form stays while its title, its width, its font and its group's titles stay (the
  // group is one array per content): a row drawn again is not fitted again.
  let forGroup = fitted.get(siblings);
  if (!forGroup) {
    forGroup = new Map();
    fitted.set(siblings, forGroup);
  }
  const key = [epoch, font, text, width, countRoom, maxLines].join("\u0000");
  const known = forGroup.get(key);
  if (known) return known;
  labelFitStats.fitted += 1;
  // A window dragged through many widths starts the group's table again rather than grow it.
  if (forGroup.size >= fittedPerGroup) forGroup.clear();
  const made = fitAmongBesideCount(
    text,
    siblings,
    measureFor(font, size),
    width,
    countRoom,
    maxLines
  );
  forGroup.set(key, made);
  return made;
}

const fittedPerGroup = 256;
const fitted = new WeakMap<
  readonly string[],
  Map<string, ReturnType<typeof fitAmongBesideCount>>
>();

/**
 * The label wrapped into at most `maxLines` lines of `width` for a font, beside a count. With
 * `keepPart`, a "<work> › <part>" label cuts its work and keeps the part's name whole (`partLines`).
 */
export function wrapInto(
  text: string,
  font: string,
  size: number,
  width: number,
  maxLines: number,
  countRoom = 0,
  keepEnd = false,
  keepPart = false,
  contentEnd = false
) {
  const measure = measureFor(font, size);
  if (!keepPart)
    return fitLinesBesideCount(text, measure, width, maxLines, countRoom, keepEnd, {
      contentEnd
    });
  const beside = partLines(text, measure, width, maxLines);
  if (!beside.cut || countRoom <= 0) return { ...beside, countDropped: false };
  return { ...partLines(text, measure, width + countRoom, maxLines), countDropped: true };
}

/**
 * The width a label fits to: the observed one, or, before the observer's first report (which comes
 * after the first paint), the box's own. A label fitted to 0 px drew one frame tall, so a row that
 * starts to wrap grew and shrank (F7 finding 10: the tree flickered when the open note changed).
 */
function fitWidth(observed: number, node: HTMLElement): number {
  return observed > 0 ? observed : Math.floor(node.getBoundingClientRect().width);
}

/**
 * The room a label has beside its row's count. The box is wider by the count's room while the count
 * is out of the flow, but only once the box was measured that way: when the label has just dropped
 * the count (or taken it back), the width in hand is still the one measured before, so the count's
 * state at that measure is used, not the new one. Reading the new state against the old width made
 * a label whose fit is not monotonic in width (two whole lines at the narrower width, one cut line
 * at the wider) drop and take back its count forever (F7 finding 12: the window went blank while the
 * navigator's border was dragged).
 */
function roomBesideCount(
  measured: { current: { width: number; dropped: boolean } | null },
  width: number,
  room: number,
  dropped: boolean,
  countRoom: number
): number {
  if (measured.current?.width !== width) measured.current = { width, dropped };
  return measured.current.dropped ? room - countRoom : room;
}

/** The width a box gives its text, followed without a timer. */
function useBoxWidth(box: RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const node = box.current;
    if (!node || typeof ResizeObserver === "undefined") return undefined;
    // The observer reports the width when it starts to watch, and on every resize after it.
    const observer = new ResizeObserver(([entry]) => {
      const next = Math.floor(entry?.contentRect.width ?? node.clientWidth);
      setWidth((current) => (current === next ? current : next));
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [box]);
  return width;
}

export interface FittedLabelProps {
  text: string;
  className?: string;
  /**
   * The row's count sits beside the label and takes this many px; when the label does not fit beside
   * it, the count is dropped first (told through `onDropCount`) before any word is cut.
   */
  countRoom?: number;
  onDropCount?: ((dropped: boolean) => void) | undefined;
  /** The labels of the rows beside it in the same list: it is never drawn the same as theirs. */
  siblings?: readonly string[] | undefined;
  /**
   * Lines it may take when one line cannot tell it apart from a sibling (the navigator's leaves:
   * two); told through `onLines`, so the row can be as tall as its name.
   */
  maxLines?: number;
  onLines?: ((lines: number) => void) | undefined;
  /** Told whether words were left out, so the row can give the whole label on hover and focus. */
  onCut?: ((cut: boolean) => void) | undefined;
  /**
   * "end": cut at the end after whole head words ("Buracos negros não são…"), for rows told apart by
   * something else (a chapter by its number); `siblings`, `countRoom` and `maxLines` are not used.
   * The default is the list rule's head…tail form, distinct among siblings.
   */
  form?: "distinct" | "end";
}

const noSiblings: readonly string[] = [];

const sameLines = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((line, at) => line === b[at]);

export function FittedLabel({
  text,
  className,
  countRoom = 0,
  onDropCount,
  siblings = noSiblings,
  maxLines = 1,
  onLines,
  onCut,
  form = "distinct"
}: FittedLabelProps) {
  const box = useRef<HTMLSpanElement>(null);
  const stamp = useSyncExternalStore(subscribe, snapshot, snapshot);
  // Null until the label is fitted: a row drawn again tells its lines only once it knows them.
  const [fittedLines, setShown] = useState<readonly string[] | null>(null);
  const shown = fittedLines ?? [text];
  const [dropped, setDropped] = useState(false);
  const [cut, setCut] = useState(false);
  const width = useBoxWidth(box);
  const measured = useRef<{ width: number; dropped: boolean } | null>(null);

  useLayoutEffect(() => {
    const node = box.current;
    if (!node) return;
    const { font, size } = fontOf(node);
    const room = fitWidth(width, node);
    if (form === "end") {
      const ended = fitEndInto(text, font, size, room);
      setShown((current) => (current && sameLines(current, [ended.text]) ? current : [ended.text]));
      setCut(ended.cut);
      return;
    }
    // The width beside the count, whether or not the count is in the flow just now.
    const beside = roomBesideCount(measured, width, room, dropped, countRoom);
    const fitted = fitBeside(text, font, size, beside, countRoom, siblings, maxLines);
    setShown((current) => (current && sameLines(current, fitted.lines) ? current : fitted.lines));
    setDropped(fitted.countDropped);
    setCut(fitted.cut);
    // The epoch is read so a change of fonts or theme fits the label again.
  }, [text, width, stamp, countRoom, dropped, siblings, maxLines, form]);

  useLayoutEffect(() => {
    onCut?.(cut);
  }, [cut, onCut]);

  useLayoutEffect(() => {
    onDropCount?.(dropped);
  }, [dropped, onDropCount]);

  useLayoutEffect(() => {
    if (fittedLines) onLines?.(fittedLines.length);
  }, [fittedLines, onLines]);

  // One box for one line or two, so the width it reports is always the box on screen.
  const wraps = shown.length > 1;
  return (
    <span
      ref={box}
      data-fit-label=""
      className={cn(
        "min-w-0 flex-1 overflow-hidden",
        wraps ? "leading-5" : "text-ellipsis whitespace-nowrap",
        className
      )}
    >
      {wraps ? (
        <span aria-hidden="true">
          {shown.map((line, at) => (
            <span key={at} className="block overflow-hidden text-ellipsis whitespace-nowrap">
              {line}
            </span>
          ))}
        </span>
      ) : (
        <span aria-hidden="true">{shown[0] ?? text}</span>
      )}
      <span className="sr-only">{text}</span>
    </span>
  );
}

export interface WrappedLabelProps {
  text: string;
  className?: string;
  /** Lines at most; the last one ends after its last whole word when the text needs more. */
  maxLines?: number;
  /** Told how many lines are drawn, so the row can be as tall as its name. */
  onLines?: ((lines: number) => void) | undefined;
  /**
   * The row's count sits beside the label and takes this many px; when the name does not fit
   * beside it in `maxLines` lines, the count is dropped first (told through `onDropCount`).
   */
  countRoom?: number;
  onDropCount?: ((dropped: boolean) => void) | undefined;
  /**
   * A name that does not fit in its lines keeps its end on the last one (head words…tail words),
   * as a topic's does; otherwise the last line ends after its last whole word (the open leaf).
   */
  keepEnd?: boolean;
  /** A source part's "<work> › <part>" (Recentes): the work is cut, the part's name stays whole. */
  keepPart?: boolean;
  /**
   * A clamped last line never ends on a function word before its ellipsis ("vantagens…", not
   * "vantagens do…"): the navigator's rows (gate U2, 11-20).
   */
  contentEnd?: boolean;
}

/**
 * A label that is never cut by its width: whole words on at most `maxLines` lines (the topics of
 * the navigator, the open row and its ancestors, which must show their name). A word longer than a
 * line sits on a line of its own and is cut by that line's tail ellipsis, the last resort.
 */
export function WrappedLabel({
  text,
  className,
  maxLines = 2,
  onLines,
  countRoom = 0,
  onDropCount,
  keepEnd = false,
  keepPart = false,
  contentEnd = false
}: WrappedLabelProps) {
  const box = useRef<HTMLSpanElement>(null);
  const stamp = useSyncExternalStore(subscribe, snapshot, snapshot);
  // Null until the label is fitted (F7 finding 12): a row drawn again in the windowed tree told
  // "one line" before its real count, the rows below moved, the window drew other rows, which did
  // the same, and the loop blanked the window.
  const [fittedLines, setLines] = useState<readonly string[] | null>(null);
  const lines = fittedLines ?? [text];
  const [dropped, setDropped] = useState(false);
  const width = useBoxWidth(box);
  const measured = useRef<{ width: number; dropped: boolean } | null>(null);

  useLayoutEffect(() => {
    const node = box.current;
    if (!node) return;
    const { font, size } = fontOf(node);
    const room = fitWidth(width, node);
    // The width beside the count, whether or not the count is in the flow just now.
    const beside = roomBesideCount(measured, width, room, dropped, countRoom);
    const fitted = wrapInto(
      text,
      font,
      size,
      beside,
      maxLines,
      countRoom,
      keepEnd,
      keepPart,
      contentEnd
    );
    const wrapped = fitted.lines;
    setLines((current) => (current && sameLines(current, wrapped) ? current : wrapped));
    setDropped(fitted.countDropped);
  }, [text, width, stamp, maxLines, countRoom, dropped, keepEnd, keepPart, contentEnd]);

  useLayoutEffect(() => {
    if (fittedLines) onLines?.(fittedLines.length);
  }, [fittedLines, onLines]);

  useLayoutEffect(() => {
    onDropCount?.(dropped);
  }, [dropped, onDropCount]);

  return (
    <span
      ref={box}
      data-wrap-label=""
      data-keep-part={keepPart ? "" : undefined}
      className={cn("min-w-0 flex-1 overflow-hidden leading-5", className)}
    >
      <span aria-hidden="true">
        {lines.map((line, at) => (
          <span key={at} className="block overflow-hidden text-ellipsis whitespace-nowrap">
            {line}
          </span>
        ))}
      </span>
      <span className="sr-only">{text}</span>
    </span>
  );
}
