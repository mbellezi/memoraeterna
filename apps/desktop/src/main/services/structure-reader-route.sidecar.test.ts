import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  PostgresSidecarManager,
  closePgPool,
  createAiConfigRepository,
  createPgPool,
  createSettingsRepository,
  resolvePostgresSidecarPaths,
  runMigrations,
  type PgPool
} from "@app/db";

import {
  AiClassRouteService,
  classTestsSettingKey,
  deciderModeSettingKey,
  presetSettingKey,
  structureReaderRouteKey,
  type ClassRoutesAi
} from "./ai-class-routes.js";
import {
  classMapSettingKey,
  createRouteMappingStore,
  mapLegacyRoutesV1
} from "./ai-route-mapping.js";
import { AiService } from "./ai-service.js";
import { StructureReadingService } from "./structure-reading-service.js";

// The structure reading's own route (Settings › "Structure reading") on the real route SQL: it
// follows Quick writing until a writer is chosen, a call resolves the chosen one first, and a setup
// puts it back to following.
const workspace = resolve(import.meta.dirname, "../../../../..");
const sidecar = resolvePostgresSidecarPaths({ cwd: workspace, env: process.env });
const sidecarInstalled = existsSync(join(sidecar.binDir, "postgres"));
const mac = { platform: "darwin", arch: "arm64", totalMemoryBytes: 32 * 1024 ** 3 };
const generative = ["text-generation", "structured-output", "summarization"];

describe.skipIf(!sidecarInstalled)("the structure reading's route on a real database", () => {
  let workDir = "";
  let manager: PostgresSidecarManager | undefined;
  let pool: PgPool;
  let config: ReturnType<typeof createAiConfigRepository>;

  beforeAll(async () => {
    workDir = await mkdtemp(join(tmpdir(), "memora-structure-reader-"));
    let connection: Awaited<ReturnType<PostgresSidecarManager["start"]>> | undefined;
    for (let attempt = 1; !connection; attempt += 1) {
      manager = new PostgresSidecarManager({
        binDir: sidecar.binDir,
        dataDir: join(workDir, `data-${attempt}`),
        database: "memora_structure_reader_test",
        user: "memora_structure_reader_test",
        password: `structure-reader-${randomUUID()}`,
        startupTimeoutMs: 30_000,
        shutdownTimeoutMs: 10_000
      });
      try {
        connection = await manager.start();
      } catch (error) {
        await manager.stop().catch(() => undefined);
        if (attempt >= 3) throw error;
      }
    }
    pool = createPgPool({ connectionString: connection.connectionString, max: 4 });
    await runMigrations(pool, join(workspace, "packages/db/drizzle"), {
      seedFolder: join(workspace, "packages/db/seed")
    });
    config = createAiConfigRepository(pool);
  }, 120_000);

  afterAll(async () => {
    if (pool) await closePgPool(pool);
    await manager?.stop().catch(() => undefined);
    if (workDir) await rm(workDir, { recursive: true, force: true });
  });

  beforeEach(async () => {
    await pool.query("delete from ai_task_profile_routes");
    await pool.query("delete from ai_profile_tasks");
    await pool.query("delete from ai_profile_sets");
    await pool.query("delete from ai_provider_configs");
    await pool.query("delete from settings where key = any($1)", [
      [classMapSettingKey, presetSettingKey, classTestsSettingKey, deciderModeSettingKey]
    ]);
  });

  async function remote(name: string, capabilities: string[]) {
    const provider = await config.upsertProvider({
      provider: "openai-compatible",
      displayName: `${name} provider`,
      baseUrl: "https://example.test/v1",
      metadata: { modelId: name, capabilities }
    });
    const profile = await config.createProfile({ name });
    await config.updateProfile({
      id: profile.id,
      providerConfigId: provider.id,
      modelId: name,
      runtime: "remote",
      capabilities
    });
    return profile.id;
  }

  async function route(key: string, profileId: string) {
    await config.setProfileTask({ profileId, task: key, parameters: {} });
    await config.setTaskRoute(key, profileId);
  }

  const ai = () =>
    ({
      runDefaultTask: vi.fn(),
      runImageTask: vi.fn(),
      rank: vi.fn(),
      listProfiles: async () => [],
      createProfile: vi.fn(),
      updateProfile: vi.fn()
    }) as unknown as ClassRoutesAi;
  const routes = (service = classRoutes()) => service.view();
  const classRoutes = () =>
    new AiClassRouteService({
      getPool: () => pool,
      ai: ai(),
      machine: mac,
      ensureLegacyMapping: async () => {
        await mapLegacyRoutesV1(createRouteMappingStore(pool));
      }
    });
  const reader = () => {
    const aiService = new AiService({
      userDataPath: workDir,
      getPool: () => pool,
      workspaceRoot: workspace,
      resourcesPath: workspace,
      isPackaged: false,
      machine: mac
    });
    return new StructureReadingService({
      getPool: () => pool,
      ai: aiService,
      preparedFile: vi.fn(),
      storedOriginal: vi.fn()
    });
  };
  const plan = {
    preset: "full_knowledge" as const,
    requestedStages: [],
    scope: "source_only" as const,
    targetSourceItemIds: [],
    forceRegeneration: false,
    previousArtifactPolicy: "reuse_valid" as const
  };

  it("follows Quick writing by default, takes its own writer when one is chosen, and follows again when put back", async () => {
    const fast = await remote("fast-writer", generative);
    const other = await remote("other-writer", generative);
    const ranker = await remote("ranker-only", ["reranking"]);
    await route("class:write-fast", fast);

    const service = classRoutes();
    expect((await routes(service)).structure).toEqual({
      profileId: null,
      profileName: "fast-writer",
      modelId: "fast-writer",
      runtime: "remote",
      remote: true,
      providerName: "fast-writer provider"
    });
    // A model that cannot write is refused; nothing is written.
    await expect(service.setStructureReader(ranker)).rejects.toThrow("errors.ai.noCompatibleModel");
    const chosen = await service.setStructureReader(other);
    expect(chosen.structure).toMatchObject({ profileId: other, modelId: "other-writer" });
    // The setup is not touched: choosing the reader is no setup's.
    expect(await createSettingsRepository(pool).get(presetSettingKey)).toBeNull();
    const own = await createAiConfigRepository(pool).getDefaultTask(
      "structured-output",
      undefined,
      [structureReaderRouteKey, "class:write-fast", "structured-output"]
    );
    expect(own?.profileId).toBe(other);

    const back = await service.setStructureReader(null);
    expect(back.structure).toMatchObject({ profileId: null, modelId: "fast-writer" });
    expect((await config.listTaskRoutes()).map((r) => r.task)).not.toContain(
      structureReaderRouteKey
    );
  });

  it("names the reader the review's describe step shows: its own route first, else Quick writing", async () => {
    const fast = await remote("fast-writer", generative);
    const other = await remote("other-writer", generative);
    await route("class:write-fast", fast);
    const origin = { kind: "stored" as const, structureId: randomUUID() };
    // A plan without a writer answers before reading the structure (which does not exist).
    expect(
      await reader().describe({ origin, plan: { ...plan, preset: "search_ready" } })
    ).toMatchObject({
      available: false,
      reason: "plan_without_ai",
      reader: { model: "fast-writer", runsOn: "provider", ownRoute: false }
    });
    await classRoutes().setStructureReader(other);
    expect(
      await reader().describe({ origin, plan: { ...plan, preset: "search_ready" } })
    ).toMatchObject({
      reader: {
        model: "other-writer",
        profileName: "other-writer",
        providerName: "other-writer provider",
        ownRoute: true
      }
    });
  });
});
