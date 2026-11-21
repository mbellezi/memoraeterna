/**
 * O-TAG's backup of F6's reference bases before the first deleting commit (D32, T181).
 *
 * For each base of `docs/kpi-f6.md` section 1 (ENV-G `env-g`, ENV-F `env-f`, ENV-C `env-c` and the
 * soak-style base `env-g-local-m2b`), with the base's PostgreSQL stopped:
 * 1. `cp -cR` of the base into `.cache/f6/scratch/backup/<name>/clone` (an APFS clone). The base
 *    under `.cache/profiles/` is only ever read by `cp`: PostgreSQL never starts on it.
 * 2. A scratch PostgreSQL on the clone; the D32 counts on it; a dump in the desktop backup format
 *    through `BackupService` (as `scripts/select-matching-benchmark.ts` builds it; database only:
 *    no vault or uploaded-file copies, which live outside the base) into `<name>/dump/`.
 * 3. The dump restored through the restore tool (`scripts/db/backup-restore.ts`, the module behind
 *    `scripts/db/restore-backup.ts`) under slug `f6-backup-<name>`, in its only root
 *    `.cache/f0/scratch-f6-backup-<name>/`; the same counts on the restore; `runMigrations` on the
 *    restore to the checked-out head.
 * 4. `cp -cR` of the stopped base into `<name>/cold`.
 * One JSON result per base (`<name>/result.json`, printed too). Exit 1 when any base fails: a count
 * that differs between clone and restore, a migration that fails, or a refused or failed step.
 *
 * The D32 counts: the backup's key tables (`backupKeyTables`) plus `claims`, `claim_entity_links`,
 * `atomic_note_source_links`, `atomic_note_relations`, `relation_events`, `topic_placements`,
 * `change_sets`, and the AGE vertex and edge counts per graph and label. The restore tool's own
 * `keyTables` (which still list the F4-dropped `wiki_pages`) are not used for the verdict.
 *
 * Usage, from the main checkout (the restore root and the scratch root are that checkout's):
 *   npx tsx scripts/legacy/backup-references.ts [--base <name>]... [--profiles-root <abs dir>]
 * No base given means all four. A target that already exists is refused: move it aside first.
 */
import { execFile } from "node:child_process";
import { mkdir, readFile, realpath, stat, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import {
  closePgPool,
  createPgPool,
  resolvePostgresSidecarPaths,
  runMigrations,
  type PgPool
} from "@app/db";

import { BackupService } from "../../apps/desktop/src/main/services/backup-service.ts";
import { backupKeyTables } from "../../apps/desktop/src/main/services/backup-verifier.ts";
import { readConnection, restoreBackup, sha256File, stopScratch } from "../db/backup-restore.ts";
import { scratchLayout } from "../db/scratch-cluster.ts";
import { startProfileServer } from "../lib/profile-server.ts";

const execFileAsync = promisify(execFile);

/** The four reference bases of `docs/kpi-f6.md` section 1, by folder name. */
export const defaultBases = ["env-g", "env-f", "env-c", "env-g-local-m2b"] as const;

/** The tables D32 counts on clone and restore. */
export const countedTables = [
  ...backupKeyTables,
  "claims",
  "claim_entity_links",
  "atomic_note_source_links",
  "atomic_note_relations",
  "relation_events",
  "topic_placements",
  "change_sets"
] as const;

/** Row counts by table (`null` when the table does not exist) and by `age:<graph>.<label>`. */
export type Counts = Readonly<Record<string, number | null>>;

export class BackupRefusal extends Error {
  public constructor(message: string) {
    super(message);
    this.name = "BackupRefusal";
  }
}

// ---------------------------------------------------------------------------------------------
// Paths and their guards

export interface BackupPlan {
  readonly name: string;
  /** The base folder (read only by `cp`). */
  readonly source: string;
  readonly workDir: string;
  readonly clone: string;
  readonly dumpRoot: string;
  readonly cold: string;
  readonly resultFile: string;
  /** The restore tool's slug; its cluster lives in `.cache/f0/scratch-<slug>/`. */
  readonly slug: string;
  readonly restoreRoot: string;
}

const backupRootOf = (repoRoot: string) => join(repoRoot, ".cache", "f6", "scratch", "backup");
const profilesRootOf = (repoRoot: string) => join(repoRoot, ".cache", "profiles");

export function planBackup(
  name: string,
  options: { readonly repoRoot: string; readonly profilesRoot?: string }
): BackupPlan {
  if (!/^[a-z0-9][a-z0-9-]{0,40}$/u.test(name))
    throw new BackupRefusal(`Not a base name: ${JSON.stringify(name)}`);
  const profilesRoot = options.profilesRoot ?? profilesRootOf(options.repoRoot);
  if (!isAbsolute(profilesRoot))
    throw new BackupRefusal(`--profiles-root must be absolute: ${profilesRoot}`);
  const workDir = join(backupRootOf(options.repoRoot), name);
  const slug = `f6-backup-${name}`;
  return {
    name,
    source: join(profilesRoot, name),
    workDir,
    clone: join(workDir, "clone"),
    dumpRoot: join(workDir, "dump"),
    cold: join(workDir, "cold"),
    resultFile: join(workDir, "result.json"),
    slug,
    restoreRoot: join(options.repoRoot, ".cache", "f0", `scratch-${slug}`)
  };
}

async function realpathOfNearestAncestor(path: string): Promise<string> {
  const missing: string[] = [];
  let current = resolve(path);
  for (;;) {
    try {
      return join(await realpath(current), ...[...missing].reverse());
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      const parent = dirname(current);
      if (parent === current) throw error;
      missing.push(basename(current));
      current = parent;
    }
  }
}

const strictlyInside = (child: string, parent: string) => {
  const rel = relative(parent, child);
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
};

/** Refuses a path the tool would write that is not strictly inside `.cache/f6/scratch/backup/`. */
export async function assertTarget(path: string, repoRoot: string): Promise<void> {
  const real = await realpathOfNearestAncestor(path);
  const root = await realpathOfNearestAncestor(backupRootOf(repoRoot));
  const profiles = await realpathOfNearestAncestor(profilesRootOf(repoRoot));
  if (!isAbsolute(path) || !strictlyInside(real, root) || strictlyInside(real, profiles))
    throw new BackupRefusal(
      `Refusing to write ${path}: targets live strictly inside ${root}${sep} (never .cache/profiles).`
    );
}

/**
 * Refuses to start PostgreSQL anywhere but on a clone this tool made: the folder must be
 * `<backup root>/<name>/clone` and must not resolve into `.cache/profiles/`.
 */
export async function assertStartable(path: string, repoRoot: string): Promise<void> {
  const real = await realpathOfNearestAncestor(path);
  const root = await realpathOfNearestAncestor(backupRootOf(repoRoot));
  const profiles = await realpathOfNearestAncestor(profilesRootOf(repoRoot));
  const parts = relative(root, real).split(sep);
  if (
    strictlyInside(real, profiles) ||
    !strictlyInside(real, root) ||
    parts.length !== 2 ||
    parts[1] !== "clone"
  )
    throw new BackupRefusal(
      `Refusing to start PostgreSQL on ${path}: only on <backup root>/<name>/clone, never on a base.`
    );
}

// ---------------------------------------------------------------------------------------------
// The verdict

/** Every count that differs between clone and restore (a key missing on one side differs). */
export function compareCounts(clone: Counts, restore: Counts): string[] {
  const keys = [...new Set([...Object.keys(clone), ...Object.keys(restore)])].sort();
  return keys
    .filter((key) => clone[key] !== restore[key])
    .map(
      (key) =>
        `${key}: clone ${clone[key] === undefined ? "absent" : String(clone[key])}, restore ${restore[key] === undefined ? "absent" : String(restore[key])}`
    );
}

export interface MigrationOutcome {
  readonly ok: boolean;
  readonly appliedBefore: number | null;
  readonly appliedAfter: number | null;
  readonly error: string | null;
}

export interface BackupResult {
  readonly name: string;
  readonly ok: boolean;
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly source: string;
  readonly clone: string | null;
  readonly dump: { readonly path: string; readonly sha256: string; readonly bytes: number } | null;
  readonly restoreRoot: string;
  readonly cold: string | null;
  readonly counts: { readonly clone: Counts | null; readonly restore: Counts | null };
  readonly differences: readonly string[];
  readonly migrations: MigrationOutcome | null;
  readonly error: string | null;
}

/** 0 when every base passed, else 1. */
export function exitCodeOf(results: readonly Pick<BackupResult, "ok">[]): number {
  return results.length > 0 && results.every((result) => result.ok) ? 0 : 1;
}

// ---------------------------------------------------------------------------------------------
// The run, over injectable operations

export interface RunningDatabase {
  /** Holds the password: pass it to the driver only, never print it. */
  readonly connectionString: string;
  stop(): Promise<void>;
}

export interface BackupOps {
  /** Throws unless `source` is a base folder; true while a PostgreSQL runs on it. */
  sourceRunning(source: string): Promise<boolean>;
  exists(path: string): Promise<boolean>;
  /** `cp -cR from to` (`to` must not exist). */
  cloneTree(from: string, to: string): Promise<void>;
  startServer(profileDir: string): Promise<RunningDatabase>;
  count(connectionString: string): Promise<Counts>;
  dump(
    connectionString: string,
    dumpRoot: string
  ): Promise<{ path: string; sha256: string; bytes: number }>;
  restore(slug: string, backupDir: string): Promise<RunningDatabase>;
  migrate(connectionString: string): Promise<MigrationOutcome>;
  now(): Date;
}

/** Backs up one base. Throws only on a refusal before anything is written. */
export async function backupReference(
  plan: BackupPlan,
  ops: BackupOps,
  repoRoot: string
): Promise<BackupResult> {
  const startedAt = ops.now().toISOString();
  for (const target of [plan.clone, plan.dumpRoot, plan.cold]) {
    await assertTarget(target, repoRoot);
    if (await ops.exists(target))
      throw new BackupRefusal(`${target} already exists: move it aside before a new backup.`);
  }
  const stopped = async (step: string) => {
    if (await ops.sourceRunning(plan.source))
      throw new BackupRefusal(
        `A PostgreSQL runs on ${plan.source} (${step}): stop the base; it is never copied live.`
      );
  };
  await stopped("before the clone");

  let clone: string | null = null;
  let dump: BackupResult["dump"] = null;
  let cold: string | null = null;
  let cloneCounts: Counts | null = null;
  let restoreCounts: Counts | null = null;
  let migrations: MigrationOutcome | null = null;
  let error: string | null = null;
  try {
    await ops.cloneTree(plan.source, plan.clone);
    clone = plan.clone;
    await stopped("during the clone");

    await assertStartable(plan.clone, repoRoot);
    const server = await ops.startServer(plan.clone);
    try {
      cloneCounts = await ops.count(server.connectionString);
      dump = await ops.dump(server.connectionString, plan.dumpRoot);
    } finally {
      await server.stop();
    }

    const restored = await ops.restore(plan.slug, dirname(dump.path));
    try {
      restoreCounts = await ops.count(restored.connectionString);
      migrations = await ops.migrate(restored.connectionString);
    } finally {
      await restored.stop();
    }

    await stopped("before the cold copy");
    await ops.cloneTree(plan.source, plan.cold);
    cold = plan.cold;
  } catch (caught) {
    error = caught instanceof Error ? caught.message : String(caught);
  }
  const differences = cloneCounts && restoreCounts ? compareCounts(cloneCounts, restoreCounts) : [];
  return {
    name: plan.name,
    ok: error === null && differences.length === 0 && migrations?.ok === true,
    startedAt,
    finishedAt: ops.now().toISOString(),
    source: plan.source,
    clone,
    dump,
    restoreRoot: plan.restoreRoot,
    cold,
    counts: { clone: cloneCounts, restore: restoreCounts },
    differences,
    migrations,
    error
  };
}

// ---------------------------------------------------------------------------------------------
// The real operations

async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

/** The D32 counts over one connection: the tables, then every AGE label's relation. */
export async function countReferenceRows(pool: PgPool): Promise<Counts> {
  const counts: Record<string, number | null> = {};
  for (const table of countedTables) {
    const { rows } = await pool.query<{ present: string | null }>(
      "select to_regclass($1)::text as present",
      [`public.${table}`]
    );
    if (!rows[0]?.present) {
      counts[table] = null;
      continue;
    }
    const counted = await pool.query<{ n: string }>(
      `select count(*)::text as n from public."${table}"`
    );
    counts[table] = Number(counted.rows[0]?.n ?? Number.NaN);
  }
  const catalog = await pool.query<{ present: string | null }>(
    "select to_regclass('ag_catalog.ag_label')::text as present"
  );
  if (catalog.rows[0]?.present) {
    const labels = await pool.query<{ graph: string; label: string; schema: string; rel: string }>(
      `select g.name::text as graph, l.name::text as label, n.nspname::text as schema, c.relname::text as rel
         from ag_catalog.ag_label l
         join ag_catalog.ag_graph g on g.graphid = l.graph
         join pg_class c on c.oid = l.relation
         join pg_namespace n on n.oid = c.relnamespace
        order by 1, 2`
    );
    for (const row of labels.rows) {
      const counted = await pool.query<{ n: string }>(
        `select count(*)::text as n from ${quoteIdentifier(row.schema)}.${quoteIdentifier(row.rel)}`
      );
      counts[`age:${row.graph}.${row.label}`] = Number(counted.rows[0]?.n ?? Number.NaN);
    }
  }
  return counts;
}

const quoteIdentifier = (name: string) => `"${name.replace(/"/gu, '""')}"`;

async function withPool<T>(connectionString: string, work: (pool: PgPool) => Promise<T>) {
  const pool = createPgPool({ connectionString, max: 1 });
  try {
    return await work(pool);
  } finally {
    await closePgPool(pool);
  }
}

async function appliedMigrations(pool: PgPool): Promise<number | null> {
  const { rows } = await pool.query<{ present: string | null }>(
    "select to_regclass('drizzle.__drizzle_migrations')::text as present"
  );
  if (!rows[0]?.present) return null;
  const counted = await pool.query<{ n: string }>(
    "select count(*)::text as n from drizzle.__drizzle_migrations"
  );
  return Number(counted.rows[0]?.n ?? Number.NaN);
}

export function realOps(repoRoot: string): BackupOps {
  return {
    async sourceRunning(source) {
      const dataDir = join(source, "database", "postgres-data");
      if (!(await pathExists(join(dataDir, "PG_VERSION"))))
        throw new BackupRefusal(`${source} is not a base: it has no database/postgres-data.`);
      let text: string;
      try {
        text = await readFile(join(dataDir, "postmaster.pid"), "utf8");
      } catch {
        return false;
      }
      const pid = Number(text.split("\n", 1)[0]);
      if (!Number.isInteger(pid) || pid <= 0) return false;
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    },
    exists: pathExists,
    async cloneTree(from, to) {
      await mkdir(dirname(to), { recursive: true });
      await execFileAsync("cp", ["-cR", from, to]);
    },
    async startServer(profileDir) {
      await assertStartable(profileDir, repoRoot);
      const server = await startProfileServer(profileDir, {
        repoRoot,
        allowIncomplete: true,
        startupTimeoutMs: 120_000
      });
      return { connectionString: server.connectionString, stop: () => server.stop() };
    },
    count: (connectionString) => withPool(connectionString, countReferenceRows),
    async dump(connectionString, dumpRoot) {
      await mkdir(dumpRoot, { recursive: true });
      const url = new URL(connectionString);
      const sidecar = resolvePostgresSidecarPaths({ cwd: repoRoot, env: process.env });
      const backup = await new BackupService({
        getDatabaseContext: () => ({
          connection: {
            host: url.hostname,
            port: Number(url.port),
            database: decodeURIComponent(url.pathname.slice(1)),
            user: decodeURIComponent(url.username),
            password: decodeURIComponent(url.password),
            connectionString
          },
          pgDumpPath: join(sidecar.binDir, "pg_dump")
        }),
        // The library database only: a reference base's vault and uploaded copies live outside it.
        getStorageSettings: async () => ({
          obsidianVaultPath: null,
          managedRoot: "Memora",
          obsidianSyncEnabled: false,
          obsidianSyncPaused: false,
          uploadCopiesEnabled: false,
          uploadCopiesFolderPath: null,
          updatedAt: new Date().toISOString()
        })
      }).create(dumpRoot);
      const path = join(backup.path, "database.dump");
      return { path, sha256: await sha256File(path), bytes: (await stat(path)).size };
    },
    async restore(slug, backupDir) {
      await restoreBackup({ slug, from: backupDir, keepRunning: true, force: true });
      const connection = await readConnection(scratchLayout(slug));
      if (!connection) throw new Error(`The restore of ${slug} left no connection file.`);
      return {
        connectionString: connection.connectionString,
        stop: async () => {
          await stopScratch(slug);
        }
      };
    },
    migrate: (connectionString) =>
      withPool(connectionString, async (pool) => {
        const appliedBefore = await appliedMigrations(pool);
        try {
          await runMigrations(pool, join(repoRoot, "packages", "db", "drizzle"), {
            seedFolder: join(repoRoot, "packages", "db", "seed")
          });
          return {
            ok: true,
            appliedBefore,
            appliedAfter: await appliedMigrations(pool),
            error: null
          };
        } catch (error) {
          return {
            ok: false,
            appliedBefore,
            appliedAfter: await appliedMigrations(pool).catch(() => null),
            error: error instanceof Error ? error.message : String(error)
          };
        }
      }),
    now: () => new Date()
  };
}

// ---------------------------------------------------------------------------------------------
// CLI

export function parseArgs(argv: readonly string[]): { bases: string[]; profilesRoot?: string } {
  const bases: string[] = [];
  let profilesRoot: string | undefined;
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    const value = argv[index + 1];
    if ((flag === "--base" || flag === "--profiles-root") && value === undefined)
      throw new BackupRefusal(`${flag} needs a value`);
    if (flag === "--base") bases.push(value!);
    else if (flag === "--profiles-root") profilesRoot = value!;
    else throw new BackupRefusal(`Unknown argument ${flag}`);
    index += 1;
  }
  return {
    bases: bases.length > 0 ? bases : [...defaultBases],
    ...(profilesRoot ? { profilesRoot } : {})
  };
}

async function main(argv: readonly string[]): Promise<number> {
  const repoRoot = resolve(import.meta.dirname, "../..");
  const { bases, profilesRoot } = parseArgs(argv);
  const ops = realOps(repoRoot);
  const results: BackupResult[] = [];
  for (const name of bases) {
    const plan = planBackup(name, { repoRoot, ...(profilesRoot ? { profilesRoot } : {}) });
    let result: BackupResult;
    try {
      result = await backupReference(plan, ops, repoRoot);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[backup-references] ${name}: refused: ${message}`);
      results.push({
        name,
        ok: false,
        startedAt: new Date().toISOString(),
        finishedAt: new Date().toISOString(),
        source: plan.source,
        clone: null,
        dump: null,
        restoreRoot: plan.restoreRoot,
        cold: null,
        counts: { clone: null, restore: null },
        differences: [],
        migrations: null,
        error: message
      });
      continue;
    }
    await mkdir(plan.workDir, { recursive: true });
    await writeFile(plan.resultFile, `${JSON.stringify(result, null, 2)}\n`);
    console.error(
      `[backup-references] ${name}: ${result.ok ? "ok" : "FAILED"} (${plan.resultFile})`
    );
    results.push(result);
  }
  console.log(JSON.stringify(results, null, 2));
  return exitCodeOf(results);
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exitCode = await main(process.argv.slice(2));
