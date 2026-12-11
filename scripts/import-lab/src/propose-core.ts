/**
 * The lab's propose step, pure part: the native navigation of `native-nav.json` in the neutral
 * shape `buildStructureEvidence` reads, placed in the Markdown where the detector's own readers
 * placed it, then the evidence, the prompt and the trigger for one document. `propose.ts` does the
 * I/O. Every text here is document text: data, never instructions.
 */
import {
  assessStructure,
  buildStructureEvidence,
  renderStructurePrompt,
  STRUCTURE_PROPOSAL_LIMITS,
  structureProposalJsonSchema,
  type NativeNavigationEntry,
  type NativeNavigationKind,
  type StructureAssessment,
  type StructureEvidence,
  type StructureEvidenceInput,
  type StructureProposalLimits
} from "@app/conversion";

import type { DigestBlock } from "./digest-core.ts";
import type { LabEntry } from "./manifest.ts";
import type { NativeNav } from "./native-nav.ts";
import { normalizeTitle, titlesMatchExactly, titlesMatchFuzzily } from "./titles.ts";

/** What propose reads of a `structure.json` division. */
export interface SnapshotDivisionLike {
  title: string;
  /** The detector's level (0 at the top) and kind; review mode marks them on the sheet. */
  level?: number;
  kind?: string;
  metadata?: Record<string, unknown> | null;
  processable: boolean;
  markdownStart: number | null;
  markdownEnd: number | null;
  reviewStatus?: string;
  evidence?: Array<{ kind: string }>;
}

export interface SnapshotLike {
  warnings: string[];
  divisions: SnapshotDivisionLike[];
}

/** Evidence kinds the detector gives a division it placed from the native navigation. */
const nativeEvidenceKinds = new Set(["native-navigation", "native-outline"]);
/** Detected divisions looked at past the last match for the next native entry. */
const placementWindow = 60;

/**
 * The native navigation as neutral entries. An entry takes the offset of the detector's division
 * that came from the same navigation entry (same title, in order, within a window past the last
 * match); the rest are left for `buildStructureEvidence` to place by page or by title.
 */
export function nativeNavigationEntries(
  nav: NativeNav | null,
  detected: readonly SnapshotDivisionLike[]
): { kind: NativeNavigationKind; entries: NativeNavigationEntry[]; placedByDetector: number } {
  if (!nav || "error" in nav) return { kind: "none", entries: [], placedByDetector: 0 };
  let kind: NativeNavigationKind;
  let raw: Array<{ title: string; level: number; page: number | null }>;
  if (nav.format === "pdf") {
    kind = "pdf-outline";
    raw = nav.outline.entries;
  } else {
    const primary = nav.nav?.entries.length ? "nav" : nav.ncx?.entries.length ? "ncx" : null;
    kind = primary === "nav" ? "epub-nav" : primary === "ncx" ? "epub-ncx" : "none";
    raw = (primary ? nav[primary]!.entries : []).map((entry) => ({ ...entry, page: null }));
  }
  if (raw.length === 0) kind = "none";
  const placed = detected
    .filter(
      (division) =>
        division.markdownStart !== null &&
        division.evidence?.some((evidence) => nativeEvidenceKinds.has(evidence.kind))
    )
    .map((division) => ({ title: normalizeTitle(division.title), start: division.markdownStart! }));
  let cursor = 0;
  let placedByDetector = 0;
  const entries = raw.map((entry): NativeNavigationEntry => {
    const title = normalizeTitle(entry.title);
    const window = placed.slice(cursor, cursor + placementWindow);
    let found = window.findIndex((division) => titlesMatchExactly(title, division.title));
    if (found < 0)
      found = window.findIndex((division) => titlesMatchFuzzily(title, division.title));
    let markdownOffset: number | null = null;
    if (found >= 0) {
      markdownOffset = window[found]!.start;
      cursor += found + 1;
      placedByDetector += 1;
    }
    return { title: entry.title, level: entry.level, markdownOffset, page: entry.page };
  });
  return { kind, entries, placedByDetector };
}

/** propose: the model chooses from the sheet; review: it reviews the detector's marked reading. */
export type ProposeMode = "propose" | "review";
export const proposeModes: readonly ProposeMode[] = ["propose", "review"];

/** The detector's divisions and warnings as review mode's evidence reads them. */
export function detectedReading(
  structure: SnapshotLike | null
): NonNullable<StructureEvidenceInput["detected"]> {
  return {
    warnings: structure?.warnings ?? [],
    divisions: (structure?.divisions ?? []).map((division) => ({
      title: division.title,
      level: division.level ?? 0,
      kind: division.kind ?? "unknown",
      isProcessable: division.processable,
      markdownStart: division.markdownStart,
      ...(division.metadata?.derivedFrom === "untitled-lead" ? { untitled: true } : {})
    }))
  };
}

export interface ProposeInput {
  entry: Pick<LabEntry, "id" | "kind" | "format" | "language" | "title">;
  markdown: string;
  blocks: readonly DigestBlock[];
  nav: NativeNav | null;
  structure: SnapshotLike | null;
  limits?: Partial<StructureProposalLimits>;
  /** Default propose. */
  mode?: ProposeMode;
}

export interface ProposalPrompt {
  id: string;
  mode: ProposeMode;
  instructions: string;
  sheet: string;
  schema: typeof structureProposalJsonSchema;
  meta: { kind: "book" | "paper"; format: string; title: string; language: string };
  evidenceLines: number;
  sheetCharacters: number;
  candidates: StructureEvidence["candidates"];
  cuts: string[];
  navigation: { kind: NativeNavigationKind; entries: number; placedByDetector: number };
  trigger: StructureAssessment;
  /** Review mode: what the sheet marks of the detector's reading. */
  review?: StructureEvidence["review"];
}

/** The evidence, the prompt and the trigger of one document. */
export function proposeDocument(input: ProposeInput): {
  evidence: StructureEvidence;
  prompt: ProposalPrompt;
} {
  const mode = input.mode ?? "propose";
  const native = nativeNavigationEntries(input.nav, input.structure?.divisions ?? []);
  const evidence = buildStructureEvidence({
    markdown: input.markdown,
    blocks: input.blocks,
    native: { kind: native.kind, entries: native.entries },
    ...(mode === "review" ? { detected: detectedReading(input.structure) } : {}),
    ...(input.limits ? { limits: input.limits } : {})
  });
  const meta = {
    kind: input.entry.kind,
    format: input.entry.format,
    title: input.entry.title,
    language: input.entry.language
  };
  const { instructions, sheet } = renderStructurePrompt(
    evidence,
    meta,
    { ...STRUCTURE_PROPOSAL_LIMITS, ...input.limits },
    mode
  );
  const trigger = assessStructure(
    {
      warnings: input.structure?.warnings ?? [],
      divisions: (input.structure?.divisions ?? []).map((division) => ({
        isProcessable: division.processable,
        ...(division.markdownStart !== null ? { markdownStart: division.markdownStart } : {}),
        ...(division.markdownEnd !== null ? { markdownEnd: division.markdownEnd } : {}),
        ...(division.reviewStatus ? { reviewStatus: division.reviewStatus } : {})
      }))
    },
    input.markdown.length,
    { kind: input.entry.kind }
  );
  return {
    evidence,
    prompt: {
      id: input.entry.id,
      mode,
      instructions,
      sheet,
      schema: structureProposalJsonSchema,
      meta,
      evidenceLines: evidence.lines.length,
      sheetCharacters: sheet.length,
      candidates: evidence.candidates,
      cuts: evidence.cuts,
      navigation: {
        kind: native.kind,
        entries: native.entries.length,
        placedByDetector: native.placedByDetector
      },
      trigger,
      ...(evidence.review ? { review: evidence.review } : {})
    }
  };
}

/** Min, median and max of a list of numbers (0 for an empty list). */
export function spread(values: readonly number[]): { min: number; median: number; max: number } {
  const sorted = values.toSorted((left, right) => left - right);
  if (!sorted.length) return { min: 0, median: 0, max: 0 };
  const middle = sorted.length / 2;
  const median =
    sorted.length % 2 ? sorted[Math.floor(middle)]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
  return { min: sorted[0]!, median, max: sorted.at(-1)! };
}
