import { describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import { sertoesAiReading, sertoesStructure } from "./screen-fixtures";
import { setSkipped, type Division } from "./structure-model";
import {
  compareReadings,
  comparisonSentence,
  failureKeys,
  fixOf,
  formatTokens,
  promptsAddress,
  readByAi,
  roundUpTokens,
  structureReaderAddress,
  unavailableKeys,
  unitKindOf
} from "./structure-reading";
import { unitKey } from "./StructureEditor";

const en = createTranslator("en");
const pt = createTranslator("pt-BR");
const auto = sertoesStructure.divisions;
const ai = sertoesAiReading().divisions;
const unit =
  (t: typeof en, divisions: { auto: Division[]; ai: Division[] }) =>
  (reading: "auto" | "ai", count: number) =>
    t(unitKey(unitKindOf(divisions[reading]), count));

describe("what the two readings share", () => {
  it("counts the units each makes and the starts they share", () => {
    expect(compareReadings(auto, ai)).toEqual({
      autoCount: 10,
      aiCount: 11,
      shared: 10,
      sameStarts: false,
      identical: false
    });
  });

  it("calls two readings identical only with the same units, starts and titles", () => {
    expect(compareReadings(auto, auto)).toMatchObject({ sameStarts: true, identical: true });
    const renamed = auto.map((item) =>
      item.title === "Capítulo II" ? { ...item, title: "Capítulo II — O clima" } : item
    );
    expect(compareReadings(auto, renamed)).toMatchObject({ sameStarts: true, identical: false });
    // A unit skipped in one reading is a difference, not a sameness.
    const skipped = setSkipped(auto, auto.find((item) => item.title === "Capítulo III")!.id, true);
    expect(compareReadings(auto, skipped)).toMatchObject({
      autoCount: 10,
      aiCount: 9,
      shared: 9,
      sameStarts: false
    });
  });

  it("compares by where a unit starts, never by its id", () => {
    // The AI's divisions have ids of their own; every automatic start but the split pair's is there.
    expect(new Set(ai.map((item) => item.id)).size).toBe(ai.length);
    expect(ai.some((item) => auto.some((other) => other.id === item.id))).toBe(false);
    expect(compareReadings(auto, ai).shared).toBe(10);
  });

  it("says it in one sentence, in each reading's own word", () => {
    const words = unit(en, { auto, ai });
    expect(comparisonSentence(en, compareReadings(auto, ai), "automatic", words)).toBe(
      "The automatic reading has 10 chapters; the AI’s, 11 chapters. 10 divisions start at the same place in both."
    );
    expect(
      comparisonSentence(
        pt,
        compareReadings(auto, ai),
        pt("import.structureEditor.aiReading.nameCurrent"),
        unit(pt, { auto, ai })
      )
    ).toBe(
      "A leitura atual tem 10 capítulos; a da IA, 11 capítulos. 10 divisões começam no mesmo ponto nas duas."
    );
    expect(comparisonSentence(en, compareReadings(auto, auto), "automatic", words)).toBe(
      "The AI divided the document at the same places, with the same titles (10 chapters): the automatic reading stays, with nothing to choose."
    );
    const renamed = auto.map((item) =>
      item.title === "Capítulo II" ? { ...item, title: "Capítulo 2" } : item
    );
    expect(comparisonSentence(en, compareReadings(auto, renamed), "automatic", words)).toBe(
      "Both readings divide the document at the same places (10 chapters); only some titles differ."
    );
    const none = ai.map((item) => ({ ...item, markdownStart: (item.markdownStart ?? 0) + 1 }));
    expect(comparisonSentence(en, compareReadings(auto, none), "automatic", words)).toContain(
      "No division starts at the same place in both."
    );
    const one = ai.map((item) =>
      item.title === "Preliminares"
        ? item
        : { ...item, markdownStart: (item.markdownStart ?? 0) + 1 }
    );
    expect(comparisonSentence(en, compareReadings(auto, one), "automatic", words)).toContain(
      "1 division starts at the same place in both."
    );
  });

  it("knows a reading the model made", () => {
    expect(readByAi(ai)).toBe(true);
    expect(readByAi(auto)).toBe(false);
  });
});

describe("the words of each reason", () => {
  it("hides the offer only for a kind it does not read, and says every other reason", () => {
    expect(unavailableKeys.unsupported_kind).toBeNull();
    expect(failureKeys.cancelled).toBeNull();
    for (const [reason, key] of Object.entries(failureKeys))
      if (reason !== "cancelled") expect(key, reason).not.toBeNull();
  });

  it("points at the Settings entry that fixes a reason, where there is one", () => {
    expect(fixOf("no_writer")).toEqual({
      address: structureReaderAddress,
      label: "import.structureEditor.aiReading.openReader"
    });
    expect(structureReaderAddress).toBe("memora://settings/ai#ai.route.structure");
    expect(fixOf("prompt_invalid")?.address).toBe(promptsAddress);
    expect(fixOf("oversized")).toBeNull();
    expect(fixOf("call_failed")).toBeNull();
  });
});

describe("the size, in a readable rounded form", () => {
  it("rounds a planning bound up to two figures, so “about” never reads low", () => {
    expect(roundUpTokens(12_400)).toBe(13_000);
    expect(roundUpTokens(9_400)).toBe(9_400);
    expect(roundUpTokens(9_401)).toBe(9_500);
    expect(roundUpTokens(123_456)).toBe(130_000);
    expect(roundUpTokens(42)).toBe(50);
    expect(formatTokens("en", 12_400)).toBe("13K");
    expect(formatTokens("pt-BR", 12_400)).toBe("13 mil");
  });
});
