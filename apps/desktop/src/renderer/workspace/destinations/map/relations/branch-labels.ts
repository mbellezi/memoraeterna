import {
  LabelBoard,
  anchorsAround,
  type Box,
  type LabelRequest,
  type LabelSide,
  type PlacedLabel
} from "../../../../components/viz/label-board";
import type { MeasureText } from "../../../../components/viz/font-metrics";
import {
  graphLabelFocusFont,
  graphLabelFont,
  graphLabelLayout
} from "../../../../components/graph/labels";

/**
 * Which labels the Map › Grafo's canvas names, and where (F6 D8, D17, FU-13): the LabelBoard places
 * them, with the committed font metrics, from the marks as they stand on screen this frame, so no
 * two labels overlap, none covers a dot, none is cut inside a word and a title cut for want of room
 * never ends on a function word before its "…". Sigma's own label grid is off; this decides.
 *
 * A pure function of the frame: no DOM, no timer, no random choice (ties break by ID), so the same
 * frame gives the same labels. The note in focus (under the pointer, on the keyboard cursor or
 * chosen) is always named, whole where it can be (three lines); the notes it is connected to come
 * next, then the rest by their connections. Zoomed out, the topic groups are named instead.
 */

/** The note labels asked for each frame at most: what a canvas can hold is far fewer. */
export const branchLabelCandidates = 100;
/** Space kept clear along the canvas's edges, in CSS pixels. */
export const branchLabelMargin = 4;

export interface BranchLabelMark {
  id: string;
  /** What is written: a note's title, or a topic group's name. */
  text: string;
  /** The mark's centre on the canvas, in CSS pixels, and its radius. */
  x: number;
  y: number;
  r: number;
  /** Connections of a note (its rank when nothing is emphasised); the notes of a group. */
  weight: number;
  /** The emphasised note itself (hover, cursor or choice). */
  focus?: boolean;
  /** A note connected to the emphasised one. */
  near?: boolean;
}

export interface BranchLabelFrame {
  width: number;
  height: number;
  locale: string;
  measure: MeasureText;
  /** The notes drawn this frame, or the topic groups when zoomed out; never both. */
  marks: readonly BranchLabelMark[];
  /** Areas labels keep out of (the zoom controls). */
  zones?: readonly Box[];
  /** Last frame's places by mark ID, kept while they still hold (no flicker while the camera moves). */
  previous?: ReadonlyMap<string, { anchor: string; form: number }> | null;
}

export interface BranchLabelResult {
  placed: readonly PlacedLabel[];
  /** Marks asked for that no place could hold: they stay unnamed on the canvas (named in the readout and the table). */
  refused: readonly string[];
  /** Every overlap or label outside the frame, as sentences; empty for a clean board. */
  audit: readonly string[];
  /** How many marks were asked for (the visible ones, at most `branchLabelCandidates`). */
  asked: number;
}

const noteSides: readonly LabelSide[] = ["below", "above", "right", "left"];

/** The ids of the marks asked for, in priority order: focus, its neighbours, then the most connected. */
export function rankMarks(marks: readonly BranchLabelMark[]): BranchLabelMark[] {
  return [...marks].sort(
    (a, b) =>
      Number(b.focus ?? false) - Number(a.focus ?? false) ||
      Number(b.near ?? false) - Number(a.near ?? false) ||
      b.weight - a.weight ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}

export function layoutBranchLabels(frame: BranchLabelFrame): BranchLabelResult {
  const { width, height } = frame;
  const board = new LabelBoard({
    width,
    height,
    measure: frame.measure,
    locale: frame.locale,
    margin: branchLabelMargin
  });
  const onScreen = frame.marks.filter(
    (mark) =>
      mark.x + mark.r >= 0 &&
      mark.x - mark.r <= width &&
      mark.y + mark.r >= 0 &&
      mark.y - mark.r <= height
  );
  for (const mark of onScreen) board.addMark(mark.id, { x: mark.x, y: mark.y, r: mark.r });
  frame.zones?.forEach((zone, index) => board.addZone(`zone:${index}`, zone));
  const asked = rankMarks(onScreen).slice(0, branchLabelCandidates);
  const requests: LabelRequest[] = asked.map((mark, index) => {
    const focus = mark.focus === true;
    const dot = { x: mark.x, y: mark.y, r: mark.r };
    const previous = frame.previous?.get(mark.id) ?? null;
    return {
      id: mark.id,
      priority: index,
      // The note in focus is always named; the rest where there is room.
      ...(focus ? { required: true } : {}),
      text: {
        text: mark.text,
        font: focus ? graphLabelFocusFont : graphLabelFont,
        lineHeight: graphLabelLayout.lineHeight,
        maxLines: focus ? graphLabelLayout.focusMaxLines : graphLabelLayout.maxLines,
        maxWidth: focus ? graphLabelLayout.focusMaxWidth : graphLabelLayout.maxWidth,
        // A cut title keeps two words at least: a lone word says nothing (the table has the title).
        minCutWords: 2
      },
      anchors: anchorsAround(dot, { sides: noteSides, gap: graphLabelLayout.gap }),
      target: dot,
      ...(previous ? { previous } : {})
    };
  });
  board.placeAll(requests);
  return {
    placed: board.placed,
    refused: board.refused,
    audit: board.audit(),
    asked: asked.length
  };
}

/** What the next frame keeps of this one: each label's anchor and form. */
export function rememberPlaces(
  placed: readonly PlacedLabel[]
): ReadonlyMap<string, { anchor: string; form: number }> {
  return new Map(
    placed.flatMap((label) =>
      label.anchorName === undefined
        ? []
        : [[label.id, { anchor: label.anchorName, form: label.form }] as const]
    )
  );
}
