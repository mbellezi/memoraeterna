import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import {
  aiRouteKeys,
  closePgPool,
  createAiConfigRepository,
  createAtomicNoteRepository,
  createPgPool,
  createSourceRelationRepository,
  createTopicNamingRepository,
  createTopicTreeLoadRepository,
  PostgresSidecarManager,
  resolvePostgresSidecarPaths,
  runMigrations,
  type PgPool
} from "@app/db";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { sourceMatchingOperation } from "../../../apps/desktop/src/main/services/source-relation-processing.js";
import { loadTopicTreeCache } from "../../../apps/desktop/src/main/services/topic-tree/topic-cache.js";
import { copyMigrationsToTag } from "../../lib/profile-server.ts";
import { exportSql } from "./export.ts";
import { assertReadOnly, readOnlyPoolConfig } from "./session.ts";

// The exports run once, in a short gap with no Memora Electron: every statement they send is
// prepared here against the schema the kept clone has (the soak ran code 87064711, whose last
// migration is 0065), so a wrong table or column fails now, not in that gap.
const cloneMigrationTag = "0065_divergence_findings";
const root = resolve(import.meta.dirname, "../../..");
const sidecar = resolvePostgresSidecarPaths({ cwd: root, env: process.env });
const sidecarInstalled = existsSync(join(sidecar.binDir, "postgres"));

/** Every statement of `exportSql`, named (the id-prefix lookup once per table). */
function statements(): Array<[string, string]> {
  const named: Array<[string, string]> = [];
  for (const [name, value] of Object.entries(exportSql)) {
    if (typeof value === "string") named.push([name, value]);
    else if (typeof value === "function")
      for (const table of ["source_items", "jobs"] as const)
        named.push([`${name}(${table})`, value(table)]);
    else for (const [where, sql] of Object.entries(value)) named.push([`${name}.${where}`, sql]);
  }
  return named;
}

describe.skipIf(!sidecarInstalled)("the clone exports' SQL on the clone's schema (0065)", () => {
  let workDir = "";
  let manager: PostgresSidecarManager;
  let pool: PgPool;
  let connectionString = "";

  beforeAll(async () => {
    workDir = await mkdtemp(join(tmpdir(), "memora-clone-replay-"));
    manager = new PostgresSidecarManager({
      binDir: sidecar.binDir,
      dataDir: join(workDir, "data"),
      database: "clone_replay_fixture",
      user: "clone_replay_fixture",
      password: `clone-replay-${randomUUID()}`,
      startupTimeoutMs: 30_000,
      shutdownTimeoutMs: 10_000
    });
    connectionString = (await manager.start()).connectionString;
    pool = createPgPool({ connectionString, max: 2 });
    const migrations = join(workDir, "drizzle");
    await copyMigrationsToTag(join(root, "packages/db/drizzle"), migrations, cloneMigrationTag);
    // No baseline seed: it stands for HEAD's last migration, past the clone's.
    await runMigrations(pool, migrations);
  }, 120_000);

  afterAll(async () => {
    if (pool) await closePgPool(pool);
    if (manager) await manager.stop();
    if (workDir) await rm(workDir, { recursive: true, force: true });
  });

  it("prepares every statement the exports send", async () => {
    const all = statements();
    expect(all.length).toBeGreaterThanOrEqual(20);
    const failures: string[] = [];
    const client = await pool.connect();
    try {
      for (const [index, [name, sql]] of all.entries()) {
        try {
          await client.query(`prepare clone_replay_${index} as ${sql}`);
          await client.query(`deallocate clone_replay_${index}`);
        } catch (error) {
          failures.push(`${name}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    } finally {
      client.release();
    }
    expect(failures).toEqual([]);
  });

  it("runs the product reads the exports call on that schema (HEAD's repositories, 0065's tables)", async () => {
    const [left, right] = [randomUUID(), randomUUID()];
    const relations = createSourceRelationRepository(pool);
    expect(await createTopicTreeLoadRepository(pool).activeTreeId()).toBeNull();
    expect(await loadTopicTreeCache(pool, randomUUID(), console)).toBeNull();
    const texts = await createTopicNamingRepository(pool).memberTexts([
      { kind: "note", id: left },
      { kind: "source", id: right }
    ]);
    expect(texts.size).toBe(0);
    await relations.fingerprint(left);
    expect(await relations.pairNotes(left, right, 4)).toEqual([]);
    expect(await relations.pairNoteFingerprints(left, right)).toEqual([]);
    expect(await relations.pairChunks(left, right, [])).toEqual([]);
    expect(await relations.existing(left, right)).toEqual([]);
    expect(await createAtomicNoteRepository(pool).listGraphInputsBySourceItem(left)).toEqual([]);
    await createAiConfigRepository(pool).getDefaultTask(
      "reranking",
      undefined,
      aiRouteKeys("reranking", { operation: sourceMatchingOperation, workloadClass: "decide" })
    );
  });

  it("opens the session's connections read-only: a write is refused", async () => {
    const readOnly = new pg.Pool(readOnlyPoolConfig(connectionString));
    try {
      await assertReadOnly(readOnly);
      await expect(
        readOnly.query(
          "insert into settings (key, value) values ('clone-replay.probe', '{}'::jsonb)"
        )
      ).rejects.toThrow(/read-only transaction/u);
    } finally {
      await readOnly.end();
    }
  });
});
