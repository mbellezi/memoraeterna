import { expect, test } from "@playwright/test";

import { freeRangePorts, listenOn, type Listener } from "./support/desktop.ts";
import { Rig } from "./support/rig.ts";

// What the popup says when the desktop cannot, will not or does not answer, and what the extension
// is allowed to send while that is so. The desktop is the real gateway; a failure it cannot produce
// by itself with this client is marked as played by the proxy.
test.describe.serial("failures", () => {
  let rig: Rig;
  const listeners: Listener[] = [];

  test.beforeAll(async () => {
    rig = await Rig.start("failures", {
      desktop: { bodyMaxBytes: 64 * 1024, authFailureLimit: 2 }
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

  test("a desktop that is not open: the popup says so, and no token goes to any other port", async () => {
    const free = await freeRangePorts();
    test.skip(free.length < 2, "ports 47831-47840 are in use on this Mac");
    // Another process of the range: it answers nothing the extension would take for a Memora.
    const stranger = await listenOn(free[0] as number, false);
    listeners.push(stranger);

    await rig.open("/article");
    const { pairing } = await rig.pair();
    await rig.browser.closePopups();
    await rig.desktop.closeListener();
    rig.desktop.log.length = 0;

    const { popup, view } = await rig.popup();
    expect(view.chip).toEqual({ text: popup.words("stateMemoraClosed"), tone: "warn" });
    const failed = await popup.capturePage();

    expect(failed.alert).toBe(popup.words("errorDesktopClosed"));
    expect(failed.alert).toContain("could not reach Memora");
    expect(failed.chip).toEqual({ text: popup.words("stateMemoraClosed"), tone: "warn" });
    // The closed desktop received nothing; the other port received only token-less health checks.
    expect(rig.desktop.log).toEqual([]);
    expect(stranger.requests.length).toBeGreaterThan(0);
    for (const request of stranger.requests) {
      expect(request.method).toBe("GET");
      expect(request.path).toBe("/health");
      expect(request.authorization).toBeUndefined();
    }
    expect(JSON.stringify(stranger.requests)).not.toContain(pairing.token);
  });

  test("a Memora on another port of the range is named, and still gets no token", async () => {
    const free = await freeRangePorts();
    test.skip(free.length < 2, "ports 47831-47840 are in use on this Mac");
    const other = await listenOn(free[0] as number, true);
    listeners.push(other);

    await rig.open("/article");
    await rig.pair();
    await rig.browser.closePopups();
    await rig.desktop.closeListener();

    const { popup, view } = await rig.popup();
    expect(view.chip).toEqual({
      text: popup.words("stateOtherPort", String(other.port)),
      tone: "warn"
    });
    const failed = await popup.capturePage();

    expect(failed.alert).toBe(popup.words("errorOtherPort", String(other.port)));
    expect(failed.pairing).toBe(true);
    for (const request of other.requests) {
      expect(request.method).toBe("GET");
      expect(request.path).toBe("/health");
      expect(request.authorization).toBeUndefined();
    }
  });

  test("a revoked pairing is told as rejected, and the chip stops saying Connected", async () => {
    await rig.open("/article");
    const { pairing, popup } = await rig.pair();
    const first = await popup.capturePage();
    expect(first.chip?.tone).toBe("ok");
    expect(first.status).toBe(popup.words("resultStored"));

    expect(await rig.desktop.revoke(pairing.clientId)).toBe(true);
    const failed = await popup.capturePage();

    expect(failed.alert).toBe(popup.words("errorTokenRejected"));
    expect(failed.status).toBe("");
    expect(failed.chip?.tone).not.toBe("ok");
    expect(failed.chip?.text).not.toBe(popup.words("stateConnectedPort", String(rig.desktop.port)));
    expect(failed.chip?.text).not.toBe(popup.words("stateConnected"));
    // The person is asked for a new code.
    expect(failed.pairing).toBe(true);
    // The gateway really answered 401 (the session) and 401 (the pairing token, retried once).
    const answers = rig.desktop.log
      .slice(-2)
      .map((entry) => `${entry.method} ${entry.path} ${entry.status}`);
    expect(answers).toEqual(["POST /v1/capture/web-page 401", "POST /v1/handshake 401"]);
  });

  test("too many refused attempts are told as 'wait a little'", async () => {
    await rig.open("/article");
    const { pairing, popup } = await rig.pair();
    await rig.desktop.revoke(pairing.clientId);
    // The gateway pauses a client id's failing handshakes after two failures (configured for this spec).
    await popup.capturePage();
    await popup.capturePage();
    const view = await popup.capturePage();

    expect(view.alert).toBe(popup.words("errorRateLimited"));
    expect(rig.desktop.log.at(-1)?.status).toBe(429);
  });

  test("a page larger than the desktop reads is told as too large (the gateway answered 413)", async () => {
    await rig.open("/large");
    const { popup } = await rig.pair();
    const view = await popup.capturePage();

    expect(view.alert).toBe(popup.words("errorTooLarge"));
    const [request] = captures();
    expect(request?.status).toBe(413);
    expect(request?.answer).toMatchObject({ code: "payload_too_large" });
    expect(rig.desktop.stored).toEqual([]);
  });

  test("a desktop on an incompatible contract version is told as such (answer played by the proxy)", async () => {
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
    expect(view.pairing).toBe(true);
  });

  test("an internal error of the desktop is told as a capture that could not be completed", async () => {
    await rig.open("/article");
    const { popup } = await rig.pair();
    rig.desktop.script.fail = "boom";
    const view = await popup.capturePage();

    expect(view.alert).toBe(popup.words("errorFailed"));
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
    expect(captures()[0]?.status).toBe(422);
  });
});
