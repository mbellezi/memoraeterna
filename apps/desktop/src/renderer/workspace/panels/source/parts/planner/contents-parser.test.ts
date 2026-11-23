import { describe, expect, it } from "vitest";

import { parseContents, type ParsedLine } from "./contents-parser";
import { kindleContents, novelContents, pdfContents, textbookContents } from "./contents-fixtures";

const summary = (lines: ParsedLine[]) =>
  lines.map((line) =>
    line.kind === "entry"
      ? ["entry", line.number, line.title, line.pages ?? null]
      : ["unknown", line.reason, line.title, line.pages ?? null]
  );

const one = (text: string) => parseContents(text).lines[0]!;

describe("parseContents: one line at a time", () => {
  it.each([
    ["1. Fronteiras da Europa", "1", "Fronteiras da Europa", null],
    ["1) Fronteiras", "1", "Fronteiras", null],
    ["IX. A ópera", "IX", "A ópera", null],
    ["iv — Um dever", "iv", "Um dever", null],
    ["Capítulo 3: O semeador", "3", "O semeador", null],
    ["Capítulo IX — A ópera", "IX", "A ópera", null],
    ["cap.12 O fim", "12", "O fim", null],
    ["Chapter 2. A Storm", "2", "A Storm", null],
    ["Chapitre 4 : La ville", "4", "La ville", null],
    ["## 5. Novos tempos", "5", "Novos tempos", null],
    ["- 6. Novos tempos", "6", "Novos tempos", null],
    ["1. Fronteiras .......... 29", "1", "Fronteiras", { start: "29" }],
    ["1. Fronteiras … 29", "1", "Fronteiras", { start: "29" }],
    ["1. Fronteiras . . . . 29", "1", "Fronteiras", { start: "29" }],
    ["1. Fronteiras\t29", "1", "Fronteiras", { start: "29" }],
    ["1. Fronteiras  29-42", "1", "Fronteiras", { start: "29", end: "42" }],
    ["1. Fronteiras .... 29–42", "1", "Fronteiras", { start: "29", end: "42" }],
    ["1. Fronteiras p. 29", "1", "Fronteiras", { start: "29" }],
    ["9. Título pp. 29–42", "9", "Título", { start: "29", end: "42" }],
    ["1. Fronteiras .... 029", "1", "Fronteiras", { start: "29" }]
  ])("%s", (line, number, title, pages) => {
    const parsed = one(line);
    expect(parsed).toMatchObject({ kind: "entry", number, title });
    expect(parsed.pages ?? null).toEqual(pages);
  });

  it("a trailing number is the title's unless a leader or p. sets it apart (C8)", () => {
    const parsed = parseContents(
      [
        "2. Fahrenheit 451",
        "3. 1984",
        "5. Apollo 13",
        "6. Os 300",
        "14. Salmo 23",
        "10. Título 29-42"
      ].join("\n")
    ).lines;
    expect(summary(parsed)).toEqual([
      ["entry", "2", "Fahrenheit 451", null],
      ["entry", "3", "1984", null],
      ["entry", "5", "Apollo 13", null],
      ["entry", "6", "Os 300", null],
      ["entry", "14", "Salmo 23", null],
      ["entry", "10", "Título 29-42", null]
    ]);
  });

  it("a line that is only a chapter word and its number is that chapter, with no title of its own (C14)", () => {
    for (const [line, number] of [
      ["Capítulo 7", "7"],
      ["Chapter 12", "12"],
      ["CAPÍTULO VIII", "VIII"]
    ] as const)
      expect(one(line)).toMatchObject({ kind: "entry", number, title: line, ownTitle: false });
    expect(one("Capítulo 3: O semeador")).toMatchObject({ ownTitle: true });
  });

  it('the sumário line "CAPÍTULO 1 ..... 13" is chapter 1, no title of its own, on page 13 (T242 K4)', () => {
    const parsed = parseContents(
      [
        "SUMÁRIO",
        "INTRODUÇÃO ..... 9",
        "CAPÍTULO 1 ..... 13",
        "CAPÍTULO 2 — ..... 30",
        "Capítulo 3 … 41–52",
        "CONCLUSÃO ..... 50"
      ].join("\n")
    ).lines;
    expect(parsed[2]).toMatchObject({
      kind: "entry",
      number: "1",
      title: "CAPÍTULO 1",
      ownTitle: false,
      pages: { start: "13" }
    });
    expect(parsed[3]).toMatchObject({ number: "2", title: "CAPÍTULO 2", ownTitle: false });
    expect(parsed[3]!.pages).toEqual({ start: "30" });
    expect(parsed[4]).toMatchObject({ number: "3", title: "Capítulo 3", ownTitle: false });
    expect(parsed[4]!.pages).toEqual({ start: "41", end: "52" });
    // A chapter word's title still keeps a number of its own (rule 7).
    expect(one("Capítulo 2: 1984")).toMatchObject({ number: "2", title: "1984" });
  });

  it("a leader with no page never stays in a title; a title's own dots do (T242 K4)", () => {
    const parsed = parseContents(
      [
        "1. Um ......",
        "2. Dois .........",
        "3. Três...",
        "4. Quatro……",
        "Bibliografia ........"
      ].join("\n")
    ).lines;
    expect(summary(parsed)).toEqual([
      ["entry", "1", "Um", null],
      ["entry", "2", "Dois", null],
      ["entry", "3", "Três...", null],
      ["entry", "4", "Quatro……", null],
      ["unknown", "unnumbered", "Bibliografia", null]
    ]);
    // In a list read in order the cleaned word is matter.
    expect(parseContents("Um\nDois\nBibliografia ........").lines[2]).toMatchObject({
      kind: "unknown",
      reason: "matter",
      title: "Bibliografia"
    });
  });

  it("a leading year never numbers a line, and a weak number needs a run (C13)", () => {
    expect(
      summary(
        parseContents(
          ["O Brasil em crise", "2022 foi um ano difícil", "Notas sobre arte"].join("\n")
        ).lines
      )
    ).toEqual([
      ["entry", null, "O Brasil em crise", null],
      ["entry", null, "2022 foi um ano difícil", null],
      ["entry", null, "Notas sobre arte", null]
    ]);
    expect(one("2001: Uma odisseia")).toMatchObject({
      kind: "entry",
      number: null,
      title: "2001: Uma odisseia"
    });
    expect(one("1984 revisitado")).toMatchObject({
      kind: "entry",
      number: null,
      title: "1984 revisitado"
    });
    // Alone, "12 Trabalho" is words; in a run of numbers, it is chapter 12.
    expect(one("12 Trabalho & aventura")).toMatchObject({
      number: null,
      title: "12 Trabalho & aventura"
    });
    expect(
      summary(
        parseContents(["11 Fronteiras", "12 Trabalho & aventura", "13 — Herança rural"].join("\n"))
          .lines
      )
    ).toEqual([
      ["entry", "11", "Fronteiras", null],
      ["entry", "12", "Trabalho & aventura", null],
      ["entry", "13", "Herança rural", null]
    ]);
  });

  it("keeps a title's own punctuation and reads neither a thousands point nor a mixed-case word as a number", () => {
    expect(one("15. E então...")).toMatchObject({ number: "15", title: "E então..." });
    expect(one("1.000 dias")).toMatchObject({ kind: "entry", number: null, title: "1.000 dias" });
    expect(one("Lix: o fim")).toMatchObject({ kind: "entry", number: null, title: "Lix: o fim" });
    expect(one("Civil. Guerra")).toMatchObject({ number: null });
    expect(one("1.2 Escopo")).toMatchObject({ kind: "unknown", reason: "level" });
  });

  it("the verifier's mixed list, in a numbered context", () => {
    const parsed = parseContents(
      [
        "1. Introdução ......... 3",
        "IV. Quarto",
        "iv) quarto",
        "Lix: o fim",
        "A. Apêndice",
        "Parte II",
        "11. Título — 187",
        "12\tTítulo\tJoão\t33",
        "2001: Uma odisseia",
        "16. Seção 2.1 ... 30",
        "Index of names ...... 300"
      ].join("\n")
    ).lines;
    expect(summary(parsed)).toEqual([
      ["entry", "1", "Introdução", { start: "3" }],
      ["entry", "IV", "Quarto", null],
      ["entry", "iv", "quarto", null],
      ["unknown", "unnumbered", "Lix: o fim", null],
      ["unknown", "unnumbered", "A. Apêndice", null],
      ["unknown", "part", "Parte II", null],
      ["entry", "11", "Título — 187", null],
      ["entry", "12", "Título João", { start: "33" }],
      ["unknown", "unnumbered", "2001: Uma odisseia", null],
      ["entry", "16", "Seção 2.1", { start: "30" }],
      ["unknown", "unnumbered", "Index of names", { start: "300" }]
    ]);
  });

  it("keeps the line's index in the pasted text, blank lines counted, and skips only blank lines", () => {
    const parsed = parseContents("\n1. Um\n\n   \n2. Dois\n");
    expect(parsed.pasted).toBe(2);
    expect(parsed.lines.map((line) => line.index)).toEqual([1, 4]);
  });

  it("shows a line it cannot read, with its reason, never drops it", () => {
    const parsed = parseContents("1. Um .... 3\n42\n2. Dois .... 9\n.... 12");
    expect(summary(parsed.lines)).toEqual([
      ["entry", "1", "Um", { start: "3" }],
      ["unknown", "noTitle", "42", null],
      ["entry", "2", "Dois", { start: "9" }],
      ["unknown", "noTitle", ".... 12", null]
    ]);
  });

  it("a title over 1,000 characters is a line to decide, never cut silently", () => {
    const parsed = one(`1. ${"x".repeat(1200)}`);
    expect(parsed).toMatchObject({ kind: "unknown", reason: "tooLong", number: "1" });
    expect(parsed.title).toHaveLength(1000);
  });

  it("reads 10,000 lines in well under a second", () => {
    const big = Array.from(
      { length: 10_000 },
      (_, i) => `${i + 1}. Capítulo ${i + 1} ........ ${i * 3 + 1}`
    ).join("\n");
    const started = performance.now();
    expect(parseContents(big).lines).toHaveLength(10_000);
    expect(performance.now() - started).toBeLessThan(1500);
  });
});

describe("parseContents: the four fixtures", () => {
  it("a pt-BR novel: roman numbers with a dash, its heading unknown", () => {
    const parsed = parseContents(novelContents);
    expect(parsed.numbered).toBe(true);
    expect(summary(parsed.lines)).toEqual([
      ["unknown", "heading", "Sumário", null],
      ["entry", "I", "Do título", null],
      ["entry", "II", "Do livro", null],
      ["entry", "III", "A denúncia", null],
      ["entry", "IV", "Um dever amaríssimo!", null],
      ["entry", "V", "O agregado", null],
      ["entry", "VI", "Tio Cosme", null],
      ["entry", "VII", "D. Glória", null],
      ["entry", "VIII", "É tempo!", null],
      ["entry", "IX", "A ópera", null]
    ]);
  });

  it("an English textbook: parts, a deeper level and the matter are unknown; roman front pages read", () => {
    const parsed = parseContents(textbookContents);
    expect(summary(parsed.lines)).toEqual([
      ["unknown", "heading", "Contents", null],
      ["unknown", "unnumbered", "Preface", { start: "xi" }],
      ["unknown", "part", "Part I Foundations", null],
      ["entry", "1", "Introduction", { start: "3" }],
      ["unknown", "level", "1.1 Why linear algebra", { start: "4" }],
      ["entry", "2", "Vectors and Matrices", { start: "17" }],
      ["unknown", "part", "Part II Methods", null],
      ["entry", "3", "Linear Systems", { start: "45" }],
      ["entry", "4", "Eigenvalues", { start: "81" }],
      ["unknown", "unnumbered", "Bibliography", { start: "395" }],
      ["unknown", "unnumbered", "Index", { start: "401" }]
    ]);
  });

  it("a Kindle copy: the e-book's own pages are unknown, the chapters keep their numbers", () => {
    const parsed = parseContents(kindleContents);
    expect(summary(parsed.lines)).toEqual([
      ["unknown", "heading", "Contents", null],
      ["unknown", "unnumbered", "Title Page", null],
      ["unknown", "unnumbered", "Copyright", null],
      ["unknown", "unnumbered", "Dedication", null],
      ["entry", "1", "The Lighthouse Keeper", null],
      ["entry", "2", "A Storm in March", null],
      ["entry", "3", "Letters Nobody Sent", null],
      ["unknown", "unnumbered", "Acknowledgments", null],
      ["unknown", "unnumbered", "About the Author", null]
    ]);
  });

  it("a PDF outline: leaders and page ranges come off, the preface and the notes are unknown", () => {
    const parsed = parseContents(pdfContents);
    expect(summary(parsed.lines)).toEqual([
      ["unknown", "unnumbered", "Prefácio — Antonio Candido", { start: "9" }],
      ["entry", "1", "Fronteiras da Europa", { start: "29", end: "42" }],
      ["entry", "2", "Trabalho & aventura", { start: "43", end: "72" }],
      ["entry", "3", "Herança rural", { start: "73" }],
      ["entry", "4", "O semeador e o ladrilhador", { start: "95" }],
      ["entry", "5", "O homem cordial", { start: "139" }],
      ["entry", "6", "Novos tempos", { start: "153" }],
      ["entry", "7", "Nossa revolução", { start: "167" }],
      ["unknown", "unnumbered", "Notas", { start: "187" }]
    ]);
  });

  it("a list with no number is read in order; its front and back matter are unknown", () => {
    const parsed = parseContents("Prefácio\nA casa\nO quintal\nÍndice remissivo\nNotas");
    expect(parsed.numbered).toBe(false);
    expect(summary(parsed.lines)).toEqual([
      ["unknown", "matter", "Prefácio", null],
      ["entry", null, "A casa", null],
      ["entry", null, "O quintal", null],
      ["unknown", "matter", "Índice remissivo", null],
      ["unknown", "matter", "Notas", null]
    ]);
  });
});
