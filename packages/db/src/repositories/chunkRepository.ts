import { sanitizeStoredValue } from "@app/domain";
import type { QueryResultRow } from "pg";

import { asJsonObject, mapTimestamp } from "./sql.js";
import type { ChunkRecord, JsonObject, Queryable, SourceSpanRecord } from "./types.js";

interface ChunkRow extends QueryResultRow {
  id: string;
  documentId: string;
  sourceItemId: string;
  sourceSpanId: string | null;
  chunkIndex: number;
  content: string;
  tokenCount: number | null;
  contentHash: string;
  language: string;
  chunkingVersion: string;
  metadata: unknown;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface PersistedChunkInput {
  id: string;
  sourceSpanId: string;
  chunkIndex: number;
  content: string;
  tokenCount?: number | null;
  contentHash: string;
  language?: string;
  chunkingVersion?: string;
  metadata?: JsonObject;
  span: {
    id: string;
    startOffset: number;
    endOffset: number;
    page?: number | null;
    sourceBlockId?: string | null;
    boundingBox?: JsonObject | null;
    selector?: string | null;
    label?: string | null;
    metadata?: JsonObject;
  };
}

const chunkReturning = [
  "id",
  'document_id as "documentId"',
  'source_item_id as "sourceItemId"',
  'source_span_id as "sourceSpanId"',
  'chunk_index as "chunkIndex"',
  "content",
  'token_count as "tokenCount"',
  'content_hash as "contentHash"',
  "language",
  'chunking_version as "chunkingVersion"',
  "metadata",
  'created_at as "createdAt"',
  'updated_at as "updatedAt"'
].join(", ");

function mapChunk(row: ChunkRow): ChunkRecord {
  return {
    ...row,
    chunkIndex: Number(row.chunkIndex),
    tokenCount: row.tokenCount === null ? null : Number(row.tokenCount),
    metadata: asJsonObject(row.metadata),
    createdAt: mapTimestamp(row.createdAt),
    updatedAt: mapTimestamp(row.updatedAt)
  };
}

export interface ReplaceDocumentChunksOptions {
  /**
   * Runs inside the replacing transaction, once the new chunks are in and before the commit. The
   * old chunks and everything that cascades from them (notes, and the topic placements of those
   * notes) are already gone, so work enqueued here commits together with the replacement.
   */
  afterReplace?: (transaction: Queryable) => Promise<void>;
}

export function createChunkRepository(db: Queryable) {
  return {
    async findById(id: string): Promise<ChunkRecord | null> {
      const result = await db.query<ChunkRow>(`select ${chunkReturning} from chunks where id=$1`, [
        id
      ]);
      return result.rows[0] ? mapChunk(result.rows[0]) : null;
    },
    async replaceDocumentChunks(
      documentId: string,
      sourceItemId: string,
      chunks: PersistedChunkInput[],
      options: ReplaceDocumentChunksOptions = {}
    ): Promise<ChunkRecord[]> {
      const payload = sanitizeStoredValue(chunks).map((chunk) => ({
        id: chunk.id,
        sourceSpanId: chunk.sourceSpanId,
        chunkIndex: chunk.chunkIndex,
        content: chunk.content,
        tokenCount: chunk.tokenCount ?? null,
        contentHash: chunk.contentHash,
        language: chunk.language ?? "und",
        chunkingVersion: chunk.chunkingVersion ?? "markdown-v1",
        metadata: chunk.metadata ?? {},
        spanId: chunk.span.id,
        startOffset: chunk.span.startOffset,
        endOffset: chunk.span.endOffset,
        page: chunk.span.page ?? null,
        sourceBlockId: chunk.span.sourceBlockId ?? null,
        boundingBox: chunk.span.boundingBox ?? null,
        selector: chunk.span.selector ?? null,
        label: chunk.span.label ?? null,
        spanMetadata: chunk.span.metadata ?? {}
      }));
      const connection = await acquireConnection(db);
      try {
        await connection.query("begin");
        await connection.query("delete from chunks where document_id = $1", [documentId]);
        await connection.query("delete from source_spans where document_id = $1", [documentId]);
        await connection.query(
          `insert into source_spans (
             id, document_id, source_item_id, start_offset, end_offset, page,
             source_block_id, bounding_box, selector, label, metadata
           )
           select "spanId", $1, $2, "startOffset", "endOffset", page,
                  "sourceBlockId", "boundingBox", selector, label, "spanMetadata"
           from jsonb_to_recordset($3::jsonb) as x(
             "spanId" uuid, "startOffset" integer, "endOffset" integer, page integer,
             "sourceBlockId" text, "boundingBox" jsonb, selector text,
             label text, "spanMetadata" jsonb
           )`,
          [documentId, sourceItemId, JSON.stringify(payload)]
        );
        const result = await connection.query<ChunkRow>(
          `insert into chunks (
             id, document_id, source_item_id, source_span_id, chunk_index, content,
             token_count, content_hash, language, chunking_version, metadata
           )
           select id, $1, $2, "sourceSpanId", "chunkIndex", content,
                  "tokenCount", "contentHash", language, "chunkingVersion", metadata
           from jsonb_to_recordset($3::jsonb) as x(
             id uuid, "sourceSpanId" uuid, "chunkIndex" integer, content text,
             "tokenCount" integer, "contentHash" text, language text,
             "chunkingVersion" text, metadata jsonb
           )
           returning ${chunkReturning}`,
          [documentId, sourceItemId, JSON.stringify(payload)]
        );
        await options.afterReplace?.(connection);
        await connection.query("commit");
        return result.rows.map(mapChunk).sort((left, right) => left.chunkIndex - right.chunkIndex);
      } catch (error) {
        await connection.query("rollback").catch(() => undefined);
        throw error;
      } finally {
        connection.release?.();
      }
    },

    async listByDocument(documentId: string): Promise<ChunkRecord[]> {
      const result = await db.query<ChunkRow>(
        `select ${chunkReturning} from chunks where document_id = $1 order by chunk_index`,
        [documentId]
      );
      return result.rows.map(mapChunk);
    },

    async listSpansByDocument(documentId: string): Promise<SourceSpanRecord[]> {
      const result = await db.query<QueryResultRow & Record<string, unknown>>(
        `select id, document_id as "documentId", source_item_id as "sourceItemId",
                start_offset as "startOffset", end_offset as "endOffset", page,
                source_block_id as "sourceBlockId", bounding_box as "boundingBox",
                selector, label, metadata, created_at as "createdAt", updated_at as "updatedAt"
         from source_spans where document_id = $1 order by start_offset`,
        [documentId]
      );
      return result.rows.map((row) => ({
        id: String(row.id),
        documentId: String(row.documentId),
        sourceItemId: String(row.sourceItemId),
        startOffset: Number(row.startOffset),
        endOffset: Number(row.endOffset),
        page: row.page === null ? null : Number(row.page),
        sourceBlockId: row.sourceBlockId === null ? null : String(row.sourceBlockId),
        boundingBox: row.boundingBox === null ? null : asJsonObject(row.boundingBox),
        selector: row.selector === null ? null : String(row.selector),
        label: row.label === null ? null : String(row.label),
        metadata: asJsonObject(row.metadata),
        createdAt: mapTimestamp(row.createdAt),
        updatedAt: mapTimestamp(row.updatedAt)
      }));
    }
  };
}

interface RepositoryConnection extends Queryable {
  release?: () => void;
}

async function acquireConnection(db: Queryable): Promise<RepositoryConnection> {
  if ("connect" in db && typeof db.connect === "function") {
    return await (db.connect as () => Promise<RepositoryConnection>)();
  }
  return db;
}

/** What `rewindUnswitchedEditorialText` did: `rewound` removed the passages it names. */
export type EditorialRewind =
  | { status: "rewound"; chunkIds: string[] }
  | { status: "not_pending" }
  | { status: "live_run" }
  | { status: "kept_for_notes" };

/**
 * An update of an edited text that ends (in any terminal state, success included, or at startup
 * recovery) without having switched the texts (MNOTES): the new text's passages, written at its
 * chunk commit, are taken back so that only the previous text, still current, answers Ask and
 * search again. In ONE transaction, under the source's row lock (`for no key update`, the lock a
 * processing request takes, so a request is admitted either before, and the rewind then does
 * nothing, or after, and finds the text unchunked): the new document's chunk embeddings, chunks
 * and source spans are deleted (`afterRemove`, the topic tree's repair, runs before the commit;
 * the graph's mentions, claims and relations on those chunks go by cascade), and the `chunking`,
 * `embedding` and `knowledgeGraph` checkpoints and stage rows of `ingestionRunId` and of every
 * ended run on that text go back to pending, so the source reads "saved, not updated" again and a
 * retry (even `reuse_valid`) chunks the text anew and builds its graph again. The first look takes
 * no lock; only a pending text with passages is locked and looked at again. The summary a run may
 * have written stays: it was made from the new
 * text, which is the text the Source page reads. The previous text, its chunks and its notes are
 * not touched. A citation made to the new passages while the update ran (a saved answer's, a
 * source relation's evidence, a topic overview's) becomes unavailable: the first reads as such,
 * the two others are nulled by their foreign keys. Nothing happens when the text has no pending
 * predecessor (the switch was reached, or the text is not an edit) or no passages (a run that
 * skipped them, `awaiting_notes_update`, keeps its stage rows), when another run of the source
 * is live, or when a note already rests on the new passages (a run outside the replace policy
 * wrote notes one by one): those passages are kept rather than deleting notes.
 */
export async function rewindUnswitchedEditorialText(
  db: Queryable,
  input: { ingestionRunId: string | null; sourceItemId: string; documentId: string },
  options: { afterRemove?: (connection: Queryable) => Promise<void> } = {}
): Promise<EditorialRewind> {
  const pendingSql = `select 1 from documents
      where source_item_id = $1 and id <> $2 and metadata->>'supersessionPendingFor' = $2::text
        and exists (select 1 from documents edited
                     where edited.id = $2 and edited.metadata->>'editorialRevision' = 'true')
        and exists (select 1 from chunks c where c.document_id = $2)
      limit 1`;
  // Every successful ingestion run asks; almost none is an unswitched edit with passages. The
  // first look takes no lock (a pending pointer only ever names the newest text or moves to a
  // newer one, so a "no" cannot turn into a "yes" for this text); only a "yes" locks and looks again.
  if (!(await db.query(pendingSql, [input.sourceItemId, input.documentId])).rows.length)
    return { status: "not_pending" };
  const connection = await acquireConnection(db);
  try {
    await connection.query("begin");
    await connection.query("select 1 from source_items where id = $1 for no key update", [
      input.sourceItemId
    ]);
    const pending = await connection.query(pendingSql, [input.sourceItemId, input.documentId]);
    if (!pending.rows.length) {
      await connection.query("commit");
      return { status: "not_pending" };
    }
    const live = await connection.query(
      `select 1 from ingestion_runs
        where source_item_id = $1 and status::text in ('pending', 'running')
          and id is distinct from $2::uuid
        limit 1`,
      [input.sourceItemId, input.ingestionRunId]
    );
    if (live.rows.length) {
      await connection.query("commit");
      return { status: "live_run" };
    }
    const noted = await connection.query(
      `select 1 from atomic_notes n join chunks c on c.id = n.evidence_chunk_id
        where c.document_id = $1
       union all
       select 1 from atomic_note_source_links l join chunks c on c.id = l.chunk_id
        where c.document_id = $1
       limit 1`,
      [input.documentId]
    );
    if (noted.rows.length) {
      await connection.query("commit");
      return { status: "kept_for_notes" };
    }
    const removed = await connection.query<{ id: string }>(
      "delete from chunks where document_id = $1 returning id",
      [input.documentId]
    );
    const chunkIds = removed.rows.map((row) => row.id);
    for (const dimensions of [256, 768, 1024])
      await connection.query(
        `delete from embeddings_${dimensions} where target_type = 'chunk' and target_id = any($1::uuid[])`,
        [chunkIds]
      );
    await connection.query("delete from source_spans where document_id = $1", [input.documentId]);
    const runs = `select run.id from ingestion_runs run
       where run.id = $2::uuid
          or (run.source_item_id = $3 and run.status::text not in ('pending', 'running')
              and run.input_document_revision_id in
                  (select revision.id from document_revisions revision where revision.document_id = $1))`;
    await connection.query(
      `update ingestion_run_stages
          set status = 'pending', metadata = '{}'::jsonb, skip_reason = null, error = null,
              progress = 0, completed_at = null, ended_at = null, updated_at = now()
        where stage in ('chunking', 'embedding', 'knowledgeGraph') and ingestion_run_id in (${runs})`,
      [input.documentId, input.ingestionRunId, input.sourceItemId]
    );
    await connection.query(
      `update ingestion_runs
          set stages_checkpoint = stages_checkpoint - array['chunking', 'embedding', 'knowledgeGraph'],
              updated_at = now()
        where id in (${runs})`,
      [input.documentId, input.ingestionRunId, input.sourceItemId]
    );
    await options.afterRemove?.(connection);
    await connection.query("commit");
    return { status: "rewound", chunkIds };
  } catch (error) {
    await connection.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    connection.release?.();
  }
}

/**
 * The edited texts whose update ended without switching and whose passages are still there: a
 * pending previous text, the new text chunked, and no live run on the source. What a crash, a
 * quit after a cancel, a stale lock or a failed rewind can leave; startup recovery rewinds each.
 * A text a note already rests on is left out: the rewind keeps it (`kept_for_notes`) and would
 * only say so again at every start.
 */
export async function listUnswitchedEditorialTexts(
  db: Queryable
): Promise<Array<{ sourceItemId: string; documentId: string }>> {
  const result = await db.query<{ sourceItemId: string; documentId: string }>(
    `select previous.source_item_id as "sourceItemId", edited.id as "documentId"
       from documents previous
       join documents edited on edited.id = (previous.metadata->>'supersessionPendingFor')::uuid
      where previous.metadata ? 'supersessionPendingFor'
        and exists (select 1 from chunks c where c.document_id = edited.id)
        and not exists (select 1 from ingestion_runs run
                         where run.source_item_id = previous.source_item_id
                           and run.status::text in ('pending', 'running'))
        and not exists (select 1 from atomic_notes n join chunks c on c.id = n.evidence_chunk_id
                         where c.document_id = edited.id)
        and not exists (select 1 from atomic_note_source_links l join chunks c on c.id = l.chunk_id
                         where c.document_id = edited.id)`
  );
  return result.rows;
}

/** Whether the document has at least one passage (one row read, not the whole list). */
export async function documentHasChunks(db: Queryable, documentId: string): Promise<boolean> {
  const result = await db.query("select 1 from chunks where document_id = $1 limit 1", [
    documentId
  ]);
  return result.rows.length > 0;
}
