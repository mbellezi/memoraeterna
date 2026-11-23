import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import {
  PostgresSidecarManager,
  closePgPool,
  createJobRepository,
  createPgPool,
  resolvePostgresSidecarPaths,
  runMigrations,
  type PgPool
} from "@app/db";
import { processingPresetStages } from "@app/domain";

import { HierarchicalIngestionService } from "./hierarchical-ingestion-service.js";
import { IngestionService } from "./ingestion-service.js";
import { YouTubeService } from "./youtube-service.js";

// CHX-1: what a capture keeps, against a real database. A capture's identity is its address, its
// content or its video id, never its title; a capture is made searchable when an embedding model is
// ready (its job is an ordinary ingestion job on the heavy lane, what Activity lists) and is stored
// only, saying so, when none is.
const workspace = resolve(import.meta.dirname, "../../../../..");
const sidecar = resolvePostgresSidecarPaths({ cwd: workspace, env: process.env });
const sidecarInstalled = existsSync(join(sidecar.binDir, "postgres"));

describe.skipIf(!sidecarInstalled)("captures on a real PostgreSQL database", () => {
  let workDir = "";
  let manager: PostgresSidecarManager | undefined;
  let pool: PgPool | undefined;

  beforeAll(async () => {
    workDir = await mkdtemp(join(tmpdir(), "memora-capture-"));
    let connection: Awaited<ReturnType<PostgresSidecarManager["start"]>> | undefined;
    for (let attempt = 1; !connection; attempt += 1) {
      manager = new PostgresSidecarManager({
        binDir: sidecar.binDir,
        dataDir: join(workDir, `data-${attempt}`),
        database: "memora_capture_test",
        user: "memora_capture_test",
        password: `capture-${randomUUID()}`,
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
    pool = createPgPool({ connectionString: connection.connectionString, max: 4 });
    await runMigrations(pool, join(workspace, "packages/db/drizzle"), {
      seedFolder: join(workspace, "packages/db/seed")
    });
  }, 120_000);

  afterAll(async () => {
    if (pool) await closePgPool(pool);
    await manager?.stop().catch(() => undefined);
    if (workDir) await rm(workDir, { recursive: true, force: true });
  });

  const service = (
    options: {
      ready?: boolean;
      youtube?: YouTubeService;
    } = {}
  ) =>
    new IngestionService({
      getPool: () => pool!,
      getStorageSettings: async () => ({
        obsidianVaultPath: null,
        managedRoot: "Memora",
        obsidianSyncEnabled: false,
        obsidianSyncPaused: false,
        uploadCopiesEnabled: false,
        uploadCopiesFolderPath: null,
        updatedAt: new Date(0).toISOString()
      }),
      userDataPath: workDir,
      resourcesPath: workDir,
      workspaceRoot: workDir,
      isPackaged: false,
      fetchExternalPage: async () => new Response("", { status: 500 }),
      hierarchicalIngestionService: new HierarchicalIngestionService({ getPool: () => pool! }),
      ...(options.youtube ? { youtubeService: options.youtube } : {}),
      ...(options.ready === undefined ? {} : { captureEmbeddingReady: async () => options.ready! })
    });
  const capturedAt = new Date(0).toISOString();
  const count = async () =>
    Number(
      (await pool!.query<{ n: number }>(`select count(*)::int as n from source_items`)).rows[0]?.n
    );
  const page = (url: string, title: string, text: string) => ({
    requestId: randomUUID(),
    url,
    title,
    capturedAt,
    markdown: `# ${title}\n\n${text}`,
    metadata: {}
  });
  const selection = (url: string, title: string, text: string) => ({
    requestId: randomUUID(),
    url,
    title,
    capturedAt,
    selection: text,
    metadata: {}
  });

  it("keeps two selections of one page with one title as two sources", async () => {
    const capture = service({ ready: true });
    const before = await count();
    const first = await capture.captureSelection(
      selection("https://example.com/a", "One title", "The first selected idea.")
    );
    const second = await capture.captureSelection(
      selection("https://example.com/a", "One title", "A second, different idea.")
    );
    expect(second.duplicate).toBe(false);
    expect(second.sourceItemId).not.toBe(first.sourceItemId);
    expect(await count()).toBe(before + 2);
  });

  it("keeps a page and then a selection of it as two sources", async () => {
    const capture = service({ ready: true });
    const before = await count();
    const whole = await capture.captureWebPage(
      page("https://example.com/b", "Page B", "The whole page body.")
    );
    const part = await capture.captureSelection(
      selection("https://example.com/b", "Page B", "The whole page body.")
    );
    expect(part.duplicate).toBe(false);
    expect(part.sourceItemId).not.toBe(whole.sourceItemId);
    expect(await count()).toBe(before + 2);
  });

  it("keeps two pages that share a constant <title> and reports the same page twice as a duplicate", async () => {
    const capture = service({ ready: true });
    const before = await count();
    const home = await capture.captureWebPage(
      page("https://app.example.com/1", "Example App", "First screen.")
    );
    const other = await capture.captureWebPage(
      page("https://app.example.com/2", "Example App", "Second screen.")
    );
    expect(other.duplicate).toBe(false);
    expect(await count()).toBe(before + 2);
    // The same address again, even with new text: not captured again, no new revision.
    const again = await capture.captureWebPage(
      page("https://app.example.com/1", "Example App", "First screen, changed since.")
    );
    expect(again).toMatchObject({
      duplicate: true,
      sourceItemId: home.sourceItemId,
      documentId: home.documentId,
      notices: []
    });
    expect(await count()).toBe(before + 2);
    const document = await pool!.query<{ canonicalMarkdown: string }>(
      `select canonical_markdown as "canonicalMarkdown" from documents where source_item_id = $1`,
      [home.sourceItemId]
    );
    expect(document.rows.map((row) => row.canonicalMarkdown)).toEqual([
      expect.stringContaining("First screen.")
    ]);
  });

  it("keeps two videos with one title as two sources and knows a video by its id", async () => {
    const load = vi.fn(async (videoId: string) => ({
      basic_info: { title: "Same title", channel: { id: "UC1", name: "Channel" } },
      captions: { caption_tracks: [{ language_code: "en", kind: "asr" }] },
      getTranscript: async () => ({
        segments: [{ start_ms: 0, snippet: { text: `Spoken words of ${videoId}.` } }]
      })
    }));
    const capture = service({ ready: true, youtube: new YouTubeService(load) });
    const before = await count();
    const video = (videoId: string, url: string) => ({
      requestId: randomUUID(),
      url,
      videoId,
      title: "Same title",
      capturedAt,
      visibleMetadata: {}
    });
    const first = await capture.captureYouTube(
      video("aaaaaaaaaaa", "https://www.youtube.com/watch?v=aaaaaaaaaaa")
    );
    const second = await capture.captureYouTube(
      video("bbbbbbbbbbb", "https://www.youtube.com/watch?v=bbbbbbbbbbb")
    );
    expect(second.duplicate).toBe(false);
    expect(second.sourceItemId).not.toBe(first.sourceItemId);
    expect(await count()).toBe(before + 2);
    const again = await capture.captureYouTube(
      video("aaaaaaaaaaa", "https://youtu.be/aaaaaaaaaaa?t=42")
    );
    expect(again).toMatchObject({ duplicate: true, sourceItemId: first.sourceItemId });
    expect(load).toHaveBeenCalledTimes(2);
    const stored = await pool!.query<{ language: string; metadata: Record<string, unknown> }>(
      `select language, metadata from source_items where id = $1`,
      [first.sourceItemId]
    );
    expect(stored.rows[0]!.language).toBe("en");
    expect(stored.rows[0]!.metadata).toMatchObject({
      videoId: "aaaaaaaaaaa",
      platform: "youtube",
      channel: "Channel",
      transcriptOrigin: "youtube_captions",
      capturedAt
    });
  });

  it("keeps two videos whose details cannot be read as two sources, then completes a stub", async () => {
    const before = await count();
    const video = (videoId: string) => ({
      requestId: randomUUID(),
      url: `https://www.youtube.com/watch?v=${videoId}`,
      videoId,
      title: "Shown title",
      capturedAt,
      visibleMetadata: {}
    });
    const offline = service({
      ready: false,
      youtube: new YouTubeService(async () => {
        throw new Error("network down");
      })
    });
    const first = await offline.captureYouTube(video("ccccccccccc"));
    const second = await offline.captureYouTube(video("ddddddddddd"));
    expect(first.notices).toEqual(["stored_only", "metadata_unavailable", "no_transcript"]);
    expect(second.duplicate).toBe(false);
    expect(second.sourceItemId).not.toBe(first.sourceItemId);
    expect(await count()).toBe(before + 2);
    // Still unreadable: the stored stub and its notices, never an empty list.
    expect(await offline.captureYouTube(video("ccccccccccc"))).toMatchObject({
      duplicate: true,
      sourceItemId: first.sourceItemId,
      notices: ["stored_only", "metadata_unavailable", "no_transcript"]
    });
    // Readable now: the same source is completed and made searchable.
    const online = service({
      ready: true,
      youtube: new YouTubeService(async () => ({
        basic_info: { title: "Real title", channel: { id: "UC2", name: "Channel" } },
        captions: { caption_tracks: [{ language_code: "en", kind: "asr" }] },
        getTranscript: async () => ({
          segments: [{ start_ms: 0, snippet: { text: "The words finally spoken." } }]
        })
      }))
    });
    const completed = await online.captureYouTube(video("ccccccccccc"));
    expect(completed).toMatchObject({
      duplicate: true,
      sourceItemId: first.sourceItemId,
      documentId: first.documentId,
      notices: []
    });
    expect(await count()).toBe(before + 2);
    const stored = await pool!.query<{ title: string; markdown: string; notices: unknown }>(
      `select s.title, d.canonical_markdown as markdown, s.metadata->'captureNotices' as notices
       from source_items s join documents d on d.source_item_id = s.id where s.id = $1`,
      [first.sourceItemId]
    );
    expect(stored.rows).toEqual([
      {
        title: "Real title",
        markdown: expect.stringContaining("The words finally spoken."),
        notices: []
      }
    ]);
    const run = await pool!.query<{ stages: string[]; runKind: string }>(
      `select effective_stages as stages, run_kind as "runKind" from ingestion_runs where id = $1`,
      [completed.ingestionRunId]
    );
    expect(run.rows[0]).toEqual({
      stages: [...processingPresetStages.search_ready],
      runKind: "reingestion"
    });
  });

  it("knows a page reached through a tracker, an anchor or a trailing slash by its normalised address", async () => {
    const capture = service({ ready: true });
    const before = await count();
    const first = await capture.captureWebPage(
      page("https://Example.com/guide/?utm_source=news#intro", "Guide", "The guide's first text.")
    );
    const again = await capture.captureWebPage(
      page("https://example.com/guide?fbclid=abc", "Guide", "The guide, changed since.")
    );
    expect(again).toMatchObject({ duplicate: true, sourceItemId: first.sourceItemId });
    // http and https stay two addresses.
    const insecure = await capture.captureWebPage(
      page("http://example.com/guide", "Guide", "The guide over http.")
    );
    expect(insecure.duplicate).toBe(false);
    expect(await count()).toBe(before + 2);
    const stored = await pool!.query<{ sourceUri: string; captureUrl: string }>(
      `select source_uri as "sourceUri", metadata->>'captureUrl' as "captureUrl"
       from source_items where id = $1`,
      [first.sourceItemId]
    );
    expect(stored.rows[0]).toEqual({
      sourceUri: "https://example.com/guide",
      captureUrl: "https://Example.com/guide/?utm_source=news#intro"
    });
  });

  const stubVideo = (videoId: string) => ({
    requestId: randomUUID(),
    url: `https://www.youtube.com/watch?v=${videoId}`,
    videoId,
    title: "Shown title",
    capturedAt,
    visibleMetadata: {}
  });
  const readable = (onRead: () => Promise<void> = async () => undefined) =>
    new YouTubeService(async () => {
      await onRead();
      return {
        basic_info: { title: "Platform title", channel: { id: "UC3", name: "Channel" } },
        captions: { caption_tracks: [{ language_code: "en", kind: "asr" }] },
        getTranscript: async () => ({
          segments: [{ start_ms: 0, snippet: { text: "The platform's transcript." } }]
        })
      };
    });
  const offlineYouTube = () =>
    new YouTubeService(async () => {
      throw new Error("network down");
    });
  const reingestions = async (sourceItemId: string) =>
    Number(
      (
        await pool!.query<{ n: number }>(
          `select count(*)::int as n from ingestion_runs
           where source_item_id = $1 and run_kind = 'reingestion'`,
          [sourceItemId]
        )
      ).rows[0]?.n
    );

  it("never overwrites a stub the person edited: their title and text stay", async () => {
    const stub = await service({ ready: false, youtube: offlineYouTube() }).captureYouTube(
      stubVideo("eeeeeeeeeee")
    );
    const stored = await pool!.query<{ updatedAt: Date; descriptor: Record<string, unknown> }>(
      `select updated_at as "updatedAt", metadata->'descriptor' as descriptor
       from source_items where id = $1`,
      [stub.sourceItemId]
    );
    const editor = service({ ready: false });
    await editor.editSource({
      sourceItemId: stub.sourceItemId,
      expectedUpdatedAt: stored.rows[0]!.updatedAt.toISOString(),
      descriptor: { ...stored.rows[0]!.descriptor, title: "My own title" },
      content: { documentId: stub.documentId, markdown: "My own text." }
    } as Parameters<IngestionService["editSource"]>[0]);
    const again = await service({ ready: true, youtube: readable() }).captureYouTube(
      stubVideo("eeeeeeeeeee")
    );
    expect(again).toMatchObject({
      duplicate: true,
      sourceItemId: stub.sourceItemId,
      notices: ["stored_only", "metadata_unavailable", "no_transcript"]
    });
    // The person's text is the source's text; the stub's stays readable by Ask and search, as an
    // edited text's previous document does until a run processes the new one (MNOTES).
    const after = await pool!.query<{ title: string; markdown: string }>(
      `select s.title, d.canonical_markdown as markdown
       from source_items s join documents d on d.source_item_id = s.id
       where s.id = $1 and d.metadata->>'supersededByDocumentId' is null
         and not (d.metadata ? 'supersessionPendingFor')`,
      [stub.sourceItemId]
    );
    expect(after.rows).toEqual([{ title: "My own title", markdown: "My own text." }]);
    expect(await reingestions(stub.sourceItemId)).toBe(0);
  });

  it("completes a stub once when two captures of it arrive together", async () => {
    const stub = await service({ ready: false, youtube: offlineYouTube() }).captureYouTube(
      stubVideo("fffffffffff")
    );
    // Both captures read the video before either writes: the race the row lock settles.
    let reads = 0;
    let release!: () => void;
    const bothRead = new Promise<void>((resolve) => (release = resolve));
    const youtube = readable(async () => {
      reads += 1;
      if (reads === 2) release();
      await bothRead;
    });
    const results = await Promise.all([
      service({ ready: true, youtube }).captureYouTube(stubVideo("fffffffffff")),
      service({ ready: true, youtube }).captureYouTube(stubVideo("fffffffffff"))
    ]);
    expect(reads).toBe(2);
    expect(results.map((result) => result.sourceItemId)).toEqual([
      stub.sourceItemId,
      stub.sourceItemId
    ]);
    expect(await reingestions(stub.sourceItemId)).toBe(1);
    const title = await pool!.query<{ title: string }>(
      `select title from source_items where id = $1`,
      [stub.sourceItemId]
    );
    expect(title.rows[0]?.title).toBe("Platform title");
  });

  it("answers a duplicate capture with the stored source's notices", async () => {
    const first = await service({ ready: false }).captureWebPage(
      page("https://example.com/stored-only", "Stored only", "Kept, not searchable.")
    );
    expect(first.notices).toEqual(["stored_only"]);
    const again = await service({ ready: true }).captureWebPage(
      page("https://example.com/stored-only", "Stored only", "Kept, not searchable.")
    );
    expect(again).toMatchObject({
      duplicate: true,
      sourceItemId: first.sourceItemId,
      notices: ["stored_only"]
    });
  });

  it("keeps two Obsidian notes with one file name in two folders as two sources", async () => {
    const capture = service({ ready: true });
    const before = await count();
    const note = (relativePath: string, text: string) => ({
      requestId: randomUUID(),
      relativePath,
      markdown: text,
      contentHash: "0".repeat(64),
      mtimeMs: 1
    });
    const first = await capture.importObsidianNote(note("Work/Index.md", "# Index\n\nWork."));
    const second = await capture.importObsidianNote(note("Home/Index.md", "# Index\n\nHome."));
    expect(second.duplicate).toBe(false);
    expect(second.sourceItemId).not.toBe(first.sourceItemId);
    const again = await capture.importObsidianNote(
      note("Work/Index.md", "# Index\n\nWork, edited.")
    );
    expect(again).toMatchObject({ duplicate: true, sourceItemId: first.sourceItemId });
    expect(await count()).toBe(before + 2);
  });

  it("queues a searchable capture as an ordinary ingestion job on the heavy lane", async () => {
    const result = await service({ ready: true }).captureWebPage(
      page("https://example.com/searchable", "Searchable", "Words to find later.")
    );
    expect(result.notices).toEqual([]);
    const job = await pool!.query<{ type: string; lane: string; status: string; stages: string[] }>(
      `select type, lane, status::text as status, payload->'effectiveStages' as stages
       from jobs where id = $1`,
      [result.jobId]
    );
    expect(job.rows[0]).toEqual({
      type: "ingestion",
      lane: "heavy",
      status: "queued",
      stages: [...processingPresetStages.search_ready]
    });
    // The list the Activity status reads (JobSupervisor.list reads each lane this way).
    const listed = await createJobRepository(pool!).list(100, { lane: "heavy" });
    expect(listed.map((entry) => entry.id)).toContain(result.jobId);
    const run = await pool!.query<{ trigger: string }>(
      `select trigger from ingestion_runs where id = $1`,
      [result.ingestionRunId]
    );
    expect(run.rows[0]?.trigger).toBe("integration");
  });

  it("stores a capture only, and says so, when the library has no embedding model ready", async () => {
    // No probe: the routed embedding model is read from the fresh library, which has none ready.
    const result = await service().captureWebPage(
      page("https://example.com/no-model", "No model", "Kept but not searchable yet.")
    );
    expect(result.notices).toEqual(["stored_only"]);
    expect(result.jobId).toBeNull();
    const run = await pool!.query<{ status: string; stages: string[] }>(
      `select status::text as status, effective_stages as stages from ingestion_runs where id = $1`,
      [result.ingestionRunId]
    );
    expect(run.rows[0]).toEqual({
      status: "succeeded",
      stages: [...processingPresetStages.import_only]
    });
  });
});
