import { describe, expect, it } from "vitest";
import { createTranslator, supportedLanguageCodes } from "@app/i18n";

import {
  countPhrase,
  formatCount,
  joinPhrases,
  pluralize,
  sentenceCase,
  vizHeadlineTemplates,
  type PluralTemplate,
  type VizCountName
} from "./headline";

const numbers = [0, 1, 2, 40] as const;
const names = Object.keys(vizHeadlineTemplates) as VizCountName[];

describe("headline templates: each on 0, 1, 2 and 40 in each language (A9)", () => {
  for (const locale of supportedLanguageCodes)
    it(`fills every template in ${locale}`, () => {
      const t = createTranslator(locale, { missingKeyBehavior: "throw" });
      for (const name of names)
        for (const count of numbers) {
          const text = countPhrase(t, name, count);
          expect(text).not.toMatch(/\{|\}|\[\[missing/u);
          const zero = (vizHeadlineTemplates[name] as PluralTemplate).zero;
          if (count === 0 && zero !== undefined) continue;
          expect(text, `${locale} ${name} ${count}`).toContain(formatCount(locale, count));
        }
      // Zero never reads as invalid copy: no "e mais 0", no "+0 em 7 dias".
      expect(countPhrase(t, "andMore", 0)).toBe("");
      expect(countPhrase(t, "newThisWeek", 0)).not.toMatch(/(^|\s)\+?0(\s|$)/u);
      expect(countPhrase(t, "newThisWeek", 0).length).toBeGreaterThan(0);
    });

  it("chooses the singular for one and the plural for the rest, with Brazilian Portuguese's plural zero", () => {
    const pt = createTranslator("pt-BR");
    expect(numbers.map((count) => countPhrase(pt, "notes", count))).toEqual([
      "0 notas",
      "1 nota",
      "2 notas",
      "40 notas"
    ]);
    expect(countPhrase(pt, "connections", 1)).toBe("1 conexão");
    expect(countPhrase(pt, "suggestions", 40)).toBe("40 sugestões");
    expect(countPhrase(pt, "andMore", 3)).toBe("e mais 3");
    expect(countPhrase(pt, "newThisWeek", 25)).toBe("+25 em 7 dias");
    const en = createTranslator("en");
    expect(numbers.map((count) => countPhrase(en, "topics", count))).toEqual([
      "0 topics",
      "1 topic",
      "2 topics",
      "40 topics"
    ]);
    // French keeps "0 note" (CLDR: 0 and 1 are "one").
    expect(countPhrase(createTranslator("fr"), "notes", 0)).toBe("0 note");
    expect(countPhrase(createTranslator("es"), "subtopics", 2)).toBe("2 subtemas");
    expect(countPhrase(createTranslator("it"), "notes", 2)).toBe("2 note");
  });

  it("writes numbers in the language's digits", () => {
    // French groups with a narrow no-break space the bundled faces lack: it becomes U+00A0.
    expect(formatCount("fr", 3000)).toBe("3 000");
    expect(countPhrase(createTranslator("pt-BR"), "notes", 3000)).toBe("3.000 notas");
    expect(countPhrase(createTranslator("en"), "notes", 3000)).toBe("3,000 notes");
  });

  it("fills a chart's own template by its governing count, numbers formatted", () => {
    const pt = createTranslator("pt-BR");
    const template = { one: "viz.sample.headlineOne", other: "viz.sample.headlineOther" } as const;
    const fill = (suggestions: number, connections: number) =>
      pluralize(pt, template, suggestions, {
        suggestions: countPhrase(pt, "suggestions", suggestions),
        connections: countPhrase(pt, "connections", connections)
      });
    expect(fill(1, 11)).toBe("1 sugestão aguarda decisão entre 11 conexões");
    expect(fill(3, 11)).toBe("3 sugestões aguardam decisão entre 11 conexões");
    expect(fill(0, 1)).toBe("0 sugestões aguardam decisão entre 1 conexão");
  });

  it("joins phrases and capitalises a sentence the language's way", () => {
    expect(
      joinPhrases("pt-BR", ["apoiada por 3 notas", "", "contradita por 1", "ligada a 1 outro ramo"])
    ).toBe("apoiada por 3 notas, contradita por 1 e ligada a 1 outro ramo");
    expect(joinPhrases("en", ["a", "b"])).toBe("a and b");
    expect(joinPhrases("pt-BR", ["só uma"])).toBe("só uma");
    expect(sentenceCase("é exemplo desta nota", "pt-BR")).toBe("É exemplo desta nota");
    expect(sentenceCase("", "pt-BR")).toBe("");
  });
});
