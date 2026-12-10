import { describe, expect, it } from "vitest";

import { neighboursByDistance, pickNote, throwVelocity, type ScreenMarks } from "./picking";

function marks(
  list: { x: number; y: number; depth?: number; r?: number; live?: boolean }[]
): ScreenMarks {
  return {
    x: Float32Array.from(list.map((m) => m.x)),
    y: Float32Array.from(list.map((m) => m.y)),
    depth: Float32Array.from(list.map((m) => m.depth ?? 100)),
    radius: Float32Array.from(list.map((m) => m.r ?? 4)),
    live: Uint8Array.from(list.map((m) => (m.live === false ? 0 : 1)))
  };
}

describe("picking a note on the screen", () => {
  it("returns the nearest dot within its radius and the reach, or nothing", () => {
    const screen = marks([
      { x: 100, y: 100 },
      { x: 130, y: 100 }
    ]);
    expect(pickNote(screen, 2, 101, 100, 6)).toBe(0);
    expect(pickNote(screen, 2, 124, 100, 6)).toBe(1);
    expect(pickNote(screen, 2, 108, 100, 6)).toBe(0);
    expect(pickNote(screen, 2, 115, 140, 6)).toBeNull();
  });

  it("prefers the dot nearer the camera when two are under the pointer", () => {
    const screen = marks([
      { x: 100, y: 100, depth: 300, r: 8 },
      { x: 103, y: 100, depth: 120, r: 6 }
    ]);
    expect(pickNote(screen, 2, 101, 100, 6)).toBe(1);
  });

  it("skips a note that cannot be pointed at", () => {
    const screen = marks([
      { x: 100, y: 100, live: false },
      { x: 140, y: 100 }
    ]);
    expect(pickNote(screen, 2, 100, 100, 6)).toBeNull();
  });

  it("orders neighbours nearest first, each once", () => {
    const screen = marks([
      { x: 0, y: 0 },
      { x: 50, y: 0 },
      { x: 10, y: 0 },
      { x: 0, y: 30 }
    ]);
    expect(neighboursByDistance(screen, 0, [1, 2, 3, 2])).toEqual([2, 3, 1]);
  });
});

describe("the throw a released note takes from the hand", () => {
  const settings = { samples: 3, window: 40, stale: 40, stillSpeed: 0.3, maxGlidePx: 48 };
  /** A drag along x at `speed` px per ms (1 world unit = 2 px), its last sample at t = 1000. */
  const drag = (speeds: number[]) => {
    const samples = [{ t: 1000 - speeds.length * 16, x: 0, y: 0, z: 0, sx: 0, sy: 0 }];
    for (const speed of speeds) {
      const before = samples[samples.length - 1]!;
      const sx = before.sx + speed * 16;
      samples.push({ t: before.t + 16, x: sx / 2, y: 0, z: 0, sx, sy: 0 });
    }
    return samples;
  };
  const glide = (v: { x: number }) => v.x * 2 * 2;

  it("is zero when the hand stopped before letting go, or was slow at the end", () => {
    const fast = drag([2, 2, 2, 2]);
    expect(throwVelocity(fast, 1000 + 41, settings, 16, 2, 2)).toEqual({ x: 0, y: 0, z: 0 });
    // A quick drag that slowed to a crawl over its last samples: a drop, not a throw.
    const slowed = drag([3, 3, 3, 3, 0.1, 0.1, 0.1]);
    expect(throwVelocity(slowed, 1005, settings, 16, 2, 2)).toEqual({ x: 0, y: 0, z: 0 });
  });

  it("reads only the end of the drag, and carries a flick at most the cap on screen", () => {
    // Slow, then a real flick at the end: the end's speed counts.
    const flick = throwVelocity(drag([0.2, 0.2, 0.2, 1, 1, 1]), 1004, settings, 16, 2, 2);
    expect(flick.x).toBeCloseTo((1 * 16) / 2, 5);
    expect(glide(flick)).toBeLessThanOrEqual(settings.maxGlidePx + 1e-9);
    const hurled = throwVelocity(drag([20, 20, 20]), 1004, settings, 16, 2, 2);
    expect(glide(hurled)).toBeCloseTo(settings.maxGlidePx, 6);
    expect(hurled.y).toBe(0);
  });
});
