import { describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import { sertoesAiReading, sertoesAiReadingSeveral, sertoesStructure } from "./screen-fixtures";
import { setSkipped, type Division } from "./structure-model";
import {
  compareReadings,
  comparisonSentence,
  failureKeys,
  fixOf,
  formatTokens,
  promptsAddress,
  readByAi,
  readingDifferences,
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

const words = (t: typeof en, list: { auto: Division[]; ai: Division[] }) => ({
  name: t("import.structureEditor.aiReading.tabAuto"),
  inline: t("import.structureEditor.aiReading.nameAuto"),
  unit: unit(t, list)
});
const idOf = (list: readonly Division[], title: string) =>
  list.find((item) => item.title === title)!.id;

describe("what the two readings share", () => {
  it("counts the units each makes and whether they start and are named alike", () => {
    expect(compareReadings(auto, ai)).toEqual({
      autoCount: 10,
      aiCount: 11,
      sameStarts: false,
      identical: false
    });
    expect(compareReadings(auto, auto)).toMatchObject({ sameStarts: true, identical: true });
    const renamed = auto.map((item) =>
      item.title === "Capítulo II" ? { ...item, title: "Capítulo II — O clima" } : item
    );
    expect(compareReadings(auto, renamed)).toMatchObject({ sameStarts: true, identical: false });
    // A unit skipped in one reading is a difference, not a sameness.
    const skipped = setSkipped(auto, idOf(auto, "Capítulo III"), true);
    expect(compareReadings(auto, skipped)).toMatchObject({ aiCount: 9, sameStarts: false });
  });

  it("knows a reading the model made", () => {
    expect(readByAi(ai)).toBe(true);
    expect(readByAi(auto)).toBe(false);
  });
});

describe("where the two readings differ", () => {
  it("tags each side of a split and counts it as one point, by start, never by id", () => {
    expect(ai.some((item) => auto.some((other) => other.id === item.id))).toBe(false);
    const differences = readingDifferences(auto, ai);
    expect(differences.tags.ai).toEqual(
      new Map([
        [idOf(ai, "Capítulo IV"), "title"],
        [idOf(ai, "Capítulo V — A seca"), "onlyAi"]
      ])
    );
    expect(differences.tags.auto).toEqual(new Map([[idOf(auto, "Capítulos IV e V"), "title"]]));
    expect(differences.points).toEqual([
      { auto: idOf(auto, "Capítulos IV e V"), ai: idOf(ai, "Capítulo IV") }
    ]);
    expect(differences.single).toEqual({ kind: "split", title: "Capítulos IV e V", page: 79 });
  });

  it("follows each reading as it is edited: a tag goes when an edit removes its difference", () => {
    // The person renames the automatic pair as the AI's first half: one tag fewer on each side.
    const renamed = auto.map((item) =>
      item.title === "Capítulos IV e V" ? { ...item, title: "Capítulo IV" } : item
    );
    const differences = readingDifferences(renamed, ai);
    expect([...differences.tags.auto]).toEqual([]);
    expect([...differences.tags.ai]).toEqual([[idOf(ai, "Capítulo V — A seca"), "onlyAi"]]);
    expect(differences.points).toHaveLength(1);
    // …and the AI's tab joins its two halves back: nothing differs.
    expect(readingDifferences(auto, auto).points).toEqual([]);
  });

  it("names a join, a title, an addition and a unit left out when it is the only point", () => {
    const several = sertoesAiReadingSeveral().divisions;
    const differences = readingDifferences(auto, several);
    expect(differences.points).toHaveLength(4);
    expect(differences.single).toBeNull();
    expect(differences.tags.auto.get(idOf(auto, "Nota preliminar"))).toBe("onlyAuto");
    expect(differences.tags.auto.get(idOf(auto, "Antônio Conselheiro"))).toBe("onlyAuto");
    expect(differences.tags.auto.get(idOf(auto, "Preliminares"))).toBe("title");
    // One point at a time.
    const only = (keep: (item: Division) => Division | null) =>
      readingDifferences(
        auto,
        auto.flatMap((item) => {
          const kept = keep(item);
          return kept ? [kept] : [];
        })
      ).single;
    expect(only((item) => (item.title === "Nota preliminar" ? null : item))).toEqual({
      kind: "left",
      title: "Nota preliminar"
    });
    expect(
      only((item) =>
        item.title === "Preliminares" ? { ...item, title: "Capítulo I — Preliminares" } : item
      )
    ).toEqual({ kind: "retitled", auto: "Preliminares", ai: "Capítulo I — Preliminares" });
    expect(only((item) => (item.title === "Antônio Conselheiro" ? null : item))).toEqual({
      kind: "join",
      first: "O sertanejo",
      second: "Antônio Conselheiro"
    });
    const added = readingDifferences(
      auto.filter((item) => item.title !== "Nota preliminar"),
      auto
    ).single;
    expect(added).toEqual({ kind: "added", title: "Nota preliminar", page: 7 });
  });

  it("says the difference in one sentence, or how many points differ", () => {
    expect(comparisonSentence(pt, auto, ai, words(pt, { auto, ai }))).toBe(
      "Automática: 10 capítulos. IA: 11. A IA separa “Capítulos IV e V” em dois (p. 79)."
    );
    expect(comparisonSentence(en, auto, ai, words(en, { auto, ai }))).toBe(
      "Automatic: 10 chapters. AI: 11. The AI splits “Capítulos IV e V” in two (p. 79)."
    );
    const several = sertoesAiReadingSeveral().divisions;
    expect(comparisonSentence(pt, auto, several, words(pt, { auto, ai: several }))).toBe(
      "Automática: 10 capítulos. IA: 9. Diferem em 4 pontos."
    );
    expect(comparisonSentence(pt, auto, auto, words(pt, { auto, ai: auto }))).toBe(
      "A IA chegou à mesma divisão: 10 capítulos, nos mesmos pontos e com os mesmos títulos. Segue a leitura automática."
    );
    const renamed = auto.map((item) =>
      item.title === "Capítulo II" || item.title === "Capítulo III"
        ? { ...item, title: `${item.title} — novo` }
        : item
    );
    expect(comparisonSentence(pt, auto, renamed, words(pt, { auto, ai: renamed }))).toBe(
      "As duas dividem nos mesmos pontos (10 capítulos); só alguns títulos mudam."
    );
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
    expect(failureKeys.oversized).toBe("import.structureEditor.aiReading.failed.oversized");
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
