/*
 * Runbook: the structure-proposal probe (DEV only, F7 import lab).
 *
 * Runs the division writer (`structure-proposal-writer.ts`) over the prompt files the lab's `propose`
 * step wrote (`<proposals>/<id>/proposal-prompt.json`), one document after another through the normal
 * AI service and the cassette, and writes `<answers>/<id>.json` (the validated answer),
 * `<answers>/<id>.meta.json` (model, route, tokens, cost when known, seconds, schema) as each call
 * finishes, and `<answers>/run-report.json` after each document. Both folders must be absolute and
 * inside the checkout's `.cache/`. Nothing is imported and no job runs; only AI audit rows are written.
 * Logs carry ids and counts only, never prompt or answer text (the cassette holds both, under .cache).
 *
 * From the repository root, on a cloned profile signed in to the writer (no other Memora process may
 * use it), with a fresh cassette folder in record mode and a cap on live tokens:
 *
 *   MEMORA_USER_DATA_DIR=/Users/marcosbellezi/Projetos/memoraeterna/.cache/import-lab/signin/clone \
 *   MEMORA_AI_CASSETTE=record MEMORA_AI_CASSETTE_DIR=.cache/import-lab/cassettes/structure-luna \
 *   MEMORA_GOLDEN_RUN=scripts/golden/manifest.json \
 *   MEMORA_GOLDEN_STRUCTURE_PROPOSALS=/Users/marcosbellezi/Projetos/memoraeterna/.cache/import-lab/out \
 *   MEMORA_GOLDEN_STRUCTURE_ANSWERS=/Users/marcosbellezi/Projetos/memoraeterna/.cache/import-lab/answers-luna \
 *   MEMORA_GOLDEN_MAX_TOKENS=1500000 MEMORA_GOLDEN_EXIT=1 \
 *   MEMORA_WINDOW_BACKGROUND=1 MEMORA_DEV_BACKGROUND=1 \
 *   npm run dev -w @app/desktop
 *
 * Optional: MEMORA_GOLDEN_STRUCTURE_ONLY=id,id (only these documents), MEMORA_GOLDEN_STRUCTURE_WEAK_ONLY=1
 * (only documents whose heuristics the lab found weak), MEMORA_GOLDEN_STRUCTURE_FORCE=1 (ask again for
 * documents that already have an answer; a call the cassette already recorded is served from it, so a
 * fresh live answer needs a new cassette folder), MEMORA_GOLDEN_STRUCTURE_CLASS=write-quality (the
 * other writer class; `write-fast` by default). The run is resumable: run the same command again and
 * documents with an answer are skipped, while the cassette serves the calls it already recorded.
 * It stops cleanly at the cap (`status: token_limit`, no file written for the refused document);
 * MEMORA_GOLDEN_MAX_TOKENS_FILE raises the cap while it runs (`golden-token-cap.ts`).
 * `.cache/golden/runs/<time>/summary.json` gets the run report's counts, as for the other probes.
 */
import { createHash } from "node:crypto";
import { lstat, mkdir, readFile, readdir, realpath, rename, rm, writeFile } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";

import type { AiCassetteStats } from "@app/ai";

import type { AiService } from "./ai-service.js";
import {
  structureProposalIdSchema,
  structureProposalMetaFileSchema,
  structureProposalPromptFileSchema,
  structureProposalRequestLimits,
  type StructureProposalMetaFile
} from "./structure-proposal-contract.js";
import {
  proposeStructure,
  structureProposalRouteKey,
  type StructureProposalClass
} from "./structure-proposal-writer.js";
import { insideCache } from "./topics-e2e/codex-writer.js";

export const structureProbeKnobs = {
  proposals: "MEMORA_GOLDEN_STRUCTURE_PROPOSALS",
  answers: "MEMORA_GOLDEN_STRUCTURE_ANSWERS",
  only: "MEMORA_GOLDEN_STRUCTURE_ONLY",
  weakOnly: "MEMORA_GOLDEN_STRUCTURE_WEAK_ONLY",
  force: "MEMORA_GOLDEN_STRUCTURE_FORCE",
  workloadClass: "MEMORA_GOLDEN_STRUCTURE_CLASS"
} as const;

export const structurePromptFileName = "proposal-prompt.json";
export const structureRunReportName = "run-report.json";
/** Calls that failed in a row (provider, deadline) before the run stops. */
export const maxConsecutiveCallFailures = 5;

export interface StructureProbePlan {
  proposals: string;
  answers: string;
  only: string[] | null;
  weakOnly: boolean;
  force: boolean;
  workloadClass: StructureProposalClass;
}

function flag(env: Readonly<Record<string, string | undefined>>, name: string): boolean {
  const raw = env[name]?.trim();
  if (!raw || raw === "0") return false;
  if (raw === "1") return true;
  throw new Error(`${name} must be 1 (or unset)`);
}

function cacheFolder(
  env: Readonly<Record<string, string | undefined>>,
  name: string,
  workspaceRoot: string
): string {
  const raw = env[name]?.trim();
  if (!raw) throw new Error(`${name} is required with ${structureProbeKnobs.proposals}`);
  if (!isAbsolute(raw)) throw new Error(`${name} must be an absolute path`);
  const path = resolve(raw);
  if (!insideCache(workspaceRoot, path))
    throw new Error(`${name} must be a folder inside ${join(workspaceRoot, ".cache")}`);
  return path;
}

/** Reads MEMORA_GOLDEN_STRUCTURE_*; null when the probe is not requested. */
export function readStructureProbePlan(
  env: Readonly<Record<string, string | undefined>>,
  workspaceRoot: string
): StructureProbePlan | null {
  if (!env[structureProbeKnobs.proposals]?.trim()) {
    for (const name of Object.values(structureProbeKnobs))
      if (env[name]?.trim())
        throw new Error(`${name} only applies with ${structureProbeKnobs.proposals}`);
    return null;
  }
  const proposals = cacheFolder(env, structureProbeKnobs.proposals, workspaceRoot);
  const answers = cacheFolder(env, structureProbeKnobs.answers, workspaceRoot);
  if (proposals === answers)
    throw new Error(`${structureProbeKnobs.answers} must not be the proposals folder`);
  const only = (env[structureProbeKnobs.only] ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  for (const id of only)
    if (!structureProposalIdSchema.safeParse(id).success)
      throw new Error(`${structureProbeKnobs.only} holds an invalid document id: ${id}`);
  const rawClass = env[structureProbeKnobs.workloadClass]?.trim() || "write-fast";
  if (rawClass !== "write-fast" && rawClass !== "write-quality")
    throw new Error(`${structureProbeKnobs.workloadClass} must be write-fast or write-quality`);
  return {
    proposals,
    answers,
    only: only.length ? [...new Set(only)] : null,
    weakOnly: flag(env, structureProbeKnobs.weakOnly),
    force: flag(env, structureProbeKnobs.force),
    workloadClass: rawClass
  };
}

export type StructureProbeStatus =
  "completed" | "completed_with_failures" | "token_limit" | "cancelled" | "failed";

export interface StructureProbeDocument extends Omit<StructureProposalMetaFile, "errorMessage"> {
  /** Answered by an earlier run (its meta file read back), not called now. */
  skipped: boolean;
}

interface Spread {
  min: number;
  median: number;
  max: number;
}

export interface StructureProbeReport {
  format: "memora-structure-proposal-run";
  version: 1;
  status: StructureProbeStatus;
  error?: string;
  startedAt: string;
  finishedAt: string | null;
  route: string;
  workloadClass: StructureProposalClass;
  selection: { only: string[] | null; weakOnly: boolean; force: boolean };
  counts: {
    /** Folders holding a prompt file. */
    found: number;
    /** Ids of MEMORA_GOLDEN_STRUCTURE_ONLY with no prompt file. */
    missing: number;
    /** Prompt files that did not validate (never called). */
    invalid: number;
    selected: number;
    /** Selected documents that already had an answer. */
    skipped: number;
    called: number;
    ok: number;
    failed: number;
    byReason: Record<string, number>;
    schemaEnforced: number;
    schemaFallback: number;
  };
  /** Over every document with a meta file (this run's calls and the skipped ones). */
  tokens: {
    input: number;
    output: number;
    reasoning: number | null;
    cached: number | null;
    perDocument: { input: Spread | null; output: Spread | null; reasoning: Spread | null };
  };
  /** The sum of the reported costs; null when any call's cost is unknown. */
  cost: number | null;
  seconds: { median: number | null; max: number | null };
  models: Record<string, number>;
  invalidFiles: string[];
  documents: StructureProbeDocument[];
}

export interface StructureProbeDeps {
  ai: Pick<AiService, "runDefaultTask">;
  workspaceRoot: string;
  /** The run's cassette: its refusals and live tokens stop the run at the cap. */
  cassette?: {
    stats(): Pick<AiCassetteStats, "mode" | "liveTokens" | "maxLiveTokens"> & {
      tokenLimitRefusals?: number;
    };
  } | null;
  log?: (event: string, data?: Record<string, unknown>) => void;
  now?: () => Date;
  signal?: AbortSignal;
}

/** A folder's real path, which must still lie inside the checkout's `.cache`. */
async function realInsideCache(workspaceRoot: string, path: string, name: string) {
  const root = await realpath(workspaceRoot);
  const real = await realpath(path);
  if (!insideCache(root, real)) throw new Error(`${name} resolves outside ${join(root, ".cache")}`);
  return real;
}

async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch {
    return false;
  }
}

/** A meta file as the report lists it: without the failure's message. */
function reportDocument(meta: StructureProposalMetaFile, skipped: boolean): StructureProbeDocument {
  const document: Partial<StructureProposalMetaFile> = { ...meta };
  delete document.errorMessage;
  return { ...(document as Omit<StructureProposalMetaFile, "errorMessage">), skipped };
}

/** A JSON file's value; null when it cannot be read or parsed. */
async function readJson(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as unknown;
  } catch {
    return null;
  }
}

/** Writes a file whole or not at all: a temporary sibling, then a rename. */
async function writeAtomically(path: string, value: unknown) {
  const temporary = `${path}.partial`;
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`);
  await rename(temporary, path);
}

function spread(values: number[]): Spread | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
  return { min: sorted[0]!, median, max: sorted.at(-1)! };
}

function summarize(report: StructureProbeReport) {
  const documents = report.documents;
  const known = <T>(values: Array<T | null | undefined>) =>
    values.filter((value): value is T => value !== null && value !== undefined);
  const input = known(documents.map((document) => document.inputTokens));
  const output = known(documents.map((document) => document.outputTokens));
  const reasoning = known(documents.map((document) => document.reasoningTokens));
  const cached = known(documents.map((document) => document.cachedTokens));
  const answered = documents.filter((document) => document.model !== null);
  report.tokens = {
    input: input.reduce((sum, value) => sum + value, 0),
    output: output.reduce((sum, value) => sum + value, 0),
    reasoning: reasoning.length ? reasoning.reduce((sum, value) => sum + value, 0) : null,
    cached: cached.length ? cached.reduce((sum, value) => sum + value, 0) : null,
    perDocument: { input: spread(input), output: spread(output), reasoning: spread(reasoning) }
  };
  report.cost =
    answered.length && answered.every((document) => document.cost !== null)
      ? answered.reduce((sum, document) => sum + (document.cost ?? 0), 0)
      : null;
  const seconds = spread(answered.map((document) => document.seconds));
  report.seconds = { median: seconds?.median ?? null, max: seconds?.max ?? null };
  report.models = {};
  for (const document of answered)
    report.models[document.model!] = (report.models[document.model!] ?? 0) + 1;
  report.counts.ok = documents.filter((document) => document.ok).length;
  report.counts.failed = documents.filter((document) => !document.ok).length;
  report.counts.byReason = {};
  for (const document of documents)
    if (document.error)
      report.counts.byReason[document.error] = (report.counts.byReason[document.error] ?? 0) + 1;
  report.counts.schemaEnforced = answered.filter((document) => document.schemaEnforced).length;
  report.counts.schemaFallback = answered.filter((document) => document.schemaFallback).length;
}

/** The cassette refused a call at the cap, or the live tokens reached it. */
function atCap(
  stats: ReturnType<NonNullable<StructureProbeDeps["cassette"]>["stats"]> | undefined
) {
  if (!stats || stats.mode !== "record") return false;
  if ((stats.tokenLimitRefusals ?? 0) > 0) return true;
  return stats.maxLiveTokens !== null && stats.liveTokens >= stats.maxLiveTokens;
}

/**
 * Runs the writer over the selected prompt files, one at a time. Resolves to the run report, which
 * is also written to the answers folder after every document; rejects never (a failure before the
 * first call is the report's `failed` status).
 */
export async function runStructureProposalProbe(
  plan: StructureProbePlan,
  deps: StructureProbeDeps
): Promise<StructureProbeReport> {
  const now = deps.now ?? (() => new Date());
  const log = deps.log ?? (() => {});
  const report: StructureProbeReport = {
    format: "memora-structure-proposal-run",
    version: 1,
    status: "completed",
    startedAt: now().toISOString(),
    finishedAt: null,
    route: structureProposalRouteKey(plan.workloadClass),
    workloadClass: plan.workloadClass,
    selection: { only: plan.only, weakOnly: plan.weakOnly, force: plan.force },
    counts: {
      found: 0,
      missing: 0,
      invalid: 0,
      selected: 0,
      skipped: 0,
      called: 0,
      ok: 0,
      failed: 0,
      byReason: {},
      schemaEnforced: 0,
      schemaFallback: 0
    },
    tokens: {
      input: 0,
      output: 0,
      reasoning: null,
      cached: null,
      perDocument: { input: null, output: null, reasoning: null }
    },
    cost: null,
    seconds: { median: null, max: null },
    models: {},
    invalidFiles: [],
    documents: []
  };
  let answers: string | null = null;
  const publish = async () => {
    summarize(report);
    if (answers) await writeAtomically(join(answers, structureRunReportName), report);
  };
  try {
    const proposals = await realInsideCache(
      deps.workspaceRoot,
      plan.proposals,
      structureProbeKnobs.proposals
    );
    await mkdir(plan.answers, { recursive: true });
    answers = await realInsideCache(deps.workspaceRoot, plan.answers, structureProbeKnobs.answers);
    const folders = (await readdir(proposals, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .filter((name) => structureProposalIdSchema.safeParse(name).success)
      .sort();
    const found: string[] = [];
    for (const id of folders) {
      const file = await lstat(join(proposals, id, structurePromptFileName)).catch(() => null);
      if (file?.isFile()) found.push(id);
    }
    report.counts.found = found.length;
    const wanted = plan.only ?? found;
    report.counts.missing = wanted.filter((id) => !found.includes(id)).length;
    const selected = [];
    for (const id of wanted.filter((candidate) => found.includes(candidate))) {
      const path = join(proposals, id, structurePromptFileName);
      const parsed =
        (await lstat(path)).size > structureProposalRequestLimits.maxPromptFileBytes
          ? null
          : structureProposalPromptFileSchema.safeParse(await readJson(path));
      if (!parsed?.success || parsed.data.id !== id) {
        report.counts.invalid += 1;
        report.invalidFiles.push(id);
        continue;
      }
      if (plan.weakOnly && !parsed.data.trigger.weak) continue;
      selected.push(parsed.data);
    }
    report.counts.selected = selected.length;
    log("structure_probe", {
      found: report.counts.found,
      selected: selected.length,
      missing: report.counts.missing,
      invalid: report.counts.invalid,
      route: report.route
    });
    let consecutiveFailures = 0;
    for (const prompt of selected) {
      const answerPath = join(answers, `${prompt.id}.json`);
      const metaPath = join(answers, `${prompt.id}.meta.json`);
      if (!plan.force && (await exists(answerPath))) {
        report.counts.skipped += 1;
        const earlier = structureProposalMetaFileSchema.safeParse(await readJson(metaPath));
        if (earlier.success) report.documents.push(reportDocument(earlier.data, true));
        continue;
      }
      deps.signal?.throwIfAborted();
      if (atCap(deps.cassette?.stats())) {
        report.status = "token_limit";
        break;
      }
      // An answer asked again replaces the earlier one only when it succeeds.
      if (plan.force) await rm(answerPath, { force: true });
      const refusalsBefore = deps.cassette?.stats().tokenLimitRefusals ?? 0;
      const outcome = await proposeStructure(deps.ai, prompt, {
        workloadClass: plan.workloadClass,
        priority: "P2",
        budgetClass: "user",
        origin: "golden",
        ...(deps.signal ? { signal: deps.signal } : {})
      });
      // The cassette refused the call at the cap: nothing was sent, so nothing is written for it.
      if ((deps.cassette?.stats().tokenLimitRefusals ?? 0) > refusalsBefore) {
        report.status = "token_limit";
        log("structure_token_limit", { id: prompt.id });
        break;
      }
      report.counts.called += 1;
      const usage = outcome.usage;
      const meta: StructureProposalMetaFile = {
        id: prompt.id,
        model: usage?.model ? `${usage.provider ?? "unknown"}/${usage.model}` : null,
        route: report.route,
        ok: outcome.ok,
        ...(outcome.ok ? {} : { error: outcome.reason, errorMessage: outcome.message }),
        inputTokens: usage?.inputTokens ?? null,
        outputTokens: usage?.outputTokens ?? null,
        reasoningTokens: usage?.reasoningTokens ?? null,
        cachedTokens: usage?.cachedTokens ?? null,
        cost: usage?.cost ?? null,
        seconds: Math.round((usage?.seconds ?? 0) * 1000) / 1000,
        attempts: usage?.attempts ?? null,
        schemaEnforced: usage?.schemaEnforced ?? false,
        schemaFallback: usage?.schemaFallback ?? null,
        reasoningEffort: usage?.reasoningEffort ?? null,
        noteCut: usage?.noteCut ?? false,
        aiTaskRunId: usage?.aiTaskRunId ?? null,
        weak: prompt.trigger.weak,
        sheetCharacters: prompt.sheetCharacters,
        sheetSha256: createHash("sha256").update(prompt.sheet).digest("hex"),
        evidenceLines: prompt.evidenceLines
      };
      if (outcome.ok) await writeAtomically(answerPath, outcome.answer);
      await writeAtomically(metaPath, structureProposalMetaFileSchema.parse(meta));
      report.documents.push(reportDocument(meta, false));
      log("structure_document", {
        id: prompt.id,
        ok: outcome.ok,
        ...(outcome.ok
          ? { divisions: outcome.answer.divisions.length }
          : { reason: outcome.reason }),
        inputTokens: meta.inputTokens,
        outputTokens: meta.outputTokens,
        reasoningTokens: meta.reasoningTokens,
        seconds: meta.seconds,
        schemaEnforced: meta.schemaEnforced
      });
      await publish();
      consecutiveFailures =
        !outcome.ok && (outcome.reason === "call_failed" || outcome.reason === "no_route")
          ? consecutiveFailures + 1
          : 0;
      if (!outcome.ok && outcome.reason === "no_route") {
        report.status = "failed";
        report.error = "no route serves the structure proposal call";
        break;
      }
      if (consecutiveFailures >= maxConsecutiveCallFailures) {
        report.status = "completed_with_failures";
        report.error = `${maxConsecutiveCallFailures} calls failed in a row`;
        break;
      }
      if (atCap(deps.cassette?.stats())) {
        report.status = "token_limit";
        break;
      }
    }
  } catch (error) {
    if (deps.signal?.aborted) report.status = "cancelled";
    else {
      report.status = "failed";
      report.error = (error instanceof Error ? error.message : String(error))
        .split("\n")[0]!
        .slice(0, 300);
    }
  }
  summarize(report);
  if (report.status === "completed" && report.counts.failed > 0)
    report.status = "completed_with_failures";
  report.finishedAt = now().toISOString();
  try {
    await publish();
  } catch (error) {
    log("structure_report_failed", {
      error: (error instanceof Error ? error.message : String(error)).split("\n")[0]!.slice(0, 200)
    });
  }
  log("structure_done", {
    status: report.status,
    called: report.counts.called,
    ok: report.counts.ok,
    failed: report.counts.failed,
    skipped: report.counts.skipped,
    inputTokens: report.tokens.input,
    outputTokens: report.tokens.output
  });
  return report;
}
