import { describe, expect, it } from "vitest";

import metrics from "./font-metrics.json";
import {
  baselineOf,
  contextMeasure,
  cssFont,
  fallbackAdvanceEm,
  hasGlyph,
  measureMargin,
  tableMeasure,
  vizFontWeights,
  vizTextStyle,
  type VizFont
} from "./font-metrics";

const ui13: VizFont = { family: "ui", size: 13, weight: 400 };

describe("the table measure (tests and the drift check)", () => {
  it("holds both bundled faces at every chart weight", () => {
    const faces = (
      metrics as {
        faces: Record<string, { advances: Record<string, number[]>; codepoints: number[] }>;
      }
    ).faces;
    expect(Object.keys(faces).sort()).toEqual(["reading", "ui"]);
    for (const face of Object.values(faces)) {
      expect(Object.keys(face.advances).map(Number)).toEqual([...vizFontWeights]);
      for (const list of Object.values(face.advances))
        expect(list).toHaveLength(face.codepoints.length);
    }
  });

  it("measures the sum of the advances, wider at heavier weights, scaled by size", () => {
    const title = "Replicação de Murre e Dros confirma a curva de 1885";
    const regular = tableMeasure(title, ui13);
    expect(regular).toBeGreaterThan(250);
    expect(regular).toBeLessThan(400);
    expect(tableMeasure(title, { ...ui13, weight: 550 })).toBeGreaterThan(regular);
    expect(tableMeasure(title, { ...ui13, size: 26 })).toBeCloseTo(regular * 2, 6);
    expect(tableMeasure("", ui13)).toBe(0);
  });

  it("measures capitals and tracking as they are drawn", () => {
    const kicker: VizFont = { family: "ui", size: 12, weight: 550, caps: true, tracking: 0.06 };
    const plain = tableMeasure("GRAFO", { ...kicker, tracking: 0 });
    expect(tableMeasure("grafo", { ...kicker, tracking: 0 })).toBeCloseTo(plain, 9);
    expect(tableMeasure("grafo", kicker)).toBeCloseTo(plain + 0.06 * 12 * 5, 9);
  });

  it("gives a character no bundled face holds a fixed advance, never a system font's", () => {
    expect(hasGlyph("ui", "↗".codePointAt(0)!)).toBe(false);
    expect(hasGlyph("ui", "ã".codePointAt(0)!)).toBe(true);
    expect(hasGlyph("ui", 0x00a0)).toBe(true);
    expect(tableMeasure("↗", ui13)).toBeCloseTo(fallbackAdvanceEm * 13, 9);
    expect(tableMeasure("a b", ui13)).toBeCloseTo(tableMeasure("a b", ui13), 9);
  });

  it("names the face and weight for a canvas, and places a baseline inside its line box", () => {
    expect(cssFont({ family: "reading", size: 20, weight: 550 })).toMatch(
      /^550 20px "Source Serif 4 Variable"/u
    );
    const baseline = baselineOf(100, 19.5, ui13);
    expect(baseline).toBeGreaterThan(100 + 13 * 0.5);
    expect(baseline).toBeLessThan(119.5);
    expect(measureMargin).toBe(1.03);
  });
});

describe("the canvas measure", () => {
  it("measures covered runs on the canvas and uncovered ones by the table's fixed advance", () => {
    const calls: { font: string; text: string }[] = [];
    const context = {
      font: "",
      measureText(text: string) {
        calls.push({ font: this.font, text });
        return { width: text.length * 7 };
      }
    };
    const measure = contextMeasure(context);
    expect(measure("ab ↗ cd", ui13)).toBeCloseTo(3 * 7 + fallbackAdvanceEm * 13 + 3 * 7, 9);
    expect(calls.map((call) => call.text)).toEqual(["ab ", " cd"]);
    expect(calls[0]!.font).toBe(cssFont(ui13));
    // A text is measured once per font.
    measure("ab ↗ cd", ui13);
    expect(calls).toHaveLength(2);
  });

  it("measures without kerning, as the labels are drawn (the table holds advances only)", () => {
    const context = {
      font: "",
      fontKerning: "normal",
      measureText: (text: string) => ({ width: text.length })
    };
    contextMeasure(context)("Av", ui13);
    expect(context.fontKerning).toBe("none");
    expect(vizTextStyle(ui13)).toEqual({ font: cssFont(ui13), fontKerning: "none" });
    expect(vizTextStyle({ ...ui13, tracking: 0.06 }).letterSpacing).toBe("0.06em");
  });
});
