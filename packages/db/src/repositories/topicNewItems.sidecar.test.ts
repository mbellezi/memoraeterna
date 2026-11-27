import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { itemKey, placementRecord, topicRecord } from "@app/domain/topic-tree";
import type { StructureEvent } from "@app/domain/topic-tree";
import { topicReadLimits } from "@app/domain";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { closePgPool, createPgPool, type PgPool } from "../client.js";
import { runMigrations } from "../migrations.js";
import { PostgresSidecarManager, resolvePostgresSidecarPaths } from "../sidecar/index.js";
import { createHomeDigestRepository } from "./homeDigestRepository.js";
import { currentNoteJoinSql, currentNoteSql } from "./note-relation-sql.js";
import { createTopicHistoryRepository, topicHistorySql } from "./topicHistoryRepository.js";
import {
  createTopicReadRepository,
  topicNewItemsSql,
  topicReadDefaults,
  topicReadSql,
  topicWindowStartSql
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
  /** Made at 20:00 local seven days before the edge test's 10:00 local (see that test). */
  const edge = randomUUID();
  /** The process's zone: the readers count local days in it unless told another. */
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;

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

  const shapeIn = async (timeZone?: string) => {
    const read = await createTopicReadRepository(db()).readShape(
      { rootId: null, depth: 7, nodeLimit: 100 },
      { now, ...(timeZone ? { timeZone } : {}) }
    );
    return new Map(read!.nodes.map((node) => [node.id, node]));
  };
  const shape = () => shapeIn();
  /** The first instant of the week that ends on the day of `at`, as every reader computes it. */
  const weekStartOf = async (at: Date, timeZone = zone) =>
    (
      await db().query<{ start: Date }>(
        `select ${topicWindowStartSql("$1::timestamptz", "$2::text", "$3::int")} as start`,
        [at, timeZone, topicReadDefaults.recentDays]
      )
    ).rows[0]!.start;
  /** Each side of `topicNewItemsSql`, forced, over every topic: its rows, sorted. */
  const sides = async (since: Date) => {
    const read = async (side: "window" | "placements") =>
      (
        await db().query<{ topic_id: string; item_kind: string; at: Date }>(
          topicNewItemsSql("$1::uuid", "$2::timestamptz", "$3::uuid[]", side),
          [treeId, since, Object.values(topic)]
        )
      ).rows
        .map((row) => `${row.topic_id} ${row.item_kind} ${row.at.toISOString()}`)
        .sort();
    return { window: await read("window"), placements: await read("placements") };
  };
  /** The fresh source's passage, for notes made in a test. */
  const freshChunk = async () =>
    (
      await db().query<{ id: string }>("select id from chunks where source_item_id = $1", [
        source.fresh
      ])
    ).rows[0]!.id;
  /** Sets a note's arrival two months back: out of every window a later test reads. */
  const setAside = (noteId: string) =>
    db().query("update atomic_notes set created_at = $2 where id = $1", [
      noteId,
      new Date(now.getTime() - 60 * dayMs)
    ]);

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
    // Home's "Chegou" line: eight notes arrived; six have a place (the undone one has none, and the
    // one on the root waits there, "Sem lugar", as the Map's Árvore draws it: T233 round 3). The
    // tree holds seven of them, the root's one included, and all seven are new this week.
    expect(home.new.notes).toMatchObject({
      total: fresh.length + 2,
      placed: fresh.length,
      unplaced: 2
    });
    expect(home.shape.arrivalsThisWeek).toBe(home.new.notes.placed + 1);
    expect(home.shape.notes).toBe(fresh.length + 1 + 2);
    // The strip adds up: the roots' notes and the root's own one are the total it prints.
    expect(home.shape.unsorted).toBe(1);
    expect(home.shape.roots.reduce((sum, root) => sum + root.notes, home.shape.unsorted)).toBe(
      home.shape.notes
    );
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
  it("answers the same on both sides, and a dismissed proposal names no candidate", async () => {
    // A proposal the owner dismissed places a note of this week: it never inserted a placement, so
    // neither side counts it, and the probe that picks a side does not read its events.
    const proposed = randomUUID();
    await note(proposed, source.fresh, await freshChunk(), ago(hourMs));
    const pending = await writer().applyChangeSet({
      treeId,
      expectedGeneration: generation,
      origin: "place",
      titleKey: "topics.changeSets.place",
      status: "pending_review",
      events: [place(proposed, topic.b)]
    });
    if (pending.kind !== "pending") throw new Error(`not pending: ${pending.kind}`);
    const dismissed = await writer().resolvePendingChangeSet({
      treeId,
      changeSetId: pending.changeSetId,
      decision: "dismiss",
      expectedGeneration: generation
    });
    expect(dismissed.kind).toBe("dismissed");
    for (const since of [await weekStartOf(now), ago(topicReadLimits.historyDaysMax * dayMs)]) {
      const both = await sides(since);
      expect(both.window.length).toBeGreaterThan(0);
      expect(both.window).toEqual(both.placements);
    }
    const nodes = await shape();
    expect(nodes.get(topic.b)!.newThisWeek).toBe(3);
    expect(nodes.get(topic.root)!.newThisWeek).toBe(fresh.length + 1);
    await setAside(proposed);
  });

  it("starts the week where the Map's does: at 10:00 an import of 20:00 seven days ago is outside", async () => {
    // Gate U2, reviewer A: Home counted back 7 x 24 h and the Map seven local days, so at 10:00
    // on day D an import of 20:00 on D-7 was new on Home and "+0" on the Map. Local days of the
    // process's zone (run it under `TZ=`), never UTC's: in UTC-3 after 21:00 the UTC date is
    // tomorrow's.
    const today = new Date(now);
    today.setHours(10, 0, 0, 0);
    const edgeAt = new Date(today);
    edgeAt.setDate(edgeAt.getDate() - 7);
    edgeAt.setHours(20, 0, 0, 0);
    await note(edge, source.fresh, await freshChunk(), edgeAt);
    await apply({
      origin: "place",
      titleKey: "topics.changeSets.place",
      events: [place(edge, topic.a)]
    });
    const home = await createHomeDigestRepository(db()).digest({
      since: ago(30 * dayMs),
      now: today,
      timeZone: zone
    });
    const [series] = await createTopicHistoryRepository(db()).readHistory(
      { topicIds: [topic.a], days: 7 },
      { now: today, timeZone: zone }
    );
    // Home's "Chegou" (since a month ago) has the edge note and the two ten-day-old ones besides
    // this week's eight; "esta semana" has neither.
    expect(home.new.notes.total).toBe(fresh.length + 5);
    expect(home.shape.arrivalsThisWeek).toBe(fresh.length + 1);
    expect(series!.daily.reduce((sum, day) => sum + day.arrivals, 0)).toBe(1);
    expect(home.growth.find((entry) => entry.id === topic.a)?.arrivals).toBe(1);
    // The Map and the navigator at the same clock: A holds its three of this week, not the edge.
    const reads = createTopicReadRepository(db());
    const cells = await reads.readShape(
      { rootId: null, depth: 7, nodeLimit: 100 },
      { now: today, timeZone: zone }
    );
    expect(cells!.nodes.find((node) => node.id === topic.a)!.newThisWeek).toBe(3);
    const listed = await reads.readTree(
      { parentId: null, limit: 100, includeItems: false, itemLimit: 5 },
      { now: today, timeZone: zone }
    );
    expect(listed!.nodes.map((node) => [node.id, node.newThisWeek])).toEqual([
      [topic.a, 3],
      [topic.b, 3]
    ]);
    await setAside(edge);
  });

  it("starts a day whose midnight a clock change skips where PostgreSQL does, in every reader", async () => {
    // America/Santiago went from 00:00 to 01:00 on 2025-09-07: that day starts at 04:00Z, where a
    // JavaScript `setHours(0)` in that zone gave 05:00Z, so a note made at 01:30 local was this
    // week's for `topics.history` and not for the Map. Every reader now asks PostgreSQL.
    const santiago = "America/Santiago";
    const clock = new Date("2025-09-13T15:00:00.000Z");
    expect((await weekStartOf(clock, santiago)).toISOString()).toBe("2025-09-07T04:00:00.000Z");
    const early = randomUUID();
    await note(early, source.fresh, await freshChunk(), new Date("2025-09-07T04:30:00.000Z"));
    await apply({
      origin: "place",
      titleKey: "topics.changeSets.place",
      events: [place(early, topic.a1)]
    });
    const reads = createTopicReadRepository(db());
    const a1 = async (at: Date) =>
      (await reads.readShape(
        { rootId: null, depth: 7, nodeLimit: 100 },
        { now: at, timeZone: santiago }
      ))!.nodes.find((node) => node.id === topic.a1)!.newThisWeek;
    // On 09-13 the week starts on 09-07 and holds the note; on 09-14 it starts on 09-08.
    expect((await a1(clock)) - (await a1(new Date("2025-09-14T15:00:00.000Z")))).toBe(1);
    const listed = await reads.readTree(
      { parentId: topic.a, limit: 10, includeItems: false, itemLimit: 0 },
      { now: clock, timeZone: santiago }
    );
    expect(listed!.nodes.find((node) => node.id === topic.a1)!.newThisWeek).toBe(await a1(clock));
    const [series] = await createTopicHistoryRepository(db()).readHistory(
      { topicIds: [topic.a1], days: 7 },
      { now: clock, timeZone: santiago }
    );
    expect(series!.daily[0]).toEqual({ day: "2025-09-07", arrivals: 1 });
  });

  it("reads local days in UTC, with one warning, when PostgreSQL does not know the zone", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const unknown = "Mars/Olympus_Mons";
      const history = (timeZone: string) =>
        createTopicHistoryRepository(db()).readHistory(
          { topicIds: Object.values(topic), days: 7 },
          { now, timeZone }
        );
      expect(await history(unknown)).toEqual(await history("UTC"));
      const home = (timeZone: string) =>
        createHomeDigestRepository(db()).digest({ since: null, now, timeZone });
      expect((await home(unknown)).shape.arrivalsThisWeek).toBe(
        (await home("UTC")).shape.arrivalsThisWeek
      );
      const cells = await createTopicReadRepository(db()).readShape(
        { rootId: null, depth: 7, nodeLimit: 100 },
        { now, timeZone: unknown }
      );
      expect(cells!.nodes.find((node) => node.id === topic.root)!.newThisWeek).toBe(
        (await shapeIn("UTC")).get(topic.root)!.newThisWeek
      );
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0]![0])).toContain(unknown);
    } finally {
      warn.mockRestore();
    }
  });

  it("reads the window's placements when they are fewer than what the topics hold", async () => {
    // A library in its steady state: the build and what it placed arrived a month ago, so the
    // week's rank-0 placement events (the wanderer's, the undone note's and the edge note's) are
    // at most half of what the tree holds, and the window side is read; a leaf that holds two
    // items reads its own placements. Both answer by the same definition.
    await db().query(
      "update topic_change_sets set created_at = $2 where tree_id = $1 and origin = 'build'",
      [treeId, ago(30 * dayMs)]
    );
    await db().query("update atomic_notes set created_at = $2 where id = any($1::uuid[])", [
      fresh,
      ago(31 * dayMs)
    ]);
    const gate = (
      await db().query<{ events: number; held: number }>(
        `select (select count(*)::int from topic_structure_events e
                   join topic_change_sets cs on cs.id = e.change_set_id
                  where cs.tree_id = $1 and cs.created_at >= $2 and e.op = 'item.place'
                    and (e.after ->> 'rank') = '0'
                    and cs.status in ('applied', 'undone')) as events,
                (select sum(direct_items)::int from topic_stats s
                   join topics t on t.id = s.topic_id where t.tree_id = $1) as held`,
        [treeId, await weekStartOf(now)]
      )
    ).rows[0]!;
    expect(gate.events).toBeLessThanOrEqual(Math.floor(gate.held / 2));
    for (const since of [await weekStartOf(now), ago(topicReadLimits.historyDaysMax * dayMs)]) {
      const both = await sides(since);
      expect(both.window).toEqual(both.placements);
    }
    const nodes = await shape();
    expect(nodes.get(topic.root)!.newThisWeek).toBe(1);
    expect(nodes.get(topic.b)!.newThisWeek).toBe(1);
    expect(nodes.get(topic.a1)!.newThisWeek).toBe(0);
    expect((await history()).get(topic.b)).toBe(1);
    // The navigator at the same clock agrees with the Map.
    const listed = await createTopicReadRepository(db()).readTree(
      { parentId: null, limit: 100, includeItems: false, itemLimit: 5 },
      { now }
    );
    expect(listed!.parent.newThisWeek).toBe(1);
  });

  it("decides a note's currency the same way as one lookup and as joins", async () => {
    // `currentNoteSql` (a subquery per note) and `currentNoteJoinSql` (joins, for the counts over
    // many notes) on the same rows. Each note has its own passage, made two months ago (outside
    // every window) and never placed.
    const made = ago(60 * dayMs);
    const kinds = [
      "current",
      "rejected",
      "archived",
      "superseded",
      "supersededDocument",
      "missingChunk"
    ] as const;
    const ids = new Map<string, (typeof kinds)[number]>();
    for (const kind of kinds) {
      const sourceId = randomUUID();
      const chunkId = await passage(sourceId, made);
      const noteId = randomUUID();
      await note(noteId, sourceId, chunkId, made);
      ids.set(noteId, kind);
      if (kind === "rejected" || kind === "archived") {
        await db().query("update atomic_notes set status = $2 where id = $1", [noteId, kind]);
      } else if (kind === "superseded") {
        await db().query(
          "update atomic_notes set supersession_status = 'superseded' where id = $1",
          [noteId]
        );
      } else if (kind === "supersededDocument") {
        await db().query(
          `update documents set metadata = jsonb_build_object('supersededByDocumentId', $2::text)
            where source_item_id = $1`,
          [sourceId, randomUUID()]
        );
      } else if (kind === "missingChunk") {
        // The note keeps its evidence id; the passage is gone (no trigger may bring it back).
        const client = await db().connect();
        try {
          await client.query("begin");
          await client.query("set local session_replication_role = replica");
          await client.query("delete from chunks where id = $1", [chunkId]);
          await client.query("commit");
        } finally {
          client.release();
        }
      }
    }
    const joined = currentNoteJoinSql("n");
    const rows = (
      await db().query<{ id: string; lookup: boolean; joined: boolean }>(
        `select n.id, ${currentNoteSql("n")} as lookup, ${joined.current} as joined
           from atomic_notes n ${joined.joins}
          where n.id = any($1::uuid[])`,
        [[...ids.keys()]]
      )
    ).rows;
    expect(rows).toHaveLength(kinds.length);
    expect(
      Object.fromEntries(rows.map((row) => [ids.get(row.id)!, [row.lookup, row.joined]]))
    ).toEqual({
      current: [true, true],
      rejected: [false, false],
      archived: [false, false],
      superseded: [false, false],
      supersededDocument: [false, false],
      missingChunk: [false, false]
    });
  });

  it("counts as notes only the current notes placed there, as Home does: a placed source is an item", async () => {
    // V2 (2026-11-26): the Map printed `items` (notes and sources) as "notas", so a library of 72
    // notes and one placed source read 73 on the Árvore and 72 on Home. The notes of a topic are
    // the current notes primarily placed there (`currentNoteSql`, rank 0), as Home and the Grafo
    // count them; the items keep counting every primary placement.
    const reads = createTopicReadRepository(db());
    const read = async () =>
      (await reads.readShape({ rootId: null, depth: 7, nodeLimit: 100 }, { now }))!;
    const byId = (shape: Awaited<ReturnType<typeof read>>) =>
      new Map(shape.nodes.map((node) => [node.id, node]));
    const before = byId(await read());

    // A source imported this week placed on A1, and a note of this week placed on A1 then
    // superseded (the tree still holds its placement).
    const lateSource = randomUUID();
    await passage(lateSource, ago(hourMs));
    const replaced = randomUUID();
    await note(replaced, source.fresh, await freshChunk(), ago(hourMs));
    await apply({
      origin: "place",
      titleKey: "topics.changeSets.place",
      events: [
        {
          op: "item.place",
          item: itemKey("source", lateSource),
          topicId: topic.a1,
          before: null,
          after: placementRecord(topic.a1)
        },
        place(replaced, topic.a1)
      ]
    });
    const placed = byId(await read());
    // While current, the new note is one more note and one more new note; the source only an item.
    expect(placed.get(topic.a1)!.directItems - before.get(topic.a1)!.directItems).toBe(2);
    expect(placed.get(topic.a1)!.directNotes - before.get(topic.a1)!.directNotes).toBe(1);
    expect(placed.get(topic.a1)!.newThisWeek - before.get(topic.a1)!.newThisWeek).toBe(2);
    expect(placed.get(topic.a1)!.newNotesThisWeek - before.get(topic.a1)!.newNotesThisWeek).toBe(1);

    await db().query("update atomic_notes set supersession_status = 'superseded' where id = $1", [
      replaced
    ]);
    const shape = await read();
    const nodes = byId(shape);
    const a1 = nodes.get(topic.a1)!;
    const root = nodes.get(topic.root)!;
    // The superseded note is still a placement (an item) and no longer a note, nor a new one.
    expect(a1.items - before.get(topic.a1)!.items).toBe(2);
    expect(a1.directNotes).toBe(before.get(topic.a1)!.directNotes);
    expect(a1.newThisWeek - before.get(topic.a1)!.newThisWeek).toBe(1);
    expect(a1.newNotesThisWeek).toBe(before.get(topic.a1)!.newNotesThisWeek);
    expect(root.items - root.notes).toBe(2);
    expect(root.newThisWeek - root.newNotesThisWeek).toBe(1);
    // Subtree sums, as the items: a parent's notes are its own and its children's.
    for (const node of shape.nodes) {
      const children = shape.nodes.filter((child) => child.parentId === node.id);
      expect(node.notes).toBe(
        node.directNotes + children.reduce((sum, child) => sum + child.notes, 0)
      );
      expect(node.newNotesThisWeek).toBeLessThanOrEqual(node.newThisWeek);
      expect(node.notes).toBeLessThanOrEqual(node.items);
    }
    expect(shape.summary.notes).toBe(root.notes);
    expect(shape.summary.items).toBe(root.items);

    // The note placed twice (primary in B, secondary in A) is one note, in B: the count is the
    // current notes with a rank-0 placement, never every placement of a note.
    const counted = (
      await db().query<{ primary: number; every: number }>(
        `select (count(*) filter (where p.rank = 0))::int as primary, count(*)::int as every
           from topic_placements p join atomic_notes n on n.id = p.note_id
          where p.tree_id = $1 and p.item_kind = 'note' and ${currentNoteSql("n")}`,
        [treeId]
      )
    ).rows[0]!;
    expect(counted.every).toBeGreaterThan(counted.primary);
    expect(root.notes).toBe(counted.primary);

    // Home's digest counts the same notes: the whole tree, each top-level topic and this week's.
    const home = await createHomeDigestRepository(db()).digest({
      since: ago(topicReadDefaults.recentDays * dayMs),
      now
    });
    expect(home.shape.notes).toBe(root.notes);
    for (const area of home.shape.roots) expect(nodes.get(area.id)!.notes).toBe(area.notes);
    expect(home.shape.arrivalsThisWeek).toBe(root.newNotesThisWeek);
    // `topics.history` (the Map's sparkline and "7 dias") counts those new notes too.
    expect([...(await history()).values()].reduce((sum, n) => sum + n, 0)).toBe(
      root.newNotesThisWeek
    );

    // The notes read reaches the placements and the notes through an index when scans are discouraged.
    const client = await db().connect();
    try {
      await client.query("begin");
      await client.query("set local enable_seqscan = off");
      const plan = await client.query<{ "QUERY PLAN": Array<{ Plan: PlanNode }> }>(
        `explain (format json) ${topicReadSql.notePlacements}`,
        [treeId, Object.values(topic)]
      );
      expect(
        sequentialScans(plan.rows[0]!["QUERY PLAN"][0]!.Plan).filter((relation) =>
          ["topic_placements", "atomic_notes"].includes(relation)
        )
      ).toEqual([]);
      await client.query("rollback");
    } finally {
      client.release();
    }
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
