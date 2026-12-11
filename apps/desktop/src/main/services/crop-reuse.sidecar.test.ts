import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * The Docling sidecar as the reconversion meets it: every conversion names its crops afresh (new
 * asset ids) and writes them where it is asked, the picture with the bytes `docling.pictureBytes`
 * holds, the table and the formula always the same. The runtime is "found" through placeholder
 * files in the test's own workspace folder.
 */
const docling = vi.hoisted(() => ({ pictureBytes: "picture-v1" }));
vi.mock("@app/conversion", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@app/conversion")>();
  const { writeFile: write } = await import("node:fs/promises");
  const { join: joinPath } = await import("node:path");
  const { randomUUID: uuid } = await import("node:crypto");
  class FakeDoclingClient {
    async convert(
      _path: string,
      _profile: string,
      _signal?: AbortSignal,
      _progress?: unknown,
      extra: Record<string, unknown> = {}
    ) {
      const elements = extra.elementImages as { directory: string };
      const formulas = extra.formulaImages as { directory: string; keep?: boolean };
      const ids = { picture: uuid(), table: uuid(), formula: uuid() };
      const picturePath = joinPath(elements.directory, "picture-00000.png");
      const tablePath = joinPath(elements.directory, "table-00001.png");
      const formulaPath = joinPath(formulas.directory, "formula-00000.png");
      await write(picturePath, docling.pictureBytes);
      await write(tablePath, "table-bytes");
      await write(formulaPath, "formula-bytes");
      const markdown = [
        "# Boundary conditions",
        "Figure 3: Flowchart.",
        `![](memora-asset:${ids.picture})`,
        "| a | b |\n| --- | --- |\n| 1 | 2 |",
        `![](memora-asset:${ids.table} "original")`,
        "$$MEMORA-FORMULA-00000$$",
        `![](memora-asset:${ids.formula} "original")`,
        "The end."
      ].join("\n\n");
      return {
        status: "converted" as const,
        markdown,
        contentHash: actual.sha256(markdown),
        blocks: [],
        assets: [],
        engine: "docling",
        engineVersion: "test",
        profile: "standard" as const,
        options: {},
        warnings: [],
        quality: {},
        metadata: {},
        formulaImages: {
          images: [
            {
              index: 0,
              token: "MEMORA-FORMULA-00000",
              originalText: "a 2",
              pageNumber: 1,
              imagePath: formulaPath,
              width: 40,
              height: 12,
              ...(formulas.keep ? { assetId: ids.formula } : {})
            }
          ],
          skipped: 0
        },
        elementImages: {
          images: [
            {
              index: 0,
              assetId: ids.picture,
              kind: "picture" as const,
              label: "flow_chart",
              caption: "Figure 3: Flowchart.",
              text: "Integral Forms",
              pageNumber: 1,
              imagePath: picturePath,
              width: 40,
              height: 30
            },
            {
              index: 1,
              assetId: ids.table,
              kind: "table" as const,
              label: null,
              caption: "",
              pageNumber: 1,
              imagePath: tablePath,
              width: 40,
              height: 30
            }
          ],
          skipped: 0,
          ignored: 0
        }
      };
    }
  }
  return { ...actual, DoclingClient: FakeDoclingClient };
});

import {
  PostgresSidecarManager,
  closePgPool,
  createDocumentAssetRepository,
  createPgPool,
  resolvePostgresSidecarPaths,
  runMigrations,
  type PgPool
} from "@app/db";

import { manualIngestionInputSchema, sourceEditInputSchema } from "../../shared/ipc.js";

import { HierarchicalIngestionService } from "./hierarchical-ingestion-service.js";
import { IngestionService } from "./ingestion-service.js";

// "Reconverter do original" reuses the crops the source's text already links (the owner's ruling
// of 12-11, "Reaproveitar descrições"): an unchanged file gives the same text with no AI call and no
// new crop row; a changed picture costs one description; another source's identical crops are never
// used.
const workspace = resolve(import.meta.dirname, "../../../../..");
const sidecar = resolvePostgresSidecarPaths({ cwd: workspace, env: process.env });
const sidecarInstalled = existsSync(join(sidecar.binDir, "postgres"));

describe.skipIf(!sidecarInstalled)("a reconversion on a real PostgreSQL database", () => {
  let workDir = "";
  let manager: PostgresSidecarManager | undefined;
  let pool: PgPool | undefined;
  const calls = { described: 0, read: 0 };
  let service: IngestionService;

  beforeAll(async () => {
    workDir = await mkdtemp(join(tmpdir(), "memora-crop-reuse-"));
    let connection: Awaited<ReturnType<PostgresSidecarManager["start"]>> | undefined;
    for (let attempt = 1; !connection; attempt += 1) {
      manager = new PostgresSidecarManager({
        binDir: sidecar.binDir,
        dataDir: join(workDir, `data-${attempt}`),
        database: "memora_crop_reuse_test",
        user: "memora_crop_reuse_test",
        password: `crop-reuse-${randomUUID()}`,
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
    // The placeholders the service looks for before it starts Docling (the fake above answers).
    const fakeWorkspace = join(workDir, "workspace");
    const runtime = join(
      fakeWorkspace,
      "vendor/sidecars/docling",
      `${process.platform}-${process.arch}`,
      "bin"
    );
    await mkdir(runtime, { recursive: true });
    await writeFile(join(runtime, "python3.13"), "");
    await mkdir(join(fakeWorkspace, "packages/conversion/sidecar"), { recursive: true });
    await writeFile(join(fakeWorkspace, "packages/conversion/sidecar/docling_sidecar.py"), "");
    service = new IngestionService({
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
      workspaceRoot: fakeWorkspace,
      isPackaged: false,
      fetchExternalPage: async () => new Response("", { status: 500 }),
      hierarchicalIngestionService: new HierarchicalIngestionService({ getPool: () => pool! }),
      // The OCR route reads each formula it is sent; the writer describes each picture it is sent.
      formulaOcr: {
        ready: async () => true,
        read: async () => {
          calls.read += 1;
          return { kind: "answer", text: `x^{${calls.read}}` };
        }
      },
      figureNotes: {
        getAi: () =>
          ({
            taskRouteModel: async () => ({
              locality: "remote",
              provider: "openai-codex",
              modelId: "gpt-5.6-luna"
            }),
            runImageTask: async () => {
              calls.described += 1;
              return { output: `A flowchart, take ${calls.described}.` };
            }
          }) as never,
        getContentLanguage: async () => "en"
      }
    });
  }, 120_000);

  afterAll(async () => {
    if (pool) await closePgPool(pool);
    await manager?.stop().catch(() => undefined);
    if (workDir) await rm(workDir, { recursive: true, force: true });
  });

  const descriptor = () => ({
    type: "WebArticle",
    title: `Reconvert ${randomUUID()}`,
    language: "en",
    creators: [],
    tags: [],
    provenance: {}
  });

  /** A source with a plain text and a stored original PDF (its bytes never matter to the fake). */
  async function sourceWithOriginal(described: ReturnType<typeof descriptor>) {
    const created = await service.createManual(
      manualIngestionInputSchema.parse({
        descriptor: described,
        content: `# Boundary conditions\n\nA first text ${randomUUID()}.`,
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
    const bytes = "%PDF-1.7 placeholder";
    const relativePath = join("originals", `${randomUUID()}.pdf`);
    await mkdir(join(workDir, "assets", "originals"), { recursive: true });
    await writeFile(join(workDir, "assets", relativePath), bytes);
    await createDocumentAssetRepository(pool!).create({
      sourceItemId: created.sourceItemId,
      originalFileName: "paper.pdf",
      sha256: createHash("sha256").update(bytes).digest("hex"),
      mimeType: "application/pdf",
      sizeBytes: bytes.length,
      storageBase: "app_internal",
      relativePath,
      role: "original"
    });
    return created.sourceItemId;
  }

  const current = async (sourceItemId: string) =>
    (
      await pool!.query<{ id: string; canonicalMarkdown: string }>(
        `select id, canonical_markdown as "canonicalMarkdown" from documents
          where source_item_id = $1 and not (metadata ? 'supersededByDocumentId')
          order by created_at desc limit 1`,
        [sourceItemId]
      )
    ).rows[0]!;
  const revisions = async (sourceItemId: string) =>
    Number(
      (
        await pool!.query<{ count: string }>(
          "select count(*)::text as count from documents where source_item_id = $1",
          [sourceItemId]
        )
      ).rows[0]!.count
    );
  const cropRows = async () =>
    (
      await pool!.query<{ id: string; sourceItemId: string | null; documentId: string | null }>(
        `select id, source_item_id as "sourceItemId", document_id as "documentId"
           from document_assets where role = 'crop' order by id`
      )
    ).rows;

  /** What the Source page does with a reconverted text: saves it as a text edit. */
  async function save(
    sourceItemId: string,
    described: ReturnType<typeof descriptor>,
    markdown: string
  ) {
    const updatedAt = (
      await pool!.query<{ updatedAt: Date }>(
        `select updated_at as "updatedAt" from source_items where id = $1`,
        [sourceItemId]
      )
    ).rows[0]!.updatedAt;
    return service.editSource(
      sourceEditInputSchema.parse({
        sourceItemId,
        expectedUpdatedAt: updatedAt.toISOString(),
        descriptor: described,
        content: { documentId: (await current(sourceItemId)).id, markdown }
      })
    );
  }

  /** The AI calls one reconversion made, and its text. */
  async function reconvert(sourceItemId: string) {
    const before = { ...calls };
    const { markdown } = await service.reconvertFromOriginal({ sourceItemId });
    return {
      markdown,
      described: calls.described - before.described,
      read: calls.read - before.read
    };
  }

  it("reuses an unchanged file's crops: the same text, no AI call, no new crop or revision", async () => {
    docling.pictureBytes = "picture-v1";
    const described = descriptor();
    const sourceItemId = await sourceWithOriginal(described);

    // The text links no crop yet: the first conversion asks for each picture and formula.
    const first = await reconvert(sourceItemId);
    expect([first.described, first.read]).toEqual([1, 1]);
    expect(first.markdown).toContain("> [!figure-description] ");
    expect(first.markdown).toContain("$$x^{1}$$");
    const saved = await save(sourceItemId, described, first.markdown);
    expect(saved.contentChanged).toBe(true);
    const text = (await current(sourceItemId)).canonicalMarkdown;
    const rowsBefore = await cropRows();
    const owned = rowsBefore.filter((row) => row.sourceItemId === sourceItemId);
    expect(owned).toHaveLength(3);
    const count = await revisions(sourceItemId);

    // The same file again: nothing is asked, the text is the one stored, no crop row is added.
    const again = await reconvert(sourceItemId);
    expect([again.described, again.read]).toEqual([0, 0]);
    expect(again.markdown.trim()).toBe(text.trim());
    expect(await cropRows()).toEqual(rowsBefore);
    // The page saves nothing for the same text: the revisions stay as they were.
    expect(await revisions(sourceItemId)).toBe(count);
  });

  it("asks again only for a picture whose bytes changed", async () => {
    docling.pictureBytes = "picture-v1";
    const described = descriptor();
    const sourceItemId = await sourceWithOriginal(described);
    await save(sourceItemId, described, (await reconvert(sourceItemId)).markdown);
    const text = (await current(sourceItemId)).canonicalMarkdown;
    const rowsBefore = await cropRows();

    docling.pictureBytes = "picture-v2";
    const changed = await reconvert(sourceItemId);
    expect([changed.described, changed.read]).toEqual([1, 0]);
    // The table and the formula keep their ids and the formula its read; the picture is new.
    const linked = (markdown: string) =>
      [...markdown.matchAll(/memora-asset:([0-9a-f-]{36})/gu)].map((match) => match[1]);
    const [picture, ...rest] = linked(changed.markdown);
    expect(rest).toEqual(linked(text).slice(1));
    expect(picture).not.toBe(linked(text)[0]);
    expect(changed.markdown).toContain("$$x^{");
    const added = (await cropRows()).filter(
      (row) => !rowsBefore.some((before) => before.id === row.id)
    );
    expect(added).toEqual([{ id: picture, sourceItemId: null, documentId: null }]);

    // Saved, the new revision links the earlier crops it shares and takes the new picture's.
    const saved = await save(sourceItemId, described, changed.markdown);
    expect(saved.contentChanged).toBe(true);
    const after = new Map((await cropRows()).map((row) => [row.id, row]));
    expect(after.get(picture!)).toMatchObject({ sourceItemId, documentId: saved.documentId });
    for (const id of rest) expect(after.get(id!)!.sourceItemId).toBe(sourceItemId);
  });

  it("never reuses another source's identical crops", async () => {
    docling.pictureBytes = "picture-v1";
    const one = descriptor();
    const first = await sourceWithOriginal(one);
    await save(first, one, (await reconvert(first)).markdown);

    // Same file, same crops byte for byte, but its own text links none of them.
    const other = await sourceWithOriginal(descriptor());
    const converted = await reconvert(other);
    expect([converted.described, converted.read]).toEqual([1, 1]);
    const theirs = new Set(
      (await cropRows()).filter((row) => row.sourceItemId === first).map((row) => row.id)
    );
    const linked = [...converted.markdown.matchAll(/memora-asset:([0-9a-f-]{36})/gu)].map(
      (match) => match[1]!
    );
    expect(linked.some((id) => theirs.has(id))).toBe(false);
  });
});
