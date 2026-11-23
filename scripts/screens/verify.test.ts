import { describe, expect, it } from "vitest";

import type { MountResult } from "./harness";
import {
  buildSidecar,
  determinismFailures,
  determinismNearEqual,
  determinismNearEqualTotal,
  determinismNearEqualWords,
  labelDriftLimitPx,
  timingLines,
  verifyRendered,
  type CaptureLine,
  type CheckedResult,
  type DeterminismLine
} from "./verify";

const result = (patch: Partial<CheckedResult> = {}): CheckedResult => ({
  surface: "dial",
  mode: "success",
  theme: "dark",
  width: 1440,
  locale: "pt-BR",
  frame: "own",
  state: "success",
  signature: "1:a",
  ok: true,
  reasons: [],
  fits: [],
  missing: [],
  pageErrors: [],
  rendered: {
    htmlLang: "pt-BR",
    themeClass: "dark",
    innerWidth: 1440,
    innerHeight: 900,
    devicePixelRatio: 1,
    reducedMotion: false,
    expectsBlank: false,
    scrollbarGutterPx: 0,
    clock: {
      startedAt: "2026-11-23T15:00:00.002Z",
      zone: "America/Sao_Paulo",
      localPinned: "2026-11-23 12:00",
      locale: "pt-BR"
    }
  },
  variant: { requested: "neighbours-40", consumed: "neighbours-40" },
  timing: { frameMs: 31.04, layoutMs: 40.26, paintMs: 210, source: "frame" },
  driftPx: 0.8,
  motion: null,
  ...patch
});

const expected = { locale: "pt-BR", reducedMotion: false } as const;

describe("what the page must say it rendered", () => {
  it("passes a capture whose reading matches the plan", () => {
    expect(verifyRendered(result(), expected)).toEqual([]);
  });

  it("fails a capture whose page has a scrollbar that takes layout width (11 px classic bar)", () => {
    const rendered = result().rendered!;
    expect(
      verifyRendered(result({ rendered: { ...rendered, scrollbarGutterPx: 11 } }), expected)
    ).toEqual([
      "dial success dark 1440 neighbours-40: a scrollbar takes 11 px of layout: the capture did not get the one scrollbar mode (none), so its widths depend on the system"
    ]);
  });

  it("fails a capture whose page did not render at the pinned instant, zone and locale (SCLOCK)", () => {
    const rendered = result().rendered!;
    const at = (clock: Partial<typeof rendered.clock>) =>
      verifyRendered(
        result({ rendered: { ...rendered, clock: { ...rendered.clock, ...clock } } }),
        expected
      );
    expect(at({ startedAt: "2026-11-23T15:00:00.099Z" })).toEqual([]);
    expect(at({ startedAt: "2026-11-23T15:00:00.100Z" })).toEqual([
      "dial success dark 1440 neighbours-40: the clock read 2026-11-23T15:00:00.100Z at the mount, not the pinned 2026-11-23T12:00:00-03:00"
    ]);
    expect(at({ startedAt: "2026-11-23T14:59:59.999Z" })).toHaveLength(1);
    // The machine's own clock, in another zone, a calendar day later.
    expect(
      at({
        startedAt: "2026-11-24T08:25:00.000Z",
        zone: "Asia/Tokyo",
        localPinned: "2026-11-24 00:00",
        locale: "en-US"
      })
    ).toEqual([
      "dial success dark 1440 neighbours-40: the clock read 2026-11-24T08:25:00.000Z at the mount, not the pinned 2026-11-23T12:00:00-03:00",
      "dial success dark 1440 neighbours-40: the page's time zone is Asia/Tokyo, not the pinned America/Sao_Paulo",
      "dial success dark 1440 neighbours-40: the pinned instant reads 2026-11-24 00:00 in the page, not 2026-11-23 12:00",
      "dial success dark 1440 neighbours-40: the page's default locale is en-US, not the run's pt-BR"
    ]);
    const unpinned: Partial<typeof rendered> = { ...rendered };
    delete unpinned.clock;
    expect(verifyRendered(result({ rendered: unpinned as typeof rendered }), expected)).toEqual([
      "dial success dark 1440 neighbours-40: the page reported no clock: it was not pinned"
    ]);
  });

  it("fails a silent fallback to another locale, theme, width or motion setting", () => {
    const rendered = result().rendered!;
    const reasons = verifyRendered(
      result({
        rendered: {
          ...rendered,
          htmlLang: "en",
          themeClass: "light",
          innerWidth: 960,
          reducedMotion: true
        }
      }),
      expected
    );
    expect(reasons).toEqual([
      "dial success dark 1440 neighbours-40: rendered in en, expected pt-BR",
      "dial success dark 1440 neighbours-40: theme class is light, expected dark",
      "dial success dark 1440 neighbours-40: viewport is 960 px wide, expected 1440",
      "dial success dark 1440 neighbours-40: prefers-reduced-motion is reduce, expected no-preference"
    ]);
    expect(
      verifyRendered(result({ rendered: { ...rendered, themeClass: "both" } }), expected)[0]
    ).toContain("theme class is both");
  });

  it("fails a page that reported nothing", () => {
    const bare: Partial<CheckedResult> = result();
    delete bare.rendered;
    expect(verifyRendered(bare as CheckedResult, expected)).toEqual([
      "dial success dark 1440 neighbours-40: the page reported nothing about what it rendered"
    ]);
  });

  it("holds the label drift to the design's 2 px", () => {
    expect(labelDriftLimitPx).toBe(2);
    expect(verifyRendered(result({ driftPx: 2 }), expected)).toEqual([]);
    expect(verifyRendered(result({ driftPx: 2.31 }), expected)[0]).toContain(
      "label drift 2.31 px exceeds 2 px"
    );
    expect(verifyRendered(result({ driftPx: null }), expected)).toEqual([]);
  });

  it("fails any transition or animation left in a reduced-motion run", () => {
    const rendered = { ...result().rendered!, reducedMotion: true };
    const reduced = { locale: "pt-BR", reducedMotion: true } as const;
    expect(
      verifyRendered(
        result({ rendered, motion: { transitions: 0, animations: 0, samples: [] } }),
        reduced
      )
    ).toEqual([]);
    expect(
      verifyRendered(
        result({
          rendered,
          motion: { transitions: 2, animations: 1, samples: ["div.a transition opacity 0.16s"] }
        }),
        reduced
      )[0]
    ).toContain("motion under reduced motion (2 transitions, 1 animations): div.a transition");
  });
});

describe("the sidecar", () => {
  const capture: CaptureLine = {
    index: 0,
    kind: "base",
    file: "dial/success-dark-1440.pt-BR.neighbours-40.png",
    sidecar: "dial/success-dark-1440.pt-BR.neighbours-40.json",
    state: null,
    vision: null,
    size: { width: 1440, height: 900 }
  };
  const context = {
    run: "20261121-000000",
    commit: "abc",
    dirty: false,
    locale: "pt-BR",
    reducedMotion: false,
    focus: null
  } as const;

  it("states what was rendered, read back from the page, and that it is verified", () => {
    const sidecar = buildSidecar(capture, result(), context);
    expect(sidecar).toMatchObject({
      schema: 1,
      file: "success-dark-1440.pt-BR.neighbours-40.png",
      surface: "dial",
      mode: "success",
      theme: "dark",
      width: 1440,
      locale: "pt-BR",
      fixtureLanguage: "pt-BR",
      variant: { requested: "neighbours-40", consumed: "neighbours-40" },
      state: null,
      vision: null,
      reducedMotion: false,
      labelDriftPx: 0.8,
      verified: true,
      problems: [],
      commit: "abc",
      dirty: false,
      clock: { instant: "2026-11-23T12:00:00-03:00", zone: "America/Sao_Paulo" }
    });
    expect(sidecar.rendered?.clock.localPinned).toBe("2026-11-23 12:00");
    expect(sidecar.rendered?.innerWidth).toBe(1440);
  });

  it("says English fixture text for es, fr and it, and keeps a vision copy's source", () => {
    const sidecar = buildSidecar(
      {
        ...capture,
        kind: "vision",
        vision: "deutan",
        source: capture.file,
        file: "dial/success-dark-1440.es.neighbours-40.deutan.png"
      },
      result(),
      { ...context, locale: "es" }
    );
    expect(sidecar.fixtureLanguage).toBe("en");
    expect(sidecar.vision).toBe("deutan");
    expect(sidecar.derivedFrom).toBe("success-dark-1440.pt-BR.neighbours-40.png");
  });

  it("is not verified when the page disagrees with the plan, the surface failed, or a step did", () => {
    const rendered = { ...result().rendered!, themeClass: "light" as const };
    const wrong = buildSidecar(capture, result({ rendered }), context);
    expect(wrong.verified).toBe(false);
    expect(wrong.problems).toEqual(["theme class is light, expected dark"]);
    expect(
      buildSidecar(
        capture,
        result({
          ok: false,
          reasons: ["the surface never read the variant neighbours-40 (screenVariant())"]
        }),
        context
      ).verified
    ).toBe(false);
    const step = buildSidecar(
      {
        ...capture,
        kind: "interaction",
        state: "hover",
        steps: "hover:x",
        problems: ["hover: no element matches x"]
      },
      result(),
      context
    );
    expect(step.problems).toEqual(["hover: no element matches x"]);
    expect(step.interaction).toEqual({ name: "hover", steps: "hover:x" });
  });

  it("records the focus selector for a --focus capture", () => {
    expect(
      buildSidecar({ ...capture, kind: "focus", state: "focus" }, result(), {
        ...context,
        focus: "#chart"
      }).focus
    ).toBe("#chart");
  });
});

describe("the timing log and the determinism verdicts", () => {
  const line = (patch: Partial<DeterminismLine> = {}): DeterminismLine => ({
    index: 0,
    surface: "dial",
    mode: "success",
    theme: "dark",
    width: 1440,
    variant: "neighbours-40",
    dom: { same: true, message: null, lines: [10, 10] },
    pixels: null,
    secondOk: true,
    secondReasons: [],
    timing: [null, { frameMs: 1, layoutMs: 33.33, paintMs: 2, source: "frame" }],
    same: true,
    ...patch
  });

  it("logs the state's layout time, the label drift and the second render's time per capture", () => {
    expect(timingLines([result()], [line()])).toEqual([
      {
        surface: "dial",
        variant: "neighbours-40",
        mode: "success",
        theme: "dark",
        width: 1440,
        frameMs: 31,
        layoutMs: 40.3,
        paintMs: 210,
        source: "frame",
        labelDriftPx: 0.8,
        secondLayoutMs: 33.3
      }
    ]);
    const bare: Partial<CheckedResult> = result();
    delete bare.timing;
    delete bare.driftPx;
    expect(timingLines([bare as CheckedResult], [])[0]).toMatchObject({
      layoutMs: null,
      source: "none",
      labelDriftPx: null,
      secondLayoutMs: null
    });
  });

  it("names the first place of a render that was not the same twice", () => {
    expect(determinismFailures([line()])).toEqual([]);
    const failures = determinismFailures([
      line({
        same: false,
        dom: {
          same: false,
          message: "DOM differs at line 4, column 16, main > svg",
          lines: [10, 10]
        },
        pixels: {
          reason: "pixel",
          x: 3,
          y: 4,
          expected: [1, 2, 3, 255],
          actual: [9, 9, 9, 255],
          count: 7
        }
      })
    ]);
    expect(failures).toEqual([
      "dial success dark 1440 neighbours-40: not deterministic: DOM differs at line 4, column 16, main > svg; pixels differ first at x 3, y 4: first render rgba(1,2,3,255), second render rgba(9,9,9,255); 7 pixels differ in all"
    ]);
    expect(
      determinismFailures([
        line({ same: false, secondOk: false, secondReasons: ["error shows no alert"] })
      ])[0]
    ).toContain("the second render failed: error shows no alert");
  });

  it("reports a near-equal pair (antialiasing) as passed, with its count (T213 round 6)", () => {
    const near = line({
      pixels: {
        reason: "pixel",
        x: 1149,
        y: 37,
        expected: [28, 36, 49, 255],
        actual: [29, 37, 49, 255],
        count: 22,
        maxDelta: 1,
        nearEqual: true
      }
    });
    expect(determinismFailures([near])).toEqual([]);
    expect(determinismNearEqual([near])).toEqual([
      "  determinism dial success dark 1440 neighbours-40: near-equal: 22 px, max Δ1"
    ]);
    expect(determinismNearEqual([line()])).toEqual([]);
  });

  it("totals the near-equal pairs for the top of check.json and the summary line (round 7)", () => {
    const near = (count: number) =>
      line({
        pixels: {
          reason: "pixel",
          x: 0,
          y: 0,
          expected: null,
          actual: null,
          count,
          maxDelta: 1,
          nearEqual: true
        }
      });
    const failed = line({
      same: false,
      pixels: { reason: "pixel", x: 0, y: 0, expected: null, actual: null, count: 9, maxDelta: 4 }
    });
    const total = determinismNearEqualTotal([near(22), line(), near(5), failed]);
    expect(total).toEqual({ jobs: 2, pixels: 27, largest: 22 });
    expect(determinismNearEqualWords(total)).toBe(
      "; determinism near-equal: 2 jobs, 27 px (largest 22)"
    );
    expect(determinismNearEqualTotal([line()])).toEqual({ jobs: 0, pixels: 0, largest: 0 });
    expect(determinismNearEqualWords({ jobs: 1, pixels: 22, largest: 22 })).toBe(
      "; determinism near-equal: 1 job, 22 px (largest 22)"
    );
  });
});

// A MountResult has no required harness field: a legacy run's lines still type-check.
const legacy: MountResult = {
  surface: "a",
  mode: "error",
  theme: "light",
  locale: "en",
  frame: "own",
  state: "error",
  signature: "",
  ok: true,
  reasons: [],
  fits: [],
  missing: [],
  pageErrors: []
};
void legacy;

describe("a reduced-motion run needs its reading", () => {
  it("fails a page that reported no motion reading under --reduced-motion", () => {
    const reduced = { locale: "pt-BR", reducedMotion: true } as const;
    const rendered = { ...result().rendered!, reducedMotion: true };
    const bare: Partial<CheckedResult> = result({ rendered });
    delete bare.motion;
    expect(verifyRendered(bare as CheckedResult, reduced)).toEqual([
      "dial success dark 1440 neighbours-40: a reduced-motion run, and the page reported no motion reading"
    ]);
    expect(verifyRendered(result({ rendered, motion: null }), reduced)).toHaveLength(1);
  });
});
