import type { ReactNode } from "react";

/**
 * Every surface of the workspace, in one list. A surface is a place the person looks at: a
 * destination root, an object panel, a Settings section, an overlay, a piece of the shell or a
 * component that a panel, a destination or the shell hosts. The screens tool (`npm run screens`)
 * and `screens.test.tsx` read this list; `surfaces.ts` imports nothing at runtime, so scripts and
 * tests load it as plain data.
 *
 * Paths are relative to `apps/desktop/src/renderer/`. A surface whose implementation file does not
 * exist yet is planned: the screens tool skips it and the coverage test does not ask for its
 * screen module until the file lands. A change that builds a surface writes its screen module at
 * the `screen` path; one that renames or removes an implementation file edits its entry here.
 *
 * Conventions the coverage test enforces:
 * - every `workspace/panels/<kind>.panel.tsx` is the implementation of one entry;
 * - every `workspace/destinations/<name>/<Name>Root.tsx` is the implementation of one entry;
 * - every `*.screen.tsx` under the renderer is the `screen` of one entry.
 */
export type SurfaceKind =
  "chrome" | "destination" | "panel" | "context" | "overlay" | "settings" | "hosted";

export interface SurfaceEntry {
  /** What `--screen <id>` names, and what the frame reports as `data-surface`. */
  readonly id: string;
  readonly kind: SurfaceKind;
  /** The component file the screen renders. */
  readonly implementation: string;
  /** The screen module beside it: `{ surface, fixtures, render }`. */
  readonly screen: string;
  /** An object panel: its success state shows the path ribbon (`[data-path-ribbon]`). */
  readonly ribbon?: true;
  /**
   * Interaction states the screens tool takes of this surface in every run that takes screenshots,
   * without an `--interact` flag (F6 FULLW): a surface with a full-window layer opens it once, at
   * each width and theme, so the layer check, the contrast sampler and the overflow checks see it.
   */
  readonly standing?: readonly StandingInteraction[];
}

/** One standing interaction: the state's name (the shot's `.<name>.png`) and its steps, in `--interact` syntax. */
export interface StandingInteraction {
  readonly name: string;
  readonly steps: string;
}

/** Opens the surface's full-window layer (the button every graph window has) and waits for it to lay out. */
const openLayer: StandingInteraction = {
  name: "full",
  steps: "click:[data-full-window-toggle];wait:900"
};
/** The Note page opens on its list: the Grafo tab first, by keyboard, then the layer. */
const openNoteLayer: StandingInteraction = {
  name: "full",
  steps:
    'focus:[role=tab][id$="-list"];key:ArrowRight;wait:600;click:[data-full-window-toggle];wait:900'
};
const withStanding = (surface: SurfaceEntry, standing: StandingInteraction): SurfaceEntry => ({
  ...surface,
  standing: [standing]
});

/** What a fake `window.app` answers: a value, or a function of the call's arguments, per call path. */
export type ScreenFixtureSet = Readonly<Record<string, unknown>>;

/**
 * What a `<surface>.screen.tsx` exports. `render` returns the real component with its real
 * controller; the fake `window.app` answers its calls from `fixtures` (success and empty), keeps
 * every call pending (loading) or rejects every call (error). A screen module never writes
 * `data-state`: the surface's own frame does.
 */
export interface ScreenModule {
  readonly surface: string;
  readonly fixtures: {
    readonly success: ScreenFixtureSet;
    readonly empty: ScreenFixtureSet;
    /**
     * Only for a surface whose failure needs part of it to load first (a step that opens after a
     * question answered): the calls named here answer, every other call rejects. A fixture that
     * throws makes its call reject. Absent, every call rejects.
     */
    readonly error?: ScreenFixtureSet;
    /**
     * Only for a surface whose loading is a part that reads after the rest is there (a sheet over a
     * table): the calls named here answer, every other call stays pending. Absent, every call does.
     */
    readonly loading?: ScreenFixtureSet;
  };
  /**
   * The surface fills the whole window (the shell, the rail): the screens tool shows it edge to edge
   * at the stated width, with no padding around it. Absent, the surface sits on a padded stand.
   */
  readonly fullWindow?: true;
  render(): ReactNode;
}

export const screenModes = ["loading", "empty", "error", "success"] as const;
export type ScreenMode = (typeof screenModes)[number];

const entry = (
  id: string,
  kind: SurfaceKind,
  implementation: string,
  screen: string,
  ribbon?: true
): SurfaceEntry =>
  ribbon ? { id, kind, implementation, screen, ribbon } : { id, kind, implementation, screen };

const panel = (kind: string, ribbon?: true): SurfaceEntry =>
  entry(
    kind,
    "panel",
    `workspace/panels/${kind}.panel.tsx`,
    `workspace/panels/${kind}.screen.tsx`,
    ribbon
  );

const destination = (name: string, component: string): SurfaceEntry =>
  entry(
    `destination-${name}`,
    "destination",
    `workspace/destinations/${name}/${component}Root.tsx`,
    `workspace/destinations/${name}/${name}.screen.tsx`
  );

const section = (name: string, component: string): SurfaceEntry =>
  entry(
    `settings-${name}`,
    "settings",
    `settings/sections/${name}/${component}Section.tsx`,
    `settings/sections/${name}/${name}.screen.tsx`
  );

const contextTab = (name: string): SurfaceEntry =>
  entry(
    `context-${name}`,
    "context",
    `workspace/context/${name}-tab.tsx`,
    `workspace/context/${name}-tab.screen.tsx`
  );

export const surfaces: readonly SurfaceEntry[] = [
  // The shell (T135, T136).
  entry("shell", "chrome", "workspace/Shell.tsx", "workspace/Shell.screen.tsx"),
  entry("rail", "chrome", "workspace/Rail.tsx", "workspace/Rail.screen.tsx"),
  entry("panel-stack", "chrome", "workspace/PanelStack.tsx", "workspace/PanelStack.screen.tsx"),
  entry("panel-frame", "chrome", "workspace/PanelFrame.tsx", "workspace/PanelFrame.screen.tsx"),

  // The primitives sheet (T124): every first-party primitive of components/ui on the tokens.
  entry(
    "primitives",
    "chrome",
    "components/ui/primitives-sheet.tsx",
    "components/ui/primitives.screen.tsx"
  ),

  // The five destinations; each root hosts its navigator and its content.
  destination("home", "Home"),
  destination("explore", "Explore"),
  destination("library", "Library"),
  destination("inbox", "Inbox"),
  withStanding(destination("map", "Map"), openLayer),
  // Explore with a note open: the tree's window under the topic it is placed in, with its "Abrir o
  // tópico · mais N itens" row and a long topic name on three lines (T222).
  entry(
    "destination-explore-window",
    "destination",
    "workspace/destinations/explore/ExploreNavigator.tsx",
    "workspace/destinations/explore/explore-window.screen.tsx"
  ),
  // The Inbox and the Map as the previous panel of a stack: their list and table in the 240 px column.
  entry(
    "destination-inbox-compact",
    "destination",
    "components/inbox/InboxView.tsx",
    "workspace/destinations/inbox/inbox-compact.screen.tsx"
  ),
  entry(
    "destination-map-compact",
    "destination",
    "workspace/destinations/map/shape/MapTable.tsx",
    "workspace/destinations/map/map-compact.screen.tsx"
  ),
  // The Map › Árvore of a tree with one level (the live library's shape): one full-width column.
  // The real root on the fixture's tree; what is its own is the tree of the fixture.
  entry(
    "destination-map-one-level",
    "destination",
    "workspace/destinations/map/shape/shape-fixtures.ts",
    "workspace/destinations/map/map-one-level.screen.tsx"
  ),
  withStanding(
    entry(
      "map-relations",
      "destination",
      "workspace/destinations/map/relations/RelationsLens.tsx",
      "workspace/destinations/map/relations/relations.screen.tsx"
    ),
    openLayer
  ),
  // The Grafo centred on one note ("Centro: uma nota", F6 T212): the dial, its key and its readout.
  withStanding(
    entry(
      "map-dial",
      "destination",
      "components/viz/dial/Dial.tsx",
      "components/viz/dial/dial.screen.tsx"
    ),
    openLayer
  ),
  // The same lens over the record's forty neighbours (F6 XFIX): the dense dial, with its 13-40 leaders and dots.
  withStanding(
    entry(
      "map-dial-dense",
      "destination",
      "components/viz/dial/dial-screen-parts.tsx",
      "components/viz/dial/dial-dense.screen.tsx"
    ),
    openLayer
  ),
  // The Grafo's table alone ("Só tabela"): a large branch with the notice and the lists around it.
  entry(
    "map-relations-table",
    "destination",
    "workspace/destinations/map/relations/RelationsTable.tsx",
    "workspace/destinations/map/relations/relations-table.screen.tsx"
  ),
  // Map › Ramo (F6 T216): one branch as an outline, the selected note's connections in the gutter.
  withStanding(
    entry(
      "map-ramo",
      "destination",
      "workspace/destinations/map/branch/RamoLens.tsx",
      "workspace/destinations/map/branch/ramo.screen.tsx"
    ),
    openLayer
  ),
  // Map › Ramo on a flat tree's leaf topic before a note is picked (T233 V2 round 2): a card's worth
  // of its notes, then "+N notas", the empty connections column's place saying the next action.
  withStanding(
    entry(
      "map-ramo-leaf",
      "destination",
      "workspace/destinations/map/branch/ramo-model.ts",
      "workspace/destinations/map/branch/ramo-leaf.screen.tsx"
    ),
    openLayer
  ),
  // Map › Ramo on a topic whose subtopics are leaves, before a note is picked (T233 V2 round 3):
  // the largest opens, "você está aqui", the next action in the drawing and the readout.
  withStanding(
    entry(
      "map-ramo-topic",
      "destination",
      "workspace/destinations/map/branch/__fixtures__/ramo-topic-fixtures.ts",
      "workspace/destinations/map/branch/ramo-topic.screen.tsx"
    ),
    openLayer
  ),
  // Map › Atlas (F7): the whole library as a land of its areas, with relief.
  withStanding(
    entry(
      "map-atlas",
      "destination",
      "workspace/destinations/map/atlas/AtlasLens.tsx",
      "workspace/destinations/map/atlas/atlas.screen.tsx"
    ),
    openLayer
  ),
  // Map › Atlas with a note chosen, and with a topic chosen: the selection's arcs and panel.
  withStanding(
    entry(
      "map-atlas-note",
      "destination",
      "workspace/destinations/map/atlas/atlas-selection.ts",
      "workspace/destinations/map/atlas/atlas-note.screen.tsx"
    ),
    openLayer
  ),
  withStanding(
    entry(
      "map-atlas-topic",
      "destination",
      "workspace/destinations/map/atlas/__fixtures__/atlas-screen-fixtures.tsx",
      "workspace/destinations/map/atlas/atlas-topic.screen.tsx"
    ),
    openLayer
  ),
  // Map › Grafo › "Todos os ramos" and "Globo 3D" (F7, the owner's request of 2026-12-10): the
  // whole library as a living graph, in the plane and as a globe, with its panel.
  withStanding(
    entry(
      "map-library",
      "destination",
      "workspace/destinations/map/library/LibraryGraphLens.tsx",
      "workspace/destinations/map/library/library.screen.tsx"
    ),
    openLayer
  ),
  withStanding(
    entry(
      "map-globe",
      "destination",
      "workspace/destinations/map/library/__fixtures__/library-screen-fixtures.tsx",
      "workspace/destinations/map/library/library-globe.screen.tsx"
    ),
    openLayer
  ),
  // The plane with a note chosen, and a small library with two notes left in place by the person.
  withStanding(
    entry(
      "map-library-selected",
      "destination",
      "workspace/destinations/map/library/library-model.ts",
      "workspace/destinations/map/library/library-selected.screen.tsx"
    ),
    openLayer
  ),
  withStanding(
    entry(
      "map-library-tiny",
      "destination",
      "workspace/destinations/map/library/library-pins.ts",
      "workspace/destinations/map/library/library-tiny.screen.tsx"
    ),
    openLayer
  ),
  // The plane with a query in the panel's search (the app's engine, its results held up), and the
  // Map's header over the lens: the Grafo tab with the switch of its views.
  withStanding(
    entry(
      "map-library-search",
      "destination",
      "workspace/destinations/map/library/library-search.tsx",
      "workspace/destinations/map/library/library-search.screen.tsx"
    ),
    openLayer
  ),
  withStanding(
    entry(
      "destination-map-library",
      "destination",
      // The Map itself is `destination-map`'s; this state is the route that opens it on the plane.
      "workspace/route.ts",
      "workspace/destinations/map/library/library-map.screen.tsx"
    ),
    openLayer
  ),

  // Panels, one file per kind (the object kinds show the path ribbon).
  panel("source", true),
  // The Source panel landed on a cited passage (`#passage`): the reader with a table and markers.
  entry(
    "source-passage",
    "panel",
    "workspace/panels/source-screen-frame.tsx",
    "workspace/panels/source-passage.screen.tsx"
  ),
  // The landing on a passage the text cannot place: the passage list open, at the list's size.
  // The real panel in the frame of `source-passage`; what is its own is the paper of the fixture.
  entry(
    "source-passages",
    "panel",
    "workspace/panels/source/source-panel-fixtures.ts",
    "workspace/panels/source-passages.screen.tsx"
  ),
  // The Source panel with a long text read in many small sections: the ruler's "+N seções" (T222).
  entry(
    "source-sections",
    "panel",
    "workspace/panels/source/source-sections-fixtures.ts",
    "workspace/panels/source-sections.screen.tsx"
  ),
  // The Source panel's Connections tab with an applied, a suggested and a kept connection (T222).
  entry(
    "source-connections",
    "panel",
    "workspace/panels/source/source-connections-fixtures.ts",
    "workspace/panels/source-connections.screen.tsx"
  ),
  // A book's Source page as the workbench (T240, D47): 7 of 12 chapters, a draft, the plan.
  entry(
    "source-workbench",
    "panel",
    "workspace/panels/source/source-workbench-fixtures.ts",
    "workspace/panels/source-workbench.screen.tsx"
  ),
  // An issue's workbench: its articles by first page, and the stale line with A2's action (T240).
  entry(
    "source-workbench-issue",
    "panel",
    "workspace/panels/source/source-workbench-issue-fixtures.ts",
    "workspace/panels/source-workbench-issue.screen.tsx"
  ),
  // A chapter's page: "Capítulo 7 de <livro>", its neighbours and the book's card (T240).
  entry(
    "source-workbench-part",
    "panel",
    "workspace/panels/source/source-workbench-part-fixtures.ts",
    "workspace/panels/source-workbench-part.screen.tsx"
  ),
  // The order editor on a book whose two chapters share a number; "Escrever" on a planned row (T240).
  entry(
    "source-workbench-order",
    "panel",
    "workspace/panels/source/source-workbench-order-fixtures.ts",
    "workspace/panels/source-workbench-order.screen.tsx"
  ),
  // A book and one of its chapters in two Source panels side by side (T240).
  entry(
    "source-workbench-pair",
    "panel",
    "workspace/panels/source/source-workbench-pair-fixtures.ts",
    "workspace/panels/source-workbench-pair.screen.tsx"
  ),
  // Editing a source where it is shown (D47, T241): the form in "Detalhes" with fields changed.
  entry(
    "source-edit",
    "panel",
    "workspace/panels/source/edit/source-edit-fixtures.ts",
    "workspace/panels/source-edit.screen.tsx"
  ),
  // The form's save refused (the version moved): the band, every typed value kept; then the reload.
  entry(
    "source-edit-conflict",
    "panel",
    "workspace/panels/source/edit/conflict-fixtures.ts",
    "workspace/panels/source-edit-conflict.screen.tsx"
  ),
  // The text in "Conteúdo", a section rewritten; then the strip after the save and its line.
  entry(
    "source-edit-text",
    "panel",
    "workspace/panels/source/edit/text-fixtures.ts",
    "workspace/panels/source-edit-text.screen.tsx"
  ),
  // The text's save refused: "Copiar meu texto" beside the reload and the discard.
  entry(
    "source-edit-text-conflict",
    "panel",
    "workspace/panels/source/edit/text-conflict-fixtures.ts",
    "workspace/panels/source-edit-text-conflict.screen.tsx"
  ),
  // The run guard: the notes started while the form was open; the save waits for them.
  entry(
    "source-edit-locked",
    "panel",
    "workspace/panels/source/edit/locked-fixtures.ts",
    "workspace/panels/source-edit-locked.screen.tsx"
  ),
  // The run guard on a paused run (N2): any unfinished run holds editing, said by its state.
  entry(
    "source-edit-paused",
    "panel",
    "workspace/panels/source/edit/paused-fixtures.ts",
    "workspace/panels/source-edit-paused.screen.tsx"
  ),
  // Stored values a save would drop (N1): an older import's book, its form with the values flagged.
  entry(
    "source-edit-legacy",
    "panel",
    "workspace/panels/source/edit/legacy-fixtures.ts",
    "workspace/panels/source-edit-legacy.screen.tsx"
  ),
  // After an update: the notes the person edited or approved, kept with the previous text.
  entry(
    "source-previous-notes",
    "panel",
    "workspace/panels/source/edit/previous-notes-fixtures.ts",
    "workspace/panels/source-previous-notes.screen.tsx"
  ),
  // The same book's rename: ↵ names what the save would drop, under the field.
  entry(
    "source-edit-legacy-rename",
    "panel",
    "workspace/panels/source/edit/legacy-rename-fixtures.ts",
    "workspace/panels/source-edit-legacy-rename.screen.tsx"
  ),
  // A creator's ORCID and sort name kept under a changed name: named for a check before the save.
  entry(
    "source-edit-carried",
    "panel",
    "workspace/panels/source/edit/carried-fixtures.ts",
    "workspace/panels/source-edit-carried.screen.tsx"
  ),
  // "Renomear": the title a field in the `h1`; then its refused save recovered in that field.
  entry(
    "source-edit-rename",
    "panel",
    "workspace/panels/source/edit/rename-fixtures.ts",
    "workspace/panels/source-edit-rename.screen.tsx"
  ),
  // The persistent line after a text edit, on every tab; "Detalhes" at rest with "Editar fonte E".
  entry(
    "source-edit-stale",
    "panel",
    "workspace/panels/source/edit/stale-fixtures.ts",
    "workspace/panels/source-edit-stale.screen.tsx"
  ),
  panel("note", true),
  panel("topic", true),
  panel("entity", true),
  panel("question", true),
  // The Question page while its Ask writes the answer (the stage, the paragraphs as they arrive).
  entry(
    "question-live",
    "panel",
    "workspace/panels/ask/QuestionPageView.tsx",
    "workspace/panels/question-live.screen.tsx"
  ),
  // The confirmation before a source is deleted, over the Source panel it opens from (T158-pre).
  entry(
    "source-delete",
    "panel",
    "workspace/panels/source/source-delete-dialog.tsx",
    "workspace/panels/source-delete.screen.tsx"
  ),
  panel("ask"),
  panel("search"),
  // The import (D20, T208): a new import at `memora://import`, then the parts of the import in their
  // panel frame and the first run's import step. A source is edited on its own page (D47, T241: the
  // `source-edit*` screens; `import-edit` is gone with its panel host).
  entry(
    "import",
    "panel",
    "workspace/panels/import.panel.tsx",
    "workspace/panels/import/import.screen.tsx"
  ),
  entry(
    "import-options-next",
    "panel",
    "workspace/panels/import/MoreOptions.tsx",
    "workspace/panels/import/import-options-next.screen.tsx"
  ),
  entry(
    "import-reading-next",
    "panel",
    "workspace/panels/import/FileReading.tsx",
    "workspace/panels/import/import-reading-next.screen.tsx"
  ),
  entry(
    "import-structure-next",
    "panel",
    "workspace/panels/import/StructureEditor.tsx",
    "workspace/panels/import/import-structure-next.screen.tsx"
  ),
  entry(
    "import-compose-next",
    "panel",
    "workspace/panels/import/Composer.tsx",
    "workspace/panels/import/import-compose-next.screen.tsx"
  ),
  entry(
    "import-catalogue-next",
    "panel",
    "workspace/panels/import/CatalogueBlock.tsx",
    "workspace/panels/import/import-catalogue-next.screen.tsx"
  ),
  entry(
    "first-import-step",
    "hosted",
    "workspace/panels/import/FirstImportStep.tsx",
    "workspace/panels/import/first-import-step.screen.tsx"
  ),

  // The context panel and its six tabs (D31).
  entry(
    "context-panel",
    "context",
    "workspace/ContextPanel.tsx",
    "workspace/ContextPanel.screen.tsx"
  ),
  contextTab("connections"),
  contextTab("mentions"),
  contextTab("evidence"),
  withStanding(contextTab("graph"), openLayer),
  contextTab("history"),
  contextTab("ask"),
  // The topic panel's shape block (F6 T213): its subtopics as a list-icicle.
  entry(
    "context-topic-shape",
    "context",
    "workspace/context/topic-shape-block.tsx",
    "workspace/context/topic-shape-block.screen.tsx"
  ),
  // The same block with a structure change waiting for review (F6 T215): its pending line.
  entry(
    "context-topic-pending",
    "context",
    "workspace/context/topic-pending-line.tsx",
    "workspace/context/topic-pending-line.screen.tsx"
  ),

  // Overlays: Cmd-K, the Add menu, the drop overlay and quick-look (a non-modal sheet).
  entry(
    "palette",
    "overlay",
    "workspace/palette/Palette.tsx",
    "workspace/palette/palette.screen.tsx"
  ),
  entry("add-menu", "overlay", "workspace/add/AddMenu.tsx", "workspace/add/add-menu.screen.tsx"),
  entry(
    "drop-overlay",
    "overlay",
    "workspace/add/DropOverlay.tsx",
    "workspace/add/drop-overlay.screen.tsx"
  ),
  entry("quick-look", "overlay", "workspace/QuickLook.tsx", "workspace/QuickLook.screen.tsx"),
  // The hover card of every object link (T144): a Markdown link, a path crumb, a "where it sits".
  entry("object-card", "overlay", "workspace/ObjectLink.tsx", "workspace/ObjectLink.screen.tsx"),

  entry(
    "library-peek",
    "overlay",
    "workspace/destinations/library/LibraryPeek.tsx",
    "workspace/destinations/library/library-peek.screen.tsx"
  ),

  // The Library's other forms: the previous panel's title list, the Perguntas tab and the Compacto
  // density (T149).
  entry(
    "library-compact",
    "destination",
    "workspace/destinations/library/LibraryList.tsx",
    "workspace/destinations/library/library-compact.screen.tsx"
  ),
  entry(
    "library-questions",
    "destination",
    "workspace/destinations/library/LibraryQuestions.tsx",
    "workspace/destinations/library/library-questions.screen.tsx"
  ),
  entry(
    "library-dense",
    "destination",
    "workspace/destinations/library/LibraryGrid.tsx",
    "workspace/destinations/library/library-dense.screen.tsx"
  ),

  // Settings v2: the surface and its seven sections.
  entry("settings", "settings", "settings/SettingsSurface.tsx", "settings/settings.screen.tsx"),
  section("general", "General"),
  section("ai", "Ai"),
  section("knowledge", "Knowledge"),
  section("library", "Library"),
  section("integrations", "Integrations"),
  section("privacy", "Privacy"),
  section("advanced", "Advanced"),
  entry(
    "settings-diagnostics",
    "settings",
    "settings/diagnostics/DiagnosticsGroup.tsx",
    "settings/diagnostics/diagnostics.screen.tsx"
  ),
  // The question before ChatGPT is disconnected, under its row in Settings > AI (T166-pre).
  entry(
    "settings-ai-disconnect",
    "settings",
    "settings/sections/ai/CodexDisconnect.tsx",
    "settings/sections/ai/ai-disconnect.screen.tsx"
  ),

  // Components that keep their own screen inside a host: the Inbox and Map roots host the Inbox
  // screen and Shape (T142), the shell hosts Activity, the app hosts the first run, and the Note and
  // Topic panels host the note and topic pages (T141).
  entry("inbox", "hosted", "components/inbox/InboxScreen.tsx", "components/inbox/inbox.screen.tsx"),
  entry(
    "shape",
    "hosted",
    "workspace/destinations/map/shape/ShapeScreen.tsx",
    "workspace/destinations/map/shape/shape.screen.tsx"
  ),
  entry(
    "activity",
    "hosted",
    "components/activity/ActivityHost.tsx",
    "components/activity/activity.screen.tsx"
  ),
  entry(
    "onboarding",
    "hosted",
    "components/onboarding/use-first-run.tsx",
    "components/onboarding/onboarding.screen.tsx"
  ),
  withStanding(
    entry(
      "note-page",
      "hosted",
      "components/note-page/NotePage.tsx",
      "components/note-page/note-page.screen.tsx"
    ),
    openNoteLayer
  ),
  entry(
    "topic-page",
    "hosted",
    "components/topic-page/TopicPage.tsx",
    "components/topic-page/topic-page.screen.tsx"
  ),
  // The visualization primitives (F6 T200): the chart frame in four states, the LabelBoard's debug
  // overlay at density, the scales and the headline templates, on the tokens.
  entry(
    "viz-primitives",
    "chrome",
    "components/viz/viz-primitives-sheet.tsx",
    "components/viz/viz-primitives.screen.tsx"
  ),

  // The forms gallery (T198): the form and feedback primitives of D17 in each state.
  entry(
    "primitives-forms",
    "chrome",
    "components/ui/primitives-forms.tsx",
    "components/ui/primitives-forms.screen.tsx"
  ),

  // The controls gallery (T199): buttons in every state, text and number fields, sliders, switches and tags.
  entry(
    "primitives-controls",
    "chrome",
    "components/ui/primitives-controls.tsx",
    "components/ui/primitives-controls.screen.tsx"
  ),

  // The settings gallery (T199): number fields, sliders, switches and toasts, in the four states of a load.
  entry(
    "primitives-settings",
    "chrome",
    "components/ui/primitives-settings.tsx",
    "components/ui/primitives-settings.screen.tsx"
  ),

  // The feedback gallery (T199): the Meter and the table, in the four states of a load.
  entry(
    "primitives-feedback",
    "chrome",
    "components/ui/primitives-feedback.tsx",
    "components/ui/primitives-feedback.screen.tsx"
  ),

  // The local connection right after a pairing: the one connection code, shown once (CHX-1).
  entry(
    "settings-integrations-pairing",
    "settings",
    "settings/sections/integrations/GatewayRow.tsx",
    "settings/sections/integrations/integrations-pairing.screen.tsx"
  ),

  // The Question as the previous panel beside a passage opened from one of its citations: its
  // numbered sources, the citing one marked (T223, gate U2's eighth reading). The real panel; what
  // is its own is the rule that finds the citing citation (`opensSamePassage`).
  entry(
    "question-compact",
    "panel",
    "workspace/panels/ask/answer-model.ts",
    "workspace/panels/question-compact.screen.tsx"
  ),

  // Two states of Settings the section screens do not show (T219): a library with no Obsidian vault
  // yet (the rows that wait for one), and Advanced with the built-in Balanced preset (read-only values).
  entry(
    "settings-integrations-no-vault",
    "settings",
    "settings/sections/integrations/ObsidianRows.tsx",
    "settings/sections/integrations/integrations-no-vault.screen.tsx"
  ),
  entry(
    "settings-advanced-locked",
    "settings",
    "settings/sections/advanced/MatchingGroup.tsx",
    "settings/sections/advanced/advanced-locked.screen.tsx"
  ),

  // The part composer of D47 (T239): a chapter written from its book, `import?parent=<id>`.
  entry(
    "import-part",
    "panel",
    "workspace/panels/import/composer/PartFields.tsx",
    "workspace/panels/import/import-part.screen.tsx"
  ),

  // The three dialogs that left the native <dialog> (T219), behind buttons for `--interact`.
  entry(
    "moved-dialogs",
    "chrome",
    "components/moved-dialogs-screen-frame.tsx",
    "components/moved-dialogs.screen.tsx"
  ),

  // The Inbox alluvial (F6 T215) in its two hosts: the Inbox's structure item, and Map › Árvore's
  // history in the inspector's column, each with its full-window layer opened once.
  withStanding(
    entry(
      "inbox-structure",
      "hosted",
      "components/inbox/InboxDiff.tsx",
      "components/inbox/inbox-structure.screen.tsx"
    ),
    openLayer
  ),
  withStanding(
    entry(
      "shape-history",
      "hosted",
      "workspace/destinations/map/shape/ShapeChanges.tsx",
      "workspace/destinations/map/shape/shape-history.screen.tsx"
    ),
    openLayer
  ),

  // The raw-colour codemod's captures (F6 T220): the prompt catalog editor of Settings › Advanced
  // and the connections between sources of the Source page's Connections tab, each on its own.
  entry(
    "settings-prompts",
    "hosted",
    "settings/sections/ai/PromptsSettingsView.tsx",
    "settings/sections/ai/prompts.screen.tsx"
  ),
  entry(
    "source-relations",
    "hosted",
    "components/relations/SourceRelationsList.tsx",
    "components/relations/source-relations.screen.tsx"
  ),

  // T242 (D47): the contents plan, many parts at once and the container entry, each in the real
  // panel. The planner on a new book (5b; `--interact saved=click:[data-plan-save]` for 5c), empty
  // as it opens; its refused save, and a paste with no line read.
  entry(
    "source-plan",
    "panel",
    "workspace/panels/source/parts/planner/Planner.tsx",
    "workspace/panels/source/parts/planner/source-plan.screen.tsx"
  ),
  entry(
    "source-plan-problems",
    "panel",
    "workspace/panels/source/parts/planner/contents-fixtures.ts",
    "workspace/panels/source/parts/planner/source-plan-problems.screen.tsx"
  ),
  // "Colar vários capítulos" on the book in progress (6a), empty as it opens; after a partial
  // failure (6b), and a paste with no heading.
  entry(
    "source-bulk",
    "panel",
    "workspace/panels/import/bulk/BulkPaste.tsx",
    "workspace/panels/import/bulk/source-bulk.screen.tsx"
  ),
  entry(
    "source-bulk-resume",
    "panel",
    "workspace/panels/import/bulk/bulk-screen-fixtures.ts",
    "workspace/panels/import/bulk/source-bulk-resume.screen.tsx"
  ),
  // The rows the paste flags before creating (H5): a taken number, a text already in the Library,
  // two rows with one title; empty, chapters the book already has.
  entry(
    "source-bulk-flags",
    "panel",
    "workspace/panels/import/bulk/bulk-model.ts",
    "workspace/panels/import/bulk/source-bulk-flags.screen.tsx"
  ),
  // "Novo livro, revista ou artigo…": a title's records (7b), the lookup off (7e); an issue (7g).
  entry(
    "import-container",
    "panel",
    "workspace/panels/import/identify/container-screen-parts.tsx",
    "workspace/panels/import/identify/import-container.screen.tsx"
  ),
  entry(
    "import-container-issue",
    "panel",
    "workspace/panels/import/identify/container-entry.ts",
    "workspace/panels/import/identify/import-container-issue.screen.tsx"
  ),
  // Home after a first import that left three notes on the tree's root (T233 V2, round 3): the
  // briefing and the strip say "sem lugar" as the Map does, and the strip adds up to its total.
  entry(
    "destination-home-unsorted",
    "destination",
    "workspace/destinations/home/home-fixtures.ts",
    "workspace/destinations/home/home-unsorted.screen.tsx"
  ),
  // The Grafo's notes view over a dense branch (T233 round 3): 40 notes, a topic of 20 and 93
  // suggestions, the live cluster that drew as one blob; its dots spread inside the topic's disc.
  entry(
    "map-relations-dense",
    "destination",
    "workspace/destinations/map/relations/__fixtures__/density-fixtures.ts",
    "workspace/destinations/map/relations/relations-dense.screen.tsx"
  ),
  // The Map › Árvore of a deep tree right after its first import (T233 round 3): one fill step on
  // every block, so the parts take their area's colour; at 960 the whole tree, never one area.
  entry(
    "destination-map-first-import",
    "destination",
    "workspace/destinations/map/shape/__fixtures__/first-import-fixtures.ts",
    "workspace/destinations/map/shape/map-first-import.screen.tsx"
  )
];

export function surfaceById(id: string): SurfaceEntry | undefined {
  return surfaces.find((surface) => surface.id === id);
}
