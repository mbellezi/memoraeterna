import { describe, expect, it } from "vitest";

import { neighboursByDistance, pickNote, type ScreenMarks } from "./picking";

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
