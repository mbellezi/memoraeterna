// The tally of a nightly run (F6 `exit-runs.md` 3.1, D26; T194b): per started step, gating or
// reported, its cassette misses, live local misses, live remote tokens, real remote rows and
// dollars, read after the steps from what the step left: the `misses/*.json` files of each cassette
// copy it replayed (or its report's count when larger), and the `ai_task_runs` of every data folder
// it kept, through one read-only sidecar per folder. A read that fails is tried three times over
// ten minutes (`tallyFromReadAttempts`); a folder still unreadable, or a named cassette copy or
// journeys run folder that is absent, makes the step's tally unmeasured, which is red (3.3 row 1).
//
// The same read gives each step's fatal jobs (the plan's declaration) and the unit failures the
// tally owns (RX-17): a matching stage skipped `waiting_for_decider`, or a `rankerNotValidated` row.
// Nothing here decides a verdict: `verdict.ts` does, from the record this feeds.
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";

import pg from "pg";

import { startProfileServer } from "../lib/profile-server.ts";
import {
  isRealRemoteRow,
  tallyFromReadAttempts,
  tallyReadTries,
  type MeasuredTally,
  type RemoteRow,
  type StepTally,
  type TallyReadAttempt
} from "./verdict.ts";

/** 3.1: three tries over ten minutes, so two waits of five minutes between them. */
export const tallyRetryWaitMs = 5 * 60_000;

/** A remote row with the dollars it adds (`cost_estimate` + `budget_estimate_usd`, 3.1). */
export interface CostedRemoteRow extends RemoteRow {
  budgetEstimateUsd: number;
}

/** What one kept data folder says (a read-only sidecar, rows since the step started). */
export interface DatabaseFacts {
  remoteRows: readonly CostedRemoteRow[];
  /** Failed jobs of the declared types (`any`: every type), since the step started. */
  fatalJobs: number;
  /** Matching stages skipped for want of a decider (`waiting_for_decider`). */
  deciderSkips: number;
  /** `rankerNotValidated` in a job or an AI call's error. */
  rankerNotValidated: number;
}

export interface CassetteCopy {
  name: string;
  /** The copy the step replayed (`<copy>/misses/` holds its misses). */
  dir: string;
}

/** Everything the tally of one started step reads. */
export interface StepTallySources {
  step: string;
  /** The cassette copies the step replays (each must exist: absent is unmeasured). */
  cassetteCopies: readonly CassetteCopy[];
  /** Journeys run folders the step must have left (absent is unmeasured). */
  journeysRunFolders: readonly string[];
  /** A miss count the step's own report gives (the larger of it and the files wins). */
  reportMisses: number | null;
  /** Live local misses a report gives (null: none given; 0 by the runner's rule, see below). */
  reportLiveLocalMisses: number | null;
  /** Profile-shaped data folders the step kept (one read-only sidecar each). */
  dataFolders: readonly string[];
  /** Rows before this instant are not the step's. */
  since: Date;
  /** The plan's fatal-job declaration: job types, or `["any"]`; `[]` reads none. */
  fatalJobs: readonly string[];
}

export interface TallyPorts {
  /** The `*.json` files under `<dir>/misses/`; null when `<dir>` itself is absent. */
  countMissFiles(dir: string): Promise<number | null>;
  exists(path: string): Promise<boolean>;
  /** The signal aborts the read: its connection and its server end (`readThroughServer`). */
  readDatabase(
    folder: string,
    since: Date,
    fatalJobs: readonly string[],
    signal?: AbortSignal
  ): Promise<DatabaseFacts>;
  sleep(ms: number): Promise<void>;
  /** null: a failed read may be tried again; else why not (the run's hard end, M4). */
  retryAllowed?(): string | null;
}

/**
 * A data folder whose database lacks a table the tally reads (`ai_task_runs`, `jobs`): what it
 * did cannot be counted, so the step's tally is unmeasured, never 0. Not retried: a table does not
 * appear by waiting.
 */
export class TallyTablesMissing extends Error {
  public constructor(folder: string, tables: readonly string[]) {
    super(
      `${folder}: no ${tables.join(", ")} table (not a migrated Memora database): unmeasured, not 0`
    );
    this.name = "TallyTablesMissing";
  }
}

export interface StepTallyResult {
  tally: StepTally;
  /** null: not read (a folder unreadable), so a gating unit cannot pass (U7). */
  fatalJobs: number | null;
  /** Failures the tally gives the step's last unit (RX-17). */
  failures: string[];
  /** Per folder, the tries it took (for the record). */
  reads: { folder: string; tries: number; ok: boolean; error: string | null }[];
}

/** The real remote rows' tokens and dollars (3.1). */
export function remoteFigures(rows: readonly CostedRemoteRow[]): {
  realRemoteRows: number;
  liveRemoteTokens: number;
  dollars: number;
} {
  const real = rows.filter(isRealRemoteRow);
  return {
    realRemoteRows: real.length,
    liveRemoteTokens: real.reduce((sum, row) => sum + row.tokens, 0),
    dollars: Number(
      real.reduce((sum, row) => sum + row.costEstimate + row.budgetEstimateUsd, 0).toFixed(6)
    )
  };
}

async function readWithTries(
  folder: string,
  sources: StepTallySources,
  ports: TallyPorts
): Promise<{ facts: DatabaseFacts | null; attempts: TallyReadAttempt[]; error: string | null }> {
  const attempts: TallyReadAttempt[] = [];
  let lastError: string | null = null;
  for (let attempt = 1; attempt <= tallyReadTries; attempt += 1) {
    try {
      const facts = await ports.readDatabase(folder, sources.since, sources.fatalJobs);
      const figures = remoteFigures(facts.remoteRows);
      attempts.push({
        ok: true,
        tally: { misses: 0, liveLocalMisses: 0, ...figures }
      });
      return { facts, attempts, error: null };
    } catch (error) {
      lastError =
        error instanceof TallyTablesMissing
          ? error.message
          : `${folder}: ${(error as Error).message.split("\n")[0]?.slice(0, 200) ?? "error"}`;
      attempts.push({ ok: false, error: lastError });
      if (error instanceof TallyTablesMissing) break;
      if (attempt < tallyReadTries) {
        const refused = ports.retryAllowed?.() ?? null;
        if (refused !== null) {
          lastError = `${lastError}; ${refused}`;
          attempts[attempts.length - 1] = { ok: false, error: lastError };
          break;
        }
        await ports.sleep(tallyRetryWaitMs);
        const after = ports.retryAllowed?.() ?? null;
        if (after !== null) {
          lastError = `${lastError}; ${after}`;
          attempts[attempts.length - 1] = { ok: false, error: lastError };
          break;
        }
      }
    }
  }
  return { facts: null, attempts, error: lastError };
}

/**
 * The tally of one started step. Live local misses: a replay never runs a local miss live, since
 * the runner refuses a plan that sets `MEMORA_AI_CASSETTE_LOCAL_MISSES` and gives every step an
 * empty base environment; so the count is the report's when it gives one, else 0.
 */
export async function collectStepTally(
  sources: StepTallySources,
  ports: TallyPorts
): Promise<StepTallyResult> {
  const unmeasured: string[] = [];
  let missFiles = 0;
  for (const copy of sources.cassetteCopies) {
    const count = await ports.countMissFiles(copy.dir);
    if (count === null) unmeasured.push(`the cassette copy ${copy.name} (${copy.dir}) is absent`);
    else missFiles += count;
  }
  for (const folder of sources.journeysRunFolders)
    if (!(await ports.exists(folder)))
      unmeasured.push(`the journeys run folder ${folder} is absent`);

  const failures: string[] = [];
  const reads: StepTallyResult["reads"] = [];
  let fatalJobs: number | null = 0;
  const totals = { liveRemoteTokens: 0, realRemoteRows: 0, dollars: 0 };
  for (const folder of sources.dataFolders) {
    const read = await readWithTries(folder, sources, ports);
    reads.push({
      folder,
      tries: read.attempts.length,
      ok: read.facts !== null,
      error: read.error
    });
    // Three failed tries, or fewer when a retry is not allowed (missing tables, the hard end).
    const tally: StepTally =
      read.facts === null && read.attempts.length < tallyReadTries
        ? {
            measured: false,
            reason: `unreadable after ${read.attempts.length} ${read.attempts.length === 1 ? "try" : "tries"}: ${read.error ?? folder}`
          }
        : tallyFromReadAttempts(read.attempts);
    if (!tally.measured || read.facts === null) {
      unmeasured.push(tally.measured ? `${folder}: unreadable` : tally.reason);
      fatalJobs = null;
      continue;
    }
    totals.liveRemoteTokens += tally.liveRemoteTokens;
    totals.realRemoteRows += tally.realRemoteRows;
    totals.dollars += tally.dollars;
    if (fatalJobs !== null) fatalJobs += read.facts.fatalJobs;
    if (read.facts.deciderSkips > 0)
      failures.push(
        `${read.facts.deciderSkips} matching stage(s) skipped waiting_for_decider in ${folder}`
      );
    if (read.facts.rankerNotValidated > 0)
      failures.push(`${read.facts.rankerNotValidated} rankerNotValidated row(s) in ${folder}`);
  }
  if (sources.fatalJobs.length === 0) fatalJobs = fatalJobs === null ? null : 0;

  if (unmeasured.length > 0)
    return {
      tally: { measured: false, reason: unmeasured.join("; ") },
      fatalJobs,
      failures,
      reads
    };
  const tally: MeasuredTally = {
    measured: true,
    misses: Math.max(missFiles, sources.reportMisses ?? 0),
    liveLocalMisses: sources.reportLiveLocalMisses ?? 0,
    liveRemoteTokens: totals.liveRemoteTokens,
    realRemoteRows: totals.realRemoteRows,
    dollars: Number(totals.dollars.toFixed(6))
  };
  return { tally, fatalJobs, failures, reads };
}

// ---------------------------------------------------------------------------------------------
// The real readers (run at night by the runner; the tests use fakes).

/** `<dir>/misses/*.json`; null when `<dir>` is absent; 0 when it has no `misses/`. */
export async function countMissFiles(dir: string): Promise<number | null> {
  try {
    if (!(await stat(dir)).isDirectory()) return null;
  } catch {
    return null;
  }
  try {
    return (await readdir(join(dir, "misses"))).filter((name) => name.endsWith(".json")).length;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return 0;
    throw error;
  }
}

/** The SQL of the tally read [I: confirmed on the real schema at I-01]. Every table is guarded. */
export const tallySql = {
  remoteRows: `select r.lane, pc.base_url as "baseUrl", r.provider,
            coalesce(m.token_usage ? 'cassette.replayed', false) as replayed, r.status,
            coalesce(r.input_tokens, 0) + coalesce(r.output_tokens, 0) as tokens,
            coalesce(r.cost_estimate, 0) as "costEstimate",
            coalesce(r.budget_estimate_usd, 0) as "budgetEstimateUsd"
       from ai_task_runs r
       left join ai_provider_configs pc on r.lane = 'remote:' || pc.id::text
       left join lateral (select token_usage from monitoring_operations
                           where ai_task_run_id = r.id limit 1) m on true
      where r.lane like 'remote:%' and r.started_at >= $1`,
  fatalJobs: `select count(*)::int as n from jobs
      where status = 'failed' and coalesce(finished_at, updated_at, created_at) >= $1
        and ($2::text[] = array['any'] or type = any($2::text[]))`,
  deciderSkips: `select count(*)::int as n from ingestion_runs
      where stages_checkpoint::text like '%waiting_for_decider%'
        and coalesce(completed_at, updated_at, created_at) >= $1`,
  rankerNotValidated: `select (select count(*) from jobs
        where error like '%rankerNotValidated%' and coalesce(finished_at, updated_at, created_at) >= $1)
      + (select count(*) from ai_task_runs where error like '%rankerNotValidated%' and started_at >= $1)
      as n`
} as const;

/** A query on a read-only connection (`pg`'s `client.query`, or a fake in the tests). */
export type TallyQuery = (
  sql: string,
  params: unknown[]
) => Promise<{ rows: Record<string, unknown>[] }>;

/**
 * One kept data folder's facts over a read-only connection. A database without `ai_task_runs` or
 * `jobs` is unmeasured (`TallyTablesMissing`), never read as 0; `ingestion_runs` is optional (a
 * database before it has no matching stage to skip).
 */
export async function readDatabaseFacts(
  query: TallyQuery,
  folder: string,
  since: Date,
  fatalJobs: readonly string[]
): Promise<DatabaseFacts> {
  const has = async (table: string) =>
    ((await query("select to_regclass($1)::text as t", [table])).rows[0]?.t ?? null) !== null;
  const count = async (sql: string, params: unknown[]) =>
    Number((await query(sql, params)).rows[0]?.n ?? 0);
  const missing: string[] = [];
  for (const table of ["ai_task_runs", "jobs"]) if (!(await has(table))) missing.push(table);
  if (missing.length > 0) throw new TallyTablesMissing(folder, missing);
  const remoteRows: CostedRemoteRow[] = (await query(tallySql.remoteRows, [since])).rows.map(
    (row) => ({
      lane: String(row.lane),
      baseUrl: (row.baseUrl as string | null) ?? null,
      provider: (row.provider as string | null) ?? null,
      marks: row.replayed === true ? ["cassette.replayed"] : [],
      status: String(row.status),
      tokens: Number(row.tokens),
      costEstimate: Number(row.costEstimate),
      budgetEstimateUsd: Number(row.budgetEstimateUsd)
    })
  );
  return {
    remoteRows,
    fatalJobs: fatalJobs.length > 0 ? await count(tallySql.fatalJobs, [since, [...fatalJobs]]) : 0,
    deciderSkips: (await has("ingestion_runs")) ? await count(tallySql.deciderSkips, [since]) : 0,
    rankerNotValidated: await count(tallySql.rankerNotValidated, [since])
  };
}

/**
 * Reads one kept data folder through a read-only sidecar started on it (the folder is the run's
 * clone, under the runner worktree's `.cache/f6/scratch/`, which `startProfileServer` checks).
 * The connection string holds a password: it goes to the driver only.
 */
export function realDatabaseReader(worktree: string): TallyPorts["readDatabase"] {
  return (folder, since, fatalJobs, signal) =>
    readThroughServer(
      () => startProfileServer(folder, { repoRoot: worktree, allowIncomplete: true }),
      signal,
      async (server, onEnd) => {
        const client = new pg.Client({
          connectionString: server.connectionString,
          options: "-c default_transaction_read_only=on -c statement_timeout=120000",
          connectionTimeoutMillis: 10_000
        });
        onEnd(() => client.end());
        await client.connect();
        return readDatabaseFacts(
          async (sql, params) => ({
            rows: (await client.query(sql, params)).rows as Record<string, unknown>[]
          }),
          folder,
          since,
          fatalJobs
        );
      }
    );
}

/**
 * A read through a server started for it (round 4), for the KPI reads and the tally's: the server
 * is always stopped when the read ends; an abort (the runner stopped waiting: a timeout, the
 * budget, a signal to the runner) closes what `use` registered with `onEnd` and stops the server at
 * once. A server cannot be cancelled while it starts, so one still starting at the abort is
 * stopped as soon as it is up, and `use` never runs. The promise settles only after the stop.
 */
export async function readThroughServer<S extends { stop(): Promise<void> }, T>(
  start: () => Promise<S>,
  signal: AbortSignal | undefined,
  use: (server: S, onEnd: (close: () => Promise<unknown>) => void) => Promise<T>
): Promise<T> {
  const abortedError = () => new Error("the read was aborted: the runner stopped waiting for it");
  // A function, not a property read: TypeScript narrows `signal.aborted` to false after the first
  // check and would drop the re-check after `await start()` (an abort may come while it starts).
  const aborted = () => signal?.aborted === true;
  if (aborted()) throw abortedError();
  const server = await start();
  const closers: (() => Promise<unknown>)[] = [];
  let ending: Promise<void> | null = null;
  const end = () =>
    (ending ??= (async () => {
      for (const close of closers) await close().catch(() => undefined);
      await server.stop();
    })());
  if (aborted()) {
    await end();
    throw abortedError();
  }
  const onAbort = () => void end().catch(() => undefined);
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    return await use(server, (close) => closers.push(close));
  } finally {
    signal?.removeEventListener("abort", onAbort);
    await end();
  }
}

export function realTallyPorts(worktree: string): TallyPorts {
  return {
    countMissFiles,
    exists: async (path) => {
      try {
        await stat(path);
        return true;
      } catch {
        return false;
      }
    },
    readDatabase: realDatabaseReader(worktree),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  };
}
