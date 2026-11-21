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
