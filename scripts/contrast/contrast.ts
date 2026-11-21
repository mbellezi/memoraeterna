/**
 * WCAG contrast check for the design tokens in `tokens.css`.
 *
 * The check is a pure function of the stylesheet text: it parses the colour tokens of the light
 * theme, the dark theme and the system (prefers-color-scheme) fallback, then asserts that every
 * foreground/background pair declared in `contract` meets its minimum ratio in both themes.
 * Adding a colour token without covering it by a rule is an error, so the contract cannot drift.
 * Distance rules keep tokens apart in CIEDE2000 under normal and simulated CVD vision (`cvd.ts`),
 * and `checkRuntimeOpacity` keeps runtime opacity out of the renderer outside its allowlist.
 */

import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

import { simulateVision, visions, type Vision } from "./cvd.ts";

/** Minimum ratio for body text (WCAG 2.x AA, success criterion 1.4.3). */
export const textMinimum = 4.5;
/** Minimum ratio for large text and for glyph/icon/boundary colours (1.4.3 large, 1.4.11). */
export const glyphMinimum = 3;
/** Minimum ratio for names and titles on chart grounds (WCAG AAA, design record F6 3). */
export const nameMinimum = 7;
/** Minimum ratio for the dial's 13-40 leaders on every band they cross (F6 D21, A1). */
export const leaderMinimum = 2;

export type ThemeName = "light" | "dark";

export interface Rgb {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

export interface ContrastRule {
  readonly id: string;
  readonly description: string;
  readonly foreground: RegExp;
  readonly background: RegExp;
  readonly minimum: number;
}

/**
 * Every pair a token can be drawn in. Text-capable tokens (4.5:1) are checked on every surface
 * they may sit on; glyph tokens (3:1) are object types, relation stances and strong borders.
 */
export const contract: readonly ContrastRule[] = [
  {
    id: "text-on-surface",
    description: "body text on app surfaces",
    foreground: /^--text-(primary|secondary|tertiary)$/u,
    background: /^--surface-[a-z]+$/u,
    minimum: textMinimum
  },
  {
    id: "text-on-tint",
    description: "body text on state tints",
    foreground: /^--text-(primary|secondary|tertiary)$/u,
    background: /^--state-[a-z]+-soft$/u,
    minimum: textMinimum
  },
  {
    id: "accent-on-surface",
    description: "accent as link text, focus ring and glyph on app surfaces",
    foreground: /^--accent(-hover)?$/u,
    background: /^--surface-[a-z]+$/u,
    minimum: textMinimum
  },
  {
    id: "state-on-surface",
    description: "state text and glyphs on app surfaces",
    foreground: /^--state-(info|success|warning|danger)$/u,
    background: /^--surface-[a-z]+$/u,
    minimum: textMinimum
  },
  {
    id: "state-on-tint",
    description: "state text and glyphs on state tints",
    foreground: /^--state-(info|success|warning|danger)$/u,
    background: /^--state-[a-z]+-soft$/u,
    minimum: textMinimum
  },
  {
    id: "text-on-solid",
    description: "text on solid accent and state fills",
    foreground: /^--text-on-solid$/u,
    background: /^--(accent|accent-hover|state-(info|success|warning|danger))$/u,
    minimum: textMinimum
  },
  {
    id: "object-glyph",
    description: "object-type glyphs on app surfaces",
    foreground: /^--object-[a-z]+$/u,
    background: /^--surface-[a-z]+$/u,
    minimum: glyphMinimum
  },
  {
    id: "stance-glyph",
    description: "relation-stance glyphs on app surfaces",
    foreground: /^--stance-[a-z-]+$/u,
    background: /^--surface-[a-z]+$/u,
    minimum: glyphMinimum
  },
  {
    id: "stanceWordOnGrounds",
    description: "relation-kind words on the grounds a kind word sits on (F6 D21)",
    foreground: /^--stance-[a-z-]+$/u,
    background: /^--surface-(raised|soft|hover|selected)$/u,
    minimum: textMinimum
  },
  {
    id: "borderStrongOnSurfaces",
    description:
      "control boundaries, spokes and bars on every surface, hover and selected included",
    foreground: /^--border-strong$/u,
    background: /^--surface-[a-z]+$/u,
    minimum: glyphMinimum
  },
  {
    id: "accentOnStateSoft",
    description: "accent focus ring and selection bar on the state tints",
    foreground: /^--accent$/u,
    background: /^--state-[a-z]+-soft$/u,
    minimum: glyphMinimum
  },
  {
    id: "dangerPair",
    description: "the danger button: its label on its solid fill",
    foreground: /^--text-on-solid$/u,
    background: /^--state-danger$/u,
    minimum: textMinimum
  },
  {
    id: "vizSeqMarks",
    description: "sequential and loss marks (ribbons, bars, cells) on the chart ground",
    foreground: /^--viz-(seq-[345]|loss-[12])$/u,
    background: /^--surface-raised$/u,
    minimum: glyphMinimum
  },
  {
    id: "vizCellNames",
    description: "names on every Árvore cell step",
    foreground: /^--text-primary$/u,
    background: /^--viz-cell-\d+$/u,
    minimum: nameMinimum
  },
  {
    id: "vizLeaderOnBands",
    description: "the dial's 13-40 leaders on the sheet, both bands and the selection",
    foreground: /^--viz-leader$/u,
    background: /^--(surface-raised|surface-selected|viz-band-[12])$/u,
    minimum: leaderMinimum
  },
  {
    id: "graph-topic",
    description: "Map › Grafo topic dots on app surfaces (WCAG 1.4.11)",
    foreground: /^--graph-topic-\d+$/u,
    background: /^--surface-[a-z]+$/u,
    minimum: glyphMinimum
  }
];

/**
 * Colour tokens that are deliberately not part of any pair: decorative separators, the two
 * lowest sequential steps (fills that carry nothing alone) and the stay ribbon, which the moved
 * ribbon (`--viz-seq-3`, a checked mark) is drawn over.
 */
export const decorativeTokens: ReadonlySet<string> = new Set([
  "--border-subtle",
  "--thread",
  "--viz-seq-1",
  "--viz-seq-2",
  "--viz-flow-stay"
]);

/**
 * Neighbouring topic colours (index i and i + 1, the last and the first) differ by at least this
 * CIEDE2000 distance in each theme, so two sibling topics never read as one *(cal.)*.
 */
export const topicColourMinimumDeltaE = 20;
const topicToken = /^--graph-topic-(\d+)$/u;
const colourFamily = /^--(surface|text|border|accent|object|stance|state|graph|viz)(-|$)/u;
/** An alias: a colour token whose value is another colour token of the same theme. */
const aliasValue = /^var\(\s*(--[a-z0-9-]+)\s*\)$/u;
const hexColour = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/iu;

export function parseHexColour(value: string): Rgb | null {
  const text = value.trim();
  if (!/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/iu.test(text)) return null;
  const digits =
    text.length === 4 ? [...text.slice(1)].map((digit) => digit + digit).join("") : text.slice(1);
  return {
    r: Number.parseInt(digits.slice(0, 2), 16),
    g: Number.parseInt(digits.slice(2, 4), 16),
    b: Number.parseInt(digits.slice(4, 6), 16)
  };
}

function linearChannel(channel: number): number {
  const scaled = channel / 255;
  return scaled <= 0.04045 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance(colour: Rgb): number {
  return (
    0.2126 * linearChannel(colour.r) +
    0.7152 * linearChannel(colour.g) +
    0.0722 * linearChannel(colour.b)
  );
}

export function contrastRatio(foreground: Rgb, background: Rgb): number {
  const first = relativeLuminance(foreground);
  const second = relativeLuminance(background);
  const lighter = Math.max(first, second);
  const darker = Math.min(first, second);
  return (lighter + 0.05) / (darker + 0.05);
}

interface CssBlock {
  readonly prelude: string;
  readonly declarations: Map<string, string>;
  readonly children: CssBlock[];
}

/** Parses nested CSS blocks, ignoring comments; strings and parentheses may contain `;{}`. */
export function parseCssBlocks(css: string): CssBlock[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//gu, "");
  const root: CssBlock = { prelude: "", declarations: new Map(), children: [] };
  const stack: CssBlock[] = [root];
  let buffer = "";
  let parentheses = 0;
  let quote: string | null = null;
  const flushDeclaration = () => {
    const declaration = buffer.trim();
    buffer = "";
    const colon = declaration.indexOf(":");
    if (colon <= 0) return;
    const name = declaration.slice(0, colon).trim();
    if (name.startsWith("--"))
      (stack.at(-1) as CssBlock).declarations.set(name, declaration.slice(colon + 1).trim());
  };
  for (const char of text) {
    if (quote) {
      buffer += char;
      if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      buffer += char;
    } else if (char === "(") {
      parentheses += 1;
      buffer += char;
    } else if (char === ")") {
      parentheses -= 1;
      buffer += char;
    } else if (parentheses > 0) {
      buffer += char;
    } else if (char === "{") {
      const block: CssBlock = {
        prelude: buffer.trim().replace(/\s+/gu, " "),
        declarations: new Map(),
        children: []
      };
      buffer = "";
      (stack.at(-1) as CssBlock).children.push(block);
      stack.push(block);
    } else if (char === "}") {
      flushDeclaration();
      if (stack.length > 1) stack.pop();
    } else if (char === ";") {
      flushDeclaration();
    } else {
      buffer += char;
    }
  }
  return root.children;
}

export interface TokenSets {
  /** `:root` declarations. */
  readonly light: Map<string, string>;
  /** Declarations under `.dark` (the explicit dark theme). */
  readonly dark: Map<string, string>;
  /** Declarations under `prefers-color-scheme: dark` for an element with no explicit theme. */
  readonly systemDark: Map<string, string>;
  /** Structural problems found while classifying the blocks. */
  readonly problems: string[];
}

const lightSelectors = new Set([":root", ".light", ":root.light"]);
const systemSelector = ":root:not(.light):not(.dark)";

function isColourToken(name: string, value: string): boolean {
  return colourFamily.test(name) || hexColour.test(value.trim());
}

function selectorsOf(prelude: string): string[] {
  return prelude
    .split(",")
    .map((selector) => selector.trim())
    .filter(Boolean);
}

/** Collects the colour tokens of each theme from the stylesheet text. */
export function parseTokenSets(css: string): TokenSets {
  const light = new Map<string, string>();
  const dark = new Map<string, string>();
  const systemDark = new Map<string, string>();
  const problems: string[] = [];
  const collect = (into: Map<string, string>, block: CssBlock) => {
    for (const [name, value] of block.declarations)
      if (isColourToken(name, value)) into.set(name, value);
  };
  for (const block of parseCssBlocks(css)) {
    const selectors = selectorsOf(block.prelude);
    const colours = [...block.declarations].filter(([name, value]) => isColourToken(name, value));
    if (block.prelude.startsWith("@media")) {
      if (!/prefers-color-scheme:\s*dark/u.test(block.prelude)) continue;
      for (const child of block.children) {
        if (child.prelude === systemSelector) collect(systemDark, child);
        else if ([...child.declarations].some(([n, v]) => isColourToken(n, v)))
          problems.push(
            `colour tokens under "${child.prelude}" in the dark media query must use "${systemSelector}"`
          );
      }
    } else if (
      selectors.length > 0 &&
      selectors.every((selector) => lightSelectors.has(selector))
    ) {
      collect(light, block);
    } else if (selectors.includes(".dark")) {
      collect(dark, block);
    } else if (colours.length > 0) {
      problems.push(`colour tokens under unclassified selector "${block.prelude}"`);
    }
  }
  return { light, dark, systemDark, problems };
}

export interface PairResult {
  readonly rule: ContrastRule;
  readonly theme: ThemeName;
  readonly foreground: string;
  readonly background: string;
  readonly foregroundValue: string;
  readonly backgroundValue: string;
  readonly ratio: number;
}

/**
 * A distance rule: the CIEDE2000 distance between tokens that must stay apart, as normal,
 * deutan, protan and tritan viewers see them (`cvd.ts`). `all` checks every pair of the matched
 * tokens, `adjacent` each token against the next in index order (a scale's steps).
 */
export interface DistanceRule {
  readonly id: string;
  readonly description: string;
  readonly tokens: RegExp;
  readonly pairs: "all" | "adjacent";
  readonly minimum: Readonly<Record<Vision, number>>;
  /** An enforced rule fails the check; a reported one only prints its pairs below the minimum. */
  readonly enforced: boolean;
}

/**
 * Whether `kindCvd` fails the check. True while `tokens.css` holds the re-pointed kinds that
 * passed (D6, T197); a palette round that falls back to F5's stance values (which collapse under
 * deuteranopia) sets it to false in the same commit, so the rule is reported until a round passes.
 */
export const kindCvdEnforced = true;

export const distanceContract: readonly DistanceRule[] = [
  {
    id: "kindCvd",
    description:
      "the six relation kinds apart from each other under normal and CVD vision (D21; topic tokens exempt)",
    tokens: /^--stance-[a-z-]+$/u,
    pairs: "all",
    minimum: { normal: 12, deutan: 8, protan: 8, tritan: 8 },
    enforced: kindCvdEnforced
  },
  {
    id: "vizCellSteps",
    description: "adjacent Árvore cell steps apart under normal and CVD vision",
    tokens: /^--viz-cell-\d+$/u,
    pairs: "adjacent",
    minimum: { normal: 5, deutan: 5, protan: 5, tritan: 5 },
    enforced: true
  }
];

export interface DistanceResult {
  readonly rule: DistanceRule;
  readonly theme: ThemeName;
  readonly vision: Vision;
  readonly first: string;
  readonly second: string;
  readonly firstValue: string;
  readonly secondValue: string;
  readonly minimum: number;
  readonly distance: number;
}

export interface CheckResult {
  readonly pairs: PairResult[];
  readonly failures: PairResult[];
  /** Structural problems: bad values, missing tokens, uncovered tokens, theme drift. */
  readonly problems: string[];
  /** Every distance of every distance rule, per theme and vision. */
  readonly distances: DistanceResult[];
  /** Distances of enforced rules below their minimum: they fail the check. */
  readonly distanceFailures: DistanceResult[];
  /** Distances of reported rules below their minimum: printed, never failing. */
  readonly reported: DistanceResult[];
  /** The topic-to-kind distances, reported only (`topicKindReport`). */
  readonly topicKind: DistanceResult[];
}

function effectiveTheme(sets: TokenSets, theme: ThemeName): Map<string, string> {
  return new Map([...sets.light, ...(theme === "dark" ? sets.dark : [])]);
}

/**
 * The theme's tokens with every alias (`var(--token)`) replaced by the hex value of the token it
 * names in the same theme. An alias is one level deep: it must name a token whose own value is an
 * opaque hex colour, so the check always reads the colour that is drawn.
 */
export function resolveAliases(
  tokens: Map<string, string>,
  theme: ThemeName
): { tokens: Map<string, string>; problems: string[] } {
  const resolved = new Map<string, string>();
  const problems: string[] = [];
  for (const [name, value] of tokens) {
    const alias = aliasValue.exec(value.trim());
    if (!alias) {
      resolved.set(name, value);
      continue;
    }
    const target = tokens.get(alias[1] as string);
    if (target === undefined)
      problems.push(`${theme} ${name}: alias of ${alias[1]}, which is not a colour token`);
    else if (!parseHexColour(target))
      problems.push(
        `${theme} ${name}: alias of ${alias[1]}, whose value "${target}" is not an opaque hex colour (aliases are one level deep)`
      );
    else resolved.set(name, target);
  }
  return { tokens: resolved, problems };
}

/** Every colour token of the theme, aliases resolved (the colours as drawn). */
export function themeTokens(css: string, theme: ThemeName): Map<string, string> {
  return resolveAliases(effectiveTheme(parseTokenSets(css), theme), theme).tokens;
}

function sameMap(first: Map<string, string>, second: Map<string, string>): string[] {
  const differences: string[] = [];
  for (const name of new Set([...first.keys(), ...second.keys()])) {
    if (first.get(name)?.toLowerCase() !== second.get(name)?.toLowerCase()) differences.push(name);
  }
  return differences.sort();
}

/** Checks every contract pair in both themes plus the structural invariants of the token sets. */
export function checkTokens(
  css: string,
  rules: readonly ContrastRule[] = contract,
  distanceRules: readonly DistanceRule[] = rules === contract ? distanceContract : []
): CheckResult {
  const sets = parseTokenSets(css);
  const problems = [...sets.problems];
  const pairs: PairResult[] = [];
  if (sets.light.size === 0) problems.push("no colour tokens found under :root");
  if (sets.dark.size === 0) problems.push("no colour tokens found under .dark");

  for (const [name, value] of [...sets.light, ...sets.dark, ...sets.systemDark]) {
    if (!parseHexColour(value) && !aliasValue.test(value.trim()))
      problems.push(
        `${name}: "${value}" is not an opaque #rgb or #rrggbb colour nor an alias var(--token)`
      );
  }

  const lightOnly = [...sets.light.keys()].filter((name) => !sets.dark.has(name));
  for (const name of lightOnly.sort()) problems.push(`${name}: defined for light but not for dark`);
  for (const name of [...sets.dark.keys()].sort()) {
    if (!sets.light.has(name)) problems.push(`${name}: defined for dark but not for light`);
  }

  const dark = effectiveTheme(sets, "dark");
  const systemDark = new Map([...sets.light, ...sets.systemDark]);
  for (const name of sameMap(dark, systemDark))
    problems.push(`${name}: the system dark fallback differs from the .dark theme`);

  const themes = new Map<ThemeName, Map<string, string>>();
  for (const theme of ["light", "dark"] as const) {
    const resolved = resolveAliases(effectiveTheme(sets, theme), theme);
    problems.push(...resolved.problems);
    themes.set(theme, resolved.tokens);
  }

  for (const theme of ["light", "dark"] as const)
    problems.push(...topicColourProblems(themes.get(theme) as Map<string, string>, theme));

  const covered = new Set<string>();
  for (const theme of ["light", "dark"] as const) {
    const tokens = themes.get(theme) as Map<string, string>;
    for (const rule of rules) {
      const foregrounds = [...tokens.keys()].filter((name) => rule.foreground.test(name));
      const backgrounds = [...tokens.keys()].filter((name) => rule.background.test(name));
      for (const foreground of foregrounds) {
        for (const background of backgrounds) {
          const foregroundValue = tokens.get(foreground) as string;
          const backgroundValue = tokens.get(background) as string;
          const front = parseHexColour(foregroundValue);
          const back = parseHexColour(backgroundValue);
          if (!front || !back) continue;
          covered.add(foreground).add(background);
          pairs.push({
            rule,
            theme,
            foreground,
            background,
            foregroundValue,
            backgroundValue,
            ratio: contrastRatio(front, back)
          });
        }
      }
    }
  }

  const distances: DistanceResult[] = [];
  for (const theme of ["light", "dark"] as const) {
    const tokens = themes.get(theme) as Map<string, string>;
    for (const rule of distanceRules) {
      const members = orderedTokens(tokens, rule.tokens);
      if (members.length < 2) continue;
      for (const name of members) covered.add(name);
      distances.push(...ruleDistances(rule, theme, tokens, members));
    }
  }

  for (const name of [...sets.light.keys()].sort()) {
    if (!covered.has(name) && !decorativeTokens.has(name))
      problems.push(`${name}: colour token is not part of any contrast rule`);
  }
  for (const rule of rules) {
    if (!pairs.some((pair) => pair.rule === rule))
      problems.push(`rule "${rule.id}" matched no token pair (renamed tokens?)`);
  }
  for (const rule of distanceRules) {
    if (!distances.some((distance) => distance.rule === rule))
      problems.push(`distance rule "${rule.id}" matched fewer than two tokens (renamed tokens?)`);
  }

  const failures = pairs.filter((pair) => pair.ratio < pair.rule.minimum);
  const below = distances.filter((distance) => distance.distance < distance.minimum);
  return {
    pairs,
    failures,
    problems,
    distances,
    distanceFailures: below.filter((distance) => distance.rule.enforced),
    reported: below.filter((distance) => !distance.rule.enforced),
    topicKind: topicKindDistances(themes)
  };
}

/** Every failing pair, distance and structural problem of a check: zero means it passed. */
export function failureCount(result: CheckResult): number {
  return result.failures.length + result.distanceFailures.length + result.problems.length;
}

/** The tokens `pattern` matches, in index order when they end in a number (cell 0, 1, 2…). */
function orderedTokens(tokens: Map<string, string>, pattern: RegExp): string[] {
  const index = (name: string) => Number(/-(\d+)$/u.exec(name)?.[1] ?? Number.NaN);
  const names = [...tokens.keys()].filter(
    (name) => pattern.test(name) && parseHexColour(tokens.get(name) as string) !== null
  );
  return names.every((name) => Number.isInteger(index(name)))
    ? names.sort((a, b) => index(a) - index(b))
    : names;
}

function ruleDistances(
  rule: DistanceRule,
  theme: ThemeName,
  tokens: Map<string, string>,
  members: readonly string[]
): DistanceResult[] {
  const results: DistanceResult[] = [];
  const pairs: [string, string][] = [];
  for (let first = 0; first < members.length; first += 1)
    for (let second = first + 1; second < members.length; second += 1)
      if (rule.pairs === "all" || second === first + 1)
        pairs.push([members[first] as string, members[second] as string]);
  for (const [first, second] of pairs)
    for (const vision of visions)
      results.push(
        distanceBetween(rule, theme, vision, tokens, first, second, rule.minimum[vision])
      );
  return results;
}

function distanceBetween(
  rule: DistanceRule,
  theme: ThemeName,
  vision: Vision,
  tokens: Map<string, string>,
  first: string,
  second: string,
  minimum: number
): DistanceResult {
  const firstValue = tokens.get(first) as string;
  const secondValue = tokens.get(second) as string;
  return {
    rule,
    theme,
    vision,
    first,
    second,
    firstValue,
    secondValue,
    minimum,
    distance: deltaE2000(
      simulateVision(parseHexColour(firstValue) as Rgb, vision),
      simulateVision(parseHexColour(secondValue) as Rgb, vision)
    )
  };
}

/**
 * The topic-to-kind distances (F6 D6, Q4): every `--graph-topic-*` against every `--stance-*`,
 * under each vision, in both themes. Reported, never enforced: topics colour only the branch
 * graph's note dots and legend swatches, kinds only lines, glyphs and words, and both are named.
 */
export const topicKindReport: DistanceRule = {
  id: "topicKindReport",
  description: "topic dots against relation kinds (reported only)",
  tokens: /^--graph-topic-\d+$/u,
  pairs: "all",
  minimum: { normal: 0, deutan: 0, protan: 0, tritan: 0 },
  enforced: false
};

function topicKindDistances(themes: Map<ThemeName, Map<string, string>>): DistanceResult[] {
  const results: DistanceResult[] = [];
  for (const [theme, tokens] of themes) {
    const topics = orderedTokens(tokens, /^--graph-topic-\d+$/u);
    const kinds = orderedTokens(tokens, /^--stance-[a-z-]+$/u);
    for (const topic of topics)
      for (const kind of kinds)
        for (const vision of visions)
          results.push(distanceBetween(topicKindReport, theme, vision, tokens, topic, kind, 0));
  }
  return results;
}

/** CIE L*a*b* (D65) of an sRGB colour. */
export function rgbToLab(colour: Rgb): Lab {
  const r = linearChannel(colour.r);
  const g = linearChannel(colour.g);
  const b = linearChannel(colour.b);
  const x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047;
  const y = 0.2126729 * r + 0.7151522 * g + 0.072175 * b;
  const z = (0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883;
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116);
  return { l: 116 * f(y) - 16, a: 500 * (f(x) - f(y)), b: 200 * (f(y) - f(z)) };
}

const radians = (degrees: number) => (degrees * Math.PI) / 180;
const degrees = (value: number) => {
  const angle = (value * 180) / Math.PI;
  return angle < 0 ? angle + 360 : angle;
};

export interface Lab {
  readonly l: number;
  readonly a: number;
  readonly b: number;
}

/** The CIEDE2000 colour difference of two sRGB colours. */
export function deltaE2000(first: Rgb, second: Rgb): number {
  return deltaE2000Lab(rgbToLab(first), rgbToLab(second));
}

/** The CIEDE2000 colour difference (Sharma, Wu and Dalal's formulation). */
export function deltaE2000Lab(one: Lab, two: Lab): number {
  const chromaMean = (Math.hypot(one.a, one.b) + Math.hypot(two.a, two.b)) / 2;
  const g = 0.5 * (1 - Math.sqrt(chromaMean ** 7 / (chromaMean ** 7 + 25 ** 7)));
  const a1 = (1 + g) * one.a;
  const a2 = (1 + g) * two.a;
  const c1 = Math.hypot(a1, one.b);
  const c2 = Math.hypot(a2, two.b);
  const h1 = c1 === 0 ? 0 : degrees(Math.atan2(one.b, a1));
  const h2 = c2 === 0 ? 0 : degrees(Math.atan2(two.b, a2));
  const deltaL = two.l - one.l;
  const deltaC = c2 - c1;
  let deltaHue = 0;
  if (c1 * c2 !== 0) {
    deltaHue = h2 - h1;
    if (deltaHue > 180) deltaHue -= 360;
    else if (deltaHue < -180) deltaHue += 360;
  }
  const deltaH = 2 * Math.sqrt(c1 * c2) * Math.sin(radians(deltaHue / 2));
  const lMean = (one.l + two.l) / 2;
  const cMean = (c1 + c2) / 2;
  let hMean = h1 + h2;
  if (c1 * c2 !== 0) {
    hMean = Math.abs(h1 - h2) <= 180 ? (h1 + h2) / 2 : (h1 + h2 + (h1 + h2 < 360 ? 360 : -360)) / 2;
  }
  const t =
    1 -
    0.17 * Math.cos(radians(hMean - 30)) +
    0.24 * Math.cos(radians(2 * hMean)) +
    0.32 * Math.cos(radians(3 * hMean + 6)) -
    0.2 * Math.cos(radians(4 * hMean - 63));
  const rotation = 30 * Math.exp(-(((hMean - 275) / 25) ** 2));
  const rc = 2 * Math.sqrt(cMean ** 7 / (cMean ** 7 + 25 ** 7));
  const sl = 1 + (0.015 * (lMean - 50) ** 2) / Math.sqrt(20 + (lMean - 50) ** 2);
  const sc = 1 + 0.045 * cMean;
  const sh = 1 + 0.015 * cMean * t;
  const rt = -Math.sin(radians(2 * rotation)) * rc;
  return Math.sqrt(
    (deltaL / sl) ** 2 +
      (deltaC / sc) ** 2 +
      (deltaH / sh) ** 2 +
      rt * (deltaC / sc) * (deltaH / sh)
  );
}

/**
 * The topic colours of one theme: numbered 1..n with no gap, and each one at least
 * `topicColourMinimumDeltaE` from the next (the last from the first).
 */
export function topicColourProblems(tokens: Map<string, string>, theme: ThemeName): string[] {
  const indices = [...tokens.keys()]
    .map((name) => Number(topicToken.exec(name)?.[1] ?? Number.NaN))
    .filter((index) => Number.isInteger(index))
    .sort((a, b) => a - b);
  if (indices.length === 0) return [];
  const problems: string[] = [];
  indices.forEach((index, position) => {
    if (index !== position + 1)
      problems.push(
        `--graph-topic-${position + 1}: missing in ${theme} (topic colours count from 1)`
      );
  });
  if (problems.length > 0) return problems;
  const colours = indices.map((index) => parseHexColour(tokens.get(`--graph-topic-${index}`)!));
  if (colours.some((colour) => colour === null)) return problems;
  for (let index = 0; index < colours.length; index += 1) {
    const next = (index + 1) % colours.length;
    if (next === index) continue;
    const distance = deltaE2000(colours[index]!, colours[next]!);
    if (distance < topicColourMinimumDeltaE)
      problems.push(
        `${theme} --graph-topic-${index + 1} and --graph-topic-${next + 1}: CIEDE2000 ${distance.toFixed(1)} is below ${topicColourMinimumDeltaE}`
      );
  }
  return problems;
}

function formatRatio(ratio: number): string {
  // Truncate rather than round so 4.499 never prints as a passing 4.50.
  return `${(Math.floor(ratio * 100) / 100).toFixed(2)}:1`;
}

function describePair(pair: PairResult): string {
  return `${pair.theme.padEnd(5)} ${pair.foreground} (${pair.foregroundValue}) on ${pair.background} (${pair.backgroundValue}): ${formatRatio(pair.ratio)}`;
}

function describeDistance(distance: DistanceResult): string {
  // Truncated like the ratios, so a distance just under its minimum never prints as reaching it.
  const value = (Math.floor(distance.distance * 100) / 100).toFixed(2);
  return `${distance.theme.padEnd(5)} ${distance.vision.padEnd(6)} ${distance.first} (${distance.firstValue}) / ${distance.second} (${distance.secondValue}): CIEDE2000 ${value}`;
}

const lowestOf = (distances: readonly DistanceResult[]) =>
  distances.reduce<DistanceResult | null>(
    (worst, distance) =>
      worst === null || distance.distance - distance.minimum < worst.distance - worst.minimum
        ? distance
        : worst,
    null
  );

export function formatReport(result: CheckResult, verbose = false): string {
  const lines: string[] = [];
  if (verbose) {
    for (const pair of result.pairs)
      lines.push(
        `  ${pair.ratio >= pair.rule.minimum ? "ok  " : "FAIL"} ${describePair(pair)} (needs ${pair.rule.minimum}:1, ${pair.rule.id})`
      );
    for (const distance of result.distances) {
      const below = distance.distance < distance.minimum;
      const mark = !below ? "ok  " : distance.rule.enforced ? "FAIL" : "REPORTED";
      lines.push(
        `  ${mark} ${describeDistance(distance)} (needs ${distance.minimum}, ${distance.rule.id})`
      );
    }
    for (const distance of result.topicKind)
      lines.push(`  TOPIC-KIND ${describeDistance(distance)}`);
  }
  for (const pair of result.failures)
    if (!verbose)
      lines.push(
        `  FAIL ${describePair(pair)} (needs ${pair.rule.minimum}:1, ${pair.rule.id}: ${pair.rule.description})`
      );
  if (!verbose) {
    for (const distance of result.distanceFailures)
      lines.push(
        `  FAIL ${describeDistance(distance)} (needs ${distance.minimum}, ${distance.rule.id}: ${distance.rule.description})`
      );
    for (const distance of result.reported)
      lines.push(
        `  REPORTED ${describeDistance(distance)} (needs ${distance.minimum}, ${distance.rule.id}, not enforced)`
      );
  }
  for (const problem of result.problems) lines.push(`  PROBLEM ${problem}`);
  for (const rule of new Set(result.distances.map((distance) => distance.rule))) {
    const lowest = lowestOf(result.distances.filter((distance) => distance.rule === rule));
    if (lowest)
      lines.push(
        `Distance rule ${rule.id} (${rule.enforced ? "enforced" : "reported"}): tightest ${describeDistance(lowest)} (needs ${lowest.minimum}).`
      );
  }
  for (const theme of ["light", "dark"] as const)
    for (const vision of visions) {
      const lowest = lowestOf(
        result.topicKind.filter(
          (distance) => distance.theme === theme && distance.vision === vision
        )
      );
      if (lowest) lines.push(`Topic to kind (reported only): closest ${describeDistance(lowest)}.`);
    }
  if (failureCount(result) === 0) {
    const lowest = result.pairs.reduce((worst, pair) =>
      pair.ratio / pair.rule.minimum < worst.ratio / worst.rule.minimum ? pair : worst
    );
    lines.push(
      `Contrast check passed: ${result.pairs.length} pairs across light and dark (tightest margin: ${describePair(lowest)}).`
    );
  } else {
    lines.push(
      `Contrast check failed: ${result.failures.length} failing pair(s), ${result.distanceFailures.length} distance(s) below their minimum, ${result.problems.length} structural problem(s) in ${result.pairs.length} pairs.`
    );
  }
  return lines.join("\n");
}

// ---------------------------------------------------------------------------------------------
// runtimeOpacityAllowlist: receding marks step down the ink ranks, never a runtime opacity
// (F6 D6, design record F6 3.6). The renderer's code (`R/**/*.{ts,tsx}`, tests excluded) is
// scanned for opacity literals, rgba(), assignments to globalAlpha and color-mix(), and for the
// six sigma constants tracked by name; every hit must be an entry of
// `scripts/contrast/runtime-opacity-allowlist.json`, and every entry must still match a hit, so
// the list only shrinks (T212, T213 and T214 remove their own entries; empty at F6's exit). CSS
// files are out of scope: their shadows, scrim and keyframes are tokens or motion.
// ---------------------------------------------------------------------------------------------

export interface SourceFile {
  /** Repository-relative path with forward slashes. */
  readonly path: string;
  readonly text: string;
}

export interface RuntimeOpacityEntry {
  /** Repository-relative path of the file the entry allows. */
  readonly path: string;
  /** A tracked constant: allows its declaration in `path`. */
  readonly constant?: string;
  /** Exact source lines (trimmed) in `path` the entry allows; each must still be there. */
  readonly lines?: readonly string[];
  /** Where the entry was found when it was seeded (`file:line`), for people only. */
  readonly at?: string;
  /** The card that removes the entry. */
  readonly owner: string;
  readonly reason: string;
}

export interface RuntimeOpacityAllowlist {
  readonly entries: readonly RuntimeOpacityEntry[];
}

export interface RuntimeOpacityFinding {
  readonly path: string;
  /** 1-based line number. */
  readonly line: number;
  /** The trimmed source line. */
  readonly text: string;
  readonly kind: "opacity" | "rgba" | "globalAlpha" | "color-mix" | "constant";
  readonly constant?: string;
}

export interface RuntimeOpacityResult {
  readonly findings: RuntimeOpacityFinding[];
  /** Findings no entry allows: they fail the check. */
  readonly unlisted: RuntimeOpacityFinding[];
  /** Entries (or lines of an entry) that match nothing any more: they fail the check. */
  readonly stale: string[];
  /** Malformed entries. */
  readonly problems: string[];
}

/** The six sigma constants tracked by name (spec 3.5); T212 and T214 delete them. */
export const trackedOpacityConstants = [
  "branchSuggestionOpacity",
  "branchBackgroundOpacity",
  "branchBackgroundLabelOpacity",
  "egoSuggestionOpacity",
  "egoSecondRingFade",
  "egoBackgroundOpacity"
] as const;

const runtimeOpacityPatterns: readonly {
  kind: Exclude<RuntimeOpacityFinding["kind"], "constant">;
  pattern: RegExp;
}[] = [
  // A literal other than 1: full opacity (the risk meter's `opacity: 1`) recedes nothing.
  { kind: "opacity", pattern: /\bopacity\s*:\s*(?!1(?:\.0*)?(?![\d.]))-?(?:\d|\.\d)/u },
  { kind: "rgba", pattern: /\brgba\(/u },
  // An assignment, compound ones included; `globalAlpha: number;` and comparisons are not.
  { kind: "globalAlpha", pattern: /\bglobalAlpha\s*[-+*/]?=(?!=)/u },
  { kind: "color-mix", pattern: /\bcolor-mix\(/u }
];

const commentLine = /^(?:\/\/|\/\*|\*)/u;

/** Every runtime-opacity use and tracked constant declaration in `files`. */
export function findRuntimeOpacity(files: readonly SourceFile[]): RuntimeOpacityFinding[] {
  const declarations = trackedOpacityConstants.map((name) => ({
    name,
    pattern: new RegExp(`\\b(?:const|let|var)\\s+${name}\\b`, "u")
  }));
  const findings: RuntimeOpacityFinding[] = [];
  for (const file of files)
    file.text.split("\n").forEach((source, index) => {
      const text = source.trim();
      if (commentLine.test(text)) return;
      for (const { kind, pattern } of runtimeOpacityPatterns)
        if (pattern.test(text)) findings.push({ path: file.path, line: index + 1, text, kind });
      for (const { name, pattern } of declarations)
        if (pattern.test(text))
          findings.push({
            path: file.path,
            line: index + 1,
            text,
            kind: "constant",
            constant: name
          });
    });
  return findings;
}

/** The scan's findings checked against the allowlist, both ways. */
export function checkRuntimeOpacity(
  files: readonly SourceFile[],
  allowlist: RuntimeOpacityAllowlist
): RuntimeOpacityResult {
  const findings = findRuntimeOpacity(files);
  const problems: string[] = [];
  const stale: string[] = [];
  const allowed = new Set<RuntimeOpacityFinding>();
  for (const entry of allowlist.entries) {
    const label = `${entry.path} (${entry.constant ?? entry.at ?? "lines"})`;
    if (!entry.owner?.trim() || !entry.reason?.trim())
      problems.push(`allowlist entry ${label} needs an owner and a reason`);
    if ((entry.constant === undefined) === (entry.lines === undefined)) {
      problems.push(`allowlist entry ${label} needs exactly one of "constant" and "lines"`);
      continue;
    }
    if (entry.constant !== undefined) {
      if (!(trackedOpacityConstants as readonly string[]).includes(entry.constant))
        problems.push(`allowlist entry ${label}: "${entry.constant}" is not a tracked constant`);
      const hits = findings.filter(
        (finding) =>
          finding.kind === "constant" &&
          finding.constant === entry.constant &&
          finding.path === entry.path
      );
      if (hits.length === 0) stale.push(`${label}: the constant is no longer declared there`);
      for (const hit of hits) allowed.add(hit);
      continue;
    }
    for (const line of entry.lines ?? []) {
      const hits = findings.filter(
        (finding) =>
          finding.kind !== "constant" && finding.path === entry.path && finding.text === line
      );
      if (hits.length === 0) stale.push(`${label}: "${line}" is no longer there`);
      for (const hit of hits) allowed.add(hit);
    }
  }
  return {
    findings,
    unlisted: findings.filter((finding) => !allowed.has(finding)),
    stale,
    problems
  };
}

/** The renderer's TypeScript sources, test files excluded, with repository-relative paths. */
export function rendererSources(
  root: string,
  directory = "apps/desktop/src/renderer"
): SourceFile[] {
  const files: SourceFile[] = [];
  const walk = (absolute: string) => {
    for (const entry of readdirSync(absolute, { withFileTypes: true })) {
      const path = join(absolute, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (/\.tsx?$/u.test(entry.name) && !/\.test\.tsx?$/u.test(entry.name))
        files.push({
          path: relative(root, path).split(sep).join("/"),
          text: readFileSync(path, "utf8")
        });
    }
  };
  walk(join(root, directory));
  return files.sort((a, b) => a.path.localeCompare(b.path));
}

export function formatRuntimeOpacityReport(result: RuntimeOpacityResult): string {
  const lines: string[] = [];
  for (const finding of result.unlisted)
    lines.push(
      `  FAIL ${finding.path}:${finding.line} ${finding.kind}: ${finding.text} (not in runtime-opacity-allowlist.json; step down an ink rank instead)`
    );
  for (const entry of result.stale) lines.push(`  STALE ${entry} (remove the entry)`);
  for (const problem of result.problems) lines.push(`  PROBLEM ${problem}`);
  const failed = result.unlisted.length + result.stale.length + result.problems.length;
  lines.push(
    failed === 0
      ? `Runtime opacity check passed: ${result.findings.length} allowlisted use(s) left.`
      : `Runtime opacity check failed: ${result.unlisted.length} unlisted use(s), ${result.stale.length} stale entr(ies), ${result.problems.length} problem(s).`
  );
  return lines.join("\n");
}
