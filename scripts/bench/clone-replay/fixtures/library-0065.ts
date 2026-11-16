/**
 * A small synthetic library on the clone's schema (0065) for the export kit's end-to-end test: every
 * kind of `export.ts` finds what it reads (no real library content). Written through the product's
 * own writers where one exists (the topic tree's snapshot, the source judge's `matchSources` with a
 * fake model), so the export is checked against what the product stores, and through plain inserts
 * for the audit rows the soak left (`ai_task_runs` joined to `monitoring_operations`).
 *
 * - three works: `plain` (four long passages, two graph batches), `lt` (a passage with "PAS < 130"
 *   and a note that stores "PAS< 130") and `topics` (the notes the tree places);
 * - a topic tree: three Areas (the first named, the second provisional), two topics each, two notes
 *   per topic, with vectors in the tree's space;
 * - a graph job whose second first call is batch 1 of `plain`, a note job whose first call is
 *   `plain`'s note batch, and the last Areas first call (its input hash set by the test);
 * - one pair of works judged by `matchSources` (`source-relations-v5`, a local route) whose call is
 *   audited with the input it was sent;
 * - one naming job of two change-sets: a child named before its named parent (held) and one named
 *   before its provisional parent (not held).
 */
import { createHash, randomUUID } from "node:crypto";

import {
  createChunkRepository,
  createDocumentRepository,
  createEmbeddingRepository,
  createSourceItemRepository,
  createSourceRelationRepository,
  createTopicTreeRepository,
  noteVectorStrategyPrefix,
  topicStatsWrites,
  type PgPool
} from "@app/db";
import { defaultSourceRelationSettings, type SourceRelationSettings } from "@app/domain";
import {
  canonicalTopicTreeConfig,
  createTopicTreeEditor,
  createTopicTreeState,
  defaultTopicTreeConfig,
  getTopic,
  itemKey,
  liveTopicIds,
  placementRecord,
  recomputeSubtree,
  registerItem,
  topicRecordOf
} from "@app/domain/topic-tree";

import { buildAtomicNoteGenerationPrompt } from "../../../../apps/desktop/src/main/services/knowledge-processing.js";
import {
  matchSources,
  sourceMatchingOperation
} from "../../../../apps/desktop/src/main/services/source-relation-processing.js";
import { ItemVectorStore } from "../../../../apps/desktop/src/main/services/topic-tree/topic-cache.js";
import { topicAreasOperation } from "../../../../apps/desktop/src/main/services/topic-tree/topic-prompts.js";
import {
  structuralConfigHash,
  topicTreeSeed
} from "../../../../apps/desktop/src/main/services/topic-tree/topic-tree-service.js";
import { composeInput } from "../../replay-cassette.ts";
import { captureGraphBatches, graphInputsFromChunks, loadGraphBuilder } from "../export.ts";
import { sha256Hex } from "../request.ts";

export const fixtureLanguage = "pt-BR";
const dim = 256;
const space = {
  spaceKey: "clone-replay-fixture-space",
  provider: "test",
  model: "synthetic-256",
  runtime: "none"
};
const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const base = Date.parse("2026-11-14T10:00:00.000Z");
const at = (minutes: number) => new Date(base + minutes * 60_000).toISOString();

export interface FixtureWork {
  id: string;
  title: string;
  documentId: string;
  chunks: Array<{ id: string; content: string; chunkIndex: number }>;
}

export interface FixtureLibrary {
  plain: FixtureWork;
  lt: FixtureWork;
  treeId: string;
  areas: string[];
  leaves: string[][];
  graphJobId: string;
  /** The graph job's second first call (batch 1 of `plain`). */
  graphRowId: string;
  noteJobId: string;
  noteRowId: string;
  areasRowId: string;
  /** The judged pair: the decision `matchSources` stored and the input its call was sent. */
  judge: {
    settings: SourceRelationSettings;
    decisionKey: string;
    configuration: string;
    runId: string;
    sentInput: string;
  };
  naming: { jobId: string; heldChild: string; heldParent: string; provisionalChild: string };
}

/** The writer route the judge's identity is built from (a local MLX route, as the soak's). */
export const fixtureJudgeRoute = {
  profileId: "00000000-0000-4000-8000-0000000000a1",
  providerConfigId: "00000000-0000-4000-8000-0000000000a2",
  modelId: "mlx-community/Qwen3.5-9B-4bit",
  runtime: "local",
  baseUrl: null,
  provider: "local-mlx",
  repository: "mlx-community/Qwen3.5-9B-4bit",
  quantization: "4bit",
  localModelId: "mlx-qwen3.5-9b-4bit",
  revision: "fixture-revision",
  parameters: { temperature: 0.7 },
  modelDefaultParameters: { temperature: 0.7, topP: 0.8, topK: 20, presencePenalty: 1.5 },
  requiredCapabilities: ["text-generation"]
};

async function work(
  pool: PgPool,
  title: string,
  contents: string[],
  language = fixtureLanguage
): Promise<FixtureWork> {
  const source = await createSourceItemRepository(pool).create({ type: "Book", title });
  await pool.query("update source_items set language = $1 where id = $2", [language, source.id]);
  const document = await createDocumentRepository(pool).create({
    sourceItemId: source.id,
    title,
    canonicalMarkdown: contents.join("\n\n"),
    contentHash: sha(`document-${title}`)
  });
  const chunks = contents.map((content, chunkIndex) => ({
    id: randomUUID(),
    content,
    chunkIndex
  }));
  let offset = 0;
  await createChunkRepository(pool).replaceDocumentChunks(
    document.id,
    source.id,
    chunks.map((chunk) => {
      const span = randomUUID();
      const startOffset = offset;
      offset += chunk.content.length + 2;
      return {
        id: chunk.id,
        sourceSpanId: span,
        chunkIndex: chunk.chunkIndex,
        content: chunk.content,
        contentHash: sha(`chunk-${chunk.content}`),
        span: { id: span, startOffset, endOffset: startOffset + chunk.content.length }
      };
    })
  );
  return { id: source.id, title, documentId: document.id, chunks };
}

async function note(
  pool: PgPool,
  sourceId: string,
  chunkId: string,
  title: string,
  body: string
): Promise<string> {
  const id = randomUUID();
  await pool.query(
    `insert into atomic_notes (id, title, body_markdown, idea_statement, language, ownership,
       created_from_source_item_id, evidence_chunk_id, generation_provider, generation_model,
       generation_runtime, generation_prompt_version, generation_key)
     values ($1::uuid, $2, $3, $2, $4, 'source', $5, $6, 'test', 'test', 'local', 'test', $1::uuid::text)`,
    [id, title, body, fixtureLanguage, sourceId, chunkId]
  );
  return id;
}

async function job(pool: PgPool, type: string, payload: unknown): Promise<string> {
  return (
    await pool.query<{ id: string }>(
      "insert into jobs (type, status, payload) values ($1, 'succeeded', $2) returning id::text as id",
      [type, payload]
    )
  ).rows[0]!.id;
}

/** One audited call as the soak left it: an `ai_task_runs` row and its monitoring entry. */
export async function auditedCall(
  pool: PgPool,
  call: {
    jobId: string | null;
    taskType: string;
    operation: string;
    inputHash: string;
    inputTokens: number;
    startedAt: string;
    workloadClass: string;
  }
): Promise<string> {
  const id = randomUUID();
  await pool.query(
    `insert into ai_task_runs (id, task_type, provider, model_id, runtime, parameters, input_hash,
       input_tokens, output_tokens, duration_ms, attempt, lane, workload_class, is_repair, schema_mode,
       job_id, status, started_at, finished_at)
     values ($1, $2, 'local-mlx', 'mlx-community/Qwen3.5-9B-4bit', 'local', $3, $4, $5, 120, 9000, 0,
       'local', $6, false, 'grammar', $7, 'succeeded', $8, $8::timestamptz + interval '9 seconds')`,
    [
      id,
      call.taskType,
      {
        temperature: 0.7,
        topP: 0.8,
        topK: 20,
        presencePenalty: 1.5,
        maxTokens: 4096,
        requestOptions: { grammar: "fixture" }
      },
      call.inputHash,
      call.inputTokens,
      call.workloadClass,
      call.jobId,
      call.startedAt
    ]
  );
  await pool.query(
    `insert into monitoring_operations (kind, operation, task_type, stage, ai_task_run_id, status,
       started_at, finished_at)
     values ('ai_task', $1, $2, 'completed', $3, 'succeeded', $4, $4::timestamptz + interval '9 seconds')`,
    [call.operation, call.taskType, id, call.startedAt]
  );
  return id;
}

const sentence =
  "A pressão arterial elevada lesa vasos, coração e rins ao longo dos anos, e o cuidado contínuo na atenção primária reduz eventos. ";
const long = (topic: string) => `${topic}. ${sentence.repeat(9)}`.trim();

/** A unit vector on `axis` with a little of `second`, normalized. */
function vectorOf(axis: number, second: number): Float32Array {
  const vector = new Float32Array(dim);
  vector[axis] = 1;
  vector[second] = 0.4;
  const length = Math.hypot(...vector);
  return vector.map((value) => value / length);
}

async function seedTree(pool: PgPool, sourceId: string, chunkId: string) {
  const repository = createTopicTreeRepository(pool);
  const tree = await repository.createTree({
    spaceKey: space.spaceKey,
    embeddingProvider: space.provider,
    embeddingModel: space.model,
    embeddingRuntime: space.runtime,
    dimensions: dim,
    config: JSON.parse(canonicalTopicTreeConfig(defaultTopicTreeConfig)) as Record<string, unknown>,
    configHash: structuralConfigHash(defaultTopicTreeConfig),
    seed: topicTreeSeed
  });
  const live = createTopicTreeState({ dim, rootId: tree.rootId });
  const editor = createTopicTreeEditor(live, { record: false });
  const store = new ItemVectorStore(dim);
  const areas = [randomUUID(), randomUUID(), randomUUID()];
  const names = [
    { title: "Cardiologia", nameState: "named", nameSource: "llm" },
    { title: "pressão rim", nameState: "provisional", nameSource: "tfidf" },
    { title: "Nutrição", nameState: "named", nameSource: "llm" }
  ] as const;
  areas.forEach((area, index) =>
    editor.createTopic(area, tree.rootId, { ...names[index]!, nameLanguage: fixtureLanguage })
  );
  const leaves: string[][] = [];
  for (const [group, area] of areas.entries()) {
    leaves.push([]);
    for (let index = 0; index < 2; index += 1) {
      const leaf = randomUUID();
      leaves[group]!.push(leaf);
      editor.createTopic(leaf, area);
      for (let n = 0; n < 2; n += 1) {
        const title = `Área ${group} tópico ${index} nota ${n}`;
        const id = await note(pool, sourceId, chunkId, title, `Corpo da ${title}.`);
        const vector = vectorOf(group, 8 + group * 2 + index);
        const hash = sha(`note-${title}`);
        await createEmbeddingRepository(pool).upsert({
          targetType: "atomic_note",
          targetId: id,
          provider: space.provider,
          model: space.model,
          runtime: space.runtime,
          usage: "matching",
          strategy: `${noteVectorStrategyPrefix}${space.spaceKey}`,
          contentHash: hash,
          embedding: [...vector]
        });
        const key = itemKey("note", id);
        registerItem(live, {
          key,
          kind: "note",
          contentHash: hash,
          rootSource: itemKey("source", sourceId)
        });
        store.set(key, vector);
        editor.placeItem(key, placementRecord(leaf, { decidedBy: "build", itemFingerprint: hash }));
      }
    }
  }
  recomputeSubtree(live, store);
  const built = await repository.bootstrapSnapshot({
    treeId: tree.id,
    expectedGeneration: tree.generation,
    titleKey: "topics.changeSets.build",
    topics: liveTopicIds(live)
      .filter((id) => id !== tree.rootId)
      .map((id) => topicRecordOf(getTopic(live, id))),
    placements: [...live.placements].flatMap(([key, list]) =>
      list.map((placement) => ({ item: key, placement }))
    ),
    stats: topicStatsWrites(live, store, liveTopicIds(live)),
    clock: live.clock
  });
  if (built.kind !== "applied") throw new Error(`the fixture tree was not seeded: ${built.kind}`);
  return { treeId: tree.id, areas, leaves };
}

/** The pair of works `matchSources` judges with a fake local model; the call is audited as sent. */
async function seedJudgedPair(pool: PgPool) {
  const one = await work(pool, "Memória de trabalho", [
    "A memória de trabalho guarda poucos itens."
  ]);
  const two = await work(pool, "Carga cognitiva", [
    "O desenho instrucional reduz a carga cognitiva."
  ]);
  for (const [index, source] of [one, two].entries()) {
    await note(pool, source.id, source.chunks[0]!.id, `Ideia ${index}`, source.chunks[0]!.content);
    await createEmbeddingRepository(pool).upsert({
      targetType: "source_item",
      targetId: source.id,
      provider: "test",
      model: "test-256",
      runtime: "local",
      strategy: "source-composite-centroid-v2:clone-replay-fixture",
      contentHash: `composite-${source.id}`,
      embedding: Array.from({ length: dim }, (_, i) =>
        i === 0 ? 1 - index * 0.2 : i === 1 ? index * 0.6 : 0
      )
    });
  }
  const repository = createSourceRelationRepository(pool);
  await repository.planDiscovery({
    rootId: one.id,
    vector: (await repository.discoveryVector(one.id))!,
    fingerprint: await repository.fingerprint(one.id),
    neighbours: 1
  });
  const settings = { ...defaultSourceRelationSettings, maxInputTokens: 200_000 };
  const sent: Array<{ input: string; runId: string }> = [];
  const runDefaultTask = async (taskType: string, input: string) => {
    const runId = await auditedCall(pool, {
      jobId: null,
      taskType,
      operation: sourceMatchingOperation,
      inputHash: sha256Hex(composeInput(input, fixtureLanguage)),
      inputTokens: 812,
      startedAt: at(30),
      workloadClass: "decide"
    });
    sent.push({ input, runId });
    return {
      output: { relations: [["s1", "s2", "contrasts", 90, 90, ["c1"], ["c2"]]] },
      profileId: fixtureJudgeRoute.profileId,
      modelId: fixtureJudgeRoute.modelId,
      providerId: "local-mlx",
      runtime: "local",
      aiTaskRunId: runId,
      inputTokens: 812,
      outputTokens: 40
    };
  };
  const result = await matchSources({
    pool,
    ai: { runDefaultTask } as never,
    sourceIds: [two.id],
    runKey: "clone-replay-fixture",
    settings,
    contentLanguage: fixtureLanguage
  });
  if (result.completed !== 1 || sent.length !== 1)
    throw new Error(`the fixture pair was not judged once: ${JSON.stringify(result)}`);
  const decision = (
    await pool.query<{ key: string; configuration: string }>(
      "select key, metadata->>'configuration' as configuration from source_matching_decisions"
    )
  ).rows;
  if (decision.length !== 1) throw new Error(`expected one decision, found ${decision.length}`);
  return {
    settings,
    decisionKey: decision[0]!.key,
    configuration: decision[0]!.configuration,
    runId: sent[0]!.runId,
    sentInput: sent[0]!.input
  };
}

/** Seeds the library; `graphPrompts` are read with the export's own capture of HEAD's builder. */
export async function seedFixtureLibrary(pool: PgPool): Promise<FixtureLibrary> {
  await pool.query(
    `insert into settings (key, value) values ('app.preferences', $1)
     on conflict (key) do update set value = excluded.value`,
    [{ language: "en", contentLanguage: fixtureLanguage }]
  );
  const plain = await work(pool, "Hipertensão na atenção primária", [
    long("Medida da pressão"),
    long("Metas de tratamento"),
    long("Estilo de vida"),
    long("Primeira linha de remédios")
  ]);
  const lt = await work(pool, "Metas pressóricas", [
    "O alvo para a maioria dos adultos é PAS < 130 e PAD < 80, ajustado à idade."
  ]);
  await note(
    pool,
    lt.id,
    lt.chunks[0]!.id,
    "Meta de pressão",
    "O alvo é PAS< 130 na maioria dos adultos."
  );
  const topics = await work(pool, "Clínica geral", ["Um apanhado de temas clínicos."]);
  const tree = await seedTree(pool, topics.id, topics.chunks[0]!.id);

  // The graph job: its first call is batch 0, its second batch 1 of `plain`'s passages.
  const graphJobId = await job(pool, "knowledge-graph", { sourceItemId: plain.id });
  const batches = await captureGraphBatches(
    await loadGraphBuilder(null),
    { title: plain.title, language: fixtureLanguage },
    graphInputsFromChunks(plain, plain.chunks),
    "source_chunks",
    new Map(plain.chunks.map((chunk) => [chunk.id, chunk.chunkIndex])),
    fixtureLanguage
  );
  if (batches.length < 2) throw new Error(`plain has ${batches.length} graph batch(es), not two`);
  const graphCall = (index: number, minutes: number) =>
    auditedCall(pool, {
      jobId: graphJobId,
      taskType: "knowledge-graph-generation",
      operation: batches[index]!.operation,
      inputHash: sha256Hex(composeInput(batches[index]!.prompt, fixtureLanguage)),
      inputTokens: 1_020,
      startedAt: at(minutes),
      workloadClass: "write-quality"
    });
  await graphCall(0, 1);
  const graphRowId = await graphCall(1, 2);

  // The note job: its first call is `plain`'s note batch.
  const noteJobId = await job(pool, "atomic-notes", { sourceItemId: plain.id });
  const noteRowId = await auditedCall(pool, {
    jobId: noteJobId,
    taskType: "atomic-note-generation",
    operation: "atomic_note_generation",
    inputHash: sha256Hex(
      composeInput(
        buildAtomicNoteGenerationPrompt(
          { title: plain.title, language: fixtureLanguage },
          plain.chunks.map((chunk) => ({ id: chunk.id, content: chunk.content }))
        ),
        fixtureLanguage
      )
    ),
    inputTokens: 1_900,
    startedAt: at(3),
    workloadClass: "write-quality"
  });

  // The last Areas first call: its hash is set by the test from I1's export.
  const areasRowId = await auditedCall(pool, {
    jobId: null,
    taskType: "structured-output",
    operation: topicAreasOperation,
    inputHash: "0".repeat(64),
    inputTokens: 2_400,
    startedAt: at(20),
    workloadClass: "write-fast"
  });

  const judge = await seedJudgedPair(pool);

  // A naming job of two change-sets: leaves[0][0] then its named Area; leaves[1][0] then its
  // provisional Area (a TF-IDF draft is never held).
  const namingJobId = await job(pool, "topic-naming", {});
  const [heldChild, provisionalChild] = [tree.leaves[0]![0]!, tree.leaves[1]![0]!];
  const [heldParent, provisionalParent] = [tree.areas[0]!, tree.areas[1]!];
  const changeSet = async (minutes: number) =>
    (
      await pool.query<{ id: string }>(
        `insert into topic_change_sets (tree_id, origin, status, title_key, job_id, created_at)
         values ($1, 'naming', 'pending_review', 'topics.changeSets.naming', $2, $3) returning id::text as id`,
        [tree.treeId, namingJobId, at(minutes)]
      )
    ).rows[0]!.id;
  const rename = async (set: string, seq: number, topicId: string, before: unknown) =>
    pool.query(
      `insert into topic_structure_events (change_set_id, seq, op, topic_id, before, after, ref_topic_ids)
       values ($1, $2, 'topic.rename', $3, $4, $5, array[$3]::uuid[])`,
      [set, seq, topicId, before, { title: "Novo nome", nameState: "named", nameSource: "llm" }]
    );
  const unnamed = { title: null, nameState: "unnamed", nameSource: null };
  const first = await changeSet(40);
  await rename(first, 0, heldChild, unnamed);
  await rename(first, 1, provisionalChild, unnamed);
  const second = await changeSet(41);
  await rename(second, 0, heldParent, {
    title: "Cardiologia",
    nameState: "named",
    nameSource: "llm"
  });
  await rename(second, 1, provisionalParent, {
    title: "pressão rim",
    nameState: "provisional",
    nameSource: "tfidf"
  });

  return {
    plain,
    lt,
    treeId: tree.treeId,
    areas: tree.areas,
    leaves: tree.leaves,
    graphJobId,
    graphRowId,
    noteJobId,
    noteRowId,
    areasRowId,
    judge,
    naming: { jobId: namingJobId, heldChild, heldParent, provisionalChild }
  };
}
