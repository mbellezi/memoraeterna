/**
 * Applying a model's structure proposal (see proposal.ts) and deciding when to ask for one. The
 * answer only chooses evidence lines; this module places, orders, levels, ranges and validates the
 * divisions with code, so a bad answer is repaired or rejected, never trusted.
 */
import {
  DocumentDivisionCandidateSchema,
  validateDivisionTree,
  type DocumentDivisionCandidate
} from "@app/domain";

import {
  STRUCTURE_PROPOSAL_LIMITS,
  stripMarkdownMarks,
  type EvidenceBlock,
  type EvidenceLine,
  type StructureEvidence,
  type StructureProposal,
  type StructureProposalLimits
} from "./proposal.js";
import { pageOfOffset } from "./page-alignment.js";
import { evidenceAnchorIndex, locateTitle } from "./proposal-evidence.js";
import { canonicalHeadingText, stableUuid, type StructureDetectionResult } from "./shared.js";

/** Every warning the structure detectors emit (`structure/*.ts`; a test keeps the list complete). */
export const STRUCTURE_WARNING_CODES = [
  "structure.epub.bookStructureFallback",
  "structure.epub.navigationMissing",
  "structure.epub.navigationPageLocators",
  "structure.epub.navigationUnusable",
  "structure.epub.noReliableDivisions",
  "structure.epub.overlappingProcessableDivision",
  "structure.epub.unalignedProcessableDivision",
  "structure.markdown.noHeadings",
  "structure.pdf.headingOnlyUnit",
  "structure.pdf.invalidProcessableRange",
  "structure.pdf.noProcessableDivisions",
  "structure.pdf.noReliableDivisions",
  "structure.pdf.outlineCoverageFallback",
  "structure.pdf.outlineDebrisDropped",
  "structure.pdf.outlineGuardSkipped",
  "structure.pdf.outlineNotPrinted",
  "structure.pdf.outlineNotStructure",
  "structure.pdf.outlinePrefixFromMarkdown",
  "structure.pdf.outlineTruncated",
  "structure.pdf.overlappingProcessableDivision"
] as const;

/** The detector warnings that say it found no reliable structure, fell back, or skipped a guard. */
export const WEAK_STRUCTURE_WARNING_CODES: ReadonlySet<string> = new Set([
  "structure.epub.bookStructureFallback",
  "structure.epub.navigationUnusable",
  "structure.epub.noReliableDivisions",
  "structure.markdown.noHeadings",
  "structure.pdf.noProcessableDivisions",
  "structure.pdf.noReliableDivisions",
  "structure.pdf.outlineCoverageFallback",
  "structure.pdf.outlineGuardSkipped"
] satisfies Array<(typeof STRUCTURE_WARNING_CODES)[number]>);

/** The warnings `applyStructureProposal` emits. */
export const STRUCTURE_PROPOSAL_WARNINGS = {
  evidenceMismatch: "structure.proposal.evidenceMismatch",
  tooManyDivisions: "structure.proposal.tooManyDivisions",
  unknownLine: "structure.proposal.unknownLine",
  unlocatedLine: "structure.proposal.unlocatedLine",
  emptyTitle: "structure.proposal.emptyTitle",
  duplicateOffset: "structure.proposal.duplicateOffset",
  levelsNormalized: "structure.proposal.levelsNormalized",
  nestedUnit: "structure.proposal.nestedUnitDemoted",
  headingOnlyUnit: "structure.proposal.headingOnlyUnitDemoted",
  noUnits: "structure.proposal.noUnits",
  invalidTree: "structure.proposal.invalidTree"
} as const;

export type RejectedLineReason =
  | "unknown-line"
  | "unlocated"
  | "outside-markdown"
  | "empty-title"
  | "duplicate-offset"
  | "over-limit";

export interface StructureProposalApplyOptions {
  /** Who proposed: the model's label, recorded as the divisions' evidence source. */
  modelLabel: string;
  /**
   * The page runs the evidence read (`StructureReading.pages`): each division gets the page its
   * start and its end are on. Without them a division gets only the start page of its line.
   */
  pages?: readonly EvidenceBlock[];
  limits?: Partial<StructureProposalLimits>;
}

export interface StructureProposalApplication {
  divisions: DocumentDivisionCandidate[];
  warnings: string[];
  rejected: Array<{ line: number; reason: RejectedLineReason }>;
  /** Units the code made navigation only, by evidence line. */
  demoted: Array<{ line: number; reason: "nested-unit" | "heading-only" }>;
}

/** Kinds a unit never runs into at its own level or above. */
const MATTER_KINDS: ReadonlySet<string> = new Set(["frontmatter", "backmatter"]);

interface Chosen {
  line: EvidenceLine;
  offset: number;
  title: string;
  level: number;
  kind: StructureProposal["divisions"][number]["kind"];
  unit: boolean;
  located: boolean;
}

/**
 * The title a chosen evidence line gives its division: its text without Markdown marks, or the
 * whole title of a detected line the sheet shows cut.
 */
export function proposalDivisionTitle(line: EvidenceLine): string {
  return stripMarkdownMarks(line.title ?? line.text);
}

/**
 * Turns a validated proposal into divisions: unknown or unplaceable lines are dropped (an unplaced
 * navigation or contents line is matched once to the first later heading or line of a similar
 * title), divisions are ordered by offset with one per offset, levels are closed up, ranges and
 * units are computed, and the result must pass `validateDivisionTree`.
 */
export function applyStructureProposal(
  evidence: StructureEvidence,
  proposal: StructureProposal,
  markdown: string,
  options: StructureProposalApplyOptions
): StructureProposalApplication {
  const limits = { ...STRUCTURE_PROPOSAL_LIMITS, ...options.limits };
  const W = STRUCTURE_PROPOSAL_WARNINGS;
  const warnings = new Set<string>();
  const rejected: StructureProposalApplication["rejected"] = [];
  const demoted: StructureProposalApplication["demoted"] = [];
  const nothing = (warning: string): StructureProposalApplication => ({
    divisions: [],
    warnings: [...warnings, warning],
    rejected,
    demoted
  });
  if (evidence.markdownLength !== markdown.length) return nothing(W.evidenceMismatch);

  const byNumber = new Map(evidence.lines.map((line) => [line.n, line]));
  const index = evidenceAnchorIndex(evidence);
  const used = new Set<number>();
  const budget = { comparisons: limits.maxLocateComparisons };
  const chosen: Chosen[] = [];
  let cursor = 0;
  proposal.divisions.forEach((division, position) => {
    if (position >= limits.maxProposalDivisions) {
      rejected.push({ line: division.line, reason: "over-limit" });
      warnings.add(W.tooManyDivisions);
      return;
    }
    const line = byNumber.get(division.line);
    if (!line) {
      rejected.push({ line: division.line, reason: "unknown-line" });
      warnings.add(W.unknownLine);
      return;
    }
    const title = proposalDivisionTitle(line);
    if (!/[\p{L}\p{N}]/u.test(title)) {
      rejected.push({ line: line.n, reason: "empty-title" });
      warnings.add(W.emptyTitle);
      return;
    }
    let offset = line.offset;
    if (offset === null) {
      const found = locateTitle(index, title, { from: cursor }, used, budget);
      if (found === null) {
        rejected.push({ line: line.n, reason: "unlocated" });
        warnings.add(W.unlocatedLine);
        return;
      }
      used.add(found);
      offset = evidence.anchors[found]!.offset;
    }
    if (!Number.isInteger(offset) || offset < 0 || offset >= markdown.length) {
      rejected.push({ line: line.n, reason: "outside-markdown" });
      return;
    }
    cursor = offset + 1;
    chosen.push({
      line,
      offset,
      title,
      level: division.level,
      kind: division.kind,
      unit: division.unit,
      located: line.offset === null
    });
  });

  // One division per offset: the highest level (smallest number) wins, the first on a tie. A part
  // may open with its first unit: the shallowest deeper unit of another title under a winner that
  // is not a unit stays beside it.
  const ordered: Chosen[] = [];
  const opensWith = (outer: Chosen, inner: Chosen) =>
    inner.level > outer.level &&
    inner.unit &&
    !outer.unit &&
    canonicalHeadingText(inner.title) !== canonicalHeadingText(outer.title);
  const sorted = chosen.toSorted((left, right) => left.offset - right.offset);
  for (let at = 0; at < sorted.length;) {
    let next = at;
    while (next < sorted.length && sorted[next]!.offset === sorted[at]!.offset) next += 1;
    const group = sorted.slice(at, next);
    at = next;
    const winner = group.reduce((best, item) => (item.level < best.level ? item : best));
    const opener = group
      .filter((item) => item !== winner && opensWith(winner, item))
      .reduce<Chosen | null>(
        (best, item) => (!best || item.level < best.level ? item : best),
        null
      );
    ordered.push(winner, ...(opener ? [opener] : []));
    if (group.length > (opener ? 2 : 1)) {
      warnings.add(W.duplicateOffset);
      for (const item of group)
        if (item !== winner && item !== opener)
          rejected.push({ line: item.line.n, reason: "duplicate-offset" });
    }
  }

  // Levels without gaps: the first is 1, each at most one deeper than the one before it.
  let previous = 0;
  for (const item of ordered) {
    const level = Math.max(1, Math.min(item.level, previous + 1));
    if (level !== item.level) warnings.add(W.levelsNormalized);
    item.level = level;
    previous = level;
  }

  const count = ordered.length;
  const parent: number[] = [];
  const stack: number[] = [];
  for (let at = 0; at < count; at += 1) {
    while (stack.length && ordered[stack.at(-1)!]!.level >= ordered[at]!.level) stack.pop();
    parent.push(stack.at(-1) ?? -1);
    stack.push(at);
  }
  const navigationEnd = ordered.map((item, at) => {
    for (let next = at + 1; next < count; next += 1)
      if (ordered[next]!.level <= item.level) return ordered[next]!.offset;
    return markdown.length;
  });
  const ancestors = (at: number) => {
    const list: number[] = [];
    for (let up = parent[at]!; up >= 0; up = parent[up]!) list.push(up);
    return list;
  };

  // A unit inside a unit becomes navigation; the outer one stays.
  for (let at = 0; at < count; at += 1) {
    if (ordered[at]!.unit && ancestors(at).some((up) => ordered[up]!.unit)) {
      ordered[at]!.unit = false;
      demoted.push({ line: ordered[at]!.line.n, reason: "nested-unit" });
      warnings.add(W.nestedUnit);
    }
  }

  // Unit ranges: to the next unit, the end of its parent, or the next division at its level or
  // above that holds units or is front or back matter (the last chapter never swallows the notes
  // or the index, a paper's last section never its references); a unit runs on through the
  // navigation nested in it. A unit holding only its heading line becomes navigation, and repeat.
  const unitEnds = new Map<number, number>();
  for (let pass = 0; pass <= count; pass += 1) {
    const holdsUnit = new Array<boolean>(count).fill(false);
    for (let at = 0; at < count; at += 1)
      if (ordered[at]!.unit) for (const up of ancestors(at)) holdsUnit[up] = true;
    unitEnds.clear();
    let changed = false;
    for (let at = 0; at < count; at += 1) {
      const item = ordered[at]!;
      if (!item.unit) continue;
      let end = parent[at]! >= 0 ? navigationEnd[parent[at]!]! : markdown.length;
      for (let next = at + 1; next < count; next += 1) {
        const other = ordered[next]!;
        if (other.offset >= end) break;
        if (
          other.unit ||
          (other.level <= item.level && (holdsUnit[next] || MATTER_KINDS.has(other.kind)))
        ) {
          end = other.offset;
          break;
        }
      }
      // A run-in label's text goes on on its line; a division under no heading is all body.
      const bodyFrom = item.line.untitled
        ? item.offset
        : item.line.runIn
          ? item.offset + item.line.text.length
          : null;
      if (!holdsText(markdown, item.offset, end, limits.minUnitBodyLetters, bodyFrom)) {
        item.unit = false;
        demoted.push({ line: item.line.n, reason: "heading-only" });
        warnings.add(W.headingOnlyUnit);
        changed = true;
        continue;
      }
      unitEnds.set(at, end);
    }
    if (!changed) break;
  }
  if (unitEnds.size === 0) return nothing(W.noUnits);

  const occurrences = new Map<string, number>();
  const ids = ordered.map((item) => {
    const key = canonicalHeadingText(item.title);
    const occurrence = occurrences.get(key) ?? 0;
    occurrences.set(key, occurrence + 1);
    return stableUuid(`structure-proposal:${key}:${occurrence}`);
  });
  const pageAt = options.pages ? pageOfOffset(options.pages) : null;
  // The pages a division runs over, read at its offsets as the evidence read its lines' pages.
  const pagesOf = (
    item: Chosen,
    start: number,
    end: number
  ): { startPage?: number; endPage?: number } => {
    if (!pageAt)
      return item.line.page !== undefined && !item.located ? { startPage: item.line.page } : {};
    const startPage = pageAt(start);
    if (startPage === null) return {};
    // The end page is the page of the division's last letter or digit (its blocks are found by them).
    let last = end - 1;
    while (last > start && !/[\p{L}\p{N}]/u.test(markdown[last]!)) last -= 1;
    const endPage = end > start ? pageAt(last) : null;
    return { startPage, endPage: Math.max(startPage, endPage ?? startPage) };
  };
  const divisions = ordered.map((item, at): DocumentDivisionCandidate => {
    const start = item.offset;
    const end = unitEnds.get(at) ?? navigationEnd[at]!;
    const score = limits.divisionConfidence;
    return {
      id: ids[at]!,
      parentId: parent[at]! >= 0 ? ids[parent[at]!]! : null,
      kind: item.kind,
      title: item.title,
      level: item.level - 1,
      position: at,
      startSelector: { format: "markdown", offset: start },
      endSelector: { format: "markdown", offset: end },
      ...pagesOf(item, start, end),
      markdownStart: start,
      markdownEnd: end,
      confidence: score,
      evidence: [
        {
          kind: "ai-proposal",
          source: options.modelLabel,
          score,
          metadata: {
            line: item.line.n,
            evidenceSource: item.line.source,
            proposalConfidence: proposal.confidence,
            ...(item.located ? { locatedBy: "title" } : {})
          }
        }
      ],
      reviewStatus: "proposed",
      isProcessable: unitEnds.has(at),
      // A detected line for body text under no heading stays what the detector called it.
      metadata: {
        derivedFrom: item.line.untitled ? "untitled-lead" : "ai-proposal",
        evidenceLine: item.line.n
      }
    };
  });

  const schemaValid = divisions.every(
    (division) => DocumentDivisionCandidateSchema.safeParse(division).success
  );
  if (
    !schemaValid ||
    validateDivisionTree(divisions).length > 0 ||
    !unitsDisjoint(divisions, markdown.length)
  )
    return nothing(W.invalidTree);
  return { divisions, warnings: [...warnings], rejected, demoted };
}

/**
 * Whether the text after a division's first line (after its label, for a label run into its
 * paragraph) holds enough letters or digits.
 */
function holdsText(
  markdown: string,
  start: number,
  end: number,
  minLetters: number,
  bodyFrom: number | null
): boolean {
  const lineEnd = markdown.indexOf("\n", start);
  let from = bodyFrom ?? (lineEnd < 0 || lineEnd >= end ? end : lineEnd + 1);
  let letters = 0;
  for (; from < end && letters < minLetters; from += 1)
    if (/[\p{L}\p{N}]/u.test(markdown[from]!)) letters += 1;
  return letters >= minLetters;
}

function unitsDisjoint(divisions: readonly DocumentDivisionCandidate[], length: number): boolean {
  const units = divisions
    .filter((division) => division.isProcessable)
    .toSorted((left, right) => left.markdownStart! - right.markdownStart!);
  return units.every(
    (unit, at) =>
      unit.markdownStart! >= 0 &&
      unit.markdownEnd! <= length &&
      unit.markdownEnd! > unit.markdownStart! &&
      (at === 0 || unit.markdownStart! >= units[at - 1]!.markdownEnd!)
  );
}

// ---------------------------------------------------------------------------------------------
// The trigger

export interface StructureAssessment {
  weak: boolean;
  reasons: string[];
}

/** What the trigger reads of a detection (a `StructureDetectionResult` fits). */
export interface StructureAssessmentInput {
  divisions: ReadonlyArray<
    Pick<StructureDetectionResult["divisions"][number], "isProcessable"> & {
      markdownStart?: number | undefined;
      markdownEnd?: number | undefined;
      reviewStatus?: string;
    }
  >;
  warnings: readonly string[];
}

/**
 * Whether the heuristics fell short and a model proposal should be asked for: no divisions, no
 * unit, a no-structure/fallback warning, units covering too little of the text, a long book in
 * one unit or one dominant unit, a long paper with fewer than two units.
 */
export function assessStructure(
  detection: StructureAssessmentInput,
  markdownLength: number,
  meta: { kind: "book" | "paper" | "periodical" | "other" },
  limitsOverride?: Partial<StructureProposalLimits>
): StructureAssessment {
  const limits = { ...STRUCTURE_PROPOSAL_LIMITS, ...limitsOverride };
  const reasons: string[] = [];
  if (detection.divisions.length === 0) reasons.push("no-divisions");
  const ranges = detection.divisions
    .filter(
      (division) =>
        division.isProcessable &&
        division.reviewStatus !== "rejected" &&
        division.markdownStart !== undefined &&
        division.markdownEnd !== undefined &&
        division.markdownEnd > division.markdownStart
    )
    .map((division) => [division.markdownStart!, division.markdownEnd!] as const)
    .sort((left, right) => left[0] - right[0]);
  if (detection.divisions.length > 0 && ranges.length === 0) reasons.push("no-units");
  for (const warning of new Set(detection.warnings))
    if (WEAK_STRUCTURE_WARNING_CODES.has(warning)) reasons.push(`warning:${warning}`);
  if (ranges.length > 0 && markdownLength > 0) {
    let covered = 0;
    let reach = 0;
    for (const [start, end] of ranges) {
      const from = Math.max(start, reach);
      if (end > from) covered += end - from;
      reach = Math.max(reach, end);
    }
    if (covered / markdownLength < limits.minUnitCoverage) reasons.push("low-unit-coverage");
    const largest = Math.max(...ranges.map(([start, end]) => end - start));
    if (meta.kind === "book" && markdownLength > limits.longBookChars) {
      if (ranges.length === 1) reasons.push("long-book-single-unit");
      else if (largest / markdownLength > limits.bookMaxUnitShare)
        reasons.push("long-book-dominant-unit");
    }
    if (
      meta.kind === "paper" &&
      markdownLength > limits.longPaperChars &&
      ranges.length < limits.paperMinUnits
    )
      reasons.push("long-paper-few-units");
  }
  return { weak: reasons.length > 0, reasons };
}
