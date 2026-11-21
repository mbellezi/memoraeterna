import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import {
  ArmExportError,
  armExportSchema,
  exportQueries,
  isRankerRow,
  parseArmExport,
  readArmExport,
  type Db
} from "./ingestion-ab-export.ts";

/** Invented rows for a two-root library: root A holds two chapters, root B is one document. */
function fakeDb(overrides: Partial<Record<keyof typeof exportQueries, unknown[]>> = {}) {
  const asked: string[] = [];
  const rows: Record<keyof typeof exportQueries, unknown[]> = {
    tree: [
      { id: "ra", parentId: null, title: "Root A", rootId: "ra", chunks: 0, chunkChars: [] },
      { id: "a1", parentId: "ra", title: "One", rootId: "ra", chunks: 2, chunkChars: [1500, 900] },
      { id: "a2", parentId: "ra", title: "Two", rootId: "ra", chunks: 1, chunkChars: [2400] },
      { id: "rb", parentId: null, title: "Root B", rootId: "rb", chunks: 1, chunkChars: [700] }
    ],
    calls: [
      {
        id: "c1",
        taskType: "knowledge-graph-generation",
        status: "succeeded",
        isRepair: false,
        lane: "remote:codex",
        deadlineOutcome: "met",
        durationMs: 1200,
        inputTokens: 900,
        outputTokens: 120,
        error: null,
        jobId: null,
        startedAt: "2026-11-21T00:00:01.000Z",
        operation: "graph_source_chunks",
        sources: [{ id: "a1", title: "One" }],
        provider: "openai-codex",
        modelId: "gpt-test",
        replayed: false
      },
      {
        id: "c2",
        taskType: "reranking",
        status: "succeeded",
        isRepair: false,
        lane: "local",
        deadlineOutcome: null,
        durationMs: 40,
        inputTokens: null,
        outputTokens: null,
        error: null,
        jobId: "j1",
        startedAt: new Date("2026-11-21T00:00:02.000Z"),
        operation: "relation_decide",
        sources: [],
        replayed: true
      },
      {
        id: "c3",
        taskType: "structured-output",
        status: "failed",
        isRepair: true,
        lane: "remote:codex",
        deadlineOutcome: "aborted",
        durationMs: 90_000,
        inputTokens: 10,
        outputTokens: null,
        error: "x".repeat(500),
        jobId: null,
        startedAt: "2026-11-21T00:00:03.000Z",
        operation: null,
        sources: null,
        replayed: null
      }
    ],
    jobs: [{ jobId: "j1", sourceItemId: "a2" }],
    entities: [
      {
        id: "e1",
        type: "person",
        canonicalName: "Ada",
        normalizedName: "ada",
        aliases: ["A. Lovelace", 7]
      },
      { id: "e2", type: "work", canonicalName: "Engine", normalizedName: null, aliases: null }
    ],
    mentions: [
      { sourceItemId: "a1", entityId: "e1" },
      { sourceItemId: "rb", entityId: "e2" }
    ],
    entityRelations: [
      { sourceItemId: "a1", subjectEntityId: "e1", predicate: "wrote_about", objectEntityId: "e2" }
    ],
    summaries: [
      { sourceItemId: "a1", text: "A summary." },
      { sourceItemId: "a2", text: "   " },
      { sourceItemId: "ra", text: null },
      { sourceItemId: "rb", text: "Another." }
    ],
    stages: [
      {
        sourceItemId: "a1",
        stage: "sourceMatching",
        status: "skipped",
        skipReason: "waiting_for_decider"
      }
    ],
    fingerprints: [{ fingerprint: "fp-1" }],
    noteRelations: [{ count: 4 }],
    windowReceipts: [
      {
        sourceItemId: "a1",
        maxInputCharacters: "10500",
        promptVersion: "knowledge-graph-window-v1"
      }
    ],
    windowCoverage: [
      {
        operations: 2,
        receiptsWithoutCoverage: 0,
        windows: 5,
        passages: 9,
        coverageRepairs: 1,
        unaccountedPassages: 0
      }
    ],
    ...overrides
  };
  const db: Db = {
    async query(text: string) {
      asked.push(text);
      const name = (Object.keys(exportQueries) as Array<keyof typeof exportQueries>).find(
        (key) => exportQueries[key] === text
      );
      if (!name) throw new Error(`unexpected statement: ${text.slice(0, 40)}`);
      return { rows: rows[name] as never[] };
    }
  };
  return { db, asked };
}

const input = {
  roots: [
    { key: "root-a", sourceItemId: "ra" },
    { key: "root-b", sourceItemId: "rb" }
  ],
  startedAt: new Date("2026-11-21T00:00:00.000Z"),
  database: { host: "127.0.0.1", port: 64700, name: "arm" },
  now: () => new Date("2026-11-21T01:00:00.000Z")
};

describe("the arm export", () => {
  it("keys sources by a stable path: the root's manifest key, then the titles below it", async () => {
    const { db } = fakeDb();
    const exported = await readArmExport(db, input);
    expect(exported.tree.map((node) => [node.path, node.parentId, node.key, node.chunks])).toEqual([
      ["root-a", null, "root-a", 0],
      ["root-a/One", "ra", null, 2],
      ["root-a/Two", "ra", null, 1],
      ["root-b", null, "root-b", 1]
    ]);
    expect(exported.tree[1]!.chunkChars).toEqual([1500, 900]);
    expect(() => armExportSchema.parse(exported)).not.toThrow();
    expect(parseArmExport(JSON.parse(JSON.stringify(exported)))).toEqual(exported);
  });

  it("reads calls with their sources, their job's source, the ranker flag and the replay mark", async () => {
    const exported = await readArmExport(fakeDb().db, input);
    const [graph, decide, failed] = exported.calls;
    expect(graph).toMatchObject({
      operation: "graph_source_chunks",
      sources: ["a1"],
      replayed: false,
      isRepair: false,
      provider: "openai-codex",
      modelId: "gpt-test",
      lane: "remote:codex",
      deadlineOutcome: "met"
    });
    // An empty-sources row is attributed through its job.
    expect(decide).toMatchObject({
      sources: [],
      jobSourceItemId: "a2",
      ranker: true,
      replayed: true,
      startedAt: "2026-11-21T00:00:02.000Z"
    });
    // A missing monitoring row leaves a null operation, no sources and not replayed; the error is cut.
    expect(failed).toMatchObject({
      operation: null,
      sources: [],
      // No monitoring row: it is not known whether the call was served, and the tools never read it as live.
      replayed: null,
      status: "failed",
      isRepair: true
    });
    expect(failed!.error).toHaveLength(300);
    expect(failed).not.toHaveProperty("jobSourceItemId");
  });

  it("reads entities (aliases that are text only), mentions by path, relations, summaries and stages", async () => {
    const exported = await readArmExport(fakeDb().db, input);
    expect(exported.entities).toEqual([
      {
        id: "e1",
        type: "person",
        canonicalName: "Ada",
        normalizedName: "ada",
        aliases: ["A. Lovelace"]
      },
      { id: "e2", type: "work", canonicalName: "Engine", normalizedName: null, aliases: [] }
    ]);
    expect(exported.mentions).toEqual([
      { path: "root-a/One", entityId: "e1" },
      { path: "root-b", entityId: "e2" }
    ]);
    expect(exported.entityRelations).toEqual([
      { path: "root-a/One", subjectEntityId: "e1", predicate: "wrote_about", objectEntityId: "e2" }
    ]);
    // An empty or null summary is no summary.
    expect(exported.summaries.map((summary) => summary.path)).toEqual(["root-a/One", "root-b"]);
    expect(exported.stages).toEqual([
      {
        path: "root-a/One",
        stage: "sourceMatching",
        status: "skipped",
        skipReason: "waiting_for_decider"
      }
    ]);
    expect(exported.graphPromptFingerprints).toEqual(["fp-1"]);
    expect(exported.noteRelations).toBe(4);
    expect(exported.windowReceipts).toEqual([
      { path: "root-a/One", maxInputCharacters: 10500, promptVersion: "knowledge-graph-window-v1" }
    ]);
    expect(exported.windowCoverage).toEqual({
      operations: 2,
      receiptsWithoutCoverage: 0,
      windows: 5,
      passages: 9,
      coverageRepairs: 1,
      failedCoverageRepairs: 0,
      unaccountedPassages: 0,
      droppedEntitiesAtBounds: 0,
      droppedRelationsAtBounds: 0
    });
    expect(exported.startedAt).toBe("2026-11-21T00:00:00.000Z");
    expect(exported.exportedAt).toBe("2026-11-21T01:00:00.000Z");
  });

  it("runs only reads", async () => {
    const { db, asked } = fakeDb();
    await readArmExport(db, input);
    expect(asked.length).toBeGreaterThan(8);
    for (const statement of asked) {
      expect(statement.trimStart()).toMatch(/^(select|with)\b/iu);
      expect(statement).not.toMatch(/\b(insert|update|delete|drop|alter|truncate|create)\b/iu);
    }
  });

  it("refuses what the tools could not align or trust", async () => {
    await expect(readArmExport(fakeDb().db, { ...input, roots: [] })).rejects.toThrow(
      /no root source/
    );
    await expect(
      readArmExport(fakeDb().db, { ...input, roots: [{ key: "ghost", sourceItemId: "zz" }] })
    ).rejects.toThrow(/root ghost is not in the database/);
    const twins = fakeDb({
      tree: [
        { id: "ra", parentId: null, title: "Root A", rootId: "ra", chunks: 0, chunkChars: [] },
        { id: "a1", parentId: "ra", title: "Same", rootId: "ra", chunks: 1, chunkChars: [1] },
        { id: "a2", parentId: "ra", title: "Same", rootId: "ra", chunks: 1, chunkChars: [1] }
      ]
    });
    await expect(
      readArmExport(twins.db, { ...input, roots: [{ key: "root-a", sourceItemId: "ra" }] })
    ).rejects.toThrow(/share the path root-a\/Same/);
    const stray = fakeDb({ mentions: [{ sourceItemId: "elsewhere", entityId: "e1" }] });
    await expect(readArmExport(stray.db, input)).rejects.toThrow(/outside the run/);
  });

  it("reads the coverage from the receipts under the very keys the product writes there", () => {
    // The product persists the coverage on every window receipt (`metadata.window.coverage`, no debug gate) from the
    // object it also traces: a key renamed there must break this, not silently read as zero.
    const product = readFileSync(
      resolve(import.meta.dirname, "../../apps/desktop/src/main/services/knowledge-service.ts"),
      "utf8"
    );
    const block = /const windowCoverage = \{([^}]*)\};/u.exec(product)?.[1] ?? "";
    const written = [...block.matchAll(/^\s*(\w+):/gmu)].map((match) => match[1]);
    expect(written).toEqual(
      expect.arrayContaining([
        "windows",
        "passages",
        "coverage_repairs",
        "failed_coverage_repairs",
        "unaccounted_passages",
        "dropped_entities_at_bounds",
        "dropped_relations_at_bounds"
      ])
    );
    expect(product).toMatch(/window: \{[^]*?coverage: windowCoverage/u);
    const read = [...exportQueries.windowCoverage.matchAll(/'coverage'->>'(\w+)'/gu)].map(
      (match) => match[1]
    );
    expect(read.sort()).toEqual(written.filter((key) => key !== "unaccounted_chunk_ids").sort());
    expect(exportQueries.windowCoverage).toContain("from knowledge_generations");
    expect(exportQueries.windowCoverage).not.toContain("monitoring_operations");
  });

  it("refuses a file that is not an arm export", () => {
    expect(() => parseArmExport({ format: "other" })).toThrow(ArmExportError);
    expect(() => parseArmExport({ format: "other" })).toThrow(/memora-ab-arm-export/);
  });

  it("calls a reranking call off a remote lane a ranker, and nothing else", () => {
    expect(isRankerRow({ taskType: "reranking", lane: "local" })).toBe(true);
    expect(isRankerRow({ taskType: "reranking", lane: null })).toBe(true);
    expect(isRankerRow({ taskType: "reranking", lane: "remote:codex" })).toBe(false);
    expect(isRankerRow({ taskType: "embedding", lane: "local" })).toBe(false);
  });
});
