import type { AppEventOf } from "../../shared/app-events";
import type { AppSettings } from "../../shared/ipc";
import { useAppEvent } from "../lib/app-events";

/**
 * What the app keeps of the saved settings (the interface language and theme above all) follows the
 * main process (F5 T162): a section of Settings v2 saves through `window.app.settings`, main
 * announces `settings.changed` after the write, and the app reads the app store again. Without
 * this a change made in Settings (the language, the theme) would reach the screen only after a
 * restart. One read per event, never a timer. A store the app is itself about to save (a change
 * waiting in its own debounce) is not read over, and a value read back that is the one the app
 * already has (the echo of its own save) is not applied.
 */

export interface SavedSettingsFollowing {
  /** After the first load of the settings; before it there is nothing to follow. */
  enabled: boolean;
  /** The app holds a change of its own that is not saved yet. */
  appBusy: () => boolean;
  /** The settings the app holds now; a read that carries the same `updatedAt` is dropped. */
  currentApp: () => Pick<AppSettings, "updatedAt"> | null;
  onApp: (saved: AppSettings) => void;
}

/** Whether a `settings.changed` asks the app to read its own store again. */
export function readsAppStore(event: AppEventOf<"settings.changed">): boolean {
  return event.stores.includes("app");
}

export function useFollowSavedSettings(options: SavedSettingsFollowing): void {
  useAppEvent(
    "settings.changed",
    (event) => {
      if (readsAppStore(event) && !options.appBusy()) {
        void window.app.settings
          .getApp()
          .then((saved) => {
            if (options.appBusy() || options.currentApp()?.updatedAt === saved.updatedAt) return;
            options.onApp(saved);
          })
          .catch(() => undefined);
      }
    },
    options.enabled
  );
}
