import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

/**
 * Who may carry the two tags that exempt an svg from the glyph bar in both contrast scans (`rules/frontend.md`,
 * `e2e/support/contrast.ts`). An svg is a glyph unless a tag says otherwise, so every place that says so is
 * listed here, with the count of tags in it, and adding one anywhere else fails until this list is edited in
 * the same commit, by someone who has read the rule that allows it:
 *   - `data-contrast-drawing`: only the root svg of a chart (a figure drawn from data, whose marks are judged
 *     where they carry `data-contrast-mark`); a Ramo's overlay svgs count as parts of the Ramo. The dial's
 *     neighbour marks, their knocked-out glyphs, its selection ring and 13-40 leaders, and the Ramo's phrase
 *     leader are such marks (XFIX).
 *   - `data-contrast-key`: only a key swatch of plain shapes (rect, circle, ellipse) that has a label of its
 *     own beside it, in a "Como ler" key or a readout table (design 3.1: the value is also written in text).
 * Never an icon, a glyph that carries meaning alone (a risk meter, a stance glyph, a pause icon) or a mark.
 * The counts of what the tags leave out are bounded as well: `e2e/j-idle.ceilings.ts` and
 * `scripts/screens/contrast-ceilings.json`.
 */
const drawingRoots: Record<string, number> = {
  "components/viz/alluvial/AlluvialChart.tsx": 1,
  "components/viz/backdrop.tsx": 1,
  "components/viz/how-to-read.tsx": 1,
  "components/viz/dial/Dial.tsx": 1,
  "components/viz/dial/SmallDial.tsx": 1,
  "components/viz/readout.tsx": 1,
  "components/viz/sparkline.tsx": 1,
  "components/viz/viz-primitives-sheet.tsx": 2,
  "workspace/destinations/map/branch/RamoChart.tsx": 4,
  "workspace/destinations/map/shape/MapChart.tsx": 1
};
/**
 * `data-contrast-mark` means something only inside a `data-contrast-drawing` root (a mark of that chart, judged
 * by the screens' scan against what it is painted on and counted by the journeys'), or on one element that is
 * itself the mark (the Grafo's topic swatch is a span; a line swatch under a registered exception). Never on
 * an icon's part: an svg that is not a tagged drawing is a glyph whatever it holds.
 */
const marks: Record<string, number> = {
  "components/viz/alluvial/AlluvialChart.tsx": 2,
  "components/viz/dial/Dial.tsx": 4,
  "components/ui/glyphs.tsx": 5,
  // Option B (trial branch): every topic swatch's ink dot, judged at 3:1 on its tint.
  "components/graph/topic-swatch.tsx": 1,
  "components/viz/dial/SmallDial.tsx": 1,
  "components/viz/how-to-read.tsx": 1,
  "components/viz/readout.tsx": 1,
  "components/viz/sparkline.tsx": 1,
  "workspace/destinations/home/HomeShape.tsx": 1,
  "workspace/destinations/map/branch/RamoChart.tsx": 2,
  "workspace/destinations/map/shape/MapChart.tsx": 3
};
/**
 * `data-contrast-exception` names a rule of `scripts/contrast` that registers a bar below 3:1 for one mark (D21's
 * leaders, 2:1 on the bands): only on a `data-contrast-mark`. The dial's own 13-40 leaders and the key swatch that
 * shows them carry it, nothing else (the Ramo's phrase leader is a plain 3:1 mark); the scan lists each as a
 * registered exception, holds it to the rule's own colour and grounds, and fails a claim that is not true.
 */
const exceptions: Record<string, number> = {
  "components/viz/dial/Dial.tsx": 1,
  "components/viz/how-to-read.tsx": 1
};
/**
 * `SwatchBox` carries `data-contrast-key` into every caller, so the callers are pinned too: each is a key (or a
 * readout table's row) with a label of its own beside the swatch.
 */
/**
 * The dial writes its tags once as objects (`markTag`, `glyphTag`, `leaderTag`) and spreads them: the uses are
 * pinned by count, so a tag cannot reach another element unseen. `StanceGlyph` forwards only
 * `data-contrast-mark`, and only the dial's drawing passes it (`{...glyphTag}`, twice).
 */
const tagUses: Record<string, Record<string, number>> = {
  "{...markTag}": {
    "components/viz/dial/Dial.tsx": 5,
    "components/viz/dial/SmallDial.tsx": 2
  },
  "{...glyphTag}": { "components/viz/dial/Dial.tsx": 2 },
  "...(dense ? leaderTag : {})": { "components/viz/dial/Dial.tsx": 1 }
};
const swatchBoxCallers: Record<string, number> = {
  "components/viz/alluvial/alluvial-parts.tsx": 2,
  "components/viz/viz-primitives-sheet.tsx": 1,
  "workspace/destinations/map/shape/ShapeView.tsx": 4
};
const keySwatches: Record<string, number> = {
  // The dial key's confidence strip (`BandSteps`): three plain rects whose words are its item's
  // `markText` (T233 V2).
  "components/viz/dial/Dial.tsx": 1,
  "components/viz/how-to-read.tsx": 1,
  "workspace/destinations/map/shape/ShapeView.tsx": 3
};

const renderer = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../apps/desktop/src/renderer"
);

function* sources(directory: string): Generator<string> {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) yield* sources(path);
    else if (/\.tsx?$/u.test(entry.name) && !/\.test\.tsx?$/u.test(entry.name)) yield path;
  }
}

function carriers(tag: string): Record<string, number> {
  const found: Record<string, number> = {};
  for (const path of sources(renderer)) {
    const count = readFileSync(path, "utf8").split(tag).length - 1;
    if (count > 0) found[relative(renderer, path)] = count;
  }
  return found;
}

describe("who carries the contrast exemption tags", () => {
  it("lists every chart root that carries data-contrast-drawing, and no other file", () => {
    expect(carriers("data-contrast-drawing")).toEqual(drawingRoots);
  });

  it("lists every key swatch that carries data-contrast-key, and no other file", () => {
    expect(carriers("data-contrast-key")).toEqual(keySwatches);
  });

  it("lists every file that carries data-contrast-mark, and no other", () => {
    expect(carriers("data-contrast-mark")).toEqual(marks);
  });

  it("lists every file that carries data-contrast-exception, and no other", () => {
    expect(carriers("data-contrast-exception")).toEqual(exceptions);
  });

  it("pins every spread of the dial's tag objects, and no StanceGlyph takes a contrast tag any other way", () => {
    for (const [use, expected] of Object.entries(tagUses))
      expect(carriers(use), use).toEqual(expected);
    for (const path of sources(renderer))
      expect(readFileSync(path, "utf8"), relative(renderer, path)).not.toMatch(
        /<StanceGlyph[^>]*data-contrast/u
      );
  });

  it("lists every file that renders a SwatchBox, which carries data-contrast-key, and no other", () => {
    expect(carriers("<SwatchBox")).toEqual(swatchBoxCallers);
  });
});
