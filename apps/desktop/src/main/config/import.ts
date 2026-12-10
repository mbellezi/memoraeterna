// The import caps of the main process (F6 D34, T190): the defaults of `@app/domain`
// (`import-config.ts`, schema and defaults only) with the overrides that exist today applied here,
// and only here. An override that is not a positive safe integer is refused: the default stays in
// force, as every reader of these variables has always done.
import { defaultImportConfig, ImportConfigSchema, type ImportConfig } from "@app/domain";

export const importMaxBytesVariable = "MEMORA_MAX_IMPORT_BYTES";
export const doclingTimeoutVariable = "MEMORA_DOCLING_TIMEOUT_MS";
export const doclingMaxOutputBytesVariable = "MEMORA_DOCLING_MAX_OUTPUT_BYTES";
export const doclingMaxPagesVariable = "MEMORA_DOCLING_MAX_PAGES";
export const doclingNumThreadsVariable = "MEMORA_DOCLING_NUM_THREADS";

type Environment = Readonly<Record<string, string | undefined>>;

/** A positive safe integer, or the fallback when the text is missing, empty or not one. */
export function readPositiveInteger(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

/** The import configuration of this process: the defaults with the environment's overrides. */
export function resolveImportConfig(
  env: Environment = process.env,
  base: Readonly<ImportConfig> = defaultImportConfig
): ImportConfig {
  return ImportConfigSchema.parse({
    ...base,
    maxBytes: readPositiveInteger(env[importMaxBytesVariable], base.maxBytes),
    docling: {
      timeoutMs: readPositiveInteger(env[doclingTimeoutVariable], base.docling.timeoutMs),
      maxOutputBytes: readPositiveInteger(
        env[doclingMaxOutputBytesVariable],
        base.docling.maxOutputBytes
      ),
      maxPages: readPositiveInteger(env[doclingMaxPagesVariable], base.docling.maxPages),
      numThreads: readPositiveInteger(env[doclingNumThreadsVariable], base.docling.numThreads)
    },
    formulaOcr: base.formulaOcr,
    crops: base.crops,
    figures: base.figures,
    webImages: base.webImages
  });
}

/** The size cap the dialog and drop paths apply (`MEMORA_MAX_IMPORT_BYTES`), 512 MiB by default. */
export function importMaxBytes(env: Environment = process.env): number {
  return readPositiveInteger(env[importMaxBytesVariable], defaultImportConfig.maxBytes);
}
