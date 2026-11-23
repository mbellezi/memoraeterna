// Plane geometry of the layout (pure, Float64, no DOM). A polygon is a flat Float64Array
// [x0, y0, x1, y1, ...], counter-clockwise, without the closing vertex. Every territory of the layout is
// a power cell clipped to a convex region, so the polygons here are convex; the checks used by the
// instruments (`isSimplePolygon`, `polygonInside`) do not assume it.

export type Polygon = Float64Array;

export const emptyPolygon = (): Polygon => new Float64Array(0);

export function vertexCount(polygon: Polygon): number {
  return polygon.length >> 1;
}

/** Signed area (positive when counter-clockwise). */
export function signedArea(polygon: Polygon): number {
  const n = polygon.length >> 1;
  let sum = 0;
  for (let i = 0; i < n; i += 1) {
    const j = i + 1 === n ? 0 : i + 1;
    sum +=
      (polygon[2 * i] as number) * (polygon[2 * j + 1] as number) -
      (polygon[2 * j] as number) * (polygon[2 * i + 1] as number);
  }
  return sum / 2;
}

export function polygonArea(polygon: Polygon): number {
  return Math.abs(signedArea(polygon));
}

/** Area centroid; the vertex mean for a degenerate polygon. */
export function polygonCentroid(polygon: Polygon): [number, number] {
  const n = polygon.length >> 1;
  if (n === 0) return [Number.NaN, Number.NaN];
  let a = 0;
  let cx = 0;
  let cy = 0;
  // Relative to the first vertex, for precision on small cells far from the origin.
  const ox = polygon[0] as number;
  const oy = polygon[1] as number;
  for (let i = 0; i < n; i += 1) {
    const j = i + 1 === n ? 0 : i + 1;
    const xi = (polygon[2 * i] as number) - ox;
    const yi = (polygon[2 * i + 1] as number) - oy;
    const xj = (polygon[2 * j] as number) - ox;
    const yj = (polygon[2 * j + 1] as number) - oy;
    const cross = xi * yj - xj * yi;
    a += cross;
    cx += (xi + xj) * cross;
    cy += (yi + yj) * cross;
  }
  if (Math.abs(a) < 1e-300) {
    let mx = 0;
    let my = 0;
    for (let i = 0; i < n; i += 1) {
      mx += polygon[2 * i] as number;
      my += polygon[2 * i + 1] as number;
    }
    return [mx / n, my / n];
  }
  return [ox + cx / (3 * a), oy + cy / (3 * a)];
}

/** The regular polygon of `sides` sides and area `area`, centred on (cx, cy), first vertex at angle 0. */
export function regularPolygon(sides: number, area: number, cx = 0, cy = 0): Polygon {
  // Area of a regular n-gon of circumradius R: n R² sin(2π / n) / 2.
  const radius = Math.sqrt((2 * area) / (sides * Math.sin((2 * Math.PI) / sides)));
  const out = new Float64Array(2 * sides);
  for (let k = 0; k < sides; k += 1) {
    const angle = (2 * Math.PI * k) / sides;
    out[2 * k] = cx + radius * Math.cos(angle);
    out[2 * k + 1] = cy + radius * Math.sin(angle);
  }
  return out;
}

/**
 * Sutherland-Hodgman against one half-plane a x + b y <= c. A polygon wholly inside is returned as it
 * is (the same array), so an unaffected cell stays bit-identical.
 */
export function clipHalfPlane(polygon: Polygon, a: number, b: number, c: number): Polygon {
  const n = polygon.length >> 1;
  if (n === 0) return polygon;
  let allInside = true;
  let allOutside = true;
  const side = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    const value = a * (polygon[2 * i] as number) + b * (polygon[2 * i + 1] as number) - c;
    side[i] = value;
    if (value > 0) allInside = false;
    else allOutside = false;
  }
  if (allInside) return polygon;
  if (allOutside) return emptyPolygon();
  const out: number[] = [];
  for (let i = 0; i < n; i += 1) {
    const j = i + 1 === n ? 0 : i + 1;
    const si = side[i] as number;
    const sj = side[j] as number;
    const xi = polygon[2 * i] as number;
    const yi = polygon[2 * i + 1] as number;
    if (si <= 0) out.push(xi, yi);
    if ((si <= 0 && sj > 0) || (si > 0 && sj <= 0)) {
      const t = si / (si - sj);
      const xj = polygon[2 * j] as number;
      const yj = polygon[2 * j + 1] as number;
      out.push(xi + t * (xj - xi), yi + t * (yj - yi));
    }
  }
  if (out.length < 6) return emptyPolygon();
  return Float64Array.from(out);
}

/** Axis-aligned bounding box [minX, minY, maxX, maxY]. */
export function boundingBox(polygon: Polygon): [number, number, number, number] {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < polygon.length; i += 2) {
    const x = polygon[i] as number;
    const y = polygon[i + 1] as number;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return [minX, minY, maxX, maxY];
}

/** Signed distance from (x, y) to the boundary of a convex CCW polygon: positive inside. */
export function convexInsideDistance(polygon: Polygon, x: number, y: number): number {
  const n = polygon.length >> 1;
  let best = Infinity;
  for (let i = 0; i < n; i += 1) {
    const j = i + 1 === n ? 0 : i + 1;
    const x0 = polygon[2 * i] as number;
    const y0 = polygon[2 * i + 1] as number;
    const dx = (polygon[2 * j] as number) - x0;
    const dy = (polygon[2 * j + 1] as number) - y0;
    const length = Math.hypot(dx, dy);
    if (length === 0) continue;
    // Inward normal of a CCW edge is (-dy, dx).
    const distance = ((x - x0) * -dy + (y - y0) * dx) / length;
    if (distance < best) best = distance;
  }
  return best;
}

/** Distance from (x, y) to the polygon's boundary (unsigned; any simple polygon). */
export function boundaryDistance(polygon: Polygon, x: number, y: number): number {
  const n = polygon.length >> 1;
  let best = Infinity;
  for (let i = 0; i < n; i += 1) {
    const j = i + 1 === n ? 0 : i + 1;
    best = Math.min(
      best,
      segmentDistance(
        x,
        y,
        polygon[2 * i] as number,
        polygon[2 * i + 1] as number,
        polygon[2 * j] as number,
        polygon[2 * j + 1] as number
      )
    );
  }
  return best;
}

export function segmentDistance(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const [x, y] = closestOnSegment(px, py, ax, ay, bx, by);
  return Math.hypot(px - x, py - y);
}

export function closestOnSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): [number, number] {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSq = dx * dx + dy * dy;
  const t =
    lengthSq === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lengthSq));
  return [ax + t * dx, ay + t * dy];
}

/** Ray-casting point-in-polygon (any simple polygon; boundary counts as inside within `tolerance`). */
export function pointInPolygon(polygon: Polygon, x: number, y: number, tolerance = 0): boolean {
  if (tolerance > 0 && boundaryDistance(polygon, x, y) <= tolerance) return true;
  const n = polygon.length >> 1;
  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i, i += 1) {
    const xi = polygon[2 * i] as number;
    const yi = polygon[2 * i + 1] as number;
    const xj = polygon[2 * j] as number;
    const yj = polygon[2 * j + 1] as number;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** The convex polygon shrunk inward by `delta` (empty when nothing is left). */
export function insetConvex(polygon: Polygon, delta: number): Polygon {
  const n = polygon.length >> 1;
  let out: Polygon = polygon;
  for (let i = 0; i < n && out.length > 0; i += 1) {
    const j = i + 1 === n ? 0 : i + 1;
    const x0 = polygon[2 * i] as number;
    const y0 = polygon[2 * i + 1] as number;
    const dx = (polygon[2 * j] as number) - x0;
    const dy = (polygon[2 * j + 1] as number) - y0;
    const length = Math.hypot(dx, dy);
    if (length === 0) continue;
    // Keep points whose inward distance to this edge is >= delta:
    // (-dy (x - x0) + dx (y - y0)) / length >= delta  <=>  dy x - dx y <= dy x0 - dx y0 - delta length.
    out = clipHalfPlane(out, dy, -dx, dy * x0 - dx * y0 - delta * length);
  }
  return out;
}

/** The nearest point of a convex polygon to (x, y); (x, y) itself when inside. */
export function clampToConvex(polygon: Polygon, x: number, y: number): [number, number] {
  const n = polygon.length >> 1;
  if (n === 0) return [x, y];
  if (convexInsideDistance(polygon, x, y) >= 0) return [x, y];
  let best = Infinity;
  let bx = x;
  let by = y;
  for (let i = 0; i < n; i += 1) {
    const j = i + 1 === n ? 0 : i + 1;
    const [cx, cy] = closestOnSegment(
      x,
      y,
      polygon[2 * i] as number,
      polygon[2 * i + 1] as number,
      polygon[2 * j] as number,
      polygon[2 * j + 1] as number
    );
    const d = (cx - x) * (cx - x) + (cy - y) * (cy - y);
    if (d < best) {
      best = d;
      bx = cx;
      by = cy;
    }
  }
  return [bx, by];
}

/** True when the polygon has at least 3 vertices, a positive area and no two non-adjacent edges meet. */
export function isSimplePolygon(polygon: Polygon): boolean {
  const n = polygon.length >> 1;
  if (n < 3 || !(polygonArea(polygon) > 0)) return false;
  for (let i = 0; i < n; i += 1) {
    const i2 = i + 1 === n ? 0 : i + 1;
    for (let j = i + 1; j < n; j += 1) {
      const j2 = j + 1 === n ? 0 : j + 1;
      if (j === i2 || j2 === i) continue;
      if (
        segmentsCross(
          polygon[2 * i] as number,
          polygon[2 * i + 1] as number,
          polygon[2 * i2] as number,
          polygon[2 * i2 + 1] as number,
          polygon[2 * j] as number,
          polygon[2 * j + 1] as number,
          polygon[2 * j2] as number,
          polygon[2 * j2 + 1] as number
        )
      )
        return false;
    }
  }
  return true;
}

function orientation(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number
): number {
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
}

/** Proper or touching intersection of two closed segments. */
export function segmentsCross(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number
): boolean {
  const o1 = orientation(ax, ay, bx, by, cx, cy);
  const o2 = orientation(ax, ay, bx, by, dx, dy);
  const o3 = orientation(cx, cy, dx, dy, ax, ay);
  const o4 = orientation(cx, cy, dx, dy, bx, by);
  if (((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0)))
    return true;
  const onSegment = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) =>
    Math.min(px, qx) <= rx &&
    rx <= Math.max(px, qx) &&
    Math.min(py, qy) <= ry &&
    ry <= Math.max(py, qy);
  if (o1 === 0 && onSegment(ax, ay, bx, by, cx, cy)) return true;
  if (o2 === 0 && onSegment(ax, ay, bx, by, dx, dy)) return true;
  if (o3 === 0 && onSegment(cx, cy, dx, dy, ax, ay)) return true;
  if (o4 === 0 && onSegment(cx, cy, dx, dy, bx, by)) return true;
  return false;
}

/** Every vertex of `inner` lies inside `outer` (or on it, within `tolerance`). */
export function polygonInside(inner: Polygon, outer: Polygon, tolerance: number): boolean {
  for (let i = 0; i < inner.length; i += 2) {
    if (!pointInPolygon(outer, inner[i] as number, inner[i + 1] as number, tolerance)) return false;
  }
  return true;
}

/**
 * The pole of inaccessibility (the centre of the largest inscribed circle) and its radius, by Mapbox's
 * polylabel: a quadtree of square cells, best first, to `precision`. Deterministic.
 */
export function poleOfInaccessibility(
  polygon: Polygon,
  precision: number
): { x: number; y: number; radius: number } {
  const [minX, minY, maxX, maxY] = boundingBox(polygon);
  const width = maxX - minX;
  const height = maxY - minY;
  const size = Math.min(width, height);
  const signed = (x: number, y: number) =>
    (pointInPolygon(polygon, x, y) ? 1 : -1) * boundaryDistance(polygon, x, y);
  if (size === 0 || !Number.isFinite(size)) return { x: minX, y: minY, radius: 0 };
  const tol = precision * Math.max(width, height);
  interface Cell {
    x: number;
    y: number;
    h: number;
    d: number;
    max: number;
  }
  const makeCell = (x: number, y: number, h: number): Cell => {
    const d = signed(x, y);
    return { x, y, h, d, max: d + h * Math.SQRT2 };
  };
  const heap: Cell[] = [];
  const push = (cell: Cell) => {
    heap.push(cell);
    let i = heap.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if ((heap[parent] as Cell).max >= cell.max) break;
      heap[i] = heap[parent] as Cell;
      i = parent;
    }
    heap[i] = cell;
  };
  const pop = (): Cell => {
    const top = heap[0] as Cell;
    const last = heap.pop() as Cell;
    if (heap.length > 0) {
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        let mv = last.max;
        if (l < heap.length && (heap[l] as Cell).max > mv) {
          m = l;
          mv = (heap[l] as Cell).max;
        }
        if (r < heap.length && (heap[r] as Cell).max > mv) m = r;
        if (m === i) break;
        heap[i] = heap[m] as Cell;
        i = m;
      }
      heap[i] = last;
    }
    return top;
  };
  const h0 = size / 2;
  for (let x = minX; x < maxX; x += size)
    for (let y = minY; y < maxY; y += size) push(makeCell(x + h0, y + h0, h0));
  const [cx, cy] = polygonCentroid(polygon);
  let best = makeCell(cx, cy, 0);
  const boxCell = makeCell(minX + width / 2, minY + height / 2, 0);
  if (boxCell.d > best.d) best = boxCell;
  let guard = 0;
  while (heap.length > 0 && guard < 100_000) {
    guard += 1;
    const cell = pop();
    if (cell.d > best.d) best = cell;
    if (cell.max - best.d <= tol) continue;
    const h = cell.h / 2;
    push(makeCell(cell.x - h, cell.y - h, h));
    push(makeCell(cell.x + h, cell.y - h, h));
    push(makeCell(cell.x - h, cell.y + h, h));
    push(makeCell(cell.x + h, cell.y + h, h));
  }
  return { x: best.x, y: best.y, radius: Math.max(0, best.d) };
}

/** The equivalent radius √(area / π). */
export function equivalentRadius(polygon: Polygon): number {
  return Math.sqrt(polygonArea(polygon) / Math.PI);
}

/** The affine "polygon map" of §2.2: translate the centroid, scale by √(new area / old area). */
export interface PolygonMap {
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  scale: number;
}

export function polygonMap(from: Polygon, to: Polygon): PolygonMap {
  const [fromX, fromY] = polygonCentroid(from);
  const [toX, toY] = polygonCentroid(to);
  const a = polygonArea(from);
  const scale = a > 0 ? Math.sqrt(polygonArea(to) / a) : 1;
  return { fromX, fromY, toX, toY, scale };
}

export function applyMap(map: PolygonMap, x: number, y: number): [number, number] {
  return [map.toX + map.scale * (x - map.fromX), map.toY + map.scale * (y - map.fromY)];
}

export function polygonsEqual(a: Polygon, b: Polygon): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}
