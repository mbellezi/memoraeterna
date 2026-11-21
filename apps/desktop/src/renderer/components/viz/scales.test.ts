import { describe, expect, it } from "vitest";
import { createTranslator, supportedLanguageCodes } from "@app/i18n";

import { graphStanceTokenNames } from "../graph/graph-tokens";
import {
  allKinds,
  band,
  cell,
  delta,
  flow,
  kind,
  kindOrder,
  kindPhrase,
  kindWord,
  leaderToken,
  loss,
  seq,
  seqStepOf
} from "./scales";

describe("kind: a relation kind is a token, a glyph and a word", () => {
  it("maps each of the six kinds to its --stance-* token, its own glyph and its noun keys", () => {
    expect([...kindOrder].sort()).toEqual([...allKinds].sort());
    for (const k of allKinds) {
      const scale = kind(k);
      expect(scale.token).toBe(graphStanceTokenNames[k]);
      expect(scale.token).toMatch(/^--stance-/u);
      expect(scale.color).toBe(`var(${scale.token})`);
      expect(scale.glyph).toBe(k);
      expect(scale.order).toBe(kindOrder.indexOf(k));
    }
    expect(new Set(allKinds.map((k) => kind(k).token)).size).toBe(6);
  });

  it("orders the sectors clockwise from 12 o'clock as the dial draws them", () => {
    expect(kindOrder).toEqual([
      "supports",
      "extends",
      "example_of",
      "depends_on",
      "related",
      "contradicts"
    ]);
  });

  it("has the kind's noun, singular and plural, in all five languages", () => {
    for (const locale of supportedLanguageCodes) {
      const t = createTranslator(locale, { missingKeyBehavior: "throw" });
      for (const k of allKinds) {
        const one = kindWord(t, k, 1);
        const many = kindWord(t, k, 2);
        expect(one.length, `${locale} ${k}`).toBeGreaterThan(0);
        expect(many.length).toBeGreaterThan(0);
      }
    }
    const pt = createTranslator("pt-BR");
    expect(kindWord(pt, "supports", 1)).toBe("apoio");
    expect(kindWord(pt, "supports", 2)).toBe("apoios");
    expect(kindWord(pt, "supports", 0)).toBe("apoios");
    expect(kindWord(pt, "contradicts", 2)).toBe("contradições");
    expect(kindWord(createTranslator("en"), "depends_on", 2)).toBe("dependencies");
  });
});

describe("ordered scales", () => {
  it("seq names the ramp's five steps and clamps outside them", () => {
    expect([1, 2, 3, 4, 5].map(seq)).toEqual([
      "--viz-seq-1",
      "--viz-seq-2",
      "--viz-seq-3",
      "--viz-seq-4",
      "--viz-seq-5"
    ]);
    expect(seq(0)).toBe("--viz-seq-1");
    expect(seq(9)).toBe("--viz-seq-5");
    expect(seqStepOf(0, 10)).toBe(1);
    expect(seqStepOf(10, 10)).toBe(5);
    expect(seqStepOf(3, 10)).toBe(2);
    expect(seqStepOf(5, 0)).toBe(1);
  });

  it("cell names the Árvore's three steps", () => {
    expect([cell(0), cell(1), cell(2)]).toEqual(["--viz-cell-0", "--viz-cell-1", "--viz-cell-2"]);
  });

  it("delta prints its sign (a true minus), gains on the ramp, losses on the loss pair, zero without a bar", () => {
    expect(delta(3, { locale: "en" })).toEqual({
      sign: 1,
      text: "+3",
      token: "--viz-seq-4",
      length: 12
    });
    expect(delta(-2, { locale: "en" })).toEqual({
      sign: -1,
      text: "−2",
      token: "--viz-loss-2",
      length: 8
    });
    expect(delta(0, { locale: "en" })).toEqual({ sign: 0, text: "0", token: null, length: 0 });
    expect(delta(1200, { locale: "pt-BR", pxPerUnit: 0.1 }).text).toBe("+1.200");
    expect(delta(-1200, { locale: "en" }).text).toBe("−1,200");
  });

  it("names the other tokens later charts need, by name only (N5)", () => {
    expect([band(1), band(2), leaderToken, flow("stay"), flow("moved"), loss(1), loss(2)]).toEqual([
      "--viz-band-1",
      "--viz-band-2",
      "--viz-leader",
      "--viz-flow-stay",
      "--viz-seq-3",
      "--viz-loss-1",
      "--viz-loss-2"
    ]);
  });
});

describe("kind phrases: a kind as a relation to the note at the centre (D-V12)", () => {
  it("reads the record's forms in Brazilian Portuguese", () => {
    const pt = createTranslator("pt-BR", { missingKeyBehavior: "throw" });
    const nb = " ";
    expect(kindPhrase(pt, "supports", 4, "header")).toBe(`apoiam esta nota ·${nb}4`);
    expect(kindPhrase(pt, "supports", 1, "header")).toBe(`apoia esta nota ·${nb}1`);
    expect(kindPhrase(pt, "example_of", 4, "header")).toBe(`são exemplos desta nota ·${nb}4`);
    expect(kindPhrase(pt, "depends_on", 2, "header")).toBe(`esta nota depende de${nb}2`);
    expect(kindPhrase(pt, "supports", 1, "readout")).toBe("apoia esta nota");
    expect(kindPhrase(pt, "depends_on", 1, "readout")).toBe("esta nota depende desta");
    expect(kindPhrase(pt, "supports", 4, "chip")).toBe(`4${nb}apoiam`);
    expect(kindPhrase(pt, "example_of", 1, "chip")).toBe(`1${nb}é exemplo`);
    expect(kindPhrase(pt, "depends_on", 2, "chip")).toBe(`depende de${nb}2`);
  });

  it("has every form of every kind in each language, with its count", () => {
    for (const locale of supportedLanguageCodes) {
      const t = createTranslator(locale, { missingKeyBehavior: "throw" });
      for (const k of allKinds)
        for (const count of [1, 2, 40]) {
          expect(kindPhrase(t, k, count, "header"), `${locale} ${k}`).toContain(String(count));
          expect(kindPhrase(t, k, count, "chip")).toContain(String(count));
          expect(kindPhrase(t, k, count, "readout").length).toBeGreaterThan(0);
        }
    }
  });
});
