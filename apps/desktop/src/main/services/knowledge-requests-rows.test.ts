import { beforeEach, describe, expect, it, vi } from "vitest";

import type { KnowledgeRequestRepositories } from "./__fixtures__/knowledge-request-repositories.js";
import {
  recordKnowledgeRequests,
  type KnowledgeRequestPath,
  type RecordedKnowledgeTrace
} from "./__fixtures__/knowledge-requests.js";
import {
  stageFingerprintVariants,
  storedKnowledgeRows,
  storedRowsSnapshot
} from "./__fixtures__/knowledge-rows.js";

/**
 * The rows the summary and graph stages store, beside the requests (F6 T183 review FP-2): graph
 * extractions with their receipts, knowledge generations, source summaries, source updates and
 * monitoring operations, per path, and the stage fingerprints an ingestion run stores in
 * `input_hashes.promptFingerprints`. The snapshots were recorded on 5d1c2c19's product code (the
 * merge base, before the levers), so with the levers off every stored value stays byte for byte
 * what it was; `knowledge-requests-windowed.test.ts` holds the levers-on side against these files.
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

beforeEach(() => {
  vi.clearAllMocks();
});

describe("the rows the summary and graph stages store, as recorded", () => {
  it.each([
    "remote",
    "local",
    "unrouted",
    "pinned"
  ] as const satisfies readonly KnowledgeRequestPath[])(
    "stores the recorded rows on the %s path",
    async (path) => {
      const traces: RecordedKnowledgeTrace[] = [];
      await recordKnowledgeRequests(mocks(), path, {}, traces);
      const rows = storedKnowledgeRows(mocks(), traces);
      // Three graph extractions (passages, passages and notes, catalog), each with today's stage
      // fingerprint for a provider without a fragment, version v8, 12/12 caps and no window block.
      expect(rows.graphExtractions).toHaveLength(3);
      for (const extraction of rows.graphExtractions as Array<{
        generationReceipt: { metadata: Record<string, unknown> };
      }>) {
        const metadata = extraction.generationReceipt.metadata;
        expect(metadata.promptFingerprint).toBe(
          "e855fbd201ccc92c4a77d9338f87d5816bf69ac042b4e266e5cf55305cb89a94"
        );
        expect(metadata.promptVersion).toBe("knowledge-graph-v8");
        expect(metadata.batchLimits).toEqual({ maxEntities: 12, maxRelations: 12 });
        expect(metadata).not.toHaveProperty("window");
      }
      expect(rows.monitoringOperations.map((trace) => trace.operation)).not.toContain(
        "graph_window_coverage"
      );
      await expect(storedRowsSnapshot(rows)).toMatchFileSnapshot(
        `./__snapshots__/knowledge-requests/${path}.rows.json`
      );
    }
  );

  it("keeps the stage fingerprints an ingestion run stores", async () => {
    await expect(storedRowsSnapshot(stageFingerprintVariants())).toMatchFileSnapshot(
      "./__snapshots__/knowledge-requests/stage-fingerprints.json"
    );
  });
});
