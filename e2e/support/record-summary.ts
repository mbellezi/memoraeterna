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
//   - the failed jobs and the jobs that ran more than once since the launch, and the work still queued,
//     blocked or running when the app is told to quit (`classifyLeftoverJobs`: running work, queued
//     work and queued work a blocker set aside, but never a periodic pass, a job due more than an hour
//     from now, a model download, nor the queued jobs of a queue that was paused before the launch
//     and that the launch never touched);
//   - signals in the launch's app log: the record line itself (its positive control), cassette misses,
//     a live-token cap, an OAuth refresh, a refused cassette.
//
// The global teardown folds the fragments into `record.json` and lists every reason to void the take:
// a failed AI call or a job that ran again means the app's call order is one no replay follows, and
// work left queued or running at quit may hold a call the take lacks (cut off, or never made). One block is set
// aside, named in `setAside`: a job left blocked `no_model` by a launch whose profile has a LATER launch (in this run)
// that ended with no job of that type pending, blocked, retrying or held (the base's first launch is the sign-in on an empty
// profile, whose sweep is stamped before a writer exists; its second launch leaves none). Only
// counts and type names are written: never a prompt, an output, an error text or a credential value.
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { gardenerKindPolicy, knowledgeControlsSettingKey } from "@app/domain";

import { openProfileDb, periodicPassKeys, type ProfileDb, type UnfinishedJob } from "./db.js";
import { readRecordCapState, recordCapSummary, type RecordCapSummary } from "./record-cap.js";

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

// The window is the launch's own: `started_at` is the call's real start (the row is written when the
// call ends, as `now()` minus the duration the call measured, `recordTaskRun` in aiConfigRepository), so
// a call of this launch never starts before `$1` (taken before the app was launched), and a call of an
// earlier launch on the same profile (a clone keeps its base's rows; the base's two launches share a
// profile) always starts before it. A served call's duration is the real time it took, never the
// recorded one (`replayedResult`). A call still running when the audit is read is not written yet.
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
  "f7-figures": 1,
  "f7-structure": 1,
  j1: 1,
  j2: 1,
  j3: 1,
  j4: 1,
  j8: 1,
  "j0-second-source": 1
};

/** What a launch leaves behind when it is told to quit, by job type (`classifyLeftoverJobs`). */
export interface LeftoverJobs {
  /** Running, or queued and free to run: work the take lacks the calls of. A reason to void. */
  pending: Record<string, number>;
  /** Queued but set aside by a blocker, keyed `<type> (<class>)`. A reason to void. */
  blocked: Record<string, number>;
  /** Queued again after a failed attempt (`attempts > 0`), waiting to retry. A reason to void. */
  retrying: Record<string, number>;
  /** Queued jobs a held queue cannot run (`queueHeldSince`): waiting by design, not a reason. */
  held: Record<string, number>;
}

/** An unfinished job as this summary reads it: the settle wait's row and its claim count. */
export interface LeftoverRow extends UnfinishedJob {
  /** Claims so far; a queued row with some is waiting to retry (a claim burns one, `setAside` gives it back). */
  attempts: number;
}

/**
 * Whether a held queue (paused) cannot run this queued job. The pause gate (`kindBlocker`) holds only
 * the Gardener kinds whose policy has `budget: "background"`; a row it stamped carries the `paused`
 * blocker. A mixed kind (`relation-link`, `relation-promote`) and a non-Gardener kind (ingestion,
 * note re-embedding, relation labels) is still claimed and runs while paused, so work left queued in
 * one is work the take lacks. The exception is a kind whose policy says `ai: "none"` (it makes no model
 * call, so its leftover costs the take no call: REC5's `relation-promote` on j4).
 */
function heldByPause(row: LeftoverRow): boolean {
  if (row.blockedClass === "paused") return true;
  const policy = gardenerKindPolicy(row.type);
  return policy !== null && (policy.budget === "background" || policy.ai === "none");
}

/**
 * Sorts the unfinished jobs of a profile at quit. Set aside, whatever the profile: a model download
 * and a periodic pass (`periodicPassKeys`; one that is running still counts). Every other running job
 * is `pending`. A queued job is judged in this order: held by a blocker other than a held queue's own
 * `paused` is `blocked` (whatever its `run_after`: a cap's next-day clear is still work left);
 * `attempts > 0` is `retrying`; in a held queue (`queueHeld`: paused before the launch and never
 * touched by it, as the clones J3, J4 and J8 start, from BASE-J's last step) one that `heldByPause`
 * is `held`; any other is `pending`.
 */
export function classifyLeftoverJobs(
  rows: readonly LeftoverRow[],
  queueHeld: boolean
): LeftoverJobs {
  const leftover: LeftoverJobs = { pending: {}, blocked: {}, retrying: {}, held: {} };
  const count = (into: Record<string, number>, key: string) => {
    into[key] = (into[key] ?? 0) + 1;
  };
  for (const row of rows) {
    if (row.status !== "running" && row.status !== "queued") continue;
    if (row.type === "local-model-download") continue;
    if (row.status === "running") {
      count(leftover.pending, row.type);
      continue;
    }
    if (row.dedupeKey !== null && periodicPassKeys.includes(row.dedupeKey)) continue;
    if (row.blockedClass !== null && !(queueHeld && row.blockedClass === "paused"))
      count(leftover.blocked, `${row.type} (${row.blockedClass})`);
    else if (row.attempts > 0) count(leftover.retrying, row.type);
    else if (queueHeld && heldByPause(row)) count(leftover.held, row.type);
    else count(leftover.pending, row.type);
  }
  return leftover;
}

const unfinishedJobsQuery = `
  select type::text as type, status::text as status, dedupe_key as "dedupeKey",
         blocked_class as "blockedClass", attempts
    from jobs where status::text in ('queued', 'running')`;

/** The Knowledge controls row: whether it says paused, and when it was last written. */
const queueControlsQuery = `
  select ((value -> 'paused') = 'true'::jsonb) as paused, updated_at as "updatedAt"
    from settings where key = $1`;

/** The unfinished jobs of the profile. */
async function unfinishedJobs(db: ProfileDb): Promise<LeftoverRow[]> {
  const rows = await db.query<LeftoverRow>(unfinishedJobsQuery);
  return rows.map((row) => ({
    type: row.type,
    status: row.status,
    dedupeKey: row.dedupeKey,
    blockedClass: row.blockedClass,
    attempts: Number(row.attempts)
  }));
}

/**
 * Whether the launch's queue was held throughout: the controls say paused and were last written
 * before the launch began, so the launch neither paused nor unpaused it. A clone of BASE-J (whose
 * last step pauses the queue with autonomy Off) that a journey never unpauses is such a profile: its
 * queued work cannot run, by design. A launch that wrote the controls itself (BASE-J's two launches,
 * J1 and J2, which unpause to import and pause when done) is not held, so its leftovers count.
 */
async function queueHeldSince(db: ProfileDb, since: Date): Promise<boolean> {
  const [row] = await db.query<{ paused: boolean | null; updatedAt: Date | null }>(
    queueControlsQuery,
    [knowledgeControlsSettingKey]
  );
  return (
    row?.paused === true &&
    row.updatedAt !== null &&
    new Date(row.updatedAt).getTime() < since.getTime()
  );
}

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
   * Work queued (and free to run) or running when the app was told to quit (`classifyLeftoverJobs`);
   * null when it could not be read, absent from a fragment written before it was counted.
   */
  pendingJobs?: Record<string, number> | null;
  /**
   * Queued jobs a blocker set aside at quit, keyed `<type> (<class>)`; null when it could not be
   * read, absent from a fragment written before it was counted.
   */
  blockedJobs?: Record<string, number> | null;
  /** Queued jobs waiting to retry after a failed attempt (`attempts > 0`), by type; same absence rules. */
  retryingJobs?: Record<string, number> | null;
  /**
   * Whether the launch's queue was held throughout (`queueHeldSince`), and the queued jobs that
   * waited in it, by type: set aside, never a reason to void. Null when it could not be read.
   */
  queueHeld?: boolean | null;
  heldJobs?: Record<string, number> | null;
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
  /** Opens the profile's database: the profile's own (`openProfileDb`) unless a test gives one. */
  openDb?: typeof openProfileDb;
}) {
  const now = input.now ?? (() => new Date());
  const openDb = input.openDb ?? openProfileDb;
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
    blockedJobs: null,
    retryingJobs: null,
    queueHeld: null,
    heldJobs: null,
    problems: []
  };
  let audited = false;
  return {
    /** Reads the profile's audit since the launch; never throws (a failure is a problem). */
    async readAudit(userDataDir: string): Promise<void> {
      audited = true;
      let db: ProfileDb | null = null;
      try {
        db = await openDb(userDataDir);
        record.audit = auditByTask(await db.query<AuditRow>(launchAuditQuery, [startedAt]));
        record.failedJobs = await jobsSince(db, "status::text = 'failed'", startedAt);
        record.repeatedJobs = await jobsSince(db, "attempts > 1", startedAt);
        const held = await queueHeldSince(db, startedAt);
        const leftover = classifyLeftoverJobs(await unfinishedJobs(db), held);
        record.queueHeld = held;
        record.pendingJobs = leftover.pending;
        record.blockedJobs = leftover.blocked;
        record.retryingJobs = leftover.retrying;
        record.heldJobs = leftover.held;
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

/** The blocker class of a job stamped before any writer existed (the base's first launch, on an empty profile). */
export const noModelBlockClass = "no_model";

/** A blocked job a later launch of its profile cleared, so it is set aside and not a reason to void the take. */
export interface SetAsideBlock {
  /** The launch that left the job blocked, `<profile> (<startedAt>)`. */
  launch: string;
  /** What it left, as `blockedJobs` keys it: `<type> (no_model)`. */
  job: string;
  count: number;
  /** The later launch of the same profile that ended with no job of that type pending, blocked, retrying or held. */
  clearedBy: string;
}

/** `<type> (<class>)`, the key of `LaunchRecord.blockedJobs`; null for a key of another shape. */
function parseBlockedKey(key: string): { type: string; blockedClass: string } | null {
  const open = key.lastIndexOf(" (");
  if (open <= 0 || !key.endsWith(")")) return null;
  return { type: key.slice(0, open), blockedClass: key.slice(open + 2, -1) };
}

/**
 * Whether a launch ended with no job of `type` left in ANY state: pending, blocked (whatever the class), retrying or
 * waiting in a held queue (a held job is no reason to void its own launch, but it is the same job still unrun, so it
 * clears nothing). A list that could not be read (null, or absent from a fragment written before it was counted)
 * proves nothing: not cleared.
 */
function endedWithoutJobOfType(launch: LaunchRecord, type: string): boolean {
  const { pendingJobs, blockedJobs, retryingJobs, heldJobs } = launch;
  if (!pendingJobs || !blockedJobs || !retryingJobs || !heldJobs) return false;
  return (
    !(type in pendingJobs) &&
    !(type in retryingJobs) &&
    !(type in heldJobs) &&
    !Object.keys(blockedJobs).some((key) => parseBlockedKey(key)?.type === type)
  );
}

/**
 * The launch that clears a `no_model` block left by `launch`, or null when none does. A job type is the identity (a
 * fragment keeps counts by type, not job ids), and a block is cleared only by a LATER launch (it started after this one)
 * of the SAME profile in this record run that ended with no job of that type pending, blocked in any class, retrying
 * or held. So the last launch of a profile never clears its own block, nor does another profile's launch, nor a later
 * launch that still holds the type (blocked again, queued, running, retrying or waiting in a held queue), nor one
 * whose leftovers were not read.
 */
function clearingLaunch(
  launch: LaunchRecord,
  type: string,
  launches: readonly LaunchRecord[]
): LaunchRecord | null {
  const startedAt = Date.parse(launch.startedAt);
  const later = launches
    .filter(
      (other) =>
        other.profile === launch.profile &&
        Number.isFinite(Date.parse(other.startedAt)) &&
        Date.parse(other.startedAt) > startedAt
    )
    .sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));
  return later.find((other) => endedWithoutJobOfType(other, type)) ?? null;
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
    blockedJobs: Record<string, number>;
    retryingJobs: Record<string, number>;
    /** What a held queue set aside, by type (never a reason to void): the reader sees what was exempted. */
    heldJobs: Record<string, number>;
    /** The launches whose queue was held (`queueHeldSince`), as `<profile> (<started>)`. */
    heldQueues: string[];
  };
  /** Every reason seen to void the take; empty when none was seen. */
  void: string[];
  /**
   * The `no_model` blocks that are not a reason to void (`clearingLaunch`), each with the launch that cleared it. Their
   * counts stay in `totals.blockedJobs`: the reader sees what was set aside and by which launch.
   */
  setAside: SetAsideBlock[];
  launches: LaunchRecord[];
  /**
   * The live-token cap (MEMORA_JOURNEYS_MAX_TOKENS, `record-cap.ts`): the start cap, the file, the cap in force, every
   * raise, the live tokens at the last check, and the stop when the cap stopped the record. Absent without the knobs.
   */
  tokenCap?: RecordCapSummary;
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
  /** The run's cap state (`record-cap.json`), when the run had a cap. */
  tokenCap?: RecordCapSummary | null;
  /** True when the run's `record-cap.json` exists but could not be read. */
  tokenCapUnread?: boolean;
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
    pendingJobs: {},
    blockedJobs: {},
    retryingJobs: {},
    heldJobs: {},
    heldQueues: []
  };
  const reasons: string[] = [];
  const setAside: SetAsideBlock[] = [];
  if (input.launches.length === 0) reasons.push("no launch left a record");
  // A launch that never closed (a test timeout, a dead worker) leaves no record, nor does a journey the
  // run's --grep left out: the base launches twice (the empty twin, then the import), the source
  // figures journey, the structure reading journey, J1, J2, J3's walk, J4, J8 and J0's second source
  // once each. So a record of some journeys only is always void, whatever it recorded: it seeds the
  // next pass, it is never promoted. The app prints its "AI cassette" line before the log sink is
  // attached, so that line is no control (its count stays in the record).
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
    for (const [type, count] of Object.entries(launch.retryingJobs ?? {})) {
      add(totals.retryingJobs, type, count);
      reasons.push(
        `${at}: ${count} ${type} jobs queued for a retry after a failed attempt when the app was told to quit`
      );
    }
    if (launch.queueHeld === true) totals.heldQueues.push(at);
    for (const [type, count] of Object.entries(launch.heldJobs ?? {}))
      add(totals.heldJobs, type, count);
    for (const [job, count] of Object.entries(launch.blockedJobs ?? {})) {
      add(totals.blockedJobs, job, count);
      const parsed = parseBlockedKey(job);
      // A job stamped `no_model` before a writer existed, which a later launch of the profile no longer holds in any
      // state, leaves the take no call to lack: it is set aside, named, and never a reason to void.
      const cleared =
        parsed?.blockedClass === noModelBlockClass
          ? clearingLaunch(launch, parsed.type, input.launches)
          : null;
      if (cleared) {
        setAside.push({
          launch: at,
          job,
          count,
          clearedBy: `${cleared.profile} (${cleared.startedAt})`
        });
        continue;
      }
      reasons.push(`${at}: ${count} ${job} jobs queued but blocked when the app was told to quit`);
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
  if (input.tokenCapUnread) reasons.push("the live-token cap's record-cap.json could not be read");
  const stop = input.tokenCap?.stop;
  if (stop)
    reasons.push(
      `the live-token cap stopped the record before the ${stop.beforeLaunch} launch: ` +
        `${stop.liveTokens} live tokens of a cap of ${stop.cap}`
    );
  return {
    run: input.run,
    cassette: input.cassette,
    take: input.take,
    writtenAt: (input.now ?? new Date()).toISOString(),
    totals,
    void: reasons,
    setAside,
    launches: [...input.launches],
    ...(input.tokenCap ? { tokenCap: input.tokenCap } : {})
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
  // The cap's state is read as it is; one that cannot be read is said, never thrown.
  let tokenCap: RecordCapSummary | null = null;
  let tokenCapUnread = false;
  try {
    tokenCap = recordCapSummary(await readRecordCapState(input.scratchDir));
  } catch {
    tokenCapUnread = true;
  }
  const summary = summarizeRecord({
    ...input,
    launches,
    ...(tokenCap ? { tokenCap } : {}),
    ...(tokenCapUnread ? { tokenCapUnread } : {})
  });
  const path = join(input.scratchDir, "record.json");
  await writeFile(path, `${JSON.stringify(summary, null, 2)}\n`);
  return { ...summary, path };
}
