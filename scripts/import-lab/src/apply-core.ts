/**
 * The lab's apply step, pure part: a model's answer for one document (raw text, a fenced JSON
 * block or a JSON object) applied to its evidence, and the result as the snapshot `score` reads.
 * A parse or schema failure is a row of the report, never an exception.
 */
import {
  applyStructureProposal,
  parseStructureProposal,
  type StructureEvidence
} from "@app/conversion";
import type { DocumentDivisionCandidate } from "@app/domain";

import { validateDetection } from "./detection-report.ts";

export const proposalDetectorVersion = "structure-proposal-v1";
const previewChars = 120;

export interface ApplyRow {
  id: string;
  /** The answer parsed and matched the schema. */
  valid: boolean;
  error?: string;
  repairs: string[];
  confidence: "high" | "medium" | "low" | null;
  note: string | null;
  proposed: number;
  rejected: Array<{ line: number; reason: string }>;
  demoted: Array<{ line: number; reason: string }>;
  warnings: string[];
  divisions: number;
  units: number;
  issues: string[];
}

export interface ProposalSnapshot {
  format: "proposal";
  detectorVersion: string;
  modelLabel: string;
  warnings: string[];
  issues: string[];
  divisions: Array<
    Omit<
      DocumentDivisionCandidate,
      "id" | "parentId" | "isProcessable" | "markdownStart" | "markdownEnd"
    > & {
      markdownStart: number | null;
      markdownEnd: number | null;
      processable: boolean;
      parentTitle: string | null;
      textPreview: string;
    }
  >;
}

/** Applies one answer; the snapshot is empty (no divisions) when the answer is unusable. */
export function applyAnswer(
  id: string,
  answer: string,
  evidence: StructureEvidence,
  markdown: string,
  modelLabel: string
): { row: ApplyRow; snapshot: ProposalSnapshot } {
  const parsed = parseStructureProposal(answer);
  const empty: ProposalSnapshot = {
    format: "proposal",
    detectorVersion: proposalDetectorVersion,
    modelLabel,
    warnings: [],
    issues: [],
    divisions: []
  };
  if (!parsed.ok)
    return {
      row: {
        id,
        valid: false,
        error: parsed.error,
        repairs: [],
        confidence: null,
        note: null,
        proposed: 0,
        rejected: [],
        demoted: [],
        warnings: [],
        divisions: 0,
        units: 0,
        issues: []
      },
      snapshot: { ...empty, warnings: ["structure.proposal.invalidAnswer"] }
    };
  const result = applyStructureProposal(evidence, parsed.proposal, markdown, { modelLabel });
  const issues = validateDetection(result, markdown.length);
  const titles = new Map(result.divisions.map((division) => [division.id, division.title]));
  const snapshot: ProposalSnapshot = {
    ...empty,
    warnings: result.warnings,
    issues,
    divisions: result.divisions.map((division) => {
      const { id: _id, parentId, isProcessable, markdownStart, markdownEnd, ...rest } = division;
      void _id;
      return {
        ...rest,
        markdownStart: markdownStart ?? null,
        markdownEnd: markdownEnd ?? null,
        processable: isProcessable,
        parentTitle: parentId ? (titles.get(parentId) ?? null) : null,
        textPreview:
          markdownStart !== undefined
            ? markdown.slice(
                markdownStart,
                Math.min(markdownStart + previewChars, markdownEnd ?? Infinity)
              )
            : ""
      };
    })
  };
  return {
    row: {
      id,
      valid: true,
      repairs: parsed.repairs,
      confidence: parsed.proposal.confidence,
      note: parsed.proposal.note,
      proposed: parsed.proposal.divisions.length,
      rejected: result.rejected,
      demoted: result.demoted,
      warnings: result.warnings,
      divisions: result.divisions.length,
      units: result.divisions.filter((division) => division.isProcessable).length,
      issues
    },
    snapshot
  };
}
