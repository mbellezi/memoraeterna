import { describe, expect, it } from "vitest";

import { detectDocumentStructure } from "../structure-detection.js";
import type { ConversionBlock, MarkdownConversionResult } from "../types.js";
import { alignBlocksToMarkdown, pageOfOffset, pageRunsOfBlocks } from "./page-alignment.js";
import { applyStructureProposal } from "./proposal-apply.js";
import { structureReadingEvidence } from "./proposal-input.js";
import type { EvidenceBlock } from "./proposal.js";

/** A fictional paper's sentence, long enough to be prose. */
const sentence = (topic: string, n: number) =>
  `O ${topic} discute o ponto ${n} do argumento ficticio com palavras simples e claras aqui.`;
const paragraph = (topic: string, sentences = 6) =>
  Array.from({ length: sentences }, (_, index) => sentence(topic, index + 1)).join(" ");

interface Item {
  type: string;
  text: string;
  page: number;
  /** How the Markdown export writes it, or null when it leaves it out (page furniture). */
  markdown: string | null;
}

/**
 * A fictional seven-page paper as Docling gives it: every page opens with a running header and
 * closes with its number (furniture the Markdown leaves out), headings are `##` lines, and one
 * paragraph is exported with doubled spaces, as Docling's Markdown does around citations.
 */
function paper(): { items: Item[]; markdown: string } {
  const items: Item[] = [];
  let page = 1;
  const push = (type: string, text: string, markdown: string | null = text) =>
    items.push({ type, text, page, markdown });
  const turn = () => {
    push("page_footer", String(page), null);
    page += 1;
    push("page_header", "Revista ficticia de estudos, v. 1, e2025", null);
  };
  push("page_header", "Revista ficticia de estudos, v. 1, e2025", null);
  push("section_header", "Memoria e esquecimento ficticios", "## Memoria e esquecimento ficticios");
  push("text", "Autora Ficticia Um; Autor Ficticio Dois");
  push("section_header", "Resumo", "## Resumo");
  push("text", paragraph("resumo", 4));
  turn();
  push("section_header", "Introdução", "## Introdução");
  push("text", paragraph("introducao"));
  push("section_header", "Procedimentos Metodológicos", "## Procedimentos Metodológicos");
  const cited = paragraph("metodo", 4) + " Ver Autor (2020, p. 3).";
  push("text", cited, cited.replace(/ \(/gu, "  ("));
  turn();
  push("text", paragraph("metodo continuado", 5));
  push("section_header", "Esquecimento como vilão", "## Esquecimento como vilão");
  push("text", paragraph("vilao", 8));
  turn();
  push("text", paragraph("vilao continuado", 8));
  turn();
  push("section_header", "Vandalismo ou resistência?", "## Vandalismo ou resistência?");
  push("text", paragraph("vandalismo", 8));
  turn();
  push("text", paragraph("vandalismo continuado", 4));
  push("section_header", "O paradoxo", "## O paradoxo");
  push("text", paragraph("paradoxo", 6));
  turn();
  push("section_header", "Conclusão", "## Conclusão");
  push("text", paragraph("conclusao", 4));
  push("section_header", "Referências", "## Referências");
  push("text", "AUTOR, Ficticio. Um livro inventado. Cidade: Editora, 2020.");
  push("page_footer", String(page), null);
  const markdown = `${items
    .flatMap((item) => (item.markdown === null ? [] : [item.markdown]))
    .join("\n\n")}\n`;
  return { items, markdown };
}

/**
 * The Docling sidecar's `_block_payload`: each text searched from a cursor; one not found is put at
 * the cursor, which moves past it.
 */
function sidecarBlocks(items: readonly Item[], markdown: string): ConversionBlock[] {
  let cursor = 0;
  return items.map((item, index) => {
    let start = markdown.indexOf(item.text, cursor);
    if (start < 0) start = cursor;
    const end = Math.min(markdown.length, start + item.text.length);
    cursor = end;
    return {
      id: `#/texts/${index}`,
      type: item.type,
      text: item.text,
      page: item.page,
      markdownStart: start,
      markdownEnd: end
    };
  });
}

async function fixture() {
  const { items, markdown } = paper();
  const blocks = sidecarBlocks(items, markdown);
  const conversion: MarkdownConversionResult = {
    markdown,
    blocks,
    contentHash: "hash",
    assets: [],
    engine: "docling",
    engineVersion: "test",
    profile: "standard",
    warnings: []
  } as unknown as MarkdownConversionResult;
  const detection = await detectDocumentStructure({
    conversion,
    fileName: "paper.pdf",
    mimeType: "application/pdf",
    documentKind: "paper"
  });
  return { items, markdown, blocks, detection };
}

const meta = { kind: "paper" as const, format: "pdf", title: "paper", language: "pt" };

describe("the pages of a structure reading", () => {
  it("reproduces the sidecar's drift: its block offsets put headings on the wrong page", async () => {
    const { markdown, blocks, detection } = await fixture();
    const raw = pageOfOffset(blocks);
    const wrong = detection.divisions.filter(
      (division) =>
        division.markdownStart !== undefined &&
        division.startPage !== undefined &&
        raw(division.markdownStart) !== division.startPage
    );
    expect(wrong.length).toBeGreaterThan(0);
    // Found again by their text, every body block sits where its text is.
    for (const block of alignBlocksToMarkdown(markdown, blocks)) {
      expect(markdown.slice(block.markdownStart, block.markdownEnd).replace(/\s+/gu, " ")).not.toBe(
        ""
      );
    }
  });

  it.each([
    ["a file being previewed (the conversion's blocks)", "file"],
    ["a stored draft (the page runs it kept)", "stored"]
  ])(
    "gives %s the page the detector gives the same offset, and the model's divisions their ranges",
    async (_origin, origin) => {
      const { markdown, blocks, detection } = await fixture();
      const source: readonly EvidenceBlock[] =
        origin === "file"
          ? blocks
          : // As stored: [page, start, end] and back, with no text.
            pageRunsOfBlocks(markdown, blocks).map((run) => ({
              type: "page",
              page: run.page,
              markdownStart: run.markdownStart,
              markdownEnd: run.markdownEnd
            }));
      const reading = structureReadingEvidence({
        markdown,
        blocks: source,
        nav: null,
        detected: [],
        meta
      });
      const sections = detection.divisions.filter(
        (division) => division.markdownStart !== undefined && division.startPage !== undefined
      );
      expect(sections.map((division) => [division.title, division.startPage])).toEqual(
        expect.arrayContaining([
          ["Introdução", 2],
          ["Procedimentos Metodológicos", 2],
          ["Esquecimento como vilão", 3],
          ["Vandalismo ou resistência?", 5],
          ["O paradoxo", 6],
          ["Conclusão", 7],
          ["Referências", 7]
        ])
      );
      const lineAt = new Map(reading.evidence.lines.map((line) => [line.offset, line]));
      for (const division of sections) {
        const line = lineAt.get(division.markdownStart!);
        expect(line, division.title).toBeDefined();
        expect(line!.page, division.title).toBe(division.startPage);
        expect(reading.sheet.sheet).toContain(`p${division.startPage} @${division.markdownStart}`);
      }

      // The model chooses the detector's sections: each gets the detector's start page and a range.
      const chosen = sections
        .filter((division) => division.title !== "Memoria e esquecimento ficticios")
        .map((division) => lineAt.get(division.markdownStart!)!);
      const applied = applyStructureProposal(
        reading.evidence,
        {
          divisions: chosen.map((line) => ({
            line: line.n,
            level: 1,
            kind: "section",
            unit: true
          })),
          confidence: "high",
          note: ""
        },
        markdown,
        { modelLabel: "model", pages: reading.pages }
      );
      const pages = new Map(
        applied.divisions.map((division) => [
          division.title,
          [division.startPage, division.endPage] as const
        ])
      );
      expect(Object.fromEntries(pages)).toEqual({
        Resumo: [1, 1],
        Introdução: [2, 2],
        "Procedimentos Metodológicos": [2, 3],
        "Esquecimento como vilão": [3, 4],
        "Vandalismo ou resistência?": [5, 6],
        "O paradoxo": [6, 6],
        Conclusão: [7, 7],
        Referências: [7, 7]
      });
      for (const division of applied.divisions) {
        const detected = sections.find((candidate) => candidate.title === division.title)!;
        expect(division.startPage, division.title).toBe(detected.startPage);
      }
    }
  );

  it("leaves a stored run as it is and drops a block whose text is not in the Markdown", () => {
    const markdown = "## One\n\nFirst page text that is long enough to be found again.\n";
    const runs = pageRunsOfBlocks(markdown, [
      { type: "page", page: 4, markdownStart: 0, markdownEnd: 10 },
      {
        type: "text",
        text: "Nowhere in the Markdown at all",
        page: 9,
        markdownStart: 0,
        markdownEnd: 5
      }
    ]);
    expect(runs).toEqual([{ type: "page", page: 4, markdownStart: 0, markdownEnd: 10 }]);
  });
});
