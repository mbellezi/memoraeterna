import { describe, expect, it } from "vitest";

import { compactSize, renderComparisonMarkdown } from "./comparison-report.ts";
import { renderScoreMarkdown } from "./score-report.ts";
import {
  aggregateScores,
  compareUnits,
  compareWithGold,
  goldFileSchema,
  scoreDocument,
  worstFirst,
  type DetectedDivision,
  type GoldFile
} from "./scoring.ts";

const detected = (
  title: string,
  level: number,
  kind: string,
  processable: boolean,
  start: number | null = null,
  end: number | null = null
): DetectedDivision => ({
  title,
  level,
  kind,
  processable,
  markdownStart: start,
  markdownEnd: end
});

const chapters = ["I", "II", "III", "IV"].map((numeral) => `Chapter ${numeral}`);

/** The novella seen in the first real run: title and whole book processable, chapters not. */
const novellaDetected: DetectedDivision[] = [
  detected("The Novella", 0, "chapter", true, 0, 101),
  detected("The Novella, complete", 0, "chapter", true, 101, 140_285),
  ...chapters.map((title, index) =>
    detected(title, 1, "subsection", false, 200 + index * 1000, 1200 + index * 1000)
  )
];

const novellaGold: GoldFile = {
  id: "novella",
  basis: "test",
  divisions: [
    { title: "The Novella", level: 1, kind: "frontmatter", processable: false },
    ...chapters.map((title) => ({ title, level: 2, kind: "chapter" as const, processable: true }))
  ]
};

describe("gold schema", () => {
  it("accepts processable flags and known kinds, refuses an unknown kind", () => {
    expect(goldFileSchema.safeParse(novellaGold).success).toBe(true);
    expect(
      goldFileSchema.safeParse({
        id: "x",
        basis: "t",
        divisions: [{ title: "A", level: 1, kind: "chaptre" }]
      }).success
    ).toBe(false);
  });
});

describe("compareUnits", () => {
  it("is null when the gold flags no division", () => {
    expect(
      compareUnits(novellaDetected, { id: "x", basis: "t", divisions: [{ title: "A", level: 1 }] })
    ).toBeNull();
  });

  it("compares processable detected divisions with the gold's units", () => {
    const units = compareUnits(novellaDetected, novellaGold)!;
    expect(units).toMatchObject({
      count: 4,
      detected: 2,
      matched: 0,
      missing: chapters,
      extra: ["The Novella", "The Novella, complete"],
      precision: 0,
      recall: 0,
      f1: 0
    });
  });

  it("treats an unflagged gold division as either way, and a division outside the gold as extra", () => {
    const units = compareUnits(
      [
        detected("A", 0, "chapter", true),
        detected("B", 0, "chapter", true),
        detected("C", 0, "chapter", true)
      ],
      {
        id: "x",
        basis: "t",
        divisions: [
          { title: "A", level: 1, processable: true },
          { title: "B", level: 1 }
        ]
      }
    )!;
    expect(units).toMatchObject({ count: 1, matched: 1, extra: ["C"], precision: 0.5, recall: 1 });
  });
});

describe("navigation and units together", () => {
  it("passes the navigation but fails the units for the novella", () => {
    const score = scoreDocument(
      {
        id: "novella",
        status: "ok",
        divisions: novellaDetected,
        issues: [],
        markdownLength: 140_285,
        gold: novellaGold
      },
      { minF1: 0.8 }
    );
    expect(score.gold!.f1).toBeGreaterThanOrEqual(0.8);
    expect(score.gold!.units!.f1).toBe(0);
    expect(score.passed).toBe(false);
  });

  it("reports kind mismatches on matched pairs only where the gold gives a kind", () => {
    const comparison = compareWithGold(novellaDetected, novellaGold);
    expect(comparison.kindMismatches).toEqual([
      { title: "The Novella", goldKind: "frontmatter", detectedKind: "chapter" },
      ...chapters.map((title) => ({ title, goldKind: "chapter", detectedKind: "subsection" }))
    ]);
    const noKinds = compareWithGold(novellaDetected, {
      id: "x",
      basis: "t",
      divisions: [{ title: "Chapter I", level: 2 }]
    });
    expect(noKinds.kindMismatches).toEqual([]);
  });

  it("passes a document whose navigation and units both meet the threshold", () => {
    const score = scoreDocument(
      {
        id: "good",
        status: "ok",
        divisions: [
          detected("The Novella", 0, "frontmatter", false, 0, 100),
          ...chapters.map((title, index) =>
            detected(title, 1, "chapter", true, 100 + index * 10, 110 + index * 10)
          )
        ],
        issues: [],
        markdownLength: 140,
        gold: novellaGold
      },
      { minF1: 0.9 }
    );
    expect(score.gold!.units!.f1).toBe(1);
    expect(score.gold!.kindMismatches).toEqual([]);
    expect(score.passed).toBe(true);
  });
});

describe("reports with units", () => {
  const failing = scoreDocument(
    {
      id: "novella",
      status: "ok",
      divisions: novellaDetected,
      issues: [],
      markdownLength: 140_285,
      gold: novellaGold
    },
    { minF1: 0.8 }
  );
  const titlesOnly = scoreDocument(
    {
      id: "paper",
      status: "ok",
      divisions: [detected("Intro", 0, "section", true, 0, 50)],
      issues: [],
      markdownLength: 50,
      gold: { id: "paper", basis: "t", divisions: [{ title: "Intro", level: 1 }] }
    },
    { minF1: 0.8 }
  );
  const entries = [
    { id: "novella", language: "pt-BR", kind: "book", format: "epub", area: "fiction", traits: [] },
    { id: "paper", language: "pt-BR", kind: "paper", format: "pdf", area: "law", traits: [] }
  ];

  it("ranks a document by the lower of its two F1 values", () => {
    expect(worstFirst([titlesOnly, failing]).map((score) => score.id)).toEqual([
      "novella",
      "paper"
    ]);
  });

  it("aggregates the units means over the documents whose gold flags units", () => {
    const row = aggregateScores([failing, titlesOnly], entries).find(
      (candidate) => candidate.dimension === "language"
    )!;
    expect(row).toMatchObject({
      goldDocuments: 2,
      unitsDocuments: 1,
      meanUnitsF1: 0,
      meanUnitsRecall: 0,
      belowThreshold: 1
    });
  });

  it("adds the units columns and details to the score report", () => {
    const markdown = renderScoreMarkdown({
      scoredAt: "now",
      threshold: { minF1: 0.8 },
      totals: { documents: 2, goldDocuments: 2, passed: 1, failed: 1, withInvariantIssues: 0 },
      documents: worstFirst([failing, titlesOnly]).map((score) => ({
        ...score,
        ...entries.find((entry) => entry.id === score.id)!
      })),
      aggregates: aggregateScores([failing, titlesOnly], entries)
    });
    expect(markdown).toContain(
      "| U gold | U det | U matched | U P | U R | U F1 | U missing | U extra |"
    );
    expect(markdown).toContain("| with units | mean U P | mean U R | mean U F1 |");
    expect(markdown).toContain("- Units missing: Chapter I; Chapter II; Chapter III; Chapter IV");
    expect(markdown).toContain("- Units extra: The Novella; The Novella, complete");
    expect(markdown).toContain("Kind mismatches: The Novella (gold frontmatter, detected chapter)");
    expect(markdown).toContain("- Tree: `novella/comparison.md`");
  });
});

describe("renderComparisonMarkdown", () => {
  it("draws the detected tree with marks, then the gold that is missing", () => {
    const markdown = renderComparisonMarkdown({
      id: "novella",
      status: "ok",
      divisions: [
        ...novellaDetected,
        detected("Project Gutenberg License", 0, "chapter", true, 1, 2)
      ],
      gold: novellaGold
    });
    const tree = markdown.slice(markdown.indexOf("```text"), markdown.indexOf("```\n"));
    expect(tree).toContain("=+ 0 chapter P 101  The Novella\n");
    expect(tree).toContain("++ 0 chapter P 140k  The Novella, complete\n");
    expect(tree).toContain("=    1 subsection 1.0k  Chapter I\n");
    expect(tree).toContain("++ 0 chapter P 1  Project Gutenberg License");
    expect(markdown).toContain("Units: 0/4 matched, 4 missing, 3 extra, F1 0.00.");
    expect(markdown).toContain("## Gold units not detected as processable");
    expect(markdown).toContain("- frontmatter -> chapter  The Novella");
    expect(markdown).not.toContain("## Gold divisions missing from the detection");
  });

  it("lists missing gold divisions and leaves a document without gold unmarked", () => {
    const missing = renderComparisonMarkdown({
      id: "x",
      status: "ok",
      divisions: [detected("A", 0, "chapter", true, 0, 10)],
      gold: {
        id: "x",
        basis: "t",
        divisions: [
          { title: "A", level: 1 },
          { title: "B ```", level: 2, kind: "subsection" }
        ]
      }
    });
    expect(missing).toContain("-   2 subsection B '''");
    const free = renderComparisonMarkdown({
      id: "y",
      status: "error",
      divisions: []
    });
    expect(free).toContain("Run status: error");
    expect(free).toContain("No gold for this document");
    expect(free).toContain("(no detected divisions)");
  });

  it("writes sizes compactly", () => {
    expect([compactSize(null), compactSize(101), compactSize(1234), compactSize(140_184)]).toEqual([
      "–",
      "101",
      "1.2k",
      "140k"
    ]);
  });
});

describe("language aggregates", () => {
  it("adds a combined row for tags that share a primary language", () => {
    const score = (id: string) =>
      scoreDocument(
        { id, status: "ok", divisions: [], issues: [], markdownLength: 1 },
        { minF1: 0.9 }
      );
    const entry = (id: string, language: string) => ({
      id,
      language,
      kind: "paper",
      format: "pdf",
      area: "a",
      traits: []
    });
    const rows = aggregateScores(["a", "b", "c", "d"].map(score), [
      entry("a", "pt"),
      entry("b", "pt-BR"),
      entry("c", "pt-PT"),
      entry("d", "en")
    ]).filter((row) => row.dimension === "language");
    expect(rows.map((row) => [row.value, row.documents])).toEqual([
      ["en", 1],
      ["pt", 1],
      ["pt (all)", 3],
      ["pt-BR", 1],
      ["pt-PT", 1]
    ]);
  });
});

describe("either-way divisions", () => {
  it("does not count a detected unit as extra when the gold leaves that division unflagged", () => {
    const gold: GoldFile = {
      id: "paper",
      basis: "test",
      divisions: [
        { title: "Abstract", level: 1, kind: "frontmatter" },
        { title: "Introduction", level: 1, kind: "section", processable: true },
        { title: "Background", level: 2, kind: "subsection", processable: false },
        { title: "References", level: 1, kind: "backmatter" }
      ]
    };
    const detected = ["Abstract", "Introduction", "Background", "References"].map((title) => ({
      title,
      level: title === "Background" ? 1 : 0,
      kind: "section",
      processable: true,
      markdownStart: 0,
      markdownEnd: 10
    }));
    const units = compareUnits(detected, gold)!;
    expect(units.matched).toBe(1);
    expect(units.missing).toEqual([]);
    expect(units.extra).toEqual(["Background"]);
  });
});

describe("what the gold asks for", () => {
  const chapter = (title: string, processable = true) => ({
    title,
    level: 0,
    kind: "chapter",
    processable,
    markdownStart: 0,
    markdownEnd: 10
  });

  it("does not lower the navigation recall for a subsection the detection leaves out", () => {
    const comparison = compareWithGold([chapter("One"), chapter("Two")], {
      id: "x",
      basis: "t",
      divisions: [
        { title: "One", level: 1, kind: "chapter", processable: true },
        { title: "Inside one", level: 2, kind: "subsection", processable: false },
        { title: "Two", level: 1, kind: "chapter", processable: true }
      ]
    });
    expect(comparison).toMatchObject({ coreCount: 2, coreMatched: 2, recall: 1, precision: 1 });
    expect(comparison.missing).toEqual(["Inside one"]);
  });

  it("scores a gold with no required unit by the detected units that fall outside it", () => {
    const gold: GoldFile = {
      id: "poems",
      basis: "t",
      divisions: [
        { title: "First poem", level: 1, kind: "chapter" },
        { title: "Second poem", level: 1, kind: "chapter" },
        { title: "Licence", level: 1, kind: "backmatter", processable: false }
      ]
    };
    const inside = compareUnits([chapter("First poem"), chapter("Second poem")], gold)!;
    expect(inside).toMatchObject({ count: 0, extra: [], precision: 1, recall: 1, f1: 1 });
    const withLicence = compareUnits(
      [chapter("First poem"), chapter("Second poem"), chapter("Licence")],
      gold
    )!;
    expect(withLicence.extra).toEqual(["Licence"]);
    expect(withLicence.precision).toBeCloseTo(2 / 3);
    expect(withLicence.f1).toBeCloseTo(0.8);
  });
});

describe("untitled lead", () => {
  it("is neither matched nor extra, in the navigation and in the units", () => {
    const section = (title: string, metadata?: Record<string, unknown>) => ({
      title,
      level: 0,
      kind: "section",
      processable: true,
      markdownStart: 0,
      markdownEnd: 10,
      metadata
    });
    const score = scoreDocument(
      {
        id: "paper",
        status: "ok",
        divisions: [
          section("Untitled opening", { derivedFrom: "untitled-lead" }),
          section("Methods"),
          section("Results")
        ],
        issues: [],
        markdownLength: 30,
        gold: {
          id: "paper",
          basis: "t",
          divisions: [
            { title: "Methods", level: 1, kind: "section", processable: true },
            { title: "Results", level: 1, kind: "section", processable: true }
          ]
        }
      },
      { minF1: 0.9 }
    );
    expect(score.gold).toMatchObject({ extra: [], precision: 1, recall: 1 });
    expect(score.gold?.units).toMatchObject({ extra: [], f1: 1 });
    expect(score.signals.processable).toBe(3);
    expect(score.passed).toBe(true);
  });
});
