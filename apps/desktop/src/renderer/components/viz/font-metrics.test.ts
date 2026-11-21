import { describe, expect, it } from "vitest";

import metrics from "./font-metrics.json";
import {
  baselineOf,
  contextMeasure,
  cssFont,
  drawsUnkerned,
  fallbackAdvanceEm,
  fallbackAdvanceEmFor,
  hasGlyph,
  isBundledText,
  layoutMeasure,
  measureMargin,
  otherBranchArrow,
  withArrowSlot,
  preloadText,
  tableMeasure,
  vizFontWeights,
  vizTextStyle,
  type MeasureText,
  type VizFont
} from "./font-metrics";
import { wrapTextBalanced } from "./label-board";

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
    expect(hasGlyph("ui", "⌘".codePointAt(0)!)).toBe(false);
    expect(hasGlyph("ui", "ã".codePointAt(0)!)).toBe(true);
    expect(hasGlyph("ui", 0x00a0)).toBe(true);
    expect(tableMeasure("⌘", ui13)).toBeCloseTo(fallbackAdvanceEm * 13, 9);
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
  it("measures the whole text as the canvas draws it, once per text and font (the probe)", () => {
    const calls: { font: string; text: string }[] = [];
    const context = {
      font: "",
      measureText(text: string) {
        calls.push({ font: this.font, text });
        return { width: text.length * 7 };
      }
    };
    const measure = contextMeasure(context);
    expect(measure("ab ⌘ cd", ui13)).toBeCloseTo(7 * 7, 9);
    expect(calls.map((call) => call.text)).toEqual(["ab ⌘ cd"]);
    expect(calls[0]!.font).toBe(cssFont(ui13));
    measure("ab ⌘ cd", ui13);
    expect(calls).toHaveLength(1);
  });

  it("measures without kerning, as the labels are drawn (the table holds advances only)", () => {
    const context = {
      font: "",
      fontKerning: "normal",
      measureText: (text: string) => ({ width: text.length })
    };
    contextMeasure(context)("Av", ui13);
    expect(context.fontKerning).toBe("none");
  });

  it("styles a measured label in longhands, so an update of its font never resets kerning (M1)", () => {
    const shorthands = ["font", "fontVariant", "fontSynthesis"];
    // A label that becomes selected (400 to 550), and a dial that goes dense (13 to 12 px).
    const states: VizFont[] = [
      ui13,
      { ...ui13, weight: 550 },
      { family: "ui", size: 12, weight: 400 },
      { family: "ui", size: 12, weight: 550 }
    ];
    for (const font of states) {
      const style = vizTextStyle(font);
      for (const key of shorthands) expect(key in style, key).toBe(false);
      expect(style.fontKerning).toBe("none");
      expect(style.fontWeight).toBe(font.weight);
      expect(style.fontSize).toBe(`${font.size}px`);
    }
    // Between any two states only longhands change, and fontKerning is among the kept keys.
    const before = vizTextStyle(states[0]!);
    const after = vizTextStyle(states[3]!);
    expect(Object.keys(after).sort()).toEqual(Object.keys(before).sort());
    expect(vizTextStyle({ ...ui13, tracking: 0.06 }).letterSpacing).toBe("0.06em");
  });

  it("keeps kerning for the reading face and for sizes over 14 px", () => {
    expect(drawsUnkerned(ui13)).toBe(true);
    expect(drawsUnkerned({ family: "ui", size: 14, weight: 400 })).toBe(true);
    expect(vizTextStyle({ family: "ui", size: 16, weight: 550 }).fontKerning).toBe("normal");
    expect(vizTextStyle({ family: "reading", size: 13, weight: 400 }).fontKerning).toBe("normal");
  });

  it("gives a character no face holds an advance by its class in the table (M5)", () => {
    const ui12: VizFont = { family: "ui", size: 12, weight: 400 };
    expect(tableMeasure("会议笔记", ui12)).toBeCloseTo(48, 9);
    expect(tableMeasure("🔥", ui12)).toBeCloseTo(1.3 * 12, 9);
    expect(fallbackAdvanceEmFor(0x1f1e7)).toBe(1.3);
    expect(fallbackAdvanceEmFor(0x200d)).toBe(0);
    expect(fallbackAdvanceEmFor(0xfe0f)).toBe(0);
    expect(fallbackAdvanceEmFor("↗".codePointAt(0)!)).toBe(1.3);
    expect(fallbackAdvanceEmFor("⌘".codePointAt(0)!)).toBe(fallbackAdvanceEm);
  });
});

describe("the other-branch arrow's slot (round 6)", () => {
  const meta: VizFont = { family: "ui", size: 12, weight: 400 };
  /** A canvas that must never be asked. */
  const refuse: MeasureText = (text) => {
    throw new Error(`the canvas measured "${text}"`);
  };
  const measure = withArrowSlot(layoutMeasure(refuse));

  it("measures the arrow by the table wherever it stands, never on the canvas", () => {
    const arrow = tableMeasure(otherBranchArrow, meta);
    expect(arrow).toBeCloseTo(1.3 * 12, 9);
    expect(measure("↗", meta)).toBe(arrow);
    expect(measure("sugerida · ↗", meta)).toBeCloseTo(tableMeasure("sugerida · ", meta) + arrow, 9);
    expect(measure("↗ Ciência aberta", meta)).toBeCloseTo(
      tableMeasure("↗ ", meta) + tableMeasure("Ciência aberta", meta),
      9
    );
    expect(measure("a ↗ b ↗", meta)).toBeCloseTo(tableMeasure("a ↗ b ↗", meta), 9);
  });

  it("wraps a meta line with the arrow without asking the canvas", () => {
    const wrapped = wrapTextBalanced("sugerida · ↗ Ciência aberta e Dados FAIR", 70, {
      measure,
      font: meta,
      locale: "pt-BR",
      maxLines: 3
    });
    expect(wrapped.lines.length).toBeGreaterThan(1);
    expect(wrapped.lines.join(" ")).toContain("↗");
  });

  it("leaves a text with another unbundled character to the measure it wraps", () => {
    expect(() => measure("↗ 会议", meta)).toThrow(/canvas measured/u);
  });
});

describe("the layout measure: the committed table decides (round 5, A1)", () => {
  const ui12: VizFont = { family: "ui", size: 12, weight: 400 };
  /** A canvas whose widths are 3 % off the table's, and counts its calls. */
  const offCanvas = () => {
    const seen: string[] = [];
    const measure: MeasureText = (text, font) => {
      seen.push(text);
      return tableMeasure(text, font) * 1.03;
    };
    return { measure, seen };
  };

  it("measures a bundled text by the table, whatever the canvas says", () => {
    const { measure: canvas, seen } = offCanvas();
    const layout = layoutMeasure(canvas);
    for (const text of ["Ebbinghaus reaprendeu", "Łódź · Δ Ж ạ", "confiança média"]) {
      expect(isBundledText(text, ui12), text).toBe(true);
      expect(layout(text, ui12)).toBe(tableMeasure(text, ui12));
    }
    expect(seen).toEqual([]);
  });

  it("measures a text with a character no bundled face holds on the canvas, and only that one", () => {
    const { measure: canvas, seen } = offCanvas();
    const layout = layoutMeasure(canvas);
    expect(isBundledText("会议 notes", ui12)).toBe(false);
    expect(layout("会议 notes", ui12)).toBeCloseTo(tableMeasure("会议 notes", ui12) * 1.03, 9);
    expect(seen).toEqual(["会议 notes"]);
    // With no canvas the table's advance by class answers.
    expect(layoutMeasure(null)("会议 notes", ui12)).toBe(tableMeasure("会议 notes", ui12));
  });

  it("loads every declared subset before the canvas measures (the probe compares like with like)", () => {
    // latin, latin-ext, cyrillic-ext, cyrillic, greek, greek-ext, vietnamese: one each.
    expect([...preloadText].map((ch) => ch.codePointAt(0))).toEqual([
      0x41, 0x61, 0x100, 0x462, 0x416, 0x394, 0x1f00, 0x1ea1
    ]);
    for (const ch of preloadText) expect(hasGlyph("ui", ch.codePointAt(0)!), ch).toBe(true);
  });

  it("measures text in NFC, and holds the latin-ext letters the app draws (S8)", () => {
    const nfd = "Reflexão memória ação".normalize("NFD");
    expect(tableMeasure(nfd, ui13)).toBeCloseTo(tableMeasure(nfd.normalize("NFC"), ui13), 9);
    for (const ch of "ŁřőșĞ") expect(hasGlyph("ui", ch.codePointAt(0)!), ch).toBe(true);
    expect(tableMeasure("Łódź", ui13)).toBeLessThan(tableMeasure("Lodz", ui13) + 2);
  });
});
