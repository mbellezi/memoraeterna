// The layout's only randomness (§2.2): mulberry32 seeded by stated integers, or SHA-256 of ids. No
// `Math.random`. Everything here is a pure function of its seed.
import { createHash } from "node:crypto";

/** mulberry32: a 32-bit state, one uniform number in [0, 1) per call. */
export function mulberry32(seed: number): () => number {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The first 32 bits of SHA-256 of `text`, as an unsigned integer: the seed of an id's stream. */
export function sha256Seed(text: string): number {
  return createHash("sha256").update(text, "utf8").digest().readUInt32BE(0);
}

/** A standard normal number per call (Box-Muller on a uniform stream; the spare is kept). */
export function gaussianStream(next: () => number): () => number {
  let spare: number | null = null;
  return () => {
    if (spare !== null) {
      const value = spare;
      spare = null;
      return value;
    }
    let u = next();
    while (u <= 0) u = next();
    const v = next();
    const radius = Math.sqrt(-2 * Math.log(u));
    spare = radius * Math.sin(2 * Math.PI * v);
    return radius * Math.cos(2 * Math.PI * v);
  };
}

/** A unit Gaussian vector of `dim` components seeded by SHA-256 of `id`. */
export function seededUnitVector(id: string, dim: number): Float64Array {
  const gauss = gaussianStream(mulberry32(sha256Seed(id)));
  const out = new Float64Array(dim);
  let norm = 0;
  for (let d = 0; d < dim; d += 1) {
    const value = gauss();
    out[d] = value;
    norm += value * value;
  }
  const scale = norm > 0 ? 1 / Math.sqrt(norm) : 0;
  for (let d = 0; d < dim; d += 1) out[d] = (out[d] as number) * scale;
  return out;
}

/** A seeded Fisher-Yates permutation of 0..n-1. */
export function seededPermutation(n: number, seed: number): Int32Array {
  const next = mulberry32(seed);
  const out = new Int32Array(n).map((_, index) => index);
  for (let i = n - 1; i > 0; i -= 1) {
    const j = Math.floor(next() * (i + 1));
    const swap = out[i] as number;
    out[i] = out[j] as number;
    out[j] = swap;
  }
  return out;
}

/** `count` distinct positions of 0..n-1 chosen uniformly without replacement, in ascending order. */
export function seededSample(n: number, count: number, seed: number): Int32Array {
  if (count > n) throw new Error(`Cannot choose ${count} of ${n}.`);
  const permutation = seededPermutation(n, seed);
  return permutation.slice(0, count).sort();
}

/** Byte order of ids (the layout sorts its input rows by id this way). */
export const compareIds = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
