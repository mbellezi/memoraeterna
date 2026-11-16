import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import {
  aiRouteKeys,
  closePgPool,
  createAiConfigRepository,
  createAtomicNoteRepository,
  createPgPool,
  createSourceRelationRepository,
  createTopicNamingRepository,
  createTopicTreeLoadRepository,
  PostgresSidecarManager,
  resolvePostgresSidecarPaths,
  runMigrations,
  type PgPool
} from "@app/db";
import { relationsConfig } from "@app/domain";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { sourceMatchingOperation } from "../../../apps/desktop/src/main/services/source-relation-processing.js";
import { loadTopicTreeCache } from "../../../apps/desktop/src/main/services/topic-tree/topic-cache.js";
import { copyMigrationsToTag } from "../../lib/profile-server.ts";
import {
  exportSql,
  judgeConfigurationHash,
  parseExportOptions,
  runExports,
  writeReadme,
  type ExportOptions
} from "./export.ts";
import { fixtureJudgeRoute, fixtureLanguage, seedFixtureLibrary } from "./fixtures/library-0065.ts";
import { prepareExportFolder, type RequestFile } from "./request.ts";
import { assertReadOnly, readOnlyPoolConfig } from "./session.ts";

// The judge's route: the fixture library's local MLX route while `fakeRoute.active`, the real read
// otherwise. The product's `matchSources` and the export read it the same way, so the judge's
// identity the export recomputes is compared with the one the product stored.
const fakeRoute = vi.hoisted(() => ({ active: false }));
vi.mock("@app/db", async (original) => {
  const actual = await original<typeof import("@app/db")>();
  return {
    ...actual,
    createAiConfigRepository: (pool: Parameters<typeof actual.createAiConfigRepository>[0]) => {
      const repository = actual.createAiConfigRepository(pool);
      return {
        ...repository,
        getDefaultTask: async (...args: Parameters<typeof repository.getDefaultTask>) =>
          fakeRoute.active
            ? ((await import("./fixtures/library-0065.ts")).fixtureJudgeRoute as never)
            : repository.getDefaultTask(...args)
      };
    }
  };
});

const readJson = async <T>(path: string): Promise<T> =>
  JSON.parse(await readFile(path, "utf8")) as T;
const quiet = () => undefined;

// The exports run once, in a short gap with no Memora Electron: every statement they send is
// prepared here against the schema the kept clone has (the soak ran code 87064711, whose last
// migration is 0065), so a wrong table or column fails now, not in that gap.
const cloneMigrationTag = "0065_divergence_findings";
const root = resolve(import.meta.dirname, "../../..");
const sidecar = resolvePostgresSidecarPaths({ cwd: root, env: process.env });
const sidecarInstalled = existsSync(join(sidecar.binDir, "postgres"));

/** Every statement of `exportSql`, named (the id-prefix lookup once per table). */
function statements(): Array<[string, string]> {
  const named: Array<[string, string]> = [];
  for (const [name, value] of Object.entries(exportSql)) {
    if (typeof value === "string") named.push([name, value]);
    else if (typeof value === "function")
      for (const table of ["source_items", "jobs"] as const)
        named.push([`${name}(${table})`, value(table)]);
    else for (const [where, sql] of Object.entries(value)) named.push([`${name}.${where}`, sql]);
  }
  return named;
}

describe.skipIf(!sidecarInstalled)("the clone exports' SQL on the clone's schema (0065)", () => {
  let workDir = "";
  let manager: PostgresSidecarManager;
  let pool: PgPool;
  let connectionString = "";

  beforeAll(async () => {
    workDir = await mkdtemp(join(tmpdir(), "memora-clone-replay-"));
    manager = new PostgresSidecarManager({
      binDir: sidecar.binDir,
      dataDir: join(workDir, "data"),
      database: "clone_replay_fixture",
      user: "clone_replay_fixture",
      password: `clone-replay-${randomUUID()}`,
      startupTimeoutMs: 30_000,
      shutdownTimeoutMs: 10_000
    });
    connectionString = (await manager.start()).connectionString;
    pool = createPgPool({ connectionString, max: 2 });
    const migrations = join(workDir, "drizzle");
    await copyMigrationsToTag(join(root, "packages/db/drizzle"), migrations, cloneMigrationTag);
    // No baseline seed: it stands for HEAD's last migration, past the clone's.
    await runMigrations(pool, migrations);
  }, 120_000);

  afterAll(async () => {
    if (pool) await closePgPool(pool);
    if (manager) await manager.stop();
    if (workDir) await rm(workDir, { recursive: true, force: true });
  });

  it("prepares every statement the exports send", async () => {
    const all = statements();
    expect(all.length).toBeGreaterThanOrEqual(20);
    const failures: string[] = [];
    const client = await pool.connect();
    try {
      for (const [index, [name, sql]] of all.entries()) {
        try {
          await client.query(`prepare clone_replay_${index} as ${sql}`);
          await client.query(`deallocate clone_replay_${index}`);
        } catch (error) {
          failures.push(`${name}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    } finally {
      client.release();
    }
    expect(failures).toEqual([]);
  });

  it("runs the product reads the exports call on that schema (HEAD's repositories, 0065's tables)", async () => {
    const [left, right] = [randomUUID(), randomUUID()];
    const relations = createSourceRelationRepository(pool);
    expect(await createTopicTreeLoadRepository(pool).activeTreeId()).toBeNull();
    expect(await loadTopicTreeCache(pool, randomUUID(), console)).toBeNull();
    const texts = await createTopicNamingRepository(pool).memberTexts([
      { kind: "note", id: left },
      { kind: "source", id: right }
    ]);
    expect(texts.size).toBe(0);
    await relations.fingerprint(left);
    expect(await relations.pairNotes(left, right, 4)).toEqual([]);
    expect(await relations.pairNoteFingerprints(left, right)).toEqual([]);
    expect(await relations.pairChunks(left, right, [])).toEqual([]);
    expect(await relations.existing(left, right)).toEqual([]);
    expect(await createAtomicNoteRepository(pool).listGraphInputsBySourceItem(left)).toEqual([]);
    await createAiConfigRepository(pool).getDefaultTask(
      "reranking",
      undefined,
      aiRouteKeys("reranking", { operation: sourceMatchingOperation, workloadClass: "decide" })
    );
  });

  it("opens the session's connections read-only: a write is refused", async () => {
    const readOnly = new pg.Pool(readOnlyPoolConfig(connectionString));
    try {
      await assertReadOnly(readOnly);
      await expect(
        readOnly.query(
          "insert into settings (key, value) values ('clone-replay.probe', '{}'::jsonb)"
        )
      ).rejects.toThrow(/read-only transaction/u);
    } finally {
      await readOnly.end();
    }
  });
  it("exports every kind from a fixture library on that schema, read-only, as the product stored it", async () => {
    fakeRoute.active = true;
    const library = await seedFixtureLibrary(pool);
    const out = join(workDir, "replay-inputs");
    const options = parseExportOptions([
      "all",
      "--out",
      out,
      "--data-root",
      workDir,
      "--legacy-graph",
      "head",
      "--graph-job",
      library.graphJobId.slice(0, 13),
      "--graph-row",
      library.graphRowId.slice(0, 13),
      "--lt-sources",
      library.lt.id.slice(0, 13),
      "--note-jobs",
      library.noteJobId.slice(0, 13),
      "--controls",
      "2",
      "--random-notes",
      "2"
    ]);
    const origin = { clone: "fixture", copy: null };
    let firstSha: string | undefined;
    const readOnly = new pg.Pool(readOnlyPoolConfig(connectionString));
    try {
      await assertReadOnly(readOnly);
      // I1 is linked to the last Areas first call by input hash: read I1's hash once, store it on
      // that call, then export every kind.
      const firstOut = join(workDir, "areas-first");
      const first: ExportOptions = { ...options, kinds: ["areas"], out: firstOut };
      await prepareExportFolder(join(firstOut, "areas"), false);
      expect(await runExports(readOnly, first, origin, quiet)).toEqual([]);
      firstSha = (await readJson<RequestFile>(join(firstOut, "areas", "i1.json"))).inputSha256;
      await pool.query("update ai_task_runs set input_hash = $1 where id = $2", [
        firstSha,
        library.areasRowId
      ]);
      for (const kind of options.kinds) await prepareExportFolder(join(out, kind), false);
      expect(await runExports(readOnly, options, origin, quiet)).toEqual([]);
      await writeReadme(out);
    } finally {
      await readOnly.end();
      fakeRoute.active = false;
    }
    const requests = async (kind: string) => {
      const names = (await readdir(join(out, kind)))
        .filter((name) => name !== "index.json" && !name.endsWith(".vectors.json"))
        .sort();
      return Promise.all(names.map((name) => readJson<RequestFile>(join(out, kind, name))));
    };
    const index = (kind: string) =>
      readJson<{ requests: number; excluded: Record<string, number>; facts: string[] }>(
        join(out, kind, "index.json")
      );

    // Areas: I1 is the whole tree (three Areas of two topics), I2 pins the first two Areas.
    const [i1, i2] = await requests("areas");
    expect(i1).toMatchObject({ id: "i1", contract: "topic_areas", language: fixtureLanguage });
    expect(i1!.callInputs).toMatchObject({ units: 6, fixed: 0 });
    expect(i2!.callInputs).toMatchObject({ units: 2, fixed: 2 });
    expect(i1!.prompt).toContain("Área 0 tópico 0 nota");
    expect(i1!.soak).toMatchObject({ rowId: library.areasRowId, inputHashMatch: true });
    // The same tree gives the same prompt twice: the rebuild is deterministic.
    expect(i1!.inputSha256).toBe(firstSha);
    expect(i1!.parameterSource).toBe("soak-row");
    expect(
      (await readJson<unknown[]>(join(out, "areas", "i1.vectors.json"))).length
    ).toBeGreaterThan(0);

    // Judge: the stored decision is kept, its configuration and key recomputed, and the prompt is
    // byte for byte the one the product sent (the relation the judge persisted since is not in it).
    expect(
      judgeConfigurationHash(fixtureJudgeRoute, library.judge.settings, fixtureLanguage, {
        ...relationsConfig.sourceJudge,
        mode: "perPair"
      })
    ).toBe(library.judge.configuration);
    expect((await index("judge")).excluded).toEqual({});
    const [judged, ...moreJudged] = await requests("judge");
    expect(moreJudged).toEqual([]);
    expect(judged!.callInputs).toMatchObject({ decisionKey: library.judge.decisionKey });
    expect(judged!.prompt).toBe(library.judge.sentInput);
    expect(judged!.soak).toMatchObject({ rowId: library.judge.runId, inputHashMatch: true });

    // Graph: the job's second call is batch 1 of the plain work, rebuilt byte for byte.
    const graph = await requests("graph");
    const failed = graph.filter((request) => request.group === "failed-job");
    expect(failed).toHaveLength(1);
    expect(failed[0]!.callInputs).toMatchObject({ sourceItemId: library.plain.id, batchIndex: 1 });
    expect(failed[0]!.soak).toMatchObject({ rowId: library.graphRowId, inputHashMatch: true });
    expect(failed[0]!.builder).toBe("head");
    const ltGraph = graph.filter((request) => request.group === "lt-source");
    expect(ltGraph.length).toBeGreaterThan(0);
    expect(ltGraph.every((request) => request.callInputs.sourceItemId === library.lt.id)).toBe(
      true
    );
    expect(ltGraph.some((request) => request.callInputs.hasLessThan === true)).toBe(true);
    expect(graph.filter((request) => request.group === "control")).toHaveLength(2);

    // Notes: the job's first call matched by input hash, the "<" work and two seeded batches.
    const notes = await requests("notes");
    const soakJob = notes.filter((request) => request.group === "soak-job");
    expect(soakJob).toHaveLength(1);
    expect(soakJob[0]!.soak).toMatchObject({ rowId: library.noteRowId, inputHashMatch: true });
    expect(soakJob[0]!.callInputs.documentId).toBe(library.plain.documentId);
    expect(notes.filter((request) => request.group === "lt-source")).toHaveLength(1);
    expect(notes.filter((request) => request.group === "random")).toHaveLength(2);
    expect((await index("notes")).excluded).toEqual({});

    // Naming exposure: one held parent; the provisional parent is not one.
    const exposure = await readJson<{
      totals: Record<string, number>;
      jobs: Array<{ jobId: string; cases: unknown[] }>;
    }>(join(out, "naming-exposure", "exposure.json"));
    expect(exposure.totals).toMatchObject({
      jobs: 1,
      renamed: 4,
      parentInJob: 2,
      parentLater: 2,
      heldParent: 1
    });
    expect(exposure.jobs[0]).toMatchObject({
      jobId: library.naming.jobId,
      cases: [{ child: library.naming.heldChild, parent: library.naming.heldParent }]
    });

    // Persisted loss: the note that stores "PAS< 130" beside the passage's "PAS < 130".
    expect(
      await readJson<Record<string, unknown>>(join(out, "persisted-loss", "persisted-loss.json"))
    ).toMatchObject({ hits: 1, hitsWithSpacedChunkForm: 1, byTable: { atomic_notes: 1 } });

    const readme = (await readFile(join(out, "README.md"), "utf8"))
      .split("\n")
      .filter((line) => line.startsWith("- `"));
    expect(readme.map((line) => line.slice(3, line.indexOf("/")))).toEqual([
      "areas",
      "graph",
      "judge",
      "naming-exposure",
      "notes",
      "persisted-loss"
    ]);
  }, 120_000);

  it("records a failed kind and still exports the kinds after it", async () => {
    const out = join(workDir, "replay-inputs-failure");
    const options: ExportOptions = {
      ...parseExportOptions([
        "persisted-loss",
        "naming-exposure",
        "--out",
        out,
        "--lt-sources",
        "ffffffff"
      ]),
      kinds: ["persisted-loss", "naming-exposure"]
    };
    for (const kind of options.kinds) await prepareExportFolder(join(out, kind), false);
    const readOnly = new pg.Pool(readOnlyPoolConfig(connectionString));
    try {
      const failures = await runExports(readOnly, options, { clone: "fixture", copy: null }, quiet);
      expect(failures).toEqual([
        { kind: "persisted-loss", error: "source_items prefix ffffffff names nothing." }
      ]);
    } finally {
      await readOnly.end();
    }
    await writeReadme(out);
    expect(existsSync(join(out, "naming-exposure", "index.json"))).toBe(true);
    expect(existsSync(join(out, "persisted-loss", "index.json"))).toBe(false);
    expect(await readFile(join(out, "README.md"), "utf8")).not.toContain("persisted-loss/");
  });
});
