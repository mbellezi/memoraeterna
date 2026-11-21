import { existsSync, realpathSync, statSync } from "node:fs";
import { mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

import { SoakKnobRefusal } from "./soak-refusal.js";

/**
 * Where a soak reads and writes (F4 T89, D1, spec 0.21). F3's harness resolved the profiles, the
 * public corpus, the run folder and the local-model lock under the checkout's own ignored `.cache`,
 * so a soak could run only from that checkout, where the dev server's watcher restarts it on an edit.
 * `MEMORA_SOAK_DATA_ROOT` names an absolute folder, the `.cache` of the main checkout, that holds all
 * four, so the 7-day soak runs from a worktree outside it (never under `.claude/worktrees/`, which
 * agents prune) on a frozen branch, and the machine-wide local-model lock stays the main checkout's.
 * Without the knob nothing changes: everything is `<workspaceRoot>/.cache`.
 */

export const soakDataRootKnobName = "MEMORA_SOAK_DATA_ROOT";

/** Which phase's run folder a plan profile writes to: `f3/soak/<run>`, `f4/soak/<run>` or `f6/soak/<run>`. */
export type SoakRunFamily = "f3" | "f4" | "f6";

export interface SoakPaths {
  /** The folder with `profiles/`, `corpus/`, `f2/` and the run folders. */
  readonly cacheRoot: string;
  /** True when `MEMORA_SOAK_DATA_ROOT` named it. */
  readonly external: boolean;
  /** Every soak profile lives in a folder directly or deeply inside this one. */
  readonly profilesDirectory: string;
  /** The public Wikipedia corpus (`en.jsonl`, `pt.jsonl`). */
  readonly corpusDirectory: string;
  /** The machine-wide local-model lock of the data root (`LOCAL_MODEL_BUSY`, F2 D45). */
  readonly lockFile: string;
  runDirectory(family: SoakRunFamily, run: string): string;
  /** Where the scripted profile setup writes its result. */
  setupFile(family: SoakRunFamily): string;
}

type Env = Readonly<Record<string, string | undefined>>;

function pathsAt(cacheRoot: string, external: boolean): SoakPaths {
  return {
    cacheRoot,
    external,
    profilesDirectory: join(cacheRoot, "profiles"),
    corpusDirectory: join(cacheRoot, "corpus", "wikipedia"),
    lockFile: join(cacheRoot, "f2", "LOCAL_MODEL_BUSY"),
    runDirectory: (family, run) => join(cacheRoot, family, "soak", run),
    setupFile: (family) => join(cacheRoot, family, "soak", "setup.json")
  };
}

/**
 * The paths of a soak: the data root the knob names, else `<workspaceRoot>/.cache`. Refused when
 * packaged, for a relative path, the filesystem root, a folder under `.claude/worktrees/` (agents
 * prune those) and a folder that does not exist (a typo must not create a second `.cache`).
 */
export function resolveSoakPaths(
  env: Env,
  options: { workspaceRoot: string; isPackaged: boolean }
): SoakPaths {
  const raw = env[soakDataRootKnobName]?.trim();
  if (!raw) return pathsAt(join(resolve(options.workspaceRoot), ".cache"), false);
  if (options.isPackaged)
    throw new SoakKnobRefusal("packaged", `${soakDataRootKnobName} is refused in packaged builds`);
  if (!isAbsolute(raw))
    throw new SoakKnobRefusal("dataRoot", `${soakDataRootKnobName} must be an absolute path`);
  const root = resolve(raw);
  if (dirname(root) === root)
    throw new SoakKnobRefusal("dataRoot", `${soakDataRootKnobName} cannot be the filesystem root`);
  if (underAgentWorktrees(root))
    throw new SoakKnobRefusal(
      "dataRoot",
      `${soakDataRootKnobName} cannot be inside .claude/worktrees/: agents prune those folders`
    );
  let directory = false;
  try {
    directory = statSync(root).isDirectory();
  } catch {
    // Reported below.
  }
  if (!directory)
    throw new SoakKnobRefusal("dataRoot", `${soakDataRootKnobName} is not an existing folder`);
  return pathsAt(root, true);
}

/** True when `path` lies under a `.claude/worktrees/` folder, which agents prune. */
export function underAgentWorktrees(path: string): boolean {
  const parts = resolve(path).split(sep);
  return parts.some(
    (part, index) =>
      part === ".claude" && parts[index + 1] === "worktrees" && index + 2 < parts.length
  );
}

/** The path through its symbolic links when it exists, else as resolved. */
function realOrResolved(path: string): string {
  try {
    return realpathSync(resolve(path));
  } catch {
    return resolve(path);
  }
}

/** True when `child` is `parent` or lies inside it. */
function within(parent: string, child: string): boolean {
  const inside = relative(parent, child);
  return inside === "" || (!inside.startsWith("..") && !isAbsolute(inside));
}

/**
 * Why a 7-day soak may not run from the checkout at `workspaceRoot` with these paths (D1, P10), or
 * null when it may. It needs the absolute data root (`MEMORA_SOAK_DATA_ROOT`: the main checkout's
 * profiles, run folders and machine-wide local-model lock; without it the run would hold no lock and
 * write under the worktree) and runs from a worktree outside the checkout that owns that data root
 * (where the checkout's watcher and tools would reach it), never under `.claude/worktrees/` (agents
 * prune those) and never inside the data root.
 */
export function soakWorktreeProblem(workspaceRoot: string, paths: SoakPaths): string | null {
  if (!paths.external)
    return `The 7-day soak needs ${soakDataRootKnobName}: the main checkout's .cache, with its profiles, run folders and local-model lock`;
  const worktree = realOrResolved(workspaceRoot);
  const data = realOrResolved(paths.cacheRoot);
  if (underAgentWorktrees(worktree))
    return `The 7-day soak cannot run from ${worktree}: agents prune .claude/worktrees/ (run it from the soak worktree outside the checkout)`;
  if (within(data, worktree))
    return `The 7-day soak cannot run from ${worktree}: it lies inside the data root ${data}`;
  // The checkout that owns the data root (`<checkout>/.cache`), when the data root is one's.
  const owner = dirname(data);
  if (existsSync(join(owner, ".git")) && within(owner, worktree))
    return `The 7-day soak cannot run from ${worktree}: it lies inside the checkout ${owner} that owns the data root (run it from the soak worktree outside it)`;
  return null;
}

/** True when `userDataPath` is a folder strictly inside the data root's `profiles/` (paths only). */
export function insideSoakProfiles(userDataPath: string, paths: SoakPaths): boolean {
  const inside = relative(paths.profilesDirectory, resolve(userDataPath));
  return !(inside === "" || inside.startsWith("..") || isAbsolute(inside));
}

/** The same once both folders are resolved through symbolic links (a link out of the profiles does not count). */
export async function isSoakProfilePath(userDataPath: string, paths: SoakPaths): Promise<boolean> {
  try {
    const profiles = await realpath(paths.profilesDirectory);
    const profile = await realpath(resolve(userDataPath));
    const inside = relative(profiles, profile);
    return inside !== "" && !inside.startsWith("..") && !isAbsolute(inside);
  } catch {
    return false;
  }
}

export interface SoakLockOptions {
  /** The data root's `LOCAL_MODEL_BUSY`. */
  path: string;
  /** Written first in the file, so the holder of the lock can be told: `soak:<profile>`. */
  owner: string;
  run: string;
  pid?: number;
}

/**
 * Whether a lock's first line is this run's own: `<owner> [pid N ]run <run>`, the owner and the run
 * both exact. A claim by another run of the same profile is someone else's.
 */
export function isOwnSoakLock(held: string, owner: string, run: string): boolean {
  const first = held.split("\n")[0]!.trim();
  return first.startsWith(`${owner} `) && first.endsWith(` run ${run}`);
}

/**
 * Takes the machine-wide local-model lock of the data root for the whole run (the soak holds both
 * slots for 169 h, D2) and returns the function that gives it up. The file is created exclusively; a
 * file that names this owner and this run is the orchestrator's own claim for it and is adopted; any
 * other holder (another run of the same profile included) refuses the run. Giving the lock up removes
 * the file only while it still names this owner and this run.
 */
export async function acquireSoakLock(options: SoakLockOptions): Promise<() => Promise<void>> {
  const line = `${options.owner} pid ${options.pid ?? process.pid} run ${options.run}\n`;
  await mkdir(dirname(options.path), { recursive: true });
  try {
    await writeFile(options.path, line, { flag: "wx" });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    const held = (await readFile(options.path, "utf8").catch(() => "")).trim();
    if (!isOwnSoakLock(held, options.owner, options.run))
      throw new SoakKnobRefusal(
        "lock",
        `The local-model slot ${options.path} is held by: ${held.slice(0, 120) || "an unreadable lock"}`
      );
    await writeFile(options.path, line);
  }
  let released = false;
  return async () => {
    if (released) return;
    released = true;
    const held = (await readFile(options.path, "utf8").catch(() => "")).trim();
    if (isOwnSoakLock(held, options.owner, options.run)) await rm(options.path, { force: true });
  };
}
