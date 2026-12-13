// The caps of an import and its conversion (F6 D34, T190): the byte cap, the preview length, how long
// a prepared file waits for its form, and the Docling bounds. Schema and defaults only: a domain
// module reads no environment (`rules/architecture.md`), and the renderer imports this package.
// `apps/desktop/src/main/config/import.ts` applies the overrides that exist today.
import { z } from "zod";

// Every field an environment variable can override takes any positive safe integer: the readers of
// those variables never had a ceiling, and a value in the environment must not stop the app starting.
const positive = (max: number) => z.number().int().min(1).max(max);

export const ImportConfigSchema = z
  .object({
    /** The largest file an import takes (`MEMORA_MAX_IMPORT_BYTES` overrides it in main). */
    maxBytes: positive(Number.MAX_SAFE_INTEGER),
    /** The preview of a picked file stops at this many characters; the form shows it. */
    previewCharacters: positive(10_000_000),
    /** A prepared file nobody completed within this long is forgotten. */
    preparedFileTtlMs: positive(86_400_000),
    /** At most this many prepared files wait for their form; the oldest go first. */
    preparedFilesMax: positive(1_000),
    docling: z
      .object({
        /** The longest one conversion may run (`MEMORA_DOCLING_TIMEOUT_MS`). */
        timeoutMs: positive(Number.MAX_SAFE_INTEGER),
        /** The largest output a conversion may return (`MEMORA_DOCLING_MAX_OUTPUT_BYTES`). */
        maxOutputBytes: positive(Number.MAX_SAFE_INTEGER),
        /** The most pages a conversion reads (`MEMORA_DOCLING_MAX_PAGES`). */
        maxPages: positive(Number.MAX_SAFE_INTEGER),
        /** The threads the sidecar uses (`MEMORA_DOCLING_NUM_THREADS`). */
        numThreads: positive(Number.MAX_SAFE_INTEGER)
      })
      .strict(),
    /** Display formulas a conversion reads through the OCR route; the rest stay undecoded. */
    formulaOcr: z
      .object({
        /** The most formula crops one conversion saves and reads. */
        maxFormulas: positive(10_000),
        /** Crops sent to the OCR route at once; the local lane still runs one call at a time. */
        concurrency: positive(16)
      })
      .strict(),
    /**
     * The crops of pictures, tables and display formulas a PDF conversion keeps as files of the
     * source and links from its Markdown (`memora-asset:<id>`).
     */
    crops: z
      .object({
        /** The most picture and table crops one conversion keeps; the rest stay unlinked. */
        maxElements: positive(100_000),
        /** A picture whose longer side is shorter than this, in PDF points, is decoration. */
        minSidePoints: positive(10_000),
        /** The crop's resolution as a multiple of 72 dpi (2 = 144 dpi). */
        imagesScale: z.number().min(0.5).max(4),
        /** The picture classes (Docling's figure classifier) that are never kept. */
        skipClasses: z.array(z.string().min(1)).max(64),
        /** A crop no source took within this long (an import left unfinished) is removed. */
        orphanTtlMs: positive(Number.MAX_SAFE_INTEGER)
      })
      .strict(),
    /**
     * Figure notes: the block after a kept picture's link, an AI description where a remote writer
     * reads images (`figure_description` on `class:write-quality`), else the text read inside it.
     */
    figures: z
      .object({
        /** The most pictures one conversion describes; the rest keep their read text. */
        maxDescriptions: positive(10_000),
        /** Pictures described at once. */
        concurrency: positive(16),
        /** The output a description may take, in tokens. */
        maxOutputTokens: positive(8_192),
        /** How long one description may take before its picture keeps its read text. */
        callTimeoutMs: positive(600_000),
        /** The longest description the markdown takes, in characters (cut at a word). */
        maxDescriptionChars: positive(20_000),
        /** The longest read text the markdown takes, in characters (cut at a word). */
        maxTextChars: positive(20_000)
      })
      .strict(),
    /**
     * The pictures of a web page read by its address: fetched like the page (public addresses only,
     * no cookies, bounded), kept as crops of the source and linked from its Markdown.
     */
    webImages: z
      .object({
        /** The most pictures one page keeps, in the order its text shows them. */
        maxImages: positive(1_000),
        /** The most of them described by the writer (the rest keep their alt text). */
        maxDescriptions: positive(1_000),
        /** Pictures fetched at once. */
        concurrency: positive(16),
        /** How long one picture may take to arrive. */
        fetchTimeoutMs: positive(120_000),
        /** The largest picture kept, in bytes (at most what the reader draws inline). */
        maxBytesPerImage: positive(5 * 1024 * 1024),
        /** All the pictures of one page, in bytes; past it the rest are not fetched. */
        maxTotalBytes: positive(1024 * 1024 * 1024),
        /** A picture narrower or shorter than this, in pixels, is decoration (an icon, an avatar). */
        minWidthPixels: positive(10_000),
        minHeightPixels: positive(10_000),
        /**
         * A captured page's pictures, sent by the browser extension before the page, are held this
         * long for it, and all held pictures together at most this many bytes.
         */
        heldTtlMs: positive(60 * 60_000),
        heldMaxBytes: positive(1024 * 1024 * 1024)
      })
      .strict(),
    /**
     * When a quick add (a picked or dropped file) stops at the structure review instead of
     * importing at once: a long text in which the detector finds chapters, so the person says
     * which chapters the writing model reads now.
     */
    chapterReview: z
      .object({
        /** The converted text must be at least this long, in characters. */
        minCharacters: positive(100_000_000),
        /** The detector must find at least this many units (sources the review would make). */
        minUnits: positive(10_000)
      })
      .strict()
  })
  .strict();
export type ImportConfig = z.infer<typeof ImportConfigSchema>;

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

/** Values unchanged: 512 MiB, 20,000 characters, 30 minutes, 10 files, 5 minutes, 256 MiB. */
export const defaultImportConfig: Readonly<ImportConfig> = deepFreeze(
  ImportConfigSchema.parse({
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
      skipClasses: ["logo", "icon", "signature", "stamp", "qr_code", "bar_code", "page_thumbnail"],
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
      heldTtlMs: 5 * 60_000,
      heldMaxBytes: 80 * 1024 * 1024
    },
    chapterReview: { minCharacters: 60_000, minUnits: 2 }
  })
);
