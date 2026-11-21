import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { NotePageRelationsSchema } from "@app/domain";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { closePgPool, createPgPool, type PgPool } from "../client.js";
import { runMigrations } from "../migrations.js";
import { PostgresSidecarManager, resolvePostgresSidecarPaths } from "../sidecar/index.js";
import { createNotePageRepository } from "./notePageRepository.js";

// `decidedAt` of a note's relations (ND1) on a real PostgreSQL: the owner's Keep, the automatic veto,
// the decider's verdict, and no time at all for a relation from before migration 0056.
const workspace = resolve(import.meta.dirname, "../../../..");
const sidecar = resolvePostgresSidecarPaths({ cwd: workspace, env: process.env });
const sidecarInstalled = existsSync(join(sidecar.binDir, "postgres"));

describe.skipIf(!sidecarInstalled)("notes.page decidedAt on a real database", () => {
  let workDir = "";
  let manager: PostgresSidecarManager;
  let pool: PgPool;
  let runId = "";
  const centre = randomUUID();
  const cases = {} as Record<string, { relationId: string; other: string }>;

  /** A note with current evidence: a source, a document and a chunk. */
  async function seedNote(id: string, title: string): Promise<void> {
    const sourceId = randomUUID();
    const documentId = randomUUID();
    const chunkId = randomUUID();
    await pool.query(`insert into source_items (id, type, title) values ($1, 'PersonalNote', $2)`, [
      sourceId,
      title
    ]);
    await pool.query(
      `insert into documents (id, source_item_id, title, canonical_markdown, content_hash)
       values ($1, $2, $3, 'seed', $4)`,
      [documentId, sourceId, title, `hash-${documentId}`]
    );
    await pool.query(
      `insert into chunks (id, document_id, source_item_id, chunk_index, content, content_hash)
       values ($1, $2, $3, 0, $4, $5)`,
      [chunkId, documentId, sourceId, `${title} passage.`, `chunk-${chunkId}`]
    );
    await pool.query(
      `insert into atomic_notes (id, title, body_markdown, idea_statement, status,
         supersession_status, ownership, created_from_source_item_id, owning_source_item_id,
         evidence_chunk_id, generation_provider, generation_model, generation_runtime,
         generation_prompt_version, generation_key)
       values ($1, $2, 'Body.', $2, 'active', 'current', 'source', $3, $3, $4, 'seed', 'seed',
               'local', 'seed', $5)`,
      [id, title, sourceId, chunkId, `key-${id}`]
    );
  }

  interface RelationSeed {
    status: "pending_review" | "accepted";
    /** Null is a relation from before migration 0056: no band, no decider. */
    band: "apply" | "suggest" | null;
    vetoedAt?: string;
    deciderKey?: string;
    /** A decision row, with the two directions' times. */
    decision?: { loToHi: string; hiToLo: string };
    /** Another decider's row for the same pair, later than the relation's own decider's. */
    otherDecision?: { key: string; at: string };
    keptAt?: string[];
  }

  async function relate(name: string, seed: RelationSeed): Promise<void> {
    const other = randomUUID();
    await seedNote(other, name);
    const [lo, hi] = centre < other ? [centre, other] : [other, centre];
    const legacy = seed.band === null;
    const relation = await pool.query<{ id: string }>(
      `insert into atomic_note_relations (source_atomic_note_id, target_atomic_note_id, relation_type,
         direction, band, probability, final_score, explanation, status, vetoed_at, veto_source,
         decider_key, matching_model)
       values ($1, $2, $3, $4, $5, $6, 0.8, 'Why.', $7, $8::timestamptz, $9, $10, 'seed') returning id`,
      [
        lo,
        hi,
        legacy ? "supports" : "same_as",
        legacy ? "lo_to_hi" : "symmetric",
        seed.band,
        legacy ? null : 0.7,
        seed.status,
        seed.vetoedAt ?? null,
        seed.vetoedAt ? "explainer" : null,
        seed.deciderKey ?? null
      ]
    );
    const relationId = relation.rows[0]!.id;
    if (seed.decision && seed.deciderKey)
      await pool.query(
        `insert into relation_decisions (pair_key, lo_atomic_note_id, hi_atomic_note_id,
           lo_content_hash, hi_content_hash, decider_key, lo_to_hi_score, lo_to_hi_relation_type,
           lo_to_hi_decided_at, hi_to_lo_score, hi_to_lo_relation_type, hi_to_lo_decided_at)
         values ($1, $2, $3, 'h1', 'h2', $4, 0.7, 'same_as', $5::timestamptz, 0.6, 'same_as',
                 $6::timestamptz)`,
        [`${lo}:${hi}`, lo, hi, seed.deciderKey, seed.decision.loToHi, seed.decision.hiToLo]
      );
    if (seed.otherDecision)
      await pool.query(
        `insert into relation_decisions (pair_key, lo_atomic_note_id, hi_atomic_note_id,
           lo_content_hash, hi_content_hash, decider_key, lo_to_hi_score, lo_to_hi_relation_type,
           lo_to_hi_decided_at, hi_to_lo_score, hi_to_lo_relation_type, hi_to_lo_decided_at)
         values ($1, $2, $3, 'h1', 'h2', $4, 0.9, 'same_as', $5::timestamptz, 0.9, 'same_as',
                 $5::timestamptz)`,
        [`${lo}:${hi}`, lo, hi, seed.otherDecision.key, seed.otherDecision.at]
      );
    for (const at of seed.keptAt ?? [])
      await pool.query(
        `insert into relation_events (run_id, relation_kind, relation_id, pair_key, kind, at)
         values ($1, 'note', $2, $3, 'kept', $4::timestamptz)`,
        [runId, relationId, `${lo}:${hi}`, at]
      );
    cases[name] = { relationId, other };
  }

  beforeAll(async () => {
    workDir = await mkdtemp(join(tmpdir(), "memora-note-decided-at-"));
    let connection: Awaited<ReturnType<PostgresSidecarManager["start"]>> | undefined;
    for (let attempt = 1; !connection; attempt += 1) {
      manager = new PostgresSidecarManager({
        binDir: sidecar.binDir,
        dataDir: join(workDir, `data-${attempt}`),
        database: "memora_note_decided_at_test",
        user: "memora_note_decided_at_test",
        password: `note-decided-at-${randomUUID()}`,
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
    await seedNote(centre, "Centre");
    runId = (
      await pool.query<{ id: string }>(
        `insert into relation_match_runs (kind, outcome) values ('review', 'succeeded') returning id`
      )
    ).rows[0]!.id;

    // The decider's verdict: the later of the two directions' times.
    await relate("Suggested by the decider", {
      status: "pending_review",
      band: "suggest",
      deciderKey: "decider-a",
      decision: { loToHi: "2026-11-20T21:00:00Z", hiToLo: "2026-11-20T23:14:00Z" }
    });
    // A suggestion the owner kept: the latest Keep, not the decider's older verdict.
    await relate("Kept twice", {
      status: "accepted",
      band: "suggest",
      deciderKey: "decider-b",
      decision: { loToHi: "2026-11-01T10:00:00Z", hiToLo: "2026-11-01T10:00:00Z" },
      keptAt: ["2026-11-18T09:00:00Z", "2026-11-19T18:30:00Z"]
    });
    await relate("Withdrawn", {
      status: "pending_review",
      band: "suggest",
      vetoedAt: "2026-11-17T08:05:00Z",
      deciderKey: "decider-c",
      decision: { loToHi: "2026-11-10T10:00:00Z", hiToLo: "2026-11-10T10:00:00Z" }
    });
    // From before migration 0056: no band, no decider, no events.
    await relate("Legacy applied", { status: "pending_review", band: null });
    await relate("Legacy kept, no event", { status: "accepted", band: null });
    // The owner kept a legacy relation after the upgrade: its Keep is recorded.
    await relate("Legacy kept after upgrade", {
      status: "accepted",
      band: null,
      keptAt: ["2026-11-20T12:00:00Z"]
    });
    // A second decider also decided the pair, later: the relation's own decider's time wins.
    await relate("Two deciders", {
      status: "pending_review",
      band: "suggest",
      deciderKey: "decider-own",
      decision: { loToHi: "2026-11-05T08:00:00Z", hiToLo: "2026-11-05T08:30:00Z" },
      otherDecision: { key: "decider-later", at: "2026-11-19T12:00:00Z" }
    });
    // A banded relation in the applied state (an apply band): the decider's verdict time too.
    await relate("Banded applied", {
      status: "pending_review",
      band: "apply",
      deciderKey: "decider-apply",
      decision: { loToHi: "2026-11-12T09:00:00Z", hiToLo: "2026-11-12T09:00:00Z" }
    });
    // A decider key with no decision row stored (the row was pruned): no time, not a guess.
    await relate("Decider without a row", {
      status: "pending_review",
      band: "suggest",
      deciderKey: "decider-gone"
    });
  }, 180_000);

  afterAll(async () => {
    if (pool) await closePgPool(pool).catch(() => undefined);
    await manager?.stop().catch(() => undefined);
    if (workDir) await rm(workDir, { recursive: true, force: true });
  });

  const read = async () => {
    const page = await createNotePageRepository(pool).readPage(centre, {
      relationLimit: 50,
      contentLanguage: "en"
    });
    return page!;
  };
  const byName = (items: Array<{ id: string; state: string; decidedAt: string | null }>) =>
    Object.fromEntries(
      Object.entries(cases).map(([name, { relationId }]) => [
        name,
        items.find((item) => item.id === relationId)
      ])
    );

  it("reads the time of the verdict behind each state, as an ISO time", async () => {
    const page = await read();
    const found = byName([...page.relations.items, ...page.withdrawn.items]);
    expect(found["Suggested by the decider"]).toMatchObject({
      state: "suggested",
      decidedAt: "2026-11-20T23:14:00.000Z"
    });
    expect(found["Kept twice"]).toMatchObject({
      state: "kept",
      decidedAt: "2026-11-19T18:30:00.000Z"
    });
    expect(found.Withdrawn).toMatchObject({
      state: "withdrawn",
      decidedAt: "2026-11-17T08:05:00.000Z"
    });
  });

  it("says no time for a relation from before migration 0056, and never a guess", async () => {
    const page = await read();
    const found = byName([...page.relations.items, ...page.withdrawn.items]);
    // Every state is total: a legacy row with no band reads applied or kept, never null.
    expect(found["Legacy applied"]).toMatchObject({
      state: "applied",
      band: null,
      decidedAt: null
    });
    expect(found["Legacy kept, no event"]).toMatchObject({
      state: "kept",
      band: null,
      decidedAt: null
    });
    expect(found["Legacy kept after upgrade"]).toMatchObject({
      state: "kept",
      decidedAt: "2026-11-20T12:00:00.000Z"
    });
    expect(found["Two deciders"]).toMatchObject({
      state: "suggested",
      decidedAt: "2026-11-05T08:30:00.000Z"
    });
    expect(found["Banded applied"]).toMatchObject({
      state: "applied",
      band: "apply",
      decidedAt: "2026-11-12T09:00:00.000Z"
    });
    expect(found["Decider without a row"]).toMatchObject({ state: "suggested", decidedAt: null });
  });

  it("answers every group with a state on every row, valid against the contract", async () => {
    const page = await read();
    for (const group of [page.relations, page.withdrawn, page.earlierVersions]) {
      expect(NotePageRelationsSchema.parse(group)).toEqual(group);
      for (const item of group.items) {
        expect(["applied", "suggested", "withdrawn", "kept"]).toContain(item.state);
      }
    }
    expect(page.relations.total).toBe(8);
    expect(page.withdrawn.total).toBe(1);
  });

  it("pages the same times through notes.relations", async () => {
    const repository = createNotePageRepository(pool);
    const second = await repository.listRelations(centre, {
      group: "shown",
      offset: 0,
      limit: 50,
      contentLanguage: "en"
    });
    const found = byName(second.items);
    expect(found["Kept twice"]?.decidedAt).toBe("2026-11-19T18:30:00.000Z");
    expect(found["Legacy applied"]?.decidedAt).toBeNull();
  });

  it("reads a payload that predates the field as no time", () => {
    const old = {
      items: [],
      total: 0
    };
    expect(NotePageRelationsSchema.parse(old)).toEqual({ items: [], total: 0 });
  });
});
