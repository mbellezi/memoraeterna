import { describe, expect, it } from "vitest";

import { readThemeTokens } from "./colour.js";
import { directions, fitCells, gosperCells, hexDistance, transform } from "./curve.js";
import { fixtureSnapshot } from "./fixture.js";
import { tokensPath } from "./bars.js";
import { LiveMap, apportion, layoutEdition } from "./layout.js";
import {
  bisectionOrderFor,
  fullLayout,
  layoutFile,
  randomOrderFor,
  sha256,
  shuffledSnapshot,
  today
} from "./library.js";
import { locality } from "./locality.js";
import { bisectionOrder } from "./order.js";
import { renderLevel1 } from "./render.js";
import { TreeState, structureOf } from "./tree.js";
import { arrivals, quarters, reconstruct, runTrial } from "./trial.js";

const adjacent = (cells: Int32Array, i: number) => {
  const dq = cells[(i + 1) * 2]! - cells[i * 2]!;
  const dr = cells[(i + 1) * 2 + 1]! - cells[i * 2 + 1]!;
  return directions.some(([q, r]) => q === dq && r === dr);
};

describe("the Gosper curve", () => {
  it("walks adjacent, distinct cells", () => {
    const cells = gosperCells(7 ** 4 + 1);
    const seen = new Set<string>();
    for (let i = 0; i < cells.length / 2; i += 1) {
      seen.add(`${cells[i * 2]},${cells[i * 2 + 1]}`);
      if (i + 1 < cells.length / 2) expect(adjacent(cells, i)).toBe(true);
    }
    expect(seen.size).toBe(7 ** 4 + 1);
  });

  it("is a prefix of every deeper level", () => {
    const short = gosperCells(300);
    const long = gosperCells(7 ** 5);
    expect([...long.subarray(0, short.length)]).toEqual([...short]);
  });

  it("keeps hex distances under the 12 symmetries", () => {
    for (let o = 0; o < 12; o += 1) {
      const [q1, r1] = transform(3, -1, o);
      const [q2, r2] = transform(-2, 4, o);
      expect(hexDistance(q1, r1, q2, r2)).toBe(hexDistance(3, -1, -2, 4));
    }
  });

  it("fits the largest pitch, ties to the lower orientation", () => {
    const cells = gosperCells(500);
    const fit = fitCells(cells, { x0: 0, y0: 0, x1: 800, y1: 600 });
    for (let o = 0; o < 12; o += 1)
      expect(fitCells(cells, { x0: 0, y0: 0, x1: 800, y1: 600 }, o).pitch).toBeLessThanOrEqual(
        fit.pitch
      );
  });
});

describe("the in-topic order", () => {
  it("does not depend on the input order and separates clusters", () => {
    const vectors = Float32Array.from([1, 0, 0.99, 0.1, 0, 1, 0.1, 0.99, 0.98, 0.05, 0.05, 0.98]);
    const ids = ["n1", "n2", "n3", "n4", "n5", "n6"];
    const rows = [0, 1, 2, 3, 4, 5];
    const a = bisectionOrder({ ids, rows, vectors, dim: 2 });
    const b = bisectionOrder({
      ids: [...ids].reverse(),
      rows: [...rows].reverse(),
      vectors,
      dim: 2
    });
    expect(b).toEqual(a);
    const xs = new Set(["n1", "n2", "n5"]);
    const firstHalf = new Set(a.slice(0, 3));
    expect(
      [...firstHalf].every((id) => xs.has(id)) || [...firstHalf].every((id) => !xs.has(id))
    ).toBe(true);
  });
});

describe("the edition layout", () => {
  it("is byte-identical on two runs and with shuffled rows", () => {
    const { snapshot, vectors } = fixtureSnapshot();
    const run = (s = snapshot) => {
      const t = today(s);
      const e = fullLayout(t, bisectionOrderFor(s, vectors), 0);
      return layoutFile(e, 0, {});
    };
    expect(sha256(run())).toBe(sha256(run()));
    expect(sha256(run(shuffledSnapshot(snapshot, 3)))).toBe(sha256(run()));
  });

  it("renders the same SVG twice and names every area", () => {
    const { snapshot, vectors } = fixtureSnapshot();
    const tokens = readThemeTokens(tokensPath);
    const draw = () => {
      const t = today(snapshot);
      const e = fullLayout(t, bisectionOrderFor(snapshot, vectors), 0);
      return renderLevel1(
        {
          name: "fixture",
          structure: t.structure,
          titles: t.titles,
          edition: e,
          orientation: null,
          newNotes: new Set(),
          hatched: false
        },
        tokens
      );
    };
    const a = draw();
    const b = draw();
    expect(sha256(a.svg.dark)).toBe(sha256(b.svg.dark));
    expect(sha256(a.svg.light)).toBe(sha256(b.svg.light));
    expect(a.check.named).toBe(a.check.areas);
    expect(a.check.labelOverlaps).toBe(0);
  });

  it("apportions reserved cells by largest remainder", () => {
    expect(apportion([10, 5, 5, 0], 3)).toEqual([1, 1, 1, 0]);
    expect(apportion([10, 5, 5, 0], 4)).toEqual([2, 1, 1, 0]);
    expect(apportion([1, 1, 1], 2)).toEqual([1, 1, 0]);
    expect(apportion([4, 0], 0)).toEqual([0, 0]);
  });

  it("puts reserved cells at each topic's end, in its block", () => {
    const { snapshot, vectors } = fixtureSnapshot();
    const t = today(snapshot);
    const e = layoutEdition(t.structure, t.byTopic, bisectionOrderFor(snapshot, vectors), 0.1);
    expect(e.reserved).toBe(Math.floor(0.1 * 40));
    for (const block of e.blocks) {
      const cells = e.cellNote.slice(block.start, block.end);
      const firstFree = cells.indexOf(null);
      if (firstFree >= 0) expect(cells.slice(firstFree).every((c) => c === null)).toBe(true);
    }
  });
});

describe("the update in place", () => {
  it("keeps every note that still qualifies and makes a new edition only when a block is full", () => {
    const { snapshot, vectors } = fixtureSnapshot();
    const order = bisectionOrderFor(snapshot, vectors);
    const rec = reconstruct(snapshot);
    const state = rec.s0.clone();
    const map = LiveMap.create(state, () => true, order, 0.1);
    const before = new Map(map.edition.noteCell);
    // The move of generation 4 only: a1 → a2 (both under area alfa, a2 has a reserved cell).
    for (const e of rec.laterEvents.filter((x) => x.generation === 4)) state.apply(e);
    const result = map.update(state, () => true);
    expect(result.newEdition).toBe(false);
    let kept = 0;
    for (const [id, cell] of before) if (map.edition.noteCell.get(id) === cell) kept += 1;
    expect(kept).toBe(before.size - 1);
  });

  it("without reserved cells, a note that needs a cell makes a new edition", () => {
    const { snapshot, vectors } = fixtureSnapshot();
    const order = bisectionOrderFor(snapshot, vectors);
    const rec = reconstruct(snapshot);
    const state = rec.s0.clone();
    const map = LiveMap.create(state, () => true, order, 0);
    for (const e of rec.laterEvents.filter((x) => x.generation === 3)) state.apply(e);
    expect(map.update(state, () => true).newEdition).toBe(true);
    expect(map.editions).toBe(1);
  });
});

describe("the trial", () => {
  it("rebuilds S0 from the history and replays it back to today", () => {
    const { snapshot } = fixtureSnapshot();
    const rec = reconstruct(snapshot);
    expect(rec.revertMismatches).toBe(0);
    expect(rec.forwardMismatches).toBe(0);
    expect(rec.roundTrip).toBe(true);
    expect(structureOf(rec.s0).order).not.toContain(snapshot.topics[6]!.id);
    expect(rec.s0.primaries().size).toBe(36);
  });

  it("takes whole source groups within the cap until the target", () => {
    const { snapshot } = fixtureSnapshot();
    const h = arrivals(snapshot, new Set(snapshot.notes.map((n) => n.id)));
    expect(h.target).toBe(Math.ceil(40 / 21));
    expect(h.notes).toBeGreaterThanOrEqual(h.target);
    expect(h.notes).toBeLessThanOrEqual(h.cap);
  });

  it("splits change-sets into four quarters", () => {
    expect(quarters(10)).toEqual([
      [0, 2],
      [2, 5],
      [5, 7],
      [7, 10]
    ]);
  });

  it("runs end to end deterministically", () => {
    const { snapshot, vectors } = fixtureSnapshot();
    const a = runTrial(snapshot, bisectionOrderFor(snapshot, vectors), 0.1);
    const b = runTrial(snapshot, bisectionOrderFor(snapshot, vectors), 0.1);
    expect(a).toEqual(b);
    expect(a.roundTrip).toBe(true);
    expect(a.endNotes).toBe(40);
  });
});

describe("locality", () => {
  it("counts occupied neighbours among the nearest", () => {
    const cellNote = ["a", "b", "c", null];
    const neighbours = new Map([
      ["a", new Set(["b"])],
      ["b", new Set(["a", "c"])],
      ["c", new Set<string>()]
    ]);
    const result = locality({ cellNote, neighbours });
    // Cells 0 and 2 of the curve are two apart: a sees b (1/1), b sees a and c (2/2), c sees b (0/1).
    expect(result.measured).toBe(3);
    expect(result.mean).toBeCloseTo((1 + 1 + 0) / 3, 10);
  });

  it("gives a random in-topic order its own stream per topic", () => {
    const order = randomOrderFor(1);
    expect(order("t1", ["a", "b", "c", "d"])).toEqual(order("t1", ["d", "c", "b", "a"]));
  });
});

describe("the tree state", () => {
  it("counts a mismatching event", () => {
    const { snapshot } = fixtureSnapshot();
    const state = TreeState.fromSnapshot(snapshot);
    state.revert({
      generation: 9,
      seq: 0,
      op: "item.move",
      topicId: null,
      itemId: snapshot.notes[5]!.id,
      before: { topicId: "x", rank: 0 },
      after: { topicId: "not-its-topic", rank: 0 }
    });
    expect(state.mismatches).toBeGreaterThan(0);
  });
});
