import { existsSync } from "node:fs";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  assertJourneysScratchPath,
  cloneProfile,
  currentJourneysPhase,
  emptyProfile,
  journeysRun,
  journeysScratchRoot,
  newRunId,
  profileDir,
  repositoryRoot,
  runIdPattern
} from "./profile.js";

let repo: string;
let outside: string;
const run = "20261116T120000Z";

beforeAll(async () => {
  repo = await realpath(await mkdtemp(join(tmpdir(), "journeys-profile-")));
  outside = join(repo, "outside");
  await mkdir(join(journeysScratchRoot(repo), run), { recursive: true });
  await mkdir(join(repo, ".cache", "profiles", "env-c"), { recursive: true });
  await mkdir(outside, { recursive: true });
  await symlink(outside, join(journeysScratchRoot(repo), run, "escape"));
});

afterAll(async () => {
  await rm(repo, { recursive: true, force: true });
});

describe("assertJourneysScratchPath", () => {
  it("accepts a folder inside a run, existing or not", async () => {
    const path = join(journeysScratchRoot(repo), run, "profiles", "base");
    await expect(assertJourneysScratchPath(path, repo)).resolves.toBe(path);
  });

  it.each([
    ["a relative path", () => "relative/profile"],
    ["a path with ..", () => `${journeysScratchRoot(repo)}/${run}/../${run}/profiles/a`],
    ["the run folder itself", () => join(journeysScratchRoot(repo), run)],
    ["the journeys root", () => journeysScratchRoot(repo)],
    ["a folder whose run id is not one", () => join(journeysScratchRoot(repo), "latest", "a")],
    ["another scratch folder", () => join(repo, ".cache", "f6", "scratch", "seed30k")],
    ["a run of another phase", () => join(journeysScratchRoot(repo, "f5"), run, "profiles", "a")],
    ["a measurement profile", () => join(repo, ".cache", "profiles", "env-c")],
    ["a folder outside the cache", () => outside],
    ["a symbolic link out of the run", () => join(journeysScratchRoot(repo), run, "escape", "p")]
  ])("refuses %s", async (_case, path) => {
    await expect(assertJourneysScratchPath(path(), repo)).rejects.toThrow(/Refusing/u);
  });
});

describe("assertJourneysScratchPath with a phase", () => {
  it("is judged against the phase it is given: the default phase's root is not another's", async () => {
    const f5 = join(journeysScratchRoot(repo, "f5"), run, "profiles", "a");
    await expect(assertJourneysScratchPath(f5, repo, "f5")).resolves.toBe(f5);
    await expect(assertJourneysScratchPath(f5, repo)).rejects.toThrow(/Refusing/u);
    const f6 = join(journeysScratchRoot(repo), run, "profiles", "a");
    await expect(assertJourneysScratchPath(f6, repo, "f5")).rejects.toThrow(/Refusing/u);
  });
});

describe("a run of another phase", () => {
  it("makes its profiles under its own phase root and refuses the default phase's", async () => {
    const earlier = journeysRun({ MEMORA_JOURNEYS_RUN: run }, repo, new Date(), "f5");
    const base = profileDir(earlier, "base");
    await expect(emptyProfile(base, earlier.repoRoot, earlier.phase)).resolves.toBe(base);
    expect(existsSync(base)).toBe(true);
    // The default phase's root is not this run's, and this run's is not the default's.
    const underF6 = join(journeysScratchRoot(repo, "f6"), run, "profiles", "other");
    await expect(emptyProfile(underF6, earlier.repoRoot, earlier.phase)).rejects.toThrow(
      /Refusing/u
    );
    await expect(emptyProfile(profileDir(earlier, "late"), earlier.repoRoot)).rejects.toThrow(
      /Refusing/u
    );
    const source = join(repo, ".cache", "profiles", "env-c");
    const target = profileDir(earlier, "clone");
    await expect(cloneProfile(source, target, earlier.repoRoot, earlier.phase)).resolves.toBe(
      target
    );
    await expect(
      cloneProfile(source, join(underF6, "x"), earlier.repoRoot, earlier.phase)
    ).rejects.toThrow(/Refusing/u);
  });
});

describe("cloneProfile", () => {
  it("clones a source folder into a new folder of the run", async () => {
    const source = join(repo, ".cache", "profiles", "env-c");
    await writeFile(join(source, "marker.txt"), "x");
    const target = join(journeysScratchRoot(repo), run, "profiles", "clone-a");
    await cloneProfile(source, target, repo);
    expect(existsSync(join(target, "marker.txt"))).toBe(true);
    await expect(cloneProfile(source, target, repo)).rejects.toThrow(/exists/u);
  });

  it("refuses a target outside the run and a source whose PostgreSQL runs", async () => {
    const source = join(repo, "running");
    await mkdir(join(source, "database", "postgres-data"), { recursive: true });
    await writeFile(join(source, "database", "postgres-data", "postmaster.pid"), "1");
    await expect(
      cloneProfile(source, join(journeysScratchRoot(repo), run, "profiles", "b"), repo)
    ).rejects.toThrow(/running/u);
    await expect(
      cloneProfile(outside, join(repo, ".cache", "profiles", "x"), repo)
    ).rejects.toThrow(/Refusing/u);
  });

  it("makes an empty profile only inside a run", async () => {
    const target = join(journeysScratchRoot(repo), run, "profiles", "empty");
    await expect(emptyProfile(target, repo)).resolves.toBe(target);
    await expect(emptyProfile(join(repo, "elsewhere"), repo)).rejects.toThrow(/Refusing/u);
  });
});

describe("runs and names", () => {
  it("makes a run id from the clock and keeps the one in the environment", () => {
    expect(newRunId(new Date("2026-11-16T12:00:00.250Z"))).toBe("20261116T120000Z");
    expect(runIdPattern.test("20261116T120000Z-j0")).toBe(true);
    const env: Record<string, string | undefined> = {};
    const first = journeysRun(env, "/repo", new Date("2026-11-16T12:00:00Z"));
    expect(env.MEMORA_JOURNEYS_RUN).toBe(first.id);
    expect(journeysRun(env, "/repo", new Date("2027-01-01T00:00:00Z")).id).toBe(first.id);
    expect(first.phase).toBe(currentJourneysPhase);
    expect(first.profilesDir).toBe("/repo/.cache/f6/scratch/journeys/20261116T120000Z/profiles");
    expect(first.evidenceDir).toBe("/repo/.cache/f6/journeys/20261116T120000Z");
    // The phase is a parameter (D27): F5's evidence folders stay reachable by naming it.
    const earlier = journeysRun({ MEMORA_JOURNEYS_RUN: first.id }, "/repo", new Date(), "f5");
    expect(earlier.profilesDir).toBe("/repo/.cache/f5/scratch/journeys/20261116T120000Z/profiles");
    expect(earlier.evidenceDir).toBe("/repo/.cache/f5/journeys/20261116T120000Z");
    expect(() => journeysScratchRoot("/repo", "../x")).toThrow(/phase/u);
    expect(() => journeysRun({ MEMORA_JOURNEYS_RUN: "../x" }, "/repo")).toThrow();
  });

  it("names profiles safely and finds the checkout", () => {
    expect(profileDir({ profilesDir: "/p" }, "base")).toBe("/p/base");
    expect(() => profileDir({ profilesDir: "/p" }, "../base")).toThrow();
    expect(existsSync(join(repositoryRoot, "e2e", "support", "profile.ts"))).toBe(true);
  });
});
