import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  riskSegments,
  riskToken
} from "../../apps/desktop/src/renderer/components/inbox/risk-meter.ts";
import { contrastRatio, parseHexColour, parseTokenSets, type Rgb } from "./contrast.ts";

/**
 * The Inbox risk meter (§5.11) is a glyph: every bar it draws, filled or not, needs 3:1 against
 * the surface under it in both themes, as the live contrast gate (X12) reads it. `npm run contrast`
 * cannot see a paint drawn at an opacity, so this test mixes each segment onto each surface.
 */
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const tokensCss = readFileSync(resolve(root, "apps/desktop/src/renderer/tokens.css"), "utf8");
const sets = parseTokenSets(tokensCss);

const theme = (name: "light" | "dark"): ((token: string) => Rgb) => {
  const values = new Map([...sets.light, ...(name === "dark" ? sets.dark : [])]);
  return (token) => {
    const rgb = parseHexColour(values.get(token) ?? "");
    if (!rgb) throw new Error(`${token} is not an opaque colour in the ${name} theme`);
    return rgb;
  };
};

const mix = (from: Rgb, share: number, onto: Rgb): Rgb => ({
  r: from.r * share + onto.r * (1 - share),
  g: from.g * share + onto.g * (1 - share),
  b: from.b * share + onto.b * (1 - share)
});

/**
 * Where the meter is drawn: Home's "Precisa de você" rows on the page (`bg-transparent` buttons on
 * `bg-background`), the Inbox list's risk group header (`bg-soft`) inside the list (`bg-surface`),
 * a hovered and a selected row, and the detail header (`bg-surface`).
 */
const surfaces = [
  "--surface-canvas",
  "--surface-raised",
  "--surface-soft",
  "--surface-hover",
  "--surface-selected"
] as const;

describe("the risk meter's contrast", () => {
  for (const name of ["light", "dark"] as const) {
    it(`draws every bar of every level at 3:1 or more on its surfaces in the ${name} theme`, () => {
      const get = theme(name);
      const failures: string[] = [];
      for (const risk of ["high", "medium", "low"] as const)
        for (const [at, segment] of riskSegments(risk).entries())
          for (const surface of surfaces) {
            const background = get(surface);
            const colour = mix(get(riskToken[risk]), segment.opacity, background);
            const ratio = contrastRatio(colour, background);
            if (ratio < 3)
              failures.push(
                `${risk} bar ${at + 1} (${segment.paint}) on ${surface}: ${ratio.toFixed(2)} < 3`
              );
          }
      expect(failures).toEqual([]);
    });
  }

  it("fills 3 / 2 / 1 bars and outlines the rest, so the level reads without its colour", () => {
    const filled = (risk: "high" | "medium" | "low") =>
      riskSegments(risk).filter((segment) => segment.paint === "fill").length;
    expect([filled("high"), filled("medium"), filled("low")]).toEqual([3, 2, 1]);
    for (const risk of ["high", "medium", "low"] as const)
      for (const segment of riskSegments(risk)) expect(segment.opacity).toBe(1);
  });
});
