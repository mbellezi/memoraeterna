import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { topicRecord } from "@app/domain/topic-tree";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { closePgPool, createPgPool, type PgPool } from "../client.js";
import { runMigrations } from "../migrations.js";
import { PostgresSidecarManager, resolvePostgresSidecarPaths } from "../sidecar/index.js";
import {
  createTopicHueRepository,
  topicHueOf,
  type TopicHueRepository
} from "./topicHueRepository.js";
import { createTopicTreeRepository } from "./topicTreeRepository.js";

// `topics.hues` on a real PostgreSQL (T233 round 3, finding 1; round 4): a first-level topic's hue is
// its rank among its siblings by creation, modulo six; a deeper topic's is its parent's hue plus one
// plus its rank modulo five, modulo six, so a child never shares its parent's hue. One read for the
// whole active tree.
const workspace = resolve(import.meta.dirname, "../../../..");
const migrationsFolder = join(workspace, "packages/db/drizzle");
const sidecar = resolvePostgresSidecarPaths({ cwd: workspace, env: process.env });
const sidecarInstalled = existsSync(join(sidecar.binDir, "postgres"));

describe.skipIf(!sidecarInstalled)("topic hues on a real database", () => {
  let workDir = "";
  let manager: PostgresSidecarManager;
  let pool: PgPool;
  let hues: TopicHueRepository;
  let treeId = "";
  let generation = 0;
  const withoutId = <T extends { id: string }>(record: T): Omit<T, "id"> => {
    const copy: Partial<T> = { ...record };
    delete copy.id;
    return copy as Omit<T, "id">;
  };
  const rootId = randomUUID();
  const parentA = randomUUID();
  const parentB = randomUUID();
  /** Nine children of A, created in this order (minute by minute). */
  const childrenA = Array.from({ length: 9 }, () => randomUUID());
  const childrenB = Array.from({ length: 2 }, () => randomUUID());
  /** Nine children of A's first child (depth 3). */
  const grandchildren = Array.from({ length: 9 }, () => randomUUID());
  /** A last child of A, created after every other topic, with one child of its own: it moves. */
  const mover = randomUUID();
  const moverChild = randomUUID();

  const read = async () =>
    new Map((await hues.readHues()).map((row) => [row.topicId, row.hue] as const));

  beforeAll(async () => {
    workDir = await mkdtemp(join(tmpdir(), "memora-topic-hue-"));
    let connection: Awaited<ReturnType<PostgresSidecarManager["start"]>> | undefined;
    for (let attempt = 1; !connection; attempt += 1) {
      manager = new PostgresSidecarManager({
        binDir: sidecar.binDir,
        dataDir: join(workDir, `data-${attempt}`),
        database: "memora_topic_hue_test",
        user: "memora_topic_hue_test",
        password: `topic-hue-${randomUUID()}`,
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
    await runMigrations(pool, migrationsFolder);
    hues = createTopicHueRepository(pool);
    const trees = createTopicTreeRepository(pool);
    const tree = await trees.createTree({
      id: randomUUID(),
      rootId,
      spaceKey: "test:hue:256",
      embeddingProvider: "test",
      embeddingModel: "test",
      embeddingRuntime: "none",
      dimensions: 256,
      config: {},
      configHash: "test",
      seed: 1
    });
    treeId = tree.id;
    // Positions and titles run AGAINST creation order: the hue must follow creation only.
    const built = await trees.bootstrapSnapshot({
      treeId,
      expectedGeneration: tree.generation,
      titleKey: "topics.changeSets.build",
      topics: [
        topicRecord(parentA, rootId, { role: "topic", position: 1 }),
        topicRecord(parentB, rootId, { role: "topic", position: 0 }),
        ...childrenA.map((id, index) =>
          topicRecord(id, parentA, { role: "topic", position: childrenA.length - index })
        ),
        ...childrenB.map((id, index) =>
          topicRecord(id, parentB, { role: "topic", position: index })
        ),
        ...grandchildren.map((id, index) =>
          topicRecord(id, childrenA[0]!, { role: "topic", position: index })
        ),
        topicRecord(mover, parentA, { role: "topic", position: 0 }),
        topicRecord(moverChild, mover, { role: "topic", position: 0 })
      ],
      placements: []
    });
    expect(built.kind).toBe("applied");
    generation = built.kind === "applied" ? built.generation : tree.generation;
    const ordered = [parentA, parentB, ...childrenA, ...childrenB, ...grandchildren];
    for (const [index, id] of ordered.entries()) {
      await pool.query(`update topics set created_at = $2 where id = $1`, [
        id,
        new Date(Date.UTC(2026, 10, 1, 0, index))
      ]);
    }
    // Later than any topic a test adds, so moving it shifts no sibling's rank anywhere.
    await pool.query(`update topics set created_at = $2 where id = $1`, [
      mover,
      new Date(Date.UTC(2030, 0, 1, 0, 0))
    ]);
    await pool.query(`update topics set created_at = $2 where id = $1`, [
      moverChild,
      new Date(Date.UTC(2030, 0, 1, 0, 1))
    ]);
  }, 120_000);

  afterAll(async () => {
    if (pool) await closePgPool(pool);
    await manager?.stop().catch(() => undefined);
    if (workDir) await rm(workDir, { recursive: true, force: true });
  });

  it("gives first-level topics their rank by creation modulo six; no root", async () => {
    const map = await read();
    expect(map.has(rootId)).toBe(false);
    expect(map.get(parentA)).toBe(0);
    expect(map.get(parentB)).toBe(1);
    expect(map.size).toBe(2 + childrenA.length + childrenB.length + grandchildren.length + 2);
  });

  it("never gives a child its parent's hue, at depths 2 and 3, for 1 to 9 children", async () => {
    const map = await read();
    // A (hue 0): its children run 1..5 then 1..4; A's first child (hue 1): 2..5, 0, then 2..5.
    expect(childrenA.map((id) => map.get(id))).toEqual([1, 2, 3, 4, 5, 1, 2, 3, 4]);
    expect(childrenB.map((id) => map.get(id))).toEqual([2, 3]);
    expect(grandchildren.map((id) => map.get(id))).toEqual([2, 3, 4, 5, 0, 2, 3, 4, 5]);
    for (const [parent, children] of [
      [parentA, childrenA],
      [childrenA[0]!, grandchildren]
    ] as const) {
      for (let size = 1; size <= children.length; size += 1)
        for (const id of children.slice(0, size)) expect(map.get(id)).not.toBe(map.get(parent));
      // A parent and its first five children: six different hues.
      expect(new Set([parent, ...children.slice(0, 5)].map((id) => map.get(id))).size).toBe(6);
    }
    // Every hue is the rule's own function of the parent's hue and the rank.
    expect(map.get(mover)).toBe(topicHueOf(map.get(parentA)!, childrenA.length));
    expect(map.get(moverChild)).toBe(topicHueOf(map.get(mover)!, 0));
  });

  it("changes nothing when a topic is renamed", async () => {
    const before = await read();
    await pool.query(
      `update topics set title = 'Zzz renamed', name_state = 'named', name_source = 'human'
        where id = $1`,
      [childrenA[0]]
    );
    await pool.query(
      `update topics set title = 'Aaa renamed', name_state = 'named', name_source = 'human'
        where id = $1`,
      [childrenA[7]]
    );
    expect(await read()).toEqual(before);
  });

  it("gives a new sibling the next hue and leaves the others' hues unchanged", async () => {
    const before = await read();
    const added = randomUUID();
    const result = await createTopicTreeRepository(pool).applyChangeSet({
      treeId,
      expectedGeneration: generation,
      origin: "human",
      titleKey: "topics.changeSets.create",
      events: [
        {
          op: "topic.create",
          topicId: added,
          before: null,
          after: withoutId(topicRecord(added, parentB, { role: "topic", position: 0 }))
        }
      ]
    });
    expect(result.kind).toBe("applied");
    const after = await read();
    expect(after.get(added)).toBe(topicHueOf(1, 2));
    after.delete(added);
    expect(after).toEqual(before);
  });

  it("a retired sibling has no hue and its siblings keep theirs: retiring one recolours nothing", async () => {
    const before = await read();
    await pool.query(`update topics set retired_at = now() where id = $1`, [childrenA[1]]);
    const map = await read();
    expect(map.has(childrenA[1]!)).toBe(false);
    for (const id of childrenA.filter((_, index) => index !== 1))
      expect(map.get(id)).toBe(before.get(id));
    expect(childrenA.filter((_, index) => index !== 1).map((id) => map.get(id))).toEqual([
      1, 3, 4, 5, 1, 2, 3, 4
    ]);
    // A retired parent keeps its place in the chain: its children keep their hues.
    await pool.query(`update topics set retired_at = now() where id = $1`, [childrenA[0]]);
    const retired = await read();
    expect(retired.has(childrenA[0]!)).toBe(false);
    expect(grandchildren.map((id) => retired.get(id))).toEqual(
      grandchildren.map((id) => before.get(id))
    );
  });

  it("changes a child's hue only when its parent's changes", async () => {
    const before = await read();
    // The mover leaves A for the root: its own hue changes, so its child's does; nothing else moves.
    const trees = createTopicTreeRepository(pool);
    const moved = await trees.applyChangeSet({
      treeId,
      expectedGeneration: (await trees.tree(treeId))!.generation,
      origin: "human",
      titleKey: "topics.changeSets.human",
      events: [
        {
          op: "topic.move",
          topicId: mover,
          before: { parentId: parentA, position: 0 },
          after: { parentId: rootId, position: 2 }
        }
      ]
    });
    expect(moved.kind).toBe("applied");
    const after = await read();
    expect(after.get(mover)).toBe(2);
    expect(after.get(mover)).not.toBe(before.get(mover));
    expect(after.get(moverChild)).toBe(topicHueOf(2, 0));
    expect(after.get(moverChild)).not.toBe(before.get(moverChild));
    for (const [id, hue] of before)
      if (id !== mover && id !== moverChild) expect(after.get(id)).toBe(hue);
  });
});
