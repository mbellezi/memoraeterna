import { describe, expect, it } from "vitest";

import { pageHtml } from "./build-bundle";
import {
  allowedScrollLines,
  harnessScrollbarCss,
  judgePageOverflow,
  overflowFailures,
  overflowTolerancePx,
  scrollingPages,
  type OverflowBox,
  type PageOverflowReading
} from "./page-overflow";

const box = (patch: Partial<OverflowBox> = {}): OverflowBox => ({
  scrollHeight: 900,
  clientHeight: 900,
  scrollWidth: 1440,
  clientWidth: 1440,
  ...patch
});

const reading = (patch: Partial<PageOverflowReading> = {}): PageOverflowReading => ({
  document: box(),
  stand: box({ scrollHeight: 868, clientHeight: 868, scrollWidth: 1408, clientWidth: 1408 }),
  frame: box({ scrollHeight: 868, clientHeight: 868, scrollWidth: 1408, clientWidth: 1408 }),
  ...patch
});

describe("the page-overflow rule", () => {
  it("passes a page whose content fits, in every place it is read", () => {
    const verdict = judgePageOverflow("destination-map", reading());
    expect(verdict).toMatchObject({ ok: true, overflowPx: { x: 0, y: 0 }, reasons: [] });
    expect(overflowFailures(verdict)).toEqual([]);
  });

  it("passes a page that overflows by one pixel (a rounding step) and records it", () => {
    const verdict = judgePageOverflow(
      "destination-map",
      reading({ frame: box({ scrollHeight: 869, clientHeight: 868 }) })
    );
    expect(overflowTolerancePx).toBe(1);
    expect(verdict.ok).toBe(true);
    expect(verdict.overflowPx.y).toBe(1);
    expect(verdict.worst.y).toBe("frame");
  });

  it("fails a page that overflows by two pixels vertically, and says where and by how much", () => {
    const verdict = judgePageOverflow(
      "destination-map",
      reading({ frame: box({ scrollHeight: 870, clientHeight: 868 }) })
    );
    expect(verdict.ok).toBe(false);
    expect(verdict.overflowPx).toEqual({ x: 0, y: 2 });
    expect(overflowFailures(verdict)).toEqual([
      "the page outgrows its window by 2 px vertically (frame: content 870 px in 868 px)"
    ]);
  });

  it("fails a page that overflows by two pixels horizontally", () => {
    const verdict = judgePageOverflow(
      "destination-map",
      reading({ document: box({ scrollWidth: 1442 }) })
    );
    expect(verdict.ok).toBe(false);
    expect(verdict.overflowPx).toEqual({ x: 2, y: 0 });
    expect(overflowFailures(verdict)[0]).toContain(
      "horizontally (document: content 1442 px in 1440 px)"
    );
  });

  it("reads the largest overflow over the document, the stand and the frame, and both axes", () => {
    const verdict = judgePageOverflow(
      "destination-map",
      reading({
        document: box({ scrollHeight: 905 }),
        stand: box({ scrollHeight: 1100, clientHeight: 868 }),
        frame: box({ scrollHeight: 1300, clientHeight: 868, scrollWidth: 1420, clientWidth: 1408 })
      })
    );
    expect(verdict.overflowPx).toEqual({ x: 12, y: 432 });
    expect(verdict.worst).toEqual({ x: "frame", y: "frame" });
    expect(overflowFailures(verdict)).toHaveLength(2);
  });

  it("reads a page that has no stand or no frame (null) as fitting there", () => {
    expect(judgePageOverflow("x", reading({ stand: null, frame: null })).ok).toBe(true);
  });

  it("registers only the specimen sheets as scrolling pages, each with a reason a person can read", () => {
    expect(Object.keys(scrollingPages).sort()).toEqual([
      "primitives",
      "primitives-forms",
      "viz-primitives"
    ]);
    for (const reason of Object.values(scrollingPages)) {
      expect(reason.trim().length).toBeGreaterThan(60);
      expect(reason).toMatch(/specimen|gallery/u);
    }
    expect(
      judgePageOverflow("destination-map", reading({ frame: box({ scrollHeight: 2000 }) })).ok
    ).toBe(false);
  });

  it("passes a specimen sheet that is far taller than its window", () => {
    const verdict = judgePageOverflow(
      "viz-primitives",
      reading({ frame: box({ scrollHeight: 3087, clientHeight: 868 }) })
    );
    expect(verdict.ok).toBe(true);
    expect(verdict.allowedBy).toBe(scrollingPages["viz-primitives"]);
  });

  it("names the element that reaches furthest when the page outgrows its window", () => {
    const verdict = judgePageOverflow(
      "destination-map",
      reading({
        stand: box({ scrollHeight: 1248, clientHeight: 900 }),
        culprits: { "stand.y": "div.max-w-[57rem] (348 px past)", "frame.x": "ignored" }
      })
    );
    expect(overflowFailures(verdict)).toEqual([
      "the page outgrows its window by 348 px vertically (stand: content 1248 px in 900 px; reaches furthest: div.max-w-[57rem] (348 px past))"
    ]);
  });

  it("passes a registered scrolling page, keeps the numbers and reports it", () => {
    const allowlist = { "long-document": "a document read top to bottom" };
    const verdict = judgePageOverflow(
      "long-document",
      reading({ frame: box({ scrollHeight: 3000, clientHeight: 868 }) }),
      allowlist
    );
    expect(verdict).toMatchObject({
      ok: true,
      allowedBy: "a document read top to bottom",
      overflowPx: { y: 2132 }
    });
    expect(verdict.reasons).toHaveLength(1);
    expect(overflowFailures(verdict)).toEqual([]);
    expect(allowedScrollLines([{ surface: "long-document", verdict }])).toEqual([
      "  page scroll allowed long-document: a document read top to bottom (up to 2132 px)"
    ]);
  });

  it("does not let a registered page's name cover another surface", () => {
    const verdict = judgePageOverflow(
      "destination-map",
      reading({ frame: box({ scrollHeight: 3000, clientHeight: 868 }) }),
      { "long-document": "a document" }
    );
    expect(verdict.ok).toBe(false);
    expect(verdict.allowedBy).toBeNull();
  });

  it("does not report a registered page that fits", () => {
    const verdict = judgePageOverflow("long-document", reading(), { "long-document": "why" });
    expect(allowedScrollLines([{ surface: "long-document", verdict }])).toEqual([]);
  });
});

describe("the one scrollbar mode of every capture", () => {
  it("hides the scrollbar of every element, with !important so the app's own thin bars lose", () => {
    expect(harnessScrollbarCss).toContain("*,*::before,*::after{scrollbar-width:none!important}");
    expect(harnessScrollbarCss).toContain("::-webkit-scrollbar{display:none!important");
  });

  it("is in the page after the app's CSS, whatever the locale", () => {
    const html = pageHtml("window.x=1", "*{scrollbar-width:thin}", "pt-BR");
    const app = html.indexOf("*{scrollbar-width:thin}");
    const harness = html.indexOf(harnessScrollbarCss);
    expect(app).toBeGreaterThan(-1);
    expect(harness).toBeGreaterThan(app);
    expect(html).toContain("<style data-harness-scrollbars>");
    expect(pageHtml("window.x=1", "", "en")).toContain(harnessScrollbarCss);
  });
});
