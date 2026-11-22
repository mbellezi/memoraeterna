import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultIngestionLevers, defaultKnowledgeGraphBatching } from "@app/domain";
import type { PgPool } from "@app/db";

import type { AiService } from "./ai-service.js";
import {
  defaultIngestionConfig,
  ingestionConfigForRun,
  type IngestionConfig
} from "../config/ingestion-levers.js";
import type { KnowledgeRequestRepositories } from "./__fixtures__/knowledge-request-repositories.js";
import {
  knowledgeRequestSnapshot,
  knowledgeRequestSources,
  recordKnowledgeRequests,
  useKnowledgeRequestSource,
  type KnowledgeRequestPath,
  type RecordedKnowledgeTrace
} from "./__fixtures__/knowledge-requests.js";
import {
  recordedKnowledgeFile,
  stageFingerprintVariants,
  storedKnowledgeRows,
  storedRowsSnapshot
} from "./__fixtures__/knowledge-rows.js";
import { KnowledgeService } from "./knowledge-service.js";
import { knowledgeGraphWindowPromptVersion } from "./knowledge-processing.js";
import { summaryBudget } from "./summary-batching.js";
import { capturePromptPin, promptFingerprint, windowedGraphPromptIds } from "./prompt-runtime.js";

/**
 * The windowed extraction and the one-call summaries behind their flags (F6 T183, D15). With the
 * flags off (the control arm, stated), every request equals the snapshot recorded before the levers
 * existed (`remote-levers-off.json`, and the other paths' files); the shipped defaults (T211, D55:
 * one-call summaries on, windows off) change only a remote writer's summary requests
 * (`knowledge-requests.test.ts` records them); with both on, a remote writer's requests change as
 * recorded here and a local, unrouted or pinned path stays as it was.
 */

const repositories = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("@app/db", async (original) => {
  const { knowledgeRequestRepositories: create } =
    await import("./__fixtures__/knowledge-request-repositories.js");
  const mocks = create();
  repositories.current = mocks;
  return {
    ...(await original<typeof import("@app/db")>()),
    createSourceItemRepository: () => mocks.sources,
    createDocumentRepository: () => mocks.documents,
    createChunkRepository: () => mocks.chunks,
    createAtomicNoteRepository: () => mocks.notes,
    createKnowledgeGraphRepository: () => mocks.graph,
    createHierarchicalIngestionRepository: () => mocks.hierarchy,
    createSourceSummaryRepository: () => mocks.summaries,
    createRelationTypeRepository: () => ({ findExact: async () => new Map() }),
    createEntityIdentityRepository: () => ({})
  };
});
// Identity and relation types resolve after extraction and are covered by their own tests.
vi.mock("./entity-identity-resolution.js", () => ({
  createEntityIdentityResolver: () => async (batches: unknown) => batches
}));
vi.mock("./relation-type-resolution.js", async (original) => ({
  ...(await original<typeof import("./relation-type-resolution.js")>()),
  createRelationTypeResolver: () => async (batches: unknown) => batches
}));

const mocks = () => repositories.current as KnowledgeRequestRepositories;

const recorded = (path: string) =>
  readFile(
    fileURLToPath(new URL(`./__snapshots__/knowledge-requests/${path}.json`, import.meta.url)),
    "utf8"
  );

const leversOn = (batching = defaultKnowledgeGraphBatching): IngestionConfig => ({
  levers: {
    ...defaultIngestionLevers,
    windowedExtraction: { enabled: true },
    summaryOneCallOnRemote: { enabled: true }
  },
  batching
});

const paths = ["remote", "local", "unrouted", "pinned"] as const;

/** The control arm: every lever off, as before F6 (the DEV tooling's `MEMORA_GRAPH_WINDOW=off`). */
const leversOff = (): IngestionConfig =>
  ingestionConfigForRun({ MEMORA_GRAPH_WINDOW: "off" }, { isPackaged: false });

/** The file holding a path's requests with every lever off. */
const recordedLeversOff = (path: KnowledgeRequestPath) =>
  recorded(path === "remote" ? "remote-levers-off" : path);

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("with the shipped defaults, only a remote writer's summary requests differ", () => {
  it.each(paths)("states the typed defaults on the %s path", async (path) => {
    const requests = await recordKnowledgeRequests(mocks(), path, {
      ingestionConfig: defaultIngestionConfig
    });
    expect(knowledgeRequestSnapshot(requests)).toBe(await recorded(path));
  });

  it.each(["local", "unrouted", "pinned"] as const)(
    "leaves the %s path as it was before the levers existed",
    async (path) => {
      const requests = await recordKnowledgeRequests(mocks(), path);
      expect(knowledgeRequestSnapshot(requests)).toBe(await recordedLeversOff(path));
    }
  );

  it("takes the remote path's summaries in one call and nothing else changes in its requests", async () => {
    const shipped = await recordKnowledgeRequests(mocks(), "remote");
    const control = await recordKnowledgeRequests(mocks(), "remote", {
      ingestionConfig: leversOff()
    });
    const withoutSummaries = (requests: typeof shipped) =>
      requests.filter((request) => !String(request.context.operation).startsWith("summary"));
    expect(knowledgeRequestSnapshot(withoutSummaries(shipped))).toBe(
      knowledgeRequestSnapshot(withoutSummaries(control))
    );
    expect(
      control.filter((request) => String(request.context.operation).startsWith("summary"))
    ).toHaveLength(4);
    expect(
      shipped
        .filter((request) => String(request.context.operation).startsWith("summary"))
        .map((request) => request.context.operation)
    ).toEqual(["summary", "summary"]);
  });
});

describe("a source past the one-call budget, on the remote route with the shipped defaults", () => {
  // A remote route stating a small window: its prompt budget is 7,566 bytes, so the chapter (about
  // 14,000 bytes) does not fit in one call and is summarized as before: budget-sized maps, then the
  // reduction, whose budget is the same writer's.
  const smallWindow = { contextWindow: 11_000, maxOutputTokens: 1_000 };

  it("maps the chapter in budget-sized groups and reduces them; the short source stays one call", async () => {
    const budget = summaryBudget({ ...smallWindow, source: "provider" }).bytes;
    expect(budget).toBe(7_566);
    const requests = await recordKnowledgeRequests(mocks(), "remote", {}, undefined, smallWindow);
    const summaries = requests.filter((request) =>
      String(request.context.operation).startsWith("summary")
    );
    const operations = summaries.map((request) => request.context.operation);
    expect(operations.at(-1)).toBe("summary");
    expect(operations.at(-2)).toBe("summary_reduce");
    const maps = summaries.filter((request) => request.context.operation === "summary_map");
    expect(maps.length).toBeGreaterThanOrEqual(2);
    for (const request of maps)
      expect(Buffer.byteLength(request.prompt, "utf8")).toBeLessThanOrEqual(budget);
    expect(maps.flatMap((request) => request.context.chunkIds as string[])).toEqual(
      knowledgeRequestSources.chapter.chunks.map((chunk) => chunk.id)
    );
    await expect(knowledgeRequestSnapshot(summaries)).toMatchFileSnapshot(
      "./__snapshots__/knowledge-requests/remote-past-budget-summaries.json"
    );
  });
});

describe("with every lever off, the recorded requests byte for byte", () => {
  it.each(paths)(
    "states the control arm (MEMORA_GRAPH_WINDOW=off) on the %s path",
    async (path) => {
      const requests = await recordKnowledgeRequests(mocks(), path, {
        ingestionConfig: leversOff()
      });
      expect(knowledgeRequestSnapshot(requests)).toBe(await recordedLeversOff(path));
    }
  );

  it("ignores the knob when a service is given no configuration (the product's case)", async () => {
    vi.stubEnv("MEMORA_GRAPH_WINDOW", "10500");
    const requests = await recordKnowledgeRequests(mocks(), "remote");
    expect(knowledgeRequestSnapshot(requests)).toBe(await recorded("remote"));
  });
});

describe("with the flags on", () => {
  it.each(["local", "unrouted", "pinned"] as const)(
    "leaves every request and every stored row of the %s path as recorded",
    async (path) => {
      const traces: RecordedKnowledgeTrace[] = [];
      const requests = await recordKnowledgeRequests(
        mocks(),
        path,
        { ingestionConfig: leversOn() },
        traces
      );
      expect(knowledgeRequestSnapshot(requests)).toBe(await recorded(path));
      expect(storedRowsSnapshot(storedKnowledgeRows(mocks(), traces))).toBe(
        await recordedKnowledgeFile(`${path}.rows.json`)
      );
    }
  );

  it("stores today's stage fingerprint on a window-made graph, with the window's own beside it", async () => {
    const traces: RecordedKnowledgeTrace[] = [];
    await recordKnowledgeRequests(mocks(), "remote", { ingestionConfig: leversOn() }, traces);
    const rows = storedKnowledgeRows(mocks(), traces);
    const receipts = (
      rows.graphExtractions as Array<{ generationReceipt: { metadata: Record<string, unknown> } }>
    ).map((extraction) => extraction.generationReceipt.metadata);
    // Passages in windows (twice: alone and with the notes pass), then the catalog header in a batch.
    expect(receipts.map((metadata) => "window" in metadata)).toEqual([true, true, false]);
    for (const metadata of receipts)
      expect(metadata.promptFingerprint).toBe(
        "e855fbd201ccc92c4a77d9338f87d5816bf69ac042b4e266e5cf55305cb89a94"
      );
    expect((receipts[0]!.window as { promptFingerprint: string }).promptFingerprint).toBe(
      promptFingerprint(windowedGraphPromptIds, capturePromptPin(), ["fixture"])
    );
    // The coverage this fixture leaves (one entity per call) is stored, chunk by chunk.
    const coverage = (receipts[0]!.window as { coverage: Record<string, unknown> }).coverage;
    expect(coverage).toMatchObject({ windows: 2, passages: 9, coverage_repairs: 2 });
    expect(coverage.unaccounted_chunk_ids).toHaveLength(coverage.unaccounted_passages as number);
    expect(
      traces.filter((trace) => trace.operation === "graph_window_coverage").map((t) => t.details)
    ).toEqual([coverage, coverage]);
    expect(storedRowsSnapshot(stageFingerprintVariants())).toBe(
      await recordedKnowledgeFile("stage-fingerprints.json")
    );
  });

  it("groups a remote writer's summaries by its budget and its passages in windows", async () => {
    const requests = await recordKnowledgeRequests(mocks(), "remote", {
      ingestionConfig: leversOn()
    });
    // The chapter's summary in one call (13,500 characters fit a remote budget); the short source's
    // as before; the chapter's passages in two windows (six passages, then three), the first answer
    // repaired whole, each window then asked once for its unaccounted passages; the same with the
    // notes pass, whose notes keep their batch; the catalog graph unchanged.
    expect(requests.map((request) => request.context.operation)).toEqual([
      "summary",
      "summary",
      "graph_source_chunks",
      "graph_source_chunks_repair",
      "graph_source_chunks_repair",
      "graph_source_chunks",
      "graph_source_chunks_repair",
      "graph_source_chunks",
      "graph_source_chunks_repair",
      "graph_source_chunks",
      "graph_source_chunks_repair",
      "graph_atomic_notes",
      "graph_catalog_metadata"
    ]);
    const graph = requests.filter((request) => request.context.operation === "graph_source_chunks");
    for (const request of graph) {
      expect(request.context.promptVersion).toBe(knowledgeGraphWindowPromptVersion);
      expect(request.outputContract?.name).toBe("knowledge_graph_window");
      expect(request.outputContract?.remoteSchema).not.toBeNull();
      expect(request.outputContract?.grammarSchema).toBeNull();
    }
    expect(graph.map((request) => (request.context.chunkIds as string[]).length)).toEqual([
      6, 3, 6, 3
    ]);
    await expect(knowledgeRequestSnapshot(requests)).toMatchFileSnapshot(
      "./__snapshots__/knowledge-requests/windowed-remote.json"
    );
  });

  it("takes the ladder's 7,000-character window under MEMORA_GRAPH_WINDOW=7000", async () => {
    const requests = await recordKnowledgeRequests(mocks(), "remote", {
      ingestionConfig: ingestionConfigForRun({ MEMORA_GRAPH_WINDOW: "7000" }, { isPackaged: false })
    });
    const first = requests.filter(
      (request) =>
        request.context.operation === "graph_source_chunks" &&
        request.context.promptVersion === knowledgeGraphWindowPromptVersion
    );
    expect(first.map((request) => (request.context.chunkIds as string[]).length)).toEqual([
      4, 4, 1, 4, 4, 1
    ]);
    expect(first[0]?.prompt).toContain("at most 24 entities and 24 relations");
  });
});

/**
 * A golden-small-like root end to end (golden-small averages about 20 chunks per root, up to 2,400
 * characters each): summary and graph against a fake remote writer that accounts for every passage
 * it is shown, flag off and flag on, through the service with its repositories faked.
 */
describe("a golden-small-like source end to end against a fake remote", () => {
  const prose = (seed: number) =>
    Array.from(
      { length: 200 },
      (_unused, index) => ["memória", "retrieval", "sono", "interval"][(seed + index) % 4]
    ).join(" ");
  const chunks = Array.from({ length: 20 }, (_unused, index) => ({
    id: `5a1c2d3e-0000-4000-8000-00000000${String(4_000 + index).padStart(4, "0")}`,
    chunkIndex: index,
    content: `Trecho ${index + 1}. ${prose(index)}`,
    sourceSpanId: null
  }));
  const { source, document } = knowledgeRequestSources.chapter;

  const aliasesOf = (prompt: string): string[] => {
    const match = /evidence aliases (\[[^\]]*\])/u.exec(prompt);
    if (match) return JSON.parse(match[1]!) as string[];
    return [
      ...new Set([...prompt.matchAll(/evidence=([c\d,]+)/gu)].flatMap((m) => m[1]!.split(",")))
    ];
  };

  const run = async (ingestionConfig: IngestionConfig) => {
    useKnowledgeRequestSource(mocks(), "chapter");
    mocks().chunks.listByDocument.mockResolvedValue(chunks.map((chunk) => ({ ...chunk })));
    mocks().documents.findById.mockResolvedValue({
      id: document,
      sourceItemId: source.id,
      contentHash: "hash-golden-like",
      canonicalMarkdown: chunks.map((chunk) => chunk.content).join("\n\n"),
      metadata: {}
    });
    const operations: string[] = [];
    const traces: Array<{ operation: string; details: Record<string, unknown> }> = [];
    const service = new KnowledgeService({
      getPool: () => ({}) as PgPool,
      aiService: {
        runDefaultTask: vi.fn(
          async (task: string, prompt: string, context: { operation: string }) => {
            operations.push(context.operation);
            // A window answer writes the strict terms (a null description, `empty`); a batch answer
            // the passage batches' contract.
            const window = prompt.includes("Account for every");
            const output =
              task === "summarization"
                ? JSON.stringify({ summary: "Um resumo.", concepts: [] })
                : JSON.stringify({
                    entities: aliasesOf(prompt).map((alias) => ({
                      key: `e_${alias}`,
                      type: "Concept",
                      canonicalName: `Conceito ${alias}`,
                      identityDescription: "A concept defined in the supplied evidence.",
                      aliases: [],
                      ...(window ? { description: null } : {}),
                      confidence: 0.9,
                      evidenceChunkIds: [alias]
                    })),
                    relations: [],
                    ...(window ? { empty: [] } : {})
                  });
            return {
              taskType: task,
              output,
              providerId: "codex",
              modelId: "remote-writer",
              runtime: "remote",
              durationMs: 1,
              aiTaskRunId: `00000000-0000-4000-8000-${String(operations.length).padStart(12, "0")}`,
              profileId: "profile-1",
              outputLanguage: "pt-BR"
            };
          }
        ),
        taskRouteLocality: async () => "remote",
        taskRouteCapacity: async () => ({
          contextWindow: 272_000,
          maxOutputTokens: 32_000,
          source: "provider",
          local: false
        }),
        traceOperation: vi.fn(
          async (
            operation: string,
            _context: unknown,
            work: () => Promise<unknown>,
            details: Record<string, unknown> = {}
          ) => {
            traces.push({ operation, details });
            return work();
          }
        )
      } as unknown as AiService,
      userDataPath: "/tmp/memora-test",
      getStorageSettings: async () => ({}) as never,
      getUploadedFilesBasePath: async () => null,
      getContentLanguage: async () => "pt-BR",
      ingestionConfig
    });
    const summary = await service.summarizeSource(source.id, document);
    const graph = await service.generateKnowledgeGraph(source.id, document);
    const persisted = mocks().graph.replaceSourceExtraction.mock.calls.at(-1)?.[0] as {
      batches: Array<{ entities: Array<{ evidenceChunkIds: string[] }> }>;
      generationReceipt: { metadata: Record<string, unknown> };
      generation: { aiTaskRunIds: string[] };
    };
    return { operations, traces, summary, graph, persisted };
  };

  it("takes one summary call and per-chunk graph batches with the shipped defaults", async () => {
    const shipped = await run(defaultIngestionConfig);
    expect(shipped.operations.filter((operation) => operation.startsWith("summary"))).toEqual([
      "summary"
    ]);
    expect(
      shipped.operations.filter((operation) => operation === "graph_source_chunks")
    ).toHaveLength(10);
    expect(shipped.persisted.generationReceipt.metadata).not.toHaveProperty("window");
  });

  it("makes fewer calls with the flags on, every passage in the graph and nothing repaired", async () => {
    const off = await run(leversOff());
    const on = await run(leversOn());
    expect(off.summary.generated && on.summary.generated).toBe(true);
    expect(off.graph.generated && on.graph.generated).toBe(true);
    // Off: three summary maps and a reduction, ten passage batches. On: one summary, four windows.
    expect(off.operations.filter((operation) => operation.startsWith("summary"))).toHaveLength(4);
    expect(on.operations.filter((operation) => operation.startsWith("summary"))).toEqual([
      "summary"
    ]);
    expect(off.operations.filter((operation) => operation === "graph_source_chunks")).toHaveLength(
      10
    );
    expect(on.operations.filter((operation) => operation === "graph_source_chunks")).toHaveLength(
      4
    );
    expect(on.operations.some((operation) => operation.endsWith("_repair"))).toBe(false);
    expect(on.operations.length).toBeLessThan(off.operations.length);
    // Every chunk is cited by the stored graph.
    const cited = new Set(
      on.persisted.batches.flatMap((batch) =>
        batch.entities.flatMap((entity) => entity.evidenceChunkIds)
      )
    );
    expect([...cited].sort()).toEqual(chunks.map((chunk) => chunk.id).sort());
    // The receipt names the window, the window prompts' own fingerprint and the coverage; the stage
    // fingerprint stays today's on both runs (the window prompts are outside the stage family).
    const coverage = {
      windows: 4,
      passages: 20,
      coverage_repairs: 0,
      failed_coverage_repairs: 0,
      unaccounted_passages: 0,
      unaccounted_chunk_ids: [],
      dropped_entities_at_bounds: 0,
      dropped_relations_at_bounds: 0
    };
    expect(on.persisted.generationReceipt.metadata.window).toEqual({
      maxInputCharacters: 10_500,
      maxEntities: 36,
      maxRelations: 36,
      promptVersion: knowledgeGraphWindowPromptVersion,
      promptFingerprint: promptFingerprint(windowedGraphPromptIds, capturePromptPin(), ["codex"]),
      coverage
    });
    expect(on.persisted.generationReceipt.metadata.promptFingerprint).toBe(
      off.persisted.generationReceipt.metadata.promptFingerprint
    );
    expect(on.persisted.generationReceipt.metadata.promptFingerprint).toBe(
      "e855fbd201ccc92c4a77d9338f87d5816bf69ac042b4e266e5cf55305cb89a94"
    );
    expect(off.persisted.generationReceipt.metadata).not.toHaveProperty("window");
    expect(on.traces.find((trace) => trace.operation === "graph_window_coverage")?.details).toEqual(
      coverage
    );
    expect(off.traces.some((trace) => trace.operation === "graph_window_coverage")).toBe(false);
    // A window names every call it made: four windows, one call each.
    expect(on.persisted.generation.aiTaskRunIds).toHaveLength(4);
  });
});
