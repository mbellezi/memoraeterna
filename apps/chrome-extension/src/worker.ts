import {
  buildCapture,
  parseYouTubeVideoId,
  withoutTranscript,
  type ExtractedPage
} from "./capture.js";
import {
  badgeClearMs,
  captureLimits,
  keepAliveMs,
  pictureLimits,
  transcriptLimits
} from "./config.js";
import {
  ExtensionError,
  errorMessageKeys,
  serializeExtensionError,
  toExtensionError,
  type ExtensionErrorCode
} from "./errors.js";
import { extractPageInPage, type ExtractLimits } from "./extract.js";
import { extractedPageSchema, pagePicturesSchema, readPictureSchema } from "./extract-schema.js";
import { listPicturesInPage, readPictureInPage, type PictureLimits } from "./pictures.js";
import {
  pageTranscriptSchema,
  readYouTubeTranscriptInPage,
  type PageTranscript
} from "./youtube-transcript.js";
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

/** What the context menu knows about the click: the selection text is its source of truth. */
export interface GestureContext {
  selectionText?: string | undefined;
  frameId?: number | undefined;
  url?: string | undefined;
  title?: string | undefined;
}

/** After these failures the person has to act in the popup, so the shortcut tries to open it. */
const opensPopup = new Set<ExtensionErrorCode>(["not_paired", "token_rejected", "desktop_closed"]);

interface Frame {
  frameId: number;
  page: ExtractedPage;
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
  const client = new ChromeGatewayClient(loadSettings, {
    sessionStore,
    // A handshake with the pairing token that the desktop refuses: remembered until a new pairing.
    onPairingRejected: () => settingsStore.markRejected()
  });

  /**
   * Injects the extractor on demand (activeTab, no static content script) and keeps the frames that
   * answered with a valid result. A browser that refuses the injection is `cannot_capture_page`.
   */
  async function run(
    target: chrome.scripting.InjectionTarget,
    mode: "page" | "selection"
  ): Promise<Frame[]> {
    let results;
    try {
      results = await browser.scripting.executeScript({
        target,
        func: extractPageInPage,
        args: [mode, { ...captureLimits } satisfies ExtractLimits]
      });
    } catch (error) {
      // chrome://, the Web Store, a PDF viewer, a closed tab, a page not under activeTab.
      throw new ExtensionError("cannot_capture_page", { cause: error });
    }
    const frames: Frame[] = [];
    for (const result of results) {
      if (result.result === undefined || result.result === null) continue;
      const parsed = extractedPageSchema.safeParse(result.result);
      if (parsed.success) frames.push({ frameId: result.frameId ?? 0, page: parsed.data });
      else if ((result.frameId ?? 0) === 0) throw new ExtensionError("page_unreadable");
    }
    return frames.sort((a, b) => a.frameId - b.frameId);
  }

  /** The top frame's page; an extractor refusal is the true reason, not "cannot be captured". */
  function topOf(frames: Frame[]): ExtractedPage {
    const top = frames.find((frame) => frame.frameId === 0)?.page;
    if (!top) throw new ExtensionError("cannot_capture_page");
    if (top.refused === "too_large") throw new ExtensionError("too_large");
    if (top.refused === "clobbered") throw new ExtensionError("page_unreadable");
    return top;
  }

  /**
   * A YouTube video's transcript from its page (F7): the page's own transcript panel, read in the
   * top frame. Any failure is no transcript: the desktop then reads the captions itself.
   */
  async function readTranscript(tabId: number): Promise<PageTranscript | null> {
    try {
      const [result] = await browser.scripting.executeScript({
        target: { tabId },
        func: readYouTubeTranscriptInPage,
        args: [{ ...transcriptLimits }]
      });
      const parsed = pageTranscriptSchema(transcriptLimits).safeParse(result?.result);
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }

  /**
   * A captured page's pictures (F7): the ones of the page's own site, read in the top frame with the
   * browser's session (the desktop fetches no other site's pictures with cookies, and never sees
   * them), each sent before the page under its request id. Best effort: a picture that cannot be
   * read or sent is left out, and a desktop that does not know the route ends the sending; the page
   * is captured either way.
   */
  async function sendPictures(tabId: number, page: { requestId: string; url: string }) {
    const limits = { ...pictureLimits } satisfies PictureLimits;
    const deadline = Date.now() + limits.totalMs;
    let listed;
    try {
      const [result] = await browser.scripting.executeScript({
        target: { tabId },
        func: listPicturesInPage,
        args: [limits]
      });
      const parsed = pagePicturesSchema.safeParse(result?.result);
      if (!parsed.success) return;
      listed = parsed.data;
    } catch {
      return;
    }
    let total = 0;
    for (const picture of listed) {
      if (Date.now() >= deadline || total >= limits.maxTotalBytes) return;
      let read;
      try {
        const [result] = await browser.scripting.executeScript({
          target: { tabId },
          func: readPictureInPage,
          args: [picture.url, limits]
        });
        const parsed = readPictureSchema.safeParse(result?.result ?? null);
        read = parsed.success ? parsed.data : null;
      } catch {
        read = null;
      }
      if (!read || total + read.bytes > limits.maxTotalBytes) continue;
      total += read.bytes;
      try {
        await client.post("/v1/capture/web-page/picture", {
          requestId: page.requestId,
          pageUrl: page.url,
          url: picture.url,
          aliases: picture.aliases,
          dataBase64: read.dataBase64
        });
      } catch (error) {
        // A desktop older than the route, or a session it refuses: no more pictures.
        if (
          error instanceof ExtensionError &&
          (error.gatewayCode === "not_found" || error.code === "token_rejected")
        )
          return;
      }
    }
  }

  /** A page: the top frame only. */
  async function readPage(tabId: number): Promise<ExtractedPage> {
    return topOf(await run({ tabId }, "page"));
  }

  /**
   * A selection from the toolbar popup: the top frame, then every frame the extension may reach;
   * the first non-empty selection wins. Nothing found is "nothing selected" unless the page holds
   * iframes that did not answer, when the selection may be in one of them.
   */
  async function readSelection(tabId: number): Promise<ExtractedPage> {
    const frames = await run({ tabId, allFrames: true }, "selection");
    const top = topOf(frames);
    const found = frames.find(
      (frame) => frame.page.selection.trim() && !frame.page.selectionBlocked
    );
    if (found)
      return {
        ...top,
        selection: found.page.selection,
        ...(found.page.surroundingText ? { surroundingText: found.page.surroundingText } : {})
      };
    if (frames.some((frame) => frame.page.selectionBlocked))
      throw new ExtensionError("no_selection");
    const unreachable = (top.iframes ?? 0) > frames.length - 1;
    throw new ExtensionError(unreachable ? "selection_unreadable" : "no_selection");
  }

  /**
   * A selection from the context menu: `info.selectionText` is the source of truth (it is what the
   * person saw selected, in whatever frame); the extractor adds the paragraph around it and the
   * page's address and title, and the tab's own address stands in when it cannot run.
   */
  async function readMenuSelection(tabId: number, context: GestureContext): Promise<ExtractedPage> {
    const text = (context.selectionText ?? "").trim();
    const frameId = context.frameId ?? 0;
    const attempt = async (target: chrome.scripting.InjectionTarget): Promise<Frame[]> =>
      run(target, "selection").catch(() => []);
    const topFrames = await attempt({ tabId, frameIds: [0] });
    const frameFrames = frameId > 0 ? await attempt({ tabId, frameIds: [frameId] }) : topFrames;
    if ([...topFrames, ...frameFrames].some((frame) => frame.page.selectionBlocked))
      throw new ExtensionError("no_selection");
    const top = topFrames.find((frame) => frame.frameId === 0)?.page;
    const usable = top && top.refused === undefined ? top : undefined;
    const base: ExtractedPage | undefined =
      usable ??
      (context.url
        ? {
            url: context.url,
            title: context.title ?? "",
            html: "",
            textContent: "",
            selection: "",
            metadata: {}
          }
        : undefined);
    if (!base) throw new ExtensionError("cannot_capture_page");
    const around = frameFrames[0]?.page;
    return {
      ...base,
      selection: text,
      ...(around?.selection && around.surroundingText
        ? { surroundingText: around.surroundingText }
        : {})
    };
  }

  /**
   * Chrome may stop a service worker 30 s after its last extension event; a long capture calls a
   * cheap API every `keepAliveMs` until it ends.
   */
  async function withKeepAlive<T>(task: () => Promise<T>): Promise<T> {
    const timer = setInterval(() => {
      void Promise.resolve(browser.runtime.getPlatformInfo()).catch(() => undefined);
    }, keepAliveMs);
    try {
      return await task();
    } finally {
      clearInterval(timer);
    }
  }

  async function captureTab(
    tabId: number,
    mode: "page" | "selection",
    context?: GestureContext
  ): Promise<CaptureOutcome> {
    return withKeepAlive(async () => {
      await loadSettings(); // not paired is told before anything is read from the page
      // A pairing the desktop refused sends no token again until a new code replaces it.
      if (await settingsStore.isRejected()) throw new ExtensionError("token_rejected");
      const page =
        mode === "page"
          ? await readPage(tabId)
          : context?.selectionText?.trim()
            ? await readMenuSelection(tabId, context)
            : await readSelection(tabId);
      const transcript =
        mode === "page" && parseYouTubeVideoId(page.url) ? await readTranscript(tabId) : null;
      const built = buildCapture(page, mode, transcript);
      if (built.kind === "page" && !built.textOnly)
        await sendPictures(tabId, built.payload as { requestId: string; url: string });
      const result = await client.post(built.path, built.payload).catch(async (error: unknown) => {
        // A desktop older than the page's transcript refuses the field: sent again without it.
        if (
          built.kind === "youtube" &&
          "transcript" in built.payload &&
          error instanceof ExtensionError &&
          error.gatewayCode === "invalid_request"
        )
          return client.post(
            built.path,
            withoutTranscript(built.payload as Parameters<typeof withoutTranscript>[0])
          );
        throw error;
      });
      if (!result.accepted) throw new ExtensionError("failed", { gatewayCode: "not_accepted" });
      return {
        kind: built.kind,
        duplicate: result.duplicate === true,
        ...(result.sourceItemId ? { sourceItemId: result.sourceItemId } : {}),
        notices: result.notices ?? [],
        textOnly: built.textOnly
      };
    });
  }

  async function pair(settings: GatewayClientSettings): Promise<PairingState> {
    return withKeepAlive(async () => {
      // The candidate must open a session before anything is saved: a refused pairing stores nothing.
      await sessionStore.clear();
      // The candidate pairing is not saved yet: a refusal of it marks nothing.
      await new ChromeGatewayClient(async () => settings, { sessionStore }).connect();
      await settingsStore.save(settings);
      return pairingStateOf(settings);
    });
  }

  async function disconnect(): Promise<void> {
    client.disconnect();
    await Promise.all([settingsStore.clear(), sessionStore.clear()]);
  }

  async function answer(request: ExtensionRequest): Promise<unknown> {
    switch (request.type) {
      case "get-state":
        return {
          ok: true,
          state: pairingStateOf(await settingsStore.load(), await settingsStore.isRejected())
        };
      case "check-health": {
        const report = await client.checkHealth();
        return {
          ok: true,
          link: report.link,
          ...(report.otherPort === undefined ? {} : { otherPort: report.otherPort })
        };
      }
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

  /**
   * The shortcut and the context menu: no popup, so the result is a badge on the tab; a failure the
   * person must act on also tries to open the popup (guarded: it may not exist or may be refused).
   */
  async function captureFromGesture(
    tabId: number | undefined,
    mode: "page" | "selection",
    context?: GestureContext
  ): Promise<void> {
    const id = tabId ?? (await browser.tabs.query({ active: true, currentWindow: true }))[0]?.id;
    if (id === undefined) return;
    try {
      const outcome = await captureTab(id, mode, context);
      await showBadge(
        id,
        outcome.duplicate ? "=" : "✓",
        "success",
        outcome.duplicate ? "resultDuplicate" : "resultStored"
      );
    } catch (error) {
      const failure = toExtensionError(error);
      await showBadge(id, "!", "danger", errorMessageKeys[failure.code], failure.port);
      if (opensPopup.has(failure.code)) {
        try {
          await (browser.action as { openPopup?: () => Promise<void> }).openPopup?.();
        } catch {
          /* the badge stays */
        }
      }
    }
  }

  /** A badge on a tab; a tab that is gone must not leave an unhandled rejection. */
  async function showBadge(
    tabId: number,
    text: string,
    tone: "success" | "danger",
    messageKey: string,
    port?: number
  ): Promise<void> {
    try {
      const colour = tone === "success" ? "#1a7345" : "#b3261e";
      const title = browser.i18n.getMessage(messageKey, port === undefined ? [] : [String(port)]);
      await browser.action.setBadgeBackgroundColor({ tabId, color: colour });
      await browser.action.setBadgeText({ tabId, text });
      await browser.action.setTitle({ tabId, title });
    } catch {
      return;
    }
    setTimeout(() => {
      void Promise.resolve(browser.action.setBadgeText({ tabId, text: "" })).catch(() => undefined);
      void Promise.resolve(
        browser.action.setTitle({ tabId, title: browser.i18n.getMessage("extensionName") })
      ).catch(() => undefined);
    }, badgeClearMs);
  }

  function register(): void {
    // Only the extension's own pages read the pairing (the token), whatever else is added later.
    try {
      void Promise.resolve(
        browser.storage.local.setAccessLevel?.({ accessLevel: "TRUSTED_CONTEXTS" })
      ).catch(() => undefined);
    } catch {
      /* an older Chrome */
    }
    browser.runtime.onInstalled.addListener(() => {
      // 0.0.x kept the last gateway event here; nothing reads it any more.
      void Promise.resolve(browser.storage.local.remove("latestGatewayEvent")).catch(
        () => undefined
      );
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
      if (info.menuItemId === captureSelectionMenuId)
        void captureFromGesture(tab?.id, "selection", {
          selectionText: info.selectionText,
          frameId: info.frameId,
          url: tab?.url,
          title: tab?.title
        });
    });
  }

  return { handleMessage, captureTab, captureFromGesture, register };
}
