import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { chromium } from "@playwright/test";

/** The checkout this file lives in. */
export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

/** The built, unpacked extension: what a person loads in `chrome://extensions`. */
export const extensionDist = join(repoRoot, "apps/chrome-extension/dist");

/** The one machine lock (a local model or a measured run holds it): the proof does not run while it exists. */
export const machineLockPath = join(commonCheckoutRoot(), ".cache/f2/LOCAL_MODEL_BUSY");

/**
 * Stops with a clear message while the machine lock exists. It is checked before anything else (before
 * the build, in `global-setup.ts`) and again at the start of every spec file (`Rig.start`), so a lock
 * that appears while the run is going stops it at the next spec file.
 */
export function assertMachineFree(): void {
  if (existsSync(machineLockPath))
    throw new Error(
      `The machine lock ${machineLockPath} exists: a local model or a measured run is using this Mac. This suite stops and starts nothing while it does; wait for it to end.`
    );
}

export interface ChromeBuild {
  executable: string;
  /** Playwright's own answer (the build its version asks for). */
  wanted: string;
  /** True when `wanted` is not cached and the newest cached build stands in for it. */
  substituted: boolean;
}

/**
 * The Chrome for Testing build to run: Playwright's own `chromium.executablePath()`. Branded Google
 * Chrome ignores `--load-extension`, so it is not used, and nothing is ever downloaded. When the cache
 * does not hold the revision this Playwright asks for, the newest `chromium-<revision>` folder of the
 * same cache stands in (said so in `substituted` and in the run's annotations); with none the run
 * stops and says that this suite never downloads a browser.
 */
export function resolveChrome(): ChromeBuild {
  const wanted = chromium.executablePath();
  if (existsSync(wanted)) return { executable: wanted, wanted, substituted: false };
  // <cache>/chromium-<revision>/chrome-mac-arm64/<app>/Contents/MacOS/<binary>
  const marker = `${sep}chromium-`;
  const at = wanted.indexOf(marker);
  const cache = at === -1 ? "" : wanted.slice(0, at);
  const rest =
    at === -1
      ? ""
      : wanted
          .slice(at + marker.length)
          .split(sep)
          .slice(1)
          .join(sep);
  const revisions =
    cache && existsSync(cache)
      ? readdirSync(cache)
          .map((name) => /^chromium-(\d+)$/.exec(name)?.[1])
          .filter((revision): revision is string => revision !== undefined)
          .sort((a, b) => Number(b) - Number(a))
      : [];
  for (const revision of revisions) {
    const candidate = join(cache, `chromium-${revision}`, rest);
    if (existsSync(candidate)) return { executable: candidate, wanted, substituted: true };
  }
  throw new Error(
    `Chrome for Testing is not in the Playwright cache (Playwright asks for ${wanted}). This suite never downloads a browser: install the build outside this suite.`
  );
}

/** Resolved once (each worker process asks again; the answer does not change). */
let chrome: ChromeBuild | null = null;
export function chromeBuild(): ChromeBuild {
  chrome ??= resolveChrome();
  return chrome;
}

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

const runIdPattern = /^[A-Za-z0-9._-]+$/;

/** The run id is set once by the runner (the config) and inherited by the workers. */
export function extensionRun(): ExtensionRun {
  const id =
    process.env.MEMORA_EXTENSION_RUN ?? new Date().toISOString().replace(/[-:]/g, "").slice(0, 15);
  if (!runIdPattern.test(id) || id === "." || id === "..")
    throw new Error(`MEMORA_EXTENSION_RUN must match ${runIdPattern} (it names a folder).`);
  process.env.MEMORA_EXTENSION_RUN = id;
  const dir = join(repoRoot, ".cache/f6/scratch/extension", id);
  mkdirSync(dir, { recursive: true });
  return { id, dir };
}

/**
 * Where the popup screenshots go (the main checkout's `.cache`, as the design review reads them). A
 * folder given with `MEMORA_EXTENSION_SHOTS_DIR` must resolve inside `.cache/f6/screens/` of this
 * repository (or of its main checkout) and its last segment must start with `CHX-popup`: this suite
 * moves folders aside, so it only ever touches folders that are its own.
 */
export function screenshotsDir(): string {
  const wanted = process.env.MEMORA_EXTENSION_SHOTS_DIR;
  if (wanted === undefined) return join(commonCheckoutRoot(), ".cache/f6/screens/CHX-popup");
  const resolved = resolve(wanted);
  const allowed = [repoRoot, commonCheckoutRoot()].map((root) => join(root, ".cache/f6/screens"));
  const inside = allowed.some((root) => {
    const path = relative(root, resolved);
    return path !== "" && !path.startsWith("..") && !isAbsolute(path);
  });
  if (!inside || !basename(resolved).startsWith("CHX-popup"))
    throw new Error(
      `MEMORA_EXTENSION_SHOTS_DIR must be a folder inside the repository's .cache/f6/screens/ whose name starts with CHX-popup (got ${resolved}).`
    );
  return resolved;
}
