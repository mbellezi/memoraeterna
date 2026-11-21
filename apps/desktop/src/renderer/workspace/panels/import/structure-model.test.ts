import { describe, expect, it } from "vitest";

import { sertoesStructure, sertoesWithProblem } from "./screen-fixtures";
import {
  applyCutoff,
  blockingProblems,
  boundariesInside,
  currentCutoff,
  importedCount,
  isSkipped,
  mergeWithPrevious,
  move,
  pageRange,
  problemRowIds,
  rename,
  setSkipped,
  skippedCount,
  splitAt,
  toCandidate,
  visibleRows
} from "./structure-model";

const divisions = sertoesStructure.divisions.map(toCandidate);
const byTitle = (list: typeof divisions, title: string) =>
  list.find((division) => division.title === title)!;
const terra = byTitle(divisions, "A terra");

describe("the structure editor's model", () => {
  it("counts what is imported and what is skipped (the figure starts skipped)", () => {
    expect(importedCount(divisions)).toBe(10);
    expect(skippedCount(divisions)).toBe(1);
    expect(isSkipped(byTitle(divisions, "Fig. 3 — Esboço geológico do sertão"))).toBe(true);
  });

  it("nests chapters under their part and hides them when the part folds", () => {
    const open = visibleRows(divisions, new Set());
    const part = open.find((row) => row.division.id === terra.id)!;
    expect(part.hasChildren).toBe(true);
    // Five children, the skipped figure not counted.
    expect(part.childCount).toBe(4);
    expect(open.find((row) => row.division.title === "Preliminares")!.depth).toBe(1);
    const folded = visibleRows(divisions, new Set([terra.id]));
    expect(folded.map((row) => row.division.title)).not.toContain("Preliminares");
    expect(folded).toHaveLength(open.length - 5);
  });

  it("moves a row one place and renumbers the positions (⌘↑ / ⌘↓)", () => {
    const capII = byTitle(divisions, "Capítulo II");
    const moved = move(divisions, capII.id, -1);
    expect(moved.map((division) => division.title).slice(2, 4)).toEqual([
      "Capítulo II",
      "Preliminares"
    ]);
    expect(moved.map((division) => division.position)).toEqual(moved.map((_, index) => index));
    expect(move(divisions, divisions[0]!.id, -1)).toBe(divisions);
  });

  it("skips and includes a row (Espaço) and renames one in place (↵)", () => {
    const capIII = byTitle(divisions, "Capítulo III");
    const skipped = setSkipped(divisions, capIII.id, true);
    expect(isSkipped(byTitle(skipped, "Capítulo III"))).toBe(true);
    expect(isSkipped(byTitle(setSkipped(skipped, capIII.id, false), "Capítulo III"))).toBe(false);
    const renamed = rename(divisions, capIII.id, "  III. O clima  ");
    expect(renamed.find((division) => division.id === capIII.id)!.title).toBe("III. O clima");
    expect(rename(divisions, capIII.id, "   ")).toBe(divisions);
  });

  it("merges a row into the one before it, which keeps its title and takes its end", () => {
    const capIII = byTitle(divisions, "Capítulo III");
    const merged = mergeWithPrevious(divisions, capIII.id);
    const capII = byTitle(merged, "Capítulo II");
    expect(merged).toHaveLength(divisions.length - 1);
    expect(capII.endPage).toBe(60);
    expect(capII.markdownEnd).toBe(capIII.markdownEnd);
  });

  it("splits the low-confidence pair at the boundary inside it ('Dividir aqui')", () => {
    const pair = byTitle(divisions, "Capítulos IV e V");
    const [boundary] = boundariesInside(sertoesStructure, pair);
    expect(boundary?.label).toBe("V. A seca");
    const result = splitAt(divisions, pair.id, boundary!, "00000000-0000-4000-8000-000000000777");
    const first = result.divisions.find((division) => division.id === pair.id)!;
    const second = result.divisions.find((division) => division.id === result.newId)!;
    expect(first.markdownEnd).toBe(boundary!.offset);
    expect(second.markdownStart).toBe(boundary!.offset);
    expect(second.title).toBe("V. A seca");
    expect(second.startPage).toBe(79);
    expect(pageRange(first)).toBe("61–79");
    expect(blockingProblems(result.divisions)).toEqual([]);
  });

  it("imports one source per level with the cut-off", () => {
    const parts = applyCutoff(divisions, 0);
    expect(currentCutoff(parts)).toBe(0);
    expect(isSkipped(byTitle(parts, "Preliminares"))).toBe(true);
    const chapters = applyCutoff(parts, 1);
    expect(currentCutoff(chapters)).toBe(1);
    expect(isSkipped(byTitle(chapters, "Preliminares"))).toBe(false);
  });

  it("blocks the import on a row whose parent is missing, and names that row", () => {
    const withProblem = sertoesWithProblem.divisions.map(toCandidate);
    expect(blockingProblems(divisions)).toEqual([]);
    expect(blockingProblems(withProblem).length).toBeGreaterThan(0);
    expect([...problemRowIds(withProblem)]).toContain(byTitle(withProblem, "Notas à 2ª edição").id);
  });

  it("drops the ids an earlier confirm stored on a division", () => {
    const stored = { ...divisions[0]!, childSourceItemId: "a", childDocumentId: "b" };
    expect(toCandidate(stored)).toEqual(divisions[0]);
  });
});
