import { createContext, useContext, useLayoutEffect, useRef, type ReactNode } from "react";
import type { MessageKey, Translator } from "@app/i18n";

import type { LegacyViewId } from "../../../shared/app-menu";
import type { AppSettings, AppSettingsUpdate, StorageSettings } from "../../../shared/ipc";
import { InboxScreen } from "../../components/inbox/InboxScreen";
import { JobsView } from "../../components/JobsView";
import { MonitoringDashboard } from "../../components/MonitoringDashboard";
import { SettingsScopeMenu, SettingsView, type SettingsScope } from "../../components/SettingsView";
import type { OpenableNavigation } from "../../components/WhereIsThis";
import type { ToastTone } from "../../components/ui/toast";

/**
 * Every old view the workspace still shows (D6), in one module, so the card that retires them
 * (T166) edits this file and not `App.tsx`. The view a destination hosts as its root until its
 * replacement lands (the Inbox screen) renders through `HostedLegacyView`, which the
 * legacy panel (`legacy.panel.tsx`) places in the stack; Settings and the "Old screens" render
 * through `LegacyScreen` in place of the stack. Their state stays with the app, which passes it
 * down once through `LegacyViewsContext`.
 */

/** What the old views need from the app: their state and what their links do. */
export interface LegacyViewsValue {
  t: Translator;
  appSettings: AppSettings;
  settings: StorageSettings;
  isSaving: boolean;
  /** Opens a source as a panel of the stack (the Monitoring screen's links). */
  openSource: (sourceItemId: string) => void;
  // The Inbox.
  openWikiObject: (navigation: OpenableNavigation) => void;
  openConnectionsSettings: () => void;
  // Settings.
  activeSettingsScope: SettingsScope;
  selectSettingsScope: (scope: SettingsScope) => void;
  updateAppSettings: (update: AppSettingsUpdate) => void;
  updateStorageSettings: (next: StorageSettings) => void;
  selectObsidianVault: () => Promise<void>;
  setMonitoringCapture: (capture: {
    debugMode: boolean;
    debugFullCapture: boolean;
  }) => Promise<void>;
  pushToast: (message: MessageKey, tone: ToastTone) => void;
  /** Where Settings and each old screen were scrolled (`createScreenScroll`). */
  screenScroll: ScreenScroll;
}

/** A screen's scroll box, as the memory reads and writes it. */
export interface ScrollBox {
  scrollTop: number;
}

/**
 * The scroll offsets of Settings and the old screens, which share one box in place of the stack
 * (the old app's per-view offsets): each screen comes back where it was, and choosing a Settings
 * section starts Settings at the top.
 */
export interface ScreenScroll {
  /** The screen `view` shows in `box`, or left (null): a shown screen gets its offset back. */
  show: (view: string, box: ScrollBox | null) => void;
  /** The shown screen was scrolled to `top`. */
  remember: (view: string, top: number) => void;
  /** A Settings section was chosen: Settings starts at the top, now if it is shown. */
  resetSettings: () => void;
}

export function createScreenScroll(): ScreenScroll {
  const offsets = new Map<string, number>();
  let shown: { view: string; box: ScrollBox } | null = null;
  return {
    show(view, box) {
      shown = box ? { view, box } : null;
      if (box) box.scrollTop = offsets.get(view) ?? 0;
    },
    remember(view, top) {
      offsets.set(view, top);
    },
    resetSettings() {
      offsets.set("settings", 0);
      if (shown?.view === "settings") shown.box.scrollTop = 0;
    }
  };
}

export const LegacyViewsContext = createContext<LegacyViewsValue | null>(null);

function useLegacyViews(): LegacyViewsValue {
  const value = useContext(LegacyViewsContext);
  if (!value) throw new Error("An old view renders inside LegacyViewsContext");
  return value;
}

/**
 * A scroll area of its own, which keeps its offset while the view is hidden (a hidden element
 * reads 0) and puts it back when the view shows again.
 */
function ScrollArea({ active, children }: { active: boolean; children: ReactNode }) {
  const node = useRef<HTMLDivElement | null>(null);
  const offset = useRef(0);
  useLayoutEffect(() => {
    if (active && node.current) node.current.scrollTop = offset.current;
  }, [active]);
  return (
    <div
      ref={node}
      className="h-full min-h-0 w-full overflow-auto overscroll-contain p-5"
      onScroll={(event) => {
        if (active) offset.current = event.currentTarget.scrollTop;
      }}
    >
      {children}
    </div>
  );
}

/** The old view that a destination hosts as its root, shown or kept mounted while hidden. */
export function HostedLegacyView({ active }: { active: boolean }) {
  const { t, openWikiObject, openConnectionsSettings } = useLegacyViews();
  return (
    <ScrollArea active={active}>
      <InboxScreen
        t={t}
        active={active}
        onNavigate={openWikiObject}
        onOpenConnections={openConnectionsSettings}
      />
    </ScrollArea>
  );
}

/** Settings or an old screen of the rail's "Old screens" menu, in place of the stack. */
export function LegacyScreen({ view }: { view: "settings" | LegacyViewId }) {
  const legacy = useLegacyViews();
  const { t, screenScroll } = legacy;
  const box = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    screenScroll.show(view, box.current);
    return () => screenScroll.show(view, null);
  }, [view, screenScroll]);
  return (
    <div
      ref={box}
      className="h-full min-h-0 w-full overflow-auto overscroll-contain p-5"
      onScroll={(event) => screenScroll.remember(view, event.currentTarget.scrollTop)}
    >
      {view === "settings" ? (
        // The old Settings keeps its section menu until Settings v2 (T161) brings its own column.
        <div className="flex min-h-full gap-5">
          <nav
            aria-label={t("settings.dashboard.navigation.label")}
            className="sticky top-0 w-60 shrink-0 self-start"
          >
            <SettingsScopeMenu
              activeScope={legacy.activeSettingsScope}
              t={t}
              onScopeChange={legacy.selectSettingsScope}
            />
          </nav>
          <div className="min-w-0 flex-1">
            <SettingsView
              onReset={async () => {
                window.location.reload();
              }}
              activeScope={legacy.activeSettingsScope}
              appSettings={legacy.appSettings}
              settings={legacy.settings}
              isSaving={legacy.isSaving}
              t={t}
              onAppSettingsChange={legacy.updateAppSettings}
              onChange={legacy.updateStorageSettings}
              onSelectObsidianVault={legacy.selectObsidianVault}
              onScopeChange={legacy.selectSettingsScope}
              onToast={(message, tone) => legacy.pushToast(message, tone)}
            />
          </div>
        </div>
      ) : view === "jobs" ? (
        <JobsView t={t} />
      ) : view === "debug" ? (
        <MonitoringDashboard
          enabled={legacy.appSettings.debugMode}
          t={t}
          fullCapture={legacy.appSettings.debugFullCapture}
          onCaptureChange={legacy.setMonitoringCapture}
          onOpenSource={legacy.openSource}
        />
      ) : null}
    </div>
  );
}
