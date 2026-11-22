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

/** How long a save waits for the read that brings the document up to date before it fails visibly. */
export const gateTimeoutMs = 10_000;

/**
 * The read a save waits for: pending until it answers, then ok or failed. Nothing waits on a gate
 * that nothing can settle: it fails by itself after `gateTimeoutMs`, and the effect that owns it
 * settles it when Settings is hidden.
 */
interface Gate {
  state: "pending" | "ok" | "failed";
  promise: Promise<boolean>;
  /** `notify` false settles without telling the hook (a cleanup draws nothing). */
  settle: (ok: boolean, notify?: boolean) => void;
}

function newGate(onFailed: () => void): Gate {
  const gate: Gate = { state: "pending", promise: Promise.resolve(false), settle: () => undefined };
  gate.promise = new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => gate.settle(false), gateTimeoutMs);
    gate.settle = (ok, notify = true) => {
      if (gate.state !== "pending") return;
      clearTimeout(timer);
      gate.state = ok ? "ok" : "failed";
      if (!ok && notify) onFailed();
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
  // A read that never answers cannot be asked again: the effect starts over with a new one.
  const [round, setRound] = useState(0);
  const restart = useCallback(() => {
    setRefreshing(true);
    setRound((value) => value + 1);
  }, []);
  if (active !== wasActive) {
    setWasActive(active);
    if (active) setRefreshing(true);
  }
  const gate = useRef<Gate | null>(null);
  const latest = useRef<AppSettings | null>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const follower = useRef<ReturnType<typeof readOnEvents> | null>(null);

  // A gate that failed or timed out: nothing is refreshing any more.
  const failed = useCallback(() => setRefreshing(false), []);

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
    gate.current = newGate(failed);
    const reading = readOnEvents<AppSettings>({
      api: () => window.app,
      sources: [{ type: "settings.changed", when: settingsTouch("app") }],
      read: () => Promise.resolve().then(() => window.app.settings.getApp()),
      onValue: (value) => {
        accept(value);
        // A later read that answers also frees saves after a first one that failed.
        if (!gate.current || gate.current.state === "failed") gate.current = newGate(failed);
        gate.current.settle(true);
        setRefreshing(false);
      },
      // Values that were shown stay shown; only the first read can fail.
      onError: () => {
        setStatus((current) => (current === "ready" ? current : "error"));
        gate.current?.settle(false);
        setRefreshing(false);
      }
    });
    follower.current = reading;
    return () => {
      reading.stop();
      follower.current = null;
      // The answer a waiting save was promised is dropped with the read: it fails, it never hangs.
      gate.current?.settle(false, false);
    };
  }, [accept, active, failed, round]);

  const save = useCallback(
    (change: AppChange): Promise<boolean> => {
      const run = async (): Promise<boolean> => {
        // Hidden, the document held is not known to be current: nothing is sent from it, and the
        // person is told the save did not happen.
        if (!activeNow.current || !gate.current) {
          setSaveFailed(true);
          return false;
        }
        // Shown again, a save waits for the read that brings the document up to date.
        if (!(await gate.current.promise)) {
          setSaveFailed(true);
          // The next read retries: the hook asks for one now.
          if (activeNow.current) restart();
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
    [accept, restart]
  );

  const retry = useCallback(() => {
    setStatus("loading");
    setRefreshing(true);
    gate.current?.settle(false, false);
    gate.current = newGate(failed);
    follower.current?.refresh();
  }, [failed]);

  return { status, settings, saveFailed, refreshing, save, retry };
}
