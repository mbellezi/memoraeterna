import { formatCount } from "../../../../components/viz/headline";
import type { MeasureText } from "../../../../components/viz/font-metrics";
import { boxesOverlap, distanceToBox, type Box } from "../../../../components/viz/label-board";
import { branchConfig } from "./branch-config";
import type { TopicLine } from "./branch-model";
import { superEdgeThickness } from "./branch-sigma";

/**
 * The bands of the notes view at rest (T214 round 6 G1, round 7 H1-H4): one band for each pair of
 * topics, from the middle of one cluster to the middle of the other, clipped where each cluster's own
 * dots end. The `bandsCounted` thickest pairs are bands as thick as their decided connections (the topic
 * view's scale and numbers) and carry the count at their middle; the rest are hairlines with no count.
 * A band that would cross a THIRD cluster is bent once around it (a quadratic curve, on the side with
 * more room); where one bend cannot clear every third cluster it stays straight. Pure and deterministic.
 */

export interface BandDot {
  x: number;
  y: number;
  r: number;
}

export interface Pt {
  x: number;
  y: number;
}

export interface Band {
  a: string;
  b: string;
  count: number;
  dashed: boolean;
  /** One of the thickest pairs: drawn as a band and counted. The others are hairlines. */
  thick: boolean;
  /** The stroke's width in px: the pair's thickness, or 1 for a hairline. */
  width: number;
  from: Pt;
  to: Pt;
  /** The control point of the one bend, when the band goes around a third cluster. */
  control?: Pt;
  /** The band could not clear every third cluster with one bend: it is straight. */
  blocked: boolean;
  /** The names' plates (grown by the gap) the stroke is cut at when drawn: it never shows through or touches one. */
  clear?: Box[];
  /** Where the count stands, and its plate (a counted band whose count found a free place). */
  countLabel?: { text: string; at: Pt; box: Box };
}

/** The point of a band at t (0 to 1). */
export function bandAt(band: Pick<Band, "from" | "to" | "control">, t: number): Pt {
  const { from, to, control } = band;
  if (!control) return { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };
  const u = 1 - t;
  return {
    x: u * u * from.x + 2 * u * t * control.x + t * t * to.x,
    y: u * u * from.y + 2 * u * t * control.y + t * t * to.y
  };
}

/** Points along a band, evenly in t. */
export function bandPoints(band: Pick<Band, "from" | "to" | "control">, steps = 24): Pt[] {
  return Array.from({ length: steps + 1 }, (_, index) => bandAt(band, index / steps));
}

/** The stroke of every band as boxes labels keep out of: each point of the band widened by half its width and `pad` px. */
export function bandZones(bands: readonly Band[], pad = branchConfig.bandPad): Box[] {
  const zones: Box[] = [];
  for (const band of bands) {
    const half = band.width / 2 + pad;
    const length = Math.hypot(band.to.x - band.from.x, band.to.y - band.from.y);
    // Points no further apart than the stroke's half width: the squares overlap, the stroke is covered.
    const steps = Math.max(2, Math.ceil(length / Math.max(2, half)));
    for (const point of bandPoints(band, steps))
      zones.push({
        x0: point.x - half,
        y0: point.y - half,
        x1: point.x + half,
        y1: point.y + half
      });
  }
  return zones;
}

export interface BandCluster {
  id: string;
  dots: readonly BandDot[];
}

export interface Measured {
  id: string;
  middle: Pt;
  dots: readonly BandDot[];
  /** The radius of the cluster's clipped disc: the reach of most of its dots from the middle. */
  radius: number;
}

export function measureCluster(cluster: BandCluster): Measured | null {
  if (cluster.dots.length === 0) return null;
  const middle = {
    x: cluster.dots.reduce((sum, dot) => sum + dot.x, 0) / cluster.dots.length,
    y: cluster.dots.reduce((sum, dot) => sum + dot.y, 0) / cluster.dots.length
  };
  const reaches = cluster.dots
    .map((dot) => Math.hypot(dot.x - middle.x, dot.y - middle.y) + dot.r)
    .sort((p, q) => p - q);
  return {
    id: cluster.id,
    middle,
    dots: cluster.dots,
    radius: reaches[Math.floor(branchConfig.bandClipShare * (reaches.length - 1))]! + 2
  };
}

/** Where a cluster's own dots end along a direction: the band starts just beyond most of them. */
function reach(cluster: Measured, ux: number, uy: number): number {
  const along = cluster.dots
    .map((dot) => (dot.x - cluster.middle.x) * ux + (dot.y - cluster.middle.y) * uy + dot.r)
    .sort((p, q) => p - q);
  return along[Math.floor(branchConfig.bandClipShare * (along.length - 1))]! + 2;
}

/** The distance of a point from a segment, and where along it (0 to 1) the nearest point is. */
function toSegment(point: Pt, from: Pt, to: Pt): { distance: number; along: number } {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length2 = dx * dx + dy * dy || 1;
  const along = Math.max(
    0,
    Math.min(1, ((point.x - from.x) * dx + (point.y - from.y) * dy) / length2)
  );
  return {
    distance: Math.hypot(point.x - (from.x + dx * along), point.y - (from.y + dy * along)),
    along
  };
}

/** Whether a path keeps `gap` px outside a cluster's clipped disc. */
function clears(
  path: Pick<Band, "from" | "to" | "control">,
  third: Measured,
  gap: number
): boolean {
  return bandPoints(path).every(
    (point) => Math.hypot(point.x - third.middle.x, point.y - third.middle.y) >= third.radius + gap
  );
}

/**
 * The path between two clusters: straight when no third cluster is in the way; else one quadratic bend
 * to the side away from the blockers, the smallest that clears them all; else straight, `blocked`.
 */
export function bandPath(
  one: Measured,
  other: Measured,
  thirds: readonly Measured[],
  bounds?: { width: number; height: number }
): Pick<Band, "from" | "to" | "control" | "blocked"> | null {
  const length = Math.hypot(other.middle.x - one.middle.x, other.middle.y - one.middle.y);
  if (length < 1) return null;
  const ux = (other.middle.x - one.middle.x) / length;
  const uy = (other.middle.y - one.middle.y) / length;
  const start = reach(one, ux, uy);
  const end = length - reach(other, -ux, -uy);
  if (end - start < branchConfig.bandMinPx) return null;
  const from = { x: one.middle.x + ux * start, y: one.middle.y + uy * start };
  const to = { x: one.middle.x + ux * end, y: one.middle.y + uy * end };
  const gap = branchConfig.bandBendGap;
  const blockers = thirds.filter((third) => {
    const near = toSegment(third.middle, from, to);
    return near.distance < third.radius + gap && near.along > 0 && near.along < 1;
  });
  if (blockers.length === 0) return { from, to, blocked: false };
  // The side with more room: away from where the blockers stand.
  const nx = -uy;
  const ny = ux;
  const lean = blockers.reduce(
    (sum, third) => sum + (third.middle.x - from.x) * nx + (third.middle.y - from.y) * ny,
    0
  );
  const sides = lean > 0 ? [-1, 1] : [1, -1];
  const middle = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
  for (const side of sides)
    for (let offset = 12; offset <= branchConfig.bandBendMax * length; offset += 12) {
      // A quadratic's middle stands half as far out as its control point.
      const control = {
        x: middle.x + nx * side * offset * 2,
        y: middle.y + ny * side * offset * 2
      };
      // A bend whose control point would leave the frame is dropped: the band stays straight (M1).
      if (
        bounds &&
        (control.x < 0 || control.y < 0 || control.x > bounds.width || control.y > bounds.height)
      )
        continue;
      const path = { from, to, control };
      if (thirds.every((third) => clears(path, third, gap))) return { ...path, blocked: false };
    }
  return { from, to, blocked: true };
}

export interface BandInput {
  clusters: readonly BandCluster[];
  /** The pairs, from `topicLines(model, null)`. */
  lines: readonly TopicLine[];
  locale: string;
  /** Measures a count in the topic view's count font. */
  measure: MeasureText;
  /** The plates of the topics' names: a band ends short of each (round 10, N3). */
  names?: readonly Box[];
  /** Everything a count's plate keeps off besides the dots of the clusters: names, controls, the caption. */
  obstacles?: readonly Box[];
  frame: { width: number; height: number };
}

const countFont = { family: "ui", size: 12, weight: 500 } as const;

/** The positions along a band a count tries, the middle first. */
const countStops = Array.from({ length: 17 }, (_, index) => 0.1 + index * 0.05).sort(
  (p, q) => Math.abs(p - 0.5) - Math.abs(q - 0.5) || p - q
);

/** The bands of a frame: the pairs' paths, thickness and counts. */
/** A thick band's width: the topic view's scale, or on a crowded picture the same proportions at a fraction of it (never thinner than a hairline plus a pixel). */
export function bandWidth(count: number, heaviest: number, crowded: boolean): number {
  const usual = superEdgeThickness(count, heaviest);
  if (!crowded) return usual;
  // The same proportions between pairs at a share of the width, but never under a hairline plus a pixel.
  return Math.max(1 + branchConfig.bandMinOverHairline, usual * branchConfig.bandCrowdedMax);
}

/**
 * The names' plates a band enters, each grown by `bandPlateGap` px: the stroke is cut there when drawn,
 * so it ends 3 px before a plate (at an end, or through the middle) and never shows through or touches
 * one (round 10, N3). Only the plates the sampled path comes near are kept.
 */
export function platesInTheWay(
  path: Pick<Band, "from" | "to" | "control">,
  plates: readonly Box[]
): Box[] {
  const gap = branchConfig.bandPlateGap;
  const points = Array.from({ length: 81 }, (_, index) => bandAt(path, index / 80));
  return plates
    .filter((plate) => {
      const wide = {
        x0: plate.x0 - gap - 1,
        y0: plate.y0 - gap - 1,
        x1: plate.x1 + gap + 1,
        y1: plate.y1 + gap + 1
      };
      return points.some(
        (point) => point.x > wide.x0 && point.x < wide.x1 && point.y > wide.y0 && point.y < wide.y1
      );
    })
    .map((plate) => ({
      x0: plate.x0 - gap,
      y0: plate.y0 - gap,
      x1: plate.x1 + gap,
      y1: plate.y1 + gap
    }));
}

/** Strokes a band on a 2D context, cut at every plate in its way (the frame minus the grown plates is the clip). */
export function strokeBand(
  context: Pick<
    CanvasRenderingContext2D,
    | "save"
    | "restore"
    | "beginPath"
    | "moveTo"
    | "lineTo"
    | "quadraticCurveTo"
    | "rect"
    | "clip"
    | "stroke"
    | "lineWidth"
    | "setLineDash"
  >,
  band: Band,
  frame: { width: number; height: number },
  dash: readonly number[]
): void {
  const cut = band.clear ?? [];
  if (cut.length > 0) {
    context.save();
    context.beginPath();
    context.rect(-1, -1, frame.width + 2, frame.height + 2);
    for (const box of cut) context.rect(box.x0, box.y0, box.x1 - box.x0, box.y1 - box.y0);
    context.clip("evenodd");
  }
  context.beginPath();
  context.moveTo(band.from.x, band.from.y);
  if (band.control) context.quadraticCurveTo(band.control.x, band.control.y, band.to.x, band.to.y);
  else context.lineTo(band.to.x, band.to.y);
  context.lineWidth = band.width;
  context.setLineDash(band.dashed ? [...dash] : []);
  context.stroke();
  if (cut.length > 0) context.restore();
}

export function planBands(input: BandInput): Band[] {
  const measured = input.clusters
    .map(measureCluster)
    .filter((cluster): cluster is Measured => cluster !== null);
  const byId = new Map(measured.map((cluster) => [cluster.id, cluster]));
  // The enclosed cluster is the one the names planner treats as central: at the graph's centre. A
  // band never bends around it (it would draw a ring round it): it runs straight, under the dots (M1).
  const centre = {
    x: measured.reduce((sum, cluster) => sum + cluster.middle.x, 0) / Math.max(1, measured.length),
    y: measured.reduce((sum, cluster) => sum + cluster.middle.y, 0) / Math.max(1, measured.length)
  };
  const enclosed = new Set(
    measured
      .filter(
        (cluster) =>
          Math.hypot(cluster.middle.x - centre.x, cluster.middle.y - centre.y) <
          branchConfig.centralShare * Math.min(input.frame.width, input.frame.height)
      )
      .map((cluster) => cluster.id)
  );
  // In a frame narrower than 600 px no band bends at all.
  const mayBend = input.frame.width >= branchConfig.bendMinWidth;
  // The thickest pairs first (ties by id): they are the bands and carry counts.
  const ordered = [...input.lines].sort(
    (p, q) => q.count - p.count || (p.a + p.b < q.a + q.b ? -1 : 1)
  );
  const heaviest = Math.max(
    1,
    ...ordered.slice(0, branchConfig.bandsCounted).map((line) => line.count)
  );
  const allDots = measured.flatMap((cluster) => cluster.dots);
  const obstacles: readonly Box[] = input.obstacles ?? [];
  // More pairs than bands: the picture is crowded and the bands are drawn on a thinner scale (N1).
  const crowded = ordered.length > branchConfig.bandsCounted;
  const bands: Band[] = [];
  ordered.forEach((line, rank) => {
    const one = byId.get(line.a);
    const other = byId.get(line.b);
    if (!one || !other) return;
    const thick = rank < branchConfig.bandsCounted;
    // Only the bands bend, and only round a cluster that is not enclosed, in a wide frame.
    const thirds =
      thick && mayBend
        ? measured.filter(
            (cluster) => cluster !== one && cluster !== other && !enclosed.has(cluster.id)
          )
        : [];
    const path = bandPath(one, other, thirds, input.frame);
    if (!path) return;
    const width = thick ? bandWidth(line.count, heaviest, crowded) : 1;
    const clear = platesInTheWay(path, input.names ?? []);
    bands.push({
      a: line.a,
      b: line.b,
      count: line.count,
      dashed: line.dashed,
      thick,
      width,
      ...path,
      ...(clear.length > 0 ? { clear } : {})
    });
  });
  // The counts, once every stroke is known: the thickest first, each where its plate covers no dot
  // (by its drawn radius), no name or control, keeps clear of every OTHER band's stroke (a count is
  // never on a crossing), 20 px from another count, and in the frame (the topic view's rules).
  const strokes = bands.map((band) => bandPoints(band, 40));
  const printed: Box[] = [];
  // A narrow frame prints at most `countsNarrow`; a narrow AND crowded one prints none: a lone number
  // on one of many bands reads as a leftover, and the key then says where the numbers are.
  const countsAllowed =
    input.frame.width < 600 ? (crowded ? 0 : branchConfig.countsNarrow) : Infinity;
  bands.forEach((band, index) => {
    if (!band.thick || band.count <= 0 || printed.length >= countsAllowed) return;
    const text = formatCount(input.locale, band.count);
    const wide = input.measure(text, countFont) + 8;
    for (const stop of countStops) {
      const at = bandAt(band, stop);
      // The plate as drawn, with no margin round it: the rules below are about what is on the canvas.
      const box = { x0: at.x - wide / 2, y0: at.y - 9, x1: at.x + wide / 2, y1: at.y + 9 };
      if (
        box.x0 < 4 ||
        box.y0 < 4 ||
        box.x1 > input.frame.width - 4 ||
        box.y1 > input.frame.height - 4
      )
        continue;
      if (
        allDots.some(
          (dot) =>
            distanceToBox(dot, box) - (dot.r + branchConfig.dotDrawnExtra) <
            branchConfig.countDotGap
        )
      )
        continue;
      if (obstacles.some((other) => boxesOverlap(box, other, 2))) continue;
      if (printed.some((other) => boxesOverlap(box, other, branchConfig.countApart))) continue;
      if (
        bands.some(
          (other, otherIndex) =>
            otherIndex !== index &&
            strokes[otherIndex]!.some(
              (point) =>
                distanceToBox(point, box) <
                other.width / 2 + (other.thick ? branchConfig.countStrokeGap : 2)
            )
        )
      )
        continue;
      band.countLabel = { text, at, box };
      printed.push(box);
      break;
    }
  });
  return bands;
}

/** Moves a plan by how far each cluster's middle has moved: a pan keeps the bands with their clusters until the camera settles. */
export function translateBands(
  bands: readonly Band[],
  was: ReadonlyMap<string, Pt>,
  now: ReadonlyMap<string, Pt>
): Band[] {
  const shift = (group: string): Pt => {
    const before = was.get(group);
    const after = now.get(group);
    return before && after ? { x: after.x - before.x, y: after.y - before.y } : { x: 0, y: 0 };
  };
  return bands.map((band) => {
    const one = shift(band.a);
    const other = shift(band.b);
    const both = { x: (one.x + other.x) / 2, y: (one.y + other.y) / 2 };
    const move = (point: Pt, by: Pt): Pt => ({ x: point.x + by.x, y: point.y + by.y });
    return {
      ...band,
      from: move(band.from, one),
      to: move(band.to, other),
      ...(band.control ? { control: move(band.control, both) } : {}),
      ...(band.clear
        ? {
            clear: band.clear.map((box) => ({
              x0: box.x0 + both.x,
              y0: box.y0 + both.y,
              x1: box.x1 + both.x,
              y1: box.y1 + both.y
            }))
          }
        : {}),
      ...(band.countLabel
        ? {
            countLabel: {
              text: band.countLabel.text,
              at: move(band.countLabel.at, both),
              box: {
                x0: band.countLabel.box.x0 + both.x,
                y0: band.countLabel.box.y0 + both.y,
                x1: band.countLabel.box.x1 + both.x,
                y1: band.countLabel.box.y1 + both.y
              }
            }
          }
        : {})
    };
  });
}

export interface BandSession {
  key: string;
  bands: Band[];
  middles: Map<string, Pt>;
}

/**
 * The bands of this frame, planned like the names (M7): a plan is a function of the frame, the layout,
 * the camera and the rest of what is drawn (`key`), made once for each. While the camera moves the last
 * plan is carried by its clusters' movement and nothing is planned; the settled camera is planned once.
 */
export function nextBandPlan(
  session: BandSession | null,
  key: string,
  moving: boolean,
  middles: Map<string, Pt>,
  plan: () => Band[]
): { bands: Band[]; session: BandSession; planned: boolean } {
  if (session && session.key === key) return { bands: session.bands, session, planned: false };
  if (session && moving)
    return {
      bands: translateBands(session.bands, session.middles, middles),
      session,
      planned: false
    };
  const bands = plan();
  return { bands, session: { key, bands, middles }, planned: true };
}
