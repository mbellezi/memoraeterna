// A fake machine for `run.ts`'s `runOne` (T194b tests and negative controls): a virtual clock that
// moves only when the runner sleeps, scripted step processes, a process table, and the tally and
// observation ports. Files are real, in a temporary folder (the run's clones, cassette copies,
// reports, the run log and the lock file), so that the runner's own file handling is what is tested.
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { cpSync, existsSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

import { measuredLine, missingLine, type KpiLine } from "../kpi/lines.ts";
import { countMissFiles, type CostedRemoteRow, type DatabaseFacts } from "./cassette-stats.ts";
import type { HostProcess } from "./host.ts";
import type { Observation, ProvisioningRecord } from "./provision.ts";
import {
  readRunPlan,
  runnerLines,
  type RunOptions,
  type RunPlan,
  type RunPlanStep,
  type RunPorts,
  type SpawnSpec,
  type Spawned
} from "./run.ts";
import { commitA, kpiValues, planKpi } from "./test-fixtures.ts";

export const fakeT0 = Date.parse("2026-12-03T00:30:00.000Z");
export const runnerPid = 4242;
const sha = (digit: string) => digit.repeat(64);

/** What a scripted step process does. */
export interface Behaviour {
  /** How long it runs (virtual ms). */
  durationMs?: number;
  /** Its exit (default 0). */
  code?: number | null;
  signal?: string | null;
  /** Ignores SIGTERM (only SIGKILL ends it). */
  ignoresTerm?: boolean;
  /** Runs at spawn: write reports, add rows, remove copies. */
  act?: (spec: SpawnSpec, machine: FakeMachine) => Promise<void> | void;
  /** Throws at spawn (a runner defect in the step). */
  throws?: string;
  /** The pid the spawn reports (-1: a spawn that failed, as node gives it). */
  pid?: number;
}

export function fakePlan(overrides: Partial<RunPlan> = {}, steps?: RunPlanStep[]): RunPlan {
  const base = {
    schema: "memora-nightly-plan/v1",
    hardEndOverrunFactor: 1.5,
    soakStyleShapeGating: null,
    registeredLengthMinutes: null,
    startLoadThreshold: 8,
    minFreeDiskGiB: 40,
    hardEndHours: 9,
    nightHardEnd: "08:30",
    f7HardEnd: "08:00",
    readTimeoutMinutes: 15,
    observeTimeoutMinutes: 30,
    postHardEndMinutes: 45,
    nightStart: "20:00",
    build: [{ command: "npx", argv: ["tsc", "-b"], timeoutMinutes: 20 }],
    bases: {
      fr: { source: ".cache/profiles/fr", layout: "profile", rankerRevalidation: false },
      "base-j": {
        source: ".cache/f6/orec/basej/x",
        layout: "journeys",
        cassette: "journeys-f6",
        rankerRevalidation: false
      }
    },
    cassettes: {
      "firstrun-hybrid-f6": { root: ".cache/topics/cassettes" },
      "journeys-f6": { root: ".cache/topics/cassettes" }
    },
    inputs: [],
    steps: steps ?? [
      {
        id: "prepare",
        kind: "prepare",
        profile: "runner",
        gating: false,
        timing: false,
        fatalJobs: [],
        timeoutMinutes: 30,
        kpis: []
      },
      {
        id: "ratchet",
        kind: "process",
        profile: "tree",
        gating: true,
        timing: false,
        fatalJobs: [],
        command: "node",
        argv: ["scripts/quality-ratchet.mjs"],
        env: {},
        timeoutMinutes: 10,
        reads: [{ reader: "ratchet" }],
        kpis: [planKpi("rawPaletteClasses", null), planKpi("pollers", null)]
      },
      {
        id: "firstrun",
        kind: "process",
        profile: "fr2",
        gating: true,
        timing: true,
        fatalJobs: [],
        units: ["firstrun.replay1", "firstrun.replay2"],
        longestInformationalMs: {
          "firstrun.replay1": 10 * 60_000,
          "firstrun.replay2": 10 * 60_000
        },
        command: "npm",
        argv: [
          "run",
          "firstrun:e2e",
          "--",
          "--cassette-dir",
          "{cassette:firstrun-hybrid-f6}",
          "--report",
          "{step}/report"
        ],
        env: { MEMORA_FAKE: "{clone:fr}" },
        cassettes: ["firstrun-hybrid-f6"],
        clones: { fr: "fr" },
        timeoutMinutes: 180,
        reads: [{ reader: "firstrun", dir: "{step}/report" }],
        kpis: [
          planKpi("firstrun.replay1.minutes", "fr2", { gatingUnit: "firstrun.replay1" }),
          planKpi("firstrun.replay2.minutes", "fr2", { gatingUnit: "firstrun.replay2" })
        ]
      },
      {
        id: "j1",
        kind: "process",
        profile: "base-j",
        gating: true,
        timing: false,
        fatalJobs: [],
        command: "npx",
        argv: ["playwright", "test", "e2e/journeys/j1-first-run.spec.ts"],
        env: {
          MEMORA_JOURNEYS_RUN: "{journeysRun}",
          MEMORA_JOURNEYS_BASE_FROM: "{clone:base-j}/profiles/base"
        },
        clones: { "base-j": "base-j" },
        journeys: { cassette: "journeys-f6", spec: "e2e/journeys/j1-first-run.spec.ts" },
        timeoutMinutes: 30,
        reads: [{ reader: "playwright" }],
        kpis: []
      },
      {
        id: "cmdk",
        kind: "process",
        profile: "base-j",
        gating: false,
        timing: false,
        fatalJobs: [],
        command: "npx",
        argv: ["playwright", "test", "e2e/cmdk-latency.spec.ts"],
        env: {},
        timeoutMinutes: 20,
        reads: [{ reader: "cmdk", profile: "base-j" }],
        kpis: [planKpi("cmdk.p95", "base-j")]
      }
    ],
    ...overrides
  };
  return readRunPlan(base);
}

export interface FakeMachine {
  root: string;
  worktree: string;
  logDir: string;
  lockPath: string;
  wallMs: number;
  monoMs: number;
  rows: HostProcess[];
  alive: Set<number>;
  head: string;
  behaviours: Record<string, Behaviour>;
  /** KPI values by id for the fake reads (null: no line). */
  values: Record<string, number | null>;
  databases: Record<string, DatabaseFacts | "unreadable">;
  observations: Observation[];
  observeProblems: string[];
  spawned: { spec: SpawnSpec; atMs: number }[];
  signals: string[];
  pgStops: string[];
  caffeinated: {
    startMs: number;
    stopMs: number | null;
    lockAtStart: boolean;
    lockAtStop: boolean | null;
  }[];
  logs: string[];
  power: "ac" | "battery";
  /** What `pmset -g log` reads (an Error: unreadable). */
  pmset: string | Error;
  ports: RunPorts;
  options(overrides?: Partial<RunOptions>): RunOptions;
  plan: RunPlan;
  cleanup(): Promise<void>;
}

const zeroFacts = (): DatabaseFacts => ({
  remoteRows: [],
  fatalJobs: 0,
  deciderSkips: 0,
  rankerNotValidated: 0
});

export const remoteRow: CostedRemoteRow = {
  lane: "remote:codex",
  baseUrl: "https://api.example.invalid/v1",
  provider: "codex",
  marks: [],
  status: "succeeded",
  tokens: 1200,
  costEstimate: 0.01,
  budgetEstimateUsd: 0
};

export function observation(commit: string, overrides: Partial<Observation> = {}): Observation {
  return {
    head: commit,
    statusPorcelain: "",
    newerFiles: [],
    lockfileSha256: sha("1"),
    helperSourcesSha256: sha("2"),
    provisioningDigests: { node_modules: sha("3"), "cassette:journeys-f6": sha("4") },
    ...overrides
  };
}

/** A passing first-run report (`--replays 2`: `<report>/replay-<i>/report.json`). */
export async function writeFirstrunReport(
  dir: string,
  index: number,
  passed: boolean,
  minutes = 8
) {
  await mkdir(join(dir, `replay-${index}`), { recursive: true });
  await writeFile(
    join(dir, `replay-${index}`, "report.json"),
    JSON.stringify({ report: { passed, reported: { withDownloadMs: minutes * 60_000 } } })
  );
}

/** The default behaviours: every step passes; the first run writes both reports and a data folder. */
export function passingBehaviours(): Record<string, Behaviour> {
  return {
    "build-0": { durationMs: 60_000 },
    ratchet: { durationMs: 60_000 },
    firstrun: {
      durationMs: 20 * 60_000,
      act: async (spec) => {
        const report = spec.argv[spec.argv.indexOf("--report") + 1] as string;
        await writeFirstrunReport(report, 1, true);
        await writeFirstrunReport(report, 2, true);
        await mkdir(join(report, "..", "work", "profile", "database", "postgres-data"), {
          recursive: true
        });
      }
    },
    j1: {
      durationMs: 5 * 60_000,
      act: (spec, machine) => writeJourneys(machine, spec, { passed: true })
    },
    cmdk: { durationMs: 5 * 60_000 }
  };
}

/** What a journeys spec leaves: the harness's cassette copy and the Playwright report. */
export async function writeJourneys(
  machine: FakeMachine,
  spec: SpawnSpec,
  options: { passed: boolean; misses?: number; noCopy?: boolean }
): Promise<void> {
  const run = spec.env.MEMORA_JOURNEYS_RUN as string;
  const copy = join(
    machine.worktree,
    ".cache",
    "f6",
    "scratch",
    "journeys",
    run,
    "cassettes",
    "journeys-f6",
    "misses"
  );
  if (!options.noCopy) await mkdir(copy, { recursive: true });
  for (let index = 0; index < (options.misses ?? 0); index += 1)
    await writeFile(join(copy, `miss-${index}.json`), "{}");
  const evidence = join(machine.worktree, ".cache", "f6", "journeys", run);
  await mkdir(evidence, { recursive: true });
  await writeFile(
    join(evidence, "report.json"),
    JSON.stringify({
      stats: {
        expected: options.passed ? 1 : 0,
        unexpected: options.passed ? 0 : 1,
        flaky: 0,
        skipped: 0
      }
    })
  );
}

function provisioningFor(plan: RunPlan, commit: string): ProvisioningRecord {
  return {
    schema: "memora-nightly-provisioning/v2",
    provisionedAt: new Date(fakeT0 - 3_600_000).toISOString(),
    commit,
    mainCheckout: "/main",
    worktree: "/w",
    macosBuild: "25A1",
    node: { path: "/n/node", version: "v24.0.0", sha256: sha("5") },
    helper: {
      route: "c",
      sha256: sha("6"),
      sourcesSha256: sha("2"),
      metallibSha256: sha("7"),
      bundles: ["swift-crypto_Crypto.bundle", "swift-transformers_Hub.bundle"],
      mainCheckout: { head: commit, nativeClean: true }
    },
    sidecar: "postgresql-18.4",
    lockfile: { hiddenSha256: sha("1"), matchesCommit: true },
    digests: { node_modules: sha("3") },
    bases: Object.fromEntries(
      Object.keys(plan.bases).map((name) => [
        name,
        {
          source: "s",
          preparedAt: commit,
          digest: sha("8"),
          migrations: null,
          legacyCleanup: null,
          verify: null,
          ranker: null,
          areas: null
        }
      ])
    ),
    cassettes: Object.fromEntries(Object.keys(plan.cassettes).map((name) => [name, sha("9")])),
    scanned: []
  };
}

/**
 * `cp -cR <from> <to>` as the real one behaves (a test compares them): a missing source fails;
 * an existing `<to>` directory gets the copy nested at `<to>/<basename of from>`; else `<to>`
 * becomes the copy. Synchronous inside, so a clone settles at once on the fake clock.
 */
export async function fakeClone(from: string, to: string): Promise<void> {
  if (!existsSync(from)) throw new Error(`cp: ${from}: No such file or directory`);
  let target = to;
  try {
    if (statSync(to).isDirectory()) target = join(to, basename(from));
  } catch {
    /* absent: the copy is <to> */
  }
  cpSync(from, target, { recursive: true });
}

export async function fakeMachine(plan: RunPlan = fakePlan()): Promise<FakeMachine> {
  const root = await mkdtemp(join(tmpdir(), "nightly-run-"));
  const worktree = join(root, "memoraeterna-f6-nightly");
  const logDir = join(root, "log");
  await mkdir(join(worktree, ".cache", "f6", "scratch", "nightly-bases"), { recursive: true });
  for (const name of Object.keys(plan.bases))
    await mkdir(join(worktree, ".cache", "f6", "scratch", "nightly-bases", name), {
      recursive: true
    });
  for (const [name, cassette] of Object.entries(plan.cassettes))
    await mkdir(join(worktree, cassette.root, name, "entries"), { recursive: true });
  const processes = new Map<
    number,
    {
      end: number;
      resolve: (value: { code: number | null; signal: string | null }) => void;
      behaviour: Behaviour;
      done: boolean;
    }
  >();
  let nextPid = 10_000;
  const settle = () => {
    for (const [pid, entry] of processes)
      if (!entry.done && machine.monoMs >= entry.end) {
        entry.done = true;
        machine.alive.delete(pid);
        entry.resolve({
          code: entry.behaviour.signal ? null : (entry.behaviour.code ?? 0),
          signal: entry.behaviour.signal ?? null
        });
      }
  };
  const stop = (pid: number, signal: "SIGTERM" | "SIGKILL") => {
    const entry = processes.get(pid);
    if (
      entry !== undefined &&
      !entry.done &&
      !(signal === "SIGTERM" && entry.behaviour.ignoresTerm)
    ) {
      entry.done = true;
      machine.alive.delete(pid);
      entry.resolve({ code: null, signal });
    }
  };
  let observeCalls = 0;
  const machine: FakeMachine = {
    root,
    worktree,
    logDir,
    lockPath: join(root, "LOCAL_MODEL_BUSY"),
    wallMs: fakeT0,
    monoMs: 0,
    rows: [
      {
        pid: runnerPid,
        ppid: 1,
        startedAtMs: fakeT0 - 1000,
        command: "node scripts/nightly/run.ts"
      }
    ],
    alive: new Set([runnerPid]),
    head: commitA,
    behaviours: passingBehaviours(),
    values: {},
    databases: {},
    observations: [],
    observeProblems: [],
    spawned: [],
    signals: [],
    pgStops: [],
    caffeinated: [],
    logs: [],
    power: "ac",
    pmset: "",
    plan,
    ports: undefined as unknown as RunPorts,
    options: (overrides = {}) => ({
      kind: "informational",
      commit: commitA,
      headAtLoad: commitA,
      worktree,
      logDir,
      lockPath: machine.lockPath,
      plan,
      pid: runnerPid,
      nodeBinDir: "/provisioned/node/bin",
      home: "/Users/runner",
      ...overrides
    }),
    cleanup: () => rm(root, { recursive: true, force: true })
  };
  const fakeLines = (step: RunPlanStep): KpiLine[] =>
    step.kpis.map((kpi) => {
      const value = kpi.id in machine.values ? machine.values[kpi.id] : kpiValues[kpi.id];
      return value === null || value === undefined
        ? missingLine(kpi.id, kpi.profile, step.id, "not produced")
        : measuredLine(kpi.id, kpi.profile, step.id, value, {});
    });
  machine.ports = {
    wall: () => machine.wallMs,
    monotonic: () => machine.monoMs,
    sleep: async (ms) => {
      machine.wallMs += ms;
      machine.monoMs += ms;
      settle();
    },
    host: {
      processes: () => machine.rows.map((row) => ({ ...row })),
      isAlive: (pid) => machine.alive.has(pid),
      bootTimeMs: () => fakeT0 - 86_400_000,
      load1: () => 1,
      freeDiskGiB: () => 200,
      power: () => ({
        source: machine.power,
        text: `Now drawing from '${machine.power === "ac" ? "AC Power" : "Battery Power"}'`
      }),
      pmsetLog: () => {
        if (machine.pmset instanceof Error) throw machine.pmset;
        return machine.pmset;
      },
      repositoryRoots: () => [worktree]
    },
    gitHead: () => machine.head,
    gitStatus: () => "",
    spawn: (spec): Spawned => {
      const behaviour = machine.behaviours[spec.stepId] ?? {};
      if (behaviour.throws !== undefined) throw new Error(behaviour.throws);
      machine.spawned.push({ spec, atMs: machine.wallMs });
      const pid = behaviour.pid ?? nextPid;
      nextPid += 10;
      machine.alive.add(pid);
      let resolve!: (value: { code: number | null; signal: string | null }) => void;
      const exited = new Promise<{ code: number | null; signal: string | null }>((ok) => {
        resolve = ok;
      });
      const entry = {
        end: machine.monoMs + (behaviour.durationMs ?? 0),
        resolve,
        behaviour,
        done: false
      };
      processes.set(pid, entry);
      const acted = Promise.resolve(behaviour.act?.(spec, machine));
      return {
        pid,
        exited: acted.then(() => {
          settle();
          return exited;
        })
      };
    },
    signalGroup: (pgid, signal) => {
      machine.signals.push(`group ${pgid} ${signal}`);
      stop(pgid, signal);
    },
    signal: (pid, signal) => {
      machine.signals.push(`${pid} ${signal}`);
      machine.rows = machine.rows.filter((row) => row.pid !== pid);
      stop(pid, signal);
    },
    pgStopImmediate: async (dir) => {
      machine.pgStops.push(dir);
      // The server on that data directory stops (its postmaster.pid names it).
      try {
        const pid = Number(readFileSync(join(dir, "postmaster.pid"), "utf8").split("\n")[0]);
        machine.rows = machine.rows.filter((row) => row.pid !== pid);
      } catch {
        /* no pid file */
      }
      return "stopped";
    },
    clone: (from, to) => fakeClone(from, to),
    observe: async () => {
      const value =
        machine.observations[observeCalls] ??
        machine.observations.at(-1) ??
        observation(machine.head);
      observeCalls += 1;
      return { observation: value, problems: [...machine.observeProblems] };
    },
    provisioning: () => provisioningFor(plan, commitA),
    readKpis: async (read, context) =>
      (await runnerLines(read, context)) ?? fakeLines(context.step),
    startSidecar: async () => ({ stop: async () => undefined }),
    tally: {
      countMissFiles,
      exists: async (path) => existsSync(path),
      readDatabase: async (folder) => {
        const key = Object.keys(machine.databases).find((name) => folder.includes(name));
        const facts = key === undefined ? zeroFacts() : machine.databases[key];
        if (facts === "unreadable") throw new Error("connection refused");
        return facts ?? zeroFacts();
      },
      sleep: async (ms) => {
        machine.wallMs += ms;
        machine.monoMs += ms;
      }
    },
    caffeinate: () => {
      const entry: FakeMachine["caffeinated"][number] = {
        startMs: machine.wallMs,
        stopMs: null,
        lockAtStart: existsSync(machine.lockPath),
        lockAtStop: null
      };
      machine.caffeinated.push(entry);
      return {
        stop: () => {
          entry.stopMs = machine.wallMs;
          entry.lockAtStop = existsSync(machine.lockPath);
        }
      };
    },
    log: (message) => {
      machine.logs.push(message);
    }
  };
  return machine;
}
