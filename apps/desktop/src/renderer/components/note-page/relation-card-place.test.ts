import { describe, expect, it } from "vitest";

import { placeRowCard, rowCardMarginMin, rowCardMaxWidth } from "./relation-card-place";

const box = { top: 0, bottom: 900, left: 0, right: 960 };
const row = (top: number, height = 72) => ({ top, bottom: top + height, left: 100, right: 860 });
const place = (over: Partial<Parameters<typeof placeRowCard>[0]> = {}) =>
  placeRowCard({
    row: row(300),
    list: { left: 100, right: 860 },
    box,
    natural: 420,
    viewportHeight: 900,
    ...over
  });

describe("where a relation row's card goes", () => {
  it("sits directly under its row, flush, when it fits there", () => {
    expect(place()).toEqual({ side: "below", maxHeight: 420 });
  });

  it("goes above its row when it does not fit below and fits above", () => {
    expect(place({ row: row(700), natural: 420 })).toEqual({ side: "above", maxHeight: 420 });
  });

  it("goes where there is more room and scrolls inside when it fits nowhere whole", () => {
    // A 900 px box, the row in the middle: 800 high fits neither side whole.
    const middle = place({ row: row(380), natural: 800 });
    expect(middle.side).toBe("below");
    expect(middle.maxHeight).toBeLessThanOrEqual(900 - 452 - 8);
    expect(place({ row: row(600), natural: 800 }).side).toBe("above");
  });

  it("is never taller than the window minus 120 px", () => {
    for (const viewportHeight of [700, 900, 1200]) {
      const result = place({
        row: row(40),
        natural: 2000,
        viewportHeight,
        box: { ...box, bottom: viewportHeight }
      });
      expect(result.maxHeight).toBeLessThanOrEqual(viewportHeight - 120);
    }
  });

  it("prefers the free margin beside the list over covering the rows, level with its row", () => {
    const wide = { top: 0, bottom: 900, left: 0, right: 1440 };
    const result = place({ box: wide, list: { left: 360, right: 1080 } });
    expect(result).toMatchObject({ side: "margin", offset: 0 });
    // The width is what the margin holds, up to the card's own maximum.
    expect(result.side === "margin" && result.width).toBe(
      Math.min(rowCardMaxWidth, 1440 - 1080 - 8)
    );
  });

  it("shifts up to fit in the margin, never above the box", () => {
    const wide = { top: 0, bottom: 900, left: 0, right: 1440 };
    const result = place({
      box: wide,
      list: { left: 360, right: 1080 },
      row: row(700),
      natural: 500
    });
    expect(result).toMatchObject({ side: "margin" });
    // The card's top lands at 900 - 8 - 500 = 392, which is 308 above the row's top.
    expect(result.side === "margin" && result.offset).toBe(392 - 700);
    const tall = place({
      box: wide,
      list: { left: 360, right: 1080 },
      row: row(700),
      natural: 2000
    });
    expect(tall.side === "margin" && 700 + tall.offset).toBeGreaterThanOrEqual(8);
  });

  it("uses no margin that is narrower than a card, or when the list is not known", () => {
    const narrow = { top: 0, bottom: 900, left: 0, right: 860 + rowCardMarginMin - 9 };
    expect(place({ box: narrow }).side).toBe("below");
    expect(place({ list: null }).side).toBe("below");
  });
});
