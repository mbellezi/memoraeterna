// What a record run leaves beside its take (F5 spec R4, JF5): `<run>/record.json`. Each launch of a
// record run (`launchMemora`) writes one fragment to `<run>/record/` when it closes:
//
//   - what the cassette gained in that launch, per task type, read from its entry files (a response
//     appended to an entry is one recorded call);
//   - the profile's own AI audit of that launch (`ai_task_runs` since the launch, read just before the
//     app quits): per task type the calls served from the cassette (the product marks them
//     `cassette.replayed`), the live ones, the failed ones, and the live remote tokens. The app keeps
//     the cassette's own counters (`liveTokens` included) in memory and prints only its mode and folder
//     at start (`AI cassette: record <dir>`), nothing at quit, so the audit is what reports them;
//   - the failed jobs and the jobs that ran more than once since the launch, and the work still queued
//     or running when the app is told to quit (`isPendingWork`: every job but the periodic passes,
//     those set aside until their class clears and model downloads, as `waitForSettled` reads it);
//   - signals in the launch's app log: the record line itself (its positive control), cassette misses,
//     a live-token cap, an OAuth refresh, a refused cassette.
//
// The global teardown folds the fragments into `record.json` and lists every reason to void the take:
// a failed AI call or a job that ran again means the app's call order is one no replay follows, and
// work left queued or running at quit may hold a call the take lacks (cut off, or never made). Only
// counts and type names are written: never a prompt, an output, an error text or a credential value.
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { isPendingWork, openProfileDb, type ProfileDb, type UnfinishedJob } from "./db.js";

/** Responses per cassette entry: key -> its task type and how many responses it holds. */
export type CassetteCounts = Map<string, { taskType: string; responses: number }>;

/** Reads the entry files of a cassette folder (`entries/<xx>/<key>.json`); unreadable ones count as none. */
export async function cassetteResponseCounts(cassetteDir: string): Promise<CassetteCounts> {
  const counts: CassetteCounts = new Map();
  const entries = join(cassetteDir, "entries");
  if (!existsSync(entries)) return counts;
  for (const shard of await readdir(entries)) {
    const folder = join(entries, shard);
    if (!(await stat(folder)).isDirectory()) continue;
    for (const name of await readdir(folder)) {
      if (!name.endsWith(".json")) continue;
      try {
        const entry = JSON.parse(await readFile(join(folder, name), "utf8")) as {
          key?: unknown;
          taskType?: unknown;
          responses?: unknown;
        };
        if (typeof entry.key !== "string" || !Array.isArray(entry.responses)) continue;
        counts.set(entry.key, {
          taskType: typeof entry.taskType === "string" ? entry.taskType : "unknown",
          responses: entry.responses.length
        });
      } catch {
        // A torn or foreign file holds no response.
      }
    }
  }
  return counts;
}

/** The responses the cassette gained between two readings, per task type. */
export function recordedSince(before: CassetteCounts, after: CassetteCounts) {
  const byTask: Record<string, number> = {};
  for (const [key, entry] of after) {
    const gained = entry.responses - (before.get(key)?.responses ?? 0);
    if (gained > 0) byTask[entry.taskType] = (byTask[entry.taskType] ?? 0) + gained;
  }
  return byTask;
}

/** One row of a launch's AI audit, grouped as `launchAuditQuery` returns it. */
export interface AuditRow extends Record<string, unknown> {
  taskType: string;
  runtime: string;
  status: string;
  replayed: boolean;
  calls: number;
  retried: number;
  tokens: number;
}

export interface TaskAudit {
  /** Calls the cassette served (`cassette.replayed`). */
  served: number;
  /** Calls that ran: recorded (or failed) live. */
  live: number;
  failed: number;
  /** Retries and repairs among them (`attempt > 0` or `is_repair`). */
  retried: number;
  /** Input plus output tokens of the live remote calls. */
  liveTokens: number;
}

/** The AI audit of a launch, by task type. */
export function auditByTask(rows: readonly AuditRow[]): Record<string, TaskAudit> {
  const byTask: Record<string, TaskAudit> = {};
  for (const row of rows) {
    const task = (byTask[row.taskType] ??= {
      served: 0,
      live: 0,
      failed: 0,
      retried: 0,
      liveTokens: 0
    });
    if (row.replayed) task.served += row.calls;
    else task.live += row.calls;
    if (row.status !== "succeeded") task.failed += row.calls;
    task.retried += row.retried;
    if (!row.replayed && row.runtime === "remote") task.liveTokens += row.tokens;
  }
  return byTask;
}

const launchAuditQuery = `
  select r.task_type as "taskType", r.runtime, r.status,
         coalesce(m.token_usage ? 'cassette.replayed', false) as replayed,
         count(*)::int as calls,
         (count(*) filter (where coalesce(r.attempt, 0) > 0 or r.is_repair))::int as retried,
         coalesce(sum(coalesce(r.input_tokens, 0) + coalesce(r.output_tokens, 0)), 0)::float8 as tokens
    from ai_task_runs r
    left join lateral (select token_usage from monitoring_operations
                        where ai_task_run_id = r.id limit 1) m on true
   where r.started_at >= $1
   group by 1, 2, 3, 4`;

/** Job types counted by a fixed condition since the launch. */
async function jobsSince(db: ProfileDb, condition: string, since: Date) {
  const rows = await db.query<{ type: string; count: number }>(
    `select type, count(*)::int as count from jobs
      where ${condition} and (updated_at >= $1 or finished_at >= $1) group by type`,
    [since]
  );
  return Object.fromEntries(rows.map((row) => [row.type, row.count]));
}

/** The launches a complete record run leaves a record of, by profile (`recordProfiles`). */
export const expectedLaunches: Readonly<Record<string, number>> = {
  base: 2,
  j1: 1,
  j2: 1,
  j3: 1,
  j4: 1,
  j8: 1
};

/** The work a launch leaves when it is told to quit (`isPendingWork`), by job type. */
export function pendingWorkByType(rows: readonly UnfinishedJob[]): Record<string, number> {
  const byType: Record<string, number> = {};
  for (const row of rows.filter(isPendingWork)) byType[row.type] = (byType[row.type] ?? 0) + 1;
  return byType;
}

const unfinishedJobsQuery = `
  select type::text as type, status::text as status, dedupe_key as "dedupeKey",
         blocked_class as "blockedClass"
    from jobs where status::text in ('queued', 'running')`;

/** The app log's signals a take is judged on, counted per line (never quoted). */
const logSignals = {
  recordMode: /AI cassette: record /u,
  cassetteMiss: /AI cassette miss/u,
  liveTokenCap: /live token cap reached/u,
  oauthRefresh: /OAuth refresh|oauthRefreshFailed/u,
  cassetteRefused: /AI cassette refused/u
} as const;
export type LogSignal = keyof typeof logSignals;

/** How many lines of `text` carry each signal. */
export function scanLogSignals(text: string): Record<LogSignal, number> {
  const counts = Object.fromEntries(Object.keys(logSignals).map((name) => [name, 0])) as Record<
    LogSignal,
    number
  >;
  for (const line of text.split("\n"))
    for (const [name, pattern] of Object.entries(logSignals) as [LogSignal, RegExp][])
      if (pattern.test(line)) counts[name] += 1;
  return counts;
}

export interface LaunchRecord {
  profile: string;
  startedAt: string;
  endedAt: string;
  /** Responses the take gained in this launch, per task type (its entry files). */
  recordedByTask: Record<string, number>;
  /** The profile's AI audit of this launch; null when it could not be read. */
  audit: Record<string, TaskAudit> | null;
  failedJobs: Record<string, number> | null;
  /** Jobs that ran more than once (`attempts > 1`). */
  repeatedJobs: Record<string, number> | null;
  /**
   * Work queued or running when the app was told to quit (`pendingWorkByType`); null when it could not
   * be read, absent from a fragment written before it was counted.
   */
  pendingJobs?: Record<string, number> | null;
  log: Record<LogSignal, number>;
  /** What could not be read, in the harness's words. */
  problems: string[];
}

export function recordFragmentsDir(scratchDir: string): string {
  return join(scratchDir, "record");
}

/**
 * Starts the record of one launch: reads the take and the log's length now. `readAudit` must run
 * while the app still runs (its database is up); `finish` after it quit, when the take is complete.
 */
export async function startLaunchRecord(input: {
  scratchDir: string;
  profile: string;
  cassetteDir: string;
  logPath: string;
  now?: () => Date;
}) {
  const now = input.now ?? (() => new Date());
  const startedAt = now();
  const before = await cassetteResponseCounts(input.cassetteDir);
  const logOffset = existsSync(input.logPath) ? (await stat(input.logPath)).size : 0;
  const record: Omit<LaunchRecord, "endedAt" | "recordedByTask" | "log"> = {
    profile: input.profile,
    startedAt: startedAt.toISOString(),
    audit: null,
    failedJobs: null,
    repeatedJobs: null,
    pendingJobs: null,
    problems: []
  };
  let audited = false;
  return {
    /** Reads the profile's audit since the launch; never throws (a failure is a problem). */
    async readAudit(userDataDir: string): Promise<void> {
      audited = true;
      let db: ProfileDb | null = null;
      try {
        db = await openProfileDb(userDataDir);
        record.audit = auditByTask(await db.query<AuditRow>(launchAuditQuery, [startedAt]));
        record.failedJobs = await jobsSince(db, "status::text = 'failed'", startedAt);
        record.repeatedJobs = await jobsSince(db, "attempts > 1", startedAt);
        record.pendingJobs = pendingWorkByType(await db.query<UnfinishedJob>(unfinishedJobsQuery));
      } catch (error) {
        const reason = error instanceof Error ? error.constructor.name : "unknown";
        record.problems.push(`the profile's audit could not be read (${reason})`);
      } finally {
        await db?.close().catch(() => undefined);
      }
    },
    /** Writes the fragment `<run>/record/<started>-<profile>.json`; returns its path. */
    async finish(): Promise<string> {
      if (!audited) record.problems.push("the app had exited before its audit was read");
      const after = await cassetteResponseCounts(input.cassetteDir);
      let log = "";
      try {
        log = (await readFile(input.logPath)).subarray(logOffset).toString("utf8");
      } catch {
        record.problems.push("the launch's app log could not be read");
      }
      const fragment: LaunchRecord = {
        ...record,
        endedAt: now().toISOString(),
        recordedByTask: recordedSince(before, after),
        log: scanLogSignals(log)
      };
      const folder = recordFragmentsDir(input.scratchDir);
      await mkdir(folder, { recursive: true });
      const stamp = record.startedAt.replace(/[-:.]/gu, "");
      const path = join(folder, `${stamp}-${input.profile}.json`);
      await writeFile(path, `${JSON.stringify(fragment, null, 2)}\n`);
      return path;
    }
  };
}

export interface RecordSummary {
  run: string;
  /** The source cassette the take started from. */
  cassette: string;
  /** The take: `<run>/cassettes/<cassette>`, to promote by hand when `void` is empty. */
  take: string;
  writtenAt: string;
  totals: {
    recordedByTask: Record<string, number>;
    servedByTask: Record<string, number>;
    liveByTask: Record<string, number>;
    failedAiCallsByTask: Record<string, number>;
    retriedAiCallsByTask: Record<string, number>;
    liveTokens: number;
    failedJobs: Record<string, number>;
    repeatedJobs: Record<string, number>;
    pendingJobs: Record<string, number>;
  };
  /** Every reason seen to void the take; empty when none was seen. */
  void: string[];
  launches: LaunchRecord[];
}

function add(into: Record<string, number>, key: string, count: number) {
  if (count > 0) into[key] = (into[key] ?? 0) + count;
}

/** Folds the launches of a record run into its summary and the reasons to void its take. */
export function summarizeRecord(input: {
  run: string;
  cassette: string;
  take: string;
  launches: readonly LaunchRecord[];
  now?: Date;
}): RecordSummary {
  const totals: RecordSummary["totals"] = {
    recordedByTask: {},
    servedByTask: {},
    liveByTask: {},
    failedAiCallsByTask: {},
    retriedAiCallsByTask: {},
    liveTokens: 0,
    failedJobs: {},
    repeatedJobs: {},
    pendingJobs: {}
  };
  const reasons: string[] = [];
  if (input.launches.length === 0) reasons.push("no launch left a record");
  // A launch that never closed (a test timeout, a dead worker) leaves no record: the base launches
  // twice (the empty twin, then the import), J1, J2, J3's walk, J4 and J8 once each. The app prints its "AI cassette"
  // line before the log sink is attached, so that line is no control (its count stays in the record).
  else
    for (const [profile, least] of Object.entries(expectedLaunches)) {
      const seen = input.launches.filter((launch) => launch.profile === profile).length;
      if (seen < least)
        reasons.push(`${profile}: ${seen} launches left a record, at least ${least} expected`);
    }
  for (const launch of input.launches) {
    const at = `${launch.profile} (${launch.startedAt})`;
    for (const [task, count] of Object.entries(launch.recordedByTask))
      add(totals.recordedByTask, task, count);
    for (const [task, audit] of Object.entries(launch.audit ?? {})) {
      add(totals.servedByTask, task, audit.served);
      add(totals.liveByTask, task, audit.live);
      add(totals.failedAiCallsByTask, task, audit.failed);
      add(totals.retriedAiCallsByTask, task, audit.retried);
      totals.liveTokens += audit.liveTokens;
      if (audit.failed > 0) reasons.push(`${at}: ${audit.failed} failed ${task} calls`);
    }
    for (const [type, count] of Object.entries(launch.failedJobs ?? {})) {
      add(totals.failedJobs, type, count);
      reasons.push(`${at}: ${count} failed ${type} jobs`);
    }
    for (const [type, count] of Object.entries(launch.repeatedJobs ?? {})) {
      add(totals.repeatedJobs, type, count);
      reasons.push(`${at}: ${count} ${type} jobs ran more than once`);
    }
    for (const [type, count] of Object.entries(launch.pendingJobs ?? {})) {
      add(totals.pendingJobs, type, count);
      reasons.push(`${at}: ${count} ${type} jobs queued or running when the app was told to quit`);
    }
    for (const signal of [
      "cassetteMiss",
      "liveTokenCap",
      "oauthRefresh",
      "cassetteRefused"
    ] as const)
      if (launch.log[signal] > 0)
        reasons.push(`${at}: ${launch.log[signal]} app log lines of ${signal}`);
    for (const problem of launch.problems) reasons.push(`${at}: ${problem}`);
  }
  return {
    run: input.run,
    cassette: input.cassette,
    take: input.take,
    writtenAt: (input.now ?? new Date()).toISOString(),
    totals,
    void: reasons,
    launches: [...input.launches]
  };
}

/** Writes `<run>/record.json` from the run's launch fragments, in launch order; returns the summary. */
export async function writeRecordSummary(input: {
  run: string;
  scratchDir: string;
  cassette: string;
  take: string;
}): Promise<RecordSummary & { path: string }> {
  const folder = recordFragmentsDir(input.scratchDir);
  const names = existsSync(folder)
    ? (await readdir(folder)).filter((name) => name.endsWith(".json")).sort()
    : [];
  const launches: LaunchRecord[] = [];
  for (const name of names)
    launches.push(JSON.parse(await readFile(join(folder, name), "utf8")) as LaunchRecord);
  const summary = summarizeRecord({ ...input, launches });
  const path = join(input.scratchDir, "record.json");
  await writeFile(path, `${JSON.stringify(summary, null, 2)}\n`);
  return { ...summary, path };
}
