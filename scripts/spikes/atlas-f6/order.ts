// The fixed in-topic order of the Atlas (gate, "The layout under test"): recursive principal-axis
// bisection on the notes' stored unit vectors, computed on the set's Gram matrix; and the random
// in-topic order bar 3 compares it with.

export interface OrderInput {
  /** Note ids, any order. */
  ids: readonly string[];
  /** Vector row per id (-1: no vector). */
  rows: readonly number[];
  vectors: Float32Array;
  dim: number;
}

const byId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export const powerIterations = 30;

function vectorNorm(v: Float64Array): number {
  let sum = 0;
  for (let i = 0; i < v.length; i += 1) sum += v[i]! * v[i]!;
  return Math.sqrt(sum);
}

/** Sorted indices into `items` by score ascending, ties by id. */
function sortByScore(
  items: readonly number[],
  score: Float64Array,
  ids: readonly string[]
): number[] {
  return [...items].sort((a, b) => score[a]! - score[b]! || byId(ids[a]!, ids[b]!));
}

/**
 * Orders one topic's own notes: the notes with a vector by recursive principal-axis bisection,
 * then the notes without one, by id.
 */
export function bisectionOrder(input: OrderInput): string[] {
  const withVector: number[] = [];
  const without: string[] = [];
  input.ids.forEach((id, i) => (input.rows[i]! >= 0 ? withVector.push(i) : without.push(id)));
  // Canonical member order (by id) so the result does not depend on the input order.
  withVector.sort((a, b) => byId(input.ids[a]!, input.ids[b]!));
  const ids = withVector.map((i) => input.ids[i]!);
  const rows = withVector.map((i) => input.rows[i]!);
  const n = ids.length;
  const { vectors, dim } = input;
  const gram = new Float64Array(n * n);
  for (let i = 0; i < n; i += 1) {
    const oi = rows[i]! * dim;
    for (let j = i; j < n; j += 1) {
      const oj = rows[j]! * dim;
      let dot = 0;
      for (let k = 0; k < dim; k += 1) dot += vectors[oi + k]! * vectors[oj + k]!;
      gram[i * n + j] = dot;
      gram[j * n + i] = dot;
    }
  }
  const score = new Float64Array(n);
  const ordered: number[] = [];
  const recurse = (members: number[], parentScore: Float64Array | null) => {
    const m = members.length;
    if (m === 0) return;
    if (m === 1) {
      ordered.push(members[0]!);
      return;
    }
    // Centred Gram of the subset.
    const rowMean = new Float64Array(m);
    let total = 0;
    for (let a = 0; a < m; a += 1) {
      let sum = 0;
      const ia = members[a]! * n;
      for (let b = 0; b < m; b += 1) sum += gram[ia + members[b]!]!;
      rowMean[a] = sum / m;
      total += sum;
    }
    total /= m * m;
    const c = new Float64Array(m * m);
    for (let a = 0; a < m; a += 1) {
      const ia = members[a]! * n;
      for (let b = 0; b < m; b += 1)
        c[a * m + b] = gram[ia + members[b]!]! - rowMean[a]! - rowMean[b]! + total;
    }
    // Start: the column of the point farthest from the centre (first by member order on ties).
    let far = 0;
    for (let a = 1; a < m; a += 1) if (c[a * m + a]! > c[far * m + far]! + 1e-15) far = a;
    let u = new Float64Array(m);
    for (let a = 0; a < m; a += 1) u[a] = c[a * m + far]!;
    let norm = vectorNorm(u);
    const local = new Float64Array(m);
    if (norm > 1e-12) {
      for (let a = 0; a < m; a += 1) u[a]! /= norm;
      for (let it = 0; it < powerIterations; it += 1) {
        const next = new Float64Array(m);
        for (let a = 0; a < m; a += 1) {
          let sum = 0;
          for (let b = 0; b < m; b += 1) sum += c[a * m + b]! * u[b]!;
          next[a] = sum;
        }
        norm = vectorNorm(next);
        if (norm <= 1e-12) break;
        for (let a = 0; a < m; a += 1) next[a]! /= norm;
        u = next;
      }
      for (let a = 0; a < m; a += 1) local[a] = u[a]!;
    }
    // Sign: agree with the parent split's order; at the top, the first member by id sits low.
    let agreement = 0;
    if (parentScore)
      for (let a = 0; a < m; a += 1) agreement += local[a]! * parentScore[members[a]!]!;
    else agreement = -local[0]!;
    if (agreement < 0) for (let a = 0; a < m; a += 1) local[a] = -local[a]!;
    const own = new Float64Array(n);
    for (let a = 0; a < m; a += 1) {
      own[members[a]!] = local[a]!;
      score[members[a]!] = local[a]!;
    }
    const sorted = sortByScore(members, own, ids);
    if (m <= 3) {
      ordered.push(...sorted);
      return;
    }
    const half = Math.ceil(m / 2);
    recurse(sorted.slice(0, half), own);
    recurse(sorted.slice(half), own);
  };
  recurse(
    ids.map((_, i) => i),
    null
  );
  return [...ordered.map((i) => ids[i]!), ...without.sort(byId)];
}

/** mulberry32: a small deterministic PRNG. */
export function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A random order of the ids (Fisher-Yates over the id-sorted list, from `next`). */
export function randomOrder(ids: readonly string[], next: () => number): string[] {
  const out = [...ids].sort(byId);
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(next() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}
