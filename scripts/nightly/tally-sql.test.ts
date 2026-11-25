// The tally's SQL on the real schema (T194b, 3.1) — TO RUN AT NIGHT BY THE ORCHESTRATOR: it starts
// a PostgreSQL sidecar, so it runs only with MEMORA_NIGHTLY_NIGHT_TESTS=1 (and the sidecar
// installed). It migrates a throwaway database, writes one row of each kind the tally reads, and
// checks what `tallySql` and `remoteFigures` give: one real remote row (a replayed and a loopback
// row do not count), the fatal jobs of the declared types, a decider skip, the rankerNotValidated
// rows, and nothing before the step's start.
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import {
  PostgresSidecarManager,
  closePgPool,
  createPgPool,
  resolvePostgresSidecarPaths,
  runMigrations,
  type PgPool
} from "@app/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { remoteFigures, tallySql, type CostedRemoteRow } from "./cassette-stats.ts";

const root = resolve(import.meta.dirname, "../..");
const sidecar = resolvePostgresSidecarPaths({ cwd: root, env: process.env });
const enabled =
  process.env.MEMORA_NIGHTLY_NIGHT_TESTS === "1" && existsSync(join(sidecar.binDir, "postgres"));

describe.skipIf(!enabled)("the tally's SQL on a migrated database (night)", () => {
  let workDir = "";
  let manager: PostgresSidecarManager | undefined;
  let pool: PgPool | undefined;
  const since = new Date("2026-12-03T00:30:00.000Z");
  const before = "2026-12-02T23:00:00.000Z";
  const during = "2026-12-03T01:00:00.000Z";

  beforeAll(async () => {
    workDir = await mkdtemp(join(tmpdir(), "memora-nightly-tally-"));
    manager = new PostgresSidecarManager({
      binDir: sidecar.binDir,
      dataDir: join(workDir, "data"),
      database: "nightly_tally",
      user: "nightly_tally",
      password: `tally-${randomUUID()}`,
      startupTimeoutMs: 30_000,
      shutdownTimeoutMs: 10_000
    });
    pool = createPgPool({ connectionString: (await manager.start()).connectionString, max: 2 });
    await runMigrations(pool, join(root, "packages/db/drizzle"), {
      seedFolder: join(root, "packages/db/seed")
    });
    const db = pool;
    const provider = async (baseUrl: string) =>
      (
        await db.query<{ id: string }>(
          "insert into ai_provider_configs (provider, display_name, base_url) values ('codex', 'x', $1) returning id::text as id",
          [baseUrl]
        )
      ).rows[0]?.id as string;
    const real = await provider("https://api.example.invalid/v1");
    const loopback = await provider("http://127.0.0.1:4010/v1");
    const run = async (
      lane: string,
      status: string,
      startedAt: string,
      error: string | null = null
    ) =>
      (
        await db.query<{ id: string }>(
          `insert into ai_task_runs (task_type, provider, model_id, runtime, duration_ms, status, lane,
             input_tokens, output_tokens, cost_estimate, started_at, error)
           values ('summary', 'codex', 'm', 'remote', 10, $1, $2, 100, 20, 0.01, $3, $4)
           returning id::text as id`,
          [status, lane, startedAt, error]
        )
      ).rows[0]?.id as string;
    await run(`remote:${real}`, "succeeded", during);
    const replayed = await run(`remote:${real}`, "succeeded", during);
    await db.query(
      `insert into monitoring_operations (kind, operation, stage, status, ai_task_run_id, token_usage)
       values ('ai', 'summary', 'done', 'succeeded', $1, '{"cassette.replayed": 1}'::jsonb)`,
      [replayed]
    );
    await run(`remote:${loopback}`, "succeeded", during);
    await run(`remote:${real}`, "succeeded", before);
    await run("local", "failed", during, "rankerNotValidated: no validation");
    const job = async (type: string, status: string, at: string, error: string | null = null) =>
      db.query(
        `insert into jobs (type, status, error, finished_at) values ($1, $2::job_status, $3, $4)`,
        [type, status, error, at]
      );
    await job("topic-naming", "failed", during);
    await job("relations", "failed", during);
    await job("topic-naming", "failed", before);
    await job("other", "failed", during, "rankerNotValidated");
    await db.query(
      `insert into ingestion_runs (stages_checkpoint, completed_at)
       values ('{"matching": {"status": "skipped", "reason": "waiting_for_decider"}}'::jsonb, $1)`,
      [during]
    );
  }, 180_000);

  afterAll(async () => {
    if (pool) await closePgPool(pool);
    await manager?.stop().catch(() => undefined);
    if (workDir) await rm(workDir, { recursive: true, force: true });
  });

  it("counts one real remote row, with its tokens and dollars", async () => {
    const rows = (await (pool as PgPool).query(tallySql.remoteRows, [since])).rows as {
      lane: string;
      baseUrl: string | null;
      provider: string | null;
      replayed: boolean;
      status: string;
      tokens: string | number;
      costEstimate: number;
      budgetEstimateUsd: number;
    }[];
    expect(rows).toHaveLength(3);
    const costed: CostedRemoteRow[] = rows.map((row) => ({
      lane: row.lane,
      baseUrl: row.baseUrl,
      provider: row.provider,
      marks: row.replayed ? ["cassette.replayed"] : [],
      status: row.status,
      tokens: Number(row.tokens),
      costEstimate: Number(row.costEstimate),
      budgetEstimateUsd: Number(row.budgetEstimateUsd)
    }));
    expect(remoteFigures(costed)).toEqual({
      realRemoteRows: 1,
      liveRemoteTokens: 120,
      dollars: 0.01
    });
  });

  it("counts the fatal jobs of the declared types since the start, or of any type", async () => {
    const count = async (types: string[]) =>
      Number((await (pool as PgPool).query(tallySql.fatalJobs, [since, types])).rows[0]?.n);
    expect(await count(["topic-naming"])).toBe(1);
    expect(await count(["topic-naming", "relations"])).toBe(2);
    expect(await count(["any"])).toBe(3);
  });

  it("counts decider skips and rankerNotValidated rows", async () => {
    const one = async (sql: string) =>
      Number((await (pool as PgPool).query(sql, [since])).rows[0]?.n);
    expect(await one(tallySql.deciderSkips)).toBe(1);
    expect(await one(tallySql.rankerNotValidated)).toBe(2);
  });
});
