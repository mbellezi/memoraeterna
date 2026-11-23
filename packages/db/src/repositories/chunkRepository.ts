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
  | { status: "kept_for_notes" };

/**
 * An update of an edited text that ends (terminal failure or cancel) before it switched the texts
 * (MNOTES): the new text's passages, written at its chunk commit, are taken back so that only the
 * previous text, still current, answers Ask and search again. In ONE transaction: the new
 * document's chunk embeddings, chunks and source spans are deleted (`afterRemove`, the topic
 * tree's repair, runs before the commit), and the run's `chunking` and `embedding` checkpoints
 * and stage rows go back to pending, so the source reads "saved, not updated" again and a retry
 * chunks the text anew. The summary the run may have written stays: it was made from the new
 * text, which is the text the Source page reads. The previous text, its chunks and its notes are
 * not touched. Nothing happens when the text has no pending predecessor (the switch was reached,
 * or the text is not an edit), nor when a note already rests on the new passages (a run outside
 * the replace policy wrote notes one by one): those passages are kept rather than deleting notes.
 * The caller runs it while the run is still live, so no request or save for the source is
 * admitted meanwhile.
 */
export async function rewindUnswitchedEditorialText(
  db: Queryable,
  input: { ingestionRunId: string; sourceItemId: string; documentId: string },
  options: { afterRemove?: (connection: Queryable) => Promise<void> } = {}
): Promise<EditorialRewind> {
  const connection = await acquireConnection(db);
  try {
    await connection.query("begin");
    const pending = await connection.query(
      `select 1 from documents
        where source_item_id = $1 and id <> $2 and metadata->>'supersessionPendingFor' = $2::text
          and exists (select 1 from documents edited
                       where edited.id = $2 and edited.metadata->>'editorialRevision' = 'true')
        limit 1`,
      [input.sourceItemId, input.documentId]
    );
    if (!pending.rows.length) {
      await connection.query("commit");
      return { status: "not_pending" };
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
    await connection.query(
      `update ingestion_run_stages
          set status = 'pending', metadata = '{}'::jsonb, skip_reason = null, error = null,
              progress = 0, completed_at = null, ended_at = null, updated_at = now()
        where ingestion_run_id = $1 and stage in ('chunking', 'embedding')`,
      [input.ingestionRunId]
    );
    await connection.query(
      `update ingestion_runs
          set stages_checkpoint = stages_checkpoint - array['chunking', 'embedding'],
              updated_at = now()
        where id = $1`,
      [input.ingestionRunId]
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
