import { beforeEach, describe, expect, it, vi } from "vitest";

import type { KnowledgeRequestRepositories } from "./__fixtures__/knowledge-request-repositories.js";
import {
  knowledgeRequestSnapshot,
  recordKnowledgeRequests,
  type KnowledgeRequestPath
} from "./__fixtures__/knowledge-requests.js";

/**
 * The request snapshots of the summary and graph stages (F6 T183, D18): every request the stages
 * hand the AI service for one synthetic library, per path, with the shipped defaults (T211, D55:
 * one-call summaries on a remote writer, windowed extraction off). The local, unrouted and pinned
 * files are byte for byte as recorded before the levers existed; the remote file differs from
 * `remote-levers-off.json` (the same path with every lever off, `knowledge-requests-windowed.test.ts`)
 * only in its summary requests. A change that moves one moves a cassette key.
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

/** The summary requests of the chapter and of the short source: a remote writer's budget holds the chapter in one call. */
const summaryOperations = (path: KnowledgeRequestPath) =>
  path === "remote"
    ? ["summary", "summary"]
    : ["summary_map", "summary_map", "summary_reduce", "summary"];

describe("the requests of the summary and graph stages, as recorded", () => {
  it.each([
    "remote",
    "local",
    "unrouted",
    "pinned"
  ] as const satisfies readonly KnowledgeRequestPath[])(
    "hands the AI service the recorded requests on the %s path",
    async (path) => {
      const requests = await recordKnowledgeRequests(mocks(), path);
      // The chapter's map (two calls) and reduction, or one call on a remote writer; the short
      // source's one call, the passage graph (five batches, the first repaired), the same with the
      // notes pass, and the catalog graph.
      expect(requests.map((request) => request.context.operation)).toEqual([
        ...summaryOperations(path),
        "graph_source_chunks",
        "graph_source_chunks_repair",
        ...Array<string>(4).fill("graph_source_chunks"),
        ...Array<string>(5).fill("graph_source_chunks"),
        "graph_atomic_notes",
        "graph_catalog_metadata"
      ]);
      await expect(knowledgeRequestSnapshot(requests)).toMatchFileSnapshot(
        `./__snapshots__/knowledge-requests/${path}.json`
      );
    }
  );
});
