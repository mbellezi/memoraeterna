import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  PostgresSidecarManager,
  closePgPool,
  createPgPool,
  createTopicTreeRepository,
  resolvePostgresSidecarPaths,
  runMigrations,
  type PgPool
} from "@app/db";
import { ObjectNeighborhoodSchema, objectNeighborhoodLimits } from "@app/domain";
import { itemKey, placementRecord, topicRecord } from "@app/domain/topic-tree";

import { ObjectsService } from "./objects-service.js";

// F3 D43 and R30 on a real PostgreSQL database: `objects.neighborhood` draws the shown relations
// (applied, kept, suggested) between current notes and nothing else, ranks them, bounds them and
// adds the second ring at depth 2.
const workspace = resolve(import.meta.dirname, "../../../../..");
const sidecar = resolvePostgresSidecarPaths({ cwd: workspace, env: process.env });
const sidecarInstalled = existsSync(join(sidecar.binDir, "postgres"));

type Kind = "suggested" | "kept" | "applied" | "legacy" | "withdrawn" | "removed";

describe.skipIf(!sidecarInstalled)("objects.neighborhood on a real PostgreSQL database", () => {
  let workDir = "";
  let manager: PostgresSidecarManager | undefined;
  let pool: PgPool | undefined;
  /** The topics of the tree the placement tests use: Science > Biology > Sleep, Art > an unnamed topic. */
  const topic = {
    root: randomUUID(),
    science: randomUUID(),
    biology: randomUUID(),
    sleep: randomUUID(),
    art: randomUUID(),
    unnamed: randomUUID()
  };
  /** A chain of 12 topics below the root (a tree configured to a deeper cap than the default 7). */
  const deepChain = Array.from({ length: 12 }, () => randomUUID());

  beforeAll(async () => {
    workDir = await mkdtemp(join(tmpdir(), "memora-object-neighborhood-"));
    let connection: Awaited<ReturnType<PostgresSidecarManager["start"]>> | undefined;
    for (let attempt = 1; !connection; attempt += 1) {
      manager = new PostgresSidecarManager({
        binDir: sidecar.binDir,
        dataDir: join(workDir, `data-${attempt}`),
        database: "memora_object_neighborhood_test",
        user: "memora_object_neighborhood_test",
        password: `neighborhood-${randomUUID()}`,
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
    const trees = createTopicTreeRepository(pool);
    const tree = await trees.createTree({
      id: randomUUID(),
      rootId: topic.root,
      spaceKey: "test:neighborhood:256",
      embeddingProvider: "test",
      embeddingModel: "test",
      embeddingRuntime: "none",
      dimensions: 256,
      config: {},
      configHash: "test",
      seed: 1
    });
    const named = (id: string, parent: string, title: string | null) =>
      topicRecord(id, parent, {
        role: "topic",
        title,
        nameState: title ? "named" : "unnamed",
        nameSource: title ? "llm" : null,
        nameLanguage: title ? "en" : null
      });
    await trees.bootstrapSnapshot({
      treeId: tree.id,
      expectedGeneration: tree.generation,
      titleKey: "topics.changeSets.build",
      topics: [
        named(topic.science, topic.root, "Science"),
        named(topic.biology, topic.science, "Biology"),
        named(topic.sleep, topic.biology, "Sleep"),
        named(topic.art, topic.root, "Art"),
        named(topic.unnamed, topic.art, null),
        ...deepChain.map((id, level) =>
          named(id, level === 0 ? topic.root : deepChain[level - 1]!, `Level ${level + 1}`)
        )
      ],
      placements: []
    });
  }, 120_000);

  afterAll(async () => {
    if (pool) await closePgPool(pool);
    await manager?.stop().catch(() => undefined);
    if (workDir) await rm(workDir, { recursive: true, force: true });
  });

  beforeEach(async () => {
    const db = pool!;
    await db.query("delete from atomic_note_relations");
    await db.query("delete from atomic_notes");
    await db.query("delete from source_items");
  });

  /** A source with a document and a chunk, and a note on it with current evidence. */
  const seedNote = async (
    title: string,
    options: { superseded?: boolean; documentSuperseded?: boolean; language?: string } = {}
  ) => {
    const db = pool!;
    const sourceId = randomUUID(),
      documentId = randomUUID(),
      chunkId = randomUUID(),
      id = randomUUID();
    await db.query(`insert into source_items (id, type, title) values ($1, 'PersonalNote', $2)`, [
      sourceId,
      title
    ]);
    await db.query(
      `insert into documents (id, source_item_id, title, canonical_markdown, content_hash, metadata)
       values ($1, $2, $3, 'seed', $4, $5::jsonb)`,
      [
        documentId,
        sourceId,
        title,
        `hash-${documentId}`,
        JSON.stringify(options.documentSuperseded ? { supersededByDocumentId: randomUUID() } : {})
      ]
    );
    await db.query(
      `insert into chunks (id, document_id, source_item_id, chunk_index, content, content_hash)
       values ($1, $2, $3, 0, $4, $5)`,
      [chunkId, documentId, sourceId, `${title} passage.`, `chunk-${chunkId}`]
    );
    await db.query(
      `insert into atomic_notes (id, title, body_markdown, idea_statement, status,
         supersession_status, ownership, created_from_source_item_id, owning_source_item_id,
         evidence_chunk_id, generation_provider, generation_model, generation_runtime,
         generation_prompt_version, generation_key, language)
       values ($1, $2, $3, $4, 'active', $5, 'source', $6, $6, $7, 'seed', 'seed', 'local', 'seed', $8, $9)`,
      [
        id,
        title,
        `${title} body.`,
        `${title} idea.`,
        options.superseded ? "superseded" : "current",
        sourceId,
        chunkId,
        `key-${id}`,
        options.language ?? "und"
      ]
    );
    return id;
  };

  /** One relation between two notes in the state `kind`; the pair is stored sorted by ID. */
  const relate = async (
    from: string,
    to: string,
    kind: Kind,
    options: {
      type?: string;
      probability?: number | null;
      score?: number;
      /** Who gave a directed relation its direction (decision 31b); the typer's is a guess. */
      directionSource?: "typer" | "decider" | "owner";
    } = {}
  ) => {
    const [lo, hi] = from < to ? [from, to] : [to, from];
    const type = options.type ?? "supports";
    const directed = ["supports", "extends", "depends_on", "example_of", "clarifies"].includes(
      type
    );
    const legacy = kind === "legacy";
    const direction = legacy
      ? "unknown"
      : directed
        ? from === lo
          ? "lo_to_hi"
          : "hi_to_lo"
        : "symmetric";
    const row = (
      await pool!.query<{ id: string }>(
        `insert into atomic_note_relations (source_atomic_note_id, target_atomic_note_id,
           relation_type, direction, band, probability, final_score, explanation, status,
           vetoed_at, veto_source, matching_model, direction_source)
         values ($1, $2, $3, $4, $5, $6, $7, 'knowledge.relations.explanations.reranked', $8,
                 $9, $10, 'seed', $11)
         returning id`,
        [
          lo,
          hi,
          legacy ? "similar_to" : type,
          direction,
          legacy ? null : kind === "applied" ? "apply" : "suggest",
          legacy ? null : (options.probability ?? 0.5),
          options.score ?? 0.5,
          kind === "kept" ? "accepted" : kind === "removed" ? "rejected" : "pending_review",
          kind === "withdrawn" ? new Date() : null,
          kind === "withdrawn" ? "explainer" : null,
          !legacy && directed ? (options.directionSource ?? "typer") : null
        ]
      )
    ).rows[0]!;
    return row.id;
  };

  const service = () => new ObjectsService(() => pool!);

  /** A placement of a note (rank 0 primary, 1 secondary) through the topic tree's own writer. */
  const placeNote = async (note: string, topicId: string, rank: 0 | 1 = 0) => {
    const trees = createTopicTreeRepository(pool!);
    const tree = (await pool!.query<{ id: string }>("select id from topic_trees")).rows[0]!;
    const current = await trees.tree(tree.id);
    const result = await trees.applyChangeSet({
      treeId: tree.id,
      expectedGeneration: current!.generation,
      origin: "place",
      titleKey: "topics.changeSets.place",
      events: [
        {
          op: "item.place",
          item: itemKey("note", note),
          topicId,
          before: null,
          after: placementRecord(topicId, { rank })
        }
      ]
    });
    expect(result.kind).toBe("applied");
  };

  it("names the confidence of every edge, a pre-0056 row and a null probability included", async () => {
    const focus = await seedNote("Focus");
    const [high, medium, low, unknown, old] = await Promise.all(
      ["High", "Medium", "Low", "Unknown", "Old"].map((title) => seedNote(title))
    );
    const edges = {
      high: await relate(focus, high!, "kept", { probability: 0.91 }),
      medium: await relate(focus, medium!, "suggested", { probability: 0.7 }),
      low: await relate(focus, low!, "suggested", { probability: 0.3 }),
      unknown: await relate(focus, unknown!, "suggested", { probability: null }),
      // A row from before migration 0056: no band, no probability, no direction source.
      old: await relate(focus, old!, "legacy", { score: 0.8 })
    };
    await pool!.query(
      "update atomic_note_relations set band = null, probability = null, direction_source = null where id = $1",
      [edges.old]
    );
    // The seed helper stores 0.5 for a null probability; an uncalibrated decider stores none.
    await pool!.query("update atomic_note_relations set probability = null where id = $1", [
      edges.unknown
    ]);
    const answer = ObjectNeighborhoodSchema.parse(
      await service().neighborhood({ objectId: focus })
    );
    const byId = new Map(answer.edges.map((edge) => [edge.id, edge]));
    expect(byId.get(edges.high)).toMatchObject({ confidence: "high", state: "kept" });
    expect(byId.get(edges.medium)).toMatchObject({ confidence: "medium", state: "suggested" });
    expect(byId.get(edges.low)).toMatchObject({ confidence: "low" });
    expect(byId.get(edges.unknown)).toMatchObject({ confidence: "unknown", state: "suggested" });
    expect(byId.get(edges.old)).toMatchObject({
      confidence: "unknown",
      state: "applied",
      band: null
    });
    // The probability stays out of the answer: the confidence is a word.
    for (const edge of answer.edges) expect(edge).not.toHaveProperty("probability");
  });

  it("places each note by its primary placement: the area first, the topic last, null without one", async () => {
    const focus = await seedNote("Focus");
    const [sibling, nameless, secondary, unplaced] = await Promise.all(
      ["Sibling", "Nameless", "Secondary", "Unplaced"].map((title) => seedNote(title))
    );
    for (const note of [sibling!, nameless!, secondary!, unplaced!])
      await relate(focus, note, "suggested", { probability: 0.8 });
    await placeNote(focus, topic.sleep);
    await placeNote(sibling!, topic.art);
    await placeNote(nameless!, topic.unnamed);
    // A secondary placement (rank 1) is no place: the note is placed nowhere else.
    await placeNote(secondary!, topic.sleep, 1);
    const answer = ObjectNeighborhoodSchema.parse(
      await service().neighborhood({ objectId: focus })
    );
    const place = new Map(answer.nodes.map((node) => [node.title, node.place]));
    expect(place.get("Focus")).toEqual({
      topicId: topic.sleep,
      topicTitle: "Sleep",
      areaId: topic.science,
      areaTitle: "Science",
      pathIds: [topic.science, topic.biology, topic.sleep]
    });
    // A topic at depth 1 is its own area.
    expect(place.get("Sibling")).toEqual({
      topicId: topic.art,
      topicTitle: "Art",
      areaId: topic.art,
      areaTitle: "Art",
      pathIds: [topic.art]
    });
    // A topic that is not named yet has no title: null, and its area is still named.
    expect(place.get("Nameless")).toEqual({
      topicId: topic.unnamed,
      topicTitle: null,
      areaId: topic.art,
      areaTitle: "Art",
      pathIds: [topic.art, topic.unnamed]
    });
    expect(place.get("Secondary")).toBeNull();
    expect(place.get("Unplaced")).toBeNull();
  });

  it("gives a deep place its whole chain, the area first: a tree configured deeper than the default cap", async () => {
    const focus = await seedNote("Focus");
    const deep = await seedNote("Deep");
    await relate(focus, deep, "suggested", { probability: 0.8 });
    await placeNote(deep, deepChain[11]!);
    await placeNote(focus, topic.sleep);
    const answer = ObjectNeighborhoodSchema.parse(
      await service().neighborhood({ objectId: focus })
    );
    const place = answer.nodes.find((node) => node.title === "Deep")?.place;
    expect(place).toEqual({
      topicId: deepChain[11],
      topicTitle: "Level 12",
      areaId: deepChain[0],
      areaTitle: "Level 1",
      pathIds: deepChain
    });
    // The focus beside it is unharmed: one deep neighbour never fails the whole answer.
    expect(answer.nodes[0]?.place?.pathIds).toEqual([topic.science, topic.biology, topic.sleep]);
  });

  it("answers the focus and 40 neighbours for a note with 41 related notes, truncated, the same twice", async () => {
    expect(objectNeighborhoodLimits.nodes).toBe(41);
    const focus = await seedNote("Focus");
    for (let n = 0; n < 41; n += 1) {
      const related = await seedNote(`R${String(n).padStart(2, "0")}`);
      await relate(focus, related, "suggested", { probability: 0.95 - n / 100 });
    }
    const first = await service().neighborhood({ objectId: focus });
    const second = await service().neighborhood({ objectId: focus });
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
    const answer = ObjectNeighborhoodSchema.parse(first);
    expect(answer.nodes).toHaveLength(41);
    expect(answer.nodes.filter((node) => node.depth === 1)).toHaveLength(40);
    expect(answer.nodes.at(-1)?.title).toBe("R39");
    expect(answer).toMatchObject({ neighbourTotal: 41, truncated: true });
    // The ceiling of the input is the same 41 nodes.
    await expect(service().neighborhood({ objectId: focus, limit: 42 })).rejects.toThrow();
  });

  it("answers null for a note that does not exist", async () => {
    expect(await service().neighborhood({ objectId: randomUUID() })).toBeNull();
  });

  it("draws applied, kept and suggested relations, ranked, and no other; a suggestion says so", async () => {
    const focus = await seedNote("Focus", { language: "en" });
    const [a, b, c, d, e, g, h] = await Promise.all(
      ["A", "B", "C", "D", "E", "G", "H"].map((title) =>
        seedNote(title, {
          superseded: title === "G",
          documentSuperseded: title === "H"
        })
      )
    );
    const suggestion = await relate(focus, a!, "suggested", { probability: 0.6 });
    const kept = await relate(b!, focus, "kept", {
      probability: 0.9,
      type: "extends",
      directionSource: "owner"
    });
    const legacy = await relate(focus, c!, "legacy", { score: 0.8 });
    await relate(focus, d!, "withdrawn", { probability: 0.99 });
    await relate(focus, e!, "removed", { probability: 0.99 });
    // The endpoint is an earlier version, or its evidence is no longer current: never drawn.
    await relate(focus, g!, "applied", { probability: 0.99 });
    await relate(focus, h!, "applied", { probability: 0.99 });
    // A relation between two neighbours is drawn too, as an edge among the chosen nodes.
    const among = await relate(a!, c!, "applied", { type: "contradicts", probability: 0.7 });

    const answer = ObjectNeighborhoodSchema.parse(
      await service().neighborhood({ objectId: focus })
    );
    expect(answer.focus).toBe(focus);
    expect(answer.depth).toBe(1);
    // Ranked by probability, the unknown (legacy) last; the focus first.
    expect(answer.nodes.map((node) => [node.title, node.depth])).toEqual([
      ["Focus", 0],
      ["B", 1],
      ["A", 1],
      ["C", 1]
    ]);
    expect(answer.nodes[0]).toMatchObject({ language: "en", ideaStatement: "Focus idea." });
    expect(answer.nodes[1]).toMatchObject({ language: null });
    const byId = new Map(answer.edges.map((edge) => [edge.id, edge]));
    expect([...byId.keys()].sort()).toEqual([suggestion, kept, legacy, among].sort());
    // The typer's guess is never drawn (decision 31b): the suggestion is a line, the owner's is an arrow.
    expect(byId.get(suggestion)).toMatchObject({
      state: "suggested",
      band: "suggest",
      type: "supports",
      direction: "unknown"
    });
    expect(byId.get(kept)).toMatchObject({
      state: "kept",
      type: "extends",
      direction: b! < focus ? "lo_to_hi" : "hi_to_lo"
    });
    expect(byId.get(legacy)).toMatchObject({
      state: "applied",
      band: null,
      direction: "unknown",
      type: "similar_to"
    });
    expect(byId.get(among)).toMatchObject({
      state: "applied",
      direction: "symmetric",
      type: "contradicts"
    });
    // The canonical pair: lo < hi, and the direction reads from the stored pair.
    for (const edge of answer.edges) expect(edge.lo < edge.hi).toBe(true);
    expect(answer.neighbourTotal).toBe(3);
    expect(answer.truncated).toBe(false);
  });

  it("draws nothing around a note that is not current, and only the focus for a lone note", async () => {
    const earlier = await seedNote("Earlier", { superseded: true });
    const other = await seedNote("Other");
    await relate(earlier, other, "applied");
    expect(await service().neighborhood({ objectId: earlier })).toMatchObject({
      nodes: [{ id: earlier, depth: 0 }],
      edges: [],
      neighbourTotal: 0,
      truncated: false
    });
    expect(await service().neighborhood({ objectId: other })).toMatchObject({
      nodes: [{ id: other, depth: 0 }],
      edges: []
    });
  });

  it("bounds the nodes and says how many related notes were left out", async () => {
    const focus = await seedNote("Focus");
    for (let n = 0; n < 6; n += 1) {
      const note = await seedNote(`N${n}`);
      await relate(focus, note, "suggested", { probability: 0.9 - n / 20 });
    }
    const answer = await service().neighborhood({ objectId: focus, limit: 4 });
    expect(answer!.nodes.map((node) => node.title)).toEqual(["Focus", "N0", "N1", "N2"]);
    expect(answer).toMatchObject({ neighbourTotal: 6, truncated: true });
    const alone = await service().neighborhood({ objectId: focus, limit: 1 });
    expect(alone).toMatchObject({
      nodes: [{ id: focus }],
      edges: [],
      neighbourTotal: 6,
      truncated: true
    });
  });

  it("adds the neighbours of the strongest notes at depth 2, once, and never the focus", async () => {
    const focus = await seedNote("Focus");
    const a = await seedNote("A");
    const b = await seedNote("B");
    const x = await seedNote("X");
    const y = await seedNote("Y");
    const hidden = await seedNote("Hidden");
    await relate(focus, a, "suggested", { probability: 0.9 });
    await relate(focus, b, "kept", { probability: 0.8 });
    await relate(a, x, "suggested", { probability: 0.7 });
    await relate(b, x, "suggested", { probability: 0.95 });
    await relate(b, y, "applied", { probability: 0.6 });
    await relate(a, hidden, "withdrawn", { probability: 0.99 });
    const one = await service().neighborhood({ objectId: focus, depth: 1 });
    expect(one!.nodes.map((node) => node.title)).toEqual(["Focus", "A", "B"]);

    const two = ObjectNeighborhoodSchema.parse(
      await service().neighborhood({ objectId: focus, depth: 2 })
    );
    expect(two.depth).toBe(2);
    expect(two.nodes.map((node) => [node.title, node.depth])).toEqual([
      ["Focus", 0],
      ["A", 1],
      ["B", 1],
      ["X", 2],
      ["Y", 2]
    ]);
    // Every shown relation among the chosen nodes: focus-A, focus-B, A-X, B-X, B-Y.
    expect(two.edges).toHaveLength(5);
    expect(two.neighbourTotal).toBe(2);
    expect(two.truncated).toBe(false);
  });

  it("never draws a note the focus is related to as a second-ring note, even one the bound left out", async () => {
    const focus = await seedNote("Focus");
    const near = await Promise.all(["N0", "N1", "N2", "N3"].map((title) => seedNote(title)));
    // Past the first ring's page (limit 5 keeps four relations of the focus, three of them drawn).
    const beyond = await seedNote("Beyond");
    const further = await seedNote("Further");
    for (const [n, note] of near.entries())
      await relate(focus, note, "suggested", { probability: 0.9 - n / 20 });
    await relate(focus, beyond, "suggested", { probability: 0.4 });
    // Beyond is a direct relation of the focus AND the strongest relation of N0; Further is not.
    await relate(near[0]!, beyond, "applied", { probability: 0.95 });
    await relate(near[0]!, further, "applied", { probability: 0.3 });
    const answer = ObjectNeighborhoodSchema.parse(
      await service().neighborhood({ objectId: focus, depth: 2, limit: 5 })
    );
    expect(answer.nodes.map((node) => [node.title, node.depth])).toEqual([
      ["Focus", 0],
      ["N0", 1],
      ["N1", 1],
      ["N2", 1],
      ["Further", 2]
    ]);
    // Every depth-2 note is two steps away: none has a relation of its own to the focus.
    const ring = new Set(answer.nodes.filter((node) => node.depth === 2).map((node) => node.id));
    for (const edge of answer.edges) expect(ring.has(edge.lo) && edge.hi === focus).toBe(false);
    for (const edge of answer.edges) expect(ring.has(edge.hi) && edge.lo === focus).toBe(false);
  });

  it("does not let first-ring notes use up a seed's second-ring slots", async () => {
    const focus = await seedNote("Focus");
    const seed = await seedNote("Seed");
    await relate(focus, seed, "kept", { probability: 0.99 });
    // The seed's twelve strongest relations are other first-ring notes; its thirteenth is new.
    for (let n = 0; n < 12; n += 1) {
      const sibling = await seedNote(`S${n}`);
      await relate(focus, sibling, "suggested", { probability: 0.8 - n / 100 });
      await relate(seed, sibling, "applied", { probability: 0.9 - n / 100 });
    }
    const fresh = await seedNote("Fresh");
    await relate(seed, fresh, "applied", { probability: 0.2 });
    const answer = ObjectNeighborhoodSchema.parse(
      await service().neighborhood({ objectId: focus, depth: 2 })
    );
    const byTitle = new Map(answer.nodes.map((node) => [node.title, node.depth]));
    expect(byTitle.get("Fresh")).toBe(2);
    expect(byTitle.get("S0")).toBe(1);
    expect(answer.nodes.filter((node) => node.depth === 1)).toHaveLength(13);
  });
});
