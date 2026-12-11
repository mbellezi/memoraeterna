import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import {
  PostgresSidecarManager,
  closePgPool,
  createDocumentRepository,
  createIngestionRunRepository,
  createPgPool,
  createSourceItemRepository,
  resolvePostgresSidecarPaths,
  runMigrations,
  type PgPool
} from "@app/db";
import {
  SourceDescriptorSchema,
  type ProcessingPlanRequest,
  type SourceDescriptor
} from "@app/domain";

import { firstPageMetadataOperation } from "./ai-task-parameters.js";
import { HierarchicalIngestionService } from "./hierarchical-ingestion-service.js";
import { IngestionService } from "./ingestion-service.js";
import { captureObjectEvents } from "./object-events-fixture.js";

// F7, the owner's "Pedir à IA": a PDF imported without a title of its own gets the title, authors
// and year its first page prints, saved through the source edit path before its processing is
// queued, against a real database. Every way it must not happen leaves the file name.
const workspace = resolve(import.meta.dirname, "../../../../..");
const sidecar = resolvePostgresSidecarPaths({ cwd: workspace, env: process.env });
const sidecarInstalled = existsSync(join(sidecar.binDir, "postgres"));

const plan = (preset: ProcessingPlanRequest["preset"]): ProcessingPlanRequest => ({
  preset,
  requestedStages: [],
  scope: "source_only",
  targetSourceItemIds: [],
  forceRegeneration: false,
  previousArtifactPolicy: "reuse_valid"
});

describe.skipIf(!sidecarInstalled)("the first page of a PDF on a real database", () => {
  let workDir = "";
  let manager: PostgresSidecarManager | undefined;
  let pool: PgPool | undefined;

  beforeAll(async () => {
    workDir = await mkdtemp(join(tmpdir(), "memora-first-page-"));
    let connection: Awaited<ReturnType<PostgresSidecarManager["start"]>> | undefined;
    for (let attempt = 1; !connection; attempt += 1) {
      manager = new PostgresSidecarManager({
        binDir: sidecar.binDir,
        dataDir: join(workDir, `data-${attempt}`),
        database: "memora_first_page_test",
        user: "memora_first_page_test",
        password: `first-page-${randomUUID()}`,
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

  /** A fictional two-page paper: its first page prints the title, the authors and the year. */
  const conversion = (marker: string) => {
    const pageOne = [
      "Revista Ficticia de Estudos · e2025",
      "",
      `## Esquecimento e destruição ${marker}`,
      "",
      "Ana Exemplo¹, Bruno Fictício²",
      "",
      "Publicado em 2025. Resumo: um estudo ficticio sobre arquivos esquecidos e a memoria."
    ];
    const pageTwo = `## Introdução\n\nO texto ficticio ${marker} da segunda pagina, com outras palavras ainda.`;
    const markdown = `${pageOne.join("\n")}\n\n${pageTwo}\n`;
    const block = (type: string, text: string, page: number) => ({
      id: randomUUID(),
      type,
      text,
      page,
      markdownStart: 0,
      markdownEnd: 1
    });
    return {
      status: "succeeded",
      markdown,
      contentHash: `hash-${marker}`,
      blocks: [
        block("section_header", `Esquecimento e destruição ${marker}`, 1),
        block("text", "Ana Exemplo¹, Bruno Fictício²", 1),
        block("text", pageOne[6]!, 1),
        block("section_header", "Introdução", 2),
        block("text", `O texto ficticio ${marker} da segunda pagina, com outras palavras ainda.`, 2)
      ],
      assets: [],
      engine: "docling",
      engineVersion: "test",
      profile: "standard",
      options: {},
      warnings: [],
      quality: { textCoverage: 1 },
      metadata: {}
    };
  };

  const answerFor = (marker: string) => ({
    title: `Esquecimento e destruição ${marker}`,
    subtitle: null,
    authors: ["Ana Exemplo", "Bruno Fictício"],
    year: 2025
  });

  function setup(
    options: {
      answer?: (marker: string) => unknown;
      routed?: boolean;
    } = {}
  ) {
    const calls: Array<{ input: string; context: Record<string, unknown>; queuedRuns: number }> =
      [];
    const runDefaultTask = vi.fn(
      async (_task: string, input: string, context: Record<string, unknown>) => {
        // How many runs the source had when the call was made: none, the call comes first.
        calls.push({
          input,
          context,
          queuedRuns: (
            await createIngestionRunRepository(pool!).listBySourceItem(
              context.sourceItemId as string
            )
          ).length
        });
        const marker = /destruição (m-[a-z0-9]+)/u.exec(input)?.[1] ?? "";
        const answer = options.answer ? options.answer(marker) : answerFor(marker);
        if (answer instanceof Error) throw answer;
        return { output: answer, modelId: "luna-test" } as never;
      }
    );
    const ai = {
      runDefaultTask,
      taskRouteModel: vi.fn(async () =>
        options.routed === false
          ? null
          : {
              locality: "remote" as const,
              provider: "openai-codex",
              modelId: "luna-test",
              lane: "remote" as never
            }
      )
    };
    const service = new IngestionService({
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
      firstPageMetadata: { getAi: () => ai as never }
    });
    return { service, ai, calls };
  }

  /** Imports a prepared PDF the way the panel does, with the descriptor the form sends. */
  async function importPdf(
    service: IngestionService,
    options: {
      descriptor?: (fileTitle: string) => SourceDescriptor;
      plan?: ProcessingPlanRequest["preset"];
    } = {}
  ) {
    const marker = `m-${randomUUID().slice(0, 8)}`;
    const fileName = `paper ${marker}.pdf`;
    const path = join(workDir, fileName);
    await writeFile(path, `%PDF-1.4 fictional ${marker}`);
    const fileTitle = `paper ${marker}`;
    const descriptor =
      options.descriptor?.(fileTitle) ??
      SourceDescriptorSchema.parse({
        type: "StandaloneArticle",
        title: fileTitle,
        provenance: { title: { source: "extracted", evidence: "file-name" } }
      });
    const token = randomUUID();
    (service as unknown as { preparedFiles: Map<string, unknown> }).preparedFiles.set(token, {
      path,
      fileName,
      mimeType: "application/pdf",
      data: new Uint8Array(),
      conversion: conversion(marker),
      draft: { sourceType: descriptor.type, values: {}, provenance: {}, warnings: [] },
      preparedAt: Date.now()
    });
    const result = await service.importPreparedFile(token, {
      descriptor,
      duplicatePolicy: "version",
      processingPlan: plan(options.plan ?? "full_knowledge")
    });
    const source = (await createSourceItemRepository(pool!).findById(result.sourceItemId))!;
    const document = (await createDocumentRepository(pool!).listBySourceItem(source.id))[0]!;
    return { marker, fileTitle, result, source, document };
  }

  it("saves the title, the authors and the year the first page prints, before the processing is queued", async () => {
    const { service, calls } = setup();
    const events = captureObjectEvents();
    const { marker, result, source, document } = await importPdf(service);
    events.stop();

    expect(calls).toHaveLength(1);
    expect(calls[0]!.queuedRuns).toBe(0);
    expect(calls[0]!.context).toMatchObject({
      operation: firstPageMetadataOperation,
      sourceItemId: source.id,
      workloadClass: "write-fast",
      budgetClass: "user"
    });
    // The first page only: the second page's text never leaves.
    expect(calls[0]!.input).toContain(`Esquecimento e destruição ${marker}`);
    expect(calls[0]!.input).not.toContain("segunda pagina");

    expect(source.title).toBe(`Esquecimento e destruição ${marker}`);
    expect(document.title).toBe(source.title);
    const descriptor = source.metadata.descriptor as Record<string, unknown> & {
      provenance: Record<string, { source: string; evidence?: string }>;
    };
    expect(descriptor).toMatchObject({
      title: source.title,
      creators: [
        { name: "Ana Exemplo", role: "author" },
        { name: "Bruno Fictício", role: "author" }
      ],
      publicationDate: "2025"
    });
    for (const key of ["title", "creators", "publicationDate"])
      expect(descriptor.provenance[key]).toMatchObject({
        source: "extracted",
        evidence: "ai-first-page"
      });
    // The import still queued its processing, and the open Source panel heard the rename.
    expect(result.jobId).toEqual(expect.any(String));
    expect(events.refs()).toEqual([
      { kind: "source", id: source.id, change: "created" },
      { kind: "source", id: source.id, change: "updated" }
    ]);
  });

  it("asks nothing for a title the person typed, a plan without AI, or no writer", async () => {
    const typed = setup();
    const kept = await importPdf(typed.service, {
      descriptor: (fileTitle) =>
        SourceDescriptorSchema.parse({
          type: "StandaloneArticle",
          title: `${fileTitle} typed`,
          provenance: { title: { source: "manual" } }
        })
    });
    expect(kept.source.title).toBe(`${kept.fileTitle} typed`);
    expect(typed.calls).toHaveLength(0);

    const stored = setup();
    const storeOnly = await importPdf(stored.service, { plan: "import_only" });
    expect(storeOnly.source.title).toBe(storeOnly.fileTitle);
    expect(stored.calls).toHaveLength(0);

    const unrouted = setup({ routed: false });
    const noWriter = await importPdf(unrouted.service);
    expect(noWriter.source.title).toBe(noWriter.fileTitle);
    expect(unrouted.calls).toHaveLength(0);
  });

  it("keeps the file name and imports anyway when the call fails or names a title the page lacks", async () => {
    const failing = setup({ answer: () => new Error("provider down") });
    const failed = await importPdf(failing.service);
    expect(failing.calls).toHaveLength(1);
    expect(failed.source.title).toBe(failed.fileTitle);
    expect(failed.result.jobId).toEqual(expect.any(String));

    const inventing = setup({
      answer: () => ({
        title: "A title nowhere on the page",
        subtitle: null,
        authors: [],
        year: null
      })
    });
    const invented = await importPdf(inventing.service);
    expect(invented.source.title).toBe(invented.fileTitle);
    expect((invented.source.metadata.descriptor as { creators: unknown[] }).creators).toEqual([]);
  });
});
