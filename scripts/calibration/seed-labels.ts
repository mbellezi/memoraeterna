import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { parseArgs, promisify } from "node:util";

import {
  closePgPool,
  createPgPool,
  noteRelationDirectionSql,
  noteRelationStateLabelSql,
  type PgPool
} from "@app/db";
import { z } from "zod";

import { reviewNoteRelation } from "../../apps/desktop/src/main/services/relation-review-writer.js";
import {
  createRootIndex,
  type NoteRow as FixtureNoteRow,
  type RootIndex,
  type SourceRow as FixtureSourceRow
} from "../golden/matching-evaluation.js";
import { matchingMappingSchema, type MatchingMapping } from "../golden/matching-fixture.js";
import { resolveConnection } from "../kpi/connection.js";
import type { Db } from "../kpi/db.js";
import { rootsOf } from "../relations/labels/context.js";
import { contextFormat, type LabelItem, type LibraryContext } from "../relations/labels/common.js";
import { labelFixtureSchema, type LabelFixture } from "../relations/labels/tally.js";
import {
  contentHash,
  displayedItem,
  type NoteText,
  type RenderSources
} from "../relations/labels/render.js";
import { storedBody } from "../relations/note-texts.js";
import {
  assertClusterOwnsConnectionFile,
  assertLoopbackConnection,
  describeError,
  openReadOnlyClient,
  repositoryRoot,
  scratchCloneRoot
} from "./export-labels.js";
import { labelDecisionSchema, type LabelDecision } from "./labels-format.js";

/**
 * The label writer of F6's recalibration (D28, spec 3.9, card T226): puts the panel's and the
 * fixture's labels into a SCRATCH CLONE, so the label export (T225) reads them back from the stores
 * and the dry run (T227) fits on them.
 *
 *   npx tsx scripts/calibration/seed-labels.ts --db <connection.json> --out <seed-labels.json> \
 *     [--panel scripts/fixtures/f3-relation-labels.json --library fixture|golden|corpus] \
 *     [--fixture-mapping .cache/golden/matching-fixture/mapping.json] [--dry-run]
 *
 * What is written, and how:
 * - A note pair that HAS a relation row in the clone and is not yet decided by a human is written
 *   through the product's own review path, `reviewNoteRelation` (the writer behind the Inbox's Keep
 *   and Remove verbs, `RelationReviewService.review`): `related` -> Keep, not related -> Remove, in a
 *   run of its own with its `kept` / `removed` event. No SQL writes a relation table here. A relation
 *   that already has a verdict is never overwritten (a verdict is final, I-R2/I-R3): the same verdict
 *   counts as already applied, the other one is excluded and counted.
 * - Everything else is joined OFFLINE, outside the database: a note pair with no relation row, a source
 *   pair (a source relation has no review verb here) and the fixture's root pairs are written to the
 *   output document with the clone's `relation_decisions` of the pair (scores and hashes).
 * - A panel pair whose content hash no longer matches the clone's current note text is counted and
 *   EXCLUDED (never applied): the panel judged other words. The hash is the panel's own
 *   (`render.ts` `contentHash` of the displayed content), recomputed from the clone's notes.
 *
 * Two classes of label, reported apart:
 * - `panel`: the 460 decision-21 labels (`scripts/fixtures/f3-relation-labels.json`), the pairs of the
 *   chosen `--library` (fixture = ENV-F, golden = ENV-G, corpus = ENV-C). A fixture pair that touches
 *   a held-out fixture root is excluded (`holdout_partition`, D3) and so `--fixture-mapping` is
 *   REQUIRED with the fixture library: the roots of each pair are resolved with the mapping;
 * - `synthetic`: derived from the matching fixture's root pairs (`--fixture-mapping`): each FORBIDDEN
 *   root pair of the tuning partition makes every note pair across its two roots a "not related"
 *   label; every tuning root pair, expected or forbidden, is also carried as a root-level label. The
 *   held-out partition stays sealed (D3: no held-out root enters a fit) and is counted and excluded;
 *   an EXPECTED root pair says the roots are related, not which notes are, so it writes no verdict.
 *
 * Safety: this script WRITES, so the target must be a scratch clone. The connection must be a
 * connection FILE under THIS repository's `.cache/f<N>/scratch/<clone>/` (the real path too, a link out
 * is refused) on a loopback host with no `host`/`hostaddr`/`port` override in the URL; there is no
 * `--allow-outside-scratch` and a URL is refused. Before the first write the server is asked for its
 * `data_directory`, which must be the file's own `dataDir` (else `postgres-data` beside it), inside
 * the same clone folder: a file that names a live profile's port, or a stale port that now serves
 * another cluster, writes nothing. A dry run opens a read-only session. The output holds ids,
 * hashes, scores and enumerations only, never a note's text. Order is plain code-unit order.
 *
 * Side effects of the product path, kept: `reviewNoteRelation` queues one deduplicated
 * `relation-promote` job per root of a typed relation, as the Inbox verb does; nothing here runs it.
 */

const execFileAsync = promisify(execFile);

export const seedUsage = `Usage: npx tsx scripts/calibration/seed-labels.ts --db <connection.json> [options]

  --db <file>             Connection file of a SCRATCH CLONE, under this repository's
                          .cache/f<N>/scratch/<clone>/ (loopback only; its dataDir, else postgres-data
                          beside it, must be the data directory of the server that answers).
                          Anything else is refused: this script writes, so there is no
                          --allow-outside-scratch and a postgres:// URL is not accepted.
  --panel <file.json>     The panel labels (scripts/fixtures/f3-relation-labels.json).
  --library <name>        REQUIRED with --panel: the library of this clone: fixture (ENV-F), golden
                          (ENV-G) or corpus (ENV-C). Labels of another library are counted and excluded.
  --fixture-mapping <f>   The matching fixture's mapping (.cache/golden/matching-fixture/mapping.json).
                          Only with --library fixture, and REQUIRED with --panel there: it resolves the
                          roots of every fixture pair (a held-out root is excluded, D3) and adds the
                          synthetic labels (forbidden tuning root pairs make note pairs).
  --out <file.json>       Write the memora-labels-seed/v1 document here (required unless --dry-run).
  --dry-run               Classify only, in a read-only session: write nothing to the clone and no document.
  --profile <name>        Name of the clone in the document (default: the connection file's slug or database name).
  --commit <sha>          The commit the run was made on (default: git rev-parse HEAD).
  --help                  Show this text.

At least one of --panel and --fixture-mapping is needed. A second run on the same clone and labels
writes nothing and reports the same counts. The password in a connection file is never printed.`;

/** Panel library -> the measurement base it was labelled on. */
export const panelLibraries = ["fixture", "golden", "corpus"] as const;
export type PanelLibrary = (typeof panelLibraries)[number];

// --- The output document --------------------------------------------------------------------------

export const seedSchemaId = "memora-labels-seed/v1";

/** Why a label was left out. Stable codes: T227 and the summary count by them. */
export const exclusionReasons = {
  library_other: "the label belongs to another library than this clone's",
  library_without_clone: "the label's library (Spike A) has no clone",
  panel_unresolved: "the panel gave no majority answer",
  note_missing: "a note of the pair is not in the clone",
  source_missing: "a source of the pair is not in the clone",
  hash_changed: "the pair's content hash no longer matches the clone's note text",
  reviewed_other_verdict: "the relation already has the other human verdict (never overwritten)",
  relation_gone: "the relation was deleted while the labels were written",
  holdout_partition: "a fixture pair that touches a held-out root (sealed, D3)",
  root_unresolved: "a root of the fixture pair is not in the clone (or its title is ambiguous)",
  duplicate_pair: "the pair is labelled twice in the input",
  already_labelled_by_panel: "the pair already has a panel label"
} as const;
export type ExclusionReason = keyof typeof exclusionReasons;

/** Why a label was joined offline instead of written as a review. */
export const offlineReasons = {
  no_relation_row: "the clone has no relation row for the pair",
  source_pair: "a source pair has no review verb here",
  root_pair: "a fixture root pair is a label about two roots, not two notes"
} as const;
export type OfflineReason = keyof typeof offlineReasons;

const anyId = z.string().min(1);

export const seedRecordSchema = z
  .object({
    /** The panel's pair id, or `synthetic:<kind>:<ids>`. */
    id: z.string().min(1),
    class: z.enum(["panel", "synthetic"]),
    /** `note` / `source`: the endpoints are note / source ids; `root`: a fixture root pair, as clone sources. */
    scope: z.enum(["note", "source", "root"]),
    library: z.string().nullable(),
    pair: z.tuple([anyId, anyId]),
    /** The label: are the two related. */
    related: z.boolean(),
    /**
     * Fixture pairs only (the fixture library's panel pairs and every synthetic label): `tuning` when
     * both roots are tuning roots, `holdout` when either is a held-out root (such a label is excluded),
     * null when it is not known (a root outside the fixture or the clone).
     */
    partition: z.enum(["tuning", "holdout"]).nullable(),
    /** Synthetic only: the fixture says the pair is expected or forbidden. */
    expectation: z.enum(["expected", "forbidden"]).nullable(),
    /** Panel only: what the panel said beyond related (the dry run's typer precision reads these). */
    panel: z
      .object({
        type: z.string().nullable(),
        direction: z.enum(["lo_to_hi", "hi_to_lo", "symmetric"]).nullable(),
        split: z.string().nullable(),
        pool: z.string().nullable(),
        stratum: z.number().int().nullable(),
        sets: z.array(z.string()),
        unanimous: z.boolean(),
        votes: z.object({ yes: z.number().int(), no: z.number().int() }).strict()
      })
      .strict()
      .nullable(),
    /**
     * `applied`: the clone's relation now carries this verdict (written now or already standing);
     * `joined_offline`: not written, joined to the pair's decisions; `excluded`: left out, with `reason`.
     */
    outcome: z.enum(["applied", "joined_offline", "excluded"]),
    /** An `ExclusionReason` or an `OfflineReason` code; null for `applied`. */
    reason: z.string().nullable(),
    /** The relation the verdict stands on (`applied` only): the join key to the label export. */
    relationId: z.string().nullable(),
    /** True when the pair's content hash was compared with the clone's note text (panel note pairs). */
    hashChecked: z.boolean(),
    /** The clone's `relation_decisions` of the pair (note pairs not excluded): scores and hashes. */
    decisions: z.array(labelDecisionSchema),
    /** The relation as stored, when the label stands on one (`applied`): its type and the direction it shows. */
    stored: z
      .object({ type: z.string().nullable(), direction: z.string().nullable() })
      .strict()
      .nullable(),
    /**
     * What the relation was before the verdict, from the verdict's own event: `applied` (the engine
     * applied it, or a pre-0056 row), `suggested` or `withdrawn`; null when no event says. A Remove of an
     * `applied` or `suggested` relation flips what the engine had shown.
     */
    priorState: z.enum(["applied", "suggested", "withdrawn"]).nullable(),
    /** A Keep whose panel type differs from the stored relation's (the stored relation is not changed). */
    typeMismatch: z.boolean(),
    /** A Keep whose panel direction differs from the direction the stored relation shows. */
    directionMismatch: z.boolean()
  })
  .strict();
export type SeedRecord = z.infer<typeof seedRecordSchema>;

const classSummarySchema = z
  .object({
    total: z.number().int().nonnegative(),
    applied: z.number().int().nonnegative(),
    joinedOffline: z.number().int().nonnegative(),
    /** Of `joinedOffline`: those with at least one decision (a score to fit on). */
    joinedOfflineWithDecisions: z.number().int().nonnegative(),
    excluded: z.number().int().nonnegative(),
    /** Of `applied`: Keeps whose panel type / shown direction differs from the stored relation's. */
    typeMismatch: z.number().int().nonnegative(),
    directionMismatch: z.number().int().nonnegative(),
    /** Of `applied`: Removes of a relation the engine had applied, suggested or withdrawn (a flip). */
    removedFromApplied: z.number().int().nonnegative(),
    removedFromSuggested: z.number().int().nonnegative(),
    removedFromWithdrawn: z.number().int().nonnegative()
  })
  .strict();
export type ClassSummary = z.infer<typeof classSummarySchema>;

export const seedDocumentSchema = z
  .object({
    schema: z.literal(seedSchemaId),
    profile: z.string().min(1),
    generatedAt: z.string().datetime({ offset: true }),
    commit: z.string().min(1),
    inputs: z
      .object({
        /** `labelSetSha256` of the panel file. */
        panelLabelSetSha256: z.string().nullable(),
        /** The mapping's own fixture hash. */
        fixtureSha256: z.string().nullable(),
        library: z.enum(panelLibraries).nullable()
      })
      .strict(),
    labels: z.array(seedRecordSchema),
    summary: z
      .object({
        panel: classSummarySchema,
        synthetic: classSummarySchema,
        /** `relation-promote` jobs waiting in the clone after the run (the reviews queue them; an app started on the clone would run them). Null on a clone without a jobs table. */
        promoteJobsWaiting: z.number().int().nonnegative().nullable(),
        excluded: z.array(
          z
            .object({
              class: z.enum(["panel", "synthetic"]),
              reason: z.string().min(1),
              count: z.number().int().positive()
            })
            .strict()
        )
      })
      .strict()
  })
  .strict();
export type SeedDocument = z.infer<typeof seedDocumentSchema>;

/** Parses a `memora-labels-seed/v1` document (T227 reads it through this). */
export function parseSeedDocument(value: unknown): SeedDocument {
  return seedDocumentSchema.parse(value);
}

// --- Labels in -------------------------------------------------------------------------------------

/** A label as the writer works with it, from either class. */
export interface SeedLabel {
  id: string;
  class: "panel" | "synthetic";
  scope: "note" | "source" | "root";
  library: string | null;
  /** Sorted endpoints (plain code-unit order, the order `relation_decisions` keys use). */
  pair: [string, string];
  related: boolean;
  expectation: "expected" | "forbidden" | null;
  /** The panel's content hash of a note pair; null: nothing to compare. */
  contentSha256: string | null;
  panel: SeedRecord["panel"];
  /** Set when the label is about the fixture's roots and the mapping told (see `SeedRecord.partition`). */
  partition: "tuning" | "holdout" | null;
  /** A reason decided before the clone is read (held-out, unresolved root). */
  preExcluded: ExclusionReason | null;
}

const sortedPair = (a: string, b: string): [string, string] => (a < b ? [a, b] : [b, a]);
const pairKey = (pair: readonly [string, string]) => `${pair[0]}:${pair[1]}`;
const codeUnitOrder = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** The panel's labels, every item as a label; the library filter is applied when the clone is read. */
export function panelLabels(fixture: LabelFixture): SeedLabel[] {
  return fixture.items.map((item) => ({
    id: item.pairId,
    class: "panel",
    scope: item.kind,
    library: item.library,
    pair: sortedPair(item.lo, item.hi),
    related: item.related === true,
    expectation: null,
    contentSha256: item.kind === "note" ? item.contentSha256 : null,
    panel: {
      type: item.type,
      direction: item.direction,
      split: item.split,
      pool: item.pool,
      stratum: item.stratum,
      sets: item.sets,
      unanimous: item.unanimous,
      votes: item.votes
    },
    partition: null,
    preExcluded: item.related === null ? "panel_unresolved" : null
  }));
}

// --- Reading the clone ------------------------------------------------------------------------------

export interface CloneNote {
  id: string;
  title: string;
  idea: string;
  body: string;
  language: string;
  sourceItemId: string;
}
export interface CloneSource {
  id: string;
  parentId: string | null;
  title: string;
  language: string;
}
export type RelationState = "kept" | "withdrawn" | "suggested" | "removed" | "applied";
export interface CloneRelation {
  id: string;
  state: RelationState;
  /** The relation's type, and the direction it shows (`noteRelationDirectionSql`: `unknown` for a typer's guess). */
  type: string | null;
  direction: string | null;
}

/** The notes of the labels, read once. Text stays in memory: only the hash of it leaves. */
async function readNotes(pool: Db, ids: readonly string[]): Promise<Map<string, CloneNote>> {
  const notes = new Map<string, CloneNote>();
  for (let start = 0; start < ids.length; start += 2_000) {
    const { rows } = await pool.query<CloneNote>(
      `select n.id::text as id, n.title, coalesce(n.idea_statement, '') as idea,
              coalesce(n.body_markdown, '') as body, n.language,
              n.created_from_source_item_id::text as "sourceItemId"
         from atomic_notes n where n.id = any($1::uuid[])`,
      [ids.slice(start, start + 2_000)]
    );
    for (const row of rows) notes.set(row.id, row);
  }
  return notes;
}

async function readSources(pool: Db): Promise<CloneSource[]> {
  const { rows } = await pool.query<CloneSource>(
    `select id::text as id, parent_source_item_id::text as "parentId", title, language
       from source_items order by id`
  );
  return rows;
}

/**
 * The relation rows of the pairs, in either stored order. The state is the visibility module's total
 * label (`noteRelationStateLabelSql`): the only way this script reads a relation's state (I-R9).
 */
async function readRelations(
  pool: Db,
  pairs: readonly (readonly [string, string])[]
): Promise<Map<string, CloneRelation>> {
  const found = new Map<string, CloneRelation>();
  for (let start = 0; start < pairs.length; start += 2_000) {
    const chunk = pairs.slice(start, start + 2_000);
    const { rows } = await pool.query<{
      id: string;
      lo: string;
      hi: string;
      state: RelationState;
      type: string | null;
      shown: string | null;
    }>(
      `select r.id::text as id, p.lo::text as lo, p.hi::text as hi,
              ${noteRelationStateLabelSql("r")} as state, r.relation_type as type,
              ${noteRelationDirectionSql("r")} as shown
         from unnest($1::uuid[], $2::uuid[]) as p(lo, hi)
         join atomic_note_relations r
           on (r.source_atomic_note_id = p.lo and r.target_atomic_note_id = p.hi)
           or (r.source_atomic_note_id = p.hi and r.target_atomic_note_id = p.lo)
        order by r.id`,
      [chunk.map((pair) => pair[0]), chunk.map((pair) => pair[1])]
    );
    for (const row of rows) {
      const key = pairKey(sortedPair(row.lo, row.hi));
      if (!found.has(key))
        found.set(key, { id: row.id, state: row.state, type: row.type, direction: row.shown });
    }
  }
  return found;
}

/** The decisions of the pairs (`relation_decisions`), per pair key, as the export carries them. */
async function readDecisions(
  pool: Db,
  keys: readonly string[]
): Promise<Map<string, LabelDecision[]>> {
  const found = new Map<string, LabelDecision[]>();
  for (let start = 0; start < keys.length; start += 2_000) {
    const { rows } = await pool.query<LabelDecision & { pairKey: string }>(
      `select d.pair_key as "pairKey", d.decider_key as "deciderKey", d.score_scale as "scoreScale",
              d.lo_to_hi_score as "scoreLoHi", d.hi_to_lo_score as "scoreHiLo",
              d.lo_content_hash as "loHash", d.hi_content_hash as "hiHash"
         from relation_decisions d
        where d.pair_key = any($1::text[])
        order by d.pair_key collate "C", d.decider_key collate "C"`,
      [keys.slice(start, start + 2_000)]
    );
    for (const { pairKey: key, ...decision } of rows) {
      const list = found.get(key) ?? [];
      list.push(labelDecisionSchema.parse(decision));
      found.set(key, list);
    }
  }
  return found;
}

/**
 * What each relation was before its verdict, from the verdict's own event (`relation_events` of kind
 * `kept` / `removed`, the first of the relation: a verdict is final). The image is stable across runs,
 * unlike the relation's state, which is the verdict itself once written.
 */
async function readPriorStates(
  db: Db,
  relationIds: readonly string[]
): Promise<Map<string, "applied" | "suggested" | "withdrawn">> {
  const found = new Map<string, "applied" | "suggested" | "withdrawn">();
  for (let start = 0; start < relationIds.length; start += 2_000) {
    const { rows } = await db.query<{ id: string; band: string | null; vetoSource: string | null }>(
      `select distinct on (e.relation_id) e.relation_id::text as id, e.before ->> 'band' as band,
              e.before ->> 'veto_source' as "vetoSource"
         from relation_events e
        where e.relation_kind = 'note' and e.kind in ('kept', 'removed')
          and e.relation_id = any($1::uuid[])
        order by e.relation_id, e.seq`,
      [relationIds.slice(start, start + 2_000)]
    );
    for (const row of rows)
      found.set(
        row.id,
        row.vetoSource !== null ? "withdrawn" : row.band === "suggest" ? "suggested" : "applied"
      );
  }
  return found;
}

/** `relation-promote` jobs waiting in the clone; null when the table is not there. */
async function countPromoteJobs(db: Db): Promise<number | null> {
  try {
    const { rows } = await db.query<{ n: string }>(
      `select count(*) as n from jobs where type = 'relation-promote' and status = 'queued'`
    );
    return Number(rows[0]?.n ?? 0);
  } catch {
    return null;
  }
}

// --- The panel's content hash, recomputed ------------------------------------------------------------

/**
 * The panel's `contentSha256` of a note pair as the clone reads now: the code of `render.ts`
 * (`displayedItem`, `contentHash`) over the clone's own notes, sources and languages, so a change of
 * what the judges saw (title, idea, the first 600 characters of the body, the source title chain, the
 * language) changes it. The maps are built once; the returned function hashes one pair.
 */
export function noteContentHasher(
  notes: ReadonlyMap<string, CloneNote>,
  sources: readonly CloneSource[]
): (library: PanelLibrary, pair: readonly [string, string]) => string {
  const rootOf = rootsOf(sources);
  const context: LibraryContext = {
    format: contextFormat,
    version: 1,
    profile: "clone",
    libraryDigest: "",
    rootVectorBasis: "",
    sources: sources.map((source) => ({
      id: source.id,
      parentId: source.parentId,
      rootId: rootOf.get(source.id) ?? source.id,
      title: source.title,
      language: source.language
    })),
    notes: [...notes.values()].map((note) => ({
      id: note.id,
      sourceItemId: note.sourceItemId,
      rootId: rootOf.get(note.sourceItemId) ?? note.sourceItemId,
      language: note.language,
      leafTopicId: null
    })),
    roots: []
  };
  const texts = new Map<string, NoteText>(
    [...notes.values()].map((note) => [
      note.id,
      { title: note.title, idea: note.idea, body: storedBody(note.body) }
    ])
  );
  const render: RenderSources = {
    contexts: { fixture: context, golden: context, corpus: context },
    evidence: {},
    texts: { fixture: texts, golden: texts, corpus: texts },
    spikeRoots: new Map(),
    spikeRootTitles: new Map()
  };
  return (library, pair) => {
    const item: LabelItem = {
      pairId: `note:${library}:${pairKey(pair)}`,
      kind: "note",
      library,
      lo: pair[0],
      hi: pair[1],
      loRoot: pair[0],
      hiRoot: pair[1],
      group: `${library}:${pairKey(pair)}`,
      sets: [],
      pool: null,
      stratum: null,
      score: null,
      split: null,
      partitions: null
    };
    return contentHash(displayedItem(item, render));
  };
}

// --- The fixture's roots in the clone ---------------------------------------------------------------

export type Partition = "tuning" | "holdout";

/** The fixture's roots as the clone holds them, and the partition each belongs to. */
export interface FixtureWorld {
  mapping: MatchingMapping;
  index: RootIndex;
  /** Partition of each fixture root id: `mapping.roots[]` says, never a pair's own entry (not re-validated). */
  partitionOfRoot: ReadonlyMap<string, Partition>;
  /** Current notes per fixture root id. */
  currentNotesOfRoot: ReadonlyMap<string, readonly string[]>;
}

/** Resolves the fixture's roots in the clone (by title, as the evaluator does) and every note's root. */
export async function readFixtureWorld(
  db: Db,
  mapping: MatchingMapping,
  sources: readonly CloneSource[]
): Promise<FixtureWorld> {
  const { rows } = await db.query<FixtureNoteRow & { current: boolean }>(
    `select n.id::text as id, n.created_from_source_item_id::text as "sourceItemId",
            (n.status not in ('rejected', 'archived') and n.supersession_status = 'current') as current
       from atomic_notes n`
  );
  const index = createRootIndex({
    mapping,
    sources: sources.map<FixtureSourceRow>((source) => ({
      id: source.id,
      parentId: source.parentId,
      title: source.title
    })),
    notes: rows.map(({ id, sourceItemId }) => ({ id, sourceItemId }))
  });
  const currentNotesOfRoot = new Map<string, string[]>();
  for (const note of rows) {
    if (!note.current) continue;
    const root = index.rootOfNote(note.id);
    if (root) currentNotesOfRoot.set(root, [...(currentNotesOfRoot.get(root) ?? []), note.id]);
  }
  return {
    mapping,
    index,
    partitionOfRoot: new Map(mapping.roots.map((root) => [root.id, root.partition])),
    currentNotesOfRoot
  };
}

/** A pair's partition from its two roots': holdout if either is, tuning if both are, null if one is unknown. */
export function pairPartition(
  first: Partition | undefined,
  second: Partition | undefined
): Partition | null {
  if (first === "holdout" || second === "holdout") return "holdout";
  return first === "tuning" && second === "tuning" ? "tuning" : null;
}

const noteRootPartition = (world: FixtureWorld, noteId: string): Partition | undefined => {
  const root = world.index.rootOfNote(noteId);
  return root ? world.partitionOfRoot.get(root) : undefined;
};
const sourceRootPartition = (world: FixtureWorld, sourceId: string): Partition | undefined => {
  const root = world.index.rootOfSource(sourceId);
  return root ? world.partitionOfRoot.get(root) : undefined;
};

// --- Synthetic labels from the fixture -----------------------------------------------------------------

/**
 * The fixture's root pairs as labels. A pair that touches a held-out root is counted and excluded (D3):
 * the partition comes from `mapping.roots[]`, so a pair filed as tuning that names a held-out root is
 * still held out. A root pair that resolves in the clone is a root-level label; a FORBIDDEN tuning pair
 * also makes a "not related" label of every note pair across its two roots that the clone holds a
 * relation row or a decision for.
 */
export async function syntheticLabels(db: Db, world: FixtureWorld): Promise<SeedLabel[]> {
  const { mapping, index } = world;
  const dbRootOf = index.resolution.dbRootByRoot;
  const labels: SeedLabel[] = [];
  const base = {
    class: "synthetic" as const,
    library: "fixture",
    contentSha256: null,
    panel: null
  };
  const entries = [
    ...mapping.expectedRootPairs.map((entry) => ({ ...entry, expectation: "expected" as const })),
    ...mapping.forbiddenRootPairs.map((entry) => ({ ...entry, expectation: "forbidden" as const }))
  ];
  const forbiddenNotePairs = new Map<string, [string, string]>();
  for (const entry of entries) {
    const [a, b] = entry.pair;
    const id = `synthetic:root:${entry.expectation}:${[a, b].sort(codeUnitOrder).join(":")}`;
    const dbA = dbRootOf.get(a);
    const dbB = dbRootOf.get(b);
    const own = pairPartition(world.partitionOfRoot.get(a), world.partitionOfRoot.get(b));
    // A pair is tuning only when its own entry and both of its roots say so.
    const partition: Partition | null = entry.partition === "holdout" ? "holdout" : own;
    const rootLabel = (preExcluded: ExclusionReason | null): SeedLabel => ({
      ...base,
      id,
      scope: "root",
      pair: sortedPair(dbA ?? a, dbB ?? b),
      related: entry.expectation === "expected",
      expectation: entry.expectation,
      partition,
      preExcluded
    });
    if (partition === "holdout") {
      labels.push(rootLabel("holdout_partition"));
      continue;
    }
    if (partition === null || !dbA || !dbB) {
      labels.push(rootLabel("root_unresolved"));
      continue;
    }
    labels.push(rootLabel(null));
    if (entry.expectation !== "forbidden") continue;
    // Every note pair across the two roots that the clone knows something about.
    const left = world.currentNotesOfRoot.get(a) ?? [];
    const right = world.currentNotesOfRoot.get(b) ?? [];
    if (left.length === 0 || right.length === 0) continue;
    for (const pair of await pairsAcross(db, left, right))
      forbiddenNotePairs.set(pairKey(pair), pair);
  }
  for (const pair of [...forbiddenNotePairs.values()].sort((x, y) =>
    codeUnitOrder(pairKey(x), pairKey(y))
  ))
    labels.push({
      ...base,
      id: `synthetic:forbidden:${pairKey(pair)}`,
      scope: "note",
      pair,
      related: false,
      expectation: "forbidden",
      partition: "tuning",
      preExcluded: null
    });
  return labels;
}

/** Note pairs across two note sets that have a relation row or a decision in the clone. */
async function pairsAcross(
  db: Db,
  left: readonly string[],
  right: readonly string[]
): Promise<[string, string][]> {
  const pairs = new Map<string, [string, string]>();
  const add = (a: string, b: string) => {
    const pair = sortedPair(a, b);
    pairs.set(pairKey(pair), pair);
  };
  const relations = await db.query<{ a: string; b: string }>(
    `select r.source_atomic_note_id::text as a, r.target_atomic_note_id::text as b
       from atomic_note_relations r
      where (r.source_atomic_note_id = any($1::uuid[]) and r.target_atomic_note_id = any($2::uuid[]))
         or (r.source_atomic_note_id = any($2::uuid[]) and r.target_atomic_note_id = any($1::uuid[]))`,
    [left, right]
  );
  for (const row of relations.rows) add(row.a, row.b);
  const decisions = await db.query<{ a: string; b: string }>(
    `select d.lo_atomic_note_id::text as a, d.hi_atomic_note_id::text as b
       from relation_decisions d
      where (d.lo_atomic_note_id = any($1::uuid[]) and d.hi_atomic_note_id = any($2::uuid[]))
         or (d.lo_atomic_note_id = any($2::uuid[]) and d.hi_atomic_note_id = any($1::uuid[]))`,
    [left, right]
  );
  for (const row of decisions.rows) add(row.a, row.b);
  return [...pairs.values()];
}

// --- Planning --------------------------------------------------------------------------------------

/** What the writer will do with a label. */
export type PlanAction =
  | { kind: "review"; relationId: string; verdict: "keep" | "remove" }
  | { kind: "standing"; relationId: string }
  | { kind: "offline"; reason: OfflineReason }
  | { kind: "excluded"; reason: ExclusionReason };

export interface PlanItem {
  label: SeedLabel;
  action: PlanAction;
  hashChecked: boolean;
  /** The label's partition (a fixture label), as the plan resolved it. */
  partition: Partition | null;
  /** The relation row the label stands on or would be written to, as the clone holds it now. */
  relation: CloneRelation | null;
}

/** What the plan needs to know about the clone. */
export interface CloneSnapshot {
  notes: ReadonlyMap<string, CloneNote>;
  sources: readonly CloneSource[];
  relations: ReadonlyMap<string, CloneRelation>;
  /** The fixture's roots; required to place a fixture-library panel pair. */
  world: FixtureWorld | null;
}

/** Classifies every label against the clone: the rules of the writer, in the order they apply. */
export function planLabels(
  labels: readonly SeedLabel[],
  snapshot: CloneSnapshot,
  options: { library: PanelLibrary | null }
): PlanItem[] {
  const sourceIds = new Set(snapshot.sources.map((source) => source.id));
  const hashOf = noteContentHasher(snapshot.notes, snapshot.sources);
  const seen = new Set<string>();
  const panelPairs = new Set(
    labels
      .filter((label) => label.class === "panel" && label.scope === "note")
      .map((label) => pairKey(label.pair))
  );
  const items: PlanItem[] = [];
  const add = (
    label: SeedLabel,
    action: PlanAction,
    extra: Partial<Pick<PlanItem, "hashChecked" | "partition" | "relation">> = {}
  ): void => {
    items.push({
      label,
      action,
      hashChecked: extra.hashChecked ?? false,
      partition: extra.partition ?? label.partition,
      relation: extra.relation ?? null
    });
  };
  const exclude = (
    label: SeedLabel,
    reason: ExclusionReason,
    extra: Partial<Pick<PlanItem, "hashChecked" | "partition">> = {}
  ): void => add(label, { kind: "excluded", reason }, extra);

  for (const label of labels) {
    if (label.preExcluded) {
      exclude(label, label.preExcluded);
      continue;
    }
    if (label.class === "panel") {
      if (!(panelLibraries as readonly string[]).includes(label.library ?? "")) {
        exclude(label, "library_without_clone");
        continue;
      }
      if (options.library && label.library !== options.library) {
        exclude(label, "library_other");
        continue;
      }
    }
    const identity = `${label.class}\u0000${label.scope}\u0000${pairKey(label.pair)}`;
    if (seen.has(identity)) {
      exclude(label, "duplicate_pair");
      continue;
    }
    seen.add(identity);
    if (label.scope === "root") {
      add(label, { kind: "offline", reason: "root_pair" });
      continue;
    }
    if (label.scope === "source") {
      if (!label.pair.every((id) => sourceIds.has(id))) {
        exclude(label, "source_missing");
        continue;
      }
      // A fixture source pair is placed by the same mapping; it is joined offline, so only recorded.
      const world = label.library === "fixture" ? snapshot.world : null;
      const partition = world
        ? pairPartition(
            sourceRootPartition(world, label.pair[0]),
            sourceRootPartition(world, label.pair[1])
          )
        : null;
      add(label, { kind: "offline", reason: "source_pair" }, { partition });
      continue;
    }
    // A note pair.
    if (label.class === "synthetic" && panelPairs.has(pairKey(label.pair))) {
      exclude(label, "already_labelled_by_panel");
      continue;
    }
    if (!label.pair.every((id) => snapshot.notes.has(id))) {
      exclude(label, "note_missing");
      continue;
    }
    let partition = label.partition;
    if (label.class === "panel" && label.library === "fixture") {
      // D3: a fixture pair is written only when both notes sit under tuning roots.
      const world = snapshot.world;
      if (!world) throw new Error("A fixture pair cannot be placed without the fixture mapping.");
      partition = pairPartition(
        noteRootPartition(world, label.pair[0]),
        noteRootPartition(world, label.pair[1])
      );
      if (partition === "holdout") {
        exclude(label, "holdout_partition", { partition });
        continue;
      }
      if (partition === null) {
        exclude(label, "root_unresolved", { partition });
        continue;
      }
    }
    let hashChecked = false;
    if (label.contentSha256 !== null) {
      hashChecked = true;
      const library = label.library as PanelLibrary;
      if (hashOf(library, label.pair) !== label.contentSha256) {
        exclude(label, "hash_changed", { hashChecked: true, partition });
        continue;
      }
    }
    const relation = snapshot.relations.get(pairKey(label.pair));
    if (!relation) {
      add(label, { kind: "offline", reason: "no_relation_row" }, { hashChecked, partition });
      continue;
    }
    const wanted = label.related ? "kept" : "removed";
    if (relation.state === "kept" || relation.state === "removed") {
      add(
        label,
        relation.state === wanted
          ? { kind: "standing", relationId: relation.id }
          : { kind: "excluded", reason: "reviewed_other_verdict" },
        { hashChecked, partition, relation }
      );
      continue;
    }
    add(
      label,
      { kind: "review", relationId: relation.id, verdict: label.related ? "keep" : "remove" },
      { hashChecked, partition, relation }
    );
  }
  return items;
}

// --- Writing and the document -----------------------------------------------------------------------

export interface SeedOptions {
  readonly profile: string;
  readonly commit: string;
  readonly library: PanelLibrary | null;
  readonly dryRun?: boolean;
  readonly now?: () => Date;
}

export interface SeedInputs {
  readonly panel: LabelFixture | null;
  readonly mapping: MatchingMapping | null;
}

export interface SeedResult {
  /** Null on a dry run. */
  document: SeedDocument | null;
  plan: PlanItem[];
  /** Verdicts this run wrote through `reviewNoteRelation`. */
  writtenNow: number;
  /** Labels whose verdict already stood (a second run, or the owner's own). */
  alreadyApplied: number;
  /** Dry run: relations a real run would review. */
  wouldWrite: number;
  /** `relation-promote` jobs this run's reviews queued (deduplicated by the product); null: no jobs table. */
  promoteQueuedNow: number | null;
  /** The records, also on a dry run (then with the plan's own facts only). */
  records: SeedRecord[];
  promoteJobsWaiting: number | null;
}

const emptySummary = (): ClassSummary => ({
  total: 0,
  applied: 0,
  joinedOffline: 0,
  joinedOfflineWithDecisions: 0,
  excluded: 0,
  typeMismatch: 0,
  directionMismatch: 0,
  removedFromApplied: 0,
  removedFromSuggested: 0,
  removedFromWithdrawn: 0
});

/** The database a run reads from, and the pool it writes through (null: nothing is written). */
export interface SeedDatabase {
  readonly reader: Db;
  readonly writer: PgPool | null;
}

const outcomeOf = (action: PlanAction): SeedRecord["outcome"] =>
  action.kind === "standing" || action.kind === "review"
    ? "applied"
    : action.kind === "offline"
      ? "joined_offline"
      : "excluded";

/**
 * Reads the clone, plans, writes the verdicts through the product's review path, and builds the
 * document. `database.writer` must be a pool on a SCRATCH clone (the callers check: `assertScratchTarget`
 * and `assertClusterOwnsConnectionFile`); with none, nothing is written and no document is made.
 */
export async function seedLabels(
  database: SeedDatabase,
  inputs: SeedInputs,
  options: SeedOptions
): Promise<SeedResult> {
  const { reader, writer } = database;
  const dryRun = options.dryRun === true || writer === null;
  if (inputs.mapping && options.library !== "fixture")
    throw new Error("--fixture-mapping only applies to --library fixture.");
  const inScopeFixture =
    inputs.panel !== null &&
    (options.library === null || options.library === "fixture") &&
    inputs.panel.items.some((item) => item.library === "fixture");
  if (inScopeFixture && !inputs.mapping)
    throw new Error(
      "Refusing: the panel holds fixture pairs and --fixture-mapping is required, so that a pair " +
        "that touches a held-out root can be told and excluded (D3)."
    );
  const sources = await readSources(reader);
  const world = inputs.mapping ? await readFixtureWorld(reader, inputs.mapping, sources) : null;
  const labels: SeedLabel[] = [
    ...(inputs.panel ? panelLabels(inputs.panel) : []),
    ...(world ? await syntheticLabels(reader, world) : [])
  ];
  const noteLabels = labels.filter((label) => label.scope === "note" && !label.preExcluded);
  const noteIds = [...new Set(noteLabels.flatMap((label) => label.pair))].sort(codeUnitOrder);
  const [notes, relations] = await Promise.all([
    readNotes(reader, noteIds),
    readRelations(
      reader,
      noteLabels.map((label) => label.pair)
    )
  ]);
  const plan = planLabels(
    labels,
    { notes, sources, relations, world },
    { library: options.library }
  );

  let writtenNow = 0;
  let alreadyApplied = 0;
  let wouldWrite = 0;
  const promoteBefore = dryRun ? null : await countPromoteJobs(reader);
  const outcomes = new Map<PlanItem, PlanAction>();
  for (const item of plan) {
    const action = item.action;
    if (action.kind === "standing") alreadyApplied += 1;
    if (action.kind !== "review") {
      outcomes.set(item, action);
      continue;
    }
    if (dryRun) {
      wouldWrite += 1;
      outcomes.set(item, action);
      continue;
    }
    // The product's writer: the same call the Inbox's Keep and Remove verbs end in.
    const reviewed = await reviewNoteRelation(writer, {
      relationId: action.relationId,
      verdict: action.verdict
    });
    const wanted = action.verdict === "keep" ? "kept" : "removed";
    if (!reviewed) outcomes.set(item, { kind: "excluded", reason: "relation_gone" });
    else if (reviewed.result.outcome !== wanted)
      outcomes.set(item, { kind: "excluded", reason: "reviewed_other_verdict" });
    else {
      if (reviewed.result.changed) writtenNow += 1;
      else alreadyApplied += 1;
      outcomes.set(item, { kind: "standing", relationId: action.relationId });
    }
  }
  const promoteAfter = dryRun ? null : await countPromoteJobs(reader);
  const promoteQueuedNow =
    promoteBefore === null || promoteAfter === null
      ? null
      : Math.max(0, promoteAfter - promoteBefore);

  // The decisions of every note pair that is not left out: they are the scores T227 fits on.
  const decisionKeys = plan
    .filter((item) => item.label.scope === "note" && outcomes.get(item)!.kind !== "excluded")
    .map((item) => pairKey(item.label.pair));
  const decisions = dryRun
    ? new Map<string, LabelDecision[]>()
    : await readDecisions(reader, [...new Set(decisionKeys)].sort(codeUnitOrder));
  const standingIds = plan.flatMap((item) => {
    const action = outcomes.get(item)!;
    return action.kind === "standing" ? [action.relationId] : [];
  });
  const priors = dryRun ? new Map() : await readPriorStates(reader, [...new Set(standingIds)]);

  const records: SeedRecord[] = plan.map((item) => {
    const action = outcomes.get(item)!;
    const { label } = item;
    const own = label.scope === "note" && action.kind !== "excluded";
    const standing = action.kind === "standing" || action.kind === "review";
    const relation = standing ? item.relation : null;
    return {
      id: label.id,
      class: label.class,
      scope: label.scope,
      library: label.library,
      pair: label.pair,
      related: label.related,
      partition: item.partition,
      expectation: label.expectation,
      panel: label.panel,
      outcome: outcomeOf(action),
      reason: action.kind === "offline" || action.kind === "excluded" ? action.reason : null,
      relationId: standing ? action.relationId : null,
      hashChecked: item.hashChecked,
      decisions: own ? (decisions.get(pairKey(label.pair)) ?? []) : [],
      stored: relation ? { type: relation.type, direction: relation.direction } : null,
      // A dry run has no event yet: the relation's own state stands for what it was.
      priorState: !standing
        ? null
        : (priors.get(action.relationId) ??
          (action.kind === "review" &&
          (item.relation?.state === "applied" ||
            item.relation?.state === "suggested" ||
            item.relation?.state === "withdrawn")
            ? item.relation.state
            : null)),
      typeMismatch:
        relation !== null &&
        label.related &&
        label.panel?.type != null &&
        relation.type !== label.panel.type,
      directionMismatch:
        relation !== null &&
        label.related &&
        label.panel?.direction != null &&
        relation.direction !== label.panel.direction
    };
  });
  records.sort(
    (a, b) =>
      codeUnitOrder(a.class, b.class) ||
      codeUnitOrder(a.scope, b.scope) ||
      codeUnitOrder(a.id, b.id)
  );
  const promoteJobsWaiting = dryRun ? null : promoteAfter;
  const document = dryRun
    ? null
    : seedDocumentSchema.parse({
        schema: seedSchemaId,
        profile: options.profile,
        generatedAt: (options.now?.() ?? new Date()).toISOString(),
        commit: options.commit,
        inputs: {
          panelLabelSetSha256: inputs.panel?.labelSetSha256 ?? null,
          fixtureSha256: inputs.mapping?.fixture.sha256 ?? null,
          library: options.library
        },
        labels: records,
        summary: summarize(records, promoteJobsWaiting)
      });
  return {
    document,
    plan,
    writtenNow,
    alreadyApplied,
    wouldWrite,
    promoteQueuedNow,
    records,
    promoteJobsWaiting
  };
}

/** `seedLabels` on one pool: it reads and writes through it (a dry run only reads). */
export function seedLabelsOnPool(
  pool: PgPool,
  inputs: SeedInputs,
  options: SeedOptions
): Promise<SeedResult> {
  return seedLabels({ reader: pool, writer: options.dryRun ? null : pool }, inputs, options);
}

/** Counts per class and per exclusion reason, from the records only. */
export function summarize(
  records: readonly SeedRecord[],
  promoteJobsWaiting: number | null = null
): SeedDocument["summary"] {
  const byClass = { panel: emptySummary(), synthetic: emptySummary() };
  const excluded = new Map<
    string,
    { class: "panel" | "synthetic"; reason: string; count: number }
  >();
  for (const record of records) {
    const summary = byClass[record.class];
    summary.total += 1;
    if (record.outcome === "applied") {
      summary.applied += 1;
      if (record.typeMismatch) summary.typeMismatch += 1;
      if (record.directionMismatch) summary.directionMismatch += 1;
      if (!record.related && record.priorState === "applied") summary.removedFromApplied += 1;
      if (!record.related && record.priorState === "suggested") summary.removedFromSuggested += 1;
      if (!record.related && record.priorState === "withdrawn") summary.removedFromWithdrawn += 1;
    } else if (record.outcome === "joined_offline") {
      summary.joinedOffline += 1;
      if (record.decisions.length > 0) summary.joinedOfflineWithDecisions += 1;
    } else {
      summary.excluded += 1;
      const key = `${record.class}\u0000${record.reason}`;
      const held = excluded.get(key);
      if (held) held.count += 1;
      else excluded.set(key, { class: record.class, reason: record.reason ?? "", count: 1 });
    }
  }
  return {
    ...byClass,
    promoteJobsWaiting,
    excluded: [...excluded.values()].sort(
      (a, b) => codeUnitOrder(a.class, b.class) || codeUnitOrder(a.reason, b.reason)
    )
  };
}

/** The lines the run prints: counts, reason codes and their fixed descriptions, never a note's text. */
export function summaryLines(result: SeedResult, dryRun: boolean): string[] {
  const lines: string[] = [];
  const summary = result.document?.summary ?? summarize(result.records);
  for (const cls of ["panel", "synthetic"] as const) {
    const value = summary[cls];
    if (value.total === 0) continue;
    lines.push(
      `[seed] ${cls}: ${value.total} labels: applied ${value.applied}, joined offline ${value.joinedOffline} ` +
        `(${value.joinedOfflineWithDecisions} with decisions), excluded ${value.excluded}`
    );
    if (value.typeMismatch + value.directionMismatch > 0)
      lines.push(
        `[seed] ${cls}: kept where the panel's type differs from the stored one: ${value.typeMismatch}; ` +
          `where its direction differs from the one shown: ${value.directionMismatch} (the stored relation is not changed)`
      );
    const flips =
      value.removedFromApplied + value.removedFromSuggested + value.removedFromWithdrawn;
    if (flips > 0)
      lines.push(
        `[seed] ${cls}: ${dryRun ? "would remove" : "removed"} what the engine had applied ${value.removedFromApplied}, ` +
          `suggested ${value.removedFromSuggested}, withdrawn ${value.removedFromWithdrawn}`
      );
  }
  lines.push(
    dryRun
      ? `[seed] dry run: ${result.wouldWrite} verdicts would be written, ${result.alreadyApplied} already stand`
      : `[seed] verdicts written now: ${result.writtenNow}; already applied: ${result.alreadyApplied}`
  );
  if (!dryRun && result.promoteJobsWaiting !== null)
    lines.push(
      `[seed] relation-promote jobs queued by this run: ${result.promoteQueuedNow ?? 0}; ` +
        `waiting in the clone: ${result.promoteJobsWaiting} (an app started on this clone would run them)`
    );
  for (const entry of summary.excluded) {
    const text = (exclusionReasons as Record<string, string>)[entry.reason] ?? entry.reason;
    lines.push(`[seed] excluded ${entry.class} ${entry.reason}: ${entry.count} (${text})`);
  }
  return lines;
}

// --- The scratch rule -------------------------------------------------------------------------------

/**
 * Clone folders under `.cache/f<N>/scratch/` that hold other people's data, by the name's start and
 * without regard to case: `backup`, `nightly` (also `nightly-bases`) and `ab` (`ab`, `ab-x`).
 */
const protectedCloneName = /^(?:backup|nightly|ab(?:$|[-_.]))/iu;

/**
 * A path is a scratch clone's only under THIS repository's `.cache/f<N>/scratch/<clone>/` (never a real
 * profile, a backup or the nightly bases, and not the same shape somewhere else on disk). Strict on
 * purpose: T225's reader also accepts F0's flat `.cache/f0/scratch-<name>.json`, which this writer
 * does not. `repo` is the repository's real path.
 */
export function isSeedTargetPath(path: string, repo: string = repositoryRoot): boolean {
  const clone = scratchCloneRoot(path, repo, false);
  if (!clone) return false;
  return !protectedCloneName.test(clone.slice(clone.lastIndexOf("/") + 1));
}

/**
 * Refuses everything that is not a connection file of a scratch clone: a URL, a path outside this
 * repository's `.cache/f<N>/scratch/<clone>/` (judged by the real path, so a link out is refused), a
 * backup or nightly folder. There is no way around it: this script writes. That the server which
 * answers is the clone's own is checked later, once connected (`assertClusterOwnsConnectionFile`).
 */
export async function assertScratchTarget(
  db: string,
  repo: string = repositoryRoot
): Promise<void> {
  if (/^postgres(ql)?:\/\//iu.test(db))
    throw new Error(
      "Refusing a postgres:// URL: this script writes, so it takes only a scratch clone's connection file."
    );
  let real: string;
  try {
    real = await realpath(resolve(db));
  } catch {
    throw new Error("Cannot read the connection file.");
  }
  if (!isSeedTargetPath(real, repo))
    throw new Error(
      "Refusing a target outside this repository's .cache/f<N>/scratch/<clone>/ (it may be a real " +
        "profile); this script writes and has no --allow-outside-scratch."
    );
}

// --- Command line -----------------------------------------------------------------------------------

export interface SeedArgs {
  readonly db: string;
  readonly panel: string | null;
  readonly library: PanelLibrary | null;
  readonly fixtureMapping: string | null;
  readonly out: string | null;
  readonly dryRun: boolean;
  readonly profile: string | null;
  readonly commit: string | null;
}

export function parseSeedArgs(
  argv: readonly string[]
): { kind: "help" } | ({ kind: "run" } & SeedArgs) {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      db: { type: "string" },
      panel: { type: "string" },
      library: { type: "string" },
      "fixture-mapping": { type: "string" },
      out: { type: "string" },
      "dry-run": { type: "boolean" },
      profile: { type: "string" },
      commit: { type: "string" },
      help: { type: "boolean", short: "h" }
    },
    strict: true,
    allowPositionals: false
  });
  if (values.help) return { kind: "help" };
  if (!values.db) throw new Error("--db is required.");
  if (!values.panel && !values["fixture-mapping"])
    throw new Error("At least one of --panel and --fixture-mapping is required.");
  if (
    values.library !== undefined &&
    !(panelLibraries as readonly string[]).includes(values.library)
  )
    throw new Error(`--library must be one of ${panelLibraries.join(", ")}.`);
  if (values.panel && values.library === undefined)
    throw new Error("--library is required with --panel.");
  if (values["fixture-mapping"] && values.library !== "fixture")
    throw new Error("--fixture-mapping applies only with --library fixture.");
  if (values.library !== undefined && !values.panel && !values["fixture-mapping"])
    throw new Error("--library applies to --panel and --fixture-mapping.");
  const dryRun = values["dry-run"] === true;
  if (!dryRun && !values.out) throw new Error("--out is required (or --dry-run).");
  return {
    kind: "run",
    db: values.db,
    panel: values.panel ?? null,
    library: (values.library as PanelLibrary | undefined) ?? null,
    fixtureMapping: values["fixture-mapping"] ?? null,
    out: values.out ?? null,
    dryRun,
    profile: values.profile ?? null,
    commit: values.commit ?? null
  };
}

async function headCommit(): Promise<string> {
  try {
    const { stdout } = await execFileAsync("git", ["rev-parse", "HEAD"], {
      cwd: resolve(dirname(fileURLToPath(import.meta.url)), "..", "..")
    });
    return stdout.trim() || "unknown";
  } catch {
    return "unknown";
  }
}

async function readJson(path: string, what: string): Promise<unknown> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch {
    throw new Error(`Cannot read the ${what} "${path}".`);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`The ${what} "${path}" is not valid JSON.`);
  }
}

/** The repository the gate anchors to; the tests point it at a temporary tree. */
export interface SeedCliOptions {
  readonly repoRoot?: string;
}

/** Runs the command line; resolves to the exit code. */
export async function runSeedCli(
  argv: readonly string[],
  cli: SeedCliOptions = {}
): Promise<number> {
  const command = parseSeedArgs(argv);
  if (command.kind === "help") {
    console.info(seedUsage);
    return 0;
  }
  const repo = cli.repoRoot ?? repositoryRoot;
  // Before anything is read or opened: this script writes.
  await assertScratchTarget(command.db, repo);
  const panel = command.panel
    ? labelFixtureSchema.parse(await readJson(command.panel, "panel label file"))
    : null;
  const mapping = command.fixtureMapping
    ? matchingMappingSchema.parse(await readJson(command.fixtureMapping, "fixture mapping"))
    : null;
  const connection = await resolveConnection(command.db);
  assertLoopbackConnection(connection.connectionString);
  const profile = command.profile ?? connection.label ?? connection.info.name;
  console.error(
    `[seed] ${command.dryRun ? "classifying" : "writing into"} ${connection.info.host}:${connection.info.port ?? "?"}/${connection.info.name}`
  );
  const seedOptions: SeedOptions = {
    profile,
    commit: command.commit ?? (await headCommit()),
    library: command.library,
    dryRun: command.dryRun
  };
  let result: SeedResult;
  if (command.dryRun) {
    // A dry run reads in a read-only session: a write is refused by the server.
    const client = await openReadOnlyClient(connection.connectionString);
    try {
      await assertClusterOwnsConnectionFile(client, command.db, repo);
      result = await seedLabels({ reader: client, writer: null }, { panel, mapping }, seedOptions);
    } finally {
      await client.end();
    }
  } else {
    const pool = createPgPool({ connectionString: connection.connectionString, max: 2 });
    try {
      // The server must be this clone's own cluster, checked before the first write.
      await assertClusterOwnsConnectionFile(pool, command.db, repo);
      result = await seedLabels({ reader: pool, writer: pool }, { panel, mapping }, seedOptions);
    } finally {
      await closePgPool(pool);
    }
  }
  for (const line of summaryLines(result, command.dryRun)) console.error(line);
  if (result.document && command.out) {
    const target = resolve(command.out);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, `${JSON.stringify(result.document, null, 2)}\n`);
    console.error(`[seed] wrote ${command.out}`);
  }
  return 0;
}

if (import.meta.main) {
  runSeedCli(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      // Driver errors can echo the connection string; report only a content-free summary.
      const message = error instanceof Error ? error.message : "";
      const plain = /^(Refusing|Cannot read|The |--|At least|Usage)/u.test(message);
      const text =
        error instanceof z.ZodError
          ? `invalid input (${error.issues
              .slice(0, 3)
              .map((issue) => `${issue.path.join(".")}: ${issue.code}`)
              .join("; ")})`
          : plain
            ? message
            : describeError(error);
      console.error(`[seed] ${text}`);
      console.error("Run with --help for usage.");
      process.exitCode = 1;
    }
  );
}
