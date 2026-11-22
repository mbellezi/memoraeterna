// What the two contrast scans leave out is opt-in and counted (J-idle's X12 failure on the Map's Árvore and
// its review): the journeys' scan (no options) and the screens' layered scan (`--contrast`) read the same
// page and exempt the same svgs. A key swatch is exempt only through `data-contrast-key` and only with a label
// of its own beside it; a chart's root only through `data-contrast-drawing`, and the journeys' scan then judges
// its `data-contrast-mark` elements. Any other svg is a glyph, whatever its size or shapes.
import { beforeAll, describe, expect, it } from "vitest";

import { call, electronBinary, runInPage } from "./contrast-page.js";
import { collectInPage, evaluateSamples, type ContrastSample } from "./contrast.js";
import { judgeSurface } from "./contrast-surface.js";

// The Árvore's three cell steps in dark (tokens.css) on the card's ground (--surface-raised): 1.10, 1.23, 1.96.
const fixture = `<!doctype html><html><head><meta charset="utf-8"><style>
  * { box-sizing: border-box; }
  body { margin: 0; background: #171e28; color: #e4eaf2; font: 14px sans-serif; }
  section { margin: 6px 12px; padding: 6px; background: #171e28; }
  .key { display: inline-flex; align-items: center; gap: 6px; }
</style></head><body>
<section id="key">
  <span class="key"><span aria-hidden="true" class="key"><span>7 dias:</span><svg data-contrast-key="" width="14" height="10"><rect x="0.5" y="0.5" width="13" height="9" rx="2" fill="#1d2632" stroke="#34425a"/></svg></span><span>nenhuma</span></span>
  <span class="key"><span aria-hidden="true" class="key"><svg data-contrast-key="" width="14" height="10"><rect width="14" height="10" fill="#193233"/></svg></span><span aria-hidden="true">·</span><span>menos de 15 %</span></span>
  <span class="key"><span aria-hidden="true" class="key"><svg data-contrast-key="" width="14" height="10"><rect width="14" height="10" fill="#01555d"/></svg></span><span>15 % ou mais</span></span>
</section>
<section id="table">
  <table><tbody><tr><th scope="row"><span class="key"><svg data-contrast-key="" aria-hidden="true" width="14" height="10"><rect width="14" height="10" fill="#01555d"/></svg><span>Ciência</span></span></th><td>+4</td></tr></tbody></table>
</section>
<section id="figure">
  <figure><div><svg role="img" aria-label="Árvore" data-contrast-drawing="" width="240" height="80">
    <rect width="120" height="80" fill="#01555d"/>
    <rect data-contrast-mark="weak-rail" x="120" width="10" height="80" fill="#22303f"/>
    <rect data-contrast-mark="strong-rail" x="140" width="10" height="80" fill="#8996a8"/>
  </svg></div></figure>
</section>
<section id="untagged">
  <svg aria-label="Large icon" width="40" height="40"><rect width="40" height="40" fill="#1b2a3a"/></svg>
  <span class="key"><svg aria-hidden="true" width="14" height="10"><rect width="14" height="10" fill="#1c2b3c"/></svg><span>Untagged swatch with words</span></span>
</section>
<section id="nolabel">
  <div><span><svg data-contrast-key="" aria-hidden="true" width="14" height="10"><rect width="14" height="10" fill="#1d2c3d"/></svg></span></div>
</section>
<section id="heading">
  <div><h3>A heading is not a label</h3><svg data-contrast-key="" aria-hidden="true" width="14" height="10"><rect width="14" height="10" fill="#1e2d3e"/></svg></div>
</section>
<section id="shared">
  <span class="key"><svg data-contrast-key="" aria-hidden="true" width="14" height="10"><rect width="14" height="10" fill="#1f2e3f"/></svg><svg data-contrast-key="" aria-hidden="true" width="14" height="10"><rect width="14" height="10" fill="#202f40"/></svg><span>Words two swatches share</span></span>
</section>
<section id="next">
  <span class="key"><span aria-hidden="true" class="key"><svg data-contrast-key="" width="14" height="10"><rect width="14" height="10" fill="#213041"/></svg></span><span class="key"><svg data-contrast-key="" width="14" height="10"><rect width="14" height="10" fill="#223142"/></svg><span>The next item's words</span></span></span>
</section>
<section id="ongrounds">
  <svg role="img" aria-label="On a cell" data-contrast-drawing="" width="100" height="40">
    <rect width="100" height="40" fill="#5b6b80"/>
    <rect data-contrast-mark="on-cell" x="10" y="10" width="20" height="20" fill="#8a97a9"/>
  </svg>
</section>
<section id="dot">
  <svg width="16" height="16" aria-label="Icon with one tagged dot"><path d="M2 2h12v12H2z" fill="#1b2b3b"/><circle data-contrast-mark="dot" cx="8" cy="8" r="2" fill="#7fcbdb"/></svg>
</section>
<section id="lead">
  <span aria-hidden="true"><span>7 dias:</span><svg data-contrast-key="" width="14" height="10"><rect width="14" height="10" fill="#243344"/></svg></span>
</section>
<section id="icon">
  <svg aria-label="Plain icon" viewBox="0 0 16 16" width="16" height="16"><path d="M3 3h10v10H3z" fill="#2a3544"/></svg>
</section>
</body></html>`;

const electronAvailable = electronBinary() !== null;

const cells = ["rgb(29, 38, 50)", "rgb(25, 50, 51)", "rgb(1, 85, 93)"];
const glyphOnly = {
  largeIcon: "rgb(27, 42, 58)",
  untaggedSwatch: "rgb(28, 43, 60)",
  noLabel: "rgb(29, 44, 61)",
  underHeading: "rgb(30, 45, 62)",
  sharedFirst: "rgb(31, 46, 63)",
  sharedSecond: "rgb(32, 47, 64)",
  nextItemsWords: "rgb(33, 48, 65)",
  plainIcon: "rgb(42, 53, 68)",
  // An icon with one tagged dot is judged as a glyph, whatever its dot says.
  iconWithTaggedDot: "rgb(27, 43, 59)",
  // A lead caption inside the swatch's own aria-hidden wrapper is no label.
  leadCaptionOnly: "rgb(36, 51, 68)"
};
const onCellMark = "rgb(138, 151, 169)";
const weakMark = "rgb(34, 48, 63)";
const strongMark = "rgb(137, 150, 168)";

describe.skipIf(!electronAvailable)(
  "what both contrast scans leave out is tagged and counted",
  () => {
    let live: ContrastSample[];
    let layered: ContrastSample[];

    beforeAll(async () => {
      const [journeys, screens] = await runInPage(fixture, [
        call(collectInPage, 4000),
        call(collectInPage, 6000, { layers: true, controls: true, focus: true })
      ]);
      live = journeys as ContrastSample[];
      layered = screens as ContrastSample[];
    }, 90_000);

    const glyphFills = (samples: readonly ContrastSample[]) =>
      samples
        .filter((sample) => sample.kind === "glyph")
        .flatMap((sample) => (sample.shapes ?? []).map((shape) => shape.fill));
    const counted = (samples: readonly ContrastSample[], reason: string) =>
      samples.find((sample) => sample.kind === "skipped" && sample.reason === reason);

    it("leaves out the tagged key swatches and the chart's root in both scans, and counts them", () => {
      for (const samples of [live, layered]) {
        for (const fill of cells) expect(glyphFills(samples)).not.toContain(fill);
        // Three key chips, the table's row swatch and the one swatch of the next item that has its own label; the figure's root.
        expect(counted(samples, "swatch")?.count).toBe(5);
        expect(counted(samples, "drawing")?.count).toBe(2);
        expect(counted(samples, "swatch")?.text).toContain("menos de 15 %");
        expect(counted(samples, "swatch")?.text).toContain("Ciência");
        expect(counted(samples, "drawing")?.text).toContain("Árvore");
      }
      // The journeys' scan carries the counts and the examples into its result.
      const result = evaluateSamples(live);
      expect(result.skipped.swatch.count).toBe(5);
      expect(result.skipped.drawing.count).toBe(2);
      expect(result.skipped.drawing.examples[0]).toContain("Árvore");
      expect(result.failures.map((failure) => failure.foreground)).not.toEqual(
        expect.arrayContaining(cells)
      );
    });

    it("judges what the design did not tag as a glyph, whatever its size or shapes, in both scans", () => {
      for (const samples of [live, layered]) {
        for (const fill of Object.values(glyphOnly)) expect(glyphFills(samples)).toContain(fill);
      }
      const liveFails = evaluateSamples(live).failures.map((failure) => failure.foreground);
      const layeredFails = judgeSurface(layered).failures.map((failure) => failure.foreground);
      for (const fails of [liveFails, layeredFails])
        for (const fill of Object.values(glyphOnly)) expect(fails).toContain(fill);
    });

    it("refuses a tagged swatch whose label is not its own: none, a heading beside it, one label for two swatches, the next item's words", () => {
      for (const fill of [
        glyphOnly.noLabel,
        glyphOnly.underHeading,
        glyphOnly.sharedFirst,
        glyphOnly.sharedSecond,
        glyphOnly.nextItemsWords
      ]) {
        expect(glyphFills(live)).toContain(fill);
        expect(glyphFills(layered)).toContain(fill);
      }
      // The swatch that has its own words is the only one of its group, and is left out.
      expect(glyphFills(live)).not.toContain("rgb(34, 49, 66)");
    });

    it("reads a tagged mark inside a drawing against what it is painted on: the screens' scan judges it, the journeys' scan counts it as left out", () => {
      // The screens' scan: the three marks of the drawings and the dot of the icon (which stays a glyph
      // too), each against the layers and shapes under its own points.
      expect(layered.filter((sample) => sample.kind === "mark")).toHaveLength(4);
      const verdict = judgeSurface(layered);
      const failing = verdict.failures.map((failure) => failure.foreground);
      expect(failing).toContain(weakMark);
      expect(failing).not.toContain(strongMark);
      // The rail painted ON the cell is judged against the cell, not the page: 1.8:1, not 5.6:1.
      expect(failing).toContain(onCellMark);
      // The journeys' scan reads colours through the CSS chain, which never reaches the cell a shape is
      // painted on, so it does not judge the marks: it counts them, by kind, in its result.
      expect(
        live.filter((sample) => sample.kind === "glyph" && sample.text.endsWith("rail"))
      ).toEqual([]);
      const result = evaluateSamples(live);
      expect(result.skipped.mark.count).toBe(3);
      expect(result.skipped.mark.examples.join(" ")).toContain("on-cell");
      const fails = result.failures.map((failure) => failure.foreground);
      expect(fails).not.toContain(onCellMark);
      expect(fails).not.toContain(weakMark);
      // The drawing itself is not judged by its largest shape either.
      expect(fails).not.toContain("rgb(1, 85, 93)");
    });

    it("lets a mark tag take a whole svg out of the glyph pass in neither scan", () => {
      for (const samples of [live, layered])
        expect(glyphFills(samples)).toContain(glyphOnly.iconWithTaggedDot);
      const liveFails = evaluateSamples(live).failures.map((failure) => failure.foreground);
      const layeredFails = judgeSurface(layered).failures.map((failure) => failure.foreground);
      expect(liveFails).toContain(glyphOnly.iconWithTaggedDot);
      expect(layeredFails).toContain(glyphOnly.iconWithTaggedDot);
    });

    it("takes a caption inside the swatch's own aria-hidden wrapper for no label", () => {
      for (const samples of [live, layered])
        expect(glyphFills(samples)).toContain(glyphOnly.leadCaptionOnly);
    });
  }
);
