// Provisioning (T194b, exit-runs.md 7 duty 1, C8): with fake ports on a temporary main checkout
// and runner worktree. Nothing here starts a database, builds the helper or reads a real profile.
import { existsSync, readFileSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, rename, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { assertScratchProfilePath } from "../lib/profile-server.ts";
import {
  basesRoot,
  check,
  commandFailure,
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
  readDropVerify,
  readProvisioningRecord,
  requiredHelperBundle,
  revalidateBaseRanker,
  runLockRefusals,
  treeDigest,
  type ProvisionPorts,
  type RankerPreparation
} from "./provision.ts";
import { repoRoot } from "./negative-controls/support.ts";
import { fakeRevalidationRuntime, rankerRow, storedValidation } from "./ranker-fakes.ts";
import { holdMachineLock, provisionLockLine, type ProcessHooks } from "./ranker-revalidation.ts";
import { fakePlan } from "./run-fakes.ts";
import { readRunPlan } from "./run.ts";
import { writeProgress } from "./runlog.ts";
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
let nativeStatus: string;
let runLock: string[];
let lockFile: string;
let lockLog: string[];
/** No real process listener in a test: the hold's hooks are recorded, never fired. */
const quietHooks: ProcessHooks = {
  on: () => undefined,
  off: () => undefined,
  onExit: () => undefined,
  offExit: () => undefined,
  exit: () => undefined
};
const mainHead = "c".repeat(40);
const bundle = join("native", "mlx-helper", ".build", "release", requiredHelperBundle);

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
  nativeStatus = "";
  runLock = [];
  lockFile = join(root, "main-f2", "LOCAL_MODEL_BUSY");
  lockLog = [];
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
  await put(join(main, bundle, "Contents", "Info.plist"), "<plist/>");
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

/** What the port returns for a base whose ranker is validated on the helper `rankerSha` gives. */
const currentRanker = (helper: string): RankerPreparation => ({
  catalogId: "mlx-qwen3-reranker-0.6b",
  runtimeBuild: mlxHelperBuildName(rankerSha(helper)),
  runtimeBuildBefore: mlxHelperBuildName(rankerSha(helper)),
  revalidated: false,
  parity: "passed",
  pairs: null,
  durationMs: null,
  modelPath: null
});

function ports(overrides: Partial<ProvisionPorts> = {}): ProvisionPorts {
  return {
    gitHead: (cwd) => (cwd === main ? mainHead : commitA),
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
    revalidateRanker: async (_clone, helper) => currentRanker(helper),
    runLockProblems: () => runLock,
    takeMachineLock: async () => {
      const hold = await holdMachineLock({
        lockPath: lockFile,
        pid: process.pid,
        log: (message) => lockLog.push(message),
        isAlive: (pid) => pid === process.pid,
        hooks: quietHooks
      });
      lockLog.push("taken");
      return {
        release: async () => {
          const result = await hold.release();
          lockLog.push(`released ${result}`);
          return result;
        }
      };
    },
    pathStatus: () => nativeStatus,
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
    expect(dryRun(plan(), main, worktree, ["node_modules"], existsSync, "b").missing).toEqual([]);
    await rm(join(main, ".cache", "f6", "orec", "basej", "x", "profiles", "base-empty"), {
      recursive: true
    });
    const { missing } = dryRun(plan(), main, worktree, ["node_modules"], existsSync, "b");
    expect(missing.map((entry) => entry.input.key)).toEqual(["base:base-j"]);
    expect(missing[0]?.detail).toContain("base-empty");
  });
});

describe("provision", () => {
  it("refuses while a nightly run may be live, before anything else", async () => {
    runLock = ["the machine lock is held by a nightly run (nightly:I-01 pid 9 run I-01)"];
    status = "?? stray.txt";
    await expect(provision(options(), ports())).rejects.toThrow(
      /a nightly run may be live: the machine lock is held by a nightly run/u
    );
    expect(existsSync(join(worktree, "node_modules"))).toBe(false);
  });

  it("refuses at start on ANY existing machine lock line, placing and trashing nothing", async () => {
    await put(join(worktree, helperBinary), "an earlier attempt's binary");
    for (const [text, expected] of [
      [`journeys:J1 pid ${process.pid} run J1\n`, /a journeys run's line .*is alive/u],
      ["nightly:I-01 pid 4 run I-01\n", /a nightly run's line .*pid 4 is not alive/u],
      [
        "nightly-provision pid 999999 run nightly-provision\n",
        /an earlier provisioning's line .*pid 999999 is not alive: the line is stale and must be moved aside by hand/u
      ],
      ["T99 calibrate-placement\n", /T99's line .*names no pid/u],
      ["", /held: an empty file/u]
    ] as const) {
      await put(lockFile, text);
      await expect(provision({ ...options(true), helperRoute: "c" }, ports())).rejects.toThrow(
        expected
      );
      expect(readFileSync(lockFile, "utf8")).toBe(text);
      expect(existsSync(join(worktree, "node_modules"))).toBe(false);
      expect(existsSync(join(root, "Trash"))).toBe(false);
      expect(readFileSync(join(worktree, helperBinary), "utf8")).toBe(
        "an earlier attempt's binary"
      );
    }
    expect(calls).toEqual([]);
  });

  it("holds the lock from its start to the record and gives it back on success and on a refusal", async () => {
    let heldDuringBase = "";
    await provision(
      options(),
      ports({
        revalidateRanker: async (_clone, helper) => {
          heldDuringBase = readFileSync(lockFile, "utf8");
          return currentRanker(helper);
        }
      })
    );
    expect(heldDuringBase).toBe(`${provisionLockLine(process.pid)}\n`);
    expect(existsSync(lockFile)).toBe(false);
    expect(lockLog).toEqual(["taken", "released removed"]);
    lockLog = [];
    await expect(
      provision(
        options(true),
        ports({
          revalidateRanker: async () => {
            throw new ProvisionError("fr: the base refused");
          }
        })
      )
    ).rejects.toThrow(/the base refused/u);
    expect(existsSync(lockFile)).toBe(false);
    expect(lockLog).toEqual(["taken", "released removed"]);
    // A dirty worktree refuses under the lock too, and gives it back.
    lockLog = [];
    status = "?? stray.txt";
    await expect(provision(options(), ports())).rejects.toThrow(/not clean/u);
    expect(lockLog).toEqual(["taken", "released removed"]);
  });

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
      metallibSha256: metallibSha,
      bundles: [requiredHelperBundle],
      mainCheckout: { head: mainHead, nativeClean: true }
    });
    expect(record.bases.fr).toMatchObject({
      preparedAt: commitA,
      ranker: { runtimeBuild: mlxHelperBuildName(helperShaSeen as string), parity: "passed" }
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
        "helperBundles",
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
    const tracked = [
      "native/mlx-helper/Package.swift",
      "native/mlx-helper/Sources/main.swift",
      "native/mlx-helper/Tests/t.swift"
    ];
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
      expect(record.helper).toMatchObject({
        route: "c",
        sha256: helperShaSeen,
        mainCheckout: { head: mainHead, nativeClean: true }
      });
      expect(record.bases.fr?.ranker).toEqual(currentRanker(helperShaSeen as string));
      expect(await check(worktree, plan(), ports())).toEqual({ ok: true, problems: [] });
    });

    it("refuses a main checkout whose native/ has changes, before anything is placed", async () => {
      nativeStatus = " M native/mlx-helper/Sources/main.swift";
      await expect(provision(routeC(), ports())).rejects.toThrow(
        /main checkout's native\/ has changes .*route \(c\) takes its build only from a native\/ with none/u
      );
      expect(existsSync(join(worktree, "node_modules"))).toBe(false);
    });

    it("says a missing main build in the dry run, before anything is placed or moved to the Trash", async () => {
      await rm(join(main, helperBinary));
      await put(join(worktree, helperBinary), "an earlier attempt's binary");
      const { missing } = dryRun(plan(), main, worktree, ["node_modules"], existsSync, "c");
      expect(missing.map((entry) => entry.input.key)).toEqual(["helper"]);
      expect(missing[0]?.detail).toContain(join(main, helperBinary));
      await expect(provision(routeC(), ports())).rejects.toThrow(/missing inputs: helper/u);
      expect(existsSync(join(worktree, "node_modules"))).toBe(false);
      expect(existsSync(join(root, "Trash"))).toBe(false);
      expect(readFileSync(join(worktree, helperBinary), "utf8")).toBe(
        "an earlier attempt's binary"
      );
    });

    it("the dry run names the route: (c) the main checkout's build, (b) the worktree's sources", () => {
      const line = (route: "b" | "c") =>
        dryRun(plan(), main, worktree, ["node_modules"], existsSync, route).entries.find(
          (entry) => entry.input.key === "helper"
        );
      expect(line("c")).toMatchObject({
        present: true,
        path: join(main, "native", "mlx-helper", ".build", "release")
      });
      expect(line("c")?.detail).toMatch(/route \(c\): the main checkout's build, cloned/u);
      expect(line("b")?.detail).toMatch(/route \(b\): built in the worktree/u);
    });

    it("refuses a cloned build whose resource bundles are not the main checkout's", async () => {
      const real = ports();
      const tampering = ports({
        clone: async (from, to) => {
          await real.clone(from, to);
          if (to.endsWith(join("mlx-helper", ".build")))
            await put(join(worktree, bundle, "Contents", "Info.plist"), "<plist>changed</plist>");
        }
      });
      await expect(provision(routeC(), tampering)).rejects.toThrow(
        /resource bundles .* are not the main checkout's/u
      );
    });

    it("turns a tracked helper source missing from the main checkout into a refusal", async () => {
      await rm(join(main, "native", "mlx-helper", "Sources", "main.swift"));
      await expect(provision(routeC(), ports({ gitTracked: () => tracked }))).rejects.toThrow(
        /main\.swift is tracked but missing from that working tree/u
      );
    });

    it("a main-checkout helper the bases do not name ends in a re-validation, never a silent pass", async () => {
      const seen: string[] = [];
      const revalidating = (fails: boolean) =>
        ports({
          revalidateRanker: async (clone, helper) => {
            const runtime = fakeRevalidationRuntime({
              rows: [rankerRow(await storedValidation("5".repeat(64)))],
              helperSha256: helper,
              smokeFails: fails
            });
            // Under the provisioning's lock, held since its start: the re-validation takes none.
            expect(readFileSync(lockFile, "utf8")).toBe(`${provisionLockLine(process.pid)}\n`);
            const ranker = await revalidateBaseRanker(clone, helper, runtime, {
              lockHeldByCaller: true
            });
            seen.push(...runtime.events);
            return ranker;
          }
        });
      const record = await provision(routeC(), revalidating(false));
      expect(seen).toContain("validate");
      expect(seen.filter((event) => event.startsWith("lock"))).toEqual([]);
      expect(record.bases.fr?.ranker).toMatchObject({
        runtimeBuild: mlxHelperBuildName(helperShaSeen as string),
        runtimeBuildBefore: mlxHelperBuildName("5".repeat(64)),
        revalidated: true,
        parity: "baseline",
        pairs: 64
      });
      await expect(provision(routeC(true), revalidating(true))).rejects.toThrow(
        /did not pass: .*rankerSmokeFailed/u
      );
      // A base that refused: the provisioning gave its lock back.
      expect(existsSync(lockFile)).toBe(false);
      expect(lockLog.at(-1)).toBe("released removed");
    });

    it("a base holding a GGUF validation refuses: the rule does not check the GGUF runtime's build", async () => {
      const gguf = ports({
        revalidateRanker: async (clone, helper) =>
          revalidateBaseRanker(
            clone,
            helper,
            fakeRevalidationRuntime({
              rows: [
                rankerRow({
                  ...(await storedValidation(helper)),
                  runtime: "gguf",
                  runtimeBuild: "node-llama-cpp@3.19.0+llama.cpp@b7000/metal/prebuilt"
                })
              ],
              helperSha256: helper
            })
          )
      });
      await expect(provision(routeC(), gguf)).rejects.toThrow(
        /does not check the GGUF runtime's build/u
      );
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
        /tracked source files differ between the main checkout's working tree .*and the worktree's/u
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
    expect(dryRun(plan, main, worktree, ["node_modules"], existsSync, "b").missing).toEqual([]);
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

  it("a base validated on another helper is a C8 problem (the record, by the product's build name)", async () => {
    const path = provisioningRecordPath(worktree);
    const record = JSON.parse(await readFile(path, "utf8"));
    expect(await check(worktree, plan(), ports())).toEqual({ ok: true, problems: [] });
    record.bases.fr.ranker.runtimeBuild = mlxHelperBuildName("e".repeat(64));
    await writeFile(path, JSON.stringify(record));
    const { problems } = await observe(worktree, readProvisioningRecord(worktree), plan(), ports());
    expect(problems.join(" ")).toContain("re-provision (duty 1)");
    // The bare digest is not the product's build name either.
    record.bases.fr.ranker.runtimeBuild = record.helper.sha256;
    await writeFile(path, JSON.stringify(record));
    const bare = await observe(worktree, readProvisioningRecord(worktree), plan(), ports());
    expect(bare.problems.join(" ")).toContain("re-provision (duty 1)");
  });

  it("a resource bundle beside the helper gone or changed is a C8 problem", async () => {
    await writeFile(join(worktree, bundle, "Contents", "Info.plist"), "<plist>changed</plist>");
    const changed = await check(worktree, plan(), ports());
    expect(changed.problems.join(" ")).toContain("helperBundles: digest");
    await rm(join(worktree, bundle), { recursive: true });
    const gone = await check(worktree, plan(), ports());
    expect(gone.problems.join(" ")).toContain(`${requiredHelperBundle} is absent`);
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

  it("a failed command shows its exit status and the tails of its stdout and stderr", () => {
    const error = Object.assign(new Error("Command failed"), {
      status: 1,
      stdout: Array.from({ length: 40 }, (_, index) => `out ${index}`).join("\n"),
      stderr: "error: no such module 'MLX'\n"
    });
    const message = commandFailure("swift", ["build", "-c", "release"], error).message;
    expect(message).toMatch(/^swift build -c release exited 1\n/u);
    expect(message).toContain("out 39");
    expect(message).not.toContain("out 14\n");
    expect(message).toContain("error: no such module 'MLX'");
    expect(commandFailure("cp", [], { signal: "SIGKILL" }).message).toContain("ended by SIGKILL");
  });

  it("the run lock: a nightly holder, a live run folder or a held run-log lock refuses; another task's lock does not", async () => {
    const logDir = join(root, "nightly");
    const liveness = { isAlive: (pid: number) => pid === process.pid };
    expect(runLockRefusals({ logDir, lockText: null, liveness })).toEqual([]);
    expect(runLockRefusals({ logDir, lockText: "T99 pid 9 run T99\n", liveness })).toEqual([]);
    expect(
      runLockRefusals({ logDir, lockText: "nightly:I-01 pid 9 run I-01\n", liveness }).join(" ")
    ).toContain("held by a nightly run (nightly:I-01 pid 9 run I-01)");
    await writeProgress(join(logDir, "I-01"), {
      schema: "memora-nightly-progress/v1",
      runId: "I-01",
      kind: "informational",
      commit: commitA,
      pid: process.pid,
      startedAt: new Date(Date.now() - 60_000).toISOString(),
      heartbeatAt: new Date().toISOString(),
      build: "not-started",
      locked: false,
      steps: []
    });
    expect(runLockRefusals({ logDir, lockText: null, liveness }).join(" ")).toContain(
      "live-run: run I-01 is still running"
    );
    await writeFile(
      join(logDir, "runs.jsonl.lock"),
      `pid ${process.pid} ${new Date().toISOString()}\n`
    );
    expect(runLockRefusals({ logDir, lockText: null, liveness }).join(" ")).toContain("log-lock");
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
