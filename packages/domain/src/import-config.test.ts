import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

import { defaultImportConfig, ImportConfigSchema } from "./import-config.js";

describe("the import caps (F6 D34, T190)", () => {
  it("parses its defaults, unchanged", () => {
    expect(ImportConfigSchema.parse(defaultImportConfig)).toEqual({
      maxBytes: 512 * 1024 * 1024,
      previewCharacters: 20_000,
      preparedFileTtlMs: 30 * 60_000,
      preparedFilesMax: 10,
      docling: {
        timeoutMs: 5 * 60_000,
        maxOutputBytes: 256 * 1024 * 1024,
        maxPages: 500,
        numThreads: 4
      },
      formulaOcr: { maxFormulas: 300, concurrency: 4 },
      crops: {
        maxElements: 500,
        minSidePoints: 40,
        imagesScale: 2,
        skipClasses: [
          "logo",
          "icon",
          "signature",
          "stamp",
          "qr_code",
          "bar_code",
          "page_thumbnail"
        ],
        orphanTtlMs: 24 * 60 * 60_000
      },
      figures: {
        maxDescriptions: 40,
        concurrency: 3,
        maxOutputTokens: 900,
        callTimeoutMs: 120_000,
        maxDescriptionChars: 1_600,
        maxTextChars: 1_200
      },
      webImages: {
        maxImages: 30,
        maxDescriptions: 12,
        concurrency: 4,
        fetchTimeoutMs: 15_000,
        maxBytesPerImage: 5 * 1024 * 1024,
        maxTotalBytes: 40 * 1024 * 1024,
        minWidthPixels: 160,
        minHeightPixels: 100,
        heldTtlMs: 300_000,
        heldMaxBytes: 80 * 1024 * 1024
      },
      chapterReview: { minCharacters: 60_000, minUnits: 2 }
    });
  });

  it("is frozen and refuses a zero, a negative, a fractional value and a stray key", () => {
    expect(Object.isFrozen(defaultImportConfig)).toBe(true);
    for (const bad of [0, -1, 1.5, Number.NaN])
      expect(ImportConfigSchema.safeParse({ ...defaultImportConfig, maxBytes: bad }).success).toBe(
        false
      );
    expect(ImportConfigSchema.safeParse({ ...defaultImportConfig, extra: 1 }).success).toBe(false);
  });

  it("reads no environment", async () => {
    const text = await readFile(new URL("./import-config.ts", import.meta.url), "utf8");
    expect(text).not.toMatch(/process\.env/u);
  });
});
