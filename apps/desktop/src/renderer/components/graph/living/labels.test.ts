import { describe, expect, it } from "vitest";

import type { MeasureText } from "../../viz/font-metrics";
import { noteFont } from "./names";
import {
  areaInside,
  areaNear,
  areaPlaceCost,
  areaSlotDirection,
  BoxGrid,
  boxesOverlap,
  fitLabel,
  LabelFader,
  LabelKind,
  LabelState,
  placeLabels,
  slotBox,
  slotOrder,
  type Box,
  type LabelCandidate
} from "./labels";
import { livingSceneConfig as config } from "./scene-config";

const note = (
  key: number,
  x: number,
  y: number,
  priority: number,
  extra: Partial<LabelCandidate> = {}
): LabelCandidate => ({
  key,
  kind: LabelKind.Note,
  x,
  y,
  r: 4,
  width: 80,
  height: 15,
  priority,
  eligible: true,
  scale: 1,
  forced: 0,
  slot: -1,
  shown: false,
  ...extra
});

const viewport = { width: 800, height: 600 };
const placement = (candidates: LabelCandidate[], obstacles: Box[] = [], budget = Infinity) =>
  placeLabels(
    candidates,
    candidates.length,
    viewport,
    obstacles,
    new BoxGrid(),
    { slot: new Int8Array(4), state: new Uint8Array(4) },
    budget
  );
const place = (candidates: LabelCandidate[], obstacles: Box[] = [], budget = Infinity) =>
  placement(candidates, obstacles, budget).slot;

const boxes = (candidates: LabelCandidate[], slots: Int8Array) =>
  candidates.flatMap((candidate, k) =>
    slots[k]! >= 0 ? [slotBox(candidate, slots[k]!, { x0: 0, y0: 0, x1: 0, y1: 0 })] : []
  );

function randomCandidates(seed: number, count: number): LabelCandidate[] {
  let state = seed;
  const random = () => (state = (state * 1664525 + 1013904223) >>> 0) / 4294967296;
  return Array.from({ length: count }, (_, k) =>
    note(k, 40 + random() * 720, 30 + random() * 540, random() * 10, { width: 30 + random() * 120 })
  );
}

describe("the living graph's name placement", () => {
  it("never overlaps two names, and keeps every name inside the view", () => {
    const candidates = randomCandidates(7, 300);
    const placed = boxes(candidates, place(candidates));
    expect(placed.length).toBeGreaterThan(20);
    for (const box of placed) {
      expect(box.x0).toBeGreaterThanOrEqual(0);
      expect(box.y1).toBeLessThanOrEqual(viewport.height);
    }
    for (let i = 0; i < placed.length; i += 1)
      for (let j = i + 1; j < placed.length; j += 1)
        expect(boxesOverlap(placed[i]!, placed[j]!)).toBe(false);
  });

  it("is deterministic", () => {
    expect(Array.from(place(randomCandidates(3, 200)))).toEqual(
      Array.from(place(randomCandidates(3, 200)))
    );
  });

  it("gives the room to the more important name, and a forced one wins over any rank", () => {
    const hub = note(1, 400, 300, 9);
    const leaf = note(2, 400, 300, 1);
    const slots = place([leaf, hub]);
    expect(slots[1]).toBe(0);
    expect(slots[0]).not.toBe(0);
    const chosen = note(3, 400, 300, 0.1, { forced: 2 });
    expect(place([hub, chosen])[1]).toBe(0);
  });

  it("keeps a shown name in its place unless a newcomer is clearly more important", () => {
    const shown = note(1, 400, 300, 5, { shown: true, slot: 0 });
    const others = [1, 2, 3].map((k) => note(10 + k, 400, 300, 6));
    // Every slot of the other names covers the one the shown name holds or another's.
    expect(place([shown, ...others])[0]).toBe(0);
    const stronger = note(20, 400, 300, 5 * config.labels.hysteresis + 1);
    expect(place([shown, stronger])[1]).toBe(0);
  });

  it("keeps a fading name's room from a weaker newcomer, and keeps names off the chosen ring", () => {
    const fading = note(1, 400, 300, 2, { shown: true, slot: 0, eligible: false });
    const newcomer = note(2, 400, 300, 3);
    const result = placement([fading, newcomer]);
    expect(result.state[0]).toBe(LabelState.Leaving);
    expect(result.slot[0]).toBe(0);
    expect(result.state[1]).toBe(LabelState.Placed);
    expect(
      boxesOverlap(
        slotBox(newcomer, result.slot[1]!, { x0: 0, y0: 0, x1: 0, y1: 0 }),
        slotBox(fading, 0, { x0: 0, y0: 0, x1: 0, y1: 0 }),
        config.labels.padding
      )
    ).toBe(false);
    const ring = { x0: 394, y0: 294, x1: 406, y1: 306 };
    const chosen = note(3, 400, 300, 5, { r: 8, forced: 2 });
    const [box] = boxes([chosen], place([chosen], [ring]));
    expect(box).toBeDefined();
    expect(boxesOverlap(box!, ring, config.labels.padding)).toBe(false);
  });

  it("drops a shown name at once when a stronger one needs its room: never drawn underneath", () => {
    // A wide area name lands on a shown note name: every slot of the note's is covered.
    const shown = note(1, 400, 300, 1, { shown: true, slot: 0 });
    const area: LabelCandidate = {
      ...note(2, 400, 305, 1000),
      kind: LabelKind.Area,
      r: 0,
      width: 300,
      height: 60
    };
    const result = placement([shown, area]);
    expect(result.state[1]).toBe(LabelState.Placed);
    expect(result.state[0]).toBe(LabelState.Dropped);
    // The same for a name that is only fading out.
    const leaving = note(3, 400, 300, 1, { shown: true, slot: 0, eligible: false });
    expect(placement([leaving, area]).state[0]).toBe(LabelState.Dropped);
  });

  it("names no more ranked notes than the budget allows, the forced ones beside them", () => {
    const candidates = [...randomCandidates(11, 200), note(999, 100, 100, 0, { forced: 1 })];
    const slots = place(candidates, [], 10);
    const ranked = candidates.filter((c, k) => c.forced === 0 && slots[k]! >= 0).length;
    expect(ranked).toBe(10);
    expect(slots[candidates.length - 1]).toBeGreaterThanOrEqual(0);
  });

  it("fades each name in and out at its own pace and keeps its slot while it fades", () => {
    const fader = new LabelFader(2);
    fader.step(0, 1, config.labels.fade / 2, false);
    expect(fader.alpha[0]).toBeCloseTo(0.5);
    expect(fader.step(0, 1, config.labels.fade, false)).toBe(false);
    expect(fader.alpha[0]).toBe(1);
    // Whole and placed again: it stays whole, frame after frame (no step back off its target).
    for (let k = 0; k < 3; k += 1) {
      expect(fader.step(0, 1, 16, false)).toBe(false);
      expect(fader.alpha[0]).toBe(1);
    }
    fader.step(0, -1, config.labels.fade / 4, false);
    expect(fader.slot[0]).toBe(1);
    fader.step(0, -1, config.labels.fade, false);
    expect(fader.slot[0]).toBe(-1);
  });
});

describe("a name cut to its width", () => {
  const measure: MeasureText = (text) => text.length * 6;

  it("keeps a short name whole and cuts a long one at a word with an ellipsis", () => {
    expect(fitLabel("Notas sobre o tempo", noteFont, 180, 1, measure).lines).toEqual([
      "Notas sobre o tempo"
    ]);
    const cut = fitLabel(
      "Uma leitura de a memória nos arquivos coloniais e outras histórias",
      noteFont,
      120,
      1,
      measure
    );
    expect(cut.lines).toHaveLength(1);
    expect(cut.lines[0]!.endsWith("…")).toBe(true);
    expect(cut.width).toBeLessThanOrEqual(120);
  });

  it("wraps a focus name on two lines", () => {
    const fitted = fitLabel(
      "Uma leitura de a memória nos arquivos coloniais",
      noteFont,
      150,
      2,
      measure
    );
    expect(fitted.lines).toHaveLength(2);
    for (const line of fitted.lines) expect(measure(line, noteFont)).toBeLessThanOrEqual(150);
  });

  it("names a neighbour on the side away from its relation, never back across it", () => {
    // The chosen note lies to the left: the neighbour's name stands to its right.
    const away = note(0, 400, 300, 1, { forced: 1, ax: 1, ay: 0 });
    const order = slotOrder(away, -1, []);
    expect(order[0]).toBe(1);
    expect(order).not.toContain(3);
    const slots = place([away]);
    const box = slotBox(away, slots[0]!, { x0: 0, y0: 0, x1: 0, y1: 0 });
    expect(box.x0).toBeGreaterThan(400);
    // Above-left of the chosen note: the name goes up and left, a diagonal when that fits best.
    const diagonal = note(1, 400, 300, 1, { forced: 1, ax: -Math.SQRT1_2, ay: -Math.SQRT1_2 });
    expect(slotOrder(diagonal, -1, [])[0]).toBe(6);
  });

  it("keeps clear of the soft room (the emphasised lines) unless it is the chosen note with no other place", () => {
    const candidate = note(0, 400, 300, 1, { forced: 1 });
    const line = { x0: 300, y0: 297, x1: 500, y1: 330 };
    const around = { x0: 300, y0: 250, x1: 500, y1: 350 };
    const run = (forced: number, soft: Box[]) =>
      placeLabels(
        [{ ...candidate, forced }],
        1,
        viewport,
        [],
        new BoxGrid(),
        { slot: new Int8Array(4), state: new Uint8Array(4) },
        Infinity,
        3,
        soft
      );
    // Below, right and left cross the line: it stands above it.
    const placed = run(1, [line]);
    const box = slotBox(candidate, placed.slot[0]!, { x0: 0, y0: 0, x1: 0, y1: 0 });
    expect(boxesOverlap(box, line)).toBe(false);
    // Every slot covered: a neighbour stays unnamed, the chosen note is named anyway.
    expect(run(1, [around]).state[0]).toBe(LabelState.Absent);
    expect(run(2, [around]).state[0]).toBe(LabelState.Placed);
  });
});

describe("a ramo's name's place on the plane (round 4)", () => {
  const none = { own: 0, foreign: 0, theirs: false };
  it("never stands nearer another ramo's body than its own", () => {
    expect(areaPlaceCost(areaInside, { ...none, theirs: true }, 1)).toBe(Infinity);
  });

  it("prefers a clear place, its own dots over another ramo's, near over far", () => {
    // Its middle, clear, beats anything.
    expect(areaPlaceCost(0, none, 0)).toBeLessThan(areaPlaceCost(1, none, 0));
    // One foreign dot costs more than every own dot (capped) and the farthest near ring.
    expect(areaPlaceCost(0, { ...none, foreign: 1 }, 0)).toBeGreaterThan(
      areaPlaceCost(areaNear - 1, none, 1)
    );
    expect(areaPlaceCost(0, { ...none, own: 50 }, 0)).toBe(
      areaPlaceCost(0, { ...none, own: 3 }, 0)
    );
    // Just outside on its own side beats far out; facing the picture's middle costs more.
    expect(areaPlaceCost(areaInside, none, 1)).toBeLessThan(areaPlaceCost(areaNear, none, 1));
    expect(areaPlaceCost(areaInside, none, -1)).toBeGreaterThan(areaPlaceCost(areaInside, none, 1));
  });

  it("gives every slot a direction (its middle none)", () => {
    expect(areaSlotDirection(0)).toEqual([0, 0]);
    for (let slot = 1; slot < areaNear + 6; slot += 1) {
      const [dx, dy] = areaSlotDirection(slot);
      expect(Math.hypot(dx, dy)).toBeGreaterThan(0.5);
    }
  });
});
