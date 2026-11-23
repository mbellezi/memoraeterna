import { describe, expect, it } from "vitest";
import { ContentsPlanSchema } from "@app/domain";

import { keptByPlan, parseContents, planOf, planText, type ParsedLine } from "./contents-parser";
import { kindleContents, novelContents, pdfContents, textbookContents } from "./contents-fixtures";

const summary = (lines: ParsedLine[]) =>
  lines.map((line) =>
    line.kind === "entry"
      ? ["entry", line.number, line.title, line.pages ?? null]
      : ["unknown", line.reason, line.title, line.pages ?? null]
  );

describe("parseContents: one line at a time", () => {
  it.each([
    ["1. Fronteiras da Europa", "1", "Fronteiras da Europa", null],
    ["1) Fronteiras", "1", "Fronteiras", null],
    ["12 Trabalho & aventura", "12", "Trabalho & aventura", null],
    ["3 — Herança rural", "3", "Herança rural", null],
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
    ["1 Introduction 3", "1", "Introduction", { start: "3" }],
    ["1. Fronteiras .... 029", "1", "Fronteiras", { start: "29" }]
  ])("%s", (line, number, title, pages) => {
    const [parsed] = parseContents(line).lines;
    expect(parsed).toMatchObject({ kind: "entry", number, title });
    expect(parsed?.pages ?? null).toEqual(pages);
  });

  it("keeps a title that ends in a number when no leader separates a page", () => {
    // A title line in a list read in order: "1984" is its title, not a page.
    const parsed = parseContents("Orwell e 1984\nA revolução dos bichos").lines;
    expect(parsed.map((line) => line.title)).toEqual(["Orwell e 1984", "A revolução dos bichos"]);
    expect(parsed.every((line) => line.kind === "entry" && !line.pages)).toBe(true);
  });

  it("never reads a word that starts like a chapter word as a number", () => {
    const parsed = parseContents("Chill in the air\nCapacity planning\nPart of the problem").lines;
    expect(parsed.every((line) => line.kind === "entry" && line.number === null)).toBe(true);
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

  it("makes a line longer than a title unknown", () => {
    const long = `1. ${"palavra ".repeat(200)}`;
    expect(parseContents(long).lines[0]).toMatchObject({ kind: "unknown", reason: "noTitle" });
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
      ["unknown", "part", "Part I  Foundations".replace(/\s+/gu, " "), null],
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

describe("planOf: what the preview saves", () => {
  it("keeps the recognised lines and leaves the unknown ones out unless the person decides", () => {
    const parsed = parseContents(pdfContents);
    const plain = planOf(parsed, {});
    expect(plain.problem).toBeNull();
    expect(plain.leftOut).toBe(2);
    expect(plain.entries.map((entry) => entry.number)).toEqual(["1", "2", "3", "4", "5", "6", "7"]);
    expect(ContentsPlanSchema.safeParse(plain.entries).success).toBe(true);

    const kept = planOf(parsed, { 0: { kind: "keep" }, 8: { kind: "number", value: "8" } });
    expect(kept.leftOut).toBe(0);
    expect(kept.entries[0]).toEqual({ title: "Prefácio — Antonio Candido", pages: { start: "9" } });
    expect(kept.entries.at(-1)).toEqual({ number: "8", title: "Notas", pages: { start: "187" } });
  });

  it("stops on two rows with one number, naming it, and on an empty plan", () => {
    const parsed = parseContents(pdfContents);
    expect(planOf(parsed, { 8: { kind: "number", value: "3" } }).problem).toEqual({
      kind: "sharedNumber",
      number: "3"
    });
    // "III" and "3" are one number.
    expect(planOf(parseContents("3. Um\nIII. Dois"), {}).problem).toEqual({
      kind: "sharedNumber",
      number: "III"
    });
    expect(planOf(parseContents("Sumário\nNotas .... 3"), {}).problem).toEqual({ kind: "empty" });
  });

  it("stops past the plan's 500 rows, with the count", () => {
    const text = Array.from({ length: 501 }, (_, index) => `${index + 1}. Capítulo`).join("\n");
    expect(planOf(parseContents(text), {}).problem).toEqual({ kind: "tooMany", count: 501 });
  });

  it("a typed number too long for the plan stops the save on that line", () => {
    const parsed = parseContents(pdfContents);
    expect(planOf(parsed, { 0: { kind: "number", value: "x".repeat(101) } }).problem).toEqual({
      kind: "badNumber",
      index: 0
    });
  });
});

describe("planText and keptByPlan: editing a saved plan", () => {
  it("a saved plan's text parses back to the same plan, its unnumbered rows kept", () => {
    const parsed = parseContents(pdfContents);
    const saved = planOf(parsed, { 0: { kind: "keep" } }).entries;
    const again = parseContents(planText(saved));
    const decisions = keptByPlan(again, saved);
    expect(planOf(again, decisions).entries).toEqual(saved);
  });

  it("a plan read in order parses back in order", () => {
    const saved = planOf(parseContents("A casa .... 3\nO quintal .... 9–14"), {}).entries;
    expect(saved).toEqual([
      { title: "A casa", pages: { start: "3" } },
      { title: "O quintal", pages: { start: "9", end: "14" } }
    ]);
    const again = parseContents(planText(saved));
    expect(planOf(again, keptByPlan(again, saved)).entries).toEqual(saved);
  });
});
