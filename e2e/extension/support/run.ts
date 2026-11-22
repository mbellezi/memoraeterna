import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** The checkout this file lives in. */
export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

/** The built, unpacked extension: what a person loads in `chrome://extensions`. */
export const extensionDist = join(repoRoot, "apps/chrome-extension/dist");

/** The one machine lock (a local model or a measured run holds it): the proof does not run while it exists. */
export const machineLockPath = join(commonCheckoutRoot(), ".cache/f2/LOCAL_MODEL_BUSY");

/**
 * The Chrome for Testing build Playwright already cached (no download is ever made). Branded Google
 * Chrome ignores `--load-extension`, so it is not used.
 */
export const cachedChrome = join(
  process.env.HOME ?? "",
  "Library/Caches/ms-playwright/chromium-1234/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"
);

/** The main checkout (the worktrees of this repository share its `.git`): screenshots land in its `.cache`. */
export function commonCheckoutRoot(): string {
  try {
    const common = execFileSync(
      "git",
      ["rev-parse", "--path-format=absolute", "--git-common-dir"],
      {
        cwd: repoRoot,
        encoding: "utf8"
      }
    ).trim();
    return dirname(common);
  } catch {
    return repoRoot;
  }
}

export interface ExtensionRun {
  id: string;
  /** `.cache/f6/scratch/extension/<run>/` of THIS checkout: profiles, wrappers and Playwright's output. */
  dir: string;
}

/** The run id is set once by the runner (the config) and inherited by the workers. */
export function extensionRun(): ExtensionRun {
  const id =
    process.env.MEMORA_EXTENSION_RUN ?? new Date().toISOString().replace(/[-:]/g, "").slice(0, 15);
  process.env.MEMORA_EXTENSION_RUN = id;
  const dir = join(repoRoot, ".cache/f6/scratch/extension", id);
  mkdirSync(dir, { recursive: true });
  return { id, dir };
}

/** Where the popup screenshots go (the main checkout's `.cache`, as the design review reads them). */
export function screenshotsDir(): string {
  return (
    process.env.MEMORA_EXTENSION_SHOTS_DIR ??
    join(commonCheckoutRoot(), ".cache/f6/screens/CHX-popup")
  );
}
