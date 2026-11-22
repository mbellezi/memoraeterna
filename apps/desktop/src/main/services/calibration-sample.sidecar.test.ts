import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  PostgresSidecarManager,
  calibrationSampleDirectionsSql,
  calibrationSampleHashSeed,
  calibrationSampleSql,
  closePgPool,
  currentNoteJoinSql,
  createAtomicNoteRelationRepository,
  createCalibrationSampleRepository,
  createInboxRepository,
  createPgPool,
  createRelationMatchRunRepository,
  noteDecisionHashSql,
  resolvePostgresSidecarPaths,
  runMigrations,
  type CalibrationSampleQuery,
  type CalibrationSampleRow,
  type PgPool
} from "@app/db";
import { relationsConfig } from "@app/domain";

import { InboxService } from "./gardener/inbox-service.js";
import { atomicNoteDecisionContentHash } from "./knowledge-processing.js";
import { RelationReviewService } from "./relation-review-service.js";
import {
  reviewCalibrationSample,
  type CalibrationSampleDecider,
  type CalibrationSampleListing,
  type CalibrationSampleVerdictInput
} from "./relation-review-writer.js";

// CALSAMP on a real PostgreSQL database: the read-only arm over `relation_decisions`, the verdict
// that creates and decides the relation in one review run, and the Inbox that lists the sample
// only while the setting is on.
const workspace = resolve(import.meta.dirname, "../../../../..");
const sidecar = resolvePostgresSidecarPaths({ cwd: workspace, env: process.env });
const sidecarInstalled = existsSync(join(sidecar.binDir, "postgres"));

const deciderKey = "generative-test-decider";
const decider: CalibrationSampleDecider = {
  deciderKey,
  profileId: randomUUID(),
  modelId: "test-model",
  pass: 0.65
};
const rule = { lowerScore: 0.4, sliceWidth: 0.05 };
const query = (overrides: Partial<CalibrationSampleQuery> = {}): CalibrationSampleQuery => ({
  deciderKey,
  lower: rule.lowerScore,
  pass: decider.pass,
  width: rule.sliceWidth,
  perSlice: 4,
  limit: 20,
  ...overrides
});
const listedAt = "2026-11-22T12:00:00.000Z";

/** How the Inbox would list a row (C1): its place and the decision it shows. */
const listingOf = (row: CalibrationSampleRow): CalibrationSampleListing => ({
  slice: row.slice,
  ord: row.ord,
  eligible: row.eligible,
  listedAt,
  listVersion: 7,
  loToHiScore: row.loToHiScore,
  hiToLoScore: row.hiToLoScore,
  loToHiType: row.loToHiType,
  hiToLoType: row.hiToLoType,
  subjectEnd: row.subjectEnd
});

describe.skipIf(!sidecarInstalled)("the calibration sample on a real PostgreSQL database", () => {
  let workDir = "";
  let manager: PostgresSidecarManager | undefined;
  let pool: PgPool | undefined;

  beforeAll(async () => {
    workDir = await mkdtemp(join(tmpdir(), "memora-calsamp-"));
    let connection: Awaited<ReturnType<PostgresSidecarManager["start"]>> | undefined;
    for (let attempt = 1; !connection; attempt += 1) {
      manager = new PostgresSidecarManager({
        binDir: sidecar.binDir,
        dataDir: join(workDir, `data-${attempt}`),
        database: "memora_calsamp_test",
        user: "memora_calsamp_test",
        password: `calsamp-${randomUUID()}`,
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
    // The decider's profile is a stored one (the relation row references it).
    const profile = await pool.query<{ id: string }>(
      "insert into ai_profile_sets (name, model_id) values ('Test decider', 'test-model') returning id::text as id"
    );
    decider.profileId = profile.rows[0]!.id;
  }, 120_000);

  afterAll(async () => {
    if (pool) await closePgPool(pool);
    await manager?.stop().catch(() => undefined);
    if (workDir) await rm(workDir, { recursive: true, force: true });
  });

  beforeEach(async () => {
    const db = pool!;
    await db.query("delete from relation_events");
    await db.query("delete from relation_match_runs");
    await db.query("delete from atomic_note_relations");
    await db.query("delete from relation_decisions");
    await db.query("delete from jobs");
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

  type Note = Awaited<ReturnType<typeof seedNote>>;
  type Direction = { score: number; type: string } | null;

  /** A pair of fresh notes and the decider's verdicts on it (lo -> hi, hi -> lo). */
  const seedPair = async (
    loToHi: Direction,
    hiToLo: Direction,
    options: {
      key?: string;
      scale?: "probability";
      staleHash?: boolean;
      titles?: [string, string];
    } = {}
  ) => {
    const [a, b] = options.titles ?? [
      `Note ${randomUUID().slice(0, 8)}`,
      `Note ${randomUUID().slice(0, 8)}`
    ];
    const notes = [await seedNote(a), await seedNote(b)].sort((x, y) => (x.id < y.id ? -1 : 1));
    const [lo, hi] = notes as [Note, Note];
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
        options.staleHash ? "stale" : atomicNoteDecisionContentHash(lo),
        atomicNoteDecisionContentHash(hi),
        options.key ?? deciderKey,
        loToHi?.score ?? null,
        loToHi?.type ?? null,
        hiToLo?.score ?? null,
        hiToLo?.type ?? null
      ]
    );
    return { lo, hi, key: `${lo.id}:${hi.id}` };
  };

  const listed = async (overrides: Partial<CalibrationSampleQuery> = {}) =>
    createCalibrationSampleRepository(pool!).list(query(overrides));

  /** The verdict on a pair as the Inbox lists it now (or as `listing` says it was listed). */
  const verdict = async (
    pairKey: string,
    kind: "keep" | "remove",
    listing?: CalibrationSampleListing
  ): Promise<CalibrationSampleVerdictInput> => {
    let shown = listing;
    if (!shown) {
      const [row] = await listed({ pairKey, perSlice: 1, limit: 1 });
      shown = listingOf(row!);
    }
    return { pairKey, verdict: kind, decider, rule, listing: shown };
  };
  const relationEvents = async () =>
    (await pool!.query<{ kind: string }>("select kind from relation_events order by seq")).rows.map(
      (row) => row.kind
    );

  // --- the arm -------------------------------------------------------------------------------------

  it("hashes a note in SQL exactly as atomicNoteDecisionContentHash does, accents, emoji and CJK too (C3)", async () => {
    const note = await seedNote("Memória e esquecimento: “curva” 🧠 記憶の曲線");
    const sql = (
      await pool!.query<{ hash: string }>(
        `select ${noteDecisionHashSql("n")} as hash from atomic_notes n where n.id = $1`,
        [note.id]
      )
    ).rows[0]!.hash;
    expect(sql).toBe(atomicNoteDecisionContentHash(note));
    // The pair on such a note is listed: the arm's hash test is the matcher's cache test.
    const pair = await seedPair({ score: 0.5, type: "supports" }, null, {
      titles: ["Ação e reação — 作用 🚀", "Équilibre"]
    });
    expect((await listed()).map((row) => row.pairKey)).toEqual([pair.key]);
  });

  it("lists only pairs the matcher would reuse and never suggest, current and with no relation row", async () => {
    const eligible = await seedPair(
      { score: 0.52, type: "supports" },
      { score: 0.48, type: "related" }
    );
    await seedPair({ score: 0.5, type: "supports" }, null, { staleHash: true });
    await seedPair({ score: 0.5, type: "supports" }, null, { key: "another-decider" });
    await seedPair({ score: 0.39, type: "supports" }, null);
    await seedPair({ score: 0.7, type: "supports" }, null);
    const withRow = await seedPair({ score: 0.5, type: "extends" }, null);
    const rejected = await seedPair({ score: 0.5, type: "extends" }, null);
    const archived = await seedPair({ score: 0.5, type: "extends" }, null);
    const superseded = await seedPair({ score: 0.5, type: "extends" }, null);
    const run = await createRelationMatchRunRepository(pool!).start({ kind: "match" });
    const relations = createAtomicNoteRelationRepository(pool!);
    for (const [pair, status] of [
      [withRow, "pending_review"],
      [rejected, "rejected"]
    ] as const)
      await relations.upsert({
        loAtomicNoteId: pair.lo.id,
        hiAtomicNoteId: pair.hi.id,
        direction: "symmetric",
        relationType: null,
        band: "suggest",
        finalScore: 0.5,
        explanation: "knowledge.relations.explanations.reranked",
        status,
        runId: run.id
      });
    await pool!.query("update atomic_notes set status = 'archived' where id = $1", [
      archived.hi.id
    ]);
    await pool!.query("update atomic_notes set supersession_status = 'superseded' where id = $1", [
      superseded.lo.id
    ]);
    expect((await listed()).map((row) => row.pairKey)).toEqual([eligible.key]);
    // Another decider's verdicts are listed only under its own key.
    expect(await listed({ deciderKey: "another-decider" })).toHaveLength(1);
    // A ranker's log-odds row under the asked key is no generative verdict.
    const ranker = await seedNote("Ranker lo");
    const other = await seedNote("Ranker hi");
    const [lo, hi] = [ranker, other].sort((x, y) => (x.id < y.id ? -1 : 1)) as [Note, Note];
    await pool!.query(
      `insert into relation_decisions (pair_key, lo_atomic_note_id, hi_atomic_note_id,
         lo_content_hash, hi_content_hash, decider_key, lo_to_hi_score, score_scale, lo_to_hi_decided_at)
       values ($1, $2, $3, $4, $5, $6, 0.5, 'log_odds', now())`,
      [
        `${lo.id}:${hi.id}`,
        lo.id,
        hi.id,
        atomicNoteDecisionContentHash(lo),
        atomicNoteDecisionContentHash(hi),
        deciderKey
      ]
    );
    expect((await listed()).map((row) => row.pairKey)).toEqual([eligible.key]);
  });

  it("excludes a pair any typed direction of which reaches the pass, whatever the mean (C2)", async () => {
    // Mean 0.55 is in range, but the forward verdict alone is at the pass: the matcher would suggest it.
    await seedPair({ score: 0.65, type: "supports" }, { score: 0.45, type: "related" });
    await seedPair({ score: 0.45, type: "related" }, { score: 0.66, type: "extends" });
    const below = await seedPair(
      { score: 0.64, type: "supports" },
      { score: 0.46, type: "related" }
    );
    const rows = await listed();
    expect(rows.map((row) => row.pairKey)).toEqual([below.key]);
    // The slice is the mean's (0.55 -> slice 3); the pair's type is the higher direction's.
    expect(rows[0]).toMatchObject({
      slice: 3,
      score: 0.55,
      subjectEnd: "lo",
      loToHiType: "supports",
      hiToLoType: "related",
      loToHiScore: 0.64,
      hiToLoScore: 0.46
    });
  });

  it("puts the slice edges where the decimals say: 0.40 and 0.60 open their slices, 0.65 is out", async () => {
    const atLower = await seedPair({ score: 0.4, type: "supports" }, null);
    const atSixty = await seedPair({ score: 0.6, type: "supports" }, null);
    await seedPair({ score: 0.65, type: "supports" }, null);
    const justBelow = await seedPair({ score: 0.6499, type: "supports" }, null);
    const bySlice = new Map((await listed()).map((row) => [row.pairKey, row.slice]));
    expect(bySlice.get(atLower.key)).toBe(0);
    expect(bySlice.get(atSixty.key)).toBe(4);
    expect(bySlice.get(justBelow.key)).toBe(4);
    expect(bySlice.size).toBe(3);
  });

  it("keeps a score a hair below the pass in the last slice, never in a slice past it (A7)", async () => {
    // 0.64999999999999991 is below the pass as a double, but rounds to 0.65 as a numeric.
    const hair = await seedPair({ score: 0.64999999999999991, type: "supports" }, null);
    const rows = await listed();
    expect(rows.map((row) => [row.pairKey, row.slice])).toEqual([[hair.key, 4]]);
  });

  it("lists at most the slice's share in a stable hash order, and says how many the slice holds", async () => {
    const pairs = [];
    for (let index = 0; index < 6; index += 1)
      pairs.push(await seedPair({ score: 0.5 + index * 0.001, type: "supports" }, null));
    const first = await listed();
    const second = await listed();
    expect(second).toEqual(first);
    expect(first).toHaveLength(4);
    expect(first.map((row) => row.ord)).toEqual([1, 2, 3, 4]);
    expect(first.every((row) => row.eligible === 6 && row.slice === 2)).toBe(true);
    const expected = (
      await pool!.query<{ key: string }>(
        `select key from unnest($1::text[]) as key order by md5('calsamp-v2|' || key), key collate "C" limit 4`,
        [pairs.map((pair) => pair.key)]
      )
    ).rows.map((row) => row.key);
    expect(first.map((row) => row.pairKey)).toEqual(expected);
    expect(await listed({ limit: 2 })).toHaveLength(2);
  });

  // --- the plan at scale (CALSAMP r3) --------------------------------------------------------------

  /**
   * A library in bulk on one chunk: `notes` current notes (one in 33 archived), `decisions` verdicts
   * under the key on distinct pairs (scores around the sample's range, 30 % with both directions,
   * one hash in 20 stale), then relations on about one pair in 25, and the planner's statistics.
   */
  const seedLibrary = async (notes: number, decisions: number) => {
    const client = await pool!.connect();
    try {
      const sourceId = randomUUID(),
        documentId = randomUUID(),
        chunkId = randomUUID();
      await client.query(
        `insert into source_items (id, type, title) values ($1, 'PersonalNote', 'Library')`,
        [sourceId]
      );
      await client.query(
        `insert into documents (id, source_item_id, title, canonical_markdown, content_hash)
         values ($1, $2, 'Library', 'seed', $3)`,
        [documentId, sourceId, `hash-${documentId}`]
      );
      await client.query(
        `insert into chunks (id, document_id, source_item_id, chunk_index, content, content_hash)
         values ($1, $2, $3, 0, 'Library passage.', $4)`,
        [chunkId, documentId, sourceId, `chunk-${chunkId}`]
      );
      await client.query("begin");
      await client.query("select setseed(0.31)");
      await client.query(
        `insert into atomic_notes (id, title, body_markdown, idea_statement, status,
           supersession_status, ownership, created_from_source_item_id, owning_source_item_id,
           evidence_chunk_id, generation_provider, generation_model, generation_runtime,
           generation_prompt_version, generation_key)
         select gen_random_uuid(), 'Nota ' || g || ' — ' || md5(g::text), 'Corpo ' || g,
                'Ideia ' || g || ' ' || md5((g * 3)::text),
                (case when g % 33 = 0 then 'archived' else 'pending_review' end)::atomic_note_status,

                'current', 'source', $1, $1, $2, 'seed', 'seed', 'local', 'seed', 'lib-' || g
           from generate_series(1, $3::int) g`,
        [sourceId, chunkId, notes]
      );
      await client.query(
        `create temp table lib_notes on commit drop as
           select row_number() over (order by n.id) as k, n.id, ${noteDecisionHashSql("n")} as hash
             from atomic_notes n where n.created_from_source_item_id = $1`,
        [sourceId]
      );
      await client.query(
        `create temp table lib_pairs on commit drop as
           select distinct on (least(a.id, b.id), greatest(a.id, b.id))
                  least(a.id, b.id) as lo_id, greatest(a.id, b.id) as hi_id,
                  case when a.id < b.id then a.hash else b.hash end as lo_hash,
                  case when a.id < b.id then b.hash else a.hash end as hi_hash,
                  random() < 0.3 as two
             from (select 1 + floor(random() * $1::int)::int as x,
                          1 + floor(random() * $1::int)::int as y
                     from generate_series(1, $2::int)) r
             join lib_notes a on a.k = r.x join lib_notes b on b.k = r.y
            where a.id <> b.id`,
        [notes, decisions]
      );
      const types = `(array['supports','contrasts','extends','similar_to','depends_on','clarifies','mentions','related'])[1 + floor(random() * 8)::int]`;
      await client.query(
        `insert into relation_decisions (pair_key, lo_atomic_note_id, hi_atomic_note_id,
           lo_content_hash, hi_content_hash, decider_key, lo_to_hi_score, lo_to_hi_relation_type,
           hi_to_lo_score, hi_to_lo_relation_type, score_scale, lo_to_hi_decided_at, hi_to_lo_decided_at)
         select lo_id::text || ':' || hi_id::text, lo_id, hi_id,
                case when random() < 0.05 then 'stale' else lo_hash end, hi_hash, $1,
                round((0.3 + random() * 0.45)::numeric, 4), ${types},
                case when two then round((0.3 + random() * 0.45)::numeric, 4) end,
                case when two then ${types} end,
                'probability', now(), case when two then now() end
           from lib_pairs`,
        [deciderKey]
      );
      const taken = await client.query<{ lo: string; hi: string }>(
        `select lo_id::text as lo, hi_id::text as hi from lib_pairs where random() < 0.04`
      );
      await client.query("commit");
      const run = await createRelationMatchRunRepository(pool!).start({ kind: "match" });
      for (const pair of taken.rows)
        await createAtomicNoteRelationRepository(pool!).upsert({
          loAtomicNoteId: pair.lo,
          hiAtomicNoteId: pair.hi,
          direction: "symmetric",
          relationType: null,
          band: "suggest",
          finalScore: 0.5,
          explanation: "knowledge.relations.explanations.reranked",
          runId: run.id
        });
      await client.query("analyze atomic_notes");
      await client.query("analyze relation_decisions");
      await client.query("analyze atomic_note_relations");
    } finally {
      client.release();
    }
  };

  /**
   * Round two's arm (the notes it names read once in a materialized CTE), kept as the reference the
   * rewrite must answer byte for byte. Its plan is the one that stalled at scale; its rows are right.
   */
  const referenceSql = (() => {
    const rule = calibrationSampleDirectionsSql("d");
    const note = currentNoteJoinSql("n");
    return `
with d as materialized (
  select s.* from (select d.pair_key, d.lo_atomic_note_id as lo_id, d.hi_atomic_note_id as hi_id,
         d.lo_content_hash, d.hi_content_hash, d.lo_to_hi_score, d.hi_to_lo_score,
         d.lo_to_hi_relation_type, d.hi_to_lo_relation_type, ${rule.score} as score,
         ${rule.topScore} as top_score, ${rule.subjectEnd} as subject_end,
         greatest(d.lo_to_hi_decided_at, d.hi_to_lo_decided_at) as decided_at
    from relation_decisions d
   where d.decider_key = $1::text and d.score_scale = 'probability'
     and ($6::text is null or d.pair_key = $6::text)) s
   where s.score >= $2::float8 and s.top_score < $3::float8
),
n as materialized (
  select n.id, n.created_at, ${noteDecisionHashSql("n")} as content_hash
    from atomic_notes n ${note.joins}
   where n.id in (select d.lo_id from d union select d.hi_id from d) and ${note.current}
),
e as (
  select d.pair_key, d.lo_id, d.hi_id, d.score, d.subject_end,
         d.lo_to_hi_score, d.hi_to_lo_score, d.lo_to_hi_relation_type, d.hi_to_lo_relation_type,
         least(greatest(floor((d.score::numeric - $2::numeric) / $4::numeric), 0),
               greatest(ceil(($3::numeric - $2::numeric) / $4::numeric) - 1, 0))::int as slice,
         coalesce(d.decided_at, greatest(lo.created_at, hi.created_at)) as listed_at
    from d
    join n lo on lo.id = d.lo_id and lo.content_hash = d.lo_content_hash
    join n hi on hi.id = d.hi_id and hi.content_hash = d.hi_content_hash
   where not exists (select 1 from atomic_note_relations existing
                      where existing.source_atomic_note_id = d.lo_id
                        and existing.target_atomic_note_id = d.hi_id)
),
ranked as (
  select e.*, row_number() over (partition by e.slice
           order by md5('${calibrationSampleHashSeed}' || e.pair_key), e.pair_key collate "C") as ord,
         count(*) over (partition by e.slice) as eligible
    from e
)
select ranked.pair_key as "pairKey", ranked.lo_id::text as "loId", ranked.hi_id::text as "hiId",
       lo.title as "loTitle", hi.title as "hiTitle", ranked.score,
       ranked.lo_to_hi_score as "loToHiScore", ranked.hi_to_lo_score as "hiToLoScore",
       ranked.lo_to_hi_relation_type as "loToHiType", ranked.hi_to_lo_relation_type as "hiToLoType",
       ranked.subject_end as "subjectEnd", ranked.slice, ranked.ord::int as ord,
       ranked.eligible::int as eligible,
       to_char(ranked.listed_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as at
  from ranked
  join atomic_notes lo on lo.id = ranked.lo_id
  join atomic_notes hi on hi.id = ranked.hi_id
 where ranked.ord <= $5::int
 order by ranked.slice, ranked.ord
 limit $7::int`;
  })();

  const params = (perSlice: number, limit: number, pairKey: string | null = null) => [
    deciderKey,
    rule.lowerScore,
    decider.pass,
    rule.sliceWidth,
    perSlice,
    pairKey,
    limit
  ];

  /** The nodes on the inner side of a nested loop that scan a CTE: the plan that stalled at scale. */
  type PlanNode = { "Node Type": string; "CTE Name"?: string; Plans?: PlanNode[] };
  const cteScansInsideNestedLoops = (node: PlanNode): string[] => {
    const scans = (each: PlanNode): string[] => [
      ...(each["Node Type"] === "CTE Scan" ? [each["CTE Name"] ?? "?"] : []),
      ...(each.Plans ?? []).flatMap(scans)
    ];
    const inner =
      node["Node Type"] === "Nested Loop" && node.Plans?.[1] ? scans(node.Plans[1]) : [];
    return [...inner, ...(node.Plans ?? []).flatMap(cteScansInsideNestedLoops)];
  };

  it("never scans a CTE on the inner side of a nested loop, with the planner's statistics (r3)", async () => {
    // The guard itself sees such a plan.
    expect(
      cteScansInsideNestedLoops({
        "Node Type": "Nested Loop",
        Plans: [
          { "Node Type": "CTE Scan", "CTE Name": "d" },
          { "Node Type": "Hash", Plans: [{ "Node Type": "CTE Scan", "CTE Name": "n" }] }
        ]
      })
    ).toEqual(["n"]);
    await seedLibrary(600, 6000);
    for (const values of [params(4, 20), params(1, 1_000_000), params(1_000_000, 1_000_000)]) {
      const explained = await pool!.query<{ "QUERY PLAN": Array<{ Plan: PlanNode }> }>(
        `explain (format json) ${calibrationSampleSql}`,
        values
      );
      expect(cteScansInsideNestedLoops(explained.rows[0]!["QUERY PLAN"][0]!.Plan)).toEqual([]);
    }
  }, 60_000);

  it("answers byte for byte what round two's arm answered, listed, uncapped and pair by pair (r3)", async () => {
    await seedLibrary(500, 5000);
    const read = async (sql: string, values: unknown[]) =>
      JSON.stringify((await pool!.query(sql, values)).rows);
    for (const values of [params(4, 20), params(1_000_000, 1_000_000), params(1, 1_000_000)])
      expect(await read(calibrationSampleSql, values)).toBe(await read(referenceSql, values));
    const all = (await pool!.query<{ pairKey: string }>(referenceSql, params(1e6, 1e6))).rows;
    expect(all.length).toBeGreaterThan(500);
    // One pair at a time (the verdict's re-check): eligible pairs, and pairs that are not.
    const others = (
      await pool!.query<{ key: string }>(
        `select pair_key as key from relation_decisions order by md5(pair_key) limit 30`
      )
    ).rows.map((row) => row.key);
    for (const key of [...all.slice(0, 30).map((row) => row.pairKey), ...others])
      expect(await read(calibrationSampleSql, params(1, 1, key))).toBe(
        await read(referenceSql, params(1, 1, key))
      );
  }, 60_000);

  // --- the verdict ---------------------------------------------------------------------------------

  it("keeps a typed sample as an ordinary suggestion the owner kept, in one review run, with how it was chosen (C1)", async () => {
    const pair = await seedPair(
      { score: 0.47, type: "related" },
      { score: 0.55, type: "supports" }
    );
    const before = Number(
      (await pool!.query<{ n: string }>("select count(*) as n from change_sets")).rows[0]!.n
    );
    const since = new Date(Date.now() - 1_000);
    const reviewed = await reviewCalibrationSample(pool!, await verdict(pair.key, "keep"));
    expect(reviewed?.result).toMatchObject({ outcome: "kept", changed: true });
    const relation = (
      await pool!.query(
        `select relation_type, direction, band, probability, status, final_score, rerank_score,
                decider_key, metadata from atomic_note_relations where id = $1`,
        [reviewed!.result.relationId]
      )
    ).rows[0];
    // The judged direction is hi -> lo (the higher score): its type and subject are the pair's.
    expect(relation).toMatchObject({
      relation_type: "supports",
      direction: "hi_to_lo",
      band: "suggest",
      probability: null,
      status: "accepted",
      final_score: 0.55,
      rerank_score: 0.55,
      decider_key: deciderKey
    });
    expect(relation.metadata).toMatchObject({
      decisionSource: "cache",
      calibration: "uncalibrated",
      calibrationSample: {
        design: "calsamp-v2",
        deciderKey,
        pass: 0.65,
        lower: 0.4,
        sliceWidth: 0.05,
        score: 0.51,
        slice: 2,
        loToHiScore: 0.47,
        hiToLoScore: 0.55,
        loToHiType: "related",
        hiToLoType: "supports",
        subjectEnd: "hi",
        rawType: "supports",
        listedSlice: 2,
        ord: 1,
        eligible: 1,
        listedAt,
        listVersion: 7
      }
    });
    const events = (
      await pool!.query<{ kind: string; run: string; runKind: string }>(
        `select e.kind, e.run_id::text as run, r.kind as "runKind" from relation_events e
           join relation_match_runs r on r.id = e.run_id order by e.seq`
      )
    ).rows;
    expect(events.map((event) => event.kind)).toEqual(["suggested", "kept"]);
    expect(new Set(events.map((event) => event.run)).size).toBe(1);
    expect(events[0]!.runKind).toBe("review");
    // No Activity entry; the resolved list reads it as a suggestion the owner decided.
    const after = Number(
      (await pool!.query<{ n: string }>("select count(*) as n from change_sets")).rows[0]!.n
    );
    expect(after).toBe(before);
    const resolved = await createInboxRepository(pool!).resolved({ since });
    expect(resolved.rows).toEqual([
      expect.objectContaining({
        kind: "suggestion",
        id: reviewed!.result.relationId,
        resolution: "kept",
        by: "owner"
      })
    ]);
    // A typed relation re-promotes its roots, as any kept relation does.
    const promote = await pool!.query("select 1 from jobs where type = 'relation-promote'");
    expect(promote.rowCount).toBeGreaterThan(0);
    expect(await listed()).toEqual([]);
  });

  it("removes an untyped sample: stored untyped and rejected, and never listed again", async () => {
    const pair = await seedPair({ score: 0.5, type: "related" }, { score: 0.44, type: "mentions" });
    const reviewed = await reviewCalibrationSample(pool!, await verdict(pair.key, "remove"));
    expect(reviewed?.result).toMatchObject({ outcome: "removed", changed: true });
    const relation = (
      await pool!.query(
        "select relation_type, direction, status, band from atomic_note_relations where id = $1",
        [reviewed!.result.relationId]
      )
    ).rows[0];
    expect(relation).toEqual({
      relation_type: null,
      direction: "symmetric",
      status: "rejected",
      band: "suggest"
    });
    const kinds = (
      await pool!.query<{ kind: string }>("select kind from relation_events order by seq")
    ).rows;
    expect(kinds.map((row) => row.kind)).toEqual(["untyped", "removed"]);
    // No promotion for an untyped relation, and the pair never returns.
    expect((await pool!.query("select 1 from jobs")).rowCount).toBe(0);
    expect(await listed()).toEqual([]);
  });

  it("removes a typed sample: stored with its type and rejected, after a `suggested` event", async () => {
    const pair = await seedPair({ score: 0.5, type: "extends" }, null);
    const reviewed = await reviewCalibrationSample(pool!, await verdict(pair.key, "remove"));
    expect(reviewed?.result).toMatchObject({ outcome: "removed", changed: true });
    const relation = (
      await pool!.query(
        "select relation_type, direction, status from atomic_note_relations where id = $1",
        [reviewed!.result.relationId]
      )
    ).rows[0];
    expect(relation).toEqual({
      relation_type: "extends",
      direction: "lo_to_hi",
      status: "rejected"
    });
    expect(await relationEvents()).toEqual(["suggested", "removed"]);
    expect(await listed()).toEqual([]);
  });

  it("keeps an untyped sample untyped: no AI call types it, and it is the owner's", async () => {
    const pair = await seedPair({ score: 0.52, type: "similar_to" }, null);
    const reviewed = await reviewCalibrationSample(pool!, await verdict(pair.key, "keep"));
    expect(reviewed?.result).toMatchObject({ outcome: "kept", changed: true });
    const relation = (
      await pool!.query(
        "select relation_type, direction, status from atomic_note_relations where id = $1",
        [reviewed!.result.relationId]
      )
    ).rows[0];
    expect(relation).toEqual({ relation_type: null, direction: "symmetric", status: "accepted" });
    expect(await relationEvents()).toEqual(["untyped", "kept"]);
  });

  it("stores a directed type from the hi end when that direction is the higher one", async () => {
    const pair = await seedPair(
      { score: 0.42, type: "related" },
      { score: 0.58, type: "depends_on" }
    );
    const reviewed = await reviewCalibrationSample(pool!, await verdict(pair.key, "keep"));
    const relation = (
      await pool!.query<{
        relation_type: string;
        direction: string;
        source: string;
        target: string;
        metadata: { calibrationSample: Record<string, unknown> };
      }>(
        `select relation_type, direction, source_atomic_note_id::text as source,
                target_atomic_note_id::text as target, metadata
           from atomic_note_relations where id = $1`,
        [reviewed!.result.relationId]
      )
    ).rows[0]!;
    // The hi note depends on the lo note: stored on the canonical pair, pointing hi -> lo.
    expect(relation).toMatchObject({
      relation_type: "depends_on",
      direction: "hi_to_lo",
      source: pair.lo.id,
      target: pair.hi.id
    });
    expect(relation.metadata.calibrationSample).toMatchObject({
      subjectEnd: "hi",
      rawType: "depends_on"
    });
  });

  it("answers gone and writes nothing when the decision moved between the listing and the verdict (C1)", async () => {
    const pair = await seedPair({ score: 0.5, type: "supports" }, { score: 0.46, type: "related" });
    const [row] = await listed({ pairKey: pair.key, perSlice: 1, limit: 1 });
    const shown = listingOf(row!);
    // A new decision on the same pair (the same hashes: still eligible), with another score.
    await pool!.query(
      "update relation_decisions set lo_to_hi_score = 0.53 where pair_key = $1 and decider_key = $2",
      [pair.key, deciderKey]
    );
    expect(await listed()).toHaveLength(1);
    expect(await reviewCalibrationSample(pool!, await verdict(pair.key, "keep", shown))).toBeNull();
    expect(await relationEvents()).toEqual([]);
    expect((await pool!.query("select 1 from atomic_note_relations")).rowCount).toBe(0);
    // A type that changed is refused the same way.
    await pool!.query(
      "update relation_decisions set lo_to_hi_score = 0.5, hi_to_lo_relation_type = 'mentions' where pair_key = $1",
      [pair.key]
    );
    expect(await reviewCalibrationSample(pool!, await verdict(pair.key, "keep", shown))).toBeNull();
    // Listed again, the verdict goes through and stores what was listed.
    const reviewed = await reviewCalibrationSample(pool!, await verdict(pair.key, "keep"));
    expect(reviewed?.result.outcome).toBe("kept");
  });

  it("lists a `contrasts` verdict under the kind the resolved list gives it: a contradiction (C4)", async () => {
    const pair = await seedPair({ score: 0.5, type: "contrasts" }, null);
    const since = new Date(Date.now() - 1_000);
    const reviewed = await reviewCalibrationSample(pool!, await verdict(pair.key, "keep"));
    const resolved = await createInboxRepository(pool!).resolved({ since });
    expect(resolved.rows[0]).toMatchObject({
      kind: "contradiction",
      id: reviewed!.result.relationId
    });
  });

  it("answers gone and writes nothing when a link job stored the pair since it was listed", async () => {
    const pair = await seedPair({ score: 0.5, type: "supports" }, null);
    expect(await listed()).toHaveLength(1);
    const shown = await verdict(pair.key, "keep");
    const run = await createRelationMatchRunRepository(pool!).start({ kind: "match" });
    await createAtomicNoteRelationRepository(pool!).upsertDecided({
      subjectAtomicNoteId: pair.lo.id,
      objectAtomicNoteId: pair.hi.id,
      relationType: "supports",
      band: "suggest",
      finalScore: 0.5,
      explanation: "knowledge.relations.explanations.reranked",
      runId: run.id
    });
    const runs = async () =>
      Number(
        (await pool!.query<{ n: string }>("select count(*) as n from relation_match_runs")).rows[0]!
          .n
      );
    const events = async () =>
      Number(
        (await pool!.query<{ n: string }>("select count(*) as n from relation_events")).rows[0]!.n
      );
    const [runsBefore, eventsBefore] = [await runs(), await events()];
    expect(await reviewCalibrationSample(pool!, shown)).toBeNull();
    expect([await runs(), await events()]).toEqual([runsBefore, eventsBefore]);
  });

  it("serializes with a link job on the pair's lock: the verdict waits, then finds the pair taken", async () => {
    const pair = await seedPair({ score: 0.5, type: "supports" }, null);
    const input = await verdict(pair.key, "keep");
    const client = await pool!.connect();
    try {
      await client.query("begin");
      // The link job holds the pair's lock and has written nothing yet: without the lock the
      // verdict would create and decide the pair now.
      await client.query("select pg_advisory_xact_lock(hashtext('relation-link:' || $1::text))", [
        pair.key
      ]);
      let settled = false;
      const pending = reviewCalibrationSample(pool!, input).finally(() => {
        settled = true;
      });
      // The verdict is queued on the advisory lock...
      const waiting = async () =>
        Number(
          (
            await client.query<{ n: string }>(
              "select count(*) as n from pg_locks where locktype = 'advisory' and not granted"
            )
          ).rows[0]!.n
        );
      for (let tries = 0; (await waiting()) === 0; tries += 1) {
        if (tries > 100) throw new Error("the verdict never waited on the pair's lock");
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      // ...and still waits a while later, with nothing written.
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(settled).toBe(false);
      const run = await createRelationMatchRunRepository(client).start({ kind: "match" });
      await createAtomicNoteRelationRepository(client).upsert({
        loAtomicNoteId: pair.lo.id,
        hiAtomicNoteId: pair.hi.id,
        direction: "symmetric",
        relationType: null,
        band: "suggest",
        finalScore: 0.5,
        explanation: "knowledge.relations.explanations.reranked",
        runId: run.id
      });
      await client.query("commit");
      expect(await pending).toBeNull();
    } finally {
      client.release();
    }
  });

  // --- the Inbox -----------------------------------------------------------------------------------

  it("lists, counts and decides a sample through the Inbox while the setting is on", async () => {
    const typed = await seedPair({ score: 0.5, type: "supports" }, null);
    const untyped = await seedPair({ score: 0.55, type: "similar_to" }, null);
    const contra = await seedPair({ score: 0.45, type: "contrasts" }, null);
    const relationsChanged = vi.fn();
    const reviews = new RelationReviewService({ getPool: () => pool!, relationsChanged });
    const inbox = new InboxService({
      getPool: () => pool!,
      changes: { review: vi.fn(), undo: vi.fn() },
      reviewRelation: vi.fn(),
      matchBacklog: () => null,
      retryJob: vi.fn(),
      calibrationSample: {
        enabled: async () => true,
        decider: async () => decider,
        review: (input) => reviews.reviewSample(input),
        config: relationsConfig.calibrationSample
      }
    });
    // The first list answers at once, without the sample; its read runs in the background.
    expect((await inbox.list({})).items).toEqual([]);
    await inbox.samplesIdle();
    const list = await inbox.list({});
    const byId = new Map(list.items.map((item) => [item.id, item]));
    expect(byId.get(typed.key)).toMatchObject({
      kind: "suggestion",
      variant: "sample",
      risk: "low",
      params: { relationType: "supports", probability: null }
    });
    expect(byId.get(untyped.key)).toMatchObject({
      kind: "suggestion",
      params: { relationType: null, probability: null }
    });
    expect(byId.get(contra.key)).toMatchObject({ kind: "contradiction", variant: "sample" });
    const counts = await inbox.counts();
    expect(counts.byKind.suggestion).toBe(2);
    expect(counts.byKind.contradiction).toBe(1);
    expect(counts.byRisk.low).toBe(3);
    expect(await inbox.act({ kind: "suggestion", id: typed.key, action: "apply" })).toEqual({
      status: "done",
      undoable: false
    });
    expect(relationsChanged).toHaveBeenCalledTimes(1);
    // Decided, the sample is no longer listed; asked again, it is gone.
    expect((await inbox.list({})).items.map((item) => item.id)).not.toContain(typed.key);
    expect(await inbox.act({ kind: "suggestion", id: typed.key, action: "dismiss" })).toEqual({
      status: "gone"
    });
    inbox.dispose();
  });
});
