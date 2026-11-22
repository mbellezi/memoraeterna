import { useLayoutEffect, useRef, useState, type RefObject } from "react";

import { cn } from "../../lib/cn";
import { fitLines, isFunctionWord } from "./explore/label-fit";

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
    if (!isFunctionWord(word!)) return current;
    current = `${before ?? ""}…${after}`;
  }
}

/**
 * A topic's name in at most two lines of whole words, the last keeping the name's end where it can
 * (head words…tail words, the navigator's rule, design record §5.3 rule 4), and never ending on a
 * function word before the ellipsis ("aprendizagem e…", "serial do…", gate U2). No line starts on
 * "…": a second line left with only its tail ("Dinâmica temporal" / "…esquecimento") moves the cut
 * to the end of the line above, which keeps its whole head words, and the tail stays whole on its
 * own line ("Dinâmica temporal… / esquecimento", the navigator's head-then-tail form, gate U2 11-18).
 * Null with no width.
 */
export function nameLines(name: string, measure: Measure, width: number): string[] | null {
  if (width <= 0) return null;
  const { lines, cut } = fitLines(name, measure, width, 2, true);
  if (!cut) return lines;
  const ended = lines.map((line, at) => dropFunctionWordEnd(line, at > 0));
  for (let at = 1; at < ended.length; at += 1) {
    const tail = ended[at]!;
    if (!tail.startsWith("…") || tail.slice(1).trim() === "") continue;
    let head = ended[at - 1]!.split(/\s+/u).filter(Boolean);
    while (head.length > 1 && measure(`${head.join(" ")}…`) > width) head = head.slice(0, -1);
    ended[at - 1] = dropFunctionWordEnd(`${head.join(" ")}…`, at - 1 > 0);
    ended[at] = tail.slice(1).trim();
  }
  return ended;
}

/** How many of the words are not function words ("and", "de", "the"). */
const contentWordCount = (list: readonly string[]): number =>
  list.filter((word) => word !== "" && !isFunctionWord(word)).length;

/** What `sourceListName` puts between a part's work and the part ("<work> › <part>"). */
const partSeparator = " › ";

/**
 * A part of a work as Recentes lists it, "<work> › <part>" (the panel header's order), in at most
 * `maxLines` lines: whole when it fits; otherwise the work gives up its last words before "… ›" and
 * the part's name, the words that tell the row from its work's, stays whole ("Replication and
 * Analysis… › / The forgetting curve", design record §5.3 rule 4, gate U2 11-18). On two lines or
 * more, a part that fits one line is never broken across two: it takes the last line, and the work
 * the lines above ("Replication… › / The forgetting curve", not "Replication… › The / forgetting
 * curve", gate U2 11-18). On one line (the panel header) the work gives up its last words, and goes
 * when not even its first word fits beside the part. A part too long for the lines alone keeps its
 * own end; a label with no part is fitted as before.
 */
export function partLines(
  label: string,
  measure: Measure,
  width: number,
  maxLines: number
): { lines: string[]; cut: boolean } {
  const plain = fitLines(label, measure, width, maxLines);
  const at = label.indexOf(partSeparator);
  const part = at > 0 ? label.slice(at + partSeparator.length).trim() : "";
  if (part === "") return plain;
  const work = label.slice(0, at).split(/\s+/u).filter(Boolean);
  const ownLine = maxLines >= 2 && width > 0 && measure(part) <= width;
  const holdsPart = (lines: readonly string[]) => (lines[lines.length - 1] ?? "").endsWith(part);
  if (!plain.cut && (!ownLine || holdsPart(plain.lines))) return plain;
  let tried = "";
  if (ownLine) {
    // The single-content-word back-off (seventh reading): a work kept as one content word
    // ("Replication… ›") is a riddle beside a part, as a leaf's one-word head is in the tree. On
    // the part's own line the work first looks for a head of at least two content words, with its
    // "›" and then, when only the "›" does not fit, without it ("Replication and Analysis…"); the
    // single word stays the last resort, so the work never goes.
    const heads: Array<{ head: string; keep: number }> = [];
    for (let keep = work.length; keep >= 1; keep -= 1) {
      const head =
        keep === work.length
          ? work.join(" ")
          : dropFunctionWordEnd(`${work.slice(0, keep).join(" ")}…`);
      if (head === tried) continue;
      tried = head;
      heads.push({ head, keep });
    }
    const reads = ({ head }: { head: string }) =>
      contentWordCount(head.replace(/…$/u, "").split(/\s+/u)) >= 2 || contentWordCount(work) < 2;
    const passes = [
      { among: heads.filter(reads), mark: partSeparator.trimEnd() },
      { among: heads.filter(reads), mark: "" },
      { among: heads, mark: partSeparator.trimEnd() }
    ];
    for (const { among, mark } of passes)
      for (const { head, keep } of among) {
        const above = fitLines(`${head}${mark}`, measure, width, maxLines - 1);
        if (!above.cut) return { lines: [...above.lines, part], cut: keep < work.length };
      }
  }
  if (!plain.cut) return plain;
  tried = "";
  for (let keep = work.length - 1; keep >= 1; keep -= 1) {
    // The work's head never ends on a function word before its ellipsis ("Replication and…").
    const head = dropFunctionWordEnd(`${work.slice(0, keep).join(" ")}…`);
    if (head === tried) continue;
    tried = head;
    const fitted = fitLines(`${head}${partSeparator}${part}`, measure, width, maxLines);
    if (!fitted.cut) return { lines: fitted.lines, cut: true };
  }
  return { lines: fitLines(part, measure, width, maxLines, true).lines, cut: true };
}

/**
 * A part of a work on one line ({@link partLines} at one line): "<work>… › <part>", or the part
 * alone when not even the work's first word fits beside it; never cut inside a word while a
 * whole-word form fits (the panel header once the heading has scrolled away, gate U2 11-18). The
 * box is as wide as the whole label or as its container lets it be (an invisible copy of the label
 * sizes it), so it can sit before other controls without taking the row's free room. The caller
 * gives the tooltip and the accessible name.
 */
export function PartLine({ label, className }: { label: string; className?: string }) {
  // One px of slack: a box laid out to the label's width can round a fraction below its measure.
  const { box, lines } = useFittedLines(
    label,
    (measure, width) => partLines(label, measure, width + 1, 1).lines
  );
  return (
    <span
      ref={box}
      data-part-line=""
      className={cn("relative block min-w-0 overflow-hidden whitespace-nowrap", className)}
    >
      <span aria-hidden="true" className="invisible block h-0">
        {label}
      </span>
      <span className={cn("block", lines === null && "truncate")}>{lines?.[0] ?? label}</span>
    </span>
  );
}

/**
 * {@link nameLines} drawn in its box (flex-1; the box takes its width from its container). The plain
 * two-line clamp shows the name until the box is laid out; the whole name is always read out.
 */
export function NameLines({ name, className }: { name: string; className?: string }) {
  const { box, lines } = useFittedLines(name, (measure, width) => nameLines(name, measure, width));
  return (
    <span
      ref={box}
      data-name-lines=""
      className={cn("min-w-0 flex-1", lines === null && "line-clamp-2 break-normal", className)}
    >
      {lines === null ? (
        name
      ) : (
        <>
          <span aria-hidden="true">
            {lines.map((line, at) => (
              <span key={at} className="block overflow-hidden text-ellipsis whitespace-nowrap">
                {line}
              </span>
            ))}
          </span>
          <span className="sr-only">{name}</span>
        </>
      )}
    </span>
  );
}
