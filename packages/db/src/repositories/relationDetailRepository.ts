import type { PoolClient, QueryResultRow } from "pg";

import {
  clipCharacters,
  confidenceBand,
  isRealRelationExplanation,
  plainText,
  relationDetailLimits,
  relationExplanationSentinel,
  topicReadLimits,
  type RelationDetail,
  type RelationDetailResult
} from "@app/domain";

import type { PgPool } from "../client.js";
import {
  noteRelationDirectionSql,
  noteRelationStateLabelSql,
  noteRelationStateSql,
  noteRelationSubjectSql,
  shownNoteRelationSql
} from "./note-relation-sql.js";
import {
  relationExplanationIsCurrent,
  relationExplanationPlan,
  type RelationExplanationWriter
} from "./relationExplanationRepository.js";

/**
 * Read model of `objects.relationDetail` (F6 T186, ND14): the evidence card of a relation, for up to
 * `relationDetailLimits.ids` relations in one read-only snapshot, without AI.
 *
 *   which       the relations a reader may show: applied, kept or suggested, between two current
 *               notes (`shownNoteRelationSql`); any other id (unknown, removed, withdrawn, an
 *               endpoint no longer current) is `missing`, never an error and never a stale card
 *   type        the stored type, `related` when none (an untyped row)
 *   direction   the direction it may be shown in (`noteRelationDirectionSql`, decision 31b): a
 *               typer's guess reads `unknown`; a legacy row (no band) reads as it was decided
 *   state       `kept`, `suggested` or `applied` (a legacy row is applied)
 *   probability the stored calibrated value; null on a row without one (legacy rows, uncalibrated
 *               or threshold-only deciders): the card prints the word alone. `confidence` is
 *               `confidenceBand(probability)`, so null reads `unknown`
 *   decider     the owner when a human verdict stands; else a model decider with its stored key;
 *               else `unknown` with the key `unknown` (a row from before the decider was recorded)
 *   ownerVerdictAt the latest time the owner kept or removed the relation (its latest `kept` or
 *               `removed` event); null when the owner never did
 *   passages    each endpoint's primary evidence chunk (current for a shown relation)
 *   explanation the Note page's rule (F3 D22), judged here for real: a written explanation counts
 *               only while both notes' ideas and passages, the type and the direction are unchanged
 *               AND it was written in the current content language and, when the writer is known,
 *               by the prompt and model that would write it now; a stale one, the sentinel row and a
 *               read without a content language read as none (never rewritten here). Without a
 *               written row, the decider's stored text counts when it is real prose
 *   writer      who wrote a written explanation (local for mlx or gguf runtimes, remote for the
 *               remote one) and when; null when none is stored, for the decider's own stored text
 *               (its runtime is not recorded) and for an unknown runtime: unknown stays unknown
 *   directionShown true when `direction` is an arrow (`lo_to_hi` or `hi_to_lo`): the owner or the
 *               decider gave it, or a legacy row reads as it was decided; `symmetric` and
 *               `unknown` are never shown with an arrow
 *   otherPath   with `noteId`, the topics from the first level down to the primary placement of the
 *               endpoint that is not `noteId` (at most `topicReadLimits.shapeDepthMax`); null
 *               without `noteId`, when `noteId` is no endpoint, and when the other note is
 *               unplaced or waits in Unsorted
 *
 * Every lookup is by primary key or by `relation_events_relation_idx`, so a call costs what it
 * returns. Visibility, direction and state come only from `note-relation-sql.ts`.
 */

interface DetailRow extends QueryResultRow {
  id: string;
  lo: string;
  hi: string;
  type: string;
  state: "kept" | "suggested" | "applied";
  direction: "lo_to_hi" | "hi_to_lo" | "symmetric" | "unknown";
  semanticSourceId: string | null;
  probability: number | null;
  reviewed: boolean;
  deciderKey: string | null;
  storedExplanation: string | null;
  ownerVerdictAt: Date | null;
  loNote: { title: string; ideaStatement: string; passageHash: string | null };
  hiNote: { title: string; ideaStatement: string; passageHash: string | null };
  loPassage: PassageRow | null;
  hiPassage: PassageRow | null;
  written: {
    text: string;
    inputHash: string;
    model: string;
    runtime: string;
    language: string;
    writtenAt: string;
  } | null;
}

interface PassageRow {
  sourceId: string;
  chunkId: string;
  raw: string;
}

const rawExcerptCharacters = 1500;

/** $1 relation IDs. One row per shown relation, by primary keys; the page of rows keeps the request's order. */
const detailSql = `
select r.id, r.source_atomic_note_id as lo, r.target_atomic_note_id as hi,
       coalesce(r.relation_type, 'related') as type,
       ${noteRelationStateLabelSql("r")} as state,
       ${noteRelationDirectionSql("r")} as direction,
       ${noteRelationSubjectSql("r")}::text as "semanticSourceId",
       r.probability, ${noteRelationStateSql.reviewed("r")} as reviewed,
       r.decider_key as "deciderKey", r.explanation as "storedExplanation",
       (select max(e.at) from relation_events e
         where e.relation_id = r.id and e.relation_kind = 'note' and e.kind in ('kept', 'removed')) as "ownerVerdictAt",
       jsonb_build_object('title', a.title, 'ideaStatement', a.idea_statement, 'passageHash', ac.content_hash) as "loNote",
       jsonb_build_object('title', b.title, 'ideaStatement', b.idea_statement, 'passageHash', bc.content_hash) as "hiNote",
       case when ac.id is null then null else jsonb_build_object(
         'sourceId', ac.source_item_id, 'chunkId', ac.id, 'raw', left(ac.content, ${rawExcerptCharacters})) end as "loPassage",
       case when bc.id is null then null else jsonb_build_object(
         'sourceId', bc.source_item_id, 'chunkId', bc.id, 'raw', left(bc.content, ${rawExcerptCharacters})) end as "hiPassage",
       case when x.relation_id is null then null else jsonb_build_object(
         'text', x.text, 'inputHash', x.input_hash, 'model', x.model, 'runtime', x.runtime,
         'language', x.language, 'writtenAt', x.written_at) end as written
  from atomic_note_relations r
  join atomic_notes a on a.id = r.source_atomic_note_id
  join atomic_notes b on b.id = r.target_atomic_note_id
  left join chunks ac on ac.id = a.evidence_chunk_id
  left join chunks bc on bc.id = b.evidence_chunk_id
  left join atomic_note_relation_explanations x on x.relation_id = r.id
 where r.id = any($1::uuid[]) and ${shownNoteRelationSql("r", ["a", "b"])}`;

/**
 * $1 relation IDs, $2 the note of each relation whose path is wanted (same length): the topics from
 * the primary topic of that note up to the first level, per relation. A note on the root (Unsorted)
 * or with no placement has no row.
 */
const pathSql = `
with recursive wanted(relation_id, note_id) as (select * from unnest($1::uuid[], $2::uuid[])),
chain as (
  select w.relation_id, t.id, t.parent_id, t.title, t.role, 0 as depth
    from wanted w
    cross join lateral (
      select p.topic_id from topic_placements p
       where p.note_id = w.note_id and p.item_kind = 'note' and p.rank = 0
         and p.tree_id = (select tree.id from topic_trees tree where tree.status = 'active')
       limit 1) p
    join topics t on t.id = p.topic_id and t.retired_at is null
  union all
  select c.relation_id, parent.id, parent.parent_id, parent.title, parent.role, c.depth + 1
    from chain c join topics parent on parent.id = c.parent_id
   where c.depth < ${topicReadLimits.shapeDepthMax} and parent.retired_at is null
)
select c.relation_id as "relationId",
       jsonb_agg(coalesce(c.title, '') order by c.depth desc) filter (where c.role <> 'root') as path
  from chain c group by c.relation_id`;

/** The two statements `read` runs, for the plan test. */
export const relationDetailStatements = { detail: detailSql, path: pathSql } as const;

function writerOf(written: NonNullable<DetailRow["written"]>): RelationDetail["writer"] {
  const kind =
    written.runtime === "remote"
      ? "remote"
      : written.runtime === "mlx" || written.runtime === "gguf" || written.runtime === "local"
        ? "local"
        : null;
  if (!kind) return null;
  const model = written.model.trim();
  return {
    kind,
    model: model ? clipCharacters(model, relationDetailLimits.modelCharacters) : null,
    writtenAt: new Date(written.writtenAt).toISOString()
  };
}

/** What judges a written explanation current (the Note page's inputs, F3 D22). */
export interface RelationDetailOptions {
  /** The content language explanations are written in now; absent, a written one reads as none. */
  contentLanguage?: string | null | undefined;
  /** Who would write one now; absent or null, an explanation of the same facts counts. */
  explanationWriter?: RelationExplanationWriter | null | undefined;
}

/** The explanation to show and its writer: the current written one, else the decider's stored prose. */
function explanationOf(
  row: DetailRow,
  options: RelationDetailOptions
): Pick<RelationDetail, "explanation" | "writer"> {
  const written = row.written;
  if (written) {
    // A row that caches the writer's verdict that the notes are unrelated is not an explanation.
    if (written.text === relationExplanationSentinel) return { explanation: null, writer: null };
    // Without the content language the explanation's currency cannot be judged: it reads as none.
    if (!options.contentLanguage) return { explanation: null, writer: null };
    const fact = (id: string, note: DetailRow["loNote"]) => ({
      id,
      title: note.title,
      ideaStatement: note.ideaStatement,
      passage: note.passageHash === null ? null : { contentHash: note.passageHash }
    });
    const plan = relationExplanationPlan({
      type: row.type,
      semanticSourceId: row.semanticSourceId,
      language: options.contentLanguage,
      writer: options.explanationWriter,
      a: fact(row.lo, row.loNote),
      b: fact(row.hi, row.hiNote)
    });
    // A stale written explanation is none: the Note page reads it the same way, and opening the
    // relation writes it again. Nothing here writes.
    return relationExplanationIsCurrent(written.inputHash, plan)
      ? {
          explanation: clipCharacters(written.text, relationDetailLimits.explanationCharacters),
          writer: writerOf(written)
        }
      : { explanation: null, writer: null };
  }
  return isRealRelationExplanation(row.storedExplanation)
    ? {
        explanation: clipCharacters(
          row.storedExplanation,
          relationDetailLimits.explanationCharacters
        ),
        writer: null
      }
    : { explanation: null, writer: null };
}

function passageOf(passage: PassageRow | null): RelationDetail["passages"]["lo"] {
  return passage
    ? {
        sourceId: passage.sourceId,
        chunkId: passage.chunkId,
        excerpt: plainText(passage.raw, relationDetailLimits.excerptCharacters),
        anchor: `passage=${passage.chunkId}`
      }
    : null;
}

function deciderOf(row: DetailRow): RelationDetail["decider"] {
  if (row.reviewed) return { key: "owner", kind: "owner" };
  const key = row.deciderKey?.trim();
  return key
    ? { key: clipCharacters(key, relationDetailLimits.deciderKeyCharacters), kind: "model" }
    : { key: "unknown", kind: "unknown" };
}

async function inSnapshot<T>(pool: PgPool, work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("begin transaction isolation level repeatable read, read only");
    const result = await work(client);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export function createRelationDetailRepository(pool: PgPool) {
  return {
    /**
     * The detail of each shown relation among `relationIds`, in the order asked; the others are
     * `missing`. `noteId` names the note the card is read from (see `otherPath`).
     */
    read(
      input: { relationIds: readonly string[]; noteId?: string | undefined },
      options: RelationDetailOptions = {}
    ): Promise<RelationDetailResult> {
      return inSnapshot(pool, async (client) => {
        const rows = (await client.query<DetailRow>(detailSql, [[...input.relationIds]])).rows;
        const byId = new Map(rows.map((row) => [row.id, row]));
        const found = input.relationIds.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []));
        const paths = new Map<string, string[]>();
        const wanted = input.noteId
          ? found.flatMap((row) =>
              row.lo === input.noteId
                ? [{ id: row.id, note: row.hi }]
                : row.hi === input.noteId
                  ? [{ id: row.id, note: row.lo }]
                  : []
            )
          : [];
        if (wanted.length > 0) {
          const result = await client.query<{ relationId: string; path: string[] | null }>(
            pathSql,
            [wanted.map((entry) => entry.id), wanted.map((entry) => entry.note)]
          );
          for (const row of result.rows)
            if (row.path && row.path.length > 0)
              paths.set(row.relationId, row.path.slice(-topicReadLimits.shapeDepthMax));
        }
        const relations: RelationDetail[] = found.map((row) => {
          const probability = row.probability === null ? null : Number(row.probability);
          return {
            id: row.id,
            kind: "note",
            lo: row.lo,
            hi: row.hi,
            direction: row.direction,
            type: row.type,
            state: row.state === "kept" || row.state === "suggested" ? row.state : "applied",
            confidence: confidenceBand(probability),
            probability,
            decider: deciderOf(row),
            ownerVerdictAt: row.ownerVerdictAt ? new Date(row.ownerVerdictAt).toISOString() : null,
            passages: { lo: passageOf(row.loPassage), hi: passageOf(row.hiPassage) },
            ...explanationOf(row, options),
            directionShown: row.direction === "lo_to_hi" || row.direction === "hi_to_lo",
            otherPath: paths.get(row.id) ?? null
          };
        });
        return {
          relations,
          missing: input.relationIds.filter((id) => !byId.has(id))
        };
      });
    }
  };
}
