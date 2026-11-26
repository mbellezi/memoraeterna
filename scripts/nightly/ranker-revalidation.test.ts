// The no-app ranker re-validation (T194c) through its runtime port, with the fake of
// `ranker-fakes.ts` (written from `AiService.executeRankerValidation`). Nothing here runs a model,
// a helper or a database.
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { mlxHelperBuild, localModelSeedDirectories } from "@app/ai";
import type { PgPool } from "@app/db";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ProvisionError } from "./provision-error.ts";
import {
  fakeRevalidationRuntime,
  hex,
  rankerCatalogId,
  rankerRow,
  storedValidation
} from "./ranker-fakes.ts";
import {
  assertCloneInsideBases,
  basesRoot,
  cleanupBoundMs,
  forcedExit,
  holdMachineLock,
  installSignalGuard,
  isOwnHelper,
  judgeRankers,
  mlxHelperBuildName,
  parityClassOf,
  provisionLockLine,
  provisionLockOwner,
  realRevalidationRuntime,
  revalidateBaseRanker,
  takeMachineLock,
  unpinnedWeights,
  type ProcessHooks,
  type SignalGuardHooks
} from "./ranker-revalidation.ts";
import { releaseLineSync } from "./lock.ts";

const provisioned = hex("7");
const old = hex("5");

describe("judgeRankers: what a base holds", () => {
  it("a validation on the provisioned helper is current; on another helper it is to be re-run", async () => {
    const current = judgeRankers(
      "env-g",
      [rankerRow(await storedValidation(provisioned))],
      mlxHelperBuildName(provisioned)
    );
    expect(current.current).toBe(true);
    const stale = judgeRankers(
      "env-g",
      [rankerRow(await storedValidation(old))],
      mlxHelperBuildName(provisioned)
    );
    expect(stale.current).toBe(false);
    expect(stale.validation.runtimeBuild).toBe(mlxHelperBuildName(old));
  });

  it("refuses a base with no validated ranker", () => {
    expect(() =>
      judgeRankers("env-g", [rankerRow(undefined)], mlxHelperBuildName(provisioned))
    ).toThrow(/no validated ranker .*rankerRevalidation false/u);
  });

  it("refuses a validation bound to the GGUF runtime: its build is not checked, so never let through", async () => {
    const gguf = {
      ...(await storedValidation(provisioned)),
      runtime: "gguf",
      runtimeBuild: "node-llama-cpp@3.19.0+llama.cpp@b7000/metal/prebuilt"
    };
    const mlx = rankerRow(await storedValidation(provisioned));
    const ggufRow = rankerRow(gguf, {
      id: "00000000-0000-4000-8000-000000000002",
      catalogId: "gguf-qwen3-reranker-0.6b-q8-0"
    });
    for (const rows of [[ggufRow], [mlx, ggufRow]])
      expect(() => judgeRankers("env-g", rows, mlxHelperBuildName(provisioned))).toThrow(
        /gguf-qwen3-reranker-0\.6b-q8-0 validated on node-llama-cpp@.*does not check the GGUF runtime's build/u
      );
  });

  it("refuses a build of another shape (the bare digest, none) and two rankers on helpers", async () => {
    const valid = await storedValidation(provisioned);
    const build = mlxHelperBuildName(provisioned);
    expect(() =>
      judgeRankers("env-g", [rankerRow({ ...valid, runtimeBuild: provisioned })], build)
    ).toThrow(/not a build name this rule knows/u);
    expect(() => judgeRankers("env-g", [rankerRow({ smoke: valid.smoke })], build)).toThrow(
      /validated on no build: not a build name/u
    );
    expect(() =>
      judgeRankers(
        "env-g",
        [rankerRow(valid), rankerRow(valid, { id: "x", catalogId: "second" })],
        build
      )
    ).toThrow(/one ranker per base/u);
  });

  it("refuses a validation the product would not read for its catalog entry (another revision)", async () => {
    const valid = await storedValidation(old);
    expect(() =>
      judgeRankers(
        "env-g",
        [rankerRow({ ...valid, revision: "another-revision" })],
        mlxHelperBuildName(provisioned)
      )
    ).toThrow(/not one the product reads for its catalog entry/u);
  });

  it("refuses a current validation whose parity failed, and a stale one the app would not re-run", async () => {
    const failed = await storedValidation(provisioned, "failed");
    const stale = await storedValidation(old);
    expect(() =>
      judgeRankers("env-g", [rankerRow(failed)], mlxHelperBuildName(provisioned))
    ).toThrow(/parity failed .*uncalibrated/u);
    expect(() =>
      judgeRankers(
        "env-g",
        [rankerRow(stale, { status: "failed" })],
        mlxHelperBuildName(provisioned)
      )
    ).toThrow(/cannot be re-validated: status failed/u);
    expect(() =>
      judgeRankers(
        "env-g",
        [rankerRow(stale, { managedPath: null })],
        mlxHelperBuildName(provisioned)
      )
    ).toThrow(/no managed path/u);
  });

  it("the build name is the product's own (`mlxHelperBuild` of the helper file)", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ranker-build-"));
    try {
      const file = join(dir, "memora-mlx-helper");
      await writeFile(file, "bytes of a helper");
      const { createHash } = await import("node:crypto");
      const sha = createHash("sha256").update("bytes of a helper").digest("hex");
      expect(await mlxHelperBuild(file)).toBe(mlxHelperBuildName(sha));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("parityClassOf", () => {
  it("names a validation with no parity unchecked, its own first baseline baseline, a failed one failed", async () => {
    expect(parityClassOf(await storedValidation(old, "none"))).toBe("unchecked");
    expect(parityClassOf(await storedValidation(old, "own"))).toBe("baseline");
    expect(parityClassOf(await storedValidation(old, "failed"))).toBe("failed");
  });
});

describe("revalidateBaseRanker", () => {
  it("does not re-run a ranker validated on the provisioned helper, and takes no lock", async () => {
    const runtime = fakeRevalidationRuntime({
      rows: [rankerRow(await storedValidation(provisioned, "own"))],
      helperSha256: provisioned
    });
    expect(await revalidateBaseRanker("env-g", provisioned, runtime)).toEqual({
      catalogId: rankerCatalogId,
      runtimeBuild: mlxHelperBuildName(provisioned),
      runtimeBuildBefore: mlxHelperBuildName(provisioned),
      revalidated: false,
      parity: "baseline",
      pairs: null,
      durationMs: null,
      modelPath: null
    });
    expect(runtime.events).toEqual([]);
  });

  it("re-runs the product's validation of a ranker validated on an old helper (env-g: no parity before)", async () => {
    const before = rankerRow(await storedValidation(old, "none"));
    const runtime = fakeRevalidationRuntime({ rows: [before], helperSha256: provisioned });
    const ranker = await revalidateBaseRanker("env-g", provisioned, runtime);
    expect(ranker).toEqual({
      catalogId: rankerCatalogId,
      runtimeBuild: mlxHelperBuildName(provisioned),
      runtimeBuildBefore: mlxHelperBuildName(old),
      revalidated: true,
      // No earlier baseline applied: the run's scores became the install's baseline, nothing compared.
      parity: "baseline",
      pairs: 64,
      durationMs: 4_000,
      modelPath: "/w/.cache/models/qwen3-reranker-0.6b-mlx"
    });
    // The guard is on before the lock is written and stays until the lock is given back.
    expect(runtime.events).toEqual([
      "guard",
      "lock (guarded)",
      "point",
      "validate",
      "end",
      "restore path",
      "release (guarded)",
      "unguard"
    ]);
    const row = runtime.rows[0]!;
    // Stored as the app stores it, the row's own folder written back, the rest of its metadata kept.
    expect(row.managedPath).toBe(before.managedPath);
    expect(row.metadata.kept).toBe("yes");
    expect((row.metadata.decideValidation as { runtimeBuild: string }).runtimeBuild).toBe(
      mlxHelperBuildName(provisioned)
    );
    expect(runtime.lockHeldNow()).toBe(false);
    expect(runtime.helperRunning()).toBe(false);
    expect(runtime.guardInstalled()).toBe(false);
  });

  it("compares with the stored baseline (env-g-local-m2b) and passes within the tolerance", async () => {
    const runtime = fakeRevalidationRuntime({
      rows: [rankerRow(await storedValidation(old, "own"))],
      helperSha256: provisioned,
      drift: 0.1
    });
    const ranker = await revalidateBaseRanker("env-g-local-m2b", provisioned, runtime);
    expect(ranker).toMatchObject({ revalidated: true, parity: "passed", pairs: 64 });
    const parity = (
      runtime.rows[0]!.metadata.decideValidation as {
        parity: { baseline: { runtimeBuild: string }; maxDelta: number };
      }
    ).parity;
    expect(parity.baseline.runtimeBuild).toBe(mlxHelperBuildName(old));
    expect(parity.maxDelta).toBeCloseTo(0.1, 6);
  });

  it("refuses a drift beyond the tolerance and leaves the stored row as it was", async () => {
    const before = rankerRow(await storedValidation(old, "own"));
    const runtime = fakeRevalidationRuntime({
      rows: [before],
      helperSha256: provisioned,
      drift: 0.5
    });
    await expect(revalidateBaseRanker("env-g-local-m2b", provisioned, runtime)).rejects.toThrow(
      /did not pass: .*parity failed .*the base's stored row is as it was/u
    );
    expect(runtime.rows[0]).toEqual(before);
    expect(runtime.events).toContain("restore all");
    expect(runtime.lockHeldNow()).toBe(false);
    expect(runtime.helperRunning()).toBe(false);
  });

  it("a failed smoke test refuses the base; the validation the product voided is written back", async () => {
    const before = rankerRow(await storedValidation(old));
    const runtime = fakeRevalidationRuntime({
      rows: [before],
      helperSha256: provisioned,
      smokeFails: true
    });
    await expect(revalidateBaseRanker("env-g", provisioned, runtime)).rejects.toThrow(
      /errors\.localModels\.rankerSmokeFailed.*stored row is as it was/u
    );
    expect(runtime.rows[0]).toEqual(before);
    expect(runtime.lockHeldNow()).toBe(false);
    expect(runtime.helperRunning()).toBe(false);
  });

  it("a validation that throws before scoring still ends the helper, restores and releases", async () => {
    const before = rankerRow(await storedValidation(old));
    const runtime = fakeRevalidationRuntime({
      rows: [before],
      helperSha256: provisioned,
      validateThrows: new Error("errors.localModels.runtimeFailed: spawn_failed")
    });
    await expect(revalidateBaseRanker("env-g", provisioned, runtime)).rejects.toThrow(
      ProvisionError
    );
    expect(runtime.rows[0]).toEqual(before);
    expect(runtime.events.slice(-4)).toEqual([
      "end",
      "restore all",
      "release (guarded)",
      "unguard"
    ]);
  });

  it("a signal during the validation cancels it: helper ended, row as it was, lock released", async () => {
    const before = rankerRow(await storedValidation(old));
    const runtime = fakeRevalidationRuntime({
      rows: [before],
      helperSha256: provisioned,
      signalDuring: "SIGTERM"
    });
    await expect(revalidateBaseRanker("env-g", provisioned, runtime)).rejects.toThrow(
      /cancelled by SIGTERM; the base's stored row is as it was/u
    );
    expect(runtime.rows[0]).toEqual(before);
    expect(runtime.lockHeldNow()).toBe(false);
    expect(runtime.helperRunning()).toBe(false);
    expect(runtime.guardInstalled()).toBe(false);
  });

  it("a helper left alive after its bound refuses the base even when the validation passed", async () => {
    const before = rankerRow(await storedValidation(old));
    const runtime = fakeRevalidationRuntime({
      rows: [before],
      helperSha256: provisioned,
      aliveAfter: [4242]
    });
    await expect(revalidateBaseRanker("env-g", provisioned, runtime)).rejects.toThrow(
      /cleanup did not: helper process\(es\) 4242 still alive/u
    );
    expect(runtime.rows[0]).toEqual(before);
    expect(runtime.lockHeldNow()).toBe(false);
  });

  it("a held machine lock refuses before anything is pointed or run", async () => {
    const runtime = fakeRevalidationRuntime({
      rows: [rankerRow(await storedValidation(old))],
      helperSha256: provisioned,
      lockHeld: true
    });
    await expect(revalidateBaseRanker("env-g", provisioned, runtime)).rejects.toThrow(
      /lock is held/u
    );
    // The guard went on first and came off with the refusal; nothing else ran.
    expect(runtime.events).toEqual(["guard", "unguard"]);
    expect(runtime.guardInstalled()).toBe(false);
  });

  it("under a lock the caller holds, takes and releases none (said by the caller)", async () => {
    const runtime = fakeRevalidationRuntime({
      rows: [rankerRow(await storedValidation(old))],
      helperSha256: provisioned
    });
    await expect(
      revalidateBaseRanker("env-g", provisioned, runtime, { lockHeldByCaller: true })
    ).resolves.toMatchObject({ revalidated: true });
    expect(runtime.events).toEqual([
      "guard",
      "point",
      "validate",
      "end",
      "restore path",
      "unguard"
    ]);
  });

  it("a release that did not remove the lock refuses the base, even after a passing validation", async () => {
    for (const result of ["absent", "not-ours", "extra-lines"] as const) {
      const runtime = fakeRevalidationRuntime({
        rows: [rankerRow(await storedValidation(old))],
        helperSha256: provisioned,
        releaseResult: result
      });
      await expect(revalidateBaseRanker("env-g", provisioned, runtime)).rejects.toThrow(
        new RegExp(`cleanup did not: the machine lock's release read ${result}, not removed`, "u")
      );
      expect(runtime.guardInstalled()).toBe(false);
    }
  });

  it("a GGUF validation refuses before any lock or validation", async () => {
    const runtime = fakeRevalidationRuntime({
      rows: [
        rankerRow({
          ...(await storedValidation(old)),
          runtime: "gguf",
          runtimeBuild: "node-llama-cpp@3.19.0+llama.cpp@b7000/metal/prebuilt"
        })
      ],
      helperSha256: provisioned
    });
    await expect(revalidateBaseRanker("env-g", provisioned, runtime)).rejects.toThrow(
      /does not check the GGUF runtime's build/u
    );
    expect(runtime.events).toEqual([]);
  });
});

describe("takeMachineLock", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "ranker-lock-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("writes its line when the lock is absent, refuses a held one without waiting, releases only its own", async () => {
    const lock = join(dir, "f2", "LOCAL_MODEL_BUSY");
    const release = await takeMachineLock(lock, 123);
    expect(readFileSync(lock, "utf8")).toBe(
      `${provisionLockOwner} pid 123 run ${provisionLockOwner}\n`
    );
    await expect(takeMachineLock(lock, 456)).rejects.toThrow(
      /is held: an earlier provisioning's line \(nightly-provision pid 123 run nightly-provision\)/u
    );
    expect(await release()).toBe("removed");
    expect(existsSync(lock)).toBe(false);
    // Taken again, then replaced by another holder's line at the same path: the release leaves it.
    const second = await takeMachineLock(lock, 123);
    await writeFile(lock, "T99 pid 9 run T99\n");
    expect(await second()).toBe("not-ours");
    expect(readFileSync(lock, "utf8")).toBe("T99 pid 9 run T99\n");
  });

  it("refuses ANY existing line, naming whose it is and what to do", async () => {
    const lock = join(dir, "LOCAL_MODEL_BUSY");
    const dead = () => false;
    for (const [text, expected] of [
      [`journeys:J1 pid ${process.pid} run J1\n`, /a journeys run's line .*pid \d+ is alive/u],
      ["nightly:I-01 pid 4 run I-01\n", /a nightly run's line .*pid 4 is not alive/u],
      [
        `${provisionLockOwner} pid 77 run ${provisionLockOwner}\n`,
        /an earlier provisioning's line .*pid 77 is not alive: the line is stale and must be moved aside by hand/u
      ],
      ["T99 calibrate\n", /T99's line .*names no pid/u],
      ["", /held: an empty file/u]
    ] as const) {
      await writeFile(lock, text);
      await expect(
        takeMachineLock(lock, 5, (pid) => pid === process.pid || dead())
      ).rejects.toThrow(expected);
      expect(readFileSync(lock, "utf8")).toBe(text);
    }
  });
});

describe("the signal guard and its forced exit", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "ranker-guard-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  /** Signal hooks that record the handlers and the scheduled forced exit, run by the test. */
  function fakeGuardHooks() {
    const handlers = new Map<string, (signal: NodeJS.Signals) => void>();
    let scheduled: { run: () => void; ms: number; cancelled: boolean } | null = null;
    const hooks: SignalGuardHooks = {
      on: (signal, handler) => handlers.set(signal, handler),
      off: (signal) => handlers.delete(signal),
      schedule: (run, ms) => {
        const entry = { run, ms, cancelled: false };
        scheduled = entry;
        return () => {
          entry.cancelled = true;
        };
      }
    };
    return { hooks, handlers, scheduled: () => scheduled };
  }

  it("the first signal cancels and arms the forced exit; later ones are ignored; removal disarms it", () => {
    const fake = fakeGuardHooks();
    const seen: string[] = [];
    const remove = installSignalGuard({
      onSignal: (signal) => seen.push(`signal ${signal}`),
      forcedExit: (signal) => seen.push(`forced ${signal}`),
      log: (message) => seen.push(message),
      hooks: fake.hooks
    });
    expect([...fake.handlers.keys()].sort()).toEqual(["SIGHUP", "SIGINT", "SIGTERM"]);
    fake.handlers.get("SIGTERM")?.("SIGTERM");
    fake.handlers.get("SIGINT")?.("SIGINT");
    expect(seen).toEqual(["signal SIGTERM", "SIGINT during the cleanup: ignored"]);
    expect(fake.scheduled()?.ms).toBe(cleanupBoundMs);
    fake.scheduled()?.run();
    expect(seen.at(-1)).toBe("forced SIGTERM");
    remove();
    expect(fake.handlers.size).toBe(0);
    expect(fake.scheduled()?.cancelled).toBe(true);
  });

  it("the forced exit gives the lock back synchronously, only while it is exactly its line, before exiting", async () => {
    const lock = join(dir, "LOCAL_MODEL_BUSY");
    const line = provisionLockLine(4321);
    const run = (text: string) => {
      const steps: string[] = [];
      forcedExit("env-g", "SIGTERM", {
        killHelpers: () => steps.push("kill"),
        releaseLock: () => {
          const result = releaseLineSync(lock, line);
          steps.push(`release ${result}`);
          return result;
        },
        stopServer: () => steps.push("stop server"),
        log: (message) => steps.push(message),
        exit: (code) => steps.push(`exit ${code} lock ${existsSync(lock) ? "kept" : "gone"}`)
      });
      return { steps, text };
    };
    await writeFile(lock, `${line}\n`);
    const own = run(`${line}\n`);
    expect(own.steps.filter((step) => !step.includes("overran"))).toEqual([
      "kill",
      "release removed",
      "stop server",
      "exit 143 lock gone"
    ]);
    // Another holder's line at the same path: left as it is, said, and the exit still happens.
    await writeFile(lock, "journeys:J1 pid 1 run J1\n");
    const other = run("");
    expect(other.steps).toContain("release not-ours");
    expect(other.steps.some((step) => /lock release read not-ours/u.test(step))).toBe(true);
    expect(other.steps.at(-1)).toBe("exit 143 lock kept");
    expect(readFileSync(lock, "utf8")).toBe("journeys:J1 pid 1 run J1\n");
  });

  it("a step of the forced exit that throws does not stop the release nor the exit", () => {
    const steps: string[] = [];
    forcedExit("env-g", "SIGINT", {
      killHelpers: () => {
        throw new Error("ps failed");
      },
      releaseLock: () => {
        steps.push("release");
        return "removed";
      },
      stopServer: () => undefined,
      log: (message) => steps.push(message),
      exit: (code) => steps.push(`exit ${code}`)
    });
    expect(steps[0]).toMatch(/could not kill the helpers: ps failed/u);
    expect(steps).toContain("release");
    expect(steps.at(-1)).toBe("exit 130");
  });
});

describe("holdMachineLock: the provisioning's lock for its whole run", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "ranker-hold-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  function fakeProcess() {
    const signals = new Map<string, (signal: NodeJS.Signals) => void>();
    const exits = new Set<() => void>();
    const codes: number[] = [];
    const hooks: ProcessHooks = {
      on: (signal, handler) => signals.set(signal, handler),
      off: (signal) => signals.delete(signal),
      onExit: (handler) => exits.add(handler),
      offExit: (handler) => exits.delete(handler),
      exit: (code) => {
        codes.push(code);
        for (const handler of exits) handler();
      }
    };
    return { hooks, signals, exits, codes };
  }

  it("a signal gives the lock back and exits, unless an inner guard took the signals", async () => {
    const lock = join(dir, "LOCAL_MODEL_BUSY");
    const fake = fakeProcess();
    const hold = await holdMachineLock({
      lockPath: lock,
      pid: 77,
      log: () => undefined,
      hooks: fake.hooks
    });
    expect(readFileSync(lock, "utf8")).toBe(`${provisionLockLine(77)}\n`);
    const undefer = hold.deferSignals();
    fake.signals.get("SIGTERM")?.("SIGTERM");
    expect(fake.codes).toEqual([]);
    expect(existsSync(lock)).toBe(true);
    undefer();
    fake.signals.get("SIGINT")?.("SIGINT");
    expect(fake.codes).toEqual([130]);
    expect(existsSync(lock)).toBe(false);
  });

  it("the exit listener releases only its own line; release() removes the hooks when done", async () => {
    const lock = join(dir, "LOCAL_MODEL_BUSY");
    const fake = fakeProcess();
    await holdMachineLock({ lockPath: lock, pid: 77, log: () => undefined, hooks: fake.hooks });
    await writeFile(lock, "journeys:J1 pid 1 run J1\n");
    for (const handler of fake.exits) handler();
    expect(readFileSync(lock, "utf8")).toBe("journeys:J1 pid 1 run J1\n");
    await rm(lock);
    const again = fakeProcess();
    const hold = await holdMachineLock({
      lockPath: lock,
      pid: 78,
      log: () => undefined,
      hooks: again.hooks
    });
    expect(await hold.release()).toBe("removed");
    expect(again.signals.size).toBe(0);
    expect(again.exits.size).toBe(0);
  });
});

describe("isOwnHelper: the pid filter of the kill loop and of the forced exit", () => {
  const helper = "/w/native/mlx-helper/.build/release/memora-mlx-helper";
  const realpath = (path: string) =>
    path === "/link/memora-mlx-helper" ? helper : path.startsWith("/") ? path : null;

  it("needs this process as parent and the helper's real path as executable, exactly", () => {
    expect(isOwnHelper({ ppid: 10, executable: helper }, 10, helper, realpath)).toBe(true);
    expect(
      isOwnHelper({ ppid: 10, executable: "/link/memora-mlx-helper" }, 10, helper, realpath)
    ).toBe(true);
    // The same executable under another parent: someone else's helper.
    expect(isOwnHelper({ ppid: 11, executable: helper }, 10, helper, realpath)).toBe(false);
    // A path that only begins with the helper's, and a process that merely names it in its arguments.
    expect(isOwnHelper({ ppid: 10, executable: `${helper}-old` }, 10, helper, realpath)).toBe(
      false
    );
    expect(
      isOwnHelper({ ppid: 10, executable: `/usr/bin/env ${helper}` }, 10, helper, realpath)
    ).toBe(false);
    expect(isOwnHelper({ ppid: 10, executable: "/bin/zsh" }, 10, helper, realpath)).toBe(false);
  });
});

describe("the real runtime's checks before it runs anything", () => {
  let dir: string;
  let worktree: string;
  const noDatabase = {
    query: async () => {
      throw new Error("no database in this test");
    }
  } as unknown as PgPool;
  beforeEach(async () => {
    dir = realpathSync(await mkdtemp(join(tmpdir(), "ranker-real-")));
    worktree = join(dir, "worktree");
    await mkdir(join(basesRoot(worktree), "env-g"), { recursive: true });
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });
  const runtimeFor = (clone: string, allowedTestProfile?: string) =>
    realRevalidationRuntime({
      base: "env-g",
      pool: noDatabase,
      worktree,
      userDataPath: clone,
      lockPath: join(dir, "LOCAL_MODEL_BUSY"),
      log: () => undefined,
      ...(allowedTestProfile === undefined ? {} : { allowedTestProfile })
    });

  it("accepts a clone strictly inside basesRoot and refuses one outside, the root itself or a symlink out", async () => {
    expect(assertCloneInsideBases(worktree, join(basesRoot(worktree), "env-g"))).toBe(
      join(basesRoot(worktree), "env-g")
    );
    const outside = join(dir, "profiles", "env-g");
    await mkdir(outside, { recursive: true });
    await symlink(outside, join(basesRoot(worktree), "escape"));
    for (const clone of [outside, basesRoot(worktree), join(basesRoot(worktree), "escape")])
      expect(() => assertCloneInsideBases(worktree, clone)).toThrow(
        /is not strictly inside .*nightly-bases/u
      );
    // The real runtime refuses at construction, before anything is pointed or started.
    expect(() => runtimeFor(outside)).toThrow(/is not strictly inside/u);
    expect(() => runtimeFor(join(basesRoot(worktree), "env-g"))).not.toThrow();
  });

  it("lets the night test's profile through only by its own allowance, for that very folder", async () => {
    const profile = join(dir, "night-profile");
    await mkdir(profile);
    expect(() => runtimeFor(profile)).toThrow(/is not strictly inside/u);
    expect(() => runtimeFor(profile, profile)).not.toThrow();
    expect(() => runtimeFor(profile, join(dir, "another"))).toThrow(
      /not the night test's allowed profile/u
    );
  });

  it("refuses a model folder holding a weight file the catalog entry does not pin, naming it", async () => {
    const folder = join(
      worktree,
      ".cache",
      "models",
      localModelSeedDirectories[rankerCatalogId] ?? ""
    );
    await mkdir(join(folder, "1_LogitScore"), { recursive: true });
    await writeFile(join(folder, "model.safetensors"), "pinned");
    await writeFile(join(folder, "1_LogitScore", "config.json"), "{}");
    expect(await unpinnedWeights(folder, [{ path: "model.safetensors" }])).toEqual([]);
    await writeFile(join(folder, "model-00002.safetensors"), "extra");
    await writeFile(join(folder, "1_LogitScore", "head.safetensors"), "extra");
    expect(await unpinnedWeights(folder, [{ path: "model.safetensors" }])).toEqual([
      join("1_LogitScore", "head.safetensors"),
      "model-00002.safetensors"
    ]);
    const runtime = runtimeFor(join(basesRoot(worktree), "env-g"));
    await expect(runtime.pointAtModels(rankerRow(await storedValidation(old)))).rejects.toThrow(
      /holds weight file\(s\) 1_LogitScore\/head\.safetensors, model-00002\.safetensors that mlx-qwen3-reranker-0\.6b's catalog entry does not pin/u
    );
  });
});
