import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "@playwright/test";

import { Rig } from "./support/rig.ts";
import { chromeBuild, extensionDist } from "./support/run.ts";

// The BUILT extension, as Chrome loaded it: its manifest read in the service worker, not from the source.
test.describe("the loaded extension", () => {
  let rig: Rig;

  test.beforeAll(async () => {
    rig = await Rig.start("manifest");
  });
  test.afterAll(async () => {
    await rig?.stop();
  });

  test("Chrome loads it headless, in the cached Chrome for Testing", async () => {
    const info = await rig.browser.inWorker<{
      id: string;
      name: string;
      version: string;
      language: string;
    }>(
      `({ id: chrome.runtime.id, name: chrome.runtime.getManifest().name, version: chrome.runtime.getManifest().version, language: chrome.i18n.getUILanguage() })`
    );
    expect(info.id).toBe(rig.browser.extensionId);
    expect(info.id).toMatch(/^[a-p]{32}$/);
    // `__MSG_extensionName__` was resolved from the catalog of the browser's language.
    expect(info.name).toBe("Memora Eterna Capture");
    expect(info.language).toBe("en-US");
    const browserVersion = rig.browser.context.browser()?.version() ?? "";
    // The manifest's own floor: the build in the cache must be one the extension claims to support.
    const floor = Number(
      (
        await rig.browser.inWorker<{ minimum_chrome_version: string }>(
          `chrome.runtime.getManifest()`
        )
      ).minimum_chrome_version
    );
    expect(Number(browserVersion.split(".")[0])).toBeGreaterThanOrEqual(floor);
    const build = chromeBuild();
    test.info().annotations.push({
      type: "browser",
      description: `Chrome for Testing ${browserVersion}, --headless=new, ${build.executable}${build.substituted ? ` (Playwright asks for ${build.wanted}; that build is not cached, the newest cached one runs)` : ""}`
    });
  });

  test("nothing but loopback is reachable: a name does not resolve and any other address goes to a dead proxy", async () => {
    // The resolver rules block NAMES, not IP literals; the dead proxy the browser is started with does the rest.
    // Loopback itself still works (the fixtures and the gateway are there).
    const loopback = await rig.browser.context.newPage();
    await loopback.goto(rig.fixtures.url("/plain"));
    expect(await loopback.title()).toBe("A plain page");
    await loopback.close();
    // The tab that meets the errors is left to the browser's own close at the end of the spec file:
    // closing a tab that ended on a proxy error page does not return in this Chrome.
    const page = await rig.browser.context.newPage();
    for (const address of ["http://example.com/", "http://93.184.216.34/"]) {
      const outcome = await page
        .goto(address, { timeout: 15_000 })
        .then(() => "loaded")
        .catch((error: Error) => /net::(\w+)/.exec(error.message)?.[1] ?? error.message);
      expect(outcome, address).toMatch(/^ERR_/);
    }
  });

  test("the permissions Chrome holds are exactly the decided set", async () => {
    const manifest = await rig.browser.inWorker<Record<string, unknown>>(
      `chrome.runtime.getManifest()`
    );
    expect([...(manifest.permissions as string[])].sort()).toEqual([
      "activeTab",
      "contextMenus",
      "scripting",
      "storage"
    ]);
    expect(manifest.host_permissions).toEqual(["http://127.0.0.1/*"]);
    expect(manifest.manifest_version).toBe(3);
    expect(manifest.incognito).toBe("not_allowed");
    for (const forbidden of [
      "content_scripts",
      "optional_permissions",
      "optional_host_permissions",
      "externally_connectable",
      "web_accessible_resources",
      "permissions_policy"
    ])
      expect(manifest, forbidden).not.toHaveProperty(forbidden);
    expect(JSON.stringify(manifest)).not.toMatch(/<all_urls>|\*:\/\/\*|https?:\/\/\*/);

    // What the browser actually granted, which is what counts.
    const granted = await rig.browser.inWorker<{ permissions: string[]; origins: string[] }>(
      `chrome.permissions.getAll()`
    );
    expect([...granted.permissions].sort()).toEqual([
      "activeTab",
      "contextMenus",
      "scripting",
      "storage"
    ]);
    expect(granted.origins).toEqual(["http://127.0.0.1/*"]);
    expect(granted.permissions).not.toContain("tabs");
  });

  test("it is the manifest that is on disk in dist/ (the folder is the build)", async () => {
    const onDisk = JSON.parse(readFileSync(join(extensionDist, "manifest.json"), "utf8")) as Record<
      string,
      unknown
    >;
    const loaded = await rig.browser.inWorker<Record<string, unknown>>(
      `chrome.runtime.getManifest()`
    );
    // Chrome resolves the `__MSG_*__` texts into the browser's language; everything else is the file.
    type Text = { description?: string };
    type Manifest = Record<string, unknown> & {
      name?: string;
      description?: string;
      action: { default_title?: string };
      commands: Record<string, Text>;
    };
    const untranslated = (manifest: Record<string, unknown>) => {
      const copy = structuredClone(manifest) as Manifest;
      delete copy.name;
      delete copy.description;
      delete copy.action.default_title;
      for (const command of Object.values(copy.commands)) delete command.description;
      return copy;
    };
    expect(untranslated(loaded)).toMatchObject(untranslated(onDisk));
    expect(onDisk.name).toBe("__MSG_extensionName__");
  });

  test("the toolbar action, the shortcut and the service worker are the ones the manifest names", async () => {
    const manifest = await rig.browser.inWorker<{
      action: { default_popup: string };
      background: { service_worker: string; type: string };
    }>(`chrome.runtime.getManifest()`);
    expect(manifest.action.default_popup).toBe("popup.html");
    expect(manifest.background).toEqual({ service_worker: "assets/background.js", type: "module" });
    const commands =
      await rig.browser.inWorker<Array<{ name: string; shortcut: string }>>(
        `chrome.commands.getAll()`
      );
    expect(commands.find((command) => command.name === "capture-page")?.shortcut).toMatch(
      /^(Alt\+Shift\+M|⌥⇧M)$/
    );
  });
});
