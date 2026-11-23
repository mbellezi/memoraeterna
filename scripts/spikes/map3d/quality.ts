// Local quality (c) and the end-state statistics of (a4), pure functions of a layout (and, for the
// reported ceiling, the stored vectors). F5's functions are imported unchanged:
//  - level-1 contiguity: the share of a note's 10 nearest 2-D neighbours (Euclidean, among all points)
//    that carry its level-1 branch, note-weighted; a note on the root is a point but not measured;
//  - islands per level-1 area: connected components of the area's notes in the 2-D 10-NN graph (an edge
//    when either lists the other);
//  - islands per topic: the same measure over a topic's subtree notes, for topics with >= 10 of them;
//  - thinness: inradius / equivalent radius at depth <= 2;
//  - territory polygons: one simple polygon inside its parent's.
// Reported: sibling agreement (against a seeded random placement in the same cells), the 10-NN 2-D /
// 10-NN vector-space overlap (the ceiling), legible territories (>= 24 × 24 px at the initial fit at
// 1440, D drawn 1,065 px wide), area drift and note spacing ((a4)'s end state).
import { availableParallelism } from "node:os";
import { Worker } from "node:worker_threads";

import { branchComponents, nearestNeighbours2d, sharedLabelShare } from "../atlas/metrics.js";
import type { NeighbourTable } from "../atlas/metrics.js";

import { depthOf, mapDiameter, treeOf } from "./layout/atlas.js";
import type { AtlasLayout } from "./layout/atlas.js";
import { subtreeCounts } from "./layout/centroids.js";
import type { VectorSource } from "./layout/centroids.js";
import { atlasLayoutConfig } from "./layout/config.js";
import {
  boundingBox,
  equivalentRadius,
  poleOfInaccessibility,
  polygonArea,
  pointInPolygon
} from "./layout/geometry.js";
import { mulberry32, compareIds } from "./layout/prng.js";
import { quantileSorted } from "./layout/relief.js";
import { map3dCriterion } from "./criterion.js";
import { distribution, nestedShare } from "./stability.js";
import type { Distribution } from "./stability.js";

export interface MapPoints {
  ids: string[];
  xy: Float64Array;
  index: Map<string, number>;
}

export function mapPoints(layout: AtlasLayout): MapPoints {
  const ids = [...layout.notes.keys()].sort(compareIds);
  const xy = new Float64Array(2 * ids.length);
  ids.forEach((id, i) => {
    const note = layout.notes.get(id)!;
    xy[2 * i] = note.x;
    xy[2 * i + 1] = note.y;
  });
  return { ids, xy, index: new Map(ids.map((id, i) => [id, i] as const)) };
}

/** Each topic's level-1 ancestor (null for the root). */
export function levelOneOf(layout: AtlasLayout): Map<string, string | null> {
  const out = new Map<string, string | null>();
  for (const topic of layout.topics.values()) {
    let current = topic;
    if (current.parentId === null) {
      out.set(topic.id, null);
      continue;
    }
    while (current.parentId !== null && current.parentId !== layout.rootId)
      current = layout.topics.get(current.parentId)!;
    out.set(topic.id, current.id);
  }
  return out;
}

export interface QualityReport {
  points: number;
  levelOneContiguity: number;
  levelOneAreas: number;
  islandsPerArea: { area: string; notes: number; islands: number }[];
  maxIslandsPerArea: number;
  polygons: { share: number; failing: string[]; checked: number };
  topicIslands: {
    measured: number;
    singleIslandShare: number;
    worst: { topic: string; islands: number }[];
  };
  thinness: { measured: number; share: number; min: number; p10: number };
  reported: {
    siblingAgreement: { value: number; randomBySeed: number[]; measuredNotes: number };
    legibleTerritories: number;
  };
}

export function twoDTable(points: MapPoints): NeighbourTable {
  return nearestNeighbours2d(points.xy, map3dCriterion.c.neighbours);
}

export function quality(
  layout: AtlasLayout,
  vectors: VectorSource,
  table?: NeighbourTable
): QualityReport {
  const points = mapPoints(layout);
  const knn = table ?? twoDTable(points);
  const k = map3dCriterion.c.neighbours;
  const areaOf = levelOneOf(layout);
  const areas = [...new Set([...areaOf.values()].filter((v): v is string => v !== null))].sort(
    compareIds
  );
  const areaIndex = new Map(areas.map((id, i) => [id, i] as const));
  const labels = new Int32Array(points.ids.length);
  points.ids.forEach((id, i) => {
    const area = areaOf.get(layout.notes.get(id)!.topicId) ?? null;
    labels[i] = area === null ? -1 : (areaIndex.get(area) as number);
  });
  const contiguity = sharedLabelShare(knn, labels, k).overall;
  const components = branchComponents(knn, labels, k);
  const islandsPerArea = components.map((c) => ({
    area: areas[c.label] as string,
    notes: c.members,
    islands: c.components
  }));

  // Islands per topic (subtree notes, >= 10).
  const tree = treeOf(layout);
  const subtreeNotes = new Map<string, number[]>();
  const collect = (id: string): number[] => {
    const own = (layout.topics.get(id)?.directNotes ?? []).map(
      (note) => points.index.get(note) as number
    );
    for (const child of tree.children.get(id) ?? []) own.push(...collect(child));
    subtreeNotes.set(id, own);
    return own;
  };
  collect(layout.rootId);
  const minNotes = map3dCriterion.c.topicIslandMinNotes;
  let measured = 0;
  let single = 0;
  const worst: { topic: string; islands: number }[] = [];
  const mark = new Int32Array(points.ids.length).fill(-1);
  for (const topic of [...layout.topics.values()].sort((a, b) => compareIds(a.id, b.id))) {
    if (topic.parentId === null) continue;
    const list = subtreeNotes.get(topic.id) ?? [];
    if (list.length < minNotes) continue;
    measured += 1;
    const islands = componentsAmong(knn, list, k, mark);
    if (islands === 1) single += 1;
    else worst.push({ topic: topic.id, islands });
  }
  worst.sort((a, b) => b.islands - a.islands || compareIds(a.topic, b.topic));

  // Thinness at depth <= 2.
  const thin: number[] = [];
  for (const topic of layout.topics.values()) {
    if (topic.parentId === null) continue;
    if (depthOf(layout, topic.id) > map3dCriterion.c.thinnessMaxDepth) continue;
    const pole = poleOfInaccessibility(topic.polygon, atlasLayoutConfig.polePrecision);
    thin.push(pole.radius / equivalentRadius(topic.polygon));
  }
  thin.sort((a, b) => a - b);

  return {
    points: points.ids.length,
    levelOneContiguity: contiguity,
    levelOneAreas: areas.length,
    islandsPerArea,
    maxIslandsPerArea: Math.max(0, ...islandsPerArea.map((entry) => entry.islands)),
    polygons: nestedShare(layout),
    topicIslands: {
      measured,
      singleIslandShare: measured === 0 ? Number.NaN : single / measured,
      worst: worst.slice(0, 20)
    },
    thinness: {
      measured: thin.length,
      share:
        thin.length === 0
          ? Number.NaN
          : thin.filter((v) => v >= map3dCriterion.c.thinnessMin).length / thin.length,
      min: thin[0] ?? Number.NaN,
      p10: thin.length === 0 ? Number.NaN : quantileSorted(thin, 0.1)
    },
    reported: {
      siblingAgreement: siblingAgreement(layout, vectors),
      legibleTerritories: legibleTerritories(layout)
    }
  };
}

/** Connected components of `members` in the symmetrised 2-D kNN graph restricted to them. */
export function componentsAmong(
  table: NeighbourTable,
  members: readonly number[],
  use: number,
  mark: Int32Array
): number {
  members.forEach((index, local) => (mark[index] = local));
  const parent = Int32Array.from(members.keys());
  const find = (i: number): number => {
    let root = i;
    while (parent[root] !== root) root = parent[root]!;
    while (parent[i] !== root) {
      const next = parent[i]!;
      parent[i] = root;
      i = next;
    }
    return root;
  };
  members.forEach((index, local) => {
    for (let slot = 0; slot < use; slot += 1) {
      const neighbour = table.neighbors[index * table.stride + slot]!;
      if (neighbour < 0) continue;
      const other = mark[neighbour]!;
      if (other < 0) continue;
      const a = find(local);
      const b = find(other);
      if (a !== b) parent[Math.max(a, b)] = Math.min(a, b);
    }
  });
  let roots = 0;
  for (let i = 0; i < members.length; i += 1) if (find(i) === i) roots += 1;
  for (const index of members) mark[index] = -1;
  return roots;
}

/** Topics whose territory's bounding box is at least 24 × 24 px at the initial fit at 1440. */
export function legibleTerritories(layout: AtlasLayout): number {
  const pxPerUnit = map3dCriterion.definitions.initialFitPxAt1440 / mapDiameter(layout);
  const min = map3dCriterion.c.legibleTerritoryPx;
  let count = 0;
  for (const topic of layout.topics.values()) {
    if (topic.parentId === null) continue;
    const [minX, minY, maxX, maxY] = boundingBox(topic.polygon);
    if ((maxX - minX) * pxPerUnit >= min && (maxY - minY) * pxPerUnit >= min) count += 1;
  }
  return count;
}

function knnWithin(points: Float64Array, n: number, k: number): Int32Array {
  const out = new Int32Array(n * k).fill(-1);
  for (let i = 0; i < n; i += 1) {
    const distances: [number, number][] = [];
    for (let j = 0; j < n; j += 1) {
      if (j === i) continue;
      distances.push([
        (points[2 * j]! - points[2 * i]!) ** 2 + (points[2 * j + 1]! - points[2 * i + 1]!) ** 2,
        j
      ]);
    }
    distances.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    distances.slice(0, k).forEach(([, j], slot) => (out[i * k + slot] = j));
  }
  return out;
}

/**
 * Sibling agreement: in topics with >= 20 direct notes, the share of a note's 5 nearest 2-D siblings that
 * are among its 5 nearest-vector siblings (cosine, exact); beside it the same for a seeded uniform
 * random placement in the same "notas diretas" cells (seeds 1-3).
 */
export function siblingAgreement(
  layout: AtlasLayout,
  vectors: VectorSource
): { value: number; randomBySeed: number[]; measuredNotes: number } {
  const k = map3dCriterion.c.siblingAgreementNeighbours;
  const minDirect = map3dCriterion.c.siblingAgreementMinDirect;
  let total = 0;
  let measured = 0;
  const randomTotals = map3dCriterion.seeds.map(() => 0);
  for (const topic of [...layout.topics.values()].sort((a, b) => compareIds(a.id, b.id))) {
    const ids = topic.directNotes;
    const n = ids.length;
    if (n < minDirect || !topic.notesPolygon) continue;
    // Vector neighbours.
    const rows = ids.map((id) => vectors.get(id));
    const vecTop: Set<number>[] = [];
    for (let i = 0; i < n; i += 1) {
      const scored: [number, number][] = [];
      for (let j = 0; j < n; j += 1) {
        if (j === i) continue;
        let dot = 0;
        const a = rows[i];
        const b = rows[j];
        if (a && b) for (let d = 0; d < vectors.dim; d += 1) dot += a[d]! * b[d]!;
        scored.push([dot, j]);
      }
      scored.sort((p, q) => q[0] - p[0] || p[1] - q[1]);
      vecTop.push(new Set(scored.slice(0, k).map(([, j]) => j)));
    }
    const agreement = (points: Float64Array) => {
      const table = knnWithin(points, n, k);
      let sum = 0;
      for (let i = 0; i < n; i += 1) {
        let hit = 0;
        for (let s = 0; s < k; s += 1) if (vecTop[i]!.has(table[i * k + s]!)) hit += 1;
        sum += hit / k;
      }
      return sum;
    };
    const placed = new Float64Array(2 * n);
    ids.forEach((id, i) => {
      placed[2 * i] = layout.notes.get(id)!.x;
      placed[2 * i + 1] = layout.notes.get(id)!.y;
    });
    total += agreement(placed);
    measured += n;
    const [minX, minY, maxX, maxY] = boundingBox(topic.notesPolygon);
    map3dCriterion.seeds.forEach((seed, s) => {
      const next = mulberry32(seed * 7919 + n);
      const random = new Float64Array(2 * n);
      for (let i = 0; i < n; i += 1) {
        let x = 0;
        let y = 0;
        for (let attempt = 0; attempt < 1000; attempt += 1) {
          x = minX + next() * (maxX - minX);
          y = minY + next() * (maxY - minY);
          if (pointInPolygon(topic.notesPolygon!, x, y)) break;
        }
        random[2 * i] = x;
        random[2 * i + 1] = y;
      }
      randomTotals[s] = randomTotals[s]! + agreement(random);
    });
  }
  return {
    value: measured === 0 ? Number.NaN : total / measured,
    randomBySeed: randomTotals.map((sum) => (measured === 0 ? Number.NaN : sum / measured)),
    measuredNotes: measured
  };
}

/** The share of a note's 10 nearest 2-D neighbours among its 10 nearest vector-space neighbours. */
export function ceilingOverlap(table2d: NeighbourTable, tableVec: Int32Array, k: number): number {
  const n = tableVec.length / k;
  let sum = 0;
  for (let i = 0; i < n; i += 1) {
    const vec = new Set<number>();
    for (let s = 0; s < k; s += 1) vec.add(tableVec[i * k + s]!);
    let hit = 0;
    let seen = 0;
    for (let s = 0; s < k; s += 1) {
      const j = table2d.neighbors[i * table2d.stride + s]!;
      if (j < 0) continue;
      seen += 1;
      if (vec.has(j)) hit += 1;
    }
    sum += seen === 0 ? 0 : hit / seen;
  }
  return n === 0 ? Number.NaN : sum / n;
}

/** Exact k nearest neighbours by dot product (unit vectors), rows in `ids` order; worker threads. */
export async function vectorNeighbours(
  ids: readonly string[],
  vectors: VectorSource,
  k: number
): Promise<Int32Array> {
  const n = ids.length;
  const dim = vectors.dim;
  const shared = new Float32Array(new SharedArrayBuffer(n * dim * 4));
  ids.forEach((id, i) => {
    const v = vectors.get(id);
    if (v) shared.set(v.subarray(0, dim), i * dim);
  });
  const workers = Math.max(1, Math.min(6, availableParallelism() - 2));
  const out = new Int32Array(n * k);
  if (n < 2000 || workers === 1) {
    const { knnRows } = await import("./knn-worker.js");
    out.set(knnRows(shared, dim, n, k, 0, n));
    return out;
  }
  const chunk = Math.ceil(n / workers);
  await Promise.all(
    [...Array(workers).keys()].map(
      (w) =>
        new Promise<void>((resolve, reject) => {
          const from = w * chunk;
          const to = Math.min(n, from + chunk);
          if (from >= to) return resolve();
          const worker = new Worker(new URL("./knn-worker.ts", import.meta.url), {
            workerData: { vectors: shared, dim, n, k, from, to }
          });
          worker.once("message", (rows: Int32Array) => {
            out.set(rows, from * k);
            void worker.terminate();
            resolve();
          });
          worker.once("error", reject);
        })
    )
  );
  return out;
}

export interface AreaDrift {
  measured: number;
  p95: number;
  max: number;
}

/** p95 over topics with >= 10 subtree notes of |note share / area share - 1| (shares within the parent). */
export function areaDrift(layout: AtlasLayout): AreaDrift {
  const counts = subtreeCounts(treeOf(layout));
  const values: number[] = [];
  for (const topic of layout.topics.values()) {
    if (topic.parentId === null) continue;
    const notes = counts.get(topic.id) ?? 0;
    if (notes < map3dCriterion.a4.areaDriftMinNotes) continue;
    const parent = layout.topics.get(topic.parentId)!;
    const noteShare = notes / Math.max(1, counts.get(parent.id) ?? 0);
    const areaShare = polygonArea(topic.polygon) / polygonArea(parent.polygon);
    values.push(Math.abs(noteShare / areaShare - 1));
  }
  const d = distribution(values);
  return { measured: d.count, p95: d.p95, max: d.max };
}

/** The 5th percentile of each note's distance to its nearest note, in px at the initial fit at 1440. */
export function noteSpacingP5(layout: AtlasLayout, table?: NeighbourTable): number {
  const points = mapPoints(layout);
  const knn = table ?? nearestNeighbours2d(points.xy, 1);
  const pxPerUnit = map3dCriterion.definitions.initialFitPxAt1440 / mapDiameter(layout);
  const values: number[] = [];
  for (let i = 0; i < points.ids.length; i += 1) {
    const j = knn.neighbors[i * knn.stride]!;
    if (j < 0) continue;
    values.push(
      Math.hypot(
        points.xy[2 * j]! - points.xy[2 * i]!,
        points.xy[2 * j + 1]! - points.xy[2 * i + 1]!
      ) * pxPerUnit
    );
  }
  return distribution(values).p5;
}

export type { Distribution };
