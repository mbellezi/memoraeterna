import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  createDecideValidation,
  createRankerParityRecord,
  findLocalModelCatalogEntry,
  rankerCatalogArtifactSha256
} from "@app/ai";
import {
  closePgPool,
  createLocalModelRepository,
  createPgPool,
  PostgresSidecarManager,
  resolvePostgresSidecarPaths,
  runMigrations,
  type PgPool
} from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { restampRankerOn } from "./base-ranker.js";

/**
 * The re-stamp's write (RNKV) against the real schema on a throwaway PostgreSQL sidecar: the
 * product's `updateModel` stores the same validation with only `runtimeBuild` replaced, the rest of
 * the row's metadata untouched; a current validation and every refusal write nothing.
 */
const workspaceRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const sidecarPaths = resolvePostgresSidecarPaths({ cwd: workspaceRoot, env: process.env });
const sidecarAvailable = existsSync(join(sidecarPaths.binDir, "postgres"));

const catalogId = "mlx-qwen3-reranker-0.6b";
const entry = findLocalModelCatalogEntry(catalogId)!;
const older = `memora-mlx-helper@sha256:20153469${"0".repeat(56)}`;
const helper = `memora-mlx-helper@sha256:7c390032${"0".repeat(56)}`;
const smoke = {
  passed: true,
  modelCard: { logOdds: [7.6, -11.4], expected: [7.625, -11.375], maxDelta: 0.03 },
  relevance: [{ language: "en", relevant: 8, irrelevant: -8, margin: 16 }],
  failures: []
};
const scores = Array.from({ length: 64 }, (_, index) => index * 0.3 - 9);

function validation(runtimeBuild: string, shift: number) {
  return createDecideValidation(
    {
      runtime: entry.runtime,
      revision: entry.revision,
      artifactSha256: rankerCatalogArtifactSha256(entry),
      runtimeBuild
    },
    smoke,
    new Date("2026-11-18T12:00:00Z"),
    createRankerParityRecord({
      runtime: "mlx",
      scores: scores.map((score) => score + shift),
      runtimeBuild,
      baseline: createRankerParityRecord({ runtime: "mlx", scores, runtimeBuild: older }).baseline
    })
  );
}

describe.skipIf(!sidecarAvailable)("re-stamping a borrowed base's ranker on PostgreSQL", () => {
  let workDir = "";
  let manager: PostgresSidecarManager;
  let pool: PgPool;

  beforeAll(async () => {
    workDir = await mkdtemp(join(tmpdir(), "memora-base-ranker-"));
    manager = new PostgresSidecarManager({
      binDir: sidecarPaths.binDir,
      dataDir: join(workDir, "database"),
      database: "memora_base_ranker_test",
      user: "memora_base_ranker_test",
      password: `base-ranker-${randomUUID()}`,
      startupTimeoutMs: 30_000,
      shutdownTimeoutMs: 10_000
    });
    const connection = await manager.start();
    pool = createPgPool({ connectionString: connection.connectionString, max: 2 });
    await runMigrations(pool, join(workspaceRoot, "packages/db/drizzle"), {
      seedFolder: join(workspaceRoot, "packages/db/seed")
    });
  }, 120_000);

  afterAll(async () => {
    if (pool) await closePgPool(pool).catch(() => undefined);
    await manager?.stop().catch(() => undefined);
    await rm(workDir, { recursive: true, force: true });
  }, 30_000);

  /** The borrowed ranker row: ready, its validation on `build`, plus another metadata key. */
  async function ranker(build: string, shift: number, status: "ready" | "failed" = "ready") {
    await pool.query("delete from local_models");
    const models = createLocalModelRepository(pool);
    const model = await models.upsertModel({
      catalogId,
      modelId: entry.repository,
      displayName: entry.displayName,
      family: "qwen3",
      variant: "reranker",
      repository: entry.repository,
      revision: entry.revision,
      runtime: "mlx",
      format: "mlx",
      quantization: entry.quantization,
      expectedSizeBytes: 1,
      manifestHash: "a".repeat(64),
      capabilities: ["reranking", "offline", "local-files"],
      licenseName: "Apache-2.0",
      licenseUrl: "https://www.apache.org/licenses/LICENSE-2.0"
    });
    await models.updateModel(model.id, {
      status,
      managedPath: "/record-run/profiles/base/local-models/mlx-qwen3-reranker-0.6b",
      metadata: { defaultParametersInitialized: true, decideValidation: validation(build, shift) }
    });
  }

  const stored = async () => (await createLocalModelRepository(pool).findByCatalogId(catalogId))!;
  /** A strict replay of the journeys cassette. */
  const replay = { recording: false, localMissesLive: false, cassette: "journeys-f5" };

  beforeEach(async () => {
    await pool.query("delete from local_models");
  });

  it("writes the same validation with only runtimeBuild replaced, through updateModel", async () => {
    await ranker(older, 0.0625);
    const before = await stored();

    const record = await restampRankerOn(pool, {
      ...replay,
      catalogId,
      helper,
      now: () => new Date("2026-11-21T20:00:00Z")
    });

    expect(record).toEqual({
      catalogId,
      helper,
      was: older,
      at: "2026-11-21T20:00:00.000Z",
      cassette: "journeys-f5",
      mode: "replay"
    });
    const after = await stored();
    expect(after.metadata).toEqual({
      ...before.metadata,
      decideValidation: {
        ...(before.metadata.decideValidation as Record<string, unknown>),
        runtimeBuild: helper
      }
    });
    // Nothing else on the row moved: status, path, error.
    expect(after).toMatchObject({
      status: before.status,
      managedPath: before.managedPath,
      lastError: before.lastError
    });
  });

  it("writes nothing for a current validation", async () => {
    await ranker(helper, 0);
    const before = await stored();
    await expect(restampRankerOn(pool, { ...replay, catalogId, helper })).resolves.toBeNull();
    expect((await stored()).updatedAt).toEqual(before.updatedAt);
  });

  it("refuses an uncalibrated or not-ready ranker, a record run and a fill pass, writing nothing", async () => {
    await ranker(older, 1);
    let before = await stored();
    await expect(restampRankerOn(pool, { ...replay, catalogId, helper })).rejects.toThrow(
      /uncalibrated/u
    );
    expect((await stored()).metadata).toEqual(before.metadata);

    await ranker(older, 0, "failed");
    before = await stored();
    await expect(restampRankerOn(pool, { ...replay, catalogId, helper })).rejects.toThrow(
      /not ready/u
    );
    await expect(
      restampRankerOn(pool, { ...replay, recording: true, catalogId, helper })
    ).rejects.toThrow(/record run/u);
    expect((await stored()).metadata).toEqual(before.metadata);

    await ranker(older, 0);
    before = await stored();
    await expect(
      restampRankerOn(pool, { ...replay, localMissesLive: true, catalogId, helper })
    ).rejects.toThrow(/fill pass/u);
    expect((await stored()).metadata).toEqual(before.metadata);
  });

  it("refuses a base without the ranker's row", async () => {
    await expect(restampRankerOn(pool, { ...replay, catalogId, helper })).rejects.toThrow(
      /has no/u
    );
  });
});
