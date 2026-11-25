// The requests the summary and graph stages hand the AI service, recorded for one synthetic
// library (F6 T183). The AI service turns each into the provider request whose canonical form is the
// cassette key (`aiCassetteRequestKey`: task, prompt, instruction, output schema), so two runs that
// hand it the same task, prompt and context make the same cassette keys. The request snapshots
// compare what the stages hand over, byte for byte, path by path (remote, local, unrouted, pinned).
import { vi } from "vitest";
import {
  grammarSchemaForContract,
  outputSchemaForContract,
  toGrammarJsonSchema,
  type AiOutputContract
} from "@app/domain";
import type { PgPool } from "@app/db";

import type { AiService } from "../ai-service.js";
import { setExtractionPin } from "../extraction-pin.js";
import { KnowledgeService, type KnowledgeServiceOptions } from "../knowledge-service.js";
import type { KnowledgeRequestRepositories } from "./knowledge-request-repositories.js";

/** Deterministic prose of about `length` characters, with accented words so bytes differ from characters. */
function prose(seed: number, length: number): string {
  const words = [
    "memória",
    "revisão",
    "espaçada",
    "curve",
    "forgetting",
    "retrieval",
    "practice",
    "Ebbinghaus",
    "consolidação",
    "sleep",
    "interval",
    "recall",
    "feedback",
    "atenção",
    "study",
    "evidence"
  ];
  const out: string[] = [];
  let state = seed * 7_919 + 13;
  let size = 0;
  while (size < length) {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    // The high bits: a power-of-two modulus leaves the low bits of this generator short periods.
    const draw = Math.floor(state / 65_536);
    const word = words[draw % words.length]!;
    out.push(word);
    size += word.length + 1;
    if (out.length % 14 === 0) {
      out.push("—", `${String.fromCharCode(65 + (draw % 26))}.`);
      size += 4;
    }
  }
  return out.join(" ");
}

/** A chapter of nine passages of about 1,500 characters (13,500 in all) and a short note of two. */
export const knowledgeRequestSources = {
  chapter: {
    source: {
      id: "4f1c2d3e-0000-4000-8000-000000000001",
      title: "A curva do esquecimento",
      language: "pt-BR"
    },
    document: "4f1c2d3e-0000-4000-8000-000000000101",
    chunks: Array.from({ length: 9 }, (_unused, index) => ({
      id: `4f1c2d3e-0000-4000-8000-00000000${String(1_000 + index).padStart(4, "0")}`,
      chunkIndex: index,
      content: `Passage ${index + 1}. ${prose(index + 1, 1_480)}`,
      sourceSpanId: null
    }))
  },
  note: {
    source: { id: "4f1c2d3e-0000-4000-8000-000000000002", title: "Spaced review", language: "en" },
    document: "4f1c2d3e-0000-4000-8000-000000000102",
    chunks: Array.from({ length: 2 }, (_unused, index) => ({
      id: `4f1c2d3e-0000-4000-8000-00000000${String(2_000 + index).padStart(4, "0")}`,
      chunkIndex: index,
      content: `Short ${index + 1}. ${prose(index + 41, 320)}`,
      sourceSpanId: null
    }))
  }
} as const;

/** The atomic notes the optional notes pass reads for the chapter. */
const chapterNotes = [0, 1, 2].map((index) => ({
  id: `4f1c2d3e-0000-4000-8000-00000000${String(3_000 + index).padStart(4, "0")}`,
  title: `Note ${index + 1}`,
  ideaStatement: prose(index + 61, 120),
  bodyMarkdown: prose(index + 71, 600),
  evidenceChunkIds: [knowledgeRequestSources.chapter.chunks[index * 3]!.id]
}));

type SourceKey = keyof typeof knowledgeRequestSources;

/** Points the repositories at one source of the synthetic library. */
export function useKnowledgeRequestSource(
  repositories: KnowledgeRequestRepositories,
  key: SourceKey
) {
  const { source, document, chunks } = knowledgeRequestSources[key];
  repositories.sources.findById.mockResolvedValue({ ...source });
  repositories.documents.findById.mockResolvedValue({
    id: document,
    sourceItemId: source.id,
    contentHash: `hash-${key}`,
    canonicalMarkdown: chunks.map((chunk) => chunk.content).join("\n\n"),
    metadata: {}
  });
  repositories.chunks.listByDocument.mockResolvedValue(chunks.map((chunk) => ({ ...chunk })));
  repositories.notes.listGraphInputsBySourceItem.mockResolvedValue(
    key === "chapter" ? chapterNotes.map((note) => ({ ...note })) : []
  );
  repositories.hierarchy.ensureCurrentDocumentRevision.mockResolvedValue("revision-1");
  repositories.hierarchy.createKnowledgeGeneration.mockResolvedValue("generation-1");
  repositories.graph.replaceSourceExtraction.mockResolvedValue({ entityCount: 1 });
  repositories.graph.projectSource.mockResolvedValue(undefined);
  repositories.summaries.create.mockResolvedValue({ id: "summary-1", generatedAt: new Date(0) });
  repositories.summaries.clearCurrent.mockResolvedValue(undefined);
  repositories.sources.update.mockResolvedValue(undefined);
}

/** One request as the AI service receives it, with the wire schemas its contract gives each runtime. */
export interface RecordedKnowledgeRequest {
  task: string;
  prompt: string;
  context: Record<string, unknown>;
  outputContract: null | {
    name: string;
    remoteSchema: unknown;
    grammarSchema: unknown;
    callGrammarSchema: unknown;
  };
}

function contractView(
  contract: AiOutputContract | undefined
): RecordedKnowledgeRequest["outputContract"] {
  if (!contract) return null;
  return {
    name: contract.name,
    remoteSchema: outputSchemaForContract(contract),
    grammarSchema: grammarSchemaForContract(contract),
    callGrammarSchema: contract.callContract
      ? toGrammarJsonSchema(contract.callContract, contract.name)
      : null
  };
}

/** The context members that are data; callbacks are left out. */
function contextView(context: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(context)
      .filter(([key, value]) => key !== "outputContract" && typeof value !== "function")
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
  );
}

/** The first evidence alias the prompt allows (its list follows the words "evidence aliases"). */
const firstAlias = (prompt: string) => /evidence aliases[^[]*\["(c\d+)"/u.exec(prompt)?.[1] ?? "c1";

/**
 * A writer that answers every call. The run's first extraction call answers truncated JSON, so the
 * repair request is recorded too; every other extraction answers one entity citing the first alias
 * its prompt allows.
 */
function recordingWriter(requests: RecordedKnowledgeRequest[]) {
  let extractionCalls = 0;
  return vi.fn(async (task: string, prompt: string, context: Record<string, unknown>) => {
    requests.push({
      task,
      prompt,
      context: contextView(context),
      outputContract: contractView(context.outputContract as AiOutputContract | undefined)
    });
    const operation = String(context.operation ?? "");
    let output: unknown;
    if (task === "summarization")
      output = JSON.stringify({ summary: `Summary ${requests.length}.`, concepts: [] });
    else if (
      operation.startsWith("graph_") &&
      !operation.endsWith("_repair") &&
      extractionCalls++ === 0
    )
      output = "{";
    else
      output = JSON.stringify({
        entities: [
          {
            key: "e1",
            type: "Concept",
            canonicalName: `Entity ${requests.length}`,
            identityDescription: "A concept defined in the supplied evidence.",
            aliases: [],
            confidence: 0.9,
            evidenceChunkIds: [firstAlias(prompt)]
          }
        ],
        relations: []
      });
    return {
      taskType: task,
      output,
      providerId: "fixture",
      modelId: "fixture",
      runtime: "fixture",
      durationMs: 1,
      aiTaskRunId: `00000000-0000-4000-8000-${String(requests.length).padStart(12, "0")}`,
      profileId: "profile-1",
      outputLanguage: "en"
    };
  });
}

/** One monitoring operation a stage traced: its name, its context and its details. */
export interface RecordedKnowledgeTrace {
  operation: string;
  context: Record<string, unknown>;
  details: Record<string, unknown>;
}

/** The path a run takes: where the writers run, and whether the extraction pin is set. */
export type KnowledgeRequestPath = "remote" | "local" | "unrouted" | "pinned";

/** The window a remote route states by default: Codex's. */
export const remoteRouteCapacity = {
  contextWindow: 272_000,
  maxOutputTokens: 32_000,
  source: "provider",
  local: false
} as const;

/** What the AI service states about its routes on each path. */
function routeAnswers(
  path: KnowledgeRequestPath,
  remoteCapacity: { contextWindow: number; maxOutputTokens: number } = remoteRouteCapacity
): Partial<AiService> {
  if (path === "unrouted") return {};
  const locality = path === "local" ? "local" : "remote";
  return {
    taskRouteLocality: (async () => locality) as AiService["taskRouteLocality"],
    // A Codex-sized window on a remote route, a local model's on a local one.
    taskRouteCapacity: (async () =>
      locality === "remote"
        ? { ...remoteRouteCapacity, ...remoteCapacity }
        : {
            contextWindow: 32_768,
            maxOutputTokens: 4_096,
            source: "profile",
            local: true
          }) as AiService["taskRouteCapacity"]
  };
}

/**
 * Runs the summary and graph stages of the synthetic library on one path and returns every request
 * in the order it was made: the chapter's summary (a map of two calls and a reduction), the short
 * source's summary (one call), the chapter's graph over its passages (the first answer repaired), the
 * chapter's graph with the optional notes pass, and the root's catalog graph.
 */
export async function recordKnowledgeRequests(
  repositories: KnowledgeRequestRepositories,
  path: KnowledgeRequestPath,
  extraOptions: Partial<KnowledgeServiceOptions> = {},
  /** When given, the monitoring operations the stages trace are recorded here, in order. */
  traces?: RecordedKnowledgeTrace[],
  /** A remote route that states a smaller window than Codex's (a source past the one-call budget). */
  remoteCapacity?: { contextWindow: number; maxOutputTokens: number }
): Promise<RecordedKnowledgeRequest[]> {
  const requests: RecordedKnowledgeRequest[] = [];
  const service = new KnowledgeService({
    getPool: () => ({}) as PgPool,
    aiService: {
      runDefaultTask: recordingWriter(requests),
      ...routeAnswers(path, remoteCapacity),
      ...(traces
        ? {
            traceOperation: async (
              operation: string,
              context: Record<string, unknown>,
              work: () => Promise<unknown>,
              details: Record<string, unknown> = {}
            ) => {
              traces.push({ operation, context, details });
              return work();
            }
          }
        : {})
    } as unknown as AiService,
    userDataPath: "/tmp/memora-test",
    getStorageSettings: async () => ({}) as never,
    getUploadedFilesBasePath: async () => null,
    getContentLanguage: async () => "pt-BR",
    ...extraOptions
  });
  setExtractionPin(path === "pinned");
  try {
    const { chapter, note } = knowledgeRequestSources;
    useKnowledgeRequestSource(repositories, "chapter");
    await service.summarizeSource(chapter.source.id, chapter.document);
    useKnowledgeRequestSource(repositories, "note");
    await service.summarizeSource(note.source.id, note.document);
    useKnowledgeRequestSource(repositories, "chapter");
    await service.generateKnowledgeGraph(chapter.source.id, chapter.document);
    await service.generateKnowledgeGraph(chapter.source.id, chapter.document, {
      includeAtomicNotesGraph: true
    });
    await service.generateCatalogKnowledgeGraph(chapter.source.id, chapter.document);
  } finally {
    setExtractionPin(false);
  }
  return requests;
}

/** The text a snapshot file holds: the requests as indented JSON, one file per path. */
export function knowledgeRequestSnapshot(requests: readonly RecordedKnowledgeRequest[]): string {
  return `${JSON.stringify(requests, null, 2)}\n`;
}
