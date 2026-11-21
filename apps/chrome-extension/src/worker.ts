import { buildCapture, type ExtractedPage } from "./capture.js";
import { badgeClearMs, captureLimits } from "./config.js";
import {
  ExtensionError,
  errorMessageKeys,
  serializeExtensionError,
  toExtensionError
} from "./errors.js";
import { extractPageInPage, type ExtractLimits } from "./extract.js";
import {
  ChromeGatewayClient,
  type GatewayClientSettings,
  type SessionStore
} from "./integration-client.js";
import {
  isOwnContext,
  requestSchema,
  type CaptureOutcome,
  type ExtensionRequest,
  type PairingState
} from "./messages.js";
import {
  createChromeSessionStore,
  createSettingsStore,
  pairingStateOf,
  settingsFromCode,
  settingsFromFields,
  type SettingsStore
} from "./settings.js";

export const captureSelectionMenuId = "capture-selection";
export const capturePageCommand = "capture-page";

/** What the worker needs from the browser; the tests pass a fake. */
export interface WorkerEnv {
  chrome: typeof chrome;
}

/**
 * The service worker's behaviour, with the browser passed in. It holds no state between events
 * except what is saved in `chrome.storage`: a worker that is stopped and started again behaves the
 * same.
 */
export function createWorker({ chrome: browser }: WorkerEnv) {
  const settingsStore: SettingsStore = createSettingsStore(browser.storage.local);
  const sessionStore: SessionStore = createChromeSessionStore(browser.storage.session);
  const loadSettings = async () => {
    const settings = await settingsStore.load();
    if (!settings) throw new ExtensionError("not_paired");
    return settings;
  };
  const client = new ChromeGatewayClient(loadSettings, { sessionStore });

  /** Reads the tab: injected on demand, only into the tab the person acted on (activeTab). */
  async function extract(tabId: number, mode: "page" | "selection"): Promise<ExtractedPage> {
    let results;
    try {
      results = await browser.scripting.executeScript({
        target: { tabId },
        func: extractPageInPage,
        args: [mode, { ...captureLimits } satisfies ExtractLimits]
      });
    } catch (error) {
      // chrome://, the Web Store, a PDF viewer, a closed tab, a page not under activeTab.
      throw new ExtensionError("cannot_capture_page", { cause: error });
    }
    const page = results[0]?.result as ExtractedPage | undefined;
    if (!page || typeof page.url !== "string") throw new ExtensionError("cannot_capture_page");
    return page;
  }

  async function captureTab(tabId: number, mode: "page" | "selection"): Promise<CaptureOutcome> {
    await loadSettings(); // not paired is told before anything is read from the page
    const built = buildCapture(await extract(tabId, mode), mode);
    const result = await client.post(built.path, built.payload);
    if (!result.accepted) throw new ExtensionError("failed", { gatewayCode: "not_accepted" });
    return {
      kind: built.kind,
      duplicate: result.duplicate === true,
      ...(result.sourceItemId ? { sourceItemId: result.sourceItemId } : {}),
      notices: result.notices ?? [],
      textOnly: built.textOnly
    };
  }

  async function pair(settings: GatewayClientSettings): Promise<PairingState> {
    // The candidate must open a session before anything is saved: a refused pairing stores nothing.
    await sessionStore.clear();
    await new ChromeGatewayClient(async () => settings, { sessionStore }).connect();
    await settingsStore.save(settings);
    return pairingStateOf(settings);
  }

  async function disconnect(): Promise<void> {
    client.disconnect();
    await Promise.all([settingsStore.clear(), sessionStore.clear()]);
  }

  async function answer(request: ExtensionRequest): Promise<unknown> {
    switch (request.type) {
      case "get-state":
        return { ok: true, state: pairingStateOf(await settingsStore.load()) };
      case "check-health":
        return { ok: true, reachable: await client.isReachable() };
      case "pair-code":
        return { ok: true, state: await pair(settingsFromCode(request.code)) };
      case "pair-manual":
        return {
          ok: true,
          state: await pair(settingsFromFields(request, await settingsStore.load()))
        };
      case "disconnect":
        await disconnect();
        return { ok: true };
      case "capture":
        return { ok: true, outcome: await captureTab(request.tabId, request.mode) };
    }
  }

  /** Answers one message from the popup; never throws. */
  async function handleMessage(
    raw: unknown,
    sender: { id?: string | undefined; url?: string | undefined; tab?: unknown }
  ): Promise<unknown> {
    if (!isOwnContext(sender, browser.runtime.id, browser.runtime.getURL("")))
      return { ok: false, error: serializeExtensionError(new ExtensionError("failed")) };
    const request = requestSchema.safeParse(raw);
    if (!request.success)
      return { ok: false, error: serializeExtensionError(new ExtensionError("failed")) };
    try {
      return await answer(request.data);
    } catch (error) {
      return { ok: false, error: serializeExtensionError(toExtensionError(error)) };
    }
  }

  /** The shortcut and the context menu: no popup, so the result is a badge on the tab. */
  async function captureFromGesture(tabId: number | undefined, mode: "page" | "selection") {
    const id = tabId ?? (await browser.tabs.query({ active: true, currentWindow: true }))[0]?.id;
    if (id === undefined) return;
    try {
      const outcome = await captureTab(id, mode);
      await showBadge(
        id,
        outcome.duplicate ? "=" : "✓",
        "success",
        outcome.duplicate ? "resultDuplicate" : "resultStored"
      );
    } catch (error) {
      const failure = toExtensionError(error);
      await showBadge(id, "!", "danger", errorMessageKeys[failure.code], failure.port);
    }
  }

  async function showBadge(
    tabId: number,
    text: string,
    tone: "success" | "danger",
    messageKey: string,
    port?: number
  ) {
    const colour = tone === "success" ? "#1a7345" : "#b3261e";
    const title = browser.i18n.getMessage(messageKey, port === undefined ? [] : [String(port)]);
    await browser.action.setBadgeBackgroundColor({ tabId, color: colour });
    await browser.action.setBadgeText({ tabId, text });
    await browser.action.setTitle({ tabId, title });
    setTimeout(() => {
      void browser.action.setBadgeText({ tabId, text: "" }).catch(() => undefined);
      void browser.action
        .setTitle({ tabId, title: browser.i18n.getMessage("extensionName") })
        .catch(() => undefined);
    }, badgeClearMs);
  }

  function register(): void {
    browser.runtime.onInstalled.addListener(() => {
      void browser.contextMenus.removeAll().then(() => {
        browser.contextMenus.create({
          id: captureSelectionMenuId,
          title: browser.i18n.getMessage("contextMenuCaptureSelection"),
          contexts: ["selection"]
        });
      });
    });
    browser.runtime.onMessage.addListener((raw, sender, sendResponse) => {
      void handleMessage(raw, sender).then(sendResponse);
      return true;
    });
    browser.commands.onCommand.addListener((command, tab) => {
      if (command === capturePageCommand) void captureFromGesture(tab?.id, "page");
    });
    browser.contextMenus.onClicked.addListener((info, tab) => {
      if (info.menuItemId === captureSelectionMenuId) void captureFromGesture(tab?.id, "selection");
    });
  }

  return { handleMessage, captureTab, captureFromGesture, register };
}
