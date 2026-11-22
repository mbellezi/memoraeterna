// Round 2 of T221 (the adversarial review) on a real page: each item of the review, a passing and a failing case,
// in Chromium over fixtures of the dark theme's own greys. `contrast-surface.page.test.ts` holds round 1.
import { beforeAll, describe, expect, it } from "vitest";

import { call, electronBinary, runInPage } from "./contrast-page.js";
import { judgeSurface } from "./contrast-surface.js";
import { collectInPage, type ContrastSample } from "./contrast.js";

const head = `<!doctype html><html><head><meta charset="utf-8"><style>
  * { box-sizing: border-box; }
  body { margin: 0; background: #10151d; color: #e4eaf2; font: 14px sans-serif; }
  section { position: relative; margin: 4px 8px; padding: 4px; background: #171e28; }
  p { margin: 0; height: 18px; }
  input, button, textarea { font: inherit; color: #e4eaf2; }
  .quiet { background: transparent; border: 0; outline: none; margin-right: 6px; }
  .fillshade { background: #6b7a90; border: 0; outline: none; }
  .fillshade:focus-visible { background: #707f95; }
  .fillbig { background: #283548; border: 0; outline: none; }
  .fillbig:focus-visible { background: #5b8def; }
  .composer { display: block; padding: 20px; width: 320px; }
  .composer:focus-within { box-shadow: 0 0 0 2px #5b8def; }
  .composer textarea { height: 30px; width: 280px; border: 0; outline: none; background: transparent; }
  .pu { position: relative; isolation: isolate; }
  .pu::before { content: ""; position: absolute; inset: 0; background: #f4f4f4; z-index: -1; }
  .pd { position: relative; isolation: isolate; }
  .pd::before { content: ""; position: absolute; inset: 0; background: #0b0e14; z-index: -1; }
  .pc { position: relative; }
  .pc::after { content: ""; position: absolute; inset: 0; background: rgba(0, 0, 0, 0.4); }
  .pg::before { content: "x "; }
  .inset { box-shadow: inset 0 0 0 1px #7a899f; border: 0; background: transparent; }
  .restoutline { outline: 1px solid #7a899f; border: 0; background: transparent; }
  .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
</style></head><body>`;

const fixture = `${head}
<section id="pseudo">
  <p class="pu" style="color:#e4eaf2">Pseudo under light</p>
  <p class="pd" style="color:#e4eaf2">Pseudo under dark</p>
  <p class="pc" style="color:#e4eaf2">Pseudo cover</p>
  <p class="pg" style="color:#e4eaf2">Generated text</p>
</section>
<section id="paint">
  <p style="color:#e4eaf2;-webkit-text-fill-color:#3a4658">Fill colour differs</p>
  <p style="background:linear-gradient(90deg,#fff,#fff);-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent">Clipped gradient text</p>
  <div inert><p style="color:#3a4658">Inert but painted</p></div>
  <button disabled style="color:#2a3544;background:transparent;border:0">Disabled one</button>
  <div aria-disabled="true"><p style="color:#2a3544">Aria disabled text</p></div>
  <p style="color:#4a5668" data-contrast-exception="vizLeaderOnBands">Text with an exception</p>
  <div data-contrast-exception="vizLeaderOnBands"><p style="color:#4a5668">Inside an exception box</p></div>
  <div id="host"></div>
  <iframe srcdoc="<p>in a frame</p>" style="width:100px;height:20px;border:0"></iframe>
</section>
<section id="coverage">
  <div id="scroller" style="height:60px;overflow:auto">
    <p>Row 1</p><p>Row 2</p><p>Row 3</p><p>Row 4</p><p>Row 5</p><p>Row 6</p><p>Row 7</p><p>Row 8</p>
    <p>Row 9</p><p>Row 10</p><p>Row 11</p><p style="color:#3a4658">Deep failing row</p>
  </div>
  <div style="height:20px;overflow:hidden"><p style="margin-top:100px">Unreachable clipped</p></div>
</section>
<section id="shapes">
  <svg aria-label="Ringed dot" width="16" height="16"><circle cx="8" cy="8" r="6" fill="#171e28" stroke="#b6c3d3" stroke-width="2"/></svg>
  <svg aria-label="Dot with neither" width="16" height="16"><circle cx="8" cy="8" r="6" fill="#1a222d" stroke="#1e2733" stroke-width="2"/></svg>
  <span style="display:inline-flex;gap:4px"><svg aria-hidden="true" data-contrast-key="" width="12" height="12"><rect width="12" height="12" fill="#193233"/></svg><span>Swatch label</span></span>
  <span style="display:inline-flex;gap:4px"><svg width="22" height="12"><rect width="22" height="12" fill="#193233"/></svg><span>Unhidden swatch</span></span>
  <span style="display:inline-flex;gap:4px"><svg aria-hidden="true" data-contrast-mark="swatch-pass" width="12" height="12"><rect width="12" height="12" fill="#8996a8"/></svg><span>Marked strong swatch</span></span>
  <span style="display:inline-flex;gap:4px"><svg aria-hidden="true" data-contrast-mark="swatch-weak" width="12" height="12"><rect width="12" height="12" fill="#193233"/></svg><span>Marked weak swatch</span></span>
  <span style="display:inline-flex;gap:4px"><svg id="hidden-icon" aria-hidden="true" width="14" height="14" viewBox="0 0 24 24"><path d="M3 3h18v18H3z" fill="#2a3544"/></svg><span>Icon label</span></span>
  <button aria-label="Svg host" class="quiet"><svg id="child-hit" width="16" height="16"><circle cx="8" cy="8" r="6" fill="none" stroke="#9daabd" stroke-width="2"/></svg></button>
</section>
<section id="classes">
  <input aria-label="Class field" style="border:1px solid #2a3544;background:transparent">
  <div role="radio" aria-checked="false" tabindex="0" aria-label="Class radio" style="display:inline-block;width:70px;height:20px;border:1px solid #2a3544">Radio text</div>
  <button aria-label="Class unlabelled" style="width:24px;height:24px;border:1px solid #2a3544;background:transparent"></button>
  <button aria-label="Class glyph" style="border:1px solid #2a3544;background:transparent;padding:2px"><svg width="14" height="14" aria-hidden="true"><path d="M2 2h10" stroke="#e4eaf2"/></svg></button>
  <button style="border:1px solid #2a3544;background:transparent">Class labelled</button>
  <button role="tab" aria-selected="true" style="background:#1f2833;border:1px solid #1f2833">Class tab</button>
  <button role="tab" aria-selected="true" data-contrast-mark="selected-tab" style="background:#1f2833;border:1px solid #1f2833">Class tab marked</button>
  <button style="width:24px;height:24px;border:1px solid #2a3544;background:transparent"><span class="sr">Hidden label</span></button>
  <button class="inset">Inset edge</button>
  <button class="restoutline">Outline edge</button>
</section>
<section id="focus">
  <button class="fillshade">Shade fill</button>
  <button class="fillbig">Big fill</button>
  <div class="composer"><textarea aria-label="Composer"></textarea></div>
  <button id="jsring" class="quiet">JS ring</button>
  <div id="chart" tabindex="0" aria-label="Named ring chart" style="width:60px;height:30px;outline:none"><svg width="60" height="30"><rect id="chart-ring" data-contrast-focus-ring="" width="60" height="30" fill="none" stroke="none"/></svg></div>
  <div id="weak" tabindex="0" aria-label="Named ring weak" style="width:60px;height:30px;outline:none"><svg width="60" height="30"><rect id="weak-ring" data-contrast-focus-ring="" width="60" height="30" fill="none" stroke="none"/></svg></div>
</section>
<script>
  document.getElementById('host').attachShadow({ mode: 'open' }).innerHTML = '<p>inside</p>';
  const jsring = document.getElementById('jsring');
  jsring.addEventListener('focus', () => requestAnimationFrame(() => { jsring.style.boxShadow = '0 0 0 2px #5b8def'; }));
  document.getElementById('chart').addEventListener('focus', () => document.getElementById('chart-ring').setAttribute('stroke', '#5b8def'));
  document.getElementById('weak').addEventListener('focus', () => document.getElementById('weak-ring').setAttribute('stroke', '#283548'));
  jsring.addEventListener('blur', () => { jsring.style.boxShadow = ''; });
  document.getElementById('chart').addEventListener('blur', () => document.getElementById('chart-ring').setAttribute('stroke', 'none'));
  document.getElementById('weak').addEventListener('blur', () => document.getElementById('weak-ring').setAttribute('stroke', 'none'));
</script>
</body></html>`;

const capsFixture = `${head}
<section>
  <span>one </span><span>two </span><span>three </span><span>four </span><span>five </span><span>six </span><span>seven</span>
  <input aria-label="Edge one" style="border:1px solid #7a899f"><input aria-label="Edge two" style="border:1px solid #7a899f"><input aria-label="Edge three" style="border:1px solid #7a899f">
  <input aria-label="Plain one" class="quiet"><input aria-label="Plain two" class="quiet"><input aria-label="Plain three" class="quiet">
</section></body></html>`;

const throwingFixture = `${head}
<section><button id="bad" class="quiet">Bad</button><button class="quiet">Good</button></section>
<style data-keep="">/* a style of the page's own */</style></body></html>`;

const electronAvailable = electronBinary() !== null;

describe.skipIf(!electronAvailable)("the review's items on a real page", () => {
  let samples: ContrastSample[];
  let again: ContrastSample[];
  let probes: { sweeps: number; scrollTop: number; active: string | null };
  let caps: ContrastSample[];
  let empty: ContrastSample[];
  let thrown: { outcome: string; sweeps: number; active: string | null };
  let styles: number;

  beforeAll(async () => {
    const options = { layers: true, controls: true, focus: true };
    const [first, , second, sweeps, scrollTop, active] = (await runInPage(
      fixture,
      [
        call(collectInPage, 4000, options),
        { source: "document.getElementById('scroller').scrollTop" },
        call(collectInPage, 4000, options),
        { source: "document.querySelectorAll('[data-contrast-sweep]').length" },
        { source: "document.getElementById('scroller').scrollTop" },
        { source: "document.activeElement && document.activeElement.id" }
      ],
      { emulateFocus: true, height: 2000, timeoutMs: 90_000 }
    )) as [ContrastSample[], number, ContrastSample[], number, number, string | null];
    samples = first;
    again = second;
    probes = { sweeps, scrollTop, active };
    [caps] = (await runInPage(
      capsFixture,
      [
        call(collectInPage, 3, {
          ...options,
          controlLimit: 1,
          focusLimit: 2
        })
      ],
      { emulateFocus: true, height: 800 }
    )) as [ContrastSample[]];
    [empty] = (await runInPage(
      '<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>',
      [call(collectInPage, 4000, options)],
      { emulateFocus: true }
    )) as [ContrastSample[]];
    const source = `(${collectInPage.toString()})(100, ${JSON.stringify(options)}).then(() => 'ok', (error) => 'threw: ' + error.message)`;
    const [, outcome, left, kept, activeAfter] = (await runInPage(
      throwingFixture,
      [
        {
          source:
            "Object.defineProperty(document.getElementById('bad'), 'focus', { value() { throw new Error('boom'); } }); true"
        },
        { source },
        { source: "document.querySelectorAll('[data-contrast-sweep]').length" },
        { source: "document.querySelectorAll('style[data-keep]').length" },
        { source: "document.activeElement && document.activeElement.id" }
      ],
      { emulateFocus: true }
    )) as [unknown, string, number, number, string | null];
    thrown = { outcome, sweeps: left, active: activeAfter };
    styles = kept;
  }, 180_000);

  const only = (name: string, kind: ContrastSample["kind"]) => {
    const found = samples.filter(
      (sample) => sample.kind === kind && (sample.name === name || sample.text === name)
    );
    expect(found, `one ${kind} sample named ${name}`).toHaveLength(1);
    const verdict = judgeSurface(found);
    return {
      ...verdict,
      failures: verdict.failures.filter((failure) => failure.kind !== "capture")
    };
  };
  const skippedBy = (all: readonly ContrastSample[], reason: string) =>
    all.find((sample) => sample.kind === "skipped" && sample.reason === reason);

  describe("M1: an exception is read from the element itself", () => {
    it("fails text that names an exception, and does not let a box around text lend it one", () => {
      const named = only("Text with an exception", "text");
      // The text fails AA on its own, and the claim is a failure too: the exception lowered nothing.
      expect(named.failures).toHaveLength(2);
      expect(named.failures.some((failure) => failure.basis.includes("outside its rule"))).toBe(
        true
      );
      const inside = only("Inside an exception box", "text");
      expect(inside.failures).toHaveLength(1);
      expect(inside.failures[0]).toMatchObject({ kind: "text", bar: 4.5 });
      const sample = samples.find((entry) => entry.name === "Inside an exception box");
      expect(sample?.exception).toBeUndefined();
    });
  });

  describe("M2: a focus indicator that only shades a fill", () => {
    it("fails a fill that moves a shade and passes one that stands out from what it was", () => {
      expect(only("Shade fill", "focus").failures[0]).toMatchObject({ kind: "focus" });
      expect(only("Shade fill", "focus").failures[0]?.detail).toContain("against what it was");
      expect(only("Big fill", "focus").failures).toEqual([]);
    });
  });

  describe("M3: nothing is cut without a trace", () => {
    it("counts the text, the controls and the tab stops a cap left out, each with a reason", () => {
      const verdict = judgeSurface(caps);
      // Distinct elements left unread: 4 spans, the bordered fields past the control cap (2) and the plain
      // fields past the focus cap (3; the third bordered field is already among the two).
      expect(verdict.unverifiable.byReason.cap).toBe(4 + 2 + 3);
      expect(verdict.unverifiable.listed.some((entry) => entry.code === "cap")).toBe(true);
    });
  });

  describe("M4: a capture that read nothing", () => {
    it("fails an empty page", () => {
      const verdict = judgeSurface(empty);
      expect(verdict.ok).toBe(false);
      expect(verdict.failures[0]).toMatchObject({ kind: "capture" });
    });
  });

  describe("M5: the focus reader", () => {
    it("accepts a ring a focus-within box draws around a taller composer", () => {
      expect(only("Composer", "focus").failures).toEqual([]);
    });

    it("reads a ring drawn from script after the focus, once it has painted", () => {
      expect(only("JS ring", "focus").failures).toEqual([]);
    });

    it("reads the ring a component names, passing a strong one and failing a weak one", () => {
      expect(only("Named ring chart", "focus").failures).toEqual([]);
      expect(only("Named ring weak", "focus").failures[0]?.detail).toContain(
        "the ring the component draws"
      );
    });

    it("removes the sweep's styles and puts the focus back, also when a focus throws", () => {
      expect(probes.sweeps).toBe(0);
      expect(thrown.outcome).toContain("threw: boom");
      expect(thrown.sweeps).toBe(0);
      expect(styles).toBe(1);
      expect(thrown.active).toBeFalsy();
    });
  });

  describe("S1: below the fold", () => {
    it("reads a row a scroll container holds below its fold, then puts the scroll back", () => {
      expect(only("Deep failing row", "text").failures[0]).toMatchObject({ kind: "text" });
      expect(probes.scrollTop).toBe(0);
    });

    it("keeps counting what it cannot reach as clipped, and says how much was read", () => {
      const verdict = judgeSurface(samples);
      expect(verdict.unverifiable.byReason.clipped).toBe(1);
      expect(verdict.coverage.read).toBeGreaterThan(20);
      expect(verdict.coverage.share).toBeGreaterThan(0.5);
      expect(verdict.coverage.share).toBeLessThan(1);
    });
  });

  describe("S2: pseudo-elements", () => {
    it("reads a light ::before under the text, a ::after cover and the text a pseudo generates", () => {
      expect(only("Pseudo under light", "text").failures[0]).toMatchObject({
        background: "rgb(244, 244, 244)"
      });
      expect(only("Pseudo under dark", "text").failures).toEqual([]);
      expect(only("Pseudo cover", "text").unverifiable.listed[0]?.code).toBe("covered");
      expect(skippedBy(samples, "generated-text")?.count).toBe(1);
    });
  });

  describe("S3: nothing vanishes without a count", () => {
    it("counts frames, shadow roots and inactive elements, and judges inert content that is painted", () => {
      expect(skippedBy(samples, "frame")?.count).toBe(1);
      expect(skippedBy(samples, "shadow")?.count).toBe(1);
      expect(judgeSurface(samples).exempt).toBeGreaterThanOrEqual(2);
      expect(only("Inert but painted", "text").failures[0]).toMatchObject({ kind: "text" });
    });
  });

  describe("S4: the text paint", () => {
    it("judges -webkit-text-fill-color, and lists a transparent fill as unreadable", () => {
      expect(only("Fill colour differs", "text").failures[0]).toMatchObject({
        foreground: "rgb(58, 70, 88)"
      });
      const clipped = only("Clipped gradient text", "text");
      expect(clipped.failures).toEqual([]);
      expect(clipped.unverifiable.total).toBe(1);
    });
  });

  describe("S5: a shape with a fill and a stroke", () => {
    it("is judged by the better of the two", () => {
      expect(only("Ringed dot", "glyph").failures).toEqual([]);
      expect(only("Dot with neither", "glyph").failures[0]).toMatchObject({ kind: "glyph" });
    });
  });

  describe("S6: edges at rest", () => {
    it("counts an inset ring and an outline as the edge of a labelled control", () => {
      expect(only("Inset edge", "boundary")).toMatchObject({
        failures: [],
        checked: { boundary: 1 }
      });
      expect(only("Outline edge", "boundary")).toMatchObject({
        failures: [],
        checked: { boundary: 1 }
      });
    });
  });

  describe("S7: an svg icon is found at its own place", () => {
    it("resolves every icon's ground, also when the hit lands on a child shape", () => {
      const icons = samples.filter((sample) => sample.kind === "glyph");
      expect(icons.length).toBeGreaterThan(2);
      for (const icon of icons)
        expect(icon.points?.some((point) => point.unresolved)).not.toBe(true);
    });
  });

  describe("R1: who owes a 3:1 boundary", () => {
    it("holds a form field, a choice control and a control with no visible label to it", () => {
      for (const name of ["Class field", "Class radio", "Class unlabelled", "Hidden label"])
        expect(only(name, "boundary").failures, name).toHaveLength(1);
    });

    it("lists the hairline of a control a visible label or glyph identifies as advisory, never a failure", () => {
      for (const name of ["Class glyph", "Class labelled", "Class tab"]) {
        const verdict = only(name, "boundary");
        expect(verdict.failures, name).toEqual([]);
        expect(verdict.advisory.total, name).toBe(1);
      }
    });
  });

  describe("R2: legend swatches", () => {
    it("lists a tagged key swatch with its label, judges a marked one as a mark, and keeps an untagged one and a plain icon glyphs", () => {
      expect(
        samples.some((sample) => sample.kind === "glyph" && sample.path.includes("svg#child-hit"))
      ).toBe(true);
      expect(
        samples.some(
          (sample) =>
            sample.kind === "glyph" &&
            sample.fontSizePx >= 0 &&
            sample.path.includes("svg#hidden-icon")
        )
      ).toBe(true);
      // Only a swatch that is tagged (`data-contrast-key`) and has a label of its own is left out: the
      // unhidden, untagged one is judged as a glyph.
      expect(skippedBy(samples, "swatch")?.count).toBe(1);
      expect(skippedBy(samples, "swatch")?.text).toContain("Swatch label");
      expect(
        samples.some((sample) => sample.kind === "glyph" && sample.path.includes("Unhidden"))
      ).toBe(false);
      expect(only("swatch-pass", "mark").failures).toEqual([]);
      expect(only("swatch-weak", "mark").failures[0]).toMatchObject({ kind: "mark", bar: 3 });
    });
  });

  describe("R3: selected-state fills", () => {
    it("are advisory unless the element carries data-contrast-mark", () => {
      expect(only("Class tab", "boundary").failures).toEqual([]);
      expect(only("Class tab marked", "boundary").failures).toHaveLength(1);
    });
  });

  describe("the same capture gives the same samples", () => {
    it("reads twice alike, scrolling and focusing included", () => {
      expect(again).toEqual(samples);
    });
  });
});
