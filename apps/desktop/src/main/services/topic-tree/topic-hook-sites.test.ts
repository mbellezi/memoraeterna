import { beforeEach, describe, expect, it, vi } from "vitest";
import { ProviderUnavailableError } from "@app/ai";
import type { JobRecord, PgPool } from "@app/db";

import type { AiService } from "../ai-service.js";
import { JobSupervisor } from "../job-supervisor.js";
import { KnowledgeService } from "../knowledge-service.js";
import type { TopicChangeHooks } from "./topic-hooks.js";

/**
 * The call sites of the topic hooks (T15b) that need no database: a discarded note leaves the
 * tree, an edit waits for its new vector, and the `note-embedding` job hands its note over once it
 * has one. The sites on a real schema (deletion, chunk replacement, the composite vector) are in
 * `topic-hooks.sidecar.test.ts`.
 */
const mocks = vi.hoisted(() => ({
  notes: { review: vi.fn() },
  jobs: {
    recoverInterrupted: vi.fn(),
    releaseBlocks: vi.fn(),
    claimNext: vi.fn(),
    update: vi.fn(),
    reportProgress: vi.fn(),
    setAside: vi.fn(),
    findById: vi.fn(),
    requestCancel: vi.fn()
  },
  runs: { setAside: vi.fn(), cancel: vi.fn(), fail: vi.fn(), cancelPendingForJob: vi.fn() },
  documents: { findById: vi.fn() }
}));
vi.mock("@app/db", async (original) => ({
  ...(await original<typeof import("@app/db")>()),
  createAtomicNoteRepository: () => mocks.notes,
  createJobRepository: () => mocks.jobs,
  createIngestionRunRepository: () => mocks.runs,
  createDocumentRepository: () => mocks.documents
}));

const noteId = "55555555-5555-4555-8555-555555555555";
const note = {
  id: noteId,
  title: "Spacing",
  bodyMarkdown: "Body",
  ideaStatement: "Idea",
  status: "rejected",
  supersessionStatus: "current",
  metadata: {},
  createdFromSourceItemId: "11111111-1111-4111-8111-111111111111",
  updatedAt: new Date("2026-10-15T10:00:00Z"),
  createdAt: new Date("2026-10-15T09:00:00Z")
};

function hooks() {
  return {
    notesChanged: vi.fn(async () => undefined),
    sourcesChanged: vi.fn(async () => undefined),
    itemsRemoved: vi.fn(async () => undefined),
    reembeddingEnded: vi.fn(async () => undefined),
    noteWorkEnded: vi.fn(async () => undefined),
    notesToMatch: vi.fn(async () => undefined)
  } satisfies TopicChangeHooks;
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe("reviewing a note", () => {
  function knowledge(topicHooks?: TopicChangeHooks) {
    return new KnowledgeService({
      getPool: () => ({}) as PgPool,
      aiService: {} as unknown as AiService,
      userDataPath: "/tmp/test",
      getStorageSettings: async () => ({}) as never,
      getUploadedFilesBasePath: async () => null,
      ...(topicHooks ? { topicHooks } : {})
    });
  }

  it("takes a discarded note out of the topic tree", async () => {
    mocks.notes.review.mockResolvedValue(note);
    const sink = hooks();
    await knowledge(sink).reviewNote({ id: noteId, action: "discard" });
    expect(sink.notesChanged).toHaveBeenCalledOnce();
    expect(sink.notesChanged).toHaveBeenCalledWith([noteId]);
  });

  it("leaves an edit to the note-embedding job and places nothing for an approval", async () => {
    mocks.notes.review.mockResolvedValue({ ...note, status: "approved" });
    const sink = hooks();
    await knowledge(sink).reviewNote({ id: noteId, action: "approve" });
    await knowledge(sink).reviewNote({ id: noteId, action: "edit", title: "Spacing, edited" });
    expect(sink.notesChanged).not.toHaveBeenCalled();
  });

  it("asks MATCH to look at an approved note, and at no other review (F4 D16)", async () => {
    mocks.notes.review.mockResolvedValue({ ...note, status: "approved" });
    const sink = hooks();
    await knowledge(sink).reviewNote({ id: noteId, action: "approve" });
    expect(sink.notesToMatch).toHaveBeenCalledOnce();
    expect(sink.notesToMatch).toHaveBeenCalledWith([noteId]);
    // An edit waits for its new vector (the note-embedding job); a discard leaves matching.
    await knowledge(sink).reviewNote({ id: noteId, action: "edit", title: "Spacing, edited" });
    await knowledge(sink).reviewNote({ id: noteId, action: "discard" });
    expect(sink.notesToMatch).toHaveBeenCalledOnce();
    // A note that does not exist is not matched.
    mocks.notes.review.mockResolvedValueOnce(null);
    await knowledge(sink).reviewNote({ id: noteId, action: "approve" });
    expect(sink.notesToMatch).toHaveBeenCalledOnce();
    // A set of hooks without MATCH (scripts and tests) is not a failure.
    const withoutMatch: TopicChangeHooks = {
      notesChanged: sink.notesChanged,
      sourcesChanged: sink.sourcesChanged,
      itemsRemoved: sink.itemsRemoved
    };
    await expect(
      knowledge(withoutMatch).reviewNote({ id: noteId, action: "approve" })
    ).resolves.toMatchObject({ id: noteId });
  });

  it("hands over nothing for a note that does not exist, and works without hooks", async () => {
    mocks.notes.review.mockResolvedValueOnce(null).mockResolvedValueOnce(note);
    const sink = hooks();
    await expect(knowledge(sink).reviewNote({ id: noteId, action: "discard" })).resolves.toBeNull();
    expect(sink.notesChanged).not.toHaveBeenCalled();
    await expect(knowledge().reviewNote({ id: noteId, action: "discard" })).resolves.toMatchObject({
      id: noteId
    });
  });
});

describe("the note-embedding job", () => {
  async function runEmbeddingJob(
    result: { embedded: boolean; reason?: string } | Error,
    topicHooks?: TopicChangeHooks,
    payload: Record<string, string> = {}
  ) {
    const embedAtomicNote = vi.fn(async () => {
      if (result instanceof Error) throw result;
      return result;
    });
    const supervisor = new JobSupervisor({
      getPool: () => ({}) as PgPool,
      knowledgeService: { embedAtomicNote } as unknown as KnowledgeService,
      ...(topicHooks ? { topicHooks } : {})
    });
    mocks.jobs.claimNext.mockResolvedValue({
      id: "job",
      type: "note-embedding",
      attempts: 1,
      maxAttempts: 3,
      progress: 0,
      payload: { atomicNoteId: noteId, ...payload }
    } satisfies Partial<JobRecord>);
    mocks.jobs.update.mockResolvedValue({ id: "job" });
    await supervisor.runOnce();
    expect(embedAtomicNote).toHaveBeenCalledOnce();
    await supervisor.stop();
  }

  it("hands its note to the topic tree once the new vector is stored", async () => {
    const sink = hooks();
    await runEmbeddingJob({ embedded: true }, sink);
    expect(sink.notesChanged).toHaveBeenCalledOnce();
    expect(sink.notesChanged).toHaveBeenCalledWith([noteId]);
  });

  it("also hands over a note that is gone or no longer current: the tree repairs or unplaces it", async () => {
    for (const reason of ["note_not_found", "note_not_current"]) {
      const sink = hooks();
      await runEmbeddingJob({ embedded: false, reason }, sink);
      expect(sink.notesChanged).toHaveBeenCalledWith([noteId]);
    }
  });

  it("hands over nothing when the vector did not change or no model embedded it", async () => {
    for (const reason of ["unchanged", "no_embedding"]) {
      const sink = hooks();
      await runEmbeddingJob({ embedded: false, reason }, sink);
      expect(sink.notesChanged).not.toHaveBeenCalled();
    }
  });

  it("asks MATCH to decide an edited note once its vector is current (F4 D16)", async () => {
    // The vector is new, or matching embedded the edited text first: either way the note is current.
    for (const result of [{ embedded: true }, { embedded: false, reason: "unchanged" }]) {
      const sink = hooks();
      await runEmbeddingJob(result, sink);
      expect(sink.notesToMatch).toHaveBeenCalledOnce();
      expect(sink.notesToMatch).toHaveBeenCalledWith([noteId]);
    }
    // No vector, or a note that is gone or no longer current, has nothing to match.
    for (const reason of ["no_embedding", "note_not_found", "note_not_current"]) {
      const sink = hooks();
      await runEmbeddingJob({ embedded: false, reason }, sink);
      expect(sink.notesToMatch).not.toHaveBeenCalled();
    }
    // A re-embedding of a space change is not an edit: the note's text is the one matched already.
    const sink = hooks();
    await runEmbeddingJob({ embedded: true }, sink, { spaceKey: "space-b" });
    expect(sink.notesToMatch).not.toHaveBeenCalled();
  });

  it("runs without hooks", async () => {
    await expect(runEmbeddingJob({ embedded: true })).resolves.toBeUndefined();
  });

  it("asks the topic build to look again whenever a re-embedding of a space change ends (D26)", async () => {
    const space = { spaceKey: "space-b" };
    for (const result of [
      { embedded: true },
      { embedded: false, reason: "no_embedding" },
      { embedded: false, reason: "unchanged" },
      { embedded: false, reason: "space_moved" },
      // A failure that is not retried ends the job for good.
      new Error("errors.ai.invalidRequest")
    ]) {
      const sink = hooks();
      await runEmbeddingJob(result, sink, space);
      expect(sink.reembeddingEnded).toHaveBeenCalledOnce();
      // Only once the job's row says it ended, so the build never counts it as on its way.
      const updated = mocks.jobs.update.mock.invocationCallOrder.at(-1)!;
      expect(sink.reembeddingEnded.mock.invocationCallOrder[0]).toBeGreaterThan(updated);
    }
    // A failure that is retried, and an edit's job (no space), leave the build alone.
    const retried = hooks();
    await runEmbeddingJob(new Error("errors.localModels.modelBusy"), retried, space);
    expect(mocks.jobs.update).toHaveBeenLastCalledWith(
      "job",
      expect.objectContaining({ status: "queued" })
    );
    expect(retried.reembeddingEnded).not.toHaveBeenCalled();
    const edit = hooks();
    await runEmbeddingJob({ embedded: false, reason: "no_embedding" }, edit);
    expect(edit.reembeddingEnded).not.toHaveBeenCalled();
  });
});

describe("the end of note work (the early first tree)", () => {
  const importJob = (overrides: Partial<JobRecord> = {}) =>
    ({
      id: "import",
      type: "ingestion",
      attempts: 3,
      maxAttempts: 3,
      progress: 0,
      payload: {},
      ...overrides
    }) satisfies Partial<JobRecord>;

  /** Runs one heavy job; the knowledge service's embedding answers with `embed`. */
  async function runHeavy(
    job: Partial<JobRecord>,
    embed: (signal: AbortSignal) => Promise<{ embedded: boolean; reason?: string }> = async () => ({
      embedded: true
    }),
    during?: (supervisor: JobSupervisor, sink: ReturnType<typeof hooks>) => Promise<void>
  ) {
    const sink = hooks();
    const supervisor = new JobSupervisor({
      getPool: () => ({}) as PgPool,
      knowledgeService: {
        embedAtomicNote: (_id: string, signal: AbortSignal) => embed(signal)
      } as unknown as KnowledgeService,
      topicHooks: sink
    });
    mocks.jobs.claimNext.mockResolvedValue(job);
    mocks.jobs.update.mockResolvedValue({ id: job.id });
    mocks.jobs.findById.mockResolvedValue({ id: job.id });
    const running = supervisor.runOnce();
    if (during) await during(supervisor, sink);
    await running;
    await supervisor.stop();
    return sink;
  }

  /** The hook ran once, after the job's last row write. */
  function expectCalledAfter(sink: ReturnType<typeof hooks>, write: ReturnType<typeof vi.fn>) {
    expect(sink.noteWorkEnded).toHaveBeenCalledOnce();
    const written = write.mock.invocationCallOrder.at(-1)!;
    expect(sink.noteWorkEnded.mock.invocationCallOrder[0]).toBeGreaterThan(written);
  }

  it("asks for the build once an import failed for good, after its row says so", async () => {
    // An import whose payload names no run fails for good (no retry, no blocker).
    const sink = await runHeavy(importJob());
    expectCalledAfter(sink, mocks.jobs.update);
    // The other topic hooks are not this event's.
    expect(sink.reembeddingEnded).not.toHaveBeenCalled();
  });

  it("asks for the build when a note's embedding succeeds, as for every note-work type", async () => {
    const sink = await runHeavy({
      ...importJob({ id: "embed", type: "note-embedding", attempts: 1 }),
      payload: { atomicNoteId: noteId }
    });
    expectCalledAfter(sink, mocks.jobs.update);
    for (const reason of ["unchanged", "no_embedding"]) {
      const quiet = await runHeavy(
        {
          ...importJob({ id: "embed", type: "note-embedding" }),
          payload: { atomicNoteId: noteId }
        },
        async () => ({ embedded: false, reason })
      );
      expect(quiet.noteWorkEnded, reason).toHaveBeenCalledOnce();
    }
  });

  it("asks for the build when an import is set aside for a provider outage: it holds no worker", async () => {
    mocks.documents.findById.mockRejectedValue(
      new ProviderUnavailableError("remote:codex", 30_000)
    );
    const sink = await runHeavy(
      importJob({
        attempts: 1,
        payload: {
          ingestionRunId: "run",
          documentId: "document",
          sourceItemId: "source",
          markdown: "Text"
        }
      })
    );
    expect(mocks.jobs.setAside).toHaveBeenCalledOnce();
    expect(mocks.runs.setAside).toHaveBeenCalledWith("run");
    expectCalledAfter(sink, mocks.jobs.setAside);
  });

  it("asks for the build when a job is cancelled in flight, once it has ended", async () => {
    mocks.jobs.requestCancel.mockResolvedValue({
      id: "embed",
      type: "note-embedding",
      status: "running"
    });
    const sink = await runHeavy(
      {
        ...importJob({ id: "embed", type: "note-embedding", attempts: 1 }),
        payload: { atomicNoteId: noteId }
      },
      (signal) =>
        new Promise((_, reject) =>
          signal.addEventListener("abort", () => reject(new Error("errors.common.canceled")))
        ),
      async (supervisor, sink) => {
        await vi.waitFor(() => expect(supervisor.inFlightJobIds()).toEqual(["embed"]));
        // The cancel request alone ends nothing: the worker ends the job.
        await supervisor.requestCancel("embed");
        expect(sink.noteWorkEnded).not.toHaveBeenCalled();
      }
    );
    expect(mocks.jobs.update).toHaveBeenLastCalledWith(
      "embed",
      expect.objectContaining({ status: "canceled" })
    );
    expectCalledAfter(sink, mocks.jobs.update);
  });

  it("asks for the build when a queued import is cancelled at once", async () => {
    const sink = hooks();
    const supervisor = new JobSupervisor({ getPool: () => ({}) as PgPool, topicHooks: sink });
    mocks.jobs.requestCancel.mockResolvedValue({ ...importJob(), status: "canceled" });
    mocks.runs.cancelPendingForJob.mockResolvedValue(null);
    await supervisor.requestCancel("import");
    expect(mocks.runs.cancelPendingForJob).toHaveBeenCalledWith("import");
    expectCalledAfter(sink, mocks.jobs.requestCancel);
    // A cancel that only marks a running job, or of a job that is no note work, asks nothing.
    const other = hooks();
    const second = new JobSupervisor({ getPool: () => ({}) as PgPool, topicHooks: other });
    mocks.jobs.requestCancel.mockResolvedValue({ ...importJob(), status: "running" });
    await second.requestCancel("import");
    mocks.jobs.requestCancel.mockResolvedValue({
      ...importJob({ type: "relation-labels" }),
      status: "canceled"
    });
    await second.requestCancel("labels");
    expect(other.noteWorkEnded).not.toHaveBeenCalled();
  });

  it("does not ask while a failed job waits for its retry (it still counts as pending)", async () => {
    const sink = await runHeavy(
      {
        ...importJob({ id: "embed", type: "note-embedding", attempts: 1 }),
        payload: { atomicNoteId: noteId }
      },
      async () => {
        throw new Error("errors.localModels.modelBusy");
      }
    );
    const [, update] = mocks.jobs.update.mock.calls.at(-1)!;
    expect(update).toMatchObject({ status: "queued" });
    expect((update as { runAfter: Date }).runAfter.getTime()).toBeGreaterThan(Date.now());
    expect(sink.noteWorkEnded).not.toHaveBeenCalled();
  });
});
