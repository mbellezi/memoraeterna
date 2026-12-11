import { useCallback, useEffect, useRef, useState } from "react";
import type { DocumentDivisionKind, ProcessingPlanRequest } from "@app/domain";
import type { MessageKey } from "@app/i18n";

import type {
  StructureReadingCallCause,
  StructureReadingDescription,
  StructureReadingFailureReason,
  StructureReadingOrigin,
  StructureReadingResult,
  StructureReadingUnavailableReason
} from "../../../../shared/ipc";
import {
  ancestorIds,
  cutoffLevels,
  currentCutoff,
  isImported,
  roleOf,
  type Division
} from "./structure-model";

/**
 * The structure reading in the review (F7; the owner's ruling of 2026-12-11, "Pode oferecer como
 * alternativa"): on demand, the person asks the AI for its own reading of a book's or
 * a paper's divisions and chooses between it and the automatic one. Measured on 114 documents each
 * reader is right where the other is wrong and no automatic arbiter exists, so the person
 * arbitrates. This module holds the pure parts (what the two readings share, the words of each
 * reason, the size and cost figures) and the hook that talks to `window.app.ingestion`; the editor
 * keeps the two readings' edits (`StructureEditor`), the bar draws them (`StructureReading.tsx`).
 */

export type ReadingKey = "auto" | "ai";

/** The Settings route of the reading's own reader ("Leitura de estrutura"). */
export const structureReaderAddress = "memora://settings/ai#ai.route.structure";
/** Settings › Prompts, where the reading's prompt is edited. */
export const promptsAddress = "memora://settings/advanced#advanced.prompts";

/** Why a reading cannot be asked now, in the person's words; null hides the offer (a kind not read). */
export const unavailableKeys: Record<StructureReadingUnavailableReason, MessageKey | null> = {
  no_writer: "import.structureEditor.aiReading.unavailable.noWriter",
  plan_without_ai: "import.structureEditor.aiReading.unavailable.planWithoutAi",
  unsupported_kind: null,
  no_evidence: "import.structureEditor.aiReading.unavailable.noEvidence",
  oversized: "import.structureEditor.aiReading.unavailable.oversized",
  structure_not_editable: "import.structureEditor.aiReading.unavailable.notEditable"
};

/** Why an asked reading brought nothing, in the person's words; null says nothing (a cancel). */
export const failureKeys: Record<StructureReadingFailureReason, MessageKey | null> = {
  ...unavailableKeys,
  // A kind not read is never offered, so a request cannot answer it; said plainly if it does.
  unsupported_kind: "import.structureEditor.aiReading.failed.unsupported",
  oversized: "import.structureEditor.aiReading.failed.oversized",
  cancelled: null,
  call_failed: "import.structureEditor.aiReading.failed.callFailed",
  invalid_answer: "import.structureEditor.aiReading.failed.invalidAnswer",
  prompt_invalid: "import.structureEditor.aiReading.failed.promptInvalid",
  no_units: "import.structureEditor.aiReading.failed.noUnits",
  invalid_tree: "import.structureEditor.aiReading.failed.noUnits"
};

/** Where a reason is fixed, when the person can fix it from here. */
export function fixOf(
  reason: StructureReadingFailureReason
): { address: string; label: MessageKey } | null {
  if (reason === "no_writer")
    return {
      address: structureReaderAddress,
      label: "import.structureEditor.aiReading.openReader"
    };
  if (reason === "prompt_invalid")
    return { address: promptsAddress, label: "import.structureEditor.aiReading.openPrompts" };
  return null;
}

export const confidenceKeys: Record<"high" | "medium" | "low", MessageKey> = {
  high: "import.structureEditor.aiReading.confidence.high",
  medium: "import.structureEditor.aiReading.confidence.medium",
  low: "import.structureEditor.aiReading.confidence.low"
};

/** The kind a reading's units are counted in: the kind of the level "Uma fonte por" shows. */
export function unitKindOf(divisions: readonly Division[]): DocumentDivisionKind {
  const cutoff = currentCutoff(divisions);
  return cutoffLevels(divisions).find((level) => level.level === cutoff)?.kind ?? "chapter";
}

/** The evidence a division carries when the person took it, or its title, from the other reading. */
export const readingTakeEvidence = "reading-take";

/** Whether the divisions came from a model's reading (each one it placed says so). */
export const readByAi = (divisions: readonly Division[]): boolean =>
  divisions.some(
    (division) =>
      // A division taken from the AI at one point of another reading does not make it the AI's.
      !division.evidence.some(
        (evidence) => evidence.kind === readingTakeEvidence && evidence.source === "ai"
      ) &&
      (division.metadata?.derivedFrom === "ai-proposal" ||
        division.evidence.some((evidence) => evidence.kind === "ai-proposal"))
  );

/** Where a unit starts in the Markdown (its page when the Markdown offset is unknown). */
export const startOf = (division: Division): string | null =>
  division.markdownStart !== undefined
    ? `m${division.markdownStart}`
    : division.startPage !== undefined
      ? `p${division.startPage}`
      : null;

/** A unit's place in document order, for containment: its offset, else its page. */
export const positionOf = (division: Division): number =>
  division.markdownStart ?? (division.startPage ?? 0) * 1e7;

export interface ReadingComparison {
  /** The units each reading makes (what an import creates). */
  autoCount: number;
  aiCount: number;
  /** Both make the same units at the same starts. */
  sameStarts: boolean;
  /** …and give each the same title, under the same parts: there is nothing to choose. */
  identical: boolean;
}

/**
 * What a row's tag says, by what happened to its group (never by its start alone). The first tab's
 * tags say what the AI does there ("a IA divide"); the AI tab's say what its row is ("vem de …").
 */
export type RowTag =
  | { kind: "aiSplits" }
  | { kind: "aiJoins" }
  | { kind: "aiRetitles"; other: string }
  | { kind: "aiStartsElsewhere" }
  | { kind: "aiSkips" }
  | { kind: "aiIncludes" }
  | { kind: "onlyFirst" }
  | { kind: "aiMoves" }
  | { kind: "partOf"; title: string }
  | { kind: "joins"; count: number }
  | { kind: "retitled"; other: string }
  | { kind: "startsElsewhere" }
  | { kind: "importedFirst" }
  | { kind: "skippedFirst" }
  | { kind: "onlyAi" }
  | { kind: "moved" };
export type RowTagKind = RowTag["kind"];

/** What happened at one point where the readings differ. */
export type DifferenceKind =
  | "split"
  | "join"
  | "retitled"
  | "otherStart"
  | "aiSkips"
  | "aiIncludes"
  | "left"
  | "added"
  | "moved"
  | "mixed";

/** One difference said in words, when it reads simply. */
export type SingleDifference =
  | { kind: "split"; title: string; page: number | undefined; parts: number; into: string[] }
  | { kind: "join"; first: string; second: string; count: number; into: string }
  | { kind: "retitled"; auto: string; ai: string }
  | { kind: "otherStart"; title: string; page: number | undefined; from: number | undefined }
  | { kind: "aiSkips"; title: string }
  | { kind: "aiIncludes"; title: string }
  | { kind: "added"; title: string; page: number | undefined }
  | { kind: "left"; title: string }
  | { kind: "moved"; title: string; count: number };

/** One point where the readings differ: its rows in each tab and the row a step lands on. */
export interface DifferencePoint {
  kind: DifferenceKind;
  auto: string | null;
  ai: string | null;
  rows: Record<ReadingKey, string[]>;
  /** Where it starts in the document (for a landing in a tab that has none of its rows). */
  at: number;
  /** The point in words (null for one that mixes several changes). */
  said: SingleDifference | null;
}

/** The word a reading's units are counted in, for sentences whose words agree with it. */
export type UnitFamily = "chapter" | "article" | "section" | "part";

export function unitFamilyOf(kind: DocumentDivisionKind): UnitFamily {
  return kind === "chapter"
    ? "chapter"
    : kind === "article"
      ? "article"
      : kind === "section" || kind === "subsection"
        ? "section"
        : "part";
}

export interface ReadingDifferences {
  /** The tag of each row a difference touches, by id, in each reading's tree. */
  tags: Record<ReadingKey, ReadonlyMap<string, RowTag>>;
  /** The points where the readings differ, in document order. */
  points: DifferencePoint[];
  single: SingleDifference | null;
  /** The units, starts and titles are the same; only the parts that hold them differ. */
  hierarchyOnly: boolean;
}

export const normalTitle = (title: string) =>
  title.trim().replace(/\s+/gu, " ").toLocaleLowerCase();

/**
 * Where the two readings differ, from their units (the processable, kept divisions an import makes)
 * as they stand now, compared by where each starts in the document's Markdown. Units that start at
 * the same place are twins. The rest are linked to what explains them, in this order: a unit of the
 * same title in the same gap (another start), a division the other reading skips at the same start,
 * else the unit of the other reading it falls in (a split or a join). Linked units form one point,
 * and every row of a point is tagged by what happened to the point, so a split reads "a IA divide"
 * on its automatic row and "vem de …" on each of the AI's rows. Twin units no other difference
 * touches that sit under another part are points too ("a IA põe em outra parte"), whatever else
 * differs: importing the AI's tab would bring its grouping.
 */
export function readingDifferences(
  auto: readonly Division[],
  ai: readonly Division[]
): ReadingDifferences {
  const lists: Record<ReadingKey, readonly Division[]> = { auto, ai };
  const byPosition = (list: readonly Division[]) =>
    list.filter(isImported).sort((a, b) => positionOf(a) - positionOf(b));
  const units = { auto: byPosition(auto), ai: byPosition(ai) };
  const firstAt = (list: readonly Division[]) => {
    const map = new Map<string, Division>();
    for (const unit of list) {
      const start = startOf(unit);
      if (start !== null && !map.has(start)) map.set(start, unit);
    }
    return map;
  };
  const starts = { auto: firstAt(units.auto), ai: firstAt(units.ai) };
  const other = (reading: ReadingKey): ReadingKey => (reading === "auto" ? "ai" : "auto");
  const twin = (reading: ReadingKey, unit: Division): Division | undefined => {
    const start = startOf(unit);
    if (start === null || starts[reading].get(start) !== unit) return undefined;
    return starts[other(reading)].get(start);
  };
  // Union-find over rows of both readings ("auto:id", "ai:id").
  const parent = new Map<string, string>();
  const find = (node: string): string => {
    const up = parent.get(node) ?? node;
    if (up === node) return node;
    const root = find(up);
    parent.set(node, root);
    return root;
  };
  const link = (a: string, b: string) => {
    const [ra, rb] = [find(a), find(b)];
    if (ra !== rb) parent.set(rb, ra);
  };
  const node = (reading: ReadingKey, division: Division) => `${reading}:${division.id}`;
  const tags = { auto: new Map<string, RowTag>(), ai: new Map<string, RowTag>() };
  const touched = new Set<string>();
  const touch = (reading: ReadingKey, division: Division) => {
    touched.add(node(reading, division));
    if (!parent.has(node(reading, division)))
      parent.set(node(reading, division), node(reading, division));
  };

  // Units with no twin, by reading.
  const loose = {
    auto: units.auto.filter((unit) => !twin("auto", unit)),
    ai: units.ai.filter((unit) => !twin("ai", unit))
  };
  const paired = new Set<Division>();
  // The gap a loose unit sits in: the twin pair before it (both readings name it by the auto unit).
  const gapOf = (reading: ReadingKey, unit: Division) => {
    let gap = "start";
    for (const candidate of units[reading]) {
      if (positionOf(candidate) >= positionOf(unit)) break;
      const pair = twin(reading, candidate);
      if (pair) gap = reading === "auto" ? candidate.id : pair.id;
    }
    return gap;
  };
  // Another start: the same title in the same gap.
  const otherStart = new Map<Division, Division>();
  for (const unit of loose.auto) {
    const match = loose.ai.find(
      (candidate) =>
        !paired.has(candidate) &&
        normalTitle(candidate.title) === normalTitle(unit.title) &&
        gapOf("ai", candidate) === gapOf("auto", unit)
    );
    if (!match) continue;
    paired.add(unit).add(match);
    otherStart.set(unit, match).set(match, unit);
    touch("auto", unit);
    touch("ai", match);
    link(node("auto", unit), node("ai", match));
    tags.auto.set(unit.id, { kind: "aiStartsElsewhere" });
    tags.ai.set(match.id, { kind: "startsElsewhere" });
  }
  // A unit the other reading has at the same start but skips.
  for (const reading of ["auto", "ai"] as const)
    for (const unit of loose[reading]) {
      if (paired.has(unit)) continue;
      const start = startOf(unit);
      const theirs = lists[other(reading)];
      const skipped =
        start === null
          ? undefined
          : theirs.find(
              (division) => startOf(division) === start && roleOf(theirs, division) === "skipped"
            );
      if (!skipped) continue;
      paired.add(unit);
      touch(reading, unit);
      touch(other(reading), skipped);
      link(node(reading, unit), node(other(reading), skipped));
      if (reading === "auto") {
        tags.auto.set(unit.id, { kind: "aiSkips" });
        tags.ai.set(skipped.id, { kind: "importedFirst" });
      } else {
        tags.ai.set(unit.id, { kind: "skippedFirst" });
        tags.auto.set(skipped.id, { kind: "aiIncludes" });
      }
    }
  // The rest falls in a unit of the other reading (a split or a join), or nowhere (only one has it).
  const hostOf = new Map<Division, Division>();
  const inside = new Map<Division, Division[]>();
  for (const reading of ["auto", "ai"] as const)
    for (const unit of loose[reading]) {
      if (paired.has(unit)) continue;
      touch(reading, unit);
      let host: Division | null = null;
      for (const candidate of units[other(reading)]) {
        if (positionOf(candidate) > positionOf(unit)) break;
        host = candidate;
      }
      if (!host) continue;
      hostOf.set(unit, host);
      inside.set(host, [...(inside.get(host) ?? []), unit]);
      touch(other(reading), host);
      link(node(reading, unit), node(other(reading), host));
      const hostTwin = twin(other(reading), host);
      if (hostTwin) {
        touch(reading, hostTwin);
        link(node(reading, unit), node(reading, hostTwin));
      }
    }
  // Twins under another title.
  for (const unit of units.auto) {
    const pair = twin("auto", unit);
    if (!pair || normalTitle(pair.title) === normalTitle(unit.title)) continue;
    touch("auto", unit);
    touch("ai", pair);
    link(node("auto", unit), node("ai", pair));
  }
  // Each touched unit's tag, by what happened to it.
  for (const reading of ["auto", "ai"] as const)
    for (const unit of units[reading]) {
      if (!touched.has(node(reading, unit)) || tags[reading].has(unit.id)) continue;
      const pair = twin(reading, unit);
      const host = hostOf.get(unit);
      const holds = inside.get(unit) ?? [];
      const pairHolds = pair ? (inside.get(pair) ?? []) : [];
      let tag: RowTag | null;
      if (reading === "auto") {
        tag =
          holds.length > 0
            ? { kind: "aiSplits" }
            : host || pairHolds.length > 0
              ? { kind: "aiJoins" }
              : pair && normalTitle(pair.title) !== normalTitle(unit.title)
                ? { kind: "aiRetitles", other: pair.title.trim() }
                : pair
                  ? null
                  : { kind: "onlyFirst" };
      } else {
        tag =
          holds.length > 0
            ? { kind: "joins", count: holds.length + (pair ? 1 : 0) }
            : host
              ? { kind: "partOf", title: host.title.trim() }
              : pair && pairHolds.length > 0
                ? { kind: "partOf", title: pair.title.trim() }
                : pair && normalTitle(pair.title) !== normalTitle(unit.title)
                  ? { kind: "retitled", other: pair.title.trim() }
                  : pair
                    ? null
                    : { kind: "onlyAi" };
      }
      if (tag) tags[reading].set(unit.id, tag);
    }

  // The points: each group of linked rows, in document order.
  const groups = new Map<string, Record<ReadingKey, Division[]>>();
  for (const reading of ["auto", "ai"] as const)
    for (const division of lists[reading]) {
      const key = node(reading, division);
      if (!touched.has(key)) continue;
      const root = find(key);
      const group = groups.get(root) ?? { auto: [], ai: [] };
      group[reading].push(division);
      groups.set(root, group);
    }
  const firstPosition = (group: Record<ReadingKey, Division[]>) =>
    Math.min(...[...group.auto, ...group.ai].map(positionOf));
  const ordered = [...groups.values()]
    .filter(
      (group) =>
        group.auto.some((d) => tags.auto.has(d.id)) || group.ai.some((d) => tags.ai.has(d.id))
    )
    .sort((a, b) => firstPosition(a) - firstPosition(b));
  // Units under another part are a difference too, wherever they are and whatever else differs:
  // importing the AI's tab would bring its grouping as well.
  const moved = movedPoints(lists, units, twin, tags, (unit, pair) => {
    return !touched.has(node("auto", unit)) && !touched.has(node("ai", pair));
  });
  const points = [
    ...ordered.map((group) => pointOf(group, tags, firstPosition(group))),
    ...moved
  ].sort((a, b) => a.at - b.at);
  const hierarchyOnly = points.length > 0 && points.every((point) => point.kind === "moved");
  return {
    tags,
    points,
    single: points.length === 1 && !hierarchyOnly ? points[0]!.said : null,
    hierarchyOnly
  };
}

/** One place "Próxima diferença" lands in a tab: its point, and the row of that tab it goes to. */
export interface DifferenceStop {
  point: DifferencePoint;
  /** The point's first row in the tab, else the tab's unit that holds its text. */
  land: string;
  /** The rows marked while the landing row is chosen. */
  rows: string[];
}

/**
 * The points "Próxima diferença" walks in one tab, in document order. A point with no row there
 * (a unit only the other reading has) lands on the tab's unit that holds its text: the last one
 * that starts at or before it. A point before every unit of the tab has no such row and is not
 * walked there; the tab then counts its own stops ("1 de 3 nesta aba"), never skipping a number.
 */
export function differenceStops(
  points: readonly DifferencePoint[],
  divisions: readonly Division[],
  key: ReadingKey
): { stops: DifferenceStop[]; tabOnly: boolean } {
  const units = divisions.filter(isImported).sort((a, b) => positionOf(a) - positionOf(b));
  const stops: DifferenceStop[] = [];
  for (const point of points) {
    const own = point[key];
    if (own) {
      stops.push({ point, land: own, rows: point.rows[key] });
      continue;
    }
    let holder: Division | null = null;
    for (const unit of units) {
      if (positionOf(unit) > point.at) break;
      holder = unit;
    }
    if (holder) stops.push({ point, land: holder.id, rows: [holder.id] });
  }
  return { stops, tabOnly: stops.length < points.length };
}

/** How many stops of a tab sit inside each of its parts (a folded part says so on its own row). */
export function differencesInside(
  stops: readonly DifferenceStop[],
  divisions: readonly Division[]
): Map<string, number> {
  const inside = new Map<string, number>();
  for (const stop of stops) {
    const parents = new Set(stop.rows.flatMap((id) => ancestorIds(divisions, id)));
    for (const parent of parents) inside.set(parent, (inside.get(parent) ?? 0) + 1);
  }
  return inside;
}

/** A part's name for a unit: the title and start of the heading it sits under (none at the top). */
function partOf(list: readonly Division[], unit: Division): string {
  const up = unit.parentId ? list.find((division) => division.id === unit.parentId) : undefined;
  return up ? `${normalTitle(up.title)}@${startOf(up) ?? ""}` : "";
}

/**
 * Twin units (another difference touches neither) that sit under another part: each run of them
 * that moves between the same two parts is one point.
 */
function movedPoints(
  lists: Record<ReadingKey, readonly Division[]>,
  units: Record<ReadingKey, Division[]>,
  twin: (reading: ReadingKey, unit: Division) => Division | undefined,
  tags: { auto: Map<string, RowTag>; ai: Map<string, RowTag> },
  free: (unit: Division, pair: Division) => boolean
): DifferencePoint[] {
  const points: DifferencePoint[] = [];
  let run: { key: string; point: DifferencePoint } | null = null;
  for (const unit of units.auto) {
    const pair = twin("auto", unit);
    if (!pair || !free(unit, pair)) {
      run = null;
      continue;
    }
    const [mine, theirs] = [partOf(lists.auto, unit), partOf(lists.ai, pair)];
    if (mine === theirs) {
      run = null;
      continue;
    }
    tags.auto.set(unit.id, { kind: "aiMoves" });
    tags.ai.set(pair.id, { kind: "moved" });
    const key = `${mine}>${theirs}`;
    if (run && run.key === key) {
      run.point.rows.auto.push(unit.id);
      run.point.rows.ai.push(pair.id);
      const said = run.point.said;
      if (said?.kind === "moved") said.count += 1;
      continue;
    }
    const point: DifferencePoint = {
      kind: "moved",
      auto: unit.id,
      ai: pair.id,
      rows: { auto: [unit.id], ai: [pair.id] },
      at: positionOf(unit),
      said: { kind: "moved", title: unit.title.trim(), count: 1 }
    };
    points.push(point);
    run = { key, point };
  }
  return points;
}

const kindsOf = (group: Division[], tags: ReadonlyMap<string, RowTag>) =>
  new Set(group.flatMap((division) => tags.get(division.id)?.kind ?? []));

function pointOf(
  group: Record<ReadingKey, Division[]>,
  tags: Record<ReadingKey, ReadonlyMap<string, RowTag>>,
  at: number
): DifferencePoint {
  const [a, b] = [kindsOf(group.auto, tags.auto), kindsOf(group.ai, tags.ai)];
  const only = (set: Set<RowTagKind>, kind: RowTagKind) => set.size === 1 && set.has(kind);
  const units = (list: Division[]) => list.filter(isImported).length;
  const kind: DifferenceKind =
    only(a, "aiSplits") && units(group.auto) === 1 && only(b, "partOf")
      ? "split"
      : only(a, "aiJoins") && only(b, "joins") && units(group.ai) === 1
        ? "join"
        : only(a, "aiRetitles") && only(b, "retitled")
          ? "retitled"
          : only(a, "aiStartsElsewhere") && only(b, "startsElsewhere")
            ? "otherStart"
            : only(a, "aiSkips") && only(b, "importedFirst")
              ? "aiSkips"
              : only(a, "aiIncludes") && only(b, "skippedFirst")
                ? "aiIncludes"
                : only(a, "onlyFirst") && b.size === 0
                  ? "left"
                  : only(b, "onlyAi") && a.size === 0
                    ? "added"
                    : "mixed";
  const tagged = (list: Division[], map: ReadonlyMap<string, RowTag>) =>
    list.filter((division) => map.has(division.id)).map((division) => division.id);
  const rows = { auto: tagged(group.auto, tags.auto), ai: tagged(group.ai, tags.ai) };
  return {
    kind,
    auto: rows.auto[0] ?? null,
    ai: rows.ai[0] ?? null,
    rows,
    at,
    said: describeGroup(kind, group)
  };
}

function describeGroup(
  kind: DifferenceKind,
  group: Record<ReadingKey, Division[]>
): SingleDifference | null {
  // In document order, whatever order the person moved the rows into.
  const inOrder = (list: Division[]) =>
    list.filter(isImported).sort((x, y) => positionOf(x) - positionOf(y));
  const a = inOrder(group.auto);
  const b = inOrder(group.ai);
  const title = (division: Division | undefined) => division?.title.trim() ?? "";
  switch (kind) {
    case "split":
      return {
        kind,
        title: title(a[0]),
        page: b[1]?.startPage,
        parts: b.length,
        into: b.map((division) => title(division))
      };
    case "join":
      return { kind, first: title(a[0]), second: title(a[1]), count: a.length, into: title(b[0]) };
    case "retitled":
      return { kind, auto: title(a[0]), ai: title(b[0]) };
    case "otherStart":
      return { kind, title: title(b[0]), page: b[0]?.startPage, from: a[0]?.startPage };
    case "aiSkips":
      return { kind, title: title(a[0]) };
    case "aiIncludes":
      return { kind, title: title(b[0]) };
    case "added":
      return { kind, title: title(b[0]), page: b[0]?.startPage };
    case "left":
      return { kind, title: title(a[0]) };
    default:
      return null;
  }
}

/** How many units each reading makes and whether they start, and are named, alike. */
export function compareReadings(
  auto: readonly Division[],
  ai: readonly Division[]
): ReadingComparison {
  const differences = readingDifferences(auto, ai);
  const sameStarts = differences.points.every(
    (point) => point.kind === "retitled" || point.kind === "moved"
  );
  return {
    autoCount: auto.filter(isImported).length,
    aiCount: ai.filter(isImported).length,
    sameStarts,
    identical: differences.points.length === 0
  };
}

type Translate = ((
  key: MessageKey,
  options?: { values?: Record<string, string | number> }
) => string) & { locale?: string };

/** Titles as a list in the language's own way, each in quotes ("“A”, “B” e “C”"). */
const titleList = (t: Translate, titles: readonly string[]) =>
  new Intl.ListFormat(t.locale ?? "en", { style: "long", type: "conjunction" }).format(
    titles.map((title) => `“${title}”`)
  );

/** "A IA junta “O sertanejo” e os 2 capítulos seguintes em “…”.", in the unit's own word. */
function joinManySentence(
  t: Translate,
  family: UnitFamily,
  values: { first: string; count: number; into: string }
): string {
  switch (family) {
    case "chapter":
      return t("import.structureEditor.aiReading.compare.joinMany.chapter", { values });
    case "article":
      return t("import.structureEditor.aiReading.compare.joinMany.article", { values });
    case "section":
      return t("import.structureEditor.aiReading.compare.joinMany.section", { values });
    case "part":
      return t("import.structureEditor.aiReading.compare.joinMany.part", { values });
  }
}

/** "A IA põe 3 capítulos em outra parte, a partir de “Os Sertões”.", in the unit's own word. */
function movedManySentence(
  t: Translate,
  family: UnitFamily,
  values: { title: string; count: number }
): string {
  switch (family) {
    case "chapter":
      return t("import.structureEditor.aiReading.compare.movedMany.chapter", { values });
    case "article":
      return t("import.structureEditor.aiReading.compare.movedMany.article", { values });
    case "section":
      return t("import.structureEditor.aiReading.compare.movedMany.section", { values });
    case "part":
      return t("import.structureEditor.aiReading.compare.movedMany.part", { values });
  }
}

/** Only the parts differ: "A IA agrupa os capítulos em outras partes; os capítulos são os mesmos." */
function partsOnlySentence(t: Translate, family: UnitFamily): string {
  switch (family) {
    case "chapter":
      return t("import.structureEditor.aiReading.compare.partsOnly.chapter");
    case "article":
      return t("import.structureEditor.aiReading.compare.partsOnly.article");
    case "section":
      return t("import.structureEditor.aiReading.compare.partsOnly.section");
    case "part":
      return t("import.structureEditor.aiReading.compare.partsOnly.part");
  }
}

/** One difference in a sentence ("A IA divide “Capítulos IV e V” na p. 79."). */
export function pointSentence(
  t: Translate,
  said: SingleDifference | null,
  { inline, family }: { inline: string; family: UnitFamily }
): string {
  if (!said) return t("import.structureEditor.aiReading.compare.mixed");
  switch (said.kind) {
    case "split": {
      // The sentence names what the take would make: the titles it divides into.
      const into = titleList(t, said.into);
      return said.parts > 2
        ? t("import.structureEditor.aiReading.compare.splitMany", {
            values: { title: said.title, count: said.parts, into }
          })
        : said.page !== undefined
          ? t("import.structureEditor.aiReading.compare.split", {
              values: { title: said.title, page: said.page, into }
            })
          : t("import.structureEditor.aiReading.compare.splitNoPage", {
              values: { title: said.title, into }
            });
    }
    case "join":
      return said.count > 2
        ? joinManySentence(t, family, {
            first: said.first,
            count: said.count - 1,
            into: said.into
          })
        : t("import.structureEditor.aiReading.compare.join", {
            values: { first: said.first, second: said.second, into: said.into }
          });
    case "retitled":
      return t("import.structureEditor.aiReading.compare.retitled", {
        values: { auto: said.auto, ai: said.ai }
      });
    case "otherStart":
      return said.page !== undefined && said.from !== undefined
        ? t("import.structureEditor.aiReading.compare.otherStart", {
            values: { title: said.title, page: said.page, other: said.from }
          })
        : t("import.structureEditor.aiReading.compare.otherStartNoPage", {
            values: { title: said.title }
          });
    case "aiSkips":
      return t("import.structureEditor.aiReading.compare.aiSkips", {
        values: { title: said.title }
      });
    case "aiIncludes":
      return t("import.structureEditor.aiReading.compare.aiIncludes", {
        values: { title: said.title, name: inline }
      });
    case "added":
      return said.page !== undefined
        ? t("import.structureEditor.aiReading.compare.added", {
            values: { title: said.title, page: said.page }
          })
        : t("import.structureEditor.aiReading.compare.addedNoPage", {
            values: { title: said.title }
          });
    case "left":
      return t("import.structureEditor.aiReading.compare.left", {
        values: { title: said.title }
      });
    case "moved":
      return said.count > 1
        ? movedManySentence(t, family, { title: said.title, count: said.count })
        : t("import.structureEditor.aiReading.compare.moved", { values: { title: said.title } });
  }
}

/**
 * The line under the tabs that says where the readings differ, without the counts the tabs
 * already show: the one difference in words, "A IA agrupa os capítulos em outras partes; …" when
 * only the parts differ, "…; 3 títulos mudam" when only titles do, else how many points (the
 * navigator then names the one it is on). `inline` is the first reading's name inside a sentence
 * ("automática"); `family` the word its units are counted in.
 */
export function differenceLine(
  t: Translate,
  differences: ReadingDifferences,
  words: { inline: string; family: UnitFamily }
): string {
  const { points, single } = differences;
  // Every point was taken from the other reading: nothing is left to choose.
  if (points.length === 0) return t("import.structureEditor.aiReading.compare.noneLeft");
  if (differences.hierarchyOnly) return partsOnlySentence(t, words.family);
  if (single) return pointSentence(t, single, words);
  if (points.length > 1 && points.every((point) => point.kind === "retitled"))
    return t("import.structureEditor.aiReading.compare.sameStarts", {
      values: { count: points.length }
    });
  return points.length === 1
    ? t("import.structureEditor.aiReading.compare.onePoint")
    : t("import.structureEditor.aiReading.compare.points", { values: { count: points.length } });
}

/** The sentence of a reading identical to the first one: nothing to choose, the first stays. */
export function identicalSentence(
  t: Translate,
  divisions: readonly Division[],
  { inline, unit }: { inline: string; unit: (count: number) => string }
): string {
  const count = divisions.filter(isImported).length;
  return t("import.structureEditor.aiReading.compare.identical", {
    values: { count, unit: unit(count), name: inline }
  });
}

/** A planning bound rounded up to two significant figures, so "about" never reads low. */
export function roundUpTokens(tokens: number): number {
  if (tokens <= 0) return 0;
  if (tokens < 100) return Math.ceil(tokens / 10) * 10;
  const step = 10 ** (Math.floor(Math.log10(tokens)) - 1);
  return Math.ceil(tokens / step) * step;
}

/** "13 mil", "13K": the reading's size in the interface language, rounded up. */
export function formatTokens(locale: string, tokens: number): string {
  return new Intl.NumberFormat(locale, { notation: "compact", maximumSignificantDigits: 2 }).format(
    roundUpTokens(tokens)
  );
}

export type Offer =
  /** Nothing to offer here: no origin, or a kind the reading does not read. */
  | { status: "hidden" }
  | { status: "checking" }
  | { status: "checkFailed" }
  | { status: "unavailable"; reason: StructureReadingUnavailableReason }
  | {
      status: "available";
      description: Extract<StructureReadingDescription, { available: true }>;
    };

export type ReadingRun =
  | { status: "idle" }
  /** The disclosure is open: who reads, what it receives and the cost, then ask. */
  | { status: "disclosure" }
  | { status: "reading"; requestId: string }
  | {
      status: "failed";
      reason: StructureReadingFailureReason;
      /** Why the call failed, when the provider said it reliably. */
      cause?: StructureReadingCallCause | undefined;
    }
  /** The AI read the same units with the same titles: nothing to choose, the first reading stays. */
  | { status: "same" }
  | { status: "arrived"; result: Extract<StructureReadingResult, { ok: true }> };

export interface StructureReadingSource {
  origin: StructureReadingOrigin;
  plan: ProcessingPlanRequest;
}

const describeOf = (source: StructureReadingSource) =>
  window.app.ingestion.describeStructureReading({ origin: source.origin, plan: source.plan });

/**
 * The reading's life in the review: `describe` when the review opens (and again when the offer is
 * opened, or the panel is shown again: a reader chosen in Settings meanwhile counts), the request
 * the person sends, its cancel, and a cancel when the review goes away with a request out.
 * `onArrived` decides, from the editor's own state, whether the answer is worth a choice: it
 * returns false when the two readings are identical.
 */
export function useStructureReading(
  source: StructureReadingSource | null,
  {
    active = true,
    onArrived,
    onFailed
  }: {
    active?: boolean;
    onArrived: (result: Extract<StructureReadingResult, { ok: true }>) => boolean;
    /** A request came back without a reading (never a cancel): the editor says why. */
    onFailed?: (
      reason: StructureReadingFailureReason,
      cause: StructureReadingCallCause | undefined
    ) => void;
  }
) {
  const [offer, setOffer] = useState<Offer>(() =>
    source ? { status: "checking" } : { status: "hidden" }
  );
  const [run, setRun] = useState<ReadingRun>({ status: "idle" });
  // Where closing the disclosure or cancelling returns: nothing asked yet, or the last outcome.
  const settled = useRef<ReadingRun>({ status: "idle" });
  /** A reading came back (the same one or another): the offer then asks for another. */
  const [asked, setAsked] = useState(false);
  const running = useRef<string | null>(null);
  const describeToken = useRef(0);
  const sourceRef = useRef(source);
  const arrivedRef = useRef(onArrived);
  const failedRef = useRef(onFailed);
  useEffect(() => {
    sourceRef.current = source;
    arrivedRef.current = onArrived;
    failedRef.current = onFailed;
  });
  const key = source ? JSON.stringify(source) : null;

  const describe = useCallback(async () => {
    const current = sourceRef.current;
    if (!current) return;
    const token = ++describeToken.current;
    // A recheck keeps what was said on screen until its answer lands.
    setOffer((previous) =>
      previous.status === "available" || previous.status === "unavailable"
        ? previous
        : { status: "checking" }
    );
    try {
      const description = await describeOf(current);
      if (token !== describeToken.current) return;
      setOffer(
        description.available
          ? { status: "available", description }
          : description.reason === "unsupported_kind"
            ? { status: "hidden" }
            : { status: "unavailable", reason: description.reason }
      );
    } catch {
      if (token === describeToken.current) setOffer({ status: "checkFailed" });
    }
  }, []);

  useEffect(() => {
    if (!key || !active) return;
    void describe();
  }, [key, active, describe]);

  const cancelRunning = useCallback(() => {
    const requestId = running.current;
    if (!requestId) return;
    running.current = null;
    void window.app.ingestion.cancelStructureReading({ requestId }).catch(() => false);
  }, []);

  // A request still out when the review goes away (back, import, later, the panel closed) stops.
  useEffect(() => cancelRunning, [cancelRunning]);

  const open = useCallback(() => {
    setRun({ status: "disclosure" });
    void describe();
  }, [describe]);
  const close = useCallback(() => setRun(settled.current), []);

  const send = useCallback(async () => {
    const current = sourceRef.current;
    if (!current || running.current) return;
    const requestId = window.crypto.randomUUID();
    running.current = requestId;
    setRun({ status: "reading", requestId });
    let result: StructureReadingResult;
    try {
      result = await window.app.ingestion.requestStructureReading({
        origin: current.origin,
        plan: current.plan,
        requestId
      });
    } catch {
      result = { ok: false, reason: "call_failed", usage: null };
    }
    // A cancelled or superseded request says nothing: the person already moved on.
    if (running.current !== requestId) return;
    running.current = null;
    if (!result.ok) {
      if (result.reason === "cancelled") setRun(settled.current);
      else {
        failedRef.current?.(result.reason, result.cause);
        setRun({ status: "failed", reason: result.reason, cause: result.cause });
      }
      return;
    }
    const outcome: ReadingRun = arrivedRef.current(result)
      ? { status: "arrived", result }
      : { status: "same" };
    settled.current = outcome;
    setAsked(true);
    setRun(outcome);
  }, []);

  /** "Cancelar leitura": the request stops and the bar returns to where it was before the ask. */
  const cancel = useCallback(() => {
    cancelRunning();
    setRun(settled.current);
  }, [cancelRunning]);

  /**
   * The editor settled an answer it first held (a new reading while the AI tab was being edited):
   * replaced by one identical to the first reading, the outcome becomes "same".
   */
  const settleSame = useCallback(() => {
    const outcome: ReadingRun = { status: "same" };
    settled.current = outcome;
    setRun(outcome);
  }, []);

  return {
    offer,
    run,
    asked,
    open,
    close,
    send,
    cancel,
    cancelRunning,
    recheck: describe,
    settleSame
  };
}
