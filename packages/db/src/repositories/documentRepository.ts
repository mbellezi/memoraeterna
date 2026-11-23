import type { QueryResultRow } from "pg";

import { asJsonObject, findById, insertRow, listRows, mapTimestamp, updateRow } from "./sql.js";
import type { DocumentRecord, JsonObject, Queryable } from "./types.js";

interface DocumentRow extends QueryResultRow {
  id: string;
  sourceItemId: string;
  title: string;
  canonicalMarkdown: string;
  contentHash: string;
  language: string;
  metadata: unknown;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface CreateDocumentInput {
  sourceItemId: string;
  title: string;
  canonicalMarkdown: string;
  contentHash: string;
  language?: string;
  metadata?: JsonObject;
}

export interface UpdateDocumentInput {
  title?: string;
  canonicalMarkdown?: string;
  contentHash?: string;
  language?: string;
  metadata?: JsonObject;
}

const returning = [
  "id",
  'source_item_id as "sourceItemId"',
  "title",
  'canonical_markdown as "canonicalMarkdown"',
  'content_hash as "contentHash"',
  "language",
  "metadata",
  'created_at as "createdAt"',
  'updated_at as "updatedAt"'
].join(", ");

function mapDocument(row: DocumentRow): DocumentRecord {
  return {
    id: row.id,
    sourceItemId: row.sourceItemId,
    title: row.title,
    canonicalMarkdown: row.canonicalMarkdown,
    contentHash: row.contentHash,
    language: row.language,
    metadata: asJsonObject(row.metadata),
    createdAt: mapTimestamp(row.createdAt),
    updatedAt: mapTimestamp(row.updatedAt)
  };
}

/**
 * An editorial text save (MNOTES) leaves the previous document, when it has passages, current
 * for Ask and search, marked `supersessionPendingFor: <new document id>`: every consultation
 * predicate (`supersededByDocumentId`, unchanged) keeps reading its chunks and the notes that rest
 * on them; the new text's passages are consultable too from the run's chunk commit. This completes
 * the supersession: each pending document of the source other than `documentId` (the one a run
 * has just made consultable) becomes superseded by the document it was replaced with. Called inside
 * the transaction that makes the new text's notes current (or its chunks, for a run without a notes
 * stage), so no reader sees the source with neither text's notes; idempotent (a second call finds
 * nothing pending).
 *
 * In the same statement order, a note that is still kept (not archived nor discarded: approved,
 * edited, or knowledge-owned) and rests on a passage of the replaced text that the new text holds
 * verbatim (the same content hash) moves to that passage: its evidence chunk and span, its source
 * links and its retained evidence, so it stays current. A note whose passage changed keeps citing
 * the replaced text, which is no longer current: its page marks the evidence as from an earlier
 * version. Only these rows change; no read predicate does.
 */
export async function completePendingDocumentSupersession(
  db: Queryable,
  sourceItemId: string,
  documentId: string
): Promise<string[]> {
  const pairs = `pairs as (
      select distinct on (old_chunk.id) old_chunk.id as old_id, new_chunk.id as new_id,
             new_chunk.source_span_id as new_span_id
        from documents replaced
        join chunks old_chunk on old_chunk.document_id = replaced.id
        join chunks new_chunk
          on new_chunk.document_id = (replaced.metadata->>'supersessionPendingFor')::uuid
         and new_chunk.content_hash = old_chunk.content_hash
       where replaced.source_item_id = $1 and replaced.id <> $2
         and replaced.metadata ? 'supersessionPendingFor'
       order by old_chunk.id, abs(new_chunk.chunk_index - old_chunk.chunk_index), new_chunk.chunk_index)`;
  await db.query(
    `with ${pairs}
     update atomic_notes note
        set evidence_chunk_id = pairs.new_id, source_span_id = pairs.new_span_id, updated_at = now()
       from pairs
      where note.evidence_chunk_id = pairs.old_id and note.status not in ('rejected', 'archived')`,
    [sourceItemId, documentId]
  );
  await db.query(
    `with ${pairs}
     update atomic_note_source_links link
        set chunk_id = pairs.new_id, source_span_id = pairs.new_span_id
       from pairs, atomic_notes note
      where link.chunk_id = pairs.old_id and note.id = link.atomic_note_id
        and note.status not in ('rejected', 'archived')
        and not exists (select 1 from atomic_note_source_links taken
                         where taken.atomic_note_id = link.atomic_note_id
                           and taken.chunk_id = pairs.new_id)`,
    [sourceItemId, documentId]
  );
  await db.query(
    `with ${pairs}
     update atomic_note_evidence retained
        set chunk_id = pairs.new_id
       from pairs, atomic_notes note
      where retained.chunk_id = pairs.old_id and note.id = retained.note_id
        and note.status not in ('rejected', 'archived')
        and not exists (select 1 from atomic_note_evidence taken
                         where taken.note_id = retained.note_id and taken.chunk_id = pairs.new_id)`,
    [sourceItemId, documentId]
  );
  const result = await db.query<{ id: string }>(
    `update documents
        set metadata = (metadata - 'supersessionPendingFor')
              || jsonb_build_object('supersededByDocumentId', metadata->>'supersessionPendingFor'),
            updated_at = now()
      where source_item_id = $1 and id <> $2 and metadata ? 'supersessionPendingFor'
      returning id`,
    [sourceItemId, documentId]
  );
  return result.rows.map((row) => row.id);
}

export function createDocumentRepository(db: Queryable) {
  return {
    async create(input: CreateDocumentInput): Promise<DocumentRecord> {
      const row = await insertRow<DocumentRow>(
        db,
        "documents",
        {
          source_item_id: input.sourceItemId,
          title: input.title,
          canonical_markdown: input.canonicalMarkdown,
          content_hash: input.contentHash,
          language: input.language ?? "und",
          metadata: input.metadata ?? {}
        },
        returning
      );
      return mapDocument(row);
    },

    async findById(id: string): Promise<DocumentRecord | null> {
      const row = await findById<DocumentRow>(db, "documents", id, returning);
      return row ? mapDocument(row) : null;
    },

    async listBySourceItem(sourceItemId: string): Promise<DocumentRecord[]> {
      const result = await db.query<DocumentRow>(
        `select ${returning} from documents where source_item_id = $1 and not (metadata ? 'supersededByDocumentId') order by created_at desc`,
        [sourceItemId]
      );
      return result.rows.map(mapDocument);
    },

    async listHistory(sourceItemId: string) {
      const result = await db.query<{
        id: string;
        title: string;
        createdAt: Date;
        isCurrent: boolean;
      }>(
        // A text whose replacement awaits its run (`supersessionPendingFor`) is history already
        // for the person, though Ask and search still read it (MNOTES).
        `select id, title, created_at as "createdAt",
                not (metadata ? 'supersededByDocumentId') and not (metadata ? 'supersessionPendingFor') as "isCurrent"
         from documents where source_item_id = $1 order by created_at desc limit 100`,
        [sourceItemId]
      );
      return result.rows;
    },

    async update(id: string, input: UpdateDocumentInput): Promise<DocumentRecord | null> {
      const row = await updateRow<DocumentRow>(
        db,
        "documents",
        id,
        {
          title: input.title,
          canonical_markdown: input.canonicalMarkdown,
          content_hash: input.contentHash,
          language: input.language,
          metadata: input.metadata
        },
        returning
      );
      return row ? mapDocument(row) : null;
    },

    async list(limit?: number): Promise<DocumentRecord[]> {
      const rows = await listRows<DocumentRow>(db, "documents", returning, limit);
      return rows.map(mapDocument);
    }
  };
}
