import { describe, expect, it } from "vitest";

import { atlasLibrary } from "./__fixtures__/atlas-screen-fixtures";
import { buildCells, levelOf, noteLevelPitch, pitchOf } from "./atlas-cells";
import { buildIndex } from "./atlas-model";

// The fixture library, laid out by the product's own layout (`scripts/fixtures/atlas-lens.ts`).
const atlas = atlasLibrary();
const index = buildIndex(atlas);
const cells = buildCells(atlas, index);

describe("the flat map's cells", () => {
  it("are one per note, each on a lattice place of its own", () => {
    expect(cells.cells.length).toBe(atlas.notes.length);
    expect(new Set(cells.cells.map((cell) => `${cell.q},${cell.r}`)).size).toBe(atlas.notes.length);
    expect(new Set(cells.cells.map((cell) => cell.noteId)).size).toBe(atlas.notes.length);
    for (const note of atlas.notes) expect(cells.byNote.get(note.id)?.topicId).toBe(note.topicId);
  });

  it("are the same on a second build", () => {
    const again = buildCells(atlas, index);
    expect(again.cells).toEqual(cells.cells);
    expect(again.coast).toEqual(cells.coast);
  });

  it("keep a note near its place on the map, so an area sits where the relief has it", () => {
    const far = atlas.notes.filter((note) => {
      const cell = cells.byNote.get(note.id)!;
      return Math.hypot(cell.x - note.x, cell.y - note.y) > 6 * cells.size;
    });
    // A crowd pushes a few notes out; the map as a whole stays in place.
    expect(far.length).toBeLessThan(atlas.notes.length * 0.05);
    for (const area of index.areas) {
      const anchor = cells.anchors.get(area.id)!;
      expect(index.topicAt(anchor.x, anchor.y)?.areaId).toBe(area.id);
    }
  });

  it("leave no gap inside the land: every empty place beside a cell is open sea", () => {
    const taken = new Set(cells.cells.map((cell) => `${cell.q},${cell.r}`));
    const around = [
      [1, 0],
      [0, 1],
      [-1, 1],
      [-1, 0],
      [0, -1],
      [1, -1]
    ] as const;
    // An empty place closed in by six cells would be a gap (the simplest one to see).
    for (const cell of cells.cells)
      for (const [dq, dr] of around) {
        const [q, r] = [cell.q + dq, cell.r + dr];
        if (taken.has(`${q},${r}`)) continue;
        const closed = around.every(([aq, ar]) => taken.has(`${q + aq},${r + ar}`));
        expect(closed, `a gap at ${q},${r}`).toBe(false);
      }
  });

  it("find the cell under a point, and the sea beside the land", () => {
    const cell = cells.cells[100]!;
    expect(cells.cellAt(cell.x, cell.y)?.noteId).toBe(cell.noteId);
    expect(cells.cellAt(cell.x + 0.3 * cells.size, cell.y)?.noteId).toBe(cell.noteId);
    const [x0, y0] = cells.bounds;
    expect(cells.cellAt(x0 - cells.size, y0 - cells.size)).toBeNull();
  });

  it("draw a border where two areas meet, a hairline where two topics do, a coast at the sea", () => {
    expect(cells.coast.length).toBeGreaterThan(0);
    expect(cells.areaBorders.length).toBeGreaterThan(0);
    expect(cells.topicBorders.length).toBeGreaterThan(0);
    // A coast edge has land on one side only: its middle, pushed either way, finds one cell.
    for (const [ax, ay, bx, by] of cells.coast.slice(0, 40)) {
      const mx = (ax + bx) / 2;
      const my = (ay + by) / 2;
      const nx = ((by - ay) / Math.hypot(bx - ax, by - ay)) * 0.5 * cells.size;
      const ny = (-(bx - ax) / Math.hypot(bx - ax, by - ay)) * 0.5 * cells.size;
      const sides = [cells.cellAt(mx + nx, my + ny), cells.cellAt(mx - nx, my - ny)];
      expect(sides.filter(Boolean).length).toBe(1);
    }
  });

  it("outline a topic with its subtopics' cells inside", () => {
    const area = index.areas[0]!;
    const outline = cells.outlineOf(area.id);
    expect(outline.length).toBeGreaterThan(6);
    expect(cells.anchors.get(area.id)!.cells).toBe(area.notes);
  });
});

describe("the scale's steps", () => {
  it("run from the fitted view to the one that names the notes, evenly by ratio", () => {
    const fit = 4;
    expect(levelOf(fit, fit)).toBe(1);
    expect(levelOf(noteLevelPitch, fit)).toBe(4);
    expect([1, 2, 3, 4].map((step) => levelOf(pitchOf(step as 1, fit) * 1.01, fit))).toEqual([
      1, 2, 3, 4
    ]);
  });

  it("are the last step at once for a small library, whose cells are wide when it fits", () => {
    expect(levelOf(40, 40)).toBe(4);
    expect(pitchOf(2, 40)).toBe(40);
  });
});
