import {
  obsidianLayoutStatusSchema,
  obsidianLayoutConfigSchema,
  obsidianLayoutApplyInputSchema
} from "@app/integration-contracts";
export { obsidianLayoutStatusSchema, obsidianLayoutConfigSchema, obsidianLayoutApplyInputSchema };
import type {
  BudgetSnapshot,
  GardenerStatusSnapshot,
  HardwareProfileInput,
  HardwareProfileResult,
  ImportEstimate,
  ImportEstimateInput,
  KnowledgeControls,
  KnowledgeControlsUpdate,
  NoteDeciderMode,
  PromptCommand
} from "@app/domain";
import {
  AiClassIdSchema,
  AiPresetIdSchema,
  AiPresetModeSchema,
  DecisionsStatusSchema,
  NoteDeciderModeSchema,
  NotePageRelationStateSchema,
  NoteRelationBandSchema,
  NoteRelationCalibrationSchema,
  relationExplanationLimits
} from "@app/domain";
import {
  obsidianEditorialConflictsSchema,
  obsidianResolveInputSchema,
  type ObsidianEditReceipt
} from "@app/integration-contracts";
export { obsidianEditorialConflictsSchema, obsidianResolveInputSchema };
import type { OnboardingFinishInput, OnboardingState } from "@app/domain";
import type { DeepLink } from "./obsidian-deep-link.js";
import type { AppMenuCommand } from "./app-menu.js";
import type { AppEventHandler, AppEventType } from "./app-events.js";
import { objectsIpcChannels, type ObjectsApi } from "./ipc-objects.js";
import { questionsChannels, type QuestionsApi } from "./ipc-questions.js";
import { changesObjectChannels, type ChangesObjectApi } from "./ipc-changes-object.js";
import { dropChannels, type PrepareDroppedFiles } from "./ipc-drop.js";
import { entitiesChannels, type EntitiesApi } from "./ipc-entities.js";
import { homeChannels, type HomeApi } from "./ipc-home.js";
import { inboxResolvedChannels, type InboxResolvedApi } from "./ipc-inbox.js";
import { libraryChannels, type LibraryApi } from "./ipc-library.js";
import { relationsBranchChannels, type RelationsBranchApi } from "./ipc-relations-branch.js";
import { relationsLibraryChannels, type RelationsLibraryApi } from "./ipc-relations-library.js";
import { searchIpcChannels, type SearchApi } from "./ipc-search.js";
import { settingsDescribeChannels, type SettingsDescribeApi } from "./ipc-settings-describe.js";
import { topicsHistoryChannels, type TopicsHistoryApi } from "./ipc-topics-history.js";
import { topicsAtlasChannels, type TopicsAtlasApi } from "./ipc-topics-atlas.js";
import { topicsHuesChannels, type TopicsHuesApi } from "./ipc-topics-hues.js";
import type {
  ViewHistoryEntry,
  ViewHistoryListInput,
  ViewHistoryRecordInput
} from "./view-history.js";
import type {
  NotePage,
  NotePageInputSchema,
  NotePageRelations,
  NoteRelationsInputSchema,
  ObjectLocateInput,
  ObjectNeighborhood,
  ObjectNeighborhoodInput,
  RelationExplainInput,
  RelationExplainOutcome,
  RelationExplanationResult,
  RelationReviewInput,
  RelationReviewResult,
  ObjectLocateResult
} from "@app/domain";
import type { WikiResultsSchema } from "@app/domain";
import type {
  TopicChangeSet,
  TopicChangeSetInput,
  TopicMutation,
  TopicMutationResult,
  TopicNotes,
  TopicNotesInput,
  TopicPage,
  TopicPageInput,
  TopicPath,
  TopicPathInput,
  TopicReembedInput,
  TopicReembedResult,
  TopicReviewInput,
  TopicReviewResult,
  TopicShape,
  TopicShapeInput,
  TopicTree,
  TopicTreeInput,
  TopicUndoInput,
  TopicUndoResult,
  TopicsStatus
} from "@app/domain";
import type { TopicOverviewCancelInput, TopicOverviewInput, TopicOverviewState } from "@app/domain";
import type {
  ChangesDiff,
  ChangesDiffInput,
  ChangesList,
  ChangesListInput,
  ChangesReviewInput,
  ChangesReviewResult,
  ChangesUndoInput,
  ChangesUndoResult
} from "@app/domain";
import type {
  InboxActInput,
  InboxActResult,
  InboxCounts,
  InboxList,
  InboxListInput
} from "@app/domain";
import type {
  MonitoringQuery,
  MonitoringPage,
  MonitoringDetail,
  MonitoringPrune
} from "./monitoring.js";
import { z } from "zod";
import {
  AiCapabilitySchema,
  AiModelParameterCapabilitiesSchema,
  AiModelParametersSchema,
  AiReasoningLevelSchema,
  DocumentDivisionCandidateSchema,
  EnrichmentCandidateSchema,
  MetadataEnrichmentQuerySchema,
  ProcessingPlanRequestSchema,
  SourceDescriptorDraftSchema,
  SourceDescriptorSchema,
  SourceItemTypeSchema,
  SourceRelationSettingsSchema,
  AtomicNoteMatchingSettingsSchema,
  MatchingPresetsSchema,
  MatchingPresetIdSchema,
  recommendedMatchingConfiguration,
  recommendedMatchingPresetId,
  CanonicalMatchingSettingsSchema,
  SourceRelationsPageSchema,
  SourceRelationReviewInputSchema,
  type SourceItemType
} from "@app/domain";

export const ipcChannels = {
  /** The one push channel of the typed event bus (`app-events.ts`). */
  appEvents: "app:events",
  /** F4 D13: the six Knowledge controls (Settings › Knowledge, T98): read, and change any subset. */
  knowledgeControlsGet: "app:knowledge:controls:get",
  knowledgeControlsUpdate: "app:knowledge:controls:update",
  /** F4 D14: the import plan chip's estimate (T76). */
  budgetEstimateImport: "app:budget:estimateImport",
  /** F4 D14: the budget's meters, and the Activity's "continue" past the pause share. */
  budgetSnapshot: "app:budget:snapshot",
  budgetContinue: "app:budget:continue",
  /** F4 D27: the Gardener's status now (what it does or why it does not; also pushed as `gardener.status`). */
  gardenerStatus: "app:gardener:status",
  /** F4 D32: the machine's hardware profile and the setup recommended for it (T97). */
  hardwareProfile: "app:hardware:profile",
  promptCommand: "app:prompts:command",
  wikiSearch: "app:wiki:search",
  objectsLocate: "app:objects:locate",
  objectsNeighborhood: "app:objects:neighborhood",
  /** The objects area (`ipc-objects.ts`, F5 D30): get, resolveMany and backlinks. */
  ...objectsIpcChannels,
  /** The questions area (`ipc-questions.ts`, F5 D30): `app:questions:*`, named by area here. */
  questionsAsk: questionsChannels.ask,
  questionsCancel: questionsChannels.cancel,
  questionsGet: questionsChannels.get,
  questionsList: questionsChannels.list,
  questionsAskAgain: questionsChannels.askAgain,
  questionsClear: questionsChannels.clear,
  /** The W2 areas (F5 D30, T171): each `app:<area>:*` channel, named by area here. */
  searchOmni: searchIpcChannels.searchOmni,
  homeDigest: homeChannels.digest,
  libraryRows: libraryChannels.rows,
  librarySourceProgress: libraryChannels.sourceProgress,
  libraryParts: libraryChannels.parts,
  entitiesPage: entitiesChannels.page,
  relationsBranch: relationsBranchChannels.branch,
  relationsLibrary: relationsLibraryChannels.library,
  topicsHistory: topicsHistoryChannels.topicsHistory,
  topicsHues: topicsHuesChannels.topicsHues,
  topicsAtlas: topicsAtlasChannels.topicsAtlas,
  changesForObject: changesObjectChannels.forObject,
  settingsDescribe: settingsDescribeChannels.describe,
  settingsReset: settingsDescribeChannels.reset,
  notesPage: "app:notes:page",
  notesRelations: "app:notes:relations",
  relationsExplain: "app:relations:explain",
  relationsCancelExplain: "app:relations:cancel-explain",
  relationsReview: "app:relations:review",
  relationsExplainSource: "app:relations:explain-source",
  relationsCancelExplainSource: "app:relations:cancel-explain-source",
  topicsTree: "app:topics:tree",
  topicsPath: "app:topics:path",
  topicsPage: "app:topics:page",
  topicsNotes: "app:topics:notes",
  topicsShape: "app:topics:shape",
  topicsChangeSet: "app:topics:change-set",
  topicsMutate: "app:topics:mutate",
  topicsUndo: "app:topics:undo",
  topicsReview: "app:topics:review",
  topicsStatus: "app:topics:status",
  topicsReembed: "app:topics:reembed",
  topicsOverview: "app:topics:overview",
  topicsOverviewCancel: "app:topics:overview-cancel",
  changesList: "app:changes:list",
  changesUndo: "app:changes:undo",
  changesReview: "app:changes:review",
  changesDiff: "app:changes:diff",
  /** F4 D29: the Inbox's open items, their counts and its verbs. */
  inboxList: "app:inbox:list",
  inboxCounts: "app:inbox:counts",
  inboxAct: "app:inbox:act",
  /** F6 FU-10: what the Inbox decided since an instant (`ipc-inbox.ts`), named by area here. */
  inboxResolved: inboxResolvedChannels.resolved,
  systemGetInfo: "app:system:get-info",
  windowNavigation: "app:window:navigation",
  menuCommand: "app:menu:command",
  menuSetLanguage: "app:menu:set-language",
  viewHistoryRecord: "app:view-history:record",
  viewHistoryList: "app:view-history:list",
  viewHistoryPin: "app:view-history:pin",
  viewHistoryClear: "app:view-history:clear",
  databaseGetStatus: "app:database:get-status",
  databaseStart: "app:database:start",
  onboardingState: "app:onboarding:state",
  onboardingFinish: "app:onboarding:finish",
  onboardingDeclineRanker: "app:onboarding:decline-ranker",
  googleBooksKeyStatus: "app:settings:google-books-key:status",
  googleBooksKeyUpdate: "app:settings:google-books-key:update",
  appSettingsGet: "app:settings:app:get",
  appSettingsUpdate: "app:settings:app:update",
  settingsGet: "app:settings:get",
  settingsUpdate: "app:settings:update",
  settingsSelectObsidianVault: "app:settings:select-obsidian-vault",
  deepLinkOpen: "app:deep-link:open",
  deepLinkPending: "app:deep-link:open:pending",
  obsidianEditorialConflicts: "app:obsidian:editorial:conflicts",
  obsidianEditorialComparison: "app:obsidian:editorial:comparison",
  obsidianEditorialResolve: "app:obsidian:editorial:resolve",
  obsidianLayoutStatus: "app:obsidian:layout:status",
  obsidianLayoutPreview: "app:obsidian:layout:preview",
  obsidianLayoutApply: "app:obsidian:layout:apply",
  obsidianLayoutRollback: "app:obsidian:layout:rollback",
  obsidianWikiStatus: "app:obsidian:wiki:status",
  obsidianWikiScope: "app:obsidian:wiki:scope",
  obsidianWikiDiff: "app:obsidian:wiki:diff",
  obsidianWikiRecover: "app:obsidian:wiki:recover",
  obsidianWikiRetiredMove: "app:obsidian:wiki:retired:move",
  obsidianSyncStart: "app:obsidian:sync:start",
  obsidianSyncStatus: "app:obsidian:sync:status",
  monitoringList: "app:monitoring:list",
  monitoringDetail: "app:monitoring:detail",
  monitoringPrune: "app:monitoring:prune",
  debugSimilarityRunsClear: "app:debug:similarity-runs:clear",
  libraryReset: "app:library:reset",
  ingestionCreateManual: "app:ingestion:create-manual",
  ingestionPreviewUrl: "app:ingestion:preview-url",
  ingestionEditSource: "app:ingestion:edit-source",
  ingestionTidyTranscript: "app:ingestion:tidy-transcript",
  ingestionReconvertSource: "app:ingestion:reconvert-source",
  ingestionExtractFileMetadata: "app:ingestion:extract-file-metadata",
  ingestionPreviewFileStructure: "app:ingestion:preview-file-structure",
  ingestionChapterReview: "app:ingestion:chapter-review",
  ingestionEnrichMetadata: "app:ingestion:enrich-metadata",
  ingestionApplyEnrichmentCover: "app:ingestion:apply-enrichment-cover",
  ingestionFindDuplicate: "app:ingestion:find-duplicate",
  ingestionCreateContainerSource: "app:ingestion:create-container-source",
  ingestionImportFile: "app:ingestion:import-file",
  ingestionPrepareDropped: dropChannels.prepare,
  ingestionLookupSources: "app:ingestion:lookup-sources",
  ingestionStructureGet: "app:ingestion:structure:get",
  ingestionStructureSave: "app:ingestion:structure:save",
  ingestionStructureConfirm: "app:ingestion:structure:confirm",
  ingestionStructureReadingDescribe: "app:ingestion:structure-reading:describe",
  ingestionStructureReadingRequest: "app:ingestion:structure-reading:request",
  ingestionStructureReadingCancel: "app:ingestion:structure-reading:cancel",
  ingestionProcess: "app:ingestion:process",
  relationLabelsStart: "app:knowledge:relation-labels:start",
  relationLabelsStatus: "app:knowledge:relation-labels:status",
  jobsList: "app:jobs:list",
  jobsCancel: "app:jobs:cancel",
  jobsRetry: "app:jobs:retry",
  jobsClearCompletedOrFailed: "app:jobs:clear-completed-or-failed",
  libraryDocumentGet: "app:library:document:get",
  librarySourceGet: "app:library:source:get",
  librarySourceDelete: "app:library:source:delete",
  libraryAssetOpen: "app:library:asset:open",
  libraryAssetData: "app:library:asset:data",
  knowledgeNoteReview: "app:knowledge:notes:review",
  sourceRelationsList: "app:knowledge:source-relations:list",
  sourceRelationsReview: "app:knowledge:source-relations:review",
  aiProvidersList: "app:ai:providers:list",
  aiProvidersSave: "app:ai:providers:save",
  aiProvidersDelete: "app:ai:providers:delete",
  aiProvidersTest: "app:ai:providers:test",
  aiModelsDiscover: "app:ai:models:discover",
  aiOpenAiCodexConnect: "app:ai:openai-codex:connect",
  aiOpenAiCodexDisconnect: "app:ai:openai-codex:disconnect",
  aiProfilesList: "app:ai:profiles:list",
  aiProfilesCreate: "app:ai:profiles:create",
  aiProfilesUpdate: "app:ai:profiles:update",
  aiProfilesClone: "app:ai:profiles:clone",
  aiProfilesDelete: "app:ai:profiles:delete",
  aiProfileTasksList: "app:ai:profiles:tasks:list",
  aiProfileTaskSet: "app:ai:profiles:task:set",
  aiTaskRoutesList: "app:ai:task-routes:list",
  aiClassRoutes: "app:ai:class-routes",
  aiSetStructureReader: "app:ai:set-structure-reader",
  aiApplyPreset: "app:ai:class-routes:apply-preset",
  aiTestClassRoute: "app:ai:class-routes:test",
  aiSetClassRoute: "app:ai:class-routes:set",
  aiSetDeciderMode: "app:ai:class-routes:decider-mode",
  aiDecisionsStatus: "app:ai:decisions:status",
  aiDecisionsSetEnabled: "app:ai:decisions:set-enabled",
  aiDecisionsSaveKey: "app:ai:decisions:save-key",
  aiDecisionsTestKey: "app:ai:decisions:test-key",
  localModelsList: "app:local-models:list",
  localModelsStatuses: "app:local-models:statuses",
  localModelsDownload: "app:local-models:download",
  localModelsCancel: "app:local-models:cancel",
  localModelsResume: "app:local-models:resume",
  localModelsRemove: "app:local-models:remove",
  localModelsTest: "app:local-models:test",
  localModelsDefaultsSet: "app:local-models:defaults:set",
  localModelsImportGguf: "app:local-models:import-gguf",
  localModelsRepositoryTokenSet: "app:local-models:repository-token:set",
  localModelsRepositoryTokenStatus: "app:local-models:repository-token:status",
  backupCreate: "app:backup:create",
  integrationGatewayStatus: "app:integration:gateway:status",
  integrationClientsList: "app:integration:clients:list",
  integrationPairingCreate: "app:integration:pairing:create",
  integrationClientRevoke: "app:integration:client:revoke"
} as const;

export const databaseLifecycleStateSchema = z.enum([
  "starting",
  "migrating",
  "ready",
  "failed",
  "stopping",
  "stopped"
]);

export const databaseStatusMessageKeySchema = z.enum([
  "database.status.starting",
  "database.status.migrating",
  "database.status.ready",
  "database.status.failed",
  "database.status.stopping",
  "database.status.stopped",
  "database.errors.defaultProfileUpgradeRefused"
]);

export const databaseStatusSchema = z.object({
  state: databaseLifecycleStateSchema,
  messageKey: databaseStatusMessageKeySchema,
  updatedAt: z.string().datetime(),
  error: z.string().optional()
});

/** "system" follows the OS appearance live; "light" and "dark" are explicit choices that always win. */
export const themeModeSchema = z.enum(["system", "light", "dark"]);
export const appLanguageCodes = ["en", "pt-BR", "it", "fr", "es"] as const;
export const languageCodeSchema = z.enum(appLanguageCodes);
export const windowNavigationDirectionSchema = z.enum(["back", "forward"]);

export const savedProcessingPresetSchema = z
  .object({
    id: z.string().uuid(),
    name: z.string().trim().min(1).max(100),
    requestedStages: ProcessingPlanRequestSchema.shape.requestedStages
  })
  .strict();

export const googleBooksKeyInputSchema = z
  .object({
    apiKey: z
      .string()
      .trim()
      .min(1)
      .max(512)
      .regex(/^[A-Za-z0-9_-]+$/)
      .nullable()
  })
  .strict();
export const googleBooksKeyStatusSchema = z.object({ configured: z.boolean() }).strict();

/** The notes whose relations a commit changed (F3 3.11 step 4); `relation.created` carries it on the bus. */
export const RelationsChangedEventSchema = z
  .object({ noteIds: z.array(z.string().uuid()).min(1).max(200) })
  .strict();
export type RelationsChangedEvent = z.infer<typeof RelationsChangedEventSchema>;

/**
 * An explanation as it is written (F3 D22), the payload of `explanation.delta` on the bus. The window
 * that asked for it keeps the events of its own `requestId`. `text` is the whole text so far, with canonical note references, coalesced to one
 * message per 50 ms; empty text says what was shown is void (the answer is written again).
 */
export const RelationExplanationDeltaEventSchema = z
  .object({
    requestId: z.string().uuid(),
    relationId: z.string().uuid(),
    text: z.string().max(relationExplanationLimits.storedCharacters * 2)
  })
  .strict();
export type RelationExplanationDeltaEvent = z.infer<typeof RelationExplanationDeltaEventSchema>;

export const relationLabelsInputSchema = z
  .object({ mode: z.enum(["missing", "all"]), contentLanguage: languageCodeSchema })
  .strict();
export const relationLabelJobPayloadSchema = z.object({
  mode: z.enum(["missing", "all"]),
  contentLanguage: languageCodeSchema,
  before: z.string().datetime()
});

export const appSettingsSchema = z.object({
  matchingPresets: MatchingPresetsSchema.default([]),
  activeMatchingPresetId: MatchingPresetIdSchema.optional(),
  processingPresets: savedProcessingPresetSchema.array().max(50).optional(),
  language: languageCodeSchema,
  contentLanguage: languageCodeSchema.default("en"),
  themeMode: themeModeSchema,
  graphWheelZoomSensitivity: z.number().min(0.5).max(1.5).default(1),
  navigationCollapsed: z.boolean().default(false),
  debugMode: z.boolean().default(false),
  debugFullCapture: z.boolean().default(false),
  metadataEnrichmentEnabled: z.boolean().default(true),
  keepLocalEmbeddingModelsLoaded: z.boolean().default(true),
  /** The Inbox's calibration sample (CALSAMP): temporary, off by default. */
  relationCalibrationSample: z.boolean().default(false),
  bookMetadataProvider: z.enum(["auto", "open-library", "google-books"]).default("auto"),
  summaryMinimumWordCount: z.number().int().min(0).max(1_000).default(40),
  entityIdentitySimilarityThreshold: z.number().min(0).max(1).default(0.92),
  relationTypeSimilarityThreshold: z.number().min(0).max(1).default(0.92),
  atomicNoteMatchingSettings: AtomicNoteMatchingSettingsSchema.prefault(
    recommendedMatchingConfiguration.atomicNoteMatchingSettings
  ),
  canonicalMatchingSettings: CanonicalMatchingSettingsSchema.prefault(
    recommendedMatchingConfiguration.canonicalMatchingSettings
  ),
  sourceRelationSettings: SourceRelationSettingsSchema.default(() =>
    structuredClone(recommendedMatchingConfiguration.sourceRelationSettings)
  ),
  updatedAt: z.string().datetime()
});

export const appSettingsUpdateSchema = z
  .object({
    matchingPresets: MatchingPresetsSchema.optional(),
    activeMatchingPresetId: MatchingPresetIdSchema.optional(),
    processingPresets: savedProcessingPresetSchema.array().max(50).optional(),
    language: languageCodeSchema.optional(),
    contentLanguage: languageCodeSchema.optional(),
    themeMode: themeModeSchema.optional(),
    graphWheelZoomSensitivity: z.number().min(0.5).max(1.5).optional(),
    navigationCollapsed: z.boolean().optional(),
    debugMode: z.boolean().optional(),
    debugFullCapture: z.boolean().optional(),
    metadataEnrichmentEnabled: z.boolean().optional(),
    keepLocalEmbeddingModelsLoaded: z.boolean().optional(),
    relationCalibrationSample: z.boolean().optional(),
    bookMetadataProvider: z.enum(["auto", "open-library", "google-books"]).optional(),
    summaryMinimumWordCount: z.number().int().min(0).max(1_000).optional(),
    entityIdentitySimilarityThreshold: z.number().min(0).max(1).optional(),
    relationTypeSimilarityThreshold: z.number().min(0).max(1).optional(),
    atomicNoteMatchingSettings: AtomicNoteMatchingSettingsSchema.optional(),
    canonicalMatchingSettings: CanonicalMatchingSettingsSchema.optional(),
    sourceRelationSettings: SourceRelationSettingsSchema.optional()
  })
  .strict();

export const storageSettingsSchema = z.object({
  obsidianVaultPath: z.string().nullable(),
  managedRoot: z.string().min(1),
  obsidianSyncEnabled: z.boolean(),
  obsidianSyncPaused: z.boolean(),
  uploadCopiesEnabled: z.boolean(),
  uploadCopiesFolderPath: z.string().nullable(),
  updatedAt: z.string().datetime()
});

export const storageSettingsUpdateSchema = storageSettingsSchema
  .omit({ updatedAt: true })
  .partial()
  .strict();

/** Which sources the vault projection holds; every topic the projection reaches gets its map. */
export const obsidianWikiScopeSchema = z
  .object({
    sourceIds: z.array(z.string().uuid()).max(100).default([]),
    includeDescendants: z.boolean().default(true)
  })
  .strict();
/** The stored scope: a scope saved before topic maps replaced wiki pages may still name pages. */
export const storedObsidianWikiScopeSchema = z.preprocess((value) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const scope = { ...(value as Record<string, unknown>) };
  delete scope.pageIds;
  return scope;
}, obsidianWikiScopeSchema);
/** Old wiki files taken out of the projection: archived to recovery, absent, or kept because edited. */
export const obsidianWikiRetiredSchema = z
  .object({
    archived: z.number().int().nonnegative(),
    absent: z.number().int().nonnegative(),
    keptTotal: z.number().int().nonnegative(),
    kept: z
      .array(
        z
          .object({
            id: z.string().uuid(),
            relativePath: z.string(),
            reason: z.enum(["edited", "unverified", "unsafe", "limit"])
          })
          .strict()
      )
      .max(200)
  })
  .strict();
export const obsidianWikiRetiredMoveSchema = z.object({ id: z.string().uuid() }).strict();
export const obsidianWikiStatusSchema = z
  .object({
    active: z.boolean(),
    job: z
      .object({
        status: z.enum(["queued", "running", "succeeded", "failed", "canceled", "retrying"]),
        error: z.string().nullable()
      })
      .nullable(),
    /** The current or last delivery pass: files delivered so far, of how many, and failed ones. */
    delivery: z
      .object({
        state: z.enum(["running", "done", "stopped"]),
        total: z.number().int().nonnegative(),
        delivered: z.number().int().nonnegative(),
        failed: z.number().int().nonnegative()
      })
      .strict()
      .nullable(),
    scope: obsidianWikiScopeSchema,
    conflicts: z.array(
      z.object({
        id: z.string().uuid(),
        memora_id: z.string().uuid(),
        relative_path: z.string(),
        status: z.string(),
        error: z.string().nullable()
      })
    ),
    retired: obsidianWikiRetiredSchema
  })
  .strict();
export const obsidianWikiDiffSchema = z
  .object({
    id: z.string().uuid(),
    relativePath: z.string(),
    base: z.string(),
    local: z.string(),
    proposed: z.string(),
    localHash: z.string().nullable()
  })
  .strict();
export const obsidianWikiRecoverSchema = z
  .object({ id: z.string().uuid(), expectedHash: z.string().nullable() })
  .strict();
export const obsidianSyncStatusSchema = z
  .object({
    state: z.enum(["idle", "running", "completed", "failed"]),
    stage: z.enum(["idle", "reconciling", "projecting", "completed", "failed"]),
    progress: z.number().min(0).max(1),
    processed: z.number().int().nonnegative(),
    total: z.number().int().nonnegative(),
    synced: z.number().int().nonnegative(),
    conflicts: z.number().int().nonnegative(),
    projected: z.number().int().nonnegative(),
    startedAt: z.string().datetime().nullable(),
    finishedAt: z.string().datetime().nullable(),
    error: z.string().nullable()
  })
  .strict();

export const systemInfoSchema = z.object({
  appName: z.string().min(1),
  locale: z.string().min(2),
  platform: z.string().min(1),
  versions: z.object({
    chrome: z.string().optional(),
    electron: z.string().optional(),
    node: z.string().min(1)
  })
});

export const duplicatePolicySchema = z.enum(["ignore", "update", "version"]);

export const manualIngestionInputSchema = z
  .object({
    descriptor: SourceDescriptorSchema,
    content: z.string().default(""),
    duplicatePolicy: duplicatePolicySchema.default("ignore"),
    processingPlan: ProcessingPlanRequestSchema.default({
      preset: "full_knowledge",
      requestedStages: [],
      scope: "source_only",
      targetSourceItemIds: [],
      forceRegeneration: false,
      previousArtifactPolicy: "reuse_valid"
    })
  })
  .strict()
  .superRefine((input, context) => {
    const containerType = ["Book", "PeriodicalIssue", "AcademicPaper"].includes(
      input.descriptor.type
    );
    if (!containerType && input.content.trim().length === 0) {
      context.addIssue({
        code: "custom",
        message: "Content is required for this source type.",
        path: ["content"]
      });
    }
  });

export const fileImportInputSchema = z
  .object({
    fileToken: z.string().uuid().optional(),
    descriptor: SourceDescriptorSchema,
    duplicatePolicy: duplicatePolicySchema.default("ignore"),
    processingPlan: ProcessingPlanRequestSchema.default({
      preset: "full_knowledge",
      requestedStages: [],
      scope: "source_only",
      targetSourceItemIds: [],
      forceRegeneration: false,
      previousArtifactPolicy: "reuse_valid"
    })
  })
  .strict();

export const containerSourceInputSchema = z
  .object({
    descriptor: SourceDescriptorSchema.refine(
      (descriptor) => ["Book", "PeriodicalIssue", "AcademicPaper"].includes(descriptor.type),
      "Only hierarchical root types can be containers."
    ),
    duplicatePolicy: duplicatePolicySchema.default("ignore")
  })
  .strict();

export const duplicateCheckInputSchema = z
  .object({
    descriptor: SourceDescriptorSchema,
    content: z.string().optional(),
    fileToken: z.string().uuid().optional()
  })
  .strict();

export const duplicateCandidateSchema = z
  .object({
    id: z.string().uuid(),
    title: z.string().min(1),
    type: SourceItemTypeSchema
  })
  .strict();

export const fileMetadataExtractionInputSchema = z
  .object({
    sourceType: SourceItemTypeSchema.default("GenericDocument"),
    requestId: z.string().uuid().optional()
  })
  .strict();

export const fileImportProgressStageSchema = z.enum([
  "selecting_file",
  "inspecting_file",
  "loading_engine",
  "converting_document",
  "processing_pages",
  "serializing",
  "reading_formulas",
  "describing_figures",
  "extracting_metadata",
  "storing_cover",
  "completed"
]);

export const fileImportProgressSchema = z
  .object({
    requestId: z.string().uuid(),
    stage: fileImportProgressStageSchema,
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

export const fileMetadataExtractionResultSchema = z
  .object({
    fileToken: z.string().uuid(),
    fileName: z.string().min(1),
    mimeType: z.string().min(1),
    draft: SourceDescriptorDraftSchema,
    preview: z
      .object({ text: z.string().max(20_000), truncated: z.boolean() })
      .strict()
      .optional()
  })
  .strict();

export const metadataEnrichmentInputSchema = MetadataEnrichmentQuerySchema;
export const fileStructurePreviewInputSchema = z
  .object({
    fileToken: z.string().uuid(),
    sourceType: z.enum(["Book", "AcademicPaper", "PeriodicalIssue"])
  })
  .strict();
/**
 * Whether a quick add of a prepared file stops at the structure review: a long text in which the
 * detector finds chapters. The answer names the kind the review opens on and how many sources it
 * would make; null means the file is imported at once, as one document.
 */
export const chapterReviewInputSchema = z.object({ fileToken: z.string().uuid() }).strict();
export const chapterReviewSchema = z
  .object({
    sourceType: z.enum(["Book", "AcademicPaper"]),
    units: z.number().int().positive()
  })
  .strict()
  .nullable();
export type ChapterReviewInput = z.infer<typeof chapterReviewInputSchema>;
export type ChapterReview = z.infer<typeof chapterReviewSchema>;
export const metadataEnrichmentResultSchema = EnrichmentCandidateSchema.array();
export const enrichmentCoverInputSchema = z.object({ coverUrl: z.string().url() }).strict();
export const enrichmentCoverResultSchema = z
  .object({
    assetId: z.string().uuid(),
    mimeType: z.string().min(1)
  })
  .strict();

export const ingestionResultSchema = z
  .object({
    sourceItemId: z.string().uuid(),
    documentId: z.string().uuid().nullable(),
    ingestionRunId: z.string().uuid().nullable(),
    jobId: z.string().uuid().nullable(),
    batchId: z.string().uuid().nullable(),
    structureId: z.string().uuid().nullable(),
    requiresStructureReview: z.boolean(),
    duplicate: z.boolean()
  })
  .strict();

export const documentDivisionViewSchema = DocumentDivisionCandidateSchema.safeExtend({
  childSourceItemId: z.string().uuid().nullable(),
  childDocumentId: z.string().uuid().nullable()
});

export const documentStructureViewSchema = z
  .object({
    id: z.string().uuid(),
    rootSourceItemId: z.string().uuid(),
    rootDocumentId: z.string().uuid(),
    format: z.string().min(1),
    detectorVersion: z.string().min(1),
    status: z.enum(["draft", "in_review", "confirmed", "materialized", "superseded"]),
    overallConfidence: z.number().min(0).max(1),
    revision: z.number().int().positive(),
    warnings: z.array(z.string()),
    rootMarkdown: z.string(),
    boundaries: z.array(
      z
        .object({
          offset: z.number().int().nonnegative(),
          label: z.string().min(1),
          kind: z.enum(["heading", "division", "page"]),
          page: z.number().int().positive().optional()
        })
        .strict()
    ),
    divisions: z.array(documentDivisionViewSchema),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime()
  })
  .strict();

export const fileStructurePreviewSchema = documentStructureViewSchema
  .pick({ rootMarkdown: true, boundaries: true })
  .extend({ divisions: z.array(DocumentDivisionCandidateSchema) })
  .strict();
export type FileStructurePreview = z.infer<typeof fileStructurePreviewSchema>;
export type FileStructurePreviewInput = z.infer<typeof fileStructurePreviewInputSchema>;

export const structureConfirmInputSchema = z
  .object({
    structureId: z.string().uuid(),
    divisions: z.array(DocumentDivisionCandidateSchema),
    plan: ProcessingPlanRequestSchema
  })
  .strict();

export const structureSaveInputSchema = z
  .object({
    structureId: z.string().uuid(),
    divisions: z.array(DocumentDivisionCandidateSchema)
  })
  .strict();

/**
 * The structure reading (F7, the owner's "Pode oferecer como alternativa"): in the structure review,
 * the person may ask a writer to read the document's divisions from its outline and heading lines,
 * as an alternative to the automatic reading, and choose between the two. `describe` makes no AI
 * call and says whether a reading can be asked now and what it would send and to whom; `request`
 * makes the one call and answers divisions the editor loads like the automatic ones, persisting
 * nothing (the person's choice is saved by `saveStructure` or `confirmStructure`). A request is
 * cancelled by its `requestId`.
 */
export const structureReadingOriginSchema = z.discriminatedUnion("kind", [
  /** A file being previewed (`previewFileStructure`), before it is imported. */
  z
    .object({
      kind: z.literal("file"),
      fileToken: z.string().uuid(),
      sourceType: z.enum(["Book", "AcademicPaper", "PeriodicalIssue"])
    })
    .strict(),
  /** A stored structure draft (`getStructure`). */
  z.object({ kind: z.literal("stored"), structureId: z.string().uuid() }).strict()
]);
export const structureReadingDescribeInputSchema = z
  .object({
    origin: structureReadingOriginSchema,
    /** The plan of the import: a reading is offered only when it lets the import use a writer. */
    plan: ProcessingPlanRequestSchema
  })
  .strict();
export const structureReadingRequestInputSchema = structureReadingDescribeInputSchema
  .extend({ requestId: z.string().uuid() })
  .strict();
export const structureReadingCancelInputSchema = z
  .object({ requestId: z.string().uuid() })
  .strict();

/** Why a reading cannot be asked now (`describe`), or why `request` sent nothing. */
export const structureReadingUnavailableReasons = [
  /** No writer serves the reading's route (`op:structure_proposal`, else Quick writing). */
  "no_writer",
  /** The plan of the import uses no writer (searchable processing, import only). */
  "plan_without_ai",
  /** Only books and papers are read (the kinds the reading was measured on). */
  "unsupported_kind",
  /** The document gives no outline or heading line to read. */
  "no_evidence",
  /** The sheet and its answer would not fit the writer, or pass the request's bound. */
  "oversized",
  /** The stored structure is confirmed already: its review is over. */
  "structure_not_editable"
] as const;
/** Why a requested reading gave no divisions; every one can be retried. */
export const structureReadingFailureReasons = [
  ...structureReadingUnavailableReasons,
  /** The person cancelled it. */
  "cancelled",
  /** The call failed (provider, deadline, admission) after the adapter's retries. */
  "call_failed",
  /** The answer was not one JSON object of the contract's shape. */
  "invalid_answer",
  /** The prompt revision in use does not carry the sheet (an edited catalog prompt). */
  "prompt_invalid",
  /** The answer named lines, but no unit (a division processed on its own) survived validation. */
  "no_units",
  /** The divisions failed the checks confirmation applies. */
  "invalid_tree"
] as const;
export const structureReadingUnavailableReasonSchema = z.enum(structureReadingUnavailableReasons);
export const structureReadingFailureReasonSchema = z.enum(structureReadingFailureReasons);

/** Who would read: the model's name, and whether it runs on this computer or at a provider. */
export const structureReaderSchema = z
  .object({
    /** The model's identifier, as the cost line of the import names it. */
    model: z.string().min(1),
    /** The profile Settings names it by (the row "Structure reading"), when it has one. */
    profileName: z.string().nullable(),
    runsOn: z.enum(["this_computer", "provider"]),
    /** The provider's display name when it runs at a provider. */
    providerName: z.string().nullable(),
    /** The reader is the one chosen for Structure reading, not Quick writing's. */
    ownRoute: z.boolean()
  })
  .strict();

export const structureReadingDescriptionSchema = z.discriminatedUnion("available", [
  z
    .object({
      available: z.literal(false),
      reason: structureReadingUnavailableReasonSchema,
      /** Who would have read, when a writer serves the route. */
      reader: structureReaderSchema.nullable()
    })
    .strict(),
  z
    .object({
      available: z.literal(true),
      reader: structureReaderSchema,
      /** What is sent: the numbered outline and heading lines, never the whole text. */
      evidence: z
        .object({
          lines: z.number().int().positive(),
          characters: z.number().int().positive(),
          /** The document's own navigation the sheet lists, `none` without one. */
          navigation: z.enum(["epub-nav", "epub-ncx", "pdf-outline", "none"]),
          /** At most this many characters of the text after each line go with it (the sheet's `->`). */
          followingChars: z.number().int().positive()
        })
        .strict(),
      tokens: z
        .object({
          /** A planning bound (UTF-8 bytes of the prompt plus a margin), never a tokenizer count. */
          inputAtMost: z.number().int().positive(),
          /** The output the call reserves. */
          outputAtMost: z.number().int().positive()
        })
        .strict(),
      /** The cost at most, on the route's price: local and subscription routes are not metered. */
      cost: z.discriminatedUnion("billing", [
        z.object({ billing: z.literal("local") }).strict(),
        z.object({ billing: z.literal("subscription") }).strict(),
        z
          .object({
            billing: z.literal("per_token"),
            usdAtMost: z.number().nonnegative(),
            /** False when the price table does not list the model (a conservative price). */
            known: z.boolean()
          })
          .strict()
      ])
    })
    .strict()
]);

export const structureReadingCallCauseSchema = z.enum([
  "offline",
  "signed_out",
  "rate_limited",
  "provider_down",
  "timeout"
]);
export type StructureReadingCallCause = z.infer<typeof structureReadingCallCauseSchema>;

export const structureReadingUsageSchema = z
  .object({
    model: z.string().nullable(),
    inputTokens: z.number().int().nonnegative().nullable(),
    outputTokens: z.number().int().nonnegative().nullable(),
    /** The provider's reported cost; null when unknown (a subscription or local route). */
    costUsd: z.number().nonnegative().nullable(),
    seconds: z.number().nonnegative()
  })
  .strict();

export const structureReadingResultSchema = z.discriminatedUnion("ok", [
  z
    .object({
      ok: z.literal(true),
      /**
       * The model's divisions, in the shape `previewFileStructure` and `getStructure` give the
       * editor: each carries evidence of kind `ai-proposal` (source: the model) and
       * `metadata.derivedFrom: "ai-proposal"`, so a structure saved with them says who read it.
       */
      divisions: z.array(DocumentDivisionCandidateSchema),
      /** The boundaries of the same Markdown with these divisions (`structureBoundaries`). */
      boundaries: documentStructureViewSchema.shape.boundaries,
      /** `structure.proposal.*` codes of what the code repaired or dropped. */
      warnings: z.array(z.string()),
      /** The model's own short note (at most 200 characters) and confidence. */
      note: z.string(),
      /** The language the note was asked in: the content language. */
      noteLanguage: z.string().min(1),
      confidence: z.enum(["high", "medium", "low"]),
      /** Lines the answer named that the code dropped, and units it made navigation only. */
      rejectedLines: z.number().int().nonnegative(),
      demotedLines: z.number().int().nonnegative(),
      /** The titles of those lines where the sheet printed one (at most 20, 120 characters each). */
      rejectedTitles: z.array(z.string().min(1).max(120)).max(20),
      demotedTitles: z.array(z.string().min(1).max(120)).max(20),
      usage: structureReadingUsageSchema
    })
    .strict(),
  z
    .object({
      ok: z.literal(false),
      reason: structureReadingFailureReasonSchema,
      /**
       * Why the call failed, when the provider's error says it reliably (`call_failed` only): the
       * network did not answer, the sign-in was refused, a rate limit, the provider out, too slow.
       */
      cause: structureReadingCallCauseSchema.optional(),
      /** Null when no call was made or none answered. */
      usage: structureReadingUsageSchema.nullable()
    })
    .strict()
]);
export type StructureReadingOrigin = z.infer<typeof structureReadingOriginSchema>;
export type StructureReadingDescribeInput = z.infer<typeof structureReadingDescribeInputSchema>;
export type StructureReadingRequestInput = z.infer<typeof structureReadingRequestInputSchema>;
export type StructureReadingCancelInput = z.infer<typeof structureReadingCancelInputSchema>;
export type StructureReadingUnavailableReason = z.infer<
  typeof structureReadingUnavailableReasonSchema
>;
export type StructureReadingFailureReason = z.infer<typeof structureReadingFailureReasonSchema>;
export type StructureReader = z.infer<typeof structureReaderSchema>;
export type StructureReadingDescription = z.infer<typeof structureReadingDescriptionSchema>;
export type StructureReadingUsage = z.infer<typeof structureReadingUsageSchema>;
export type StructureReadingResult = z.infer<typeof structureReadingResultSchema>;

export const processingRequestSchema = z
  .object({
    plan: ProcessingPlanRequestSchema,
    runKind: z.enum(["initial", "missing_stages", "reingestion"]),
    trigger: z.enum(["library_action", "interactive_import", "integration", "recovery"]).optional()
  })
  .strict();

export const processingQueueResultSchema = z
  .object({
    batchId: z.string().uuid(),
    queued: z.array(
      z
        .object({
          sourceItemId: z.string().uuid(),
          documentId: z.string().uuid(),
          ingestionRunId: z.string().uuid(),
          jobId: z.string().uuid().nullable()
        })
        .strict()
    )
  })
  .strict();

export const sourceSuggestionSchema = z
  .object({
    id: z.string().uuid(),
    title: z.string().min(1),
    type: SourceItemTypeSchema
  })
  .strict();

export const sourceLookupInputSchema = z
  .object({
    query: z.string().trim().min(1).max(200),
    sourceTypes: z.array(SourceItemTypeSchema).max(11).default([])
  })
  .strict();

export const jobRecordSchema = z
  .object({
    labelResult: z
      .object({ updated: z.number().int().nonnegative(), contentLanguage: languageCodeSchema })
      .nullable()
      .optional(),
    id: z.string().uuid(),
    type: z.string().min(1),
    status: z.enum(["queued", "running", "succeeded", "failed", "canceled"]),
    progress: z.number().min(0).max(1),
    attempts: z.number().int().nonnegative(),
    maxAttempts: z.number().int().positive(),
    canCancel: z.boolean(),
    canRetry: z.boolean(),
    canDelete: z.boolean().default(false),
    error: z.string().nullable(),
    errorHistory: z
      .array(
        z
          .object({
            message: z.string().min(1),
            stage: z.string().min(1),
            attempt: z.number().int().nonnegative(),
            occurredAt: z.string().datetime()
          })
          .strict()
      )
      .default([]),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
    /** When a queued job may start: one due later than the Gardener's horizon is scheduled, not waiting. */
    runAfter: z.string().datetime().optional(),
    /** The class of the blocker that set a queued job aside (D5, D7): it is on hold, whatever its time. */
    blockedClass: z.string().min(1).nullable().optional(),
    aiExecution: z
      .object({
        provider: z.string().min(1),
        modelId: z.string().min(1),
        reasoningLevel: AiReasoningLevelSchema.nullable()
      })
      .strict()
      .nullable(),
    source: z
      .object({
        id: z.string().uuid(),
        title: z.string().min(1),
        type: SourceItemTypeSchema,
        origin: z.string().min(1)
      })
      .strict()
      .nullable()
      .optional(),
    ingestionRun: z
      .object({
        id: z.string().uuid(),
        batchId: z.string().uuid().nullable().default(null),
        status: z.enum(["pending", "running", "succeeded", "failed", "canceled"]),
        currentStage: z.string().min(1),
        effectiveStages: z.array(z.string()).default([]),
        stagesCheckpoint: z.record(z.string(), z.unknown())
      })
      .strict()
      .nullable()
      .optional()
  })
  .strict();

export const jobsClearResultSchema = z
  .object({
    deletedCount: z.number().int().nonnegative()
  })
  .strict();

export const libraryResetResultSchema = z
  .object({
    deletedSources: z.number().int().nonnegative(),
    deletedAtomicNotes: z.number().int().nonnegative(),
    deletedFiles: z.number().int().nonnegative(),
    failedFiles: z.number().int().nonnegative()
  })
  .strict();

export const sourceDeletionResultSchema = z
  .object({
    deletedSources: z.number().int().nonnegative(),
    deletedAtomicNotes: z.number().int().nonnegative(),
    deletedFiles: z.number().int().nonnegative(),
    failedFiles: z.number().int().nonnegative(),
    graphCleanupFailed: z.boolean()
  })
  .strict();

export const sourceUrlPreviewInputSchema = z
  .object({ type: z.enum(["WebArticle", "Video"]), url: z.string().url().max(4000) })
  .strict();
export const sourceUrlPreviewSchema = z
  .object({
    draft: SourceDescriptorDraftSchema,
    markdown: z.string().max(20_000_000),
    /**
     * A video's captions (F7): read, none listed, or refused by the platform for now ("blocked",
     * HTTP 429), with the transcript's paragraphs alone ("" without them).
     */
    transcript: z
      .object({ status: z.enum(["read", "none", "blocked"]), text: z.string().max(20_000_000) })
      .strict()
      .optional()
  })
  .strict();
export const sourceEditInputSchema = z
  .object({
    sourceItemId: z.string().uuid(),
    expectedUpdatedAt: z.string().datetime(),
    descriptor: SourceDescriptorSchema,
    content: z
      .object({
        documentId: z.string().uuid().nullable(),
        markdown: z.string().min(1).max(20_000_000)
      })
      .strict()
      .optional()
  })
  .strict();
export const sourceEditResultSchema = z
  .object({
    sourceItemId: z.string().uuid(),
    documentId: z.string().uuid().nullable(),
    contentChanged: z.boolean()
  })
  .strict();
export type SourceEditInput = z.infer<typeof sourceEditInputSchema>;
/** "Reconverter do original" (F7): the source's stored original converted again; the page saves it. */
export const sourceReconvertInputSchema = z.object({ sourceItemId: z.string().uuid() }).strict();
export const sourceReconvertResultSchema = z
  .object({ markdown: z.string().min(1).max(20_000_000) })
  .strict();
export type SourceReconvertResult = z.infer<typeof sourceReconvertResultSchema>;
/** "Ajustar transcrição" (F7): a video transcript's paragraphs, tidied by the writing model. */
export const transcriptTidyInputSchema = z
  .object({
    sourceItemId: z.string().uuid(),
    text: z.string().min(1).max(400_000),
    language: z.string().min(1).max(35)
  })
  .strict();
export const transcriptTidyResultSchema = z
  .object({
    text: z.string().min(1).max(800_000),
    passages: z.number().int().positive(),
    kept: z.number().int().nonnegative()
  })
  .strict();
export type TranscriptTidyResult = z.infer<typeof transcriptTidyResultSchema>;

export const atomicNoteViewSchema = z
  .object({
    ownership: z.enum(["source", "knowledge"]).default("source"),
    supersessionStatus: z.string().default("current"),
    id: z.string().uuid(),
    title: z.string().min(1),
    bodyMarkdown: z.string().min(1),
    ideaStatement: z.string().min(1),
    language: z.string().min(1),
    status: z.enum(["active", "pending_review", "approved", "rejected", "archived"]),
    sourceItemId: z.string().uuid(),
    sourceSpanId: z.string().uuid().nullable(),
    evidenceChunkId: z.string().uuid(),
    generationModel: z.string().min(1),
    generationPromptVersion: z.string().min(1),
    /** A person edited the note: it is theirs and automation leaves it alone. */
    humanProtected: z.boolean(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime()
  })
  .strict();

export const sourceRelationsInputSchema = z
  .object({
    relationId: z.string().uuid().optional(),
    sourceItemId: z.string().uuid(),
    targetSourceItemId: z.string().uuid().nullable().default(null),
    offset: z.number().int().min(0).max(1_000_000).default(0),
    limit: z.number().int().min(1).max(100).default(30)
  })
  .strict();
export const sourceRelationsPageSchema = SourceRelationsPageSchema;
export const sourceRelationReviewSchema = SourceRelationReviewInputSchema;

export const sourceDocumentInputSchema = z
  .object({ sourceItemId: z.string().uuid(), documentId: z.string().uuid() })
  .strict();
export const sourceDocumentSchema = z.object({ title: z.string(), markdown: z.string() }).strict();
export const sourceDetailSchema = z
  .object({
    history: z
      .array(
        z.object({
          id: z.string().uuid(),
          title: z.string(),
          createdAt: z.string().datetime(),
          isCurrent: z.boolean()
        })
      )
      .default([]),
    breadcrumbs: z.array(z.object({ id: z.string().uuid(), title: z.string() })).default([]),
    parentSourceItemId: z.string().uuid().nullable().default(null),
    id: z.string().uuid(),
    type: SourceItemTypeSchema,
    title: z.string().min(1),
    subtitle: z.string().nullable(),
    sourceUri: z.string().nullable(),
    language: z.string().min(1),
    summary: z.string().nullable(),
    metadata: z.record(z.string(), z.unknown()),
    updatedAt: z.string().datetime(),
    assets: z.array(
      z
        .object({
          id: z.string().uuid(),
          originalFileName: z.string().min(1),
          mimeType: z.string().min(1),
          role: z.string().min(1)
        })
        .strict()
    ),
    documents: z.array(
      z
        .object({
          id: z.string().uuid(),
          title: z.string().min(1),
          canonicalMarkdown: z.string(),
          language: z.string().min(1),
          chunks: z.array(
            z
              .object({
                id: z.string().uuid(),
                content: z.string(),
                chunkIndex: z.number().int().nonnegative(),
                sourceSpanId: z.string().uuid().nullable(),
                // The SourceSpan of the chunk: where it sits in the document Markdown (offsets
                // into `canonicalMarkdown`) and its page, so a citation can highlight it.
                startOffset: z.number().int().nonnegative().nullable().default(null),
                endOffset: z.number().int().nonnegative().nullable().default(null),
                page: z.number().int().positive().nullable().default(null)
              })
              .strict()
          ),
          assets: z.array(
            z
              .object({
                id: z.string().uuid(),
                originalFileName: z.string().min(1),
                mimeType: z.string().min(1),
                role: z.string().min(1)
              })
              .strict()
          )
        })
        .strict()
    ),
    summaries: z.array(
      z
        .object({
          id: z.string().uuid(),
          summary: z.string().min(1),
          provider: z.string().min(1),
          model: z.string().min(1),
          promptVersion: z.string().min(1),
          generatedAt: z.string().datetime()
        })
        .strict()
    ),
    atomicNotes: z.array(atomicNoteViewSchema),
    // "Notas do texto anterior" (MNOTES): the person's kept notes (approved or edited, never
    // archived) whose evidence rests on a text of this source an edit superseded. They are not
    // current, so `atomicNotes` leaves them out; nothing moved or deleted them.
    previousVersionNotes: z
      .array(
        atomicNoteViewSchema
          .extend({
            // The superseded text the note cites, and when that version was saved.
            citedDocumentId: z.string().uuid(),
            citedVersionAt: z.string().datetime()
          })
          .strict()
      )
      .optional(),
    relations: z.array(
      z
        .object({
          id: z.string().uuid(),
          sourceAtomicNoteId: z.string().uuid(),
          targetAtomicNoteId: z.string().uuid(),
          sourceTitle: z.string().min(1),
          targetTitle: z.string().min(1),
          sourceStatus: z.string().min(1),
          targetStatus: z.string().min(1),
          // The pair is sorted by ID; how it reads (F3 D8). `unknown`: linked, with no direction
          // (decision 31b).
          direction: z.enum(["lo_to_hi", "hi_to_lo", "symmetric", "unknown"]),
          relationType: z.string().min(1),
          // Automation's band and the calibration it was decided under (F3 D9, D42): null on a
          // legacy row, which keeps showing its stored score. A v2 row shows a band word instead.
          band: NoteRelationBandSchema.nullable(),
          calibration: NoteRelationCalibrationSchema.nullable(),
          state: NotePageRelationStateSchema,
          finalScore: z.number().min(0).max(1),
          explanation: z.string().min(1)
        })
        .strict()
    )
  })
  .strict();

export const atomicNoteReviewInputSchema = z
  .object({
    expectedUpdatedAt: z.string().datetime().optional(),
    id: z.string().uuid(),
    action: z.enum(["approve", "edit", "discard"]),
    title: z.string().trim().min(1).optional(),
    bodyMarkdown: z
      .string()
      .min(1)
      .refine((value) => Boolean(value.trim()))
      .optional(),
    ideaStatement: z.string().trim().min(1).optional()
  })
  .strict()
  .superRefine((input, context) => {
    if (input.action === "edit" && !input.expectedUpdatedAt)
      context.addIssue({
        code: "custom",
        message: "Edit requires its expected revision.",
        path: ["expectedUpdatedAt"]
      });
    if (
      input.action === "edit" &&
      input.title === undefined &&
      input.bodyMarkdown === undefined &&
      input.ideaStatement === undefined
    ) {
      context.addIssue({ code: "custom", message: "Edit requires content.", path: ["action"] });
    }
  });

export const localEmbeddingLoadStatusSchema = z
  .object({
    state: z.enum(["loading", "ready", "released", "failed"]),
    modelId: z.string().min(1)
  })
  .strict();

export const similarityDebugClearResultSchema = z
  .object({
    deletedCount: z.number().int().nonnegative()
  })
  .strict();

export const aiProviderKindSchema = z.enum(["google", "openai-compatible", "openai-codex"]);
export const aiReasoningLevelSchema = AiReasoningLevelSchema;
const aiModelParameterCapabilitiesSchema = AiModelParameterCapabilitiesSchema;
export const aiModelParametersSchema = AiModelParametersSchema;
export const aiConfigurableTaskSchema = z.enum([
  "embedding",
  "summarization",
  "text-generation",
  "structured-output",
  "knowledge-graph-generation",
  "atomic-note-generation",
  "reranking"
]);
export const aiOutputLanguageSchema = z.union([languageCodeSchema, z.literal("ui")]);
export const aiProviderConfigInputSchema = z
  .object({
    id: z.string().uuid().optional(),
    provider: aiProviderKindSchema,
    displayName: z.string().trim().min(1),
    baseUrl: z.string().url().nullable().optional(),
    apiKey: z.string().min(1).optional(),
    modelId: z.string().trim().min(1),
    capabilities: z.array(AiCapabilitySchema).default([]),
    defaultParameters: aiModelParametersSchema.default({})
  })
  .strict();

export const aiModelDiscoveryInputSchema = z
  .object({
    provider: aiProviderKindSchema,
    baseUrl: z.string().url().nullable().optional(),
    apiKey: z.string().min(1).optional()
  })
  .strict()
  .superRefine((input, context) => {
    if (input.provider !== "openai-codex" && !input.apiKey) {
      context.addIssue({ code: "custom", message: "API key is required.", path: ["apiKey"] });
    }
  });

export const aiModelListSchema = z.array(z.string().min(1));

export const aiProviderConfigSchema = aiProviderConfigInputSchema
  .omit({ apiKey: true })
  .extend({
    id: z.string().uuid(),
    parameterCapabilities: aiModelParameterCapabilitiesSchema,
    secretConfigured: z.boolean(),
    status: z.string().min(1)
  })
  .strict();

export const aiProfileSchema = z
  .object({
    id: z.string().uuid(),
    name: z.string().min(1),
    description: z.string().nullable(),
    isDefault: z.boolean(),
    outputLanguage: aiOutputLanguageSchema,
    providerConfigId: z.string().uuid().nullable(),
    localModelId: z.string().uuid().nullable(),
    modelId: z.string().min(1).nullable(),
    runtime: z.enum(["remote", "gguf", "mlx"]).nullable(),
    capabilities: z.array(AiCapabilitySchema),
    status: z.string().min(1)
  })
  .strict();

export const aiProfileCreateSchema = z
  .object({
    name: z.string().trim().min(1),
    description: z.string().nullable().optional(),
    isDefault: z.boolean().default(false),
    outputLanguage: aiOutputLanguageSchema.default("ui")
  })
  .strict();

export const aiProfileUpdateSchema = z
  .object({
    id: z.string().uuid(),
    name: z.string().trim().min(1).optional(),
    outputLanguage: aiOutputLanguageSchema.optional(),
    providerConfigId: z.string().uuid().nullable().optional(),
    localModelId: z.string().uuid().nullable().optional(),
    modelId: z.string().trim().min(1).nullable().optional(),
    runtime: z.enum(["remote", "gguf", "mlx"]).nullable().optional(),
    capabilities: z.array(AiCapabilitySchema).optional()
  })
  .strict()
  .superRefine((input, context) => {
    const updatesModel =
      input.providerConfigId !== undefined ||
      input.localModelId !== undefined ||
      input.modelId !== undefined ||
      input.runtime !== undefined ||
      input.capabilities !== undefined;
    if (updatesModel) {
      const hasRemote = Boolean(input.providerConfigId);
      const hasLocal = Boolean(input.localModelId);
      if (hasRemote === hasLocal) {
        context.addIssue({
          code: "custom",
          message: "Select exactly one remote or local model.",
          path: ["modelId"]
        });
      }
      if (!input.modelId || !input.runtime || input.capabilities === undefined) {
        context.addIssue({
          code: "custom",
          message: "Model id, runtime and capabilities are required together.",
          path: ["modelId"]
        });
      }
    }
  });

export const aiProfileCloneSchema = z
  .object({
    profileId: z.string().uuid(),
    name: z.string().trim().min(1)
  })
  .strict();

export const aiProfileTaskInputSchema = z
  .object({
    profileId: z.string().uuid(),
    task: aiConfigurableTaskSchema,
    parameters: aiModelParametersSchema.default({})
  })
  .strict();

export const aiProfileTaskSchema = z
  .object({
    profileId: z.string().uuid(),
    task: aiConfigurableTaskSchema,
    parameters: aiModelParametersSchema
  })
  .strict();

export const aiTaskRouteSchema = z
  .object({
    task: aiConfigurableTaskSchema,
    profileId: z.string().uuid()
  })
  .strict();

/** What can be routed from Settings: the five workload classes, or the generative judge row. */
export const aiClassRouteTargetSchema = z.union([AiClassIdSchema, z.literal("judge")]);
export const aiClassTestSchema = z
  .object({
    /** `none`: the class intentionally has no model (Cloud without a ranker). */
    state: z.enum(["untested", "passed", "failed", "none"]),
    model: z.string().nullable(),
    ms: z.number().int().nonnegative().nullable(),
    at: z.string().nullable(),
    /** A localized error key, or a short redacted reason. */
    error: z.string().nullable()
  })
  .strict();
export const aiClassRouteSchema = z
  .object({
    id: AiClassIdSchema,
    profileId: z.string().uuid().nullable(),
    profileName: z.string().nullable(),
    modelId: z.string().nullable(),
    runtime: z.enum(["remote", "gguf", "mlx"]).nullable(),
    remote: z.boolean(),
    test: aiClassTestSchema
  })
  .strict();
export const aiJudgeRouteSchema = z
  .object({
    profileId: z.string().uuid().nullable(),
    profileName: z.string().nullable(),
    modelId: z.string().nullable(),
    runtime: z.enum(["remote", "gguf", "mlx"]).nullable(),
    remote: z.boolean(),
    /** The remote provider's display name, for the disclosure of what is sent. */
    providerName: z.string().nullable(),
    /** The four generative-decide routes all exist and name the same profile. */
    routed: z.boolean(),
    /** Null while the library has no preset or choice: the derived mode applies. */
    deciderMode: NoteDeciderModeSchema.nullable(),
    test: aiClassTestSchema
  })
  .strict();
/**
 * The structure reading's reader: its own route (`op:structure_proposal`) when the person chose one,
 * else Quick writing's model, which it follows by default. The model fields name the reader in use.
 */
export const aiStructureRouteSchema = z
  .object({
    /** The profile chosen for the reading; null while it follows Quick writing. */
    profileId: z.string().uuid().nullable(),
    profileName: z.string().nullable(),
    modelId: z.string().nullable(),
    runtime: z.enum(["remote", "gguf", "mlx"]).nullable(),
    remote: z.boolean(),
    /** The remote provider's display name, for the disclosure of what is sent. */
    providerName: z.string().nullable()
  })
  .strict();
export const aiClassRoutesSchema = z
  .object({
    preset: AiPresetModeSchema.nullable(),
    presets: z.array(
      z
        .object({
          id: AiPresetIdSchema,
          available: z.boolean(),
          reason: z.literal("local_requires_apple_silicon").nullable()
        })
        .strict()
    ),
    classes: z.array(aiClassRouteSchema),
    judge: aiJudgeRouteSchema,
    /** The structure reading's reader (Settings › "Structure reading"). */
    structure: aiStructureRouteSchema
  })
  .strict();
export const aiApplyPresetInputSchema = z
  .object({
    preset: z.union([AiPresetIdSchema, z.literal("custom")]),
    /** Test one call per class after seeding (the default); the settings view tests them one by one. */
    test: z.boolean().default(true)
  })
  .strict();
export const aiApplyPresetResultSchema = z
  .object({
    applied: z.boolean(),
    /** Why nothing was written: a model the preset needs is not installed or configured. */
    blocked: z.array(
      z
        .object({
          /** The class or judge that lacks a model; null when the whole preset is unavailable. */
          route: aiClassRouteTargetSchema.nullable(),
          reason: z.enum(["model_missing", "no_remote_profile", "local_requires_apple_silicon"]),
          catalogId: z.string().nullable(),
          /** The model's display name, for the message that asks to install it. */
          modelName: z.string().nullable()
        })
        .strict()
    ),
    view: aiClassRoutesSchema
  })
  .strict();
export const aiTestClassRouteInputSchema = z.object({ route: aiClassRouteTargetSchema }).strict();
export const aiSetClassRouteInputSchema = z
  .object({ route: aiClassRouteTargetSchema, profileId: z.string().uuid() })
  .strict();
/** Points the structure reading at a writing profile, or (null) back to Quick writing's. */
export const aiSetStructureReaderInputSchema = z
  .object({ profileId: z.string().uuid().nullable() })
  .strict();
export const aiSetDeciderModeInputSchema = z
  .object({ mode: NoteDeciderModeSchema.nullable() })
  .strict();

/**
 * The opt-in OpenAI Decisions decider (F3 plan decision 30). The renderer sends the OpenAI Platform
 * key once, when the person saves it, and never receives it back: every answer is the status.
 */
export const aiDecisionsStatusSchema = DecisionsStatusSchema;
export const aiDecisionsSetEnabledInputSchema = z.object({ enabled: z.boolean() }).strict();
export const aiDecisionsSaveKeyInputSchema = z
  .object({ apiKey: z.string().trim().min(16).max(400) })
  .strict();
export type AiDecisionsStatus = z.infer<typeof aiDecisionsStatusSchema>;

export const localModelStatusSchema = z.enum([
  "not_downloaded",
  "downloading",
  "verifying",
  "ready",
  "failed",
  "removing"
]);

export const localModelRecommendedParametersSchema = z
  .object({
    reasoning: aiModelParametersSchema.optional(),
    nonReasoning: aiModelParametersSchema.optional()
  })
  .strict()
  .refine((presets) => presets.reasoning !== undefined || presets.nonReasoning !== undefined, {
    message: "At least one recommended parameter preset is required."
  });

export const localModelViewSchema = z
  .object({
    id: z.string().uuid(),
    catalogId: z.string().min(1),
    modelId: z.string().min(1),
    displayName: z.string().min(1),
    family: z.string().min(1),
    variant: z.string().min(1),
    repository: z.string().min(1),
    revision: z.string().min(1),
    runtime: z.enum(["gguf", "mlx"]),
    format: z.string().min(1),
    quantization: z.string().min(1),
    capabilities: z.array(AiCapabilitySchema),
    parameterCapabilities: aiModelParameterCapabilitiesSchema,
    defaultParameters: aiModelParametersSchema,
    recommendedParameters: localModelRecommendedParametersSchema.nullable(),
    minimumMemoryBytes: z.number().int().nonnegative(),
    recommendedMemoryBytes: z.number().int().nonnegative(),
    expectedSizeBytes: z.number().int().nonnegative(),
    installedSizeBytes: z.number().int().nonnegative(),
    licenseName: z.string().min(1),
    licenseUrl: z.string().url(),
    requiresLicenseAcceptance: z.boolean(),
    licenseAccepted: z.boolean(),
    status: localModelStatusSchema,
    compatible: z.boolean(),
    compatibilityReason: z.enum(["compatible", "unsupported_platform", "insufficient_memory"]),
    profilesUsing: z.array(z.string()),
    lastError: z.string().nullable(),
    download: z
      .object({
        jobId: z.string().uuid(),
        currentFile: z.string().nullable(),
        downloadedBytes: z.number().int().nonnegative(),
        totalBytes: z.number().int().nonnegative(),
        bytesPerSecond: z.number().int().nonnegative(),
        etaSeconds: z.number().int().nonnegative().nullable()
      })
      .strict()
      .nullable()
  })
  .strict();

/** Read-only readiness of installed models: never synchronizes the catalog. */
export const localModelStatusEntrySchema = z
  .object({ id: z.string().uuid(), status: localModelStatusSchema })
  .strict();

export const localModelDefaultsInputSchema = z
  .object({
    localModelId: z.string().uuid(),
    defaultParameters: aiModelParametersSchema
  })
  .strict();

export const localModelDownloadInputSchema = z
  .object({
    catalogId: z.string().min(1),
    acceptLicense: z.boolean().default(false)
  })
  .strict();

export const repositoryTokenInputSchema = z.object({ token: z.string().min(1) }).strict();

export const backupResultSchema = z
  .object({
    path: z.string().min(1),
    createdAt: z.string().datetime(),
    included: z.array(z.enum(["database", "obsidian", "uploadedFiles"])),
    /** True when a test restore of the dump matched the snapshot counts (see `BackupVerifier`). */
    verified: z.boolean()
  })
  .strict();

export const integrationGatewayStatusSchema = z
  .object({
    state: z.enum(["stopped", "starting", "ready", "failed"]),
    host: z.literal("127.0.0.1"),
    port: z.number().int().positive().nullable(),
    baseUrl: z.string().url().nullable()
  })
  .strict();

export const integrationPairingInputSchema = z
  .object({
    clientType: z.enum(["chrome-extension", "obsidian-plugin"]),
    displayName: z.string().trim().min(1).max(120)
  })
  .strict();

export const integrationPairingResultSchema = z
  .object({
    clientId: z.string().uuid(),
    token: z.string().min(32)
  })
  .strict();

export const integrationClientSchema = z
  .object({
    id: z.string().uuid(),
    clientType: z.string().min(1),
    displayName: z.string().min(1),
    scopes: z.array(z.string()),
    capabilities: z.array(z.string()),
    contractVersion: z.string().min(1),
    status: z.enum(["paired", "revoked", "disabled"]),
    lastSeenAt: z.date().nullable(),
    createdAt: z.date(),
    updatedAt: z.date()
  })
  .strict();

export type DatabaseLifecycleState = z.infer<typeof databaseLifecycleStateSchema>;
export type DatabaseStatus = z.infer<typeof databaseStatusSchema>;
export type DatabaseStatusMessageKey = z.infer<typeof databaseStatusMessageKeySchema>;
export type ThemeMode = z.infer<typeof themeModeSchema>;
export type AppSettings = z.infer<typeof appSettingsSchema>;
export type AppSettingsUpdate = z.infer<typeof appSettingsUpdateSchema>;
export type StorageSettings = z.infer<typeof storageSettingsSchema>;
export type StorageSettingsUpdate = z.infer<typeof storageSettingsUpdateSchema>;
export type SystemInfo = z.infer<typeof systemInfoSchema>;
export type DuplicatePolicy = z.infer<typeof duplicatePolicySchema>;
export type ManualIngestionInput = z.infer<typeof manualIngestionInputSchema>;
export type FileImportInput = z.infer<typeof fileImportInputSchema>;
export type ContainerSourceInput = z.infer<typeof containerSourceInputSchema>;
export type DuplicateCheckInput = z.infer<typeof duplicateCheckInputSchema>;
export type DuplicateCandidate = z.infer<typeof duplicateCandidateSchema>;
export type FileMetadataExtractionInput = z.infer<typeof fileMetadataExtractionInputSchema>;
export type FileMetadataExtractionResult = z.infer<typeof fileMetadataExtractionResultSchema>;
export type FileImportProgress = z.infer<typeof fileImportProgressSchema>;
export type MetadataEnrichmentInput = z.infer<typeof metadataEnrichmentInputSchema>;
export type EnrichmentCandidate = z.infer<typeof EnrichmentCandidateSchema>;
export type EnrichmentCoverResult = z.infer<typeof enrichmentCoverResultSchema>;
export type IngestionResult = z.infer<typeof ingestionResultSchema>;
export type DocumentStructureView = z.infer<typeof documentStructureViewSchema>;
export type StructureConfirmInput = z.infer<typeof structureConfirmInputSchema>;
export type StructureSaveInput = z.infer<typeof structureSaveInputSchema>;
export type ProcessingRequest = z.infer<typeof processingRequestSchema>;
export type ProcessingQueueResult = z.infer<typeof processingQueueResultSchema>;
export type SourceSuggestion = z.infer<typeof sourceSuggestionSchema>;
export type JobRecord = z.infer<typeof jobRecordSchema>;
export type JobsClearResult = z.infer<typeof jobsClearResultSchema>;
export type LibraryResetResult = z.infer<typeof libraryResetResultSchema>;
export type SourceDeletionResult = z.infer<typeof sourceDeletionResultSchema>;
export type LocalEmbeddingLoadStatus = z.infer<typeof localEmbeddingLoadStatusSchema>;
export type SourceDetail = z.infer<typeof sourceDetailSchema>;
export type AtomicNoteView = z.infer<typeof atomicNoteViewSchema>;
export type AtomicNoteReviewInput = z.infer<typeof atomicNoteReviewInputSchema>;
export type AiProviderConfigInput = z.infer<typeof aiProviderConfigInputSchema>;
export type AiProviderConfig = z.infer<typeof aiProviderConfigSchema>;
export type AiModelDiscoveryInput = z.infer<typeof aiModelDiscoveryInputSchema>;
export type AiProfile = z.infer<typeof aiProfileSchema>;
export type AiProfileCreate = z.infer<typeof aiProfileCreateSchema>;
export type AiProfileUpdate = z.infer<typeof aiProfileUpdateSchema>;
export type AiProfileTaskInput = z.infer<typeof aiProfileTaskInputSchema>;
export type AiProfileTask = z.infer<typeof aiProfileTaskSchema>;
export type AiTaskRoute = z.infer<typeof aiTaskRouteSchema>;
export type AiClassRouteTarget = z.infer<typeof aiClassRouteTargetSchema>;
export type AiClassTest = z.infer<typeof aiClassTestSchema>;
export type AiClassRoute = z.infer<typeof aiClassRouteSchema>;
export type AiJudgeRoute = z.infer<typeof aiJudgeRouteSchema>;
export type AiClassRoutes = z.infer<typeof aiClassRoutesSchema>;
export type AiApplyPresetInput = z.input<typeof aiApplyPresetInputSchema>;
export type AiApplyPresetResult = z.infer<typeof aiApplyPresetResultSchema>;
export type AiSetClassRouteInput = z.infer<typeof aiSetClassRouteInputSchema>;
export type AiStructureRoute = z.infer<typeof aiStructureRouteSchema>;
export type AiConfigurableTask = z.infer<typeof aiConfigurableTaskSchema>;
export type AiModelParameters = z.infer<typeof aiModelParametersSchema>;
export type AiModelParameterCapabilities = z.infer<typeof aiModelParameterCapabilitiesSchema>;
export type LocalModelView = z.infer<typeof localModelViewSchema>;
export type LocalModelStatusEntry = z.infer<typeof localModelStatusEntrySchema>;
export type LocalModelDownloadInput = z.infer<typeof localModelDownloadInputSchema>;
export type BackupResult = z.infer<typeof backupResultSchema>;
export type IntegrationGatewayStatus = z.infer<typeof integrationGatewayStatusSchema>;
export type IntegrationPairingInput = z.infer<typeof integrationPairingInputSchema>;
export type IntegrationPairingResult = z.infer<typeof integrationPairingResultSchema>;
export type IntegrationClient = z.infer<typeof integrationClientSchema>;
export type ObsidianSyncStatus = z.infer<typeof obsidianSyncStatusSchema>;
export type WindowNavigationDirection = z.infer<typeof windowNavigationDirectionSchema>;

export const defaultAppSettings = {
  contentLanguage: "en",
  themeMode: "dark",
  graphWheelZoomSensitivity: 1,
  navigationCollapsed: false,
  debugMode: false,
  debugFullCapture: false,
  metadataEnrichmentEnabled: true,
  keepLocalEmbeddingModelsLoaded: true,
  relationCalibrationSample: false,
  bookMetadataProvider: "auto",
  summaryMinimumWordCount: 40,
  ...recommendedMatchingConfiguration,
  matchingPresets: [],
  activeMatchingPresetId: recommendedMatchingPresetId
} satisfies Omit<AppSettingsUpdate, "language">;

export const defaultStorageSettings = {
  obsidianVaultPath: null,
  managedRoot: "Memora",
  obsidianSyncEnabled: false,
  obsidianSyncPaused: false,
  uploadCopiesEnabled: false,
  uploadCopiesFolderPath: null
} satisfies StorageSettingsUpdate;

export interface DesktopApi {
  /**
   * Subscribes to one type of the typed push events (`app-events.ts`); the handler only receives
   * payloads that matched the schema in the preload. Returns what stops listening.
   */
  onAppEvent: <T extends AppEventType>(type: T, handler: AppEventHandler<T>) => () => void;
  /** The six Knowledge controls (F4 D13, Settings › Knowledge). */
  knowledgeControls: {
    /** The controls as stored, every field with its default (autonomy, cap, pause, shape, power). */
    get: () => Promise<KnowledgeControls>;
    /**
     * Changes any subset and answers the controls after it. A change of the tree shape proposes a
     * rebuild for review (never applied by itself); the others take effect on the next claim.
     */
    update: (change: KnowledgeControlsUpdate) => Promise<KnowledgeControls>;
  };
  budget: {
    /** What an import plan of this many chunks would cost on the writer's route (F4 D14). */
    estimateImport: (input: ImportEstimateInput) => Promise<ImportEstimate>;
    /** The budget's meters now: the month's spend against the cap, the day's subscription calls. */
    snapshot: () => Promise<BudgetSnapshot>;
    /** Continues remote background work past the pause share for the rest of the month (D14). */
    continue: () => Promise<BudgetSnapshot>;
  };
  gardener: {
    /**
     * The Gardener's status now (F4 D27, spec 3.8): its state, the highest hold when there is one
     * (class and reason), the parameters of its sentence, the coverage of the library, the time
     * left and what the person can do. The same snapshot is pushed as `gardener.status` on change;
     * `statusSentence()` from `@app/domain` renders it for a locale.
     */
    status: () => Promise<GardenerStatusSnapshot>;
  };
  hardware: {
    /**
     * This machine's hardware profile (an allowlist: platform, architecture, Rosetta, CPU, memory,
     * GPU, Apple working set, NPU), the free disk space now, and the setup recommended for it with
     * the informative price of each preset (F4 D32; decisions 25 and 26: only today's models).
     * `{ refresh: true }` probes again ("Re-detect"). The profile never leaves the device.
     */
    profile: (input?: HardwareProfileInput) => Promise<HardwareProfileResult>;
  };
  prompts: { command: (input: PromptCommand) => Promise<unknown> };
  /** Ask with a stored Question (F5 D14): asking and canceling; the answer arrives as events. */
  questions: QuestionsApi;
  objects: ObjectsApi & {
    /** Where an object is (primary path, other placements, citations); null when it does not exist. */
    locate: (input: ObjectLocateInput) => Promise<ObjectLocateResult | null>;
    /**
     * The bounded local graph around a note (F3 D43, R30): the note, its strongest related notes
     * and, at depth 2, theirs, with every shown relation among them (suggestions marked); null
     * when the note does not exist. Without AI.
     */
    neighborhood: (input: ObjectNeighborhoodInput) => Promise<ObjectNeighborhood | null>;
  };
  /** Note pages: one read-only read of everything a page shows, and further pages of relations. */
  notes: {
    page: (input: z.input<typeof NotePageInputSchema>) => Promise<NotePage | null>;
    relations: (input: z.input<typeof NoteRelationsInputSchema>) => Promise<NotePageRelations>;
  };
  /** Relations between notes or sources: their explanation, written when the owner opens one. */
  relations: {
    /**
     * The current explanation, written now when there is none; the veto when the writer found the
     * notes unrelated (the relation is withdrawn); `unrelated` when it found them so but the
     * relation stays (a human verdict, an earlier version): no explanation is available. Both
     * verdicts are cached with the relation, so a later open asks nobody. Null when the relation is
     * gone. A request with a `requestId` also receives the text as it is written, as
     * `explanation.delta` events on the bus.
     */
    explain: (input: RelationExplainInput) => Promise<RelationExplainOutcome | null>;
    /**
     * Stops the explanation being written; resolves true when one was stopped. With the `requestId`
     * of the request, only that card stops waiting: the call goes on while another card waits for it.
     */
    cancelExplain: (input: RelationExplainInput) => Promise<boolean>;
    /**
     * The owner keeps or removes a suggested or withdrawn note relation (F3 D15). The verdict is
     * final in both directions: it answers the verdict that stands, with `changed` false when the
     * relation already had one. Null when the relation is gone.
     */
    review: (input: RelationReviewInput) => Promise<RelationReviewResult | null>;
    /**
     * The current explanation of a source relation, written now when there is none; null when
     * there is none to write (rejected, gone, without current evidence or with stored prose).
     */
    explainSource: (input: RelationExplainInput) => Promise<RelationExplanationResult | null>;
    /** Stops the source relation's explanation being written; true when one was stopped. */
    cancelExplainSource: (input: RelationExplainInput) => Promise<boolean>;
    /** The relation branch of one object for the Map and the Ask panel (F5 D19); read-only, no AI. */
    branch: RelationsBranchApi["branch"];
    /**
     * The whole library's note graph for Map › Grafo's "Todos os ramos" and "Globo 3D" (F7): every
     * current note with its topic, the live topics and the shown relations, bounded; null without
     * an active tree. Read-only, no AI.
     */
    library: RelationsLibraryApi["library"];
  };
  /**
   * The topic tree (docs/plan.md F2): reads without AI, human operations through the engine, and a
   * push after each committed change. A read answers null when the object is gone.
   */
  topics: {
    /** The children of a topic (the root's when `parentId` is null), with its own leaves on request. */
    tree: (input?: TopicTreeInput) => Promise<TopicTree | null>;
    /** The root-to-topic path; a retired topic resolves to its successor. */
    path: (input: TopicPathInput) => Promise<TopicPath | null>;
    /** The Topic page: a deterministic map of content. */
    page: (input: TopicPageInput) => Promise<TopicPage | null>;
    /** Pages of a topic's leaves, directly on it or in its whole subtree. */
    notes: (input: TopicNotesInput) => Promise<TopicNotes | null>;
    /** The cells of the tree (or one branch) with the shape verdict. */
    shape: (input?: TopicShapeInput) => Promise<TopicShape | null>;
    /** A textual before and after of one change-set. */
    changeSet: (input: TopicChangeSetInput) => Promise<TopicChangeSet | null>;
    /** One human operation, applied as one change-set (errors: `topics.errors.*`). */
    mutate: (input: TopicMutation) => Promise<TopicMutationResult>;
    undo: (input: TopicUndoInput) => Promise<TopicUndoResult>;
    /** Applies or dismisses a proposal that waits for the owner. */
    review: (input: TopicReviewInput) => Promise<TopicReviewResult>;
    status: () => Promise<TopicsStatus>;
    /** Re-embeds the library after the embedding space changed. */
    reembed: (input: TopicReembedInput) => Promise<TopicReembedResult>;
    /** The topic's overview: the cached one, or one written now (`force`: Update). Only writing calls AI. */
    overview: (input: TopicOverviewInput) => Promise<TopicOverviewState>;
    /** Stops the overview being written for a topic; true when one was stopped. */
    cancelOverview: (input: TopicOverviewCancelInput) => Promise<boolean>;
    /** Daily arrivals per topic over the last days, for Home's growth (F5 D20); read-only. */
    history: TopicsHistoryApi["history"];
    /** Every live topic's hue index (T233 round 3): one source of a topic's hue for every lens. */
    hues: TopicsHuesApi["hues"];
    /** The whole tree as a map with relief (the Atlas lens, F7); read-only, computed on each read. */
    atlas: TopicsAtlasApi["atlas"];
  };
  /**
   * Change-sets of every store (F4 D10): the topic engine's, relation passes and overview writes,
   * read through one view; each store undoes and reviews its own exactly. Errors: `changes.errors.*`
   * (and `topics.errors.*` from the topic engine).
   */
  changes: {
    /** Newest first, by kind, status or risk; `nextCursor` continues the page. */
    list: (input?: ChangesListInput) => Promise<ChangesList>;
    /** Undoes one change-set exactly, or names what blocks it. */
    undo: (input: ChangesUndoInput) => Promise<ChangesUndoResult>;
    /** Applies or dismisses a change-set that waits for the owner. */
    review: (input: ChangesReviewInput) => Promise<ChangesReviewResult>;
    /** A bounded before and after (the icicle diff and its table); null when it is gone. */
    diff: (input: ChangesDiffInput) => Promise<ChangesDiff | null>;
    /** The change-sets that touched one object, newest first, at most twenty (the History tab). */
    forObject: ChangesObjectApi["forObject"];
  };
  /**
   * The Inbox (F4 D29): the one place for human judgment, a read model over the stores. Items come
   * by risk (high first) then age; every verb goes through the store's own writer and persists
   * there. Pushed as `inbox.changed` (counts) when the open items change. Errors: `inbox.errors.*`.
   */
  inbox: {
    /** A page of open items; `nextCursor` continues it. */
    list: (input?: InboxListInput) => Promise<InboxList>;
    /** The open items by kind and by risk. */
    counts: () => Promise<InboxCounts>;
    /** Carries one verb out (apply or keep, dismiss or remove, retry) or takes the last one back. */
    act: (input: InboxActInput) => Promise<InboxActResult>;
    /** The items closed since an instant, newest first, with the exact total ("Resolvidas hoje"; F6 FU-10). */
    resolved: InboxResolvedApi["resolved"];
  };
  /** The source search of the Ask and Obsidian scope pickers. */
  wiki: {
    search: (
      input: z.input<typeof import("@app/domain").WikiQuerySchema>
    ) => Promise<z.infer<typeof WikiResultsSchema>>;
  };
  system: {
    getInfo: () => Promise<SystemInfo>;
    subscribeNavigation: (listener: (direction: WindowNavigationDirection) => void) => () => void;
  };
  /** The application menu lives in the main process; the renderer receives its commands. */
  menu: {
    subscribeCommand: (listener: (command: AppMenuCommand) => void) => () => void;
    /** The menu follows the interface language the renderer shows. */
    setLanguage: (language: z.infer<typeof languageCodeSchema>) => Promise<void>;
  };
  /** Local, non-telemetry record of the objects that were opened (recents and pins). */
  viewHistory: {
    record: (input: ViewHistoryRecordInput) => Promise<ViewHistoryEntry>;
    list: (input?: ViewHistoryListInput) => Promise<ViewHistoryEntry[]>;
    setPinned: (address: string, pinned: boolean) => Promise<ViewHistoryEntry | null>;
    /** Forgets every unpinned entry; pins stay. Resolves with the number of entries removed. */
    clear: () => Promise<number>;
  };
  database: {
    getStatus: () => Promise<DatabaseStatus>;
    start: () => Promise<DatabaseStatus>;
  };
  /** The first run (F4 D31): whether its full-window view is due, and how it ended. */
  onboarding: {
    state: () => Promise<OnboardingState>;
    /** Records that the three steps were finished or skipped; the first record stays. */
    finish: (input: OnboardingFinishInput) => Promise<OnboardingState>;
    /**
     * The person unticked the local ranker on the tier card: the first run installs none for this
     * library (F7). Sent before the preset, which would otherwise start the first-run ranker.
     */
    declineRanker: () => Promise<void>;
  };
  settings: SettingsDescribeApi & {
    getGoogleBooksKeyStatus: () => Promise<{ configured: boolean }>;
    updateGoogleBooksKey: (input: { apiKey: string | null }) => Promise<{ configured: boolean }>;
    getApp: () => Promise<AppSettings>;
    updateApp: (settings: AppSettingsUpdate) => Promise<AppSettings>;
    get: () => Promise<StorageSettings>;
    update: (settings: StorageSettingsUpdate) => Promise<StorageSettings>;
    selectObsidianVault: () => Promise<StorageSettings | null>;
    resetLibrary: () => Promise<LibraryResetResult>;
  };
  /** The `memora://` links that open an object (D10): pushed as they arrive, and the one that started the app. */
  deepLink: {
    onOpen: (listener: (target: DeepLink) => void) => () => void;
    pendingOpen: () => Promise<DeepLink | null>;
  };
  obsidian: {
    editorialConflicts: () => Promise<z.infer<typeof obsidianEditorialConflictsSchema>>;
    editorialComparison: (id: string) => Promise<ObsidianEditReceipt>;
    resolveEditorial: (
      input: z.infer<typeof obsidianResolveInputSchema>
    ) => Promise<ObsidianEditReceipt>;
    layoutStatus: () => Promise<z.infer<typeof obsidianLayoutStatusSchema>>;
    previewLayout: (
      input: z.infer<typeof obsidianLayoutConfigSchema>
    ) => Promise<z.infer<typeof obsidianLayoutStatusSchema>>;
    applyLayout: (
      input: z.infer<typeof obsidianLayoutApplyInputSchema>
    ) => Promise<z.infer<typeof obsidianLayoutStatusSchema>>;
    rollbackLayout: (
      input: z.infer<typeof obsidianLayoutApplyInputSchema>
    ) => Promise<z.infer<typeof obsidianLayoutStatusSchema>>;
    wikiStatus: () => Promise<z.infer<typeof obsidianWikiStatusSchema>>;
    saveWikiScope: (
      input: z.infer<typeof obsidianWikiScopeSchema>
    ) => Promise<z.infer<typeof obsidianWikiScopeSchema>>;
    wikiDiff: (id: string) => Promise<z.infer<typeof obsidianWikiDiffSchema>>;
    recoverWiki: (
      input: z.infer<typeof obsidianWikiRecoverSchema>
    ) => Promise<z.infer<typeof obsidianWikiStatusSchema>>;
    moveRetiredWiki: (
      input: z.infer<typeof obsidianWikiRetiredMoveSchema>
    ) => Promise<z.infer<typeof obsidianWikiStatusSchema>>;
    startSync: () => Promise<ObsidianSyncStatus>;
    getSyncStatus: () => Promise<ObsidianSyncStatus>;
  };
  monitoring: {
    list: (input: MonitoringQuery) => Promise<MonitoringPage>;
    detail: (id: string) => Promise<MonitoringDetail | null>;
    prune: (input: MonitoringPrune) => Promise<{ cutoff: string; count: number }>;
  };
  debug: {
    clearSimilarityRuns: () => Promise<{ deletedCount: number }>;
  };
  ingestion: {
    createManual: (input: ManualIngestionInput) => Promise<IngestionResult>;
    previewUrl: (
      input: z.infer<typeof sourceUrlPreviewInputSchema>
    ) => Promise<z.infer<typeof sourceUrlPreviewSchema>>;
    editSource: (input: SourceEditInput) => Promise<z.infer<typeof sourceEditResultSchema>>;
    /** Converts the source's stored original again; the caller saves the text as an edit. */
    reconvertSource: (
      input: z.infer<typeof sourceReconvertInputSchema>
    ) => Promise<SourceReconvertResult>;
    /** Tidies a transcript's text with the writing model; the caller saves it as an edit. */
    tidyTranscript: (
      input: z.infer<typeof transcriptTidyInputSchema>
    ) => Promise<TranscriptTidyResult>;
    /** Progress arrives as `import.progress` events on the bus, under the request's `requestId`. */
    extractFileMetadata: (
      input: FileMetadataExtractionInput
    ) => Promise<FileMetadataExtractionResult | null>;
    previewFileStructure: (input: FileStructurePreviewInput) => Promise<FileStructurePreview>;
    chapterReview: (input: ChapterReviewInput) => Promise<ChapterReview>;
    enrichMetadata: (input: MetadataEnrichmentInput) => Promise<EnrichmentCandidate[]>;
    applyEnrichmentCover: (coverUrl: string) => Promise<EnrichmentCoverResult>;
    findDuplicate: (input: DuplicateCheckInput) => Promise<DuplicateCandidate | null>;
    createContainerSource: (input: ContainerSourceInput) => Promise<IngestionResult>;
    importFile: (input: FileImportInput) => Promise<IngestionResult | null>;
    /** Files dropped on the window, by token: the renderer hands over `File`s and never sees a path (T150). */
    prepareDroppedFiles: PrepareDroppedFiles;
    lookupSources: (query: string, sourceTypes?: SourceItemType[]) => Promise<SourceSuggestion[]>;
    getStructure: (structureId: string) => Promise<DocumentStructureView | null>;
    saveStructure: (input: StructureSaveInput) => Promise<DocumentStructureView>;
    confirmStructure: (input: StructureConfirmInput) => Promise<ProcessingQueueResult>;
    /** The structure reading: what asking would send and to whom, without an AI call. */
    describeStructureReading: (
      input: StructureReadingDescribeInput
    ) => Promise<StructureReadingDescription>;
    /** The structure reading itself: one call, nothing persisted. */
    requestStructureReading: (
      input: StructureReadingRequestInput
    ) => Promise<StructureReadingResult>;
    /** Cancels a running request; false when none runs under that id. */
    cancelStructureReading: (input: StructureReadingCancelInput) => Promise<boolean>;
    process: (input: ProcessingRequest) => Promise<ProcessingQueueResult>;
  };
  jobs: {
    list: () => Promise<JobRecord[]>;
    cancel: (jobId: string) => Promise<JobRecord | null>;
    retry: (jobId: string) => Promise<JobRecord | null>;
    clearCompletedOrFailed: () => Promise<JobsClearResult>;
  };
  /** `omni` is the one retriever of Cmd-K and the results panel (F5 D12). */
  search: SearchApi;
  /** Home's one read (F5 D9): what arrived, what waits, the last questions and the tree's shape. */
  home: HomeApi;
  /** The Library's table and the generation strip's data (F5 D18, T131). */
  library: LibraryApi;
  /** One entity's page; null when it does not exist (F5 T132). */
  entities: EntitiesApi;
  knowledge: {
    startRelationLabels: (input: z.infer<typeof relationLabelsInputSchema>) => Promise<string>;
    relationLabelsStatus: () => Promise<JobRecord | null>;
    getSourceDocument: (
      input: z.infer<typeof sourceDocumentInputSchema>
    ) => Promise<z.infer<typeof sourceDocumentSchema>>;
    getSourceDetail: (sourceItemId: string) => Promise<SourceDetail | null>;
    deleteSource: (sourceItemId: string) => Promise<SourceDeletionResult>;
    openAsset: (assetId: string) => Promise<boolean>;
    getAssetDataUrl: (assetId: string) => Promise<string | null>;
    reviewNote: (input: AtomicNoteReviewInput) => Promise<AtomicNoteView | null>;
    listSourceRelations: (
      input: z.input<typeof sourceRelationsInputSchema>
    ) => Promise<z.infer<typeof sourceRelationsPageSchema>>;
    reviewSourceRelation: (input: z.infer<typeof sourceRelationReviewSchema>) => Promise<boolean>;
  };
  ai: {
    listProviders: () => Promise<AiProviderConfig[]>;
    saveProvider: (input: AiProviderConfigInput) => Promise<AiProviderConfig>;
    deleteProvider: (providerId: string) => Promise<boolean>;
    testProvider: (providerId: string) => Promise<boolean>;
    discoverModels: (input: AiModelDiscoveryInput) => Promise<string[]>;
    connectOpenAiCodex: () => Promise<string[]>;
    disconnectOpenAiCodex: () => Promise<void>;
    listProfiles: () => Promise<AiProfile[]>;
    createProfile: (input: AiProfileCreate) => Promise<AiProfile>;
    updateProfile: (input: AiProfileUpdate) => Promise<AiProfile>;
    cloneProfile: (profileId: string, name: string) => Promise<AiProfile>;
    deleteProfile: (profileId: string) => Promise<boolean>;
    listProfileTasks: (profileId?: string) => Promise<AiProfileTask[]>;
    setProfileTask: (input: AiProfileTaskInput) => Promise<void>;
    listTaskRoutes: () => Promise<AiTaskRoute[]>;
    classRoutes: () => Promise<AiClassRoutes>;
    applyPreset: (input: AiApplyPresetInput) => Promise<AiApplyPresetResult>;
    testClassRoute: (route: AiClassRouteTarget) => Promise<AiClassRoutes>;
    setClassRoute: (input: AiSetClassRouteInput) => Promise<AiClassRoutes>;
    setDeciderMode: (mode: NoteDeciderMode | null) => Promise<AiClassRoutes>;
    /** The structure reading's reader: a writing profile, or null to follow Quick writing. */
    setStructureReader: (profileId: string | null) => Promise<AiClassRoutes>;
    decisionsStatus: () => Promise<AiDecisionsStatus>;
    setDecisionsEnabled: (enabled: boolean) => Promise<AiDecisionsStatus>;
    saveDecisionsKey: (apiKey: string) => Promise<AiDecisionsStatus>;
    testDecisionsKey: () => Promise<AiDecisionsStatus>;
  };
  localModels: {
    list: () => Promise<LocalModelView[]>;
    statuses: () => Promise<LocalModelStatusEntry[]>;
    download: (input: LocalModelDownloadInput) => Promise<LocalModelView>;
    cancel: (catalogId: string) => Promise<LocalModelView>;
    resume: (catalogId: string) => Promise<LocalModelView>;
    remove: (catalogId: string) => Promise<LocalModelView>;
    test: (catalogId: string) => Promise<string>;
    setDefaults: (
      localModelId: string,
      defaultParameters: AiModelParameters
    ) => Promise<LocalModelView>;
    importGguf: () => Promise<LocalModelView | null>;
    setRepositoryToken: (token: string) => Promise<boolean>;
    hasRepositoryToken: () => Promise<boolean>;
  };
  backup: {
    create: () => Promise<BackupResult | null>;
  };
  integrations: {
    getGatewayStatus: () => Promise<IntegrationGatewayStatus>;
    listClients: () => Promise<IntegrationClient[]>;
    createPairing: (input: IntegrationPairingInput) => Promise<IntegrationPairingResult>;
    revokeClient: (clientId: string) => Promise<boolean>;
  };
}
