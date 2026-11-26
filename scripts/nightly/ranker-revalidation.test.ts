// The no-app ranker re-validation (T194c) through its runtime port, with the fake of
// `ranker-fakes.ts` (written from `AiService.executeRankerValidation`). Nothing here runs a model,
// a helper or a database.
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { mlxHelperBuild } from "@app/ai";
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
  judgeRankers,
  mlxHelperBuildName,
  parityClassOf,
  provisionLockOwner,
  revalidateBaseRanker,
  takeMachineLock
} from "./ranker-revalidation.ts";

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
    expect(runtime.events).toEqual([
      "lock",
      "guard",
      "point",
      "validate",
      "end",
      "restore path",
      "unguard",
      "release"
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
    expect(runtime.events.slice(-4)).toEqual(["end", "restore all", "unguard", "release"]);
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
    expect(runtime.events).toEqual([]);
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
      /is held \(nightly-provision pid 123 run nightly-provision\)/u
    );
    expect(await release()).toBe("removed");
    expect(existsSync(lock)).toBe(false);
    await writeFile(lock, "T99 pid 9 run T99\n");
    const other = await takeMachineLock(join(dir, "elsewhere"), 1);
    await other();
    expect(readFileSync(lock, "utf8")).toBe("T99 pid 9 run T99\n");
  });
});
