import { describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import {
  sertoesAiReading,
  sertoesAiReadingOf,
  sertoesAiReadingSeveral,
  sertoesStructure
} from "./screen-fixtures";
import { setSkipped, type Division } from "./structure-model";
import {
  compareReadings,
  differenceLine,
  differencesInside,
  differenceStops,
  failureKeys,
  fixOf,
  formatTokens,
  identicalSentence,
  pointSentence,
  promptsAddress,
  readByAi,
  readingDifferences,
  roundUpTokens,
  structureReaderAddress,
  unavailableKeys,
  unitFamilyOf,
  unitKindOf,
  type DifferenceKind,
  type RowTagKind
} from "./structure-reading";
import { unitKey } from "./StructureEditor";

const en = createTranslator("en");
const pt = createTranslator("pt-BR");
const auto = sertoesStructure.divisions;
const ai = sertoesAiReading().divisions;
const words = (t: typeof en) => ({
  inline: t("import.structureEditor.aiReading.nameAuto"),
  family: unitFamilyOf(unitKindOf(auto))
});
const line = (t: typeof en, other: readonly Division[]) =>
  differenceLine(t, readingDifferences(auto, other), words(t));
const idOf = (list: readonly Division[], title: string) =>
  list.find((item) => item.title === title)!.id;
const kinds = (map: ReadonlyMap<string, { kind: RowTagKind }>) =>
  [...new Set([...map.values()].map((tag) => tag.kind))].sort();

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
    // Only the parts differ: not identical (both tabs stay).
    const parts = sertoesAiReadingOf("parts").divisions;
    expect(compareReadings(auto, parts)).toMatchObject({ identical: false, sameStarts: true });
  });

  it("knows a reading the model made", () => {
    expect(readByAi(ai)).toBe(true);
    expect(readByAi(auto)).toBe(false);
  });
});

describe("where the two readings differ", () => {
  it("tags every row of a split by what happened to it, as one point, never by id", () => {
    expect(ai.some((item) => auto.some((other) => other.id === item.id))).toBe(false);
    const differences = readingDifferences(auto, ai);
    expect(differences.tags.auto).toEqual(
      new Map([[idOf(auto, "Capítulos IV e V"), { kind: "aiSplits" }]])
    );
    // Both halves are parts of the automatic unit, the one that kept its start included.
    expect(differences.tags.ai).toEqual(
      new Map([
        [idOf(ai, "Capítulo IV"), { kind: "partOf", title: "Capítulos IV e V" }],
        [idOf(ai, "Capítulo V — A seca"), { kind: "partOf", title: "Capítulos IV e V" }]
      ])
    );
    expect(differences.points).toEqual([
      {
        kind: "split",
        auto: idOf(auto, "Capítulos IV e V"),
        ai: idOf(ai, "Capítulo IV"),
        rows: {
          auto: [idOf(auto, "Capítulos IV e V")],
          ai: [idOf(ai, "Capítulo IV"), idOf(ai, "Capítulo V — A seca")]
        },
        at: expect.any(Number),
        said: {
          kind: "split",
          title: "Capítulos IV e V",
          page: 79,
          parts: 2,
          into: ["Capítulo IV", "Capítulo V — A seca"]
        }
      }
    ]);
    expect(differences.single).toEqual({
      kind: "split",
      title: "Capítulos IV e V",
      page: 79,
      parts: 2,
      into: ["Capítulo IV", "Capítulo V — A seca"]
    });
  });

  it("follows each reading as it is edited: the point goes when an edit removes it", () => {
    // Renaming the automatic pair does not undo the split: the point and its tags stay.
    const renamed = auto.map((item) =>
      item.title === "Capítulos IV e V" ? { ...item, title: "Capítulo IV" } : item
    );
    const differences = readingDifferences(renamed, ai);
    expect(kinds(differences.tags.auto)).toEqual(["aiSplits"]);
    expect(differences.points).toHaveLength(1);
    // …and the AI's tab joins its two halves back: nothing differs.
    expect(readingDifferences(auto, auto).points).toEqual([]);
  });

  // For each kind of point: the sentence names that kind, and the tags on every row of it agree.
  const cases: Array<{
    kind: DifferenceKind;
    other: Division[];
    auto: RowTagKind[];
    ai: RowTagKind[];
    pt: string;
  }> = [
    {
      kind: "split",
      other: ai,
      auto: ["aiSplits"],
      ai: ["partOf"],
      pt: "A IA divide “Capítulos IV e V” na p. 79, em “Capítulo IV” e “Capítulo V — A seca”."
    },
    {
      kind: "join",
      other: sertoesAiReadingOf("merge").divisions,
      auto: ["aiJoins"],
      ai: ["joins"],
      pt: "A IA junta “O sertanejo” e “Antônio Conselheiro” em “O sertanejo e o Conselheiro”."
    },
    {
      kind: "retitled",
      other: sertoesAiReadingOf("retitle").divisions,
      auto: ["aiRetitles"],
      ai: ["retitled"],
      pt: "A IA chama “Preliminares” de “Capítulo I — Preliminares”."
    },
    {
      kind: "otherStart",
      other: sertoesAiReadingOf("otherStart").divisions,
      auto: ["aiStartsElsewhere"],
      ai: ["startsElsewhere"],
      pt: "A IA começa “Capítulo III” na p. 44, não na 43."
    },
    {
      kind: "aiSkips",
      other: sertoesAiReadingOf("skip").divisions,
      auto: ["aiSkips"],
      ai: ["importedFirst"],
      pt: "A IA pula “Nota preliminar”."
    },
    {
      kind: "left",
      other: auto.filter((item) => item.title !== "Nota preliminar"),
      auto: ["onlyFirst"],
      ai: [],
      pt: "A IA deixa “Nota preliminar” de fora."
    },
    {
      kind: "moved",
      other: sertoesAiReadingOf("parts").divisions,
      auto: ["aiMoves"],
      ai: ["moved"],
      pt: "A IA agrupa os capítulos em outras partes; os capítulos são os mesmos."
    }
  ];
  for (const example of cases)
    it(`agrees on a ${example.kind}: the sentence's kind and every tag of the point`, () => {
      const differences = readingDifferences(auto, example.other);
      expect(differences.points.map((point) => point.kind)).toEqual([example.kind]);
      if (example.kind === "moved") expect(differences.hierarchyOnly).toBe(true);
      else expect(differences.single?.kind).toBe(example.kind);
      expect(kinds(differences.tags.auto)).toEqual(example.auto);
      expect(kinds(differences.tags.ai)).toEqual(example.ai);
      // Every row the point lands on carries a tag, in each tab that has one.
      const [point] = differences.points;
      for (const key of ["auto", "ai"] as const)
        for (const id of point![key] ? [point![key]!, ...point!.rows[key]] : [])
          expect(differences.tags[key].has(id), `${key} ${id}`).toBe(true);
      expect(differenceLine(pt, differences, words(pt))).toBe(example.pt);
    });

  it("names an addition, and an AI unit the first reading skips", () => {
    const added = readingDifferences(
      auto.filter((item) => item.title !== "Nota preliminar"),
      auto
    );
    expect(added.single).toEqual({ kind: "added", title: "Nota preliminar", page: 7 });
    expect(kinds(added.tags.ai)).toEqual(["onlyAi"]);
    const skippedHere = setSkipped(auto, idOf(auto, "Nota preliminar"), true);
    const included = readingDifferences(skippedHere, auto);
    expect(included.single).toEqual({ kind: "aiIncludes", title: "Nota preliminar" });
    expect(kinds(included.tags.auto)).toEqual(["aiIncludes"]);
    expect(kinds(included.tags.ai)).toEqual(["skippedFirst"]);
  });

  it("finds the four points of a reading that differs in several ways, each tagged by its kind", () => {
    const several = sertoesAiReadingSeveral().divisions;
    const differences = readingDifferences(auto, several);
    expect(differences.points.map((point) => point.kind)).toEqual([
      "left",
      "retitled",
      "split",
      "join"
    ]);
    expect(differences.single).toBeNull();
    expect(differences.tags.auto.get(idOf(auto, "Nota preliminar"))).toEqual({
      kind: "onlyFirst"
    });
    expect(differences.tags.auto.get(idOf(auto, "Antônio Conselheiro"))).toEqual({
      kind: "aiJoins"
    });
    expect(differences.tags.auto.get(idOf(auto, "O sertanejo"))).toEqual({ kind: "aiJoins" });
    expect(differences.tags.ai.get(idOf(several, "O sertanejo e o Conselheiro"))).toEqual({
      kind: "joins",
      count: 2
    });
    expect(differences.tags.auto.get(idOf(auto, "Preliminares"))).toEqual({
      kind: "aiRetitles",
      other: "Capítulo I — Preliminares"
    });
    // The join's point holds both automatic rows: "Próxima diferença" marks them together.
    expect(differences.points[3]!.rows.auto).toEqual([
      idOf(auto, "O sertanejo"),
      idOf(auto, "Antônio Conselheiro")
    ]);
  });

  it("tags units moved to another part even when another difference exists (M1)", () => {
    const both = sertoesAiReadingOf("partsSplit").divisions;
    const differences = readingDifferences(auto, both);
    // The split, and the run of chapters the AI puts under "A terra": two points, in order.
    expect(differences.points.map((point) => point.kind)).toEqual(["split", "moved"]);
    expect(differences.hierarchyOnly).toBe(false);
    expect(differences.single).toBeNull();
    expect(differences.tags.auto.get(idOf(auto, "O sertanejo"))).toEqual({ kind: "aiMoves" });
    expect(differences.tags.auto.get(idOf(auto, "Antônio Conselheiro"))).toEqual({
      kind: "aiMoves"
    });
    expect(differences.tags.ai.get(idOf(both, "O sertanejo"))).toEqual({ kind: "moved" });
    expect(differences.points[1]!.rows.auto).toEqual([
      idOf(auto, "O sertanejo"),
      idOf(auto, "Antônio Conselheiro")
    ]);
    // Counted in the sentence, and said in words at its step.
    expect(differenceLine(pt, differences, words(pt))).toBe("As leituras diferem em 2 pontos.");
    expect(pointSentence(pt, differences.points[1]!.said, words(pt))).toBe(
      "A IA põe 2 capítulos em outra parte, a partir de “O sertanejo”."
    );
    // The split's own units are not also counted as moved.
    expect(differences.tags.ai.get(idOf(both, "Capítulo IV"))?.kind).toBe("partOf");
  });

  it("says a parts-only change in the unit's own words, never a broken agreement (S6)", () => {
    const parts = readingDifferences(auto, sertoesAiReadingOf("parts").divisions);
    expect(differenceLine(pt, parts, { inline: "automática", family: "section" })).toBe(
      "A IA agrupa as seções em outras partes; as seções são as mesmas."
    );
    expect(differenceLine(en, parts, { inline: "automatic", family: "chapter" })).toBe(
      "The AI groups the chapters into other parts; the chapters are the same."
    );
  });

  it("walks every point in a tab, landing where its text is, and counts per tab when it cannot (S2)", () => {
    const several = sertoesAiReadingSeveral().divisions;
    const { points } = readingDifferences(auto, several);
    // The first tab has a row for each of the four points.
    const first = differenceStops(points, auto, "auto");
    expect(first.tabOnly).toBe(false);
    expect(first.stops).toHaveLength(4);
    // "Nota preliminar" is only in the first reading, before every unit of the AI's: no AI row
    // holds its text, so the AI tab walks the other three and says so.
    const aiWalk = differenceStops(points, several, "ai");
    expect(aiWalk.tabOnly).toBe(true);
    expect(aiWalk.stops.map((stop) => stop.point.kind)).toEqual(["retitled", "split", "join"]);
    // A point with no row in the tab, inside one of its units, lands on that unit.
    const third = auto.find((item) => item.title === "Capítulo III")!;
    const lone = {
      kind: "left" as const,
      auto: "elsewhere",
      ai: null,
      rows: { auto: ["elsewhere"], ai: [] },
      at: third.markdownStart! + 10,
      said: { kind: "left" as const, title: "Elsewhere" }
    };
    const held = differenceStops([lone], auto, "ai");
    expect(held.tabOnly).toBe(false);
    expect(held.stops[0]!.land).toBe(third.id);
    expect(held.stops[0]!.rows).toEqual([third.id]);
  });

  it("counts the differences each part holds (S3)", () => {
    const several = sertoesAiReadingSeveral().divisions;
    const { points } = readingDifferences(auto, several);
    const inside = differencesInside(differenceStops(points, auto, "auto").stops, auto);
    expect(inside.get(idOf(auto, "A terra"))).toBe(2);
    expect(inside.get(idOf(auto, "O homem"))).toBe(1);
  });

  it("says where they differ without the counts the tabs show", () => {
    expect(line(en, ai)).toBe(
      "The AI splits “Capítulos IV e V” at p. 79, into “Capítulo IV” and “Capítulo V — A seca”."
    );
    expect(line(pt, sertoesAiReadingSeveral().divisions)).toBe("As leituras diferem em 4 pontos.");
    const renamed = auto.map((item) =>
      item.title === "Capítulo II" || item.title === "Capítulo III"
        ? { ...item, title: `${item.title} — novo` }
        : item
    );
    expect(line(pt, renamed)).toBe("As leituras dividem nos mesmos pontos; 2 títulos mudam.");
    expect(
      identicalSentence(pt, auto, {
        inline: words(pt).inline,
        unit: (count) => pt(unitKey(unitKindOf(auto), count))
      })
    ).toBe(
      "A IA chegou à mesma divisão: 10 capítulos, nos mesmos pontos e com os mesmos títulos. Fica a leitura automática."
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
