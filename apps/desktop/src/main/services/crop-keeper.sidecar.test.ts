import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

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

import { manualIngestionInputSchema } from "../../shared/ipc.js";

import { createCropKeeper } from "./crop-keeper.js";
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
    const picture = await crop(begun!.directory, "picture", "picture-bytes");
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
      page: 2
    });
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
});
