import { describe, expect, it } from "vitest";

import { structureConfirmInputSchema, structureSaveInputSchema } from "../../../../shared/ipc";
import { planOfMode } from "../../add/add-model";

import { sertoesMissingParent, sertoesStructure, sertoesWithProblem } from "./screen-fixtures";
import {
  applyCutoff,
  blockingProblems,
  boundariesInside,
  canSkip,
  currentCutoff,
  fixProblem,
  importedCount,
  initialFolded,
  isNotesLater,
  isSkipped,
  mergeTarget,
  mergeWithPrevious,
  move,
  notesLaterCount,
  notesNowText,
  ordinals,
  pageRange,
  rename,
  roleOf,
  rowProblems,
  setAllNotesLater,
  setNotesLater,
  setSkipped,
  skippedCount,
  splitAt,
  toCandidate,
  visibleRows,
  type Division
} from "./structure-model";

const divisions = sertoesStructure.divisions.map(toCandidate);
const byTitle = (list: readonly Division[], title: string) =>
  list.find((division) => division.title === title)!;
const terra = byTitle(divisions, "A terra");
const luta = byTitle(divisions, "A luta");

/** Main's rule (hierarchicalIngestionRepository): a source per processable, non-rejected division. */
const madeByMain = (list: readonly Division[]) =>
  list.filter((division) => division.isProcessable && division.reviewStatus !== "rejected").length;

/** A paper as the heading detector gives it: chapters processable, their sections not. */
const paper: Division[] = [
  ["Introdução", null, 0, 0, 100, true],
  ["Método", null, 0, 100, 300, true],
  ["Amostra", "Método", 1, 120, 200, false],
  ["Medidas", "Método", 1, 200, 300, false],
  ["Resultados", null, 0, 300, 400, true]
].map(([title, parent, level, start, end, processable], position) => ({
  id: `p-${String(title)}`,
  parentId: parent ? `p-${String(parent)}` : null,
  title: String(title),
  kind: level === 0 ? "chapter" : "section",
  level: Number(level),
  position,
  startSelector: {},
  endSelector: {},
  markdownStart: Number(start),
  markdownEnd: Number(end),
  confidence: 0.9,
  evidence: [],
  reviewStatus: "proposed",
  isProcessable: Boolean(processable),
  metadata: {}
}));

describe("the structure editor's model, on the detector's shape", () => {
  it("never shows a part as skipped and counts exactly what main makes", () => {
    for (const part of [terra, luta]) {
      expect(isSkipped(divisions, part)).toBe(false);
      expect(roleOf(divisions, part)).toBe("heading");
      expect(canSkip(divisions, part)).toBe(false);
    }
    expect(skippedCount(divisions)).toBe(1);
    expect(isSkipped(divisions, byTitle(divisions, "Fig. 3 — Esboço geológico do sertão"))).toBe(
      true
    );
    expect(importedCount(divisions)).toBe(madeByMain(divisions));
    expect(importedCount(divisions)).toBe(10);
    expect(blockingProblems(divisions)).toEqual([]);
  });

  it("gives every level of the cut-off a tree without overlaps, and the count main makes", () => {
    for (const level of [0, 1]) {
      const cut = applyCutoff(divisions, level);
      expect(blockingProblems(cut)).toEqual([]);
      expect(importedCount(cut)).toBe(madeByMain(cut));
      expect(currentCutoff(cut)).toBe(level);
    }
    const parts = applyCutoff(divisions, 0);
    expect(roleOf(parts, byTitle(parts, "Preliminares"))).toBe("inside");
    expect(isSkipped(parts, byTitle(parts, "Preliminares"))).toBe(false);
    // Three parts plus the two front and back divisions with nothing under them.
    expect(importedCount(parts)).toBe(5);
    const back = applyCutoff(parts, 1);
    expect(roleOf(back, terra)).toBe("heading");
    expect(importedCount(back)).toBe(10);
  });

  it("keeps a section inside its imported chapter, never skipped, and including it adds no overlap", () => {
    const amostra = byTitle(paper, "Amostra");
    expect(roleOf(paper, amostra)).toBe("inside");
    expect(skippedCount(paper)).toBe(0);
    expect(importedCount(paper)).toBe(3);
    const skipped = setSkipped(paper, amostra.id, true);
    expect(isSkipped(skipped, byTitle(skipped, "Amostra"))).toBe(true);
    const included = setSkipped(skipped, amostra.id, false);
    expect(blockingProblems(included)).toEqual([]);
    expect(roleOf(included, byTitle(included, "Amostra"))).toBe("inside");
    const sections = applyCutoff(paper, 1);
    expect(blockingProblems(sections)).toEqual([]);
    expect(roleOf(sections, byTitle(sections, "Método"))).toBe("heading");
    expect(importedCount(sections)).toBe(4);
  });

  it("nests chapters under their part and folds the parts that hold nothing to show (3a)", () => {
    const open = visibleRows(divisions, new Set());
    const part = open.find((row) => row.division.id === terra.id)!;
    expect(part.hasChildren).toBe(true);
    expect(part.role).toBe("heading");
    expect(part.childCount).toBe(4);
    expect(open.find((row) => row.division.title === "Preliminares")!.depth).toBe(1);
    const pair = byTitle(divisions, "Capítulos IV e V");
    const folded = initialFolded(divisions, [pair.id]);
    expect([...folded].sort()).toEqual([byTitle(divisions, "O homem").id, luta.id].sort());
    expect(visibleRows(divisions, folded).map((row) => row.division.title)).toContain(
      "Notas à 2ª edição"
    );
  });

  it("moves a row among its siblings only, and a part with its chapters (⌘↑ / ⌘↓)", () => {
    const capII = byTitle(divisions, "Capítulo II");
    const moved = move(divisions, capII.id, -1);
    expect(moved.map((division) => division.title).slice(2, 4)).toEqual([
      "Capítulo II",
      "Preliminares"
    ]);
    expect(moved.map((division) => division.position)).toEqual(moved.map((_, index) => index));
    // The first chapter of a part does not leave it.
    expect(move(divisions, byTitle(divisions, "Preliminares").id, -1)).toBe(divisions);
    const parts = move(divisions, byTitle(divisions, "O homem").id, -1);
    const titles = parts.map((division) => division.title);
    expect(titles.indexOf("O homem")).toBeLessThan(titles.indexOf("A terra"));
    expect(titles.indexOf("Antônio Conselheiro")).toBe(titles.indexOf("O homem") + 2);
    expect(blockingProblems(parts)).toEqual([]);
  });

  it("skips and includes a row (Espaço) and renames one in place (↵)", () => {
    const capIII = byTitle(divisions, "Capítulo III");
    const skipped = setSkipped(divisions, capIII.id, true);
    expect(isSkipped(skipped, byTitle(skipped, "Capítulo III"))).toBe(true);
    const back = setSkipped(skipped, capIII.id, false);
    expect(isSkipped(back, byTitle(back, "Capítulo III"))).toBe(false);
    expect(setSkipped(divisions, terra.id, true)).toBe(divisions);
    const renamed = rename(divisions, capIII.id, "  III. O clima  ");
    expect(renamed.find((division) => division.id === capIII.id)!.title).toBe("III. O clima");
    expect(rename(divisions, capIII.id, "   ")).toBe(divisions);
  });

  it("merges a row into the sibling before it, across a skipped figure, never into its part", () => {
    const capIII = byTitle(divisions, "Capítulo III");
    const merged = mergeWithPrevious(divisions, capIII.id);
    const capII = byTitle(merged, "Capítulo II");
    expect(merged).toHaveLength(divisions.length - 1);
    expect(capII.endPage).toBe(60);
    expect(capII.markdownEnd).toBe(capIII.markdownEnd);
    const pair = byTitle(divisions, "Capítulos IV e V");
    expect(mergeTarget(divisions, pair.id)?.title).toBe("Capítulo III");
    expect(mergeTarget(divisions, byTitle(divisions, "Preliminares").id)).toBeNull();
    expect(mergeWithPrevious(divisions, byTitle(divisions, "Canudos").id)).toBe(divisions);
  });

  it("splits the low-confidence pair at the boundary inside it ('Dividir aqui', 3b)", () => {
    const pair = byTitle(divisions, "Capítulos IV e V");
    const [boundary] = boundariesInside(sertoesStructure, pair);
    expect(boundary?.label).toBe("V. A seca");
    const result = splitAt(divisions, pair.id, boundary!, "00000000-0000-4000-8000-000000000777");
    const first = result.divisions.find((division) => division.id === pair.id)!;
    const second = result.divisions.find((division) => division.id === result.newId)!;
    expect(first.markdownEnd).toBe(boundary!.offset);
    expect(second.markdownStart).toBe(boundary!.offset);
    expect(second.title).toBe("V. A seca");
    expect(pageRange(first)).toBe("61–78");
    expect(pageRange(second)).toBe("79–96");
    expect(blockingProblems(result.divisions)).toEqual([]);
    expect(importedCount(result.divisions)).toBe(11);
  });

  it("names frame 3a's overlap on its row and fixes it by starting after the part", () => {
    const withProblem = sertoesWithProblem.divisions.map(toCandidate);
    const notas = byTitle(withProblem, "Notas à 2ª edição");
    const problems = rowProblems(withProblem);
    expect([...problems.keys()]).toEqual([notas.id]);
    const problem = problems.get(notas.id)!;
    expect(problem.code).toBe("overlap");
    if (problem.code !== "overlap") return;
    expect(problem.inside.title).toBe("A luta");
    expect(problem.fix).toMatchObject({ kind: "start", startPage: 598 });
    const fixed = fixProblem(withProblem, problem);
    expect(blockingProblems(fixed)).toEqual([]);
    expect(byTitle(fixed, "Notas à 2ª edição").startPage).toBe(598);
  });

  it("moves a row whose part is gone to the main level", () => {
    const orphaned = sertoesMissingParent.divisions.map(toCandidate);
    const problems = rowProblems(orphaned);
    const notas = byTitle(orphaned, "Notas à 2ª edição");
    expect(problems.get(notas.id)?.code).toBe("missing_parent");
    const fixed = fixProblem(orphaned, problems.get(notas.id)!);
    expect(blockingProblems(fixed)).toEqual([]);
    expect(byTitle(fixed, "Notas à 2ª edição").parentId).toBeNull();
  });

  it("drops the ids an earlier confirm stored on a division", () => {
    const stored = { ...divisions[0]!, childSourceItemId: "a", childDocumentId: "b" };
    expect(toCandidate(stored)).toEqual(divisions[0]);
  });

  it("skips an overlapping row whose pages end before the part does, never a reversed range (review r3 A3)", () => {
    const withProblem = sertoesWithProblem.divisions.map(toCandidate);
    const notas = byTitle(withProblem, "Notas à 2ª edição");
    // The row ends on p. 595, before "A luta" ends (597): starting it on p. 598 would reverse it.
    const short = withProblem.map((division) =>
      division.id === notas.id ? { ...division, endPage: 595 } : division
    );
    const problem = rowProblems(short).get(notas.id)!;
    expect(problem.code === "overlap" && problem.fix).toEqual({ kind: "skip" });
    const fixed = fixProblem(short, problem);
    expect(blockingProblems(fixed)).toEqual([]);
    expect(isSkipped(fixed, byTitle(fixed, "Notas à 2ª edição"))).toBe(true);
    expect(() => parses(fixed)).not.toThrow();
  });

  it("joins only rows of the same role (review r3 B4)", () => {
    // "Introdução" is a source; "Método" is a source too: they join. A source never joins a heading.
    expect(mergeTarget(paper, "p-Método")?.id).toBe("p-Introdução");
    const headed = paper.map((division) =>
      division.id === "p-Método" ? { ...division, isProcessable: false } : division
    );
    expect(roleOf(headed, byTitle(headed, "Método"))).toBe("heading");
    expect(mergeTarget(headed, "p-Método")).toBeNull();
    expect(mergeTarget(headed, "p-Resultados")).toBeNull();
  });
});

describe("a rename that changes nothing (review r4 A4)", () => {
  it("returns the same list, so the editor makes no undo step", () => {
    const row = divisions[1]!;
    expect(rename(divisions, row.id, row.title)).toBe(divisions);
    expect(rename(divisions, row.id, `  ${row.title} `)).toBe(divisions);
    expect(rename(divisions, row.id, "   ")).toBe(divisions);
    expect(rename(divisions, row.id, "Outro")).not.toBe(divisions);
  });
});

describe("frame 3b as the model reaches it (review r3 C5)", () => {
  const withProblem = sertoesWithProblem.divisions.map(toCandidate);
  const pair = byTitle(withProblem, "Capítulos IV e V");
  const boundary = sertoesWithProblem.boundaries[0]!;

  it("numbers a split pair's halves IV and V, and keeps the overlap blocking until it is fixed", () => {
    const split = splitAt(withProblem, pair.id, boundary, "00000000-0000-4000-8000-0000000000fe");
    const numbers = ordinals(split.divisions);
    expect(numbers.get(pair.id)).toBe("IV");
    expect(numbers.get(split.newId)).toBe("V");
    // The overlap is still there: its row and the blocked import with it.
    expect(rowProblems(split.divisions).size).toBe(1);
    const problem = [...rowProblems(split.divisions).values()][0]!;
    const fixed = fixProblem(split.divisions, problem);
    expect(blockingProblems(fixed)).toEqual([]);
    expect(byTitle(fixed, "Notas à 2ª edição").startPage).toBe(598);
    expect(importedCount(fixed)).toBe(11);
  });
});

const plan = planOfMode("secondBrain");
/** What the editor sends to `saveStructure` and `confirmStructure`, parsed by both IPC schemas. */
function parses(list: readonly Division[]) {
  const structureId = "00000000-0000-4000-8000-000000000001";
  structureSaveInputSchema.parse({ structureId, divisions: list });
  structureConfirmInputSchema.parse({ structureId, divisions: list, plan });
}

/** Every single action the editor offers on a list, as the editor would call it. */
function everyAction(
  list: Division[],
  boundaries: Parameters<typeof boundariesInside>[0]
): Array<[string, Division[]]> {
  const results: Array<[string, Division[]]> = [];
  for (const division of list) {
    const name = division.title;
    results.push([`rename ${name}`, rename(list, division.id, `${name} (2)`)]);
    if (canSkip(list, division)) {
      results.push([`skip ${name}`, setSkipped(list, division.id, true)]);
      results.push([`include ${name}`, setSkipped(list, division.id, false)]);
    }
    results.push([`up ${name}`, move(list, division.id, -1)]);
    results.push([`down ${name}`, move(list, division.id, 1)]);
    results.push([`merge ${name}`, mergeWithPrevious(list, division.id)]);
    for (const boundary of boundariesInside(boundaries, division))
      results.push([
        `split ${name} at ${boundary.offset}`,
        splitAt(list, division.id, boundary, "00000000-0000-4000-8000-0000000000ff").divisions
      ]);
  }
  for (const level of new Set(list.map((division) => division.level)))
    results.push([`cut-off ${level}`, applyCutoff(list, level)]);
  for (const problem of rowProblems(list).values())
    results.push([`fix ${problem.id}`, fixProblem(list, problem)]);
  return results;
}

// Every pair of actions, each parsed by two Zod schemas: 0.1 to 0.4 s a fixture alone, and over 12
// times that on a machine under load (the default five seconds failed all four fixtures at load
// 100). The pairs are the property's coverage, so the work stays and the limit is explicit.
describe(
  "every structure the editor can send parses with the save and confirm schemas (review r3 A3, r4 A6)",
  { timeout: 30_000 },
  () => {
    const withProblem = sertoesWithProblem.divisions.map(toCandidate);
    const notas = byTitle(withProblem, "Notas à 2ª edição");
    const fixtures: Array<[string, Division[], Parameters<typeof boundariesInside>[0]]> = [
      ["Os sertões", divisions, sertoesStructure],
      ["the overlap", withProblem, sertoesWithProblem],
      [
        "the overlap ending early",
        withProblem.map((division) =>
          division.id === notas.id ? { ...division, endPage: 595 } : division
        ),
        sertoesWithProblem
      ],
      ["the missing parent", sertoesMissingParent.divisions.map(toCandidate), sertoesMissingParent],
      [
        "a paper",
        // The ids as main makes them (ASCII): the fixture's readable ids carry accents.
        paper.map((division) => ({
          ...division,
          id: `paper-${division.position}`,
          parentId: division.parentId
            ? `paper-${paper.findIndex((item) => item.id === division.parentId)}`
            : null
        })),
        { boundaries: [] }
      ]
    ];

    it.each(fixtures)("%s, after every action and every pair of actions", (_, list, boundaries) => {
      expect(() => parses(list)).not.toThrow();
      for (const [action, next] of everyAction(list, boundaries)) {
        expect(() => parses(next), action).not.toThrow();
        for (const [second, after] of everyAction(next, boundaries))
          expect(() => parses(after), `${action}, then ${second}`).not.toThrow();
      }
    });
  }
);

describe("notes kept for later, chapter by chapter", () => {
  const intro = paper[0]!;
  const method = paper[1]!;
  const sample = paper[2]!;

  it("keeps one unit's notes for later and asks for them again, the same list when nothing changes", () => {
    const kept = setNotesLater(paper, method.id, true);
    expect(notesLaterCount(kept)).toBe(1);
    expect(isNotesLater(byTitle(kept, "Método"))).toBe(true);
    expect(setNotesLater(kept, method.id, true)).toBe(kept);
    const back = setNotesLater(kept, method.id, false);
    expect(notesLaterCount(back)).toBe(0);
    expect(back.map((division) => division.metadata)).toEqual(
      paper.map((division) => division.metadata)
    );
    // The same sources are made either way: the choice is about the notes, not the import.
    expect(madeByMain(kept)).toBe(madeByMain(paper));
    expect(importedCount(kept)).toBe(importedCount(paper));
  });

  it("gives the choice to units only: text inside a chapter and a skipped row carry none", () => {
    expect(setNotesLater(paper, sample.id, true)).toBe(paper);
    const skipped = setSkipped(paper, intro.id, true);
    expect(setNotesLater(skipped, intro.id, true)).toBe(skipped);
    // A unit kept for later and then skipped makes no source, so it counts as neither.
    const keptThenSkipped = setSkipped(setNotesLater(paper, intro.id, true), intro.id, true);
    expect(notesLaterCount(keptThenSkipped)).toBe(0);
  });

  it("keeps every unit for later at once, and asks for all of them again", () => {
    const all = setAllNotesLater(paper, true);
    expect(notesLaterCount(all)).toBe(importedCount(paper));
    expect(setAllNotesLater(all, true)).toBe(all);
    expect(notesLaterCount(setAllNotesLater(all, false))).toBe(0);
    expect(setAllNotesLater(paper, false)).toBe(paper);
  });

  it("travels through the confirm and the save contracts", () => {
    const kept = setNotesLater(divisions, byTitle(divisions, "Preliminares").id, true);
    const input = { structureId: "00000000-0000-4000-8000-000000000302", divisions: kept };
    const saved = structureSaveInputSchema.parse(input);
    expect(saved.divisions.filter(isNotesLater)).toHaveLength(1);
    const confirmed = structureConfirmInputSchema.parse({
      ...input,
      plan: planOfMode("secondBrain")
    });
    expect(confirmed.divisions.filter(isNotesLater)).toHaveLength(1);
  });

  it("counts for the cost line only the text of the units read now", () => {
    const markdown = "x".repeat(400);
    expect(notesNowText(markdown, paper)).toHaveLength(100 + 200 + 100 + 2 * 2);
    const kept = setNotesLater(paper, method.id, true);
    expect(notesNowText(markdown, kept)).toHaveLength(100 + 100 + 2);
    expect(notesNowText(markdown, setAllNotesLater(paper, true))).toBe("");
    const unknown = paper.map((division) =>
      division.id === intro.id ? { ...division, markdownStart: undefined } : division
    ) as Division[];
    expect(notesNowText(markdown, unknown)).toBeNull();
  });
});
