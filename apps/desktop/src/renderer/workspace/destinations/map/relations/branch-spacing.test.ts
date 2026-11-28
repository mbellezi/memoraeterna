import { describe, expect, it } from "vitest";

import { tableMeasure } from "../../../../components/viz/font-metrics";
import { applyFit, planNotesFit } from "./branch-fit";
import { branchConfig } from "./branch-config";
import { shapeToFrame } from "./branch-sigma";
import { gatherNotes, layoutTopics } from "./topic-layout";
import { nameFrames, controlZones } from "./__fixtures__/canvas-marks";

/**
 * T233 round 4 (Q4, item 2): no pile of overlapping dots. A topic of 1, 4, 9, 20 or 40 notes, its
 * notes piled where the physics left them, goes through the canvas's own pipeline (the gather, the
 * frame's shape, the notes view's fit with its names) at the chart frames of the 1440 and the 960
 * window; no two dots of one cluster come nearer, centre to centre on the screen, than the larger
 * dot's diameter plus 2 px. The two passes are the canvas's: gather, fit, gather again at the
 * spacing the fit's scale needs, fit again.
 */

const baseMargins = { left: 48, right: 56, top: 56, bottom: 48 } as const;
const dot = branchConfig.dot.max;

function pile(n: number, cx: number, cy: number, spread: number): number[] {
  // A crowd as the physics leaves one: most notes in a tight knot, a few flung along one line (so the
  // gather's 90th percentile scales the knot down), two pairs on the very same spot.
  const out: number[] = [];
  for (let i = 0; i < n; i += 1) {
    const angle = i * 2.399963229728653;
    const far = i % 7 === 6;
    const r = far ? spread * (1 + i / n) : spread * 0.05 * Math.sqrt((i + 0.5) / Math.max(1, n));
    const x = far ? cx + r : cx + Math.cos(angle) * r;
    const y = far ? cy + r * 0.1 : cy + Math.sin(angle) * r;
    out.push(
      i % 5 === 4 ? (out[out.length - 2] ?? x) : x,
      i % 5 === 4 ? (out[out.length - 1] ?? y) : y
    );
  }
  return out;
}

function measure(n: number, frame: { width: number; height: number }) {
  const groups = [
    { id: "a-big", notes: n },
    { id: "b-mid", notes: 9 },
    { id: "c-small", notes: 7 },
    { id: "d-least", notes: 4 }
  ];
  const ids: string[] = [];
  const group = new Map<string, string>();
  const positions: number[] = [];
  groups.forEach((entry, g) => {
    const placed = pile(entry.notes, g * 40, g * 25, 60);
    for (let i = 0; i < entry.notes; i += 1) {
      const id = `${entry.id}-${String(i).padStart(2, "0")}`;
      ids.push(id);
      group.set(id, entry.id);
    }
    positions.push(...placed);
  });
  const discs = layoutTopics(groups, [
    { a: "a-big", b: "b-mid", weight: 4 },
    { a: "b-mid", b: "c-small", weight: 1 },
    { a: "a-big", b: "d-least", weight: 2 }
  ]);
  const unit = 300;
  let apart = 0;
  let screen: { x: number; y: number; group: string }[] = [];
  for (let pass = 0; pass < 2; pass += 1) {
    const gathered = gatherNotes({
      ids,
      groupOf: (id) => group.get(id) ?? null,
      positions,
      discs,
      unit,
      apart
    });
    const shaped = shapeToFrame(gathered, frame);
    const points = ids.map((id, index) => ({
      id,
      x: shaped[index * 2]!,
      y: shaped[index * 2 + 1]!,
      r: dot,
      group: group.get(id)!
    }));
    const fit = planNotesFit({
      points,
      frame,
      base: baseMargins,
      textOf: (id) => id.toLocaleUpperCase("pt-BR"),
      locale: "pt-BR",
      measure: tableMeasure,
      zones: controlZones(frame.width)
    });
    screen = points.map((point) => ({ ...applyFit(point, fit), group: point.group }));
    apart = (2 * dot + 2) / fit.scale;
  }
  let least = Infinity;
  for (let i = 0; i < screen.length; i += 1)
    for (let j = i + 1; j < screen.length; j += 1)
      if (screen[i]!.group === screen[j]!.group)
        least = Math.min(
          least,
          Math.hypot(screen[i]!.x - screen[j]!.x, screen[i]!.y - screen[j]!.y)
        );
  return least;
}

describe("a dense topic's dots on the screen (T233 round 4, Q4 item 2)", () => {
  for (const frame of [nameFrames[0], nameFrames[2]])
    for (const n of [1, 4, 9, 20, 40])
      it(`keeps ${n} notes apart by a dot's diameter + 2 px at ${frame.width} x ${frame.height}`, () => {
        const least = measure(n, frame);
        expect(least).toBeGreaterThanOrEqual(2 * dot + 2 - 0.01);
      });
});

describe("a note with no relation in the scope (T233 round 4, Q4 item 3)", () => {
  it("stands inside its topic's disc, near the others, not flung where the physics put it", () => {
    const ids = ["n0", "n1", "n2", "n3", "lone-a", "lone-b"];
    // The physics flings unlinked notes far out: here a hundred units away from the knot.
    const positions = [0, 0, 4, 0, 0, 4, 4, 4, 100, 0, -100, 60];
    const disc = { id: "", x: 0, y: 0, r: 0.28 };
    const unit = 300;
    const run = () =>
      gatherNotes({
        ids,
        groupOf: () => "",
        positions,
        discs: [disc],
        unit,
        isolated: (id) => id.startsWith("lone")
      });
    const out = run();
    const room = disc.r * unit * 0.88 * 1.08;
    for (let i = 0; i < ids.length; i += 1)
      expect(Math.hypot(out[i * 2]!, out[i * 2 + 1]!)).toBeLessThanOrEqual(room + 1e-3);
    expect(Array.from(out)).toEqual(Array.from(run()));
  });

  it("gathers the notes with no drawn topic into one group beside the discs, not on a ring", () => {
    const ids = ["a0", "a1", "x0", "x1", "x2"];
    const positions = [0, 0, 5, 5, 300, 0, -300, 0, 0, 300];
    const out = gatherNotes({
      ids,
      groupOf: (id) => (id.startsWith("a") ? "a" : null),
      positions,
      discs: [{ id: "a", x: 0, y: 0, r: 0.28 }],
      unit: 300
    });
    const loose = [2, 3, 4].map((i) => ({ x: out[i * 2]!, y: out[i * 2 + 1]! }));
    const right = 0.28 * 300;
    for (const point of loose) expect(point.x).toBeGreaterThan(right);
    const span = Math.max(...loose.map((p) => p.x)) - Math.min(...loose.map((p) => p.x));
    expect(span).toBeLessThan(right);
  });
});
