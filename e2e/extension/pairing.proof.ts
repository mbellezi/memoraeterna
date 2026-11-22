import { randomUUID } from "node:crypto";

import { expect, test } from "@playwright/test";

import type { Popup } from "./support/popup.ts";
import { Rig } from "./support/rig.ts";
import { contains, expectWire, logSummary } from "./support/wire.ts";

// Pairing by one pasted connection code, the manual form, the confirmation made when the popup opens,
// and what each refusal says. The popup is the real toolbar popup (`chrome.action.openPopup()`),
// driven with real clicks and typing; the gateway behind it is the real `IntegrationGateway`.
test.describe.serial("pairing", () => {
  let rig: Rig;

  test.beforeAll(async () => {
    rig = await Rig.start("pairing");
  });
  test.afterAll(async () => {
    await rig?.stop();
  });
  test.beforeEach(async () => {
    await rig.reset();
    await rig.open("/plain");
  });

  /** The secret is in no element of the popup and in no input's value. */
  async function expectNoSecretInPage(popup: Popup, token: string): Promise<void> {
    const page = await popup.evaluate<{ html: string; values: string[] }>(
      `({ html: document.documentElement.outerHTML, values: [...document.querySelectorAll("input")].map((input) => input.value) })`
    );
    expect(contains(page.html, token), "the token is in the page's markup").toBe(false);
    expect(
      page.values.some((value) => value.includes(token)),
      "the token is in an input's value"
    ).toBe(false);
  }

  test("an unpaired popup shows the first-run sentence and the form, and offers nothing else", async () => {
    const { popup, view } = await rig.popup();
    expect(await popup.uiLanguage()).toBe("en-US");
    expect(view.layout).toBe("pairing");
    expect(view.intro).toBe(true);
    expect(view.pairing).toBe(true);
    expect(view.capture).toBe(false);
    expect(view.retry).toBe(false);
    expect(view.disconnect).toBe(false);
    expect(view.chip).toBeNull();
    expect(view.alert).toBe("");
    expect(view.advancedOpen).toBe(false);
    expect(view.width).toBe(340);
    expect(view.height).toBeLessThanOrEqual(600);
    await rig.quiet();
    expect(logSummary(rig)).toEqual([]);
  });

  test("pasting the code connects, and the token goes only to the paired desktop", async () => {
    const pairing = await rig.desktop.pair();
    const { popup } = await rig.popup();
    const view = await popup.connectWithCode(pairing.code);

    expect(view.alert).toBe("");
    expect(view.layout).toBe("connected");
    expect(view.chip).toEqual({
      text: popup.words("statePairedPort", String(rig.desktop.port)),
      tone: "ok",
      glyph: "check"
    });
    expect(view.capture).toBe(true);
    expect(view.pairing).toBe(false);
    expect(view.disconnect).toBe(true);
    // The pasted code leaves its field and nothing of the secret stays in the popup's page.
    expect(await popup.evaluate<string>(`document.getElementById("code").value`)).toBe("");
    await expectNoSecretInPage(popup, pairing.token);
    // The focus went to the first action.
    expect(await popup.evaluate<string>(`document.activeElement?.id ?? ""`)).toBe("capturePage");

    // The gateway received one handshake, with the pairing token, for this client, from the extension.
    await rig.quiet();
    const handshakes = rig.desktop.log.filter(
      (entry) => entry.method === "POST" && entry.path === "/v1/handshake"
    );
    expect(handshakes.length).toBe(1);
    const [handshake] = handshakes;
    expect(handshake?.authorization === `Bearer ${pairing.token}`).toBe(true);
    expect(handshake?.status).toBe(200);
    expect(handshake?.body).toMatchObject({
      clientId: pairing.clientId,
      client: { kind: "chrome-extension" },
      capabilities: ["capture-web-page", "capture-selection", "capture-youtube-video"],
      instanceId: rig.browser.extensionId
    });
    // Nothing else went out: the pairing's own handshake is the confirmation.
    expect(logSummary(rig)).toHaveLength(1);
    expectWire(rig);
    // The pairing token is in no request but the handshake's Authorization header.
    expect(
      contains({ ...handshake, headers: undefined, authorization: undefined }, pairing.token)
    ).toBe(false);

    const stored = await rig.stored();
    expect(stored.hasToken).toBe(true);
    expect(stored.local.sort()).toEqual(["clientId", "gatewayBaseUrl", "pairingToken"]);
    expect(stored.session).toEqual(["gatewaySession"]);
  });

  test("opening a paired popup sends no token to anyone: one token-less health check, and the status says 'Paired'", async () => {
    const { pairing } = await rig.pair();
    await rig.browser.closePopups();
    rig.desktop.log.length = 0;

    const { popup, view } = await rig.popup();
    // The popup's re-probes and retries do not exist in this layout; nothing more arrives.
    await rig.quiet(1_500);
    expect(logSummary(rig)).toEqual(["GET /health 200"]);
    const [health] = rig.desktop.log;
    expect(health?.authorization === undefined).toBe(true);
    expect(contains(health, pairing.token)).toBe(false);
    expectWire(rig);
    expect(view.layout).toBe("connected");
    // ONE thing is said, with the positive glyph: the desktop's own word for a paired app.
    expect(view.chip).toEqual({
      text: popup.words("statePairedPort", String(rig.desktop.port)),
      tone: "ok",
      glyph: "check"
    });
  });

  test("a pairing the desktop refused is marked, kept, and shown as such on every later opening, until a new code replaces it", async () => {
    const { pairing, popup } = await rig.pair();
    await rig.desktop.revoke(pairing.clientId);
    // The first capture after the revocation: a 401 for the session, a 401 for the pairing token.
    const failed = await popup.capturePage();
    expect(failed.layout).toBe("pairing");
    expect(failed.alert).toBe(popup.words("errorTokenRejected"));
    let stored = await rig.stored();
    expect(stored.hasToken, "the pairing data is kept").toBe(true);
    expect(stored.local.sort()).toEqual([
      "clientId",
      "gatewayBaseUrl",
      "pairingRejected",
      "pairingToken"
    ]);

    // A fresh opening: the pairing layout with the token-rejected message, and NOTHING is asked of anyone.
    await rig.browser.closePopups();
    rig.desktop.log.length = 0;
    const { popup: reopened, view } = await rig.popup();
    await rig.quiet(1_000);
    expect(view.layout).toBe("pairing");
    expect(view.alert).toBe(reopened.words("errorTokenRejected"));
    expect(view.alertPlace).toBe("slotTop");
    expect(view).toMatchObject({ capture: false, disconnect: false, chip: null, intro: true });
    expect(logSummary(rig)).toEqual([]);

    // The pairing with a new code clears the mark.
    const fresh = await rig.desktop.pair();
    const paired = await reopened.connectWithCode(fresh.code);
    expect(paired.layout).toBe("connected");
    stored = await rig.stored();
    expect(stored.local.sort()).toEqual(["clientId", "gatewayBaseUrl", "pairingToken"]);
  });

  test("a refusal that is not the desktop's refusal never marks the pairing", async () => {
    const { popup } = await rig.pair();
    // The throttle answers 429 to a handshake: not a refusal of the pairing.
    rig.desktop.overrides.push({
      path: "/v1/handshake",
      status: 429,
      body: {
        code: "rate_limited",
        messageKey: "integrations.errors.rateLimited",
        retryable: true
      },
      once: true
    });
    rig.desktop.overrides.push({
      path: "/v1/capture/web-page",
      status: 401,
      body: {
        code: "unauthorized",
        messageKey: "integrations.errors.unauthorized",
        retryable: false
      },
      once: true
    });
    const view = await popup.capturePage();
    expect(view.alert).toBe(popup.words("errorRateLimited"));
    expect((await rig.stored()).local).not.toContain("pairingRejected");
  });

  test("a code made for the Obsidian plugin is refused in its own words and sends nothing", async () => {
    const obsidian = await rig.desktop.pair("obsidian-plugin");
    const { popup } = await rig.popup();
    const view = await popup.connectWithCode(obsidian.code);

    expect(view.alert).toBe(popup.words("errorWrongClient"));
    expect(view.alert).not.toBe(popup.words("errorInvalidCode"));
    expect(view.pairing).toBe(true);
    expect(view.capture).toBe(false);
    await rig.quiet();
    expect(logSummary(rig)).toEqual([]);
    expect((await rig.stored()).local).toEqual([]);
  });

  test("text that is not a code is refused under the header, Avançado stays closed, and nothing is sent", async () => {
    const { popup } = await rig.popup();
    const view = await popup.connectWithCode("this is not a connection code");

    expect(view.alert).toBe(popup.words("errorInvalidCode"));
    expect(view.alertPlace).toBe("slotTop");
    expect(view.advancedOpen).toBe(false);
    expect(view.pairing).toBe(true);
    await rig.quiet();
    expect(logSummary(rig)).toEqual([]);
    expect((await rig.stored()).local).toEqual([]);
  });

  test("a code whose token the desktop does not know is refused and nothing is saved", async () => {
    const pairing = await rig.desktop.pair();
    await rig.desktop.revoke(pairing.clientId);
    const { popup } = await rig.popup();
    const view = await popup.connectWithCode(pairing.code);

    expect(view.alert).toBe(popup.words("errorTokenRejected"));
    expect((await rig.stored()).local).toEqual([]);
    await rig.quiet();
    expect(rig.desktop.log.map((entry) => entry.status)).toEqual([401]);
    expectWire(rig);
  });

  test("Desconectar asks first, inline; cancelling forgets nothing, confirming forgets the pairing and the session", async () => {
    const { popup } = await rig.pair();
    expect((await rig.stored()).hasToken).toBe(true);
    rig.desktop.log.length = 0;

    // The question replaces the button, the focus moves into it; nothing is forgotten, nothing is sent.
    const asked = await popup.askDisconnect();
    expect(asked.confirming).toBe(true);
    expect(asked.disconnect).toBe(false);
    expect(await popup.evaluate<string>(`document.activeElement?.id ?? ""`)).toBe(
      "cancelDisconnect"
    );
    expect((await rig.stored()).hasToken).toBe(true);

    // Cancelar cancels, and the focus goes back to the button.
    const cancelled = await popup.cancelDisconnect();
    expect(cancelled.confirming).toBe(false);
    expect(cancelled.disconnect).toBe(true);
    expect(await popup.evaluate<string>(`document.activeElement?.id ?? ""`)).toBe("disconnect");
    expect((await rig.stored()).hasToken).toBe(true);
    await rig.quiet();
    expect(logSummary(rig)).toEqual([]);

    const view = await popup.disconnect();
    expect(view.layout).toBe("pairing");
    expect(view.pairing).toBe(true);
    expect(view.capture).toBe(false);
    expect(view.chip).toBeNull();
    const stored = await rig.stored();
    expect(stored.local).toEqual([]);
    expect(stored.session).toEqual([]);
    // The desktop is not told: the pairing stays valid there until it is revoked there.
    expect(logSummary(rig)).toEqual([]);
  });

  test("the advanced form refuses an address that is not this Mac, under that field, and sends nothing", async () => {
    const { popup } = await rig.popup();
    await popup.click("#advanced > summary");
    expect((await popup.view()).advancedOpen).toBe(true);
    await popup.fill("#gatewayBaseUrl", "http://example.com:47831");
    await popup.fill("#clientId", randomUUID());
    await popup.fill("#pairingToken", "not-a-real-token-but-long-enough-to-look-like-one");
    await popup.click("#save");
    const view = await popup.waitFor((next) => next.alert !== "");

    expect(view.alert).toBe(popup.words("errorEndpointRefused"));
    expect(view.alertPlace).toBe("slotAddress");
    expect(view.advancedOpen).toBe(true);
    // What the person typed stays where it was typed.
    expect(await popup.evaluate<string>(`document.getElementById("gatewayBaseUrl").value`)).toBe(
      "http://example.com:47831"
    );
    await rig.quiet();
    expect(logSummary(rig)).toEqual([]);
    expect((await rig.stored()).local).toEqual([]);
  });

  test("the advanced form pairs with the address, the client id and the token, and keeps the token out of the page", async () => {
    const pairing = await rig.desktop.pair();
    const { popup } = await rig.popup();
    await popup.click("#advanced > summary");
    await popup.fill("#gatewayBaseUrl", rig.desktop.baseUrl);
    await popup.fill("#clientId", pairing.clientId);
    await popup.fill("#pairingToken", pairing.token);
    await popup.click("#save");
    const view = await popup.waitFor((next) => next.layout === "connected" && !next.busy);

    expect(view.chip?.text).toBe(popup.words("statePairedPort", String(rig.desktop.port)));
    await rig.quiet();
    expect(rig.desktop.log.filter((entry) => entry.path === "/v1/handshake").length).toBe(1);
    expect((await rig.stored()).hasToken).toBe(true);
    // The token field is cleared, and the token is in no element and no input's value.
    expect(await popup.evaluate<string>(`document.getElementById("pairingToken").value`)).toBe("");
    await expectNoSecretInPage(popup, pairing.token);
    // The saved address and client id are shown back in the form; the token is shown as "code saved".
    expect(await popup.evaluate<string>(`document.getElementById("gatewayBaseUrl").value`)).toBe(
      rig.desktop.baseUrl
    );
    expect(
      await popup.evaluate<string>(`document.getElementById("pairingToken").placeholder`)
    ).toBe(popup.words("codeSaved"));
    expectWire(rig);
  });
});
