// `npm run extension:e2e` (CHX-3): the BUILT Chrome extension (`apps/chrome-extension/dist`) loaded in
// the cached Chrome for Testing, headless, against the real `IntegrationGateway`; it also shoots the
// popup in every state. It is NOT part of `npm run journeys`: the journeys' config matches
// `**/*.spec.ts` under `e2e/`, so these files end in `.proof.ts` and never match it, and this config
// matches nothing else. One worker, one fresh browser profile per spec, never retried.
//
// Entry points: `npm run extension:e2e` and a direct `npx playwright test -c e2e/extension/...`
// are the same run: `global-setup.ts` checks the machine lock FIRST, then builds the extension, so a
// stale `dist/` is never what is proven; every spec file checks the lock again when it starts.
//
// WHAT THIS SUITE DOES NOT PROVE (stated so a green run is not read as more):
//   - the `activeTab` path: a person's click on the toolbar icon grants `activeTab` for the page, and
//     a headless run cannot make that click (`chrome.action.openPopup()` opens the popup without it).
//     Pages here are loopback pages the manifest already allows (`http://127.0.0.1/*`); the one
//     negative proof (a page on another host name is not readable without the grant) is in
//     `capture.proof.ts`;
//   - the context menu entry and the Alt+Shift+M shortcut: native browser UI that neither Playwright
//     nor the DevTools protocol can operate (`worker-capture.test.ts` covers the worker's side);
//   - a real browser restart: the "responds, not yet connected" popup is played by restoring the
//     saved pairing in storage after "Desconectar", not by closing and opening Chrome;
//   - the service worker being stopped after its idle time during a capture that lasts minutes (the
//     keep-alive is unit-tested with fake timers only);
//   - branded Google Chrome (it ignores `--load-extension`), other operating systems, other languages
//     than pt-BR and en, and the Chrome Web Store install dialog.
import { join } from "node:path";

import { defineConfig } from "@playwright/test";

import { extensionRun } from "./support/run.ts";

const run = extensionRun();

export default defineConfig({
  testDir: ".",
  testMatch: "**/*.proof.ts",
  globalSetup: "./global-setup.ts",
  workers: 1,
  retries: 0,
  fullyParallel: false,
  forbidOnly: true,
  timeout: 4 * 60_000,
  expect: { timeout: 15_000 },
  outputDir: join(run.dir, "playwright"),
  preserveOutput: "always",
  reporter: [["list"], ["json", { outputFile: join(run.dir, "report.json") }]]
});
