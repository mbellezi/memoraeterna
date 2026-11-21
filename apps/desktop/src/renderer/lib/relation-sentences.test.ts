import { describe, expect, it } from "vitest";
import { createTranslator, supportedLanguageCodes } from "@app/i18n";

import { relationTypeView } from "./relation-stance";

// Gate U2, sixth reading: the card's direction choices were composed at run time ("Esta nota é um
// exemplo de a outra nota", "depende de esta nota"). Each direction is now one whole sentence per
// language, with its contractions; these are the pt-BR sentences, exactly.

const pt = createTranslator("pt-BR");
const say = (type: string) => {
  const { sentences } = relationTypeView(type);
  return {
    thisToOther: sentences.thisToOther ? pt(sentences.thisToOther) : null,
    otherToThis: sentences.otherToThis ? pt(sentences.otherToThis) : null,
    thisToTitle: pt(sentences.thisToTitle),
    titleToThis: sentences.titleToThis ? pt(sentences.titleToThis) : null,
    onThis: pt(sentences.onThis),
    thisToBelow: sentences.thisToBelow ? pt(sentences.thisToBelow) : null
  };
};

describe("a relation's sentences in pt-BR", () => {
  it("says each directed stance both ways, whole", () => {
    expect(say("supports")).toEqual({
      thisToOther: "Esta nota apoia a outra nota",
      otherToThis: "A outra nota apoia esta nota",
      thisToTitle: "Esta nota apoia {title}",
      titleToThis: "{title} apoia esta nota",
      onThis: "apoia esta nota",
      thisToBelow: "Esta nota apoia a nota abaixo"
    });
    expect(say("extends")).toEqual({
      thisToOther: "Esta nota estende a outra nota",
      otherToThis: "A outra nota estende esta nota",
      thisToTitle: "Esta nota estende {title}",
      titleToThis: "{title} estende esta nota",
      onThis: "estende esta nota",
      thisToBelow: "Esta nota estende a nota abaixo"
    });
    expect(say("depends_on")).toEqual({
      thisToOther: "Esta nota depende da outra nota",
      otherToThis: "A outra nota depende desta nota",
      thisToTitle: "Esta nota depende de {title}",
      titleToThis: "{title} depende desta nota",
      onThis: "depende desta nota",
      thisToBelow: "Esta nota depende da nota abaixo"
    });
    expect(say("example_of")).toEqual({
      thisToOther: "Esta nota é um exemplo da outra nota",
      otherToThis: "A outra nota é um exemplo desta nota",
      thisToTitle: "Esta nota é um exemplo de {title}",
      titleToThis: "{title} é um exemplo desta nota",
      onThis: "é um exemplo desta nota",
      thisToBelow: "Esta nota é um exemplo da nota abaixo"
    });
    expect(say("clarifies")).toEqual({
      thisToOther: "Esta nota esclarece a outra nota",
      otherToThis: "A outra nota esclarece esta nota",
      thisToTitle: "Esta nota esclarece {title}",
      titleToThis: "{title} esclarece esta nota",
      onThis: "esclarece esta nota",
      thisToBelow: "Esta nota esclarece a nota abaixo"
    });
  });

  it("says each stance that reads both ways from this note, whole", () => {
    const both = (thisToTitle: string, onThis: string) => ({
      thisToOther: null,
      otherToThis: null,
      thisToTitle,
      titleToThis: null,
      onThis,
      thisToBelow: null
    });
    expect(say("contradicts")).toEqual(both("Esta nota contradiz {title}", "contradiz esta nota"));
    expect(say("contrasts")).toEqual(
      both("Esta nota contrasta com {title}", "contrasta com esta nota")
    );
    expect(say("similar_to")).toEqual(
      both("Esta nota é semelhante a {title}", "é semelhante a esta nota")
    );
    expect(say("mentions")).toEqual(both("Esta nota menciona {title}", "menciona esta nota"));
    expect(say("related")).toEqual(
      both("Esta nota está relacionada a {title}", "está relacionada a esta nota")
    );
    expect(say("same_as")).toEqual(both("Esta nota é igual a {title}", "é igual a esta nota"));
  });

  it("asks a suggestion with no direction as one whole question, in the note's own words", () => {
    // Gate U2, the interactions' first reading: "Ligadas por exemplo?" read as "Ligadas, por
    // exemplo?", and the note's box said "uma é exemplo da outra" for the same suggestion.
    const ask = (type: string) => {
      const key = relationTypeView(type).linkedQuestionKey;
      return key ? pt(key) : null;
    };
    expect(ask("supports")).toBe("Uma apoia a outra?");
    expect(ask("extends")).toBe("Uma estende a outra?");
    expect(ask("depends_on")).toBe("Uma depende da outra?");
    expect(ask("example_of")).toBe("Uma é exemplo da outra?");
    expect(ask("clarifies")).toBe("Uma esclarece a outra?");
    for (const type of ["supports", "extends", "depends_on", "example_of", "clarifies"]) {
      const { linkedKey } = relationTypeView(type);
      expect(ask(type)?.toLowerCase()).toBe(`${pt(linkedKey!)}?`);
    }
    for (const type of ["contradicts", "contrasts", "similar_to", "mentions", "related", "same_as"])
      expect(ask(type)).toBeNull();
  });
});

describe("a relation's sentences in every language", () => {
  const types = [
    "supports",
    "extends",
    "depends_on",
    "example_of",
    "clarifies",
    "contradicts",
    "contrasts",
    "similar_to",
    "mentions",
    "related",
    "same_as"
  ];
  // A preposition left before an article or a demonstrative it contracts with.
  const uncontracted: Record<string, RegExp> = {
    "pt-BR": /\b(de|em) (a|o|as|os|esta|este|essa|esse)\b|\ba a\b/u,
    it: /\b(di|da|a|su|in) (l’|la |il |lo )/u,
    es: /\b(de|a) el\b/u,
    fr: /\b(de|à) (le|les)\b/u,
    en: /^$/u
  };

  it("has every sentence, with its title placeholder where it names the other note", () => {
    for (const code of supportedLanguageCodes) {
      const t = createTranslator(code);
      for (const type of types) {
        const { sentences } = relationTypeView(type);
        for (const [form, key] of Object.entries(sentences)) {
          if (key === null) continue;
          const text = t(key);
          expect(text, `${code} ${type} ${form}`).not.toBe(key);
          expect(text.includes("{title}"), `${code} ${type} ${form}`).toBe(/title/iu.test(form));
          expect(text, `${code} ${type} ${form}`).not.toMatch(uncontracted[code] ?? /^$/u);
        }
        const question = relationTypeView(type).linkedQuestionKey;
        if (question) {
          const text = t(question);
          expect(text, `${code} ${type} question`).not.toBe(question);
          expect(text, `${code} ${type} question`).toMatch(/\?$/u);
          expect(text, `${code} ${type} question`).not.toMatch(uncontracted[code] ?? /^$/u);
        }
      }
    }
  });
});
