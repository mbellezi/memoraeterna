import { expect, test } from "@playwright/test";

import { freeRangePorts, listenOn, type Listener } from "./support/desktop.ts";
import { Rig } from "./support/rig.ts";
import { contains, expectWire } from "./support/wire.ts";

// What the popup says when the desktop cannot, will not or does not answer, and what the extension
// is allowed to send while that is so. The desktop is the real gateway; a failure it cannot produce
// by itself with this client is marked as played by the proxy.
//
// THIS RIG'S GATEWAY IS CONFIGURED, below, with two limits lowered from the product's defaults so
// that two states are reached for real: it reads at most 64 KiB of request (the product's default is
// 10 MiB) and it pauses a client id after 2 failed handshakes (the default is 10). The titles of the
// specs that depend on them say so. Every answer reaches the popup through the recording proxy in
// front of the gateway; the proxy buffers the request body before it forwards it.
const gatewayBodyLimit = 64 * 1024;
const gatewayFailedHandshakesBeforePause = 2;

test.describe.serial("failures", () => {
  let rig: Rig;
  const listeners: Listener[] = [];

  test.beforeAll(async () => {
    rig = await Rig.start("failures", {
      desktop: {
        bodyMaxBytes: gatewayBodyLimit,
        authFailureLimit: gatewayFailedHandshakesBeforePause
      }
    });
  });
  test.afterAll(async () => {
    await Promise.all(listeners.splice(0).map((listener) => listener.stop()));
    await rig?.stop();
  });
  test.beforeEach(async () => {
    await Promise.all(listeners.splice(0).map((listener) => listener.stop()));
    await rig.reset();
  });

  const captures = () => rig.desktop.log.filter((entry) => entry.path.startsWith("/v1/capture"));

  /**
   * A stranger on EVERY free port of the gateway's range (47831-47840): whatever else listens on this
   * Mac. With `readyOn` one of them answers `/health` as a gateway would. The spec fails, saying so,
   * when no port of the range is free (there is then nobody to be a stranger).
   */
  async function strangers(readyOn: "first" | "none"): Promise<{
    all: Listener[];
    ready: Listener | undefined;
  }> {
    const free = await freeRangePorts();
    if (free.length === 0)
      throw new Error(
        "Ports 47831-47840 are all in use on this Mac: free at least one for the strangers this spec needs."
      );
    const all: Listener[] = [];
    for (const [index, port] of free.entries()) {
      const listener = await listenOn(port, readyOn === "first" && index === 0);
      listeners.push(listener);
      all.push(listener);
    }
    return { all, ready: readyOn === "first" ? all[0] : undefined };
  }

  /** Everything every stranger received, scanned for the pairing token, the session token and any credential header. */
  async function expectNothingSecretReached(all: Listener[]): Promise<void> {
    const { pairingToken, sessionToken } = await rig.secrets();
    expect(pairingToken, "the pairing exists in the browser").toBeTruthy();
    // The scans below name the session token: it must exist (the pairing's own handshake opened one).
    expect(typeof sessionToken === "string" && sessionToken.length > 0, "a session exists").toBe(
      true
    );
    for (const stranger of all)
      for (const request of stranger.requests) {
        expect(`${request.method} ${request.url}`).toBe("GET /health");
        // Booleans, so a failure names the rule and never prints a header's value or the body.
        expect(request.body === "", "no body").toBe(true);
        expect(request.headers.authorization === undefined, "no Authorization header").toBe(true);
        expect(request.headers.cookie === undefined, "no cookie").toBe(true);
        expect(
          request.headers["proxy-authorization"] === undefined,
          "no Proxy-Authorization header"
        ).toBe(true);
        // Raw, as it came: the URL, every header (names and values), the body.
        expect(contains(request, pairingToken), "the pairing token reached a stranger").toBe(false);
        expect(contains(request, sessionToken), "the session token reached a stranger").toBe(false);
      }
  }

  test("a desktop that closes: the popup says so, and neither token nor any credential reaches any other free port of the range", async () => {
    const { all } = await strangers("none");

    await rig.open("/article");
    const { popup } = await rig.pair();
    await rig.desktop.closeListener();
    rig.desktop.log.length = 0;
    const failed = await popup.capturePage();

    expect(failed.alert).toBe(popup.words("errorDesktopClosed"));
    expect(failed.alertPlace).toBe("slotTop");
    expect(failed.layout).toBe("blocked");
    expect(failed.chip).toEqual({
      text: popup.words("stateMemoraClosed"),
      tone: "warn",
      glyph: "warning"
    });
    // The buttons are shown and really disabled; "Tentar de novo" is offered; the footer has the two
    // exits ("Usar outro código", "Desconectar"); no form.
    expect(failed).toMatchObject({
      capture: true,
      actionsDisabled: true,
      retry: true,
      pairing: false,
      disconnect: true,
      useOtherCode: true
    });
    // The popup reopened on a closed desktop is the same layout, and still sends no token anywhere.
    await rig.browser.closePopups();
    const { view } = await rig.popup();
    expect(view).toMatchObject({ layout: "blocked", actionsDisabled: true, retry: true });
    expect(view.alert).toBe(popup.words("blockedClosed"));
    await rig.quiet();
    // The strangers were probed (every free port), so the scan below is not vacuous.
    expect(all.reduce((sum, stranger) => sum + stranger.requests.length, 0)).toBeGreaterThan(0);
    await expectNothingSecretReached(all);
  });

  test("a Memora on another port of the range is named and never gets a token, nor does any other free port", async () => {
    const { all, ready } = await strangers("first");

    await rig.open("/article");
    await rig.pair();
    await rig.browser.closePopups();
    await rig.desktop.closeListener();

    const { popup, view } = await rig.popup();
    expect(view.layout).toBe("pairing");
    expect(view.chip).toEqual({
      text: popup.words("stateOtherPort", String(ready?.port)),
      tone: "warn",
      glyph: "warning"
    });
    expect(view.alert).toBe(popup.words("errorOtherPort", String(ready?.port)));
    expect(view.alertPlace).toBe("slotTop");
    expect(view).toMatchObject({ pairing: true, capture: false, disconnect: false, retry: false });
    await rig.quiet();
    expect(ready?.requests.length).toBeGreaterThan(0);
    await expectNothingSecretReached(all);
  });

  test("a revoked pairing is told as rejected: the popup asks for a new code and never says Conectado", async () => {
    await rig.open("/article");
    const { pairing, popup } = await rig.pair();
    const first = await popup.capturePage();
    expect(first.chip?.tone).toBe("ok");
    expect(first.status).toBe(popup.words("resultStored"));

    expect(await rig.desktop.revoke(pairing.clientId)).toBe(true);
    const failed = await popup.capturePage();

    expect(failed.alert).toBe(popup.words("errorTokenRejected"));
    expect(failed.alertPlace).toBe("slotTop");
    expect(failed.status).toBe("");
    // The layout is the pairing one: no line under the title says anything about a connection.
    expect(failed.layout).toBe("pairing");
    expect(failed.chip).toBeNull();
    expect(failed).toMatchObject({ pairing: true, capture: false, disconnect: false });
    // The gateway really answered 401 (the session) and 401 (the pairing token, retried once).
    await rig.quiet();
    const answers = rig.desktop.log
      .slice(-2)
      .map((entry) => `${entry.method} ${entry.path} ${entry.status}`);
    expect(answers).toEqual(["POST /v1/capture/web-page 401", "POST /v1/handshake 401"]);
    expectWire(rig);
  });

  test("a code refused again and again is told as 'wait a little' (this rig's gateway pauses a client id after 2 failed handshakes)", async () => {
    await rig.open("/article");
    const pairing = await rig.desktop.pair();
    await rig.desktop.revoke(pairing.clientId);
    const { popup } = await rig.popup();
    // The pairing form again and again: the gateway counts each failed handshake of this client id.
    await popup.connectWithCode(pairing.code);
    await popup.connectWithCode(pairing.code);
    const view = await popup.connectWithCode(pairing.code);

    expect(view.alert).toBe(popup.words("errorRateLimited"));
    expect(view.layout).toBe("pairing");
    await rig.quiet();
    expect(rig.desktop.log.map((entry) => entry.status)).toEqual([401, 401, 429]);
    expectWire(rig);
  });

  test("a page larger than the desktop reads is told as too large (this rig's gateway reads at most 64 KiB and answered 413 through the buffering proxy)", async () => {
    await rig.open("/large");
    const { popup } = await rig.pair();
    const view = await popup.capturePage();

    expect(view.alert).toBe(popup.words("errorTooLarge"));
    expect(view.alertPlace).toBe("slotResult");
    expect(view.layout).toBe("connected");
    await rig.quiet();
    const [request] = captures();
    expect(request?.status).toBe(413);
    expect(request?.answer).toMatchObject({ code: "payload_too_large" });
    expect(rig.desktop.stored).toEqual([]);
    expectWire(rig);
  });

  test("a desktop on an incompatible contract version is told as such: no buttons, no form, never Conectado (answer played by the proxy)", async () => {
    await rig.open("/article");
    const { popup } = await rig.pair();
    rig.desktop.overrides.push({
      path: "/v1/capture/web-page",
      status: 409,
      body: {
        code: "incompatible_contract",
        messageKey: "integrations.errors.incompatibleContract",
        retryable: false
      },
      once: true
    });
    const view = await popup.capturePage();

    expect(view.alert).toBe(popup.words("errorIncompatible"));
    expect(view.layout).toBe("blocked");
    expect(view.chip).toEqual({
      text: popup.words("stateIncompatible"),
      tone: "warn",
      glyph: "warning"
    });
    expect(view.chip?.text).not.toContain(popup.words("statePaired"));
    expect(view).toMatchObject({
      capture: false,
      pairing: false,
      retry: true,
      disconnect: true,
      useOtherCode: true
    });
  });

  test("a desktop that does not answer /health is 'no answer': the buttons are disabled and nothing is claimed (answer played by the proxy)", async () => {
    await rig.open("/article");
    await rig.pair();
    await rig.browser.closePopups();
    rig.desktop.log.length = 0;
    rig.desktop.overrides.push({
      path: "/health",
      status: 503,
      body: { status: "starting" },
      once: false
    });
    const { popup, view } = await rig.popup();

    expect(view.layout).toBe("blocked");
    expect(view.chip).toEqual({
      text: popup.words("stateNoAnswer"),
      tone: "warn",
      glyph: "warning"
    });
    expect(view.alert).toBe(popup.words("blockedNoAnswer"));
    expect(view).toMatchObject({
      capture: true,
      actionsDisabled: true,
      retry: true,
      pairing: false,
      useOtherCode: true,
      disconnect: true
    });
    // No authenticated request was made to a desktop that said it was not ready.
    await rig.quiet();
    expect(rig.desktop.log.some((entry) => entry.path === "/v1/handshake")).toBe(false);
  });

  test("while Memora is not open the popup asks /health again, with no token at all, and returns to the everyday layout when it answers", async () => {
    await rig.open("/article");
    await rig.pair();
    await rig.browser.closePopups();
    await rig.desktop.closeListener();
    // The pairing's own handshake is behind us: what follows is the reopened popup's doing.
    rig.desktop.log.length = 0;

    const { popup, view } = await rig.popup();
    expect(view.layout).toBe("blocked");
    await rig.desktop.open();
    // The popup's own re-probe (every 3 s) finds it; the status is the one word "Paired".
    const back = await popup.waitFor(
      (next) => next.layout === "connected" && next.chip?.glyph === "check",
      45_000
    );
    expect(back).toMatchObject({ capture: true, actionsDisabled: false, retry: false, alert: "" });
    expect(back.chip?.text).toBe(popup.words("statePairedPort", String(rig.desktop.port)));
    await rig.quiet();
    // Nothing authenticated at all: every request the popup made was the token-less health check.
    expect(rig.desktop.log.length).toBeGreaterThan(0);
    for (const entry of rig.desktop.log) {
      expect(`${entry.method} ${entry.path}`).toBe("GET /health");
      expect(entry.headers.authorization === undefined).toBe(true);
    }
    expectWire(rig);
  });

  test("the 'cannot work now' layout has two exits: another code (and back), and disconnecting with its question", async () => {
    await rig.open("/article");
    await rig.pair();
    await rig.browser.closePopups();
    await rig.desktop.closeListener();
    const { popup, view } = await rig.popup();
    expect(view).toMatchObject({ layout: "blocked", useOtherCode: true, disconnect: true });

    // "Usar outro código": the pairing layout with the first-run sentence and "Voltar".
    const other = await popup.useAnotherCode();
    expect(other).toMatchObject({
      layout: "pairing",
      intro: true,
      pairing: true,
      back: true,
      capture: false,
      retry: false,
      disconnect: false
    });
    expect(await popup.evaluate<string>(`document.activeElement?.id ?? ""`)).toBe("code");
    const back = await popup.back();
    expect(back).toMatchObject({ layout: "blocked", retry: true, useOtherCode: true });

    // A new code carries the new address: Memora "restarted" on another port (a second gateway front).
    await popup.useAnotherCode();
    await rig.desktop.open();
    const fresh = await rig.desktop.pair();
    const paired = await popup.connectWithCode(fresh.code);
    expect(paired.layout).toBe("connected");
    expect(paired.chip?.text).toBe(popup.words("statePairedPort", String(rig.desktop.port)));

    // Disconnecting from there: the same inline question, and nothing is forgotten before it is answered.
    await rig.desktop.closeListener();
    await rig.browser.closePopups();
    const { popup: again } = await rig.popup();
    await again.askDisconnect();
    expect((await rig.stored()).hasToken).toBe(true);
    const gone = await again.disconnect();
    expect(gone.layout).toBe("pairing");
    expect((await rig.stored()).local).toEqual([]);
  });

  test("something that is not Memora answering on the stored port is looked at like a silent port: a Memora elsewhere in the range is named", async () => {
    await rig.open("/article");
    await rig.pair();
    await rig.browser.closePopups();
    await rig.desktop.closeListener();
    const free = await freeRangePorts();
    if (free.length === 0)
      throw new Error("Ports 47831-47840 are all in use on this Mac: free one for this spec.");
    // A process that answers 404 on the stored port, and a gateway-like answer elsewhere in the range.
    const squatter = await listenOn(rig.desktop.port, false);
    listeners.push(squatter);
    const other = await listenOn(free[0] as number, true);
    listeners.push(other);

    const { popup, view } = await rig.popup();
    expect(view.layout).toBe("pairing");
    expect(view.chip?.text).toBe(popup.words("stateOtherPort", String(other.port)));
    // Nobody got a token from this.
    await rig.quiet();
    await expectNothingSecretReached([squatter, other]);
  });

  test("a squatter that answers /health as ready on the STORED port gets no token from the popup, 'Tentar de novo' or the re-probes (a capture click WOULD send it the pairing token in its handshake: the known gap, left for a later contract change)", async () => {
    await rig.open("/article");
    await rig.pair();
    await rig.browser.closePopups();
    await rig.desktop.closeListener();
    const { popup, view } = await rig.popup();
    expect(view.layout).toBe("blocked");
    // Now something else takes the stored port and says "ready".
    const squatter = await listenOn(rig.desktop.port, true);
    listeners.push(squatter);
    const retried = await popup.retryCheck();
    expect(retried.layout).toBe("connected");
    // The popup cannot tell it from Memora, so it says what it can (the saved pairing). Wait through
    // more than one re-probe interval: nothing else is sent.
    await rig.quiet(7_000);
    expect(squatter.requests.length).toBeGreaterThan(0);
    await expectNothingSecretReached([squatter]);
    // NOT done here, on purpose: pressing "Capturar página" would make the client's handshake carry the
    // pairing token to whatever listens on that port. That gap is recorded for a later contract change.
  });

  test("'Tentar de novo' checks again at once", async () => {
    await rig.open("/article");
    await rig.pair();
    await rig.browser.closePopups();
    await rig.desktop.closeListener();
    const { popup } = await rig.popup();
    await rig.desktop.open();
    const view = await popup.retryCheck();
    expect(view.layout).toBe("connected");
    expect(view.chip).toMatchObject({ tone: "ok" });
  });

  test("an internal error of the desktop is told as a capture that could not be completed", async () => {
    await rig.open("/article");
    const { popup } = await rig.pair();
    rig.desktop.script.fail = "boom";
    const view = await popup.capturePage();

    expect(view.alert).toBe(popup.words("errorFailed"));
    await rig.quiet();
    expect(captures()[0]?.status).toBe(500);
    // Nothing the desktop said leaks into the popup.
    expect(await popup.evaluate<string>(`document.body.innerText`)).not.toContain("boom");
  });

  test("a page the desktop finds no text in is told as having no text to save", async () => {
    await rig.open("/article");
    const { popup } = await rig.pair();
    rig.desktop.script.fail = "errors.conversion.emptyResult";
    const view = await popup.capturePage();

    expect(view.alert).toBe(popup.words("errorNoText"));
    await rig.quiet();
    expect(captures()[0]?.status).toBe(422);
  });
});
