/**
 * Which note is under the pointer, read on the screen where the dots are drawn (a CPU search over
 * the projected positions the scene keeps each frame; no GPU read-back). In the globe two dots can
 * overlap: the one nearer the camera wins, as it is the one drawn on top.
 */
export interface ScreenMarks {
  /** CSS pixels inside the canvas. */
  x: Float32Array;
  y: Float32Array;
  /** Distance along the view; smaller is nearer. */
  depth: Float32Array;
  /** The dot's radius on screen. */
  radius: Float32Array;
  /** 1 for a note that can be pointed at (drawn, in front of the camera, not receded to nothing). */
  live: Uint8Array;
}

export function pickNote(
  marks: ScreenMarks,
  count: number,
  px: number,
  py: number,
  reach: number
): number | null {
  let under = -1;
  let underDepth = Infinity;
  let near = -1;
  let nearGap = Infinity;
  let nearDepth = Infinity;
  for (let i = 0; i < count; i += 1) {
    if (!marks.live[i]) continue;
    const dx = marks.x[i]! - px;
    const dy = marks.y[i]! - py;
    const r = marks.radius[i]!;
    const limit = r + reach;
    // Most notes are rejected here, before the square root.
    if (dx > limit || dx < -limit || dy > limit || dy < -limit) continue;
    const gap = Math.hypot(dx, dy) - r;
    if (gap > reach) continue;
    const depth = marks.depth[i]!;
    if (gap <= 0) {
      if (depth < underDepth) {
        under = i;
        underDepth = depth;
      }
    } else if (gap < nearGap || (gap === nearGap && depth < nearDepth)) {
      near = i;
      nearGap = gap;
      nearDepth = depth;
    }
  }
  if (under >= 0) return under;
  return near >= 0 ? near : null;
}

/** The neighbours of a note in the order the keyboard walks them: nearest on screen first. */
export function neighboursByDistance(
  marks: Pick<ScreenMarks, "x" | "y">,
  node: number,
  neighbours: ArrayLike<number>
): number[] {
  const x = marks.x[node]!;
  const y = marks.y[node]!;
  const unique = Array.from(new Set(Array.from(neighbours)));
  const distance = (i: number) => Math.hypot(marks.x[i]! - x, marks.y[i]! - y);
  return unique.sort((a, b) => distance(a) - distance(b) || a - b);
}

/** A pointer sample of a drag: its time (ms), its place in the world and on the screen (CSS px). */
export interface DragSample {
  t: number;
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
}

export interface ThrowSettings {
  /** The throw is read over the last this-many samples… */
  samples: number;
  /** …no older than this many ms before the last one. */
  window: number;
  /** A release this many ms after the last move is a drop: the hand had stopped. */
  stale: number;
  /** Slower than this at the end (px per ms on screen) is a drop, never a throw. */
  stillSpeed: number;
  /** A throw carries the note at most this far beyond the pointer (screen px). */
  maxGlidePx: number;
}

/**
 * The velocity a released note takes from the hand (world units per tick): the pointer's speed at
 * the very end of the drag only (its last few samples), zero when the hand had stopped or was
 * slow (a drop lands exactly under the pointer), and never more than carries it `maxGlidePx` on
 * the screen over the physics' `glideTicks`.
 */
export function throwVelocity(
  samples: readonly DragSample[],
  now: number,
  settings: ThrowSettings,
  /** The physics' tick (ms) and the ticks of velocity a landing travels beyond the pointer. */
  tickMs: number,
  glideTicks: number,
  /** Screen px per world unit at the note's depth. */
  pixelsPerUnit: number
): { x: number; y: number; z: number } {
  const none = { x: 0, y: 0, z: 0 };
  const last = samples[samples.length - 1];
  if (!last || now - last.t > settings.stale) return none;
  let first = last;
  for (let k = samples.length - 2; k >= Math.max(0, samples.length - settings.samples); k -= 1) {
    const sample = samples[k]!;
    if (last.t - sample.t > settings.window) break;
    first = sample;
  }
  const span = last.t - first.t;
  if (span <= 0) return none;
  if (Math.hypot(last.sx - first.sx, last.sy - first.sy) / span < settings.stillSpeed) return none;
  const perTick = tickMs / span;
  const velocity = {
    x: (last.x - first.x) * perTick,
    y: (last.y - first.y) * perTick,
    z: (last.z - first.z) * perTick
  };
  const glidePx = Math.hypot(velocity.x, velocity.y, velocity.z) * glideTicks * pixelsPerUnit;
  if (glidePx > settings.maxGlidePx) {
    const k = settings.maxGlidePx / glidePx;
    velocity.x *= k;
    velocity.y *= k;
    velocity.z *= k;
  }
  return velocity;
}
