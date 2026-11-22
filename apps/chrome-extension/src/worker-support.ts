import { vi } from "vitest";

import type { ExtractedPage } from "./capture.js";
import { storageKeys } from "./settings.js";
import { clientId, fakeArea, pairingToken } from "./test-support.js";
import { createWorker } from "./worker.js";

/** A fake `chrome` for the worker's tests. Test code only. */

export const extensionId = "abcdefghijklmnopabcdefghijklmnop";
export const origin = `chrome-extension://${extensionId}/`;
export const popup = { id: extensionId, url: `${origin}popup.html` };
export const savedSettings = {
  [storageKeys.endpoint]: "http://127.0.0.1:47831",
  [storageKeys.clientId]: clientId,
  [storageKeys.token]: pairingToken
};
export const article: ExtractedPage = {
  url: "https://example.com/a",
  title: "A",
  html: "<main>Hello</main>",
  textContent: "Hello",
  selection: "",
  metadata: {}
};

export interface Injection {
  target: { tabId: number; frameIds?: number[]; allFrames?: boolean };
  args: unknown[];
}

export function setup(
  options: {
    settings?: Record<string, unknown>;
    inject?: () => unknown;
    /** Answers each executeScript call itself, as Chrome does (one result per frame). */
    execute?: (details: Injection) => unknown;
    withOpenPopup?: boolean;
  } = {}
) {
  const local = Object.assign(fakeArea(options.settings ?? {}), {
    setAccessLevel: vi.fn(async () => undefined)
  });
  const session = fakeArea();
  const executeScript = vi.fn(async (details: Injection) => {
    if (options.execute) return options.execute(details);
    const result = options.inject ? options.inject() : article;
    return [{ frameId: 0, result }];
  });
  const listeners: Record<string, (...args: never[]) => unknown> = {};
  const action = {
    setBadgeText: vi.fn<(details: unknown) => Promise<void>>().mockResolvedValue(undefined),
    setBadgeBackgroundColor: vi
      .fn<(details: unknown) => Promise<void>>()
      .mockResolvedValue(undefined),
    setTitle: vi.fn<(details: unknown) => Promise<void>>().mockResolvedValue(undefined),
    ...(options.withOpenPopup ? { openPopup: vi.fn(async () => undefined) } : {})
  };
  const fakeChrome = {
    runtime: {
      id: extensionId,
      getURL: (path: string) => `${origin}${path}`,
      getPlatformInfo: vi.fn(async () => ({ os: "mac" })),
      onInstalled: { addListener: (fn: never) => (listeners.installed = fn) },
      onMessage: { addListener: (fn: never) => (listeners.message = fn) }
    },
    storage: { local, session },
    scripting: { executeScript },
    tabs: { query: vi.fn(async () => [{ id: 7 }]) },
    action,
    i18n: {
      getMessage: (key: string, subs?: string[]) => `${key}${subs?.length ? `:${subs}` : ""}`
    },
    contextMenus: {
      removeAll: vi.fn(async () => undefined),
      create: vi.fn(),
      onClicked: { addListener: (fn: never) => (listeners.menu = fn) }
    },
    commands: { onCommand: { addListener: (fn: never) => (listeners.command = fn) } }
  };
  const worker = createWorker({ chrome: fakeChrome as unknown as typeof chrome });
  return { worker, local, session, executeScript, fakeChrome, action, listeners };
}

export const ask = (
  worker: ReturnType<typeof createWorker>,
  message: unknown,
  sender: object = popup
) => worker.handleMessage(message, sender) as Promise<Record<string, unknown>>;
