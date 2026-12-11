import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  closePgPool,
  createJobRepository,
  createLibraryResetRepository,
  createPgPool,
  createTopicNamingRepository,
  createTopicTreeLoadRepository,
  createTopicTreeRepository,
  debounceFromField,
  noteVectorStrategyPrefix,
  PostgresSidecarManager,
  resolvePostgresSidecarPaths,
  runMigrations,
  topicTreeRecordsDump,
  type JobRecord,
  type JsonObject,
  type PgPool,
  type PostgresSidecarConnection,
  type TopicLoadSpace
} from "@app/db";
import {
  buildLouvain,
  canonicalStateDump,
  checkTopicClusteringResult,
  gaussianClusters,
  getTopic,
  itemKey,
  membershipSketch,
  placementRecord,
  rowItemKey,
  shapeReport,
  statsDump,
  topicClusteringRowOrder,
  TopicClusteringRequestSchema,
  topicTreeConfigWith,
  walkTopics
} from "@app/domain/topic-tree";
import type {
  ItemKey,
  StructureEvent,
  TopicTreeConfig,
  TopicTreeState
} from "@app/domain/topic-tree";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { ProviderUnavailableError } from "@app/ai";

import { clusterTopics } from "../../workers/topic-clustering.worker.js";
import { detectCommunitiesLouvain } from "../../workers/topic-communities.js";
import { JobSupervisor } from "../job-supervisor.js";
import type { KnowledgeService } from "../knowledge-service.js";
import { createTopicTreeServices } from "./index.js";
import type { TopicTreeServices } from "./index.js";
import { TopicStructureJobs } from "./topic-build.js";
import type { ClusterTopics } from "./topic-build.js";
import { loadTopicTreeCache } from "./topic-cache.js";
import type { TopicTreeCache } from "./topic-cache.js";
import { topicJobTypes } from "./topic-jobs.js";
import { createStoredVectorSpaceResolver } from "./topic-space.js";
import type { SpaceResolution } from "./topic-space.js";
import { structuralConfigHash } from "./topic-tree-service.js";
import { TopicTriggers, immediateDebounce } from "./topic-triggers.js";

// Tests of a PostgreSQL sidecar: 0.1 to 0.5 s each alone (the start is in beforeAll, with its own limit);
// the default five seconds failed some under load 100, then cascaded; the file sets its limit.
vi.setConfig({ testTimeout: 30_000 });

/**
 * The structure jobs (T19) on the real schema and a throwaway PostgreSQL sidecar: the cold start
 * of a small and of a large library (equal to the in-process Louvain build over content-key rows),
 * chapter seeding, the follow-up jobs, REBALANCE, the audit, a structural configuration change
 * rebuilt with Hungarian mapping and undone exactly, a pinned subtree in a rebuild, a changed
 * embedding space, a trigger rebuild rejected because it would leave the tree worse, and a merged
 * topic named again. Clustering runs the worker's code in process (or a test's own partition).
 */
const workspaceRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../../..");
const sidecarPaths = resolvePostgresSidecarPaths({ cwd: workspaceRoot, env: process.env });
const sidecarAvailable = existsSync(join(sidecarPaths.binDir, "postgres"));

const dim = 256;
const seed = 20261014;
const space: TopicLoadSpace = {
  spaceKey: "topic-build-test-space",
  provider: "test",
  model: "synthetic-256",
  runtime: "none",
  dimensions: dim
};
/** Shape limits small enough for about a hundred notes to make a tree of depth 2-4. */
const baseConfig: TopicTreeConfig = topicTreeConfigWith({
  fanOut: { min: 2, max: 4, targetMin: 2, targetMax: 3, hardMax: 6, rootTarget: 3 },
  leaf: { min: 2, max: 6, target: 4, hardMax: 12, minForTargetFanOut: 2 },
  depth: { target: 3, cap: 5 },
  areas: { min: 2, max: 4, target: 3, minLevel2Topics: 4 },
  bootstrap: { singleTopicMaxItems: 10 },
  repair: { mergeMaxSize: 10, directItemsSplitAt: 4 },
  // Debounced jobs stay out of the way unless a test runs them on purpose.
  jobs: { debounceMs: 3_600_000, debounceCapMs: 7_200_000 }
});
/** The default first-topic minimum (12) with a single-topic build in process up to 12 notes. */
const earlyConfig: TopicTreeConfig = topicTreeConfigWith(
  { bootstrap: { singleTopicMaxItems: 12 } },
  baseConfig
);
/** A small-library configuration: a first topic from 6 notes, in process up to 12. */
const smallConfig: TopicTreeConfig = topicTreeConfigWith(
  { bootstrap: { minItems: 6, singleTopicMaxItems: 12 } },
  baseConfig
);
const quiet = { info: () => undefined, warn: () => undefined, error: () => undefined };
const sha = (text: string) => createHash("sha256").update(text).digest("hex");

/** Six subjects (one per source) of three clusters of six notes. */
const clusters = gaussianClusters({
  groups: 6,
  clustersPerGroup: 3,
  pointsPerCluster: 6,
  dim,
  groupSpread: 0.6,
  pointNoise: 0.35,
  seed: 20261015
});
const pointsPerGroup = 18;
const vectorOf = (row: number) => clusters.matrix.data.slice(row * dim, (row + 1) * dim);
const groupRows = (group: number, from = 0, to = pointsPerGroup) =>
  Array.from({ length: to - from }, (_, index) => group * pointsPerGroup + from + index);

/** The clustering worker's own code, run in process (no built worker host under vitest). */
const clusterInProcess: ClusterTopics = async (request) => {
  const parsed = TopicClusteringRequestSchema.parse(request);
  const result = clusterTopics(parsed);
  checkTopicClusteringResult(result, parsed);
  return result;
};

async function startSidecar(workDir: string) {
  for (let attempt = 1; ; attempt += 1) {
    const manager = new PostgresSidecarManager({
      binDir: sidecarPaths.binDir,
      dataDir: join(workDir, `database-${attempt}`),
      database: "memora_topic_build_test",
      user: "memora_topic_build_test",
      password: `topic-build-${randomUUID()}`,
      startupTimeoutMs: 30_000,
      shutdownTimeoutMs: 10_000
    });
    try {
      return { manager, connection: await manager.start() };
    } catch (error) {
      await manager.stop().catch(() => undefined);
      if (attempt >= 3) throw error;
    }
  }
}

/** The tree in content terms: each topic as its sorted note keys plus its children's forms. */
function notePartition(state: TopicTreeState, keyOf: (item: ItemKey) => ItemKey | null): string {
  const encode = (id: string): string => {
    const node = getTopic(state, id);
    const items = node.items
      .map(keyOf)
      .filter((key): key is ItemKey => key !== null)
      .sort();
    return `(${items.join(",")}|${node.children.map(encode).sort().join("")})`;
  };
  return encode(state.rootId);
}

describe.skipIf(!sidecarAvailable)("the topic structure jobs on the PostgreSQL sidecar", () => {
  let workDir = "";
  let manager: PostgresSidecarManager;
  let connection: PostgresSidecarConnection;
  let pool: PgPool;
  let services: TopicTreeServices;
  let supervisor: JobSupervisor;
  /**
   * The heavy lane, with the topic hooks wired as in the app: it runs imports (which fail for good
   * here: their payload names no run) and note embeddings (answered by `embedAnswer`).
   */
  let heavy: JobSupervisor;
  let embedAnswer: () => Promise<{ embedded: boolean; reason?: string }> = async () => ({
    embedded: false,
    reason: "unchanged"
  });
  let current: TopicTreeConfig = smallConfig;
  let spaceOverride: SpaceResolution | null = null;
  /** A clustering a test hands the builds instead of the worker's (null: the worker's). */
  let clusterOverride: ClusterTopics | null = null;
  /** Content hash (vector) of every inserted note. */
  const noteHash = new Map<string, string>();

  async function insertSource(
    title: string,
    options: { parent?: string; contentHash?: string } = {}
  ): Promise<string> {
    const id = randomUUID();
    await pool.query(
      `insert into source_items (id, type, title, content_hash, parent_source_item_id)
       values ($1, $2, $3, $4, $5)`,
      [
        id,
        options.parent ? "BookChapter" : "Book",
        title,
        options.contentHash ?? sha(`source-${title}`),
        options.parent ?? null
      ]
    );
    await pool.query(
      `insert into documents (id, source_item_id, title, canonical_markdown, content_hash)
       values ($1, $2, $3, 'seed', $4)`,
      [randomUUID(), id, title, sha(`document-${id}`)]
    );
    return id;
  }

  /** Notes of a source with stored vectors (`native-v2:<space>`). */
  async function insertNotes(
    sourceId: string,
    entries: readonly { hash: string; vector: ArrayLike<number> }[]
  ): Promise<string[]> {
    const ids: string[] = [];
    for (const entry of entries) {
      const id = randomUUID();
      const chunk = randomUUID();
      await pool.query(
        `insert into chunks (id, document_id, source_item_id, chunk_index, content, content_hash)
         select $1, d.id, $2, (select count(*) from chunks c where c.source_item_id = $2), 'Passage', $3
           from documents d where d.source_item_id = $2`,
        [chunk, sourceId, sha(`chunk-${chunk}`)]
      );
      await pool.query(
        `insert into atomic_notes (id, title, body_markdown, idea_statement, ownership,
           created_from_source_item_id, evidence_chunk_id, generation_provider, generation_model,
           generation_runtime, generation_prompt_version, generation_key)
         values ($1, 'Note', 'Body', 'Idea', 'source', $2, $3, 'test', 'test', 'test', 'test', $4)`,
        [id, sourceId, chunk, `key-${id}`]
      );
      await pool.query(
        `insert into embeddings_256 (target_type, target_id, provider, model, runtime, usage,
           strategy, content_hash, embedding)
         values ('atomic_note', $1, $2, $3, $4, 'matching', $5, $6, $7::vector)`,
        [
          id,
          space.provider,
          space.model,
          space.runtime,
          `${noteVectorStrategyPrefix}${space.spaceKey}`,
          entry.hash,
          `[${Array.from(entry.vector).join(",")}]`
        ]
      );
      noteHash.set(id, entry.hash);
      ids.push(id);
    }
    return ids;
  }

  const fixtureNotes = (rows: readonly number[]) =>
    rows.map((row) => ({ hash: sha(`note-${row}`), vector: vectorOf(row) }));

  /** A note close to fixture row `row` (a small deterministic perturbation, normalized). */
  function nearby(row: number, variant: number): { hash: string; vector: Float32Array } {
    const vector = vectorOf(row);
    vector[(row + variant * 7) % dim] = (vector[(row + variant * 7) % dim] as number) + 0.08;
    let norm = 0;
    for (const value of vector) norm += value * value;
    const scale = 1 / Math.sqrt(norm);
    return { hash: sha(`near-${row}-${variant}`), vector: vector.map((value) => value * scale) };
  }

  async function count(sql: string, values: unknown[] = []): Promise<number> {
    const result = await pool.query<{ count: string }>(sql, values);
    return Number(result.rows[0]?.count ?? 0);
  }

  const activeTree = async () => (await createTopicTreeRepository(pool).activeTree())!;

  /** Runs every due compute job, as the light lane would. */
  async function drain(): Promise<JobRecord[]> {
    const done: JobRecord[] = [];
    for (let job = await supervisor.runLightOnce("compute"); job;) {
      done.push(job);
      job = await supervisor.runLightOnce("compute");
    }
    return done;
  }

  /** Makes the queued jobs of a type due now, then drains. */
  async function runQueued(type: string): Promise<JobRecord[]> {
    await pool.query("update jobs set run_after = now() where type = $1 and status = 'queued'", [
      type
    ]);
    return drain();
  }

  async function placeAll(): Promise<JobRecord[]> {
    const tree = await activeTree();
    const roots = await pool.query<{ id: string }>(
      "select id from source_items where parent_source_item_id is null order by id"
    );
    await services.triggers.place(
      tree.id,
      roots.rows.map((row) => ({ rootSourceId: row.id })),
      { debounce: immediateDebounce }
    );
    return drain();
  }

  async function reset(config: TopicTreeConfig): Promise<void> {
    await createLibraryResetRepository(pool).reset();
    services.service.invalidate();
    current = config;
    noteHash.clear();
  }

  /** Every current note and root source has one primary placement (E1). */
  async function expectReachable(): Promise<void> {
    expect(
      await count(
        `select count(*) from atomic_notes a where not exists (
           select 1 from topic_placements p where p.note_id = a.id and p.rank = 0)`
      )
    ).toBe(0);
    expect(
      await count(
        `select count(*) from source_items s where s.parent_source_item_id is null and not exists (
           select 1 from topic_placements p where p.source_item_id = s.id and p.rank = 0)`
      )
    ).toBe(0);
  }

  /** Stored statistics are exact and the service's cache equals a fresh load (D7). */
  async function expectExact(): Promise<TopicTreeState> {
    const tree = await activeTree();
    const fresh = (await loadTopicTreeCache(pool, tree.id))!;
    expect(fresh.staleStoredStats).toEqual([]);
    const report = shapeReport(fresh.state, current);
    expect(report.violations.hardCount).toBe(0);
    expect(report.reachability).toBe(1);
    return fresh.state;
  }

  const resultOf = (jobs: JobRecord[], type: string) =>
    jobs.filter((job) => job.type === type).map((job) => job.result ?? { error: job.error });

  /** An import still on its way: a queued ingestion job (one attempt). */
  const queueImport = async (): Promise<string> =>
    (await createJobRepository(pool).create({ type: "ingestion", payload: {}, maxAttempts: 1 })).id;
  /** The heavy lane runs its next job; the supervisor itself tells the topic tree it ended. */
  async function runHeavy(type: string): Promise<JobRecord> {
    const job = await heavy.runOnce();
    expect(job?.type).toBe(type);
    return job!;
  }
  /** One queued import ends for good on the heavy lane (with the supervisor's hook). */
  async function endImport(): Promise<string> {
    const job = await runHeavy("ingestion");
    expect(job.status).toBe("failed");
    return job.id;
  }
  const queuedBuilds = () =>
    count("select count(*) from jobs where type = $1 and status = 'queued'", [topicJobTypes.build]);

  beforeAll(async () => {
    workDir = await mkdtemp(join(tmpdir(), "memora-topic-build-"));
    ({ manager, connection } = await startSidecar(workDir));
    pool = createPgPool({ connectionString: connection.connectionString, max: 4 });
    await runMigrations(pool, join(workspaceRoot, "packages/db/drizzle"), {
      seedFolder: join(workspaceRoot, "packages/db/seed")
    });
    const stored = createStoredVectorSpaceResolver(() => pool);
    services = createTopicTreeServices({
      getPool: () => pool,
      spaceResolver: { resolve: async () => spaceOverride ?? stored.resolve() },
      env: {},
      isPackaged: false,
      logger: quiet,
      newTreeConfig: () => current,
      clusterTopics: (request, signal) => (clusterOverride ?? clusterInProcess)(request, signal),
      budgetStore: { read: async () => null, write: async () => undefined }
    });
    supervisor = new JobSupervisor({
      getPool: () => pool,
      lightJobs: services.jobs,
      pollIntervalMs: 20,
      logger: quiet
    });
    heavy = new JobSupervisor({
      getPool: () => pool,
      lightJobs: services.jobs,
      topicHooks: services.hooks,
      knowledgeService: {
        embedAtomicNote: () => embedAnswer()
      } as unknown as KnowledgeService,
      pollIntervalMs: 20,
      logger: quiet
    });
  }, 120_000);

  afterAll(async () => {
    await supervisor?.stop().catch(() => undefined);
    await heavy?.stop().catch(() => undefined);
    services?.dispose();
    if (pool) await closePgPool(pool).catch(() => undefined);
    await manager?.stop().catch(() => undefined);
    await rm(workDir, { recursive: true, force: true });
  }, 30_000);

  it("keeps a library below bootstrap.minItems clusterable notes in Unsorted while an import job is queued", async () => {
    const first = await insertSource("Source alpha");
    const second = await insertSource("Source beta");
    await insertNotes(first, fixtureNotes(groupRows(0, 0, 3)));
    await insertNotes(second, fixtureNotes(groupRows(1, 0, 2)));
    expect((await services.ensureActiveTree())?.kind).toBe("ready");
    await queueImport();
    // 5 notes and 2 roots reach minItems (6): PLACE waits for one build, which makes no topic of
    // 5 notes while an import job is queued and places them in Unsorted instead.
    const jobs = await placeAll();
    const builds = resultOf(jobs, topicJobTypes.build);
    expect(builds[0]).toMatchObject({
      status: "waiting_for_items",
      clusterable: 5,
      placed: 7,
      noteWorkPending: true
    });
    expect(await count("select count(*) from topics where role = 'topic'")).toBe(0);
    await expectReachable();
    await expectExact();
    await endImport();
  });

  it("makes the first topics of a small library in process, roots placed with their notes", async () => {
    const second = (
      await pool.query<{ id: string }>("select id from source_items where title = 'Source beta'")
    ).rows[0]!.id;
    await insertNotes(second, fixtureNotes(groupRows(1, 2, 5)));
    // From bootstrap.minItems the cold start is today's, with an import job still queued.
    await queueImport();
    const jobs = await placeAll();
    const [build] = resultOf(jobs, topicJobTypes.build).filter(
      (result) => result.status === "applied"
    );
    expect(build).toMatchObject({ kind: "cold", reason: "cold-start", method: "small", rows: 8 });
    expect(build).not.toHaveProperty("early");
    // Two separated subjects: two topics (the split beats one topic by modularity).
    expect(build?.topics).toBe(2);
    expect(Number(build?.modularity)).toBeGreaterThanOrEqual(current.bootstrap.modularityMin);
    const change = await pool.query<{ origin: string; summary: Record<string, unknown> }>(
      "select origin, summary from topic_change_sets where id = $1",
      [build?.changeSetId]
    );
    expect(change.rows[0]).toMatchObject({ origin: "build", summary: { notes: 8, rows: 8 } });
    await expectReachable();
    const state = await expectExact();
    // Each root sits in the topic that holds its notes (D8).
    for (const root of await pool
      .query<{ id: string }>("select id from source_items where parent_source_item_id is null")
      .then((result) => result.rows)) {
      const placement = state.placements.get(itemKey("source", root.id))?.[0];
      const topic = getTopic(state, placement!.topicId);
      expect(
        topic.items.filter(
          (item) => state.items.get(item)?.rootSource === itemKey("source", root.id)
        ).length
      ).toBeGreaterThan(0);
    }
    await endImport();
  });

  it("builds the early first tree of 11 notes once the import that wrote them ended (Saída A)", async () => {
    await reset(earlyConfig);
    const paper = await insertSource("A paper");
    await queueImport();
    await insertNotes(paper, fixtureNotes(groupRows(2, 0, 11)));
    expect((await services.ensureActiveTree())?.kind).toBe("ready");
    // The import's notes arrive while it runs: 11 notes and the paper make 12 items, so PLACE
    // hands them to the build, which places them in Unsorted, one note short of a first topic
    // (J1's first run on 2026-12-11), while the import's job is still queued or running.
    const placed = await placeAll();
    expect(resultOf(placed, topicJobTypes.place)).toEqual([
      expect.objectContaining({ status: "awaiting_build" })
    ]);
    expect(resultOf(placed, topicJobTypes.build)).toEqual([
      expect.objectContaining({
        status: "waiting_for_items",
        clusterable: 11,
        placed: 12,
        noteWorkPending: true
      })
    ]);
    expect(await count("select count(*) from topics where role = 'topic'")).toBe(0);
    // Its end asks the build (debounced), which makes the first tree with what there is.
    const events: { treeId: string; topicIds: readonly string[] | null }[] = [];
    const unsubscribe = services.changes.subscribe((event) => events.push(event));
    expect(await queuedBuilds()).toBe(0);
    await endImport();
    expect(await queuedBuilds()).toBe(1);
    const built = await runQueued(topicJobTypes.build);
    const [build] = resultOf(built, topicJobTypes.build);
    expect(build).toMatchObject({
      status: "applied",
      kind: "cold",
      reason: "cold-start",
      early: true,
      method: "small",
      rows: 11,
      notes: 11,
      topics: 1
    });
    // The early tree is the baseline the doubling trigger rebuilds from.
    const change = await pool.query<{ summary: Record<string, unknown> }>(
      "select summary from topic_change_sets where id = $1",
      [build?.changeSetId]
    );
    expect(change.rows[0]?.summary).toMatchObject({ early: true, notes: 11 });
    // Every note and the paper have a path below Topics: none waits in Unsorted.
    const tree = await activeTree();
    expect(
      await count(
        `select count(*) from topic_placements p join topics t on t.id = p.topic_id
          where p.rank = 0 and t.parent_id is not null and t.tree_id = $1`,
        [tree.id]
      )
    ).toBe(12);
    await expectReachable();
    await expectExact();
    // The renderer hears of the new tree through the one change event of a build.
    services.changes.flush();
    unsubscribe();
    expect(events).toEqual([expect.objectContaining({ treeId: tree.id, topicIds: null })]);
    // Another import ending asks nothing of a tree that has topics.
    expect(await queuedBuilds()).toBe(0);
    await queueImport();
    await endImport();
    expect(await queuedBuilds()).toBe(0);
  });

  it("asks for naming of the early first tree when topic AI runs", async () => {
    await reset(earlyConfig);
    await insertNotes(await insertSource("A clip"), fixtureNotes(groupRows(3, 0, 4)));
    const ensured = await services.ensureActiveTree();
    if (ensured?.kind !== "ready") throw new Error("no tree");
    const structure = new TopicStructureJobs({
      getPool: () => pool,
      service: services.service,
      triggers: new TopicTriggers({
        getPool: () => pool,
        isRegistered: () => true,
        debounce: () => ({ delayMs: 3_600_000, maxDelayMs: 7_200_000 })
      }),
      changes: services.changes,
      spaceResolver: { resolve: async () => ({ kind: "ready", space }) },
      aiMode: "full",
      isRegistered: () => true,
      effectiveConfig: () => current,
      clusterTopics: clusterInProcess,
      logger: quiet
    });
    const job = await createJobRepository(pool).create({
      type: topicJobTypes.build,
      lane: "light",
      payload: { treeId: ensured.tree.id }
    });
    const result = await structure.runBuild(job, new AbortController().signal);
    await pool.query("update jobs set status = 'succeeded' where id = $1", [job.id]);
    // One topic of 4 notes: one naming call; no Areas (far below areas.minLevel2Topics).
    expect(result).toMatchObject({ status: "applied", early: true, rows: 4, topics: 1 });
    expect(result.followUps).toMatchObject({ naming: 1 });
    expect(result.followUps).not.toHaveProperty("areas");
    await structure.dispose();
  });

  it("rebuilds an early first tree as the bootstrap would once it reaches bootstrap.minItems", async () => {
    await reset(earlyConfig);
    await insertNotes(await insertSource("Clip one"), fixtureNotes(groupRows(3, 0, 4)));
    expect((await services.ensureActiveTree())?.kind).toBe("ready");
    // Nothing pending: the clip's PLACE hands it to the build.
    const [early] = resultOf(await placeAll(), topicJobTypes.build);
    expect(early).toMatchObject({ status: "applied", early: true, rows: 4, topics: 1 });
    // Doubled to 8 notes, still below a first topic's size: PLACE tends it, no rebuild is asked.
    await insertNotes(await insertSource("Clip two"), fixtureNotes(groupRows(4, 0, 4)));
    await placeAll();
    expect(await queuedBuilds()).toBe(0);
    // At 12 the doubling trigger rebuilds it from the whole library, topic IDs mapped.
    await insertNotes(await insertSource("Clip three"), fixtureNotes(groupRows(5, 0, 4)));
    await placeAll();
    expect(await queuedBuilds()).toBe(1);
    const [rebuild] = resultOf(await runQueued(topicJobTypes.build), topicJobTypes.build);
    expect(rebuild).toMatchObject({
      status: "applied",
      kind: "rebuild",
      reason: "doubling",
      method: "small",
      rows: 12
    });
    expect(rebuild).not.toHaveProperty("early");
    // Three unrelated clips: the bootstrap's own split, not the early topic grown by placement.
    expect(Number(rebuild?.topics)).toBe(3);
    await expectReachable();
    await expectExact();
  });

  it("never builds a book early while its later chapters are still being imported", async () => {
    await reset(earlyConfig);
    const book = await insertSource("A long book");
    const chapters: string[] = [];
    for (let group = 0; group < 3; group += 1)
      chapters.push(await insertSource(`Long chapter ${group}`, { parent: book }));
    // Chapter 1's import ends with 5 notes while the jobs of chapters 2 and 3 are queued.
    for (let chapter = 0; chapter < 3; chapter += 1) await queueImport();
    await insertNotes(chapters[0]!, fixtureNotes(groupRows(0, 0, 5)));
    expect((await services.ensureActiveTree())?.kind).toBe("ready");
    await placeAll();
    await endImport();
    const [waiting] = resultOf(await runQueued(topicJobTypes.build), topicJobTypes.build);
    expect(waiting).toMatchObject({
      status: "waiting_for_items",
      clusterable: 5,
      noteWorkPending: true
    });
    expect(await count("select count(*) from topics where role = 'topic'")).toBe(0);
    // The rest of the book arrives: from bootstrap.minItems the regular, chapter-seeded build.
    await insertNotes(chapters[1]!, fixtureNotes(groupRows(1, 0, 12)));
    await insertNotes(chapters[2]!, fixtureNotes(groupRows(2, 0, 12)));
    await endImport();
    await endImport();
    const jobs = await placeAll();
    const [build] = resultOf(jobs, topicJobTypes.build).filter(
      (result) => result.status === "applied"
    );
    expect(build).toMatchObject({ kind: "cold", method: "louvain", rows: 29 });
    expect(build).not.toHaveProperty("early");
    expect(Number((build?.seeded as { chapters: number } | null)?.chapters)).toBeGreaterThanOrEqual(
      2
    );
    await expectReachable();
    await expectExact();
  });

  /** A note's embedding job, queued for the heavy lane (`due`: claimable now). */
  async function queueEmbedding(noteId: string, due: boolean): Promise<string> {
    return (
      await createJobRepository(pool).create({
        type: "note-embedding",
        payload: { atomicNoteId: noteId },
        maxAttempts: 1,
        ...(due ? {} : { runAfter: new Date(Date.now() + 3_600_000) })
      })
    ).id;
  }

  it("builds the PLACE-only early tree of typed notes: nothing pending, no import end", async () => {
    await reset(earlyConfig);
    await insertNotes(await insertSource("Typed notes"), fixtureNotes(groupRows(4, 0, 3)));
    expect((await services.ensureActiveTree())?.kind).toBe("ready");
    const jobs = await placeAll();
    expect(jobs.map((job) => [job.type, job.result?.status])).toEqual([
      ["topic-place", "awaiting_build"],
      ["topic-build", "applied"],
      ["topic-sweep", "swept"]
    ]);
    expect(resultOf(jobs, topicJobTypes.build)[0]).toMatchObject({ early: true, rows: 3 });
    await expectReachable();
  });

  it("waits for a queued note embedding, then builds when the supervisor ends it", async () => {
    await reset(earlyConfig);
    const ids = await insertNotes(await insertSource("A text"), fixtureNotes(groupRows(5, 0, 8)));
    expect((await services.ensureActiveTree())?.kind).toBe("ready");
    // A note's embedding waits for its turn (not yet due); the import ends meanwhile.
    const embedding = await queueEmbedding(ids[0]!, false);
    await queueImport();
    await placeAll();
    await endImport();
    const [waiting] = resultOf(await runQueued(topicJobTypes.build), topicJobTypes.build);
    expect(waiting).toMatchObject({ status: "waiting_for_items", noteWorkPending: true });
    expect(await count("select count(*) from topics where role = 'topic'")).toBe(0);
    // The embedding ends (its vector unchanged): its own end asks the build, which builds.
    await pool.query("update jobs set run_after = now() where id = $1", [embedding]);
    embedAnswer = async () => ({ embedded: false, reason: "unchanged" });
    expect((await runHeavy("note-embedding")).status).toBe("succeeded");
    expect(await queuedBuilds()).toBe(1);
    const [build] = resultOf(await runQueued(topicJobTypes.build), topicJobTypes.build);
    expect(build).toMatchObject({ status: "applied", early: true, rows: 8 });
  });

  it("does not let a job set aside for a provider outage hold the early tree", async () => {
    await reset(earlyConfig);
    const ids = await insertNotes(await insertSource("A clip"), fixtureNotes(groupRows(0, 0, 4)));
    expect((await services.ensureActiveTree())?.kind).toBe("ready");
    await queueImport();
    const embedding = await queueEmbedding(ids[0]!, true);
    await placeAll();
    await endImport();
    embedAnswer = async () => {
      throw new ProviderUnavailableError("remote:codex", 30_000);
    };
    try {
      const aside = await runHeavy("note-embedding");
      expect(aside).toMatchObject({ id: embedding, status: "queued" });
      expect(aside.blockedClass).not.toBeNull();
    } finally {
      embedAnswer = async () => ({ embedded: false, reason: "unchanged" });
    }
    // Set aside it waits for its blocker, not a worker: the build makes the tree.
    const [build] = resultOf(await runQueued(topicJobTypes.build), topicJobTypes.build);
    expect(build).toMatchObject({ status: "applied", early: true, rows: 4 });
    expect((await heavy.requestCancel(embedding))?.status).toBe("canceled");
  });

  it("recovers a trigger a crash lost: the startup sweep runs after the startup recovery", async () => {
    await reset(earlyConfig);
    await insertNotes(await insertSource("A paper"), fixtureNotes(groupRows(1, 0, 5)));
    expect((await services.ensureActiveTree())?.kind).toBe("ready");
    // An import was running on its last attempt when the app died: its notes waited in Unsorted.
    const crashed = await queueImport();
    await pool.query(
      `update jobs set status = 'running', attempts = max_attempts, locked_at = now(),
         locked_by = 'gone' where id = $1`,
      [crashed]
    );
    expect(resultOf(await placeAll(), topicJobTypes.place)[0]).toMatchObject({
      status: "applied"
    });
    expect(await count("select count(*) from topics where role = 'topic'")).toBe(0);
    // The next start: the supervisor's recovery fails the job (no hook), then the topic services
    // start, whose sweep the light lane claims only after that recovery.
    await createJobRepository(pool).recoverInterrupted();
    expect(
      await count("select count(*) from jobs where id = $1 and status = 'failed'", [crashed])
    ).toBe(1);
    expect(await queuedBuilds()).toBe(0);
    await services.start();
    const jobs = await drain();
    expect(resultOf(jobs, topicJobTypes.sweep)[0]).toMatchObject({ status: "awaiting_build" });
    expect(resultOf(jobs, topicJobTypes.build)).toEqual([
      expect.objectContaining({ status: "applied", early: true, rows: 5 })
    ]);
  });

  /** The app's own debounce of topic jobs (10 s, capped at 60 s), with the default minItems 12. */
  const pacedConfig: TopicTreeConfig = topicTreeConfigWith(
    { jobs: { debounceMs: 10_000, debounceCapMs: 60_000 } },
    baseConfig
  );
  /**
   * `seconds` pass for the queued jobs: every stored time a debounce reads moves back by them
   * (`created_at`, `run_after`, `blocked_at` and the release time a merge recorded).
   */
  async function elapse(seconds: number): Promise<void> {
    await pool.query(
      `update jobs
          set created_at = created_at - make_interval(secs => $1::double precision),
              run_after = run_after - make_interval(secs => $1::double precision),
              blocked_at = blocked_at - make_interval(secs => $1::double precision),
              payload = case when payload ? $2::text
                then jsonb_set(payload, array[$2::text], to_jsonb(
                  (payload ->> $2::text)::timestamptz - make_interval(secs => $1::double precision)))
                else payload end
        where status = 'queued'`,
      [seconds, debounceFromField]
    );
  }
  /** Two app launches before the first note, 40 s apart: the sweep waits set aside for vectors. */
  async function launchTwiceWithoutNotes(): Promise<void> {
    for (const launch of [1, 2]) {
      await services.start();
      expect(resultOf(await drain(), topicJobTypes.sweep), `launch ${launch}`).toEqual([
        expect.objectContaining({ status: "blocked", reason: "waiting_for_embeddings" })
      ]);
      expect(
        await count(
          "select count(*) from jobs where type = $1 and status = 'queued' and blocked_class is not null",
          [topicJobTypes.sweep]
        )
      ).toBe(1);
      if (launch === 1) await elapse(40);
    }
  }
  const coldBuilds = (jobs: JobRecord[]) =>
    resultOf(jobs, topicJobTypes.build).filter((result) => result.status === "applied");

  it("builds a short first library once with every note, however long before it the app started (BASE-J)", async () => {
    await reset(pacedConfig);
    await launchTwiceWithoutNotes();
    // A paper imported with its sections as child sources: every section's job and the paper's
    // are queued up front; the sections end one by one, about 4.4 s apart (BASE-J: 26 s).
    const paper = await insertSource("A paper of sections");
    const sections: string[] = [];
    for (let section = 0; section < 6; section += 1)
      sections.push(await insertSource(`Section ${section}`, { parent: paper }));
    for (let job = 0; job <= sections.length; job += 1) await queueImport();
    let notes = 0;
    for (const [index, section] of sections.entries()) {
      // While notes keep coming nothing runs. Before 2026-12-11 the sweep's cap, counted from the
      // first launch 60 s earlier, fell due before the last section: a build of 25 notes of 30.
      expect(await drain(), `before section ${index}`).toEqual([]);
      const ids = await insertNotes(section, fixtureNotes(groupRows(index, 0, 5)));
      notes += ids.length;
      await services.triggers.notesChanged(ids);
      await endImport();
      await elapse(4.4);
    }
    await endImport();
    expect(await drain()).toEqual([]);
    expect(await count("select count(*) from topics where role = 'topic'")).toBe(0);
    // 10 s after the last note the sweep runs: one cold build that holds every note.
    await elapse(10);
    const jobs = await drain();
    expect(resultOf(jobs, topicJobTypes.sweep)[0]).toMatchObject({ status: "awaiting_build" });
    expect(coldBuilds(jobs)).toEqual([
      expect.objectContaining({ kind: "cold", reason: "cold-start", rows: notes, notes })
    ]);
    expect(coldBuilds(jobs)[0]).not.toHaveProperty("early");
    expect(await count("select count(*) from jobs where type = $1", [topicJobTypes.build])).toBe(1);
    await expectReachable();
    await expectExact();
  });

  it("still builds a long first library mid-import, at most one cap after its first note", async () => {
    await reset(pacedConfig);
    await launchTwiceWithoutNotes();
    // A book of 18 chapters whose notes arrive every 5 s for 90 s: a steady stream.
    const book = await insertSource("A long book of chapters");
    const chapters: string[] = [];
    for (let chapter = 0; chapter < 18; chapter += 1)
      chapters.push(await insertSource(`Book chapter ${chapter}`, { parent: book }));
    for (let job = 0; job <= chapters.length; job += 1) await queueImport();
    let notes = 0;
    let builtAt: { second: number; notes: number; result: JsonObject } | null = null;
    for (const [index, chapter] of chapters.entries()) {
      const [build] = coldBuilds(await drain());
      if (build) {
        expect(builtAt).toBeNull();
        builtAt = { second: index * 5, notes, result: build };
      }
      const group = index % 6;
      const from = Math.floor(index / 6) * 5;
      const ids = await insertNotes(chapter, fixtureNotes(groupRows(group, from, from + 5)));
      notes += ids.length;
      await services.triggers.notesChanged(ids);
      await endImport();
      await elapse(5);
    }
    // The stream never postponed it past the cap: built 60 s after the first note, from the
    // 60 notes there were, with six chapters still to come (PLACE takes them).
    expect(builtAt).toMatchObject({
      second: 60,
      notes: 60,
      result: { kind: "cold", reason: "cold-start", rows: 60 }
    });
    expect(await count("select count(*) from jobs where type = $1", [topicJobTypes.build])).toBe(1);
    expect(
      await count("select count(*) from jobs where type = $1 and status = 'queued'", [
        topicJobTypes.place
      ])
    ).toBeGreaterThan(0);
    await endImport();
  });

  it("builds a large library with the Louvain-kNN builder, equal to the in-process build", async () => {
    await reset(baseConfig);
    const roots: string[] = [];
    for (let group = 0; group < 6; group += 1) {
      const root = await insertSource(`Subject ${group}`);
      roots.push(root);
      await insertNotes(root, fixtureNotes(groupRows(group)));
    }
    expect((await services.ensureActiveTree())?.kind).toBe("ready");
    const jobs = await placeAll();
    const [build] = resultOf(jobs, topicJobTypes.build).filter(
      (result) => result.status === "applied"
    );
    expect(build).toMatchObject({ kind: "cold", method: "louvain", rows: 108, hardViolations: 0 });
    expect(resultOf(jobs, topicJobTypes.sweep).at(-1)).toMatchObject({
      status: "swept",
      pending: 0
    });
    await expectReachable();
    const state = await expectExact();

    // The same stored vectors, rows (content-key order, D22), seed and configuration in process.
    const notes = [...noteHash].map(([id, hash]) => ({
      key: itemKey("note", id),
      contentHash: hash
    }));
    const order = topicClusteringRowOrder(notes);
    const loaded = await createTopicTreeLoadRepository(pool).loadItemVectors(
      space,
      order.keys.map((key) => ({ kind: "note" as const, id: key.slice("note:".length) }))
    );
    expect(loaded.keys).toEqual(order.keys);
    const expected = buildLouvain(
      loaded.matrix,
      order.keys.map((_, row) => row),
      {
        seed,
        config: baseConfig,
        detectCommunities: detectCommunitiesLouvain
      }
    );
    const rowKey = new Map(order.keys.map((key, row) => [rowItemKey(row), key]));
    expect(notePartition(state, (item) => (item.startsWith("note:") ? item : null))).toBe(
      notePartition(expected.state, (item) => rowKey.get(item) ?? null)
    );

    // The bulk write is followed by ANALYZE of the topic tables (planner statistics).
    const deadline = Date.now() + 5_000;
    let analyzed = 0;
    while (Date.now() < deadline) {
      analyzed = await count(
        `select count(*) from pg_stat_user_tables
          where relname in ('topics', 'topic_stats', 'topic_placements') and last_analyze is not null`
      );
      if (analyzed === 3) break;
      await new Promise((done) => setTimeout(done, 100));
    }
    expect(analyzed).toBe(3);
    expect(Number((build?.timings as Record<string, number>).analyzeMs)).toBeGreaterThanOrEqual(0);
    // The audit follows the build; nothing else is due.
    expect(
      await count("select count(*) from jobs where type = 'topic-audit' and status = 'queued'")
    ).toBe(1);
  });

  it("splits a leaf past its hard limit by REBALANCE and records the day's metrics", async () => {
    const tree = await activeTree();
    const before = (await loadTopicTreeCache(pool, tree.id))!;
    // The largest leaf receives a burst of near-duplicates of one of its notes.
    let target: string | null = null;
    let size = 0;
    walkTopics(before.state, (node) => {
      if (node.children.length === 0 && node.items.length > size) {
        target = node.id;
        size = node.items.length;
      }
    });
    const member = getTopic(before.state, target!).items.find((item) => item.startsWith("note:"))!;
    const memberHash = noteHash.get(member.slice(5))!;
    const row = groupRows(0, 0, 6 * pointsPerGroup).find((r) => sha(`note-${r}`) === memberHash)!;
    const owner = (
      await pool.query<{ root: string }>(
        "select created_from_source_item_id as root from atomic_notes where id = $1",
        [member.slice(5)]
      )
    ).rows[0]!.root;
    await insertNotes(
      owner,
      Array.from({ length: baseConfig.leaf.hardMax }, (_, variant) => nearby(row, variant + 1))
    );
    const placed = await placeAll();
    expect(
      resultOf(placed, topicJobTypes.place).some((result) => result.status === "applied")
    ).toBe(true);
    // PLACE asked for REBALANCE (debounced); run it now.
    const jobs = await runQueued(topicJobTypes.rebalance);
    const [rebalance] = resultOf(jobs, topicJobTypes.rebalance);
    expect(rebalance).toMatchObject({ status: "applied", areasActive: true });
    expect(Number(rebalance?.operations)).toBeGreaterThan(0);
    const state = await expectExact();
    walkTopics(state, (node) => {
      if (node.children.length === 0 && node.id !== state.rootId) {
        expect(node.items.length).toBeLessThanOrEqual(baseConfig.leaf.hardMax);
      }
    });
    const digest = services.service.cacheDigest();
    const fresh = (await loadTopicTreeCache(pool, tree.id))!;
    expect(digest?.structure).toBe(canonicalStateDump(fresh.state));
    expect(digest?.stats).toBe(statsDump(fresh.state));
    const metrics = await pool.query<{ ops: number; moved: number }>(
      "select ops_applied as ops, items_moved as moved from topic_daily_metrics where tree_id = $1",
      [tree.id]
    );
    expect(metrics.rows[0]?.ops).toBeGreaterThan(0);
  });

  it("audits, and rebuilds a new structural configuration with IDs kept and an exact undo (D39)", async () => {
    const audit = resultOf(await runQueued(topicJobTypes.audit), topicJobTypes.audit)[0];
    expect(audit).toMatchObject({ status: "audited", hardViolations: 0, rebuild: null });
    const tree = await activeTree();
    const repository = createTopicTreeRepository(pool);
    const day = await pool.query<{ fanout: number | null; depth: number | null }>(
      "select fanout_in_target as fanout, mean_depth as depth from topic_daily_metrics where tree_id = $1",
      [tree.id]
    );
    expect(day.rows[0]?.depth).toBeGreaterThan(0);
    const before = topicTreeRecordsDump(await repository.readTreeRecords(tree.id));
    const topicsBefore = new Set(
      (await pool.query<{ id: string }>("select id from topics where retired_at is null")).rows.map(
        (row) => row.id
      )
    );

    current = topicTreeConfigWith({ leaf: { target: 5 } }, baseConfig);
    await services.triggers.request(topicJobTypes.audit, tree.id, null, {
      debounce: immediateDebounce
    });
    const jobs = await drain();
    expect(resultOf(jobs, topicJobTypes.audit)[0]).toMatchObject({ rebuild: "config" });
    const [rebuild] = resultOf(jobs, topicJobTypes.build);
    expect(rebuild).toMatchObject({ status: "applied", kind: "rebuild", reason: "config" });
    expect(Number(rebuild?.matched)).toBeGreaterThan(0);
    const after = await activeTree();
    expect(after.configHash).toBe(structuralConfigHash(current));
    expect(after.config).toEqual(JSON.parse(JSON.stringify(current)));
    const kept = (
      await pool.query<{ id: string }>("select id from topics where retired_at is null")
    ).rows.filter((row) => topicsBefore.has(row.id)).length;
    expect(kept).toBe(Number(rebuild?.matched) + 1);
    await expectReachable();
    await expectExact();

    // The rebuild is one change-set and its undo restores the tree exactly.
    const undone = await repository.undoChangeSet({
      treeId: after.id,
      changeSetId: String(rebuild?.changeSetId),
      titleKey: "topics.changeSets.undo"
    });
    expect(undone.kind).toBe("applied");
    expect(topicTreeRecordsDump(await repository.readTreeRecords(after.id))).toBe(before);
    // The configuration stays the new one, so nothing asks for the same rebuild again.
    const again = resultOf(await runQueued(topicJobTypes.audit), topicJobTypes.audit)[0];
    expect(again?.rebuild ?? null).not.toBe("config");
  });

  it("keeps a pinned subtree whole through a rebuild, or proposes it for review", async () => {
    services.service.invalidate();
    const tree = await activeTree();
    const repository = createTopicTreeRepository(pool);
    const cache = (await loadTopicTreeCache(pool, tree.id))!;
    let pinned: string | null = null;
    walkTopics(cache.state, (node, depth) => {
      if (pinned === null && depth === 1) pinned = node.id;
    });
    const pin = await repository.applyChangeSet({
      treeId: tree.id,
      expectedGeneration: cache.tree.generation,
      origin: "human",
      titleKey: "topics.changeSets.pin",
      events: [
        {
          op: "topic.manage",
          topicId: pinned!,
          before: { management: "ai" },
          after: { management: "pinned" }
        }
      ]
    });
    expect(pin.kind).toBe("applied");
    const shape = (state: TopicTreeState) => {
      const parts: string[] = [];
      walkTopics(
        state,
        (node) => parts.push(`${node.id}<${node.parentId}:${node.items.join(",")}`),
        pinned!
      );
      return parts.join("|");
    };
    const pinnedBefore = shape((await loadTopicTreeCache(pool, tree.id))!.state);
    current = topicTreeConfigWith({ leaf: { target: 3 } }, baseConfig);
    await services.triggers.request(topicJobTypes.build, tree.id, null, {
      debounce: immediateDebounce
    });
    const [rebuild] = resultOf(await drain(), topicJobTypes.build);
    expect(["applied", "pending_review"]).toContain(rebuild?.status);
    const state = (await loadTopicTreeCache(pool, tree.id))!.state;
    expect(getTopic(state, pinned!).management).toBe("pinned");
    expect(shape(state)).toBe(pinnedBefore);
    if (rebuild?.status === "pending_review") {
      expect(rebuild.protectedTouched).toBe(true);
      // The proposal blocks another rebuild until the owner resolves it.
      await services.triggers.request(topicJobTypes.build, tree.id, null, {
        debounce: immediateDebounce
      });
      expect(resultOf(await drain(), topicJobTypes.build)[0]).toMatchObject({
        status: "review_pending"
      });
    }
  });

  it("proposes the repair of a pinned leaf for review, once (D29)", async () => {
    services.service.invalidate();
    const tree = await activeTree();
    const repository = createTopicTreeRepository(pool);
    let cache = (await loadTopicTreeCache(pool, tree.id))!;
    let leaf: string | null = null;
    walkTopics(cache.state, (node) => {
      if (leaf === null && node.children.length === 0 && node.management === "ai") leaf = node.id;
    });
    const pin = await repository.applyChangeSet({
      treeId: tree.id,
      expectedGeneration: cache.tree.generation,
      origin: "human",
      titleKey: "topics.changeSets.pin",
      events: [
        {
          op: "topic.manage",
          topicId: leaf!,
          before: { management: "ai" },
          after: { management: "pinned" }
        }
      ]
    });
    expect(pin.kind).toBe("applied");
    // The pinned leaf receives a burst past leaf.hardMax (written directly, as a human would).
    const root = (
      await pool.query<{ id: string }>(
        "select id from source_items where parent_source_item_id is null order by id limit 1"
      )
    ).rows[0]!.id;
    const ids = await insertNotes(
      root,
      Array.from({ length: baseConfig.leaf.hardMax + 2 }, (_, variant) => nearby(0, variant + 40))
    );
    cache = (await loadTopicTreeCache(pool, tree.id))!;
    const burst = await repository.applyChangeSet({
      treeId: tree.id,
      expectedGeneration: cache.tree.generation,
      origin: "human",
      titleKey: "topics.changeSets.place",
      events: ids.map((id) => ({
        op: "item.place" as const,
        item: itemKey("note", id),
        topicId: leaf!,
        before: null,
        after: placementRecord(leaf!, {
          management: "human",
          decidedBy: "human",
          itemFingerprint: noteHash.get(id)!
        })
      }))
    });
    expect(burst.kind).toBe("applied");
    services.service.invalidate();
    const pending = () =>
      count(
        `select count(*) from topic_change_sets
          where tree_id = $1 and status = 'pending_review' and origin = 'rebalance'`,
        [tree.id]
      );
    const before = await pending();
    // The tree without root-source placements: the burst moved its root's D8 vector, so the PLACE
    // job the drain runs may decide that root again; that is not REBALANCE's doing.
    const notesDump = async (): Promise<string> => {
      const records = JSON.parse(
        topicTreeRecordsDump(await repository.readTreeRecords(tree.id))
      ) as { placements: [string, ...unknown[]][] };
      records.placements = records.placements.filter(([item]) => !item.startsWith("source:"));
      return JSON.stringify(records);
    };
    const dump = await notesDump();
    // The audit finds the pinned leaf past its hard limit and asks REBALANCE to check it.
    const rebalance = async () => {
      await services.triggers.request(topicJobTypes.audit, tree.id, null, {
        debounce: immediateDebounce
      });
      const [audit] = resultOf(await drain(), topicJobTypes.audit);
      expect(Number(audit?.flaggedTopics)).toBeGreaterThan(0);
      return resultOf(await runQueued(topicJobTypes.rebalance), topicJobTypes.rebalance)[0];
    };
    const first = await rebalance();
    expect(first).toMatchObject({ proposed: 1, unresolvedHard: 1 });
    expect(await pending()).toBe(before + 1);
    const proposal = await pool.query<{ summary: Record<string, unknown> }>(
      `select summary from topic_change_sets
        where tree_id = $1 and status = 'pending_review' and origin = 'rebalance'
        order by created_at desc limit 1`,
      [tree.id]
    );
    expect(proposal.rows[0]?.summary).toMatchObject({
      reason: "protected",
      condition: "leaf-above-hard-max",
      topicId: leaf
    });
    // Nothing was applied to the pinned leaf, and the proposal is not recorded twice.
    expect(await notesDump()).toBe(dump);
    expect(await rebalance()).toMatchObject({ proposed: 0 });
    expect(await pending()).toBe(before + 1);
  });

  it("asks for naming and the Areas grouping after a build only when topic AI runs (G1)", async () => {
    for (const aiMode of ["deterministic", "full"] as const) {
      await reset(baseConfig);
      for (let group = 0; group < 6; group += 1) {
        await insertNotes(await insertSource(`Subject ${group}`), fixtureNotes(groupRows(group)));
      }
      const ensured = await services.ensureActiveTree();
      if (ensured?.kind !== "ready") throw new Error("no tree");
      // Every follow-up type is registered for these structure jobs.
      const triggers = new TopicTriggers({
        getPool: () => pool,
        isRegistered: () => true,
        debounce: () => ({ delayMs: 3_600_000, maxDelayMs: 7_200_000 })
      });
      const structure = new TopicStructureJobs({
        getPool: () => pool,
        service: services.service,
        triggers,
        changes: services.changes,
        spaceResolver: { resolve: async () => ({ kind: "ready", space }) },
        aiMode,
        isRegistered: () => true,
        effectiveConfig: () => current,
        clusterTopics: clusterInProcess,
        logger: quiet
      });
      const job = await createJobRepository(pool).create({
        type: topicJobTypes.build,
        lane: "light",
        payload: { treeId: ensured.tree.id }
      });
      const result = await structure.runBuild(job, new AbortController().signal);
      await pool.query("update jobs set status = 'succeeded' where id = $1", [job.id]);
      expect(result).toMatchObject({ status: "applied", kind: "cold" });
      expect(Number(result.level2Topics)).toBeGreaterThanOrEqual(current.areas.minLevel2Topics);
      const queued = async (type: string) =>
        count("select count(*) from jobs where type = $1 and status = 'queued'", [type]);
      const expected = aiMode === "full" ? 1 : 0;
      expect(await queued(topicJobTypes.name)).toBe(expected);
      expect(await queued(topicJobTypes.areas)).toBe(expected);
      expect(await queued(topicJobTypes.audit)).toBe(1);
      await structure.dispose();
    }
    // Two builds on the sidecar: slow when the whole suite holds the machine.
  }, 30_000);

  it("seeds one subtree per chapter of a single book (chapter seeding)", async () => {
    await reset(baseConfig);
    const book = await insertSource("A book");
    const chapters: string[] = [];
    for (let group = 0; group < 3; group += 1) {
      const chapter = await insertSource(`Chapter ${group}`, { parent: book });
      chapters.push(chapter);
      await insertNotes(chapter, fixtureNotes(groupRows(group, 0, 12)));
    }
    await insertNotes(await insertSource("A note"), fixtureNotes(groupRows(5, 0, 2)));
    expect((await services.ensureActiveTree())?.kind).toBe("ready");
    const jobs = await placeAll();
    const [build] = resultOf(jobs, topicJobTypes.build).filter(
      (result) => result.status === "applied"
    );
    expect(build).toMatchObject({ method: "louvain", seeded: { chapters: 3 } });
    await expectReachable();
    const state = await expectExact();
    // The majority-chapter share of every leaf holding the book's notes.
    const chapterOf = new Map<string, string>();
    for (const row of (
      await pool.query<{ id: string; chapter: string }>(
        "select id, created_from_source_item_id as chapter from atomic_notes"
      )
    ).rows) {
      chapterOf.set(itemKey("note", row.id), row.chapter);
    }
    let majority = 0;
    let total = 0;
    walkTopics(state, (node) => {
      if (node.children.length > 0) return;
      const counts = new Map<string, number>();
      for (const item of node.items) {
        const chapter = chapterOf.get(item);
        if (chapter && chapters.includes(chapter))
          counts.set(chapter, (counts.get(chapter) ?? 0) + 1);
      }
      const values = [...counts.values()];
      majority += values.length > 0 ? Math.max(...values) : 0;
      total += values.reduce((sum, value) => sum + value, 0);
    });
    expect(total).toBe(36);
    expect(majority / total).toBe(1);
  });

  it("leaves the tree alone while the embedding space changed", async () => {
    const tree = await activeTree();
    const generation = tree.generation;
    spaceOverride = { kind: "ready", space: { ...space, spaceKey: "another-space" } };
    try {
      for (const type of [topicJobTypes.build, topicJobTypes.rebalance] as const) {
        await services.triggers.request(type, tree.id, null, { debounce: immediateDebounce });
        expect(resultOf(await drain(), type)[0]).toMatchObject({ status: "space_changed" });
      }
    } finally {
      spaceOverride = null;
    }
    expect((await activeTree()).generation).toBe(generation);
  });

  it("never lets PLACE's debounced audit request defer the immediate one a sweep made", async () => {
    const tree = await activeTree();
    const placeJob = { id: randomUUID(), payload: { treeId: tree.id } } as unknown as JobRecord;
    const swept = { status: "swept", treeId: tree.id, recomputedTopics: 2 };
    // A generation far ahead of the last audit: this PLACE asks for an audit too.
    const placed = { status: "applied", generation: 1_000_000, changeSetId: randomUUID() };
    const sweep = () => services.structure.afterSweep(swept);
    const place = () => services.structure.afterPlace(placeJob, placed);
    const queuedJobs = async (type: string) =>
      (
        await pool.query<{ id: string; due: boolean; seconds: number }>(
          `select id, run_after <= clock_timestamp() as due,
                  extract(epoch from run_after - clock_timestamp())::float8 as seconds
             from jobs where type = $1 and status = 'queued'`,
          [type]
        )
      ).rows;
    for (const order of [
      [sweep, place],
      [place, sweep],
      [place, sweep, place]
    ]) {
      await pool.query(
        "update jobs set status = 'canceled' where status = 'queued' and type = any($1)",
        [[topicJobTypes.audit, topicJobTypes.rebalance]]
      );
      for (const step of order) await step();
      // One audit, due now, and the debounce (an hour here) only left on the REBALANCE.
      const audits = await queuedJobs(topicJobTypes.audit);
      expect(audits).toMatchObject([{ due: true }]);
      const rebalances = await queuedJobs(topicJobTypes.rebalance);
      expect(rebalances).toHaveLength(1);
      expect(rebalances[0]?.seconds).toBeGreaterThan(3_000);
    }
    await pool.query(
      "update jobs set status = 'canceled' where status = 'queued' and type = any($1)",
      [[topicJobTypes.audit, topicJobTypes.rebalance]]
    );
  });

  /** The worker's rows of a rebuild of `state`: placed notes with a vector, in content order. */
  function rebuildRows(cache: TopicTreeCache): ItemKey[] {
    const items = [...cache.state.items.values()]
      .filter(
        (entry) =>
          entry.kind === "note" &&
          cache.vectors.rowOf(entry.key) !== undefined &&
          cache.state.placements.get(entry.key)?.some((placement) => placement.rank === 0)
      )
      .map((entry) => ({ key: entry.key, contentHash: entry.contentHash }));
    return [...topicClusteringRowOrder(items).keys];
  }

  /**
   * A clustering that returns the live tree as it is, except leaf `from`: its notes join `into`,
   * one each for the `spill` leaves at the end (so `into`, larger than the rest, keeps its ID).
   */
  function mergedTree(
    cache: TopicTreeCache,
    into: string,
    from: string,
    spill: readonly string[]
  ): ClusterTopics {
    const rowOf = new Map(rebuildRows(cache).map((key, row) => [key, row]));
    const nodes: { key: number; parent: number | null; items: number[] }[] = [];
    const keyOf = new Map<string, number>();
    const rows = (id: string) =>
      getTopic(cache.state, id).items.flatMap((item) => {
        const row = rowOf.get(item);
        return row === undefined ? [] : [row];
      });
    const moved = rows(from);
    const extra = new Map<string, number[]>([[into, moved.slice(0, moved.length - spill.length)]]);
    spill.forEach((id, index) => extra.set(id, [moved[moved.length - spill.length + index]!]));
    walkTopics(cache.state, (node) => {
      if (node.id === from) return;
      keyOf.set(node.id, nodes.length);
      nodes.push({
        key: nodes.length,
        parent: node.parentId === null ? null : (keyOf.get(node.parentId) as number),
        items: [...rows(node.id), ...(extra.get(node.id) ?? [])]
      });
    });
    return async (request, signal) => ({
      ...(await clusterInProcess(request, signal)),
      nodes,
      frozenNodes: []
    });
  }

  it("rejects a trigger rebuild that would leave the tree worse, until the library changes again", async () => {
    await reset(baseConfig);
    for (let group = 0; group < 3; group += 1) {
      await insertNotes(await insertSource(`Subject ${group}`), fixtureNotes(groupRows(group)));
    }
    expect((await services.ensureActiveTree())?.kind).toBe("ready");
    const [cold] = resultOf(await placeAll(), topicJobTypes.build).filter(
      (result) => result.status === "applied"
    );
    expect(cold).toMatchObject({ kind: "cold", notes: 54 });
    // The library doubles: PLACE asks for a doubling rebuild (debounced).
    for (let group = 3; group < 6; group += 1) {
      await insertNotes(await insertSource(`Subject ${group}`), fixtureNotes(groupRows(group)));
    }
    await placeAll();
    expect(
      await count("select count(*) from jobs where type = 'topic-build' and status = 'queued'")
    ).toBe(1);
    const tree = await activeTree();
    const repository = createTopicTreeRepository(pool);
    const before = topicTreeRecordsDump(await repository.readTreeRecords(tree.id));
    // The rebuilt tree has the worker's shape but every leaf mixes the subjects.
    clusterOverride = async (request, signal) => {
      const real = await clusterInProcess(request, signal);
      const filled = real.nodes.filter((node) => node.items.length > 0);
      const all = filled.flatMap((node) => node.items).sort((a, b) => a - b);
      const mixed = filled.map(() => [] as number[]);
      all.forEach((row, index) => mixed[index % filled.length]!.push(row));
      return {
        ...real,
        nodes: real.nodes.map((node) => {
          const at = filled.indexOf(node);
          return at < 0 ? node : { ...node, items: mixed[at]! };
        })
      };
    };
    let rebuild: JsonObject | undefined;
    try {
      [rebuild] = resultOf(await runQueued(topicJobTypes.build), topicJobTypes.build);
    } finally {
      clusterOverride = null;
    }
    expect(rebuild).toMatchObject({ status: "rejected", kind: "rebuild", reason: "doubling" });
    expect(rebuild?.rejectedBy).toContain("coherence");
    const coherence = rebuild?.leafCoherence as { current: number; rebuilt: number };
    expect(coherence.rebuilt).toBeLessThan(
      coherence.current - baseConfig.rebuild.acceptCoherenceTolerance
    );
    // Nothing changed, and the rejection is recorded with the tree it left as the baseline.
    expect(topicTreeRecordsDump(await repository.readTreeRecords(tree.id))).toBe(before);
    const record = await pool.query<{
      origin: string;
      status: string;
      generation: string | null;
      summary: Record<string, unknown>;
    }>("select origin, status, generation, summary from topic_change_sets where id = $1", [
      rebuild?.changeSetId
    ]);
    expect(record.rows[0]).toMatchObject({
      origin: "rebuild",
      status: "dismissed",
      generation: null
    });
    expect(record.rows[0]?.summary).toMatchObject({
      reason: "doubling",
      notes: 108,
      rejected: { reasons: rebuild?.rejectedBy }
    });
    expect(
      await count("select count(*) from topic_structure_events where change_set_id = $1", [
        rebuild?.changeSetId
      ])
    ).toBe(0);
    expect((await repository.latestStructureBuild(tree.id))?.changeSetId).toBe(
      rebuild?.changeSetId
    );
    // Items PLACE left waiting go to REBALANCE, which re-admits them or forms leaves from them.
    if (Number(rebuild?.waitingTopics) > 0) {
      expect(
        await count(
          "select count(*) from jobs where type = 'topic-rebalance' and status = 'queued'"
        )
      ).toBeGreaterThan(0);
    }
    // The same trigger does not fire again: neither a build nor the audit asks for it.
    await services.triggers.request(topicJobTypes.build, tree.id, null, {
      debounce: immediateDebounce
    });
    expect(resultOf(await drain(), topicJobTypes.build)[0]).toMatchObject({ status: "no_change" });
    await services.triggers.request(topicJobTypes.audit, tree.id, null, {
      debounce: immediateDebounce
    });
    expect(resultOf(await drain(), topicJobTypes.audit)[0]).toMatchObject({ rebuild: null });
    // REBALANCE settles the grown tree in place of the rebuild.
    const [settled] = resultOf(await runQueued(topicJobTypes.rebalance), topicJobTypes.rebalance);
    expect(["applied", "no_change"]).toContain(settled?.status);
    await expectReachable();
    await expectExact();
  });

  it("names a topic a rebuild merged another one into again, keeping the other names", async () => {
    services.service.invalidate();
    const tree = await activeTree();
    const repository = createTopicTreeRepository(pool);
    let cache = (await loadTopicTreeCache(pool, tree.id))!;
    // Every topic gets an LLM name; the naming change-set keeps each topic's members (drift).
    const namingId = randomUUID();
    const named: StructureEvent[] = [];
    const sketches: Record<string, ReturnType<typeof membershipSketch>> = {};
    walkTopics(cache.state, (node) => {
      if (node.id === cache.state.rootId) return;
      named.push({
        op: "topic.rename",
        topicId: node.id,
        before: {
          title: node.title,
          nameState: node.nameState,
          nameSource: node.nameSource,
          nameLanguage: node.nameLanguage,
          namedChangeSetId: node.namedChangeSetId,
          aliases: [...node.aliases]
        },
        after: {
          title: `Tópico ${named.length + 1}`,
          nameState: "named",
          nameSource: "llm",
          nameLanguage: "pt-BR",
          namedChangeSetId: namingId,
          aliases: []
        }
      });
      sketches[node.id] = membershipSketch(cache.state, node.id);
    });
    const naming = await repository.applyChangeSet({
      id: namingId,
      treeId: tree.id,
      expectedGeneration: cache.tree.generation,
      origin: "naming",
      titleKey: "topics.changeSets.naming",
      summary: { sketches },
      events: named
    });
    expect(naming.kind).toBe("applied");
    services.service.invalidate();
    cache = (await loadTopicTreeCache(pool, tree.id))!;
    // Two sibling leaves of six notes: four of one join the other, which keeps its ID (a majority
    // of its new members are its own) and changes by 4/6; the last two go one each to two other
    // leaves (1/6 each, under the threshold), and the emptied leaf retires.
    const clustered = new Set(rebuildRows(cache));
    const notesOf = (id: string) =>
      getTopic(cache.state, id).items.filter((item) => clustered.has(item)).length;
    const leaves: string[] = [];
    walkTopics(cache.state, (node) => {
      if (node.children.length === 0 && node.id !== cache.state.rootId) leaves.push(node.id);
    });
    const into = leaves[0]!;
    const from = getTopic(cache.state, getTopic(cache.state, into).parentId!).children.find(
      (id) => id !== into && getTopic(cache.state, id).children.length === 0
    )!;
    const spill = leaves.filter((id) => id !== into && id !== from).slice(0, 2);
    expect([into, from, ...spill].map(notesOf)).toEqual([6, 6, 6, 6]);
    clusterOverride = mergedTree(cache, into, from, spill);
    // A structural configuration change asks for the rebuild (never judged, D39).
    current = topicTreeConfigWith({ leaf: { target: 3 } }, baseConfig);
    let rebuild: JsonObject | undefined;
    try {
      await services.triggers.request(topicJobTypes.build, tree.id, null, {
        debounce: immediateDebounce
      });
      [rebuild] = resultOf(await drain(), topicJobTypes.build);
    } finally {
      clusterOverride = null;
    }
    expect(rebuild).toMatchObject({ status: "applied", reason: "config", renamed: 1 });
    const topics = await pool.query<{
      id: string;
      title: string | null;
      state: string;
      source: string | null;
      retired: boolean;
    }>(
      `select id, title, name_state as state, name_source as source, retired_at is not null as retired
         from topics where tree_id = $1 and role = 'topic'`,
      [tree.id]
    );
    const row = (id: string) => topics.rows.find((entry) => entry.id === id)!;
    // The merged topic keeps its title as a provisional one until naming replaces it.
    expect(row(into)).toMatchObject({
      title: getTopic(cache.state, into).title,
      state: "provisional",
      source: "llm",
      retired: false
    });
    expect(row(from).retired).toBe(true);
    // Every other topic kept its members, and its name.
    expect(
      topics.rows
        .filter((entry) => !entry.retired && entry.state !== "named")
        .map((entry) => entry.id)
    ).toEqual([into]);
    // The naming job takes it at once: it waits for a name like a new topic.
    expect(await createTopicNamingRepository(pool).pendingNamingTopicIds(tree.id)).toEqual([into]);
    await expectReachable();
  });
});
