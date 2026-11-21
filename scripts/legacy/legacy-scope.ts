/**
 * F6's legacy scope list (D29, T181): every module, channel, preload entry, name, message key,
 * table, column and environment name the removal chain (T206-T210) deletes, and what looks legacy
 * but stays ("kept, not legacy"). One list for every layer, read by `legacy-scope.test.ts` (the
 * static check), `reachability.test.ts` and `doc-sync.test.ts` (the tables of `docs/kpi-f6.md`).
 *
 * Rule (D29): until the tag `f6-pre-legacy-removal` the list may grow; after it, entries may be
 * added with a reason line, never removed. `mode` flips once, to "post-removal", in T210 commit 3;
 * from then on every listed item still present fails the check. O-TAG freezes the list with
 * `--freeze <tag sha>`, run with the tag's commit checked out (the sha must be HEAD, `scripts/legacy`
 * clean, and the tag, if present, on it): it writes `frozen-scope.json` (every item at the tag) and
 * `frozenAt`, and from then on a test fails when a frozen item leaves the list. `retiredBeforeF6` (F5's deletions,
 * moved here from `R/legacy-modules.test.ts`) fails in every mode.
 *
 * Usage (from the repository root):
 *   npx tsx scripts/legacy/legacy-scope.ts               today's importers, callers and readers
 *   npx tsx scripts/legacy/legacy-scope.ts --markdown    the two generated tables of docs/kpi-f6.md
 *   npx tsx scripts/legacy/legacy-scope.ts --write-doc   rewrites those tables in docs/kpi-f6.md
 *   npx tsx scripts/legacy/legacy-scope.ts --recount-i18n  the message keys only legacy files name
 *   npx tsx scripts/legacy/legacy-scope.ts --freeze <sha>  O-TAG: freezes the list at the tag
 * The default command exits 1 on a retired item or a reachability failure, and in post-removal
 * mode on any finding (advisory "note" lines never fail).
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { analyzeReachability, formatReachability } from "./reachability.ts";
import {
  checkRetired,
  checkScope,
  failing,
  formatFindings,
  frozenScopeOf,
  keptMarkdown,
  layout,
  legacyOnlyKeys,
  loadScopeTree,
  removalScopeMarkdown,
  validateScope,
  writeGeneratedBlocks,
  type LegacyScope
} from "./scope-check.ts";

const R = "apps/desktop/src/renderer";

export const legacyScope: LegacyScope = {
  mode: "pre-removal",
  frozenAt: "7b45c9bb5a69bf1c2a9878e1f1507008be2e00cf",

  modules: [
    // The ImportView family, kept by F5 D32 until F6 rebuilds the import (T202); T208 swaps the
    // import panel and the first run to the rebuild and deletes the family with its own tests.
    {
      path: `${R}/components/ImportView.tsx`,
      lines: 2470,
      removedBy: "T208",
      reason: "the old import screen (F5 D32), replaced by T202's rebuild"
    },
    {
      path: `${R}/components/StructureReview.tsx`,
      lines: 796,
      removedBy: "T208",
      reason: "ImportView's structure step"
    },
    {
      path: `${R}/components/ProcessingPlanPicker.tsx`,
      lines: 305,
      removedBy: "T208",
      reason:
        "ImportView's plan picker; `defaultProcessingPlan` is re-pointed for `add-model.ts` and `source-controller.ts`"
    },
    {
      path: `${R}/components/ManualContentComposer.tsx`,
      lines: 278,
      removedBy: "T208",
      reason: "ImportView's manual text composer"
    },
    {
      path: `${R}/components/SourceMetadataPreview.tsx`,
      lines: 127,
      removedBy: "T208",
      reason: "ImportView's and StructureReview's metadata preview"
    },
    {
      path: `${R}/components/CreatorFields.tsx`,
      lines: 126,
      removedBy: "T208",
      reason: "ImportView's and StructureReview's creator fields"
    },
    {
      path: `${R}/components/ManualContentComposer.test.tsx`,
      lines: 74,
      removedBy: "T208",
      reason: "the own test of a deleted module"
    },
    {
      path: `${R}/components/StructureReview.test.tsx`,
      lines: 85,
      removedBy: "T208",
      reason: "the own test of a deleted module"
    },
    // Found by the reachability test: nothing imports `useInboxTotal`, and `InboxBadge` feeds only it.
    {
      path: `${R}/components/inbox/use-inbox-total.ts`,
      lines: 14,
      removedBy: "T206",
      reason: "dead: no importer (reachability)"
    },
    {
      path: `${R}/components/inbox/inbox-badge.ts`,
      lines: 60,
      removedBy: "T206",
      reason: "dead: imported only by `use-inbox-total.ts` and its own test (reachability)"
    },
    {
      path: `${R}/components/inbox/inbox-badge.test.ts`,
      lines: 94,
      removedBy: "T206",
      reason: "the own test of a deleted module"
    },
    // F5's T157 removed the old Knowledge Graph's IPC but left its repository (spec 1.1: T207).
    {
      path: "packages/db/src/repositories/knowledgeGraphDashboardRepository.ts",
      lines: 461,
      removedBy: "T207",
      reason:
        "the old Knowledge Graph's read; no product reader since T157 (two DB verify scripts and a sidecar test call it)"
    },
    {
      path: "packages/db/src/repositories/knowledgeGraphDashboardRepository.test.ts",
      lines: 280,
      removedBy: "T207",
      reason: "the own test of a deleted module"
    }
  ],

  ipcChannels: [
    {
      name: "changesPendingCounts",
      value: "app:changes:pending-counts",
      removedBy: "T207",
      reason: "no renderer caller (handler `changes-ipc.ts:27`)"
    },
    {
      name: "aiTaskRouteSet",
      value: "app:ai:task-routes:set",
      removedBy: "T207",
      reason: "no renderer caller (handler `M/ipc.ts:478`)"
    }
  ],

  preloadEntries: [
    {
      name: "changes.pendingCounts",
      removedBy: "T207",
      reason: "no renderer caller (`P/index.ts:429`)"
    },
    {
      name: "ai.setTaskRoute",
      removedBy: "T207",
      reason: "no renderer caller (`P/index.ts:994`, `S/ipc.ts:1989`)"
    }
  ],

  identifiers: [
    {
      name: "createKnowledgeGraphDashboardRepository",
      removedBy: "T207",
      reason: "the repository above, reached through the `@app/db` barrel"
    },
    {
      name: "aiParameterCapabilitiesInputSchema",
      removedBy: "T207",
      reason: "its channel and preload member left with T166 (`S/ipc.ts:1229`)"
    },
    {
      name: "AiParameterCapabilitiesInput",
      removedBy: "T207",
      reason: "the type of the schema above (`S/ipc.ts:1622`)"
    },
    {
      name: "_legacyPrivacy",
      removedBy: "T207",
      reason: "unused parameters (`ai-service.ts:1470,1521`)"
    },
    {
      name: "isVisibleAutomation",
      removedBy: "T207",
      reason: "the v1 half of `S/settings-registry.ts`: no caller outside the file"
    },
    {
      name: "visibleAutomationSettings",
      removedBy: "T207",
      reason: "the v1 half of `S/settings-registry.ts`: no caller"
    }
  ],

  schemaFields: [
    {
      name: "sourceDetailSchema.graph",
      removedBy: "T207",
      reason: "no renderer reads it since F5's T157 (`S/ipc.ts:1074`)"
    }
  ],

  // Named by a string literal only in the ImportView family (recounted on 2026-11-20 at 56716b46
  // with `--recount-i18n`; the earlier "554" counted every F5 screen that is now gone). T209.
  i18nKeys: [
    "intake.addCreator",
    "intake.adjustSubitem",
    "intake.affiliation",
    "intake.captureApply",
    "intake.captureField",
    "intake.captureHint",
    "intake.confirmSelection",
    "intake.creatorName",
    "intake.creatorRole",
    "intake.creators",
    "intake.detectingStructure",
    "intake.fileReviewHint",
    "intake.fileStep",
    "intake.fileTypeHint",
    "intake.filterSubitems",
    "intake.fixedParent",
    "intake.metadataHint",
    "intake.metadataTitle",
    "intake.originHint",
    "intake.originTitle",
    "intake.parentEmpty",
    "intake.parentError",
    "intake.parentFirst",
    "intake.parentSearch",
    "intake.parentSelected",
    "intake.previewEmpty",
    "intake.previewTitle",
    "intake.previewTruncated",
    "intake.processing",
    "intake.properties",
    "intake.removeCreator",
    "intake.retryStructure",
    "intake.rootOnly",
    "intake.selectAll",
    "intake.selectMain",
    "intake.selectNone",
    "intake.selectionOptions",
    "intake.sourcePreviewHint",
    "intake.sourceView",
    "intake.steps",
    "intake.structureLoadFailed",
    "intake.studio",
    "intake.subitemActions",
    "intake.subitemsHint",
    "intake.subitemsTitle",
    "intake.subitemsView",
    "intake.titleHint",
    "intake.viewHint",
    "intake.viewLabel",
    "intake.viewOrigin",
    "processing.aiOptional",
    "processing.customize",
    "processing.description",
    "processing.includedDependency",
    "processing.invalidPlan",
    "processing.noAiNotice",
    "processing.profileNotice",
    "processing.title",
    "processing.writerRouteMissing",
    "shell.states.ready",
    "structure.actions.confirmCount",
    "structure.actions.mergePrevious",
    "structure.actions.moveDown",
    "structure.actions.moveUp",
    "structure.actions.redo",
    "structure.actions.restore",
    "structure.actions.saveDraft",
    "structure.actions.split",
    "structure.actions.undo",
    "structure.blockingIssues",
    "structure.boundaryEnd",
    "structure.boundaryPage",
    "structure.boundaryStart",
    "structure.createSubelement",
    "structure.createSubelementHint",
    "structure.cutoffLevel",
    "structure.evidence",
    "structure.evidenceTitle",
    "structure.eyebrow",
    "structure.fields.kind",
    "structure.fields.range",
    "structure.fields.title",
    "structure.noSelection",
    "structure.pageRange",
    "structure.previewUnavailable",
    "structure.ready",
    "structure.selectAtLeastOne",
    "structure.selectedCount",
    "structure.splitBoundary",
    "structure.treeTitle"
  ],

  // No namespace is read only by legacy files (`intake`, `processing`, `sourceWorkspace` and
  // `structure` keep keys that kept files read); never `library.` or `import.` (D29).
  i18nPrefixes: [],

  tables: [
    {
      name: "claims",
      removedBy: "T210",
      reason: "Q20 signed 2026-11-14 (D31): dropped by 0068 after its readers"
    },
    {
      name: "claim_entity_links",
      removedBy: "T210",
      reason: "Q20 (D31): dropped with `claims`"
    }
  ],

  columns: [
    {
      name: "atomic_note_source_links.claim_id",
      removedBy: "T210",
      reason: "the link to `claims` (`DB/schema.ts:1760`)"
    },
    {
      name: "ai_profile_sets.privacy_mode",
      removedBy: "T210",
      reason: "writes stopped by T172 (`DB/schema.ts:1382`)"
    },
    {
      name: "ai_profile_tasks.fallback_policy",
      removedBy: "T210",
      reason: "writes stopped by T172 (`DB/schema.ts:1410`)"
    }
  ],

  envNames: [
    {
      name: "MEMORA_LEGACY_WIPE",
      removedBy: "T207",
      reason: "read by nothing; listed only in DEV conflict lists"
    }
  ],

  reachabilityAllowlist: [
    {
      pattern: `${R}/**/*.screen.tsx`,
      reachedBy: "screens",
      reason: "screen modules (the screens tool's entries)"
    },
    {
      pattern: `${R}/**/{*-,}screen-{frame,parts,copy,fixtures}.{ts,tsx}`,
      reachedBy: "screens",
      reason: "the frames, parts, copy and fake data that screen modules share"
    },
    {
      pattern: `${R}/workspace/screen-locale.ts`,
      reachedBy: "screens",
      reason: "the screens' locale (`screenTranslator`)"
    },
    {
      pattern: `${R}/workspace/screen-variant.ts`,
      reachedBy: "tests",
      reason:
        "the screens' fixture variant (`screenVariant`, T201): a surface's `*.screen.tsx` reads the capture harness's variant through it; no screen does until T212, T213 and T216 land (the entry then moves to `screens`)"
    },
    {
      pattern: `${R}/settings/sections/general/section-screen.tsx`,
      reachedBy: "screens",
      reason: "the Settings sections' screen frame"
    },
    {
      pattern: `${R}/**/*-fixtures.{ts,tsx}`,
      reachedBy: "screens",
      reason: "the fake data of screen modules"
    },
    {
      pattern: `${R}/workspace/surfaces.ts`,
      reachedBy: "screens",
      reason: "the surface registry the screens tool reads"
    },
    {
      pattern: `${R}/components/ui/primitives-sheet.tsx`,
      reachedBy: "screens",
      reason: "the primitives sheet that `primitives.screen.tsx` draws"
    },
    {
      pattern: `${R}/components/ui/context-menu.tsx`,
      reachedBy: "screens",
      reason:
        "a vendored primitive (F5 D2) drawn on the primitives sheet; no product surface uses it yet"
    },
    {
      pattern: `${R}/components/ui/primitives-forms.tsx`,
      reachedBy: "screens",
      reason: "the forms gallery that `primitives-forms.screen.tsx` draws (T198)"
    },
    {
      pattern: `${R}/components/ui/{checkbox,confirm-dialog,disclosure,radio-group,select,textarea}.tsx`,
      reachedBy: "screens",
      reason:
        "T198's form primitives, drawn on the forms gallery; the app reaches them when T208 switches the import panel and T219 moves the Settings kits (the entry then matches nothing and goes)"
    },
    {
      pattern: `${R}/workspace/panels/import/{CatalogueBlock,Composer,ComposerParts,ConfirmStep,FieldGrid,FileReading,FirstImportStep,ImportHost,ImportPanelNext,ImportStart,ImportTextEditor,KindChip,MoreOptions,RecentImports,SourceEditForm,StructureEditor,StructureRow,page-parts}.tsx`,
      reachedBy: "screens",
      reason:
        "T202's rebuilt import, drawn by its `*-next` screens; the app reaches it when T208 switches the import panel (the entry then matches nothing and goes)"
    },
    {
      pattern: `${R}/workspace/panels/import/{descriptor-values,field-registry,import-model,import-options,screen-variant,structure-model}.ts`,
      reachedBy: "screens",
      reason: "the rebuilt import's models and page parts (T202), reached with it at T208"
    },
    {
      pattern: `${R}/components/viz/{viz-primitives-sheet,announcer,backdrop,chart-frame,focus-ring,how-to-read,readout,sparkline}.tsx`,
      reachedBy: "screens",
      reason:
        "T200's visualization primitives and their gallery sheet, drawn by `viz-primitives.screen.tsx`; the app reaches the primitives when the dial, tree and diff cards land (T212, T213, T216)"
    },
    {
      pattern: `${R}/components/viz/{font-metrics,headline,label-board,scales}.ts`,
      reachedBy: "screens",
      reason: "the measure, wording, label placement and scales the sheet lays out with (T200)"
    },
    {
      pattern: `${R}/components/viz/__fixtures__/round3-dial.ts`,
      reachedBy: "screens",
      reason: "the sheet's sample data, the design record's round-3 dial (T200)"
    },
    {
      pattern: `${R}/components/viz/{chart-cursor,motion}.ts`,
      reachedBy: "tests",
      reason:
        "viz primitives no surface uses yet: the keyboard cursor and the motion helpers (T200); the chart cards wire them"
    },
    {
      pattern: `${R}/components/viz/__fixtures__/dangling-words.ts`,
      reachedBy: "tests",
      reason: "test data for the label wrap's function-word rule (T200)"
    },
    {
      pattern: `${R}/components/viz/index.ts`,
      reachedBy: "nothing",
      reason:
        "the viz primitives' public index, written for the chart cards; nothing imports it until T212, T213 or T216 does (the entry then goes)"
    },
    {
      pattern: `${R}/components/ui/{primitives-controls,primitives-settings,primitives-feedback}.tsx`,
      reachedBy: "screens",
      reason: "the controls, settings and feedback galleries their `*.screen.tsx` draw (T199)"
    },
    {
      pattern: `${R}/components/ui/{gallery-format,primitives-controls-copy,primitives-sheet-copy,use-gallery-load}.ts`,
      reachedBy: "screens",
      reason:
        "what the primitives galleries share: sample copy per language, formatters and the load helper (T199)"
    },
    {
      pattern: `${R}/components/ui/{meter,number-field,slider,table,text-field,toggle-switch}.tsx`,
      reachedBy: "screens",
      reason:
        "T199's primitives, drawn on the galleries; the app reaches them when T219 moves the Settings kits and the chart and import cards land (the entry then matches nothing and goes)"
    },
    {
      pattern: `${R}/workspace/test-dom.ts`,
      reachedBy: "tests",
      reason: "the DOM of renderer tests that press keys or wait on timers (STACK.md, linkedom)"
    },
    {
      pattern: `${R}/lib/fake-app-events.ts`,
      reachedBy: "tests",
      reason: "the test double of the app event bus"
    },
    {
      pattern: `${R}/settings/sections/general/test-kit.tsx`,
      reachedBy: "tests",
      reason: "the shared kit of the Settings section tests"
    },
    {
      pattern: `${R}/workspace/test-panels/*.panel.tsx`,
      reachedBy: "tests",
      reason: "the panel the panel-stack tests register; not a surface of the app"
    },
    {
      pattern: `${R}/**/*-fixture{,s}.ts`,
      reachedBy: "tests",
      reason: "test fixtures"
    },
    {
      pattern: `${R}/workspace/palette/omni-latency.ts`,
      reachedBy: "tests",
      reason: "the Cmd-K latency probe of `e2e/cmdk-latency.spec.ts` (reported in each run, D26)"
    },
    {
      pattern: `${R}/components/topic-shape/diff-tones.ts`,
      reachedBy: "tests",
      reason:
        "a re-export shim only `scripts/contrast/diff-blocks.test.ts` imports; T215 deletes `components/topic-shape/` (spec T215; not the removal chain's)"
    },
    {
      pattern: `${R}/components/topic-shape/icicle-layout.ts`,
      reachedBy: "nothing",
      reason:
        "a dead re-export shim; T215 deletes `components/topic-shape/` (spec T215; not the removal chain's)"
    }
  ],

  watchList: [
    {
      path: `${R}/components/onboarding/ImportEstimateChip.tsx`,
      reason:
        "reached only through ImportView at writing: T202's rebuild imports it or T208 deletes it (with `renderer-sources.test.ts:23`)"
    },
    {
      path: `${R}/components/onboarding/import-estimate.ts`,
      reason:
        "reached only through ImportView at writing: T202 keeps it (spec: re-pointed to `W/add/plan-options.ts`) or T208 deletes it with `import-estimate.test.ts`"
    },
    {
      path: `${R}/components/ui/cover-image.tsx`,
      reason:
        "reached only through ImportView at writing: the import design's real cover (frames 4a/4b) keeps it, else T208 deletes it (and the exclusion at `primitives.test.tsx:417`)"
    },
    {
      path: `${R}/lib/cover-cache.ts`,
      reason: "reached only through ImportView at writing: goes or stays with `cover-image.tsx`"
    }
  ],

  keptNotLegacy: [
    {
      name: "AI route mapping",
      file: "apps/desktop/src/main/services/ai-route-mapping.ts",
      reason: "it changes routing for profiles whose class routes are unset (spec 1.1)"
    },
    {
      name: "Prompt legacy fingerprints",
      file: "apps/desktop/src/main/services/prompt-runtime.ts",
      reason: "data compatibility of `prompt_revisions.legacy`/`legacy_key`"
    },
    {
      name: "Matching settings migration",
      file: "packages/domain/src/matching-settings-migration.ts",
      reason: "reads settings saved before matching settings v2 (settings, benchmark tools)"
    },
    {
      name: "Obsidian layout migration",
      file: "apps/desktop/src/main/services/obsidian-layout-migration.ts",
      reason: "a live feature: Settings v2 drives it"
    },
    {
      name: "Obsidian wiki retire report",
      file: "apps/desktop/src/main/services/obsidian-wiki-retire.ts",
      reason: "Settings › Integrations shows its report (`ObsidianRetiredReport`)"
    },
    {
      name: "Obsidian review helpers in the flat folder",
      file: `${R}/components/ObsidianWikiCard.tsx`,
      reason:
        "only `DeliveryProgress`, `ObsidianFailedFiles`, `ProjectionDiff` and `isFailedFile` are left, read by the live `ObsidianReview`; the card part is gone (F5), so a move is a rename, not a removal"
    },
    {
      name: "`similarity_debug_*` tables",
      file: "packages/db/src/schema.ts",
      reason: "written in debug mode, read by `matchingEvaluationRepository` (F5 PR12)"
    },
    {
      name: "Route tables `ai_task_profile_routes`, `ai_profile_tasks`",
      file: "packages/db/src/schema.ts",
      reason: "the route fallback reads them (spec 1.1)"
    },
    {
      name: "`processing_batches` table",
      file: "packages/db/src/schema.ts",
      reason: "ingestion writes it; only its `ingestion.listBatches` reader died (F5's T166)"
    },
    {
      name: "`atomic_note_status` values `pending_review`, `approved`",
      file: "packages/db/src/schema.ts",
      reason: "still read; PostgreSQL drops an enum value only by recreating the type"
    },
    {
      name: "`aiTaskRouteSchema`",
      file: "apps/desktop/src/shared/ipc.ts",
      reason: "`ai.listTaskRoutes` and `lib/writer-route.ts` read it after `ai.setTaskRoute` goes"
    },
    {
      name: "`monitoring.detail`",
      file: "apps/desktop/src/preload/index.ts",
      reason: "the owner's answer to Q2 (D30): kept, gains a Diagnostics caller (T203 part b)"
    },
    {
      name: "`knowledge.deleteSource`",
      file: "apps/desktop/src/preload/index.ts",
      reason: "D30: the Source panel's delete action calls it (F5)"
    },
    {
      name: "`ai.disconnectOpenAiCodex`",
      file: "apps/desktop/src/preload/index.ts",
      reason: "D30: Settings › AI's provider row calls it (F5)"
    },
    {
      name: "The empty Help menu",
      file: "apps/desktop/src/main/application-menu.ts",
      reason:
        "role `help` with no items is macOS's menu-search menu (T207's default: keep, with a test that pins it)"
    }
  ],

  // What F5's T156-T158 and T166 deleted, moved here from F5's `R/legacy-modules.test.ts` (D29:
  // the scope test absorbs it); checked in every mode, never removed.
  retiredBeforeF6: {
    files: [
      "apps/desktop/src/renderer/components/KnowledgeGraphDashboard.tsx",
      "apps/desktop/src/renderer/components/KnowledgeGraphDashboard.test.ts",
      "apps/desktop/src/renderer/components/SourceConnectionGraph.tsx",
      "apps/desktop/src/renderer/components/SourceConnectionGraph.test.ts",
      "apps/desktop/src/renderer/components/source-connection-labels.ts",
      "apps/desktop/src/renderer/components/source-connection-labels.test.ts",
      "apps/desktop/src/renderer/components/ReviewQueueView.tsx",
      "apps/desktop/src/renderer/components/SearchView.tsx",
      "apps/desktop/src/renderer/components/search-result-opener.test.ts",
      "apps/desktop/src/renderer/components/WikiWorkspace.tsx",
      "apps/desktop/src/renderer/components/wiki-workspace.test.tsx",
      "apps/desktop/src/renderer/components/WikiNavigationPane.tsx",
      "apps/desktop/src/renderer/components/wiki-navigation-pane.test.tsx",
      "apps/desktop/src/renderer/components/WikiThemeTree.tsx",
      "apps/desktop/src/renderer/components/wiki-theme-tree.test.tsx",
      "apps/desktop/src/renderer/components/wiki-navigation.ts",
      "apps/desktop/src/renderer/components/wiki-navigation.test.ts",
      "apps/desktop/src/renderer/components/topics/WikiPlaceholder.tsx",
      "apps/desktop/src/renderer/components/topics/wiki-placeholder.test.tsx",
      "apps/desktop/src/renderer/components/topics/wiki-topic-history.ts",
      "apps/desktop/src/renderer/components/topics/wiki-topic-history.test.ts",
      "apps/desktop/src/renderer/components/topic-shape/wiki-lens.ts",
      "apps/desktop/src/renderer/workspace/destinations/map/shape/wiki-lens.ts",
      "apps/desktop/src/renderer/workspace/destinations/map/shape/wiki-lens.test.ts",
      "apps/desktop/src/main/services/search-service.ts",
      "apps/desktop/src/main/services/search-service.test.ts",
      "apps/desktop/src/renderer/components/LibraryView.tsx",
      "apps/desktop/src/renderer/components/RecentObjects.tsx",
      "apps/desktop/src/renderer/components/recent-objects.test.tsx",
      "apps/desktop/src/renderer/components/library-hidden-view.test.ts",
      "apps/desktop/src/renderer/components/ConsultationDialog.tsx",
      "apps/desktop/src/renderer/components/consultation-dialog.test.tsx",
      "apps/desktop/src/renderer/components/ask/ProfilePicker.tsx",
      "apps/desktop/src/renderer/workspace/panels/source/source-parity.test.tsx",
      "apps/desktop/src/main/services/consultation-ipc.ts",
      "apps/desktop/src/main/services/consultation-ipc.test.ts",
      "apps/desktop/src/renderer/workspace/panels/source/source-header.tsx",
      "apps/desktop/src/renderer/workspace/panels/source/source-content.tsx",
      "apps/desktop/src/renderer/workspace/panels/source/source-notes.tsx",
      "apps/desktop/src/renderer/workspace/panels/source/source-overview.tsx",
      "apps/desktop/src/renderer/workspace/panels/source/source-relations.tsx",
      "apps/desktop/src/renderer/components/AtomicNoteRelationReferenceText.tsx",
      "apps/desktop/src/renderer/components/AtomicNoteRelationReferenceText.test.tsx",
      "apps/desktop/src/renderer/components/AdvancedMatchingSettings.tsx",
      "apps/desktop/src/renderer/components/AiClassRoutes.test.tsx",
      "apps/desktop/src/renderer/components/AiClassRoutes.tsx",
      "apps/desktop/src/renderer/components/AiSettingsView.tsx",
      "apps/desktop/src/renderer/components/BackupView.test.tsx",
      "apps/desktop/src/renderer/components/BackupView.tsx",
      "apps/desktop/src/renderer/components/DebugDashboard.tsx",
      "apps/desktop/src/renderer/components/DecisionsDecider.test.tsx",
      "apps/desktop/src/renderer/components/DecisionsDecider.tsx",
      "apps/desktop/src/renderer/components/IntegrationGatewaySettings.tsx",
      "apps/desktop/src/renderer/components/JobsView.tsx",
      "apps/desktop/src/renderer/components/LocalModelsView.tsx",
      "apps/desktop/src/renderer/components/MatchingPresetControls.tsx",
      "apps/desktop/src/renderer/components/MatchingPresets.test.tsx",
      "apps/desktop/src/renderer/components/MatchingResetButton.tsx",
      "apps/desktop/src/renderer/components/MatchingSlider.test.tsx",
      "apps/desktop/src/renderer/components/MatchingSlider.tsx",
      "apps/desktop/src/renderer/components/MonitoringDashboard.test.tsx",
      "apps/desktop/src/renderer/components/MonitoringDashboard.tsx",
      "apps/desktop/src/renderer/components/ObsidianLayoutCard.tsx",
      "apps/desktop/src/renderer/components/ObsidianSyncStatusCard.tsx",
      "apps/desktop/src/renderer/components/RelationLabelsCard.tsx",
      "apps/desktop/src/renderer/components/SettingsView.tsx",
      "apps/desktop/src/renderer/components/TaskHistoryCleanup.tsx",
      "apps/desktop/src/renderer/components/jobs-view-model.test.ts",
      "apps/desktop/src/renderer/components/jobs-view-model.ts",
      "apps/desktop/src/renderer/components/settings-appearance.test.tsx",
      "apps/desktop/src/renderer/components/settings/AdvancedDisclosure.tsx",
      "apps/desktop/src/renderer/components/settings/CalibratedValue.tsx",
      "apps/desktop/src/renderer/components/settings/KnowledgeControls.test.tsx",
      "apps/desktop/src/renderer/components/settings/KnowledgeControls.tsx",
      "apps/desktop/src/renderer/components/settings/MatchingSettingsGroup.tsx",
      "apps/desktop/src/renderer/components/settings/matching-group-model.test.ts",
      "apps/desktop/src/renderer/components/settings/matching-group-model.ts",
      "apps/desktop/src/renderer/components/settings/settings-scopes.test.tsx",
      "apps/desktop/src/renderer/components/task-history-cleanup.test.tsx",
      "apps/desktop/src/renderer/components/ui/switch.tsx",
      "apps/desktop/src/renderer/components/ui/tabs.tsx",
      "apps/desktop/src/renderer/settings/settings-place.test.tsx",
      "apps/desktop/src/renderer/settings/settings-place.ts",
      "apps/desktop/src/renderer/workspace/LegacyMenu.tsx",
      "apps/desktop/src/renderer/workspace/views/legacy-views.test.ts",
      "apps/desktop/src/renderer/workspace/views/legacy-views.tsx",
      "apps/desktop/src/renderer/workspace/views/legacy.panel.tsx"
    ],
    channels: [
      "knowledgeGraphDashboardGet",
      "knowledgeGraphSourceConnectionDetailsGet",
      "searchQuery",
      "knowledgePendingNotesList",
      "consultationAsk",
      "consultationCancel",
      "libraryList",
      "libraryBrowse",
      "debugSimilarityRunsList",
      "ingestionBatchesList",
      "jobsDelete",
      "aiModelsList",
      "aiParameterCapabilitiesGet",
      "aiDecisionsRemoveKey"
    ],
    names: [
      "getGraphDashboard",
      "getGraphSourceConnectionDetails",
      "knowledgeGraphDashboardSchema",
      "knowledgeGraphSourceConnectionDetailsSchema",
      "KnowledgeGraphDashboard",
      "KnowledgeGraphSourceConnectionDetails",
      "searchInputSchema",
      "searchResultsSchema",
      "pendingAtomicNoteSchema",
      "PendingAtomicNote",
      "listPendingNotes",
      "SearchService",
      "searchText",
      "searchNotesText",
      "defaultSearchViewState",
      "SearchViewState",
      "SearchResultCard",
      "browseLibrary",
      "listLibrary",
      "libraryBrowseInputSchema",
      "LibraryBrowseInput",
      "librarySourceSchema",
      "LibrarySource",
      "registerConsultationIpc",
      "watchViewHistoryChanged",
      "LibraryExternalTarget",
      "AtomicNoteCard",
      "CollapsibleSection",
      "SourceTypeBadge",
      "expandedCardScrollBlock",
      "syncModalDialog",
      "groupRecents",
      "applyRecentsFocus",
      "openedLibraryObjects",
      "listSimilarityRuns",
      "listBatches",
      "deleteCanceledHierarchy",
      "processingBatchSchema",
      "ProcessingBatch",
      "jobsDeleteResultSchema",
      "JobsDeleteResult",
      "similarityDebugRunSchema",
      "SimilarityDebugRun",
      "similarityDebugResultSchema",
      "libraryTargetForNavigation",
      "legacyViewIds",
      "LegacyViewId",
      "legacyHostFor",
      "legacyTitleKeys",
      "LegacyMenu",
      "LegacyScreen",
      "LegacyViewsContext",
      "HostedLegacyView",
      "createScreenScroll",
      "useClassicSettings",
      "newSettingsShown",
      "SettingsScopeMenu",
      "onOpenClassic",
      "onShowStack"
    ],
    namespaces: ["knowledgeGraph", "debug", "automation"],
    localeOnlyNamespaces: ["monitoring", "backup"]
  }
};

// ---------------------------------------------------------------------------------------------
// CLI

export const kpiDocPath = "docs/kpi-f6.md";
/** O-TAG's record of the list at the tag (written by `--freeze`); absent before the freeze. */
export const frozenScopePath = "scripts/legacy/frozen-scope.json";
const scopeSourcePath = "scripts/legacy/legacy-scope.ts";

const git = (root: string, args: readonly string[]) =>
  execFileSync("git", args, { cwd: root, stdio: ["ignore", "pipe", "pipe"] })
    .toString()
    .trim();

/** O-TAG's tag (D32); the list is frozen at the commit it names. */
export const freezeTag = "f6-pre-legacy-removal";

/** The commit the freeze tag names in a checkout, or null when the tag is absent there. */
export function freezeTagCommit(root: string): string | null {
  try {
    return git(root, ["rev-parse", "-q", "--verify", `refs/tags/${freezeTag}^{commit}`]);
  } catch {
    return null;
  }
}

/**
 * Refuses a freeze sha that is not HEAD (the freeze writes the working tree's list, so the list
 * frozen is the one at that commit only when HEAD is it and `scripts/legacy` has no change), and a
 * freeze tag that names another commit.
 */
export function assertFreezeCommit(root: string, sha: string): void {
  if (!/^[0-9a-f]{40}$/u.test(sha)) throw new Error(`--freeze needs a full commit sha: ${sha}`);
  const head = git(root, ["rev-parse", "HEAD"]);
  if (sha !== head)
    throw new Error(`--freeze ${sha} is not HEAD (${head}): check out the tag's commit.`);
  const changed = git(root, ["status", "--porcelain", "--", "scripts/legacy"]);
  if (changed !== "")
    throw new Error(
      `scripts/legacy has uncommitted changes: the frozen list would not be HEAD's.\n${changed}`
    );
  const tagged = freezeTagCommit(root);
  if (tagged !== null && tagged !== sha)
    throw new Error(`The tag ${freezeTag} names ${tagged}, not ${sha}.`);
}

async function freeze(root: string, sha: string): Promise<number> {
  if (legacyScope.frozenAt !== null) {
    console.error(`The list is already frozen at ${legacyScope.frozenAt}.`);
    return 1;
  }
  if (existsSync(resolve(root, frozenScopePath))) {
    console.error(`${frozenScopePath} already exists: the list was frozen once.`);
    return 1;
  }
  assertFreezeCommit(root, sha);
  const source = await readFile(resolve(root, scopeSourcePath), "utf8");
  const marker = "  frozenAt: null,\n";
  if (source.split(marker).length !== 2)
    throw new Error(`${scopeSourcePath} has no single \`frozenAt: null\` line to replace.`);
  await writeFile(
    resolve(root, frozenScopePath),
    `${JSON.stringify(frozenScopeOf(legacyScope, sha), null, 2)}\n`
  );
  await writeFile(
    resolve(root, scopeSourcePath),
    source.replace(marker, `  frozenAt: "${sha}",\n`)
  );
  const doc = resolve(root, kpiDocPath);
  await writeFile(
    doc,
    writeGeneratedBlocks(await readFile(doc, "utf8"), { ...legacyScope, frozenAt: sha })
  );
  console.log(
    `Frozen at ${sha}: wrote ${frozenScopePath}, set frozenAt in ${scopeSourcePath} and rewrote ${kpiDocPath}.`
  );
  return 0;
}

export const usage = `Usage: npx tsx scripts/legacy/legacy-scope.ts [--markdown | --write-doc | --recount-i18n | --freeze <sha>]`;

async function main(argv: readonly string[]): Promise<number> {
  const root = process.cwd();
  const known = new Set(["--markdown", "--write-doc", "--recount-i18n", "--freeze"]);
  const unknown = argv.filter(
    (arg, index) => !known.has(arg) && !(index > 0 && argv[index - 1] === "--freeze")
  );
  if (unknown.length > 0) {
    console.error(`Unknown argument ${unknown.join(" ")}\n${usage}`);
    return 2;
  }
  const problems = validateScope(legacyScope, root);
  if (problems.length > 0) {
    console.error(`The scope list is malformed:\n  ${problems.join("\n  ")}`);
    return 1;
  }
  if (argv.includes("--freeze")) {
    const sha = argv[argv.indexOf("--freeze") + 1];
    if (sha === undefined) {
      console.error(`--freeze needs the tag's commit sha\n${usage}`);
      return 2;
    }
    return freeze(root, sha);
  }
  if (argv.includes("--markdown")) {
    console.log(
      `### Removal scope\n\n${removalScopeMarkdown(legacyScope)}\n\n### Kept, not legacy\n\n${keptMarkdown(legacyScope)}`
    );
    return 0;
  }
  if (argv.includes("--write-doc")) {
    const path = resolve(root, kpiDocPath);
    await writeFile(path, writeGeneratedBlocks(await readFile(path, "utf8"), legacyScope));
    console.log(`Rewrote the generated tables of ${kpiDocPath}.`);
    return 0;
  }
  const scopeTree = loadScopeTree(root, legacyScope);
  if (argv.includes("--recount-i18n")) {
    const en = scopeTree.localeKeys(layout.enLocale);
    if (!en) throw new Error(`Missing ${layout.enLocale}`);
    const sources = new Set(
      legacyScope.modules.map((entry) => entry.path).filter((path) => !/\.test\.tsx?$/u.test(path))
    );
    console.log(JSON.stringify(legacyOnlyKeys(scopeTree, sources, en), null, 2));
    return 0;
  }
  const findings = checkScope(legacyScope, scopeTree);
  const retired = checkRetired(legacyScope.retiredBeforeF6, scopeTree);
  const reachability = analyzeReachability(scopeTree.tree, scopeTree.edges, legacyScope);
  console.log(`Mode: ${legacyScope.mode}\n\n${formatFindings(findings)}\n`);
  console.log(
    `Retired before F6 (always a failure): ${retired.length === 0 ? "none left" : `\n${formatFindings(retired)}`}\n`
  );
  console.log(formatReachability(reachability));
  const blocking =
    retired.length > 0 ||
    reachability.failures.length > 0 ||
    (legacyScope.mode === "post-removal" && failing(findings).length > 0);
  return blocking ? 1 : 0;
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exitCode = await main(process.argv.slice(2));
