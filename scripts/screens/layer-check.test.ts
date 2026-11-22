import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}
interface Reading {
  label: string;
  figure: Box | null;
  /** The figure's own room, narrowed by every ancestor that clips it. */
  room?: { width: number; height: number } | null;
  aside: Box | null;
}
interface LayerCheck {
  minFigure: { width: number; height: number };
  readLayersExpression: string;
  layerProblems(readings: Reading[], when: string): string[];
}

const check = createRequire(import.meta.url)("./layer-check.cjs") as LayerCheck;
const box = (left: number, top: number, width: number, height: number): Box => ({
  left,
  top,
  right: left + width,
  bottom: top + height
});

describe("the full-window check of the screens tool (FULLW H2)", () => {
  it("passes a layer whose figure is a real box beside its reading panel", () => {
    const whole = { label: "Dial", figure: box(24, 70, 700, 760), aside: box(740, 70, 400, 760) };
    expect(check.layerProblems([whole], "in the shot")).toEqual([]);
    // Stacked: the panel below the card, no overlap.
    const stacked = {
      label: "Dial",
      figure: box(16, 120, 600, 520),
      aside: box(16, 700, 600, 900)
    };
    expect(check.layerProblems([stacked], "in the shot")).toEqual([]);
  });

  it("fails a figure that collapsed, whichever way", () => {
    const flat = { label: "Dial", figure: box(24, 70, 700, 0), aside: box(24, 700, 600, 200) };
    const thin = { label: "Dial", figure: box(24, 70, 40, 500), aside: null };
    expect(check.layerProblems([flat], "a")[0]).toContain("under");
    expect(check.layerProblems([thin], "a")[0]).toContain("40x500");
    expect(check.layerProblems([{ label: "Dial", figure: null, aside: null }], "a")[0]).toContain(
      "no main figure"
    );
  });

  it("judges the figure's room, not what is in view: a figure scrolled out passes, a collapsed card does not", () => {
    // A person scrolled the layer to its end: the figure is above the view (a negative visible box)
    // inside a scroller that is as big as the window.
    const scrolled = {
      label: "Dial",
      figure: box(16, 120, 816, -68),
      room: { width: 816, height: 560 },
      aside: box(16, 400, 816, 900)
    };
    expect(check.layerProblems([scrolled], "a")).toEqual([]);
    // The card collapsed to nothing: its own clip says so, whatever the figure's own size.
    const collapsed = {
      label: "Dial",
      figure: box(24, 70, 693, 0),
      room: { width: 693, height: 0 },
      aside: null
    };
    expect(check.layerProblems([collapsed], "a")[0]).toContain("693x0");
  });

  it("fails a reading panel printed over the figure, as the broken 960 dial was", () => {
    const over = { label: "Dial", figure: box(16, 60, 928, 300), aside: box(16, 140, 640, 760) };
    const [problem] = check.layerProblems([over], "in the shot");
    expect(problem).toContain("overlap");
    expect(problem).toContain("Dial");
    // Edges that only touch are not an overlap.
    const touching = {
      label: "Dial",
      figure: box(16, 60, 600, 300),
      aside: box(616, 60, 300, 300)
    };
    expect(check.layerProblems([touching], "a")).toEqual([]);
  });

  it("reads the figure through the clips of its ancestors and the reading panel's own box", () => {
    expect(check.readLayersExpression).toContain("data-full-window-first");
    expect(check.readLayersExpression).toContain('querySelector("aside")');
    expect(check.readLayersExpression).toContain("overflowX");
    expect(check.readLayersExpression).toContain("room");
  });
});
