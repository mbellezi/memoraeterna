// The no-app ranker re-validation on the real helper and model (T194c) — TO RUN AT NIGHT BY THE
// ORCHESTRATOR, from the runner worktree after its provisioning: it starts a PostgreSQL sidecar in a
// temporary folder, takes the machine lock (`LOCAL_MODEL_BUSY` of the main checkout) and runs the
// local ranker through the product's `AiService`, so it runs only with MEMORA_NIGHTLY_NIGHT_TESTS=1.
// It migrates a throwaway database, lets the product's catalog sync create the ranker row
// (`LocalModelService.list`, as verify-ai-ranker.ts:199 does), seeds it with a validation made on a
// helper build that does not exist (`memora-mlx-helper@sha256:000…`), and runs `revalidateBaseRanker`
// with the real runtime twice:
//   1. no earlier parity: the product's validation runs on the worktree's helper with the worktree's
//      `.cache/models`, stores a validation naming that helper, and its parity becomes the install's
//      baseline (`baseline`, 64 pairs); its audit rows are written; the row's managed path is back;
//      the lock is released and no helper process is left;
//   2. the stored build set back to the fake one, the parity record of pass 1 kept: the validation
//      runs again and compares with pass 1's baseline on the same helper (`passed`, within 0.125).
// A second night-only case runs `product-load-check.ts` under `npx tsx`: the product's load behind
// the `installElectronStub` (`registerHooks`) hook, as `provision.ts` uses it, which the `vi.mock`
// below bypasses. Run this file alone, never the folder:
//   MEMORA_NIGHTLY_NIGHT_TESTS=1 npx vitest run --maxWorkers=1 scripts/nightly/ranker-revalidation-real.test.ts
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";

import { findLocalModelCatalogEntry, localModelSeedDirectories } from "@app/ai";
import {
  PostgresSidecarManager,
  closePgPool,
  createLocalModelRepository,
  createPgPool,
  resolvePostgresSidecarPaths,
  runMigrations,
  type PgPool
} from "@app/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { parsePsRows } from "./host.ts";
import { defaultLockPath } from "./lock.ts";
import { helperBinary, treeDigest } from "./provision.ts";
import { hex, rankerCatalogId, storedValidation } from "./ranker-fakes.ts";
import {
  mlxHelperBuildName,
  provisionLockOwner,
  realRevalidationRuntime,
  revalidateBaseRanker
} from "./ranker-revalidation.ts";

// The services import Electron for its secure storage; under vitest the module is mocked with the
// product's own stub (as apps/desktop/src/main/services/topics-e2e/codex-writer.test.ts:37 does).
vi.mock("electron", async () => {
  const { sharedElectronStub } =
    await import("../../apps/desktop/src/main/services/topics-e2e/electron-stub.ts");
  return { ...sharedElectronStub().module, default: sharedElectronStub().module };
});

const root = resolve(import.meta.dirname, "../..");
const enabled = process.env.MEMORA_NIGHTLY_NIGHT_TESTS === "1";

describe.skipIf(!enabled)("the ranker re-validation on the real helper (night)", () => {
  const sidecar = resolvePostgresSidecarPaths({ cwd: root, env: process.env });
  const helperPath = join(root, helperBinary);
  const lockPath = defaultLockPath(root);
  const fakeOld = hex("0");
  const seededPath = "/nonexistent/local-models/mlx-qwen3-reranker-0.6b";
  const logs: string[] = [];
  let workDir = "";
  let manager: PostgresSidecarManager | undefined;
  let pool: PgPool | undefined;
  let helperSha = "";
  let rankerId = "";

  beforeAll(async () => {
    // What must be true in the runner worktree; said, never skipped, when the night flag is on.
    const folder = localModelSeedDirectories[rankerCatalogId] ?? "";
    for (const [what, path] of [
      ["the PostgreSQL sidecar", join(sidecar.binDir, "postgres")],
      ["the provisioned helper", helperPath],
      ["the provisioned model", join(root, ".cache", "models", folder, "model.safetensors")]
    ] as const)
      if (!existsSync(path)) throw new Error(`${what} is missing: ${path}`);
    if (existsSync(lockPath))
      throw new Error(
        `the machine lock is held (${readFileSync(lockPath, "utf8").trim()}): run the night test when it is free`
      );
    helperSha = await treeDigest(helperPath);
    workDir = await mkdtemp(join(tmpdir(), "memora-nightly-ranker-"));
    manager = new PostgresSidecarManager({
      binDir: sidecar.binDir,
      dataDir: join(workDir, "data"),
      database: "nightly_ranker",
      user: "nightly_ranker",
      password: `ranker-${randomUUID()}`,
      startupTimeoutMs: 30_000,
      shutdownTimeoutMs: 10_000
    });
    pool = createPgPool({ connectionString: (await manager.start()).connectionString, max: 4 });
    await runMigrations(pool, join(root, "packages/db/drizzle"), {
      seedFolder: join(root, "packages/db/seed")
    });
    // The product's catalog sync creates the ranker's row.
    const { LocalModelService } =
      await import("../../apps/desktop/src/main/services/local-model-service.ts");
    const db = pool;
    await new LocalModelService({
      getPool: () => db,
      userDataPath: workDir,
      isPackaged: false,
      workspaceRoot: root,
      env: {}
    }).list();
    const models = createLocalModelRepository(pool);
    const row = await models.findByCatalogId(rankerCatalogId);
    if (!row || !findLocalModelCatalogEntry(rankerCatalogId))
      throw new Error(`the catalog sync made no ${rankerCatalogId} row`);
    rankerId = row.id;
    await models.updateModel(row.id, {
      status: "ready",
      managedPath: seededPath,
      metadata: { ...row.metadata, decideValidation: await storedValidation(fakeOld, "none") }
    });
  }, 300_000);

  afterAll(async () => {
    if (pool) await closePgPool(pool).catch(() => undefined);
    await manager?.stop().catch(() => undefined);
    if (workDir) await rm(workDir, { recursive: true, force: true });
  });

  const runtime = () =>
    realRevalidationRuntime({
      base: "night",
      pool: pool as PgPool,
      worktree: root,
      userDataPath: workDir,
      lockPath,
      log: (message) => logs.push(message),
      // The throwaway profile lies in the temporary folder, outside the bases: its own allowance.
      allowedTestProfile: workDir
    });

  const helperChildren = () =>
    parsePsRows(execFileSync("ps", ["-axo", "pid=,ppid=,command="], { encoding: "utf8" })).filter(
      (row) => row.ppid === process.pid && row.command.startsWith(helperPath)
    );

  const stored = async () => {
    const row = await createLocalModelRepository(pool as PgPool).findById(rankerId);
    return {
      row,
      validation: row?.metadata.decideValidation as {
        runtimeBuild: string;
        smoke: { passed: boolean; modelCard: { maxDelta: number } };
        parity: {
          passed: boolean;
          maxDelta: number;
          tolerance: number;
          scores: number[];
          baseline: { runtimeBuild: string | null; source: string };
        };
      }
    };
  };

  it("pass 1: re-validates on the provisioned helper and starts the install's parity baseline", async () => {
    const audits = async () =>
      Number(
        (
          await (pool as PgPool).query<{ n: string }>(
            "select count(*)::text as n from ai_task_runs where task_type = 'reranking' and status = 'succeeded'"
          )
        ).rows[0]?.n
      );
    const auditsBefore = await audits();
    const ranker = await revalidateBaseRanker("night", helperSha, runtime());
    expect(ranker).toMatchObject({
      catalogId: rankerCatalogId,
      runtimeBuild: mlxHelperBuildName(helperSha),
      runtimeBuildBefore: mlxHelperBuildName(fakeOld),
      revalidated: true,
      parity: "baseline",
      pairs: 64,
      modelPath: join(root, ".cache", "models", localModelSeedDirectories[rankerCatalogId] ?? "")
    });
    expect(ranker.durationMs).toBeGreaterThan(0);
    const { row, validation } = await stored();
    expect(row?.managedPath).toBe(seededPath);
    expect(row?.lastError).toBeNull();
    expect(validation.runtimeBuild).toBe(mlxHelperBuildName(helperSha));
    expect(validation.smoke.passed).toBe(true);
    expect(validation.smoke.modelCard.maxDelta).toBeLessThanOrEqual(1);
    expect(validation.parity.baseline.runtimeBuild).toBe(mlxHelperBuildName(helperSha));
    // Three smoke calls and two parity calls of 32 pairs, each audited by the product.
    expect((await audits()) - auditsBefore).toBeGreaterThanOrEqual(5);
    expect(
      existsSync(lockPath) && readFileSync(lockPath, "utf8").includes(provisionLockOwner)
    ).toBe(false);
    expect(helperChildren()).toEqual([]);
  }, 600_000);

  it("pass 2: on a stale build again, compares with pass 1's baseline and passes within the tolerance", async () => {
    const { row, validation } = await stored();
    await createLocalModelRepository(pool as PgPool).updateModel(rankerId, {
      metadata: {
        ...(row?.metadata ?? {}),
        decideValidation: { ...validation, runtimeBuild: mlxHelperBuildName(fakeOld) }
      }
    });
    const ranker = await revalidateBaseRanker("night", helperSha, runtime());
    expect(ranker).toMatchObject({ revalidated: true, parity: "passed", pairs: 64 });
    const after = await stored();
    expect(after.validation.parity.baseline.runtimeBuild).toBe(mlxHelperBuildName(helperSha));
    expect(after.validation.parity.maxDelta).toBeLessThanOrEqual(after.validation.parity.tolerance);
    expect(after.row?.managedPath).toBe(seededPath);
    expect(helperChildren()).toEqual([]);
    // What the two passes measured, for the orchestrator's note.
    console.info(
      `night: helper ${helperSha.slice(0, 12)}, pass 2 maxDelta ${after.validation.parity.maxDelta}, ${logs.length} log lines`
    );
  }, 600_000);
});

describe.skipIf(!enabled)("the product's load under tsx, as provision.ts does it (night)", () => {
  it("loads the services behind the Electron stub's resolve hook and constructs the AiService", () => {
    const result = spawnSync("npx", ["tsx", join("scripts", "nightly", "product-load-check.ts")], {
      cwd: root,
      encoding: "utf8",
      timeout: 180_000
    });
    expect(
      result.status,
      `stdout: ${result.stdout.slice(-2000)}\nstderr: ${result.stderr.slice(-2000)}`
    ).toBe(0);
    expect(result.stdout).toContain("product-load: ok");
  }, 240_000);
});
