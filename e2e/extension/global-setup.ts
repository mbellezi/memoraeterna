import { existsSync } from "node:fs";
import { join } from "node:path";

import { cachedChrome, extensionDist, machineLockPath, repoRoot } from "./support/run.ts";

/** Refuses to start (with the fix) instead of failing later in a confusing way. */
export default function globalSetup(): void {
  if (existsSync(machineLockPath))
    throw new Error(
      `The machine lock ${machineLockPath} exists: a local model or a measured run is using this Mac. Wait for it to end.`
    );
  if (!existsSync(cachedChrome))
    throw new Error(
      `Chrome for Testing is not in the Playwright cache (${cachedChrome}). This suite never downloads a browser.`
    );
  if (!existsSync(join(extensionDist, "manifest.json")))
    throw new Error(
      "apps/chrome-extension/dist is missing: run `npm run build -w @app/chrome-extension` (npm run extension:e2e does it)."
    );
  if (!existsSync(join(repoRoot, "packages/integration-contracts/dist/index.js")))
    throw new Error("The workspace packages are not built: run `npx tsc -b` once.");
}
