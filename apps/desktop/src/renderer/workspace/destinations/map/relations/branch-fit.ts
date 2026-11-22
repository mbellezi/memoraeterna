import type { MeasureText } from "../../../../components/viz/font-metrics";
import type { Box, WorkCounter } from "../../../../components/viz/label-board";
import { clusterMarks, namesPlanOf, type BranchLabelMark } from "./branch-labels";

/**
 * The notes view's fit (T214 round 6, G2): the dots fit the frame less the room the topics' names
 * need. The fit tries a growing reserve, per side, on top of the base margins (the controls and the
 * edge): the first reserve at which every name stands by every rule (`branch-names.ts`: outer side,
 * touching or on a leader of its own length, whole, none within 8 px of another, its own cluster the
 * nearest) is the fit. A frame too small for its names gets the largest reserve and says so.
 *
 * Pure: the points are the notes' places on the screen under ANY camera; the fit is the similarity
 * (a scale and a shift) that carries them into the inner box. The canvas applies it to its camera;
 * the tests apply it to the same shaped positions.
 */

export interface FitMargins {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface FitPoint {
  id: string;
  x: number;
  y: number;
  r: number;
  group: string | null;
}

export interface NotesFit {
  /** How much the points grow (or shrink) to fill the inner box. */
  scale: number;
  /** The middle of the points' extent, where they stand now. */
  from: { x: number; y: number };
  /** The middle of the inner box, where that middle goes. */
  to: { x: number; y: number };
  /** The reserve added to every side beyond the base margins, in px. */
  extra: number;
  /** Every name stands by every rule at this reserve. */
  strict: boolean;
}

/** The reserves tried, smallest first. */
export const fitReserves = [0, 12, 24, 40, 56, 72, 92, 116, 144] as const;

export interface FitInput {
  points: readonly FitPoint[];
  frame: { width: number; height: number };
  base: FitMargins;
  textOf: (group: string) => string;
  locale: string;
  measure: MeasureText;
  zones: readonly Box[];
  work?: WorkCounter;
}

/** The place a point has under a fit. */
export function applyFit(point: { x: number; y: number }, fit: NotesFit): { x: number; y: number } {
  return {
    x: fit.to.x + (point.x - fit.from.x) * fit.scale,
    y: fit.to.y + (point.y - fit.from.y) * fit.scale
  };
}

/** The similarity that carries the points' extent into the inner box at a reserve. */
export function fitAt(input: FitInput, extra: number): Omit<NotesFit, "strict"> {
  const { width, height } = input.frame;
  const box = {
    x0: input.base.left + extra,
    y0: input.base.top + extra,
    x1: width - input.base.right - extra,
    y1: height - input.base.bottom - extra
  };
  const xs = input.points.map((point) => point.x);
  const ys = input.points.map((point) => point.y);
  const [left, right, top, bottom] = [
    Math.min(...xs),
    Math.max(...xs),
    Math.min(...ys),
    Math.max(...ys)
  ];
  // The dots are not points: the biggest one's radius is kept inside the box too.
  const rim = Math.max(0, ...input.points.map((point) => point.r));
  const scale = Math.min(
    (box.x1 - box.x0 - 2 * rim) / Math.max(1, right - left),
    (box.y1 - box.y0 - 2 * rim) / Math.max(1, bottom - top)
  );
  return {
    scale: Number.isFinite(scale) && scale > 0 ? scale : 1,
    from: { x: (left + right) / 2, y: (top + bottom) / 2 },
    to: { x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2 },
    extra
  };
}

/** The inner box the dots keep, at the least, in each direction: no reserve squeezes the picture below it. */
export const fitInnerMin = { width: 180, height: 140 } as const;

export function planNotesFit(input: FitInput): NotesFit {
  if (input.points.length === 0)
    return { scale: 1, from: { x: 0, y: 0 }, to: { x: 0, y: 0 }, extra: 0, strict: true };
  let best: { fit: NotesFit; broken: number } | null = null;
  for (const extra of fitReserves) {
    const { width, height } = input.frame;
    const inner = {
      width: width - input.base.left - input.base.right - 2 * extra,
      height: height - input.base.top - input.base.bottom - 2 * extra
    };
    // The picture never shrinks to a speck for the sake of its names: past this the best fit so far stands.
    if (best !== null && (inner.width < fitInnerMin.width || inner.height < fitInnerMin.height))
      break;
    const fit = fitAt(input, extra);
    const marks: BranchLabelMark[] = input.points.map((point) => ({
      id: point.id,
      text: "",
      weight: 0,
      r: point.r,
      group: point.group,
      ...applyFit(point, { ...fit, strict: true })
    }));
    const clusters = clusterMarks(marks, input.frame, input.textOf);
    const plan = namesPlanOf(
      {
        width,
        height,
        locale: input.locale,
        measure: input.measure,
        zones: input.zones,
        ...(input.work ? { work: input.work } : {})
      },
      marks,
      clusters
    );
    const candidate = { ...fit, strict: plan.strict };
    if (plan.strict) return candidate;
    if (best === null || plan.relaxed.length < best.broken)
      best = { fit: candidate, broken: plan.relaxed.length };
  }
  return best!.fit;
}
