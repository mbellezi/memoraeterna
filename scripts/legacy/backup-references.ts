/**
 * O-TAG's backup of F6's reference bases before the first deleting commit (D32, T181).
 *
 * For each base of `docs/kpi-f6.md` section 1 (ENV-G `env-g`, ENV-F `env-f`, ENV-C `env-c` and the
 * soak-style base `env-g-local-m2b`), with the base's PostgreSQL stopped:
 * 0. Refusals before anything is written: a target or the result file that exists, a restore root
 *    or restore connection file that exists, a base whose PostgreSQL runs or that has a
 *    `postmaster.pid` (not shut down cleanly), and too little free space (twice the base's size).
 * 1. `cp -cR` of the base into `.cache/f6/scratch/backup/<name>/clone` (an APFS clone; whether it
 *    was one is told from the free space it took). The base under `.cache/profiles/` is only ever
 *    read by `cp`: PostgreSQL never starts on it. The SHA-256 of `global/pg_control` of the base
 *    and of the clone must match, before and after the clone.
 * 2. A scratch PostgreSQL on the clone; the counts on it, checked against a floor (the migrations
 *    table, `source_items` and `chunks` non-empty unless `floorOverrides` says otherwise); a dump
 *    in the desktop backup format through `BackupService` (as `scripts/select-matching-benchmark.ts`
 *    builds it; database only: no vault or uploaded-file copies, which live outside the base) into
 *    `<name>/dump/`.
 * 3. The dump restored through the restore tool (`scripts/db/backup-restore.ts`, the module behind
 *    `scripts/db/restore-backup.ts`, never with `force`) under slug `f6-backup-<name>`, in its only
 *    root `.cache/f0/scratch-f6-backup-<name>/`; its summary kept, and an AGE graph it reports "not
 *    queryable" fails the base; the same counts on the restore; the Areas state read (read-only
 *    SQL: the latest `topic-areas` job's status and `repairRevision`, and each local model's
 *    `decideValidation.runtimeBuild`); then `runMigrations` on the restore to the checked-out head.
 * 4. `cp -cR` of the stopped base into `<name>/cold`; the cold copy's `pg_control` must match, and
 *    the base's must still match after it.
 * One JSON result per base (`<name>/result.json`, printed too). Exit 1 when any base fails.
 *
 * The counts: the backup's key tables (`backupKeyTables`) plus `claims`, `claim_entity_links`,
 * `atomic_note_source_links`, `atomic_note_relations`, `relation_events`, `topic_placements`,
 * `change_sets`; then every other table of `public` (rules/data.md: every table's rows, clone
 * against restore); the applied migrations; and the AGE rows per graph and label. The restore
 * tool's own `keyTables` (which still list the F4-dropped `wiki_pages`) are not the verdict.
 *
 * The tool removes nothing: it never calls `rm`, `fs.rm` or the restore tool's `--remove`. On
 * SIGINT, SIGTERM or SIGHUP it stops the servers running at that moment, prints the commands that
 * stop the clone's and the restore's servers by hand and move the targets aside, and exits 130, 143
 * or 129. No server, copy or base starts after the signal; a copy or query already running is cut
 * by the exit.
 *
 * Usage, from the main checkout (the restore root and the scratch root are that checkout's):
 *   npx tsx scripts/legacy/backup-references.ts (--all | --base <name>...) [--profiles-root <abs dir>]
 */
import { execFile } from "node:child_process";
import { mkdir, readFile, realpath, stat, statfs, writeFile } from "node:fs/promises";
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
import {
  BackupVerificationError,
  backupKeyTables
} from "../../apps/desktop/src/main/services/backup-verifier.ts";
import { readConnection, restoreBackup, sha256File, stopScratch } from "../db/backup-restore.ts";
import { scratchLayout } from "../db/scratch-cluster.ts";
import { startProfileServer } from "../lib/profile-server.ts";

const execFileAsync = promisify(execFile);

/** The four reference bases of `docs/kpi-f6.md` section 1, by folder name. */
export const defaultBases = ["env-g", "env-f", "env-c", "env-g-local-m2b"] as const;

/** The tables counted first on clone and restore (D32); every other `public` table follows. */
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

/** The count key of the applied migrations (`drizzle.__drizzle_migrations`). */
export const migrationsKey = "drizzle.__drizzle_migrations";

/** Row counts by table (`null` when the table does not exist) and by `age:<graph>.<label>`. */
export type Counts = Readonly<Record<string, number | null>>;

export class BackupRefusal extends Error {
  public constructor(message: string) {
    super(message);
    this.name = "BackupRefusal";
  }
}

/** A command line the tool does not understand; main prints the usage with it. */
export class BackupUsageError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = "BackupUsageError";
  }
}

// ---------------------------------------------------------------------------------------------
// The floor

/** The fewest rows a reference base must hold; a base below it is not a reference. */
export interface Floor {
  readonly [migrationsKey]: number;
  readonly source_items: number;
  readonly chunks: number;
}

export const defaultFloor: Floor = { [migrationsKey]: 1, source_items: 1, chunks: 1 };

/** Per-base exceptions to the floor, with the reason in a comment (none at writing). */
export const floorOverrides: Readonly<Record<string, Partial<Floor>>> = {};

export const floorOf = (
  name: string,
  overrides: Readonly<Record<string, Partial<Floor>>> = floorOverrides
): Floor => ({ ...defaultFloor, ...overrides[name] });

/** Every floor entry the counts miss (an absent table misses any floor above 0). */
export function belowFloor(counts: Counts, floor: Floor): string[] {
  return Object.entries(floor)
    .filter(([key, least]) => least > 0 && (counts[key] ?? -1) < least)
    .map(
      ([key, least]) =>
        `below the floor: ${key} has ${counts[key] === undefined ? "no count" : String(counts[key])}, needs at least ${least}`
    );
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
  /** The restore tool's connection file, `.cache/f0/scratch-<slug>.json`. */
  readonly restoreConnectionFile: string;
  readonly floor: Floor;
}

const backupRootOf = (repoRoot: string) => join(repoRoot, ".cache", "f6", "scratch", "backup");
const profilesRootOf = (repoRoot: string) => join(repoRoot, ".cache", "profiles");

/** At most 30 characters, so the restore slug `f6-backup-<name>` stays within 40. */
const namePattern = /^[a-z0-9][a-z0-9-]{0,29}$/u;

export function planBackup(
  name: string,
  options: {
    readonly repoRoot: string;
    readonly profilesRoot?: string;
    readonly floorOverrides?: Readonly<Record<string, Partial<Floor>>>;
  }
): BackupPlan {
  if (!namePattern.test(name))
    throw new BackupRefusal(
      `Not a base name (lowercase letters, digits and dashes, at most 30): ${JSON.stringify(name)}`
    );
  const profilesRoot = options.profilesRoot ?? profilesRootOf(options.repoRoot);
  if (!isAbsolute(profilesRoot))
    throw new BackupRefusal(`--profiles-root must be absolute: ${profilesRoot}`);
  const workDir = join(backupRootOf(options.repoRoot), name);
  const slug = `f6-backup-${name}`;
  const f0 = join(options.repoRoot, ".cache", "f0");
  return {
    name,
    source: join(profilesRoot, name),
    workDir,
    clone: join(workDir, "clone"),
    dumpRoot: join(workDir, "dump"),
    cold: join(workDir, "cold"),
    resultFile: join(workDir, "result.json"),
    slug,
    restoreRoot: join(f0, `scratch-${slug}`),
    restoreConnectionFile: join(f0, `scratch-${slug}.json`),
    floor: floorOf(name, options.floorOverrides)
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

/** The AGE warnings of a restore that fail the base (a graph that does not answer Cypher). */
export const failingRestoreWarnings = (summary: RestoreReport): string[] =>
  summary.verification.warnings
    .filter((warning) => /not queryable/u.test(warning))
    .map((warning) => `restore: ${warning}`);

/** A failure's text for result.json; a backup verification keeps its class and detail. */
export const describeFailure = (caught: unknown): string =>
  caught instanceof BackupVerificationError
    ? `${caught.failure}: ${caught.detail}`
    : caught instanceof Error
      ? caught.message
      : String(caught);

export interface MigrationOutcome {
  readonly ok: boolean;
  readonly appliedBefore: number | null;
  readonly appliedAfter: number | null;
  readonly error: string | null;
}

/** `global/pg_control`'s fingerprint, and whether a `postmaster.pid` is there. */
export interface ControlState {
  readonly pgControlSha256: string;
  readonly postmasterPid: boolean;
}

/** The restore tool's summary, as far as the verdict reads it (`RestoreSummary` fits). */
export interface RestoreReport {
  readonly reused: boolean;
  readonly sourceSha256: string;
  readonly verification: {
    readonly ok: boolean;
    readonly warnings: readonly string[];
    readonly problems: readonly string[];
    readonly ageGraphs: readonly {
      readonly name: string;
      readonly vertices: number | null;
      readonly error: string | null;
    }[];
  };
}

/** What the restored base says about Areas before `runMigrations` touches it. */
export interface AreasState {
  readonly topicAreasJob: {
    /** The job's own status (`jobs.status`). */
    readonly status: string;
    /** The Areas outcome the job recorded (`result->>'status'`), when it recorded one. */
    readonly resultStatus: string | null;
    readonly repairRevision: number | null;
    readonly createdAt: string;
  } | null;
  readonly localModels: readonly {
    readonly modelId: string;
    readonly runtimeBuild: string | null;
  }[];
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
  readonly space: {
    readonly sourceBytes: number;
    readonly requiredFreeBytes: number;
    readonly freeBytesBefore: number;
    readonly freeBytesAfterClone: number | null;
    /** True when the clone took less than half the base's size in free space (an APFS clone). */
    readonly copyWasClone: boolean | null;
  } | null;
  readonly fingerprints: {
    readonly sourceBefore: string | null;
    readonly clone: string | null;
    readonly sourceAfterClone: string | null;
    readonly cold: string | null;
    readonly sourceAfterCold: string | null;
  };
  readonly floor: Floor;
  readonly counts: { readonly clone: Counts | null; readonly restore: Counts | null };
  readonly differences: readonly string[];
  /** Floor misses, failing restore warnings and fingerprint mismatches. */
  readonly problems: readonly string[];
  readonly restoreSummary: RestoreReport | null;
  readonly areas: AreasState | null;
  readonly migrations: MigrationOutcome | null;
  readonly error: string | null;
}

/** A base refused before anything was written (no result file). */
export interface BackupRefused {
  readonly name: string;
  readonly ok: false;
  readonly refused: string;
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
  /** The command that stops this server by hand when the tool could not. */
  readonly recovery: string;
  stop(): Promise<void>;
}

export interface RestoredDatabase extends RunningDatabase {
  readonly summary: RestoreReport;
}

export interface BackupOps {
  /** Throws unless `source` is a base folder; true while a PostgreSQL runs on it. */
  sourceRunning(source: string): Promise<boolean>;
  /** The `pg_control` fingerprint of a profile-shaped folder (`database/postgres-data`). */
  controlState(profileDir: string): Promise<ControlState>;
  exists(path: string): Promise<boolean>;
  /** Bytes a folder takes on disk. */
  sizeBytes(path: string): Promise<number>;
  /** Free bytes on the volume of a path (its nearest existing ancestor). */
  freeBytes(path: string): Promise<number>;
  /** `cp -cR from to` (`to` must not exist). */
  cloneTree(from: string, to: string): Promise<void>;
  startServer(profileDir: string): Promise<RunningDatabase>;
  count(connectionString: string): Promise<Counts>;
  dump(
    connectionString: string,
    dumpRoot: string
  ): Promise<{ path: string; sha256: string; bytes: number }>;
  restore(slug: string, backupDir: string): Promise<RestoredDatabase>;
  readAreas(connectionString: string): Promise<AreasState>;
  migrate(connectionString: string): Promise<MigrationOutcome>;
  now(): Date;
}

/** Free space the run needs before the clone: twice the base (the restore and the dump). */
export const requiredFreeBytes = (sourceBytes: number) => 2 * sourceBytes;

/**
 * Backs up one base. Throws only on a refusal before anything is written. `active` holds the
 * servers running at any moment, for a signal handler to stop; once `interrupted()` is true no
 * server or copy starts (the base fails with "interrupted").
 */
export async function backupReference(
  plan: BackupPlan,
  ops: BackupOps,
  repoRoot: string,
  active: Set<RunningDatabase> = new Set(),
  interrupted: () => boolean = () => false
): Promise<BackupResult> {
  const startedAt = ops.now().toISOString();
  for (const target of [plan.clone, plan.dumpRoot, plan.cold, plan.resultFile]) {
    await assertTarget(target, repoRoot);
    if (await ops.exists(target))
      throw new BackupRefusal(`${target} already exists: move it aside before a new backup.`);
  }
  for (const restorePath of [plan.restoreRoot, plan.restoreConnectionFile])
    if (await ops.exists(restorePath))
      throw new BackupRefusal(
        `${restorePath} already exists: the restore would reuse or discard it; move it aside first.`
      );
  const stopped = async (step: string) => {
    if (await ops.sourceRunning(plan.source))
      throw new BackupRefusal(
        `A PostgreSQL runs on ${plan.source} (${step}): stop the base; it is never copied live.`
      );
  };
  await stopped("before the clone");
  const sourceBefore = await ops.controlState(plan.source);
  if (sourceBefore.postmasterPid)
    throw new BackupRefusal(
      `${plan.source} has a postmaster.pid: the base was not shut down cleanly: stop here and ask the owner; never start PostgreSQL on a base or edit it (D32).`
    );
  const sourceBytes = await ops.sizeBytes(plan.source);
  const required = requiredFreeBytes(sourceBytes);
  const freeBytesBefore = await ops.freeBytes(plan.workDir);
  if (freeBytesBefore < required)
    throw new BackupRefusal(
      `${freeBytesBefore} bytes free, ${required} needed (twice the base's ${sourceBytes}): free space first.`
    );

  let clone: string | null = null;
  let dump: BackupResult["dump"] = null;
  let cold: string | null = null;
  let freeBytesAfterClone: number | null = null;
  const fingerprints: { -readonly [K in keyof BackupResult["fingerprints"]]: string | null } = {
    sourceBefore: sourceBefore.pgControlSha256,
    clone: null,
    sourceAfterClone: null,
    cold: null,
    sourceAfterCold: null
  };
  let cloneCounts: Counts | null = null;
  let restoreCounts: Counts | null = null;
  let restoreSummary: RestoreReport | null = null;
  let areas: AreasState | null = null;
  let migrations: MigrationOutcome | null = null;
  const problems: string[] = [];
  let error: string | null = null;
  /** Throws when a copy's or the base's `pg_control` moved away from the base's first one. */
  const sameControl = (label: string, state: ControlState) => {
    if (state.postmasterPid) throw new Error(`${label} has a postmaster.pid`);
    if (state.pgControlSha256 !== sourceBefore.pgControlSha256)
      throw new Error(
        `pg_control of ${label} (${state.pgControlSha256}) differs from the base's (${sourceBefore.pgControlSha256})`
      );
  };
  const notInterrupted = (step: string) => {
    if (interrupted()) throw new Error(`interrupted before ${step}`);
  };
  const running = async <T>(
    database: RunningDatabase,
    work: (database: RunningDatabase) => Promise<T>
  ) => {
    active.add(database);
    try {
      return await work(database);
    } finally {
      await database.stop();
      active.delete(database);
    }
  };
  try {
    await ops.cloneTree(plan.source, plan.clone);
    clone = plan.clone;
    freeBytesAfterClone = await ops.freeBytes(plan.workDir);
    const cloneState = await ops.controlState(plan.clone);
    fingerprints.clone = cloneState.pgControlSha256;
    await stopped("during the clone");
    const afterClone = await ops.controlState(plan.source);
    fingerprints.sourceAfterClone = afterClone.pgControlSha256;
    sameControl("the clone", cloneState);
    sameControl("the base after the clone", afterClone);

    await assertStartable(plan.clone, repoRoot);
    notInterrupted("the clone's server");
    await running(await ops.startServer(plan.clone), async (server) => {
      cloneCounts = await ops.count(server.connectionString);
      problems.push(...belowFloor(cloneCounts, plan.floor));
      dump = await ops.dump(server.connectionString, plan.dumpRoot);
    });

    notInterrupted("the restore");
    const restored = await ops.restore(plan.slug, dirname(dump!.path));
    restoreSummary = restored.summary;
    problems.push(...failingRestoreWarnings(restored.summary));
    await running(restored, async (database) => {
      restoreCounts = await ops.count(database.connectionString);
      areas = await ops.readAreas(database.connectionString);
      migrations = await ops.migrate(database.connectionString);
    });

    await stopped("before the cold copy");
    notInterrupted("the cold copy");
    await ops.cloneTree(plan.source, plan.cold);
    const coldState = await ops.controlState(plan.cold);
    fingerprints.cold = coldState.pgControlSha256;
    const afterCold = await ops.controlState(plan.source);
    fingerprints.sourceAfterCold = afterCold.pgControlSha256;
    sameControl("the cold copy", coldState);
    sameControl("the base after the cold copy", afterCold);
    cold = plan.cold;
  } catch (caught) {
    error = describeFailure(caught);
  }
  const differences = cloneCounts && restoreCounts ? compareCounts(cloneCounts, restoreCounts) : [];
  const migrated = migrations as MigrationOutcome | null;
  return {
    name: plan.name,
    ok:
      error === null &&
      cold !== null &&
      differences.length === 0 &&
      problems.length === 0 &&
      migrated?.ok === true,
    startedAt,
    finishedAt: ops.now().toISOString(),
    source: plan.source,
    clone,
    dump,
    restoreRoot: plan.restoreRoot,
    cold,
    space: {
      sourceBytes,
      requiredFreeBytes: required,
      freeBytesBefore,
      freeBytesAfterClone,
      copyWasClone:
        freeBytesAfterClone === null
          ? null
          : freeBytesBefore - freeBytesAfterClone < sourceBytes / 2
    },
    fingerprints,
    floor: plan.floor,
    counts: { clone: cloneCounts, restore: restoreCounts },
    differences,
    problems,
    restoreSummary,
    areas,
    migrations: migrated,
    error
  };
}

/** The command that stops a profile-shaped folder's server by hand. */
export const pgCtlStop = (pgCtl: string, profileDir: string) =>
  `${pgCtl} -D ${join(profileDir, "database", "postgres-data")} stop -m fast`;

/**
 * The commands that clean up after an interrupted run of one base (printed, never run). The
 * clone's stop is always there: a signal during the server's start leaves no handle to stop.
 */
export function recoveryCommands(
  plan: BackupPlan,
  active: Iterable<RunningDatabase>,
  pgCtl: string
): string[] {
  return [
    ...new Set([
      ...[...active].map((database) => database.recovery),
      pgCtlStop(pgCtl, plan.clone),
      `npx tsx scripts/db/restore-backup.ts --stop --name ${plan.slug}`,
      `mv ${plan.workDir} ~/.Trash/${plan.name}-backup-interrupted`,
      `mv ${plan.restoreRoot} ${plan.restoreConnectionFile} ~/.Trash/`
    ])
  ];
}

/** The exit code after each handled signal (128 + its number). */
export const signalExitCodes = { SIGHUP: 129, SIGINT: 130, SIGTERM: 143 } as const;
export type HandledSignal = keyof typeof signalExitCodes;

/**
 * What a signal does: stops every running server (a failed stop is printed), then prints the
 * recovery commands of the base in progress. Returns the exit code; the caller exits with it.
 */
export async function stopOnSignal(
  signal: HandledSignal,
  state: {
    readonly active: Set<RunningDatabase>;
    readonly current: BackupPlan | null;
    readonly pgCtl: string;
  },
  log: (line: string) => void
): Promise<number> {
  log(`[backup-references] ${signal}: stopping ${state.active.size} server(s)`);
  for (const database of [...state.active])
    try {
      await database.stop();
      state.active.delete(database);
    } catch (error) {
      log(`[backup-references] a stop failed: ${describeFailure(error)}`);
    }
  if (state.current)
    log(
      `[backup-references] ${state.current.name} was interrupted. To clean up by hand:\n  ${recoveryCommands(state.current, state.active, state.pgCtl).join("\n  ")}`
    );
  return signalExitCodes[signal];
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

async function nearestExisting(path: string): Promise<string> {
  let current = resolve(path);
  while (!(await pathExists(current))) {
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return current;
}

/** The counts over one connection: the listed tables, every other public table, migrations, AGE. */
export async function countReferenceRows(pool: PgPool): Promise<Counts> {
  const counts: Record<string, number | null> = {};
  const countOf = async (relation: string) => {
    const counted = await pool.query<{ n: string }>(`select count(*)::text as n from ${relation}`);
    return Number(counted.rows[0]?.n ?? Number.NaN);
  };
  for (const table of countedTables) {
    const { rows } = await pool.query<{ present: string | null }>(
      "select to_regclass($1)::text as present",
      [`public.${table}`]
    );
    counts[table] = rows[0]?.present ? await countOf(`public.${quoteIdentifier(table)}`) : null;
  }
  const others = await pool.query<{ name: string }>(
    "select tablename::text as name from pg_tables where schemaname = 'public' order by 1"
  );
  for (const { name } of others.rows)
    if (!(name in counts)) counts[name] = await countOf(`public.${quoteIdentifier(name)}`);
  counts[migrationsKey] = await appliedMigrations(pool);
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
    for (const row of labels.rows)
      counts[`age:${row.graph}.${row.label}`] = await countOf(
        `${quoteIdentifier(row.schema)}.${quoteIdentifier(row.rel)}`
      );
  }
  return counts;
}

const quoteIdentifier = (name: string) => `"${name.replace(/"/gu, '""')}"`;

/** The Areas state, in one read-only transaction (`runMigrations` has not run yet). */
export async function readAreasState(pool: PgPool): Promise<AreasState> {
  const client = await pool.connect();
  try {
    await client.query("begin transaction read only");
    const present = async (table: string) =>
      Boolean(
        (
          await client.query<{ present: string | null }>(
            "select to_regclass($1)::text as present",
            [`public.${table}`]
          )
        ).rows[0]?.present
      );
    const job = (await present("jobs"))
      ? (
          await client.query<{
            status: string;
            outcome: string | null;
            repair: string | null;
            created: string;
          }>(
            `select status::text as status, result->>'status' as outcome,
                    result->>'repairRevision' as repair,
                    created_at::text as created
               from jobs where type = 'topic-areas'
              order by (status in ('queued', 'running')) desc, created_at desc limit 1`
          )
        ).rows[0]
      : undefined;
    const models = (await present("local_models"))
      ? (
          await client.query<{ model: string; build: string | null }>(
            `select model_id as model, metadata->'decideValidation'->>'runtimeBuild' as build
               from local_models order by model_id`
          )
        ).rows
      : [];
    await client.query("commit");
    return {
      topicAreasJob: job
        ? {
            status: job.status,
            resultStatus: job.outcome,
            repairRevision: job.repair === null ? null : Number(job.repair),
            createdAt: job.created
          }
        : null,
      localModels: models.map((row) => ({ modelId: row.model, runtimeBuild: row.build }))
    };
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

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

/** True while the process exists; a process of another user (EPERM) exists too. */
function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

export function realOps(repoRoot: string): BackupOps {
  const sidecar = () => resolvePostgresSidecarPaths({ cwd: repoRoot, env: process.env });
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
      return processAlive(pid);
    },
    async controlState(profileDir) {
      const dataDir = join(profileDir, "database", "postgres-data");
      return {
        pgControlSha256: await sha256File(join(dataDir, "global", "pg_control")),
        postmasterPid: await pathExists(join(dataDir, "postmaster.pid"))
      };
    },
    exists: pathExists,
    async sizeBytes(path) {
      const { stdout } = await execFileAsync("du", ["-sk", path]);
      return Number(stdout.trim().split(/\s+/u)[0]) * 1024;
    },
    async freeBytes(path) {
      const volume = await statfs(await nearestExisting(path));
      return volume.bavail * volume.bsize;
    },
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
      return {
        connectionString: server.connectionString,
        recovery: pgCtlStop(join(sidecar().binDir, "pg_ctl"), profileDir),
        stop: () => server.stop()
      };
    },
    count: (connectionString) => withPool(connectionString, countReferenceRows),
    async dump(connectionString, dumpRoot) {
      await mkdir(dumpRoot, { recursive: true });
      const url = new URL(connectionString);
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
          pgDumpPath: join(sidecar().binDir, "pg_dump")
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
      // Never `force`: the run refused an existing restore root and connection file before.
      const summary = await restoreBackup({
        slug,
        from: backupDir,
        keepRunning: true,
        force: false
      });
      const connection = await readConnection(scratchLayout(slug));
      if (!connection) throw new Error(`The restore of ${slug} left no connection file.`);
      return {
        connectionString: connection.connectionString,
        recovery: `npx tsx scripts/db/restore-backup.ts --stop --name ${slug}`,
        summary,
        stop: async () => {
          await stopScratch(slug);
        }
      };
    },
    readAreas: (connectionString) => withPool(connectionString, readAreasState),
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
            error: describeFailure(error)
          };
        }
      }),
    now: () => new Date()
  };
}

// ---------------------------------------------------------------------------------------------
// CLI

export const usage = `Usage: npx tsx scripts/legacy/backup-references.ts (--all | --base <name>...) [--profiles-root <abs dir>]
  --all                 the four reference bases: ${defaultBases.join(", ")}
  --base <name>         one base folder under the profiles root (repeatable)
  --profiles-root <dir> where the bases live (default: .cache/profiles of this checkout)`;

export function parseArgs(argv: readonly string[]): { bases: string[]; profilesRoot?: string } {
  const bases: string[] = [];
  let all = false;
  let profilesRoot: string | undefined;
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === "--all") {
      all = true;
      continue;
    }
    const value = argv[index + 1];
    if (flag !== "--base" && flag !== "--profiles-root")
      throw new BackupUsageError(`Unknown argument ${String(flag)}`);
    if (value === undefined || value.startsWith("--"))
      throw new BackupUsageError(`${flag} needs a value`);
    if (flag === "--base") bases.push(value);
    else profilesRoot = value;
    index += 1;
  }
  if (all && bases.length > 0) throw new BackupUsageError("--all and --base exclude each other");
  if (!all && bases.length === 0) throw new BackupUsageError("Name the bases: --all or --base");
  return { bases: all ? [...defaultBases] : bases, ...(profilesRoot ? { profilesRoot } : {}) };
}

async function main(argv: readonly string[]): Promise<number> {
  const repoRoot = resolve(import.meta.dirname, "../..");
  const active = new Set<RunningDatabase>();
  let current: BackupPlan | null = null;
  let interrupted = false;
  const pgCtl = () => {
    try {
      return join(
        resolvePostgresSidecarPaths({ cwd: repoRoot, env: process.env }).binDir,
        "pg_ctl"
      );
    } catch {
      return "pg_ctl";
    }
  };
  const onSignal = (signal: HandledSignal) => {
    if (interrupted) return;
    interrupted = true;
    void stopOnSignal(signal, { active, current, pgCtl: pgCtl() }, (line) =>
      console.error(line)
    ).then((code) => process.exit(code));
  };
  for (const signal of Object.keys(signalExitCodes) as HandledSignal[])
    process.once(signal, () => onSignal(signal));
  try {
    const { bases, profilesRoot } = parseArgs(argv);
    const ops = realOps(repoRoot);
    const results: (BackupResult | BackupRefused)[] = [];
    for (const name of bases) {
      if (interrupted) break;
      let result: BackupResult;
      try {
        const plan = planBackup(name, { repoRoot, ...(profilesRoot ? { profilesRoot } : {}) });
        if (plan.restoreRoot !== scratchLayout(plan.slug).root)
          throw new BackupRefusal(
            `The restore tool's root ${scratchLayout(plan.slug).root} is not ${plan.restoreRoot}: run from one checkout.`
          );
        current = plan;
        result = await backupReference(plan, ops, repoRoot, active, () => interrupted);
        if (interrupted) break;
        await mkdir(plan.workDir, { recursive: true });
        await writeFile(plan.resultFile, `${JSON.stringify(result, null, 2)}\n`);
        console.error(
          `[backup-references] ${name}: ${result.ok ? "ok" : "FAILED"} (${plan.resultFile})`
        );
      } catch (error) {
        const message = describeFailure(error);
        console.error(`[backup-references] ${name}: refused: ${message}`);
        results.push({ name, ok: false, refused: message });
        continue;
      } finally {
        current = null;
      }
      results.push(result);
    }
    console.log(JSON.stringify(results, null, 2));
    return exitCodeOf(results);
  } catch (error) {
    if (error instanceof BackupUsageError) {
      console.error(`${error.message}\n${usage}`);
      return 2;
    }
    console.error(`[backup-references] ${describeFailure(error)}`);
    return 1;
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exitCode = await main(process.argv.slice(2));
