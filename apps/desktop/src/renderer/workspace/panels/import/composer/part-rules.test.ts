import { describe, expect, it } from "vitest";

import {
  formatPartNumber,
  inheritedValues,
  nextFirstPage,
  nextPartSlot,
  planSlotAt,
  numberFieldOf,
  parsePartNumber,
  partKindOf,
  partTitleFromText,
  partUnitOf,
  type SiblingPart
} from "./part-rules";

const parts = (...numbers: (string | null)[]): SiblingPart[] =>
  numbers.map((number, index) => ({
    id: `p${index}`,
    title: `Parte ${index + 1}`,
    number,
    firstPage: null
  }));

describe("the part's kind", () => {
  it("follows the container's type", () => {
    expect(partKindOf("Book")).toBe("BookChapter");
    expect(partKindOf("AcademicPaper")).toBe("DocumentSection");
    expect(partKindOf("PeriodicalIssue")).toBe("StandaloneArticle");
    expect(partKindOf("PersonalNote")).toBeNull();
    expect(partUnitOf("Book")).toBe("chapters");
    expect(partUnitOf("PeriodicalIssue")).toBe("articles");
    expect(numberFieldOf("BookChapter")).toBe("chapterNumber");
    expect(numberFieldOf("DocumentSection")).toBe("sectionNumber");
    expect(numberFieldOf("StandaloneArticle")).toBeNull();
  });
});

describe("a part's number as written", () => {
  it.each([
    ["8", { value: 8, style: "arabic" }],
    ["IX", { value: 9, style: "roman" }],
    ["xii", { value: 12, style: "romanLower" }],
    ["Capítulo IX", { value: 9, style: "roman" }],
    ["Capítulo 8", { value: 8, style: "arabic" }],
    ["cap. 3", { value: 3, style: "arabic" }],
    ["Chapter 12.", { value: 12, style: "arabic" }],
    ["Seção IV", { value: 4, style: "roman" }],
    ["§ 2", { value: 2, style: "arabic" }],
    ["C", { value: 100, style: "roman" }],
    ["I", { value: 1, style: "roman" }]
  ])("reads %s", (label, number) => {
    expect(parsePartNumber(label)).toEqual(number);
  });

  it.each(["Prefácio", "8a", "Capítulo D", "IIII", "CI", "", null, "Epílogo 2b"])(
    "ignores the label %s",
    (label) => {
      expect(parsePartNumber(label)).toBeNull();
    }
  );

  it("writes a number in its style, past C in digits", () => {
    expect(formatPartNumber({ value: 9, style: "roman" })).toBe("IX");
    expect(formatPartNumber({ value: 14, style: "romanLower" })).toBe("xiv");
    expect(formatPartNumber({ value: 101, style: "roman" })).toBe("101");
    expect(formatPartNumber({ value: 8, style: "arabic" })).toBe("8");
  });
});

describe("the next part's number", () => {
  const chapter = (siblings: SiblingPart[], plan?: Parameters<typeof nextPartSlot>[0]["plan"]) =>
    nextPartSlot({ kind: "BookChapter", siblings, plan: plan ?? null });

  it.each([
    ["arabic", parts("1", "2", "3"), "4"],
    ["roman, in the last one's style", parts("VI", "VII", "VIII"), "IX"],
    ["small roman", parts("i", "ii"), "iii"],
    ["a prefixed label", parts("Capítulo VIII", "Capítulo IX"), "X"],
    ["a gap: the highest plus one", parts("1", "2", "5"), "6"],
    ["out of order", parts("3", "1", "2"), "4"],
    ["no numeric number: the count plus one", parts("Prefácio", null, "Epílogo"), "4"],
    ["a label that is not a number is ignored", parts("Prefácio", "1", "2"), "3"],
    ["no part yet", parts(), "1"]
  ])("%s", (_name, siblings, number) => {
    expect(chapter(siblings).number).toBe(number);
  });

  it("takes a lower plan slot without a part first, with its title and pages", () => {
    const plan = [
      { number: "1", title: "Nossa imagem do universo" },
      { number: "2", title: "Espaço e tempo" },
      { number: "3", title: "O universo em expansão", pages: { start: "41", end: "58" } },
      { number: "4", title: "O princípio da incerteza" }
    ];
    const slot = chapter(parts("1", "2", "4"), plan);
    expect(slot.number).toBe("3");
    expect(slot.plan?.title).toBe("O universo em expansão");
    expect(slot.plan?.pages).toEqual({ start: "41", end: "58" });
    // With every slot taken, the next number, with its own plan row when there is one.
    expect(chapter(parts("1", "2", "3"), plan)).toEqual({ number: "4", plan: plan[3] });
    expect(chapter(parts("1", "2", "3", "4"), plan)).toEqual({ number: "5", plan: null });
  });

  it("never proposes a plan row a part already carries by its title, numbered or not", () => {
    const plan = [{ title: "a" }, { title: "b" }, { title: "c" }];
    const siblings: SiblingPart[] = [{ id: "x", title: "A", number: null, firstPage: null }];
    expect(chapter(siblings, plan)).toEqual({ number: "2", plan: plan[1] });
  });

  it("reads a decomposed (NFD) label as its composed form", () => {
    expect(parsePartNumber("Capítulo 8".normalize("NFD"))).toEqual({ value: 8, style: "arabic" });
    expect(parsePartNumber("Seção IX".normalize("NFD"))).toEqual({ value: 9, style: "roman" });
    expect(chapter(parts("Capítulo 7".normalize("NFD"))).number).toBe("8");
  });

  it("takes a numbered plan row by its number: two rows may share a title", () => {
    const plan = [
      { number: "1", title: "A" },
      { number: "2", title: "Interlúdio" },
      { number: "3", title: "B" },
      { number: "4", title: "Interlúdio" },
      { number: "5", title: "C" }
    ];
    const siblings: SiblingPart[] = [
      { id: "1", title: "A", number: "1", firstPage: null },
      { id: "2", title: "Interlúdio", number: "2", firstPage: null },
      { id: "3", title: "B", number: "3", firstPage: null }
    ];
    expect(chapter(siblings, plan)).toEqual({ number: "4", plan: plan[3] });
  });

  it("gives one plan row's slot when it is asked for by its index", () => {
    const plan = [{ number: "1", title: "Um" }, { title: "Dois" }, { number: "IX", title: "Nove" }];
    // A row kept "sem número" in a numbered plan has no slot of its own (T242 G2).
    expect(planSlotAt({ kind: "BookChapter", plan, index: 1 })).toEqual({
      number: null,
      plan: plan[1]
    });
    expect(planSlotAt({ kind: "BookChapter", plan, index: 2 })).toEqual({
      number: "IX",
      plan: plan[2]
    });
    expect(planSlotAt({ kind: "StandaloneArticle", plan, index: 0 })).toEqual({
      number: null,
      plan: plan[0]
    });
    expect(planSlotAt({ kind: "BookChapter", plan, index: 3 })).toBeNull();
    expect(planSlotAt({ kind: "BookChapter", plan: null, index: 0 })).toBeNull();
  });

  it("gives no slot a written part already holds: by number, or by title for an article", () => {
    const plan = [{ number: "1", title: "Um" }, { title: "Dois" }, { number: "IX", title: "Nove" }];
    const written: SiblingPart[] = [
      { id: "a", title: "Outro título", number: "2", firstPage: null },
      { id: "b", title: "Nove", number: "IX", firstPage: null }
    ];
    // "Dois" has no number in a numbered plan: chapter 2 written does not hold it, its title would;
    // "IX" is written. (This plan holds both styles, so roman and digits are two sequences: K5, L4c.)
    expect(planSlotAt({ kind: "BookChapter", plan, index: 1, siblings: written })).toEqual({
      number: null,
      plan: plan[1]
    });
    expect(
      planSlotAt({
        kind: "BookChapter",
        plan,
        index: 1,
        siblings: [{ id: "c", title: "Dois", number: null, firstPage: null }]
      })
    ).toBeNull();
    expect(planSlotAt({ kind: "BookChapter", plan, index: 2, siblings: written })).toBeNull();
    expect(planSlotAt({ kind: "BookChapter", plan, index: 0, siblings: written })).toEqual({
      number: "1",
      plan: plan[0]
    });
    expect(planSlotAt({ kind: "StandaloneArticle", plan, index: 2, siblings: written })).toBeNull();
    expect(planSlotAt({ kind: "StandaloneArticle", plan, index: 1, siblings: written })).toEqual({
      number: null,
      plan: plan[1]
    });
  });

  it("keeps roman front matter and digit chapters as two sequences (T242 K5)", () => {
    const plan = [
      { number: "i", title: "Prefácio" },
      { number: "ii", title: "Agradecimentos" },
      { number: "iii", title: "Introdução" },
      ...["1", "2", "3", "4", "5"].map((number) => ({ number, title: `Capítulo ${number}` }))
    ];
    // Nothing written: the front matter comes first.
    expect(chapter([], plan)).toEqual({ number: "i", plan: plan[0] });
    expect(chapter(parts("i", "ii"), plan)).toEqual({ number: "iii", plan: plan[2] });
    // The front matter written: chapter 1, never "iv", never "taken by i".
    expect(chapter(parts("i", "ii", "iii"), plan)).toEqual({ number: "1", plan: plan[3] });
    expect(chapter(parts("i", "ii", "iii", "1", "2"), plan)).toEqual({
      number: "3",
      plan: plan[5]
    });
    // Chapter 1 written does not hold "i".
    expect(planSlotAt({ kind: "BookChapter", plan, index: 0, siblings: parts("1") })).toEqual({
      number: "i",
      plan: plan[0]
    });
    expect(planSlotAt({ kind: "BookChapter", plan, index: 3, siblings: parts("1") })).toBeNull();
    // A book numbered only in roman continues in roman.
    expect(chapter(parts("I", "II"), null)).toEqual({ number: "III", plan: null });
  });

  it("in a plan of one style, a value written in the other style fills its row (T242 L4c)", () => {
    const digits = ["7", "8", "9", "10"].map((number) => ({ number, title: `Capítulo ${number}` }));
    // A chapter written "IX" holds the plan's "9": the next is 10, never a second ninth chapter.
    expect(chapter(parts("7", "8", "IX"), digits)).toEqual({ number: "10", plan: digits[3] });
    expect(
      planSlotAt({ kind: "BookChapter", plan: digits, index: 2, siblings: parts("IX") })
    ).toBeNull();
    // The reverse: a plan in roman, a chapter written "9" holds its "IX".
    const roman = ["VII", "VIII", "IX", "X"].map((number) => ({ number, title: number }));
    expect(
      planSlotAt({ kind: "BookChapter", plan: roman, index: 2, siblings: parts("9") })
    ).toBeNull();
    expect(chapter(parts("VII", "VIII", "9"), roman)).toEqual({ number: "X", plan: roman[3] });
    // A plan of digits after chapters written in roman gives the plan's own writing.
    expect(
      chapter(
        parts("I", "II"),
        [1, 2, 3].map((n) => ({ number: String(n), title: `C${n}` }))
      )
    ).toEqual({
      number: "3",
      plan: { number: "3", title: "C3" }
    });
  });

  it("reads an unnumbered plan row by its place in the plan", () => {
    const plan = [{ title: "Um" }, { title: "Dois" }, { title: "Três" }];
    expect(chapter(parts("1", "3"), plan)).toEqual({ number: "2", plan: plan[1] });
  });

  it("gives an article no number, and the plan's first row with no article of its title", () => {
    const plan = [
      { title: "Editorial", pages: { start: "3", end: "4" } },
      { title: "A crítica e o algoritmo", pages: { start: "6", end: "11" } }
    ];
    const siblings: SiblingPart[] = [{ id: "a", title: "editorial", number: null, firstPage: "3" }];
    expect(nextPartSlot({ kind: "StandaloneArticle", siblings, plan })).toEqual({
      number: null,
      plan: plan[1]
    });
    expect(nextPartSlot({ kind: "StandaloneArticle", siblings: [], plan: null })).toEqual({
      number: null,
      plan: null
    });
  });
});

describe("the part's title", () => {
  it.each([
    [
      "a heading",
      "# Buracos negros não são tão negros\n\nA área…",
      "Buracos negros não são tão negros"
    ],
    ["a heading of level two", "## Mudança ##\ntexto", "Mudança"],
    ["a short line", "\n\nMudança\n\nFabiano, sinha Vitória…", "Mudança"],
    [
      "a long first paragraph",
      "Hawking começa pela vida de uma estrela: enquanto ela queima hidrogênio, a pressão do calor equilibra a gravidade.",
      null
    ],
    ["a short line with a final period", "Era uma vez.", null],
    ["a list item's text, without its marker", "- item one\n- item two", "item one"],
    ["a numbered item's text", "1. Primeiro passo", "Primeiro passo"],
    ["a quote's text, without its marker", "> Uma citação curta", "Uma citação curta"],
    [
      "a fence and its code are skipped",
      "```js\nconst a = 1;\n```\nDepois do código",
      "Depois do código"
    ],
    ["a fence that never closes gives none", "~~~\ncódigo", null],
    ["a marker alone is no title", "-   \n", null],
    ["no text", "  \n ", null]
  ])("%s", (_name, text, title) => {
    expect(partTitleFromText(text)).toBe(title);
  });
});

describe("the next first page", () => {
  it("follows the previous part's last page", () => {
    expect(nextFirstPage("92")).toBe("93");
    expect(nextFirstPage(" 116 ")).toBe("117");
    expect(nextFirstPage("xii")).toBeNull();
    expect(nextFirstPage(null)).toBeNull();
    expect(nextFirstPage("")).toBeNull();
  });
});

describe("what a part inherits", () => {
  const book = {
    title: "Uma breve história do tempo",
    creators: "author: Stephen Hawking",
    publicationDate: "2015",
    language: "pt-BR",
    isbn13: "9788580576467"
  };

  it("takes a book's authors, date and language", () => {
    expect(inheritedValues("Book", book)).toEqual({
      values: {
        creators: "author: Stephen Hawking",
        publicationDate: "2015",
        language: "pt-BR"
      },
      fields: ["creators", "publicationDate", "language"]
    });
  });

  it("gives an issue's article its date and language, never its authors", () => {
    expect(inheritedValues("PeriodicalIssue", book).fields).toEqual([
      "publicationDate",
      "language"
    ]);
  });

  it("leaves a language the book does not know for the guess", () => {
    expect(inheritedValues("Book", { ...book, language: "und" }).fields).toEqual([
      "creators",
      "publicationDate"
    ]);
  });
});
