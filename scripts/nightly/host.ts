// Host checks of a nightly run (F6 `exit-runs.md` 2 start conditions C1-C4, 3.1 host events; T194a).
// Every reader is injected: the parsers are pure, and `realHostReaders()` (the only code that runs
// `ps`, `sysctl`, `df`, `pmset`, `git worktree list`) is what `run.ts` passes in. Every real reader
// runs with `LC_ALL=C TZ=UTC`: this Mac's locale is pt_BR (`ps` prints `seg 16 nov …`) and its zone
// follows the owner's travel; `ps lstart` read in UTC is parsed as UTC. Thresholds are arguments:
// their calibrated values live in `plan.json` (5.1); the defaults are 5.1's registered values.
//
// Worktree code (B3, F2): a process runs code of the runner worktree when its executable lies in
// it, or when it is an interpreter (node, python, a shell, deno, bun; `/usr/bin/env` is looked
// through) whose script, its first argument that is neither an option nor an option's value, or
// whose preloaded code (`--require`, `--import file://…`, `--loader`: the real tsx child) is an
// ABSOLUTE path in it. A relative script with no such preload (`node scripts/x.ts`) cannot be
// resolved without the process's cwd, which `ps` does not print: it is not a candidate. So the runner worktree must hold
// its own `node_modules`, `vendor/` and helper binary (real folders or APFS clones, never symlinks
// into the main checkout): an Electron, PostgreSQL or helper whose executable lies under the main
// checkout is invisible to `recover` and to C1's leftover rule (`provision.ts` checks it, T194b).
import { execFileSync } from "node:child_process";
import { loadavg } from "node:os";

import type { HostEvent, RefusalCondition } from "./verdict.ts";

/** 5.1: `startLoadThreshold` 8 (C2 refuses above it). */
export const defaultStartLoadThreshold = 8;
/** 5.1: `minFreeDiskGiB` 40 GiB until calibrated to peak use + 10 % (C3 refuses under it). */
export const defaultMinFreeDiskGiB = 40;
/** 3.1: a heartbeat every 30 s; a sleep is its wall-clock interval over its monotonic one by 60 s. */
export const heartbeatMs = 30_000;
export const sleepLeadMs = 60_000;
/** `ps lstart` has whole seconds: a start time is compared with a 1 s tolerance. */
export const startResolutionMs = 1_000;

export interface HostProcess {
  pid: number;
  ppid: number;
  /** Process start (`ps lstart`, whole seconds, UTC); null when it could not be read (counts as live). */
  startedAtMs: number | null;
  command: string;
}

export interface Refusal {
  condition: RefusalCondition;
  detail: string;
}

// ---------------------------------------------------------------------------------------------
// Parsers.

const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * `ps -axo pid=,ppid=,lstart=,command=` run with `LC_ALL=C TZ=UTC` (lstart: `Sat Nov 21 05:37:01
 * 2026`, read as UTC). A line with a pid and a ppid is always kept: a start in another locale
 * (`seg 16 nov 14:27:42 2026`) or in no form at all reads as null, which counts as live.
 */
export function parsePsRows(text: string): HostProcess[] {
  const rows: HostProcess[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.replace(/\r$/u, "");
    const head = /^\s*(\d+)\s+(\d+)\s+(.*)$/u.exec(line);
    if (head === null) continue;
    const rest = head[3] ?? "";
    let startedAtMs: number | null = null;
    let command = rest;
    const english =
      /^[A-Z][a-z]{2}\s+([A-Z][a-z]{2})\s+(\d{1,2})\s+(\d{1,2}):(\d{2}):(\d{2})\s+(\d{4})(?:\s+(.*))?$/u.exec(
        rest
      );
    const month = english === null ? -1 : months.indexOf(english[1] ?? "");
    if (english !== null && month >= 0) {
      startedAtMs = Date.UTC(
        Number(english[6]),
        month,
        Number(english[2]),
        Number(english[3]),
        Number(english[4]),
        Number(english[5])
      );
      command = english[7] ?? "";
    } else {
      // A date in another locale: three words, a time, a year; the start stays unread.
      const other = /^\S+\s+\S+\s+\S+\s+\d{1,2}:\d{2}:\d{2}\s+\d{4}(?:\s+(.*))?$/u.exec(rest);
      if (other !== null) command = other[1] ?? "";
    }
    rows.push({ pid: Number(head[1]), ppid: Number(head[2]), startedAtMs, command });
  }
  return rows;
}

/** `sysctl -n kern.boottime`: `{ sec = 1763700000, usec = 123456 } Sat Nov …`. */
export function parseBootTime(text: string): number {
  const match = /sec\s*=\s*(\d+),\s*usec\s*=\s*(\d+)/u.exec(text);
  if (match === null) throw new Error(`unreadable kern.boottime: ${text.slice(0, 80)}`);
  return Number(match[1]) * 1000 + Math.floor(Number(match[2]) / 1000);
}

/** The 1-minute load from `uptime` (`load averages: 1.2 1.4 1.6`) or `sysctl -n vm.loadavg` (`{ 1.2 1.4 1.6 }`). */
export function parseLoadAverage(text: string): number {
  const match = /load averages?:\s*([\d.]+)[,\s]/u.exec(text) ?? /^\s*\{\s*([\d.]+)\s/u.exec(text);
  if (match === null) throw new Error(`unreadable load average: ${text.slice(0, 80)}`);
  return Number(match[1]);
}

/** `df -k <path>`: the Available column of the data line, in GiB. */
export function parseDfAvailableGiB(text: string): number {
  const line = text.split("\n").find((row, index) => index > 0 && row.trim() !== "");
  const match = line === undefined ? null : /^.+?\s+(\d+)\s+(\d+)\s+(\d+)\s+\d+%/u.exec(line);
  if (match === null) throw new Error(`unreadable df output: ${text.slice(0, 120)}`);
  return Number(match[3]) / (1024 * 1024);
}

export type PowerSource = "ac" | "battery" | "unknown";

/** `pmset -g batt`: `Now drawing from 'AC Power'` or `'Battery Power'` (a UPS counts as not AC). */
export function parsePowerSource(text: string): PowerSource {
  const match = /drawing from '([^']+)'/u.exec(text);
  if (match === null) return "unknown";
  if (match[1] === "AC Power") return "ac";
  return "battery";
}

/** `git worktree list --porcelain`: every worktree's path (the main checkout first). */
export function parseWorktreeList(text: string): string[] {
  return text
    .split("\n")
    .map((line) => /^worktree (.+)$/u.exec(line.replace(/\r$/u, ""))?.[1])
    .filter((path): path is string => path !== undefined);
}

/** The zone as the record writes it (`-03`, `+00`, `+05:30`) from a UTC offset in minutes. */
export function zoneLabel(offsetMinutes: number): string {
  const sign = offsetMinutes < 0 ? "-" : "+";
  const absolute = Math.abs(offsetMinutes);
  const hours = String(Math.floor(absolute / 60)).padStart(2, "0");
  const minutes = absolute % 60;
  return minutes === 0 ? `${sign}${hours}` : `${sign}${hours}:${String(minutes).padStart(2, "0")}`;
}

/** A date's zone label (`Date.getTimezoneOffset` is minutes behind UTC). */
export function zoneOf(date: Date): string {
  return zoneLabel(-date.getTimezoneOffset());
}

export interface PmsetSleepLine {
  atMs: number;
  line: string;
}

/**
 * The `Sleep` lines of `pmset -g log` between two instants (3.5: a Sleep line is a host event; a
 * closed lid alone is not). Only the event-type column `Sleep` counts: `DarkWake`, `Wake`,
 * `Notification` and assertion lines naming a clamshell do not. The line's own offset is used.
 */
export function pmsetSleepLines(log: string, fromMs: number, toMs: number): PmsetSleepLine[] {
  const out: PmsetSleepLine[] = [];
  for (const line of log.split("\n")) {
    const match =
      /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2}) ([+-])(\d{2})(\d{2})\s+(\S+)\s/u.exec(line);
    if (match === null || match[10] !== "Sleep") continue;
    const offset = (match[7] === "-" ? -1 : 1) * (Number(match[8]) * 60 + Number(match[9]));
    const atMs =
      Date.UTC(
        Number(match[1]),
        Number(match[2]) - 1,
        Number(match[3]),
        Number(match[4]),
        Number(match[5]),
        Number(match[6])
      ) -
      offset * 60_000;
    if (atMs >= fromMs && atMs <= toMs) out.push({ atMs, line: line.trim() });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Start conditions C2-C4 (the lock instant).

export interface StartReadings {
  /** 1-minute load average at the lock instant. */
  load1: number;
  freeDiskGiB: number;
  power: PowerSource;
}

export interface StartThresholds {
  startLoadThreshold: number;
  minFreeDiskGiB: number;
}

/** C2 load above the threshold, C3 free disk under the minimum, C4 not on AC (unknown power is not AC). */
export function checkStartConditions(
  readings: StartReadings,
  thresholds: StartThresholds
): Refusal[] {
  const refusals: Refusal[] = [];
  if (!Number.isFinite(readings.load1) || readings.load1 > thresholds.startLoadThreshold)
    refusals.push({
      condition: "C2",
      detail: `load ${readings.load1} above startLoadThreshold ${thresholds.startLoadThreshold}`
    });
  if (!Number.isFinite(readings.freeDiskGiB) || readings.freeDiskGiB < thresholds.minFreeDiskGiB)
    refusals.push({
      condition: "C3",
      detail: `free disk ${readings.freeDiskGiB.toFixed(1)} GiB under minFreeDiskGiB ${thresholds.minFreeDiskGiB}`
    });
  if (readings.power !== "ac")
    refusals.push({ condition: "C4", detail: `power source ${readings.power}, not AC` });
  return refusals;
}

// ---------------------------------------------------------------------------------------------
// Processes: liveness, C1, the runner's own tree, slot conflicts.

/**
 * Whether a pid is live (B2, C1): `isAlive` (`process.kill(pid, 0)`; EPERM is alive) says it
 * exists, and no readable start time proves it a reuse (started before the last boot, or more
 * than 1 s after `notAfterMs`). A pid `ps` did not list but that is alive is live.
 */
export function pidLive(
  pid: number,
  context: {
    rows: readonly HostProcess[];
    isAlive: (pid: number) => boolean;
    bootTimeMs: number;
    notAfterMs: number;
  }
): boolean {
  if (!context.isAlive(pid)) return false;
  const row = context.rows.find((candidate) => candidate.pid === pid);
  if (row === undefined || row.startedAtMs === null) return true;
  return (
    row.startedAtMs > context.bootTimeMs &&
    row.startedAtMs <= context.notAfterMs + startResolutionMs
  );
}

/** `process.kill(pid, 0)`: true when the process exists (EPERM: it exists, owned by another user). */
export function realIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** The packaged app's main binary, and the npm Electron's (not their `--type=` helpers). */
const packagedMemora = /\/Memora Eterna\.app\/Contents\/MacOS\/Memora Eterna(?:\s|$)/u;
const npmElectron = /\/Electron\.app\/Contents\/MacOS\/Electron(?:\s|$)/u;

/** Whether a command names a path inside one of the roots (`<root>/…`). */
export function namesRoot(command: string, roots: readonly string[]): boolean {
  return roots.some((root) => command.includes(`${root.replace(/\/+$/u, "")}/`));
}

/**
 * A Memora Electron (ruling 1): the packaged app, or an npm Electron whose command names the main
 * checkout or one of its worktrees (offscreen tools included). An Electron of another application
 * is nothing.
 */
export function isMemoraElectron(command: string, repositoryRoots: readonly string[]): boolean {
  if (command.includes("--type=")) return false;
  if (packagedMemora.test(command)) return true;
  return npmElectron.test(command) && namesRoot(command, repositoryRoots);
}

/** The pid and every descendant of it in `rows`. */
export function processTree(rows: readonly HostProcess[], pid: number): Set<number> {
  const tree = new Set<number>([pid]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const row of rows)
      if (!tree.has(row.pid) && tree.has(row.ppid)) {
        tree.add(row.pid);
        grew = true;
      }
  }
  return tree;
}

/** The pid's ancestors in `rows` (its launcher chain: python's setsid exec, caffeinate, npx). */
export function ancestors(rows: readonly HostProcess[], pid: number): Set<number> {
  const byPid = new Map(rows.map((row) => [row.pid, row]));
  const out = new Set<number>();
  let current = byPid.get(pid);
  while (current !== undefined && current.ppid > 1 && !out.has(current.ppid)) {
    out.add(current.ppid);
    current = byPid.get(current.ppid);
  }
  return out;
}

/** The runner and everything it is part of: its own tree and its launcher chain. */
export function runnerOwn(rows: readonly HostProcess[], runnerPid: number): Set<number> {
  return new Set([...processTree(rows, runnerPid), ...ancestors(rows, runnerPid)]);
}

const interpreters = new Set(["node", "python", "python3", "bash", "sh", "zsh", "deno", "bun"]);
/** Options whose value is the next argument (node, python). */
const valueOptions = new Set([
  "--import",
  "--require",
  "-r",
  "--loader",
  "--experimental-loader",
  "--env-file",
  "--conditions",
  "-C",
  "--title",
  "--inspect-port",
  "--cpu-prof-dir",
  "--heap-prof-dir",
  "--diagnostic-dir",
  "--report-directory",
  "--redirect-warnings",
  "-W",
  "-X"
]);
/** Options whose value is code loaded before the script (N5): a value in the worktree makes it worktree code. */
const preloadOptions = new Set([
  "--import",
  "--require",
  "-r",
  "--loader",
  "--experimental-loader"
]);
/** Options after which there is no script: the code is inline, or a module is named. */
const inlineOptions = new Set(["-e", "--eval", "-p", "--print", "-c", "-m"]);
/** `env` options whose value is the next argument. */
const envValueOptions = new Set(["-u", "--unset", "-C", "--chdir", "-P"]);
/** `bun` and `deno` subcommands followed by a script. */
const runnerSubcommands = new Set(["run", "test"]);
const looksLikeScript = (arg: string) =>
  arg.includes("/") || /\.(?:[cm]?[jt]s|tsx?|py|sh)$/u.test(arg);

/** A `file://` URL as a path (`--import file:///…/loader.mjs`); any other value unchanged. */
function pathOfValue(value: string): string {
  if (!value.startsWith("file://")) return value;
  try {
    return decodeURIComponent(value.slice("file://".length));
  } catch {
    return value;
  }
}

/**
 * What an interpreter's argv runs: its preloaded code (`--require`, `--import`, `--loader` values)
 * and the scripts it may run. An option the table does not know, written `--opt <path>`, is read
 * both ways (the path as its value, then the next argument as the script; or the path as the
 * script). Inline code and modules have no script.
 */
function codeOf(args: readonly string[]): { preloads: string[]; scripts: string[] } {
  const preloads: string[] = [];
  const scripts: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] as string;
    if (arg === "--") {
      if (args[index + 1] !== undefined) scripts.push(args[index + 1] as string);
      break;
    }
    if (!arg.startsWith("-")) {
      scripts.push(arg);
      break;
    }
    if (inlineOptions.has(arg)) break;
    const equals = arg.indexOf("=");
    if (equals > 0) {
      if (preloadOptions.has(arg.slice(0, equals)))
        preloads.push(pathOfValue(arg.slice(equals + 1)));
      continue;
    }
    const next = args[index + 1];
    if (next === undefined) break;
    if (valueOptions.has(arg)) {
      if (preloadOptions.has(arg)) preloads.push(pathOfValue(next));
      index += 1;
    } else if (!next.startsWith("-") && !looksLikeScript(next)) index += 1;
    else if (arg.startsWith("--") && next.startsWith("/") && args[index + 2] !== undefined) {
      // An unknown `--opt <path>`: the path may be its value; the argument after it the script.
      const after = args[index + 2] as string;
      if (!after.startsWith("-")) scripts.push(after);
    }
  }
  return { preloads, scripts };
}

/**
 * Whether a process runs code of the worktree (B3, N5; header): its executable (argv[0]) lies
 * inside it, or it is an interpreter whose script, or whose preloaded code (`--require`,
 * `--import file://…`, `--loader`), is an absolute path inside it. `/usr/bin/env` (with `-i`,
 * `-u NAME`, `-S`, `NAME=value`) and `bun run` / `deno run` are looked through. An editor, a pager,
 * `tail -f`, `git -C`, `sh -c …` or a bare `node <relative script>` is not.
 */
export function runsFromWorktree(command: string, worktree: string): boolean {
  const root = `${worktree.replace(/\/+$/u, "")}/`;
  let argv = command.trim().split(/\s+/u);
  const baseOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
  if (baseOf(argv[0] ?? "") === "env") {
    let index = 1;
    while (index < argv.length) {
      const arg = argv[index] as string;
      if (envValueOptions.has(arg)) index += 2;
      else if (arg.startsWith("-") || /^[A-Za-z_][A-Za-z0-9_]*=/u.test(arg)) index += 1;
      else break;
    }
    argv = argv.slice(index);
  }
  const executable = argv[0] ?? "";
  if (executable.startsWith(root)) return true;
  const base = baseOf(executable);
  if (!interpreters.has(base)) return false;
  let args = argv.slice(1);
  if ((base === "bun" || base === "deno") && runnerSubcommands.has(args[0] ?? ""))
    args = args.slice(1);
  const { preloads, scripts } = codeOf(args);
  return [...preloads, ...scripts].some((path) => path.startsWith(root));
}

/** `<pid> started <iso> <command…>` (cut to 200 characters): a process's identity at a sighting. */
export function identity(row: HostProcess): string {
  const started = row.startedAtMs === null ? "unknown" : new Date(row.startedAtMs).toISOString();
  return `${row.pid} started ${started} ${row.command.slice(0, 200)}`;
}

export interface C1ProcessFindings {
  /** Memora Electrons not the run's: C1, inconclusive (rule 2). */
  foreignElectrons: string[];
  /** Worktree code with a readable start inside a logged run's window: C1, red (rule 1). */
  leftovers: string[];
  /** Any other worktree code not the run's (an unread start, a language server): C1, inconclusive. */
  worktreeProcesses: string[];
}

/**
 * A run of the log: its line's `[startedAt, endedAt]`, a recovered run's stored window, or a
 * line-less folder's progress (start to a heartbeat after its last). `foreign` are the processes
 * `recover --assume-foreign` left alone (N1): never leftovers of this run.
 */
export interface RunWindow {
  runId: string;
  startMs: number;
  endMs: number;
  foreign?: readonly { pid: number; startedAtMs: number | null }[];
}

export interface C1ProcessInput {
  rows: readonly HostProcess[];
  runnerPid: number;
  runnerWorktree: string;
  /** The main checkout and every worktree of it (`git worktree list`). */
  repositoryRoots: readonly string[];
  /** Every logged run's window (`runWindowsFromLog` in `runlog.ts`). */
  runWindows: readonly RunWindow[];
}

/** The logged run whose window holds a readable start (1 s resolution), or null. */
export function windowOf(row: HostProcess, windows: readonly RunWindow[]): RunWindow | null {
  const startedAtMs = row.startedAtMs;
  if (startedAtMs === null) return null;
  return (
    windows.find(
      (window) =>
        startedAtMs >= window.startMs - startResolutionMs &&
        startedAtMs <= window.endMs + startResolutionMs &&
        !(window.foreign ?? []).some(
          (foreign) =>
            foreign.pid === row.pid &&
            (foreign.startedAtMs === null || foreign.startedAtMs === startedAtMs)
        )
    ) ?? null
  );
}

/**
 * C1's process part at the lock instant (the holder part is `lock.ts`; ruling 1, F2): a process
 * running worktree code is a leftover (red) only with a readable start inside a logged run's
 * window; any other one refuses inconclusively; a Memora Electron refuses inconclusively.
 */
export function c1Processes(input: C1ProcessInput): C1ProcessFindings {
  const own = runnerOwn(input.rows, input.runnerPid);
  const foreignElectrons: string[] = [];
  const leftovers: string[] = [];
  const worktreeProcesses: string[] = [];
  for (const row of input.rows) {
    if (own.has(row.pid)) continue;
    if (runsFromWorktree(row.command, input.runnerWorktree)) {
      const window = windowOf(row, input.runWindows);
      if (window !== null) leftovers.push(`${identity(row)} (inside ${window.runId})`);
      else
        worktreeProcesses.push(
          `${identity(row)} (${row.startedAtMs === null ? "start unread" : "started outside every logged run"})`
        );
    } else if (isMemoraElectron(row.command, input.repositoryRoots))
      foreignElectrons.push(identity(row));
  }
  return { foreignElectrons, leftovers, worktreeProcesses };
}

/**
 * C1's refusals from its process findings: a leftover is `C1-leftover` (red), other worktree code
 * `C1-worktree` and an Electron `C1-electron` (inconclusive).
 */
export function c1Refusals(findings: C1ProcessFindings): Refusal[] {
  const refusals: Refusal[] = [];
  if (findings.leftovers.length > 0)
    refusals.push({
      condition: "C1-leftover",
      detail: `leftover of a logged run in the runner worktree: ${findings.leftovers.join(" | ")}`
    });
  if (findings.worktreeProcesses.length > 0)
    refusals.push({
      condition: "C1-worktree",
      detail: `code of the runner worktree is running (stop it, then launch again): ${findings.worktreeProcesses.join(" | ")}`
    });
  if (findings.foreignElectrons.length > 0)
    refusals.push({
      condition: "C1-electron",
      detail: `a Memora Electron not the run's: ${findings.foreignElectrons.join(" | ")}`
    });
  return refusals;
}

/**
 * The rule-ordered first refusal: a red one (C1's leftover) wins over the inconclusive ones, so a
 * leftover is never hidden behind a host cause seen at the same instant.
 */
export function firstRefusal(refusals: readonly Refusal[]): Refusal | null {
  return refusals.find((refusal) => refusal.condition === "C1-leftover") ?? refusals[0] ?? null;
}

export interface SlotSighting {
  events: HostEvent[];
  /** Electrons seen without a readable command line: no host event (3.5, red 3 if a unit fails). */
  unreadable: number[];
  /** Processes running code of the runner worktree outside the runner's tree: survivors (3.1), no event. */
  runnerOrphans: string[];
}

/**
 * A minute check's slot-conflict sighting (3.1, ruling 1): a Memora Electron not the run's, with a
 * readable command line, is a host event whose evidence is its identity at that sighting.
 */
export function sightSlotConflicts(
  rows: readonly HostProcess[],
  runner: { pid: number; worktree: string; repositoryRoots: readonly string[] },
  nowMs: number
): SlotSighting {
  const own = runnerOwn(rows, runner.pid);
  const events: HostEvent[] = [];
  const unreadable: number[] = [];
  const runnerOrphans: string[] = [];
  for (const row of rows) {
    if (own.has(row.pid)) continue;
    const command = row.command.trim();
    // `ps` prints a process whose arguments it cannot read as `(name)`.
    if (command === "" || /^\((?:Electron|Memora Eterna)\)$/u.test(command)) {
      unreadable.push(row.pid);
      continue;
    }
    if (runsFromWorktree(command, runner.worktree)) {
      runnerOrphans.push(identity(row));
      continue;
    }
    if (isMemoraElectron(command, runner.repositoryRoots))
      events.push({ kind: "slot-conflict", atMs: nowMs, evidence: identity(row) });
  }
  return { events, unreadable, runnerOrphans };
}

/** A minute check of the lock: anything but the run's own first line is a lost slot (3.1). */
export function checkSlotHeld(
  lockText: string | null,
  line: string,
  nowMs: number
): HostEvent | null {
  const first = lockText?.split("\n", 1)[0]?.trim() ?? null;
  if (first === line) return null;
  return {
    kind: "slot-lost",
    atMs: nowMs,
    evidence: first === null ? "the lock is gone" : `the lock reads ${first.slice(0, 160)}`
  };
}

/** A minute check of the power source: battery (or unknown) is a host event (3.1). */
export function checkPower(power: PowerSource, nowMs: number, evidence: string): HostEvent | null {
  return power === "ac"
    ? null
    : { kind: "battery", atMs: nowMs, evidence: evidence.trim().slice(0, 200) };
}

// ---------------------------------------------------------------------------------------------
// Sleep: the wall clock's lead over the monotonic clock across a heartbeat, or a pmset Sleep line.

export interface Clocks {
  /** Wall clock, epoch ms (`Date.now`). */
  wall: () => number;
  /** Monotonic ms that stops while the Mac sleeps (`performance.now`; [I] owed: confirm on the Mac). */
  monotonic: () => number;
}

export interface SleepEvent extends HostEvent {
  kind: "sleep";
  /** The end of the interval the sleep lies in: the heartbeat that saw it. */
  wokeAtMs: number;
}

export interface SleepDetector {
  /** Called every heartbeat: a sleep event when the wall clock led the monotonic one by ≥ 60 s. */
  beat(): SleepEvent | null;
}

/**
 * The sleep's instant is the previous beat's wall time: the sleep began somewhere in that interval,
 * and the earliest bound keeps a failure that may follow the sleep from reading red (D26: a host
 * event must not count against the code). A wall clock that steps back is no event; one that
 * steps forward by 60 s or more (an NTP correction) reads as a sleep: inconclusive, never red.
 */
export function createSleepDetector(clocks: Clocks, leadMs = sleepLeadMs): SleepDetector {
  let lastWall = clocks.wall();
  let lastMono = clocks.monotonic();
  return {
    beat() {
      const wall = clocks.wall();
      const mono = clocks.monotonic();
      const lead = wall - lastWall - (mono - lastMono);
      const event: SleepEvent | null =
        lead >= leadMs
          ? {
              kind: "sleep",
              atMs: lastWall,
              wokeAtMs: wall,
              evidence: `wall ${wall - lastWall} ms over monotonic ${mono - lastMono} ms (lead ${lead} ms) between ${new Date(lastWall).toISOString()} and ${new Date(wall).toISOString()}`
            }
          : null;
      lastWall = wall;
      lastMono = mono;
      return event;
    }
  };
}

/** The pmset Sleep lines of a run as sleep host events (ruling 3: either signal is a sleep). */
export function sleepEventsFromPmset(log: string, fromMs: number, toMs: number): SleepEvent[] {
  return pmsetSleepLines(log, fromMs, toMs).map((line) => ({
    kind: "sleep",
    atMs: line.atMs,
    wokeAtMs: line.atMs,
    evidence: `pmset: ${line.line.slice(0, 200)}`
  }));
}

/**
 * The run's sleep events from both signals (ruling 3): a pmset line inside a heartbeat's interval
 * is the same sleep, at the earlier of the two instants; every other event of either signal stands.
 */
export function mergeSleepEvents(
  heartbeat: readonly SleepEvent[],
  pmset: readonly SleepEvent[]
): SleepEvent[] {
  const used = new Set<number>();
  const merged: SleepEvent[] = heartbeat.map((event) => {
    const inside = pmset
      .map((line, index) => ({ line, index }))
      .filter(
        ({ line, index }) =>
          !used.has(index) &&
          line.atMs >= event.atMs - startResolutionMs &&
          line.atMs <= event.wokeAtMs
      );
    for (const { index } of inside) used.add(index);
    if (inside.length === 0) return event;
    const earliest = Math.min(event.atMs, ...inside.map(({ line }) => line.atMs));
    return {
      ...event,
      atMs: earliest,
      evidence: `${event.evidence}; ${inside.map(({ line }) => line.evidence).join("; ")}`
    };
  });
  pmset.forEach((line, index) => {
    if (!used.has(index)) merged.push(line);
  });
  return merged.sort((one, two) => one.atMs - two.atMs);
}

// ---------------------------------------------------------------------------------------------
// The real readers (not run by the tests).

export interface HostReaders {
  processes: () => HostProcess[];
  isAlive: (pid: number) => boolean;
  bootTimeMs: () => number;
  load1: () => number;
  freeDiskGiB: (path: string) => number;
  power: () => { source: PowerSource; text: string };
  pmsetLog: () => string;
  repositoryRoots: (cwd: string) => string[];
  clocks: Clocks;
}

/** Every reader runs with `LC_ALL=C TZ=UTC` (B2): English `ps` dates in UTC, whatever the Mac's locale and zone. */
export const readerEnvironment: Readonly<Record<string, string>> = { LC_ALL: "C", TZ: "UTC" };

/**
 * The bound of one host reader (`ps`, `sysctl`, `df`, `pmset`, `git worktree list`): a reader runs
 * synchronously, so a hung one would block the event loop, and with it the heartbeat, the budget
 * and the hard end, while `caffeinate` keeps the Mac awake (round 5).
 */
export const hostReaderTimeoutMs = 60_000;

/**
 * A host reader that did not answer within its bound. Thrown as any failed reader is: its caller
 * reads the fact as unreadable (unmeasured, or a refusal), never as a value.
 */
export class HostReaderTimeout extends Error {
  public constructor(command: string, boundMs: number) {
    super(`the host reader ${command} did not answer in ${boundMs / 1000} s`);
    this.name = "HostReaderTimeout";
  }
}

/**
 * The readers' PATH: the caller's, then the system folders. `sysctl` lives in `/usr/sbin`, which
 * a launch with a narrow PATH lacks (the first real run died at `spawnSync sysctl ENOENT`).
 */
export const hostReaderPath = (own: string | undefined): string =>
  [own, "/usr/bin:/bin:/usr/sbin:/sbin"]
    .filter((part) => part !== undefined && part !== "")
    .join(":");

/** Runs one host reader with `readerEnvironment`, killed at `timeoutMs` (`HostReaderTimeout`). */
export function readHost(
  file: string,
  args: string[],
  cwd?: string,
  timeoutMs = hostReaderTimeoutMs
): string {
  try {
    return execFileSync(file, args, {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      env: { PATH: hostReaderPath(process.env.PATH), ...readerEnvironment },
      timeout: timeoutMs,
      killSignal: "SIGKILL",
      ...(cwd === undefined ? {} : { cwd })
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ETIMEDOUT")
      throw new HostReaderTimeout([file, ...args].join(" "), timeoutMs);
    throw error;
  }
}

export function realHostReaders(): HostReaders {
  const run = (file: string, args: string[], cwd?: string) => readHost(file, args, cwd);
  return {
    processes: () => parsePsRows(run("ps", ["-axo", "pid=,ppid=,lstart=,command="])),
    isAlive: realIsAlive,
    bootTimeMs: () => parseBootTime(run("sysctl", ["-n", "kern.boottime"])),
    load1: () => loadavg()[0] ?? Number.NaN,
    freeDiskGiB: (path) => parseDfAvailableGiB(run("df", ["-k", path])),
    power: () => {
      const text = run("pmset", ["-g", "batt"]);
      return { source: parsePowerSource(text), text };
    },
    pmsetLog: () => run("pmset", ["-g", "log"]),
    repositoryRoots: (cwd) =>
      parseWorktreeList(run("git", ["worktree", "list", "--porcelain"], cwd)),
    clocks: { wall: () => Date.now(), monotonic: () => performance.now() }
  };
}
