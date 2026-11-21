// Round 2 of T221 (the adversarial review), on hand-made readings: what a focus indicator has to be, what a
// cap or an empty capture say, what coverage and advisory mean, and the edges the boundary rule counts.
// The real-page counterparts are in `contrast-surface.page.test.ts`.
import { describe, expect, it } from "vitest";

import { judgeSurface } from "./contrast-surface.js";
import type { ContrastSample, FocusSignature } from "./contrast.js";

const ground = "rgb(23, 30, 40)";

const base = (patch: Partial<ContrastSample>): ContrastSample => ({
  kind: "text",
  text: "a",
  name: "a",
  role: "p",
  path: "section > p",
  color: "rgb(228, 234, 242)",
  backgrounds: ["rgba(0, 0, 0, 0)", ground],
  images: [false, false],
  opacities: [1, 1],
  fontSizePx: 14,
  fontWeight: 400,
  ...patch
});

const quiet: FocusSignature = {
  outlineStyle: "none",
  outlineWidth: "0px",
  outlineOffset: "0px",
  outlineColor: "rgb(228, 234, 242)",
  boxShadow: "none",
  borderColor: "rgb(0, 0, 0)|rgb(0, 0, 0)|rgb(0, 0, 0)|rgb(0, 0, 0)",
  borderWidth: "0px|0px|0px|0px",
  background: "rgba(0, 0, 0, 0)"
};

const focusing = (
  after: Partial<FocusSignature>,
  patch: Partial<ContrastSample> = {},
  before: Partial<FocusSignature> = {}
): ContrastSample =>
  base({
    kind: "focus",
    role: "button",
    name: "a button",
    focus: {
      took: true,
      levels: [{ depth: 0, before: { ...quiet, ...before }, after: { ...quiet, ...after } }]
    },
    ...patch
  });

describe("M2: a fill or border that only changes by a shade is no focus indicator", () => {
  const grey = (colour: string) => ({ backgrounds: [colour, ground] });
  it("fails a fill that differs from the host but not from what the control was", () => {
    const [failure] = judgeSurface([
      focusing({ background: "rgb(112, 127, 149)" }, grey("rgb(107, 122, 144)"), {
        background: "rgb(107, 122, 144)"
      })
    ]).failures;
    expect(failure).toMatchObject({ kind: "focus", bar: 3 });
    expect(failure?.ratio).toBeLessThan(1.2);
    expect(failure?.detail).toContain("against what it was");
  });

  it("passes a fill that stands out from both", () => {
    expect(
      judgeSurface([
        focusing({ background: "rgb(91, 141, 239)" }, grey("rgb(40, 53, 72)"), {
          background: "rgb(40, 53, 72)"
        })
      ]).failures
    ).toEqual([]);
  });

  it("holds a border colour that changed to the same two bars, and an outline only to its surroundings", () => {
    const wasBorder = "rgb(107, 122, 144)|rgb(107, 122, 144)|rgb(107, 122, 144)|rgb(107, 122, 144)";
    const nowBorder = "rgb(112, 127, 149)|rgb(112, 127, 149)|rgb(112, 127, 149)|rgb(112, 127, 149)";
    const widths = "1px|1px|1px|1px";
    expect(
      judgeSurface([
        focusing(
          { borderColor: nowBorder, borderWidth: widths },
          {},
          { borderColor: wasBorder, borderWidth: widths }
        )
      ]).failures[0]
    ).toMatchObject({ kind: "focus" });
    expect(
      judgeSurface([
        focusing({
          outlineStyle: "solid",
          outlineWidth: "2px",
          outlineOffset: "2px",
          outlineColor: "rgb(91, 141, 239)"
        })
      ]).failures
    ).toEqual([]);
  });
});

describe("M5b: a ring the component draws and names", () => {
  const named = (colour: string, alpha = 1): ContrastSample => ({
    ...focusing({}),
    focus: { took: true, levels: [], ring: { color: colour, alpha } }
  });
  it("is read as the indicator when nothing else changed", () => {
    expect(judgeSurface([named("rgb(91, 141, 239)")]).failures).toEqual([]);
    expect(judgeSurface([named("rgb(40, 53, 72)")]).failures[0]?.detail).toContain(
      "the ring the component draws"
    );
  });
});

describe("M3 and M4: nothing vanishes, and a capture that read nothing fails", () => {
  const skipped = (reason: string, count: number, examples: string[] = []): ContrastSample =>
    base({ kind: "skipped", text: examples.join("\n"), path: "", reason, count });

  it("lists a cap as unverifiable with the number of elements it left unread", () => {
    const verdict = judgeSurface([base({}), skipped("cap", 1000, ["main > p: one"])]);
    expect(verdict.unverifiable.byReason.cap).toBe(1000);
    expect(verdict.unverifiable.total).toBe(1000);
    expect(verdict.unverifiable.listed[0]).toMatchObject({ code: "cap" });
    expect(verdict.unverifiable.listed[0]?.reason).toContain("more of these than the page reads");
    expect(verdict.ok).toBe(true);
  });

  it("fails a capture where no sample was read, judged, hidden or listed", () => {
    const [failure, ...rest] = judgeSurface([]).failures;
    expect(failure).toMatchObject({ kind: "capture", basis: "a capture has to be read" });
    expect(failure?.detail).toContain("nothing was read");
    expect(rest).toEqual([]);
    expect(judgeSurface([skipped("exempt", 4)]).failures).toHaveLength(1);
  });

  it("does not fail a capture that only has hidden or only unverifiable samples", () => {
    expect(
      judgeSurface([
        base({
          boxes: [{ width: 1, height: 1, overflow: "hidden", clip: "auto", clipPath: "none" }]
        })
      ]).ok
    ).toBe(true);
    expect(judgeSurface([skipped("clipped", 3, ["a: b"])]).ok).toBe(true);
  });
});

describe("S1 and S3: coverage, and what is exempt, framed or generated", () => {
  const skipped = (reason: string, count: number): ContrastSample =>
    base({ kind: "skipped", text: "", path: "", reason, count });

  it("says how much was read: the share of what was judged over what was judged and left unread", () => {
    const verdict = judgeSurface([base({}), base({}), base({}), skipped("clipped", 1)]);
    expect(verdict.coverage).toEqual({ read: 3, unread: 1, share: 0.75 });
    expect(judgeSurface([base({})]).coverage.share).toBe(1);
  });

  it("counts inactive elements as exempt, not as unread", () => {
    const verdict = judgeSurface([base({}), skipped("exempt", 5)]);
    expect(verdict.exempt).toBe(5);
    expect(verdict.unverifiable.total).toBe(0);
    expect(verdict.coverage.share).toBe(1);
  });

  it("counts frames, shadow roots and generated text as unread, each under its own reason", () => {
    const verdict = judgeSurface([
      base({}),
      skipped("frame", 1),
      skipped("shadow", 2),
      skipped("generated-text", 3)
    ]);
    expect(verdict.unverifiable.byReason).toEqual({ frame: 1, shadow: 2, "generated-text": 3 });
  });
});

describe("S4 and S5: text paint and the better of a shape's fill and stroke", () => {
  it("does not judge a text whose paint is transparent (a text-fill gradient) as if it were drawn", () => {
    const verdict = judgeSurface([base({ color: "rgba(0, 0, 0, 0)" })]);
    expect(verdict.unverifiable.total).toBe(1);
    expect(verdict.failures).toEqual([]);
  });

  const dot = (fill: string, stroke: string): ContrastSample =>
    base({
      kind: "glyph",
      color: "rgb(0, 0, 0)",
      shapes: [
        {
          tag: "circle",
          fill,
          stroke,
          fillOpacity: 1,
          strokeOpacity: 1,
          opacity: 1,
          area: 100
        }
      ]
    });
  it("passes a dot whose fill is the ground when its ring stands out, and fails one that has neither", () => {
    expect(judgeSurface([dot("rgb(23, 30, 40)", "rgb(182, 195, 211)")]).failures).toEqual([]);
    expect(judgeSurface([dot("rgb(25, 32, 42)", "rgb(30, 38, 50)")]).failures[0]).toMatchObject({
      kind: "glyph"
    });
  });
});

describe("S6 and R1: the edges a boundary counts, and who owes one", () => {
  const control = (
    patch: Partial<NonNullable<ContrastSample["control"]>>,
    field = false
  ): ContrastSample =>
    base({
      kind: "boundary",
      role: field ? "textbox" : "button",
      control: { field, owes: true, borders: [], boxShadow: "none", ...patch }
    });

  it("counts an inset ring and an outline drawn at rest as edges", () => {
    expect(
      judgeSurface([control({ boxShadow: "rgb(122, 137, 159) 0px 0px 0px 1px inset" })])
    ).toMatchObject({ failures: [], checked: { boundary: 1 } });
    expect(
      judgeSurface([control({ outline: { width: 1, color: "rgb(122, 137, 159)", offset: 0 } })])
    ).toMatchObject({ failures: [], checked: { boundary: 1 } });
    expect(
      judgeSurface([control({ outline: { width: 1, color: "rgb(42, 53, 68)", offset: -1 } })])
        .failures[0]
    ).toMatchObject({ kind: "boundary" });
  });

  const weak = [{ side: "top" as const, width: 1, style: "solid", color: "rgb(42, 53, 68)" }];
  it("fails a control that owes a boundary and lists one that a label identifies as advisory", () => {
    expect(judgeSurface([control({ borders: weak })]).failures).toHaveLength(1);
    const advisory = judgeSurface([base({}), control({ borders: weak, owes: false })]);
    expect(advisory.failures).toEqual([]);
    expect(advisory.advisory.total).toBe(1);
    expect(advisory.advisory.listed[0]).toMatchObject({ kind: "boundary", bar: 3, ratio: 1.35 });
    expect(advisory.checked.boundary).toBe(0);
  });

  it("counts a labelled control whose edge reaches 3:1 as checked, with no advisory", () => {
    const strong = [
      { side: "top" as const, width: 1, style: "solid", color: "rgb(122, 137, 159)" }
    ];
    const verdict = judgeSurface([control({ borders: strong, owes: false })]);
    expect(verdict).toMatchObject({
      failures: [],
      advisory: { total: 0 },
      checked: { boundary: 1 }
    });
  });
});
