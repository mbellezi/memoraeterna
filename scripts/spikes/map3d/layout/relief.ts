// Step 5 of the layout (§2.2): the relief. The height is derived (never a third layout dimension).
//  - The registered height variable is within-topic semantic density: for each note, s = the mean
//    cosine similarity to its k = min(5, n - 1) nearest vectors among its own topic's direct notes
//    (exact); a note alone in its topic takes the median s over the map ("its topic's median over the
//    map" in the record, read as the map's median). s is rank-normalised over the map to [0, 1].
//  - The height field on a 512 × 512 grid over the map's bounding square is the Gaussian-weighted mean
//    of s (Nadaraya-Watson) with bandwidth 0.5 × the median territory's equivalent radius (territories:
//    every topic but the root). A cell whose total kernel weight is under 1 % of the median cell's
//    (among cells with any weight) has height 0. The field is normalised to [0, 1]; drawn at most
//    0.08 D high (the lens's business).
//  - The two named alternatives (§2.2, a re-registration only): recency (the age of the topic's newest
//    notes against the reference "now", newer = higher) and topic depth.
import { atlasLayoutConfig } from "./config.js";
import type { HeightVariable } from "./config.js";
import type { VectorSource } from "./centroids.js";
import type { AtlasLayout } from "./atlas.js";
import { depthOf, mapDiameter } from "./atlas.js";
import { boundingBox, equivalentRadius } from "./geometry.js";
import { compareIds } from "./prng.js";

/** Within-topic semantic density of every note (ids in id order), before rank normalisation. */
export function semanticDensity(layout: AtlasLayout, vectors: VectorSource): Map<string, number> {
  const out = new Map<string, number>();
  const alone: string[] = [];
  const dim = vectors.dim;
  for (const topic of [...layout.topics.values()].sort((a, b) => compareIds(a.id, b.id))) {
    const ids = topic.directNotes;
    const n = ids.length;
    if (n === 0) continue;
    if (n === 1) {
      alone.push(ids[0] as string);
      continue;
    }
    const k = Math.min(atlasLayoutConfig.semanticDensityNeighbours, n - 1);
    const rows = ids.map((id) => vectors.get(id));
    const sims = new Float64Array(n * n);
    for (let i = 0; i < n; i += 1) {
      const a = rows[i];
      for (let j = i + 1; j < n; j += 1) {
        const b = rows[j];
        let dot = 0;
        if (a && b) for (let d = 0; d < dim; d += 1) dot += (a[d] as number) * (b[d] as number);
        sims[i * n + j] = dot;
        sims[j * n + i] = dot;
      }
    }
    const row = new Float64Array(n - 1);
    for (let i = 0; i < n; i += 1) {
      let m = 0;
      for (let j = 0; j < n; j += 1) if (j !== i) row[m++] = sims[i * n + j] as number;
      row.sort();
      let sum = 0;
      for (let t = 0; t < k; t += 1) sum += row[n - 2 - t] as number;
      out.set(ids[i] as string, sum / k);
    }
  }
  const values = [...out.values()].sort((a, b) => a - b);
  const median = values.length === 0 ? 0 : quantileSorted(values, 0.5);
  for (const id of alone) out.set(id, median);
  return out;
}

export function quantileSorted(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) return Number.NaN;
  const position = (sorted.length - 1) * q;
  const lo = Math.floor(position);
  const hi = Math.ceil(position);
  const loValue = sorted[lo] as number;
  return loValue + ((sorted[hi] as number) - loValue) * (position - lo);
}

/** Rank normalisation to [0, 1] (ties take their mean rank). */
export function rankNormalise(values: ReadonlyMap<string, number>): Map<string, number> {
  const entries = [...values.entries()].sort((a, b) => a[1] - b[1] || compareIds(a[0], b[0]));
  const out = new Map<string, number>();
  const n = entries.length;
  let i = 0;
  while (i < n) {
    let j = i;
    while (
      j + 1 < n &&
      (entries[j + 1] as [string, number])[1] === (entries[i] as [string, number])[1]
    )
      j += 1;
    const rank = (i + j) / 2;
    for (let t = i; t <= j; t += 1)
      out.set((entries[t] as [string, number])[0], n > 1 ? rank / (n - 1) : 0.5);
    i = j + 1;
  }
  return out;
}

/** The height variable of every note (rank-normalised to [0, 1]). */
export function heightVariable(
  layout: AtlasLayout,
  vectors: VectorSource,
  variable: HeightVariable = atlasLayoutConfig.heightVariable,
  noteTimes?: ReadonlyMap<string, number>,
  now?: number
): Map<string, number> {
  if (variable === "within-topic-semantic-density")
    return rankNormalise(semanticDensity(layout, vectors));
  const raw = new Map<string, number>();
  for (const topic of layout.topics.values()) {
    if (topic.directNotes.length === 0) continue;
    let value: number;
    if (variable === "topic-depth") value = depthOf(layout, topic.id);
    else {
      const newest = Math.max(
        ...topic.directNotes.map((id) => noteTimes?.get(id) ?? Number.NEGATIVE_INFINITY)
      );
      value = -Math.max(0, (now ?? newest) - newest);
    }
    for (const id of topic.directNotes) raw.set(id, value);
  }
  return rankNormalise(raw);
}

export interface ReliefField {
  size: number;
  /** The grid's square: [minX, minY, side]. */
  frame: [number, number, number];
  /** Normalised heights in [0, 1], row-major (y rows, x columns). */
  heights: Float32Array;
  bandwidth: number;
  /** Coefficient of variation of the Nadaraya-Watson field over the map's cells, before normalisation. */
  fieldCv: number;
  /** The same statistic for a Gaussian density of note counts at the same bandwidth (reported). */
  countDensityCv: number;
  /** The highest drawn point, × D. */
  maxHeightShareOfD: number;
}

export function reliefField(layout: AtlasLayout, values: ReadonlyMap<string, number>): ReliefField {
  const size = atlasLayoutConfig.reliefGrid;
  const root = layout.topics.get(layout.rootId);
  if (!root) throw new Error("The layout has no root.");
  const [minX, minY, maxX, maxY] = boundingBox(root.polygon);
  const side = Math.max(maxX - minX, maxY - minY);
  const radii = [...layout.topics.values()]
    .filter((topic) => topic.parentId !== null && topic.polygon.length > 0)
    .map((topic) => equivalentRadius(topic.polygon))
    .sort((a, b) => a - b);
  const bandwidth =
    atlasLayoutConfig.reliefBandwidthFactor *
    (radii.length > 0 ? quantileSorted(radii, 0.5) : side / 4);
  const cellSize = side / size;
  const weightSum = new Float64Array(size * size);
  const valueSum = new Float64Array(size * size);
  const reach = Math.ceil((3 * bandwidth) / cellSize);
  const twoSigma2 = 2 * bandwidth * bandwidth;
  for (const note of [...layout.notes.values()].sort((a, b) => compareIds(a.id, b.id))) {
    const s = values.get(note.id);
    if (s === undefined || !Number.isFinite(note.x)) continue;
    const cx = Math.floor((note.x - minX) / cellSize);
    const cy = Math.floor((note.y - minY) / cellSize);
    for (let gy = Math.max(0, cy - reach); gy <= Math.min(size - 1, cy + reach); gy += 1) {
      const py = minY + (gy + 0.5) * cellSize - note.y;
      for (let gx = Math.max(0, cx - reach); gx <= Math.min(size - 1, cx + reach); gx += 1) {
        const px = minX + (gx + 0.5) * cellSize - note.x;
        const k = Math.exp(-(px * px + py * py) / twoSigma2);
        const index = gy * size + gx;
        weightSum[index] = (weightSum[index] as number) + k;
        valueSum[index] = (valueSum[index] as number) + k * s;
      }
    }
  }
  const positive = [...weightSum].filter((w) => w > 0).sort((a, b) => a - b);
  const medianWeight = positive.length > 0 ? quantileSorted(positive, 0.5) : 0;
  const floor = atlasLayoutConfig.reliefEmptyCellWeight * medianWeight;
  const raw = new Float64Array(size * size);
  let max = 0;
  const mapCells: number[] = [];
  const densities: number[] = [];
  for (let i = 0; i < size * size; i += 1) {
    const w = weightSum[i] as number;
    if (w > 0 && w >= floor) {
      const value = (valueSum[i] as number) / w;
      raw[i] = value;
      if (value > max) max = value;
      mapCells.push(value);
      densities.push(w);
    }
  }
  const heights = new Float32Array(size * size);
  for (let i = 0; i < size * size; i += 1) heights[i] = max > 0 ? (raw[i] as number) / max : 0;
  const cv = (list: number[]) => {
    if (list.length === 0) return Number.NaN;
    const mean = list.reduce((sum, v) => sum + v, 0) / list.length;
    const variance = list.reduce((sum, v) => sum + (v - mean) ** 2, 0) / list.length;
    return mean === 0 ? Number.NaN : Math.sqrt(variance) / mean;
  };
  const diameter = mapDiameter(layout);
  return {
    size,
    frame: [minX, minY, side],
    heights,
    bandwidth,
    fieldCv: cv(mapCells),
    countDensityCv: cv(densities),
    maxHeightShareOfD: atlasLayoutConfig.reliefMaxHeight * (diameter > 0 ? 1 : 0)
  };
}

/** The height at a map point (nearest grid cell), in [0, 1]. */
export function heightAt(field: ReliefField, x: number, y: number): number {
  const [minX, minY, side] = field.frame;
  const gx = Math.min(field.size - 1, Math.max(0, Math.floor(((x - minX) / side) * field.size)));
  const gy = Math.min(field.size - 1, Math.max(0, Math.floor(((y - minY) / side) * field.size)));
  return field.heights[gy * field.size + gx] as number;
}
