// Helpers of the negative controls (exit-runs.md 8): the repository root, the installed tools, and
// a fixture reader. A control runs the real instrument (the ratchet, the contrast check, the parity
// test, the verdict) on a fixture made to fail and proves it turns red.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));

export function fixture<T>(name: string): T {
  return JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8")) as T;
}

/** The `node_modules` folder that holds `pkg` (a worktree resolves the main checkout's). */
export function nodeModulesWith(pkg: string): string {
  let dir = repoRoot;
  for (;;) {
    const candidate = join(dir, "node_modules");
    if (existsSync(join(candidate, pkg, "package.json"))) return candidate;
    const parent = dirname(dir);
    if (parent === dir) throw new Error(`no node_modules holds ${pkg} above ${repoRoot}`);
    dir = parent;
  }
}

export interface Ran {
  status: number | null;
  stdout: string;
  stderr: string;
}

/** Runs node with the given arguments, foreground, with a timeout. */
export function runNode(args: string[], cwd: string, timeoutMs = 120_000): Ran {
  const result = spawnSync(process.execPath, args, {
    cwd,
    encoding: "utf8",
    timeout: timeoutMs,
    env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "0" },
    maxBuffer: 64 * 1024 * 1024
  });
  if (result.error) throw result.error;
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}
