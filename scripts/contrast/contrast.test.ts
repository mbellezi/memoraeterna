import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  checkRuntimeOpacity,
  checkTokens,
  contract,
  contrastRatio,
  deltaE2000,
  deltaE2000Lab,
  distanceContract,
  failureCount,
  findRuntimeOpacity,
  formatReport,
  formatRuntimeOpacityReport,
  kindCvdEnforced,
  parseCssBlocks,
  parseHexColour,
  parseTokenSets,
  trackedOpacityConstants,
  type ContrastRule
} from "./contrast.ts";

const rules: readonly ContrastRule[] = [
  {
    id: "text",
    description: "text on surfaces",
    foreground: /^--text-[a-z]+$/u,
    background: /^--surface-[a-z]+$/u,
    minimum: 4.5
  },
  {
    id: "glyph",
    description: "glyphs on surfaces",
    foreground: /^--object-[a-z]+$/u,
    background: /^--surface-[a-z]+$/u,
    minimum: 3
  }
];

/** A passing stylesheet: dark text on a light surface, light text on a dark surface. */
function stylesheet(overrides: { light?: string; dark?: string; system?: string } = {}) {
  return `
    :root {
      --surface-canvas: #ffffff;
      --text-primary: #111111;
      --object-source: #6b6b6b;
      --space-1: 0.25rem;
      ${overrides.light ?? ""}
    }
    .dark {
      --surface-canvas: #000000;
      --text-primary: #eeeeee;
      --object-source: #999999;
      ${overrides.dark ?? ""}
    }
    @media (prefers-color-scheme: dark) {
      :root:not(.light):not(.dark) {
        --surface-canvas: #000000;
        --text-primary: #eeeeee;
        --object-source: #999999;
        ${overrides.system ?? ""}
      }
    }
  `;
}

describe("parseHexColour", () => {
  it("reads #rgb and #rrggbb and rejects everything it cannot check", () => {
    expect(parseHexColour("#fff")).toEqual({ r: 255, g: 255, b: 255 });
    expect(parseHexColour("#07707F")).toEqual({ r: 7, g: 112, b: 127 });
    expect(parseHexColour("#07707f80")).toBeNull();
    expect(parseHexColour("rgb(0, 0, 0)")).toBeNull();
    expect(parseHexColour("var(--x)")).toBeNull();
    expect(parseHexColour("#ggg")).toBeNull();
  });
});

describe("contrastRatio", () => {
  const colour = (hex: string) => parseHexColour(hex)!;

  it("matches the WCAG reference values", () => {
    expect(contrastRatio(colour("#000000"), colour("#ffffff"))).toBeCloseTo(21, 5);
    expect(contrastRatio(colour("#ffffff"), colour("#ffffff"))).toBeCloseTo(1, 5);
    // #767676 on white is the well-known smallest grey that passes AA for body text.
    expect(contrastRatio(colour("#767676"), colour("#ffffff"))).toBeCloseTo(4.54, 2);
  });

  it("does not depend on which colour is the foreground", () => {
    expect(contrastRatio(colour("#07707f"), colour("#f5f7f9"))).toBeCloseTo(
      contrastRatio(colour("#f5f7f9"), colour("#07707f")),
      10
    );
  });
});

describe("parseCssBlocks", () => {
  it("ignores comments and keeps semicolons and braces inside strings and parentheses", () => {
    const [block] = parseCssBlocks(`
      /* :root { --ignored: #000000; } */
      :root { --font: "a;b{c}", serif; --url: url(data:image/png;base64,AAA); --kept: #123456 }
    `);
    expect(block?.prelude).toBe(":root");
    expect([...(block?.declarations.keys() ?? [])]).toEqual(["--font", "--url", "--kept"]);
    expect(block?.declarations.get("--font")).toBe('"a;b{c}", serif');
    expect(block?.declarations.get("--kept")).toBe("#123456");
  });

  it("nests blocks inside at-rules", () => {
    const [media] = parseCssBlocks("@media (a: b) { .x { --y: #fff; } }");
    expect(media?.prelude).toBe("@media (a: b)");
    expect(media?.children[0]?.prelude).toBe(".x");
  });
});

describe("parseTokenSets", () => {
  it("separates the light, dark and system-dark colour tokens and ignores other tokens", () => {
    const sets = parseTokenSets(`
      :root { --surface-canvas: #ffffff; --space-1: 0.25rem; --motion-fast: 120ms; }
      .dark, .graph-surface { --surface-canvas: #000000; }
      @media (prefers-color-scheme: dark) { :root:not(.light):not(.dark) { --surface-canvas: #010101; } }
      @media (prefers-reduced-motion: reduce) { :root { --motion-fast: 0ms; } }
    `);
    expect([...sets.light]).toEqual([["--surface-canvas", "#ffffff"]]);
    expect([...sets.dark]).toEqual([["--surface-canvas", "#000000"]]);
    expect([...sets.systemDark]).toEqual([["--surface-canvas", "#010101"]]);
    expect(sets.problems).toEqual([]);
  });

  it("reports colour tokens under selectors it cannot classify", () => {
    const sets = parseTokenSets(`
      :root { --surface-canvas: #ffffff; }
      .sepia { --surface-canvas: #f4ecd8; }
      @media (prefers-color-scheme: dark) { .x { --surface-canvas: #000000; } }
    `);
    expect(sets.problems).toHaveLength(2);
    expect(sets.problems.join("\n")).toContain('".sepia"');
    expect(sets.problems.join("\n")).toContain("in the dark media query");
  });
});

describe("checkTokens", () => {
  it("passes when every pair meets its minimum in both themes", () => {
    const result = checkTokens(stylesheet(), rules);
    expect(result.failures).toEqual([]);
    expect(result.problems).toEqual([]);
    // text + glyph, each in light and dark.
    expect(result.pairs).toHaveLength(4);
  });

  it("lists a failing light pair with the tokens, colours and ratio", () => {
    const result = checkTokens(stylesheet({ light: "--text-primary: #777777;" }), rules);
    expect(result.failures).toHaveLength(1);
    const [failure] = result.failures;
    expect(failure).toMatchObject({
      theme: "light",
      foreground: "--text-primary",
      background: "--surface-canvas",
      foregroundValue: "#777777"
    });
    expect(failure?.ratio).toBeCloseTo(4.48, 2);
    const report = formatReport(result);
    expect(report).toContain("FAIL");
    expect(report).toContain(
      "light --text-primary (#777777) on --surface-canvas (#ffffff): 4.47:1"
    );
    expect(report).toContain("needs 4.5:1");
    expect(report).toContain("1 failing pair(s)");
  });

  it("checks the dark theme separately from the light theme", () => {
    const result = checkTokens(
      stylesheet({
        dark: "--text-primary: #555555;",
        system: "--text-primary: #555555;"
      }),
      rules
    );
    expect(result.failures.map((failure) => failure.theme)).toEqual(["dark"]);
    expect(result.problems).toEqual([]);
  });

  it("uses the lower glyph minimum only for glyph rules", () => {
    // 3.5:1 passes as a glyph (3:1) but would fail as body text (4.5:1).
    const glyphOnly = checkTokens(stylesheet({ light: "--object-source: #858585;" }), rules);
    expect(glyphOnly.failures).toEqual([]);
    const asText = checkTokens(stylesheet({ light: "--text-primary: #858585;" }), rules);
    expect(asText.failures.map((failure) => failure.foreground)).toEqual(["--text-primary"]);
  });

  it("rejects values the check cannot read", () => {
    const result = checkTokens(
      stylesheet({ light: "--text-secondary: rgb(0, 0, 0); --object-note: #11223380;" }),
      rules
    );
    expect(result.problems.join("\n")).toContain("--text-secondary");
    expect(result.problems.join("\n")).toContain("--object-note");
    expect(result.problems.join("\n")).toContain("opaque");
  });

  it("requires the same colour tokens in both themes", () => {
    const missingDark = checkTokens(stylesheet({ light: "--text-secondary: #222222;" }), rules);
    expect(missingDark.problems).toContain("--text-secondary: defined for light but not for dark");
    const missingLight = checkTokens(
      stylesheet({ dark: "--text-secondary: #dddddd;", system: "--text-secondary: #dddddd;" }),
      rules
    );
    expect(missingLight.problems).toContain("--text-secondary: defined for dark but not for light");
  });

  it("requires the system fallback to match the dark theme", () => {
    const drifted = checkTokens(stylesheet({ system: "--surface-canvas: #0a0a0a;" }), rules);
    expect(drifted.problems).toContain(
      "--surface-canvas: the system dark fallback differs from the .dark theme"
    );
    // Dropping a token from .dark alone leaves both a parity gap and a fallback that differs.
    const missing = checkTokens(stylesheet().replace("--text-primary: #eeeeee;", ""), rules);
    expect(missing.problems).toContain("--text-primary: defined for light but not for dark");
    expect(missing.problems).toContain(
      "--text-primary: the system dark fallback differs from the .dark theme"
    );
  });

  it("flags a colour token that no rule covers, except decorative ones", () => {
    const uncovered = checkTokens(
      stylesheet({
        light: "--accent-soft: #eeeeee; --border-subtle: #dddddd;",
        dark: "--accent-soft: #111111; --border-subtle: #222222;",
        system: "--accent-soft: #111111; --border-subtle: #222222;"
      }),
      rules
    );
    expect(uncovered.problems).toContain(
      "--accent-soft: colour token is not part of any contrast rule"
    );
    expect(uncovered.problems.join("\n")).not.toContain("--border-subtle");
  });

  it("flags a rule that matches no tokens, which means tokens were renamed", () => {
    const result = checkTokens(stylesheet(), [
      ...rules,
      { ...rules[0]!, id: "renamed", foreground: /^--ink-[a-z]+$/u }
    ]);
    expect(result.problems).toContain('rule "renamed" matched no token pair (renamed tokens?)');
  });

  it("asks neighbouring topic colours to differ by CIEDE2000 20, the last against the first", () => {
    const topics = (values: string[]) =>
      values.map((value, index) => `--graph-topic-${index + 1}: ${value};`).join("\n");
    const topicRules: readonly ContrastRule[] = [
      ...rules,
      {
        id: "topic",
        description: "topic dots",
        foreground: /^--graph-topic-\d+$/u,
        background: /^--surface-[a-z]+$/u,
        minimum: 1
      }
    ];
    const apart = topics(["#3d6f9e", "#a0522d", "#3f7f4f"]);
    const sheet = (light: string, dark = apart) => stylesheet({ light, dark, system: dark });
    expect(checkTokens(sheet(apart), topicRules).problems).toEqual([]);
    // Two blues side by side read as one topic.
    expect(
      checkTokens(sheet(topics(["#3d6f9e", "#3f6ea0", "#3f7f4f"])), topicRules).problems
    ).toEqual([
      expect.stringMatching(
        /^light --graph-topic-1 and --graph-topic-2: CIEDE2000 [0-9.]+ is below 20$/u
      )
    ]);
    // The last index sits next to the first when the indices wrap.
    expect(
      checkTokens(sheet(topics(["#3d6f9e", "#a0522d", "#3e6f9f"])), topicRules).problems.join("\n")
    ).toContain("light --graph-topic-3 and --graph-topic-1");
    // A gap in the numbering is named, in the theme where it is.
    const gap = "--graph-topic-1: #3d6f9e;\n--graph-topic-3: #3f7f4f;";
    expect(checkTokens(sheet(gap, gap), topicRules).problems).toContain(
      "--graph-topic-2: missing in light (topic colours count from 1)"
    );
  });
});

describe("aliases", () => {
  it("resolve to the hex value of the token they name, in each theme", () => {
    const result = checkTokens(
      stylesheet({
        light: "--surface-soft: #f0f0f0; --text-secondary: var(--text-primary);",
        dark: "--surface-soft: #101010; --text-secondary: var(--text-primary);",
        system: "--surface-soft: #101010; --text-secondary: var(--text-primary);"
      }),
      rules
    );
    expect(result.problems).toEqual([]);
    const secondary = result.pairs.filter((pair) => pair.foreground === "--text-secondary");
    expect(secondary.map((pair) => `${pair.theme} ${pair.foregroundValue}`).sort()).toEqual([
      "dark #eeeeee",
      "dark #eeeeee",
      "light #111111",
      "light #111111"
    ]);
  });

  it("are one level deep and name an existing colour token", () => {
    const result = checkTokens(
      stylesheet({
        light: "--text-secondary: var(--text-missing); --text-tertiary: var(--text-secondary);",
        dark: "--text-secondary: #dddddd; --text-tertiary: #dddddd;",
        system: "--text-secondary: #dddddd; --text-tertiary: #dddddd;"
      }),
      rules
    );
    expect(result.problems).toEqual(
      expect.arrayContaining([
        "light --text-secondary: alias of --text-missing, which is not a colour token",
        expect.stringMatching(/^light --text-tertiary: alias of --text-secondary, whose value/u)
      ])
    );
  });
});

describe("the F6 contract rules (T197, D21)", () => {
  const tokensCss = readFileSync(
    resolve(dirname(fileURLToPath(import.meta.url)), "../../apps/desktop/src/renderer/tokens.css"),
    "utf8"
  );
  /** The failing pairs of `rule` once each declaration is replaced in every block it appears in. */
  const failingUnder = (rule: string, plants: Record<string, string>) => {
    let css = tokensCss;
    for (const [from, to] of Object.entries(plants)) {
      expect(css, from).toContain(from);
      css = css.replaceAll(from, to);
    }
    return checkTokens(css)
      .failures.filter((pair) => pair.rule.id === rule)
      .map((pair) => `${pair.theme} ${pair.foreground} on ${pair.background}`);
  };

  it("pass on the shipped tokens", () => {
    const result = checkTokens(tokensCss);
    expect(failureCount(result), formatReport(result)).toBe(0);
  });

  /** The distances of `rule` below its minimum once the declarations are replaced. */
  const distancesUnder = (rule: string, plants: Record<string, string>) => {
    let css = tokensCss;
    for (const [from, to] of Object.entries(plants)) {
      expect(css, from).toContain(from);
      css = css.replaceAll(from, to);
    }
    const result = checkTokens(css);
    return {
      result,
      below: result.distances
        .filter((distance) => distance.rule.id === rule && distance.distance < distance.minimum)
        .map(
          (distance) => `${distance.theme} ${distance.vision} ${distance.first}/${distance.second}`
        )
    };
  };

  it("kindCvd is enforced exactly when the live kinds meet D21's minima, and reported otherwise", () => {
    const result = checkTokens(tokensCss);
    const kinds = result.distances.filter((distance) => distance.rule.id === "kindCvd");
    // Six kinds, fifteen pairs, four visions, two themes.
    expect(kinds).toHaveLength(15 * 4 * 2);
    const below = kinds.filter((distance) => distance.distance < distance.minimum);
    expect(below.length === 0, formatReport(result)).toBe(kindCvdEnforced);
    expect(kindCvdEnforced ? result.reported : result.distanceFailures).toEqual([]);
  });

  it("kindCvd: F5's stance values collapse under deuteranopia (dark extends / example-of)", () => {
    const f5Dark = {
      "--stance-supports: #4fd0a0;": "--stance-supports: #5fd08f;",
      "--stance-contradicts: #ff8c72;": "--stance-contradicts: #f58b84;",
      "--stance-extends: #6aa3f5;": "--stance-extends: #7db4ee;",
      "--stance-depends-on: #ebcd68;": "--stance-depends-on: #f0a35a;",
      "--stance-example-of: #f4b9ee;": "--stance-example-of: #b9a3f0;"
    };
    const { result, below } = distancesUnder("kindCvd", f5Dark);
    expect(below).toContain("dark deutan --stance-extends/--stance-example-of");
    const ext = result.distances.find(
      (distance) =>
        distance.rule.id === "kindCvd" &&
        distance.theme === "dark" &&
        distance.vision === "deutan" &&
        distance.first === "--stance-extends" &&
        distance.second === "--stance-example-of"
    );
    expect(ext?.distance).toBeCloseTo(1.05, 1);
    // Enforced, the planted values fail the check; reported, they print and pass.
    const asReported = checkTokens(
      Object.entries(f5Dark).reduce((css, [from, to]) => css.replaceAll(from, to), tokensCss),
      contract,
      distanceContract.map((rule) => (rule.id === "kindCvd" ? { ...rule, enforced: false } : rule))
    );
    expect(asReported.distanceFailures).toEqual([]);
    expect(asReported.reported.length).toBeGreaterThan(0);
    expect(failureCount(asReported)).toBe(0);
    expect(formatReport(asReported)).toContain("REPORTED dark  deutan --stance-extends");
  });

  it("kindCvd leaves the topic tokens out: a topic equal to a kind fails nothing, and is reported", () => {
    const { result, below } = distancesUnder("kindCvd", {
      "--graph-topic-1: #3d6f9e;": "--graph-topic-1: #2b5ac3;"
    });
    expect(below).toEqual([]);
    expect(failureCount(result), formatReport(result)).toBe(0);
    const collision = result.topicKind.find(
      (distance) =>
        distance.theme === "light" &&
        distance.vision === "normal" &&
        distance.first === "--graph-topic-1" &&
        distance.second === "--stance-extends"
    );
    expect(collision?.distance).toBe(0);
    expect(formatReport(result)).toContain(
      "Topic to kind (reported only): closest light normal --graph-topic-1 (#2b5ac3) / --stance-extends (#2b5ac3): CIEDE2000 0.00."
    );
    // Twelve topics against six kinds, four visions, two themes.
    expect(result.topicKind).toHaveLength(12 * 6 * 4 * 2);
  });

  it("vizCellSteps: two adjacent cell steps too close under a CVD vision fail", () => {
    const { result, below } = distancesUnder("vizCellSteps", {
      "--viz-cell-1: #193233;": "--viz-cell-1: #1d2a33;"
    });
    expect(below).toEqual(expect.arrayContaining(["dark deutan --viz-cell-0/--viz-cell-1"]));
    expect(result.distanceFailures.length).toBeGreaterThan(0);
    // Only adjacent steps are compared: cell-0 against cell-2 is never a pair.
    expect(
      result.distances.some(
        (distance) => distance.first === "--viz-cell-0" && distance.second === "--viz-cell-2"
      )
    ).toBe(false);
  });

  it("stanceWordOnGrounds: a kind that is a glyph at 3:1 but not a word at 4.5:1 fails", () => {
    const failing = failingUnder("stanceWordOnGrounds", {
      "--stance-supports: #117950;": "--stance-supports: #2e8b57;"
    });
    expect(failing).toContain("light --stance-supports on --surface-hover");
    expect(
      checkTokens(tokensCss.replace("#117950;", "#2e8b57;")).failures.filter(
        (pair) => pair.rule.id === "stance-glyph"
      )
    ).toEqual([]);
  });

  it("borderStrongOnSurfaces: a border that passes on soft but not on hover or selected fails", () => {
    const failing = failingUnder("borderStrongOnSurfaces", {
      "--border-strong: #7a899f;": "--border-strong: #777777;"
    });
    expect(failing).toContain("dark --border-strong on --surface-hover");
    expect(failing).not.toContain("dark --border-strong on --surface-soft");
  });

  it("accentOnStateSoft: a pale accent fails on the state tints", () => {
    expect(
      failingUnder("accentOnStateSoft", { "--accent: #07707f;": "--accent: #6cc4d2;" })
    ).toContain("light --accent on --state-danger-soft");
  });

  it("dangerPair: a danger fill too light for its label fails", () => {
    expect(
      failingUnder("dangerPair", { "--state-danger: #b3261e;": "--state-danger: #e05a50;" })
    ).toEqual(["light --text-on-solid on --state-danger"]);
  });

  it("vizSeqMarks: a moved ribbon below 3:1 on the chart ground fails", () => {
    expect(
      failingUnder("vizSeqMarks", { "--viz-seq-3: #3fa0b1;": "--viz-seq-3: #8ccad6;" })
    ).toEqual(["light --viz-seq-3 on --surface-raised"]);
  });

  it("vizCellNames: a cell step under which names fall below 7:1 fails", () => {
    expect(
      failingUnder("vizCellNames", { "--viz-cell-2: #01555d;": "--viz-cell-2: #0a6a73;" })
    ).toEqual(["dark --text-primary on --viz-cell-2"]);
  });

  it("vizLeaderOnBands: a leader below 2:1 on a band fails, the band read through its alias", () => {
    expect(
      failingUnder("vizLeaderOnBands", { "--viz-leader: #56647a;": "--viz-leader: #3e4a5c;" })
    ).toEqual(
      expect.arrayContaining([
        "dark --viz-leader on --viz-band-1",
        "dark --viz-leader on --viz-band-2"
      ])
    );
  });
});

describe("runtimeOpacityAllowlist", () => {
  const file = (path: string, ...lines: string[]) => ({ path, text: lines.join("\n") });
  const sources = [
    file(
      "R/a.ts",
      "const style = { opacity: 0.4 };",
      "const full = { opacity: 1 };",
      "ctx.globalAlpha = 0.5;",
      "ctx.globalAlpha *= fade;",
      "interface Plate { globalAlpha: number; }",
      "if (ctx.globalAlpha === 1) draw();",
      "// a comment that says rgba( and color-mix( is not code",
      " * nor is rgba( inside a doc comment",
      "const fill = `rgba(${r}, ${g}, ${b}, 0.3)`;",
      'const mix = "color-mix(in srgb, var(--accent) 20%, white)";'
    ),
    file(
      "R/b.ts",
      "export const egoBackgroundOpacity = 0.16;",
      "export const somethingElseOpacity = 0.5;"
    )
  ];

  it("finds opacity literals other than 1, rgba(), globalAlpha assignments, color-mix() and the tracked constants", () => {
    expect(
      findRuntimeOpacity(sources).map(
        (finding) => `${finding.path}:${finding.line} ${finding.kind}`
      )
    ).toEqual([
      "R/a.ts:1 opacity",
      "R/a.ts:3 globalAlpha",
      "R/a.ts:4 globalAlpha",
      "R/a.ts:9 rgba",
      "R/a.ts:10 color-mix",
      "R/b.ts:1 constant"
    ]);
  });

  it("fails a use no entry lists, and passes once listed by its exact line or constant", () => {
    const empty = checkRuntimeOpacity(sources, { entries: [] });
    expect(empty.unlisted).toHaveLength(6);
    const listed = checkRuntimeOpacity(sources, {
      entries: [
        {
          path: "R/a.ts",
          lines: [
            "const style = { opacity: 0.4 };",
            "ctx.globalAlpha = 0.5;",
            "ctx.globalAlpha *= fade;",
            "const fill = `rgba(${r}, ${g}, ${b}, 0.3)`;",
            'const mix = "color-mix(in srgb, var(--accent) 20%, white)";'
          ],
          owner: "T000",
          reason: "planted"
        },
        { path: "R/b.ts", constant: "egoBackgroundOpacity", owner: "T000", reason: "planted" }
      ]
    });
    expect(listed.unlisted).toEqual([]);
    expect(listed.stale).toEqual([]);
    expect(listed.problems).toEqual([]);
    expect(formatRuntimeOpacityReport(listed)).toContain("Runtime opacity check passed: 6");
    // The same line in another file is not allowed by the entry.
    const moved = checkRuntimeOpacity([file("R/c.ts", "ctx.globalAlpha = 0.5;")], {
      entries: [
        { path: "R/a.ts", lines: ["ctx.globalAlpha = 0.5;"], owner: "T000", reason: "planted" }
      ]
    });
    expect(moved.unlisted.map((finding) => finding.path)).toEqual(["R/c.ts"]);
    expect(moved.stale).toEqual(['R/a.ts (lines): "ctx.globalAlpha = 0.5;" is no longer there']);
  });

  it("fails an entry that matches nothing any more, so the list only shrinks with its code", () => {
    const result = checkRuntimeOpacity([file("R/b.ts", "export const other = 1;")], {
      entries: [
        { path: "R/b.ts", constant: "egoBackgroundOpacity", owner: "T212", reason: "ego sigma" }
      ]
    });
    expect(result.stale).toEqual([
      "R/b.ts (egoBackgroundOpacity): the constant is no longer declared there"
    ]);
    expect(formatRuntimeOpacityReport(result)).toContain("1 stale entr(ies)");
  });

  it("refuses an entry without an owner and a reason, or with both or neither of constant and lines", () => {
    const result = checkRuntimeOpacity(sources, {
      entries: [
        { path: "R/a.ts", owner: "", reason: "", lines: ["const style = { opacity: 0.4 };"] },
        {
          path: "R/b.ts",
          owner: "T000",
          reason: "both",
          constant: "egoBackgroundOpacity",
          lines: []
        },
        { path: "R/b.ts", owner: "T000", reason: "untracked", constant: "somethingElseOpacity" }
      ]
    });
    expect(result.problems).toEqual([
      "allowlist entry R/a.ts (lines) needs an owner and a reason",
      'allowlist entry R/b.ts (egoBackgroundOpacity) needs exactly one of "constant" and "lines"',
      'allowlist entry R/b.ts (somethingElseOpacity): "somethingElseOpacity" is not a tracked constant'
    ]);
  });

  it("tracks the six sigma constants of spec 3.5 by name", () => {
    expect([...trackedOpacityConstants]).toEqual([
      "branchSuggestionOpacity",
      "branchBackgroundOpacity",
      "branchBackgroundLabelOpacity",
      "egoSuggestionOpacity",
      "egoSecondRingFade",
      "egoBackgroundOpacity"
    ]);
  });
});

describe("deltaE2000", () => {
  it("matches Sharma, Wu and Dalal's reference pairs", () => {
    // Pairs 1, 7, 16 and 25 of the published CIEDE2000 test data.
    expect(
      deltaE2000Lab({ l: 50, a: 2.6772, b: -79.7751 }, { l: 50, a: 0, b: -82.7485 })
    ).toBeCloseTo(2.0425, 4);
    expect(deltaE2000Lab({ l: 50, a: 0, b: 0 }, { l: 50, a: -1, b: 2 })).toBeCloseTo(2.3669, 4);
    expect(deltaE2000Lab({ l: 50, a: 2.5, b: 0 }, { l: 56, a: -27, b: -3 })).toBeCloseTo(31.903, 3);
    expect(
      deltaE2000Lab(
        { l: 60.2574, a: -34.0099, b: 36.2677 },
        { l: 60.4626, a: -34.1751, b: 39.4387 }
      )
    ).toBeCloseTo(1.2644, 4);
  });

  it("measures sRGB colours through CIE Lab and is symmetric", () => {
    const blue = parseHexColour("#3d6f9e")!;
    const sienna = parseHexColour("#a0522d")!;
    expect(deltaE2000(blue, blue)).toBe(0);
    expect(deltaE2000(blue, sienna)).toBeCloseTo(deltaE2000(sienna, blue), 10);
    expect(deltaE2000(blue, sienna)).toBeGreaterThan(30);
  });
});

describe("formatReport", () => {
  it("summarizes a passing run with its tightest margin", () => {
    const report = formatReport(checkTokens(stylesheet(), rules));
    expect(report).toContain("Contrast check passed: 4 pairs");
    expect(report).toContain("tightest margin");
  });

  it("lists every pair in verbose mode, passing ones included", () => {
    const report = formatReport(checkTokens(stylesheet(), rules), true);
    expect(report.split("\n").filter((line) => line.trim().startsWith("ok"))).toHaveLength(4);
  });

  it("truncates instead of rounding so a failing ratio never prints as passing", () => {
    // #777777 is 4.478:1; rounding would print 4.48, truncating keeps it visibly below 4.5.
    const report = formatReport(
      checkTokens(stylesheet({ light: "--text-primary: #777777;" }), rules)
    );
    expect(report).toContain("4.47:1");
    expect(report).not.toContain("4.50:1");
  });
});
