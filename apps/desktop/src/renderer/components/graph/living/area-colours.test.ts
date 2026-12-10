import { describe, expect, it } from "vitest";

import { readGraphPalette, type GraphPalette } from "../graph-tokens";
import {
  colourDifference,
  contrastRatio,
  deltaE2000,
  drawnInk,
  livingAreaColours,
  oklchChroma,
  oklchLightness,
  paletteIsDark
} from "./area-colours";
import { livingSceneConfig as config } from "./scene-config";

// The palettes exactly as tokens.css declares them (light: `:root`; dark: `.dark`), read the way
// the scene reads them.
// Vitest hands CSS to a test as an empty module, so the stylesheet is read from the disk.
const { readFileSync } = (
  globalThis as unknown as {
    process: {
      getBuiltinModule(id: "node:fs"): { readFileSync(path: URL, encoding: "utf8"): string };
    };
  }
).process.getBuiltinModule("node:fs");
const css = readFileSync(new URL("../../../tokens.css", import.meta.url), "utf8");
const block = (selector: string) => {
  const start = css.indexOf(`${selector} {`);
  return css.slice(start, css.indexOf("\n}", start));
};
const paletteOf = (theme: "dark" | "light"): GraphPalette => {
  const values = new Map<string, string>();
  for (const source of theme === "dark" ? [block(":root"), block(".dark")] : [block(":root")])
    for (const [, name, value] of source.matchAll(/(--[a-z0-9-]+):\s*([^;]+);/gu))
      values.set(name!, value!.trim());
  const resolve = (value: string): string => {
    const alias = /^var\((--[a-z0-9-]+)\)$/u.exec(value);
    return alias ? resolve(values.get(alias[1]!) ?? "") : value;
  };
  return readGraphPalette({} as Element, () => ({
    getPropertyValue: (name: string) => resolve(values.get(name) ?? "")
  }));
};
const palettes = { dark: paletteOf("dark"), light: paletteOf("light") };
const areasOf = (count: number) =>
  Array.from({ length: count }, (_, index) => ({ hue: index % 6 }));
describe("the living graph's area colours (one colour per ramo)", () => {
  it("measures CIEDE2000 as Sharma, Wu and Dalal's reference pairs do", () => {
    expect(deltaE2000([50, 2.6772, -79.7751], [50, 0, -82.7485])).toBeCloseTo(2.0425, 3);
    expect(deltaE2000([50, -1.3802, -84.2814], [50, 0, -82.7485])).toBeCloseTo(1.0, 3);
    expect(deltaE2000([50, 2.5, 0], [56, -27, -3])).toBeCloseTo(31.903, 3);
    expect(deltaE2000([60.2574, -34.0099, 36.2677], [60.4626, -34.1751, 39.4387])).toBeCloseTo(
      1.2644,
      3
    );
  });

  it("reads both themes' tokens", () => {
    expect(palettes.light.topicInk).toHaveLength(6);
    expect(palettes.dark.canvas).not.toBe(palettes.light.canvas);
    expect(palettes.dark.topicInk).not.toEqual(palettes.light.topicInk);
  });

  for (const theme of ["dark", "light"] as const) {
    const palette = palettes[theme];

    it(`reads the theme from the canvas (${theme})`, () => {
      expect(paletteIsDark(palette)).toBe(theme === "dark");
    });

    it(`gives the neutral group its token (${theme})`, () => {
      expect(livingAreaColours(palette, [{ hue: -1 }], theme)).toEqual([palette.noteDot]);
    });

    for (const count of [6, 9, 12]) {
      it(`keeps ${count} areas apart (ΔE2000 ≥ 12) and at 3:1 on the canvas (${theme})`, () => {
        const colours = livingAreaColours(palette, areasOf(count), theme);
        expect(new Set(colours).size).toBe(count);
        for (const colour of colours) {
          expect(colour).toMatch(/^#[0-9a-f]{6}$/u);
          expect(contrastRatio(colour, palette.canvas)).toBeGreaterThanOrEqual(3);
        }
        for (let i = 0; i < count; i += 1)
          for (let j = i + 1; j < count; j += 1) {
            expect(colourDifference(colours[i]!, colours[j]!)).toBeGreaterThanOrEqual(12);
          }
      });
    }

    it(`is deterministic and depends only on the order of hues (${theme})`, () => {
      const areas = [{ hue: 2 }, { hue: 2 }, { hue: 0 }, { hue: 2 }, { hue: 5 }, { hue: -1 }];
      const once = livingAreaColours(palette, areas, theme);
      expect(livingAreaColours(palette, areas, theme)).toEqual(once);
      if (theme === "dark") {
        expect(once[0]).toBe(palette.topicInk[2]);
        expect(once[2]).toBe(palette.topicInk[0]);
      }
      expect(once[5]).toBe(palette.noteDot);
      // Three areas of one hue: three different colours, each still near its family.
      expect(new Set([once[0], once[1], once[3]]).size).toBe(3);
      for (const variant of [once[1]!, once[3]!])
        expect(colourDifference(variant, once[0]!)).toBeLessThan(45);
    });
  }

  it("follows the theme: the same areas take each theme's own inks", () => {
    const areas = areasOf(9);
    expect(livingAreaColours(palettes.dark, areas)).not.toEqual(
      livingAreaColours(palettes.light, areas)
    );
  });

  it("gives the first area of each hue its token ink in the dark theme", () => {
    const colours = livingAreaColours(palettes.dark, areasOf(12), "dark");
    for (let hue = 0; hue < 6; hue += 1) expect(colours[hue]).toBe(palettes.dark.topicInk[hue]);
  });

  it("keeps a same-family variant well apart from its family in the dark theme (ΔE2000 ≥ 15 up to 12 ramos)", () => {
    for (const count of [9, 12]) {
      const colours = livingAreaColours(palettes.dark, areasOf(count), "dark").map((colour) =>
        drawnInk(colour, palettes.dark, true)
      );
      for (let i = 0; i < count; i += 1)
        for (let j = i + 6; j < count; j += 6)
          expect(colourDifference(colours[i]!, colours[j]!)).toBeGreaterThanOrEqual(15);
    }
  });

  it("inks the light theme's dots at the ramo's hue, mid-light and saturated, the very colours it returns", () => {
    const { lightBand, lightChroma, lightChromaFloor } = config.areaColours;
    for (const count of [6, 9, 12]) {
      const colours = livingAreaColours(palettes.light, areasOf(count), "light");
      for (const colour of colours) {
        // The scene draws exactly this colour (the lens's swatches use it as it is).
        expect(drawnInk(colour, palettes.light, false)).toBe(colour);
        expect(oklchLightness(colour)).toBeGreaterThanOrEqual(lightBand[0] - 0.01);
        expect(oklchLightness(colour)).toBeLessThanOrEqual(lightBand[1] + 0.01);
        expect(oklchChroma(colour)).toBeGreaterThanOrEqual(lightChromaFloor - 0.005);
        expect(contrastRatio(colour, palettes.light.canvas)).toBeGreaterThanOrEqual(3);
      }
      // Most hues carry the full chroma; the narrow-gamut ones at this lightness (olive, teal, a
      // deep green) keep what sRGB allows there.
      const saturated = colours.filter((colour) => oklchChroma(colour) >= lightChroma[0] - 0.005);
      expect(saturated.length).toBeGreaterThanOrEqual(Math.ceil(count / 2));
    }
  });
});
