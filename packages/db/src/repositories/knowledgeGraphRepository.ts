import {
  persistKnowledgeGeneration,
  type KnowledgeGenerationInput
} from "./hierarchicalIngestionRepository.js";
import { randomUUID } from "node:crypto";
import type { PoolClient, QueryResultRow } from "pg";

import type { PgPool } from "../client.js";
import { createJobRepository } from "./jobRepository.js";
import { asJsonObject, mapTimestamp } from "./sql.js";
import type {
  GraphEntityRecord,
  GraphEntitySearchRecord,
  GraphRelationSearchRecord,
  JsonObject,
  SearchEvidenceRecord,
  SourceItemType
} from "./types.js";

const graphName = "memora_knowledge";
/** The vertex label of the claims an earlier build projected (removed by `removeLegacyClaimNodes`). */
const legacyClaimLabel = "Claim";
const entityLabel = "Entity";

export interface ExtractedEntityInput {
  key: string;
  canonicalEntityId?: string | undefined;
  type: string;
  canonicalName: string;
  aliases: string[];
  description?: string | undefined;
  confidence: number;
  evidenceChunkIds: string[];
}

export interface ExtractedRelationInput {
  subjectEntityKey: string;
  predicate: string;
  displayLabel?: string | undefined;
  relationTypeId?: string | undefined;
  originalPredicate?: string | undefined;
  objectEntityKey: string;
  confidence: number;
  evidenceChunkIds: string[];
}

export interface KnowledgeGraphBatchInput {
  entities: ExtractedEntityInput[];
  relations: ExtractedRelationInput[];
}

export interface ReplaceKnowledgeGraphInput {
  sourceItemId: string;
  language: string;
  batches: KnowledgeGraphBatchInput[];
  generation: JsonObject;
  generationReceipt?: Omit<KnowledgeGenerationInput, "sourceItemId" | "stage">;
}

export interface AtomicNoteGraphElements {
  entities: Array<{ id: string; type: string; name: string; confidence: number }>;
  relations: Array<{
    id: string;
    subject: string;
    subjectEntityId?: string;
    objectEntityId?: string;
    predicate: string;
    displayLabel?: string;
    object: string;
    confidence: number;
  }>;
}

export interface AtomicNoteGraphCandidate {
  noteId: string;
  graphScore: number;
  pathType: "shared_entity" | "related_entity";
  /** Content-stable tie-break: the note title and idea, which (unlike IDs) survive a re-import. */
  contentKey: string;
}

export interface SourceGraphElements {
  entities: Array<{ id: string; type: string; name: string; confidence: number }>;
  relations: Array<{
    id: string;
    subject: string;
    subjectEntityId?: string;
    objectEntityId?: string;
    predicate: string;
    displayLabel?: string;
    object: string;
    confidence: number;
  }>;
  sourceConnections: Array<{
    sourceItemId: string;
    sourceTitle: string;
    entityId?: string;
    relatedEntityId?: string;
    entityName: string;
    relatedEntityName: string;
    predicate: string;
    displayLabel?: string;
    confidence: number;
  }>;
}

interface EntityRow extends QueryResultRow {
  id: string;
  type: string;
  canonicalName: string;
  normalizedName: string;
  aliases: unknown;
  description: string | null;
  language: string;
  confidence: number;
  metadata: unknown;
  createdAt: unknown;
  updatedAt: unknown;
}

interface ProjectionRow extends QueryResultRow {
  entityId: string;
  chunkId: string;
  confidence: number;
}

interface RelationProjectionRow extends QueryResultRow {
  id: string;
  subjectEntityId: string;
  objectEntityId: string;
  confidence: number;
}

interface AtomicProjectionRow extends QueryResultRow {
  atomicNoteId: string;
  entityId: string;
  confidence: number;
}

interface AgDirectRow extends QueryResultRow {
  seedId: unknown;
  chunkId: unknown;
  mentionConfidence: unknown;
}

interface AgRelatedRow extends AgDirectRow {
  relationConfidence: unknown;
}

interface AgAtomicDirectRow extends QueryResultRow {
  targetId: unknown;
  entityId: unknown;
  relationConfidence: unknown;
}

interface AgAtomicRelatedRow extends QueryResultRow {
  targetId: unknown;
  sourceEntityId: unknown;
  targetEntityId: unknown;
  relationConfidence: unknown;
}

const entityReturning = `id, type, canonical_name as "canonicalName", normalized_name as "normalizedName",
  aliases, description, language, confidence, metadata, created_at as "createdAt", updated_at as "updatedAt"`;

export function createKnowledgeGraphRepository(pool: PgPool) {
  return {
    async queueRelationLabels(payload: {
      mode: "missing" | "all";
      contentLanguage: string;
    }): Promise<string> {
      const client = await pool.connect();
      try {
        await client.query("begin");
        await client.query("select pg_advisory_xact_lock(hashtext('relation-labels'))");
        const repository = createJobRepository(client);
        const latest = await repository.latestByType("relation-labels");
        const job =
          latest && ["queued", "running"].includes(latest.status)
            ? latest
            : await repository.create({
                type: "relation-labels",
                payload: { ...payload, before: new Date().toISOString() }
              });
        await client.query("commit");
        return job.id;
      } catch (error) {
        await client.query("rollback");
        throw error;
      } finally {
        client.release();
      }
    },

    async countRelationLabels(input: {
      jobId: string;
      mode: "missing" | "all";
      before: string;
    }): Promise<number> {
      const result = await pool.query<{ count: string }>(
        `select count(*)::text as count from entity_relations r
         where r.created_at <= $1::timestamptz
           and coalesce(r.metadata->>'labelJobId', '') <> $2
           and ($3 = 'all' or coalesce(trim(r.metadata->>'displayLabel'), '') = '')`,
        [input.before, input.jobId, input.mode]
      );
      return Number(result.rows[0]?.count ?? 0);
    },

    async listRelationLabels(input: { jobId: string; mode: "missing" | "all"; before: string }) {
      const result = await pool.query<{
        id: string;
        predicate: string;
        subject: string;
        subjectEntityId?: string;
        objectEntityId?: string;
        object: string;
        sourceItemId: string | null;
      }>(
        `select r.id, r.predicate, s.canonical_name as subject, o.canonical_name as object,
                r.source_item_id as "sourceItemId"
         from entity_relations r join entities s on s.id = r.subject_entity_id
         join entities o on o.id = r.object_entity_id
         where r.created_at <= $1::timestamptz
           and coalesce(r.metadata->>'labelJobId', '') <> $2
           and ($3 = 'all' or coalesce(trim(r.metadata->>'displayLabel'), '') = '')
         order by s.canonical_name, r.predicate, o.canonical_name, r.id limit 20`,
        [input.before, input.jobId, input.mode]
      );
      return result.rows;
    },

    async saveRelationLabels(
      labels: Array<{ id: string; displayLabel: string }>,
      metadata: JsonObject
    ) {
      const client = await pool.connect();
      try {
        await client.query("begin");
        let updated = 0;
        for (const label of labels) {
          const result = await client.query(
            `update entity_relations set metadata = metadata || $2::jsonb, updated_at = now() where id = $1`,
            [label.id, { ...metadata, displayLabel: label.displayLabel }]
          );
          updated += result.rowCount ?? 0;
        }
        await client.query("commit");
        return updated;
      } catch (error) {
        await client.query("rollback");
        throw error;
      } finally {
        client.release();
      }
    },

    async relationLabelProgress(jobId: string): Promise<number> {
      const result = await pool.query<{ count: string }>(
        "select count(*)::text as count from entity_relations where metadata->>'labelJobId' = $1",
        [jobId]
      );
      return Number(result.rows[0]?.count ?? 0);
    },

    async clearProjection(): Promise<void> {
      const client = await pool.connect();
      try {
        await prepareAge(client);
        const existing = await client.query("select 1 from ag_catalog.ag_graph where name = $1", [
          graphName
        ]);
        if (existing.rowCount !== 0) {
          await client.query("select ag_catalog.drop_graph($1, $2)", [graphName, true]);
        }
      } finally {
        client.release();
      }
    },

    async replaceSourceExtraction(input: ReplaceKnowledgeGraphInput): Promise<{
      entityCount: number;
      mentionCount: number;
      relationCount: number;
      atomicNoteEntityLinkCount: number;
    }> {
      const client = await pool.connect();
      try {
        await client.query("begin");
        await client.query("select id from source_items where id=$1 for update", [
          input.sourceItemId
        ]);
        await client.query(
          `delete from atomic_note_entity_links where atomic_note_id in (
             select id from atomic_notes where created_from_source_item_id = $1
           )`,
          [input.sourceItemId]
        );
        await client.query("delete from entity_relations where source_item_id = $1", [
          input.sourceItemId
        ]);
        await client.query("delete from entity_mentions where source_item_id = $1", [
          input.sourceItemId
        ]);

        const entityIds = new Set<string>();
        let mentionCount = 0;
        let relationCount = 0;
        for (const batch of input.batches) {
          const entitiesByKey = new Map<string, GraphEntityRecord>();
          for (const entity of batch.entities) {
            const normalizedName = normalizeEntityName(entity.canonicalName);
            const result = await client.query<EntityRow>(
              `insert into entities (
                 id, type, canonical_name, normalized_name, aliases, description, language, confidence, metadata
               ) values ($9, $1, $2, $3, $4, $5, $6, $7, $8)
               on conflict (id) do update set
                 aliases = (select coalesce(jsonb_agg(distinct alias), '[]'::jsonb)
                            from jsonb_array_elements(entities.aliases || excluded.aliases) alias),
                 description = coalesce(entities.description, excluded.description),
                 language = excluded.language,
                 confidence = greatest(entities.confidence, excluded.confidence),
                 metadata = entities.metadata || excluded.metadata,
                 updated_at = now()
               returning ${entityReturning}`,
              [
                entity.type,
                entity.canonicalName,
                normalizedName,
                JSON.stringify([...new Set([entity.canonicalName, ...entity.aliases])]),
                entity.description ?? null,
                input.language,
                entity.confidence,
                input.generation,
                entity.canonicalEntityId ?? randomUUID()
              ]
            );
            const row = result.rows[0];
            if (!row) throw new Error("Graph entity upsert returned no row.");
            const mapped = mapEntity(row);
            entitiesByKey.set(entity.key, mapped);
            entityIds.add(mapped.id);
            for (const chunkId of entity.evidenceChunkIds) {
              const mention = await client.query(
                `insert into entity_mentions (
                   entity_id, source_item_id, chunk_id, source_span_id, surface_text, confidence, metadata
                 ) select $1, $2, c.id, c.source_span_id, $3, $4, $5
                   from chunks c where c.id = $6 and c.source_item_id = $2
                 on conflict (entity_id, chunk_id) do update set
                   surface_text = excluded.surface_text,
                   confidence = greatest(entity_mentions.confidence, excluded.confidence),
                   metadata = excluded.metadata
                 returning id`,
                [
                  mapped.id,
                  input.sourceItemId,
                  entity.canonicalName,
                  entity.confidence,
                  input.generation,
                  chunkId
                ]
              );
              mentionCount += mention.rowCount ?? 0;
            }
          }

          for (const relation of batch.relations) {
            const subjectId = entitiesByKey.get(relation.subjectEntityKey)?.id;
            const objectId = entitiesByKey.get(relation.objectEntityKey)?.id;
            if (!subjectId || !objectId) continue;
            for (const chunkId of relation.evidenceChunkIds) {
              const result = await client.query(
                `insert into entity_relations (
                   subject_entity_id, predicate, object_entity_id, source_item_id,
                   evidence_chunk_id, source_span_id, confidence, metadata, relation_type_id
                 ) select $1, $2, $3, $4, c.id, c.source_span_id, $5, $6, $8
                   from chunks c where c.id = $7 and c.source_item_id = $4
                 on conflict (source_item_id, subject_entity_id, predicate, object_entity_id, evidence_chunk_id)
                 do update set confidence = greatest(entity_relations.confidence, excluded.confidence),
                   relation_type_id = excluded.relation_type_id, metadata = excluded.metadata, updated_at = now()
                 returning id`,
                [
                  subjectId,
                  relation.predicate,
                  objectId,
                  input.sourceItemId,
                  relation.confidence,
                  {
                    ...input.generation,
                    ...(relation.originalPredicate
                      ? { originalPredicate: relation.originalPredicate }
                      : {}),
                    ...(relation.displayLabel ? { displayLabel: relation.displayLabel } : {})
                  },
                  chunkId,
                  relation.relationTypeId ?? null
                ]
              );
              relationCount += result.rowCount ?? 0;
            }
          }
        }

        const linked = await client.query(
          `insert into atomic_note_entity_links (atomic_note_id, entity_id, relation_type, confidence)
           select distinct n.id, m.entity_id, 'about', max(m.confidence)
           from atomic_notes n
           join atomic_note_source_links l on l.atomic_note_id = n.id
           join entity_mentions m on m.chunk_id = l.chunk_id
           where n.created_from_source_item_id = $1
           group by n.id, m.entity_id
           on conflict (atomic_note_id, entity_id) do update set confidence = excluded.confidence
           returning id`,
          [input.sourceItemId]
        );
        if (input.generationReceipt)
          await persistKnowledgeGeneration(client, {
            ...input.generationReceipt,
            sourceItemId: input.sourceItemId,
            stage: "knowledgeGraph"
          });
        await client.query("commit");
        return {
          entityCount: entityIds.size,
          mentionCount,
          relationCount,
          atomicNoteEntityLinkCount: linked.rowCount ?? 0
        };
      } catch (error) {
        await client.query("rollback").catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    },

    async projectSource(sourceItemId: string): Promise<void> {
      const client = await pool.connect();
      try {
        await initializeAge(client);
        const mentions = await client.query<ProjectionRow>(
          `select entity_id as "entityId", chunk_id as "chunkId", confidence
           from entity_mentions where source_item_id = $1`,
          [sourceItemId]
        );
        const relations = await client.query<RelationProjectionRow>(
          `select id, subject_entity_id as "subjectEntityId", object_entity_id as "objectEntityId", confidence
           from entity_relations where source_item_id = $1`,
          [sourceItemId]
        );
        const atomicLinks = await client.query<AtomicProjectionRow>(
          `select l.atomic_note_id as "atomicNoteId", l.entity_id as "entityId", l.confidence
           from atomic_note_entity_links l
           join atomic_notes n on n.id = l.atomic_note_id
           where n.created_from_source_item_id = $1`,
          [sourceItemId]
        );
        await client.query("begin");
        await writeCypher(
          client,
          `MATCH (c:Chunk {sourceItemId: '${uuid(sourceItemId)}'}) DETACH DELETE c RETURN count(c)`
        );
        await writeCypher(
          client,
          `MATCH (n:AtomicNote {sourceItemId: '${uuid(sourceItemId)}'}) DETACH DELETE n RETURN count(n)`
        );
        await writeCypher(
          client,
          `MATCH ()-[r:RELATED]->() WHERE r.sourceItemId = '${uuid(sourceItemId)}' DELETE r RETURN count(r)`
        );

        for (const mention of mentions.rows) {
          await writeCypher(
            client,
            `MERGE (e:Entity {id: '${uuid(mention.entityId)}'}) RETURN e.id`
          );
          await writeCypher(
            client,
            `MERGE (c:Chunk {id: '${uuid(mention.chunkId)}'}) SET c.sourceItemId = '${uuid(sourceItemId)}' RETURN c.id`
          );
          await writeCypher(
            client,
            `MATCH (e:Entity {id: '${uuid(mention.entityId)}'}), (c:Chunk {id: '${uuid(mention.chunkId)}'}) MERGE (e)-[m:MENTIONED_IN {sourceItemId: '${uuid(sourceItemId)}', chunkId: '${uuid(mention.chunkId)}'}]->(c) SET m.confidence = ${score(mention.confidence)} RETURN m.confidence`
          );
        }
        for (const relation of relations.rows) {
          await writeCypher(
            client,
            `MATCH (s:Entity {id: '${uuid(relation.subjectEntityId)}'}), (o:Entity {id: '${uuid(relation.objectEntityId)}'}) MERGE (s)-[r:RELATED {id: '${uuid(relation.id)}'}]->(o) SET r.sourceItemId = '${uuid(sourceItemId)}', r.confidence = ${score(relation.confidence)} RETURN r.id`
          );
        }
        for (const link of atomicLinks.rows) {
          await writeCypher(
            client,
            `MERGE (n:AtomicNote {id: '${uuid(link.atomicNoteId)}'}) SET n.sourceItemId = '${uuid(sourceItemId)}' RETURN n.id`
          );
          await writeCypher(
            client,
            `MATCH (n:AtomicNote {id: '${uuid(link.atomicNoteId)}'}), (e:Entity {id: '${uuid(link.entityId)}'}) MERGE (n)-[a:ABOUT]->(e) SET a.confidence = ${score(link.confidence)} RETURN a.confidence`
          );
        }
        await client.query("commit");
      } catch (error) {
        await client.query("rollback").catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    },

    async removeSourceProjections(
      sourceItemIds: string[],
      entityIds: string[] = []
    ): Promise<void> {
      if (sourceItemIds.length === 0 && entityIds.length === 0) return;
      const client = await pool.connect();
      try {
        await initializeAge(client);
        await client.query("begin");
        for (const sourceItemId of sourceItemIds) {
          await writeCypher(
            client,
            `MATCH (c:Chunk {sourceItemId: '${uuid(sourceItemId)}'}) DETACH DELETE c RETURN count(c)`
          );
          await writeCypher(
            client,
            `MATCH (n:AtomicNote {sourceItemId: '${uuid(sourceItemId)}'}) DETACH DELETE n RETURN count(n)`
          );
          await writeCypher(
            client,
            `MATCH ()-[r:RELATED]->() WHERE r.sourceItemId = '${uuid(sourceItemId)}' DELETE r RETURN count(r)`
          );
        }
        for (const entityId of entityIds) {
          await writeCypher(
            client,
            `MATCH (e:Entity {id: '${uuid(entityId)}'}) DETACH DELETE e RETURN count(e)`
          );
        }
        await client.query("commit");
      } catch (error) {
        await client.query("rollback").catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    },

    async searchChunks(input: {
      text: string;
      sourceTypes?: SourceItemType[];
      sourceItemIds?: string[];
      limit?: number;
    }): Promise<SearchEvidenceRecord[]> {
      const seeds = await pool.query<{ id: string; seedScore: number }>(
        `select e.id,
                greatest(
                  similarity(unaccent(e.canonical_name), unaccent($1)),
                  coalesce((select max(similarity(unaccent(alias), unaccent($1)))
                            from jsonb_array_elements_text(e.aliases) alias), 0)
                ) as "seedScore"
         from entities e
         where greatest(
           similarity(unaccent(e.canonical_name), unaccent($1)),
           coalesce((select max(similarity(unaccent(alias), unaccent($1)))
                     from jsonb_array_elements_text(e.aliases) alias), 0)
         ) >= 0.15
         order by "seedScore" desc limit 12`,
        [input.text]
      );
      if (seeds.rows.length === 0) return [];
      const client = await pool.connect();
      try {
        await initializeAge(client);
        const seedIds = seeds.rows.map((seed) => `'${uuid(seed.id)}'`).join(", ");
        const direct = await readCypher<AgDirectRow>(
          client,
          `MATCH (seed:Entity)-[m:MENTIONED_IN]->(chunk:Chunk) WHERE seed.id IN [${seedIds}] RETURN seed.id, chunk.id, m.confidence`,
          `"seedId" agtype, "chunkId" agtype, "mentionConfidence" agtype`
        );
        const related = await readCypher<AgRelatedRow>(
          client,
          `MATCH (seed:Entity)-[r:RELATED]-(related:Entity)-[m:MENTIONED_IN]->(chunk:Chunk) WHERE seed.id IN [${seedIds}] RETURN seed.id, chunk.id, r.confidence, m.confidence`,
          `"seedId" agtype, "chunkId" agtype, "relationConfidence" agtype, "mentionConfidence" agtype`
        );
        const seedScores = new Map(seeds.rows.map((seed) => [seed.id, Number(seed.seedScore)]));
        const scores = new Map<string, number>();
        for (const row of direct.rows) {
          const chunkId = agString(row.chunkId);
          const value =
            (seedScores.get(agString(row.seedId)) ?? 0) * agNumber(row.mentionConfidence);
          scores.set(chunkId, Math.max(scores.get(chunkId) ?? 0, value));
        }
        for (const row of related.rows) {
          const chunkId = agString(row.chunkId);
          const value =
            (seedScores.get(agString(row.seedId)) ?? 0) *
            agNumber(row.relationConfidence) *
            agNumber(row.mentionConfidence) *
            0.75;
          scores.set(chunkId, Math.max(scores.get(chunkId) ?? 0, value));
        }
        const ranked = [...scores.entries()]
          .sort((left, right) => right[1] - left[1])
          .slice(0, input.limit ?? 60);
        if (ranked.length === 0) return [];
        const evidence = await pool.query<SearchEvidenceRecord & QueryResultRow>(
          `select s.id as "sourceItemId", s.title as "sourceTitle", s.type as "sourceType",
                  d.id as "documentId", c.id as "chunkId", c.source_span_id as "sourceSpanId",
                  c.content as excerpt, sp.page, sp.source_block_id as "sourceBlockId",
                  sp.bounding_box as "boundingBox", sp.selector,
                  0::double precision as "textScore", 0::double precision as "vectorScore",
                  0::double precision as "graphScore", 0::double precision as "finalScore"
           from chunks c join documents d on d.id = c.document_id
           join source_items s on s.id = c.source_item_id
           left join source_spans sp on sp.id = c.source_span_id
           where c.id = any($1::uuid[])
             and (coalesce(array_length($2::source_item_type[], 1), 0) = 0 or s.type = any($2))
             and (coalesce(array_length($3::uuid[], 1), 0) = 0 or s.id = any($3))`,
          [ranked.map(([chunkId]) => chunkId), input.sourceTypes ?? [], input.sourceItemIds ?? []]
        );
        const byId = new Map(evidence.rows.map((row) => [row.chunkId, row]));
        return ranked.flatMap(([chunkId, graphScore]) => {
          const row = byId.get(chunkId);
          return row
            ? [
                {
                  ...row,
                  page: row.page === null ? null : Number(row.page),
                  boundingBox: row.boundingBox === null ? null : asJsonObject(row.boundingBox),
                  textScore: 0,
                  vectorScore: 0,
                  graphScore: Math.max(0, Math.min(1, graphScore)),
                  finalScore: Math.max(0, Math.min(1, graphScore))
                }
              ]
            : [];
        });
      } finally {
        client.release();
      }
    },

    async searchElements(input: {
      text: string;
      sourceTypes?: SourceItemType[];
      sourceItemIds?: string[];
      limit?: number;
    }): Promise<{ entities: GraphEntitySearchRecord[]; relations: GraphRelationSearchRecord[] }> {
      const values = [
        input.text,
        input.sourceTypes ?? [],
        input.sourceItemIds ?? [],
        input.limit ?? 60
      ];
      const entities = await pool.query<GraphEntitySearchRecord & QueryResultRow>(
        `select * from (
           select distinct on (e.id) e.id as "entityId", e.type as "entityType",
                  e.canonical_name as "canonicalName", e.aliases, e.description,
                  source.id as "sourceItemId", source.title as "sourceTitle", source.type as "sourceType",
                  chunk.content as excerpt,
                  greatest(
                    case when strpos(unaccent(lower(e.canonical_name)), unaccent(lower($1))) > 0 then 1 else 0 end,
                    similarity(unaccent(e.canonical_name), unaccent($1)),
                    coalesce((select max(similarity(unaccent(alias), unaccent($1)))
                              from jsonb_array_elements_text(e.aliases) alias), 0)
                  ) * e.confidence as "graphScore",
                  greatest(
                    case when strpos(unaccent(lower(e.canonical_name)), unaccent(lower($1))) > 0 then 1 else 0 end,
                    similarity(unaccent(e.canonical_name), unaccent($1)),
                    coalesce((select max(similarity(unaccent(alias), unaccent($1)))
                              from jsonb_array_elements_text(e.aliases) alias), 0)
                  ) * e.confidence as "finalScore"
           from entities e
           join entity_mentions mention on mention.entity_id = e.id
           join source_items source on source.id = mention.source_item_id
           join chunks chunk on chunk.id = mention.chunk_id
           where (coalesce(array_length($2::source_item_type[], 1), 0) = 0 or source.type = any($2))
             and (coalesce(array_length($3::uuid[], 1), 0) = 0 or source.id = any($3))
             and (strpos(unaccent(lower(e.canonical_name)), unaccent(lower($1))) > 0
               or similarity(unaccent(e.canonical_name), unaccent($1)) >= 0.15
               or exists(select 1 from jsonb_array_elements_text(e.aliases) alias
                         where similarity(unaccent(alias), unaccent($1)) >= 0.15))
           order by e.id, mention.confidence desc
         ) ranked order by "finalScore" desc, "canonicalName" limit $4`,
        values
      );
      const relations = await pool.query<GraphRelationSearchRecord & QueryResultRow>(
        `select relation.id as "relationId", subject.id as "subjectEntityId",
                subject.canonical_name as "subjectName", relation.predicate, coalesce(relation.metadata->>'displayLabel', '') as "displayLabel",
                object.id as "objectEntityId", object.canonical_name as "objectName",
                source.id as "sourceItemId", source.title as "sourceTitle", source.type as "sourceType",
                chunk.content as excerpt,
                greatest(
                  case when strpos(unaccent(lower(concat_ws(' ', subject.canonical_name, relation.predicate, object.canonical_name))), unaccent(lower($1))) > 0 then 1 else 0 end,
                  similarity(unaccent(concat_ws(' ', subject.canonical_name, relation.predicate, object.canonical_name)), unaccent($1))
                ) * relation.confidence as "graphScore",
                greatest(
                  case when strpos(unaccent(lower(concat_ws(' ', subject.canonical_name, relation.predicate, object.canonical_name))), unaccent(lower($1))) > 0 then 1 else 0 end,
                  similarity(unaccent(concat_ws(' ', subject.canonical_name, relation.predicate, object.canonical_name)), unaccent($1))
                ) * relation.confidence as "finalScore"
         from entity_relations relation
         join entities subject on subject.id = relation.subject_entity_id
         join entities object on object.id = relation.object_entity_id
         join source_items source on source.id = relation.source_item_id
         join chunks chunk on chunk.id = relation.evidence_chunk_id
         where (coalesce(array_length($2::source_item_type[], 1), 0) = 0 or source.type = any($2))
           and (coalesce(array_length($3::uuid[], 1), 0) = 0 or source.id = any($3))
           and (strpos(unaccent(lower(concat_ws(' ', subject.canonical_name, relation.predicate, object.canonical_name))), unaccent(lower($1))) > 0
             or similarity(unaccent(concat_ws(' ', subject.canonical_name, relation.predicate, object.canonical_name)), unaccent($1)) >= 0.15)
         order by "finalScore" desc, relation.id limit $4`,
        values
      );
      return {
        entities: entities.rows.map((row) => ({
          ...row,
          aliases: Array.isArray(row.aliases)
            ? row.aliases.filter((alias): alias is string => typeof alias === "string")
            : [],
          graphScore: score(Number(row.graphScore)),
          finalScore: score(Number(row.finalScore))
        })),
        relations: relations.rows.map((row) => ({
          ...row,
          graphScore: score(Number(row.graphScore)),
          finalScore: score(Number(row.finalScore))
        }))
      };
    },

    async findAtomicNoteCandidates(
      noteId: string,
      limit = 20
    ): Promise<AtomicNoteGraphCandidate[]> {
      const candidates = await scoreAtomicNoteGraphPaths(
        pool,
        noteId,
        null,
        Math.max(200, limit * 25)
      );
      return [...candidates.entries()]
        .map(([candidateId, candidate]) => ({ noteId: candidateId, ...candidate }))
        .sort(
          (left, right) =>
            right.graphScore - left.graphScore ||
            (left.contentKey < right.contentKey
              ? -1
              : left.contentKey > right.contentKey
                ? 1
                : 0) ||
            left.noteId.localeCompare(right.noteId)
        )
        .slice(0, limit);
    },

    async scoreAtomicNoteCandidates(
      noteId: string,
      candidateIds: string[]
    ): Promise<Map<string, number>> {
      if (candidateIds.length === 0) return new Map();
      const candidates = await scoreAtomicNoteGraphPaths(pool, noteId, candidateIds);
      return new Map([...candidates].map(([id, candidate]) => [id, candidate.graphScore]));
    },

    async listAtomicNoteElements(noteIds: string[]): Promise<Map<string, AtomicNoteGraphElements>> {
      const result = new Map<string, AtomicNoteGraphElements>();
      for (const noteId of noteIds) result.set(noteId, emptyAtomicNoteElements());
      if (noteIds.length === 0) return result;
      const entityRows = await pool.query<{
        noteId: string;
        id: string;
        type: string;
        name: string;
        confidence: number;
      }>(
        `select l.atomic_note_id as "noteId", e.id, e.type, e.canonical_name as name, l.confidence
         from atomic_note_entity_links l join entities e on e.id = l.entity_id
         where l.atomic_note_id = any($1::uuid[]) order by e.canonical_name`,
        [noteIds]
      );
      for (const row of entityRows.rows) {
        result.get(row.noteId)?.entities.push({ ...row, confidence: Number(row.confidence) });
      }
      const relationRows = await pool.query<{
        noteId: string;
        id: string;
        subject: string;
        subjectEntityId?: string;
        objectEntityId?: string;
        predicate: string;
        displayLabel?: string;
        object: string;
        confidence: number;
      }>(
        `select distinct l.atomic_note_id as "noteId", r.id,
                subject.canonical_name as subject, subject.id as "subjectEntityId", object.id as "objectEntityId", r.predicate, coalesce(r.metadata->>'displayLabel', '') as "displayLabel",
                object.canonical_name as object, r.confidence
         from atomic_note_source_links l
         join entity_relations r on r.evidence_chunk_id = l.chunk_id
         join entities subject on subject.id = r.subject_entity_id
         join entities object on object.id = r.object_entity_id
         where l.atomic_note_id = any($1::uuid[])
         order by subject.canonical_name, r.predicate, object.canonical_name`,
        [noteIds]
      );
      const relationIndexes = new Map<string, Map<string, number>>();
      for (const row of relationRows.rows) {
        const elements = result.get(row.noteId);
        if (!elements) continue;
        const relation = { ...row, confidence: Number(row.confidence) };
        const relationKey = `${row.subjectEntityId ?? row.subject}\0${row.predicate}\0${row.objectEntityId ?? row.object}`;
        const indexes = relationIndexes.get(row.noteId) ?? new Map<string, number>();
        relationIndexes.set(row.noteId, indexes);
        const existingIndex = indexes.get(relationKey);
        if (existingIndex === undefined) {
          indexes.set(relationKey, elements.relations.length);
          elements.relations.push(relation);
        } else if (relation.confidence > (elements.relations[existingIndex]?.confidence ?? 0)) {
          elements.relations[existingIndex] = relation;
        }
      }
      return result;
    },

    async listSourceElements(sourceItemId: string): Promise<SourceGraphElements> {
      const entityRows = await pool.query<
        {
          id: string;
          type: string;
          name: string;
          confidence: number;
        } & QueryResultRow
      >(
        `select entity.id, entity.type, entity.canonical_name as name, max(mention.confidence) as confidence
         from entity_mentions mention join entities entity on entity.id = mention.entity_id
         where mention.source_item_id = $1
         group by entity.id, entity.type, entity.canonical_name
         order by entity.canonical_name`,
        [sourceItemId]
      );
      const relationRows = await pool.query<
        {
          id: string;
          subject: string;
          subjectEntityId?: string;
          objectEntityId?: string;
          predicate: string;
          displayLabel?: string;
          object: string;
          confidence: number;
        } & QueryResultRow
      >(
        `select relation.id, subject.canonical_name as subject, subject.id as "subjectEntityId", object.id as "objectEntityId", relation.predicate, coalesce(relation.metadata->>'displayLabel', '') as "displayLabel",
                object.canonical_name as object, relation.confidence
         from entity_relations relation
         join entities subject on subject.id = relation.subject_entity_id
         join entities object on object.id = relation.object_entity_id
         where relation.source_item_id = $1
         order by subject.canonical_name, relation.predicate, object.canonical_name`,
        [sourceItemId]
      );
      const sharedRows = await pool.query<
        {
          sourceItemId: string;
          sourceTitle: string;
          entityId?: string;
          relatedEntityId?: string;
          entityName: string;
          confidence: number;
        } & QueryResultRow
      >(
        `select other_source.id as "sourceItemId", other_source.title as "sourceTitle",
                entity.canonical_name as "entityName", entity.id as "entityId", entity.id as "relatedEntityId",
                max(least(current_mention.confidence, other_mention.confidence)) as confidence
         from entity_mentions current_mention
         join entities entity on entity.id = current_mention.entity_id
         join entity_mentions other_mention on other_mention.entity_id = entity.id
           and other_mention.source_item_id <> current_mention.source_item_id
         join source_items other_source on other_source.id = other_mention.source_item_id
         where current_mention.source_item_id = $1
         group by other_source.id, other_source.title, entity.id, entity.canonical_name
         order by other_source.title, entity.canonical_name`,
        [sourceItemId]
      );
      const relatedRows = await pool.query<
        {
          sourceItemId: string;
          sourceTitle: string;
          entityName: string;
          relatedEntityName: string;
          predicate: string;
          displayLabel?: string;
          confidence: number;
        } & QueryResultRow
      >(
        `select other_source.id as "sourceItemId", other_source.title as "sourceTitle",
                subject_entity.canonical_name as "entityName", subject_entity.id as "entityId", object_entity.id as "relatedEntityId",
                object_entity.canonical_name as "relatedEntityName", relation.predicate, coalesce(relation.metadata->>'displayLabel', '') as "displayLabel",
                max(least(current_mention.confidence, relation.confidence, other_mention.confidence)) as confidence
         from entity_mentions current_mention
         join entities current_entity on current_entity.id = current_mention.entity_id
         join entity_relations relation on relation.subject_entity_id = current_entity.id
           or relation.object_entity_id = current_entity.id
         join entities subject_entity on subject_entity.id = relation.subject_entity_id
         join entities object_entity on object_entity.id = relation.object_entity_id
         join entity_mentions other_mention on other_mention.entity_id = case
           when relation.subject_entity_id = current_entity.id then relation.object_entity_id
           else relation.subject_entity_id end
           and other_mention.source_item_id <> current_mention.source_item_id
         join source_items other_source on other_source.id = other_mention.source_item_id
         where current_mention.source_item_id = $1
         group by other_source.id, other_source.title, subject_entity.id, subject_entity.canonical_name,
                  object_entity.id, object_entity.canonical_name, relation.predicate, relation.metadata->>'displayLabel'
         order by other_source.title, subject_entity.canonical_name, relation.predicate, object_entity.canonical_name`,
        [sourceItemId]
      );
      return {
        entities: entityRows.rows.map((row) => ({
          ...row,
          confidence: score(Number(row.confidence))
        })),
        relations: relationRows.rows.map((row) => ({
          ...row,
          confidence: score(Number(row.confidence))
        })),
        sourceConnections: [
          ...sharedRows.rows.map((row) => ({
            ...row,
            relatedEntityName: row.entityName,
            predicate: "shared_entity",
            confidence: score(Number(row.confidence))
          })),
          ...relatedRows.rows.map((row) => ({ ...row, confidence: score(Number(row.confidence)) }))
        ]
      };
    }
  };
}

async function scoreAtomicNoteGraphPaths(
  pool: PgPool,
  noteId: string,
  candidateIds: string[] | null,
  maxPaths?: number
): Promise<Map<string, Omit<AtomicNoteGraphCandidate, "noteId">>> {
  const client = await pool.connect();
  try {
    await initializeAge(client);
    const targetFilter = candidateIds
      ? ` AND target.id IN [${candidateIds.map((id) => `'${uuid(id)}'`).join(", ")}]`
      : "";
    // The cut keeps every path tied with the last one it keeps. Many paths share a score, and
    // which of them a plain LIMIT returns depends on the graph's physical row order, so the
    // candidates (and the matching prompt built from them) would differ between two runs on the
    // same graph.
    const pathCut = maxPaths
      ? ` order by "relationConfidence" desc fetch first ${Math.max(1, Math.floor(maxPaths))} rows with ties`
      : "";
    const sourceId = uuid(noteId);
    const direct = await readCypher<AgAtomicDirectRow>(
      client,
      `MATCH (source:AtomicNote {id: '${sourceId}'})-[a:ABOUT]->(entity:Entity)<-[b:ABOUT]-(target:AtomicNote) WHERE target.id <> '${sourceId}'${targetFilter} WITH target, entity, a.confidence * b.confidence AS pathScore RETURN target.id, entity.id, pathScore`,
      `"targetId" agtype, "entityId" agtype, "relationConfidence" agtype`,
      pathCut
    );
    const related = await readCypher<AgAtomicRelatedRow>(
      client,
      `MATCH (source:AtomicNote {id: '${sourceId}'})-[a:ABOUT]->(sourceEntity:Entity)-[r:RELATED]-(targetEntity:Entity)<-[b:ABOUT]-(target:AtomicNote) WHERE target.id <> '${sourceId}'${targetFilter} WITH target, sourceEntity, targetEntity, a.confidence * r.confidence * b.confidence * 0.75 AS pathScore RETURN target.id, sourceEntity.id, targetEntity.id, pathScore`,
      `"targetId" agtype, "sourceEntityId" agtype, "targetEntityId" agtype, "relationConfidence" agtype`,
      pathCut
    );
    const targetIds = [
      ...new Set([
        ...direct.rows.map((row) => agString(row.targetId)),
        ...related.rows.map((row) => agString(row.targetId))
      ])
    ];
    if (targetIds.length === 0) return new Map();
    const activeTargets = await client.query<
      { id: string; title?: string; ideaStatement?: string } & QueryResultRow
    >(
      `select id, title, idea_statement as "ideaStatement" from atomic_notes where id = any($1::uuid[]) and status <> 'rejected'`,
      [targetIds]
    );
    const allowedTargets = new Map(
      activeTargets.rows.map((row) => [
        row.id,
        `${row.title ?? ""}\u0000${row.ideaStatement ?? ""}`
      ])
    );
    const entityIds = [
      ...new Set([
        ...direct.rows.map((row) => agString(row.entityId)),
        ...related.rows.flatMap((row) => [
          agString(row.sourceEntityId),
          agString(row.targetEntityId)
        ])
      ])
    ];
    const frequencyRows = await client.query<
      {
        entityId: string;
        noteCount: string;
        totalNotes: string;
      } & QueryResultRow
    >(
      `select links.entity_id as "entityId", count(distinct links.atomic_note_id)::text as "noteCount",
              (select count(*)::text from atomic_notes where status <> 'rejected') as "totalNotes"
       from atomic_note_entity_links links
       join atomic_notes note on note.id = links.atomic_note_id and note.status <> 'rejected'
       where links.entity_id = any($1::uuid[])
       group by links.entity_id`,
      [entityIds]
    );
    const totalNotes = Number(frequencyRows.rows[0]?.totalNotes ?? 0);
    const entityWeights = new Map(
      frequencyRows.rows.map((row) => [
        row.entityId,
        inverseEntityFrequency(totalNotes, Number(row.noteCount))
      ])
    );
    const candidates = new Map<string, Omit<AtomicNoteGraphCandidate, "noteId">>();
    const record = (
      targetId: string,
      graphScore: number,
      pathType: AtomicNoteGraphCandidate["pathType"]
    ) => {
      const contentKey = allowedTargets.get(targetId);
      if (contentKey === undefined) return;
      const previous = candidates.get(targetId);
      if (!previous || graphScore > previous.graphScore) {
        candidates.set(targetId, { graphScore: score(graphScore), pathType, contentKey });
      }
    };
    for (const row of direct.rows) {
      const entityWeight = entityWeights.get(agString(row.entityId)) ?? 0.2;
      record(
        agString(row.targetId),
        agNumber(row.relationConfidence) * entityWeight,
        "shared_entity"
      );
    }
    for (const row of related.rows) {
      const sourceWeight = entityWeights.get(agString(row.sourceEntityId)) ?? 0.2;
      const targetWeight = entityWeights.get(agString(row.targetEntityId)) ?? 0.2;
      record(
        agString(row.targetId),
        agNumber(row.relationConfidence) * Math.sqrt(sourceWeight * targetWeight),
        "related_entity"
      );
    }
    return candidates;
  } finally {
    client.release();
  }
}

export function inverseEntityFrequency(totalNotes: number, linkedNotes: number): number {
  if (totalNotes <= 1 || linkedNotes <= 1) return 1;
  const normalized = Math.log((totalNotes + 1) / (linkedNotes + 1)) / Math.log(totalNotes + 1);
  return Math.max(0.2, Math.min(1, normalized));
}

function emptyAtomicNoteElements(): AtomicNoteGraphElements {
  return { entities: [], relations: [] };
}

function mapEntity(row: EntityRow): GraphEntityRecord {
  return {
    ...row,
    aliases: Array.isArray(row.aliases)
      ? row.aliases.filter((value): value is string => typeof value === "string")
      : [],
    confidence: Number(row.confidence),
    metadata: asJsonObject(row.metadata),
    createdAt: mapTimestamp(row.createdAt),
    updatedAt: mapTimestamp(row.updatedAt)
  };
}

function normalizeEntityName(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLocaleLowerCase();
}

/**
 * The start's legacy `Claim` cleanup while it runs (`cleanupLegacyClaimNodes`): a graph statement
 * that arrives first waits for it instead of racing its deletes.
 */
let pendingLegacyClaimCleanup: Promise<unknown> | null = null;

async function initializeAge(client: PoolClient): Promise<void> {
  if (pendingLegacyClaimCleanup) await pendingLegacyClaimCleanup;
  await prepareAge(client);
  const existing = await client.query("select 1 from ag_catalog.ag_graph where name = $1", [
    graphName
  ]);
  if (existing.rowCount === 0)
    await client.query("select ag_catalog.create_graph($1)", [graphName]);
}

/** How the legacy `Claim` cleanup works through a large graph (F6 D31, T210). */
export interface LegacyClaimCleanupOptions {
  /** Vertices per statement: one `DETACH DELETE` over all of them grows about N² (26.8 s at 100k). */
  readonly batchSize: number;
  /** After a batch that ends past this, the cleanup stops; the next start continues it. */
  readonly budgetMs: number;
}

export const legacyClaimCleanupDefaults: LegacyClaimCleanupOptions = {
  batchSize: 2_000,
  budgetMs: 15_000
};

export interface LegacyClaimCleanupResult {
  /** `Claim` vertices removed (with their edges). */
  readonly removed: number;
  /** Delete statements run (each its own transaction). */
  readonly batches: number;
  readonly ms: number;
  /** `Claim` vertices left when the budget ran out (0 when done). */
  readonly remaining: number;
}

/**
 * Removes the `Claim` vertices (and their edges) an earlier build projected into the graph from the
 * `claims` rows, which migration 0068 dropped (F6 D31). Nothing reads them; they leave in code
 * because the graph is created at runtime, not by a migration. In batches of `batchSize`, each its
 * own statement, until none is left or a batch ends past `budgetMs`. Idempotent: no extension, no
 * graph, no label or an empty one remove nothing. It loads AGE on this session (as every graph
 * statement does) and never creates the extension or the graph. Throws on a database error (the
 * batches already committed stay removed); `cleanupLegacyClaimNodes` is the never-throwing form.
 */
export async function removeLegacyClaimNodes(
  client: PoolClient,
  options: LegacyClaimCleanupOptions = legacyClaimCleanupDefaults,
  onBatch?: (removed: number) => void
): Promise<LegacyClaimCleanupResult> {
  const started = Date.now();
  const done = (removed: number, batches: number, remaining: number) => ({
    removed,
    batches,
    ms: Date.now() - started,
    remaining
  });
  const extension = await client.query("select 1 from pg_extension where extname = 'age'");
  if (extension.rowCount === 0) return done(0, 0, 0);
  await prepareAge(client);
  const label = await client.query(
    `select 1 from ag_catalog.ag_label l join ag_catalog.ag_graph g on g.graphid = l.graph
      where g.name = $1 and l.name = $2`,
    [graphName, legacyClaimLabel]
  );
  if (label.rowCount === 0) return done(0, 0, 0);
  const batchSize = Math.max(1, Math.floor(options.batchSize));
  const count = async (statement: string) =>
    Number(
      agString(
        (await readCypher<{ n: unknown } & QueryResultRow>(client, statement, "n agtype")).rows[0]
          ?.n ?? 0
      )
    ) || 0;
  let removed = 0;
  let batches = 0;
  for (;;) {
    const batch = await count(
      `MATCH (c:${legacyClaimLabel}) WITH c LIMIT ${batchSize} DETACH DELETE c RETURN count(c)`
    );
    batches += 1;
    removed += batch;
    onBatch?.(batch);
    if (batch < batchSize) return done(removed, batches, 0);
    if (Date.now() - started >= options.budgetMs)
      return done(removed, batches, await count(`MATCH (c:${legacyClaimLabel}) RETURN count(c)`));
  }
}

/**
 * Removes the `Entity` vertices (and their edges) whose `entities` row is gone. Every vertex is
 * projected from a row (a mention, a relation or a note link names it), so such a vertex is stale:
 * migration 0068 deletes the entities only a claim linked (F6 D31, owner 2026-11-21), and a
 * deletion that bypassed `removeSourceProjections` would leave one too. A stale vertex is not
 * harmless: the related-note paths walk `Entity` vertices without joining back to `entities`.
 * Same contract as `removeLegacyClaimNodes`: batches of `batchSize` (each its own statement) until
 * none is left or a batch ends past `budgetMs`; idempotent; no extension, graph, label or
 * `entities` table removes nothing; throws on a database error.
 */
export async function removeOrphanEntityNodes(
  client: PoolClient,
  options: LegacyClaimCleanupOptions = legacyClaimCleanupDefaults,
  onBatch?: (removed: number) => void
): Promise<LegacyClaimCleanupResult> {
  const started = Date.now();
  const done = (removed: number, batches: number, remaining: number) => ({
    removed,
    batches,
    ms: Date.now() - started,
    remaining
  });
  const extension = await client.query("select 1 from pg_extension where extname = 'age'");
  if (extension.rowCount === 0) return done(0, 0, 0);
  await prepareAge(client);
  const ready = await client.query(
    `select 1 from ag_catalog.ag_label l join ag_catalog.ag_graph g on g.graphid = l.graph
      where g.name = $1 and l.name = $2 and to_regclass('public.entities') is not null`,
    [graphName, entityLabel]
  );
  if (ready.rowCount === 0) return done(0, 0, 0);
  const batchSize = Math.max(1, Math.floor(options.batchSize));
  // The label's own table, read in SQL: Cypher cannot join a relational table.
  const orphans = `from "${graphName}"."${entityLabel}" v
    where not exists (select 1 from public.entities e
                       where e.id::text = trim(both '"' from ag_catalog.agtype_access_operator(v.properties, '"id"'::agtype)::text))`;
  let removed = 0;
  let batches = 0;
  for (;;) {
    const ids = (
      await client.query<{ id: string }>(`select v.id::text as id ${orphans} limit ${batchSize}`)
    ).rows.map((row) => row.id);
    if (ids.length === 0) return done(removed, batches, 0);
    const batch =
      Number(
        agString(
          (
            await readCypher<{ n: unknown } & QueryResultRow>(
              client,
              `MATCH (e:${entityLabel}) WHERE id(e) IN [${ids.map((id) => String(BigInt(id))).join(", ")}] DETACH DELETE e RETURN count(e)`,
              "n agtype"
            )
          ).rows[0]?.n ?? 0
        )
      ) || 0;
    batches += 1;
    removed += batch;
    onBatch?.(batch);
    if (ids.length < batchSize) return done(removed, batches, 0);
    if (Date.now() - started >= options.budgetMs) {
      const left = await client.query<{ n: string }>(`select count(*)::text as n ${orphans}`);
      return done(removed, batches, Number(left.rows[0]?.n ?? 0));
    }
  }
}

export interface LegacyClaimCleanupOutcome extends LegacyClaimCleanupResult {
  readonly ok: boolean;
  readonly error?: string;
  /** The stale `Entity` vertex sweep that follows (`removeOrphanEntityNodes`). */
  readonly orphanEntities: LegacyClaimCleanupResult & {
    readonly ok: boolean;
    readonly error?: string;
  };
}

/**
 * The start's graph cleanup: the legacy `Claim` vertices, then the stale `Entity` vertices
 * (`removeOrphanEntityNodes`), sharing one budget. Run once per database start, right after the
 * migrations and before any service or worker touches the graph (the main process's database
 * service; the nightly base preparation). It never throws: a failure is logged in one line and the
 * next start runs it again, as it continues a cleanup the budget cut short. Each part logs one line
 * when it removed something or left something for the next start, or when it failed; a clean graph
 * logs nothing. A graph statement that arrives while it runs waits for it.
 */
export function cleanupLegacyClaimNodes(
  pool: Pick<PgPool, "connect">,
  options: Partial<LegacyClaimCleanupOptions> & {
    readonly logger?: Pick<Console, "info" | "warn">;
  } = {}
): Promise<LegacyClaimCleanupOutcome> {
  const settings = { ...legacyClaimCleanupDefaults, ...options };
  type Part = LegacyClaimCleanupResult & { ok: boolean; error?: string };
  const part = async (
    client: PoolClient,
    what: string,
    remove: typeof removeLegacyClaimNodes,
    budgetMs: number
  ): Promise<Part> => {
    const started = Date.now();
    let removed = 0;
    let batches = 0;
    try {
      const result = await remove(client, { ...settings, budgetMs }, (batch) => {
        removed += batch;
        batches += 1;
      });
      if (result.removed > 0 || result.remaining > 0)
        options.logger?.info(
          `${what} vertices: ${result.removed} removed in ${result.batches} batches, ` +
            `${result.ms} ms, ${result.remaining} left` +
            (result.remaining > 0 ? " (the next start continues)" : "")
        );
      return { ok: true, ...result };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const ms = Date.now() - started;
      options.logger?.warn(
        `${what} vertex cleanup failed after ${removed} removed in ${batches} batches, ` +
          `${ms} ms (the next start runs it again): ${message}`
      );
      return { ok: false, error: message, removed, batches, ms, remaining: -1 };
    }
  };
  const run = (async (): Promise<LegacyClaimCleanupOutcome> => {
    const started = Date.now();
    let client: PoolClient;
    try {
      client = await pool.connect();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      options.logger?.warn(`Graph start cleanup failed (the next start runs it again): ${message}`);
      const failed = { ok: false, error: message, removed: 0, batches: 0, ms: 0, remaining: -1 };
      return { ...failed, orphanEntities: failed };
    }
    try {
      const claims = await part(client, "Legacy Claim", removeLegacyClaimNodes, settings.budgetMs);
      const orphanEntities = await part(
        client,
        "Orphan Entity",
        removeOrphanEntityNodes,
        Math.max(0, settings.budgetMs - (Date.now() - started))
      );
      return { ...claims, ok: claims.ok && orphanEntities.ok, orphanEntities };
    } finally {
      client.release();
    }
  })();
  pendingLegacyClaimCleanup = run;
  return run;
}

async function prepareAge(client: PoolClient): Promise<void> {
  await client.query("create extension if not exists age");
  await client.query("load 'age'");
  await client.query(`set search_path = ag_catalog, "$user", public`);
}

async function writeCypher(client: PoolClient, statement: string): Promise<void> {
  await client.query(`select * from cypher('${graphName}', $$ ${statement} $$) as (result agtype)`);
}

function readCypher<T extends QueryResultRow>(
  client: PoolClient,
  statement: string,
  columns: string,
  /** SQL appended after the result columns, for example an order and a cut. */
  tail = ""
) {
  return client.query<T>(
    `select * from cypher('${graphName}', $$ ${statement} $$) as (${columns})${tail}`
  );
}

function uuid(value: string): string {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    throw new Error("Invalid graph UUID.");
  }
  return value;
}

function score(value: number): number {
  return Math.max(0, Math.min(1, Number(value) || 0));
}

function agString(value: unknown): string {
  if (typeof value !== "string") return String(value);
  try {
    const parsed = JSON.parse(value) as unknown;
    return typeof parsed === "string" ? parsed : String(parsed);
  } catch {
    return value.replace(/^"|"$/g, "");
  }
}

function agNumber(value: unknown): number {
  const parsed = Number(typeof value === "string" ? value.replace(/::[a-z]+$/i, "") : value);
  return Number.isFinite(parsed) ? score(parsed) : 0;
}
