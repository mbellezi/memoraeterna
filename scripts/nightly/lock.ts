// The delegated hold of a nightly run (F6 D25, `exit-runs.md` 2 C1 and 5.3; T194a). At its lock
// instant the run writes `nightly:<run-id> pid <pid> run <run-id>` as the only line of the main
// checkout's `.cache/f2/LOCAL_MODEL_BUSY` and passes `MEMORA_SLOT_HOLDER=nightly:<run-id>` to every
// step; the journeys slot (`e2e/support/slots.ts`) then accepts the lock without rewriting or removing
// it. The run removes the line after its log line, and only while it is still its own line.
//
// Stale (C1, D25): a holder whose pid is not live (live: started after the last boot and no later
// than the lock's mtime), or a pid-less lock that is not `nightly:`. A `nightly:<id>` line whose run
// has no log line is never stale: that run is recovered first. A stale lock is moved, never deleted,
// to `<run folder>/stale-lock.txt` (`stale-lock-2.txt` … when one is there).
import { closeSync, fsyncSync, openSync, writeSync } from "node:fs";
import { link, mkdir, readFile, rename, stat, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";

import {
  busyLockPath,
  delegatedHolderPattern,
  lockLine,
  mainCheckoutRoot,
  slotHolderKnob
} from "../../e2e/support/slots.ts";
import { isLive, type HostProcess } from "./host.ts";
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
  owner: string | null;
  pid: number | null;
  run: string | null;
}

/** The first line of a lock: `<owner>[ pid <pid>][ run <run>]`; anything else has no owner. */
export function parseLock(text: string): ParsedLock {
  const first = text.split("\n", 1)[0]?.trim() ?? "";
  const match = /^(\S+)(?: pid (\d+))?(?: run (\S+))?$/u.exec(first);
  return {
    first,
    owner: match?.[1] ?? null,
    pid: match?.[2] === undefined ? null : Number(match[2]),
    run: match?.[3] ?? null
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
  bootTimeMs: number;
  /** Run ids with a run-log line. */
  loggedRuns: ReadonlySet<string>;
}

/** C1's stale rule for a lock that is not this run's. */
export function judgeLock(input: JudgeInput): LockJudgement {
  const { lock } = input;
  const holderLive = (pid: number) =>
    input.rows.some((row) => row.pid === pid && isLive(row, input.bootTimeMs, input.lockMtimeMs));
  if (lock.owner?.startsWith("nightly:")) {
    const run = lock.owner.slice("nightly:".length);
    if (!input.loggedRuns.has(run))
      return {
        stale: false,
        why: `${lock.owner}'s run has no log line: it is never stale; run \`run.ts recover ${run}\` first`
      };
    if (lock.pid !== null && holderLive(lock.pid))
      return { stale: false, why: `${lock.owner} pid ${lock.pid} is live` };
    return {
      stale: true,
      why: `${lock.owner} has its log line and ${lock.pid === null ? "no pid" : `pid ${lock.pid} is not live`}`
    };
  }
  if (lock.pid === null)
    return {
      stale: true,
      why: `a pid-less lock that is not nightly: (${lock.first.slice(0, 120)})`
    };
  if (holderLive(lock.pid))
    return { stale: false, why: `${lock.owner ?? "?"} pid ${lock.pid} is live` };
  return { stale: true, why: `${lock.owner ?? "?"} pid ${lock.pid} is not live` };
}

export interface HoldOptions {
  lockPath: string;
  runId: string;
  pid: number;
  /** `<log dir>/<run-id>`: where a stale lock is moved. */
  runFolder: string;
  rows: () => readonly HostProcess[];
  bootTimeMs: number;
  loggedRuns: ReadonlySet<string>;
}

export type ReleaseResult = "removed" | "absent" | "not-ours";

export interface DelegatedHold {
  holder: string;
  line: string;
  lockPath: string;
  /** The lock's mtime after the write: C1's leftover cut-off. */
  lockAtMs: number;
  /** Where a stale lock was moved, with the rule that made it stale. */
  movedAside: { path: string; why: string; text: string } | null;
  env: Record<string, string>;
  /** Removes the lock only while its first line is this run's line. */
  release(): Promise<ReleaseResult>;
}

async function readOrNull(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

/** A free `stale-lock.txt`, `stale-lock-2.txt`, … in the run folder (never overwrites). */
async function moveAside(lockPath: string, runFolder: string, expected: string): Promise<string> {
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
    const moved = await readFile(target, "utf8");
    if (moved !== expected) {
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
 * Takes the delegated hold at the lock instant: refuses (C1, `LockRefusal`) on a live holder or a
 * `nightly:` line whose run has no log line; moves a stale lock aside; writes the run's line.
 */
export async function acquireDelegatedHold(options: HoldOptions): Promise<DelegatedHold> {
  const holder = holderOf(options.runId);
  const line = delegatedLockLine(options.runId, options.pid);
  await mkdir(dirname(options.lockPath), { recursive: true });
  let movedAside: DelegatedHold["movedAside"] = null;
  const held = await readOrNull(options.lockPath);
  if (held !== null) {
    const lock = parseLock(held);
    if (lock.owner === holder)
      throw new LockRefusal(
        lock.first === line
          ? `${options.lockPath} already holds this run's line`
          : `${options.lockPath} holds ${lock.first.slice(0, 120)}: an earlier attempt of ${options.runId}; recover it first`
      );
    const judgement = judgeLock({
      lock,
      lockMtimeMs: (await stat(options.lockPath)).mtimeMs,
      rows: options.rows(),
      bootTimeMs: options.bootTimeMs,
      loggedRuns: options.loggedRuns
    });
    if (!judgement.stale) throw new LockRefusal(`${options.lockPath} is held: ${judgement.why}`);
    const path = await moveAside(options.lockPath, options.runFolder, held);
    movedAside = { path, why: judgement.why, text: held };
  }
  writeExclusive(options.lockPath, `${line}\n`);
  const lockAtMs = (await stat(options.lockPath)).mtimeMs;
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

/** Removes the lock only while its first line is `line` (a rename then unlink would race the same). */
export async function releaseLine(lockPath: string, line: string): Promise<ReleaseResult> {
  const text = await readOrNull(lockPath);
  if (text === null) return "absent";
  if (parseLock(text).first !== line) return "not-ours";
  // Moved to a private name first, so that a lock written between the read and the removal survives.
  const aside = `${lockPath}.release-${process.pid}-${Date.now()}`;
  await rename(lockPath, aside);
  const moved = await readFile(aside, "utf8");
  if (parseLock(moved).first !== line) {
    // Put the other task's lock back without overwriting a newer one; if one is there, the moved
    // lock stays beside it under its private name (moved, never deleted).
    try {
      await link(aside, lockPath);
      await unlink(aside);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    return "not-ours";
  }
  await unlink(aside);
  return "removed";
}
