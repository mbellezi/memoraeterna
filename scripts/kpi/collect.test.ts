import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import {
  closePgPool,
  createPgPool,
  createTopicTreeRepository,
  PostgresSidecarManager,
  resolvePostgresSidecarPaths,
  runMigrations,
  type PgPool
} from "@app/db";
import { itemKey, placementRecord, topicRecord } from "@app/domain/topic-tree";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { collectKpi, SchemaInfo, type CollectOptions, type Db } from "./collect.js";
import { renderMarkdown } from "./render.js";
import type { KpiReport, Section } from "./report.js";

const root = resolve(import.meta.dirname, "../..");
const sidecar = resolvePostgresSidecarPaths({ cwd: root, env: process.env });
const sidecarInstalled = existsSync(join(sidecar.binDir, "postgres"));

const options = (overrides: Partial<CollectOptions> = {}): CollectOptions => ({
  asOf: new Date("2026-03-11T10:00:00Z"),
  stuckMinutes: 15,
  label: "fixture",
  connection: { host: "127.0.0.1", port: 5432, name: "kpi_fixture", provenance: null },
  now: () => new Date("2026-03-12T00:00:00Z"),
  ...overrides
});

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const t0 = Date.parse("2026-03-10T10:00:00Z");
const at = (seconds: number) => new Date(t0 + seconds * 1000);

/** Unwraps a section, failing with the reason when it is unavailable. */
function data<T>(section: Section<T>): T {
  if (!section.available) throw new Error(`Section unavailable: ${section.reason}`);
  return section.data;
}

describe.skipIf(!sidecarInstalled)("collectKpi on a real PostgreSQL database", () => {
  let workDir = "";
  let manager: PostgresSidecarManager;
  let pool: PgPool;
  let report: KpiReport;
  let connectionString = "";

  beforeAll(async () => {
    workDir = await mkdtemp(join(tmpdir(), "memora-kpi-"));
    manager = new PostgresSidecarManager({
      binDir: sidecar.binDir,
      dataDir: join(workDir, "data"),
      database: "kpi_fixture",
      user: "kpi_fixture",
      password: `kpi-${randomUUID()}`,
      startupTimeoutMs: 30_000,
      shutdownTimeoutMs: 10_000
    });
    const connection = await manager.start();
    connectionString = connection.connectionString;
    pool = createPgPool({ connectionString, max: 2 });
    await runMigrations(pool, join(root, "packages/db/drizzle"), {
      seedFolder: join(root, "packages/db/seed")
    });
    await seed(pool);
    await seedTopicTree(pool);
    report = await collectKpi(pool, options());
  }, 120_000);

  afterAll(async () => {
    if (pool) await closePgPool(pool);
    if (manager) await manager.stop().catch(() => undefined);
    if (workDir) await rm(workDir, { recursive: true, force: true });
  });

  it("counts the library", () => {
    const library = data(report.library);
    expect(library.sources).toEqual({
      total: 3,
      roots: 2,
      byType: { Book: 1, StandaloneArticle: 1, BookChapter: 1 },
      byOrigin: { manual: 3 }
    });
    expect(library.notes).toEqual({
      total: 5,
      current: 3,
      byStatus: { active: 2, pending_review: 1, approved: 1, rejected: 1 }
    });
    expect(library.documents).toBe(1);
    expect(library.chunks).toBe(1);
    // A migrated library reads the relations v2 states (none here).
    expect(library.noteRelationStates).toEqual({ applied: 0, suggested: 0, withdrawn: 0 });
    expect(library.embeddings).toEqual({
      embeddings_256: 0,
      embeddings_768: 0,
      embeddings_1024: 0
    });
  });

  it("reports the migration state and the instrumentation columns", () => {
    expect(report.database.migrations.applied).toBeGreaterThanOrEqual(44);
    expect(report.database.instrumentation).toEqual({
      stageAttempts: true,
      aiQueueMs: true,
      aiAttempt: true,
      aiLanes: true,
      monitoring: true
    });
    expect(report.asOf).toEqual({ value: "2026-03-11T10:00:00.000Z", basis: "explicit" });
  });

  it("measures stage durations, retries and unknown starts", () => {
    const processing = data(report.processing);
    expect(processing.runs.total).toBe(3);
    expect(processing.runs.byStatus).toEqual({ succeeded: 1, failed: 1, running: 1 });
    const stage = (name: string) => processing.stages.find((entry) => entry.stage === name);
    expect(stage("summarization")).toMatchObject({ executed: 1, retried: 1, durationUnknown: 0 });
    expect(stage("summarization")?.wallSeconds).toMatchObject({ n: 1, p50: 4 });
    expect(stage("summarization")?.attemptSeconds).toMatchObject({ n: 1, p50: 2 });
    expect(stage("chunking")).toMatchObject({ executed: 0, reused: 1, retried: null });
    expect(stage("atomicNoteMatching")).toMatchObject({ executed: 1, durationUnknown: 1 });
    expect(stage("knowledgeGraph")).toMatchObject({ failed: 1 });
  });

  it("aggregates AI usage with queue wait, retries and reasoning tokens", () => {
    const ai = data(report.ai);
    expect(ai.total.calls).toBe(6);
    expect(ai.total.failed).toBe(1);
    expect(ai.total.inputTokens).toEqual({ sum: 250, reportedCalls: 3 });
    expect(ai.total.reasoningTokens).toEqual({ sum: 30, reportedCalls: 1 });
    expect(ai.total.queueSeconds).toMatchObject({ n: 1, p50: 3 });
    // Attempt 0 and 1 come from the column; the pair call falls back to its monitoring record,
    // and the organization call's step counter is not a retry index.
    expect(ai.total.retries).toEqual({ reportedCalls: 3, retryCalls: 2 });
    const reranking = ai.byTask.find((entry) => entry.task === "reranking");
    expect(reranking?.calls).toBe(4);
    expect(reranking?.durationSeconds).toMatchObject({ n: 3, min: 4, max: 14 });
    // The lane columns: the scheduler's call by lane kind and class, older calls as unknown.
    expect(ai.byLane).toEqual([
      expect.objectContaining({ lane: "unknown", workloadClass: "unknown", calls: 5 }),
      expect.objectContaining({
        lane: "remote: prov",
        workloadClass: "decide",
        calls: 1,
        withDeadline: 1,
        deadlineAborted: 0,
        pastDeadline: 0
      })
    ]);
    expect(renderMarkdown(report)).toContain("| remote: prov | decide | 1 |");
  });

  it("separates note matching from source pair matching", () => {
    const matching = data(report.matching);
    expect(matching.noteMatching).toMatchObject({
      calls: 3,
      failed: 1,
      distinctTargets: 1,
      callsPerTarget: 3,
      secondsPerTarget: 26
    });
    expect(matching.sourceMatching).toMatchObject({ calls: 1, distinctTargets: 1 });
    expect(matching.operationSeconds["atomic-note-matching"]).toMatchObject({ n: 1, p50: 30 });
  });

  it("audits the active topic tree: reachability, orphans, shape and the undo rate", () => {
    const topics = data(report.topics);
    // Current items: notes 11, 12 and 15 and the root sources 1 and 2. Source 2 has no placement.
    expect(topics.items).toMatchObject({
      expected: 5,
      notes: 3,
      sources: 2,
      reachable: 4,
      placedNotCurrent: 0
    });
    expect(topics.items.reachability).toBe(0.8);
    expect(topics.orphans).toEqual({
      unreachableTopics: 0,
      placementsOnRetiredTopics: 0,
      placementsOnUnreachableTopics: 0,
      itemsWithoutPrimary: 1
    });
    expect(topics.topics).toEqual({ live: 3, retired: 0, internal: 1, leaves: 2, maxDepth: 1 });
    expect(topics.violations.hard).toBe(1);
    expect(topics.e1).toEqual({
      passes: false,
      failures: ["reachability", "itemsWithoutPrimary", "hardViolations"]
    });
    // Three applied and one undone automatic change-set in the week before the as-of time;
    // the human one and the one from a month before do not count.
    expect(topics.undo).toMatchObject({ automatic: 4, undone: 1, rate: 0.25 });
    const markdown = renderMarkdown(report);
    expect(markdown).toContain("## Topic tree");
    expect(markdown).toContain("fail: reachability, itemsWithoutPrimary, hardViolations");
  });

  it("finds stuck jobs relative to the as-of time and hides free-text errors", () => {
    const jobs = data(report.jobs);
    expect(jobs.stuck).toMatchObject({
      thresholdMinutes: 15,
      running: 1,
      stuckRunning: 1,
      queuedOverdue: 1,
      orphanedRunningIngestionRuns: 1
    });
    expect(jobs.failures).toEqual(
      expect.arrayContaining([
        { type: "ingestion", reason: "errors.matching.rerankingFailed", count: 1 },
        { type: "ingestion", reason: "other", count: 1 }
      ])
    );
    const succeeded = jobs.byTypeStatus.find(
      (row) => row.type === "ingestion" && row.status === "succeeded"
    );
    expect(succeeded?.latencySeconds).toMatchObject({ n: 1, p50: 20 });
  });

  it("reads no KPI line unless asked, and says it is a version 2 report", () => {
    expect(report.schemaVersion).toBe(2);
    expect(report.kpis).toEqual([]);
    expect(report).not.toHaveProperty("wiki");
    expect(report).not.toHaveProperty("organization");
    expect(report).not.toHaveProperty("maintenance");
  });

  it("reads the KPI lines of the tree, the stuck jobs and the Inbox count of this database", async () => {
    const read = await collectKpi(
      pool,
      options({
        kpis: {
          step: "envc-reads",
          profile: "env-c",
          stuckJobs: true,
          inboxCount: { repeats: 2 }
        }
      })
    );
    const lines = new Map(read.kpis.map((line) => [line.id, line]));
    // Current items 5, one without a placement: 4 of 5 reach the root.
    expect(lines.get("reachability.tree")).toMatchObject({
      status: "measured",
      value: 80,
      within: false,
      gating: true,
      step: "envc-reads",
      profile: "env-c",
      detail: { expected: 5, reachable: 4, itemsWithoutPrimary: 1 }
    });
    expect(lines.get("topicsOnPath.tree")).toMatchObject({ value: 0, within: true });
    // Five items are under the 50 the Unsorted target needs; the leaves have no children.
    expect(lines.get("unsorted.tree")).toMatchObject({ status: "missing", value: null });
    expect(lines.get("shape.tree.meanDepth")).toMatchObject({ status: "measured", value: 1 });
    expect(lines.get("shape.tree.fanOutInTarget")).toMatchObject({ status: "missing" });
    expect(lines.get("shape.tree.singleChildChains")).toMatchObject({ value: 0 });
    // Four automatic change-sets in the window, one undone.
    expect(lines.get("undo.tree.rate")).toMatchObject({
      value: 25,
      detail: { automatic: 4, undone: 1 }
    });
    // The 60-minute read, reported: the running job was locked at 09:00 and the as-of time is 10:00,
    // so it is not past the hour; one queued job is overdue and the one a blocker holds is not.
    expect(lines.get("jobs.stuck.db")).toMatchObject({
      value: 1,
      within: false,
      gating: false,
      detail: { source: "database", stuckRunning: 0, queuedOverdue: 1, thresholdMinutes: 60 }
    });
    expect(lines.has("jobs.stuck")).toBe(false);
    expect(lines.get("inbox.countMs")).toMatchObject({
      status: "measured",
      gating: false,
      detail: { repeats: 2 }
    });
    expect(JSON.stringify(read.kpis)).not.toContain("SECRET");
    expect(renderMarkdown(read)).toContain(
      "| reachability.tree | env-c | envc-reads | 80 % | percent | =100% | yes | out of bar |"
    );
    expect(renderMarkdown(read)).toContain(
      "MISSING (target does not apply under 50 items: the tree has 5"
    );
  });

  it("derives the as-of time from the latest activity unless told otherwise", async () => {
    const derived = await collectKpi(pool, options({ asOf: null }));
    expect(derived.asOf.basis).toBe("latest-activity");
    expect(derived.asOf.value).not.toBeNull();
    const now = await collectKpi(pool, options({ asOf: "now" }));
    expect(now.asOf).toEqual({ value: "2026-03-12T00:00:00.000Z", basis: "now" });
  });

  it("renders aggregates without identifiers, titles or note text", () => {
    const markdown = renderMarkdown(report);
    const json = JSON.stringify(report);
    for (const secret of [
      "SECRET-TITLE",
      "SECRET-BODY",
      "SECRET-FREE-TEXT",
      uid(1),
      uid(101),
      uid(301),
      "SECRET-TOPIC"
    ]) {
      expect(markdown).not.toContain(secret);
      expect(json).not.toContain(secret);
    }
    expect(markdown).toContain("Nothing missing");
  });

  it("works read-only: the collector issues no write", async () => {
    const statements: string[] = [];
    const spy: Db = {
      query: (text, values) => {
        statements.push(text);
        return pool.query(text, values as unknown[]) as never;
      }
    };
    await collectKpi(
      spy,
      options({
        kpis: { step: "envc-reads", profile: "env-c", stuckJobs: true, inboxCount: { repeats: 1 } }
      })
    );
    expect(statements.length).toBeGreaterThan(10);
    for (const text of statements) expect(text.trimStart()).toMatch(/^select\b/iu);
  });

  it("tolerates a database with an older, smaller schema", async () => {
    await pool.query("create database kpi_old");
    const oldUrl = new URL(connectionString);
    oldUrl.pathname = "/kpi_old";
    const oldPool = createPgPool({ connectionString: oldUrl.toString(), max: 1 });
    try {
      await oldPool.query(`
        create table ai_task_runs (id uuid primary key default gen_random_uuid(), task_type text not null,
          provider text not null, model_id text not null, runtime text not null, input_tokens int, output_tokens int,
          cost_estimate double precision, duration_ms int not null, status text not null,
          started_at timestamptz not null default now(), finished_at timestamptz);
        create table jobs (id uuid primary key default gen_random_uuid(), type text not null, status text not null,
          error text, created_at timestamptz not null default now(), finished_at timestamptz);
        insert into ai_task_runs (task_type, provider, model_id, runtime, duration_ms, status, finished_at)
          values ('reranking', 'p', 'm', 'remote', 5000, 'succeeded', now());
        insert into jobs (type, status, finished_at) values ('ingestion', 'succeeded', now());`);
      const old = await collectKpi(
        oldPool,
        options({
          asOf: null,
          kpis: { step: "soak-style", profile: "soak-style", stuckJobs: true, inboxCount: true }
        })
      );

      expect(old.database.instrumentation).toEqual({
        stageAttempts: false,
        aiQueueMs: false,
        aiAttempt: false,
        aiLanes: false,
        monitoring: false
      });
      const ai = data(old.ai);
      expect(ai.total.calls).toBe(1);
      expect(ai.total.queueSeconds).toBeNull();
      expect(ai.total.reasoningTokens).toEqual({ sum: 0, reportedCalls: 0 });
      const matching = data(old.matching);
      expect(matching.noteMatching).toBeNull();
      expect(matching.unclassifiedReranking).toMatchObject({ calls: 1 });
      expect(old.processing).toEqual({
        available: false,
        reason: "missing table ingestion_run_stages"
      });
      expect(old.topics).toEqual({ available: false, reason: "missing table topic_trees" });
      const jobs = data(old.jobs);
      expect(jobs.stuck).toBeNull();
      expect(old.gaps).toEqual(
        expect.arrayContaining([
          "processing: missing table ingestion_run_stages",
          "topics: missing table topic_trees",
          "jobs.stuck: jobs lacks locked_at, updated_at, run_after"
        ])
      );
      // Every KPI the old database cannot answer is a missing line with its step, never a value.
      expect(old.kpis.length).toBeGreaterThan(8);
      for (const line of old.kpis)
        expect(line, line.id).toMatchObject({
          status: "missing",
          value: null,
          within: null,
          step: "soak-style"
        });
      expect(old.kpis.find((line) => line.id === "reachability.tree")?.reason).toBe(
        "missing table topic_trees"
      );
      expect(old.kpis.find((line) => line.id === "jobs.stuck.db")?.reason).toContain("cannot tell");
      expect(old.kpis.find((line) => line.id === "inbox.countMs")?.reason).toContain("Inbox count");
      expect(() => renderMarkdown(old)).not.toThrow();
      expect(renderMarkdown(old)).toContain("_Not available: missing table topic_trees._");
    } finally {
      await closePgPool(oldPool);
    }
  });
});

describe("collectKpi failure handling", () => {
  const schemaRows = [
    { table_name: "jobs", column_name: "type" },
    { table_name: "jobs", column_name: "status" },
    { table_name: "jobs", column_name: "error" },
    { table_name: "jobs", column_name: "created_at" },
    { table_name: "jobs", column_name: "finished_at" }
  ];

  it("turns a failing query into a gap with a content-free reason instead of aborting", async () => {
    const db: Db = {
      query: async (text) => {
        if (text.includes("information_schema")) return { rows: schemaRows as never[] };
        throw Object.assign(new Error("boom at /private/path for user@host"), {
          code: "XX000"
        });
      }
    };
    const result = await collectKpi(db, options({ asOf: "now" }));
    expect(result.jobs).toEqual({
      available: false,
      reason: "query failed (XX000: unexpected error)"
    });
    expect(JSON.stringify(result)).not.toContain("private note");
    expect(result.gaps).toContain("jobs: query failed (XX000: unexpected error)");
  });

  it("says there is no active topic tree when the tables exist but hold none", async () => {
    const topicTables: Record<string, string[]> = {
      topic_trees: ["status", "generation", "config"],
      topics: ["tree_id", "parent_id", "role", "management", "retired_at", "redirect_to"],
      topic_placements: ["tree_id", "topic_id", "rank", "needs_gate", "needs_vector"],
      topic_change_sets: ["tree_id", "origin", "status", "applied_at"],
      atomic_notes: ["status", "supersession_status"],
      source_items: ["parent_source_item_id"]
    };
    const db: Db = {
      query: async (text) => ({
        rows: (text.includes("information_schema")
          ? Object.entries(topicTables).flatMap(([table, columns]) =>
              columns.map((column) => ({ table_name: table, column_name: column }))
            )
          : []) as never[]
      })
    };
    const result = await collectKpi(db, options({ asOf: "now" }));
    expect(result.topics).toEqual({ available: false, reason: "no active topic tree" });
    expect(result.gaps).toContain("topics: no active topic tree");
  });

  it("describes missing tables and columns", async () => {
    const schema = new SchemaInfo(new Map([["jobs", new Set(["type"])]]));
    expect(schema.missing("jobs", "type")).toBeNull();
    expect(schema.missing("jobs", "type", "status", "error")).toBe("jobs lacks status, error");
    expect(schema.missing("topics")).toBe("missing table topics");
    expect(schema.hasTable("jobs")).toBe(true);
    expect(schema.hasColumns("jobs", "type", "status")).toBe(false);
  });
});

/** An active tree: two leaves under the root, holding every current item but root source 2. */
async function seedTopicTree(pool: PgPool): Promise<void> {
  const repository = createTopicTreeRepository(pool);
  const tree = await repository.createTree({
    rootId: uid(301),
    spaceKey: "local:test:256",
    embeddingProvider: "test",
    embeddingModel: "test",
    embeddingRuntime: "none",
    dimensions: 256,
    config: {},
    configHash: "hash",
    seed: 1
  });
  const leaf = (n: number, position: number) =>
    topicRecord(uid(n), uid(301), {
      title: "SECRET-TOPIC",
      nameState: "named",
      nameSource: "llm",
      nameLanguage: "en",
      position
    });
  // The sibling titles are unique (I7), so the second leaf gets its own.
  const built = await repository.bootstrapSnapshot({
    treeId: tree.id,
    expectedGeneration: 0,
    titleKey: "topics.changeSets.build",
    topics: [leaf(302, 1), { ...leaf(303, 2), title: "SECRET-TOPIC two" }],
    placements: [
      { item: itemKey("note", uid(11)), placement: placementRecord(uid(302)) },
      { item: itemKey("note", uid(12)), placement: placementRecord(uid(302)) },
      { item: itemKey("note", uid(15)), placement: placementRecord(uid(303)) },
      { item: itemKey("source", uid(1)), placement: placementRecord(uid(303)) }
    ]
  });
  if (built.kind !== "applied") throw new Error(`The topic tree did not apply: ${built.kind}`);
  // Automatic change-sets: three applied and one undone inside the week before the as-of time
  // (2026-03-11T10:00:00Z), a human one and one a month earlier outside what counts.
  const rows: Array<[string, string, string]> = [
    ["place", "applied", "2026-03-10T09:00:00Z"],
    ["place", "applied", "2026-03-09T09:00:00Z"],
    ["rebalance", "applied", "2026-03-08T09:00:00Z"],
    ["rebalance", "undone", "2026-03-10T08:00:00Z"],
    ["human", "applied", "2026-03-10T07:00:00Z"],
    ["place", "applied", "2026-02-01T09:00:00Z"]
  ];
  let generation = 100;
  for (const [origin, status, appliedAt] of rows) {
    generation += 1;
    await pool.query(
      `insert into topic_change_sets (tree_id, origin, status, title_key, generation, applied_at, undone_at)
       values ($1, $2, $3, 'topics.test', $4, $5, case when $3 = 'undone' then $5::timestamptz else null end)`,
      [tree.id, origin, status, generation, appliedAt]
    );
  }
}

async function seed(pool: PgPool): Promise<void> {
  const q = (text: string, values: unknown[] = []) => pool.query(text, values);

  // Sources: two roots and a chapter of the first.
  await q(
    `insert into source_items (id, type, title, parent_source_item_id) values
       ($1, 'Book', 'SECRET-TITLE one', null), ($2, 'StandaloneArticle', 'SECRET-TITLE two', null),
       ($3, 'BookChapter', 'SECRET-TITLE three', $1)`,
    [uid(1), uid(2), uid(3)]
  );

  // One chunk of the first source is the evidence of every note.
  await q(
    `insert into documents (id, source_item_id, title, canonical_markdown, content_hash)
     values ($1, $2, 'SECRET-TITLE doc', 'SECRET-BODY', 'doc-hash')`,
    [uid(90), uid(1)]
  );
  await q(
    `insert into chunks (id, document_id, source_item_id, chunk_index, content, content_hash)
     values ($1, $2, $3, 0, 'SECRET-BODY', 'chunk-hash')`,
    [uid(91), uid(90), uid(1)]
  );

  // Notes: two current ones, a rejected one, a superseded one and a third current one.
  for (const [n, status, supersession] of [
    [11, "active", "current"],
    [12, "approved", "current"],
    [13, "rejected", "current"],
    [14, "pending_review", "superseded"],
    [15, "active", "current"]
  ] as const) {
    await q(
      `insert into atomic_notes (id, title, body_markdown, idea_statement, created_from_source_item_id,
         evidence_chunk_id, generation_provider, generation_model, generation_runtime,
         generation_prompt_version, generation_key, status, supersession_status)
       values ($1, 'SECRET-TITLE note', 'SECRET-BODY', 'SECRET-BODY', $2, $3, 'p', 'm', 'remote', 'v', $4, $5::atomic_note_status, $6)`,
      [uid(n), uid(1), uid(91), `key-${n}`, status, supersession]
    );
  }

  // Jobs: finished, stuck running, overdue queued, future queued, two failures, two maintenance jobs.
  const jobRows: Array<
    [number, string, string | null, Date, Date | null, Date | null, Date | null]
  > = [
    [51, "succeeded", null, at(0), at(20), null, at(20)],
    [
      52,
      "running",
      null,
      at(0),
      null,
      new Date("2026-03-11T09:00:00Z"),
      new Date("2026-03-11T09:00:00Z")
    ],
    [53, "queued", null, at(0), null, null, at(0)],
    [54, "failed", "errors.matching.rerankingFailed", at(0), at(5), null, at(5)],
    [55, "failed", "SECRET-FREE-TEXT failure", at(0), at(5), null, at(5)],
    [56, "queued", null, at(0), null, null, at(0)],
    [57, "succeeded", null, at(0), at(1), null, at(1)],
    [58, "succeeded", null, at(0), at(1), null, at(1)]
  ];
  for (const [n, status, error, created, finished, locked, updated] of jobRows) {
    const runAfter =
      n === 53
        ? new Date("2026-03-11T07:00:00Z")
        : n === 56
          ? new Date("2026-03-11T10:10:00Z")
          : created;
    await q(
      `insert into jobs (id, type, status, error, created_at, finished_at, locked_at, updated_at, run_after)
       values ($1, $2, $3::job_status, $4, $5, $6, $7, $8, $9)`,
      [
        uid(n),
        n >= 57 ? "maintenance" : "ingestion",
        status,
        error,
        created,
        finished,
        locked,
        updated,
        runAfter
      ]
    );
  }

  // A queued job a blocker holds (paused) is waiting, not stuck, however overdue.
  await q(
    `insert into jobs (id, type, status, created_at, run_after, blocked_class, blocked_reason, blocked_at)
     values ($1, 'ingestion', 'queued', $2, $3, 'paused', 'queue paused', $2)`,
    [uid(59), at(0), new Date("2026-03-11T07:00:00Z")]
  );

  // Ingestion runs and stages.
  await q(
    `insert into ingestion_runs (id, status, job_id, created_at, started_at, completed_at) values
       ($1, 'succeeded', $4, $5, $6, $7), ($2, 'failed', $8, $5, $6, $7), ($3, 'running', $9, $5, null, null)`,
    [uid(61), uid(62), uid(63), uid(51), at(0), at(10), at(70), uid(55), uid(54)]
  );
  await q(
    `insert into ingestion_run_stages (id, ingestion_run_id, stage, status, metadata, started_at, completed_at,
       attempts, attempt_started_at, ended_at) values
       ($1, $9, 'summarization', 'completed', '{}'::jsonb, $3, $5, 2, $4, $5),
       ($2, $9, 'chunking', 'completed', '{"reused": true}'::jsonb, null, $5, 0, null, $5),
       ($6, $9, 'atomicNoteMatching', 'completed', '{}'::jsonb, null, $5, 0, null, $5),
       ($7, $10, 'knowledgeGraph', 'failed', '{}'::jsonb, $3, null, 1, $3, $8)`,
    [uid(71), uid(72), at(10), at(12), at(14), uid(73), uid(74), at(30), uid(61), uid(62)]
  );

  // AI task runs, their monitoring records and one wall-clock operation span.
  const runs: Array<{
    n: number;
    task: string;
    status: string;
    ms: number;
    queue: number | null;
    attempt: number | null;
    input: number | null;
    output: number | null;
    cost: number | null;
    operation: string;
    context: Record<string, unknown>;
    usage: Record<string, number>;
  }> = [
    {
      n: 81,
      task: "reranking",
      status: "succeeded",
      ms: 12_000,
      queue: 3000,
      attempt: 0,
      input: 100,
      output: 50,
      cost: null,
      operation: "note_matching_reranking",
      context: { atomicNoteId: uid(11) },
      usage: { reasoningTokens: 30 }
    },
    {
      n: 82,
      task: "reranking",
      status: "succeeded",
      ms: 14_000,
      queue: null,
      attempt: 1,
      input: 100,
      output: 20,
      cost: null,
      operation: "note_matching_reranking",
      context: { atomicNoteId: uid(11) },
      usage: {}
    },
    {
      n: 83,
      task: "reranking",
      status: "succeeded",
      ms: 4000,
      queue: null,
      attempt: null,
      input: null,
      output: null,
      cost: null,
      operation: "source_relation_matching",
      context: { sourceItemId: uid(1), attempt: 1, origin: "ingestion" },
      usage: {}
    },
    {
      n: 84,
      task: "reranking",
      status: "failed",
      ms: 0,
      queue: null,
      attempt: null,
      input: null,
      output: null,
      cost: null,
      operation: "note_matching_reranking",
      context: { atomicNoteId: uid(11) },
      usage: {}
    },
    {
      n: 85,
      task: "embedding",
      status: "succeeded",
      ms: 100,
      queue: null,
      attempt: null,
      input: 50,
      output: null,
      cost: 0,
      operation: "embedding",
      context: {},
      usage: {}
    },
    {
      n: 86,
      task: "structured-output",
      status: "succeeded",
      ms: 900,
      queue: null,
      attempt: null,
      input: null,
      output: null,
      cost: null,
      operation: "wiki-organization",
      context: { origin: "organization", organizationRunId: uid(1), attempt: 2 },
      usage: {}
    }
  ];
  for (const run of runs) {
    await q(
      `insert into ai_task_runs (id, task_type, provider, model_id, runtime, duration_ms, status, queue_ms, attempt,
         input_tokens, output_tokens, cost_estimate, finished_at)
       values ($1, $2, 'prov', 'model', 'remote', $3, $4, $5, $6, $7, $8, $9, now())`,
      [
        uid(run.n),
        run.task,
        run.ms,
        run.status,
        run.queue,
        run.attempt,
        run.input,
        run.output,
        run.cost
      ]
    );
    await q(
      `insert into monitoring_operations (kind, operation, stage, status, ai_task_run_id, context, token_usage)
       values ('ai', $1, 'stage', $2, $3, $4::jsonb, $5::jsonb)`,
      [
        run.operation,
        run.status,
        uid(run.n),
        JSON.stringify(run.context),
        JSON.stringify(run.usage)
      ]
    );
  }
  // One call written by the lane scheduler (0057); the others predate it.
  await q(
    `update ai_task_runs set lane = $1, workload_class = 'decide', priority = 2, deadline_ms = 45000,
       deadline_outcome = 'met', requeue_ms = 0
     where id = $2`,
    [`remote:${uid(301)}`, uid(81)]
  );
  await q(
    `insert into monitoring_operations (kind, operation, stage, status, duration_ms, started_at, finished_at)
     values ('operation', 'atomic-note-matching', 'atomic-note-matching', 'succeeded', 30000, now(), now())`
  );
}
