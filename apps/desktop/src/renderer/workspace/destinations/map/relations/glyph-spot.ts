import { distanceToBox, type Box } from "../../../../components/viz/label-board";
import { midpointGlyph, midpointOf } from "./branch-sigma";

/** The gap a glyph's disc keeps from any label's box, in CSS px. */
export const glyphClearance = 2;
/** How far along its line a glyph is tried from the midpoint, in CSS px steps. */
const glyphStep = 4;

type Mark = { x: number; y: number; size: number };

/**
 * Where a relation's kind glyph is drawn when labels and topic names stand in the frame (FULLW I3): the
 * midpoint of the line when its disc is clear of every `blockers` box (a note label, a topic's name, a
 * band's count), else the nearest free point along the same line, trying either side in turn, else null
 * (the glyph is dropped: the label is not covered). Never off the visible part of the line, and null
 * wherever the line is too short to carry a glyph at all (`midpointOf`).
 */
export function glyphSpot(
  source: Mark,
  target: Mark,
  blockers: readonly Box[],
  size = 1
): { x: number; y: number } | null {
  const middle = midpointOf(source, target);
  if (!middle) return null;
  const reach = midpointGlyph.radius * size + glyphClearance;
  const clear = (point: { x: number; y: number }) =>
    blockers.every((box) => distanceToBox(point, box) >= reach);
  if (clear(middle)) return middle;
  const length = Math.hypot(target.x - source.x, target.y - source.y);
  const ux = (target.x - source.x) / length;
  const uy = (target.y - source.y) / length;
  // The visible part of the line: between the two dots' edges, the disc kept inside it.
  const room = (length - source.size - target.size) / 2 - midpointGlyph.radius * size;
  for (let shift = glyphStep; shift <= room; shift += glyphStep)
    for (const sign of [-1, 1]) {
      const point = { x: middle.x + ux * shift * sign, y: middle.y + uy * shift * sign };
      if (clear(point)) return point;
    }
  return null;
}
