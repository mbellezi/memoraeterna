// The Gosper curve (flowsnake) on the hex lattice, in axial coordinates (F6 T228, D12; design §5.4).
//
// L-system A→A−B−−B+A++AA+B−, B→+A−BB−−B−A++A+B, 60° turns, from (0, 0) heading +q. Because the
// rewriting fixes + and −, the level-(n+1) string starts with the level-n string, so the first M
// cells of a deep level are the same whatever level is taken: a layout only ever asks for a prefix.

/** The six axial directions, counter-clockwise from +q. */
export const directions: readonly (readonly [number, number])[] = [
  [1, 0],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [0, -1],
  [1, -1]
];

const rules: Readonly<Record<"A" | "B", string>> = {
  A: "A-B--B+A++AA+B-",
  B: "+A-BB--B-A++A+B"
};

/** The deepest level used: 7^9 + 1 cells, far more than any library. */
export const maxLevel = 9;

/**
 * The first `count` cells of the curve, as [q0, r0, q1, r1, ...]. Consecutive cells are adjacent
 * and no cell repeats (the walk is self-avoiding; tested).
 */
export function gosperCells(count: number): Int32Array {
  if (!Number.isInteger(count) || count < 0) throw new Error(`gosperCells: bad count ${count}`);
  if (count > 7 ** maxLevel + 1)
    throw new Error(`gosperCells: ${count} cells exceed level ${maxLevel}`);
  const out = new Int32Array(count * 2);
  if (count === 0) return out;
  let q = 0;
  let r = 0;
  let heading = 0;
  let written = 1;
  const walk = (symbol: "A" | "B", depth: number): boolean => {
    if (depth === 0) {
      const [dq, dr] = directions[heading]!;
      q += dq;
      r += dr;
      out[written * 2] = q;
      out[written * 2 + 1] = r;
      written += 1;
      return written >= count;
    }
    for (const c of rules[symbol]) {
      if (c === "+") heading = (heading + 1) % 6;
      else if (c === "-") heading = (heading + 5) % 6;
      else if (walk(c as "A" | "B", depth - 1)) return true;
    }
    return false;
  };
  if (count > 1) {
    let level = 0;
    while (7 ** level + 1 < count) level += 1;
    walk("A", level);
  }
  return out;
}

/** The axial hex distance. */
export function hexDistance(q1: number, r1: number, q2: number, r2: number): number {
  const dq = q1 - q2;
  const dr = r1 - r2;
  return (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2;
}

/** One of the 12 lattice symmetries: `index = mirror * 6 + rotations` (mirror first, then 60° turns). */
export function transform(q: number, r: number, index: number): [number, number] {
  let a = q;
  let b = r;
  if (index >= 6) [a, b] = [b, a];
  for (let k = 0; k < index % 6; k += 1) [a, b] = [-b, a + b];
  return [a, b];
}

export const SQ3 = Math.sqrt(3);

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface Fit {
  orientation: number;
  /** Cell pitch in px (centre to centre), floored to 0.1. */
  pitch: number;
  /** Pixel position of axial (0, 0) after the transform. */
  ox: number;
  oy: number;
}

/** The pixel centre of an (already transformed) axial cell. */
export function cellCentre(q: number, r: number, fit: Fit): [number, number] {
  return [fit.ox + fit.pitch * (q + r / 2), fit.oy + (fit.pitch * r * SQ3) / 2];
}

/**
 * Fits the cells into `box`: for a given orientation (or the best of the 12, ties by index: the one
 * with the largest pitch), the pitch floored to 0.1 px and the map centred in the box.
 */
export function fitCells(cells: Int32Array, box: Box, orientation?: number): Fit {
  const count = cells.length / 2;
  const candidates = orientation === undefined ? [...Array(12).keys()] : [orientation];
  let best: (Fit & { raw: number; minx: number; miny: number; w: number; h: number }) | null = null;
  for (const o of candidates) {
    let minx = Infinity;
    let maxx = -Infinity;
    let miny = Infinity;
    let maxy = -Infinity;
    for (let i = 0; i < count; i += 1) {
      const [q, r] = transform(cells[i * 2]!, cells[i * 2 + 1]!, o);
      const x = q + r / 2;
      const y = (r * SQ3) / 2;
      if (x < minx) minx = x;
      if (x > maxx) maxx = x;
      if (y < miny) miny = y;
      if (y > maxy) maxy = y;
    }
    const w = maxx - minx + 1;
    const h = maxy - miny + 2 / SQ3;
    const raw = Math.min((box.x1 - box.x0) / w, (box.y1 - box.y0) / h);
    if (!best || raw > best.raw + 1e-9)
      best = { orientation: o, pitch: 0, ox: 0, oy: 0, raw, minx, miny, w, h };
  }
  const b = best!;
  const pitch = Math.floor(b.raw * 10) / 10;
  const radius = pitch / SQ3;
  return {
    orientation: b.orientation,
    pitch,
    ox: box.x0 + (box.x1 - box.x0 - b.w * pitch) / 2 + pitch / 2 - b.minx * pitch,
    oy: box.y0 + (box.y1 - box.y0 - b.h * pitch) / 2 + radius - b.miny * pitch
  };
}
