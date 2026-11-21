// Negative control "contrast" (exit-runs.md 8): the static step's contrast check, run on a copy of the
// tokens with one token under its contrast minimum, exits 1 and names that token.
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { fixture, nodeModulesWith, repoRoot, runNode } from "./support.ts";

const control = fixture<{ tokens: string; find: string; replace: string; expectFailure: string }>(
  "contrast.json"
);
let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nightly-control-contrast-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("negative control: contrast", () => {
  it("a token under its contrast minimum makes check-contrast exit 1", async () => {
    const tokens = await readFile(join(repoRoot, control.tokens), "utf8");
    expect(tokens.split(control.find)).toHaveLength(2);
    const broken = join(dir, "tokens.css");
    await writeFile(broken, tokens.replace(control.find, control.replace));
    const tsx = join(nodeModulesWith("tsx"), "tsx", "dist", "cli.mjs");
    const result = runNode([tsx, "scripts/contrast/check-contrast.ts", broken], repoRoot);
    expect(result.stdout).toContain(control.expectFailure);
    expect(result.status).toBe(1);
  }, 60_000);
});
