import { describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import { fitOriginSentence } from "./origin-fit";

const t = createTranslator("pt-BR");
const chars = (text: string) => [...text].length;
const question = "How does what we remember fade as time passes after learning something new?";
const sentenceOf = (value: string) =>
  t("objects.citation.openedBy", { values: { number: 2, question: value } });

describe("the origin band's sentence", () => {
  it("is whole, with its closing quote, when the question fits", () => {
    const lines = fitOriginSentence(sentenceOf, question, chars, 120, 2);
    expect(lines.join(" ")).toBe(sentenceOf(question));
    expect(lines.join(" ").endsWith("?”")).toBe(true);
  });

  it("cuts the question, never the quote: it ends on '…”' in the room it has", () => {
    for (const width of [20, 28, 36, 44, 52, 60, 70]) {
      const lines = fitOriginSentence(sentenceOf, question, chars, width, 2);
      const text = lines.join(" ");
      expect(lines.length, `${width}: ${text}`).toBeLessThanOrEqual(2);
      for (const line of lines) expect(chars(line), `${width}: ${line}`).toBeLessThanOrEqual(width);
      // Cut with its quote closed, or whole when it fits: never a quote lost to a clamp.
      expect(text, `${width}`).toMatch(text.includes("something new?") ? /\?”$/u : /…”$/u);
      expect(text, `${width}`).toContain("Aberto pela citação 2 de “");
      // A cut after a whole word, never on a function word before the ellipsis.
      expect(text, `${width}`).not.toMatch(/\b(?:and|of|the|in|on|to|an|for|with)…”$/iu);
    }
  });

  it("keeps the same rule at one line and with a question of one word", () => {
    const one = fitOriginSentence(sentenceOf, question, chars, 40, 1).join(" ");
    expect(one).toMatch(/…”$/u);
    expect(chars(one)).toBeLessThanOrEqual(40);
    expect(fitOriginSentence(sentenceOf, "Why?", chars, 120, 2).join(" ")).toBe(sentenceOf("Why?"));
  });

  it("leaves the sentence whole where no width is known yet", () => {
    expect(fitOriginSentence(sentenceOf, question, chars, 0, 2).join(" ")).toBe(
      sentenceOf(question)
    );
  });
});
