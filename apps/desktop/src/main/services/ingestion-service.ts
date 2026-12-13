import { SourceEditorialService } from "./source-editorial-service.js";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { basename, extname, join, resolve } from "node:path";
import { randomUUID } from "node:crypto";

import {
  aiRouteKeys,
  createAiConfigRepository,
  createBibliographicRepository,
  createDocumentAssetRepository,
  createDocumentRepository,
  createIngestionRunRepository,
  createSourceItemRepository,
  withTransaction,
  type DocumentRecord,
  type PgClient,
  type PgPool,
  type Queryable,
  type SourceItemRecord
} from "@app/db";
import {
  ConversionRouter,
  DoclingClient,
  createTextBlocks,
  cropLinkIds,
  detectDocumentStructure,
  detectMarkdownStructure,
  descriptorDraftFromVideoMetadata,
  descriptorDraftFromWebMetadata,
  extractFileMetadata as extractLocalFileMetadata,
  normalizeMarkdown,
  previousCropsInText,
  readPdfPageCount,
  sha256,
  type ConversionProgress,
  type PreviousCrop,
  type StructureDetectionResult,
  type MarkdownConversionResult
} from "@app/conversion";
import {
  SourceDescriptorSchema,
  defaultImportConfig,
  sanitizeStoredValue,
  type SourceDescriptor,
  type SourceDescriptorDraft,
  type SourceItemType,
  type ProcessingPlanRequest
} from "@app/domain";
import { importMaxBytes, resolveImportConfig } from "../config/import.js";
import type {
  CaptureSelectionRequest,
  CaptureWebPagePictureRequest,
  CaptureWebPageRequest,
  CaptureYouTubeVideoRequest,
  ImportObsidianNoteRequest,
  IntegrationCaptureNotice
} from "@app/integration-contracts";
import { integrationCaptureNoticeSchema } from "@app/integration-contracts";
import type {
  SourceEditInput,
  FileImportInput,
  FileStructurePreviewInput,
  FileImportProgress,
  ContainerSourceInput,
  DuplicateCandidate,
  DuplicateCheckInput,
  DuplicatePolicy,
  IngestionResult,
  ManualIngestionInput,
  StorageSettings
} from "../../shared/ipc.js";

import { readPublicHtml, youtubeIdFromUrl, type ExternalPageFetch } from "./source-url-preview.js";
import { AssetStorageService, resolveInside, type StoredAsset } from "./asset-storage-service.js";
import { publishObjectKindChanged } from "./object-events.js";
import { transcriptParagraphs, YouTubeService } from "./youtube-service.js";
import { normalizeCaptureUrl } from "./capture-url.js";
import {
  chapterReviewType,
  chapterReviewUnits,
  enoughUnitsForChapterReview,
  longEnoughForChapterReview,
  type ChapterReviewType
} from "./chapter-review.js";
import { createCropKeeper } from "./crop-keeper.js";
import type { AiService } from "./ai-service.js";
import { createFigureDescriber } from "./figure-describer.js";
import {
  firstPageEligibility,
  firstPageMetadataLimits,
  firstPageText,
  readFirstPage,
  titleIsFileName,
  withFirstPageReading
} from "./first-page-metadata.js";
import { firstPageMetadataOperation } from "./ai-task-parameters.js";
import { createCapturedPictures, type CapturedPictures } from "./captured-pictures.js";
import { createWebImageKeeper } from "./web-image-keeper.js";
import { createFormulaReader, type FormulaOcrPort } from "./formula-reader.js";
import {
  HierarchicalIngestionService,
  structureBoundaries
} from "./hierarchical-ingestion-service.js";

export interface IngestionServiceOptions {
  traceOperation?: <T>(
    operation: string,
    context: Record<string, unknown>,
    run: () => Promise<T>
  ) => Promise<T>;
  getPool: () => PgPool | null;
  getStorageSettings: () => Promise<StorageSettings>;
  userDataPath: string;
  resourcesPath: string;
  workspaceRoot: string;
  isPackaged: boolean;
  youtubeService?: YouTubeService;
  /**
   * The person's languages, the most preferred first: a video's transcript is read from captions in
   * one of them, then English, then any (F7).
   */
  captionLanguages?: () => Promise<readonly string[]>;
  hierarchicalIngestionService?: HierarchicalIngestionService;
  fetchExternalPage: ExternalPageFetch;
  /**
   * Whether an embedding model can run now, which decides a capture's plan. Without it the routed
   * embedding model is read from the database (the route the embedding stage resolves).
   */
  captureEmbeddingReady?: () => Promise<boolean>;
  /** The OCR route, which reads the display formulas of converted documents; absent, they stay undecoded. */
  formulaOcr?: FormulaOcrPort;
  /**
   * Figure notes (F7): the AI service and the content language a kept picture's description is
   * written with. Absent, a converted document's pictures get no note.
   */
  figureNotes?: {
    getAi: () => AiService | null;
    getContentLanguage: () => Promise<string>;
  };
  /**
   * A PDF that names no title (F7, the owner's "Pedir à IA"): the writer that reads its first page
   * for title, authors and year (`first-page-metadata.ts`). Absent, the file name stays the title.
   */
  firstPageMetadata?: {
    getAi: () => Pick<AiService, "runDefaultTask" | "taskRouteModel"> | null;
  };
}

export type CaptureNotice = IntegrationCaptureNotice;

/** What a capture returns: the stored (or existing) source's ids and what the client should know. */
export type CaptureResult = IngestionResult & { notices: CaptureNotice[] };

export interface CaptureOptions {
  /**
   * `searchable` (the default) is a capture's plan; `import_only` stores it only, for the golden
   * runner, whose pinned run processes its imports itself.
   */
  processing?: "searchable" | "import_only";
}

interface PreparedFileImport {
  path: string;
  fileName: string;
  mimeType: string;
  data: Uint8Array;
  conversion: MarkdownConversionResult;
  draft: SourceDescriptorDraft;
  preparedAt: number;
  structures?: Map<string, Promise<StructureDetectionResult>>;
}

interface PersistedRows {
  sourceItem: SourceItemRecord;
  document: DocumentRecord;
  structure: { id: string } | null;
  edited: boolean;
}

/** Files written to the managed asset store before the database transaction of one import. */
interface StagedAssetFiles {
  original?: { fileName: string; mimeType: string; internal: StoredAsset; copy?: StoredAsset };
  structured?: StoredAsset;
}

type FileImportProgressUpdate = Omit<FileImportProgress, "requestId">;
type FileImportProgressListener = (progress: FileImportProgressUpdate) => void;

export class IngestionService {
  private readonly assetStorage = new AssetStorageService();
  private readonly router: ConversionRouter;
  private readonly webImages: ReturnType<typeof createWebImageKeeper>;
  private readonly capturedPictures: CapturedPictures;
  private readonly youtube: YouTubeService;
  private readonly hierarchical: HierarchicalIngestionService;
  private readonly preparedFiles = new Map<string, PreparedFileImport>();

  public constructor(private readonly options: IngestionServiceOptions) {
    this.youtube =
      options.youtubeService ??
      new YouTubeService(undefined, undefined, {
        ...(options.captionLanguages ? { preferredLanguages: options.captionLanguages } : {}),
        fetchCaptions: options.fetchExternalPage
      });
    this.hierarchical =
      options.hierarchicalIngestionService ??
      new HierarchicalIngestionService({ getPool: options.getPool });
    const docling = resolveDoclingRuntime(options);
    const { formulaOcr, crops, figures, webImages } = resolveImportConfig(process.env);
    const conversionDirectory = join(options.userDataPath, "tmp", "conversion");
    const figureDescriber = options.figureNotes
      ? createFigureDescriber({ ...options.figureNotes, conversionDirectory, figures })
      : undefined;
    this.webImages = createWebImageKeeper({
      getPool: options.getPool,
      userDataPath: options.userDataPath,
      conversionDirectory,
      fetchExternalPage: options.fetchExternalPage,
      webImages,
      crops,
      ...(figureDescriber ? { figureDescriber } : {}),
      storage: this.assetStorage
    });
    this.capturedPictures = createCapturedPictures(webImages);
    this.router = new ConversionRouter({
      ...(docling ? { doclingClient: new DoclingClient(docling) } : {}),
      cropKeeper: createCropKeeper({
        getPool: options.getPool,
        userDataPath: options.userDataPath,
        conversionDirectory: join(options.userDataPath, "tmp", "conversion"),
        crops,
        maxFormulas: formulaOcr.maxFormulas,
        storage: this.assetStorage
      }),
      ...(figureDescriber ? { figureDescriber } : {}),
      ...(options.formulaOcr
        ? {
            formulaReader: createFormulaReader({
              port: options.formulaOcr,
              conversionDirectory: join(options.userDataPath, "tmp", "conversion"),
              maxFormulas: formulaOcr.maxFormulas,
              concurrency: formulaOcr.concurrency
            })
          }
        : {}),
      materializeForDocling: async (input) => {
        if (input.sourcePath && existsSync(input.sourcePath)) {
          return { path: resolve(input.sourcePath), cleanup: async () => undefined };
        }
        const directory = join(options.userDataPath, "tmp", "conversion");
        await mkdir(directory, { recursive: true });
        const path = join(directory, `${randomUUID()}${extname(input.fileName ?? "")}`);
        await writeFile(path, input.data, { mode: 0o600 });
        return { path, cleanup: () => rm(path, { force: true }) };
      }
    });
  }

  private async normalizeWithMonitoring(markdown: string, context: Record<string, unknown>) {
    const run = async () => normalizeMarkdown(markdown);
    return this.options.traceOperation?.("markdown_normalization", context, run) ?? run();
  }

  private async convertWithMonitoring(...args: Parameters<ConversionRouter["convert"]>) {
    const run = () => this.router.convert(...args);
    return (
      this.options.traceOperation?.(
        "conversion_and_normalization",
        {
          origin: "ingestion_preview",
          fileName: args[0].fileName,
          mimeType: args[0].mimeType
        },
        run
      ) ?? run()
    );
  }

  public async previewUrl(input: { type: "WebArticle" | "Video"; url: string }) {
    if (input.type === "Video") {
      const videoId = youtubeIdFromUrl(input.url);
      if (!videoId) throw new Error("errors.common.validationFailed");
      const captured = await this.youtube.capture(videoId);
      return {
        draft: descriptorDraftFromVideoMetadata({
          title: captured.title,
          url: input.url,
          metadata: { ...captured.metadata, platform: "youtube", videoId }
        }),
        markdown: captured.markdown,
        // What a composer says of the captions, and the text it adds when it asks again (F7).
        transcript: {
          status: captured.transcriptAvailable
            ? ("read" as const)
            : captured.transcriptBlocked
              ? ("blocked" as const)
              : ("none" as const),
          text: captured.transcript
        }
      };
    }
    const page = await readPublicHtml(input.url, this.options.fetchExternalPage);
    const converted = await this.convertWithMonitoring({
      data: new TextEncoder().encode(page.html),
      mimeType: "text/html",
      fileName: "article.html",
      sourceUrl: page.url,
      profile: "standard"
    });
    if (!converted.markdown.trim()) throw new Error("errors.common.validationFailed");
    // The page's pictures kept with it (F7): a failure leaves their remote links, never the read.
    const pictures = await this.webImages
      .keep(converted.markdown, page.url)
      .catch(() => ({ markdown: converted.markdown }));
    return {
      draft: descriptorDraftFromWebMetadata({
        title: String(converted.metadata.title ?? page.url),
        url: page.url,
        metadata: converted.metadata
      }),
      markdown: pictures.markdown
    };
  }

  public async editSource(input: SourceEditInput, transaction?: PgClient) {
    const saved = await new SourceEditorialService(this.requirePool()).save(input, transaction);
    // A text that links crops a conversion kept (a reconversion from the original) gives them to
    // the source; crops it already owns stay as they are.
    const crops = input.content ? cropLinkIds(input.content.markdown) : [];
    if (saved.documentId && crops.length > 0)
      await createDocumentAssetRepository(transaction ?? this.requirePool()).linkCrops(
        input.sourceItemId,
        saved.documentId,
        crops
      );
    // With the caller's transaction the commit is the caller's, and so is the announcement.
    if (!transaction) publishObjectKindChanged("source", [input.sourceItemId], "updated");
    return saved;
  }

  /**
   * "Reconverter do original" (F7, the owner's request of 12-10): the source's stored original file
   * converted again with today's conversion (crops of pictures, tables and formulas kept), returned
   * for the page to save as a text edit, so the earlier text stays among the versions and the notes
   * can be updated from the new one. Refused when the source keeps no original.
   */
  public async reconvertFromOriginal(input: {
    sourceItemId: string;
  }): Promise<{ markdown: string }> {
    const original = await this.storedOriginalFile(input.sourceItemId);
    if (!original) throw new Error("sourcePage.reconvert.noOriginal");
    const { path, fileName } = original;
    const isPdf =
      extname(fileName).toLowerCase() === ".pdf" || original.mimeType === "application/pdf";
    // The crops the current text links: one the file gives again, byte for byte, keeps its id and
    // its description or formula read, with no AI call (the owner's ruling of 12-11).
    const previousCrops = await this.linkedCrops(input.sourceItemId);
    const conversion = await this.convertWithMonitoring({
      data: isPdf ? new Uint8Array() : await readFile(path),
      sourcePath: path,
      fileName,
      mimeType: original.mimeType,
      profile: "standard",
      ...(previousCrops.length > 0 ? { previousCrops } : {})
    });
    assertConversionHasText(conversion);
    return { markdown: conversion.markdown };
  }

  /**
   * The crops of this source (never another's) that its current text links and whose stored file is
   * still there, each with the description or formula read that text gives it.
   */
  private async linkedCrops(sourceItemId: string): Promise<PreviousCrop[]> {
    const pool = this.requirePool();
    const current = (await createDocumentRepository(pool).listBySourceItem(sourceItemId))[0];
    if (!current) return [];
    const linked = new Set(cropLinkIds(current.canonicalMarkdown));
    if (linked.size === 0) return [];
    const assetsPath = join(this.options.userDataPath, "assets");
    const kinds = new Set<string>(["picture", "table", "formula"]);
    const stored = (await createDocumentAssetRepository(pool).listBySourceItem(sourceItemId))
      .filter(
        (asset) =>
          asset.role === "crop" &&
          linked.has(asset.id) &&
          asset.sourceItemId === sourceItemId &&
          asset.storageBase === "app_internal" &&
          kinds.has(String(asset.metadata.kind)) &&
          existsSync(resolveInside(assetsPath, asset.relativePath))
      )
      .map((asset) => ({
        assetId: asset.id,
        kind: asset.metadata.kind as PreviousCrop["kind"],
        sha256: asset.sha256,
        label: typeof asset.metadata.label === "string" ? asset.metadata.label : null,
        caption: typeof asset.metadata.caption === "string" ? asset.metadata.caption : ""
      }));
    return previousCropsInText(current.canonicalMarkdown, stored);
  }

  /**
   * The source's stored original file (the copy the app keeps, `app_internal`), or null when the
   * source keeps none or the file is gone. "Reconverter do original" converts it again; the
   * structure reading reads its native navigation.
   */
  public async storedOriginalFile(
    sourceItemId: string
  ): Promise<{ path: string; fileName: string; mimeType: string } | null> {
    const original = (
      await createDocumentAssetRepository(this.requirePool()).listBySourceItem(sourceItemId)
    ).find((asset) => asset.role === "original" && asset.storageBase === "app_internal");
    if (!original) return null;
    const path = resolveInside(join(this.options.userDataPath, "assets"), original.relativePath);
    if (!existsSync(path)) return null;
    return {
      path,
      fileName: original.originalFileName.normalize("NFC"),
      mimeType: original.mimeType
    };
  }

  public async createManual(input: ManualIngestionInput): Promise<IngestionResult> {
    if (input.content.trim().length === 0 && isHierarchicalSourceType(input.descriptor.type)) {
      return this.createContainerSource({
        descriptor: input.descriptor,
        duplicatePolicy: input.duplicatePolicy
      });
    }
    const markdown = await this.normalizeWithMonitoring(input.content, {
      sourceTitle: input.descriptor.title,
      origin: "manual_ingestion"
    });
    if (!markdown.trim()) throw new Error("errors.common.validationFailed");
    const conversion: MarkdownConversionResult = {
      status: "converted",
      markdown,
      contentHash: sha256(markdown),
      blocks: createTextBlocks(markdown),
      assets: [],
      engine: "manual",
      engineVersion: "1",
      profile: "standard",
      options: {},
      warnings: [],
      quality: { textCoverage: 1 },
      metadata: {}
    };
    const descriptor = input.descriptor;
    const detection = isHierarchicalSourceType(descriptor.type)
      ? detectMarkdownStructure(markdown, documentKind(descriptor.type))
      : undefined;
    return this.persist({
      descriptor,
      sourceOrigin: "manual",
      duplicatePolicy: input.duplicatePolicy,
      conversion,
      processingPlan: input.processingPlan,
      ...(detection ? { structureDetection: detection } : {})
    });
  }

  public async createContainerSource(input: ContainerSourceInput): Promise<IngestionResult> {
    const pool = this.requirePool();
    const sources = createSourceItemRepository(pool);
    const descriptor = input.descriptor;
    const duplicate = await sources.findDescriptorDuplicate({
      type: descriptor.type,
      title: descriptor.title,
      identifiers: descriptorIdentifiers(descriptor),
      parentSourceItemId:
        "parentSourceItemId" in descriptor ? (descriptor.parentSourceItemId ?? null) : null
    });
    if (duplicate && input.duplicatePolicy === "ignore") return containerResult(duplicate.id, true);

    const values = sourceValues(descriptor, "manual", null);
    // The source row and its bibliographic rows are written together or not at all.
    const sourceItem = await withTransaction(pool, async (transaction) => {
      const written = createSourceItemRepository(transaction);
      const item =
        duplicate && input.duplicatePolicy === "update"
          ? await written.update(duplicate.id, values)
          : await written.create(values);
      if (!item) throw new Error("Source item persistence failed.");
      await this.persistBibliographic(transaction, item.id, descriptor);
      await this.attachDescriptorCover(transaction, item.id, descriptor);
      return item;
    });
    publishObjectKindChanged(
      "source",
      [sourceItem.id],
      duplicate && input.duplicatePolicy === "update" ? "updated" : "created"
    );
    return containerResult(sourceItem.id, Boolean(duplicate));
  }

  public async findDuplicate(input: DuplicateCheckInput): Promise<DuplicateCandidate | null> {
    const sources = createSourceItemRepository(this.requirePool());
    const prepared = input.fileToken ? this.preparedFiles.get(input.fileToken) : undefined;
    const normalized = input.content === undefined ? undefined : normalizeMarkdown(input.content);
    const byContent = await sources.findDuplicate({
      sourceUri: descriptorSourceUri(input.descriptor),
      contentHash: prepared?.conversion.contentHash ?? (normalized ? sha256(normalized) : null)
    });
    const duplicate =
      byContent ??
      (await sources.findDescriptorDuplicate({
        type: input.descriptor.type,
        title: input.descriptor.title,
        identifiers: descriptorIdentifiers(input.descriptor),
        parentSourceItemId:
          "parentSourceItemId" in input.descriptor
            ? (input.descriptor.parentSourceItemId ?? null)
            : null
      }));
    return duplicate ? { id: duplicate.id, title: duplicate.title, type: duplicate.type } : null;
  }

  public async prepareFileMetadata(
    path: string,
    sourceType: SourceItemType,
    onProgress?: FileImportProgressListener
  ) {
    reportFileImportProgress(onProgress, { stage: "inspecting_file", progress: 0.02 });
    const file = await stat(path);
    assertImportSize(file.size, importMaxBytes());
    // NFC at the boundary: macOS hands names decomposed (NFD). `path` stays byte-exact for opening.
    const fileName = basename(path).normalize("NFC");
    const extension = extname(fileName).toLowerCase();
    const isPdf = extension === ".pdf";
    const totalPages = isPdf ? await readPdfPageCount(path).catch(() => undefined) : undefined;
    reportFileImportProgress(onProgress, {
      stage: "inspecting_file",
      progress: 0.06,
      ...(totalPages ? { totalPages } : {})
    });
    const data = isPdf ? new Uint8Array() : await readFile(path);
    const mimeType = detectMimeType(fileName, data);
    reportFileImportProgress(onProgress, {
      stage: "loading_engine",
      progress: 0.08,
      ...(totalPages ? { totalPages } : {})
    });
    const conversion = await this.convertWithMonitoring(
      { data, sourcePath: path, fileName, mimeType, profile: "standard" },
      undefined,
      (progress) =>
        reportFileImportProgress(onProgress, mapConversionProgress(progress, totalPages))
    );
    // Refused before the metadata form, not after the user has filled it in.
    assertConversionHasText(conversion);
    reportFileImportProgress(onProgress, {
      stage: "extracting_metadata",
      progress: 0.9,
      ...(totalPages ? { completedPages: totalPages, totalPages } : {})
    });
    let draft = await extractLocalFileMetadata({
      sourceType,
      data,
      sourcePath: path,
      fileName,
      mimeType,
      conversion
    });
    if (draft.coverData) {
      reportFileImportProgress(onProgress, {
        stage: "storing_cover",
        progress: 0.96,
        ...(totalPages ? { completedPages: totalPages, totalPages } : {})
      });
      const stored = await this.assetStorage.store({
        data: draft.coverData.data,
        originalFileName: draft.coverData.fileName,
        basePath: join(this.options.userDataPath, "assets"),
        storageBase: "app_internal"
      });
      const asset = await createDocumentAssetRepository(this.requirePool()).create({
        originalFileName: draft.coverData.fileName,
        sha256: stored.sha256,
        mimeType: draft.coverData.mimeType,
        sizeBytes: stored.sizeBytes,
        storageBase: stored.storageBase,
        relativePath: stored.relativePath,
        role: "cover",
        metadata: { origin: "embedded_file_metadata" }
      });
      draft = {
        ...draft,
        values: {
          ...draft.values,
          cover: { assetId: asset.id, mimeType: draft.coverData.mimeType }
        },
        provenance: {
          ...draft.provenance,
          cover: { source: "extracted", evidence: "embedded file cover" }
        },
        coverData: undefined
      };
    }
    this.removeExpiredPreparedFiles();
    const fileToken = randomUUID();
    this.preparedFiles.set(fileToken, {
      path,
      fileName,
      mimeType,
      data,
      conversion,
      draft,
      preparedAt: Date.now()
    });
    reportFileImportProgress(onProgress, {
      stage: "completed",
      progress: 1,
      ...(totalPages ? { completedPages: totalPages, totalPages } : {})
    });
    return {
      fileToken,
      fileName,
      mimeType,
      draft,
      preview: {
        text: conversion.markdown.slice(0, defaultImportConfig.previewCharacters),
        truncated: conversion.markdown.length > defaultImportConfig.previewCharacters
      }
    };
  }

  public async importFile(path: string, input: FileImportInput): Promise<IngestionResult> {
    const prepared = await this.prepareFileMetadata(path, input.descriptor.type);
    return this.importPreparedFile(prepared.fileToken, input);
  }

  public async importPreparedFile(
    fileToken: string,
    input: FileImportInput
  ): Promise<IngestionResult> {
    this.removeExpiredPreparedFiles();
    const prepared = this.preparedFiles.get(fileToken);
    if (!prepared) throw new Error("errors.ingestion.fileSelectionExpired");
    const sourceType = input.descriptor.type;
    const detection = isHierarchicalSourceType(sourceType)
      ? await this.preparedStructure({ fileToken, sourceType })
      : undefined;
    const result = await this.persist({
      descriptor: input.descriptor,
      sourceOrigin: "file_upload",
      duplicatePolicy: input.duplicatePolicy,
      metadata: { originalFileName: prepared.fileName, mimeType: prepared.mimeType },
      conversion: prepared.conversion,
      originalAsset: {
        sourcePath: prepared.path,
        fileName: prepared.fileName,
        mimeType: prepared.mimeType
      },
      processingPlan: input.processingPlan,
      ...(detection ? { structureDetection: detection } : {})
    });
    this.preparedFiles.delete(fileToken);
    return result;
  }

  public async previewPreparedFileStructure(input: FileStructurePreviewInput) {
    const detection = await this.preparedStructure(input);
    const prepared = this.preparedFiles.get(input.fileToken);
    if (!prepared) throw new Error("errors.ingestion.fileSelectionExpired");
    return {
      rootMarkdown: prepared.conversion.markdown,
      divisions: detection.divisions,
      boundaries: structureBoundaries(prepared.conversion.markdown, detection.divisions)
    };
  }

  /**
   * Whether a quick add of this prepared file stops at the structure review (`chapter-review.ts`):
   * the kind the review opens on and how many sources it would make, or null when the file is
   * imported at once as one document. A short text is answered without asking the detector.
   */
  public async preparedChapterReview(
    fileToken: string
  ): Promise<{ sourceType: ChapterReviewType; units: number } | null> {
    this.removeExpiredPreparedFiles();
    const prepared = this.preparedFiles.get(fileToken);
    if (!prepared) throw new Error("errors.ingestion.fileSelectionExpired");
    if (!longEnoughForChapterReview(prepared.conversion.markdown.length)) return null;
    const sourceType = chapterReviewType({
      mimeType: prepared.mimeType,
      values: prepared.draft.values
    });
    const detection = await this.preparedStructure({ fileToken, sourceType });
    const units = chapterReviewUnits(detection.divisions);
    return enoughUnitsForChapterReview(units) ? { sourceType, units } : null;
  }

  /**
   * What the structure reading reads of a file being previewed: its conversion (Markdown and
   * blocks), the detection the preview showed (cached with it), the file and the title and
   * language its metadata form started from.
   */
  public async preparedStructureSource(input: FileStructurePreviewInput): Promise<{
    markdown: string;
    blocks: MarkdownConversionResult["blocks"];
    detection: StructureDetectionResult;
    file: { path: string; fileName: string; mimeType: string; data: Uint8Array };
    title: string | null;
    language: string | null;
  }> {
    const detection = await this.preparedStructure(input);
    const prepared = this.preparedFiles.get(input.fileToken);
    if (!prepared) throw new Error("errors.ingestion.fileSelectionExpired");
    const { title, language } = prepared.draft.values;
    return {
      markdown: prepared.conversion.markdown,
      blocks: prepared.conversion.blocks,
      detection,
      file: {
        path: prepared.path,
        fileName: prepared.fileName,
        mimeType: prepared.mimeType,
        data: prepared.data
      },
      // A title that is only the file name says nothing of the document: the sheet names none.
      title:
        typeof title === "string" &&
        title.trim() &&
        !titleIsFileName(prepared.draft.provenance.title)
          ? title
          : null,
      language: typeof language === "string" && language.trim() ? language : null
    };
  }

  private async preparedStructure(
    input: FileStructurePreviewInput
  ): Promise<StructureDetectionResult> {
    this.removeExpiredPreparedFiles();
    const prepared = this.preparedFiles.get(input.fileToken);
    if (!prepared) throw new Error("errors.ingestion.fileSelectionExpired");
    prepared.structures ??= new Map();
    const cached = prepared.structures.get(input.sourceType);
    if (cached) return cached;
    const detection = detectDocumentStructure({
      data: prepared.data,
      sourcePath: prepared.path,
      fileName: prepared.fileName,
      mimeType: prepared.mimeType,
      conversion: prepared.conversion,
      documentKind:
        input.sourceType === "Book"
          ? "book"
          : input.sourceType === "PeriodicalIssue"
            ? "periodical"
            : "paper"
    });
    prepared.structures.set(input.sourceType, detection);
    try {
      return await detection;
    } catch (error) {
      prepared.structures.delete(input.sourceType);
      throw error;
    }
  }

  /**
   * The first capture source that yields text wins: Markdown the client already extracted, the page
   * HTML through Defuddle, then the visible text. A capture that yields none is refused; an empty
   * document would fail every later processing stage.
   */
  private async convertWebCapture(input: CaptureWebPageRequest): Promise<MarkdownConversionResult> {
    const candidates: Array<() => Promise<MarkdownConversionResult>> = [];
    if (input.markdown) {
      const markdown = input.markdown;
      candidates.push(async () => markdownResult(markdown, "chrome-defuddle"));
    }
    if (input.html) {
      const html = input.html;
      candidates.push(() =>
        this.convertWithMonitoring({
          data: new TextEncoder().encode(html),
          fileName: "capture.html",
          mimeType: "text/html",
          sourceUrl: input.url,
          profile: "standard"
        })
      );
    }
    if (input.textContent) {
      const text = input.textContent;
      candidates.push(async () => markdownResult(text, "chrome-text"));
    }
    for (const convert of candidates) {
      const conversion = await convert();
      if (conversion.markdown.trim()) return conversion;
    }
    throw new Error("errors.conversion.emptyResult");
  }

  /**
   * The plan of a capture (CHX-1): searchable processing (chunks and embeddings, never a writing or
   * any other generative stage) whatever mode the person saved for imports, because nobody saw the
   * capture start. With no LOCAL embedding model ready to run now the capture is stored only and
   * says so (`stored_only`): a searchable plan would end with no vectors, wait for a download or send
   * a page nobody chose to share to a remote provider.
   */
  private async capturePlan(
    options: CaptureOptions
  ): Promise<{ plan: ProcessingPlanRequest; notices: CaptureNotice[] }> {
    if (options.processing === "import_only") return { plan: importOnlyPlan(), notices: [] };
    return (await this.captureEmbeddingReady())
      ? { plan: searchablePlan(), notices: [] }
      : { plan: importOnlyPlan(), notices: ["stored_only"] };
  }

  private async captureEmbeddingReady(): Promise<boolean> {
    try {
      // The application hands in the AI service's answer (`AiService.localEmbeddingReady`), which
      // also seeds the routes of a library that has none yet.
      if (this.options.captureEmbeddingReady) return await this.options.captureEmbeddingReady();
      // Without it: the route the embedding stage resolves (its class route, then the task route),
      // returned only when its local model is installed and ready or its provider is configured;
      // only a local one counts.
      const route = await createAiConfigRepository(this.requirePool()).getDefaultTask(
        "embedding",
        undefined,
        aiRouteKeys("embedding", { workloadClass: "embed" })
      );
      return Boolean(route && (route.localModelId || route.provider.startsWith("local-")));
    } catch {
      return false;
    }
  }

  /**
   * Stores a captured web page. Its identity is its address (normalised: `normalizeCaptureUrl`) or
   * its content, never its title: a page already in the Library (same address or same text) is not
   * stored again and the result says `duplicate` with the existing ids. The address as captured is
   * kept in the source's metadata (`captureUrl`) when normalising changed it.
   */
  public async captureWebPage(
    input: CaptureWebPageRequest,
    options: CaptureOptions = {}
  ): Promise<CaptureResult> {
    const converted = await this.convertWebCapture(input);
    const address = normalizeCaptureUrl(input.url);
    const descriptor = descriptorDraftFromWebMetadata({
      title: input.title,
      url: address,
      metadata: { ...input.metadata, ...converted.metadata }
    });
    const conversion = await this.withCapturedPictures(input, converted, descriptor);
    const { plan, notices } = await this.capturePlan(options);
    const result = await this.persist({
      descriptor: descriptorFromDraft(descriptor, readMetadataLanguage(input.metadata)),
      sourceOrigin: "web_capture",
      duplicatePolicy: "ignore",
      duplicateMatch: "identity",
      metadata: {
        ...input.metadata,
        capturedAt: input.capturedAt,
        captureRequestId: input.requestId,
        captureNotices: notices,
        ...(address === input.url ? {} : { captureUrl: input.url }),
        descriptor: { ...descriptor.values, provenance: descriptor.provenance }
      },
      conversion,
      processingPlan: plan
    });
    return this.captureResult(result, notices);
  }

  /**
   * A picture of a page about to be captured (F7): read by the browser extension from the page's
   * own site with the browser's session and held until the page arrives (`captureWebPage`).
   */
  public captureWebPagePicture(input: CaptureWebPagePictureRequest): { held: boolean } {
    const held = this.capturedPictures.hold({
      requestId: input.requestId,
      pageUrl: input.pageUrl,
      url: input.url,
      aliases: input.aliases,
      bytes: new Uint8Array(Buffer.from(input.dataBase64, "base64"))
    });
    return { held: held.held };
  }

  /**
   * A captured page's pictures kept as crops (the web image keeper): the ones the browser sent with
   * it, then the public ones fetched without cookies; none described (a capture runs no generative
   * AI). A page already in the Library fetches nothing: its capture is a duplicate.
   */
  private async withCapturedPictures(
    input: CaptureWebPageRequest,
    conversion: MarkdownConversionResult,
    descriptor: ReturnType<typeof descriptorDraftFromWebMetadata>
  ): Promise<MarkdownConversionResult> {
    const supplied = this.capturedPictures.take(input.requestId, input.url);
    try {
      const existing = await createSourceItemRepository(this.requirePool()).findDuplicate({
        sourceUri: descriptorSourceUri(descriptorFromDraft(descriptor, undefined)),
        contentHash: conversion.contentHash
      });
      if (existing) return conversion;
      const pictures = await this.webImages.keep(conversion.markdown, input.url, {
        supplied,
        describe: false
      });
      if (pictures.kept === 0) return conversion;
      return {
        ...conversion,
        markdown: pictures.markdown,
        contentHash: sha256(pictures.markdown),
        blocks: createTextBlocks(pictures.markdown)
      };
    } catch {
      // The pictures are an addition: the page is captured without them.
      return conversion;
    }
  }

  /**
   * Stores a selection as its own source: its address is the page's (normalised) with the request id
   * (`#selection=<id>`), so two selections of one page, or a page and a selection of it, are distinct
   * sources; the same selected text again is a duplicate by content. A normalised address holds at
   * most one `#` (a kept hash route), so the marker after the last `#` never makes a selection's
   * identity equal a page's.
   */
  public async captureSelection(
    input: CaptureSelectionRequest,
    options: CaptureOptions = {}
  ): Promise<CaptureResult> {
    const address = normalizeCaptureUrl(input.url);
    const markdown = [
      `# ${input.title}`,
      `> ${input.selection.replace(/\n/g, "\n> ")}`,
      input.surroundingText ? `## Context\n\n${input.surroundingText}` : "",
      `[Source](${input.url})`
    ]
      .filter(Boolean)
      .join("\n\n");
    const { plan, notices } = await this.capturePlan(options);
    const result = await this.persist({
      descriptor: SourceDescriptorSchema.parse({
        type: "WebArticle",
        title: input.title,
        url: address,
        language: readMetadataLanguage(input.metadata),
        creators: [],
        tags: [],
        provenance: { title: { source: "extracted", evidence: "selection capture" } }
      }),
      sourceOrigin: "web_capture",
      sourceUriOverride: `${address}#selection=${input.requestId}`,
      duplicatePolicy: "ignore",
      duplicateMatch: "identity",
      metadata: {
        ...input.metadata,
        capturedAt: input.capturedAt,
        selectionCapture: true,
        captureNotices: notices,
        ...(address === input.url ? {} : { captureUrl: input.url })
      },
      conversion: markdownResult(markdown, "chrome-selection"),
      processingPlan: plan
    });
    return this.captureResult(result, notices);
  }

  /**
   * Stores a YouTube video. Its identity is its video id alone (never its address, title or text):
   * a video already in the Library (captured or imported, from any of its addresses) is not read or
   * stored again. A video whose details cannot be read is still stored as a stub (what the page gave,
   * its id and address) with notices that say so; capturing it again reads it again and, when that
   * now succeeds, completes that same source, unless the person has edited it or it is being
   * processed (`completableStub`).
   */
  public async captureYouTube(
    input: CaptureYouTubeVideoRequest,
    options: CaptureOptions = {}
  ): Promise<CaptureResult> {
    const pool = this.requirePool();
    const existing = await createSourceItemRepository(pool).findVideoDuplicate(input.videoId);
    // Checked again under the source's row lock before anything is written (completeVideoStub).
    if (existing && !(await completableStub(pool, existing)))
      return this.captureResult(await this.duplicateResult(existing), []);
    const notices: CaptureNotice[] = [];
    let captured: Awaited<ReturnType<YouTubeService["capture"]>>;
    try {
      captured = await this.youtube.capture(input.videoId, input.title, input.transcript?.segments);
    } catch {
      if (existing) return this.captureResult(await this.duplicateResult(existing), []);
      notices.push("metadata_unavailable");
      captured = videoStub(input);
    }
    if (!captured.transcriptAvailable) notices.push("no_transcript");
    const descriptor = descriptorDraftFromVideoMetadata({
      title: captured.title,
      url: input.url,
      metadata: {
        ...input.visibleMetadata,
        ...captured.metadata,
        videoId: input.videoId,
        platform: "youtube"
      }
    });
    const { plan, notices: planNotices } = await this.capturePlan(options);
    const captureNotices = [...new Set([...planNotices, ...notices])];
    const sourceDescriptor = descriptorFromDraft(descriptor, captured.language);
    const conversion = markdownResult(captured.markdown, "youtubei.js");
    const values = {
      descriptor: sourceDescriptor,
      metadata: {
        ...input.visibleMetadata,
        ...captured.metadata,
        videoId: input.videoId,
        platform: "youtube",
        capturedAt: input.capturedAt,
        captureRequestId: input.requestId,
        captureNotices,
        // What a stub was stored with: it is completed later only while it still holds exactly this.
        ...(notices.includes("metadata_unavailable")
          ? {
              captureStub: {
                contentHash: conversion.contentHash,
                title: sanitizeStoredValue(sourceDescriptor.title).normalize("NFC")
              }
            }
          : {}),
        descriptor: { ...descriptor.values, provenance: descriptor.provenance }
      },
      conversion,
      processingPlan: plan
    };
    if (existing) return this.captureResult(await this.completeVideoStub(existing, values), []);
    const result = await this.persist({
      ...values,
      sourceOrigin: "youtube",
      duplicatePolicy: "ignore",
      // Looked up by its video id above; a stub's text or a shared address never matches it.
      duplicateMatch: "resolved"
    });
    return this.captureResult(result, captureNotices);
  }

  /**
   * Completes a video stored as a stub now that its details could be read: the same source and
   * document get the video's text, title and details (not an editorial revision: nobody edited it)
   * and are processed again with the capture's plan. The source's row is locked and the stub
   * checked again first (`completableStub`): a stub the person edited meanwhile, one being
   * processed, or one another capture just completed is left as it is, and the result is the
   * stored duplicate.
   */
  private async completeVideoStub(
    stub: SourceItemRecord,
    input: {
      descriptor: SourceDescriptor;
      metadata: Record<string, unknown>;
      conversion: MarkdownConversionResult;
      processingPlan: ProcessingPlanRequest;
    }
  ): Promise<IngestionResult> {
    assertConversionHasText(input.conversion);
    const pool = this.requirePool();
    const sanitized = sanitizeStoredValue(input.descriptor);
    const descriptor = {
      ...sanitized,
      title: sanitized.title.normalize("NFC")
    } as typeof sanitized;
    const metadata = sanitizeStoredValue(input.metadata);
    const document = await withTransaction(pool, async (transaction) => {
      await transaction.query("select id from source_items where id = $1 for update", [stub.id]);
      const sources = createSourceItemRepository(transaction);
      const documents = createDocumentRepository(transaction);
      const locked = await sources.findById(stub.id);
      if (!locked || !(await completableStub(transaction, locked))) return null;
      // A completed video is no stub any more: its stub snapshot goes.
      const kept = Object.fromEntries(
        Object.entries(locked.metadata).filter(([key]) => key !== "captureStub")
      );
      await sources.update(stub.id, {
        title: descriptor.title,
        subtitle: descriptor.subtitle ?? null,
        language: descriptor.language,
        contentHash: input.conversion.contentHash,
        metadata: { ...kept, ...metadata, descriptor }
      });
      const current = (await documents.listBySourceItem(stub.id))[0];
      const values = {
        title: descriptor.title,
        canonicalMarkdown: input.conversion.markdown,
        contentHash: input.conversion.contentHash,
        language: descriptor.language
      };
      const written = current
        ? await documents.update(current.id, {
            ...values,
            metadata: { ...current.metadata, ...conversionMetadata(input.conversion) }
          })
        : await documents.create({
            ...values,
            sourceItemId: stub.id,
            metadata: conversionMetadata(input.conversion)
          });
      if (!written) throw new Error("Document persistence failed.");
      return written;
    });
    if (!document) return this.duplicateResult(stub);
    publishObjectKindChanged("source", [stub.id], "updated");
    const queued = await this.hierarchical.process({
      plan: { ...input.processingPlan, targetSourceItemIds: [stub.id], scope: "source_only" },
      runKind: "reingestion",
      trigger: "integration"
    });
    const first = queued.queued[0];
    if (!first) throw new Error("ingestion_queue_failed");
    return {
      sourceItemId: stub.id,
      documentId: document.id,
      ingestionRunId: first.ingestionRunId,
      jobId: first.jobId,
      batchId: queued.batchId,
      structureId: null,
      requiresStructureReview: false,
      duplicate: true
    };
  }

  /**
   * A capture's result. A duplicate stored nothing new, so its notices are the stored source's:
   * what its capture recorded (its details or transcript could not be read) and, while no run of it
   * holds the embedding stage, that it is stored only.
   */
  private async captureResult(
    result: IngestionResult,
    notices: CaptureNotice[]
  ): Promise<CaptureResult> {
    if (!result.duplicate) return { ...result, notices: [...new Set(notices)] };
    const pool = this.requirePool();
    const source = await createSourceItemRepository(pool).findById(result.sourceItemId);
    const runs = await createIngestionRunRepository(pool).listBySourceItem(result.sourceItemId);
    const searchable = runs.some(
      (run) => Array.isArray(run.effectiveStages) && run.effectiveStages.includes("embedding")
    );
    const stored = (source ? storedCaptureNotices(source) : []).filter(
      (notice) => notice !== "stored_only"
    );
    return { ...result, notices: searchable ? stored : ["stored_only", ...stored] };
  }

  /**
   * Stores a note the person sends from Obsidian, store-only as before. Its identity is its vault
   * path or its content: two notes with one file name in two folders are two sources.
   */
  public async importObsidianNote(input: ImportObsidianNoteRequest): Promise<IngestionResult> {
    return this.persist({
      descriptor: SourceDescriptorSchema.parse({
        type: "PersonalNote",
        title: input.title ?? basename(input.relativePath, extname(input.relativePath)),
        language: "und",
        creators: [],
        tags: [],
        provenance: {}
      }),
      sourceOrigin: "obsidian",
      sourceUriOverride: `obsidian://${input.relativePath}`,
      duplicatePolicy: "ignore",
      duplicateMatch: "identity",
      metadata: { obsidianRelativePath: input.relativePath, obsidianMtimeMs: input.mtimeMs },
      conversion: markdownResult(input.markdown, "obsidian"),
      processingPlan: importOnlyPlan()
    });
  }

  public async lookupSources(query: string, sourceTypes: SourceItemType[] = []) {
    return (
      await createSourceItemRepository(this.requirePool()).lookup(query, 10, sourceTypes)
    ).map((source) => ({
      id: source.id,
      title: source.title,
      type: source.type
    }));
  }

  private async persist(input: {
    descriptor: SourceDescriptor;
    sourceOrigin: string;
    sourceUriOverride?: string | null;
    duplicatePolicy: DuplicatePolicy;
    /**
     * What makes a duplicate: by default the address or content, then the descriptor (type and
     * title, or an identifier). `identity` uses the address or content alone: a capture's title
     * (a page's `<title>`, a video's name, a note's file name) never identifies it. `resolved`: the
     * caller already looked the source up by its own identity (a video by its id) and found none.
     */
    duplicateMatch?: "descriptor" | "identity" | "resolved";
    metadata?: Record<string, unknown>;
    conversion: MarkdownConversionResult;
    originalAsset?: { data?: Uint8Array; sourcePath?: string; fileName: string; mimeType: string };
    processingPlan: ProcessingPlanRequest;
    structureDetection?: Awaited<ReturnType<typeof detectDocumentStructure>>;
  }): Promise<IngestionResult> {
    // The one place every source is stored: a source without text would fail every later stage.
    assertConversionHasText(input.conversion);
    const pool = this.requirePool();
    const sources = createSourceItemRepository(pool);
    // Descriptor text can come from a document's own metadata; U+0000 must not reach any query.
    const sanitized = sanitizeStoredValue(input.descriptor);
    // A title is stored NFC whatever its origin (file name, pasted text, document metadata).
    const descriptor = {
      ...sanitized,
      title: sanitized.title.normalize("NFC")
    } as typeof sanitized;
    if ("parentSourceItemId" in descriptor && descriptor.parentSourceItemId) {
      const parent = await createSourceItemRepository(this.requirePool()).findById(
        descriptor.parentSourceItemId
      );
      const expected =
        descriptor.type === "BookChapter"
          ? "Book"
          : descriptor.type === "DocumentSection"
            ? "AcademicPaper"
            : "PeriodicalIssue";
      if (!parent || parent.type !== expected) throw new Error("errors.common.validationFailed");
    }
    const sourceUri = input.sourceUriOverride ?? descriptorSourceUri(descriptor);
    const duplicate =
      input.duplicateMatch === "resolved"
        ? null
        : ((await sources.findDuplicate({
            sourceUri,
            contentHash: input.conversion.contentHash
          })) ??
          (input.duplicateMatch === "identity"
            ? null
            : await sources.findDescriptorDuplicate({
                type: descriptor.type,
                title: descriptor.title,
                identifiers: descriptorIdentifiers(descriptor),
                parentSourceItemId:
                  "parentSourceItemId" in descriptor
                    ? (descriptor.parentSourceItemId ?? null)
                    : null
              })));
    if (duplicate && input.duplicatePolicy === "ignore") return this.duplicateResult(duplicate);

    const updating = Boolean(duplicate && input.duplicatePolicy === "update");
    // Slow file copies happen before the transaction; the files this import created are removed
    // again when the rows cannot be committed, so a failed import leaves nothing behind.
    const staged = await this.stageAssetFiles(input);
    let persisted: PersistedRows;
    try {
      persisted = await withTransaction(pool, (transaction) =>
        this.persistRows(
          transaction,
          {
            descriptor,
            sourceOrigin: input.sourceOrigin,
            sourceUri,
            conversion: input.conversion,
            duplicate,
            updating,
            ...(input.metadata ? { metadata: input.metadata } : {}),
            ...(input.structureDetection ? { structureDetection: input.structureDetection } : {})
          },
          staged
        )
      );
    } catch (error) {
      await this.discardStagedFiles(staged);
      throw error;
    }
    const { sourceItem, document, structure, edited: editedDuplicate } = persisted;
    publishObjectKindChanged("source", [sourceItem.id], updating ? "updated" : "created");
    // A new PDF without a title of its own: its first page read before its processing is queued,
    // so every later request of this source names the title it prints (`first-page-metadata.ts`).
    if (!duplicate)
      await this.readFirstPageMetadata({
        sourceItemId: sourceItem.id,
        descriptor,
        sourceOrigin: input.sourceOrigin,
        file: input.originalAsset ?? null,
        conversion: input.conversion,
        plan: input.processingPlan
      });

    if (structure) {
      return {
        sourceItemId: sourceItem.id,
        documentId: document.id,
        ingestionRunId: null,
        jobId: null,
        batchId: null,
        structureId: structure.id,
        requiresStructureReview: true,
        duplicate: Boolean(duplicate)
      };
    }
    const queued = await this.hierarchical.process({
      plan: { ...input.processingPlan, targetSourceItemIds: [sourceItem.id], scope: "source_only" },
      runKind: editedDuplicate ? "reingestion" : "initial",
      trigger:
        input.sourceOrigin === "manual" || input.sourceOrigin === "file_upload"
          ? "interactive_import"
          : "integration"
    });
    const first = queued.queued[0];
    if (!first) throw new Error("ingestion_queue_failed");
    return {
      sourceItemId: sourceItem.id,
      documentId: document.id,
      ingestionRunId: first.ingestionRunId,
      jobId: first.jobId,
      batchId: queued.batchId,
      structureId: null,
      requiresStructureReview: false,
      duplicate: Boolean(duplicate)
    };
  }

  /**
   * The first page of a new PDF source read for its title, authors and year, when its title is
   * still the file name, its plan may use AI and a writer is routed: one call, bounded by
   * `firstPageMetadataLimits.deadlineMs`, saved through the source edit path (the Source panel
   * hears it as an update). Whatever fails leaves the file name: it never fails or holds the import.
   */
  private async readFirstPageMetadata(input: {
    sourceItemId: string;
    descriptor: SourceDescriptor;
    sourceOrigin: string;
    file: { fileName: string; mimeType: string } | null;
    conversion: MarkdownConversionResult;
    plan: ProcessingPlanRequest;
  }): Promise<void> {
    try {
      const ai = this.options.firstPageMetadata?.getAi();
      if (
        !ai ||
        firstPageEligibility({
          sourceOrigin: input.sourceOrigin,
          fileName: input.file?.fileName ?? null,
          mimeType: input.file?.mimeType ?? null,
          descriptor: input.descriptor,
          plan: input.plan
        }) !== null
      )
        return;
      if (!(await ai.taskRouteModel("structured-output", firstPageRouteContext))) return;
      const page = firstPageText(input.conversion.markdown, input.conversion.blocks);
      if (!page) return;
      const outcome = await readFirstPage(ai, page, {
        sourceItemId: input.sourceItemId,
        signal: AbortSignal.timeout(firstPageMetadataLimits.deadlineMs)
      });
      if (!outcome.ok) return;
      const source = await createSourceItemRepository(this.requirePool()).findById(
        input.sourceItemId
      );
      const stored = SourceDescriptorSchema.safeParse(source?.metadata.descriptor);
      if (!source || !stored.success) return;
      const descriptor = withFirstPageReading(stored.data, outcome.reading);
      if (!descriptor) return;
      await this.editSource({
        sourceItemId: source.id,
        expectedUpdatedAt: source.updatedAt.toISOString(),
        descriptor
      });
    } catch {
      // A refused save (the person renamed it first, or processing began) keeps what is there.
    }
  }

  /** The result for a source already in the Library: its own ids, nothing stored or queued. */
  private async duplicateResult(duplicate: SourceItemRecord): Promise<IngestionResult> {
    const pool = this.requirePool();
    const existingDocuments = await createDocumentRepository(pool).listBySourceItem(duplicate.id);
    const existingRuns = await createIngestionRunRepository(pool).listBySourceItem(duplicate.id);
    const document = existingDocuments[0];
    const run = existingRuns[0];
    if (!document) return containerResult(duplicate.id, true);
    const structureResult = await pool.query<{ id: string; status: string }>(
      `select id, status::text from document_structures where root_source_item_id = $1 order by revision desc limit 1`,
      [duplicate.id]
    );
    const existingStructure = structureResult.rows[0];
    return {
      sourceItemId: duplicate.id,
      documentId: document.id,
      ingestionRunId: run?.id ?? null,
      jobId: run?.jobId ?? null,
      batchId: run?.batchId ?? null,
      structureId: existingStructure?.id ?? null,
      requiresStructureReview:
        existingStructure?.status === "draft" || existingStructure?.status === "in_review",
      duplicate: true
    };
  }

  /**
   * Every database write of one source import, on the caller's transaction: source item (or its
   * editorial revision), document, bibliographic rows, cover, asset rows and the structure draft.
   * Queueing the processing plan is a separate step after the commit.
   */
  private async persistRows(
    transaction: PgClient,
    input: {
      descriptor: SourceDescriptor;
      sourceOrigin: string;
      metadata?: Record<string, unknown>;
      conversion: MarkdownConversionResult;
      structureDetection?: Awaited<ReturnType<typeof detectDocumentStructure>>;
      sourceUri: string | null;
      duplicate: SourceItemRecord | null;
      updating: boolean;
    },
    staged: StagedAssetFiles
  ): Promise<PersistedRows> {
    const { descriptor, duplicate } = input;
    const sources = createSourceItemRepository(transaction);
    const documents = createDocumentRepository(transaction);
    const previousDocument =
      duplicate && input.updating ? (await documents.listBySourceItem(duplicate.id))[0] : undefined;
    const edited =
      duplicate && input.updating
        ? await this.editSource(
            {
              sourceItemId: duplicate.id,
              expectedUpdatedAt: duplicate.updatedAt.toISOString(),
              descriptor,
              content: {
                documentId: previousDocument?.id ?? null,
                markdown: input.conversion.markdown
              }
            },
            transaction
          )
        : null;
    let sourceItem = edited
      ? await sources.findById(edited.sourceItemId)
      : await sources.create({
          ...sourceValues(
            descriptor,
            input.sourceOrigin,
            input.conversion.contentHash,
            input.metadata
          ),
          sourceUri: input.sourceUri
        });
    sourceItem ??= duplicate;
    if (!sourceItem) throw new Error("Source item persistence failed.");

    const existingDocuments =
      duplicate && input.updating ? await documents.listBySourceItem(sourceItem.id) : [];
    const document = existingDocuments[0]
      ? await documents.update(existingDocuments[0].id, {
          title: descriptor.title,
          canonicalMarkdown: input.conversion.markdown,
          contentHash: input.conversion.contentHash,
          language: descriptor.language,
          metadata: { ...existingDocuments[0].metadata, ...conversionMetadata(input.conversion) }
        })
      : await documents.create({
          sourceItemId: sourceItem.id,
          title: descriptor.title,
          canonicalMarkdown: input.conversion.markdown,
          contentHash: input.conversion.contentHash,
          language: descriptor.language,
          metadata: conversionMetadata(input.conversion)
        });
    if (!document) throw new Error("Document persistence failed.");

    await this.persistBibliographic(transaction, sourceItem.id, descriptor);
    await this.attachDescriptorCover(transaction, sourceItem.id, descriptor, document.id);
    await this.recordAssetRows(transaction, sourceItem.id, document.id, staged);
    // The crops the conversion kept belong to the source whose text links them.
    await createDocumentAssetRepository(transaction).linkCrops(
      sourceItem.id,
      document.id,
      cropLinkIds(input.conversion.markdown)
    );
    const structure = input.structureDetection
      ? await this.hierarchical.createStructureDraft(
          sourceItem.id,
          document.id,
          input.structureDetection,
          transaction,
          {
            markdown: input.conversion.markdown,
            contentHash: input.conversion.contentHash,
            blocks: input.conversion.blocks
          }
        )
      : null;
    return { sourceItem, document, structure, edited: Boolean(edited) };
  }

  private async persistBibliographic(
    db: Queryable,
    sourceItemId: string,
    descriptor: SourceDescriptor
  ): Promise<void> {
    if (
      !["Book", "BookChapter", "PeriodicalIssue", "AcademicPaper", "StandaloneArticle"].includes(
        descriptor.type
      )
    ) {
      return;
    }
    const repository = createBibliographicRepository(db);
    if (
      (descriptor.type === "BookChapter" || descriptor.type === "StandaloneArticle") &&
      descriptor.parentSourceItemId
    ) {
      const parent = await db.query<{ workId: string; instanceId: string | null }>(
        `select work_id as "workId", instance_id as "instanceId"
         from source_item_bibliographic_links where source_item_id = $1 limit 1`,
        [descriptor.parentSourceItemId]
      );
      const link = parent.rows[0];
      if (link) {
        await repository.linkSource({
          sourceItemId,
          workId: link.workId,
          instanceId: link.instanceId,
          relationType: descriptor.type === "BookChapter" ? "chapter_of" : "article_in",
          ...(descriptor.pages ? { pages: formatPageRange(descriptor.pages) } : {})
        });
        return;
      }
    }

    const identifiers = descriptorIdentifierMap(descriptor);
    const existing = await db.query<{ workId: string; instanceId: string | null }>(
      `select work_id as "workId", instance_id as "instanceId"
       from source_item_bibliographic_links where source_item_id = $1 limit 1`,
      [sourceItemId]
    );
    const existingLink = existing.rows[0];
    if (existingLink) {
      await db.query(
        `update bibliographic_works set type = $2, title = $3, subtitle = $4, language = $5,
           creators = $6::jsonb, identifiers = $7::jsonb,
           metadata = metadata || $8::jsonb, updated_at = now() where id = $1`,
        [
          existingLink.workId,
          bibliographicWorkType(descriptor.type),
          descriptor.type === "PeriodicalIssue" ? descriptor.publicationTitle : descriptor.title,
          descriptor.subtitle ?? null,
          descriptor.language,
          JSON.stringify(descriptor.creators),
          identifiers,
          { sourceDescriptorType: descriptor.type }
        ]
      );
      if (existingLink.instanceId) {
        await this.updateBibliographicInstance(db, existingLink.instanceId, descriptor);
      }
      return;
    }
    const work = await repository.createWork({
      type: bibliographicWorkType(descriptor.type),
      title: descriptor.type === "PeriodicalIssue" ? descriptor.publicationTitle : descriptor.title,
      subtitle: descriptor.subtitle ?? null,
      language: descriptor.language,
      creators: descriptor.creators,
      identifiers,
      metadata: { sourceDescriptorType: descriptor.type }
    });
    const instanceId =
      descriptor.type === "Book"
        ? await repository.createInstance({
            workId: work.id,
            type: "book_edition",
            creators: descriptor.creators,
            ...(descriptor.edition ? { edition: descriptor.edition } : {}),
            ...(descriptor.volume ? { volume: descriptor.volume } : {}),
            ...(descriptor.publicationDate ? { publicationDate: descriptor.publicationDate } : {}),
            ...(descriptor.publisher ? { publisher: descriptor.publisher } : {}),
            ...((descriptor.isbn13 ?? descriptor.isbn10)
              ? { isbn: (descriptor.isbn13 ?? descriptor.isbn10)! }
              : {}),
            ...(descriptor.pageCount ? { pageCount: descriptor.pageCount } : {}),
            ...(descriptor.series ? { series: descriptor.series } : {})
          })
        : descriptor.type === "PeriodicalIssue"
          ? await repository.createInstance({
              workId: work.id,
              type: "periodical_issue",
              creators: descriptor.creators,
              ...(descriptor.volume ? { volume: descriptor.volume } : {}),
              ...(descriptor.issue ? { issue: descriptor.issue } : {}),
              ...(descriptor.publicationDate
                ? { publicationDate: descriptor.publicationDate }
                : {}),
              ...(descriptor.publisher ? { publisher: descriptor.publisher } : {}),
              ...(descriptor.issn ? { issn: descriptor.issn } : {}),
              ...(descriptor.pageCount ? { pageCount: descriptor.pageCount } : {})
            })
          : descriptor.type === "AcademicPaper" || descriptor.type === "StandaloneArticle"
            ? await repository.createInstance({
                workId: work.id,
                type: "article",
                creators: descriptor.creators,
                ...(descriptor.publicationDate
                  ? { publicationDate: descriptor.publicationDate }
                  : {}),
                ...(descriptor.doi ? { doi: descriptor.doi } : {})
              })
            : null;
    await repository.linkSource({
      sourceItemId,
      workId: work.id,
      instanceId,
      ...("pages" in descriptor && descriptor.pages
        ? { pages: formatPageRange(descriptor.pages) }
        : {})
    });
  }

  private async updateBibliographicInstance(
    db: Queryable,
    instanceId: string,
    descriptor: SourceDescriptor
  ): Promise<void> {
    if (
      descriptor.type !== "Book" &&
      descriptor.type !== "PeriodicalIssue" &&
      descriptor.type !== "AcademicPaper" &&
      descriptor.type !== "StandaloneArticle"
    )
      return;
    await db.query(
      `update bibliographic_instances set type = $2, edition = $3, volume = $4, issue = $5,
         publication_date = $6, publisher = $7, isbn = $8, issn = $9, doi = $10,
         creators = $11::jsonb, page_count = $12, series = $13, updated_at = now() where id = $1`,
      [
        instanceId,
        descriptor.type === "Book"
          ? "book_edition"
          : descriptor.type === "PeriodicalIssue"
            ? "periodical_issue"
            : "article",
        descriptor.type === "Book" ? (descriptor.edition ?? null) : null,
        "volume" in descriptor ? (descriptor.volume ?? null) : null,
        "issue" in descriptor ? (descriptor.issue ?? null) : null,
        descriptor.publicationDate ?? null,
        "publisher" in descriptor ? (descriptor.publisher ?? null) : null,
        descriptor.type === "Book" ? (descriptor.isbn13 ?? descriptor.isbn10 ?? null) : null,
        descriptor.type === "PeriodicalIssue" ? (descriptor.issn ?? null) : null,
        descriptor.type === "AcademicPaper" || descriptor.type === "StandaloneArticle"
          ? (descriptor.doi ?? null)
          : null,
        JSON.stringify(descriptor.creators),
        "pageCount" in descriptor ? (descriptor.pageCount ?? null) : null,
        descriptor.type === "Book" ? (descriptor.series ?? null) : null
      ]
    );
  }

  private async attachDescriptorCover(
    db: Queryable,
    sourceItemId: string,
    descriptor: SourceDescriptor,
    documentId?: string
  ): Promise<void> {
    const assetId = descriptor.cover?.assetId;
    if (!assetId) return;
    await createDocumentAssetRepository(db).update(assetId, {
      sourceItemId,
      ...(documentId ? { documentId } : {}),
      role: "cover"
    });
  }

  /** Copies the original file (and the optional upload copy) and the Docling JSON into the stores. */
  private async stageAssetFiles(input: {
    originalAsset?: { data?: Uint8Array; sourcePath?: string; fileName: string; mimeType: string };
    conversion: MarkdownConversionResult;
  }): Promise<StagedAssetFiles> {
    const staged: StagedAssetFiles = {};
    try {
      const original = input.originalAsset;
      if (original) {
        const source = {
          ...(original.data ? { data: original.data } : {}),
          ...(original.sourcePath ? { sourcePath: original.sourcePath } : {}),
          originalFileName: original.fileName
        };
        const internal = await this.assetStorage.store({
          ...source,
          basePath: join(this.options.userDataPath, "assets"),
          storageBase: "app_internal"
        });
        staged.original = { fileName: original.fileName, mimeType: original.mimeType, internal };
        const storageSettings = await this.options.getStorageSettings();
        if (storageSettings.uploadCopiesEnabled && storageSettings.uploadCopiesFolderPath) {
          staged.original.copy = await this.assetStorage.store({
            ...source,
            basePath: storageSettings.uploadCopiesFolderPath,
            storageBase: "uploaded_files"
          });
        }
      }
      if (input.conversion.rawStructuredResult !== undefined) {
        staged.structured = await this.assetStorage.store({
          data: new TextEncoder().encode(JSON.stringify(input.conversion.rawStructuredResult)),
          originalFileName: "docling.json",
          basePath: join(this.options.userDataPath, "assets"),
          storageBase: "app_internal"
        });
      }
      return staged;
    } catch (error) {
      await this.discardStagedFiles(staged);
      throw error;
    }
  }

  private async recordAssetRows(
    db: Queryable,
    sourceItemId: string,
    documentId: string,
    staged: StagedAssetFiles
  ): Promise<void> {
    const assets = createDocumentAssetRepository(db);
    const { original } = staged;
    if (original) {
      for (const stored of [original.internal, ...(original.copy ? [original.copy] : [])]) {
        await assets.create({
          sourceItemId,
          documentId,
          originalFileName: original.fileName,
          sha256: stored.sha256,
          mimeType: original.mimeType,
          sizeBytes: stored.sizeBytes,
          storageBase: stored.storageBase,
          relativePath: stored.relativePath,
          role: "original"
        });
      }
    }
    if (staged.structured) {
      await assets.create({
        sourceItemId,
        documentId,
        originalFileName: `${documentId}.docling.json`,
        sha256: staged.structured.sha256,
        mimeType: "application/json",
        sizeBytes: staged.structured.sizeBytes,
        storageBase: staged.structured.storageBase,
        relativePath: staged.structured.relativePath,
        role: "derived",
        metadata: { engine: "docling" }
      });
    }
  }

  /**
   * Removes the files a failed import created. A file another asset row already references, or one
   * that existed before this import (deduplicated), is never touched; when that cannot be checked
   * the file stays, because an orphan file is harmless and a deleted original is not.
   */
  private async discardStagedFiles(staged: StagedAssetFiles): Promise<void> {
    const created = [staged.original?.internal, staged.original?.copy, staged.structured].filter(
      (stored): stored is StoredAsset => stored !== undefined && !stored.deduplicated
    );
    const pool = this.options.getPool();
    for (const stored of created) {
      try {
        const referenced = await pool?.query(
          `select 1 from document_assets where storage_base = $1 and relative_path = $2 limit 1`,
          [stored.storageBase, stored.relativePath]
        );
        if (referenced && referenced.rows.length === 0) {
          await rm(stored.absolutePath, { force: true });
        }
      } catch {
        // Keep the file: see above.
      }
    }
  }

  private requirePool(): PgPool {
    const pool = this.options.getPool();
    if (!pool) throw new Error("errors.database.notReady");
    return pool;
  }

  private removeExpiredPreparedFiles(): void {
    const cutoff = Date.now() - defaultImportConfig.preparedFileTtlMs;
    for (const [token, prepared] of this.preparedFiles) {
      if (prepared.preparedAt < cutoff) this.preparedFiles.delete(token);
    }
    const excess = this.preparedFiles.size - defaultImportConfig.preparedFilesMax;
    if (excess > 0) {
      for (const token of [...this.preparedFiles.keys()].slice(0, excess))
        this.preparedFiles.delete(token);
    }
  }
}

// HierarchicalIngestionService.process resolves the plan itself with a strict request schema,
// so captures must hand it the plan request, never an already-resolved plan.
function importOnlyPlan(): ProcessingPlanRequest {
  return {
    preset: "import_only",
    requestedStages: [],
    scope: "source_only",
    targetSourceItemIds: [],
    forceRegeneration: false,
    previousArtifactPolicy: "reuse_valid"
  };
}

/**
 * A capture's plan when an embedding model is ready: `search_ready` (chunks and embeddings). It holds
 * no generative stage, so it stays within what an unseen capture may start.
 */
function searchablePlan(): ProcessingPlanRequest {
  return { ...importOnlyPlan(), preset: "search_ready" };
}

/**
 * The notices a stored capture recorded. A video captured before notices were recorded says it has
 * no transcript when its details say so.
 */
function storedCaptureNotices(source: SourceItemRecord): CaptureNotice[] {
  const recorded = source.metadata.captureNotices;
  if (Array.isArray(recorded))
    return recorded.flatMap((notice) => {
      const parsed = integrationCaptureNoticeSchema.safeParse(notice);
      return parsed.success ? [parsed.data] : [];
    });
  return source.metadata.transcriptAvailable === false ? ["no_transcript"] : [];
}

/**
 * Whether a stored video is a stub a capture may complete: its capture could not read its details,
 * it still holds exactly what the stub was stored with (its title, one document with the stub's
 * text, no editorial revision: the person's own title and text are never overwritten), and no run
 * of it is pending or running.
 */
async function completableStub(db: Queryable, source: SourceItemRecord): Promise<boolean> {
  if (!storedCaptureNotices(source).includes("metadata_unavailable")) return false;
  const stub = source.metadata.captureStub as
    { contentHash?: unknown; title?: unknown } | undefined;
  if (!stub || typeof stub.contentHash !== "string" || source.title !== stub.title) return false;
  const documents = await createDocumentRepository(db).listBySourceItem(source.id);
  if (documents.length !== 1 || documents[0]!.contentHash !== stub.contentHash) return false;
  const blocked = await db.query(
    `select 1 from document_revisions revision
       join documents document on document.id = revision.document_id
       where document.source_item_id = $1 and revision.reason::text = 'editorial'
     union all
     select 1 from ingestion_runs
       where source_item_id = $1 and status::text in ('pending', 'running')
     limit 1`,
    [source.id]
  );
  return blocked.rows.length === 0;
}

/**
 * What a video whose details cannot be read is stored with: the title the page showed, its id and
 * its address. Two such videos never share a text, so nothing but the id could ever merge them.
 */
function videoStub(
  input: CaptureYouTubeVideoRequest
): Awaited<ReturnType<YouTubeService["capture"]>> {
  const title = input.title ?? input.videoId;
  const address = `https://www.youtube.com/watch?v=${input.videoId}`;
  // The transcript read from the page (F7) is kept even when the video's details could not be read.
  const transcript = transcriptParagraphs(input.transcript?.segments ?? []).join("\n\n");
  return {
    title,
    markdown: [
      `# ${title}`,
      `YouTube video \`${input.videoId}\`: <${address}>`,
      ...(transcript ? [`## Transcript\n\n${transcript}`] : [])
    ].join("\n\n"),
    language: "und",
    transcriptAvailable: Boolean(transcript),
    transcript,
    transcriptBlocked: false,
    metadata: {
      videoId: input.videoId,
      platform: "youtube",
      transcriptAvailable: Boolean(transcript),
      transcriptOrigin: transcript ? "youtube_page" : "none",
      ...(input.url === address ? {} : { captureUrl: input.url })
    }
  };
}

function isHierarchicalSourceType(
  type: SourceItemType
): type is "Book" | "PeriodicalIssue" | "AcademicPaper" {
  return type === "Book" || type === "PeriodicalIssue" || type === "AcademicPaper";
}

function documentKind(type: SourceItemType): "book" | "periodical" | "paper" | "other" {
  if (type === "Book") return "book";
  if (type === "PeriodicalIssue") return "periodical";
  if (type === "AcademicPaper") return "paper";
  return "other";
}

function descriptorFromDraft(draft: SourceDescriptorDraft, language = "und"): SourceDescriptor {
  const candidate = SourceDescriptorSchema.safeParse({
    type: draft.sourceType,
    language,
    creators: [],
    tags: [],
    ...draft.values,
    provenance: draft.provenance
  });
  if (candidate.success) return candidate.data;
  const title =
    typeof draft.values.title === "string" && draft.values.title.trim()
      ? draft.values.title.trim()
      : "Untitled";
  if (draft.sourceType === "WebArticle") {
    const url =
      typeof draft.values.url === "string" && URL.canParse(draft.values.url)
        ? draft.values.url
        : undefined;
    return SourceDescriptorSchema.parse({
      type: "WebArticle",
      title,
      language,
      creators: [],
      tags: [],
      provenance: draft.provenance,
      ...(url ? { url } : {})
    });
  }
  if (draft.sourceType === "Video") {
    const url =
      typeof draft.values.url === "string" && URL.canParse(draft.values.url)
        ? draft.values.url
        : undefined;
    return SourceDescriptorSchema.parse({
      type: "Video",
      title,
      language,
      creators: [],
      tags: [],
      provenance: draft.provenance,
      ...(url ? { url } : {})
    });
  }
  throw new Error("source_descriptor_draft_invalid");
}

function descriptorSourceUri(descriptor: SourceDescriptor): string | null {
  return "url" in descriptor ? (descriptor.url ?? null) : null;
}

function descriptorIdentifiers(descriptor: SourceDescriptor): string[] {
  return Object.values(descriptorIdentifierMap(descriptor));
}

function descriptorIdentifierMap(descriptor: SourceDescriptor): Record<string, string> {
  if (descriptor.type === "Book") {
    return {
      ...(descriptor.isbn10 ? { isbn10: descriptor.isbn10 } : {}),
      ...(descriptor.isbn13 ? { isbn13: descriptor.isbn13 } : {})
    };
  }
  if (descriptor.type === "PeriodicalIssue")
    return descriptor.issn ? { issn: descriptor.issn } : {};
  if (descriptor.type === "AcademicPaper" || descriptor.type === "StandaloneArticle") {
    return descriptor.doi ? { doi: descriptor.doi } : {};
  }
  if (descriptor.type === "Video" && descriptor.videoId) return { videoId: descriptor.videoId };
  return {};
}

function sourceValues(
  descriptor: SourceDescriptor,
  sourceOrigin: string,
  contentHash: string | null,
  extraMetadata: Record<string, unknown> = {}
) {
  return {
    type: descriptor.type,
    title: descriptor.title,
    subtitle: descriptor.subtitle ?? null,
    sourceOrigin,
    sourceUri: descriptorSourceUri(descriptor),
    parentSourceItemId:
      "parentSourceItemId" in descriptor ? (descriptor.parentSourceItemId ?? null) : null,
    contentHash,
    language: descriptor.language,
    metadata: { ...extraMetadata, descriptor }
  };
}

function containerResult(sourceItemId: string, duplicate: boolean): IngestionResult {
  return {
    sourceItemId,
    documentId: null,
    ingestionRunId: null,
    jobId: null,
    batchId: null,
    structureId: null,
    requiresStructureReview: false,
    duplicate
  };
}

function formatPageRange(pages: { start: string; end?: string | undefined }): string {
  return pages.end && pages.end !== pages.start ? `${pages.start}-${pages.end}` : pages.start;
}

function bibliographicWorkType(type: SourceDescriptor["type"]): string {
  if (type === "Book" || type === "BookChapter") return "book";
  if (type === "PeriodicalIssue") return "periodical";
  if (type === "AcademicPaper" || type === "StandaloneArticle") return "article";
  return "generic_work";
}

function conversionMetadata(result: MarkdownConversionResult): Record<string, unknown> {
  return {
    status: result.status,
    engine: result.engine,
    engineVersion: result.engineVersion,
    profile: result.profile,
    options: result.options,
    warnings: result.warnings,
    quality: result.quality,
    metadata: result.metadata
  };
}

/** A conversion without text is a failure, not an empty document to store. */
function assertConversionHasText(conversion: MarkdownConversionResult): void {
  if (!conversion.markdown.trim()) throw new Error("errors.conversion.emptyResult");
}

function markdownResult(markdownInput: string, engine: string): MarkdownConversionResult {
  const markdown = normalizeMarkdown(markdownInput);
  return {
    status: "converted",
    markdown,
    contentHash: sha256(markdown),
    blocks: createTextBlocks(markdown),
    assets: [],
    engine,
    engineVersion: "1",
    profile: "standard",
    options: {},
    warnings: [],
    quality: { textCoverage: markdown ? 1 : 0 },
    metadata: {}
  };
}

function readMetadataLanguage(metadata: Record<string, unknown>): string {
  const language = metadata.language;
  return typeof language === "string" && language.length >= 2 && language.length <= 16
    ? language
    : "und";
}

function resolveDoclingRuntime(options: IngestionServiceOptions) {
  const platform = `${process.platform}-${process.arch}`;
  const root = options.isPackaged
    ? join(options.resourcesPath, "sidecars", "docling", platform)
    : join(options.workspaceRoot, "vendor", "sidecars", "docling", platform);
  const executablePath =
    process.platform === "win32" ? join(root, "python.exe") : join(root, "bin", "python3.13");
  const sidecarScriptPath = options.isPackaged
    ? join(options.resourcesPath, "docling", "docling_sidecar.py")
    : join(options.workspaceRoot, "packages", "conversion", "sidecar", "docling_sidecar.py");
  if (!existsSync(executablePath) || !existsSync(sidecarScriptPath)) return null;
  const { docling } = resolveImportConfig(process.env);
  return {
    executablePath,
    sidecarScriptPath,
    timeoutMs: docling.timeoutMs,
    maxOutputBytes: docling.maxOutputBytes,
    conversionOptions: { maxPages: docling.maxPages },
    env: {
      PATH: process.platform === "win32" ? root : join(root, "bin"),
      HOME: join(options.userDataPath, "docling-home"),
      TMPDIR: join(options.userDataPath, "tmp", "conversion"),
      LANG: "en_US.UTF-8",
      DOCLING_ARTIFACTS_PATH: join(root, "artifacts"),
      DOCLING_NUM_THREADS: String(docling.numThreads),
      HF_HUB_OFFLINE: "1",
      TRANSFORMERS_OFFLINE: "1",
      HF_HUB_DISABLE_TELEMETRY: "1",
      HTTP_PROXY: "http://127.0.0.1:9",
      HTTPS_PROXY: "http://127.0.0.1:9",
      ALL_PROXY: "http://127.0.0.1:9",
      NO_PROXY: ""
    }
  };
}

function mapConversionProgress(
  event: ConversionProgress,
  fallbackTotalPages?: number
): FileImportProgressUpdate {
  const totalPages = event.totalPages ?? fallbackTotalPages;
  return {
    stage: event.stage,
    progress: Math.min(0.88, 0.08 + event.progress * 0.8),
    ...(event.completedPages !== undefined ? { completedPages: event.completedPages } : {}),
    ...(totalPages !== undefined ? { totalPages } : {})
  };
}

function reportFileImportProgress(
  listener: FileImportProgressListener | undefined,
  progress: FileImportProgressUpdate
): void {
  try {
    listener?.(progress);
  } catch {
    // Progress reporting is best-effort and must never invalidate the import.
  }
}

export function assertImportSize(sizeBytes: number, maxBytes: number): void {
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 0 || sizeBytes > maxBytes) {
    throw new Error("errors.common.fileTooLarge");
  }
}

function detectMimeType(fileName: string, data: Uint8Array): string {
  const extension = extname(fileName).toLowerCase();
  if (data[0] === 0x25 && data[1] === 0x50 && data[2] === 0x44 && data[3] === 0x46)
    return "application/pdf";
  return (
    (
      {
        ".md": "text/markdown",
        ".markdown": "text/markdown",
        ".txt": "text/plain",
        ".html": "text/html",
        ".htm": "text/html",
        ".csv": "text/csv",
        ".json": "application/json",
        ".xml": "application/xml",
        ".rss": "application/rss+xml",
        ".atom": "application/atom+xml",
        ".ipynb": "application/x-ipynb+json",
        ".pdf": "application/pdf",
        ".epub": "application/epub+zip",
        ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        ".zip": "application/zip"
      } as Record<string, string>
    )[extension] ?? "application/octet-stream"
  );
}

/** The first page's call states its own operation on the writing class (its route keys). */
const firstPageRouteContext = {
  operation: firstPageMetadataOperation,
  workloadClass: "write-fast"
} as const;
