/**
 * Arm validity (spec 4.3 "Validity", "Per-arm cap"; `docs/kpi-f6.md` "Arm validity (D16)"; F6 T182). Pure: it reads an
 * arm's golden summary, its export and its app log, and says whether the arm counts or is void, and why.
 *
 * An arm is VOID (and runs again once; a second void makes the comparison inconclusive) when:
 *   - a provider incident occurred, classified from the call log: a stall, an open breaker, a 429 or 5xx, retry
 *     exhaustion. A failed call row whose error says so, a breaker moving to open in the app log, or a record retry
 *     that gave up. A transient failure the record's retry answered is not an incident (it left no failed row), and is
 *     reported;
 *   - it stopped on its per-arm token cap (`token_limit`; its rerun runs with the cap doubled, and this is not a
 *     provider incident);
 *   - an arm that is not A1 made a live call of `atomic_note_generation`, `atomic_note_repair` or an embedding (the note
 *     layer must be A1's); live ranker decide and relation typing calls are allowed and counted;
 *   - any matching stage was skipped for `waiting_for_decider` (or a decider never available), or the arm has 0 note
 *     relations where A1 has some;
 *   - A1 only: its cassette is not `replayable` (a failed AI call leaves no entry, so a replay would run its job in
 *     another order, `firstrun-e2e/assertions.ts`).
 * It is REFUSED, not judged, when the arm's record is not what it claims: a run that failed or diverged, a replay
 * instead of a record, a cap that is not the registered one (or its double after a `token_limit`), a cap the run did
 * not run under, or a summary without the digests the guards read. A cap raised while the arm ran (F6 D54, a cap file)
 * is neither: the run starts under the registered cap and its summary lists the raises; the arm stays valid.
 */
import { defaultDecisionsLimits } from "@app/ai";

import { goldenRecordLanesName } from "../../apps/desktop/src/main/services/topics-e2e/record-retry.ts";
import { waitingForDeciderSkipReason } from "@app/domain";
import { z } from "zod";

import type { ArmExport, ExportCall } from "./ingestion-ab-export.ts";
import {
  armSpecs,
  noteLayerEmbeddingOperations,
  noteLayerOperations,
  type ArmName
} from "./ingestion-ab-registration.ts";

export class ArmInputError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = "ArmInputError";
  }
}

/**
 * The paid Decisions route was used (D53 R8): a HARD STOP of the whole A/B, never a rerun, because a second attempt
 * would spend on the paid API again. No validity is filed; the report writes `paid-route.json` and every arm refuses.
 */
export class PaidRouteError extends ArmInputError {
  public readonly rows: number;
  public readonly tokens: number;
  public constructor(message: string, rows: number, tokens: number) {
    super(message);
    this.name = "PaidRouteError";
    this.rows = rows;
    this.tokens = tokens;
  }
}

/**
 * A record that is not what the launch or the build promised (a replay instead of a record, no record lanes, a cap that
 * is not the registered one): it would repeat on a rerun, so it is a named hard stop for the arm, not a void.
 */
export class ArmConfigurationError extends ArmInputError {
  public constructor(message: string) {
    super(message);
    this.name = "ArmConfigurationError";
  }
}

/**
 * A note or embedding call with no monitoring row: whether the cassette served it is unknown, so the arm is neither
 * void nor valid. The tools refuse to read it (the monitoring gap is looked at, not rerun away).
 */
export class UnrecordedCallsError extends ArmInputError {
  public constructor(message: string) {
    super(message);
    this.name = "UnrecordedCallsError";
  }
}

const digestSchema = z
  .object({ count: z.number().int().nonnegative(), sha256: z.string() })
  .passthrough();

/** What the tools read of the golden runner's `summary.json` (the rest is passed through untouched). */
export const goldenSummaryFactsSchema = z
  .object({
    format: z.literal("memora-golden-run"),
    version: z.literal(1),
    status: z.string(),
    error: z.string().optional(),
    /** The golden manifest's name (`golden-small`) and the extraction pin the run used (`off`, `extraction`). */
    manifest: z.object({ name: z.string() }).passthrough().optional(),
    pin: z.string().optional(),
    /** The lanes the record ran under (`product+record-breaker`: the golden record's first-run breaker, index.ts). */
    lanes: z.string().optional(),
    startedAt: z.string(),
    finishedAt: z.string().optional(),
    cassette: z
      .object({
        mode: z.enum(["record", "replay"]),
        recorded: z.number(),
        served: z.number(),
        misses: z.number(),
        liveTokens: z.number(),
        /** The paid Decisions route's tokens, which neither cap counts: any above 0 refuses the arm. */
        liveDecisionsTokens: z.number().optional(),
        maxLiveTokens: z.number().nullable(),
        /** Calls the cassette refused at the cap (F6 D54); present only when above 0: the stop is final. */
        tokenLimitRefusals: z.number().int().nonnegative().optional()
      })
      .passthrough(),
    /** A record with a cap file (F6 D54): the start cap, the cap in force at the end and every raise the app read. */
    tokenCap: z
      .object({
        file: z.string(),
        start: z.number().nullable(),
        final: z.number().nullable(),
        capRaises: z.array(
          z
            .object({ at: z.string(), from: z.number(), to: z.number(), liveTokens: z.number() })
            .passthrough()
        )
      })
      .passthrough()
      .optional(),
    recordRetries: z
      .object({
        calls: z.number(),
        retries: z.number(),
        recovered: z.number(),
        exhausted: z.number(),
        byTask: z.record(z.string(), z.number()).optional()
      })
      .passthrough()
      .optional(),
    skippedStages: z
      .array(z.object({ title: z.string(), stage: z.string(), skipReason: z.string().nullable() }))
      .optional(),
    failures: z
      .object({
        runs: z.number(),
        stages: z.array(z.object({ stage: z.string() }).passthrough()),
        deciderSkips: z.array(z.unknown()).optional(),
        aiCalls: z.array(z.unknown()).optional()
      })
      .passthrough(),
    sources: z.array(z.object({ key: z.string(), sourceItemId: z.string() }).passthrough()),
    outputs: z
      .object({
        notes: digestSchema,
        noteRelations: digestSchema,
        entities: digestSchema.optional()
      })
      .passthrough()
  })
  .passthrough();
export type GoldenSummaryFacts = z.infer<typeof goldenSummaryFactsSchema>;

export function parseGoldenSummary(
  value: unknown,
  label = "the golden summary"
): GoldenSummaryFacts {
  const parsed = goldenSummaryFactsSchema.safeParse(value);
  if (!parsed.success)
    throw new ArmInputError(
      `${label} is not a golden run summary with notes and note-relation digests: ${parsed.error.issues
        .slice(0, 3)
        .map((issue) => `${issue.path.join(".") || "root"}: ${issue.message}`)
        .join("; ")}`
    );
  return parsed.data;
}

export type IncidentKind = "stall" | "breaker_open" | "http_429" | "http_5xx" | "retry_exhausted";

export interface ProviderIncident {
  kind: IncidentKind;
  count: number;
  /** Where it was seen: `calls` (failed rows), `log` (the app log) or `record_retry`. */
  source: "calls" | "log" | "record_retry";
}

const stallPattern =
  /stream stalled for|sent no data within|did not respond within|produced no answer text within/iu;
const breakerPattern = /errors\.ai\.providerUnavailable|provider_unavailable/iu;
const http429Pattern = /\(429\)/u;
const http5xxPattern = /\(5\d\d\)/u;
const breakerOpenLine = /circuit breaker (?:closed|half_open) -> open\b/iu;

/** The incident a failed call's error text names, or null (a validation failure or a deadline is not one). */
export function incidentOfError(error: string | null): IncidentKind | null {
  if (!error) return null;
  if (breakerPattern.test(error)) return "breaker_open";
  if (stallPattern.test(error)) return "stall";
  if (http429Pattern.test(error)) return "http_429";
  if (http5xxPattern.test(error)) return "http_5xx";
  return null;
}

/** Provider incidents from the call log: failed rows, the app log's breaker lines and a record retry that gave up. */
export function classifyIncidents(input: {
  calls: readonly Pick<ExportCall, "status" | "error">[];
  log: string | null;
  recordRetries?: { exhausted: number } | undefined;
}): ProviderIncident[] {
  const found = new Map<string, ProviderIncident>();
  const add = (kind: IncidentKind, source: ProviderIncident["source"], count = 1) => {
    const key = `${kind}|${source}`;
    const known = found.get(key);
    if (known) known.count += count;
    else found.set(key, { kind, count, source });
  };
  for (const call of input.calls) {
    if (call.status !== "failed") continue;
    const kind = incidentOfError(call.error);
    if (kind) add(kind, "calls");
  }
  for (const line of (input.log ?? "").split("\n"))
    if (breakerOpenLine.test(line)) add("breaker_open", "log");
  if ((input.recordRetries?.exhausted ?? 0) > 0)
    add("retry_exhausted", "record_retry", input.recordRetries!.exhausted);
  return [...found.values()].sort((a, b) =>
    `${a.kind}${a.source}` < `${b.kind}${b.source}` ? -1 : 1
  );
}

/** Remote calls the deadline aborted that no provider incident explains: the guard counts them (4.3). */
export function cleanDeadlineFailures(calls: readonly ExportCall[]): ExportCall[] {
  return calls.filter(
    (call) =>
      call.deadlineOutcome === "aborted" &&
      (call.lane ?? "").startsWith("remote:") &&
      incidentOfError(call.error) === null
  );
}

export type VoidReason =
  | InputVoidReason
  | { kind: "provider_incident"; incident: IncidentKind; count: number; source: string }
  | { kind: "token_limit" }
  | { kind: "live_note_layer_call"; operation: string; calls: number }
  | { kind: "matching_skipped"; stage: string; skipReason: string; count: number }
  | { kind: "no_note_relations"; reference: number }
  | {
      kind: "not_replayable";
      failedCalls: Record<string, number>;
      /** The same rows by task and lane: a local ranker problem is told from a remote gap (D53 R5). */
      failedRows: FailedRows;
      /** Window coverage repairs that failed: only successful calls are recorded, so a strict replay would miss. */
      failedCoverageRepairs?: number;
    };

/** Reasons that are not about the arm's calls: it left no summary, or an input guard refused to read it. */
export type InputVoidReason =
  | { kind: "no_golden_summary"; detail: string }
  | { kind: "refused_input"; detail: string }
  /** A property of the base (subject shape, duplicate source ids): a rerun cannot fix it. */
  | { kind: "refused_base"; detail: string };

export type FailedRows = Array<{ task: string; lane: string; calls: number }>;

export function describeVoid(reason: VoidReason): string {
  switch (reason.kind) {
    case "provider_incident":
      return `provider incident: ${reason.incident} x${reason.count} (${reason.source})`;
    case "no_golden_summary":
      return `no golden summary: ${reason.detail}`;
    case "refused_input":
      return `an input guard refused the arm (it runs again once, as any void): ${reason.detail}`;
    case "refused_base":
      return `the base is not the registered subject (a rerun cannot fix it): ${reason.detail}`;
    case "token_limit":
      return "stopped on its per-arm token cap (token_limit)";
    case "live_note_layer_call":
      return `${reason.calls} live ${reason.operation} calls: the note layer must be A1's`;
    case "matching_skipped":
      return `${reason.count} ${reason.stage} stages skipped for ${reason.skipReason}`;
    case "no_note_relations":
      return `0 note relations where A1 has ${reason.reference}`;
    case "not_replayable":
      return `not replayable: failed AI calls ${Object.entries(reason.failedCalls)
        .map(([task, count]) => `${count} ${task}`)
        .join(", ")} (by task and lane: ${reason.failedRows
        .map((row) => `${row.calls} ${row.task} on ${row.lane}`)
        .join(", ")})${
        reason.failedCoverageRepairs
          ? `; ${reason.failedCoverageRepairs} window coverage repairs failed (failed_coverage_repairs): the cassette records only successful calls, so a strict replay would miss`
          : ""
      }`;
  }
}

export interface Timing {
  n: number;
  totalMs: number;
  p50Ms: number;
  p95Ms: number;
  maxMs: number;
}

function timing(values: readonly number[]): Timing {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (q: number) => {
    const position = (sorted.length - 1) * q;
    const low = Math.floor(position);
    const high = Math.ceil(position);
    return Math.round(sorted[low]! + (sorted[high]! - sorted[low]!) * (position - low));
  };
  return {
    n: sorted.length,
    totalMs: Math.round(sorted.reduce((sum, value) => sum + value, 0)),
    p50Ms: at(0.5),
    p95Ms: at(0.95),
    maxMs: Math.round(sorted.at(-1) ?? 0)
  };
}

const operationOf = (call: Pick<ExportCall, "operation" | "taskType">) =>
  call.operation ?? call.taskType;

/** Live (not replayed) calls by operation and their timings: the arm report's table (4.3 "Validity"). */
export function liveCallsByOperation(calls: readonly ExportCall[]): {
  calls: Record<string, number>;
  timings: Record<string, Timing>;
  wallMs: number | null;
} {
  const live = calls.filter((call) => call.replayed === false);
  const byOperation = new Map<string, number[]>();
  for (const call of live)
    byOperation.set(operationOf(call), [
      ...(byOperation.get(operationOf(call)) ?? []),
      call.durationMs
    ]);
  const sorted = [...byOperation.entries()].sort(([a], [b]) => (a < b ? -1 : 1));
  const starts = live.map((call) => Date.parse(call.startedAt));
  const ends = live.map((call) => Date.parse(call.startedAt) + call.durationMs);
  return {
    calls: Object.fromEntries(
      sorted.map(([operation, durations]) => [operation, durations.length])
    ),
    timings: Object.fromEntries(
      sorted.map(([operation, durations]) => [operation, timing(durations)])
    ),
    wallMs: live.length === 0 ? null : Math.round(Math.max(...ends) - Math.min(...starts))
  };
}

export interface ArmFacts {
  arm: ArmName;
  /** 1 for the first run, 2 for the rerun after a void. */
  attempt: 1 | 2;
  /** The cap the arm ran under (`MEMORA_GOLDEN_MAX_TOKENS`), from its record. */
  cap: number;
  /** The previous attempt stopped on `token_limit`, so this one runs with the cap doubled. */
  capDoubled: boolean;
  summary: GoldenSummaryFacts;
  export: ArmExport;
  /** The run's app log (breaker moves), or null when none was kept. */
  log: string | null;
  /** A1's note-relation count, for every arm but A1. */
  reference?: { noteRelations: number } | undefined;
}

export interface ArmValidity {
  arm: ArmName;
  attempt: 1 | 2;
  valid: boolean;
  reasons: VoidReason[];
  incidents: ProviderIncident[];
  /** Transient failures the record's retry answered: reported, not void. */
  recordRetries: GoldenSummaryFacts["recordRetries"] | null;
  /** AI calls whose row is `failed`, by task type (A1's `replayable` check reads it). */
  failedCalls: Record<string, number>;
  /** The same rows by task and lane, listed beside a void reason (D53 R5). */
  failedRows: FailedRows;
  /** Live embeddings that are not the note layer's: expected in a stripped arm, counted per operation (D53 R1). */
  liveOtherEmbeddings: Record<string, number>;
  /** Calls with no monitoring row: never read as live. */
  unrecordedCalls: number;
  /** The distinct providers and models of the remote generative calls (an arm's writer, review S6). */
  remoteRoutes: string[];
  replayable: boolean;
  live: ReturnType<typeof liveCallsByOperation>;
  /** Remote deadline failures with no provider incident to explain them (the guard). */
  deadlineFailuresWithoutIncident: number;
  /** Stages that were skipped, with their reasons (the summary's own list when it has one). */
  skippedStages: Array<{ path: string; stage: string; skipReason: string | null }>;
}

/** A void classification that holds no call data: an attempt with no golden summary, or one refused before it was read. */
export function voidValidity(
  arm: ArmName,
  attempt: 1 | 2,
  reasons: readonly InputVoidReason[]
): ArmValidity {
  return {
    arm,
    attempt,
    valid: false,
    reasons: [...reasons],
    incidents: [],
    recordRetries: null,
    failedCalls: {},
    failedRows: [],
    liveOtherEmbeddings: {},
    unrecordedCalls: 0,
    remoteRoutes: [],
    replayable: true,
    live: liveCallsByOperation([]),
    deadlineFailuresWithoutIncident: 0,
    skippedStages: []
  };
}

/** The same classification, void because the base is not the registered subject (a rerun cannot fix it). */
export function withBase(validity: ArmValidity, detail: string): ArmValidity {
  return {
    ...validity,
    valid: false,
    reasons: [...validity.reasons, { kind: "refused_base", detail }]
  };
}

/** The same classification, void because an input guard refused to read the arm (D53-era round 2: a refusal is a void). */
export function withRefusal(validity: ArmValidity, detail: string): ArmValidity {
  return {
    ...validity,
    valid: false,
    reasons: [...validity.reasons, { kind: "refused_input", detail }]
  };
}

const isMatchingStage = (stage: string) => ["atomicNoteMatching", "sourceMatching"].includes(stage);
const isDeciderReason = (stage: string, reason: string | null) =>
  reason === waitingForDeciderSkipReason ||
  (isMatchingStage(stage) && /decider/iu.test(reason ?? ""));

/** Refuses a record that is not what it claims; the message names the reason. */
export function requireArmRecord(facts: ArmFacts): void {
  const spec = armSpecs[facts.arm];
  const { summary } = facts;
  if (summary.status === "failed")
    throw new ArmInputError(
      `${facts.arm}: the golden run failed (${summary.error ?? "no error recorded"}); there is nothing to judge`
    );
  if (summary.status === "diverged")
    throw new ArmInputError(
      `${facts.arm}: a record run cannot diverge; this summary is not an arm's`
    );
  if (summary.cassette.mode !== "record")
    throw new ArmConfigurationError(
      `${facts.arm}: the run was a ${summary.cassette.mode}, not a record (MEMORA_AI_CASSETTE=record)`
    );
  if (summary.lanes !== goldenRecordLanesName)
    throw new ArmConfigurationError(
      `${facts.arm}: the record ran under lanes ${summary.lanes ?? "none stated"}, not ${goldenRecordLanesName}: the build lacks the golden record's lanes, so one retried stall could open the product's breaker and void the arm`
    );
  const allowed = facts.capDoubled ? spec.maxLiveTokens * 2 : spec.maxLiveTokens;
  if (facts.capDoubled && facts.attempt !== 2)
    throw new ArmConfigurationError(
      `${facts.arm}: only a rerun after a token_limit runs with the cap doubled`
    );
  if (facts.cap !== allowed)
    throw new ArmConfigurationError(
      `${facts.arm}: the cap ${facts.cap} is not the registered ${allowed}` +
        `${facts.capDoubled ? " (doubled after a token_limit)" : ""}`
    );
  // A raised cap is the arm's own (D54): the run started under the registered cap and ended under the last raise it read.
  // The runner refreshes the cassette's facts when it files the cap record, but a cassette snapshot taken earlier in the
  // run may show a cap between the two: anything from the start cap up to the final one is the run's own.
  if (summary.tokenCap) {
    const { start, final } = summary.tokenCap;
    if (start !== facts.cap)
      throw new ArmConfigurationError(
        `${facts.arm}: the run's summary says it started under a cap of ${start}, not ${facts.cap}`
      );
    const reported = summary.cassette.maxLiveTokens;
    if (
      final === null ||
      final < start ||
      reported === null ||
      reported < start ||
      reported > final
    )
      throw new ArmConfigurationError(
        `${facts.arm}: the run's summary ends under a cap of ${final} but its cassette reports ${reported}, outside ${start}..${final}`
      );
  } else if (summary.cassette.maxLiveTokens !== facts.cap)
    throw new ArmConfigurationError(
      `${facts.arm}: the run's summary says it ran under a cap of ${summary.cassette.maxLiveTokens}, not ${facts.cap}`
    );
  if (facts.arm !== "A1" && !facts.reference)
    throw new ArmInputError(
      `${facts.arm}: A1's record is needed (its note relations, its notes digest)`
    );
  // The paid Decisions route is $0 in F6 (docs/kpi-f6.md): neither cap counts its tokens, so any use refuses the arm.
  const decisionsLane = `remote:${defaultDecisionsLimits.providerId}`;
  const paidRows = facts.export.calls.filter(
    (call) => call.provider === defaultDecisionsLimits.providerId || call.lane === decisionsLane
  ).length;
  if ((summary.cassette.liveDecisionsTokens ?? 0) > 0 || paidRows > 0)
    throw new PaidRouteError(
      `${facts.arm}: the paid Decisions route was used (${summary.cassette.liveDecisionsTokens ?? 0} tokens, ${paidRows} calls): F6 has $0 for it and neither cap counts it. This is a HARD STOP of the whole A/B (D53 R8): the orchestrator must look at how it was switched on (a knob, a stored opt-in) before anything else runs`,
      paidRows,
      summary.cassette.liveDecisionsTokens ?? 0
    );
  const unrecordedNote = facts.export.calls.filter(
    (call) =>
      call.replayed === null &&
      (call.taskType === "embedding" || call.taskType === "atomic-note-generation")
  ).length;
  if (unrecordedNote > 0)
    throw new UnrecordedCallsError(
      `${facts.arm}: ${unrecordedNote} note or embedding calls have no monitoring row, so whether the cassette served them is unknown`
    );
}

/** The failed rows by task and lane. */
export function failedRowsOf(
  calls: readonly Pick<ExportCall, "status" | "taskType" | "lane">[]
): FailedRows {
  const counts = new Map<string, { task: string; lane: string; calls: number }>();
  for (const call of calls) {
    if (call.status !== "failed") continue;
    const lane = call.lane ?? "unknown";
    const key = `${call.taskType}|${lane}`;
    const known = counts.get(key) ?? { task: call.taskType, lane, calls: 0 };
    known.calls += 1;
    counts.set(key, known);
  }
  return [...counts.values()].sort((a, b) =>
    `${a.task}|${a.lane}` < `${b.task}|${b.lane}` ? -1 : 1
  );
}

export function classifyArm(facts: ArmFacts): ArmValidity {
  requireArmRecord(facts);
  const { summary, arm } = facts;
  const calls = facts.export.calls;
  const reasons: VoidReason[] = [];

  const incidents = classifyIncidents({
    calls,
    log: facts.log,
    recordRetries: summary.recordRetries
  });
  for (const incident of incidents)
    reasons.push({
      kind: "provider_incident",
      incident: incident.kind,
      count: incident.count,
      source: incident.source
    });
  // A call the cassette refused at the cap is a stop already taken (D54): a raise read after it does not undo it, so a
  // summary with refusals is a token_limit whatever status it carries.
  if (summary.status === "token_limit" || (summary.cassette.tokenLimitRefusals ?? 0) > 0)
    reasons.push({ kind: "token_limit" });

  const failedCalls: Record<string, number> = {};
  for (const call of calls)
    if (call.status === "failed")
      failedCalls[call.taskType] = (failedCalls[call.taskType] ?? 0) + 1;
  const replayable = Object.keys(failedCalls).length === 0;
  const failedRows = failedRowsOf(calls);
  const failedCoverageRepairs = facts.export.windowCoverage.failedCoverageRepairs;
  if ((arm === "A1" && !replayable) || failedCoverageRepairs > 0)
    reasons.push({
      kind: "not_replayable",
      failedCalls,
      failedRows,
      ...(failedCoverageRepairs > 0 ? { failedCoverageRepairs } : {})
    });

  // D53 R1: only a note-layer embedding (or a note operation) voids a stripped arm; identity and topic-label embeddings
  // are expected there (re-asked extraction names things differently) and are reported per operation.
  const liveOtherEmbeddings: Record<string, number> = {};
  if (arm !== "A1") {
    const liveNote = new Map<string, number>();
    for (const call of calls) {
      if (call.replayed !== false) continue;
      const operation = operationOf(call);
      const noteLayer =
        noteLayerOperations.includes(operation) ||
        (call.taskType === "embedding" && noteLayerEmbeddingOperations.includes(operation));
      if (noteLayer) liveNote.set(operation, (liveNote.get(operation) ?? 0) + 1);
      else if (call.taskType === "embedding")
        liveOtherEmbeddings[operation] = (liveOtherEmbeddings[operation] ?? 0) + 1;
    }
    for (const [operation, count] of [...liveNote].sort(([a], [b]) => (a < b ? -1 : 1)))
      reasons.push({ kind: "live_note_layer_call", operation, calls: count });
  }

  // Both lists are read: the summary's (the runner's own) and the export's (the database's); a skip counts once per
  // source in each, and the larger count stands.
  const fromSummary = (summary.skippedStages ?? []).map((stage) => ({
    path: stage.title,
    stage: stage.stage,
    skipReason: stage.skipReason
  }));
  const fromExport = facts.export.stages
    .filter((stage) => stage.status === "skipped")
    .map((stage) => ({ path: stage.path, stage: stage.stage, skipReason: stage.skipReason }));
  const skipped = summary.skippedStages ? fromSummary : fromExport;
  const deciderCounts = new Map<string, { stage: string; skipReason: string; count: number }>();
  for (const list of [fromSummary, fromExport]) {
    const paths = new Map<string, { stage: string; skipReason: string; paths: Set<string> }>();
    for (const stage of list) {
      if (!isDeciderReason(stage.stage, stage.skipReason)) continue;
      const key = `${stage.stage}|${stage.skipReason}`;
      const known = paths.get(key) ?? {
        stage: stage.stage,
        skipReason: stage.skipReason ?? "",
        paths: new Set<string>()
      };
      known.paths.add(stage.path);
      paths.set(key, known);
    }
    for (const [key, item] of paths) {
      const existing = deciderCounts.get(key);
      if (!existing || existing.count < item.paths.size)
        deciderCounts.set(key, {
          stage: item.stage,
          skipReason: item.skipReason,
          count: item.paths.size
        });
    }
  }
  for (const item of [...deciderCounts.values()].sort((a, b) => (a.stage < b.stage ? -1 : 1)))
    reasons.push({
      kind: "matching_skipped",
      stage: item.stage,
      skipReason: item.skipReason,
      count: item.count
    });
  if (arm !== "A1" && facts.reference && facts.reference.noteRelations > 0) {
    const own = Math.max(facts.export.noteRelations, summary.outputs.noteRelations.count);
    if (own === 0)
      reasons.push({ kind: "no_note_relations", reference: facts.reference.noteRelations });
  }

  return {
    arm,
    attempt: facts.attempt,
    valid: reasons.length === 0,
    reasons,
    incidents,
    recordRetries: summary.recordRetries ?? null,
    failedCalls,
    failedRows,
    liveOtherEmbeddings,
    unrecordedCalls: calls.filter((call) => call.replayed === null).length,
    remoteRoutes: [
      ...new Set(
        calls
          .filter((call) => (call.lane ?? "").startsWith("remote:") && call.status === "succeeded")
          .map((call) => `${call.provider ?? "unknown"}/${call.modelId ?? "unknown"}`)
      )
    ].sort(),
    replayable,
    live: liveCallsByOperation(calls),
    deadlineFailuresWithoutIncident: cleanDeadlineFailures(calls).length,
    skippedStages: skipped
  };
}
