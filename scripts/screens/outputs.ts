/**
 * Where a run writes (F6 T201). A legacy run (no harness flag) writes `.cache/f5/screens/<run>/` in
 * the checkout it runs in, as it always did. A harness run writes `.cache/f6/screens/<out>/` in the
 * repository's MAIN checkout, found from the git common directory, so the captures of a card built in
 * a worktree land where the orchestrator and the critics look and survive the worktree's clean-up.
 */
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  writeFileSync
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

import { supportedLanguageCodes } from "../../packages/i18n/src/index";

export type Git = (args: string[], cwd: string) => string;

const defaultGit: Git = (args, cwd) =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });

/**
 * The main checkout of the repository `root` belongs to: the parent of the git common directory
 * (`<main>/.git`), which a linked worktree shares with the main checkout. When there is no git
 * directory, or the common directory is not a `.git` folder (a bare repository), the checkout itself.
 */
export function mainCheckoutRoot(root: string, git: Git = defaultGit): string {
  try {
    const common = git(["rev-parse", "--git-common-dir"], root).trim();
    if (common !== "") {
      const directory = realpathSync(resolve(root, common));
      if (basename(directory) === ".git") return dirname(directory);
    }
  } catch {
    // Not a git checkout.
  }
  return root;
}

/** The folder name a run's `--out` may take: one plain segment, nothing that climbs or hides. */
export function validateOutName(name: string): string {
  if (
    name === "" ||
    name === "." ||
    name.startsWith(".") ||
    /[\\/\0]/u.test(name) ||
    name.includes("..")
  )
    throw new Error(
      `--out is a folder name (a card id such as T201), not a path: "${name}" has a separator, a leading dot or ".."`
    );
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(name))
    throw new Error(`--out takes letters, digits, dot, dash and underscore only, not "${name}"`);
  return name;
}

export interface OutputPlace {
  /** The folder the run's surfaces are written into. */
  directory: string;
  /** The folder all runs of this scheme share (its parent). */
  base: string;
  /** `legacy`: `.cache/f5/screens/<run>`; `harness`: the main checkout's `.cache/f6/screens/<out or run>`. */
  scheme: "legacy" | "harness";
}

export function outputPlace(
  root: string,
  harness: boolean,
  out: string | null,
  run: string,
  git: Git = defaultGit
): OutputPlace {
  if (!harness) {
    const base = join(root, ".cache/f5/screens");
    return { base, directory: join(base, run), scheme: "legacy" };
  }
  const base = join(mainCheckoutRoot(root, git), ".cache/f6/screens");
  return {
    base,
    directory: join(base, out === null ? run : validateOutName(out)),
    scheme: "harness"
  };
}

// ---------------------------------------------------------------------------------------------
// The run's verdict files. A harness folder collects runs, so no run may leave another's verdict
// standing as its own: `check.json` and `check.<locale>.json` always name the latest run, every run
// also keeps `check.<run id>.json`, and the files of the run before move aside (never deleted).

/** `check.json` and `check.<locale>.json` of an earlier run move into `<directory>/previous/`, named by that run's id. */
export function setAsideChecks(directory: string): string[] {
  if (!existsSync(directory)) return [];
  const locales = supportedLanguageCodes.join("|");
  const latest = new RegExp(`^check(?:\\.(${locales}))?\\.json$`, "u");
  const moved: string[] = [];
  for (const name of readdirSync(directory)) {
    const match = latest.exec(name);
    if (!match) continue;
    let run = "unknown";
    try {
      const parsed = JSON.parse(readFileSync(join(directory, name), "utf8")) as { run?: unknown };
      if (typeof parsed.run === "string" && /^[\w.-]+$/u.test(parsed.run)) run = parsed.run;
    } catch {
      // A cut file still moves aside, as "unknown".
    }
    const previous = join(directory, "previous");
    mkdirSync(previous, { recursive: true });
    const stem = `check.${run}${match[1] ? `.${match[1]}` : ""}`;
    let target = join(previous, `${stem}.json`);
    for (let n = 2; existsSync(target); n += 1) target = join(previous, `${stem}.${n}.json`);
    renameSync(join(directory, name), target);
    moved.push(target);
  }
  return moved;
}

/** Writes `check.<run>.json`, `check.<locale>.json` and `check.json`: the run's verdict, and the latest in its language and overall. */
export function writeChecks(directory: string, run: string, locale: string, text: string): void {
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, `check.${run}.json`), text);
  writeFileSync(join(directory, `check.${locale}.json`), text);
  writeFileSync(join(directory, "check.json"), text);
}

/** The verdict of a run that died before it had results: failed, with the reason. */
export function failedCheckText(
  run: string,
  locale: string,
  surfaces: readonly string[],
  total: number,
  error: unknown
): string {
  const reason = error instanceof Error ? error.message : String(error);
  return `${JSON.stringify(
    {
      run,
      locale,
      surfaces,
      passed: false,
      total,
      failed: 1,
      failures: [`the run ended before it had results: ${reason}`],
      blockedRequests: [],
      results: []
    },
    null,
    2
  )}\n`;
}
