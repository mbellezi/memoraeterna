import { buildStructureEvidence } from "@app/conversion";
import { describe, expect, it } from "vitest";

import { applyAnswer } from "./apply-core.ts";
import { automaticAnswer, ceilingAnswer, classifyMisses, uncappedLimits } from "./ceiling-core.ts";
import { hybridGroups, hybridRow, renderHybridMarkdown } from "./hybrid-core.ts";
import type { NativeNav } from "./native-nav.ts";
import {
  detectedReading,
  nativeNavigationEntries,
  proposeDocument,
  spread,
  type SnapshotLike
} from "./propose-core.ts";
import { scoreDocument, type GoldFile } from "./scoring.ts";

const body = (seed: string) =>
  Array.from({ length: 30 }, (_, index) => `${seed}${index}`).join(" ") + ".";
const markdown = [
  "# A Book",
  "",
  "## Chapter One",
  "",
  body("one"),
  "",
  "THE SECOND CHAPTER",
  "",
  body("two"),
  "",
  "## Notes",
  "",
  body("notes")
].join("\n");

const epubNav = (titles: string[]): NativeNav => ({
  format: "epub",
  opfPath: "OEBPS/content.opf",
  declared: { nav: "nav.xhtml", ncx: null, ncxFromSpineToc: false },
  nav: { entries: titles.map((title) => ({ title, level: 1, href: "a.xhtml" })), truncated: 0 },
  ncx: null,
  spine: { hrefs: ["a.xhtml"], truncated: 0 },
  warnings: []
});

const entry = {
  id: "doc",
  kind: "book" as const,
  format: "epub" as const,
  language: "en",
  title: "A Book"
};

describe("nativeNavigationEntries", () => {
  it("takes the offsets where the detector placed navigation entries, in order", () => {
    const detected = [
      {
        title: "Chapter One",
        processable: true,
        markdownStart: 10,
        markdownEnd: 20,
        evidence: [{ kind: "native-navigation" }]
      },
      {
        title: "Notes",
        processable: false,
        markdownStart: 50,
        markdownEnd: 60,
        evidence: [{ kind: "heading" }]
      }
    ];
    const result = nativeNavigationEntries(
      epubNav(["Chapter One", "The Second Chapter", "Notes"]),
      detected
    );
    expect(result.kind).toBe("epub-nav");
    expect(result.entries.map((item) => item.markdownOffset)).toEqual([10, null, null]);
    expect(result.placedByDetector).toBe(1);
    expect(nativeNavigationEntries({ error: "broken" }, detected)).toEqual({
      kind: "none",
      entries: [],
      placedByDetector: 0
    });
    const pdf = nativeNavigationEntries(
      {
        format: "pdf",
        pageCount: 3,
        outline: { entries: [{ title: "Intro", level: 1, page: 2 }], truncated: 0 },
        warnings: []
      },
      []
    );
    const empty = nativeNavigationEntries(
      { format: "pdf", pageCount: 3, outline: { entries: [], truncated: 0 }, warnings: [] },
      []
    );
    expect(empty.kind).toBe("none");
    expect(pdf).toEqual({
      kind: "pdf-outline",
      entries: [{ title: "Intro", level: 1, markdownOffset: null, page: 2 }],
      placedByDetector: 0
    });
  });
});

describe("proposeDocument", () => {
  it("writes the prompt, the sheet's sizes and the trigger of the detection", () => {
    const { evidence, prompt } = proposeDocument({
      entry,
      markdown,
      blocks: [],
      nav: epubNav(["Chapter One", "The Second Chapter"]),
      structure: { warnings: ["structure.epub.noReliableDivisions"], divisions: [] }
    });
    expect(prompt.sheet.length).toBe(prompt.sheetCharacters);
    expect(prompt.evidenceLines).toBe(evidence.lines.length);
    expect(prompt.trigger).toEqual({
      weak: true,
      reasons: ["no-divisions", "warning:structure.epub.noReliableDivisions"]
    });
    expect(prompt.schema.strict).toBe(true);
    // Unplaced by the detector, the second entry is placed by its title in the Markdown.
    const second = evidence.lines.find(
      (line) => line.source === "navigation" && line.text === "The Second Chapter"
    );
    expect(second?.offset).toBe(markdown.indexOf("THE SECOND CHAPTER"));
  });

  it("marks the detector's reading in review mode, and returned unchanged it gives it back", () => {
    const structure: SnapshotLike = {
      warnings: ["structure.epub.navigationMissing"],
      divisions: [
        {
          title: "Untitled opening",
          level: 0,
          kind: "section",
          processable: true,
          markdownStart: 0,
          markdownEnd: markdown.indexOf("## Chapter One"),
          metadata: { derivedFrom: "untitled-lead" }
        },
        {
          title: "Chapter One",
          level: 0,
          kind: "chapter",
          processable: true,
          markdownStart: markdown.indexOf("## Chapter One"),
          markdownEnd: markdown.indexOf("THE SECOND")
        },
        {
          title: "THE SECOND CHAPTER",
          level: 0,
          kind: "chapter",
          processable: true,
          markdownStart: markdown.indexOf("THE SECOND"),
          markdownEnd: markdown.indexOf("## Notes")
        },
        {
          title: "Notes",
          level: 0,
          kind: "backmatter",
          processable: false,
          markdownStart: markdown.indexOf("## Notes"),
          markdownEnd: markdown.length
        }
      ]
    };
    expect(detectedReading(structure).divisions[0]).toMatchObject({ untitled: true, level: 0 });
    const input = { entry, markdown, blocks: [], nav: null, structure };
    const review = proposeDocument({ ...input, mode: "review" });
    const propose = proposeDocument(input);
    expect(review.prompt.mode).toBe("review");
    expect(propose.prompt.mode).toBe("propose");
    expect(propose.prompt.review).toBeUndefined();
    expect(review.prompt.review).toMatchObject({ marked: 4, units: 3, detectedLines: 1 });
    expect(review.prompt.sheet).toContain("Detector warnings: structure.epub.navigationMissing.");
    expect(review.prompt.instructions).not.toBe(propose.prompt.instructions);
    expect(automaticAnswer(propose.evidence)).toBeNull();

    const answer = automaticAnswer(review.evidence)!;
    const { snapshot } = applyAnswer(
      "doc",
      JSON.stringify(answer),
      review.evidence,
      markdown,
      "automatic-reading"
    );
    expect(
      snapshot.divisions.map((division) => [
        division.title,
        division.level,
        division.kind,
        division.processable,
        division.markdownStart
      ])
    ).toEqual(
      structure.divisions.map((division) => [
        division.title,
        division.level,
        division.kind,
        division.processable,
        division.markdownStart
      ])
    );
    expect(snapshot.divisions[0]!.metadata).toMatchObject({ derivedFrom: "untitled-lead" });
  });

  it("summarizes sizes", () => {
    expect(spread([5, 1, 3])).toEqual({ min: 1, median: 3, max: 5 });
    expect(spread([1, 2, 3, 4])).toEqual({ min: 1, median: 2.5, max: 4 });
    expect(spread([])).toEqual({ min: 0, median: 0, max: 0 });
  });
});

describe("applyAnswer", () => {
  const evidence = buildStructureEvidence({ markdown });
  const numberOf = (text: string) => evidence.lines.find((line) => line.text.includes(text))!.n;

  it("applies a fenced answer into the snapshot score reads", () => {
    const answer = {
      divisions: [
        { line: numberOf("Chapter One"), level: 1, kind: "chapter", unit: true },
        { line: numberOf("THE SECOND"), level: 1, kind: "chapter", unit: true },
        { line: numberOf("Notes"), level: 1, kind: "backmatter", unit: false }
      ],
      confidence: "medium",
      note: "ok"
    };
    const { row, snapshot } = applyAnswer(
      "doc",
      "```json\n" + JSON.stringify(answer) + "\n```",
      evidence,
      markdown,
      "m"
    );
    expect(row).toMatchObject({
      valid: true,
      divisions: 3,
      units: 2,
      issues: [],
      confidence: "medium"
    });
    expect(snapshot.divisions.map((division) => [division.title, division.processable])).toEqual([
      ["Chapter One", true],
      ["THE SECOND CHAPTER", true],
      ["Notes", false]
    ]);
    // The second chapter stops at the notes, back matter at its level; the notes run to the end.
    expect(snapshot.divisions[1]!.markdownEnd).toBe(snapshot.divisions[2]!.markdownStart);
    expect(snapshot.divisions[2]!.markdownEnd).toBe(markdown.length);
    expect(snapshot.divisions[0]!.textPreview.startsWith("## Chapter One")).toBe(true);
  });

  it("records an unusable answer as an invalid row with an empty structure", () => {
    for (const answer of [
      "I cannot help with that.",
      '{"divisions":[{"line":1,"title":"x"}]}',
      ""
    ]) {
      const { row, snapshot } = applyAnswer("doc", answer, evidence, markdown, "m");
      expect(row.valid).toBe(false);
      expect(row.error).toBeTruthy();
      expect(snapshot.divisions).toEqual([]);
    }
  });
});

describe("ceiling", () => {
  const gold: GoldFile = {
    id: "doc",
    basis: "test",
    divisions: [
      { title: "Chapter One", level: 1, kind: "chapter", processable: true },
      { title: "The Second Chapter", level: 1, kind: "chapter", processable: true },
      { title: "Notes", level: 1, kind: "backmatter" },
      { title: "Lost Chapter", level: 1, kind: "chapter", processable: true }
    ]
  };

  it("maps gold divisions to sheet lines and explains the ones it cannot", () => {
    const evidence = buildStructureEvidence({ markdown });
    const { answer, mapped, unmatched } = ceilingAnswer(gold, evidence);
    expect(mapped).toBe(3);
    expect(answer.divisions.map((division) => [division.line, division.unit])).toEqual([
      [evidence.lines.find((line) => line.text === "Chapter One")!.n, true],
      [evidence.lines.find((line) => line.text === "THE SECOND CHAPTER")!.n, true],
      [evidence.lines.find((line) => line.text === "Notes")!.n, false]
    ]);
    expect(unmatched.map((division) => division.title)).toEqual(["Lost Chapter"]);
    const misses = classifyMisses(
      unmatched,
      buildStructureEvidence({ markdown, limits: uncappedLimits }),
      markdown
    );
    expect(misses).toEqual([
      { title: "Lost Chapter", level: 1, unit: true, reason: "not-in-text" }
    ]);
    const printed = classifyMisses(
      [{ title: "one3 one4", level: 1 }],
      buildStructureEvidence({ markdown }),
      markdown
    );
    expect(printed[0]!.reason).toBe("not-a-candidate");
    const thinned = classifyMisses(
      [{ title: "Notes", level: 1 }],
      buildStructureEvidence({ markdown }),
      markdown
    );
    expect(thinned[0]!.reason).toBe("thinned");
  });
});

describe("ceiling answers", () => {
  it("makes either-way body divisions units, and either-way ones when the gold flags none", () => {
    const evidence = buildStructureEvidence({ markdown });
    const poems: GoldFile = {
      id: "doc",
      basis: "test",
      divisions: [
        { title: "Chapter One", level: 1, kind: "chapter" },
        { title: "Notes", level: 1, kind: "backmatter" }
      ]
    };
    expect(
      ceilingAnswer(poems, evidence).answer.divisions.map((division) => division.unit)
    ).toEqual([true, false]);
    const review: GoldFile = {
      id: "doc",
      basis: "test",
      divisions: [{ title: "Notes", level: 1, kind: "backmatter" }]
    };
    expect(ceilingAnswer(review, evidence).answer.divisions).toMatchObject([{ unit: true }]);
  });

  it("prefers a line of its own to a label run into a paragraph", () => {
    const text = [
      "Abstract",
      "",
      "Background: the abstract's own label.",
      "",
      "## Background",
      "",
      body("bg")
    ].join("\n");
    const evidence = buildStructureEvidence({ markdown: text });
    const gold: GoldFile = {
      id: "doc",
      basis: "test",
      divisions: [{ title: "Background", level: 1, kind: "section", processable: true }]
    };
    const chosen = ceilingAnswer(gold, evidence).answer.divisions[0]!.line;
    expect(evidence.lines.find((line) => line.n === chosen)).toMatchObject({ source: "heading" });
  });
});

describe("hybrid", () => {
  const gold: GoldFile = {
    id: "doc",
    basis: "test",
    divisions: [{ title: "Chapter One", level: 1, kind: "chapter", processable: true }]
  };
  const scored = (titles: string[]) =>
    scoreDocument(
      {
        id: "doc",
        status: "ok",
        divisions: titles.map((title, index) => ({
          title,
          level: 0,
          kind: "chapter",
          processable: true,
          markdownStart: index * 10,
          markdownEnd: index * 10 + 10
        })),
        issues: [],
        markdownLength: 100,
        gold
      },
      { minF1: 0.9 }
    );
  const base = {
    id: "doc",
    kind: "book",
    format: "pdf",
    language: "pt-BR",
    traits: ["scan-with-text-layer"],
    heuristics: scored([]),
    proposal: scored(["Chapter One"]),
    proposalUnits: 1
  };

  it("takes the proposal only where the trigger is weak and the proposal holds a unit", () => {
    const weak = hybridRow({ ...base, trigger: { weak: true, reasons: ["no-divisions"] } });
    expect(weak).toMatchObject({
      usedProposal: true,
      origin: "scan",
      language: "pt",
      kindFormat: "book/pdf"
    });
    expect(weak.hybrid.passed).toBe(true);
    const healthy = hybridRow({ ...base, trigger: { weak: false, reasons: [] } });
    expect(healthy.usedProposal).toBe(false);
    expect(healthy.hybrid.passed).toBe(false);
    const empty = hybridRow({ ...base, proposalUnits: 0, trigger: { weak: true, reasons: [] } });
    expect(empty.usedProposal).toBe(false);
    const missing = hybridRow({ ...base, proposal: null, trigger: { weak: true, reasons: [] } });
    expect(missing).toMatchObject({ usedProposal: false, proposal: null });
    const groups = hybridGroups([weak, healthy]);
    expect(groups[0]).toMatchObject({
      dimension: "all",
      documents: 2,
      heuristicsPassed: 0,
      proposalPassed: 2,
      hybridPassed: 1
    });
    expect(groups.map((group) => `${group.dimension}:${group.value}`)).toEqual([
      "all:all",
      "kind-format:book/pdf",
      "language:pt",
      "origin:scan",
      "trigger:not weak",
      "trigger:weak"
    ]);
    const page = renderHybridMarkdown({
      comparedAt: "now",
      heuristicsFolder: "/lab/out",
      proposalFolder: "/lab/proposals",
      groups,
      rows: [weak, healthy]
    });
    expect(page).toContain("| all | 2 | 0 | 2 | 1 |");
    expect(page).toContain("| pass (proposal) |");
  });
});
