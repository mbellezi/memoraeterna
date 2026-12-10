import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { closePgPool, createPgPool, type PgPool } from "./client.js";
import { runMigrations } from "./migrations.js";
import { PostgresSidecarManager, resolvePostgresSidecarPaths } from "./sidecar/index.js";

// Migration 0069 (F7 formula OCR) on a database that already holds AI audit rows: the check of
// `ai_task_runs.workload_class` admits `ocr` and still refuses an unknown class, every stored row
// keeps its class, the history records the migration once, and a database built from the baseline
// seed ends with the same check.
const workspace = resolve(import.meta.dirname, "../../..");
const migrationsFolder = join(workspace, "packages/db/drizzle");
const seedFolder = join(workspace, "packages/db/seed");
const sidecar = resolvePostgresSidecarPaths({ cwd: workspace, env: process.env });
const sidecarInstalled = existsSync(join(sidecar.binDir, "postgres"));
const lastTag = "0069_ocr_workload_class";
const storedClasses = ["embed", "decide", "write-fast", "write-quality", "answer", null];

describe.skipIf(!sidecarInstalled)("migration 0069 on a real PostgreSQL database", () => {
  let workDir = "";
  let manager: PostgresSidecarManager;
  let pool: PgPool;
  let baselinePool: PgPool;
  let connectionString = "";

  const insertRun = (db: PgPool, workloadClass: string | null) =>
    db.query(
      `insert into ai_task_runs (id, task_type, provider, model_id, runtime, duration_ms, status, workload_class)
       values ($1, 'document-ocr', 'openai-codex', 'm', 'remote', 1, 'succeeded', $2)`,
      [randomUUID(), workloadClass]
    );
  const runs = async () =>
    (
      await pool.query<{ id: string; workloadClass: string | null }>(
        `select id, workload_class as "workloadClass" from ai_task_runs order by id`
      )
    ).rows;
  const checkDefinition = async (db: PgPool) =>
    (
      await db.query<{ definition: string }>(
        `select pg_get_constraintdef(oid) as definition from pg_constraint
          where conname = 'ai_task_runs_workload_class'`
      )
    ).rows;
  let before: Array<{ id: string; workloadClass: string | null }> = [];

  beforeAll(async () => {
    workDir = await mkdtemp(join(tmpdir(), "memora-ocr-workload-class-"));
    let connection: Awaited<ReturnType<PostgresSidecarManager["start"]>> | undefined;
    for (let attempt = 1; !connection; attempt += 1) {
      manager = new PostgresSidecarManager({
        binDir: sidecar.binDir,
        dataDir: join(workDir, `data-${attempt}`),
        database: "memora_ocr_class_test",
        user: "memora_ocr_class_test",
        password: `ocr-class-${randomUUID()}`,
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
    connectionString = connection.connectionString;
    pool = createPgPool({ connectionString, max: 2 });

    // The migrations without 0069: the state of a library before it.
    const earlier = join(workDir, "before");
    await cp(migrationsFolder, earlier, {
      recursive: true,
      filter: (path) => !path.includes("0069_") && !path.includes("/meta/0069")
    });
    const journal = JSON.parse(await readFile(join(earlier, "meta/_journal.json"), "utf8")) as {
      entries: Array<{ tag: string }>;
    };
    journal.entries = journal.entries.slice(
      0,
      journal.entries.findIndex((entry) => entry.tag === lastTag)
    );
    await writeFile(join(earlier, "meta/_journal.json"), JSON.stringify(journal));
    await runMigrations(pool, earlier);
    for (const workloadClass of storedClasses) await insertRun(pool, workloadClass);
    before = await runs();
  }, 180_000);

  afterAll(async () => {
    if (baselinePool) await closePgPool(baselinePool).catch(() => undefined);
    if (pool) await closePgPool(pool).catch(() => undefined);
    await manager?.stop().catch(() => undefined);
    await rm(workDir, { recursive: true, force: true });
  }, 30_000);

  it("refuses ocr before the migration, then admits it and keeps every stored row", async () => {
    await expect(insertRun(pool, "ocr")).rejects.toThrow(/ai_task_runs_workload_class/u);
    await runMigrations(pool, migrationsFolder);
    expect(await runs()).toEqual(before);
    await insertRun(pool, "ocr");
    await expect(insertRun(pool, "vision")).rejects.toThrow(/ai_task_runs_workload_class/u);
    expect(await checkDefinition(pool)).toEqual([
      {
        definition: expect.stringContaining("'ocr'::text") as unknown as string
      }
    ]);
  }, 120_000);

  it("records the migration in the history and has nothing left to apply", async () => {
    const sql = await readFile(join(migrationsFolder, `${lastTag}.sql`), "utf8");
    const journal = JSON.parse(
      await readFile(join(migrationsFolder, "meta/_journal.json"), "utf8")
    ) as { entries: Array<{ tag: string; when: number }> };
    const when = journal.entries.find((entry) => entry.tag === lastTag)!.when;
    const history = await pool.query<{ hash: string; createdAt: string }>(
      'select hash, created_at::text as "createdAt" from drizzle.__drizzle_migrations where created_at = $1',
      [when]
    );
    expect(history.rows).toEqual([
      { hash: createHash("sha256").update(sql).digest("hex"), createdAt: String(when) }
    ]);
    const count = async () =>
      (
        await pool.query<{ count: string }>(
          "select count(*)::text as count from drizzle.__drizzle_migrations"
        )
      ).rows[0]!.count;
    const applied = await count();
    await runMigrations(pool, migrationsFolder);
    expect(await count()).toBe(applied);
  }, 120_000);

  it("gives a database built from the baseline seed the same check", async () => {
    await pool.query("create database baseline_built");
    baselinePool = createPgPool({
      connectionString: connectionString.replace(/\/[^/?]+(\?|$)/u, "/baseline_built$1"),
      max: 2
    });
    const result = await runMigrations(baselinePool, migrationsFolder, { seedFolder });
    expect(result.seed.applied).toBe(true);
    expect(result.seed.seededMigrations).toContain(lastTag);
    expect(await checkDefinition(baselinePool)).toEqual(await checkDefinition(pool));
    await insertRun(baselinePool, "ocr");
  }, 120_000);
});
