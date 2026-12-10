import { extname } from "node:path";

import { sanitizeConversionResult } from "./conversion-sanitizer.js";
import {
  convertCsv,
  convertJson,
  convertHtmlFile,
  convertMarkdown,
  convertNotebook,
  convertPlainText,
  convertWebHtml,
  convertXml
} from "./native-converters.js";
import type { DoclingClient } from "./docling-client.js";
import { resolveFormulaTokens } from "./formula-ocr.js";
import type {
  ConversionInput,
  ConversionProgressListener,
  FormulaImages,
  MarkdownConversionResult
} from "./types.js";
import { convertZip } from "./zip-converter.js";

/**
 * Reads the display formulas of a Docling conversion through the OCR route. `begin` says whether
 * this conversion reads them at all (null: the route is empty, formulas stay undecoded) and gives
 * the private folder the sidecar saves their crops in; `read` returns each crop's LaTeX by its mark
 * (null: no reading); `cleanup` removes the folder, whatever happened.
 */
export interface FormulaReader {
  begin(
    input: ConversionInput
  ): Promise<{ directory: string; limit: number; cleanup: () => Promise<void> } | null>;
  read(
    crops: FormulaImages,
    signal: AbortSignal | undefined,
    onProgress: ConversionProgressListener | undefined
  ): Promise<ReadonlyMap<string, string | null>>;
}

export interface ConversionRouterOptions {
  doclingClient?: DoclingClient;
  materializeForDocling?: (
    input: ConversionInput
  ) => Promise<{ path: string; cleanup: () => Promise<void> }>;
  formulaReader?: FormulaReader;
}

const complexExtensions = new Set([
  ".pdf",
  ".docx",
  ".pptx",
  ".xlsx",
  ".epub",
  ".odt",
  ".ods",
  ".odp",
  ".png",
  ".jpg",
  ".jpeg",
  ".tiff",
  ".tif",
  ".webp"
]);

function sniffExtension(input: ConversionInput): string {
  const extension = extname(input.fileName ?? "").toLowerCase();
  if (extension) return extension;
  const bytes = input.data;
  if (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46)
    return ".pdf";
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return ".zip";
  return "";
}

export class ConversionRouter {
  public constructor(private readonly options: ConversionRouterOptions = {}) {}

  public async convert(
    input: ConversionInput,
    signal?: AbortSignal,
    onProgress?: ConversionProgressListener
  ): Promise<MarkdownConversionResult> {
    return sanitizeConversionResult(await this.route(input, signal, onProgress));
  }

  private async route(
    input: ConversionInput,
    signal?: AbortSignal,
    onProgress?: ConversionProgressListener
  ): Promise<MarkdownConversionResult> {
    if (signal?.aborted) throw new DOMException("Conversion canceled.", "AbortError");
    const extension = sniffExtension(input);
    const mime = input.mimeType?.toLowerCase();
    if (extension === ".zip" || mime === "application/zip") {
      return convertZip(input, (entry) => this.convert(entry, signal));
    }
    if (input.sourceUrl && (extension === ".html" || mime === "text/html"))
      return convertWebHtml(input);
    if (extension === ".md" || extension === ".markdown" || mime === "text/markdown")
      return convertMarkdown(input);
    if (extension === ".csv" || mime === "text/csv") return convertCsv(input);
    if (extension === ".json" || mime === "application/json") return convertJson(input);
    if ([".xml", ".rss", ".atom"].includes(extension) || mime?.includes("xml"))
      return convertXml(input);
    if (extension === ".ipynb" || mime === "application/x-ipynb+json")
      return convertNotebook(input);
    if ([".html", ".htm"].includes(extension) || mime === "text/html")
      return convertHtmlFile(input);
    if ([".txt", ""].includes(extension) || mime?.startsWith("text/"))
      return convertPlainText(input);
    if (complexExtensions.has(extension)) return this.convertWithDocling(input, signal, onProgress);
    throw new Error("errors.common.unsupportedFile");
  }

  private async convertWithDocling(
    input: ConversionInput,
    signal?: AbortSignal,
    onProgress?: ConversionProgressListener
  ): Promise<MarkdownConversionResult> {
    if (!this.options.doclingClient || !this.options.materializeForDocling) {
      throw new Error("errors.conversion.doclingUnavailable");
    }
    const materialized = await this.options.materializeForDocling(input);
    const formulas = (await this.options.formulaReader?.begin(input)) ?? null;
    try {
      const converted = await this.options.doclingClient.convert(
        materialized.path,
        input.profile ?? "standard",
        signal,
        onProgress,
        formulas ? { formulaImages: { directory: formulas.directory, limit: formulas.limit } } : {}
      );
      if (!formulas || !converted.formulaImages) return converted;
      const readings =
        converted.formulaImages.images.length > 0
          ? await this.options.formulaReader!.read(converted.formulaImages, signal, onProgress)
          : new Map<string, string | null>();
      const resolved = resolveFormulaTokens(converted, readings);
      const read = [...readings.values()].filter((latex) => latex !== null).length;
      return {
        ...resolved,
        metadata: {
          ...resolved.metadata,
          formulaOcr: {
            found: converted.formulaImages.images.length + converted.formulaImages.skipped,
            read
          }
        }
      };
    } finally {
      await formulas?.cleanup();
      await materialized.cleanup();
    }
  }
}
