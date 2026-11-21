import { useEffect, useState } from "react";

import metrics from "./font-metrics.json";

/**
 * How a chart measures text (F6 T200, D17). Every label is placed by its measured box, so the one
 * question "how wide is this text in this font" has one seam: a `MeasureText` port. In the renderer
 * it is the canvas (`measureText` once the bundled faces are loaded); in tests, which run without a
 * DOM, it is the committed table `font-metrics.json` (advance widths of the bundled WOFF2 files at
 * the chart weights, written by `scripts/screens/fixtures/gen-font-metrics.ts`). The two agree
 * within 2 px (the primitives screen writes the largest gap to `data-label-drift-px`).
 *
 * The port answers the drawn width, without any safety margin; the LabelBoard grows its boxes by
 * `measureMargin` (3 %) for both measures alike. A character neither bundled face holds (an arrow
 * such as "↗", a symbol) is never measured through the system's fallback font, which differs by
 * machine: both measures give it the table's fixed `fallbackAdvanceEm`, so a layout does not depend
 * on what else is installed.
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

/** The text as it is drawn: the locale's capitals for a caps font. */
export function shownText(text: string, font: VizFont, locale = "pt-BR"): string {
  return font.caps ? text.toLocaleUpperCase(locale) : text;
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
    units += at === undefined ? table.unitsPerEm * fallbackAdvanceEm : advances[at]!;
  }
  return (units / table.unitsPerEm) * font.size + trackingWidth(shown, font);
};

/** The CSS `font` shorthand of a `VizFont` (canvas and SVG `style`). */
export function cssFont(font: VizFont): string {
  return `${font.weight} ${font.size}px ${vizFontFamilies[font.family]}`;
}

/**
 * The style of a measured chart text (SVG `<text>` or an HTML label placed by the LabelBoard): the
 * font, its tracking, and no kerning. The table holds advances only, so a label is drawn as it was
 * measured; with kerning the drawing is up to ~4 px narrower than its box (Inter's pairs around
 * quotes and capitals), which the drift bar (≤2 px) does not allow. Caps are already in the text
 * (`shownText`).
 */
export function vizTextStyle(font: VizFont): {
  font: string;
  fontKerning: "none";
  letterSpacing?: string;
} {
  const style = { font: cssFont(font), fontKerning: "none" as const };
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

/**
 * A measure over a 2D canvas context. Characters the bundled faces hold are measured by the canvas
 * (no kerning, as they are drawn); the others take `fallbackAdvanceEm`, as in the table. Exported
 * for tests.
 */
export function contextMeasure(context: MeasureContext): MeasureText {
  const cache = new Map<string, number>();
  return (text, font) => {
    const shown = shownText(text, font);
    const key = `${cssFont(font)}|${font.tracking ?? 0}|${shown}`;
    const known = cache.get(key);
    if (known !== undefined) return known;
    context.font = cssFont(font);
    if ("fontKerning" in context) context.fontKerning = "none";
    let width = 0;
    for (const run of coveredRuns(shown, font.family))
      width += run.covered
        ? context.measureText(run.text).width
        : [...run.text].length * fallbackAdvanceEm * font.size;
    width += trackingWidth(shown, font);
    cache.set(key, width);
    return width;
  };
}

/** The faces and weights the canvas must have loaded before it measures. */
const preload: readonly VizFont[] = vizFontWeights.flatMap((weight) => [
  { family: "ui" as const, size: 13, weight },
  { family: "reading" as const, size: 20, weight }
]);

let canvasMeasure: Promise<MeasureText> | null = null;

/**
 * The renderer's measure: a canvas context once `document.fonts.ready` has resolved and the
 * bundled faces are loaded at every chart weight. One promise per window; it never re-measures a
 * text it measured. Rejects where there is no canvas (tests use `tableMeasure`).
 */
export function loadCanvasMeasure(): Promise<MeasureText> {
  canvasMeasure ??= (async () => {
    if (typeof document === "undefined") throw new Error("no document to measure text in");
    await Promise.all(preload.map((font) => document.fonts.load(cssFont(font), "Aa")));
    await document.fonts.ready;
    const context = document.createElement("canvas").getContext("2d");
    if (!context) throw new Error("no 2D canvas to measure text in");
    return contextMeasure(context);
  })();
  return canvasMeasure;
}

/**
 * The measure a chart lays out with: `null` until the canvas measure is ready (the chart shows its
 * loading state meanwhile, so no label moves after it is first drawn). Where no canvas exists (a
 * test renders on the server) it answers `fallback` at once when one is given.
 */
export function useVizMeasure(fallback?: MeasureText): MeasureText | null {
  const [measure, setMeasure] = useState<MeasureText | null>(() =>
    typeof document === "undefined" ? (fallback ?? null) : null
  );
  useEffect(() => {
    let live = true;
    loadCanvasMeasure().then(
      (ready) => {
        if (live) setMeasure(() => ready);
      },
      () => {
        if (live && fallback) setMeasure(() => fallback);
      }
    );
    return () => {
      live = false;
    };
  }, [fallback]);
  return measure;
}
