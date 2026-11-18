import type { QueryResultRow } from "pg";

import { asJsonObject } from "./sql.js";
import type {
  AtomicNoteSearchRecord,
  Queryable,
  SearchEvidenceRecord,
  SourceItemType
} from "./types.js";

interface SearchRow extends QueryResultRow {
  sourceItemId: string;
  sourceTitle: string;
  sourceType: SourceItemType;
  documentId: string;
  chunkId: string;
  sourceSpanId: string | null;
  excerpt: string;
  page: number | null;
  sourceBlockId: string | null;
  boundingBox: unknown;
  selector: string | null;
  textScore: number;
  vectorScore: number;
}

interface NoteSearchRow extends QueryResultRow {
  noteId: string;
  sourceItemId: string;
  sourceTitle: string;
  sourceType: SourceItemType;
  title: string;
  ideaStatement: string;
  excerpt: string;
  status: AtomicNoteSearchRecord["status"];
  textScore: number;
  vectorScore: number;
}

export interface VectorSearchInput {
  embedding: number[];
  embeddingModel: string;
  embeddingSpaceKey?: string | undefined;
  embeddingProvider?: string | undefined;
  embeddingRuntime?: string | undefined;
  sourceTypes?: SourceItemType[];
  sourceItemIds?: string[];
  limit?: number;
}

function mapSearchRow(row: SearchRow, finalScore: number): SearchEvidenceRecord {
  return {
    ...row,
    page: row.page === null ? null : Number(row.page),
    boundingBox: row.boundingBox === null ? null : asJsonObject(row.boundingBox),
    textScore: Number(row.textScore),
    vectorScore: Number(row.vectorScore),
    graphScore: 0,
    finalScore
  };
}

const evidenceColumns = `s.id as "sourceItemId", s.title as "sourceTitle", s.type as "sourceType",
  d.id as "documentId", c.id as "chunkId", c.source_span_id as "sourceSpanId",
  c.content as excerpt, sp.page, sp.source_block_id as "sourceBlockId",
  sp.bounding_box as "boundingBox", sp.selector`;

const noteColumns = `n.id as "noteId", s.id as "sourceItemId", s.title as "sourceTitle",
  s.type as "sourceType", n.title, n.idea_statement as "ideaStatement",
  n.body_markdown as excerpt, n.status`;

function mapNoteSearchRow(row: NoteSearchRow, finalScore: number): AtomicNoteSearchRecord {
  return {
    ...row,
    textScore: Number(row.textScore),
    vectorScore: Number(row.vectorScore),
    graphScore: 0,
    finalScore
  };
}

export function createSearchRepository(db: Queryable) {
  return {
    async searchVector(input: VectorSearchInput): Promise<SearchEvidenceRecord[]> {
      const dimensions = input.embedding.length;
      if (dimensions !== 256 && dimensions !== 768 && dimensions !== 1_024) {
        throw new Error(`Unsupported embedding dimension: ${dimensions}`);
      }
      const result = await db.query<SearchRow>(
        `select ${evidenceColumns},
                0::double precision as "textScore",
                greatest(0, 1 - (e.embedding <=> $1::vector)) as "vectorScore"
         from embeddings_${dimensions} e
         join chunks c on c.id = e.chunk_id
         join documents d on d.id = c.document_id
         join source_items s on s.id = c.source_item_id
         left join source_spans sp on sp.id = c.source_span_id
         where not (d.metadata ? 'supersededByDocumentId') and e.target_type = 'chunk' and e.model = $2
           and e.strategy = 'native-v2:' || $6::text and e.provider=$7 and e.runtime=$8
           and (coalesce(array_length($3::source_item_type[], 1), 0) = 0 or s.type = any($3))
           and (coalesce(array_length($5::uuid[], 1), 0) = 0 or s.id = any($5))
         order by e.embedding <=> $1::vector
         limit $4`,
        [
          `[${input.embedding.join(",")}]`,
          input.embeddingModel,
          input.sourceTypes ?? [],
          input.limit ?? 20,
          input.sourceItemIds ?? [],
          input.embeddingSpaceKey ?? null,
          input.embeddingProvider ?? null,
          input.embeddingRuntime ?? null
        ]
      );
      return result.rows.map((row) => mapSearchRow(row, Number(row.vectorScore)));
    },

    async searchNotesVector(input: VectorSearchInput): Promise<AtomicNoteSearchRecord[]> {
      const dimensions = input.embedding.length;
      if (dimensions !== 256 && dimensions !== 768 && dimensions !== 1_024) {
        throw new Error(`Unsupported embedding dimension: ${dimensions}`);
      }
      const result = await db.query<NoteSearchRow>(
        `select ${noteColumns},
                0::double precision as "textScore",
                greatest(0, 1 - (e.embedding <=> $1::vector)) as "vectorScore"
         from embeddings_${dimensions} e
         join atomic_notes n on n.id = e.target_id
         join source_items s on s.id = n.created_from_source_item_id
         where e.target_type = 'atomic_note' and e.model = $2
           and e.strategy = 'native-v2:' || $6::text and e.provider=$7 and e.runtime=$8
           and n.status <> 'rejected'
           and (coalesce(array_length($3::source_item_type[], 1), 0) = 0 or s.type = any($3))
           and (coalesce(array_length($5::uuid[], 1), 0) = 0 or (s.id = any($5) and not exists(select 1 from atomic_note_evidence retained where retained.note_id=n.id and not(retained.source_id=any($5))) and not exists(select 1 from atomic_note_source_links link where link.atomic_note_id=n.id and not(link.source_item_id=any($5)))))
         order by e.embedding <=> $1::vector
         limit $4`,
        [
          `[${input.embedding.join(",")}]`,
          input.embeddingModel,
          input.sourceTypes ?? [],
          input.limit ?? 20,
          input.sourceItemIds ?? [],
          input.embeddingSpaceKey ?? null,
          input.embeddingProvider ?? null,
          input.embeddingRuntime ?? null
        ]
      );
      return result.rows.map((row) => mapNoteSearchRow(row, Number(row.vectorScore)));
    }
  };
}
