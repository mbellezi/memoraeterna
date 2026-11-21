import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import {
  RelationDetailInputSchema,
  RelationDetailResultSchema,
  relationExplanationSentinel
} from "@app/domain";
import { itemKey, placementRecord, topicRecord } from "@app/domain/topic-tree";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { closePgPool, createPgPool, type PgPool } from "../client.js";
import { runMigrations } from "../migrations.js";
import { PostgresSidecarManager, resolvePostgresSidecarPaths } from "../sidecar/index.js";
import {
  relationExplanationPlan,
  relationExplanationWriterHash
} from "./relationExplanationRepository.js";
import {
  createRelationDetailRepository,
  relationDetailStatements
} from "./relationDetailRepository.js";
import { createTopicTreeRepository } from "./topicTreeRepository.js";

// `objects.relationDetail` on a real PostgreSQL (F6 T186, ND14): a kept relation with both passages,
// a stored writer and probability 0.91; a suggestion with no explanation and a null probability; a
// typer-guessed direction (never shown); a relation from before migration 0056 (no band, no
// probability, no decider, no direction source); the ids that are no shown relation; the other note's
// path; and the order and the limit of a batch.
const workspace = resolve(import.meta.dirname, "../../../..");
const migrationsFolder = join(workspace, "packages/db/drizzle");
const sidecar = resolvePostgresSidecarPaths({ cwd: workspace, env: process.env });
const sidecarInstalled = existsSync(join(sidecar.binDir, "postgres"));

describe.skipIf(!sidecarInstalled)("objects.relationDetail on a real database", () => {
  let workDir = "";
  let manager: PostgresSidecarManager;
  let pool: PgPool;
  let detail: ReturnType<typeof createRelationDetailRepository>;

  const rootId = randomUUID();
  const topic = { alpha: randomUUID(), gamma: randomUUID() };
  const source = randomUUID();
  const noteKeys = ["a", "b", "c", "d", "e", "s"] as const;
  type NoteKey = (typeof noteKeys)[number];
  const n = Object.fromEntries(noteKeys.map((key) => [key, randomUUID()])) as Record<
    NoteKey,
    string
  >;
  const chunk = Object.fromEntries(noteKeys.map((key) => [key, randomUUID()])) as Record<
    NoteKey,
    string
  >;
  const ideaOf = (key: NoteKey) => `Idea of ${key.toUpperCase()}.`;
  const hashOf = (key: NoteKey) => `hash-${key}`;
  const rel: Record<string, string> = {};

  async function note(key: NoteKey, superseded = false): Promise<void> {
    await pool.query(
      `insert into atomic_notes (id, title, body_markdown, idea_statement, status,
         supersession_status, ownership, created_from_source_item_id, owning_source_item_id,
         evidence_chunk_id, generation_provider, generation_model, generation_runtime,
         generation_prompt_version, generation_key, language)
       values ($1::uuid, $2, 'Body.', $3, 'active', $4, 'source', $5, $5, $6, 'seed', 'seed',
         'local', 'seed', $1::uuid::text, 'en')`,
      [
        n[key],
        key.toUpperCase(),
        ideaOf(key),
        superseded ? "superseded" : "current",
        source,
        chunk[key]
      ]
    );
  }

  interface Seed {
    key: string;
    x: NoteKey;
    y: NoteKey;
    type: string | null;
    direction: "lo_to_hi" | "hi_to_lo" | "symmetric" | "unknown";
    directionSource: "typer" | "decider" | "owner" | null;
    band: "apply" | "suggest" | null;
    probability: number | null;
    status?: "accepted" | "pending_review" | "rejected";
    vetoed?: boolean;
    deciderKey?: string | null;
    explanation?: string;
  }

  async function relate(seed: Seed): Promise<void> {
    const [lo, hi] = n[seed.x] < n[seed.y] ? [n[seed.x], n[seed.y]] : [n[seed.y], n[seed.x]];
    const row = await pool.query<{ id: string }>(
      `insert into atomic_note_relations (source_atomic_note_id, target_atomic_note_id, relation_type,
         direction, direction_source, band, probability, final_score, explanation, status,
         vetoed_at, veto_source, decider_key, matching_model)
       values ($1, $2, $3, $4, $5, $6, $7::float4, 0.5, $8, $9, $10, $11, $12, 'seed') returning id`,
      [
        lo,
        hi,
        seed.type,
        seed.direction,
        seed.directionSource,
        seed.band,
        seed.probability,
        seed.explanation ?? "knowledge.relations.explanations.pending",
        seed.status ?? "pending_review",
        seed.vetoed ? new Date() : null,
        seed.vetoed ? "explainer" : null,
        seed.deciderKey ?? null
      ]
    );
    rel[seed.key] = row.rows[0]!.id;
  }

  /** The key a written explanation of a relation is stored under for the notes as seeded. */
  function keyFor(id: string, x: NoteKey, y: NoteKey, subject: NoteKey | null): string {
    const fact = (key: NoteKey) => ({
      id: n[key],
      title: key.toUpperCase(),
      ideaStatement: ideaOf(key),
      passage: { contentHash: hashOf(key) }
    });
    void id;
    return relationExplanationPlan({
      type: "supports",
      semanticSourceId: subject ? n[subject] : null,
      language: "en",
      a: fact(x),
      b: fact(y)
    }).inputHash;
  }

  async function written(
    relationId: string,
    text: string,
    inputHash: string,
    runtime: string,
    model: string
  ): Promise<void> {
    await pool.query(
      `insert into atomic_note_relation_explanations
         (relation_id, text, input_hash, prompt_version, provider, model, runtime, language, written_at)
       values ($1, $2, $3, 'v-test', 'p', $4, $5, 'en', timestamptz '2026-11-19 23:14:00+00')`,
      [relationId, text, inputHash, model, runtime]
    );
  }

  beforeAll(async () => {
    workDir = await mkdtemp(join(tmpdir(), "memora-relation-detail-"));
    let connection: Awaited<ReturnType<PostgresSidecarManager["start"]>> | undefined;
    for (let attempt = 1; !connection; attempt += 1) {
      manager = new PostgresSidecarManager({
        binDir: sidecar.binDir,
        dataDir: join(workDir, `data-${attempt}`),
        database: "memora_relation_detail_test",
        user: "memora_relation_detail_test",
        password: `relation-detail-${randomUUID()}`,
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
    detail = createRelationDetailRepository(pool);

    await pool.query(
      `insert into source_items (id, type, title, language, content_hash)
       values ($1, 'Book', 'Sleep', 'en', 'content-s1')`,
      [source]
    );
    const doc = randomUUID();
    await pool.query(
      `insert into documents (id, source_item_id, title, canonical_markdown, content_hash)
       values ($1, $2, 'Doc', 'seed', 'doc-hash')`,
      [doc, source]
    );
    for (const [index, key] of noteKeys.entries())
      await pool.query(
        `insert into chunks (id, document_id, source_item_id, chunk_index, content, content_hash)
         values ($1, $2, $3, $4, $5, $6)`,
        [
          chunk[key],
          doc,
          source,
          index,
          `**Passage** of [${key.toUpperCase()}](https://example.test) restores focus.`,
          hashOf(key)
        ]
      );
    for (const key of ["a", "b", "c", "d", "e"] as const) await note(key);
    await note("s", true);

    const trees = createTopicTreeRepository(pool);
    const tree = await trees.createTree({
      id: randomUUID(),
      rootId,
      spaceKey: "test:detail:256",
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
    // Root -> Alpha area -> Gamma. A sits in Gamma, E directly in Alpha area, B waits in Unsorted
    // (the root), C and D are not placed, and D has a secondary placement only.
    await trees.bootstrapSnapshot({
      treeId: tree.id,
      expectedGeneration: tree.generation,
      titleKey: "topics.changeSets.build",
      topics: [named(topic.alpha, rootId, "Alpha area"), named(topic.gamma, topic.alpha, "Gamma")],
      placements: [
        { item: itemKey("note", n.a), placement: placementRecord(topic.gamma) },
        { item: itemKey("note", n.e), placement: placementRecord(topic.alpha) },
        { item: itemKey("note", n.b), placement: placementRecord(rootId) },
        { item: itemKey("note", n.d), placement: placementRecord(topic.gamma, { rank: 1 }) }
      ]
    });

    // K: kept by the owner (the lower note is the subject, given by the owner), probability 0.91.
    await relate({
      key: "kept",
      x: "a",
      y: "b",
      type: "supports",
      direction: "lo_to_hi",
      directionSource: "owner",
      band: "apply",
      probability: 0.91,
      status: "accepted",
      deciderKey: "decider-kept"
    });
    // S: a suggestion with no explanation and no stored probability.
    await relate({
      key: "suggested",
      x: "a",
      y: "c",
      type: "same_as",
      direction: "symmetric",
      directionSource: null,
      band: "suggest",
      probability: null,
      deciderKey: "decider-suggested-key"
    });
    // T: the typer's guess of a direction: stored, never shown.
    await relate({
      key: "typer",
      x: "a",
      y: "d",
      type: "supports",
      direction: "lo_to_hi",
      directionSource: "typer",
      band: "apply",
      probability: 0.64,
      deciderKey: "decider-typer"
    });
    // L: from before migration 0056: no band, no probability, no decider, no direction source.
    await relate({
      key: "legacy",
      x: "b",
      y: "c",
      type: "supports",
      direction: "hi_to_lo",
      directionSource: null,
      band: null,
      probability: null,
      explanation: "Legacy prose written by the first matcher."
    });
    await relate({
      key: "legacyUnknown",
      x: "b",
      y: "d",
      type: "related",
      direction: "unknown",
      directionSource: null,
      band: null,
      probability: null
    });
    // Never shown: removed by the owner, withdrawn by a veto, and to an earlier version of a note.
    await relate({
      key: "removed",
      x: "c",
      y: "d",
      type: "same_as",
      direction: "symmetric",
      directionSource: null,
      band: "apply",
      probability: 0.9,
      status: "rejected"
    });
    await relate({
      key: "withdrawn",
      x: "b",
      y: "e",
      type: "same_as",
      direction: "symmetric",
      directionSource: null,
      band: "apply",
      probability: 0.9,
      vetoed: true
    });
    await relate({
      key: "earlier",
      x: "a",
      y: "s",
      type: "same_as",
      direction: "symmetric",
      directionSource: null,
      band: "apply",
      probability: 0.9
    });

    // The kept relation's written explanation is current; the suggestion's row caches the
    // sentinel; the typer relation's is stale (its inputs changed since it was written).
    const subject = n.a < n.b ? "a" : "b";
    await written(
      rel.kept!,
      "A restores what B says.",
      keyFor(rel.kept!, "a", "b", subject),
      "mlx",
      "qwen-local"
    );
    await written(
      rel.suggested!,
      relationExplanationSentinel,
      "whatever",
      "remote",
      "remote-model"
    );
    await written(rel.typer!, "Stale text.", "an-old-key", "remote", "remote-model");

    // The owner's decision time: the latest kept or removed event counts, other events do not.
    const run = await pool.query<{ id: string }>(
      "insert into relation_match_runs (kind) values ('review') returning id"
    );
    for (const [kind, at] of [
      ["suggested", "2026-11-01 08:00:00+00"],
      ["kept", "2026-11-10 10:00:00+00"],
      ["typed", "2026-11-12 09:00:00+00"]
    ] as const)
      await pool.query(
        `insert into relation_events (run_id, relation_kind, relation_id, pair_key, kind, at)
         values ($1, 'note', $2, 'k', $3, $4::timestamptz)`,
        [run.rows[0]!.id, rel.kept, kind, at]
      );
  }, 180_000);

  afterAll(async () => {
    if (pool) await closePgPool(pool).catch(() => undefined);
    await manager?.stop().catch(() => undefined);
    if (workDir) await rm(workDir, { recursive: true, force: true });
  });

  const keyOf = (id: string) => Object.entries(rel).find(([, value]) => value === id)?.[0];
  const noteKeyOf = (id: string) => Object.entries(n).find(([, value]) => value === id)?.[0];
  const missingId = randomUUID();

  it("answers a kept relation with both passages, the stored writer and probability 0.91", async () => {
    const answer = await detail.read({ relationIds: [rel.kept!] }, { contentLanguage: "en" });
    expect(answer.missing).toEqual([]);
    const relation = answer.relations[0]!;
    const [lo, hi] = n.a < n.b ? (["a", "b"] as const) : (["b", "a"] as const);
    expect(relation).toMatchObject({
      id: rel.kept,
      kind: "note",
      lo: n[lo],
      hi: n[hi],
      direction: "lo_to_hi",
      type: "supports",
      state: "kept",
      confidence: "high",
      probability: 0.91,
      decider: { key: "owner", kind: "owner" },
      ownerVerdictAt: "2026-11-10T10:00:00.000Z",
      explanation: "A restores what B says.",
      writer: { kind: "local", model: "qwen-local", writtenAt: "2026-11-19T23:14:00.000Z" },
      directionShown: true,
      otherPath: null
    });
    for (const [side, key] of [
      ["lo", lo],
      ["hi", hi]
    ] as const)
      expect(relation.passages[side]).toEqual({
        sourceId: source,
        chunkId: chunk[key],
        excerpt: `Passage of ${key.toUpperCase()} restores focus.`,
        anchor: `passage=${chunk[key]}`
      });
    expect(RelationDetailResultSchema.parse(answer)).toEqual(answer);
  });

  it("answers a suggestion with no explanation and a null probability as confidence unknown", async () => {
    const [relation] = (await detail.read({ relationIds: [rel.suggested!] })).relations;
    expect(relation).toMatchObject({
      state: "suggested",
      direction: "symmetric",
      directionShown: false,
      probability: null,
      confidence: "unknown",
      // The sentinel row caches the writer's verdict, it is no explanation.
      explanation: null,
      writer: null,
      ownerVerdictAt: null,
      decider: { key: "decider-suggested-key", kind: "model" }
    });
  });

  it("never shows a typer-guessed direction, and reads a stale written explanation as none", async () => {
    const [relation] = (await detail.read({ relationIds: [rel.typer!] })).relations;
    expect(relation).toMatchObject({
      direction: "unknown",
      directionShown: false,
      state: "applied",
      probability: 0.64,
      confidence: "medium",
      explanation: null,
      writer: null
    });
  });

  it("reads a row from before migration 0056 with every field defined", async () => {
    const answer = await detail.read({ relationIds: [rel.legacy!, rel.legacyUnknown!] });
    expect(answer.missing).toEqual([]);
    const byKey = new Map(answer.relations.map((relation) => [keyOf(relation.id), relation]));
    // No band, no probability, no decider: a connection (applied), confidence unknown, the stored
    // direction as it was decided, the decider unknown, no time, no writer for the stored prose.
    expect(byKey.get("legacy")).toMatchObject({
      state: "applied",
      direction: "hi_to_lo",
      directionShown: true,
      probability: null,
      confidence: "unknown",
      decider: { key: "unknown", kind: "unknown" },
      ownerVerdictAt: null,
      explanation: "Legacy prose written by the first matcher.",
      writer: null
    });
    expect(byKey.get("legacyUnknown")).toMatchObject({
      state: "applied",
      direction: "unknown",
      directionShown: false,
      probability: null,
      confidence: "unknown"
    });
    for (const relation of answer.relations) {
      for (const field of [
        "direction",
        "state",
        "confidence",
        "decider",
        "passages",
        "directionShown"
      ] as const)
        expect(relation[field], field).not.toBeNull();
      expect(typeof relation.directionShown).toBe("boolean");
    }
    expect(RelationDetailResultSchema.parse(answer)).toEqual(answer);
  });

  it("lists the ids that are no shown relation in missing, in the order asked", async () => {
    const answer = await detail.read({
      relationIds: [
        rel.removed!,
        rel.suggested!,
        missingId,
        rel.withdrawn!,
        rel.kept!,
        rel.earlier!
      ]
    });
    expect(answer.relations.map((relation) => keyOf(relation.id))).toEqual(["suggested", "kept"]);
    expect(answer.missing).toEqual([rel.removed, missingId, rel.withdrawn, rel.earlier]);
  });

  it("gives the other note's path from the note the card is read from", async () => {
    const fromB = await detail.read({ relationIds: [rel.kept!], noteId: n.b });
    // The other endpoint is A, placed in Gamma under Alpha area.
    expect(fromB.relations[0]!.otherPath).toEqual(["Alpha area", "Gamma"]);
    // The other endpoint is B, waiting in Unsorted: no place.
    expect(
      (await detail.read({ relationIds: [rel.kept!], noteId: n.a })).relations[0]!.otherPath
    ).toBeNull();
    // Unplaced, secondary-only placements and a note that is no endpoint have no path.
    const batch = await detail.read({
      relationIds: [rel.suggested!, rel.typer!, rel.legacy!],
      noteId: n.a
    });
    expect(Object.fromEntries(batch.relations.map((r) => [keyOf(r.id), r.otherPath]))).toEqual({
      suggested: null,
      typer: null,
      legacy: null
    });
    const outsider = await detail.read({ relationIds: [rel.kept!], noteId: n.e });
    expect(outsider.relations[0]!.otherPath).toBeNull();
    // E (directly under Alpha area) as the other endpoint of a shown relation: one level.
    await relate({
      key: "toE",
      x: "c",
      y: "e",
      type: "same_as",
      direction: "symmetric",
      directionSource: null,
      band: "apply",
      probability: 0.7
    });
    try {
      const fromC = await detail.read({ relationIds: [rel.toE!], noteId: n.c });
      expect(fromC.relations[0]!.otherPath).toEqual(["Alpha area"]);
      expect(noteKeyOf(fromC.relations[0]!.lo)).toBeDefined();
    } finally {
      await pool.query("delete from atomic_note_relations where id = $1", [rel.toE]);
    }
  });

  it("reads by primary keys and the indexes of the relation, its events and the placements", async () => {
    // With sequential scans disabled the planner uses an index wherever one can serve the lookup:
    // a table scan left in the plan names a lookup no index serves.
    const client = await pool.connect();
    try {
      await client.query("begin");
      await client.query("set local enable_seqscan = off");
      const plan = async (text: string, values: unknown[]) =>
        (await client.query<{ "QUERY PLAN": string }>(`explain ${text}`, values)).rows
          .map((row) => row["QUERY PLAN"])
          .join("\n");
      const detailPlan = await plan(relationDetailStatements.detail, [[rel.kept, rel.typer]]);
      const pathPlan = await plan(relationDetailStatements.path, [[rel.kept], [n.a]]);
      expect(detailPlan).toMatch(/relation_events_relation_idx/u);
      expect(`${detailPlan}\n${pathPlan}`).not.toMatch(
        /Seq Scan on (atomic_note_relations|atomic_notes|chunks|relation_events|topic_placements)\b/u
      );
      await client.query("rollback");
    } finally {
      client.release();
    }
  });

  describe("a written explanation counts only while it is current (F3 D22, judged here as the Note page does)", () => {
    const explanation = async (options: Parameters<typeof detail.read>[1]) =>
      (await detail.read({ relationIds: [rel.kept!] }, options)).relations[0]!;
    const subject = () => (n.a < n.b ? "a" : "b");
    const setKey = (key: string) =>
      pool.query(
        "update atomic_note_relation_explanations set input_hash = $2 where relation_id = $1",
        [rel.kept, key]
      );
    const writerA = { promptRevision: "prompt-1", model: "model-1" };
    const writerB = { promptRevision: "prompt-1", model: "model-2" };

    it("reads a current one, and the same facts from any writer while the writer is unknown", async () => {
      expect(await explanation({ contentLanguage: "en" })).toMatchObject({
        explanation: "A restores what B says.",
        writer: { kind: "local", model: "qwen-local" }
      });
      expect(await explanation({ contentLanguage: "en", explanationWriter: null })).toMatchObject({
        explanation: "A restores what B says."
      });
    });

    it("reads one written in another content language as none", async () => {
      expect(await explanation({ contentLanguage: "pt-BR" })).toMatchObject({
        explanation: null,
        writer: null
      });
    });

    it("reads one as none when the content language is not known", async () => {
      expect(await explanation({})).toMatchObject({ explanation: null, writer: null });
      expect(await explanation({ contentLanguage: null })).toMatchObject({
        explanation: null,
        writer: null
      });
    });

    it("reads one by another writer as none, and by the writer of now as current", async () => {
      const original = keyFor(rel.kept!, "a", "b", subject());
      await setKey(`${original}.${relationExplanationWriterHash(writerA)}`);
      try {
        expect(
          await explanation({ contentLanguage: "en", explanationWriter: writerA })
        ).toMatchObject({ explanation: "A restores what B says." });
        expect(
          await explanation({ contentLanguage: "en", explanationWriter: writerB })
        ).toMatchObject({ explanation: null, writer: null });
        // A key that names no writer (a facts-only key) is not the key of a known writer either.
        await setKey(original);
        expect(
          await explanation({ contentLanguage: "en", explanationWriter: writerA })
        ).toMatchObject({ explanation: null, writer: null });
      } finally {
        await setKey(original);
      }
    });

    it("never writes or rewrites: the stored row is as it was after every read", async () => {
      const before = await pool.query(
        "select * from atomic_note_relation_explanations order by relation_id"
      );
      await explanation({ contentLanguage: "pt-BR" });
      await explanation({ contentLanguage: "en", explanationWriter: writerB });
      const after = await pool.query(
        "select * from atomic_note_relation_explanations order by relation_id"
      );
      expect(after.rows).toEqual(before.rows);
    });
  });

  it("finds a relation and its other path by upper-case ids, which the input reads as lower case", async () => {
    const input = RelationDetailInputSchema.parse({
      relationIds: [rel.kept!.toUpperCase()],
      noteId: n.b.toUpperCase()
    });
    expect(input).toEqual({ relationIds: [rel.kept], noteId: n.b });
    const answer = await detail.read(input);
    expect(answer.missing).toEqual([]);
    expect(answer.relations[0]).toMatchObject({ id: rel.kept, otherPath: ["Alpha area", "Gamma"] });
    // An id that is no relation is echoed in lower case.
    const absent = RelationDetailInputSchema.parse({ relationIds: [missingId.toUpperCase()] });
    expect((await detail.read(absent)).missing).toEqual([missingId]);
  });

  it("gives the latest time the owner kept or removed a relation, whatever the order of the events", async () => {
    await relate({
      key: "verdicts",
      x: "d",
      y: "e",
      type: "same_as",
      direction: "symmetric",
      directionSource: null,
      band: "apply",
      probability: 0.7
    });
    try {
      const run = await pool.query<{ id: string }>(
        "insert into relation_match_runs (kind) values ('review') returning id"
      );
      // Inserted out of order; a later automatic event does not count.
      for (const [kind, at] of [
        ["kept", "2026-11-06 10:00:00+00"],
        ["removed", "2026-11-04 10:00:00+00"],
        ["kept", "2026-11-02 10:00:00+00"],
        ["suggested", "2026-11-20 10:00:00+00"]
      ] as const)
        await pool.query(
          `insert into relation_events (run_id, relation_kind, relation_id, pair_key, kind, at)
           values ($1, 'note', $2, 'v', $3, $4::timestamptz)`,
          [run.rows[0]!.id, rel.verdicts, kind, at]
        );
      const [relation] = (await detail.read({ relationIds: [rel.verdicts!] })).relations;
      expect(relation!.ownerVerdictAt).toBe("2026-11-06T10:00:00.000Z");
    } finally {
      await pool.query("delete from relation_events where relation_id = $1", [rel.verdicts]);
      await pool.query("delete from atomic_note_relations where id = $1", [rel.verdicts]);
    }
  });

  it("holds the type within the bound the Note page uses: the database refuses any other", async () => {
    // `relation_type` is checked against the closed vocabulary, so no stored type can exceed the
    // schema's 40 characters and sink the rest of a batch.
    await expect(
      relate({
        key: "oddType",
        x: "c",
        y: "e",
        type: "x".repeat(41),
        direction: "symmetric",
        directionSource: null,
        band: "apply",
        probability: 0.5
      })
    ).rejects.toThrow(/atomic_note_relations_values|check constraint/u);
  });
});
