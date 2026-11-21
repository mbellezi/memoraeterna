import { defaultImportConfig, ImportConfigSchema } from "@app/domain";
import { describe, expect, it } from "vitest";

import { importMaxBytes, readPositiveInteger, resolveImportConfig } from "./import.js";

const mebibyte = 1024 * 1024;

describe("the import caps in main (F6 D34, T190)", () => {
  it("takes the domain defaults when nothing is set", () => {
    expect(resolveImportConfig({})).toEqual(defaultImportConfig);
    expect(importMaxBytes({})).toBe(512 * mebibyte);
    expect(ImportConfigSchema.safeParse(resolveImportConfig({})).success).toBe(true);
  });

  it("applies MEMORA_MAX_IMPORT_BYTES", () => {
    expect(importMaxBytes({ MEMORA_MAX_IMPORT_BYTES: "1000" })).toBe(1000);
    expect(resolveImportConfig({ MEMORA_MAX_IMPORT_BYTES: "1000" }).maxBytes).toBe(1000);
  });

  it("applies the Docling overrides", () => {
    const config = resolveImportConfig({
      MEMORA_DOCLING_TIMEOUT_MS: "60000",
      MEMORA_DOCLING_MAX_OUTPUT_BYTES: "1048576",
      MEMORA_DOCLING_MAX_PAGES: "12",
      MEMORA_DOCLING_NUM_THREADS: "2"
    });
    expect(config.docling).toEqual({
      timeoutMs: 60_000,
      maxOutputBytes: 1_048_576,
      maxPages: 12,
      numThreads: 2
    });
    expect(config.maxBytes).toBe(defaultImportConfig.maxBytes);
  });

  it("uses any positive safe integer, however large, and never throws", () => {
    // Out of any sensible range, but what the readers of these variables have always accepted.
    const cases: Array<
      [Record<string, string>, (config: ReturnType<typeof resolveImportConfig>) => number, number]
    > = [
      [{ MEMORA_DOCLING_NUM_THREADS: "512" }, (config) => config.docling.numThreads, 512],
      [{ MEMORA_DOCLING_MAX_PAGES: "200000" }, (config) => config.docling.maxPages, 200_000],
      [
        { MEMORA_DOCLING_TIMEOUT_MS: String(25 * 60 * 60_000) },
        (config) => config.docling.timeoutMs,
        25 * 60 * 60_000
      ],
      [
        { MEMORA_DOCLING_MAX_OUTPUT_BYTES: String(2 ** 40) },
        (config) => config.docling.maxOutputBytes,
        2 ** 40
      ],
      [{ MEMORA_MAX_IMPORT_BYTES: String(2 ** 50) }, (config) => config.maxBytes, 2 ** 50]
    ];
    for (const [env, read, expected] of cases) {
      expect(() => resolveImportConfig(env)).not.toThrow();
      expect(read(resolveImportConfig(env))).toBe(expected);
    }
  });

  it("refuses a value that is not a positive safe integer and keeps the default", () => {
    for (const bad of ["-1", "0", "", "abc", "1.5", "9007199254740993", "1e400", " "]) {
      const env = {
        MEMORA_MAX_IMPORT_BYTES: bad,
        MEMORA_DOCLING_TIMEOUT_MS: bad,
        MEMORA_DOCLING_MAX_OUTPUT_BYTES: bad,
        MEMORA_DOCLING_MAX_PAGES: bad,
        MEMORA_DOCLING_NUM_THREADS: bad
      };
      expect(resolveImportConfig(env)).toEqual(defaultImportConfig);
      expect(importMaxBytes(env)).toBe(512 * mebibyte);
    }
    expect(readPositiveInteger(undefined, 7)).toBe(7);
    expect(readPositiveInteger("8", 7)).toBe(8);
  });

  it("does not touch the shared defaults", () => {
    resolveImportConfig({ MEMORA_MAX_IMPORT_BYTES: "1000" });
    expect(defaultImportConfig.maxBytes).toBe(512 * mebibyte);
  });
});
