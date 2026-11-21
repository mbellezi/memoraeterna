import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { mainCheckoutRoot, outputPlace, validateOutName } from "./outputs";

const directories: string[] = [];
afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

function repositoryWithWorktree() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "screens-out-")));
  directories.push(base);
  const main = join(base, "main");
  const linked = join(base, "nested", "linked");
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", args, { cwd, stdio: "ignore" });
  execFileSync("git", ["init", "-q", main], { stdio: "ignore" });
  git(main, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "--allow-empty", "-qm", "x");
  git(main, "worktree", "add", "-q", linked, "-b", "other");
  return { base, main, linked };
}

describe("where a harness run writes", () => {
  it("resolves the main checkout from a linked worktree and from the main checkout itself", () => {
    const { main, linked } = repositoryWithWorktree();
    expect(mainCheckoutRoot(main)).toBe(main);
    expect(mainCheckoutRoot(linked)).toBe(main);
  });

  it("puts a worktree's harness captures in the main checkout's .cache/f6/screens/<out>", () => {
    const { main, linked } = repositoryWithWorktree();
    const place = outputPlace(linked, true, "T201", "20261121-000000");
    expect(place.scheme).toBe("harness");
    expect(place.directory).toBe(join(main, ".cache/f6/screens/T201"));
    expect(place.base).toBe(join(main, ".cache/f6/screens"));
  });

  it("defaults the folder to the run id", () => {
    const { linked, main } = repositoryWithWorktree();
    expect(outputPlace(linked, true, null, "20261121-000000").directory).toBe(
      join(main, ".cache/f6/screens/20261121-000000")
    );
  });

  it("keeps a legacy run in the checkout it ran in, under .cache/f5/screens/<run>", () => {
    const { linked } = repositoryWithWorktree();
    const place = outputPlace(linked, false, null, "20261121-000000");
    expect(place.scheme).toBe("legacy");
    expect(place.directory).toBe(join(linked, ".cache/f5/screens/20261121-000000"));
  });

  it("falls back to the checkout itself outside git, or in a bare repository", () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), "screens-nogit-")));
    directories.push(base);
    expect(
      mainCheckoutRoot(base, () => {
        throw new Error("not a git repository");
      })
    ).toBe(base);
    expect(mainCheckoutRoot(base, () => base)).toBe(base);
  });
});

describe("the --out folder name", () => {
  it("accepts a card id and refuses a path, a hidden folder and a climb", () => {
    expect(validateOutName("T201")).toBe("T201");
    expect(validateOutName("T212-dial.v2")).toBe("T212-dial.v2");
    for (const bad of ["", ".", "..", "../x", "a/b", "a\\b", ".hidden", "a..b", "/etc", "a b"])
      expect(() => validateOutName(bad), bad).toThrow("--out");
  });
});
