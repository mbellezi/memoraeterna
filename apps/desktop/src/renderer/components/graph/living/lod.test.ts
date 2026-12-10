import { describe, expect, it } from "vitest";

import {
  areaNameStrength,
  clusterNameStrength,
  coverageGain,
  depthFar,
  depthNameShare,
  nearFade,
  noteBase,
  noteNameStrength,
  noteScreenRadius,
  noteZoomScale,
  relationAlpha,
  relationLengthFade,
  densityScale,
  depthScale,
  glowWeight,
  nameBudget,
  smoothstep,
  dominantArea,
  showTurnAngle
} from "./lod";
import { livingSceneConfig as config } from "./scene-config";
import { noteVertex, relationVertex } from "./shaders";

/** Samples `f` densely over [from, to] and returns the largest jump between neighbours. */
function largestStep(f: (x: number) => number, from: number, to: number, samples = 20_000): number {
  let largest = 0;
  let previous = f(from);
  for (let k = 1; k <= samples; k += 1) {
    const value = f(from + ((to - from) * k) / samples);
    largest = Math.max(largest, Math.abs(value - previous));
    previous = value;
  }
  return largest;
}

function monotonic(f: (x: number) => number, from: number, to: number, direction: 1 | -1): boolean {
  let previous = f(from);
  for (let k = 1; k <= 2000; k += 1) {
    const value = f(from + ((to - from) * k) / 2000);
    if ((value - previous) * direction < -1e-12) return false;
    previous = value;
  }
  return true;
}

describe("the living graph's levels of detail", () => {
  it("are continuous: a small zoom never moves a curve by more than a little", () => {
    const curves: [string, (x: number) => number, number, number][] = [
      ["note radius", (s) => noteScreenRadius(noteBase(9), noteZoomScale(s)), 0.5, 900],
      ["relation alpha", (s) => relationAlpha(400, s), 0.5, 900],
      ["relation length fade", relationLengthFade, 0, 600],
      ["hub name", (s) => noteNameStrength(36, s), 0, 900],
      ["leaf name", (s) => noteNameStrength(0, s), 0, 900],
      ["area name", (r) => areaNameStrength(r, 900), 0, 2000],
      ["topic name", (r) => clusterNameStrength(r, 900), 0, 2000],
      ["depth cue", (d) => depthFar(d, 1000, 300), 0, 2000],
      ["depth cue inside", (d) => depthFar(d, 40, 300), 0, 2000],
      ["near fade", (d) => nearFade(d, 30, 1), 0, 400],
      ["name behind the ball", (f) => depthNameShare(f), 0, 1],
      ["coverage gain", (c) => coverageGain(c, 0.12), 0, 5]
    ];
    for (const [name, f, from, to] of curves)
      expect(largestStep(f, from, to), name).toBeLessThan(0.02 * Math.max(1, Math.abs(f(to))));
  });

  it("move the way the eye expects: dots grow and names come in as one zooms in, glows leave", () => {
    expect(monotonic((s) => noteScreenRadius(noteBase(4), noteZoomScale(s)), 0.5, 900, 1)).toBe(
      true
    );
    expect(monotonic((s) => noteNameStrength(4, s), 0, 900, 1)).toBe(true);
    expect(monotonic((r) => areaNameStrength(r, 900), 0, 2000, -1)).toBe(true);
    expect(monotonic(relationLengthFade, 0, 600, -1)).toBe(true);
    expect(monotonic((c) => coverageGain(c, 0.3), 0, 5, -1)).toBe(true);
  });

  it("name a hub before a leaf at every zoom", () => {
    for (let spacing = 1; spacing < 400; spacing += 3)
      expect(noteNameStrength(25, spacing)).toBeGreaterThanOrEqual(noteNameStrength(1, spacing));
  });

  it("keep a dot inside its clamps, and shrink it on the far side of the ball", () => {
    expect(noteScreenRadius(noteBase(10_000), noteZoomScale(5000))).toBe(config.notes.maxRadius);
    expect(noteScreenRadius(noteBase(0), noteZoomScale(0.01))).toBe(config.notes.minRadius);
    const flat = noteScreenRadius(noteBase(4), 1, 1, 0, 0);
    // The globe: ×1.25 on the ball's near side, ×0.55 on its far side; the plane draws it as it is.
    expect(noteScreenRadius(noteBase(4), 1, 1, 1, 0)).toBeCloseTo(flat * config.notes.nearGrow);
    expect(noteScreenRadius(noteBase(4), 1, 1, 1, 1)).toBeCloseTo(flat * config.notes.farShrink);
    expect(depthScale(0.5, 0)).toBe(1);
  });

  it("fade long relations to the configured share", () => {
    expect(relationLengthFade(10)).toBe(1);
    expect(relationLengthFade(1000)).toBeCloseTo(config.relations.longAlpha);
  });

  it("budget the names smoothly in the zoom and the frame's area, never more for a taller pane", () => {
    const wide = (r: number) => nameBudget(r, 1440, 900);
    expect(largestStep(wide, 0.05, 3)).toBeLessThan(0.5);
    expect(monotonic(wide, 0.05, 3, -1)).toBe(true);
    // At the fit only a handful of hubs; none at the farthest; up to one per noteArea px² near.
    expect(wide(1)).toBeGreaterThan(4);
    expect(wide(1)).toBeLessThanOrEqual(10);
    expect(wide(2.5)).toBe(0);
    expect(wide(0.2)).toBeCloseTo((1440 * 900) / config.budget.noteArea, 5);
    // Larger frames hold more; a tall pane of the same area holds fewer than a wide one.
    expect(monotonic((w) => nameBudget(0.5, w, 900), 300, 3000, 1)).toBe(true);
    expect(nameBudget(0.5, 800, 1000)).toBeLessThan(nameBudget(0.5, 1000, 800));
    // Inside the globe at most `insideMax`, approached continuously.
    expect(nameBudget(0.1, 1440, 900, 1)).toBe(config.budget.insideMax);
    expect(largestStep((t) => nameBudget(0.1, 1440, 900, t), 0, 1)).toBeLessThan(0.1);
  });

  it("draw a small library's marks a little larger, within bounds", () => {
    expect(densityScale(74)).toBeGreaterThan(1.2);
    expect(densityScale(74)).toBeLessThanOrEqual(config.density.max);
    expect(densityScale(1200)).toBe(1);
    expect(monotonic(densityScale, 1, 5000, -1)).toBe(true);
  });

  it("smoothstep is GLSL's", () => {
    expect(smoothstep(0, 1, -1)).toBe(0);
    expect(smoothstep(0, 1, 0.5)).toBe(0.5);
    expect(smoothstep(0, 1, 2)).toBe(1);
  });

  it("write the same numbers into the shaders as the CPU uses", () => {
    for (const value of [
      config.notes.minScale,
      config.notes.maxScale,
      config.notes.minRadius,
      config.notes.maxRadius,
      config.notes.farShrink
    ])
      expect(noteVertex).toContain(Number.isInteger(value) ? `${value}.0` : `${value}`);
    for (const value of [config.relations.short, config.relations.long, config.relations.longAlpha])
      expect(relationVertex).toContain(Number.isInteger(value) ? `${value}.0` : `${value}`);
  });

  it("fades what the camera nears inside the globe, never on the plane, and keeps a depth cue inside", () => {
    expect(nearFade(5, 30, 1)).toBe(0);
    expect(nearFade(config.notes.nearTo * 30, 30, 1)).toBe(1);
    expect(nearFade(5, 30, 0)).toBe(1);
    // From inside the ball (its middle 40 ahead) the cue runs from the eye over a diameter.
    expect(depthFar(0, 40, 300)).toBe(0);
    expect(depthFar(300, 40, 300)).toBeCloseTo(0.5);
    expect(depthFar(600, 40, 300)).toBe(1);
    expect(depthFar(1000, 1000, 300)).toBeCloseTo(0.5);
  });

  it("keeps a deep note a readable dot", () => {
    expect(noteScreenRadius(noteBase(0), noteZoomScale(40), 0.1, 1, 1)).toBe(
      config.notes.minRadius
    );
  });

  it("give the globe continuous depth cues that never let a note vanish", () => {
    // Size: from the ball's front to its back, monotonic down, never under the floor.
    for (const base of [noteBase(0), noteBase(4), noteBase(40)]) {
      const at = (far: number) => noteScreenRadius(base, noteZoomScale(20), 1, 1, far);
      expect(monotonic(at, 0, 1, -1)).toBe(true);
      expect(at(1)).toBeGreaterThanOrEqual(config.notes.minRadius);
      expect(config.notes.minRadius).toBeGreaterThanOrEqual(1.5);
    }
    expect(config.notes.nearGrow).toBeGreaterThan(1);
    // Ink: the far side's fog keeps at least about a third of the note's own colour and strength.
    expect(1 - config.notes.farDim).toBeGreaterThanOrEqual(0.33);
    expect(config.notes.farAlpha).toBeGreaterThanOrEqual(0.33);
    // The depth reads in a still: the near side at least 2.5 times the far side's size.
    expect(config.notes.nearGrow / config.notes.farShrink).toBeGreaterThanOrEqual(2.5);
    // Inside the ball the dots are smaller lights, still above the floor.
    const inside = noteScreenRadius(noteBase(4), 1, 1, 1, 0, config.notes.minRadius, 1);
    expect(inside).toBeCloseTo(
      noteScreenRadius(noteBase(4), 1, 1, 1, 0) * config.notes.insideShrink
    );
    expect(noteScreenRadius(noteBase(0), 0.01, 1, 1, 1, config.notes.minRadius, 1)).toBe(
      config.notes.minRadius
    );
  });

  it("weigh the globe's clouds: fainter far back and with the eye inside, larger for more notes", () => {
    expect(monotonic((far) => glowWeight(30, 1, far, 10), 0, 1, -1)).toBe(true);
    expect(glowWeight(30, 1, 1, 10) / glowWeight(30, 1, 0, 10)).toBeCloseTo(config.glow.farShare);
    expect(monotonic((away) => glowWeight(30, 1, 0, away), 0, 5, 1)).toBe(true);
    expect(glowWeight(30, 1, 0, 0) / glowWeight(30, 1, 0, 10)).toBeCloseTo(config.glow.insideShare);
    expect(monotonic((notes) => glowWeight(notes, 1, 0, 10), 1, 500, 1)).toBe(true);
    expect(glowWeight(10_000, 1, 0, 10)).toBe(config.glow.weightRange[1]);
    expect(glowWeight(30, 0.28, 0, 10)).toBeCloseTo(glowWeight(30, 1, 0, 10) * 0.28);
    expect(glowWeight(30, 0, 0, 10)).toBe(0);
  });
});

describe("the ramo the eye is in, inside the globe (round 4)", () => {
  it("is the ramo with the most visible, near weight; none without notes in view", () => {
    expect(dominantArea([0.2, 3, 1], null)).toBe(1);
    expect(dominantArea([0, 0, 0], 2)).toBeNull();
    expect(dominantArea([], null)).toBeNull();
  });

  it("holds the previous ramo until another clearly outweighs it (no flicker)", () => {
    const h = config.labels.nearAreaHysteresis;
    expect(dominantArea([1, 1.1], 0)).toBe(0);
    expect(dominantArea([1, h * 1.01], 0)).toBe(1);
    // A previous ramo no longer in view gives way at once.
    expect(dominantArea([0, 0.3], 0)).toBe(1);
    // Hysteresis 1: plain argmax.
    expect(dominantArea([1, 1.1], 0, 1)).toBe(1);
  });
});

describe("the globe's first-show turn (round 4)", () => {
  it("eases out from 0 to 1, its speed falling to 0 at the end", () => {
    expect(showTurnAngle(0)).toBe(0);
    expect(showTurnAngle(1)).toBe(1);
    expect(showTurnAngle(-1)).toBe(0);
    expect(showTurnAngle(2)).toBe(1);
    expect(showTurnAngle(0.999) - showTurnAngle(0.998)).toBeLessThan(1e-5);
    expect(showTurnAngle(0.5)).toBeGreaterThan(0.5);
    const turn = (config.camera.showTurn * 180) / Math.PI;
    expect(turn).toBeGreaterThanOrEqual(40);
    expect(turn).toBeLessThanOrEqual(60);
  });
});
