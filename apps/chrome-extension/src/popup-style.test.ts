import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("./popup.css", import.meta.url), "utf8");
const desktopTokens = readFileSync(
  new URL("../../desktop/src/renderer/tokens.css", import.meta.url),
  "utf8"
);

type Theme = Record<string, string>;

/** `--name: #hex;` declarations of one block. */
function declarations(block: string): Theme {
  return Object.fromEntries(
    [...block.matchAll(/(--[\w-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)].map((match) => [
      match[1]!,
      match[2]!.toLowerCase()
    ])
  );
}

const light = declarations(
  css.slice(css.indexOf(":root {"), css.indexOf("@media (prefers-color-scheme: dark)"))
);
const dark = {
  ...light,
  ...declarations(css.slice(css.indexOf("@media (prefers-color-scheme: dark)"), css.indexOf("* {")))
};

function luminance(hex: string): number {
  const channel = (offset: number) => {
    const value = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

export function contrast(a: string, b: string): number {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high! + 0.05) / (low! + 0.05);
}

const surfaces = ["--surface-canvas", "--surface-raised", "--surface-soft"];
const text = [
  "--text-primary",
  "--text-secondary",
  "--text-tertiary",
  "--accent",
  "--accent-hover"
];
const states = ["--state-info", "--state-success", "--state-warning", "--state-danger"];

/** Every foreground/background pair the popup draws, and the ratio it must reach. */
const pairs: Array<{ foreground: string; background: string; min: number; use: string }> = [
  ...surfaces.flatMap((background) =>
    [...text, ...states].map((foreground) => ({ foreground, background, min: 4.5, use: "text" }))
  ),
  { foreground: "--text-on-solid", background: "--accent", min: 4.5, use: "primary button" },
  {
    foreground: "--text-on-solid",
    background: "--accent-hover",
    min: 4.5,
    use: "primary button hover"
  },
  { foreground: "--text-primary", background: "--state-info-soft", min: 4.5, use: "notice" },
  { foreground: "--state-danger", background: "--state-danger-soft", min: 4.5, use: "error glyph" },
  { foreground: "--text-primary", background: "--state-danger-soft", min: 4.5, use: "error box" },
  {
    foreground: "--text-primary",
    background: "--state-success-soft",
    min: 4.5,
    use: "success box"
  },
  {
    foreground: "--state-success",
    background: "--state-success-soft",
    min: 3,
    use: "success glyph"
  },
  { foreground: "--state-info", background: "--state-info-soft", min: 3, use: "info glyph" },
  { foreground: "--text-secondary", background: "--surface-canvas", min: 4.5, use: "note" },
  { foreground: "--text-tertiary", background: "--surface-soft", min: 4.5, use: "disabled button" },
  {
    foreground: "--border-strong",
    background: "--surface-raised",
    min: 3,
    use: "input and button border"
  },
  { foreground: "--border-strong", background: "--surface-canvas", min: 3, use: "button border" },
  ...surfaces.map((background) => ({
    foreground: "--accent",
    background,
    min: 3,
    use: "focus ring"
  }))
];

describe("the popup's colours", () => {
  it.each([
    ["light", light],
    ["dark", dark]
  ] as const)("meet WCAG AA on every pair in the %s theme", (_name, theme) => {
    for (const { foreground, background, min, use } of pairs) {
      const ratio = contrast(theme[foreground]!, theme[background]!);
      expect(ratio, `${use}: ${foreground} on ${background}`).toBeGreaterThanOrEqual(min);
    }
  });

  it("copies its token values from the desktop's tokens.css, light and dark", () => {
    const desktopLight = declarations(
      desktopTokens.slice(desktopTokens.indexOf(":root {"), desktopTokens.indexOf(":root.light"))
    );
    const desktopDark = declarations(
      desktopTokens.slice(
        desktopTokens.indexOf(".dark {"),
        desktopTokens.indexOf("@media (prefers-color-scheme: dark)")
      )
    );
    for (const [name, value] of Object.entries(declarations(css.slice(0, css.indexOf("@media"))))) {
      expect(desktopLight[name], `light ${name}`).toBe(value);
    }
    for (const [name, value] of Object.entries(
      declarations(css.slice(css.indexOf("@media"), css.indexOf("* {")))
    ))
      expect(desktopDark[name], `dark ${name}`).toBe(value);
  });

  it("follows the system's dark mode with one accent and no violet", () => {
    expect(css).toMatch(/@media \(prefers-color-scheme: dark\)/);
    expect(css).toMatch(/color-scheme: light dark/);
    expect(css).not.toMatch(/#7c3aed|violet|purple/i);
    expect(css).not.toMatch(/opacity|rgba\(/);
  });
});

describe("the popup's focus and motion", () => {
  it("gives every control a real focus ring and never removes one", () => {
    expect(css).toMatch(/:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--accent\)/);
    expect(css).not.toMatch(/outline:\s*(none|0)/);
    expect(css).not.toMatch(/outline-none/);
  });

  it("never wraps the title and draws one box for every message, with a 3 px rule", () => {
    expect(css).toMatch(/h1\s*\{[^}]*white-space:\s*nowrap/);
    expect(css).toMatch(/\.box\s*\{[^}]*border-left:\s*3px solid var\(--rule\)/);
    for (const variant of ["success", "error"])
      expect(css).toContain(`.box[data-variant="${variant}"]`);
  });

  it("draws the disconnect question with a default-looking Cancelar and a danger outline, and notices as a list", () => {
    expect(css).toMatch(/button\.danger\s*\{[^}]*border-color:\s*var\(--state-danger\)/);
    expect(css).toMatch(/\.confirm\s*\{[^}]*padding-top:\s*var\(--space-3\)/);
    expect(css).toMatch(/\.box-body ul\s*\{[^}]*list-style:\s*disc/);
    const html = readFileSync(new URL("../popup.html", import.meta.url), "utf8");
    expect(html).toMatch(/id="cancelDisconnect"[^>]*class="primary"/);
    expect(html).toMatch(/id="confirmDisconnect"[^>]*class="danger"/);
  });

  it("stops the spinner for people who asked for reduced motion", () => {
    expect(css).toMatch(/prefers-reduced-motion: reduce[\s\S]*\.spinner\s*\{\s*animation:\s*none/);
  });

  it("drops its transitions for people who asked for reduced motion", () => {
    expect(css).toMatch(/prefers-reduced-motion: reduce[\s\S]*transition: none/);
  });
});
