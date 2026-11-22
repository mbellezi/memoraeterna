import { expect, test } from "@playwright/test";

import { markers, selectContents, selectPhrase } from "./support/fixtures.ts";
import { Rig } from "./support/rig.ts";

// Captures through the real popup: what it shows AND what the (real) gateway received.
test.describe.serial("capture", () => {
  let rig: Rig;

  test.beforeAll(async () => {
    rig = await Rig.start("capture");
  });
  test.afterAll(async () => {
    await rig?.stop();
  });
  test.beforeEach(async () => {
    await rig.reset();
  });

  const captures = () => rig.desktop.log.filter((entry) => entry.path.startsWith("/v1/capture"));

  test("a page is sent as visible text and sanitised HTML, never a secret of the page", async () => {
    const page = await rig.open("/article");
    const { pairing, popup } = await rig.pair();
    const view = await popup.capturePage();

    expect(view.status).toBe(popup.words("resultStored"));
    expect(view.alert).toBe("");
    expect(view.chip?.text).toBe(popup.words("stateConnectedPort", String(rig.desktop.port)));
    expect(view.notices).toEqual([]);
    expect(rig.desktop.stored).toHaveLength(1);
    const [request] = captures();
    expect(request?.path).toBe("/v1/capture/web-page");
    expect(request?.status).toBe(202);
    // The capture carries the session, never the pairing token.
    expect(request?.authorization).toMatch(/^Bearer /);
    expect(request?.authorization).not.toBe(`Bearer ${pairing.token}`);
    const answer = request?.answer as {
      sourceItemId: string;
      accepted: boolean;
      duplicate: boolean;
    };
    expect(answer).toMatchObject({ accepted: true, duplicate: false });
    expect(view.link).toEqual({
      href: `memora://source/${answer.sourceItemId}`,
      text: popup.words("openInMemora")
    });

    const sent = rig.desktop.stored[0]?.input as {
      url: string;
      title: string;
      html: string;
      textContent: string;
      metadata: Record<string, unknown>;
    };
    expect(rig.desktop.stored[0]?.route).toBe("web-page");
    expect(sent.url).toBe(page.url());
    expect(sent.title).toBe("The Lighthouse Keeper's Almanac");
    expect(sent.metadata).toMatchObject({
      description: "A short essay about tides.",
      author: "A. Writer",
      language: "en"
    });
    // What a reader sees is there, in the text and in the HTML.
    expect(sent.textContent).toContain(markers.visible);
    expect(sent.textContent).toContain(markers.visibleSecond);
    expect(sent.html).toContain(markers.visible);
    expect(sent.html).toContain("<h1>");
    // What the page keeps to itself is nowhere in the request, in any field.
    const everything = JSON.stringify(request?.body);
    for (const secret of markers.secrets) expect(everything, secret).not.toContain(secret);
    expect(sent.html).not.toMatch(
      /<script|<style|<noscript|<input[^>]*type="(?:hidden|password)"|<!--/i
    );
    expect(sent.html).not.toMatch(/\svalue=|\sonclick=/i);
    expect(sent.html).not.toContain("<textarea>TEXTAREA");
    expect(Object.keys(sent).sort()).toEqual([
      "capturedAt",
      "html",
      "metadata",
      "requestId",
      "textContent",
      "title",
      "url"
    ]);
  });

  test("the same page again is told as already in the Library", async () => {
    await rig.open("/article");
    const { popup } = await rig.pair();
    const first = await popup.capturePage();
    expect(first.status).toBe(popup.words("resultStored"));
    const firstId = (captures()[0]?.answer as { sourceItemId: string }).sourceItemId;

    const second = await popup.capturePage();
    expect(second.status).toBe(popup.words("resultDuplicate"));
    expect(second.alert).toBe("");
    const secondAnswer = captures()[1]?.answer as { sourceItemId: string; duplicate: boolean };
    expect(secondAnswer.duplicate).toBe(true);
    expect(secondAnswer.sourceItemId).toBe(firstId);
    expect(second.link?.href).toBe(`memora://source/${firstId}`);
  });

  test("a selection is sent with its paragraph, and the desktop's notice is told in words", async () => {
    const page = await rig.open("/article");
    const selected = await selectPhrase(page, "#first", "read the tide tables aloud");
    const { popup } = await rig.pair();
    rig.desktop.script.notices = ["stored_only"];
    const view = await popup.captureSelection();

    expect(view.status).toBe(popup.words("resultStored"));
    expect(view.notices).toEqual([popup.words("noticeStoredOnly")]);
    expect(view.notices[0]).toContain("Saved without indexing");
    const [request] = captures();
    expect(request?.path).toBe("/v1/capture/selection");
    const sent = rig.desktop.stored[0]?.input as {
      selection: string;
      url: string;
      title: string;
      surroundingText?: string;
    };
    expect(sent.selection).toBe(selected.trim());
    expect(sent.url).toBe(page.url());
    expect(sent.title).toBe("The Lighthouse Keeper's Almanac");
    // The paragraph of the selection travels with it; the rest of the page does not.
    expect(Object.keys(sent).sort()).toEqual([
      "capturedAt",
      "metadata",
      "requestId",
      "selection",
      "surroundingText",
      "title",
      "url"
    ]);
    expect(sent.surroundingText).toContain(markers.visible);
    expect(sent.surroundingText).not.toContain("By midnight the lamp");
    for (const secret of markers.secrets)
      expect(JSON.stringify(request?.body), secret).not.toContain(secret);
  });

  test("a selection inside a frame is found by the popup's selection button", async () => {
    const page = await rig.open("/frames");
    const frame = page.frames().find((candidate) => candidate.url().endsWith("/frame-inner"));
    expect(frame).toBeDefined();
    const selected = await selectContents(frame!, "#inner");
    const { popup } = await rig.pair();
    const view = await popup.captureSelection();

    expect(view.status).toBe(popup.words("resultStored"));
    const sent = rig.desktop.stored[0]?.input as { selection: string; url: string };
    expect(sent.selection).toBe(selected.trim());
    // The address and title are the page's (the top frame's), not the frame's.
    expect(sent.url).toBe(page.url());
  });

  test("with nothing selected the popup says so and nothing is sent", async () => {
    await rig.open("/article");
    const { popup } = await rig.pair();
    const view = await popup.captureSelection();

    expect(view.alert).toBe(popup.words("errorNoSelection"));
    expect(view.status).toBe("");
    expect(view.chip?.tone).toBe("ok");
    expect(captures()).toEqual([]);
  });

  test("a selection inside a sandboxed frame (an opaque origin) is still found", async () => {
    const page = await rig.open("/sandboxed");
    const frame = page.frames().find((candidate) => candidate !== page.mainFrame());
    expect(frame).toBeDefined();
    const selected = await selectContents(frame!, "#inner");
    const { popup } = await rig.pair();
    const view = await popup.captureSelection();

    expect(view.status).toBe(popup.words("resultStored"));
    expect((rig.desktop.stored[0]?.input as { selection: string }).selection).toBe(selected.trim());
  });

  test("a selection that may sit in a frame the extension has no access to is told as such", async () => {
    // The frame is on `localhost`, a host the extension has no permission for (only 127.0.0.1).
    const page = await rig.open("/xframe");
    const frame = page.frames().find((candidate) => candidate !== page.mainFrame());
    expect(frame).toBeDefined();
    await selectContents(frame!, "#inner");
    const { popup } = await rig.pair();
    const view = await popup.captureSelection();

    expect(view.alert).toBe(popup.words("errorSelectionUnreadable"));
    expect(view.status).toBe("");
    expect(captures()).toEqual([]);
  });

  test("a page that cannot be injected (chrome://version) is told as a page that cannot be captured", async () => {
    await rig.openAddress("chrome://version");
    const { popup } = await rig.pair();
    const view = await popup.capturePage();

    expect(view.alert).toBe(popup.words("errorCannotCapturePage"));
    expect(captures()).toEqual([]);
  });

  test("a page the browser cannot read as a document is told as unreadable", async () => {
    await rig.open("/svg");
    const { popup } = await rig.pair();
    const view = await popup.capturePage();

    expect(view.alert).toBe(popup.words("errorPageUnreadable"));
    expect(captures()).toEqual([]);
  });

  test("a slow desktop shows the 'taking longer' state while the capture is still running, then the result", async () => {
    await rig.open("/article");
    const { popup } = await rig.pair();
    rig.desktop.script.delayMs = 9_500;
    await popup.startCapture("page");

    const working = await popup.waitFor((view) => view.busy);
    expect(working.status).toBe(popup.words("statusWorking"));
    const slow = await popup.waitFor((view) => view.status === popup.words("statusSlow"), 12_000);
    expect(slow.busy).toBe(true);
    expect(slow.alert).toBe("");
    const done = await popup.waitFor((view) => !view.busy, 15_000);
    expect(done.status).toBe(popup.words("resultStored"));
  });

  test("a page that was open before the extension did anything with it is captured: the extractor is injected on demand", async () => {
    // The page is loaded first; the popup, the pairing and the first message to the worker come after.
    const page = await rig.open("/article");
    expect(
      await page.evaluate(
        () => (window as { chrome?: { runtime?: { id?: string } } }).chrome?.runtime?.id
      )
    ).toBeUndefined();
    const manifest = await rig.browser.inWorker<{ content_scripts?: unknown }>(
      `chrome.runtime.getManifest()`
    );
    expect(manifest.content_scripts).toBeUndefined();
    // No script is registered for any page either: nothing of the extension runs in a page until a capture.
    expect(
      await rig.browser.inWorker<unknown[]>(`chrome.scripting.getRegisteredContentScripts()`)
    ).toEqual([]);

    const { popup } = await rig.pair();
    const view = await popup.capturePage();

    expect(view.status).toBe(popup.words("resultStored"));
    expect(rig.desktop.stored).toHaveLength(1);
    expect((rig.desktop.stored[0]?.input as { textContent: string }).textContent).toContain(
      markers.visible
    );
  });

  // The context menu ("Capture selection in Memora") and the Alt+Shift+M shortcut are native browser UI:
  // neither Playwright nor the DevTools protocol can open the menu or press the extension shortcut, and
  // `chrome.contextMenus.onClicked` offers no way to fire it. That path (a selection inside a frame
  // read through `info.selectionText`) stays proven by `worker-capture.test.ts` only.
  test.fixme("a selection inside a frame through the context-menu path", () => {});
});
