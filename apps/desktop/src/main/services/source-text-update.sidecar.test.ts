import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import {
  PostgresSidecarManager,
  closePgPool,
  createAtomicNoteRepository,
  createConsultationRepository,
  createDocumentRepository,
  createHierarchicalIngestionRepository,
  createKnowledgeConsultationRepository,
  createOmniSearchRepository,
  createPgPool,
  materializedChildTitle,
  resolvePostgresSidecarPaths,
  runMigrations,
  type PgPool
} from "@app/db";
import { ProcessingPlanRequestSchema, SourceDescriptorSchema } from "@app/domain";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { HierarchicalIngestionService } from "./hierarchical-ingestion-service.js";
import { JobSupervisor } from "./job-supervisor.js";
import { KnowledgeService } from "./knowledge-service.js";
import { SourceEditorialService } from "./source-editorial-service.js";
import type { TopicChangeHooks } from "./topic-tree/topic-hooks.js";

// The ingestion stages run in worker threads built for the packaged app. This proof runs them in
// process: the chunker splits paragraphs, the embedding check returns its input.
vi.mock("./worker-supervisor.js", async () => {
  const { createHash: hash, randomUUID: uuid } = await import("node:crypto");
  return {
    WorkerSupervisor: class {
      async execute(type: string, payload: Record<string, unknown>) {
        if (type === "embedding") return { embedding: payload.embedding };
        if (type !== "chunking") throw new Error(`unexpected_worker_task:${type}`);
        let offset = 0;
        const chunks = String(payload.markdown)
          .split(/\n\n+/)
          .filter((text) => text.trim().length > 0)
          .map((content, chunkIndex) => {
            const startOffset = offset;
            offset += content.length + 2;
            return {
              id: uuid(),
              sourceSpanId: uuid(),
              chunkIndex,
              content,
              tokenCount: content.split(/\s+/).length,
              contentHash: hash("sha256").update(content).digest("hex"),
              startOffset,
              endOffset: startOffset + content.length
            };
          });
        return { chunks };
      }
      async shutdown() {}
    }
  };
});

/**
 * MNOTES on a real PostgreSQL: a person edits a source's text and asks to update its notes with
 * the plan the source page sends (T241). The notes stage is the real `KnowledgeService` over a
 * stub model that writes one note per passage it is given (no provider is ever called); the other
 * model stages are stubbed out. Proves: nothing is archived before the new notes exist (success,
 * failure, cancel, a request that throws, a crash and resume), one run per source, the source
 * stays in Ask and search across the edit, and parts never store an invalid descriptor.
 */
const workspace = resolve(import.meta.dirname, "../../../../..");
const sidecar = resolvePostgresSidecarPaths({ cwd: workspace, env: process.env });
const sidecarInstalled = existsSync(join(sidecar.binDir, "postgres"));
const sha = (text: string) => createHash("sha256").update(text).digest("hex");

const oldText = [
  "Chlorophyl absorbs red and blue light inside the leaf.",
  "Stomata open at dawn to let carbon dioxide in."
].join("\n\n");
const newText = [
  "Chlorophyll absorbs red and blue light inside the leaf.",
  "Stomata open at dawn to let carbon dioxide in."
].join("\n\n");

/** The plan the source page sends for "Atualizar notas com o texto novo" (T241). */
const updatePlan = (sourceId: string) =>
  ProcessingPlanRequestSchema.parse({
    preset: "full_knowledge",
    requestedStages: [],
    scope: "source_only",
    targetSourceItemIds: [sourceId],
    forceRegeneration: false,
    previousArtifactPolicy: "preserve_reviewed_archive_pending"
  });

describe.skipIf(!sidecarInstalled)("updating a source's notes after its text was edited", () => {
  let workDir = "";
  let manager: PostgresSidecarManager | undefined;
  let pool: PgPool;
  let supervisor: JobSupervisor;
  let knowledge: KnowledgeService;
  let hierarchy: HierarchicalIngestionService;
  const quiet = { error: () => undefined, warn: () => undefined, info: () => undefined };

  /** What the stub model does next: answer, fail, or wait until the job is cancelled. */
  let aiMode: "notes" | "fail" | "hang" | "unrouted" = "notes";
  let extraNote: string | null = null;
  let entered: () => void = () => undefined;
  const prompts: string[] = [];
  const archivedHandedToTree: string[][] = [];
  let failNextNotesChanged = false;

  const hooks: TopicChangeHooks = {
    notesChanged: async (noteIds) => {
      archivedHandedToTree.push([...noteIds]);
      if (failNextNotesChanged) {
        failNextNotesChanged = false;
        throw new Error("simulated_crash_after_notes_commit");
      }
    },
    sourcesChanged: async () => undefined,
    itemsRemoved: async () => undefined
  };

  const runNotesTask = async (
    taskType: string,
    prompt: unknown,
    options: Record<string, unknown>,
    signal?: AbortSignal
  ) => {
    if (taskType !== "atomic-note-generation") throw new Error(`unexpected_ai_task:${taskType}`);
    prompts.push(String(prompt));
    if (aiMode === "fail") throw new Error("stub_notes_failed");
    // No writer route: the AI service answers nothing, as it does when no route is ready.
    if (aiMode === "unrouted") return null;
    if (aiMode === "hang") {
      entered();
      await new Promise((_, reject) => {
        if (signal?.aborted) reject(new Error("aborted"));
        signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
      });
    }
    const chunkIds = options.chunkIds as string[];
    const chunks = (
      await pool.query<{ id: string; content: string }>(
        "select id, content from chunks where id = any($1::uuid[]) order by chunk_index",
        [chunkIds]
      )
    ).rows;
    const notes = chunks.map((chunk) => ({
      title: `On ${chunk.content.split(" ").slice(0, 3).join(" ")}`,
      bodyMarkdown: chunk.content,
      ideaStatement: chunk.content,
      evidenceChunkIds: [chunk.id]
    }));
    if (extraNote)
      notes.push({
        title: extraNote,
        bodyMarkdown: extraNote,
        ideaStatement: extraNote,
        evidenceChunkIds: [chunks[0]!.id]
      });
    return {
      output: { notes },
      providerId: "stub",
      modelId: "stub-notes",
      runtime: "none",
      profileId: null,
      aiTaskRunId: null,
      outputLanguage: "en"
    };
  };

  beforeAll(async () => {
    workDir = await mkdtemp(join(tmpdir(), "memora-mnotes-"));
    let connection: Awaited<ReturnType<PostgresSidecarManager["start"]>> | undefined;
    for (let attempt = 1; !connection; attempt += 1) {
      manager = new PostgresSidecarManager({
        binDir: sidecar.binDir,
        dataDir: join(workDir, `data-${attempt}`),
        database: "memora_mnotes_test",
        user: "memora_mnotes_test",
        password: `mnotes-${randomUUID()}`,
        startupTimeoutMs: 30_000,
        shutdownTimeoutMs: 10_000
      });
      try {
        connection = await manager.start();
      } catch (error) {
        await manager.stop().catch(() => undefined);
        if (attempt >= 3) throw error;
      }
    }
    pool = createPgPool({ connectionString: connection.connectionString, max: 6 });
    await runMigrations(pool, join(workspace, "packages/db/drizzle"), {
      seedFolder: join(workspace, "packages/db/seed")
    });
    knowledge = new KnowledgeService({
      getPool: () => pool,
      aiService: { runDefaultTask: runNotesTask } as never,
      userDataPath: workDir,
      getStorageSettings: async () => ({}) as never,
      getUploadedFilesBasePath: async () => null,
      logger: quiet
    });
    // Only the notes stage is under test: the other model stages answer "nothing to do".
    Object.assign(knowledge, {
      summarizeSource: async () => ({ configured: false, generated: false }),
      summarizeHierarchiesForBatch: async () => ({ changedRootIds: [] }),
      generateKnowledgeGraph: async () => ({
        configured: false,
        generated: false,
        projected: false,
        entityCount: 0,
        relationCount: 0
      }),
      matchAtomicNotes: async () => ({ persistedCount: 0 }),
      ensureAtomicNoteVectors: async () => ({ embedded: [] })
    });
    supervisor = new JobSupervisor({
      getPool: () => pool,
      knowledgeService: knowledge,
      topicHooks: hooks,
      pollIntervalMs: 20,
      logger: quiet
    });
    hierarchy = new HierarchicalIngestionService({ getPool: () => pool });
  }, 120_000);

  afterAll(async () => {
    await supervisor?.stop().catch(() => undefined);
    if (pool) await closePgPool(pool).catch(() => undefined);
    await manager?.stop().catch(() => undefined);
    if (workDir) await rm(workDir, { recursive: true, force: true });
  }, 30_000);

  // Each case starts with no job or run left over from the one before.
  beforeEach(async () => {
    aiMode = "notes";
    extraNote = null;
    failNextNotesChanged = false;
    await pool.query("update jobs set status = 'canceled' where status in ('queued', 'running')");
    await pool.query(
      "update ingestion_runs set status = 'canceled' where status in ('pending', 'running')"
    );
  });

  const count = async (sql: string, values: unknown[] = []) =>
    Number((await pool.query<{ count: string }>(sql, values)).rows[0]!.count);

  /** Runs queued ingestion jobs, and the link jobs that complete their runs, until none is left. */
  const drain = async () => {
    for (let guard = 0; guard < 20; guard += 1) {
      const heavy = await supervisor.runOnce();
      const light = await supervisor.runLightOnce("relations");
      if (!heavy && !light) return;
    }
    throw new Error("jobs did not drain");
  };

  type NoteRow = {
    id: string;
    status: string;
    supersession: string;
    protected: boolean;
    idea: string;
    documentId: string;
    current: boolean;
  };
  /** Every note of the source, with the predicate every reader of current notes uses. */
  const notesOf = async (sourceId: string) =>
    (
      await pool.query<NoteRow>(
        `select n.id, n.status::text as status, n.supersession_status::text as supersession,
                coalesce((n.metadata->>'humanProtected')::boolean, false) as protected,
                n.idea_statement as idea, c.document_id as "documentId",
                (n.status::text not in ('rejected', 'archived') and n.supersession_status = 'current'
                  and d.metadata->>'supersededByDocumentId' is null) as current
           from atomic_notes n join chunks c on c.id = n.evidence_chunk_id
           join documents d on d.id = c.document_id
          where n.created_from_source_item_id = $1 order by n.created_at, n.id`,
        [sourceId]
      )
    ).rows;

  /**
   * A source imported and processed with full knowledge (two passages, two notes), one note then
   * approved and one edited by the person: the state a text edit starts from.
   */
  const importedSource = async () => {
    const sourceId = randomUUID();
    await pool.query(
      `insert into source_items (id, type, title, language, metadata)
       values ($1, 'PersonalNote', 'Leaf notes', 'en', $2::jsonb)`,
      [sourceId, { descriptor: { type: "PersonalNote", title: "Leaf notes", language: "en" } }]
    );
    const document = await createDocumentRepository(pool).create({
      sourceItemId: sourceId,
      title: "Leaf notes",
      canonicalMarkdown: oldText,
      contentHash: sha(oldText),
      language: "en"
    });
    aiMode = "notes";
    extraNote = "A third idea about leaves";
    await hierarchy.process({
      plan: ProcessingPlanRequestSchema.parse({
        preset: "full_knowledge",
        requestedStages: [],
        scope: "source_only",
        targetSourceItemIds: [sourceId]
      }),
      runKind: "initial",
      trigger: "interactive_import"
    });
    await drain();
    extraNote = null;
    const notes = await notesOf(sourceId);
    expect(notes).toHaveLength(3);
    const repository = createAtomicNoteRepository(pool);
    await repository.review({ id: notes[0]!.id, action: "approve" });
    await repository.review({ id: notes[1]!.id, action: "edit", title: "My own title" });
    // The edit queued the note's re-embedding; no embedding model runs here.
    await pool.query(
      "update jobs set status = 'canceled' where type = 'note-embedding' and status = 'queued'"
    );
    return {
      sourceId,
      oldDocumentId: document.id,
      approved: notes[0]!.id,
      edited: notes[1]!.id,
      plain: notes[2]!.id
    };
  };

  /** The person saves the corrected text on the source page. */
  const editText = async (sourceId: string) => {
    const updatedAt = (
      await pool.query<{ updatedAt: Date }>(
        'select updated_at as "updatedAt" from source_items where id = $1',
        [sourceId]
      )
    ).rows[0]!.updatedAt;
    const saved = await new SourceEditorialService(pool).saveProjected(
      sourceId,
      updatedAt.toISOString(),
      newText
    );
    expect(saved.contentChanged).toBe(true);
    return saved.documentId!;
  };

  const requestUpdate = (sourceId: string, service = hierarchy) =>
    service.process({
      plan: updatePlan(sourceId),
      runKind: "reingestion",
      trigger: "library_action"
    });

  /** Nothing of the person's was taken away: the state right after the edit. */
  const expectPreviousNotesIntact = async (source: Awaited<ReturnType<typeof importedSource>>) => {
    const notes = await notesOf(source.sourceId);
    expect(notes.map((note) => note.status).toSorted()).toEqual(["active", "active", "approved"]);
    expect(notes.every((note) => note.current)).toBe(true);
    expect(notes.every((note) => note.documentId === source.oldDocumentId)).toBe(true);
    expect(notes.some((note) => note.status === "archived")).toBe(false);
  };

  it("replaces the notes from the new text, keeps the person's notes, archives the rest only once the new ones are current", async () => {
    const source = await importedSource();
    const newDocumentId = await editText(source.sourceId);
    prompts.length = 0;
    archivedHandedToTree.length = 0;

    const batch = await requestUpdate(source.sourceId);
    expect(batch.queued).toHaveLength(1);
    expect(batch.queued[0]!.documentId).toBe(newDocumentId);
    // Queueing took nothing away.
    await expectPreviousNotesIntact(source);

    await drain();
    const run = (
      await pool.query<{ status: string }>(
        "select status::text from ingestion_runs where id = $1",
        [batch.queued[0]!.ingestionRunId]
      )
    ).rows[0]!;
    expect(run.status).toBe("succeeded");
    // The model read the new text only.
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain("Chlorophyll absorbs");
    expect(prompts[0]).not.toContain("Chlorophyl absorbs");

    const notes = await notesOf(source.sourceId);
    const byId = new Map(notes.map((note) => [note.id, note]));
    // The person's approved and edited notes stay, untouched and never archived.
    expect(byId.get(source.approved)).toMatchObject({ status: "approved" });
    expect(byId.get(source.edited)).toMatchObject({ status: "active", protected: true });
    // The plain generated note was archived and superseded; nothing was deleted.
    expect(byId.get(source.plain)).toMatchObject({
      status: "archived",
      supersession: "superseded",
      current: false
    });
    expect(notes).toHaveLength(5);
    // The new notes rest on the new document and are current.
    const fresh = notes.filter(
      (note) => ![source.approved, source.edited, source.plain].includes(note.id)
    );
    expect(fresh).toHaveLength(2);
    expect(fresh.every((note) => note.documentId === newDocumentId && note.current)).toBe(true);
    expect(fresh.map((note) => note.idea)).toContain(
      "Chlorophyll absorbs red and blue light inside the leaf."
    );
    // No note is both archived and current; the archive was handed to the topic tree once.
    expect(notes.filter((note) => note.status === "archived" && note.current)).toEqual([]);
    expect(archivedHandedToTree).toEqual([[source.plain]]);
  });

  it("leaves the previous notes exactly as they were when the notes stage fails", async () => {
    const source = await importedSource();
    await editText(source.sourceId);
    aiMode = "fail";
    prompts.length = 0;
    try {
      const batch = await requestUpdate(source.sourceId);
      await supervisor.runOnce();
      // The run reached its notes stage and the model call failed there.
      expect(prompts).toHaveLength(1);
      const job = (
        await pool.query<{ status: string }>("select status::text from jobs where id = $1", [
          batch.queued[0]!.jobId
        ])
      ).rows[0]!;
      expect(["failed", "queued"]).toContain(job.status);
    } finally {
      aiMode = "notes";
    }
    await expectPreviousNotesIntact(source);
    await pool.query(
      "update jobs set status = 'canceled' where type = 'ingestion' and status in ('queued', 'running')"
    );
    await pool.query(
      "update ingestion_runs set status = 'canceled' where status in ('pending', 'running')"
    );
  });

  it("leaves the previous notes exactly as they were when the run is cancelled mid-generation", async () => {
    const source = await importedSource();
    await editText(source.sourceId);
    const batch = await requestUpdate(source.sourceId);
    aiMode = "hang";
    const inCall = new Promise<void>((done) => (entered = done));
    try {
      const running = supervisor.runOnce();
      await inCall;
      await supervisor.requestCancel(batch.queued[0]!.jobId!);
      await running;
    } finally {
      aiMode = "notes";
    }
    const run = (
      await pool.query<{ status: string }>(
        "select status::text from ingestion_runs where id = $1",
        [batch.queued[0]!.ingestionRunId]
      )
    ).rows[0]!;
    expect(run.status).toBe("canceled");
    await expectPreviousNotesIntact(source);
  });

  it("leaves the previous notes as they were, and no orphan run, when the request throws after queueing", async () => {
    const source = await importedSource();
    await editText(source.sourceId);
    // The database refuses the job insert: the run was created, the request throws.
    const failing = new HierarchicalIngestionService({
      getPool: () =>
        new Proxy(pool, {
          get(target, property, receiver) {
            if (property === "query")
              return (text: unknown, values?: unknown) => {
                if (typeof text === "string" && /^\s*insert into "?jobs"?/i.test(text))
                  return Promise.reject(new Error("simulated_queue_failure"));
                return target.query(text as string, values as unknown[]);
              };
            return Reflect.get(target, property, receiver);
          }
        })
    });
    await expect(requestUpdate(source.sourceId, failing)).rejects.toThrow(
      "simulated_queue_failure"
    );
    await expectPreviousNotesIntact(source);
    // The run that never got a job was failed: the source takes the next request.
    expect(
      await count(
        "select count(*) from ingestion_runs where source_item_id = $1 and status::text in ('pending', 'running')",
        [source.sourceId]
      )
    ).toBe(0);
    const retried = await requestUpdate(source.sourceId);
    expect(retried.queued).toHaveLength(1);
    await drain();
    expect(
      (await notesOf(source.sourceId)).filter((note) => note.status === "archived")
    ).toHaveLength(1);
  });

  it("resumes after a crash between the notes commit and the stage's end: no note archived and current, none lost", async () => {
    const source = await importedSource();
    const newDocumentId = await editText(source.sourceId);
    const batch = await requestUpdate(source.sourceId);
    const jobId = batch.queued[0]!.jobId!;
    // First attempt: the notes are committed (and the plain note archived), then the job dies
    // before the stage is checkpointed. Its notes include one the second attempt will not make.
    extraNote = "An idea only the first attempt had";
    failNextNotesChanged = true;
    await supervisor.runOnce();
    extraNote = null;
    const afterCrash = await notesOf(source.sourceId);
    expect(afterCrash.filter((note) => note.status === "archived" && note.current)).toEqual([]);
    expect(afterCrash.find((note) => note.id === source.plain)?.status).toBe("archived");
    const firstAttempt = afterCrash.filter((note) => note.documentId === newDocumentId);
    expect(firstAttempt).toHaveLength(3);
    expect(firstAttempt.every((note) => note.current)).toBe(true);

    // The resume: the same run, the same stage again, a slightly different answer.
    const crashed = (
      await pool.query<{ status: string }>("select status::text from jobs where id = $1", [jobId])
    ).rows[0]!.status;
    if (crashed !== "queued") expect(await supervisor.retry(jobId)).not.toBeNull();
    await drain();
    const notes = await notesOf(source.sourceId);
    expect(notes.filter((note) => note.status === "archived" && note.current)).toEqual([]);
    // The person's notes are kept; the passages' notes were upserted in place (same ids).
    expect(notes.find((note) => note.id === source.approved)?.status).toBe("approved");
    expect(notes.find((note) => note.id === source.edited)?.protected).toBe(true);
    const current = notes.filter((note) => note.current && note.documentId === newDocumentId);
    expect(current.map((note) => note.id).toSorted()).toEqual(
      firstAttempt
        .filter((note) => note.idea !== "An idea only the first attempt had")
        .map((note) => note.id)
        .toSorted()
    );
    // The first attempt's extra note is archived, not deleted.
    expect(notes.find((note) => note.idea === "An idea only the first attempt had")?.status).toBe(
      "archived"
    );
  });

  it("writes the new notes, the archive and the text switch as one transaction: a failing write leaves all as it was", async () => {
    const source = await importedSource();
    const newDocumentId = await editText(source.sourceId);
    const evidence = (
      await pool.query<{ id: string }>(
        "select id from chunks where document_id = $1 order by chunk_index limit 1",
        [source.oldDocumentId]
      )
    ).rows[0]!.id;
    const note = (key: string, chunkId: string) => ({
      title: key,
      bodyMarkdown: key,
      ideaStatement: key,
      sourceItemId: source.sourceId,
      evidenceChunkId: chunkId,
      evidenceLinks: [{ chunkId }],
      generationProvider: "stub",
      generationModel: "stub-notes",
      generationRuntime: "none",
      generationPromptVersion: "test",
      generationKey: key
    });
    // The second note cites a passage that does not exist: the insert fails after the first one.
    await expect(
      createAtomicNoteRepository(pool).replaceGeneratedForSource(
        source.sourceId,
        [note("first", evidence), note("second", randomUUID())],
        { documentId: newDocumentId }
      )
    ).rejects.toThrow();
    await expectPreviousNotesIntact(source);
    expect((await notesOf(source.sourceId)).some((row) => row.idea === "first")).toBe(false);
    expect(
      (await createDocumentRepository(pool).findById(source.oldDocumentId))?.metadata
    ).toMatchObject({ supersessionPendingFor: newDocumentId });
    // An empty regeneration takes nothing away either.
    expect(
      await createAtomicNoteRepository(pool).replaceGeneratedForSource(source.sourceId, [], {
        documentId: newDocumentId
      })
    ).toEqual({ written: [], archivedNoteIds: [] });
    await expectPreviousNotesIntact(source);
  });

  it("admits one update per source: a second request, even a concurrent one, is refused", async () => {
    const source = await importedSource();
    await editText(source.sourceId);
    const results = await Promise.allSettled([
      requestUpdate(source.sourceId),
      requestUpdate(source.sourceId)
    ]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const refused = results.find((result) => result.status === "rejected");
    expect(String((refused as PromiseRejectedResult).reason)).toContain(
      "sourceWorkspace.processing"
    );
    // A later click while the run is still queued is refused too.
    await expect(requestUpdate(source.sourceId)).rejects.toThrow("sourceWorkspace.processing");
    expect(
      await count(
        "select count(*) from ingestion_runs where source_item_id = $1 and run_kind = 'reingestion'",
        [source.sourceId]
      )
    ).toBe(1);
    // An editorial save is refused while it runs, as before.
    await expect(editText(source.sourceId)).rejects.toThrow("sourceWorkspace.processing");
    prompts.length = 0;
    await drain();
    // One spend, one archive.
    expect(prompts).toHaveLength(1);
    expect(
      (await notesOf(source.sourceId)).filter((note) => note.status === "archived")
    ).toHaveLength(1);
    // Imports are not refused: their path is unchanged.
    const integration = await hierarchy.process({
      plan: updatePlan(source.sourceId),
      runKind: "reingestion",
      trigger: "integration"
    });
    expect(integration.queued).toHaveLength(1);
    await pool.query("update jobs set status = 'canceled' where id = $1", [
      integration.queued[0]!.jobId
    ]);
    await pool.query("update ingestion_runs set status = 'canceled' where id = $1", [
      integration.queued[0]!.ingestionRunId
    ]);
  });

  it("keeps the source in Ask and search across the edit, then switches to the new text, never twice", async () => {
    const source = await importedSource();
    const consultation = createConsultationRepository(pool);
    const contexts = createKnowledgeConsultationRepository(pool);
    const omni = createOmniSearchRepository(pool);
    const question = "absorbs red blue light leaf";
    const ask = async () =>
      (await consultation.candidates([source.sourceId], question, false)) as Array<{
        chunkId: string;
        documentId: string;
        note: number;
      }>;
    const passages = async () =>
      (await omni.search({ query: "absorbs", mode: "full", limit: 50, kinds: ["source"] })).items
        .map((item) => item.address)
        .filter((address) => address.includes(source.sourceId));

    const before = await ask();
    expect(before.length).toBeGreaterThan(0);
    expect(before.every((row) => row.documentId === source.oldDocumentId)).toBe(true);
    expect(await passages()).toHaveLength(1);

    const newDocumentId = await editText(source.sourceId);
    // After the save and before any run: still found, through the previous text and its notes.
    const pending = await ask();
    expect(pending.map((row) => row.chunkId).toSorted()).toEqual(
      before.map((row) => row.chunkId).toSorted()
    );
    expect(pending.some((row) => row.note > 0)).toBe(true);
    expect(await passages()).toHaveLength(1);
    const noteContexts = await contexts.contexts(
      [source.sourceId],
      pending.map((row) => row.chunkId),
      false
    );
    expect(noteContexts.filter((context) => context.kind === "atomic_note")).toHaveLength(3);
    // For the person the previous text is history already, and it cannot be edited any more.
    const history = await createDocumentRepository(pool).listHistory(source.sourceId);
    expect(history.filter((entry) => entry.isCurrent).map((entry) => entry.id)).toEqual([
      newDocumentId
    ]);

    await requestUpdate(source.sourceId);
    await drain();
    const after = await ask();
    expect(after.length).toBeGreaterThan(0);
    expect(after.every((row) => row.documentId === newDocumentId)).toBe(true);
    expect(new Set(after.map((row) => row.chunkId)).size).toBe(after.length);
    expect(after.some((row) => row.note > 0)).toBe(true);
    expect(await passages()).toHaveLength(1);
    const superseded = await createDocumentRepository(pool).findById(source.oldDocumentId);
    expect(superseded?.metadata).toMatchObject({ supersededByDocumentId: newDocumentId });
    expect(superseded?.metadata.supersessionPendingFor).toBeUndefined();
  });

  it("leaves the previous notes and text as they were when no writer route can make notes", async () => {
    const source = await importedSource();
    const newDocumentId = await editText(source.sourceId);
    aiMode = "unrouted";
    try {
      await requestUpdate(source.sourceId);
      await drain();
    } finally {
      aiMode = "notes";
    }
    await expectPreviousNotesIntact(source);
    // The previous text keeps being read; it is superseded once a run can make the new notes.
    expect(
      (await createDocumentRepository(pool).findById(source.oldDocumentId))?.metadata
    ).toMatchObject({ supersessionPendingFor: newDocumentId });
    expect(archivedHandedToTree.flat()).not.toContain(source.plain);
  });

  it("switches the texts at the chunks for a plan without notes", async () => {
    const source = await importedSource();
    const newDocumentId = await editText(source.sourceId);
    await hierarchy.process({
      plan: ProcessingPlanRequestSchema.parse({
        preset: "search_ready",
        requestedStages: [],
        scope: "source_only",
        targetSourceItemIds: [source.sourceId]
      }),
      runKind: "reingestion",
      trigger: "library_action"
    });
    await drain();
    expect(
      (await createDocumentRepository(pool).findById(source.oldDocumentId))?.metadata
        .supersededByDocumentId
    ).toBe(newDocumentId);
    // Nothing was archived: the searchable plan writes no notes.
    expect((await notesOf(source.sourceId)).some((note) => note.status === "archived")).toBe(false);
  });

  it("never stores a part whose descriptor the schema refuses", async () => {
    const rootId = randomUUID();
    const markdown = "# One\n\nFirst part text.\n\n# Two\n\nSecond part text.";
    await pool.query(
      `insert into source_items (id, type, title, language, metadata)
       values ($1, 'Book', 'A book', 'en', $2::jsonb)`,
      [rootId, { descriptor: { type: "Book", title: "A book", language: "en" } }]
    );
    const document = await createDocumentRepository(pool).create({
      sourceItemId: rootId,
      title: "A book",
      canonicalMarkdown: markdown,
      contentHash: sha(markdown)
    });
    const longTitle = `${"Very long chapter title ".repeat(70)}end`;
    const division = (position: number, title: string, creators: unknown[], start: number) => ({
      id: randomUUID(),
      parentId: null,
      kind: "chapter",
      title,
      level: 1,
      position,
      startSelector: {},
      endSelector: {},
      markdownStart: start,
      markdownEnd: position === 0 ? markdown.indexOf("# Two") : markdown.length,
      confidence: 1,
      evidence: [],
      reviewStatus: "accepted" as const,
      isProcessable: true,
      metadata: { creators }
    });
    const repository = createHierarchicalIngestionRepository(pool);
    const structure = await repository.createDraft({
      rootSourceItemId: rootId,
      rootDocumentId: document.id,
      format: "markdown",
      detectorVersion: "test",
      overallConfidence: 1,
      rawEvidence: {},
      divisions: [
        division(0, longTitle, [{ name: "Ana", role: "Autora" }, { name: "Bea" }], 0),
        division(1, "Two", [{ name: "Caio", role: "editor" }], markdown.indexOf("# Two"))
      ]
    });
    await repository.confirm(structure.id);
    const parts = await repository.materializeStructure(structure.id);
    expect(parts).toHaveLength(2);
    const rows = (
      await pool.query<{ title: string; metadata: { descriptor: Record<string, unknown> } }>(
        "select title, metadata from source_items where parent_source_item_id = $1 order by title desc",
        [rootId]
      )
    ).rows;
    for (const row of rows)
      expect(SourceDescriptorSchema.safeParse(row.metadata.descriptor).success).toBe(true);
    const long = rows.find((row) => row.title.startsWith("Very long"))!;
    expect(Array.from(long.title)).toHaveLength(1_000);
    expect(long.metadata.descriptor.title).toBe(long.title);
    // A role outside the enum is a contributor; no role stays the author; a valid one is kept.
    expect(long.metadata.descriptor.creators).toEqual([
      { name: "Ana", role: "contributor" },
      { name: "Bea", role: "author" }
    ]);
    expect(rows.find((row) => row.title === "Two")!.metadata.descriptor.creators).toEqual([
      { name: "Caio", role: "editor" }
    ]);
    expect(materializedChildTitle("  ")).toBe("Untitled");
    expect(materializedChildTitle(" Kept as written ")).toBe(" Kept as written ");
  });
});
