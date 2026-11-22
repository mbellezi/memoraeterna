import { describe, expect, it } from "vitest";

import { inboxKinds, inboxVariants, type InboxItem, type InboxVerb } from "@app/domain";
import { createTranslator, supportedLanguageCodes } from "@app/i18n";

import { item, summary, uuid } from "./inbox-fixtures";
import {
  ageText,
  excerptEnd,
  fitExcerpt,
  itemBody,
  itemHint,
  itemSubject,
  confidenceText,
  confidenceWord,
  inboxGroupOf,
  itemTitle,
  kindLabels,
  kindWords,
  objectName,
  probabilityOf,
  previousPanelTarget,
  quarantineReason,
  reviewVariantLabel,
  riskLabels,
  sampleConsequence,
  verbLabel,
  verbLabels
} from "./inbox-model";

const en = createTranslator("en");
const uuidPattern = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/iu;

/** Every variant of every kind, so each sentence of the closed tables is read. */
function everyItem(): InboxItem[] {
  const items: InboxItem[] = [];
  for (const kind of inboxKinds)
    for (const variant of inboxVariants[kind]) items.push(item(kind, { variant }));
  items.push(item("backlog", { variant: "other", params: {} }));
  items.push(item("backlog", { params: { reason: "settings_changed", notes: 3, pairs: 2 } }));
  items.push(item("budget", { variant: "money_100" }));
  items.push(item("suggestion", { params: { relationType: "supports", probability: null } }));
  items.push(item("suggestion", { params: { relationType: "supports", probability: 0.9 } }));
  items.push(item("suggestion", { params: { relationType: "supports", probability: 0.2 } }));
  return items;
}

describe("the Inbox's sentences, in every language", () => {
  for (const locale of supportedLanguageCodes) {
    const t = createTranslator(locale);
    it(`${locale}: every kind and variant reads without a gap, a brace or an ID`, () => {
      for (const entry of everyItem()) {
        for (const [name, text] of [
          ["title", itemTitle(t, entry)],
          ["body", itemBody(t, entry)],
          ["subject", itemSubject(t, entry)],
          ["hint", itemHint(t, entry) ?? ""]
        ] as const) {
          const where = `${locale} ${entry.kind}/${entry.variant} ${name}`;
          expect(text, where).not.toMatch(/\[\[missing/u);
          expect(text, where).not.toMatch(/[{}]/u);
          expect(text, where).not.toMatch(uuidPattern);
          if (name !== "hint") expect(text.trim(), where).not.toBe("");
        }
        expect(t(kindLabels[entry.kind])).not.toMatch(/\[\[missing/u);
        expect(t(kindWords[entry.kind])).not.toMatch(/\[\[missing/u);
      }
      for (const risk of Object.values(riskLabels)) expect(t(risk)).not.toMatch(/\[\[missing/u);
    });
  }
});

describe("what an item says", () => {
  it("names the two notes of a relation and says which kind of withdrawal it was", () => {
    const body = itemBody(en, item("withdrawn"));
    expect(body).toContain("“Caffeine”");
    // A note without a title reads as untitled, never as an ID.
    expect(body).toContain("“Untitled”");
    // The Gardener's own check, never "your explanation" (it read as the person's own words).
    expect(body).toContain("The Gardener’s check found");
    expect(body).not.toMatch(/\byour\b/iu);
    expect(itemBody(createTranslator("pt-BR"), item("withdrawn"))).toContain(
      "A conferência do Jardineiro concluiu que"
    );
    expect(itemBody(en, item("withdrawn", { variant: "typer" }))).toContain("Typing");
    expect(itemBody(en, item("withdrawn", { variant: "other" }))).toContain("automatically");
    expect(itemBody(en, item("contradiction"))).toContain("“Naps help”");
    expect(itemBody(en, item("duplicate", { variant: "title" }))).toContain("same title");
    expect(itemBody(en, item("duplicate", { variant: "both" }))).toContain("same title and");
  });

  it("words a suggestion by both notes, its relation and how sure the decider was, with no number when unknown", () => {
    // The headline names what is at stake; the confidence is in the detail's risk line.
    expect(itemTitle(en, item("suggestion"))).toBe("Keep this connection?");
    const body = itemBody(en, item("suggestion"));
    expect(body).toContain("“Daylight sets the body clock”");
    expect(body).toContain("“Morning light shifts sleep timing”");
    // The relation is named once, in the sentence, between the two notes.
    expect(body).toMatch(/“Daylight sets the body clock” supports “Morning light/u);
    expect(itemBody(createTranslator("pt-BR"), item("suggestion"))).toContain(
      "“Daylight sets the body clock” apoia “Morning light"
    );
    const unknownItem = item("suggestion", {
      params: { relationType: "supports", probability: null }
    });
    expect(itemTitle(en, unknownItem)).not.toMatch(/\d/u);
    expect(itemTitle(createTranslator("pt-BR"), unknownItem)).toBe("Manter esta conexão?");
    expect(confidenceText(en, probabilityOf(unknownItem))).toBe("unknown confidence");
    // The word and the number follow the band and the language.
    expect(confidenceText(en, 0.85)).toBe("high confidence (85%)");
    expect(confidenceText(en, 0.5)).toBe("low confidence (50%)");
    expect(confidenceText(createTranslator("pt-BR"), 0.64)).toBe("confiança média (64%)");
    expect(confidenceText(createTranslator("pt-BR"), null)).toBe("confiança desconhecida");
    // The number never rounds across a band's edge: the word and the number always agree.
    expect(confidenceText(en, 0.849)).toBe("medium confidence (84%)");
    expect(confidenceText(en, 0.596)).toBe("low confidence (59%)");
    expect(confidenceText(en, 0.6)).toBe("medium confidence (60%)");
    expect(confidenceText(en, 0.57)).toBe("low confidence (57%)");
    expect(confidenceText(createTranslator("pt-BR"), 0.849)).toBe("confiança média (84%)");
    expect(confidenceText(en, 0.9999)).toBe("high confidence (99%)");
    // A probability that is not a number reads as unknown, never as zero.
    expect(
      confidenceText(
        en,
        probabilityOf(
          item("suggestion", { params: { relationType: "supports", probability: "x" } })
        )
      )
    ).toBe("unknown confidence");
  });

  it("words a quarantined task by its task and why it failed", () => {
    expect(itemTitle(en, item("quarantined"))).toBe("Updating a topic overview keeps failing");
    expect(itemTitle(en, item("quarantined", { variant: "unheard" }))).toBe(
      "A background task keeps failing"
    );
    expect(itemBody(en, item("quarantined"))).toContain("the model's answer could not be used");
    expect(quarantineReason(en, "call_failed")).toContain("could not be reached");
    expect(quarantineReason(en, "invalid")).toContain("not valid");
    expect(quarantineReason(en, "something odd")).toBe("an unexpected problem");
    expect(quarantineReason(en, null)).toBe("an unexpected problem");
  });

  it("formats amounts and counts for the language, and the path as stored", () => {
    expect(itemBody(en, item("budget"))).toBe("$4.12 of $5.00 used this month.");
    expect(itemBody(createTranslator("pt-BR"), item("budget"))).toContain("US$");
    expect(itemBody(en, item("backlog", { params: { notes: 12345 } }))).toContain("12,345");
    expect(
      itemBody(createTranslator("pt-BR"), item("backlog", { params: { notes: 12345 } }))
    ).toContain("12.345");
    expect(itemBody(en, item("backlog", { variant: "other" }))).toContain("optional task");
    // The Divergences an overview patch kept name the topic and count the points (D17).
    const divergence = item("contradiction", {
      variant: "divergence",
      risk: "high",
      params: { divergences: 1234 },
      objects: [{ kind: "topic", id: uuid(40), title: "Sleep" }]
    });
    expect(itemTitle(en, divergence)).toBe("New evidence disagrees with a topic overview");
    expect(itemBody(en, divergence)).toBe(
      "The overview of “Sleep” was extended, and some new evidence disagrees with what it says. The disagreement is kept beside the text, never merged into it. Keep it there, or dismiss this. Points of disagreement: 1,234."
    );
    expect(itemSubject(en, divergence)).toBe("“Sleep”");
    // Matching values that changed (T98) count the notes and the source pairs they decided.
    const settings = item("backlog", {
      params: { reason: "settings_changed", notes: 1200, pairs: 34 }
    });
    expect(itemTitle(en, settings)).toBe("Match notes again with the current matching settings?");
    expect(itemBody(en, settings)).toBe(
      "1,200 notes and 34 source pairs were matched with other matching settings. Nothing changes unless you accept."
    );
    expect(
      itemTitle(en, item("backlog", { params: { reason: "decider_changed", notes: 2 } }))
    ).toBe("Match notes again with the current model?");
    expect(itemBody(en, item("obsidian_conflict"))).toContain("“Notes/Sleep.md”");
    expect(itemBody(en, item("obsidian_conflict", { variant: "deleted" }))).toContain("deleted");
    expect(itemBody(en, item("obsidian_conflict", { variant: "projection" }))).toContain(
      "generated"
    );
    expect(itemSubject(en, item("obsidian_conflict"))).toBe("Notes/Sleep.md");
  });

  it("tells the two budget states apart and adds a hint where one helps", () => {
    expect(itemTitle(en, item("budget"))).toContain("paused");
    expect(itemTitle(en, item("budget", { variant: "money_100" }))).toContain("reached");
    expect(itemHint(en, item("budget"))).toContain("Continue");
    expect(itemHint(en, item("budget", { variant: "money_100" }))).toContain("next month");
    expect(itemHint(en, item("duplicate"))).toContain("Dismiss");
    expect(itemHint(en, item("obsidian_conflict"))).toContain("Connections");
    expect(itemHint(en, item("review"))).toBeNull();
  });

  it("says an item's kind in the singular, not as the filter's group", () => {
    expect(en(kindWords.quarantined)).toBe("Failed task");
    expect(createTranslator("pt-BR")(kindWords.suggestion)).toBe("Conexão sugerida");
    expect(createTranslator("pt-BR")(kindLabels.suggestion)).toBe("Conexões sugeridas");
  });

  it("lists the objects an item names, or what kind of item it is", () => {
    expect(itemSubject(en, item("duplicate"))).toBe("“Nap” · “Siesta”");
    expect(itemSubject(en, item("backlog"))).toBe("Optional re-match");
    expect(itemSubject(en, item("review", { objects: [], variant: "relation" }))).toBe(
      "Connections"
    );
    expect(itemSubject(en, item("review", { objects: [], variant: "mystery" }))).toBe("To review");
    expect(reviewVariantLabel(en, "overview")).toBe("Topic overview");
    expect(reviewVariantLabel(en, "mystery")).toBeNull();
  });

  it("names an object by its title, or says it is untitled or unnamed", () => {
    expect(objectName(en, { kind: "note", id: uuid(1), title: "Naps" })).toBe("Naps");
    expect(objectName(en, { kind: "note", id: uuid(1), title: null })).toBe("Untitled");
    expect(objectName(en, { kind: "note", id: uuid(1), title: "  " })).toBe("Untitled");
    expect(objectName(en, { kind: "topic", id: uuid(1), title: null })).toBe("Unnamed topic");
  });
});

describe("a change-set's title", () => {
  // The closed table is Activity's (`activity/change-title.ts`, tested there); the Inbox reads it
  // with its own plain sentence for a key it does not know.
  const review = (titleKey: string, titleParams: Record<string, number> = {}) =>
    item("review", { changeSet: summary({ titleKey, titleParams }) });

  it("looks the stored key up in the closed table and fills its parameters", () => {
    expect(itemTitle(en, review("topics.changeSets.place", { items: 12 }))).toBe(
      "Placed 12\u00a0items in topics"
    );
    expect(itemTitle(en, review("changes.titles.overview.patch"))).toBe("Topic overview extended");
    expect(
      itemTitle(createTranslator("pt-BR"), review("topics.changeSets.place", { items: 1234 }))
    ).toContain("1.234");
  });

  it("reads a key the table does not know, or a title with a parameter missing, as a plain review", () => {
    const plain = en("inbox.items.review.title");
    expect(itemTitle(en, review("not.a.key"))).toBe(plain);
    expect(itemTitle(en, review("__proto__"))).toBe(plain);
    expect(itemTitle(en, review("topics.changeSets.place"))).toBe(plain);
    expect(itemTitle(en, item("review", { changeSet: null }))).toBe(plain);
  });

  it("titles a review item by its change-set", () => {
    expect(
      itemTitle(
        en,
        item("review", { changeSet: summary({ titleKey: "changes.titles.overview.rewrite" }) })
      )
    ).toBe("Topic overview rewrite");
  });
});

describe("verbs and time", () => {
  it("labels every verb an item can offer, per kind", () => {
    const expectations: Array<[InboxItem["kind"], InboxVerb, string]> = [
      ["review", "apply", "Apply"],
      ["review", "dismiss", "Dismiss"],
      ["contradiction", "apply", "Keep"],
      ["contradiction", "dismiss", "Remove"],
      ["suggestion", "apply", "Keep"],
      ["suggestion", "dismiss", "Remove"],
      ["withdrawn", "apply", "Keep"],
      ["withdrawn", "dismiss", "Remove"],
      ["quarantined", "retry", "Retry"],
      ["duplicate", "dismiss", "Not a duplicate"],
      ["backlog", "apply", "Match again"],
      ["budget", "apply", "Continue"]
    ];
    for (const [kind, verb, label] of expectations) expect(verbLabel(en, kind, verb)).toBe(label);
    // A Divergence is kept beside the text or its item dismissed: nothing is removed (D17).
    expect(verbLabel(en, "contradiction", "apply", "divergence")).toBe("Keep");
    expect(verbLabel(en, "contradiction", "dismiss", "divergence")).toBe("Dismiss");
    expect(verbLabel(en, "contradiction", "dismiss", "relation")).toBe("Remove");
    for (const kind of inboxKinds)
      for (const verb of Object.keys(verbLabels[kind]) as InboxVerb[])
        for (const locale of supportedLanguageCodes)
          expect(verbLabel(createTranslator(locale), kind, verb)).not.toMatch(/\[\[missing/u);
  });

  it("says how long ago an item arose, in the language of the interface", () => {
    const now = Date.UTC(2026, 9, 24, 12, 0, 0);
    const ago = (ms: number) => new Date(now - ms).toISOString();
    expect(ageText(en, ago(10_000), now)).toBe("just now");
    expect(ageText(en, ago(5 * 60_000), now)).toBe("5 minutes ago");
    expect(ageText(en, ago(3 * 3_600_000), now)).toBe("3 hours ago");
    expect(ageText(en, ago(2 * 86_400_000), now)).toBe("2 days ago");
    expect(ageText(en, ago(65 * 86_400_000), now)).toBe("2 months ago");
    expect(ageText(createTranslator("pt-BR"), ago(3 * 3_600_000), now)).toBe("há 3 horas");
    // A time ahead of now, or unreadable, is never a negative age.
    expect(ageText(en, new Date(now + 60_000).toISOString(), now)).toBe("just now");
    expect(ageText(en, "not a date", now)).toBe("just now");
  });

  it("opens, from the previous panel's item list, the first object an item names", () => {
    const review = item("review");
    expect(previousPanelTarget(review)).toEqual({ type: "object", object: review.objects[0] });
    const contradiction = item("contradiction");
    expect(previousPanelTarget(contradiction)).toEqual({
      type: "object",
      object: contradiction.objects[0]
    });
    // An Obsidian conflict is solved in Settings; an item that names nothing opens nothing.
    expect(previousPanelTarget(item("obsidian_conflict", { objects: [] }))).toEqual({
      type: "settings"
    });
    expect(previousPanelTarget(item("budget", { objects: [] }))).toBeNull();
    expect(previousPanelTarget(undefined)).toBeNull();
  });
});

describe("a note card's excerpt (gate U2)", () => {
  it("ends one way: the ellipsis straight after the last whole word", () => {
    expect(excerptEnd("Posteriormente,…")).toBe("Posteriormente…");
    expect(excerptEnd("avaliação da memória …")).toBe("avaliação da memória…");
    expect(excerptEnd("qual é o…")).toBe("qual é o…");
    expect(excerptEnd("A whole sentence.")).toBe("A whole sentence.");
  });

  it("is cut after a whole word in three lines, with the same ending", () => {
    const measure = (text: string) => text.length * 7;
    const text =
      "A medida de economia permaneceu popular por décadas após sua introdução em 1885, mas foi considerada menos confiável do que outros métodos de avaliação da memória, como a evocação.";
    const lines = fitExcerpt(text, measure, 280)!;
    expect(lines.length).toBeLessThanOrEqual(3);
    const last = lines.at(-1)!;
    expect(last.endsWith("…")).toBe(true);
    expect(last).not.toMatch(/[\s,.;:]…$/u);
    for (const word of lines.join(" ").replace("…", "").split(" ")) expect(text).toContain(word);
    expect(fitExcerpt(text, measure, 0)).toBeNull();
    expect(fitExcerpt("Short.", measure, 280)).toEqual(["Short."]);
  });
});

describe("a calibration sample's words (CALSAMP, D60)", () => {
  const pt = createTranslator("pt-BR");
  const sample = (kind: "suggestion" | "contradiction", relationType: string | null) =>
    item(kind, {
      id: `${uuid(1)}:${uuid(2)}`,
      risk: "low",
      variant: "sample",
      params: kind === "suggestion" ? { relationType, probability: null } : { relationType },
      objects: [
        { kind: "note", id: uuid(1), title: "Retenção" },
        { kind: "note", id: uuid(2), title: "Espaçamento" }
      ]
    });

  it("says low-confidence sample where a suggestion says how sure: never a percentage, never unknown", () => {
    for (const locale of supportedLanguageCodes) {
      const t = createTranslator(locale);
      for (const probability of [null, 0.42]) {
        const word = confidenceWord(t, probability, "sample");
        const text = confidenceText(t, probability, "sample");
        expect(word).toBe(t("inbox.confidence.sample"));
        expect(text).toBe(word);
        expect(text).not.toMatch(/\d|%/u);
        expect(text).not.toBe(t("inbox.confidence.unknown"));
      }
    }
    expect(confidenceWord(pt, null, "sample")).toBe("amostra de baixa confiança");
    // An ordinary suggestion keeps its words.
    expect(confidenceWord(pt, null, "relation")).toBeNull();
    expect(confidenceText(pt, null, "relation")).toBe("confiança desconhecida");
  });

  it("words a typed, an untyped and a contradiction sample as a question that may stay unanswered (C4)", () => {
    expect(itemBody(pt, sample("suggestion", "supports"))).toBe(
      `Amostra de baixa confiança. O Jardineiro achou esta conexão fraca demais para sugerir: “Retenção” ${pt("notePage.card.verbs.supports")} “Espaçamento”. Ela faz sentido para você? Sua resposta calibra o que ele sugere; se preferir, deixe sem responder: nada muda nas suas notas.`
    );
    expect(itemBody(pt, sample("suggestion", null))).toBe(
      itemBody(pt, sample("suggestion", "related"))
    );
    expect(itemBody(pt, sample("contradiction", "contradicts"))).toBe(
      "Amostra de baixa confiança. O Jardineiro achou esta contradição fraca demais para sugerir: “Retenção” contradiz “Espaçamento”. Ela faz sentido para você? Sua resposta calibra o que ele sugere; se preferir, deixe sem responder: nada muda nas suas notas."
    );
    expect(itemTitle(pt, sample("contradiction", "contradicts"))).toBe(
      pt("inbox.items.contradiction.title")
    );
  });

  it("puts the samples in a group of their own, after every risk, at low risk still (B2)", () => {
    expect(inboxGroupOf(sample("suggestion", "supports"))).toBe("sample");
    expect(inboxGroupOf(sample("contradiction", "contradicts"))).toBe("sample");
    expect(sample("suggestion", null).risk).toBe("low");
    expect(inboxGroupOf(item("suggestion", { risk: "low" }))).toBe("low");
  });

  it("says what Keep and Remove store, a contradiction's as a contradiction (B4)", () => {
    expect(pt(sampleConsequence("suggestion").apply)).toBe(
      "A conexão passa a valer nas suas notas, como decisão sua."
    );
    expect(pt(sampleConsequence("suggestion").dismiss)).toBe(
      "A conexão não entra nas suas notas e não volta a aparecer."
    );
    expect(pt(sampleConsequence("contradiction").apply)).toBe(
      "A contradição fica registrada entre as duas notas, como decisão sua."
    );
    expect(pt(sampleConsequence("contradiction").dismiss)).toBe(
      "Nenhuma contradição é registrada, e esta não volta a aparecer."
    );
  });
});
