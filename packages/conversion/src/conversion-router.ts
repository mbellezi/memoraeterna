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
import {
  describeFigures,
  withFigureNotes,
  withNoteRecords,
  type FigureDescriber,
  type FigureDescribing,
  type FigureNote
} from "./figure-notes.js";
import { resolveFormulaTokens } from "./formula-ocr.js";
import { hashCropFiles, matchPreviousCrops, withPreviousCropIds } from "./crop-reuse.js";
import type {
  ConversionInput,
  ConversionProgressListener,
  FormulaImages,
  KeptCrop,
  MarkdownConversionResult,
  PreviousCrop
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

/**
 * Keeps the crops of pictures, tables and display formulas a Docling conversion saved. `begin` says
 * whether this conversion keeps them (null: none are taken) and gives the private folder the
 * sidecar saves picture and table crops in, with the limits; `keep` stores every crop under its
 * asset id before the folders are removed (the markdown already links them by that id); `cleanup`
 * removes the folder, whatever happened.
 */
export interface CropKeeper {
  begin(input: ConversionInput): Promise<{
    directory: string;
    maxElements: number;
    maxFormulas: number;
    minSidePoints: number;
    imagesScale: number;
    skipClasses: readonly string[];
    keep: (crops: KeptCrop[]) => Promise<void>;
    cleanup: () => Promise<void>;
  } | null>;
}

export interface ConversionRouterOptions {
  doclingClient?: DoclingClient;
  materializeForDocling?: (
    input: ConversionInput
  ) => Promise<{ path: string; cleanup: () => Promise<void> }>;
  formulaReader?: FormulaReader;
  cropKeeper?: CropKeeper;
  /** Writes each kept picture's note (figure-notes); without it the markdown has none. */
  figureDescriber?: FigureDescriber;
}

/** Every crop a conversion saved that the markdown links: pictures and tables, then formulas. */
export function keptCrops(result: MarkdownConversionResult): KeptCrop[] {
  const crops: KeptCrop[] = (result.elementImages?.images ?? []).map((image) => ({
    assetId: image.assetId,
    kind: image.kind,
    label: image.label,
    caption: image.caption,
    text: image.text ?? "",
    pageNumber: image.pageNumber,
    imagePath: image.imagePath,
    width: image.width,
    height: image.height
  }));
  for (const image of result.formulaImages?.images ?? [])
    if (image.assetId)
      crops.push({
        assetId: image.assetId,
        kind: "formula",
        label: null,
        caption: "",
        text: "",
        pageNumber: image.pageNumber,
        imagePath: image.imagePath,
        width: image.width,
        height: image.height
      });
  return crops;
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
    let formulas: Awaited<ReturnType<FormulaReader["begin"]>> = null;
    let crops: Awaited<ReturnType<CropKeeper["begin"]>> = null;
    try {
      formulas = (await this.options.formulaReader?.begin(input)) ?? null;
      crops = (await this.options.cropKeeper?.begin(input)) ?? null;
      // Kept crops need the formulas' crops even when no OCR model reads them: an unread formula
      // then shows its crop where its text would be.
      const formulaRequest = formulas
        ? { directory: formulas.directory, limit: formulas.limit, ...(crops ? { keep: true } : {}) }
        : crops
          ? { directory: crops.directory, limit: crops.maxFormulas, keep: true }
          : null;
      const converted = await this.options.doclingClient.convert(
        materialized.path,
        input.profile ?? "standard",
        signal,
        onProgress,
        {
          ...(formulaRequest ? { formulaImages: formulaRequest } : {}),
          ...(crops
            ? {
                elementImages: {
                  directory: crops.directory,
                  limit: crops.maxElements,
                  minSidePoints: crops.minSidePoints,
                  skipClasses: [...crops.skipClasses],
                  imagesScale: crops.imagesScale
                }
              }
            : {})
        }
      );
      // Each kept picture's note, written while its crop is still in the folder.
      const kept = crops ? keptCrops(converted) : [];
      // A reconversion of the same source: the crops that are byte for byte ones its text already
      // links keep their description or formula read, with no AI call (crop-reuse).
      const previous =
        crops && kept.length > 0 && input.previousCrops?.length
          ? matchPreviousCrops(
              kept,
              await hashCropFiles(kept, [
                crops.directory,
                ...(formulas ? [formulas.directory] : [])
              ]),
              input.previousCrops
            )
          : new Map<string, PreviousCrop>();
      const reusedNotes = new Map<string, FigureNote>();
      for (const [assetId, crop] of previous)
        if (crop.kind === "picture" && crop.note?.kind === "description")
          reusedNotes.set(assetId, crop.note);
      let describing: FigureDescribing | null = null;
      let notes = new Map<string, FigureNote>();
      if (this.options.figureDescriber && kept.some((crop) => crop.kind === "picture")) {
        describing = await this.options.figureDescriber.begin(input);
        notes = await describeFigures(kept, describing, signal, onProgress, reusedNotes);
      }
      // A crop found again keeps its earlier id and row, unless a picture's note is not the one
      // its row records (a picture described now that had only its read text): that one is new.
      const earlierIds = new Map<string, string>();
      for (const [assetId, crop] of previous)
        if (crop.kind !== "picture" || sameNote(notes.get(assetId), crop.note))
          earlierIds.set(assetId, crop.assetId);
      const toStore = kept.filter((crop) => !earlierIds.has(crop.assetId));
      // Stored before the folders go: the markdown already links every crop by its id.
      if (crops && toStore.length > 0)
        await crops.keep(withNoteRecords(toStore, notes, describing?.writer ?? null));
      const withoutElements = withoutElementImages(converted, kept, notes, earlierIds.size);
      const noted = (result: MarkdownConversionResult) =>
        withPreviousCropIds(
          describing ? withFigureNotes(result, notes, describing.titles) : result,
          earlierIds
        );
      if (!withoutElements.formulaImages) return noted(withoutElements);
      const reusedReadings = new Map<string, string>();
      for (const image of withoutElements.formulaImages.images) {
        const latex = image.assetId ? previous.get(image.assetId)?.latex : null;
        if (latex) reusedReadings.set(image.token, latex);
      }
      const toRead = withoutElements.formulaImages.images.filter(
        (image) => !reusedReadings.has(image.token)
      );
      const readings = new Map<string, string | null>(
        formulas && toRead.length > 0
          ? await this.options.formulaReader!.read(
              reusedReadings.size > 0
                ? { ...withoutElements.formulaImages, images: toRead }
                : withoutElements.formulaImages,
              signal,
              onProgress
            )
          : []
      );
      for (const [token, latex] of reusedReadings) readings.set(token, latex);
      const resolved = resolveFormulaTokens(withoutElements, readings);
      if (!formulas) return noted(resolved);
      const read = [...readings.values()].filter((latex) => latex !== null).length;
      return noted({
        ...resolved,
        metadata: {
          ...resolved.metadata,
          formulaOcr: {
            found: converted.formulaImages!.images.length + converted.formulaImages!.skipped,
            read
          }
        }
      });
    } finally {
      await crops?.cleanup();
      await formulas?.cleanup();
      await materialized.cleanup();
    }
  }
}

/**
 * The result without the picture and table crop list (its temporary paths are never stored) and
 * without the request's crop options, with what was kept counted in its metadata.
 */
function withoutElementImages(
  result: MarkdownConversionResult,
  kept: readonly KeptCrop[],
  notes: ReadonlyMap<string, FigureNote> = new Map(),
  reused = 0
): MarkdownConversionResult {
  const elements = result.elementImages;
  const options = { ...result.options };
  delete options.elementImages;
  const rest: Omit<MarkdownConversionResult, "elementImages"> = { ...result };
  delete (rest as Partial<MarkdownConversionResult>).elementImages;
  if (!elements && kept.length === 0) return { ...rest, options };
  const count = (kind: KeptCrop["kind"]) => kept.filter((crop) => crop.kind === kind).length;
  return {
    ...rest,
    options,
    metadata: {
      ...rest.metadata,
      crops: {
        pictures: count("picture"),
        tables: count("table"),
        formulas: count("formula"),
        skipped: elements?.skipped ?? 0,
        ignored: elements?.ignored ?? 0,
        ...(notes.size > 0
          ? {
              described: [...notes.values()].filter((note) => note.kind === "description").length,
              readText: [...notes.values()].filter((note) => note.kind === "text").length
            }
          : {}),
        // Crops a reconversion found again under the source's earlier ids.
        ...(reused > 0 ? { reused } : {})
      }
    }
  };
}

/** Whether a picture's note now is the one the source's text gave it (both none counts). */
function sameNote(now: FigureNote | undefined, before: PreviousCrop["note"]): boolean {
  if (!now || !before) return !now && !before;
  return now.kind === before.kind && now.text === before.text;
}
