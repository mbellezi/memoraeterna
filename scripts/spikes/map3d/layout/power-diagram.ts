// Clipped power diagrams and their weight adaptation (§2.2 step 3): in-house, no dependency, no
// `Math.random`. A power cell of site i is the set of points x with |x - p_i|² - w_i <= |x - p_j|² - w_j
// for every j, clipped to the region. The region is convex, so every cell is one convex polygon.
//
// The adaptation used is the Newton rule (config.ts `weightRule: "newton"`): damped Newton steps on the
// weights toward the target areas (Kitagawa, Mérigot and Thibert), up to the record's tolerance and
// iteration caps; with moving sites, `centroidalNewton` solves the weights and then moves the sites to
// their centroids. It is a deviation from §2.2 step 2's named Nocaj-Brandes method, made before any
// data and disclosed in the record. Note (disclosed, unchanged after the first result):
// `centroidalNewton` keeps making Lloyd moves when the start is already within 1 %, where the record's
// "until within 1 %" loop would stop at 0 iterations.
//
// The "nocaj-brandes-ratio" branch below (`handleOverweighted` and the ratio update) is DEFECTIVE AND
// NOT USED: no [0.9, 1.1] clamp per step, the heavier weight lowered instead of the lighter raised, a
// start at half the target. It is kept only so the archived code reads as it ran.
import { atlasLayoutConfig } from "./config.js";
import type { MovingSiteStop } from "./config.js";
import {
  boundaryDistance,
  boundingBox,
  clampToConvex,
  clipHalfPlane,
  insetConvex,
  pointInPolygon,
  polygonArea,
  polygonCentroid
} from "./geometry.js";
import type { Polygon } from "./geometry.js";

/** The power cells of `sites` (x, y pairs) with `weights`, clipped to the convex `region`. */
export function powerCells(region: Polygon, sites: Float64Array, weights: Float64Array): Polygon[] {
  const n = weights.length;
  const cells: Polygon[] = [];
  for (let i = 0; i < n; i += 1) {
    const xi = sites[2 * i] as number;
    const yi = sites[2 * i + 1] as number;
    const wi = weights[i] as number;
    const normI = xi * xi + yi * yi;
    let cell: Polygon = region;
    for (let j = 0; j < n && cell.length > 0; j += 1) {
      if (j === i) continue;
      const xj = sites[2 * j] as number;
      const yj = sites[2 * j + 1] as number;
      const a = 2 * (xj - xi);
      const b = 2 * (yj - yi);
      if (a === 0 && b === 0) {
        // Two sites in one place: the lighter (then the later) gives way.
        const wj = weights[j] as number;
        if (wj > wi || (wj === wi && j < i)) cell = new Float64Array(0);
        continue;
      }
      const c = xj * xj + yj * yj - normI - (weights[j] as number) + wi;
      cell = clipHalfPlane(cell, a, b, c);
    }
    cells.push(cell);
  }
  return cells;
}

export interface AdaptOptions {
  /** Target areas, one per site (their sum is the region's area). */
  targets: Float64Array;
  iterations: number;
  /** Move each site to its cell's centroid every iteration (the full Nocaj-Brandes step). */
  movePositions: boolean;
  tolerance?: number;
  /** The moving-site stop (config.ts); the default is the configured one ("lloyd"). */
  movingSiteStop?: MovingSiteStop;
}

export interface AdaptResult {
  sites: Float64Array;
  weights: Float64Array;
  cells: Polygon[];
  /** Iterations run (0 when the start was already within tolerance). */
  iterations: number;
  /** max |area / target - 1| of the final cells. */
  maxError: number;
  converged: boolean;
}

export function areaErrors(cells: readonly Polygon[], targets: Float64Array): number {
  let worst = 0;
  cells.forEach((cell, i) => {
    const target = targets[i] as number;
    const error = target > 0 ? Math.abs(polygonArea(cell) / target - 1) : 0;
    if (error > worst) worst = error;
  });
  return worst;
}

/** Lowers weights until no site lies inside another's power circle (d3-voronoi-map's rule). */
function handleOverweighted(sites: Float64Array, weights: Float64Array, floor: number): void {
  const n = weights.length;
  for (let pass = 0; pass < 4 * n + 4; pass += 1) {
    let fixed = false;
    for (let i = 0; i < n; i += 1) {
      for (let j = i + 1; j < n; j += 1) {
        const dx = (sites[2 * i] as number) - (sites[2 * j] as number);
        const dy = (sites[2 * i + 1] as number) - (sites[2 * j + 1] as number);
        const d2 = dx * dx + dy * dy;
        const wi = weights[i] as number;
        const wj = weights[j] as number;
        const heavy = wi >= wj ? i : j;
        const light = heavy === i ? j : i;
        const over = (weights[heavy] as number) - (weights[light] as number) - d2;
        if (over > 0) {
          weights[heavy] = Math.max(floor, (weights[heavy] as number) - over * (1 + 1e-9));
          fixed = true;
        }
      }
    }
    if (!fixed) return;
  }
}

/**
 * Keeps every site strictly inside the region (a site on or outside the boundary is pulled in), and no
 * two sites in one place: a later copy of a site (in order) moves off along a golden-angle spiral of
 * radius 1e-4 × √(region area) × √k, then is clamped (two sites in one place have no bisector).
 */
export function clampSitesInside(region: Polygon, sites: Float64Array, margin: number): void {
  const inner = insetConvex(region, margin);
  const target = inner.length > 0 ? inner : region;
  for (let i = 0; i < sites.length; i += 2) {
    const [x, y] = clampToConvex(target, sites[i] as number, sites[i + 1] as number);
    sites[i] = x;
    sites[i + 1] = y;
  }
  const n = sites.length >> 1;
  const scale = Math.sqrt(polygonArea(region));
  const tolerance = scale * 1e-12;
  const golden = Math.PI * (3 - Math.sqrt(5));
  let moved = 0;
  for (let i = 1; i < n; i += 1) {
    for (let j = 0; j < i; j += 1) {
      if (
        Math.abs((sites[2 * i] as number) - (sites[2 * j] as number)) > tolerance ||
        Math.abs((sites[2 * i + 1] as number) - (sites[2 * j + 1] as number)) > tolerance
      )
        continue;
      moved += 1;
      const radius = 1e-4 * scale * Math.sqrt(moved);
      const [x, y] = clampToConvex(
        target,
        (sites[2 * i] as number) + radius * Math.cos(moved * golden),
        (sites[2 * i + 1] as number) + radius * Math.sin(moved * golden)
      );
      sites[2 * i] = x;
      sites[2 * i + 1] = y;
      break;
    }
  }
}

export function adaptPowerDiagram(
  region: Polygon,
  startSites: Float64Array,
  startWeights: Float64Array,
  options: AdaptOptions
): AdaptResult {
  const tolerance = options.tolerance ?? atlasLayoutConfig.areaTolerance;
  const sites = Float64Array.from(startSites);
  const weights = Float64Array.from(startWeights);
  const regionArea = polygonArea(region);
  const margin = Math.sqrt(regionArea) * 1e-9;
  const n = weights.length;
  if (n === 1) {
    return {
      sites,
      weights,
      cells: [region],
      iterations: 0,
      maxError: 0,
      converged: true
    };
  }
  const ratioRule = atlasLayoutConfig.weightRule === "nocaj-brandes-ratio";
  const floor = regionArea * atlasLayoutConfig.minWeightShare;
  clampSitesInside(region, sites, margin);
  if (ratioRule) {
    for (let i = 0; i < n; i += 1) weights[i] = Math.max(floor, weights[i] as number);
    handleOverweighted(sites, weights, floor);
  }
  let cells = powerCells(region, sites, weights);
  if (!ratioRule) cells = reviveEmptyCells(region, sites, weights, cells);
  if (
    !ratioRule &&
    options.movePositions &&
    (options.movingSiteStop ?? atlasLayoutConfig.movingSiteStop) === "literal"
  )
    return literalCentroidalNewton(
      region,
      sites,
      weights,
      cells,
      options.targets,
      options.iterations,
      tolerance
    );
  if (!ratioRule && options.movePositions)
    return centroidalNewton(
      region,
      sites,
      weights,
      cells,
      options.targets,
      options.iterations,
      tolerance
    );
  let error = areaErrors(cells, options.targets);
  let iterations = 0;
  while (error > tolerance && iterations < options.iterations) {
    iterations += 1;
    if (options.movePositions) {
      for (let i = 0; i < n; i += 1) {
        const cell = cells[i] as Polygon;
        if (cell.length === 0) continue;
        const [cx, cy] = polygonCentroid(cell);
        sites[2 * i] = cx;
        sites[2 * i + 1] = cy;
      }
      if (ratioRule) handleOverweighted(sites, weights, floor);
      cells = powerCells(region, sites, weights);
      if (!ratioRule) cells = reviveEmptyCells(region, sites, weights, cells);
    }
    if (ratioRule) {
      for (let i = 0; i < n; i += 1) {
        const area = polygonArea(cells[i] as Polygon);
        const target = options.targets[i] as number;
        const ratio = area > 0 ? target / area : 2;
        weights[i] = Math.max(floor, (weights[i] as number) * ratio);
      }
      handleOverweighted(sites, weights, floor);
      cells = powerCells(region, sites, weights);
    } else {
      cells = newtonWeightStep(region, sites, weights, cells, options.targets);
      cells = reviveEmptyCells(region, sites, weights, cells);
    }
    error = areaErrors(cells, options.targets);
  }
  return { sites, weights, cells, iterations, maxError: error, converged: error <= tolerance };
}

/** Newton steps on the weights until every cell is within tolerance, at most `steps`. */
function solveWeights(
  region: Polygon,
  sites: Float64Array,
  weights: Float64Array,
  start: Polygon[],
  targets: Float64Array,
  steps: number,
  tolerance: number
): Polygon[] {
  let cells = reviveEmptyCells(region, sites, weights, start);
  for (let step = 0; step < steps && areaErrors(cells, targets) > tolerance; step += 1) {
    const next = newtonWeightStep(region, sites, weights, cells, targets);
    if (next === cells) break;
    cells = next;
  }
  return cells;
}

/**
 * The Nocaj-Brandes iteration with sites moving, with the Newton weight rule: the weights are first
 * solved for the start sites; then each iteration moves every site to its cell's centroid and stops
 * when the cells of the moved sites are still within the tolerance of their targets (the sites are
 * centroidal and the areas hold); otherwise the weights are solved again for the moved sites.
 */
function centroidalNewton(
  region: Polygon,
  sites: Float64Array,
  weights: Float64Array,
  start: Polygon[],
  targets: Float64Array,
  iterations: number,
  tolerance: number
): AdaptResult {
  const n = weights.length;
  const steps = atlasLayoutConfig.newtonStepsPerIteration;
  let cells = solveWeights(region, sites, weights, start, targets, steps, tolerance);
  let used = 0;
  let settled = false;
  while (used < iterations && !settled) {
    used += 1;
    const keepSites = Float64Array.from(sites);
    const keepWeights = Float64Array.from(weights);
    const centroids = new Float64Array(2 * n);
    for (let i = 0; i < n; i += 1) {
      const cell = cells[i] as Polygon;
      const [cx, cy] =
        cell.length === 0
          ? [keepSites[2 * i] as number, keepSites[2 * i + 1] as number]
          : polygonCentroid(cell);
      centroids[2 * i] = cx;
      centroids[2 * i + 1] = cy;
    }
    // The full move first; a move the weights cannot balance is halved (at most three times).
    let accepted = false;
    for (let fraction = 1; fraction >= 0.125 && !accepted; fraction /= 2) {
      for (let k = 0; k < 2 * n; k += 1)
        sites[k] =
          (keepSites[k] as number) +
          fraction * ((centroids[k] as number) - (keepSites[k] as number));
      weights.set(keepWeights);
      const moved = powerCells(region, sites, weights);
      if (
        fraction === 1 &&
        moved.every((cell) => cell.length > 0) &&
        areaErrors(moved, targets) <= tolerance
      ) {
        cells = moved;
        settled = true;
        accepted = true;
        break;
      }
      const solved = solveWeights(region, sites, weights, moved, targets, steps, tolerance);
      if (areaErrors(solved, targets) <= tolerance) {
        cells = solved;
        accepted = true;
      }
    }
    if (!accepted) {
      // No move could be balanced: keep the last balanced diagram.
      sites.set(keepSites);
      weights.set(keepWeights);
      break;
    }
  }
  const maxError = areaErrors(cells, targets);
  return { sites, weights, cells, iterations: used, maxError, converged: maxError <= tolerance };
}

/**
 * The DIAGNOSTIC moving-site stop "literal" (config.ts): the record's loop, "until every cell is within
 * 1 %, at most `iterations`". The start is checked first (sites and weights untouched when it already
 * holds); each iteration moves every site to its cell's centroid, then solves the weights with the
 * Newton steps, and the loop stops as soon as every cell is within the tolerance.
 */
function literalCentroidalNewton(
  region: Polygon,
  sites: Float64Array,
  weights: Float64Array,
  start: Polygon[],
  targets: Float64Array,
  iterations: number,
  tolerance: number
): AdaptResult {
  const n = weights.length;
  const steps = atlasLayoutConfig.newtonStepsPerIteration;
  let cells = start;
  let used = 0;
  while (used < iterations && areaErrors(cells, targets) > tolerance) {
    used += 1;
    for (let i = 0; i < n; i += 1) {
      const cell = cells[i] as Polygon;
      if (cell.length === 0) continue;
      const [cx, cy] = polygonCentroid(cell);
      sites[2 * i] = cx;
      sites[2 * i + 1] = cy;
    }
    cells = solveWeights(
      region,
      sites,
      weights,
      powerCells(region, sites, weights),
      targets,
      steps,
      tolerance
    );
  }
  const maxError = areaErrors(cells, targets);
  return { sites, weights, cells, iterations: used, maxError, converged: maxError <= tolerance };
}

/**
 * Gives every empty cell its own site back: w_i = max_j (w_j - |p_i - p_j|²) + a sliver, so p_i lies in
 * its own cell (the site's power distance to itself beats every other site's).
 */
export function reviveEmptyCells(
  region: Polygon,
  sites: Float64Array,
  weights: Float64Array,
  cells: Polygon[]
): Polygon[] {
  const n = weights.length;
  let current = cells;
  if (current.every((cell) => cell.length > 0)) return current;
  const entrySites = Float64Array.from(sites);
  const entryWeights = Float64Array.from(weights);
  // The sliver grows tenfold until every cell has an area (a site on the region's boundary needs more).
  for (let round = 0, sliver = polygonArea(region) * 1e-6; round < 8; round += 1, sliver *= 10) {
    let revived = false;
    for (let i = 0; i < n; i += 1) {
      if ((current[i] as Polygon).length > 0) continue;
      let needed = -Infinity;
      for (let j = 0; j < n; j += 1) {
        if (j === i) continue;
        const dx = (sites[2 * i] as number) - (sites[2 * j] as number);
        const dy = (sites[2 * i + 1] as number) - (sites[2 * j + 1] as number);
        needed = Math.max(needed, (weights[j] as number) - (dx * dx + dy * dy));
      }
      weights[i] = needed + sliver;
      revived = true;
    }
    if (!revived) return current;
    current = powerCells(region, sites, weights);
  }
  if (current.every((cell) => cell.length > 0)) return current;
  // B1 (T249 round 2): only where the loop above still leaves a cell empty, so the layout is unchanged
  // wherever it already worked. A sliver scaled to the region swallows neighbours when sites cluster
  // far closer than the region's size; start again from the entry weights, spread the clusters that
  // hold an empty cell at their own scale and revive with a local sliver.
  sites.set(entrySites);
  weights.set(entryWeights);
  return reviveLocally(region, sites, weights);
}

/**
 * The local revive (B1's fallback): (1) the sites of each cluster that holds an empty cell (sites
 * closer than half the even spacing √(area / n), joined transitively) are re-placed on a golden-angle
 * spiral around the cluster's mean at the cluster's own radius (at least 1e-4 √area when all coincide);
 * (2) each empty cell gets w_i = max_j (w_j - |p_i - p_j|²) + ¼ of the squared distance to its nearest
 * site, up to 8 rounds; (3) if a cell is still empty, every weight is set equal (the Voronoi diagram of
 * distinct inside sites has no empty cell), and the Newton steps that follow restore the areas.
 */
function reviveLocally(region: Polygon, sites: Float64Array, weights: Float64Array): Polygon[] {
  const n = weights.length;
  let current = powerCells(region, sites, weights);
  const area = polygonArea(region);
  const reach = 0.5 * Math.sqrt(area / n);
  const distance2 = (i: number, j: number) => {
    const dx = (sites[2 * i] as number) - (sites[2 * j] as number);
    const dy = (sites[2 * i + 1] as number) - (sites[2 * j + 1] as number);
    return dx * dx + dy * dy;
  };
  const cluster = new Int32Array(n).fill(-1);
  for (let start = 0; start < n; start += 1) {
    if (cluster[start] !== -1) continue;
    const members = [start];
    cluster[start] = start;
    for (let head = 0; head < members.length; head += 1) {
      const i = members[head] as number;
      for (let j = 0; j < n; j += 1)
        if (cluster[j] === -1 && distance2(i, j) < reach * reach) {
          cluster[j] = start;
          members.push(j);
        }
    }
    if (members.length < 2 || !members.some((i) => (current[i] as Polygon).length === 0)) continue;
    members.sort((a, b) => a - b);
    let mx = 0;
    let my = 0;
    for (const i of members) {
      mx += sites[2 * i] as number;
      my += sites[2 * i + 1] as number;
    }
    mx /= members.length;
    my /= members.length;
    let radius = 0;
    for (const i of members)
      radius = Math.max(
        radius,
        Math.hypot((sites[2 * i] as number) - mx, (sites[2 * i + 1] as number) - my)
      );
    radius = Math.max(radius, 1e-4 * Math.sqrt(area));
    const golden = Math.PI * (3 - Math.sqrt(5));
    members.forEach((i, k) => {
      const rho = radius * Math.sqrt((k + 0.5) / members.length);
      sites[2 * i] = mx + rho * Math.cos(k * golden);
      sites[2 * i + 1] = my + rho * Math.sin(k * golden);
    });
  }
  clampSitesInside(region, sites, Math.sqrt(area) * 1e-9);
  current = powerCells(region, sites, weights);
  for (let round = 0; round < 8 && current.some((cell) => cell.length === 0); round += 1) {
    for (let i = 0; i < n; i += 1) {
      if ((current[i] as Polygon).length > 0) continue;
      let needed = -Infinity;
      let nearest = Infinity;
      for (let j = 0; j < n; j += 1) {
        if (j === i) continue;
        const d2 = distance2(i, j);
        needed = Math.max(needed, (weights[j] as number) - d2);
        nearest = Math.min(nearest, d2);
      }
      weights[i] = needed + 0.25 * nearest;
    }
    current = powerCells(region, sites, weights);
  }
  if (current.some((cell) => cell.length === 0)) {
    weights.fill(0);
    current = powerCells(region, sites, weights);
  }
  return current;
}

/** Length of cell i's boundary on the line a x + b y = c (its face shared with the other site). */
function faceLength(cell: Polygon, a: number, b: number, c: number, tolerance: number): number {
  const n = cell.length >> 1;
  const norm = Math.hypot(a, b);
  if (norm === 0) return 0;
  let total = 0;
  for (let k = 0; k < n; k += 1) {
    const l = k + 1 === n ? 0 : k + 1;
    const x0 = cell[2 * k] as number;
    const y0 = cell[2 * k + 1] as number;
    const x1 = cell[2 * l] as number;
    const y1 = cell[2 * l + 1] as number;
    if (
      Math.abs(a * x0 + b * y0 - c) / norm <= tolerance &&
      Math.abs(a * x1 + b * y1 - c) / norm <= tolerance
    )
      total += Math.hypot(x1 - x0, y1 - y0);
  }
  return total;
}

/** Solves A x = rhs in place by Gaussian elimination with partial pivoting (A is n × n, row-major). */
function solveDense(matrix: Float64Array, rhs: Float64Array, n: number): Float64Array {
  const a = Float64Array.from(matrix);
  const x = Float64Array.from(rhs);
  for (let col = 0; col < n; col += 1) {
    let pivot = col;
    for (let row = col + 1; row < n; row += 1)
      if (Math.abs(a[row * n + col] as number) > Math.abs(a[pivot * n + col] as number))
        pivot = row;
    if (pivot !== col) {
      for (let k = 0; k < n; k += 1) {
        const swap = a[col * n + k] as number;
        a[col * n + k] = a[pivot * n + k] as number;
        a[pivot * n + k] = swap;
      }
      const swap = x[col] as number;
      x[col] = x[pivot] as number;
      x[pivot] = swap;
    }
    const diagonal = a[col * n + col] as number;
    if (Math.abs(diagonal) < 1e-300) continue;
    for (let row = col + 1; row < n; row += 1) {
      const factor = (a[row * n + col] as number) / diagonal;
      if (factor === 0) continue;
      for (let k = col; k < n; k += 1)
        a[row * n + k] = (a[row * n + k] as number) - factor * (a[col * n + k] as number);
      x[row] = (x[row] as number) - factor * (x[col] as number);
    }
  }
  for (let row = n - 1; row >= 0; row -= 1) {
    let sum = x[row] as number;
    for (let k = row + 1; k < n; k += 1) sum -= (a[row * n + k] as number) * (x[k] as number);
    const diagonal = a[row * n + row] as number;
    x[row] = Math.abs(diagonal) < 1e-300 ? 0 : sum / diagonal;
  }
  return x;
}

/**
 * One damped Newton step on the weights toward the target areas (Kitagawa, Mérigot and Thibert 2019:
 * the area of cell i grows with w_i at the rate Σ_j |face_ij| / (2 |p_i - p_j|), and falls with w_j at
 * |face_ij| / (2 |p_i - p_j|)). The step is halved until no cell shrinks below half the smaller of
 * its current smallest area and the smallest target, and the worst area error does not grow.
 */
function newtonWeightStep(
  region: Polygon,
  sites: Float64Array,
  weights: Float64Array,
  cells: Polygon[],
  targets: Float64Array
): Polygon[] {
  const n = weights.length;
  const scale = Math.sqrt(polygonArea(region));
  const tolerance = scale * 1e-9;
  const hessian = new Float64Array(n * n);
  const areas = cells.map((cell) => polygonArea(cell));
  for (let i = 0; i < n; i += 1) {
    const xi = sites[2 * i] as number;
    const yi = sites[2 * i + 1] as number;
    const normI = xi * xi + yi * yi;
    for (let j = i + 1; j < n; j += 1) {
      const xj = sites[2 * j] as number;
      const yj = sites[2 * j + 1] as number;
      const a = 2 * (xj - xi);
      const b = 2 * (yj - yi);
      const distance = Math.hypot(xj - xi, yj - yi);
      if (distance === 0) continue;
      const c = xj * xj + yj * yj - normI - (weights[j] as number) + (weights[i] as number);
      const face = faceLength(cells[i] as Polygon, a, b, c, tolerance);
      if (face <= 0) continue;
      const rate = face / (2 * distance);
      hessian[i * n + j] = -rate;
      hessian[j * n + i] = -rate;
      hessian[i * n + i] = (hessian[i * n + i] as number) + rate;
      hessian[j * n + j] = (hessian[j * n + j] as number) + rate;
    }
  }
  // The Hessian is a graph Laplacian (weights are defined up to a constant): pin the mean step to 0.
  let meanDiagonal = 0;
  for (let i = 0; i < n; i += 1) meanDiagonal += hessian[i * n + i] as number;
  meanDiagonal = meanDiagonal / n || 1;
  for (let i = 0; i < n; i += 1)
    for (let j = 0; j < n; j += 1)
      hessian[i * n + j] = (hessian[i * n + j] as number) + meanDiagonal / n;
  const gradient = Float64Array.from(areas, (area, i) => (targets[i] as number) - area);
  const step = solveDense(hessian, gradient, n);
  const startError = areaErrors(cells, targets);
  const minArea = Math.min(...areas);
  const minTarget = Math.min(...targets);
  const floorArea = 0.5 * Math.min(minArea, minTarget);
  let tau = 1;
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const trial = Float64Array.from(weights, (w, i) => w + tau * (step[i] as number));
    const trialCells = powerCells(region, sites, trial);
    const trialAreas = trialCells.map((cell) => polygonArea(cell));
    if (Math.min(...trialAreas) >= floorArea && areaErrors(trialCells, targets) <= startError) {
      weights.set(trial);
      return trialCells;
    }
    tau /= 2;
  }
  return cells;
}

/**
 * Sites on a golden-angle spiral inside a convex region, in the given order: the k-th of n at angle
 * k × the golden angle and at √((k + ½) / n) of the way from the centroid to the boundary.
 */
export function goldenSpiralSites(region: Polygon, n: number): Float64Array {
  const [cx, cy] = polygonCentroid(region);
  const golden = Math.PI * (3 - Math.sqrt(5));
  const out = new Float64Array(2 * n);
  for (let k = 0; k < n; k += 1) {
    const angle = k * golden;
    const reach = rayToBoundary(region, cx, cy, Math.cos(angle), Math.sin(angle));
    const rho = Math.sqrt((k + 0.5) / n);
    out[2 * k] = cx + rho * reach * Math.cos(angle);
    out[2 * k + 1] = cy + rho * reach * Math.sin(angle);
  }
  return out;
}

/** Distance from an inside point along the unit direction (dx, dy) to a convex polygon's boundary. */
export function rayToBoundary(
  region: Polygon,
  x: number,
  y: number,
  dx: number,
  dy: number
): number {
  const n = region.length >> 1;
  let best = Infinity;
  for (let i = 0; i < n; i += 1) {
    const j = i + 1 === n ? 0 : i + 1;
    const ax = region[2 * i] as number;
    const ay = region[2 * i + 1] as number;
    const ex = (region[2 * j] as number) - ax;
    const ey = (region[2 * j + 1] as number) - ay;
    const denominator = dx * ey - dy * ex;
    if (Math.abs(denominator) < 1e-300) continue;
    const t = ((ax - x) * ey - (ay - y) * ex) / denominator;
    const u = ((ax - x) * dy - (ay - y) * dx) / denominator;
    if (t > 0 && u >= -1e-12 && u <= 1 + 1e-12 && t < best) best = t;
  }
  return Number.isFinite(best) ? best : 0;
}

/**
 * The point of a convex polygon farthest from every existing site (§2.2: a new topic's site), sought
 * on a grid of the polygon's box and along its edges; ties broken by the angle around the polygon's
 * centroid, then by `tieKey` (the new topic's id, a constant for one search).
 */
export function farthestPoint(region: Polygon, sites: Float64Array): [number, number] {
  const [minX, minY, maxX, maxY] = boundingBox(region);
  const [cx, cy] = polygonCentroid(region);
  const grid = atlasLayoutConfig.farthestPointGrid;
  const edgeSamples = atlasLayoutConfig.farthestPointEdgeSamples;
  let best = -Infinity;
  let bx = cx;
  let by = cy;
  let bestAngle = Infinity;
  const consider = (x: number, y: number) => {
    let nearest = Infinity;
    for (let i = 0; i < sites.length; i += 2) {
      const dx = x - (sites[i] as number);
      const dy = y - (sites[i + 1] as number);
      const d = dx * dx + dy * dy;
      if (d < nearest) nearest = d;
    }
    if (sites.length === 0) nearest = -boundaryDistance(region, x, y);
    const angle = Math.atan2(y - cy, x - cx);
    if (nearest > best || (nearest === best && angle < bestAngle)) {
      best = nearest;
      bx = x;
      by = y;
      bestAngle = angle;
    }
  };
  for (let gx = 0; gx <= grid; gx += 1) {
    for (let gy = 0; gy <= grid; gy += 1) {
      const x = minX + ((maxX - minX) * gx) / grid;
      const y = minY + ((maxY - minY) * gy) / grid;
      if (pointInPolygon(region, x, y)) consider(x, y);
    }
  }
  const n = region.length >> 1;
  for (let i = 0; i < n; i += 1) {
    const j = i + 1 === n ? 0 : i + 1;
    for (let s = 0; s < edgeSamples; s += 1) {
      const t = s / edgeSamples;
      consider(
        (region[2 * i] as number) + t * ((region[2 * j] as number) - (region[2 * i] as number)),
        (region[2 * i + 1] as number) +
          t * ((region[2 * j + 1] as number) - (region[2 * i + 1] as number))
      );
    }
  }
  return [bx, by];
}
