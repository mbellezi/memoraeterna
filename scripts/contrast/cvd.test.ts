import { describe, expect, it } from "vitest";

import { deltaE2000, parseHexColour } from "./contrast.ts";
import { simulateVision, visions, type Vision } from "./cvd.ts";

const colour = (hex: string) => parseHexColour(hex)!;

/** The smallest CIEDE2000 distance between any two colours of `set` as `vision` sees them. */
function closestPair(set: Record<string, string>, vision: Vision) {
  const names = Object.keys(set);
  let best = { distance: Number.POSITIVE_INFINITY, pair: "" };
  for (let first = 0; first < names.length; first += 1)
    for (let second = first + 1; second < names.length; second += 1) {
      const a = names[first]!;
      const b = names[second]!;
      const distance = deltaE2000(
        simulateVision(colour(set[a]!), vision),
        simulateVision(colour(set[b]!), vision)
      );
      if (distance < best.distance) best = { distance, pair: `${a}/${b}` };
    }
  return best;
}

/**
 * Design record F6 3.2's CVD table ("CIEDE2000 minimum pair; Machado 2009, severity 1, linear
 * RGB"), on the table's own hex values: each row's distance and, where the table names it, the pair.
 */
const kindsDark = {
  sup: "#4fd0a0",
  con: "#ff8c72",
  ext: "#6aa3f5",
  dep: "#ebcd68",
  exa: "#f4b9ee",
  rel: "#9daabd"
};
const kindsLight = {
  sup: "#117950",
  con: "#9a1f29",
  ext: "#2b5ac3",
  dep: "#945e02",
  exa: "#6a3378",
  rel: "#5a6577"
};
const objectsDark = {
  source: "#8bb4f2",
  note: "#a5c862",
  topic: "#e2b25e",
  question: "#b9a3f0",
  entity: "#ee93bd"
};
const objectsLight = {
  source: "#2f5fb3",
  note: "#527017",
  topic: "#7a6200",
  question: "#7048b8",
  entity: "#b03a79"
};
const table: readonly {
  set: string;
  colours: Record<string, string>;
  rows: Record<Vision, [number, string | null]>;
}[] = [
  {
    set: "kinds, dark",
    colours: kindsDark,
    rows: {
      normal: [13.6, "ext/rel"],
      deutan: [9.2, "con/dep"],
      protan: [10.1, "exa/rel"],
      tritan: [8.5, "dep/exa"]
    }
  },
  {
    set: "kinds, light",
    colours: kindsLight,
    rows: {
      normal: [14.0, "ext/rel"],
      deutan: [10.8, "con/dep"],
      protan: [12.2, "sup/dep"],
      tritan: [11.3, "ext/rel"]
    }
  },
  {
    set: "kinds + accent, dark",
    colours: { ...kindsDark, accent: "#65d6e8" },
    rows: {
      normal: [13.6, null],
      deutan: [4.6, "exa/accent"],
      protan: [5.0, "exa/accent"],
      tritan: [4.8, "sup/accent"]
    }
  },
  {
    set: "kinds + accent, light",
    colours: { ...kindsLight, accent: "#07707f" },
    rows: {
      normal: [14.0, null],
      deutan: [3.8, "rel/accent"],
      protan: [2.4, "rel/accent"],
      tritan: [3.9, "sup/accent"]
    }
  },
  {
    set: "object kinds, dark",
    colours: objectsDark,
    rows: {
      normal: [15.2, null],
      deutan: [0.9, "source/question"],
      protan: [2.8, null],
      tritan: [8.1, null]
    }
  },
  {
    set: "object kinds, light",
    colours: objectsLight,
    rows: {
      normal: [15.7, null],
      deutan: [0.9, "source/question"],
      protan: [2.6, "note/topic"],
      tritan: [15.0, null]
    }
  }
];

describe("simulateVision (Machado 2009, severity 1, linear sRGB)", () => {
  it("leaves normal vision unchanged and keeps greys grey", () => {
    expect(simulateVision(colour("#4fd0a0"), "normal")).toEqual(colour("#4fd0a0"));
    for (const vision of visions) {
      expect(simulateVision(colour("#000000"), vision)).toEqual({ r: 0, g: 0, b: 0 });
      expect(simulateVision(colour("#ffffff"), vision)).toEqual({ r: 255, g: 255, b: 255 });
    }
  });

  it("returns 8-bit channels a screen can show, clipped to the gamut", () => {
    for (const vision of visions) {
      const simulated = simulateVision(colour("#ff0000"), vision);
      for (const channel of [simulated.r, simulated.g, simulated.b]) {
        expect(Number.isInteger(channel)).toBe(true);
        expect(channel).toBeGreaterThanOrEqual(0);
        expect(channel).toBeLessThanOrEqual(255);
      }
    }
    // Red and green collapse for a deutan viewer; blue and yellow stay apart.
    expect(
      deltaE2000(
        simulateVision(colour("#d33f3f"), "deutan"),
        simulateVision(colour("#7d8c2c"), "deutan")
      )
    ).toBeLessThan(deltaE2000(colour("#d33f3f"), colour("#7d8c2c")) / 2);
  });

  for (const { set, colours, rows } of table)
    it(`reproduces design record F6 3.2's row "${set}" within 0.1`, () => {
      for (const vision of visions) {
        const [distance, pair] = rows[vision];
        const closest = closestPair(colours, vision);
        expect(Math.abs(closest.distance - distance), `${set} ${vision}`).toBeLessThanOrEqual(0.1);
        if (pair) expect(closest.pair, `${set} ${vision}`).toBe(pair);
      }
    });

  it("reproduces the Árvore cell steps of design record F6 3.3 within 0.1", () => {
    const steps: readonly [string, string, readonly number[]][] = [
      ["#1d2632", "#193233", [11.5, 5.4, 6.6, 6.5]],
      ["#193233", "#01555d", [12.7, 11.2, 12.1, 12.2]],
      ["#eef2f6", "#bfe6ef", [12.0, 7.5, 5.1, 14.6]],
      ["#bfe6ef", "#7fcbdb", [10.0, 9.3, 7.7, 10.9]]
    ];
    for (const [from, to, distances] of steps)
      visions.forEach((vision, index) => {
        const distance = deltaE2000(
          simulateVision(colour(from), vision),
          simulateVision(colour(to), vision)
        );
        expect(
          Math.abs(distance - distances[index]!),
          `${from}→${to} ${vision}`
        ).toBeLessThanOrEqual(0.1);
      });
  });
});
