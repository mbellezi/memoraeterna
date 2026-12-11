import { describe, expect, it } from "vitest";

import { detectDocumentStructure } from "../structure-detection.js";
import { driftedPaper, sidecarBlocks } from "../test-fixtures/drifted-paper.js";
import type { MarkdownConversionResult } from "../types.js";
import { alignBlocksToMarkdown, pageOfOffset, pageRunsOfBlocks } from "./page-alignment.js";
import { applyStructureProposal } from "./proposal-apply.js";
import { structureReadingEvidence } from "./proposal-input.js";
import type { EvidenceBlock } from "./proposal.js";

async function fixture() {
  const { items, markdown } = driftedPaper();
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
