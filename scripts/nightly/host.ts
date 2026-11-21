// Host checks of a nightly run (F6 `exit-runs.md` 2 start conditions C1-C4, 3.1 host events; T194a).
// Every reader is injected: the parsers are pure, and `realHostReaders()` (the only code that runs
// `ps`, `sysctl`, `df`, `pmset`) is what `run.ts` passes in. Thresholds are arguments: their
// calibrated values live in `plan.json` (5.1); the defaults below are 5.1's registered starting values.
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

export interface HostProcess {
  pid: number;
  ppid: number;
  /** Process start (`ps lstart`, whole seconds); null when it could not be read. */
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

/** `ps -axo pid=,ppid=,lstart=,command=` (lstart: `Sat Nov 21 05:37:01 2026`, local time). */
export function parsePsRows(text: string): HostProcess[] {
  const rows: HostProcess[] = [];
  for (const line of text.split("\n")) {
    const match =
      /^\s*(\d+)\s+(\d+)\s+\w{3}\s+(\w{3})\s+(\d{1,2})\s+(\d{1,2}):(\d{2}):(\d{2})\s+(\d{4})\s?(.*)$/u.exec(
        line
      );
    if (match === null) continue;
    const month = months.indexOf(match[3] ?? "");
    const startedAtMs =
      month < 0
        ? null
        : new Date(
            Number(match[8]),
            month,
            Number(match[4]),
            Number(match[5]),
            Number(match[6]),
            Number(match[7])
          ).getTime();
    rows.push({
      pid: Number(match[1]),
      ppid: Number(match[2]),
      startedAtMs,
      command: match[9] ?? ""
    });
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
 * `Notification` and assertion lines naming a clamshell do not.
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
// Processes: C1, the runner's own tree, slot conflicts.

/**
 * An Electron main process: the npm `electron` binary or the packaged app, not a `--type=` helper.
 * The same binaries as `e2e/support/slots.ts`, but C1 keeps the bare offscreen tools (`exit-runs.md`
 * 2: "any Electron of the repository, offscreen ones included"), and any npm Electron counts, since
 * an Electron that is not the run's can only make the run inconclusive.
 */
const electronMain =
  /(?:\/Electron\.app\/Contents\/MacOS\/Electron|\/Memora Eterna\.app\/Contents\/MacOS\/Memora Eterna)(?:\s|$)/u;

export function isElectronMain(command: string): boolean {
  return electronMain.test(command) && !command.includes("--type=");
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

/** Live (C1): started after the last boot and no later than `beforeMs` (an unread start is live). */
export function isLive(row: HostProcess, bootTimeMs: number, beforeMs: number): boolean {
  if (row.startedAtMs === null) return true;
  return row.startedAtMs > bootTimeMs && row.startedAtMs <= beforeMs;
}

/** `<pid> started <iso> <command…>` (cut to 200 characters): a process's identity at a sighting. */
export function identity(row: HostProcess): string {
  const started = row.startedAtMs === null ? "unknown" : new Date(row.startedAtMs).toISOString();
  return `${row.pid} started ${started} ${row.command.slice(0, 200)}`;
}

export interface C1ProcessFindings {
  /** Electron main processes not the run's: C1, inconclusive (rule 2). */
  foreignElectrons: string[];
  /** Live processes naming the runner worktree, not the run's: C1, red (rule 1). */
  leftovers: string[];
}

export interface C1ProcessInput {
  rows: readonly HostProcess[];
  runnerPid: number;
  runnerWorktree: string;
  bootTimeMs: number;
  /** The lock's mtime: a leftover is live when it started before it. */
  lockAtMs: number;
}

/** C1's process part at the lock instant (the holder part is `lock.ts`). */
export function c1Processes(input: C1ProcessInput): C1ProcessFindings {
  const own = runnerOwn(input.rows, input.runnerPid);
  const root = input.runnerWorktree.replace(/\/+$/u, "");
  const foreignElectrons: string[] = [];
  const leftovers: string[] = [];
  for (const row of input.rows) {
    if (own.has(row.pid)) continue;
    if (isElectronMain(row.command)) foreignElectrons.push(identity(row));
    const namesWorktree = row.command.includes(`${root}/`) || row.command.endsWith(root);
    if (namesWorktree && isLive(row, input.bootTimeMs, input.lockAtMs))
      leftovers.push(identity(row));
  }
  return { foreignElectrons, leftovers };
}

/** C1's refusals from its process findings: a leftover is `C1-leftover` (red), an Electron `C1-electron`. */
export function c1Refusals(findings: C1ProcessFindings): Refusal[] {
  const refusals: Refusal[] = [];
  if (findings.leftovers.length > 0)
    refusals.push({
      condition: "C1-leftover",
      detail: `leftover of the runner worktree: ${findings.leftovers.join(" | ")}`
    });
  if (findings.foreignElectrons.length > 0)
    refusals.push({
      condition: "C1-electron",
      detail: `an Electron not the run's: ${findings.foreignElectrons.join(" | ")}`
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
  /** Electrons of the runner worktree outside the runner's tree: the run's survivors (3.1), no host event. */
  runnerOrphans: string[];
}

/**
 * A minute check's slot-conflict sighting (3.1): a foreign Electron with a readable command line is
 * a host event whose evidence is its identity at that sighting (pid, start, command).
 */
export function sightSlotConflicts(
  rows: readonly HostProcess[],
  runner: { pid: number; worktree: string },
  nowMs: number
): SlotSighting {
  const own = runnerOwn(rows, runner.pid);
  const root = runner.worktree.replace(/\/+$/u, "");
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
    // A process of the runner worktree outside the runner's tree is the run's own (a survivor), not a conflict.
    if (command.includes(`${root}/`) || command.endsWith(root)) {
      if (isElectronMain(command)) runnerOrphans.push(identity(row));
      continue;
    }
    if (isElectronMain(command))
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
// Sleep: the wall clock's lead over the monotonic clock across a heartbeat.

export interface Clocks {
  /** Wall clock, epoch ms (`Date.now`). */
  wall: () => number;
  /** Monotonic ms that stops while the Mac sleeps (`performance.now`; [I] confirmed with `pmset sleepnow`). */
  monotonic: () => number;
}

export interface SleepDetector {
  /** Called every heartbeat: a sleep event when the wall clock led the monotonic one by ≥ 60 s. */
  beat(): HostEvent | null;
}

/**
 * The sleep's instant is the previous beat's wall time: the sleep began somewhere in that interval,
 * and the earliest bound keeps a failure that may follow the sleep from reading red (D26: a host
 * event must not count against the code). A wall clock that steps back is no event.
 */
export function createSleepDetector(clocks: Clocks, leadMs = sleepLeadMs): SleepDetector {
  let lastWall = clocks.wall();
  let lastMono = clocks.monotonic();
  return {
    beat() {
      const wall = clocks.wall();
      const mono = clocks.monotonic();
      const lead = wall - lastWall - (mono - lastMono);
      const event: HostEvent | null =
        lead >= leadMs
          ? {
              kind: "sleep",
              atMs: lastWall,
              evidence: `wall ${wall - lastWall} ms over monotonic ${mono - lastMono} ms (lead ${lead} ms) between ${new Date(lastWall).toISOString()} and ${new Date(wall).toISOString()}`
            }
          : null;
      lastWall = wall;
      lastMono = mono;
      return event;
    }
  };
}

// ---------------------------------------------------------------------------------------------
// The real readers (not run by the tests).

export interface HostReaders {
  processes: () => HostProcess[];
  bootTimeMs: () => number;
  load1: () => number;
  freeDiskGiB: (path: string) => number;
  power: () => { source: PowerSource; text: string };
  pmsetLog: () => string;
  clocks: Clocks;
}

export function realHostReaders(): HostReaders {
  const run = (file: string, args: string[]) =>
    execFileSync(file, args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return {
    processes: () => parsePsRows(run("ps", ["-axo", "pid=,ppid=,lstart=,command="])),
    bootTimeMs: () => parseBootTime(run("sysctl", ["-n", "kern.boottime"])),
    load1: () => loadavg()[0] ?? Number.NaN,
    freeDiskGiB: (path) => parseDfAvailableGiB(run("df", ["-k", path])),
    power: () => {
      const text = run("pmset", ["-g", "batt"]);
      return { source: parsePowerSource(text), text };
    },
    pmsetLog: () => run("pmset", ["-g", "log"]),
    clocks: { wall: () => Date.now(), monotonic: () => performance.now() }
  };
}
