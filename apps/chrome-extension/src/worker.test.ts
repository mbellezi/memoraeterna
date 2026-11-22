import { encodeIntegrationConnectionCode } from "@app/integration-contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { captureLimits } from "./config.js";
import { extractPageInPage } from "./extract.js";
import { storageKeys } from "./settings.js";
import {
  clientId,
  commandBody,
  errorBody,
  gatewayResponder,
  jsonResponse,
  pairingToken,
  sourceId,
  stubFetch
} from "./test-support.js";
import { article, ask, extensionId, popup, savedSettings, setup } from "./worker-support.js";

beforeEach(() => vi.useFakeTimers({ toFake: ["setTimeout"] }));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("who may ask", () => {
  it("refuses a message from a tab, from another extension and a malformed one", async () => {
    const { worker, executeScript } = setup({ settings: savedSettings });
    const request = { type: "capture", mode: "page", tabId: 7 };
    for (const sender of [
      { id: extensionId, url: "https://evil.example/", tab: { id: 1 } },
      { id: extensionId, url: popup.url, tab: { id: 1 } },
      { id: "another-extension-id", url: popup.url },
      { url: popup.url }
    ])
      expect(await ask(worker, request, sender)).toMatchObject({ ok: false });
    for (const bad of [
      { type: "capture", mode: "everything", tabId: 7 },
      { type: "capture", mode: "page", tabId: "7" },
      { type: "get-state", extra: 1 },
      { type: "nope" },
      null,
      "get-state"
    ])
      expect(await ask(worker, bad)).toMatchObject({ ok: false, error: { code: "failed" } });
    expect(executeScript).not.toHaveBeenCalled();
  });
});

describe("pairing state", () => {
  it("reports unpaired, then paired, and never the token", async () => {
    expect(await ask(setup().worker, { type: "get-state" })).toEqual({
      ok: true,
      state: { paired: false, endpoint: null, port: null, clientId: null }
    });
    const paired = await ask(setup({ settings: savedSettings }).worker, { type: "get-state" });
    expect(paired).toEqual({
      ok: true,
      state: {
        paired: true,
        endpoint: "http://127.0.0.1:47831",
        port: 47831,
        clientId
      }
    });
    expect(JSON.stringify(paired)).not.toContain(pairingToken);
  });

  it("checks reachability without the token", async () => {
    const { requests } = stubFetch(gatewayResponder());
    const answer = await ask(setup({ settings: savedSettings }).worker, { type: "check-health" });
    expect(answer).toEqual({ ok: true, link: "answered" });
    expect(requests.every((request) => request.headers.authorization === undefined)).toBe(true);
  });

  it("confirms the saved pairing with one handshake, and says so when it is refused", async () => {
    const { requests } = stubFetch(gatewayResponder());
    const { worker, session } = setup({ settings: savedSettings });
    expect(await ask(worker, { type: "confirm-session" })).toEqual({ ok: true });
    expect(requests.map((request) => `${request.method} ${new URL(request.url).pathname}`)).toEqual(
      ["POST /v1/handshake"]
    );
    expect(requests[0]!.headers.authorization).toBe(`Bearer ${pairingToken}`);
    expect(session.data.has(storageKeys.session)).toBe(true);
    // The desktop revoked the pairing: a refusal, the stored session is forgotten, nothing is retried.
    const refusal = stubFetch(() => jsonResponse(401, errorBody("unauthorized")));
    expect(await ask(worker, { type: "confirm-session" })).toMatchObject({
      ok: false,
      error: { code: "token_rejected" }
    });
    expect(refusal.requests).toHaveLength(1);
    expect(session.data.has(storageKeys.session)).toBe(false);
    // Nothing paired: nothing is sent.
    const none = stubFetch(gatewayResponder());
    expect(await ask(setup().worker, { type: "confirm-session" })).toMatchObject({
      error: { code: "not_paired" }
    });
    expect(none.fetcher).not.toHaveBeenCalled();
  });

  it("tells refused, another port and unknown apart, and a garbage stored address is unpaired", async () => {
    const { worker } = setup({ settings: savedSettings });
    stubFetch(() => "refused");
    expect(await ask(worker, { type: "check-health" })).toMatchObject({ link: "refused" });
    stubFetch((request) =>
      request.url === "http://127.0.0.1:47836/health"
        ? jsonResponse(200, { status: "ready", contractVersion: "1.1.0" })
        : "refused"
    );
    expect(await ask(worker, { type: "check-health" })).toMatchObject({
      link: "other_port",
      otherPort: 47836
    });
    stubFetch(() => jsonResponse(500, errorBody("internal_error")));
    expect(await ask(worker, { type: "check-health" })).toMatchObject({ link: "unknown" });
    const garbage = setup({
      settings: { ...savedSettings, [storageKeys.endpoint]: "http://[::1]:99999/x" }
    });
    expect(await ask(garbage.worker, { type: "get-state" })).toMatchObject({
      ok: true,
      state: { paired: false, endpoint: null }
    });
    expect(await ask(garbage.worker, { type: "check-health" })).toMatchObject({
      ok: false,
      error: { code: "endpoint_refused" }
    });
  });
});

describe("pairing with a connection code", () => {
  const code = (kind: "chrome-extension" | "obsidian-plugin" = "chrome-extension") =>
    encodeIntegrationConnectionCode({
      kind,
      endpoint: "http://127.0.0.1:47833",
      clientId,
      token: pairingToken
    });

  it("opens a session first and only then saves the pairing and the session", async () => {
    const { requests } = stubFetch(gatewayResponder());
    const { worker, local, session } = setup();
    const answer = await ask(worker, { type: "pair-code", code: code() });
    expect(answer).toMatchObject({ ok: true, state: { paired: true, port: 47833 } });
    expect(JSON.stringify(answer)).not.toContain(pairingToken);
    expect(local.data.get(storageKeys.token)).toBe(pairingToken);
    expect(local.data.get(storageKeys.endpoint)).toBe("http://127.0.0.1:47833");
    expect(session.data.has(storageKeys.session)).toBe(true);
    expect(requests[0]!.url).toBe("http://127.0.0.1:47833/v1/handshake");
  });

  it("saves nothing when the handshake is refused", async () => {
    stubFetch(() => jsonResponse(401, errorBody("unauthorized")));
    const { worker, local } = setup();
    expect(await ask(worker, { type: "pair-code", code: code() })).toMatchObject({
      ok: false,
      error: { code: "token_rejected" }
    });
    expect(local.data.size).toBe(0);
  });

  it("refuses a code for another app and text that is not a code, without a request", async () => {
    const { fetcher } = stubFetch(gatewayResponder());
    const { worker } = setup();
    expect(await ask(worker, { type: "pair-code", code: code("obsidian-plugin") })).toMatchObject({
      ok: false,
      error: { code: "wrong_client" }
    });
    expect(await ask(worker, { type: "pair-code", code: "hello" })).toMatchObject({
      ok: false,
      error: { code: "invalid_code" }
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("pairs from the advanced fields, keeps the saved token only for the same address", async () => {
    stubFetch(gatewayResponder());
    const { worker, local } = setup({ settings: savedSettings });
    expect(
      await ask(worker, {
        type: "pair-manual",
        gatewayBaseUrl: "http://127.0.0.1:47831/",
        clientId
      })
    ).toMatchObject({ ok: true });
    expect(local.data.get(storageKeys.token)).toBe(pairingToken);
    // A new address with no token typed: the saved token is not carried over.
    expect(
      await ask(worker, { type: "pair-manual", gatewayBaseUrl: "http://127.0.0.1:47832", clientId })
    ).toMatchObject({ ok: false, error: { code: "missing_fields" } });
    expect(
      await ask(worker, {
        type: "pair-manual",
        gatewayBaseUrl: "https://example.com:1",
        clientId,
        pairingToken
      })
    ).toMatchObject({ ok: false, error: { code: "endpoint_refused" } });
  });

  it("forgets the pairing and the session on disconnect", async () => {
    stubFetch(gatewayResponder());
    const { worker, local, session } = setup();
    await ask(worker, { type: "pair-code", code: code() });
    expect(await ask(worker, { type: "disconnect" })).toEqual({ ok: true });
    expect(local.data.size).toBe(0);
    expect(session.data.size).toBe(0);
    expect(await ask(worker, { type: "get-state" })).toMatchObject({ state: { paired: false } });
  });
});

describe("capture", () => {
  const capture = { type: "capture", mode: "page", tabId: 7 };

  it("injects the extractor into the tab it was given and reports where the source went", async () => {
    const { requests } = stubFetch(
      gatewayResponder([202], commandBody({ notices: ["stored_only"] }))
    );
    const { worker, executeScript } = setup({ settings: savedSettings });
    const answer = await ask(worker, capture);
    expect(executeScript).toHaveBeenCalledWith({
      target: { tabId: 7 },
      func: extractPageInPage,
      args: ["page", { ...captureLimits }]
    });
    expect(answer).toEqual({
      ok: true,
      outcome: {
        kind: "page",
        duplicate: false,
        sourceItemId: sourceId,
        notices: ["stored_only"],
        textOnly: false
      }
    });
    const sent = requests.find((request) => request.url.endsWith("/v1/capture/web-page"))!;
    expect(sent.body).toMatchObject({ url: article.url, html: article.html, textContent: "Hello" });
  });

  it("reports a duplicate", async () => {
    stubFetch(gatewayResponder([202], commandBody({ duplicate: true })));
    const answer = await ask(setup({ settings: savedSettings }).worker, capture);
    expect(answer).toMatchObject({
      ok: true,
      outcome: { duplicate: true, sourceItemId: sourceId }
    });
  });

  it("sends a selection to the selection route", async () => {
    const { requests } = stubFetch(gatewayResponder());
    const { worker, executeScript } = setup({
      settings: savedSettings,
      inject: () => ({ ...article, html: "", textContent: "", selection: "some words" })
    });
    const answer = await ask(worker, { type: "capture", mode: "selection", tabId: 7 });
    expect(answer).toMatchObject({ ok: true, outcome: { kind: "selection" } });
    expect(executeScript.mock.calls[0]).toBeDefined();
    expect(requests.some((request) => request.url.endsWith("/v1/capture/selection"))).toBe(true);
  });

  it("says nothing is selected without sending anything", async () => {
    const { requests } = stubFetch(gatewayResponder());
    const { worker } = setup({
      settings: savedSettings,
      inject: () => ({ ...article, html: "", textContent: "", selection: "" })
    });
    expect(await ask(worker, { type: "capture", mode: "selection", tabId: 7 })).toMatchObject({
      ok: false,
      error: { code: "no_selection" }
    });
    expect(requests).toHaveLength(0);
  });

  it("says a page that refuses injection cannot be captured, and sends nothing", async () => {
    const { requests } = stubFetch(gatewayResponder());
    const { worker, executeScript } = setup({ settings: savedSettings });
    executeScript.mockRejectedValueOnce(new Error("Cannot access a chrome:// URL"));
    expect(await ask(worker, capture)).toMatchObject({
      ok: false,
      error: { code: "cannot_capture_page" }
    });
    executeScript.mockResolvedValueOnce([] as never);
    expect(await ask(worker, capture)).toMatchObject({
      ok: false,
      error: { code: "cannot_capture_page" }
    });
    expect(requests).toHaveLength(0);
  });

  it("says not paired before it reads the page", async () => {
    const { worker, executeScript } = setup();
    expect(await ask(worker, capture)).toMatchObject({ ok: false, error: { code: "not_paired" } });
    expect(executeScript).not.toHaveBeenCalled();
  });

  it("says a page with no text has none", async () => {
    stubFetch(gatewayResponder());
    const { worker } = setup({
      settings: savedSettings,
      inject: () => ({ ...article, html: "", textContent: "" })
    });
    expect(await ask(worker, capture)).toMatchObject({ ok: false, error: { code: "no_text" } });
  });

  it("carries the gateway's refusals through as their own codes", async () => {
    const refusals: Array<[Response, string]> = [
      [jsonResponse(413, errorBody("payload_too_large")), "too_large"],
      [jsonResponse(422, errorBody("invalid_request", "errors.conversion.emptyResult")), "no_text"],
      [jsonResponse(429, errorBody("rate_limited")), "rate_limited"]
    ];
    for (const [response, code] of refusals) {
      stubFetch((request) =>
        request.url.endsWith("/v1/handshake") ? gatewayResponder()(request) : response.clone()
      );
      expect(await ask(setup({ settings: savedSettings }).worker, capture)).toMatchObject({
        ok: false,
        error: { code }
      });
    }
  });

  it("uses no permission beyond the decided ones: it never touches chrome.tabs to read a page", async () => {
    stubFetch(gatewayResponder());
    const { worker, fakeChrome } = setup({ settings: savedSettings });
    await ask(worker, capture);
    expect(fakeChrome.tabs.query).not.toHaveBeenCalled();
  });
});

describe("the shortcut and the context menu", () => {
  it("registers the menu entry, the command and the message listener", () => {
    const { worker, fakeChrome, listeners } = setup();
    worker.register();
    (listeners.installed as () => void)();
    expect(Object.keys(listeners).sort()).toEqual(["command", "installed", "menu", "message"]);
    return vi.waitFor(() =>
      expect(fakeChrome.contextMenus.create).toHaveBeenCalledWith({
        id: "capture-selection",
        title: "contextMenuCaptureSelection",
        contexts: ["selection"]
      })
    );
  });

  it("shows a success badge on the tab and clears it later", async () => {
    stubFetch(gatewayResponder());
    const { worker, action } = setup({ settings: savedSettings });
    await worker.captureFromGesture(7, "page");
    expect(action.setBadgeText).toHaveBeenCalledWith({ tabId: 7, text: "✓" });
    expect(action.setTitle).toHaveBeenCalledWith({ tabId: 7, title: "resultStored" });
    await vi.advanceTimersByTimeAsync(6_000);
    expect(action.setBadgeText).toHaveBeenLastCalledWith({ tabId: 7, text: "" });
  });

  it("shows the true message of a failure in the badge tooltip", async () => {
    stubFetch(() => "refused");
    const { worker, action } = setup({ settings: savedSettings });
    await worker.captureFromGesture(undefined, "page");
    expect(action.setBadgeText).toHaveBeenCalledWith({ tabId: 7, text: "!" });
    expect(action.setTitle).toHaveBeenCalledWith({ tabId: 7, title: "errorDesktopClosed" });
  });
});
