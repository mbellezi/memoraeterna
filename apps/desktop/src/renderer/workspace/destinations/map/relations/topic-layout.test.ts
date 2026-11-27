import { describe, expect, it } from "vitest";

import { branchConfig } from "./branch-config";
import {
  fitTopicDiscs,
  gatherNotes,
  layoutTopics,
  spreadInDisc,
  unitDisc,
  type TopicInput,
  type TopicLink
} from "./topic-layout";

/** A seeded generator, so the same topics come out on every machine. */
function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function topics(seed: number): { topics: TopicInput[]; links: TopicLink[] } {
  const next = random(seed);
  const count = 2 + Math.floor(next() * 11);
  const list = Array.from({ length: count }, (_, index) => ({
    id: `t${String(index).padStart(2, "0")}`,
    notes: 1 + Math.floor(next() ** 2 * 120)
  }));
  const links: TopicLink[] = [];
  for (let a = 0; a < count; a += 1)
    for (let b = a + 1; b < count; b += 1)
      if (next() < 0.55)
        links.push({ a: list[a]!.id, b: list[b]!.id, weight: 1 + Math.floor(next() * 60) });
  return { topics: list, links };
}

const options = {
  maxShare: branchConfig.disc.maxShare,
  minPx: branchConfig.disc.minPx,
  pad: branchConfig.topicsPadding
};
const frames = [
  { width: 892, height: 500 },
  { width: 544, height: 570 },
  { width: 1200, height: 700 }
];

describe("the topic layout (A2, B1)", () => {
  it("gives each topic a disc whose area is by its notes, none touching another", () => {
    for (let seed = 1; seed <= 80; seed += 1) {
      const { topics: list, links } = topics(seed);
      const discs = layoutTopics(list, links);
      expect(discs).toHaveLength(list.length);
      // The property, not the formula: a disc's area follows its notes. Never smaller for more notes,
      // and where two discs are both above the smallest size, their areas are in their notes' ratio.
      const notesOf = (id: string) => list.find((topic) => topic.id === id)!.notes;
      for (const one of discs)
        for (const other of discs) {
          if (notesOf(one.id) > notesOf(other.id))
            expect(one.r, `seed ${seed} ${one.id} vs ${other.id}`).toBeGreaterThanOrEqual(other.r);
          if (one.r > unitDisc.min + 1e-9 && other.r > unitDisc.min + 1e-9)
            expect(
              (one.r * one.r) / (other.r * other.r),
              `seed ${seed} ${one.id} vs ${other.id}`
            ).toBeCloseTo(notesOf(one.id) / notesOf(other.id), 6);
        }
      for (const disc of discs) {
        expect(disc.r).toBeGreaterThanOrEqual(unitDisc.min - 1e-9);
        expect(disc.r).toBeLessThanOrEqual(unitDisc.max + 1e-9);
      }
      for (let i = 0; i < discs.length; i += 1)
        for (let j = i + 1; j < discs.length; j += 1) {
          const gap =
            Math.hypot(discs[i]!.x - discs[j]!.x, discs[i]!.y - discs[j]!.y) -
            discs[i]!.r -
            discs[j]!.r;
          expect(gap, `seed ${seed}: ${discs[i]!.id} and ${discs[j]!.id}`).toBeGreaterThan(0);
        }
    }
  });

  it("is the same layout for the same data, whatever the order (the seed is the data, never the frame)", () => {
    for (let seed = 1; seed <= 20; seed += 1) {
      const { topics: list, links } = topics(seed);
      const first = layoutTopics(list, links);
      expect(layoutTopics([...list].reverse(), [...links].reverse())).toEqual(first);
      expect(layoutTopics(list, links)).toEqual(first);
    }
  });

  it("draws linked topics nearer than unlinked ones", () => {
    const ids = ["a", "b", "c", "d", "e", "f", "g", "h"];
    const list: TopicInput[] = ids.map((id) => ({ id, notes: 20 }));
    const discs = layoutTopics(list, [
      { a: "a", b: "b", weight: 80 },
      { a: "c", b: "d", weight: 80 }
    ]);
    const at = (id: string) => discs.find((disc) => disc.id === id)!;
    const gap = (x: string, y: string) => Math.hypot(at(x).x - at(y).x, at(x).y - at(y).y);
    const unlinked = ids
      .filter((id) => id !== "a" && id !== "b")
      .flatMap((id) => [gap("a", id), gap("b", id)]);
    const mean = unlinked.reduce((sum, value) => sum + value, 0) / unlinked.length;
    expect(gap("a", "b")).toBeLessThan(mean);
    expect(gap("c", "d")).toBeLessThan(mean);
  });

  it("fits any layout to any frame: at least 70 % of the limiting dimension, inside the frame, no overlap", () => {
    for (let seed = 1; seed <= 60; seed += 1) {
      const { topics: list, links } = topics(seed);
      const units = layoutTopics(list, links);
      for (const frame of frames) {
        const fitted = fitTopicDiscs(units, frame, options);
        let x0 = Infinity;
        let x1 = -Infinity;
        let y0 = Infinity;
        let y1 = -Infinity;
        for (const disc of fitted) {
          x0 = Math.min(x0, disc.x - disc.r);
          x1 = Math.max(x1, disc.x + disc.r);
          y0 = Math.min(y0, disc.y - disc.r);
          y1 = Math.max(y1, disc.y + disc.r);
          expect(disc.r).toBeGreaterThanOrEqual(options.minPx - 1e-6);
        }
        const where = `seed ${seed} ${frame.width}x${frame.height}`;
        expect(x0, where).toBeGreaterThanOrEqual(options.pad - 1);
        expect(x1, where).toBeLessThanOrEqual(frame.width - options.pad + 1);
        expect(y0, where).toBeGreaterThanOrEqual(options.pad - 1);
        expect(y1, where).toBeLessThanOrEqual(frame.height - options.pad + 1);
        const share = Math.max((x1 - x0) / frame.width, (y1 - y0) / frame.height);
        expect(share, where).toBeGreaterThanOrEqual(branchConfig.fitShare);
        for (let i = 0; i < fitted.length; i += 1)
          for (let j = i + 1; j < fitted.length; j += 1)
            expect(
              Math.hypot(fitted[i]!.x - fitted[j]!.x, fitted[i]!.y - fitted[j]!.y) -
                fitted[i]!.r -
                fitted[j]!.r,
              where
            ).toBeGreaterThan(-0.5);
      }
    }
  });

  it("puts one topic in the middle of the frame and draws none where there are none", () => {
    expect(fitTopicDiscs([], frames[0]!, options)).toEqual([]);
    const [only] = fitTopicDiscs(layoutTopics([{ id: "a", notes: 9 }], []), frames[0]!, options);
    expect([only!.x, only!.y]).toEqual([frames[0]!.width / 2, frames[0]!.height / 2]);
  });
});

describe("the notes gathered into their topics' discs (B1)", () => {
  const list: TopicInput[] = [
    { id: "a", notes: 30 },
    { id: "b", notes: 10 }
  ];
  const discs = layoutTopics(list, [{ a: "a", b: "b", weight: 5 }]);
  const ids = Array.from({ length: 41 }, (_, index) => `n${index}`);
  const groupOf = (id: string) => {
    const index = Number(id.slice(1));
    return index < 30 ? "a" : index < 40 ? "b" : null;
  };
  // The physics' own arrangement: everything mixed in one cloud.
  const next = random(9);
  const mixed = Array.from({ length: ids.length * 2 }, () => (next() - 0.5) * 400);
  const unit = 300;
  const gathered = gatherNotes({ ids, groupOf, positions: mixed, discs, unit });

  it("keeps each topic's notes inside its disc, so the notes of one topic form one visible group", () => {
    ids.forEach((id, index) => {
      const own = discs.find((disc) => disc.id === groupOf(id));
      if (!own) return;
      const to = (disc: { x: number; y: number }) =>
        Math.hypot(gathered[index * 2]! - disc.x * unit, gathered[index * 2 + 1]! - disc.y * unit);
      expect(to(own), id).toBeLessThanOrEqual(own.r * unit);
      const other = discs.find((disc) => disc.id !== own.id)!;
      expect(to(own), id).toBeLessThan(to(other));
    });
  });

  it("puts a note with no topic outside every disc, and gives the same answer twice", () => {
    const loose = [gathered[40 * 2]!, gathered[40 * 2 + 1]!];
    for (const disc of discs)
      expect(Math.hypot(loose[0]! - disc.x * unit, loose[1]! - disc.y * unit)).toBeGreaterThan(
        disc.r * unit
      );
    expect(gatherNotes({ ids, groupOf, positions: mixed, discs, unit })).toEqual(gathered);
  });
});

describe("a dense topic's notes, spread inside its disc (T233 round 3)", () => {
  // 27 notes the physics put almost on one spot, four of them exactly on another's place.
  const crowd = () => {
    const next = random(27);
    const out = new Float32Array(27 * 2);
    for (let index = 0; index < 27; index += 1) {
      out[index * 2] = index % 7 === 0 ? 0 : (next() - 0.5) * 4;
      out[index * 2 + 1] = index % 7 === 0 ? 0 : (next() - 0.5) * 4;
    }
    return out;
  };
  const indices = Array.from({ length: 27 }, (_, index) => index);
  const nearest = (out: Float32Array) => {
    let least = Infinity;
    for (const a of indices)
      for (const b of indices)
        if (a < b)
          least = Math.min(
            least,
            Math.hypot(out[a * 2]! - out[b * 2]!, out[a * 2 + 1]! - out[b * 2 + 1]!)
          );
    return least;
  };

  it("parts every pair to most of an even share of the disc and keeps every note inside it", () => {
    const out = crowd();
    spreadInDisc(out, indices, 0, 0, 100);
    expect(nearest(out)).toBeGreaterThan(((1.55 * 100) / Math.sqrt(27)) * 0.6);
    for (const index of indices)
      expect(Math.hypot(out[index * 2]!, out[index * 2 + 1]!)).toBeLessThanOrEqual(100 + 1e-3);
  });

  it("gives the same picture twice: no random jitter", () => {
    const first = crowd();
    const second = crowd();
    spreadInDisc(first, indices, 0, 0, 100);
    spreadInDisc(second, indices, 0, 0, 100);
    expect(Array.from(first)).toEqual(Array.from(second));
  });
});
