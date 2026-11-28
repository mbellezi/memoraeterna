import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  checkRuntimeOpacity,
  checkTokens,
  contrastRatio,
  decorativeTokens,
  deltaE2000,
  failureCount,
  formatReport,
  formatRuntimeOpacityReport,
  parseCssBlocks,
  parseHexColour,
  parseTokenSets,
  rendererSources,
  themeTokens,
  type RuntimeOpacityAllowlist
} from "./contrast.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (path: string) => readFileSync(resolve(root, path), "utf8");
const renderer = "apps/desktop/src/renderer";

const tokensCss = read(`${renderer}/tokens.css`);
const stylesCss = read(`${renderer}/styles.css`);
const sets = parseTokenSets(tokensCss);

/** Custom properties declared directly under `:root` (all themes share the non-colour ones). */
const rootTokens = parseCssBlocks(tokensCss).find(
  (block) => block.prelude === ":root"
)!.declarations;
const px = (rem: string) => Number.parseFloat(rem) * 16;

const objectTypes = ["source", "note", "topic", "question", "entity"];
const stances = ["supports", "contradicts", "extends", "depends-on", "example-of", "related"];
const states = ["info", "success", "warning", "danger"];

describe("colour tokens", () => {
  it("meet WCAG AA in the light and dark themes", () => {
    const result = checkTokens(tokensCss);
    // On failure the message lists each pair with its ratio, as the CLI does.
    expect(failureCount(result), formatReport(result)).toBe(0);
  });

  it("define the object-type, relation-stance and state families for both themes", () => {
    const names = [
      ...objectTypes.map((name) => `--object-${name}`),
      ...stances.map((name) => `--stance-${name}`),
      ...states.flatMap((name) => [`--state-${name}`, `--state-${name}-soft`]),
      "--accent",
      "--accent-hover",
      "--text-primary",
      "--text-secondary",
      "--text-tertiary",
      "--text-on-solid",
      "--border-subtle",
      "--border-strong",
      "--surface-canvas",
      "--surface-raised",
      "--surface-soft",
      "--surface-hover",
      "--surface-selected"
    ];
    for (const name of names) {
      expect(sets.light.has(name), `${name} in :root`).toBe(true);
      expect(sets.dark.has(name), `${name} in .dark`).toBe(true);
      expect(sets.systemDark.has(name), `${name} in the system dark fallback`).toBe(true);
    }
  });

  it("use the planned accents with a comfortable margin over AA", () => {
    expect(sets.light.get("--accent")).toBe("#07707f");
    expect(sets.dark.get("--accent")).toBe("#65d6e8");
    const ratio = (foreground: string, background: string) =>
      contrastRatio(parseHexColour(foreground)!, parseHexColour(background)!);
    expect(ratio("#07707f", sets.light.get("--surface-canvas")!)).toBeGreaterThan(5.3);
    expect(ratio("#65d6e8", sets.dark.get("--surface-canvas")!)).toBeGreaterThan(9);
  });

  it("give the system theme the dark values only when no theme is chosen", () => {
    expect(tokensCss).toContain("@media (prefers-color-scheme: dark)");
    expect(tokensCss).toContain(":root:not(.light):not(.dark)");
    expect(sets.systemDark.get("--surface-canvas")).toBe(sets.dark.get("--surface-canvas"));
    // An explicit light theme keeps the light values on a dark OS.
    expect(sets.light.get("--surface-canvas")).not.toBe(sets.dark.get("--surface-canvas"));
    expect(tokensCss).toContain("color-scheme: light dark");
  });

  it("give every topic an area tint and an ink of the same hue per theme, option B's values (D19, D84 (1))", () => {
    // Trial branch t233-palette-b (option B, not chosen yet): a topic is an AREA (a pale tint: hull,
    // ground, swatch), a relation is a LINE. Six of option B's twelve tints (B's 2, 7, 4, 5, 12, 11,
    // the six whose inks sit furthest from the relation kinds); each has an ink at mark strength for
    // the Grafo's dots inside its hull (the owner's amendment). A seventh topic wraps to the first.
    const design = {
      light: {
        tint: ["#ffdcca", "#d9eecb", "#eddeff", "#efe7c0", "#ffd9e5", "#bff2ee"],
        ink: ["#652c03", "#608d39", "#9076ac", "#8e8142", "#a67284", "#488c88"]
      },
      dark: {
        tint: ["#4f2d19", "#2e3c19", "#3e2e4f", "#41360c", "#4f2938", "#00403d"],
        ink: ["#d16306", "#688f16", "#9078ab", "#9a8012", "#b06f87", "#478e89"]
      }
    };
    for (const theme of ["light", "dark"] as const) {
      const tokens = new Map([...sets.light, ...(theme === "dark" ? sets.dark : [])]);
      const of = (suffix: string) =>
        Array.from({ length: 6 }, (_, index) => tokens.get(`--graph-topic-${index + 1}${suffix}`));
      expect(of("")).toEqual(design[theme].tint);
      expect(of("-ink")).toEqual(design[theme].ink);
      expect(tokens.get("--graph-note-dot")).toBe("var(--text-secondary)");
    }
    expect(sets.systemDark.get("--graph-topic-1")).toBe(sets.dark.get("--graph-topic-1"));
    expect(sets.systemDark.get("--graph-topic-1-ink")).toBe(sets.dark.get("--graph-topic-1-ink"));
    for (const set of [sets.light, sets.dark, sets.systemDark])
      expect(set.has("--graph-topic-7")).toBe(false);
  });

  it("keep every topic tint and ink at least CIEDE2000 15 from every relation kind's colour (D6, D84 (1))", () => {
    // D6's coexistence: a topic's area or dot must never read as a relation kind on one canvas.
    // Option B measured, normal vision: tints 39.2 light / 47.3 dark, inks 15.6 light / 19.0 dark
    // (CVD distances are reported by the check).
    for (const theme of ["light", "dark"] as const) {
      const tokens = new Map([...sets.light, ...(theme === "dark" ? sets.dark : [])]);
      const topics = [...tokens.keys()].filter((name) => /^--graph-topic-\d+(-ink)?$/u.test(name));
      const kinds = stances.map((kind) => `--stance-${kind}`);
      expect(topics).toHaveLength(12);
      let minimum = Number.POSITIVE_INFINITY;
      for (const topic of topics)
        for (const kind of kinds)
          minimum = Math.min(
            minimum,
            deltaE2000(parseHexColour(tokens.get(topic)!)!, parseHexColour(tokens.get(kind)!)!)
          );
      expect(minimum, theme).toBeGreaterThanOrEqual(15);
    }
  });

  it("retire the dark-canvas graph tokens: the graph reads the theme (design record 4.1)", () => {
    const retired = /--graph-(canvas|label|object|stance)/u;
    expect(tokensCss).not.toMatch(retired);
    expect(stylesCss).not.toMatch(retired);
    for (const file of [
      "components/graph/graph-tokens.ts",
      "components/viz/dial/Dial.tsx",
      "components/viz/dial/SmallDial.tsx",
      "workspace/destinations/map/relations/RelationsCanvas.tsx",
      "workspace/destinations/map/relations/branch-sigma.ts"
    ])
      expect(read(`${renderer}/${file}`), file).not.toMatch(retired);
  });

  it("keep the graph token reader's fallback palette equal to the light tokens it reads", () => {
    const reader = read(`${renderer}/components/graph/graph-tokens.ts`);
    const block = /fallbackGraphPalette: GraphPalette = \{([\s\S]*?)\n\};/u.exec(reader)?.[1] ?? "";
    const fallback = (field: string) =>
      new RegExp(`\\b${field}: "(#[0-9a-f]{6})"`, "u").exec(block)?.[1];
    const tokenOf = (field: string) =>
      new RegExp(`\\b${field}: "(--[a-z-]+)"`, "u").exec(reader)?.[1] ?? "";
    for (const field of [
      "canvas",
      "label",
      "labelMuted",
      "edge",
      "quiet",
      "accent",
      "note",
      "areaEdge"
    ])
      expect(fallback(field), field).toBe(sets.light.get(tokenOf(field)));
    const stanceBlock = /stance: \{([\s\S]*?)\}/u.exec(block)?.[1] ?? "";
    for (const name of [
      "supports",
      "contradicts",
      "extends",
      "depends_on",
      "example_of",
      "related"
    ])
      expect(new RegExp(`\\b${name}: "(#[0-9a-f]{6})"`, "u").exec(stanceBlock)?.[1], name).toBe(
        sets.light.get(`--stance-${name.replace("_", "-")}`)
      );
    for (const [field, suffix] of [
      ["topic", ""],
      ["topicInk", "-ink"]
    ] as const) {
      const list = new RegExp(`\\b${field}: \\[([\\s\\S]*?)\\]`, "u").exec(block)?.[1] ?? "";
      expect(
        [...list.matchAll(/"(#[0-9a-f]{6})"/gu)].map((match) => match[1]),
        field
      ).toEqual(
        Array.from({ length: 6 }, (_, index) =>
          sets.light.get(`--graph-topic-${index + 1}${suffix}`)
        )
      );
    }
    // The neutral note dot is an alias of --text-secondary, so its fallback is that value.
    expect(fallback("noteDot")).toBe(sets.light.get("--text-secondary"));
  });

  it("rest the branch graph's lines and its receding marks on tokens that keep their bars, with no opacity left", () => {
    // F6 D8: a line rests in `--border-strong` (a boundary, 3:1), a receding dot or label steps down to
    // `--text-tertiary` (text, 4.5:1), and a suggestion is dashed, not fainter. Both against the page ground
    // (`--surface-canvas`) the graph is drawn on, in either theme. The file the colours come from holds no opacity.
    for (const theme of ["light", "dark"] as const) {
      const tokens = new Map([...sets.light, ...(theme === "dark" ? sets.dark : [])]);
      const canvas = parseHexColour(tokens.get("--surface-canvas")!)!;
      const ratio = (name: string) => contrastRatio(parseHexColour(tokens.get(name)!)!, canvas);
      expect(ratio("--border-strong"), `${theme} --border-strong`).toBeGreaterThanOrEqual(3);
      // A line between two topics rests one step quieter and keeps the bar too (T214 R3).
      expect(ratio("--graph-edge-between"), `${theme} --graph-edge-between`).toBeGreaterThanOrEqual(
        3
      );
      expect(ratio("--text-tertiary"), `${theme} --text-tertiary`).toBeGreaterThanOrEqual(4.5);
      // The kind hues of an emphasised line are marks too.
      for (const name of stances)
        expect(ratio(`--stance-${name}`), `${theme} ${name}`).toBeGreaterThanOrEqual(3);
    }
    const sigma = read(`${renderer}/workspace/destinations/map/relations/branch-sigma.ts`);
    expect(sigma).not.toMatch(/Opacity|rgba\(|globalAlpha|blendGraphColor/u);
    expect(read(`${renderer}/components/graph/interaction.ts`)).not.toContain("blendGraphColor");
  });
});

describe("control boundaries", () => {
  const ui = (file: string) => read(`${renderer}/components/ui/${file}`);
  /** Whether a class list holds the utility itself, not a longer one such as `border-border-strong`. */
  const uses = (classes: string, utility: string) =>
    new RegExp(`(^|[\\s"'\`:])${utility}(?=[\\s"'\`/]|$)`, "u").test(classes);
  const secondaryButton = /secondary:\s*"([^"]*)"/u.exec(ui("button.tsx"))?.[1] ?? "";

  it("exempt only the decorative separators and the two lowest scale steps, each with a reason", () => {
    expect([...decorativeTokens.keys()]).toEqual([
      "--border-subtle",
      "--thread",
      "--viz-seq-1",
      "--viz-seq-2"
    ]);
    for (const [name, reason] of decorativeTokens) expect(reason.length, name).toBeGreaterThan(10);
  });

  it("are drawn by Input and the secondary Button with the checked token, never the exempt one", () => {
    expect(secondaryButton).toContain("bg-surface");
    for (const [name, classes] of [
      ["Input", ui("input.tsx")],
      ["secondary Button", secondaryButton]
    ] as const) {
      expect(uses(classes, "border-border-strong"), name).toBe(true);
      expect(uses(classes, "border-border"), name).toBe(false);
    }
    // The utility is the token: border-border-strong is --border-strong, border-border is --border-subtle.
    expect(stylesCss).toContain("--color-border-strong: var(--border-strong);");
    expect(stylesCss).toContain("--color-border: var(--border-subtle);");
  });

  it("bound the Button's chip, the fields and the tag field with the strong boundary, never the subtle one", () => {
    const chip = /chip:\s*cn\(([\s\S]*?)\n\s*\)/u.exec(ui("button.tsx"))?.[1] ?? "";
    expect(chip).not.toBe("");
    expect(uses(chip, "border-border-strong"), "chip").toBe(true);
    expect(uses(chip, "border-border"), "chip").toBe(false);
    for (const file of ["textarea.tsx", "select.tsx", "number-field.tsx", "tag-input.tsx"]) {
      const source = ui(file);
      expect(uses(source, "border-border-strong"), file).toBe(true);
      expect(uses(source, "border-border"), file).toBe(false);
    }
  });

  it("draw no disabled state with opacity: the soft well, the strong dashed edge and secondary ink", () => {
    for (const file of [
      "button.tsx",
      "input.tsx",
      "textarea.tsx",
      "select.tsx",
      "checkbox.tsx",
      "radio-group.tsx",
      "number-field.tsx",
      "slider.tsx",
      "toggle-switch.tsx",
      "text-field.tsx",
      "tag-input.tsx",
      "toast.tsx"
    ])
      expect(ui(file), file).not.toMatch(/(?:^|[\s"'`:])(?:\w+:)*opacity-\d/u);
    // The disabled look keeps the boundary the contrast rules check: --border-strong on --surface-soft.
    const disabledButton =
      /unavailableLook\s*=\s*cn\(([\s\S]*?)\n\);/u.exec(ui("button.tsx"))?.[1] ?? "";
    expect(uses(disabledButton, "border-border-strong")).toBe(true);
    expect(uses(disabledButton, "bg-soft")).toBe(true);
    expect(uses(disabledButton, "text-secondary-foreground")).toBe(true);
  });

  it("keep a solid accent boundary on the pressed secondary Button, checked on every surface", () => {
    const pressed = secondaryButton
      .split(/\s+/u)
      .filter((name) => name.startsWith("aria-pressed:"));
    // The pressed state replaces the border colour, so it must not fall below the unpressed one.
    expect(pressed).toContain("aria-pressed:border-accent");
    expect(pressed.filter((name) => name.startsWith("aria-pressed:border-"))).toEqual([
      "aria-pressed:border-accent"
    ]);
    // No border colour of the secondary Button is translucent: a fraction of a token is not the token.
    expect(secondaryButton).not.toMatch(/(?:^|[\s:])border-[\w-]+\/\d+/u);
    // The pressed fill is the selected surface, and the accent border meets 3:1 on it and on every
    // surface that can host the button, in both themes (the accent-on-surface rule demands 4.5:1).
    expect(pressed).toContain("aria-pressed:bg-accent-soft");
    expect(stylesCss).toContain("--color-accent-soft: var(--surface-selected);");
    const result = checkTokens(tokensCss);
    for (const theme of ["light", "dark"] as const) {
      const accent = result.pairs.filter(
        (pair) => pair.theme === theme && pair.foreground === "--accent"
      );
      expect(accent.map((pair) => pair.background)).toEqual(
        expect.arrayContaining([
          "--surface-selected",
          "--surface-raised",
          "--surface-canvas",
          "--surface-soft"
        ])
      );
      for (const pair of accent)
        expect(pair.ratio, `${theme} accent on ${pair.background}`).toBeGreaterThanOrEqual(3);
    }
  });

  it("meet 3:1 against the fill and the host surface of those controls in both themes", () => {
    const result = checkTokens(tokensCss);
    for (const theme of ["light", "dark"] as const) {
      const pairs = result.pairs.filter(
        (pair) => pair.theme === theme && pair.foreground === "--border-strong"
      );
      // bg-surface (raised) and disabled/hover bg-soft are the fills; the canvas and cards host
      // them; a hovered or selected row hosts them too, and the dial's bands carry its spokes
      // (F6 D21, borderStrongOnSurfaces; light band-1 is the lowest ground, R1-1).
      expect(pairs.map((pair) => pair.background).sort()).toEqual([
        "--surface-canvas",
        "--surface-hover",
        "--surface-raised",
        "--surface-selected",
        "--surface-soft",
        "--viz-band-1",
        "--viz-band-2"
      ]);
      for (const pair of pairs)
        expect(pair.ratio, `${theme} ${pair.background}`).toBeGreaterThanOrEqual(3);
    }
  });
});

describe("scale tokens", () => {
  it("keep the type scale to fixed rem sizes", () => {
    const sizes = [...rootTokens].filter(
      ([name]) => name.startsWith("--type-") && !name.endsWith("-leading")
    );
    expect(sizes.map(([name]) => name)).toEqual([
      "--type-caption",
      "--type-small",
      "--type-body",
      "--type-lead",
      "--type-title",
      "--type-display",
      "--type-reading"
    ]);
    for (const [name, value] of sizes) expect(value, name).toMatch(/^\d+(\.\d+)?rem$/u);
    // The interface sizes grow monotonically; the reading size sits beside them, not in the ramp.
    const pixels = sizes
      .filter(([name]) => name !== "--type-reading")
      .map(([, value]) => px(value));
    expect(pixels).toEqual([...pixels].sort((a, b) => a - b));
    expect(px(rootTokens.get("--type-reading")!)).toBeGreaterThanOrEqual(16);
  });

  it("follow a 4 px spacing grid", () => {
    const spaces = [...rootTokens].filter(([name]) => name.startsWith("--space-"));
    expect(spaces.length).toBeGreaterThanOrEqual(8);
    for (const [name, value] of spaces) {
      const steps = Number(name.slice("--space-".length));
      expect(px(value), name).toBe(steps * 4);
    }
  });

  it("define radii and weights as plain values", () => {
    for (const [name, value] of rootTokens)
      if (name.startsWith("--radius-")) expect(value, name).toMatch(/^\d+(\.\d+)?rem$/u);
    expect(rootTokens.get("--weight-semibold")).toBe("550");
  });
});

describe("motion tokens", () => {
  it("are short and drop to zero for prefers-reduced-motion", () => {
    const durations = [...rootTokens].filter(([name]) => name.startsWith("--motion-"));
    expect(durations.map(([name]) => name)).toEqual([
      "--motion-fast",
      "--motion-base",
      "--motion-slow"
    ]);
    for (const [name, value] of durations) {
      expect(value, name).toMatch(/^\d+ms$/u);
      expect(Number.parseInt(value), name).toBeLessThanOrEqual(300);
    }
    const reduced = parseCssBlocks(tokensCss).find((block) =>
      block.prelude.includes("prefers-reduced-motion: reduce")
    );
    const overrides = reduced?.children.find((child) => child.prelude === ":root")?.declarations;
    for (const [name] of durations) expect(overrides?.get(name), name).toBe("0ms");
  });

  it("drive every animation and transition in styles.css", () => {
    const withoutReduced = (stylesCss.split("@media (prefers-reduced-motion")[0] as string).replace(
      /\/\*[\s\S]*?\*\//gu,
      ""
    );
    const timings = withoutReduced.match(/\b(?:animation|transition):[^;]+;/gu) ?? [];
    // A floor so the match is never empty: four remain since the old graph's tooltip animation left (T157).
    expect(timings.length).toBeGreaterThanOrEqual(4);
    for (const timing of timings) expect(timing).toMatch(/var\(--motion-(fast|base|slow)\)/u);
    expect(withoutReduced).not.toMatch(/\b\d+ms\b/u);
  });
});

describe("bundled fonts", () => {
  const fonts = [
    { package: "@fontsource-variable/inter", family: "Inter Variable", token: "--font-family-ui" },
    {
      package: "@fontsource-variable/source-serif-4",
      family: "Source Serif 4 Variable",
      token: "--font-family-reading"
    }
  ];

  it("import both families from local packages and never from the network", () => {
    for (const font of fonts) {
      expect(stylesCss).toContain(`@import "${font.package}/wght.css";`);
      expect(rootTokens.get(font.token)).toMatch(new RegExp(`^"${font.family}"`, "u"));
    }
    for (const [path, text] of [
      ["tokens.css", tokensCss],
      ["styles.css", stylesCss],
      ["index.html", read(`${renderer}/index.html`)]
    ] as const)
      expect(text, path).not.toMatch(/https?:\/\//u);
  });

  it("ship @font-face rules that point only at files inside the package", () => {
    for (const font of fonts) {
      const css = read(`node_modules/${font.package}/wght.css`);
      expect(css).toContain(`font-family: '${font.family}'`);
      const urls = [...css.matchAll(/url\(([^)]+)\)/gu)].map((match) => match[1] as string);
      expect(urls.length).toBeGreaterThan(0);
      for (const url of urls) expect(url).toMatch(/^\.\/files\/[\w-]+\.woff2$/u);
      expect(read(`node_modules/${font.package}/package.json`)).toContain('"OFL-1.1"');
    }
  });

  it("are pinned to exact versions that STACK.md records", () => {
    const desktop = JSON.parse(read("apps/desktop/package.json")) as {
      dependencies: Record<string, string>;
    };
    const stack = read("STACK.md");
    for (const font of fonts) {
      const version = desktop.dependencies[font.package];
      expect(version, font.package).toMatch(/^\d+\.\d+\.\d+$/u);
      expect(stack).toContain(`\`${font.package}\``);
      expect(stack).toContain(`\`${version}\``);
    }
  });
});

describe("Tailwind bridge", () => {
  const theme = /@theme inline \{([\s\S]*?)\n\}/u.exec(stylesCss)?.[1] ?? "";

  it("maps the shadcn theme colours and the new families onto tokens", () => {
    const mapped = (name: string, token: string) =>
      expect(theme, name).toMatch(new RegExp(`--color-${name}: var\\(--${token}\\);`, "u"));
    mapped("background", "surface-canvas");
    mapped("surface", "surface-raised");
    mapped("soft", "surface-soft");
    mapped("foreground", "text-primary");
    mapped("muted-foreground", "text-tertiary");
    mapped("border", "border-subtle");
    mapped("accent", "accent");
    mapped("accent-foreground", "text-on-solid");
    mapped("accent-soft", "surface-selected");
    for (const name of objectTypes) mapped(`object-${name}`, `object-${name}`);
    for (const name of stances) mapped(`stance-${name}`, `stance-${name}`);
    for (const name of states) {
      mapped(name, `state-${name}`);
      mapped(`${name}-soft`, `state-${name}-soft`);
    }
  });

  it("maps fonts, sizes, radii and spacing onto tokens", () => {
    expect(theme).toContain("--font-sans: var(--font-family-ui);");
    expect(theme).toContain("--font-reading: var(--font-family-reading);");
    expect(theme).toContain("--text-reading: var(--type-reading);");
    expect(theme).toContain("--spacing: var(--space-1);");
    expect(theme).toContain("--radius-md: var(--radius-2);");
    expect(theme).toContain("--default-transition-duration: var(--motion-fast);");
  });

  it("defines no colour of its own and drops Tailwind's default palette (T230)", () => {
    expect(stylesCss).toContain("--color-*: initial;");
    expect(stylesCss).not.toMatch(/--color-slate-/u);
    expect(stylesCss).not.toMatch(/#[0-9a-f]{3,8}\b/iu);
    expect(stylesCss).not.toMatch(/\b(?:rgba?|hsla?|oklch)\(/u);
  });
});

describe("the F5 token additions (T124, design record 4.10)", () => {
  const blocks = parseCssBlocks(tokensCss);
  const darkBlock = blocks.find((block) => block.prelude === ".dark")!.declarations;
  const systemBlock = blocks
    .find((block) => block.prelude.startsWith("@media (prefers-color-scheme: dark)"))
    ?.children.find((child) => child.prelude === ":root:not(.light):not(.dark)")?.declarations;

  it("adds the measure, the two easings, the thread, the scrim and the two shadows", () => {
    for (const name of [
      "--measure",
      "--ease-out",
      "--ease-in-out",
      "--thread",
      "--scrim",
      "--shadow-sheet",
      "--shadow-pop"
    ])
      expect(rootTokens.has(name), `${name} in :root`).toBe(true);
    expect(rootTokens.get("--measure")).toBe("34rem");
    expect(rootTokens.get("--ease-out")).toContain("cubic-bezier(0.2, 0, 0, 1)");
    expect(rootTokens.get("--ease-in-out")).toContain("cubic-bezier(0.4, 0, 0.2, 1)");
  });

  it("gives the thread, the scrim and the shadows a dark value, in .dark and in the system fallback", () => {
    for (const name of [
      "--thread",
      "--scrim",
      "--shadow-sheet",
      "--shadow-pop",
      "--shadow-edge-left"
    ]) {
      expect(darkBlock.get(name), `${name} in .dark`).toBeDefined();
      expect(darkBlock.get(name), `${name} differs from light`).not.toBe(rootTokens.get(name));
      expect(systemBlock?.get(name), `${name} in the system fallback`).toBe(darkBlock.get(name));
    }
    expect(darkBlock.get("--scrim")).toBe("rgba(5, 8, 12, 0.6)");
    expect(rootTokens.get("--scrim")).toBe("rgba(22, 32, 48, 0.32)");
  });

  it("raises the dark strong border to #7a899f and adds no --focus token", () => {
    expect(sets.dark.get("--border-strong")).toBe("#7a899f");
    expect(sets.systemDark.get("--border-strong")).toBe("#7a899f");
    expect(sets.light.get("--border-strong")).toBe("#78859a");
    expect(tokensCss).not.toContain("--focus:");
  });

  it("declares every custom property of .dark in the system fallback with the same value", () => {
    // The two dark blocks are one theme written twice: every token, colour or not, is equal.
    expect(systemBlock).toBeDefined();
    const normalized = (block: Map<string, string>) =>
      [...block].map(([name, value]) => [name, value.replace(/\s+/gu, " ")]).sort();
    expect(normalized(systemBlock!)).toEqual(normalized(darkBlock));
  });

  it("removes every animation and transition under prefers-reduced-motion", () => {
    const reduced = tokensCss.slice(tokensCss.indexOf("@media (prefers-reduced-motion: reduce)"));
    expect(reduced).toMatch(/\*,\s*\*::before,\s*\*::after\s*\{[^}]*animation:\s*none !important/u);
    expect(reduced).toMatch(
      /\*,\s*\*::before,\s*\*::after\s*\{[^}]*transition:\s*none !important/u
    );
  });
});

describe("the F6 colour foundation (T197, D6, design record F6 3.2-3.3)", () => {
  /** The design record's values (round 4), copied exactly; an alias names the token it follows. */
  const design: Record<string, { light: string; dark: string }> = {
    // The five re-pointed kinds are pinned once, in contrast.test.ts's kind table (a palette
    // round edits it there); related never moves (D6).
    "--stance-related": { light: "#5a6577", dark: "#9daabd" },
    "--viz-seq-1": { light: "#cdeaf0", dark: "#1c3f47" },
    "--viz-seq-2": { light: "#8ccad6", dark: "#185a66" },
    "--viz-seq-3": { light: "#3fa0b1", dark: "#0f7e8c" },
    "--viz-seq-4": { light: "#178495", dark: "#22a7b8" },
    "--viz-seq-5": { light: "var(--accent)", dark: "var(--accent)" },
    "--viz-loss-1": { light: "#c07a49", dark: "#b4744a" },
    "--viz-loss-2": { light: "#9a5317", dark: "#f2a066" },
    "--viz-cell-0": { light: "var(--surface-soft)", dark: "#1d2632" },
    "--viz-cell-1": { light: "#bfe6ef", dark: "#193233" },
    "--viz-cell-2": { light: "#7fcbdb", dark: "#01555d" },
    "--viz-band-1": { light: "var(--border-subtle)", dark: "var(--surface-hover)" },
    "--viz-band-2": { light: "var(--surface-soft)", dark: "var(--surface-soft)" },
    "--viz-flow-stay": { light: "var(--thread)", dark: "var(--surface-hover)" },
    "--viz-leader": { light: "#95a1b2", dark: "#56647a" }
  };

  it("declares every new token in all three theme blocks with the design's value", () => {
    for (const [name, value] of Object.entries(design)) {
      expect(sets.light.get(name), `${name} in :root`).toBe(value.light);
      expect(sets.dark.get(name), `${name} in .dark`).toBe(value.dark);
      expect(sets.systemDark.get(name), `${name} in the system fallback`).toBe(value.dark);
    }
    // No --viz-* token beyond the design's list, and no new surface or text token (spec 3.5).
    const viz = [...sets.light.keys()].filter((name) => name.startsWith("--viz-"));
    expect(viz.sort()).toEqual(
      Object.keys(design)
        .filter((name) => name.startsWith("--viz-"))
        .sort()
    );
    expect([...sets.light.keys()].filter((name) => /^--(surface|text)-/u.test(name))).toEqual([
      "--surface-canvas",
      "--surface-raised",
      "--surface-soft",
      "--surface-hover",
      "--surface-selected",
      "--text-primary",
      "--text-secondary",
      "--text-tertiary",
      "--text-on-solid"
    ]);
  });

  it("leaves runtime opacity in the renderer only where the allowlist names it, every entry in use", () => {
    const allowlist = JSON.parse(
      read("scripts/contrast/runtime-opacity-allowlist.json")
    ) as RuntimeOpacityAllowlist;
    const result = checkRuntimeOpacity(rendererSources(root), allowlist);
    expect(
      result.unlisted.length + result.stale.length + result.problems.length,
      formatRuntimeOpacityReport(result)
    ).toBe(0);
    // T212, T213 and T214 deleted their code and their entries: the list is empty (F6's exit). A new use
    // is drawn in a lower ink token, or it is added here with its card and its reason in the same change.
    const empty =
      "the allowlist is empty: a receding mark steps down an ink rank instead of taking an opacity";
    expect(allowlist.entries.length, empty).toBe(0);
    expect(result.findings.length, empty).toBe(0);
  });

  it("resolves each alias to the base token it names in that theme", () => {
    const light = themeTokens(tokensCss, "light");
    const dark = themeTokens(tokensCss, "dark");
    expect(light.get("--viz-band-1")).toBe("#e3e8ee");
    expect(light.get("--viz-band-2")).toBe("#eef2f6");
    expect(light.get("--viz-flow-stay")).toBe("#cfd7e1");
    expect(dark.get("--viz-band-1")).toBe("#283548");
    expect(dark.get("--viz-band-2")).toBe("#202b39");
    expect(dark.get("--viz-flow-stay")).toBe("#283548");
    // The ramp's top step is the accent and the light quiet cell is the soft surface, by alias.
    expect(light.get("--viz-seq-5")).toBe(light.get("--accent"));
    expect(dark.get("--viz-seq-5")).toBe(dark.get("--accent"));
    expect(light.get("--viz-cell-0")).toBe(light.get("--surface-soft"));
  });

  it("registers the F6 contrast rules, each over the tokens it names", () => {
    const result = checkTokens(tokensCss);
    const pairsOf = (id: string, theme: "light" | "dark") =>
      result.pairs
        .filter((pair) => pair.rule.id === id && pair.theme === theme)
        .map((pair) => `${pair.foreground} on ${pair.background}`)
        .sort();
    const kinds = stances.map((name) => `--stance-${name}`);
    const grounds = ["--surface-hover", "--surface-raised", "--surface-selected", "--surface-soft"];
    for (const theme of ["light", "dark"] as const) {
      expect(pairsOf("stanceWordOnGrounds", theme)).toEqual(
        kinds.flatMap((kind) => grounds.map((ground) => `${kind} on ${ground}`)).sort()
      );
      expect(pairsOf("stanceKnockoutInk", theme)).toEqual(
        kinds.map((kind) => `--text-on-solid on ${kind}`).sort()
      );
      expect(pairsOf("accentOnStateSoft", theme)).toEqual(
        states.map((state) => `--accent on --state-${state}-soft`).sort()
      );
      // D21's "danger pair" (the danger button's label on its fill) is text-on-solid's own pair.
      expect(pairsOf("text-on-solid", theme)).toContain("--text-on-solid on --state-danger");
      expect(pairsOf("vizNamesOnSheet", theme)).toEqual([
        "--text-primary on --surface-raised",
        "--text-secondary on --surface-raised"
      ]);
      expect(pairsOf("vizCellCounts", theme)).toEqual([
        "--text-secondary on --viz-cell-0",
        "--text-secondary on --viz-cell-1"
      ]);
      expect(pairsOf("vizCellMarks", theme)).toEqual([
        "--accent on --viz-cell-2",
        "--state-warning on --viz-cell-2"
      ]);
      expect(pairsOf("vizSeqMarks", theme)).toEqual(
        ["--viz-loss-1", "--viz-loss-2", "--viz-seq-3", "--viz-seq-4", "--viz-seq-5"].map(
          (name) => `${name} on --surface-raised`
        )
      );
      expect(pairsOf("vizCellNames", theme)).toEqual(
        [0, 1, 2].map((step) => `--text-primary on --viz-cell-${step}`)
      );
      expect(pairsOf("vizLeaderOnBands", theme)).toEqual(
        ["--surface-raised", "--surface-selected", "--viz-band-1", "--viz-band-2"].map(
          (ground) => `--viz-leader on ${ground}`
        )
      );
    }
  });
});
