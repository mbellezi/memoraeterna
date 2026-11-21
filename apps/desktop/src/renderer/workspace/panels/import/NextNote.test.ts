import { describe, expect, it } from "vitest";

import { fitTitle } from "./NextNote";

const title = "Aula 7 — Memória de trabalho e atenção";
const within = (limit: number) => (candidate: string) => candidate.length <= limit;

describe("fitTitle", () => {
  it("keeps a title that fits, whole", () => {
    expect(fitTitle(title, within(60))).toBe(title);
  });

  it("cuts at a word boundary with the ellipsis glued to the last word kept", () => {
    expect(fitTitle(title, within(30))).toBe("Aula 7 — Memória de trabalho…");
    expect(fitTitle(title, within(22))).toBe("Aula 7 — Memória…");
  });

  it("never leaves a dash, a mark or a lone “e” / “de” before the ellipsis", () => {
    for (let limit = 8; limit < title.length; limit += 1) {
      const cut = fitTitle(title, within(limit));
      expect(cut.endsWith("…"), `${limit}: ${cut}`).toBe(true);
      expect(cut, `${limit}`).not.toMatch(/[\s—,:;.-]…$/u);
      expect(cut, `${limit}`).not.toMatch(/\s(e|de)…$/u);
    }
  });

  it("never cuts inside a word, and falls back to the first word when nothing fits", () => {
    const words = new Set(title.split(" "));
    for (let limit = 8; limit < title.length; limit += 1) {
      const cut = fitTitle(title, within(limit)).replace(/…$/u, "");
      expect(
        cut.split(" ").every((word) => words.has(word)),
        `${limit}: ${cut}`
      ).toBe(true);
    }
    expect(fitTitle(title, () => false)).toBe("Aula…");
  });
});
