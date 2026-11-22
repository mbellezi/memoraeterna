// Launches the cached Chrome for Testing, headless (the new headless mode, which supports
// extensions), with the BUILT extension loaded, a fresh temporary profile, no network but loopback
// (names do not resolve and every other address goes to a dead proxy), and the browser's UI language
// set to the one the run asks for.
import { chmodSync, cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { chromium, type BrowserContext, type Page, type Worker } from "@playwright/test";

import { Cdp } from "./cdp.ts";
import { Popup } from "./popup.ts";
import { chromeBuild, extensionDist } from "./run.ts";

export type Locale = "en" | "pt-BR";

export interface LaunchOptions {
  /** A folder of this run's scratch space; the profile and the launcher script go inside. */
  runDir: string;
  /** Names the profile folder. */
  name: string;
  locale: Locale;
  /** The unpacked extension to load; the built one by default. */
  dist?: string;
  /** Host names that resolve to the loopback fixtures (a YouTube-shaped address, another host, ...). */
  loopbackHosts?: string[];
  scale?: number;
}

export class ExtensionBrowser {
  private readonly popups: Popup[] = [];

  public constructor(
    public readonly context: BrowserContext,
    public readonly cdp: Cdp,
    public readonly extensionId: string,
    public readonly locale: Locale,
    public readonly userDataDir: string
  ) {}

  public get origin(): string {
    return `chrome-extension://${this.extensionId}`;
  }

  /** The extension's service worker, started if Chrome had stopped it. */
  public async worker(): Promise<Worker> {
    const live = () =>
      this.context.serviceWorkers().find((worker) => worker.url().startsWith(this.origin));
    const existing = live();
    if (existing) return existing;
    // A page of the extension wakes the worker; the popup's first message does it for real.
    const wake = await this.context.newPage();
    try {
      await wake.goto(`${this.origin}/popup.html`);
      return live() ?? (await this.context.waitForEvent("serviceworker", { timeout: 10_000 }));
    } finally {
      await wake.close();
    }
  }

  /** Runs a script in the service worker's global scope (`chrome` is there). */
  public async inWorker<T>(expression: string): Promise<T> {
    const worker = await this.worker();
    return worker.evaluate(expression) as Promise<T>;
  }

  /** The id of the tab the browser shows in its window. */
  public async activeTabId(): Promise<number> {
    const tabs = await this.inWorker<Array<{ id: number }>>(
      `chrome.tabs.query({ active: true, lastFocusedWindow: true }).then((tabs) => tabs.map((tab) => ({ id: tab.id })))`
    );
    const first = tabs[0];
    if (!first) throw new Error("no active tab");
    return first.id;
  }

  /** Makes a page the active tab (what a popup captures). */
  public async focus(page: Page): Promise<void> {
    await page.bringToFront();
  }

  /**
   * Opens the real toolbar popup with `chrome.action.openPopup()` and attaches to it. The popup's own
   * code asks `chrome.tabs.query({ active: true, currentWindow: true })`, so it captures the tab the
   * browser shows in the window it opens in, exactly as in a person's browser. `windowId` picks the
   * window (the one in front by default).
   */
  public async openPopup(options: { windowId?: number } = {}): Promise<Popup> {
    await this.closePopups();
    await this.inWorker(
      options.windowId === undefined
        ? `chrome.action.openPopup()`
        : `chrome.action.openPopup({ windowId: ${options.windowId} })`
    );
    const url = `${this.origin}/popup.html`;
    let target: { targetId: string } | undefined;
    for (let attempt = 0; attempt < 60 && !target; attempt += 1) {
      target = (await this.cdp.targets()).find((item) => item.type === "page" && item.url === url);
      if (!target) await new Promise((resolve) => setTimeout(resolve, 100));
    }
    if (!target) throw new Error("the popup did not open");
    const popup = await Popup.attach(this.cdp, target.targetId, this.locale);
    this.popups.push(popup);
    return popup;
  }

  /** Closes every open popup. */
  public async closePopups(): Promise<void> {
    for (const popup of this.popups.splice(0)) await popup.close();
    const url = `${this.origin}/popup.html`;
    for (const item of await this.cdp.targets())
      if (item.type === "page" && item.url === url)
        await this.cdp
          .send("Target.closeTarget", { targetId: item.targetId })
          .catch(() => undefined);
  }

  public async close(): Promise<void> {
    this.cdp.close();
    await this.context.close();
  }
}

export async function launchExtension(options: LaunchOptions): Promise<ExtensionBrowser> {
  const dist = options.dist ?? extensionDist;
  const userDataDir = join(options.runDir, `profile-${options.name}`);
  mkdirSync(userDataDir, { recursive: true });
  const launcher = writeLauncher(options.runDir, options.name, options.locale);
  const hosts = (options.loopbackHosts ?? []).map((host) => `MAP ${host} 127.0.0.1`);
  const context = await chromium.launchPersistentContext(userDataDir, {
    executablePath: launcher,
    // `headless: false` stops Playwright from choosing its headless shell, which has no extension
    // support; the new headless mode is asked for below and shows no window.
    headless: false,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: [
      "--headless=new",
      `--disable-extensions-except=${dist}`,
      `--load-extension=${dist}`,
      "--remote-debugging-port=0",
      // A popup is never taller than the browser window it belongs to: give it room for the 600 px Chrome allows.
      "--window-size=1000,1000",
      "--screen-info={1600x1400}",
      // Nothing but loopback resolves: Chrome's own background traffic and a stray page cannot leave.
      `--host-resolver-rules=${[...hosts, "MAP * ~NOTFOUND", "EXCLUDE 127.0.0.1", "EXCLUDE localhost"].join(", ")}`,
      // The resolver rules block names, not IP literals: every address that is not loopback (Chrome
      // never proxies loopback unless asked to) goes to a proxy nothing listens on (port 9, discard).
      "--proxy-server=http://127.0.0.1:9",
      // ...except the fixtures' own host names (mapped above): Chrome decides on the NAME before it
      // resolves it, so a mapped name would otherwise go to the dead proxy as well.
      ...(options.loopbackHosts && options.loopbackHosts.length > 0
        ? [`--proxy-bypass-list=${options.loopbackHosts.join(";")}`]
        : [])
    ],
    viewport: { width: 1000, height: 700 },
    deviceScaleFactor: options.scale ?? 1,
    locale: options.locale
  });
  try {
    const worker =
      context.serviceWorkers()[0] ??
      (await context.waitForEvent("serviceworker", { timeout: 20_000 }));
    const extensionId = new URL(worker.url()).hostname;
    const cdp = await Cdp.connect(userDataDir);
    return new ExtensionBrowser(context, cdp, extensionId, options.locale, userDataDir);
  } catch (error) {
    await context.close();
    throw error;
  }
}

/**
 * Chrome on macOS takes its UI language (and with it `chrome.i18n`) from the operating system's
 * language list, not from `--lang`. A language list given on the command line as `-AppleLanguages (xx)`
 * overrides it for this process only, but Playwright refuses non-dash arguments, so Chrome is started
 * through this two-line launcher, which passes that pair and drops Playwright's `about:blank` (Chrome
 * allows a single loose argument in headless mode). The browser itself is unchanged.
 */
function writeLauncher(runDir: string, name: string, locale: Locale): string {
  const path = join(runDir, `chrome-${name}.sh`);
  writeFileSync(
    path,
    `#!/bin/sh
for a in "$@"; do shift; [ "$a" = "about:blank" ] || set -- "$@" "$a"; done
exec ${shellQuote(chromeBuild().executable)} -AppleLanguages ${shellQuote(`(${locale})`)} "$@"
`
  );
  chmodSync(path, 0o755);
  return path;
}

/** A value as one word for `sh`: single quotes, with each single quote written as `'\''`. */
export function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/** A copy of the built extension whose manifest also allows one more loopback host name (see `youtube.proof.ts`). */
export function copyDistWithHost(runDir: string, name: string, hostPattern: string): string {
  const target = join(runDir, `dist-${name}`);
  cpSync(extensionDist, target, { recursive: true });
  const manifestPath = join(target, "manifest.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as { host_permissions: string[] };
  manifest.host_permissions = [...manifest.host_permissions, hostPattern];
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  return target;
}
