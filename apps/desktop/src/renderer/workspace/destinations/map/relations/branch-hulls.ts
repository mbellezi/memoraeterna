/**
 * The tinted hull of each topic on the Map › Grafo's notes view (palette option B, D84 (1)): "a
 * topic is an AREA, a relation is a LINE". A hull is the convex hull of the topic's dots on screen,
 * drawn with a round pad around it (a filled polygon stroked with a wide round line), under the
 * lines and the dots, in the topic's tint (`--graph-topic-*`) with a thin `--border-subtle` edge.
 * Pure and deterministic: the same dots give the same hull, in the same order, every frame.
 */
import {
  distanceToBox,
  distanceToSegment,
  segmentLengthInBox,
  type Box,
  type Segment
} from "../../../../components/viz/label-board";

export interface HullDot {
  readonly x: number;
  readonly y: number;
  readonly r: number;
}

export interface TopicHull {
  readonly id: string;
  readonly colourIndex: number;
  /** The hull's corners in screen pixels, counter-clockwise; one or two points for a tiny topic. */
  readonly points: readonly { x: number; y: number }[];
  /** How far the area reaches past the hull's corners: the largest dot's radius plus the pad. */
  readonly pad: number;
}

/** The room the area keeps around a topic's outermost dots, in CSS pixels. */
export const topicHullPad = 12;

function cross(
  o: { x: number; y: number },
  a: { x: number; y: number },
  b: { x: number; y: number }
): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

/** The convex hull (Andrew's monotone chain); duplicates are dropped, ties broken by x then y. */
export function convexHull(
  points: readonly { x: number; y: number }[]
): { x: number; y: number }[] {
  const sorted = [...points]
    .map((point) => ({ x: point.x, y: point.y }))
    .sort((a, b) => a.x - b.x || a.y - b.y)
    .filter((point, index, list) => {
      const before = list[index - 1];
      return !before || before.x !== point.x || before.y !== point.y;
    });
  if (sorted.length <= 2) return sorted;
  const lower: { x: number; y: number }[] = [];
  for (const point of sorted) {
    while (lower.length >= 2 && cross(lower.at(-2)!, lower.at(-1)!, point) <= 0) lower.pop();
    lower.push(point);
  }
  const upper: { x: number; y: number }[] = [];
  for (const point of [...sorted].reverse()) {
    while (upper.length >= 2 && cross(upper.at(-2)!, upper.at(-1)!, point) <= 0) upper.pop();
    upper.push(point);
  }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

/**
 * One hull per topic that has dots on screen and a colour, in the order of the topics' ids so the
 * overlap of two areas is the same in every frame.
 */
export function topicHulls(
  dots: readonly (HullDot & { readonly group?: string | null | undefined })[],
  colourOf: (group: string) => number | null | undefined,
  pad: number = topicHullPad
): TopicHull[] {
  const byGroup = new Map<string, HullDot[]>();
  for (const dot of dots) {
    if (dot.group === null || dot.group === undefined) continue;
    const list = byGroup.get(dot.group) ?? [];
    list.push(dot);
    byGroup.set(dot.group, list);
  }
  const hulls: TopicHull[] = [];
  for (const id of [...byGroup.keys()].sort()) {
    const colourIndex = colourOf(id);
    if (colourIndex === null || colourIndex === undefined) continue;
    const list = byGroup.get(id)!;
    hulls.push({
      id,
      colourIndex,
      points: convexHull(list),
      pad: Math.max(...list.map((dot) => dot.r)) + pad
    });
  }
  return hulls;
}

/**
 * How far a box stands from a hull's polygon (its corners, before the pad), 0 when they meet: a box
 * clear of a topic's area keeps at least the hull's `pad` (a topic's name never sits on another
 * topic's tint).
 */
export function boxToHull(box: Box, points: readonly { x: number; y: number }[]): number {
  if (points.length === 0) return Infinity;
  const corners = [
    { x: box.x0, y: box.y0 },
    { x: box.x1, y: box.y0 },
    { x: box.x1, y: box.y1 },
    { x: box.x0, y: box.y1 }
  ];
  const edges: Segment[] = points.map((point, index) => {
    const next = points[(index + 1) % points.length]!;
    return { x1: point.x, y1: point.y, x2: next.x, y2: next.y };
  });
  // A corner of the box inside the polygon (counter-clockwise in screen space: every cross >= 0, or
  // every cross <= 0 for the other winding).
  if (points.length >= 3) {
    const sides = (p: { x: number; y: number }) =>
      edges.map(
        (edge) => (edge.x2 - edge.x1) * (p.y - edge.y1) - (edge.y2 - edge.y1) * (p.x - edge.x1)
      );
    for (const corner of corners) {
      const crosses = sides(corner);
      if (crosses.every((value) => value >= 0) || crosses.every((value) => value <= 0)) return 0;
    }
  }
  let least = Infinity;
  for (const edge of edges) {
    if (segmentLengthInBox(edge, box, 0) > 0) return 0;
    least = Math.min(
      least,
      distanceToBox({ x: edge.x1, y: edge.y1 }, box),
      distanceToBox({ x: edge.x2, y: edge.y2 }, box),
      ...corners.map((corner) => distanceToSegment(corner, edge))
    );
  }
  return least;
}

/** Traces a hull's polygon (a point or a segment for one or two dots) on `context`. */
export function traceHull(context: CanvasRenderingContext2D, hull: TopicHull): void {
  context.beginPath();
  const [first, ...rest] = hull.points;
  if (!first) return;
  context.moveTo(first.x, first.y);
  if (rest.length === 0) context.lineTo(first.x + 0.01, first.y);
  for (const point of rest) context.lineTo(point.x, point.y);
  context.closePath();
}

/**
 * Draws the hulls: first every edge (a round stroke one pixel wider than the area in the edge ink),
 * then every area (the same stroke and the polygon filled in the tint), so two touching areas meet
 * at a thin line and no edge is drawn over another topic's tint.
 */
export function drawTopicHulls(
  context: CanvasRenderingContext2D,
  hulls: readonly TopicHull[],
  tint: (colourIndex: number) => string,
  edge: string
): void {
  context.save();
  context.lineJoin = "round";
  context.lineCap = "round";
  for (const hull of hulls) {
    traceHull(context, hull);
    context.lineWidth = hull.pad * 2 + 2;
    context.strokeStyle = edge;
    context.stroke();
  }
  for (const hull of hulls) {
    traceHull(context, hull);
    context.lineWidth = hull.pad * 2;
    context.strokeStyle = tint(hull.colourIndex);
    context.stroke();
    context.fillStyle = tint(hull.colourIndex);
    context.fill();
  }
  context.restore();
}
