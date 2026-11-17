import {
  overviewChangeOrigins,
  relationChangeSetKinds,
  relationRunTitleKey,
  type ChangeSetSummary
} from "@app/domain";
import { createTranslator, supportedLanguageCodes } from "@app/i18n";
import { describe, expect, it } from "vitest";

import { changeSetHeadline, changeSetTitle, changeSetTitleParts } from "./change-title";

const en = createTranslator("en");
/** The words of a title, its no-break spaces read as spaces (their own test checks them). */
const plain = (text: string) => text.replace(/\u00a0/gu, " ");
const title = (titleKey: string, titleParams: ChangeSetSummary["titleParams"] = {}) =>
  plain(changeSetTitle(en, { titleKey, titleParams }));

describe("the sentence of a change-set", () => {
  it("fills the stored parameters, numbers in the interface locale", () => {
    expect(title("topics.changeSets.place", { items: 12 })).toBe("Placed 12 items in topics");
    expect(title("topics.changeSets.place", { items: 12_345 })).toBe(
      "Placed 12,345 items in topics"
    );
    expect(
      changeSetTitle(createTranslator("pt-BR"), {
        titleKey: "topics.changeSets.place",
        titleParams: { items: 12_345 }
      })
    ).toContain("12.345");
  });

  it("says each count with its noun in the singular or the plural, by the locale's rule", () => {
    const pt = createTranslator("pt-BR");
    const rebalance = (operations: number, items: number) =>
      plain(
        changeSetTitle(pt, {
          titleKey: "topics.changeSets.rebalance",
          titleParams: { operations, items }
        })
      );
    expect(rebalance(1, 42)).toBe("Tópicos reorganizados · 1 alteração, 42 itens movidos");
    expect(rebalance(4, 1)).toBe("Tópicos reorganizados · 4 alterações, 1 item movido");
    // Brazilian Portuguese says a zero count in the plural, though CLDR puts 0 in pt's "one".
    expect(rebalance(0, 0)).toBe("Tópicos reorganizados · 0 alterações, 0 itens movidos");
    expect(title("topics.changeSets.rebalance", { operations: 1, items: 1 })).toBe(
      "Reorganized topics · 1 change, 1 item moved"
    );
    expect(
      plain(
        changeSetTitle(pt, {
          titleKey: "changes.titles.relationSuggested",
          titleParams: { n: 1, source: "Ebbinghaus" }
        })
      )
    ).toBe("1 conexão sugerida para “Ebbinghaus”");
  });

  it("gives every counted title a singular and a plural form in every locale", () => {
    const counted = {
      "topics.changeSets.place": ["items"],
      "topics.changeSets.build": ["topics", "items"],
      "topics.changeSets.rebuild": ["items"],
      "topics.changeSets.space": ["items"],
      "topics.changeSets.rebalance": ["operations", "items"],
      "topics.changeSets.proposal": ["items"],
      "topics.changeSets.redirects": ["topics"],
      "topics.changeSets.naming": ["topics"],
      "topics.changeSets.gate": ["items"],
      "topics.changeSets.areas": ["areas", "topics"],
      "changes.titles.relationSuggested": ["n"]
    } as const;
    for (const locale of supportedLanguageCodes) {
      const t = createTranslator(locale);
      for (const [titleKey, names] of Object.entries(counted)) {
        for (const name of names) {
          const params = (count: number) => ({
            ...Object.fromEntries(names.map((other) => [other, 7])),
            source: "S",
            [name]: count
          });
          const one = changeSetTitle(t, { titleKey, titleParams: params(1) });
          const many = changeSetTitle(t, { titleKey, titleParams: params(7) });
          // Only the count differs, so a text that differs in more than the digit has its own form.
          expect(one.replace("1", "7"), `${locale} ${titleKey} ${name}`).not.toBe(many);
        }
      }
    }
  });

  it("words every Jardineiro title in one pattern, what happened · its counts, each with its noun (gate U2)", () => {
    const pt = createTranslator("pt-BR");
    const of = (titleKey: string, titleParams: ChangeSetSummary["titleParams"]) =>
      plain(changeSetTitle(pt, { titleKey, titleParams }));
    expect(of("topics.changeSets.rebuild", { items: 86 })).toBe(
      "Árvore de tópicos reconstruída · 86 itens movidos"
    );
    expect(of("topics.changeSets.naming", { topics: 6 })).toBe(
      "Nomes de tópicos atualizados · 6 tópicos"
    );
    expect(of("topics.changeSets.naming", { topics: 1 })).toBe(
      "Nomes de tópicos atualizados · 1 tópico"
    );
    const patterned = [
      "topics.changeSets.build",
      "topics.changeSets.rebuild",
      "topics.changeSets.space",
      "topics.changeSets.rebalance",
      "topics.changeSets.proposal",
      "topics.changeSets.naming",
      "topics.changeSets.areas"
    ];
    const params = { items: 3, topics: 2, operations: 4, areas: 6 };
    for (const locale of supportedLanguageCodes) {
      const t = createTranslator(locale);
      for (const titleKey of patterned) {
        const text = changeSetTitle(t, { titleKey, titleParams: params });
        // No colon, no parentheses: the counts follow the middle dot, and no number stands bare.
        expect(plain(text), `${locale} ${titleKey}`).toMatch(/^[^:()]+ · \d/u);
        expect(text, `${locale} ${titleKey}`).not.toMatch(/\d$/u);
      }
    }
  });

  it("never ends a line on a lone dot or a count away from its noun (gate U2)", () => {
    const pt = createTranslator("pt-BR");
    const text = changeSetTitle(pt, {
      titleKey: "topics.changeSets.rebalance",
      titleParams: { operations: 3, items: 22 }
    });
    // A break may come before the dot, never after it; a count holds its noun.
    expect(text).toBe("Tópicos reorganizados ·\u00a03\u00a0alterações, 22\u00a0itens movidos");
    for (const locale of supportedLanguageCodes) {
      const t = createTranslator(locale);
      const rebuilt = changeSetTitle(t, {
        titleKey: "topics.changeSets.rebuild",
        titleParams: { items: 1234 }
      });
      expect(rebuilt, locale).not.toMatch(/ · /u);
      expect(rebuilt, locale).toMatch(/ ·\u00a0/u);
      expect(rebuilt, locale).not.toMatch(/\d /u);
    }
  });

  it("splits a thread row's title into its sentence and its counts, so no line starts with '·' (gate U2)", () => {
    const pt = createTranslator("pt-BR");
    const parts = changeSetTitleParts(pt, {
      titleKey: "topics.changeSets.rebalance",
      titleParams: { operations: 1, items: 42 }
    });
    expect(parts.headline).toBe("Tópicos reorganizados");
    expect(parts.counts).toBe("1\u00a0alteração, 42\u00a0itens movidos");
    expect(parts.counts!.startsWith("·")).toBe(false);
    expect(
      plain(
        changeSetTitleParts(pt, {
          titleKey: "topics.changeSets.rebuild",
          titleParams: { items: 86 }
        }).counts!
      )
    ).toBe("86 itens movidos");
    // A title with no separator has no counts line.
    expect(
      changeSetTitleParts(pt, { titleKey: "topics.changeSets.place", titleParams: { items: 12 } })
        .counts
    ).toBeNull();
    // The two parts are the one sentence, cut at its separator.
    for (const locale of supportedLanguageCodes) {
      const t = createTranslator(locale);
      const change = { titleKey: "topics.changeSets.rebuild", titleParams: { items: 3 } };
      const { headline, counts } = changeSetTitleParts(t, change);
      expect(`${headline} ·\u00a0${counts}`, locale).toBe(changeSetTitle(t, change));
    }
  });

  it("gives running prose a title without its counts: the part before the separator", () => {
    const pt = createTranslator("pt-BR");
    expect(
      changeSetHeadline(pt, { titleKey: "topics.changeSets.proposal", titleParams: { items: 85 } })
    ).toBe("Reorganização de tópicos proposta");
    // A title with no separator is whole.
    expect(
      plain(
        changeSetHeadline(pt, { titleKey: "topics.changeSets.place", titleParams: { items: 12 } })
      )
    ).toBe("12 itens organizados em tópicos");
  });

  it("keeps a stored name as it is", () => {
    expect(title("changes.titles.relationMatched", { note: "Memory {palace}" })).toBe(
      "Connections checked for “Memory {palace}”"
    );
  });

  it("reads a key it does not know as a plain change, never as the key", () => {
    expect(title("topics.changeSets.unknown")).toBe("A change was made to your library.");
    expect(title("something.else.entirely")).toBe("A change was made to your library.");
    expect(title("toString")).toBe("A change was made to your library.");
  });

  it("words the topic engine's area regrouping and its undo, whatever the undone key", () => {
    expect(title("topics.changeSets.areas", { areas: 7, topics: 31 })).toBe(
      "Regrouped the top areas · 7 areas, 31 topics moved"
    );
    expect(title("topics.changeSets.undo", { undone: "topics.changeSets.rebalance" })).toBe(
      "Undid an earlier change to the topics"
    );
  });

  it("reads an unknown key as the plain sentence its host asks for", () => {
    expect(
      changeSetTitle(en, { titleKey: "nope", titleParams: {} }, "inbox.items.review.title")
    ).toBe(en("inbox.items.review.title"));
  });

  it("reads a title with a parameter missing as a plain change, never with a bare {name}", () => {
    expect(title("topics.changeSets.place")).toBe("A change was made to your library.");
    expect(title("topics.changeSets.place", { items: null })).toBe(
      "A change was made to your library."
    );
    expect(title("topics.changeSets.place", { items: true })).toBe(
      "A change was made to your library."
    );
  });

  it("covers every title the stores write, in every locale, without a bare parameter", () => {
    const keys = [
      "topics.changeSets.place",
      "topics.changeSets.build",
      "topics.changeSets.rebuild",
      "topics.changeSets.space",
      "topics.changeSets.rebalance",
      "topics.changeSets.proposal",
      "topics.changeSets.redirects",
      "topics.changeSets.naming",
      "topics.changeSets.humanRename",
      "topics.changeSets.gate",
      "topics.changeSets.areas",
      "topics.changeSets.undo",
      ...relationChangeSetKinds.map(relationRunTitleKey),
      ...overviewChangeOrigins.map((origin) => `changes.titles.overview.${origin}`),
      "changes.titles.relationMatched",
      "changes.titles.relationSuggested"
    ];
    const params = { items: 3, topics: 2, operations: 4, note: "N", source: "S", n: 5, areas: 6 };
    for (const locale of supportedLanguageCodes) {
      const t = createTranslator(locale);
      const fallback = t("activity.done.unknownChange");
      for (const titleKey of keys) {
        const text = changeSetTitle(t, { titleKey, titleParams: params });
        expect(text, `${locale} ${titleKey}`).not.toBe(fallback);
        expect(text, `${locale} ${titleKey}`).not.toMatch(/\{\w+\}|\[\[missing/);
      }
    }
  });
});
