// Step 4 of the layout (§2.2): a topic's direct notes inside its "notas diretas" cell, and the note
// moves of the update path (insertion, re-spread, clamp).
//
// - Fresh placement: the notes are projected onto the two principal axes of their own vectors (each
//   axis's sign fixed so that its largest-magnitude component is positive), mapped onto the cell's
//   bounding box, clamped inside, then spread by centroidal relaxation inside the cell. The relaxation
//   keeps their rank order on each axis: after each step the centroids' x values, sorted, are handed
//   back in the notes' x rank order of the start, and likewise for y; the points are then clamped
//   inside the cell at the minimum spacing (which can perturb the order at the border).
// - A cell with 1 or 2 notes: its pole of inaccessibility; 2 notes sit 0.25 × the inradius either side
//   of it along x, in the order of their first principal projection.
import { atlasLayoutConfig } from "./config.js";
import { cosine } from "./centroids.js";
import type { VectorSource } from "./centroids.js";
import {
  boundingBox,
  clampToConvex,
  clipHalfPlane,
  insetConvex,
  poleOfInaccessibility,
  polygonArea,
  polygonCentroid
} from "./geometry.js";
import type { Polygon } from "./geometry.js";
import { gaussianStream, mulberry32 } from "./prng.js";

/** The clamp target of a cell holding `notes` notes: the cell shrunk by the minimum spacing. */
export function spacingInset(cell: Polygon, notes: number): Polygon {
  const area = polygonArea(cell);
  const pole = poleOfInaccessibility(cell, atlasLayoutConfig.polePrecision);
  const delta = Math.min(
    atlasLayoutConfig.minSpacingFactor * Math.sqrt(area / Math.max(1, notes)),
    0.5 * pole.radius
  );
  const inset = insetConvex(cell, delta);
  return inset.length > 0 ? inset : cell;
}

/** Clamps (x, y) inside the cell at the minimum spacing (the inset is computed by the caller). */
export function clampInside(inset: Polygon, x: number, y: number): [number, number] {
  return clampToConvex(inset, x, y);
}

/**
 * The two principal-axis projections of the given vectors (rows of `matrix`, n × dim, Float64): the
 * centred set's top two eigenvectors by power iteration from a seeded start, each sign fixed so that the
 * axis's largest-magnitude component is positive. Returns n × 2 projections.
 */
export function principalProjections(matrix: Float64Array, n: number, dim: number): Float64Array {
  const mean = new Float64Array(dim);
  for (let i = 0; i < n; i += 1)
    for (let d = 0; d < dim; d += 1)
      mean[d] = (mean[d] as number) + (matrix[i * dim + d] as number) / n;
  const centred = new Float64Array(n * dim);
  for (let i = 0; i < n; i += 1)
    for (let d = 0; d < dim; d += 1)
      centred[i * dim + d] = (matrix[i * dim + d] as number) - (mean[d] as number);
  const out = new Float64Array(2 * n);
  if (n <= gramLimit) return gramProjections(centred, n, dim);
  const axes: Float64Array[] = [];
  const iterations = atlasLayoutConfig.principalAxisIterations;
  for (let k = 0; k < 2; k += 1) {
    const gauss = gaussianStream(mulberry32(1000 + k));
    let axis = new Float64Array(dim).map(() => gauss());
    const orthogonalise = (vector: Float64Array) => {
      for (const previous of axes) {
        let dot = 0;
        for (let d = 0; d < dim; d += 1) dot += (vector[d] as number) * (previous[d] as number);
        for (let d = 0; d < dim; d += 1)
          vector[d] = (vector[d] as number) - dot * (previous[d] as number);
      }
      let norm = 0;
      for (let d = 0; d < dim; d += 1) norm += (vector[d] as number) ** 2;
      norm = Math.sqrt(norm);
      if (norm > 0) for (let d = 0; d < dim; d += 1) vector[d] = (vector[d] as number) / norm;
      return norm;
    };
    orthogonalise(axis);
    const projections = new Float64Array(n);
    for (let iteration = 0; iteration < iterations; iteration += 1) {
      // axis ← Xᵀ X axis
      for (let i = 0; i < n; i += 1) {
        let dot = 0;
        for (let d = 0; d < dim; d += 1)
          dot += (centred[i * dim + d] as number) * (axis[d] as number);
        projections[i] = dot;
      }
      const next = new Float64Array(dim);
      for (let i = 0; i < n; i += 1) {
        const p = projections[i] as number;
        if (p === 0) continue;
        for (let d = 0; d < dim; d += 1)
          next[d] = (next[d] as number) + p * (centred[i * dim + d] as number);
      }
      if (orthogonalise(next) === 0) break;
      axis = next;
    }
    let largest = 0;
    for (let d = 0; d < dim; d += 1)
      if (Math.abs(axis[d] as number) > Math.abs(axis[largest] as number)) largest = d;
    if ((axis[largest] as number) < 0)
      for (let d = 0; d < dim; d += 1) axis[d] = -(axis[d] as number);
    axes.push(axis);
    for (let i = 0; i < n; i += 1) {
      let dot = 0;
      for (let d = 0; d < dim; d += 1)
        dot += (centred[i * dim + d] as number) * (axis[d] as number);
      out[2 * i + k] = dot;
    }
  }
  return out;
}

/** Up to this many notes the principal axes come from the n × n Gram matrix (cheaper when n < dim). */
const gramLimit = 256;

/**
 * The same two projections through the Gram matrix G = C Cᵀ of the centred rows: its top eigenvectors
 * u_k (power iteration from a seeded start, the second after deflation) give the axes a_k = Cᵀ u_k, whose
 * signs are fixed as above; the projections are C a_k.
 */
function gramProjections(centred: Float64Array, n: number, dim: number): Float64Array {
  const gram = new Float64Array(n * n);
  for (let i = 0; i < n; i += 1) {
    for (let j = i; j < n; j += 1) {
      let dot = 0;
      for (let d = 0; d < dim; d += 1)
        dot += (centred[i * dim + d] as number) * (centred[j * dim + d] as number);
      gram[i * n + j] = dot;
      gram[j * n + i] = dot;
    }
  }
  const out = new Float64Array(2 * n);
  const iterations = atlasLayoutConfig.principalAxisIterations;
  for (let k = 0; k < 2; k += 1) {
    const gauss = gaussianStream(mulberry32(1000 + k));
    let u = new Float64Array(n).map(() => gauss());
    let lambda = 0;
    for (let iteration = 0; iteration < iterations; iteration += 1) {
      const next = new Float64Array(n);
      for (let i = 0; i < n; i += 1) {
        let sum = 0;
        for (let j = 0; j < n; j += 1) sum += (gram[i * n + j] as number) * (u[j] as number);
        next[i] = sum;
      }
      let norm = 0;
      for (const value of next) norm += value * value;
      norm = Math.sqrt(norm);
      if (norm === 0) break;
      lambda = norm;
      u = next.map((value) => value / norm);
    }
    // The axis in the vector space and its sign.
    const axis = new Float64Array(dim);
    for (let i = 0; i < n; i += 1) {
      const ui = u[i] as number;
      if (ui === 0) continue;
      for (let d = 0; d < dim; d += 1)
        axis[d] = (axis[d] as number) + ui * (centred[i * dim + d] as number);
    }
    let largest = 0;
    for (let d = 0; d < dim; d += 1)
      if (Math.abs(axis[d] as number) > Math.abs(axis[largest] as number)) largest = d;
    const sign = (axis[largest] as number) < 0 ? -1 : 1;
    let axisNorm = 0;
    for (const value of axis) axisNorm += value * value;
    axisNorm = Math.sqrt(axisNorm);
    for (let i = 0; i < n; i += 1) {
      let dot = 0;
      for (let d = 0; d < dim; d += 1)
        dot += (centred[i * dim + d] as number) * (axis[d] as number);
      out[2 * i + k] = axisNorm > 0 ? (sign * dot) / axisNorm : 0;
    }
    // Deflate: G ← G - λ u uᵀ.
    for (let i = 0; i < n; i += 1)
      for (let j = 0; j < n; j += 1)
        gram[i * n + j] =
          (gram[i * n + j] as number) - lambda * (u[i] as number) * (u[j] as number);
  }
  return out;
}

/** Ranks of `values` (0..n-1), ties by index. */
function ranksOf(values: Float64Array): Int32Array {
  const order = [...values.keys()].sort(
    (a, b) => (values[a] as number) - (values[b] as number) || a - b
  );
  const ranks = new Int32Array(values.length);
  order.forEach((index, rank) => {
    ranks[index] = rank;
  });
  return ranks;
}

/**
 * Points in one place (an insertion averaged over a single sibling lands on it) cannot be told apart by
 * a relaxation: each later copy is moved off along a golden-angle spiral of radius 0.1 × √(area / n)
 * (in index order), then clamped. Two notes alone in a cell take the small-cell rule's places instead.
 */
function separateCoincident(cell: Polygon, inset: Polygon, points: Float64Array): void {
  const n = points.length >> 1;
  const area = polygonArea(cell);
  const tolerance = Math.sqrt(area) * 1e-12;
  const step = 0.1 * Math.sqrt(area / Math.max(1, n));
  const golden = Math.PI * (3 - Math.sqrt(5));
  let moved = 0;
  for (let i = 1; i < n; i += 1) {
    for (let j = 0; j < i; j += 1) {
      const dx = (points[2 * i] as number) - (points[2 * j] as number);
      const dy = (points[2 * i + 1] as number) - (points[2 * j + 1] as number);
      if (Math.abs(dx) > tolerance || Math.abs(dy) > tolerance) continue;
      if (n === 2) {
        const pole = poleOfInaccessibility(cell, atlasLayoutConfig.polePrecision);
        const offset = atlasLayoutConfig.smallCellOffset * pole.radius;
        points[0] = pole.x - offset;
        points[1] = pole.y;
        points[2] = pole.x + offset;
        points[3] = pole.y;
        return;
      }
      moved += 1;
      const angle = moved * golden;
      const radius = step * Math.sqrt(moved);
      const [x, y] = clampInside(
        inset,
        (points[2 * i] as number) + radius * Math.cos(angle),
        (points[2 * i + 1] as number) + radius * Math.sin(angle)
      );
      points[2 * i] = x;
      points[2 * i + 1] = y;
      break;
    }
  }
}

/**
 * Centroidal relaxation inside a convex cell, `steps` times, keeping each axis's rank order of the
 * start positions (points: n × 2, updated in place).
 */
export function relaxInCell(cell: Polygon, points: Float64Array, steps: number): void {
  const n = points.length >> 1;
  if (n === 0) return;
  const inset = spacingInset(cell, n);
  for (let i = 0; i < n; i += 1) {
    const [x, y] = clampInside(inset, points[2 * i] as number, points[2 * i + 1] as number);
    points[2 * i] = x;
    points[2 * i + 1] = y;
  }
  separateCoincident(cell, inset, points);
  if (n < 3) return;
  const xs = new Float64Array(n);
  const ys = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    xs[i] = points[2 * i] as number;
    ys[i] = points[2 * i + 1] as number;
  }
  const rankX = ranksOf(xs);
  const rankY = ranksOf(ys);
  const neighbours = Math.min(n - 1, atlasLayoutConfig.relaxationNeighbours);
  const bestIndex = new Int32Array(neighbours);
  const bestDistance = new Float64Array(neighbours);
  const cx = new Float64Array(n);
  const cy = new Float64Array(n);
  for (let step = 0; step < steps; step += 1) {
    for (let i = 0; i < n; i += 1) {
      const xi = points[2 * i] as number;
      const yi = points[2 * i + 1] as number;
      // The nearest cell-mates, nearest first (ties by index), by insertion into a short list.
      let filled = 0;
      for (let j = 0; j < n; j += 1) {
        if (j === i) continue;
        const dx = (points[2 * j] as number) - xi;
        const dy = (points[2 * j + 1] as number) - yi;
        const distance = dx * dx + dy * dy;
        if (filled === neighbours && distance >= (bestDistance[neighbours - 1] as number)) continue;
        let at = filled === neighbours ? neighbours - 1 : filled;
        while (at > 0 && (bestDistance[at - 1] as number) > distance) {
          bestDistance[at] = bestDistance[at - 1] as number;
          bestIndex[at] = bestIndex[at - 1] as number;
          at -= 1;
        }
        bestDistance[at] = distance;
        bestIndex[at] = j;
        if (filled < neighbours) filled += 1;
      }
      let voronoi: Polygon = cell;
      for (let slot = 0; slot < filled; slot += 1) {
        const j = bestIndex[slot] as number;
        const xj = points[2 * j] as number;
        const yj = points[2 * j + 1] as number;
        const a = 2 * (xj - xi);
        const b = 2 * (yj - yi);
        if (a === 0 && b === 0) continue;
        voronoi = clipHalfPlane(voronoi, a, b, xj * xj + yj * yj - xi * xi - yi * yi);
        if (voronoi.length === 0) break;
      }
      const [mx, my] = voronoi.length > 0 ? polygonCentroid(voronoi) : [xi, yi];
      cx[i] = mx;
      cy[i] = my;
    }
    const sortedX = Float64Array.from(cx).sort();
    const sortedY = Float64Array.from(cy).sort();
    for (let i = 0; i < n; i += 1) {
      const [x, y] = clampInside(
        inset,
        sortedX[rankX[i] as number] as number,
        sortedY[rankY[i] as number] as number
      );
      points[2 * i] = x;
      points[2 * i + 1] = y;
    }
  }
}

/** Gathers the vectors of `noteIds` (Float64, n × dim); a missing vector is a zero row. */
export function gatherVectors(noteIds: readonly string[], vectors: VectorSource): Float64Array {
  const out = new Float64Array(noteIds.length * vectors.dim);
  noteIds.forEach((id, i) => {
    const vector = vectors.get(id);
    if (!vector) return;
    for (let d = 0; d < vectors.dim; d += 1) out[i * vectors.dim + d] = vector[d] as number;
  });
  return out;
}

/** Fresh placement of a topic's direct notes (ids sorted) in its cell; returns n × 2 positions. */
export function placeNotesFresh(
  cell: Polygon,
  noteIds: readonly string[],
  vectors: VectorSource
): Float64Array {
  const n = noteIds.length;
  const points = new Float64Array(2 * n);
  if (n === 0) return points;
  const pole = poleOfInaccessibility(cell, atlasLayoutConfig.polePrecision);
  if (n <= 2) {
    if (n === 1) {
      points[0] = pole.x;
      points[1] = pole.y;
      return points;
    }
    const projections = principalProjections(gatherVectors(noteIds, vectors), n, vectors.dim);
    const firstLow = (projections[0] as number) <= (projections[2] as number);
    const offset = atlasLayoutConfig.smallCellOffset * pole.radius;
    points[0] = pole.x + (firstLow ? -offset : offset);
    points[1] = pole.y;
    points[2] = pole.x + (firstLow ? offset : -offset);
    points[3] = pole.y;
    return points;
  }
  const projections = principalProjections(gatherVectors(noteIds, vectors), n, vectors.dim);
  const [minX, minY, maxX, maxY] = boundingBox(cell);
  let lo1 = Infinity;
  let hi1 = -Infinity;
  let lo2 = Infinity;
  let hi2 = -Infinity;
  for (let i = 0; i < n; i += 1) {
    lo1 = Math.min(lo1, projections[2 * i] as number);
    hi1 = Math.max(hi1, projections[2 * i] as number);
    lo2 = Math.min(lo2, projections[2 * i + 1] as number);
    hi2 = Math.max(hi2, projections[2 * i + 1] as number);
  }
  for (let i = 0; i < n; i += 1) {
    const u = hi1 > lo1 ? ((projections[2 * i] as number) - lo1) / (hi1 - lo1) : 0.5;
    const v = hi2 > lo2 ? ((projections[2 * i + 1] as number) - lo2) / (hi2 - lo2) : 0.5;
    points[2 * i] = minX + u * (maxX - minX);
    points[2 * i + 1] = minY + v * (maxY - minY);
  }
  relaxInCell(cell, points, atlasLayoutConfig.relaxationSteps);
  return points;
}

/**
 * U's new note: the similarity-weighted mean position of its most similar placed siblings (only the
 * new note moves), clamped inside its cell at the minimum spacing; the cell's pole when it has none.
 * Similarities at or below 0 weigh nothing; when none is positive the plain mean is used.
 */
export function insertionPosition(
  noteVector: ArrayLike<number> | undefined,
  siblings: readonly { id: string; x: number; y: number }[],
  vectors: VectorSource,
  cell: Polygon,
  notesAfter: number
): [number, number] {
  if (siblings.length === 0 || !noteVector) {
    const pole = poleOfInaccessibility(cell, atlasLayoutConfig.polePrecision);
    if (siblings.length === 0) return [pole.x, pole.y];
  }
  const scored = siblings.map((sibling) => {
    const vector = vectors.get(sibling.id);
    return { sibling, score: noteVector && vector ? cosine(noteVector, vector) : 0 };
  });
  scored.sort((a, b) => b.score - a.score || (a.sibling.id < b.sibling.id ? -1 : 1));
  const top = scored.slice(0, atlasLayoutConfig.insertionNeighbours);
  let total = 0;
  let x = 0;
  let y = 0;
  for (const { sibling, score } of top) {
    const weight = Math.max(0, score);
    total += weight;
    x += weight * sibling.x;
    y += weight * sibling.y;
  }
  if (total === 0) {
    x = top.reduce((sum, entry) => sum + entry.sibling.x, 0) / top.length;
    y = top.reduce((sum, entry) => sum + entry.sibling.y, 0) / top.length;
  } else {
    x /= total;
    y /= total;
  }
  return clampInside(spacingInset(cell, notesAfter), x, y);
}
