import { randomUUID } from "node:crypto";

import { expect, test } from "@playwright/test";

import type { Locale } from "./support/browser.ts";
import { freeRangePorts, listenOn } from "./support/desktop.ts";
import { selectContents } from "./support/fixtures.ts";
import type { Popup } from "./support/popup.ts";
import { Rig } from "./support/rig.ts";
import { Shots, themes } from "./support/shots.ts";

// The popup photographed in every state, in dark and light, in pt-BR and en, for the design review.
// Every state is reached through the product's own messages against the real gateway; a state that
// the gateway cannot produce with this client is PLAYED (by the recording proxy, by the browser's
// storage, by a listener that closes) and `index.json` says so for that state (`played`). The DOM is
// read, never written. Both locales run at the same time (two browsers), one after the other where
// they would disturb each other (the ports of the gateway's range).
//
//   MEMORA_EXTENSION_LOCALES=pt-BR    limits the run to one locale while a state is being worked on;
//   MEMORA_EXTENSION_SKIP_TIMEOUT=1   leaves out the 120 s state.
// A run narrowed either way writes `<dir>-partial`, never the main folder.

/** The states every locale and theme must hold, exactly (not derived from what was shot). */
export const expectedStates = [
  // The pairing layout
  "unpaired",
  "focus-code-field",
  "focus-connect-button",
  "unpaired-advanced",
  "error-invalid-code",
  "error-wrong-client",
  "error-endpoint-refused",
  "unpaired-code-shown",
  "connecting",
  "error-rate-limited",
  "error-not-paired",
  "error-token-rejected",
  "other-port",
  "error-other-port",
  // The everyday layout
  "ready-connected",
  "focus-capture-page",
  "learn-more-open",
  "disconnect-confirm",
  "working",
  "working-slow",
  "done-link",
  "duplicate",
  "done-notice-stored-only",
  "done-notice-no-transcript",
  "done-notice-metadata-unavailable",
  "done-notice-two",
  "ready-responding",
  "error-no-selection",
  "error-selection-unreadable",
  "error-cannot-capture-page",
  "error-page-unreadable",
  "error-too-large",
  "error-failed",
  "error-no-text",
  "error-timeout",
  // The "cannot work now" layout
  "memora-not-open",
  "error-desktop-closed",
  "no-answer",
  "error-incompatible"
] as const;
const timeoutState = "error-timeout";

/** How each state that is not reached by the product alone is played. */
const played: Record<string, string> = {
  "error-rate-limited":
    "configured: this rig's gateway pauses a client id after 2 failed handshakes (the product's default is 10)",
  "error-too-large":
    "configured: this rig's gateway reads at most 64 KiB of request (the product's default is 10 MiB)",
  "error-not-paired": "the saved pairing is cleared in the service worker while the popup is open",
  "ready-responding":
    "the recording proxy answers the opening handshake 429 (the real gateway pauses failing tokens, never a valid one)",
  "no-answer": "the recording proxy answers /health 503",
  "error-incompatible":
    "the recording proxy answers the capture 409 incompatible_contract (this gateway is of the same major version)",
  "memora-not-open": "the recording proxy's listener is closed",
  "error-desktop-closed": "the recording proxy's listener is closed under an open popup",
  "other-port":
    "the proxy's listener is closed and a stranger answers /health as a gateway on another free port of the range",
  "error-other-port":
    "the proxy's listener is closed under an open popup and a stranger answers /health on another free port of the range"
};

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

const allLocales: Locale[] = ["pt-BR", "en"];
const requested = (process.env.MEMORA_EXTENSION_LOCALES ?? allLocales.join(",")).split(
  ","
) as Locale[];
const skipTimeout = process.env.MEMORA_EXTENSION_SKIP_TIMEOUT === "1";
const partial = skipTimeout || allLocales.some((locale) => !requested.includes(locale));
const wantedStates = expectedStates.filter((state) => !(skipTimeout && state === timeoutState));

test("the popup in every state, dark and light, in pt-BR and en", async () => {
  test.setTimeout(10 * 60_000);
  const shots = new Shots({ partial });
  // Every locale runs to its end (and closes its browsers) before a failure of one is raised.
  const results = await Promise.allSettled(requested.map((locale) => shootLocale(locale, shots)));
  const failed = results.find((result) => result.status === "rejected");
  if (failed) throw (failed as PromiseRejectedResult).reason;
  await shots.finish();

  // Every locale and theme holds exactly the expected states, once each, and none is taller than Chrome allows.
  for (const locale of requested)
    for (const theme of themes) {
      const names = shots.all
        .filter((shot) => shot.locale === locale && shot.theme === theme)
        .map((shot) => shot.state);
      expect([...names].sort(), `${locale}-${theme}`).toEqual([...wantedStates].sort());
    }
  for (const shot of shots.all) {
    expect(
      shot.contentHeight,
      `${shot.locale}-${shot.theme}/${shot.state} is ${shot.contentHeight}px: Chrome shows a popup at most 600 px tall`
    ).toBeLessThanOrEqual(600);
    expect(shot.width, `${shot.state}: width`).toBe(340);
  }
  test.info().annotations.push({
    type: "shots",
    description: `${wantedStates.length} states x ${themes.length} themes x ${requested.length} locales in ${shots.dir}${partial ? " (a narrowed run: written next to the main folder)" : ""}`
  });
});

async function shootLocale(locale: Locale, shots: Shots): Promise<void> {
  // Started inside the try: whatever is up when a start fails is stopped.
  let rig: Rig | null = null;
  let hungRig: Rig | null = null;
  try {
    rig = await Rig.start(`shots-${locale}`, {
      locale,
      // Lowered from the product's defaults (10 MiB, 10 failed handshakes) to reach two states for real.
      desktop: { bodyMaxBytes: 64 * 1024, authFailureLimit: 2 }
    });
    // The 120 s "no answer in time" state needs a capture the desktop never answers, and a popup that
    // stays open for those 120 s (a browser shows one popup at a time): a second browser with its own
    // desktop holds it while the first one shoots the other states.
    hungRig = await Rig.start(`shots-${locale}-timeout`, { locale });
    const live = rig;
    const hungPopup = skipTimeout ? null : await startHungCapture(hungRig);

    const snap = async (popup: Popup, state: string) => {
      if (process.env.MEMORA_EXTENSION_VERBOSE) console.log(`[${locale}] ${state}`);
      for (const theme of themes) {
        await popup.colorScheme(theme);
        await sleep(120);
        const shot = await popup.screenshot(2);
        shots.write(locale, theme, state, shot, await popup.view(), played[state]);
      }
      await popup.colorScheme("dark");
    };
    const fresh = async (path: string | null = "/article") => {
      await live.reset();
      if (path) await live.open(path);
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
    const failureAfterConnect = async (popup: Popup, text: string, state: string) => {
      const view = await popup.connectWithCode(text);
      expect(view.alert, state).not.toBe("");
      await snap(popup, state);
    };
    const toggleAdvanced = (popup: Popup) => popup.click("#advanced > summary");

    // --- The pairing layout ---------------------------------------------------------------------
    await fresh("/plain");
    let { popup } = await live.popup();
    await snap(popup, "unpaired");
    await tabTo(popup, "code");
    await snap(popup, "focus-code-field");
    await tabTo(popup, "connect");
    await snap(popup, "focus-connect-button");
    await toggleAdvanced(popup);
    await snap(popup, "unpaired-advanced");
    await toggleAdvanced(popup); // closed again: a bad code must not open it

    await failureAfterConnect(popup, "this is not a connection code", "error-invalid-code");
    expect((await popup.view()).advancedOpen, "a bad code must not open Avançado").toBe(false);
    const obsidian = await live.desktop.pair("obsidian-plugin");
    await failureAfterConnect(popup, obsidian.code, "error-wrong-client");
    await toggleAdvanced(popup);
    await popup.fill("#gatewayBaseUrl", "http://example.com:47831");
    await popup.fill("#clientId", randomUUID());
    await popup.fill("#pairingToken", "a-token-that-will-never-leave-this-popup-0123456789");
    await popup.click("#save");
    await popup.waitFor((view) => view.alert !== "");
    expect((await popup.view()).alertPlace).toBe("slotAddress");
    await snap(popup, "error-endpoint-refused");

    // --- Pairing, connected ---------------------------------------------------------------------
    await fresh("/article");
    ({ popup } = await live.popup());
    const pairing = await live.desktop.pair();
    await popup.fill("#code", pairing.code);
    await popup.click("#toggleCode");
    await snap(popup, "unpaired-code-shown");
    await popup.click("#toggleCode");
    live.desktop.slow.push({ path: "/v1/handshake", ms: 20_000 });
    await popup.click("#connect");
    await popup.waitFor((view) => view.busy);
    await snap(popup, "connecting");
    live.desktop.releaseHolds();
    live.desktop.slow.length = 0;
    await popup.waitFor((view) => !view.busy);
    expect((await popup.view()).chip).toEqual({
      text: popup.words("stateConnectedPort", String(live.desktop.port)),
      tone: "ok",
      glyph: "check"
    });
    await snap(popup, "ready-connected");
    await popup.press("Tab", { shift: true });
    await tabTo(popup, "capturePage");
    await snap(popup, "focus-capture-page");
    await popup.click("#learnMore > summary");
    await snap(popup, "learn-more-open");
    await popup.click("#learnMore > summary");
    await popup.askDisconnect();
    await snap(popup, "disconnect-confirm");
    await popup.cancelDisconnect();

    // --- A capture: working, slow, done, duplicate -----------------------------------------------
    live.desktop.script.delayMs = 11_000;
    await popup.click("#capturePage");
    await popup.waitFor((view) => view.busy);
    await snap(popup, "working");
    await popup.waitFor((view) => view.status === popup.words("statusSlow"), 30_000);
    await snap(popup, "working-slow");
    live.desktop.releaseHolds();
    live.desktop.script.delayMs = 0;
    await popup.waitFor((view) => !view.busy, 30_000);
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
      await live.open(`/article?n=${index}`);
      ({ popup } = await live.popup());
      live.desktop.script.notices = list;
      await popup.capturePage();
      await snap(popup, state);
    }
    live.desktop.script.notices = [];

    // --- Memora answers, the session is not confirmed ----------------------------------------------
    // The opening handshake is refused with a throttle answer (a valid token is never throttled by the
    // real gateway): the popup makes no claim, "Memora responde na porta N", and the buttons stay usable.
    live.desktop.overrides.push({
      path: "/v1/handshake",
      status: 429,
      body: {
        code: "rate_limited",
        messageKey: "integrations.errors.rateLimited",
        retryable: true
      },
      once: true
    });
    ({ popup } = await live.popup());
    expect((await popup.view()).chip).toEqual({
      text: popup.words("stateResponding", String(live.desktop.port)),
      tone: "muted",
      glyph: "dot"
    });
    await snap(popup, "ready-responding");

    // No answer: /health answers "not ready".
    live.desktop.overrides.push({
      path: "/health",
      status: 503,
      body: { status: "starting" },
      once: false
    });
    ({ popup } = await live.popup());
    expect((await popup.view()).chip).toEqual({
      text: popup.words("stateNoAnswer"),
      tone: "warn",
      glyph: "warning"
    });
    await snap(popup, "no-answer");
    live.desktop.overrides.length = 0;

    // Ports of the gateway's range are shared by every browser on this Mac and by the other locale's
    // run: nothing may listen on them while "Memora is not open" is shot, and one may while "other port" is.
    await rangeLock.run(async () => {
      // A popup that is open when the desktop closes: a capture fails with "closed".
      ({ popup } = await live.popup());
      await live.desktop.closeListener();
      await failureAfterCapture(popup, "page", "error-desktop-closed");
      // The popup reopened on a closed desktop.
      ({ popup } = await live.popup());
      expect((await popup.view()).chip).toEqual({
        text: popup.words("stateMemoraClosed"),
        tone: "warn",
        glyph: "warning"
      });
      await snap(popup, "memora-not-open");
      await live.desktop.open();

      const free = await freeRangePorts();
      if (free.length === 0)
        throw new Error(
          "Ports 47831-47840 are all in use on this Mac: free one for the 'other port' states."
        );
      const other = await listenOn(free[0] as number, true);
      try {
        ({ popup } = await live.popup());
        await live.desktop.closeListener();
        await failureAfterCapture(popup, "page", "error-other-port");
        ({ popup } = await live.popup());
        expect((await popup.view()).chip?.text).toBe(
          popup.words("stateOtherPort", String(other.port))
        );
        await snap(popup, "other-port");
      } finally {
        await other.stop();
        await live.desktop.open();
      }
    });

    // --- Pairing refused after it was good ---------------------------------------------------------
    await fresh("/article");
    popup = (await live.pair()).popup;
    await live.browser.inWorker(`chrome.storage.local.clear().then(() => true)`);
    await failureAfterCapture(popup, "page", "error-not-paired");

    await fresh("/article");
    const paired = await live.pair();
    popup = paired.popup;
    await live.desktop.revoke(paired.pairing.clientId);
    await failureAfterCapture(popup, "page", "error-token-rejected");

    // The pairing form again and again with a code the desktop revoked: the throttle (this rig lowered it to 2).
    await fresh("/article");
    const revoked = await live.desktop.pair();
    await live.desktop.revoke(revoked.clientId);
    ({ popup } = await live.popup());
    await popup.connectWithCode(revoked.code);
    await popup.connectWithCode(revoked.code);
    await failureAfterConnect(popup, revoked.code, "error-rate-limited");

    // --- Failures of a capture ----------------------------------------------------------------------
    await fresh("/article");
    ({ popup } = await live.pair());
    await failureAfterCapture(popup, "selection", "error-no-selection");

    const framed = await live.open("/xframe");
    await selectContents(
      framed.frames().find((frame) => frame !== framed.mainFrame())!,
      "#inner"
    );
    ({ popup } = await live.popup());
    await failureAfterCapture(popup, "selection", "error-selection-unreadable");

    await live.openAddress("chrome://version");
    ({ popup } = await live.popup());
    await failureAfterCapture(popup, "page", "error-cannot-capture-page");

    await live.open("/svg");
    ({ popup } = await live.popup());
    await failureAfterCapture(popup, "page", "error-page-unreadable");

    await live.open("/large");
    ({ popup } = await live.popup());
    await failureAfterCapture(popup, "page", "error-too-large");

    await live.open("/article?x=1");
    ({ popup } = await live.popup());
    live.desktop.script.fail = "boom";
    await failureAfterCapture(popup, "page", "error-failed");
    live.desktop.script.fail = "errors.conversion.emptyResult";
    await failureAfterCapture(popup, "page", "error-no-text");
    live.desktop.script.fail = null;

    // --- The desktop is of another version ---------------------------------------------------------
    ({ popup } = await live.popup());
    live.desktop.overrides.push({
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

    // --- No answer in time (the capture that began in the other window) --------------------------------
    if (hungPopup) {
      const waiting = await hungPopup.waitFor((view) => view.alert !== "", 170_000);
      expect(waiting.alert).toBe(hungPopup.words("errorTimeout"));
      await snap(hungPopup, timeoutState);
    }
  } finally {
    hungRig?.desktop.releaseHolds();
    await Promise.all([rig?.stop(), hungRig?.stop()]);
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
