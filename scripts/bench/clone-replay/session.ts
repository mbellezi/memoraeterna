/**
 * A read-only session on an APFS copy of a kept soak clone (SOAK24B repairs, card R0).
 *
 * The kept clone (`.cache/f4/scratch/soak24b-repairs-20261115T015041Z`) is never written: its
 * `database` folder is copied with `cp -c -R` (an APFS clone) to a fresh folder, the copy's stale
 * `postmaster.pid` is removed, and a scratch PostgreSQL starts on the copy through
 * `scripts/lib/profile-server.ts` on a dynamic port (the method of
 * `.cache/f4/close/soak24b-repair-reasons.sh`, with the guards of T169). Every connection opens
 * read-only (`default_transaction_read_only`), which the session checks before it hands the pool
 * out. The server stops on `stop()`, on SIGINT and on SIGTERM; the copy is left in place for the
 * orchestrator to delete (it holds a copy of the soak library and its connection file).
 *
 * It refuses to start while a Memora Electron runs (DEV, a packaged copy, a journey: they hold the
 * DEV-app slot), when the copy target already exists, when the source is not a clone folder with a
 * `database/postgres-data`, or while a PostgreSQL still runs on the source.
 *
 * The copy goes under `.cache/f5/scratch/clone-replay-<utc>/`, not `.cache/f5/repairs/clone-work/`
 * as the card first wrote: `profile-server.ts` starts PostgreSQL only on folders under
 * `.cache/f<N>/scratch/` (its refusal of real profiles is the guard worth keeping).
 */
import { execFile } from "node:child_process";
import { mkdir, readFile, realpath, rm, stat } from "node:fs/promises";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";

import pg from "pg";

import { memoraElectrons, processRows, type ProcessRow } from "../../../e2e/support/slots.ts";
import { startProfileServer, type ProfileServer } from "../../lib/profile-server.ts";

const execFileAsync = promisify(execFile);

/** The kept SOAK24B clone the repair cards read (never written). */
export const defaultCloneName = "soak24b-repairs-20261115T015041Z";

export class SessionRefusal extends Error {
  public constructor(message: string) {
    super(message);
    this.name = "SessionRefusal";
  }
}

export interface CloneSessionOptions {
  /** The data root (`<main checkout>/.cache`): the copy goes under `<dataRoot>/f5/scratch/`. */
  dataRoot: string;
  /** The kept clone folder (it holds `database/`). */
  clone: string;
  /** UTC stamp of the copy's folder name; now when absent. */
  stamp?: string;
  /** The process table (tests pass rows). */
  processes?: () => ProcessRow[];
  env?: NodeJS.ProcessEnv;
  log?: (message: string) => void;
}

export interface CloneSession {
  /** A read-only pool: every connection runs with `default_transaction_read_only=on`. */
  readonly pool: pg.Pool;
  /** The copy's folder (left in place). */
  readonly copy: string;
  readonly clone: string;
  stop(): Promise<void>;
}

export function utcStamp(now: Date = new Date()): string {
  return now
    .toISOString()
    .replace(/[-:]/gu, "")
    .replace(/\.\d+Z$/u, "Z");
}

/** Refuses while a Memora Electron runs: it holds the DEV-app slot the exports need. */
export function assertNoMemoraElectron(rows: readonly ProcessRow[]): void {
  const running = memoraElectrons(rows);
  if (running.length > 0)
    throw new SessionRefusal(
      `A Memora Electron runs, so the DEV-app slot is taken:\n  ${running.join("\n  ")}`
    );
}

/** The copy's folder for a stamp: `<dataRoot>/f5/scratch/clone-replay-<stamp>`. */
export function copyTarget(dataRoot: string, stamp: string): string {
  if (!/^\d{8}T\d{6}Z$/u.test(stamp)) throw new Error(`Not a UTC stamp: ${stamp}`);
  return join(resolve(dataRoot), "f5", "scratch", `clone-replay-${stamp}`);
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

/** The real path of `path`, which may not exist yet: its nearest existing ancestor's, joined back. */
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

/** Whether a `postmaster.pid` names a live process (a server still runs on that data folder). */
async function postmasterAlive(dataDir: string): Promise<boolean> {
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
}

/**
 * Checks a session can start, before anything is copied: no Memora Electron, a source clone with a
 * stopped cluster, a target that does not exist yet and is not inside the source. Returns the real
 * source and the target.
 */
export async function planCopy(
  options: Pick<CloneSessionOptions, "dataRoot" | "clone" | "stamp" | "processes">
): Promise<{ source: string; target: string }> {
  assertNoMemoraElectron((options.processes ?? processRows)());
  let source: string;
  try {
    source = await realpath(resolve(options.clone));
  } catch {
    throw new SessionRefusal(`The clone ${options.clone} does not exist.`);
  }
  const dataDir = join(source, "database", "postgres-data");
  if (!(await exists(dataDir)) || !(await exists(join(source, "database", "dev-connection.json"))))
    throw new SessionRefusal(
      `${source} is not a clone folder: it needs database/postgres-data and database/dev-connection.json.`
    );
  if (await postmasterAlive(dataDir))
    throw new SessionRefusal(
      `A PostgreSQL still runs on ${dataDir}: the clone is never opened live.`
    );
  const target = copyTarget(options.dataRoot, options.stamp ?? utcStamp());
  const inside = relative(source, await realpathOfNearestAncestor(target));
  if (inside === "" || (!inside.startsWith("..") && !inside.startsWith(sep)))
    throw new SessionRefusal(`The copy ${target} would be written inside the clone ${source}.`);
  if (await exists(target)) throw new SessionRefusal(`The copy target ${target} already exists.`);
  return { source, target };
}

/** What `assertReadOnly` needs of a pool or a client. */
export interface Queryable {
  query(text: string): Promise<{ rows: unknown[] }>;
}

/** Throws unless the connection runs with `default_transaction_read_only` on. */
export async function assertReadOnly(client: Queryable): Promise<void> {
  const result = await client.query("show default_transaction_read_only");
  const row = result.rows[0] as { default_transaction_read_only?: unknown } | undefined;
  const value = row?.default_transaction_read_only;
  if (value !== "on")
    throw new Error(
      `The session is not read-only (default_transaction_read_only = ${String(value)}).`
    );
}

/** The pool's options: read-only connections with a statement bound, as the benches open theirs. */
export function readOnlyPoolConfig(connectionString: string): pg.PoolConfig {
  return {
    connectionString,
    max: 4,
    options: "-c default_transaction_read_only=on -c statement_timeout=300000"
  };
}

/** Copies the clone, starts the scratch server on the copy and returns a read-only session. */
export async function openCloneSession(options: CloneSessionOptions): Promise<CloneSession> {
  const log = options.log ?? ((message: string) => console.error(`[clone-replay] ${message}`));
  const { source, target } = await planCopy(options);
  await mkdir(target, { recursive: true });
  // An APFS clone: the copy shares blocks with the clone until it is written; the clone is only read.
  await execFileAsync("cp", ["-c", "-R", join(source, "database"), join(target, "database")]);
  await rm(join(target, "database", "postgres-data", "postmaster.pid"), { force: true });
  log(`copied ${source}/database to ${target}/database (left in place)`);

  const repoRoot = resolve(options.dataRoot, "..");
  let server: ProfileServer | null = null;
  let pool: pg.Pool | null = null;
  let stopped = false;
  const stop = async (): Promise<void> => {
    if (stopped) return;
    stopped = true;
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
    if (pool) await pool.end().catch(() => undefined);
    if (server) {
      await server.stop();
      log("scratch PostgreSQL stopped");
    }
  };
  const onSignal = (): void => {
    void stop().finally(() => process.exit(130));
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);
  try {
    server = await startProfileServer(target, {
      repoRoot,
      allowIncomplete: true,
      startupTimeoutMs: 120_000,
      ...(options.env ? { env: options.env } : {})
    });
    pool = new pg.Pool(readOnlyPoolConfig(server.connectionString));
    await assertReadOnly(pool);
    log(`scratch PostgreSQL on the copy, read-only (database ${server.database})`);
    return { pool, copy: target, clone: source, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}

/** Runs `work` on a session and always stops the server. */
export async function withCloneSession<T>(
  options: CloneSessionOptions,
  work: (session: CloneSession) => Promise<T>
): Promise<T> {
  const session = await openCloneSession(options);
  try {
    return await work(session);
  } finally {
    await session.stop();
  }
}
