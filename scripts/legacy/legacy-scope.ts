/**
 * F6's legacy scope list (D29, T181): every module, channel, preload entry, name, message key,
 * table, column and environment name the removal chain (T206-T210) deletes, and what looks legacy
 * but stays ("kept, not legacy"). One list for every layer, read by `legacy-scope.test.ts` (the
 * static check), `reachability.test.ts` and `doc-sync.test.ts` (the tables of `docs/kpi-f6.md`).
 *
 * Rule (D29): until the tag `f6-pre-legacy-removal` the list may grow; after it, entries may be
 * added with a reason line, never removed. `mode` flips once, to "post-removal", in T210 commit 3;
 * from then on every listed item still present fails the check. O-TAG writes `frozenAt`.
 *
 * Usage (from the repository root):
 *   npx tsx scripts/legacy/legacy-scope.ts               today's importers, callers and readers
 *   npx tsx scripts/legacy/legacy-scope.ts --markdown    the two generated tables of docs/kpi-f6.md
 *   npx tsx scripts/legacy/legacy-scope.ts --write-doc   rewrites those tables in docs/kpi-f6.md
 *   npx tsx scripts/legacy/legacy-scope.ts --recount-i18n  the message keys only legacy files name
 * In post-removal mode the default command exits 1 on any finding or reachability failure.
 */
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { analyzeReachability, formatReachability } from "./reachability.ts";
import {
  checkScope,
  formatFindings,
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
  frozenAt: null,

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
      lines: 392,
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
    {
      path: `${R}/components/processing-plan-picker.test.ts`,
      lines: 37,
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
    "sourceWorkspace.addChild",
    "sourceWorkspace.editHint",
    "sourceWorkspace.enrichmentEmpty",
    "sourceWorkspace.enrichmentError",
    "sourceWorkspace.fetchUrl",
    "sourceWorkspace.moreMetadata",
    "sourceWorkspace.presetName",
    "sourceWorkspace.removePreset",
    "sourceWorkspace.save",
    "sourceWorkspace.savePreset",
    "sourceWorkspace.savedPresets",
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
      pattern: `${R}/**/*screen*.{ts,tsx}`,
      reachedBy: "screens",
      reason: "screen modules and their frames, parts, copy and locale (the screens tool)"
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
      pattern: `${R}/components/topic-shape/*.ts`,
      reachedBy: "tests",
      reason: "re-export shims; T215 deletes `components/topic-shape/` (spec T215)"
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
  ]
};

// ---------------------------------------------------------------------------------------------
// CLI

export const kpiDocPath = "docs/kpi-f6.md";

async function main(argv: readonly string[]): Promise<number> {
  const root = process.cwd();
  const problems = validateScope(legacyScope, root);
  if (problems.length > 0) {
    console.error(`The scope list is malformed:\n  ${problems.join("\n  ")}`);
    return 1;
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
  const reachability = analyzeReachability(scopeTree.tree, scopeTree.edges, legacyScope);
  console.log(`Mode: ${legacyScope.mode}\n\n${formatFindings(findings)}\n`);
  console.log(formatReachability(reachability));
  if (legacyScope.mode === "post-removal")
    return findings.length > 0 || reachability.failures.length > 0 ? 1 : 0;
  return reachability.failures.length > 0 ? 1 : 0;
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exitCode = await main(process.argv.slice(2));
