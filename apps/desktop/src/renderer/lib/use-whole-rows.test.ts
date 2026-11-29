import { describe, expect, it } from "vitest";

import {
  createWholeRows,
  fadeCoversSelected,
  rowInView,
  snapScroll,
  wholeRowsHeight,
  type WholeRowsElement
} from "./use-whole-rows";

// Rows 0-100, 100-210, 210-300, 300-420, 420-500: bottoms at 100, 210, 300, 420, 500.
const bottoms = [100, 210, 300, 420, 500];

describe("the height of a list that ends on a whole row (gate U2, rounds 2 and 3)", () => {
  it("leaves a list that fits as it is", () => {
    expect(wholeRowsHeight(bottoms, 600, 500)).toBeNull();
    expect(wholeRowsHeight(bottoms, 500, 500)).toBeNull();
  });

  it("stops exactly on the last whole row that fits: nothing of the next row is in the window", () => {
    expect(wholeRowsHeight(bottoms, 330, 500)).toBe(300);
    expect(wholeRowsHeight(bottoms, 300, 500)).toBe(300);
    // 5 px short of a row: that row is not whole in the window, the one before it is the last.
    expect(wholeRowsHeight(bottoms, 295, 500)).toBe(210);
  });

  it("is always a row's bottom edge, never past the room there is", () => {
    for (let available = 150; available < 500; available += 7) {
      const height = wholeRowsHeight(bottoms, available, 500);
      expect(bottoms).toContain(height);
      expect(height!).toBeLessThanOrEqual(available);
    }
  });

  it("keeps the layout's height when no row ends early enough (a first row taller than the window)", () => {
    expect(wholeRowsHeight([400, 500], 300, 500)).toBeNull();
  });
});

describe("where a scrolled list comes to rest", () => {
  // A 300 px window on the rows above: rest places are 0, 210 - 300 < 0 (none), 420 - 300 = 120,
  // 500 - 300 = 200 (the end).
  it("ends the window on a row's bottom edge while scrolled", () => {
    expect(snapScroll(bottoms, 300, 100, 500)).toBe(120);
    expect(snapScroll(bottoms, 300, 190, 500)).toBe(200);
    expect(snapScroll(bottoms, 300, 5, 500)).toBe(0);
  });

  it("leaves a list already at rest alone", () => {
    expect(snapScroll(bottoms, 300, 120, 500)).toBeNull();
    expect(snapScroll(bottoms, 300, 0, 500)).toBeNull();
  });

  it("keeps the selected row wholly in view: after an arrow key at the list's end it is still there", () => {
    // The last row (420-500) is selected and the window sits at 0: the only places that show it
    // are 200 (the end) and 120 (its bottom edge at 420 is above 500: not enough), so 200.
    expect(snapScroll(bottoms, 300, 0, 500, { top: 420, bottom: 500 })).toBe(200);
    // A selected row already in view stays where it is; one scrolled out is brought back whole.
    expect(snapScroll(bottoms, 300, 200, 500, { top: 210, bottom: 300 })).toBeNull();
    expect(snapScroll(bottoms, 300, 200, 500, { top: 100, bottom: 210 })).toBe(0);
  });

  it("does not hunt for a place for a selected row taller than the window", () => {
    expect(snapScroll(bottoms, 100, 0, 500, { top: 0, bottom: 400 })).toBeNull();
  });
});

describe("the fade", () => {
  it("never lies over the selected row: a selection in the faded strip puts the fade out", () => {
    expect(fadeCoversSelected({ top: 200, bottom: 290 }, 0, 300)).toBe(true);
    expect(fadeCoversSelected({ top: 100, bottom: 200 }, 0, 300)).toBe(false);
    expect(fadeCoversSelected(null, 0, 300)).toBe(false);
  });
});

/** A scroller with no layout engine: rows of the given heights, a window, a scroll position. */
function stand(heights: number[], viewport: number, selected: number | null = null) {
  const rows = heights.map((height, index) => {
    const top = heights.slice(0, index).reduce((sum, h) => sum + h, 0);
    return { offsetTop: top, offsetHeight: height };
  });
  const attributes = new Set<string>();
  let top = 0;
  let clamps = 0;
  const element = {
    get scrollTop() {
      return top;
    },
    set scrollTop(value: number) {
      // A browser clamps a scroll position to the content less the window.
      clamps += value > element.scrollHeight - element.clientHeight ? 1 : 0;
      top = Math.max(0, Math.min(value, element.scrollHeight - element.clientHeight));
    },
    get clientHeight() {
      const trim = Number.parseFloat(element.style.maxHeight);
      return Number.isFinite(trim) ? Math.min(viewport, trim) : viewport;
    },
    scrollHeight: heights.reduce((sum, h) => sum + h, 0),
    style: { maxHeight: "" },
    querySelectorAll: () => rows,
    querySelector: () => (selected === null ? null : rows[selected]!),
    setAttribute: (name: string) => void attributes.add(name),
    removeAttribute: (name: string) => void attributes.delete(name)
  };
  return {
    element: element as unknown as WholeRowsElement & { scrollTop: number },
    attributes,
    clamps: () => clamps
  };
}

describe("a refit", () => {
  it("trims the list to a whole row and leaves the scroll position where it is", () => {
    const { element } = stand([100, 110, 90, 120, 80], 330);
    let reads = 0;
    const whole = createWholeRows(element, "li", () => ((reads += 1), 330));
    whole.fit();
    expect(element.style.maxHeight).toBe("300px");
    expect(reads).toBe(1);
    // Scrolled to the end, a refit with nothing changed moves nothing and trims nothing again.
    element.scrollTop = 200;
    whole.fit();
    expect(element.scrollTop).toBe(200);
    expect(element.style.maxHeight).toBe("300px");
  });

  it("does not clamp the scroll position by clearing the trim to measure", () => {
    const { element, clamps } = stand([100, 110, 90, 120, 80], 330);
    const whole = createWholeRows(element, "li", () => 330);
    whole.fit();
    element.scrollTop = 200;
    const before = clamps();
    for (let n = 0; n < 5; n += 1) whole.fit();
    expect(clamps()).toBe(before);
    expect(element.scrollTop).toBe(200);
  });

  it("keeps the selected row in view and the fade off it", () => {
    const { element, attributes } = stand([100, 110, 90, 120, 80], 330, 4);
    const whole = createWholeRows(element, "li", () => 330);
    whole.fit();
    // The last row is selected: the window rests where it is wholly shown, and no fade covers it.
    expect(element.scrollTop + element.clientHeight).toBeGreaterThanOrEqual(500);
    expect(attributes.has("data-more")).toBe(false);
  });
});

describe("a list the person scrolled away from its selected row (owner's trial, 2026-11-29)", () => {
  // Twelve rows of 100 px in a 330 px window, trimmed to 300; the first row is selected, as in an
  // Inbox just opened.
  const heights = Array.from({ length: 12 }, () => 100);

  it("rests where the wheel left it, on a row edge, and is not pulled back to the selection", () => {
    const { element } = stand(heights, 330, 0);
    const memory = { released: false };
    const whole = createWholeRows(element, "li", () => 330, memory);
    whole.fit();
    expect(element.scrollTop).toBe(0);
    element.scrollTop = 620;
    whole.settle();
    expect(element.scrollTop).toBe(600);
    expect(memory.released).toBe(true);
    // A refit (something changed size) and a refresh of the rows (the hook builds a new fit with
    // the same memory) leave it there.
    whole.fit();
    expect(element.scrollTop).toBe(600);
    createWholeRows(element, "li", () => 330, memory).fit();
    expect(element.scrollTop).toBe(600);
  });

  it("holds the selected row again once it is back in the window", () => {
    const { element } = stand(heights, 330, 0);
    const memory = { released: true };
    const whole = createWholeRows(element, "li", () => 330, memory);
    whole.fit();
    // The selection is in the window at rest (an arrow key brought it, or the person scrolled back).
    element.scrollTop = 0;
    whole.settle();
    expect(memory.released).toBe(false);
    // From here a scroll that would cut the selected row rests where it is whole.
    element.scrollTop = 40;
    whole.snap();
    expect(element.scrollTop).toBe(0);
  });

  it("still brings a selection into view on a first fit: nothing was scrolled away", () => {
    const { element } = stand(heights, 330, 11);
    createWholeRows(element, "li", () => 330).fit();
    expect(element.scrollTop + element.clientHeight).toBe(1200);
  });

  it("reads a row as in view only when the whole of it is", () => {
    expect(rowInView({ top: 600, bottom: 700 }, 600, 300)).toBe(true);
    expect(rowInView({ top: 0, bottom: 100 }, 40, 300)).toBe(false);
    expect(rowInView({ top: 850, bottom: 950 }, 600, 300)).toBe(false);
  });
});
