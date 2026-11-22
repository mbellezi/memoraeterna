import { randomUUID } from "node:crypto";

import { expect, test } from "@playwright/test";

import type { Locale } from "./support/browser.ts";
import { freeRangePorts, listenOn } from "./support/desktop.ts";
import { selectContents } from "./support/fixtures.ts";
import type { Popup } from "./support/popup.ts";
import { Rig } from "./support/rig.ts";
import { Shots, themes } from "./support/shots.ts";

// The popup photographed in every state, in dark and light, in pt-BR and en, for the design review.
// Every state is reached through the product's own messages against the real gateway (a state the
// gateway cannot produce with this client is played by the proxy, as in `failures.proof.ts`); the
// DOM is read, never written. Both locales run at the same time (two browsers), one after the other
// where they would disturb each other (the ports of the gateway's range).
//
//   MEMORA_EXTENSION_LOCALES=pt-BR   limits the run to one locale while a state is being worked on.

class Mutex {
  private tail: Promise<void> = Promise.resolve();
  public run<T>(task: () => Promise<T>): Promise<T> {
    const result = this.tail.then(task);
    this.tail = result.then(
      () => undefined,
      () => undefined
    );
    return result;
  }
}

const rangeLock = new Mutex();
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const requested = (process.env.MEMORA_EXTENSION_LOCALES ?? "pt-BR,en").split(",") as Locale[];

test("the popup in every state, dark and light, in pt-BR and en", async () => {
  test.setTimeout(8 * 60_000);
  const shots = new Shots();
  await Promise.all(requested.map((locale) => shootLocale(locale, shots)));
  await shots.finish();
  // Every locale shot every state in both themes.
  const states = new Set(shots.all.map((shot) => shot.state));
  for (const locale of requested)
    for (const theme of themes)
      expect(
        shots.all.filter((shot) => shot.locale === locale && shot.theme === theme).length,
        `${locale}-${theme}`
      ).toBe(states.size);
  test.info().annotations.push({
    type: "shots",
    description: `${states.size} states x ${themes.length} themes x ${requested.length} locales in ${shots.dir}`
  });
});

async function shootLocale(locale: Locale, shots: Shots): Promise<void> {
  const rig = await Rig.start(`shots-${locale}`, {
    locale,
    desktop: { bodyMaxBytes: 64 * 1024, authFailureLimit: 2 }
  });
  // The 120 s "no answer in time" state needs a capture the desktop never answers, and a popup that
  // stays open for those 120 s (a browser shows one popup at a time): a second browser with its own
  // desktop holds it while the first one shoots the other states.
  const hungRig = await Rig.start(`shots-${locale}-timeout`, { locale });
  try {
    // MEMORA_EXTENSION_SKIP_TIMEOUT=1 leaves out the 120 s state while the others are being worked on.
    const skipTimeout = process.env.MEMORA_EXTENSION_SKIP_TIMEOUT === "1";
    const hungPopup = skipTimeout ? null : await startHungCapture(hungRig);

    const snap = async (popup: Popup, state: string) => {
      if (process.env.MEMORA_EXTENSION_VERBOSE) console.log(`[${locale}] ${state}`);
      for (const theme of themes) {
        await popup.colorScheme(theme);
        await sleep(120);
        shots.write(locale, theme, state, await popup.screenshot(2), await popup.view());
      }
      await popup.colorScheme("dark");
    };
    const fresh = async (path: string | null = "/article") => {
      await rig.reset();
      if (path) await rig.open(path);
    };
    const tabTo = async (popup: Popup, id: string) => {
      for (let step = 0; step < 14; step += 1) {
        if ((await popup.evaluate<string>(`document.activeElement?.id ?? ""`)) === id) return;
        await popup.press("Tab");
      }
      throw new Error(`Tab never reached #${id}`);
    };
    const failureAfterCapture = async (popup: Popup, mode: "page" | "selection", state: string) => {
      const view = mode === "page" ? await popup.capturePage() : await popup.captureSelection();
      expect(view.alert, state).not.toBe("");
      await snap(popup, state);
    };

    // --- Not paired -------------------------------------------------------------------------
    await fresh("/plain");
    let { popup } = await rig.popup();
    await snap(popup, "unpaired");
    await tabTo(popup, "code");
    await snap(popup, "focus-code-field");
    await tabTo(popup, "connect");
    await snap(popup, "focus-connect-button");
    await popup.click("#advanced > summary");
    await snap(popup, "unpaired-advanced");

    await failureAfterConnect(popup, "this is not a connection code", "error-invalid-code");
    const obsidian = await rig.desktop.pair("obsidian-plugin");
    await failureAfterConnect(popup, obsidian.code, "error-wrong-client");
    await popup.fill("#gatewayBaseUrl", "http://example.com:47831");
    await popup.fill("#clientId", randomUUID());
    await popup.fill("#pairingToken", "a-token-that-will-never-leave-this-popup-0123456789");
    await popup.click("#save");
    await popup.waitFor((view) => view.alert !== "");
    await snap(popup, "error-endpoint-refused");

    // --- Pairing, connected -------------------------------------------------------------------
    await fresh("/article");
    ({ popup } = await rig.popup());
    const pairing = await rig.desktop.pair();
    await popup.fill("#code", pairing.code);
    await popup.click("#toggleCode");
    await snap(popup, "unpaired-code-shown");
    await popup.click("#toggleCode");
    rig.desktop.slow.push({ path: "/v1/handshake", ms: 20_000 });
    await popup.click("#connect");
    await popup.waitFor((view) => view.busy);
    await snap(popup, "connecting");
    rig.desktop.releaseHolds();
    rig.desktop.slow.length = 0;
    await popup.waitFor((view) => !view.busy);
    expect((await popup.view()).chip).toEqual({
      text: popup.words("stateConnectedPort", String(rig.desktop.port)),
      tone: "ok"
    });
    await snap(popup, "ready-connected");
    await popup.press("Tab", { shift: true });
    await tabTo(popup, "capturePage");
    await snap(popup, "focus-capture-page");

    // --- A capture: working, slow, done, duplicate -----------------------------------------------
    rig.desktop.script.delayMs = 11_000;
    await popup.click("#capturePage");
    await popup.waitFor((view) => view.busy);
    await snap(popup, "working");
    await popup.waitFor((view) => view.status === popup.words("statusSlow"), 12_000);
    await snap(popup, "working-slow");
    rig.desktop.releaseHolds();
    rig.desktop.script.delayMs = 0;
    await popup.waitFor((view) => !view.busy);
    await snap(popup, "done-link");
    await popup.capturePage();
    await snap(popup, "duplicate");

    // --- Notices ---------------------------------------------------------------------------------
    // The notice lines are the same whatever the route; the gateway answers them for a page here.
    const notices: Array<
      [string, Array<"stored_only" | "no_transcript" | "metadata_unavailable">]
    > = [
      ["done-notice-stored-only", ["stored_only"]],
      ["done-notice-no-transcript", ["no_transcript"]],
      ["done-notice-metadata-unavailable", ["metadata_unavailable"]],
      ["done-notice-two", ["no_transcript", "metadata_unavailable"]]
    ];
    for (const [index, [state, list]] of notices.entries()) {
      await rig.open(`/article?n=${index}`);
      ({ popup } = await rig.popup());
      rig.desktop.script.notices = list;
      await popup.capturePage();
      await snap(popup, state);
    }
    rig.desktop.script.notices = [];

    // --- The connection line -----------------------------------------------------------------------
    // A saved pairing without a session, as a restarted browser leaves it (the pairing is kept, the
    // session is not): "Disconnect" makes the worker forget its session, then the saved pairing is put back.
    const saved = await rig.browser.inWorker<Record<string, unknown>>(
      `chrome.storage.local.get(null)`
    );
    await popup.disconnect();
    await rig.browser.inWorker(
      `chrome.storage.local.set(${JSON.stringify(saved)}).then(() => true)`
    );
    ({ popup } = await rig.popup());
    expect((await popup.view()).chip).toEqual({
      text: popup.words("stateResponding", String(rig.desktop.port)),
      tone: "muted"
    });
    await snap(popup, "ready-responding");

    rig.desktop.overrides.push({
      path: "/health",
      status: 503,
      body: { status: "starting" },
      once: false
    });
    ({ popup } = await rig.popup());
    expect((await popup.view()).chip).toEqual({
      text: popup.words("stateNoAnswer"),
      tone: "muted"
    });
    await snap(popup, "no-answer");
    rig.desktop.overrides.length = 0;

    // Ports of the gateway's range are shared by every browser on this Mac and by the other locale's
    // run: nothing may listen on them while "Memora is not open" is shot, and one may while "other port" is.
    await rangeLock.run(async () => {
      await rig.desktop.closeListener();
      ({ popup } = await rig.popup());
      expect((await popup.view()).chip).toEqual({
        text: popup.words("stateMemoraClosed"),
        tone: "warn"
      });
      await snap(popup, "memora-not-open");
      await failureAfterCapture(popup, "page", "error-desktop-closed");
      const free = await freeRangePorts();
      if (free.length === 0)
        throw new Error(
          "Ports 47831-47840 are all in use on this Mac: free one for the 'other port' state."
        );
      const other = await listenOn(free[0] as number, true);
      try {
        ({ popup } = await rig.popup());
        expect((await popup.view()).chip?.text).toBe(
          popup.words("stateOtherPort", String(other.port))
        );
        await snap(popup, "other-port");
        await failureAfterCapture(popup, "page", "error-other-port");
      } finally {
        await other.stop();
        await rig.desktop.open();
      }
    });

    // --- Failures after the pairing was good ---------------------------------------------------------
    await fresh("/article");
    popup = (await rig.pair()).popup;
    await rig.browser.inWorker(`chrome.storage.local.clear().then(() => true)`);
    await failureAfterCapture(popup, "page", "error-not-paired");

    await fresh("/article");
    const paired = await rig.pair();
    popup = paired.popup;
    await rig.desktop.revoke(paired.pairing.clientId);
    await failureAfterCapture(popup, "page", "error-token-rejected");
    await popup.capturePage();
    await failureAfterCapture(popup, "page", "error-rate-limited");

    await fresh("/article");
    ({ popup } = await rig.pair());
    await failureAfterCapture(popup, "selection", "error-no-selection");

    const framed = await rig.open("/xframe");
    await selectContents(
      framed.frames().find((frame) => frame !== framed.mainFrame())!,
      "#inner"
    );
    ({ popup } = await rig.popup());
    await failureAfterCapture(popup, "selection", "error-selection-unreadable");

    await rig.openAddress("chrome://version");
    ({ popup } = await rig.popup());
    await failureAfterCapture(popup, "page", "error-cannot-capture-page");

    await rig.open("/svg");
    ({ popup } = await rig.popup());
    await failureAfterCapture(popup, "page", "error-page-unreadable");

    await rig.open("/large");
    ({ popup } = await rig.popup());
    await failureAfterCapture(popup, "page", "error-too-large");

    await rig.open("/article?x=1");
    ({ popup } = await rig.popup());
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
    await failureAfterCapture(popup, "page", "error-incompatible");

    rig.desktop.script.fail = "boom";
    await failureAfterCapture(popup, "page", "error-failed");
    rig.desktop.script.fail = "errors.conversion.emptyResult";
    await failureAfterCapture(popup, "page", "error-no-text");
    rig.desktop.script.fail = null;

    // --- No answer in time (the capture that began in the other window) --------------------------------
    if (hungPopup) {
      const waiting = await hungPopup.waitFor((view) => view.alert !== "", 170_000);
      expect(waiting.alert).toBe(hungPopup.words("errorTimeout"));
      await snap(hungPopup, "error-timeout");
    }
  } finally {
    hungRig.desktop.releaseHolds();
    await Promise.all([rig.stop(), hungRig.stop()]);
  }

  async function failureAfterConnect(popup: Popup, text: string, state: string): Promise<void> {
    const view = await popup.connectWithCode(text);
    expect(view.alert, state).not.toBe("");
    for (const theme of themes) {
      await popup.colorScheme(theme);
      await sleep(120);
      shots.write(locale, theme, state, await popup.screenshot(2), await popup.view());
    }
    await popup.colorScheme("dark");
  }
}

/** A capture the desktop never answers: the popup shows "working" for 120 s, then that no answer came. */
async function startHungCapture(rig: Rig): Promise<Popup> {
  rig.desktop.script.delayMs = 10 * 60_000;
  await rig.open("/hang");
  const { popup } = await rig.pair();
  await popup.startCapture("page");
  await popup.waitFor((view) => view.busy);
  return popup;
}
