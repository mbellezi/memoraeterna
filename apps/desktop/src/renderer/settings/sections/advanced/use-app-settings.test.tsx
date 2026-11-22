// The DOM globals must exist before anything else loads: keep this import first.
import { createTestDom, type TestDom } from "../../../workspace/test-dom";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { defaultAppSettings, type AppSettings } from "../../../../shared/ipc";
import { SettingsContext, type SettingsContextValue } from "../../settings-context";
import { useAppSettings, type AppSettingsState } from "./use-app-settings";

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
  updateApp = (update) => Promise.resolve({ ...document, ...update } as AppSettings);
  (dom.window as unknown as { app: unknown }).app = {
    settings: {
      getApp: () => {
        reads += 1;
        return Promise.resolve(document);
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
    await dom.act(() => listening.forEach((handler) => handler({ type: "settings.changed" })));
    await settle();
    expect(reads).toBe(1);
    expect(now().settings?.summaryMinimumWordCount).toBe(40);
    expect(now().status).toBe("ready");
    await show(true);
    expect(reads).toBe(2);
    expect(listening).toHaveLength(1);
    expect(now().settings?.summaryMinimumWordCount).toBe(55);
  });

  it("changes no state from a save that ends while hidden, and builds the next save on it", async () => {
    await show(true);
    let finish: () => void = () => undefined;
    updateApp = (update) =>
      new Promise((resolve) => {
        finish = () => resolve({ ...document, ...update } as AppSettings);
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
    expect(now().saveFailed).toBe(false);
    expect(reads).toBe(1);
    // The next save starts from the document that save stored, not from the older one drawn.
    const seen: number[] = [];
    updateApp = (update) => Promise.resolve({ ...document, ...update } as AppSettings);
    await dom.act(async () => {
      await now().save((current) => {
        seen.push(current.summaryMinimumWordCount);
        return null;
      });
    });
    expect(seen).toEqual([90]);
  });
});
