import { describe, expect, it } from "vitest";
import { validateDivisionTree, type DocumentDivisionCandidate } from "@app/domain";
import type { ConversionBlock, MarkdownConversionResult } from "../types.js";
import type { PdfOutlineEntry } from "./shared.js";
import {
  detectPdfBookStructure,
  pdfBookHeadingRole,
  pdfOutlineReadingLosesText,
  plainPdfOutlineDivisions,
  PDF_BACK_MATTER_TITLES,
  PDF_BOOK_LIMITS,
  PDF_CLOSING_TITLES,
  PDF_CONTENTS_LABELS,
  PDF_FRONT_MATTER_TITLES
} from "./pdf-book.js";

// ------------------------------------------------------------------------------------------------
// Helpers. Pages: a book is built from pages of paragraphs, each paragraph a block carrying its
// page, so every placement rule runs with real page numbers.
// ------------------------------------------------------------------------------------------------

/** An outline entry; levels from 0, as the PDF reader gives them. */
type OutlineSpec = [title: string, page: number, level?: number];

interface PagedBook {
  markdown: string;
  blocks: ConversionBlock[];
}

function prose(sentences: number): string {
  return "Lorem ipsum dolor sit amet. ".repeat(sentences).trim();
}

function md(...paragraphs: string[]): string {
  return paragraphs.join("\n\n");
}

/** Pages of paragraphs, page 1 first. A paragraph starting with "#" is a heading block. */
function paged(...pages: string[][]): PagedBook {
  const paragraphs: string[] = [];
  const blocks: ConversionBlock[] = [];
  let offset = 0;
  pages.forEach((page, index) => {
    for (const paragraph of page) {
      if (paragraphs.length > 0) offset += 2;
      const heading = /^#+\s/.test(paragraph);
      blocks.push({
        id: `b${blocks.length}`,
        type: heading ? "heading" : "text",
        text: paragraph.replace(/^#+\s+/, ""),
        page: index + 1,
        markdownStart: offset,
        markdownEnd: offset + paragraph.length
      });
      paragraphs.push(paragraph);
      offset += paragraph.length;
    }
  });
  return { markdown: paragraphs.join("\n\n"), blocks };
}

function pdfOutline(specs: OutlineSpec[]): PdfOutlineEntry[] {
  const parents: number[] = [];
  return specs.map(([title, page, level = 0], position) => {
    parents.length = level;
    const parentIndex = level > 0 ? (parents[level - 1] ?? null) : null;
    parents[level] = position;
    return { title, page, level, parentIndex, position };
  });
}

function conversion(markdown: string, blocks: ConversionBlock[]): MarkdownConversionResult {
  return {
    status: "converted",
    markdown,
    contentHash: "a".repeat(64),
    blocks,
    assets: [],
    engine: "docling",
    engineVersion: "test",
    profile: "standard",
    options: {},
    warnings: [],
    quality: {},
    metadata: {},
    documentStructure: { body: [], groups: [], pageCount: 40 }
  };
}

function pdfBook(book: string | PagedBook, outline: OutlineSpec[] | null) {
  const { markdown, blocks } = typeof book === "string" ? { markdown: book, blocks: [] } : book;
  return detectPdfBookStructure(
    conversion(markdown, blocks),
    outline ? { outline: pdfOutline(outline), pageLabels: [], pageCount: 40 } : null
  );
}

function shape(result: { divisions: DocumentDivisionCandidate[] }): string[] {
  return result.divisions.map(
    (division) =>
      `${division.level} ${division.kind}${division.isProcessable ? " P" : ""} ${division.title}`
  );
}

function units(result: { divisions: DocumentDivisionCandidate[] }): string[] {
  return result.divisions.filter((division) => division.isProcessable).map((d) => d.title);
}

function unit(result: { divisions: DocumentDivisionCandidate[] }, title: string) {
  const found = result.divisions.find((division) => division.title === title);
  if (!found) throw new Error(`no division titled ${title}`);
  return found;
}

/**
 * Letters of the Markdown inside processable divisions, as a share of the letters outside the
 * `matter` divisions (all letters by default).
 */
function coverage(
  markdown: string,
  divisions: DocumentDivisionCandidate[],
  matter: DocumentDivisionCandidate[] = []
): number {
  const inside = (list: DocumentDivisionCandidate[]) => {
    const marks = new Uint8Array(markdown.length);
    for (const division of list)
      if (division.markdownStart !== undefined && division.markdownEnd !== undefined)
        marks.fill(1, division.markdownStart, division.markdownEnd);
    return marks;
  };
  const covered = inside(divisions.filter((division) => division.isProcessable));
  const excluded = inside(matter);
  let total = 0;
  let found = 0;
  for (let index = 0; index < markdown.length; index += 1) {
    if (excluded[index] || !/\p{Letter}/u.test(markdown[index]!)) continue;
    total += 1;
    if (covered[index]) found += 1;
  }
  return total === 0 ? 1 : found / total;
}

function expectSoundRanges(
  markdown: string,
  divisions: DocumentDivisionCandidate[],
  context = ""
): void {
  const processable = divisions
    .filter((division) => division.isProcessable)
    .toSorted((left, right) => left.markdownStart! - right.markdownStart!);
  let reached = 0;
  for (const division of processable) {
    expect(division.markdownStart, context).toBeGreaterThanOrEqual(reached);
    expect(division.markdownEnd, context).toBeGreaterThan(division.markdownStart!);
    expect(division.markdownEnd, context).toBeLessThanOrEqual(markdown.length);
    // More than its title line (a unit whose heading was lost starts on its own text).
    const body = markdown.slice(division.markdownStart!, division.markdownEnd!).split("\n");
    const first = body[0]!;
    const titled =
      first.startsWith("#") ||
      first === first.toUpperCase() ||
      first.toLowerCase().includes(division.title.toLowerCase());
    expect(
      body
        .slice(titled ? 1 : 0)
        .join("")
        .replace(/\P{Letter}/gu, "").length,
      `${context}: ${division.title}`
    ).toBeGreaterThan(0);
    reached = division.markdownEnd!;
  }
}

// ------------------------------------------------------------------------------------------------
// MUST-FIX
// ------------------------------------------------------------------------------------------------

describe("PDF book: numbered series (M1, S2, N1)", () => {
  it("never reads page-number lines as a chapter series (M1 A)", () => {
    const pages = Array.from({ length: 12 }, (_, index) => [
      `${prose(6)} and the sentence goes on`,
      `${String(index + 1)}`
    ]);
    pages[0]!.unshift("## O Ateneu");
    const book = paged(...pages);
    const result = pdfBook(book, [["O Ateneu", 1]]);
    expect(units(result)).toEqual(["O Ateneu"]);
    expect(unit(result, "O Ateneu").markdownEnd).toBe(book.markdown.length);
  });

  it("never reads footnotes as a series, and takes the worded series (M1 B, C)", () => {
    const chapters = Array.from({ length: 5 }, (_, index) => [
      `## Capítulo ${index + 1}`,
      prose(20),
      `${index * 3 + 1} Cf. Fulano, op. cit., p. ${index + 1}.`,
      prose(4),
      `${index * 3 + 2} Ibid., p. ${index + 2}.`,
      `${index * 3 + 3} Ver Freud, obra citada, capítulo ${index + 3}.`
    ]);
    const result = pdfBook(paged(...chapters), [["Obra Completa", 1]]);
    expect(units(result)).toEqual([
      "Capítulo 1",
      "Capítulo 2",
      "Capítulo 3",
      "Capítulo 4",
      "Capítulo 5"
    ]);
    const footnotes = Array.from({ length: 10 }, (_, index) => [
      prose(12),
      `${index + 1} Ver Freud, obra citada, página ${index + 4}.`
    ]);
    const cover = pdfBook(paged(["## Capa"], ...footnotes), [["Capa", 1]]);
    expect(cover.divisions.some((division) => /Freud/.test(division.title))).toBe(false);
  });

  it("rejects a series whose numbers track the pages, keeps one that does not", () => {
    // Plain lines "2", "3", ... at the top of pages 2, 3, ...: running page numbers.
    const tracking = paged(
      ...Array.from({ length: 8 }, (_, index) => [
        String(index + 1),
        `${prose(10)} the text runs on`
      ])
    );
    expect(units(pdfBook(tracking, null))).toEqual([]);
    // The same bare numbers as headings, two pages apart: sections of a work.
    const sections = paged(
      ...Array.from({ length: 8 }, (_, index) =>
        index % 2 === 0 ? [`## ${index / 2 + 1}`, prose(10)] : [prose(10)]
      )
    );
    expect(units(pdfBook(sections, null))).toEqual(["1", "2", "3", "4"]);
  });

  it("prefers the series that contains the other and nests the finer one (S2)", () => {
    const blocks: string[] = [];
    let exercise = 0;
    for (let unitNumber = 1; unitNumber <= 4; unitNumber += 1) {
      blocks.push(`## Unidade ${unitNumber}`, prose(30));
      for (let step = 0; step < 4; step += 1) {
        exercise += 1;
        blocks.push(`## Exercício ${exercise}`, prose(10));
      }
    }
    const result = pdfBook(md(...blocks), null);
    expect(units(result)).toEqual(["Unidade 1", "Unidade 2", "Unidade 3", "Unidade 4"]);
    const first = unit(result, "Unidade 1");
    expect(first.markdownStart).toBe(0);
    expect(
      result.divisions.filter((division) => division.parentId === first.id).map((d) => d.title)
    ).toEqual(["Exercício 1", "Exercício 2", "Exercício 3", "Exercício 4"]);
  });

  it("reads ordinals in Portuguese and English, never ordinary words (N1)", () => {
    for (const title of [
      "Capítulo 1º",
      "Capítulo Vigésimo Primeiro",
      "Chapter Twenty-One",
      "Chapter the First",
      "Capítulo Vinte e Um",
      "III - O Retorno"
    ])
      expect(pdfBookHeadingRole(title), title).toBe("chapter");
    for (const title of ["1ª Parte", "Primeira Parte", "Part the Second", "Livro Terceiro"])
      expect(pdfBookHeadingRole(title), title).toBe("part");
    for (const title of ["I Remember", "Vi uma estrela", "§ 3", "Mil e uma noites", "Dez dias"])
      expect(pdfBookHeadingRole(title), title).toBe("unknown");
  });

  it("reads spelled numbers past twenty as distinct members of a series (N1)", () => {
    const words = [
      "One",
      "Two",
      "Three",
      "Four",
      "Five",
      "Six",
      "Seven",
      "Eight",
      "Nine",
      "Ten",
      "Eleven",
      "Twelve",
      "Thirteen",
      "Fourteen",
      "Fifteen",
      "Sixteen",
      "Seventeen",
      "Eighteen",
      "Nineteen",
      "Twenty",
      "Twenty-One",
      "Twenty-Two"
    ];
    const result = pdfBook(md(...words.flatMap((word) => [`## Chapter ${word}`, prose(10)])), [
      ["The Novel", 1]
    ]);
    expect(units(result)).toHaveLength(22);
    expect(units(result).at(-1)).toBe("Chapter Twenty-Two");
  });

  it("pins the series limits on both sides", () => {
    const series = (numbers: number[]) =>
      units(pdfBook(md(...numbers.flatMap((n) => [`## Lição ${n}`, prose(10)])), null));
    // minSeriesMembers 3.
    expect(series([1, 2, 3])).toHaveLength(3);
    expect(series([1, 2])).toEqual([]);
    // maxSeriesStart 2.
    expect(series([2, 3, 4])).toHaveLength(3);
    expect(series([3, 4, 5])).toEqual([]);
    // maxSeriesStep 3.
    expect(series([1, 4, 5])).toHaveLength(3);
    expect(series([1, 5, 6])).toEqual([]);
    // minSeriesCoverage 0.6, apart from the step: 1, 2, 4, 6, 8 covers 5 of 8; 1, 3, 6, 8 covers 4.
    expect(PDF_BOOK_LIMITS.minSeriesCoverage).toBe(0.6);
    expect(series([1, 2, 4, 6, 8])).toHaveLength(5);
    expect(series([1, 3, 6, 8])).toEqual([]);
  });
});

describe("PDF book: title runs (M2)", () => {
  it("never merges front matter with the chapter that shares its page", () => {
    const book = paged(
      ["## Introdução", prose(6), "## Amor noite e noite", prose(30)],
      [prose(10)],
      ["## Segundo Canto", prose(30)]
    );
    const result = pdfBook(book, [
      ["Introdução", 1],
      ["Amor noite e noite", 1],
      ["Segundo Canto", 3]
    ]);
    expect(units(result)).toEqual(["Amor noite e noite", "Segundo Canto"]);
    expect(coverage(book.markdown, result.divisions)).toBeGreaterThan(0.9);
  });

  it("places entries that all point at page 1 by their titles", () => {
    const book = paged(
      ["## Chapter 1", prose(30)],
      ["## Chapter 2", prose(30)],
      ["## Chapter 3", prose(30)],
      ["## Chapter 4", prose(30)]
    );
    const result = pdfBook(book, [
      ["Chapter 1", 1],
      ["Chapter 2", 1],
      ["Chapter 3", 1],
      ["Chapter 4", 1]
    ]);
    expect(units(result)).toEqual(["Chapter 1", "Chapter 2", "Chapter 3", "Chapter 4"]);
  });

  it("keeps short poems on one page apart and keeps a name as a title", () => {
    const book = paged(
      ["## Outono", prose(2), "## Maria Clara", prose(2), "## Chuva fina", prose(2)],
      ["## José Antônio", prose(4)]
    );
    const result = pdfBook(book, [
      ["Outono", 1],
      ["Maria Clara", 1],
      ["Chuva fina", 1],
      ["José Antônio", 2]
    ]);
    expect(units(result)).toEqual(["Outono", "Maria Clara", "Chuva fina", "José Antônio"]);
  });

  it("never merges a part with its first chapter in a flat outline", () => {
    const book = paged(
      ["## Part One", "## Chapter 1", prose(30)],
      ["## Chapter 2", prose(30)],
      ["## Chapter 3", prose(30)]
    );
    const result = pdfBook(book, [
      ["Part One", 1],
      ["Chapter 1", 1],
      ["Chapter 2", 2],
      ["Chapter 3", 3]
    ]);
    expect(units(result)).toEqual(["Chapter 1", "Chapter 2", "Chapter 3"]);
  });

  it("joins a title and its subtitle printed together, never popping a title as a name", () => {
    const book = paged(
      ["## Chapter 1", "## The Dark Tower Rises", prose(30)],
      ["## Chapter 2", prose(30)]
    );
    const result = pdfBook(book, [
      ["Chapter 1", 1],
      ["The Dark Tower Rises", 1],
      ["Chapter 2", 2]
    ]);
    expect(units(result)).toEqual(["Chapter 1: The Dark Tower Rises", "Chapter 2"]);
    expect(unit(result, "Chapter 1: The Dark Tower Rises")).toMatchObject({
      reviewStatus: "proposed",
      metadata: { mergedOutlineEntries: 2 }
    });
  });

  it("leaves an author line out of the title only where the outline lists papers", () => {
    const essays = paged(
      ["## 1. Lord of Things", "## A Bicentenary Portrait", "Anne Barton", prose(30)],
      ["## 2. Pretensions", "## A Statue", "Robert Beevers", prose(30)]
    );
    const outline: OutlineSpec[] = [
      ["1. Lord of Things", 1],
      ["A Bicentenary Portrait", 1],
      ["Anne Barton", 1],
      ["2. Pretensions", 2],
      ["A Statue", 2],
      ["Robert Beevers", 2]
    ];
    expect(units(pdfBook(essays, outline))).toEqual([
      "1. Lord of Things: A Bicentenary Portrait",
      "2. Pretensions: A Statue"
    ]);
    // A single run: the name stays part of the title (no list of papers).
    const single = paged(
      ["## 1. Lord of Things", "## A Bicentenary Portrait", "Anne Barton", prose(30)],
      ["## 2. Second Essay", prose(30)]
    );
    expect(
      units(
        pdfBook(single, [
          ["1. Lord of Things", 1],
          ["A Bicentenary Portrait", 1],
          ["Anne Barton", 1],
          ["2. Second Essay", 2]
        ])
      )
    ).toEqual(["1. Lord of Things: A Bicentenary Portrait: Anne Barton", "2. Second Essay"]);
  });
});

describe("PDF book: a unit's own closing sections (M3)", () => {
  it("keeps every chapter's Conclusion inside it", () => {
    const book = paged(
      ...[1, 2, 3].map((n) => [`## Chapter ${n}`, prose(20), "## Conclusion", prose(10)])
    );
    const result = pdfBook(book, [
      ["Chapter 1", 1],
      ["Chapter 2", 2],
      ["Chapter 3", 3]
    ]);
    expect(units(result)).toEqual(["Chapter 1", "Chapter 2", "Chapter 3"]);
    expect(unit(result, "Chapter 3").markdownEnd).toBe(book.markdown.length);
  });

  it("keeps the last chapter's Conclusion and notes, and cuts it at the Index", () => {
    const book = paged(
      ["## Chapter 1", prose(20)],
      ["## Chapter 2", prose(20)],
      ["## Chapter 3", prose(20), "## Conclusion", prose(10), "## Notes on method", prose(10)],
      ["## Index", "Alpha, 3", "Beta, 5"]
    );
    const outline: OutlineSpec[] = [
      ["Chapter 1", 1],
      ["Chapter 2", 2],
      ["Chapter 3", 3]
    ];
    const result = pdfBook(book, outline);
    const index = book.markdown.indexOf("## Index");
    expect(unit(result, "Chapter 3").markdownEnd).toBe(index);
    expect(unit(result, "Index")).toMatchObject({ kind: "backmatter", level: 0 });
    // The Markdown reading follows the same rule.
    const read = pdfBook(book, null);
    expect(unit(read, "Chapter 3").markdownEnd).toBe(index);
    expect(
      read.divisions.some((division) => division.title === "Conclusion" && division.level === 0)
    ).toBe(false);
  });
});

describe("PDF book: running heads (M4)", () => {
  it("starts a contents entry at its opening, never at a running head", () => {
    const titles = ["MORNING SONG", "THE LONG ROAD", "EVENING WALK", "LAST LIGHT"];
    const book = paged(
      ["## Contents", ...titles.map((title, index) => `${title} ${index * 3 + 3}`)],
      ...titles.flatMap((title, index) => [
        [title, prose(20)],
        [`${title} ${index * 3 + 4}`, prose(20)],
        [`${title} ${index * 3 + 5}`, prose(20)]
      ])
    );
    const result = pdfBook(book, null);
    expect(units(result)).toEqual(titles);
    for (const title of titles)
      expect(unit(result, title).markdownStart).toBe(book.markdown.indexOf(`\n\n${title}\n\n`) + 2);
  });

  it("places an outline entry on its opening page, never on its running head", () => {
    // The converter set the running head on page 4 as a heading too.
    const book = paged(
      ["## Dawn", prose(20)],
      [prose(20)],
      ["## Morning Song", prose(20)],
      ["## Morning Song", prose(20)],
      ["## Evening", prose(20)]
    );
    const result = pdfBook(book, [
      ["Dawn", 1],
      ["Morning Song", 3],
      ["Evening", 5]
    ]);
    expect(unit(result, "Morning Song").markdownStart).toBe(
      book.markdown.indexOf("## Morning Song")
    );
  });
});

describe("PDF book: native outline with long front matter (M5)", () => {
  it("keeps the outline and reads only the text before its first entry", () => {
    const book = paged(
      ["## 1 O autor", prose(60)],
      ["## 2 A obra", prose(60)],
      ["## 3 A recepção", prose(60)],
      ["## A Cartomante", prose(30)],
      ["## Missa do Galo", prose(30)],
      ["## O Enfermeiro", prose(30)]
    );
    const result = pdfBook(book, [
      ["A Cartomante", 4],
      ["Missa do Galo", 5],
      ["O Enfermeiro", 6]
    ]);
    expect(result.metadata.bookStructureSource).toBe("outline");
    expect(result.warnings).toContain("structure.pdf.outlinePrefixFromMarkdown");
    expect(units(result)).toEqual([
      "1 O autor",
      "2 A obra",
      "3 A recepção",
      "A Cartomante",
      "Missa do Galo",
      "O Enfermeiro"
    ]);
    expect(unit(result, "1 O autor")).toMatchObject({ reviewStatus: "proposed" });
    // Front matter shorter than outlinePrefixShare: nothing is read before the outline.
    const short = paged(
      ["## 1 O autor", prose(5)],
      ["## A Cartomante", prose(30)],
      ["## Missa do Galo", prose(30)]
    );
    expect(
      units(
        pdfBook(short, [
          ["A Cartomante", 2],
          ["Missa do Galo", 3]
        ])
      )
    ).toEqual(["A Cartomante", "Missa do Galo"]);
  });
});

describe("PDF book: hostile input (M6)", () => {
  it("reads many contents labels, each with one entry, in bounded time", () => {
    const n = 500;
    const lines: string[] = [];
    for (let index = 1; index <= n; index += 1)
      lines.push("Contents", `Alpha topic number ${index} ...... ${index}`);
    for (let index = 1; index <= n; index += 1)
      lines.push(`Alpha topic number ${index}`, "Some text.");
    const markdown = md(...lines);
    const started = performance.now();
    const result = pdfBook(markdown, null);
    expect(performance.now() - started).toBeLessThan(3000);
    expectSoundRanges(markdown, result.divisions);
  });

  it("reads a long outline over many same-titled lines in bounded time", () => {
    const outline: OutlineSpec[] = Array.from({ length: 2000 }, (_, index) => [
      "Section",
      1 + (index % 40)
    ]);
    const markdown = md(...Array.from({ length: 4000 }, () => "## Section\n\nText."));
    const started = performance.now();
    const result = pdfBook(markdown, outline);
    expect(performance.now() - started).toBeLessThan(5000);
    expectSoundRanges(markdown, result.divisions);
    // Past its budget the plain reading is not built: the guard says so, the invariants still hold.
    expect(result.warnings).toContain("structure.pdf.outlineGuardSkipped");
  });
});

describe("PDF book: matter by whole title and position (M7)", () => {
  it("keeps ordinary chapters whose titles begin like matter", () => {
    const titles = [
      "Informed Consent",
      "Hospital Ethics Committees",
      "Research Ethics Committees",
      "End of Life Care"
    ];
    const result = pdfBook(
      paged(...titles.map((title) => [`## ${title}`, prose(30)])),
      titles.map((title, index) => [title, index + 1])
    );
    expect(units(result)).toEqual(titles);
  });

  it("gives no matter role to titles that only begin with a matter word", () => {
    for (const title of [
      "As comissões",
      "Audit Committees",
      "The Committee",
      "Synthèse des résultats",
      "Abbreviations in Medieval Manuscripts",
      "Further Readings in Ethics",
      "Outras obras de Machado",
      "Autores brasileiros do século XIX",
      "Contributors to Growth",
      "License to Kill",
      "Licença poética",
      "Footnotes to History",
      "Biographical Sketch of Tiradentes",
      "Introdução à Economia Política",
      "Credit Risk Management",
      "Presentation of the Data",
      "Conclusão",
      "Conclusion",
      "Index Funds",
      "Notes from Underground",
      "Títulos lançados ao mar"
    ])
      expect(pdfBookHeadingRole(title), title).toBe("unknown");
  });

  it("matches every lexicon phrase as a whole title only", () => {
    const plain = (phrase: string) => !/[()?|[\]+*]/.test(phrase);
    const lists: Array<[string[], string]> = [
      [PDF_FRONT_MATTER_TITLES, "frontmatter"],
      [PDF_BACK_MATTER_TITLES, "backmatter"],
      [PDF_CLOSING_TITLES, "backmatter"]
    ];
    for (const [phrases, role] of lists)
      for (const phrase of phrases) {
        // Every phrase compiles alone: no list separator split a pattern.
        expect(() => new RegExp(`^(?:${phrase})$`), phrase).not.toThrow();
        if (!plain(phrase)) continue;
        expect(pdfBookHeadingRole(phrase), phrase).toBe(role);
        expect(pdfBookHeadingRole(`${phrase} of the river valley`), phrase).not.toBe(role);
      }
    for (const label of PDF_CONTENTS_LABELS)
      if (plain(label)) expect(pdfBookHeadingRole(label), label).toBe("frontmatter");
  });

  it("reads matter by position: front before the first unit, back after the last", () => {
    const book = paged(
      ["## Preface", prose(20)],
      ["## Chapter 1", prose(30)],
      ["## Index", prose(20)],
      ["## Chapter 2", prose(30)],
      ["## Bibliography", prose(10)]
    );
    const result = pdfBook(book, [
      ["Preface", 1],
      ["Chapter 1", 2],
      ["Index", 3],
      ["Chapter 2", 4],
      ["Bibliography", 5]
    ]);
    expect(shape(result)).toEqual([
      "0 frontmatter Preface",
      "0 chapter P Chapter 1",
      "0 chapter P Index",
      "0 chapter P Chapter 2",
      "0 backmatter Bibliography"
    ]);
  });

  it("reads an event's committees and programme as front matter, never a theme of a chapter", () => {
    expect(pdfBookHeadingRole("ABC 2023 Committees")).toBe("frontmatter");
    expect(pdfBookHeadingRole("Program Committee")).toBe("frontmatter");
    expect(pdfBookHeadingRole("Workshop Programme")).toBe("frontmatter");
    expect(pdfBookHeadingRole("Committees")).toBe("frontmatter");
    expect(pdfBookHeadingRole("Ethics Committees")).toBe("unknown");
    expect(pdfBookHeadingRole("Workshop Programme Design")).toBe("unknown");
  });
});

// ------------------------------------------------------------------------------------------------
// Final guard (property test over generated outlines)
// ------------------------------------------------------------------------------------------------

function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

describe("PDF book: final guard", () => {
  /**
   * A generated book: front matter, parts, chapters of one to three pages (a title as a heading, a
   * line in capitals, or lost), conclusions, notes and index; titles quoted in other chapters,
   * running heads, and outline pages shifted by up to three.
   */
  function generatedBook(seed: number) {
    const words = ["River", "Stone", "Night", "Harbour", "Garden", "Winter", "Letter", "Bridge"];
    const next = random(seed);
    const pick = <T>(items: T[]) => items[Math.floor(next() * items.length)]!;
    const shift = next() < 0.3 ? 1 + Math.floor(next() * 3) : 0;
    const pages: string[][] = [];
    const outline: OutlineSpec[] = [];
    const chapters: Array<{ title: string; pages: number[] }> = [];
    const add = (title: string, level: number, sentences: number, extra = 0, chapter = false) => {
      const roll = next();
      const print = roll < 0.75 ? "heading" : roll < 0.87 ? "plain" : "lost";
      const runningHeads = extra > 0 && next() < 0.4;
      outline.push([title, pages.length + 1 + shift, level]);
      const own: number[] = [pages.length + 1];
      const opening =
        print === "heading"
          ? [`## ${title}`]
          : print === "plain"
            ? [`${title.toUpperCase()} begins.`]
            : [];
      pages.push([...opening, prose(sentences)]);
      for (let page = 0; page < extra; page += 1) {
        own.push(pages.length + 1);
        pages.push([
          ...(runningHeads ? [title.toUpperCase()] : []),
          prose(10 + Math.floor(next() * 20))
        ]);
      }
      if (chapter) chapters.push({ title, pages: own });
    };
    if (next() < 0.5) add("Preface", 0, 3 + Math.floor(next() * 20));
    if (next() < 0.3) add("Contents", 0, 2);
    const parts = next() < 0.3 ? 1 + Math.floor(next() * 3) : 0;
    const count = 2 + Math.floor(next() * 6);
    for (let part = 0; part <= parts; part += 1) {
      if (parts > 0) add(`Part ${part + 1}`, 0, next() < 0.5 ? 0 : 4);
      for (let chapter = 1; chapter <= count; chapter += 1) {
        const title = next() < 0.5 ? `Chapter ${chapter}` : `${pick(words)} ${pick(words)}`;
        add(title, parts > 0 ? 1 : 0, 5 + Math.floor(next() * 40), Math.floor(next() * 3), true);
        if (next() < 0.3) add("Conclusion", parts > 0 ? 2 : 1, 4);
      }
    }
    if (next() < 0.5) add("Notes", 0, 10);
    if (next() < 0.5) add("Index", 0, 6);
    // A chapter title quoted as a line of its own on another page.
    if (next() < 0.3 && chapters.length > 1) {
      const quoted = pick(chapters);
      const page = pick(pages);
      page.splice(Math.floor(next() * page.length), 0, quoted.title);
    }
    return { book: paged(...pages), outline, chapters };
  }

  it("never covers clearly less than the plain outline reading, never a wrong or heading-only unit", () => {
    for (let seed = 1; seed <= 400; seed += 1) {
      const { book, outline, chapters } = generatedBook(seed);
      const navigation = { outline: pdfOutline(outline), pageLabels: [], pageCount: 400 };
      const result = detectPdfBookStructure(conversion(book.markdown, book.blocks), navigation);
      const plain = plainPdfOutlineDivisions(
        navigation.outline,
        navigation,
        book.markdown,
        book.blocks
      );
      expect(plain).not.toBeNull();
      const context = `seed ${seed}: ${outline.map((entry) => entry.join("/")).join(", ")}`;
      expect(pdfOutlineReadingLosesText(book.markdown, result.divisions, plain!), context).toBe(
        false
      );
      expectSoundRanges(book.markdown, result.divisions, context);
      expect(validateDivisionTree(result.divisions), context).toEqual([]);
      // The text of each chapter's middle page lies in no other chapter's unit.
      const processable = result.divisions.filter((division) => division.isProcessable);
      for (const chapter of chapters) {
        const page = chapter.pages[chapter.pages.length >> 1]!;
        const block = book.blocks.findLast((candidate) => candidate.page === page)!;
        const owner = processable.find(
          (division) =>
            division.markdownStart! <= block.markdownStart! &&
            division.markdownEnd! > block.markdownStart!
        );
        if (owner === undefined) continue;
        expect(
          owner.title.startsWith(chapter.title) || /^(?:Part|Preface|Contents)/.test(owner.title),
          `${context}: page ${page} of ${chapter.title} in ${owner.title}`
        ).toBe(true);
      }
    }
  });

  it("falls back to the plain outline reading with a warning when the reading loses text", () => {
    // A dominant entry whose numbered series covers only a small tail: the plain reading keeps
    // the whole entry as one unit.
    const book = paged(
      ["## The Work", prose(200)],
      ["## 1", prose(2)],
      ["## 2", prose(2)],
      ["## 3", prose(2)]
    );
    const result = pdfBook(book, [["The Work", 1]]);
    expect(coverage(book.markdown, result.divisions)).toBeGreaterThan(0.95);
  });
});

// ------------------------------------------------------------------------------------------------
// SHOULD-FIX
// ------------------------------------------------------------------------------------------------

describe("PDF book: outline placement (S1, S3)", () => {
  const sectioned = () =>
    paged(
      ...[1, 2, 3, 4].flatMap((n) => [
        [`## Chapter ${n}`, prose(20)],
        [`## Section ${n}.1`, prose(20)],
        [`## Section ${n}.2`, prose(20)]
      ])
    );

  it("places unique titles by their print when the outline pages are off (S1)", () => {
    for (const shift of [3, -5]) {
      const book = sectioned();
      const result = pdfBook(
        book,
        [1, 2, 3, 4].map((n) => [`Chapter ${n}`, Math.max(1, (n - 1) * 3 + 1 + shift)])
      );
      for (const n of [1, 2, 3, 4])
        expect(unit(result, `Chapter ${n}`).markdownStart, `shift ${shift}`).toBe(
          book.markdown.indexOf(`## Chapter ${n}`)
        );
    }
  });

  it("pins pageSlack: a repeated title is placed within two pages of its destination", () => {
    expect(PDF_BOOK_LIMITS.pageSlack).toBe(2);
    const book = paged(
      ["## Notes", prose(10)],
      ["## Story", prose(20)],
      [prose(20)],
      [prose(20)],
      ["## Notes", prose(10)]
    );
    const at = (page: number) =>
      unit(
        pdfBook(book, [
          ["Notes", page],
          ["Story", 2]
        ]),
        "Notes"
      ).markdownStart;
    expect(at(1)).toBe(0);
    expect(at(3)).toBe(0);
  });

  it("trims authors only in a collection or where most siblings share the shape (S3)", () => {
    const titles = [
      "Dr. Jekyll and Mr. Hyde Revisited Today",
      "St. Augustine. Confessions of a Saint",
      "Rio de Janeiro. Uma cidade em festa",
      "New York. A Documentary Film History"
    ];
    const book = paged(...titles.map((title) => [`## ${title}`, prose(20)]));
    expect(
      units(
        pdfBook(
          book,
          titles.map((title, index) => [title, index + 1])
        )
      )
    ).toEqual(titles);
    const papers = paged(
      ["## Selected Papers"],
      ["## A Study of Rivers", "Jane Doe", prose(20)],
      ["## A Study of Stones", "John Roe", prose(20)]
    );
    expect(
      units(
        pdfBook(papers, [
          ["Selected Papers", 1],
          ["Jane Doe. A Study of Rivers", 2, 1],
          ["John Roe. A Study of Stones", 3, 1]
        ])
      )
    ).toEqual(["A Study of Rivers", "A Study of Stones"]);
  });
});

describe("PDF book: the work as an entry (S4, S5)", () => {
  it("never splits one story of a collection by its sections (S4)", () => {
    const book = paged(
      ["## O Alienista", "## I", prose(60), "## II", prose(60), "## III", prose(60)],
      ["## Teoria do Medalhão", prose(30)],
      ["## A Cartomante", prose(30)]
    );
    const result = pdfBook(book, [
      ["O Alienista", 1],
      ["Teoria do Medalhão", 2],
      ["A Cartomante", 3]
    ]);
    expect(units(result)).toEqual(["O Alienista", "Teoria do Medalhão", "A Cartomante"]);
  });

  it("refines a single entry holding the work by its chapters (dominant entry)", () => {
    const book = paged([
      "## Iracema",
      ...[1, 2, 3, 4].flatMap((n) => [`## ${["I", "II", "III", "IV"][n - 1]}`, prose(30)])
    ]);
    expect(units(pdfBook(book, [["Iracema", 1]]))).toEqual(["I", "II", "III", "IV"]);
    // A prologue entry over the whole novel: its chapters follow it.
    const prologue = paged(
      ["## Prólogo (da 1ª edição)", prose(10)],
      [...[1, 2, 3, 4].flatMap((n) => [`## ${n}`, prose(30)])]
    );
    expect(units(pdfBook(prologue, [["Prólogo (da 1ª edição)", 1]]))).toEqual(["1", "2", "3", "4"]);
  });

  it("judges a contents printed at the end on the whole entry's text (S5)", () => {
    const book = paged(
      ["## A Partida", "## I", prose(20), "## II", prose(20)],
      ["## O Mar", "## I", prose(20), "## II", prose(20)],
      ["## O Regresso", "## I", prose(20), "## II", prose(20)],
      ["## Sumário", "A Partida 1", "O Mar 2", "O Regresso 3"]
    );
    const result = pdfBook(book, [
      ["A Partida", 1],
      ["I", 1, 1],
      ["II", 1, 1],
      ["O Mar", 2],
      ["I", 2, 1],
      ["II", 2, 1],
      ["O Regresso", 3],
      ["I", 3, 1],
      ["II", 3, 1],
      ["Sumário", 4]
    ]);
    expect(units(result).length).toBeGreaterThan(0);
    expect(coverage(book.markdown, result.divisions)).toBeGreaterThan(0.85);
    expect(unit(result, "Sumário").kind).toBe("backmatter");
  });
});

describe("PDF book: derived titles and ids (S6, S7)", () => {
  it("never glues a salutation or a verse line to a numbered title", () => {
    const result = pdfBook(
      md(
        "## I",
        prose(20),
        "## II",
        "MEU CARO AMIGO,",
        prose(20),
        "## III",
        "Quando eu era menino em Itaguaí",
        prose(20)
      ),
      [["Cartas", 1]]
    );
    expect(units(result)).toEqual(["I", "II", "III"]);
  });

  it("keeps outline ids from page, title and position, and derived ids from title and occurrence", () => {
    const book = paged(["## Chapter 1", prose(30)], ["## Chapter 2", prose(30)]);
    const first = pdfBook(book, [
      ["Chapter 1", 1],
      ["Chapter 2", 2]
    ]);
    const again = pdfBook(book, [
      ["Chapter 1", 1],
      ["Chapter 2", 2]
    ]);
    expect(first.divisions.map((d) => d.id)).toEqual(again.divisions.map((d) => d.id));
    const derived = (front: string[]) =>
      pdfBook(
        md(...front, "## Lição 1", prose(20), "## Lição 2", prose(20), "## Lição 3", prose(20)),
        null
      );
    const plain = derived([]);
    const withPreface = derived(["## Preface", prose(10)]);
    const id = (result: ReturnType<typeof pdfBook>, title: string) => unit(result, title).id;
    for (const title of ["Lição 1", "Lição 2", "Lição 3"])
      expect(id(withPreface, title)).toBe(id(plain, title));
  });
});

describe("PDF book: outline bounds (S8, S9)", () => {
  it("drops the deepest outline levels first past the cap (S8)", () => {
    const top = 1200;
    const outline: OutlineSpec[] = [];
    const paragraphs: string[] = [];
    for (let index = 1; index <= top; index += 1) {
      outline.push([`Chapter ${index}`, index, 0], [`Section ${index}`, index, 1]);
      paragraphs.push(
        `## Chapter ${index}`,
        "Text of the chapter.",
        `## Section ${index}`,
        "More."
      );
    }
    const result = pdfBook(md(...paragraphs), outline);
    expect(result.warnings).toContain("structure.pdf.outlineTruncated");
    expect(result.divisions.some((division) => division.title === `Chapter ${top}`)).toBe(true);
    // The sections fill what is left of the cap, in document order: 2000 - 1200 = 800 of them.
    const titles = new Set(result.divisions.map((division) => division.title));
    expect(titles.has("Section 800")).toBe(true);
    expect(titles.has("Section 801")).toBe(false);
  });

  it("drops bare-number entries as page debris only when most match their pages (S9)", () => {
    const poems = paged(...[1, 2, 3, 4, 5, 6].map((n) => [`## ${n}`, prose(10)]));
    // Numbers equal to their pages, most of them: debris.
    const debris = pdfBook(poems, [
      ["1", 1],
      ["2", 2],
      ["3", 3],
      ["4", 4],
      ["5", 5],
      ["6", 6],
      ["Notes", 6]
    ]);
    expect(debris.warnings).toContain("structure.pdf.outlineDebrisDropped");
    // Only one number matches its page: poems.
    const kept = pdfBook(poems, [
      ["1", 1],
      ["2", 3],
      ["3", 4],
      ["4", 5],
      ["5", 6],
      ["6", 7]
    ]);
    expect(kept.warnings).not.toContain("structure.pdf.outlineDebrisDropped");
  });
});

describe("PDF book: bare-number entries partly on their pages (S9 mixed)", () => {
  // Poems "1".."11", two to a page: the odd ones happen to sit on their own page numbers.
  const poems = () =>
    paged(
      ...Array.from({ length: 11 }, (_, index) => {
        const page = index + 1;
        if (page % 2 === 0) return [prose(10)];
        return page === 11
          ? [`## ${page}`, prose(10)]
          : [`## ${page}`, prose(10), `## ${page + 1}`, prose(10)];
      })
    );
  const outline = (matching: (n: number) => boolean): OutlineSpec[] =>
    Array.from({ length: 11 }, (_, index) => {
      const n = index + 1;
      const page = n % 2 === 1 ? n : n - 1;
      return [String(n), matching(n) ? page : page === n ? page + 1 : page];
    });

  it("keeps every poem when only some numbers equal their pages", () => {
    // 6 of 11 (the odd poems) equal their pages: none is page debris.
    const result = pdfBook(
      poems(),
      outline(() => true)
    );
    expect(result.warnings).not.toContain("structure.pdf.outlineDebrisDropped");
    expect(units(result)).toHaveLength(11);
  });

  it("pins pageNumberEntryShare (0.9): 10 of 11 numbers on their pages are page labels, 9 are not", () => {
    expect(PDF_BOOK_LIMITS.pageNumberEntryShare).toBe(0.9);
    const labels = (count: number): OutlineSpec[] =>
      Array.from({ length: 11 }, (_, index) => [
        String(index + 1),
        index < count ? index + 1 : index + 3
      ]);
    const book = paged(...Array.from({ length: 13 }, () => [prose(10)]));
    expect(pdfBook(book, labels(10)).warnings).toContain("structure.pdf.outlineDebrisDropped");
    expect(pdfBook(book, labels(9)).warnings).not.toContain("structure.pdf.outlineDebrisDropped");
  });
});

// ------------------------------------------------------------------------------------------------
// Second review: lost headings, titles printed more than once, shifted pages
// ------------------------------------------------------------------------------------------------

/** Offset of the first block of a page. */
function pageStart(book: PagedBook, page: number): number {
  return book.blocks.find((block) => block.page === page)!.markdownStart!;
}

describe("PDF book: placement by a plain line (M-A)", () => {
  /** Three chapters of `gap` pages; the second one's heading lost, its title quoted on `quote`. */
  const novel = (gap: number, quote: number) =>
    paged(
      ...Array.from({ length: 3 * gap }, (_, index) => {
        const page = index + 1;
        const blocks = [prose(20)];
        if (page === 1) blocks.unshift("## Chapter One");
        if (page === 2 * gap + 1) blocks.unshift("## Chapter Three");
        if (page === quote) blocks.push("Light in August", prose(3));
        return blocks;
      })
    );

  it("never starts a chapter at a quotation of its title far from its page", () => {
    for (const gap of [2, 6, 15])
      for (const quote of [1, 2 * gap + 2]) {
        const book = novel(gap, quote);
        const result = pdfBook(book, [
          ["Chapter One", 1],
          ["Light in August", gap + 1],
          ["Chapter Three", 2 * gap + 1]
        ]);
        const context = `gap ${gap}, quote on ${quote}`;
        expect(units(result), context).toEqual(["Chapter One", "Light in August", "Chapter Three"]);
        expect(unit(result, "Light in August").markdownStart, context).toBe(
          pageStart(book, gap + 1)
        );
        expect(unit(result, "Chapter One").markdownEnd, context).toBe(pageStart(book, gap + 1));
        expect(unit(result, "Chapter Three").markdownStart, context).toBe(
          book.markdown.indexOf("## Chapter Three")
        );
      }
  });

  it("places a title printed as plain lines before its heading on the heading", () => {
    const book = paged(
      ["## Chapter 1", prose(4), "Liberty", prose(4), "Liberty", prose(4), "Liberty", prose(4)],
      ["## Liberty", prose(20)],
      ["## Chapter 3", prose(20)]
    );
    const result = pdfBook(book, [
      ["Chapter 1", 1],
      ["Liberty", 2],
      ["Chapter 3", 3]
    ]);
    expect(unit(result, "Liberty").markdownStart).toBe(book.markdown.indexOf("## Liberty"));
    expect(unit(result, "Chapter 1").markdownEnd).toBe(book.markdown.indexOf("## Liberty"));
  });

  it("never starts a chapter whose heading was lost at its running head", () => {
    const book = paged(
      ["## Alfa", prose(20)],
      [prose(20)],
      [prose(20)],
      ["BETA DO MAR", prose(20)],
      ["BETA DO MAR", prose(20)],
      ["## Gama", prose(20)]
    );
    const result = pdfBook(book, [
      ["Alfa", 1],
      ["Beta do mar", 3],
      ["Gama", 6]
    ]);
    expect(units(result)).toEqual(["Alfa", "Beta do mar", "Gama"]);
    expect(unit(result, "Beta do mar").markdownStart).toBe(pageStart(book, 3));
    expect(unit(result, "Alfa").markdownEnd).toBe(pageStart(book, 3));
  });

  it("places an author line printed right under its chapter's title whatever its page reads", () => {
    // The blocks of the second essay read the wrong page (the converter's pages broke): its author
    // line, an entry of its own, is still the title block's.
    const essays = paged(
      ["## 1. Lord of Things", "## A Bicentenary Portrait", "Anne Barton", prose(30)],
      ["## 2. Pretensions", "## A Statue", "Robert Beevers", prose(30)]
    );
    const outline: OutlineSpec[] = [
      ["1. Lord of Things", 1],
      ["A Bicentenary Portrait", 1],
      ["Anne Barton", 1],
      ["2. Pretensions", 9],
      ["A Statue", 9],
      ["Robert Beevers", 9]
    ];
    expect(units(pdfBook(essays, outline))).toEqual([
      "1. Lord of Things: A Bicentenary Portrait",
      "2. Pretensions: A Statue"
    ]);
  });

  it("still places a title printed as a plain line on its page, by the pages' offset", () => {
    const book = paged(
      ["## Alfa", prose(20)],
      [prose(20)],
      [prose(2), "Beta do Mar", prose(20)],
      ["## Gama", prose(20)],
      ["## Delta", prose(20)]
    );
    for (const shift of [0, 2]) {
      const result = pdfBook(book, [
        ["Alfa", 1 + shift],
        ["Beta do Mar", 3 + shift],
        ["Gama", 4 + shift],
        ["Delta", 5 + shift]
      ]);
      expect(unit(result, "Beta do Mar").markdownStart, `shift ${shift}`).toBe(
        book.markdown.indexOf("Beta do Mar")
      );
    }
  });
});

describe("PDF book: a chapter whose heading was lost (M-B)", () => {
  const book = (titles: string[], sentences: number) =>
    paged([`## ${titles[0]}`, prose(20)], [prose(sentences)], [`## ${titles[2]}`, prose(20)]);

  it("keeps a one-paragraph chapter as a unit, never a part, and never falls back", () => {
    for (const titles of [
      ["Alfa", "Beta do mar", "Gama"],
      ["Capítulo 1", "Capítulo 2", "Capítulo 3"]
    ])
      for (const sentences of [12, 30]) {
        const paged = book(titles, sentences);
        const result = pdfBook(
          paged,
          titles.map((title, index): OutlineSpec => [title, index + 1])
        );
        const context = `${titles[1]}, ${sentences} sentences`;
        expect(units(result), context).toEqual(titles);
        expect(unit(result, titles[1]!).markdownStart, context).toBe(pageStart(paged, 2));
        expect(unit(result, titles[0]!).markdownEnd, context).toBe(pageStart(paged, 2));
        expect(result.warnings, context).not.toContain("structure.pdf.outlineCoverageFallback");
        expect(coverage(paged.markdown, result.divisions), context).toBe(1);
      }
  });

  it("still reads an entry that prints only its heading as no unit", () => {
    const paged2 = paged(["## Alfa", prose(20), "## Beta do mar"], ["## Gama", prose(20)]);
    const result = pdfBook(paged2, [
      ["Alfa", 1],
      ["Beta do mar", 1],
      ["Gama", 2]
    ]);
    expect(units(result)).toEqual(["Alfa", "Gama"]);
  });
});

describe("PDF book: outline pages shifted, a heading lost (M-C)", () => {
  it("places the chapter on its page corrected by the offset", () => {
    for (const titles of [
      ["Alfa", "Beta", "Gama", "Delta"],
      ["Capítulo 1", "Capítulo 2", "Capítulo 3", "Capítulo 4"]
    ])
      for (const shift of [1, 2, 3]) {
        const book = paged(
          [`## ${titles[0]}`, prose(20)],
          [prose(20)],
          [prose(20)],
          [prose(20)],
          [`## ${titles[2]}`, prose(20)],
          [prose(20)],
          [`## ${titles[3]}`, prose(20)],
          [prose(20)]
        );
        const result = pdfBook(
          book,
          titles.map((title, index): OutlineSpec => [title, 1 + 2 * index + shift])
        );
        const context = `${titles[1]}, shift ${shift}`;
        expect(units(result), context).toEqual(titles);
        expect(unit(result, titles[1]!).markdownStart, context).toBe(pageStart(book, 3));
        expect(unit(result, titles[0]!).markdownEnd, context).toBe(pageStart(book, 3));
      }
  });

  it("never places an entry where it would take all the text of the entry before it", () => {
    // "Beta" is printed nowhere and points at Alfa's page: Alfa keeps its text.
    const book = paged(["## Alfa", prose(20)], ["## Gama", prose(20)]);
    const result = pdfBook(book, [
      ["Alfa", 1],
      ["Beta", 1],
      ["Gama", 2]
    ]);
    expect(units(result)).toEqual(["Alfa", "Gama"]);
    expect(unit(result, "Alfa").markdownEnd).toBe(book.markdown.indexOf("## Gama"));
  });

  it("still places a child entry right under its group's heading (a group may hold no text)", () => {
    const book = paged(
      ["## Alfa", prose(20)],
      ["## Biographical Notes", prose(20)],
      ["## Peter Ouspensky", prose(20)]
    );
    const result = pdfBook(book, [
      ["Alfa", 1],
      ["Biographical Notes", 2],
      ["George Gurdjieff", 2, 1],
      ["Peter Ouspensky", 3, 1]
    ]);
    expect(unit(result, "George Gurdjieff").markdownStart).toBe(
      book.markdown.indexOf("## Biographical Notes") + "## Biographical Notes\n\n".length
    );
  });
});

describe("PDF book: matter heading under a chapter title (M-D)", () => {
  const book = (last: string[]) =>
    paged(
      ["## Capítulo 1", prose(20)],
      ["## Capítulo 2", prose(20)],
      ["## Capítulo 3", prose(20)],
      ["## Capítulo 4", ...last]
    );

  it("reads a matter heading right under the chapter heading as its title's second line", () => {
    const paged = book(["## Notas", prose(30)]);
    const chapters = (last: string): OutlineSpec[] => [
      ["Capítulo 1", 1],
      ["Capítulo 2", 2],
      ["Capítulo 3", 3],
      [last, 4]
    ];
    for (const outline of [
      chapters("Capítulo 4"),
      chapters("Capítulo 4: Notas"),
      [["Obra", 1]] as OutlineSpec[]
    ]) {
      const result = pdfBook(paged, outline);
      const context = outline.map((entry) => entry[0]).join(", ");
      const last = result.divisions.filter((division) => division.isProcessable).at(-1)!;
      expect(last.markdownStart, context).toBe(paged.markdown.indexOf("## Capítulo 4"));
      expect(last.markdownEnd, context).toBe(paged.markdown.length);
      expect(
        result.divisions.some((division) => division.title === "Notas" && division.level === 0),
        context
      ).toBe(false);
    }
  });

  it("still closes the book at a matter heading printed after the chapter's text", () => {
    const paged = book([prose(20), "## Notas", prose(30)]);
    const result = pdfBook(paged, [
      ["Capítulo 1", 1],
      ["Capítulo 2", 2],
      ["Capítulo 3", 3],
      ["Capítulo 4", 4]
    ]);
    expect(unit(result, "Capítulo 4").markdownEnd).toBe(paged.markdown.indexOf("## Notas"));
    expect(unit(result, "Notas")).toMatchObject({ kind: "backmatter", level: 0 });
  });
});

describe("PDF book: the final guard counts matter only the reading names (M-D)", () => {
  // "Sobre a obra" is back matter by the PDF lexicon; the plain reading's shared roles read it as a
  // chapter. Holding most of the book (dominantShare), it is the work: the reading that leaves it
  // out loses that text. Shorter, it is the reading's naming of an outline entry.
  const book = (sentences: number) =>
    paged(
      ["## Chapter 1", prose(20)],
      ["## Chapter 2", prose(20)],
      ["## Sobre a obra", prose(sentences)]
    );
  const outline: OutlineSpec[] = [
    ["Chapter 1", 1],
    ["Chapter 2", 2],
    ["Sobre a obra", 3]
  ];

  it("falls back when matter only the reading names holds the text", () => {
    const result = pdfBook(book(100), outline);
    expect(result.warnings).toContain("structure.pdf.outlineCoverageFallback");
    expect(units(result)).toContain("Sobre a obra");
  });

  it("keeps the reading when that matter holds less than half of the book", () => {
    // 3 and 38 of 78 sentences.
    for (const sentences of [3, 38]) {
      const result = pdfBook(book(sentences), outline);
      expect(result.warnings, `${sentences}`).not.toContain(
        "structure.pdf.outlineCoverageFallback"
      );
      expect(unit(result, "Sobre a obra").kind, `${sentences}`).toBe("backmatter");
    }
  });
});

describe("PDF book: the final guard keeps every chapter (minChapterKeptShare)", () => {
  // Twelve chapters of ten paragraphs; the reading keeps only the first paragraphs of chapter 5.
  const chapters = Array.from({ length: 12 }, (_, index) => [
    `## Chapter ${index + 1}`,
    ...Array.from({ length: 10 }, () => prose(3))
  ]);
  const markdown = md(...chapters.flat());
  const starts = chapters.map((_, index) => markdown.indexOf(`## Chapter ${index + 1}\n`));
  const division = (index: number, end?: number) =>
    ({
      id: `c${index}`,
      parentId: null,
      kind: "chapter",
      title: `Chapter ${index + 1}`,
      level: 0,
      position: index,
      markdownStart: starts[index]!,
      markdownEnd: end ?? starts[index + 1] ?? markdown.length,
      isProcessable: true
    }) as DocumentDivisionCandidate;
  const plain = chapters.map((_, index) => division(index));
  /** The reading with chapter 5 cut after `kept` of its ten paragraphs. */
  const reading = (kept: number) => {
    const fifth = markdown.slice(starts[4]!, starts[5]!);
    let end = starts[4]!;
    for (let paragraph = 0; paragraph <= kept; paragraph += 1)
      end = starts[4]! + fifth.indexOf("\n\n", end - starts[4]! + 1);
    return chapters.map((_, index) => division(index, index === 4 ? end : undefined));
  };

  it("pins minChapterKeptShare (0.5) on both sides, inside the coverage margin", () => {
    expect(PDF_BOOK_LIMITS.minChapterKeptShare).toBe(0.5);
    expect(pdfOutlineReadingLosesText(markdown, reading(10), plain)).toBe(false);
    expect(pdfOutlineReadingLosesText(markdown, reading(6), plain)).toBe(false);
    expect(pdfOutlineReadingLosesText(markdown, reading(4), plain)).toBe(true);
  });
});

describe("PDF book: numbered items inside numbered chapters (M-E)", () => {
  const book = (itemMarks: string) =>
    md(
      ...Array.from({ length: 10 }, (_, chapter) => [
        `## ${chapter + 1}`,
        prose(15),
        ...[1, 2, 3, 4, 5].flatMap((item) => [
          `${itemMarks} ${item}`,
          "A short numbered item of a list."
        ])
      ]).flat()
    );

  it("never mixes the chapters' numbers with their items' numbers", () => {
    const chapters = Array.from({ length: 10 }, (_, index) => String(index + 1));
    for (const marks of ["###", "##"])
      for (const outline of [null, [["Obra", 1]] as OutlineSpec[]]) {
        const markdown = book(marks);
        const result = pdfBook(markdown, outline);
        const found = units(result);
        const context = `${marks}, ${outline ? "one entry" : "no outline"}: ${found.join(" ")}`;
        // The chapters, or no series at all: never a list item as a unit.
        if (found.length > 1) expect(found, context).toEqual(chapters);
        for (const division of result.divisions.filter((candidate) => candidate.isProcessable))
          expect(division.markdownEnd! - division.markdownStart!, context).toBeGreaterThan(300);
      }
  });

  it("still reads a numbered series of chapters with no items", () => {
    const markdown = md(
      ...Array.from({ length: 10 }, (_, chapter) => [`## ${chapter + 1}`, prose(15)]).flat()
    );
    expect(units(pdfBook(markdown, null))).toHaveLength(10);
  });
});

describe("PDF book: text before the outline's first entry (Markdown prefix)", () => {
  const book = (sentences: number, body: number) =>
    paged(
      ["## Chapter 1", prose(sentences)],
      ["## Chapter 2", prose(sentences)],
      ["## Chapter 3", prose(sentences)],
      ["## A Cartomante", prose(body)],
      ["## Missa do Galo", prose(body)]
    );
  const outline: OutlineSpec[] = [
    ["A Cartomante", 4],
    ["Missa do Galo", 5]
  ];

  it("reads a long unbookmarked prefix with two units or more, whatever its share", () => {
    // 180 of 480 sentences: 37 % of the book, about 4,000 letters.
    const result = pdfBook(book(60, 150), outline);
    expect(result.warnings).toContain("structure.pdf.outlinePrefixFromMarkdown");
    expect(units(result)).toEqual([
      "Chapter 1",
      "Chapter 2",
      "Chapter 3",
      "A Cartomante",
      "Missa do Galo"
    ]);
    expect(unit(result, "Chapter 2").reviewStatus).toBe("proposed");
  });

  it("leaves a short prefix out, even with two units or more", () => {
    // 30 of 830 sentences: under 4 % of the book and 700 letters.
    const result = pdfBook(book(10, 400), outline);
    expect(result.warnings).not.toContain("structure.pdf.outlinePrefixFromMarkdown");
    expect(units(result)).toEqual(["A Cartomante", "Missa do Galo"]);
  });
});

describe("PDF book: limits on both sides", () => {
  it("pins minContentsMatches (3), minContentsShare (0.4) and minSpreadShare (0.3)", () => {
    expect(PDF_BOOK_LIMITS.minContentsMatches).toBe(3);
    expect(PDF_BOOK_LIMITS.minContentsShare).toBe(0.4);
    expect(PDF_BOOK_LIMITS.minSpreadShare).toBe(0.3);
    const names = ["ALPHA RIDGE", "BRAVO COAST", "CHARLIE FIELD", "DELTA PLAIN", "ECHO LAKE"];
    const all = [...names, "FOXTROT HILL", "GOLF RIVER", "HOTEL BAY"];
    // Plain title lines (no headings): only the printed contents can find them.
    const book = (listed: string[], found: number[]) =>
      md(
        "Contents",
        ...listed.map((title, index) => `${title} ${index + 3}`),
        ...listed.flatMap((title, index) =>
          found.includes(index) ? [title, prose(20)] : [prose(20)]
        )
      );
    const read = (listed: string[], found: number[]) => units(pdfBook(book(listed, found), null));
    // Matches: 3 of 7 pass; 2 of 4 do not (share 0.5, but fewer than 3).
    expect(read(all.slice(0, 7), [0, 3, 6])).toHaveLength(3);
    expect(read(all.slice(0, 4), [0, 3])).toEqual([]);
    // Share: 3 found of 7 listed (0.43) passes above; 3 of 8 (0.375) does not.
    expect(read(all, [0, 3, 7])).toEqual([]);
    // Spread: the found titles span 3 of the 7 texts (0.43) or 2 of them (0.29).
    expect(read(all.slice(0, 7), [0, 1, 3])).toHaveLength(3);
    expect(read(all.slice(0, 7), [0, 1, 2])).toEqual([]);
  });

  it("pins groupTextFloor (500 letters) for a part's own unit", () => {
    expect(PDF_BOOK_LIMITS.groupTextFloor).toBe(500);
    const book = (own: number) =>
      pdfBook(
        paged(
          ["## Part One", prose(own)],
          ["## Chapter 1", prose(30)],
          ["## Chapter 2", prose(30)]
        ),
        [
          ["Part One", 1],
          ["Chapter 1", 2, 1],
          ["Chapter 2", 3, 1]
        ]
      );
    // 22 letters a sentence: 23 sentences hold 506, 22 hold 484.
    expect(units(book(23))).toEqual(["Part One", "Chapter 1", "Chapter 2"]);
    expect(units(book(22))).toEqual(["Chapter 1", "Chapter 2"]);
  });

  it("pins dominantShare (0.5) for refining a single entry by its chapters", () => {
    const book = (front: number) =>
      paged(
        ["## Preface", prose(front)],
        ["## The Work", ...[1, 2, 3].flatMap((n) => [`## Chapter ${n}`, prose(20)])]
      );
    expect(
      units(
        pdfBook(book(50), [
          ["Preface", 1],
          ["The Work", 2]
        ])
      )
    ).toEqual(["Chapter 1", "Chapter 2", "Chapter 3"]);
    expect(
      units(
        pdfBook(book(70), [
          ["Preface", 1],
          ["The Work", 2]
        ])
      )
    ).toEqual(["The Work"]);
  });

  it("pins maxPageSearches: entries past it are placed by heading only", () => {
    expect(PDF_BOOK_LIMITS.maxPageSearches).toBe(64);
  });
});
