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
  const storage = options.storage ?? new AssetStorageService();
  const assetsPath = join(options.userDataPath, "assets");
  const root = resolve(options.conversionDirectory);
  return {
    async begin(input: ConversionInput) {
      const extension = extname(input.fileName ?? input.sourcePath ?? "").toLowerCase();
      if (!croppedExtensions.has(extension) && input.mimeType !== "application/pdf") return null;
      const pool = options.getPool();
      if (!pool) return null;
      await removeOrphans(pool).catch(() => undefined);
      const directory = resolve(root, `crops-${randomUUID()}`);
      await mkdir(directory, { recursive: true, mode: 0o700 });
      return {
        directory,
        maxElements: options.crops.maxElements,
        maxFormulas: options.maxFormulas,
        minSidePoints: options.crops.minSidePoints,
        imagesScale: options.crops.imagesScale,
        skipClasses: options.crops.skipClasses,
        keep: (crops: KeptCrop[]) => keep(pool, crops),
        cleanup: () => rm(directory, { recursive: true, force: true })
      };
    }
  };

  async function keep(pool: PgPool, crops: KeptCrop[]): Promise<void> {
    // The sidecar names the files: each must sit inside this process's conversion folder.
    for (const crop of crops) {
      const path = resolve(crop.imagePath);
      if (!path.startsWith(`${root}${sep}`) || extname(path).toLowerCase() !== ".png")
        throw new Error("errors.conversion.doclingFailed");
    }
    const stored = [];
    for (const crop of crops)
      stored.push({
        crop,
        file: await storage.store({
          sourcePath: crop.imagePath,
          originalFileName: `${crop.kind}.png`,
          basePath: assetsPath,
          storageBase: "app_internal"
        })
      });
    try {
      await insertRows(pool, stored);
    } catch (error) {
      // A file this call wrote is no one's: it goes with the rows that failed.
      await Promise.allSettled(
        stored
          .filter(({ file }) => !file.deduplicated)
          .map(({ file }) => rm(file.absolutePath, { force: true }))
      );
      throw error;
    }
  }

  async function insertRows(
    pool: PgPool,
    stored: { crop: KeptCrop; file: Awaited<ReturnType<AssetStorageService["store"]>> }[]
  ): Promise<void> {
    await withTransaction(pool, async (transaction) => {
      const assets = createDocumentAssetRepository(transaction);
      for (const { crop, file } of stored)
        await assets.create({
          id: crop.assetId,
          originalFileName: `${crop.kind}-${crop.pageNumber ?? 0}.png`,
          sha256: file.sha256,
          mimeType: "image/png",
          sizeBytes: file.sizeBytes,
          storageBase: file.storageBase,
          relativePath: file.relativePath,
          role: "crop",
          metadata: {
            kind: crop.kind,
            label: crop.label,
            caption: crop.caption,
            page: crop.pageNumber,
            width: crop.width,
            height: crop.height,
            // Who wrote the picture's note in the text: the AI description's model, or the read text.
            ...(crop.note ? { note: crop.note } : {})
          }
        });
    });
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
}
