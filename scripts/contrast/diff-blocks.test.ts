import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { contrastRatio, parseHexColour, parseTokenSets, type Rgb } from "./contrast.ts";

/**
 * The structure change's alluvial (F6 T215, design §5.5) on its card (`--surface-raised`): the moved
 * ribbons in `--viz-seq-3`, the stay ribbons in `--viz-flow-stay`, the topic rails in the strong
 * border, a new topic's rail outlined in the accent on the selected tint, a leaving one hatched in the
 * tertiary text colour with a dashed strong border, the Δ bars in `--viz-seq-5` (gain) and
 * `--viz-loss-1` (loss), apart in lightness and neither the ribbon's step (round 2), the staying
 * ribbons' hairline curves in the leader's ink (the quietest line), the lit ribbon's edge in the
 * primary text colour, the selection's tint with the accent's bar, and the names, counts and
 * provenance in the text colours. These are the exact pairs it draws, checked in both themes: text
 * 4.5:1, marks 3:1 (WCAG 1.4.11), the hairline 2.5:1 (below). The screens harness
 * judges the same marks in place (`--contrast`); this keeps the token pairs from drifting.
 */
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const tokensCss = readFileSync(resolve(root, "apps/desktop/src/renderer/tokens.css"), "utf8");
const sets = parseTokenSets(tokensCss);
const alluvialDir = resolve(root, "apps/desktop/src/renderer/components/viz/alluvial");
const drawingFiles = ["AlluvialChart.tsx", "alluvial-layout.ts", "alluvial-parts.tsx"];

const theme = (name: "light" | "dark"): ((token: string) => Rgb) => {
  const values = new Map([...sets.light, ...(name === "dark" ? sets.dark : [])]);
  // An alias (`--viz-flow-stay: var(--thread)`) is followed to its colour.
  const read = (token: string, depth = 0): Rgb => {
    const value = (values.get(token) ?? "").trim();
    const alias = /^var\((--[a-z0-9-]+)\)$/u.exec(value);
    if (alias && depth < 4) return read(alias[1]!, depth + 1);
    const rgb = parseHexColour(value);
    if (!rgb) throw new Error(`${token} is not an opaque colour in the ${name} theme`);
    return rgb;
  };
  return (token) => read(token);
};

interface Pair {
  what: string;
  ink: string;
  ground: string;
  minimum: number;
}

const card = "--surface-raised";
const pairs: readonly Pair[] = [
  // Text: the names, the counts and tags, the provenance, the heads, the Δ numbers.
  ...["--text-primary", "--text-secondary", "--text-tertiary"].flatMap((ink) => [
    { what: "text on the card", ink, ground: card, minimum: 4.5 },
    { what: "text on the selection's tint", ink, ground: "--surface-selected", minimum: 4.5 }
  ]),
  // Marks on the card.
  { what: "moved ribbon", ink: "--viz-seq-3", ground: card, minimum: 3 },
  { what: "path ribbon's dashed edge", ink: "--viz-seq-3", ground: card, minimum: 3 },
  { what: "topic rail", ink: "--border-strong", ground: card, minimum: 3 },
  { what: "leaving rail's dashed outline", ink: "--border-strong", ground: card, minimum: 3 },
  { what: "leaving rail's hatch", ink: "--text-tertiary", ground: card, minimum: 3 },
  { what: "new rail's outline", ink: "--accent", ground: card, minimum: 3 },
  {
    what: "new rail's outline on its fill",
    ink: "--accent",
    ground: "--surface-selected",
    minimum: 3
  },
  { what: "Δ bar, gain", ink: "--viz-seq-5", ground: card, minimum: 3 },
  { what: "Δ bar, loss", ink: "--viz-loss-1", ground: card, minimum: 3 },
  // Gain and loss apart in lightness, so greyscale and every vision tell them apart (round 2, B6).
  { what: "Δ gain against Δ loss", ink: "--viz-seq-5", ground: "--viz-loss-1", minimum: 1.5 },
  // The stay fill alone is a ground (about 1.4:1 on the card): its hairline curves make it a mark,
  // the chart's quietest line (round 3). 2.62:1 light, 2.79:1 dark; 2.5 is enough for a line that
  // carries no meaning alone: "stays" is also told by the rails it joins (same topic, same row), by
  // the key and by the table, as D21 allows the leader the same ink at 2:1.
  { what: "stay ribbon's hairline", ink: "--viz-leader", ground: card, minimum: 2.5 },
  { what: "selection's bar", ink: "--accent", ground: "--surface-selected", minimum: 3 },
  // The lit ribbon's edge on the ribbons it outlines.
  { what: "lit edge on a moved ribbon", ink: "--text-primary", ground: "--viz-seq-3", minimum: 3 },
  {
    what: "lit edge on a stay ribbon",
    ink: "--text-primary",
    ground: "--viz-flow-stay",
    minimum: 3
  }
];

describe("the alluvial's contrast", () => {
  it("draws only with the tokens these pairs check", () => {
    const checked = new Set([
      ...pairs.flatMap((pair) => [pair.ink, pair.ground]),
      // Grounds and fills the eye reads through their outlines, never alone.
      "--surface-selected",
      "--viz-flow-stay"
    ]);
    const used = new Set(
      drawingFiles.flatMap((file) =>
        // A token named as a string ("--x") or read through var() (the key's swatches).
        [
          ...readFileSync(resolve(alluvialDir, file), "utf8").matchAll(
            /"(--[a-z0-9-]+)"|var\((--[a-z0-9-]+)\)/gu
          )
        ].map((match) => (match[1] ?? match[2])!)
      )
    );
    expect([...used].filter((token) => !checked.has(token))).toEqual([]);
  });

  for (const name of ["light", "dark"] as const)
    it(`keeps the staying ribbons' hairline the quietest line in the ${name} theme`, () => {
      const get = theme(name);
      const on = (token: string) => contrastRatio(get(token), get(card));
      // Under the moved ribbons and every other line the chart draws (rails, outlines, edges).
      for (const louder of ["--viz-seq-3", "--border-strong", "--accent", "--text-tertiary"])
        expect(on("--viz-leader"), louder).toBeLessThan(on(louder));
    });

  for (const name of ["light", "dark"] as const) {
    it(`keeps every drawn pair readable in the ${name} theme`, () => {
      const get = theme(name);
      const failures = pairs.flatMap((pair) => {
        const ratio = contrastRatio(get(pair.ink), get(pair.ground));
        return ratio < pair.minimum
          ? [`${pair.what}: ${pair.ink} on ${pair.ground} ${ratio.toFixed(2)} < ${pair.minimum}`]
          : [];
      });
      expect(failures).toEqual([]);
    });
  }
});
