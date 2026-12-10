import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { storageKeys } from "./settings.js";
import {
  commandBody,
  errorBody,
  gatewayResponder,
  handshakeBody,
  jsonResponse,
  pairingToken,
  stubFetch
} from "./test-support.js";
import { article, ask, savedSettings, setup } from "./worker-support.js";

beforeEach(() => vi.useFakeTimers({ toFake: ["setTimeout"] }));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a long capture", () => {
  it("calls a cheap extension API every 20 s until it ends, then stops", async () => {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ["setTimeout", "setInterval", "clearInterval"] });
    let release: (response: Response) => void = () => undefined;
    stubFetch((request) =>
      request.url.endsWith("/v1/handshake")
        ? jsonResponse(200, handshakeBody())
        : new Promise<Response>((resolve) => {
            release = resolve;
          })
    );
    const { worker, fakeChrome } = setup({ settings: savedSettings });
    const pending = ask(worker, { type: "capture", mode: "page", tabId: 7 });
    await vi.advanceTimersByTimeAsync(65_000);
    expect(fakeChrome.runtime.getPlatformInfo).toHaveBeenCalledTimes(3);
    release(jsonResponse(202, commandBody()));
    expect(await pending).toMatchObject({ ok: true });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fakeChrome.runtime.getPlatformInfo).toHaveBeenCalledTimes(3);
  });
});

describe("what the extractor hands back", () => {
  const capture = { type: "capture", mode: "page", tabId: 7 };

  it("is checked with a strict schema before anything is built from it", async () => {
    stubFetch(gatewayResponder());
    for (const result of [
      { ...article, extra: "key" },
      { ...article, title: "t".repeat(2_000) },
      { ...article, metadata: { description: { nested: true } } },
      "not an object"
    ])
      expect(
        await ask(setup({ settings: savedSettings, inject: () => result }).worker, capture)
      ).toMatchObject({ ok: false, error: { code: "page_unreadable" } });
  });

  it("gives a refused page its true reason", async () => {
    stubFetch(gatewayResponder());
    const refusal = (refused: "too_large" | "clobbered") =>
      ask(
        setup({
          settings: savedSettings,
          inject: () => ({ ...article, html: "", textContent: "", refused })
        }).worker,
        capture
      );
    expect(await refusal("too_large")).toMatchObject({ error: { code: "too_large" } });
    expect(await refusal("clobbered")).toMatchObject({ error: { code: "page_unreadable" } });
  });

  it("drops a secret from the address before it is sent", async () => {
    const { requests } = stubFetch(gatewayResponder());
    const { worker } = setup({
      settings: savedSettings,
      inject: () => ({
        ...article,
        url: "https://app.example/cb?code=1&access_token=SECRETTOKEN#id_token=JWTSECRET&state=ok"
      })
    });
    await ask(worker, capture);
    const sent = requests.find((request) => request.url.endsWith("/v1/capture/web-page"))!;
    expect((sent.body as { url: string }).url).toBe("https://app.example/cb?code=1#state=ok");
    expect(JSON.stringify(sent.body)).not.toMatch(/SECRETTOKEN|JWTSECRET/);
  });
});

describe("a selection", () => {
  const page = (overrides: Record<string, unknown> = {}) => ({
    ...article,
    html: "",
    textContent: "",
    iframes: 0,
    ...overrides
  });
  const pick = { type: "capture", mode: "selection", tabId: 7 };

  it("from the popup tries the top frame, then every frame it may reach, first non-empty wins", async () => {
    const { requests } = stubFetch(gatewayResponder());
    const { worker, executeScript } = setup({
      settings: savedSettings,
      execute: () => [
        { frameId: 0, result: page() },
        { frameId: 4, result: page({ selection: "from the frame", surroundingText: "around it" }) },
        { frameId: 9, result: page({ selection: "later frame" }) }
      ]
    });
    expect(await ask(worker, pick)).toMatchObject({ ok: true, outcome: { kind: "selection" } });
    expect(executeScript.mock.calls[0]![0].target).toEqual({ tabId: 7, allFrames: true });
    const sent = requests.find((request) => request.url.endsWith("/v1/capture/selection"))!;
    expect(sent.body).toMatchObject({
      selection: "from the frame",
      surroundingText: "around it",
      url: article.url
    });
  });

  it("says nothing is selected when nothing is, and that it could not read it when a frame did not answer", async () => {
    stubFetch(gatewayResponder());
    const none = setup({
      settings: savedSettings,
      execute: () => [
        { frameId: 0, result: page({ iframes: 1 }) },
        { frameId: 2, result: page() }
      ]
    });
    expect(await ask(none.worker, pick)).toMatchObject({ error: { code: "no_selection" } });
    const hidden = setup({
      settings: savedSettings,
      execute: () => [{ frameId: 0, result: page({ iframes: 2 }) }]
    });
    expect(await ask(hidden.worker, pick)).toMatchObject({
      error: { code: "selection_unreadable" }
    });
  });

  it("is never read from a password field", async () => {
    const { fetcher } = stubFetch(gatewayResponder());
    const { worker } = setup({
      settings: savedSettings,
      execute: () => [{ frameId: 0, result: page({ selectionBlocked: true }) }]
    });
    expect(await ask(worker, pick)).toMatchObject({ error: { code: "no_selection" } });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("from the context menu uses info.selectionText as the truth, and the frame for the paragraph", async () => {
    const { requests } = stubFetch(gatewayResponder());
    const { worker, executeScript, action } = setup({
      settings: savedSettings,
      execute: ({ target }) =>
        target.frameIds?.[0] === 3
          ? [
              {
                frameId: 3,
                result: page({ selection: "picked words", surroundingText: "the framed paragraph" })
              }
            ]
          : [{ frameId: 0, result: page() }]
    });
    await worker.captureFromGesture(7, "selection", {
      selectionText: "  picked words ",
      frameId: 3,
      url: "https://tab.example/",
      title: "Tab"
    });
    expect(executeScript.mock.calls.map(([details]) => details.target)).toEqual([
      { tabId: 7, frameIds: [0] },
      { tabId: 7, frameIds: [3] }
    ]);
    const sent = requests.find((request) => request.url.endsWith("/v1/capture/selection"))!;
    expect(sent.body).toMatchObject({
      selection: "picked words",
      surroundingText: "the framed paragraph",
      url: article.url
    });
    expect(action.setBadgeText).toHaveBeenCalledWith({ tabId: 7, text: "✓" });
  });

  it("from the context menu still works when the page cannot be read: the tab's address stands in", async () => {
    const { requests } = stubFetch(gatewayResponder());
    const { worker, executeScript } = setup({ settings: savedSettings });
    executeScript.mockRejectedValue(new Error("Cannot access"));
    await worker.captureFromGesture(7, "selection", {
      selectionText: "words",
      url: "https://tab.example/page",
      title: "Tab title"
    });
    const sent = requests.find((request) => request.url.endsWith("/v1/capture/selection"))!;
    expect(sent.body).toMatchObject({
      selection: "words",
      url: "https://tab.example/page",
      title: "Tab title"
    });
  });

  it("from the context menu is never 'nothing selected', but a password field wins", async () => {
    stubFetch(gatewayResponder());
    const { worker, action } = setup({
      settings: savedSettings,
      execute: () => [{ frameId: 0, result: page({ selectionBlocked: true }) }]
    });
    await worker.captureFromGesture(7, "selection", {
      selectionText: "hunter2",
      url: article.url
    });
    expect(action.setTitle).toHaveBeenCalledWith({ tabId: 7, title: "errorNoSelection" });
  });
});

describe("failures of the shortcut and the menu", () => {
  const openPopupOf = (env: ReturnType<typeof setup>) =>
    (env.fakeChrome.action as unknown as { openPopup: ReturnType<typeof vi.fn> }).openPopup;

  it("tries to open the popup when the person must act, and only then", async () => {
    stubFetch(() => "refused");
    const closed = setup({ settings: savedSettings, withOpenPopup: true });
    await closed.worker.captureFromGesture(7, "page");
    expect(openPopupOf(closed)).toHaveBeenCalledTimes(1);

    const unpaired = setup({ withOpenPopup: true });
    await unpaired.worker.captureFromGesture(7, "page");
    expect(openPopupOf(unpaired)).toHaveBeenCalledTimes(1);

    stubFetch(gatewayResponder());
    const noText = setup({
      settings: savedSettings,
      withOpenPopup: true,
      inject: () => ({ ...article, html: "", textContent: "" })
    });
    await noText.worker.captureFromGesture(7, "page");
    expect(openPopupOf(noText)).not.toHaveBeenCalled();
  });

  it("keeps the badge when openPopup is missing or refuses", async () => {
    stubFetch(() => "refused");
    const missing = setup({ settings: savedSettings });
    await expect(missing.worker.captureFromGesture(7, "page")).resolves.toBeUndefined();
    expect(missing.action.setBadgeText).toHaveBeenCalledWith({ tabId: 7, text: "!" });
    const refusing = setup({ settings: savedSettings, withOpenPopup: true });
    openPopupOf(refusing).mockRejectedValue(new Error("no user gesture"));
    await expect(refusing.worker.captureFromGesture(7, "page")).resolves.toBeUndefined();
  });

  it("never throws or leaves an unhandled rejection when the tab is gone", async () => {
    stubFetch(gatewayResponder());
    const { worker, action } = setup({ settings: savedSettings });
    action.setBadgeText.mockRejectedValue(new Error("No tab with id: 7"));
    action.setBadgeBackgroundColor.mockRejectedValue(new Error("No tab with id: 7"));
    await expect(worker.captureFromGesture(7, "page")).resolves.toBeUndefined();
    await vi.advanceTimersByTimeAsync(7_000);
  });
});

describe("at start-up", () => {
  it("restricts the storage to the extension's own pages and forgets the old event key", async () => {
    const { worker, local, listeners } = setup({
      settings: { ...savedSettings, latestGatewayEvent: { old: true } }
    });
    worker.register();
    expect(local.setAccessLevel).toHaveBeenCalledWith({ accessLevel: "TRUSTED_CONTEXTS" });
    (listeners.installed as () => void)();
    await vi.waitFor(() => expect(local.data.has("latestGatewayEvent")).toBe(false));
    expect(local.data.get(storageKeys.token)).toBe(pairingToken);
  });

  it("starts without setAccessLevel (an older Chrome)", () => {
    const { worker, fakeChrome } = setup();
    delete (fakeChrome.storage.local as { setAccessLevel?: unknown }).setAccessLevel;
    expect(() => worker.register()).not.toThrow();
  });
});

describe("a YouTube video (F7, the owner's request of 11-29)", () => {
  const video = { ...article, url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ", title: "A talk" };
  const transcript = { segments: [{ startMs: 0, text: "Olá a todos." }] };
  const capture = { type: "capture", mode: "page", tabId: 7 };
  /** The page extractor answers the page, the transcript reader answers `read`. */
  const execute = (read: unknown) => (details: { func: { name: string } }) =>
    details.func.name === "readYouTubeTranscriptInPage"
      ? [{ frameId: 0, result: read }]
      : [{ frameId: 0, result: video }];
  const sentVideo = (requests: { url: string; body: unknown }[]) =>
    requests.filter((request) => request.url.endsWith("/v1/capture/youtube"));

  it("sends the transcript read from the page with the video", async () => {
    const { requests } = stubFetch(gatewayResponder());
    const { worker, executeScript } = setup({
      settings: savedSettings,
      execute: execute(transcript) as never
    });
    expect(await ask(worker, capture)).toMatchObject({ ok: true });
    expect(
      executeScript.mock.calls.map(
        ([details]) => (details as unknown as { func: { name: string } }).func.name
      )
    ).toEqual(["extractPageInPage", "readYouTubeTranscriptInPage"]);
    const [sent] = sentVideo(requests);
    expect(sent?.body).toMatchObject({ videoId: "dQw4w9WgXcQ", transcript });
  });

  it("sends the video alone when the page gave no transcript, or a malformed one", async () => {
    for (const read of [null, { segments: [] }, { segments: [{ startMs: -1, text: "x" }] }]) {
      const { requests } = stubFetch(gatewayResponder());
      const { worker } = setup({ settings: savedSettings, execute: execute(read) as never });
      expect(await ask(worker, capture)).toMatchObject({ ok: true });
      const [sent] = sentVideo(requests);
      expect(sent?.body).toMatchObject({ videoId: "dQw4w9WgXcQ" });
      expect(sent?.body).not.toHaveProperty("transcript");
    }
  });

  it("sends the video again without the transcript to a desktop that refuses the field", async () => {
    const { requests } = stubFetch((request) => {
      if (request.url.endsWith("/v1/handshake")) return jsonResponse(200, handshakeBody());
      if ((request.body as { transcript?: unknown } | undefined)?.transcript)
        return jsonResponse(400, {
          code: "invalid_request",
          messageKey: "integrations.errors.invalidRequest",
          retryable: false
        });
      return jsonResponse(202, commandBody());
    });
    const { worker } = setup({ settings: savedSettings, execute: execute(transcript) as never });
    expect(await ask(worker, capture)).toMatchObject({ ok: true });
    const sent = sentVideo(requests);
    expect(sent).toHaveLength(2);
    expect(sent[0]?.body).toHaveProperty("transcript");
    expect(sent[1]?.body).not.toHaveProperty("transcript");
  });

  it("never reads a transcript for a page that is not a video, nor for a selection", async () => {
    stubFetch(gatewayResponder());
    const { worker, executeScript } = setup({ settings: savedSettings });
    await ask(worker, capture);
    // The page, then its pictures' list: no transcript reader.
    expect(
      executeScript.mock.calls.map(
        ([details]) => (details as unknown as { func: { name: string } }).func.name
      )
    ).toEqual(["extractPageInPage", "listPicturesInPage"]);
  });
});

describe("a page's pictures (F7, the owner's request of 12-10)", () => {
  const capture = { type: "capture", mode: "page", tabId: 7 };
  const page = { ...article, url: "https://wiki.example.org/brakes?access_token=SECRETTOKEN" };
  const listed = [
    {
      url: "https://wiki.example.org/media/plan@2x.png",
      aliases: ["https://wiki.example.org/media/plan.png"]
    },
    { url: "https://wiki.example.org/media/gone.png", aliases: [] },
    { url: "https://wiki.example.org/media/wear.png", aliases: [] }
  ];
  const bytes = (url: string) => Buffer.from(`bytes of ${url}`).toString("base64");
  /** The page, its own site's pictures, and each read (none for `gone.png`). */
  const execute = (details: { func: { name: string }; args: unknown[] }) => {
    if (details.func.name === "listPicturesInPage") return [{ frameId: 0, result: listed }];
    if (details.func.name === "readPictureInPage") {
      const url = details.args[0] as string;
      return [
        {
          frameId: 0,
          result: url.endsWith("gone.png") ? null : { dataBase64: bytes(url), bytes: 40 }
        }
      ];
    }
    return [{ frameId: 0, result: page }];
  };
  const route = (url: string) => new URL(url).pathname;

  it("sends each picture read in the page before the page, under its request id and address", async () => {
    const { requests } = stubFetch(gatewayResponder());
    const { worker } = setup({ settings: savedSettings, execute: execute as never });
    expect(await ask(worker, capture)).toMatchObject({ ok: true });
    const commands = requests.filter((request) => request.url.includes("/v1/capture/"));
    expect(commands.map((request) => route(request.url))).toEqual([
      "/v1/capture/web-page/picture",
      "/v1/capture/web-page/picture",
      "/v1/capture/web-page"
    ]);
    const sentPage = commands.at(-1)!.body as { requestId: string; url: string };
    expect(sentPage.url).not.toContain("SECRETTOKEN");
    expect(commands.slice(0, 2).map((request) => request.body)).toEqual([
      {
        requestId: sentPage.requestId,
        pageUrl: sentPage.url,
        url: listed[0]!.url,
        aliases: listed[0]!.aliases,
        dataBase64: bytes(listed[0]!.url)
      },
      {
        requestId: sentPage.requestId,
        pageUrl: sentPage.url,
        url: listed[2]!.url,
        aliases: [],
        dataBase64: bytes(listed[2]!.url)
      }
    ]);
  });

  it("stops sending pictures to a desktop without the route, and still captures the page", async () => {
    const { requests } = stubFetch((request) => {
      if (request.url.endsWith("/v1/capture/web-page/picture"))
        return jsonResponse(404, errorBody("not_found"));
      return gatewayResponder()(request);
    });
    const { worker } = setup({ settings: savedSettings, execute: execute as never });
    expect(await ask(worker, capture)).toMatchObject({ ok: true });
    expect(
      requests.filter((request) => request.url.endsWith("/v1/capture/web-page/picture"))
    ).toHaveLength(1);
    expect(requests.filter((request) => request.url.endsWith("/v1/capture/web-page"))).toHaveLength(
      1
    );
  });

  it("captures the page when its pictures cannot be listed", async () => {
    const { requests } = stubFetch(gatewayResponder());
    const { worker } = setup({
      settings: savedSettings,
      execute: ((details: { func: { name: string }; args: unknown[] }) => {
        if (details.func.name === "listPicturesInPage") throw new Error("Cannot access contents");
        return execute(details);
      }) as never
    });
    expect(await ask(worker, capture)).toMatchObject({ ok: true });
    expect(requests.filter((request) => request.url.includes("/picture"))).toHaveLength(0);
  });
});
