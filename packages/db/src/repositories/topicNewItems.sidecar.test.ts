import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { itemKey, placementRecord, topicRecord } from "@app/domain/topic-tree";
import type { StructureEvent } from "@app/domain/topic-tree";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { closePgPool, createPgPool, type PgPool } from "../client.js";
import { runMigrations } from "../migrations.js";
import { PostgresSidecarManager, resolvePostgresSidecarPaths } from "../sidecar/index.js";
import { createHomeDigestRepository } from "./homeDigestRepository.js";
import { createTopicHistoryRepository, topicHistorySql } from "./topicHistoryRepository.js";
import {
  createTopicReadRepository,
  topicReadDefaults,
  topicReadSql
} from "./topicReadRepository.js";
import { createTopicTreeRepository, type ApplyChangeSetInput } from "./topicTreeRepository.js";

// "New this week" on a real PostgreSQL (gate U2): one definition (`topicNewItemsSql`) read by the
// Shape cells, the navigator, `topics.history` and Home. An item is new when it arrived in the
// library in the window and the tree holds it now, counted under its current primary placement
// whatever engine step placed or moved it. Gate U2 saw a first import of 85 notes, all placed by
// the engine's build, read "85 notes arrived" and "29 new this week" on one screen, and the Map's
// whole tree read "+1" with every topic at "0".
const workspace = resolve(import.meta.dirname, "../../../..");
const sidecar = resolvePostgresSidecarPaths({ cwd: workspace, env: process.env });
const sidecarInstalled = existsSync(join(sidecar.binDir, "postgres"));

const hourMs = 60 * 60 * 1000;
const dayMs = 24 * hourMs;

describe.skipIf(!sidecarInstalled)("new items this week on a real PostgreSQL database", () => {
  let workDir = "";
  let manager: PostgresSidecarManager | undefined;
  let pool: PgPool | undefined;
  const db = () => pool!;
  const now = new Date();
  const ago = (ms: number) => new Date(now.getTime() - ms);
  let treeId = "";
  let generation = 0;

  const topic = { root: randomUUID(), a: randomUUID(), a1: randomUUID(), b: randomUUID() };
  const source = { fresh: randomUUID(), old: randomUUID() };
  /** The first import: six notes made an hour ago, every one placed by the engine's build. */
  const fresh = Array.from({ length: 6 }, () => randomUUID());
  /** Notes made ten days ago, placed by the same build (a tree built over an older library). */
  const old = { moved: randomUUID(), kept: randomUUID() };
  /** Made this week, placed in A1 by PLACE, then moved to B by a rebalance. */
  const wanderer = randomUUID();
  /** Made this week, placed by PLACE, and that placement undone: the tree does not hold it. */
  const undone = randomUUID();
  /** Made at 20:00 seven days before the edge test's 10:00 (see that test). */
  const edge = randomUUID();

  const writer = () => createTopicTreeRepository(db());
  const apply = async (input: Omit<ApplyChangeSetInput, "treeId" | "expectedGeneration">) => {
    const result = await writer().applyChangeSet({
      treeId,
      expectedGeneration: generation,
      ...input
    });
    expect(result.kind).toBe("applied");
    if (result.kind !== "applied") throw new Error("not applied");
    generation = result.generation;
    return result.changeSetId;
  };
  const place = (noteId: string, topicId: string, rank = 0): StructureEvent => ({
    op: "item.place",
    item: itemKey("note", noteId),
    topicId,
    before: null,
    after: placementRecord(topicId, { rank })
  });
  const move = (noteId: string, from: string, to: string): StructureEvent => ({
    op: "item.move",
    item: itemKey("note", noteId),
    topicId: to,
    before: placementRecord(from),
    after: placementRecord(to)
  });

  async function passage(sourceId: string, createdAt: Date) {
    await db().query(
      `insert into source_items (id, type, title, language, content_hash, created_at, updated_at)
       values ($1, 'Book', 'A book', 'en', $2, $3, $3)`,
      [sourceId, `content-${sourceId}`, createdAt]
    );
    const documentId = randomUUID();
    const chunkId = randomUUID();
    await db().query(
      `insert into documents (id, source_item_id, title, canonical_markdown, content_hash)
       values ($1, $2, 'Doc', 'seed', $3)`,
      [documentId, sourceId, `doc-${documentId}`]
    );
    await db().query(
      `insert into chunks (id, document_id, source_item_id, chunk_index, content, content_hash)
       values ($1, $2, $3, 0, 'A passage.', $4)`,
      [chunkId, documentId, sourceId, `hash-${chunkId}`]
    );
    return chunkId;
  }

  async function note(noteId: string, sourceId: string, chunkId: string, createdAt: Date) {
    await db().query(
      `insert into atomic_notes (id, title, body_markdown, idea_statement, status, supersession_status,
         ownership, created_from_source_item_id, owning_source_item_id, evidence_chunk_id,
         generation_provider, generation_model, generation_runtime, generation_prompt_version,
         generation_key, language, created_at, updated_at)
       values ($1, 'A note', 'Body.', 'Idea.', 'active', 'current', 'source', $2, $2, $3, 'seed',
               'seed', 'local', 'seed', $1::uuid::text, 'en', $4, $4)`,
      [noteId, sourceId, chunkId, createdAt]
    );
  }

  beforeAll(async () => {
    workDir = await mkdtemp(join(tmpdir(), "memora-topic-new-items-"));
    let connection: Awaited<ReturnType<PostgresSidecarManager["start"]>> | undefined;
    for (let attempt = 1; !connection; attempt += 1) {
      manager = new PostgresSidecarManager({
        binDir: sidecar.binDir,
        dataDir: join(workDir, `data-${attempt}`),
        database: "memora_topic_new_items_test",
        user: "memora_topic_new_items_test",
        password: `topic-new-items-${randomUUID()}`,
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
    await runMigrations(pool, join(workspace, "packages/db/drizzle"));

    const freshChunk = await passage(source.fresh, ago(3 * hourMs));
    const oldChunk = await passage(source.old, ago(20 * dayMs));
    for (const id of fresh) await note(id, source.fresh, freshChunk, ago(hourMs));
    await note(old.moved, source.old, oldChunk, ago(10 * dayMs));
    await note(old.kept, source.old, oldChunk, ago(10 * dayMs));
    await note(wanderer, source.fresh, freshChunk, ago(2 * hourMs));
    await note(undone, source.fresh, freshChunk, ago(hourMs));

    // The tree: the root, A (with A1 below it) and B, built by the engine with the first import
    // and the older notes in one `build` change-set. The sixth new note waits for its vector on the
    // root: the root holds it directly.
    const tree = await writer().createTree({
      id: randomUUID(),
      rootId: topic.root,
      spaceKey: "test:new-items:256",
      embeddingProvider: "test",
      embeddingModel: "test",
      embeddingRuntime: "none",
      dimensions: 256,
      config: {},
      configHash: "test",
      seed: 1
    });
    treeId = tree.id;
    const named = (id: string, parent: string, title: string, position: number) =>
      topicRecord(id, parent, {
        role: "topic",
        title,
        nameState: "named",
        nameSource: "llm",
        nameLanguage: "en",
        position
      });
    const built = await writer().bootstrapSnapshot({
      treeId,
      expectedGeneration: tree.generation,
      titleKey: "topics.changeSets.build",
      topics: [
        named(topic.a, topic.root, "A", 0),
        named(topic.b, topic.root, "B", 1),
        named(topic.a1, topic.a, "A1", 0)
      ],
      placements: [
        { item: itemKey("note", fresh[0]!), placement: placementRecord(topic.a1) },
        { item: itemKey("note", fresh[1]!), placement: placementRecord(topic.a1) },
        { item: itemKey("note", fresh[2]!), placement: placementRecord(topic.a) },
        { item: itemKey("note", fresh[3]!), placement: placementRecord(topic.b) },
        { item: itemKey("note", fresh[4]!), placement: placementRecord(topic.b) },
        {
          item: itemKey("note", fresh[5]!),
          placement: placementRecord(topic.root, { needsVector: true })
        },
        { item: itemKey("note", old.moved), placement: placementRecord(topic.a1) },
        { item: itemKey("note", old.kept), placement: placementRecord(topic.b) }
      ]
    });
    expect(built.kind).toBe("applied");
    generation = built.kind === "applied" ? built.generation : 0;

    // (b) A new note arrives in A1 and a rebalance moves it to B within the week.
    await apply({
      origin: "place",
      titleKey: "topics.changeSets.place",
      events: [place(wanderer, topic.a1)]
    });
    await apply({
      origin: "rebalance",
      titleKey: "topics.changeSets.rebalance",
      events: [move(wanderer, topic.a1, topic.b)]
    });
    // (c) A person moves a note made ten days ago into A; a secondary placement of the other.
    await apply({
      origin: "human",
      titleKey: "topics.changeSets.move",
      events: [move(old.moved, topic.a1, topic.a)]
    });
    await apply({
      origin: "place",
      titleKey: "topics.changeSets.place",
      events: [place(old.kept, topic.a, 1)]
    });
    // A new note placed and the placement undone: the tree does not hold it.
    const placed = await apply({
      origin: "place",
      titleKey: "topics.changeSets.place",
      events: [place(undone, topic.a)]
    });
    const reverted = await writer().undoChangeSet({
      treeId,
      changeSetId: placed,
      expectedGeneration: generation,
      titleKey: "topics.changeSets.undo"
    });
    expect(reverted.kind).toBe("applied");
    if (reverted.kind === "applied") generation = reverted.generation;
  }, 120_000);

  afterAll(async () => {
    if (pool) await closePgPool(pool).catch(() => undefined);
    await manager?.stop().catch(() => undefined);
    if (workDir) await rm(workDir, { recursive: true, force: true });
  });

  const shape = async () => {
    const read = await createTopicReadRepository(db()).readShape(
      { rootId: null, depth: 7, nodeLimit: 100 },
      { now }
    );
    return new Map(read!.nodes.map((node) => [node.id, node]));
  };
  const history = async () =>
    new Map(
      (
        await createTopicHistoryRepository(db()).readHistory(
          { topicIds: Object.values(topic), days: 7 },
          { now, timeZone: "UTC" }
        )
      ).map((series) => [series.topicId, series.daily.reduce((sum, day) => sum + day.arrivals, 0)])
    );

  it("(a) counts a first import placed by the engine's build as new, all of it", async () => {
    const nodes = await shape();
    // Six notes of the import, plus the one that arrived through PLACE and moved: seven.
    expect(nodes.get(topic.root)!.newThisWeek).toBe(fresh.length + 1);
    const home = await createHomeDigestRepository(db()).digest({
      since: ago(topicReadDefaults.recentDays * dayMs),
      now
    });
    // Home's "Chegou" line and its "notas novas esta semana" are one count of the same notes:
    // eight notes arrived, seven have a place (the undone one does not), seven are new.
    expect(home.new.notes).toMatchObject({ total: fresh.length + 2, placed: fresh.length + 1 });
    expect(home.shape.arrivalsThisWeek).toBe(home.new.notes.placed);
    expect(home.shape.notes).toBe(fresh.length + 1 + 2);
  });

  it("(b) counts an item that arrived in one topic and moved within the week once, where it lives", async () => {
    const nodes = await shape();
    const own = await history();
    expect(nodes.get(topic.a1)!.newThisWeek).toBe(2);
    expect(own.get(topic.a1)).toBe(2);
    expect(nodes.get(topic.b)!.newThisWeek).toBe(3);
    expect(own.get(topic.b)).toBe(3);
  });

  it("(c) does not count an item older than seven days that moved this week", async () => {
    const nodes = await shape();
    const own = await history();
    // A holds one new note directly (the import's third) and A1's two below it; the old note the
    // person moved into A and the secondary placement are not new, nor is the undone placement.
    expect(own.get(topic.a)).toBe(1);
    expect(nodes.get(topic.a)!.newThisWeek).toBe(3);
  });

  it("(d) makes the whole tree's number the sum of its rows, the root's own items included", async () => {
    const nodes = await shape();
    const own = await history();
    expect(own.get(topic.root)).toBe(1);
    const children = [...nodes.values()].filter((node) => node.parentId === topic.root);
    expect(nodes.get(topic.root)!.newThisWeek).toBe(
      children.reduce((sum, node) => sum + node.newThisWeek, 0) + own.get(topic.root)!
    );
    // Every reader agrees: the navigator's nodes, the Shape cells and the history summed.
    const listed = await createTopicReadRepository(db()).readTree(
      { parentId: null, limit: 100, includeItems: false, itemLimit: 5 },
      { now }
    );
    expect(listed!.parent.newThisWeek).toBe(nodes.get(topic.root)!.newThisWeek);
    expect(listed!.nodes.map((node) => [node.id, node.newThisWeek])).toEqual([
      [topic.a, 3],
      [topic.b, 3]
    ]);
    expect([...own.values()].reduce((sum, n) => sum + n, 0)).toBe(
      nodes.get(topic.root)!.newThisWeek
    );
  });

  it("holds the history to its days: a note made after the window is not in it", async () => {
    const [rootSeries] = await createTopicHistoryRepository(db()).readHistory(
      { topicIds: [topic.root], days: 1 },
      { now: ago(2 * dayMs), timeZone: "UTC" }
    );
    // Two days ago, one day long: the root's new note was made an hour ago, after that window.
    expect(rootSeries!.daily.map((day) => day.arrivals)).toEqual([0]);
  });

  it("reaches the notes and the placements through an index when scans are discouraged", async () => {
    const client = await db().connect();
    try {
      await client.query("begin");
      await client.query("set local enable_seqscan = off");
      const since = ago(topicReadDefaults.recentDays * dayMs);
      const statements: Array<[string, unknown[]]> = [
        [topicReadSql.recent, [treeId, since, Object.values(topic)]],
        [topicReadSql.nodes, [treeId, [topic.root, topic.a, topic.b], since, Object.values(topic)]],
        [topicReadSql.nodes, [treeId, [topic.a1], null, []]],
        [topicHistorySql.arrivals, [Object.values(topic), now, "UTC", 90]]
      ];
      const scanned: string[] = [];
      for (const [statement, values] of statements) {
        const plan = await client.query<{ "QUERY PLAN": Array<{ Plan: PlanNode }> }>(
          `explain (format json) ${statement}`,
          values
        );
        scanned.push(...sequentialScans(plan.rows[0]!["QUERY PLAN"][0]!.Plan));
      }
      expect(
        scanned.filter((relation) =>
          ["topic_placements", "atomic_notes", "source_items", "topic_structure_events"].includes(
            relation
          )
        )
      ).toEqual([]);
      await client.query("rollback");
    } finally {
      client.release();
    }
  });
  it("starts the week where the Map's does: at 10:00 an import of 20:00 seven days ago is outside", async () => {
    // Gate U2, reviewer A: Home counted back 7 x 24 h and the Map seven local days, so at 10:00
    // on day D an import of 20:00 on D-7 was new on Home and "+0" on the Map.
    const today = new Date(`${now.toISOString().slice(0, 10)}T10:00:00.000Z`);
    const edgeAt = new Date(today.getTime() - 7 * dayMs + 10 * hourMs);
    const chunk = (
      await db().query<{ id: string }>("select id from chunks where source_item_id = $1", [
        source.fresh
      ])
    ).rows[0]!.id;
    await note(edge, source.fresh, chunk, edgeAt);
    await apply({
      origin: "place",
      titleKey: "topics.changeSets.place",
      events: [place(edge, topic.a)]
    });
    const home = await createHomeDigestRepository(db()).digest({
      since: ago(30 * dayMs),
      now: today,
      timeZone: "UTC"
    });
    const [series] = await createTopicHistoryRepository(db()).readHistory(
      { topicIds: [topic.a], days: 7 },
      { now: today, timeZone: "UTC" }
    );
    // Home's "Chegou" (since a month ago) has the edge note and the two ten-day-old ones besides
    // this week's eight; "esta semana" has neither.
    expect(home.new.notes.total).toBe(fresh.length + 5);
    expect(home.shape.arrivalsThisWeek).toBe(fresh.length + 1);
    expect(series!.daily.reduce((sum, day) => sum + day.arrivals, 0)).toBe(1);
    expect(home.growth.find((entry) => entry.id === topic.a)?.arrivals).toBe(1);
  });

  it("reads the window's placements when they are fewer than what the topics hold", async () => {
    // A library in its steady state: the build and what it placed arrived a month ago, so the
    // week's rank-0 placement events (the wanderer's, the undone note's and the edge note's) are
    // at most half of what the tree holds, and the window side is read; a leaf that holds two
    // items reads its own placements. Both answer by the same definition.
    await db().query(
      "update topic_change_sets set created_at = now() - interval '30 days' where tree_id = $1 and origin = 'build'",
      [treeId]
    );
    await db().query(
      "update atomic_notes set created_at = now() - interval '31 days' where id = any($1::uuid[])",
      [fresh]
    );
    const gate = (
      await db().query<{ events: number; held: number }>(
        `select (select count(*)::int from topic_structure_events e
                   join topic_change_sets cs on cs.id = e.change_set_id
                  where cs.tree_id = $1 and cs.created_at >= $2 and e.op = 'item.place'
                    and (e.after ->> 'rank') = '0') as events,
                (select sum(direct_items)::int from topic_stats s
                   join topics t on t.id = s.topic_id where t.tree_id = $1) as held`,
        [treeId, ago(7 * dayMs)]
      )
    ).rows[0]!;
    expect(gate.events).toBeLessThanOrEqual(Math.floor(gate.held / 2));
    const nodes = await shape();
    expect(nodes.get(topic.root)!.newThisWeek).toBe(1);
    expect(nodes.get(topic.b)!.newThisWeek).toBe(1);
    expect(nodes.get(topic.a1)!.newThisWeek).toBe(0);
    expect((await history()).get(topic.b)).toBe(1);
  });
});

interface PlanNode {
  "Node Type": string;
  "Relation Name"?: string;
  Plans?: PlanNode[];
}

function sequentialScans(node: PlanNode, found: string[] = []): string[] {
  if (node["Node Type"] === "Seq Scan" && node["Relation Name"]) found.push(node["Relation Name"]);
  for (const child of node.Plans ?? []) sequentialScans(child, found);
  return found;
}
