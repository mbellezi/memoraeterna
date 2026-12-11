/**
 * The import lab's scoring: detected divisions against a gold list (matched, missing, extra, order,
 * levels, kinds, precision, recall, F1), the processable units against the gold's units, structural
 * signals that need no gold, and aggregates by language, kind x format, area and trait. Pure
 * functions; the score entry point does the I/O.
 */
import { DocumentDivisionKinds } from "@app/domain";
import { z } from "zod";

import {
  foldText,
  normalizeTitle,
  titlesMatchExactly,
  titlesMatchFuzzily,
  type NormalizedTitle
} from "./titles.ts";

export const goldFileSchema = z
  .object({
    id: z.string().min(1),
    /** How the truth was established (printed table of contents, publisher's TOC page...). */
    basis: z.string().trim().min(1),
    divisions: z.array(
      z
        .object({
          title: z.string().trim().min(1),
          level: z.number().int().positive(),
          kind: z.enum(DocumentDivisionKinds).optional(),
          /** A unit a reader would process on its own (chapter, story, act, top-level section). */
          processable: z.boolean().optional()
        })
        .strict()
    ),
    notes: z.string().optional()
  })
  .strict();

export type GoldFile = z.infer<typeof goldFileSchema>;

/** The fields of a structure.json division the score reads. */
export interface DetectedDivision {
  title: string;
  level: number;
  kind: string;
  processable: boolean;
  markdownStart: number | null;
  markdownEnd: number | null;
  metadata?: Record<string, unknown> | undefined;
}

/**
 * A unit the detector derives for body text that the document prints under no heading (a paper's
 * introduction with no "Introduction" title). No gold can name it, so the comparison leaves it out:
 * neither matched nor extra. It still counts in the structural signals (coverage).
 */
export function isUntitledLead(division: DetectedDivision): boolean {
  return division.metadata?.derivedFrom === "untitled-lead";
}

export interface ScoreThreshold {
  minF1: number;
}

export interface DocumentScoreInput {
  id: string;
  /** "ok" when the run produced a structure; any other run status scores as a failure. */
  status: string;
  divisions: DetectedDivision[];
  issues: string[];
  markdownLength: number;
  gold?: GoldFile | undefined;
}

export interface GoldComparison {
  count: number;
  matched: number;
  exact: number;
  fuzzy: number;
  missing: string[];
  extra: string[];
  orderViolations: number;
  levelOffset: number;
  levelMismatches: Array<{ title: string; goldLevel: number; detectedLevel: number }>;
  /** Matched pairs whose gold gives a kind the detection does not (reported, not pass/fail). */
  kindMismatches: Array<{ title: string; goldKind: string; detectedKind: string }>;
  /** Gold divisions other than subsections, and how many of them were matched. */
  coreCount: number;
  coreMatched: number;
  precision: number;
  /** Over the core divisions (all of them when the gold gives no kind). */
  recall: number;
  f1: number;
  /** Processable detected divisions against the gold's processable ones; null when the gold has no flag. */
  units: UnitsComparison | null;
}

export interface UnitsComparison {
  count: number;
  detected: number;
  matched: number;
  missing: string[];
  extra: string[];
  precision: number;
  recall: number;
  f1: number;
}

/** Index pairs of a title match: gold index to detected index, and whether it was fuzzy. */
export type TitleMatches = Map<number, { index: number; fuzzy: boolean }>;

export interface StructuralSignals {
  divisions: number;
  processable: number;
  /** Share of the Markdown covered by processable divisions (0..1). */
  coverage: number;
  /** Share of the Markdown held by the largest processable division (0..1). */
  largestShare: number;
  /** Processable divisions shorter than 200 characters. */
  shortDivisions: number;
  /** Divisions whose folded title repeats an earlier one. */
  duplicateTitles: number;
  invariantIssues: number;
}

export interface DocumentScore {
  id: string;
  status: string;
  gold: GoldComparison | null;
  signals: StructuralSignals;
  issues: string[];
  /** Whether a gold document met the threshold; null without gold. */
  passed: boolean | null;
}

const shortDivisionChars = 200;

/**
 * Pairs gold titles with detected titles, exact matches first and then fuzzy ones, each gold title
 * preferring the first free candidate after the previous match so repeated titles pair in order.
 */
export function matchTitles(
  goldTitles: readonly string[],
  detectedTitles: readonly string[]
): TitleMatches {
  const gold = goldTitles.map(normalizeTitle);
  const detected = detectedTitles.map(normalizeTitle);
  const goldToDetected: TitleMatches = new Map();
  const taken = new Set<number>();
  const pass = (
    test: (left: NormalizedTitle, right: NormalizedTitle) => boolean,
    fuzzy: boolean
  ) => {
    let lastIndex = -1;
    gold.forEach((goldTitle, goldIndex) => {
      const already = goldToDetected.get(goldIndex);
      if (already) {
        lastIndex = already.index;
        return;
      }
      const candidates = detected
        .map((title, index) => ({ title, index }))
        .filter(({ title, index }) => !taken.has(index) && test(goldTitle, title));
      const chosen = candidates.find(({ index }) => index > lastIndex) ?? candidates[0];
      if (!chosen) return;
      goldToDetected.set(goldIndex, { index: chosen.index, fuzzy });
      taken.add(chosen.index);
      lastIndex = chosen.index;
    });
  };
  pass(titlesMatchExactly, false);
  pass(titlesMatchFuzzily, true);
  return goldToDetected;
}

const harmonic = (precision: number, recall: number) => ({
  precision,
  recall,
  f1: precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall)
});

const rates = (matched: number, extra: number, count: number) => {
  const precision = matched + extra === 0 ? (count === 0 ? 1 : 0) : matched / (matched + extra);
  const recall = count === 0 ? (extra === 0 ? 1 : 0) : matched / count;
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
  return { precision, recall, f1 };
};

/** Whether the gold says anything about units: any division with a `processable` flag. */
export function goldHasUnits(gold: GoldFile): boolean {
  return gold.divisions.some((division) => division.processable !== undefined);
}

/**
 * The units comparison: detected divisions with `processable: true` against gold divisions with
 * `processable: true`, with the same title matcher. An unflagged gold division is "either way".
 */
export function compareUnits(
  detected: readonly DetectedDivision[],
  gold: GoldFile
): UnitsComparison | null {
  if (!goldHasUnits(gold)) return null;
  const goldUnits = gold.divisions.filter((division) => division.processable === true);
  const detectedUnits = detected.filter((division) => division.processable);
  const matches = matchTitles(
    goldUnits.map((division) => division.title),
    detectedUnits.map((division) => division.title)
  );
  const taken = new Set([...matches.values()].map((match) => match.index));
  const missing = goldUnits
    .filter((_, index) => !matches.has(index))
    .map((division) => division.title);
  // A gold division left unflagged in a gold that flags others is "either way" (an abstract, the
  // references): detecting it as a unit is neither asked for nor an extra.
  const unmatched = detectedUnits.filter((_, index) => !taken.has(index));
  const eitherWay = matchTitles(
    gold.divisions
      .filter((division) => division.processable === undefined)
      .map((division) => division.title),
    unmatched.map((division) => division.title)
  );
  const excused = new Set([...eitherWay.values()].map((match) => match.index));
  const extra = unmatched
    .filter((_, index) => !excused.has(index))
    .map((division) => division.title);
  return {
    count: goldUnits.length,
    detected: detectedUnits.length,
    matched: matches.size,
    missing,
    extra,
    // A gold whose unit-level divisions are all "either way" asks for no unit: what counts is how
    // few of the detected units fall outside the divisions it lists.
    ...(goldUnits.length === 0
      ? harmonic(
          excused.size + extra.length === 0 ? 1 : excused.size / (excused.size + extra.length),
          1
        )
      : rates(matches.size, extra.length, goldUnits.length))
  };
}

/** Matches gold divisions to detected ones and measures the result. */
export function compareWithGold(
  detected: readonly DetectedDivision[],
  gold: GoldFile
): GoldComparison {
  const goldToDetected = matchTitles(
    gold.divisions.map((division) => division.title),
    detected.map((division) => division.title)
  );
  const taken = new Set([...goldToDetected.values()].map((match) => match.index));

  const pairs = [...goldToDetected.entries()].sort(([left], [right]) => left - right);
  const matched = pairs.length;
  const orderViolations = matched - longestIncreasingRun(pairs.map(([, match]) => match.index));

  const differences = pairs.map(
    ([goldIndex, match]) => detected[match.index]!.level - gold.divisions[goldIndex]!.level
  );
  const goldMinLevel = Math.min(...gold.divisions.map((division) => division.level));
  const detectedMinLevel = detected.length
    ? Math.min(...detected.map((division) => division.level))
    : goldMinLevel;
  const levelOffset = differences.length
    ? modeClosestToZero(differences)
    : detectedMinLevel - goldMinLevel;
  const levelMismatches = pairs
    .filter(
      ([goldIndex, match]) =>
        detected[match.index]!.level - gold.divisions[goldIndex]!.level !== levelOffset
    )
    .map(([goldIndex, match]) => ({
      title: gold.divisions[goldIndex]!.title,
      goldLevel: gold.divisions[goldIndex]!.level,
      detectedLevel: detected[match.index]!.level
    }));
  const kindMismatches = pairs
    .filter(([goldIndex, match]) => {
      const goldKind = gold.divisions[goldIndex]!.kind;
      return goldKind !== undefined && goldKind !== detected[match.index]!.kind;
    })
    .map(([goldIndex, match]) => ({
      title: gold.divisions[goldIndex]!.title,
      goldKind: gold.divisions[goldIndex]!.kind!,
      detectedKind: detected[match.index]!.kind
    }));

  const goldMaxLevel = gold.divisions.length
    ? Math.max(...gold.divisions.map((division) => division.level))
    : 0;
  const extra = detected
    .map((division, index) => ({ division, index }))
    .filter(
      ({ division, index }) => !taken.has(index) && division.level - levelOffset <= goldMaxLevel
    )
    .map(({ division }) => division.title);
  const missing = gold.divisions
    .filter((_, index) => !goldToDetected.has(index))
    .map((division) => division.title);

  const count = gold.divisions.length;
  // Recall is asked of the divisions that shape the document (parts, chapters, sections, front and
  // back matter); a subsection the detection does not list is reported as missing, not penalized.
  const core = gold.divisions.map((division) => division.kind !== "subsection");
  const coreCount = core.filter(Boolean).length;
  const coreMatched = core.filter((isCore, index) => isCore && goldToDetected.has(index)).length;
  const fuzzy = pairs.filter(([, match]) => match.fuzzy).length;
  return {
    count,
    matched,
    exact: matched - fuzzy,
    fuzzy,
    missing,
    extra,
    orderViolations,
    levelOffset,
    levelMismatches,
    kindMismatches,
    coreCount,
    coreMatched,
    ...(coreCount === 0
      ? rates(matched, extra.length, count)
      : harmonic(rates(matched, extra.length, count).precision, coreMatched / coreCount)),
    units: compareUnits(detected, gold)
  };
}

/** Signals that need no gold: how the divisions cut the Markdown. */
export function structuralSignals(
  detected: readonly DetectedDivision[],
  markdownLength: number,
  issues: readonly string[]
): StructuralSignals {
  const ranges = detected
    .filter(
      (division) =>
        division.processable &&
        division.markdownStart !== null &&
        division.markdownEnd !== null &&
        division.markdownEnd > division.markdownStart
    )
    .map((division) => [division.markdownStart!, division.markdownEnd!] as const)
    .sort((left, right) => left[0] - right[0]);
  let covered = 0;
  let reach = 0;
  for (const [start, end] of ranges) {
    const from = Math.max(start, reach);
    if (end > from) covered += end - from;
    reach = Math.max(reach, end);
  }
  const lengths = ranges.map(([start, end]) => end - start);
  const seen = new Set<string>();
  let duplicateTitles = 0;
  for (const division of detected) {
    const folded = foldText(division.title);
    if (seen.has(folded)) duplicateTitles += 1;
    seen.add(folded);
  }
  const share = (value: number) => (markdownLength > 0 ? Math.min(1, value / markdownLength) : 0);
  return {
    divisions: detected.length,
    processable: ranges.length,
    coverage: share(covered),
    largestShare: share(lengths.length ? Math.max(...lengths) : 0),
    shortDivisions: lengths.filter((length) => length < shortDivisionChars).length,
    duplicateTitles,
    invariantIssues: issues.length
  };
}

/**
 * One document's score. A gold document passes when its navigation F1 and (when the gold flags
 * units) its units F1 reach the threshold, with no invariant issue.
 */
export function scoreDocument(input: DocumentScoreInput, threshold: ScoreThreshold): DocumentScore {
  const ran = input.status === "ok" || input.status === "invalid";
  const compared = ran ? input.divisions.filter((division) => !isUntitledLead(division)) : [];
  const gold = input.gold ? compareWithGold(compared, input.gold) : null;
  return {
    id: input.id,
    status: input.status,
    gold,
    signals: structuralSignals(ran ? input.divisions : [], input.markdownLength, input.issues),
    issues: input.issues,
    passed: gold
      ? ran &&
        input.issues.length === 0 &&
        gold.f1 >= threshold.minF1 &&
        (gold.units === null || gold.units.f1 >= threshold.minF1)
      : null
  };
}

export interface GroupingEntry {
  id: string;
  language: string;
  kind: string;
  format: string;
  area: string;
  traits: readonly string[];
}

export interface AggregateRow {
  dimension: "language" | "kind-format" | "area" | "trait";
  value: string;
  documents: number;
  goldDocuments: number;
  /** Means over the gold documents of the group; null when it has none. */
  meanPrecision: number | null;
  meanRecall: number | null;
  meanF1: number | null;
  /** Gold documents of the group whose gold flags units, and the means of their units scores. */
  unitsDocuments: number;
  meanUnitsPrecision: number | null;
  meanUnitsRecall: number | null;
  meanUnitsF1: number | null;
  belowThreshold: number;
  withInvariantIssues: number;
}

/**
 * Aggregate rows by language (plus a combined `<primary> (all)` row when several tags share a
 * primary language, as pt, pt-BR and pt-PT), kind x format, area and each trait value.
 */
export function aggregateScores(
  scores: readonly DocumentScore[],
  entries: readonly GroupingEntry[]
): AggregateRow[] {
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const groups = new Map<
    string,
    { dimension: AggregateRow["dimension"]; value: string; scores: DocumentScore[] }
  >();
  const add = (dimension: AggregateRow["dimension"], value: string, score: DocumentScore) => {
    const key = `${dimension}\u0000${value}`;
    const group = groups.get(key) ?? { dimension, value, scores: [] };
    group.scores.push(score);
    groups.set(key, group);
  };
  // "pt (all)" gathers pt, pt-BR and pt-PT when the scored documents use more than one of them.
  const primary = (language: string) => language.split("-")[0]!.toLowerCase();
  const tagsByPrimary = new Map<string, Set<string>>();
  for (const score of scores) {
    const language = byId.get(score.id)?.language;
    if (!language) continue;
    const tags = tagsByPrimary.get(primary(language)) ?? new Set<string>();
    tags.add(language);
    tagsByPrimary.set(primary(language), tags);
  }
  for (const score of scores) {
    const entry = byId.get(score.id);
    if (!entry) continue;
    add("language", entry.language, score);
    if ((tagsByPrimary.get(primary(entry.language))?.size ?? 0) > 1)
      add("language", `${primary(entry.language)} (all)`, score);
    add("kind-format", `${entry.kind}/${entry.format}`, score);
    add("area", entry.area, score);
    for (const trait of new Set(entry.traits)) add("trait", trait, score);
  }
  const order: AggregateRow["dimension"][] = ["language", "kind-format", "area", "trait"];
  return [...groups.values()]
    .map(({ dimension, value, scores: members }) => {
      const golden = members.filter((score) => score.gold);
      const mean = (pick: (gold: GoldComparison) => number) =>
        golden.length
          ? golden.reduce((total, score) => total + pick(score.gold!), 0) / golden.length
          : null;
      const withUnits = golden.filter((score) => score.gold!.units);
      const unitsMean = (pick: (units: UnitsComparison) => number) =>
        withUnits.length
          ? withUnits.reduce((total, score) => total + pick(score.gold!.units!), 0) /
            withUnits.length
          : null;
      return {
        dimension,
        value,
        documents: members.length,
        goldDocuments: golden.length,
        meanPrecision: mean((gold) => gold.precision),
        meanRecall: mean((gold) => gold.recall),
        meanF1: mean((gold) => gold.f1),
        unitsDocuments: withUnits.length,
        meanUnitsPrecision: unitsMean((units) => units.precision),
        meanUnitsRecall: unitsMean((units) => units.recall),
        meanUnitsF1: unitsMean((units) => units.f1),
        belowThreshold: golden.filter((score) => score.passed === false).length,
        withInvariantIssues: members.filter((score) => score.issues.length > 0).length
      };
    })
    .sort(
      (left, right) =>
        order.indexOf(left.dimension) - order.indexOf(right.dimension) ||
        left.value.localeCompare(right.value)
    );
}

/** The lower of a gold document's navigation and units F1. */
export function worstF1(gold: GoldComparison): number {
  return Math.min(gold.f1, gold.units?.f1 ?? 1);
}

/** Worst first: failing gold documents by their lower F1, then passing gold ones, then the rest. */
export function worstFirst(scores: readonly DocumentScore[]): DocumentScore[] {
  const rank = (score: DocumentScore) =>
    score.passed === false ? 0 : score.passed === true ? 2 : score.status === "ok" ? 3 : 1;
  return [...scores].sort(
    (left, right) =>
      rank(left) - rank(right) ||
      (left.gold ? worstF1(left.gold) : 2) - (right.gold ? worstF1(right.gold) : 2) ||
      left.signals.coverage - right.signals.coverage ||
      left.id.localeCompare(right.id)
  );
}

function longestIncreasingRun(values: readonly number[]): number {
  const tails: number[] = [];
  for (const value of values) {
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (tails[middle]! < value) low = middle + 1;
      else high = middle;
    }
    tails[low] = value;
  }
  return tails.length;
}

function modeClosestToZero(values: readonly number[]): number {
  const counts = new Map<number, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts.entries()].sort(
    ([leftValue, leftCount], [rightValue, rightCount]) =>
      rightCount - leftCount || Math.abs(leftValue) - Math.abs(rightValue) || leftValue - rightValue
  )[0]![0];
}
