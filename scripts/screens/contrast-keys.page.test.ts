// What the two contrast scans leave out, and nothing else (J-idle's X12 failure on the Map's Árvore, and
// its review): the journeys' scan (no options) and the screens' layered one (`--contrast`) read the same
// page and must exempt the same svgs, and only the ones the design tags. A key swatch is exempt through
// `data-contrast-key` and only with a label of its own; a chart's root through `data-contrast-drawing`. An
// svg of plain shapes that carries meaning (the risk meter, a stance glyph, the pause icon) is a glyph in both.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import { call, electronBinary, runInPage } from "../../e2e/support/contrast-page";
import { collectInPage, evaluateSamples, type ContrastSample } from "../../e2e/support/contrast";
import { judgeSurface } from "../../e2e/support/contrast-surface";
import { StanceGlyph } from "../../apps/desktop/src/renderer/components/ui/glyphs";
import { RiskMark } from "../../apps/desktop/src/renderer/components/inbox/inbox-marks";
import { SourceStrip } from "../../apps/desktop/src/renderer/workspace/panels/source/SourceStrip";
import type { StripModel } from "../../apps/desktop/src/renderer/workspace/panels/source/source-strip-model";

const tokensCss = readFileSync(
  new URL("../../apps/desktop/src/renderer/tokens.css", import.meta.url),
  "utf8"
);

/** One theme's token block of `tokens.css` (the light `:root`, or the `.dark` class). */
function block(theme: "light" | "dark"): string {
  const start = tokensCss.indexOf(theme === "dark" ? "\n.dark {" : "\n:root {");
  return tokensCss.slice(start, tokensCss.indexOf("\n}", start));
}
function token(theme: "light" | "dark", name: string): string {
  const found = new RegExp(`${name}:\\s*([^;]+);`, "u").exec(block(theme))?.[1]?.trim() ?? "";
  const alias = /^var\((--[\w-]+)\)$/u.exec(found)?.[1];
  return alias ? token(theme, alias) : found;
}

const t = createTranslator("pt-BR");
const pauseModel = { kind: "paused" } as unknown as StripModel;

/** The three real components that are plain shapes and carry meaning, each in its own colour. */
function glyphs(colours: readonly [string, string, string, string]) {
  const [risk, depends, example, pause] = colours;
  const strip = renderToStaticMarkup(
    createElement(SourceStrip, {
      t,
      model: pauseModel,
      cost: { status: "idle" },
      action: { status: "idle" },
      actions: {} as never
    })
  );
  return `
    <div style="color:${risk}">${renderToStaticMarkup(createElement(RiskMark, { t, risk: "high" }))}</div>
    <div style="color:${depends}"><span style="display:inline-flex;gap:4px">${renderToStaticMarkup(createElement(StanceGlyph, { stance: "depends_on" }))}<span>depende de</span></span></div>
    <div style="color:${example}"><span style="display:inline-flex;gap:4px">${renderToStaticMarkup(createElement(StanceGlyph, { stance: "example_of" }))}<span>exemplo de</span></span></div>
    <div class="pause" style="color:${pause}">${strip}</div>`;
}

const page = (
  theme: "light" | "dark",
  body: string
) => `<!doctype html><html><head><meta charset="utf-8"><style>
  * { box-sizing: border-box; }
  body { margin: 0; background: ${token(theme, "--surface-raised")}; color: ${token(theme, "--text-primary")}; font: 14px sans-serif; }
  .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  svg { width: 14px; height: 14px; }
  .pause .grid { display: grid; } .pause .size-4 { width: 16px; height: 16px; } .pause svg { width: 16px; height: 16px; }
  .pause .place-items-center { place-items: center; }
  section { padding: 6px 12px; }
</style></head><body>${body}</body></html>`;

const electronAvailable = electronBinary() !== null;

type Reads = { live: ContrastSample[]; layered: ContrastSample[] };
const layeredOptions = { layers: true, controls: true, focus: true };

async function read(html: string): Promise<Reads> {
  const [live, layered] = await runInPage(html, [
    call(collectInPage, 4000),
    call(collectInPage, 6000, layeredOptions)
  ]);
  return { live: live as ContrastSample[], layered: layered as ContrastSample[] };
}
/** The foregrounds of what each scan fails. */
function failing(reads: Reads, theme: "light" | "dark") {
  return {
    live: evaluateSamples(reads.live).failures.map((failure) => failure.foreground),
    layered: judgeSurface(reads.layered, { theme }).failures.map((failure) => failure.foreground)
  };
}
const rgb = (hex: string) => {
  const value = Number.parseInt(hex.replace("#", ""), 16);
  return `rgb(${(value >> 16) & 255}, ${(value >> 8) & 255}, ${value & 255})`;
};

describe.skipIf(!electronAvailable)(
  "the real marks that are plain shapes are glyphs in both scans",
  () => {
    for (const theme of ["dark", "light"] as const) {
      const ground = token(theme, "--surface-raised");
      // A tint a hair off the ground: every one of the four must fail, each by its own colour.
      const faint = (shift: number) => {
        const value = Number.parseInt(ground.replace("#", ""), 16);
        const channel = (offset: number) =>
          Math.min(
            255,
            Math.max(0, ((value >> offset) & 255) + (theme === "dark" ? shift : -shift))
          );
        return `#${[16, 8, 0].map((offset) => channel(offset).toString(16).padStart(2, "0")).join("")}`;
      };
      describe(theme, () => {
        let weak: Reads;
        let real: Reads;
        const weakColours = [faint(8), faint(10), faint(12), faint(14)] as const;
        beforeAll(async () => {
          weak = await read(page(theme, glyphs(weakColours)));
          real = await read(
            page(
              theme,
              glyphs([
                token(theme, "--state-danger"),
                token(theme, "--stance-depends-on"),
                token(theme, "--stance-example-of"),
                token(theme, "--text-secondary")
              ])
            )
          );
        }, 120_000);

        it("fail at a faint tint, each in both scans", () => {
          const fails = failing(weak, theme);
          for (const scan of [fails.live, fails.layered])
            // The risk meter, the two stance glyphs and the pause icon.
            for (const colour of weakColours) expect(scan).toContain(rgb(colour));
        });

        it("pass at their real tokens, in both scans", () => {
          // All four are read (a pass of nothing is no pass), then none fails.
          for (const samples of [real.live, real.layered])
            expect(samples.filter((sample) => sample.kind === "glyph")).toHaveLength(4);
          const fails = failing(real, theme);
          expect(fails.live).toEqual([]);
          expect(fails.layered).toEqual([]);
        });
      });
    }
  }
);
