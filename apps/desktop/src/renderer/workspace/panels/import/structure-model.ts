import {
  divisionNotesLater,
  validateDivisionTree,
  withDivisionNotesLater,
  type DocumentDivisionCandidate,
  type DocumentDivisionKind
} from "@app/domain";

import type { DocumentStructureView } from "../../../../shared/ipc";

/**
 * The structure editor as data (frames 3a and 3b): the rows the tree shows, the edits a row takes
 * (rename, split at a boundary, join with the one before, move, skip or include, the cut-off
 * level, the fix a problem proposes) and the problems that block the import. Each edit returns a
 * new list with positions renumbered; the editor keeps the history for undo and redo.
 *
 * The detector's shape (packages/conversion/src/structure-detection.ts): every division, parts
 * included, carries the text range that spans its children, and a parent (a part, a section's
 * chapter in a paper) is `isProcessable: false`. Main makes one source of every processable,
 * non-rejected division whatever its kind (hierarchicalIngestionRepository), so a parent is a
 * heading, never "pulado", and the count is exactly what main creates.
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

/** Whether main makes a source of this division. */
export const isImported = (division: Division): boolean =>
  division.isProcessable && division.reviewStatus !== "rejected";

export const hasChildren = (divisions: readonly Division[], division: Division): boolean =>
  divisions.some((item) => item.parentId === division.id);

function ancestors(divisions: readonly Division[], division: Division): Division[] {
  const byId = new Map(divisions.map((item) => [item.id, item]));
  const found: Division[] = [];
  let parent = division.parentId ? byId.get(division.parentId) : undefined;
  while (parent && found.length < 16 && !found.includes(parent)) {
    found.push(parent);
    parent = parent.parentId ? byId.get(parent.parentId) : undefined;
  }
  return found;
}

function descendants(divisions: readonly Division[], division: Division): Division[] {
  const found: Division[] = [];
  const queue = [division.id];
  while (queue.length > 0 && found.length < divisions.length) {
    const id = queue.shift()!;
    for (const item of divisions)
      if (item.parentId === id && !found.includes(item)) {
        found.push(item);
        queue.push(item.id);
      }
  }
  return found;
}

/**
 * What a row is: a source main makes ("unit"), a heading over its children ("heading"), text that
 * goes with an imported parent ("inside": a section in a chapter), or left out ("skipped").
 */
export type RowRole = "unit" | "heading" | "inside" | "skipped";

export function roleOf(divisions: readonly Division[], division: Division): RowRole {
  if (isImported(division)) return "unit";
  if (division.reviewStatus === "rejected") return "skipped";
  if (hasChildren(divisions, division)) return "heading";
  if (ancestors(divisions, division).some(isImported)) return "inside";
  return "skipped";
}

export const isSkipped = (divisions: readonly Division[], division: Division): boolean =>
  roleOf(divisions, division) === "skipped";

/** The sources an import makes: every processable, non-rejected division of any kind. */
export function importedCount(divisions: readonly Division[]): number {
  return divisions.filter(isImported).length;
}

export function skippedCount(divisions: readonly Division[]): number {
  return divisions.filter((division) => isSkipped(divisions, division)).length;
}

/** Low confidence is the only one shown (adjustment 6): below one half. */
export const lowConfidence = (division: Division): boolean => division.confidence < 0.5;

export interface StructureRow {
  division: Division;
  depth: number;
  role: RowRole;
  /** A row with divisions under it: it folds and unfolds. */
  hasChildren: boolean;
  /** For a parent: how many of its children are imported. */
  childCount: number;
}

/** The rows the tree shows: parents fold, their children hidden while folded. */
export function visibleRows(
  divisions: readonly Division[],
  folded: ReadonlySet<string>
): StructureRow[] {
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
    const lineage = ancestors(divisions, division).filter((item) => ids.has(item.id));
    const children = divisions.filter((item) => item.parentId === division.id);
    rows.push({
      division,
      depth: Math.min(lineage.length, 6),
      role: roleOf(divisions, division),
      hasChildren: children.length > 0,
      childCount: children.filter(isImported).length
    });
  }
  return rows;
}

/**
 * The parents folded when the editor opens (3a): every parent that holds neither the chosen row
 * nor a row with a problem, so the problem is on screen with its fix.
 */
export function initialFolded(
  divisions: readonly Division[],
  keepOpen: readonly string[]
): Set<string> {
  const open = new Set<string>();
  for (const id of keepOpen) {
    const division = divisions.find((item) => item.id === id);
    if (division) for (const parent of ancestors(divisions, division)) open.add(parent.id);
  }
  return new Set(
    divisions
      .filter((division) => hasChildren(divisions, division) && !open.has(division.id))
      .map((division) => division.id)
  );
}

/** The parents to unfold so a row shows. */
export function ancestorIds(divisions: readonly Division[], id: string): string[] {
  const division = divisions.find((item) => item.id === id);
  return division ? ancestors(divisions, division).map((item) => item.id) : [];
}

export function rename(divisions: Division[], id: string, title: string): Division[] {
  const trimmed = title.trim();
  // An empty title, or the same one, changes nothing: the same list, so no undo step is made.
  if (!trimmed || divisions.find((division) => division.id === id)?.title === trimmed)
    return divisions;
  return divisions.map((division) =>
    division.id === id ? { ...division, title: trimmed, reviewStatus: "edited" } : division
  );
}

/** "Pular" and "Incluir" act on a row that is not a heading (a heading's children are its own). */
export const canSkip = (divisions: readonly Division[], division: Division): boolean =>
  roleOf(divisions, division) !== "heading";

/**
 * Skips a row, or includes it again. An included row is processable only when no imported row
 * above or below holds its text, so including never makes an overlap.
 */
export function setSkipped(divisions: Division[], id: string, skipped: boolean): Division[] {
  const target = divisions.find((division) => division.id === id);
  if (!target || !canSkip(divisions, target)) return divisions;
  const holds =
    ancestors(divisions, target).some(isImported) ||
    descendants(divisions, target).some(isImported);
  return divisions.map((division) =>
    division.id === id
      ? {
          ...division,
          isProcessable: skipped ? false : !holds,
          reviewStatus: skipped ? ("rejected" as const) : ("accepted" as const)
        }
      : division
  );
}

/**
 * A unit whose notes wait ("notas depois"): its source is made and indexed for search like the
 * others, and no writing model reads it (no atomic notes, no relations) until the person asks for
 * its notes on that source's page. Only a unit carries the choice: a skipped row makes no source,
 * and a heading's children answer for themselves.
 */
export const isNotesLater = (division: Division): boolean =>
  isImported(division) && divisionNotesLater(division);

export function notesLaterCount(divisions: readonly Division[]): number {
  return divisions.filter(isNotesLater).length;
}

/** Keeps a unit's notes for later, or asks for them now. The same list when nothing changes. */
export function setNotesLater(divisions: Division[], id: string, later: boolean): Division[] {
  const target = divisions.find((division) => division.id === id);
  if (!target || !isImported(target) || divisionNotesLater(target) === later) return divisions;
  return divisions.map((division) =>
    division.id === id ? withDivisionNotesLater(division, later) : division
  );
}

/** Every unit at once ("Todos depois", "Todos agora"). The same list when nothing changes. */
export function setAllNotesLater(divisions: Division[], later: boolean): Division[] {
  if (!divisions.some((division) => isImported(division) && divisionNotesLater(division) !== later))
    return divisions;
  return divisions.map((division) =>
    isImported(division) ? withDivisionNotesLater(division, later) : division
  );
}

/**
 * The text of the units whose notes are asked for now, for the cost line: what the AI reads of this
 * import. Null when a unit's range is not known, so the line keeps the file's own size.
 */
export function notesNowText(markdown: string, divisions: readonly Division[]): string | null {
  const parts: string[] = [];
  for (const division of divisions) {
    if (!isImported(division) || divisionNotesLater(division)) continue;
    if (division.markdownStart === undefined || division.markdownEnd === undefined) return null;
    parts.push(markdown.slice(division.markdownStart, division.markdownEnd));
  }
  return parts.join("\n\n");
}

/** A row and the rows under it, as one block of the list (the detector lists them together). */
function blockOf(divisions: readonly Division[], index: number): [number, number] {
  const division = divisions[index]!;
  const inside = new Set(descendants(divisions, division).map((item) => item.id));
  let end = index + 1;
  while (end < divisions.length && inside.has(divisions[end]!.id)) end += 1;
  return [index, end];
}

/** Moves a row (with its children) one place among its siblings (⌘↑ / ⌘↓). */
export function move(divisions: Division[], id: string, offset: -1 | 1): Division[] {
  const index = divisions.findIndex((division) => division.id === id);
  if (index < 0) return divisions;
  const parentId = divisions[index]!.parentId;
  const siblings = divisions
    .map((division, at) => ({ division, at }))
    .filter((item) => item.division.parentId === parentId);
  const place = siblings.findIndex((item) => item.at === index);
  const other = siblings[place + offset];
  if (!other) return divisions;
  const [first, second] = offset === -1 ? [other.at, index] : [index, other.at];
  const [aStart, aEnd] = blockOf(divisions, first);
  const [bStart, bEnd] = blockOf(divisions, second);
  if (aEnd > bStart) return divisions;
  return renumber([
    ...divisions.slice(0, aStart),
    ...divisions.slice(bStart, bEnd),
    ...divisions.slice(aEnd, bStart),
    ...divisions.slice(aStart, aEnd),
    ...divisions.slice(bEnd)
  ]);
}

/**
 * The row "Unir ao anterior" joins: the nearest sibling before it that is not skipped, when it has
 * the same role (a source with a source, a heading with a heading) and the text between them runs
 * on without a gap (skipped rows in between are taken in). Null when there is none, so the action
 * is off and says why.
 */
export function mergeTarget(divisions: readonly Division[], id: string): Division | null {
  const index = divisions.findIndex((division) => division.id === id);
  const selected = divisions[index];
  if (!selected) return null;
  const before = divisions
    .slice(0, index)
    .filter((division) => division.parentId === selected.parentId)
    .reverse();
  const between: Division[] = [];
  for (const candidate of before) {
    if (isSkipped(divisions, candidate)) {
      between.unshift(candidate);
      continue;
    }
    if (roleOf(divisions, candidate) !== roleOf(divisions, selected)) return null;
    let cursor = candidate.markdownEnd;
    for (const row of [...between, selected]) {
      if (cursor !== undefined && row.markdownStart !== undefined && row.markdownStart !== cursor)
        return null;
      cursor = row.markdownEnd ?? cursor;
    }
    return candidate;
  }
  return null;
}

/** "Unir ao anterior": the row's range is added to the target, which keeps its title. */
export function mergeWithPrevious(divisions: Division[], id: string): Division[] {
  const target = mergeTarget(divisions, id);
  const selected = divisions.find((division) => division.id === id);
  if (!target || !selected) return divisions;
  const merged: Division = {
    ...target,
    endSelector: selected.endSelector,
    ...(selected.endPage === undefined
      ? {}
      : { endPage: Math.max(selected.endPage, target.startPage ?? selected.endPage) }),
    ...(selected.markdownEnd === undefined ? {} : { markdownEnd: selected.markdownEnd }),
    evidence: [
      ...target.evidence,
      { kind: "manual-merge", source: "user", score: 1, metadata: { mergedDivisionId: id } }
    ],
    reviewStatus: "edited"
  };
  return renumber(
    divisions
      .filter((division) => division.id !== id)
      .map((division) =>
        division.id === target.id
          ? merged
          : division.parentId === id
            ? { ...division, parentId: target.id }
            : division
      )
  );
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
  // The boundary's page, kept inside the row's own pages so neither half has a reversed range.
  const page =
    boundary.page === undefined
      ? undefined
      : Math.min(
          Math.max(boundary.page, selected.startPage ?? boundary.page),
          selected.endPage ?? boundary.page
        );
  const first: Division = {
    ...selected,
    markdownEnd: boundary.offset,
    endSelector: { ...selected.endSelector, offset: boundary.offset },
    ...(page !== undefined && selected.startPage !== undefined
      ? { endPage: Math.max(selected.startPage, page - 1) }
      : {}),
    // The person placed this boundary: neither side is a guess any more.
    confidence: 1,
    reviewStatus: "edited"
  };
  const second: Division = {
    ...selected,
    id: newId,
    title: boundary.label.trim() || selected.title,
    markdownStart: boundary.offset,
    startSelector: { ...selected.startSelector, offset: boundary.offset },
    ...(page !== undefined ? { startPage: page } : {}),
    evidence: [
      ...selected.evidence,
      { kind: "manual-split", source: "user", score: 1, metadata: {} }
    ],
    confidence: 1,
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

/**
 * "Uma fonte por …": the divisions at the level are imported, and so is a shallower division with
 * nothing under it; a shallower parent stays a heading and a deeper division goes with its
 * imported parent. A row the person skipped stays skipped.
 */
export function applyCutoff(divisions: Division[], level: number): Division[] {
  return divisions.map((division) => {
    const included =
      division.level === level || (division.level < level && !hasChildren(divisions, division));
    return { ...division, isProcessable: included };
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

/** The deepest level imported (what "Uma fonte por" shows). */
export function currentCutoff(divisions: readonly Division[]): number {
  return Math.max(0, ...divisions.filter(isImported).map((division) => division.level));
}

/** One row's blocking problem, with what it names and the fix it proposes. */
export type RowProblem =
  | {
      code: "overlap";
      id: string;
      /** The row whose text this one starts in: the outermost one still holding the start. */
      inside: Division;
      /**
       * The fix: start the row right after `inside`, or, when that leaves no text or no valid page
       * range (the row ends before the page after `inside`), skip the row (its text stays in
       * `inside`). Never a range the IPC schema refuses.
       */
      fix: { kind: "start"; markdownStart: number; startPage?: number } | { kind: "skip" };
    }
  | { code: "missing_parent" | "cycle"; id: string }
  | { code: "duplicate_position"; id: string };

/** The problems that block an import (an empty range does not: the root keeps that text). */
export function blockingProblems(divisions: readonly Division[]) {
  return validateDivisionTree([...divisions]).filter((issue) => issue.code !== "empty_range");
}

/** Each blocking problem on the one row that carries it (the later row of an overlap). */
export function rowProblems(divisions: readonly Division[]): Map<string, RowProblem> {
  const byId = new Map(divisions.map((division) => [division.id, division]));
  const found = new Map<string, RowProblem>();
  for (const issue of blockingProblems(divisions)) {
    if (issue.code === "overlap") {
      const [previousId, currentId] = issue.divisionIds;
      const previous = previousId ? byId.get(previousId) : undefined;
      const current = currentId ? byId.get(currentId) : undefined;
      if (!previous || !current || found.has(current.id)) continue;
      const own = new Set(ancestors(divisions, current).map((item) => item.id));
      const start = current.markdownStart ?? 0;
      const holding = [previous, ...ancestors(divisions, previous)].filter(
        (item) =>
          !own.has(item.id) &&
          item.markdownStart !== undefined &&
          item.markdownEnd !== undefined &&
          item.markdownStart <= start &&
          start < item.markdownEnd
      );
      const inside = holding.at(-1) ?? previous;
      const fixStart = Math.max(inside.markdownEnd ?? 0, previous.markdownEnd ?? 0);
      const startPage = inside.endPage !== undefined ? inside.endPage + 1 : undefined;
      const textLeft = current.markdownEnd !== undefined && fixStart < current.markdownEnd;
      const pagesValid =
        startPage === undefined || current.endPage === undefined || startPage <= current.endPage;
      const fix: Extract<RowProblem, { code: "overlap" }>["fix"] =
        textLeft && pagesValid
          ? {
              kind: "start",
              markdownStart: fixStart,
              ...(startPage !== undefined ? { startPage } : {})
            }
          : { kind: "skip" };
      found.set(current.id, { code: "overlap", id: current.id, inside, fix });
    } else if (issue.code === "missing_parent" || issue.code === "cycle") {
      const id = issue.divisionIds[0];
      if (id && !found.has(id)) found.set(id, { code: issue.code, id });
    } else if (issue.code === "duplicate_position") {
      const id = issue.divisionIds[1];
      if (id && !found.has(id)) found.set(id, { code: "duplicate_position", id });
    }
  }
  return found;
}

/** Applies the fix a row's problem proposes ("Começar na p. 598", "Mover para o nível principal"). */
export function fixProblem(divisions: Division[], problem: RowProblem): Division[] {
  if (problem.code === "duplicate_position") return renumber(divisions);
  if (problem.code === "overlap" && problem.fix.kind === "skip")
    return divisions.map((division) =>
      division.id === problem.id
        ? { ...division, isProcessable: false, reviewStatus: "rejected" as const }
        : division
    );
  const fix = problem.code === "overlap" && problem.fix.kind === "start" ? problem.fix : null;
  return divisions.map((division) => {
    if (division.id !== problem.id) return division;
    if (fix)
      return {
        ...division,
        markdownStart: fix.markdownStart,
        startSelector: { ...division.startSelector, offset: fix.markdownStart },
        ...(fix.startPage !== undefined ? { startPage: fix.startPage } : {}),
        reviewStatus: "edited"
      };
    return { ...division, parentId: null, level: 0, reviewStatus: "edited" };
  });
}

const romanSteps: ReadonlyArray<[number, string]> = [
  [1000, "M"],
  [900, "CM"],
  [500, "D"],
  [400, "CD"],
  [100, "C"],
  [90, "XC"],
  [50, "L"],
  [40, "XL"],
  [10, "X"],
  [9, "IX"],
  [5, "V"],
  [4, "IV"],
  [1, "I"]
];

export function roman(value: number): string {
  let rest = Math.max(0, Math.floor(value));
  let text = "";
  for (const [step, letters] of romanSteps)
    while (rest >= step) {
      text += letters;
      rest -= step;
    }
  return text;
}

function fromRoman(text: string): number {
  let total = 0;
  let rest = text.toUpperCase();
  for (const [step, letters] of romanSteps)
    while (rest.startsWith(letters)) {
      total += step;
      rest = rest.slice(letters.length);
    }
  return rest ? 0 : total;
}

const numberedKinds: ReadonlySet<DocumentDivisionKind> = new Set([
  "chapter",
  "article",
  "section",
  "subsection",
  "appendix"
]);

/**
 * The ordinal column of 3a: chapters counted in roman numerals within their parent ("I", "II"),
 * a row titled with two numerals spanning both ("Capítulos IV e V" → "IV–V"), "—" for a skipped
 * row or a front or back division, nothing for a heading or a row inside an imported one.
 */
export function ordinals(divisions: readonly Division[]): Map<string, string> {
  const counters = new Map<string, number>();
  const found = new Map<string, string>();
  for (const division of divisions) {
    const role = roleOf(divisions, division);
    if (role === "heading" || role === "inside") continue;
    if (role === "skipped" || !numberedKinds.has(division.kind)) {
      found.set(division.id, "—");
      continue;
    }
    const group = division.parentId ?? "root";
    const count = (counters.get(group) ?? 0) + 1;
    // A row split by the person counts once, even when its title still names a pair (3b: the
    // halves of "Capítulos IV e V" are IV and V).
    const split = divisions.some(
      (other) =>
        other.parentId === division.parentId &&
        other.markdownStart !== undefined &&
        other.markdownStart === division.markdownEnd &&
        other.evidence.some((item) => item.kind === "manual-split")
    );
    const pair = split
      ? null
      : /\b([IVXLC]+)\s+(?:e|and|y|et|a|to|-|–)\s+([IVXLC]+)\b/.exec(division.title);
    const last = pair ? fromRoman(pair[2]!) : 0;
    if (pair && fromRoman(pair[1]!) === count && last > count) {
      found.set(division.id, `${pair[1]}–${pair[2]}`);
      counters.set(group, last);
    } else {
      found.set(division.id, roman(count));
      counters.set(group, count);
    }
  }
  return found;
}

/** A page range as the row prints it ("11–24", "58"), or null when the division has no pages. */
export function pageRange(division: Division): string | null {
  if (division.startPage === undefined) return null;
  if (division.endPage === undefined || division.endPage === division.startPage)
    return String(division.startPage);
  return `${division.startPage}–${division.endPage}`;
}
