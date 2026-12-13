import { promptStageProviders } from "./prompt-strategies.js";
import {
  renderPrompt,
  capturePromptPin,
  stagePromptFingerprints,
  legacyStagePromptFingerprints
} from "./prompt-runtime.js";
import {
  DocumentDivisionCandidateSchema,
  ProcessingStages,
  notesLaterPlan,
  resolveProcessingPlan,
  splitNotesLater,
  validateDivisionTree,
  type DocumentDivisionCandidate,
  type EffectiveProcessingPlan,
  type ProcessingPlanRequest
} from "@app/domain";
import {
  createDocumentRepository,
  createEmbeddingRepository,
  createHierarchicalIngestionRepository,
  createIngestionRunRepository,
  createJobRepository,
  createSourceItemRepository,
  withSourceProcessingAdmission,
  withTransaction,
  type PgClient,
  type PgPool
} from "@app/db";
import {
  pageRunsOfBlocks,
  sha256,
  type EvidenceBlock,
  type StructureDetectionResult
} from "@app/conversion";
import type { TopicChangeHooks } from "./topic-tree/topic-hooks.js";

const executableStages = [
  "chunking",
  "embedding",
  "summarization",
  "atomicNotes",
  "knowledgeGraph",
  "atomicNoteMatching",
  "sourceMatching",
  "obsidianProjection"
] as const;

const catalogMetadataProcessingMode = "catalog_metadata";

export interface HierarchicalIngestionServiceOptions {
  getPool: () => PgPool | null;
  /**
   * The topic engine (T15b). Queueing archives no note any more (MNOTES): the notes a reingestion
   * archives leave the tree through the job supervisor's notes stage. Kept for the app's wiring.
   */
  topicHooks?: TopicChangeHooks;
}

export class HierarchicalIngestionService {
  public constructor(private readonly options: HierarchicalIngestionServiceOptions) {}

  /**
   * With `transaction` the draft joins the caller's transaction (the import persists atomically).
   * With the conversion, the draft keeps its pages as runs of Markdown offsets (`pageRuns`, found
   * by the blocks' text, under the content hash they belong to): the structure reading of a stored draft reads the pages of
   * its sheet from them, as a preview reads them from the conversion's blocks.
   */
  public async createStructureDraft(
    rootSourceItemId: string,
    rootDocumentId: string,
    detection: StructureDetectionResult,
    transaction?: PgClient,
    conversion?: { markdown: string; contentHash: string; blocks: readonly EvidenceBlock[] }
  ) {
    const pageRuns = conversion ? pageRunsOfBlocks(conversion.markdown, conversion.blocks) : [];
    return createHierarchicalIngestionRepository(this.requirePool()).createDraft(
      {
        rootSourceItemId,
        rootDocumentId,
        format: detection.format,
        detectorVersion: detection.detectorVersion,
        overallConfidence: detection.overallConfidence,
        rawEvidence: {
          warnings: detection.warnings,
          metadata: detection.metadata,
          ...(conversion && pageRuns.length > 0
            ? {
                pages: {
                  // 2: placed where the blocks' text is (`storedPageRunsVersion`).
                  version: 2,
                  contentHash: conversion.contentHash,
                  // [page, markdownStart, markdownEnd], in Markdown order.
                  runs: pageRuns.map((run) => [run.page!, run.markdownStart, run.markdownEnd])
                }
              }
            : {})
        },
        divisions: detection.divisions
      },
      transaction
    );
  }

  public async getStructure(structureId: string) {
    const pool = this.requirePool();
    const structure = await createHierarchicalIngestionRepository(pool).findById(structureId);
    if (!structure) return null;
    const document = await createDocumentRepository(pool).findById(structure.rootDocumentId);
    const rootMarkdown = document?.canonicalMarkdown ?? "";
    return {
      ...structure,
      rootMarkdown,
      boundaries: structureBoundaries(rootMarkdown, structure.divisions)
    };
  }

  public async saveStructure(structureId: string, divisions: DocumentDivisionCandidate[]) {
    const parsed = divisions.map((division) => DocumentDivisionCandidateSchema.parse(division));
    const repository = createHierarchicalIngestionRepository(this.requirePool());
    const saved = await repository.saveDraft(structureId, parsed);
    if (!saved) throw new Error("structure_not_editable");
    const structure = await this.getStructure(structureId);
    if (!structure) throw new Error("structure_not_found");
    return structure;
  }

  public async confirmStructure(input: {
    structureId: string;
    divisions: DocumentDivisionCandidate[];
    plan: ProcessingPlanRequest;
  }) {
    const divisions = input.divisions.map((division) =>
      DocumentDivisionCandidateSchema.parse(division)
    );
    const issues = validateDivisionTree(divisions);
    const blocking = issues.filter((issue) => issue.code !== "empty_range");
    if (blocking.length > 0) {
      const error = new Error("structure_validation_failed");
      Object.assign(error, { issues: blocking });
      throw error;
    }
    const repository = createHierarchicalIngestionRepository(this.requirePool());
    // Saving the reviewed divisions, confirming and materializing the children are one unit: a
    // failure leaves the structure in review (retryable) instead of confirmed without children.
    const materialized = await withTransaction(this.requirePool(), async (transaction) => {
      const saved = await repository.saveDraft(input.structureId, divisions, transaction);
      if (!saved) throw new Error("structure_not_editable");
      await repository.confirm(input.structureId, undefined, transaction);
      return repository.materializeStructure(input.structureId, transaction);
    });
    const structure = await repository.findById(input.structureId);
    if (!structure) throw new Error("structure_not_found");
    const plan = resolveProcessingPlan(input.plan);
    // A chapter the person kept for later is made and indexed for search, and no writing model
    // reads it: its notes and relations are asked for on its own page ("Gerar notas"). The rest
    // follow the import's plan, as every chapter does when that plan asks for no writer.
    const laterPlan = notesLaterPlan(input.plan);
    const { now, later } = laterPlan
      ? splitNotesLater(materialized, divisions)
      : { now: materialized, later: [] };
    const ids = (items: typeof materialized) => items.map((item) => item.sourceItemId);
    const read =
      now.length > 0 || later.length === 0
        ? await this.queueSources(ids(now), plan, "initial", "interactive_import", [
            structure.rootSourceItemId
          ])
        : null;
    const stored =
      laterPlan && later.length > 0
        ? await this.queueSources(
            ids(later),
            resolveProcessingPlan(laterPlan),
            "initial",
            "interactive_import"
          )
        : null;
    const batch = read ?? stored!;
    return {
      structure,
      materialized,
      batchId: batch.batchId,
      queued: [...(read?.queued ?? []), ...(stored?.queued ?? [])]
    };
  }

  public async process(input: {
    plan: ProcessingPlanRequest;
    runKind: "missing_stages" | "reingestion" | "initial";
    trigger?: "library_action" | "interactive_import" | "integration" | "recovery";
  }) {
    const plan = resolveProcessingPlan(input.plan);
    const repository = createHierarchicalIngestionRepository(this.requirePool());
    const targetIds = new Set(plan.targetSourceItemIds);
    if (plan.scope === "children_only" || plan.scope === "source_and_children") {
      for (const rootId of plan.targetSourceItemIds) {
        for (const child of await repository.listDescendants(rootId)) targetIds.add(child.id);
        if (plan.scope === "children_only") targetIds.delete(rootId);
      }
    }
    const breadcrumbs = await repository.getBreadcrumbs([...targetIds]);
    const targets = splitHierarchicalProcessingTargets([...targetIds], breadcrumbs);
    const trigger = input.trigger ?? "library_action";
    const queue = (createdRunIds?: string[]) =>
      this.queueSources(
        targets.contentSourceItemIds,
        plan,
        input.runKind,
        trigger,
        targets.catalogParentIds,
        createdRunIds
      );
    // A person's request (a second click, a second panel) never queues a second run for a source
    // that is still being processed: it is refused under the sources' row locks (MNOTES).
    // Imports, integrations and recovery queue as they always did.
    if (trigger !== "library_action") return queue();
    return withSourceProcessingAdmission(
      this.requirePool(),
      targets.contentSourceItemIds,
      (admission) => queue(admission.createdRunIds)
    );
  }

  private async queueSources(
    sourceItemIds: string[],
    plan: EffectiveProcessingPlan,
    runKind: "initial" | "missing_stages" | "reingestion",
    trigger: string,
    catalogParentIds: string[] = [],
    createdRunIds?: string[]
  ) {
    const pool = this.requirePool();
    const hierarchy = createHierarchicalIngestionRepository(pool);
    const runs = createIngestionRunRepository(pool);
    const documents = createDocumentRepository(pool);
    const sources = createSourceItemRepository(pool);
    const catalogStages = catalogMetadataStages(plan.effectiveStages);
    const catalogIds = catalogStages.length > 0 ? new Set(catalogParentIds) : new Set<string>();
    const uniqueSourceIds = [...new Set([...sourceItemIds, ...catalogIds])];
    const promptPin = capturePromptPin(),
      promptProviders = await promptStageProviders(pool);
    const batch = await hierarchy.createBatch({
      trigger,
      requestedPlan: plan,
      effectivePlan: plan,
      reingestionPolicy: plan.previousArtifactPolicy,
      targetSourceItemIds: uniqueSourceIds
    });
    const queued: Array<{
      sourceItemId: string;
      documentId: string;
      ingestionRunId: string;
      jobId: string | null;
    }> = [];
    for (const sourceItemId of uniqueSourceIds) {
      const catalogMetadataOnly = catalogIds.has(sourceItemId);
      const source = catalogMetadataOnly ? await sources.findById(sourceItemId) : null;
      if (catalogMetadataOnly && !source) continue;
      const catalogInput = catalogMetadataOnly
        ? await prepareCatalogMetadataDocument(documents, source!)
        : null;
      const document =
        catalogInput?.document ?? (await documents.listBySourceItem(sourceItemId))[0];
      if (!document) continue;
      const processingMarkdown = catalogInput?.markdown ?? document.canonicalMarkdown;
      const revisionId = await hierarchy.ensureCurrentDocumentRevision(
        document.id,
        document.contentHash
      );
      const effectiveStages = catalogMetadataOnly ? catalogStages : plan.effectiveStages;
      const requestedStages = catalogMetadataOnly
        ? effectiveStages.filter((stage) => stage !== "chunking")
        : plan.requestedStages;
      const aggregateHierarchyRoot =
        !catalogMetadataOnly &&
        effectiveStages.includes("summarization") &&
        (await hierarchy.listDescendants(sourceItemId)).length > 0;
      // `preserve_reviewed_archive_pending` archives nothing here (MNOTES). Invariant: the source's
      // earlier generated notes stay current until its new notes exist; the notes stage writes the
      // new notes and archives the replaced ones in ONE transaction
      // (`atomicNoteRepository.replaceGeneratedForSource`, asked by the job supervisor for a
      // reingestion run under this policy). Success: that commit swaps them (for an edited text
      // it also switches the texts, even when the model made no notes). Failure, cancel, no
      // writer route, an empty generation of an unedited text, or a throw anywhere in this
      // request: no such commit, the earlier notes are exactly as they were. A crash after the
      // commit and a resume: the stage runs again for the same generation, upserts its notes in
      // place and archives the first attempt's notes it did not write again, so none is both
      // archived and current.
      // Approved and human-protected notes are never archived; nothing is deleted.
      const previousRun =
        runKind === "reingestion" ? (await runs.listBySourceItem(sourceItemId))[0] : undefined;
      const run = await runs.create({
        supersedesRunId: previousRun?.id ?? null,
        sourceItemId,
        batchId: batch.id,
        runKind,
        requestedStages,
        effectiveStages,
        planVersion: plan.planVersion,
        inputDocumentRevisionId: revisionId,
        inputHashes: {
          contentHash: catalogMetadataOnly ? sha256(processingMarkdown) : document.contentHash,
          promptFingerprints: stagePromptFingerprints(promptPin, false, promptProviders)
        },
        previousArtifactPolicy: plan.previousArtifactPolicy,
        trigger,
        currentStage: "queued"
      });
      createdRunIds?.push(run.id);
      await runs.initializeStages(run.id, effectiveStages, ProcessingStages);
      const artifactState = catalogMetadataOnly
        ? {}
        : await hierarchy.getArtifactState(sourceItemId, document.id, {
            current: stagePromptFingerprints(promptPin, false, promptProviders),
            shipped: legacyStagePromptFingerprints(promptProviders)
          });
      if (
        effectiveStages.includes("sourceMatching") &&
        artifactState.embedding &&
        !(await createEmbeddingRepository(pool).hasSourceMatchingCoverage(
          sourceItemId,
          document.id
        ))
      )
        artifactState.embedding = false;
      for (const stage of [
        "conversion",
        "structureDetection",
        "structureReview",
        "materialization"
      ] as const) {
        if (effectiveStages.includes(stage))
          await runs.completeStage(run.id, stage, { reused: true });
      }
      if (
        !catalogMetadataOnly &&
        !plan.forceRegeneration &&
        plan.previousArtifactPolicy === "reuse_valid"
      ) {
        for (const stage of executableStages) {
          if (
            effectiveStages.includes(stage) &&
            (artifactState as Record<string, boolean | undefined>)[stage] &&
            canReuseArtifactStage(stage, aggregateHierarchyRoot)
          ) {
            await runs.completeStage(run.id, stage, { reused: true });
          }
        }
      }
      if (effectiveStages.includes("chunking") && artifactState.chunking) {
        await runs.completeStage(run.id, "chunking", {
          reused: true,
          reason: "same_document_revision"
        });
      }
      const refreshed = await runs.findById(run.id);
      const pending = executableStages.filter(
        (stage) =>
          effectiveStages.includes(stage) &&
          (refreshed?.stagesCheckpoint[stage] as { status?: string } | undefined)?.status !==
            "completed"
      );
      let jobId: string | null = null;
      if (pending.length > 0) {
        // The job and the run's link to it are written in ONE transaction (MNOTES): a failure
        // between them would leave a queued job whose run is failed by the request, or a pending
        // run with no job.
        jobId = await withTransaction(pool, async (transaction) => {
          const job = await createJobRepository(transaction).create({
            type: "ingestion",
            payload: {
              promptPin,
              ingestionRunId: run.id,
              batchId: batch.id,
              sourceItemId,
              documentId: document.id,
              markdown: processingMarkdown,
              effectiveStages,
              ...(plan.forceRegeneration ? { regenerateSourceRelations: true } : {}),
              ...(plan.knowledgeGraphOnNotes ? { knowledgeGraphOnNotes: true } : {}),
              processingMode: catalogMetadataOnly ? catalogMetadataProcessingMode : "content"
            }
          });
          await createIngestionRunRepository(transaction).update(run.id, {
            jobId: job.id,
            currentStage: pending[0]!
          });
          return job.id;
        });
      } else {
        await runs.complete(run.id);
      }
      queued.push({ sourceItemId, documentId: document.id, ingestionRunId: run.id, jobId });
    }
    await hierarchy.refreshBatch(batch.id);
    return { batchId: batch.id, queued };
  }

  private requirePool(): PgPool {
    const pool = this.options.getPool();
    if (!pool) throw new Error("database_not_ready");
    return pool;
  }
}

export function catalogMetadataStages(stages: readonly string[]) {
  const selected = ["embedding", "knowledgeGraph"].filter((stage) => stages.includes(stage));
  return selected.length > 0 ? ["chunking", ...selected] : [];
}

export function canReuseArtifactStage(stage: string, aggregateHierarchyRoot: boolean): boolean {
  return stage !== "summarization" || !aggregateHierarchyRoot;
}

export function splitHierarchicalProcessingTargets(
  sourceItemIds: readonly string[],
  breadcrumbs: ReadonlyMap<string, ReadonlyArray<{ id: string }>>
) {
  const contentSourceItemIds = new Set(sourceItemIds);
  const catalogParentIds = new Set<string>();
  for (const sourceItemId of sourceItemIds) {
    const path = breadcrumbs.get(sourceItemId) ?? [];
    const root = path.length > 1 ? path[0] : undefined;
    if (root) catalogParentIds.add(root.id);
  }
  for (const parentId of catalogParentIds) contentSourceItemIds.delete(parentId);
  return {
    contentSourceItemIds: [...contentSourceItemIds],
    catalogParentIds: [...catalogParentIds]
  };
}

export function buildCatalogMetadataMarkdown(source: {
  type: string;
  title: string;
  subtitle: string | null;
  sourceUri: string | null;
  language: string;
  summary: string | null;
  metadata: Record<string, unknown>;
}): string {
  const descriptor = asObject(source.metadata.descriptor);
  const creators = Array.isArray(descriptor.creators)
    ? descriptor.creators.flatMap((creator) => {
        const value = asObject(creator);
        return typeof value.name === "string" && value.name.trim()
          ? [
              {
                name: value.name.trim(),
                ...(typeof value.role === "string" ? { role: value.role } : {})
              }
            ]
          : [];
      })
    : [];
  const excluded = new Set([
    "type",
    "title",
    "subtitle",
    "creators",
    "provenance",
    "cover",
    "parentSourceItemId",
    // The contents plan is the person's own outline, not catalog text: it never enters a request.
    "tableOfContents"
  ]);
  const metadata = Object.fromEntries(
    Object.entries(descriptor).filter(([key]) => !excluded.has(key))
  );
  return renderPrompt("embedding.content.catalog", {
    catalog_metadata: {
      sourceType: source.type,
      title: source.title,
      ...(source.subtitle ? { subtitle: source.subtitle } : {}),
      creators,
      language: source.language,
      ...(source.summary ? { summary: source.summary } : {}),
      ...(source.sourceUri ? { sourceUri: source.sourceUri } : {}),
      metadata
    }
  });
}

async function prepareCatalogMetadataDocument(
  documents: ReturnType<typeof createDocumentRepository>,
  source: Parameters<typeof buildCatalogMetadataMarkdown>[0] & { id: string }
) {
  const markdown = buildCatalogMetadataMarkdown(source);
  const contentHash = sha256(markdown);
  const sourceDocuments = await documents.listBySourceItem(source.id);
  const canonical = sourceDocuments.find(
    (document) => document.metadata.processingMode !== catalogMetadataProcessingMode
  );
  if (canonical) return { document: canonical, markdown };
  const existing = sourceDocuments.find(
    (document) => document.metadata.processingMode === catalogMetadataProcessingMode
  );
  if (existing) {
    const document = await documents.update(existing.id, {
      title: source.title,
      canonicalMarkdown: markdown,
      contentHash,
      language: source.language,
      metadata: { processingMode: catalogMetadataProcessingMode }
    });
    return document ? { document, markdown } : null;
  }
  const document = await documents.create({
    sourceItemId: source.id,
    title: source.title,
    canonicalMarkdown: markdown,
    contentHash,
    language: source.language,
    metadata: { processingMode: catalogMetadataProcessingMode }
  });
  return { document, markdown };
}

function asObject(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function structureBoundaries(
  markdown: string,
  divisions: Array<{
    title: string;
    markdownStart?: number | undefined;
    markdownEnd?: number | undefined;
    startPage?: number | undefined;
    endPage?: number | undefined;
  }>
) {
  const boundaries = new Map<
    number,
    { offset: number; label: string; kind: "heading" | "division" | "page"; page?: number }
  >();
  for (const match of markdown.matchAll(/^(#{1,6})\s+(.+)$/gm)) {
    boundaries.set(match.index, { offset: match.index, label: match[2]!.trim(), kind: "heading" });
  }
  for (const division of divisions) {
    if (division.markdownStart !== undefined && !boundaries.has(division.markdownStart)) {
      boundaries.set(division.markdownStart, {
        offset: division.markdownStart,
        label: division.title,
        kind: division.startPage ? "page" : "division",
        ...(division.startPage ? { page: division.startPage } : {})
      });
    }
    if (division.markdownEnd !== undefined && !boundaries.has(division.markdownEnd)) {
      boundaries.set(division.markdownEnd, {
        offset: division.markdownEnd,
        label: division.endPage ? `Page ${division.endPage}` : division.title,
        kind: division.endPage ? "page" : "division",
        ...(division.endPage ? { page: division.endPage } : {})
      });
    }
  }
  boundaries.set(0, { offset: 0, label: "Document start", kind: "division" });
  boundaries.set(markdown.length, {
    offset: markdown.length,
    label: "Document end",
    kind: "division"
  });
  return [...boundaries.values()].sort((left, right) => left.offset - right.offset);
}
