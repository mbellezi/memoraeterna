// Provisioning (T194b, exit-runs.md 7 duty 1, C8): with fake ports on a temporary main checkout
// and runner worktree. Nothing here starts a database, builds the helper or reads a real profile.
import { existsSync, readFileSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, rename, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { mlxHelperBuild } from "@app/ai";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { assertScratchProfilePath } from "../lib/profile-server.ts";
import {
  basesRoot,
  check,
  dryRun,
  expectedMetallib,
  helperBinary,
  helperBuildCommand,
  helperSourceFiles,
  hiddenLockfileCheck,
  neverIndexName,
  observe,
  placementOf,
  planInputs,
  provision,
  ProvisionError,
  provisioningRecordPath,
  mlxHelperBuildName,
  rankerValidationOf,
  readDropVerify,
  readProvisioningRecord,
  treeDigest,
  type ProvisionPorts
} from "./provision.ts";
import { repoRoot } from "./negative-controls/support.ts";
import { fakePlan } from "./run-fakes.ts";
import { readRunPlan } from "./run.ts";
import { commitA } from "./test-fixtures.ts";

const metallibSha = `${expectedMetallib.prefix}${"0".repeat(64 - expectedMetallib.prefix.length - expectedMetallib.suffix.length)}${expectedMetallib.suffix}`;
const lock = (version: string) =>
  JSON.stringify({
    packages: {
      "": {},
      "node_modules/pkg": {
        version,
        resolved: `https://r/pkg-${version}.tgz`,
        integrity: `sha512-${version}`
      }
    }
  });

let root: string;
let main: string;
let worktree: string;
let calls: string[];
let helperShaSeen: string | null;
let rankerSha: (helper: string) => string;
let status: string;

async function put(path: string, text: string) {
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, text);
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "nightly-provision-"));
  main = join(root, "memoraeterna");
  worktree = join(root, "memoraeterna-f6-nightly");
  calls = [];
  helperShaSeen = null;
  rankerSha = (helper) => helper;
  status = "";
  await put(
    join(main, "node_modules", "pkg", "package.json"),
    JSON.stringify({ name: "pkg", version: "1.0.0" })
  );
  await put(join(main, "node_modules", "pkg", "index.js"), "module.exports = 1;\n");
  await put(join(main, "node_modules", ".package-lock.json"), lock("1.0.0"));
  await put(
    join(main, ".cache", "profiles", "fr", "database", "postgres-data", "PG_VERSION"),
    "18\n"
  );
  await put(
    join(main, ".cache", "f6", "orec", "basej", "x", "base-j.json"),
    JSON.stringify({ cassette: "journeys-f6" })
  );
  await mkdir(join(main, ".cache", "f6", "orec", "basej", "x", "profiles", "base"), {
    recursive: true
  });
  await mkdir(join(main, ".cache", "f6", "orec", "basej", "x", "profiles", "base-empty"), {
    recursive: true
  });
  await put(
    join(main, ".cache", "topics", "cassettes", "firstrun-hybrid-f6", "requests", "a.json"),
    "{}"
  );
  await put(join(main, ".cache", "topics", "cassettes", "journeys-f6", "requests", "b.json"), "{}");
  await put(join(main, "native", "mlx-helper", ".build", "release", "mlx.metallib"), "metal");
  await put(join(worktree, "package-lock.json"), lock("1.0.0"));
  await put(join(worktree, "native", "mlx-helper", "Package.swift"), "// swift\n");
  await put(join(worktree, "native", "mlx-helper", "Sources", "main.swift"), "print(1)\n");
  await put(join(worktree, "native", "mlx-helper", "Tests", "t.swift"), "// test\n");
  await put(join(worktree, "apps", "desktop", "src", "renderer", "App.tsx"), "export {};\n");
  await mkdir(join(worktree, ".cache", "f6", "scratch"), { recursive: true });
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function ports(overrides: Partial<ProvisionPorts> = {}): ProvisionPorts {
  return {
    gitHead: () => commitA,
    gitStatus: () => status,
    gitTracked: () => [
      "native/mlx-helper/Package.swift",
      "native/mlx-helper/Sources/main.swift",
      "native/mlx-helper/Tests/t.swift",
      "apps/desktop/src/renderer/App.tsx"
    ],
    readText: (path) => {
      try {
        return readFileSync(path, "utf8");
      } catch {
        return null;
      }
    },
    digest: async (key, path) => {
      if (key === "metallib") return metallibSha;
      const sha = await treeDigest(path);
      if (key === "helper") helperShaSeen = sha;
      return sha;
    },
    exists: existsSync,
    clone: async (from, to) => {
      if (existsSync(to)) throw new Error(`${to} exists`);
      await cp(from, to, { recursive: true });
    },
    trash: async (path) => {
      const to = join(root, "Trash", `${Date.now()}-${Math.random()}`);
      await mkdir(join(root, "Trash"), { recursive: true });
      await rename(path, to);
      return to;
    },
    exec: async (command, args) => {
      calls.push([command, ...args].join(" "));
      await put(join(worktree, helperBinary), "binary");
      return "";
    },
    prepareDatabase: async (clone) => {
      calls.push(`prepare ${clone}`);
      return {
        migrations: { before: 40, after: 42 },
        legacyCleanup: null,
        verify: { command: "verify", ok: true, detail: "ok" }
      };
    },
    revalidateRanker: async (_clone, helper) => ({
      runtimeBuild: rankerSha(helper),
      parity: "passed"
    }),
    askAreasOnce: async () => ({ asked: false, detail: "not asked" }),
    node: () => ({ path: join(worktree, "package-lock.json"), version: "v24.0.0" }),
    macosBuild: () => "25A1",
    now: () => new Date(),
    log: () => undefined,
    ...overrides
  };
}

/** The fake plan with ranker re-validation on its profile base. */
const plan = () => {
  const value = fakePlan();
  return {
    ...value,
    bases: { ...value.bases, fr: { ...value.bases.fr, rankerRevalidation: true } }
  } as typeof value;
};
const options = (refresh = false) => ({
  mainRoot: main,
  worktree,
  plan: plan(),
  helperRoute: "b" as const,
  refresh
});

describe("the dry run", () => {
  it("lists every input the plan's steps read, with who reads it", () => {
    const keys = planInputs(plan(), ["node_modules"]).map((input) => input.key);
    expect(keys).toEqual([
      "node_modules:node_modules",
      "cassette:firstrun-hybrid-f6",
      "cassette:journeys-f6",
      "base:fr",
      "base:base-j",
      "helper"
    ]);
    const inputs = planInputs(plan(), ["node_modules"]);
    expect(inputs.find((input) => input.key === "cassette:journeys-f6")?.readBy).toEqual(["j1"]);
    expect(inputs.find((input) => input.key === "base:fr")?.readBy).toEqual(["firstrun"]);
  });

  it("passes on a complete main checkout and fails naming a missing input", async () => {
    expect(dryRun(plan(), main, worktree, ["node_modules"]).missing).toEqual([]);
    await rm(join(main, ".cache", "f6", "orec", "basej", "x", "profiles", "base-empty"), {
      recursive: true
    });
    const { missing } = dryRun(plan(), main, worktree, ["node_modules"]);
    expect(missing.map((entry) => entry.input.key)).toEqual(["base:base-j"]);
    expect(missing[0]?.detail).toContain("base-empty");
  });
});

describe("provision", () => {
  it("refuses a dirty runner worktree (C7)", async () => {
    status = "?? stray.txt";
    await expect(provision(options(), ports())).rejects.toThrow(/not clean \(C7\)/u);
  });

  it("refuses a missing input before placing anything", async () => {
    await rm(join(main, ".cache", "topics", "cassettes", "journeys-f6"), { recursive: true });
    await expect(provision(options(), ports())).rejects.toThrow(/cassette:journeys-f6/u);
    expect(existsSync(join(worktree, "node_modules"))).toBe(false);
  });

  it("places inputs, builds the helper by route (b), prepares the bases at the commit and records every digest", async () => {
    const record = await provision(options(), ports());
    expect(calls[0]).toBe(["swift", ...helperBuildCommand("b").args].join(" "));
    expect(calls).toContain(`prepare ${join(basesRoot(worktree), "fr")}`);
    expect(record.helper).toMatchObject({
      route: "b",
      sha256: helperShaSeen,
      metallibSha256: metallibSha
    });
    expect(record.bases.fr).toMatchObject({
      preparedAt: commitA,
      ranker: { runtimeBuild: helperShaSeen, parity: "passed" }
    });
    expect(record.bases["base-j"]).toMatchObject({
      preparedAt: commitA,
      ranker: null,
      migrations: null
    });
    expect(Object.keys(record.digests).sort()).toEqual(
      [
        "base:base-j",
        "base:fr",
        "cassette:firstrun-hybrid-f6",
        "cassette:journeys-f6",
        "helper",
        "metallib",
        "node_modules"
      ].sort()
    );
    expect(Object.keys(record.cassettes).sort()).toEqual(["firstrun-hybrid-f6", "journeys-f6"]);
    expect(record.lockfile.matchesCommit).toBe(true);
    expect(existsSync(join(worktree, ".cache", "f6", "scratch", neverIndexName))).toBe(true);
    expect(readProvisioningRecord(worktree).digests).toEqual(record.digests);
    expect(provisioningRecordPath(worktree)).toBe(
      join(worktree, ".cache", "f6", "scratch", "provisioning.json")
    );
    expect(await check(worktree, plan(), ports())).toEqual({ ok: true, problems: [] });
  });

  describe("route (c): the main checkout's build, cloned, nothing built", () => {
    const routeC = (refresh = false) => ({ ...options(refresh), helperRoute: "c" as const });
    const sources = ["Package.swift", join("Sources", "main.swift"), join("Tests", "t.swift")];
    const builds = () => calls.filter((call) => /^(swift|npm) /u.test(call));

    beforeEach(async () => {
      await put(join(main, helperBinary), "the validated binary");
      for (const file of sources)
        await put(
          join(main, "native", "mlx-helper", file),
          readFileSync(join(worktree, "native", "mlx-helper", file), "utf8")
        );
    });

    it("takes the main checkout's helper byte for byte, runs no build and records the route", async () => {
      const record = await provision(routeC(), ports());
      expect(builds()).toEqual([]);
      expect(readFileSync(join(worktree, helperBinary), "utf8")).toBe("the validated binary");
      expect(record.helper).toMatchObject({ route: "c", sha256: helperShaSeen });
      expect(record.bases.fr?.ranker).toEqual({ runtimeBuild: helperShaSeen, parity: "passed" });
      expect(await check(worktree, plan(), ports())).toEqual({ ok: true, problems: [] });
    });

    it("replaces a build an earlier attempt left in the worktree", async () => {
      await put(join(worktree, helperBinary), "an earlier attempt's binary");
      await provision(routeC(), ports());
      expect(builds()).toEqual([]);
      expect(readFileSync(join(worktree, helperBinary), "utf8")).toBe("the validated binary");
      expect(existsSync(join(root, "Trash"))).toBe(true);
    });

    it("refuses a clone whose helper is not the main checkout's", async () => {
      const real = ports();
      const tampering = ports({
        clone: async (from, to) => {
          await real.clone(from, to);
          if (to.endsWith(join("mlx-helper", ".build")))
            await put(join(worktree, helperBinary), "not the validated binary");
        }
      });
      await expect(provision(routeC(), tampering)).rejects.toThrow(
        /not the main checkout's .*route \(c\) takes that binary or nothing/u
      );
    });

    it("refuses when the helper's sources differ between the two trees", async () => {
      await put(join(main, "native", "mlx-helper", "Sources", "main.swift"), "print(2)\n");
      await expect(provision(routeC(), ports())).rejects.toThrow(
        /sources differ between the main checkout .* is not this commit's/u
      );
    });

    it("refuses a metallib that is not the 2026-10-13 one", async () => {
      const real = ports();
      const other = ports({
        digest: async (key, path) => (key === "metallib" ? "0".repeat(64) : real.digest(key, path))
      });
      await expect(provision(routeC(), other)).rejects.toThrow(
        /not the 2026-10-13 one .*route \(c\) is valid only with it/u
      );
    });
  });

  it("prepares every base under the worktree's scratch folder, where a sidecar may start", async () => {
    for (const name of Object.keys(plan().bases))
      await expect(
        assertScratchProfilePath(join(basesRoot(worktree), name), worktree)
      ).resolves.toBeTypeOf("string");
    await expect(
      assertScratchProfilePath(join(worktree, ".cache", "profiles", "fr"), worktree)
    ).rejects.toThrow(/Refusing/u);
  });

  it("refuses an existing input without --refresh, and moves the old one to the Trash with it", async () => {
    await provision(options(), ports());
    await expect(provision(options(), ports())).rejects.toThrow(/--refresh/u);
    await provision(options(true), ports());
    expect(existsSync(join(root, "Trash"))).toBe(true);
  });

  it("keeps a node_modules the bootstrap cloned when its packages are the main checkout's", async () => {
    await cp(join(main, "node_modules"), join(worktree, "node_modules"), { recursive: true });
    await expect(provision(options(), ports())).resolves.toMatchObject({ commit: commitA });
    await rm(join(worktree, ".cache", "f6", "scratch"), { recursive: true });
    await mkdir(join(worktree, ".cache", "f6", "scratch"), { recursive: true });
    await writeFile(
      join(worktree, "node_modules", "pkg", "package.json"),
      JSON.stringify({ name: "pkg", version: "0.9.0" })
    );
    await expect(provision(options(), ports())).rejects.toThrow(
      /node_modules exists; pass --refresh/u
    );
  });

  it("refuses a base whose ranker validation names another helper (validated elsewhere)", async () => {
    rankerSha = () => "f".repeat(64);
    await expect(provision(options(), ports())).rejects.toThrow(/not the provisioned helper/u);
  });

  it("refuses a node_modules that is not the commit's lockfile", async () => {
    await writeFile(join(worktree, "package-lock.json"), lock("2.0.0"));
    await expect(provision(options(), ports())).rejects.toThrow(/package-lock/u);
  });
});

describe("provisioning the real plan (B1)", () => {
  const realPlan = () =>
    readRunPlan(
      JSON.parse(readFileSync(join(repoRoot, "scripts", "nightly", "plan.json"), "utf8"))
    );

  /** A main checkout holding every input of the real plan, made from the dry run's own list. */
  async function realFixture() {
    const plan = realPlan();
    for (const entry of dryRun(plan, main, worktree, ["node_modules"]).entries) {
      const { input, path } = entry;
      if (input.kind === "helper" || input.kind === "node_modules") continue;
      if (input.kind === "files")
        for (const file of input.files ?? []) await put(join(path, file), file);
      else if (input.requiredFiles)
        for (const file of input.requiredFiles) await put(join(path, file), file);
      else if (input.kind === "file") await put(path, "{}");
      else if (input.kind === "cassette") await put(join(path, "entries", "a.json"), "{}");
      else if (input.kind === "base") {
        const name = input.key.slice("base:".length);
        const base = plan.bases[name];
        if (base?.layout === "journeys") {
          await put(join(path, "base-j.json"), JSON.stringify({ cassette: base.cassette }));
          await mkdir(join(path, "profiles", "base"), { recursive: true });
          await mkdir(join(path, "profiles", "base-empty"), { recursive: true });
        } else await put(join(path, "database", "postgres-data", "PG_VERSION"), "18\n");
      } else await put(join(path, "x.txt"), input.key);
    }
    return plan;
  }

  it("places the golden cassettes with .cache/golden, whatever the plan's order (P5)", () => {
    const order = placementOf(planInputs(realPlan(), ["node_modules"]));
    const golden = order.findIndex((entry) => entry.input.key === "input:golden");
    for (const name of ["m2-s0n2", "m2-tpg1"]) {
      const at = order.findIndex((entry) => entry.input.key === `cassette:${name}`);
      expect(order[at]?.coveredBy).toBe("input:golden");
      expect(at).toBeGreaterThan(golden);
    }
    expect(order[golden]?.coveredBy).toBeNull();
  });

  it("provisions the real plan from an empty target in one pass (P5b)", async () => {
    const plan = await realFixture();
    expect(dryRun(plan, main, worktree, ["node_modules"]).missing).toEqual([]);
    const logs: string[] = [];
    const record = await provision(
      { mainRoot: main, worktree, plan, helperRoute: "b", refresh: false },
      ports({ log: (message) => logs.push(message) })
    );
    expect(logs).toContain("covered cassette:m2-s0n2: placed with input:golden");
    for (const name of ["m2-s0n2", "m2-tpg1"]) {
      const placed = join(worktree, ".cache", "golden", "cassettes", name);
      expect(existsSync(join(placed, "entries", "a.json"))).toBe(true);
      expect(existsSync(join(placed, name))).toBe(false);
      expect(record.cassettes[name]).toMatch(/^[0-9a-f]{64}$/u);
    }
    expect(Object.keys(record.bases).sort()).toEqual(Object.keys(plan.bases).sort());
  });

  it("refuses by rule an input inside another's tree that comes from elsewhere", () => {
    const inputs = planInputs(
      readRunPlan({
        ...fakePlan(),
        cassettes: { ...fakePlan().cassettes, "m2-s0n2": { root: ".cache/golden/cassettes" } },
        inputs: [{ id: "golden", path: ".cache/golden", kind: "tree", readBy: ["firstrun"] }]
      }),
      ["node_modules"]
    ).map((input) =>
      input.key === "cassette:m2-s0n2" ? { ...input, source: ".cache/elsewhere/m2-s0n2" } : input
    );
    expect(() => placementOf(inputs)).toThrow(/plan defect: cassette:m2-s0n2/u);
  });
});

describe("C8 after provisioning", () => {
  beforeEach(async () => {
    await provision(options(), ports());
  });

  it("a renderer-only commit leaves every digest and the newer-file scan unchanged", async () => {
    const before = await observe(worktree, readProvisioningRecord(worktree), plan(), ports());
    await writeFile(
      join(worktree, "apps", "desktop", "src", "renderer", "App.tsx"),
      "export const changed = 1;\n"
    );
    const after = await observe(
      worktree,
      readProvisioningRecord(worktree),
      plan(),
      ports({ gitHead: () => "b".repeat(40) })
    );
    expect(after.observation.provisioningDigests).toEqual(before.observation.provisioningDigests);
    expect(after.observation.newerFiles).toEqual([]);
    expect(after.problems).toEqual([]);
  });

  it("a patched node_modules file is a newer file", async () => {
    const file = join(worktree, "node_modules", "pkg", "index.js");
    await writeFile(file, "module.exports = 2;\n");
    const later = new Date(Date.now() + 60_000);
    await utimes(file, later, later);
    const result = await check(worktree, plan(), ports());
    expect(result.ok).toBe(false);
    expect(result.problems.join(" ")).toContain("node_modules/pkg/index.js");
  });

  it("a package version changed in place changes the node_modules digest", async () => {
    await writeFile(
      join(worktree, "node_modules", "pkg", "package.json"),
      JSON.stringify({ name: "pkg", version: "1.0.1" })
    );
    const { problems } = await observe(worktree, readProvisioningRecord(worktree), plan(), ports());
    expect(problems.some((problem) => problem.startsWith("node_modules: digest"))).toBe(true);
  });

  it("a hidden lockfile other than the commit's fails", async () => {
    await writeFile(join(worktree, "node_modules", ".package-lock.json"), lock("1.0.9"));
    const { problems } = await observe(worktree, readProvisioningRecord(worktree), plan(), ports());
    expect(problems.join(" ")).toContain("hidden lockfile");
  });

  it("a helper built from other sources fails", async () => {
    await writeFile(join(worktree, "native", "mlx-helper", "Sources", "main.swift"), "print(2)\n");
    const { problems } = await observe(worktree, readProvisioningRecord(worktree), plan(), ports());
    expect(problems.join(" ")).toContain("built from other sources");
  });

  it("a test-only helper change does not (D24: Tests and .md are not sources)", async () => {
    await writeFile(join(worktree, "native", "mlx-helper", "Tests", "t.swift"), "// changed\n");
    const { problems } = await observe(worktree, readProvisioningRecord(worktree), plan(), ports());
    expect(problems).toEqual([]);
  });

  it("a base validated on another helper is a C8 problem", async () => {
    const path = provisioningRecordPath(worktree);
    const record = JSON.parse(await readFile(path, "utf8"));
    record.bases.fr.ranker.runtimeBuild = "e".repeat(64);
    await writeFile(path, JSON.stringify(record));
    const { problems } = await observe(worktree, readProvisioningRecord(worktree), plan(), ports());
    expect(problems.join(" ")).toContain("re-provision (duty 1)");
  });
});

describe("pure parts", () => {
  it("helper sources leave out Tests and docs", () => {
    expect(
      helperSourceFiles([
        "native/mlx-helper/a.swift",
        "native/mlx-helper/Tests/b.swift",
        "native/mlx-helper/README.md",
        "x.ts"
      ])
    ).toEqual(["native/mlx-helper/a.swift"]);
  });

  it("the hidden lockfile check names each difference", () => {
    expect(hiddenLockfileCheck(lock("1.0.0"), lock("1.0.0")).matches).toBe(true);
    expect(hiddenLockfileCheck(null, lock("1.0.0")).differences).toEqual([
      "node_modules/.package-lock.json is absent"
    ]);
    expect(hiddenLockfileCheck(lock("1.0.1"), lock("1.0.0")).differences[0]).toContain(
      "version 1.0.1"
    );
  });

  it("a base's stored ranker validation carries only on the provisioned helper, named as the product names a build", async () => {
    const helper = "a".repeat(64);
    // What the product stores: `memora-mlx-helper@sha256:<hex>` (the real bases, read 2026-11-26).
    const row = {
      catalogId: "ranker",
      runtimeBuild: mlxHelperBuildName(helper),
      parityPassed: true
    };
    expect(rankerValidationOf("env-g", [row], helper)).toEqual({
      runtimeBuild: helper,
      parity: "passed"
    });
    expect(rankerValidationOf("env-g", [{ ...row, parityPassed: null }], helper).parity).toBe(
      "calibrated"
    );
    expect(() =>
      rankerValidationOf(
        "env-g",
        [{ ...row, runtimeBuild: mlxHelperBuildName("b".repeat(64)) }],
        helper
      )
    ).toThrow(
      /validated on helper bbbbbbbbbbbb, not the provisioned helper aaaaaaaaaaaa.*not wired \[I\]/u
    );
    // The bare digest is not the product's name of a build: not judged as equal, and said.
    expect(() => rankerValidationOf("env-g", [{ ...row, runtimeBuild: helper }], helper)).toThrow(
      /not a build name this rule knows/u
    );
    expect(() => rankerValidationOf("env-g", [{ ...row, runtimeBuild: null }], helper)).toThrow(
      /validated on no build: not a build name this rule knows/u
    );
    // A ranker validated on the GGUF runtime names no helper: it rides beside one that does, never alone.
    const gguf = {
      catalogId: "gguf-ranker",
      runtimeBuild: "node-llama-cpp@3.0.0+llama.cpp@b1/metal/prebuilt",
      parityPassed: true
    };
    expect(rankerValidationOf("env-g", [row, gguf], helper).runtimeBuild).toBe(helper);
    expect(() => rankerValidationOf("env-g", [gguf], helper)).toThrow(
      /no ranker validated on an MLX helper .*rankerRevalidation false/u
    );
    // One helper row on another build refuses the base even beside one on the provisioned build.
    expect(() =>
      rankerValidationOf(
        "env-g",
        [row, { ...row, catalogId: "second", runtimeBuild: mlxHelperBuildName("c".repeat(64)) }],
        helper
      )
    ).toThrow(/second validated on helper cccccccccccc/u);
    expect(() => rankerValidationOf("env-g", [{ ...row, parityPassed: false }], helper)).toThrow(
      /parity failed/u
    );
    // The name is the product's own: `mlxHelperBuild` of a file is this name of the file's sha256.
    const file = join(root, "helper-binary");
    await put(file, "bytes of a helper");
    expect(await mlxHelperBuild(file)).toBe(mlxHelperBuildName(await treeDigest(file)));
    expect(() => rankerValidationOf("env-g", [], helper)).toThrow(/rankerRevalidation false/u);
  });

  it("T241's drop verifier: ok, not applicable past 0068, or failed with its error", () => {
    const command = "verify";
    expect(readDropVerify('noise\n{"ok":true,"gate":{"passed":true}}\n', command)).toMatchObject({
      ok: true
    });
    expect(
      readDropVerify(
        '{"ok":false,"error":"the clone already holds 70 migrations (0068 is number 69): clone the base again"}',
        command
      )
    ).toMatchObject({ ok: true, detail: expect.stringContaining("not applicable") });
    expect(
      readDropVerify('{"ok":false,"error":"Refusing x: it has no database"}', command)
    ).toMatchObject({
      ok: false,
      detail: "Refusing x: it has no database"
    });
    expect(readDropVerify("npm ERR! missing script", command).ok).toBe(false);
  });

  it("a ProvisionError is what a refusal throws", () => {
    expect(new ProvisionError("x")).toBeInstanceOf(Error);
  });
});
