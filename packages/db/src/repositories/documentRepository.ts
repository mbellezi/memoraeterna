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
 * An editorial text save (MNOTES) leaves a processed previous document current for Ask and
 * search, marked `supersessionPendingFor: <new document id>`: every consultation predicate
 * (`supersededByDocumentId`, unchanged) keeps reading its chunks and the notes that rest on them,
 * and the new text's passages answer too from the run's chunk commit until the run ends. This
 * completes the supersession: each pending document of the source other than `documentId` (the
 * one a run has just made consultable) becomes superseded by the document it was replaced with.
 * Called inside the transaction that makes the new text's notes current, or, for a run without a
 * notes stage, the one that writes its chunks; idempotent (a second call finds nothing pending).
 * Nothing else moves: the notes that rest on the replaced text keep their evidence there, so a
 * kept note (approved or edited) is no longer current and is listed as a note of the previous text
 * (`listPreviousVersionNotes`). With `onlyWithoutNotes` (the switch at the chunks), a pending
 * document on which a note still rests is left pending: only a notes run may take its notes'
 * currency away.
 */
export async function completePendingDocumentSupersession(
  db: Queryable,
  sourceItemId: string,
  documentId: string,
  options: { onlyWithoutNotes?: boolean } = {}
): Promise<string[]> {
  const result = await db.query<{ id: string }>(
    `update documents
        set metadata = (metadata - 'supersessionPendingFor')
              || jsonb_build_object('supersededByDocumentId', metadata->>'supersessionPendingFor'),
            updated_at = now()
      where source_item_id = $1 and id <> $2 and metadata ? 'supersessionPendingFor'
        and (not $3 or not exists (
              select 1 from chunks c join atomic_notes n on n.evidence_chunk_id = c.id
               where c.document_id = documents.id and n.status not in ('rejected', 'archived')))
      returning id`,
    [sourceItemId, documentId, options.onlyWithoutNotes === true]
  );
  return result.rows.map((row) => row.id);
}

/**
 * Whether the previous text `documentId` replaced is still pending with notes resting on it: the
 * text that `completePendingDocumentSupersession(…, { onlyWithoutNotes: true })` leaves pending.
 * A plan without the notes stage then skips the new text's chunks and vectors up front
 * (`awaiting_notes_update`, MNOTES) instead of writing passages its end would take back.
 */
export async function pendingPredecessorKeepsNotes(
  db: Queryable,
  sourceItemId: string,
  documentId: string
): Promise<boolean> {
  const result = await db.query(
    `select 1 from documents previous
      where previous.source_item_id = $1 and previous.id <> $2
        and previous.metadata->>'supersessionPendingFor' = $2::text
        and exists (select 1 from chunks c join atomic_notes n on n.evidence_chunk_id = c.id
                     where c.document_id = previous.id and n.status not in ('rejected', 'archived'))
      limit 1`,
    [sourceItemId, documentId]
  );
  return result.rows.length > 0;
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
