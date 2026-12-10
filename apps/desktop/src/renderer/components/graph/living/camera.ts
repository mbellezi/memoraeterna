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
 * Keeps the picture still on the page while its frame changes size, in place: the frame's top-left
 * corner and the scale stay, so a point of the target's plane is drawn at the same CSS pixel of the
 * page before and after (a row that comes or goes under the canvas moves no note). The target moves
 * by half the change, and the distance follows the height so the pixels per unit do not change.
 */
export function keepOnResize(
  state: CameraState,
  from: { width: number; height: number },
  to: { width: number; height: number },
  fov: number
): CameraState {
  if (!(from.width > 0 && from.height > 0 && to.width > 0 && to.height > 0)) return state;
  panBy(state, -(to.width - from.width) / 2, -(to.height - from.height) / 2, from.height, fov);
  state.distance *= to.height / from.height;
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

/** Bands of the frame the host keeps for its own controls (CSS px): the picture is fitted inside the rest. */
export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/**
 * The part of a `width` × `height` frame left inside the insets: its size, and its middle's offset
 * from the frame's middle (CSS px, y down). Never smaller than a quarter of the frame on each axis,
 * so an inset larger than the frame cannot turn the fit inside out.
 */
export function insetFrame(
  width: number,
  height: number,
  insets: Insets
): { width: number; height: number; dx: number; dy: number } {
  const left = Math.max(0, insets.left);
  const right = Math.max(0, insets.right);
  const top = Math.max(0, insets.top);
  const bottom = Math.max(0, insets.bottom);
  const innerWidth = Math.max(width * 0.25, width - left - right);
  const innerHeight = Math.max(height * 0.25, height - top - bottom);
  const shrinkX = (width - innerWidth) / Math.max(1e-9, left + right);
  const shrinkY = (height - innerHeight) / Math.max(1e-9, top + bottom);
  return {
    width: innerWidth,
    height: innerHeight,
    dx: ((left - right) / 2) * (left + right > 0 ? shrinkX : 0),
    dy: ((top - bottom) / 2) * (top + bottom > 0 ? shrinkY : 0)
  };
}

/**
 * The plane's view of a box inside the insets of a `width` × `height` frame: the whole box (with
 * the margin) inside the inner frame, its middle on the inner frame's middle.
 */
export function fitFlatInset(
  bounds: Bounds,
  width: number,
  height: number,
  insets: Insets,
  fov: number,
  margin: number = config.camera.fitMargin
): Pick<CameraState, "tx" | "ty" | "tz" | "distance"> {
  const inner = insetFrame(width, height, insets);
  const halfWidth = Math.max((bounds.max[0] - bounds.min[0]) / 2, 1);
  const halfHeight = Math.max((bounds.max[1] - bounds.min[1]) / 2, 1);
  const tan = tanHalf(fov);
  const distance =
    (Math.max(halfHeight / inner.height, halfWidth / inner.width) * margin * height) / tan;
  const ppu = pixelsPerUnit(distance, height, fov);
  return {
    tx: (bounds.min[0] + bounds.max[0]) / 2 - inner.dx / ppu,
    ty: (bounds.min[1] + bounds.max[1]) / 2 + inner.dy / ppu,
    tz: 0,
    distance
  };
}

/**
 * The view of a ball inside the insets, from the camera's angles: the ball (with the margin) inside
 * the inner frame's narrower side, its centre on the inner frame's middle.
 */
export function fitSphereInset(
  centre: Readonly<Vec3>,
  radius: number,
  angles: Pick<CameraState, "azimuth" | "polar">,
  width: number,
  height: number,
  insets: Insets,
  fov: number,
  margin: number
): CameraState {
  const inner = insetFrame(width, height, insets);
  const tan = tanHalf(fov);
  const vertical = Math.atan((tan * inner.height) / height);
  const horizontal = Math.atan((tan * inner.width) / height);
  const distance = (Math.max(radius, 1) / Math.sin(Math.min(vertical, horizontal))) * margin;
  const state: CameraState = {
    tx: centre[0],
    ty: centre[1],
    tz: centre[2],
    distance,
    azimuth: angles.azimuth,
    polar: angles.polar
  };
  const { right, up } = cameraBasis(state);
  const units = 1 / pixelsPerUnit(distance, height, fov);
  for (let k = 0; k < 3; k += 1) {
    const key = (["tx", "ty", "tz"] as const)[k]!;
    state[key] += (-right[k]! * inner.dx + up[k]! * inner.dy) * units;
  }
  return state;
}

/** The value below which `share` of `values` lie (sorts `values` in place). */
export function quantile(values: Float64Array, share: number): number {
  if (values.length === 0) return 0;
  values.sort();
  const at = clamp(share, 0, 1) * (values.length - 1);
  const low = Math.floor(at);
  const high = Math.min(values.length - 1, low + 1);
  return values[low]! + (values[high]! - values[low]!) * (at - low);
}

/**
 * The view of a ball of points from the camera's angles, as the eye sees it: the points' distance
 * from the view's axis through `centre`, each enlarged by its perspective (a near point looks
 * farther out), the `share` quantile of that radius filling `fill` of the free area's narrower side
 * (the frame less the insets), its middle on the free area's middle. A few points beyond the
 * quantile may reach into the margin.
 */
export function fitBallInset(
  positions: ArrayLike<number>,
  indices: ArrayLike<number>,
  centre: Readonly<Vec3>,
  angles: Pick<CameraState, "azimuth" | "polar">,
  width: number,
  height: number,
  insets: Insets,
  fov: number,
  fill: number,
  share: number,
  /**
   * Points standing round the ball (the notes without a place): taken into the frame (at `edge`
   * of the narrower side) as long as that moves the camera back by `outerShrink` at most.
   */
  outer: ArrayLike<number> = [],
  edge = 0.96,
  outerShrink = 1.05
): CameraState {
  const inner = insetFrame(width, height, insets);
  const tan = tanHalf(fov);
  const state: CameraState = {
    tx: centre[0],
    ty: centre[1],
    tz: centre[2],
    distance: 1,
    azimuth: angles.azimuth,
    polar: angles.polar
  };
  const { right, up, forward } = cameraBasis(state);
  const count = indices.length;
  const across = new Float64Array(count);
  const toward = new Float64Array(count);
  for (let k = 0; k < count; k += 1) {
    const i = indices[k]! * 3;
    const dx = positions[i]! - centre[0];
    const dy = positions[i + 1]! - centre[1];
    const dz = positions[i + 2]! - centre[2];
    const u = dx * right[0] + dy * right[1] + dz * right[2];
    const v = dx * up[0] + dy * up[1] + dz * up[2];
    across[k] = Math.hypot(u, v);
    toward[k] = -(dx * forward[0] + dy * forward[1] + dz * forward[2]);
  }
  const narrow = Math.max(1, Math.min(inner.width, inner.height));
  const distanceFor = (radius: number) =>
    (Math.max(radius, 1e-6) * height) / (tan * clamp(fill, 0.05, 1) * narrow);
  let distance = distanceFor(quantile(Float64Array.from(across), share));
  const seen = new Float64Array(count);
  for (let pass = 0; pass < 3; pass += 1) {
    for (let k = 0; k < count; k += 1)
      seen[k] = (across[k]! * distance) / Math.max(distance - toward[k]!, distance * 0.2);
    distance = distanceFor(quantile(seen, share));
  }
  let farthest = 0;
  for (let k = 0; k < outer.length; k += 1) {
    const i = outer[k]! * 3;
    const dx = positions[i]! - centre[0];
    const dy = positions[i + 1]! - centre[1];
    const dz = positions[i + 2]! - centre[2];
    const u = dx * right[0] + dy * right[1] + dz * right[2];
    const v = dx * up[0] + dy * up[1] + dz * up[2];
    const w = -(dx * forward[0] + dy * forward[1] + dz * forward[2]);
    farthest = Math.max(
      farthest,
      (Math.hypot(u, v) * distance) / Math.max(distance - w, distance * 0.2)
    );
  }
  if (farthest > 0) {
    const room = (farthest * height) / (tan * clamp(edge, 0.05, 1) * narrow);
    distance = Math.min(Math.max(distance, room), distance * outerShrink);
  }
  state.distance = distance;
  const units = 1 / pixelsPerUnit(distance, height, fov);
  for (let k = 0; k < 3; k += 1) {
    const key = (["tx", "ty", "tz"] as const)[k]!;
    state[key] += (-right[k]! * inner.dx + up[k]! * inner.dy) * units;
  }
  return state;
}

/**
 * A set of points framed from the camera's angles (a chosen note and its first ring, a
 * spotlight, a ramo): the box of their positions as the eye sees them (perspective included) fills
 * `fill` of the free area on its limiting side, its middle on the free area's middle.
 */
export function fitSetInset(
  positions: ArrayLike<number>,
  indices: ArrayLike<number>,
  angles: Pick<CameraState, "azimuth" | "polar">,
  width: number,
  height: number,
  insets: Insets,
  fov: number,
  fill: number,
  /** Room kept round each point, in layout units (its name, its territory). */
  pad = 0
): CameraState {
  const inner = insetFrame(width, height, insets);
  const tan = tanHalf(fov);
  const count = indices.length;
  const centre: Vec3 = [0, 0, 0];
  for (let k = 0; k < count; k += 1)
    for (let c = 0; c < 3; c += 1)
      centre[c]! += positions[indices[k]! * 3 + c]! / Math.max(1, count);
  const state: CameraState = {
    tx: centre[0],
    ty: centre[1],
    tz: centre[2],
    distance: 1,
    azimuth: angles.azimuth,
    polar: angles.polar
  };
  const { right, up, forward } = cameraBasis(state);
  const u = new Float64Array(count);
  const v = new Float64Array(count);
  const w = new Float64Array(count);
  for (let k = 0; k < count; k += 1) {
    const i = indices[k]! * 3;
    const dx = positions[i]! - centre[0];
    const dy = positions[i + 1]! - centre[1];
    const dz = positions[i + 2]! - centre[2];
    u[k] = dx * right[0] + dy * right[1] + dz * right[2];
    v[k] = dx * up[0] + dy * up[1] + dz * up[2];
    w[k] = -(dx * forward[0] + dy * forward[1] + dz * forward[2]);
  }
  const share = clamp(fill, 0.05, 1);
  let distance = 0;
  let middle = [0, 0];
  const solve = (scale: (k: number) => number) => {
    let x0 = Infinity;
    let x1 = -Infinity;
    let y0 = Infinity;
    let y1 = -Infinity;
    for (let k = 0; k < count; k += 1) {
      const f = scale(k);
      x0 = Math.min(x0, u[k]! * f - pad);
      x1 = Math.max(x1, u[k]! * f + pad);
      y0 = Math.min(y0, v[k]! * f - pad);
      y1 = Math.max(y1, v[k]! * f + pad);
    }
    const halfWidth = Math.max((x1 - x0) / 2, 1e-6);
    const halfHeight = Math.max((y1 - y0) / 2, 1e-6);
    distance =
      (Math.max(halfWidth / inner.width, halfHeight / inner.height) * height) / (tan * share);
    middle = [(x0 + x1) / 2, (y0 + y1) / 2];
  };
  solve(() => 1);
  for (let pass = 0; pass < 3 && w.some((value) => value !== 0); pass += 1) {
    const at = distance;
    solve((k) => at / Math.max(at - w[k]!, at * 0.2));
  }
  state.distance = distance;
  const units = 1 / pixelsPerUnit(distance, height, fov);
  for (let k = 0; k < 3; k += 1) {
    const key = (["tx", "ty", "tz"] as const)[k]!;
    state[key] += right[k]! * middle[0]! + up[k]! * middle[1]!;
    state[key] += (-right[k]! * inner.dx + up[k]! * inner.dy) * units;
  }
  return state;
}

/**
 * The globe's view of a part of the ball (a ramo in focus) from outside: the eye on the ray from the
 * ball's centre through the part's middle, so the part lies on the ball's near side, far enough to
 * frame it (`distance`) and never inside the ball (at least `clearance` ball radii beyond its
 * surface). A part at the ball's very middle keeps the current angles.
 */
export function viewFromOutside(
  ball: { centre: Readonly<Vec3>; radius: number },
  part: { centre: Readonly<Vec3>; radius: number },
  distance: number,
  current: Pick<CameraState, "azimuth" | "polar">,
  clearance = 0.35
): CameraState {
  const dx = part.centre[0] - ball.centre[0];
  const dy = part.centre[1] - ball.centre[1];
  const dz = part.centre[2] - ball.centre[2];
  const away = Math.hypot(dx, dy, dz);
  let { azimuth, polar } = current;
  if (away > ball.radius * 0.05) {
    const { polarMargin } = config.camera;
    polar = clamp(Math.acos(clamp(dy / away, -1, 1)), polarMargin, Math.PI - polarMargin);
    azimuth = Math.atan2(dx, dz);
  }
  const state: CameraState = {
    tx: part.centre[0],
    ty: part.centre[1],
    tz: part.centre[2],
    distance,
    azimuth,
    polar
  };
  // The eye's distance from the ball's centre must reach past its surface.
  const eye = cameraPosition(state);
  const out = Math.hypot(eye[0] - ball.centre[0], eye[1] - ball.centre[1], eye[2] - ball.centre[2]);
  const wanted = ball.radius * (1 + clearance);
  if (out < wanted) {
    // Solve |p + t·v| = wanted along the view offset v (unit) from the part's middle p (about the ball).
    const view = viewOffset(state);
    const b = dx * view[0] + dy * view[1] + dz * view[2];
    const c = away * away - wanted * wanted;
    state.distance = -b + Math.sqrt(Math.max(0, b * b - c));
  }
  return state;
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
