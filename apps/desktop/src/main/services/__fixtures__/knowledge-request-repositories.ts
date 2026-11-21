// The repositories the summary and graph stages read and write, as mocks a test hands
// `vi.mock("@app/db")`. Kept apart from the request fixture: a mock factory may load this module,
// which depends on nothing the factory replaces.
import { vi } from "vitest";

export function knowledgeRequestRepositories() {
  return {
    sources: { findById: vi.fn(), update: vi.fn() },
    documents: { findById: vi.fn() },
    chunks: { listByDocument: vi.fn() },
    notes: { listGraphInputsBySourceItem: vi.fn() },
    graph: { replaceSourceExtraction: vi.fn(), projectSource: vi.fn() },
    hierarchy: { ensureCurrentDocumentRevision: vi.fn(), createKnowledgeGeneration: vi.fn() },
    summaries: { create: vi.fn(), clearCurrent: vi.fn() }
  };
}
export type KnowledgeRequestRepositories = ReturnType<typeof knowledgeRequestRepositories>;
