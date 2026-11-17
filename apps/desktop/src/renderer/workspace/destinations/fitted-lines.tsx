import { useLayoutEffect, useRef, useState, type RefObject } from "react";

/**
 * Text fitted to the box it is drawn in, for the destinations' labels that the CSS clamp would cut
 * inside a word or end on a dangling word (design record §5.3 rule 4, gate U2). The caller says how
 * to fit (the navigator's `fitLines` or `fitLabel` from `explore/label-fit`); this measures the box
 * and its font, and fits again when the box is resized or the fonts arrive. The box must take its
 * width from its container (a flex-1 or block span), never from the text it shows.
 */

export type Measure = (text: string) => number;

/** Text widths in one canvas font, kept per string; an estimate where there is no canvas. */
export function canvasMeasure(font: string, size = 14): Measure {
  let context: CanvasRenderingContext2D | null = null;
  try {
    context =
      typeof document === "undefined" ? null : document.createElement("canvas").getContext("2d");
  } catch {
    context = null;
  }
  const known = new Map<string, number>();
  return (text) => {
    let width = known.get(text);
    if (width === undefined) {
      if (context) context.font = font;
      const measured = context?.measureText(text).width ?? 0;
      width = measured > 0 ? measured : [...text].length * size * 0.55;
      known.set(text, width);
    }
    return width;
  };
}

/** The lines `fit` gives for the box's width and font; null until the box is laid out. */
export function useFittedLines(
  text: string,
  fit: (measure: Measure, width: number) => string[] | null
): { box: RefObject<HTMLSpanElement | null>; lines: string[] | null } {
  const box = useRef<HTMLSpanElement>(null);
  const [lines, setLines] = useState<string[] | null>(null);
  const fitRef = useRef(fit);
  // The latest fit, for the observer's next run (written after render, never during it).
  useLayoutEffect(() => {
    fitRef.current = fit;
  });
  useLayoutEffect(() => {
    const node = box.current;
    if (!node || typeof ResizeObserver === "undefined") return undefined;
    let live = true;
    const run = () => {
      if (!live) return;
      const style = getComputedStyle(node);
      const size = Number.parseFloat(style.fontSize) || 14;
      const font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const next = fitRef.current(canvasMeasure(font, size), Math.floor(node.clientWidth));
      setLines((current) =>
        current !== null &&
        next !== null &&
        current.length === next.length &&
        current.every((line, at) => line === next[at])
          ? current
          : next
      );
    };
    const observer = new ResizeObserver(run);
    observer.observe(node);
    void document.fonts?.ready.then(run);
    return () => {
      live = false;
      observer.disconnect();
    };
  }, [text]);
  return { box, lines };
}

/**
 * The short words a cut label must not end on before its ellipsis ("aprendizagem e…",
 * "serial do…"): articles, prepositions and conjunctions of the five interface languages.
 */
const functionWords = new Set(
  [
    "e de do da dos das em no na nos nas o a os as ao um uma por para com", // pt
    "y del la el en los las con", // es
    "et du des le les au aux", // fr
    "di il lo gli per", // it
    "and of the in on to an for with" // en
  ]
    .join(" ")
    .split(" ")
);

/**
 * A cut line never ends on a function word before its ellipsis: the word goes and the ellipsis
 * follows the word before it ("Procedimentos de aprendizagem…", not "…aprendizagem e…"). A line
 * whose only word before the ellipsis is one keeps it, unless it `continues` a line above, whose
 * last word then comes before the ellipsis ("Dinâmica temporal" / "…esquecimento").
 */
export function dropFunctionWordEnd(line: string, continues = false): string {
  let current = line;
  for (;;) {
    const match = /^(?:(.*\S)\s+)?(\S+)…(.*)$/u.exec(current);
    if (!match) return current;
    const [, before, word, after] = match;
    if (before === undefined && !continues) return current;
    if (!functionWords.has(word!.toLocaleLowerCase())) return current;
    current = `${before ?? ""}…${after}`;
  }
}
