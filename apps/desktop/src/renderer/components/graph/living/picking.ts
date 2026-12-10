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
