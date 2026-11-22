import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import type {
  ActionRecord,
  EndStateRecord,
  ExchangeRecord,
  JobDoneRecord,
  OutcomeRecord,
  SoakEvent,
  SoakMeta,
  SoakSample,
  TaskRunRecord
} from "../../apps/desktop/src/main/services/dev/soak-records.ts";
import { readSoakPlan } from "../../apps/desktop/src/main/services/dev/soak-plan.ts";
import { maxOf, minOf } from "./extremes.ts";
import { e1RunLines, setAsideAges } from "./report-e1.ts";
import {
  styleReportSchema,
  endStateSpecOf,
  sleepCheck,
  soakStyleChecks,
  styleVerdictOf,
  topicAreasCheck
} from "./report-style.ts";
import {
  analyzeRun,
  loadRun,
  pmsetSleepFile,
  runSoakReport,
  statusDigest,
  type Check,
  type LoadedRun
} from "./report.ts";

// F6 T195: the checks of a soak-style run's end state, and the report's own repairs for its profile
// (FU-25): the spreads that overflowed on a long run, the labels of cancelled calls, the set-aside
// age the product re-stamps, and the Mac's sleep lines.
const start = Date.parse("2026-11-28T02:30:00.000Z");
const minute = 60_000;
const hour = 60 * minute;
const at = (offsetMs: number) => new Date(start + offsetMs).toISOString();

const scratch: string[] = [];
afterEach(() => {
  for (const path of scratch.splice(0)) rmSync(path, { recursive: true, force: true });
});

const planProfile = readSoakPlan(resolve(import.meta.dirname, "plan.json"), "nightly2h").profile;
const endState = planProfile.endState!;

function metaOf(plan: object = planProfile, overrides: Partial<SoakMeta> = {}): SoakMeta {
  return {
    format: "memora-soak-run",
    version: 1,
    run: "nightly2h-test",
    profile: "nightly2h",
    seed: 20261127,
    startedAt: at(0),
    endedAt: at(2 * hour),
    endReason: "duration",
    durationMs: 2 * hour,
    warmupMs: 10 * minute,
    sampleIntervalMs: minute,
    host: { platform: "darwin", arch: "arm64", totalMemoryMb: 32768 },
    catalogHeader: { refresh: "on", reason: null },
    bounds: { connectMs: 10_000, firstByteMs: 30_000, stallMs: 20_000 },
    providers: [],
    plan,
    ...overrides
  };
}

type Job = SoakSample["jobs"][number];
const job = (id: string, overrides: Partial<Job> = {}): Job => ({
  id,
  type: "relation-link",
  lane: "light",
  status: "queued",
  sourceItemId: null,
  attempts: 0,
  updatedAt: start,
  runAfter: start,
  lockedAt: null,
  ...overrides
});

function sample(
  offsetMs: number,
  jobs: Job[] = [],
  overrides: Partial<SoakSample> = {}
): SoakSample {
  return {
    at: at(offsetMs),
    elapsedMs: offsetMs,
    lanes: [],
    jobs,
    jobCounts: {},
    helper: null,
    appRssMb: 300,
    pageouts: 10,
    pageSizeBytes: 16384,
    eventLoopLagP99Ms: 4,
    dbPool: { total: 2, idle: 2, waiting: 0 },
    ...overrides
  };
}

// A run that reached its end: it read the tree's end state (a gating reading cannot pass without it).
const run = (overrides: Partial<LoadedRun> = {}): LoadedRun => ({
  meta: metaOf(),
  events: [shapeRecord()],
  samples: [],
  rows: [],
  invalid: {},
  ...overrides
});

// The watchdog's stamp of its last successful pmset read: after the run's end (minute 120).
const powerStamp = `# pmset-read-at ${at(2 * hour + 5 * minute)}`;

const sleepAt = (clock: string) =>
  `2026-11-28 ${clock} +0000 Sleep               \tEntering Sleep state due to 'Clamshell Sleep'`;

const context = { injected: new Map<string, string>(), injectedJobs: new Map<string, string>() };
const checkOf = (checks: Check[] | null, id: string) => checks?.find((entry) => entry.id === id);

const drill = (index: number, status: ActionRecord["status"], outcome: string, error?: string) =>
  ({
    type: "action",
    kind: "undo_drill",
    index,
    scheduledAt: at(index * 25 * minute),
    startedAt: at(index * 25 * minute),
    durationMs: 800,
    status,
    detail: { outcome },
    ...(error ? { error } : {})
  }) as ActionRecord;

const shapeRecord = (
  overrides: Partial<NonNullable<EndStateRecord["shape"]>> = {}
): EndStateRecord => ({
  type: "end_state",
  at: at(2 * hour),
  shape: {
    items: 180,
    topics: 30,
    meanDepth: 3.4,
    unsortedShare: 0.012,
    internalNodes: 10,
    internalAt4to9: 9,
    singleChildChains: 0,
    truncated: false,
    ...overrides
  }
});

describe("the extremes, folded and never spread (FU-25)", () => {
  const big = Array.from({ length: 500_000 }, (_, index) => index);

  it("takes the extreme of a list longer than a call takes arguments", () => {
    // The spread this replaces throws RangeError at this length (the fault of `04ed4c61`).
    expect(() => Math.max(...big)).toThrow(RangeError);
    expect(maxOf(big)).toBe(499_999);
    expect(minOf(big.map((value) => value + 7))).toBe(7);
  });

  it("falls back to the floor or the ceiling for an empty list and a smaller one", () => {
    expect(maxOf([])).toBe(Number.NEGATIVE_INFINITY);
    expect(maxOf([], 350_000)).toBe(350_000);
    expect(maxOf([5, 9], 350_000)).toBe(350_000);
    expect(minOf([], 3)).toBe(3);
    expect(minOf([5, 1], 3)).toBe(1);
  });
});

// 0.3 to 0.8 s alone for 300,000 rows; the default five seconds failed three of them under load
// 100. The row count is the point of the tests (a run longer than a call's arguments), so it stays.
describe("the report on a run longer than a call's arguments (FU-25)", { timeout: 60_000 }, () => {
  const row = (index: number): TaskRunRecord => ({
    id: `r${index}`,
    taskType: "summarization",
    provider: "local-mlx",
    modelId: "writer",
    runtime: "mlx",
    workloadClass: "write-fast",
    lane: "local",
    priority: 0,
    deadlineMs: 140_000,
    deadlineOutcome: "met",
    isRepair: false,
    schemaMode: "none",
    retryWaitMs: 0,
    requeueMs: 0,
    queueMs: index % 50,
    attempt: 0,
    status: "succeeded",
    error: null,
    startedAt: at(10 * minute + index),
    finishedAt: at(10 * minute + index + 5),
    durationMs: 5 + (index % 7)
  });

  it("analyses 300,000 audited calls: the deadline, the P0 wait and the calls table take their extremes", () => {
    const rows = Array.from({ length: 300_000 }, (_, index) => row(index));
    const report = analyzeRun(run({ rows }));
    expect(report.counts.taskRuns).toBe(300_000);
    expect(report.tables.p0[0]).toMatchObject({
      calls: 300_000,
      "p100 wait (ms)": expect.any(Number)
    });
    expect(report.tables.calls[0]).toMatchObject({ calls: 300_000, "max (ms)": 11 });
  });

  it("analyses 300,000 samples: the resource table takes the maximum of each series", () => {
    const samples = Array.from({ length: 300_000 }, (_, index) =>
      sample(index * 1_000, [], { appRssMb: index, eventLoopLagP99Ms: index % 90 })
    );
    const report = analyzeRun(run({ samples }));
    const resources = report.tables.resources.find((entry) => entry.metric === "app RSS (MB)");
    expect(resources?.max).toBe(299_999);
  });

  it("reads the oldest queued job of a sample with 300,000 of them", () => {
    const due = Array.from({ length: 300_000 }, (_, index) =>
      job(`j${index}`, { updatedAt: start - index, runAfter: start - index })
    );
    const lines = statusDigest(
      run({ samples: [sample(20 * minute, due)] }),
      analyzeRun(run({ samples: [sample(20 * minute, [])] }))
    );
    // The oldest is 299,999 ms older than the newest, which is 20 minutes old.
    expect(
      lines.some((line) => line.includes("oldest eligible queued job unchanged for 20 min"))
    ).toBe(true);
  });

  it("reads the E1 conditions over 300,000 collector times and job payloads", () => {
    const jobs = Array.from({ length: 300_000 }, (_, index) =>
      job(`p${index}`, { type: "note-embedding", lane: "heavy", payloadBytes: index })
    );
    const samples = [
      sample(minute, jobs, { collectMs: 10 }),
      ...Array.from({ length: 300_000 }, (_, index) =>
        sample((index + 2) * 1_000, [], { collectMs: index })
      )
    ];
    const lines = e1RunLines(run({ samples }), { perSample: [], idleWithDue: {} });
    const conditions = lines.checks.find((entry) => entry.id === "e1-conditions");
    expect(conditions?.value).toContain("max 299999 ms");
    expect(conditions?.value).toContain("largest payload 293 KB");
  });
});

describe("the D12 line's labels (FU-25)", () => {
  const remoteRow = (id: string, overrides: Partial<TaskRunRecord> = {}): TaskRunRecord => ({
    id,
    taskType: "summarization",
    provider: "openai-codex",
    modelId: "gpt-5.6-luna",
    runtime: "remote",
    workloadClass: "write-fast",
    lane: "remote:codex",
    priority: 2,
    deadlineMs: 140_000,
    deadlineOutcome: "met",
    isRepair: false,
    schemaMode: "none",
    retryWaitMs: 0,
    requeueMs: 0,
    queueMs: 5,
    attempt: 0,
    status: "failed",
    error: null,
    startedAt: at(minute),
    finishedAt: at(minute + 500),
    durationMs: 500,
    inputTokens: 0,
    outputTokens: 0,
    ...overrides
  });
  const forwarded = (outcome: ExchangeRecord["outcome"], seq: number): ExchangeRecord => ({
    type: "exchange",
    provider: "openai-codex",
    seq,
    startedAt: at(minute),
    endedAt: at(minute + 500),
    kind: "none",
    injected: false,
    status: outcome === "completed" ? 200 : 0,
    outcome,
    closedAfterMs: outcome === "client_closed" ? 400 : null,
    closedAfterLastWriteMs: null,
    retryAfterSeconds: null,
    plannedMs: null,
    forwardedBytes: 900
  });
  const d12 = (rows: TaskRunRecord[], events: SoakEvent[] = []) =>
    e1RunLines(run({ rows, events }), { perSample: [], idleWithDue: {} }).checks.find(
      (entry) => entry.id === "e1-d12"
    )!;

  it("calls a cancelled call cancelled, not refused, and a refusal at admission refused", () => {
    const check = d12([
      remoteRow("a", { status: "canceled", error: "The operation was aborted" }),
      remoteRow("b", { error: "gardener.blocked.paused.autonomy_off" })
    ]);
    expect(check.value).toContain("1 refused remote row(s), 1 cancelled by the caller");
    expect(check.details).toContain("refused (not spend): gardener.blocked.paused.autonomy_off x1");
    expect(check.details.some((line) => line.startsWith("cancelled by the caller"))).toBe(true);
    // The cancel is not listed among the refusals by its error text.
    expect(check.details.join("\n")).not.toContain("operation was aborted x");
    expect(check.data).toMatchObject({ refused: 1, cancelled: 1 });
  });

  it("counts a forwarded request the client abandoned apart, and says when a cancel left no record", () => {
    const recorded = d12([remoteRow("a", { status: "canceled" })], [forwarded("client_closed", 1)]);
    expect(recorded.data).toMatchObject({
      cancelled: 1,
      abandonedExchanges: 1,
      unrecordedCancels: 0
    });
    expect(recorded.details.join("\n")).toContain("1 forwarded request(s) recorded as abandoned");
    // An abandoned forward is listed apart: it is not an unanswered forward (F4's readings stay).
    expect(recorded.status).toBe("pass");
    // A forward the fake stopped on, with no answer, still is one.
    expect(d12([], [forwarded("server_stopped", 3)]).status).toBe("review");

    const missing = d12(
      [remoteRow("a", { status: "canceled" }), remoteRow("b", { status: "canceled" })],
      [forwarded("client_closed", 1)]
    );
    expect(missing.data).toMatchObject({ unrecordedCancels: 1 });
    expect(missing.details.join("\n")).toContain(
      "1 cancelled remote row(s) have no exchange record"
    );
  });
});

describe("the set-aside age the product re-stamps (FU-25)", () => {
  const blocked = (id: string, stamp: number, reason = "autonomy_off"): Job =>
    job(id, { blockedClass: "paused", blockedReason: reason, blockedAt: stamp });

  it("counts from the run of samples that hold the row, not from the latest stamp", () => {
    // Stamped again every minute: the stamp alone reads one minute at every sample.
    const samples = Array.from({ length: 61 }, (_, index) =>
      sample(index * minute, [blocked("a", start + index * minute, "provider_unavailable")])
    );
    const longest = setAsideAges(samples).get("paused.provider_unavailable");
    expect(longest?.minutes).toBeCloseTo(60, 6);
  });

  it("starts again when the blocker changes or the row leaves the sample", () => {
    const samples = [
      sample(0, [blocked("a", start, "x")]),
      sample(10 * minute, [blocked("a", start + 10 * minute, "x")]),
      // Another blocker on the same row: a new run.
      sample(20 * minute, [blocked("a", start + 20 * minute, "y")]),
      sample(30 * minute, [blocked("a", start + 20 * minute, "y")]),
      // Gone for a sample, then back: a new run.
      sample(40 * minute, []),
      sample(50 * minute, [blocked("a", start + 50 * minute, "y")])
    ];
    const ages = setAsideAges(samples);
    expect(ages.get("paused.x")?.minutes).toBeCloseTo(10, 6);
    expect(ages.get("paused.y")?.minutes).toBeCloseTo(10, 6);
  });

  it("keeps the run through a sample whose queued rows were cut short", () => {
    const samples = [
      sample(0, [blocked("a", start)]),
      sample(10 * minute, [], { jobsTruncated: 40 }),
      sample(20 * minute, [blocked("a", start + 20 * minute)])
    ];
    expect(setAsideAges(samples).get("paused.autonomy_off")?.minutes).toBeCloseTo(20, 6);
  });

  it("reads REVIEW from a long set-aside the stamp alone would have hidden", () => {
    const samples = Array.from({ length: 61 }, (_, index) =>
      sample(index * minute, [blocked("a", start + index * minute, "provider_unavailable")])
    );
    const lines = e1RunLines(run({ samples }), { perSample: [], idleWithDue: {} });
    const check = lines.checks.find((entry) => entry.id === "e1-set-aside")!;
    expect(check.status).toBe("review");
    expect(check.details[0]).toContain("set aside by paused.provider_unavailable for 60.0 min");
  });
});

describe("the Mac's sleep lines (FU-25)", () => {
  const sleepLine = (stamp: string) =>
    `${stamp} Sleep               \tEntering Sleep state due to 'Clamshell Sleep':TCPKeepAlive=active`;
  const wakeLine = (stamp: string) =>
    `${stamp} Wake                \tWake from Normal Sleep [CDNVA]`;

  it("is not read for a run the watchdog did not watch, and passes a watched run that never slept", () => {
    expect(sleepCheck(run())).toBeNull();
    expect(sleepCheck(run({ sleepLines: [] }))).toMatchObject({
      id: "host-sleep",
      status: "pass",
      value: "0 Sleep line(s) among 0 power line(s) recorded"
    });
  });

  it("reads REVIEW from a Sleep line inside the run, and counts a Wake line only as a power line", () => {
    const check = sleepCheck(
      run({
        sleepLines: [
          sleepLine("2026-11-28 02:50:00 +0000"),
          wakeLine("2026-11-28 02:50:20 +0000"),
          // Hours before the run: not the run's.
          sleepLine("2026-11-27 18:00:00 +0000")
        ]
      })
    )!;
    expect(check.status).toBe("review");
    expect(check.value).toBe("1 Sleep line(s) among 3 power line(s) recorded");
    expect(check.details[0]).toContain("02:50:00");
  });

  it("reads the watchdog's file into the run, and an empty file as a run that never slept", async () => {
    const directory = mkdtempSync(join(tmpdir(), "soak-sleep-"));
    scratch.push(directory);
    writeFileSync(join(directory, "meta.json"), JSON.stringify(metaOf()));
    expect((await loadRun(directory)).sleepLines).toBeUndefined();
    writeFileSync(join(directory, pmsetSleepFile), "");
    expect((await loadRun(directory)).sleepLines).toEqual([]);
    writeFileSync(join(directory, pmsetSleepFile), `${sleepLine("2026-11-28 03:00:00 +0000")}\n`);
    expect((await loadRun(directory)).sleepLines).toHaveLength(1);
  });
});

describe("the soak-style end state", () => {
  it("is read from the plan the run recorded, and only from a plan that has it", () => {
    expect(endStateSpecOf(run())).toMatchObject({ stuckJobsMax: 0, areasAtStart: "expected" });
    expect(endStateSpecOf(run({ meta: metaOf({}) }))).toBeNull();
    expect(
      endStateSpecOf(run({ meta: metaOf({ ...planProfile, endState: undefined }) }))
    ).toBeNull();
    expect(soakStyleChecks(run({ meta: metaOf({}) }), context)).toBeNull();
    // A run with only the sleep record gets that one check.
    expect(
      soakStyleChecks(run({ meta: metaOf({}), sleepLines: [] }), context)?.map((entry) => entry.id)
    ).toEqual(["host-sleep"]);
  });

  it("adds its checks to the report of a run whose plan has the section", () => {
    const report = analyzeRun(
      run({ events: [drill(0, "ok", "exact")], samples: [sample(minute)] })
    );
    expect(report.checks.map((entry) => entry.id)).toEqual(
      expect.arrayContaining([
        "style-complete",
        "style-stuck",
        "style-quarantine",
        "style-e1",
        "style-undo-drill",
        "style-unsorted",
        "style-shape",
        "style-areas"
      ])
    );
    expect(
      analyzeRun(run({ meta: metaOf({}) })).checks.some((entry) => entry.id.startsWith("style-"))
    ).toBe(false);
  });

  describe("stuck jobs", () => {
    const stuck = (jobs: Job[], extra: Partial<SoakSample> = {}) =>
      checkOf(
        soakStyleChecks(run({ samples: [sample(0), sample(90 * minute, jobs, extra)] }), context),
        "style-stuck"
      )!;

    it("passes with no running or due job unchanged for the bound, and fails with one", () => {
      const fresh = job("a", { status: "running", updatedAt: start + 80 * minute });
      expect(stuck([fresh]).status).toBe("pass");
      // 59 minutes is not stuck; 70 is (F4's bar: an hour).
      expect(stuck([job("g", { status: "running", updatedAt: start + 31 * minute })]).status).toBe(
        "pass"
      );
      const old = job("b", { status: "running", updatedAt: start + 20 * minute });
      const failed = stuck([fresh, old]);
      expect(failed.status).toBe("fail");
      expect(failed.value).toBe("1 of 2 listed job(s) at " + at(90 * minute));
      expect(failed.details[0]).toContain("unchanged for 70 min");
    });

    it("measures a queued job from when it came due, and leaves a blocked one out", () => {
      const dueLate = job("c", { updatedAt: start, runAfter: start + 80 * minute });
      const blocked = job("d", {
        updatedAt: start,
        runAfter: start,
        blockedClass: "paused",
        blockedReason: "autonomy_off",
        blockedAt: start
      });
      expect(stuck([dueLate, blocked]).status).toBe("pass");
      expect(stuck([job("e", { updatedAt: start + 5 * minute, runAfter: start })]).status).toBe(
        "fail"
      );
    });

    it("says how many queued jobs the sample did not list", () => {
      expect(stuck([], { jobsTruncated: 12 }).details[0]).toContain("12 queued job(s)");
    });
  });

  describe("the exact-undo drill", () => {
    const verdict = (events: SoakEvent[]) =>
      checkOf(
        soakStyleChecks(run({ events: [shapeRecord(), ...events] }), context),
        "style-undo-drill"
      )!;
    // The plan schedules four: minutes 20, 45, 70 and 95.
    const all = (outcomes: Array<[ActionRecord["status"], string]>) =>
      outcomes.map(([status, outcome], index) => drill(index, status, outcome));

    it("passes when every scheduled drill is recorded, none failed and two are exact, and reports the rate", () => {
      const check = verdict(
        all([
          ["ok", "exact"],
          ["ok", "exact"],
          ["ok", "inconclusive"],
          ["skipped", "no_tree"]
        ])
      );
      expect(check.status).toBe("pass");
      expect(check.value).toBe(
        "2 exact, 0 failed, 1 inconclusive, 1 skipped, 0 unrecorded of 4 scheduled; rate 100.00 % (reported)"
      );
    });

    it("reads REVIEW when a scheduled drill has no record: a hung drill writes none", () => {
      const check = verdict([
        drill(0, "ok", "exact"),
        drill(1, "ok", "exact"),
        drill(2, "ok", "exact")
      ]);
      expect(check.status).toBe("review");
      expect(check.details).toContain("no record for drill(s) 3: a hung or lost drill writes none");
      expect(check.data).toMatchObject({ scheduled: 4, unrecorded: 1 });
    });

    it("needs two exact drills: one exact of four recorded is REVIEW", () => {
      const check = verdict(
        all([
          ["ok", "exact"],
          ["ok", "inconclusive"],
          ["ok", "inconclusive"],
          ["ok", "inconclusive"]
        ])
      );
      expect(check.status).toBe("review");
      expect(check.details).toContain("1 exact of the 2 the bar needs");
    });

    it("fails on one failed drill, names why and the topic it left in the tree", () => {
      const failed = drill(
        1,
        "failed",
        "not_exact",
        "The undo did not restore the stored records of the tree"
      );
      failed.detail = { outcome: "not_exact", createdTopicId: "t-77" };
      const check = verdict([
        drill(0, "ok", "exact"),
        failed,
        drill(2, "ok", "exact"),
        drill(3, "ok", "exact")
      ]);
      expect(check.status).toBe("fail");
      expect(check.value).toContain("3 exact, 1 failed");
      expect(check.details[0]).toContain("The undo did not restore");
      expect(check.details[0]).toContain("the topic t-77 stays in the tree");
    });

    it("reads REVIEW when no drill ran", () => {
      expect(verdict([]).status).toBe("review");
      expect(verdict([]).details).toContain("no drill ran: the plan's undoDrill step never fired");
    });
  });

  describe("E1's blocked count and exposure", () => {
    it("passes with no blocked task and reports the exposure, fails with one", () => {
      const twoScopes = [
        job("a", { type: "note-embedding", lane: "heavy", scopeKey: "root:1" }),
        job("b", { type: "note-embedding", lane: "heavy", scopeKey: "root:2" })
      ];
      // Two due tasks of different scopes for 5 samples while the worker is busy: exposure, no event.
      const samples = Array.from({ length: 6 }, (_, index) =>
        sample(index * minute, [
          job("r", {
            type: "note-embedding",
            lane: "heavy",
            status: "running",
            scopeKey: "root:9"
          }),
          ...twoScopes
        ])
      );
      const reading = checkOf(soakStyleChecks(run({ samples }), context), "style-e1")!;
      expect(reading.status).toBe("pass");
      expect(reading.data).toMatchObject({ blocked: 0, lockEvents: 0 });
      expect(reading.value).toContain("0 blocked task(s)");
      expect(Number(reading.data!.exposure)).toBeGreaterThan(0);

      // The same two due for 20 minutes with every worker idle: a blocked task.
      const idle = Array.from({ length: 21 }, (_, index) =>
        sample(index * minute, [
          job("x", { type: "note-embedding", lane: "heavy", scopeKey: "root:1" })
        ])
      );
      const blockedRead = checkOf(soakStyleChecks(run({ samples: idle }), context), "style-e1")!;
      expect(blockedRead.status).toBe("fail");
      expect(Number(blockedRead.data!.blocked)).toBeGreaterThan(0);
    });
  });

  describe("quarantine share", () => {
    const finished = (
      id: string,
      subject: string,
      overrides: Partial<JobDoneRecord> = {}
    ): JobDoneRecord => ({
      type: "job_done",
      id,
      jobType: "relation-link",
      lane: "light",
      status: "succeeded",
      outcome: "done",
      scopeKey: null,
      subjectKey: subject,
      attempts: 1,
      createdAt: at(minute),
      finishedAt: at(2 * minute),
      quarantinedAt: null,
      resultStatus: "completed",
      inputFingerprint: `f-${subject}`,
      ...overrides
    });

    it("is E2's own reading under the end state's name: 1 % of inputs is the bar", () => {
      const jobs = Array.from({ length: 200 }, (_, index) => finished(`j${index}`, `s${index}`));
      const clean = checkOf(
        soakStyleChecks(run({ events: [shapeRecord(), ...jobs] }), context),
        "style-quarantine"
      )!;
      expect(clean.title).toBe("Soak-style end: quarantine share");
      expect(clean.status).toBe("pass");
      expect(clean.value).toContain("0 quarantined of 200 input(s)");
      const one = [...jobs.slice(1), finished("q", "s0", { quarantinedAt: at(5 * minute) })];
      expect(
        checkOf(
          soakStyleChecks(run({ events: [shapeRecord(), ...one] }), context),
          "style-quarantine"
        )!.status
      ).toBe("pass");
      const outcomes = Array.from({ length: 3 }, (_, index): OutcomeRecord => ({
        type: "outcome",
        at: at(5 * minute),
        kind: "relation-link",
        subjectKey: `s${index}`,
        lastOutcome: "failed",
        lastFingerprint: `f-s${index}`,
        failedFingerprint: `f-s${index}`,
        consecutiveFailures: 3,
        lastErrorClass: "x",
        quarantinedAt: at(6 * minute)
      }));
      expect(
        checkOf(
          soakStyleChecks(run({ events: [shapeRecord(), ...jobs, ...outcomes] }), context),
          "style-quarantine"
        )!.status
      ).toBe("fail");
    });
  });

  describe("Unsorted and the tree's shape (reported)", () => {
    const read = (record: EndStateRecord | null, plan: object = { endState }) =>
      soakStyleChecks(run({ meta: metaOf(plan), events: record ? [record] : [] }), context)!;

    it("passes a tree inside every bar", () => {
      const checks = read(shapeRecord());
      expect(checkOf(checks, "style-unsorted")).toMatchObject({
        status: "pass",
        value: "1.20 % of 180 placed item(s)"
      });
      expect(checkOf(checks, "style-shape")).toMatchObject({
        status: "pass",
        value:
          "mean depth 3.40, 90.00 % of 10 internal node(s) at 4-9 children, 0 single-child chain(s), 30 topic(s)"
      });
    });

    it("reads REVIEW from a miss while reported, and FAIL once the plan says gating", () => {
      const miss = shapeRecord({
        meanDepth: 4.8,
        unsortedShare: 0.05,
        internalAt4to9: 5,
        singleChildChains: 2
      });
      const reported = read(miss);
      expect(checkOf(reported, "style-unsorted")!.status).toBe("review");
      const shape = checkOf(reported, "style-shape")!;
      expect(shape.status).toBe("review");
      expect(shape.details.slice(0, 3)).toEqual([
        "mean depth 4.80 > 4.5",
        "50.00 % of internal nodes at 4-9 children < 80.00 %",
        "2 single-child chain(s) > 0"
      ]);
      expect(shape.details[3]).toContain("qualifies: no");
      const gating = read(miss, {
        endState: { ...endState, shape: { ...endState.shape, gating: true } }
      });
      expect(checkOf(gating, "style-unsorted")!.status).toBe("fail");
      expect(checkOf(gating, "style-shape")!.status).toBe("fail");
      expect(checkOf(gating, "style-shape")!.bar).toContain("(gating)");
    });

    it("prints the I-01 qualification line, figure by figure, with the 10 % margin", () => {
      const checks = read(shapeRecord());
      expect(checkOf(checks, "style-shape")!.details[0]).toBe(
        "I-01 qualification (10.00 % margin, reported only): mean depth <= 4.05: qualifies: yes; internal nodes at 4-9 children >= 88.00 %: qualifies: yes; single-child chains <= 0: qualifies: yes"
      );
      expect(checkOf(checks, "style-unsorted")!.details[0]).toBe(
        "I-01 qualification (10.00 % margin, reported only): Unsorted <= 1.80 %: qualifies: yes"
      );
      // In bar, but not with the margin: depth 4.3 passes 4.5 and does not qualify at 4.05.
      const close = read(shapeRecord({ meanDepth: 4.3, unsortedShare: 0.019 }));
      expect(checkOf(close, "style-shape")!.status).toBe("pass");
      expect(checkOf(close, "style-shape")!.details[0]).toContain(
        "mean depth <= 4.05: qualifies: no"
      );
      expect(checkOf(close, "style-unsorted")!.details[0]).toContain("qualifies: no");
    });

    it("reads REVIEW, not PASS, for a tree with items and no internal topic below the root", () => {
      const ungrouped = checkOf(
        read(shapeRecord({ internalNodes: 0, internalAt4to9: 0 })),
        "style-shape"
      )!;
      expect(ungrouped.status).toBe("review");
      expect(ungrouped.details).toContain(
        "no internal topic below the root over placed items: the tree was not grouped"
      );
    });

    it("does not read Unsorted from fewer items than the plan's minimum", () => {
      const checks = read(shapeRecord({ items: 30, unsortedShare: 0.2 }));
      expect(checkOf(checks, "style-unsorted")).toMatchObject({ status: "n/a" });
      expect(checkOf(checks, "style-unsorted")!.value).toContain(
        "30 placed item(s), under 50: not read"
      );
    });

    it("says so when the read never ran, found no tree, or failed", () => {
      expect(checkOf(read(null), "style-shape")).toMatchObject({
        status: "review",
        value: "the end-state read never ran"
      });
      const none: EndStateRecord = { type: "end_state", at: at(2 * hour), shape: null };
      expect(checkOf(read(none), "style-shape")!.value).toBe(
        "no tree shape was read (no active tree)"
      );
      const failed: EndStateRecord = { ...none, error: "topics.errors.notFound" };
      expect(checkOf(read(failed), "style-unsorted")!.value).toBe(
        "no tree shape was read: topics.errors.notFound"
      );
    });

    it("notes a read that listed only part of the tree", () => {
      expect(checkOf(read(shapeRecord({ truncated: true })), "style-shape")!.details[0]).toContain(
        "node limit"
      );
    });
  });

  describe("the Areas jobs' outcome and repair calls", () => {
    const areas = (id: string, resultStatus: string, calls?: number): JobDoneRecord => ({
      type: "job_done",
      id,
      jobType: "topic-areas",
      lane: "light",
      status: "succeeded",
      outcome: "done",
      scopeKey: null,
      subjectKey: null,
      attempts: 1,
      createdAt: at(minute),
      finishedAt: at(2 * minute),
      quarantinedAt: null,
      resultStatus,
      ...(calls === undefined ? {} : { areas: { calls } })
    });
    const spec = (areasAtStart: "expected" | "settled") =>
      endStateSpecOf(run({ meta: metaOf({ endState: { ...endState, areasAtStart } }) }))!;

    it("counts the jobs by outcome, the ones that asked and their repair calls", () => {
      const events = [areas("a", "applied", 2), areas("b", "not_due"), areas("c", "invalid", 1)];
      const check = topicAreasCheck(run({ events }), spec("expected"));
      expect(check.status).toBe("pass");
      expect(check.value).toBe(
        "3 topic-areas job(s): applied 1, invalid 1, not_due 1; 2 asked the model (3 call(s), 1 repair call(s))"
      );
      expect(check.data).toEqual({ jobs: 3, asked: 2, calls: 3, repairCalls: 1 });
      // The expected job is listed, the one the first start asks included.
      expect(check.details[0]).toBe("job a finished 2026-11-28T02:32:00.000Z: applied, 2 call(s)");
      expect(topicAreasCheck(run(), spec("expected")).details).toEqual([
        "no Areas job recorded: the first start was expected to ask once"
      ]);
    });

    it("expects the job at the first start, and reads a settled answer asked again as REVIEW", () => {
      const events = [areas("a", "applied", 1)];
      expect(topicAreasCheck(run({ events }), spec("expected")).status).toBe("pass");
      const again = topicAreasCheck(run({ events }), spec("settled"));
      expect(again.status).toBe("review");
      expect(again.details[0]).toContain("provisioning settled the answer");
      expect(
        topicAreasCheck(run({ events: [areas("a", "not_due")] }), spec("settled")).status
      ).toBe("pass");
      expect(topicAreasCheck(run(), spec("expected")).value).toContain(
        "0 topic-areas job(s): none"
      );
    });
  });

  describe("a run that ended early (style-complete)", () => {
    const fourExact = [0, 1, 2, 3].map((index) => drill(index, "ok", "exact"));
    const finished = (index: number) => ({
      type: "job_done" as const,
      id: `j${index}`,
      jobType: "relation-link",
      lane: "light",
      status: "succeeded" as const,
      outcome: "done",
      scopeKey: null,
      subjectKey: `s${index}`,
      attempts: 1,
      createdAt: at(minute),
      finishedAt: at(2 * minute),
      quarantinedAt: null,
      resultStatus: "completed",
      inputFingerprint: `f${index}`
    });
    const good = [...fourExact, ...Array.from({ length: 100 }, (_, index) => finished(index))];
    const samples = [sample(0), sample(90 * minute)];
    const read = (overrides: Partial<LoadedRun>) => {
      const loaded = run({
        events: [shapeRecord(), ...good],
        samples,
        sleepLines: [powerStamp],
        ...overrides
      });
      const checks = soakStyleChecks(loaded, context)!;
      return { checks, verdict: styleVerdictOf(loaded, checks) };
    };

    it("is complete, and every gating check passes, for a run that ended by its duration", () => {
      const { checks, verdict } = read({});
      expect(checkOf(checks, "style-complete")!.status).toBe("pass");
      for (const id of ["style-stuck", "style-quarantine", "style-e1", "style-undo-drill"])
        expect(checkOf(checks, id)!.status).toBe("pass");
      expect(verdict).toBe("pass");
    });

    it("fails a run that died at minute 30 with no end state, and no gating check reads PASS", () => {
      const { checks, verdict } = read({
        meta: metaOf(planProfile, { endedAt: null, endReason: null, durationMs: 2 * hour }),
        events: [...good.slice(0, 1)],
        samples: [sample(0), sample(30 * minute)]
      });
      const complete = checkOf(checks, "style-complete")!;
      expect(complete.status).toBe("fail");
      expect(complete.details).toEqual([
        "ended by no end reason (the run did not end)",
        "no end time in the run's metadata",
        "no end-state record: the end read never ran"
      ]);
      for (const id of ["style-stuck", "style-quarantine", "style-e1", "style-undo-drill"]) {
        expect(checkOf(checks, id)!.status).not.toBe("pass");
        expect(checkOf(checks, id)!.gating).toBe(true);
      }
      expect(checkOf(checks, "style-stuck")!.status).toBe("review");
      expect(checkOf(checks, "style-stuck")!.value).toContain("run incomplete");
      expect(verdict).toBe("fail");
    });

    it.each(["signal", "stop_file", "token_cap", "error"] as const)(
      "fails a run ended early by %s even with an end-state record",
      (reason) => {
        const { checks, verdict } = read({ meta: metaOf(planProfile, { endReason: reason }) });
        expect(checkOf(checks, "style-complete")).toMatchObject({
          status: "fail",
          details: [`ended by ${reason}`]
        });
        expect(checkOf(checks, "style-undo-drill")!.status).toBe("review");
        expect(verdict).toBe("fail");
      }
    );

    it("is not asked of a run still going (--status)", () => {
      const loaded = run({
        meta: metaOf(planProfile, { endedAt: null, endReason: null }),
        events: []
      });
      const checks = soakStyleChecks(loaded, context, { inProgress: true })!;
      expect(checkOf(checks, "style-complete")).toMatchObject({
        status: "n/a",
        value: "in progress"
      });
    });
  });

  describe("the style verdict and the exit code", () => {
    const finished = (index: number): JobDoneRecord => ({
      type: "job_done",
      id: `j${index}`,
      jobType: "relation-link",
      lane: "light",
      status: "succeeded",
      outcome: "done",
      scopeKey: null,
      subjectKey: `s${index}`,
      attempts: 1,
      createdAt: at(minute),
      finishedAt: at(2 * minute),
      quarantinedAt: null,
      resultStatus: "completed",
      inputFingerprint: `f${index}`
    });
    const goodEvents = (): SoakEvent[] => [
      ...[0, 1, 2, 3].map((index) => drill(index, "ok", "exact")),
      ...Array.from({ length: 100 }, (_, index) => finished(index))
    ];

    /** Writes a run directory the report reads, and reports on it. */
    async function reported(
      options: {
        events?: SoakEvent[];
        shape?: Partial<NonNullable<EndStateRecord["shape"]>>;
        plan?: object;
        sleep?: string | null;
        /** A run that died: no end time, no end reason, no end state, its last sample at minute 30. */
        dead?: boolean;
      } = {}
    ) {
      const directory = mkdtempSync(join(tmpdir(), "soak-style-run-"));
      scratch.push(directory);
      const events = [
        ...(options.events ?? goodEvents()),
        ...(options.dead ? [] : [shapeRecord(options.shape)])
      ];
      writeFileSync(
        join(directory, "meta.json"),
        JSON.stringify(
          metaOf(
            options.plan ?? planProfile,
            options.dead ? { endedAt: null, endReason: null } : {}
          )
        )
      );
      writeFileSync(
        join(directory, "events.ndjson"),
        `${events.map((event) => JSON.stringify(event)).join("\n")}\n`
      );
      writeFileSync(
        join(directory, "samples.ndjson"),
        `${[sample(0), sample((options.dead ? 30 : 90) * minute)].map((entry) => JSON.stringify(entry)).join("\n")}\n`
      );
      writeFileSync(join(directory, "task-runs.ndjson"), "");
      // A run meant to pass has its power record kept to the end; `sleep: null` writes none.
      if (options.sleep !== null)
        writeFileSync(join(directory, pmsetSleepFile), options.sleep ?? `${powerStamp}\n`);
      const result = await runSoakReport([directory]);
      const json = JSON.parse(readFileSync(join(directory, "report.json"), "utf8")) as {
        styleVerdict: string | null;
        checks: Check[];
      };
      return { ...result, json };
    }

    it("leaves the verdict pass and the exit code 0 when only a reported figure misses", async () => {
      const result = await reported({
        shape: { meanDepth: 4.9, unsortedShare: 0.08, singleChildChains: 3 }
      });
      expect(result.json.checks.find((entry) => entry.id === "style-shape")).toMatchObject({
        status: "review",
        gating: false
      });
      expect(result.json.checks.find((entry) => entry.id === "style-unsorted")!.status).toBe(
        "review"
      );
      expect(result.json.styleVerdict).toBe("pass");
      expect(result.code).toBe(0);
      expect(result.text).toContain("Style verdict: PASS");
    });

    it("gives inconclusive and exit code 2 for a Sleep line inside the run, with its timestamp", async () => {
      const result = await reported({
        sleep: `${powerStamp}\n${sleepAt("03:10:00")}\n`
      });
      expect(result.json.styleVerdict).toBe("inconclusive");
      expect(result.code).toBe(2);
      const sleep = result.json.checks.find((entry) => entry.id === "host-sleep")!;
      expect(sleep.details[0]).toContain("the Mac slept at 2026-11-28 03:10:00 +0000");
      expect(sleep.data).toMatchObject({ sleepLines: 1, firstSleepAt: "2026-11-28T03:10:00.000Z" });
    });

    // A failure BEFORE a host event is red; one after it is inconclusive (exit-runs.md).
    const failingDrillAt = (minutes: number) => {
      const events = goodEvents();
      const failed = drill(3, "failed", "not_exact", "The undo did not restore the stored records");
      failed.startedAt = at(minutes * minute);
      events[3] = failed;
      return events;
    };

    it("keeps fail and exit code 1 when the drill failed at minute 20 and the Mac slept at minute 100", async () => {
      const result = await reported({
        events: failingDrillAt(20),
        sleep: `${powerStamp}\n${sleepAt("04:10:00")}\n`
      });
      expect(result.json.styleVerdict).toBe("fail");
      expect(result.code).toBe(1);
    });

    it("reads inconclusive and exit code 2 when the Mac slept at minute 10 and the drill failed at minute 20", async () => {
      const result = await reported({
        events: failingDrillAt(20),
        sleep: `${powerStamp}\n${sleepAt("02:40:00")}\n`
      });
      expect(result.json.styleVerdict).toBe("inconclusive");
      expect(result.code).toBe(2);
    });

    it("reads an end-of-run failure (no timestamp) as inconclusive once the Mac slept", () => {
      const loaded = run({ sleepLines: [powerStamp, sleepAt("04:10:00")] });
      const gatingFail = (id: string, extra: Partial<Check> = {}): Check => ({
        id,
        title: id,
        bar: "",
        gating: true,
        status: "fail",
        value: "",
        details: [],
        ...extra
      });
      const sleeping = sleepCheck(loaded, { requireStamp: true })!;
      // Stuck jobs, quarantine and completeness come after any sleep in the window.
      for (const id of ["style-stuck", "style-quarantine", "style-complete"])
        expect(styleVerdictOf(loaded, [gatingFail(id), sleeping])).toBe("inconclusive");
      // An E1 event due at minute 30 precedes the sleep at minute 100; one at minute 110 does not.
      const e1At = (minutes: number) =>
        gatingFail("style-e1", { data: { blocked: 1, firstFailureAt: at(minutes * minute) } });
      expect(styleVerdictOf(loaded, [e1At(30), sleeping])).toBe("fail");
      expect(styleVerdictOf(loaded, [e1At(110), sleeping])).toBe("inconclusive");
    });

    it("reads inconclusive for a missing power record, with exit code 2: no record is not 'no sleep'", async () => {
      const result = await reported({ sleep: null });
      expect(result.json.styleVerdict).toBe("inconclusive");
      expect(result.code).toBe(2);
      const sleep = result.json.checks.find((entry) => entry.id === "host-sleep")!;
      expect(sleep).toMatchObject({ status: "review", value: "power record missing" });
      expect(sleep.details[0]).toContain("must run under watch-soak.sh");
      expect(sleep.data).toBeUndefined();
    });

    it("reads inconclusive when the power record ends before the run, or carries no read stamp", async () => {
      const early = await reported({ sleep: `# pmset-read-at ${at(60 * minute)}\n` });
      expect(early.json.styleVerdict).toBe("inconclusive");
      expect(early.code).toBe(2);
      const check = early.json.checks.find((entry) => entry.id === "host-sleep")!;
      expect(check.details[0]).toContain("power record ends before the run");
      expect(check.data).toMatchObject({ sleepLines: 0, recordEndsAt: at(60 * minute) });
      const unstamped = await reported({ sleep: "" });
      expect(unstamped.json.styleVerdict).toBe("inconclusive");
      expect(
        unstamped.json.checks.find((entry) => entry.id === "host-sleep")!.details[0]
      ).toContain("no read stamp");
    });

    it("pins the shape of a full report in styleReportSchema, for the collector", async () => {
      const result = await reported();
      const parsed = styleReportSchema.parse(result.json);
      expect(parsed.styleVerdict).toBe("pass");
      expect(
        parsed.checks
          .filter((check) => check.id.startsWith("style-") || check.id === "host-sleep")
          .map((check) => check.id)
          .toSorted()
      ).toEqual([
        "host-sleep",
        "style-areas",
        "style-complete",
        "style-e1",
        "style-quarantine",
        "style-shape",
        "style-stuck",
        "style-undo-drill",
        "style-unsorted"
      ]);
      const data = (id: string) => parsed.checks.find((check) => check.id === id)?.data;
      expect(data("style-undo-drill")).toMatchObject({
        scheduled: 4,
        recorded: 4,
        exact: 4,
        failed: 0
      });
      expect(data("style-quarantine")).toEqual({ quarantined: 0, inputs: 100 });
      expect(data("style-stuck")).toEqual({ count: 0, thresholdMinutes: 60 });
      expect(data("style-complete")).toMatchObject({ endReason: "duration", endState: true });
      expect(data("style-shape")).toMatchObject({ meanDepth: 3.4, fanOutInTarget: 0.9 });
      expect(data("style-unsorted")).toEqual({ items: 180, share: 0.012 });
      expect(data("host-sleep")).toMatchObject({ sleepLines: 0 });
    });

    it("rejects an invalid report, one rule at a time", async () => {
      const result = await reported();
      const fresh = () =>
        structuredClone(result.json) as unknown as {
          styleVerdict: string;
          checks: Array<Record<string, unknown> & { id: string }>;
        };
      expect(styleReportSchema.safeParse(fresh()).success).toBe(true);
      // An unknown field in a style check's data.
      const data = fresh();
      (data.checks.find((check) => check.id === "style-e1")!.data as Record<string, unknown>) = {
        events: 0
      };
      expect(styleReportSchema.safeParse(data).success).toBe(false);
      // An unknown field on the style check itself: rejected, not dropped.
      const field = fresh();
      field.checks.find((check) => check.id === "style-stuck")!.extra = true;
      expect(styleReportSchema.safeParse(field).success).toBe(false);
      // A style verdict that is none of the three.
      const verdict = fresh();
      verdict.styleVerdict = "green";
      expect(styleReportSchema.safeParse(verdict).success).toBe(false);
      // A missing verdict (a run with no endState) is no style report either.
      const missing = fresh() as Record<string, unknown>;
      missing.styleVerdict = null;
      expect(styleReportSchema.safeParse(missing).success).toBe(false);
    });

    it("keeps a dead run red: a Sleep line after its death is no part of the run", async () => {
      // Died at minute 30; the Mac slept at minute 70 (03:40).
      const result = await reported({
        dead: true,
        sleep: `${powerStamp}\n${sleepAt("03:40:00")}\n`
      });
      expect(result.json.styleVerdict).toBe("fail");
      expect(result.code).toBe(1);
      expect(result.json.checks.find((entry) => entry.id === "host-sleep")!.data).toMatchObject({
        sleepLines: 0
      });
      // A Sleep line before its death still counts: inside the run, so the run is inconclusive.
      const before = await reported({
        dead: true,
        sleep: `${powerStamp}\n${sleepAt("02:50:00")}\n`
      });
      expect(before.json.styleVerdict).toBe("inconclusive");
      expect(before.code).toBe(2);
    });

    it("keeps a dead run red with no power record, and a failed drill red with a stale one", async () => {
      const dead = await reported({ dead: true, sleep: null });
      expect(dead.json.styleVerdict).toBe("fail");
      expect(dead.code).toBe(1);
      // A clean run with no record cannot claim a pass.
      const clean = await reported({ sleep: null });
      expect(clean.json.styleVerdict).toBe("inconclusive");
      expect(clean.code).toBe(2);
      const failed = await reported({
        events: failingDrillAt(20),
        sleep: `# pmset-read-at ${at(60 * minute)}\n`
      });
      expect(failed.json.styleVerdict).toBe("fail");
      expect(failed.code).toBe(1);
    });

    describe("E1's failure time is the confirmation of its blocked window", () => {
      // Due and unclaimed from minute 30, every worker idle: the window opens at 30 and is
      // confirmed 15 minutes later. E1 needs three idle samples first, so it opens at minute 32 and
      // is confirmed at minute 47.
      const blocked = Array.from({ length: 21 }, (_, index) =>
        sample((30 + index) * minute, [
          job("x", { type: "note-embedding", lane: "heavy", scopeKey: "root:1" })
        ])
      );
      const verdictWith = (sleepLine: string) => {
        const loaded = run({ samples: blocked, sleepLines: [powerStamp, sleepLine] });
        const checks = soakStyleChecks(loaded, context)!;
        return { checks, verdict: styleVerdictOf(loaded, checks) };
      };

      it("dates the failure at the confirmation, not at the window's start", () => {
        const { checks } = verdictWith(sleepAt("03:10:00"));
        expect(checkOf(checks, "style-e1")!.data).toMatchObject({
          firstFailureAt: at(47 * minute)
        });
      });

      it("reads inconclusive when the Mac slept inside the window (minute 40), fail when after it (minute 50)", () => {
        expect(verdictWith(sleepAt("03:10:00")).verdict).toBe("inconclusive");
        expect(verdictWith(sleepAt("03:20:00")).verdict).toBe("fail");
      });
    });

    describe("a mid-run reading (--status)", () => {
      const finished = (index: number, quarantined: boolean): JobDoneRecord => ({
        type: "job_done",
        id: `j${index}`,
        jobType: "relation-link",
        lane: "light",
        status: "succeeded",
        outcome: "done",
        scopeKey: null,
        subjectKey: `s${index}`,
        attempts: 1,
        createdAt: at(minute),
        finishedAt: at(2 * minute),
        quarantinedAt: quarantined ? at(3 * minute) : null,
        resultStatus: "completed",
        inputFingerprint: `f${index}`
      });
      // One of 60 inputs quarantined: 1.7 %, over the bar, though the run would end near 0.6 %.
      const jobs = Array.from({ length: 60 }, (_, index) => finished(index, index === 0));
      const stuckSample = sample(90 * minute, [
        job("s", { status: "running", updatedAt: start + 10 * minute })
      ]);
      const loaded = () =>
        run({ events: [...jobs], samples: [sample(0), stuckSample], sleepLines: [powerStamp] });

      it("reads the end-state ratios as REVIEW, never FAIL, and a drill or E1 FAIL stays", () => {
        const mid = soakStyleChecks(loaded(), context, { inProgress: true })!;
        expect(checkOf(mid, "style-quarantine")).toMatchObject({ status: "review" });
        expect(checkOf(mid, "style-quarantine")!.value).toContain("mid-run reading");
        expect(checkOf(mid, "style-stuck")!.status).toBe("review");
        // The same reading at the end of the run is the bar's.
        const end = soakStyleChecks(loaded(), context)!;
        expect(checkOf(end, "style-quarantine")!.status).toBe("fail");
        expect(checkOf(end, "style-stuck")!.status).toBe("fail");
        // A drill that failed is final the moment it fails.
        const failed = drill(0, "failed", "not_exact", "The undo did not restore");
        const midDrill = soakStyleChecks(
          run({ events: [failed], samples: [sample(0)], sleepLines: [powerStamp] }),
          context,
          { inProgress: true }
        )!;
        expect(checkOf(midDrill, "style-undo-drill")!.status).toBe("fail");
      });
    });

    it("carries no event count for E1 with no sample, and a review", () => {
      const check = checkOf(soakStyleChecks(run({ samples: [] }), context), "style-e1")!;
      expect(check.status).toBe("review");
      expect(check.data).toBeUndefined();
    });

    it("gives fail and exit code 1 for a gating miss, a failed drill", async () => {
      const events = goodEvents();
      events[3] = drill(
        3,
        "failed",
        "not_exact",
        "The undo did not restore the stored records of the tree"
      );
      const result = await reported({ events });
      expect(result.json.styleVerdict).toBe("fail");
      expect(result.code).toBe(1);
    });

    it("lets a plan that gates the shape fail on a shape miss", async () => {
      const gated = {
        ...planProfile,
        endState: { ...endState, shape: { ...endState.shape, gating: true } }
      };
      const result = await reported({ plan: gated, shape: { meanDepth: 4.9 } });
      expect(result.json.styleVerdict).toBe("fail");
      expect(result.code).toBe(1);
    });

    it("reads inconclusive, not pass, when a gating reading could not be taken", async () => {
      const result = await reported({ events: [] });
      expect(result.json.styleVerdict).toBe("inconclusive");
      expect(result.code).toBe(2);
    });

    it("gives a plan with no endState no style verdict and no style line (its exit codes: report.test.ts)", async () => {
      const plain = {
        ...planProfile,
        endState: undefined,
        driver: { ...planProfile.driver, undoDrill: undefined }
      };
      const result = await reported({ events: [], plan: plain });
      expect(result.json.styleVerdict).toBeNull();
      expect(result.text).not.toContain("Style verdict");
      expect(result.json.checks.some((entry) => entry.id.startsWith("style-"))).toBe(false);
    });
  });
});
