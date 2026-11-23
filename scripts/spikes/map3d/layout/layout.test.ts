import { describe, expect, it } from "vitest";

import { plantedLibrary } from "../synthetic.js";
import { fullLayout, depthOf, mapDiameter } from "./atlas.js";
import type { AtlasLayout } from "./atlas.js";
import { mapVectorSource } from "./centroids.js";
import type { VectorSource } from "./centroids.js";
import { isSimplePolygon, pointInPolygon, polygonArea, polygonInside } from "./geometry.js";
import { labelPriority, placeLabels } from "./labels.js";
import { clampInside, spacingInset } from "./place-notes.js";
import { adaptPowerDiagram, powerCells } from "./power-diagram.js";
import { heightVariable, reliefField, heightAt } from "./relief.js";
import { seriate } from "./seriation.js";
import { deserializeLayout, layoutSha256, serializeLayout } from "./store.js";
import { applyDelta, cloneLayout, rebalance } from "./update.js";
import type { DeltaEvent } from "./update.js";
import { adaptAndFollow, newTouchLog, targetsOf, treeOf } from "./atlas.js";
import { subtreeCounts } from "./centroids.js";
import { seededUnitVector } from "./prng.js";

const library = () =>
  plantedLibrary({
    areas: 4,
    subtopics: 3,
    leaves: 3,
    minNotes: 6,
    maxNotes: 14,
    dim: 32,
    seed: 11,
    rootNotes: 2
  });

function build(lib = library()): {
  layout: AtlasLayout;
  vectors: VectorSource;
  lib: ReturnType<typeof library>;
} {
  const vectors = mapVectorSource(lib.dim, lib.vectors);
  return { layout: fullLayout(lib.topics, lib.notes, vectors).layout, vectors, lib };
}

/** Every territory one simple polygon inside its parent's; every note inside its topic's notes cell. */
function nestingProblems(layout: AtlasLayout): string[] {
  const tolerance = 1e-9 * mapDiameter(layout);
  const problems: string[] = [];
  for (const topic of layout.topics.values()) {
    if (!isSimplePolygon(topic.polygon)) problems.push(`not simple: ${topic.id}`);
    if (topic.parentId !== null) {
      const parent = layout.topics.get(topic.parentId);
      if (!parent || !polygonInside(topic.polygon, parent.polygon, tolerance))
        problems.push(`outside parent: ${topic.id}`);
    }
    for (const id of topic.directNotes) {
      const note = layout.notes.get(id);
      if (
        !note ||
        !topic.notesPolygon ||
        !pointInPolygon(topic.notesPolygon, note.x, note.y, tolerance)
      )
        problems.push(`note outside: ${id}`);
    }
  }
  return problems;
}

function positions(layout: AtlasLayout): Map<string, [number, number]> {
  return new Map([...layout.notes.values()].map((note) => [note.id, [note.x, note.y]] as const));
}

function movedNotes(before: Map<string, [number, number]>, after: AtlasLayout): string[] {
  const moved: string[] = [];
  for (const [id, [x, y]] of before) {
    const note = after.notes.get(id);
    if (!note || note.x !== x || note.y !== y) moved.push(id);
  }
  return moved;
}

function subtreeIds(layout: AtlasLayout, id: string): Set<string> {
  const out = new Set<string>([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const topic of layout.topics.values())
      if (topic.parentId !== null && out.has(topic.parentId) && !out.has(topic.id)) {
        out.add(topic.id);
        grew = true;
      }
  }
  return out;
}

function spearman(a: number[], b: number[]): number {
  const rank = (values: number[]) => {
    const order = values.map((v, i) => [v, i] as const).sort((p, q) => p[0] - q[0] || p[1] - q[1]);
    const out = new Array<number>(values.length);
    order.forEach(([, i], r) => (out[i] = r));
    return out;
  };
  const ra = rank(a);
  const rb = rank(b);
  const n = a.length;
  const mean = (n - 1) / 2;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i += 1) {
    num += ((ra[i] as number) - mean) * ((rb[i] as number) - mean);
    da += ((ra[i] as number) - mean) ** 2;
    db += ((rb[i] as number) - mean) ** 2;
  }
  return num / Math.sqrt(da * db);
}

describe("power diagram", () => {
  it("gives three weighted sites on a square their areas within 1 %", () => {
    const square = Float64Array.from([0, 0, 1, 0, 1, 1, 0, 1]);
    const targets = Float64Array.from([0.5, 0.3, 0.2]);
    const result = adaptPowerDiagram(
      square,
      Float64Array.from([0.2, 0.2, 0.8, 0.3, 0.5, 0.8]),
      new Float64Array(3),
      {
        targets,
        iterations: 60,
        movePositions: false
      }
    );
    result.cells.forEach((cell, i) =>
      expect(Math.abs(polygonArea(cell) / (targets[i] as number) - 1)).toBeLessThanOrEqual(0.01)
    );
    const total = result.cells.reduce((sum, cell) => sum + polygonArea(cell), 0);
    expect(total).toBeCloseTo(1, 12);
  });

  it("splits a square into equal Voronoi halves with equal weights", () => {
    const square = Float64Array.from([0, 0, 1, 0, 1, 1, 0, 1]);
    const cells = powerCells(
      square,
      Float64Array.from([0.25, 0.5, 0.75, 0.5]),
      Float64Array.from([0, 0])
    );
    expect(polygonArea(cells[0] as Float64Array)).toBeCloseTo(0.5, 12);
  });

  describe("the moving-site stop (the declared diagnostic switch)", () => {
    const square = Float64Array.from([0, 0, 1, 0, 1, 1, 0, 1]);
    // Two sites whose Voronoi halves already hold equal targets, but off their centroids (y 0.3).
    const offCentre = () => Float64Array.from([0.25, 0.3, 0.75, 0.3]);
    const equal = Float64Array.from([0.5, 0.5]);

    it('"lloyd" (the default, the measured run): moves the sites even when the start holds', () => {
      const byDefault = adaptPowerDiagram(square, offCentre(), new Float64Array(2), {
        targets: equal,
        iterations: 60,
        movePositions: true
      });
      const lloyd = adaptPowerDiagram(square, offCentre(), new Float64Array(2), {
        targets: equal,
        iterations: 60,
        movePositions: true,
        movingSiteStop: "lloyd"
      });
      expect([...byDefault.sites]).toEqual([...lloyd.sites]);
      expect(lloyd.iterations).toBeGreaterThan(0);
      expect(lloyd.sites[1]).toBeCloseTo(0.5, 9);
      expect(lloyd.converged).toBe(true);
    });

    it('"literal": stops at once when the start holds, else moves then solves until it holds', () => {
      const held = adaptPowerDiagram(square, offCentre(), new Float64Array(2), {
        targets: equal,
        iterations: 60,
        movePositions: true,
        movingSiteStop: "literal"
      });
      expect(held.iterations).toBe(0);
      expect([...held.sites]).toEqual([...offCentre()]);
      const skewed = Float64Array.from([0.3, 0.7]);
      const moved = adaptPowerDiagram(square, offCentre(), new Float64Array(2), {
        targets: skewed,
        iterations: 60,
        movePositions: true,
        movingSiteStop: "literal"
      });
      expect(moved.iterations).toBeGreaterThanOrEqual(1);
      expect(moved.converged).toBe(true);
      moved.cells.forEach((cell, i) =>
        expect(Math.abs(polygonArea(cell) / (skewed[i] as number) - 1)).toBeLessThanOrEqual(0.01)
      );
    });
  });
});

describe("full layout", () => {
  it("is deterministic (byte-identical twice) and keeps every note inside its territory", () => {
    const a = build().layout;
    const b = build().layout;
    expect(serializeLayout(a).equals(serializeLayout(b))).toBe(true);
    expect(nestingProblems(a)).toEqual([]);
  });

  it("does not depend on the input row order", () => {
    const lib = library();
    const reversed = { ...lib, topics: [...lib.topics].reverse(), notes: [...lib.notes].reverse() };
    expect(layoutSha256(build(reversed).layout)).toBe(layoutSha256(build(lib).layout));
  });

  it("seriates heaviest first, then by centroid similarity", () => {
    const centroids = new Map([
      ["a", [1, 0]],
      ["b", [0, 1]],
      ["c", [0.9, 0.1]]
    ]);
    const weights = new Map([
      ["a", 5],
      ["b", 9],
      ["c", 1]
    ]);
    expect(
      seriate(
        ["c", "b", "a"],
        (id) => weights.get(id) ?? 0,
        (id) => centroids.get(id)
      )
    ).toEqual(["b", "c", "a"]);
  });
});

describe("U, one planted case per event", () => {
  const leafWithNotes = (layout: AtlasLayout, minimum: number) =>
    [...layout.topics.values()]
      .filter(
        (topic) =>
          topic.directNotes.length >= minimum &&
          ![...layout.topics.values()].some((t) => t.parentId === topic.id)
      )
      .sort((a, b) => (a.id < b.id ? -1 : 1))[0]!;

  it("inserts a note at the weighted mean of its 5 most similar siblings, moving no other note", () => {
    const { layout, vectors, lib } = build();
    const leaf = leafWithNotes(layout, 6);
    const newId = "ffffffff-0000-0000-0000-000000000001";
    // Mostly two siblings' direction: the top 5 by cosine are known and their weights are unequal.
    const [s0, s1] = leaf.directNotes;
    const v0 = lib.vectors.get(s0!)!;
    const v1 = lib.vectors.get(s1!)!;
    const mix = Float64Array.from(v0, (x, d) => 0.6 * x + 0.3 * v1[d]! + 0.1 * Math.sin(d));
    const norm = Math.hypot(...mix);
    lib.vectors.set(
      newId,
      Float32Array.from(mix, (x) => x / norm)
    );
    const before = positions(layout);
    // The expected position, computed here from the rule (§2.2): cosine to each sibling, the 5 best,
    // weights max(0, cosine), the weighted mean, then the spacing clamp.
    const cos = (a: Float32Array, b: Float32Array) => {
      let dot = 0;
      let na = 0;
      let nb = 0;
      for (let d = 0; d < a.length; d += 1) {
        dot += a[d]! * b[d]!;
        na += a[d]! * a[d]!;
        nb += b[d]! * b[d]!;
      }
      return dot / Math.sqrt(na * nb);
    };
    const scored = leaf.directNotes
      .map((id) => ({ id, score: cos(lib.vectors.get(newId)!, lib.vectors.get(id)!) }))
      .sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1))
      .slice(0, 5);
    let total = 0;
    let ex = 0;
    let ey = 0;
    for (const { id, score } of scored) {
      const w = Math.max(0, score);
      total += w;
      ex += w * layout.notes.get(id)!.x;
      ey += w * layout.notes.get(id)!.y;
    }
    const [cx, cy] = clampInside(
      spacingInset(leaf.notesPolygon!, leaf.directNotes.length + 1),
      ex / total,
      ey / total
    );
    const report = applyDelta(layout, [{ kind: "note", noteId: newId, topicId: leaf.id }], vectors);
    expect(report.rebalancedDiagrams).toEqual([]);
    expect(movedNotes(before, layout)).toEqual([]);
    expect(layout.notes.get(newId)!.x).toBeCloseTo(cx, 12);
    expect(layout.notes.get(newId)!.y).toBeCloseTo(cy, 12);
    // Not the plain mean of all siblings: the rule's selection and weights matter.
    const plainX =
      leaf.directNotes.reduce((sum, id) => sum + (before.get(id)?.[0] ?? 0), 0) /
      leaf.directNotes.filter((id) => before.has(id)).length;
    expect(Math.abs(layout.notes.get(newId)!.x - plainX)).toBeGreaterThan(0);
    expect(nestingProblems(layout)).toEqual([]);
  });

  it("re-spreads an overfull cell keeping each axis's order (rho = 1)", () => {
    const { layout, vectors, lib } = build();
    const leaf = leafWithNotes(layout, 8);
    const ids = [...leaf.directNotes];
    const before = ids.map((id) => layout.notes.get(id)!);
    const xs = before.map((note) => note.x);
    const ys = before.map((note) => note.y);
    // Enough new notes to pass the 1.5 x rule.
    const events: DeltaEvent[] = [];
    for (let k = 0; k < Math.ceil(ids.length * 0.6); k += 1) {
      const id = `ffffffff-0000-0000-0001-${k.toString().padStart(12, "0")}`;
      lib.vectors.set(id, Float32Array.from(seededUnitVector(id, lib.dim)));
      events.push({ kind: "note", noteId: id, topicId: leaf.id });
    }
    const report = applyDelta(layout, events, vectors);
    expect(report.respread).toContain(leaf.id);
    const after = ids.map((id) => layout.notes.get(id)!);
    expect(
      spearman(
        xs,
        after.map((note) => note.x)
      )
    ).toBeGreaterThan(0.99);
    expect(
      spearman(
        ys,
        after.map((note) => note.y)
      )
    ).toBeGreaterThan(0.99);
    expect(nestingProblems(layout)).toEqual([]);
  });

  it("re-places with rho = 1 on a cell that did not change", () => {
    const { layout, vectors } = build();
    const leaf = leafWithNotes(layout, 8);
    const ids = [...leaf.directNotes];
    const xs = ids.map((id) => layout.notes.get(id)!.x);
    const ys = ids.map((id) => layout.notes.get(id)!.y);
    leaf.notesAtPlacement = 1; // force the 1.5 x rule on an unchanged cell
    applyDelta(layout, [], vectors);
    expect(
      spearman(
        xs,
        ids.map((id) => layout.notes.get(id)!.x)
      )
    ).toBe(1);
    expect(
      spearman(
        ys,
        ids.map((id) => layout.notes.get(id)!.y)
      )
    ).toBe(1);
  });

  it("puts a new leaf's territory inside its parent's", () => {
    const { layout, vectors, lib } = build();
    const parent = [...layout.topics.values()].find((topic) => depthOf(layout, topic.id) === 2)!;
    const noteIds = [0, 1, 2, 3].map(
      (k) => `ffffffff-0000-0000-0002-${k.toString().padStart(12, "0")}`
    );
    for (const id of noteIds) lib.vectors.set(id, Float32Array.from(seededUnitVector(id, lib.dim)));
    const outside = [...layout.notes.values()].filter(
      (note) => !subtreeIds(layout, parent.id).has(note.topicId)
    );
    const outsideBefore = new Map(
      outside.map((note) => [note.id, [note.x, note.y]] as [string, [number, number]])
    );
    const sitesBefore = new Map(
      parent.partition.cells.map((cell) => [cell.key, [cell.x, cell.y, cell.w]] as const)
    );
    const report = applyDelta(
      layout,
      [
        {
          kind: "topic",
          topicId: "ffffffff-0000-0000-0002-000000000000",
          parentId: parent.id,
          title: "new",
          noteIds
        }
      ],
      vectors
    );
    expect(report.log.created.has("ffffffff-0000-0000-0002-000000000000")).toBe(true);
    // §2.2: the siblings' sites stay fixed; only the weights adapt (and the new cell is added).
    const after = layout.topics.get(parent.id)!.partition.cells;
    expect(after.map((c) => c.key)).toContain("t:ffffffff-0000-0000-0002-000000000000");
    let weightsChanged = 0;
    for (const cell of after) {
      const old = sitesBefore.get(cell.key);
      if (!old) continue;
      expect([cell.x, cell.y]).toEqual([old[0], old[1]]);
      if (cell.w !== old[2]) weightsChanged += 1;
    }
    expect(weightsChanged).toBeGreaterThan(0);
    expect(nestingProblems(layout)).toEqual([]);
    // Nothing outside the parent moves unless the rebalance re-adapted an ancestor.
    if (report.rebalancedDiagrams.every((id) => subtreeIds(layout, parent.id).has(id)))
      expect(movedNotes(outsideBefore, layout)).toEqual([]);
  });

  it("splits a leaf without moving any note outside the old 'notas diretas' cell", () => {
    const { layout, vectors } = build();
    const leaf = leafWithNotes(layout, 10);
    const others = new Map([...positions(layout)].filter(([id]) => !leaf.directNotes.includes(id)));
    const half = Math.floor(leaf.directNotes.length / 3);
    const event: DeltaEvent = {
      kind: "split",
      topicId: leaf.id,
      children: [
        {
          id: "ffffffff-0000-0000-0003-000000000001",
          title: "a",
          noteIds: leaf.directNotes.slice(0, half)
        },
        {
          id: "ffffffff-0000-0000-0003-000000000002",
          title: "b",
          noteIds: leaf.directNotes.slice(half, 2 * half)
        }
      ]
    };
    const oldCell = leaf.notesPolygon!;
    const tolerance = 1e-9 * mapDiameter(layout);
    const touched = cloneLayout(layout);
    const report = applyDelta(touched, [event], vectors);
    // Without a rebalance elsewhere, nothing outside moves.
    if (report.rebalancedDiagrams.length === 0) expect(movedNotes(others, touched)).toEqual([]);
    for (const child of event.children) {
      const topic = touched.topics.get(child.id)!;
      expect(polygonInside(topic.polygon, oldCell, tolerance)).toBe(true);
    }
    expect(nestingProblems(touched)).toEqual([]);
  });

  const scopeChecks = (
    layout: AtlasLayout,
    scope: string,
    run: (copy: AtlasLayout) => ReturnType<typeof applyDelta>
  ) => {
    const outsideIds = new Set(
      [...layout.notes.values()]
        .filter((note) => !subtreeIds(layout, scope).has(note.topicId))
        .map((n) => n.id)
    );
    const before = new Map([...positions(layout)].filter(([id]) => outsideIds.has(id)));
    const copy = cloneLayout(layout);
    const report = run(copy);
    expect(nestingProblems(copy)).toEqual([]);
    if (report.rebalancedDiagrams.every((id) => subtreeIds(layout, scope).has(id)))
      expect(movedNotes(before, copy)).toEqual([]);
    return { copy, report };
  };

  it("merges two sibling leaves inside their parent", () => {
    const { layout, vectors } = build();
    const parent = [...layout.topics.values()].find((topic) => depthOf(layout, topic.id) === 2)!;
    const leaves = [...layout.topics.values()]
      .filter((topic) => topic.parentId === parent.id)
      .map((t) => t.id)
      .sort();
    const kept = [...layout.topics.get(leaves[0]!)!.directNotes];
    const retired = [...layout.topics.get(leaves[1]!)!.directNotes];
    const { copy } = scopeChecks(layout, parent.id, (c) =>
      applyDelta(c, [{ kind: "merge", keepId: leaves[0]!, retireId: leaves[1]! }], vectors)
    );
    expect(copy.topics.has(leaves[1]!)).toBe(false);
    // Every note of both leaves now belongs to the kept leaf, and to nothing else.
    expect([...copy.topics.get(leaves[0]!)!.directNotes].sort()).toEqual(
      [...kept, ...retired].sort()
    );
    for (const id of [...kept, ...retired]) expect(copy.notes.get(id)!.topicId).toBe(leaves[0]);
  });

  it("dissolves a topic into its parent", () => {
    const { layout, vectors } = build();
    const middle = [...layout.topics.values()].find((topic) => depthOf(layout, topic.id) === 2)!;
    const area = middle.parentId!;
    const children = [...layout.topics.values()]
      .filter((t) => t.parentId === middle.id)
      .map((t) => t.id);
    const middleNotes = [...middle.directNotes];
    const areaNotes = [...layout.topics.get(area)!.directNotes];
    const { copy } = scopeChecks(layout, area, (c) =>
      applyDelta(c, [{ kind: "dissolve", topicId: middle.id }], vectors)
    );
    // The dissolved topic's children and direct notes now belong to its parent.
    expect(copy.topics.has(middle.id)).toBe(false);
    for (const child of children) expect(copy.topics.get(child)!.parentId).toBe(area);
    expect([...copy.topics.get(area)!.directNotes].sort()).toEqual(
      [...areaNotes, ...middleNotes].sort()
    );
    for (const id of middleNotes) expect(copy.notes.get(id)!.topicId).toBe(area);
  });

  it("pushes three siblings down under a new intermediate", () => {
    const { layout, vectors } = build();
    const area = [...layout.topics.values()].find((topic) => depthOf(layout, topic.id) === 1)!;
    const children = [...layout.topics.values()]
      .filter((topic) => topic.parentId === area.id)
      .map((t) => t.id)
      .sort();
    const { copy } = scopeChecks(layout, area.id, (c) =>
      applyDelta(
        c,
        [
          {
            kind: "push-down",
            parentId: area.id,
            newId: "ffffffff-0000-0000-0004-000000000001",
            title: "mid",
            childIds: children.slice(0, 3)
          }
        ],
        vectors
      )
    );
    expect(copy.topics.get(children[0]!)!.parentId).toBe("ffffffff-0000-0000-0004-000000000001");
  });

  it("re-parents a subtree from one area to another, keeping its inside's order", () => {
    const { layout, vectors } = build();
    const areas = [...layout.topics.values()]
      .filter((topic) => depthOf(layout, topic.id) === 1)
      .map((t) => t.id)
      .sort();
    const moving = [...layout.topics.values()]
      .filter((topic) => topic.parentId === areas[0])
      .map((t) => t.id)
      .sort()[0]!;
    const inside = [...subtreeIds(layout, moving)].flatMap(
      (id) => layout.topics.get(id)!.directNotes
    );
    const xs = inside.map((id) => layout.notes.get(id)!.x);
    const copy = cloneLayout(layout);
    const report = applyDelta(
      copy,
      [{ kind: "reparent", topicId: moving, newParentId: areas[1]! }],
      vectors
    );
    expect(nestingProblems(copy)).toEqual([]);
    expect(copy.topics.get(moving)!.parentId).toBe(areas[1]);
    expect(report.log.reparented.has(moving)).toBe(true);
    // Untouched areas (neither source nor target) keep their notes when the root was not rebalanced.
    const untouched = new Set([...areas.slice(2)].flatMap((id) => [...subtreeIds(layout, id)]));
    if (!report.rebalancedDiagrams.includes(layout.rootId)) {
      for (const note of layout.notes.values())
        if (untouched.has(note.topicId))
          expect([copy.notes.get(note.id)!.x, copy.notes.get(note.id)!.y]).toEqual([
            note.x,
            note.y
          ]);
    }
    expect(
      spearman(
        xs,
        inside.map((id) => copy.notes.get(id)!.x)
      )
    ).toBeGreaterThan(0.9);
  });

  it("handles a collapse, a sideways split, a retire with redirect, a new Area and a rename", () => {
    const { layout, vectors, lib } = build();
    const areas = [...layout.topics.values()]
      .filter((topic) => depthOf(layout, topic.id) === 1)
      .map((t) => t.id)
      .sort();
    const subs = [...layout.topics.values()]
      .filter((topic) => topic.parentId === areas[0])
      .map((t) => t.id)
      .sort();
    const leaves = [...layout.topics.values()]
      .filter((topic) => topic.parentId === subs[0])
      .map((t) => t.id)
      .sort();
    const areaNotes = [0, 1, 2].map(
      (k) => `ffffffff-0000-0000-0005-${k.toString().padStart(12, "0")}`
    );
    for (const id of areaNotes)
      lib.vectors.set(id, Float32Array.from(seededUnitVector(id, lib.dim)));
    const copy = cloneLayout(layout);
    const leafNotes = copy.topics.get(leaves[1]!)!.directNotes;
    applyDelta(copy, [{ kind: "retire", topicId: leaves[2]!, redirectTo: leaves[0]! }], vectors);
    applyDelta(
      copy,
      [
        {
          kind: "sideways-split",
          topicId: leaves[1]!,
          siblings: [
            {
              id: "ffffffff-0000-0000-0005-0000000000a1",
              title: "side",
              noteIds: leafNotes.slice(0, 3),
              childIds: []
            }
          ]
        }
      ],
      vectors
    );
    applyDelta(
      copy,
      [
        {
          kind: "area",
          topicId: "ffffffff-0000-0000-0005-0000000000b1",
          title: "new area",
          noteIds: areaNotes
        }
      ],
      vectors
    );
    applyDelta(
      copy,
      [
        {
          kind: "push-down",
          parentId: subs[1]!,
          newId: "ffffffff-0000-0000-0005-0000000000c1",
          title: "only",
          childIds: [
            [...copy.topics.values()]
              .filter((t) => t.parentId === subs[1])
              .map((t) => t.id)
              .sort()[0]!
          ]
        }
      ],
      vectors
    );
    applyDelta(
      copy,
      [{ kind: "collapse", topicId: "ffffffff-0000-0000-0005-0000000000c1" }],
      vectors
    );
    const geometry = (l: AtlasLayout) =>
      JSON.stringify({
        topics: [...l.topics.values()]
          .sort((a, b) => (a.id < b.id ? -1 : 1))
          .map((t) => ({
            id: t.id,
            polygon: [...t.polygon],
            notes: t.notesPolygon ? [...t.notesPolygon] : null,
            cells: t.partition.cells.map((c) => [c.key, c.x, c.y, c.w, [...c.polygon]])
          })),
        notes: [...l.notes.values()]
          .sort((a, b) => (a.id < b.id ? -1 : 1))
          .map((n) => [n.id, n.x, n.y])
      });
    const before = geometry(copy);
    const renameReport = applyDelta(
      copy,
      [{ kind: "rename", topicId: areas[0]!, title: "renamed" }],
      vectors
    );
    expect(nestingProblems(copy)).toEqual([]);
    expect(copy.topics.has(leaves[2]!)).toBe(false);
    expect(copy.topics.get(areas[0]!)!.title).toBe("renamed");
    // A rename re-lays nothing out: every polygon, site, weight and note position is unchanged.
    expect(geometry(copy)).toBe(before);
    expect(renameReport.log.touched.size).toBe(0);
    expect(renameReport.rebalancedDiagrams).toEqual([]);
  });

  it("brings a 40 % share error under 1 % with the rebalance", () => {
    const { layout } = build();
    const areaTopic = [...layout.topics.values()].find((topic) => depthOf(layout, topic.id) === 1)!;
    const sub = [...layout.topics.values()]
      .filter((topic) => topic.parentId === areaTopic.id)
      .sort((a, b) => (a.id < b.id ? -1 : 1))[0]!;
    const leaf = [...layout.topics.values()]
      .filter((topic) => topic.parentId === sub.id)
      .sort((a, b) => (a.id < b.id ? -1 : 1))[0]!;
    // Plant the error: the sub-topic's diagram adapted to targets that give the leaf 40 % more area
    // than its note share (the other cells shrink in proportion).
    const share = () => polygonArea(leaf.polygon) / polygonArea(sub.polygon);
    const counts = subtreeCounts(treeOf(layout));
    const honest = targetsOf(sub.partition.cells, sub.partition.region, counts, layout);
    const index = sub.partition.cells.findIndex((c) => c.key === `t:${leaf.id}`);
    const area = polygonArea(sub.partition.region);
    const noteShare = (honest[index] as number) / area;
    const planted = Float64Array.from(honest);
    planted[index] = 1.4 * noteShare * area;
    const rest = area - (planted[index] as number);
    const restHonest = area - (honest[index] as number);
    for (let i = 0; i < planted.length; i += 1)
      if (i !== index) planted[i] = ((honest[i] as number) * rest) / restHonest;
    adaptAndFollow(layout, sub.partition, planted, 60, false, null);
    expect(share() / noteShare - 1).toBeGreaterThan(0.25);
    const log = newTouchLog();
    const result = rebalance(layout, log);
    expect(result.diagrams).toContain(sub.id);
    expect(Math.abs(share() / noteShare - 1)).toBeLessThan(0.01);
  });

  it("round-trips the stored layout and applies a delta identically twice", () => {
    const { layout, vectors, lib } = build();
    const bytes = serializeLayout(layout, { dataset: "planted", step: 0 });
    const { layout: back, meta } = deserializeLayout(bytes);
    expect(meta).toEqual({ dataset: "planted", step: 0 });
    expect(serializeLayout(back, { dataset: "planted", step: 0 }).equals(bytes)).toBe(true);
    const leaf = leafWithNotes(layout, 6);
    const id = "ffffffff-0000-0000-0006-000000000001";
    lib.vectors.set(id, Float32Array.from(seededUnitVector(id, lib.dim)));
    const once = deserializeLayout(bytes).layout;
    const twice = deserializeLayout(bytes).layout;
    applyDelta(once, [{ kind: "note", noteId: id, topicId: leaf.id }], vectors);
    applyDelta(twice, [{ kind: "note", noteId: id, topicId: leaf.id }], vectors);
    expect(layoutSha256(once)).toBe(layoutSha256(twice));
  });
});

describe("relief", () => {
  it("raises a tight topic above a loose one", () => {
    const dim = 16;
    const topics = [
      { id: "r", parentId: null, title: "root" },
      { id: "tight", parentId: "r", title: "tight" },
      { id: "loose", parentId: "r", title: "loose" }
    ];
    const notes: { id: string; topicId: string }[] = [];
    const vectors = new Map<string, Float32Array>();
    const base = seededUnitVector("base", dim);
    for (let k = 0; k < 20; k += 1) {
      const t = `t${k.toString().padStart(2, "0")}`;
      const l = `l${k.toString().padStart(2, "0")}`;
      notes.push({ id: t, topicId: "tight" }, { id: l, topicId: "loose" });
      const noise = seededUnitVector(t, dim);
      vectors.set(
        t,
        Float32Array.from(base, (v, d) => v + 0.05 * (noise[d] as number))
      );
      vectors.set(l, Float32Array.from(seededUnitVector(l, dim)));
    }
    for (const [id, v] of vectors) {
      const norm = Math.hypot(...v);
      vectors.set(
        id,
        v.map((x) => x / norm)
      );
    }
    const source = mapVectorSource(dim, vectors);
    const { layout } = fullLayout(topics, notes, source);
    const field = reliefField(layout, heightVariable(layout, source));
    const peak = (topic: string) =>
      Math.max(
        ...layout.topics
          .get(topic)!
          .directNotes.map((id) =>
            heightAt(field, layout.notes.get(id)!.x, layout.notes.get(id)!.y)
          )
      );
    expect(peak("tight")).toBeGreaterThan(peak("loose"));
    expect(field.fieldCv).toBeGreaterThan(0);
  });
});

describe("labels", () => {
  it("orders areas first, then depth, weight and id, and keeps a label shown at closer zooms", () => {
    const order = labelPriority([
      { id: "b", depth: 2, weight: 9 },
      { id: "a", depth: 1, weight: 1 },
      { id: "c", depth: 2, weight: 9 },
      { id: "d", depth: 3, weight: 99 }
    ]).map((c) => c.id);
    expect(order).toEqual(["a", "b", "c", "d"]);
    const first = placeLabels(
      [
        { id: "a", x: 0, y: 0, width: 10, height: 10 },
        { id: "b", x: 5, y: 5, width: 10, height: 10 }
      ],
      1
    );
    expect(first.shown).toEqual(["a"]);
    const closer = placeLabels(
      [
        { id: "b", x: 5, y: 5, width: 10, height: 10 },
        { id: "a", x: 0, y: 0, width: 10, height: 10 }
      ],
      2,
      first.firstShown
    );
    expect(closer.shown).toEqual(["a"]);
  });
});
