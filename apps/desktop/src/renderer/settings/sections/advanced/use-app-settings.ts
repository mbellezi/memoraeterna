import { useCallback, useEffect, useRef, useState } from "react";

import type { AppSettings, AppSettingsUpdate } from "../../../../shared/ipc";
import { readOnEvents, settingsTouch } from "../../../lib/status-followers";
import { useSettings } from "../../settings-context";

/**
 * The app settings the Advanced section edits as one document (the matching values and their
 * presets): read once when Settings is shown and again on each `settings.changed` of the app
 * store, never on a timer. A hidden Settings (the shell's `active` contract) reads nothing, listens
 * to nothing and changes no state: the values that were shown stay, and the read starts again when
 * Settings is shown. Saves go one after the other, each built from the latest saved document, so
 * two quick edits of one group never write over each other. While the read that starts when Settings
 * is shown has not answered (`refreshing`), the document held may be older than the stored one: a
 * save waits for that read and is built on its answer, and one whose read failed is refused, never
 * sent on the stale document.
 */

export type AppChange = AppSettingsUpdate | ((current: AppSettings) => AppSettingsUpdate | null);

export interface AppSettingsState {
  status: "loading" | "error" | "ready";
  settings: AppSettings | null;
  /** The last save failed and nothing was changed; the next save or a read clears it. */
  saveFailed: boolean;
  /** Settings was just shown and its read has not answered: saves wait for it. */
  refreshing: boolean;
  /** Saves a change; false when it failed (or the change had nothing to write). */
  save: (change: AppChange) => Promise<boolean>;
  retry: () => void;
}

/** The read a save waits for: pending until it answers, then ok or failed. */
interface Gate {
  state: "pending" | "ok" | "failed";
  promise: Promise<boolean>;
  settle: (ok: boolean) => void;
}

function newGate(): Gate {
  const gate: Gate = { state: "pending", promise: Promise.resolve(false), settle: () => undefined };
  gate.promise = new Promise<boolean>((resolve) => {
    gate.settle = (ok) => {
      if (gate.state !== "pending") return;
      gate.state = ok ? "ok" : "failed";
      resolve(ok);
    };
  });
  return gate;
}

export function useAppSettings(): AppSettingsState {
  const { active } = useSettings();
  // What a write that finishes later asks: is Settings shown now.
  const activeNow = useRef(active);
  useEffect(() => {
    activeNow.current = active;
  }, [active]);
  const [status, setStatus] = useState<AppSettingsState["status"]>("loading");
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  // True from the moment Settings is shown until its read answers (adjusted while rendering).
  const [refreshing, setRefreshing] = useState(active);
  const [wasActive, setWasActive] = useState(active);
  if (active !== wasActive) {
    setWasActive(active);
    if (active) setRefreshing(true);
  }
  const gate = useRef<Gate>(newGate());
  const latest = useRef<AppSettings | null>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const follower = useRef<ReturnType<typeof readOnEvents> | null>(null);

  const accept = useCallback((next: AppSettings) => {
    // The latest document is kept for the next save; what is drawn waits until Settings is shown,
    // when the read that starts then brings it up to date.
    latest.current = next;
    if (!activeNow.current) return;
    setSettings(next);
    setStatus("ready");
  }, []);

  useEffect(() => {
    if (!active) return undefined;
    const reading = readOnEvents<AppSettings>({
      api: () => window.app,
      sources: [{ type: "settings.changed", when: settingsTouch("app") }],
      read: () => Promise.resolve().then(() => window.app.settings.getApp()),
      onValue: (value) => {
        accept(value);
        // A later read that answers also frees saves after a first one that failed.
        if (gate.current.state === "failed") gate.current = newGate();
        gate.current.settle(true);
        setRefreshing(false);
      },
      // Values that were shown stay shown; only the first read can fail.
      onError: () => {
        setStatus((current) => (current === "ready" ? current : "error"));
        gate.current.settle(false);
        setRefreshing(false);
      }
    });
    gate.current = newGate();
    follower.current = reading;
    return () => {
      reading.stop();
      follower.current = null;
    };
  }, [accept, active]);

  const save = useCallback(
    (change: AppChange): Promise<boolean> => {
      const run = async (): Promise<boolean> => {
        // Hidden, the document held is not known to be current: nothing is sent from it.
        if (!activeNow.current) return false;
        // Shown again, a save waits for the read that brings the document up to date.
        if (!(await gate.current.promise)) {
          setSaveFailed(true);
          return false;
        }
        const update =
          typeof change === "function" ? latest.current && change(latest.current) : change;
        if (!update) return false;
        try {
          accept(await window.app.settings.updateApp(update));
          // The outcome is recorded even if Settings was hidden meanwhile: a failure is not swallowed.
          setSaveFailed(false);
          return true;
        } catch {
          setSaveFailed(true);
          return false;
        }
      };
      const next = queue.current.then(run, run);
      queue.current = next;
      return next;
    },
    [accept]
  );

  const retry = useCallback(() => {
    setStatus("loading");
    setRefreshing(true);
    gate.current = newGate();
    follower.current?.refresh();
  }, []);

  return { status, settings, saveFailed, refreshing, save, retry };
}
