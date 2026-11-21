import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  failedCheckText,
  mainCheckoutRoot,
  outputPlace,
  setAsideChecks,
  validateOutName,
  writeChecks
} from "./outputs";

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

describe("a run's verdict files", () => {
  const folder = () => {
    const directory = realpathSync(mkdtempSync(join(tmpdir(), "screens-checks-")));
    directories.push(directory);
    return directory;
  };

  it("moves the last run's check files aside, named by that run, and never deletes them", () => {
    const directory = folder();
    writeFileSync(join(directory, "check.json"), JSON.stringify({ run: "r1", passed: true }));
    writeFileSync(join(directory, "check.pt-BR.json"), JSON.stringify({ run: "r1", passed: true }));
    writeFileSync(join(directory, "check.r0.json"), "{}");
    const moved = setAsideChecks(directory);
    expect(moved.map((path) => path.slice(directory.length + 1)).sort()).toEqual([
      "previous/check.r1.json",
      "previous/check.r1.pt-BR.json"
    ]);
    expect(readdirSync(directory).sort()).toEqual(["check.r0.json", "previous"]);
    expect(JSON.parse(readFileSync(join(directory, "previous/check.r1.json"), "utf8")).passed).toBe(
      true
    );
  });

  it("keeps two files of one run id apart, and moves a cut file aside as unknown", () => {
    const directory = folder();
    mkdirSync(join(directory, "previous"));
    writeFileSync(join(directory, "previous/check.r1.json"), "older");
    writeFileSync(join(directory, "check.json"), JSON.stringify({ run: "r1" }));
    writeFileSync(join(directory, "check.en.json"), '{"run": "r');
    setAsideChecks(directory);
    expect(readdirSync(join(directory, "previous")).sort()).toEqual([
      "check.r1.2.json",
      "check.r1.json",
      "check.unknown.en.json"
    ]);
    expect(readFileSync(join(directory, "previous/check.r1.json"), "utf8")).toBe("older");
    expect(setAsideChecks(join(directory, "nowhere"))).toEqual([]);
  });

  it("writes check.<run>.json, check.<locale>.json and check.json, and two runs of one locale both survive", () => {
    const directory = folder();
    writeChecks(directory, "r1", "en", '{"run":"r1"}');
    setAsideChecks(directory);
    writeChecks(directory, "r2", "en", '{"run":"r2"}');
    expect(readdirSync(directory).sort()).toEqual([
      "check.en.json",
      "check.json",
      "check.r1.json",
      "check.r2.json",
      "previous"
    ]);
    expect(JSON.parse(readFileSync(join(directory, "check.json"), "utf8")).run).toBe("r2");
    expect(JSON.parse(readFileSync(join(directory, "check.r1.json"), "utf8")).run).toBe("r1");
  });

  it("says a run that died before it had results failed, with the reason", () => {
    const text = failedCheckText(
      "r9",
      "pt-BR",
      ["dial"],
      16,
      new Error("The bundle did not build")
    );
    expect(JSON.parse(text)).toMatchObject({
      run: "r9",
      locale: "pt-BR",
      passed: false,
      total: 16,
      failed: 1,
      failures: ["the run ended before it had results: The bundle did not build"],
      results: []
    });
  });
});
