// Exact k nearest neighbours by cosine on unit vectors (bar 3), split over worker threads.
import { availableParallelism } from "node:os";
import { Worker } from "node:worker_threads";

export interface KnnTask {
  vectors: Float32Array;
  dim: number;
  /** Matrix rows to search among (and for). */
  rows: Int32Array;
  /** Tie-break key per position in `rows` (lower first): the note ids' rank in id order. */
  tieKey: Int32Array;
  k: number;
  from: number;
  to: number;
}

/**
 * For positions `from..to` of `rows`, the `k` nearest other positions (most similar first, ties by
 * `tieKey`). Returns (to - from) × k positions into `rows`, -1 where fewer exist.
 */
export function knnRange(task: KnnTask): Int32Array {
  const { vectors, dim, rows, tieKey, k, from, to } = task;
  const n = rows.length;
  const out = new Int32Array((to - from) * k).fill(-1);
  const bestScore = new Float64Array(k);
  const bestPos = new Int32Array(k);
  for (let a = from; a < to; a += 1) {
    let filled = 0;
    const oa = rows[a]! * dim;
    for (let b = 0; b < n; b += 1) {
      if (b === a) continue;
      const ob = rows[b]! * dim;
      let dot = 0;
      for (let d = 0; d < dim; d += 1) dot += vectors[oa + d]! * vectors[ob + d]!;
      // Better = higher score, then lower tie key.
      if (filled === k) {
        const ws = bestScore[k - 1]!;
        if (dot < ws || (dot === ws && tieKey[b]! > tieKey[bestPos[k - 1]!]!)) continue;
      }
      let at = filled === k ? k - 1 : filled;
      while (
        at > 0 &&
        (bestScore[at - 1]! < dot ||
          (bestScore[at - 1]! === dot && tieKey[bestPos[at - 1]!]! > tieKey[b]!))
      ) {
        bestScore[at] = bestScore[at - 1]!;
        bestPos[at] = bestPos[at - 1]!;
        at -= 1;
      }
      bestScore[at] = dot;
      bestPos[at] = b;
      if (filled < k) filled += 1;
    }
    for (let j = 0; j < filled; j += 1) out[(a - from) * k + j] = bestPos[j]!;
  }
  return out;
}

/** The k nearest neighbours of every position, over `workers` threads (shared vectors). */
export async function knnAll(
  vectors: Float32Array,
  dim: number,
  rows: Int32Array,
  tieKey: Int32Array,
  k: number,
  workers = Math.max(1, Math.min(6, availableParallelism() - 2))
): Promise<Int32Array> {
  const n = rows.length;
  if (n < 2000 || workers <= 1) return knnRange({ vectors, dim, rows, tieKey, k, from: 0, to: n });
  const shared = new Float32Array(new SharedArrayBuffer(vectors.byteLength));
  shared.set(vectors);
  const out = new Int32Array(n * k);
  const chunk = Math.ceil(n / workers);
  await Promise.all(
    [...Array(workers).keys()].map(
      (w) =>
        new Promise<void>((resolve, reject) => {
          const from = w * chunk;
          const to = Math.min(n, from + chunk);
          if (from >= to) {
            resolve();
            return;
          }
          const worker = new Worker(new URL("./knn-worker.ts", import.meta.url));
          worker.once("message", (result: Int32Array) => {
            out.set(result, from * k);
            void worker.terminate();
            resolve();
          });
          worker.once("error", reject);
          worker.postMessage({ vectors: shared, dim, rows, tieKey, k, from, to });
        })
    )
  );
  return out;
}
