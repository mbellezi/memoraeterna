// The DOM globals must exist before anything else loads: keep this import first.
import { createTestDom, type TestDom } from "../../../workspace/test-dom";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { defaultAppSettings, type AppSettings } from "../../../../shared/ipc";
import { SettingsContext, type SettingsContextValue } from "../../settings-context";
import { gateTimeoutMs, useAppSettings, type AppSettingsState } from "./use-app-settings";

const stored = (summaryMinimumWordCount: number): AppSettings => ({
  ...defaultAppSettings,
  language: "en",
  summaryMinimumWordCount,
  updatedAt: "2026-11-22T09:00:00.000Z"
});

let dom: TestDom;
// What the hook returned at the last commit, set from an effect (a render stays pure).
const seen: { value: AppSettingsState | null } = { value: null };
const now = (): AppSettingsState => seen.value!;
let reads: number;
let listening: Array<(event: unknown) => void>;
let document: AppSettings;
let updateApp: (update: Record<string, unknown>) => Promise<AppSettings>;
let getApp: () => Promise<AppSettings>;

function Probe() {
  const value = useAppSettings();
  useEffect(() => {
    seen.value = value;
  });
  return null;
}
const shell = (active: boolean) => (
  <SettingsContext.Provider value={{ active } as unknown as SettingsContextValue}>
    <Probe />
  </SettingsContext.Provider>
);
const settle = () => dom.act(() => void vi.advanceTimersByTime(0));
const show = async (active: boolean) => {
  await dom.render(shell(active));
  await settle();
  await settle();
};

beforeEach(() => {
  vi.useFakeTimers();
  dom = createTestDom();
  reads = 0;
  listening = [];
  document = stored(40);
  getApp = () => Promise.resolve(document);
  updateApp = (update) => Promise.resolve({ ...document, ...update } as AppSettings);
  (dom.window as unknown as { app: unknown }).app = {
    settings: {
      getApp: () => {
        reads += 1;
        return getApp();
      },
      updateApp: (update: Record<string, unknown>) => updateApp(update)
    },
    onAppEvent: (type: string, handler: (event: unknown) => void) => {
      if (type !== "settings.changed") return () => undefined;
      listening.push(handler);
      return () => {
        listening = listening.filter((candidate) => candidate !== handler);
      };
    }
  };
});

afterEach(async () => {
  await dom.dispose();
  vi.useRealTimers();
});

describe("the app settings hook and the shell's active contract", () => {
  it("fetches and subscribes to nothing while Settings is hidden, from the first render", async () => {
    await show(false);
    expect(reads).toBe(0);
    expect(listening).toHaveLength(0);
    expect(now().status).toBe("loading");
    await show(true);
    expect(reads).toBe(1);
    expect(listening).toHaveLength(1);
    expect(now().status).toBe("ready");
    expect(now().settings?.summaryMinimumWordCount).toBe(40);
  });

  it("takes its subscription back when hidden, keeps what it showed, and reads again when shown", async () => {
    await show(true);
    expect(reads).toBe(1);
    await show(false);
    expect(listening).toHaveLength(0);
    // The document changed while hidden; nothing reads it and the shown values stay.
    document = stored(55);
    await dom.act(() =>
      listening.forEach((handler) => handler({ type: "settings.changed", stores: ["app"] }))
    );
    await settle();
    expect(reads).toBe(1);
    expect(now().settings?.summaryMinimumWordCount).toBe(40);
    expect(now().status).toBe("ready");
    await show(true);
    expect(reads).toBe(2);
    expect(listening).toHaveLength(1);
    expect(now().settings?.summaryMinimumWordCount).toBe(55);
  });

  it("draws nothing from a save that ends while hidden, and reads the stored document when shown", async () => {
    await show(true);
    let finish: () => void = () => undefined;
    updateApp = (update) =>
      new Promise((resolve) => {
        finish = () => {
          document = { ...document, ...update } as AppSettings;
          resolve(document);
        };
      });
    let saved: Promise<boolean> = Promise.resolve(false);
    await dom.act(() => {
      saved = now().save({ summaryMinimumWordCount: 90 });
    });
    await show(false);
    finish();
    await dom.act(async () => void (await saved));
    await settle();
    // What is drawn is what was drawn when Settings was hidden; no read came either.
    expect(now().settings?.summaryMinimumWordCount).toBe(40);
    expect(reads).toBe(1);
    await show(true);
    expect(reads).toBe(2);
    expect(now().settings?.summaryMinimumWordCount).toBe(90);
  });

  it("records the outcome of a save that ends while hidden, a failure included", async () => {
    await show(true);
    let fail: () => void = () => undefined;
    updateApp = () =>
      new Promise((_, reject) => {
        fail = () => reject(new Error("closed"));
      });
    let saved: Promise<boolean> = Promise.resolve(true);
    await dom.act(() => {
      saved = now().save({ summaryMinimumWordCount: 90 });
    });
    await show(false);
    fail();
    await dom.act(async () => {
      expect(await saved).toBe(false);
    });
    await settle();
    expect(now().saveFailed).toBe(true);
    expect(now().settings?.summaryMinimumWordCount).toBe(40);
    // Shown again, the next save that works clears it.
    updateApp = (update) => Promise.resolve({ ...document, ...update } as AppSettings);
    await show(true);
    await dom.act(async () => {
      expect(await now().save({ summaryMinimumWordCount: 91 })).toBe(true);
    });
    expect(now().saveFailed).toBe(false);
  });

  it("holds a save while Settings is read again after it was shown, and builds it on the answer", async () => {
    await show(true);
    await show(false);
    // The stored document moved while Settings was hidden.
    document = stored(55);
    let answer: (value: AppSettings) => void = () => undefined;
    getApp = () =>
      new Promise((resolve) => {
        answer = resolve;
      });
    const sent: unknown[] = [];
    updateApp = (update) => {
      sent.push(update);
      return Promise.resolve({ ...document, ...update } as AppSettings);
    };
    await show(true);
    expect(now().refreshing).toBe(true);
    expect(now().settings?.summaryMinimumWordCount).toBe(40);
    const built: number[] = [];
    let saved: Promise<boolean> = Promise.resolve(false);
    await dom.act(() => {
      saved = now().save((current) => {
        built.push(current.summaryMinimumWordCount);
        return { debugMode: true };
      });
    });
    await settle();
    // Not built, not sent: the list the person sees is older than the stored one.
    expect(built).toEqual([]);
    expect(sent).toEqual([]);
    await dom.act(async () => {
      answer(document);
      expect(await saved).toBe(true);
    });
    expect(built).toEqual([55]);
    expect(sent).toEqual([{ debugMode: true }]);
    expect(now().refreshing).toBe(false);
  });

  it("refuses a save whose read failed, and one asked for while hidden, and sends neither", async () => {
    await show(true);
    const sent: unknown[] = [];
    updateApp = (update) => {
      sent.push(update);
      return Promise.resolve({ ...document, ...update } as AppSettings);
    };
    await show(false);
    await dom.act(async () => {
      expect(await now().save({ debugMode: true })).toBe(false);
    });
    // No control silently does nothing: the refusal is told as a failed save.
    expect(now().saveFailed).toBe(true);
    getApp = () => Promise.reject(new Error("closed"));
    await show(true);
    expect(now().refreshing).toBe(false);
    await dom.act(async () => {
      expect(await now().save({ debugMode: true })).toBe(false);
    });
    expect(now().saveFailed).toBe(true);
    expect(sent).toEqual([]);
    // A read that answers later frees the saves again.
    getApp = () => Promise.resolve(document);
    await dom.act(() =>
      listening.forEach((handler) => handler({ type: "settings.changed", stores: ["app"] }))
    );
    await settle();
    await dom.act(async () => {
      expect(await now().save({ debugMode: true })).toBe(true);
    });
    expect(sent).toEqual([{ debugMode: true }]);
  });

  it("never leaves a save waiting for an answer that was dropped: hide, show, and the next save goes", async () => {
    await show(true);
    await show(false);
    let answer: (value: AppSettings) => void = () => undefined;
    getApp = () => new Promise((resolve) => void (answer = resolve));
    const sent: unknown[] = [];
    updateApp = (update) => {
      sent.push(update);
      return Promise.resolve({ ...document, ...update } as AppSettings);
    };
    await show(true);
    expect(now().refreshing).toBe(true);
    // A save while the re-read is pending, then Settings is hidden before the read answers.
    let first: Promise<boolean> = Promise.resolve(true);
    await dom.act(() => {
      first = now().save({ debugMode: true });
    });
    await show(false);
    await dom.act(async () => {
      expect(await first).toBe(false);
    });
    expect(now().saveFailed).toBe(true);
    // Shown again: a new read, and the next save is sent; the first never was.
    await show(true);
    let second: Promise<boolean> = Promise.resolve(false);
    await dom.act(() => {
      second = now().save({ debugMode: false });
    });
    await dom.act(async () => {
      answer(document);
      expect(await second).toBe(true);
    });
    expect(sent).toEqual([{ debugMode: false }]);
    expect(now().saveFailed).toBe(false);
    expect(now().refreshing).toBe(false);
  });

  it("fails a save visibly when the read never answers, and the next read retries", async () => {
    await show(true);
    await show(false);
    getApp = () => new Promise(() => undefined);
    const sent: unknown[] = [];
    updateApp = (update) => {
      sent.push(update);
      return Promise.resolve({ ...document, ...update } as AppSettings);
    };
    await show(true);
    expect(now().refreshing).toBe(true);
    let waiting: Promise<boolean> = Promise.resolve(true);
    await dom.act(() => {
      waiting = now().save({ debugMode: true });
    });
    const reads_ = reads;
    // The read in flight never answers; the one the refused save asks for does.
    getApp = () => Promise.resolve(document);
    await dom.act(async () => {
      await vi.advanceTimersByTimeAsync(gateTimeoutMs);
      expect(await waiting).toBe(false);
    });
    await settle();
    expect(now().saveFailed).toBe(true);
    expect(sent).toEqual([]);
    expect(reads).toBe(reads_ + 1);
    expect(now().refreshing).toBe(false);
    await dom.act(async () => {
      expect(await now().save({ debugMode: true })).toBe(true);
    });
    expect(sent).toEqual([{ debugMode: true }]);
  });
});
