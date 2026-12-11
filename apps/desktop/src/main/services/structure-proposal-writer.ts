import { createHash } from "node:crypto";

import { AiProviderError, ProviderUnavailableError, providerFailureKind } from "@app/ai";
import {
  parseSingleJsonObject,
  STRUCTURE_SHEET_BEGIN,
  STRUCTURE_SHEET_END,
  type BudgetClass
} from "@app/domain";

import type { AiPriorityInput } from "./ai-priority.js";
import type { AiService, AiTaskLogContext } from "./ai-service.js";
import { structureProposalOperation } from "./ai-task-parameters.js";
import { promptAudit, renderPrompt } from "./prompt-runtime.js";
import {
  structureProposalAnswerLimits,
  structureProposalAnswerSchema,
  structureProposalOutputBudget,
  structureProposalOutputContract,
  structureProposalRequestLimits,
  structureProposalRequestSchema,
  structureProposalWireSchema,
  type StructureProposalAnswer,
  type StructureProposalFailureReason,
  type StructureProposalRequest
} from "./structure-proposal-contract.js";

/**
 * The writer that proposes a document's divisions when the heuristics fall short (F7 import lab):
 * one structured call through the AI service, on a writer class route, with the lab's fixed
 * instructions and the evidence sheet in a delimited block. The model only chooses sheet line
 * numbers; the answer is parsed with the domain's JSON helper and validated with the contract.
 *
 * Route: `class:write-fast` by default (an `op:structure_proposal` override first, as for every
 * operation). The call is a short structured classification (a 1-4k-token sheet, a list of line
 * numbers back), the kind the class already carries (topic naming, relation typing); its deadline
 * is the class's, and in the Hybrid and Cloud presets both writer classes hold the same remote
 * writer, so the class changes the deadline, not the model. A caller may state `write-quality`.
 *
 * Parameters: reasoning low and a local writer greedy (`aiTaskBehaviorDefaults`, the profile's own
 * values win), the output reserved per sheet line (`structureProposalOutputBudget`), the content
 * language English (the note is internal and the instructions ask for English). The strict schema is
 * derived by the AI service from the contract; a backend that refuses it is answered by the
 * adapter's own fallback without the schema, which the usage reports (`schemaEnforced`, `schemaFallback`).
 *
 * Two ways in: `proposeStructureReading` (the app's structure review) renders the catalog prompt
 * `structure.propose` through the prompt runtime under the pinned revision, the sheet's two parts
 * passed as literal data; `proposeStructure` (the lab's DEV probe) sends a prompt file's own
 * instructions, which are the catalog default's text. With the default revision both send the same
 * bytes (`structure-proposal-writer.test.ts`).
 *
 * No repair call: the codebase's repairs re-ask with a catalog repair prompt that names the
 * problems, and the lab measured none. A note over its length is cut, as the lab's parser does
 * (`noteCut`); any other invalid answer fails visibly with its reason. Transient provider failures
 * are retried by the adapter, as the lanes define.
 *
 * Privacy: the sheet is document text. The routed model authorizes its provider; a caller that
 * imports a source applies its scope and exclusion filters before calling (rules/security-privacy.md).
 */

/** The lines that open and close the sheet's block; a sheet line equal to either is refused. */
export const structureSheetBegin = STRUCTURE_SHEET_BEGIN;
export const structureSheetEnd = STRUCTURE_SHEET_END;

/** The catalog prompt of the structure reading. */
export const structureReadingPromptId = "structure.propose";

export type StructureProposalClass = "write-fast" | "write-quality";

export interface StructureProposalUsage {
  provider: string | null;
  model: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  reasoningTokens: number | null;
  cachedTokens: number | null;
  /** The provider's cost when it reports one; null when unknown (a subscription route reports none). */
  cost: number | null;
  /** Wall time of the call, lane wait included. */
  seconds: number;
  /** Requests the provider received, the successful one included; null when unknown. */
  attempts: number | null;
  /** The answer came back under the strict schema. */
  schemaEnforced: boolean;
  /** Why the request went without the schema (`refused`, `refused_earlier`), else null. */
  schemaFallback: string | null;
  reasoningEffort: string | null;
  aiTaskRunId: string | null;
  /** The answer's note was over its length and was cut (the only change ever made to an answer). */
  noteCut: boolean;
}

/** Why a call failed, read from a classified provider error (never guessed from a message). */
export type StructureProposalCallCause =
  "offline" | "signed_out" | "rate_limited" | "provider_down" | "timeout";

/**
 * The cause of a failed call, from the provider error it carries (through `cause` links): the
 * breaker's outage and how the lane last failed, 401/403, 429, a connection that never reached
 * the provider, 5xx, a deadline or a stall. Undefined for anything else.
 */
export function callFailureCause(error: unknown): StructureProposalCallCause | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current !== undefined && current !== null; depth++) {
    if (current instanceof ProviderUnavailableError)
      return current.failure === "unreachable"
        ? "offline"
        : current.failure === "unauthorized"
          ? "signed_out"
          : "provider_down";
    if (current instanceof AiProviderError) {
      if (current.status === 401 || current.status === 403) return "signed_out";
      if (current.status === 429) return "rate_limited";
      if (providerFailureKind(current) === "unreachable") return "offline";
      if (current.kind === "timeout" || current.kind === "stalled") return "timeout";
      if (current.status !== undefined && current.status >= 500) return "provider_down";
      return undefined;
    }
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

export type StructureProposalOutcome =
  | { ok: true; answer: StructureProposalAnswer; usage: StructureProposalUsage }
  | {
      ok: false;
      reason: StructureProposalFailureReason;
      /** The first line of the failure, at most 200 characters; never prompt or answer text. */
      message: string;
      /** A failed call's cause, when the provider's error says it reliably. */
      cause?: StructureProposalCallCause;
      /** Null when no answer came back (nothing reported). */
      usage: StructureProposalUsage | null;
    };

export interface StructureProposalOptions {
  /** The writer class route the call states (default `write-fast`). */
  workloadClass?: StructureProposalClass;
  /** P1 for an import the person waits on (the default), P2 for a DEV measurement. */
  priority?: AiPriorityInput;
  /** Who the call spends for (default `user`: the person started the import). */
  budgetClass?: BudgetClass;
  /** `import` by default; the DEV probe states its own. */
  origin?: string;
  sourceItemId?: string;
  /** The sources the call reads for (audit); the structure reading names the document's root. */
  sourceItemIds?: string[];
  jobId?: string;
  ingestionRunId?: string;
  signal?: AbortSignal;
  now?: () => number;
  /**
   * The language the answer's note is written in. The import lab measured the reading with English
   * (the default); the app asks for the content language, so the person reads the note in theirs.
   */
  contentLanguage?: string;
}

/** The route key a call states (an `op:` override of the operation is read first). */
export function structureProposalRouteKey(workloadClass: StructureProposalClass = "write-fast") {
  return `class:${workloadClass}`;
}

/**
 * The identity of the prompt a proposal is asked with: the contract version and a hash of the
 * instructions and the delimiters, so an answer is traceable to the exact wording that produced it.
 */
export function structureProposalPromptVersion(instructions: string): string {
  const digest = createHash("sha256")
    .update(JSON.stringify([instructions, structureSheetBegin, structureSheetEnd]))
    .digest("hex");
  return `structure-proposal-v1:${digest.slice(0, 16)}`;
}

/** The text sent: the instructions as given, then the sheet as given, between the block's lines. */
export function buildStructureProposalPrompt(instructions: string, sheet: string): string {
  return `${instructions.trimEnd()}\n\n${structureSheetBegin}\n${sheet.replace(/\n+$/u, "")}\n${structureSheetEnd}`;
}

/** Numbered candidate lines on the sheet (`<n> <source> ...`). */
export function sheetLineCount(sheet: string): number {
  return sheet.match(/^\d+ /gmu)?.length ?? 0;
}

/** The output a call reserves for a sheet. */
export function structureProposalMaxOutputTokens(sheet: string): number {
  const { baseTokens, tokensPerLine, maxTokens } = structureProposalOutputBudget;
  return Math.min(maxTokens, baseTokens + tokensPerLine * sheetLineCount(sheet));
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, item]) => [key, canonical(item)])
    );
  return value;
}

/**
 * Whether the lab's schema is the contract's: the whole wire schema (`name`, `strict`, `schema`) or
 * its JSON schema alone.
 */
export function matchesStructureProposalSchema(schema: unknown): boolean {
  const stated = JSON.stringify(canonical(schema));
  return (
    stated === JSON.stringify(canonical(structureProposalWireSchema)) ||
    stated === JSON.stringify(canonical(structureProposalWireSchema.schema))
  );
}

function firstLine(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return (text.split("\n")[0] ?? "").slice(0, 200) || "failed";
}

function usageOf(
  result: Awaited<ReturnType<AiService["runDefaultTask"]>> & object,
  seconds: number
): StructureProposalUsage {
  const usage = result.tokenUsage ?? {};
  const fallback = result.requestOptions?.schemaFallback;
  const effort = result.requestOptions?.reasoningEffort;
  return {
    provider: result.providerId ?? null,
    model: result.modelId ?? null,
    inputTokens: result.inputTokens ?? null,
    outputTokens: result.outputTokens ?? null,
    reasoningTokens: usage.reasoningTokens ?? null,
    cachedTokens: usage.cachedInputTokens ?? null,
    cost: result.costEstimate ?? null,
    seconds,
    attempts: result.attempts ?? null,
    schemaEnforced: result.schemaMode === "strict" && fallback === undefined,
    schemaFallback: typeof fallback === "string" ? fallback : null,
    reasoningEffort: typeof effort === "string" ? effort : null,
    aiTaskRunId: result.aiTaskRunId ?? null,
    noteCut: false
  };
}

/**
 * Asks the routed writer for a document's divisions. Resolves to the validated answer and its
 * usage, or to the reason it failed; rejects only when `signal` aborts the call.
 */
export async function proposeStructure(
  ai: Pick<AiService, "runDefaultTask">,
  request: StructureProposalRequest,
  options: StructureProposalOptions = {}
): Promise<StructureProposalOutcome> {
  const input = structureProposalRequestSchema.parse(request);
  if (!matchesStructureProposalSchema(input.schema))
    return {
      ok: false,
      reason: "schema_mismatch",
      message: "the stated schema is not the structure proposal contract's",
      usage: null
    };
  if (hasDelimiterLine(input.sheet)) return delimiterFailure();
  return askWriter(ai, buildStructureProposalPrompt(input.instructions, input.sheet), input.sheet, {
    ...options,
    promptVersion: structureProposalPromptVersion(input.instructions)
  });
}

/** The two parts of a sheet (`renderStructureSheet`): what the document is, and its lines. */
export interface StructureReadingSheet {
  documentHeader: string;
  evidenceSheet: string;
}

/**
 * The structure reading's prompt: the catalog's `structure.propose` rendered under the pinned
 * revision, the sheet's two parts as literal data (their trailing line breaks dropped, as
 * `buildStructureProposalPrompt` drops the sheet's).
 */
export function renderStructureReadingPrompt(sheet: StructureReadingSheet): string {
  return renderPrompt(structureReadingPromptId, {
    document_header: sheet.documentHeader.replace(/\n+$/u, ""),
    evidence_sheet: sheet.evidenceSheet.replace(/\n+$/u, "")
  });
}

/**
 * The app's structure reading (the structure review asks for it): the catalog prompt with the
 * document's sheet. Resolves to the validated answer and its usage, or to the reason it failed;
 * rejects only when `signal` aborts the call. A prompt revision that no longer carries the sheet
 * is refused before the call (`prompt_invalid`): its answer could not name a line of it.
 */
export async function proposeStructureReading(
  ai: Pick<AiService, "runDefaultTask">,
  sheet: StructureReadingSheet,
  options: StructureProposalOptions = {}
): Promise<StructureProposalOutcome> {
  const whole = `${sheet.documentHeader.replace(/\n+$/u, "")}\n${sheet.evidenceSheet}`;
  if (!sheet.evidenceSheet.trim() || whole.length > structureProposalRequestLimits.maxSheetChars)
    return {
      ok: false,
      reason: "oversized",
      message: "the sheet is empty or over the request's bound",
      usage: null
    };
  if (hasDelimiterLine(whole)) return delimiterFailure();
  const prompt = renderStructureReadingPrompt(sheet);
  if (!prompt.includes(sheet.evidenceSheet.replace(/\n+$/u, "")))
    return {
      ok: false,
      reason: "prompt_invalid",
      message: "the prompt revision does not carry the evidence sheet",
      usage: null
    };
  return askWriter(ai, prompt, whole, { ...options, promptCompositions: promptAudit(prompt) });
}

function hasDelimiterLine(sheet: string): boolean {
  return sheet
    .split("\n")
    .some((line) => line.trim() === structureSheetBegin || line.trim() === structureSheetEnd);
}

function delimiterFailure(): StructureProposalOutcome {
  return {
    ok: false,
    reason: "sheet_delimiter",
    message: "a sheet line is the block's delimiter",
    usage: null
  };
}

/** One structured call with a composed prompt; the sheet sizes the output it reserves. */
async function askWriter(
  ai: Pick<AiService, "runDefaultTask">,
  prompt: string,
  sheet: string,
  options: StructureProposalOptions & {
    promptVersion?: string;
    promptCompositions?: AiTaskLogContext["promptCompositions"];
  }
): Promise<StructureProposalOutcome> {
  const now = options.now ?? Date.now;
  const context: AiTaskLogContext = {
    operation: structureProposalOperation,
    stage: "structure_proposal",
    origin: options.origin ?? "import",
    workloadClass: options.workloadClass ?? "write-fast",
    priority: options.priority ?? "P1",
    budgetClass: options.budgetClass ?? "user",
    ...(options.promptVersion ? { promptVersion: options.promptVersion } : {}),
    ...(options.promptCompositions ? { promptCompositions: options.promptCompositions } : {}),
    outputContract: structureProposalOutputContract,
    // The lab measured an English note; the app passes the content language (rules/ai.md).
    contentLanguage: options.contentLanguage ?? "en",
    ...(options.sourceItemId ? { sourceItemId: options.sourceItemId } : {}),
    ...(options.sourceItemIds?.length ? { sourceItemIds: options.sourceItemIds } : {}),
    ...(options.jobId ? { jobId: options.jobId } : {}),
    ...(options.ingestionRunId ? { ingestionRunId: options.ingestionRunId } : {})
  };
  const started = now();
  let result: Awaited<ReturnType<AiService["runDefaultTask"]>>;
  try {
    result = await ai.runDefaultTask("structured-output", prompt, context, options.signal, {
      maxOutputTokens: structureProposalMaxOutputTokens(sheet)
    });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    const cause = callFailureCause(error);
    return {
      ok: false,
      reason: "call_failed",
      message: firstLine(error),
      ...(cause ? { cause } : {}),
      usage: null
    };
  }
  if (!result)
    return { ok: false, reason: "no_route", message: "no route serves the call", usage: null };
  const usage = usageOf(result, (now() - started) / 1000);
  let parsed: unknown;
  try {
    parsed = parseSingleJsonObject(result.output);
  } catch {
    return {
      ok: false,
      reason: "malformed_json",
      message: "the answer is not one JSON object",
      usage
    };
  }
  // The lab's parser cuts a long note and keeps the answer; so does the writer, so a note never
  // costs a call. Nothing else is repaired.
  const noteCut = cutLongNote(parsed);
  const answer = structureProposalAnswerSchema.safeParse(noteCut.value);
  if (!answer.success)
    return {
      ok: false,
      reason: "schema_violation",
      // Paths and Zod's own words only: no value of the answer.
      message: answer.error.issues
        .slice(0, 3)
        .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.code}`)
        .join("; ")
        .slice(0, 200),
      usage
    };
  return { ok: true, answer: answer.data, usage: { ...usage, noteCut: noteCut.cut } };
}

/** An answer object whose note is over its length, with the note cut to it; anything else as it is. */
export function cutLongNote(value: unknown): { value: unknown; cut: boolean } {
  const { noteMaxChars } = structureProposalAnswerLimits;
  if (
    value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    typeof (value as { note?: unknown }).note === "string" &&
    (value as { note: string }).note.length > noteMaxChars
  )
    return {
      value: { ...value, note: (value as { note: string }).note.slice(0, noteMaxChars) },
      cut: true
    };
  return { value, cut: false };
}
