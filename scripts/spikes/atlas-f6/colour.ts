// Colour maths for the land assignment (ported from docs/design/f6-mockups/gen-lib.mjs: CIEDE2000 and
// Machado 2009 vision simulation) and the theme tokens read from the renderer's tokens.css.
import { readFileSync } from "node:fs";

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number];
}
const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const delin = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

const machado: Record<"protan" | "deutan" | "tritan", number[][]> = {
  protan: [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998]
  ],
  deutan: [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881]
  ],
  tritan: [
    [1.255528, -0.076749, -0.178779],
    [-0.078411, 0.930809, 0.147602],
    [0.004733, 0.691367, 0.3039]
  ]
};

export type Vision = "normal" | "protan" | "deutan" | "tritan";
export const visions: readonly Vision[] = ["normal", "deutan", "protan", "tritan"];

export function simulate(hex: string, kind: Vision): string {
  if (kind === "normal") return hex;
  const c = hexToRgb(hex).map(lin);
  const out = machado[kind].map((row) =>
    Math.min(1, Math.max(0, row[0]! * c[0]! + row[1]! * c[1]! + row[2]! * c[2]!))
  );
  return `#${out
    .map((v) =>
      Math.round(delin(v) * 255)
        .toString(16)
        .padStart(2, "0")
    )
    .join("")}`;
}

function lab(hex: string): [number, number, number] {
  const [r, g, b] = hexToRgb(hex).map(lin) as [number, number, number];
  const X = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047;
  const Y = 0.2126729 * r + 0.7151522 * g + 0.072175 * b;
  const Z = (0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883;
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116);
  const fx = f(X);
  const fy = f(Y);
  const fz = f(Z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

export function de2000(h1: string, h2: string): number {
  const [L1, a1, b1] = lab(h1);
  const [L2, a2, b2] = lab(h2);
  const C1 = Math.hypot(a1, b1);
  const C2 = Math.hypot(a2, b2);
  const Cb = (C1 + C2) / 2;
  const G = 0.5 * (1 - Math.sqrt(Cb ** 7 / (Cb ** 7 + 25 ** 7)));
  const a1p = (1 + G) * a1;
  const a2p = (1 + G) * a2;
  const C1p = Math.hypot(a1p, b1);
  const C2p = Math.hypot(a2p, b2);
  const hue = (a: number, b: number) => {
    if (a === 0 && b === 0) return 0;
    const v = (Math.atan2(b, a) * 180) / Math.PI;
    return v < 0 ? v + 360 : v;
  };
  const h1p = hue(a1p, b1);
  const h2p = hue(a2p, b2);
  const dL = L2 - L1;
  const dC = C2p - C1p;
  let dh = 0;
  if (C1p * C2p !== 0) {
    dh = h2p - h1p;
    if (dh > 180) dh -= 360;
    else if (dh < -180) dh += 360;
  }
  const dH = 2 * Math.sqrt(C1p * C2p) * Math.sin((dh * Math.PI) / 360);
  const Lb = (L1 + L2) / 2;
  const Cbp = (C1p + C2p) / 2;
  let hb = h1p + h2p;
  if (C1p * C2p !== 0) {
    if (Math.abs(h1p - h2p) > 180) hb += h1p + h2p < 360 ? 360 : -360;
    hb /= 2;
  }
  const T =
    1 -
    0.17 * Math.cos(((hb - 30) * Math.PI) / 180) +
    0.24 * Math.cos((2 * hb * Math.PI) / 180) +
    0.32 * Math.cos(((3 * hb + 6) * Math.PI) / 180) -
    0.2 * Math.cos(((4 * hb - 63) * Math.PI) / 180);
  const dTh = 30 * Math.exp(-(((hb - 275) / 25) ** 2));
  const RC = 2 * Math.sqrt(Cbp ** 7 / (Cbp ** 7 + 25 ** 7));
  const SL = 1 + (0.015 * (Lb - 50) ** 2) / Math.sqrt(20 + (Lb - 50) ** 2);
  const SC = 1 + 0.045 * Cbp;
  const SH = 1 + 0.015 * Cbp * T;
  const RT = -Math.sin((2 * dTh * Math.PI) / 180) * RC;
  return Math.sqrt((dL / SL) ** 2 + (dC / SC) ** 2 + (dH / SH) ** 2 + RT * (dC / SC) * (dH / SH));
}

export type Theme = "dark" | "light";

/** The Atlas land tints of design §3.4 (round 3), land-1..6: three prominent, three quiet. */
export const lands: Readonly<Record<Theme, readonly string[]>> = {
  dark: ["#6a4335", "#265451", "#51476c", "#463a1c", "#13414b", "#373d37"],
  light: ["#e9baa9", "#9ecdc9", "#c7bfea", "#f0debb", "#bae8f3", "#dae2db"]
};

function block(css: string, selector: string): string {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`tokens.css: no ${selector} block`);
  const end = css.indexOf("\n}", start);
  return css.slice(start, end);
}

function declarations(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const match of text.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/gu))
    out.set(match[1]!, match[2]!.trim());
  return out;
}

/** Every custom property of a theme, var() references resolved (light: `:root`, dark: `.dark`). */
export function themeTokens(tokensCss: string, theme: Theme): Map<string, string> {
  const light = declarations(block(tokensCss, ":root"));
  const merged = new Map(light);
  if (theme === "dark")
    for (const [k, v] of declarations(block(tokensCss, ".dark"))) merged.set(k, v);
  const resolve = (value: string, depth = 0): string =>
    depth > 10
      ? value
      : value.replace(/var\((--[\w-]+)\)/gu, (_, name: string) =>
          resolve(merged.get(name) ?? "", depth + 1)
        );
  const out = new Map<string, string>();
  for (const [k, v] of merged) out.set(k, resolve(v));
  return out;
}

export function readThemeTokens(path: string): Record<Theme, Map<string, string>> {
  const css = readFileSync(path, "utf8");
  return { dark: themeTokens(css, "dark"), light: themeTokens(css, "light") };
}
