import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { itemKey, placementRecord, topicRecord } from "@app/domain/topic-tree";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { closePgPool, createPgPool, type PgPool } from "../client.js";
import { runMigrations } from "../migrations.js";
import { PostgresSidecarManager, resolvePostgresSidecarPaths } from "../sidecar/index.js";
import {
  createRelationBranchRepository,
  type RelationBranchRequest
} from "./relationBranchRepository.js";
import {
  createRelationLibraryRepository,
  relationLibraryTopics,
  type RelationLibraryRead,
  type RelationLibraryRequest
} from "./relationLibraryRepository.js";
import { createTopicHueRepository } from "./topicHueRepository.js";
import { createTopicTreeRepository } from "./topicTreeRepository.js";

// `relations.library` on a real PostgreSQL (F7, Map › Grafo's whole-library views): every current
// note with its primary topic, the live topics with depth, area, hue and subtree counts, the shown
// relations under the predicates of `relations.branch` (parity with a branch's edges), the note and
// relation limits with the totals and the truncation flag, and no answer without an active tree.
const workspace = resolve(import.meta.dirname, "../../../..");
const migrationsFolder = join(workspace, "packages/db/drizzle");
const sidecar = resolvePostgresSidecarPaths({ cwd: workspace, env: process.env });
const sidecarInstalled = existsSync(join(sidecar.binDir, "postgres"));

describe("relationLibraryTopics", () => {
  const row = (id: string, parentId: string | null, title: string | null, role = "topic") => ({
    id,
    parentId,
    title,
    role
  });

  it("lists the root's descendants by depth, title and ID, with area, hue and subtree counts", () => {
    const topics = relationLibraryTopics(
      [
        row("deep", "b2", "Deep"),
        row("root", null, null, "root"),
        row("b", "root", "Beta"),
        row("a", "root", "Alpha"),
        row("b2", "b", null),
        row("b1", "b", "Gamma"),
        // Its parent is not live: no path from the root reaches it.
        row("lost", "gone", "Lost")
      ],
      new Map([
        ["a", 0],
        ["b", 1],
        ["b1", 2],
        ["b2", 3],
        ["deep", 4]
      ]),
      new Map([
        ["deep", 2],
        ["b2", 1],
        ["b", 1],
        ["a", 5],
        ["lost", 9],
        ["root", 7]
      ])
    );
    expect(topics.map((topic) => topic.id)).toEqual(["a", "b", "b2", "b1", "deep"]);
    expect(topics).toContainEqual({
      id: "deep",
      parentId: "b2",
      depth: 3,
      title: "Deep",
      hue: 4,
      areaId: "b",
      notes: 2
    });
    expect(Object.fromEntries(topics.map((topic) => [topic.id, topic.notes]))).toEqual({
      a: 5,
      b: 4,
      b1: 0,
      b2: 3,
      deep: 2
    });
    expect(topics.find((topic) => topic.id === "b")).toMatchObject({ parentId: null, depth: 1 });
    expect(topics.find((topic) => topic.id === "b2")!.title).toBe("");
  });

  it("lists nothing for a tree without a live root", () => {
    expect(relationLibraryTopics([row("a", "root", "Alpha")], new Map(), new Map())).toEqual([]);
  });
});

describe.skipIf(!sidecarInstalled)("relations.library on a real database", () => {
  let workDir = "";
  let manager: PostgresSidecarManager;
  let pool: PgPool;
  let library: ReturnType<typeof createRelationLibraryRepository>;
  let branch: ReturnType<typeof createRelationBranchRepository>;
  let beforeTree: RelationLibraryRead | null | undefined;

  const rootId = randomUUID();
  const topic = {
    a: randomUUID(),
    a1: randomUUID(),
    a2: randomUUID(),
    a1x: randomUUID(),
    b: randomUUID(),
    b1: randomUUID(),
    old: randomUUID()
  };
  const src = { s1: randomUUID(), s2: randomUUID(), s1a: randomUUID() };
  const chunkOf = { [src.s1]: randomUUID(), [src.s2]: randomUUID() };
  const keys = ["n1", "n2", "n3", "n4", "n5", "n6", "n7", "n8", "n9", "m1", "m2", "u1", "r1", "x1"];
  type Key = (typeof keys)[number];
  const n = Object.fromEntries(keys.map((key) => [key, randomUUID()])) as Record<Key, string>;
  const relationIds = new Map<string, string>();

  async function note(
    key: Key,
    source: string,
    minute: number,
    state: "current" | "superseded" | "archived" = "current"
  ): Promise<void> {
    await pool.query(
      `insert into atomic_notes (id, title, body_markdown, idea_statement, status,
         supersession_status, ownership, created_from_source_item_id, owning_source_item_id,
         evidence_chunk_id, generation_provider, generation_model, generation_runtime,
         generation_prompt_version, generation_key, language, created_at)
       values ($1::uuid, $2, 'Body.', $2, $3, $4, 'source', $5, $5, $6, 'seed', 'seed',
         'local', 'seed', $1::uuid::text, 'en', timestamptz '2026-11-01 10:00:00+00' + make_interval(mins => $7))`,
      [
        n[key],
        key.toUpperCase(),
        state === "archived" ? "archived" : "active",
        state === "superseded" ? "superseded" : "current",
        source,
        chunkOf[source],
        minute
      ]
    );
  }

  type Kind = "applied" | "kept" | "keptSuggestion" | "suggested" | "withdrawn" | "removed";
  async function relate(
    x: Key,
    y: Key,
    probability: number,
    kind: Kind = "applied",
    type: "same_as" | "contradicts" = "same_as"
  ): Promise<void> {
    const [lo, hi] = n[x] < n[y] ? [n[x], n[y]] : [n[y], n[x]];
    const row = await pool.query<{ id: string }>(
      `insert into atomic_note_relations (source_atomic_note_id, target_atomic_note_id, relation_type,
         direction, band, probability, final_score, explanation, status, vetoed_at, veto_source, matching_model)
       values ($1, $2, $3, 'symmetric', $4, $5::float8, $5::float8, 'Why.', $6, $7, $8, 'seed') returning id`,
      [
        lo,
        hi,
        type,
        kind === "suggested" || kind === "keptSuggestion" ? "suggest" : "apply",
        probability,
        kind === "removed"
          ? "rejected"
          : kind === "kept" || kind === "keptSuggestion"
            ? "accepted"
            : "pending_review",
        kind === "withdrawn" ? new Date() : null,
        kind === "withdrawn" ? "explainer" : null
      ]
    );
    relationIds.set([x, y].sort().join("-"), row.rows[0]!.id);
  }

  /** A directed relation of the decider (shown with its direction) or of the typer (never shown). */
  async function relateDirected(
    x: Key,
    y: Key,
    probability: number,
    type: "supports" | "extends",
    source: "decider" | "typer"
  ): Promise<void> {
    const [lo, hi] = n[x] < n[y] ? [n[x], n[y]] : [n[y], n[x]];
    const row = await pool.query<{ id: string }>(
      `insert into atomic_note_relations (source_atomic_note_id, target_atomic_note_id, relation_type,
         direction, direction_source, band, probability, final_score, explanation, status, matching_model)
       values ($1, $2, $3, 'hi_to_lo', $4, 'apply', $5::float8, $5::float8, 'Why.', 'pending_review', 'seed')
       returning id`,
      [lo, hi, type, source, probability]
    );
    relationIds.set([x, y].sort().join("-"), row.rows[0]!.id);
  }

  beforeAll(async () => {
    workDir = await mkdtemp(join(tmpdir(), "memora-relation-library-"));
    let connection: Awaited<ReturnType<PostgresSidecarManager["start"]>> | undefined;
    for (let attempt = 1; !connection; attempt += 1) {
      manager = new PostgresSidecarManager({
        binDir: sidecar.binDir,
        dataDir: join(workDir, `data-${attempt}`),
        database: "memora_relation_library_test",
        user: "memora_relation_library_test",
        password: `relation-library-${randomUUID()}`,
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
    library = createRelationLibraryRepository(pool);
    branch = createRelationBranchRepository(pool);
    // An empty library has no active tree yet.
    beforeTree = await library.read({ noteLimit: 10, relationLimit: 10 });

    await pool.query(
      `insert into source_items (id, type, title, language, content_hash)
       values ($1, 'Book', 'Sleep', 'en', 'content-s1'), ($2, 'Book', 'Other', 'en', 'content-s2')`,
      [src.s1, src.s2]
    );
    // A sub-source of s1: a note made from it names it, not its container.
    await pool.query(
      `insert into source_items (id, type, title, language, content_hash, parent_source_item_id)
       values ($1, 'Book', 'Naps', 'en', 'content-s1a', $2)`,
      [src.s1a, src.s1]
    );
    for (const [index, source] of [src.s1, src.s2].entries()) {
      const doc = randomUUID();
      await pool.query(
        `insert into documents (id, source_item_id, title, canonical_markdown, content_hash)
         values ($1, $2, 'Doc', 'seed', $3)`,
        [doc, source, `doc-${index}`]
      );
      await pool.query(
        `insert into chunks (id, document_id, source_item_id, chunk_index, content, content_hash)
         values ($1, $2, $3, 0, 'Naps restore focus.', $4)`,
        [chunkOf[source], doc, source, `hash-${index}`]
      );
    }
    // Created minutes give the recency order: a higher number is newer.
    await note("n1", src.s1, 1);
    await note("n2", src.s1, 2);
    await note("n3", src.s1, 3);
    await note("n4", src.s2, 4);
    await note("n5", src.s1, 5);
    await note("n6", src.s2, 6);
    await note("n7", src.s2, 7);
    await note("n8", src.s2, 8);
    await note("n9", src.s2, 9, "superseded");
    await note("m1", src.s1, 10);
    await note("m2", src.s2, 11);
    await note("u1", src.s1, 12);
    await note("r1", src.s1, 13);
    await note("x1", src.s2, 14, "archived");

    const trees = createTopicTreeRepository(pool);
    const tree = await trees.createTree({
      id: randomUUID(),
      rootId,
      spaceKey: "test:library:256",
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
    const place = (key: Key, topicId: string) => ({
      item: itemKey("note", n[key]),
      placement: placementRecord(topicId)
    });
    // Root -> A (Alpha area: A1 Zeta -> A1x Deep; A2 Eta), B (Beta area: B1 Gamma); Old retires to A.
    await trees.bootstrapSnapshot({
      treeId: tree.id,
      expectedGeneration: tree.generation,
      titleKey: "topics.changeSets.build",
      topics: [
        named(topic.a, rootId, "Alpha area"),
        named(topic.a1, topic.a, "Zeta"),
        named(topic.a2, topic.a, "Eta"),
        named(topic.a1x, topic.a1, "Deep"),
        named(topic.b, rootId, "Beta area"),
        named(topic.b1, topic.b, "Gamma"),
        named(topic.old, rootId, "Old")
      ],
      placements: [
        place("n1", topic.a1),
        place("n2", topic.a1),
        place("n3", topic.a1),
        place("n4", topic.a1),
        place("n9", topic.a1),
        place("n5", topic.a2),
        place("n6", topic.a2),
        place("n7", topic.a1x),
        place("n8", topic.a),
        place("m1", topic.b1),
        place("m2", topic.b1),
        place("x1", topic.b1),
        // r1 waits in Unsorted: its primary placement is on the root. u1 is not placed at all.
        place("r1", rootId),
        // A secondary placement never moves a note or counts it twice.
        { item: itemKey("note", n.m2), placement: placementRecord(topic.a2, { rank: 1 }) }
      ]
    });
    await pool.query("update topics set retired_at = now(), redirect_to = $2 where id = $1", [
      topic.old,
      topic.a
    ]);

    await relate("n1", "n2", 0.95);
    // A suggestion the owner kept keeps its band: it is a connection now, not a suggestion.
    await relate("n1", "n3", 0.9, "keptSuggestion");
    await relate("n1", "n4", 0.85, "applied", "contradicts");
    await relate("n2", "n3", 0.8);
    await relate("n1", "n5", 0.75);
    await relate("n5", "n6", 0.7);
    await relate("n1", "n7", 0.65);
    await relate("n6", "n8", 0.6);
    await relate("n3", "n4", 0.55, "suggested");
    // Never shown: withdrawn, removed, an earlier version and an archived note as an endpoint.
    await relate("n2", "n4", 0.99, "withdrawn");
    await relate("n6", "n7", 0.98, "removed");
    await relate("n1", "n9", 0.97);
    await relate("n1", "x1", 0.96);
    // Across the areas, to Unsorted and to a note the tree has not placed.
    await relate("n1", "m1", 0.5);
    await relate("n2", "m1", 0.45);
    await relate("n5", "m2", 0.4, "suggested");
    await relate("n1", "u1", 0.35);
    await relate("n1", "r1", 0.3);
    // Directions: the decider's is shown; the typer's guess on a directed type reads as unknown.
    await relateDirected("n2", "n5", 0.2, "supports", "decider");
    await relateDirected("n3", "n6", 0.15, "extends", "typer");
  }, 180_000);

  afterAll(async () => {
    if (pool) await closePgPool(pool).catch(() => undefined);
    await manager?.stop().catch(() => undefined);
    if (workDir) await rm(workDir, { recursive: true, force: true });
  });

  const request = (overrides: Partial<RelationLibraryRequest> = {}): RelationLibraryRequest => ({
    noteLimit: 6000,
    relationLimit: 24000,
    ...overrides
  });
  const keyOf = (id: string) => Object.entries(n).find(([, value]) => value === id)?.[0];
  const noteKeys = (read: RelationLibraryRead | null) => read!.notes.map((item) => keyOf(item.id));
  const edgeKeys = (read: RelationLibraryRead | null) =>
    read!.edges.map((edge) => [keyOf(edge.a), keyOf(edge.b)].sort().join("-"));

  it("answers null while the library has no active tree", () => {
    expect(beforeTree).toBeNull();
  });

  it("reads every current note by degree in the whole library, then recency, with its topic", async () => {
    const read = await library.read(request());
    expect(noteKeys(read)).toEqual([
      "n1",
      "n5",
      "n3",
      "n2",
      "n6",
      "m1",
      "n4",
      "r1",
      "u1",
      "m2",
      "n8",
      "n7"
    ]);
    expect(read!.notes.map((item) => item.degree)).toEqual([8, 4, 4, 4, 3, 2, 2, 1, 1, 1, 1, 1]);
    const topicOf = Object.fromEntries(read!.notes.map((item) => [keyOf(item.id), item.topicId]));
    expect(topicOf).toEqual({
      n1: topic.a1,
      n2: topic.a1,
      n3: topic.a1,
      n4: topic.a1,
      n5: topic.a2,
      n6: topic.a2,
      n7: topic.a1x,
      n8: topic.a,
      m1: topic.b1,
      m2: topic.b1,
      // Neither a note the tree has not placed nor one waiting in Unsorted has a topic.
      u1: null,
      r1: null
    });
    expect(read!.notes.find((item) => item.id === n.n1)!.title).toBe("N1");
    expect(read).toMatchObject({ noteTotal: 12, relationTotal: 16, truncated: false });
  });

  it("lists the live topics below the root with their parent, depth, area, hue and subtree notes", async () => {
    const read = await library.read(request());
    expect(read!.topics.map((item) => item.id)).toEqual([
      topic.a,
      topic.b,
      topic.a2,
      topic.b1,
      topic.a1,
      topic.a1x
    ]);
    const byId = Object.fromEntries(read!.topics.map((item) => [item.id, item]));
    expect(byId[topic.a]).toMatchObject({
      parentId: null,
      depth: 1,
      title: "Alpha area",
      areaId: topic.a
    });
    expect(byId[topic.a1x]).toMatchObject({ parentId: topic.a1, depth: 3, areaId: topic.a });
    expect(byId[topic.b1]).toMatchObject({ parentId: topic.b, depth: 2, areaId: topic.b });
    // Current primary placements only: the earlier version, the archived note and m2's secondary
    // placement count nowhere.
    expect(Object.fromEntries(read!.topics.map((item) => [item.id, item.notes]))).toEqual({
      [topic.a]: 8,
      [topic.a1]: 5,
      [topic.a2]: 2,
      [topic.a1x]: 1,
      [topic.b]: 2,
      [topic.b1]: 2
    });
    // The hue every lens draws a topic in.
    const hues = await createTopicHueRepository(pool).readHues();
    expect(Object.fromEntries(read!.topics.map((item) => [item.id, item.hue]))).toEqual(
      Object.fromEntries(hues.map((hue) => [hue.topicId, hue.hue]))
    );
  });

  it("draws the shown relations strongest first, with the branch's direction, type, band and state", async () => {
    const read = await library.read(request());
    expect(edgeKeys(read)).toEqual([
      "n1-n2",
      "n1-n3",
      "n1-n4",
      "n2-n3",
      "n1-n5",
      "n5-n6",
      "n1-n7",
      "n6-n8",
      "n3-n4",
      "m1-n1",
      "m1-n2",
      "m2-n5",
      "n1-u1",
      "n1-r1",
      "n2-n5",
      "n3-n6"
    ]);
    const edge = (pair: string) => read!.edges.find((item) => item.id === relationIds.get(pair))!;
    expect(edge("n1-n3")).toMatchObject({ band: "suggest", suggested: false });
    expect(edge("n3-n4")).toMatchObject({ band: "suggest", suggested: true, type: "same_as" });
    expect(edge("n1-n4").type).toBe("contradicts");
    expect(edge("n2-n5")).toMatchObject({ type: "supports", direction: "hi_to_lo" });
    expect(edge("n3-n6")).toMatchObject({ type: "extends", direction: "unknown" });
    expect(edge("n1-n2")).toMatchObject({ direction: "symmetric", band: "apply" });
    // Stored endpoints: the lower ID first.
    for (const item of read!.edges) expect(item.a < item.b).toBe(true);
  });

  it("draws among a branch's notes exactly the edges the branch read draws", async () => {
    const read = await library.read(request());
    const scopes: RelationBranchRequest["scope"][] = [
      { topicId: topic.a },
      { topicId: topic.a1 },
      { topicId: topic.b },
      { topicId: rootId },
      { sourceId: src.s1 },
      { sourceId: src.s2 }
    ];
    for (const scope of scopes) {
      const own = await branch.read({
        scope,
        colourDepth: 1,
        noteLimit: 400,
        perTopicLimit: 80,
        relationLimit: 2000
      });
      const drawn = new Set(own!.nodes.map((node) => node.id));
      expect(read!.edges.filter((item) => drawn.has(item.a) && drawn.has(item.b))).toEqual(
        own!.edges
      );
      // The same primary topic for every note both reads hold; the root's own scope lists the root
      // as the topic of a note waiting in Unsorted, which the library leaves without one.
      const topicOf = new Map(read!.notes.map((item) => [item.id, item.topicId]));
      for (const node of own!.nodes)
        expect(topicOf.get(node.id)).toBe(node.topicId === rootId ? null : node.topicId);
    }
  });

  it("keeps the most connected notes and the strongest relations, and says it truncated", async () => {
    const few = await library.read(request({ noteLimit: 3 }));
    expect(noteKeys(few)).toEqual(["n1", "n5", "n3"]);
    expect(edgeKeys(few)).toEqual(["n1-n3", "n1-n5"]);
    // Degrees, totals and topic counts stay the whole library's.
    expect(few!.notes[0]!.degree).toBe(8);
    expect(few).toMatchObject({ noteTotal: 12, relationTotal: 16, truncated: true });
    expect(few!.topics.find((item) => item.id === topic.a)!.notes).toBe(8);

    const strongest = await library.read(request({ relationLimit: 2 }));
    expect(edgeKeys(strongest)).toEqual(["n1-n2", "n1-n3"]);
    expect(strongest!.notes).toHaveLength(12);
    expect(strongest!.truncated).toBe(true);

    expect((await library.read(request({ relationLimit: 15 })))!.truncated).toBe(true);
    const exact = await library.read(request({ noteLimit: 12, relationLimit: 16 }));
    expect(exact!.truncated).toBe(false);
    expect(exact!.edges).toHaveLength(16);
  });

  it("gives each note its creation instant in UTC and its own source, null once that is gone", async () => {
    // r1 is made from the sub-source s1a (its evidence there too, as the schema requires).
    const subDoc = randomUUID();
    const subChunk = randomUUID();
    await pool.query(
      `insert into documents (id, source_item_id, title, canonical_markdown, content_hash)
       values ($1, $2, 'Doc', 'seed', 'doc-s1a')`,
      [subDoc, src.s1a]
    );
    await pool.query(
      `insert into chunks (id, document_id, source_item_id, chunk_index, content, content_hash)
       values ($1, $2, $3, 0, 'Naps restore focus.', 'hash-s1a')`,
      [subChunk, subDoc, src.s1a]
    );
    await pool.query(
      `update atomic_notes set created_from_source_item_id = $2, evidence_chunk_id = $3 where id = $1`,
      [n.r1, src.s1a, subChunk]
    );
    // u1 names a source that is no longer there: a knowledge note's dangling ID, forced past the
    // evidence trigger (replica role) since no live path leaves one on a current note.
    const forced = await pool.connect();
    try {
      await forced.query(`set session_replication_role = replica`);
      await forced.query(
        `update atomic_notes set ownership = 'knowledge', owning_source_item_id = null,
           owning_chunk_id = null, created_from_source_item_id = $2 where id = $1`,
        [n.u1, randomUUID()]
      );
    } finally {
      await forced.query(`reset session_replication_role`);
      forced.release();
    }
    // A session in another zone reads the same UTC instants.
    const client = await pool.connect();
    await client.query(`set timezone = 'America/Sao_Paulo'`);
    // The repository releases what it took; this one connection is released here.
    const kept = new Proxy(client, {
      get: (target, key) => {
        if (key === "release") return () => undefined;
        const value = Reflect.get(target, key) as unknown;
        return typeof value === "function" ? value.bind(target) : value;
      }
    });
    const zoned = createRelationLibraryRepository({
      connect: async () => kept
    } as unknown as PgPool);
    try {
      const read = await zoned.read(request());
      const stored = await pool.query<{ id: string; createdAt: Date }>(
        `select id, created_at as "createdAt" from atomic_notes`
      );
      const createdAt = new Map(stored.rows.map((row) => [row.id, row.createdAt.toISOString()]));
      const byKey = Object.fromEntries(read!.notes.map((item) => [keyOf(item.id), item]));
      expect(byKey.n1).toMatchObject({ createdAt: "2026-11-01T10:01:00.000Z", sourceId: src.s1 });
      expect(byKey.n4).toMatchObject({ createdAt: "2026-11-01T10:04:00.000Z", sourceId: src.s2 });
      expect(byKey.r1).toMatchObject({ createdAt: "2026-11-01T10:13:00.000Z", sourceId: src.s1a });
      expect(byKey.u1).toMatchObject({ createdAt: "2026-11-01T10:12:00.000Z", sourceId: null });
      for (const item of read!.notes) expect(item.createdAt).toBe(createdAt.get(item.id));
      // The order and the totals do not move.
      expect(noteKeys(read)).toEqual(noteKeys(await library.read(request())));
      expect(read).toMatchObject({ noteTotal: 12, relationTotal: 16 });
    } finally {
      await client.query(`reset timezone`);
      client.release();
      // Back as seeded (a knowledge note never turns back into a source's, hence the replica role).
      const restore = await pool.connect();
      try {
        await restore.query(`set session_replication_role = replica`);
        await restore.query(
          `update atomic_notes set ownership = 'source', created_from_source_item_id = $3,
             owning_source_item_id = $3, evidence_chunk_id = $4, owning_chunk_id = $4
           where id in ($1, $2)`,
          [n.r1, n.u1, src.s1, chunkOf[src.s1]]
        );
      } finally {
        await restore.query(`reset session_replication_role`);
        restore.release();
      }
    }
  });

  it("explains its graph statement", async () => {
    const plan = await library.explain(request());
    expect((plan as Array<{ Plan: { "Node Type": string } }>)[0]!.Plan["Node Type"]).toEqual(
      expect.any(String)
    );
  });
});
