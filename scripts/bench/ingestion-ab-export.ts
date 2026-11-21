/**
 * The A/B's arm export (spec 4.3, F6 T182): everything the tools read of one arm's scratch database, written to
 * `.cache/f6/ab/<run>/<arm>/export.json`. The reads are read-only SQL (the session is opened read-only, as
 * `scripts/kpi/kpi.ts` does) on a scratch clone, never on a profile; the tools that judge an arm read this file and
 * the golden runner's `summary.json`, never the database again.
 *
 * Sources are keyed by a stable `path` (a root's manifest key, a child's `<root path>/<title>`) because the source ids
 * differ in every clone; a parent holding two children of one title is refused, since arms could not be aligned.
 */
import { z } from "zod";

import { callRowSchema, sourceNodeSchema } from "../golden/r30.ts";

export class ArmExportError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = "ArmExportError";
  }
}

/** The query surface of a database session (`pg.Client` and a test double both satisfy it). */
export interface Db {
  query<T = Record<string, unknown>>(
    text: string,
    values?: readonly unknown[]
  ): Promise<{ rows: T[] }>;
}

const exportCallSchema = callRowSchema.extend({
  status: z.string(),
  isRepair: z.boolean(),
  /**
   * Answered from the cassette (`monitoring_operations.token_usage ? 'cassette.replayed'`); null when the call has no
   * monitoring row, which the tools never read as live (T182 review N6).
   */
  replayed: z.boolean().nullable(),
  lane: z.string().nullable(),
  /** The call's route (`ai_task_runs.provider`, `model_id`): the arms must have run on one writer (review S6). */
  provider: z.string().nullable(),
  modelId: z.string().nullable(),
  deadlineOutcome: z.string().nullable(),
  durationMs: z.number().nonnegative(),
  inputTokens: z.number().nullable(),
  outputTokens: z.number().nullable(),
  startedAt: z.string(),
  /** The call's error text, cut to 300 characters and without credentials (the AI service redacts them). */
  error: z.string().nullable()
});
export type ExportCall = z.infer<typeof exportCallSchema>;

const entitySchema = z.object({
  id: z.string(),
  type: z.string(),
  canonicalName: z.string(),
  normalizedName: z.string().nullable(),
  aliases: z.array(z.string())
});

const toolSchema = z.object({ commit: z.string(), dirty: z.boolean() });
export type ArmExportTool = z.infer<typeof toolSchema>;

export const armExportSchema = z.object({
  format: z.literal("memora-ab-arm-export"),
  version: z.literal(1),
  exportedAt: z.string(),
  /** The checkout that read this export (the tool's own commit); absent on an export filed before it was recorded. */
  tool: toolSchema.optional(),
  /** Set when a later tool read the arm again (`--export --replace`): the export it replaced, kept beside it. */
  replaces: z
    .object({
      file: z.string(),
      exportedAt: z.string(),
      /** The replaced export's tool; null when it recorded none (the run's build commit then stood for it). */
      tool: toolSchema.nullable()
    })
    .optional(),
  database: z.object({ host: z.string(), port: z.number().nullable(), name: z.string() }),
  /** The run's start: calls before it belong to earlier work in the same database. */
  startedAt: z.string(),
  tree: z.array(sourceNodeSchema).min(1),
  calls: z.array(exportCallSchema),
  entities: z.array(entitySchema),
  mentions: z.array(z.object({ path: z.string(), entityId: z.string() })),
  entityRelations: z.array(
    z.object({
      path: z.string(),
      subjectEntityId: z.string(),
      predicate: z.string(),
      objectEntityId: z.string()
    })
  ),
  /** Current summaries of every item (source summaries of chapters, hierarchy summaries of roots). */
  summaries: z.array(z.object({ path: z.string(), text: z.string() })),
  stages: z.array(
    z.object({
      path: z.string(),
      stage: z.string(),
      status: z.string(),
      skipReason: z.string().nullable()
    })
  ),
  /** The distinct `knowledgeGraph` prompt fingerprints of the batch's ingestion runs (O1's pair rule). */
  graphPromptFingerprints: z.array(z.string()),
  /** Note relations of the run's sources (0 where A1 has some voids an arm). */
  noteRelations: z.number().int().nonnegative(),
  /**
   * T183's receipt of each source's graph generation (`knowledge_generations.metadata.window`): the proof that a lever
   * arm ran windowed, at which size, and that a control did not (review S6). Empty on a build without the levers.
   */
  windowReceipts: z
    .array(
      z.object({
        path: z.string(),
        maxInputCharacters: z.number().nullable(),
        promptVersion: z.string().nullable()
      })
    )
    .default([]),
  /**
   * The sum of T183's coverage blocks (`knowledge_generations.metadata.window.coverage`, one per window receipt):
   * windows, passages, coverage repairs, unaccounted. They are read from the receipts, which the product persists with
   * no condition; the `graph_window_coverage` monitoring operation exists only while the profile's debug mode is on,
   * and an A/B profile runs with it off. `operations` counts the receipts that carry a coverage block (the name is kept
   * so that exports filed by the earlier tool, which counted monitoring operations, still parse).
   */
  windowCoverage: z
    .object({
      operations: z.number().int().nonnegative(),
      /** Window receipts with no coverage block: the contract left no record on them. */
      receiptsWithoutCoverage: z.number().int().nonnegative().default(0),
      windows: z.number().nonnegative(),
      passages: z.number().nonnegative(),
      /** Coverage repair calls sent, failed ones included. */
      coverageRepairs: z.number().nonnegative(),
      /** Coverage repairs that failed: the cassette records only successful calls, so a strict replay would miss. */
      failedCoverageRepairs: z.number().nonnegative().default(0),
      unaccountedPassages: z.number().nonnegative(),
      /** Items dropped at the 100/200 merge bounds, which batch arms cannot produce: subtract before comparing salvage. */
      droppedEntitiesAtBounds: z.number().nonnegative().default(0),
      droppedRelationsAtBounds: z.number().nonnegative().default(0)
    })
    .default({
      operations: 0,
      receiptsWithoutCoverage: 0,
      windows: 0,
      passages: 0,
      coverageRepairs: 0,
      failedCoverageRepairs: 0,
      unaccountedPassages: 0,
      droppedEntitiesAtBounds: 0,
      droppedRelationsAtBounds: 0
    })
});
export type ArmExport = z.infer<typeof armExportSchema>;

export function parseArmExport(value: unknown, label = "the arm export"): ArmExport {
  const parsed = armExportSchema.safeParse(value);
  if (!parsed.success)
    throw new ArmExportError(
      `${label} is not an arm export (memora-ab-arm-export v1): ${parsed.error.issues
        .slice(0, 3)
        .map((issue) => `${issue.path.join(".") || "root"}: ${issue.message}`)
        .join("; ")}`
    );
  return parsed.data;
}

/** A ranker serves the call: a dedicated model that scores pairs and writes no text (excluded from R30). */
export function isRankerRow(row: { taskType: string; lane: string | null }): boolean {
  return row.taskType === "reranking" && !(row.lane ?? "").startsWith("remote:");
}

export interface ExportRoot {
  /** The root's manifest key (the golden summary's `sources[].key`). */
  key: string;
  sourceItemId: string;
}

export interface ExportInput {
  roots: readonly ExportRoot[];
  /** The golden run's start (`summary.startedAt`). */
  startedAt: Date;
  database: ArmExport["database"];
  now?: () => Date;
  /** The checkout that reads (recorded in the export). */
  tool?: ArmExportTool;
  /** The export this one replaces (`--replace`). */
  replaces?: ArmExport["replaces"];
}

const cut = (text: string | null, limit = 300): string | null =>
  text === null ? null : text.length > limit ? text.slice(0, limit) : text;

/** Every statement the export runs; the test asserts they are all reads. */
export const exportQueries = {
  tree: `with recursive tree as (
       select id, parent_source_item_id, id as root_id from source_items where id = any($1::uuid[])
       union all
       select child.id, child.parent_source_item_id, tree.root_id from source_items child
       join tree on child.parent_source_item_id = tree.id
     )
     select s.id, s.parent_source_item_id as "parentId", s.title, tree.root_id as "rootId",
            (select count(*)::int from chunks c where c.source_item_id = s.id) as chunks,
            (select coalesce(array_agg(char_length(c.content) order by c.chunk_index), '{}')
               from chunks c where c.source_item_id = s.id) as "chunkChars"
     from tree join source_items s on s.id = tree.id
     order by tree.root_id, s.title, s.id`,
  calls: `select r.id, r.task_type as "taskType", r.status, r.is_repair as "isRepair", r.lane,
            r.deadline_outcome as "deadlineOutcome", r.duration_ms as "durationMs",
            r.input_tokens as "inputTokens", r.output_tokens as "outputTokens", r.error,
            r.job_id as "jobId", r.started_at as "startedAt",
            r.provider, r.model_id as "modelId",
            m.operation, m.sources, m.replayed as replayed
     from ai_task_runs r
     left join lateral (select operation, sources, (token_usage ? 'cassette.replayed') as replayed
                        from monitoring_operations where ai_task_run_id = r.id
                        order by started_at limit 1) m on true
     where r.started_at >= $1
     order by r.started_at, r.id`,
  jobs: `select distinct j.id as "jobId",
            coalesce(j.payload->>'sourceItemId', ir.source_item_id::text) as "sourceItemId"
     from jobs j
     left join ingestion_runs ir on ir.job_id = j.id or ir.id::text = j.payload->>'ingestionRunId'
     where j.id = any($1::uuid[])`,
  entities: `select e.id, e.type, e.canonical_name as "canonicalName", e.normalized_name as "normalizedName",
            e.aliases
     from entities e
     where e.id in (select entity_id from entity_mentions where source_item_id = any($1::uuid[]))
        or e.id in (select subject_entity_id from entity_relations where source_item_id = any($1::uuid[]))
        or e.id in (select object_entity_id from entity_relations where source_item_id = any($1::uuid[]))
     order by e.id`,
  mentions: `select distinct m.source_item_id as "sourceItemId", m.entity_id as "entityId"
     from entity_mentions m where m.source_item_id = any($1::uuid[])
     order by m.source_item_id, m.entity_id`,
  entityRelations: `select distinct r.source_item_id as "sourceItemId", r.subject_entity_id as "subjectEntityId",
            r.predicate, r.object_entity_id as "objectEntityId"
     from entity_relations r where r.source_item_id = any($1::uuid[])
     order by r.source_item_id, r.subject_entity_id, r.predicate, r.object_entity_id`,
  summaries: `select ss.source_item_id as "sourceItemId", ss.summary as text
     from source_summaries ss where ss.is_current and ss.source_item_id = any($1::uuid[])
     order by ss.source_item_id`,
  stages: `select r.source_item_id as "sourceItemId", st.stage, st.status::text as status,
            st.skip_reason as "skipReason"
     from ingestion_run_stages st join ingestion_runs r on r.id = st.ingestion_run_id
     where r.source_item_id = any($1::uuid[])
     order by r.source_item_id, st.stage`,
  fingerprints: `select distinct r.input_hashes->'promptFingerprints'->>'knowledgeGraph' as fingerprint
     from ingestion_runs r where r.source_item_id = any($1::uuid[])
       and r.input_hashes->'promptFingerprints'->>'knowledgeGraph' is not null
     order by 1`,
  windowReceipts: `select g.source_item_id as "sourceItemId", g.metadata->'window'->>'maxInputCharacters' as "maxInputCharacters",
            g.metadata->'window'->>'promptVersion' as "promptVersion"
     from knowledge_generations g
     where g.source_item_id = any($1::uuid[]) and g.metadata ? 'window'
     order by g.source_item_id, g.created_at`,
  // The coverage block the product writes on every window receipt (knowledge-service.ts `windowCoverage`, persisted as
  // `metadata.window.coverage` with no debug gate), over the same receipts `windowReceipts` lists.
  windowCoverage: `select count(*) filter (where jsonb_typeof(g.metadata->'window'->'coverage') = 'object')::int as operations,
            count(*) filter (where jsonb_typeof(g.metadata->'window'->'coverage') is distinct from 'object')::int as "receiptsWithoutCoverage",
            coalesce(sum((g.metadata->'window'->'coverage'->>'windows')::numeric), 0)::float8 as windows,
            coalesce(sum((g.metadata->'window'->'coverage'->>'passages')::numeric), 0)::float8 as passages,
            coalesce(sum((g.metadata->'window'->'coverage'->>'coverage_repairs')::numeric), 0)::float8 as "coverageRepairs",
            coalesce(sum((g.metadata->'window'->'coverage'->>'failed_coverage_repairs')::numeric), 0)::float8 as "failedCoverageRepairs",
            coalesce(sum((g.metadata->'window'->'coverage'->>'unaccounted_passages')::numeric), 0)::float8 as "unaccountedPassages",
            coalesce(sum((g.metadata->'window'->'coverage'->>'dropped_entities_at_bounds')::numeric), 0)::float8 as "droppedEntitiesAtBounds",
            coalesce(sum((g.metadata->'window'->'coverage'->>'dropped_relations_at_bounds')::numeric), 0)::float8 as "droppedRelationsAtBounds"
     from knowledge_generations g
     where g.source_item_id = any($1::uuid[]) and g.metadata ? 'window'`,
  noteRelations: `select count(*)::int as count
     from atomic_note_relations r
     join atomic_notes sn on sn.id = r.source_atomic_note_id
     join atomic_notes tn on tn.id = r.target_atomic_note_id
     where sn.created_from_source_item_id = any($1::uuid[])
        or tn.created_from_source_item_id = any($1::uuid[])`
} as const;

interface TreeRow {
  id: string;
  parentId: string | null;
  title: string;
  rootId: string;
  chunks: number;
  chunkChars: number[];
}

/** Reads one arm's database into the export. Read-only; refuses a shape the tools could not align. */
export async function readArmExport(db: Db, input: ExportInput): Promise<ArmExport> {
  const rootIds = input.roots.map((root) => root.sourceItemId);
  if (rootIds.length === 0) throw new ArmExportError("the golden summary lists no root source");
  const treeRows = (await db.query<TreeRow>(exportQueries.tree, [rootIds])).rows;
  const rootKey = new Map(input.roots.map((root) => [root.sourceItemId, root.key] as const));
  const byId = new Map(treeRows.map((row) => [row.id, row] as const));
  for (const id of rootIds)
    if (!byId.has(id)) throw new ArmExportError(`root ${rootKey.get(id)} is not in the database`);
  const paths = new Map<string, string>();
  const pathOf = (row: TreeRow): string => {
    const known = paths.get(row.id);
    if (known) return known;
    const path =
      row.parentId === null || !byId.has(row.parentId)
        ? (rootKey.get(row.id) ?? row.title)
        : `${pathOf(byId.get(row.parentId)!)}/${row.title}`;
    paths.set(row.id, path);
    return path;
  };
  const tree: ArmExport["tree"] = treeRows.map((row) => ({
    id: row.id,
    parentId: rootKey.has(row.id) ? null : row.parentId,
    path: pathOf(row),
    title: row.title,
    key: rootKey.get(row.id) ?? null,
    chunks: Number(row.chunks),
    chunkChars: (row.chunkChars ?? []).map(Number)
  }));
  // The ids differ in every clone: the tree is in path order, so two exports of one library are alike.
  tree.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const seen = new Set<string>();
  for (const node of tree) {
    if (seen.has(node.path))
      throw new ArmExportError(
        `two sources share the path ${node.path}: arms could not be aligned by title`
      );
    seen.add(node.path);
  }
  const treeIds = tree.map((node) => node.id);
  const pathById = new Map(tree.map((node) => [node.id, node.path] as const));
  const known = (id: string, what: string): string => {
    const path = pathById.get(id);
    if (!path) throw new ArmExportError(`${what} names a source outside the run: ${id}`);
    return path;
  };

  const callRows = (
    await db.query<{
      id: string;
      taskType: string;
      status: string;
      isRepair: boolean;
      lane: string | null;
      deadlineOutcome: string | null;
      durationMs: number;
      inputTokens: number | null;
      outputTokens: number | null;
      error: string | null;
      jobId: string | null;
      startedAt: Date | string;
      operation: string | null;
      sources: Array<{ id: string }> | null;
      replayed: boolean | null;
      provider: string | null;
      modelId: string | null;
    }>(exportQueries.calls, [input.startedAt])
  ).rows;
  const jobIds = [
    ...new Set(
      callRows
        .filter((row) => (row.sources ?? []).length === 0 && row.jobId)
        .map((row) => row.jobId!)
    )
  ];
  const jobSource = new Map<string, string>();
  if (jobIds.length > 0)
    for (const row of (
      await db.query<{ jobId: string; sourceItemId: string | null }>(exportQueries.jobs, [jobIds])
    ).rows) {
      if (!row.sourceItemId) continue;
      const known = jobSource.get(row.jobId);
      if (known !== undefined && known !== row.sourceItemId)
        throw new ArmExportError(
          `the job ${row.jobId} belongs to two source items: a call could not be attributed`
        );
      jobSource.set(row.jobId, row.sourceItemId);
    }
  const calls: ExportCall[] = callRows.map((row) => {
    const sources = (row.sources ?? []).map((source) => source.id);
    const base = {
      id: row.id,
      operation: row.operation,
      taskType: row.taskType,
      sources,
      ...(sources.length === 0 && row.jobId && jobSource.has(row.jobId)
        ? { jobSourceItemId: jobSource.get(row.jobId)! }
        : {}),
      ...(isRankerRow(row) ? { ranker: true } : {})
    };
    return {
      ...base,
      ranker: base.ranker,
      status: row.status,
      isRepair: row.isRepair,
      replayed: row.replayed === null || row.replayed === undefined ? null : row.replayed,
      provider: row.provider ?? null,
      modelId: row.modelId ?? null,
      lane: row.lane,
      deadlineOutcome: row.deadlineOutcome,
      durationMs: Number(row.durationMs),
      inputTokens: row.inputTokens === null ? null : Number(row.inputTokens),
      outputTokens: row.outputTokens === null ? null : Number(row.outputTokens),
      startedAt: new Date(row.startedAt).toISOString(),
      error: cut(row.error)
    };
  });

  const entities = (
    await db.query<{
      id: string;
      type: string;
      canonicalName: string;
      normalizedName: string | null;
      aliases: unknown;
    }>(exportQueries.entities, [treeIds])
  ).rows.map((row) => ({
    id: row.id,
    type: row.type,
    canonicalName: row.canonicalName,
    normalizedName: row.normalizedName,
    aliases: Array.isArray(row.aliases)
      ? row.aliases.filter((a): a is string => typeof a === "string")
      : []
  }));
  // Entity ids differ in every clone: by name and type first, so two exports of one library read alike.
  entities.sort((a, b) =>
    `${a.canonicalName}|${a.type}|${a.id}` < `${b.canonicalName}|${b.type}|${b.id}` ? -1 : 1
  );
  const mentions = (
    await db.query<{ sourceItemId: string; entityId: string }>(exportQueries.mentions, [treeIds])
  ).rows.map((row) => ({
    path: known(row.sourceItemId, "an entity mention"),
    entityId: row.entityId
  }));
  const entityRelations = (
    await db.query<{
      sourceItemId: string;
      subjectEntityId: string;
      predicate: string;
      objectEntityId: string;
    }>(exportQueries.entityRelations, [treeIds])
  ).rows.map((row) => ({
    path: known(row.sourceItemId, "an entity relation"),
    subjectEntityId: row.subjectEntityId,
    predicate: row.predicate,
    objectEntityId: row.objectEntityId
  }));
  const summaries = (
    await db.query<{ sourceItemId: string; text: string | null }>(exportQueries.summaries, [
      treeIds
    ])
  ).rows
    .filter((row) => row.text !== null && row.text.trim() !== "")
    .map((row) => ({ path: known(row.sourceItemId, "a summary"), text: row.text! }));
  const stages = (
    await db.query<{
      sourceItemId: string;
      stage: string;
      status: string;
      skipReason: string | null;
    }>(exportQueries.stages, [treeIds])
  ).rows.map((row) => ({
    path: known(row.sourceItemId, "a stage"),
    stage: row.stage,
    status: row.status,
    skipReason: row.skipReason
  }));
  const fingerprints = (
    await db.query<{ fingerprint: string }>(exportQueries.fingerprints, [treeIds])
  ).rows.map((row) => row.fingerprint);
  const noteRelations = Number(
    (await db.query<{ count: number }>(exportQueries.noteRelations, [treeIds])).rows[0]?.count ?? 0
  );
  const windowReceipts = (
    await db.query<{
      sourceItemId: string;
      maxInputCharacters: string | null;
      promptVersion: string | null;
    }>(exportQueries.windowReceipts, [treeIds])
  ).rows.map((row) => ({
    path: known(row.sourceItemId, "a window receipt"),
    maxInputCharacters: row.maxInputCharacters === null ? null : Number(row.maxInputCharacters),
    promptVersion: row.promptVersion
  }));
  const coverage = (
    await db.query<{
      operations: number;
      receiptsWithoutCoverage: number;
      windows: number;
      passages: number;
      coverageRepairs: number;
      failedCoverageRepairs: number;
      unaccountedPassages: number;
      droppedEntitiesAtBounds: number;
      droppedRelationsAtBounds: number;
    }>(exportQueries.windowCoverage, [treeIds])
  ).rows[0];
  const windowCoverage = {
    operations: Number(coverage?.operations ?? 0),
    receiptsWithoutCoverage: Number(coverage?.receiptsWithoutCoverage ?? 0),
    windows: Number(coverage?.windows ?? 0),
    passages: Number(coverage?.passages ?? 0),
    coverageRepairs: Number(coverage?.coverageRepairs ?? 0),
    failedCoverageRepairs: Number(coverage?.failedCoverageRepairs ?? 0),
    unaccountedPassages: Number(coverage?.unaccountedPassages ?? 0),
    droppedEntitiesAtBounds: Number(coverage?.droppedEntitiesAtBounds ?? 0),
    droppedRelationsAtBounds: Number(coverage?.droppedRelationsAtBounds ?? 0)
  };

  return {
    format: "memora-ab-arm-export",
    version: 1,
    exportedAt: (input.now ?? (() => new Date()))().toISOString(),
    ...(input.tool ? { tool: input.tool } : {}),
    ...(input.replaces ? { replaces: input.replaces } : {}),
    database: input.database,
    startedAt: input.startedAt.toISOString(),
    tree,
    calls,
    entities,
    mentions,
    entityRelations,
    summaries,
    stages,
    graphPromptFingerprints: fingerprints,
    noteRelations,
    windowReceipts,
    windowCoverage
  };
}
