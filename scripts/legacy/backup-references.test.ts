import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { BackupVerificationError } from "../../apps/desktop/src/main/services/backup-verifier.ts";
import {
  assertStartable,
  assertTarget,
  backupReference,
  BackupUsageError,
  compareCounts,
  countedTables,
  defaultBases,
  exitCodeOf,
  migrationsKey,
  parseArgs,
  pgCtlStop,
  planBackup,
  realOps,
  recoveryCommands,
  signalExitCodes,
  stopOnSignal,
  type BackupOps,
  type ControlState,
  type Counts,
  type RestoreReport,
  type RunningDatabase
} from "./backup-references.ts";

/** Recorded counts of a small base, as `countReferenceRows` returns them. */
const recorded: Counts = {
  source_items: 30,
  documents: 30,
  chunks: 197,
  atomic_notes: 412,
  embeddings_256: 0,
  embeddings_768: 0,
  embeddings_1024: 609,
  settings: 41,
  ai_profile_sets: 3,
  claims: 0,
  claim_entity_links: 0,
  atomic_note_source_links: 431,
  atomic_note_relations: 108,
  relation_events: 236,
  topic_placements: 160,
  change_sets: 12,
  jobs: 88,
  [migrationsKey]: 67,
  "age:memora_graph._ag_label_vertex": 702,
  "age:memora_graph._ag_label_edge": 1290,
  "age:memora_graph.Claim": 0
};

const summary = (warnings: readonly string[] = []): RestoreReport => ({
  reused: false,
  sourceSha256: "ab".repeat(32),
  verification: { ok: true, warnings, problems: [], ageGraphs: [] }
});

const areas = {
  topicAreasJob: {
    status: "succeeded",
    resultStatus: "applied",
    repairRevision: 2,
    createdAt: "2026-11-19 10:00:00+00"
  },
  localModels: [{ modelId: "qwen3-4b", runtimeBuild: "mlx-swift 0.25.4" }]
};

const control = (sha = "c0".repeat(32)): ControlState => ({
  pgControlSha256: sha,
  postmasterPid: false
});

let repoRoot = "";
beforeEach(() => {
  repoRoot = mkdtempSync(join(tmpdir(), "memora-backup-refs-"));
  mkdirSync(join(repoRoot, ".cache", "profiles", "env-g", "database"), { recursive: true });
});
// The test's own temporary folder only.
afterEach(() => rmSync(repoRoot, { recursive: true, force: true }));

interface Call {
  readonly op: string;
  readonly args: readonly string[];
}

/** Fake operations that record every call; the restore's counts come from `restoreCounts`. */
function fakeOps(restoreCounts: Counts, overrides: Partial<BackupOps> = {}) {
  const calls: Call[] = [];
  const record = (op: string, ...args: string[]) => calls.push({ op, args });
  const database = (connectionString: string, stopOp: string): RunningDatabase => ({
    connectionString,
    recovery: `stop ${connectionString} by hand`,
    stop: async () => void record(stopOp)
  });
  const ops: BackupOps = {
    sourceRunning: async (source) => (record("sourceRunning", source), false),
    controlState: async (dir) => (record("controlState", dir), control()),
    exists: async () => false,
    sizeBytes: async (path) => (record("sizeBytes", path), 1_000),
    freeBytes: async (path) => (record("freeBytes", path), 10_000),
    cloneTree: async (from, to) => void record("cloneTree", from, to),
    startServer: async (dir) => (record("startServer", dir), database("clone", "stopServer")),
    count: async (connection) => (
      record("count", connection),
      connection === "clone" ? recorded : restoreCounts
    ),
    dump: async (connection, root) => (
      record("dump", connection, root),
      { path: join(root, "memora-backup-1", "database.dump"), sha256: "ab".repeat(32), bytes: 10 }
    ),
    restore: async (slug, dir) => (
      record("restore", slug, dir),
      { ...database("restore", "stopRestore"), summary: summary() }
    ),
    readAreas: async (connection) => (record("readAreas", connection), areas),
    migrate: async (connection) => (
      record("migrate", connection),
      { ok: true, appliedBefore: 67, appliedAfter: 68, error: null }
    ),
    now: () => new Date("2026-11-21T12:00:00.000Z"),
    ...overrides
  };
  return { ops, calls };
}

const ops = (calls: readonly Call[]) => calls.map((call) => call.op);

describe("the comparison of clone and restore counts", () => {
  it("passes on equal counts (exit 0), recording the restore summary, the Areas state and the space", async () => {
    const plan = planBackup("env-g", { repoRoot });
    const { ops: fake } = fakeOps({ ...recorded });
    const result = await backupReference(plan, fake, repoRoot);
    expect(result.differences).toEqual([]);
    expect(result.problems).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.dump?.sha256).toBe("ab".repeat(32));
    expect(result.restoreSummary).toEqual(summary());
    expect(result.areas).toEqual(areas);
    expect(result.space).toEqual({
      sourceBytes: 1_000,
      requiredFreeBytes: 2_000,
      freeBytesBefore: 10_000,
      freeBytesAfterClone: 10_000,
      copyWasClone: true
    });
    expect(Object.values(result.fingerprints)).toEqual(Array(5).fill("c0".repeat(32)));
    expect(exitCodeOf([result])).toBe(0);
  });

  it("fails on a planted difference (exit 1), naming the table", async () => {
    const plan = planBackup("env-g", { repoRoot });
    const { ops: fake } = fakeOps({
      ...recorded,
      relation_events: 235,
      "age:memora_graph.Claim": null
    });
    const result = await backupReference(plan, fake, repoRoot);
    expect(result.differences).toEqual([
      "age:memora_graph.Claim: clone 0, restore null",
      "relation_events: clone 236, restore 235"
    ]);
    expect(result.ok).toBe(false);
    expect(exitCodeOf([result])).toBe(1);
  });

  it("fails when a label exists on one side only, or the migration fails", async () => {
    const withoutClaim = Object.fromEntries(
      Object.entries(recorded).filter(([key]) => key !== "age:memora_graph.Claim")
    );
    expect(compareCounts(recorded, withoutClaim)).toEqual([
      "age:memora_graph.Claim: clone 0, restore absent"
    ]);
    const plan = planBackup("env-g", { repoRoot });
    const { ops: fake } = fakeOps(recorded, {
      migrate: async () => ({ ok: false, appliedBefore: 67, appliedAfter: 67, error: "boom" })
    });
    const result = await backupReference(plan, fake, repoRoot);
    expect(result.ok).toBe(false);
    expect(exitCodeOf([result, { ok: true }])).toBe(1);
  });

  it("fails a base below the floor, unless its override lowers the floor", async () => {
    const empty = { ...recorded, source_items: 0, chunks: 0, [migrationsKey]: null };
    const { ops: fake } = fakeOps(empty, { count: async () => empty });
    const result = await backupReference(planBackup("env-g", { repoRoot }), fake, repoRoot);
    expect(result.ok).toBe(false);
    expect(result.problems).toEqual([
      `below the floor: ${migrationsKey} has null, needs at least 1`,
      "below the floor: source_items has 0, needs at least 1",
      "below the floor: chunks has 0, needs at least 1"
    ]);
    const lowered = planBackup("env-g", {
      repoRoot,
      floorOverrides: { "env-g": { [migrationsKey]: 0, source_items: 0, chunks: 0 } }
    });
    const passed = await backupReference(
      lowered,
      fakeOps(empty, { count: async () => empty }).ops,
      repoRoot
    );
    expect(passed.problems).toEqual([]);
    expect(passed.ok).toBe(true);
  });

  it("fails a base whose restore reports an AGE graph that is not queryable", async () => {
    const warning = "AGE graph memora_graph is not queryable: schema missing";
    const { ops: fake } = fakeOps(recorded, {
      restore: async () => ({
        connectionString: "restore",
        recovery: "x",
        stop: async () => undefined,
        summary: summary([warning, "AGE graph other repaired"])
      })
    });
    const result = await backupReference(planBackup("env-g", { repoRoot }), fake, repoRoot);
    expect(result.problems).toEqual([`restore: ${warning}`]);
    expect(result.restoreSummary?.verification.warnings).toContain(warning);
    expect(result.ok).toBe(false);
  });

  it("records a backup verification failure with its class and detail", async () => {
    const { ops: fake } = fakeOps(recorded, {
      dump: async () => {
        throw new BackupVerificationError("countMismatch", "chunks: 197 vs 196");
      }
    });
    const result = await backupReference(planBackup("env-g", { repoRoot }), fake, repoRoot);
    expect(result.error).toBe("countMismatch: chunks: 197 vs 196");
  });

  it("counts D32's tables beside the backup's key tables", () => {
    expect(countedTables).toEqual(
      expect.arrayContaining([
        "source_items",
        "settings",
        "claims",
        "change_sets",
        "topic_placements"
      ])
    );
    expect(countedTables).not.toContain("wiki_pages");
    expect(defaultBases).toEqual(["env-g", "env-f", "env-c", "env-g-local-m2b"]);
  });
});

describe("the pg_control fingerprints", () => {
  it("fail a clone whose pg_control differs from the base's, before any server starts", async () => {
    const plan = planBackup("env-g", { repoRoot });
    const { ops: fake, calls } = fakeOps(recorded, {
      controlState: async (dir) => control(dir === plan.clone ? "c1".repeat(32) : undefined)
    });
    const result = await backupReference(plan, fake, repoRoot);
    expect(result.error).toMatch(/pg_control of the clone .* differs from the base's/u);
    expect(result.fingerprints.clone).toBe("c1".repeat(32));
    expect(ops(calls)).not.toContain("startServer");
    expect(result.ok).toBe(false);
  });

  it("fail a base that moved during the cold copy", async () => {
    const plan = planBackup("env-g", { repoRoot });
    let sourceReads = 0;
    const { ops: fake } = fakeOps(recorded, {
      controlState: async (dir) =>
        control(dir === plan.source && ++sourceReads === 3 ? "c2".repeat(32) : undefined)
    });
    const result = await backupReference(plan, fake, repoRoot);
    expect(result.error).toMatch(/pg_control of the base after the cold copy/u);
    expect(result.fingerprints.sourceAfterCold).toBe("c2".repeat(32));
    expect(result.cold).toBeNull();
    expect(result.ok).toBe(false);
  });

  it("refuse a base with a postmaster.pid before copying anything", async () => {
    const { ops: fake, calls } = fakeOps(recorded, {
      controlState: async () => ({ ...control(), postmasterPid: true })
    });
    await expect(
      backupReference(planBackup("env-g", { repoRoot }), fake, repoRoot)
    ).rejects.toThrow(/postmaster\.pid/u);
    expect(ops(calls)).not.toContain("cloneTree");
  });
});

describe("the path guards and the order of the steps", () => {
  it("only clones a base under .cache/profiles/ and starts PostgreSQL on the clone alone", async () => {
    const plan = planBackup("env-g", { repoRoot });
    expect(plan.source).toBe(join(repoRoot, ".cache", "profiles", "env-g"));
    const { ops: fake, calls } = fakeOps(recorded);
    await backupReference(plan, fake, repoRoot);
    const started = calls.filter((call) => call.op === "startServer").map((call) => call.args[0]);
    expect(started).toEqual([
      join(repoRoot, ".cache", "f6", "scratch", "backup", "env-g", "clone")
    ]);
    expect(calls.filter((call) => call.op === "cloneTree").map((call) => call.args)).toEqual([
      [plan.source, plan.clone],
      [plan.source, plan.cold]
    ]);
    expect(calls.find((call) => call.op === "restore")?.args).toEqual([
      "f6-backup-env-g",
      join(plan.dumpRoot, "memora-backup-1")
    ]);
    expect(plan.restoreRoot).toBe(join(repoRoot, ".cache", "f0", "scratch-f6-backup-env-g"));
    // The servers stop even though nothing failed; the base is checked stopped three times; the
    // Areas state is read on the restore before the migrations run.
    expect(ops(calls)).toEqual([
      "sourceRunning",
      "controlState",
      "sizeBytes",
      "freeBytes",
      "cloneTree",
      "freeBytes",
      "controlState",
      "sourceRunning",
      "controlState",
      "startServer",
      "count",
      "dump",
      "stopServer",
      "restore",
      "count",
      "readAreas",
      "migrate",
      "stopRestore",
      "sourceRunning",
      "cloneTree",
      "controlState",
      "controlState"
    ]);
    await expect(assertStartable(plan.source, repoRoot)).rejects.toThrow(/never on a base/u);
  });

  it("refuses a base whose PostgreSQL runs, before copying anything", async () => {
    const plan = planBackup("env-g", { repoRoot });
    const { ops: fake, calls } = fakeOps(recorded, { sourceRunning: async () => true });
    await expect(backupReference(plan, fake, repoRoot)).rejects.toThrow(/never copied live/u);
    expect(calls).toEqual([]);
  });

  it("makes no cold copy when the base runs again before it", async () => {
    let checks = 0;
    const { ops: fake, calls } = fakeOps(recorded, {
      sourceRunning: async () => ++checks === 3
    });
    const result = await backupReference(planBackup("env-g", { repoRoot }), fake, repoRoot);
    expect(result).toMatchObject({ ok: false, cold: null });
    expect(result.error).toMatch(/before the cold copy/u);
    expect(calls.filter((call) => call.op === "cloneTree")).toHaveLength(1);
  });

  it("refuses too little free space before the clone", async () => {
    const { ops: fake, calls } = fakeOps(recorded, { freeBytes: async () => 1_999 });
    await expect(
      backupReference(planBackup("env-g", { repoRoot }), fake, repoRoot)
    ).rejects.toThrow(/1999 bytes free, 2000 needed/u);
    expect(ops(calls)).not.toContain("cloneTree");
  });

  it("stops the clone's server when a step fails, and records the failure", async () => {
    const { ops: fake, calls } = fakeOps(recorded, {
      dump: async () => {
        throw new Error("pg_dump failed");
      }
    });
    const result = await backupReference(planBackup("env-g", { repoRoot }), fake, repoRoot);
    expect(result).toMatchObject({ ok: false, error: "pg_dump failed", cold: null });
    expect(ops(calls)).toContain("stopServer");
    expect(ops(calls)).not.toContain("restore");
  });

  it("stops the restore when its count or its migration throws, and leaves no active server", async () => {
    for (const failing of ["count", "migrate"] as const) {
      const active = new Set<RunningDatabase>();
      const { ops: fake, calls } = fakeOps(recorded);
      const original = fake[failing];
      const throwing = {
        ...fake,
        [failing]: async (connection: string) => {
          if (connection === "restore") throw new Error(`${failing} failed`);
          return (original as (c: string) => Promise<unknown>)(connection);
        }
      } as BackupOps;
      const result = await backupReference(
        planBackup("env-g", { repoRoot }),
        throwing,
        repoRoot,
        active
      );
      expect(result.error).toBe(`${failing} failed`);
      expect(ops(calls)).toContain("stopRestore");
      expect(active.size).toBe(0);
    }
  });

  it("refuses a target, the result file, the restore root or its connection file that exists", async () => {
    await expect(assertTarget("/tmp/elsewhere/clone", repoRoot)).rejects.toThrow(/Refusing/u);
    await expect(
      assertTarget(join(repoRoot, ".cache", "profiles", "env-g", "clone"), repoRoot)
    ).rejects.toThrow(/Refusing/u);
    await expect(
      assertTarget(join(repoRoot, ".cache", "f6", "scratch", "backup"), repoRoot)
    ).rejects.toThrow(/Refusing/u);
    await expect(
      assertTarget(join(repoRoot, ".cache", "f6", "scratch", "backup", "env-g", "clone"), repoRoot)
    ).resolves.toBeUndefined();
    const plan = planBackup("env-g", { repoRoot });
    for (const path of [plan.cold, plan.resultFile, plan.restoreRoot, plan.restoreConnectionFile]) {
      const { ops: fake, calls } = fakeOps(recorded, { exists: async (p) => p === path });
      await expect(backupReference(plan, fake, repoRoot)).rejects.toThrow(/already exists/u);
      expect(calls).toEqual([]);
    }
  });

  it("refuses a backup folder that is a link into .cache/profiles", async () => {
    mkdirSync(join(repoRoot, ".cache", "f6", "scratch"), { recursive: true });
    symlinkSync(
      join(repoRoot, ".cache", "profiles"),
      join(repoRoot, ".cache", "f6", "scratch", "backup")
    );
    await expect(
      assertStartable(
        join(repoRoot, ".cache", "f6", "scratch", "backup", "env-g", "clone"),
        repoRoot
      )
    ).rejects.toThrow(/never on a base/u);
    await expect(
      assertTarget(join(repoRoot, ".cache", "f6", "scratch", "backup", "env-g", "cold"), repoRoot)
    ).rejects.toThrow(/Refusing/u);
  });

  it("prints recovery commands that stop and move aside, never remove, the clone's stop always", () => {
    const plan = planBackup("env-g", { repoRoot });
    const cloneStop = pgCtlStop("/bin/pg_ctl", plan.clone);
    expect(cloneStop).toBe(
      `/bin/pg_ctl -D ${join(plan.clone, "database", "postgres-data")} stop -m fast`
    );
    // No handle yet (a signal during the server's start): the clone's stop is still printed.
    const before = recoveryCommands(plan, [], "/bin/pg_ctl");
    expect(before[0]).toBe(cloneStop);
    // The running clone's own recovery is the same line: printed once.
    const during = recoveryCommands(
      plan,
      [{ connectionString: "x", recovery: cloneStop, stop: async () => undefined }],
      "/bin/pg_ctl"
    );
    expect(during.filter((line) => line === cloneStop)).toHaveLength(1);
    expect(during).toContain("npx tsx scripts/db/restore-backup.ts --stop --name f6-backup-env-g");
    expect(during.join("\n")).not.toMatch(/\brm\b|--remove/u);
  });

  it("stops the running servers on a signal, prints the recovery and returns 128 + the signal", async () => {
    expect(signalExitCodes).toEqual({ SIGHUP: 129, SIGINT: 130, SIGTERM: 143 });
    const plan = planBackup("env-g", { repoRoot });
    const stopped: string[] = [];
    const active = new Set<RunningDatabase>([
      { connectionString: "a", recovery: "stop a", stop: async () => void stopped.push("a") },
      {
        connectionString: "b",
        recovery: "stop b",
        stop: async () => {
          throw new Error("b would not stop");
        }
      }
    ]);
    const lines: string[] = [];
    const code = await stopOnSignal(
      "SIGTERM",
      { active, current: plan, pgCtl: "/bin/pg_ctl" },
      (line) => lines.push(line)
    );
    expect(code).toBe(143);
    expect(stopped).toEqual(["a"]);
    const text = lines.join("\n");
    expect(text).toMatch(/a stop failed: b would not stop/u);
    // The server that did not stop keeps its recovery line; the stopped one does not.
    expect(text).toContain("stop b");
    expect(text).not.toContain("stop a");
    expect(text).toContain(pgCtlStop("/bin/pg_ctl", plan.clone));
  });

  it("starts no server or copy once interrupted, and fails the base", async () => {
    let interrupted = false;
    const { ops: fake, calls } = fakeOps(recorded, {
      dump: async (connection, root) => {
        interrupted = true;
        return { path: join(root, "b", "database.dump"), sha256: connection, bytes: 1 };
      }
    });
    const result = await backupReference(
      planBackup("env-g", { repoRoot }),
      fake,
      repoRoot,
      new Set(),
      () => interrupted
    );
    expect(result.error).toBe("interrupted before the restore");
    expect(result).toMatchObject({ ok: false, cold: null });
    expect(ops(calls)).not.toContain("restore");
    expect(ops(calls)).toContain("stopServer");
  });
});

describe("the names and the command line", () => {
  it("refuses a base name that is a path or longer than 30 characters", () => {
    expect(() => planBackup("../env-g", { repoRoot })).toThrow(/Not a base name/u);
    expect(() => planBackup("a".repeat(31), { repoRoot })).toThrow(/at most 30/u);
    expect(planBackup("a".repeat(30), { repoRoot }).slug).toHaveLength(40);
    expect(() => planBackup("env-g", { repoRoot, profilesRoot: "relative" })).toThrow(/absolute/u);
  });

  it("reads --all, --base and --profiles-root, and refuses anything else with a usage error", () => {
    expect(parseArgs(["--all"])).toEqual({ bases: [...defaultBases] });
    expect(parseArgs(["--base", "env-c", "--profiles-root", "/abs"])).toEqual({
      bases: ["env-c"],
      profilesRoot: "/abs"
    });
    for (const argv of [
      [],
      ["--base"],
      ["--base", "--all"],
      ["--all", "--base", "x"],
      ["--bases", "x"]
    ])
      expect(() => parseArgs(argv)).toThrow(BackupUsageError);
  });
});

describe("the real stopped-base check on a scratch folder", () => {
  const dataDir = () => join(repoRoot, "base", "database", "postgres-data");
  const withPid = (text: string) => {
    mkdirSync(dataDir(), { recursive: true });
    writeFileSync(join(dataDir(), "PG_VERSION"), "18\n");
    writeFileSync(join(dataDir(), "postmaster.pid"), `${text}\n/data\n`);
  };

  it("tells a live pid from a gone one and from garbage, and refuses a folder without PG_VERSION", async () => {
    const real = realOps(repoRoot);
    const base = join(repoRoot, "base");
    await expect(real.sourceRunning(base)).rejects.toThrow(/not a base/u);
    withPid(String(process.pid));
    await expect(real.sourceRunning(base)).resolves.toBe(true);
    withPid("999999");
    await expect(real.sourceRunning(base)).resolves.toBe(false);
    withPid("x");
    await expect(real.sourceRunning(base)).resolves.toBe(false);
  });

  it("reads pg_control's fingerprint and a postmaster.pid", async () => {
    withPid("x");
    mkdirSync(join(dataDir(), "global"), { recursive: true });
    writeFileSync(join(dataDir(), "global", "pg_control"), "control");
    const state = await realOps(repoRoot).controlState(join(repoRoot, "base"));
    expect(state).toEqual({
      pgControlSha256: createHash("sha256").update("control").digest("hex"),
      postmasterPid: true
    });
  });
});
