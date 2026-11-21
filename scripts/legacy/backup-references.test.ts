import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  assertStartable,
  assertTarget,
  backupReference,
  compareCounts,
  countedTables,
  defaultBases,
  exitCodeOf,
  parseArgs,
  planBackup,
  type BackupOps,
  type Counts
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
  "age:memora_graph._ag_label_vertex": 702,
  "age:memora_graph._ag_label_edge": 1290,
  "age:memora_graph.Claim": 0
};

let repoRoot = "";
beforeEach(() => {
  repoRoot = mkdtempSync(join(tmpdir(), "memora-backup-refs-"));
  mkdirSync(join(repoRoot, ".cache", "profiles", "env-g", "database"), { recursive: true });
});
afterEach(() => rmSync(repoRoot, { recursive: true, force: true }));

interface Call {
  readonly op: string;
  readonly args: readonly string[];
}

/** Fake operations that record every call; the restore's counts come from `restoreCounts`. */
function fakeOps(restoreCounts: Counts, overrides: Partial<BackupOps> = {}) {
  const calls: Call[] = [];
  const record = (op: string, ...args: string[]) => calls.push({ op, args });
  const ops: BackupOps = {
    sourceRunning: async (source) => (record("sourceRunning", source), false),
    exists: async () => false,
    cloneTree: async (from, to) => void record("cloneTree", from, to),
    startServer: async (dir) => (
      record("startServer", dir),
      { connectionString: "clone", stop: async () => void record("stopServer") }
    ),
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
      { connectionString: "restore", stop: async () => void record("stopRestore") }
    ),
    migrate: async (connection) => (
      record("migrate", connection),
      { ok: true, appliedBefore: 67, appliedAfter: 68, error: null }
    ),
    now: () => new Date("2026-11-21T12:00:00.000Z"),
    ...overrides
  };
  return { ops, calls };
}

describe("the comparison of clone and restore counts", () => {
  it("passes on equal counts (exit 0)", async () => {
    const plan = planBackup("env-g", { repoRoot });
    const { ops } = fakeOps({ ...recorded });
    const result = await backupReference(plan, ops, repoRoot);
    expect(result.differences).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.dump?.sha256).toBe("ab".repeat(32));
    expect(exitCodeOf([result])).toBe(0);
  });

  it("fails on a planted difference (exit 1), naming the table", async () => {
    const plan = planBackup("env-g", { repoRoot });
    const { ops } = fakeOps({ ...recorded, relation_events: 235, "age:memora_graph.Claim": null });
    const result = await backupReference(plan, ops, repoRoot);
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
    const { ops } = fakeOps(recorded, {
      migrate: async () => ({ ok: false, appliedBefore: 67, appliedAfter: 67, error: "boom" })
    });
    const result = await backupReference(plan, ops, repoRoot);
    expect(result.ok).toBe(false);
    expect(exitCodeOf([result, { ok: true }])).toBe(1);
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

describe("the path guards", () => {
  it("only clones a base under .cache/profiles/ and starts PostgreSQL on the clone alone", async () => {
    const plan = planBackup("env-g", { repoRoot });
    expect(plan.source).toBe(join(repoRoot, ".cache", "profiles", "env-g"));
    const { ops, calls } = fakeOps(recorded);
    await backupReference(plan, ops, repoRoot);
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
    // The servers stop even though nothing failed, and the base is checked stopped three times.
    expect(calls.map((call) => call.op)).toEqual([
      "sourceRunning",
      "cloneTree",
      "sourceRunning",
      "startServer",
      "count",
      "dump",
      "stopServer",
      "restore",
      "count",
      "migrate",
      "stopRestore",
      "sourceRunning",
      "cloneTree"
    ]);
    await expect(assertStartable(plan.source, repoRoot)).rejects.toThrow(/never on a base/u);
  });

  it("refuses a base whose PostgreSQL runs, before copying anything", async () => {
    const plan = planBackup("env-g", { repoRoot });
    const { ops, calls } = fakeOps(recorded, { sourceRunning: async () => true });
    await expect(backupReference(plan, ops, repoRoot)).rejects.toThrow(/never copied live/u);
    expect(calls).toEqual([]);
  });

  it("stops the clone's server when a step fails, and records the failure", async () => {
    const plan = planBackup("env-g", { repoRoot });
    const { ops, calls } = fakeOps(recorded, {
      dump: async () => {
        throw new Error("pg_dump failed");
      }
    });
    const result = await backupReference(plan, ops, repoRoot);
    expect(result).toMatchObject({ ok: false, error: "pg_dump failed", cold: null });
    expect(calls.map((call) => call.op)).toContain("stopServer");
    expect(calls.map((call) => call.op)).not.toContain("restore");
  });

  it("refuses a target outside its root or one that already exists", async () => {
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
    const { ops } = fakeOps(recorded, { exists: async (path) => path === plan.cold });
    await expect(backupReference(plan, ops, repoRoot)).rejects.toThrow(/already exists/u);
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

  it("refuses a base name that is a path, and reads its arguments", () => {
    expect(() => planBackup("../env-g", { repoRoot })).toThrow(/Not a base name/u);
    expect(() => planBackup("env-g", { repoRoot, profilesRoot: "relative" })).toThrow(/absolute/u);
    expect(parseArgs([])).toEqual({ bases: [...defaultBases] });
    expect(parseArgs(["--base", "env-c", "--profiles-root", "/abs"])).toEqual({
      bases: ["env-c"],
      profilesRoot: "/abs"
    });
    expect(() => parseArgs(["--base"])).toThrow(/needs a value/u);
  });
});
