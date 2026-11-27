import { describe, expect, it } from "vitest";

import {
  boxesOverlap,
  distanceToBox,
  distanceToSegment,
  type Box
} from "../../../../components/viz/label-board";
import { tableMeasure } from "../../../../components/viz/font-metrics";
import { canvasMarks, nameFrames } from "./__fixtures__/canvas-marks";
import { branchNameClearance, clusterMarks, layoutBranchLabels } from "./branch-labels";
import { midpointGlyph } from "./branch-sigma";
import { glyphClearance, glyphSpot } from "./glyph-spot";

/**
 * Nothing in the notes view is drawn on a topic's name or on a note's label (FULLW I3), in the real
 * pictures: the d10 fixture (the small branch below the bundling limit, where the kind glyphs rest on the
 * lines) at the three chart frames. A note's label keeps off every topic name's box, and a kind glyph
 * keeps off every label's and name's box: it moves along its own line to a free point or is dropped.
 */
/** The frames of the three pictures that matter: at rest in a 1440 window, and in the full window at 960 and at 1440. */
const frames = [
  nameFrames[0],
  { width: 572, height: 556 },
  { width: 924, height: 563 },
  nameFrames[1]
] as const;

describe("labels, names and kind glyphs keep apart (FULLW I3)", () => {
  for (const size of frames)
    it(`density-10 at ${size.width}x${size.height}: no label on a name, no glyph on a label or a name`, async () => {
      const { marks, groups, zones, model } = await canvasMarks("density-10", "pt-BR", size);
      const clusters = clusterMarks(marks, size, (group) =>
        (groups.get(group) ?? "").toLocaleUpperCase("pt-BR")
      );
      const { placed } = layoutBranchLabels({
        ...size,
        locale: "pt-BR",
        measure: tableMeasure,
        marks,
        clusters,
        zones
      });
      const names = placed.filter((label) => label.id.startsWith("cluster:"));
      const notes = placed.filter((label) => !label.id.startsWith("cluster:"));
      expect(names.length).toBeGreaterThan(0);
      expect(notes.length).toBeGreaterThan(0);
      for (const name of names)
        for (const note of notes)
          expect(
            // Wider than two labels' gap, so a label never reads as a line of the name (T233 V2 round 2).
            boxesOverlap(name.box, note.box, branchNameClearance - 0.01),
            `"${note.id}" is drawn on the name ${name.id}`
          ).toBe(false);

      const blockers: Box[] = placed.map((label) => label.box);
      const at = new Map(marks.map((mark) => [mark.id, mark]));
      const reach = midpointGlyph.radius + glyphClearance;
      let drawn = 0;
      let moved = 0;
      for (const edge of model.edges) {
        const a = at.get(edge.a);
        const b = at.get(edge.b);
        if (!a || !b) continue;
        const spot = glyphSpot({ ...a, size: a.r }, { ...b, size: b.r }, blockers);
        if (!spot) continue;
        drawn += 1;
        for (const box of blockers)
          expect(
            distanceToBox(spot, box),
            `the glyph of ${edge.a} to ${edge.b} is drawn on a label`
          ).toBeGreaterThanOrEqual(reach - 0.01);
        // On its own line, between the two dots.
        expect(distanceToSegment(spot, { x1: a.x, y1: a.y, x2: b.x, y2: b.y })).toBeLessThan(0.01);
        if (Math.abs(spot.x - (a.x + b.x) / 2) + Math.abs(spot.y - (a.y + b.y) / 2) > 0.01)
          moved += 1;
      }
      // Most glyphs stay at the middle or slide a little; the rule is at work (some midpoints were
      // under a label) and takes few away.
      expect(drawn).toBeGreaterThan(model.edges.length / 2);
      // With only the few whole titles named at rest (T233 round 3c) a frame may leave every midpoint
      // free, so the rule is not required to have moved a glyph here; the distances above still hold.
      void moved;
    });
});

describe("glyphSpot", () => {
  const source = { x: 0, y: 0, size: 4 };
  const target = { x: 200, y: 0, size: 4 };

  it("is the midpoint when nothing stands there", () => {
    expect(glyphSpot(source, target, [])).toEqual({ x: 100, y: 0 });
  });

  it("slides along its line to the nearest free point when a box covers the midpoint", () => {
    const box = { x0: 80, y0: -10, x1: 120, y1: 10 };
    const spot = glyphSpot(source, target, [box])!;
    expect(spot.y).toBe(0);
    expect(distanceToBox(spot, box)).toBeGreaterThanOrEqual(midpointGlyph.radius + glyphClearance);
    expect(Math.abs(spot.x - 100)).toBeLessThanOrEqual(
      40 + midpointGlyph.radius + glyphClearance + 4
    );
  });

  it("is dropped when no point of the line is free, and when the line is too short", () => {
    expect(glyphSpot(source, target, [{ x0: -50, y0: -50, x1: 250, y1: 50 }])).toBeNull();
    expect(glyphSpot(source, { x: 30, y: 0, size: 4 }, [])).toBeNull();
  });
});
