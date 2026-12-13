import {
  closePanelPriority,
  closeTopDialog,
  dispatchClosePanel,
  openDialogs,
  subscribeClosePanel
} from "./lib/close-panel";
import { applyMenuCommand } from "./lib/menu-commands";
import type { AppMenuCommand, AppViewId } from "../shared/app-menu";
import { useEffect, useMemo, useRef, useState } from "react";
import { formatObjectAddress, type SourceItemType } from "@app/domain";
import { Database, RefreshCw } from "lucide-react";
import {
  createTranslator,
  normalizeLanguageCode,
  type LanguageCode,
  type MessageKey
} from "@app/i18n";
import type { AppSettings, AppSettingsUpdate, DatabaseStatus, SystemInfo } from "../shared/ipc";
import { appSettingsSchema, defaultAppSettings } from "../shared/ipc";
import { cn } from "./lib/cn";
import { waitForDatabaseReady } from "./lib/database-boot";
import { useStableCallback } from "./lib/stable-callback";
import { useDocumentLanguage } from "./lib/document-language";
import { readRememberedTheme, rememberTheme, useResolvedTheme } from "./lib/theme";
import type { ActivityNavigation } from "./components/activity/activity-model";
import { useFirstRun } from "./components/onboarding/use-first-run";
import { Button } from "./components/ui/button";
import { ToastViewport, useToasts } from "./components/ui/toast";
import { useDeepLinks } from "./workspace/destinations/explore/deep-link";
import { usePins } from "./workspace/pin-object";
import { viewHistoryBounds } from "../shared/view-history";
import * as exploreRoot from "./workspace/destinations/explore/ExploreRoot";
import { ExploreNavigator, hoistAction } from "./workspace/destinations/explore/ExploreNavigator";
import { ContextDockContext } from "./workspace/context-dock";
import { PanelStack, panelRegistry } from "./workspace/PanelStack";
import { AddFlowContext, useAddFlow } from "./workspace/add/use-add-flow";
import { newNoteKeyDown, newPartKeyDown } from "./workspace/add/new-note-key";
import { openMostRecentPart } from "./workspace/add/new-part";
import {
  composerEntryActions,
  draftEntryActions,
  focusComposerText,
  importPanelActions,
  partEntryActions
} from "./workspace/panels/import/composer/composer-entry";
import { setDraftOpener } from "./workspace/panels/import/composer/draft-opener";
import {
  pruneRecents,
  readRecents,
  recentsOnObjectChanged,
  sourceExists
} from "./workspace/panels/import/composer/recents";
import { subscribe } from "./lib/app-events";
import {
  WorkbenchStatus,
  workbenchStatus
} from "./workspace/panels/import/composer/workbench-status";
import { chapterReviewHandoff } from "./workspace/panels/import/chapter-review-handoff";
import { composerSession } from "./workspace/panels/import/composer/composer-session";
import { useSwallowFileDrops } from "./workspace/add/use-window-drop";
import { showSourceActions } from "./workspace/add/add-navigation";
import { AddSourceContext } from "./workspace/workspace-bridge";
import { QuickLookHost } from "./workspace/QuickLook";
import { PaletteHost } from "./workspace/palette/PaletteHost";
import { palette } from "./workspace/palette/palette-store";
import { toggleQuickLook } from "./workspace/QuickLookModel";
import { SettingsSurface } from "./settings/SettingsSurface";
import { useFollowSavedSettings } from "./settings/use-follow-saved-settings";
import { Shell } from "./workspace/Shell";
import { hasNavigator } from "./workspace/shell-model";
import type { WorkspaceState } from "./workspace/state";
import type { KeymapResult } from "./workspace/keymap";
import { useContextPanel } from "./workspace/use-context-panel";
import { useViewportWidth, useWorkspace } from "./workspace/use-workspace";

/** The stack's panels: the files of `workspace/panels/`, then Explore's root (T141). */
const stackRegistry = [...panelRegistry, exploreRoot];

const databaseStartupTimeoutMs = 60_000;

/**
 * The settings the interface starts from before the stored ones load. The theme is the one the last
 * session remembered, so the startup screen of an existing install is not drawn in the OS theme.
 */
function createDefaultAppSettings(locale?: string | null): AppSettings {
  return appSettingsSchema.parse({
    ...defaultAppSettings,
    language: normalizeLanguageCode(locale),
    themeMode: readRememberedTheme() ?? defaultAppSettings.themeMode,
    updatedAt: new Date(0).toISOString()
  });
}

function createInitialDatabaseStatus(): DatabaseStatus {
  return {
    state: "starting",
    messageKey: "database.status.starting",
    updatedAt: new Date(0).toISOString()
  };
}

interface AppProps {
  initialDatabaseStatus?: DatabaseStatus;
  initialAppSettings?: AppSettings;
  initialSystemInfo?: SystemInfo | null;
  /** False in a render of the shell alone: the first-run view is not asked for. */
  firstRun?: boolean;
}

export function App({
  initialDatabaseStatus,
  initialAppSettings,
  initialSystemInfo = null,
  firstRun = true
}: AppProps) {
  // F5 T135, T136: the shell's place and the panel stacks (D8). The workspace hook saves the state
  // and routes Cmd-W and Cmd-[ / Cmd-] to the stack.
  const { workspace, dispatch, focusMode, toggleFocusMode } = useWorkspace();
  const viewportWidth = useViewportWidth();
  const [databaseStatus, setDatabaseStatus] = useState<DatabaseStatus>(
    initialDatabaseStatus ?? createInitialDatabaseStatus()
  );
  const [appSettings, setAppSettings] = useState<AppSettings>(
    () =>
      initialAppSettings ??
      createDefaultAppSettings(initialSystemInfo?.locale ?? getBrowserLocale())
  );
  const [, setSystemInfo] = useState<SystemInfo | null>(initialSystemInfo);
  const [hasLoadedAppData, setHasLoadedAppData] = useState(Boolean(initialAppSettings));
  const lastPersistedAppSettings = useRef<AppSettings | null>(initialAppSettings ?? null);
  const pendingAppUpdate = useRef<AppSettingsUpdate>({});
  const appSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const appSaveQueue = useRef<Promise<void>>(Promise.resolve());
  const appSettingsRevision = useRef(0);
  const { toasts, push: pushToast, dismiss: dismissToast } = useToasts();
  const t = useMemo(() => createTranslator(appSettings.language), [appSettings.language]);
  // F5 T143: the context panel beside the stack, which follows the focused panel's object.
  const contextHost = useContextPanel({
    t,
    workspace,
    dispatch,
    viewportWidth,
    stackShown: workspace.destination !== "settings",
    focusMode,
    // Until the note link picker lands (T141/T150) "Ligar a outra nota" opens the palette to find the note.
    onLink: () => handleWorkspaceResult({ type: "openPalette" })
  });
  const isDarkMode = useResolvedTheme(appSettings.themeMode) === "dark";
  // The preference the startup screen of the next launch starts from; the boot defaults are not stored.
  useEffect(() => {
    if (hasLoadedAppData) rememberTheme(appSettings.themeMode);
  }, [hasLoadedAppData, appSettings.themeMode]);
  // Assistive technology and the browser read the interface language from the document.
  useDocumentLanguage(appSettings.language);
  // A file dropped where nothing imports it is swallowed, never opened in place of the app.
  useSwallowFileDrops();
  // A section of Settings v2 saves through main; the app follows what main announces (F5 T162).
  useFollowSavedSettings({
    enabled: hasLoadedAppData,
    appBusy: () =>
      appSaveTimer.current !== null || Object.keys(pendingAppUpdate.current).length > 0,
    currentApp: () => lastPersistedAppSettings.current,
    onApp: (saved) => {
      lastPersistedAppSettings.current = saved;
      setAppSettings(saved);
    }
  });
  // A topic opens beside the focused panel of Explore (D8): from the Library or from a link. It
  // never replaces a screen.
  const openTopic = useStableCallback((topicId: string) => {
    dispatch({ type: "go", destination: "explore" });
    dispatch({
      type: "open",
      address: formatObjectAddress({ kind: "topic", id: topicId }),
      from: workspace.stacks.explore.focus,
      mode: "push"
    });
  });
  // A link from Obsidian or the system opens its object as a panel (D10); a page of the retired
  // wiki says so in a notice.
  useDeepLinks(workspace, dispatch, () => pushToast(t("topics.placeholder.notice"), "info"));
  // The pin of the top panel's object (the frame's pin and Cmd-D), wherever the person is.
  const pin = usePins(workspace, workspace.destination !== "settings", (failure) =>
    pushToast(
      failure === "limit"
        ? t("viewHistory.pinLimit", { values: { count: viewHistoryBounds.pinMax } })
        : t("viewHistory.changeFailed"),
      "error"
    )
  );
  // The first source of the first run (D9, A6): Explore opens with that Source pushed. No toast:
  // the Source's generation strip tells how the import goes, and a toast never floats over content
  // (design record 5.2 and 7.7).
  function openFirstSource(sourceItemId: string) {
    dispatch({
      type: "firstSource",
      address: formatObjectAddress({ kind: "source", id: sourceItemId })
    });
  }

  async function loadAppData() {
    const [loadedAppSettings, loadedSystemInfo] = await Promise.all([
      window.app.settings.getApp(),
      window.app.system.getInfo()
    ]);

    setAppSettings(loadedAppSettings);
    lastPersistedAppSettings.current = loadedAppSettings;
    setSystemInfo(loadedSystemInfo);
    setHasLoadedAppData(true);
  }

  async function bootstrap() {
    void loadSystemInfo();
    setDatabaseStatus((current) => ({
      ...current,
      state: current.state === "failed" ? "starting" : current.state,
      messageKey: current.state === "failed" ? "database.status.starting" : current.messageKey,
      updatedAt: new Date().toISOString()
    }));

    void window.app.database.start().catch(() => undefined);
    const nextDatabaseStatus = await waitForDatabaseReady(window.app, {
      onStatus: setDatabaseStatus,
      timeoutMs: databaseStartupTimeoutMs
    });
    setDatabaseStatus(nextDatabaseStatus);

    if (nextDatabaseStatus.state !== "ready") {
      return;
    }

    await loadAppData();
  }

  async function loadSystemInfo() {
    try {
      const loadedSystemInfo = await window.app.system.getInfo();
      setSystemInfo(loadedSystemInfo);
      setAppSettings((current) => {
        if (current.updatedAt !== new Date(0).toISOString()) {
          return current;
        }

        return appSettingsSchema.parse({
          ...current,
          language: normalizeLanguageCode(loadedSystemInfo.locale)
        });
      });
    } catch {
      setAppSettings((current) => ({
        ...current,
        language: normalizeLanguageCode(current.language)
      }));
    }
  }

  useEffect(() => {
    let isMounted = true;

    async function load() {
      try {
        await bootstrap();
      } catch {
        if (isMounted) {
          setDatabaseStatus({
            state: "failed",
            messageKey: "database.status.failed",
            updatedAt: new Date().toISOString()
          });
        }
      }
    }

    if (!hasLoadedAppData) {
      void load();
    }

    return () => {
      isMounted = false;
    };
  }, [hasLoadedAppData]);

  function errorToastText(error: unknown): string {
    const key =
      error instanceof Error && error.message.startsWith("errors.")
        ? (error.message as MessageKey)
        : "shell.toasts.settingsError";
    return t(key);
  }

  async function flushAppSettings() {
    appSaveTimer.current = null;
    const update = pendingAppUpdate.current;
    pendingAppUpdate.current = {};
    if (Object.keys(update).length === 0) return;
    const revision = appSettingsRevision.current;
    appSaveQueue.current = appSaveQueue.current.then(async () => {
      try {
        const saved = await window.app.settings.updateApp(update);
        lastPersistedAppSettings.current = saved;
        if (revision === appSettingsRevision.current) {
          setAppSettings(saved);
          pushToast(t("shell.toasts.settingsSaved"), "success");
        }
      } catch (error) {
        if (revision === appSettingsRevision.current && lastPersistedAppSettings.current)
          setAppSettings(lastPersistedAppSettings.current);
        pushToast(errorToastText(error), "error");
      }
    });
    await appSaveQueue.current;
  }

  function updateAppSettings(update: AppSettingsUpdate) {
    appSettingsRevision.current++;
    setAppSettings((current) =>
      appSettingsSchema.parse({
        ...current,
        ...update,
        updatedAt: new Date().toISOString()
      })
    );
    pendingAppUpdate.current = { ...pendingAppUpdate.current, ...update };
    if (appSaveTimer.current) clearTimeout(appSaveTimer.current);
    appSaveTimer.current = setTimeout(() => void flushAppSettings(), 500);
  }

  function toggleThemeMode() {
    updateAppSettings({ themeMode: isDarkMode ? "light" : "dark" });
  }

  // These stay below the functions they use: a closure that reaches a function declared later stops
  // the React Compiler lint from checking this component.
  // The rail, the application menu and the shortcuts go to a place the same way.
  const goToPlace = useStableCallback((place: WorkspaceState["destination"]) =>
    dispatch({ type: "go", destination: place })
  );
  const goToView = useStableCallback((view: AppViewId) => goToPlace(view));
  // What an Activity action leads to: a Settings address (a section, or one setting of it).
  const openFromActivity = useStableCallback((target: ActivityNavigation) =>
    dispatch({ type: "open", address: target.address, from: -1, mode: "push" })
  );
  const openInbox = useStableCallback(() => goToView("inbox"));

  // D46 "One composer": Add's "Escrever uma nota" and "Colar link", ⌘⇧N and Cmd-K's command focus
  // the open composer (which takes the entry's kind when it is empty) or open one beside Explore's.
  const openComposer = useStableCallback((kind: SourceItemType) => {
    const entry = composerEntryActions(workspace, kind);
    for (const action of entry.actions) dispatch(action);
    if (entry.reused) composerSession.enter({ kind }, entry.target);
  });

  // D47 "the repeated act": Add's "Continuar" rows, Cmd-K's commands and ⌘⌥N open a container's
  // part composer, or focus the text of the one already open for it (one composer per draft key).
  const openPart = useStableCallback((parentId: string, slot?: number) => {
    const entry = partEntryActions(workspace, parentId, slot);
    for (const action of entry.actions) dispatch(action);
    if (entry.reused && entry.target) focusComposerText(entry.target);
  });
  // F7: a kept manual draft (the Library's drafts) opens its composer, or focuses the one open for it.
  const openDraft = useStableCallback((param: string) => {
    for (const action of draftEntryActions(workspace, param).actions) dispatch(action);
  });
  useEffect(() => setDraftOpener(openDraft), [openDraft]);
  // ⌘⌥N: the most recent container's next part, pruned first so a deleted latest book never opens
  // its "gone" page; with none, a status line and nothing opened.
  const openRecentPart = useStableCallback(() => {
    void openMostRecentPart({
      prune: () => pruneRecents(sourceExists).catch(() => readRecents()),
      open: openPart,
      noRecent: () => workbenchStatus.show(t("addFlow.continue.noRecent"))
    });
  });
  // A book the app deletes leaves "Continuar" and Cmd-K at once (T239 r3).
  useEffect(() => subscribe("object.changed", (event) => recentsOnObjectChanged(event)), []);

  // Adicionar (D32): the picker, the window's drop and the menu share one flow. The new Source is pushed
  // onto Explore's stack at once, with no toast; the import panel opens beside the focused panel.
  const addFlow = useAddFlow({
    openSource: (sourceItemId) => {
      for (const action of showSourceActions(sourceItemId)) dispatch(action);
    },
    openImportPanel: (kind) => {
      if (kind) return openComposer(kind);
      // D46 "One composer": an open import panel is focused, never opened twice.
      for (const action of importPanelActions(workspace).actions) dispatch(action);
    },
    openPart,
    // A long file with chapters stops at its structure review: the import panel is opened (or the
    // open one focused) and takes the file; a panel holding other work answers "busy".
    reviewChapters: (request, onRefused) => {
      const outcome = chapterReviewHandoff.offer(request, onRefused);
      for (const action of importPanelActions(workspace).actions) dispatch(action);
      return outcome;
    }
  });

  // What a shortcut of the workspace does: the commands of a stack that is not there yet do nothing.
  const handleWorkspaceResult = useStableCallback((result: KeymapResult) => {
    switch (result.type) {
      case "openPalette":
        // Cmd-K (T145): a second press closes it.
        return palette.toggle();
      case "newImport":
        // Cmd-N and Adicionar: the file picker, then the new Source on Explore's stack (D32, A7).
        return void addFlow.pickFile();
      case "newNote":
        // ⌘⇧N and Cmd-K's "Escrever uma nota": the composer on a note (D46).
        return openComposer("PersonalNote");
      case "newPart":
        return openRecentPart();
      case "toggleFocusMode":
        return toggleFocusMode();
      case "quickLook":
        // Cmd-Y, from anywhere: the sheet peeks at the row the keyboard is on (Space does it too).
        return toggleQuickLook();
      case "cycleRegion":
        return;
      case "contextTab":
        // ⌥1-⌥6 choose a tab of the context panel (T143).
        contextHost.command(result);
        return;
      case "toggleContext":
        // ⌘⇧\ hides the docked panel, and opens or closes the strip's overlay below 1280 px.
        if (!contextHost.command(result)) dispatch(result);
        return;
      case "go":
        return goToPlace(result.destination);
      case "toggleNavigator":
        // Cmd-\ acts only where a navigator exists (Explore).
        if (hasNavigator(workspace.destination)) dispatch(result);
        return;
      default:
        dispatch(result);
    }
  });

  // Home's first run, Explore's empty root and the empty Library offer the same Add as Cmd-N.
  const addSource = useStableCallback(() => handleWorkspaceResult({ type: "newImport" }));

  const handleMenuCommand = useStableCallback((command: AppMenuCommand) =>
    applyMenuCommand(command, {
      closePanel: () => void dispatchClosePanel(),
      goTo: goToView,
      toggleNavigation: () => handleWorkspaceResult({ type: "toggleNavigator" }),
      toggleTheme: toggleThemeMode,
      workspace: handleWorkspaceResult,
      // "Show only this branch" hoists the tree to the topic in Explore's top panel.
      hoistTopic: () => {
        const action = hoistAction(workspace);
        if (action) dispatch(action);
      }
    })
  );

  useEffect(() => window.app.menu.subscribeCommand(handleMenuCommand), [handleMenuCommand]);

  // ⌘⇧N and ⌘⌥N have no menu row yet (D43 counts the File menu): the renderer reads them, as Cmd-Y.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) =>
      void (
        newNoteKeyDown(event, () => handleWorkspaceResult({ type: "newNote" })) ||
        newPartKeyDown(event, () => handleWorkspaceResult({ type: "newPart" }))
      );
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [handleWorkspaceResult]);

  // Cmd-W: a dialog closes first. The Library and the panels inside views register their own
  // listeners. With nothing open, nothing happens.
  useEffect(
    () => subscribeClosePanel(() => closeTopDialog(openDialogs()), closePanelPriority.dialog),
    []
  );

  // The application menu follows the language the interface shows.
  useEffect(() => {
    void window.app.menu.setLanguage(appSettings.language).catch(() => undefined);
  }, [appSettings.language]);

  // F4 D31: the first-run view stands in for the shell while the library is empty and unrecorded.
  const firstRunScreen = useFirstRun({
    enabled: firstRun && databaseStatus.state === "ready" && hasLoadedAppData,
    language: appSettings.language,
    contentLanguage: appSettings.contentLanguage,
    dark: isDarkMode,
    metadataEnrichmentEnabled: appSettings.metadataEnrichmentEnabled,
    onSettings: (saved) => {
      lastPersistedAppSettings.current = saved;
      setAppSettings(saved);
    },
    onFirstSource: openFirstSource
  });

  if (databaseStatus.state !== "ready" || !hasLoadedAppData) {
    const isFailed = databaseStatus.state === "failed";
    const bootMessageKey =
      databaseStatus.state === "ready" ? "shell.states.loading" : databaseStatus.messageKey;

    return (
      <main
        className={cn(
          "grid min-h-screen place-items-center bg-background px-6 text-foreground",
          isDarkMode && "dark"
        )}
      >
        <section className="grid w-full max-w-sm justify-items-center gap-5 text-center">
          <div
            className={cn(
              "grid h-14 w-14 place-items-center rounded-md border bg-surface",
              isFailed ? "border-danger text-danger" : "border-border-strong text-accent"
            )}
          >
            {isFailed ? (
              <Database className="h-6 w-6" aria-hidden="true" />
            ) : (
              <RefreshCw className="h-6 w-6 animate-spin" aria-hidden="true" />
            )}
          </div>
          <div className="grid gap-2">
            <h1 className="text-xl font-semibold tracking-normal">
              {t(isFailed ? "database.startup.failedTitle" : "database.startup.title")}
            </h1>
            <p className="text-sm text-secondary-foreground" aria-live="polite">
              {t(bootMessageKey)}
            </p>
          </div>
          {isFailed ? (
            <Button
              variant="primary"
              onClick={() => {
                void bootstrap().catch(() => {
                  setDatabaseStatus({
                    state: "failed",
                    messageKey: "database.status.failed",
                    updatedAt: new Date().toISOString()
                  });
                });
              }}
            >
              <RefreshCw aria-hidden="true" />
              {t("shell.actions.retry")}
            </Button>
          ) : null}
        </section>
      </main>
    );
  }

  if (firstRunScreen) return firstRunScreen;

  // The stack is on screen unless Settings covers it.
  const stackShown = workspace.destination !== "settings";
  const settingsShown = workspace.destination === "settings";
  const navigatorOn =
    workspace.destination !== "settings" && workspace.navigator[workspace.destination];
  // Focus mode hides the navigator (design record 8 rule 9).
  const navigatorHidden = focusMode;
  const showNavigator =
    stackShown && hasNavigator(workspace.destination) && navigatorOn && !navigatorHidden;
  return (
    <div className={cn(isDarkMode && "dark")}>
      <Shell
        t={t}
        place={workspace.destination}
        navigatorOn={navigatorOn}
        navigatorHidden={navigatorHidden}
        dataEnabled
        onGo={goToPlace}
        onOpenPalette={() => handleWorkspaceResult({ type: "openPalette" })}
        addFlow={addFlow}
        onNavigateActivity={openFromActivity}
        onOpenInbox={openInbox}
        onOpenTopic={openTopic}
        onWorkspaceKey={handleWorkspaceResult}
        navigator={
          workspace.destination === "explore" ? (
            <ExploreNavigator t={t} workspace={workspace} dispatch={dispatch} />
          ) : undefined
        }
        context={contextHost.element}
      >
        <AddFlowContext.Provider value={addFlow}>
          <AddSourceContext.Provider value={addSource}>
            {/* A note's body lists its relations in full unless the context panel is docked. */}
            <ContextDockContext.Provider value={contextHost.dock}>
              <PanelStack
                t={t}
                workspace={workspace}
                dispatch={dispatch}
                viewportWidth={viewportWidth}
                chrome={{ navigator: showNavigator, context: contextHost.present }}
                shown={stackShown}
                focusMode={focusMode}
                onToggleFocusMode={toggleFocusMode}
                onAdd={addSource}
                registry={stackRegistry}
                pin={pin}
              />
            </ContextDockContext.Provider>
          </AddSourceContext.Provider>
        </AddFlowContext.Provider>
        <SettingsSurface t={t} active={settingsShown} />
      </Shell>
      <QuickLookHost t={t} />
      <PaletteHost
        t={t}
        workspace={workspace}
        dispatch={(actions) => {
          for (const action of actions) dispatch(action);
        }}
        actions={{
          go: goToPlace,
          addSource: () => handleWorkspaceResult({ type: "newImport" }),
          writeNote: () => handleWorkspaceResult({ type: "newNote" }),
          newPart: openPart,
          toggleTheme: toggleThemeMode,
          toggleFocusMode
        }}
      />
      <WorkbenchStatus label={t("addFlow.continue.statusLabel")} />
      <ToastViewport
        toasts={toasts}
        dismissLabel={t("shell.toasts.dismiss")}
        onDismiss={dismissToast}
      />
    </div>
  );
}

function getBrowserLocale(): LanguageCode {
  if (typeof navigator === "undefined") {
    return "en";
  }

  return normalizeLanguageCode(navigator.language);
}
