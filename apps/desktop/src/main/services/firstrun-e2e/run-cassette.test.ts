import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { firstRunCassetteName, parseFirstRunArgs } from "./config.js";
import type { FirstRunConfig } from "./config.js";
import { runFirstRunE2e } from "./run.js";
import type { RunDeps } from "./run.js";

/**
 * Which cassette folder a replay reads (T211, D36): `--cassette-name` and the default name pick a folder
 * of `<repo>/.cache/topics/cassettes/`. Nothing is recorded there yet, so a replay stops at the record file
 * before anything starts (no database, no model, no network) and the message names the folder it looked in.
 */

let root = "";
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "memora-firstrun-cassette-name-"));
});
afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

const deps = { electron: {}, env: {} } as unknown as RunDeps;
const replayOf = (argv: string[]) =>
  parseFirstRunArgs(argv, { repositoryRoot: root, env: {} }) as FirstRunConfig;
const cassetteFolder = (name: string) => join(root, ".cache", "topics", "cassettes", name);

describe("the cassette folder a first-run replay reads", () => {
  it("is the default name's folder when none is given, and a replay of a missing one says so", async () => {
    await expect(runFirstRunE2e(replayOf([]), deps)).rejects.toThrow(
      `${join(cassetteFolder(firstRunCassetteName), "firstrun-record.json")} is missing`
    );
  });

  it("is the folder --cassette-name names (an older recording stays readable by its name)", async () => {
    await expect(
      runFirstRunE2e(replayOf(["--cassette-name", "firstrun-hybrid-f4"]), deps)
    ).rejects.toThrow(
      `${join(cassetteFolder("firstrun-hybrid-f4"), "firstrun-record.json")} is missing`
    );
  });

  it("is --cassette-dir when that is given", async () => {
    const dir = join(root, ".cache", "elsewhere");
    await expect(runFirstRunE2e(replayOf(["--cassette-dir", dir]), deps)).rejects.toThrow(
      `${join(dir, "firstrun-record.json")} is missing`
    );
  });
});
