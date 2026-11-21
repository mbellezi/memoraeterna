import { describe, expect, it } from "vitest";

import {
  harnessShotName,
  legacyShotName,
  parseHarnessShotName,
  parseInteraction,
  parseStep,
  sidecarName,
  type ShotName
} from "./names";

const shot: ShotName = {
  mode: "success",
  theme: "dark",
  width: 1440,
  locale: "pt-BR",
  variant: null,
  state: null,
  reducedMotion: false,
  vision: null
};

describe("the legacy file names stay as they were", () => {
  it("is <mode>-<theme>-<width>.png, with -focus under --focus", () => {
    expect(legacyShotName({ mode: "error", theme: "light", width: 960 }, false)).toBe(
      "error-light-960.png"
    );
    expect(legacyShotName({ mode: "success", theme: "dark", width: 1440 }, true)).toBe(
      "success-dark-1440-focus.png"
    );
  });
});

describe("the harness file names state every dimension that was rendered", () => {
  it("starts with the legacy stem, then locale, variant, state, motion and filter in that order", () => {
    expect(harnessShotName(shot)).toBe("success-dark-1440.pt-BR.png");
    expect(
      harnessShotName({
        ...shot,
        variant: "neighbours-40",
        state: "focus",
        reducedMotion: true,
        vision: "greyscale"
      })
    ).toBe("success-dark-1440.pt-BR.neighbours-40.focus.reduced-motion.greyscale.png");
    expect(sidecarName({ ...shot, variant: "ramo-300rows" })).toBe(
      "success-dark-1440.pt-BR.ramo-300rows.json"
    );
  });

  it("is told apart by every dimension: no two different renders share a name", () => {
    const names = new Set<string>();
    for (const locale of ["pt-BR", "en"] as const)
      for (const theme of ["dark", "light"] as const)
        for (const variant of [null, "neighbours-11", "neighbours-40"])
          for (const vision of [null, "deutan"] as const)
            names.add(harnessShotName({ ...shot, locale, theme, variant, vision }));
    expect(names.size).toBe(2 * 2 * 3 * 2);
  });

  it("parses back to what it was built from, and refuses what is not one", () => {
    const full: ShotName = {
      ...shot,
      locale: "en",
      variant: "ramo-40topics",
      state: "selected",
      reducedMotion: true,
      vision: "protan"
    };
    expect(parseHarnessShotName(harnessShotName(full))).toEqual(full);
    expect(parseHarnessShotName(harnessShotName(shot))).toEqual(shot);
    expect(parseHarnessShotName("success-dark-1440.png")).toBeNull();
    expect(parseHarnessShotName("success-dark-1440-focus.png")).toBeNull();
    expect(parseHarnessShotName("success-dark-1440.xx.png")).toBeNull();
    expect(parseHarnessShotName("success-dark-1440.pt-BR.json")).toBeNull();
    expect(parseHarnessShotName("contact-sheet.pt-BR.png")).toBeNull();
  });
});

describe("interaction states", () => {
  it("reads hover, click, focus, key and wait steps in order", () => {
    expect(parseInteraction('selected=click:[data-dot="3"];key:ArrowRight;wait:100')).toEqual({
      name: "selected",
      source: 'click:[data-dot="3"];key:ArrowRight;wait:100',
      steps: [
        { kind: "click", selector: '[data-dot="3"]' },
        { kind: "key", key: "ArrowRight", keyCode: "Right", modifiers: [] },
        { kind: "wait", ms: 100 }
      ],
      unchanged: []
    });
  });

  it("maps keys to Electron's names, with modifiers, and a letter", () => {
    expect(parseStep("key:Shift+Tab")).toEqual({
      kind: "key",
      key: "Tab",
      keyCode: "Tab",
      modifiers: ["Shift"]
    });
    expect(parseStep("key:Esc")).toMatchObject({ keyCode: "Escape" });
    expect(parseStep("key:a")).toMatchObject({ keyCode: "A" });
  });

  it("refuses a malformed state instead of capturing something else", () => {
    expect(() => parseInteraction("nothing")).toThrow("--interact is <name>=");
    expect(() => parseInteraction("Hover=hover:a")).toThrow("lower-case");
    expect(() => parseInteraction("focus=hover:a")).toThrow("reserved");
    expect(() => parseInteraction("greyscale=hover:a")).toThrow("reserved");
    expect(() => parseInteraction("neighbours-11=hover:a")).toThrow("variant name");
    expect(() => parseInteraction("x=")).toThrow("no steps");
    expect(() => parseStep("hover:")).toThrow("needs a CSS selector");
    expect(() => parseStep("wait:5000")).toThrow("0 to 2000");
    expect(() => parseStep("key:Hyper+a")).toThrow("Unknown key modifier");
    expect(() => parseStep("key:Foo")).toThrow("Unknown key Foo");
    expect(() => parseStep("tap:a")).toThrow("Unknown step tap");
  });
});
