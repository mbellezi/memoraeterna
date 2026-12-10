import { expect, test } from "@playwright/test";

import { markers, selectContents, selectPhrase } from "./support/fixtures.ts";
import { Rig } from "./support/rig.ts";
import { contains, expectWire, summaryOf } from "./support/wire.ts";

// Captures through the real popup: what it shows AND what the (real) gateway received.
//
// Every page here is a LOOPBACK page on `127.0.0.1`, a host the manifest already allows
// (`http://127.0.0.1/*`): the `activeTab` path (the toolbar click that grants a page the manifest does
// not name) is not exercised by these specs. The one negative proof of it is the last-but-one spec.
const otherHost = "elsewhere.example";

test.describe.serial("capture", () => {
  let rig: Rig;

  test.beforeAll(async () => {
    // `otherHost` resolves to the loopback fixtures, with the build UNMODIFIED (see the negative proof).
    rig = await Rig.start("capture", { otherHosts: [otherHost] });
  });
  test.afterAll(async () => {
    await rig?.stop();
  });
  test.beforeEach(async () => {
    await rig.reset();
  });

  const captures = () => rig.desktop.log.filter((entry) => entry.path.startsWith("/v1/capture"));

  /** All of them, not the first: the session token on each capture; the pairing token nowhere else than the handshake. */
  async function expectSessionOnEveryCapture(pairingToken: string): Promise<void> {
    const { sessionToken } = await rig.secrets();
    expect(sessionToken, "the browser holds a session").toBeTruthy();
    expect(captures().length).toBeGreaterThan(0);
    for (const entry of captures()) {
      expect(entry.authorization === `Bearer ${sessionToken}`, `${entry.path}: session token`).toBe(
        true
      );
      expect(entry.authorization === `Bearer ${pairingToken}`, `${entry.path}: pairing token`).toBe(
        false
      );
    }
    for (const entry of rig.desktop.log.filter((item) => item.path !== "/v1/handshake"))
      expect(
        contains(entry, pairingToken),
        `${entry.method} ${entry.path}: the pairing token`
      ).toBe(false);
  }

  test("a page is sent as visible text and sanitised HTML, never a secret of the page", async () => {
    const page = await rig.open("/article");
    const { pairing, popup } = await rig.pair();
    const view = await popup.capturePage();

    expect(view.status).toBe(popup.words("resultStored"));
    expect(view.alert).toBe("");
    expect(view.chip?.text).toBe(popup.words("statePairedPort", String(rig.desktop.port)));
    expect(view.notices).toEqual([]);
    expect(rig.desktop.stored).toHaveLength(1);
    const [request] = captures();
    expect(request?.path).toBe("/v1/capture/web-page");
    expect(request?.status).toBe(202);
    // Every capture carries the SESSION token (the one the browser holds), never the pairing token, and
    // the pairing token is in no request but the handshake's Authorization header.
    await expectSessionOnEveryCapture(pairing.token);
    expectWire(rig);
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

  test("a page's own pictures are read with the browser's session and sent before it; the cookie never leaves the browser (F7)", async () => {
    const page = await rig.open("/gallery");
    // The browser drew the private picture with its session (the page's HttpOnly cookie).
    await page.waitForFunction(() =>
      [...document.images].every((image) => image.complete && image.naturalWidth > 0)
    );
    expect(rig.fixtures.mediaRequests).toContainEqual({
      path: "/media/private.png",
      withSession: true
    });
    const { popup } = await rig.pair();
    const view = await popup.capturePage();
    expect(view.status).toBe(popup.words("resultStored"));

    const sent = captures();
    expect(sent.map((entry) => entry.path)).toEqual([
      "/v1/capture/web-page/picture",
      "/v1/capture/web-page"
    ]);
    expect(sent.map((entry) => entry.status)).toEqual([202, 202]);
    const pageInput = rig.desktop.stored[0]!.input as {
      requestId: string;
      url: string;
      html: string;
    };
    const [picture] = rig.desktop.pictures as Array<{
      requestId: string;
      pageUrl: string;
      url: string;
      aliases: string[];
      dataBase64: string;
    }>;
    // The private picture only: the icon is too small, the other site's picture is the desktop's.
    expect(rig.desktop.pictures).toHaveLength(1);
    expect(picture).toMatchObject({
      requestId: pageInput.requestId,
      pageUrl: pageInput.url,
      url: rig.fixtures.url("/media/private.png")
    });
    // The very bytes the session unlocked.
    expect(Buffer.from(picture!.dataBase64, "base64").equals(rig.fixtures.media.private)).toBe(
      true
    );
    // The page still names the other site's picture, for the desktop to fetch without cookies.
    expect(pageInput.html).toContain(`elsewhere.example:${rig.fixtures.port}/media/open.png`);
    // No request to the desktop carried a cookie, and the session is in none of them.
    expectWire(rig);
    for (const entry of rig.desktop.log)
      expect(contains(entry, rig.fixtures.session), `${entry.path}: the session`).toBe(false);
  });

  test("the same page again is told as already in the Library", async () => {
    await rig.open("/article");
    const { pairing, popup } = await rig.pair();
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
    // Both captures carry the session token; the pairing token is in no request but the handshake.
    await expectSessionOnEveryCapture(pairing.token);
    expectWire(rig);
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
    await rig.quiet();
    expect(captures().map(summaryOf)).toEqual([]);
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
    await rig.quiet();
    expect(captures().map(summaryOf)).toEqual([]);
  });

  test("a page that cannot be injected (chrome://version) is told as a page that cannot be captured", async () => {
    await rig.openAddress("chrome://version");
    const { popup } = await rig.pair();
    const view = await popup.capturePage();

    expect(view.alert).toBe(popup.words("errorCannotCapturePage"));
    await rig.quiet();
    expect(captures().map(summaryOf)).toEqual([]);
  });

  test("a page the browser cannot read as a document is told as unreadable", async () => {
    await rig.open("/svg");
    const { popup } = await rig.pair();
    const view = await popup.capturePage();

    expect(view.alert).toBe(popup.words("errorPageUnreadable"));
    await rig.quiet();
    expect(captures().map(summaryOf)).toEqual([]);
  });

  test("a slow desktop shows one progress line and then the 'taking longer' box under it, never the buttons, then the result", async () => {
    test.setTimeout(8 * 60_000);
    await rig.open("/article");
    const { popup } = await rig.pair();
    // The notice appears after 8 s of waiting; the desktop answers after 9.5 s (the waits are generous: slow machine).
    rig.desktop.script.delayMs = 9_500;
    await popup.startCapture("page");

    const working = await popup.waitFor((view) => view.busy, 60_000);
    expect(working.status).toBe(popup.words("statusWorking"));
    expect(working.capture).toBe(false);
    expect(working.disconnect).toBe(false);
    const slow = await popup.waitFor((view) => view.status === popup.words("statusSlow"), 90_000);
    expect(slow.busy).toBe(true);
    expect(slow.alert).toBe("");
    expect(slow.capture).toBe(false);
    const done = await popup.waitFor((view) => !view.busy, 90_000);
    expect(done.status).toBe(popup.words("resultStored"));
    expect(done).toMatchObject({ capture: true, disconnect: true, alert: "" });
  });

  test("a page on ANOTHER host name cannot be read without the toolbar click's grant: it is told as a page that cannot be captured and the gateway receives nothing", async () => {
    // `elsewhere.example` resolves to the loopback fixture (the browser's resolver rules), and the
    // build is UNMODIFIED: the manifest allows `http://127.0.0.1/*` only. Opening the popup from the
    // worker (`chrome.action.openPopup`) is not the person's click on the toolbar icon, so no
    // `activeTab` grant exists for this page.
    const page = await rig.open("/article", otherHost);
    expect(new URL(page.url()).hostname).toBe(otherHost);
    const { popup } = await rig.pair();
    const view = await popup.capturePage();

    expect(view.alert).toBe(popup.words("errorCannotCapturePage"));
    expect(view.status).toBe("");
    await rig.quiet();
    expect(captures().map(summaryOf)).toEqual([]);
    expect(rig.desktop.stored).toEqual([]);
    // Only the pairing's own handshake reached the gateway.
    expect(rig.desktop.log.map((entry) => `${entry.method} ${entry.path}`)).toEqual([
      "POST /v1/handshake"
    ]);
  });

  test("a loopback page (a host the manifest already names) is captured with the extractor injected on demand: no content script exists", async () => {
    await rig.open("/article");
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
