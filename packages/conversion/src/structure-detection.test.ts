import { describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import { validateDivisionTree, type DocumentDivisionCandidate } from "@app/domain";

import type { ConversionBlock, MarkdownConversionResult } from "./types.js";
import {
  detectEpubStructure,
  detectMarkdownStructure,
  detectPdfBookStructure,
  detectPdfStructure,
  PDF_BOOK_LIMITS,
  readPdfPageCount,
  type PdfOutlineEntry
} from "./structure-detection.js";

describe("structure detection", () => {
  it("reads EPUB 3 navigation and preserves nested navigation", () => {
    const epub = zipSync({
      "META-INF/container.xml": strToU8(
        '<?xml version="1.0"?><container><rootfiles><rootfile full-path="EPUB/package.opf"/></rootfiles></container>'
      ),
      "EPUB/package.opf": strToU8(
        '<package><manifest><item id="nav" href="nav.xhtml" properties="nav" media-type="application/xhtml+xml"/><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/></spine></package>'
      ),
      "EPUB/nav.xhtml": strToU8(
        '<html xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol><li><a href="c1.xhtml">Chapter 1</a><ol><li><a href="c1.xhtml#s1">Section A</a></li></ol></li></ol></nav></body></html>'
      ),
      "EPUB/c1.xhtml": strToU8(
        '<html><body><h1>Chapter 1</h1><p>Text</p><h2 id="s1">Section A</h2></body></html>'
      )
    });
    const result = detectEpubStructure(epub, "book");
    expect(result.divisions).toHaveLength(2);
    expect(result.divisions[0]?.kind).toBe("chapter");
    expect(result.divisions[1]?.parentId).toBe(result.divisions[0]?.id);
    expect(result.overallConfidence).toBeGreaterThan(0.9);
  });

  it("rejects EPUB traversal paths", () => {
    const epub = zipSync({
      "META-INF/container.xml": strToU8(
        '<container><rootfiles><rootfile full-path="../package.opf"/></rootfiles></container>'
      )
    });
    expect(() => detectEpubStructure(epub)).toThrow("epub_path_traversal_rejected");
  });

  it("aligns EPUB navigation to canonical Markdown instead of XHTML text offsets", () => {
    const epub = epubWithNavigation(
      [
        '<li><a href="front.xhtml">Contents</a></li>',
        '<li><a href="part.xhtml">Part One</a><ol>',
        '<li><a href="chapter-1.xhtml">Chapter One</a><ol><li><a href="chapter-1.xhtml#detail">A detail</a></li></ol></li>',
        '<li><a href="chapter-2.xhtml">Chapter Two</a></li>',
        "</ol></li>"
      ].join("")
    );
    const markdown = [
      "# Contents",
      "",
      "Part One",
      "Chapter One",
      "A detail",
      "Chapter Two",
      "",
      "# PART ONE",
      "",
      "# Chapter One",
      "",
      "Opening.",
      "",
      "## A detail",
      "",
      "Detail text.",
      "",
      "# Chapter Two",
      "",
      "Second chapter."
    ].join("\n");
    const result = detectEpubStructure(epub, "book", epubConversion(markdown));
    const [contents, part, chapterOne, detail, chapterTwo] = result.divisions;

    expect(result.detectorVersion).toBe("epub-navigation-markdown-v3");
    expect(result.warnings).toEqual([]);
    expect([contents?.kind, part?.kind, chapterOne?.kind, detail?.kind, chapterTwo?.kind]).toEqual([
      "frontmatter",
      "part",
      "chapter",
      "subsection",
      "chapter"
    ]);
    expect(result.divisions.map((division) => division.isProcessable)).toEqual([
      false,
      false,
      true,
      false,
      true
    ]);
    expect(chapterOne?.markdownStart).toBe(markdown.lastIndexOf("# Chapter One"));
    expect(chapterOne?.markdownEnd).toBe(markdown.lastIndexOf("# Chapter Two"));
    expect(detail?.parentId).toBe(chapterOne?.id);
    expect(chapterTwo?.markdownEnd).toBe(markdown.length);
    expect(validateDivisionTree(result.divisions)).toEqual([]);
  });

  it("aligns headingless EPUB Markdown and skips duplicate table-of-contents titles", () => {
    const epub = epubWithNavigation(
      [
        '<li><a href="chapter-1.xhtml">Chapter One</a></li>',
        '<li><a href="chapter-2.xhtml">Chapter Two</a></li>'
      ].join("")
    );
    const markdown = [
      "CONTENTS",
      "Chapter One",
      "Chapter Two",
      "",
      "Chapter One",
      "Body one.",
      "",
      "Chapter Two",
      "Body two."
    ].join("\n");
    const result = detectEpubStructure(epub, "book", epubConversion(markdown));

    expect(result.divisions[0]?.markdownStart).toBe(markdown.lastIndexOf("Chapter One"));
    expect(result.divisions[1]?.markdownStart).toBe(markdown.lastIndexOf("Chapter Two"));
    expect(result.divisions.every((division) => division.isProcessable)).toBe(true);
    expect(validateDivisionTree(result.divisions)).toEqual([]);
  });

  it("detects Markdown heading boundaries", () => {
    const result = detectMarkdownStructure("# Chapter 1\n\nText\n\n## Detail\n\nMore", "book");
    expect(result.divisions.map((division) => division.kind)).toEqual(["chapter", "subsection"]);
    expect(result.divisions[1]?.parentId).toBe(result.divisions[0]?.id);
  });

  it("segments bookmarkless PDF books from canonical Markdown when Docling block offsets saturate", async () => {
    const markdown = [
      "## PREFACE",
      "",
      "Preface.",
      "",
      "## PART ONE",
      "",
      "## Chapter 1",
      "",
      "## First Principles",
      "",
      "Chapter one.",
      "",
      "## REFERENCES FOR SUPPLEMENTARY READING",
      "",
      "References.",
      "",
      "## Chapter 2",
      "",
      "## The Path",
      "",
      "Chapter two.",
      "",
      "## Appendix I",
      "",
      "Appendix."
    ].join("\n");
    const specs: PaperBlockSpec[] = [
      ["PREFACE", 3, 50],
      ["PART ONE", 5, 50],
      ["Chapter 1", 7, 50],
      ["First Principles", 7, 50],
      ["REFERENCES FOR SUPPLEMENTARY READING", 12, 50],
      ["Chapter 2", 15, 50],
      ["The Path", 15, 50],
      ["Appendix I", 22, 50]
    ];
    const blocks = paperBlocks(markdown, specs).map((block) => ({
      ...block,
      markdownStart: markdown.length,
      markdownEnd: markdown.length
    }));
    const result = await detectPdfStructure(paperConversion(markdown, blocks, 24), "book");

    expect(
      result.divisions.map((division) => [division.title, division.kind, division.level])
    ).toEqual([
      ["PREFACE", "frontmatter", 0],
      ["PART ONE", "part", 0],
      ["Chapter 1: First Principles", "chapter", 1],
      ["Chapter 2: The Path", "chapter", 1],
      ["Appendix I", "appendix", 0]
    ]);
    expect(
      result.divisions
        .filter((division) => division.isProcessable)
        .map((division) => division.title)
    ).toEqual(["Chapter 1: First Principles", "Chapter 2: The Path", "Appendix I"]);
    expect(
      result.divisions.every((division) => division.markdownEnd! > division.markdownStart!)
    ).toBe(true);
    expect(validateDivisionTree(result.divisions)).toEqual([]);
  });

  it("ignores printed contents and recovers missing Roman book chapters after summaries", async () => {
    const markdown = [
      "## I - The model of variants",
      "",
      "## II - Pendulums",
      "",
      "## III - The wave of success",
      "",
      "## IV - Balance",
      "",
      "## V - Induced transition",
      "",
      "## PREFACE",
      "",
      "Opening.",
      "",
      "## 一 Model of variants",
      "",
      "Chapter one.",
      "",
      "## SUMMARY",
      "",
      "Summary one.",
      "",
      "## Pendulums and their destructive action",
      "",
      "Chapter two.",
      "",
      "## SUMMARY",
      "",
      "Summary two.",
      "",
      "## III The wave of success",
      "",
      "Chapter three.",
      "",
      "## SUMMARY",
      "",
      "Summary three.",
      "",
      "## The balance of opposing forces",
      "",
      "Chapter four.",
      "",
      "## SUMMARY",
      "",
      "Summary four.",
      "",
      "## V Induced transition",
      "",
      "Chapter five."
    ].join("\n");
    const blocks = paperBlocks(markdown, [
      ["I - The model of variants", 2, 50],
      ["II - Pendulums", 2, 50],
      ["III - The wave of success", 2, 50],
      ["IV - Balance", 2, 50],
      ["V - Induced transition", 2, 50],
      ["PREFACE", 5, 50],
      ["一 Model of variants", 12, 50],
      ["SUMMARY", 42, 50],
      ["Pendulums and their destructive action", 53, 50],
      ["SUMMARY", 86, 50],
      ["III The wave of success", 94, 50],
      ["SUMMARY", 106, 50],
      ["The balance of opposing forces", 111, 50],
      ["SUMMARY", 176, 50],
      ["V Induced transition", 183, 50]
    ]);
    const result = await detectPdfStructure(paperConversion(markdown, blocks, 214), "book");

    expect(
      result.divisions
        .filter((division) => division.isProcessable)
        .map((division) => division.title)
    ).toEqual([
      "一 Model of variants",
      "II - Pendulums",
      "III The wave of success",
      "IV - Balance",
      "V Induced transition"
    ]);
    expect(
      result.divisions
        .filter((division) => division.isProcessable)
        .map((division) => division.startPage)
    ).toEqual([12, 53, 94, 111, 183]);
    expect(validateDivisionTree(result.divisions)).toEqual([]);
  });

  it("recognizes multilingual stanzas as chapters but ignores stanza headings inside the glossary", async () => {
    const markdown = [
      "## INTRODUÇÃO",
      "",
      "Opening.",
      "",
      "## PARTE I",
      "",
      "## ESTÂNCIA I",
      "",
      "First text.",
      "",
      "## ESTÂNCIA II",
      "",
      "Second text.",
      "",
      "## ESTÂNCIA III",
      "",
      "## O despertar",
      "",
      "Commentary.",
      "",
      "## BIBLIOGRAFIA",
      "",
      "References.",
      "",
      "## GLOSSÁRIO",
      "",
      "## ESTÂNCIA I",
      "",
      "Definition."
    ].join("\n");
    const blocks = paperBlocks(markdown, [
      ["INTRODUÇÃO", 4, 50],
      ["PARTE I", 10, 50],
      ["ESTÂNCIA I", 12, 50],
      ["ESTÂNCIA II", 18, 50],
      ["ESTÂNCIA III", 24, 50],
      ["O despertar", 24, 50],
      ["BIBLIOGRAFIA", 40, 50],
      ["GLOSSÁRIO", 44, 50],
      ["ESTÂNCIA I", 45, 50]
    ]);
    const result = await detectPdfStructure(paperConversion(markdown, blocks, 50), "book");

    expect(
      result.divisions
        .filter((division) => division.isProcessable)
        .map((division) => division.title)
    ).toEqual(["ESTÂNCIA I", "ESTÂNCIA II", "ESTÂNCIA III: O despertar"]);
    expect(result.divisions.at(-1)?.title).toBe("GLOSSÁRIO");
    expect(validateDivisionTree(result.divisions)).toEqual([]);
  });

  it("segments concatenated chapter markers in a scanned book after its printed contents", async () => {
    const markdown = [
      "## SUMARIO",
      "",
      "## CAPITULOI",
      "",
      "## CAPITULOII",
      "",
      "## CAPITULOIII",
      "",
      "## CAPITULOIV",
      "",
      "## NOTAEXPLICATTVA",
      "",
      "Note.",
      "",
      "## CAPITULOI",
      "",
      "One.",
      "",
      "## CAPITULOII",
      "",
      "Two.",
      "",
      "## CAPITULOⅢI",
      "",
      "Three.",
      "",
      "## CAPITULOIV",
      "",
      "Four."
    ].join("\n");
    const blocks = paperBlocks(markdown, [
      ["SUMARIO", 4, 50],
      ["CAPITULOI", 4, 50],
      ["CAPITULOII", 4, 50],
      ["CAPITULOIII", 4, 50],
      ["CAPITULOIV", 4, 50],
      ["NOTAEXPLICATTVA", 12, 50],
      ["CAPITULOI", 14, 50],
      ["CAPITULOII", 37, 50],
      ["CAPITULOⅢI", 60, 50],
      ["CAPITULOIV", 83, 50]
    ]);
    const result = await detectPdfStructure(paperConversion(markdown, blocks, 100), "book");

    expect(
      result.divisions
        .filter((division) => division.isProcessable)
        .map((division) => division.title)
    ).toEqual(["CAPITULO I", "CAPITULO II", "CAPITULO III", "CAPITULO IV"]);
    expect(
      result.divisions
        .filter((division) => division.isProcessable)
        .map((division) => division.startPage)
    ).toEqual([14, 37, 60, 83]);
    expect(validateDivisionTree(result.divisions)).toEqual([]);
  });

  it("aligns same-page PDF outline siblings independently and processes paper sections, not the root", async () => {
    const markdown = [
      "## ORIGINAL ARTICLE",
      "",
      "## Paper title",
      "",
      "Metadata.",
      "",
      "## Abstract",
      "",
      "Abstract text.",
      "",
      "## Introduction",
      "",
      "Introduction text."
    ].join("\n");
    const blocks = paperBlocks(markdown, [
      ["ORIGINAL ARTICLE", 1, 50],
      ["Paper title", 1, 50],
      ["Abstract", 1, 50],
      ["Introduction", 1, 50]
    ]);
    const result = await detectPdfStructure(
      paperConversion(markdown, blocks, 2),
      "paper",
      pdfWithNestedOutline("Paper title", ["Abstract", "Introduction"])
    );

    expect(
      result.divisions.map((division) => [
        division.title,
        division.markdownStart,
        division.markdownEnd
      ])
    ).toEqual([
      // The single root titled as the paper is its title: its children are the sections.
      ["Abstract", markdown.indexOf("## Abstract"), markdown.indexOf("## Introduction")],
      ["Introduction", markdown.indexOf("## Introduction"), markdown.length]
    ]);
    expect(result.divisions.map((division) => division.isProcessable)).toEqual([true, true]);
    expect(validateDivisionTree(result.divisions)).toEqual([]);
  });

  it("reads a PDF page count before the full Docling conversion starts", async () => {
    await expect(
      readPdfPageCount(pdfWithNestedOutline("Paper title", ["Abstract", "Introduction"]))
    ).resolves.toBe(2);
  });

  it("segments a paper from canonical Markdown and ignores title-page noise", async () => {
    const markdown = [
      "## MARCOS AUGUSTO BELLEZI",
      "",
      "## A ONTOLOGIA DO IDEALISMO E A FÍSICA QUÂNTICA",
      "",
      "## Autores",
      "",
      "Nomes",
      "",
      "## RESUMO",
      "",
      "Resumo.",
      "",
      "## ABSTRACT",
      "",
      "Abstract.",
      "",
      "## INTRODUÇÃO",
      "",
      "Introdução.",
      "",
      "## MATERIAL E MÉTODOS",
      "",
      "Métodos.",
      "",
      "## REVISÃO DE LITERATURA",
      "",
      "Revisão.",
      "",
      "## As anomalias",
      "",
      "Texto.",
      "",
      "## A Física Quântica, seus experimentos e interpretações",
      "",
      "Texto.",
      "",
      "## DISCUSSÃO",
      "",
      "Discussão.",
      "",
      "## CONSIDERAÇÕES FINAIS",
      "",
      "Conclusão.",
      "",
      "## REFERÊNCIAS",
      "",
      "Referências."
    ].join("\n");
    const blocks = paperBlocks(markdown, [
      ["MARCOS AUGUSTO BELLEZI", 1, 211],
      ["A ONTOLOGIA DO IDEALISMO E A FÍSICA QUÂNTICA", 1, 80],
      ["Autores", 2, 277],
      ["RESUMO", 2, 56],
      ["ABSTRACT", 2, 56],
      ["INTRODUÇÃO", 2, 56],
      ["MATERIAL E MÉTODOS", 3, 56],
      ["REVISÃO DE LITERATURA", 3, 56],
      ["As anomalias", 3, 99],
      ["A Física Quântica, seus experimentos e interpretações", 5, 99],
      ["DISCUSSÃO", 13, 56],
      ["CONSIDERAÇÕES FINAIS", 15, 56],
      ["REFERÊNCIAS", 16, 56]
    ]);
    const result = await detectPdfStructure(paperConversion(markdown, blocks, 16), "paper");

    expect(result.divisions.map((division) => division.title)).toEqual([
      "RESUMO",
      "ABSTRACT",
      "INTRODUÇÃO",
      "MATERIAL E MÉTODOS",
      "REVISÃO DE LITERATURA",
      "As anomalias",
      "A Física Quântica, seus experimentos e interpretações",
      "DISCUSSÃO",
      "CONSIDERAÇÕES FINAIS",
      "REFERÊNCIAS"
    ]);
    expect(result.divisions.map((division) => division.level)).toEqual([
      0, 0, 0, 0, 0, 1, 1, 0, 0, 0
    ]);
    expect(result.divisions[5]?.parentId).toBe(result.divisions[4]?.id);
    expect(
      result.divisions.every((division) => division.markdownEnd! > division.markdownStart!)
    ).toBe(true);
    // Level-1 sections are the units; their subsections are navigation inside them.
    expect(result.divisions.map((division) => division.isProcessable)).toEqual([
      true,
      true,
      true,
      true,
      true,
      false,
      false,
      true,
      true,
      true
    ]);
    expect(validateDivisionTree(result.divisions)).toEqual([]);
    expect(result.metadata.rejectedMarkdownHeadingCount).toBe(3);
  });

  it("infers numbered section depth and parents from paper Markdown", () => {
    const result = detectMarkdownStructure(
      [
        "## TÍTULO DO ARTIGO",
        "",
        "## SUMÁRIO",
        "",
        "## 1 INTRODUÇÃO",
        "",
        "Texto.",
        "",
        "## 1.1 CONTEXTO",
        "",
        "Texto.",
        "",
        "## 1.1.1 Detalhe",
        "",
        "Texto.",
        "",
        "## 2 CONCLUSÃO",
        "",
        "Texto.",
        "",
        "## REFERÊNCIAS",
        "",
        "Lista."
      ].join("\n"),
      "paper"
    );

    expect(result.divisions.map((division) => [division.title, division.level])).toEqual([
      ["1 INTRODUÇÃO", 0],
      ["1.1 CONTEXTO", 1],
      ["1.1.1 Detalhe", 2],
      ["2 CONCLUSÃO", 0],
      ["REFERÊNCIAS", 0]
    ]);
    expect(result.divisions[1]?.parentId).toBe(result.divisions[0]?.id);
    expect(result.divisions[2]?.parentId).toBe(result.divisions[1]?.id);
    expect(result.divisions[3]?.parentId).toBeNull();
  });

  it.each([true, false])(
    "keeps thematic paper sections on page one before a late conclusion (conclusion: %s)",
    async (withConclusion) => {
      const introduction =
        "An opening paragraph explains the subject and gives the reader context before the first thematic section. ".repeat(
          4
        );
      const titles = [
        "A thematic overview",
        "An applied perspective",
        "Practical steps",
        "First step",
        "Second step",
        ...(withConclusion ? ["Considerações finais"] : [])
      ];
      const markdown = [
        "## The complete paper",
        "",
        "## Example institute",
        "",
        introduction,
        "",
        ...titles.flatMap((title) => [`## ${title}`, "", `Body of ${title}.`, ""]),
        "## References",
        "",
        "Bibliography.",
        "",
        "## Publisher appendix notice",
        "",
        "Unrelated boilerplate."
      ].join("\n");
      const blocks = paperBlocks(markdown, [
        ["The complete paper", 1, 190],
        ["Example institute", 1, 200],
        ...titles.map((title, index): PaperBlockSpec => [title, index === 0 ? 1 : 2, 72]),
        ["References", 3, 72],
        ["Publisher appendix notice", 3, 72]
      ]).map((block) => ({
        ...block,
        markdownStart: markdown.length,
        markdownEnd: markdown.length
      }));
      const result = await detectPdfStructure(paperConversion(markdown, blocks, 3), "paper");
      // The opening paragraphs before the first heading become a derived, proposed unit.
      const lead = result.divisions[0]!;
      expect(lead.metadata?.derivedFrom).toBe("untitled-lead");
      expect(lead.reviewStatus).toBe("proposed");
      expect(markdown.slice(lead.markdownStart, lead.markdownEnd)).toContain(introduction.trim());
      expect(result.divisions.slice(1).map((division) => division.title)).toEqual([
        ...titles,
        "References"
      ]);
      expect(result.divisions[1]?.startPage).toBe(1);
      for (const division of result.divisions.slice(1)) {
        expect(division.markdownStart).toBe(markdown.indexOf(`## ${division.title}`));
        expect(markdown.slice(division.markdownStart, division.markdownEnd)).toContain(
          division.title === "References" ? "Bibliography." : `Body of ${division.title}.`
        );
        expect(division.markdownEnd).toBeGreaterThan(division.markdownStart!);
      }
      expect(validateDivisionTree(result.divisions)).toEqual([]);
      expect(
        detectMarkdownStructure(markdown, "paper").divisions.map((division) => division.title)
      ).toEqual([lead.title, ...titles, "References"]);
    }
  );

  it.each([
    [
      "French",
      [
        "Résumé",
        "Introduction",
        "Matériel et méthodes",
        "Résultats",
        "Discussion",
        "Conclusions",
        "Références"
      ]
    ],
    [
      "Spanish",
      [
        "Resumen",
        "Introducción",
        "Materiales y métodos",
        "Resultados",
        "Discusión",
        "Conclusiones",
        "Referencias"
      ]
    ],
    [
      "Italian",
      [
        "Riassunto",
        "Introduzione",
        "Materiali e metodi",
        "Risultati",
        "Discussione",
        "Conclusioni",
        "Bibliografia"
      ]
    ],
    [
      "German",
      [
        "Zusammenfassung",
        "Einleitung",
        "Methoden",
        "Ergebnisse",
        "Diskussion",
        "Schlussfolgerungen",
        "Literatur"
      ]
    ]
  ])("recognizes %s paper sections", (_language, headings) => {
    const markdown = [
      "## Article title",
      "",
      ...headings.flatMap((heading) => [`## ${heading}`, "", "Text.", ""])
    ].join("\n");
    const result = detectMarkdownStructure(markdown, "paper");
    expect(result.divisions.map((division) => division.title)).toEqual(headings);
    expect(result.divisions[0]?.kind).toBe("frontmatter");
    expect(result.divisions.at(-1)?.kind).toBe("backmatter");
  });

  it("falls back to unique headings after repeated publication front matter", async () => {
    const title = "Social Evolution between Spielrein, Freud, and Jung";
    const markdown = [
      "## PROJECT MUSE",
      "",
      `## ${title}`,
      "",
      "Metadata.",
      "",
      `## ${title}`,
      "",
      "Article.",
      "",
      "## Social Evolution According to Jung",
      "",
      "Text.",
      "",
      "## Social Evolution According to Freud",
      "",
      "Text.",
      "",
      "## Sabina Spielrein, Evolution, and Social Politics",
      "",
      "Text.",
      "",
      "## Notes",
      "",
      "Notes.",
      "",
      "## References",
      "",
      "References."
    ].join("\n");
    const blocks = paperBlocks(markdown, [
      ["PROJECT MUSE", 1, 213],
      [title, 1, 30],
      [title, 2, 81],
      ["Social Evolution According to Jung", 3, 124],
      ["Social Evolution According to Freud", 9, 120],
      ["Sabina Spielrein, Evolution, and Social Politics", 15, 95],
      ["Notes", 22, 176],
      ["References", 23, 181]
    ]);
    const result = await detectPdfStructure(paperConversion(markdown, blocks, 24), "paper");
    expect(result.divisions.map((division) => division.title)).toEqual([
      "Social Evolution According to Jung",
      "Social Evolution According to Freud",
      "Sabina Spielrein, Evolution, and Social Politics",
      "Notes",
      "References"
    ]);
  });

  it("does not infer a subsection from indentation after a numbered section", async () => {
    const markdown = [
      "## Paper title",
      "",
      "Front matter.",
      "",
      "## Nine Technical Points",
      "",
      "## 1. First point",
      "",
      "Text.",
      "",
      "## 2. Second point",
      "",
      "Text.",
      "",
      "## Commentary",
      "",
      "Text.",
      "",
      "## References",
      "",
      "List."
    ].join("\n");
    const blocks = paperBlocks(markdown, [
      ["Paper title", 1, 48],
      ["Nine Technical Points", 3, 142],
      ["1. First point", 3, 48],
      ["2. Second point", 4, 60],
      ["Commentary", 13, 169],
      ["References", 15, 175]
    ]);
    const result = await detectPdfStructure(paperConversion(markdown, blocks, 16), "paper");
    expect(result.divisions.map((division) => [division.title, division.level])).toEqual([
      ["Nine Technical Points", 0],
      ["1. First point", 0],
      ["2. Second point", 0],
      ["Commentary", 0],
      ["References", 0]
    ]);
  });

  it("rejects figure labels, code markers and publisher boilerplate", async () => {
    const markdown = [
      "## REVIEW",
      "",
      "## Paper title",
      "",
      "## Abstract",
      "",
      "Text.",
      "",
      "## Keywords",
      "",
      "one; two",
      "",
      "## Introduction",
      "",
      "Text.",
      "",
      "```markdown",
      "## Fake heading",
      "Code.",
      "```",
      "",
      "## Disciplines",
      "",
      "Image text.",
      "",
      "## ```prompt",
      "",
      "Prompt.",
      "",
      "## Conclusion",
      "",
      "Text.",
      "",
      "## References",
      "",
      "List.",
      "",
      "## Terms and Conditions",
      "",
      "Legal."
    ].join("\n");
    const blocks = paperBlocks(markdown, [
      ["REVIEW", 1, 56],
      ["Paper title", 1, 51],
      ["Abstract", 1, 51],
      ["Keywords", 1, 51],
      ["Introduction", 1, 51],
      ["Disciplines", 20, 102, "#/pictures/29"],
      ["```prompt", 20, 114],
      ["Conclusion", 21, 51],
      ["References", 21, 306],
      ["Terms and Conditions", 28, 36]
    ]);
    const result = await detectPdfStructure(paperConversion(markdown, blocks, 28), "paper");
    expect(result.divisions.map((division) => division.title)).toEqual([
      "Abstract",
      "Introduction",
      "Conclusion",
      "References"
    ]);
  });
});

describe("EPUB book navigation", () => {
  const prose = (words: string) =>
    `${words} ${"and the story goes on with many more words of plain text ".repeat(4)}`.trim();

  it("drops title lines, reads acts as units, scenes as sections and the licence as back matter", () => {
    const epub = bookEpub(
      [
        li("The Play", "book.xhtml#t"),
        li("A Comedy for Serious People", "book.xhtml#s"),
        li("The Persons of the Play", "book.xhtml#p"),
        li("First Act", "book.xhtml#a1", li("Scene", "book.xhtml#a1s")),
        li("Second Act", "book.xhtml#a2"),
        li("THE FULL PROJECT GUTENBERG™ LICENSE", "book.xhtml#l")
      ].join(""),
      { title: "The Play: A Comedy for Serious People" }
    );
    const markdown = md(
      "# The Play",
      "### A Comedy for Serious People",
      "## The Persons of the Play",
      "John Worthing, a gentleman.",
      "## First Act",
      "### Scene",
      prose("A morning room."),
      "## Second Act",
      prose("A garden."),
      "## THE FULL PROJECT GUTENBERG™ LICENSE",
      prose("Please read this.")
    );
    const result = detectEpubStructure(epub, "book", epubConversion(markdown));

    expect(shape(result)).toEqual([
      "0 frontmatter The Persons of the Play",
      "0 chapter P First Act",
      "1 subsection Scene",
      "0 chapter P Second Act",
      "0 backmatter THE FULL PROJECT GUTENBERG™ LICENSE"
    ]);
    expect(result.detectorVersion).toBe("epub-navigation-markdown-v3");
    expect(validateDivisionTree(result.divisions)).toEqual([]);
  });

  it("reads an entry that wraps the whole book under its title as the work, its children as chapters", () => {
    const epub = bookEpub(
      [
        li("THE MANDARIN", "book.xhtml#t", li("PUBLISHER, PORTO 1880", "book.xhtml#i")),
        li(
          "THE MANDARIN",
          "book.xhtml#w",
          [
            li("PROLOGUE", "book.xhtml#p"),
            li("I", "book.xhtml#c1"),
            li("II", "book.xhtml#c2"),
            li("III", "book.xhtml#c3")
          ].join("")
        )
      ].join(""),
      { title: "The Mandarin" }
    );
    const markdown = md(
      "# THE MANDARIN",
      "#### PUBLISHER, PORTO 1880",
      "# THE MANDARIN",
      "## PROLOGUE",
      "A short dialogue.",
      "## I",
      prose("My name is Theodore."),
      "## II",
      prose("A month went by."),
      "## III",
      prose("Then my life began.")
    );
    const result = detectEpubStructure(epub, "book", epubConversion(markdown));

    expect(shape(result)).toEqual([
      "0 part THE MANDARIN",
      "1 frontmatter PROLOGUE",
      "1 chapter P I",
      "1 chapter P II",
      "1 chapter P III"
    ]);
    expect(validateDivisionTree(result.divisions)).toEqual([]);
  });

  it("keeps the stories of a collection as units and their numbered chapters, split over two entries, as one section", () => {
    const epub = bookEpub(
      [
        li(
          "THE DEVIL'S CHURCH",
          "book.xhtml#s1",
          [
            li("CHAPTER I", "book.xhtml#c1", li("OF A MARVELLOUS IDEA", "book.xhtml#c1t")),
            li("CHAPTER II", "book.xhtml#c2", li("BETWEEN GOD AND DEVIL", "book.xhtml#c2t"))
          ].join("")
        ),
        li("THE LAPSE", "book.xhtml#s2"),
        li("LAST CHAPTER", "book.xhtml#s3")
      ].join("")
    );
    const markdown = md(
      "# THE DEVIL'S CHURCH",
      "## CHAPTER I",
      "### OF A MARVELLOUS IDEA",
      prose("An old manuscript tells."),
      "## CHAPTER II",
      "### BETWEEN GOD AND DEVIL",
      prose("God was receiving an old man."),
      "# THE LAPSE",
      prose(prose("And they all came.")),
      "# LAST CHAPTER",
      prose(prose("Among suicides there is a custom."))
    );
    const result = detectEpubStructure(epub, "book", epubConversion(markdown));

    expect(shape(result)).toEqual([
      "0 chapter P THE DEVIL'S CHURCH",
      "1 subsection CHAPTER I: OF A MARVELLOUS IDEA",
      "1 subsection CHAPTER II: BETWEEN GOD AND DEVIL",
      "0 chapter P THE LAPSE",
      "0 chapter P LAST CHAPTER"
    ]);
    expect(validateDivisionTree(result.divisions)).toEqual([]);
  });

  it("nests a flat run of ordinals that starts at the second under the titled entry before it", () => {
    const epub = bookEpub(
      [
        li("ADVERTÊNCIA", "book.xhtml#w"),
        li("THE ALIENIST", "book.xhtml#a"),
        li("II", "book.xhtml#a2"),
        li("III", "book.xhtml#a3"),
        li("IN THE ARK", "book.xhtml#k"),
        li("CHAPTER B", "book.xhtml#kb"),
        li("CHAPTER C", "book.xhtml#kc"),
        li("THE MIRROR", "book.xhtml#m")
      ].join("")
    );
    const markdown = md(
      "# ADVERTÊNCIA",
      "A note from the author to the reader.",
      "# THE ALIENIST",
      "## I",
      "OF HOW A TOWN GOT A MADHOUSE",
      prose("The chronicles say."),
      "## II",
      "TORRENT OF MADMEN",
      prose("Three days later."),
      "## III",
      prose("God knows what he does."),
      "# IN THE ARK",
      "## CHAPTER A",
      prose("Then Noah said."),
      "## CHAPTER B",
      prose("The sons of Noah."),
      "## CHAPTER C",
      prose("The waters rose."),
      "# THE MIRROR",
      prose("Four or five gentlemen.")
    );
    const result = detectEpubStructure(epub, "book", epubConversion(markdown));

    expect(shape(result)).toEqual([
      "0 frontmatter ADVERTÊNCIA",
      "0 chapter P THE ALIENIST",
      "1 subsection II: TORRENT OF MADMEN",
      "1 subsection III",
      "0 chapter P IN THE ARK",
      "1 subsection CHAPTER B",
      "1 subsection CHAPTER C",
      "0 chapter P THE MIRROR"
    ]);
    expect(result.divisions[1]?.markdownEnd).toBe(markdown.indexOf("# IN THE ARK"));
    expect(validateDivisionTree(result.divisions)).toEqual([]);
  });

  it("reads groups named as collections of works as parts and their poems as units", () => {
    const epub = bookEpub(
      [
        li("Contents", "book.xhtml#toc"),
        li("The poet by himself", "book.xhtml#e"),
        li(
          "Poems of love",
          "book.xhtml#g1",
          [li("Asleep", "book.xhtml#p1"), li("Good night", "book.xhtml#p2")].join("")
        ),
        li(
          "Poems of nature",
          "book.xhtml#g2",
          [
            li("The burning", "book.xhtml#p3"),
            li("Poems of sleep and death", "book.xhtml#g3"),
            li("Hymn to sleep", "book.xhtml#p4")
          ].join("")
        ),
        li("About the author", "book.xhtml#b")
      ].join("")
    );
    const markdown = md(
      "# Contents",
      "Poems of love, Poems of nature.",
      "# The poet by himself",
      prose("I was born in a farm."),
      "# Poems of love",
      "## Asleep",
      prose("One night I saw her."),
      "## Good night",
      prose("Good night, Maria."),
      "# Poems of nature",
      "## The burning",
      prose("The fire runs."),
      "# Poems of sleep and death",
      "## Hymn to sleep",
      prose("Sleep, brother of death."),
      "# About the author",
      prose("He was born in 1847.")
    );
    const result = detectEpubStructure(epub, "book", epubConversion(markdown));

    expect(shape(result)).toEqual([
      "0 frontmatter Contents",
      "0 chapter P The poet by himself",
      "0 part Poems of love",
      "1 chapter P Asleep",
      "1 chapter P Good night",
      "0 part Poems of nature",
      "1 chapter P The burning",
      "1 part Poems of sleep and death",
      "1 chapter P Hymn to sleep",
      "0 backmatter About the author"
    ]);
    expect(validateDivisionTree(result.divisions)).toEqual([]);
  });

  it("keeps titled sections inside their chapters", () => {
    const epub = bookEpub(
      [
        li(
          "The flowering of consciousness",
          "book.xhtml#c1",
          [li("Evocation", "book.xhtml#s1"), li("The purpose", "book.xhtml#s2")].join("")
        ),
        li(
          "Ego",
          "book.xhtml#c2",
          [li("The illusory self", "book.xhtml#s3"), li("The voice", "book.xhtml#s4")].join("")
        ),
        li("The essence of ego", "book.xhtml#c3")
      ].join("")
    );
    const markdown = md(
      "# The flowering of consciousness",
      "## Evocation",
      prose("Earth, 114 million years ago."),
      "## The purpose",
      prose("Are we ready?"),
      "# Ego",
      "## The illusory self",
      prose("The word I."),
      "## The voice",
      prose("Most people."),
      "# The essence of ego",
      prose("Complaining.")
    );
    const result = detectEpubStructure(epub, "book", epubConversion(markdown));

    expect(shape(result)).toEqual([
      "0 chapter P The flowering of consciousness",
      "1 subsection Evocation",
      "1 subsection The purpose",
      "0 chapter P Ego",
      "1 subsection The illusory self",
      "1 subsection The voice",
      "0 chapter P The essence of ego"
    ]);
  });

  it("nests the chapters a flat navigation lists after a part, even when the contents misplace it", () => {
    const epub = bookEpub(
      [
        li(
          "CONTENTS:",
          "book.xhtml#toc",
          [
            li("PART I: THIS WORLD", "book.xhtml#p1"),
            li('"Be patient, for the world is broad."', "book.xhtml#e1"),
            li("Section 1. Of the Nature of Flatland", "book.xhtml#s1"),
            li("Section 2. Of the Climate", "book.xhtml#s2")
          ].join("")
        ),
        li("PART II: OTHER WORLDS", "book.xhtml#p2", li("Section 3. Of Lineland", "book.xhtml#s3")),
        li("Index", "book.xhtml#ix")
      ].join("")
    );
    const markdown = md(
      "## CONTENTS:",
      "Part I, Part II.",
      "### PART I: THIS WORLD",
      '#### "Be patient, for the world is broad."',
      "### Section 1. Of the Nature of Flatland",
      prose("I call our world Flatland."),
      "### Section 2. Of the Climate",
      prose("As with you, so with us."),
      "## PART II: OTHER WORLDS",
      "### Section 3. Of Lineland",
      prose("It was the last day."),
      "## Index",
      "Lines, 3."
    );
    const result = detectEpubStructure(epub, "book", epubConversion(markdown));

    expect(shape(result)).toEqual([
      "0 frontmatter CONTENTS:",
      "1 part PART I: THIS WORLD",
      '2 subsection "Be patient, for the world is broad."',
      "2 chapter P Section 1. Of the Nature of Flatland",
      "2 chapter P Section 2. Of the Climate",
      "0 part PART II: OTHER WORLDS",
      "1 chapter P Section 3. Of Lineland",
      "0 backmatter Index"
    ]);
    expect(validateDivisionTree(result.divisions)).toEqual([]);
  });

  it("takes the numbered chapter headings inside an entry that holds most of the book", () => {
    const epub = bookEpub(
      [
        li("Presentation", "book.xhtml#p"),
        li("Iracema", "book.xhtml#n"),
        li("About the work", "book.xhtml#a")
      ].join(""),
      { title: "Iracema" }
    );
    const markdown = md(
      "# Presentation",
      "A classic is inevitable.",
      "# Iracema",
      "# 1",
      prose("Green seas of my land."),
      "# 2",
      prose("Beyond that mountain."),
      "# 3",
      prose("The stranger followed."),
      "# About the work",
      "Written in 1865."
    );
    const result = detectEpubStructure(epub, "book", epubConversion(markdown));

    expect(shape(result)).toEqual([
      "0 frontmatter Presentation",
      "0 part Iracema",
      "1 chapter P 1",
      "1 chapter P 2",
      "1 chapter P 3",
      "0 backmatter About the work"
    ]);
    expect(result.divisions[2]?.markdownStart).toBe(markdown.indexOf("# 1"));
    expect(result.divisions[2]?.metadata).toMatchObject({
      derivedFrom: "markdown"
    });
    expect(validateDivisionTree(result.divisions)).toEqual([]);
  });

  it("reads a leading entry titled as the book as its title page and locates entries that own a file by its text", () => {
    const epub = bookEpub(
      [
        li("Page de couverture", "title.xhtml"),
        li("DISCOURS DE LA MÉTHODE (1637)", "main.xhtml"),
        li("Première partie", "p1.xhtml"),
        li("Deuxième partie", "p2.xhtml"),
        li("À propos", "about.xhtml")
      ].join(""),
      {
        title: "Discours de la méthode",
        files: {
          "title.xhtml": "",
          "main.xhtml": "",
          "p1.xhtml": "",
          "p2.xhtml":
            "<p>SECONDE PARTIE.</p><p>J'étois alors en Allemagne, où l'occasion des guerres qui n'y sont pas encore finies m'avoit appelé</p>",
          "about.xhtml": ""
        }
      }
    );
    const markdown = md(
      "# DISCOURS DE LA MÉTHODE (1637)",
      "Notice of the editor about this edition of the text.",
      "## PREMIÈRE PARTIE",
      prose("Le bon sens est la chose du monde la mieux partagée."),
      "## SECONDE PARTIE.",
      prose(
        "J'étois alors en Allemagne, où l'occasion des guerres qui n'y sont pas encore finies m'avoit appelé"
      ),
      "# À propos",
      "Cette édition électronique provient de Wikisource."
    );
    const result = detectEpubStructure(epub, "book", epubConversion(markdown));

    expect(shape(result)).toEqual([
      "0 frontmatter Page de couverture",
      "0 frontmatter DISCOURS DE LA MÉTHODE (1637)",
      "0 chapter P Première partie",
      "0 chapter P Deuxième partie",
      "0 backmatter À propos"
    ]);
    expect(result.divisions[3]?.markdownStart).toBe(markdown.indexOf("## SECONDE PARTIE."));
    expect(validateDivisionTree(result.divisions)).toEqual([]);
  });

  it("never anchors a division on its title inside a contents link and keeps processable ranges apart", () => {
    const epub = bookEpub(
      [
        li("Song I", "book.xhtml#a"),
        li("Song II", "book.xhtml#b"),
        li("Song II", "book.xhtml#c")
      ].join("")
    );
    const markdown = md(
      "| [Song I](book.xhtml#a) - [Song II](book.xhtml#b) |",
      "## Song I",
      prose("I was not born to keep another's flock."),
      "## Song II",
      prose("The shepherds of this hill respect me.")
    );
    const result = detectEpubStructure(epub, "book", epubConversion(markdown));

    expect(result.divisions[0]?.markdownStart).toBe(markdown.indexOf("## Song I"));
    expect(result.divisions[1]?.markdownStart).toBe(markdown.indexOf("## Song II"));
    expect(result.divisions.filter((division) => division.isProcessable)).toHaveLength(2);
    expect(result.warnings).toContain("structure.epub.overlappingProcessableDivision");
    expect(validateDivisionTree(result.divisions)).toEqual([]);
  });

  it("divides a book whose navigation names every page file alike from its Markdown headings", () => {
    const pages = Array.from({ length: 6 }, (_, index) => `page-${index + 1}.xhtml`);
    const epub = bookEpub(pages.map((page) => li("Introduction", page)).join(""), {
      files: Object.fromEntries(pages.map((page) => [page, ""]))
    });
    const markdown = md(
      "# Chapter 1",
      prose("The first chapter."),
      "# Chapter 2",
      prose("The second chapter.")
    );
    const result = detectEpubStructure(epub, "book", epubConversion(markdown));

    expect(shape(result)).toEqual(["0 chapter P Chapter 1", "0 chapter P Chapter 2"]);
    expect(result.warnings).toContain("structure.epub.navigationUnusable");
    expect(validateDivisionTree(result.divisions)).toEqual([]);
  });

  it("proposes no divisions for a book without navigation or headings instead of its file names", () => {
    const epub = bookEpub("", { files: { "page_0.html": "", "page_1.html": "" } });
    const result = detectEpubStructure(
      epub,
      "book",
      epubConversion(prose("Only running text without any heading."))
    );

    expect(result.divisions).toEqual([]);
    expect(result.warnings).toEqual([
      "structure.epub.navigationMissing",
      "structure.epub.noReliableDivisions"
    ]);
  });
});

type PaperBlockSpec = [title: string, page: number, left: number, parentRef?: string];

function paperBlocks(markdown: string, specs: PaperBlockSpec[]): ConversionBlock[] {
  return specs.map(([title, page, left, parentRef], index) => ({
    id: `heading-${index}`,
    type: "section_header",
    text: title,
    page,
    boundingBox: { left, top: 700, right: left + 180, bottom: 688 },
    markdownStart: markdown.indexOf(`## ${title}`),
    markdownEnd: markdown.indexOf(`## ${title}`) + title.length + 3,
    ...(parentRef ? { parentRef } : {})
  }));
}

function paperConversion(
  markdown: string,
  blocks: ConversionBlock[],
  pageCount: number
): MarkdownConversionResult {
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
    documentStructure: { body: [], groups: [], pageCount }
  };
}

function bookEpub(
  navigationItems: string,
  options: { title?: string; files?: Record<string, string> } = {}
): Uint8Array {
  const files = options.files ?? { "book.xhtml": "" };
  const names = Object.keys(files);
  return zipSync({
    "META-INF/container.xml": strToU8(
      '<?xml version="1.0"?><container><rootfiles><rootfile full-path="EPUB/package.opf"/></rootfiles></container>'
    ),
    "EPUB/package.opf": strToU8(
      [
        '<package xmlns:dc="http://purl.org/dc/elements/1.1/"><metadata>',
        options.title ? `<dc:title>${options.title}</dc:title>` : "",
        '</metadata><manifest><item id="nav" href="nav.xhtml" properties="nav" media-type="application/xhtml+xml"/>',
        ...names.map(
          (name, index) =>
            `<item id="f${index}" href="${name}" media-type="application/xhtml+xml"/>`
        ),
        "</manifest><spine>",
        ...names.map((_, index) => `<itemref idref="f${index}"/>`),
        "</spine></package>"
      ].join("")
    ),
    "EPUB/nav.xhtml": strToU8(
      `<html xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol>${navigationItems}</ol></nav></body></html>`
    ),
    ...Object.fromEntries(
      Object.entries(files).map(([name, body]) => [
        `EPUB/${name}`,
        strToU8(`<html><body>${body}</body></html>`)
      ])
    )
  });
}

function li(title: string, href: string, children = ""): string {
  return `<li><a href="${href}">${title}</a>${children ? `<ol>${children}</ol>` : ""}</li>`;
}

function md(...blocks: string[]): string {
  return blocks.join("\n\n");
}

function shape(result: { divisions: DocumentDivisionCandidate[] }): string[] {
  return result.divisions.map(
    (division) =>
      `${division.level} ${division.kind}${division.isProcessable ? " P" : ""} ${division.title}`
  );
}

function epubWithNavigation(navigationItems: string): Uint8Array {
  return zipSync({
    "META-INF/container.xml": strToU8(
      '<?xml version="1.0"?><container><rootfiles><rootfile full-path="EPUB/package.opf"/></rootfiles></container>'
    ),
    "EPUB/package.opf": strToU8(
      [
        "<package><manifest>",
        '<item id="nav" href="nav.xhtml" properties="nav" media-type="application/xhtml+xml"/>',
        '<item id="front" href="front.xhtml" media-type="application/xhtml+xml"/>',
        '<item id="part" href="part.xhtml" media-type="application/xhtml+xml"/>',
        '<item id="c1" href="chapter-1.xhtml" media-type="application/xhtml+xml"/>',
        '<item id="c2" href="chapter-2.xhtml" media-type="application/xhtml+xml"/>',
        '</manifest><spine><itemref idref="front"/><itemref idref="part"/><itemref idref="c1"/><itemref idref="c2"/></spine></package>'
      ].join("")
    ),
    "EPUB/nav.xhtml": strToU8(
      `<html xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol>${navigationItems}</ol></nav></body></html>`
    ),
    "EPUB/front.xhtml": strToU8("<html><body><h1>Contents</h1></body></html>"),
    "EPUB/part.xhtml": strToU8("<html><body><h1>Part One</h1></body></html>"),
    "EPUB/chapter-1.xhtml": strToU8(
      '<html><body><h1>Chapter One</h1><h2 id="detail">A detail</h2></body></html>'
    ),
    "EPUB/chapter-2.xhtml": strToU8("<html><body><h1>Chapter Two</h1></body></html>")
  });
}

function epubConversion(markdown: string): MarkdownConversionResult {
  return {
    status: "converted",
    markdown,
    contentHash: "b".repeat(64),
    blocks: [],
    assets: [],
    engine: "docling",
    engineVersion: "test",
    profile: "standard",
    options: {},
    warnings: [],
    quality: {},
    metadata: {}
  };
}

function pdfWithNestedOutline(rootTitle: string, childTitles: [string, string]): Uint8Array {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R /Outlines 5 0 R >>",
    "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 10 0 R /Resources << >> >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 10 0 R /Resources << >> >>",
    "<< /Type /Outlines /First 6 0 R /Last 6 0 R /Count 3 >>",
    `<< /Title (${rootTitle}) /Parent 5 0 R /Dest [3 0 R /Fit] /First 7 0 R /Last 8 0 R /Count 2 >>`,
    `<< /Title (${childTitles[0]}) /Parent 6 0 R /Dest [3 0 R /Fit] /Next 8 0 R >>`,
    `<< /Title (${childTitles[1]}) /Parent 6 0 R /Dest [3 0 R /Fit] /Prev 7 0 R >>`,
    "<< >>",
    "<< /Length 0 >>\nstream\n\nendstream"
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (const [index, object] of objects.entries()) {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets
    .slice(1)
    .map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`)
    .join("");
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(pdf);
}

describe("PDF book structure", () => {
  it("drops Word bookmarks and page-number entries from an outline, never repeated titles alone", () => {
    const markdown = md(
      "## Preface",
      prose(20),
      "## Chapter One",
      "## Notes",
      prose(20),
      "## Chapter Two",
      "## Notes",
      prose(20)
    );
    const debris = pdfBook(markdown, [
      ["_GoBack", 1],
      ["Preface", 1],
      ["Chapter One", 2],
      ["Notes", 2, 2],
      ["12", 12],
      ["Chapter Two", 3],
      ["Notes", 3, 2]
    ]);
    expect(debris.warnings).toContain("structure.pdf.outlineDebrisDropped");
    expect(shape(debris)).toEqual([
      "0 frontmatter Preface",
      "0 chapter P Chapter One",
      "1 backmatter Notes",
      "0 chapter P Chapter Two",
      "1 backmatter Notes"
    ]);
    // Repeated titles are no evidence of debris: the same outline without bookmarks is read alike.
    const clean = pdfBook(markdown, [
      ["Preface", 1],
      ["Chapter One", 2],
      ["Notes", 2, 2],
      ["Chapter Two", 3],
      ["Notes", 3, 2]
    ]);
    expect(clean.warnings).not.toContain("structure.pdf.outlineDebrisDropped");
    expect(shape(clean)).toEqual(shape(debris));
    expect(validateDivisionTree(clean.divisions)).toEqual([]);
  });

  it("keeps an outline that only marks the book's tail and reads the Markdown before it", () => {
    const lessons = (count: number, tail: number) =>
      md(
        ...Array.from({ length: count }, (_, index) => [
          `## Lesson ${index + 1}`,
          prose(40)
        ]).flat(),
        "## Exercises",
        prose(tail),
        "## Answers",
        prose(tail)
      );
    const outline: OutlineSpec[] = [
      ["Exercises", 30],
      ["Answers", 35]
    ];
    // The exercises start past half of the letters: the outline stays (native structure is
    // authoritative) and the Markdown divides the text before its first entry.
    const tail = pdfBook(lessons(3, 50), outline);
    expect(tail.warnings).toContain("structure.pdf.outlinePrefixFromMarkdown");
    expect(tail.warnings).not.toContain("structure.pdf.outlineNotStructure");
    expect(tail.metadata.bookStructureSource).toBe("outline");
    expect(
      tail.divisions.filter((division) => division.isProcessable).map((division) => division.title)
    ).toEqual(["Lesson 1", "Lesson 2", "Lesson 3", "Exercises", "Answers"]);
    // Starting before half of the letters, the three lessons are still read: a prefix with two or
    // more units that holds real text is never left outside every unit.
    const early = pdfBook(lessons(3, 70), outline);
    expect(early.metadata.bookStructureSource).toBe("outline");
    expect(early.warnings).toContain("structure.pdf.outlinePrefixFromMarkdown");
    expect(
      early.divisions.filter((division) => division.isProcessable).map((division) => division.title)
    ).toEqual(["Lesson 1", "Lesson 2", "Lesson 3", "Exercises", "Answers"]);
    // A Markdown reading with fewer than two units never replaces the outline.
    const weak = pdfBook(lessons(1, 5), outline);
    expect(weak.metadata.bookStructureSource).toBe("outline");
    expect(weak.warnings).not.toContain("structure.pdf.outlineNotStructure");
  });

  it("returns no divisions, with a warning, rather than a tree without a processable unit", () => {
    const result = pdfBook(md("## Contents", "Preface 1", prose(30), "## Index", prose(5)), [
      ["Contents", 1],
      ["Index", 9]
    ]);
    expect(result.divisions).toEqual([]);
    expect(result.warnings).toContain("structure.pdf.noProcessableDivisions");
  });

  it("joins title, subtitle and author entries listed on one page", () => {
    const markdown = md(
      "## 1. Lord of Things",
      "## A Bicentenary Portrait",
      "Anne Barton",
      prose(30),
      "## 2. Second Essay",
      prose(30)
    );
    const merged = pdfBook(markdown, [
      ["1. Lord of Things", 1],
      ["A Bicentenary Portrait", 1],
      ["Anne Barton", 1],
      ["2. Second Essay", 3]
    ]);
    // One run outside a list of papers: the author line stays in the title (pdf-book.test.ts pins
    // the proceedings case, where it is left out).
    expect(shape(merged)).toEqual([
      "0 chapter P 1. Lord of Things: A Bicentenary Portrait: Anne Barton",
      "0 chapter P 2. Second Essay"
    ]);
    expect(merged.divisions[0]).toMatchObject({
      reviewStatus: "proposed",
      metadata: { mergedOutlineEntries: 3 }
    });
    // Same page, but text between them: two divisions.
    const apart = pdfBook(md("## First Story", prose(30), "## Second Story", prose(30)), [
      ["First Story", 1],
      ["Second Story", 1]
    ]);
    expect(shape(apart)).toEqual(["0 chapter P First Story", "0 chapter P Second Story"]);
  });

  it("pairs entries printed in the other order on their page, never a chapter with another's number", () => {
    const markdown = md(
      "## Capítulo 1",
      "## El humano como ser",
      prose(30),
      "## Capítulo 2",
      "## El derecho y el sexo",
      prose(30)
    );
    const result = pdfBook(markdown, [
      ["El humano como ser", 5],
      ["Capítulo 1", 5],
      ["El derecho y el sexo", 9],
      ["Capítulo 2", 9]
    ]);
    expect(shape(result)).toEqual([
      "0 chapter P Capítulo 1: El humano como ser",
      "0 chapter P Capítulo 2: El derecho y el sexo"
    ]);
  });

  it("moves a chapter entry nested under front matter up beside it", () => {
    const markdown = md(
      "## Introducción",
      prose(20),
      "## Capítulo 1",
      prose(30),
      "## Capítulo 2",
      prose(30)
    );
    const lifted = pdfBook(markdown, [
      ["Introducción", 1],
      ["Capítulo 1", 3, 2],
      ["Capítulo 2", 6, 2]
    ]);
    expect(shape(lifted)).toEqual([
      "0 frontmatter Introducción",
      "0 chapter P Capítulo 1",
      "0 chapter P Capítulo 2"
    ]);
    // Under a part, the chapters stay nested.
    const nested = pdfBook(
      md("## Part One", "## Capítulo 1", prose(30), "## Capítulo 2", prose(30)),
      [
        ["Part One", 1],
        ["Capítulo 1", 3, 2],
        ["Capítulo 2", 6, 2]
      ]
    );
    expect(shape(nested)).toEqual([
      "0 part Part One",
      "1 chapter P Capítulo 1",
      "1 chapter P Capítulo 2"
    ]);
  });

  it("gives an entry holding most of the book the numbered chapters printed inside it", () => {
    const story = (lead: number, extra = 0) =>
      md(
        "## The Story",
        prose(lead),
        "1",
        prose(100 + extra),
        "2",
        prose(100),
        "3",
        prose(100),
        "4",
        prose(100)
      );
    const outline: OutlineSpec[] = [["The Story", 1]];
    const refined = pdfBook(story(5), outline);
    expect(shape(refined)).toEqual([
      "0 part The Story",
      "1 chapter P 1",
      "1 chapter P 2",
      "1 chapter P 3",
      "1 chapter P 4"
    ]);
    const derived = refined.divisions.filter((division) => division.kind === "chapter");
    for (const division of derived)
      expect(division).toMatchObject({
        reviewStatus: "proposed",
        confidence: PDF_BOOK_LIMITS.derivedConfidence,
        metadata: { derivedFrom: "markdown" }
      });
    // Ids come from the entry, the ordinal and the title: more text inside keeps them.
    expect(pdfBook(story(5, 30), outline).divisions.map((division) => division.id)).toEqual(
      refined.divisions.map((division) => division.id)
    );
    // Markers must start near the entry's start (both sides of markerLeadFloor).
    // (the lead text, past ownTextFloor, then gets a unit of its own).
    expect(shape(pdfBook(story(170), outline))).toEqual([
      "0 part The Story",
      "1 chapter P The Story",
      "1 chapter P 1",
      "1 chapter P 2",
      "1 chapter P 3",
      "1 chapter P 4"
    ]);
    expect(shape(pdfBook(story(190), outline))).toEqual(["0 chapter P The Story"]);
    // An entry that does not hold most of the book keeps its range (dominantShare).
    const shared = pdfBook(md(story(5), "## The Second Story", prose(500)), [
      ["The Story", 1],
      ["The Second Story", 30]
    ]);
    expect(shape(shared)).toEqual(["0 chapter P The Story", "0 chapter P The Second Story"]);
  });

  it("lays numbered chapters inside a dominant front matter entry beside it", () => {
    const result = pdfBook(
      md("## Prologue", prose(5), "I", prose(100), "II", prose(100), "III", prose(100)),
      [["Prologue", 1]]
    );
    expect(shape(result)).toEqual([
      "0 frontmatter Prologue",
      "0 chapter P I",
      "0 chapter P II",
      "0 chapter P III"
    ]);
  });

  it("reads entries whose children carry one series' numbers as groups of units", () => {
    const markdown = (children: string[]) =>
      md("## Key Themes", ...children.flatMap((title) => [`## ${title}`, prose(30)]));
    const outline = (children: string[]): OutlineSpec[] => [
      ["Key Themes", 1],
      ...children.map((title, index): OutlineSpec => [title, index + 2, 2])
    ];
    const themes = ["Theme one", "Theme two", "Theme three"];
    expect(shape(pdfBook(markdown(themes), outline(themes)))).toEqual([
      "0 part Key Themes",
      "1 chapter P Theme one",
      "1 chapter P Theme two",
      "1 chapter P Theme three"
    ]);
    // Two members are no series.
    const two = ["Theme one", "Theme two"];
    expect(shape(pdfBook(markdown(two), outline(two)))[0]).not.toBe("0 part Key Themes");
  });

  it("reads an entry named only as a collection of works as their group", () => {
    const markdown = md(
      "## Long Papers",
      "## Linked Data for Sign Corpora",
      prose(30),
      "## Gloss Baselines for Translation",
      prose(30)
    );
    const outline = (group: string): OutlineSpec[] => [
      [group, 1],
      ["Ann Lee and Bob Ray. Linked Data for Sign Corpora", 2, 2],
      ["Gloss Baselines for Translation", 6, 2]
    ];
    const result = pdfBook(markdown, outline("Long Papers"));
    expect(shape(result)).toEqual([
      "0 part Long Papers",
      "1 chapter P Linked Data for Sign Corpora",
      "1 chapter P Gloss Baselines for Translation"
    ]);
    expect(result.divisions[1]!.metadata).toMatchObject({
      outlineTitle: "Ann Lee and Bob Ray. Linked Data for Sign Corpora"
    });
    // A title that only starts with the name is no collection.
    expect(
      shape(
        pdfBook(markdown.replace("Long Papers", "Papers on Method"), outline("Papers on Method"))
      )[0]
    ).not.toBe("0 part Papers on Method");
  });

  it("never reads a heading before a title as its authors", () => {
    const result = pdfBook(
      md("## Part One. The Beginning Of All", prose(30), "## Part Two. The End", prose(30)),
      [
        ["Part One. The Beginning Of All", 1],
        ["Part Two. The End", 4]
      ]
    );
    expect(result.divisions.map((division) => division.title)).toEqual([
      "Part One. The Beginning Of All",
      "Part Two. The End"
    ]);
  });

  it("gives a part's own text a unit of its own, never a bare title", () => {
    const book = (own: number) =>
      pdfBook(md("## Part One", prose(own), "## Chapter 1", prose(30), "## Chapter 2", prose(30)), [
        ["Part One", 1],
        ["Chapter 1", 3, 2],
        ["Chapter 2", 6, 2]
      ]);
    // Both sides of groupTextFloor (500 letters; 22 a sentence).
    const own = book(23);
    expect(shape(own)).toEqual([
      "0 part Part One",
      "1 chapter P Part One",
      "1 chapter P Chapter 1",
      "1 chapter P Chapter 2"
    ]);
    expect(own.divisions[1]).toMatchObject({
      reviewStatus: "proposed",
      metadata: { derivedFrom: "group-text" }
    });
    expect(validateDivisionTree(own.divisions)).toEqual([]);
    expect(shape(book(22))).toEqual([
      "0 part Part One",
      "1 chapter P Chapter 1",
      "1 chapter P Chapter 2"
    ]);
  });

  it("completes an outline with the matter headings it leaves out, never a unit's sections", () => {
    const chapters = (lastOnly: boolean) =>
      md(
        "## Dedication",
        prose(3),
        "## Chapter 1",
        prose(30),
        ...(lastOnly ? [] : ["## References", prose(10)]),
        "## Chapter 2",
        prose(30),
        "## Conclusion",
        prose(5),
        ...(lastOnly ? [] : ["## References", prose(10)]),
        "## Chapter 3",
        prose(30),
        "## References",
        prose(5),
        "## About the Author",
        prose(5)
      );
    const outline: OutlineSpec[] = [
      ["Chapter 1", 2],
      ["Chapter 2", 5],
      ["Chapter 3", 8]
    ];
    const result = pdfBook(chapters(false), outline);
    expect(shape(result)).toEqual([
      "0 frontmatter Dedication",
      "0 chapter P Chapter 1",
      "1 backmatter References",
      "0 chapter P Chapter 2",
      "1 backmatter References",
      "0 chapter P Chapter 3",
      "1 backmatter References",
      "0 backmatter About the Author"
    ]);
    const added = result.divisions.filter((division) => division.confidence < 0.8);
    expect(added).toHaveLength(5);
    for (const division of added)
      expect(division).toMatchObject({
        reviewStatus: "proposed",
        isProcessable: false,
        metadata: { derivedFrom: "markdown-heading" }
      });
    const last = result.divisions.find((division) => division.title === "Chapter 3")!;
    const about = result.divisions.find((division) => division.title === "About the Author")!;
    expect(last.markdownEnd).toBe(about.markdownStart);
    expect(validateDivisionTree(result.divisions)).toEqual([]);
    // References printed only after the last chapter close it: back matter of the book.
    expect(shape(pdfBook(chapters(true), outline)).slice(-3)).toEqual([
      "0 chapter P Chapter 3",
      "0 backmatter References",
      "0 backmatter About the Author"
    ]);
  });

  it("segments a numbered series of headings, and only a sturdy one", () => {
    const series = (numbers: number[], lead = 0, size = 20) =>
      pdfBook(
        md(
          ...(lead ? [prose(lead)] : []),
          ...numbers.flatMap((number) => [`## Lição ${number}`, prose(size)])
        ),
        null
      );
    const units = (result: ReturnType<typeof pdfBook>) =>
      result.divisions
        .filter((division) => division.isProcessable)
        .map((division) => division.title);
    const three = series([1, 2, 3]);
    expect(units(three)).toEqual(["Lição 1", "Lição 2", "Lição 3"]);
    expect(three.divisions[0]).toMatchObject({
      reviewStatus: "proposed",
      metadata: { derivedFrom: "heading-series" }
    });
    // minSeriesMembers: two headings are no series.
    expect(
      series([1, 2]).divisions.some(
        (division) => division.metadata?.derivedFrom === "heading-series"
      )
    ).toBe(false);
    // maxSeriesStep and minSeriesCoverage: 1, 2, 5 holds (3 of 5); 1, 2, 6 does not.
    expect(units(series([1, 2, 5]))).toEqual(["Lição 1", "Lição 2", "Lição 5"]);
    expect(
      series([1, 2, 6]).divisions.some(
        (division) => division.metadata?.derivedFrom === "heading-series"
      )
    ).toBe(false);
    // minSpreadShare: a series squeezed at the end of the text is none.
    expect(
      series([1, 2, 3], 400, 10).divisions.some(
        (division) => division.metadata?.derivedFrom === "heading-series"
      )
    ).toBe(false);
    expect(units(series([1, 2, 3], 20, 20))).toEqual(["Lição 1", "Lição 2", "Lição 3"]);
  });

  it("reads acts as units when their scenes restart their numbers", () => {
    const result = pdfBook(
      md(
        ...[1, 2, 3].flatMap((act) => [
          `## Act ${act}`,
          ...[1, 2, 3].flatMap((scene) => [`## Scene ${scene}`, prose(15)])
        ])
      ),
      null
    );
    expect(
      result.divisions
        .filter((division) => division.isProcessable)
        .map((division) => division.title)
    ).toEqual(["Act 1", "Act 2", "Act 3"]);
  });

  it("divides a book by its printed contents, and only when enough entries are found", () => {
    const book = (found: number) =>
      pdfBook(
        md(
          "## Contents",
          "Morning Song ........ 3",
          "·",
          "Evening Walk ....... 9",
          "The Long Road ...... 15",
          "Notes on the Harbour ...... 21",
          "Last Light ...... 27",
          ...["MORNING SONG", "EVENING WALK", "THE LONG ROAD", "NOTES ON THE HARBOUR", "LAST LIGHT"]
            .slice(0, found)
            .flatMap((title) => [title, prose(20)])
        ),
        null
      );
    const full = book(5);
    expect(shape(full)).toEqual([
      "0 frontmatter Contents",
      "0 chapter P MORNING SONG",
      "0 chapter P EVENING WALK",
      "0 chapter P THE LONG ROAD",
      "0 chapter P NOTES ON THE HARBOUR",
      "0 chapter P LAST LIGHT"
    ]);
    expect(full.divisions[1]).toMatchObject({
      reviewStatus: "proposed",
      metadata: { derivedFrom: "printed-contents" }
    });
    // minContentsMatches: two entries found are not enough.
    expect(
      book(2).divisions.some((division) => division.metadata?.derivedFrom === "printed-contents")
    ).toBe(false);
  });

  it("reads a contents table split by page images and a back matter entry after the units", () => {
    const result = pdfBook(
      md(
        "## ÍNDICE",
        "| Nuvens.3 | Nuvens.3 |\n|---|---|\n| Epistola.9 | Epistola.9 |",
        "<!-- image -->",
        "| Tapera.15 | Tapera.15 |\n|---|---|\n| Notas. | 21 |",
        "NUVENS",
        prose(20),
        "EPISTOLA",
        prose(20),
        "TAPERA",
        prose(20),
        "## NOTAS",
        prose(10)
      ),
      null
    );
    expect(shape(result)).toEqual([
      "0 frontmatter ÍNDICE",
      "0 chapter P NUVENS",
      "0 chapter P EPISTOLA",
      "0 chapter P TAPERA",
      "0 backmatter NOTAS"
    ]);
  });

  it("titles a letter-spaced appendix with the title line printed after it", () => {
    const book = (titled: boolean) =>
      pdfBook(
        md(
          ...[1, 2, 3].flatMap((number) => [`## Chapter ${number}`, prose(30)]),
          "## A P P E N D I X",
          ...(titled ? ["## SELECT LIST OF PUBLICATIONS"] : []),
          prose(10)
        ),
        null
      );
    expect(shape(book(true)).at(-1)).toBe("0 appendix P APPENDIX: SELECT LIST OF PUBLICATIONS");
    expect(book(true).divisions.at(-1)!.metadata).toMatchObject({ titleFrom: "markdown" });
    expect(shape(book(false)).at(-1)).toBe("0 appendix P APPENDIX");
  });

  it("stays linear on hostile Markdown and outlines", () => {
    const started = performance.now();
    const markdown = md(
      "#" + " ".repeat(200_000) + "x",
      " ".repeat(500_000) + "#",
      "## Contents",
      ...Array.from({ length: 5_000 }, (_, index) => `Entry ${index} ${".".repeat(50)} ${index}`),
      ...Array.from({ length: 3_000 }, (_, index) => [`## Entry ${index}`, prose(1)]).flat()
    );
    const outline: OutlineSpec[] = Array.from({ length: 2_500 }, (_, index) => [
      `Entry ${index}`,
      index + 1,
      (index % 3) + 1
    ]);
    const result = pdfBook(markdown, outline);
    expect(performance.now() - started).toBeLessThan(5_000);
    expect(result.divisions.length).toBeLessThanOrEqual(PDF_BOOK_LIMITS.maxOutlineEntries + 100);
    expect(validateDivisionTree(result.divisions)).toEqual([]);
  });
});

describe("PDF book outline placement and roles", () => {
  it("names front and back matter in the PDF lexicon, never a titled chapter", () => {
    const titles = [
      "Executive summary",
      "Programme Committee",
      "Chapter One",
      "The Ethics Committee",
      "Selected Readings",
      "About the Contributors"
    ];
    const result = pdfBook(
      md(...titles.flatMap((title) => [`## ${title}`, prose(30)])),
      titles.map((title, index): OutlineSpec => [title, index * 3 + 1])
    );
    expect(shape(result)).toEqual([
      "0 frontmatter Executive summary",
      "0 frontmatter Programme Committee",
      "0 chapter P Chapter One",
      "0 chapter P The Ethics Committee",
      "0 backmatter Selected Readings",
      "0 backmatter About the Contributors"
    ]);
  });

  it("keeps the entries before a contents list printed at the end of the book as units", () => {
    const result = pdfBook(
      md("## First Tale", prose(30), "## Second Tale", prose(30), "## Contents", prose(3)),
      [
        ["First Tale", 1],
        ["Second Tale", 5],
        ["Contents", 9]
      ]
    );
    // Printed after the last unit, the contents is back matter by position.
    expect(shape(result)).toEqual([
      "0 chapter P First Tale",
      "0 chapter P Second Tale",
      "0 backmatter Contents"
    ]);
  });

  it("looks for an entry's title only near its page (both sides of pageSlack)", () => {
    const markdown = md("## Chapter One", prose(20), "## Notes", prose(20), "## Notes", prose(20));
    const first = markdown.indexOf("## Notes");
    const second = markdown.indexOf("## Notes", first + 1);
    const blocks: ConversionBlock[] = [
      textBlock("h0", "Chapter One", 1, 0, "section_header"),
      textBlock("h1", "Notes", 3, first, "section_header"),
      textBlock("h2", "Notes", 9, second, "section_header")
    ];
    const start = (page: number) =>
      pdfBook(
        markdown,
        [
          ["Chapter One", 1],
          ["Notes", page]
        ],
        blocks
      ).divisions.find((division) => division.title === "Notes")?.markdownStart;
    expect(start(9)).toBe(second);
    expect(start(5)).toBe(first);
  });

  it("places an entry whose title is not printed where its page's text begins", () => {
    const opening = "Opening words of the second piece begin right here today";
    const markdown = md("## Chapter One", prose(30), opening, prose(30));
    const place = (text: string) =>
      pdfBook(
        markdown,
        [
          ["Chapter One", 1],
          ["Untitled Piece", 5]
        ],
        [
          textBlock("h0", "Chapter One", 1, 0, "section_header"),
          textBlock("t1", text, 5, markdown.length)
        ]
      ).divisions.find((division) => division.title === "Untitled Piece")?.markdownStart;
    expect(place(opening)).toBe(markdown.indexOf(opening));
    // Too few words to find a page safely: the entry stays unplaced.
    expect(place("Opening words")).toBeUndefined();
  });
});

function textBlock(
  id: string,
  text: string,
  page: number,
  markdownStart: number,
  type = "text"
): ConversionBlock {
  return { id, type, text, page, markdownStart, markdownEnd: markdownStart + text.length };
}

type OutlineSpec = [title: string, page: number, level?: number];

function prose(sentences: number): string {
  return "Lorem ipsum dolor sit amet. ".repeat(sentences).trim();
}

function pdfOutline(specs: OutlineSpec[]): PdfOutlineEntry[] {
  const parents: number[] = [];
  return specs.map(([title, page, level = 1], position) => {
    parents.length = level - 1;
    const parentIndex = level > 1 ? (parents[level - 2] ?? null) : null;
    parents[level - 1] = position;
    return { title, page, level, parentIndex, position };
  });
}

function pdfBook(markdown: string, outline: OutlineSpec[] | null, blocks: ConversionBlock[] = []) {
  return detectPdfBookStructure(
    paperConversion(markdown, blocks, 40),
    outline ? { outline: pdfOutline(outline), pageLabels: [], pageCount: 40 } : null
  );
}
