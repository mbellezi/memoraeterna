import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { gardenerKindPolicy, knowledgeControlsSettingKey } from "@app/domain";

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
  type LaunchRecord,
  type LeftoverRow
} from "./record-summary.js";
import type { ProfileDb } from "./db.js";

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
  const job = (overrides: Partial<LeftoverRow>): LeftoverRow => ({
    type: "topic-name",
    status: "queued",
    dedupeKey: null,
    blockedClass: null,
    attempts: 0,
    ...overrides
  });

  it("is built on the domain's kind policies: the premises of these tests", () => {
    // Held by the pause gate: a background-budget kind. Not held: a mixed kind that makes model calls,
    // and a kind that is no Gardener kind. A mixed kind with no model call is the one exception.
    expect(gardenerKindPolicy("topic-name")?.budget).toBe("background");
    expect(gardenerKindPolicy("relation-link")).toMatchObject({
      budget: "mixed",
      ai: "generative"
    });
    expect(gardenerKindPolicy("relation-promote")).toMatchObject({ budget: "mixed", ai: "none" });
    expect(gardenerKindPolicy("ingestion")).toBeNull();
  });

  it("counts running and queued work by type, and queued work a blocker holds by type and class", () => {
    const rows = [
      job({}),
      job({ status: "running" }),
      job({ type: "topic-overview", status: "running" }),
      // Queued but set aside by a blocker: still work the take ended without.
      job({ type: "relation-match", blockedClass: "remote" }),
      job({ type: "relation-match", blockedClass: "paused" }),
      // A per-relation explanation a backfill pass queued still counts.
      job({ type: "relation-explain", dedupeKey: "relation-explain:abc" })
    ];
    expect(classifyLeftoverJobs(rows, false)).toEqual({
      pending: { "topic-name": 2, "topic-overview": 1, "relation-explain": 1 },
      blocked: { "relation-match (remote)": 1, "relation-match (paused)": 1 },
      retrying: {},
      held: {}
    });
    expect(classifyLeftoverJobs([], false)).toEqual({
      pending: {},
      blocked: {},
      retrying: {},
      held: {}
    });
  });

  it("sets aside the periodic passes and model downloads, queued or blocked, whatever the queue", () => {
    const rows = [
      job({ type: "gardener-retention", dedupeKey: "gardener-retention" }),
      job({ type: "gardener-retention", dedupeKey: "gardener-retention", blockedClass: "paused" }),
      job({ type: "relation-explain-backfill", dedupeKey: "relation-explain-backfill:pass" }),
      job({ type: "local-model-download" }),
      job({ type: "local-model-download", blockedClass: "network" }),
      job({ type: "local-model-download", status: "running" })
    ];
    for (const held of [false, true])
      expect(classifyLeftoverJobs(rows, held)).toEqual({
        pending: {},
        blocked: {},
        retrying: {},
        held: {}
      });
  });

  it("counts a running periodic pass", () => {
    expect(
      classifyLeftoverJobs(
        [job({ type: "gardener-retention", dedupeKey: "gardener-retention", status: "running" })],
        false
      ).pending
    ).toEqual({ "gardener-retention": 1 });
  });

  it("counts a blocked job whatever its run_after: a cap's next-day clear is still work left", () => {
    // The row carries no `run_after` here on purpose: nothing but the blocker decides.
    expect(
      classifyLeftoverJobs([job({ type: "relation-link", blockedClass: "budget" })], false).blocked
    ).toEqual({ "relation-link (budget)": 1 });
    expect(
      classifyLeftoverJobs([job({ type: "relation-link", blockedClass: "budget" })], true).blocked
    ).toEqual({ "relation-link (budget)": 1 });
  });

  it("counts a queued job waiting to retry after a failed attempt, in a held queue too", () => {
    const rows = [
      job({ attempts: 1 }),
      job({ type: "topic-audit", attempts: 2 }),
      job({ type: "relation-promote", attempts: 1 })
    ];
    for (const held of [false, true])
      expect(classifyLeftoverJobs(rows, held)).toEqual({
        pending: {},
        blocked: {},
        retrying: { "topic-name": 1, "topic-audit": 1, "relation-promote": 1 },
        held: {}
      });
  });

  it("holds in a paused queue only what the pause gate holds, or what makes no model call", () => {
    const rows = [
      // Held: a background-budget kind; a mixed kind that makes no model call; a row the gate stamped.
      job({ type: "topic-name" }),
      job({ type: "topic-audit" }),
      job({ type: "relation-promote" }),
      job({ type: "ingestion", blockedClass: "paused" }),
      job({ type: "topic-name", blockedClass: "paused" }),
      // Still claimed while paused, or making model calls: work the take lacks.
      job({ type: "relation-link" }),
      job({ type: "ingestion" }),
      job({ type: "note-embedding" }),
      job({ type: "relation-link", blockedClass: "budget" })
    ];
    expect(classifyLeftoverJobs(rows, true)).toEqual({
      pending: { "relation-link": 1, ingestion: 1, "note-embedding": 1 },
      blocked: { "relation-link (budget)": 1 },
      retrying: {},
      held: { "topic-name": 2, "topic-audit": 1, "relation-promote": 1, ingestion: 1 }
    });
    // The same rows in a queue that was not held: nothing is set aside.
    expect(classifyLeftoverJobs(rows, false).held).toEqual({});
  });

  it("counts a running job in a held queue", () => {
    expect(
      classifyLeftoverJobs([job({ type: "topic-overview", status: "running" })], true).pending
    ).toEqual({ "topic-overview": 1 });
  });
});

describe("what a launch leaves in its profile, read from the profile's database", () => {
  const launchedAt = new Date("2026-11-18T13:50:00.000Z");
  const minute = 60_000;
  const hour = 60 * minute;
  const later = (ms: number) => new Date(launchedAt.getTime() + ms);

  interface FakeJob {
    type: string;
    status: string;
    dedupeKey: string | null;
    blockedClass: string | null;
    attempts: number;
  }
  interface Fake {
    controls: { paused: boolean; updatedAt: Date } | null;
    jobs: FakeJob[];
  }

  /** The alias or column a select list names: the fake returns a field only when the SQL selects it. */
  const selects = (sql: string, name: string) => {
    const list = sql.slice(0, sql.search(/\bfrom\b/iu));
    return new RegExp(`(\\bas\\s+"?${name}"?\\b)|(\\b${name}\\b\\s*(,|$))`, "iu").test(list);
  };

  /** A profile database that answers the reads of an audit by their tables, strictly. */
  function fakeDb(fake: Fake, controlsParams: unknown[][]): ProfileDb {
    return {
      async query<Row extends Record<string, unknown>>(sql: string, params: unknown[] = []) {
        if (sql.includes("from settings")) {
          controlsParams.push(params);
          if (!fake.controls) return [] as Row[];
          const row: Record<string, unknown> = {};
          if (selects(sql, "paused")) row.paused = fake.controls.paused;
          if (selects(sql, "updatedAt")) row.updatedAt = fake.controls.updatedAt;
          return [row] as Row[];
        }
        if (sql.includes("status::text in ('queued', 'running')"))
          return fake.jobs.map((job) => {
            const row: Record<string, unknown> = {};
            if (selects(sql, "type")) row.type = job.type;
            if (selects(sql, "status")) row.status = job.status;
            if (selects(sql, "dedupeKey")) row.dedupeKey = job.dedupeKey;
            if (selects(sql, "blockedClass")) row.blockedClass = job.blockedClass;
            if (selects(sql, "attempts")) row.attempts = job.attempts;
            return row;
          }) as Row[];
        return [] as Row[];
      },
      async close() {}
    };
  }

  /**
   * The fragment of a launch of `profile` that left `fake` behind. The clock advances: the launch
   * starts at `launchedAt`, every later reading is 30 minutes after it.
   */
  async function fragmentOf(profile: string, fake: Fake) {
    const scratch = join(folder, `leftover-${profile}-${Math.random().toString(36).slice(2)}`);
    const cassette = join(scratch, "cassettes", "c");
    await mkdir(cassette, { recursive: true });
    await writeFile(join(scratch, "app.log"), "");
    let reads = 0;
    const controlsParams: unknown[][] = [];
    const take = await startLaunchRecord({
      scratchDir: scratch,
      profile,
      cassetteDir: cassette,
      logPath: join(scratch, "app.log"),
      now: () => later(reads++ === 0 ? 0 : 30 * minute),
      openDb: async () => fakeDb(fake, controlsParams)
    });
    await take.readAudit("/not/read");
    const fragment = JSON.parse(await readFile(await take.finish(), "utf8")) as LaunchRecord;
    return { fragment, controlsParams };
  }

  const queued = (type: string, overrides: Partial<FakeJob> = {}): FakeJob => ({
    type,
    status: "queued",
    dedupeKey: null,
    blockedClass: null,
    attempts: 0,
    ...overrides
  });
  const retention = queued("gardener-retention", { dedupeKey: "gardener-retention" });
  const reasonsOf = (fragment: LaunchRecord) =>
    summarizeRecord({ run: "r", cassette: "c", take: "/t", launches: [fragment] }).void.filter(
      (reason) => reason.includes("when the app was told to quit")
    );
  const at = (profile: string) => `${profile} (2026-11-18T13:50:00.000Z)`;

  it("reads the controls by their settings key, and every column of the jobs the rules use", async () => {
    const { fragment, controlsParams } = await fragmentOf("j1", {
      controls: { paused: true, updatedAt: later(-hour) },
      jobs: [queued("topic-name", { attempts: 1 }), queued("relation-link", { blockedClass: "x" })]
    });
    expect(controlsParams).toEqual([[knowledgeControlsSettingKey]]);
    expect(fragment).toMatchObject({
      problems: [],
      queueHeld: true,
      retryingJobs: { "topic-name": 1 },
      blockedJobs: { "relation-link (x)": 1 }
    });
  });

  it("voids a launch that paused and unpaused the queue itself (BASE-J, J1, J2) on queued and blocked work", async () => {
    // The journey unpaused to import and paused again when done: the controls were written inside the launch.
    const { fragment } = await fragmentOf("j2", {
      controls: { paused: true, updatedAt: later(10 * minute) },
      jobs: [
        queued("topic-name"),
        queued("relation-promote", { blockedClass: "paused" }),
        retention
      ]
    });
    expect(fragment).toMatchObject({
      queueHeld: false,
      pendingJobs: { "topic-name": 1 },
      blockedJobs: { "relation-promote (paused)": 1 },
      heldJobs: {}
    });
    expect(reasonsOf(fragment)).toEqual([
      `${at("j2")}: 1 topic-name jobs queued or running when the app was told to quit`,
      `${at("j2")}: 1 relation-promote (paused) jobs queued but blocked when the app was told to quit`
    ]);
  });

  it("judges the controls against the launch's start, not against the time they are read", async () => {
    // Written 10 minutes into the launch, read 30 minutes into it: the launch wrote them.
    const { fragment } = await fragmentOf("j2", {
      controls: { paused: true, updatedAt: later(10 * minute) },
      jobs: [queued("topic-name")]
    });
    expect(fragment.queueHeld).toBe(false);
    expect(reasonsOf(fragment)).toHaveLength(1);
  });

  it("does not hold a queue whose controls were written at the very instant of the launch", async () => {
    const { fragment } = await fragmentOf("j2", {
      controls: { paused: true, updatedAt: later(0) },
      jobs: [queued("topic-name")]
    });
    expect(fragment.queueHeld).toBe(false);
    expect(reasonsOf(fragment)).toHaveLength(1);
  });

  it("voids a launch whose queue was not paused at all", async () => {
    const { fragment } = await fragmentOf("j3", {
      controls: { paused: false, updatedAt: later(-hour) },
      jobs: [queued("topic-name")]
    });
    expect(fragment).toMatchObject({ queueHeld: false, pendingJobs: { "topic-name": 1 } });
    expect(reasonsOf(fragment)).toHaveLength(1);
  });

  it("does not void a clone whose queue was paused before the launch (J4, J8) on what the pause holds or no model call", async () => {
    // BASE-J's last step paused the queue an hour before this clone started; the journey never touched it.
    // REC5's four reasons: topic-audit, relation-promote, topic-name, topic-areas.
    const { fragment } = await fragmentOf("j4", {
      controls: { paused: true, updatedAt: later(-hour) },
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

  it("still voids a held clone on work the pause does not hold, a job running at quit and a retry", async () => {
    const { fragment } = await fragmentOf("j8", {
      controls: { paused: true, updatedAt: later(-hour) },
      jobs: [
        queued("ingestion"),
        queued("relation-link"),
        queued("topic-overview", { status: "running" }),
        queued("topic-name", { attempts: 1 }),
        queued("topic-audit")
      ]
    });
    expect(reasonsOf(fragment)).toEqual([
      `${at("j8")}: 1 ingestion jobs queued or running when the app was told to quit`,
      `${at("j8")}: 1 relation-link jobs queued or running when the app was told to quit`,
      `${at("j8")}: 1 topic-overview jobs queued or running when the app was told to quit`,
      `${at("j8")}: 1 topic-name jobs queued for a retry after a failed attempt when the app was told to quit`
    ]);
    expect(fragment.heldJobs).toEqual({ "topic-audit": 1 });
  });

  it("voids a blocked job with no regard for when it is due", async () => {
    const { fragment } = await fragmentOf("j1", {
      controls: { paused: true, updatedAt: later(10 * minute) },
      jobs: [queued("relation-link", { blockedClass: "budget" })]
    });
    expect(reasonsOf(fragment)).toEqual([
      `${at("j1")}: 1 relation-link (budget) jobs queued but blocked when the app was told to quit`
    ]);
  });

  it("does not void a settled launch on the periodic passes or a model download", async () => {
    const { fragment } = await fragmentOf("j1", {
      controls: { paused: true, updatedAt: later(hour) },
      jobs: [
        retention,
        { ...retention, blockedClass: "paused" },
        queued("local-model-download"),
        queued("local-model-download", { blockedClass: "network" })
      ]
    });
    expect(reasonsOf(fragment)).toEqual([]);
  });

  it("reads a profile with no controls row as not held", async () => {
    const { fragment } = await fragmentOf("j1", { controls: null, jobs: [queued("topic-name")] });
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
          profile: "f7-figures",
          recordedByTask: { "text-generation": 2, "document-ocr": 2 },
          audit: {
            "text-generation": { served: 0, live: 2, failed: 0, retried: 0, liveTokens: 2600 },
            "document-ocr": { served: 0, live: 2, failed: 0, retried: 0, liveTokens: 900 }
          },
          queueHeld: true,
          heldJobs: {}
        }),
        launch({
          profile: "f7-structure",
          recordedByTask: { "structured-output": 1 },
          audit: {
            "structured-output": { served: 0, live: 1, failed: 0, retried: 0, liveTokens: 700 }
          },
          queueHeld: true,
          heldJobs: {}
        }),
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
        launch({
          profile: "j4",
          recordedByTask: { embedding: 1, "text-generation": 1 },
          queueHeld: true,
          heldJobs: { "topic-audit": 1, "topic-name": 2 }
        }),
        launch({
          profile: "j8",
          recordedByTask: { "structured-output": 1 },
          pendingJobs: {},
          queueHeld: true,
          heldJobs: { "topic-name": 1 }
        }),
        launch({
          profile: "j0-second-source",
          recordedByTask: { embedding: 1, "structured-output": 1 },
          audit: {
            embedding: { served: 0, live: 1, failed: 0, retried: 0, liveTokens: 0 },
            "structured-output": { served: 5, live: 1, failed: 0, retried: 0, liveTokens: 300 }
          }
        })
      ]
    });
    expect(summary.totals).toEqual({
      recordedByTask: {
        summarization: 5,
        embedding: 9,
        "structured-output": 4,
        "text-generation": 3,
        "document-ocr": 2
      },
      servedByTask: { summarization: 23, "structured-output": 5 },
      liveByTask: {
        summarization: 5,
        embedding: 8,
        "structured-output": 2,
        "text-generation": 2,
        "document-ocr": 2
      },
      failedAiCallsByTask: {},
      retriedAiCallsByTask: { summarization: 1 },
      // The F7 journeys' live tokens count with every other launch's (the cap reads the same sum).
      liveTokens: 6500,
      failedJobs: {},
      repeatedJobs: {},
      pendingJobs: {},
      blockedJobs: {},
      retryingJobs: {},
      // What the held queues set aside is visible without opening the fragments.
      heldJobs: { "topic-audit": 1, "topic-name": 3 },
      heldQueues: [
        "f7-figures (2026-11-17T20:00:00.000Z)",
        "f7-structure (2026-11-17T20:00:00.000Z)",
        "j4 (2026-11-17T20:00:00.000Z)",
        "j8 (2026-11-17T20:00:00.000Z)"
      ]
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
          retryingJobs: { "topic-gate": 3 },
          heldJobs: { "topic-name": 4 },
          log: { ...noSignals, recordMode: 0, oauthRefresh: 1 },
          problems: ["the profile's audit could not be read (Error)"]
        })
      ]
    });
    const at = "j1 (2026-11-17T20:00:00.000Z)";
    expect(summary.void).toEqual([
      "base: 0 launches left a record, at least 2 expected",
      "f7-figures: 0 launches left a record, at least 1 expected",
      "f7-structure: 0 launches left a record, at least 1 expected",
      "j2: 0 launches left a record, at least 1 expected",
      "j3: 0 launches left a record, at least 1 expected",
      "j4: 0 launches left a record, at least 1 expected",
      "j8: 0 launches left a record, at least 1 expected",
      "j0-second-source: 0 launches left a record, at least 1 expected",
      `${at}: 1 failed structured-output calls`,
      `${at}: 1 failed atomic-notes jobs`,
      `${at}: 2 topic-tree jobs ran more than once`,
      `${at}: 1 topic-overview-refresh jobs queued or running when the app was told to quit`,
      `${at}: 2 note-embedding jobs queued or running when the app was told to quit`,
      `${at}: 3 topic-gate jobs queued for a retry after a failed attempt when the app was told to quit`,
      `${at}: 1 relation-match (paused) jobs queued but blocked when the app was told to quit`,
      `${at}: 1 app log lines of oauthRefresh`,
      `${at}: the profile's audit could not be read (Error)`
    ]);
    expect(summary.totals).toMatchObject({
      pendingJobs: { "topic-overview-refresh": 1, "note-embedding": 2 },
      blockedJobs: { "relation-match (paused)": 1 },
      retryingJobs: { "topic-gate": 3 },
      heldJobs: { "topic-name": 4 },
      heldQueues: []
    });
    expect(summarizeRecord({ run: "r", cassette: "c", take: "/t", launches: [] }).void).toEqual([
      "no launch left a record"
    ]);
  });

  it("voids a record of some journeys only, whatever they recorded: it seeds the next pass", () => {
    // Last night's second pass (J2, J3's walk, J4, J8, J0's second source) and a pass of J1 and the
    // two F7 journeys alone: every profile the grep left out is a reason, the base's included.
    const partial = (profiles: readonly string[]) =>
      summarizeRecord({
        run: "r",
        cassette: "c",
        take: "/t",
        launches: profiles.map((profile) => launch({ profile }))
      }).void;
    expect(partial(["base", "base", "j2", "j3", "j4", "j8", "j0-second-source"])).toEqual([
      "f7-figures: 0 launches left a record, at least 1 expected",
      "f7-structure: 0 launches left a record, at least 1 expected",
      "j1: 0 launches left a record, at least 1 expected"
    ]);
    expect(partial(["base", "base", "f7-figures", "f7-structure", "j1"])).toEqual([
      "j2: 0 launches left a record, at least 1 expected",
      "j3: 0 launches left a record, at least 1 expected",
      "j4: 0 launches left a record, at least 1 expected",
      "j8: 0 launches left a record, at least 1 expected",
      "j0-second-source: 0 launches left a record, at least 1 expected"
    ]);
    // Every profile once (the base twice): nothing to void.
    expect(
      partial([
        "base",
        "base",
        "f7-figures",
        "f7-structure",
        "j1",
        "j2",
        "j3",
        "j4",
        "j8",
        "j0-second-source"
      ])
    ).toEqual([]);
  });
});

describe("a no_model block a later launch of the profile cleared", () => {
  // BASE-J's first launch is the sign-in on an empty profile: its topic sweep is stamped `no_model` before a writer
  // exists. Its second launch (the import) leaves none. The identity is the job TYPE: a fragment keeps counts by type.
  const sweep = "topic-sweep (no_model)";
  const minutes = (n: number) => new Date(Date.UTC(2026, 10, 25, 3, n)).toISOString();
  const launchAt = (profile: string, n: number, overrides: Partial<LaunchRecord> = {}) =>
    launch({
      profile,
      startedAt: minutes(n),
      endedAt: minutes(n + 1),
      pendingJobs: {},
      blockedJobs: {},
      retryingJobs: {},
      heldJobs: {},
      ...overrides
    });
  const at = (profile: string, n: number) => `${profile} (${minutes(n)})`;
  /** A record run's launches, BASE-J's two given, every other profile clean. */
  const runOf = (first: Partial<LaunchRecord>, second: Partial<LaunchRecord>) => [
    launchAt("base", 0, first),
    launchAt("base", 1, second),
    launchAt("f7-figures", 5),
    launchAt("f7-structure", 7),
    launchAt("j1", 10),
    launchAt("j2", 20),
    launchAt("j3", 30),
    launchAt("j4", 40),
    launchAt("j8", 50),
    launchAt("j0-second-source", 60)
  ];
  const summarize = (launches: readonly LaunchRecord[]) =>
    summarizeRecord({ run: "r", cassette: "c", take: "/t", launches });
  const blockedReason = (profile: string, n: number, job: string, count = 1) =>
    `${at(profile, n)}: ${count} ${job} jobs queued but blocked when the app was told to quit`;
  const clearedSweep = {
    launch: at("base", 0),
    job: sweep,
    count: 1,
    clearedBy: at("base", 1)
  };

  it("sets the base's first-launch sweep aside and says which launch cleared it", () => {
    const summary = summarize(runOf({ blockedJobs: { [sweep]: 1 } }, {}));
    expect(summary.void).toEqual([]);
    expect(summary.setAside).toEqual([clearedSweep]);
    // What was seen stays counted: the reader sees the exemption.
    expect(summary.totals.blockedJobs).toEqual({ [sweep]: 1 });
  });

  it("keeps a record with nothing blocked free of any set-aside entry", () => {
    expect(summarize(runOf({}, {})).setAside).toEqual([]);
  });

  it("is a reason again when the second launch still holds the job, in any state", () => {
    const first = { blockedJobs: { [sweep]: 1 } };
    for (const second of [
      { blockedJobs: { [sweep]: 1 } },
      { blockedJobs: { "topic-sweep (budget)": 1 } },
      { pendingJobs: { "topic-sweep": 1 } },
      { retryingJobs: { "topic-sweep": 1 } },
      // Waiting in a held queue is no reason to void the second launch, but the job is still unrun: nothing cleared.
      { queueHeld: true, heldJobs: { "topic-sweep": 1 } }
    ]) {
      const summary = summarize(runOf(first, second));
      expect(summary.setAside, JSON.stringify(second)).toEqual([]);
      expect(summary.void, JSON.stringify(second)).toContain(blockedReason("base", 0, sweep));
    }
    // Two base launches, the second still holding it: both are reasons.
    expect(summarize(runOf(first, first)).void).toEqual([
      blockedReason("base", 0, sweep),
      blockedReason("base", 1, sweep)
    ]);
  });

  it("is a reason in the last launch of a profile and in a profile with one launch", () => {
    // The last base launch has no later launch to clear it.
    expect(summarize(runOf({}, { blockedJobs: { [sweep]: 1 } })).void).toEqual([
      blockedReason("base", 1, sweep)
    ]);
    // J1 launches once: a `no_model` block in it stays a reason, though J2's later launch is clean.
    const launches = runOf({}, {});
    launches[4] = launchAt("j1", 10, { blockedJobs: { [sweep]: 1 } });
    const summary = summarize(launches);
    expect(summary.void).toEqual([blockedReason("j1", 10, sweep)]);
    expect(summary.setAside).toEqual([]);
  });

  it("is cleared by a later launch of the same profile only, never another profile's or an earlier one", () => {
    // J2's clean launch is later than J1's block but is not J1's profile; the clean base launch is EARLIER.
    const launches = [
      launchAt("base", 0),
      launchAt("base", 1, { blockedJobs: { [sweep]: 1 } }),
      launchAt("f7-figures", 5),
      launchAt("f7-structure", 7),
      launchAt("j1", 10, { blockedJobs: { [sweep]: 1 } }),
      launchAt("j2", 20),
      launchAt("j3", 30),
      launchAt("j4", 40),
      launchAt("j8", 50),
      launchAt("j0-second-source", 60)
    ];
    const summary = summarize(launches);
    expect(summary.void).toEqual([blockedReason("base", 1, sweep), blockedReason("j1", 10, sweep)]);
    expect(summary.setAside).toEqual([]);
  });

  it("judges by the launches' start times, not by the order they are listed in", () => {
    const launches = runOf({ blockedJobs: { [sweep]: 1 } }, {}).reverse();
    expect(summarize(launches).void).toEqual([]);
    expect(summarize(launches).setAside).toEqual([clearedSweep]);
    // With the block in the later launch and the earlier one clean: a launch never clears a later one.
    const swapped = runOf({}, { blockedJobs: { [sweep]: 1 } }).reverse();
    expect(summarize(swapped).void).toEqual([blockedReason("base", 1, sweep)]);
  });

  it("sets aside one type and keeps another that a later launch still holds", () => {
    // The sweep is cleared by the second launch; the name job is still blocked there, and that launch's own pending
    // job is its own reason: neither touches the sweep's clearing.
    const summary = summarize(
      runOf(
        { blockedJobs: { [sweep]: 1, "topic-name (no_model)": 2 } },
        { blockedJobs: { "topic-name (no_model)": 2 }, pendingJobs: { "note-embedding": 1 } }
      )
    );
    expect(summary.setAside).toEqual([clearedSweep]);
    expect(summary.void).toEqual([
      blockedReason("base", 0, "topic-name (no_model)", 2),
      `${at("base", 1)}: 1 note-embedding jobs queued or running when the app was told to quit`,
      blockedReason("base", 1, "topic-name (no_model)", 2)
    ]);
  });

  it("never matches a type by a prefix of another", () => {
    const summary = summarize(
      runOf(
        { blockedJobs: { [sweep]: 1 } },
        {
          pendingJobs: { "topic-sweep-extra": 1 },
          blockedJobs: { "topic-sweep-extra (no_model)": 1 }
        }
      )
    );
    expect(summary.setAside).toEqual([clearedSweep]);
    expect(summary.void).not.toContain(blockedReason("base", 0, sweep));
  });

  it("sets aside only the no_model class, whatever else clears", () => {
    for (const job of [
      "topic-sweep (paused)",
      "topic-sweep (budget)",
      "topic-sweep (no_provider)"
    ]) {
      const summary = summarize(runOf({ blockedJobs: { [job]: 1 } }, {}));
      expect(summary.void, job).toEqual([blockedReason("base", 0, job)]);
      expect(summary.setAside, job).toEqual([]);
    }
  });

  it("does not clear on a later launch whose leftovers could not be read or were never counted", () => {
    // Absent from a fragment written before the leftovers were counted: the keys are not there at all.
    const uncounted = (launch: LaunchRecord): LaunchRecord => {
      const rest: LaunchRecord = { ...launch };
      delete rest.pendingJobs;
      delete rest.blockedJobs;
      delete rest.retryingJobs;
      return rest;
    };
    for (const second of [
      launchAt("base", 1, {
        pendingJobs: null,
        blockedJobs: null,
        retryingJobs: null,
        audit: null
      }),
      uncounted(launchAt("base", 1)),
      launchAt("base", 1, { retryingJobs: null }),
      launchAt("base", 1, { heldJobs: null })
    ]) {
      const launches = runOf({ blockedJobs: { [sweep]: 1 } }, {});
      launches[1] = second;
      const summary = summarize(launches);
      expect(summary.setAside).toEqual([]);
      expect(summary.void).toContain(blockedReason("base", 0, sweep));
    }
  });

  it("reaches record.json, written from the fragments in launch order", async () => {
    const scratch = join(folder, "set-aside-run");
    await mkdir(join(scratch, "record"), { recursive: true });
    for (const fragment of runOf({ blockedJobs: { [sweep]: 1 } }, {}))
      await writeFile(
        join(
          scratch,
          "record",
          `${fragment.startedAt.replace(/[-:.]/gu, "")}-${fragment.profile}.json`
        ),
        `${JSON.stringify(fragment)}\n`
      );
    const written = await writeRecordSummary({
      run: "r",
      scratchDir: scratch,
      cassette: "c",
      take: "/t"
    });
    const onDisk = JSON.parse(await readFile(written.path, "utf8")) as {
      setAside: unknown;
      void: unknown;
    };
    expect(onDisk.void).toEqual([]);
    expect(onDisk.setAside).toEqual([clearedSweep]);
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
