import { randomUUID } from "node:crypto";

import { expect, test } from "@playwright/test";

import { Rig } from "./support/rig.ts";

// Pairing by one pasted connection code, the manual form, and what each refusal says. The popup is
// the real toolbar popup (`chrome.action.openPopup()`), driven with real clicks and typing; the
// gateway behind it is the real `IntegrationGateway`.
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

  test("an unpaired popup asks for the code and offers no capture", async () => {
    const { popup, view } = await rig.popup();
    expect(await popup.uiLanguage()).toBe("en-US");
    expect(view.pairing).toBe(true);
    expect(view.capture).toBe(false);
    expect(view.disconnect).toBe(false);
    expect(view.chip).toBeNull();
    expect(view.width).toBe(340);
    expect(rig.desktop.log).toEqual([]);
  });

  test("pasting the code connects, and the token goes only to the paired desktop", async () => {
    const pairing = await rig.desktop.pair();
    const { popup } = await rig.popup();
    const view = await popup.connectWithCode(pairing.code);

    expect(view.alert).toBe("");
    expect(view.chip).toEqual({
      text: popup.words("stateConnectedPort", String(rig.desktop.port)),
      tone: "ok"
    });
    expect(view.capture).toBe(true);
    expect(view.pairing).toBe(false);
    expect(view.disconnect).toBe(true);
    // The pasted code leaves its field and nothing of the secret stays in the popup's page.
    expect(await popup.evaluate<string>(`document.getElementById("code").value`)).toBe("");
    expect(await popup.evaluate<string>(`document.documentElement.outerHTML`)).not.toContain(
      pairing.token
    );

    // The gateway received one handshake, with the pairing token, for this client, from the extension.
    const handshakes = rig.desktop.log.filter(
      (entry) => entry.method === "POST" && entry.path === "/v1/handshake"
    );
    expect(handshakes).toHaveLength(1);
    const [handshake] = handshakes;
    expect(handshake?.authorization).toBe(`Bearer ${pairing.token}`);
    expect(handshake?.status).toBe(200);
    expect([undefined, rig.browser.origin]).toContain(handshake?.origin);
    expect(handshake?.body).toMatchObject({
      clientId: pairing.clientId,
      client: { kind: "chrome-extension" },
      capabilities: ["capture-web-page", "capture-selection", "capture-youtube-video"],
      instanceId: rig.browser.extensionId
    });
    expect(new Set(rig.desktop.log.map((entry) => entry.host))).toEqual(
      new Set([`127.0.0.1:${rig.desktop.port}`])
    );

    const stored = await rig.stored();
    expect(stored.hasToken).toBe(true);
    expect(stored.local.sort()).toEqual(["clientId", "gatewayBaseUrl", "pairingToken"]);
    expect(stored.session).toEqual(["gatewaySession"]);
  });

  test("a code made for the Obsidian plugin is refused in its own words and sends nothing", async () => {
    const obsidian = await rig.desktop.pair("obsidian-plugin");
    const { popup } = await rig.popup();
    const view = await popup.connectWithCode(obsidian.code);

    expect(view.alert).toBe(popup.words("errorWrongClient"));
    expect(view.alert).not.toBe(popup.words("errorInvalidCode"));
    expect(view.pairing).toBe(true);
    expect(view.capture).toBe(false);
    expect(rig.desktop.log).toEqual([]);
    expect((await rig.stored()).local).toEqual([]);
  });

  test("text that is not a code is refused and sends nothing", async () => {
    const { popup } = await rig.popup();
    const view = await popup.connectWithCode("this is not a connection code");

    expect(view.alert).toBe(popup.words("errorInvalidCode"));
    expect(view.pairing).toBe(true);
    expect(rig.desktop.log).toEqual([]);
    expect((await rig.stored()).local).toEqual([]);
  });

  test("a code whose token the desktop does not know is refused and nothing is saved", async () => {
    const pairing = await rig.desktop.pair();
    await rig.desktop.revoke(pairing.clientId);
    const { popup } = await rig.popup();
    const view = await popup.connectWithCode(pairing.code);

    expect(view.alert).toBe(popup.words("errorTokenRejected"));
    expect((await rig.stored()).local).toEqual([]);
    expect(rig.desktop.log.map((entry) => entry.status)).toEqual([401]);
  });

  test("disconnecting forgets the pairing and the session", async () => {
    const { popup } = await rig.pair();
    expect((await rig.stored()).hasToken).toBe(true);
    const view = await popup.disconnect();

    expect(view.pairing).toBe(true);
    expect(view.capture).toBe(false);
    expect(view.chip).toBeNull();
    const stored = await rig.stored();
    expect(stored.local).toEqual([]);
    expect(stored.session).toEqual([]);
  });

  test("the advanced form refuses an address that is not this Mac and sends nothing", async () => {
    const { popup } = await rig.popup();
    await popup.click("#advanced > summary");
    expect((await popup.view()).advancedOpen).toBe(true);
    await popup.fill("#gatewayBaseUrl", "http://example.com:47831");
    await popup.fill("#clientId", randomUUID());
    await popup.fill("#pairingToken", "not-a-real-token-but-long-enough-to-look-like-one");
    await popup.click("#save");
    const view = await popup.waitFor((next) => next.alert !== "");

    expect(view.alert).toBe(popup.words("errorEndpointRefused"));
    expect(rig.desktop.log).toEqual([]);
    expect((await rig.stored()).local).toEqual([]);
  });

  test("the advanced form pairs with the address, the client id and the token", async () => {
    const pairing = await rig.desktop.pair();
    const { popup } = await rig.popup();
    await popup.click("#advanced > summary");
    await popup.fill("#gatewayBaseUrl", rig.desktop.baseUrl);
    await popup.fill("#clientId", pairing.clientId);
    await popup.fill("#pairingToken", pairing.token);
    await popup.click("#save");
    const view = await popup.waitFor((next) => next.capture && !next.busy);

    expect(view.chip?.text).toBe(popup.words("stateConnectedPort", String(rig.desktop.port)));
    expect(rig.desktop.log.filter((entry) => entry.path === "/v1/handshake")).toHaveLength(1);
    expect((await rig.stored()).hasToken).toBe(true);
  });
});
