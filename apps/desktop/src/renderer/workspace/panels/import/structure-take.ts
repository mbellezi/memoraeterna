import { blockingProblems, isImported, setSkipped, type Division } from "./structure-model";
import {
  normalTitle,
  positionOf,
  readingTakeEvidence,
  startOf,
  type DifferenceKind,
  type DifferencePoint,
  type ReadingKey
} from "./structure-reading";

/**
 * Taking the other reading's version at one point where the two differ (F7, per-difference
 * arbitration). The open tab stays the reading that is imported: a take is one edit of it, like a
 * split or a rename (it enters the tab's own history, so ⌘Z undoes it), and the other tab is never
 * touched. The divisions brought over come from the other reading as it stands now (its edits
 * included), under new ids, with their own evidence (never a take of that tab's own), plus one
 * `reading-take` evidence that says which reading they came from; the result passes the editor's
 * own validation, or nothing changes and the refusal names why.
 */

/** What the take does, in the open tab's terms (the word on its action). */
export type TakeVerb =
  "divide" | "join" | "retitle" | "start" | "skip" | "include" | "add" | "regroup";

export interface TakeOffer {
  verb: TakeVerb;
  kind: DifferenceKind;
  /** The reading the version comes from: the AI's, or the first one (automatic or current). */
  from: "ai" | "first";
  /** For "start": the page the other reading starts the unit on. */
  page?: number | undefined;
}

/** Why a take cannot be made, by what it would do. */
export type TakeRefusalReason =
  /** The unit brought or changed (`unit`) would hold part of a unit already here (`title`). */
  | "overlap"
  /** The part the unit (`unit`) sits in on the other reading (`title`) is not in this tab. */
  | "parent"
  /** A division (`unit`) would end up inside itself. */
  | "cycle"
  /** Two divisions would share one place in the list. */
  | "order"
  /** A division under the unit (`title`, under `unit`) would end before the unit's new start. */
  | "outside"
  /** The row (`unit`) is a part: its chapters are skipped or included, never the part itself. */
  | "heading"
  /** The point is no longer what it was (an edit changed it). */
  | "gone";

export interface TakeRefusal {
  reason: TakeRefusalReason;
  /** The unit the take brings or changes, as it is called. */
  unit?: string | undefined;
  /** The other division the reason names (the one in the way, the missing part). */
  title?: string | undefined;
}

export type TakeResult =
  { ok: true; divisions: Division[]; rows: string[] } | ({ ok: false } & TakeRefusal);

const refuse = (
  reason: TakeRefusalReason,
  names: { unit?: string | undefined; title?: string | undefined } = {}
): TakeResult => ({
  ok: false,
  reason,
  ...(names.unit !== undefined ? { unit: names.unit } : {}),
  ...(names.title !== undefined ? { title: names.title } : {})
});

const other = (key: ReadingKey): ReadingKey => (key === "auto" ? "ai" : "auto");

/** The verb a point offers in a tab; null for a point that mixes changes (nothing is guessed). */
function verbOf(point: DifferencePoint, key: ReadingKey): TakeVerb | null {
  const first = key === "auto";
  const ownRows = point.rows[key].length > 0;
  switch (point.kind) {
    case "split":
      return first ? "divide" : "join";
    case "join":
      return first ? "join" : "divide";
    case "retitled":
      return "retitle";
    case "otherStart":
      return "start";
    case "aiSkips":
      return first ? "skip" : "include";
    case "aiIncludes":
      return first ? "include" : "skip";
    case "left":
    case "added":
      // The tab that has the unit skips it like the other; the one without it adds the other's.
      return ownRows ? "skip" : "add";
    case "moved":
      return "regroup";
    default:
      return null;
  }
}

/** What taking the other reading's version at a point offers in the open tab (`key`). */
export function takeOffer(
  point: DifferencePoint,
  key: ReadingKey,
  otherDivisions: readonly Division[]
): TakeOffer | null {
  const verb = verbOf(point, key);
  if (!verb) return null;
  const from = key === "auto" ? "ai" : "first";
  if (verb !== "start") return { verb, kind: point.kind, from };
  const theirs = otherDivisions.find((division) => division.id === point.rows[other(key)][0]);
  return { verb, kind: point.kind, from, page: theirs?.startPage };
}

const renumber = (divisions: Division[]): Division[] =>
  divisions.map((division, index) => ({ ...division, position: index }));

function descendantsOf(divisions: readonly Division[], id: string): Division[] {
  const found: Division[] = [];
  const queue = [id];
  while (queue.length > 0 && found.length < divisions.length) {
    const parent = queue.shift()!;
    for (const item of divisions)
      if (item.parentId === parent && !found.includes(item)) {
        found.push(item);
        queue.push(item.id);
      }
  }
  return found;
}

/** A division and the ones under it, in list order. */
function subtree(divisions: readonly Division[], division: Division): Division[] {
  const inside = new Set(descendantsOf(divisions, division.id).map((item) => item.id));
  return [division, ...divisions.filter((item) => inside.has(item.id))];
}

/** Where a block ends in the list: the index after its last row. */
function blockEnd(divisions: readonly Division[], index: number): number {
  const inside = new Set(descendantsOf(divisions, divisions[index]!.id).map((item) => item.id));
  let end = index + 1;
  while (end < divisions.length && inside.has(divisions[end]!.id)) end += 1;
  return end;
}

/**
 * Puts a block (a division and the ones under it) in the list where the tree shows it: among its
 * siblings by where it starts, else right under its parent. The other rows keep their order (a
 * row the person moved stays where they put it).
 */
function insertBlock(divisions: Division[], block: Division[]): Division[] {
  const root = block[0]!;
  const siblings = divisions
    .map((division, at) => ({ division, at }))
    .filter((item) => item.division.parentId === root.parentId);
  const next = siblings.find((item) => positionOf(item.division) > positionOf(root));
  const at = next
    ? next.at
    : siblings.length > 0
      ? blockEnd(divisions, siblings[siblings.length - 1]!.at)
      : root.parentId
        ? divisions.findIndex((division) => division.id === root.parentId) + 1
        : divisions.length;
  return [...divisions.slice(0, at), ...block, ...divisions.slice(at)];
}

/** The division of `list` that is the same heading as `division` (same title, same start). */
function counterpart(list: readonly Division[], division: Division): Division | undefined {
  return (
    list.find(
      (item) => item.id === division.id && normalTitle(item.title) === normalTitle(division.title)
    ) ??
    list.find(
      (item) =>
        normalTitle(item.title) === normalTitle(division.title) &&
        startOf(item) === startOf(division)
    )
  );
}

/** The issues the editor blocks on, keyed by their code and the ids they name. */
const issueKeys = (divisions: readonly Division[]) =>
  new Set(
    blockingProblems(divisions).map((issue) => `${issue.code}:${issue.divisionIds.join("|")}`)
  );

/**
 * Refuses a result that adds a blocking problem the open tab did not have, saying which: the unit
 * that already holds the text, the part that is missing, the division that would hold itself.
 */
function checked(before: readonly Division[], after: Division[], rows: string[]): TakeResult {
  const had = issueKeys(before);
  const divisions = renumber(after);
  const titleOf = (id: string | undefined) =>
    divisions.find((division) => division.id === id)?.title;
  for (const issue of blockingProblems(divisions)) {
    if (had.has(`${issue.code}:${issue.divisionIds.join("|")}`)) continue;
    const [first, second] = issue.divisionIds;
    switch (issue.code) {
      case "overlap": {
        // The unit that was there: of the two, the one this take did not bring or change.
        const [unit, holder] = first && rows.includes(first) ? [first, second] : [second, first];
        return refuse("overlap", { unit: titleOf(unit), title: titleOf(holder) });
      }
      case "missing_parent":
        return refuse("parent", { unit: titleOf(first) });
      case "cycle":
        return refuse("cycle", { unit: titleOf(first) });
      default:
        return refuse("order");
    }
  }
  return { ok: true, divisions, rows };
}

/** A division's evidence without the takes of another tab (a copy never says it came twice). */
const withoutTakes = (division: Division): Division => ({
  ...division,
  evidence: division.evidence.filter((item) => item.kind !== readingTakeEvidence)
});

/**
 * Takes the other reading's version at one point into the open tab (`key`): `open` is that tab's
 * current divisions, `theirs` the other tab's current divisions, `point` the difference as both
 * stand now. `newId` makes the id of each brought division; `takeId` names this take in the
 * evidence it leaves (so the place line and the footer count the points taken, and a saved draft
 * still tells them apart). Never changes `theirs`.
 */
export function takePoint({
  open,
  theirs,
  point,
  key,
  newId,
  takeId
}: {
  open: readonly Division[];
  theirs: readonly Division[];
  point: DifferencePoint;
  key: ReadingKey;
  newId: () => string;
  takeId: string;
}): TakeResult {
  const verb = verbOf(point, key);
  if (!verb) return refuse("gone");
  const from = key === "auto" ? "ai" : "first";
  const mark = (division: Division, metadata: Record<string, unknown> = {}): Division => ({
    ...division,
    evidence: [
      ...division.evidence,
      { kind: readingTakeEvidence, source: from, score: 1, metadata: { take: takeId, ...metadata } }
    ]
  });
  const mine = point.rows[key].map((id) => open.find((division) => division.id === id));
  const yours = point.rows[other(key)].map((id) => theirs.find((division) => division.id === id));
  if (mine.some((division) => !division) || yours.some((division) => !division))
    return refuse("gone");
  const own = mine as Division[];
  const their = yours as Division[];
  const list = [...open];

  switch (verb) {
    case "retitle": {
      const [row, source] = [own[0], their[0]];
      if (!row || !source) return refuse("gone");
      const next = list.map((division) =>
        division.id === row.id
          ? mark(
              { ...division, title: source.title.trim(), reviewStatus: "edited" as const },
              { title: division.title }
            )
          : division
      );
      return checked(open, next, [row.id]);
    }
    case "start":
      return moveStart(open, own[0], their[0], mark);
    case "skip":
    case "include": {
      // Exactly the row's own "Pular" / "Incluir", plus the take's evidence: an overlap it makes
      // is the editor's own problem, with its line and its fix, never a refusal.
      const row = verb === "skip" ? own.find(isImported) : own[0];
      if (!row) return refuse("gone");
      const toggled = setSkipped(list, row.id, verb === "skip");
      if (toggled === list) return refuse("heading", { unit: row.title });
      const next = toggled.map((division) => (division.id === row.id ? mark(division) : division));
      return { ok: true, divisions: next, rows: [row.id] };
    }
    case "regroup":
      return regroup(open, theirs, own, their, mark, newId);
    default:
      return replace(open, theirs, own, their, mark, newId);
  }
}

/**
 * Another start: only the unit's start moves to where the other reading starts it (its id, its
 * title and what is under it stay as the person left them), and the unit before ends there. A
 * division under it that started with it starts with it again; one that would end before the new
 * start, or begin before it without moving, is named, and nothing changes.
 */
function moveStart(
  open: readonly Division[],
  row: Division | undefined,
  source: Division | undefined,
  mark: (division: Division) => Division
): TakeResult {
  if (!row || !source || source.markdownStart === undefined) return refuse("gone");
  const [oldStart, newStart] = [row.markdownStart, source.markdownStart];
  const under = descendantsOf(open, row.id);
  const left = under.find((item) => item.markdownEnd !== undefined && item.markdownEnd <= newStart);
  if (left) return refuse("outside", { unit: row.title, title: left.title });
  const withIt = new Set(
    oldStart !== undefined && newStart > oldStart
      ? under.filter((item) => item.markdownStart === oldStart).map((item) => item.id)
      : []
  );
  // One that does not move with it and begins before the new start would begin before its part.
  const early = under.find(
    (item) =>
      !withIt.has(item.id) && item.markdownStart !== undefined && item.markdownStart < newStart
  );
  if (early) return refuse("outside", { unit: row.title, title: early.title });
  const before =
    oldStart === undefined
      ? undefined
      : open.find(
          (item) => isImported(item) && item.id !== row.id && item.markdownEnd === oldStart
        );
  if (before && (before.markdownStart ?? 0) >= newStart)
    return refuse("overlap", { unit: row.title, title: before.title });
  const page =
    before && source.startPage !== undefined && before.startPage !== undefined
      ? Math.max(before.startPage, source.startPage - 1)
      : before?.endPage;
  const started = (item: Division): Division => ({
    ...item,
    markdownStart: newStart,
    startSelector: { ...item.startSelector, offset: newStart },
    ...(source.startPage !== undefined ? { startPage: source.startPage } : {})
  });
  const next = open.map((item) =>
    item.id === row.id
      ? mark(started(item))
      : withIt.has(item.id)
        ? started(item)
        : before && item.id === before.id
          ? {
              ...item,
              markdownEnd: newStart,
              endSelector: { ...item.endSelector, offset: newStart },
              ...(page !== undefined ? { endPage: page } : {})
            }
          : item
  );
  return checked(open, next, [row.id]);
}

/**
 * Split, join, a unit added: the open tab's units of the point (with what is under
 * them) go, the other reading's come in their place, under the same part. The text stays tiled:
 * the unit before ends where the brought ones start, the unit after starts where they end.
 */
function replace(
  open: readonly Division[],
  theirs: readonly Division[],
  own: Division[],
  their: Division[],
  mark: (division: Division) => Division,
  newId: () => string
): TakeResult {
  const units = own.filter(isImported).sort((a, b) => positionOf(a) - positionOf(b));
  const brought = their.filter(isImported).sort((a, b) => positionOf(a) - positionOf(b));
  if (brought.length === 0) return refuse("gone");
  const removed = new Set(units.flatMap((unit) => subtree(open, unit).map((item) => item.id)));
  let list = open.filter((division) => !removed.has(division.id));
  // Each brought unit's part: the same part in this tab, else the part the replaced unit was in.
  const parentFor = (division: Division): Division | null | { missing: string | undefined } => {
    if (division.parentId === null) return null;
    const up = theirs.find((item) => item.id === division.parentId);
    const same = up ? counterpart(list, up) : undefined;
    if (same) return same;
    const fallback = units[0]?.parentId
      ? list.find((item) => item.id === units[0]!.parentId)
      : null;
    return fallback ?? { missing: up?.title };
  };
  const rows: string[] = [];
  for (const unit of brought) {
    const parent = parentFor(unit);
    if (parent && "missing" in parent)
      return refuse("parent", { unit: unit.title, title: parent.missing });
    const block = subtree(theirs, unit);
    const ids = new Map(block.map((item) => [item.id, newId()]));
    const level = parent ? parent.level + 1 : (units[0]?.level ?? unit.level);
    const shift = level - unit.level;
    const copies = block.map((item) =>
      mark({
        ...withoutTakes(item),
        id: ids.get(item.id)!,
        parentId: item === unit ? (parent?.id ?? null) : (ids.get(item.parentId!) ?? null),
        level: item.level + shift
      })
    );
    rows.push(copies[0]!.id);
    list = insertBlock(list, copies);
  }
  // The text stays tiled around the point: the neighbours follow its new edges.
  const edge = (items: Division[], side: "start" | "end") =>
    side === "start"
      ? Math.min(...items.map((item) => item.markdownStart ?? Infinity))
      : Math.max(...items.map((item) => item.markdownEnd ?? -Infinity));
  if (units.length > 0) {
    const [oldStart, oldEnd] = [edge(units, "start"), edge(units, "end")];
    const [newStart, newEnd] = [edge(brought, "start"), edge(brought, "end")];
    const firstBrought = brought[0]!;
    const lastBrought = brought[brought.length - 1]!;
    const inserted = new Set(rows);
    if (Number.isFinite(oldStart) && Number.isFinite(newStart) && oldStart !== newStart) {
      const before = list.find(
        (item) => isImported(item) && !inserted.has(item.id) && item.markdownEnd === oldStart
      );
      if (before) {
        if ((before.markdownStart ?? 0) >= newStart)
          return refuse("overlap", { unit: firstBrought.title, title: before.title });
        const page =
          firstBrought.startPage !== undefined && before.startPage !== undefined
            ? Math.max(before.startPage, firstBrought.startPage - 1)
            : before.endPage;
        list = list.map((item) =>
          item.id === before.id
            ? {
                ...item,
                markdownEnd: newStart,
                endSelector: { ...item.endSelector, offset: newStart },
                ...(page !== undefined ? { endPage: page } : {})
              }
            : item
        );
      }
    }
    if (Number.isFinite(oldEnd) && Number.isFinite(newEnd) && oldEnd !== newEnd) {
      const after = list.find(
        (item) => isImported(item) && !inserted.has(item.id) && item.markdownStart === oldEnd
      );
      if (after) {
        if ((after.markdownEnd ?? Infinity) <= newEnd)
          return refuse("overlap", { unit: lastBrought.title, title: after.title });
        const page =
          lastBrought.endPage !== undefined && after.endPage !== undefined
            ? Math.min(after.endPage, lastBrought.endPage + 1)
            : after.startPage;
        list = list.map((item) =>
          item.id === after.id
            ? {
                ...item,
                markdownStart: newEnd,
                startSelector: { ...item.startSelector, offset: newEnd },
                ...(page !== undefined ? { startPage: page } : {})
              }
            : item
        );
      }
    }
  }
  return checked(open, list, rows);
}

/**
 * Units under another part: each goes under the part the other reading puts it in (made here
 * from the other reading's own heading when this tab has none). A part left empty that the other
 * reading does not have goes too: it held no text of its own.
 */
function regroup(
  open: readonly Division[],
  theirs: readonly Division[],
  own: Division[],
  their: Division[],
  mark: (division: Division) => Division,
  newId: () => string
): TakeResult {
  let list = [...open];
  const formerParents = new Set<string>();
  const rows: string[] = [];
  for (const unit of own) {
    const twin = their.find((item) => startOf(item) === startOf(unit));
    if (!twin) return refuse("gone");
    let parent: Division | null = null;
    if (twin.parentId !== null) {
      const up = theirs.find((item) => item.id === twin.parentId);
      if (!up) return refuse("gone");
      parent = counterpart(list, up) ?? null;
      if (!parent) {
        // Its part is made here from the other reading's heading, under that heading's own part.
        const grand = up.parentId ? theirs.find((item) => item.id === up.parentId) : undefined;
        const grandHere = grand ? counterpart(list, grand) : null;
        if (grand && !grandHere) return refuse("parent", { unit: unit.title, title: grand.title });
        parent = mark({
          ...withoutTakes(up),
          id: newId(),
          parentId: grandHere?.id ?? null,
          level: grandHere ? grandHere.level + 1 : up.level
        });
        list = insertBlock(list, [parent]);
      }
    }
    const current = list.find((item) => item.id === unit.id)!;
    if (current.parentId) formerParents.add(current.parentId);
    const block = subtree(list, current);
    const level = parent ? parent.level + 1 : 0;
    const shift = level - current.level;
    const moved = block.map((item) =>
      item.id === current.id
        ? mark({ ...item, parentId: parent?.id ?? null, level })
        : { ...item, level: item.level + shift }
    );
    const ids = new Set(block.map((item) => item.id));
    list = insertBlock(
      list.filter((item) => !ids.has(item.id)),
      moved
    );
    rows.push(current.id);
  }
  // A part this take emptied, that the other reading does not have, goes.
  list = list.filter(
    (item) =>
      !formerParents.has(item.id) ||
      isImported(item) ||
      list.some((child) => child.parentId === item.id) ||
      counterpart(theirs, item) !== undefined
  );
  return checked(open, list, rows);
}

const takeKey = (evidence: Division["evidence"][number]) =>
  evidence.kind === readingTakeEvidence && (evidence.source === "ai" || evidence.source === "first")
    ? `${evidence.source}:${String(evidence.metadata?.take ?? "")}`
    : null;

/** Each take a tab's divisions name, with its reading and the rows it marked. */
function takeGroups(divisions: readonly Division[]) {
  const takes = new Map<string, { source: "ai" | "first"; rows: string[] }>();
  for (const division of divisions)
    for (const evidence of division.evidence) {
      const id = takeKey(evidence);
      if (!id) continue;
      const take = takes.get(id) ?? { source: evidence.source as "ai" | "first", rows: [] };
      take.rows.push(division.id);
      takes.set(id, take);
    }
  return takes;
}

/**
 * The points taken from each reading that still hold in a tab, and the rows that show one. A take
 * holds while every row it marked agrees with the other reading (`differing`: the tab's rows at a
 * point where the two still differ); an edit that makes one of them differ again (a row included
 * back, renamed, moved) undoes it as a point taken. Without the other reading to compare
 * (`differing` null) every take holds.
 */
export function takesIn(
  divisions: readonly Division[],
  differing: ReadonlySet<string> | null = null
): { ai: number; first: number; rows: Map<string, "ai" | "first"> } {
  const counts = { ai: 0, first: 0 };
  const rows = new Map<string, "ai" | "first">();
  for (const take of takeGroups(divisions).values()) {
    if (differing && take.rows.some((id) => differing.has(id))) continue;
    counts[take.source] += 1;
    for (const id of take.rows) rows.set(id, take.source);
  }
  return { ...counts, rows };
}

/**
 * The divisions as they are saved or imported: a take that no longer holds (see `takesIn`) leaves
 * no evidence behind, so a reopened draft does not count it.
 */
export function settledTakes(
  divisions: Division[],
  differing: ReadonlySet<string> | null
): Division[] {
  if (!differing) return divisions;
  const stale = new Set(
    [...takeGroups(divisions)]
      .filter(([, take]) => take.rows.some((id) => differing.has(id)))
      .map(([id]) => id)
  );
  if (stale.size === 0) return divisions;
  return divisions.map((division) =>
    division.evidence.some((evidence) => stale.has(takeKey(evidence) ?? ""))
      ? {
          ...division,
          evidence: division.evidence.filter((evidence) => !stale.has(takeKey(evidence) ?? ""))
        }
      : division
  );
}

/** The text the units cover, as merged [start, end) ranges (what an import makes sources of). */
export function unitText(divisions: readonly Division[]): Array<[number, number]> {
  const ranges = divisions
    .filter(
      (division) =>
        isImported(division) &&
        division.markdownStart !== undefined &&
        division.markdownEnd !== undefined
    )
    .map((division) => [division.markdownStart!, division.markdownEnd!] as [number, number])
    .sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const range of ranges) {
    const last = merged[merged.length - 1];
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
    else merged.push([...range]);
  }
  return merged;
}
