import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { TopicTreeSchema } from "@app/domain";
import { itemKey, placementRecord, topicRecord } from "@app/domain/topic-tree";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { closePgPool, createPgPool, type PgPool } from "../client.js";
import { runMigrations } from "../migrations.js";
import { PostgresSidecarManager, resolvePostgresSidecarPaths } from "../sidecar/index.js";
import { createTopicReadRepository } from "./topicReadRepository.js";
import { createTopicTreeRepository } from "./topicTreeRepository.js";

// `topics.tree` tells a topic's items apart as notes and sources (FU-09) on a real PostgreSQL: the
// navigator's folded row and the open topic's count read "N notas · M fontes" from it.
const workspace = resolve(import.meta.dirname, "../../../..");
const sidecar = resolvePostgresSidecarPaths({ cwd: workspace, env: process.env });
const sidecarInstalled = existsSync(join(sidecar.binDir, "postgres"));

describe.skipIf(!sidecarInstalled)("the topic tree's notes and sources apart", () => {
  let workDir = "";
  let manager: PostgresSidecarManager;
  let pool: PgPool;

  const root = randomUUID();
  const topic = { a: randomUUID(), a1: randomUUID(), a2: randomUUID(), b: randomUUID() };
  const src = { s1: randomUUID(), s2: randomUUID(), s3: randomUUID() };
  const note = { n1: randomUUID(), n2: randomUUID(), n3: randomUUID(), n4: randomUUID() };

  beforeAll(async () => {
    workDir = await mkdtemp(join(tmpdir(), "memora-topic-item-split-"));
    let connection: Awaited<ReturnType<PostgresSidecarManager["start"]>> | undefined;
    for (let attempt = 1; !connection; attempt += 1) {
      manager = new PostgresSidecarManager({
        binDir: sidecar.binDir,
        dataDir: join(workDir, `data-${attempt}`),
        database: "memora_topic_item_split_test",
        user: "memora_topic_item_split_test",
        password: `topic-item-split-${randomUUID()}`,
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
    pool = createPgPool({ connectionString: connection.connectionString, max: 4 });
    await runMigrations(pool, join(workspace, "packages/db/drizzle"), {
      seedFolder: join(workspace, "packages/db/seed")
    });

    for (const [key, id] of Object.entries(src)) {
      await pool.query(
        `insert into source_items (id, type, title, language, content_hash)
         values ($1, 'Book', $2, 'en', $3)`,
        [id, `Source ${key}`, `content-${id}`]
      );
    }
    const documentId = randomUUID();
    const chunkId = randomUUID();
    await pool.query(
      `insert into documents (id, source_item_id, title, canonical_markdown, content_hash)
       values ($1, $2, 'Doc', 'seed', 'doc-1')`,
      [documentId, src.s1]
    );
    await pool.query(
      `insert into chunks (id, document_id, source_item_id, chunk_index, content, content_hash)
       values ($1, $2, $3, 0, 'A passage.', 'chunk-1')`,
      [chunkId, documentId, src.s1]
    );
    for (const [key, id] of Object.entries(note)) {
      await pool.query(
        `insert into atomic_notes (id, title, body_markdown, idea_statement, status,
           supersession_status, ownership, created_from_source_item_id, owning_source_item_id,
           evidence_chunk_id, generation_provider, generation_model, generation_runtime,
           generation_prompt_version, generation_key, language)
         values ($1::uuid, $2, 'Body.', $2, 'active', 'current', 'source', $3, $3, $4, 'seed', 'seed',
                 'local', 'seed', $1::uuid::text, 'en')`,
        [id, `Note ${key}`, src.s1, chunkId]
      );
    }

    const trees = createTopicTreeRepository(pool);
    const tree = await trees.createTree({
      id: randomUUID(),
      rootId: root,
      spaceKey: "test:split:256",
      embeddingProvider: "test",
      embeddingModel: "test",
      embeddingRuntime: "none",
      dimensions: 256,
      config: {},
      configHash: "test",
      seed: 1
    });
    const named = (id: string, parent: string, title: string) =>
      topicRecord(id, parent, {
        role: "topic",
        title,
        nameState: "named" as const,
        nameSource: "llm" as const,
        nameLanguage: "en"
      });
    await trees.bootstrapSnapshot({
      treeId: tree.id,
      expectedGeneration: tree.generation,
      titleKey: "topics.changeSets.build",
      topics: [
        named(topic.a, root, "Alpha"),
        named(topic.a1, topic.a, "Alpha one"),
        named(topic.a2, topic.a, "Alpha two"),
        named(topic.b, root, "Beta")
      ],
      placements: [
        { item: itemKey("note", note.n1), placement: placementRecord(topic.a1) },
        { item: itemKey("note", note.n2), placement: placementRecord(topic.a1) },
        { item: itemKey("source", src.s1), placement: placementRecord(topic.a1) },
        { item: itemKey("note", note.n3), placement: placementRecord(topic.a) },
        { item: itemKey("source", src.s2), placement: placementRecord(topic.a2) },
        { item: itemKey("note", note.n4), placement: placementRecord(topic.b) },
        // A source that waits on the root (Unsorted), and secondary ("also in") placements.
        { item: itemKey("source", src.s3), placement: placementRecord(root) },
        { item: itemKey("source", src.s1), placement: placementRecord(topic.b, { rank: 1 }) },
        { item: itemKey("note", note.n1), placement: placementRecord(topic.b, { rank: 1 }) }
      ]
    });
  }, 180_000);

  afterAll(async () => {
    if (pool) await closePgPool(pool).catch(() => undefined);
    await manager?.stop().catch(() => undefined);
    if (workDir) await rm(workDir, { recursive: true, force: true });
  });

  const read = (parentId: string | null) =>
    createTopicReadRepository(pool).readTree({
      parentId,
      limit: 100,
      includeItems: false,
      itemLimit: 5
    });
  const split = (node: { items: number; noteItems?: number; sourceItems?: number }) => [
    node.items,
    node.noteItems,
    node.sourceItems
  ];

  it("splits each topic's items of the subtree, primary placements only", async () => {
    const top = (await read(null))!;
    // Alpha holds n1, n2, n3 and the sources s1, s2 below it; Beta holds n4 (the secondary
    // placements of n1 and s1 in Beta count nowhere).
    expect(Object.fromEntries(top.nodes.map((node) => [node.id, split(node)]))).toEqual({
      [topic.a]: [5, 3, 2],
      [topic.b]: [1, 1, 0]
    });
    // The root's own: every placed item, the source waiting on the root included.
    expect(split(top.parent)).toEqual([7, 4, 3]);
    const alpha = (await read(topic.a))!;
    const byId = Object.fromEntries(alpha.nodes.map((node) => [node.id, split(node)]));
    expect(byId).toEqual({ [topic.a1]: [3, 2, 1], [topic.a2]: [1, 0, 1] });
    expect(split(alpha.parent)).toEqual([5, 3, 2]);
  });

  it("never lets the split exceed the whole, and answers valid against the contract", async () => {
    for (const parentId of [null, topic.a, topic.a1, topic.b]) {
      const tree = (await read(parentId))!;
      expect(TopicTreeSchema.parse(tree)).toEqual(tree);
      for (const node of [tree.parent, ...tree.nodes]) {
        expect(node.noteItems! + node.sourceItems!).toBe(node.items);
        expect(node.noteItems).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it("reads an answer that predates the split as items alone", () => {
    const old = {
      id: randomUUID(),
      parentId: null,
      title: "Alpha",
      nameState: "named",
      management: "ai",
      items: 5,
      directItems: 0,
      unsorted: 0,
      children: 2,
      health: "good",
      newThisWeek: 0,
      position: 0,
      updatedAt: "2026-11-20T10:00:00.000Z"
    };
    const parsed = TopicTreeSchema.shape.parent.parse(old);
    expect(parsed.noteItems).toBeUndefined();
    expect(parsed.sourceItems).toBeUndefined();
    expect(parsed.items).toBe(5);
  });
});
