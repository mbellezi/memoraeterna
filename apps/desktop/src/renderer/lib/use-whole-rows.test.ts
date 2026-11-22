import { describe, expect, it } from "vitest";

import { wholeRowsFadePx, wholeRowsHeight } from "./use-whole-rows";

describe("the height of a list that ends on a whole row (gate U2, round 2)", () => {
  // Rows 0-100, 100-210, 210-300, 300-420: bottoms at 100, 210, 300, 420.
  const bottoms = [100, 210, 300, 420];

  it("leaves a list that fits as it is", () => {
    expect(wholeRowsHeight(bottoms, 500, 420)).toBeNull();
    expect(wholeRowsHeight(bottoms, 420, 420)).toBeNull();
  });

  it("stops at the last whole row that leaves room for the fade, and adds the fade", () => {
    expect(wholeRowsHeight(bottoms, 330, 420)).toBe(300 + wholeRowsFadePx);
    // 5 px short of a row: that row is not whole in the window, the one before it is the last.
    expect(wholeRowsHeight(bottoms, 305, 420)).toBe(210 + wholeRowsFadePx);
  });

  it("never cuts a row: the height is a bottom edge plus the fade, and the next row only peeks", () => {
    for (let available = 150; available < 420; available += 7) {
      const height = wholeRowsHeight(bottoms, available, 420);
      expect(height).not.toBeNull();
      expect(height!).toBeLessThanOrEqual(available);
      const whole = bottoms.filter((bottom) => bottom + wholeRowsFadePx === height!);
      expect(whole).toHaveLength(1);
    }
  });

  it("keeps the layout's height when no row ends early enough (a first row taller than the window)", () => {
    expect(wholeRowsHeight([400, 500], 300, 500)).toBeNull();
  });
});
