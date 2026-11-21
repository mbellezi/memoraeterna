/**
 * The vision filters the screens tool writes as extra PNGs (F6 T201, A3): greyscale, deuteranopia
 * and protanopia. The two colour-vision matrices are Machado, Oliveira and Fernandes (2009) at
 * severity 1, applied to linear RGB (the same values as the design record's `gen-lib.mjs`, whose
 * CIEDE2000 figures the design cites); greyscale is relative luminance (Rec. 709 primaries) on
 * every channel. `pixels.cjs` applies them to a captured bitmap; the matrices are plain numbers
 * here so the capture process receives them in its plan and the tests check them against
 * published values.
 */
export const visionFilters = ["greyscale", "deutan", "protan"] as const;
export type VisionFilter = (typeof visionFilters)[number];

/** Row-major 3x3 on linear RGB. */
export type ColourMatrix = readonly [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number
];

export const filterMatrices: Readonly<Record<VisionFilter, ColourMatrix>> = {
  greyscale: [0.2126, 0.7152, 0.0722, 0.2126, 0.7152, 0.0722, 0.2126, 0.7152, 0.0722],
  deutan: [
    0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.01182, 0.04294, 0.968881
  ],
  protan: [
    0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882, -0.048116, 1.051998
  ]
};

export function isVisionFilter(value: string): value is VisionFilter {
  return (visionFilters as readonly string[]).includes(value);
}

/** `all` is every filter; names are comma-separated or repeated; an unknown name is refused. */
export function parseVisionFilters(requested: readonly string[]): VisionFilter[] {
  const out: VisionFilter[] = [];
  for (const name of requested.flatMap((value) => value.split(",")).filter(Boolean)) {
    if (name === "all") out.push(...visionFilters);
    else if (isVisionFilter(name)) out.push(name);
    else throw new Error(`Unknown vision filter ${name}; one of ${visionFilters.join(", ")}, all`);
  }
  return [...new Set(out)];
}

const linear = (value: number): number => {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const srgb = (value: number): number => {
  const c = Math.min(1, Math.max(0, value));
  return Math.round((c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055) * 255);
};

/** One colour through a filter, as `pixels.cjs` does it to a bitmap (for the tests and for callers that sample a token). */
export function filterRgb(
  rgb: readonly [number, number, number],
  filter: VisionFilter
): [number, number, number] {
  const m = filterMatrices[filter];
  const [r, g, b] = rgb.map(linear) as [number, number, number];
  return [
    srgb(m[0] * r + m[1] * g + m[2] * b),
    srgb(m[3] * r + m[4] * g + m[5] * b),
    srgb(m[6] * r + m[7] * g + m[8] * b)
  ];
}
