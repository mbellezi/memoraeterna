/**
 * Colour vision deficiency simulation for the token check (F6 D21, spec 3.5).
 *
 * Machado, Oliveira and Fernandes (2009), "A physiologically-based model for simulation of color
 * vision deficiency", at severity 1 (dichromacy): the published 3x3 matrix is applied to linear
 * sRGB, the result is clipped to [0, 1], encoded back to sRGB and rounded to 8 bits, so the
 * simulated colour is one a screen can show. Distances are then CIEDE2000 in CIE Lab (D65), as
 * `deltaE2000` in `contrast.ts` computes them. This reproduces design record F6 3.2's table (the
 * design's generator `gen-lib.mjs` uses the same steps; `cvd.test.ts` holds its numbers).
 */

export interface Rgb {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

export const visions = ["normal", "deutan", "protan", "tritan"] as const;
export type Vision = (typeof visions)[number];

type Matrix = readonly [
  readonly [number, number, number],
  readonly [number, number, number],
  readonly [number, number, number]
];

/** Machado 2009, severity 1.0 (the published table's last row for each deficiency). */
export const machadoSeverity1: Readonly<Record<Exclude<Vision, "normal">, Matrix>> = {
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

const toLinear = (channel: number): number => {
  const scaled = channel / 255;
  return scaled <= 0.04045 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;
};

const toEncoded = (linear: number): number =>
  linear <= 0.0031308 ? 12.92 * linear : 1.055 * linear ** (1 / 2.4) - 0.055;

/** The colour as a person with `vision` sees it (normal vision returns it unchanged). */
export function simulateVision(colour: Rgb, vision: Vision): Rgb {
  if (vision === "normal") return colour;
  const matrix = machadoSeverity1[vision];
  const linear = [toLinear(colour.r), toLinear(colour.g), toLinear(colour.b)] as const;
  const [r, g, b] = matrix.map((row) => {
    const value = row[0] * linear[0] + row[1] * linear[1] + row[2] * linear[2];
    return Math.round(toEncoded(Math.min(1, Math.max(0, value))) * 255);
  }) as [number, number, number];
  return { r, g, b };
}
