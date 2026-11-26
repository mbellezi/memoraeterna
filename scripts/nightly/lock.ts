// The delegated hold of a nightly run (F6 D25, `exit-runs.md` 2 C1 and 5.3; T194a). At its lock
// instant the run writes `nightly:<run-id> pid <pid> run <run-id>` as the only line of the main
// checkout's `.cache/f2/LOCAL_MODEL_BUSY` and passes `MEMORA_SLOT_HOLDER=nightly:<run-id>` to every
// step; the journeys slot (`e2e/support/slots.ts`) then accepts the lock without rewriting or removing
// it. The run removes the line after its log line, and only while the file is still exactly its line.
//
// Stale (C1, D25, ruling 2): only a lock proven dead is moved aside. A holder with a pid is dead when
// `process.kill(pid, 0)` finds no process, or its readable start proves the pid reused (before the
// last boot, or after the lock's mtime). A lock with no pid at all cannot be judged dead: it is live
// unless its mtime is older than the last boot. A `nightly:<id>` line whose run has no log line is
// never stale: that run is recovered first. A stale lock is moved, never deleted, to
// `<run folder>/stale-lock.txt` (`stale-lock-2.txt` … when one is there). A lock that is a
// symlink is refused.
import {
  closeSync,
  fsyncSync,
  linkSync,
  lstatSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeSync
} from "node:fs";
import { link, lstat, mkdir, readFile, rename, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";

import {
  busyLockPath,
  delegatedHolderPattern,
  lockLine,
  mainCheckoutRoot,
  slotHolderKnob
} from "../../e2e/support/slots.ts";
import { pidLive, type HostProcess } from "./host.ts";
import { runIdPattern } from "./verdict.ts";

export { slotHolderKnob };

/** The machine's lock: `<main checkout>/.cache/f2/LOCAL_MODEL_BUSY` (`mainCheckoutRoot`). */
export function defaultLockPath(cwd: string): string {
  return busyLockPath(mainCheckoutRoot(cwd));
}

export function holderOf(runId: string): string {
  if (!runIdPattern.test(runId)) throw new Error(`not a run id: ${JSON.stringify(runId)}`);
  const holder = `nightly:${runId}`;
  if (!delegatedHolderPattern.test(holder)) throw new Error(`not a delegated holder: ${holder}`);
  return holder;
}

/** `nightly:<id> pid <pid> run <id>`: the soak's and the journeys' lock-line format. */
export function delegatedLockLine(runId: string, pid: number): string {
  return lockLine(holderOf(runId), runId, pid);
}

/** A step's environment: the given base plus `MEMORA_SLOT_HOLDER=nightly:<run-id>`. */
export function stepEnvironment(
  base: Readonly<Record<string, string>>,
  runId: string
): Record<string, string> {
  return { ...base, [slotHolderKnob]: holderOf(runId) };
}

export interface ParsedLock {
  first: string;
  /** The first token of the first line. */
  owner: string | null;
  /** `pid <n>` anywhere in the first line (`T29a calibrate-placement pid 123` has one). */
  pid: number | null;
  run: string | null;
}

/** The first line of a lock: its first token is the owner; `pid <n>` and `run <id>` are read anywhere in it. */
export function parseLock(text: string): ParsedLock {
  const first = (text.split("\n", 1)[0] ?? "").replace(/\r$/u, "").trim();
  const pid = /(?:^|\s)pid (\d+)(?:\s|$)/u.exec(first)?.[1];
  const run = /(?:^|\s)run (\S+)(?:\s|$)/u.exec(first)?.[1];
  return {
    first,
    owner: /^(\S+)/u.exec(first)?.[1] ?? null,
    pid: pid === undefined ? null : Number(pid),
    run: run ?? null
  };
}

export class LockRefusal extends Error {
  public readonly condition = "C1-holder" as const;
  public constructor(message: string) {
    super(message);
    this.name = "LockRefusal";
  }
}

export interface LockJudgement {
  stale: boolean;
  why: string;
}

export interface JudgeInput {
  lock: ParsedLock;
  lockMtimeMs: number;
  rows: readonly HostProcess[];
  isAlive: (pid: number) => boolean;
  bootTimeMs: number;
  /** Run ids with a run-log line. */
  loggedRuns: ReadonlySet<string>;
}

/** C1's stale rule for a lock that is not this run's (ruling 2: never move a lock not proven dead). */
export function judgeLock(input: JudgeInput): LockJudgement {
  const { lock } = input;
  const live = (pid: number) =>
    pidLive(pid, {
      rows: input.rows,
      isAlive: input.isAlive,
      bootTimeMs: input.bootTimeMs,
      notAfterMs: input.lockMtimeMs
    });
  if (lock.owner?.startsWith("nightly:")) {
    const run = lock.owner.slice("nightly:".length);
    if (!input.loggedRuns.has(run))
      return {
        stale: false,
        why: `${lock.owner}'s run has no log line: it is never stale; run \`run.ts recover ${run}\` first`
      };
  }
  if (lock.pid !== null)
    return live(lock.pid)
      ? { stale: false, why: `${lock.first.slice(0, 120)}: pid ${lock.pid} is live` }
      : { stale: true, why: `${lock.first.slice(0, 120)}: pid ${lock.pid} is not live` };
  if (input.lockMtimeMs < input.bootTimeMs)
    return {
      stale: true,
      why: `a pid-less lock written before the last boot (${lock.first.slice(0, 120)})`
    };
  return {
    stale: false,
    why: `a pid-less lock written since the last boot cannot be judged dead (${lock.first.slice(0, 120) || "empty"})`
  };
}

export interface HoldHooks {
  /** Test seam: runs after the stale lock is linked aside and before it is checked and unlinked. */
  afterLinkAside?: () => Promise<void>;
}

export interface HoldOptions {
  lockPath: string;
  runId: string;
  pid: number;
  /** `<log dir>/<run-id>`: where a stale lock is moved. */
  runFolder: string;
  rows: () => readonly HostProcess[];
  isAlive: (pid: number) => boolean;
  bootTimeMs: number;
  loggedRuns: ReadonlySet<string>;
  hooks?: HoldHooks;
}

export type ReleaseResult = "removed" | "absent" | "not-ours" | "extra-lines";

export interface DelegatedHold {
  holder: string;
  line: string;
  lockPath: string;
  /** The lock's mtime after the write: C1's leftover cut-off. */
  lockAtMs: number;
  /** Where a stale lock was moved, with the rule that made it stale. */
  movedAside: { path: string; why: string; text: string } | null;
  env: Record<string, string>;
  /** Removes the lock only while it is exactly this run's line. */
  release(): Promise<ReleaseResult>;
}

async function lstatOrNull(path: string) {
  try {
    return await lstat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

/** A free `stale-lock.txt`, `stale-lock-2.txt`, … in the run folder (never overwrites). */
async function moveAside(
  lockPath: string,
  runFolder: string,
  expected: string,
  hooks: HoldHooks | undefined
): Promise<string> {
  await mkdir(runFolder, { recursive: true });
  for (let index = 1; index < 1000; index += 1) {
    const target = join(runFolder, index === 1 ? "stale-lock.txt" : `stale-lock-${index}.txt`);
    try {
      // A hard link fails on an existing target, so nothing is ever overwritten.
      await link(lockPath, target);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") continue;
      throw error;
    }
    await hooks?.afterLinkAside?.();
    const moved = await readFile(target, "utf8");
    if (moved !== expected) {
      // The link is a second name of the lock: removing it leaves the lock as it is.
      await unlink(target);
      throw new LockRefusal(
        `${lockPath} changed while it was being moved aside; nothing was moved`
      );
    }
    await unlink(lockPath);
    return target;
  }
  throw new LockRefusal(`${runFolder} holds 999 stale locks; nothing was moved`);
}

function writeExclusive(path: string, text: string): void {
  let fd: number;
  try {
    fd = openSync(path, "wx", 0o644);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST")
      throw new LockRefusal(`${path} was taken by another task a moment ago`);
    throw error;
  }
  try {
    const buffer = Buffer.from(text, "utf8");
    if (writeSync(fd, buffer) !== buffer.length) throw new Error(`short write to ${path}`);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

/**
 * Takes the delegated hold at the lock instant: refuses (C1, `LockRefusal`) on a live holder, a
 * pid-less lock since the last boot, a symlink or a `nightly:` line whose run has no log line;
 * moves a lock proven dead aside; writes the run's line.
 */
export async function acquireDelegatedHold(options: HoldOptions): Promise<DelegatedHold> {
  const holder = holderOf(options.runId);
  const line = delegatedLockLine(options.runId, options.pid);
  await mkdir(dirname(options.lockPath), { recursive: true });
  let movedAside: DelegatedHold["movedAside"] = null;
  const status = await lstatOrNull(options.lockPath);
  if (status !== null) {
    if (status.isSymbolicLink())
      throw new LockRefusal(
        `${options.lockPath} is a symlink; the runner neither follows nor moves it`
      );
    const held = await readFile(options.lockPath, "utf8");
    const lock = parseLock(held);
    if (lock.owner === holder)
      throw new LockRefusal(
        lock.first === line
          ? `${options.lockPath} already holds this run's line`
          : `${options.lockPath} holds ${lock.first.slice(0, 120)}: an earlier attempt of ${options.runId}; recover it first`
      );
    const judgement = judgeLock({
      lock,
      lockMtimeMs: status.mtimeMs,
      rows: options.rows(),
      isAlive: options.isAlive,
      bootTimeMs: options.bootTimeMs,
      loggedRuns: options.loggedRuns
    });
    if (!judgement.stale) throw new LockRefusal(`${options.lockPath} is held: ${judgement.why}`);
    const path = await moveAside(options.lockPath, options.runFolder, held, options.hooks);
    movedAside = { path, why: judgement.why, text: held };
  }
  writeExclusive(options.lockPath, `${line}\n`);
  const lockAtMs = (await lstat(options.lockPath)).mtimeMs;
  return {
    holder,
    line,
    lockPath: options.lockPath,
    lockAtMs,
    movedAside,
    env: { [slotHolderKnob]: holder },
    release: () => releaseLine(options.lockPath, line)
  };
}

const isExactly = (text: string, line: string) => text.replace(/\r?\n$/u, "") === line;

export interface ReleaseHooks {
  /** Test seam: runs after the lock was read and before it is renamed to its private name. */
  afterRead?: () => Promise<void>;
}

/**
 * Removes the lock only while the file is exactly `line` (and its newline): a file with more lines
 * is left whole (`extra-lines`), a symlink or another task's lock is left (`not-ours`). The file is
 * renamed to a private name first and checked again, so a lock written in between survives: it is
 * linked back without overwriting a newer one.
 */
export async function releaseLine(
  lockPath: string,
  line: string,
  hooks?: ReleaseHooks
): Promise<ReleaseResult> {
  const status = await lstatOrNull(lockPath);
  if (status === null) return "absent";
  if (status.isSymbolicLink()) return "not-ours";
  const text = await readFile(lockPath, "utf8");
  if (parseLock(text).first !== line) return "not-ours";
  if (!isExactly(text, line)) return "extra-lines";
  await hooks?.afterRead?.();
  const aside = `${lockPath}.release-${process.pid}-${Date.now()}`;
  try {
    await rename(lockPath, aside);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "absent";
    throw error;
  }
  const moved = await readFile(aside, "utf8");
  if (!isExactly(moved, line)) {
    // Another task's lock: put it back without overwriting a newer one; if one is there, the
    // moved lock stays beside it under its private name (moved, never deleted).
    try {
      await link(aside, lockPath);
      await unlink(aside);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    return parseLock(moved).first === line ? "extra-lines" : "not-ours";
  }
  await unlink(aside);
  return "removed";
}

/**
 * `releaseLine` without awaiting, for a process that is about to exit (an `exit` listener, a forced
 * exit after a signal): the same rule, the same private rename and the same put-back.
 */
export function releaseLineSync(lockPath: string, line: string): ReleaseResult {
  let status;
  try {
    status = lstatSync(lockPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "absent";
    throw error;
  }
  if (status.isSymbolicLink()) return "not-ours";
  const text = readFileSync(lockPath, "utf8");
  if (parseLock(text).first !== line) return "not-ours";
  if (!isExactly(text, line)) return "extra-lines";
  const aside = `${lockPath}.release-${process.pid}-${Date.now()}`;
  try {
    renameSync(lockPath, aside);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "absent";
    throw error;
  }
  const moved = readFileSync(aside, "utf8");
  if (!isExactly(moved, line)) {
    try {
      linkSync(aside, lockPath);
      unlinkSync(aside);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    return parseLock(moved).first === line ? "extra-lines" : "not-ours";
  }
  unlinkSync(aside);
  return "removed";
}
