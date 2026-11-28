// Negative control "parity" (exit-runs.md 8): the i18n parity test, run by vitest on a scratch copy of
// the catalogue with one pt-BR key removed, fails that locale's key-set test and passes the others.
import { cp, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { fixture, nodeModulesWith, repoRoot, runNode } from "./support.ts";

const control = fixture<{
  locale: string;
  path: string[];
  failingTest: string;
  untouchedLocale: string;
}>("parity.json");
let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nightly-control-parity-"));
  const source = join(repoRoot, "packages", "i18n", "src");
  for (const name of ["index.ts", "parity.test.ts", "parity-allowlist.json", "locales"])
    await cp(join(source, name), join(dir, name), { recursive: true });
  await symlink(nodeModulesWith("vitest"), join(dir, "node_modules"));
  // The scratch copy's own config: without one vitest climbs from `--root` to the nearest config, and
  // with a TMPDIR under the checkout that is the repository's, whose `include` matches nothing here
  // ("No test files found", exit 1: a red for the wrong reason; the exit proof's rehearsal, 2026-11-28).
  await writeFile(join(dir, "vitest.config.mjs"), "export default {};\n");
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

interface JsonReport {
  testResults: {
    assertionResults: { ancestorTitles: string[]; title: string; status: string }[];
  }[];
}

describe("negative control: parity", () => {
  it("a removed parity key fails the key-set test of its locale", async () => {
    const catalogPath = join(dir, "locales", `${control.locale}.json`);
    const catalog = JSON.parse(await readFile(catalogPath, "utf8")) as Record<string, unknown>;
    const parentPath = control.path.slice(0, -1);
    const leaf = control.path.at(-1) as string;
    const parent = parentPath.reduce<Record<string, unknown>>(
      (node, key) => node[key] as Record<string, unknown>,
      catalog
    );
    expect(typeof parent[leaf]).toBe("string");
    delete parent[leaf];
    await writeFile(catalogPath, `${JSON.stringify(catalog, null, 2)}\n`);

    const vitest = join(nodeModulesWith("vitest"), "vitest", "vitest.mjs");
    const outputFile = join(dir, "report.json");
    const result = runNode(
      [
        vitest,
        "run",
        "--root",
        dir,
        "--maxWorkers",
        "1",
        "--reporter",
        "json",
        "--outputFile",
        outputFile
      ],
      dir
    );
    expect(result.status).toBe(1);
    const report = JSON.parse(await readFile(outputFile, "utf8")) as JsonReport;
    const status = (locale: string) =>
      report.testResults
        .flatMap((file) => file.assertionResults)
        .find((test) => test.ancestorTitles.includes(locale) && test.title === control.failingTest)
        ?.status;
    expect(status(control.locale)).toBe("failed");
    expect(status(control.untouchedLocale)).toBe("passed");
  }, 120_000);
});
