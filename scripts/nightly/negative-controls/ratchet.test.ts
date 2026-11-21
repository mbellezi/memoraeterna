// Negative control "ratchet" (exit-runs.md 8): the quality ratchet, copied into a scratch repository
// holding one renderer file with 201 raw palette classes, measures 201; the count it printed goes
// through the collector and the verdict: out of the <=200 bar, U5 on the static unit, red (S16).
import { spawnSync } from "node:child_process";
import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { measured } from "../../kpi/lines.ts";
import { commitA, recordFixture } from "../test-fixtures.ts";
import { recomputeRecord } from "../verdict.ts";
import { fixture, repoRoot, runNode } from "./support.ts";

const control = fixture<{ file: string; classes: string[]; count: number; bar: string }>(
  "ratchet.json"
);
let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nightly-control-ratchet-"));
  const init = spawnSync("git", ["init", "-q"], { cwd: dir, encoding: "utf8" });
  if (init.status !== 0) throw new Error(`git init failed: ${init.stderr}`);
  await mkdir(join(dir, "scripts"), { recursive: true });
  await copyFile(
    join(repoRoot, "scripts", "quality-ratchet.mjs"),
    join(dir, "scripts", "quality-ratchet.mjs")
  );
  const lines = Array.from(
    { length: control.count },
    (_, index) =>
      `  <div key="${index}" className="${control.classes[index % control.classes.length]}" />,`
  );
  await mkdir(dirname(join(dir, control.file)), { recursive: true });
  await writeFile(join(dir, control.file), `export const rows = [\n${lines.join("\n")}\n];\n`);
  await writeFile(
    join(dir, "quality-ratchet.json"),
    `${JSON.stringify({ rawPaletteClasses: 200 }, null, 2)}\n`
  );
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("negative control: ratchet", () => {
  it("counts 201 raw classes, fails the ratchet, and the count it measured fails the static unit", () => {
    const files = runNode([join("scripts", "quality-ratchet.mjs"), "--files", control.file], dir);
    expect(files.stdout).toContain(`HITS      rawPaletteClasses: ${control.count}`);
    expect(files.status).toBe(1);

    const whole = runNode([join("scripts", "quality-ratchet.mjs")], dir);
    expect(whole.stdout).toContain(`FAIL      rawPaletteClasses: ${control.count} > recorded 200`);
    expect(whole.status).toBe(1);

    const counted = Number(/HITS\s+rawPaletteClasses: (\d+)/u.exec(files.stdout)?.[1]);
    expect(counted).toBe(control.count);
    const line = measured("rawPaletteClasses", counted, { step: "static", profile: null });
    expect(line).toMatchObject({ bar: control.bar, within: false });
    const result = recomputeRecord(
      recordFixture({ runId: "X-01", commit: commitA, values: { rawPaletteClasses: counted } })
    );
    expect(result.units.find((unit) => unit.id === "static")).toMatchObject({ row: "U5" });
    expect(result).toMatchObject({ verdict: "red", rule: 3 });
  });
});
