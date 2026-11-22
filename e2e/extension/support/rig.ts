import type { Page } from "@playwright/test";

import {
  copyDistWithHost,
  launchExtension,
  type ExtensionBrowser,
  type Locale
} from "./browser.ts";
import {
  startDesktop,
  type Desktop,
  type DesktopOptions,
  type ExtensionPairing
} from "./desktop.ts";
import { Fixtures } from "./fixtures.ts";
import type { Popup, PopupView } from "./popup.ts";
import { extensionRun } from "./run.ts";

export interface RigOptions {
  locale?: Locale;
  desktop?: DesktopOptions;
  /** A host name that resolves to the loopback fixtures and that the loaded extension may script. */
  youtubeHost?: boolean;
  scale?: number;
}

/**
 * One spec's world: a fresh browser profile with the built extension, a real gateway behind a
 * recording proxy, the fixture pages. Closed in `afterAll` (a Chromium is never left behind).
 */
export class Rig {
  private readonly pages: Page[] = [];

  private constructor(
    public readonly browser: ExtensionBrowser,
    public readonly desktop: Desktop,
    public readonly fixtures: Fixtures,
    public readonly locale: Locale
  ) {}

  public static async start(name: string, options: RigOptions = {}): Promise<Rig> {
    const run = extensionRun();
    const locale = options.locale ?? "en";
    const desktop = await startDesktop(options.desktop);
    const fixtures = new Fixtures();
    await fixtures.start();
    try {
      const youtube = options.youtubeHost === true;
      const browser = await launchExtension({
        runDir: run.dir,
        name,
        locale,
        ...(options.scale ? { scale: options.scale } : {}),
        ...(youtube
          ? {
              dist: copyDistWithHost(run.dir, name, "http://www.youtube.com/*"),
              loopbackHosts: ["www.youtube.com"]
            }
          : {})
      });
      return new Rig(browser, desktop, fixtures, locale);
    } catch (error) {
      await desktop.stop();
      await fixtures.stop();
      throw error;
    }
  }

  /** Opens a fixture page in a tab and makes it the active one. */
  public async open(path: string, host?: string): Promise<Page> {
    const page = await this.browser.context.newPage();
    this.pages.push(page);
    await page.goto(this.fixtures.url(path, host));
    await this.browser.focus(page);
    return page;
  }

  /** Opens an address that is not a fixture (`chrome://version`) and makes it the active tab. */
  public async openAddress(address: string): Promise<Page> {
    const page = await this.browser.context.newPage();
    this.pages.push(page);
    await page.goto(address);
    await this.browser.focus(page);
    return page;
  }

  /** The popup as the person opens it, settled. */
  public async popup(
    options: { windowId?: number } = {}
  ): Promise<{ popup: Popup; view: PopupView }> {
    // Playwright opens every page in a window of its own: the popup belongs to the one in front.
    const popup = await this.browser.openPopup(options);
    return { popup, view: await popup.settled() };
  }

  /** A fresh pairing, pasted into a popup and connected; the popup is left open and settled. */
  public async pair(kind: "chrome-extension" | "obsidian-plugin" = "chrome-extension"): Promise<{
    pairing: ExtensionPairing;
    popup: Popup;
  }> {
    const pairing = await this.desktop.pair(kind);
    const { popup } = await this.popup();
    await popup.connectWithCode(pairing.code);
    return { pairing, popup };
  }

  /** What the browser keeps of the pairing and the session (the token itself never leaves this check). */
  public async stored(): Promise<{
    local: string[];
    session: string[];
    hasToken: boolean;
    endpoint: unknown;
  }> {
    return this.browser.inWorker(`(async () => {
      const local = await chrome.storage.local.get(null);
      const session = await chrome.storage.session.get(null);
      return { local: Object.keys(local), session: Object.keys(session), hasToken: typeof local.pairingToken === "string" && local.pairingToken.length > 0, endpoint: local.gatewayBaseUrl ?? null };
    })()`);
  }

  /** Back to a browser that was never paired, with a quiet desktop and only the pages the spec opens next. */
  public async reset(): Promise<void> {
    await this.browser.closePopups();
    for (const page of this.pages.splice(0)) await page.close().catch(() => undefined);
    await this.browser.inWorker(
      `Promise.all([chrome.storage.local.clear(), chrome.storage.session.clear()]).then(() => true)`
    );
    this.desktop.releaseHolds();
    this.desktop.reset();
    await this.desktop.open();
  }

  public async stop(): Promise<void> {
    await this.browser.close().catch(() => undefined);
    await this.desktop.stop().catch(() => undefined);
    await this.fixtures.stop().catch(() => undefined);
  }
}
