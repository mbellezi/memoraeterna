import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import type { PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { closePgPool, createPgPool, type PgPool } from "../client.js";
import { PostgresSidecarManager, resolvePostgresSidecarPaths } from "../sidecar/index.js";
import {
  cleanupLegacyClaimNodes,
  createKnowledgeGraphRepository,
  removeLegacyClaimNodes,
  removeOrphanEntityNodes
} from "./knowledgeGraphRepository.js";

// The legacy `Claim` vertices leave in code, not in migration 0068 (F6 D31, T210): the graph is
// created at runtime. `removeLegacyClaimNodes` is idempotent with and without the graph, and the
// start runs it once, batched and bounded (`cleanupLegacyClaimNodes`), never failing its caller.
// The same start then sweeps the `Entity` vertices whose `entities` row is gone (0068 deletes the
// entities only a claim linked).
const workspace = resolve(import.meta.dirname, "../../../..");
const sidecar = resolvePostgresSidecarPaths({ cwd: workspace, env: process.env });
const sidecarInstalled = existsSync(join(sidecar.binDir, "postgres"));
const graph = "memora_knowledge";

async function cypher(client: PoolClient, statement: string): Promise<number> {
  const result = await client.query<{ value: string }>(
    `select value::text from cypher('${graph}', $$ ${statement} $$) as (value agtype)`
  );
  return Number(result.rows[0]?.value ?? 0);
}

async function loadAge(client: PoolClient): Promise<void> {
  await client.query("create extension if not exists age");
  await client.query("load 'age'");
  await client.query(`set search_path = ag_catalog, "$user", public`);
}

/** Two claims (one with an entity), the note that shares the entity, and the chunk they cite. */
async function seedLegacyGraph(client: PoolClient): Promise<void> {
  await loadAge(client);
  await client.query("select ag_catalog.create_graph($1)", [graph]);
  const [chunk, entity, note, first, second] = Array.from({ length: 5 }, () => randomUUID());
  await cypher(client, `CREATE (:Chunk {id: '${chunk}'}) RETURN 1`);
  await cypher(client, `CREATE (:Entity {id: '${entity}'}) RETURN 1`);
  await cypher(
    client,
    `MATCH (e:Entity {id: '${entity}'}) CREATE (:AtomicNote {id: '${note}'})-[:ABOUT {confidence: 0.9}]->(e) RETURN 1`
  );
  for (const claim of [first, second])
    await cypher(
      client,
      `MATCH (chunk:Chunk {id: '${chunk}'}) CREATE (:Claim {id: '${claim}'})-[:SUPPORTED_BY]->(chunk) RETURN 1`
    );
  await cypher(
    client,
    `MATCH (c:Claim {id: '${first}'}), (e:Entity {id: '${entity}'}) CREATE (c)-[:ABOUT]->(e) RETURN 1`
  );
}

async function counts(client: PoolClient) {
  await loadAge(client);
  return {
    claims: await cypher(client, "MATCH (c:Claim) RETURN count(c)"),
    supportedBy: await cypher(client, "MATCH ()-[r:SUPPORTED_BY]->() RETURN count(r)"),
    about: await cypher(client, "MATCH ()-[r:ABOUT]->() RETURN count(r)"),
    notes: await cypher(client, "MATCH (n:AtomicNote) RETURN count(n)"),
    entities: await cypher(client, "MATCH (e:Entity) RETURN count(e)"),
    chunks: await cypher(client, "MATCH (c:Chunk) RETURN count(c)")
  };
}

const kept = { notes: 1, entities: 1, chunks: 1 };

/**
 * An `entities` table with one live row, and a graph with its vertex (a note about it, a mention
 * in a chunk) and three vertices whose rows are gone: one the note is about, one mentioned in the
 * chunk, one bare.
 */
async function seedEntityGraph(client: PoolClient): Promise<string> {
  await client.query("create table public.entities (id uuid primary key)");
  const [live, chunk, note, ...gone] = Array.from({ length: 6 }, () => randomUUID());
  await client.query("insert into public.entities (id) values ($1)", [live]);
  await loadAge(client);
  await client.query("select ag_catalog.create_graph($1)", [graph]);
  await cypher(client, `CREATE (:Chunk {id: '${chunk}'}) RETURN 1`);
  await cypher(client, `CREATE (:AtomicNote {id: '${note}'}) RETURN 1`);
  for (const id of [live, ...gone]) await cypher(client, `CREATE (:Entity {id: '${id}'}) RETURN 1`);
  for (const id of [live, gone[0]])
    await cypher(
      client,
      `MATCH (n:AtomicNote {id: '${note}'}), (e:Entity {id: '${id}'}) CREATE (n)-[:ABOUT {confidence: 0.9}]->(e) RETURN 1`
    );
  for (const id of [live, gone[1]])
    await cypher(
      client,
      `MATCH (e:Entity {id: '${id}'}), (c:Chunk {id: '${chunk}'}) CREATE (e)-[:MENTIONED_IN]->(c) RETURN 1`
    );
  return live;
}

async function entityGraph(client: PoolClient) {
  await loadAge(client);
  return {
    entities: await cypher(client, "MATCH (e:Entity) RETURN count(e)"),
    about: await cypher(client, "MATCH ()-[r:ABOUT]->() RETURN count(r)"),
    mentioned: await cypher(client, "MATCH ()-[r:MENTIONED_IN]->() RETURN count(r)"),
    notes: await cypher(client, "MATCH (n:AtomicNote) RETURN count(n)"),
    chunks: await cypher(client, "MATCH (c:Chunk) RETURN count(c)")
  };
}

describe.skipIf(!sidecarInstalled)("removeLegacyClaimNodes on a real database", () => {
  let workDir = "";
  let manager: PostgresSidecarManager;
  let admin: PgPool;
  const pools: PgPool[] = [];

  /** A new empty database (no AGE extension, no graph). */
  async function database(): Promise<PgPool> {
    const name = `claims_${randomUUID().replaceAll("-", "")}`;
    await admin.query(`create database ${name}`);
    const url = new URL((await manager.start()).connectionString);
    url.pathname = `/${name}`;
    const pool = createPgPool({ connectionString: url.toString(), max: 2 });
    pools.push(pool);
    return pool;
  }

  async function withClient<T>(pool: PgPool, run: (client: PoolClient) => Promise<T>) {
    const client = await pool.connect();
    try {
      return await run(client);
    } finally {
      client.release();
    }
  }

  beforeAll(async () => {
    workDir = await mkdtemp(join(tmpdir(), "memora-legacy-claims-"));
    manager = new PostgresSidecarManager({
      binDir: sidecar.binDir,
      dataDir: join(workDir, "data"),
      database: "memora_legacy_claims",
      user: "memora_legacy_claims",
      password: `legacy-claims-${randomUUID()}`,
      startupTimeoutMs: 30_000,
      shutdownTimeoutMs: 10_000
    });
    const connection = await manager.start();
    admin = createPgPool({ connectionString: connection.connectionString, max: 2 });
  }, 60_000);

  afterAll(async () => {
    for (const pool of pools) await closePgPool(pool).catch(() => undefined);
    if (admin) await closePgPool(admin).catch(() => undefined);
    await manager?.stop().catch(() => undefined);
    if (workDir) await rm(workDir, { recursive: true, force: true });
  });

  const one = { batchSize: 1, budgetMs: 60_000 };
  const nothing = { removed: 0, batches: 0, remaining: 0 };
  const result = (outcome: { removed: number; batches: number; remaining: number }) => ({
    removed: outcome.removed,
    batches: outcome.batches,
    remaining: outcome.remaining
  });

  it("removes nothing and creates nothing without the extension or the graph, twice", async () => {
    const pool = await database();
    await withClient(pool, async (client) => {
      expect(result(await removeLegacyClaimNodes(client, one))).toEqual(nothing);
      expect(result(await removeLegacyClaimNodes(client, one))).toEqual(nothing);
    });
    const extension = await pool.query("select 1 from pg_extension where extname = 'age'");
    expect(extension.rowCount).toBe(0);

    await pool.query("create extension age");
    await withClient(pool, async (client) => {
      expect(result(await removeLegacyClaimNodes(client, one))).toEqual(nothing);
      expect(result(await removeLegacyClaimNodes(client, one))).toEqual(nothing);
    });
    const graphs = await pool.query("select 1 from ag_catalog.ag_graph where name = $1", [graph]);
    expect(graphs.rowCount).toBe(0);
    expect(await cleanupLegacyClaimNodes(pool)).toMatchObject({
      ok: true,
      ...nothing,
      orphanEntities: { ok: true, ...nothing }
    });
  });

  it("removes nothing from a graph that never held a claim", async () => {
    const pool = await database();
    await withClient(pool, async (client) => {
      await loadAge(client);
      await client.query("select ag_catalog.create_graph($1)", [graph]);
      expect(result(await removeLegacyClaimNodes(client, one))).toEqual(nothing);
      expect(result(await removeLegacyClaimNodes(client, one))).toEqual(nothing);
    });
  });

  it("removes the claims and their edges in batches, keeps the rest of the graph, and is idempotent", async () => {
    const pool = await database();
    await withClient(pool, seedLegacyGraph);
    expect(await withClient(pool, counts)).toEqual({
      claims: 2,
      supportedBy: 2,
      about: 2,
      ...kept
    });
    // Batches of one: two full batches, then an empty one ends it.
    expect(result(await withClient(pool, (client) => removeLegacyClaimNodes(client, one)))).toEqual(
      { removed: 2, batches: 3, remaining: 0 }
    );
    const after = { claims: 0, supportedBy: 0, about: 1, ...kept };
    expect(await withClient(pool, counts)).toEqual(after);
    expect(result(await withClient(pool, (client) => removeLegacyClaimNodes(client, one)))).toEqual(
      { removed: 0, batches: 1, remaining: 0 }
    );
    expect(await withClient(pool, counts)).toEqual(after);
  });

  it("stops at its budget, says what is left, and the next start continues", async () => {
    const pool = await database();
    await withClient(pool, seedLegacyGraph);
    const info: string[] = [];
    const logger = {
      info: (line: string) => info.push(line),
      warn: (line: string) => info.push(line)
    };
    const cut = await cleanupLegacyClaimNodes(pool, { batchSize: 1, budgetMs: 0, logger });
    expect(cut).toMatchObject({ ok: true, removed: 1, batches: 1, remaining: 1 });
    expect(info).toEqual([
      expect.stringMatching(
        /^Legacy Claim vertices: 1 removed in 1 batches, \d+ ms, 1 left \(the next start continues\)$/u
      )
    ]);
    expect(await cleanupLegacyClaimNodes(pool, { batchSize: 1, logger })).toMatchObject({
      ok: true,
      removed: 1,
      remaining: 0
    });
    expect((await withClient(pool, counts)).claims).toBe(0);
  });

  it("never throws when a batch fails, and the next start removes what is left", async () => {
    const pool = await database();
    await withClient(pool, seedLegacyGraph);
    // A pool whose session fails the second delete statement (after one committed batch).
    let deletes = 0;
    const failing = {
      connect: async () => {
        const client = await pool.connect();
        const query = client.query.bind(client) as (...args: unknown[]) => Promise<unknown>;
        (client as unknown as { query: unknown }).query = (...args: unknown[]) => {
          if (typeof args[0] === "string" && args[0].includes("DETACH DELETE") && ++deletes === 2)
            return Promise.reject(new Error("Entity could not be locked for updating"));
          return query(...args);
        };
        return client;
      }
    } as unknown as PgPool;
    const warnings: string[] = [];
    const logger = { info: () => undefined, warn: (line: string) => warnings.push(line) };
    const failed = await cleanupLegacyClaimNodes(failing, { batchSize: 1, logger });
    expect(failed).toMatchObject({ ok: false, removed: 1, batches: 1 });
    expect(warnings).toEqual([
      expect.stringMatching(
        /^Legacy Claim vertex cleanup failed after 1 removed in 1 batches, \d+ ms \(the next start runs it again\): Entity could not be locked/u
      )
    ]);
    expect((await withClient(pool, counts)).claims).toBe(1);
    expect(await cleanupLegacyClaimNodes(pool, { logger })).toMatchObject({ ok: true, removed: 1 });
    expect((await withClient(pool, counts)).claims).toBe(0);
  });

  it("a graph write that arrives during the cleanup waits for it and does not fail", async () => {
    const pool = await database();
    await withClient(pool, seedLegacyGraph);
    await withClient(pool, async (client) => {
      await loadAge(client);
      await cypher(client, "UNWIND range(1, 3000) AS i CREATE (:Claim {n: i}) RETURN count(*)");
    });
    const cleanup = cleanupLegacyClaimNodes(pool, { batchSize: 200 });
    const repository = createKnowledgeGraphRepository(pool);
    const writes = await Promise.allSettled(
      Array.from({ length: 4 }, () => repository.removeSourceProjections([randomUUID()]))
    );
    expect(writes.map((write) => write.status)).toEqual(Array(4).fill("fulfilled"));
    expect(await cleanup).toMatchObject({ ok: true, removed: 3002, remaining: 0 });
    expect(await withClient(pool, counts)).toEqual({
      claims: 0,
      supportedBy: 0,
      about: 1,
      ...kept
    });
  });

  it("removes the Entity vertices whose row is gone, with their edges, keeps the live one, twice", async () => {
    const pool = await database();
    const live = await withClient(pool, seedEntityGraph);
    expect(await withClient(pool, entityGraph)).toEqual({
      entities: 4,
      about: 2,
      mentioned: 2,
      notes: 1,
      chunks: 1
    });
    // Batches of one: three full batches, then an empty lookup ends it.
    expect(result(await withClient(pool, (c) => removeOrphanEntityNodes(c, one)))).toEqual({
      removed: 3,
      batches: 3,
      remaining: 0
    });
    const after = { entities: 1, about: 1, mentioned: 1, notes: 1, chunks: 1 };
    expect(await withClient(pool, entityGraph)).toEqual(after);
    expect(
      await withClient(pool, async (client) => {
        await loadAge(client);
        return cypher(client, `MATCH (e:Entity {id: '${live}'}) RETURN count(e)`);
      })
    ).toBe(1);
    expect(result(await withClient(pool, (c) => removeOrphanEntityNodes(c, one)))).toEqual(nothing);
    expect(await withClient(pool, entityGraph)).toEqual(after);
    // Without the table the sweep cannot tell, so it removes nothing.
    await pool.query("alter table public.entities rename to entities_away");
    await withClient(pool, async (client) => {
      await loadAge(client);
      await cypher(client, `CREATE (:Entity {id: '${randomUUID()}'}) RETURN 1`);
    });
    expect(result(await withClient(pool, (c) => removeOrphanEntityNodes(c, one)))).toEqual(nothing);
  });

  it("the start sweeps stale Entity vertices after the claims, within the budget, logging one line", async () => {
    const pool = await database();
    await withClient(pool, seedEntityGraph);
    const info: string[] = [];
    const logger = {
      info: (line: string) => info.push(line),
      warn: (line: string) => info.push(line)
    };
    const cut = await cleanupLegacyClaimNodes(pool, { batchSize: 1, budgetMs: 0, logger });
    expect(cut).toMatchObject({
      ok: true,
      ...nothing,
      orphanEntities: { ok: true, removed: 1, remaining: 2 }
    });
    expect(info).toEqual([
      expect.stringMatching(
        /^Orphan Entity vertices: 1 removed in 1 batches, \d+ ms, 2 left \(the next start continues\)$/u
      )
    ]);
    const next = await cleanupLegacyClaimNodes(pool, { logger });
    expect(next.orphanEntities).toMatchObject({ ok: true, removed: 2, batches: 1, remaining: 0 });
    expect(info[1]).toMatch(/^Orphan Entity vertices: 2 removed in 1 batches, \d+ ms, 0 left$/u);
    // A clean graph logs nothing.
    expect(await cleanupLegacyClaimNodes(pool, { logger })).toMatchObject({
      ok: true,
      orphanEntities: { ok: true, removed: 0 }
    });
    expect(info).toHaveLength(2);
    expect((await withClient(pool, entityGraph)).entities).toBe(1);
  });

  it("a failed Entity sweep does not throw, and the next start finishes it", async () => {
    const pool = await database();
    await withClient(pool, seedEntityGraph);
    // A session whose Entity delete fails; it gets its own query back when released to the pool.
    const failing = {
      connect: async () => {
        const client = await pool.connect();
        const original = client.query;
        const release = client.release.bind(client);
        const query = client.query.bind(client) as (...args: unknown[]) => Promise<unknown>;
        const patched = client as unknown as { query: unknown; release: unknown };
        patched.query = (...args: unknown[]) =>
          typeof args[0] === "string" && args[0].includes("MATCH (e:Entity)")
            ? Promise.reject(new Error("Entity could not be locked for updating"))
            : query(...args);
        patched.release = () => {
          patched.query = original;
          patched.release = release;
          release();
        };
        return client;
      }
    } as unknown as PgPool;
    const warnings: string[] = [];
    const logger = { info: () => undefined, warn: (line: string) => warnings.push(line) };
    const failed = await cleanupLegacyClaimNodes(failing, { logger });
    expect(failed).toMatchObject({ ok: false, orphanEntities: { ok: false, removed: 0 } });
    expect(warnings).toEqual([
      expect.stringMatching(
        /^Orphan Entity vertex cleanup failed after 0 removed in 0 batches, \d+ ms \(the next start runs it again\): Entity could not be locked/u
      )
    ]);
    expect((await withClient(pool, entityGraph)).entities).toBe(4);
    expect(await cleanupLegacyClaimNodes(pool, { logger })).toMatchObject({
      ok: true,
      orphanEntities: { ok: true, removed: 3 }
    });
    expect((await withClient(pool, entityGraph)).entities).toBe(1);
  });

  it("a graph statement does not start a cleanup of its own", async () => {
    const pool = await database();
    await withClient(pool, seedLegacyGraph);
    await createKnowledgeGraphRepository(pool).removeSourceProjections([randomUUID()]);
    expect((await withClient(pool, counts)).claims).toBe(2);
  });
});
