import { clamp } from "./lod";
import { livingSceneConfig as config } from "./scene-config";

/**
 * The living graph's one perspective camera, as numbers: a target, a distance and two angles. The
 * plane is this camera looking straight down the z axis at z = 0 (polar π/2, azimuth 0: no parallax,
 * since every note lies on the plane); the globe is the same camera free to orbit. So flat ↔ globe
 * is one eased change of these numbers, never a second camera. Pure: the scene copies the result
 * onto three's camera.
 */
export interface CameraState {
  tx: number;
  ty: number;
  tz: number;
  distance: number;
  /** Around the world's y axis. */
  azimuth: number;
  /** From the +y pole: π/2 is level. */
  polar: number;
}

export type Vec3 = [number, number, number];

export const flatPolar = Math.PI / 2;

export function copyCamera(from: CameraState, to: CameraState = { ...from }): CameraState {
  to.tx = from.tx;
  to.ty = from.ty;
  to.tz = from.tz;
  to.distance = from.distance;
  to.azimuth = from.azimuth;
  to.polar = from.polar;
  return to;
}

/** The unit vector from the target to the camera. */
export function viewOffset(state: CameraState, out: Vec3 = [0, 0, 0]): Vec3 {
  const s = Math.sin(state.polar);
  out[0] = s * Math.sin(state.azimuth);
  out[1] = Math.cos(state.polar);
  out[2] = s * Math.cos(state.azimuth);
  return out;
}

export function cameraPosition(state: CameraState, out: Vec3 = [0, 0, 0]): Vec3 {
  viewOffset(state, out);
  out[0] = state.tx + out[0] * state.distance;
  out[1] = state.ty + out[1] * state.distance;
  out[2] = state.tz + out[2] * state.distance;
  return out;
}

/** The screen's right and up directions in the world (the camera never rolls: up stays toward +y). */
export function cameraBasis(state: CameraState): { right: Vec3; up: Vec3; forward: Vec3 } {
  const back = viewOffset(state);
  const forward: Vec3 = [-back[0], -back[1], -back[2]];
  // right = forward × worldUp, normalised; worldUp = (0, 1, 0).
  let right: Vec3 = [-forward[2], 0, forward[0]];
  const length = Math.hypot(right[0], right[2]);
  right = length > 1e-9 ? [right[0] / length, 0, right[2] / length] : [1, 0, 0];
  const up: Vec3 = [
    right[1] * forward[2] - right[2] * forward[1],
    right[2] * forward[0] - right[0] * forward[2],
    right[0] * forward[1] - right[1] * forward[0]
  ];
  return { right, up, forward };
}

const tanHalf = (fov: number) => Math.tan((fov * Math.PI) / 360);

/** CSS pixels one layout unit covers at the target's depth. */
export function pixelsPerUnit(distance: number, viewportHeight: number, fov: number): number {
  return viewportHeight / (2 * Math.max(distance, 1e-6) * tanHalf(fov));
}

/** The distance at which one layout unit covers `pixels` CSS pixels. */
export function distanceForPixels(pixels: number, viewportHeight: number, fov: number): number {
  return viewportHeight / (2 * Math.max(pixels, 1e-9) * tanHalf(fov));
}

/**
 * The point under a pointer on the plane through the target that faces the camera (`ndc` in
 * -1..1, y up). Zooming about it keeps it under the pointer.
 */
export function pointOnTargetPlane(
  state: CameraState,
  ndcX: number,
  ndcY: number,
  aspect: number,
  fov: number
): Vec3 {
  const { right, up } = cameraBasis(state);
  const h = tanHalf(fov) * state.distance;
  const x = ndcX * h * aspect;
  const y = ndcY * h;
  return [
    state.tx + right[0] * x + up[0] * y,
    state.ty + right[1] * x + up[1] * y,
    state.tz + right[2] * x + up[2] * y
  ];
}

/** Scales the distance by `factor` about `about` (a point on the target plane), in place. */
export function zoomAbout(state: CameraState, factor: number, about: Vec3): CameraState {
  state.tx = about[0] + (state.tx - about[0]) * factor;
  state.ty = about[1] + (state.ty - about[1]) * factor;
  state.tz = about[2] + (state.tz - about[2]) * factor;
  state.distance *= factor;
  return state;
}

/** Moves the target so the picture follows a pointer moved by (dx, dy) CSS px, in place. */
export function panBy(
  state: CameraState,
  dx: number,
  dy: number,
  viewportHeight: number,
  fov: number
): CameraState {
  const { right, up } = cameraBasis(state);
  const units = 1 / pixelsPerUnit(state.distance, viewportHeight, fov);
  for (let k = 0; k < 3; k += 1) {
    const key = (["tx", "ty", "tz"] as const)[k]!;
    state[key] += (-right[k]! * dx + up[k]! * dy) * units;
  }
  return state;
}

/**
 * Turns the camera rig (eye and target together) rigidly about `pivot`, in place: `azimuth` radians
 * about the world's vertical axis through the pivot, then `polar` radians about the camera's right
 * axis through it (the polar angle clamped short of the poles, no roll). With the pivot on the
 * target this is the ordinary orbit; with the pivot elsewhere (the ball's centre while the target
 * was left off it by a zoom or a pan) the scene still turns in place about the pivot and nothing
 * swings across the frame. Without a pivot it turns about the target.
 */
export function orbitAbout(
  state: CameraState,
  azimuth: number,
  polar: number,
  pivot?: Readonly<Vec3>
): CameraState {
  const { polarMargin } = config.camera;
  const px = pivot ? pivot[0] : state.tx;
  const py = pivot ? pivot[1] : state.ty;
  const pz = pivot ? pivot[2] : state.tz;
  // About the vertical: the target's offset from the pivot turns with the view direction.
  let ox = state.tx - px;
  let oy = state.ty - py;
  let oz = state.tz - pz;
  if (azimuth !== 0) {
    const c = Math.cos(azimuth);
    const s = Math.sin(azimuth);
    [ox, oz] = [ox * c + oz * s, -ox * s + oz * c];
    state.azimuth += azimuth;
  }
  // About the right axis (cos A, 0, −sin A): a turn of +φ raises the polar angle by φ (Rodrigues).
  const nextPolar = clamp(state.polar + polar, polarMargin, Math.PI - polarMargin);
  const turn = nextPolar - state.polar;
  if (turn !== 0) {
    const kx = Math.cos(state.azimuth);
    const kz = -Math.sin(state.azimuth);
    const c = Math.cos(turn);
    const s = Math.sin(turn);
    const dot = kx * ox + kz * oz;
    // v' = v cos φ + (k × v) sin φ + k (k · v)(1 − cos φ), k = (kx, 0, kz).
    const cx = -kz * oy;
    const cy = kz * ox - kx * oz;
    const cz = kx * oy;
    [ox, oy, oz] = [
      ox * c + cx * s + kx * dot * (1 - c),
      oy * c + cy * s,
      oz * c + cz * s + kz * dot * (1 - c)
    ];
    state.polar = nextPolar;
  }
  state.tx = px + ox;
  state.ty = py + oy;
  state.tz = pz + oz;
  return state;
}

/** Turns the orbit by a pointer move, in place, rigidly about `pivot` (the target when absent). */
export function orbitBy(
  state: CameraState,
  dx: number,
  dy: number,
  pivot?: Readonly<Vec3>
): CameraState {
  const { orbitSpeed } = config.camera;
  return orbitAbout(state, -dx * orbitSpeed, -dy * orbitSpeed, pivot);
}

/**
 * The box of the picture's body: on each axis (x, y) the range holding the middle `share` of the
 * points (a 256-bin histogram per axis), widened on each side by `reach` of its width but never
 * past the farthest point. A whole group at the edge stays inside; a few stragglers thrown far
 * out are cut by the fit, so the body fills the frame. z is 0 (the plane).
 */
export function robustBounds(
  positions: ArrayLike<number>,
  indices: ArrayLike<number>,
  share: number,
  reach: number,
  scratch: Uint32Array = new Uint32Array(256),
  axes: 2 | 3 = 2
): Bounds | null {
  const count = indices.length;
  if (count === 0) return null;
  const min: Vec3 = [0, 0, 0];
  const max: Vec3 = [0, 0, 0];
  const cut = ((1 - clamp(share, 0, 1)) / 2) * count;
  for (let axis = 0; axis < axes; axis += 1) {
    let low = Infinity;
    let high = -Infinity;
    for (let k = 0; k < count; k += 1) {
      const value = positions[indices[k]! * 3 + axis]!;
      if (value < low) low = value;
      if (value > high) high = value;
    }
    if (!Number.isFinite(low)) return null;
    const span = high - low;
    if (span <= 0) {
      min[axis] = low;
      max[axis] = high;
      continue;
    }
    const bins = scratch.length;
    scratch.fill(0);
    for (let k = 0; k < count; k += 1) {
      const value = positions[indices[k]! * 3 + axis]!;
      scratch[Math.min(bins - 1, Math.floor(((value - low) / span) * bins))]! += 1;
    }
    const at = (wanted: number) => {
      let seen = 0;
      for (let b = 0; b < bins; b += 1) {
        const before = seen;
        seen += scratch[b]!;
        if (seen >= wanted && scratch[b]! > 0)
          return low + ((b + (wanted - before) / scratch[b]!) / bins) * span;
      }
      return high;
    };
    const inner0 = cut <= 0 ? low : at(cut);
    const inner1 = cut <= 0 ? high : at(count - cut);
    const widen = (inner1 - inner0) * reach;
    min[axis] = Math.max(low, inner0 - widen);
    max[axis] = Math.min(high, inner1 + widen);
  }
  return { min, max };
}

/**
 * The ball of a picture as the eye reads it, robust to stragglers: the centroid of the points and
 * the distance from it within which `share` of them lie (a 128-bin histogram, no sort, no
 * allocation when `scratch` is given). A few notes thrown far out neither move it nor swell it.
 */
export function robustSphere(
  positions: ArrayLike<number>,
  indices: ArrayLike<number>,
  share: number,
  scratch: Uint32Array = new Uint32Array(128)
): { centre: Vec3; radius: number } {
  const count = indices.length;
  if (count === 0) return { centre: [0, 0, 0], radius: 0 };
  // The centroid, then the radius holding `share` of the notes; once more about the centroid of
  // those inside it, so stragglers far to one side do not pull the middle toward them.
  let centre = centroidWithin(positions, indices, null, Infinity);
  let radius = shareRadius(positions, indices, centre, share, scratch);
  centre = centroidWithin(positions, indices, centre, radius);
  radius = shareRadius(positions, indices, centre, share, scratch);
  return { centre, radius };
}

/**
 * The ball that hugs the picture's body: centred on the middle of its robust box (the middle `share`
 * of the points on each axis), so a lopsided layout is not framed about its centroid, and as large
 * as holds `share` of the points about that centre.
 */
export function bodySphere(
  positions: ArrayLike<number>,
  indices: ArrayLike<number>,
  share: number,
  scratch: Uint32Array = new Uint32Array(256)
): { centre: Vec3; radius: number } {
  const bounds = robustBounds(positions, indices, share, 0, scratch, 3);
  if (!bounds) return { centre: [0, 0, 0], radius: 0 };
  const centre: Vec3 = [
    (bounds.min[0] + bounds.max[0]) / 2,
    (bounds.min[1] + bounds.max[1]) / 2,
    (bounds.min[2] + bounds.max[2]) / 2
  ];
  return { centre, radius: shareRadius(positions, indices, centre, share, scratch) };
}

function centroidWithin(
  positions: ArrayLike<number>,
  indices: ArrayLike<number>,
  about: Vec3 | null,
  reach: number
): Vec3 {
  let sx = 0;
  let sy = 0;
  let sz = 0;
  let taken = 0;
  for (let k = 0; k < indices.length; k += 1) {
    const i = indices[k]! * 3;
    const x = positions[i]!;
    const y = positions[i + 1]!;
    const z = positions[i + 2]!;
    if (about && Math.hypot(x - about[0], y - about[1], z - about[2]) > reach) continue;
    sx += x;
    sy += y;
    sz += z;
    taken += 1;
  }
  if (taken === 0) return about ?? [0, 0, 0];
  return [sx / taken, sy / taken, sz / taken];
}

function shareRadius(
  positions: ArrayLike<number>,
  indices: ArrayLike<number>,
  centre: Vec3,
  share: number,
  scratch: Uint32Array
): number {
  const count = indices.length;
  const distance = (k: number) => {
    const i = indices[k]! * 3;
    return Math.hypot(
      positions[i]! - centre[0],
      positions[i + 1]! - centre[1],
      positions[i + 2]! - centre[2]
    );
  };
  let far = 0;
  for (let k = 0; k < count; k += 1) far = Math.max(far, distance(k));
  if (far <= 0) return 0;
  const bins = scratch.length;
  scratch.fill(0);
  for (let k = 0; k < count; k += 1)
    scratch[Math.min(bins - 1, Math.floor((distance(k) / far) * bins))]! += 1;
  const wanted = Math.ceil(clamp(share, 0, 1) * count);
  let seen = 0;
  for (let b = 0; b < bins; b += 1) {
    const before = seen;
    seen += scratch[b]!;
    // Within the bin, linearly by how many of its points are needed.
    if (seen >= wanted && scratch[b]! > 0)
      return ((b + (wanted - before) / scratch[b]!) / bins) * far;
  }
  return far;
}

export interface Bounds {
  min: Vec3;
  max: Vec3;
}

/** The plane's view of a box: centred, the whole box inside the frame with the margin. */
export function fitFlat(
  bounds: Bounds,
  aspect: number,
  fov: number,
  margin: number = config.camera.fitMargin
): Pick<CameraState, "tx" | "ty" | "tz" | "distance"> {
  const halfWidth = Math.max((bounds.max[0] - bounds.min[0]) / 2, 1);
  const halfHeight = Math.max((bounds.max[1] - bounds.min[1]) / 2, 1);
  const half = Math.max(halfHeight, halfWidth / Math.max(aspect, 1e-6)) * margin;
  return {
    tx: (bounds.min[0] + bounds.max[0]) / 2,
    ty: (bounds.min[1] + bounds.max[1]) / 2,
    tz: 0,
    distance: half / tanHalf(fov)
  };
}

/** The distance from which a sphere fits the frame (its narrower side) with the margin. */
export function sphereDistance(
  radius: number,
  aspect: number,
  fov: number,
  margin: number
): number {
  const vertical = (fov * Math.PI) / 180;
  const horizontal = 2 * Math.atan(tanHalf(fov) * aspect);
  const narrow = Math.min(vertical, horizontal);
  return (Math.max(radius, 1) / Math.sin(narrow / 2)) * margin;
}

/** The centre and radius of a set of points (the centre of their box; every point inside). */
/** The sphere about one point that holds the others: a pivot on a note with its neighbours around. */
export function sphereAbout(
  positions: ArrayLike<number>,
  centreIndex: number,
  indices: ArrayLike<number>
): { centre: Vec3; radius: number } {
  const c = centreIndex * 3;
  const centre: Vec3 = [positions[c]!, positions[c + 1]!, positions[c + 2]!];
  let radius = 0;
  for (let k = 0; k < indices.length; k += 1) {
    const i = indices[k]! * 3;
    radius = Math.max(
      radius,
      Math.hypot(
        positions[i]! - centre[0],
        positions[i + 1]! - centre[1],
        positions[i + 2]! - centre[2]
      )
    );
  }
  return { centre, radius };
}

export function boundingSphere(
  positions: ArrayLike<number>,
  indices: ArrayLike<number>
): { centre: Vec3; radius: number } {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let k = 0; k < indices.length; k += 1) {
    const i = indices[k]! * 3;
    for (let c = 0; c < 3; c += 1) {
      const value = positions[i + c]!;
      if (value < min[c]!) min[c] = value;
      if (value > max[c]!) max[c] = value;
    }
  }
  if (!Number.isFinite(min[0])) return { centre: [0, 0, 0], radius: 0 };
  const centre: Vec3 = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
  let radius = 0;
  for (let k = 0; k < indices.length; k += 1) {
    const i = indices[k]! * 3;
    radius = Math.max(
      radius,
      Math.hypot(
        positions[i]! - centre[0],
        positions[i + 1]! - centre[1],
        positions[i + 2]! - centre[2]
      )
    );
  }
  return { centre, radius };
}

export function easeInOut(t: number): number {
  const x = clamp(t, 0, 1);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

/** The shortest turn from `from` to `to`, in radians. */
export function shortestTurn(from: number, to: number): number {
  const turn = (to - from) % (2 * Math.PI);
  return turn > Math.PI ? turn - 2 * Math.PI : turn < -Math.PI ? turn + 2 * Math.PI : turn;
}

/** The camera between two states: the target straight, the distance by ratio, the turn the short way. */
export function interpolateCamera(
  from: CameraState,
  to: CameraState,
  t: number,
  out: CameraState
): CameraState {
  out.tx = from.tx + (to.tx - from.tx) * t;
  out.ty = from.ty + (to.ty - from.ty) * t;
  out.tz = from.tz + (to.tz - from.tz) * t;
  out.distance = from.distance * Math.pow(to.distance / from.distance, t);
  out.azimuth = from.azimuth + shortestTurn(from.azimuth, to.azimuth) * t;
  out.polar = from.polar + (to.polar - from.polar) * t;
  return out;
}

/**
 * A move of the camera that plays over time: eased, cancelled by any input. A duration of 0 (less
 * motion) lands at once.
 */
export class CameraTween {
  private from: CameraState;
  private started = 0;
  constructor(
    from: CameraState,
    readonly to: CameraState,
    private readonly duration: number,
    now: number
  ) {
    this.from = copyCamera(from);
    this.started = now;
  }
  /** Writes the camera at `now` into `out`; true once it has arrived. */
  step(now: number, out: CameraState): boolean {
    const t = this.duration <= 0 ? 1 : (now - this.started) / this.duration;
    interpolateCamera(this.from, this.to, easeInOut(t), out);
    return t >= 1;
  }
}
