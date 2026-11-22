import type { MeasureText, VizFont } from "../../../../components/viz/font-metrics";
import {
  boxesOverlap,
  distanceToBox,
  distanceToSegment,
  textForms,
  type Box,
  type FittedText,
  type PlacedLabel,
  type Segment,
  type WorkCounter
} from "../../../../components/viz/label-board";
import { branchConfig } from "./branch-config";

/**
 * Where a topic's name stands in the notes view (T214 round 6, G2, G3): on the OUTER side of its
 * cluster, the side that faces away from the graph's centre (along the centroid vector), or on one
 * of the two sides perpendicular to it; never on the inward side and never in the space between
 * clusters. The gap from the name's box to the nearest dot of its own cluster is small: the name
 * TOUCHES its cluster (a gap of `nameTouchGap`, no leader) or stands `nameLeaderGap` away on a
 * leader of that length (never a stub), ending on a dot of the cluster's outer rim. The nearest dot
 * of every name is of its own topic, and no two names are within `nameApart` px of each other.
 * A name is never cut: it wraps to up to three lines, and where three lines still do not fit the
 * camera's fit reserves more room (`branch-fit.ts`).
 *
 * Pure and deterministic, and bounded: at most `branchConfig.nameCandidates` boxes are weighed for
 * each name, in order of preference, and the first that holds every rule is the name's place.
 */

export interface NameDot {
  id: string;
  x: number;
  y: number;
  r: number;
  group?: string | null;
}

export interface NameCluster {
  id: string;
  /** The name, as written. */
  text: string;
  /** The middle of the topic's notes. */
  centre: { x: number; y: number };
  /** The unit vector from the graph's centre to this cluster's centre: the outer side. */
  away: { x: number; y: number };
  /** The cluster sits at the graph's centre: no side faces away, every side is allowed. */
  central: boolean;
  /** The topic's outermost notes. */
  outer: readonly NameDot[];
}

export interface NameFrame {
  width: number;
  height: number;
  locale: string;
  measure: MeasureText;
  font: VizFont;
  lineHeight: number;
  dots: readonly NameDot[];
  clusters: readonly NameCluster[];
  zones?: readonly Box[];
  /** A test's counter of the work done (never set in production). */
  work?: WorkCounter;
}

export interface NamesPlaced {
  placed: PlacedLabel[];
  /** Every name stands by every rule (the first level): the fit reserves no more room. */
  strict: boolean;
  /** The names that fell back to a place that breaks a rule, by cluster id. */
  relaxed: string[];
  /**
   * The names of a cluster at the graph's centre that stand where another topic's dot may be as near
   * as its own: enclosed by the others, it has no free side (said plainly, not counted as a failure).
   */
  exempt: string[];
}

/** Space kept clear along the frame's edges, in CSS pixels. */
const frameMargin = 4;
/** A name keeps this far from a dot of another topic. */
const foreignClearance = 4;
/** A name keeps this far from the dots of its own topic (its plate never covers a note). */
const ownClearance = 2;

interface GapMode {
  lo: number;
  hi: number;
  values: readonly number[];
  leader: boolean;
}

interface Level {
  modes: readonly GapMode[];
  notInward: boolean;
  nearestOwn: boolean;
  apart: number;
}

const levels: readonly Level[] = [
  {
    modes: [
      { lo: ownClearance, hi: branchConfig.nameTouchGap, values: [2.5, 3.5], leader: false },
      {
        lo: branchConfig.nameLeaderGap[0],
        hi: branchConfig.nameLeaderGap[1],
        values: [12.5, 14, 15.5],
        leader: true
      }
    ],
    notInward: true,
    nearestOwn: true,
    apart: branchConfig.nameApart
  },
  {
    modes: [{ lo: 12, hi: 48, values: [14, 22, 32, 44], leader: true }],
    notInward: false,
    nearestOwn: true,
    apart: branchConfig.nameApart
  },
  {
    modes: [{ lo: 12, hi: 48, values: [14, 22, 32, 44], leader: true }],
    notInward: false,
    nearestOwn: false,
    apart: 4
  }
];

/** The turns from the outward direction, nearest to it first: the outer side, then the two perpendicular sides. */
const outerTurns = [0, 0.5, -0.5, 1, -1, Math.PI / 2, -Math.PI / 2] as const;
/** A central cluster has no outer side: every direction, nearest to the way out first. */
const aroundTurns = [
  0,
  Math.PI / 4,
  -Math.PI / 4,
  Math.PI / 2,
  -Math.PI / 2,
  (3 * Math.PI) / 4,
  (-3 * Math.PI) / 4,
  Math.PI
] as const;

/** A leader from a dot's edge to the nearest point of a box. */
export function nameLeader(dot: { x: number; y: number; r: number }, box: Box): Segment {
  const tx = Math.max(box.x0, Math.min(box.x1, dot.x));
  const ty = Math.max(box.y0, Math.min(box.y1, dot.y));
  const length = Math.hypot(tx - dot.x, ty - dot.y) || 1;
  return {
    x1: dot.x + ((tx - dot.x) / length) * dot.r,
    y1: dot.y + ((ty - dot.y) / length) * dot.r,
    x2: tx,
    y2: ty
  };
}

/** The side of its cluster a name's box stands on: the outer side, a side perpendicular to it, or the inward side. */
export function nameSide(
  cluster: Pick<NameCluster, "centre" | "away" | "central">,
  box: Box
): "outer" | "side" | "inward" {
  const dx = (box.x0 + box.x1) / 2 - cluster.centre.x;
  const dy = (box.y0 + box.y1) / 2 - cluster.centre.y;
  const along = dx * cluster.away.x + dy * cluster.away.y;
  const across = -dx * cluster.away.y + dy * cluster.away.x;
  if (along < 0) return "inward";
  return along >= Math.abs(across) ? "outer" : "side";
}

/** The forms a name can take: whole at every width, up to three lines, never cut (G3). */
function nameForms(frame: NameFrame, cluster: NameCluster): FittedText[] {
  const forms: FittedText[] = [];
  const seen = new Set<string>();
  for (const width of [160, 120, 92]) {
    for (const form of textForms(
      {
        text: cluster.text,
        font: frame.font,
        lineHeight: frame.lineHeight,
        maxLines: 3,
        maxWidth: width,
        noCut: true
      },
      width,
      frame.measure,
      frame.locale
    )) {
      const key = form.lines.map((line) => line.runs.map((run) => run.text).join("")).join("\n");
      if (seen.has(key)) continue;
      seen.add(key);
      forms.push(form);
    }
  }
  // Fewer lines first, then the wider: a name reads best on one line.
  return forms
    .sort((a, b) => a.lines.length - b.lines.length || b.boxWidth - a.boxWidth)
    .slice(0, 3);
}

/** The dots of the cluster's rim that stand furthest in a direction: where a name beside the cluster can touch or lead to. */
function supportDots(cluster: NameCluster, dx: number, dy: number): readonly NameDot[] {
  return [...cluster.outer]
    .sort(
      (a, b) =>
        b.x * dx + b.y * dy - (a.x * dx + a.y * dy) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
    )
    .slice(0, 3);
}

/** A name's place at the given anchor: the box, and what is under it. */
function boxAt(
  form: FittedText,
  x: number,
  y: number,
  align: "start" | "middle" | "end",
  vertical: "top" | "middle" | "bottom"
): { box: Box; left: number; top: number; textX: number } {
  const w = form.boxWidth;
  const h = form.height;
  const left = align === "start" ? x : align === "end" ? x - w : x - w / 2;
  const top = vertical === "top" ? y : vertical === "bottom" ? y - h : y - h / 2;
  return {
    box: { x0: left, y0: top, x1: left + w, y1: top + h },
    left,
    top,
    textX: align === "start" ? left : align === "end" ? left + w : left + w / 2
  };
}

export function placeClusterNames(frame: NameFrame): NamesPlaced {
  const placed: PlacedLabel[] = [];
  const relaxed: string[] = [];
  const exempt: string[] = [];
  const { width, height } = frame;
  const clusters = [...frame.clusters].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const cluster of clusters) {
    const forms = nameForms(frame, cluster);
    if (forms.length === 0) continue;
    const turns = cluster.central ? aroundTurns : outerTurns;
    const base = Math.atan2(cluster.away.y, cluster.away.x);
    let budget = branchConfig.nameCandidates;
    let found: PlacedLabel | null = null;

    // One candidate box, judged by every rule of the level; null when any is broken.
    const judge = (level: Level, mode: GapMode, box: Box): { gap: number; dot: NameDot } | null => {
      if (frame.work) frame.work.candidates += 1;
      if (
        box.x0 < frameMargin ||
        box.y0 < frameMargin ||
        box.x1 > width - frameMargin ||
        box.y1 > height - frameMargin
      )
        return null;
      if (frame.zones?.some((zone) => boxesOverlap(box, zone, 0))) return null;
      for (const other of placed) if (boxesOverlap(box, other.box, level.apart)) return null;
      if (level.notInward && !cluster.central && nameSide(cluster, box) === "inward") return null;
      let own = Infinity;
      let ownDot: NameDot | null = null;
      let foreign = Infinity;
      for (const dot of frame.dots) {
        const gap = distanceToBox(dot, box) - dot.r;
        if (dot.group === cluster.id) {
          if (gap < ownClearance) return null;
          if (gap < own) {
            own = gap;
            ownDot = dot;
          }
        } else {
          if (gap < foreignClearance) return null;
          if (gap < foreign) foreign = gap;
        }
      }
      if (ownDot === null) return null;
      if (level.nearestOwn && !(foreign > own + 1e-9)) return null;
      if (own < mode.lo - 1e-9 || own > mode.hi + 1e-9) return null;
      if (mode.leader) {
        // The leader ends on a dot of the cluster's rim and crosses no dot of another topic.
        if (!cluster.outer.some((dot) => dot.id === ownDot!.id)) return null;
        const leader = nameLeader(ownDot, box);
        for (const dot of frame.dots)
          if (dot.group !== cluster.id && distanceToSegment(dot, leader) < dot.r + 1) return null;
      }
      return { gap: own, dot: ownDot };
    };

    const ladder = cluster.central ? [levels[0]!] : levels;
    search: for (const [levelIndex, level] of ladder.entries()) {
      for (const mode of level.modes)
        for (const turn of turns) {
          const angle = base + turn;
          const dx = Math.cos(angle);
          const dy = Math.sin(angle);
          const align = dx > 0.4 ? "start" : dx < -0.4 ? "end" : "middle";
          const vertical = dy > 0.4 ? "top" : dy < -0.4 ? "bottom" : "middle";
          for (const dot of supportDots(cluster, dx, dy))
            for (const [formIndex, form] of forms.entries())
              for (const value of mode.values) {
                if (budget <= 0) break search;
                budget -= 1;
                const at = boxAt(
                  form,
                  dot.x + dx * (dot.r + value),
                  dot.y + dy * (dot.r + value),
                  align,
                  vertical
                );
                const verdict = judge(level, mode, at.box);
                if (verdict === null) continue;
                found = {
                  id: `cluster:${cluster.id}`,
                  owner: `cluster:${cluster.id}`,
                  anchor: 0,
                  anchorName: `${mode.leader ? "lead" : "touch"}${turn.toFixed(1)}`,
                  form: formIndex,
                  box: at.box,
                  left: at.left,
                  top: at.top,
                  textX: at.textX,
                  align,
                  shift: 0,
                  text: form,
                  ...(mode.leader ? { leader: nameLeader(verdict.dot, at.box) } : {})
                };
                if (levelIndex > 0) (cluster.central ? exempt : relaxed).push(cluster.id);
                break search;
              }
        }
    }
    if (found === null && cluster.central) {
      // An enclosed cluster at the graph's centre has no free side: its name stands ON its own cluster,
      // centred on its middle, on a plate in the surface colour, no leader (round 8, J1). The ONE
      // exception to "a name never covers a dot": the plate may cover dots of its OWN topic only, and
      // never another topic's dot, a control or another name. The box lies inside the cluster's
      // clipped disc where the name is small enough for it; the nearest free offset from the middle.
      const own = frame.dots.filter((dot) => dot.group === cluster.id);
      const reaches = own
        .map((dot) => Math.hypot(dot.x - cluster.centre.x, dot.y - cluster.centre.y) + dot.r)
        .sort((p, q) => p - q);
      const disc = (reaches[reaches.length - 1] ?? 0) + 2;
      const foreign = frame.dots.filter((dot) => dot.group !== cluster.id);
      const fits = (box: Box, inside: boolean) => {
        if (
          box.x0 < frameMargin ||
          box.y0 < frameMargin ||
          box.x1 > width - frameMargin ||
          box.y1 > height - frameMargin
        )
          return false;
        if (inside) {
          const far = Math.hypot(
            Math.max(box.x1 - cluster.centre.x, cluster.centre.x - box.x0),
            Math.max(box.y1 - cluster.centre.y, cluster.centre.y - box.y0)
          );
          if (far > disc) return false;
        }
        if (frame.zones?.some((zone) => boxesOverlap(box, zone, 0))) return false;
        if (placed.some((other) => boxesOverlap(box, other.box, branchConfig.nameApart)))
          return false;
        return foreign.every((dot) => distanceToBox(dot, box) - dot.r >= ownClearance);
      };
      for (const inside of [true, false]) {
        if (found !== null) break;
        for (const [formIndex, form] of forms.entries()) {
          if (found !== null) break;
          // Offsets from the middle, the nearest first.
          for (let step = 0; step <= disc * 1.5 && found === null; step += 4) {
            const ring =
              step === 0
                ? [[0, 0]]
                : Array.from({ length: 16 }, (_, k) => [
                    Math.cos((k / 16) * Math.PI * 2) * step,
                    Math.sin((k / 16) * Math.PI * 2) * step
                  ]);
            for (const [dx, dy] of ring as [number, number][]) {
              if (frame.work) frame.work.candidates += 1;
              const cx = cluster.centre.x + dx;
              const cy = cluster.centre.y + dy;
              const at = boxAt(form, cx, cy, "middle", "middle");
              if (!fits(at.box, inside)) continue;
              exempt.push(cluster.id);
              found = {
                id: `cluster:${cluster.id}`,
                owner: `cluster:${cluster.id}`,
                anchor: 0,
                anchorName: "inside",
                form: formIndex,
                box: at.box,
                left: at.left,
                top: at.top,
                textX: at.textX,
                align: "middle",
                shift: 0,
                text: form
              };
              break;
            }
          }
        }
      }
    }
    if (found === null) {
      // No place holds even the last level: the name stands outward at the leader gap, kept inside
      // the frame, where it harms least; the fit reserves more room for it (and says it did not hold).
      const form = forms[0]!;
      const dot = supportDots(cluster, Math.cos(base), Math.sin(base))[0] ?? cluster.outer[0]!;
      const dx = Math.cos(base);
      const dy = Math.sin(base);
      const at = boxAt(
        form,
        dot.x + dx * (dot.r + 14),
        dot.y + dy * (dot.r + 14),
        dx > 0.4 ? "start" : dx < -0.4 ? "end" : "middle",
        dy > 0.4 ? "top" : dy < -0.4 ? "bottom" : "middle"
      );
      const shiftX = Math.max(
        frameMargin - at.box.x0,
        Math.min(0, width - frameMargin - at.box.x1)
      );
      const shiftY = Math.max(
        frameMargin - at.box.y0,
        Math.min(0, height - frameMargin - at.box.y1)
      );
      const box = {
        x0: at.box.x0 + shiftX,
        y0: at.box.y0 + shiftY,
        x1: at.box.x1 + shiftX,
        y1: at.box.y1 + shiftY
      };
      (cluster.central ? exempt : relaxed).push(cluster.id);
      found = {
        id: `cluster:${cluster.id}`,
        owner: `cluster:${cluster.id}`,
        anchor: 0,
        anchorName: "fallback",
        form: 0,
        box,
        left: at.left + shiftX,
        top: at.top + shiftY,
        textX: at.textX + shiftX,
        align: dx > 0.4 ? "start" : dx < -0.4 ? "end" : "middle",
        shift: 0,
        text: form,
        leader: nameLeader(dot, box)
      };
    }
    placed.push(found);
  }
  return { placed, strict: relaxed.length === 0, relaxed, exempt };
}
