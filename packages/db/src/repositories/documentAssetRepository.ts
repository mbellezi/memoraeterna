import type { QueryResultRow } from "pg";

import { asJsonObject, findById, insertRow, listRows, mapTimestamp, updateRow } from "./sql.js";
import type { DocumentAssetRecord, JsonObject, Queryable } from "./types.js";

interface DocumentAssetRow extends QueryResultRow {
  id: string;
  documentId: string | null;
  sourceItemId: string | null;
  originalFileName: string;
  sha256: string;
  mimeType: string;
  sizeBytes: number;
  storageBase: string;
  relativePath: string;
  role: string;
  metadata: unknown;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface CreateDocumentAssetInput {
  /** Set when the id was chosen before the row (a crop the markdown already links). */
  id?: string;
  documentId?: string | null;
  sourceItemId?: string | null;
  originalFileName: string;
  sha256: string;
  mimeType: string;
  sizeBytes: number;
  storageBase: string;
  relativePath: string;
  role?: string;
  metadata?: JsonObject;
}

export interface UpdateDocumentAssetInput {
  documentId?: string | null;
  sourceItemId?: string | null;
  originalFileName?: string;
  sha256?: string;
  mimeType?: string;
  sizeBytes?: number;
  storageBase?: string;
  relativePath?: string;
  role?: string;
  metadata?: JsonObject;
}

const returning = [
  "id",
  'document_id as "documentId"',
  'source_item_id as "sourceItemId"',
  'original_file_name as "originalFileName"',
  "sha256",
  'mime_type as "mimeType"',
  'size_bytes as "sizeBytes"',
  'storage_base as "storageBase"',
  'relative_path as "relativePath"',
  "role",
  "metadata",
  'created_at as "createdAt"',
  'updated_at as "updatedAt"'
].join(", ");

function mapDocumentAsset(row: DocumentAssetRow): DocumentAssetRecord {
  return {
    id: row.id,
    documentId: row.documentId,
    sourceItemId: row.sourceItemId,
    originalFileName: row.originalFileName,
    sha256: row.sha256,
    mimeType: row.mimeType,
    sizeBytes: Number(row.sizeBytes),
    storageBase: row.storageBase,
    relativePath: row.relativePath,
    role: row.role,
    metadata: asJsonObject(row.metadata),
    createdAt: mapTimestamp(row.createdAt),
    updatedAt: mapTimestamp(row.updatedAt)
  };
}

export function createDocumentAssetRepository(db: Queryable) {
  return {
    async create(input: CreateDocumentAssetInput): Promise<DocumentAssetRecord> {
      const row = await insertRow<DocumentAssetRow>(
        db,
        "document_assets",
        {
          id: input.id,
          document_id: input.documentId ?? null,
          source_item_id: input.sourceItemId ?? null,
          original_file_name: input.originalFileName,
          sha256: input.sha256,
          mime_type: input.mimeType,
          size_bytes: input.sizeBytes,
          storage_base: input.storageBase,
          relative_path: input.relativePath,
          role: input.role ?? "source",
          metadata: input.metadata ?? {}
        },
        returning
      );
      return mapDocumentAsset(row);
    },

    async findById(id: string): Promise<DocumentAssetRecord | null> {
      const row = await findById<DocumentAssetRow>(db, "document_assets", id, returning);
      return row ? mapDocumentAsset(row) : null;
    },

    async listByDocument(documentId: string): Promise<DocumentAssetRecord[]> {
      const result = await db.query<DocumentAssetRow>(
        `select ${returning} from document_assets where document_id = $1 order by created_at desc`,
        [documentId]
      );
      return result.rows.map(mapDocumentAsset);
    },

    async listBySourceItem(sourceItemId: string): Promise<DocumentAssetRecord[]> {
      const result = await db.query<DocumentAssetRow>(
        `select ${returning} from document_assets where source_item_id = $1 order by created_at desc`,
        [sourceItemId]
      );
      return result.rows.map(mapDocumentAsset);
    },

    async update(id: string, input: UpdateDocumentAssetInput): Promise<DocumentAssetRecord | null> {
      const row = await updateRow<DocumentAssetRow>(
        db,
        "document_assets",
        id,
        {
          document_id: input.documentId,
          source_item_id: input.sourceItemId,
          original_file_name: input.originalFileName,
          sha256: input.sha256,
          mime_type: input.mimeType,
          size_bytes: input.sizeBytes,
          storage_base: input.storageBase,
          relative_path: input.relativePath,
          role: input.role,
          metadata: input.metadata
        },
        returning
      );
      return row ? mapDocumentAsset(row) : null;
    },

    /**
     * Gives the source and the text that link them the crops a conversion kept (role `crop`) and no
     * source took yet. Returns the ids it linked.
     */
    async linkCrops(sourceItemId: string, documentId: string, ids: readonly string[]) {
      if (ids.length === 0) return [];
      const result = await db.query<{ id: string }>(
        `update document_assets set source_item_id = $1, document_id = $2, updated_at = now()
          where id = any($3::uuid[]) and role = 'crop' and source_item_id is null
          returning id`,
        [sourceItemId, documentId, [...ids]]
      );
      return result.rows.map((row) => row.id);
    },

    /**
     * Removes the crops no source took within `olderThanMs` (an import left unfinished) and returns
     * the stored files no remaining row references, for the caller to delete.
     */
    async deleteOrphanCrops(olderThanMs: number) {
      const result = await db.query<{ storageBase: string; relativePath: string }>(
        `with gone as (
           delete from document_assets
            where role = 'crop' and source_item_id is null and document_id is null
              and created_at < now() - ($1::bigint * interval '1 millisecond')
            returning id, storage_base, relative_path)
         select distinct gone.storage_base as "storageBase", gone.relative_path as "relativePath"
           from gone
          where not exists (
            -- The statement's snapshot still holds the deleted rows: they are left out by id.
            select 1 from document_assets other
             where other.storage_base = gone.storage_base
               and other.relative_path = gone.relative_path
               and other.id not in (select id from gone))`,
        [olderThanMs]
      );
      return result.rows;
    },

    async list(limit?: number): Promise<DocumentAssetRecord[]> {
      const rows = await listRows<DocumentAssetRow>(db, "document_assets", returning, limit);
      return rows.map(mapDocumentAsset);
    }
  };
}
