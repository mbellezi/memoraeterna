import { useEffect, useRef, useState } from "react";

import metrics from "./font-metrics.json";

/**
 * How a chart measures text (F6 T200, D17). Every label is placed by its measured box, so the one
 * question "how wide is this text in this font" has one seam: a `MeasureText` port.
 *
 * **The committed table decides the layout** (T200 review round 5, A1; this replaces the card's
 * canvas-first wording). `font-metrics.json` holds the advance widths of the bundled WOFF2 files at
 * the chart weights, written by `scripts/screens/fixtures/gen-font-metrics.ts` from every subset
 * file the stylesheet loads. A text whose characters the bundled face all holds is measured by the
 * table, always (`tableMeasure`), in the renderer as in the tests: the layout does not depend on
 * which subset files the browser has fetched yet, on the measure cache, or on the machine. The
 * canvas has two uses only (`layoutMeasure`, `useVizMeasureState`):
 *
 * - the drift probe: the primitives screen measures its drawn texts on the canvas and writes the
 *   largest gap to the table to `data-label-drift-px` (the preload fetches every declared range
 *   first, `preloadText`, so the probe compares like with like);
 * - a text that holds a character neither bundled face has: that text, and only that one, is
 *   measured on the canvas after `document.fonts.ready` (the system's fallback font draws it, so
 *   only the canvas knows its width); with no canvas it takes the table's advance by class
 *   (`fallbackAdvanceEmFor`: 1 em for East Asian wide characters, 1.3 em for pictographs, 0 for
 *   combining marks and joiners, 0.85 em otherwise).
 *
 * So two renders of the same input are the same layout on any machine for every bundled text
 * (D17, A7; the first review's C1-7), and the tests, which lay out with the table, stand for the
 * drawn layout exactly. The port answers the drawn width, without any safety margin; the
 * LabelBoard grows its boxes by `measureMargin` (3 %). Text is measured in NFC (a decomposed "ã"
 * is one character). A chart draws a mark such as "↗" as an SVG glyph, not as a character.
 */

/** The interface face (Inter) or the reading face (Source Serif 4). */
export type VizFontFamily = "ui" | "reading";

/** The weights the charts draw: the `--weight-*` tokens. */
export const vizFontWeights = [400, 500, 550, 650] as const;
export type VizFontWeight = (typeof vizFontWeights)[number];

export interface VizFont {
  family: VizFontFamily;
  /** CSS pixels. */
  size: number;
  weight: VizFontWeight;
  /** Letter spacing in em (kickers: 0.06). */
  tracking?: number;
  /** Drawn in capitals: measured (and drawn) as the locale's upper case of the text. */
  caps?: boolean;
}

/** The drawn width of `text` in `font`, in CSS pixels, without a safety margin. */
export type MeasureText = (text: string, font: VizFont) => number;

/** The safety margin every measured box carries (design §8 risk 2: kerning and rendering differ). */
export const measureMargin = 1.03;

/** The advance assumed for a character no bundled face holds, in em (gen-lib.mjs:199). */
export const fallbackAdvanceEm = 0.85;

/** East Asian wide and fullwidth blocks (Hangul Jamo, CJK, kana, Hangul, compatibility, fullwidth). */
const wideRanges: readonly (readonly [number, number])[] = [
  [0x1100, 0x115f],
  [0x2e80, 0xa4cf],
  [0xac00, 0xd7a3],
  [0xf900, 0xfaff],
  [0xfe30, 0xfe6f],
  [0xff00, 0xff60],
  [0xffe0, 0xffe6],
  [0x20000, 0x3fffd]
];
const pictographic = /\p{Extended_Pictographic}/u;
const combiningMark = /\p{M}/u;
/** Zero width space, non-joiner and joiner (U+200B-U+200D), word joiner, variation selectors 15-16. */
const zeroWidth = (codepoint: number) =>
  (codepoint >= 0x200b && codepoint <= 0x200d) ||
  codepoint === 0x2060 ||
  codepoint === 0xfe0e ||
  codepoint === 0xfe0f;

/**
 * The advance, in em, of a character no bundled face holds, by class (T200 review M5): 1.0 for
 * East Asian wide and fullwidth characters, 1.3 for pictographs and regional indicators, 0 for
 * combining marks, joiners and variation selectors, `fallbackAdvanceEm` otherwise. Both measures
 * use it, so they agree; the drawn width of such a character still depends on the system's font.
 */
export function fallbackAdvanceEmFor(codepoint: number): number {
  const character = String.fromCodePoint(codepoint);
  if (zeroWidth(codepoint) || combiningMark.test(character)) return 0;
  if (wideRanges.some(([first, last]) => codepoint >= first && codepoint <= last)) return 1;
  if (pictographic.test(character) || (codepoint >= 0x1f1e6 && codepoint <= 0x1f1ff)) return 1.3;
  return fallbackAdvanceEm;
}

/** The CSS family list of each face, as `tokens.css` declares it (`--font-family-ui`, `-reading`). */
export const vizFontFamilies: Readonly<Record<VizFontFamily, string>> = {
  ui: '"Inter Variable", Inter, ui-sans-serif, system-ui, sans-serif',
  reading: '"Source Serif 4 Variable", "Source Serif 4", Georgia, serif'
};

interface FaceTable {
  family: string;
  unitsPerEm: number;
  ascender: number;
  descender: number;
  codepoints: number[];
  advances: Record<string, number[]>;
}

const faces = (metrics as unknown as { faces: Record<VizFontFamily, FaceTable> }).faces;

interface FaceIndex {
  table: FaceTable;
  /** code point → index into the advance lists. */
  index: Map<number, number>;
}

const faceIndex: Record<VizFontFamily, FaceIndex> = {
  ui: indexFace(faces.ui),
  reading: indexFace(faces.reading)
};

function indexFace(table: FaceTable): FaceIndex {
  return { table, index: new Map(table.codepoints.map((cp, i) => [cp, i])) };
}

/** The text as it is drawn: in NFC, and in the locale's capitals for a caps font. */
export function shownText(text: string, font: VizFont, locale = "pt-BR"): string {
  const composed = text.normalize("NFC");
  return font.caps ? composed.toLocaleUpperCase(locale) : composed;
}

/** Whether a bundled face holds a glyph for the code point. */
export function hasGlyph(family: VizFontFamily, codepoint: number): boolean {
  return faceIndex[family].index.has(
    codepoint === 0x00a0 || codepoint === 0x202f ? 0x20 : codepoint
  );
}

function advancesFor(family: VizFontFamily, weight: VizFontWeight): number[] {
  return (
    faceIndex[family].table.advances[String(weight)] ?? faceIndex[family].table.advances["400"]!
  );
}

const trackingWidth = (text: string, font: VizFont) =>
  (font.tracking ?? 0) * font.size * [...text].length;

/** The table measure: the bundled faces' advances, summed (no kerning). Pure and synchronous. */
export const tableMeasure: MeasureText = (text, font) => {
  const { table, index } = faceIndex[font.family];
  const advances = advancesFor(font.family, font.weight);
  const shown = shownText(text, font);
  let units = 0;
  for (const ch of shown) {
    const cp = ch.codePointAt(0)!;
    const at = index.get(cp === 0x00a0 || cp === 0x202f ? 0x20 : cp);
    units += at === undefined ? table.unitsPerEm * fallbackAdvanceEmFor(cp) : advances[at]!;
  }
  return (units / table.unitsPerEm) * font.size + trackingWidth(shown, font);
};

/** The CSS `font` shorthand of a `VizFont` (canvas and SVG `style`). */
export function cssFont(font: VizFont): string {
  return `${font.weight} ${font.size}px ${vizFontFamilies[font.family]}`;
}

/** The largest UI-face size drawn without kerning (chart labels; T200 review, owner's decision). */
export const unkernedMaxSize = 14;

/** Whether a measured text is drawn without kerning: Inter labels up to 14 px. */
export function drawsUnkerned(font: VizFont): boolean {
  return font.family === "ui" && font.size <= unkernedMaxSize;
}

/** The longhand style of a measured chart text (`vizTextStyle`). */
export interface VizTextStyle {
  fontFamily: string;
  fontSize: string;
  fontWeight: number;
  fontKerning: "none" | "normal";
  letterSpacing?: string;
}

/**
 * The style of a measured chart text (SVG `<text>` or an HTML label placed by the LabelBoard), in
 * longhands only: a `font` shorthand would reset `font-kerning` to auto whenever React updates the
 * font alone (a label becomes selected, its size changes), so the label would be drawn kerned off
 * its measured box (T200 review M1). Keep `cssFont` for the canvas.
 *
 * Kerning: the table holds advances only, and with kerning Inter's pairs around quotes and capitals
 * draw a label up to ~4 px narrower than its box, past the 2 px drift bar. So Inter labels up to 14
 * px (`drawsUnkerned`: every chart label) are drawn without kerning, as measured; at 11-14 px the
 * difference does not show (two critics at 4-5× zoom). Reading-face text and anything larger keep
 * kerning: Source Serif's T/V/W/quote pairs would show. They are still measured unkerned, so the
 * drawing is at most a few px narrower than its box, never wider (a one-sided drift).
 */
export function vizTextStyle(font: VizFont): VizTextStyle {
  const style: VizTextStyle = {
    fontFamily: vizFontFamilies[font.family],
    fontSize: `${font.size}px`,
    fontWeight: font.weight,
    fontKerning: drawsUnkerned(font) ? "none" : "normal"
  };
  return font.tracking ? { ...style, letterSpacing: `${font.tracking}em` } : style;
}

/** The y of the baseline of a line box of `lineHeight` whose top is `top` (gen-lib.mjs:204-209). */
export function baselineOf(top: number, lineHeight: number, font: VizFont): number {
  const { table } = faceIndex[font.family];
  const ascent = table.ascender / table.unitsPerEm;
  const descent = -table.descender / table.unitsPerEm;
  return top + (lineHeight - (ascent + descent) * font.size) / 2 + ascent * font.size;
}

/** The pieces of a text that a bundled face holds (`covered`) and those it does not. */
function coveredRuns(text: string, family: VizFontFamily): { text: string; covered: boolean }[] {
  const runs: { text: string; covered: boolean }[] = [];
  for (const ch of text) {
    const covered = hasGlyph(family, ch.codePointAt(0)!);
    const last = runs.at(-1);
    if (last && last.covered === covered) last.text += ch;
    else runs.push({ text: ch, covered });
  }
  return runs;
}

interface MeasureContext {
  font: string;
  /** Set to "none" where the context has it: labels are drawn without kerning (`vizTextStyle`). */
  fontKerning?: string;
  measureText(text: string): { width: number };
}

/** The most texts a canvas measure remembers; the oldest is forgotten first. */
export const measureCacheSize = 20_000;

/**
 * A measure over a 2D canvas context: the whole text as the canvas draws it (no kerning, as the
 * labels are drawn), bundled characters in the bundled faces and the others in the system's
 * fallback font. It is the drift probe and the measure of texts the table cannot answer
 * (`layoutMeasure`); it never decides the layout of a bundled text. It remembers the last
 * `measureCacheSize` texts. Exported for tests.
 */
export function contextMeasure(context: MeasureContext): MeasureText {
  const cache = new Map<string, number>();
  return (text, font) => {
    const shown = shownText(text, font);
    const key = `${cssFont(font)}|${font.tracking ?? 0}|${shown}`;
    const known = cache.get(key);
    if (known !== undefined) {
      cache.delete(key);
      cache.set(key, known);
      return known;
    }
    context.font = cssFont(font);
    if ("fontKerning" in context) context.fontKerning = "none";
    const width = context.measureText(shown).width + trackingWidth(shown, font);
    cache.set(key, width);
    if (cache.size > measureCacheSize) cache.delete(cache.keys().next().value!);
    return width;
  };
}

/** Whether a bundled face holds every character of the text as drawn (NFC, caps applied). */
export function isBundledText(text: string, font: VizFont): boolean {
  return coveredRuns(shownText(text, font), font.family).every((run) => run.covered);
}

/**
 * The measure a chart lays out with (A1): the committed table for a text the bundled face holds
 * entirely, always; for a text that holds a character it lacks, the canvas when there is one (after
 * `document.fonts.ready`), else the table's advance by class. Pure given its canvas.
 */
export function layoutMeasure(canvas: MeasureText | null): MeasureText {
  return (text, font) =>
    canvas && !isBundledText(text, font) ? canvas(text, font) : tableMeasure(text, font);
}

/** The other-branch arrow (U+2197): a chart draws it as an SVG path, never as a character. */
export const otherBranchArrow = "↗";

/**
 * A measure that gives the other-branch arrow its fixed slot (T200 review round 6): a text whose
 * only characters the bundled faces lack are arrows is measured by the table, the arrow taking the
 * table's class advance (1.3 em) wherever it stands (start, middle, end, alone, as a wrap's
 * candidate lines leave it), so the canvas never measures a glyph that is drawn as a path. Any
 * other text goes to `measure`. The dial, the sample and every chart that draws the arrow lay out
 * with it.
 */
export function withArrowSlot(measure: MeasureText): MeasureText {
  // Summed as the round-5 sample did (the words between "↗ " slots, then the slots), so its
  // layouts stay byte-identical; a bare arrow (a wrap's last word) takes the same advance.
  const split = (text: string, by: string, font: VizFont, part: (text: string) => number) => {
    const parts = text.split(by);
    return (
      parts.reduce((sum, each) => sum + (each ? part(each) : 0), 0) +
      (parts.length - 1) * tableMeasure(by, font)
    );
  };
  return (text, font) =>
    text.includes(otherBranchArrow) && isBundledText(text.split(otherBranchArrow).join(""), font)
      ? split(text, `${otherBranchArrow} `, font, (part) =>
          split(part, otherBranchArrow, font, (words) => tableMeasure(words, font))
        )
      : measure(text, font);
}

/**
 * One character of every `unicode-range` the stylesheet declares for the bundled faces (Inter and
 * Source Serif 4 from `@fontsource-variable`: latin, latin-ext, cyrillic-ext, cyrillic, greek,
 * greek-ext, vietnamese), so `document.fonts.load` fetches every subset file before the canvas
 * measures, and the drift probe and the unbundled-text measure never see a half-loaded face.
 */
export const preloadText = "AaĀѢЖΔἀạ";

/** The faces and weights the canvas must have loaded before it measures. */
const preload: readonly VizFont[] = vizFontWeights.flatMap((weight) => [
  { family: "ui" as const, size: 13, weight },
  { family: "reading" as const, size: 20, weight }
]);

let canvasMeasure: Promise<MeasureText> | null = null;

/**
 * The canvas measure (`contextMeasure`) once every declared subset of the bundled faces is loaded
 * at every chart weight and `document.fonts.ready` has resolved. One promise per window. Rejects
 * where there is no canvas (a server render, a test).
 */
export function loadCanvasMeasure(): Promise<MeasureText> {
  canvasMeasure ??= (async () => {
    if (typeof document === "undefined") throw new Error("no document to measure text in");
    await Promise.all(preload.map((font) => document.fonts.load(cssFont(font), preloadText)));
    await document.fonts.ready;
    const context = document.createElement("canvas").getContext("2d");
    if (!context) throw new Error("no 2D canvas to measure text in");
    return contextMeasure(context);
  })();
  return canvasMeasure;
}

/**
 * What a chart lays out with and where it came from (A1). With a canvas, `measure` is
 * `layoutMeasure`: the table for every bundled text, the canvas for an unbundled one (`source`
 * "canvas"). Without one it is the caller's fallback (the table): "fallback" in a server render,
 * where there is no canvas by design, "failed" in a renderer whose canvas or fonts failed (a
 * chart that probes, as the primitives screen, then says so). `probe` is the canvas itself, for
 * the drift check only; null without one. `measure` is null while the canvas is loading (or failed
 * with no fallback), so a chart shows its loading state and no label with an unbundled character
 * moves after it is first drawn.
 */
export interface VizMeasureState {
  measure: MeasureText | null;
  probe: MeasureText | null;
  source: "canvas" | "fallback" | "failed" | null;
}

const waiting: VizMeasureState = { measure: null, probe: null, source: null };

/**
 * The hook behind `VizMeasureState`. `fallback` is the measure to answer with when there is no
 * canvas; it is read through a ref, so a caller may pass an inline function without re-running the
 * load (T200 review round 5, B2), and the state is set only when the measure or its source changes.
 */
export function useVizMeasureState(fallback?: MeasureText): VizMeasureState {
  const fallbackRef = useRef(fallback);
  const [state, setState] = useState<VizMeasureState>(() =>
    typeof document === "undefined" && fallback
      ? { measure: fallback, probe: null, source: "fallback" }
      : waiting
  );
  // Declared before the load, so the load reads this render's fallback.
  useEffect(() => {
    fallbackRef.current = fallback;
  });
  useEffect(() => {
    let live = true;
    const settle = (next: VizMeasureState) =>
      setState((current) =>
        current.source === next.source && current.probe === next.probe ? current : next
      );
    loadCanvasMeasure().then(
      (canvas) => {
        if (live) settle({ measure: layoutMeasure(canvas), probe: canvas, source: "canvas" });
      },
      () => {
        const given = fallbackRef.current;
        if (live && given)
          settle({
            measure: given,
            probe: null,
            source: typeof document === "undefined" ? "fallback" : "failed"
          });
      }
    );
    return () => {
      live = false;
    };
  }, []);
  return state;
}

/** `useVizMeasureState(fallback).measure`: what a chart lays out with, or null while loading. */
export function useVizMeasure(fallback?: MeasureText): MeasureText | null {
  return useVizMeasureState(fallback).measure;
}
