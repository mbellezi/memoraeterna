import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  alphaBlendedFolders,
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
  glyphMinimum,
  kindCvdEnforced,
  leaderMinimum,
  greyscaleStepMinimum,
  nameMinimum,
  textMinimum,
  parseCssBlocks,
  parseHexColour,
  parseTokenSets,
  trackedOpacityConstants,
  vizFolders,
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

/**
 * A passing stylesheet: dark text on a light surface, light text on a dark surface. An override
 * replaces a declaration of the same name (a block never declares a token twice); a missing value
 * (`--x: ;`) removes it.
 */
function stylesheet(overrides: { light?: string; dark?: string; system?: string } = {}) {
  const block = (base: Record<string, string>, extra = "") => {
    const merged = new Map(Object.entries(base));
    for (const declaration of extra.split(";")) {
      const colon = declaration.indexOf(":");
      if (colon <= 0) continue;
      const name = declaration.slice(0, colon).trim();
      const value = declaration.slice(colon + 1).trim();
      if (value === "") merged.delete(name);
      else merged.set(name, value);
    }
    return [...merged].map(([name, value]) => `${name}: ${value};`).join("\n");
  };
  const darkBase = {
    "--surface-canvas": "#000000",
    "--text-primary": "#eeeeee",
    "--object-source": "#999999"
  };
  return `
    :root {
      ${block(
        {
          "--surface-canvas": "#ffffff",
          "--text-primary": "#111111",
          "--object-source": "#6b6b6b",
          "--space-1": "0.25rem"
        },
        overrides.light
      )}
    }
    .dark {
      ${block(darkBase, overrides.dark)}
    }
    @media (prefers-color-scheme: dark) {
      :root:not(.light):not(.dark) {
        ${block(darkBase, overrides.system)}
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
      .dark { --surface-canvas: #000000; }
      @media (prefers-color-scheme: dark) { :root:not(.light):not(.dark) { --surface-canvas: #010101; } }
      @media (prefers-reduced-motion: reduce) { :root { --motion-fast: 0ms; } }
      @keyframes pulse { from { opacity: 0; } to { opacity: 1; } }
    `);
    expect([...sets.light]).toEqual([["--surface-canvas", "#ffffff"]]);
    expect([...sets.dark]).toEqual([["--surface-canvas", "#000000"]]);
    expect([...sets.systemDark]).toEqual([["--surface-canvas", "#010101"]]);
    // A block of non-colour tokens (the reduced-motion one) and keyframes are accepted anywhere.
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

  it("refuses a grouped selector that only includes .dark, and never files it as dark", () => {
    const sets = parseTokenSets(`
      :root { --surface-canvas: #ffffff; }
      .dark, .graph-surface { --surface-canvas: #000000; }
    `);
    expect(sets.dark.size).toBe(0);
    expect(sets.problems).toEqual([
      'colour tokens under unclassified selector ".dark, .graph-surface"'
    ]);
  });

  it("refuses colour tokens in any at-rule or nested rule outside the three theme blocks", () => {
    const base = `:root { --text-primary: #111111; } .dark { --text-primary: #eeeeee; }`;
    const planted = [
      [
        "@media (min-width: 0px) { .dark { --stance-supports: #1a1a1a; } }",
        "@media (min-width: 0px)"
      ],
      ["@supports (color: red) { .dark { --text-primary: #222222; } }", "@supports (color: red)"],
      ["@layer theme { :root { --text-primary: #eeeeee; } }", "@layer theme"],
      [
        "@media (prefers-color-scheme: light) { :root:not(.dark) { --text-primary: #eeeeee; } }",
        "@media (prefers-color-scheme: light)"
      ],
      [
        "@media not (prefers-color-scheme: dark) { :root:not(.light):not(.dark) { --text-primary: #333333; } }",
        "@media not (prefers-color-scheme: dark)"
      ],
      [":root { &.dark { --text-primary: #333333; } }", ":root > &.dark"],
      [
        "@media (prefers-color-scheme: dark) { :root:not(.light):not(.dark) { @supports (color: red) { --text-primary: #333333; } } }",
        "@media (prefers-color-scheme: dark) > :root:not(.light):not(.dark) > @supports (color: red)"
      ]
    ] as const;
    for (const [css, where] of planted) {
      const problems = parseTokenSets(`${base}\n${css}`).problems;
      expect(problems.join("\n"), css).toContain(`"${where}"`);
      expect(checkTokens(`${base}\n${css}`, rules).problems.length, css).toBeGreaterThan(0);
    }
  });

  it("names a token declared twice in one block", () => {
    const sets = parseTokenSets(`:root { --text-primary: #111111; --text-primary: #222222; }`);
    expect(sets.problems).toEqual(['--text-primary declared twice in ":root"']);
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

  it("treats every custom property outside the non-colour list as a colour token, whatever its name", () => {
    const planted = (value: string) =>
      checkTokens(
        stylesheet({
          light: `--foo: ${value};`,
          dark: `--foo: ${value};`,
          system: `--foo: ${value};`
        }),
        rules
      ).problems;
    expect(planted("oklch(0.9 0.05 200)")).toEqual([
      '--foo: "oklch(0.9 0.05 200)" is not an opaque #rgb or #rrggbb colour nor an alias var(--token)',
      '--foo: "oklch(0.9 0.05 200)" is not an opaque #rgb or #rrggbb colour nor an alias var(--token)',
      '--foo: "oklch(0.9 0.05 200)" is not an opaque #rgb or #rrggbb colour nor an alias var(--token)',
      "--foo: colour token is not part of any contrast rule"
    ]);
    expect(planted("var(--surface-canvas)")).toEqual([
      "--foo: colour token is not part of any contrast rule"
    ]);
    // A new non-colour token fails closed until it joins the non-colour list, and says how to join.
    expect(planted("12px").join("\n")).toContain(
      "--foo: colour token is not part of any contrast rule"
    );
    expect(planted("12px")).toContain(
      '--foo: "12px" is not an opaque #rgb or #rrggbb colour nor an alias var(--token); if it is not a colour, add its prefix to nonColourToken in scripts/contrast/contrast.ts'
    );
    // A colour value under a non-colour name is refused; shadows and the scrim may hold colours.
    expect(
      checkTokens(
        stylesheet({ light: "--space-9: rgb(0 0 0 / 0.5); --shadow-x: rgba(0, 0, 0, 0.2);" }),
        rules
      ).problems
    ).toEqual([
      '--space-9: "rgb(0 0 0 / 0.5)" in ":root" looks like a colour under a non-colour name'
    ]);
  });

  it("lets a non-colour token alias another non-colour token, and refuses one that aliases a colour (S3)", () => {
    const problems = (light: string) => checkTokens(stylesheet({ light }), rules).problems;
    expect(problems("--space-gutter: var(--space-4); --radius-control: var(--radius-2);")).toEqual(
      []
    );
    expect(problems("--space-gutter: var(--surface-canvas);")).toEqual([
      '--space-gutter: "var(--surface-canvas)" in ":root" looks like a colour under a non-colour name'
    ]);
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

  /**
   * The relation kinds' values (design record F6 3.2, round 4; D6): the one place a test pins
   * them. A palette round (D6's rounds 2-3, or the fall-back to F5's values with
   * `kindCvdEnforced = false`) edits this table together with `tokens.css` and the light fallbacks
   * of `graph-tokens.ts` (which `tokens.test.ts` ties to `tokens.css`, never to a copy).
   */
  const kindPalette = {
    light: {
      supports: "#117950",
      contradicts: "#9a1f29",
      extends: "#2b5ac3",
      "depends-on": "#945e02",
      "example-of": "#6a3378",
      related: "#5a6577"
    },
    dark: {
      supports: "#4fd0a0",
      contradicts: "#ff8c72",
      extends: "#6aa3f5",
      "depends-on": "#ebcd68",
      "example-of": "#f4b9ee",
      related: "#9daabd"
    }
  } as const;
  type Kind = keyof typeof kindPalette.light;
  const kindDeclaration = (theme: "light" | "dark", kind: Kind) =>
    `--stance-${kind}: ${kindPalette[theme][kind]};`;

  it("pass on the shipped tokens", () => {
    const result = checkTokens(tokensCss);
    expect(failureCount(result), formatReport(result)).toBe(0);
  });

  it("hold the relation kinds' values of the kind table in all three theme blocks", () => {
    const sets = parseTokenSets(tokensCss);
    for (const kind of Object.keys(kindPalette.light) as Kind[]) {
      expect(sets.light.get(`--stance-${kind}`), `${kind} in :root`).toBe(kindPalette.light[kind]);
      expect(sets.dark.get(`--stance-${kind}`), `${kind} in .dark`).toBe(kindPalette.dark[kind]);
      expect(sets.systemDark.get(`--stance-${kind}`), `${kind} in the system block`).toBe(
        kindPalette.dark[kind]
      );
    }
  });

  it("pin every rule's bar, so a lowered minimum fails a test (D21, spec 3.5)", () => {
    expect([textMinimum, glyphMinimum, nameMinimum, leaderMinimum, greyscaleStepMinimum]).toEqual([
      4.5, 3, 7, 2, 2
    ]);
    expect(Object.fromEntries(contract.map((rule) => [rule.id, rule.minimum]))).toEqual({
      "text-on-surface": 4.5,
      "text-on-tint": 4.5,
      "accent-on-surface": 4.5,
      "state-on-surface": 4.5,
      "state-on-tint": 4.5,
      "text-on-solid": 4.5,
      "object-glyph": 3,
      "stance-glyph": 3,
      stanceWordOnGrounds: 4.5,
      stanceKnockoutInk: 4.5,
      borderStrongOnSurfaces: 3,
      graphEdgeBetweenOnCanvas: 3,
      accentOnStateSoft: 3,
      vizSeqMarks: 3,
      vizNamesOnSheet: 7,
      vizCellNames: 7,
      vizCellCounts: 4.5,
      vizCellMarks: 3,
      vizLeaderOnBands: 2,
      vizMovedOverStay: 2,
      graphTopicAreaText: 4.5,
      graphTopicInk: 3,
      graphNoteDot: 3
    });
    expect(
      distanceContract.map(({ id, pairs, minimum, enforced }) => ({ id, pairs, minimum, enforced }))
    ).toEqual([
      {
        id: "kindCvd",
        pairs: "all",
        minimum: { normal: 12, deutan: 8, protan: 8, tritan: 8 },
        enforced: kindCvdEnforced
      },
      {
        id: "vizCellSteps",
        pairs: "adjacent",
        minimum: { normal: 5, deutan: 5, protan: 5, tritan: 5 },
        enforced: true
      },
      {
        id: "vizFlowMovedStay",
        pairs: "all",
        minimum: { normal: 15, deutan: 15, protan: 15, tritan: 15 },
        enforced: true
      }
    ]);
  });

  it("print the leader bar as a registered exception, outside the AA summary (R1-2)", () => {
    expect(contract.filter((rule) => rule.exception).map((rule) => rule.id)).toEqual([
      "vizLeaderOnBands"
    ]);
    const result = checkTokens(tokensCss);
    const report = formatReport(result);
    const leaders = result.pairs.filter((pair) => pair.rule.id === "vizLeaderOnBands");
    expect(report).toContain(
      "Registered exception (not AA): vizLeaderOnBands, 4 pairs, lowest light"
    );
    expect(report).toContain(
      "Registered exception (not AA): vizLeaderOnBands, 4 pairs, lowest dark"
    );
    expect(report).toContain(
      `Contrast check passed: ${result.pairs.length - leaders.length} AA pairs (light ${(result.pairs.length - leaders.length) / 2}, dark ${(result.pairs.length - leaders.length) / 2}) plus ${leaders.length} registered-exception pairs`
    );
    // The AA summary's tightest margin is never an exception pair.
    expect(report).not.toMatch(/tightest AA margin: [^)]*--viz-leader/u);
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
    // F5's dark stances (history, `237691b0`), planted over whatever the kind table holds.
    const f5Dark = {
      [kindDeclaration("dark", "supports")]: "--stance-supports: #5fd08f;",
      [kindDeclaration("dark", "contradicts")]: "--stance-contradicts: #f58b84;",
      [kindDeclaration("dark", "extends")]: "--stance-extends: #7db4ee;",
      [kindDeclaration("dark", "depends-on")]: "--stance-depends-on: #f0a35a;",
      [kindDeclaration("dark", "example-of")]: "--stance-example-of: #b9a3f0;"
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
      "--graph-topic-1-ink: #652c03;": "--graph-topic-1-ink: #2b5ac3;"
    });
    expect(below).toEqual([]);
    expect(failureCount(result), formatReport(result)).toBe(0);
    const collision = result.topicKind.find(
      (distance) =>
        distance.theme === "light" &&
        distance.vision === "normal" &&
        distance.first === "--graph-topic-1-ink" &&
        distance.second === "--stance-extends"
    );
    expect(collision?.distance).toBe(0);
    expect(formatReport(result)).toContain(
      "Topic to kind (reported only): closest light normal --graph-topic-1-ink (#2b5ac3) / --stance-extends (#2b5ac3): CIEDE2000 0.00."
    );
    // Six topic tints and six topic inks (option B) against six kinds, four visions, two themes.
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
    const plant = { [kindDeclaration("light", "supports")]: "--stance-supports: #2e8b57;" };
    const failing = failingUnder("stanceWordOnGrounds", plant);
    expect(failing).toContain("light --stance-supports on --surface-hover");
    expect(failingUnder("stance-glyph", plant)).toEqual([]);
  });

  it("borderStrongOnSurfaces: a border that passes on soft but not on hover or selected fails", () => {
    const failing = failingUnder("borderStrongOnSurfaces", {
      "--border-strong: #7a899f;": "--border-strong: #777777;"
    });
    expect(failing).toContain("dark --border-strong on --surface-hover");
    expect(failing).not.toContain("dark --border-strong on --surface-soft");
  });

  it("borderStrongOnSurfaces: a spoke that passes on every surface but not on the light alta band fails (R1-1)", () => {
    const failing = failingUnder("borderStrongOnSurfaces", {
      "--border-strong: #78859a;": "--border-strong: #7c899e;"
    });
    expect(failing).toEqual(["light --border-strong on --viz-band-1"]);
  });

  it("accentOnStateSoft: a pale accent fails on the state tints", () => {
    expect(
      failingUnder("accentOnStateSoft", { "--accent: #07707f;": "--accent: #6cc4d2;" })
    ).toContain("light --accent on --state-danger-soft");
  });

  it("vizSeqMarks: a moved ribbon below 3:1 on the chart ground fails", () => {
    expect(
      failingUnder("vizSeqMarks", { "--viz-seq-3: #3fa0b1;": "--viz-seq-3: #8ccad6;" })
    ).toEqual(["light --viz-seq-3 on --surface-raised"]);
  });

  it("vizNamesOnSheet: a secondary name that is text at 4.5:1 but under 7:1 on the sheet fails (R1-3)", () => {
    expect(
      failingUnder("vizNamesOnSheet", {
        "--text-secondary: #4a5668;": "--text-secondary: #5a6577;"
      })
    ).toEqual(["light --text-secondary on --surface-raised"]);
    expect(
      failingUnder("vizNamesOnSheet", {
        "--text-secondary: #b6c3d3;": "--text-secondary: #8693a5;"
      })
    ).toEqual(["dark --text-secondary on --surface-raised"]);
  });

  it("vizCellNames: a cell step under which names fall below 7:1 fails", () => {
    expect(
      failingUnder("vizCellNames", { "--viz-cell-2: #01555d;": "--viz-cell-2: #0a6a73;" })
    ).toEqual(["dark --text-primary on --viz-cell-2"]);
  });

  it("vizCellCounts: a quiet cell step that keeps names at 7:1 but drops counts under 4.5:1 fails (R1-4)", () => {
    const plant = { "--viz-cell-1: #bfe6ef;": "--viz-cell-1: #a6cad3;" };
    expect(failingUnder("vizCellCounts", plant)).toEqual([
      "light --text-secondary on --viz-cell-1"
    ]);
    expect(failingUnder("vizCellNames", plant)).toEqual([]);
  });

  it("vizCellMarks: a loud cell step under which the accent inset falls below 3:1 fails (R1-4)", () => {
    expect(
      failingUnder("vizCellMarks", { "--viz-cell-2: #7fcbdb;": "--viz-cell-2: #5fb5c8;" })
    ).toContain("light --accent on --viz-cell-2");
  });

  it("vizFlowMovedStay: a stay ribbon moved toward the moved ribbon's hue fails (F10)", () => {
    const { result, below } = distancesUnder("vizFlowMovedStay", {
      "--thread: #cfd7e1;": "--thread: #7fa8b4;"
    });
    expect(below.some((pair) => pair.startsWith("light "))).toBe(true);
    expect(result.distanceFailures.length).toBeGreaterThan(0);
  });

  it("vizMovedOverStay: a stay ribbon of another hue but the moved ribbon's lightness fails the greyscale read (S4, A3)", () => {
    const plant = { "--thread: #cfd7e1;": "--thread: #b98a6a;" };
    expect(failingUnder("vizMovedOverStay", plant)).toEqual([
      "light --viz-seq-3 on --viz-flow-stay"
    ]);
    // The hue half alone would let it through.
    expect(distancesUnder("vizFlowMovedStay", plant).below).toEqual([]);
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
      "/* nor is rgba( inside a block comment */",
      "const fill = `rgba(${r}, ${g}, ${b}, 0.3)`;",
      'const mix = "color-mix(in srgb, var(--accent) 20%, white)";'
    ),
    file(
      "R/b.ts",
      "export const branchBackgroundLabelOpacity = 0.16;",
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
      "R/b.ts:1 constant",
      "R/b.ts:2 opacity"
    ]);
  });

  it("fails a use no entry lists, and passes once listed by its exact line or constant", () => {
    const empty = checkRuntimeOpacity(sources, { entries: [] });
    expect(empty.unlisted).toHaveLength(7);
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
        {
          path: "R/b.ts",
          constant: "branchBackgroundLabelOpacity",
          owner: "T000",
          reason: "planted"
        },
        {
          path: "R/b.ts",
          lines: ["export const somethingElseOpacity = 0.5;"],
          owner: "T000",
          reason: "planted"
        }
      ]
    });
    expect(listed.unlisted).toEqual([]);
    expect(listed.stale).toEqual([]);
    expect(listed.problems).toEqual([]);
    expect(formatRuntimeOpacityReport(listed)).toContain("Runtime opacity check passed: 7");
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
        {
          path: "R/b.ts",
          constant: "branchBackgroundLabelOpacity",
          owner: "T212",
          reason: "branch sigma"
        }
      ]
    });
    expect(result.stale).toEqual([
      "R/b.ts (branchBackgroundLabelOpacity): the constant is no longer declared there"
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
          constant: "branchBackgroundLabelOpacity",
          lines: []
        },
        { path: "R/b.ts", owner: "T000", reason: "untracked", constant: "somethingElseOpacity" }
      ]
    });
    expect(result.problems).toEqual([
      "allowlist entry R/a.ts (lines) needs an owner and a reason",
      'allowlist entry R/b.ts (branchBackgroundLabelOpacity) needs exactly one of "constant" and "lines"',
      'allowlist entry R/b.ts (somethingElseOpacity): "somethingElseOpacity" is not a tracked constant'
    ]);
  });

  const kindsOf = (path: string, ...lines: string[]) =>
    findRuntimeOpacity([file(path, ...lines)]).map((finding) => `${finding.line} ${finding.kind}`);

  it("sees a use behind a leading block comment, but not inside comments (F4)", () => {
    expect(
      kindsOf(
        "R/a.ts",
        "/* eslint-disable-next-line */ ctx.globalAlpha = 0.4;",
        "const full = { opacity: 1 }; // was 0.4",
        "/* a block comment",
        " * that says rgba( and ctx.globalAlpha = 0.2",
        " */",
        "const url = 'https://example.test/rgba(';"
      )
    ).toEqual(["1 globalAlpha", "6 rgba"]);
  });

  it("finds an opacity whose right-hand side holds a literal: ternary, quoted, call, camelCase, JSX (F4, R1-5)", () => {
    expect(
      kindsOf(
        "R/a.tsx",
        "style={{ opacity: faded ? 0.4 : 1 }}",
        'style={{ opacity: "0.4" }}',
        "opacity: Math.max(0.2, x),",
        "plateOpacity: 0.9,",
        "<line fillOpacity={0.4} />",
        "<g opacity={0.3}>",
        "opacity: number;",
        "opacity: 1,",
        "opacity: dim,",
        "if (opacity === 0.5) {"
      )
    ).toEqual(["1 opacity", "2 opacity", "3 opacity", "4 opacity", "5 opacity", "6 opacity"]);
  });

  it("finds rgb()/hsl() with a slash alpha and hsla() everywhere, #rrggbbaa and a two-digit alpha after a colour in the visualization folders (F5, S1)", () => {
    const lines = [
      'const a = "rgb(255 255 255 / 0.6)";',
      'const b = "hsla(200, 50%, 50%, 0.3)";',
      'const c = "#11223344";',
      "ctx.fillStyle = `${palette.stance.extends}66`;",
      'const d = "rgb(1, 2, 3)";',
      'const e = "#112233";'
    ];
    expect(kindsOf(`${vizFolders[0]}a.ts`, ...lines)).toEqual([
      "1 alpha-colour",
      "2 rgba",
      "3 alpha-colour",
      "4 alpha-colour"
    ]);
    expect(kindsOf("R/a.ts", ...lines)).toEqual(["1 alpha-colour", "2 rgba"]);
  });

  it("lets an ordinary fade, an anchor and an ID pass outside the visualization folders, and still flags a receding literal everywhere (S1)", () => {
    expect(
      kindsOf(
        "apps/desktop/src/renderer/settings/Drawer.tsx",
        "<div style={{ opacity: open ? 1 : 0 }} />",
        "<motion.div animate={{ opacity: 0 }} />",
        "type Fade = { opacity: 0 | 1 };",
        "const fadeOpacity = 0;",
        '<a href="#deadbeef">x</a>',
        'const id = "#550e8400-e29b-41d4-a716-446655440000";',
        "const label = `${tokenCount}de`;",
        "const style = { opacity: 0.4 };",
        "const pct = { opacity: '40%' };",
        "const full = { opacity: '100%' };"
      )
    ).toEqual(["8 opacity", "9 opacity"]);
    expect(kindsOf(`${vizFolders[0]}a.ts`, "const style = { opacity: 0.4 };")).toEqual([
      "1 opacity"
    ]);
  });

  it("reads Tailwind arbitrary opacity and colour values in the visualization folders, and leaves fractions and type shorthands alone (S2)", () => {
    const flagged = [
      'className="opacity-[.4]"',
      'className="opacity-40"',
      'className="bg-[var(--stance-extends)]/40"',
      'className="fill-stance-extends/[0.4]"',
      'className="bg-surface/95"',
      'className="text-foreground/70"'
    ];
    const clean = [
      'className="transition-opacity"',
      'className="w-1/2"',
      'className="text-xs/5"',
      'className="text-reading/7"',
      'className="top-1/2 -translate-y-1/2"',
      'className="text-2xl/8"'
    ];
    expect(kindsOf(`${vizFolders[0]}a.tsx`, ...flagged)).toEqual(
      flagged.map((_, index) => `${index + 1} viz-opacity`)
    );
    expect(kindsOf(`${vizFolders[0]}a.tsx`, ...clean)).toEqual([]);
  });

  it("flags a blendGraphColor call with a literal 4th argument, multi-line too, but not a tracked constant (R1-5)", () => {
    expect(
      kindsOf(
        "R/a.ts",
        "export function blendGraphColor(from: string, to: string, progress: number, opacity = 1) {",
        "color: blendGraphColor(base, palette.canvas, 0, 0.3),",
        "color: blendGraphColor(base, palette.canvas, 0, branchBackgroundLabelOpacity),",
        "color: blendGraphColor(base, palette.canvas, 0.5),",
        "color: blendGraphColor(",
        "  mix(base, other),",
        "  palette.canvas,",
        "  0,",
        "  0.2",
        "),"
      )
    ).toEqual(["2 blendGraphColor", "5 blendGraphColor"]);
  });

  it("refuses JSX/SVG opacity attributes and Tailwind opacity in the visualization folders only (F5)", () => {
    const lines = [
      "<line strokeOpacity={dim} />",
      '<rect fill-opacity="0.4" />',
      '<div className="bg-surface/95 opacity-60" />',
      '<div className="w-2/3 h-1/2" />'
    ];
    expect(kindsOf(`${vizFolders[0]}Dial.tsx`, ...lines)).toEqual([
      "1 viz-opacity",
      "2 viz-opacity",
      "3 viz-opacity"
    ]);
    expect(kindsOf("apps/desktop/src/renderer/settings/Row.tsx", ...lines)).toEqual([]);
    expect([...vizFolders]).toEqual([
      "apps/desktop/src/renderer/components/graph/",
      "apps/desktop/src/renderer/components/viz/",
      "apps/desktop/src/renderer/workspace/destinations/map/",
      "apps/desktop/src/renderer/components/inbox/InboxDiff.tsx",
      "apps/desktop/src/renderer/components/inbox/inbox-diff-model.ts",
      "apps/desktop/src/renderer/components/inbox/risk-meter.ts"
    ]);
  });

  it("leaves out exactly the living graph and its lens, where the owner asked for alpha blending (F7, 2026-12-10)", () => {
    expect([...alphaBlendedFolders]).toEqual([
      "apps/desktop/src/renderer/components/graph/living/",
      "apps/desktop/src/renderer/workspace/destinations/map/library/"
    ]);
    const lines = [
      "const receded = { opacity: 0.12 };",
      'const glow = "rgba(255, 255, 255, 0.4)";',
      '<div className="bg-surface/95 opacity-60" />',
      "ctx.globalAlpha = 0.04;"
    ];
    for (const folder of alphaBlendedFolders) {
      expect(kindsOf(`${folder}scene.ts`, ...lines)).toEqual([]);
      expect(kindsOf(`${folder}deeper/labels.tsx`, ...lines)).toEqual([]);
    }
    // Their neighbours keep the rule: the other graph folders, the Map's other lenses, a name that
    // only starts like one of them.
    for (const path of [
      "apps/desktop/src/renderer/components/graph/labels.ts",
      "apps/desktop/src/renderer/components/graph/living-old/a.ts",
      "apps/desktop/src/renderer/workspace/destinations/map/relations/a.tsx",
      "apps/desktop/src/renderer/workspace/destinations/map/library.tsx",
      "apps/desktop/src/renderer/workspace/destinations/map/MapRoot.tsx"
    ])
      expect(kindsOf(path, ...lines)).toEqual([
        "1 opacity",
        "2 rgba",
        "3 viz-opacity",
        "4 globalAlpha"
      ]);
  });

  it("lets a listed line allow one occurrence, so a second copy fails (F6)", () => {
    const sourcesWithCopy = [
      file("R/a.ts", "ctx.globalAlpha = alpha;", "foo();", "ctx.globalAlpha = alpha;")
    ];
    const once = checkRuntimeOpacity(sourcesWithCopy, {
      entries: [{ path: "R/a.ts", lines: ["ctx.globalAlpha = alpha;"], owner: "T0", reason: "x" }]
    });
    expect(once.unlisted.map((finding) => finding.line)).toEqual([3]);
    const twice = checkRuntimeOpacity(sourcesWithCopy, {
      entries: [
        {
          path: "R/a.ts",
          lines: ["ctx.globalAlpha = alpha;", "ctx.globalAlpha = alpha;"],
          owner: "T0",
          reason: "x"
        }
      ]
    });
    expect(twice.unlisted).toEqual([]);
    const tooMany = checkRuntimeOpacity([file("R/a.ts", "ctx.globalAlpha = alpha;")], {
      entries: [
        {
          path: "R/a.ts",
          lines: ["ctx.globalAlpha = alpha;", "ctx.globalAlpha = alpha;"],
          owner: "T0",
          reason: "x"
        }
      ]
    });
    expect(tooMany.stale).toEqual([
      'R/a.ts (lines): "ctx.globalAlpha = alpha;" is listed 2 times but used 1'
    ]);
  });

  it("says what to do when an allowed line changed (F7)", () => {
    const report = formatRuntimeOpacityReport(
      checkRuntimeOpacity([file("R/a.ts", "ctx.globalAlpha = alpha *  plate;")], {
        entries: [
          { path: "R/a.ts", lines: ["ctx.globalAlpha = alpha * plate;"], owner: "T0", reason: "x" }
        ]
      })
    );
    expect(report).toContain('replace the old text in that entry\'s "lines"');
    expect(report).toContain(
      'the code is gone: remove the entry; if the line only changed, replace its text in "lines"'
    );
    expect(report).not.toContain("(remove the entry)");
  });

  it("tracks the three branch sigma constants of spec 3.5 by name (the ego graph left in T212)", () => {
    expect([...trackedOpacityConstants]).toEqual([
      "branchSuggestionOpacity",
      "branchBackgroundOpacity",
      "branchBackgroundLabelOpacity"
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
    expect(report).toContain(
      "Contrast check passed: 4 AA pairs (light 2, dark 2) plus 0 registered-exception pairs"
    );
    expect(report).toContain("tightest AA margin");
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
