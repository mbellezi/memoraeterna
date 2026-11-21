import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import {
  closePgPool,
  createPgPool,
  PostgresSidecarManager,
  resolvePostgresSidecarPaths,
  runMigrations,
  type PgPool
} from "@app/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { armExportSchema, readArmExport, type Db } from "./ingestion-ab-export.ts";

// The export's SQL on a real PostgreSQL database built from the product's migrations: every statement runs against the
// real schema (column names, the `?` operator on jsonb, the lateral join on monitoring_operations, the arrays). The
// library is invented: a book with a chapter, one article, a few calls, entities and a summary.
const workspace = resolve(import.meta.dirname, "..", "..");
const sidecar = resolvePostgresSidecarPaths({ cwd: workspace, env: process.env });
const sidecarInstalled = existsSync(join(sidecar.binDir, "postgres"));

describe.skipIf(!sidecarInstalled)("the arm export on a real PostgreSQL database", () => {
  let workDir = "";
  let manager: PostgresSidecarManager;
  let pool: PgPool;
  const id = {
    book: randomUUID(),
    chapter: randomUUID(),
    article: randomUUID(),
    entityA: randomUUID(),
    entityB: randomUUID(),
    job: randomUUID(),
    run: randomUUID()
  };
  const started = new Date("2026-11-21T00:00:00.000Z");

  beforeAll(async () => {
    workDir = await mkdtemp(join(tmpdir(), "memora-ab-export-"));
    let connection: Awaited<ReturnType<PostgresSidecarManager["start"]>> | undefined;
    for (let attempt = 1; !connection; attempt += 1) {
      manager = new PostgresSidecarManager({
        binDir: sidecar.binDir,
        dataDir: join(workDir, `data-${attempt}`),
        database: "memora_ab_export_test",
        user: "memora_ab_export_test",
        password: `ab-export-${randomUUID()}`,
        startupTimeoutMs: 30_000,
        shutdownTimeoutMs: 10_000
      });
      try {
        connection = await manager.start();
      } catch (error) {
        await manager.stop().catch(() => undefined);
        if (attempt >= 3) throw error;
      }
    }
    pool = createPgPool({ connectionString: connection.connectionString, max: 2 });
    await runMigrations(pool, join(workspace, "packages/db/drizzle"), {
      seedFolder: join(workspace, "packages/db/seed")
    });

    const query = (text: string, values: unknown[] = []) => pool.query(text, values);
    await query(
      "insert into source_items (id, type, title, parent_source_item_id) values ($1, 'Book', 'Book', null), ($2, 'BookChapter', 'Chapter', $1), ($3, 'WebArticle', 'Article', null)",
      [id.book, id.chapter, id.article]
    );
    const chunkIds: string[] = [];
    for (const [source, text] of [
      [id.chapter, "First chunk text."],
      [id.chapter, "Second chunk text, a little longer."],
      [id.article, "The article."]
    ] as const) {
      const documentId = randomUUID();
      const chunkId = randomUUID();
      chunkIds.push(chunkId);
      await query(
        "insert into documents (id, source_item_id, title, canonical_markdown, content_hash) values ($1, $2, 'D', 't', $3)",
        [documentId, source, `doc-${chunkId}`]
      );
      await query(
        "insert into chunks (id, document_id, source_item_id, chunk_index, content, content_hash) values ($1, $2, $3, $4, $5, $6)",
        [chunkId, documentId, source, chunkIds.length, text, `h-${chunkId}`]
      );
    }
    for (const [entityId, name] of [
      [id.entityA, "Ada"],
      [id.entityB, "Engine"]
    ] as const)
      await query(
        "insert into entities (id, type, canonical_name, normalized_name, aliases, confidence) values ($1, 'Person', $2, lower($2), '[\"A. L.\", 7]'::jsonb, 0.9)",
        [entityId, name]
      );
    await query(
      "insert into entity_mentions (entity_id, source_item_id, chunk_id, surface_text, confidence) values ($1, $2, $3, 'Ada', 0.9)",
      [id.entityA, id.chapter, chunkIds[0]]
    );
    await query(
      "insert into entity_relations (subject_entity_id, predicate, object_entity_id, source_item_id, evidence_chunk_id, confidence) values ($1, 'wrote_about', $2, $3, $4, 0.8)",
      [id.entityA, id.entityB, id.chapter, chunkIds[0]]
    );
    await query(
      "insert into source_summaries (source_item_id, summary, provider, model, runtime, prompt_version, input_hash, output_hash) values ($1, 'A summary.', 'p', 'm', 'remote', 'v', 'i', 'o')",
      [id.chapter]
    );
    await query("insert into jobs (id, type, payload) values ($1, 'ingestion', $2::jsonb)", [
      id.job,
      JSON.stringify({ sourceItemId: id.chapter })
    ]);
    await query(
      "insert into ingestion_runs (id, source_item_id, job_id, input_hashes) values ($1, $2, $3, $4::jsonb)",
      [
        id.run,
        id.chapter,
        id.job,
        JSON.stringify({ promptFingerprints: { knowledgeGraph: "fp-graph" } })
      ]
    );
    await query(
      "insert into ingestion_run_stages (ingestion_run_id, stage, status, skip_reason) values ($1, 'sourceMatching', 'skipped', 'waiting_for_decider')",
      [id.run]
    );
    // T183's receipt of a windowed graph generation and its coverage operation.
    await query(
      "insert into knowledge_generations (source_item_id, stage, metadata) values ($1, 'knowledgeGraph', $2::jsonb)",
      [
        id.chapter,
        JSON.stringify({
          window: { maxInputCharacters: 10500, promptVersion: "knowledge-graph-window-v1" }
        })
      ]
    );
    await query(
      "insert into monitoring_operations (kind, operation, stage, status, details, started_at) values ('operation', 'graph_window_coverage', 's', 'succeeded', $1::jsonb, '2026-11-21T00:00:30Z')",
      [
        JSON.stringify({
          windows: 3,
          passages: 7,
          coverage_repairs: 2,
          failed_coverage_repairs: 1,
          unaccounted_passages: 0,
          dropped_entities_at_bounds: 4,
          dropped_relations_at_bounds: 5
        })
      ]
    );
    // Three calls: a live remote graph call naming the chapter, a replayed ranker call with no sources but a job, and
    // one before the run's start (earlier work in the same database).
    const call = async (
      taskType: string,
      lane: string,
      jobId: string | null,
      operation: string,
      sources: string[],
      replayed: boolean,
      at: string
    ) => {
      const runId = randomUUID();
      await query(
        "insert into ai_task_runs (id, task_type, provider, model_id, runtime, duration_ms, status, lane, job_id, is_repair, started_at) values ($1, $2, 'p', 'm', 'remote', 1200, 'succeeded', $3, $4, false, $5)",
        [runId, taskType, lane, jobId, at]
      );
      await query(
        "insert into monitoring_operations (kind, operation, stage, status, ai_task_run_id, sources, token_usage) values ('ai', $1, 's', 'succeeded', $2, $3::jsonb, $4::jsonb)",
        [
          operation,
          runId,
          JSON.stringify(sources.map((source) => ({ id: source, title: "t" }))),
          JSON.stringify(replayed ? { "cassette.replayed": true } : {})
        ]
      );
    };
    await call(
      "knowledge-graph-generation",
      "remote:codex",
      null,
      "graph_source_chunks",
      [id.chapter],
      false,
      "2026-11-21T00:00:10Z"
    );
    await call("reranking", "local", id.job, "relation_decide", [], true, "2026-11-21T00:00:20Z");
    await call(
      "summarization",
      "remote:codex",
      null,
      "summary",
      [id.article],
      false,
      "2026-11-20T23:00:00Z"
    );
  }, 180_000);

  afterAll(async () => {
    if (pool) await closePgPool(pool);
    if (manager) await manager.stop().catch(() => undefined);
    if (workDir) await rm(workDir, { recursive: true, force: true });
  });

  it("reads the tree, calls, entities, summaries, stages and fingerprints of a run against the real schema", async () => {
    const db: Db = {
      query: async <T>(text: string, values?: readonly unknown[]) =>
        (await pool.query(text, values as unknown[])) as unknown as { rows: T[] }
    };
    const exported = await readArmExport(db, {
      roots: [
        { key: "book-key", sourceItemId: id.book },
        { key: "article-key", sourceItemId: id.article }
      ],
      startedAt: started,
      database: { host: "127.0.0.1", port: null, name: "fixture" }
    });
    expect(() => armExportSchema.parse(exported)).not.toThrow();
    expect(exported.tree.map((node) => [node.path, node.chunks, node.chunkChars ?? []])).toEqual([
      ["article-key", 1, [12]],
      ["book-key", 0, []],
      ["book-key/Chapter", 2, [17, 35]]
    ]);
    // Only the run's own calls: the one before its start is left out.
    expect(exported.calls.map((item) => item.operation)).toEqual([
      "graph_source_chunks",
      "relation_decide"
    ]);
    expect(exported.calls[0]).toMatchObject({
      sources: [id.chapter],
      replayed: false,
      status: "succeeded",
      lane: "remote:codex",
      isRepair: false
    });
    // The empty-sources row is attributed through its job's source item, and a local reranking call is a ranker.
    expect(exported.calls[1]).toMatchObject({
      sources: [],
      jobSourceItemId: id.chapter,
      replayed: true,
      ranker: true
    });
    expect(exported.entities).toEqual([
      expect.objectContaining({ canonicalName: "Ada", aliases: ["A. L."] }),
      expect.objectContaining({ canonicalName: "Engine" })
    ]);
    expect(exported.mentions).toEqual([{ path: "book-key/Chapter", entityId: id.entityA }]);
    expect(exported.entityRelations).toEqual([
      {
        path: "book-key/Chapter",
        subjectEntityId: id.entityA,
        predicate: "wrote_about",
        objectEntityId: id.entityB
      }
    ]);
    expect(exported.summaries).toEqual([{ path: "book-key/Chapter", text: "A summary." }]);
    expect(exported.stages).toEqual([
      {
        path: "book-key/Chapter",
        stage: "sourceMatching",
        status: "skipped",
        skipReason: "waiting_for_decider"
      }
    ]);
    expect(exported.graphPromptFingerprints).toEqual(["fp-graph"]);
    expect(exported.noteRelations).toBe(0);
    expect(exported.windowReceipts).toEqual([
      {
        path: "book-key/Chapter",
        maxInputCharacters: 10500,
        promptVersion: "knowledge-graph-window-v1"
      }
    ]);
    expect(exported.windowCoverage).toEqual({
      operations: 1,
      windows: 3,
      passages: 7,
      coverageRepairs: 2,
      failedCoverageRepairs: 1,
      unaccountedPassages: 0,
      droppedEntitiesAtBounds: 4,
      droppedRelationsAtBounds: 5
    });
    expect(exported.calls[0]).toMatchObject({ provider: "p", modelId: "m" });
  });

  it("opens no write: the session is read-only for every statement it runs", async () => {
    const client = await pool.connect();
    try {
      await client.query("set default_transaction_read_only = on");
      const db: Db = {
        query: async <T>(text: string, values?: readonly unknown[]) =>
          (await client.query(text, values as unknown[])) as unknown as { rows: T[] }
      };
      await expect(
        readArmExport(db, {
          roots: [{ key: "article-key", sourceItemId: id.article }],
          startedAt: started,
          database: { host: "127.0.0.1", port: null, name: "fixture" }
        })
      ).resolves.toBeDefined();
    } finally {
      client.release();
    }
  });
});
