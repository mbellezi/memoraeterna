// The screens tool's contrast sampler on a real page (F6 T221, D21): `collectInPage` runs in Chromium
// with its options over a fixture whose elements are one passing and one failing case of each
// sample kind (text on a solid and on a nested ground, text over a layer that is not its ancestor, a
// field's and a button's edge, a tagged mark, a registered exception, a focus ring), and one case of
// each reason a sample cannot be read; `judgeSurface` judges what the page reports. The colours are
// the dark theme's own greys, so a case reads as the app does.
import { beforeAll, describe, expect, it } from "vitest";

import { call, electronBinary, runInPage } from "./contrast-page.js";
import { judgeSurface, registeredExceptions, type ContrastVerdict } from "./contrast-surface.js";
import { collectInPage, type ContrastSample } from "./contrast.js";

const fixture = `<!doctype html><html><head><meta charset="utf-8"><style>
  * { box-sizing: border-box; }
  body { margin: 0; background: #10151d; color: #e4eaf2; font: 14px sans-serif; }
  section { position: relative; margin: 4px 8px; padding: 4px; background: #171e28; }
  p { margin: 0; height: 18px; }
  .stack { position: relative; height: 20px; }
  .under { position: absolute; inset: 0; z-index: 0; }
  .over { position: relative; z-index: 1; }
  .cover { position: absolute; inset: 0; z-index: 2; }
  input, button { font: inherit; color: #e4eaf2; }
  button, input { background: transparent; border: 0; margin-right: 6px; }
  .f1:focus-visible { outline: 2px solid #5b8def; outline-offset: 2px; }
  .f2:focus-visible { outline: 2px solid #283548; outline-offset: 2px; }
  .f3, .f3:focus-visible { outline: none; }
  .f4:focus-visible { outline: none; box-shadow: 0 0 0 2px #5b8def; }
  .wrap { display: inline-block; padding: 2px; }
  .box { display: inline-block; padding: 2px; }
  .wrap:focus-within { box-shadow: 0 0 0 2px #5b8def; }
  .wrap input { outline: none; }
  @keyframes pulse { from { color: #e4eaf2; } to { color: #e4eaf3; } }
</style></head><body>
<section id="text">
  <p style="color:#e4eaf2">Text pass solid</p>
  <p style="color:#3a4658">Text fail solid</p>
  <div style="background:#1f2833;padding:2px"><p style="color:#9daabd">Nested pass</p></div>
  <div style="background:#1f2833;padding:2px"><p style="color:#4a5668">Nested fail</p></div>
  <div class="stack"><div class="under" style="background:#f4f4f4"></div><p class="over" style="color:#e4eaf2">Under light fail</p></div>
  <div class="stack"><div class="under" style="background:#0b0e14"></div><p class="over" style="color:#e4eaf2">Under dark pass</p></div>
  <p data-contrast-bar="name" style="color:#7d8a9c">Name at five</p>
  <p style="color:#7d8a9c">Meta at five</p>
</section>
<section id="unreadable">
  <div class="stack"><p class="over" style="color:#e4eaf2">Covered translucent</p><div class="cover" style="background:rgba(0,0,0,0.4)"></div></div>
  <div class="stack"><p class="over" style="color:#e4eaf2">Covered opaque</p><div class="cover" style="background:#000"></div></div>
  <p style="color:#e4eaf2;background:linear-gradient(90deg,#000,#fff)">Gradient text</p>
  <p style="color:#e4eaf2;background-image:url('data:image/gif;base64,R0lGODlhAQABAAAAACw=')">Image text</p>
  <div class="stack"><canvas class="under" width="200" height="20" aria-label="Chart canvas"></canvas><p class="over" style="color:#e4eaf2">Over canvas</p></div>
  <div style="mix-blend-mode:multiply"><p style="color:#e4eaf2">Blended text</p></div>
  <p style="color:#e4eaf2;animation:pulse 30s">Moving colour</p>
  <p style="position:absolute;top:3000px;color:#e4eaf2">Offscreen text</p>
  <div style="height:20px;overflow:hidden"><p style="margin-top:100px;color:#e4eaf2">Clipped text</p></div>
</section>
<section id="edges">
  <input aria-label="Field pass" style="border:1px solid #7a899f">
  <input aria-label="Field fail" style="border:1px solid #2a3544">
  <input aria-label="Field bare">
  <input aria-label="Field transparent border" style="border:1px solid transparent">
  <input aria-label="Field filled" style="background:#5b8def;border:1px solid #2a3544">
  <input aria-label="Field weak fill" style="background:#3a4a63;border:1px solid #2a3544">
  <span class="box" style="border:1px solid #7a899f"><input aria-label="Boxed field pass"></span>
  <span class="box" style="border:1px solid #2a3544"><input aria-label="Boxed field fail"></span>
  <span class="box"><input aria-label="Boxed field bare"></span>
  <button style="border:1px solid #7a899f">Button pass</button>
  <button style="background:#171e28;border:1px solid #2a3544">Button fail</button>
  <button style="background:#5b8def;border:1px solid #2a3544;color:#10151d">Button solid</button>
  <button style="box-shadow:0 0 0 1px #7a899f">Button ring</button>
  <button>Ghost button</button>
  <button style="border:1px solid transparent">Transparent border button</button>
  <svg aria-label="Large drawing" data-contrast-drawing="" width="120" height="40"><rect width="120" height="40" fill="#193233"/></svg>
  <svg aria-label="Warning triangle" width="16" height="16" viewBox="0 0 24 24"><path d="M12 3 2 21h20z" fill="none" stroke="#e8b05a"/><path d="M12 9v4" stroke="#e8b05a"/></svg>
  <svg aria-label="Small icon" width="16" height="16" fill="none" stroke="#9daabd"><rect x="2" y="2" width="12" height="12"/></svg>
</section>
<section id="marks"><svg width="200" height="150" style="display:block">
  <rect width="200" height="150" fill="#283548"/>
  <rect y="90" width="200" height="60" fill="#1f2833"/>
  <line aria-label="Mark pass" data-contrast-mark="ribbon" x1="10" y1="10" x2="190" y2="10" stroke="#8996a8" stroke-width="3"/>
  <line aria-label="Leader pass" data-contrast-mark="leader" data-contrast-exception="vizLeaderOnBands" x1="10" y1="30" x2="190" y2="30" stroke="#56647a" stroke-width="3"/>
  <line aria-label="Leader wrong colour" data-contrast-mark="leader" data-contrast-exception="vizLeaderOnBands" x1="10" y1="50" x2="190" y2="50" stroke="#596678" stroke-width="3"/>
  <line x1="55" y1="53" x2="55" y2="62" stroke="#34425a" stroke-width="1"/>
  <line aria-label="Leader over a hairline" data-contrast-mark="leader" data-contrast-exception="vizLeaderOnBands" x1="10" y1="57.5" x2="190" y2="57.5" stroke="#56647a" stroke-width="1"/>
  <line aria-label="Mark without exception" data-contrast-mark="leader" x1="10" y1="65" x2="190" y2="65" stroke="#56647a" stroke-width="3"/>
  <line aria-label="Mark with invented exception" data-contrast-mark="leader" data-contrast-exception="madeUp" x1="10" y1="80" x2="190" y2="80" stroke="#8996a8" stroke-width="3"/>
  <line aria-label="Leader on a wrong ground" data-contrast-mark="leader" data-contrast-exception="vizLeaderOnBands" x1="10" y1="110" x2="190" y2="110" stroke="#56647a" stroke-width="3"/>
  <circle aria-label="Hollow disc pass" data-contrast-mark="disc" cx="20" cy="132" r="8" fill="#1f2833" stroke="#8996a8" stroke-width="2"/>
  <circle aria-label="Hollow disc weak" data-contrast-mark="disc" cx="50" cy="132" r="8" fill="#1f2833" stroke="#3a4a63" stroke-width="2"/>
  <circle aria-label="Filled disc ringed" data-contrast-mark="disc" cx="80" cy="132" r="8" fill="#3a4a63" stroke="#e4eaf2" stroke-width="2"/>
  <circle aria-label="Filled disc pass" data-contrast-mark="disc" cx="110" cy="132" r="8" fill="#8996a8"/>
  <line x1="140" y1="118" x2="140" y2="146" stroke="#34425a" stroke-width="2"/>
  <circle aria-label="Hollow disc on a ring line" data-contrast-mark="disc" cx="140" cy="132" r="8" fill="#1f2833" stroke="#8996a8" stroke-width="2"/>
  <circle aria-label="Tinted disc ringed" data-contrast-mark="disc" cx="170" cy="132" r="8" fill="#202b39" stroke="#e4eaf2" stroke-width="2"/>
  <circle aria-label="Hollow disc across two bands" data-contrast-mark="disc" cx="20" cy="90" r="8" fill="#1f2833" stroke="#8996a8" stroke-width="2"/>
  <line x1="10" y1="22" x2="190" y2="22" stroke="#5a6a80" stroke-width="2.5"/>
  <line aria-label="Leader along a wide line" data-contrast-mark="leader" x1="10" y1="22" x2="190" y2="22" stroke="#56647a" stroke-width="1"/>
  <line x1="10" y1="40" x2="190" y2="40" stroke="#5a6a80" stroke-width="1"/>
  <line aria-label="Leader along a line of its own width" data-contrast-mark="leader" x1="10" y1="40" x2="190" y2="40" stroke="#56647a" stroke-width="1"/>
</svg></section>
<section id="focus">
  <button class="f1">Ring ok</button>
  <button class="f2">Ring weak</button>
  <button class="f3">No ring</button>
  <button class="f4">Shadow ring ok</button>
  <button class="f5">Native ring</button>
  <button tabindex="-1" class="f3">Not a tab stop</button>
  <button disabled class="f3">Disabled</button>
  <span class="wrap"><input aria-label="Wrapped field" style="border:0"></span>
  <span class="wrap"><input id="focused-already" aria-label="Focused already" style="border:0"></span>
  <span class="wrap" style="display:inline-flex;align-items:center;gap:8px;padding:2px 10px"><svg width="14" height="14" aria-hidden="true"></svg><input aria-label="Field beside an icon" style="border:0"></span>
</section>
</body></html>`;

const electronAvailable = electronBinary() !== null;

describe.skipIf(!electronAvailable)("the screens contrast sampler on a real page", () => {
  let samples: ContrastSample[];
  let plain: ContrastSample[];
  let again: ContrastSample[];
  let activeAfter: string;

  beforeAll(async () => {
    const options = { layers: true, controls: true, focus: true };
    // A surface may focus a field on mount: its ring must not hide that the field draws one.
    const focusFirst = {
      source:
        "(() => { document.getElementById('focused-already').focus({ focusVisible: true }); return true; })()"
    };
    const results = (await runInPage(
      fixture,
      [
        focusFirst,
        call(collectInPage, 4000, options),
        call(collectInPage, 4000),
        call(collectInPage, 4000, options),
        { source: "document.activeElement && document.activeElement.id" }
      ],
      { emulateFocus: true, height: 1800, timeoutMs: 90_000 }
    )) as [boolean, ContrastSample[], ContrastSample[], ContrastSample[], string];
    [, samples, plain, again, activeAfter] = results;
  }, 120_000);

  /** The verdict of the one sample of `kind` that names `name`. */
  const only = (name: string, kind: ContrastSample["kind"]): ContrastVerdict => {
    const found = samples.filter(
      (sample) => sample.kind === kind && (sample.name === name || sample.text === name)
    );
    expect(found, `one ${kind} sample named ${name}`).toHaveLength(1);
    const verdict = judgeSurface(found);
    // One sample alone is not a capture: leave out "nothing was read" when it was only advisory or exempt.
    return {
      ...verdict,
      failures: verdict.failures.filter((failure) => failure.kind !== "capture")
    };
  };

  describe("text on a solid and on a nested ground", () => {
    it("passes text that meets AA on its own ground", () => {
      const verdict = only("Text pass solid", "text");
      expect(verdict.failures).toEqual([]);
      expect(verdict.checked.text).toBe(1);
    });

    it("fails text below AA, naming the element, both colours, the ratio and the bar", () => {
      const [failure] = only("Text fail solid", "text").failures;
      expect(failure).toMatchObject({
        kind: "text",
        foreground: "rgb(58, 70, 88)",
        background: "rgb(23, 30, 40)",
        ratio: 1.75,
        bar: 4.5
      });
      expect(failure?.element).toMatchObject({ name: "Text fail solid" });
      expect(failure?.element.path).toContain("section#text");
    });

    it("composes the opaque grounds the text sits in", () => {
      expect(only("Nested pass", "text").failures).toEqual([]);
      expect(only("Nested fail", "text").failures[0]).toMatchObject({
        background: "rgb(31, 40, 51)",
        ratio: 2
      });
    });
  });

  describe("text over a layer that is not its ancestor", () => {
    it("reads the light layer painted beneath the text, which the ancestors alone do not show", () => {
      const verdict = only("Under light fail", "text");
      expect(verdict.failures[0]).toMatchObject({ background: "rgb(244, 244, 244)", ratio: 1.1 });
      // Without the layers the ancestors say dark section: the same text would have passed.
      const sample = samples.find((entry) => entry.name === "Under light fail") as ContrastSample;
      const ancestorsOnly: ContrastSample = { ...sample };
      delete ancestorsOnly.points;
      expect(judgeSurface([ancestorsOnly]).failures).toEqual([]);
    });

    it("passes the same text over a dark layer", () => {
      expect(only("Under dark pass", "text").failures).toEqual([]);
    });
  });

  describe("the bar of a chart name", () => {
    it("holds a tagged name to 7:1 and the same colour untagged to AA", () => {
      expect(only("Name at five", "text").failures[0]).toMatchObject({ bar: 7, ratio: 4.78 });
      expect(only("Meta at five", "text").failures).toEqual([]);
    });
  });

  describe("what cannot be read is listed, never passed", () => {
    const reasonOf = (name: string): string | undefined =>
      only(name, "text").unverifiable.listed[0]?.code;

    it("lists text under a translucent layer, a gradient, an image, a canvas, a blend and a moving colour", () => {
      expect(reasonOf("Covered translucent")).toBe("covered");
      expect(reasonOf("Gradient text")).toBe("gradient");
      expect(reasonOf("Image text")).toBe("image");
      expect(reasonOf("Over canvas")).toBe("canvas");
      expect(reasonOf("Blended text")).toBe("effect");
      expect(reasonOf("Moving colour")).toBe("transition");
      for (const name of ["Covered translucent", "Gradient text", "Over canvas"])
        expect(only(name, "text").checked.text).toBe(0);
    });

    it("does not judge text under an opaque layer: the person cannot see it", () => {
      const verdict = only("Covered opaque", "text");
      expect(verdict).toMatchObject({ hidden: 1, failures: [] });
      expect(verdict.checked.text).toBe(0);
    });

    it("lists each canvas, which the page cannot read", () => {
      const verdict = only("Chart canvas", "canvas");
      expect(verdict.unverifiable.listed[0]).toMatchObject({
        code: "canvas",
        kind: "canvas",
        element: { name: "Chart canvas" }
      });
    });

    it("lists a tagged chart root as a drawing, and still judges an icon", () => {
      const verdict = judgeSurface(samples.filter((sample) => sample.kind === "skipped"));
      expect(verdict.unverifiable.byReason.drawing).toBe(1);
      expect(
        samples.some((sample) => sample.kind === "glyph" && sample.name === "Small icon")
      ).toBe(true);
      expect(
        samples.some((sample) => sample.kind === "glyph" && sample.name === "Large drawing")
      ).toBe(false);
    });

    it("counts the text outside the capture and the text a clip cuts away", () => {
      const verdict = judgeSurface(samples.filter((sample) => sample.kind === "skipped"));
      expect(verdict.unverifiable.byReason).toMatchObject({ offscreen: 1, clipped: 1 });
      expect(verdict.unverifiable.listed.map((entry) => entry.code)).toEqual([
        "clipped",
        "drawing",
        "offscreen"
      ]);
    });
  });

  describe("boundaries", () => {
    it("passes a field whose border reaches 3:1 and fails one whose border does not", () => {
      expect(only("Field pass", "boundary").failures).toEqual([]);
      expect(only("Field fail", "boundary").failures[0]).toMatchObject({
        kind: "boundary",
        bar: 3,
        ratio: 1.35
      });
    });

    it("leaves a control that draws no border or ring alone: its border is not its only boundary", () => {
      const names = samples
        .filter((sample) => sample.kind === "boundary")
        .map((sample) => sample.name);
      for (const name of [
        "Field bare",
        "Field transparent border",
        "Ghost button",
        "Transparent border button",
        "Boxed field bare"
      ])
        expect(names, name).not.toContain(name);
    });

    it("accepts a fill that stands out as the edge, and rejects one that does not", () => {
      expect(only("Field filled", "boundary").failures).toEqual([]);
      expect(only("Field weak fill", "boundary").failures[0]).toMatchObject({ ratio: 1.87 });
    });

    it("counts the box that hugs a bare field as the field's edge", () => {
      expect(only("Boxed field pass", "boundary").failures).toEqual([]);
      const [failure] = only("Boxed field fail", "boundary").failures;
      expect(failure).toMatchObject({ ratio: 1.35 });
      expect(failure?.detail).toContain("the box around it");
    });

    it("judges a bordered button by its border and by its fill, and a ring like a border", () => {
      expect(only("Button pass", "boundary").failures).toEqual([]);
      // A button that shows its label is identified by it: the hairline is advisory, never a failure.
      const hairline = only("Button fail", "boundary");
      expect(hairline.failures).toEqual([]);
      expect(hairline.advisory.listed[0]).toMatchObject({ ratio: 1.35, bar: 3 });
      expect(only("Button solid", "boundary").failures).toEqual([]);
      expect(only("Button ring", "boundary").failures).toEqual([]);
    });
  });

  describe("marks and the registered exception", () => {
    it("passes a mark at 3:1 against the band under it, read from the shape beneath", () => {
      expect(only("Mark pass", "mark").failures).toEqual([]);
      expect(only("Mark pass", "mark").checked.mark).toBe(1);
    });

    it("holds the dial's leader to the registered 2:1 on its own colour and grounds, and lists its use apart", () => {
      expect(registeredExceptions.get("vizLeaderOnBands")).toMatchObject({ minimum: 2 });
      const pass = only("Leader pass", "mark");
      expect(pass.failures).toEqual([]);
      expect(pass.exceptions).toEqual([
        expect.objectContaining({
          name: "vizLeaderOnBands",
          minimum: 2,
          samples: 1,
          belowStandard: 1
        })
      ]);
    });

    it("does not take a hairline the mark crosses (a ring, a spoke) for the ground it stands on", () => {
      const crossing = only("Leader over a hairline", "mark");
      expect(crossing.failures).toEqual([]);
      expect(crossing.exceptions).toEqual([
        expect.objectContaining({ name: "vizLeaderOnBands", samples: 1 })
      ]);
    });

    it("holds the same colour to 3:1 when the mark names no exception", () => {
      expect(only("Mark without exception", "mark").failures[0]).toMatchObject({
        bar: 3,
        ratio: 2.07
      });
    });

    it("reads the stroke of a hollow disc, whose fill is the sheet itself, instead of judging its fill 1:1", () => {
      const pass = only("Hollow disc pass", "mark");
      expect(pass.failures).toEqual([]);
      expect(pass.checked.mark).toBe(1);
      const [weak] = only("Hollow disc weak", "mark").failures;
      expect(weak).toMatchObject({ kind: "mark", foreground: "rgb(58, 74, 99)", bar: 3 });
      expect(weak?.ratio).toBeGreaterThan(1.2);
    });

    it("still reads the stroke when a hairline under the disc crosses some of the places the outline is read at", () => {
      const verdict = only("Hollow disc on a ring line", "mark");
      expect(verdict.failures).toEqual([]);
      expect(verdict.checked.mark).toBe(1);
    });

    it("judges a tint by its tint, however strong its outline: a fill 1.03 off the ground is not the ground", () => {
      const [tinted] = only("Tinted disc ringed", "mark").failures;
      expect(tinted).toMatchObject({ foreground: "rgb(32, 43, 57)" });
      expect(tinted?.ratio).toBeLessThan(1.1);
    });

    it("reads a disc as hollow only when its fill is the ground at every place, not across two bands", () => {
      const [across] = only("Hollow disc across two bands", "mark").failures;
      expect(across).toMatchObject({ foreground: "rgb(31, 40, 51)" });
    });

    it("reads a leader that runs along a line as lying on it, whether the line is wider or as wide", () => {
      expect(only("Leader along a wide line", "mark").failures[0]?.ratio).toBeLessThan(1.5);
      expect(only("Leader along a line of its own width", "mark").failures[0]?.ratio).toBeLessThan(
        1.5
      );
    });

    it("keeps a filled mark that also has a stroke judged by its fill, which differs from the ground", () => {
      const [ringed] = only("Filled disc ringed", "mark").failures;
      expect(ringed).toMatchObject({ foreground: "rgb(58, 74, 99)" });
      expect(only("Filled disc pass", "mark").failures).toEqual([]);
    });

    it("fails an exception that scripts/contrast does not register", () => {
      expect(only("Mark with invented exception", "mark").failures[0]?.detail).toContain("madeUp");
    });

    it("fails an exception on a colour that is not the rule's, or on a ground that is not one of its grounds", () => {
      const colour = only("Leader wrong colour", "mark").failures;
      expect(colour.some((failure) => failure.basis.includes("outside its rule"))).toBe(true);
      expect(colour.some((failure) => failure.bar === 3)).toBe(true);
      const ground = only("Leader on a wrong ground", "mark").failures;
      expect(ground[0]?.detail).toContain("not one of the rule's grounds");
    });
  });

  describe("focus", () => {
    it("passes a ring that reaches 3:1 beside the control, as an outline or as a shadow", () => {
      expect(only("Ring ok", "focus").failures).toEqual([]);
      expect(only("Shadow ring ok", "focus").failures).toEqual([]);
    });

    it("fails a ring below 3:1 with its colours and ratio", () => {
      expect(only("Ring weak", "focus").failures[0]).toMatchObject({
        kind: "focus",
        foreground: "rgb(40, 53, 72)",
        ratio: 1.35,
        bar: 3
      });
    });

    it("fails a tab stop that shows nothing when focused", () => {
      const [failure] = only("No ring", "focus").failures;
      expect(failure).toMatchObject({ foreground: null, ratio: null });
      expect(failure?.detail).toContain("changed no outline");
    });

    it("finds the ring a wrapper draws for the field it holds", () => {
      expect(only("Wrapped field", "focus").failures).toEqual([]);
    });

    it("reads a field the surface already had focused as unfocused first, then puts the focus back", () => {
      expect(only("Focused already", "focus").failures).toEqual([]);
      expect(activeAfter).toBe("focused-already");
    });

    it("finds the ring of a box that also holds an icon beside the field", () => {
      expect(only("Field beside an icon", "focus").failures).toEqual([]);
    });

    it("lists the browser's own ring as unverifiable, never as a pass", () => {
      expect(only("Native ring", "focus").unverifiable.listed[0]?.code).toBe("native-focus-ring");
    });

    it("leaves a control that is not a tab stop or is disabled alone", () => {
      const names = samples
        .filter((sample) => sample.kind === "focus")
        .map((sample) => sample.name);
      expect(names).not.toContain("Not a tab stop");
      expect(names).not.toContain("Disabled");
    });
  });

  describe("the same capture gives the same samples", () => {
    it("reads and judges identically twice, in the same order", () => {
      expect(again).toEqual(samples);
      expect(judgeSurface(again)).toEqual(judgeSurface(samples));
    });
  });

  describe("a read with no options is the journeys' read", () => {
    it("adds nothing of the screens tool: text and glyphs, and the count of what the tags leave out", () => {
      expect(plain.length).toBeGreaterThan(0);
      for (const sample of plain) {
        expect(["text", "glyph", "skipped"]).toContain(sample.kind);
        // The only skips the journeys' read reports are the two the design's tags make, never silent.
        if (sample.kind === "skipped")
          expect(["drawing", "swatch", "mark"]).toContain(sample.reason);
        expect(sample).not.toHaveProperty("points");
        expect(sample).not.toHaveProperty("role");
      }
    });
  });
});

// A control focused on mount starts a colour transition when the scan's own input arrives; the scan used to
// read it halfway and list it as "transition", a count that moved with the machine's load. The page is now
// read once it rests.
describe.skipIf(!electronAvailable)("a control whose colour is moving when the scan starts", () => {
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
    body { margin: 0; background: #171e28; font: 14px sans-serif; }
    button { font: inherit; border: 0; background: transparent; color: #3a4658; transition: color 400ms linear; }
    button.on { color: #e4eaf2; }
  </style></head><body><button id="go">Settled button</button></body></html>`;

  it("reads as itself, in its final colour, and never as a transition, ten runs in a row", async () => {
    for (let run = 0; run < 10; run += 1) {
      const [, found] = (await runInPage(
        html,
        [
          // The class moves, the transition starts, and the scan begins in the same turn.
          { source: "(() => { document.getElementById('go').className = 'on'; return true; })()" },
          call(collectInPage, 4000, { layers: true, controls: true, focus: true })
        ],
        { timeoutMs: 60_000 }
      )) as [boolean, ContrastSample[]];
      const verdict = judgeSurface(
        found.filter((sample) => sample.name === "Settled button" && sample.kind === "text")
      );
      expect(verdict.unverifiable.byReason, `run ${run}`).toEqual({});
      expect(
        verdict.failures.filter((failure) => failure.kind !== "capture"),
        `run ${run}`
      ).toEqual([]);
      expect(verdict.checked.text, `run ${run}`).toBe(1);
    }
  }, 180_000);
});

describe.skipIf(!electronAvailable)("a page that never rests within the wait", () => {
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
    body { margin: 0; background: #171e28; font: 14px sans-serif; }
    #go { color: #3a4658; transition: color 1500ms linear; }
    #go.on { color: #e4eaf2; }
  </style></head><body><span id="go">Restless text</span></body></html>`;

  it("lists 'unsettled' as a reading of its own, so the record fails with a clear reason", async () => {
    const [, found] = (await runInPage(
      html,
      [
        // A colour that starts a new transition every 400 ms, so no check ever finds the page quiet.
        {
          source:
            "(() => { const el = document.getElementById('go'); setInterval(() => el.classList.toggle('on'), 400); el.classList.toggle('on'); return true; })()"
        },
        call(collectInPage, 4000, { layers: true, controls: true, focus: true })
      ],
      { timeoutMs: 60_000 }
    )) as [boolean, ContrastSample[]];
    const verdict = judgeSurface(found.filter((sample) => sample.kind === "skipped"));
    expect(verdict.unverifiable.byReason).toMatchObject({ unsettled: 1 });
    expect(
      verdict.unverifiable.listed.find((entry) => entry.code === "unsettled")?.reason
    ).toContain("3 s wait");
  }, 90_000);
});
