/**
 * Exports frozen request files from the kept SOAK24B clone (SOAK24B repairs, card R0), read-only,
 * through `session.ts` (an APFS copy and a scratch PostgreSQL; no model, no lock needed, the DEV-app
 * slot free). Each kind writes `<out>/<kind>/` with one `<id>.json` per request (`request.ts`) and an
 * `index.json`; `<out>/README.md` lists every export written so far.
 *
 *   npx tsx scripts/bench/clone-replay/export.ts all
 *   npx tsx scripts/bench/clone-replay/export.ts areas judge [--clone <dir>] [--data-root <.cache>]
 *
 * Kinds (cards R1, R3, R5, R6 and R7 read them):
 * - `areas`: I1 = the clone's final tree through the pure steps of the Areas job's first turn
 *   (`areaGroupingInput`, `centralItems`, `memberTexts`, `buildTopicAreasPrompt`, `areaRepairVectors`);
 *   I2 = I1 with its first two level-1 topics marked protected in memory (two fixed Areas). The tree
 *   is the soak's end, 14.5 h after job 03b16e61: its match with that job's input is recorded (the
 *   input hash against the last Areas first call), never assumed.
 * - `judge`: the decisions the soak's local judge wrote (`source-relations-v5`), each request
 *   rebuilt with `sourcePairContext` and the settings of the run state that judged it; kept only when
 *   the rebuilt judge configuration equals `metadata.configuration` and the recomputed pair key equals
 *   the stored key; exclusions counted by reason.
 * - `graph`: the second graph call of job c232cb5f (soak row 89539a1e), every graph batch of the two
 *   sources with `<` (67ed0aea, d966cac0) and 20 controls from seeded sources with no `<` and NFC
 *   chunks, built with the soak's own graph builder (87064711, imported by absolute path from the
 *   read-only worktree `memoraeterna-f4-local`) so each call states the soak's caps.
 * - `notes`: the first note call of five jobs, every note batch of the two `<` sources and 25 seeded
 *   note batches.
 * - `naming-exposure` (no request files): per naming job, the children named in the same job as their
 *   parent, from the change-set events.
 * - `persisted-loss` (no request files, R6's G1): stored notes, summaries and graph names of the two
 *   `<` sources matched against `\S< ` (for example `PAS< 60`); chunk tables are not searched.
 *
 * Every request records whether its rebuilt input hashes to the soak row's `input_hash` (a
 * byte-identical rebuild); `run.ts` then calls a replay faithful only when the helper's input token
 * count equals the soak row's.
 */
import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import pg from "pg";

import { findLocalModelCatalogEntry } from "@app/ai";
import {
  aiRouteKeys,
  createAiConfigRepository,
  createAtomicNoteRepository,
  createSourceRelationRepository,
  createTopicNamingRepository,
  createTopicTreeLoadRepository
} from "@app/db";
import {
  defaultKnowledgeGraphBatching,
  relationsConfig as defaultRelationsConfig,
  SourceRelationSettingsSchema,
  type RelationsConfig,
  type SourceRelationSettings
} from "@app/domain";
import {
  areaGroupingInput,
  areaGroupingSignature,
  areaRepairVectors,
  centralItems,
  clipIdea,
  parseItemKey,
  type AreaGroupingInput,
  type ItemKey
} from "@app/domain/topic-tree";

import {
  aiTaskBehaviorDefaults,
  withAiTaskParameterDefaults
} from "../../../apps/desktop/src/main/services/ai-task-parameters.js";
import {
  buildAtomicNoteGenerationPrompt,
  generateKnowledgeGraphFromAtomicNotes,
  type KnowledgeAiRunner,
  type KnowledgeGraphAtomicNoteInput
} from "../../../apps/desktop/src/main/services/knowledge-processing.js";
import {
  changedPromptIdentity,
  joinPrompts
} from "../../../apps/desktop/src/main/services/prompt-runtime.js";
import {
  aliasOrder,
  sourceBatchRequest,
  sourceDecisionAllowance,
  sourceDecisionMaxOutputTokens,
  sourceJudgePrompt,
  sourceJudgePromptVersions,
  sourceJudgeRequestSettings,
  sourceMatchingOperation,
  sourcePairContext
} from "../../../apps/desktop/src/main/services/source-relation-processing.js";
import { loadTopicTreeCache } from "../../../apps/desktop/src/main/services/topic-tree/topic-cache.js";
import {
  buildTopicAreasPrompt,
  topicAreasOperation
} from "../../../apps/desktop/src/main/services/topic-tree/topic-prompts.js";
import { topicAreasLimits } from "../../../apps/desktop/src/main/services/topic-tree/topic-areas.js";
import { composeInput } from "../replay-cassette.ts";
import {
  assertIdPrefix,
  exportKinds,
  pickParameters,
  prepareExportFolder,
  readmeLine,
  requestId,
  seededShuffle,
  sha256Hex,
  uuidsIn,
  writeJson,
  writeRequestFiles,
  type ExportIndex,
  type ExportKind,
  type RequestFile,
  type SoakRow
} from "./request.ts";
import { defaultCloneName, withCloneSession } from "./session.ts";

// --- options -------------------------------------------------------------------------------------

/** The soak's own graph builder (code 87064711), read from its worktree; nothing is written there. */
export const defaultLegacyGraphModule =
  "/Users/marcosbellezi/Projetos/memoraeterna-f4-local/apps/desktop/src/main/services/knowledge-processing.ts";

export interface ExportOptions {
  kinds: ExportKind[];
  dataRoot: string;
  clone: string;
  out: string;
  replace: boolean;
  /** The soak's graph builder module; null builds with today's (recorded per request). */
  legacyGraph: string | null;
  seed: number;
  contentLanguage: string | null;
  graphJob: string;
  graphRow: string;
  ltSources: string[];
  noteJobs: string[];
  controls: number;
  randomNotes: number;
}

export const usage = `Usage: npx tsx scripts/bench/clone-replay/export.ts <kind>... | all [options]
Kinds: ${exportKinds.join(", ")}

  --clone <dir>             Kept clone folder (default <data-root>/f4/scratch/${defaultCloneName}); only read
  --data-root <dir>         The main checkout's .cache (default ./.cache)
  --out <dir>               Export root (default <data-root>/f5/repairs/replay-inputs)
  --replace                 Move a kind's folder that already holds files to ~/.Trash, then write it anew
                            (frozen otherwise; a failed kind is reported and the later kinds still run)
  --legacy-graph <file|head> The soak's graph builder module (default ${defaultLegacyGraphModule})
  --seed <n>                Seed of the random controls and note batches (default 20261115)
  --content-language <code> When the clone's settings hold none
  --graph-job <prefix>      Job whose second graph call is exported (default c232cb5f)
  --graph-row <prefix>      Its soak row (default 89539a1e)
  --lt-sources <a,b>        Sources whose text holds "<" (default 67ed0aea,d966cac0)
  --note-jobs <a,b,...>     Jobs whose first note call is exported (default 159f8b58,5e120ede,a92cc3fc,d80e01b4,f8cde7f2)
  --controls <n>            Graph control batches (default 20)
  --random-notes <n>        Seeded note batches (default 25)`;

const list = (value: string | undefined, fallback: string): string[] =>
  (value ?? fallback)
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .map(assertIdPrefix);

export function parseExportOptions(argv: readonly string[]): ExportOptions {
  const { positionals, values } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: {
      clone: { type: "string" },
      "data-root": { type: "string" },
      out: { type: "string" },
      replace: { type: "boolean", default: false },
      "legacy-graph": { type: "string" },
      seed: { type: "string" },
      "content-language": { type: "string" },
      "graph-job": { type: "string" },
      "graph-row": { type: "string" },
      "lt-sources": { type: "string" },
      "note-jobs": { type: "string" },
      controls: { type: "string" },
      "random-notes": { type: "string" }
    },
    strict: true
  });
  if (positionals.length === 0) throw new Error(`Name the kinds to export.\n${usage}`);
  const kinds: ExportKind[] = positionals.includes("all")
    ? [...exportKinds]
    : positionals.map((name) => {
        if (!(exportKinds as readonly string[]).includes(name))
          throw new Error(`Unknown kind "${name}".\n${usage}`);
        return name as ExportKind;
      });
  const integer = (name: string, value: string | undefined, fallback: number): number => {
    const parsed = value === undefined ? fallback : Number(value);
    if (!Number.isInteger(parsed) || parsed < 0)
      throw new Error(`--${name} must be a whole number.`);
    return parsed;
  };
  const dataRoot = resolve(values["data-root"] ?? join(process.cwd(), ".cache"));
  const legacy = values["legacy-graph"] ?? defaultLegacyGraphModule;
  return {
    kinds: [...new Set(kinds)],
    dataRoot,
    clone: resolve(values.clone ?? join(dataRoot, "f4", "scratch", defaultCloneName)),
    out: resolve(values.out ?? join(dataRoot, "f5", "repairs", "replay-inputs")),
    replace: values.replace ?? false,
    legacyGraph: legacy === "head" ? null : resolve(legacy),
    seed: integer("seed", values.seed, 20_261_115),
    contentLanguage: values["content-language"] ?? null,
    graphJob: assertIdPrefix(values["graph-job"] ?? "c232cb5f"),
    graphRow: assertIdPrefix(values["graph-row"] ?? "89539a1e"),
    ltSources: list(values["lt-sources"], "67ed0aea,d966cac0"),
    noteJobs: list(values["note-jobs"], "159f8b58,5e120ede,a92cc3fc,d80e01b4,f8cde7f2"),
    controls: integer("controls", values.controls, 20),
    randomNotes: integer("random-notes", values["random-notes"], 25)
  };
}

// --- soak rows -----------------------------------------------------------------------------------

/** One `ai_task_runs` row with the operation of its monitoring entry (as the soak capture read it). */
export type SoakDbRow = {
  id: string;
  jobId: string | null;
  taskType: string;
  provider: string;
  operation: string | null;
  attempt: number | null;
  isRepair: boolean;
  inputTokens: number | null;
  outputTokens: number | null;
  inputHash: string | null;
  schemaMode: string | null;
  workloadClass: string | null;
  parameters: unknown;
  startedAt: Date | string | null;
};

const soakRowSql = `
select t.id::text as id, t.job_id::text as "jobId", t.task_type as "taskType", t.provider,
       m.operation, t.attempt, t.is_repair as "isRepair", t.input_tokens as "inputTokens",
       t.output_tokens as "outputTokens", t.input_hash as "inputHash", t.schema_mode as "schemaMode",
       t.workload_class as "workloadClass", t.parameters, t.started_at as "startedAt"
  from ai_task_runs t
  left join lateral (
    select operation from monitoring_operations
     where ai_task_run_id = t.id
       and started_at between t.started_at - interval '10 minutes' and coalesce(t.finished_at, t.started_at) + interval '10 minutes'
     order by started_at limit 1
  ) m on true`;

/** The `where` clauses the exports read soak rows by. */
export const soakRowWhere = {
  areasFirstCalls: "m.operation = $1 and coalesce(t.attempt, 0) = 0 and not t.is_repair",
  byId: "t.id = $1::uuid",
  byJob: "t.job_id = $1::uuid",
  graphFirstCalls:
    "m.operation = any($1::text[]) and coalesce(t.attempt, 0) = 0 and not t.is_repair and t.provider = 'local-mlx'",
  noteFirstCalls:
    "m.operation = 'atomic_note_generation' and coalesce(t.attempt, 0) = 0 and not t.is_repair and t.provider = 'local-mlx'"
} as const;

const soakRowsSql = (where: string) => `${soakRowSql} where ${where} order by t.started_at, t.id`;

/**
 * Every statement the exports send (the product repositories they call bring their own). Kept in one
 * place so a test prepares each against the migrated schema: the exports run once, in a short gap.
 */
export const exportSql = {
  soakRows: Object.fromEntries(
    Object.entries(soakRowWhere).map(([name, where]) => [name, soakRowsSql(where)])
  ) as Record<keyof typeof soakRowWhere, string>,
  preferences: "select value from settings where key = 'app.preferences'",
  idPrefix: (table: "source_items" | "jobs") =>
    `select id::text as id from ${table} where id::text like $1 limit 2`,
  sourceItem: "select id::text as id, title, language from source_items where id = $1",
  documents: `select id::text as id from documents where source_item_id = $1
        order by (metadata->>'supersededByDocumentId') is not null, created_at desc, id`,
  documentChunks: `select id::text as id, content, chunk_index as "chunkIndex" from chunks
          where document_id = $1 order by chunk_index`,
  sourceTree: `with recursive tree(id) as (
         select id from source_items where id = any($1::uuid[])
         union all
         select s.id from source_items s join tree t on s.parent_source_item_id = t.id
       ) select distinct id::text as id from tree order by id`,
  jobPayload: "select payload from jobs where id = $1",
  payloadSources: `select id::text as id from source_items where id = any($1::uuid[])
       union select source_item_id::text from documents where id = any($1::uuid[])`,
  sourcesWithChunks: "select distinct source_item_id::text as id from chunks order by id",
  judgeDecisions: `select key, source_root_id::text as "rootId", target_root_id::text as "candidateId", metadata
         from source_matching_decisions
        where metadata->>'promptVersion' = $1
        order by created_at, key`,
  judgeRunState: `select key, state from source_matching_runs
          where state->'completed' ? $1 or state->'pairs' ? $1
          order by updated_at desc limit 1`,
  noteSources: `select distinct created_from_source_item_id::text as id from atomic_notes
          where ai_task_run_id = any($1::uuid[]) order by id`,
  namingChangeSets: `select id::text as "changeSetId", job_id::text as "jobId", created_at as "createdAt"
         from topic_change_sets where origin = 'naming' order by created_at, id`,
  namingRenames: `select e.change_set_id::text as "changeSetId", e.seq, e.topic_id::text as "topicId", e.before
         from topic_structure_events e join topic_change_sets cs on cs.id = e.change_set_id
        where cs.origin = 'naming' and e.op = 'topic.rename' order by cs.created_at, e.seq`,
  topicParents: `select id::text as id, parent_id::text as "parentId" from topics where id = any($1::uuid[])`,
  persistedLoss: `select 'atomic_notes' as "table", n.id::text as id, v.field, v.text
         from atomic_notes n
        cross join lateral (values ('title', n.title), ('idea_statement', n.idea_statement), ('body_markdown', n.body_markdown)) v(field, text)
        where n.created_from_source_item_id = any($1::uuid[]) and v.text ~ $2
       union all
       select 'source_summaries', s.id::text, 'summary', s.summary
         from source_summaries s where s.source_item_id = any($1::uuid[]) and s.summary ~ $2
       union all
       select 'entities', e.id::text, v.field, v.text
         from entities e
        cross join lateral (values ('canonical_name', e.canonical_name), ('description', e.description)) v(field, text)
        where exists (select 1 from entity_mentions m where m.entity_id = e.id and m.source_item_id = any($1::uuid[]))
          and v.text ~ $2
       union all
       select 'entity_mentions', m.id::text, 'surface_text', m.surface_text
         from entity_mentions m where m.source_item_id = any($1::uuid[]) and m.surface_text ~ $2
       union all
       select 'entity_relations', r.id::text, 'predicate', r.predicate
         from entity_relations r where r.source_item_id = any($1::uuid[]) and r.predicate ~ $2`,
  ltChunks:
    "select content from chunks where source_item_id = any($1::uuid[]) and content like '%<%'"
} as const;

async function soakRows(
  pool: pg.Pool,
  where: keyof typeof soakRowWhere,
  params: unknown[] = []
): Promise<SoakDbRow[]> {
  return (await pool.query<SoakDbRow>(exportSql.soakRows[where], params)).rows;
}

/** First calls of a writer's operations on the local helper, by the sha256 of their input. */
export function rowsByInputHash(rows: readonly SoakDbRow[]): Map<string, SoakDbRow[]> {
  const byHash = new Map<string, SoakDbRow[]>();
  for (const row of rows) {
    if (!row.inputHash) continue;
    const list = byHash.get(row.inputHash) ?? [];
    list.push(row);
    byHash.set(row.inputHash, list);
  }
  return byHash;
}

function isoOf(value: Date | string | null): string | null {
  if (value === null) return null;
  return value instanceof Date ? value.toISOString() : String(value);
}

/** The soak row a request rebuilds, with whether the rebuilt input is byte-identical to its input. */
export function soakLink(row: SoakDbRow | null, inputSha256: string): SoakRow | null {
  if (!row) return null;
  return {
    rowId: row.id,
    jobId: row.jobId,
    operation: row.operation,
    attempt: row.attempt,
    isRepair: row.isRepair,
    inputTokens: row.inputTokens,
    outputTokens: row.outputTokens,
    inputHash: row.inputHash,
    inputHashMatch: row.inputHash === null ? null : row.inputHash === inputSha256,
    schemaMode: row.schemaMode,
    startedAt: isoOf(row.startedAt)
  };
}

const nine = findLocalModelCatalogEntry("mlx-qwen3.5-9b-4bit");

/**
 * The call's parameters: the soak row's own (its audit keeps the effective ones), else the 9B
 * catalog defaults under the task defaults the service adds, capped by the caller's allowance.
 */
export function requestParameters(
  row: SoakDbRow | null,
  taskType: string,
  operation: string,
  maxOutputTokens: number | null
): { parameters: Record<string, unknown>; parameterSource: "soak-row" | "catalog" } {
  const fromRow = row ? pickParameters(row.parameters) : {};
  if (Object.keys(fromRow).length > 0) return { parameters: fromRow, parameterSource: "soak-row" };
  const base = { ...(nine?.defaultParameters ?? {}) } as Parameters<
    typeof withAiTaskParameterDefaults
  >[1];
  const parameters: Record<string, unknown> = {
    ...withAiTaskParameterDefaults(taskType, base, true, { operation })
  };
  if (maxOutputTokens !== null) {
    const current = typeof parameters.maxTokens === "number" ? parameters.maxTokens : 16_384;
    parameters.maxTokens = Math.min(current, maxOutputTokens);
  }
  return { parameters, parameterSource: "catalog" };
}

/** Puts one request together: the composed input, its hash and the soak link. */
export function buildRequest(args: {
  kind: RequestFile["kind"];
  id: string;
  group: string;
  contract: RequestFile["contract"];
  taskType: string;
  operation: string;
  workloadClass: string | null;
  language: string;
  prompt: string;
  maxOutputTokens: number | null;
  row: SoakDbRow | null;
  builder: string;
  callInputs: Record<string, unknown>;
  notes?: string[];
}): RequestFile {
  const input = composeInput(args.prompt, args.language);
  const inputSha256 = sha256Hex(input);
  const { parameters, parameterSource } = requestParameters(
    args.row,
    args.taskType,
    args.operation,
    args.maxOutputTokens
  );
  return {
    version: 1,
    kind: args.kind,
    id: args.id,
    group: args.group,
    contract: args.contract,
    taskType: args.taskType,
    operation: args.operation,
    workloadClass: args.workloadClass,
    language: args.language,
    prompt: args.prompt,
    input,
    inputSha256,
    parameters,
    parameterSource,
    maxOutputTokens: args.maxOutputTokens,
    soak: soakLink(args.row, inputSha256),
    builder: args.builder,
    callInputs: args.callInputs,
    notes: args.notes ?? []
  };
}

const hashMatches = (requests: readonly RequestFile[]): number =>
  requests.filter((request) => request.soak?.inputHashMatch === true).length;

// --- shared reads --------------------------------------------------------------------------------

type SettingsRow = { value: unknown };

/** The library's content language, as the service reads it (`app.preferences`). */
async function contentLanguageOf(pool: pg.Pool, override: string | null): Promise<string> {
  if (override) return override;
  const row = (await pool.query<SettingsRow>(exportSql.preferences)).rows[0];
  const value = (row?.value ?? {}) as Record<string, unknown>;
  const language =
    typeof value.contentLanguage === "string"
      ? value.contentLanguage
      : typeof value.language === "string"
        ? value.language
        : null;
  if (!language)
    throw new Error("The clone's settings name no content language: pass --content-language.");
  return language;
}

type IdRow = { id: string };

/** Resolves an id prefix to one id of a table; throws when it names none or several. */
async function resolvePrefix(pool: pg.Pool, table: "source_items" | "jobs", prefix: string) {
  const rows = (await pool.query<IdRow>(exportSql.idPrefix(table), [`${prefix}%`])).rows;
  if (rows.length !== 1)
    throw new Error(
      `${table} prefix ${prefix} names ${rows.length === 0 ? "nothing" : "several rows"}.`
    );
  return rows[0]!.id;
}

type SourceRow = { id: string; title: string; language: string };
type DocumentRow = { id: string };
type ChunkRow = { id: string; content: string; chunkIndex: number };

export interface SourceDocument {
  source: SourceRow;
  documentId: string;
  chunks: ChunkRow[];
}

/** A source item's documents, the current one first, each with its chunks in order (`listByDocument`). */
async function sourceDocuments(pool: pg.Pool, sourceItemId: string): Promise<SourceDocument[]> {
  const source = (await pool.query<SourceRow>(exportSql.sourceItem, [sourceItemId])).rows[0];
  if (!source) return [];
  const documents = (await pool.query<DocumentRow>(exportSql.documents, [sourceItemId])).rows;
  const output: SourceDocument[] = [];
  for (const document of documents) {
    const chunks = (await pool.query<ChunkRow>(exportSql.documentChunks, [document.id])).rows;
    if (chunks.length > 0) output.push({ source, documentId: document.id, chunks });
  }
  return output;
}

/** Every source item under these roots (the roots included), in a stable order. */
async function treeOf(pool: pg.Pool, roots: readonly string[]): Promise<string[]> {
  return (await pool.query<IdRow>(exportSql.sourceTree, [roots])).rows.map((row) => row.id);
}

/** Source items and documents a job's payload names (any uuid in it), as candidate sources. */
async function payloadSources(pool: pg.Pool, jobId: string | null): Promise<string[]> {
  if (!jobId) return [];
  const payload = (await pool.query<{ payload: unknown }>(exportSql.jobPayload, [jobId])).rows[0]
    ?.payload;
  const ids = uuidsIn(payload);
  if (ids.length === 0) return [];
  return (await pool.query<IdRow>(exportSql.payloadSources, [ids])).rows.map((row) => row.id);
}

/** Every source item with at least one chunk, in id order (the seeded draws shuffle this list). */
async function sourcesWithChunks(pool: pg.Pool): Promise<string[]> {
  return (await pool.query<IdRow>(exportSql.sourcesWithChunks)).rows.map((row) => row.id);
}

// --- areas ---------------------------------------------------------------------------------------

/** The Areas job's first-turn prompt for a tree state (the steps of `TopicAreasService.prepare`). */
async function areasPrompt(
  pool: pg.Pool,
  cache: NonNullable<Awaited<ReturnType<typeof loadTopicTreeCache>>>,
  contentLanguage: string
): Promise<{ input: AreaGroupingInput; prompt: string; sourceItemIds: string[] }> {
  const { state, config } = cache;
  const input = areaGroupingInput(state);
  const central = new Map(
    input.units.map((unit) => [
      unit.topicId,
      centralItems(state, cache.vectors, unit.topicId, config.areas.centralTitles)
    ])
  );
  const keys = [...new Set([...central.values()].flatMap((items) => items.map((i) => i.key)))];
  const texts = await createTopicNamingRepository(pool).memberTexts(
    keys.flatMap((key) => {
      const parsed = parseItemKey(key);
      return parsed ? [parsed] : [];
    })
  );
  const sources = new Set<string>();
  const sourceOf = (key: ItemKey): string | null => {
    const entry = state.items.get(key);
    const root = entry?.kind === "source" ? key : (entry?.rootSource ?? null);
    return root ? (parseItemKey(root)?.id ?? null) : null;
  };
  const topics = input.units.map((unit) => ({
    alias: unit.alias,
    titles: (central.get(unit.topicId) ?? []).flatMap((item) => {
      const text = texts.get(item.key);
      if (!text) return [];
      const source = sourceOf(item.key);
      if (source) sources.add(source);
      return [clipIdea(text.title, topicAreasLimits.memberTitleMaxChars)];
    })
  }));
  const prompt = buildTopicAreasPrompt({
    contentLanguage,
    areas: { target: config.areas.target, min: config.areas.min, max: config.areas.max },
    pinned: input.fixed.flatMap((area) =>
      area.title === null
        ? []
        : [{ alias: area.alias, title: area.title, description: area.description }]
    ),
    topics
  });
  return { input, prompt, sourceItemIds: [...sources].sort() };
}

/** Area vectors as JSON (topic id, member count, linear sum). */
function vectorsJson(vectors: ReturnType<typeof areaRepairVectors>) {
  return [...vectors].map(([topicId, vector]) => ({ topicId, n: vector.n, ls: [...vector.ls] }));
}

async function exportAreas(pool: pg.Pool, options: ExportOptions, directory: string) {
  const language = await contentLanguageOf(pool, options.contentLanguage);
  const treeId = await createTopicTreeLoadRepository(pool).activeTreeId();
  if (!treeId) throw new Error("The clone has no active topic tree.");
  const cache = await loadTopicTreeCache(pool, treeId, console);
  if (!cache) throw new Error(`The topic tree ${treeId} could not be loaded.`);
  // The last Areas first call of the soak: I1's prompt is compared with its input, never assumed.
  const last = (await soakRows(pool, "areasFirstCalls", [topicAreasOperation])).at(-1) ?? null;
  const facts: string[] = [];
  const requests: RequestFile[] = [];
  const variants: Array<{ id: "I1" | "I2"; protect: number }> = [
    { id: "I1", protect: 0 },
    { id: "I2", protect: 2 }
  ];
  for (const variant of variants) {
    if (variant.protect > 0) {
      // In memory only: the first level-1 topics (content-anchor order) become pinned Areas.
      for (const areaId of areaGroupingInput(cache.state).areas.slice(0, variant.protect)) {
        const node = cache.state.topics.get(areaId);
        if (node) node.management = "pinned";
      }
    }
    const { input, prompt, sourceItemIds } = await areasPrompt(pool, cache, language);
    const units = input.units.length;
    const maxOutputTokens = Math.min(
      topicAreasLimits.outputTokensMax,
      topicAreasLimits.outputTokensBase + topicAreasLimits.outputTokensPerTopic * units
    );
    const vectorsFile = `${variant.id.toLowerCase()}.vectors.json`;
    await writeJson(
      join(directory, vectorsFile),
      vectorsJson(areaRepairVectors(cache.state, input))
    );
    const request = buildRequest({
      kind: "areas",
      id: variant.id.toLowerCase(),
      group: variant.id === "I1" ? "clone-tree" : "clone-tree-fixed-2",
      contract: "topic_areas",
      taskType: "structured-output",
      operation: topicAreasOperation,
      workloadClass: "write-fast",
      language,
      prompt,
      maxOutputTokens,
      row: variant.id === "I1" ? last : null,
      builder: "head",
      callInputs: {
        units,
        fixed: input.fixed.length,
        input,
        signature: areaGroupingSignature(input),
        config: cache.config,
        vectorsFile,
        sourceItemIds
      },
      notes:
        variant.id === "I1"
          ? [
              "The tree at soak end; soak links the last Areas first call, matched by input hash only."
            ]
          : [`I1 with its first ${variant.protect} level-1 topics pinned in memory (no write).`]
    });
    requests.push(request);
    console.info(
      `[export] areas ${variant.id}: ${units} units, ${input.fixed.length} fixed, ` +
        `${prompt.length} prompt characters, soak input match ${String(request.soak?.inputHashMatch ?? "n/a")}`
    );
    console.info(prompt);
  }
  facts.push(
    `I1 ${String(requests[0]?.callInputs.units)} units / I2 ${String(requests[1]?.callInputs.units)} units, ` +
      `${String(requests[1]?.callInputs.fixed)} fixed; I1 vs the last soak Areas call (${last?.id ?? "none"}, ` +
      `${String(last?.inputTokens ?? "?")} input tokens): input ${requests[0]?.soak?.inputHashMatch ? "identical" : "differs"}.`
  );
  await writeRequestFiles(directory, requests);
  return { requests, excluded: {}, facts };
}

// --- judge ---------------------------------------------------------------------------------------

/** The prompt identities a judge mode's decisions are keyed with (`sourceDecisionPromptIds`). */
const judgePromptIds = {
  perRoot: [
    "sources.decide",
    "sources.decide.repair",
    "sources.validation.default",
    "sources.validation.same_root"
  ],
  perPair: [
    "sources.decide.pair",
    "sources.decide.repair",
    "sources.validation.pair",
    "sources.validation.same_root"
  ]
} as const;

type JudgeRoute = NonNullable<
  Awaited<ReturnType<ReturnType<typeof createAiConfigRepository>["getDefaultTask"]>>
>;

function judgeHash(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

/**
 * The judge's identity exactly as `matchSources` builds it (`judgeIdentity`, D27): the same members
 * in the same order, since the hash is over their JSON. A difference shows as an exclusion.
 */
export function judgeConfigurationHash(
  route: Pick<
    JudgeRoute,
    | "providerConfigId"
    | "modelId"
    | "runtime"
    | "baseUrl"
    | "provider"
    | "repository"
    | "quantization"
    | "localModelId"
    | "revision"
    | "parameters"
    | "modelDefaultParameters"
  >,
  settings: SourceRelationSettings,
  contentLanguage: string,
  judge: RelationsConfig["sourceJudge"]
): string {
  const mode = judge.mode;
  const taskDefaults = aiTaskBehaviorDefaults(
    "reranking",
    Boolean(route.localModelId),
    sourceMatchingOperation
  );
  const prompts = changedPromptIdentity(judgePromptIds[mode]);
  return judgeHash({
    version: sourceJudgePromptVersions[mode],
    ...(Object.keys(taskDefaults).length ? { taskDefaults } : {}),
    ...(prompts ? { prompts } : {}),
    language: contentLanguage,
    request: sourceJudgeRequestSettings(settings, judge),
    provider: route.providerConfigId,
    model: route.modelId,
    runtime: route.runtime,
    endpoint: route.baseUrl,
    providerKind: route.provider,
    repository: route.repository,
    quantization: route.quantization,
    localModel: route.localModelId,
    revision: route.revision,
    parameters: route.parameters,
    defaults: route.modelDefaultParameters
  });
}

/** A pair's decision key as `matchSources` computes it (a run that was not a regeneration). */
export function judgePairKey(input: {
  root: string;
  candidate: string;
  configuration: string;
  fingerprints: Record<string, string>;
  noteFingerprints: readonly string[];
}): string {
  const roots = [input.root, input.candidate].sort();
  return judgeHash({
    roots,
    configuration: input.configuration,
    inputs: roots.map((id) => input.fingerprints[id] ?? ""),
    notes: [...input.noteFingerprints].toSorted(),
    regeneration: null
  });
}

type DecisionRow = {
  key: string;
  rootId: string;
  candidateId: string;
  metadata: Record<string, unknown>;
};
type RunStateRow = { key: string; state: Record<string, unknown> };

async function exportJudge(pool: pg.Pool, options: ExportOptions, directory: string) {
  const language = await contentLanguageOf(pool, options.contentLanguage);
  const repository = createSourceRelationRepository(pool);
  const judge: RelationsConfig["sourceJudge"] = {
    ...defaultRelationsConfig.sourceJudge,
    mode: "perPair"
  };
  const route = await createAiConfigRepository(pool).getDefaultTask(
    "reranking",
    undefined,
    aiRouteKeys("reranking", { operation: sourceMatchingOperation, workloadClass: "decide" })
  );
  const decisions = (
    await pool.query<DecisionRow>(exportSql.judgeDecisions, [sourceJudgePromptVersions.perPair])
  ).rows;
  const excluded: Record<string, number> = {};
  const exclude = (reason: string) => (excluded[reason] = (excluded[reason] ?? 0) + 1);
  const requests: RequestFile[] = [];
  for (const decision of decisions) {
    const metadata = decision.metadata;
    if (metadata.runtime !== "local") {
      exclude("not_local");
      continue;
    }
    if (!route) {
      exclude("no_route");
      continue;
    }
    const runState = (await pool.query<RunStateRow>(exportSql.judgeRunState, [decision.key]))
      .rows[0];
    if (!runState) {
      exclude("no_run_state");
      continue;
    }
    const parsedSettings = SourceRelationSettingsSchema.safeParse(runState.state.settings);
    if (!parsedSettings.success) {
      exclude("settings_unreadable");
      continue;
    }
    const settings = parsedSettings.data;
    const configuration = judgeConfigurationHash(route, settings, language, judge);
    if (configuration !== metadata.configuration) {
      exclude("configuration_differs");
      continue;
    }
    const root = decision.rootId;
    const candidate = decision.candidateId;
    const fingerprints: Record<string, string> = {};
    for (const id of [root, candidate]) fingerprints[id] = await repository.fingerprint(id);
    const key = judgePairKey({
      root,
      candidate,
      configuration,
      fingerprints,
      noteFingerprints: await repository.pairNoteFingerprints(root, candidate)
    });
    if (key !== decision.key) {
      exclude("key_differs");
      continue;
    }
    const notes = await repository.pairNotes(root, candidate, judge.noteRelationsPerPair);
    const context = await sourcePairContext(repository, root, candidate, notes, settings, judge);
    if (!context) {
      exclude("no_evidence");
      continue;
    }
    const request = sourceBatchRequest(root, [{ candidate, context }]);
    const allowance = sourceDecisionAllowance(settings);
    const prompt = joinPrompts(sourceJudgePrompt(judge.mode, request, allowance, settings), "");
    const runIds = Array.isArray(metadata.aiTaskRunIds)
      ? metadata.aiTaskRunIds.filter((id): id is string => typeof id === "string")
      : [];
    const first = runIds[0] ? ((await soakRows(pool, "byId", [runIds[0]]))[0] ?? null) : null;
    const { sources, roots } = aliasOrder(request.chunks);
    requests.push(
      buildRequest({
        kind: "judge",
        id: requestId("judge", decision.key.slice(0, 16)),
        group: "soak-decision",
        contract: "source_judge",
        taskType: "reranking",
        operation: sourceMatchingOperation,
        workloadClass: "decide",
        language,
        prompt,
        maxOutputTokens: sourceDecisionMaxOutputTokens(settings, allowance),
        row: first,
        builder: "head",
        callInputs: {
          mode: judge.mode,
          decisionKey: decision.key,
          root,
          candidate,
          sourceAliases: sources.map((_, index) => `s${index + 1}`),
          rootAliases: roots.map((_, index) => `w${index + 1}`),
          chunkAliases: request.chunks.map((_, index) => `c${index + 1}`),
          allowance,
          firstCallAttempt: first?.attempt ?? null,
          stored: {
            items: metadata.items ?? null,
            invalidItems: metadata.invalidItems ?? null,
            proposals: metadata.proposals ?? null,
            persistedCount: metadata.persistedCount ?? null,
            calls: runIds.length
          }
        },
        notes:
          first && (first.attempt ?? 0) > 0
            ? [
                "The first stored call is a repair (a resumed pair): the rebuilt prompt has no repair suffix."
              ]
            : []
      })
    );
  }
  await writeRequestFiles(directory, requests);
  const facts = [
    `${decisions.length} v5 decisions read; ${requests.length} kept; judge route ${route ? `${route.modelId} (${route.runtime})` : "none"}.`,
    "The rebuilt prompt reads today's library: a relation persisted after the decision drops its cited note relations from the prompt, which the input-hash match shows."
  ];
  return { requests, excluded, facts };
}

// --- graph and notes -----------------------------------------------------------------------------

type GraphInputKind = "atomic_notes" | "source_chunks";

/** The graph generation entry point of a builder module (today's or the soak's), typed loosely. */
type GraphBuilder = (
  source: { title: string; language: string },
  notes: ReadonlyArray<KnowledgeGraphAtomicNoteInput>,
  run: KnowledgeAiRunner,
  maxInputCharacters: number,
  options: {
    inputKind: GraphInputKind;
    checkpointNamespace: string;
    chunkPositions: ReadonlyMap<string, number>;
    contentLanguage: string;
    batchLimits: { maxEntities: number; maxRelations: number };
    extractionLimits: { maxEntities: number; maxRelations: number };
  }
) => Promise<unknown>;

export interface LoadedGraphBuilder {
  build: GraphBuilder;
  /** `head`, or the module path (recorded in each request's `builder`). */
  name: string;
}

export async function loadGraphBuilder(path: string | null): Promise<LoadedGraphBuilder> {
  if (path === null)
    return {
      build: generateKnowledgeGraphFromAtomicNotes as unknown as GraphBuilder,
      name: "head"
    };
  const module = (await import(pathToFileURL(path).href)) as {
    generateKnowledgeGraphFromAtomicNotes?: unknown;
  };
  if (typeof module.generateKnowledgeGraphFromAtomicNotes !== "function")
    throw new Error(`${path} exports no generateKnowledgeGraphFromAtomicNotes.`);
  return { build: module.generateKnowledgeGraphFromAtomicNotes as GraphBuilder, name: path };
}

/** The graph inputs of a source's chunks, as the knowledge service builds them (`source_chunks`). */
export function graphInputsFromChunks(
  source: { title: string },
  chunks: ReadonlyArray<{ id: string; content: string }>
): KnowledgeGraphAtomicNoteInput[] {
  return chunks.map((chunk, index) => ({
    id: chunk.id,
    title: `${source.title} — excerpt ${index + 1}`,
    ideaStatement: "",
    bodyMarkdown: chunk.content,
    evidenceChunkIds: [chunk.id]
  }));
}

export interface CapturedGraphBatch {
  inputKind: GraphInputKind;
  operation: string;
  batchIndex: number;
  prompt: string;
}

/** The empty graph every captured call answers: valid, so no repair, and no cap is spent. */
const emptyGraphAnswer = JSON.stringify({ entities: [], relations: [] });

/**
 * Every first prompt the builder sends for these inputs, captured by a runner that answers each call
 * with an empty graph (no model). A batch's caps are the builder's own for a source whose earlier
 * batches extracted nothing: the soak's 12/12 unless its source budget had run low, which the input
 * hash then shows.
 */
export async function captureGraphBatches(
  builder: LoadedGraphBuilder,
  source: { title: string; language: string },
  inputs: ReadonlyArray<KnowledgeGraphAtomicNoteInput>,
  inputKind: GraphInputKind,
  chunkPositions: ReadonlyMap<string, number>,
  contentLanguage: string
): Promise<CapturedGraphBatch[]> {
  const captured: CapturedGraphBatch[] = [];
  const run: KnowledgeAiRunner = async (prompt, context) => {
    if (context.attempt === 0)
      captured.push({
        inputKind,
        operation: context.operation,
        batchIndex: context.batchIndex,
        prompt
      });
    return {
      output: emptyGraphAnswer,
      providerId: "capture",
      modelId: "capture",
      runtime: "local",
      profileId: "capture",
      aiTaskRunId: "capture",
      outputLanguage: contentLanguage
    };
  };
  const batching = defaultKnowledgeGraphBatching.local;
  await builder.build(source, inputs, run, batching.maxInputCharacters, {
    inputKind,
    checkpointNamespace: inputKind === "atomic_notes" ? "atomic_notes" : "source",
    chunkPositions,
    contentLanguage,
    batchLimits: { maxEntities: batching.maxEntities, maxRelations: batching.maxRelations },
    extractionLimits: { maxEntities: 250, maxRelations: 500 }
  });
  return captured.toSorted((a, b) => a.batchIndex - b.batchIndex);
}

/** Every graph batch of one source document (chunks, then its notes when it has any). */
async function graphBatchesOf(
  pool: pg.Pool,
  builder: LoadedGraphBuilder,
  document: SourceDocument,
  language: string,
  includeNotes: boolean
): Promise<CapturedGraphBatch[]> {
  const positions = new Map(document.chunks.map((chunk) => [chunk.id, chunk.chunkIndex]));
  const batches = await captureGraphBatches(
    builder,
    document.source,
    graphInputsFromChunks(document.source, document.chunks),
    "source_chunks",
    positions,
    language
  );
  if (includeNotes) {
    const notes = await createAtomicNoteRepository(pool).listGraphInputsBySourceItem(
      document.source.id
    );
    if (notes.length > 0)
      batches.push(
        ...(await captureGraphBatches(
          builder,
          document.source,
          notes,
          "atomic_notes",
          positions,
          language
        ))
      );
  }
  return batches;
}

const graphOperations = ["graph_source_chunks", "graph_atomic_notes", "graph_catalog_metadata"];

function graphRequest(
  batch: CapturedGraphBatch,
  document: SourceDocument,
  group: string,
  row: SoakDbRow | null,
  language: string,
  builder: LoadedGraphBuilder,
  notes: string[] = []
): RequestFile {
  return buildRequest({
    kind: "graph",
    id: requestId(group, document.source.id.slice(0, 8), batch.inputKind, `b${batch.batchIndex}`),
    group,
    contract: "knowledge_graph",
    taskType: "knowledge-graph-generation",
    operation: batch.operation,
    workloadClass: "write-quality",
    language,
    prompt: batch.prompt,
    maxOutputTokens: null,
    row,
    builder: builder.name,
    callInputs: {
      sourceItemId: document.source.id,
      documentId: document.documentId,
      inputKind: batch.inputKind,
      batchIndex: batch.batchIndex,
      hasLessThan: batch.prompt.includes("<")
    },
    notes
  });
}

/** The first soak row that has this input hash, preferring one of the given job. */
function rowFor(
  byHash: ReadonlyMap<string, SoakDbRow[]>,
  inputSha256: string,
  jobId: string | null = null
): SoakDbRow | null {
  const rows = byHash.get(inputSha256) ?? [];
  return rows.find((row) => jobId !== null && row.jobId === jobId) ?? rows[0] ?? null;
}

const shaOf = (prompt: string, language: string) => sha256Hex(composeInput(prompt, language));

/**
 * The batch a soak graph row sent, looked for among the graph batches of the sources its job names:
 * the batch whose input hashes to the row's (exact), else batch 1 of the first source's chunks.
 */
async function graphBatchOfRow(
  pool: pg.Pool,
  builder: LoadedGraphBuilder,
  row: SoakDbRow,
  language: string
): Promise<{ batch: CapturedGraphBatch; document: SourceDocument; exact: boolean } | null> {
  let fallback: { batch: CapturedGraphBatch; document: SourceDocument; exact: boolean } | null =
    null;
  for (const sourceId of await payloadSources(pool, row.jobId)) {
    for (const document of await sourceDocuments(pool, sourceId)) {
      const batches = await graphBatchesOf(pool, builder, document, language, true);
      const match = batches.find((batch) => shaOf(batch.prompt, language) === row.inputHash);
      if (match) return { batch: match, document, exact: true };
      const second = batches.find(
        (batch) => batch.inputKind === "source_chunks" && batch.batchIndex === 1
      );
      if (second) fallback ??= { batch: second, document, exact: false };
    }
  }
  return fallback;
}

async function exportGraph(pool: pg.Pool, options: ExportOptions, directory: string) {
  const language = await contentLanguageOf(pool, options.contentLanguage);
  const builder = await loadGraphBuilder(options.legacyGraph);
  const firstCalls = await soakRows(pool, "graphFirstCalls", [graphOperations]);
  const byHash = rowsByInputHash(firstCalls);
  const excluded: Record<string, number> = {};
  const facts: string[] = [`Builder: ${builder.name}.`];
  const requests: RequestFile[] = [];
  const taken = new Set<string>();
  const add = (request: RequestFile) => {
    if (taken.has(request.inputSha256)) return;
    taken.add(request.inputSha256);
    requests.push(request);
  };

  // (1) The second graph call of the job whose graph failed (zero-based batch 1).
  const jobRows = firstCalls.filter((row) => row.jobId?.startsWith(options.graphJob));
  const target = jobRows[1] ?? null;
  if (!target) {
    excluded.graph_job_row_missing = 1;
    facts.push(
      `Job ${options.graphJob}: ${jobRows.length} graph first call(s) in the clone, no second one.`
    );
  } else {
    if (!target.id.startsWith(options.graphRow))
      facts.push(
        `Job ${options.graphJob}'s second graph call is ${target.id}, not ${options.graphRow}.`
      );
    const found = await graphBatchOfRow(pool, builder, target, language);
    if (found)
      add(
        graphRequest(
          found.batch,
          found.document,
          "failed-job",
          target,
          language,
          builder,
          found.exact
            ? []
            : ["No rebuilt batch hashes to the soak row: batch 1 of the source's chunks."]
        )
      );
    else excluded.graph_job_source_missing = 1;
    facts.push(
      `Job ${options.graphJob} batch 1 (${target.id}, ${String(target.inputTokens)} input tokens): ` +
        `${found?.exact ? "rebuilt byte-identical" : found ? "not rebuilt exactly (indicative)" : "no source found"}.`
    );
  }

  // (2) Every graph batch of the sources whose text holds "<" (the current document of each item).
  const ltRoots: string[] = [];
  for (const prefix of options.ltSources)
    ltRoots.push(await resolvePrefix(pool, "source_items", prefix));
  const ltTree = await treeOf(pool, ltRoots);
  for (const sourceId of ltTree) {
    const document = (await sourceDocuments(pool, sourceId))[0];
    if (!document) continue;
    for (const batch of await graphBatchesOf(pool, builder, document, language, true))
      add(
        graphRequest(
          batch,
          document,
          "lt-source",
          rowFor(byHash, shaOf(batch.prompt, language)),
          language,
          builder
        )
      );
  }

  // (3) Controls: seeded sources with no "<" and NFC chunks; batch 0, a soak-matched one first.
  const exclude = new Set(ltTree);
  const matched: RequestFile[] = [];
  const unmatched: RequestFile[] = [];
  let scanned = 0;
  for (const sourceId of seededShuffle(await sourcesWithChunks(pool), options.seed)) {
    if (matched.length >= options.controls || scanned >= 400) break;
    if (exclude.has(sourceId)) continue;
    scanned += 1;
    const document = (await sourceDocuments(pool, sourceId))[0];
    if (!document) continue;
    if (
      document.chunks.some(
        (chunk) => chunk.content.includes("<") || chunk.content !== chunk.content.normalize("NFC")
      )
    )
      continue;
    const batch = (await graphBatchesOf(pool, builder, document, language, false))[0];
    if (!batch) continue;
    const row = rowFor(byHash, shaOf(batch.prompt, language));
    const request = graphRequest(batch, document, "control", row, language, builder);
    if (row) matched.push(request);
    else unmatched.push(request);
  }
  const controls = [...matched, ...unmatched].slice(0, options.controls);
  for (const request of controls) add(request);
  facts.push(
    `Controls: ${controls.length} (${Math.min(matched.length, options.controls)} matched to a soak call) from ${scanned} sources scanned, seed ${options.seed}.`
  );
  await writeRequestFiles(directory, requests);
  return { requests, excluded, facts };
}

function noteRequest(
  document: SourceDocument,
  group: string,
  row: SoakDbRow | null,
  language: string,
  notes: string[] = []
): RequestFile {
  const prompt = buildAtomicNoteGenerationPrompt(
    { title: document.source.title, language: document.source.language },
    document.chunks.map((chunk) => ({ id: chunk.id, content: chunk.content }))
  );
  return buildRequest({
    kind: "notes",
    id: requestId(group, document.source.id.slice(0, 8), document.documentId.slice(0, 8)),
    group,
    contract: "atomic_notes",
    taskType: "atomic-note-generation",
    operation: "atomic_note_generation",
    workloadClass: "write-quality",
    language,
    prompt,
    maxOutputTokens: null,
    row,
    builder: "head",
    callInputs: {
      sourceItemId: document.source.id,
      documentId: document.documentId,
      chunkIds: document.chunks.map((chunk) => chunk.id),
      chunks: document.chunks.length,
      hasLessThan: document.chunks.some((chunk) => chunk.content.includes("<"))
    },
    notes
  });
}

const noteShaOf = (document: SourceDocument, language: string) =>
  shaOf(
    buildAtomicNoteGenerationPrompt(
      { title: document.source.title, language: document.source.language },
      document.chunks.map((chunk) => ({ id: chunk.id, content: chunk.content }))
    ),
    language
  );

type NoteSourceRow = { id: string };

async function exportNotes(pool: pg.Pool, options: ExportOptions, directory: string) {
  const language = await contentLanguageOf(pool, options.contentLanguage);
  const firstCalls = await soakRows(pool, "noteFirstCalls");
  const byHash = rowsByInputHash(firstCalls);
  const excluded: Record<string, number> = {};
  const facts: string[] = [];
  const requests: RequestFile[] = [];
  const taken = new Set<string>();
  const add = (request: RequestFile) => {
    if (taken.has(request.inputSha256)) return;
    taken.add(request.inputSha256);
    requests.push(request);
  };

  // (1) The first note call of each named job, matched by input hash among its candidate sources.
  for (const prefix of options.noteJobs) {
    const row = firstCalls.find((candidate) => candidate.jobId?.startsWith(prefix)) ?? null;
    if (!row) {
      excluded.note_job_row_missing = (excluded.note_job_row_missing ?? 0) + 1;
      facts.push(`Job ${prefix}: no note first call in the clone.`);
      continue;
    }
    const jobRunIds = (await soakRows(pool, "byJob", [row.jobId])).map((r) => r.id);
    const fromNotes = (
      await pool.query<NoteSourceRow>(exportSql.noteSources, [jobRunIds])
    ).rows.map((r) => r.id);
    const candidates = [...new Set([...fromNotes, ...(await payloadSources(pool, row.jobId))])];
    let chosen: SourceDocument | null = null;
    let exact = false;
    for (const sourceId of candidates) {
      for (const document of await sourceDocuments(pool, sourceId)) {
        chosen ??= document;
        if (noteShaOf(document, language) === row.inputHash) {
          chosen = document;
          exact = true;
          break;
        }
      }
      if (exact) break;
    }
    if (!chosen) {
      excluded.note_job_source_missing = (excluded.note_job_source_missing ?? 0) + 1;
      facts.push(`Job ${prefix}: no candidate source with chunks.`);
      continue;
    }
    add(
      noteRequest(
        chosen,
        "soak-job",
        row,
        language,
        exact
          ? []
          : ["No candidate document hashes to the soak row: the first candidate (indicative)."]
      )
    );
    facts.push(
      `Job ${prefix} (${row.id}, ${String(row.inputTokens)}/${String(row.outputTokens)} tokens): ${exact ? "exact" : "indicative"}.`
    );
  }

  // (2) Every note batch of the sources whose text holds "<" (the current document of each item).
  const ltRoots: string[] = [];
  for (const prefix of options.ltSources)
    ltRoots.push(await resolvePrefix(pool, "source_items", prefix));
  const ltTree = await treeOf(pool, ltRoots);
  for (const sourceId of ltTree) {
    const document = (await sourceDocuments(pool, sourceId))[0];
    if (document)
      add(
        noteRequest(document, "lt-source", rowFor(byHash, noteShaOf(document, language)), language)
      );
  }

  // (3) Seeded note batches, those matched to a soak call first.
  const exclude = new Set(ltTree);
  const matched: RequestFile[] = [];
  const unmatched: RequestFile[] = [];
  let scanned = 0;
  for (const sourceId of seededShuffle(await sourcesWithChunks(pool), options.seed + 1)) {
    if (matched.length >= options.randomNotes || scanned >= 400) break;
    if (exclude.has(sourceId)) continue;
    scanned += 1;
    const document = (await sourceDocuments(pool, sourceId))[0];
    if (!document) continue;
    const request = noteRequest(
      document,
      "random",
      rowFor(byHash, noteShaOf(document, language)),
      language
    );
    if (taken.has(request.inputSha256)) continue;
    if (request.soak) matched.push(request);
    else unmatched.push(request);
  }
  const random = [...matched, ...unmatched].slice(0, options.randomNotes);
  for (const request of random) add(request);
  facts.push(
    `Random: ${random.length} (${Math.min(matched.length, options.randomNotes)} matched to a soak call) from ${scanned} sources scanned, seed ${options.seed + 1}.`
  );
  await writeRequestFiles(directory, requests);
  return { requests, excluded, facts };
}

// --- naming exposure -----------------------------------------------------------------------------

export type NamingChangeSet = {
  changeSetId: string;
  jobId: string | null;
  createdAt: Date | string;
};
export type NamingRename = {
  changeSetId: string;
  seq: number;
  topicId: string | null;
  before: unknown;
};

export interface NamingExposureJob {
  jobId: string;
  changeSets: number;
  renamed: number;
  /** Children renamed in the job whose parent the job also renamed. */
  parentInJob: number;
  /** Of those, the parent renamed after the child (the child's call saw the parent held). */
  parentLater: number;
  /** Of those, the parent already had a name before the job (`parentHeldTitle`, R5's N2-parent). */
  heldParent: number;
  /** Child and parent ids of the held-parent cases (ids only, no titles). */
  cases: Array<{ child: string; parent: string }>;
}

/**
 * Whether a rename's `before` payload (`TopicRenamePayloadSchema`) is a name the product holds: a
 * title with `nameState: "named"`. A provisional title (a TF-IDF draft, a merged topic's old name)
 * is never shown nor held (`parentHeldTitle` in topic-naming.ts).
 */
const heldName = (payload: unknown): boolean => {
  if (typeof payload !== "object" || payload === null) return false;
  const { title, nameState } = payload as Record<string, unknown>;
  return nameState === "named" && typeof title === "string" && title.length > 0;
};

/**
 * Per naming job, the children named in the same job as their parent (R5's exposure, information
 * only): a child's call shows its parent as held (`parent: null`) when the parent is named later in
 * the same job and already had a name (`nameState: "named"`). Parents are read from the tree at soak
 * end.
 */
export function namingExposure(
  changeSets: readonly NamingChangeSet[],
  renames: readonly NamingRename[],
  parents: ReadonlyMap<string, string | null>
): NamingExposureJob[] {
  const jobOf = new Map(
    changeSets.map((set) => [set.changeSetId, set.jobId ?? `change-set:${set.changeSetId}`])
  );
  const created = new Map(
    changeSets.map((set) => [set.changeSetId, new Date(set.createdAt).getTime()])
  );
  const byJob = new Map<string, NamingRename[]>();
  for (const rename of renames) {
    const job = jobOf.get(rename.changeSetId);
    if (!job || !rename.topicId) continue;
    const list = byJob.get(job) ?? [];
    list.push(rename);
    byJob.set(job, list);
  }
  const output: NamingExposureJob[] = [];
  for (const [jobId, list] of byJob) {
    const ordered = list.toSorted(
      (a, b) =>
        (created.get(a.changeSetId) ?? 0) - (created.get(b.changeSetId) ?? 0) ||
        a.changeSetId.localeCompare(b.changeSetId) ||
        a.seq - b.seq
    );
    const firstAt = new Map<string, { index: number; before: unknown }>();
    ordered.forEach((rename, index) => {
      if (!firstAt.has(rename.topicId!))
        firstAt.set(rename.topicId!, { index, before: rename.before });
    });
    const job: NamingExposureJob = {
      jobId,
      changeSets: new Set(ordered.map((rename) => rename.changeSetId)).size,
      renamed: firstAt.size,
      parentInJob: 0,
      parentLater: 0,
      heldParent: 0,
      cases: []
    };
    for (const [child, at] of firstAt) {
      const parent = parents.get(child) ?? null;
      const parentAt = parent ? firstAt.get(parent) : undefined;
      if (!parent || !parentAt) continue;
      job.parentInJob += 1;
      if (parentAt.index <= at.index) continue;
      job.parentLater += 1;
      if (heldName(parentAt.before)) {
        job.heldParent += 1;
        job.cases.push({ child, parent });
      }
    }
    output.push(job);
  }
  return output.toSorted((a, b) => a.jobId.localeCompare(b.jobId));
}

type TopicParentRow = { id: string; parentId: string | null };

async function exportNamingExposure(pool: pg.Pool, _options: ExportOptions, directory: string) {
  const changeSets = (await pool.query<NamingChangeSet>(exportSql.namingChangeSets)).rows;
  const renames = (await pool.query<NamingRename>(exportSql.namingRenames)).rows;
  const topicIds = [
    ...new Set(renames.flatMap((rename) => (rename.topicId ? [rename.topicId] : [])))
  ];
  const parents = new Map(
    (await pool.query<TopicParentRow>(exportSql.topicParents, [topicIds])).rows.map(
      (row) => [row.id, row.parentId] as const
    )
  );
  const jobs = namingExposure(changeSets, renames, parents);
  const totals = {
    jobs: jobs.length,
    renamed: jobs.reduce((sum, job) => sum + job.renamed, 0),
    parentInJob: jobs.reduce((sum, job) => sum + job.parentInJob, 0),
    parentLater: jobs.reduce((sum, job) => sum + job.parentLater, 0),
    heldParent: jobs.reduce((sum, job) => sum + job.heldParent, 0),
    jobsWithHeldParent: jobs.filter((job) => job.heldParent > 0).length
  };
  await writeJson(join(directory, "exposure.json"), { totals, jobs });
  const facts = [
    `${totals.jobs} naming jobs, ${totals.renamed} topics renamed; children named with their parent in the job ${totals.parentInJob}, ` +
      `parent named later ${totals.parentLater}, of which the parent already named ${totals.heldParent} (in ${totals.jobsWithHeldParent} jobs).`,
    "Parents are the tree's at soak end (a later move is not traced)."
  ];
  return { requests: [] as RequestFile[], excluded: {}, facts };
}

// --- persisted loss ------------------------------------------------------------------------------

export type StoredText = { table: string; id: string; field: string; text: string };

export interface LostCharacterHit {
  table: string;
  id: string;
  field: string;
  /** The stored text around the hit (30 characters each side). */
  context: string;
  /** The token before `<` with the `<` and what follows, as stored (`PAS< 60`). */
  stored: string;
  /** Whether a chunk of the source holds the same text with a space before `<` (`PAS < 60`). */
  chunkHasSpacedForm: boolean;
}

/**
 * Stored texts that hold a non-space character right before `< ` (R6's G1): a space the helper may
 * have dropped before `<`. A hit whose spaced form is in the source's own chunks is the strongest
 * sign the space was lost on the way out.
 */
export function lostCharacterHits(
  texts: readonly StoredText[],
  chunkTexts: readonly string[]
): LostCharacterHit[] {
  const hits: LostCharacterHit[] = [];
  const pattern = /(\S{1,16})< (\S{0,8})/gu;
  for (const text of texts) {
    for (const match of text.text.matchAll(pattern)) {
      const at = match.index;
      const before = match[1]!;
      const after = match[2]!;
      const spaced = `${before} < ${after}`;
      hits.push({
        table: text.table,
        id: text.id,
        field: text.field,
        context: text.text.slice(Math.max(0, at - 30), at + match[0].length + 30),
        stored: match[0],
        chunkHasSpacedForm: chunkTexts.some((chunk) => chunk.includes(spaced))
      });
    }
  }
  return hits;
}

async function exportPersistedLoss(pool: pg.Pool, options: ExportOptions, directory: string) {
  const roots: string[] = [];
  for (const prefix of options.ltSources)
    roots.push(await resolvePrefix(pool, "source_items", prefix));
  const tree = await treeOf(pool, roots);
  const pattern = "\\S< ";
  const texts = (await pool.query<StoredText>(exportSql.persistedLoss, [tree, pattern])).rows;
  const chunkTexts = (await pool.query<{ content: string }>(exportSql.ltChunks, [tree])).rows.map(
    (row) => row.content
  );
  const hits = lostCharacterHits(texts, chunkTexts);
  const byTable: Record<string, number> = {};
  for (const hit of hits) byTable[hit.table] = (byTable[hit.table] ?? 0) + 1;
  await writeJson(join(directory, "persisted-loss.json"), {
    sources: roots,
    items: tree.length,
    chunksWithLessThan: chunkTexts.length,
    hits: hits.length,
    hitsWithSpacedChunkForm: hits.filter((hit) => hit.chunkHasSpacedForm).length,
    byTable,
    list: hits
  });
  const facts = [
    `${tree.length} source items under ${roots.length} roots; ${hits.length} stored "\\S< " hit(s) ` +
      `(${hits.filter((hit) => hit.chunkHasSpacedForm).length} whose spaced form is in the chunks); by table ${JSON.stringify(byTable)}.`
  ];
  return { requests: [] as RequestFile[], excluded: {}, facts };
}

// --- main ----------------------------------------------------------------------------------------

type KindResult = { requests: RequestFile[]; excluded: Record<string, number>; facts: string[] };

const exporters: Record<
  ExportKind,
  (pool: pg.Pool, options: ExportOptions, directory: string) => Promise<KindResult>
> = {
  areas: exportAreas,
  judge: exportJudge,
  graph: exportGraph,
  notes: exportNotes,
  "naming-exposure": exportNamingExposure,
  "persisted-loss": exportPersistedLoss
};

/** Rewrites `<out>/README.md` from every `<kind>/index.json` present. */
export async function writeReadme(out: string): Promise<void> {
  const lines = [
    "# Replay inputs (SOAK24B repairs)",
    "",
    "Written by `scripts/bench/clone-replay/export.ts` (card R0) from an APFS copy of the kept clone,",
    "read-only. Request files are frozen: `run.ts` sends them; a call is faithful only when the helper",
    "reports the soak row's input tokens.",
    ""
  ];
  let entries: string[];
  try {
    entries = (await readdir(out, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
  } catch {
    entries = [];
  }
  for (const name of entries) {
    try {
      const index = JSON.parse(
        await readFile(join(out, name, "index.json"), "utf8")
      ) as ExportIndex;
      lines.push(readmeLine(index));
    } catch {
      // A folder with no index is not an export of this kit.
    }
  }
  await writeFile(join(out, "README.md"), `${lines.join("\n")}\n`);
}

export interface ExportFailure {
  kind: ExportKind;
  error: string;
}

/**
 * Runs the kinds in order on a read-only pool into `<out>/<kind>/` (folders prepared by the
 * caller), each ending with its `index.json`. A kind that throws is recorded and the later kinds
 * still run, so one failure never leaves the others unexported; a failed kind writes no index (the
 * README leaves it out). Returns the failures.
 */
export async function runExports(
  pool: pg.Pool,
  options: ExportOptions,
  origin: { clone: string; copy: string | null },
  log: (message: string) => void = console.info
): Promise<ExportFailure[]> {
  const failures: ExportFailure[] = [];
  for (const kind of options.kinds) {
    const directory = join(options.out, kind);
    const started = Date.now();
    let result: KindResult;
    try {
      result = await exporters[kind](pool, options, directory);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      failures.push({ kind, error: message });
      log(`[export] ${kind} FAILED: ${message}`);
      continue;
    }
    const index: ExportIndex = {
      kind,
      writtenAt: new Date().toISOString(),
      clone: origin.clone,
      copy: origin.copy,
      requests: result.requests.length,
      inputHashMatches: result.requests.length > 0 ? hashMatches(result.requests) : null,
      excluded: result.excluded,
      facts: result.facts
    };
    await writeJson(join(directory, "index.json"), index);
    log(`[export] ${readmeLine(index)} (${((Date.now() - started) / 1000).toFixed(1)} s)`);
  }
  return failures;
}

export async function main(argv: readonly string[]): Promise<void> {
  const options = parseExportOptions(argv);
  for (const kind of options.kinds) {
    const moved = await prepareExportFolder(join(options.out, kind), options.replace);
    if (moved) console.info(`[export] the old ${kind} export was moved to ${moved}`);
  }
  const failures = await withCloneSession(
    { dataRoot: options.dataRoot, clone: options.clone },
    (session) => runExports(session.pool, options, { clone: session.clone, copy: session.copy })
  );
  await writeReadme(options.out);
  if (failures.length > 0)
    throw new Error(
      `${failures.length} kind(s) failed (${failures.map((failure) => `${failure.kind}: ${failure.error}`).join("; ")}). ` +
        `The others are written. Re-run only these with --replace: ${failures.map((failure) => failure.kind).join(" ")}.`
    );
}

if (import.meta.main) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    console.error(
      `[clone-replay export] ${error instanceof Error ? error.message : String(error)}`
    );
    process.exitCode = 1;
  }
}
