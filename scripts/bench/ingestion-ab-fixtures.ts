/**
 * Synthetic arms for the A/B tools' tests: invented names and numbers on the registered subject's shape (10 roots, 30
 * chapters, 197 chunks), never text of a profile. Each arm is a golden summary and an export, like the real thing.
 */
import { goldenSmallNodes, type GoldenSmallFixture } from "../golden/r30-fixtures.ts";
import type { ArmExport, ExportCall } from "./ingestion-ab-export.ts";
import { armSpecs, strippedArms, type ArmName } from "./ingestion-ab-registration.ts";
import type { ArmFacts, GoldenSummaryFacts } from "./ingestion-ab-validity.ts";

export interface ArmShape {
  /** Graph rows per chapter: `graph(chunks)`; the default is one per chunk. */
  graph?: (chunks: number) => number;
  /** Summary rows per chapter (the default is 2) and whether `hierarchy_summary` rows are added (one per container). */
  summaryCalls?: number;
  /** Entities each chapter holds in the reference arm and how many of them this arm keeps, and how many it adds. */
  entitiesPerSource?: number;
  kept?: number;
  extra?: number;
  /** Repair rows per chapter and first answers kept only by salvage are not here: see the cassette tests. */
  repairRows?: number;
  /** Notes digest, note relations and the stages' state. */
  notesDigest?: string;
  noteRelations?: number;
  failedGraphStages?: number;
  /** Rows that make an arm void or guard-failing. */
  extraCalls?: Array<Partial<ExportCall> & { id: string }>;
  /** Replace the app log, the summary status or the record-retry stats. */
  log?: string | null;
  status?: string;
  recordRetries?: { calls: number; retries: number; recovered: number; exhausted: number };
  skippedStages?: Array<{ title: string; stage: string; skipReason: string | null }>;
  /** The text of each chapter's summary: the default tells the arm apart. */
  summaryText?: (path: string) => string;
  /** Leave these paths without a summary. */
  withoutSummary?: readonly string[];
  /** Drop one kept entity from each of the first N chapters (a recall a little under the reference's). */
  dropTotal?: number;
  /** T183's window receipts: leave a windowed arm without them, name another size, or give a control some. */
  noWindowReceipts?: boolean;
  windowSize?: number;
  windowReceipts?: Array<{
    path: string;
    maxInputCharacters: number | null;
    promptVersion: string | null;
  }>;
  /** The run's start, in milliseconds after the fixture's (O1 picks the most recent recordings). */
  startOffsetMs?: number;
  /** The extraction pin of the run (the fixture's default is `off`) and its graph prompt fingerprint. */
  pin?: string;
  fingerprint?: string;
  /** Window coverage repairs that failed (T183's `failed_coverage_repairs`): the cassette cannot replay them. */
  failedCoverageRepairs?: number;
  /** Window receipts that carry no coverage block, and a window total other than the first graph answers'. */
  receiptsWithoutCoverage?: number;
  coverageWindows?: number;
}

let tick = 0;
const startAt = Date.parse("2026-11-23T23:00:00.000Z");

function call(
  id: string,
  operation: string,
  taskType: string,
  sources: string[],
  extra: Partial<ExportCall> = {}
): ExportCall {
  tick += 1;
  const lane = extra.lane ?? "remote:codex";
  const remote = lane.startsWith("remote:");
  return {
    id,
    operation,
    taskType,
    sources,
    status: "succeeded",
    isRepair: operation.endsWith("_repair"),
    replayed: false,
    lane: "remote:codex",
    provider: remote ? "openai-codex" : "local-gguf",
    modelId: remote ? "gpt-test" : "embed-test",
    deadlineOutcome: "met",
    durationMs: 1_000,
    inputTokens: 100,
    outputTokens: 20,
    startedAt: new Date(startAt + tick * 1_000).toISOString(),
    error: null,
    ...extra
  };
}

const entityName = (path: string, index: number) => `entity ${path} ${index}`;

/**
 * The coverage a windowed arm's receipts sum to: one window per succeeded first graph call (the windowed prompt's
 * answers in the cassette), one coverage block per receipt except the shape's `receiptsWithoutCoverage`. A control has none.
 */
function windowCoverageOf(
  arm: ArmName,
  shape: ArmShape,
  calls: readonly ExportCall[],
  receipts: number
): ArmExport["windowCoverage"] {
  if (armSpecs[arm].graphWindow === "off")
    return {
      operations: 0,
      receiptsWithoutCoverage: 0,
      windows: 0,
      passages: 0,
      coverageRepairs: 0,
      failedCoverageRepairs: 0,
      unaccountedPassages: 0,
      droppedEntitiesAtBounds: 0,
      droppedRelationsAtBounds: 0
    };
  const answered = calls.filter(
    (item) =>
      item.operation === "graph_source_chunks" && !item.isRepair && item.status === "succeeded"
  ).length;
  const without = Math.min(shape.receiptsWithoutCoverage ?? 0, receipts);
  return {
    operations: receipts - without,
    receiptsWithoutCoverage: without,
    windows: shape.coverageWindows ?? answered,
    passages: 197,
    coverageRepairs: shape.failedCoverageRepairs ?? 0,
    failedCoverageRepairs: shape.failedCoverageRepairs ?? 0,
    unaccountedPassages: 0,
    droppedEntitiesAtBounds: 0,
    droppedRelationsAtBounds: 0
  };
}

export function armExportFixture(arm: ArmName, shape: ArmShape = {}): ArmExport {
  const fixture: GoldenSmallFixture = goldenSmallNodes();
  const byId = new Map(fixture.nodes.map((node) => [node.id, node] as const));
  const stripped = armSpecs[arm].cassette === "stripped";
  const calls: ExportCall[] = [];
  for (const id of fixture.chapters) {
    const node = byId.get(id)!;
    const graph = shape.graph ? shape.graph(node.chunks) : node.chunks;
    for (let i = 0; i < graph; i += 1)
      calls.push(
        call(`${arm}-${id}-g${i}`, "graph_source_chunks", "knowledge-graph-generation", [id])
      );
    for (let i = 0; i < (shape.repairRows ?? 0); i += 1)
      calls.push(
        call(
          `${arm}-${id}-r${i}`,
          "graph_source_chunks_repair",
          "knowledge-graph-generation",
          [id],
          {
            isRepair: true
          }
        )
      );
    for (let i = 0; i < (shape.summaryCalls ?? 2); i += 1)
      calls.push(call(`${arm}-${id}-s${i}`, "summary", "summarization", [id]));
    // The note layer: live in A1, served from CA1 everywhere else.
    calls.push(
      call(`${arm}-${id}-n`, "atomic_note_generation", "atomic-note-generation", [id], {
        replayed: stripped
      }),
      call(`${arm}-${id}-e`, "note_embedding", "embedding", [id], {
        replayed: stripped,
        lane: "local"
      })
    );
  }
  for (const extra of shape.extraCalls ?? []) {
    const base = call(extra.id, "graph_source_chunks", "knowledge-graph-generation", [
      fixture.chapters[0]!
    ]);
    calls.push({ ...base, ...extra });
  }

  const perSource = shape.entitiesPerSource ?? 5;
  const kept = shape.kept ?? perSource;
  const extra = shape.extra ?? 0;
  const entities: ArmExport["entities"] = [];
  const mentions: ArmExport["mentions"] = [];
  for (const [chapterIndex, id] of fixture.chapters.entries()) {
    const node = byId.get(id)!;
    const keptHere = chapterIndex < (shape.dropTotal ?? 0) ? kept - 1 : kept;
    for (let i = 0; i < keptHere; i += 1) {
      const entityId = `${arm}:${node.path}:${i}`;
      entities.push({
        id: entityId,
        type: "concept",
        canonicalName: entityName(node.path, i),
        normalizedName: null,
        aliases: []
      });
      mentions.push({ path: node.path, entityId });
    }
    for (let i = 0; i < extra; i += 1) {
      const entityId = `${arm}:${node.path}:x${i}`;
      entities.push({
        id: entityId,
        type: "concept",
        canonicalName: `${arm} addition ${node.path} ${i}`,
        normalizedName: null,
        aliases: []
      });
      mentions.push({ path: node.path, entityId });
    }
  }

  const summaryText = shape.summaryText ?? ((path: string) => `${arm} summary of ${path}`);
  const skipped = new Set(shape.withoutSummary ?? []);
  const summaries = fixture.nodes
    .filter((node) => !skipped.has(node.path))
    .map((node) => ({ path: node.path, text: summaryText(node.path) }));

  const stages: ArmExport["stages"] = fixture.chapters.map((id, index) => ({
    path: byId.get(id)!.path,
    stage: "knowledgeGraph",
    status: index < (shape.failedGraphStages ?? 0) ? "failed" : "completed",
    skipReason: null
  }));
  for (const skip of shape.skippedStages ?? [])
    stages.push({
      path: skip.title,
      stage: skip.stage,
      status: "skipped",
      skipReason: skip.skipReason
    });

  // T183's receipts: a windowed arm shows its window on every source's graph generation, a control shows none.
  const windowReceipts =
    armSpecs[arm].graphWindow === "off" || shape.noWindowReceipts
      ? (shape.windowReceipts ?? [])
      : fixture.chapters.map((id) => ({
          path: byId.get(id)!.path,
          maxInputCharacters: shape.windowSize ?? Number(armSpecs[arm].graphWindow),
          promptVersion: "knowledge-graph-window-v1"
        }));

  return {
    format: "memora-ab-arm-export",
    version: 1,
    exportedAt: "2026-11-24T02:00:00.000Z",
    database: { host: "127.0.0.1", port: 64700, name: arm.toLowerCase() },
    startedAt: new Date(startAt).toISOString(),
    tree: fixture.nodes,
    calls,
    entities,
    mentions,
    entityRelations: [],
    summaries,
    stages,
    graphPromptFingerprints: [shape.fingerprint ?? "graph-fingerprint-1"],
    noteRelations: shape.noteRelations ?? 30,
    windowReceipts,
    windowCoverage: windowCoverageOf(arm, shape, calls, windowReceipts.length)
  };
}

export function summaryFixture(
  arm: ArmName,
  shape: ArmShape = {},
  cap?: number
): GoldenSummaryFacts {
  const fixture = goldenSmallNodes();
  const roots = fixture.nodes.filter((node) => node.parentId === null);
  const maxLiveTokens = cap ?? armSpecs[arm].maxLiveTokens;
  return {
    format: "memora-golden-run",
    version: 1,
    status: shape.status ?? "completed",
    manifest: { name: "golden-small" },
    pin: shape.pin ?? "off",
    lanes: "product+record-breaker",
    startedAt: new Date(startAt + (shape.startOffsetMs ?? 0)).toISOString(),
    cassette: {
      mode: "record",
      recorded: 400,
      served: strippedArms.includes(arm) ? 800 : 0,
      misses: 0,
      liveTokens: 600_000,
      maxLiveTokens
    },
    ...(shape.recordRetries ? { recordRetries: shape.recordRetries } : {}),
    ...(shape.skippedStages ? { skippedStages: shape.skippedStages } : {}),
    failures: {
      runs: 0,
      stages: Array.from({ length: shape.failedGraphStages ?? 0 }, () => ({
        stage: "knowledgeGraph"
      }))
    },
    sources: roots.map((root) => ({ key: root.key ?? root.path, sourceItemId: root.id })),
    outputs: {
      notes: { count: 160, sha256: shape.notesDigest ?? "notes-digest-a1" },
      noteRelations: { count: shape.noteRelations ?? 30, sha256: "relations-digest" }
    }
  };
}

export function armFactsFixture(
  arm: ArmName,
  shape: ArmShape = {},
  options: { attempt?: 1 | 2; cap?: number; capDoubled?: boolean; reference?: boolean } = {}
): ArmFacts {
  const cap = options.cap ?? armSpecs[arm].maxLiveTokens;
  return {
    arm,
    attempt: options.attempt ?? 1,
    cap,
    capDoubled: options.capDoubled ?? false,
    summary: summaryFixture(arm, shape, cap),
    export: armExportFixture(arm, shape),
    log: shape.log ?? null,
    ...(arm === "A1" || options.reference === false ? {} : { reference: { noteRelations: 30 } })
  };
}
