import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  auditByTask,
  cassetteResponseCounts,
  classifyLeftoverJobs,
  recordedSince,
  scanLogSignals,
  startLaunchRecord,
  summarizeRecord,
  writeRecordSummary,
  type AuditRow,
  type LaunchRecord
} from "./record-summary.js";
import type { ProfileDb, UnfinishedJob } from "./db.js";

let folder: string;
beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), "journeys-record-summary-"));
});
afterAll(async () => {
  await rm(folder, { recursive: true, force: true });
});

const key = (n: number) => n.toString(16).padStart(64, "0");

/** A cassette entry with `responses` made-up responses (no real prompt or output). */
async function entry(cassetteDir: string, n: number, taskType: string, responses: number) {
  const k = key(n);
  const shard = join(cassetteDir, "entries", k.slice(0, 2));
  await mkdir(shard, { recursive: true });
  await writeFile(
    join(shard, `${k}.json`),
    JSON.stringify({
      key: k,
      taskType,
      request: { input: "made-up prompt" },
      responses: Array.from({ length: responses }, () => ({ output: "made-up output" }))
    })
  );
}

const noSignals = {
  recordMode: 1,
  cassetteMiss: 0,
  liveTokenCap: 0,
  oauthRefresh: 0,
  cassetteRefused: 0
};

function launch(overrides: Partial<LaunchRecord> = {}): LaunchRecord {
  return {
    profile: "j1",
    startedAt: "2026-11-17T20:00:00.000Z",
    endedAt: "2026-11-17T21:00:00.000Z",
    recordedByTask: {},
    audit: {},
    failedJobs: {},
    repeatedJobs: {},
    log: { ...noSignals },
    problems: [],
    ...overrides
  };
}

describe("what a launch added to the take", () => {
  it("counts the responses each entry gained, per task type, new entries included", async () => {
    const cassette = join(folder, "take");
    await entry(cassette, 1, "summarization", 1);
    await entry(cassette, 2, "embedding", 2);
    const before = await cassetteResponseCounts(cassette);
    await entry(cassette, 2, "embedding", 3);
    await entry(cassette, 3, "structured-output", 2);
    await writeFile(join(cassette, "entries", key(1).slice(0, 2), "torn.json"), "{");
    const after = await cassetteResponseCounts(cassette);
    expect(recordedSince(before, after)).toEqual({ embedding: 1, "structured-output": 2 });
  });

  it("reads an empty cassette as holding nothing", async () => {
    expect((await cassetteResponseCounts(join(folder, "none"))).size).toBe(0);
  });
});

describe("a launch's AI audit", () => {
  it("splits served from live calls, counts failures and retries and the live remote tokens", () => {
    const rows: AuditRow[] = [
      {
        taskType: "summarization",
        runtime: "remote",
        status: "succeeded",
        replayed: true,
        calls: 4,
        retried: 0,
        tokens: 900
      },
      {
        taskType: "summarization",
        runtime: "remote",
        status: "succeeded",
        replayed: false,
        calls: 2,
        retried: 1,
        tokens: 300
      },
      {
        taskType: "summarization",
        runtime: "remote",
        status: "failed",
        replayed: false,
        calls: 1,
        retried: 0,
        tokens: 0
      },
      {
        taskType: "embedding",
        runtime: "local",
        status: "succeeded",
        replayed: false,
        calls: 5,
        retried: 0,
        tokens: 50
      }
    ];
    expect(auditByTask(rows)).toEqual({
      summarization: { served: 4, live: 3, failed: 1, retried: 1, liveTokens: 300 },
      embedding: { served: 0, live: 5, failed: 0, retried: 0, liveTokens: 0 }
    });
  });
});

describe("the app log's signals", () => {
  it("counts lines, the record line as its positive control", () => {
    const text = [
      "AI cassette: record /x/.cache/f5/scratch/journeys/r/cassettes/journeys-f5",
      "Database status: ready",
      "AI cassette miss: no recorded embedding response for key abc",
      "OpenAI Codex OAuth refresh failed [redacted]"
    ].join("\n");
    expect(scanLogSignals(text)).toEqual({
      recordMode: 1,
      cassetteMiss: 1,
      liveTokenCap: 0,
      oauthRefresh: 1,
      cassetteRefused: 0
    });
  });
});

describe("the work a launch leaves at quit", () => {
  const job = (overrides: Partial<UnfinishedJob>): UnfinishedJob => ({
    type: "note-embedding",
    status: "queued",
    dedupeKey: null,
    blockedClass: null,
    ...overrides
  });
  const settledAndBlocked = [
    job({}),
    job({ status: "running" }),
    job({ type: "topic-overview-refresh", status: "running" }),
    // Queued but set aside by a blocker: still work the take ended without.
    job({ type: "relation-match", blockedClass: "remote" }),
    job({ type: "relation-match", blockedClass: "paused" }),
    // The periodic passes, a job due much later, and a model download wait by design.
    job({ type: "gardener", dedupeKey: "gardener-retention" }),
    job({ type: "gardener", dedupeKey: "gardener-retention", blockedClass: "paused" }),
    job({ type: "relation-explain", dedupeKey: "relation-explain-backfill:pass" }),
    job({ type: "topic-audit", scheduledLater: true }),
    job({ type: "topic-audit", scheduledLater: true, blockedClass: "paused" }),
    job({ type: "local-model-download", status: "running" }),
    // A per-relation explanation a backfill pass queued still counts.
    job({ type: "relation-explain", dedupeKey: "relation-explain:abc" })
  ];

  it("counts running and queued work by type, and queued work a blocker holds by type and class", () => {
    expect(classifyLeftoverJobs(settledAndBlocked, false)).toEqual({
      pending: { "note-embedding": 2, "topic-overview-refresh": 1, "relation-explain": 1 },
      blocked: { "relation-match (remote)": 1, "relation-match (paused)": 1 },
      held: {}
    });
    expect(classifyLeftoverJobs([], false)).toEqual({ pending: {}, blocked: {}, held: {} });
  });

  it("sets queued work aside in a held queue, but never a running job", () => {
    expect(classifyLeftoverJobs(settledAndBlocked, true)).toEqual({
      pending: { "note-embedding": 1, "topic-overview-refresh": 1 },
      blocked: {},
      held: { "note-embedding": 1, "relation-match": 2, "relation-explain": 1 }
    });
  });
});

describe("what a launch leaves in its profile, read from the profile's database", () => {
  const launchedAt = new Date("2026-11-18T13:50:00.000Z");
  const hour = 3_600_000;

  interface Fake {
    controls: { paused: boolean; updatedAt: Date } | null;
    jobs: {
      type: string;
      status: string;
      dedupeKey: string | null;
      blockedClass: string | null;
      runAfter: Date | null;
    }[];
  }

  /** A profile database that answers the reads of an audit by their tables. */
  function fakeDb(fake: Fake): ProfileDb {
    return {
      async query<Row extends Record<string, unknown>>(sql: string) {
        if (sql.includes("from settings"))
          return (fake.controls ? [fake.controls] : []) as unknown as Row[];
        if (sql.includes("status::text in ('queued', 'running')"))
          return fake.jobs as unknown as Row[];
        return [] as Row[];
      },
      async close() {}
    };
  }

  /** The fragment of a launch of `profile` that left `fake` behind. */
  async function fragmentOf(profile: string, fake: Fake): Promise<LaunchRecord> {
    const scratch = join(folder, `leftover-${profile}-${Math.random().toString(36).slice(2)}`);
    const cassette = join(scratch, "cassettes", "c");
    await mkdir(cassette, { recursive: true });
    const take = await startLaunchRecord({
      scratchDir: scratch,
      profile,
      cassetteDir: cassette,
      logPath: join(scratch, "app.log"),
      now: () => launchedAt,
      openDb: async () => fakeDb(fake)
    });
    await take.readAudit("/not/read");
    return JSON.parse(await readFile(await take.finish(), "utf8")) as LaunchRecord;
  }

  const queued = (type: string, overrides: Partial<Fake["jobs"][number]> = {}) => ({
    type,
    status: "queued",
    dedupeKey: null,
    blockedClass: null,
    runAfter: new Date(launchedAt.getTime() - 1000),
    ...overrides
  });
  const retention = queued("gardener", {
    dedupeKey: "gardener-retention",
    runAfter: new Date(launchedAt.getTime() + 24 * hour)
  });
  const reasonsOf = (fragment: LaunchRecord) =>
    summarizeRecord({ run: "r", cassette: "c", take: "/t", launches: [fragment] }).void.filter(
      (reason) => reason.includes("when the app was told to quit")
    );

  it("voids a launch that paused and unpaused the queue itself (BASE-J, J1, J2) on queued and blocked work", async () => {
    // The journey unpaused to import and paused again when done: the controls were written inside the launch.
    const fragment = await fragmentOf("j2", {
      controls: { paused: true, updatedAt: new Date(launchedAt.getTime() + 20 * 60_000) },
      jobs: [
        queued("topic-name"),
        queued("relation-promote", { blockedClass: "paused" }),
        retention,
        queued("topic-audit", { runAfter: new Date(launchedAt.getTime() + 6 * hour) })
      ]
    });
    expect(fragment).toMatchObject({
      queueHeld: false,
      pendingJobs: { "topic-name": 1 },
      blockedJobs: { "relation-promote (paused)": 1 },
      heldJobs: {}
    });
    expect(reasonsOf(fragment)).toEqual([
      "j2 (2026-11-18T13:50:00.000Z): 1 topic-name jobs queued or running when the app was told to quit",
      "j2 (2026-11-18T13:50:00.000Z): 1 relation-promote (paused) jobs queued but blocked when the app was told to quit"
    ]);
  });

  it("voids a launch whose queue was not paused at all", async () => {
    const fragment = await fragmentOf("j3", {
      controls: { paused: false, updatedAt: new Date(launchedAt.getTime() - hour) },
      jobs: [queued("topic-name")]
    });
    expect(fragment).toMatchObject({ queueHeld: false, pendingJobs: { "topic-name": 1 } });
    expect(reasonsOf(fragment)).toHaveLength(1);
  });

  it("does not void a clone whose queue was paused before the launch (J4, J8): its queued work waits by design", async () => {
    // BASE-J's last step paused the queue an hour before this clone started; the journey never touched it.
    const fragment = await fragmentOf("j4", {
      controls: { paused: true, updatedAt: new Date(launchedAt.getTime() - hour) },
      jobs: [
        queued("topic-audit"),
        queued("relation-promote"),
        queued("topic-name", { blockedClass: "paused" }),
        queued("topic-areas"),
        retention
      ]
    });
    expect(fragment).toMatchObject({
      queueHeld: true,
      pendingJobs: {},
      blockedJobs: {},
      heldJobs: { "topic-audit": 1, "relation-promote": 1, "topic-name": 1, "topic-areas": 1 }
    });
    expect(reasonsOf(fragment)).toEqual([]);
  });

  it("still voids a held clone on a job that was running at quit", async () => {
    const fragment = await fragmentOf("j8", {
      controls: { paused: true, updatedAt: new Date(launchedAt.getTime() - hour) },
      jobs: [queued("topic-overview-refresh", { status: "running" })]
    });
    expect(reasonsOf(fragment)).toEqual([
      "j8 (2026-11-18T13:50:00.000Z): 1 topic-overview-refresh jobs queued or running when the app was told to quit"
    ]);
  });

  it("does not void a settled launch on the daily pass or on a job due much later", async () => {
    const fragment = await fragmentOf("j1", {
      controls: { paused: true, updatedAt: new Date(launchedAt.getTime() + hour) },
      jobs: [
        retention,
        { ...retention, blockedClass: "paused" },
        queued("topic-audit", { runAfter: new Date(launchedAt.getTime() + 25 * hour) })
      ]
    });
    expect(reasonsOf(fragment)).toEqual([]);
  });

  it("reads a profile with no controls row as not held", async () => {
    const fragment = await fragmentOf("j1", { controls: null, jobs: [queued("topic-name")] });
    expect(fragment.queueHeld).toBe(false);
    expect(reasonsOf(fragment)).toHaveLength(1);
  });
});

describe("the record summary", () => {
  it("adds the launches up and has nothing to void in a clean take", () => {
    const summary = summarizeRecord({
      run: "20261117T200000Z-rec",
      cassette: "firstrun-hybrid-f4",
      take: "/run/cassettes/firstrun-hybrid-f4",
      now: new Date("2026-11-17T23:00:00.000Z"),
      launches: [
        launch({ profile: "base" }),
        launch({ profile: "j1" }),
        launch({
          profile: "base",
          recordedByTask: { summarization: 3 },
          audit: { summarization: { served: 10, live: 3, failed: 0, retried: 1, liveTokens: 1200 } }
        }),
        launch({
          profile: "j2",
          recordedByTask: { summarization: 2, embedding: 7 },
          audit: {
            summarization: { served: 13, live: 2, failed: 0, retried: 0, liveTokens: 800 },
            embedding: { served: 0, live: 7, failed: 0, retried: 0, liveTokens: 0 }
          }
        }),
        launch({ profile: "j3", recordedByTask: { "structured-output": 1 } }),
        launch({ profile: "j4", recordedByTask: { embedding: 1, "text-generation": 1 } }),
        launch({ profile: "j8", recordedByTask: { "structured-output": 1 }, pendingJobs: {} })
      ]
    });
    expect(summary.totals).toEqual({
      recordedByTask: {
        summarization: 5,
        embedding: 8,
        "structured-output": 2,
        "text-generation": 1
      },
      servedByTask: { summarization: 23 },
      liveByTask: { summarization: 5, embedding: 7 },
      failedAiCallsByTask: {},
      retriedAiCallsByTask: { summarization: 1 },
      liveTokens: 2000,
      failedJobs: {},
      repeatedJobs: {},
      pendingJobs: {},
      blockedJobs: {}
    });
    expect(summary.void).toEqual([]);
    expect(summary.writtenAt).toBe("2026-11-17T23:00:00.000Z");
  });

  it("lists every reason to void the take", () => {
    const summary = summarizeRecord({
      run: "r",
      cassette: "c",
      take: "/t",
      launches: [
        launch({
          audit: {
            "structured-output": { served: 0, live: 3, failed: 1, retried: 0, liveTokens: 10 }
          },
          failedJobs: { "atomic-notes": 1 },
          repeatedJobs: { "topic-tree": 2 },
          pendingJobs: { "topic-overview-refresh": 1, "note-embedding": 2 },
          blockedJobs: { "relation-match (paused)": 1 },
          heldJobs: { "topic-name": 4 },
          log: { ...noSignals, recordMode: 0, oauthRefresh: 1 },
          problems: ["the profile's audit could not be read (Error)"]
        })
      ]
    });
    const at = "j1 (2026-11-17T20:00:00.000Z)";
    expect(summary.void).toEqual([
      "base: 0 launches left a record, at least 2 expected",
      "j2: 0 launches left a record, at least 1 expected",
      "j3: 0 launches left a record, at least 1 expected",
      "j4: 0 launches left a record, at least 1 expected",
      "j8: 0 launches left a record, at least 1 expected",
      `${at}: 1 failed structured-output calls`,
      `${at}: 1 failed atomic-notes jobs`,
      `${at}: 2 topic-tree jobs ran more than once`,
      `${at}: 1 topic-overview-refresh jobs queued or running when the app was told to quit`,
      `${at}: 2 note-embedding jobs queued or running when the app was told to quit`,
      `${at}: 1 relation-match (paused) jobs queued but blocked when the app was told to quit`,
      `${at}: 1 app log lines of oauthRefresh`,
      `${at}: the profile's audit could not be read (Error)`
    ]);
    expect(summarizeRecord({ run: "r", cassette: "c", take: "/t", launches: [] }).void).toEqual([
      "no launch left a record"
    ]);
  });
});

describe("a launch record on disk", () => {
  it("is written per launch, without the profile's database when the app had exited, and folded into record.json", async () => {
    const scratch = join(folder, "run");
    const cassette = join(scratch, "cassettes", "c");
    const logPath = join(folder, "evidence", "j1", "app.log");
    await mkdir(join(folder, "evidence", "j1"), { recursive: true });
    await writeFile(logPath, "AI cassette: record from an earlier launch\n");
    await entry(cassette, 7, "summarization", 1);
    let tick = 0;
    const take = await startLaunchRecord({
      scratchDir: scratch,
      profile: "j1",
      cassetteDir: cassette,
      logPath,
      now: () => new Date(Date.UTC(2026, 10, 17, 20, 0, tick++))
    });
    await entry(cassette, 7, "summarization", 2);
    await writeFile(
      logPath,
      "AI cassette: record from an earlier launch\nDatabase status: ready\n"
    );
    const path = await take.finish();
    const fragment = JSON.parse(await readFile(path, "utf8")) as LaunchRecord;
    expect(fragment).toMatchObject({
      profile: "j1",
      recordedByTask: { summarization: 1 },
      audit: null,
      log: { recordMode: 0 },
      problems: ["the app had exited before its audit was read"]
    });
    const summary = await writeRecordSummary({
      run: "r",
      scratchDir: scratch,
      cassette: "c",
      take: cassette
    });
    expect(summary.path).toBe(join(scratch, "record.json"));
    expect(summary.launches).toHaveLength(1);
    const written = await readFile(summary.path, "utf8");
    expect(written).not.toContain("made-up prompt");
    expect(written).not.toContain("made-up output");
    expect(summary.void).toContain("j2: 0 launches left a record, at least 1 expected");
    expect(summary.void).toContain(
      "j1 (2026-11-17T20:00:00.000Z): the app had exited before its audit was read"
    );
  });
});
