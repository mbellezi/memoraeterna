import { randomUUID } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import { extname, join, resolve, sep } from "node:path";

import { createDocumentAssetRepository, withTransaction, type PgPool } from "@app/db";
import type { ConversionInput, CropKeeper, KeptCrop } from "@app/conversion";
import type { ImportConfig } from "@app/domain";

import { AssetStorageService, resolveInside } from "./asset-storage-service.js";

/** The inputs whose Docling conversion crops pictures, tables and formulas: PDFs and page images. */
const croppedExtensions = new Set([".pdf", ".png", ".jpg", ".jpeg", ".tif", ".tiff", ".webp"]);

/**
 * The crop keeper of an import (source figures, F7): a private folder under the conversion folder for
 * the sidecar's picture and table crops, then every kept crop (pictures, tables, display formulas)
 * stored in the managed asset store under the asset id the markdown already links, as a row of
 * role `crop` that no source owns yet. The import that stores the source gives it the crops its
 * text links (`linkCrops`); the crops no source took within `orphanTtlMs` are removed with their
 * files when a later conversion begins.
 */
export function createCropKeeper(options: {
  getPool: () => PgPool | null;
  userDataPath: string;
  conversionDirectory: string;
  crops: ImportConfig["crops"];
  maxFormulas: number;
  storage?: AssetStorageService;
}): CropKeeper {
  const store = createCropStore(options);
  const root = resolve(options.conversionDirectory);
  return {
    async begin(input: ConversionInput) {
      const extension = extname(input.fileName ?? input.sourcePath ?? "").toLowerCase();
      if (!croppedExtensions.has(extension) && input.mimeType !== "application/pdf") return null;
      const pool = options.getPool();
      if (!pool) return null;
      await store.removeOrphans(pool).catch(() => undefined);
      const directory = resolve(root, `crops-${randomUUID()}`);
      await mkdir(directory, { recursive: true, mode: 0o700 });
      return {
        directory,
        maxElements: options.crops.maxElements,
        maxFormulas: options.maxFormulas,
        minSidePoints: options.crops.minSidePoints,
        imagesScale: options.crops.imagesScale,
        skipClasses: options.crops.skipClasses,
        keep: (crops: KeptCrop[]) =>
          store.store(
            pool,
            crops.map((crop) => ({
              crop,
              mimeType: "image/png" as const,
              extension: ".png",
              originalFileName: `${crop.kind}-${crop.pageNumber ?? 0}.png`
            }))
          ),
        cleanup: () => rm(directory, { recursive: true, force: true })
      };
    }
  };
}

/** One crop file to store: the kept crop, its format, and what its row says it came from. */
export interface CropFile {
  crop: KeptCrop;
  mimeType: "image/png" | "image/jpeg" | "image/webp" | "image/gif";
  extension: string;
  originalFileName: string;
  /** More metadata for the row (a web picture's address). */
  extra?: Record<string, unknown>;
}

/**
 * Where kept crops go: each file, which must sit inside the conversion folder with its format's
 * extension, stored in the managed asset store, then one row of role `crop` per file, owned by no
 * source until an import links them; and the crops no source took within `orphanTtlMs` removed with
 * their files.
 */
export function createCropStore(options: {
  userDataPath: string;
  conversionDirectory: string;
  crops: Pick<ImportConfig["crops"], "orphanTtlMs">;
  storage?: AssetStorageService;
}) {
  const storage = options.storage ?? new AssetStorageService();
  const assetsPath = join(options.userDataPath, "assets");
  const root = resolve(options.conversionDirectory);

  async function store(pool: PgPool, files: CropFile[]): Promise<void> {
    // The sidecar (or the web keeper) names the files: each must sit inside the conversion folder.
    for (const { crop, extension } of files) {
      const path = resolve(crop.imagePath);
      if (!path.startsWith(`${root}${sep}`) || extname(path).toLowerCase() !== extension)
        throw new Error("errors.conversion.doclingFailed");
    }
    const stored: Array<{
      file: CropFile;
      stored: Awaited<ReturnType<AssetStorageService["store"]>>;
    }> = [];
    for (const file of files)
      stored.push({
        file,
        stored: await storage.store({
          sourcePath: file.crop.imagePath,
          originalFileName: `${file.crop.kind}${file.extension}`,
          basePath: assetsPath,
          storageBase: "app_internal"
        })
      });
    try {
      await withTransaction(pool, async (transaction) => {
        const assets = createDocumentAssetRepository(transaction);
        for (const { file, stored: saved } of stored)
          await assets.create({
            id: file.crop.assetId,
            originalFileName: file.originalFileName,
            sha256: saved.sha256,
            mimeType: file.mimeType,
            sizeBytes: saved.sizeBytes,
            storageBase: saved.storageBase,
            relativePath: saved.relativePath,
            role: "crop",
            metadata: {
              kind: file.crop.kind,
              label: file.crop.label,
              caption: file.crop.caption,
              page: file.crop.pageNumber,
              width: file.crop.width,
              height: file.crop.height,
              ...(file.extra ?? {}),
              // Who wrote the picture's note in the text: the AI description's model, or the read text.
              ...(file.crop.note ? { note: file.crop.note } : {})
            }
          });
      });
    } catch (error) {
      // A file this call wrote is no one's: it goes with the rows that failed.
      await Promise.allSettled(
        stored
          .filter(({ stored: saved }) => !saved.deduplicated)
          .map(({ stored: saved }) => rm(saved.absolutePath, { force: true }))
      );
      throw error;
    }
  }

  async function removeOrphans(pool: PgPool): Promise<void> {
    const files = await createDocumentAssetRepository(pool).deleteOrphanCrops(
      options.crops.orphanTtlMs
    );
    await Promise.allSettled(
      files
        .filter((file) => file.storageBase === "app_internal")
        .map((file) => rm(resolveInside(assetsPath, file.relativePath), { force: true }))
    );
  }

  return { store, removeOrphans };
}
