import { describe, expect, it } from "vitest";

import type { PdfNativeNav } from "./native-navigation.js";
import { pageRunsOfBlocks } from "./page-alignment.js";
import type { EvidenceBlock } from "./proposal.js";
import { nativeNavigationEntries, structureReadingEvidence } from "./proposal-input.js";

/** A synthetic book of three chapters over five pages, with a heading the outline names. */
const markdown = [
  "# Contents",
  "",
  "One · Two · Three",
  "",
  "# Chapter One",
  "",
  "It began on a fictional morning, as these stories do.",
  "",
  "CHAPTER TWO",
  "",
  "Later the fictional readers met again and compared their notes.",
  "",
  "# Chapter Three",
  "",
  "In the end nothing fictional was left to tell."
].join("\n");
const at = (text: string) => markdown.indexOf(text);
// Several blocks per page, one page out of order (a footnote moved by the converter), one unpaged.
const blocks: EvidenceBlock[] = [
  { type: "heading", page: 1, markdownStart: 0, markdownEnd: 9 },
  { type: "text", page: 1, markdownStart: 12, markdownEnd: 28 },
  {
    type: "heading",
    page: 2,
    markdownStart: at("# Chapter One"),
    markdownEnd: at("# Chapter One") + 12
  },
  { type: "text", page: 2, markdownStart: at("It began"), markdownEnd: at("It began") + 20 },
  { type: "text", page: 3, markdownStart: at("It began") + 21, markdownEnd: at("CHAPTER TWO") - 2 },
  { type: "text", page: 3, markdownStart: at("CHAPTER TWO"), markdownEnd: at("CHAPTER TWO") + 10 },
  { type: "text", page: 2, markdownStart: at("Later"), markdownEnd: at("Later") + 10 },
  {
    type: "text",
    page: 4,
    markdownStart: at("Later") + 11,
    markdownEnd: at("# Chapter Three") - 2
  },
  {
    type: "picture",
    page: null,
    markdownStart: at("# Chapter Three") - 1,
    markdownEnd: at("# Chapter Three") - 1
  },
  { type: "heading", page: 5, markdownStart: at("# Chapter Three"), markdownEnd: markdown.length }
];
const nav: PdfNativeNav = {
  format: "pdf",
  pageCount: 5,
  outline: {
    entries: [
      { title: "Chapter One", level: 1, page: 2 },
      { title: "Chapter Two", level: 1, page: 3 },
      { title: "Chapter Three", level: 1, page: 5 }
    ],
    truncated: 0
  },
  warnings: []
};
const meta = { kind: "book" as const, format: "pdf", title: "Fictional stories", language: "en" };

describe("the structure reading's inputs", () => {
  it("reads the same evidence and sheet from a stored draft's page runs as from the blocks", () => {
    const runs = pageRunsOfBlocks(markdown, blocks);
    expect(runs.length).toBeLessThan(blocks.length);
    expect(runs.every((run) => run.type === "page" && typeof run.page === "number")).toBe(true);
    const fromBlocks = structureReadingEvidence({ markdown, blocks, nav, detected: [], meta });
    const fromRuns = structureReadingEvidence({ markdown, blocks: runs, nav, detected: [], meta });
    expect(fromRuns.sheet).toEqual(fromBlocks.sheet);
    expect(fromRuns.evidence).toEqual(fromBlocks.evidence);
    expect(fromBlocks.sheet.sheet).toMatch(/ p3 @/u);
  });

  it("splits the sheet into what the document is and its lines, which join into the whole", () => {
    const { sheet } = structureReadingEvidence({ markdown, blocks, nav, detected: [], meta });
    expect(sheet.document.split("\n")).toEqual([
      expect.stringMatching(
        /^Document: book, pdf, language "en", \d+ characters, navigation pdf-outline\.$/u
      ),
      'Title: "Fictional stories"'
    ]);
    expect(sheet.lines.startsWith("Candidates: ")).toBe(true);
    expect(sheet.sheet).toBe(`${sheet.document}\n${sheet.lines}`);
  });

  it("places native entries where the detector placed them, whether its offsets are null or absent", () => {
    const detected = [
      {
        title: "Chapter One",
        markdownStart: at("# Chapter One"),
        evidence: [{ kind: "native-outline" }]
      },
      { title: "Chapter Two", evidence: [{ kind: "native-outline" }] },
      { title: "Chapter Three", markdownStart: null, evidence: [{ kind: "native-outline" }] }
    ];
    const placed = nativeNavigationEntries(nav, detected);
    expect(placed.kind).toBe("pdf-outline");
    expect(placed.placedByDetector).toBe(1);
    expect(placed.entries.map((entry) => entry.markdownOffset)).toEqual([
      at("# Chapter One"),
      null,
      null
    ]);
    expect(nativeNavigationEntries({ error: "unreadable" }, detected)).toEqual({
      kind: "none",
      entries: [],
      placedByDetector: 0
    });
  });
});
