import { z } from "zod";

export const conversionProfileSchema = z.enum(["standard", "ocr"]);
export type ConversionProfile = z.infer<typeof conversionProfileSchema>;

export const conversionProgressStageSchema = z.enum([
  "loading_engine",
  "converting_document",
  "processing_pages",
  "serializing",
  "reading_formulas",
  "describing_figures"
]);

export const conversionProgressSchema = z
  .object({
    stage: conversionProgressStageSchema,
    progress: z.number().min(0).max(1),
    completedPages: z.number().int().nonnegative().optional(),
    totalPages: z.number().int().positive().optional()
  })
  .strict()
  .superRefine((event, context) => {
    if (
      event.completedPages !== undefined &&
      event.totalPages !== undefined &&
      event.completedPages > event.totalPages
    ) {
      context.addIssue({
        code: "custom",
        message: "Completed pages cannot exceed total pages.",
        path: ["completedPages"]
      });
    }
  });

export type ConversionProgress = z.infer<typeof conversionProgressSchema>;
export type ConversionProgressListener = (event: ConversionProgress) => void;

export const boundingBoxSchema = z
  .object({
    left: z.number(),
    top: z.number(),
    right: z.number(),
    bottom: z.number()
  })
  .strict();

export const conversionBlockSchema = z
  .object({
    id: z.string().min(1),
    type: z.string().min(1),
    text: z.string(),
    page: z.number().int().positive().optional(),
    boundingBox: boundingBoxSchema.optional(),
    sourceCharspan: z
      .tuple([z.number().int().nonnegative(), z.number().int().nonnegative()])
      .optional(),
    markdownStart: z.number().int().nonnegative(),
    markdownEnd: z.number().int().nonnegative(),
    confidence: z.number().min(0).max(1).optional(),
    parentRef: z.string().optional(),
    childrenRefs: z.array(z.string()).optional(),
    readingOrder: z.number().int().nonnegative().optional()
  })
  .strict();

export const doclingStructureSchema = z
  .object({
    body: z.array(z.record(z.string(), z.unknown())).default([]),
    groups: z.array(z.record(z.string(), z.unknown())).default([]),
    pageCount: z.number().int().nonnegative().optional()
  })
  .strict();

export const convertedAssetSchema = z
  .object({
    fileName: z.string().min(1),
    mimeType: z.string().min(1),
    dataBase64: z.string().min(1),
    role: z.enum(["image", "attachment", "derived"])
  })
  .strict();

export const conversionWarningSchema = z
  .object({
    code: z.string().min(1),
    messageKey: z.string().min(1),
    detail: z.string().optional(),
    recoverable: z.boolean().default(true)
  })
  .strict();

/** The mark a display formula's text carries until the OCR route reads its crop. */
export const formulaTokenPattern = /MEMORA-FORMULA-\d{5}/g;

/**
 * The crops of display formulas Docling saved when the request asked for them
 * (`options.formulaImages`): each formula's text in the markdown, blocks and structure is its
 * `token` until the desktop reads the crop and replaces it.
 */
export const formulaImagesSchema = z
  .object({
    images: z.array(
      z
        .object({
          index: z.number().int().nonnegative(),
          token: z.string().regex(/^MEMORA-FORMULA-\d{5}$/),
          /** The PDF's own text of the formula (Docling's `orig`), kept for an unread formula. */
          originalText: z.string(),
          pageNumber: z.number().int().positive().nullable(),
          imagePath: z.string().min(1),
          width: z.number().int().positive(),
          height: z.number().int().positive(),
          /** Set when the crop is kept: the markdown links it after the formula as its original. */
          assetId: z.string().uuid().optional()
        })
        .strict()
    ),
    /** Formulas left undecoded: no crop, or past the request's limit. */
    skipped: z.number().int().nonnegative()
  })
  .strict();
export type FormulaImages = z.infer<typeof formulaImagesSchema>;

/**
 * The crops of pictures and tables Docling saved when the request asked for them
 * (`options.elementImages`). The markdown already links each one by its `assetId`
 * (`![](memora-asset:<id>)` where a picture is, `![](memora-asset:<id> "original")` after a table):
 * the desktop stores the crop under that id before the folder is removed.
 */
export const elementImagesSchema = z
  .object({
    images: z.array(
      z
        .object({
          index: z.number().int().nonnegative(),
          assetId: z.string().uuid(),
          kind: z.enum(["picture", "table"]),
          /** The figure classifier's first class for a picture (`flow_chart`, `bar_chart`…). */
          label: z.string().min(1).nullable(),
          caption: z.string(),
          /** The text Docling read inside a picture (labels, axes, legend), one piece per line. */
          text: z.string().max(4000).optional(),
          pageNumber: z.number().int().positive().nullable(),
          imagePath: z.string().min(1),
          width: z.number().int().positive(),
          height: z.number().int().positive()
        })
        .strict()
    ),
    /** Crops past the request's limit, or elements Docling could not crop. */
    skipped: z.number().int().nonnegative(),
    /** Pictures left out as decoration (a skipped class or too small). */
    ignored: z.number().int().nonnegative()
  })
  .strict();
export type ElementImages = z.infer<typeof elementImagesSchema>;

/** One crop a conversion keeps as a file of its source, linked from the markdown by `assetId`. */
export interface KeptCrop {
  assetId: string;
  kind: "picture" | "table" | "formula";
  label: string | null;
  caption: string;
  /** A picture's text read inside it (empty for tables and formulas). */
  text: string;
  pageNumber: number | null;
  imagePath: string;
  width: number;
  height: number;
  /** The block the markdown gives a picture after its link, and who wrote it (see figure-notes). */
  note?: FigureNoteRecord;
}

/** What a kept picture records of its block: an AI description (with its model) or its read text. */
export type FigureNoteRecord =
  { kind: "description"; provider: string; modelId: string; operation: string } | { kind: "text" };

/**
 * A crop the source's current text already links, offered to a reconversion of the same source
 * (`ConversionInput.previousCrops`): a crop of the new conversion with the same kind and the same
 * bytes (and, for a picture, the same class and caption) is that crop again, so it keeps this id
 * and the description or formula read the current text gives it, with no AI call.
 */
export interface PreviousCrop {
  assetId: string;
  kind: KeptCrop["kind"];
  /** The SHA-256 of the stored crop file's bytes (hex), as the asset row records it. */
  sha256: string;
  label: string | null;
  caption: string;
  /** A picture's note in the current text (its AI description or read text), else null. */
  note: { kind: "description" | "text"; text: string } | null;
  /** A formula's LaTeX in the current text, or null when it stayed undecoded. */
  latex: string | null;
}

/** The link a kept crop has in the markdown; group 1 is its asset id. Use with `matchAll`. */
export const cropLinkPattern =
  /!\[[^\]\n]*\]\(memora-asset:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?: "original")?\)/g;

export const markdownConversionResultSchema = z
  .object({
    status: z.enum(["converted", "requires_ocr"]),
    markdown: z.string(),
    contentHash: z.string().regex(/^[a-f0-9]{64}$/),
    blocks: z.array(conversionBlockSchema).default([]),
    assets: z.array(convertedAssetSchema).default([]),
    engine: z.string().min(1),
    engineVersion: z.string().min(1),
    profile: conversionProfileSchema,
    options: z.record(z.string(), z.unknown()).default({}),
    warnings: z.array(conversionWarningSchema).default([]),
    quality: z
      .object({
        confidence: z.number().min(0).max(1).optional(),
        textCoverage: z.number().min(0).max(1).optional()
      })
      .default({}),
    metadata: z.record(z.string(), z.unknown()).default({}),
    documentStructure: doclingStructureSchema.optional(),
    rawStructuredResult: z.unknown().optional(),
    formulaImages: formulaImagesSchema.optional(),
    elementImages: elementImagesSchema.optional()
  })
  .strict();

export type ConversionBlock = z.infer<typeof conversionBlockSchema>;
export type ConversionWarning = z.infer<typeof conversionWarningSchema>;
export type MarkdownConversionResult = z.infer<typeof markdownConversionResultSchema>;

export interface ConversionInput {
  data: Uint8Array;
  sourcePath?: string;
  fileName?: string;
  mimeType?: string;
  sourceUrl?: string;
  profile?: ConversionProfile;
  privacyMode?: "offline" | "allow_remote";
  quality?: "fast" | "balanced" | "high";
  /**
   * The crops the source's current text links, for a reconversion of that same source only (never
   * another source's): an identical crop reuses its id, description and formula read.
   */
  previousCrops?: readonly PreviousCrop[];
}

export interface Converter {
  convert(
    input: ConversionInput,
    signal?: AbortSignal,
    onProgress?: ConversionProgressListener
  ): Promise<MarkdownConversionResult>;
}

/** The asset ids of the kept crops a markdown links, in order, each once. */
export function cropLinkIds(markdown: string): string[] {
  return [...new Set([...markdown.matchAll(cropLinkPattern)].map((match) => match[1]!))];
}

/**
 * The text without its crop links, for a model that reads text only (the embedding of a chunk): a
 * link becomes its alt text, and a paragraph that held only a link goes with it.
 */
export function withoutCropLinks(markdown: string): string {
  if (!markdown.includes("memora-asset:")) return markdown;
  return markdown
    .replace(cropLinkPattern, (link) => link.slice(2, link.indexOf("](")))
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
