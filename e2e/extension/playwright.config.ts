// `npm run extension:e2e` (CHX-3): the BUILT Chrome extension (`apps/chrome-extension/dist`) loaded in
// the cached Chrome for Testing, headless, against the real `IntegrationGateway`; it also shoots the
// popup in every state. It is NOT part of `npm run journeys`: the journeys' config matches
// `**/*.spec.ts` under `e2e/`, so these files end in `.proof.ts` and never match it, and this config
// matches nothing else. One worker, one fresh browser profile per spec, never retried.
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
