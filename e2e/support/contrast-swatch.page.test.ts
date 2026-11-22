// One rule for a key swatch and a chart drawing (J-idle's X12 failure on the Map's Árvore, 2026-11-22):
// the journeys' scan (no options) and the screens' layered scan (`--contrast`) read the same page and must
// classify the same svgs the same way. A hidden swatch of plain shapes beside its words is a key whose value is
// written in text, and an svg larger than an icon is a drawing; neither is a glyph unless the design tags it
// (`data-contrast-mark`). A swatch with no words beside it, and an icon, are still judged by both.
import { beforeAll, describe, expect, it } from "vitest";

import { call, electronBinary, runInPage } from "./contrast-page.js";
import { collectInPage, evaluateSamples, type ContrastSample } from "./contrast.js";
import { contrastCollect } from "../../scripts/screens/contrast-check.js";

// The Árvore's three cell steps in dark (tokens.css) on the card's ground (--surface-raised): 1.10, 1.23, 1.96.
const fixture = `<!doctype html><html><head><meta charset="utf-8"><style>
  * { box-sizing: border-box; }
  body { margin: 0; background: #171e28; color: #e4eaf2; font: 14px sans-serif; }
  section { margin: 6px 12px; padding: 6px; background: #171e28; }
  .key { display: inline-flex; align-items: center; gap: 6px; }
</style></head><body>
<section id="key">
  <span class="key"><span aria-hidden="true" class="key"><svg width="14" height="10"><rect x="0.5" y="0.5" width="13" height="9" rx="2" fill="#1d2632" stroke="#34425a"/></svg></span><span>nenhuma</span></span>
  <span class="key"><span aria-hidden="true" class="key"><svg width="14" height="10"><rect width="14" height="10" fill="#193233"/></svg></span><span>menos de 15 %</span></span>
  <span class="key"><span aria-hidden="true" class="key"><svg width="14" height="10"><rect width="14" height="10" fill="#01555d"/></svg></span><span>15 % ou mais</span></span>
</section>
<section id="table">
  <table><tbody><tr><th scope="row"><span class="key"><svg aria-hidden="true" width="14" height="10"><rect width="14" height="10" fill="#01555d"/></svg><span>Ciência</span></span></th><td>+4</td></tr></tbody></table>
</section>
<section id="figure">
  <figure><div><svg role="img" aria-label="Árvore" width="240" height="80"><rect width="120" height="80" fill="#01555d"/><rect x="120" width="120" height="80" fill="#193233"/></svg></div></figure>
</section>
<section id="alone">
  <div><span><svg aria-hidden="true" width="14" height="10"><rect width="14" height="10" fill="#1b2a3a"/></svg></span></div>
</section>
<section id="tagged">
  <span class="key"><svg aria-hidden="true" data-contrast-mark="topic-swatch" width="14" height="10"><rect width="14" height="10" fill="#22303f"/></svg><span>Marked weak</span></span>
  <span class="key"><svg aria-hidden="true" data-contrast-mark="topic-swatch" width="14" height="10"><rect width="14" height="10" fill="#8996a8"/></svg><span>Marked strong</span></span>
</section>
<section id="icon">
  <svg aria-label="Plain icon" viewBox="0 0 16 16" width="16" height="16"><path d="M3 3h10v10H3z" fill="#2a3544"/></svg>
</section>
</body></html>`;

const electronAvailable = electronBinary() !== null;

const cells = ["rgb(29, 38, 50)", "rgb(25, 50, 51)", "rgb(1, 85, 93)"];
const alone = "rgb(27, 42, 58)";
const weakTagged = "rgb(34, 48, 63)";

describe.skipIf(!electronAvailable)(
  "a key swatch and a drawing are read alike by both scans",
  () => {
    let live: ContrastSample[];
    let layered: ContrastSample[];

    beforeAll(async () => {
      const [journeys, screens] = await runInPage(fixture, [
        call(collectInPage, 4000),
        call(collectInPage, contrastCollect.limit, contrastCollect.options)
      ]);
      live = journeys as ContrastSample[];
      layered = screens as ContrastSample[];
    }, 90_000);

    const glyphFills = (samples: readonly ContrastSample[]) =>
      samples
        .filter((sample) => sample.kind === "glyph")
        .flatMap((sample) => (sample.shapes ?? []).map((shape) => shape.fill));
    const drawings = (samples: readonly ContrastSample[]) =>
      samples.find((sample) => sample.kind === "skipped" && sample.reason === "drawing");

    it("takes the cell-step swatches of the key, the table and the figure as drawings in both scans", () => {
      for (const samples of [live, layered])
        for (const fill of cells) expect(glyphFills(samples)).not.toContain(fill);
      // The screens' scan lists them (three key chips, the table's row swatch and the figure's own
      // drawing); the journeys' scan adds no record of its own, it just does not judge them.
      expect(drawings(layered)?.count).toBe(5);
      expect(drawings(layered)?.text).toContain("a legend swatch");
      expect(drawings(layered)?.text).toContain("Árvore");
      expect(drawings(live)).toBeUndefined();
      const failing = evaluateSamples(live).failures.map((failure) => failure.foreground);
      for (const fill of cells) expect(failing).not.toContain(fill);
    });

    it("still fails a swatch with no words beside it, in both scans", () => {
      for (const samples of [live, layered]) expect(glyphFills(samples)).toContain(alone);
      const failures = evaluateSamples(live).failures.filter(
        (failure) => failure.foreground === "rgb(27, 42, 58)"
      );
      expect(failures).toHaveLength(1);
      expect(failures[0]).toMatchObject({ kind: "glyph", required: 3 });
    });

    it("judges a tagged swatch as a mark in the screens' scan and as a glyph in the journeys' scan", () => {
      expect(glyphFills(layered)).not.toContain(weakTagged);
      expect(layered.filter((sample) => sample.kind === "mark")).toHaveLength(2);
      expect(glyphFills(live)).toContain(weakTagged);
      expect(glyphFills(live)).toContain("rgb(137, 150, 168)");
      const failing = evaluateSamples(live).failures.map((failure) => failure.foreground);
      expect(failing).toContain(weakTagged);
      expect(failing).not.toContain("rgb(137, 150, 168)");
    });

    it("keeps judging a plain icon in both scans", () => {
      for (const samples of [live, layered])
        expect(glyphFills(samples)).toContain("rgb(42, 53, 68)");
      expect(evaluateSamples(live).failures.map((failure) => failure.foreground)).toContain(
        "rgb(42, 53, 68)"
      );
    });
  }
);
