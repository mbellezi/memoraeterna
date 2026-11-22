// The stability statistics of (a) (§3, "Definitions"): pure functions of two layouts (the earlier and
// the later) and what U touched. Coordinates are compared as stored (no re-centring or alignment).
//  - Displacement of a note: the distance between its two positions / D of the earlier layout.
//  - Touched topics: every topic that received a note, had its notes re-placed, or whose polygon changed,
//    with their descendants (in the later tree). The global statistics run over the never-left notes
//    (present in both layouts) of the touched topics; the whole-library values are reported beside them.
//  - Local statistics of a touched topic T whose notes moved: the median over T's never-left direct notes
//    of their distance / T's equivalent radius after the delta, and ρ = the smaller of the Spearman
//    correlations of the notes' x before and after and of their y before and after (topics with at
//    least 3 such notes).
//  - Neighbours: two topics of the same depth whose polygons share at least 0.001 D of boundary
//    (collinear edge overlap, vertices coincident within 1e-9 D).
import { procrustesDisparity } from "../atlas/procrustes.js";

import { depthOf, fullLayout, mapDiameter, treeOf } from "./layout/atlas.js";
import type { AtlasLayout, AtlasNoteInput, AtlasTopicInput, TouchLog } from "./layout/atlas.js";
import type { VectorSource } from "./layout/centroids.js";
import { applyDelta, cloneLayout } from "./layout/update.js";
import type { DeltaEvent, DeltaReport } from "./layout/update.js";
import {
  boundingBox,
  equivalentRadius,
  isSimplePolygon,
  pointInPolygon,
  polygonInside
} from "./layout/geometry.js";
import type { Polygon } from "./layout/geometry.js";
import { quantileSorted } from "./layout/relief.js";
import { compareIds, seededSample } from "./layout/prng.js";
import { map3dCriterion } from "./criterion.js";

export interface Distribution {
  count: number;
  median: number;
  p95: number;
  p5: number;
  max: number;
}

export function distribution(values: readonly number[]): Distribution {
  const sorted = [...values].filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (sorted.length === 0)
    return { count: 0, median: Number.NaN, p95: Number.NaN, p5: Number.NaN, max: Number.NaN };
  return {
    count: sorted.length,
    median: quantileSorted(sorted, 0.5),
    p95: quantileSorted(sorted, 0.95),
    p5: quantileSorted(sorted, 0.05),
    max: sorted[sorted.length - 1] as number
  };
}

/** The touched topics with their descendants, in the later layout's tree. */
export function touchedClosure(after: AtlasLayout, touched: ReadonlySet<string>): Set<string> {
  const tree = treeOf(after);
  const out = new Set<string>();
  const visit = (id: string) => {
    if (out.has(id)) return;
    out.add(id);
    for (const child of tree.children.get(id) ?? []) visit(child);
  };
  for (const id of [...touched].sort(compareIds)) if (after.topics.has(id)) visit(id);
  return out;
}

export interface DisplacementReport {
  /** Over the never-left notes of the touched topics (minus the excluded ones). */
  touched: Distribution;
  /** Over every never-left note. */
  whole: Distribution;
  /** Procrustes disparity of the touched never-left notes (F5's statistic); NaN under 3 notes. */
  disparity: number;
  diameter: number;
}

export function displacement(
  before: AtlasLayout,
  after: AtlasLayout,
  touched: ReadonlySet<string>,
  excludedTopics: ReadonlySet<string> = new Set()
): DisplacementReport {
  return displacementOver(before, after, touchedClosure(after, touched), excludedTopics);
}

/** The displacement statistics over the never-left notes of exactly the given topics (no closure). */
export function displacementOver(
  before: AtlasLayout,
  after: AtlasLayout,
  closure: ReadonlySet<string>,
  excludedTopics: ReadonlySet<string> = new Set()
): DisplacementReport {
  const diameter = mapDiameter(before);
  const touchedValues: number[] = [];
  const wholeValues: number[] = [];
  const a: number[] = [];
  const b: number[] = [];
  for (const id of [...before.notes.keys()].sort(compareIds)) {
    const old = before.notes.get(id);
    const now = after.notes.get(id);
    if (!old || !now) continue;
    const d = Math.hypot(now.x - old.x, now.y - old.y) / diameter;
    wholeValues.push(d);
    if (closure.has(now.topicId) && !excludedTopics.has(now.topicId)) {
      touchedValues.push(d);
      a.push(old.x, old.y);
      b.push(now.x, now.y);
    }
  }
  let disparity = Number.NaN;
  if (a.length >= 6) {
    try {
      disparity = procrustesDisparity(Float64Array.from(a), Float64Array.from(b));
    } catch {
      disparity = Number.NaN;
    }
  }
  return {
    touched: distribution(touchedValues),
    whole: distribution(wholeValues),
    disparity,
    diameter
  };
}

function ranks(values: readonly number[]): number[] {
  const order = values.map((v, i) => [v, i] as const).sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  const out = new Array<number>(values.length);
  let i = 0;
  while (i < order.length) {
    let j = i;
    while (
      j + 1 < order.length &&
      (order[j + 1] as readonly [number, number])[0] === (order[i] as readonly [number, number])[0]
    )
      j += 1;
    for (let t = i; t <= j; t += 1) out[(order[t] as readonly [number, number])[1]] = (i + j) / 2;
    i = j + 1;
  }
  return out;
}

/** Spearman's ρ with tie-averaged ranks; 1 when both sides are constant, NaN when one is. */
export function spearman(a: readonly number[], b: readonly number[]): number {
  const n = a.length;
  if (n < 2) return Number.NaN;
  const ra = ranks(a);
  const rb = ranks(b);
  const ma = ra.reduce((s, v) => s + v, 0) / n;
  const mb = rb.reduce((s, v) => s + v, 0) / n;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i += 1) {
    const x = (ra[i] as number) - ma;
    const y = (rb[i] as number) - mb;
    num += x * y;
    da += x * x;
    db += y * y;
  }
  if (da === 0 && db === 0) return 1;
  if (da === 0 || db === 0) return Number.NaN;
  return num / Math.sqrt(da * db);
}

export interface LocalStat {
  topicId: string;
  notes: number;
  localDisplacement: number;
  rho: number;
  /** A topic moved by a re-parent: ρ is judged, the local displacement is not. */
  displacementJudged: boolean;
}

/** Local statistics of the given topics whose never-left direct notes moved (at least 3 notes). */
export function localStats(
  before: AtlasLayout,
  after: AtlasLayout,
  topics: ReadonlySet<string>,
  movedByReparent: ReadonlySet<string> = new Set()
): LocalStat[] {
  const out: LocalStat[] = [];
  for (const id of [...topics].sort(compareIds)) {
    const topic = after.topics.get(id);
    if (!topic) continue;
    const kept = topic.directNotes.filter((noteId) => before.notes.has(noteId));
    if (kept.length < 3) continue;
    const xs0: number[] = [];
    const ys0: number[] = [];
    const xs1: number[] = [];
    const ys1: number[] = [];
    const distances: number[] = [];
    let moved = false;
    for (const noteId of kept) {
      const old = before.notes.get(noteId)!;
      const now = after.notes.get(noteId)!;
      xs0.push(old.x);
      ys0.push(old.y);
      xs1.push(now.x);
      ys1.push(now.y);
      const d = Math.hypot(now.x - old.x, now.y - old.y);
      if (d > 0) moved = true;
      distances.push(d);
    }
    if (!moved) continue;
    const radius = equivalentRadius(topic.polygon);
    const rho = Math.min(spearman(xs0, xs1), spearman(ys0, ys1));
    out.push({
      topicId: id,
      notes: kept.length,
      localDisplacement: distribution(distances.map((d) => d / radius)).median,
      rho,
      displacementJudged: !movedByReparent.has(id)
    });
  }
  return out;
}

export interface LocalSummary {
  topics: number;
  localDisplacement: Distribution;
  rho: Distribution;
}

export function summariseLocal(stats: readonly LocalStat[]): LocalSummary {
  return {
    topics: stats.length,
    localDisplacement: distribution(
      stats.filter((s) => s.displacementJudged).map((s) => s.localDisplacement)
    ),
    rho: distribution(stats.map((s) => s.rho))
  };
}

// ---------------------------------------------------------------------------------------------------
// Neighbours.

/** Length of the common boundary of two polygons (collinear edge overlaps within `tolerance`). */
export function sharedBoundary(a: Polygon, b: Polygon, tolerance: number): number {
  const na = a.length >> 1;
  const nb = b.length >> 1;
  let total = 0;
  for (let i = 0; i < na; i += 1) {
    const i2 = i + 1 === na ? 0 : i + 1;
    const ax = a[2 * i] as number;
    const ay = a[2 * i + 1] as number;
    const bx = a[2 * i2] as number;
    const by = a[2 * i2 + 1] as number;
    const length = Math.hypot(bx - ax, by - ay);
    if (length === 0) continue;
    const ux = (bx - ax) / length;
    const uy = (by - ay) / length;
    for (let j = 0; j < nb; j += 1) {
      const j2 = j + 1 === nb ? 0 : j + 1;
      const cx = b[2 * j] as number;
      const cy = b[2 * j + 1] as number;
      const dx = b[2 * j2] as number;
      const dy = b[2 * j2 + 1] as number;
      if (Math.abs((cx - ax) * uy - (cy - ay) * ux) > tolerance) continue;
      if (Math.abs((dx - ax) * uy - (dy - ay) * ux) > tolerance) continue;
      const t1 = (cx - ax) * ux + (cy - ay) * uy;
      const t2 = (dx - ax) * ux + (dy - ay) * uy;
      const lo = Math.max(0, Math.min(t1, t2));
      const hi = Math.min(length, Math.max(t1, t2));
      if (hi > lo) total += hi - lo;
    }
  }
  return total;
}

/** Neighbour sets of every topic (same depth, shared boundary >= 0.001 D), root excluded. */
export function neighbourSets(
  layout: AtlasLayout,
  diameter = mapDiameter(layout)
): Map<string, Set<string>> {
  const tolerance = map3dCriterion.definitions.vertexTolerance * diameter;
  const minShared = map3dCriterion.definitions.neighbourMinSharedBoundary * diameter;
  const byDepth = new Map<
    number,
    { id: string; polygon: Polygon; box: [number, number, number, number] }[]
  >();
  for (const topic of [...layout.topics.values()].sort((a, b) => compareIds(a.id, b.id))) {
    if (topic.parentId === null || topic.polygon.length === 0) continue;
    const depth = depthOf(layout, topic.id);
    const list = byDepth.get(depth) ?? [];
    list.push({ id: topic.id, polygon: topic.polygon, box: boundingBox(topic.polygon) });
    byDepth.set(depth, list);
  }
  const out = new Map<string, Set<string>>();
  for (const list of byDepth.values()) {
    for (const entry of list) out.set(entry.id, new Set());
    // Sweep by minX.
    const sorted = [...list].sort((p, q) => p.box[0] - q.box[0]);
    for (let i = 0; i < sorted.length; i += 1) {
      const a = sorted[i]!;
      for (let j = i + 1; j < sorted.length; j += 1) {
        const b = sorted[j]!;
        if (b.box[0] > a.box[2] + tolerance) break;
        if (b.box[1] > a.box[3] + tolerance || a.box[1] > b.box[3] + tolerance) continue;
        if (sharedBoundary(a.polygon, b.polygon, tolerance) >= minShared) {
          out.get(a.id)!.add(b.id);
          out.get(b.id)!.add(a.id);
        }
      }
    }
  }
  return out;
}

export interface NeighbourChange {
  /** Topics present in both layouts (new topics excluded) whose neighbour set changed. */
  changed: number;
  compared: number;
  share: number;
  levelOneChanged: number;
  levelOneCompared: number;
}

export function neighbourChanges(
  before: Map<string, Set<string>>,
  after: Map<string, Set<string>>,
  levelOne: ReadonlySet<string>
): NeighbourChange {
  const common = new Set([...before.keys()].filter((id) => after.has(id)));
  let changed = 0;
  let levelOneChanged = 0;
  let levelOneCompared = 0;
  for (const id of [...common].sort(compareIds)) {
    const a = [...before.get(id)!].filter((other) => common.has(other)).sort(compareIds);
    const b = [...after.get(id)!].filter((other) => common.has(other)).sort(compareIds);
    const differs = a.length !== b.length || a.some((other, i) => other !== b[i]);
    if (differs) changed += 1;
    if (levelOne.has(id)) {
      levelOneCompared += 1;
      if (differs) levelOneChanged += 1;
    }
  }
  return {
    changed,
    compared: common.size,
    share: common.size === 0 ? Number.NaN : changed / common.size,
    levelOneChanged,
    levelOneCompared
  };
}

export function levelOneIds(layout: AtlasLayout): Set<string> {
  return new Set(
    [...layout.topics.values()]
      .filter((topic) => topic.parentId === layout.rootId)
      .map((topic) => topic.id)
  );
}

// ---------------------------------------------------------------------------------------------------
// Polygons.

/** Share of topics (root excluded) whose territory is one simple polygon inside its parent's. */
export function nestedShare(
  layout: AtlasLayout,
  only?: ReadonlySet<string>
): { share: number; failing: string[]; checked: number } {
  const tolerance = map3dCriterion.definitions.vertexTolerance * mapDiameter(layout);
  const failing: string[] = [];
  let checked = 0;
  for (const topic of [...layout.topics.values()].sort((a, b) => compareIds(a.id, b.id))) {
    if (topic.parentId === null) continue;
    if (only && !only.has(topic.id)) continue;
    checked += 1;
    const parent = layout.topics.get(topic.parentId);
    const ok =
      !!parent &&
      isSimplePolygon(topic.polygon) &&
      polygonInside(topic.polygon, parent.polygon, tolerance);
    if (!ok) failing.push(topic.id);
  }
  return {
    share: checked === 0 ? Number.NaN : (checked - failing.length) / checked,
    failing,
    checked
  };
}

/** Share of the given notes that lie inside their own topic's territory. */
export function insideShare(layout: AtlasLayout, noteIds: readonly string[]): number {
  if (noteIds.length === 0) return Number.NaN;
  const tolerance = map3dCriterion.definitions.vertexTolerance * mapDiameter(layout);
  let inside = 0;
  for (const id of noteIds) {
    const note = layout.notes.get(id);
    const topic = note ? layout.topics.get(note.topicId) : undefined;
    if (note && topic && pointInPolygon(topic.polygon, note.x, note.y, tolerance)) inside += 1;
  }
  return inside / noteIds.length;
}

/** The judged local topics of a delta: re-placed or rebalanced ones ((a1)), or every touched one. */
export function judgedTopics(
  log: TouchLog,
  mode: "replaced-or-rebalanced" | "touched"
): Set<string> {
  if (mode === "touched") return new Set(log.touched);
  return new Set([...log.replaced, ...log.rebalanced]);
}

// ---------------------------------------------------------------------------------------------------
// The experiments (a1), (a2), (a3) and the seed's held-back batch, on one dataset's rows.

export interface Rows {
  topics: AtlasTopicInput[];
  notes: AtlasNoteInput[];
  source: VectorSource;
}

export interface GrowthStats {
  seed: number;
  removedNotes: number;
  removedTopics: number;
  displacement: DisplacementReport;
  neighbours: NeighbourChange;
  local: LocalSummary;
  /** (a1): share of re-inserted notes inside their own topic's territory; (a2): NaN. */
  reinsertedInside: number;
  /** (a2): share of new topics whose territory is one simple polygon inside its parent's. */
  newTopicsNested: number;
  respread: number;
  rebalancedDiagrams: number;
  updateMs: number;
  /**
   * Reported only (T249 round 2): the same displacement over the touched topics with descendants taken
   * in only through polygon changes (a topic that only received a note does not pull its subtree).
   */
  polygonTouched: { topics: number; displacement: DisplacementReport };
}

/** The touched topics plus the topics whose polygon changed (whose descendants followed a re-cut). */
export function polygonTouched(
  before: AtlasLayout,
  after: AtlasLayout,
  report: DeltaReport
): { topics: number; displacement: DisplacementReport } {
  const set = new Set(
    [...report.log.touched, ...report.log.polygonChanged].filter((id) => after.topics.has(id))
  );
  return { topics: set.size, displacement: displacementOver(before, after, set) };
}

function growthStats(
  seed: number,
  before: AtlasLayout,
  after: AtlasLayout,
  report: DeltaReport,
  judged: "replaced-or-rebalanced" | "touched",
  removedNotes: string[],
  removedTopics: string[],
  updateMs: number
): GrowthStats {
  const diameter = mapDiameter(before);
  const closure = touchedClosure(after, report.log.touched);
  const judgedSet = judged === "touched" ? closure : judgedTopics(report.log, judged);
  return {
    seed,
    removedNotes: removedNotes.length,
    removedTopics: removedTopics.length,
    displacement: displacement(before, after, report.log.touched),
    neighbours: neighbourChanges(
      neighbourSets(before, diameter),
      neighbourSets(after, diameter),
      levelOneIds(before)
    ),
    local: summariseLocal(localStats(before, after, judgedSet, report.log.reparented)),
    reinsertedInside: removedTopics.length === 0 ? insideShare(after, removedNotes) : Number.NaN,
    newTopicsNested:
      removedTopics.length > 0 ? nestedShare(after, new Set(removedTopics)).share : Number.NaN,
    respread: report.respread.length,
    rebalancedDiagrams: report.rebalancedDiagrams.length,
    updateMs,
    polygonTouched: polygonTouched(before, after, report)
  };
}

/** (a1): remove round(0.05 n) notes (seeded), lay out the rest (L95), put them back with U (L100). */
export function experimentA1(
  rows: Rows,
  seed: number
): { stats: GrowthStats; l95: AtlasLayout; l100: AtlasLayout } {
  const n = rows.notes.length;
  const removed = new Set(
    [...seededSample(n, Math.round(map3dCriterion.a1.removedShare * n), seed)].map(
      (i) => rows.notes[i]!.id
    )
  );
  const l95 = fullLayout(
    rows.topics,
    rows.notes.filter((note) => !removed.has(note.id)),
    rows.source
  ).layout;
  const l100 = cloneLayout(l95);
  const topicOf = new Map(rows.notes.map((note) => [note.id, note.topicId] as const));
  const events: DeltaEvent[] = [...removed]
    .sort(compareIds)
    .map((noteId) => ({ kind: "note", noteId, topicId: topicOf.get(noteId)! }));
  const started = performance.now();
  const report = applyDelta(l100, events, rows.source);
  const ms = performance.now() - started;
  return {
    stats: growthStats(seed, l95, l100, report, "replaced-or-rebalanced", [...removed], [], ms),
    l95,
    l100
  };
}

/** (a2): remove round(0.05 t) leaf topics at depth >= 2 (seeded) with their notes, put them back. */
export function experimentA2(
  rows: Rows,
  seed: number
): { stats: GrowthStats; rest: AtlasLayout; l100: AtlasLayout } {
  const children = new Map<string, number>();
  for (const topic of rows.topics)
    if (topic.parentId !== null)
      children.set(topic.parentId, (children.get(topic.parentId) ?? 0) + 1);
  const parentOf = new Map(rows.topics.map((topic) => [topic.id, topic.parentId] as const));
  const depth = (id: string) => {
    let d = 0;
    let current = parentOf.get(id) ?? null;
    while (current !== null) {
      d += 1;
      current = parentOf.get(current) ?? null;
    }
    return d;
  };
  const leaves = rows.topics
    .filter(
      (topic) =>
        topic.parentId !== null &&
        !children.has(topic.id) &&
        depth(topic.id) >= map3dCriterion.a2.minDepth
    )
    .map((topic) => topic.id)
    .sort(compareIds);
  const count = Math.min(
    leaves.length,
    Math.round(map3dCriterion.a2.removedShare * rows.topics.length)
  );
  const removed = new Set([...seededSample(leaves.length, count, seed)].map((i) => leaves[i]!));
  const rest = fullLayout(
    rows.topics.filter((topic) => !removed.has(topic.id)),
    rows.notes.filter((note) => !removed.has(note.topicId)),
    rows.source
  ).layout;
  const l100 = cloneLayout(rest);
  const titleOf = new Map(rows.topics.map((topic) => [topic.id, topic.title] as const));
  const notesOf = new Map<string, string[]>();
  for (const note of rows.notes)
    if (removed.has(note.topicId))
      notesOf.set(note.topicId, [...(notesOf.get(note.topicId) ?? []), note.id]);
  const events: DeltaEvent[] = [...removed].sort(compareIds).map((topicId) => ({
    kind: "topic",
    topicId,
    parentId: parentOf.get(topicId)!,
    title: titleOf.get(topicId) ?? "",
    noteIds: notesOf.get(topicId) ?? []
  }));
  const started = performance.now();
  const report = applyDelta(l100, events, rows.source);
  const ms = performance.now() - started;
  const removedNotes = rows.notes
    .filter((note) => removed.has(note.topicId))
    .map((note) => note.id);
  return {
    stats: growthStats(seed, rest, l100, report, "touched", removedNotes, [...removed], ms),
    rest,
    l100
  };
}

/** The view frame of (a3): bounding-box centre at 0, longer side 1. */
export function normaliseToFrame(layout: AtlasLayout): AtlasLayout {
  const root = layout.topics.get(layout.rootId)!;
  const [minX, minY, maxX, maxY] = boundingBox(root.polygon);
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const scale = 1 / Math.max(maxX - minX, maxY - minY);
  const copy = cloneLayout(layout);
  const mapPolygon = (polygon: Polygon) =>
    Float64Array.from(polygon, (v, i) => (v - (i % 2 === 0 ? cx : cy)) * scale);
  for (const topic of copy.topics.values()) {
    topic.polygon = mapPolygon(topic.polygon);
    if (topic.notesPolygon) topic.notesPolygon = mapPolygon(topic.notesPolygon);
  }
  for (const note of copy.notes.values()) {
    note.x = (note.x - cx) * scale;
    note.y = (note.y - cy) * scale;
  }
  return copy;
}

/** (a3) and the end-state comparisons: a full layout against another layout, both in the view frame. */
export function compareFull(
  earlier: AtlasLayout,
  full: AtlasLayout
): { displacement: DisplacementReport; neighbours: NeighbourChange; local: LocalSummary } {
  const a = normaliseToFrame(earlier);
  const b = normaliseToFrame(full);
  const all = new Set(b.topics.keys());
  return {
    displacement: displacement(a, b, all),
    neighbours: neighbourChanges(neighbourSets(a), neighbourSets(b), levelOneIds(a)),
    local: summariseLocal(localStats(a, b, all))
  };
}

/** The 30k seed's held-back notes as one real batch on the stored full layout of the rest. */
export function heldBackBatch(rows: Rows, heldBack: readonly string[]): GrowthStats {
  const held = new Set(heldBack);
  const base = fullLayout(
    rows.topics,
    rows.notes.filter((note) => !held.has(note.id)),
    rows.source
  ).layout;
  const after = cloneLayout(base);
  const topicOf = new Map(rows.notes.map((note) => [note.id, note.topicId] as const));
  const events: DeltaEvent[] = [...held]
    .filter((id) => topicOf.has(id))
    .sort(compareIds)
    .map((noteId) => ({ kind: "note", noteId, topicId: topicOf.get(noteId)! }));
  const started = performance.now();
  const report = applyDelta(after, events, rows.source);
  return growthStats(
    0,
    base,
    after,
    report,
    "replaced-or-rebalanced",
    [...held],
    [],
    performance.now() - started
  );
}
