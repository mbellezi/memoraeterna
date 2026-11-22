import { describe, expect, it } from "vitest";

import type { RamoLayout } from "./ramo-layout";
import { ramoBandStrip, ramoFadeShort } from "./ramo-layout";
import { rowBottom, snapToRows } from "./ramo-snap";

const rows = [8, 36, 64, 112, 140, 180, 220, 260].map((y, index, all) => ({
  y,
  h: (all[index + 1] ?? y + 24) - y - 8,
  lines: [],
  phrase: null
}));
// A topic's name that wraps in its narrow column: three lines under a row whose own box is one line.
rows.push({
  y: 150,
  h: 20,
  lines: [
    { top: 150, lh: 19.5 },
    { top: 169.5, lh: 19.5 },
    { top: 189, lh: 19.5 }
  ] as never[],
  phrase: null
});
const layout = { rows, height: 300 } as unknown as Pick<RamoLayout, "rows" | "height">;
const cover = ramoBandStrip + ramoFadeShort;

describe("snapToRows (FULLW I1)", () => {
  it("never exceeds the room, and no row is cut by the cover under the last whole one", () => {
    for (let room = 60; room < layout.height; room += 3) {
      const height = snapToRows(layout, room);
      expect(height).toBeLessThanOrEqual(room);
      // Property: the strip and the fade stand under the rows that show whole, never across one.
      const cut = rows.filter((row) => row.y < height - cover && rowBottom(row) > height - cover);
      expect(cut).toEqual([]);
    }
  });

  it("is the branch's own height when it fits, and the room when no row fits", () => {
    expect(snapToRows(layout, 300)).toBe(300);
    expect(snapToRows(layout, 900)).toBe(300);
    expect(snapToRows(layout, 20)).toBe(20);
  });

  it("is steady: snapping a snapped height changes nothing", () => {
    for (let room = 60; room < 300; room += 7) {
      const once = snapToRows(layout, room);
      expect(snapToRows(layout, once)).toBe(once);
    }
  });
});
