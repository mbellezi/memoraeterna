// Step 1 of the layout (§2.2): each topic's centroid is the normalised mean of its subtree notes'
// vectors, and its weight is its subtree note count, with a minimum of 1.
import { compareIds } from "./prng.js";

/** A note's vector by id (a view into the input file's Float32 body, or a synthetic vector). */
export interface VectorSource {
  readonly dim: number;
  get(noteId: string): Float32Array | undefined;
}

export function mapVectorSource(
  dim: number,
  vectors: ReadonlyMap<string, Float32Array>
): VectorSource {
  return { dim, get: (noteId) => vectors.get(noteId) };
}

/** The tree the layout reads: parent of each topic and the direct notes of each topic. */
export interface TreeView {
  rootId: string;
  /** Children of each topic, ids sorted. */
  children: ReadonlyMap<string, readonly string[]>;
  /** Direct notes of each topic, ids sorted. */
  directNotes: ReadonlyMap<string, readonly string[]>;
}

/** Subtree note counts of every topic reachable from the root. */
export function subtreeCounts(tree: TreeView): Map<string, number> {
  const counts = new Map<string, number>();
  const visit = (id: string): number => {
    let total = tree.directNotes.get(id)?.length ?? 0;
    for (const child of tree.children.get(id) ?? []) total += visit(child);
    counts.set(id, total);
    return total;
  };
  visit(tree.rootId);
  return counts;
}

/** The layout weight: the subtree note count, at least 1. */
export function topicWeight(counts: ReadonlyMap<string, number>, id: string): number {
  return Math.max(1, counts.get(id) ?? 0);
}

export function normalise(vector: Float64Array): Float64Array {
  let norm = 0;
  for (const value of vector) norm += value * value;
  if (norm === 0) return vector;
  const scale = 1 / Math.sqrt(norm);
  for (let d = 0; d < vector.length; d += 1) vector[d] = (vector[d] as number) * scale;
  return vector;
}

/** Normalised mean of the subtree notes' vectors of every topic (a zero vector when it has none). */
export function topicCentroids(tree: TreeView, vectors: VectorSource): Map<string, Float64Array> {
  const sums = new Map<string, Float64Array>();
  const visit = (id: string): Float64Array => {
    const sum = new Float64Array(vectors.dim);
    for (const noteId of tree.directNotes.get(id) ?? []) {
      const vector = vectors.get(noteId);
      if (!vector) continue;
      for (let d = 0; d < vectors.dim; d += 1) sum[d] = (sum[d] as number) + (vector[d] as number);
    }
    for (const child of [...(tree.children.get(id) ?? [])].sort(compareIds)) {
      const childSum = visit(child);
      for (let d = 0; d < vectors.dim; d += 1)
        sum[d] = (sum[d] as number) + (childSum[d] as number);
    }
    sums.set(id, sum);
    return sum;
  };
  visit(tree.rootId);
  const centroids = new Map<string, Float64Array>();
  for (const [id, sum] of sums) centroids.set(id, normalise(Float64Array.from(sum)));
  return centroids;
}

export function cosine(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let d = 0; d < a.length; d += 1) {
    const x = a[d] as number;
    const y = b[d] as number;
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  return na === 0 || nb === 0 ? 0 : dot / Math.sqrt(na * nb);
}
