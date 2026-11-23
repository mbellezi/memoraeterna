import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import {
  PostgresSidecarManager,
  capText,
  closePgPool,
  createAtomicNoteRepository,
  createConsultationRepository,
  createDocumentRepository,
  createHierarchicalIngestionRepository,
  createKnowledgeConsultationRepository,
  createIngestionRunRepository,
  createJobRepository,
  createLibraryRowsRepository,
  createNotePageRepository,
  createQuestionRepository,
  createObjectLocateRepository,
  createObjectReadRepository,
  createOmniSearchRepository,
  createPgPool,
  listUnswitchedEditorialTexts,
  materializedChildTitle,
  resolvePostgresSidecarPaths,
  rewindUnswitchedEditorialText,
  runMigrations,
  type PgPool
} from "@app/db";
import { ProcessingPlanRequestSchema, SourceDescriptorSchema } from "@app/domain";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { sourceDetailSchema } from "../../shared/ipc.js";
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

  /**
   * What the stub model does next: a note per passage, no notes, one note citing every passage,
   * fail, or wait for the cancel.
   */
  let aiMode: "notes" | "empty" | "spanning" | "fail" | "hang" | "unrouted" = "notes";
  /** The next notes stage dies after its commit, before its checkpoint (a crash). */
  let crashAfterNotesCommit = false;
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
    const notes =
      aiMode === "empty"
        ? []
        : aiMode === "spanning"
          ? [
              {
                title: "Leaves in the day",
                bodyMarkdown: "Both passages.",
                ideaStatement: "Both passages, one idea.",
                evidenceChunkIds: chunks.map((chunk) => chunk.id)
              }
            ]
          : chunks.map((chunk) => ({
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
    const generateAtomicNotes = knowledge.generateAtomicNotes.bind(knowledge);
    knowledge.generateAtomicNotes = async (...args) => {
      const generated = await generateAtomicNotes(...args);
      if (crashAfterNotesCommit) {
        crashAfterNotesCommit = false;
        throw new Error("simulated_crash_after_notes_commit");
      }
      return generated;
    };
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

  // Each case starts with no job left over from the one before: a queued one is cancelled the way
  // the app cancels it, which cancels its pending run too (no run is cancelled by hand).
  beforeEach(async () => {
    aiMode = "notes";
    extraNote = null;
    failNextNotesChanged = false;
    crashAfterNotesCommit = false;
    const left = await pool.query<{ id: string }>(
      "select id from jobs where status in ('queued', 'running')"
    );
    for (const job of left.rows) await supervisor.requestCancel(job.id);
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
  const editText = async (sourceId: string, text = newText) => {
    const updatedAt = (
      await pool.query<{ updatedAt: Date }>(
        'select updated_at as "updatedAt" from source_items where id = $1',
        [sourceId]
      )
    ).rows[0]!.updatedAt;
    const saved = await new SourceEditorialService(pool).saveProjected(
      sourceId,
      updatedAt.toISOString(),
      text
    );
    expect(saved.contentChanged).toBe(true);
    return saved.documentId!;
  };

  /** A request whose database refuses the statements `pattern` matches, on any connection. */
  const failingService = (pattern: RegExp, message: string) => {
    const refuse =
      (query: (text: string, values?: unknown[]) => Promise<unknown>) =>
      (text: unknown, values?: unknown) =>
        typeof text === "string" && pattern.test(text)
          ? Promise.reject(new Error(message))
          : query(text as string, values as unknown[]);
    return new HierarchicalIngestionService({
      getPool: () =>
        new Proxy(pool, {
          get(target, property, receiver) {
            if (property === "query") return refuse(target.query.bind(target));
            if (property === "connect")
              return async () => {
                const client = await target.connect();
                return new Proxy(client, {
                  get(inner, key, innerReceiver) {
                    if (key === "query") return refuse(inner.query.bind(inner));
                    return Reflect.get(inner, key, innerReceiver);
                  }
                });
              };
            return Reflect.get(target, property, receiver);
          }
        })
    });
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

  const runOf = async (runId: string) =>
    (
      await pool.query<{ status: string; error: string | null; chunking: boolean }>(
        `select status::text, error, stages_checkpoint ? 'chunking' as chunking
           from ingestion_runs where id = $1`,
        [runId]
      )
    ).rows[0]!;

  /** The passages each reader the person sees counts for the source (MNOTES R1). */
  const passagesShown = async (sourceId: string) => {
    const read = await createObjectReadRepository(pool).resolve([{ kind: "source", id: sourceId }]);
    const located = await createObjectLocateRepository(pool).locateSource(sourceId);
    const progress = await createLibraryRowsRepository(pool).sourceProgress(sourceId);
    const detail = (await knowledge.getSourceDetail(sourceId))!;
    const replaced = new Set(detail.history.filter((h) => !h.isCurrent).map((h) => h.id));
    return {
      objectRead: [...read.values()][0]!.counts!.passages,
      locate: located!.counts.passages,
      library: progress!.steps.chunks.indexed,
      page: detail.documents
        .filter((document) => !replaced.has(document.id))
        .reduce((total, document) => total + document.chunks.length, 0),
      documents: detail.documents.map((document) => document.id)
    };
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

    // The topic tree's hook fails once: it is told after the stage is recorded, so the run goes on.
    failNextNotesChanged = true;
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
    // The kept notes are never moved: both stay on the previous text, no longer current, and the
    // Source page lists them as notes of the previous text, not among its current notes.
    for (const kept of [source.approved, source.edited])
      expect(byId.get(kept)).toMatchObject({ documentId: source.oldDocumentId, current: false });
    const detail = (await knowledge.getSourceDetail(source.sourceId))!;
    expect(detail.atomicNotes.map((note) => note.id).toSorted()).toEqual(
      fresh.map((note) => note.id).toSorted()
    );
    expect(detail.previousVersionNotes.map((note) => note.id).toSorted()).toEqual(
      [source.approved, source.edited].toSorted()
    );
  });

  it("lists the person's kept notes as notes of the previous text: not archived, their page opens (Ruling 2)", async () => {
    const source = await importedSource();
    const oldVersion = await createDocumentRepository(pool).findById(source.oldDocumentId);
    await editText(source.sourceId);
    await requestUpdate(source.sourceId);
    await drain();
    const detail = (await knowledge.getSourceDetail(source.sourceId))!;
    const approved = detail.previousVersionNotes.find((note) => note.id === source.approved)!;
    expect(approved).toMatchObject({
      status: "approved",
      citedDocumentId: source.oldDocumentId,
      citedVersionAt: oldVersion!.createdAt.toISOString()
    });
    expect(detail.atomicNotes.some((note) => note.id === source.approved)).toBe(false);
    // The archived plain note is not a note of the previous text: only kept notes are.
    expect(detail.previousVersionNotes.some((note) => note.id === source.plain)).toBe(false);
    // The detail passes the IPC schema with the new field.
    expect(sourceDetailSchema.parse(detail).previousVersionNotes).toHaveLength(2);
    const page = await createNotePageRepository(pool).readPage(source.approved, {
      relationLimit: 5,
      contentLanguage: "en"
    });
    expect(page).not.toBeNull();
  });

  it("leaves the previous notes as they were when the notes stage fails, and takes the new text's passages back", async () => {
    const source = await importedSource();
    const newDocumentId = await editText(source.sourceId);
    aiMode = "fail";
    prompts.length = 0;
    const batch = await requestUpdate(source.sourceId);
    const runId = batch.queued[0]!.ingestionRunId;
    try {
      await drain();
      // The run reached its notes stage and the model call failed there, for good.
      expect(prompts).toHaveLength(1);
      const job = (
        await pool.query<{ status: string }>("select status::text from jobs where id = $1", [
          batch.queued[0]!.jobId
        ])
      ).rows[0]!;
      expect(job.status).toBe("failed");
    } finally {
      aiMode = "notes";
    }
    await expectPreviousNotesIntact(source);
    // R3: the new text's passages written at the chunk commit are gone, with their spans and
    // embeddings, and its chunking is undone: the source reads "saved, not updated" again.
    expect(await runOf(runId)).toMatchObject({ status: "failed", chunking: false });
    expect(await count("select count(*) from chunks where document_id = $1", [newDocumentId])).toBe(
      0
    );
    expect(
      await count("select count(*) from source_spans where document_id = $1", [newDocumentId])
    ).toBe(0);
    expect(
      (await createDocumentRepository(pool).findById(source.oldDocumentId))?.metadata
    ).toMatchObject({ supersessionPendingFor: newDocumentId });
    // Ask reads the previous text only, as before the run (probe B).
    const rows = (await createConsultationRepository(pool).candidates(
      [source.sourceId],
      "stomata open dawn carbon dioxide",
      false
    )) as Array<{ documentId: string }>;
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((row) => row.documentId === source.oldDocumentId)).toBe(true);
    expect(await passagesShown(source.sourceId)).toMatchObject({
      objectRead: 0,
      locate: 0,
      library: 0,
      page: 0
    });
    // The next update chunks the new text anew and switches.
    await requestUpdate(source.sourceId);
    await drain();
    expect(
      (await createDocumentRepository(pool).findById(source.oldDocumentId))?.metadata
        .supersededByDocumentId
    ).toBe(newDocumentId);
    expect(await passagesShown(source.sourceId)).toMatchObject({ objectRead: 2, page: 2 });
  });

  it("leaves the previous notes exactly as they were when the run is cancelled mid-generation", async () => {
    const source = await importedSource();
    const newDocumentId = await editText(source.sourceId);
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
    // The cancel took the new text's passages back too (R3).
    expect(await count("select count(*) from chunks where document_id = $1", [newDocumentId])).toBe(
      0
    );
    expect((await runOf(batch.queued[0]!.ingestionRunId)).chunking).toBe(false);
  });

  it("cancels the run of a queued update job, so the source takes the next request and save (probe H)", async () => {
    const source = await importedSource();
    await editText(source.sourceId);
    const batch = await requestUpdate(source.sourceId);
    const canceled = await supervisor.requestCancel(batch.queued[0]!.jobId!);
    expect(canceled?.status).toBe("canceled");
    expect(await runOf(batch.queued[0]!.ingestionRunId)).toMatchObject({ status: "canceled" });
    const again = await requestUpdate(source.sourceId);
    expect(again.queued).toHaveLength(1);
    await supervisor.requestCancel(again.queued[0]!.jobId!);
    // The text can be saved again: the save refuses only a live run. The unprocessed first edit
    // is superseded at once, and the original text now waits for the second edit's update.
    const second = await editText(source.sourceId, `${newText}\n\nGuard cells close at noon.`);
    expect(
      (await createDocumentRepository(pool).findById(source.oldDocumentId))?.metadata
    ).toMatchObject({ supersessionPendingFor: second });
    await requestUpdate(source.sourceId);
    await drain();
    expect(await passagesShown(source.sourceId)).toMatchObject({ objectRead: 3, page: 3 });
    expect(
      (await createDocumentRepository(pool).findById(source.oldDocumentId))?.metadata
        .supersededByDocumentId
    ).toBe(second);
  });

  it("fails at startup a pending run whose job is missing or ended, with its reason", async () => {
    const source = await importedSource();
    const runs = createIngestionRunRepository(pool);
    const orphan = await runs.create({ sourceItemId: source.sourceId, currentStage: "queued" });
    const batch = await requestUpdate(source.sourceId).catch((error: unknown) => String(error));
    // The orphan run refuses the source until the recovery ends it.
    expect(batch).toContain("sourceWorkspace.processing");
    expect(await runs.recoverInterrupted()).toBeGreaterThanOrEqual(1);
    expect(await runOf(orphan.id)).toMatchObject({ status: "failed", error: "job_missing" });
    // A pending run whose job was cancelled behind its back ends cancelled.
    const queued = await requestUpdate(source.sourceId);
    await pool.query("update jobs set status = 'canceled' where id = $1", [
      queued.queued[0]!.jobId
    ]);
    await runs.recoverInterrupted();
    expect(await runOf(queued.queued[0]!.ingestionRunId)).toMatchObject({ status: "canceled" });
    expect((await requestUpdate(source.sourceId)).queued).toHaveLength(1);
  });

  it("leaves the previous notes as they were, and no orphan run, when the request throws after queueing", async () => {
    const source = await importedSource();
    await editText(source.sourceId);
    // The database refuses the job insert: the run was created, the request throws.
    const failing = failingService(/^\s*insert into "?jobs"?/i, "simulated_queue_failure");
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

  it("writes the job and its run's link in one transaction: a failure between them leaves no job behind (probe G)", async () => {
    const source = await importedSource();
    await editText(source.sourceId);
    const failing = failingService(
      /update\s+"?ingestion_runs"?\s+set[\s\S]*"job_id" = \$/i,
      "simulated_run_update_failure"
    );
    await expect(requestUpdate(source.sourceId, failing)).rejects.toThrow(
      "simulated_run_update_failure"
    );
    expect(
      await count(
        "select count(*) from jobs where type = 'ingestion' and status = 'queued' and payload->>'sourceItemId' = $1",
        [source.sourceId]
      )
    ).toBe(0);
    expect((await requestUpdate(source.sourceId)).queued).toHaveLength(1);
    prompts.length = 0;
    await drain();
    expect(prompts).toHaveLength(1);
    const runs = await pool.query<{ status: string; hasJob: boolean }>(
      `select status::text, job_id is not null as "hasJob" from ingestion_runs
        where source_item_id = $1 and run_kind = 'reingestion' order by created_at`,
      [source.sourceId]
    );
    expect(runs.rows).toEqual([
      { status: "failed", hasJob: false },
      { status: "succeeded", hasJob: true }
    ]);
  });

  it("resumes after a crash between the notes commit and the stage's end: no note archived and current, none lost", async () => {
    const source = await importedSource();
    const newDocumentId = await editText(source.sourceId);
    const batch = await requestUpdate(source.sourceId);
    const jobId = batch.queued[0]!.jobId!;
    // First attempt: the notes are committed (and the plain note archived), then the job dies
    // before the stage is checkpointed. Its notes include one the second attempt will not make.
    extraNote = "An idea only the first attempt had";
    crashAfterNotesCommit = true;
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
    // An empty regeneration with no text to switch to takes nothing away either.
    expect(
      await createAtomicNoteRepository(pool).replaceGeneratedForSource(source.sourceId, [])
    ).toEqual({ written: [], archivedNoteIds: [] });
    await expectPreviousNotesIntact(source);
  });

  it("archives and switches in one transaction when the update makes no notes, and tells the tree (probe D)", async () => {
    const source = await importedSource();
    const newDocumentId = await editText(source.sourceId);
    archivedHandedToTree.length = 0;
    aiMode = "empty";
    try {
      await requestUpdate(source.sourceId);
      await drain();
    } finally {
      aiMode = "notes";
    }
    const notes = new Map((await notesOf(source.sourceId)).map((note) => [note.id, note]));
    expect(notes.get(source.plain)).toMatchObject({ status: "archived", current: false });
    expect(notes.get(source.approved)).toMatchObject({ status: "approved", current: false });
    expect(notes.get(source.edited)).toMatchObject({ current: false, protected: true });
    expect(notes.get(source.edited)!.documentId).not.toBe(newDocumentId);
    expect(
      (await createDocumentRepository(pool).findById(source.oldDocumentId))?.metadata
        .supersededByDocumentId
    ).toBe(newDocumentId);
    expect(archivedHandedToTree).toEqual([[source.plain]]);
  });

  it("refuses to process a replaced text before any model call (R2, probe C)", async () => {
    // A first run whose notes failed: its job can be retried later.
    aiMode = "fail";
    const sourceId = randomUUID();
    await pool.query(
      `insert into source_items (id, type, title, language, metadata)
       values ($1, 'PersonalNote', 'Leaf notes', 'en', $2::jsonb)`,
      [sourceId, { descriptor: { type: "PersonalNote", title: "Leaf notes", language: "en" } }]
    );
    const old = await createDocumentRepository(pool).create({
      sourceItemId: sourceId,
      title: "Leaf notes",
      canonicalMarkdown: oldText,
      contentHash: sha(oldText),
      language: "en"
    });
    let batch: Awaited<ReturnType<HierarchicalIngestionService["process"]>>;
    try {
      batch = await hierarchy.process({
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
    } finally {
      aiMode = "notes";
    }
    await editText(sourceId);
    prompts.length = 0;
    const jobId = batch.queued[0]!.jobId!;
    expect(await supervisor.retry(jobId)).not.toBeNull();
    await drain();
    expect(prompts).toHaveLength(0);
    const refused = await runOf(batch.queued[0]!.ingestionRunId);
    expect(refused.status).toBe("failed");
    expect(refused.error).toContain("errors.common.validationFailed");
    // The knowledge stages refuse it too, before their model call.
    await expect(knowledge.generateAtomicNotes(sourceId, old.id)).rejects.toThrow(
      "errors.common.validationFailed"
    );
    await expect(
      KnowledgeService.prototype.summarizeSource.call(knowledge, sourceId, old.id)
    ).rejects.toThrow("errors.common.validationFailed");
    expect(prompts).toHaveLength(0);
  });

  it("counts only the current text on the Source page, the object card and the Library row (R1)", async () => {
    const source = await importedSource();
    expect(await passagesShown(source.sourceId)).toMatchObject({
      objectRead: 2,
      locate: 2,
      library: 2,
      page: 2
    });
    const first = await editText(source.sourceId);
    // Saved, not updated: the page reads the new text (no passages yet); the replaced text stays
    // in the detail for a citation to land in, marked as not current.
    const saved = await passagesShown(source.sourceId);
    expect(saved).toMatchObject({ objectRead: 0, locate: 0, library: 0, page: 0 });
    expect(saved.documents.toSorted()).toEqual([first, source.oldDocumentId].toSorted());
    await requestUpdate(source.sourceId);
    await drain();
    const updated = await passagesShown(source.sourceId);
    expect(updated).toMatchObject({ objectRead: 2, locate: 2, library: 2, page: 2 });
    expect(updated.documents).toEqual([first]);
    // A second edit and its update: the same, never both texts counted.
    const second = await editText(source.sourceId, `${newText}\n\nGuard cells close at noon.`);
    expect(await passagesShown(source.sourceId)).toMatchObject({ objectRead: 0, page: 0 });
    expect(
      (await createDocumentRepository(pool).findById(first))?.metadata.supersessionPendingFor
    ).toBe(second);
    await requestUpdate(source.sourceId);
    await drain();
    expect(await passagesShown(source.sourceId)).toMatchObject({
      objectRead: 3,
      locate: 3,
      library: 3,
      page: 3,
      documents: [second]
    });
  });

  it("supersedes at the save a text that was never processed (an import-only source)", async () => {
    const sourceId = randomUUID();
    await pool.query(
      `insert into source_items (id, type, title, language, metadata)
       values ($1, 'PersonalNote', 'Leaf notes', 'en', $2::jsonb)`,
      [sourceId, { descriptor: { type: "PersonalNote", title: "Leaf notes", language: "en" } }]
    );
    const old = await createDocumentRepository(pool).create({
      sourceItemId: sourceId,
      title: "Leaf notes",
      canonicalMarkdown: oldText,
      contentHash: sha(oldText),
      language: "en"
    });
    const next = await editText(sourceId);
    expect((await createDocumentRepository(pool).findById(old.id))?.metadata).toMatchObject({
      supersededByDocumentId: next
    });
    expect((await passagesShown(sourceId)).documents).toEqual([next]);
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
    await supervisor.requestCancel(integration.queued[0]!.jobId!);
    expect(await runOf(integration.queued[0]!.ingestionRunId)).toMatchObject({
      status: "canceled"
    });
  });

  it("serializes two concurrent requests on the source's row lock (probe F)", async () => {
    const source = await importedSource();
    await editText(source.sourceId);
    let sawWaiter = false;
    const pausing = new HierarchicalIngestionService({
      getPool: () =>
        new Proxy(pool, {
          get(target, property, receiver) {
            if (property === "query")
              return async (text: unknown, values?: unknown) => {
                if (typeof text === "string" && /insert into "?processing_batches"?/i.test(text)) {
                  for (let i = 0; i < 200 && !sawWaiter; i += 1) {
                    const waiting = await target.query<{ n: number }>(
                      "select count(*)::int as n from pg_stat_activity where wait_event_type = 'Lock'"
                    );
                    sawWaiter = waiting.rows[0]!.n > 0;
                    if (!sawWaiter) await new Promise((done) => setTimeout(done, 10));
                  }
                }
                return target.query(text as string, values as unknown[]);
              };
            return Reflect.get(target, property, receiver);
          }
        })
    });
    const first = requestUpdate(source.sourceId, pausing);
    await new Promise((done) => setTimeout(done, 30));
    const results = await Promise.allSettled([first, requestUpdate(source.sourceId)]);
    expect(sawWaiter).toBe(true);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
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

  const searchablePlan = (sourceId: string) =>
    ProcessingPlanRequestSchema.parse({
      preset: "search_ready",
      requestedStages: [],
      scope: "source_only",
      targetSourceItemIds: [sourceId]
    });

  /** A source with the old text, no run yet. */
  const bareSource = async () => {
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
    return { sourceId, oldDocumentId: document.id };
  };

  it("switches the texts at the chunks for a plan without notes when no note rests on the previous text", async () => {
    const { sourceId, oldDocumentId } = await bareSource();
    await hierarchy.process({
      plan: searchablePlan(sourceId),
      runKind: "initial",
      trigger: "interactive_import"
    });
    await drain();
    const newDocumentId = await editText(sourceId);
    await hierarchy.process({
      plan: searchablePlan(sourceId),
      runKind: "reingestion",
      trigger: "library_action"
    });
    await drain();
    expect(
      (await createDocumentRepository(pool).findById(oldDocumentId))?.metadata
        .supersededByDocumentId
    ).toBe(newDocumentId);
    expect(await passagesShown(sourceId)).toMatchObject({ objectRead: 2, page: 2 });
  });

  it("never switches a text with notes at the chunks: a plan without notes leaves it pending (M3)", async () => {
    const source = await importedSource();
    const newDocumentId = await editText(source.sourceId);
    await hierarchy.process({
      plan: searchablePlan(source.sourceId),
      runKind: "reingestion",
      trigger: "library_action"
    });
    await drain();
    // The previous text keeps its notes current and stays the one Ask reads; the run, which
    // ended without the switch, took the new passages back.
    expect(
      (await createDocumentRepository(pool).findById(source.oldDocumentId))?.metadata
    ).toMatchObject({ supersessionPendingFor: newDocumentId });
    await expectPreviousNotesIntact(source);
    expect(await count("select count(*) from chunks where document_id = $1", [newDocumentId])).toBe(
      0
    );
    // A notes run then switches.
    await requestUpdate(source.sourceId);
    await drain();
    expect(
      (await createDocumentRepository(pool).findById(source.oldDocumentId))?.metadata
        .supersededByDocumentId
    ).toBe(newDocumentId);
  });

  it("gives one current note per passage when a plan outside the replace policy runs after an edit (P1, P1b)", async () => {
    for (const request of [
      { runKind: "missing_stages" as const, trigger: "library_action" as const },
      { runKind: "reingestion" as const, trigger: "interactive_import" as const }
    ]) {
      const source = await importedSource();
      const newDocumentId = await editText(source.sourceId);
      await hierarchy.process({
        plan: ProcessingPlanRequestSchema.parse({
          preset: "full_knowledge",
          requestedStages: [],
          scope: "source_only",
          targetSourceItemIds: [source.sourceId],
          forceRegeneration: false,
          previousArtifactPolicy: "reuse_valid"
        }),
        ...request
      });
      await drain();
      const current = (await notesOf(source.sourceId)).filter((note) => note.current);
      // One per passage of the new text, nothing kept twice.
      expect(current.map((note) => note.idea).toSorted()).toEqual(newText.split("\n\n").toSorted());
      expect(current.every((note) => note.documentId === newDocumentId)).toBe(true);
    }
  });

  it("takes back an update that ends without the switch, so a later edit and update leave one text (P3)", async () => {
    const source = await importedSource();
    const consultation = createConsultationRepository(pool);
    const askDocuments = async () =>
      (
        (await consultation.candidates(
          [source.sourceId],
          "stomata open dawn carbon dioxide",
          false
        )) as Array<{ documentId: string }>
      ).map((row) => row.documentId);
    const b = await editText(source.sourceId);
    aiMode = "unrouted";
    try {
      await requestUpdate(source.sourceId);
      await drain();
    } finally {
      aiMode = "notes";
    }
    // The run "succeeded" with no writer route: no switch, so its passages were taken back.
    expect(await count("select count(*) from chunks where document_id = $1", [b])).toBe(0);
    expect(new Set(await askDocuments())).toEqual(new Set([source.oldDocumentId]));
    const c = await editText(source.sourceId, `${newText}\n\nGuard cells close at noon.`);
    expect(
      (await createDocumentRepository(pool).findById(source.oldDocumentId))?.metadata
    ).toMatchObject({ supersessionPendingFor: c });
    expect((await createDocumentRepository(pool).findById(b))?.metadata).toMatchObject({
      supersededByDocumentId: c
    });
    expect(new Set(await askDocuments())).toEqual(new Set([source.oldDocumentId]));
    await requestUpdate(source.sourceId);
    await drain();
    const asked = await askDocuments();
    expect(asked.length).toBeGreaterThan(0);
    expect(new Set(asked)).toEqual(new Set([c]));
    expect(await passagesShown(source.sourceId)).toMatchObject({ page: 3, documents: [c] });
  });

  it("treats a chunked edit that never switched as unprocessed at the next save (M1a)", async () => {
    const source = await importedSource();
    const b = await editText(source.sourceId);
    // A stranded state as an old build could leave it: the new text chunked, no switch, no run.
    await pool.query(
      `insert into source_spans (id, document_id, source_item_id, start_offset, end_offset)
       values ($1, $2, $3, 0, 10)`,
      [randomUUID(), b, source.sourceId]
    );
    await pool.query(
      `insert into chunks (id, document_id, source_item_id, chunk_index, content, content_hash)
       values ($1, $2, $3, 0, 'Stranded passage.', 'stranded')`,
      [randomUUID(), b, source.sourceId]
    );
    const c = await editText(source.sourceId, `${newText}\n\nGuard cells close at noon.`);
    expect((await createDocumentRepository(pool).findById(b))?.metadata).toMatchObject({
      supersededByDocumentId: c
    });
    expect(
      (await createDocumentRepository(pool).findById(source.oldDocumentId))?.metadata
    ).toMatchObject({ supersessionPendingFor: c });
  });

  it("rewinds at startup an update that a cancel and a quit ended without the switch (P6)", async () => {
    const source = await importedSource();
    const b = await editText(source.sourceId);
    const batch = await requestUpdate(source.sourceId);
    const jobId = batch.queued[0]!.jobId!;
    let die: (error: Error) => void = () => undefined;
    let enter: () => void = () => undefined;
    const inCall = new Promise<void>((done) => (enter = done));
    const original = knowledge.generateAtomicNotes;
    knowledge.generateAtomicNotes = async () => {
      enter();
      return new Promise<never>((_, reject) => (die = reject));
    };
    const running = supervisor.runOnce();
    try {
      await inCall;
      // The person cancels, the app quits before the worker sees it; the next start recovers.
      await pool.query("update jobs set cancel_requested_at = now() where id = $1", [jobId]);
      await createJobRepository(pool).recoverInterrupted();
      await createIngestionRunRepository(pool).recoverInterrupted();
      expect(await count("select count(*) from chunks where document_id = $1", [b])).toBe(2);
      await supervisor.recoverUnswitchedEditorialTexts();
      expect(await count("select count(*) from chunks where document_id = $1", [b])).toBe(0);
      expect(
        (await createDocumentRepository(pool).findById(source.oldDocumentId))?.metadata
      ).toMatchObject({ supersessionPendingFor: b });
      await expectPreviousNotesIntact(source);
    } finally {
      knowledge.generateAtomicNotes = original;
      die(new Error("simulated_quit"));
      await running.catch(() => undefined);
    }
  });

  it("keeps a multi-passage kept note consistently non-current after the update (P5)", async () => {
    const { sourceId, oldDocumentId } = await bareSource();
    aiMode = "spanning";
    try {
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
    } finally {
      aiMode = "notes";
    }
    const spanning = (await notesOf(sourceId))[0]!;
    await createAtomicNoteRepository(pool).review({ id: spanning.id, action: "approve" });
    const oldChunks = (
      await pool.query<{ id: string }>("select id from chunks where document_id = $1", [
        oldDocumentId
      ])
    ).rows.map((row) => row.id);
    expect(oldChunks).toHaveLength(2);
    await editText(sourceId);
    await requestUpdate(sourceId);
    await drain();
    // All its passages are in the one text it was made from, now superseded: it is not current
    // on the Source page, in the Library count nor in Ask's note contexts, and it is listed as a
    // note of the previous text.
    const detail = (await knowledge.getSourceDetail(sourceId))!;
    expect(detail.atomicNotes.some((note) => note.id === spanning.id)).toBe(false);
    expect(detail.previousVersionNotes.map((note) => note.id)).toEqual([spanning.id]);
    const progress = await createLibraryRowsRepository(pool).sourceProgress(sourceId);
    expect(progress!.steps.notes.soFar).toBe(detail.atomicNotes.length);
    const contexts = await createKnowledgeConsultationRepository(pool).contexts(
      [sourceId],
      oldChunks,
      false
    );
    expect(contexts.some((context) => context.kind === "atomic_note")).toBe(false);
  });

  it("leaves a saved answer citing a passage taken back readable, the citation unavailable", async () => {
    const source = await importedSource();
    const b = await editText(source.sourceId);
    const questions = createQuestionRepository(pool);
    let questionId = "";
    const original = knowledge.generateAtomicNotes;
    // While the update runs, an answer cites one of the new passages; the update then fails.
    knowledge.generateAtomicNotes = async () => {
      const chunk = (
        await pool.query<{ id: string }>(
          "select id from chunks where document_id = $1 order by chunk_index limit 1",
          [b]
        )
      ).rows[0]!;
      const question = await questions.create({ text: "Leaves?", privacy: "offline_only" });
      questionId = question.id;
      await questions.appendAnswer(question.id, {
        paragraphs: [{ markdown: "An answer.", citations: [1] }],
        citations: [{ ordinal: 1, kind: "chunk", targetId: chunk.id }],
        provenance: { route: "class:answer" },
        status: "complete",
        startedAt: new Date(),
        completedAt: new Date()
      });
      throw new Error("stub_notes_failed");
    };
    try {
      await requestUpdate(source.sourceId);
      await drain();
    } finally {
      knowledge.generateAtomicNotes = original;
    }
    expect(await count("select count(*) from chunks where document_id = $1", [b])).toBe(0);
    const read = await questions.get(questionId);
    expect(read!.answers[0]!.citations[0]).toMatchObject({ unavailable: true, address: null });
  });

  /** The new text chunked and never switched, as a crash or an old build can leave it. */
  const strand = async (sourceId: string, documentId: string) => {
    const chunkId = randomUUID();
    await pool.query(
      `insert into source_spans (id, document_id, source_item_id, start_offset, end_offset)
       values ($1, $2, $3, 0, 10)`,
      [randomUUID(), documentId, sourceId]
    );
    await pool.query(
      `insert into chunks (id, document_id, source_item_id, chunk_index, content, content_hash)
       values ($1, $2, $3, 0, 'Stranded passage.', 'stranded')`,
      [chunkId, documentId, sourceId]
    );
    return chunkId;
  };

  const chunksOf = (documentId: string) =>
    count("select count(*) from chunks where document_id = $1", [documentId]);

  it("resets the graph's checkpoint with the passages it takes back, so a reuse run builds it again (r4 item 3)", async () => {
    const source = await importedSource();
    const b = await editText(source.sourceId);
    await strand(source.sourceId, b);
    const done = { status: "completed" };
    const runId = (
      await pool.query<{ id: string }>(
        `insert into ingestion_runs (source_item_id, status, current_stage, stages_checkpoint, effective_stages)
         values ($1, 'failed', 'knowledgeGraph', $2::jsonb, '[]'::jsonb) returning id`,
        [
          source.sourceId,
          { chunking: done, embedding: done, knowledgeGraph: done, summarization: done }
        ]
      )
    ).rows[0]!.id;
    for (const stage of ["chunking", "embedding", "knowledgeGraph", "summarization"])
      await pool.query(
        `insert into ingestion_run_stages (ingestion_run_id, stage, status, progress, completed_at, ended_at)
         values ($1, $2, 'completed', 10000, now(), now())`,
        [runId, stage]
      );
    expect(
      await rewindUnswitchedEditorialText(pool, {
        ingestionRunId: runId,
        sourceItemId: source.sourceId,
        documentId: b
      })
    ).toMatchObject({ status: "rewound" });
    const checkpoint = (await createIngestionRunRepository(pool).findById(runId))!.stagesCheckpoint;
    expect(Object.keys(checkpoint)).toEqual(["summarization"]);
    expect(
      (
        await pool.query<{ stage: string; status: string }>(
          "select stage, status::text as status from ingestion_run_stages where ingestion_run_id = $1 order by stage",
          [runId]
        )
      ).rows
    ).toEqual([
      { stage: "chunking", status: "pending" },
      { stage: "embedding", status: "pending" },
      { stage: "knowledgeGraph", status: "pending" },
      { stage: "summarization", status: "completed" }
    ]);
  });

  it("skips the passages up front for a summary request on an edited text whose previous text keeps notes (r4 item 4)", async () => {
    const source = await importedSource();
    const b = await editText(source.sourceId);
    const sourceVector = () =>
      pool.query(
        "select content_hash from embeddings_1024 where target_type = 'source_item' and target_id = $1 union all select content_hash from embeddings_768 where target_type = 'source_item' and target_id = $1 union all select content_hash from embeddings_256 where target_type = 'source_item' and target_id = $1",
        [source.sourceId]
      );
    const vectorBefore = (await sourceVector()).rows;
    const chunker = vi.spyOn(
      supervisor as unknown as { createContentChunks: (...args: unknown[]) => unknown },
      "createContentChunks"
    );
    const summarized: string[] = [];
    const original = knowledge.summarizeSource;
    knowledge.summarizeSource = async (_sourceId, documentId) => {
      summarized.push(documentId);
      return { configured: true, generated: true } as never;
    };
    try {
      for (const preset of ["summary", "search_ready"] as const) {
        await hierarchy.process({
          plan: ProcessingPlanRequestSchema.parse({
            preset,
            requestedStages: [],
            scope: "source_only",
            targetSourceItemIds: [source.sourceId]
          }),
          runKind: "reingestion",
          trigger: "library_action"
        });
        await drain();
      }
    } finally {
      knowledge.summarizeSource = original;
      chunker.mockRestore();
    }
    // No passage of the new text was ever written; the previous text and its notes stay current.
    expect(chunker).not.toHaveBeenCalled();
    expect(await chunksOf(b)).toBe(0);
    expect(await chunksOf(source.oldDocumentId)).toBe(2);
    await expectPreviousNotesIntact(source);
    expect(
      (await createDocumentRepository(pool).findById(source.oldDocumentId))?.metadata
    ).toMatchObject({ supersessionPendingFor: b });
    // The runs succeeded and say why, and the summary was made from the new text.
    const runs = (
      await pool.query<{ id: string; status: string }>(
        `select id, status::text as status from ingestion_runs
          where source_item_id = $1 and run_kind = 'reingestion' order by created_at`,
        [source.sourceId]
      )
    ).rows;
    expect(runs.map((run) => run.status)).toEqual(["succeeded", "succeeded"]);
    const stageOf = async (runId: string, stage: string) =>
      (
        await pool.query<{ status: string; reason: string | null }>(
          `select status::text as status, skip_reason as reason from ingestion_run_stages
            where ingestion_run_id = $1 and stage = $2`,
          [runId, stage]
        )
      ).rows[0];
    const awaiting = { status: "skipped", reason: "awaiting_notes_update" };
    expect(await stageOf(runs[0]!.id, "chunking")).toEqual(awaiting);
    expect(await stageOf(runs[0]!.id, "summarization")).toEqual({
      status: "completed",
      reason: null
    });
    expect(await stageOf(runs[1]!.id, "chunking")).toEqual(awaiting);
    expect(await stageOf(runs[1]!.id, "embedding")).toEqual(awaiting);
    expect(summarized).toEqual([b]);
    // The source's vector is still the one built from the previous text.
    expect((await sourceVector()).rows).toEqual(vectorBefore);
    // A notes run then makes the new text current.
    await requestUpdate(source.sourceId);
    await drain();
    expect(await chunksOf(b)).toBe(2);
    expect(
      (await createDocumentRepository(pool).findById(source.oldDocumentId))?.metadata
        .supersededByDocumentId
    ).toBe(b);
  });

  it("recovers at startup only the stranded texts: a mixed library is left as it was (r4 item 6a)", async () => {
    // An import processed, an edit updated with success, an edit only saved.
    const fresh = await bareSource();
    await hierarchy.process({
      plan: searchablePlan(fresh.sourceId),
      runKind: "initial",
      trigger: "interactive_import"
    });
    await drain();
    const updated = await importedSource();
    const updatedText = await editText(updated.sourceId);
    await requestUpdate(updated.sourceId);
    await drain();
    const saved = await importedSource();
    const savedText = await editText(saved.sourceId);
    // Stranded texts whose source has a pending, a running or a parked run (the run ended its
    // job and waits for its link job), and one a note already rests on.
    const busy: Array<{ documentId: string; runId: string }> = [];
    for (const state of ["pending", "running", "parked"] as const) {
      const source = await importedSource();
      const documentId = await editText(source.sourceId);
      await strand(source.sourceId, documentId);
      const runId = (
        await pool.query<{ id: string }>(
          `insert into ingestion_runs (source_item_id, status, current_stage, stages_checkpoint, effective_stages)
           values ($1, $2, 'sourceMatching', '{}'::jsonb, '[]'::jsonb) returning id`,
          [source.sourceId, state === "pending" ? "pending" : "running"]
        )
      ).rows[0]!.id;
      if (state === "parked")
        await pool.query(
          `insert into ingestion_run_stages (ingestion_run_id, stage, status, skip_reason, progress)
           values ($1, 'sourceMatching', 'waiting_for_review', 'linking', 0)`,
          [runId]
        );
      busy.push({ documentId, runId });
    }
    const noted = await importedSource();
    const notedText = await editText(noted.sourceId);
    const notedChunk = await strand(noted.sourceId, notedText);
    await pool.query("update atomic_notes set evidence_chunk_id = $1 where id = $2", [
      notedChunk,
      noted.plain
    ]);
    const counts = async () => ({
      fresh: await count("select count(*) from chunks where source_item_id = $1", [fresh.sourceId]),
      updated: await chunksOf(updatedText),
      saved: await chunksOf(saved.oldDocumentId),
      savedText: await chunksOf(savedText),
      busy: await Promise.all(busy.map((text) => chunksOf(text.documentId))),
      noted: await chunksOf(notedText)
    });
    const before = await counts();
    expect(before).toEqual({
      fresh: 2,
      updated: 2,
      saved: 2,
      savedText: 0,
      busy: [1, 1, 1],
      noted: 1
    });
    // Only this case's texts are looked at: other cases share the database.
    const mine = new Set([
      updatedText,
      savedText,
      notedText,
      ...busy.map((text) => text.documentId)
    ]);
    const listedMine = async () =>
      (await listUnswitchedEditorialTexts(pool))
        .map((text) => text.documentId)
        .filter((id) => mine.has(id))
        .toSorted();
    const warn = vi.spyOn(quiet, "warn");
    try {
      expect(await listedMine()).toEqual([]);
      await supervisor.recoverUnswitchedEditorialTexts();
    } finally {
      warn.mockRestore();
      await pool.query("update ingestion_runs set status = 'failed' where id = any($1::uuid[])", [
        busy.map((text) => text.runId)
      ]);
    }
    expect(await counts()).toEqual(before);
    // The text a note rests on is not listed, so no start says it is kept again (r4 item 5).
    expect((warn.mock.calls as unknown[][]).flat()).not.toContain(
      "editorial_rewind_kept_for_notes"
    );
    // Once their runs ended, the busy ones are recovered; the noted one is still left out.
    expect(await listedMine()).toEqual(busy.map((text) => text.documentId).toSorted());
    await supervisor.recoverUnswitchedEditorialTexts();
    expect((await counts()).busy).toEqual([0, 0, 0]);
    expect(await chunksOf(notedText)).toBe(1);
  });

  it("lists each kept note once across two updates, the newest version first (r4 item 6b)", async () => {
    const source = await importedSource();
    const b = await editText(source.sourceId);
    await requestUpdate(source.sourceId);
    await drain();
    const onB = (await notesOf(source.sourceId)).filter(
      (note) => note.documentId === b && note.current
    );
    await createAtomicNoteRepository(pool).review({ id: onB[0]!.id, action: "approve" });
    const c = await editText(source.sourceId, `${newText}\n\nGuard cells close at noon.`);
    await requestUpdate(source.sourceId);
    await drain();
    expect(
      (await createDocumentRepository(pool).findById(b))?.metadata.supersededByDocumentId
    ).toBe(c);
    const detail = (await knowledge.getSourceDetail(source.sourceId))!;
    const listed = detail.previousVersionNotes;
    expect(new Set(listed.map((note) => note.id)).size).toBe(listed.length);
    // Newest cited version first: the note kept on B, then the two kept on A.
    expect(listed).toHaveLength(3);
    expect(listed[0]).toMatchObject({ id: onB[0]!.id, citedDocumentId: b });
    expect(
      listed
        .slice(1)
        .map((note) => note.id)
        .toSorted()
    ).toEqual([source.approved, source.edited].toSorted());
    expect(listed.slice(1).every((note) => note.citedDocumentId === source.oldDocumentId)).toBe(
      true
    );
    expect(listed[0]!.citedVersionAt > listed[2]!.citedVersionAt).toBe(true);
    expect(detail.atomicNotes.every((note) => !listed.some((kept) => kept.id === note.id))).toBe(
      true
    );
    expect(() => sourceDetailSchema.parse(detail)).not.toThrow();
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
        division(
          1,
          // 600 astral characters: 1,200 UTF-16 units, the unit the schema's cap counts (probe E).
          "\u{1D400}".repeat(600),
          [{ name: "Caio", role: "editor" }, { name: "\u{1D401}".repeat(200) }],
          markdown.indexOf("# Two")
        )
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
    expect(long.title).toHaveLength(1_000);
    expect(long.metadata.descriptor.title).toBe(long.title);
    // A role outside the enum is a contributor; no role stays the author; a valid one is kept.
    expect(long.metadata.descriptor.creators).toEqual([
      { name: "Ana", role: "contributor" },
      { name: "Bea", role: "author" }
    ]);
    // The astral title is cut at 1,000 units (500 whole characters), and a 400-unit creator name
    // at 300 (150 characters); a cut that would split a pair leaves the character out.
    const astral = rows.find((row) => row.title.startsWith("\u{1D400}"))!;
    expect(astral.title).toBe("\u{1D400}".repeat(500));
    expect(astral.metadata.descriptor.creators).toEqual([
      { name: "Caio", role: "editor" },
      { name: "\u{1D401}".repeat(150), role: "author" }
    ]);
    expect(materializedChildTitle("  ")).toBe("Untitled");
    expect(materializedChildTitle(" Kept as written ")).toBe(" Kept as written ");
    expect(capText("ab\u{1D400}", 3)).toBe("ab");
  });

  it("refuses a part whose root carries a field the schema refuses, with a readable message", async () => {
    const rootId = randomUUID();
    const markdown = "# One\n\nFirst part text.\n\n# Two\n\nSecond part text.";
    // A root stored before the caps: its language is outside the schema's 2-16 characters.
    await pool.query(
      `insert into source_items (id, type, title, language, metadata)
       values ($1, 'Book', 'A book', 'x', $2::jsonb)`,
      [rootId, { descriptor: { type: "Book", title: "A book", language: "x" } }]
    );
    const document = await createDocumentRepository(pool).create({
      sourceItemId: rootId,
      title: "A book",
      canonicalMarkdown: markdown,
      contentHash: sha(markdown)
    });
    const repository = createHierarchicalIngestionRepository(pool);
    const part = (position: number, start: number, end: number) => ({
      id: randomUUID(),
      parentId: null,
      kind: "chapter",
      title: position === 0 ? "One" : "Two",
      level: 1,
      position,
      startSelector: {},
      endSelector: {},
      markdownStart: start,
      markdownEnd: end,
      confidence: 1,
      evidence: [],
      reviewStatus: "accepted" as const,
      isProcessable: true,
      metadata: {}
    });
    const two = markdown.indexOf("# Two");
    const structure = await repository.createDraft({
      rootSourceItemId: rootId,
      rootDocumentId: document.id,
      format: "markdown",
      detectorVersion: "test",
      overallConfidence: 1,
      rawEvidence: {},
      divisions: [part(0, 0, two), part(1, two, markdown.length)]
    });
    await repository.confirm(structure.id);
    await expect(repository.materializeStructure(structure.id)).rejects.toThrow(
      "errors.ingestion.partDescriptorInvalid"
    );
    expect(
      await count("select count(*) from source_items where parent_source_item_id = $1", [rootId])
    ).toBe(0);
  });
});
