/**
 * The lab's propose step, pure part: the native navigation of `native-nav.json` in the neutral
 * shape `buildStructureEvidence` reads, placed in the Markdown where the detector's own readers
 * placed it, then the evidence, the prompt and the trigger for one document. `propose.ts` does the
 * I/O. Every text here is document text: data, never instructions.
 */
import {
  assessStructure,
  nativeNavigationEntries,
  STRUCTURE_PROMPT_INSTRUCTIONS,
  STRUCTURE_REVIEW_INSTRUCTIONS,
  structureProposalJsonSchema,
  structureReadingEvidence,
  type NativeNavigationKind,
  type StructureAssessment,
  type StructureEvidence,
  type StructureEvidenceInput,
  type StructureProposalLimits
} from "@app/conversion";

import type { DigestBlock } from "./digest-core.ts";
import type { LabEntry } from "./manifest.ts";
import type { NativeNav } from "./native-nav.ts";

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

/**
 * The native navigation as neutral entries: the conversion package's (`nativeNavigationEntries`),
 * which the app's structure reading shares.
 */
export { nativeNavigationEntries };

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
  const meta = {
    kind: input.entry.kind,
    format: input.entry.format,
    title: input.entry.title,
    language: input.entry.language
  };
  // The same evidence and sheet the app's structure reading builds (`structureReadingEvidence`).
  const reading = structureReadingEvidence({
    markdown: input.markdown,
    blocks: input.blocks,
    nav: input.nav,
    detected: (input.structure?.divisions ?? []).map((division) => ({
      title: division.title,
      markdownStart: division.markdownStart,
      evidence: division.evidence
    })),
    meta,
    mode,
    ...(mode === "review" ? { review: detectedReading(input.structure) } : {}),
    ...(input.limits ? { limits: input.limits } : {})
  });
  const { evidence } = reading;
  const instructions =
    mode === "review" ? STRUCTURE_REVIEW_INSTRUCTIONS : STRUCTURE_PROMPT_INSTRUCTIONS;
  const sheet = reading.sheet.sheet;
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
      navigation: reading.native,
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
