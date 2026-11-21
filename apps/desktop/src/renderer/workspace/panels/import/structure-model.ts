import {
  validateDivisionTree,
  type DocumentDivisionCandidate,
  type DocumentDivisionKind
} from "@app/domain";

import type { DocumentStructureView } from "../../../../shared/ipc";

/**
 * The structure editor as data (frames 3a and 3b): the rows the tree shows, the edits a row takes
 * (rename, split at a boundary, join with the one before, move, skip or include, the cut-off
 * level) and the problems that block the import. Each edit returns a new list with positions
 * renumbered; the editor keeps the history for undo and redo.
 */

export type Division = DocumentDivisionCandidate;

/** A division without the ids of the children an earlier confirm made (a stored structure's view). */
export function toCandidate(division: Division): Division {
  return Object.fromEntries(
    Object.entries(division).filter(
      ([key]) => key !== "childSourceItemId" && key !== "childDocumentId"
    )
  ) as Division;
}

const renumber = (divisions: Division[]): Division[] =>
  divisions.map((division, index) => ({ ...division, position: index }));

export const isSkipped = (division: Division): boolean =>
  division.reviewStatus === "rejected" || !division.isProcessable;

/** The sources an import makes: every division that is not skipped and not a part heading. */
export function importedCount(divisions: readonly Division[]): number {
  return divisions.filter((division) => !isSkipped(division) && division.kind !== "part").length;
}

export function skippedCount(divisions: readonly Division[]): number {
  return divisions.filter((division) => isSkipped(division)).length;
}

/** Low confidence is the only one shown (adjustment 6): below one half. */
export const lowConfidence = (division: Division): boolean => division.confidence < 0.5;

export interface StructureRow {
  division: Division;
  depth: number;
  /** A part with divisions under it: it folds and unfolds. */
  hasChildren: boolean;
  /** For a part: how many chapters it holds and its first and last page. */
  childCount: number;
}

/** The rows the tree shows: parts fold, their children hidden while folded. */
export function visibleRows(
  divisions: readonly Division[],
  folded: ReadonlySet<string>
): StructureRow[] {
  const childrenOf = new Map<string, Division[]>();
  for (const division of divisions) {
    if (division.parentId)
      childrenOf.set(division.parentId, [...(childrenOf.get(division.parentId) ?? []), division]);
  }
  const ids = new Set(divisions.map((division) => division.id));
  const rows: StructureRow[] = [];
  const hiddenUnder = new Set<string>();
  for (const division of divisions) {
    const parentHidden =
      division.parentId !== null &&
      (folded.has(division.parentId) || hiddenUnder.has(division.parentId));
    if (parentHidden) {
      hiddenUnder.add(division.id);
      continue;
    }
    let depth = 0;
    let parent = division.parentId;
    while (parent && ids.has(parent) && depth < 6) {
      depth += 1;
      parent = divisions.find((item) => item.id === parent)?.parentId ?? null;
    }
    const children = childrenOf.get(division.id) ?? [];
    rows.push({
      division,
      depth,
      hasChildren: children.length > 0,
      childCount: children.filter((child) => !isSkipped(child)).length
    });
  }
  return rows;
}

export function rename(divisions: Division[], id: string, title: string): Division[] {
  const trimmed = title.trim();
  if (!trimmed) return divisions;
  return divisions.map((division) =>
    division.id === id ? { ...division, title: trimmed, reviewStatus: "edited" } : division
  );
}

export function setSkipped(divisions: Division[], id: string, skipped: boolean): Division[] {
  return divisions.map((division) =>
    division.id === id
      ? {
          ...division,
          isProcessable: !skipped,
          reviewStatus: skipped ? ("rejected" as const) : ("accepted" as const)
        }
      : division
  );
}

/** Moves a row one place up or down among the whole list (⌘↑ / ⌘↓). */
export function move(divisions: Division[], id: string, offset: -1 | 1): Division[] {
  const index = divisions.findIndex((division) => division.id === id);
  const destination = index + offset;
  if (index < 0 || destination < 0 || destination >= divisions.length) return divisions;
  const next = [...divisions];
  [next[index], next[destination]] = [next[destination]!, next[index]!];
  return renumber(next);
}

/** "Unir ao anterior": the row's range is added to the one before it, which keeps its title. */
export function mergeWithPrevious(divisions: Division[], id: string): Division[] {
  const index = divisions.findIndex((division) => division.id === id);
  if (index <= 0) return divisions;
  const previous = divisions[index - 1]!;
  const selected = divisions[index]!;
  const merged: Division = {
    ...previous,
    endSelector: selected.endSelector,
    ...(selected.endPage === undefined ? {} : { endPage: selected.endPage }),
    ...(selected.markdownEnd === undefined ? {} : { markdownEnd: selected.markdownEnd }),
    evidence: [
      ...previous.evidence,
      { kind: "manual-merge", source: "user", score: 1, metadata: { mergedDivisionId: id } }
    ],
    reviewStatus: "edited"
  };
  return renumber([...divisions.slice(0, index - 1), merged, ...divisions.slice(index + 1)]);
}

/** The boundaries detected inside a row's range: where "Dividir" can cut. */
export function boundariesInside(
  structure: Pick<DocumentStructureView, "boundaries">,
  division: Division
): DocumentStructureView["boundaries"] {
  const { markdownStart, markdownEnd } = division;
  if (markdownStart === undefined || markdownEnd === undefined) return [];
  return structure.boundaries.filter(
    (boundary) => boundary.offset > markdownStart && boundary.offset < markdownEnd
  );
}

/**
 * "Dividir aqui": the row ends at the boundary and a new row starts there, titled by the
 * boundary's label (the person can rename it in place). Returns the list and the new row's id.
 */
export function splitAt(
  divisions: Division[],
  id: string,
  boundary: { offset: number; page?: number | undefined; label: string },
  newId: string
): { divisions: Division[]; newId: string } {
  const index = divisions.findIndex((division) => division.id === id);
  const selected = divisions[index];
  if (
    !selected ||
    selected.markdownStart === undefined ||
    selected.markdownEnd === undefined ||
    boundary.offset <= selected.markdownStart ||
    boundary.offset >= selected.markdownEnd
  )
    return { divisions, newId: id };
  const first: Division = {
    ...selected,
    markdownEnd: boundary.offset,
    endSelector: { ...selected.endSelector, offset: boundary.offset },
    ...(boundary.page !== undefined && selected.startPage !== undefined
      ? { endPage: Math.max(selected.startPage, boundary.page) }
      : {}),
    reviewStatus: "edited"
  };
  const second: Division = {
    ...selected,
    id: newId,
    title: boundary.label.trim() || selected.title,
    markdownStart: boundary.offset,
    startSelector: { ...selected.startSelector, offset: boundary.offset },
    ...(boundary.page !== undefined ? { startPage: boundary.page } : {}),
    evidence: [
      ...selected.evidence,
      { kind: "manual-split", source: "user", score: 1, metadata: {} }
    ],
    reviewStatus: "edited"
  };
  return {
    divisions: renumber([
      ...divisions.slice(0, index),
      first,
      second,
      ...divisions.slice(index + 1)
    ]),
    newId
  };
}

/** "Uma fonte por …": every division at or above the level is imported, the deeper ones skipped. */
export function applyCutoff(divisions: Division[], level: number): Division[] {
  return divisions.map((division) => {
    const included = division.level <= level;
    return {
      ...division,
      isProcessable: included,
      reviewStatus: included
        ? division.reviewStatus === "rejected"
          ? "accepted"
          : division.reviewStatus
        : "rejected"
    };
  });
}

/** The levels the cut-off offers, each named by the kind most of its divisions are. */
export function cutoffLevels(
  divisions: readonly Division[]
): Array<{ level: number; kind: DocumentDivisionKind }> {
  const levels = [...new Set(divisions.map((division) => division.level))].sort((a, b) => a - b);
  return levels.map((level) => {
    const counts = new Map<DocumentDivisionKind, number>();
    for (const division of divisions)
      if (division.level === level) counts.set(division.kind, (counts.get(division.kind) ?? 0) + 1);
    const kind = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "chapter";
    return { level, kind };
  });
}

/** The deepest level still imported (what "Uma fonte por" shows). */
export function currentCutoff(divisions: readonly Division[]): number {
  return Math.max(
    0,
    ...divisions.filter((division) => !isSkipped(division)).map((division) => division.level)
  );
}

/** The problems that block an import (an empty range does not: the root keeps that text). */
export function blockingProblems(divisions: readonly Division[]) {
  return validateDivisionTree([...divisions]).filter((issue) => issue.code !== "empty_range");
}

/** The ids of rows a blocking problem names. */
export function problemRowIds(divisions: readonly Division[]): Set<string> {
  return new Set(blockingProblems(divisions).flatMap((issue) => issue.divisionIds));
}

/** A page range as the row prints it ("11–24", "58"), or null when the division has no pages. */
export function pageRange(division: Division): string | null {
  if (division.startPage === undefined) return null;
  if (division.endPage === undefined || division.endPage === division.startPage)
    return String(division.startPage);
  return `${division.startPage}–${division.endPage}`;
}
