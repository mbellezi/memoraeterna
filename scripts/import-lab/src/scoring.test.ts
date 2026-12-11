import { describe, expect, it } from "vitest";

import { renderScoreMarkdown } from "./score-report.ts";
import {
  aggregateScores,
  compareWithGold,
  scoreDocument,
  structuralSignals,
  worstFirst,
  type DetectedDivision,
  type GoldFile
} from "./scoring.ts";

function division(
  title: string,
  level: number,
  start: number | null = null,
  end: number | null = null,
  processable = true
): DetectedDivision {
  return { title, level, kind: "section", processable, markdownStart: start, markdownEnd: end };
}

const gold = (divisions: GoldFile["divisions"]): GoldFile => ({
  id: "doc",
  basis: "test",
  divisions
});

describe("compareWithGold", () => {
  it("matches every division of a perfect detection", () => {
    const result = compareWithGold(
      [division("1 Introduction", 1), division("2 Methods", 1), division("2.1 Data", 2)],
      gold([
        { title: "Introduction", level: 1 },
        { title: "Methods", level: 1 },
        { title: "Data", level: 2 }
      ])
    );
    expect(result).toMatchObject({
      matched: 3,
      missing: [],
      extra: [],
      orderViolations: 0,
      levelMismatches: [],
      precision: 1,
      recall: 1,
      f1: 1
    });
  });

  it("reports missing, extra and the resulting precision, recall and F1", () => {
    const result = compareWithGold(
      [division("Introduction", 1), division("Figure 3 shows", 1), division("Results", 1)],
      gold([
        { title: "Introduction", level: 1 },
        { title: "Methods", level: 1 },
        { title: "Results", level: 1 },
        { title: "Discussion", level: 1 }
      ])
    );
    expect(result.matched).toBe(2);
    expect(result.missing).toEqual(["Methods", "Discussion"]);
    expect(result.extra).toEqual(["Figure 3 shows"]);
    expect(result.precision).toBeCloseTo(2 / 3);
    expect(result.recall).toBeCloseTo(0.5);
    expect(result.f1).toBeCloseTo((2 * (2 / 3) * 0.5) / (2 / 3 + 0.5));
  });

  it("counts order violations as the matches outside the longest ordered run", () => {
    const result = compareWithGold(
      [division("C", 1), division("A", 1), division("B", 1)],
      gold([
        { title: "A", level: 1 },
        { title: "B", level: 1 },
        { title: "C", level: 1 }
      ])
    );
    expect(result.matched).toBe(3);
    expect(result.orderViolations).toBe(1);
  });

  it("compares levels after the most common offset and ignores deeper extras", () => {
    const result = compareWithGold(
      [
        division("Part One", 1),
        division("Chapter 1", 2),
        division("A subsection", 3),
        division("Chapter 2", 1)
      ],
      gold([
        { title: "Part One", level: 0 + 1 },
        { title: "Chapter 1", level: 2 },
        { title: "Chapter 2", level: 2 }
      ])
    );
    expect(result.levelOffset).toBe(0);
    expect(result.levelMismatches).toEqual([
      { title: "Chapter 2", goldLevel: 2, detectedLevel: 1 }
    ]);
    // Level 3 is deeper than anything the gold lists: not an extra.
    expect(result.extra).toEqual([]);
  });

  it("uses the offset when the detector numbers levels from another base", () => {
    const result = compareWithGold(
      [division("Introduction", 0), division("Background", 1), division("Methods", 0)],
      gold([
        { title: "Introduction", level: 1 },
        { title: "Background", level: 2 },
        { title: "Methods", level: 1 }
      ])
    );
    expect(result.levelOffset).toBe(-1);
    expect(result.levelMismatches).toEqual([]);
  });

  it("prefers an in-order candidate when a title repeats", () => {
    const result = compareWithGold(
      [division("Notes", 1), division("Chapter 1", 1), division("Notes", 1)],
      gold([
        { title: "Chapter 1", level: 1 },
        { title: "Notes", level: 1 }
      ])
    );
    expect(result.orderViolations).toBe(0);
    expect(result.extra).toEqual(["Notes"]);
  });

  it("falls back to fuzzy matches only after exact ones", () => {
    const result = compareWithGold(
      [division("Data Colection Procedures", 1)],
      gold([{ title: "Data Collection Procedures", level: 1 }])
    );
    expect(result).toMatchObject({ matched: 1, exact: 0, fuzzy: 1 });
  });

  it("scores an empty detection as zero", () => {
    expect(compareWithGold([], gold([{ title: "A", level: 1 }]))).toMatchObject({
      precision: 0,
      recall: 0,
      f1: 0
    });
  });
});

describe("structuralSignals", () => {
  it("measures coverage, the largest share, short divisions and duplicates", () => {
    const signals = structuralSignals(
      [
        division("Intro", 1, 0, 100),
        division("Body", 1, 100, 900),
        division("Intro", 1, 950, 1000),
        division("Container", 1, 0, 1000, false)
      ],
      1000,
      ["overlap:a:b"]
    );
    expect(signals).toEqual({
      divisions: 4,
      processable: 3,
      coverage: 0.95,
      largestShare: 0.8,
      shortDivisions: 2,
      duplicateTitles: 1,
      invariantIssues: 1
    });
  });
});

describe("scoreDocument and aggregates", () => {
  const perfect = scoreDocument(
    {
      id: "good",
      status: "ok",
      divisions: [division("A", 1, 0, 500)],
      issues: [],
      markdownLength: 500,
      gold: { id: "good", basis: "t", divisions: [{ title: "A", level: 1 }] }
    },
    { minF1: 0.9 }
  );
  const broken = scoreDocument(
    {
      id: "bad",
      status: "invalid",
      divisions: [division("A", 1, 0, 500)],
      issues: ["overlap:A:B"],
      markdownLength: 500,
      gold: { id: "bad", basis: "t", divisions: [{ title: "A", level: 1 }] }
    },
    { minF1: 0.9 }
  );
  const failedRun = scoreDocument(
    {
      id: "crash",
      status: "error",
      divisions: [],
      issues: [],
      markdownLength: 0,
      gold: { id: "crash", basis: "t", divisions: [{ title: "A", level: 1 }] }
    },
    { minF1: 0.9 }
  );
  const ungraded = scoreDocument(
    { id: "free", status: "ok", divisions: [], issues: [], markdownLength: 10 },
    { minF1: 0.9 }
  );

  it("passes only gold documents at the threshold without invariant issues", () => {
    expect(perfect.passed).toBe(true);
    expect(broken.passed).toBe(false);
    expect(failedRun.passed).toBe(false);
    expect(failedRun.gold?.f1).toBe(0);
    expect(ungraded.passed).toBeNull();
  });

  it("sorts worst first", () => {
    expect(worstFirst([ungraded, perfect, broken, failedRun]).map((score) => score.id)).toEqual([
      "crash",
      "bad",
      "good",
      "free"
    ]);
  });

  it("groups by language, kind x format, area and every trait", () => {
    const rows = aggregateScores(
      [perfect, broken, ungraded],
      [
        {
          id: "good",
          language: "en",
          kind: "paper",
          format: "pdf",
          area: "biology",
          traits: ["two-column", "scanned"]
        },
        {
          id: "bad",
          language: "pt-BR",
          kind: "paper",
          format: "pdf",
          area: "law",
          traits: ["two-column"]
        },
        { id: "free", language: "en", kind: "book", format: "epub", area: "law", traits: [] }
      ]
    );
    const row = (dimension: string, value: string) =>
      rows.find((candidate) => candidate.dimension === dimension && candidate.value === value);
    expect(row("language", "en")).toMatchObject({
      documents: 2,
      goldDocuments: 1,
      meanF1: 1,
      belowThreshold: 0,
      withInvariantIssues: 0
    });
    expect(row("language", "pt-BR")).toMatchObject({ belowThreshold: 1, withInvariantIssues: 1 });
    expect(row("kind-format", "paper/pdf")).toMatchObject({ documents: 2, meanF1: 1 });
    expect(row("kind-format", "book/epub")).toMatchObject({ goldDocuments: 0, meanF1: null });
    expect(row("area", "law")).toMatchObject({ documents: 2 });
    expect(row("trait", "two-column")).toMatchObject({ documents: 2, belowThreshold: 1 });
    expect(row("trait", "scanned")).toMatchObject({ documents: 1 });
    expect(rows.map((candidate) => candidate.dimension)).toEqual([
      "language",
      "language",
      "kind-format",
      "kind-format",
      "area",
      "area",
      "trait",
      "trait"
    ]);
  });

  it("renders a table per grouping in the Markdown report", () => {
    const entries = [
      { id: "good", language: "en", kind: "paper", format: "pdf", area: "biology", traits: ["x"] },
      { id: "bad", language: "de", kind: "paper", format: "pdf", area: "law", traits: [] }
    ];
    const markdown = renderScoreMarkdown({
      scoredAt: "now",
      threshold: { minF1: 0.9 },
      totals: { documents: 2, goldDocuments: 2, passed: 1, failed: 1, withInvariantIssues: 1 },
      documents: worstFirst([perfect, broken]).map((score) => ({
        ...score,
        ...entries.find((entry) => entry.id === score.id)!
      })),
      aggregates: aggregateScores([perfect, broken], entries)
    });
    expect(markdown).toContain("## By language");
    expect(markdown).toContain("## By kind and format");
    expect(markdown).toContain("## By area");
    expect(markdown).toContain("## By trait");
    expect(markdown.indexOf("| bad |")).toBeLessThan(markdown.indexOf("| good |"));
    expect(markdown).toContain("Invariant issues: overlap:A:B");
  });
});
