import { toStrictJsonSchema, type AiOutputContract, type AiOutputSchema } from "@app/domain";
import { z } from "zod";

/**
 * The contract of the writer that proposes a document's divisions (`structure-proposal-writer.ts`),
 * for the import lab's `propose` and `apply` steps and the app's structure reading. The lab writes a
 * prompt file per document; the writer answers with line numbers of its evidence sheet only, never
 * titles or offsets, and code validates and maps them. Every value read from a file is validated here.
 */

/** The kinds of division an answer may name (the lab's `STRUCTURE_PROPOSAL_KINDS`). */
export const structureProposalKinds = [
  "part",
  "chapter",
  "section",
  "subsection",
  "frontmatter",
  "backmatter",
  "appendix"
] as const;

/** Bounds of the answer, the same as the lab's (`STRUCTURE_PROPOSAL_LIMITS`). */
export const structureProposalAnswerLimits = { maxDivisions: 400, noteMaxChars: 200 } as const;

/**
 * Bounds of a request, checked before any call so an oversized one never reaches the provider. The
 * lab's sheet stays under 24,000 characters and its instructions under 6,000; these leave room.
 */
export const structureProposalRequestLimits = {
  maxInstructionChars: 20_000,
  maxSheetChars: 60_000,
  /** A prompt file larger than this is refused unread (the lab's are a few tens of kilobytes). */
  maxPromptFileBytes: 1024 * 1024
} as const;

/**
 * The output a call reserves: a base for the reasoning and the object, plus a little per numbered
 * sheet line (a division object is about 20 tokens and names one line at most once), under a ceiling.
 * A backend without an output limit parameter (Codex) still plans and reserves with it.
 */
export const structureProposalOutputBudget = {
  baseTokens: 2_048,
  tokensPerLine: 24,
  maxTokens: 16_384
} as const;

/**
 * The answer: the model's JSON object, closed at every level. A level outside 1-3, an unknown kind
 * or any extra field is rejected; a note over its length is cut before validation by the writer
 * (as the lab's parser does) and rejected here.
 */
export const structureProposalAnswerSchema = z
  .object({
    divisions: z
      .array(
        z
          .object({
            line: z.number().int(),
            level: z.literal([1, 2, 3]),
            kind: z.enum(structureProposalKinds),
            unit: z.boolean()
          })
          .strict()
      )
      .max(structureProposalAnswerLimits.maxDivisions),
    confidence: z.enum(["high", "medium", "low"]),
    note: z.string().max(structureProposalAnswerLimits.noteMaxChars)
  })
  .strict();
export type StructureProposalAnswer = z.infer<typeof structureProposalAnswerSchema>;

/** The contract the call states; the AI service derives the strict schema a remote writer is sent. */
export const structureProposalOutputContract: AiOutputContract = {
  name: "structure_proposal",
  contract: structureProposalAnswerSchema
};

/** The wire schema the contract gives a remote writer (`name`, `strict`, `schema`). */
export const structureProposalWireSchema = toStrictJsonSchema(
  structureProposalAnswerSchema,
  structureProposalOutputContract.name
) as AiOutputSchema;

/** What the document is, as the lab states it; not sent to the model (the sheet's header says it). */
export const structureProposalMetaSchema = z.object({
  kind: z.enum(["book", "paper"]),
  format: z.string().min(1).max(40),
  title: z.string().max(2_000).nullish(),
  language: z.string().max(40).nullish()
});

/** What the writer takes: the lab's fixed instructions, the sheet, the schema it expects and the meta. */
export const structureProposalRequestSchema = z.object({
  instructions: z.string().trim().min(1).max(structureProposalRequestLimits.maxInstructionChars),
  sheet: z.string().trim().min(1).max(structureProposalRequestLimits.maxSheetChars),
  schema: z.record(z.string(), z.unknown()),
  meta: structureProposalMetaSchema
});
export type StructureProposalRequest = z.infer<typeof structureProposalRequestSchema>;

/** A document id as the lab names its folders: a file name, never a path. */
export const structureProposalIdSchema = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/u)
  .refine((id) => !id.includes(".."), "no dot-dot");

/**
 * One prompt file (`<id>/proposal-prompt.json`) as the lab's `propose` step writes it. Fields the
 * lab may add later are ignored; the ones the writer and the probe read are required.
 */
export const structureProposalPromptFileSchema = structureProposalRequestSchema.extend({
  id: structureProposalIdSchema,
  evidenceLines: z.number().int().nonnegative(),
  sheetCharacters: z.number().int().nonnegative(),
  trigger: z.object({ weak: z.boolean(), reasons: z.array(z.string().max(500)).max(50) })
});
export type StructureProposalPromptFile = z.infer<typeof structureProposalPromptFileSchema>;

/** Why a proposal call produced no answer. */
export const structureProposalFailureReasons = [
  /** The lab's schema is not the contract's: the two sides disagree, so nothing was sent. */
  "schema_mismatch",
  /** A sheet line is the block's end marker, so the block could not be delimited; nothing was sent. */
  "sheet_delimiter",
  /** No route serves the call. */
  "no_route",
  /** The call failed (provider, deadline, admission); the adapter retried what was transient. */
  "call_failed",
  /** The answer is not one JSON object. */
  "malformed_json",
  /** The answer is JSON that the contract rejects. */
  "schema_violation",
  /** The sheet is empty or over the request's bound: refused before any call (rules/ai.md). */
  "oversized",
  /** The catalog prompt's revision does not carry the sheet; nothing was sent. */
  "prompt_invalid"
] as const;
export type StructureProposalFailureReason = (typeof structureProposalFailureReasons)[number];

/**
 * `<answers>/<id>.meta.json`: what one call cost and how it went, with no prompt or answer text.
 * Unknown values stay null; nothing is estimated.
 */
export const structureProposalMetaFileSchema = z
  .object({
    id: structureProposalIdSchema,
    model: z.string().nullable(),
    route: z.string(),
    ok: z.boolean(),
    error: z.enum(structureProposalFailureReasons).optional(),
    /** The first line of the failure, at most 200 characters, never prompt or answer text. */
    errorMessage: z.string().max(200).optional(),
    inputTokens: z.number().int().nonnegative().nullable(),
    outputTokens: z.number().int().nonnegative().nullable(),
    reasoningTokens: z.number().int().nonnegative().nullable().optional(),
    cachedTokens: z.number().int().nonnegative().nullable().optional(),
    cost: z.number().nonnegative().nullable(),
    seconds: z.number().nonnegative(),
    attempts: z.number().int().nonnegative().nullable(),
    schemaEnforced: z.boolean(),
    schemaFallback: z.string().nullable().optional(),
    reasoningEffort: z.string().nullable().optional(),
    noteCut: z.boolean().optional(),
    aiTaskRunId: z.string().nullable().optional(),
    weak: z.boolean().optional(),
    sheetCharacters: z.number().int().nonnegative().optional(),
    /** SHA-256 of the sheet that was asked about, so an answer to an older prompt file is recognisable. */
    sheetSha256: z
      .string()
      .regex(/^[0-9a-f]{64}$/u)
      .optional(),
    evidenceLines: z.number().int().nonnegative().optional()
  })
  .strict();
export type StructureProposalMetaFile = z.infer<typeof structureProposalMetaFileSchema>;
