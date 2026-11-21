/**
 * Where a run writes (F6 T201). A legacy run (no harness flag) writes `.cache/f5/screens/<run>/` in
 * the checkout it runs in, as it always did. A harness run writes `.cache/f6/screens/<out>/` in the
 * repository's MAIN checkout, found from the git common directory, so the captures of a card built in
 * a worktree land where the orchestrator and the critics look and survive the worktree's clean-up.
 */
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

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
