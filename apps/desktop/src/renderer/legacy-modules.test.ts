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
  "renderer/components/AtomicNoteRelationReferenceText.test.tsx"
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
  "libraryBrowse"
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
  "openedLibraryObjects"
];

/** The removed message namespaces (the first segment of a key). */
const removedNamespaces = [
  // T157
  "knowledgeGraph"
];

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
      removedNamespaces.filter((namespace) => namespace in catalog).map((n) => `${locale}:${n}`)
    );
    expect(left).toEqual([]);
  });
});
