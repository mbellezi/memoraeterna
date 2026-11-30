import { describe, expect, it } from "vitest";

import { TopicsAtlasSchema } from "../../../../../shared/ipc-topics-atlas";
import library from "./__fixtures__/atlas-library.json";
import {
  buildIndex,
  buildWorld,
  heightAt,
  hexToRgb,
  landColour,
  placeLabels,
  reliefHeight,
  rgbToHex,
  toMap,
  toWorld,
  worldSide,
  type AtlasInks
} from "./atlas-model";

// The fixture is a fictitious library laid out by the product's own layout
// (`scripts/fixtures/atlas-lens.ts`).
const atlas = TopicsAtlasSchema.parse(library);
const world = buildWorld(atlas);
const index = buildIndex(atlas);

describe("the Atlas's world", () => {
  it("puts the map's square on the origin and comes back from it", () => {
    const [minX, minY, side] = atlas.frame;
    expect(toWorld(world, minX + side / 2, minY + side / 2)).toEqual([0, 0]);
    expect(toWorld(world, minX, minY)[0]).toBeCloseTo(-worldSide / 2, 6);
    const [x, y] = toMap(world, ...toWorld(world, 0.123, -0.2));
    expect(x).toBeCloseTo(0.123, 9);
    expect(y).toBeCloseTo(-0.2, 9);
  });

  it("raises land inside the coast only: the sea is level, the shore lower than the inland", () => {
    expect(heightAt(world, world.coast + 20, 0)).toBe(0);
    expect(heightAt(world, 0, worldSide)).toBe(0);
    let highest = 0;
    let wet = 0;
    for (let i = 0; i < world.heights.length; i += 1) {
      highest = Math.max(highest, world.heights[i]!);
      expect(world.heights[i]).toBeGreaterThanOrEqual(0);
    }
    expect(highest).toBeGreaterThan(reliefHeight * 0.5);
    expect(highest).toBeLessThanOrEqual(reliefHeight);
    // Every note stands on land above the sea.
    for (const note of atlas.notes) {
      const [wx, wz] = toWorld(world, note.x, note.y);
      if (heightAt(world, wx, wz) <= 0) wet += 1;
    }
    expect(wet).toBe(0);
    const inland = heightAt(world, 0, 0);
    const shore = heightAt(world, world.coast - 6, 0);
    expect(shore).toBeLessThan(inland);
  });
});

describe("what lies under a point", () => {
  it("is the deepest territory that holds it, and nothing in the sea", () => {
    for (const topic of atlas.topics) {
      const found = index.topicAt(topic.anchor[0], topic.anchor[1]);
      expect(found).not.toBeNull();
      // The anchor of a topic with subtopics may lie in one of them: then it is a descendant.
      let at = found;
      while (at && at.id !== topic.id)
        at = at.parentId ? (index.byId.get(at.parentId) ?? null) : null;
      expect(at?.id).toBe(topic.id);
    }
    const [minX, minY] = atlas.frame;
    expect(index.topicAt(minX, minY)).toBeNull();
  });

  it("is the note nearest within reach", () => {
    const note = atlas.notes[17]!;
    expect(index.noteNear(note.x, note.y, 0.001)?.id).toBe(note.id);
    const [minX, minY] = atlas.frame;
    expect(index.noteNear(minX, minY, 0.001)).toBeNull();
  });

  it("lists areas and their children", () => {
    expect(index.areas.length).toBe(12);
    expect(index.areas.every((area) => area.depth === 1 && area.parentId === null)).toBe(true);
    const memory = index.areas[0]!;
    expect((index.children.get(memory.id) ?? []).every((t) => t.areaId === memory.id)).toBe(true);
  });
});

describe("the land's colours", () => {
  const inks: AtlasInks = {
    canvas: hexToRgb("#0f141b"),
    label: hexToRgb("#e4eaf2"),
    accent: hexToRgb("#65d6e8"),
    tint: ["#4f2d19", "#2e3c19"].map(hexToRgb),
    ink: ["#d16306", "#688f16"].map(hexToRgb),
    stance: {},
    quiet: hexToRgb("#9daabd")
  };

  it("keep an area's hue for its topics, a step lighter or darker", () => {
    const area = landColour(inks, 0, 1, 0);
    expect(rgbToHex(area)).toMatch(/^#[0-9a-f]{6}$/u);
    const steps = [0, 1, 2, 3, 4].map((order) => rgbToHex(landColour(inks, 0, 2, order)));
    expect(new Set(steps).size).toBe(5);
    expect(steps[2]).toBe(rgbToHex(area));
    // Another area is another colour.
    expect(rgbToHex(landColour(inks, 1, 1, 0))).not.toBe(rgbToHex(area));
  });
});

describe("the names drawn", () => {
  it("are the first of the order that do not overlap and fit the view", () => {
    const box = (id: string, x: number, y: number, width = 80) => ({ id, x, y, width, height: 18 });
    const shown = placeLabels(
      [box("area", 200, 100), box("over", 230, 104), box("clear", 400, 100), box("cut", 20, 100)],
      { width: 600, height: 300 }
    );
    expect([...shown.keys()]).toEqual(["area", "clear"]);
    // A name beside a mark (at 200, 100) takes its other side when a name stands on its right.
    const beside = placeLabels(
      [box("taken", 290, 100), { ...box("note", 252, 100), beside: { x: 200, y: 100, gap: 12 } }],
      { width: 600, height: 300 }
    );
    expect(beside.get("note")).toMatchObject({ x: 200 - 12 - 40, y: 100 });
  });
});
