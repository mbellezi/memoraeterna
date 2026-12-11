import { describe, expect, it } from "vitest";
import { validateDivisionTree, type DocumentDivisionCandidate } from "@app/domain";

import type { ConversionBlock, MarkdownConversionResult } from "../types.js";
import { detectMarkdownStructure } from "./markdown.js";
import {
  divisionsFromPaperMarkdown,
  hasProseEvidence,
  PAPER_LIMITS,
  PAPER_UNIT_POLICY,
  UNTITLED_LEAD,
  type PaperUnitPolicy
} from "./paper.js";
import {
  isPaperLabel,
  languageTaggedLabels,
  paperLanguage,
  paperSectionRole,
  readPaperHeadingTitle,
  repairSplitAccents,
  UNTITLED_LEAD_TITLES,
  type PaperLanguage
} from "./paper-lexicon.js";
import { detectPaperPdfStructure, PAPER_PDF_DETECTOR_VERSION } from "./pdf.js";
import { canonicalHeadingText, stableUuid, type PdfNavigation } from "./shared.js";

// ---------------------------------------------------------------------------------------------
// Builders
// ---------------------------------------------------------------------------------------------

/** A prose paragraph of about 95 characters per sentence. */
function prose(topic: string, sentences = 3): string {
  return Array.from(
    { length: sentences },
    (_, index) =>
      `The ${topic} paragraph explains point ${index + 1} of the argument in plain words here.`
  ).join(" ");
}

type Section = string | [heading: string, body?: string];

/** Markdown of `## heading` lines, each followed by its body (prose by default; "" for none). */
function md(...sections: Section[]): string {
  return sections
    .map((section) => {
      const [heading, body] = typeof section === "string" ? [section, undefined] : section;
      const text = body ?? prose(heading.toLowerCase());
      return text ? `## ${heading}\n\n${text}\n` : `## ${heading}\n`;
    })
    .join("\n");
}

function detect(markdown: string, policy: PaperUnitPolicy = PAPER_UNIT_POLICY) {
  return divisionsFromPaperMarkdown(markdown, [], undefined, "markdown", policy).divisions;
}

function shape(divisions: DocumentDivisionCandidate[]): string[] {
  return divisions.map(
    (division) =>
      `${division.level} ${division.kind}${division.isProcessable ? " P" : ""} ${division.title}`
  );
}

function units(divisions: DocumentDivisionCandidate[]): string[] {
  return divisions.filter((division) => division.isProcessable).map((division) => division.title);
}

function titles(divisions: DocumentDivisionCandidate[]): string[] {
  return divisions.map((division) => division.title);
}

/** A body section's prose: five sentences, well over `proseEvidenceCharacters`. */
function body(topic: string): string {
  return prose(topic, 5);
}

const REFERENCES = "- Doe, J. 2020. A study. Journal 1: 1-10.";

function isLead(division: DocumentDivisionCandidate): boolean {
  return division.metadata?.derivedFrom === UNTITLED_LEAD.marker;
}

/** The end of a title block printed as `## title` and its author line(s), when it is one. */
function titleBlockEnd(markdown: string): number {
  if (!markdown.startsWith("#")) return 0;
  const next = markdown.indexOf("\n#", 1);
  return next < 0 ? markdown.length : next + 1;
}

/** Letters or digits outside heading lines and picture placeholders. */
function hasText(slice: string): boolean {
  const body = slice.replace(/^#{1,6}[ \t][^\n]*$/gm, "").replace(/<!--[^>]*-->/g, "");
  return /[\p{Letter}\p{Number}]/u.test(body);
}

/**
 * Units are disjoint, ordered and inside the Markdown; from `from` (by default the end of the
 * title block: the first heading and the text under it) to the end every character with a letter
 * (outside heading lines) belongs to a unit; the tree is valid.
 */
function invariantProblems(
  divisions: DocumentDivisionCandidate[],
  markdown: string,
  from = titleBlockEnd(markdown)
): string[] {
  const problems: string[] = validateDivisionTree(divisions).map((issue) => issue.code);
  const ids = new Set(divisions.map((division) => division.id));
  if (ids.size !== divisions.length) problems.push("duplicate-id");
  const byId = new Map(divisions.map((division) => [division.id, division]));
  for (const division of divisions) {
    const parent = division.parentId ? byId.get(division.parentId) : undefined;
    if (parent && parent.level >= division.level) problems.push(`level:${division.title}`);
    if (division.markdownStart === undefined || division.markdownEnd === undefined)
      problems.push(`range:${division.title}`);
    else if (division.markdownEnd > markdown.length || division.markdownStart < 0)
      problems.push(`outside:${division.title}`);
  }
  const processable = divisions
    .filter((division) => division.isProcessable)
    .toSorted((left, right) => left.markdownStart! - right.markdownStart!);
  let cursor = Math.min(from, processable[0]?.markdownStart ?? markdown.length);
  for (const division of processable) {
    if (division.markdownEnd! <= division.markdownStart!) problems.push(`empty:${division.title}`);
    if (division.markdownStart! < cursor) problems.push(`overlap:${division.title}`);
    if (hasText(markdown.slice(cursor, division.markdownStart!)))
      problems.push(`gap-before:${division.title}`);
    cursor = Math.max(cursor, division.markdownEnd!);
  }
  if (processable.length > 0 && hasText(markdown.slice(cursor))) problems.push("gap-at-end");
  return problems;
}

type BlockSpec = [title: string, page: number, options?: { left?: number; height?: number }];

function blocksFor(markdown: string, specs: BlockSpec[]): ConversionBlock[] {
  let cursor = 0;
  return specs.map(([title, page, options], index) => {
    const start = markdown.indexOf(`## ${title}\n`, cursor);
    cursor = start + 1;
    const left = options?.left ?? 72;
    const height = options?.height ?? 10;
    return {
      id: `heading-${index}`,
      type: "section_header",
      text: title,
      page,
      boundingBox: { left, top: 700, right: left + 200, bottom: 700 - height },
      markdownStart: start,
      markdownEnd: start + title.length + 3
    };
  });
}

function conversion(markdown: string, blocks: ConversionBlock[] = []): MarkdownConversionResult {
  return {
    status: "converted",
    markdown,
    contentHash: "c".repeat(64),
    blocks,
    assets: [],
    engine: "docling",
    engineVersion: "test",
    profile: "standard",
    options: {},
    warnings: [],
    quality: {},
    metadata: {},
    documentStructure: { body: [], groups: [], pageCount: 9 }
  };
}

/** An outline from `[title, level, page]` rows in document order. */
function navigation(rows: Array<[title: string, level: number, page: number]>): PdfNavigation {
  const stack: number[] = [];
  const outline = rows.map(([title, level, page], position) => {
    while (stack.length > level) stack.pop();
    const parentIndex = stack.at(-1) ?? null;
    stack.length = level;
    stack.push(position);
    return { title, level, page, parentIndex, position };
  });
  return { outline, pageLabels: [], pageCount: 9 };
}

/** Every heading of `markdown` as a block on page 1 (enough for outline placement). */
function headingBlocks(markdown: string): ConversionBlock[] {
  return [...markdown.matchAll(/^## ([^\n]+)$/gm)].map((match, index) => ({
    id: `b-${index}`,
    type: "section_header",
    text: match[1]!,
    page: 1,
    markdownStart: match.index,
    markdownEnd: match.index + match[0].length
  }));
}

// ---------------------------------------------------------------------------------------------
// The unit policy
// ---------------------------------------------------------------------------------------------

describe("paper unit policy", () => {
  const markdown = md(
    "Article title",
    "Abstract",
    "Introduction",
    ["Methods", ""],
    "Participants",
    "Procedure",
    "Results",
    "Discussion",
    "References"
  );

  it("defaults to top-level sections", () => {
    expect(PAPER_UNIT_POLICY).toBe("top-level-sections");
  });

  it("makes each level-1 section a unit holding its subsections (top-level-sections)", () => {
    const divisions = detect(markdown, "top-level-sections");
    expect(shape(divisions)).toEqual([
      "0 frontmatter P Abstract",
      "0 section P Introduction",
      "0 section P Methods",
      "1 subsection Participants",
      "1 subsection Procedure",
      "0 section P Results",
      "0 section P Discussion",
      "0 backmatter P References"
    ]);
    const methods = divisions.find((division) => division.title === "Methods")!;
    expect(markdown.slice(methods.markdownStart, methods.markdownEnd)).toContain("## Procedure");
    expect(invariantProblems(divisions, markdown)).toEqual([]);
  });

  it("makes every heading with text a unit up to the next heading (every-heading)", () => {
    const divisions = detect(markdown, "every-heading");
    expect(units(divisions)).toEqual([
      "Abstract",
      "Introduction",
      "Participants",
      "Procedure",
      "Results",
      "Discussion",
      "References"
    ]);
    const methods = divisions.find((division) => division.title === "Methods")!;
    expect(methods.markdownEnd).toBe(markdown.indexOf("## Participants"));
    expect(divisions.every((division) => division.metadata?.unitPolicy === "every-heading")).toBe(
      true
    );
    expect(invariantProblems(divisions, markdown)).toEqual([]);
  });

  it("applies the policy on the outline path too", () => {
    const text = md("Paper", "Introduction", "Model", "Setup", "Results", "References");
    const nav = navigation([
      ["Introduction", 0, 1],
      ["Model", 0, 1],
      ["Setup", 1, 1],
      ["Results", 0, 1],
      ["References", 0, 1]
    ]);
    const top = detectPaperPdfStructure(conversion(text, headingBlocks(text)), nav);
    const every = detectPaperPdfStructure(
      conversion(text, headingBlocks(text)),
      nav,
      "every-heading"
    );
    expect(top.detectorVersion).toBe(PAPER_PDF_DETECTOR_VERSION);
    expect(units(top.divisions)).toEqual(["Introduction", "Model", "Results", "References"]);
    expect(units(every.divisions)).toEqual([
      "Introduction",
      "Model",
      "Setup",
      "Results",
      "References"
    ]);
    expect(invariantProblems(top.divisions, text)).toEqual([]);
    expect(invariantProblems(every.divisions, text)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------
// Lexicon
// ---------------------------------------------------------------------------------------------

describe("paper lexicon", () => {
  it.each([
    ["Considerações finais", "core", "conclusion"],
    ["Palavras finais", "core", "conclusion"],
    ["Resultados e discussão", "core", "results"],
    ["Results and Discussion", "core", "results"],
    ["Material e métodos", "core", "methods"],
    ["Materiais e Métodos", "core", "methods"],
    ["PARTE EXPERIMENTAL", "core", "methods"],
    ["Relato de caso", "core", "methods"],
    ["Referencial teórico", "core", "introduction"],
    ["Revisão de literatura", "core", "introduction"],
    ["Palavras iniciais", "core", "introduction"],
    ["Introduction: from cells to cognition", "core", "introduction"],
    ["Conclusions, limitations and future research", "core", "conclusion"],
    ["Discussion and Other Results", "core", "discussion"],
    ["Summary and conclusions", "core", "conclusion"],
    ["Notas", "backmatter", undefined],
    ["Notes", "backmatter", undefined],
    ["Agradecimentos", "backmatter", undefined],
    ["Nota de agradecimento", "backmatter", undefined],
    ["Colaboradores", "backmatter", undefined],
    ["Contribuição dos autores", "backmatter", undefined],
    ["Informações adicionais", "backmatter", undefined],
    ["Declarations", "backmatter", undefined],
    ["Abbreviations", "backmatter", undefined],
    ["Supporting information", "backmatter", undefined],
    ["Data availability", "backmatter", undefined],
    ["Declaração de disponibilidade de dados", "backmatter", undefined],
    ["Referências bibliográficas", "backmatter", undefined],
    ["References (*included in this meta-analysis)", "backmatter", undefined],
    ["REFER ˆ ENCIAS", "backmatter", undefined],
    ["6. BIBLIOGRAFIA", "backmatter", undefined],
    ["Resumo", "frontmatter", undefined],
    ["Author summary", "frontmatter", undefined],
    ["Apêndice - Uma representação para as matrizes", "appendix", undefined],
    ["Online Appendix: Data List", "appendix", undefined],
    ["Anexo 1 Coeficientes do modelo", "appendix", undefined],
    ["Keywords: a; b", "metadata", undefined],
    ["Palavras-chave", "metadata", undefined],
    ["Correspondência", "metadata", undefined],
    ["Como citar este artigo:", "metadata", undefined],
    ["RESEARCH ARTICLE", "metadata", undefined],
    ["Artigos", "metadata", undefined],
    ["Sumário", "toc", undefined],
    // Spanish, French, Italian, German
    ["Conclusiones", "core", "conclusion"],
    ["Materiales y métodos", "core", "methods"],
    ["Matériel et méthodes", "core", "methods"],
    ["Remerciements", "backmatter", undefined],
    ["Ringraziamenti", "backmatter", undefined],
    ["Ergebnisse", "core", "results"],
    ["Danksagung", "backmatter", undefined]
  ])("reads %s as %s", (title, role, stage) => {
    const read = paperSectionRole(title);
    expect(read.role).toBe(role);
    expect(read.stage).toBe(stage);
  });

  it.each([
    "Results of the second experiment",
    "Notes on method",
    "Discussion of the Brazilian case",
    "Review of related cases",
    "Received wisdom and its critics",
    "Correspondence between theory and data",
    "Introduction to the special issue",
    "Method moderators",
    "Data",
    "A meta-analysis of the effects of design thinking"
  ])("reads %s as an ordinary heading", (title) => {
    expect(paperSectionRole(title).role).toBe("unknown");
  });

  it("marks the introduction proper and the abstracts", () => {
    expect(paperSectionRole("1 Introdução").opening).toBe(true);
    expect(paperSectionRole("Literature review").opening).toBeUndefined();
    expect(paperSectionRole("ABSTRACT").abstract).toBe(true);
    expect(paperSectionRole("Palabras clave: a").keywords).toBe(true);
  });

  it("puts split accents back only where the converter split them", () => {
    expect(repairSplitAccents("Referˆ encias")).toBe("Referências");
    expect(repairSplitAccents("INTRODUC ¸ ˜ AO")).toBe("INTRODUÇÃO");
    expect(repairSplitAccents("representa¸ c˜ ao")).toBe("representação");
    expect(repairSplitAccents("determin´ ıstico")).toBe("determinístico");
    expect(repairSplitAccents("D´Avila")).toBe("D´Avila");
    expect(repairSplitAccents("Plain title")).toBe("Plain title");
  });
});

// ---------------------------------------------------------------------------------------------
// Family 1: the outline
// ---------------------------------------------------------------------------------------------

describe("paper outline", () => {
  it("makes the outline's top-level sections units and completes the matter it leaves out", () => {
    const text = md(
      "Paper title",
      "Abstract",
      "1 Introduction",
      "2 Model",
      "2.1 Encoder",
      "2.2 Decoder",
      "3 Conclusion",
      "Acknowledgements",
      "References",
      "Unlisted remark"
    );
    const nav = navigation([
      ["Introduction", 0, 1],
      ["Model", 0, 1],
      ["Encoder", 1, 1],
      ["Decoder", 1, 1],
      ["Conclusion", 0, 1]
    ]);
    const result = detectPaperPdfStructure(conversion(text, headingBlocks(text)), nav);
    expect(shape(result.divisions)).toEqual([
      "0 frontmatter P Abstract",
      "0 section P Introduction",
      "0 section P Model",
      "1 subsection Encoder",
      "1 subsection Decoder",
      "0 section P Conclusion",
      "0 backmatter P Acknowledgements",
      "0 backmatter P References"
    ]);
    expect(result.metadata.outlineUsed).toBe(true);
    expect(invariantProblems(result.divisions, text)).toEqual([]);
    const introduction = result.divisions[1]!;
    expect(introduction.id).toBe(stableUuid("pdf-outline:1:Introduction:0"));
  });

  it("drops export debris and reads the Markdown when too little is left", () => {
    const text = md("Paper title", "INTRODUÇÃO", "RESULTADOS", "REFERÊNCIAS");
    const nav = navigation([
      ["MTBlankEqn", 0, 1],
      ["_Ref6790778", 0, 2],
      ["_GoBack", 0, 3]
    ]);
    const result = detectPaperPdfStructure(conversion(text, headingBlocks(text)), nav);
    expect(result.metadata.outlineUsed).toBe(false);
    expect(titles(result.divisions)).toEqual(["INTRODUÇÃO", "RESULTADOS", "REFERÊNCIAS"]);
    expect(result.warnings).toContain("structure.pdf.outlineNotPrinted");
  });

  it("reads a single top entry titled as the paper as the title over its sections", () => {
    const text = md("A study of things", "Introduction", "Methods", "References");
    const nav = navigation([
      ["A study of things", 0, 1],
      ["Introduction", 1, 1],
      ["Methods", 1, 1],
      ["References", 1, 1]
    ]);
    const result = detectPaperPdfStructure(conversion(text, headingBlocks(text)), nav);
    expect(shape(result.divisions)).toEqual([
      "0 section P Introduction",
      "0 section P Methods",
      "0 backmatter P References"
    ]);
  });

  it("keeps a single top entry that is a section label as the section", () => {
    const text = md("Paper", "Introduction", "Scope", "Aims");
    const nav = navigation([
      ["Introduction", 0, 1],
      ["Scope", 1, 1],
      ["Aims", 1, 1]
    ]);
    const result = detectPaperPdfStructure(conversion(text, headingBlocks(text)), nav);
    expect(shape(result.divisions)).toEqual([
      "0 section P Introduction",
      "1 subsection Scope",
      "1 subsection Aims"
    ]);
  });

  it("drops the labels nested under an abstract, so the body's own labels never overlap them", () => {
    const text = md(
      "Abstract",
      ["Background", "Short."],
      ["Methods", "Short."],
      ["Results", "Short."],
      ["Conclusion", "Short."],
      "Background",
      "Methods",
      "Results",
      "Discussion",
      "Conclusion",
      "References"
    );
    const nav = navigation([
      ["Abstract", 0, 1],
      ["Background", 1, 1],
      ["Methods", 1, 1],
      ["Results", 1, 1],
      ["Conclusion", 1, 1],
      ["Background", 0, 2],
      ["Methods", 0, 2],
      ["Results", 0, 2],
      ["Discussion", 0, 2],
      ["Conclusion", 0, 2],
      ["References", 0, 2]
    ]);
    const pages = headingBlocks(text).map((block, index) => ({
      ...block,
      page: index < 5 ? 1 : 2
    }));
    const result = detectPaperPdfStructure(conversion(text, pages), nav);
    expect(units(result.divisions)).toEqual([
      "Abstract",
      "Background",
      "Methods",
      "Results",
      "Discussion",
      "Conclusion",
      "References"
    ]);
    const background = result.divisions.find((division) => division.title === "Background")!;
    expect(background.markdownStart).toBe(text.lastIndexOf("## Background"));
    expect(invariantProblems(result.divisions, text)).toEqual([]);
  });

  it("drops unknown children of the references (biographies), never labelled ones", () => {
    const text = md(
      "Introduction",
      "Discussion",
      "Declarations",
      "Competing interests",
      "References",
      "Jane Doe"
    );
    const nav = navigation([
      ["Introduction", 0, 1],
      ["Discussion", 0, 1],
      ["Declarations", 0, 1],
      ["Competing interests", 1, 1],
      ["References", 0, 1],
      ["Jane Doe", 1, 1]
    ]);
    const result = detectPaperPdfStructure(conversion(text, headingBlocks(text)), nav);
    expect(titles(result.divisions)).toEqual([
      "Introduction",
      "Discussion",
      "Declarations",
      "Competing interests",
      "References"
    ]);
  });

  it.each([
    [2, true],
    [1, false]
  ])("uses an outline with %i of 4 entries printed only from half of them", (printed, used) => {
    const titlesPrinted = ["Introduction", "Results"].slice(0, printed);
    const text = md("Paper", ...titlesPrinted, "Closing words");
    const nav = navigation([
      ["Introduction", 0, 1],
      ["Results", 0, 1],
      ["Anchor 1", 0, 1],
      ["Anchor 2", 0, 1]
    ]);
    const blocks = [
      ...headingBlocks(text),
      ...[2, 3, 4, 5].map((page) => ({
        id: `p-${page}`,
        type: "text",
        text: "x",
        page: 1,
        markdownStart: text.length - page,
        markdownEnd: text.length - page + 1
      }))
    ];
    const result = detectPaperPdfStructure(conversion(text, blocks), nav);
    expect(result.metadata.outlineUsed).toBe(used);
    expect(invariantProblems(result.divisions, text)).toEqual([]);
  });

  it("places entries with repeated titles in order, never on one heading twice", () => {
    const text = md(
      "Paper",
      "Results",
      "Class size",
      "Region",
      "Discussion",
      "Class size",
      "Region"
    );
    const nav = navigation([
      ["Results", 0, 1],
      ["Class size", 1, 1],
      ["Region", 1, 1],
      ["Discussion", 0, 1],
      ["Class size", 1, 1],
      ["Region", 1, 1]
    ]);
    const result = detectPaperPdfStructure(conversion(text, headingBlocks(text)), nav);
    const starts = result.divisions.map((division) => division.markdownStart);
    expect(new Set(starts).size).toBe(6);
    expect(invariantProblems(result.divisions, text)).toEqual([]);
  });

  it("drops title entries before the Introduction, never thematic entries of a paper without one", () => {
    const text = md(
      ["Título do artigo", "Autora Um"],
      ["Article title", "Author One"],
      "Introdução",
      "Conclusões"
    );
    const withIntroduction = navigation([
      ["Título do artigo", 0, 1],
      ["Article title", 0, 1],
      ["Introdução", 0, 1],
      ["Conclusões", 0, 2]
    ]);
    expect(
      titles(
        detectPaperPdfStructure(conversion(text, headingBlocks(text)), withIntroduction).divisions
      )
    ).toEqual(["Introdução", "Conclusões"]);
    const thematic = md("Paper", "Counterexamples", "An alternative explanation", "Conclusion");
    const nav = navigation([
      ["Counterexamples", 0, 1],
      ["An alternative explanation", 0, 1],
      ["Conclusion", 0, 2]
    ]);
    expect(
      titles(detectPaperPdfStructure(conversion(thematic, headingBlocks(thematic)), nav).divisions)
    ).toEqual(["Counterexamples", "An alternative explanation", "Conclusion"]);
  });

  it("covers a body printed before the outline's first section with an untitled opening", () => {
    const text = [
      "## Paper title",
      "",
      "JEL Classification: E52",
      "",
      prose("opening", 6),
      "",
      md("Data", "Estimation", "Conclusion", "References")
    ].join("\n");
    const nav = navigation([
      ["Data", 0, 1],
      ["Estimation", 0, 1],
      ["Conclusion", 0, 1]
    ]);
    const result = detectPaperPdfStructure(conversion(text, headingBlocks(text)), nav);
    expect(titles(result.divisions)[0]).toBe(UNTITLED_LEAD_TITLES.en);
    expect(invariantProblems(result.divisions, text)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------
// Family 2: hierarchy without numbering
// ---------------------------------------------------------------------------------------------

describe("paper hierarchy without numbering", () => {
  it("nests the headings that follow an empty body section, never under a section with prose", () => {
    const markdown = md(
      "Title of the paper",
      "Abstract",
      "Introduction",
      ["Results", ""],
      "Genetic diversity",
      "Genetic structure",
      ["Discussion", ""],
      "Population structure",
      "Clonal structure",
      "Conclusion",
      ["Materials and Methods", prose("materials and methods", 5)],
      "Sampling sites",
      "References"
    );
    expect(shape(detect(markdown))).toEqual([
      "0 frontmatter P Abstract",
      "0 section P Introduction",
      "0 section P Results",
      "1 subsection Genetic diversity",
      "1 subsection Genetic structure",
      "0 section P Discussion",
      "1 subsection Population structure",
      "1 subsection Clonal structure",
      "0 section P Conclusion",
      "0 section P Materials and Methods",
      "0 section P Sampling sites",
      "0 backmatter P References"
    ]);
  });

  it("never nests the thematic headings of an article whose sections all have text", () => {
    const markdown = md(
      "Title of the essay",
      "Introduction",
      "Memory and its limits",
      "The driver case",
      "Results of a dilemma",
      "Conclusion",
      "References"
    );
    expect(shape(detect(markdown))).toEqual([
      "0 section P Introduction",
      "0 section P Memory and its limits",
      "0 section P The driver case",
      "0 section P Results of a dilemma",
      "0 section P Conclusion",
      "0 backmatter P References"
    ]);
  });

  it("nests a label of the same stage under an empty section, never one of another stage", () => {
    const markdown = md(
      "Título",
      "INTRODUÇÃO",
      ["PARTE EXPERIMENTAL", ""],
      "Materiais e métodos",
      "Síntese das amostras",
      "RESULTADOS E DISCUSSÕES",
      "CONCLUSÃO"
    );
    expect(shape(detect(markdown))).toEqual([
      "0 section P INTRODUÇÃO",
      "0 section P PARTE EXPERIMENTAL",
      "1 subsection Materiais e métodos",
      "1 subsection Síntese das amostras",
      "0 section P RESULTADOS E DISCUSSÕES",
      "0 section P CONCLUSÃO"
    ]);
  });

  it("restarts numbering under an empty section of an unnumbered paper", () => {
    const markdown = md(
      "Title",
      "Background",
      ["Results", ""],
      "1. Family information",
      ["2. NIPD results", ""],
      "2.1 Sequencing",
      "3. Validation",
      "Discussion"
    );
    expect(shape(detect(markdown))).toEqual([
      "0 section P Background",
      "0 section P Results",
      "1 subsection 1. Family information",
      "1 subsection 2. NIPD results",
      "2 subsection 2.1 Sequencing",
      "1 subsection 3. Validation",
      "0 section P Discussion"
    ]);
  });

  it.each([
    [8.9, 1],
    [9.1, 0]
  ])("reads a heading %f high under 10-high sections at level %i", (height, level) => {
    const markdown = md("Title", "Introduction", "A thematic part", "Detail", "Conclusion");
    const blocks = blocksFor(markdown, [
      ["Title", 1, { height: 30 }],
      ["Introduction", 1],
      ["A thematic part", 2],
      ["Detail", 2, { height }],
      ["Conclusion", 3]
    ]);
    const result = detectPaperPdfStructure(conversion(markdown, blocks), null);
    expect(result.divisions.find((division) => division.title === "Detail")?.level).toBe(level);
    expect(PAPER_LIMITS.smallerHeadingRatio).toBe(0.9);
  });

  it("keeps a top-size heading at the top inside a section that holds smaller subsections", () => {
    const markdown = md(
      "Title",
      "Introduction",
      ["Material e Métodos", ""],
      "Área de estudo",
      "Tratamento taxonômico",
      "Resultados"
    );
    const blocks = blocksFor(markdown, [
      ["Title", 1, { height: 30 }],
      ["Introduction", 1],
      ["Material e Métodos", 2],
      ["Área de estudo", 2, { height: 8.5 }],
      ["Tratamento taxonômico", 3],
      ["Resultados", 4]
    ]);
    const result = detectPaperPdfStructure(conversion(markdown, blocks), null);
    expect(shape(result.divisions)).toEqual([
      "0 section P Introduction",
      "0 section P Material e Métodos",
      "1 subsection Área de estudo",
      "0 section P Tratamento taxonômico",
      "0 section P Resultados"
    ]);
  });

  it("nests lettered and bulleted headings under the heading before them", () => {
    const markdown = md(
      "Title",
      "Introduction",
      ["Methods", ""],
      "Statistical analyses",
      "a) Relative susceptibility",
      "b) Statistical models",
      "Resultados",
      "· Quanto aos serviços de água",
      "· Quanto ao esgoto"
    );
    expect(shape(detect(markdown))).toEqual([
      "0 section P Introduction",
      "0 section P Methods",
      "1 subsection Statistical analyses",
      "2 subsection a) Relative susceptibility",
      "2 subsection b) Statistical models",
      "0 section P Resultados",
      "1 subsection Quanto aos serviços de água",
      "1 subsection Quanto ao esgoto"
    ]);
  });

  it.each([
    [PAPER_LIMITS.proseEvidenceCharacters - 1, 1],
    [PAPER_LIMITS.proseEvidenceCharacters, 0]
  ])(
    "reads a section with %i characters of its own as a short lead: next heading at level %i",
    (size, level) => {
      const markdown = md(
        "Title",
        "Introduction",
        ["Methods", "x".repeat(size)],
        "Sampling",
        "Discussion"
      );
      expect(detect(markdown).find((division) => division.title === "Sampling")?.level).toBe(level);
    }
  );

  it.each([
    [PAPER_LIMITS.emptyBodyCharacters, 0],
    [PAPER_LIMITS.emptyBodyCharacters + 1, 1]
  ])(
    "reads a heading over %i characters, before a body label, as a new study: level %i",
    (size, level) => {
      const markdown = md(
        "Title",
        "Introduction",
        ["Methods", "One lead sentence."],
        "Participants",
        ["Experiment 2", "x".repeat(size)],
        "Method",
        "Discussion"
      );
      const divisions = detect(markdown);
      expect(divisions.find((division) => division.title === "Participants")?.level).toBe(1);
      expect(divisions.find((division) => division.title === "Experiment 2")?.level).toBe(level);
    }
  );

  it.each([
    [PAPER_LIMITS.indentationMin - 1, 0],
    [PAPER_LIMITS.indentationMin, 1],
    [PAPER_LIMITS.indentationMax, 1],
    [PAPER_LIMITS.indentationMax + 1, 0]
  ])("reads a heading indented %i points under a body section at level %i", (indent, level) => {
    const markdown = md("Title", "Introduction", "Literature review", "Earlier work", "Discussion");
    const blocks = blocksFor(markdown, [
      ["Title", 1],
      ["Introduction", 1],
      ["Literature review", 1, { left: 72 }],
      ["Earlier work", 1, { left: 72 + indent }],
      ["Discussion", 2]
    ]);
    const result = detectPaperPdfStructure(conversion(markdown, blocks), null);
    expect(result.divisions.find((division) => division.title === "Earlier work")?.level).toBe(
      level
    );
  });

  it("holds the sub-lists of an empty references heading, never headings after a references list", () => {
    const listed = md("Title", "Introduction", ["References", ""], "Legislation", "Case law");
    expect(shape(detect(listed))).toEqual([
      "0 section P Introduction",
      "0 backmatter P References",
      "1 subsection Legislation",
      "1 subsection Case law"
    ]);
    const after = md("Title", "Introduction", "References", "Jane Doe");
    expect(shape(detect(after))).toEqual(["0 section P Introduction", "0 backmatter P References"]);
  });
});

// ---------------------------------------------------------------------------------------------
// Family 3: what is not a section
// ---------------------------------------------------------------------------------------------

describe("paper headings that are not sections", () => {
  it("drops captions, statements, examples and list items, never sections named alike", () => {
    const markdown = md(
      "Title",
      "Introduction",
      "Figura 1",
      "Tabela 2 Distribuição dos casos",
      "Quadro 1",
      "Gráfico 3",
      "Fig 1",
      "Box 1. HTT as a fundamental step",
      "Figures of speech in political rhetoric",
      "Theorem 1.",
      "Proof.",
      "Demonstrac ¸˜ ao 1.",
      "Remarks",
      "Proof of the main theorem",
      "(5) Max died before he saw his grandchildren.",
      "12) Os profissionais são comunicados sobre a alta?",
      "1) Scope of the review",
      "Conclusion"
    );
    expect(titles(detect(markdown))).toEqual([
      "Introduction",
      "Figures of speech in political rhetoric",
      "Remarks",
      "Proof of the main theorem",
      "1) Scope of the review",
      "Conclusion"
    ]);
  });

  it.each([
    [PAPER_LIMITS.listItemRun - 1, 4],
    [PAPER_LIMITS.listItemRun, 0]
  ])(
    "reads %i short items numbered like '1)' as sections only below the list run",
    (count, kept) => {
      const items = Array.from({ length: count }, (_, index): Section => [
        `${index + 1}) Topic number ${index + 1}`,
        "A short answer."
      ]);
      const markdown = md("Title", "Introduction", ...items, "Conclusion");
      const listed = titles(detect(markdown)).filter((title) => /^\d+\)/.test(title));
      expect(listed.length).toBe(Math.min(kept, count));
    }
  );

  it("drops the labels of a structured abstract and an author summary's questions", () => {
    const markdown = md(
      "Article title",
      ["Abstract", ""],
      ["Background", "Short background."],
      ["Methods and findings", "Short methods."],
      ["Conclusions", "Short conclusion."],
      ["Why was this study done?", "Because."],
      "Introduction",
      "Methods",
      "Results",
      "Discussion",
      "References"
    );
    const divisions = detect(markdown);
    expect(titles(divisions)).toEqual([
      "Abstract",
      "Introduction",
      "Methods",
      "Results",
      "Discussion",
      "References"
    ]);
    expect(invariantProblems(divisions, markdown)).toEqual([]);
  });

  it.each([
    [
      PAPER_LIMITS.abstractLabelMaxCharacters,
      ["Abstract", "Background", "Methods", "Results", "Discussion"]
    ],
    [
      PAPER_LIMITS.abstractLabelMaxCharacters + 1,
      [
        "Abstract",
        "Background",
        "Methods",
        "Results",
        "Background",
        "Methods",
        "Results",
        "Discussion"
      ]
    ]
  ])(
    "reads an abstract label holding %i characters as a label only up to the limit",
    (size, expected) => {
      const markdown = md(
        "Article title",
        ["Abstract", ""],
        ["Background", "b".repeat(size)],
        ["Methods", "Short."],
        ["Results", "Short."],
        "Background",
        "Methods",
        "Results",
        "Discussion"
      );
      expect(titles(detect(markdown))).toEqual(expected);
    }
  );

  it.each([
    [0, ["Abstract", "Methods", "Results", "Discussion"]],
    [1, ["Abstract", "Results", "Methods", "Results", "Discussion"]]
  ])("ends a structured abstract run at its total limit (+%i per label)", (extra, expected) => {
    const size = PAPER_LIMITS.structuredAbstractMaxCharacters / 3 + extra;
    const markdown = md(
      "Article title",
      ["Abstract", ""],
      ["Background", "b".repeat(size)],
      ["Methods", "m".repeat(size)],
      ["Results", "r".repeat(size)],
      "Methods",
      "Results",
      "Discussion"
    );
    expect(titles(detect(markdown))).toEqual(expected);
  });

  it("drops title lines, author lines, correspondence, keywords and journal labels", () => {
    const markdown = md(
      ["ARTIGO", ""],
      ["Discricionariedade desenvolvimentista e", ""],
      ["controles democráticos: uma tipologia dos desajustes", "Autor Um, Autor Dois"],
      "Resumo",
      ["Palavras-chave", "um; dois"],
      ["Correspondência", "Rua X, 10."],
      ["Rosane Meire da Silva I", "Universidade Y"],
      "1 INTRODUÇÃO",
      "2 CONCLUSÃO"
    );
    expect(titles(detect(markdown))).toEqual(["Resumo", "1 INTRODUÇÃO", "2 CONCLUSÃO"]);
  });

  it("drops running heads that print the title with a page number", () => {
    const title = "Abundance of host fish in field and laboratory";
    const markdown = md(title, "Introduction", `4 ${title}`, "Methods", `48 ${title}`, "Summary");
    expect(titles(detect(markdown))).toEqual(["Introduction", "Methods", "Summary"]);
    expect(detect(markdown).at(-1)?.kind).toBe("section");
  });

  it.each([
    [PAPER_LIMITS.titleBlockLineCharacters, false],
    [PAPER_LIMITS.titleBlockLineCharacters + 1, true]
  ])(
    "reads a heading after the abstracts over two lines of %i characters as a title: kept %s",
    (size, kept) => {
      const markdown = [
        "## Resumo",
        "",
        prose("resumo"),
        "",
        "## Abstract",
        "",
        prose("abstract", 4),
        "",
        "## Jacobeus nos trópicos",
        "",
        "T".repeat(size),
        "",
        "Author Name",
        "",
        prose("opening", 6),
        "",
        md("Sobre a Jacobeia", "Considerações finais")
      ].join("\n");
      expect(titles(detect(markdown)).includes("Jacobeus nos trópicos")).toBe(kept);
      expect(invariantProblems(detect(markdown), markdown)).toEqual([]);
    }
  );

  it.each([
    [PAPER_LIMITS.maxHeadingLength, true],
    [PAPER_LIMITS.maxHeadingLength + 1, false]
  ])("reads a heading line of %i characters as a heading: %s", (size, kept) => {
    const long = `Long ${"w".repeat(size - 5)}`;
    const markdown = md("Title", "Introduction", long, "Conclusion");
    expect(titles(detect(markdown)).includes(long)).toBe(kept);
  });

  it("drops sentence fragments and lines that introduce a quotation", () => {
    const markdown = md(
      "Title",
      "Introduction",
      "glabro próximo ao ápice; estigma truncado.",
      "E o autor continua:",
      "Conclusion"
    );
    expect(titles(detect(markdown))).toEqual(["Introduction", "Conclusion"]);
  });
});

// ---------------------------------------------------------------------------------------------
// Family 4: a body that starts without a heading
// ---------------------------------------------------------------------------------------------

describe("untitled opening", () => {
  const opening = (sentences: number) =>
    [
      "## Qualified immunity for following orders",
      "",
      "Jane Doe",
      "",
      prose("opening", sentences),
      "",
      md("I. ORIGINS", "II. COUNSEL", "III. CONCLUSION")
    ].join("\n");

  it("gives the opening a derived unit, marked and proposed", () => {
    const markdown = opening(6);
    const divisions = detect(markdown);
    const lead = divisions[0]!;
    expect(lead.title).toBe(UNTITLED_LEAD_TITLES.en);
    expect(lead.metadata?.derivedFrom).toBe("untitled-lead");
    expect(lead.reviewStatus).toBe("proposed");
    expect(lead.confidence).toBeLessThan(0.8);
    expect(lead.isProcessable).toBe(true);
    expect(markdown.slice(lead.markdownStart, lead.markdownEnd)).toContain("point 6");
    expect(titles(divisions).slice(1)).toEqual(["I. ORIGINS", "II. COUNSEL", "III. CONCLUSION"]);
    expect(invariantProblems(divisions, markdown)).toEqual([]);
  });

  it("keeps the opening's identity when the text before it changes", () => {
    const first = detect(opening(6))[0]!;
    const shifted = detect(`## Preface line\n\nShort.\n\n${opening(6)}`)[0]!;
    expect(shifted.id).toBe(first.id);
    expect(first.id).toBe(stableUuid(`paper-untitled-lead:${canonicalHeadingText("I. ORIGINS")}`));
  });

  it.each([
    [5, false],
    [6, true]
  ])("needs at least the minimum of prose (%i sentences: unit %s)", (sentences, created) => {
    // A sentence and its space are 77 characters: 5 make 384, 6 make 461; the minimum is 400.
    expect(PAPER_LIMITS.leadMinimumCharacters).toBe(400);
    const divisions = detect(opening(sentences));
    expect(divisions[0]?.title === UNTITLED_LEAD_TITLES.en).toBe(created);
  });

  it("gives prose printed before an Introduction a front-matter unit, never a section", () => {
    const markdown = [
      "## Paper",
      "",
      "Jane Doe",
      "",
      prose("front", 8),
      "",
      md("1 Introduction", "2 Methods")
    ].join("\n");
    const divisions = detect(markdown);
    expect(shape(divisions)).toEqual([
      `0 frontmatter P ${UNTITLED_LEAD_TITLES.en}`,
      "0 section P 1 Introduction",
      "0 section P 2 Methods"
    ]);
    expect(divisions[0]!.markdownStart).toBe(markdown.indexOf("The front paragraph"));
    expect(invariantProblems(divisions, markdown, markdown.indexOf("The front"))).toEqual([]);
    // With an abstract heading, the abstract holds everything up to the Introduction.
    const withAbstract = md(
      ["Paper", "Jane Doe"],
      ["Abstract", prose("front", 8)],
      "1 Introduction"
    );
    expect(titles(detect(withAbstract))).toEqual(["Abstract", "1 Introduction"]);
  });

  it("ends an abstract at its keywords line and gives the rest to the opening", () => {
    const markdown = [
      "## Abstract",
      "",
      prose("abstract"),
      "",
      "Keywords:",
      "",
      "memory; perception",
      "",
      prose("opening", 6),
      "",
      md("Methods", "Results")
    ].join("\n");
    const divisions = detect(markdown);
    expect(titles(divisions)).toEqual(["Abstract", UNTITLED_LEAD_TITLES.en, "Methods", "Results"]);
    expect(divisions[1]!.markdownStart).toBe(markdown.indexOf("The opening paragraph"));
    expect(invariantProblems(divisions, markdown)).toEqual([]);
  });

  it.each([
    [PAPER_LIMITS.abstractMaxCharacters - 400, false],
    [PAPER_LIMITS.abstractMaxCharacters + 400, true]
  ])("splits an abstract of about %i characters with no keywords line: %s", (size, split) => {
    // The abstract's own paragraph is 3 sentences of 77 characters; the rest is the case.
    const sentences = Math.round((size - 231) / 77);
    const markdown = [
      "## ABSTRACT",
      "",
      prose("abstract"),
      "",
      prose("case", sentences),
      "",
      md("RELATO DE CASO", "DISCUSSÃO")
    ].join("\n");
    expect(detect(markdown).some(isLead)).toBe(split);
  });

  it.each([
    [PAPER_LIMITS.proseParagraphCharacters - 1, false],
    [PAPER_LIMITS.proseParagraphCharacters, true]
  ])("counts a paragraph of %i characters as prose: %s", (size, counted) => {
    const sentence = `${"w".repeat(size - 1)}.`;
    const paragraphs = Array.from({ length: 3 }, () => sentence).join("\n\n");
    const markdown = ["## Title of it", "", paragraphs, "", md("Data", "Results")].join("\n");
    expect(titles(detect(markdown)).includes(UNTITLED_LEAD_TITLES.en)).toBe(counted);
  });
});

// ---------------------------------------------------------------------------------------------
// Families 5 and 6: papers without sections; numbering
// ---------------------------------------------------------------------------------------------

describe("paper numbering and papers without sections", () => {
  it("never makes sections of run-in bold openers", () => {
    const markdown = [
      "## Efficient integrated quantum memory",
      "",
      `**Fabrication and setup.** ${prose("setup", 4)}`,
      "",
      `**Results.** ${prose("results", 4)}`,
      "",
      md("References")
    ].join("\n");
    const divisions = detect(markdown);
    expect(titles(divisions)).toEqual([UNTITLED_LEAD_TITLES.en, "References"]);
    expect(divisions[1]!.kind).toBe("backmatter");
  });

  it("reads roman sections with lettered subsections and appendices after the references", () => {
    const markdown = md(
      "Title",
      "I. INTRODUCTION",
      ["II. MODEL AND METHOD", ""],
      "A. Model Hamiltonian",
      "B. Observables",
      "C. Spatial range",
      "D. Half filling",
      "III. CONCLUSION",
      "REFERENCES",
      "APPENDIX A: EXACT DIAGONALIZATION",
      "APPENDIX B: TRIAL WAVE FUNCTION"
    );
    expect(shape(detect(markdown))).toEqual([
      "0 section P I. INTRODUCTION",
      "0 section P II. MODEL AND METHOD",
      "1 subsection A. Model Hamiltonian",
      "1 subsection B. Observables",
      "1 subsection C. Spatial range",
      "1 subsection D. Half filling",
      "0 section P III. CONCLUSION",
      "0 backmatter P REFERENCES",
      "0 appendix P APPENDIX A: EXACT DIAGONALIZATION",
      "0 appendix P APPENDIX B: TRIAL WAVE FUNCTION"
    ]);
  });

  it("reads bare roman numerals in sequence as sections, never a lone one", () => {
    const sequence = md("Juristas", "Resumo", "I", "II", "III", "Referências");
    expect(titles(detect(sequence))).toEqual(["Resumo", "I", "II", "III", "Referências"]);
    const lone = md("Title", "Introduction", "I", "Conclusion");
    const single = detect(lone).find((division) => division.title === "I");
    expect(single?.metadata?.levelFrom).not.toBe("numbering");
  });

  it("reads lettered appendices in sequence after the references, never captions out of it", () => {
    const markdown = md(
      "Title",
      "1 Introduction",
      "2 Conclusion",
      "References",
      "A Additional Details",
      "A.1 Pre-training",
      "B Detailed Setup",
      "A: Probability estimates",
      "C Ablation Studies"
    );
    expect(shape(detect(markdown))).toEqual([
      "0 section P 1 Introduction",
      "0 section P 2 Conclusion",
      "0 backmatter P References",
      "0 appendix P A Additional Details",
      "1 subsection A.1 Pre-training",
      "0 appendix P B Detailed Setup",
      "0 appendix P C Ablation Studies"
    ]);
  });

  it("keeps numbered back matter as back matter and nests an appendix's own numbering", () => {
    const markdown = md(
      "Title",
      "1. Introduction",
      "2. Evaluation",
      "3. References",
      "Appendix A",
      "1. Background",
      "2. Policy",
      "Appendix B"
    );
    expect(shape(detect(markdown))).toEqual([
      "0 section P 1. Introduction",
      "0 section P 2. Evaluation",
      "0 backmatter P 3. References",
      "0 appendix P Appendix A",
      "1 subsection 1. Background",
      "1 subsection 2. Policy",
      "0 appendix P Appendix B"
    ]);
  });
});

// ---------------------------------------------------------------------------------------------
// Identity
// ---------------------------------------------------------------------------------------------

describe("paper division identity", () => {
  it("keeps the identity inputs of headings found as before", () => {
    const markdown = md("Title", "Introduction", "Methods");
    const divisions = detect(markdown);
    const start = markdown.indexOf("## Introduction");
    expect(divisions[0]!.id).toBe(stableUuid(`paper-markdown:${start}:introduction`));
    expect(detectMarkdownStructure(markdown, "paper").detectorVersion).toBe("markdown-paper-v4");
  });
});

// ---------------------------------------------------------------------------------------------
// Properties and hostile input
// ---------------------------------------------------------------------------------------------

function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

const VOCABULARY = [
  "Abstract",
  "Resumo",
  "Keywords",
  "Introduction",
  "Introdução",
  "Background",
  "Methods",
  "Materiais e métodos",
  "Results",
  "Resultados e discussão",
  "Discussion",
  "Conclusion",
  "Considerações finais",
  "References",
  "Referências",
  "Notes",
  "Acknowledgements",
  "Appendix",
  "A Additional details",
  "B Setup",
  "A.1 Detail",
  "1 Introduction",
  "2 Model",
  "2.1 Encoder",
  "3 Results",
  "I. INTRODUCTION",
  "II. MODEL",
  "A. Hamiltonian",
  "I",
  "II",
  "a) Item",
  "· Bullet heading",
  "Figure 1",
  "Tabela 2",
  "Theorem 1.",
  "(5) Example.",
  "12) Question?",
  "Contents",
  "Correspondence",
  "A thematic heading",
  "Another theme",
  "Why was this study done?",
  "Running head of the paper"
];

function randomPaper(next: () => number): { markdown: string; blocks: ConversionBlock[] } {
  const count = 2 + Math.floor(next() * 22);
  const parts: string[] = [];
  if (next() < 0.5) parts.push(prose("front", 1 + Math.floor(next() * 8)), "");
  for (let index = 0; index < count; index += 1) {
    const title = VOCABULARY[Math.floor(next() * VOCABULARY.length)]!;
    parts.push(`${"#".repeat(1 + Math.floor(next() * 3))} ${title}`, "");
    const body = next();
    if (body < 0.2) continue;
    if (body < 0.3) parts.push("<!-- image -->", "");
    else if (body < 0.4) parts.push("Keywords: one; two", "");
    else parts.push(prose(`p${index}`, 1 + Math.floor(next() * 5)), "");
  }
  const markdown = parts.join("\n");
  const blocks = [...markdown.matchAll(/^#{1,3} ([^\n]+)$/gm)].map((match, index) => ({
    id: `r-${index}`,
    type: "section_header",
    text: match[1]!,
    page: 1 + Math.floor(index / 3),
    boundingBox: {
      left: 50 + Math.floor(next() * 80),
      top: 700,
      right: 400,
      bottom: 700 - (8 + next() * 4)
    },
    markdownStart: match.index,
    markdownEnd: match.index + match[0].length
  }));
  return { markdown, blocks };
}

describe("paper detection invariants", () => {
  it("keeps units disjoint, ordered, inside the Markdown and covering the body, on any paper", () => {
    const next = random(20261210);
    for (let sample = 0; sample < 300; sample += 1) {
      const { markdown, blocks } = randomPaper(next);
      for (const policy of ["top-level-sections", "every-heading"] as const) {
        const plain = detect(markdown, policy);
        // Random headings have no title block: coverage is checked from the first unit here, and
        // from the end of the title block on the generated papers below.
        const from = markdown.length;
        expect(invariantProblems(plain, markdown, from), `markdown ${sample} ${policy}`).toEqual(
          []
        );
        const pdf = detectPaperPdfStructure(conversion(markdown, blocks), null, policy).divisions;
        expect(invariantProblems(pdf, markdown, from), `pdf ${sample} ${policy}`).toEqual([]);
        const headings = blocks.filter(() => next() < 0.7);
        const rows: Array<[string, number, number]> = headings.map((block) => [
          next() < 0.1 ? "_GoBack" : block.text,
          Math.floor(next() * 2),
          block.page ?? 1
        ]);
        if (rows.length > 0) rows[0]![1] = 0;
        const outlined = detectPaperPdfStructure(
          conversion(markdown, blocks),
          rows.length ? navigation(rows) : null,
          policy
        ).divisions;
        expect(invariantProblems(outlined, markdown, from), `outline ${sample} ${policy}`).toEqual(
          []
        );
      }
    }
  });

  it("stays fast on a very large hostile paper", () => {
    const sections: string[] = [];
    for (let index = 0; index < 20_000; index += 1) {
      const title =
        index % 3 === 0 ? `${index} Section` : index % 3 === 1 ? "Results" : `Theme ${index}`;
      sections.push(`## ${title}`, "", prose(`s${index}`, 1), "");
    }
    const hostile = [
      `## ${" ".repeat(200_000)}x ${" ".repeat(200_000)}#`,
      "<!--".repeat(50_000),
      "![".repeat(50_000),
      `## ${"ˆ a ".repeat(50_000)}`,
      `## ${"(".repeat(50_000)}`,
      "#".repeat(100_000)
    ];
    const markdown = [...hostile, ...sections].join("\n");
    const blocks = headingBlocks(markdown).slice(0, 20_000);
    const nav = navigation(
      Array.from({ length: PAPER_LIMITS.maxOutlineEntries + 500 }, (_, index) => [
        index % 2 === 0 ? "Results" : `Theme ${index}`,
        index % 3 === 0 ? 0 : 1,
        1 + (index % 9)
      ])
    );
    const started = performance.now();
    const plain = detect(markdown);
    const outlined = detectPaperPdfStructure(conversion(markdown, blocks), nav).divisions;
    const elapsed = performance.now() - started;
    expect(plain.length).toBeGreaterThan(1_000);
    expect(outlined.length).toBeGreaterThan(0);
    expect(elapsed).toBeLessThan(6_000);
    // A list numbering that restarts every item: each item scanned every run before it, 40,000
    // of them took about 5 s.
    const restarts = Array.from({ length: 40_000 }, () => "## 1) item\n\nOne line.\n").join("\n");
    const listStarted = performance.now();
    expect(detect(restarts).length).toBeGreaterThanOrEqual(0);
    expect(performance.now() - listStarted).toBeLessThan(2_000);
  });

  it("stays fast on many empty abstracts each over a run of stage labels", () => {
    // Each run looks for its labels printed again later: once per run over the rest of the
    // headings, this took 43 s at 10,000 repeats.
    const repeats = Array.from({ length: 10_000 }, (_, index) =>
      md(["Abstract", ""], ["Background", "x"], ["Methods", "x"], [`Topic ${index}`, "x"])
    );
    const markdown = ["## Title", "", ...repeats].join("\n");
    const started = performance.now();
    const divisions = detect(markdown);
    expect(divisions.length).toBeGreaterThan(0);
    expect(performance.now() - started).toBeLessThan(3_000);
  });
});

// ---------------------------------------------------------------------------------------------
// The review's reproductions (each failed before the fix)
// ---------------------------------------------------------------------------------------------

/** A Markdown paper: a title block (title heading and an author line), then the sections. */
function paper(...sections: Section[]): { markdown: string; from: number } {
  const head = "## A paper about the river\n\nJane Doe\n\n";
  return { markdown: head + md(...sections), from: head.length };
}

/** Whether the unit holding `offset` exists and is no abstract. */
function unitAt(divisions: DocumentDivisionCandidate[], offset: number) {
  return divisions.find(
    (division) =>
      division.isProcessable && division.markdownStart! <= offset && offset < division.markdownEnd!
  );
}

describe("paper headings before the body (M1)", () => {
  it("keeps the text of thematic sections before a late Background in units", () => {
    const { markdown, from } = paper(
      ["The case of the river", body("case")],
      ["The court decision", body("court")],
      ["Background", body("background")],
      ["Analysis", body("analysis")],
      ["Conclusion", body("conclusion")],
      ["References", REFERENCES]
    );
    const divisions = detect(markdown);
    expect(invariantProblems(divisions, markdown, from)).toEqual([]);
    expect(titles(divisions)).toEqual(
      expect.arrayContaining(["The court decision", "Background", "Analysis", "Conclusion"])
    );
    for (const policy of ["top-level-sections", "every-heading"] as const)
      expect(invariantProblems(detect(markdown, policy), markdown, from)).toEqual([]);
  });

  it("keeps a literature review printed before a late Introduction", () => {
    const { markdown, from } = paper(
      ["Literature review", body("review")],
      ["Introduction", body("introduction")],
      ["Methods", body("methods")],
      ["References", REFERENCES]
    );
    const divisions = detect(markdown);
    expect(titles(divisions)).toEqual([
      "Literature review",
      "Introduction",
      "Methods",
      "References"
    ]);
    expect(invariantProblems(divisions, markdown, from)).toEqual([]);
  });

  it.each([["Objectives"], ["Literature review"], ["O contexto histórico"]])(
    "never gives %s, after the abstract, to the abstract",
    (section) => {
      const { markdown, from } = paper(
        ["Abstract", body("abstract")],
        [section, body("section")],
        ["Introdução", body("introducao")],
        ["Conclusão", body("conclusao")]
      );
      const divisions = detect(markdown);
      expect(titles(divisions)).toEqual(["Abstract", section, "Introdução", "Conclusão"]);
      expect(unitAt(divisions, markdown.indexOf(`## ${section}`))?.title).toBe(section);
      expect(invariantProblems(divisions, markdown, from)).toEqual([]);
    }
  );

  it("never gives a Spanish paper's thematic sections to its Resumen", () => {
    const sections = ["El caso del río", "La decisión", "Antecedentes", "Conclusiones"];
    const { markdown, from } = paper(
      ["Resumen", body("resumen")],
      ...sections.map((title): Section => [title, body(title.toLowerCase())])
    );
    const divisions = detect(markdown);
    expect(titles(divisions)).toEqual(["Resumen", ...sections]);
    expect(invariantProblems(divisions, markdown, from)).toEqual([]);
  });

  it("keeps outline entries before a late Background when prose comes first", () => {
    const entries = ["The case of the river", "The court decision", "Background", "Analysis"];
    const text = md(...entries.map((title): Section => [title, body(title.toLowerCase())]));
    const nav = navigation(entries.map((title) => [title, 0, 1]));
    const result = detectPaperPdfStructure(conversion(text, headingBlocks(text)), nav);
    expect(titles(result.divisions)).toEqual(entries);
    expect(invariantProblems(result.divisions, text, 0)).toEqual([]);
  });

  it("still drops title and author lines before an Introduction that nothing precedes", () => {
    const markdown = md(
      ["A paper about the river", "Jane Doe"],
      ["Universidade Federal", "Departamento de História"],
      "Introduction",
      "Conclusion"
    );
    expect(titles(detect(markdown))).toEqual(["Introduction", "Conclusion"]);
  });
});

describe("paper repeated titles (M2)", () => {
  it("keeps numbered sections that share a title", () => {
    const { markdown } = paper(
      ["1 Introduction", body("introduction")],
      ["2 Case study", body("first case")],
      ["3 Case study", body("second case")],
      ["4 Conclusion", body("conclusion")]
    );
    expect(titles(detect(markdown))).toEqual([
      "1 Introduction",
      "2 Case study",
      "3 Case study",
      "4 Conclusion"
    ]);
  });

  it("keeps the numbered subsections of each experiment", () => {
    const { markdown } = paper(
      "1 Introduction",
      ["2 Experiment 1", ""],
      "2.1 Participants",
      "2.2 Procedure",
      ["3 Experiment 2", ""],
      "3.1 Participants",
      "3.2 Procedure",
      "4 Discussion"
    );
    expect(shape(detect(markdown))).toEqual([
      "0 section P 1 Introduction",
      "0 section P 2 Experiment 1",
      "1 subsection 2.1 Participants",
      "1 subsection 2.2 Procedure",
      "0 section P 3 Experiment 2",
      "1 subsection 3.1 Participants",
      "1 subsection 3.2 Procedure",
      "0 section P 4 Discussion"
    ]);
  });

  it("drops a running head whose page numbers jump, never one numbered like a section", () => {
    const markdown = md(
      "Title",
      "Introduction",
      "4 Journal of River Studies",
      "Methods",
      "48 Journal of River Studies",
      "Results"
    );
    expect(titles(detect(markdown))).toEqual(["Introduction", "Methods", "Results"]);
  });
});

describe("paper structured abstracts (M3, M4)", () => {
  it("keeps a short body after an empty abstract heading: no evidence of an abstract", () => {
    const stages = ["Background", "Methods", "Results", "Discussion", "Conclusions"];
    const { markdown, from } = paper(
      ["Abstract", "<!-- image -->"],
      ...stages.map((title): Section => [title, prose(title.toLowerCase(), 12)]),
      ["References", REFERENCES]
    );
    const divisions = detect(markdown);
    expect(titles(divisions)).toEqual(["Abstract", ...stages, "References"]);
    expect(divisions[0]!.markdownEnd).toBe(markdown.indexOf("## Background"));
    expect(invariantProblems(divisions, markdown, from)).toEqual([]);
  });

  it.each([
    ["an abstract-only label", ["Design", "Setting", "Results"], "A first theme", true],
    [
      "the run ending at an opening label",
      ["Background", "Methods", "Results"],
      "Introduction",
      true
    ],
    ["the labels printed again", ["Methods", "Results", "Conclusions"], "Methods", true],
    ["no evidence", ["Background", "Methods", "Results"], "References", false]
  ])(
    "reads labels after an empty abstract heading as its own with %s",
    (_case, labels, next, taken) => {
      const markdown = md(
        "Title",
        ["Abstract", ""],
        ...labels.map((label): Section => [label, "Short text."]),
        next,
        "Conclusion"
      );
      expect(titles(detect(markdown)).includes(labels[1]!)).toBe(!taken);
    }
  );

  it("gives a structured abstract printed without its heading a front-matter unit", () => {
    const labels = ["Objective", "Methods", "Results", "Conclusions"];
    const { markdown, from } = paper(
      ...labels.map((label): Section => [label, body(`abstract ${label.toLowerCase()}`)]),
      ["Introduction", body("introduction")],
      ["Methods", body("methods")],
      ["Results", body("results")],
      ["Discussion", body("discussion")],
      ["References", REFERENCES]
    );
    const divisions = detect(markdown);
    expect(shape(divisions)).toEqual([
      `0 frontmatter P ${UNTITLED_LEAD_TITLES.en}`,
      "0 section P Introduction",
      "0 section P Methods",
      "0 section P Results",
      "0 section P Discussion",
      "0 backmatter P References"
    ]);
    expect(divisions[0]!.markdownStart).toBe(markdown.indexOf("The abstract objective"));
    expect(invariantProblems(divisions, markdown, from)).toEqual([]);
  });
});

describe("paper first sections after front matter (M5)", () => {
  it("keeps the first thematic section after the abstracts and keywords, with its title", () => {
    const { markdown, from } = paper(
      ["Resumo", prose("resumo", 10)],
      ["Palavras-chave", "arquivo; margens"],
      ["Abstract", body("abstract")],
      ["Keywords", "archive; margins"],
      ["O arquivo colonial", body("arquivo")],
      ["A leitura das margens", body("leitura")],
      ["Considerações finais", body("finais")],
      ["Referências", REFERENCES]
    );
    const divisions = detect(markdown);
    expect(titles(divisions)).toEqual([
      "Resumo",
      "Abstract",
      "O arquivo colonial",
      "A leitura das margens",
      "Considerações finais",
      "Referências"
    ]);
    expect(divisions.some(isLead)).toBe(false);
    expect(invariantProblems(divisions, markdown, from)).toEqual([]);
  });

  it("reads numbers glued to a capitalized title as section numbers", () => {
    const markdown = md(
      "Título",
      ["RESUMO", body("resumo")],
      ["PALAVRAS-CHAVE", "a; b"],
      "1.INTRODUÇÃO",
      "2-METODOLOGIA",
      "3.CONCLUSÃO"
    );
    const divisions = detect(markdown);
    expect(titles(divisions)).toEqual(["RESUMO", "1.INTRODUÇÃO", "2-METODOLOGIA", "3.CONCLUSÃO"]);
    expect(divisions[1]!.metadata?.levelFrom).toBe("numbering");
    expect(divisions[0]!.markdownEnd).toBe(markdown.indexOf("## 1.INTRODUÇÃO"));
  });

  it("never gives the first section after a short abstract to the abstract", () => {
    const { markdown } = paper(
      ["Abstract", "A short abstract."],
      ["The first theme", body("first")],
      ["The second theme", body("second")],
      ["Conclusion", body("conclusion")]
    );
    expect(titles(detect(markdown))).toEqual([
      "Abstract",
      "The first theme",
      "The second theme",
      "Conclusion"
    ]);
  });

  it("keeps the first section after an abstract and keywords printed as text, with its title", () => {
    const markdown = [
      "## O arquivo e as margens",
      "",
      "Jane Doe",
      "",
      prose("abstract", 6),
      "",
      "Palavras-chave: arquivo; margens",
      "",
      md(
        ["O arquivo colonial", body("arquivo")],
        ["A leitura das margens", body("leitura")],
        ["Considerações finais", body("finais")]
      )
    ].join("\n");
    const divisions = detect(markdown);
    expect(titles(divisions)).toEqual([
      "O arquivo colonial",
      "A leitura das margens",
      "Considerações finais"
    ]);
    expect(divisions[0]!.id).toBe(
      stableUuid(
        `paper-markdown:${markdown.indexOf("## O arquivo colonial")}:${canonicalHeadingText("O arquivo colonial")}`
      )
    );
  });
});

describe("paper sections numbered like a list (M6)", () => {
  const items = ["Introduction", "Data", "Model", "Results", "Limitations"];

  it("reads five or more '1)' headings in sequence with prose between them as sections", () => {
    const { markdown, from } = paper(
      ...items.map((title, index): Section => [
        `${index + 1}) ${title}`,
        body(title.toLowerCase())
      ]),
      ["References", REFERENCES]
    );
    const divisions = detect(markdown);
    expect(units(divisions)).toEqual([
      ...items.map((title, index) => `${index + 1}) ${title}`),
      "References"
    ]);
    expect(divisions[0]!.metadata?.levelFrom).toBe("numbering");
    expect(invariantProblems(divisions, markdown, from)).toEqual([]);
  });

  it.each([
    ["a numbering that restarts", (index: number) => (index % 3) + 1, true],
    ["bodies too short for prose", (index: number) => index + 1, false]
  ])("keeps them a list with %s", (_case, numberOf, longBodies) => {
    const markdown = md(
      "Title",
      "Introduction",
      ...items.map((title, index): Section => [
        `${numberOf(index)}) ${title}`,
        longBodies ? body(title.toLowerCase()) : "A short answer."
      ]),
      "Conclusion"
    );
    expect(titles(detect(markdown))).toEqual(["Introduction", "Conclusion"]);
  });
});

describe("paper should-fix rules (S1-S4)", () => {
  it("keeps a first section that opens with an epigraph (S1)", () => {
    const markdown = [
      "## O arquivo e as margens",
      "",
      "Jane Doe",
      "",
      md(["Resumo", body("resumo")], ["Palavras-chave", "arquivo; margens"]),
      "## O arquivo colonial",
      "",
      "“O arquivo é a lei do que pode ser dito”",
      "",
      "Michel Foucault, 1969",
      "",
      body("arquivo"),
      "",
      md(["Considerações finais", body("finais")])
    ].join("\n");
    const divisions = detect(markdown);
    expect(titles(divisions)).toEqual(["Resumo", "O arquivo colonial", "Considerações finais"]);
    expect(divisions.some(isLead)).toBe(false);
  });

  it("nests no top-level heading under a section with prose of its own (S2)", () => {
    const markdown = md(
      "Title",
      "Introduction",
      ["Experiment 1", ""],
      ["Method", ""],
      "Participants and design",
      "Procedure",
      ["Results", body("first results")],
      ["Experiment 2", ""],
      ["Method", ""],
      "Sample",
      "Apparatus",
      ["Results", body("second results")],
      "General Discussion",
      "References"
    );
    const divisions = detect(markdown);
    const level = (title: string) =>
      divisions.filter((division) => division.title === title).map((division) => division.level);
    expect(level("Experiment 2")).toEqual([0]);
    expect(level("General Discussion")).toEqual([0]);
    expect(level("Sample")).toEqual([1]);
    const discussion = md(
      "Title",
      "Introduction",
      ["Methods", ""],
      "Sampling",
      ["Discussion", body("discussion")],
      ["Policy implications for Brazil", body("policy")],
      ["A note on causality", body("causality")]
    );
    expect(shape(detect(discussion)).slice(-3)).toEqual([
      "0 section P Discussion",
      "0 section P Policy implications for Brazil",
      "0 section P A note on causality"
    ]);
  });

  it("unwraps the outline's title root when every other root is a label (S3)", () => {
    const text = md("Paper title", "The archive", "The margins", "References");
    const nav = navigation([
      ["Paper title", 0, 1],
      ["The archive", 1, 1],
      ["The margins", 1, 1],
      ["References", 0, 1]
    ]);
    const result = detectPaperPdfStructure(conversion(text, headingBlocks(text)), nav);
    expect(units(result.divisions)).toEqual(["The archive", "The margins", "References"]);
    const thematic = navigation([
      ["Paper title", 0, 1],
      ["The archive", 1, 1],
      ["The margins", 0, 1],
      ["References", 0, 1]
    ]);
    expect(
      units(detectPaperPdfStructure(conversion(text, headingBlocks(text)), thematic).divisions)
    ).toEqual(["Paper title", "The margins", "References"]);
  });

  it("never completes a heading that would split an outline section from its subsections (S4)", () => {
    const text = md(
      "Paper",
      "1 Introduction",
      "2 Methods",
      "Abbreviations",
      "2.1 Data",
      "3 Results",
      "Acknowledgements"
    );
    const nav = navigation([
      ["1 Introduction", 0, 1],
      ["2 Methods", 0, 1],
      ["2.1 Data", 1, 1],
      ["3 Results", 0, 1]
    ]);
    const result = detectPaperPdfStructure(conversion(text, headingBlocks(text)), nav);
    expect(shape(result.divisions)).toEqual([
      "0 section P 1 Introduction",
      "0 section P 2 Methods",
      "1 subsection 2.1 Data",
      "0 section P 3 Results",
      "0 backmatter P Acknowledgements"
    ]);
    expect(result.divisions.at(-1)?.confidence).toBe(PAPER_LIMITS.completionConfidence);
  });

  it("places an entry its page prints as text at that text, not at the page's first block", () => {
    const filler = Array.from({ length: 450 }, (_, index) => `Line ${index} of the opening.`);
    const text = [
      "## Introduction",
      "",
      ...filler,
      "",
      "Methods and data",
      "",
      body("methods"),
      ""
    ].join("\n");
    const lineStart = (line: string) => text.indexOf(line);
    const blocks: ConversionBlock[] = [
      ...headingBlocks(text),
      ...[...filler, "Methods and data"].map((line, index) => ({
        id: `t-${index}`,
        type: "text",
        text: line,
        page: index < 400 ? 1 : 2,
        markdownStart: lineStart(line),
        markdownEnd: lineStart(line) + line.length
      }))
    ];
    const nav = navigation([
      ["Introduction", 0, 1],
      ["Methods and data", 0, 2]
    ]);
    const result = detectPaperPdfStructure(conversion(text, blocks), nav);
    const methods = result.divisions.find((division) => division.title === "Methods and data");
    expect(methods?.markdownStart).toBe(text.indexOf("Methods and data"));
  });
});

describe("paper lexicon additions (S5)", () => {
  it.each([
    ["Objectivos", "core", "introduction"],
    ["Méthodes", "core", "methods"],
    ["Considérations finales", "core", "conclusion"],
    ["Conclusion générale", "core", "conclusion"],
    ["Introduction générale", "core", "introduction"],
    ["Methodik", "core", "methods"],
    ["Methode", "core", "methods"],
    ["Fazit und Ausblick", "core", "conclusion"],
    ["Conclusiones y recomendaciones", "core", "conclusion"],
    ["Metodologia da pesquisa", "core", "methods"],
    ["Experimental results", "core", "results"],
    ["Experimental", "core", "methods"],
    ["Declaration of interests", "backmatter", undefined],
    ["CRediT authorship contribution statement", "backmatter", undefined],
    ["Author statements", "backmatter", undefined],
    ["Supplementary methods", "backmatter", undefined],
    ["Considerações éticas", "backmatter", undefined],
    ["Notas de fim", "backmatter", undefined],
    ["Fontes e bibliografia", "backmatter", undefined],
    ["Ethics approval and consent to participate", "backmatter", undefined]
  ])("reads %s as %s", (title, role, stage) => {
    const read = paperSectionRole(title);
    expect(read.role).toBe(role);
    expect(read.stage).toBe(stage);
  });

  it.each([
    "Methods of the colonial archive",
    "Conclusion of the treaty",
    "Fazit of a life",
    "Declaration of independence",
    "Author of the letters"
  ])("still reads %s as an ordinary heading", (title) => {
    expect(paperSectionRole(title).role).toBe("unknown");
  });

  it.each([
    ["I NTRODUCTION", "INTRODUCTION", "core"],
    ["R EFERENCES", "REFERENCES", "backmatter"],
    ["M ATERIALS AND M ETHODS", "MATERIALS AND METHODS", "core"],
    ["A DETAILED SETUP", "A DETAILED SETUP", "unknown"],
    ["A Additional details", "A Additional details", "unknown"]
  ])("joins small caps only into a label: %s", (printed, title, role) => {
    const read = readPaperHeadingTitle(printed);
    expect(read.title).toBe(title);
    expect(read.role.role).toBe(role);
  });

  it("reads numbers glued to a capitalized title, never to a lowercase word", () => {
    const markdown = md("Title", "1.INTRODUÇÃO", "1-dimensional models", "2-MÉTODOS");
    const divisions = detect(markdown);
    expect(divisions.map((division) => division.metadata?.numberingDepth)).toEqual([
      1,
      undefined,
      1
    ]);
    expect(paperSectionRole("1-INTRODUÇÃO").opening).toBe(true);
  });

  it.each(["Perspective", "Opinion", "Review", "Letter"])(
    "reads %s as a section with prose under it, as a journal label without",
    (label) => {
      const markdown = md(
        "Title",
        ["Introduction", body("introduction")],
        [label, body("closing")],
        "References"
      );
      expect(titles(detect(markdown))).toContain(label);
      const header = md([label, ""], ["Title", "Jane Doe"], "Introduction", "References");
      expect(titles(detect(header))).not.toContain(label);
    }
  );

  it.each([
    ["Example", body("example"), true],
    ["Example", "A short example.", false],
    ["Example 2", body("example"), false],
    ["Proof", body("proof"), true],
    ["Proof.", body("proof"), false]
  ])("reads the statement heading %s over its body as a section: %s", (title, text, kept) => {
    const markdown = md("Title", "Introduction", [title, text], "Conclusion");
    expect(titles(detect(markdown)).includes(title)).toBe(kept);
  });
});

describe("paper language of derived titles (S7)", () => {
  const thematic = (front: Section[], closing: string) =>
    [
      "## Title of it",
      "",
      "Jane Doe",
      "",
      md(...front),
      prose("opening", 8),
      "",
      md("A first theme", "A second theme", closing)
    ].join("\n");

  it.each([
    [
      "pt",
      [["Resumo", `${prose("resumo")}\n\nPalavras-chave: a; b`] as Section],
      "Considerações finais"
    ],
    ["es", [["Resumen", `${prose("resumen")}\n\nPalabras clave: a; b`] as Section], "Conclusiones"],
    ["en", [["Abstract", `${prose("abstract")}\n\nKeywords: a; b`] as Section], "Conclusion"],
    ["en", [] as Section[], "Closing words"]
  ])("titles the untitled opening in %s", (language, front, closing) => {
    const markdown = thematic(front, closing);
    const lead = detect(markdown).find(isLead);
    expect(lead?.title).toBe(UNTITLED_LEAD_TITLES[language as PaperLanguage]);
    expect(lead?.metadata?.titleLanguage).toBe(language);
    expect(lead?.metadata?.derivedFrom).toBe("untitled-lead");
  });

  it("takes the language most labels read in, the first one's on a tie, English without any", () => {
    const roles = (...titlesRead: string[]) => titlesRead.map((title) => paperSectionRole(title));
    expect(
      paperLanguage(roles("Resumo", "Abstract", "Palavras-chave", "Keywords", "Introdução"))
    ).toBe("pt");
    expect(paperLanguage(roles("Resumen", "Abstract"))).toBe("es");
    expect(paperLanguage(roles("Abstract", "Resumen"))).toBe("en");
    expect(paperLanguage(roles("Introduction", "Discussion", "Bibliografia"))).toBe("en");
    expect(paperLanguage(roles("Zusammenfassung", "Einleitung", "Introduction"))).toBe("de");
  });

  it("tags only labels the lexicon knows", () => {
    for (const [label] of languageTaggedLabels()) expect(isPaperLabel(label), label).toBe(true);
  });
});

describe("paper abstracts printed as text", () => {
  it.each([
    ["Resumo: ", "Resumo"],
    ["ABSTRACT. ", "ABSTRACT"],
    ["**Abstract:** ", "Abstract"]
  ])("reads a run-in label %s before the body as a front-matter division", (prefix, label) => {
    const markdown = [
      "## A paper about the river",
      "",
      "Jane Doe",
      "",
      `${prefix}${body("abstract")}`,
      "",
      "Keywords: river; court",
      "",
      md("1 Introduction", "2 Conclusion")
    ].join("\n");
    const divisions = detect(markdown);
    expect(shape(divisions)[0]).toBe(`0 frontmatter P ${label}`);
    expect(divisions[0]!.markdownStart).toBe(markdown.indexOf(prefix));
    expect(divisions[0]!.markdownEnd).toBe(markdown.indexOf("## 1 Introduction"));
    expect(divisions[0]!.metadata?.derivedFrom).toBe("run-in-label");
    expect(invariantProblems(divisions, markdown, markdown.indexOf(prefix))).toEqual([]);
  });

  it("reads a label alone over a prose paragraph, and ends each abstract at the next", () => {
    const markdown = [
      "## Título",
      "",
      "Resumo",
      "",
      body("resumo"),
      "",
      `Abstract: ${body("abstract")}`,
      "",
      md("Introdução", "Conclusão")
    ].join("\n");
    const divisions = detect(markdown);
    expect(titles(divisions)).toEqual(["Resumo", "Abstract", "Introdução", "Conclusão"]);
    expect(divisions[0]!.markdownEnd).toBe(markdown.indexOf("Abstract:"));
  });

  it("starts the untitled opening after a run-in abstract and its keywords", () => {
    const markdown = [
      "## A paper about the river",
      "",
      `Abstract: ${body("abstract")}`,
      "",
      "Keywords: river; court",
      "",
      prose("opening", 8),
      "",
      md("A first theme", "Conclusion")
    ].join("\n");
    const divisions = detect(markdown);
    expect(titles(divisions).slice(0, 2)).toEqual(["Abstract", UNTITLED_LEAD_TITLES.en]);
    expect(divisions[1]!.markdownStart).toBe(markdown.indexOf("The opening paragraph"));
    expect(invariantProblems(divisions, markdown, markdown.indexOf("Abstract:"))).toEqual([]);
  });

  it.each([
    ["a label that is no abstract", "Background: "],
    ["a short paragraph", "Abstract: Short."],
    ["a label inside the body", null]
  ])("never reads %s as one", (_case, prefix) => {
    const opening = prefix === null ? "" : `${prefix}${prefix.endsWith(" ") ? body("x") : ""}`;
    const markdown = [
      "## A paper about the river",
      "",
      opening,
      "",
      md(["1 Introduction", `Abstract: ${body("inside")}`], "2 Conclusion")
    ].join("\n");
    expect(
      detect(markdown).some((division) => division.metadata?.derivedFrom === "run-in-label")
    ).toBe(false);
  });
});

describe("paper limits on both sides", () => {
  it.each([
    [PAPER_LIMITS.proseEvidenceCharacters - 1, false],
    [PAPER_LIMITS.proseEvidenceCharacters, true]
  ])("reads %i characters of prose as evidence the body has begun: %s", (size, evidence) => {
    const text = `${"w".repeat(size - 1)}.`;
    expect(hasProseEvidence(text, 0, text.length)).toBe(evidence);
  });

  it.each([
    [11.1, 1],
    [11.2, 0]
  ])(
    "reads type size as levels only when the top headings agree within the tolerance (%f: %i)",
    (height, level) => {
      expect(PAPER_LIMITS.headingHeightTolerance).toBe(0.1);
      const markdown = md("Title", "Introduction", "A thematic part", "Detail", "Conclusion");
      const blocks = blocksFor(markdown, [
        ["Title", 1, { height: 30 }],
        ["Introduction", 1, { height: 10 }],
        ["A thematic part", 2, { height: 10 }],
        ["Detail", 2, { height: 8 }],
        ["Conclusion", 3, { height }]
      ]);
      const result = detectPaperPdfStructure(conversion(markdown, blocks), null);
      const detail = result.divisions.find((division) => division.title === "Detail")!;
      expect(detail.level).toBe(level);
      if (level === 1) expect(detail.confidence).toBe(PAPER_LIMITS.inferredLevelConfidence);
    }
  );

  it.each([
    [[10, 10, 10, 21, 22], 1],
    [[10, 10, 21, 22], 0]
  ])("reads type size as levels only when enough top headings agree (%j: %i)", (heights, level) => {
    expect(PAPER_LIMITS.headingHeightAgreement).toBe(0.6);
    const labels = ["Introduction", "Methods", "Results", "Discussion", "Conclusion"];
    const sections = heights.map((_, index) => labels[index]!);
    const markdown = md("Title", sections[0]!, "Detail", ...sections.slice(1));
    const blocks = blocksFor(markdown, [
      ["Title", 1, { height: 30 }],
      [sections[0]!, 1, { height: heights[0]! }],
      ["Detail", 1, { height: 8 }],
      ...sections
        .slice(1)
        .map((title, index): BlockSpec => [title, 2, { height: heights[index + 1]! }])
    ]);
    const result = detectPaperPdfStructure(conversion(markdown, blocks), null);
    expect(result.divisions.find((division) => division.title === "Detail")?.level).toBe(level);
  });

  it.each([
    ["XL. The river", "numbering"],
    ["XLI. The river", "default"]
  ])("reads Roman numerals up to the limit as section numbers: %s", (title, source) => {
    expect(PAPER_LIMITS.maxRomanSection).toBe(40);
    const markdown = md("Title", "I. Introduction", title);
    const division = detect(markdown).find((candidate) => candidate.title === title);
    expect(division?.metadata?.levelFrom).toBe(source);
  });

  it.each([
    ["3 Results", 0],
    ["4 Results", null]
  ])("trusts a section number that skips at most the limit: %s", (title, level) => {
    expect(PAPER_LIMITS.maxNumberingStep).toBe(2);
    const markdown = md("Title", "1 Introduction", title);
    const division = detect(markdown).find((candidate) => candidate.title === title);
    expect(division?.metadata?.levelFrom === "numbering" ? division.level : null).toBe(level);
  });

  it.each([
    [2, false],
    [1, true]
  ])(
    "reads a heading over %i short lines after the abstracts as a title: kept %s",
    (count, kept) => {
      expect(PAPER_LIMITS.titleBlockLines).toBe(2);
      const lines = ["The title translated", "Author Name"].slice(0, count);
      const markdown = [
        md(["Resumo", body("resumo")], ["Abstract", body("abstract")]),
        "## Jacobeus nos trópicos",
        "",
        ...lines.flatMap((line) => [line, ""]),
        prose("opening", 6),
        "",
        md("Sobre a Jacobeia", "Considerações finais")
      ].join("\n");
      expect(titles(detect(markdown)).includes("Jacobeus nos trópicos")).toBe(kept);
    }
  );

  it.each([
    ["Models", "canonical-markdown"],
    ["Model", "markdown-line"]
  ])("matches outline title %s inside a longer heading only past the limit", (entry, source) => {
    expect(PAPER_LIMITS.outlineContainedTitleLength).toBe(5);
    const text = md("Paper", "Introduction", `${entry} of growth`, "Conclusion");
    const nav = navigation([
      ["Introduction", 0, 1],
      [entry, 0, 1],
      ["Conclusion", 0, 1]
    ]);
    const result = detectPaperPdfStructure(conversion(text, headingBlocks(text)), nav);
    const division = result.divisions.find((candidate) => candidate.title === entry);
    expect(division?.evidence.find((item) => item.kind === "heading-agreement")?.source).toBe(
      source
    );
  });

  it.each([
    ["Data", true],
    ["Map", false]
  ])("looks for an outline title %s as a plain line only from the limit", (entry, found) => {
    expect(PAPER_LIMITS.outlineLineMinimumCharacters).toBe(4);
    const text = md("Paper", "Introduction", ["Conclusion", `${entry}\n\n${body("x")}`]);
    const nav = navigation([
      ["Introduction", 0, 1],
      [entry, 0, 1],
      ["Conclusion", 0, 1]
    ]);
    const result = detectPaperPdfStructure(conversion(text, headingBlocks(text)), nav);
    expect(titles(result.divisions).includes(entry)).toBe(found);
  });

  it.each([
    [1, false],
    [2, true]
  ])("uses an outline only with at least the minimum of entries (%i: %s)", (count, used) => {
    expect(PAPER_LIMITS.outlineMinimumEntries).toBe(2);
    const text = md("Paper", "Introduction", "Conclusion");
    const nav = navigation(
      (["Introduction", "Conclusion"] as const)
        .slice(0, count)
        .map((title): [string, number, number] => [title, 0, 1])
    );
    const result = detectPaperPdfStructure(conversion(text, headingBlocks(text)), nav);
    expect(result.metadata.outlineUsed).toBe(used);
  });

  it.each([
    [PAPER_LIMITS.outlineHeadingWindow - 1, "canonical-markdown"],
    [PAPER_LIMITS.outlineHeadingWindow, undefined]
  ])(
    "finds an outline entry %i headings ahead as a heading only inside the window",
    (gap, source) => {
      const fillers = Array.from({ length: gap }, (_, index): Section => [`Filler ${index}`, "x"]);
      const text = md("Introduction", ...fillers, "Final remarks");
      const nav = navigation([
        ["Introduction", 0, 1],
        ["Final remarks", 0, 1]
      ]);
      const result = detectPaperPdfStructure(conversion(text, headingBlocks(text)), nav);
      const final = result.divisions.find((division) => division.title === "Final remarks");
      expect(final?.evidence.find((item) => item.kind === "heading-agreement")?.source).toBe(
        source
      );
    }
  );

  it.each([
    [PAPER_LIMITS.outlineLineWindow - 1, true],
    [PAPER_LIMITS.outlineLineWindow, false]
  ])("finds an outline title printed %i lines ahead only inside the window", (gap, found) => {
    const fillers = Array.from({ length: gap }, (_, index) => `Line ${index} of the text`);
    const text = ["## Introduction", ...fillers, "Final remarks", body("final")].join("\n");
    const nav = navigation([
      ["Introduction", 0, 1],
      ["Final remarks", 0, 1]
    ]);
    const result = detectPaperPdfStructure(conversion(text, headingBlocks(text)), nav);
    expect(titles(result.divisions).includes("Final remarks")).toBe(found);
  });

  it.each([
    [PAPER_LIMITS.maxOutlineEntries - 1, true],
    [PAPER_LIMITS.maxOutlineEntries, false]
  ])(
    "reads the outline's entries only up to the limit (%i before the last: %s)",
    (count, found) => {
      const sections = Array.from({ length: count }, (_, index) => `Section ${index}`);
      const text =
        sections.map((title) => `## ${title}\n\nx\n`).join("\n") + "\n## Last part\n\nx\n";
      const nav = navigation([...sections, "Last part"].map((title) => [title, 0, 1]));
      const result = detectPaperPdfStructure(conversion(text, headingBlocks(text)), nav);
      expect(result.metadata.outlineUsed).toBe(true);
      expect(titles(result.divisions).includes("Last part")).toBe(found);
    }
  );

  it.each([
    [PAPER_LIMITS.maxLabelTitleLength, "core"],
    [PAPER_LIMITS.maxLabelTitleLength + 1, "unknown"]
  ])("reads a title of %i label characters as a label only up to the limit", (size, role) => {
    const title = `Introduction: ${"a".repeat(size - "introduction ".length)}`;
    expect(paperSectionRole(title).role).toBe(role);
  });

  it("reads labels of the most words the parser looks ahead", () => {
    // No label is longer, so only the near side can be shown.
    expect(PAPER_LIMITS.maxLabelWords).toBe(6);
    expect(paperSectionRole("Ethics approval and consent to participate").role).toBe("backmatter");
  });
});

// ---------------------------------------------------------------------------------------------
// Generated papers whose sections are known by construction
// ---------------------------------------------------------------------------------------------

interface GeneratedPaper {
  markdown: string;
  /** Where the title block ends: every letter after it belongs to a unit. */
  from: number;
  /** Sections the paper prints with prose under them (the detector HEAD replaced kept them). */
  sections: Array<{ title: string; start: number }>;
  /** Body text that must be in a unit that is no front matter. */
  bodyOffsets: number[];
  /** Where sections printed at the top level start: none may be nested under another. */
  tops: number[];
  /** The paper's outline (its entries in order), when it has one. */
  outline?: Array<[title: string, level: number, page: number]>;
  /** Where titles printed as plain lines start: a heading's text, no body text. */
  titleLines: number[];
}

const THEMES = ["The colonial archive", "Reading the margins", "A river and its court", "Old maps"];
const HARBOUR = ["The harbour", "The ships", "The sailors", "The merchants", "The storms"];

function generatedPaper(next: () => number): GeneratedPaper {
  const pick = <T>(values: readonly T[]): T => values[Math.floor(next() * values.length)]!;
  let markdown = "";
  const sections: GeneratedPaper["sections"] = [];
  const bodyOffsets: number[] = [];
  const titleLines: number[] = [];
  const tops: number[] = [];
  const add = (text: string) => {
    markdown += `${text}\n\n`;
  };
  const section = (title: string, text: string, required = true, top = false) => {
    if (required) sections.push({ title, start: markdown.length });
    if (top) tops.push(markdown.length);
    add(`## ${title}`);
    if (text) add(text);
  };
  const prosy = (topic: string) => prose(topic, 4 + Math.floor(next() * 3));
  // Body text with a run-in label or a keywords sentence in it, at times.
  const bodyText = (topic: string) => {
    const roll = next();
    if (roll >= 0.3) return prosy(topic);
    const odd =
      roll < 0.15
        ? `Summary. ${prose(`${topic} summary`, 3)}`
        : "Keywords are central to the argument, and the paper explains them at length here.";
    const text = `${prosy(topic)}\n\n${odd}\n\n${prosy(`${topic} after`)}`;
    bodyOffsets.push(markdown.length + `## ${topic}\n\n`.length + text.indexOf(odd));
    return text;
  };

  add("## The river, the court and the archive");
  add(next() < 0.5 ? "Jane Doe" : "## Jane Doe");
  const from = markdown.length;

  const front = Math.floor(next() * 8);
  // An unheaded opening printed before a late front-matter heading.
  if ([1, 2, 4, 6, 7].includes(front) && next() < 0.2)
    for (let index = 0; index < 4; index += 1) add(prose(`unheaded ${index}`, 3));
  const shapes = [
    "lexical",
    "thematic",
    "late-opening",
    "numbered",
    "list",
    "experiments",
    "humanities",
    "headed-abstract"
  ] as const;
  const shape = front === 4 || front === 5 ? "lexical" : pick(shapes);
  if (front === 1) section("Abstract", prosy("abstract"), false);
  if (front === 2) {
    section("Resumo", prosy("resumo"), false);
    add("Palavras-chave: arquivo; margens");
    section("Abstract", prosy("abstract"), false);
    add("Keywords: archive; margins");
  }
  if (front === 3) {
    add(`Abstract: ${prosy("abstract")}`);
    if (next() < 0.5) add("Keywords: archive; margins");
  }
  if (front === 4) {
    section("Abstract", "", false);
    for (const label of ["Background", "Methods", "Results", "Conclusions"])
      section(label, "Short text of the abstract.", false);
  }
  if (front === 5)
    for (const label of ["Objective", "Methods", "Results", "Conclusions"])
      section(label, prose(`abstract ${label.toLowerCase()}`, 2), false);
  if (front === 6) section("Abstract", "<!-- image -->", false);
  if (front === 7) {
    section("Resumo", prosy("resumo"), false);
    section("Palavras-chave", "arquivo; margens", false);
  }

  const epigraph = next() < 0.3;
  const firstText = (topic: string) =>
    epigraph
      ? `“A line that opens the section”\n\nJohn Doe, 1990\n\n${prosy(topic)}`
      : prosy(topic);
  let outline: GeneratedPaper["outline"];
  if (shape === "lexical") {
    for (const title of ["Introduction", "Methods", "Results", "Discussion", "Conclusion"])
      section(title, prosy(title.toLowerCase()), true, true);
  } else if (shape === "humanities") {
    // A short introduction (one or two sentences), then thematic sections, a conclusion at times.
    section("Introduction", prose("introduction", 1 + Math.floor(next() * 2)), true, true);
    for (const title of HARBOUR.slice(0, 3 + Math.floor(next() * 3)))
      section(title, bodyText(title), true, true);
    if (next() < 0.5) section("Conclusion", prosy("conclusion"), true, true);
  } else if (shape === "headed-abstract") {
    // A structured abstract printed as headings of one sentence each, then a thematic body or
    // one numbered with the number glued to the title.
    for (const label of ["Background", "Methods", "Results", "Conclusions"])
      section(label, prose(`abstract ${label.toLowerCase()}`, 1), false);
    const glued = next() < 0.5;
    const body = glued
      ? ["1Introduction", "2The lexicon of loss", "3Conclusion"]
      : ["The lexicon of loss", "The archive of grief", "Final remarks"];
    for (const title of body) section(title, prosy(title.toLowerCase()), true, true);
  } else if (shape === "thematic" || shape === "late-opening") {
    // After a run-in abstract, an unheaded opening, a keywords sentence in it at times.
    if (front === 3 && next() < 0.5) {
      bodyOffsets.push(markdown.length);
      add(prose("opening", 4));
      if (next() < 0.5) add("Keywords are central to the argument, and the opening says why here.");
      add(prose("opening after", 4));
    }
    const themes = THEMES.slice(0, 2 + Math.floor(next() * 3));
    // The first theme is a section even when it is short or nothing comes before it.
    const short = next() < 0.25;
    for (const [index, title] of themes.entries())
      section(
        title,
        index === 0
          ? short
            ? "One short sentence about the theme."
            : firstText(title.toLowerCase())
          : bodyText(title),
        true,
        true
      );
    if (shape === "late-opening") section("Introduction", prosy("introduction"));
    section("Conclusion", prosy("conclusion"));
  } else if (shape === "numbered") {
    for (const title of ["1 Introduction", "2 Case study", "3 Case study", "4 Conclusion"])
      section(title, bodyText(title.toLowerCase()));
  } else if (shape === "list") {
    const titles = ["Introduction", "Data", "Model", "Results", "Limitations", "Outlook"];
    const count = 5 + Math.floor(next() * 2);
    const variant = next();
    for (const [index, title] of titles.slice(0, count).entries()) {
      // One short section, or a list inside the third one.
      section(
        `${index + 1}) ${title}`,
        variant < 0.3 && index === 2 ? "Short one." : prosy(title.toLowerCase())
      );
      if (variant >= 0.3 && variant < 0.6 && index === 2) {
        section("1) Collect", "Collect the leaves.", false);
        section("2) Dry them", "Dry them in the shade.", false);
      }
    }
  } else {
    // The first study's Method printed as a plain line, at times; its outline lists it.
    const plainMethod = next() < 0.5;
    section("Experiment 1", "", false);
    if (plainMethod) {
      titleLines.push(markdown.length);
      add("Method");
    } else section("Method", "", false);
    section("Participants", prosy("participants"));
    section("Procedure", prosy("procedure"));
    section("Results", prosy("first results"));
    section("Experiment 2", "", false);
    section("Method", "", false);
    section("Sample", prosy("sample"));
    section("Apparatus", prosy("apparatus"));
    section("Results", prosy("second results"));
    section("General Discussion", prosy("general discussion"));
    const rows: Array<[string, number]> = [
      ["Experiment 1", 0],
      ["Method", 1],
      ["Participants", 2],
      ["Procedure", 2],
      ["Results", 1],
      ["Experiment 2", 0],
      ["Method", 1],
      ["Sample", 2],
      ["Apparatus", 2],
      ["Results", 1],
      ["General Discussion", 0],
      ["References", 0]
    ];
    outline = rows.map(([title, level]) => [title, level, 1]);
  }
  if (next() < 0.5) section("Acknowledgements", prosy("acknowledgements"), false);
  section("References", REFERENCES, false);
  return {
    markdown,
    from,
    sections,
    bodyOffsets,
    tops,
    titleLines,
    ...(outline ? { outline } : {})
  };
}

describe("paper detection on generated papers", () => {
  it("keeps every printed section with prose under its own title, never in the abstract", () => {
    const next = random(20261211);
    for (let sample = 0; sample < 400; sample += 1) {
      const { markdown, from, sections, bodyOffsets, tops, outline, titleLines } =
        generatedPaper(next);
      // A title printed as a plain line is the outline entry's heading: no body text to cover.
      let checked = markdown;
      for (const start of titleLines)
        checked = `${checked.slice(0, start)}${" ".repeat("Method".length)}${checked.slice(start + "Method".length)}`;
      for (const policy of ["top-level-sections", "every-heading"] as const) {
        const blocks = headingBlocks(markdown);
        const runs = {
          markdown: detect(markdown, policy),
          pdf: detectPaperPdfStructure(conversion(markdown, blocks), null, policy).divisions,
          ...(outline
            ? {
                outline: detectPaperPdfStructure(
                  conversion(markdown, blocks),
                  navigation(outline),
                  policy
                ).divisions
              }
            : {})
        };
        for (const [path, divisions] of Object.entries(runs)) {
          const label = `${path} ${sample} ${policy}`;
          expect(invariantProblems(divisions, checked, from), label).toEqual([]);
          for (const { title, start } of sections) {
            const division = divisions.find((candidate) => candidate.markdownStart === start);
            expect(division?.title, `${label}: ${title}`).toBe(title);
            expect(unitAt(divisions, start)?.kind, `${label}: ${title}`).not.toBe("frontmatter");
          }
          for (const offset of bodyOffsets)
            expect(unitAt(divisions, offset)?.kind, `${label}: body at ${offset}`).not.toBe(
              "frontmatter"
            );
          // No planted level-1 section is nested under another section.
          for (const start of tops) {
            const division = divisions.find((candidate) => candidate.markdownStart === start);
            expect(division?.level, `${label}: top at ${start}`).toBe(0);
          }
          expect(runIns(divisions).length, label).toBeLessThan(3);
        }
      }
    }
  });
});

// ---------------------------------------------------------------------------------------------
// The second review's reproductions (each failed before its fix)
// ---------------------------------------------------------------------------------------------

/** The title block of `paper()`, then `front` (front matter as printed), then the sections. */
function paperWith(front: string, ...sections: Section[]): { markdown: string; from: number } {
  const head = "## A paper about the river\n\nJane Doe\n\n";
  return { markdown: `${head}${front}${md(...sections)}`, from: head.length };
}

/** The divisions derived from abstracts printed as text. */
function runIns(divisions: DocumentDivisionCandidate[]) {
  return divisions.filter((division) => division.metadata?.derivedFrom === "run-in-label");
}

describe("paper first section after an abstract (V1)", () => {
  const sections: Section[] = [
    ["The archive", "One short sentence."],
    ["The margins", body("margins")],
    ["Final remarks", body("final")],
    ["References", REFERENCES]
  ];

  it.each([
    ["an abstract heading", `${md(["Abstract", body("abstract")])}\n`],
    ["a run-in abstract", `Abstract: ${body("abstract")}\n\n`],
    ["a label alone", `Resumo\n\n${body("abstract")}\n\n`]
  ])("keeps a short first section after %s as a section, never in the abstract", (_case, front) => {
    const { markdown, from } = paperWith(front, ...sections);
    const divisions = detect(markdown);
    expect(unitAt(divisions, markdown.indexOf("One short sentence."))?.title).toBe("The archive");
    expect(invariantProblems(divisions, markdown, from)).toEqual([]);
  });

  it.each([
    ["Key points", "- The archive is read twice.\n- The margins hold the notes."],
    ["Funding statement", "The agency funded the study."]
  ])("keeps %s between the abstract and the Introduction", (title, text) => {
    const { markdown, from } = paper(
      ["Abstract", body("abstract")],
      [title, text],
      ["Introduction", body("introduction")],
      ["Conclusion", body("conclusion")]
    );
    const divisions = detect(markdown);
    expect(titles(divisions)).toEqual(["Abstract", title, "Introduction", "Conclusion"]);
    expect(unitAt(divisions, markdown.indexOf(text))?.title).toBe(title);
    expect(invariantProblems(divisions, markdown, from)).toEqual([]);
  });

  it("still drops a heading over a title and author block after the abstract", () => {
    const { markdown } = paper(
      ["Abstract", body("abstract")],
      ["Um artigo sobre o rio", "Jane Doe\n\nUniversidade Federal"],
      ["Introduction", body("introduction")],
      ["Conclusion", body("conclusion")]
    );
    expect(titles(detect(markdown))).toEqual(["Abstract", "Introduction", "Conclusion"]);
  });

  it("still drops an author heading whose text prints an ORCID iD and affiliations", () => {
    const { markdown } = paper(
      ["Abstract", body("abstract")],
      [
        "Débora Falleiros de Mello II",
        "[ORCID: 0000-0001-5359-9780](https://orcid.org/0000-0001-5359-9780)\n\n" +
          "I Universidade Estadual. Foz do Iguaçu, Paraná, Brasil.\n\n" +
          "II Universidade de São Paulo. Ribeirão Preto, São Paulo, Brasil."
      ],
      ["Introduction", body("introduction")],
      ["Conclusion", body("conclusion")]
    );
    expect(titles(detect(markdown))).toEqual(["Abstract", "Introduction", "Conclusion"]);
  });

  it("keeps an empty study heading after the abstract over its Method (note)", () => {
    const { markdown } = paper(
      ["Abstract", body("abstract")],
      ["Experiment 1", ""],
      ["Method", ""],
      "Participants",
      ["Results", body("results")],
      ["General Discussion", body("general")],
      ["References", REFERENCES]
    );
    expect(shape(detect(markdown)).slice(0, 4)).toEqual([
      "0 frontmatter P Abstract",
      "0 section Experiment 1",
      "0 section P Method",
      "1 subsection Participants"
    ]);
  });
});

describe("paper sections numbered like a list, run by run (V2)", () => {
  const items = ["Introduction", "Data", "Model", "Results", "Limitations"];

  it("promotes a run with one short section", () => {
    const { markdown, from } = paper(
      ...items.map((title, index): Section => [
        `${index + 1}) ${title}`,
        index === 2 ? "Short one." : body(title.toLowerCase())
      ]),
      ["References", REFERENCES]
    );
    const divisions = detect(markdown);
    expect(units(divisions)).toEqual([
      ...items.map((title, index) => `${index + 1}) ${title}`),
      "References"
    ]);
    expect(invariantProblems(divisions, markdown, from)).toEqual([]);
  });

  it("promotes the outer run and keeps a list inside a section a list", () => {
    const { markdown, from } = paper(
      ["1) Introduction", body("introduction")],
      ["2) Data", body("data")],
      ["3) Model", body("model")],
      ["1) Collect", "Collect the leaves."],
      ["2) Dry them", "Dry them in the shade."],
      ["4) Results", body("results")],
      ["5) Limitations", body("limitations")],
      ["References", REFERENCES]
    );
    const divisions = detect(markdown);
    expect(units(divisions)).toEqual([
      "1) Introduction",
      "2) Data",
      "3) Model",
      "4) Results",
      "5) Limitations",
      "References"
    ]);
    expect(unitAt(divisions, markdown.indexOf("Dry them in the shade."))?.title).toBe("3) Model");
    expect(invariantProblems(divisions, markdown, from)).toEqual([]);
  });

  it("keeps a run of short unlabelled items a list", () => {
    const markdown = md(
      "Title",
      "Introduction",
      ...["Leaves", "Roots", "Seeds", "Bark", "Flowers"].map((title, index): Section => [
        `${index + 1}) ${title}`,
        index === 0 ? body("leaves") : "A short answer."
      ]),
      "Conclusion"
    );
    expect(titles(detect(markdown))).toEqual(["Introduction", "Conclusion"]);
  });
});

describe("paper abstracts printed as text only at the front (V3)", () => {
  it("never reads a run-in label in mid-body as an abstract", () => {
    const paragraphs = [1, 2, 3, 4].map((index) => prose(`body ${index}`, 4));
    const markdown = [
      "## A paper about the river",
      "",
      "Jane Doe",
      "",
      `Abstract: ${body("abstract")}`,
      "",
      ...paragraphs.flatMap((paragraph) => [paragraph, ""]),
      `Summary. ${body("summary")}`,
      "",
      prose("more", 4),
      "",
      md(["Conclusion", body("conclusion")])
    ].join("\n");
    const divisions = detect(markdown);
    expect(titles(runIns(divisions))).toEqual(["Abstract"]);
    expect(runIns(divisions)[0]!.markdownEnd).toBe(markdown.indexOf("The body 1 paragraph"));
    expect(invariantProblems(divisions, markdown, markdown.indexOf("Abstract:"))).toEqual([]);
  });

  it("never reads a later run-in label under an abstract heading as another abstract", () => {
    const paragraphs = [1, 2, 3, 4, 5, 6].map((index) => prose(`body ${index}`, 4));
    const markdown = [
      "## A paper about the river",
      "",
      "Jane Doe",
      "",
      md(["Abstract", body("abstract")]),
      ...paragraphs.flatMap((paragraph) => [paragraph, ""]),
      `Summary: ${body("summary")}`,
      "",
      md(["A theme", body("theme")], ["Conclusion", body("conclusion")])
    ].join("\n");
    expect(titles(detect(markdown))).toEqual(["Abstract", "A theme", "Conclusion"]);
  });

  it("never reads two abstracts in a row in one language, however many follow", () => {
    const repeated = Array.from({ length: 20_000 }, () => `Summary. ${prose("summary", 3)}`);
    const markdown = ["## A paper about the river", "", ...repeated, "", md("Conclusion")].join(
      "\n\n"
    );
    const divisions = detect(markdown);
    expect(titles(runIns(divisions))).toEqual(["Summary"]);
    expect(divisions.length).toBeLessThan(4);
  });
});

describe("paper abstracts printed as text: the front run as printed", () => {
  it("reads each abstract of a front page with a citation line between them", () => {
    const markdown = [
      "## Um artigo sobre o rio",
      "",
      "Jane Doe Universidade Federal",
      "",
      `Resumo: ${body("resumo")}`,
      "",
      "Palavras-chave: rio; tribunal.",
      "",
      `DOE, Jane. ${prose("citation", 3)}`,
      "",
      `Abstract: ${body("abstract")}`,
      "",
      "Keywords: river; court.",
      "",
      "## Um artigo sobre o rio",
      "",
      "Jane Doe 1",
      "",
      `Resumo: ${body("resumo again")}`,
      "",
      md(["Introdução", body("introducao")], ["Conclusão", body("conclusao")])
    ].join("\n");
    expect(titles(runIns(detect(markdown)))).toEqual(["Resumo", "Abstract", "Resumo"]);
  });
});

describe("paper keywords in the body (V4)", () => {
  it("starts the opening after the abstract, never after a body sentence on keywords", () => {
    const markdown = [
      "## A paper about the river",
      "",
      `Abstract: ${body("abstract")}`,
      "",
      prose("first body", 4),
      "",
      prose("second body", 4),
      "",
      "Keywords are central to the argument, and the paper explains them at length in the text.",
      "",
      prose("third body", 4),
      "",
      md(["A theme", body("theme")], ["Conclusion", body("conclusion")])
    ].join("\n");
    const divisions = detect(markdown);
    const lead = divisions.find(isLead);
    expect(lead?.markdownStart).toBe(markdown.indexOf("The first body paragraph"));
    expect(invariantProblems(divisions, markdown, markdown.indexOf("Abstract:"))).toEqual([]);
  });

  it("still ends a translated abstract at its own keywords line", () => {
    const markdown = [
      "## Um artigo sobre o rio",
      "",
      `Resumo: ${body("resumo")}`,
      "",
      "Palavras-chave: rio; tribunal",
      "",
      `Abstract: ${body("abstract")}`,
      "",
      "Keywords: river; court",
      "",
      prose("opening", 8),
      "",
      md(["Um tema", body("tema")], ["Conclusão", body("conclusao")])
    ].join("\n");
    const lead = detect(markdown).find(isLead);
    expect(lead?.markdownStart).toBe(markdown.indexOf("The opening paragraph"));
  });
});

describe("paper first thematic section with no opening label (V5)", () => {
  const rest: Section[] = [
    ["The court decision", body("court")],
    ["Background", body("background")],
    ["Analysis", body("analysis")],
    ["Conclusion", body("conclusion")],
    ["References", REFERENCES]
  ];

  it.each([
    ["prose", body("case")],
    ["one sentence", "One sentence about the case."]
  ])("keeps it with its title when it has %s under it", (_case, text) => {
    const { markdown, from } = paper(["The case of the river", text], ...rest);
    const divisions = detect(markdown);
    expect(titles(divisions)).toEqual([
      "The case of the river",
      "The court decision",
      "Background",
      "Analysis",
      "Conclusion",
      "References"
    ]);
    expect(divisions.some(isLead)).toBe(false);
    expect(invariantProblems(divisions, markdown, from)).toEqual([]);
  });

  it("keeps the second section when the paper prints no title heading", () => {
    const markdown = md(["The case of the river", body("case")], ...rest);
    const divisions = detect(markdown);
    expect(titles(divisions).slice(-5)).toEqual([
      "The court decision",
      "Background",
      "Analysis",
      "Conclusion",
      "References"
    ]);
    expect(divisions.filter((division) => division.kind === "frontmatter")).toEqual([]);
  });

  it("still drops a heading over an affiliation, and an author line over the opening", () => {
    const markdown = [
      "## A paper about the river",
      "",
      "## Universidade Federal",
      "",
      "Departamento de História",
      "",
      md(...rest)
    ].join("\n");
    expect(titles(detect(markdown))[0]).not.toBe("Universidade Federal");
    const opening = [
      "## Preface line",
      "",
      "## Qualified immunity",
      "",
      "Jane Doe",
      "",
      prose("opening", 6),
      "",
      md(...rest)
    ].join("\n");
    expect(titles(detect(opening))).not.toContain("Qualified immunity");
  });
});

describe("paper text before the first front-matter heading (V6)", () => {
  const ten = Array.from({ length: 10 }, (_, index) => prose(`opening ${index}`, 3)).join("\n\n");

  it.each([
    ["Resumo", "Introdução", "pt" as const],
    ["Abstract", "A first theme", "en" as const]
  ])("covers an unheaded opening before a late %s", (label, next, language) => {
    const { markdown, from } = paperWith(
      `${ten}\n\n`,
      [label, body("abstract")],
      [next, body("next")],
      ["Conclusion", body("conclusion")]
    );
    const divisions = detect(markdown);
    expect(shape(divisions)[0]).toBe(`0 frontmatter P ${UNTITLED_LEAD_TITLES[language]}`);
    expect(divisions[0]!.markdownStart).toBe(markdown.indexOf("The opening 0 paragraph"));
    expect(invariantProblems(divisions, markdown, from)).toEqual([]);
  });

  it("never makes a lead of a cover page printed before the title, or of affiliations", () => {
    const affiliations = Array.from(
      { length: 4 },
      (_, index) => `${index + 1} Department ${index}, St. Olavs Hospital, Trondheim, Norway`
    ).join(", ");
    const markdown = [
      prose("imprint", 8),
      "",
      "## A paper about the river",
      "",
      "Jane Doe",
      "",
      `${affiliations}, ${affiliations}`,
      "",
      md(["Abstract", body("abstract")], ["Introduction", body("introduction")])
    ].join("\n");
    expect(detect(markdown).some(isLead)).toBe(false);
  });

  it.each([
    [5, false],
    [6, true]
  ])("needs the lead minimum of prose before it (%i sentences: unit %s)", (sentences, created) => {
    const { markdown } = paperWith(
      `${prose("opening", sentences)}\n\n`,
      ["Abstract", body("abstract")],
      ["Introduction", body("introduction")]
    );
    expect(detect(markdown).some(isLead)).toBe(created);
  });
});

describe("paper outline: text before it and entries printed as lines (V7)", () => {
  it("covers a structured abstract printed before the outline's first entry", () => {
    const labels = ["Objective", "Methods", "Results", "Conclusions"];
    const { markdown, from } = paper(
      ...labels.map((label): Section => [label, prose(`abstract ${label.toLowerCase()}`, 2)]),
      ["Introduction", body("introduction")],
      ["Methods", body("methods")],
      ["Results", body("results")],
      ["Discussion", body("discussion")],
      ["References", REFERENCES]
    );
    const nav = navigation(
      ["Introduction", "Methods", "Results", "Discussion", "References"].map((title) => [
        title,
        0,
        1
      ])
    );
    const result = detectPaperPdfStructure(conversion(markdown, headingBlocks(markdown)), nav);
    expect(result.metadata.outlineUsed).toBe(true);
    expect(unitAt(result.divisions, markdown.indexOf("The abstract objective"))?.kind).toBe(
      "frontmatter"
    );
    expect(invariantProblems(result.divisions, markdown, from)).toEqual([]);
  });

  it("places an entry printed as a plain line at that line, never at a later heading", () => {
    const markdown = [
      "## A paper about the river",
      "",
      md(["Introduction", body("introduction")], ["Experiment 1", ""]),
      "Method",
      "",
      md(
        ["Participants", body("first participants")],
        ["Results", body("first results")],
        ["Experiment 2", ""],
        ["Method", ""],
        ["Participants", body("second participants")],
        ["Results", body("second results")],
        ["General Discussion", body("general")],
        ["References", REFERENCES]
      )
    ].join("\n");
    const nav = navigation([
      ["Introduction", 0, 1],
      ["Experiment 1", 0, 1],
      ["Method", 1, 1],
      ["Participants", 2, 1],
      ["Results", 1, 1],
      ["Experiment 2", 0, 1],
      ["Method", 1, 1],
      ["Participants", 2, 1],
      ["Results", 1, 1],
      ["General Discussion", 0, 1],
      ["References", 0, 1]
    ]);
    const result = detectPaperPdfStructure(conversion(markdown, headingBlocks(markdown)), nav);
    const method = result.divisions.find((division) => division.title === "Method")!;
    expect(method.markdownStart).toBe(markdown.indexOf("\nMethod\n") + 1);
    expect(titles(result.divisions)).toContain("General Discussion");
    expect(unitAt(result.divisions, markdown.indexOf(REFERENCES))?.title).toBe("References");
  });
});

describe("paper parents with a short lead (S2 middle rule)", () => {
  it("nests the subsections of a Methods section that opens with one sentence", () => {
    const markdown = md(
      "Title",
      "Introduction",
      ["Methods", "We ran three studies with one design; this section describes what they share."],
      "Participants",
      "Measures",
      "Procedure",
      ["Discussion", body("discussion")]
    );
    expect(shape(detect(markdown)).slice(1)).toEqual([
      "0 section P Methods",
      "1 subsection Participants",
      "1 subsection Measures",
      "1 subsection Procedure",
      "0 section P Discussion"
    ]);
  });

  it("nests two subsections of a Results section with one sentence, and ends at a new study", () => {
    const markdown = md(
      "Title",
      "Introduction",
      ["Experiment 1", ""],
      ["Method", ""],
      "Participants",
      ["Results", "Both groups improved."],
      "Accuracy",
      "Speed",
      ["Experiment 2", ""],
      ["Method", ""],
      "Sample",
      ["General Discussion", body("general")]
    );
    const divisions = detect(markdown);
    const level = (title: string) =>
      divisions.filter((division) => division.title === title).map((division) => division.level);
    expect(level("Accuracy")).toEqual([1]);
    expect(level("Speed")).toEqual([1]);
    expect(level("Experiment 2")).toEqual([0]);
    expect(level("Sample")).toEqual([1]);
    expect(level("General Discussion")).toEqual([0]);
  });
});

describe("paper notes of the second review", () => {
  it("joins small caps split in every word of a joined label", () => {
    expect(readPaperHeadingTitle("I NTRODUCTION AND M OTIVATION").title).toBe(
      "INTRODUCTION AND MOTIVATION"
    );
  });

  it("gives a paper whose only heading is its title its run-in abstract and an opening", () => {
    const markdown = [
      "## A paper about the river",
      "",
      "Jane Doe",
      "",
      `Abstract: ${body("abstract")}`,
      "",
      "Keywords: river; court",
      "",
      prose("opening", 8)
    ].join("\n");
    const divisions = detect(markdown);
    expect(titles(divisions)).toEqual(["Abstract", UNTITLED_LEAD_TITLES.en]);
    expect(invariantProblems(divisions, markdown, markdown.indexOf("Abstract:"))).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------
// The final verification's reproductions (each failed before its fix)
// ---------------------------------------------------------------------------------------------

/** The divisions of `markdown` on the Markdown path and on the PDF path with heading blocks. */
function bothPaths(markdown: string): Array<[path: string, DocumentDivisionCandidate[]]> {
  return [
    ["markdown", detect(markdown)],
    ["pdf", detectPaperPdfStructure(conversion(markdown, headingBlocks(markdown)), null).divisions]
  ];
}

/** Each of `sections` is a level-0 unit that holds the text printed under it. */
function expectTopUnits(markdown: string, sections: Array<[title: string, text: string]>) {
  for (const [path, divisions] of bothPaths(markdown)) {
    for (const [title, text] of sections) {
      const division = divisions.find((candidate) => candidate.title === title);
      expect(division?.level, `${path}: ${title}`).toBe(0);
      expect(division?.isProcessable, `${path}: ${title}`).toBe(true);
      expect(unitAt(divisions, markdown.indexOf(text))?.title, `${path}: ${title}`).toBe(title);
    }
    expect(invariantProblems(divisions, markdown, titleBlockEnd(markdown)), path).toEqual([]);
  }
}

/** The level of each division titled `title`, on the Markdown path. */
function levelsOf(markdown: string, title: string): number[] {
  return detect(markdown)
    .filter((division) => division.title === title)
    .map((division) => division.level);
}

const SHORT_INTRODUCTION =
  "This paper reads the records of a small port on the river and asks how its trade shaped the town.";
const harbourSections = (): Array<[string, string]> =>
  HARBOUR.map((title) => [title, body(title.toLowerCase())]);

describe("paper parents with a short lead, bounded (final verification)", () => {
  it.each([
    [
      "a Conclusion and References",
      [
        ["Conclusion", body("conclusion")],
        ["References", REFERENCES]
      ]
    ],
    ["References only", [["References", REFERENCES]]],
    ["nothing", []]
  ] as Array<[string, Section[]]>)(
    "keeps the thematic sections after a short Introduction at the top, followed by %s",
    (_case, after) => {
      const { markdown } = paper(
        ["Introduction", SHORT_INTRODUCTION],
        ...harbourSections(),
        ...after
      );
      expectTopUnits(markdown, [["Introduction", SHORT_INTRODUCTION], ...harbourSections()]);
    }
  );

  const abstract: Section[] = [
    ["Background", "The archive keeps letters of grief."],
    ["Methods", "We read every letter twice."],
    ["Results", "Loss has a lexicon of its own."],
    ["Conclusions", "The letters teach a way to mourn."]
  ];

  it.each([
    ["a thematic body", ["The lexicon of loss", "The archive of grief", "Final remarks"]],
    ["a glued-numbered body", ["1Introduction", "2The lexicon of loss", "3Conclusion"]]
  ])("keeps the body after a structured abstract printed as headings: %s", (_case, titles) => {
    const sections = titles.map((title): [string, string] => [title, body(title.toLowerCase())]);
    const { markdown } = paper(...abstract, ...sections, ["References", REFERENCES]);
    expectTopUnits(markdown, sections);
  });

  it("nests under a short lead of methods, results or discussion, never of an opening or a conclusion", () => {
    const lead = "This section opens with one sentence that says what the parts below share.";
    const run = (parent: string, closer: string) =>
      md(
        "Title",
        ["Introduction", body("introduction")],
        [parent, lead],
        "First part",
        "Second part",
        closer
      );
    expect(levelsOf(run("Methods", "Results"), "First part")).toEqual([1]);
    expect(levelsOf(run("Results", "Discussion"), "Second part")).toEqual([1]);
    expect(levelsOf(run("Discussion", "Conclusion"), "First part")).toEqual([1]);
    const opening = md("Title", ["Background", lead], "First part", "Second part", "Methods");
    expect(levelsOf(opening, "First part")).toEqual([0]);
    expect(levelsOf(run("Conclusion", "Discussion"), "First part")).toEqual([0]);
  });

  it("nests under a short lead only when a later stage closes the run", () => {
    const lead = "This section opens with one sentence that says what the parts below share.";
    const run = (...after: Section[]) =>
      md(
        "Title",
        ["Introduction", body("introduction")],
        ["Methods", lead],
        "Sampling",
        "Analysis",
        ...after
      );
    expect(levelsOf(run("Results"), "Sampling")).toEqual([1]);
    expect(levelsOf(run(["References", REFERENCES]), "Sampling")).toEqual([0]);
    expect(levelsOf(run("Appendix A"), "Sampling")).toEqual([0]);
    expect(levelsOf(run(), "Sampling")).toEqual([0]);
    expect(levelsOf(run("Introduction"), "Sampling")).toEqual([0]);
  });

  it("never nests numbered headings under a short lead", () => {
    const markdown = md(
      "Title",
      ["Introduction", body("introduction")],
      ["Methods", "This section opens with one sentence that says what the parts below share."],
      "1. Sampling",
      "2. Analysis",
      "Results"
    );
    expect(levelsOf(markdown, "1. Sampling")).toEqual([0]);
    expect(levelsOf(markdown, "2. Analysis")).toEqual([0]);
  });

  it("holds subsections under an empty Results, never thematic sections under an empty opening or conclusion", () => {
    const results = md(
      "Title",
      ["Introduction", body("introduction")],
      ["Results", ""],
      "Growth",
      "Decline",
      "References"
    );
    expect(levelsOf(results, "Growth")).toEqual([1]);
    expect(levelsOf(results, "Decline")).toEqual([1]);
    const { markdown: opening } = paper(["Introduction", ""], ...harbourSections(), [
      "References",
      REFERENCES
    ]);
    expectTopUnits(opening, harbourSections());
    const { markdown: closing } = paper(
      ["Introduction", body("introduction")],
      ["Conclusions", ""],
      ...harbourSections()
    );
    expectTopUnits(closing, harbourSections());
    // An empty opening over parts that a later stage closes still holds them.
    const held = md("Title", ["Background", ""], "Aims", "Scope", ["Methods", body("methods")]);
    expect(levelsOf(held, "Aims")).toEqual([1]);
  });

  it.each([
    ["an empty Introduction", ""],
    ["an Introduction of one short line", "Ports matter. This paper says why."]
  ])("keeps thematic sections at the top under %s that only the conclusion closes", (_, text) => {
    const { markdown } = paper(
      ["Abstract", body("abstract")],
      ["Introduction", text],
      ...harbourSections(),
      ["Conclusion", body("conclusion")],
      ["References", REFERENCES]
    );
    expectTopUnits(markdown, harbourSections());
  });
});

describe("paper title and author blocks after the abstract (final verification)", () => {
  const after = (title: string, text: string) =>
    paper(
      ["Abstract", body("abstract")],
      [title, text],
      ["The margins", body("margins")],
      ["Final remarks", body("final")],
      ["References", REFERENCES]
    );

  it.each([
    ["Correspondence should be addressed to a@b.org. We thank the staff.", true],
    ["Correspondence: a@b.org. we thank staff.", true],
    ["Correspondence: a@b.org. thank staff.", false],
    ["Jane Doe, a@b.org. Universidade de São Paulo. Ribeirão Preto, Brasil.", false]
  ])("keeps a section whose e-mail sits among other sentences: %s", (text, kept) => {
    const { markdown, from } = after("The archive", text);
    const divisions = detect(markdown);
    expect(titles(divisions).includes("The archive")).toBe(kept);
    if (kept) expect(unitAt(divisions, markdown.indexOf(text))?.title).toBe("The archive");
    expect(invariantProblems(divisions, markdown, from)).toEqual([]);
    expect(PAPER_LIMITS.sentenceMinimumWords).toBe(3);
  });

  it.each([
    ["a display equation", "$$E = m c^{2}$$"],
    ["an image", "<!-- image -->"]
  ])("keeps a section whose whole body is %s, never in the abstract", (_case, text) => {
    const { markdown, from } = after("The figure", text);
    const divisions = detect(markdown);
    expect(titles(divisions)).toContain("The figure");
    // A picture alone is no text: the heading has no unit, and the abstract never takes it.
    expect(unitAt(divisions, markdown.indexOf(text))?.kind).not.toBe("frontmatter");
    if (text.startsWith("$$"))
      expect(unitAt(divisions, markdown.indexOf(text))?.title).toBe("The figure");
    expect(invariantProblems(divisions, markdown, from)).toEqual([]);
  });

  it("still drops a heading over two short lines (a title and its author; verse reads the same)", () => {
    const { markdown } = after("Um artigo sobre o rio", "Jane Doe\n\nUniversidade Federal");
    expect(titles(detect(markdown))).not.toContain("Um artigo sobre o rio");
  });
});
