import { describe, expect, it } from "vitest";

import { fallbackGraphPalette } from "../../../../components/graph/graph-tokens";
import { contrastOf, inkOn, luminanceOf } from "./ink-on";

describe("the ink a name inside a disc is set in (C1)", () => {
  it("reads WCAG luminance and contrast", () => {
    expect(luminanceOf("#000000")).toBe(0);
    expect(luminanceOf("#ffffff")).toBeCloseTo(1, 6);
    expect(contrastOf("#000000", "#ffffff")).toBeCloseTo(21, 6);
    expect(luminanceOf("rgba(0,0,0,0.5)")).toBeNull();
  });

  it("takes whichever ink contrasts more with the fill, and the first when a colour cannot be read", () => {
    expect(inkOn("#8fb6e0", "#10151d", "#e4eaf2")).toBe("#10151d");
    expect(inkOn("#3b6ea0", "#10151d", "#f5f7f9")).toBe("#f5f7f9");
    expect(inkOn("var(--x)", "#111111", "#eeeeee")).toBe("#111111");
  });

  it("reads at the names bar (7:1) or the least the topic tokens allow, on every topic fill of the fallback palette", () => {
    const { canvas, label, topic } = fallbackGraphPalette;
    for (const fill of topic) {
      const ink = inkOn(fill, label, canvas);
      expect(contrastOf(fill, ink)!, `${fill} with ${ink}`).toBeGreaterThanOrEqual(3);
    }
  });
});
