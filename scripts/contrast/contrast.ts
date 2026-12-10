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
/**
 * Minimum lightness ratio between the alluvial's moved ribbon and the stay ribbon under it, so the
 * greyscale read keeps them apart (spec F6 4.4 A3); a step between two marks, not a WCAG bar.
 */
export const greyscaleStepMinimum = 2;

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
  /**
   * A registered exception below WCAG AA, with its basis. Its pairs are still enforced at
   * `minimum`, but the report prints them apart from the AA summary, never as AA.
   */
  readonly exception?: string;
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
    id: "stanceKnockoutInk",
    description:
      "the on-solid ink knocked out of a relation-kind fill (the small dial's numbered discs, text at 4.5:1)",
    foreground: /^--text-on-solid$/u,
    background: /^--stance-[a-z-]+$/u,
    minimum: textMinimum
  },
  {
    id: "borderStrongOnSurfaces",
    description:
      "control boundaries, spokes and bars on every surface (hover and selected included) and on the dial's bands",
    foreground: /^--border-strong$/u,
    background: /^--(surface-[a-z]+|viz-band-[12])$/u,
    minimum: glyphMinimum
  },
  {
    id: "graphEdgeBetweenOnCanvas",
    description:
      "the Grafo's lines between two topics at rest, one step quieter than a line inside a topic (F6 T214 R3)",
    foreground: /^--graph-edge-between$/u,
    background: /^--surface-canvas$/u,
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
    id: "vizSeqMarks",
    description: "sequential and loss marks (ribbons, bars, cells) on the chart ground",
    foreground: /^--viz-(seq-[345]|loss-[12])$/u,
    background: /^--surface-raised$/u,
    minimum: glyphMinimum
  },
  {
    id: "vizNamesOnSheet",
    description: "chart names and titles on the chart ground (design record F6 3: names 7:1)",
    foreground: /^--text-(primary|secondary)$/u,
    background: /^--surface-raised$/u,
    minimum: nameMinimum
  },
  {
    id: "vizCellNames",
    description: "names on every Árvore cell step",
    foreground: /^--text-primary$/u,
    background: /^--viz-cell-\d+$/u,
    minimum: nameMinimum
  },
  {
    id: "vizCellCounts",
    description: 'counts, separators and "+N" in --text-secondary on the two quiet cell steps',
    foreground: /^--text-secondary$/u,
    background: /^--viz-cell-[01]$/u,
    minimum: textMinimum
  },
  {
    id: "vizCellMarks",
    description: "the ⚠ glyph and the accent inset on the loud cell step",
    foreground: /^--(accent|state-warning)$/u,
    background: /^--viz-cell-2$/u,
    minimum: glyphMinimum
  },
  {
    id: "vizLeaderOnBands",
    description: "the dial's 13-40 leaders on the sheet, both bands and the selection",
    foreground: /^--viz-leader$/u,
    background: /^--(surface-raised|surface-selected|viz-band-[12])$/u,
    minimum: leaderMinimum,
    exception:
      "D21: 2:1, below the 3:1 of WCAG 1.4.11; the dot-label tie is also given by label adjacency, the kind word, the list twin (A4) and the focus readout"
  },
  {
    id: "vizMovedOverStay",
    description:
      "the alluvial's moved ribbon over the stay ribbon, by lightness alone (spec F6 4.4 A3, the greyscale read; vizFlowMovedStay holds the hue half)",
    foreground: /^--viz-seq-3$/u,
    background: /^--viz-flow-stay$/u,
    minimum: greyscaleStepMinimum
  },
  /*
   * Option B (trial branch t233-palette-b, D84 (1)): a topic is an AREA, a relation is a LINE. The
   * registered rule "graph-topic" (every --graph-topic-* at 3:1 on every --surface-*, as a mark)
   * cannot hold for a pale tint (1.0-1.45:1 on the grounds by design), so it is replaced by an
   * area rule (text on each tint), a mark rule for each topic's ink (the owner's amendment: the
   * Grafo's dots inside a topic keep its hue) and the neutral dot of a note outside any topic.
   * A tint is never judged as a mark: its edge is drawn in --border-subtle or --border-strong.
   */
  {
    id: "graphTopicAreaText",
    description:
      "names and counts in --text-primary on a topic's area tint (hulls, grounds, swatches; option B)",
    foreground: /^--text-primary$/u,
    background: /^--graph-topic-\d+$/u,
    minimum: textMinimum
  },
  {
    id: "graphTopicInk",
    description:
      "a topic's ink (the Grafo's note dots inside its hull, the dot in a swatch) on every topic tint and on the graph's grounds (WCAG 1.4.11)",
    foreground: /^--graph-topic-\d+-ink$/u,
    background: /^--(graph-topic-\d+|surface-(raised|canvas))$/u,
    minimum: glyphMinimum
  },
  {
    id: "graphNoteDot",
    description: "the neutral dot of a note outside any drawn topic, on app surfaces (WCAG 1.4.11)",
    foreground: /^--graph-note-dot$/u,
    background: /^--surface-[a-z]+$/u,
    minimum: glyphMinimum
  }
];

/** Colour tokens that are deliberately not part of any pair, each with its reason. */
export const decorativeTokens: ReadonlyMap<string, string> = new Map([
  ["--border-subtle", "a decorative separator; boundaries use --border-strong"],
  ["--thread", "a decorative structure line; the meaning is carried by shape and text"],
  ["--viz-seq-1", "the lowest sequential step, a fill that carries nothing alone"],
  ["--viz-seq-2", "a low sequential step, a fill that carries nothing alone"]
]);

/**
 * Custom properties that are not colours. Every other `--*` declared in a theme block is a colour
 * token, so a new colour under any name is checked (opaque hex or alias, both themes, a rule).
 */
const nonColourToken =
  /^--(type|space|radius|weight|motion|ease|measure|font-family|shadow|scrim)(-|$)/u;
/** Values that look like colours; a non-colour token (other than shadows and the scrim) holding one is refused. */
const colourLikeValue =
  /(?:^#[0-9a-f]{3,8}$|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix)\(|^var\(\s*--)/iu;
const colourValuedNonColour = /^--(shadow|scrim)(-|$)/u;

/**
 * Neighbouring topic colours (index i and i + 1, the last and the first) differ by at least this
 * CIEDE2000 distance in each theme, so two sibling topics never read as one *(cal.)*.
 */
export const topicColourMinimumDeltaE = 20;
const topicToken = /^--graph-topic-(\d+)$/u;
/** An alias: a colour token whose value is another colour token of the same theme. */
const aliasValue = /^var\(\s*(--[a-z0-9-]+)\s*\)$/u;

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
  /** Custom properties declared more than once in this block (the last one wins). */
  readonly duplicates: string[];
}

/** Parses nested CSS blocks, ignoring comments; strings and parentheses may contain `;{}`. */
export function parseCssBlocks(css: string): CssBlock[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//gu, "");
  const root: CssBlock = { prelude: "", declarations: new Map(), children: [], duplicates: [] };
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
    if (!name.startsWith("--")) return;
    const block = stack.at(-1) as CssBlock;
    if (block.declarations.has(name)) block.duplicates.push(name);
    block.declarations.set(name, declaration.slice(colon + 1).trim());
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
        children: [],
        duplicates: []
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

/** Whether a custom property is a colour token: every name outside the non-colour list is one. */
function isColourToken(name: string): boolean {
  return !nonColourToken.test(name);
}

function selectorsOf(prelude: string): string[] {
  return prelude
    .split(",")
    .map((selector) => selector.trim())
    .filter(Boolean);
}

/** Whether the block or any block inside it declares a colour token. */
function hasColour(block: CssBlock): boolean {
  return [...block.declarations.keys()].some(isColourToken) || block.children.some(hasColour);
}

/** The dark media query, exactly: `not (…)` and `and (…)` variants are other at-rules. */
const darkMediaPrelude = /^@media \(prefers-color-scheme:\s*dark\)$/u;

/**
 * Collects the colour tokens of each theme from the stylesheet text. Colour tokens may live in
 * three places only: a top-level `:root` / `.light` block, a top-level `.dark` block, and
 * `:root:not(.light):not(.dark)` directly under `@media (prefers-color-scheme: dark)`. A colour
 * token anywhere else (another at-rule, a nested rule, a grouped selector) is a problem, so no
 * override can escape the check.
 */
export function parseTokenSets(css: string): TokenSets {
  const light = new Map<string, string>();
  const dark = new Map<string, string>();
  const systemDark = new Map<string, string>();
  const problems: string[] = [];
  const collect = (into: Map<string, string>, block: CssBlock) => {
    for (const [name, value] of block.declarations) if (isColourToken(name)) into.set(name, value);
  };
  /** Refuses colour tokens in any block below a classified one (nested rules, at-rules). */
  const refuseInside = (block: CssBlock, path: string) => {
    for (const child of block.children)
      if (hasColour(child))
        problems.push(
          `colour tokens under "${path} > ${child.prelude}" are outside the three theme blocks`
        );
  };
  const reportDuplicates = (block: CssBlock, path: string) => {
    for (const name of block.duplicates) problems.push(`${name} declared twice in "${path}"`);
    for (const child of block.children) reportDuplicates(child, `${path} > ${child.prelude}`);
  };
  const reportColourLikeNonColours = (block: CssBlock, path: string) => {
    for (const [name, value] of block.declarations)
      if (
        !isColourToken(name) &&
        !colourValuedNonColour.test(name) &&
        colourLikeValue.test(value.trim()) &&
        // An alias is colour-like only when it names a colour token (`var(--space-4)` is not one).
        isColourToken(aliasValue.exec(value.trim())?.[1] ?? "--colour")
      )
        problems.push(
          `${name}: "${value}" in "${path}" looks like a colour under a non-colour name`
        );
    for (const child of block.children)
      reportColourLikeNonColours(child, `${path} > ${child.prelude}`);
  };
  for (const block of parseCssBlocks(css)) {
    reportDuplicates(block, block.prelude);
    reportColourLikeNonColours(block, block.prelude);
    const selectors = selectorsOf(block.prelude);
    if (block.prelude.startsWith("@")) {
      if (darkMediaPrelude.test(block.prelude)) {
        for (const child of block.children) {
          if (child.prelude === systemSelector) {
            collect(systemDark, child);
            refuseInside(child, `${block.prelude} > ${child.prelude}`);
          } else if (hasColour(child))
            problems.push(
              `colour tokens under "${child.prelude}" in the dark media query must use "${systemSelector}"`
            );
        }
      } else if (hasColour(block))
        problems.push(`colour tokens under "${block.prelude}" are outside the three theme blocks`);
    } else if (
      selectors.length > 0 &&
      selectors.every((selector) => lightSelectors.has(selector))
    ) {
      collect(light, block);
      refuseInside(block, block.prelude);
    } else if (selectors.length > 0 && selectors.every((selector) => selector === ".dark")) {
      collect(dark, block);
      refuseInside(block, block.prelude);
    } else if (hasColour(block)) {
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
  },
  {
    id: "vizFlowMovedStay",
    description:
      "the alluvial's moved ribbon (--viz-seq-3) apart from the stay ribbon it is drawn over, under every vision (design record F6 3.3: >= 16.9; floor 15 *(cal.)*)",
    tokens: /^--viz-(seq-3|flow-stay)$/u,
    pairs: "all",
    minimum: { normal: 15, deutan: 15, protan: 15, tritan: 15 },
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
        `${name}: "${value}" is not an opaque #rgb or #rrggbb colour nor an alias var(--token)` +
          (colourLikeValue.test(value.trim())
            ? ""
            : "; if it is not a colour, add its prefix to nonColourToken in scripts/contrast/contrast.ts")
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
 * The topic-to-kind distances (F6 D6, Q4): every `--graph-topic-*` (option B: each area tint and
 * each topic ink) against every `--stance-*`, under each vision, in both themes. Reported here;
 * `tokens.test.ts` pins the normal-vision minimum at 15 (D84 (1)).
 */
export const topicKindReport: DistanceRule = {
  id: "topicKindReport",
  description: "topic tints and inks against relation kinds (reported only)",
  tokens: /^--graph-topic-\d+(-ink)?$/u,
  pairs: "all",
  minimum: { normal: 0, deutan: 0, protan: 0, tritan: 0 },
  enforced: false
};

function topicKindDistances(themes: Map<ThemeName, Map<string, string>>): DistanceResult[] {
  const results: DistanceResult[] = [];
  for (const [theme, tokens] of themes) {
    const topics = orderedTokens(tokens, topicKindReport.tokens);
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
  // Registered exceptions are enforced at their own bar but never counted as AA.
  for (const rule of new Set(result.pairs.map((pair) => pair.rule)))
    if (rule.exception)
      for (const theme of ["light", "dark"] as const) {
        const own = result.pairs.filter((pair) => pair.rule === rule && pair.theme === theme);
        const lowest = own.reduce<PairResult | null>(
          (worst, pair) => (worst === null || pair.ratio < worst.ratio ? pair : worst),
          null
        );
        if (lowest)
          lines.push(
            `Registered exception (not AA): ${rule.id}, ${own.length} pairs, lowest ${describePair(lowest)} (bar ${rule.minimum}:1; ${rule.exception}).`
          );
      }
  if (failureCount(result) === 0) {
    const aa = result.pairs.filter((pair) => !pair.rule.exception);
    const lowest = aa.reduce((worst, pair) =>
      pair.ratio / pair.rule.minimum < worst.ratio / worst.rule.minimum ? pair : worst
    );
    const perTheme = (theme: ThemeName) => aa.filter((pair) => pair.theme === theme).length;
    lines.push(
      `Contrast check passed: ${aa.length} AA pairs (light ${perTheme("light")}, dark ${perTheme("dark")}) plus ${result.pairs.length - aa.length} registered-exception pairs (tightest AA margin: ${describePair(lowest)}).`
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
// (F6 D6, design record F6 3.6). The renderer's code (`R/**/*.{ts,tsx}`, tests excluded, comments
// blanked) is scanned for:
//   everywhere: an opacity property or assignment (`opacity: 0.4`, `fillOpacity={0.3}`,
//     `plateOpacity = 0.9`, a ternary or call) whose right-hand side holds a literal strictly between
//     0 and 1 (or 0% and 100%): 0 hides and 1 is full, so a fade (`open ? 1 : 0`) is no receding
//     mark; rgba(), rgb()/hsl() with a slash alpha, hsla(), assignments to globalAlpha, color-mix(),
//     a blendGraphColor call with a 4th (opacity) argument that is not a tracked constant, and the
//     six sigma constants tracked by name;
//   in the visualization folders (`vizFolders`) also: `#rrggbbaa`, a two-digit alpha suffix after a
//     colour interpolation (`${palette.x}66`), any JSX/SVG opacity attribute (`opacity={dim}`,
//     `fill-opacity=`), Tailwind `opacity-NN` / `opacity-[.4]` and colour utilities with `/NN` or
//     `/[0.4]` (arbitrary colours too; the font-size/line-height shorthand `text-xs/5` is not one).
// Outside the visualization folders Tailwind opacity utilities are disabled-state and Settings
// styling, and an 8-digit `#…` there is more often an anchor or an ID than a colour: out of scope.
// A text scan cannot see an opacity that carries no literal (`style={{ opacity: dim }}`), in the
// visualization folders as anywhere else; reviews keep that rule.
// Review-only too (the scan cannot read them): `Object.assign(ctx, { globalAlpha })`,
// `ctx["globalAlpha"] = …`, `rgb(var(--x) / .4)` (the slash after a nested call), a CSS
// `filter: opacity()` and alpha helpers such as `withAlpha(colour, 0.4)`.
// Every hit must be an entry of `scripts/contrast/runtime-opacity-allowlist.json` (an exact source
// line, once per listed copy, or a tracked constant), and every entry must still match a hit, so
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
  /**
   * Exact source lines (trimmed) in `path` the entry allows. Each listed string allows one
   * occurrence; a file that really repeats a line lists it as many times. Each must still be there.
   */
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

export type RuntimeOpacityKind =
  | "opacity"
  | "rgba"
  | "alpha-colour"
  | "globalAlpha"
  | "color-mix"
  | "blendGraphColor"
  | "viz-opacity"
  | "constant";

export interface RuntimeOpacityFinding {
  readonly path: string;
  /** 1-based line number. */
  readonly line: number;
  /** The trimmed source line. */
  readonly text: string;
  /** The first kind the line matched (one finding per line, constants apart). */
  readonly kind: RuntimeOpacityKind;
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

/**
 * The sigma constants tracked by name (spec 3.5). T212 retired the ego graph and its three; T214
 * deletes the branch's.
 */
export const trackedOpacityConstants = [
  "branchSuggestionOpacity",
  "branchBackgroundOpacity",
  "branchBackgroundLabelOpacity"
] as const;

/** Folders (and files) that draw visualizations, where every opacity form is refused. */
export const vizFolders = [
  "apps/desktop/src/renderer/components/graph/",
  "apps/desktop/src/renderer/components/viz/",
  "apps/desktop/src/renderer/workspace/destinations/map/",
  "apps/desktop/src/renderer/components/inbox/InboxDiff.tsx",
  "apps/desktop/src/renderer/components/inbox/inbox-diff-model.ts",
  "apps/desktop/src/renderer/components/inbox/risk-meter.ts"
] as const;

/**
 * The Grafo's whole-library views (the living graph and its lens, F7): the owner asked for alpha
 * blending there on 2026-12-10, so their marks recede by fading (`rules/frontend.md`, Visual language)
 * and the scan leaves exactly these two folders out. Everywhere else the ink ranks stand.
 */
export const alphaBlendedFolders = [
  "apps/desktop/src/renderer/components/graph/living/",
  "apps/desktop/src/renderer/workspace/destinations/map/library/"
] as const;

/** An opacity property or assignment and its right-hand side up to the next `,` `;` or `}`. */
const opacityAssignment = /(?<![\w$-])[A-Za-z]*[Oo]pacity\s*(?::|=(?![=>]))\s*([^,;}]*)/gu;
/** A numeric literal (not part of a name or of another number), with its percent sign if any. */
const numericLiteral = /(?<![\w.$])(\d*\.\d+|\d+)(%?)(?![\w.])/gu;

/**
 * Whether an opacity right-hand side holds a literal that recedes: strictly between 0 and 1, or
 * between 0% and 100%. 0 hides and 1 is full; neither draws a fainter mark.
 */
function hasReceding(rhs: string): boolean {
  return [...rhs.matchAll(numericLiteral)].some((match) => {
    const value = Number(match[1]);
    const full = match[2] === "%" ? 100 : 1;
    return value > 0 && value < full;
  });
}

const runtimeOpacityPatterns: readonly {
  kind: Exclude<RuntimeOpacityKind, "constant" | "blendGraphColor" | "opacity">;
  pattern: RegExp;
  vizOnly?: true;
}[] = [
  { kind: "rgba", pattern: /\b(?:rgba|hsla)\(/u },
  { kind: "alpha-colour", pattern: /\b(?:rgb|hsl)\([^)]*\//u },
  { kind: "alpha-colour", pattern: /#[0-9a-f]{8}\b/iu, vizOnly: true },
  {
    kind: "alpha-colour",
    pattern: /\$\{[^}]*(?:hex|colou?r|stance|palette|token)[^}]*\}[0-9a-f]{2}\b/iu,
    vizOnly: true
  },
  // An assignment, compound ones included; `globalAlpha: number;` and comparisons are not.
  { kind: "globalAlpha", pattern: /\bglobalAlpha\s*[-+*/]?=(?!=)/u },
  { kind: "color-mix", pattern: /\bcolor-mix\(/u },
  { kind: "viz-opacity", pattern: /(?<![\w-])(?:fill|stroke|stop)?[Oo]pacity=\{/u, vizOnly: true },
  { kind: "viz-opacity", pattern: /\b(?:fill|stroke|stop)-opacity=/u, vizOnly: true },
  { kind: "viz-opacity", pattern: /(?:^|[\s"'`:])opacity-(?:\d+|\[)/u, vizOnly: true },
  {
    kind: "viz-opacity",
    // A colour utility (named or arbitrary) with an opacity modifier, `/NN` or `/[0.4]`; `text-xs/5`
    // and the other font-size/line-height shorthands are not colours.
    pattern:
      /\b(?:bg|fill|stroke|text(?!-(?:xs|sm|base|lg|\d*xl|reading)\/)|border|ring|outline|divide|from|via|to|shadow|decoration|accent|caret)-(?:[a-z][\w-]*|\[[^\]\s]+\])\/(?:\d{1,3}\b|\[[^\]\s]+\])/u,
    vizOnly: true
  }
];

/**
 * The text with every comment blanked (newlines kept, so line numbers hold). Strings and template
 * literals are kept: a colour written in a string is code.
 */
export function blankComments(text: string): string {
  let out = "";
  let state: "code" | "line" | "block" | "'" | '"' | "`" = "code";
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index] as string;
    const next = text[index + 1];
    if (state === "line") {
      if (char === "\n") {
        state = "code";
        out += char;
      } else out += " ";
    } else if (state === "block") {
      if (char === "*" && next === "/") {
        state = "code";
        out += "  ";
        index += 1;
      } else out += char === "\n" ? "\n" : " ";
    } else if (state === "code") {
      if (char === "/" && next === "/") {
        state = "line";
        out += "  ";
        index += 1;
      } else if (char === "/" && next === "*") {
        state = "block";
        out += "  ";
        index += 1;
      } else {
        if (char === "'" || char === '"' || char === "`") state = char;
        out += char;
      }
    } else {
      // Inside a string: a backslash escapes the next character; a line ends a quoted string.
      out += char;
      if (char === "\\" && next !== undefined && next !== "\n") {
        out += next;
        index += 1;
      } else if (char === state || (char === "\n" && state !== "`")) state = "code";
    }
  }
  return out;
}

/** The top-level arguments of a call's argument text (`a, f(b, c), d` → three). */
function topLevelArguments(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const char of text) {
    if ("([{".includes(char)) depth += 1;
    else if (")]}".includes(char)) depth -= 1;
    if (char === "," && depth === 0) {
      parts.push(current.trim());
      current = "";
    } else current += char;
  }
  if (current.trim() !== "") parts.push(current.trim());
  return parts;
}

/** A call of blendGraphColor (not its declaration), with its argument text. */
const blendCall = /(?<!\bfunction\s+)\bblendGraphColor\(([^()]*(?:\([^()]*\)[^()]*)*)\)/gu;

/** Every runtime-opacity use and tracked constant declaration in `files`. */
export function findRuntimeOpacity(files: readonly SourceFile[]): RuntimeOpacityFinding[] {
  const declarations = trackedOpacityConstants.map((name) => ({
    name,
    pattern: new RegExp(`\\b(?:const|let|var)\\s+${name}\\b`, "u")
  }));
  const tracked = new Set<string>(trackedOpacityConstants);
  const findings: RuntimeOpacityFinding[] = [];
  for (const file of files) {
    if (alphaBlendedFolders.some((folder) => file.path.startsWith(folder))) continue;
    const viz = vizFolders.some((folder) => file.path.startsWith(folder));
    const source = file.text.split("\n");
    const code = blankComments(file.text);
    const codeLines = code.split("\n");
    const kinds = new Map<number, RuntimeOpacityKind>();
    const mark = (line: number, kind: RuntimeOpacityKind) => {
      if (!kinds.has(line)) kinds.set(line, kind);
    };
    codeLines.forEach((text, index) => {
      if (text.trim() === "") return;
      const line = index + 1;
      const constant = declarations.find(({ pattern }) => pattern.test(text));
      if (constant) {
        findings.push({
          path: file.path,
          line,
          text: (source[index] as string).trim(),
          kind: "constant",
          constant: constant.name
        });
        return;
      }
      for (const match of text.matchAll(opacityAssignment))
        if (hasReceding(match[1] as string)) mark(line, "opacity");
      for (const { kind, pattern, vizOnly } of runtimeOpacityPatterns)
        if ((!vizOnly || viz) && pattern.test(text)) mark(line, kind);
    });
    for (const match of code.matchAll(blendCall)) {
      const args = topLevelArguments(match[1] as string);
      if (args.length >= 4 && !tracked.has(args[3] as string))
        mark(code.slice(0, match.index).split("\n").length, "blendGraphColor");
    }
    for (const [line, kind] of [...kinds].sort((a, b) => a[0] - b[0]))
      findings.push({
        path: file.path,
        line,
        text: (source[line - 1] as string).trim(),
        kind
      });
  }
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
    // Each listed string allows one occurrence, in line order.
    const wanted = new Map<string, number>();
    for (const line of entry.lines ?? []) wanted.set(line, (wanted.get(line) ?? 0) + 1);
    for (const [line, count] of wanted) {
      const hits = findings.filter(
        (finding) =>
          finding.kind !== "constant" &&
          finding.path === entry.path &&
          finding.text === line &&
          !allowed.has(finding)
      );
      if (hits.length === 0) stale.push(`${label}: "${line}" is no longer there`);
      else if (hits.length < count)
        stale.push(`${label}: "${line}" is listed ${count} times but used ${hits.length}`);
      for (const hit of hits.slice(0, count)) allowed.add(hit);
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
      `  FAIL ${finding.path}:${finding.line} ${finding.kind}: ${finding.text} (no runtime-opacity-allowlist.json entry allows it: draw the receding mark in a lower ink token; if it is an allowlisted use whose line changed, replace the old text in that entry's "lines")`
    );
  for (const entry of result.stale)
    lines.push(
      `  STALE ${entry} (the code is gone: remove the entry; if the line only changed, replace its text in "lines" with the one in the FAIL line above)`
    );
  for (const problem of result.problems) lines.push(`  PROBLEM ${problem}`);
  const failed = result.unlisted.length + result.stale.length + result.problems.length;
  lines.push(
    failed === 0
      ? `Runtime opacity check passed: ${result.findings.length} allowlisted use(s) left.`
      : `Runtime opacity check failed: ${result.unlisted.length} unlisted use(s), ${result.stale.length} stale entr(ies), ${result.problems.length} problem(s).`
  );
  return lines.join("\n");
}
