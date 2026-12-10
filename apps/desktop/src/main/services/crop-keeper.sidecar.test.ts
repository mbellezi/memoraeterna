import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// The web pictures' hosts: public, except an intranet one (the URL preview and the web image keeper
// resolve every address before they fetch it).
vi.mock("node:dns/promises", () => ({
  lookup: vi.fn(async (host: string) =>
    host.startsWith("intranet.")
      ? [{ address: "10.0.0.7", family: 4 }]
      : [{ address: "93.184.216.34", family: 4 }]
  )
}));

import {
  PostgresSidecarManager,
  closePgPool,
  createPgPool,
  resolvePostgresSidecarPaths,
  runMigrations,
  type PgPool
} from "@app/db";
import type { KeptCrop } from "@app/conversion";
import { defaultImportConfig } from "@app/domain";

import {
  fileImportInputSchema,
  manualIngestionInputSchema,
  sourceEditInputSchema
} from "../../shared/ipc.js";

import { createCropKeeper } from "./crop-keeper.js";
import { createWebImageKeeper } from "./web-image-keeper.js";
import { HierarchicalIngestionService } from "./hierarchical-ingestion-service.js";
import { IngestionService } from "./ingestion-service.js";

// Source figures (F7): the crops a PDF conversion keeps are rows of role `crop` that no source owns
// until the import that stores the source links the ones its text names; the crops nobody took are
// removed, with the files no other row uses.
const workspace = resolve(import.meta.dirname, "../../../../..");
const sidecar = resolvePostgresSidecarPaths({ cwd: workspace, env: process.env });
const sidecarInstalled = existsSync(join(sidecar.binDir, "postgres"));

describe.skipIf(!sidecarInstalled)("kept crops on a real PostgreSQL database", () => {
  let workDir = "";
  let manager: PostgresSidecarManager | undefined;
  let pool: PgPool | undefined;

  beforeAll(async () => {
    workDir = await mkdtemp(join(tmpdir(), "memora-crops-"));
    let connection: Awaited<ReturnType<PostgresSidecarManager["start"]>> | undefined;
    for (let attempt = 1; !connection; attempt += 1) {
      manager = new PostgresSidecarManager({
        binDir: sidecar.binDir,
        dataDir: join(workDir, `data-${attempt}`),
        database: "memora_crops_test",
        user: "memora_crops_test",
        password: `crops-${randomUUID()}`,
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

  const conversionDirectory = () => join(workDir, "tmp", "conversion");
  const keeper = () =>
    createCropKeeper({
      getPool: () => pool!,
      userDataPath: workDir,
      conversionDirectory: conversionDirectory(),
      crops: defaultImportConfig.crops,
      maxFormulas: defaultImportConfig.formulaOcr.maxFormulas
    });

  async function crop(
    directory: string,
    kind: KeptCrop["kind"],
    bytes: string,
    assetId = randomUUID()
  ): Promise<KeptCrop> {
    const imagePath = join(directory, `${kind}-${randomUUID()}.png`);
    await writeFile(imagePath, bytes);
    return {
      assetId,
      kind,
      label: kind === "picture" ? "flow_chart" : null,
      caption: kind === "picture" ? "Figure 3: Flowchart." : "",
      text: "",
      pageNumber: 2,
      imagePath,
      width: 40,
      height: 30
    };
  }

  const rows = async (ids: string[]) =>
    (
      await pool!.query<{
        id: string;
        role: string;
        sourceItemId: string | null;
        documentId: string | null;
        relativePath: string;
        metadata: Record<string, unknown>;
      }>(
        `select id, role, source_item_id as "sourceItemId", document_id as "documentId",
                relative_path as "relativePath", metadata
           from document_assets where id = any($1::uuid[]) order by id`,
        [ids]
      )
    ).rows;

  it("takes no crops of a file Docling does not crop", async () => {
    expect(await keeper().begin({ data: new Uint8Array(), fileName: "notes.docx" })).toBeNull();
  });

  it("stores each crop under the id the markdown links, owned by no source yet", async () => {
    const begun = await keeper().begin({ data: new Uint8Array(), fileName: "paper.pdf" });
    expect(begun).not.toBeNull();
    expect(resolve(begun!.directory).startsWith(resolve(conversionDirectory()))).toBe(true);
    const picture = {
      ...(await crop(begun!.directory, "picture", "picture-bytes")),
      note: {
        kind: "description" as const,
        provider: "openai-codex",
        modelId: "gpt-5.6-luna",
        operation: "figure_description"
      }
    };
    const formula = await crop(begun!.directory, "formula", "formula-bytes");
    await begun!.keep([picture, formula]);
    await begun!.cleanup();
    expect(existsSync(begun!.directory)).toBe(false);
    const stored = await rows([picture.assetId, formula.assetId]);
    expect(stored).toHaveLength(2);
    for (const row of stored) {
      expect(row.role).toBe("crop");
      expect(row.sourceItemId).toBeNull();
      expect(existsSync(join(workDir, "assets", row.relativePath))).toBe(true);
    }
    expect(stored.find((row) => row.id === picture.assetId)!.metadata).toMatchObject({
      kind: "picture",
      label: "flow_chart",
      caption: "Figure 3: Flowchart.",
      page: 2,
      // Who wrote the picture's note in the text.
      note: { kind: "description", modelId: "gpt-5.6-luna", operation: "figure_description" }
    });
    expect(stored.find((row) => row.id === formula.assetId)!.metadata).not.toHaveProperty("note");
  });

  it("refuses a crop the sidecar names outside the conversion folder, storing nothing", async () => {
    const begun = await keeper().begin({ data: new Uint8Array(), fileName: "paper.pdf" });
    const outside = join(workDir, "elsewhere");
    await mkdir(outside, { recursive: true });
    const inside = await crop(begun!.directory, "table", "table-bytes");
    const stray = await crop(outside, "picture", "stray-bytes");
    await expect(begun!.keep([inside, stray])).rejects.toThrow();
    expect(await rows([inside.assetId, stray.assetId])).toEqual([]);
    await begun!.cleanup();
  });

  it("gives the stored source the crops its text links, and only those", async () => {
    const begun = await keeper().begin({ data: new Uint8Array(), fileName: "paper.pdf" });
    const linked = await crop(begun!.directory, "picture", "linked-bytes");
    const table = await crop(begun!.directory, "table", "linked-table-bytes");
    const dropped = await crop(begun!.directory, "picture", "dropped-bytes");
    await begun!.keep([linked, table, dropped]);
    await begun!.cleanup();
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
      hierarchicalIngestionService: new HierarchicalIngestionService({ getPool: () => pool! })
    });
    const content = [
      "# Boundary conditions",
      "Figure 3: Flowchart.",
      `![](memora-asset:${linked.assetId})`,
      "| a | b |\n| --- | --- |\n| 1 | 2 |",
      `![](memora-asset:${table.assetId} "original")`,
      "The end."
    ].join("\n\n");
    const result = await service.createManual(
      manualIngestionInputSchema.parse({
        descriptor: {
          type: "WebArticle",
          title: `Crops ${randomUUID()}`,
          language: "en",
          creators: [],
          tags: [],
          provenance: {}
        },
        content,
        duplicatePolicy: "ignore",
        processingPlan: {
          preset: "import_only",
          requestedStages: [],
          scope: "source_only",
          targetSourceItemIds: [],
          forceRegeneration: false,
          previousArtifactPolicy: "reuse_valid"
        }
      })
    );
    const document = (
      await pool!.query<{ id: string; canonicalMarkdown: string }>(
        `select id, canonical_markdown as "canonicalMarkdown" from documents where source_item_id = $1`,
        [result.sourceItemId]
      )
    ).rows[0]!;
    // The links survive the normalisation as they were written.
    expect(document.canonicalMarkdown).toContain(`![](memora-asset:${linked.assetId})`);
    expect(document.canonicalMarkdown).toContain(`![](memora-asset:${table.assetId} "original")`);
    const after = await rows([linked.assetId, table.assetId, dropped.assetId]);
    const byId = new Map(after.map((row) => [row.id, row]));
    for (const id of [linked.assetId, table.assetId]) {
      expect(byId.get(id)!.sourceItemId).toBe(result.sourceItemId);
      expect(byId.get(id)!.documentId).toBe(document.id);
    }
    expect(byId.get(dropped.assetId)!.sourceItemId).toBeNull();
  });

  it("removes the crops nobody took after their lifetime, and only the files no row uses", async () => {
    const begun = await keeper().begin({ data: new Uint8Array(), fileName: "paper.pdf" });
    const shared = await crop(begun!.directory, "picture", "shared-bytes");
    const sharedAgain = await crop(begun!.directory, "picture", "shared-bytes");
    const alone = await crop(begun!.directory, "formula", "alone-bytes");
    const recent = await crop(begun!.directory, "table", "recent-bytes");
    await begun!.keep([shared, sharedAgain, alone, recent]);
    await begun!.cleanup();
    // `shared` was taken by a source; `sharedAgain` (same file) and `alone` were left long ago.
    const owner = (
      await pool!.query<{ id: string }>(
        `insert into source_items (type, title, source_origin)
         values ('WebArticle', $1, 'manual') returning id`,
        [`Owner ${randomUUID()}`]
      )
    ).rows[0]!.id;
    await pool!.query(`update document_assets set source_item_id = $1 where id = $2`, [
      owner,
      shared.assetId
    ]);
    await pool!.query(
      `update document_assets set created_at = now() - interval '2 days' where id = any($1::uuid[])`,
      [[sharedAgain.assetId, alone.assetId]]
    );
    const before = await rows([shared.assetId, sharedAgain.assetId, alone.assetId, recent.assetId]);
    const path = (id: string) =>
      join(workDir, "assets", before.find((row) => row.id === id)!.relativePath);
    const sharedPath = path(shared.assetId);
    const alonePath = path(alone.assetId);
    // The next conversion's start removes them.
    const next = await keeper().begin({ data: new Uint8Array(), fileName: "next.pdf" });
    await next!.cleanup();
    const left = (await rows([shared.assetId, sharedAgain.assetId, alone.assetId, recent.assetId]))
      .map((row) => row.id)
      .sort();
    expect(left).toEqual([shared.assetId, recent.assetId].sort());
    expect(existsSync(sharedPath)).toBe(true);
    expect(existsSync(alonePath)).toBe(false);
  });
  it("converts a source's stored original again, and a saved text gives it the crops it links", async () => {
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
      hierarchicalIngestionService: new HierarchicalIngestionService({ getPool: () => pool! })
    });
    const plan = {
      preset: "import_only",
      requestedStages: [],
      scope: "source_only",
      targetSourceItemIds: [],
      forceRegeneration: false,
      previousArtifactPolicy: "reuse_valid"
    };
    const descriptor = {
      type: "WebArticle",
      title: `Reconvert ${randomUUID()}`,
      language: "en",
      creators: [],
      tags: [],
      provenance: {}
    };
    const file = join(workDir, `notes-${randomUUID()}.md`);
    await writeFile(file, `# Notes\n\nA first paragraph ${randomUUID()}.\n`);
    const imported = await service.importFile(
      file,
      fileImportInputSchema.parse({ descriptor, duplicatePolicy: "ignore", processingPlan: plan })
    );
    // The original file may be gone from where it was picked: the stored copy is converted.
    await rm(file);
    const document = (
      await pool!.query<{ id: string; canonicalMarkdown: string }>(
        `select id, canonical_markdown as "canonicalMarkdown" from documents where source_item_id = $1`,
        [imported.sourceItemId]
      )
    ).rows[0]!;
    const again = await service.reconvertFromOriginal({ sourceItemId: imported.sourceItemId });
    expect(again.markdown).toBe(document.canonicalMarkdown);

    // A crop the reconversion kept, linked by the text the page saves.
    const begun = await keeper().begin({ data: new Uint8Array(), fileName: "paper.pdf" });
    const picture = await crop(begun!.directory, "picture", `reconverted-${randomUUID()}`);
    await begun!.keep([picture]);
    await begun!.cleanup();
    const source = (
      await pool!.query<{ updatedAt: Date }>(
        `select updated_at as "updatedAt" from source_items where id = $1`,
        [imported.sourceItemId]
      )
    ).rows[0]!;
    const markdown = `${again.markdown.trimEnd()}\n\n![](memora-asset:${picture.assetId})\n`;
    const saved = await service.editSource(
      sourceEditInputSchema.parse({
        sourceItemId: imported.sourceItemId,
        expectedUpdatedAt: source.updatedAt.toISOString(),
        descriptor,
        content: { documentId: document.id, markdown }
      })
    );
    expect(saved.contentChanged).toBe(true);
    const [row] = await rows([picture.assetId]);
    expect(row!.sourceItemId).toBe(imported.sourceItemId);
    expect(row!.documentId).toBe(saved.documentId);
    expect(row!.documentId).not.toBe(document.id);
  });

  it("refuses to convert a source that keeps no original", async () => {
    const owner = (
      await pool!.query<{ id: string }>(
        `insert into source_items (type, title, source_origin)
         values ('WebArticle', $1, 'manual') returning id`,
        [`Bare ${randomUUID()}`]
      )
    ).rows[0]!.id;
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
      fetchExternalPage: async () => new Response("", { status: 500 })
    });
    await expect(service.reconvertFromOriginal({ sourceItemId: owner })).rejects.toThrow(
      "sourcePage.reconvert.noOriginal"
    );
  });
  describe("a web page's pictures (F7)", () => {
    const png = (width: number, height: number) => {
      const bytes = new Uint8Array(33);
      bytes.set([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52
      ]);
      new DataView(bytes.buffer).setUint32(16, width);
      new DataView(bytes.buffer).setUint32(20, height);
      // A distinct body per size, so two pictures are two files.
      bytes[30] = width & 255;
      return bytes;
    };
    const jpeg = (width: number, height: number) =>
      Uint8Array.from([
        0xff,
        0xd8,
        0xff,
        0xc0,
        0x00,
        0x11,
        8,
        height >> 8,
        height & 255,
        width >> 8,
        width & 255,
        3,
        1,
        0x22,
        0,
        2,
        0x11,
        1,
        3,
        0x11,
        1,
        0xff,
        0xd9
      ]);
    function server(files: Record<string, Uint8Array | string>) {
      const asked: Array<{ url: string; init: RequestInit }> = [];
      const fetch = async (url: string, init: RequestInit) => {
        asked.push({ url, init });
        const body = files[url];
        if (body === undefined) return new Response("missing", { status: 404 });
        return new Response(typeof body === "string" ? body : new Uint8Array(body), {
          status: 200,
          headers: { "content-type": typeof body === "string" ? "text/html" : "image/png" }
        });
      };
      return { fetch, asked };
    }
    const webKeeper = (fetch: ReturnType<typeof server>["fetch"], describe = false) =>
      createWebImageKeeper({
        getPool: () => pool!,
        userDataPath: workDir,
        conversionDirectory: conversionDirectory(),
        fetchExternalPage: fetch,
        webImages: defaultImportConfig.webImages,
        crops: defaultImportConfig.crops,
        ...(describe
          ? {
              figureDescriber: {
                begin: async () => ({
                  titles: { description: "Figure description (AI-generated)", text: "Figure text" },
                  describe: async () => ({ kind: "description" as const, text: "A bar chart." }),
                  writer: {
                    provider: "openai-codex",
                    modelId: "gpt-5.6-luna",
                    operation: "figure_description"
                  },
                  limit: 40,
                  concurrency: 3,
                  maxDescriptionChars: 1_600,
                  maxTextChars: 1_200
                })
              }
            }
          : {})
      });

    it("keeps the pictures worth reading as crops and points their links at them", async () => {
      const cdn = "https://cdn.example.org";
      const { fetch, asked } = server({
        [`${cdn}/chart.png`]: png(800, 600),
        [`${cdn}/icon.png`]: png(32, 32),
        [`${cdn}/logo.svg`]: '<svg xmlns="http://www.w3.org/2000/svg"></svg>'
      });
      const markdown = [
        "Intro.",
        `![A chart](${cdn}/chart.png)`,
        `Text with ![an icon](${cdn}/icon.png) inline.`,
        `![The chart again](${cdn}/chart.png "Chart")`,
        `![Logo](${cdn}/logo.svg)`,
        "![Private](https://intranet.example.org/plan.png)",
        "![Plain](http://cdn.example.org/plain.png)",
        `![Gone](${cdn}/gone.png)`
      ].join("\n\n");
      const kept = await webKeeper(fetch).keep(markdown, "https://news.example.org/a/article");
      expect(kept).toMatchObject({ kept: 1, skipped: 4, described: 0 });
      const id = /\(memora-asset:([0-9a-f-]{36})\)/u.exec(kept.markdown)![1]!;
      expect(kept.markdown).toContain(`![A chart](memora-asset:${id})`);
      expect(kept.markdown).toContain(`![The chart again](memora-asset:${id})`);
      // Not kept: too small, not a kept format, a private host, plain HTTP, gone.
      for (const link of [
        `![an icon](${cdn}/icon.png)`,
        `![Logo](${cdn}/logo.svg)`,
        "![Private](https://intranet.example.org/plan.png)",
        "![Plain](http://cdn.example.org/plain.png)",
        `![Gone](${cdn}/gone.png)`
      ])
        expect(kept.markdown).toContain(link);
      expect(asked.map((call) => call.url)).not.toContain("https://intranet.example.org/plan.png");
      expect(asked.map((call) => call.url)).not.toContain("http://cdn.example.org/plain.png");
      for (const { init } of asked) {
        expect(init).toMatchObject({ credentials: "omit", redirect: "manual" });
        expect((init.headers as Record<string, string>).Referer).toBe("https://news.example.org/");
      }
      const [row] = await rows([id]);
      expect(row).toMatchObject({ role: "crop", sourceItemId: null });
      expect(row!.metadata).toMatchObject({
        kind: "picture",
        caption: "A chart",
        width: 800,
        height: 600,
        origin: "web",
        url: `${cdn}/chart.png`
      });
      expect(existsSync(join(workDir, "assets", row!.relativePath))).toBe(true);
      // The folder it fetched into is gone.
      const left = await import("node:fs/promises").then(({ readdir }) =>
        readdir(conversionDirectory()).catch(() => [] as string[])
      );
      expect(left.filter((name) => name.startsWith("web-images-"))).toEqual([]);
    });

    it("describes a kept picture where the writer reads images, after its paragraph", async () => {
      const cdn = "https://cdn.example.org";
      const { fetch } = server({ [`${cdn}/bars.jpg`]: jpeg(1200, 675) });
      const kept = await webKeeper(fetch, true).keep(
        `Before ![Bars](${cdn}/bars.jpg) after.\n\nNext paragraph.`,
        "https://news.example.org/b"
      );
      const id = /\(memora-asset:([0-9a-f-]{36})\)/u.exec(kept.markdown)![1]!;
      expect(kept.markdown).toBe(
        `Before ![Bars](memora-asset:${id}) after.\n\n` +
          "> [!figure-description] Figure description (AI-generated)\n> A bar chart.\n\nNext paragraph."
      );
      const [row] = await rows([id]);
      expect(row!.metadata).toMatchObject({
        width: 1200,
        note: { kind: "description", modelId: "gpt-5.6-luna" }
      });
      const mime = (
        await pool!.query<{ mime: string }>(
          "select mime_type as mime from document_assets where id = $1",
          [id]
        )
      ).rows[0]!.mime;
      expect(mime).toBe("image/jpeg");
    });

    it("previews a page by its address with its pictures, and the import gives them to the source", async () => {
      const page = "https://news.example.org/c/article";
      const article = [
        "<!doctype html><html><head><title>Braking noise</title></head><body><article>",
        "<h1>Braking noise</h1>",
        ...Array.from(
          { length: 6 },
          (_, index) =>
            `<p>Paragraph ${index} about drum brakes and the squeal they make at low and high frequencies.</p>`
        ),
        '<figure><img src="/media/squeal.png" alt="Squeal by friction"><figcaption>Figure 1.</figcaption></figure>',
        "<p>The end of the article, with a closing thought about friction and noise.</p>",
        "</article></body></html>"
      ].join("");
      const { fetch } = server({
        [page]: article,
        "https://news.example.org/media/squeal.png": png(900, 500)
      });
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
        fetchExternalPage: fetch,
        hierarchicalIngestionService: new HierarchicalIngestionService({ getPool: () => pool! })
      });
      const preview = await service.previewUrl({ type: "WebArticle", url: page });
      const id = /!\[Squeal by friction\]\(memora-asset:([0-9a-f-]{36})\)/u.exec(
        preview.markdown
      )?.[1];
      expect(id, preview.markdown).toBeDefined();
      const result = await service.createManual(
        manualIngestionInputSchema.parse({
          descriptor: {
            type: "WebArticle",
            title: `Braking noise ${randomUUID()}`,
            language: "en",
            url: page,
            creators: [],
            tags: [],
            provenance: {}
          },
          content: preview.markdown,
          duplicatePolicy: "ignore",
          processingPlan: {
            preset: "import_only",
            requestedStages: [],
            scope: "source_only",
            targetSourceItemIds: [],
            forceRegeneration: false,
            previousArtifactPolicy: "reuse_valid"
          }
        })
      );
      const [row] = await rows([id!]);
      expect(row!.sourceItemId).toBe(result.sourceItemId);
    });

    it("captures a page with the pictures the browser read with its session, and fetches the rest", async () => {
      // A plain-HTTP intranet page: the app fetches nothing from it by itself.
      const page = "http://intranet.example.org/wiki/Brakes";
      const plan = "http://intranet.example.org/media/plan.png";
      const chart = "https://cdn.example.org/brakes/chart.png";
      const { fetch, asked } = server({ [chart]: png(640, 400) });
      const getAi = vi.fn(async () => {
        throw new Error("a capture runs no generative AI");
      });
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
        fetchExternalPage: fetch,
        figureNotes: { getAi: getAi as never, getContentLanguage: async () => "en" },
        hierarchicalIngestionService: new HierarchicalIngestionService({ getPool: () => pool! })
      });
      const html = [
        "<!doctype html><html><head><title>Brakes</title></head><body><article>",
        "<h1>Drum brakes in the fleet</h1>",
        ...Array.from(
          { length: 6 },
          (_, index) =>
            `<p>Paragraph ${index} on how the fleet's drum brakes wear and when their shoes are changed.</p>`
        ),
        // Relative, as the page writes it; the extension names it by the absolute address Chrome drew.
        '<figure><img src="/media/plan.png" alt="Service plan"><figcaption>Plan.</figcaption></figure>',
        `<figure><img src="${chart}" alt="Wear by month"><figcaption>Wear.</figcaption></figure>`,
        "<p>The last paragraph closes the page with a word on the next inspection.</p>",
        "</article></body></html>"
      ].join("");
      const capture = (requestId: string) =>
        service.captureWebPage(
          {
            requestId,
            url: page,
            title: "Drum brakes in the fleet",
            capturedAt: new Date().toISOString(),
            html,
            metadata: {}
          },
          { processing: "import_only" }
        );
      const requestId = randomUUID();
      expect(
        service.captureWebPagePicture({
          requestId,
          pageUrl: page,
          url: plan,
          aliases: [`${plan}?v=2`],
          dataBase64: Buffer.from(png(1024, 768)).toString("base64")
        })
      ).toEqual({ held: true });
      const result = await capture(requestId);
      const markdown = (
        await pool!.query<{ canonicalMarkdown: string }>(
          `select canonical_markdown as "canonicalMarkdown" from documents where source_item_id = $1`,
          [result.sourceItemId]
        )
      ).rows[0]!.canonicalMarkdown;
      const ids = [...markdown.matchAll(/\(memora-asset:([0-9a-f-]{36})\)/gu)].map((m) => m[1]!);
      expect(ids).toHaveLength(2);
      const byUrl = new Map(
        (await rows(ids)).map((row) => [row.metadata.url as string, row] as const)
      );
      // The intranet picture came from the browser (the app fetches no private or plain-HTTP
      // address); the CDN one was fetched without cookies. Both belong to the source.
      expect(byUrl.get(plan)!.metadata).toMatchObject({
        origin: "web",
        via: "browser",
        width: 1024
      });
      expect(byUrl.get(chart)!.metadata).toMatchObject({ origin: "web", width: 640 });
      expect(byUrl.get(chart)!.metadata).not.toHaveProperty("via");
      for (const row of byUrl.values()) expect(row.sourceItemId).toBe(result.sourceItemId);
      expect(asked.map((call) => call.url)).toEqual([chart]);
      expect(markdown).not.toContain("figure-description");
      expect(getAi).not.toHaveBeenCalled();
      // The same page again is a duplicate: nothing is fetched for it.
      const again = await capture(randomUUID());
      expect(again.duplicate).toBe(true);
      expect(asked).toHaveLength(1);
    });
  });
});
