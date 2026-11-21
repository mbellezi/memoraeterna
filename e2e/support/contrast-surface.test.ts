// The verdict of the screens tool's contrast check on hand-made readings (F6 T221, D21): the same
// judgement `contrast-surface.page.test.ts` proves on a real page, here without a browser, so the
// bars, the registered exceptions, the unverifiable reasons and the order of the output are pinned
// where they are decided.
import { describe, expect, it } from "vitest";

import {
  contract,
  glyphMinimum,
  leaderMinimum,
  nameMinimum,
  textMinimum
} from "../../scripts/contrast/contrast.js";
import {
  contrastFailureText,
  contrastSummaryLine,
  describeElement,
  judgeSurface,
  parseShadows,
  registeredExceptions,
  unverifiableListLimit
} from "./contrast-surface.js";
import type { ContrastSample, FocusSignature, GroundPoint } from "./contrast.js";

const ground = "rgb(23, 30, 40)";
const page = "rgb(16, 21, 29)";

/** A text on `ground` in `colour`, two elements deep (the element and the page). */
const text = (
  name: string,
  colour: string,
  patch: Partial<ContrastSample> = {}
): ContrastSample => ({
  kind: "text",
  text: name,
  name,
  role: "p",
  path: "section > p",
  color: colour,
  backgrounds: ["rgba(0, 0, 0, 0)", ground],
  images: [false, false],
  opacities: [1, 1],
  fontSizePx: 14,
  fontWeight: 400,
  ...patch
});

const clearSignature: FocusSignature = {
  outlineStyle: "none",
  outlineWidth: "0px",
  outlineOffset: "0px",
  outlineColor: "rgb(228, 234, 242)",
  boxShadow: "none",
  borderColor: "rgb(0, 0, 0)|rgb(0, 0, 0)|rgb(0, 0, 0)|rgb(0, 0, 0)",
  borderWidth: "0px|0px|0px|0px",
  background: "rgba(0, 0, 0, 0)"
};

/** A tab stop on `ground` whose focus changed `after` (a patch of the unfocused signature). */
const focus = (name: string, after: Partial<FocusSignature> | null, depth = 0): ContrastSample => ({
  kind: "focus",
  text: name,
  name,
  role: "button",
  path: "section > button",
  color: "rgb(228, 234, 242)",
  backgrounds: ["rgba(0, 0, 0, 0)", ground],
  images: [false, false],
  opacities: [1, 1],
  fontSizePx: 14,
  fontWeight: 400,
  focus: {
    took: true,
    levels:
      after === null
        ? []
        : [{ depth, before: clearSignature, after: { ...clearSignature, ...after } }]
  }
});

const mark = (name: string, colour: string, exception?: string): ContrastSample => ({
  kind: "mark",
  text: "leader",
  name,
  role: "img",
  path: "svg > line",
  color: colour,
  backgrounds: ["rgba(0, 0, 0, 0)", ground],
  images: [false, false],
  opacities: [1, 1],
  fontSizePx: 14,
  fontWeight: 400,
  mark: { name: "leader", paintAlpha: 1 },
  ...(exception === undefined ? {} : { exception })
});

describe("the bars are the token check's own", () => {
  it("meets AA for text, 3:1 for large text and glyphs, 7:1 for the names the design tags", () => {
    expect(judgeSurface([text("body", "rgb(100, 100, 100)")]).failures[0]?.bar).toBe(textMinimum);
    expect(
      judgeSurface([text("large", "rgb(115, 115, 115)", { fontSizePx: 24 })]).failures
    ).toEqual([]);
    expect(
      judgeSurface([text("name", "rgb(125, 138, 156)", { bar: "name" })]).failures[0]?.bar
    ).toBe(nameMinimum);
    expect(
      judgeSurface([{ ...text("icon", "rgb(40, 53, 72)"), kind: "glyph" }]).failures[0]?.bar
    ).toBe(glyphMinimum);
  });

  it("registers exactly the exceptions scripts/contrast registers, at their own bar", () => {
    const registered = contract.filter((rule) => rule.exception !== undefined);
    expect([...registeredExceptions.keys()]).toEqual(registered.map((rule) => rule.id));
    for (const rule of registered)
      expect(registeredExceptions.get(rule.id)).toMatchObject({
        minimum: rule.minimum,
        basis: rule.exception
      });
    expect(registeredExceptions.get("vizLeaderOnBands")?.minimum).toBe(leaderMinimum);
  });
});

describe("registered exceptions", () => {
  // The dial's leader in dark: --viz-leader #56647a on --viz-band-1 #283548, 2.06:1 (the registered 2:1).
  const leader = "rgb(86, 100, 122)";
  const band = "rgb(40, 53, 72)";
  const claim = (patch: Partial<ContrastSample> = {}): ContrastSample => ({
    ...mark("a leader", leader, "vizLeaderOnBands"),
    backgrounds: ["rgba(0, 0, 0, 0)", band],
    markTag: true,
    ...patch
  });
  const problem = (sample: ContrastSample) =>
    judgeSurface([sample]).failures.find((failure) => failure.basis.includes("outside its rule"));

  it("lowers the bar by name for the rule's own colour on one of its grounds, and lists the use apart", () => {
    const verdict = judgeSurface([claim()]);
    expect(verdict.failures).toEqual([]);
    expect(verdict.exceptions).toEqual([
      {
        name: "vizLeaderOnBands",
        minimum: 2,
        basis: expect.stringContaining("D21"),
        samples: 1,
        belowStandard: 1,
        lowest: expect.any(Number)
      }
    ]);
    expect(verdict.exceptions[0]?.lowest).toBeGreaterThan(2);
    expect(verdict.exceptions[0]?.lowest).toBeLessThan(3);
  });

  it("reads the colours of the capture's theme: the light leader on its light band", () => {
    const light = claim({
      color: "rgb(149, 161, 178)",
      backgrounds: ["rgba(0, 0, 0, 0)", "rgb(227, 232, 238)"]
    });
    expect(judgeSurface([light], { theme: "light" }).failures).toEqual([]);
    // The dark leader is not the light leader: the colour is not the rule's in that theme.
    expect(problem(claim())).toBeUndefined();
    expect(
      judgeSurface([claim()], { theme: "light" }).failures.some((failure) =>
        failure.basis.includes("outside its rule")
      )
    ).toBe(true);
  });

  it("is a failure on text, whatever the ratio, and on a mark without its tag", () => {
    const onText = problem({
      ...text("tinted", "rgb(74, 86, 104)"),
      exception: "vizLeaderOnBands"
    });
    expect(onText?.detail).toContain("only a mark that carries data-contrast-mark");
    expect(problem(claim({ markTag: false }))?.detail).toContain("a mark without the tag");
    // The text itself still fails its own bar: the exception lowered nothing.
    expect(
      judgeSurface([{ ...text("tinted", "rgb(74, 86, 104)"), exception: "vizLeaderOnBands" }])
        .failures
    ).toHaveLength(2);
  });

  it("is a failure for a colour that is not the rule's, or on a ground that is not one of its grounds", () => {
    expect(problem(claim({ color: "rgb(89, 102, 120)" }))?.detail).toContain(
      "not painted in the rule's own colour"
    );
    const wrongGround = problem(claim({ backgrounds: ["rgba(0, 0, 0, 0)", page] }));
    expect(wrongGround?.detail).toContain("not one of the rule's grounds");
    // And the mark is then held to the bar it would have without the exception.
    expect(
      judgeSurface([claim({ color: "rgb(89, 102, 120)" })]).failures.some(
        (failure) => failure.bar === 3
      )
    ).toBe(true);
  });

  it("is a failure even when the sample is hidden, or cannot be read", () => {
    const clipped = claim({
      boxes: [{ width: 1, height: 1, overflow: "hidden", clip: "auto", clipPath: "none" }]
    });
    expect(problem({ ...clipped, kind: "text" })).toBeDefined();
    expect(judgeSurface([{ ...clipped, kind: "text" }]).hidden).toBe(1);
    const unreadable = {
      ...text("in an image", "rgb(1, 1, 1)", { images: [true, false] }),
      exception: "vizLeaderOnBands"
    };
    expect(problem(unreadable)).toBeDefined();
    expect(judgeSurface([unreadable]).unverifiable.total).toBe(1);
  });

  it("never applies to a sample that names none, or one that is not registered", () => {
    expect(judgeSurface([mark("no exception", "rgb(89, 102, 120)")]).failures[0]?.bar).toBe(3);
    const [failure] = judgeSurface([{ ...claim(), exception: "madeUp" }]).failures;
    expect(failure?.detail).toContain('"madeUp"');
    expect(failure?.ratio).toBeNull();
  });
});

describe("what cannot be read is never a pass", () => {
  const point = (patch: Partial<GroundPoint>): GroundPoint => ({ x: 10, y: 10, ...patch });
  const reasons = (sample: ContrastSample) =>
    judgeSurface([sample]).unverifiable.listed.map((entry) => entry.code);

  it("lists an image, a gradient, a canvas, a blend and a colour in transition under their own reasons", () => {
    expect(reasons(text("i", "rgb(255, 255, 255)", { images: [true, false] }))).toEqual(["image"]);
    expect(
      reasons(text("g", "rgb(255, 255, 255)", { images: [true, false], gradients: [true, false] }))
    ).toEqual(["gradient"]);
    expect(
      reasons(
        text("c", "rgb(255, 255, 255)", {
          points: [
            point({
              underlays: [
                {
                  path: "canvas",
                  at: 1,
                  background: "rgba(0, 0, 0, 0)",
                  opacity: 1,
                  media: "canvas"
                }
              ]
            })
          ]
        })
      )
    ).toEqual(["canvas"]);
    expect(
      reasons(text("e", "rgb(255, 255, 255)", { effects: ["mix-blend-mode: multiply", ""] }))
    ).toEqual(["effect"]);
    expect(reasons(text("t", "rgb(255, 255, 255)", { animating: true }))).toEqual(["transition"]);
    expect(reasons(text("u", "color-mix(in srgb, red, blue)"))).toEqual(["unparsed-colour"]);
  });

  it("counts none of them as checked", () => {
    const verdict = judgeSurface([
      text("i", "rgb(255, 255, 255)", { images: [true, false] }),
      text("ok", "rgb(228, 234, 242)")
    ]);
    expect(verdict.checked.text).toBe(1);
    expect(verdict.unverifiable.total).toBe(1);
    expect(verdict.ok).toBe(true);
  });

  it("hides an image behind an opaque layer from the reading, as the person cannot see it", () => {
    // The text's own element is opaque and covers the image of the page behind it.
    const sample = text("covered image", "rgb(228, 234, 242)", {
      backgrounds: [ground, page],
      images: [false, true]
    });
    expect(judgeSurface([sample]).unverifiable.total).toBe(0);
    expect(judgeSurface([sample]).checked.text).toBe(1);
  });

  it("treats a layer over the text as hiding it (opaque), as unreadable (translucent) or as nothing (clear)", () => {
    const cover = (background: string, opacity = 1) =>
      text("under a layer", "rgb(228, 234, 242)", {
        points: [point({ covers: [{ path: "div.cover", at: 1, background, opacity }] })]
      });
    expect(judgeSurface([cover("rgb(0, 0, 0)")])).toMatchObject({
      hidden: 1,
      checked: { text: 0 }
    });
    expect(reasons(cover("rgba(0, 0, 0, 0.4)"))).toEqual(["covered"]);
    expect(reasons(cover("rgb(0, 0, 0)", 0.4))).toEqual(["covered"]);
    expect(judgeSurface([cover("rgba(0, 0, 0, 0)")]).checked.text).toBe(1);
  });

  it("reads the places it can, and lists an unresolved place only when no place could be read", () => {
    const readable = point({});
    const lost = point({ x: 50, unresolved: true });
    expect(
      judgeSurface([text("some", "rgb(228, 234, 242)", { points: [readable, lost] })])
    ).toMatchObject({
      checked: { text: 1 },
      unverifiable: { total: 0 }
    });
    expect(reasons(text("none", "rgb(228, 234, 242)", { points: [lost] }))).toEqual([
      "unresolved-ground"
    ]);
  });

  it("fails on the worst of the grounds under a text, saying how many there are", () => {
    const light = point({
      x: 90,
      underlays: [{ path: "div.light", at: 1, background: "rgb(244, 244, 244)", opacity: 1 }]
    });
    const [failure] = judgeSurface([
      text("straddles", "rgb(228, 234, 242)", { points: [point({}), light] })
    ]).failures;
    expect(failure).toMatchObject({ background: "rgb(244, 244, 244)", ratio: 1.1 });
    expect(failure?.detail).toContain("worst of 2 grounds");
  });

  it("counts what the page skipped by reason, listing examples and saying how many it did not", () => {
    const skipped = (reason: string, examples: string[], count: number): ContrastSample => ({
      kind: "skipped",
      text: examples.join("\n"),
      path: "",
      color: "",
      backgrounds: [],
      images: [],
      opacities: [],
      fontSizePx: 0,
      fontWeight: 0,
      reason,
      count
    });
    const verdict = judgeSurface([
      skipped("clipped", ["main > p: a text", "main > li: another"], 2),
      skipped("offscreen", ["main > p: far down"], 400)
    ]);
    expect(verdict.unverifiable).toMatchObject({
      total: 402,
      byReason: { clipped: 2, offscreen: 400 },
      truncated: 399
    });
    expect(verdict.unverifiable.listed[0]).toMatchObject({
      code: "clipped",
      element: { name: "a text", path: "main > p" }
    });
    expect(verdict.ok).toBe(true);
  });

  it("lists at most a fixed number of unverifiable samples one by one and counts the rest", () => {
    const many = Array.from({ length: unverifiableListLimit + 5 }, (_, index) =>
      text(`m${index}`, "rgb(255, 255, 255)", { images: [true, false] })
    );
    const verdict = judgeSurface(many);
    expect(verdict.unverifiable.total).toBe(unverifiableListLimit + 5);
    expect(verdict.unverifiable.listed).toHaveLength(unverifiableListLimit);
    expect(verdict.unverifiable.truncated).toBe(5);
  });
});

describe("boundaries", () => {
  const field = (borderColour: string, patch: Partial<ContrastSample> = {}): ContrastSample => ({
    kind: "boundary",
    text: "a field",
    name: "a field",
    role: "textbox",
    path: "form > input",
    color: "rgb(228, 234, 242)",
    backgrounds: ["rgba(0, 0, 0, 0)", ground],
    images: [false, false],
    opacities: [1, 1],
    fontSizePx: 14,
    fontWeight: 400,
    control: {
      field: true,
      owes: true,
      borders: [{ side: "top", width: 1, style: "solid", color: borderColour }],
      boxShadow: "none"
    },
    ...patch
  });

  it("holds a border that is the only edge to 3:1 against the ground beside it", () => {
    expect(judgeSurface([field("rgb(122, 137, 159)")]).failures).toEqual([]);
    const [failure] = judgeSurface([field("rgb(42, 53, 68)")]).failures;
    expect(failure).toMatchObject({
      kind: "boundary",
      foreground: "rgb(42, 53, 68)",
      background: ground,
      bar: 3
    });
    expect(failure?.ratio).toBeLessThan(3);
  });

  it("lets a fill that stands out be the edge", () => {
    const filled = field("rgb(42, 53, 68)", {
      backgrounds: ["rgb(91, 141, 239)", ground],
      control: {
        field: false,
        owes: true,
        borders: [{ side: "top", width: 1, style: "solid", color: "rgb(42, 53, 68)" }],
        boxShadow: "none"
      }
    });
    expect(judgeSurface([filled]).failures).toEqual([]);
  });

  it("counts a solid ring drawn with a shadow, and not a soft shadow", () => {
    const ring = (shadow: string) =>
      field("rgba(0, 0, 0, 0)", {
        control: { field: false, owes: true, borders: [], boxShadow: shadow }
      });
    expect(judgeSurface([ring("rgb(122, 137, 159) 0px 0px 0px 1px")])).toMatchObject({
      failures: [],
      checked: { boundary: 1 }
    });
    // A drop shadow draws no edge: the control is not a subject of the rule.
    expect(
      judgeSurface([
        text("something else", "rgb(228, 234, 242)"),
        ring("rgba(0, 0, 0, 0.4) 0px 4px 8px 0px")
      ])
    ).toMatchObject({
      // (a page that read nothing at all would fail: this one read its text)
      failures: [],
      checked: { boundary: 0, text: 1 }
    });
  });

  it("counts the box that holds a bare field as its edge, at its own depth", () => {
    const boxed = field("rgb(42, 53, 68)", {
      backgrounds: ["rgba(0, 0, 0, 0)", "rgba(0, 0, 0, 0)", ground],
      images: [false, false, false],
      opacities: [1, 1, 1],
      control: {
        field: true,
        owes: true,
        borders: [],
        boxShadow: "none",
        wrappers: [
          {
            depth: 1,
            borders: [{ side: "left", width: 1, style: "solid", color: "rgb(122, 137, 159)" }],
            boxShadow: "none"
          }
        ]
      }
    });
    expect(judgeSurface([boxed]).failures).toEqual([]);
  });
});

describe("focus", () => {
  it("passes an outline or a ring of 3:1 beside the control", () => {
    expect(
      judgeSurface([
        focus("outline", {
          outlineStyle: "solid",
          outlineWidth: "2px",
          outlineOffset: "2px",
          outlineColor: "rgb(91, 141, 239)"
        })
      ]).failures
    ).toEqual([]);
    expect(
      judgeSurface([focus("ring", { boxShadow: "rgb(91, 141, 239) 0px 0px 0px 2px" })]).failures
    ).toEqual([]);
  });

  it("fails an indicator under 3:1 with its colours, a missing one with nothing drawn", () => {
    const [weak] = judgeSurface([
      focus("weak", {
        outlineStyle: "solid",
        outlineWidth: "2px",
        outlineOffset: "2px",
        outlineColor: "rgb(40, 53, 72)"
      })
    ]).failures;
    expect(weak).toMatchObject({ foreground: "rgb(40, 53, 72)", bar: 3 });
    expect(weak?.detail).toContain("outline 2px");
    const [none] = judgeSurface([focus("none", null)]).failures;
    expect(none).toMatchObject({ foreground: null, background: null, ratio: null });
  });

  it("reads a ring an inset shadow draws against the control's own fill", () => {
    const sample = focus("inset", { boxShadow: "rgb(91, 141, 239) 0px 0px 0px 2px inset" });
    expect(judgeSurface([sample]).failures).toEqual([]);
  });

  it("reads a border or a fill that changes on focus", () => {
    expect(
      judgeSurface([
        focus("border", {
          borderColor: "rgb(91, 141, 239)|rgb(91, 141, 239)|rgb(91, 141, 239)|rgb(91, 141, 239)",
          borderWidth: "1px|1px|1px|1px"
        })
      ]).failures
    ).toEqual([]);
    expect(judgeSurface([focus("fill", { background: "rgb(91, 141, 239)" })]).failures).toEqual([]);
    expect(
      judgeSurface([focus("subtle fill", { background: "rgb(30, 38, 50)" })]).failures[0]
    ).toMatchObject({ kind: "focus" });
  });

  it("finds the ring a box around the control draws", () => {
    const wrapped = focus("wrapped", { boxShadow: "rgb(91, 141, 239) 0px 0px 0px 2px" }, 1);
    wrapped.backgrounds = ["rgba(0, 0, 0, 0)", "rgba(0, 0, 0, 0)", ground];
    wrapped.images = [false, false, false];
    wrapped.opacities = [1, 1, 1];
    expect(judgeSurface([wrapped]).failures).toEqual([]);
  });

  it("lists the browser's own ring and a control that took no focus, never as a pass", () => {
    const native = judgeSurface([
      focus("native", {
        outlineStyle: "auto",
        outlineWidth: "1px",
        outlineColor: "rgb(16, 16, 16)"
      })
    ]);
    expect(native.unverifiable.listed[0]?.code).toBe("native-focus-ring");
    expect(native.checked.focus).toBe(0);
    const lost = focus("lost", null);
    lost.focus = { took: false, levels: [] };
    expect(judgeSurface([lost]).unverifiable.listed[0]?.code).toBe("focus-lost");
  });
});

describe("shadows", () => {
  it("parses the layers of a computed box-shadow, including colours with spaces and parentheses", () => {
    expect(
      parseShadows("rgba(0, 0, 0, 0) 0px 0px 0px 0px, rgb(91, 141, 239) 0px 0px 0px 3px inset")
    ).toEqual([
      expect.objectContaining({ x: 0, spread: 0, inset: false }),
      expect.objectContaining({
        spread: 3,
        inset: true,
        colour: expect.objectContaining({ b: 239 })
      })
    ]);
    expect(parseShadows("none")).toEqual([]);
  });
});

describe("the verdict's shape", () => {
  const samples = [
    text("fail", "rgb(58, 70, 88)"),
    text("pass", "rgb(228, 234, 242)"),
    focus("none", null)
  ];

  it("is the same for the same reading, in the page's order", () => {
    expect(judgeSurface(samples)).toEqual(judgeSurface(structuredClone(samples)));
    expect(judgeSurface(samples).failures.map((failure) => failure.kind)).toEqual([
      "text",
      "focus"
    ]);
  });

  it("names the element by role, name and short selector, and reads as one sentence and one count line", () => {
    const verdict = judgeSurface(samples);
    const [failure] = verdict.failures;
    expect(describeElement(failure!.element)).toBe('p "fail" (section > p)');
    expect(contrastFailureText(failure!)).toBe(
      'text p "fail" (section > p): rgb(58, 70, 88) on rgb(23, 30, 40) is 1.75:1, the bar is 4.5:1 (AA text, 4.5:1 (WCAG 1.4.3))'
    );
    expect(contrastSummaryLine(verdict)).toBe("2 failure(s) in 2 text, 1 focus samples");
    expect(verdict).toMatchObject({ asked: true, ok: false });
  });
});
