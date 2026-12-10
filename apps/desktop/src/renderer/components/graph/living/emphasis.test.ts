import { describe, expect, it } from "vitest";

import { computeEmphasis, createEmphasisTargets, type EmphasisState } from "./emphasis";
import { buildModel } from "./model";
import { livingSceneConfig as config } from "./scene-config";
import type { LivingData } from "./types";

// Two areas: 0-1-2 in area 0 (a path), 3-4 in area 1, 5 alone; 2-3 bridges them; 1-2 is a suggestion.
const data: LivingData = {
  key: "test",
  areas: [
    { id: "a0", label: "A", hue: 0 },
    { id: "a1", label: "B", hue: 1 }
  ],
  clusters: [
    { id: "c0", label: "C0", area: 0, size: 3 },
    { id: "c1", label: "C1", area: 1, size: 3 }
  ],
  nodes: [0, 0, 0, 1, 1, 1].map((cluster, k) => ({
    id: `n${k}`,
    label: `N${k}`,
    cluster,
    degree: 1
  })),
  edges: [
    { id: "e0", a: 0, b: 1, kind: "supports", suggested: false, arrow: 1 },
    { id: "e1", a: 1, b: 2, kind: "related", suggested: true, arrow: 0 },
    { id: "e2", a: 2, b: 3, kind: "extends", suggested: false, arrow: -1 },
    { id: "e3", a: 3, b: 4, kind: "related", suggested: false, arrow: 0 }
  ]
};
const model = buildModel(data);
const all = { kinds: null, suggested: true, orphans: true, crossAreas: false, visible: null };
const state = (change: Partial<EmphasisState>): EmphasisState => ({
  selected: null,
  hovered: null,
  focusArea: null,
  hintArea: null,
  filter: all,
  ...change
});
const run = (change: Partial<EmphasisState>) =>
  computeEmphasis(model, state(change), createEmphasisTargets(model, 2));

describe("the living graph's emphasis", () => {
  it("leaves everything whole with nothing chosen", () => {
    const out = run({});
    expect(Array.from(out.note)).toEqual([1, 1, 1, 1, 1, 1]);
    expect(Array.from(out.relation)).toEqual([1, 1, 1, 1]);
    expect(Array.from(out.hot)).toEqual([0, 0, 0, 0]);
  });

  it("keeps a chosen note, its relations and its neighbours, and recedes the rest", () => {
    const out = run({ selected: 2 });
    expect(out.forced[2]).toBe(2);
    expect(out.forced[1]).toBe(1);
    expect(out.forced[3]).toBe(1);
    expect(out.note[0]).toBeCloseTo(config.emphasis.selection.flat);
    expect(out.note[5]).toBeCloseTo(config.emphasis.selection.flat);
    expect(Array.from(out.hot)).toEqual([0, 1, 1, 0]);
    expect(out.relation[0]).toBeCloseTo(config.emphasis.selection.flat);
    expect(out.relation[3]).toBeCloseTo(config.emphasis.selection.flat);
    // The globe keeps a little more of the context: it reads as the place the note lives in.
    const globe = run({ selected: 2, globe: true });
    expect(globe.note[0]).toBeCloseTo(config.emphasis.selection.globe);
    expect(globe.note[0]).toBeGreaterThan(out.note[0]!);
  });

  it("reaches the second ring at depth 2, quieter than the first, and names only ring 1 by force", () => {
    // Chosen 0: ring 1 is note 1 (e0); ring 2 is note 2 (e1 from note 1).
    const one = run({ selected: 0 });
    expect(one.note[2]).toBeCloseTo(config.emphasis.selection.flat);
    expect(one.hot[1]).toBe(0);
    const two = run({ selected: 0, depth: 2 });
    expect(two.forced[1]).toBe(1);
    expect(two.forced[2]).toBe(0);
    expect(two.named[2]).toBe(1);
    expect(two.note[2]).toBeCloseTo(config.emphasis.depth2.note);
    expect(two.hot[0]).toBe(1);
    expect(two.hot[1]).toBeCloseTo(config.emphasis.depth2.relation);
    expect(two.hot[1]).toBeLessThan(two.hot[0]!);
    // Beyond ring 2 the rest recedes as at depth 1.
    expect(two.note[3]).toBeCloseTo(config.emphasis.selection.flat);
    expect(two.hot[2]).toBe(0);
  });

  it("lights a spotlight's notes and the relations among them; the rest recedes as under a choice", () => {
    const out = run({ spotlight: new Set([3, 4]) });
    expect(out.note[3]).toBe(1);
    expect(out.note[4]).toBe(1);
    expect(out.named[3]).toBe(1);
    expect(out.named[0]).toBe(-1);
    expect(out.note[0]).toBeCloseTo(config.emphasis.selection.flat);
    expect(out.relation[3]).toBe(1);
    expect(out.relation[2]).toBeCloseTo(config.emphasis.selection.flat);
    // A chosen note wins while it is chosen.
    const chosen = run({ spotlight: new Set([3, 4]), selected: 0 });
    expect(chosen.forced[0]).toBe(2);
    expect(chosen.note[4]).toBeCloseTo(config.emphasis.selection.flat);
    expect(chosen.named[4]).toBe(0);
  });

  it("draws only the bridges between areas, and leaves out the notes not asked for", () => {
    const bridges = run({ filter: { ...all, crossAreas: true } });
    expect(Array.from(bridges.relation)).toEqual([0, 0, 1, 0]);
    const some = run({ filter: { ...all, visible: new Set([0, 1, 2]) } });
    expect(Array.from(some.note)).toEqual([1, 1, 1, 0, 0, 0]);
    expect(Array.from(some.relation)).toEqual([1, 1, 0, 0]);
    // A note left out cannot be chosen.
    const hidden = run({ selected: 4, filter: { ...all, visible: new Set([0, 1, 2]) } });
    expect(hidden.forced[4]).toBe(0);
    expect(hidden.note[0]).toBe(1);
    // Without orphans, a note whose relations all left is gone too.
    const alone = run({ filter: { ...all, orphans: false, visible: new Set([0, 2, 3, 4]) } });
    expect(alone.note[0]).toBe(0);
    expect(alone.note[2]).toBe(1);
  });

  it("lets hover be lighter, and never replace a choice", () => {
    const hover = run({ hovered: 0 });
    expect(hover.note[2]).toBeCloseTo(config.emphasis.hover.note);
    expect(hover.hot[0]).toBe(1);
    const both = run({ selected: 2, hovered: 0 });
    expect(both.hot[0]).toBe(0);
    expect(both.forced[0]).toBe(1);
  });

  it("focuses an area: its notes stay, a bridge half stays, the rest recedes", () => {
    const out = run({ focusArea: 1 });
    expect(Array.from(out.note.slice(3))).toEqual([1, 1, 1]);
    expect(out.note[0]).toBeCloseTo(config.emphasis.focusArea.note);
    expect(out.relation[3]).toBe(1);
    expect(out.relation[2]).toBeCloseTo(0.35);
    expect(out.relation[0]).toBeCloseTo(config.emphasis.focusArea.relation);
    expect(out.area[0]).toBeCloseTo(config.emphasis.focusArea.area);
  });

  it("hints an area without receding anything hard", () => {
    const out = run({ hintArea: 0 });
    expect(out.note[4]).toBeCloseTo(config.emphasis.hintArea.note);
    expect(out.note[4]).toBeGreaterThan(config.emphasis.hover.note);
  });

  it("takes filtered relations and notes out of the picture", () => {
    const out = run({
      filter: { ...all, kinds: new Set(["related"]), suggested: false, orphans: false }
    });
    expect(Array.from(out.relation)).toEqual([0, 0, 0, 1]);
    expect(out.note[5]).toBe(0);
    const chosen = run({ selected: 2, filter: { ...all, suggested: false } });
    expect(chosen.hot[1]).toBe(0);
    expect(chosen.forced[1]).toBe(0);
  });

  it("keeps a pair spotlight whole across a focused ramo, the focused ramo's rest lit as context", () => {
    // Ramo 0 in focus; the spotlight holds a note of ramo 0 (2) and one of ramo 1 (3).
    const out = run({ focusArea: 0, spotlight: new Set([2, 3]) });
    expect(out.note[2]).toBe(1);
    expect(out.note[3]).toBe(1);
    expect(out.named[2]).toBe(1);
    expect(out.named[3]).toBe(1);
    // The bridge between them whole.
    expect(out.relation[2]).toBe(1);
    const share = config.emphasis.selection.flat;
    const context = Math.max(share, config.emphasis.spotContext);
    // The focused ramo's other notes and inner relations: its context, unnamed.
    expect(out.note[0]).toBeCloseTo(context);
    expect(out.named[0]).toBe(-1);
    expect(out.relation[0]).toBeCloseTo(context);
    // The other ramo's rest recedes as under a choice.
    expect(out.note[4]).toBeCloseTo(share);
    expect(out.relation[3]).toBeCloseTo(share);
    // Both ramos stay lit.
    expect(out.area[0]).toBe(1);
    expect(out.area[1]).toBe(1);
  });

  it("makes a spotlight's notes pop (spot, named first when the set is small) and the rest recede as under a choice", () => {
    const lit = run({ spotlight: new Set([0, 3]) });
    expect([...lit.spot]).toEqual([1, 0, 0, 1, 0, 0]);
    expect(lit.forced[0]).toBe(1);
    expect(lit.forced[3]).toBe(1);
    expect(lit.forced[1]).toBe(0);
    expect(lit.note[1]).toBeCloseTo(config.emphasis.selection.flat);
    // A choice wins: no spotlight mark under it.
    expect([...run({ spotlight: new Set([0, 3]), selected: 1 }).spot]).toEqual([0, 0, 0, 0, 0, 0]);
  });

  it("names a large spotlight by rank, not all first", () => {
    const count = config.emphasis.spotlightNamed + 5;
    const big = buildModel({
      key: "big",
      areas: [{ id: "a", label: "A", hue: 0 }],
      clusters: [{ id: "c", label: "C", area: 0, size: count }],
      nodes: Array.from({ length: count }, (_, k) => ({
        id: `n${k}`,
        label: `N${k}`,
        cluster: 0,
        degree: 1
      })),
      edges: []
    });
    const lit = computeEmphasis(
      big,
      state({ spotlight: new Set(Array.from({ length: count }, (_, k) => k)) }),
      createEmphasisTargets(big, 1)
    );
    expect([...lit.forced].every((value) => value === 0)).toBe(true);
    expect([...lit.named].every((value) => value === 1)).toBe(true);
    expect([...lit.spot].every((value) => value === 1)).toBe(true);
  });

  it("takes a ramo out with its notes: territory, cloud and name follow the notes left", () => {
    // Every note of area 1 filtered out: area 1 is gone, area 0 whole.
    const gone = run({ filter: { ...all, visible: new Set([0, 1, 2]) } });
    expect(gone.area[1]).toBe(0);
    expect(gone.area[0]).toBe(1);
    // Partly filtered: the ramo stays.
    const part = run({ filter: { ...all, visible: new Set([0, 1, 2, 3]) } });
    expect(part.area[1]).toBe(1);
    // A choice cannot bring a ramo with no notes drawn back.
    expect(run({ filter: { ...all, visible: new Set([0, 1, 2]) }, selected: 0 }).area[1]).toBe(0);
    // Orphans off: area 1 keeps notes 3 and 4 (related), so it stays.
    expect(run({ filter: { ...all, orphans: false } }).area[1]).toBe(1);
  });

  it("keeps more of the receded context in the light theme", () => {
    const dark = run({ selected: 0 });
    const light = run({ selected: 0, light: true });
    expect(light.note[5]).toBeCloseTo(config.emphasis.selectionLight.flat);
    expect(light.note[5]!).toBeGreaterThan(dark.note[5]!);
    expect(config.emphasis.selectionLight.flat).toBeGreaterThanOrEqual(0.26);
  });
});
