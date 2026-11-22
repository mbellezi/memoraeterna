import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

import { assertMachineFree, chromeBuild, extensionDist, repoRoot } from "./support/run.ts";

/**
 * Refuses to start (with the fix) instead of failing later in a confusing way, then builds the
 * extension, so every entry point (`npm run extension:e2e` and a direct `playwright test`) proves the
 * CURRENT source and never a stale `dist/`. The machine lock is checked first, before anything else,
 * the build included; each spec file checks it again (`Rig.start`).
 */
export default function globalSetup(): void {
  assertMachineFree();
  const chrome = chromeBuild();
  if (chrome.substituted)
    console.warn(
      `[extension:e2e] Playwright asks for ${chrome.wanted}, which is not cached; the newest cached Chrome for Testing runs instead: ${chrome.executable}`
    );
  if (!existsSync(join(repoRoot, "packages/integration-contracts/dist/index.js")))
    throw new Error("The workspace packages are not built: run `npx tsc -b` once.");
  // The extension's own build (it builds the contracts first); its output is what is loaded.
  execFileSync("npm", ["run", "build", "-w", "@app/chrome-extension"], {
    cwd: repoRoot,
    stdio: "inherit"
  });
  if (!existsSync(join(extensionDist, "manifest.json")))
    throw new Error("The extension's build wrote no apps/chrome-extension/dist/manifest.json.");
  // A build that took a while is a window for a lock to appear.
  assertMachineFree();
}
