// The contrast scan on a real page (F5 X12): `collectInPage` runs in Chromium over a fixture whose
// elements are the cases that put false findings in the journeys, and `evaluateSamples` judges what it
// reports. The colours are the dark theme's real tokens (tokens.css), so a case reads as the app does.
import { beforeAll, describe, expect, it } from "vitest";

import { call, electronBinary, runInPage } from "./contrast-page.js";
import {
  collectInPage,
  evaluateSamples,
  readDrawnTheme,
  settleInPage,
  settleStillInPage,
  type ContrastResult,
  type ContrastSample,
  type StillOutcome
} from "./contrast.js";

const fixture = `<!doctype html><html><head><meta charset="utf-8"><style>
  * { box-sizing: border-box; }
  body { margin: 0; background: #10151d; color: #e4eaf2; font: 14px sans-serif; }
  section { margin: 6px 12px; padding: 6px; background: #171e28; }
  .sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden;
    clip-path: inset(50%); white-space: nowrap; border-width: 0; }
  .clip-rect { position: absolute; clip: rect(0, 0, 0, 0); white-space: nowrap; }
  input { background: transparent; border: 1px solid #7a899f; font: inherit; color: #e4eaf2; }
  .dim-placeholder::placeholder { color: #3a4658; }
  .good-placeholder::placeholder { color: #9daabd; }
</style></head><body>
<section id="glyphs">
  <svg aria-label="Solid ok" viewBox="0 0 24 24" width="16" height="16" style="color:#5fd08f">
    <circle cx="12" cy="12" r="9.5" fill="currentColor"/>
    <path d="m7.8 12.4 2.8 2.8 5.6-5.8" fill="none" stroke="#171e28" stroke-width="2.2"/>
  </svg>
  <svg aria-label="Solid dim" viewBox="0 0 24 24" width="16" height="16" style="color:#283548">
    <circle cx="12" cy="12" r="9.5" fill="currentColor"/>
    <path d="m7.8 12.4 2.8 2.8 5.6-5.8" fill="none" stroke="#171e28" stroke-width="2.2"/>
  </svg>
  <span style="color:#b6c3d3"><svg aria-label="Line sample" width="32" height="10" viewBox="0 0 32 10">
    <line x1="1" y1="5" x2="31" y2="5" stroke="currentColor" stroke-width="2.2"/></svg></span>
  <svg aria-label="Outline icon" viewBox="0 0 16 16" width="16" height="16" fill="none"
    stroke="currentColor" style="color:#9daabd"><rect x="3" y="2.5" width="10" height="11"/></svg>
</section>
<section id="hidden">
  <span class="sr-only" style="color:#000">Atividade: live region text</span>
  <span class="clip-rect" style="color:#000">Clipped by the old rule</span>
  <span style="color:#2a3544">Visible dim text</span>
</section>
<section id="layers">
  <div style="background: rgba(245, 158, 11, 0.16)"><span style="color:#e8b05a">Warning on its tint</span></div>
  <div style="background: rgba(255, 255, 255, 0.9)"><span style="color:#e4eaf2">White over a light veil</span></div>
</section>
<div style="opacity:0.5">
  <section id="stale"><span style="color:#9daabd">Stale and faded</span></section>
</div>
<section id="inactive">
  <button disabled style="color:#2a3544;background:#171e28;border:0">Disabled low</button>
  <button style="color:#2a3544;background:#171e28;border:0">Enabled low</button>
  <div aria-disabled="true"><span style="color:#2a3544">Inactive group</span></div>
  <div data-disabled=""><svg aria-label="Inactive icon" viewBox="0 0 16 16" width="16" height="16" fill="none"
    stroke="#2a3544"><rect x="3" y="2.5" width="10" height="11"/></svg></div>
  <div cmdk-item="" role="option" aria-disabled="false" data-disabled="false"><span style="color:#2a3544">Enabled palette row</span></div>
  <label for="off" style="color:#2a3544">Label of a disabled field</label><input id="off" disabled style="width:40px">
  <fieldset disabled style="border:0;padding:0"><span style="color:#2a3544">In a disabled fieldset</span></fieldset>
</section>
<section id="charts">
  <svg data-contrast-drawing="" aria-label="Tagged chart" width="220" height="40" viewBox="0 0 220 40">
    <rect x="0" y="4" width="60" height="18" rx="9" fill="#5b9cf5"/>
    <text x="30" y="17" text-anchor="middle" font-size="11" fill="#0e2530">on its pill</text>
    <text x="70" y="17" font-size="11" fill="#2a3544">dim on the page</text>
    <text x="70" y="34" font-size="11" fill="#e4eaf2">good on the page</text>
  </svg>
  <svg aria-label="Untagged chart" width="120" height="24" viewBox="0 0 120 24">
    <rect x="0" y="3" width="110" height="18" rx="9" fill="#5b9cf5"/>
    <text x="55" y="16" text-anchor="middle" font-size="11" fill="#0e2530">untagged on a pill</text>
  </svg>
</section>
<section id="fields">
  <input class="dim-placeholder" placeholder="Dim placeholder">
  <input class="good-placeholder" placeholder="Good placeholder">
  <input class="dim-placeholder" placeholder="Disabled placeholder" disabled>
  <input value="Dim value" style="color:#3a4658">
</section>
</body></html>`;

const electronAvailable = electronBinary() !== null;

describe.skipIf(!electronAvailable)("the contrast scan on a real page", () => {
  let samples: ContrastSample[];
  let scan: ContrastResult;
  const failed = (text: string) => scan.failures.find((finding) => finding.text === text);
  const seen = (text: string) => samples.some((entry) => entry.text === text);

  beforeAll(async () => {
    const [reported] = await runInPage(fixture, [call(collectInPage, 4000)]);
    samples = reported as ContrastSample[];
    scan = evaluateSamples(samples);
  }, 90_000);

  describe("icons", () => {
    it("reads a solid glyph, not the black fill of its svg root", () => {
      expect(seen("Solid ok")).toBe(true);
      expect(failed("Solid ok")).toBeUndefined();
      const reported = samples.find((entry) => entry.text === "Solid ok");
      // The root's own paint is the default black: the page reports it, the shapes carry the paint.
      expect(reported?.color).toBe("rgb(0, 0, 0)");
      expect(reported?.shapes?.some((shape) => shape.fill === "rgb(95, 208, 143)")).toBe(true);
    });

    it("still fails a solid glyph whose real colour is too dim", () => {
      expect(failed("Solid dim")).toMatchObject({ kind: "glyph", foreground: "rgb(40, 53, 72)" });
    });

    it("reads a line sample and an outline icon by their stroke", () => {
      expect(seen("Line sample")).toBe(true);
      expect(failed("Line sample")).toBeUndefined();
      expect(seen("Outline icon")).toBe(true);
      expect(failed("Outline icon")).toBeUndefined();
    });
  });

  describe("text inside a chart (V2's live captures: the Árvore's \"aqui\" read 1:1 against the page behind its pill)", () => {
    it("leaves a text that stands on a shape of its own tagged chart to the screens scan", () => {
      expect(seen("on its pill")).toBe(false);
      expect(failed("on its pill")).toBeUndefined();
      // The chart itself is counted as left out, as before.
      expect(scan.skipped.drawing.count).toBeGreaterThanOrEqual(1);
    });

    it("still judges a tagged chart's text that stands on the page", () => {
      expect(seen("good on the page")).toBe(true);
      expect(failed("good on the page")).toBeUndefined();
      expect(failed("dim on the page")).toMatchObject({ kind: "text" });
    });

    it("an untagged svg keeps the old reading: nothing is left out silently", () => {
      expect(seen("untagged on a pill")).toBe(true);
    });
  });

  describe("text a person cannot see", () => {
    it("leaves a screen-reader-only text out, however it hides", () => {
      // The page reports them; the verdict leaves them out and counts them as hidden.
      expect(scan.failures.map((finding) => finding.text)).not.toContain(
        "Atividade: live region text"
      );
      expect(scan.failures.map((finding) => finding.text)).not.toContain("Clipped by the old rule");
      expect(scan.hidden).toBeGreaterThanOrEqual(2);
    });

    it("still fails text that is visible and too dim", () => {
      expect(failed("Visible dim text")).toMatchObject({ kind: "text", required: 4.5 });
    });
  });

  describe("translucent and tinted ancestors", () => {
    it("composes the tint over the surface before judging the text on it", () => {
      expect(seen("Warning on its tint")).toBe(true);
      expect(failed("Warning on its tint")).toBeUndefined();
    });

    it("fails light text over a nearly opaque light veil, as the person sees it", () => {
      expect(failed("White over a light veil")).toMatchObject({ background: "rgb(232, 233, 234)" });
    });
  });

  describe("faded ancestors", () => {
    it("fades the panel with its text when an ancestor above the panel has opacity", () => {
      // #9daabd on its raised panel is about 7:1 at rest; at opacity 0.5 over the page it is weaker.
      expect(failed("Stale and faded")).toMatchObject({
        foreground: "rgb(87, 96, 109)",
        background: "rgb(20, 26, 35)"
      });
    });
  });

  describe("inactive controls", () => {
    it("exempts a disabled control, an inactive group and the label of a disabled field", () => {
      for (const text of [
        "Disabled low",
        "Inactive group",
        "Inactive icon",
        "Label of a disabled field",
        "In a disabled fieldset"
      ])
        expect(seen(text), text).toBe(false);
    });

    it("still judges the same colour on an enabled control", () => {
      expect(failed("Enabled low")).toBeDefined();
    });

    it('judges an enabled cmdk row: cmdk writes data-disabled="false" on it', () => {
      expect(seen("Enabled palette row")).toBe(true);
      expect(failed("Enabled palette row")).toBeDefined();
    });
  });

  describe("placeholders", () => {
    it("judges a placeholder: WCAG 1.4.3 does not exempt it", () => {
      expect(failed("Dim placeholder")).toMatchObject({ kind: "text", required: 4.5 });
      expect(seen("Good placeholder")).toBe(true);
      expect(failed("Good placeholder")).toBeUndefined();
    });

    it("exempts the placeholder of a disabled field and judges an entered value", () => {
      expect(seen("Disabled placeholder")).toBe(false);
      expect(failed("Dim value")).toBeDefined();
    });
  });
});

describe.skipIf(!electronAvailable)("the theme a page is drawn in", () => {
  it("is the class the app's theme setting puts on the root, over the OS scheme", async () => {
    const root = (classes: string) =>
      `<!doctype html><html class="${classes}"><body>x</body></html>`;
    const [dark] = await runInPage(root("dark"), [call(readDrawnTheme)]);
    const [light] = await runInPage(root("light"), [call(readDrawnTheme)]);
    expect([dark, light]).toEqual(["dark", "light"]);
  }, 90_000);
});

describe.skipIf(!electronAvailable)("a theme switch's colour transition", () => {
  // A button's `transition-colors` (120 ms) starts when the theme class changes. Light text is
  // fading in over a dark panel: halfway it is neither theme's colour. A scan waits for a transition
  // like that to end (the read starts from a rested page); one longer than the 2 s it waits for is
  // listed as unverifiable while it runs, never judged.
  const page = (duration: string) => `<!doctype html><html><head><meta charset="utf-8"><style>
    body { margin: 0; background: #10151d; font: 14px sans-serif; }
    section { margin: 8px; padding: 6px; background: #171e28; }
    #fade { color: #2a3544; transition: color ${duration} linear; }
  </style></head><body><section><span id="fade">Fading text</span></section></body></html>`;
  const start = {
    source: `(() => { const el = document.getElementById("fade"); getComputedStyle(el).color;
      el.style.color = "#e4eaf2"; getComputedStyle(el).color; return true; })()`
  };

  it("is waited for by the scan, which reads the colour it settles on", async () => {
    const [, read] = await runInPage(page("400ms"), [start, call(collectInPage, 4000)]);
    const after = evaluateSamples(read as ContrastSample[]);
    expect(after.unverifiable).toEqual([]);
    expect(after.failures).toEqual([]);
    expect(after.checked).toBe(1);
  }, 90_000);

  it("is listed as unverifiable while a transition too long to wait for runs, and judged once it has settled", async () => {
    const [, midway] = await runInPage(page("4s"), [
      start,
      { ...call(collectInPage, 4000), waitMs: 100 }
    ]);
    const during = evaluateSamples(midway as ContrastSample[]);
    expect(during.unverifiable).toEqual([
      expect.objectContaining({ text: "Fading text", reason: "colour in transition" })
    ]);
    expect(during.failures).toEqual([]);
    const [, running, settled] = await runInPage(page("400ms"), [
      start,
      call(settleInPage, 2000),
      call(collectInPage, 4000)
    ]);
    // Nothing is left running after the wait.
    expect(running).toBe(0);
    const after = evaluateSamples(settled as ContrastSample[]);
    expect(after.unverifiable).toEqual([]);
    expect(after.failures).toEqual([]);
    expect(after.checked).toBe(1);
  }, 90_000);
});

describe.skipIf(!electronAvailable)("still colours for a screenshot (setTheme)", () => {
  // The app's theme switch as the renderer draws it: the media query flips at once, and the root's
  // class moves later, in a React effect (`useResolvedTheme`); the field's 120 ms colour transition
  // starts only then. Here the class moves 300 ms after the switch.
  const lateClass = `<!doctype html><html class="light"><head><meta charset="utf-8"><style>
    body { margin: 0; background: #10151d; font: 14px sans-serif; }
    #field { display: block; margin: 8px; padding: 6px;
      transition: background-color 120ms linear, color 120ms linear; }
    .light #field { background: #eef2f6; color: #263140; }
    .dark #field { background: #171e27; color: #e4eaf2; }
  </style></head><body><span id="field">Pesquisar</span></body></html>`;
  const settledDark = "rgb(23, 30, 39)";
  const switchLater = {
    source: `(() => { setTimeout(() => document.documentElement.classList.replace("light", "dark"), 300);
      return true; })()`
  };
  // `setTheme`'s wait for the drawn theme, in the page: `readDrawnTheme` polled every 16 ms.
  const waitDrawn = (theme: string) => ({
    source: `(async () => { const read = ${readDrawnTheme.toString()};
      const end = performance.now() + 2000;
      while (read() !== ${JSON.stringify(theme)} && performance.now() < end)
        await new Promise((done) => setTimeout(done, 16));
      return read(); })()`
  });
  const probe = (id: string) => ({
    source: `(() => ({
      background: getComputedStyle(document.getElementById(${JSON.stringify(id)})).backgroundColor,
      moving: document.getAnimations().filter((animation) => animation.playState === "running").length
    }))()`
  });
  const still = (quietMs: number, timeoutMs: number) =>
    call(settleStillInPage, { quietMs, timeoutMs });

  it("reads the settled colour when the theme class moves after the scheme change", async () => {
    const [, drawn, outcome, field, samples] = await runInPage(lateClass, [
      switchLater,
      waitDrawn("dark"),
      still(150, 3000),
      probe("field"),
      call(collectInPage, 4000)
    ]);
    expect(drawn).toBe("dark");
    expect(outcome).toMatchObject({ still: true, running: 0 });
    expect(field).toEqual({ background: settledDark, moving: 0 });
    const scan = evaluateSamples(samples as ContrastSample[]);
    expect(scan.unverifiable).toEqual([]);
    expect(scan.checked).toBe(1);
  }, 90_000);

  it("is what the old wait missed: settling before the class moved caught a colour that was not the theme's", async () => {
    // The old `setTheme` settled as soon as the media query flipped: nothing ran yet, so it returned
    // after two frames (or 250 ms), before the class moved or while its transition ran.
    const [, , field] = await runInPage(lateClass, [
      switchLater,
      call(settleInPage, 2000),
      probe("field")
    ]);
    expect((field as { background: string }).background).not.toBe(settledDark);
  }, 90_000);

  it("waits for a transition that starts inside the quiet window, after the drawn theme", async () => {
    // A component that follows the theme in an effect of its own, 60 ms after the class moved.
    const page = `<!doctype html><html class="dark"><head><meta charset="utf-8"><style>
      body { margin: 0; background: #10151d; font: 14px sans-serif; }
      #late { margin: 8px; border: 0; background: #ffffff; color: #263140;
        transition: background-color 120ms linear, color 120ms linear; }
      #late.followed { background: #202b39; color: #e4eaf2; }
    </style></head><body><button id="late">Manter</button></body></html>`;
    const [, outcome, late, samples] = await runInPage(page, [
      {
        source: `(() => { setTimeout(() => document.getElementById("late").classList.add("followed"), 60);
          return true; })()`
      },
      still(150, 3000),
      probe("late"),
      call(collectInPage, 4000)
    ]);
    expect(outcome).toMatchObject({ still: true, running: 0 });
    expect(late).toEqual({ background: "rgb(32, 43, 57)", moving: 0 });
    expect(evaluateSamples(samples as ContrastSample[]).unverifiable).toEqual([]);
  }, 90_000);

  it("is not held by a progress bar's width transition that restarts on every tick, but is by a colour one", async () => {
    // ImportView's and JobsView's bars: `transition-[width]` of 500-700 ms, moved on every progress tick.
    const restarting = (property: string, change: string) =>
      [
        `<!doctype html><html class="dark"><head><meta charset="utf-8"><style>
        body { margin: 0; background: #10151d; }
        #bar { height: 6px; width: 10px; background: #65d6e8; transition: ${property} 500ms linear; }
      </style></head><body><div id="bar"></div></body></html>`,
        {
          source: `(() => { const bar = document.getElementById("bar"); let n = 0;
          setInterval(() => { n += 1; ${change} }, 100); return true; })()`
        }
      ] as const;
    const [widthPage, widthTicks] = restarting("width", 'bar.style.width = 10 + n * 10 + "px";');
    const [, width] = await runInPage(widthPage, [widthTicks, still(150, 3000)]);
    expect(width).toMatchObject({ still: true, running: 0 });
    expect((width as StillOutcome).waitedMs).toBeLessThan(1_000);
    const [colourPage, colourTicks] = restarting(
      "background-color",
      'bar.style.backgroundColor = n % 2 ? "#202b39" : "#65d6e8";'
    );
    const [, colour] = await runInPage(colourPage, [colourTicks, still(150, 600)]);
    expect(colour).toMatchObject({ still: false });
    expect((colour as StillOutcome).running).toBeGreaterThanOrEqual(1);
  }, 90_000);

  it("ends a transform transition before the screenshot: the composed wait of setTheme", async () => {
    // A chevron that rotates (`transition-transform`): not a colour, so only the settle in between
    // waits for it. The waits run in setTheme's order: drawn theme, every finite animation, colours.
    const page = `<!doctype html><html class="dark"><head><meta charset="utf-8"><style>
      body { margin: 0; background: #10151d; }
      #chevron { width: 16px; height: 16px; background: #9daabd; transition: transform 400ms linear; }
    </style></head><body><div id="chevron"></div></body></html>`;
    const [, drawn, remaining, outcome, chevron] = await runInPage(page, [
      {
        source: `(() => { const el = document.getElementById("chevron"); getComputedStyle(el).transform;
          el.style.transform = "rotate(90deg)"; getComputedStyle(el).transform; return true; })()`
      },
      waitDrawn("dark"),
      call(settleInPage, 2000),
      still(150, 3000),
      {
        source: `(() => ({
          transform: getComputedStyle(document.getElementById("chevron")).transform,
          moving: document.getAnimations().filter((animation) => animation.playState === "running").length
        }))()`
      }
    ]);
    expect(drawn).toBe("dark");
    expect(remaining).toBe(0);
    expect(outcome).toMatchObject({ still: true, running: 0 });
    // rotate(90deg) as Chromium computes it, rounded: the end of the transition, nothing moving.
    const values = /^matrix\((.*)\)$/u
      .exec((chevron as { transform: string }).transform)?.[1]
      ?.split(",")
      .map((value) => Math.round(Number(value)) + 0);
    expect(values).toEqual([0, 1, -1, 0, 0, 0]);
    expect((chevron as { moving: number }).moving).toBe(0);
  }, 90_000);

  it("ignores an endless spinner, and stops at the deadline with what still runs", async () => {
    const page = `<!doctype html><html class="dark"><head><meta charset="utf-8"><style>
      @keyframes spin { to { transform: rotate(360deg); } }
      #ring { width: 16px; height: 16px; border: 2px solid #65d6e8; animation: spin 800ms linear infinite; }
      #slow { margin: 8px; background: #171e28; color: #e4eaf2; transition: background-color 5000ms linear; }
    </style></head><body><div id="ring"></div><div id="slow">Desfazer</div></body></html>`;
    const [quiet, , stopped] = await runInPage(page, [
      still(150, 3000),
      {
        source: `(() => { const el = document.getElementById("slow"); getComputedStyle(el).backgroundColor;
          el.style.backgroundColor = "#202b39"; getComputedStyle(el).backgroundColor; return true; })()`
      },
      still(150, 300)
    ]);
    // Only the spinner runs: it is not waited for, so the page is still after the quiet window.
    expect(quiet).toMatchObject({ still: true, running: 0 });
    expect((quiet as StillOutcome).waitedMs).toBeLessThan(1_000);
    // The 5 s transition outlasts a 300 ms deadline: the wait ends there and says so.
    expect(stopped).toMatchObject({ still: false, running: 1 });
    expect((stopped as StillOutcome).waitedMs).toBeGreaterThanOrEqual(299);
    expect((stopped as StillOutcome).waitedMs).toBeLessThan(1_500);
  }, 90_000);
});
