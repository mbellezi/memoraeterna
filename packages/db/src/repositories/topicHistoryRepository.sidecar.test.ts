import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { TopicShapeSchema, topicReadLimits } from "@app/domain";
import { itemKey, placementRecord, topicRecord } from "@app/domain/topic-tree";
import type { PlacementRecord, StructureEvent } from "@app/domain/topic-tree";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { closePgPool, createPgPool, type PgPool } from "../client.js";
import { runMigrations } from "../migrations.js";
import { PostgresSidecarManager, resolvePostgresSidecarPaths } from "../sidecar/index.js";
import {
  TopicHistoryError,
  createTopicHistoryRepository,
  type TopicHistoryRepository
} from "./topicHistoryRepository.js";
import { createTopicReadRepository } from "./topicReadRepository.js";
import { createTopicTreeRepository, type ApplyChangeSetInput } from "./topicTreeRepository.js";

// `topics.history` on a real PostgreSQL (F5 T134, D20, gate U2): per topic and day, the new items
// the topic holds now (`topicNewItemsSql`): notes that arrived in the library that day and that
// the tree places there now, whichever change-set placed or moved them.
const workspace = resolve(import.meta.dirname, "../../../..");
const migrationsFolder = join(workspace, "packages/db/drizzle");
const sidecar = resolvePostgresSidecarPaths({ cwd: workspace, env: process.env });
const sidecarInstalled = existsSync(join(sidecar.binDir, "postgres"));

/** Noon UTC on 2026-11-11: every test day below is counted back from it. */
const now = new Date("2026-11-11T12:00:00.000Z");
const at = (day: string, time = "10:00:00") => new Date(`${day}T${time}.000Z`);

describe.skipIf(!sidecarInstalled)("topic history on a real database", () => {
  let workDir = "";
  let manager: PostgresSidecarManager;
  let pool: PgPool;
  let history: TopicHistoryRepository;
  let treeId = "";
  let generation = 0;
  const rootId = randomUUID();
  /** Six levels below the root (depths 1 to 6); the bulk of the topics hangs from the last. */
  const chain = Array.from({ length: 6 }, () => randomUUID());
  const bulk = Array.from({ length: topicReadLimits.shapeNodesMax + 100 }, () => randomUUID());

  const topic = {
    a: randomUUID(),
    b: randomUUID(),
    quiet: randomUUID(),
    unknown: randomUUID(),
    // The gate scenario: `parent` holds what waits for the gate; `moved` receives a human move
    // from `sibling`.
    parent: randomUUID(),
    sibling: randomUUID(),
    moved: randomUUID()
  };
  /** The scenario's topics, at depth 7 beside the bulk (`unknown` is no topic). */
  const scenario = [topic.a, topic.b, topic.quiet, topic.parent, topic.sibling, topic.moved];

  let sourceId = "";
  let chunkId = "";
  /** A current note that arrived in the library at `createdAt`. */
  async function note(createdAt: Date) {
    const id = randomUUID();
    await pool.query(
      `insert into atomic_notes (id, title, body_markdown, idea_statement, status, supersession_status,
         ownership, created_from_source_item_id, owning_source_item_id, evidence_chunk_id,
         generation_provider, generation_model, generation_runtime, generation_prompt_version,
         generation_key, language, created_at, updated_at)
       values ($1, 'A note', 'Body.', 'Idea.', 'active', 'current', 'source', $2, $2, $3, 'seed',
               'seed', 'local', 'seed', $1::uuid::text, 'en', $4, $4)`,
      [id, sourceId, chunkId, createdAt]
    );
    return id;
  }

  /** One change-set through the engine's writer. */
  async function apply(input: Omit<ApplyChangeSetInput, "treeId" | "expectedGeneration">) {
    const result = await createTopicTreeRepository(pool).applyChangeSet({
      treeId,
      expectedGeneration: generation,
      ...input
    });
    expect(["applied", "pending"]).toContain(result.kind);
    if (result.kind === "applied" || result.kind === "pending") generation = result.generation;
  }
  const place = (noteId: string, record: PlacementRecord): StructureEvent => ({
    op: "item.place",
    item: itemKey("note", noteId),
    topicId: record.topicId,
    before: null,
    after: record
  });
  const move = (
    noteId: string,
    before: PlacementRecord,
    after: PlacementRecord
  ): StructureEvent => ({
    op: "item.move",
    item: itemKey("note", noteId),
    topicId: after.topicId,
    before,
    after
  });
  /** New notes, made at `createdAt`, placed at rank 0 in `topicId` by one change-set. */
  async function placed(
    topicId: string,
    createdAt: Date[],
    origin: "place" | "human" | "rebalance" = "place"
  ) {
    const ids: string[] = [];
    for (const time of createdAt) ids.push(await note(time));
    await apply({
      origin,
      titleKey: "topics.changeSets.place",
      events: ids.map((id) => place(id, placementRecord(topicId)))
    });
    return ids;
  }
  const counts = (series: { daily: { arrivals: number }[] } | undefined) =>
    series?.daily.map((entry) => entry.arrivals);

  beforeAll(async () => {
    workDir = await mkdtemp(join(tmpdir(), "memora-topic-history-"));
    let connection: Awaited<ReturnType<PostgresSidecarManager["start"]>> | undefined;
    for (let attempt = 1; !connection; attempt += 1) {
      manager = new PostgresSidecarManager({
        binDir: sidecar.binDir,
        dataDir: join(workDir, `data-${attempt}`),
        database: "memora_topic_history_test",
        user: "memora_topic_history_test",
        password: `topic-history-${randomUUID()}`,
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
    await runMigrations(pool, migrationsFolder);
    history = createTopicHistoryRepository(pool);
    const tree = await createTopicTreeRepository(pool).createTree({
      id: randomUUID(),
      rootId,
      spaceKey: "test:history:256",
      embeddingProvider: "test",
      embeddingModel: "test",
      embeddingRuntime: "none",
      dimensions: 256,
      config: {},
      configHash: "test",
      seed: 1
    });
    treeId = tree.id;
    // A tree of 2,107 topics whose deepest 2,100 are at depth 7: more than a read can list.
    const built = await createTopicTreeRepository(pool).bootstrapSnapshot({
      treeId,
      expectedGeneration: tree.generation,
      titleKey: "topics.changeSets.build",
      topics: [
        ...chain.map((id, index) =>
          topicRecord(id, index === 0 ? rootId : chain[index - 1]!, { role: "topic" })
        ),
        ...bulk.map((id, index) => topicRecord(id, chain[5]!, { role: "topic", position: index })),
        ...scenario.map((id, index) =>
          topicRecord(id, chain[5]!, { role: "topic", position: bulk.length + index })
        )
      ],
      placements: []
    });
    expect(built.kind).toBe("applied");
    generation = built.kind === "applied" ? built.generation : tree.generation;

    sourceId = randomUUID();
    chunkId = randomUUID();
    const documentId = randomUUID();
    await pool.query(
      `insert into source_items (id, type, title, language, content_hash, created_at, updated_at)
       values ($1, 'Book', 'A book', 'en', $2, $3, $3)`,
      [sourceId, `content-${sourceId}`, at("2026-10-01")]
    );
    await pool.query(
      `insert into documents (id, source_item_id, title, canonical_markdown, content_hash)
       values ($1, $2, 'Doc', 'seed', $3)`,
      [documentId, sourceId, `doc-${documentId}`]
    );
    await pool.query(
      `insert into chunks (id, document_id, source_item_id, chunk_index, content, content_hash)
       values ($1, $2, $3, 0, 'A passage.', $4)`,
      [chunkId, documentId, sourceId, `hash-${chunkId}`]
    );

    // Topic A: two notes of today in one change-set, one of 11-08 placed by a person, and one of
    // 11-09 that a rebalance placed (an engine step counts like any other).
    await placed(topic.a, [at("2026-11-11", "09:00:00"), at("2026-11-11", "09:30:00")]);
    await placed(topic.a, [at("2026-11-08")], "human");
    await placed(topic.a, [at("2026-11-09")], "rebalance");
    // The gate: two notes of 11-10 wait in `parent`; the gate sends one to A and settles the other
    // where it waited. Each counts where it lives now, on the day it arrived.
    const parked = placementRecord(topic.parent, { needsGate: true });
    const accepted = await note(at("2026-11-10", "07:00:00"));
    const refused = await note(at("2026-11-10", "07:00:00"));
    await apply({
      origin: "place",
      titleKey: "topics.changeSets.place",
      events: [place(accepted, parked), place(refused, parked)]
    });
    await apply({
      origin: "gate",
      titleKey: "topics.changeSets.gate",
      events: [
        move(accepted, parked, placementRecord(topic.a)),
        move(refused, parked, placementRecord(topic.parent))
      ]
    });
    // A person moves a note of 11-10 from `sibling` to `moved`.
    const [wanderer] = await placed(topic.sibling, [at("2026-11-10")]);
    await apply({
      origin: "human",
      titleKey: "topics.changeSets.move",
      events: [move(wanderer!, placementRecord(topic.sibling), placementRecord(topic.moved))]
    });
    // What does not count, all on days inside the window: a proposal that waits, a note placed
    // and taken out again, and a secondary placement of an old note.
    const proposed = await note(at("2026-11-09"));
    await apply({
      origin: "place",
      titleKey: "topics.changeSets.place",
      status: "pending_review",
      events: [place(proposed, placementRecord(topic.a))]
    });
    const [gone] = await placed(topic.a, [at("2026-11-09")]);
    await apply({
      origin: "place",
      titleKey: "topics.changeSets.place",
      events: [
        {
          op: "item.unplace",
          item: itemKey("note", gone!),
          topicId: topic.a,
          before: placementRecord(topic.a),
          after: null
        }
      ]
    });
    const [held] = await placed(topic.sibling, [at("2026-10-01")]);
    await apply({
      origin: "place",
      titleKey: "topics.changeSets.place",
      events: [place(held!, placementRecord(topic.a, { rank: 1 }))]
    });
    // An old note: outside a 7-day window, inside a 30-day one.
    await placed(topic.a, [at("2026-10-20")]);

    // Topic B: the day boundaries. In UTC these are 11-09 (23:30) and 11-10 (00:30); in São Paulo
    // (UTC-3 in November) both are on 11-09. The first instant of the oldest day of a 3-day window
    // counts; the instant before does not.
    await placed(topic.b, [
      at("2026-11-09", "23:30:00"),
      at("2026-11-10", "00:30:00"),
      at("2026-11-09", "00:00:00"),
      at("2026-11-08", "23:59:59")
    ]);
  }, 120_000);

  afterAll(async () => {
    if (pool) await closePgPool(pool).catch(() => undefined);
    await manager?.stop().catch(() => undefined);
    if (workDir) await rm(workDir, { recursive: true, force: true });
  });

  it("counts the new items a topic holds per day of their arrival, oldest day first", async () => {
    const [a] = await history.readHistory(
      { topicIds: [topic.a], days: 7 },
      { now, timeZone: "UTC" }
    );
    expect(a!.topicId).toBe(topic.a);
    expect(a!.daily.map((entry) => entry.day)).toEqual([
      "2026-11-05",
      "2026-11-06",
      "2026-11-07",
      "2026-11-08",
      "2026-11-09",
      "2026-11-10",
      "2026-11-11"
    ]);
    // 11-08 the person's 1; 11-09 the rebalance's 1 (the proposal, the note taken out and the
    // secondary placement are that day too, and do not count); 11-10 the note the gate sent here
    // 1; 11-11 two.
    expect(counts(a)).toEqual([0, 0, 0, 1, 1, 1, 2]);
  });

  it("counts a gated or moved item where it lives now, on the day it arrived", async () => {
    const series = await history.readHistory(
      { topicIds: [topic.a, topic.parent, topic.moved, topic.sibling], days: 2 },
      { now, timeZone: "UTC" }
    );
    // A holds the accepted note of 11-10; the topic it waited in holds only the refused one.
    expect(counts(series[0])).toEqual([1, 2]);
    expect(counts(series[1])).toEqual([1, 0]);
    // A human move: the note counts in the topic it went to, and no longer where it was.
    expect(counts(series[2])).toEqual([1, 0]);
    expect(counts(series[3])).toEqual([0, 0]);
  });

  it("does not count a pending change-set whose time is inside the window", async () => {
    const withPending = await pool.query(
      `select count(*)::int as n from topic_structure_events e
         join topic_change_sets cs on cs.id = e.change_set_id
        where cs.status = 'pending_review' and e.topic_id = $1`,
      [topic.a]
    );
    expect(withPending.rows[0].n).toBe(1);
    const [a] = await history.readHistory(
      { topicIds: [topic.a], days: 3 },
      { now, timeZone: "UTC" }
    );
    expect(counts(a)).toEqual([1, 1, 2]);
  });

  it("holds the window to its days and keeps older arrivals for a longer one", async () => {
    const [short] = await history.readHistory(
      { topicIds: [topic.a], days: 1 },
      { now, timeZone: "UTC" }
    );
    expect(counts(short)).toEqual([2]);
    const [long] = await history.readHistory(
      { topicIds: [topic.a], days: 30 },
      { now, timeZone: "UTC" }
    );
    expect(long!.daily).toHaveLength(30);
    expect(long!.daily.at(-1)).toEqual({ day: "2026-11-11", arrivals: 2 });
    expect(long!.daily.find((entry) => entry.day === "2026-10-20")?.arrivals).toBe(1);
    expect(long!.daily.reduce((sum, entry) => sum + entry.arrivals, 0)).toBe(6);
    const [max] = await history.readHistory(
      { topicIds: [topic.a], days: topicReadLimits.historyDaysMax },
      { now, timeZone: "UTC" }
    );
    expect(max!.daily).toHaveLength(90);
  });

  it("cuts the days where the person's day starts", async () => {
    const [utc] = await history.readHistory(
      { topicIds: [topic.b], days: 3 },
      { now, timeZone: "UTC" }
    );
    // 11-08 23:59:59 is before the window; 11-09 has 00:00:00 and 23:30; 11-10 has 00:30.
    expect(utc!.daily.map((entry) => entry.day)).toEqual([
      "2026-11-09",
      "2026-11-10",
      "2026-11-11"
    ]);
    expect(counts(utc)).toEqual([2, 1, 0]);
    // In São Paulo (UTC-3) the window opens at 03:00 UTC on 11-09: the 00:00 instant is before it
    // and the two late ones are on 11-09 (20:30 and 21:30 local).
    const [local] = await history.readHistory(
      { topicIds: [topic.b], days: 3 },
      { now, timeZone: "America/Sao_Paulo" }
    );
    expect(local!.daily.map((entry) => entry.day)).toEqual([
      "2026-11-09",
      "2026-11-10",
      "2026-11-11"
    ]);
    expect(counts(local)).toEqual([2, 0, 0]);
  });

  it("answers every requested topic once, in the order asked, with zeros for a quiet one", async () => {
    const series = await history.readHistory(
      { topicIds: [topic.quiet, topic.a, topic.unknown, topic.quiet, topic.b], days: 2 },
      { now, timeZone: "UTC" }
    );
    expect(series.map((entry) => entry.topicId)).toEqual([
      topic.quiet,
      topic.a,
      topic.unknown,
      topic.b
    ]);
    expect(counts(series[0])).toEqual([0, 0]);
    expect(counts(series[1])).toEqual([1, 2]);
    expect(counts(series[2])).toEqual([0, 0]);
    expect(counts(series[3])).toEqual([1, 0]);
    expect(await history.readHistory({ topicIds: [], days: 7 }, { now })).toEqual([]);
  });

  it("takes 200 topics and 90 days and refuses more", async () => {
    const ids = Array.from({ length: topicReadLimits.historyTopicsMax }, () => randomUUID());
    const series = await history.readHistory({ topicIds: ids, days: 90 }, { now, timeZone: "UTC" });
    expect(series).toHaveLength(200);
    await expect(
      history.readHistory({ topicIds: [...ids, randomUUID()], days: 7 })
    ).rejects.toThrow(TopicHistoryError);
    for (const days of [0, 91, 1.5, Number.NaN]) {
      await expect(history.readHistory({ topicIds: [topic.a], days })).rejects.toThrow(
        TopicHistoryError
      );
    }
  });

  describe("the Shape read at depth 7", () => {
    const shape = (input: { depth: number; nodeLimit: number; rootId?: string | null }) =>
      createTopicReadRepository(pool).readShape({ rootId: null, ...input }, { now });

    it("lists no more than the node limit of a depth-7 tree and says it cut the rest", async () => {
      const read = await shape({ depth: 7, nodeLimit: topicReadLimits.shapeNodesMax });
      expect(read!.nodes).toHaveLength(topicReadLimits.shapeNodesMax);
      expect(read!.truncated).toBe(true);
      expect(read!.summary.topics).toBe(chain.length + bulk.length + scenario.length);
      // The cells come level by level: every level down to 7 is reached before the cut.
      expect(Math.max(...read!.nodes.map((node) => node.depth))).toBe(7);
      expect(read!.nodes.filter((node) => node.depth < 7)).toHaveLength(chain.length + 1);
      expect(TopicShapeSchema.safeParse(read).success).toBe(true);
    });

    it("cuts by depth with the same flag and reaches the last level only at depth 7", async () => {
      const six = await shape({ depth: 6, nodeLimit: topicReadLimits.shapeNodesMax });
      expect(six!.nodes).toHaveLength(chain.length + 1);
      expect(six!.truncated).toBe(true);
      const seven = await shape({ depth: 7, nodeLimit: 10 });
      expect(seven!.nodes).toHaveLength(10);
      expect(seven!.truncated).toBe(true);
      // A branch counts depth from its own root: the last chain topic holds the leaves at depth 1.
      const branch = await shape({ depth: 1, nodeLimit: 50, rootId: chain[5]! });
      expect(branch!.nodes).toHaveLength(50);
      expect(branch!.nodes[0]).toMatchObject({ id: chain[5], parentId: null, depth: 0 });
    });
  });
});
