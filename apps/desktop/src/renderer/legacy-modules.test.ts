import { messages } from "@app/i18n";
import { describe, expect, it } from "vitest";

/**
 * The old views the workspace replaced stay gone (D6). Each removal card lists here what it
 * deleted: the files, the IPC channels and the message namespaces. The test fails if a listed file
 * exists again, if any module imports one, or if a listed channel or namespace comes back.
 */

const sources = Object.entries(
  import.meta.glob<string>(
    ["../**/*.ts", "../**/*.tsx", "!../**/*.test.*", "!../**/node_modules/**"],
    { query: "?raw", import: "default", eager: true }
  )
);
/**
 * Every module, as a path under `apps/desktop/src`: the glob names a file of this folder `./x`, not
 * `../renderer/x`.
 */
const everyFile = Object.keys(
  import.meta.glob<string>(["../**/*.ts", "../**/*.tsx", "!../**/node_modules/**"], {
    query: "?raw",
    import: "default"
  })
).map((key) => (key.startsWith("./") ? `renderer/${key.slice(2)}` : key.replace(/^\.\.\//u, "")));

/** The removed modules, as paths under `apps/desktop/src`. */
const removedFiles = [
  // T157: the old Knowledge Graph.
  "renderer/components/KnowledgeGraphDashboard.tsx",
  "renderer/components/KnowledgeGraphDashboard.test.ts",
  "renderer/components/SourceConnectionGraph.tsx",
  "renderer/components/SourceConnectionGraph.test.ts",
  "renderer/components/source-connection-labels.ts",
  "renderer/components/source-connection-labels.test.ts",
  // T156: the Review queue, Search and the old wiki browsers.
  "renderer/components/ReviewQueueView.tsx",
  "renderer/components/SearchView.tsx",
  "renderer/components/search-result-opener.test.ts",
  "renderer/components/WikiWorkspace.tsx",
  "renderer/components/wiki-workspace.test.tsx",
  "renderer/components/WikiNavigationPane.tsx",
  "renderer/components/wiki-navigation-pane.test.tsx",
  "renderer/components/WikiThemeTree.tsx",
  "renderer/components/wiki-theme-tree.test.tsx",
  "renderer/components/wiki-navigation.ts",
  "renderer/components/wiki-navigation.test.ts",
  "renderer/components/topics/WikiPlaceholder.tsx",
  "renderer/components/topics/wiki-placeholder.test.tsx",
  "renderer/components/topics/wiki-topic-history.ts",
  "renderer/components/topics/wiki-topic-history.test.ts",
  "renderer/components/topic-shape/wiki-lens.ts",
  "renderer/workspace/destinations/map/shape/wiki-lens.ts",
  "renderer/workspace/destinations/map/shape/wiki-lens.test.ts",
  "main/services/search-service.ts",
  "main/services/search-service.test.ts",
  // T158: the old Library, the recents list, the old consultation dialog and the IPC they used.
  "renderer/components/LibraryView.tsx",
  "renderer/components/RecentObjects.tsx",
  "renderer/components/recent-objects.test.tsx",
  "renderer/components/library-hidden-view.test.ts",
  "renderer/components/ConsultationDialog.tsx",
  "renderer/components/consultation-dialog.test.tsx",
  "renderer/components/ask/ProfilePicker.tsx",
  "renderer/workspace/panels/source/source-parity.test.tsx",
  "main/services/consultation-ipc.ts",
  "main/services/consultation-ipc.test.ts",
  // T158 review: the Source page parts that only the old Library drew.
  "renderer/workspace/panels/source/source-header.tsx",
  "renderer/workspace/panels/source/source-content.tsx",
  "renderer/workspace/panels/source/source-notes.tsx",
  "renderer/workspace/panels/source/source-overview.tsx",
  "renderer/workspace/panels/source/source-relations.tsx",
  "renderer/components/AtomicNoteRelationReferenceText.tsx",
  "renderer/components/AtomicNoteRelationReferenceText.test.tsx",
  // T166: the old Settings, Jobs, Monitoring and Debug screens, the cards only they drew, the
  // "Old screens" menu and the legacy root of the stack.
  "renderer/components/AdvancedMatchingSettings.tsx",
  "renderer/components/AiClassRoutes.test.tsx",
  "renderer/components/AiClassRoutes.tsx",
  "renderer/components/AiSettingsView.tsx",
  "renderer/components/BackupView.test.tsx",
  "renderer/components/BackupView.tsx",
  "renderer/components/DebugDashboard.tsx",
  "renderer/components/DecisionsDecider.test.tsx",
  "renderer/components/DecisionsDecider.tsx",
  "renderer/components/IntegrationGatewaySettings.tsx",
  "renderer/components/JobsView.tsx",
  "renderer/components/LocalModelsView.tsx",
  "renderer/components/MatchingPresetControls.tsx",
  "renderer/components/MatchingPresets.test.tsx",
  "renderer/components/MatchingResetButton.tsx",
  "renderer/components/MatchingSlider.test.tsx",
  "renderer/components/MatchingSlider.tsx",
  "renderer/components/MonitoringDashboard.test.tsx",
  "renderer/components/MonitoringDashboard.tsx",
  "renderer/components/ObsidianLayoutCard.tsx",
  "renderer/components/ObsidianSyncStatusCard.tsx",
  "renderer/components/RelationLabelsCard.tsx",
  "renderer/components/SettingsView.tsx",
  "renderer/components/TaskHistoryCleanup.tsx",
  "renderer/components/jobs-view-model.test.ts",
  "renderer/components/jobs-view-model.ts",
  "renderer/components/settings-appearance.test.tsx",
  "renderer/components/settings/AdvancedDisclosure.tsx",
  "renderer/components/settings/CalibratedValue.tsx",
  "renderer/components/settings/KnowledgeControls.test.tsx",
  "renderer/components/settings/KnowledgeControls.tsx",
  "renderer/components/settings/MatchingSettingsGroup.tsx",
  "renderer/components/settings/matching-group-model.test.ts",
  "renderer/components/settings/matching-group-model.ts",
  "renderer/components/settings/settings-scopes.test.tsx",
  "renderer/components/task-history-cleanup.test.tsx",
  "renderer/components/ui/switch.tsx",
  "renderer/components/ui/tabs.tsx",
  "renderer/settings/settings-place.test.tsx",
  "renderer/settings/settings-place.ts",
  "renderer/workspace/LegacyMenu.tsx",
  "renderer/workspace/views/legacy-views.test.ts",
  "renderer/workspace/views/legacy-views.tsx",
  "renderer/workspace/views/legacy.panel.tsx"
];

/** The removed IPC channels, by their key in `ipcChannels`. */
const removedChannels = [
  // T157
  "knowledgeGraphDashboardGet",
  "knowledgeGraphSourceConnectionDetailsGet",
  // T156
  "searchQuery",
  "knowledgePendingNotesList",
  // T158
  "consultationAsk",
  "consultationCancel",
  "libraryList",
  "libraryBrowse",
  // T166: nothing reads these any more (jobs.delete, the batches list, the similarity debug list,
  // the saved provider's model list, the parameter capabilities read and the decisions key removal,
  // which Settings reaches through its reset).
  "debugSimilarityRunsList",
  "ingestionBatchesList",
  "jobsDelete",
  "aiModelsList",
  "aiParameterCapabilitiesGet",
  "aiDecisionsRemoveKey"
];

/** The removed `DesktopApi` methods and shared schemas. */
const removedNames = [
  // T157
  "getGraphDashboard",
  "getGraphSourceConnectionDetails",
  "knowledgeGraphDashboardSchema",
  "knowledgeGraphSourceConnectionDetailsSchema",
  "KnowledgeGraphDashboard",
  "KnowledgeGraphSourceConnectionDetails",
  // T156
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
  // T158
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
  // T166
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
];

/** The removed message namespaces (the first segment of a key). */
const removedNamespaces = [
  // T157
  "knowledgeGraph",
  // T166
  "debug",
  "automation"
];

/**
 * Namespaces that left the locales, but whose name the code still uses for something that is not
 * a message (`monitoring.changed`, `window.app.backup`), so only the locales are checked.
 */
const removedLocaleOnlyNamespaces = ["monitoring", "backup"];

const stem = (file: string) => file.replace(/\.(test\.)?tsx?$/u, "");

describe("the removed old views", () => {
  it("have no file left", () => {
    expect(everyFile).toContain("renderer/App.tsx");
    expect(everyFile).toContain("main/ipc.ts");
    const present = removedFiles.filter((file) => everyFile.includes(file));
    expect(present).toEqual([]);
  });

  it("are imported by no module", () => {
    const names = [...new Set(removedFiles.map((file) => stem(file).split("/").at(-1)!))];
    const importers: string[] = [];
    for (const [path, text] of sources)
      for (const name of names)
        if (
          new RegExp(`(?:from\\s+|import\\s*\\(\\s*)["'][^"']*/${name}(?:\\.js)?["']`, "u").test(
            text
          )
        )
          importers.push(`${path} imports ${name}`);
    expect(importers).toEqual([]);
  });

  it("keep their IPC channels, methods and schemas out of the code", () => {
    const found: string[] = [];
    for (const [path, text] of sources)
      for (const name of [...removedChannels, ...removedNames])
        if (new RegExp(`\\b${name}\\b`, "u").test(text)) found.push(`${path} uses ${name}`);
    expect(found).toEqual([]);
  });

  it("keep their message namespaces out of the code", () => {
    const found: string[] = [];
    for (const [path, text] of sources)
      for (const namespace of removedNamespaces)
        if (new RegExp(`["'\`]${namespace}\\.`, "u").test(text))
          found.push(`${path} reads ${namespace}.*`);
    expect(found).toEqual([]);
  });

  it("have no message namespace left in any locale", () => {
    const left = Object.entries(messages).flatMap(([locale, catalog]) =>
      [...removedNamespaces, ...removedLocaleOnlyNamespaces]
        .filter((namespace) => namespace in catalog)
        .map((n) => `${locale}:${n}`)
    );
    expect(left).toEqual([]);
  });
});
