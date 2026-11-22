import type { PlacedLabel } from "../viz/label-board";
import type { VizFont } from "../viz/font-metrics";
import type { GraphPalette } from "./graph-tokens";
import { graphTypography } from "./view-model";

/**
 * Node labels of a graph that reads the theme (design record 4.1 and 7.5; F6 D8, D17): the LabelBoard
 * decides which labels there is room for and where each stands (`viz/label-board.ts`, laid out with
 * the committed font metrics, never with a DOM measure), and this file draws what it placed: every
 * line in ink on an opaque plate of the canvas colour, so a label stays legible over the lines it
 * crosses in either theme (the plate hides a line between words and inside letters; there is no
 * translucent plate, receding marks step down the ink ranks instead). Only the person's own text is
 * drawn here (a note's title or a topic's name): a title too long for its lines is cut at a word
 * with "…", never after a function word; the full title is in the readout, the table and the
 * keyboard description.
 */

export const graphLabelLayout = {
  /** The widest a line may be, in CSS pixels. */
  maxWidth: 148,
  /** The most lines a title takes before it is cut. */
  maxLines: 2,
  lineHeight: 14,
  /** The note under the pointer, on the keyboard cursor or chosen: named whole where it can be read. */
  focusMaxWidth: 232,
  focusMaxLines: 3,
  plateRadius: 3,
  /** Space between the dot's edge and the label's box. */
  gap: 4
} as const;

/** The font a graph label is measured and drawn in: Inter 12 at the graph's label weight. */
export const graphLabelFont: VizFont = { family: "ui", size: 12, weight: 500 };
/** The same face for the note in focus, one step heavier. */
export const graphLabelFocusFont: VizFont = { family: "ui", size: 12, weight: 650 };

/** The part of a canvas context a label needs, so a test records the calls with no DOM. */
export interface LabelContext {
  font: string;
  fillStyle: string | CanvasGradient | CanvasPattern;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
  strokeStyle: string | CanvasGradient | CanvasPattern;
  lineWidth: number;
  lineJoin: CanvasLineJoin;
  fillText(text: string, x: number, y: number): void;
  strokeText(text: string, x: number, y: number): void;
  beginPath(): void;
  roundRect(x: number, y: number, width: number, height: number, radius: number): void;
  fill(): void;
}

/** The CSS font of a `VizFont` for a canvas (the graph draws the interface face only). */
export function graphLabelCss(font: VizFont): string {
  return `${font.weight} ${font.size}px ${graphTypography.labelFont}`;
}

/**
 * Draws one placed label: its plate (the box the board kept clear, in the canvas colour), then each
 * line in `ink` at the board's alignment. Returns the lines it drew (for tests).
 */
/** The halo round a note's label, in px: the surface colour, outside the glyph (round 6, G4). */
export const graphLabelHalo = 2;

export function drawPlacedLabel(
  context: LabelContext,
  label: Pick<PlacedLabel, "box" | "left" | "top" | "textX" | "align" | "text">,
  ink: string,
  palette: Pick<GraphPalette, "canvas">,
  font: VizFont = graphLabelFont
): string[] {
  const { box, text } = label;
  context.beginPath();
  context.roundRect(box.x0, box.y0, box.x1 - box.x0, box.y1 - box.y0, graphLabelLayout.plateRadius);
  context.fillStyle = palette.canvas;
  context.fill();
  context.font = graphLabelCss(font);
  context.textAlign = label.align === "start" ? "left" : label.align === "end" ? "right" : "center";
  context.textBaseline = "middle";
  context.fillStyle = ink;
  const drawn: string[] = [];
  // A halo in the surface colour under the letters (round 6, G4): 2 px all round the glyphs, so a line
  // that runs under the plate's edge never runs through a letter. Both themes: it is the canvas's own.
  context.lineJoin = "round";
  context.lineWidth = graphLabelHalo * 2;
  text.lines.forEach((line, index) => {
    const value = line.runs.map((run) => run.text).join("");
    const y = label.top + index * text.lineHeight + text.lineHeight / 2;
    context.strokeStyle = palette.canvas;
    context.strokeText(value, label.textX, y);
    context.fillStyle = ink;
    context.fillText(value, label.textX, y);
    drawn.push(value);
  });
  return drawn;
}
