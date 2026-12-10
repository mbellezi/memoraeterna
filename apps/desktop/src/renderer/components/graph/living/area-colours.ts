import type { GraphPalette } from "../graph-tokens";
import { livingSceneConfig as config } from "./scene-config";
import type { LivingArea } from "./types";

/**
 * One colour per area (ramo) of the living graph. The library gives each first-level topic one of
 * six hues (`--graph-topic-1..6-ink`, the colour the rest of the app draws that topic in), so with
 * more than six areas some share a hue. Here the first area of a hue (in the order of `areas`) keeps
 * the token's ink and every later one takes a variant of the same family, derived in OKLCH from the
 * token: its lightness and chroma moved and its hue turned by at most `hueTurn` degrees, chosen as
 * the candidate farthest (CIEDE2000) from every colour already given, both as the token value and
 * as the scene draws it, while it keeps 3:1 against the canvas. Pure and deterministic: the scene
 * and the lens's key call it with the same palette and get the same colours.
 */

type Rgb = [number, number, number];
type Lab = [number, number, number];

const hexToRgb = (hex: string): Rgb => {
  const value = Number.parseInt(hex.slice(1), 16);
  return [((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255];
};

const channelHex = (value: number) =>
  Math.round(Math.min(1, Math.max(0, value)) * 255)
    .toString(16)
    .padStart(2, "0");

const rgbToHex = ([r, g, b]: Rgb) => `#${channelHex(r)}${channelHex(g)}${channelHex(b)}`;

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toGamma = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

/** WCAG relative luminance of an sRGB colour. */
export function relativeLuminance([r, g, b]: Rgb): number {
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

/** The WCAG contrast ratio of two `#rrggbb` colours. */
export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(hexToRgb(a));
  const lb = relativeLuminance(hexToRgb(b));
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function rgbToOklch([r, g, b]: Rgb): Lab {
  const lr = toLinear(r);
  const lg = toLinear(g);
  const lb = toLinear(b);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [L, Math.hypot(A, B), Math.atan2(B, A)];
}

/** OKLCH (hue in radians) to sRGB, or null when it lies outside the sRGB gamut. */
function oklchToRgb([L, C, h]: Lab): Rgb | null {
  const A = C * Math.cos(h);
  const B = C * Math.sin(h);
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  const linear = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s
  ];
  if (linear.some((c) => c < -1e-4 || c > 1 + 1e-4)) return null;
  return linear.map((c) => toGamma(Math.min(1, Math.max(0, c)))) as Rgb;
}

function rgbToLab(rgb: Rgb): Lab {
  const [r, g, b] = rgb.map(toLinear) as Rgb;
  const x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047;
  const y = 0.2126729 * r + 0.7151522 * g + 0.072175 * b;
  const z = (0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883;
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t) / 116 + 16 / 116);
  const fx = f(x);
  const fy = f(y);
  const fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

/** CIEDE2000 colour difference of two CIELAB colours (Sharma, Wu and Dalal's formulation). */
export function deltaE2000([L1, a1, b1]: Lab, [L2, a2, b2]: Lab): number {
  const rad = Math.PI / 180;
  const C1 = Math.hypot(a1, b1);
  const C2 = Math.hypot(a2, b2);
  const Cm = (C1 + C2) / 2;
  const G = 0.5 * (1 - Math.sqrt(Cm ** 7 / (Cm ** 7 + 25 ** 7)));
  const a1p = (1 + G) * a1;
  const a2p = (1 + G) * a2;
  const C1p = Math.hypot(a1p, b1);
  const C2p = Math.hypot(a2p, b2);
  const hue = (b: number, a: number) => {
    if (a === 0 && b === 0) return 0;
    const h = Math.atan2(b, a) / rad;
    return h < 0 ? h + 360 : h;
  };
  const h1p = hue(b1, a1p);
  const h2p = hue(b2, a2p);
  const dLp = L2 - L1;
  const dCp = C2p - C1p;
  let dhp = 0;
  if (C1p * C2p !== 0) {
    dhp = h2p - h1p;
    if (dhp > 180) dhp -= 360;
    else if (dhp < -180) dhp += 360;
  }
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin((dhp * rad) / 2);
  const Lpm = (L1 + L2) / 2;
  const Cpm = (C1p + C2p) / 2;
  let hpm = h1p + h2p;
  if (C1p * C2p !== 0) {
    if (Math.abs(h1p - h2p) > 180) hpm = h1p + h2p < 360 ? hpm + 360 : hpm - 360;
    hpm /= 2;
  }
  const T =
    1 -
    0.17 * Math.cos((hpm - 30) * rad) +
    0.24 * Math.cos(2 * hpm * rad) +
    0.32 * Math.cos((3 * hpm + 6) * rad) -
    0.2 * Math.cos((4 * hpm - 63) * rad);
  const dTheta = 30 * Math.exp(-(((hpm - 275) / 25) ** 2));
  const RC = 2 * Math.sqrt(Cpm ** 7 / (Cpm ** 7 + 25 ** 7));
  const SL = 1 + (0.015 * (Lpm - 50) ** 2) / Math.sqrt(20 + (Lpm - 50) ** 2);
  const SC = 1 + 0.045 * Cpm;
  const SH = 1 + 0.015 * Cpm * T;
  const RT = -Math.sin(2 * dTheta * rad) * RC;
  return Math.sqrt(
    (dLp / SL) ** 2 + (dCp / SC) ** 2 + (dHp / SH) ** 2 + RT * (dCp / SC) * (dHp / SH)
  );
}

/** CIEDE2000 between two `#rrggbb` colours. */
export function colourDifference(a: string, b: string): number {
  return deltaE2000(rgbToLab(hexToRgb(a)), rgbToLab(hexToRgb(b)));
}

/** A theme is dark when its canvas is (the scene's own test, `gpu.ts`). */
export function paletteIsDark(palette: GraphPalette): boolean {
  return relativeLuminance(hexToRgb(palette.canvas)) < 0.2;
}

/** OKLCH chroma of a `#rrggbb` colour. */
export function oklchChroma(colour: string): number {
  return rgbToOklch(hexToRgb(colour))[1];
}

/** OKLCH lightness (0..1) of a `#rrggbb` colour. */
export function oklchLightness(colour: string): number {
  return rgbToOklch(hexToRgb(colour))[0];
}

/**
 * A note's ink as the scene draws its disc (`shaders.ts` noteFragment, without the core's light):
 * in the dark theme lifted toward its own saturated hue (full chroma: a small light); in the light
 * one exactly the area's colour (`livingAreaColours` already gives the ink on paper).
 */
export function drawnInk(colour: string, palette: GraphPalette, dark: boolean): string {
  void palette;
  if (!dark) return colour;
  const ink = hexToRgb(colour);
  const peak = Math.max(ink[0], ink[1], ink[2], 1e-3);
  const lift = config.notes.darkLift;
  return rgbToHex(ink.map((c) => c + (c / peak - c) * lift) as Rgb);
}

/** The variants tried for a later area of a hue in the dark theme: lightness, chroma and hue moves. */
const variantGrid = (() => {
  const { lightnessSteps, chromaSteps, hueTurn, hueSteps } = config.areaColours;
  const moves: Lab[] = [];
  for (const dl of lightnessSteps)
    for (const chroma of chromaSteps)
      for (let k = 0; k < hueSteps; k += 1) {
        const turn = hueSteps < 2 ? 0 : -hueTurn + (2 * hueTurn * k) / (hueSteps - 1);
        moves.push([dl, chroma, (turn * Math.PI) / 180]);
      }
  return moves;
})();

/** The light theme's candidates: OKLCH lightness, chroma, and the hue's turn (radians) from its token. */
const lightGrid = (() => {
  const { lightBand, lightChroma, lightSteps, lightHueTurn, lightHueSteps } = config.areaColours;
  const moves: Lab[] = [];
  for (let a = 0; a < lightSteps; a += 1)
    for (let b = 0; b < lightSteps; b += 1)
      for (let k = 0; k < lightHueSteps; k += 1) {
        const L = lightBand[0] + ((lightBand[1] - lightBand[0]) * a) / (lightSteps - 1);
        const C = lightChroma[0] + ((lightChroma[1] - lightChroma[0]) * b) / (lightSteps - 1);
        const turn = -lightHueTurn + (2 * lightHueTurn * k) / (lightHueSteps - 1);
        moves.push([L, C, (turn * Math.PI) / 180]);
      }
  return moves;
})();

/**
 * Each area's colour (`#rrggbb`, by index in `areas`), the very colour its notes are drawn in on
 * paper and (lifted by `drawnInk`) on the dark canvas. The neutral group takes `--graph-note-dot`.
 *
 * Dark: the first area of a hue takes the token ink (`--graph-topic-<hue + 1>-ink`), each later area
 * of the same hue a variant of it: lightness, chroma and hue moved within `areaColours`' grid, the
 * candidate farthest (CIEDE2000, as the token and as drawn) from every colour already given, the
 * family's later variants alternating lighter and darker.
 *
 * Light: every area's ink lies in one band of OKLCH lightness (`lightBand`, ≈ 0.45-0.55) with a
 * chroma of at least `lightChroma[0]`, so on paper each ramo reads as its hue, never as near-black:
 * the first of a hue as near its token's hue as keeps it apart from the others, each later one
 * turned further (`lightHueTurn`), always the candidate farthest from every colour given.
 *
 * Every colour keeps 3:1 on the canvas. Pure and deterministic: the scene and the lens's key call it
 * with the same palette and get the same colours.
 */
export function livingAreaColours(
  palette: GraphPalette,
  areas: readonly Pick<LivingArea, "hue">[],
  theme: "dark" | "light" = paletteIsDark(palette) ? "dark" : "light"
): string[] {
  return theme === "dark" ? darkColours(palette, areas) : lightColours(palette, areas);
}

const tokenOf = (palette: GraphPalette, hue: number) =>
  hue < 0 ? palette.noteDot : (palette.topicInk[hue % 6] ?? palette.noteDot);
const familyOf = (hue: number) => (hue < 0 ? -1 : hue % 6);

/** The areas in the order their colours are chosen: the first of each family, then the rest. */
function choiceOrder(
  areas: readonly Pick<LivingArea, "hue">[]
): { index: number; first: boolean }[] {
  const seen = new Set<number>();
  const firsts: { index: number; first: boolean }[] = [];
  const rest: { index: number; first: boolean }[] = [];
  areas.forEach((area, index) => {
    const family = familyOf(area.hue);
    if (seen.has(family)) rest.push({ index, first: false });
    else {
      seen.add(family);
      firsts.push({ index, first: true });
    }
  });
  return [...firsts, ...rest];
}

function darkColours(palette: GraphPalette, areas: readonly Pick<LivingArea, "hue">[]): string[] {
  const { minContrast, enough } = config.areaColours;
  const result: string[] = new Array<string>(areas.length);
  // Every colour already given, as the token value and as drawn: a variant keeps away from both.
  const given: { base: Lab; drawn: Lab }[] = [];
  const give = (colour: string) =>
    given.push({
      base: rgbToLab(hexToRgb(colour)),
      drawn: rgbToLab(hexToRgb(drawnInk(colour, palette, true)))
    });
  /** Per family: how many variants it has had (the next one leans lighter, then darker, …). */
  const variants = new Map<number, number>();
  for (const { index, first } of choiceOrder(areas)) {
    const hue = areas[index]!.hue;
    const token = tokenOf(palette, hue);
    if (first) {
      result[index] = token;
      give(token);
      continue;
    }
    const family = familyOf(hue);
    const k = variants.get(family) ?? 0;
    variants.set(family, k + 1);
    const lean = k % 2 === 0 ? 1 : -1;
    const tokenLab = rgbToLab(hexToRgb(token));
    const [L, C, h] = rgbToOklch(hexToRgb(token));
    let best = token;
    let bestScore = -Infinity;
    for (const [dl, chroma, turn] of variantGrid) {
      const rgb = oklchToRgb([L + dl, C * chroma, h + turn]);
      if (!rgb) continue;
      const colour = rgbToHex(rgb);
      if (contrastRatio(colour, palette.canvas) < minContrast) continue;
      const base = rgbToLab(hexToRgb(colour));
      const drawn = rgbToLab(hexToRgb(drawnInk(colour, palette, true)));
      let nearest = Infinity;
      for (const other of given)
        nearest = Math.min(nearest, deltaE2000(base, other.base), deltaE2000(drawn, other.drawn));
      // Far enough from every other colour first; then on its lean's side of the token's
      // lightness; then as close to its family's token as that allows.
      const side = dl * lean >= 0 ? 0 : 4;
      const score = Math.min(nearest, enough) * 1000 - side - deltaE2000(base, tokenLab);
      if (score > bestScore) [best, bestScore] = [colour, score];
    }
    result[index] = best;
    give(best);
  }
  return result;
}

function lightColours(palette: GraphPalette, areas: readonly Pick<LivingArea, "hue">[]): string[] {
  const { minContrast, enoughLight, firstTurn, lightChromaFloor } = config.areaColours;
  const result: string[] = new Array<string>(areas.length);
  const given: Lab[] = [];
  for (const { index, first } of choiceOrder(areas)) {
    const hue = areas[index]!.hue;
    const token = tokenOf(palette, hue);
    if (hue < 0) {
      // The neutral group: its token, a grey on paper (no hue to keep).
      result[index] = token;
      given.push(rgbToLab(hexToRgb(token)));
      continue;
    }
    const [tokenL, , h] = rgbToOklch(hexToRgb(token));
    let best = token;
    let bestScore = -Infinity;
    const reach = (first ? firstTurn : config.areaColours.lightHueTurn) * (Math.PI / 180);
    for (const [L, C, turn] of lightGrid) {
      if (Math.abs(turn) > reach + 1e-9) continue;
      // A hue whose gamut is narrow at this lightness (teal, cyan) keeps the most chroma sRGB allows.
      let rgb = oklchToRgb([L, C, h + turn]);
      for (let c = C; !rgb && c > lightChromaFloor; c -= 0.005) rgb = oklchToRgb([L, c, h + turn]);
      if (!rgb) continue;
      const colour = rgbToHex(rgb);
      if (contrastRatio(colour, palette.canvas) < minContrast) continue;
      const lab = rgbToLab(hexToRgb(colour));
      let nearest = Infinity;
      for (const other of given) nearest = Math.min(nearest, deltaE2000(lab, other));
      // Far enough from every other colour first; then near its token's hue and lightness, at a
      // chroma that reads.
      const near = Math.abs(turn) * 20 + Math.abs(L - tokenL) * 10 - C * 10;
      const score = Math.min(nearest, enoughLight) * 1000 - near;
      if (score > bestScore) [best, bestScore] = [colour, score];
    }
    result[index] = best;
    given.push(rgbToLab(hexToRgb(best)));
  }
  return result;
}
