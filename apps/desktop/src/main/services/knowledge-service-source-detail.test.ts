import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PgPool } from "@app/db";

import type { AiService } from "./ai-service.js";
import { KnowledgeService } from "./knowledge-service.js";

// The Source page reads a paper imported in divisions as the tree of its parts (design record 6.2):
// its notes and its connections live in the divisions, so the page asks the repositories for the
// parts too. Without it the page said "Notas 0 · Ainda sem notas desta fonte" under "85 notas".
const mocks = vi.hoisted(() => ({
  notes: { listBySourceItem: vi.fn(), listPreviousVersionNotes: vi.fn() },
  relations: { listBySourceItem: vi.fn() }
}));
vi.mock("@app/db", async (original) => ({
  ...(await original<typeof import("@app/db")>()),
  createSourceItemRepository: () => ({
    findById: async (id: string) => ({
      id,
      parentSourceItemId: null,
      type: "AcademicPaper",
      title: "Replication and Analysis of Ebbinghaus' Forgetting Curve",
      subtitle: null,
      sourceUri: null,
      language: "en",
      summary: null,
      metadata: {},
      updatedAt: new Date("2026-11-16T12:00:00Z")
    })
  }),
  createDocumentRepository: () => ({
    listBySourceItem: async () => [],
    listHistory: async () => []
  }),
  createDocumentAssetRepository: () => ({ listBySourceItem: async () => [] }),
  createAtomicNoteRepository: () => mocks.notes,
  createAtomicNoteRelationRepository: () => mocks.relations,
  createSourceSummaryRepository: () => ({ listBySourceItem: async () => [] }),
  createHierarchicalIngestionRepository: () => ({ getBreadcrumbs: async () => new Map() })
}));

const service = () =>
  new KnowledgeService({
    getPool: () => ({}) as PgPool,
    aiService: {} as AiService,
    userDataPath: "/tmp/test",
    getStorageSettings: async () => ({}) as never,
    getUploadedFilesBasePath: async () => null,
    getContentLanguage: async () => "pt-BR"
  });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.notes.listBySourceItem.mockResolvedValue([]);
  mocks.notes.listPreviousVersionNotes.mockResolvedValue([]);
  mocks.relations.listBySourceItem.mockResolvedValue([]);
});

describe("getSourceDetail", () => {
  it("lists the notes and the connections of the source's parts as its own", async () => {
    const root = "00000000-0000-4000-8000-000000000001";
    await service().getSourceDetail(root);
    expect(mocks.notes.listBySourceItem).toHaveBeenCalledWith(root, { parts: true });
    expect(mocks.notes.listPreviousVersionNotes).toHaveBeenCalledWith(root, { parts: true });
    expect(mocks.relations.listBySourceItem).toHaveBeenCalledWith(root, { parts: true });
  });

  // The page lists what the strip counts: the current notes made from the tree. A note whose
  // passage an edit superseded, or a note of another source that only cites a part, is left out.
  it("lists only the current notes made from the tree, the strip's number", async () => {
    const note = (id: string, current: boolean, madeFromSource: boolean) => ({
      id,
      ownership: "source",
      supersessionStatus: "current",
      title: `Note ${id}`,
      bodyMarkdown: "Body.",
      ideaStatement: "Idea.",
      language: "en",
      status: "active",
      createdFromSourceItemId: "00000000-0000-4000-8000-000000000002",
      sourceSpanId: null,
      evidenceChunkId: "00000000-0000-4000-8000-000000000003",
      generationModel: "seed",
      generationPromptVersion: "seed",
      metadata: {},
      createdAt: new Date("2026-11-16T12:00:00Z"),
      updatedAt: new Date("2026-11-16T12:00:00Z"),
      current,
      madeFromSource
    });
    mocks.notes.listBySourceItem.mockResolvedValue([
      note("listed", true, true),
      note("stale", false, true),
      note("citing", true, false)
    ]);
    const detail = await service().getSourceDetail("00000000-0000-4000-8000-000000000001");
    expect(detail?.atomicNotes.map((row) => row.id)).toEqual(["listed"]);
  });
});
