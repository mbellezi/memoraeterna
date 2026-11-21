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
  createKnowledgeGraphRepository,
  removeLegacyClaimNodes
} from "./knowledgeGraphRepository.js";

// The legacy `Claim` vertices leave in code, not in migration 0068 (F6 D31, T210): the graph is
// created at runtime. `removeLegacyClaimNodes` is idempotent with and without the graph, and the
// first graph statement of a process (`initializeAge`) runs it once.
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

  it("removes nothing and creates nothing without the extension or the graph, twice", async () => {
    const pool = await database();
    await withClient(pool, async (client) => {
      expect(await removeLegacyClaimNodes(client)).toBe(0);
      expect(await removeLegacyClaimNodes(client)).toBe(0);
    });
    const extension = await pool.query("select 1 from pg_extension where extname = 'age'");
    expect(extension.rowCount).toBe(0);

    await pool.query("create extension age");
    await withClient(pool, async (client) => {
      expect(await removeLegacyClaimNodes(client)).toBe(0);
      expect(await removeLegacyClaimNodes(client)).toBe(0);
    });
    const graphs = await pool.query("select 1 from ag_catalog.ag_graph where name = $1", [graph]);
    expect(graphs.rowCount).toBe(0);
  });

  it("removes nothing from a graph that never held a claim", async () => {
    const pool = await database();
    await withClient(pool, async (client) => {
      await loadAge(client);
      await client.query("select ag_catalog.create_graph($1)", [graph]);
      expect(await removeLegacyClaimNodes(client)).toBe(0);
      expect(await removeLegacyClaimNodes(client)).toBe(0);
    });
  });

  it("removes the claims and their edges and keeps the rest of the graph, idempotently", async () => {
    const pool = await database();
    await withClient(pool, seedLegacyGraph);
    expect(await withClient(pool, counts)).toEqual({
      claims: 2,
      supportedBy: 2,
      about: 2,
      ...kept
    });
    expect(await withClient(pool, removeLegacyClaimNodes)).toBe(2);
    const after = { claims: 0, supportedBy: 0, about: 1, ...kept };
    expect(await withClient(pool, counts)).toEqual(after);
    expect(await withClient(pool, removeLegacyClaimNodes)).toBe(0);
    expect(await withClient(pool, counts)).toEqual(after);
  });

  it("is run by the first graph statement of the process, once", async () => {
    const pool = await database();
    await withClient(pool, seedLegacyGraph);
    const repository = createKnowledgeGraphRepository(pool);
    await repository.removeSourceProjections([randomUUID()]);
    expect(await withClient(pool, counts)).toEqual({
      claims: 0,
      supportedBy: 0,
      about: 1,
      ...kept
    });
    // Once per process: a later database's claims are left to `removeLegacyClaimNodes` itself.
    const later = await database();
    await withClient(later, seedLegacyGraph);
    await createKnowledgeGraphRepository(later).removeSourceProjections([randomUUID()]);
    expect((await withClient(later, counts)).claims).toBe(2);
  });
});
