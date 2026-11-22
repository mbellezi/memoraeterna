// Exact k nearest neighbours by dot product over unit vectors (the reported ceiling of (c)), for a range
// of rows; run in a worker thread by quality.ts, or inline for small sets.
import { isMainThread, parentPort, workerData } from "node:worker_threads";

export function knnRows(
  vectors: Float32Array,
  dim: number,
  n: number,
  k: number,
  from: number,
  to: number
): Int32Array {
  const out = new Int32Array((to - from) * k).fill(-1);
  const bestScore = new Float64Array(k);
  const bestIndex = new Int32Array(k);
  for (let a = from; a < to; a += 1) {
    let filled = 0;
    const oa = a * dim;
    for (let b = 0; b < n; b += 1) {
      if (b === a) continue;
      const ob = b * dim;
      let dot = 0;
      for (let d = 0; d < dim; d += 1) dot += vectors[oa + d]! * vectors[ob + d]!;
      if (filled === k && dot <= bestScore[k - 1]!) continue;
      let at = filled === k ? k - 1 : filled;
      while (at > 0 && bestScore[at - 1]! < dot) {
        bestScore[at] = bestScore[at - 1]!;
        bestIndex[at] = bestIndex[at - 1]!;
        at -= 1;
      }
      bestScore[at] = dot;
      bestIndex[at] = b;
      if (filled < k) filled += 1;
    }
    for (let s = 0; s < filled; s += 1) out[(a - from) * k + s] = bestIndex[s]!;
  }
  return out;
}

if (!isMainThread && parentPort && workerData && (workerData as { vectors?: unknown }).vectors) {
  const task = workerData as {
    vectors: Float32Array;
    dim: number;
    n: number;
    k: number;
    from: number;
    to: number;
  };
  parentPort.postMessage(knnRows(task.vectors, task.dim, task.n, task.k, task.from, task.to));
}
