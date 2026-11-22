import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import {
  PostgresSidecarManager,
  closePgPool,
  createPgPool,
  resolvePostgresSidecarPaths,
  runMigrations,
  type PgPool
} from "@app/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { atomicNoteDecisionContentHash } from "../../apps/desktop/src/main/services/knowledge-processing.js";
import { reviewCalibrationSample } from "../../apps/desktop/src/main/services/relation-review-writer.js";
import { exportLabels } from "./export-labels.js";

// CALSAMP in the label export, on a real PostgreSQL database: a sample's verdict carries how the
// Inbox listed it (C1), and the export states both sides of the pass for each generative decider.
const root = resolve(import.meta.dirname, "../..");
const sidecar = resolvePostgresSidecarPaths({ cwd: root, env: process.env });
const sidecarInstalled = existsSync(join(sidecar.binDir, "postgres"));

const deciderKey = "generative-test-decider";
const listing = {
  slice: 2,
  ord: 1,
  eligible: 1,
  listedAt: "2026-11-22T12:00:00.000Z",
  listVersion: 7,
  loToHiScore: 0.47,
  hiToLoScore: 0.55,
  loToHiType: "related",
  hiToLoType: "supports",
  subjectEnd: "hi" as const
};

describe.skipIf(!sidecarInstalled)("the calibration sample in the label export", () => {
  let workDir = "";
  let manager: PostgresSidecarManager | undefined;
  let pool: PgPool | undefined;
  let profileId = "";

  beforeAll(async () => {
    workDir = await mkdtemp(join(tmpdir(), "memora-calsamp-export-"));
    manager = new PostgresSidecarManager({
      binDir: sidecar.binDir,
      dataDir: join(workDir, "data"),
      database: "calsamp_export",
      user: "calsamp_export",
      password: `calsamp-${randomUUID()}`,
      startupTimeoutMs: 30_000,
      shutdownTimeoutMs: 10_000
    });
    pool = createPgPool({ connectionString: (await manager.start()).connectionString, max: 3 });
    await runMigrations(pool, join(root, "packages/db/drizzle"), {
      seedFolder: join(root, "packages/db/seed")
    });
    profileId = (
      await pool.query<{ id: string }>(
        "insert into ai_profile_sets (name, model_id) values ('Test decider', 'test-model') returning id::text as id"
      )
    ).rows[0]!.id;
  }, 120_000);

  afterAll(async () => {
    if (pool) await closePgPool(pool);
    await manager?.stop().catch(() => undefined);
    if (workDir) await rm(workDir, { recursive: true, force: true });
  });

  /** A source with a document and a chunk, and a current note on it. */
  const seedNote = async (title: string) => {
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
      `insert into documents (id, source_item_id, title, canonical_markdown, content_hash)
       values ($1, $2, $3, 'seed', $4)`,
      [documentId, sourceId, title, `hash-${documentId}`]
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
         generation_prompt_version, generation_key)
       values ($1, $2, $3, $4, 'pending_review', 'current', 'source', $5, $5, $6, 'seed', 'seed',
               'local', 'seed', $7)`,
      [id, title, `${title} body.`, `${title} idea.`, sourceId, chunkId, `key-${id}`]
    );
    return { id, title, ideaStatement: `${title} idea.` };
  };

  type Direction = { score: number; type: string } | null;

  /** A pair of fresh notes and the decider's verdicts on it (lo -> hi, hi -> lo). */
  const seedPair = async (loToHi: Direction, hiToLo: Direction) => {
    const notes = [
      await seedNote(`Note ${randomUUID().slice(0, 8)}`),
      await seedNote(`Note ${randomUUID().slice(0, 8)}`)
    ].sort((x, y) => (x.id < y.id ? -1 : 1));
    const [lo, hi] = notes as [(typeof notes)[0], (typeof notes)[0]];
    await pool!.query(
      `insert into relation_decisions (pair_key, lo_atomic_note_id, hi_atomic_note_id,
         lo_content_hash, hi_content_hash, decider_key, lo_to_hi_score, lo_to_hi_relation_type,
         hi_to_lo_score, hi_to_lo_relation_type, score_scale, lo_to_hi_decided_at, hi_to_lo_decided_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'probability',
               case when $7::float8 is null then null else now() end,
               case when $9::float8 is null then null else now() end)`,
      [
        `${lo.id}:${hi.id}`,
        lo.id,
        hi.id,
        atomicNoteDecisionContentHash(lo),
        atomicNoteDecisionContentHash(hi),
        deciderKey,
        loToHi?.score ?? null,
        loToHi?.type ?? null,
        hiToLo?.score ?? null,
        hiToLo?.type ?? null
      ]
    );
    return { key: `${lo.id}:${hi.id}` };
  };

  it("exports a sample's verdict with how it was listed, and both sides of the pass per decider (C1)", async () => {
    const kept = await seedPair(
      { score: 0.47, type: "related" },
      { score: 0.55, type: "supports" }
    );
    await seedPair({ score: 0.41, type: "related" }, null);
    await seedPair({ score: 0.8, type: "extends" }, null);
    const vetoed = await seedPair({ score: 0.72, type: "related" }, null);
    // The typer vetoed that pair before any row existed (twice: one pair counts once).
    const run = await pool!.query<{ id: string }>(
      "insert into relation_match_runs (kind) values ('match') returning id::text as id"
    );
    for (let index = 0; index < 2; index += 1)
      await pool!.query(
        `insert into relation_events (run_id, relation_kind, relation_id, pair_key, kind)
         values ($1, 'note', null, $2, 'vetoed')`,
        [run.rows[0]!.id, vetoed.key]
      );
    await reviewCalibrationSample(pool!, {
      pairKey: kept.key,
      verdict: "keep",
      decider: { deciderKey, profileId, modelId: "test-model", pass: 0.65 },
      rule: { lowerScore: 0.4, sliceWidth: 0.05 },
      listing
    });
    const doc = await exportLabels(pool!, { profile: "calsamp", commit: "test" });
    expect(doc.gaps).toEqual([]);
    expect(doc.noteRelations).toHaveLength(1);
    expect(doc.noteRelations[0]!.sample).toMatchObject({
      design: "calsamp-v2",
      slice: 2,
      ord: 1,
      eligible: 1,
      listVersion: 7,
      listedAt: listing.listedAt,
      loToHiType: "related",
      hiToLoType: "supports",
      loToHiScore: 0.47,
      hiToLoScore: 0.55
    });
    // The Inbox's section marks the verdict as a sample's, as noteRelations does.
    expect(doc.inbox.suggestion).toEqual([
      expect.objectContaining({
        verdict: "kept",
        detail: expect.objectContaining({ sample: true, probability: null })
      })
    ]);
    // Below the pass the slice that still holds a pair; above it, the buckets and what they became.
    expect(doc.calibrationSample).toEqual([
      {
        deciderKey,
        lower: 0.4,
        pass: 0.65,
        sliceWidth: 0.05,
        slices: [{ slice: 0, lower: 0.4, eligible: 1 }],
        abovePass: [
          {
            bucket: 1,
            lower: 0.7,
            decisions: 1,
            relations: 0,
            typerVetoes: 1,
            noRow: 1,
            rawTypes: { related: 1 }
          },
          {
            bucket: 3,
            lower: 0.8,
            decisions: 1,
            relations: 0,
            typerVetoes: 0,
            noRow: 1,
            rawTypes: { extends: 1 }
          }
        ]
      }
    ]);
    // Ids, scores and enum words only: no title leaves the database.
    expect(JSON.stringify(doc)).not.toMatch(/Note [0-9a-f]{8}/u);
  });
});
