import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { contrastRatio, parseHexColour, parseTokenSets, type Rgb } from "./contrast.ts";

/**
 * The parts of Map › Árvore (F6 D9, design §5.2) are filled with `--viz-cell-0/1/2`, the step of each
 * part's own share of notes new in 7 days, and draw on them: names and counts (`--text-primary`, and
 * `--text-secondary` on the two quieter steps), the direct notes' dashed outline (`--text-secondary`,
 * 3:1 against every step), the ⚠ (`--state-warning`), the selection and the path (`--accent`), 3:1.
 * `npm run contrast` checks token pairs on the surfaces; these are the pairs a part adds, both themes.
 */
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const tokensCss = readFileSync(resolve(root, "apps/desktop/src/renderer/tokens.css"), "utf8");
const sets = parseTokenSets(tokensCss);

const theme = (name: "light" | "dark"): ((token: string) => Rgb) => {
  const values = new Map([...sets.light, ...(name === "dark" ? sets.dark : [])]);
  const get = (token: string, seen: readonly string[] = []): Rgb => {
    const value = (values.get(token) ?? "").trim();
    const alias = /^var\((--[\w-]+)\)$/u.exec(value);
    if (alias && !seen.includes(alias[1]!)) return get(alias[1]!, [...seen, token]);
    const rgb = parseHexColour(value);
    if (!rgb) throw new Error(`${token} is not an opaque colour in the ${name} theme`);
    return rgb;
  };
  return (token) => get(token);
};

const cells = ["--viz-cell-0", "--viz-cell-1", "--viz-cell-2"] as const;

describe("Map › Árvore part contrast", () => {
  for (const name of ["light", "dark"] as const) {
    it(`keeps names, counts, outlines and marks readable on every cell step in the ${name} theme`, () => {
      const get = theme(name);
      const failures: string[] = [];
      for (const [step, fill] of cells.entries()) {
        const background = get(fill);
        const texts = step === 2 ? ["--text-primary"] : ["--text-primary", "--text-secondary"];
        for (const text of texts) {
          const ratio = contrastRatio(get(text), background);
          if (ratio < 4.5) failures.push(`${text} on ${fill}: ${ratio.toFixed(2)} < 4.5`);
        }
        for (const mark of ["--text-secondary", "--state-warning", "--accent"]) {
          const ratio = contrastRatio(get(mark), background);
          if (ratio < 3) failures.push(`${mark} on ${fill}: ${ratio.toFixed(2)} < 3`);
        }
      }
      // The "aqui" pill: its word on the accent.
      const pill = contrastRatio(get("--text-on-solid"), get("--accent"));
      if (pill < 4.5) failures.push(`--text-on-solid on --accent: ${pill.toFixed(2)} < 4.5`);
      expect(failures).toEqual([]);
    });
  }
});
