// The run process of the nightly runner (F6 D25, D26, D48, `exit-runs.md` 2, 3, 5, 6 and 9; T194b).
// One run builds one commit in the runner worktree (`memoraeterna-f6-nightly`), runs every step of
// that commit's `plan.json` in order on fresh APFS clones of the provisioned bases, replays the F6
// cassettes with misses failing, reads the KPI lines and the tally, and writes one record
// (`memora-nightly/v1`) and one line of the append-only run log. The verdict is T194a's
// (`verdict.ts`): this file only observes and records; it never decides a row itself.
//
//   npx tsx scripts/nightly/run.ts --kind <informational|exit|f7> --commit <sha> [--runs <n>]
//       [--at <hh:mm>] [--nightly] [--log-dir <dir>]
//   npx tsx scripts/nightly/run.ts recover <run-id> [--assume-foreign <pid>…] [--log-dir <dir>]
//   npx tsx scripts/nightly/run.ts gate-x --commit <sha> [--log-dir <dir>]
//
// Every module is imported statically, so the whole runner is loaded before its first step, and its
// worktree's HEAD is read at load: a HEAD other than `--commit` refuses (C7), so the code that
// judges a run is the commit's own. Each step runs in its own process group with an environment made
// from the plan alone (an empty base plus the step's `env` and `MEMORA_SLOT_HOLDER`), whatever this
// process inherited. Every refusal is a typed record with the reason a person can act on; nothing is
// deleted outside the run's own folder; a step is stopped by its process group, and what outlived it
// is listed, then stopped (`pg_ctl stop -m immediate` for a PostgreSQL, never a SIGKILL).
import { execFileSync, spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync } from "node:fs";
import { appendFile, mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import pg from "pg";

import { defaultTopicTreeConfig } from "@app/domain/topic-tree";

import { collectKpi } from "../kpi/collect.ts";
import { measuredLine, missingLine, type KpiLine } from "../kpi/lines.ts";
import {
  readCmdkLines,
  readMatchingLines,
  readOmniLines,
  readRatchetLines,
  readTpgLines
} from "../kpi/reads-files.ts";
import {
  loadWeeklyReports,
  renameDriftLines,
  replayShapeLines,
  undoReplayLines
} from "../kpi/reads-replay.ts";
import { readSoakStyleLines } from "../kpi/reads-soak.ts";
import { startProfileServer } from "../lib/profile-server.ts";
import { configHash } from "../topics/report-data.ts";
import {
  collectStepTally,
  realTallyPorts,
  type StepTallyResult,
  type TallyPorts
} from "./cassette-stats.ts";
import {
  c1Processes,
  c1Refusals,
  checkPower,
  checkSlotHeld,
  checkStartConditions,
  createSleepDetector,
  firstRefusal,
  heartbeatMs,
  identity,
  isMemoraElectron,
  mergeSleepEvents,
  realHostReaders,
  runnerOwn,
  runsFromWorktree,
  sightSlotConflicts,
  sleepEventsFromPmset,
  zoneOf,
  type HostProcess,
  type HostReaders,
  type Refusal,
  type SleepEvent
} from "./host.ts";
import { acquireDelegatedHold, defaultLockPath, LockRefusal, stepEnvironment } from "./lock.ts";
import {
  observe,
  readProvisioningRecord,
  realObservePorts,
  type Observation,
  type ProvisioningRecord
} from "./provision.ts";
import {
  appendRunLine,
  defaultLogDir,
  gateX,
  loadRunFolders,
  readRunLog,
  recordName,
  recover,
  registeredFromLog,
  runLogName,
  runWindowsFromLog,
  sha256,
  startRefusals,
  withLogLockAsync,
  writeJsonByRename,
  writeProgress,
  type LogLockLiveness,
  type Progress,
  type RunLogLine
} from "./runlog.ts";
import {
  canonicalJson,
  iso,
  readPlan,
  recomputeRecord,
  runIdPattern,
  stopGraceMs,
  survivorWindowMs,
  type HostEvent,
  type PlanJson,
  type PlanKpi,
  type PlanStep,
  type RefusalCondition,
  type RunKind,
  type UnitState
} from "./verdict.ts";

// ---------------------------------------------------------------------------------------------
// The plan as the runner reads it (on top of T194a's `readPlan`, which reads the registered part).

export const planSchema = "memora-nightly-plan/v1";

export interface PlanRead {
  reader: string;
  [field: string]: unknown;
}

export interface RunPlanStep extends PlanStep {
  kind: "prepare" | "process" | "read";
  command?: string;
  argv?: readonly string[];
  env?: Readonly<Record<string, string>>;
  timeoutMinutes: number;
  /** The process's exit code is reported (a KPI line), not the unit's: the ratchet, the soak report. */
  exitCodeReported?: boolean;
  /** Cassettes the step replays from the run's clone (`{cassette:<name>}`). */
  cassettes?: readonly string[];
  /** Run clones the step uses: alias → base. */
  clones?: Readonly<Record<string, string>>;
  /** A read-only sidecar on this clone alias for the step (`{connection}`). */
  sidecar?: string;
  /** A journeys step: the harness copies this cassette into its own run folder. */
  journeys?: { cassette: string; spec: string };
  reads?: readonly PlanRead[];
  kpis: readonly (PlanKpi & { computes?: readonly string[] })[];
}

export interface RunPlan extends PlanJson {
  schema: typeof planSchema;
  hardEndHours: number;
  f7HardEnd: string;
  startLoadThreshold: number;
  minFreeDiskGiB: number;
  registeredLengthMinutes: number | null;
  build: readonly { command: string; argv: readonly string[]; timeoutMinutes: number }[];
  bases: Readonly<
    Record<
      string,
      {
        source: string;
        layout: "profile" | "soak" | "journeys";
        cassette?: string;
        rankerRevalidation: boolean;
        areasAsk?: boolean;
      }
    >
  >;
  cassettes: Readonly<Record<string, { root: string }>>;
  inputs: readonly {
    id: string;
    path: string;
    kind: "tree" | "file" | "files";
    files?: readonly string[];
    requiredFiles?: readonly string[];
    readBy: readonly string[];
  }[];
  steps: readonly RunPlanStep[];
}

export class PlanError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = "PlanError";
  }
}

/** Variables a step never sets: the runner's, the harness's opt-outs, and every live-miss route. */
export const forbiddenStepEnv = [
  "PATH",
  "HOME",
  "TMPDIR",
  "LANG",
  "MEMORA_SLOT_HOLDER",
  "MEMORA_AI_CASSETTE_LOCAL_MISSES",
  "MEMORA_JOURNEYS_LOCAL_MISSES",
  "MEMORA_JOURNEYS_RECORD",
  "MEMORA_JOURNEYS_WINDOW",
  "MEMORA_JOURNEYS_CODEX_CREDENTIAL_FILE",
  "MEMORA_GOLDEN_MAX_TOKENS",
  "MEMORA_SOAK_REAL_WRITER",
  "MEMORA_ALLOW_DEFAULT_PROFILE_UPGRADE"
] as const;

const readers = new Set([
  "ratchet",
  "replay",
  "firstrun",
  "matching",
  "tpg",
  "tree-db",
  "soak-style",
  "playwright",
  "gestures",
  "jidle",
  "cmdk",
  "omni"
]);

const templatePattern = /\{([a-zA-Z]+)(?::([^}]+))?\}/gu;
const templateNames = new Set([
  "worktree",
  "run",
  "step",
  "runId",
  "clone",
  "cassette",
  "connection",
  "journeysRun"
]);

/** Every template of a text, `{name}` or `{name:arg}`. */
export function templatesOf(text: string): { name: string; arg: string | null }[] {
  return [...text.matchAll(templatePattern)].map((match) => ({
    name: match[1] as string,
    arg: match[2] ?? null
  }));
}

/** Reads `plan.json` (throws `PlanError` with what to fix). Checks what the runner needs on top of `readPlan`. */
export function readRunPlan(value: unknown): RunPlan {
  let plan: PlanJson;
  try {
    plan = readPlan(value, "plan.json");
  } catch (error) {
    throw new PlanError((error as Error).message);
  }
  const raw = plan as unknown as RunPlan;
  const bad = (why: string): never => {
    throw new PlanError(`plan.json: ${why}`);
  };
  if (raw.schema !== planSchema) bad(`schema is not ${planSchema}`);
  for (const field of ["hardEndHours", "startLoadThreshold", "minFreeDiskGiB"] as const)
    if (!(typeof raw[field] === "number" && raw[field] > 0))
      bad(`${field} must be a positive number`);
  if (!/^\d{2}:\d{2}$/u.test(String(raw.f7HardEnd))) bad("f7HardEnd must be hh:mm");
  if (raw.registeredLengthMinutes !== null && !(typeof raw.registeredLengthMinutes === "number"))
    bad("registeredLengthMinutes must be a number or null");
  if (!Array.isArray(raw.build) || raw.build.length === 0) bad("build must list its commands");
  if (raw.steps[0]?.kind !== "prepare") bad("the first step is prepare");
  const ids = new Set(raw.steps.map((step) => step.id));
  let seenReported = false;
  for (const step of raw.steps) {
    const where = `step ${step.id}`;
    if (!["prepare", "process", "read"].includes(step.kind))
      bad(`${where}: kind ${String(step.kind)}`);
    if (!(typeof step.timeoutMinutes === "number" && step.timeoutMinutes > 0))
      bad(`${where}: timeoutMinutes must be positive`);
    if (step.kind === "prepare" && step.gating) bad(`${where}: prepare does not gate`);
    // exit-runs.md 2: the gating steps first (the gating KPI read after the last), the reported after.
    if (step.kind !== "prepare") {
      if (!step.gating) seenReported = true;
      else if (seenReported) bad(`${where}: a gating step after a reported one`);
    }
    if (step.kind === "process") {
      if (typeof step.command !== "string" || step.command === "") bad(`${where}: no command`);
      if (!Array.isArray(step.argv)) bad(`${where}: argv must be an array`);
      if (step.env === null || typeof step.env !== "object") bad(`${where}: env must be an object`);
      for (const name of Object.keys(step.env ?? {})) {
        if ((forbiddenStepEnv as readonly string[]).includes(name))
          bad(`${where}: env sets ${name}, which the runner owns or never sets`);
        if (name === "MEMORA_WORKSPACE_ROOT" && step.env?.[name] !== "{worktree}")
          bad(`${where}: MEMORA_WORKSPACE_ROOT is only ever the runner worktree`);
        if (name === "MEMORA_AI_CASSETTE" && step.env?.[name] !== "replay")
          bad(`${where}: a run only replays (MEMORA_AI_CASSETTE=replay)`);
      }
    }
    for (const name of step.cassettes ?? [])
      if (!(name in raw.cassettes))
        bad(`${where}: cassette ${name} is not in the plan's cassettes`);
    if (step.journeys && !(step.journeys.cassette in raw.cassettes))
      bad(`${where}: journeys cassette ${step.journeys.cassette} is not in the plan's cassettes`);
    for (const [alias, base] of Object.entries(step.clones ?? {}))
      if (!(base in raw.bases))
        bad(`${where}: clone ${alias} names base ${base}, not in the plan's bases`);
    if (step.sidecar !== undefined && !(step.sidecar in (step.clones ?? {})))
      bad(`${where}: sidecar ${step.sidecar} is not one of its clones`);
    for (const read of step.reads ?? []) {
      if (!readers.has(read.reader)) bad(`${where}: unknown reader ${read.reader}`);
      if (read.reader === "tree-db" && !(String(read.clone) in (step.clones ?? {})))
        bad(`${where}: tree-db reads clone ${String(read.clone)}, not one of its clones`);
      if (read.reader === "gestures" && !ids.has(String(read.firstRunStep)))
        bad(`${where}: gestures reads step ${String(read.firstRunStep)}, not in the plan`);
    }
    const texts = [step.command ?? "", ...(step.argv ?? []), ...Object.values(step.env ?? {})];
    for (const read of step.reads ?? [])
      for (const value of Object.values(read)) if (typeof value === "string") texts.push(value);
    for (const text of texts)
      for (const { name, arg } of templatesOf(text)) {
        if (!templateNames.has(name)) bad(`${where}: unknown template {${name}}`);
        if (name === "cassette" && !(step.cassettes ?? []).includes(String(arg)))
          bad(`${where}: {cassette:${String(arg)}} is not one of its cassettes`);
        if (name === "clone" && !(String(arg) in (step.clones ?? {})))
          bad(`${where}: {clone:${String(arg)}} is not one of its clones`);
        if (name === "connection" && step.sidecar === undefined)
          bad(`${where}: {connection} without a sidecar`);
        if (name === "journeysRun" && !step.journeys)
          bad(`${where}: {journeysRun} outside a journeys step`);
      }
  }
  // One alias names one base in every step (a run clone is made once).
  const aliasBase = new Map<string, string>();
  for (const step of raw.steps)
    for (const [alias, base] of Object.entries(step.clones ?? {})) {
      const known = aliasBase.get(alias);
      if (known !== undefined && known !== base) bad(`clone ${alias} names ${known} and ${base}`);
      aliasBase.set(alias, base);
    }
  return raw;
}

// ---------------------------------------------------------------------------------------------
// Paths and templates.

export interface RunPaths {
  worktree: string;
  /** `<worktree>/.cache/f6/scratch/nightly/<run-id>`: the run's clones and step outputs. */
  run: string;
  /** `<log dir>/<run-id>`: the record, progress, step logs. */
  record: string;
  logDir: string;
}

export function runPaths(worktree: string, logDir: string, runId: string): RunPaths {
  return {
    worktree,
    run: join(worktree, ".cache", "f6", "scratch", "nightly", runId),
    record: join(logDir, runId),
    logDir
  };
}

/** Where a run clone of a base lies: the soak base under `soak/profiles/` (D25), others by alias. */
export function clonePath(plan: RunPlan, paths: RunPaths, alias: string, base: string): string {
  return plan.bases[base]?.layout === "soak"
    ? join(paths.run, "soak", "profiles", base)
    : join(paths.run, alias);
}

export const stepDir = (paths: RunPaths, stepId: string) => join(paths.run, "steps", stepId);

/** A journeys run id (`e2e/support/profile.ts` runIdPattern): the step's UTC start and a short suffix. */
export function journeysRunId(startMs: number, runId: string, stepId: string): string {
  const stamp = `${new Date(startMs).toISOString().slice(0, 19).replace(/[-:]/gu, "")}Z`;
  const suffix = `${runId}${stepId}`
    .toLowerCase()
    .replace(/[^a-z0-9]/gu, "")
    .slice(0, 24);
  return `${stamp}-${suffix}`;
}

export interface TemplateContext {
  plan: RunPlan;
  paths: RunPaths;
  runId: string;
  step: RunPlanStep;
  connection: string | null;
  journeysRun: string | null;
}

export function expandTemplate(text: string, context: TemplateContext): string {
  return text.replace(templatePattern, (whole, name: string, arg: string | undefined) => {
    switch (name) {
      case "worktree":
        return context.paths.worktree;
      case "run":
        return context.paths.run;
      case "step":
        return stepDir(context.paths, context.step.id);
      case "runId":
        return context.runId;
      case "clone": {
        const base = context.step.clones?.[arg as string];
        if (base === undefined)
          throw new PlanError(`${whole}: not a clone of step ${context.step.id}`);
        return clonePath(context.plan, context.paths, arg as string, base);
      }
      case "cassette":
        return join(context.paths.run, "cassettes", arg as string);
      case "connection":
        if (context.connection === null)
          throw new PlanError(`${whole}: step ${context.step.id} has no sidecar`);
        return context.connection;
      case "journeysRun":
        if (context.journeysRun === null) throw new PlanError(`${whole}: not a journeys step`);
        return context.journeysRun;
      default:
        throw new PlanError(`unknown template ${whole}`);
    }
  });
}

/**
 * A step's environment from the plan alone (spec Tests): an empty base (the provisioned node's
 * folder first on PATH, HOME, TMPDIR in the run, LANG), the step's own variables expanded, and
 * `MEMORA_SLOT_HOLDER=nightly:<run-id>`. Nothing of the runner's own environment passes.
 */
export function stepEnv(
  step: RunPlanStep,
  context: TemplateContext,
  nodeBinDir: string,
  home: string
): Record<string, string> {
  const base: Record<string, string> = {
    PATH: `${nodeBinDir}:/usr/bin:/bin:/usr/sbin:/sbin`,
    HOME: home,
    TMPDIR: join(context.paths.run, "tmp"),
    LANG: "en_US.UTF-8"
  };
  const own = Object.fromEntries(
    Object.entries(step.env ?? {}).map(([name, value]) => [name, expandTemplate(value, context)])
  );
  return stepEnvironment({ ...base, ...own }, context.runId);
}

/** The sha256 of a step's command, argv and environment as run (spec 3.8 `argvEnvSha256`). */
export function argvEnvSha256(
  command: string,
  argv: readonly string[],
  env: Record<string, string>
): string {
  return sha256(canonicalJson({ command, argv, env }));
}

/**
 * The step table `docs/kpi-f6.md` quotes (between `plan-step-table` markers); a doc-sync test
 * asserts the doc's table is this one, rendered from `plan.json`.
 */
export function stepTableMarkdown(plan: RunPlan): string {
  const cell = (text: string) => (text === "" ? "-" : text);
  const rows = plan.steps.map((step) => {
    const command =
      step.kind === "process" ? `\`${[step.command, ...(step.argv ?? [])].join(" ")}\`` : step.kind;
    const cassettes = [
      ...(step.cassettes ?? []),
      ...(step.journeys ? [`${step.journeys.cassette} (journeys)`] : [])
    ];
    const clones = Object.entries(step.clones ?? {}).map(([alias, base]) =>
      alias === base ? base : `${alias}=${base}`
    );
    const kpis = step.kpis.map(
      (kpi) => `${kpi.id}${kpi.profile === null ? "" : `@${kpi.profile}`}`
    );
    return `| ${step.id} | ${step.kind === "prepare" ? "prepare" : step.gating ? "gating" : "reported"}${step.timing ? ", timing" : ""} | ${command} | ${cell(
      Object.keys(step.env ?? {}).join(", ")
    )} | ${step.timeoutMinutes} | ${cell(cassettes.join(", "))} | ${cell(clones.join(", "))} | ${cell(kpis.join(", "))} |`;
  });
  return [
    "| Step | Kind | Command (argv) | Environment (an empty base plus) | Timeout (min) | Cassettes | Bases (clones) | KPI lines |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
    ...rows
  ].join("\n");
}

// ---------------------------------------------------------------------------------------------
// Run ids.

const prefixOf: Record<RunKind, string> = { informational: "I", exit: "X", f7: "F7" };

/** The next id of a kind: one above every folder and line of that kind (I-01, X-03, F7-12). */
export function nextRunId(kind: RunKind, logDir: string): string {
  const prefix = `${prefixOf[kind]}-`;
  const numbers: number[] = [];
  try {
    for (const name of readdirSync(logDir))
      if (runIdPattern.test(name) && name.startsWith(prefix))
        numbers.push(Number(name.slice(prefix.length)));
  } catch {
    /* no log dir yet */
  }
  for (const line of readRunLog(join(logDir, runLogName)).lines)
    if (line.id.startsWith(prefix)) numbers.push(Number(line.id.slice(prefix.length)));
  return `${prefix}${String(Math.max(0, ...numbers) + 1).padStart(2, "0")}`;
}

// ---------------------------------------------------------------------------------------------
// Ports: everything that touches the machine, injected (the tests pass fakes).

export interface SpawnSpec {
  stepId: string;
  command: string;
  argv: readonly string[];
  env: Record<string, string>;
  cwd: string;
  stdout: string;
  stderr: string;
}

export interface Spawned {
  pid: number;
  /** Resolves when the main process exits. */
  exited: Promise<{ code: number | null; signal: string | null }>;
}

export interface RunPorts {
  wall(): number;
  monotonic(): number;
  sleep(ms: number): Promise<void>;
  host: Omit<HostReaders, "clocks">;
  gitHead(cwd: string): string;
  gitStatus(cwd: string): string;
  /** Spawns in a new process group (`detached`), stdout and stderr to files. */
  spawn(spec: SpawnSpec): Spawned;
  /** `process.kill(-pgid, signal)`; ESRCH ignored. */
  signalGroup(pgid: number, signal: "SIGTERM" | "SIGKILL"): void;
  signal(pid: number, signal: "SIGTERM" | "SIGKILL"): void;
  /** `pg_ctl stop -m immediate -D <dataDir>` with the worktree's sidecar binaries. */
  pgStopImmediate(dataDir: string): Promise<string>;
  /** `cp -cR <from> <to>` (APFS clone). */
  clone(from: string, to: string): Promise<void>;
  /** C7/C8's observation and the provisioning problems (`provision.ts` observe). */
  observe(): Promise<{ observation: Observation; problems: string[] }>;
  provisioning(): ProvisioningRecord;
  /** KPI lines of one read of a step (the real one dispatches to `scripts/kpi`'s readers). */
  readKpis(read: PlanRead, context: ReadContext): Promise<readonly KpiLine[]>;
  /** A read-only sidecar on a clone, with a 0600 connection file for the step. */
  startSidecar(clone: string, connectionFile: string): Promise<{ stop(): Promise<void> }>;
  tally: TallyPorts;
  /** `caffeinate -i -s -w <pid>`: held from the lock to the log line. */
  caffeinate(pid: number): { stop(): void };
  log(message: string): void;
}

export interface ReadContext {
  plan: RunPlan;
  step: RunPlanStep;
  stepRecord: StepRecord;
  steps: ReadonlyMap<string, StepRecord>;
  paths: RunPaths;
  runId: string;
  notBefore: Date;
  expand(text: string): string;
}

// ---------------------------------------------------------------------------------------------
// The record.

export interface UnitRecord {
  id: string;
  state: UnitState;
  outcome?: string;
  exitCode: number | null;
  fatalJobs: number | null;
  startedAt: string | null;
  endedAt: string | null;
  runningMs: number | null;
  longestInformationalMs: number | null;
  reportReadable: boolean;
  failures: { reason: string }[];
  firstFailureAt: string | null;
}

export interface StepRecord {
  id: string;
  profile: string;
  started: boolean;
  startedAt: string | null;
  endedAt: string | null;
  argvEnvSha256: string | null;
  processExitCode: number | null;
  signal: string | null;
  stoppedBy: "timeout" | "hard-end" | "f7-electron" | null;
  journeysRun: string | null;
  units: UnitRecord[];
  survivors: string[];
  killed: string[];
  artifacts: string[];
  dataFolders: string[];
  reportReadable: boolean;
  unitReports: Record<string, { readable: boolean; passed: boolean | null; detail: string }>;
}

export interface RunOptions {
  kind: RunKind;
  commit: string;
  /** HEAD read when the module loaded (C7). */
  headAtLoad: string;
  worktree: string;
  logDir: string;
  lockPath: string;
  plan: RunPlan;
  pid: number;
  nodeBinDir: string;
  home: string;
}

export interface RunResult {
  runId: string;
  line: RunLogLine | null;
  /** Set when no line could be written (a held run-log lock). */
  notLogged: string | null;
}

/** A start refused before the run's folder (a live `runs.jsonl.lock`): no line can be written. */
export class StartRefused extends Error {
  public constructor(
    public readonly condition: RefusalCondition,
    message: string
  ) {
    super(message);
    this.name = "StartRefused";
  }
}

const localDate = (ms: number) => {
  const date = new Date(ms);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

/** The next local `hh:mm` at or after `fromMs` (F7's hard end 08:00, `--at`). */
export function nextLocalTime(fromMs: number, hhmm: string): number {
  const [hours, minutes] = hhmm.split(":").map(Number) as [number, number];
  const date = new Date(fromMs);
  date.setHours(hours, minutes, 0, 0);
  if (date.getTime() < fromMs) date.setDate(date.getDate() + 1);
  return date.getTime();
}

function emptyUnit(id: string, longest: number | null): UnitRecord {
  return {
    id,
    state: "not-started",
    exitCode: null,
    fatalJobs: null,
    startedAt: null,
    endedAt: null,
    runningMs: null,
    longestInformationalMs: longest,
    reportReadable: false,
    failures: [],
    firstFailureAt: null
  };
}

function emptyStep(step: RunPlanStep): StepRecord {
  return {
    id: step.id,
    profile: step.profile,
    started: false,
    startedAt: null,
    endedAt: null,
    argvEnvSha256: null,
    processExitCode: null,
    signal: null,
    stoppedBy: null,
    journeysRun: null,
    units: (step.units ?? [step.id]).map((id) =>
      emptyUnit(id, step.longestInformationalMs?.[id] ?? null)
    ),
    survivors: [],
    killed: [],
    artifacts: [],
    dataFolders: [],
    reportReadable: true,
    unitReports: {}
  };
}

// ---------------------------------------------------------------------------------------------
// One run.

interface RunState {
  options: RunOptions;
  ports: RunPorts;
  runId: string;
  paths: RunPaths;
  progress: Progress;
  startMs: number;
  hardEndMs: number;
  hostEvents: HostEvent[];
  heartbeatSleeps: SleepEvent[];
  sightedConflicts: Set<string>;
  onBattery: boolean;
  f7Stopped: boolean;
  hardEnded: boolean;
  lockLine: string | null;
  lockAtMs: number | null;
  lastProgressWrite: number;
  sleepDetector: { beat(): SleepEvent | null };
  repositoryRoots: string[];
}

async function heartbeat(state: RunState): Promise<void> {
  const event = state.sleepDetector.beat();
  if (event !== null) {
    state.heartbeatSleeps.push(event);
    state.ports.log(`sleep: ${event.evidence}`);
  }
  state.progress = { ...state.progress, heartbeatAt: new Date(state.ports.wall()).toISOString() };
  await writeProgress(state.paths.record, state.progress);
}

/** The minute checks (3.1): slot conflicts with identity at sighting, the lock line, the power source. */
function minuteChecks(state: RunState): void {
  const now = state.ports.wall();
  const rows = state.ports.host.processes();
  const sighting = sightSlotConflicts(
    rows,
    {
      pid: state.options.pid,
      worktree: state.options.worktree,
      repositoryRoots: state.repositoryRoots
    },
    now
  );
  for (const event of sighting.events) {
    if (state.sightedConflicts.has(event.evidence)) continue;
    state.sightedConflicts.add(event.evidence);
    state.hostEvents.push(event);
    state.ports.log(`slot conflict: ${event.evidence}`);
    // exit-runs.md 9: under --kind f7 the owner's Memora stops the run as at the hard end.
    if (state.options.kind === "f7") state.f7Stopped = true;
  }
  if (state.lockLine !== null) {
    let text: string | null;
    try {
      text = readFileSync(state.options.lockPath, "utf8");
    } catch {
      text = null;
    }
    const lost = checkSlotHeld(text, state.lockLine, now);
    if (lost !== null && !state.hostEvents.some((event) => event.kind === "slot-lost"))
      state.hostEvents.push(lost);
  }
  const power = state.ports.host.power();
  const battery = checkPower(power.source, now, power.text);
  if (battery !== null && !state.onBattery) state.hostEvents.push(battery);
  state.onBattery = battery !== null;
}

/** Waits `ms` in heartbeats, with the minute checks; returns early when `until()` holds. */
async function waitBeating(
  state: RunState,
  ms: number,
  until: () => boolean = () => false
): Promise<void> {
  const end = state.ports.monotonic() + ms;
  let lastMinute = state.ports.monotonic();
  while (state.ports.monotonic() < end && !until()) {
    await state.ports.sleep(Math.min(heartbeatMs, end - state.ports.monotonic()));
    await heartbeat(state);
    if (state.ports.monotonic() - lastMinute >= 60_000) {
      lastMinute = state.ports.monotonic();
      minuteChecks(state);
    }
  }
}

function postmasterDirs(root: string, depth = 6): string[] {
  const out: string[] = [];
  const walk = (dir: string, level: number) => {
    if (level > depth) return;
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      return;
    }
    if (names.includes("postmaster.pid")) out.push(dir);
    for (const name of names)
      if (!name.startsWith(".") && name !== "node_modules") {
        const path = join(dir, name);
        try {
          if (readdirSync(path)) walk(path, level + 1);
        } catch {
          /* a file */
        }
      }
  };
  walk(root, 0);
  return out;
}

/** Profile-shaped data folders (`<folder>/database/postgres-data`) under the given roots. */
export function dataFoldersUnder(roots: readonly string[], depth = 5): string[] {
  const out = new Set<string>();
  const walk = (dir: string, level: number) => {
    if (level > depth) return;
    if (existsSync(join(dir, "database", "postgres-data"))) {
      out.add(dir);
      return;
    }
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      return;
    }
    for (const name of names)
      if (!name.startsWith(".") && name !== "node_modules") walk(join(dir, name), level + 1);
  };
  for (const root of roots) walk(root, 0);
  return [...out].sort();
}

/** A live PostgreSQL on a data folder: its `postmaster.pid` names a running `postgres` (never a reused pid). */
export function livePostmasters(
  folders: readonly string[],
  rows: readonly HostProcess[]
): { dir: string; pid: number }[] {
  const out: { dir: string; pid: number }[] = [];
  for (const folder of folders)
    for (const dir of postmasterDirs(folder)) {
      let pid: number;
      try {
        pid = Number(readFileSync(join(dir, "postmaster.pid"), "utf8").split("\n")[0]);
      } catch {
        continue;
      }
      const row = rows.find((candidate) => candidate.pid === pid);
      if (row !== undefined && isPostgres(row)) out.push({ dir, pid });
    }
  return out;
}

const isPostgres = (row: HostProcess) =>
  /(?:^|\/)postgres$/u.test(row.command.split(/\s+/u)[0] ?? "");

/**
 * A step's end (3.1). What still runs worktree code outside the runner is listed, 30 s after the
 * main process exited if anything is left (a Memora Electron of the worktree is a survivor: the
 * step's last unit fails). Then the step's process group and those processes get SIGTERM; after 30
 * s a PostgreSQL still running on one of the step's folders gets `pg_ctl stop -m immediate` (never
 * a signal), and only then the group and what is left (same pid and start) get SIGKILL.
 */
async function endOfStep(
  state: RunState,
  spawned: Spawned | null,
  record: StepRecord,
  folders: string[]
) {
  const { ports, options } = state;
  const strays = () => {
    const rows = ports.host.processes();
    const own = runnerOwn(rows, options.pid);
    return rows.filter(
      (row) => !own.has(row.pid) && runsFromWorktree(row.command, options.worktree)
    );
  };
  let left = strays();
  if (left.length > 0) {
    await waitBeating(state, survivorWindowMs);
    left = strays();
  }
  for (const row of left) {
    const electron = isMemoraElectron(row.command, [options.worktree]);
    record.survivors.push(`${identity(row)}${electron ? " (Memora Electron: survivor)" : ""}`);
  }
  if (spawned !== null) {
    ports.signalGroup(spawned.pid, "SIGTERM");
    record.killed.push(`SIGTERM group ${spawned.pid}`);
  }
  const toKill = left.filter((row) => !isPostgres(row));
  for (const row of toKill) {
    ports.signal(row.pid, "SIGTERM");
    record.killed.push(`SIGTERM ${identity(row)}`);
  }
  const stillThere = () =>
    ports.host
      .processes()
      .filter((row) =>
        toKill.some(
          (killed) =>
            killed.pid === row.pid &&
            killed.startedAtMs !== null &&
            killed.startedAtMs === row.startedAtMs
        )
      );
  if (stillThere().length > 0 || livePostmasters(folders, ports.host.processes()).length > 0)
    await waitBeating(state, stopGraceMs);
  for (const { dir } of livePostmasters(folders, ports.host.processes())) {
    const detail = await ports
      .pgStopImmediate(dir)
      .catch((error: unknown) => `failed: ${(error as Error).message}`);
    record.killed.push(`pg_ctl stop -m immediate ${dir}: ${detail}`);
  }
  for (const row of stillThere()) {
    ports.signal(row.pid, "SIGKILL");
    record.killed.push(`SIGKILL ${identity(row)}`);
  }
  if (spawned !== null) ports.signalGroup(spawned.pid, "SIGKILL");
}

/** The step's folders that may hold a database or a server (its clones, its outputs, its journeys run). */
function stepFolders(state: RunState, step: RunPlanStep, record: StepRecord): string[] {
  const out = [stepDir(state.paths, step.id)];
  for (const [alias, base] of Object.entries(step.clones ?? {}))
    out.push(clonePath(state.options.plan, state.paths, alias, base));
  if (record.journeysRun !== null)
    out.push(
      join(state.options.worktree, ".cache", "f6", "scratch", "journeys", record.journeysRun)
    );
  return out;
}

async function prepareRun(state: RunState, record: StepRecord): Promise<void> {
  const { plan } = state.options;
  const provisioning = state.ports.provisioning();
  await mkdir(join(state.paths.run, "tmp"), { recursive: true });
  await mkdir(join(state.paths.run, "cassettes"), { recursive: true });
  const bases = join(state.options.worktree, ".cache", "f6", "scratch", "nightly-bases");
  const aliases = new Map<string, string>();
  for (const step of plan.steps)
    for (const [alias, base] of Object.entries(step.clones ?? {})) aliases.set(alias, base);
  for (const [alias, base] of [...aliases].sort()) {
    if (!(base in provisioning.bases)) throw new Error(`base ${base} is not provisioned (duty 1)`);
    const to = clonePath(plan, state.paths, alias, base);
    await mkdir(dirname(to), { recursive: true });
    await state.ports.clone(join(bases, base), to);
    record.artifacts.push(to);
  }
  if (Object.values(plan.bases).some((base) => base.layout === "soak")) {
    const corpus = join(state.paths.run, "soak", "corpus", "wikipedia");
    await mkdir(dirname(corpus), { recursive: true });
    await state.ports.clone(join(state.options.worktree, ".cache", "corpus", "wikipedia"), corpus);
  }
  const cassettes = new Set(plan.steps.flatMap((step) => step.cassettes ?? []));
  for (const name of [...cassettes].sort()) {
    const root = plan.cassettes[name]?.root as string;
    await state.ports.clone(
      join(state.options.worktree, root, name),
      join(state.paths.run, "cassettes", name)
    );
  }
}

/**
 * The units of a finished step. A unit with a readable report takes its state from it (passed:
 * done, exit 0; not passed: failed, exit 1) when the process ended by itself, and keeps `done` when
 * it passed before a stop; a unit without one takes the process's outcome. 3.1: a step exiting != 0
 * with every unit report passed observes its last unit with that exit code. A survivor is a failure
 * of the last unit.
 */
export function unitsAfter(
  step: RunPlanStep,
  record: StepRecord,
  outcome: { state: UnitState; exitCode: number | null; runningMs: number }
): UnitRecord[] {
  const ids = step.units ?? [step.id];
  const ended = outcome.state === "done" || outcome.state === "failed";
  const allPassed = ids.every(
    (id) => record.unitReports[id]?.readable === true && record.unitReports[id]?.passed === true
  );
  return ids.map((id, index) => {
    const report = record.unitReports[id];
    const last = index === ids.length - 1;
    let state = outcome.state;
    let exitCode = outcome.exitCode;
    let readable = record.reportReadable;
    if (report !== undefined) {
      readable = report.readable;
      if (report.readable && ended) {
        state = report.passed === true ? "done" : "failed";
        exitCode = report.passed === true ? 0 : 1;
      } else if (report.readable && report.passed === true) {
        state = "done";
        exitCode = 0;
      }
    }
    if (
      last &&
      ended &&
      allPassed &&
      record.processExitCode !== null &&
      record.processExitCode !== 0 &&
      step.exitCodeReported !== true
    ) {
      state = "failed";
      exitCode = record.processExitCode;
    }
    const failures = last
      ? record.survivors
          .filter((text) => text.includes("survivor"))
          .map((text) => ({ reason: `survivor: ${text}` }))
      : [];
    return {
      id,
      state,
      exitCode,
      fatalJobs: null,
      startedAt: record.startedAt,
      endedAt: record.endedAt,
      runningMs: outcome.runningMs,
      longestInformationalMs: step.longestInformationalMs?.[id] ?? null,
      reportReadable: readable,
      failures,
      firstFailureAt: failures.length > 0 ? record.endedAt : null
    };
  });
}

async function runStep(
  state: RunState,
  step: RunPlanStep,
  record: StepRecord,
  steps: Map<string, StepRecord>
) {
  const { ports, options } = state;
  const startWall = ports.wall();
  const startMono = ports.monotonic();
  record.started = true;
  record.startedAt = new Date(startWall).toISOString();
  await mkdir(stepDir(state.paths, step.id), { recursive: true });
  const logs = join(state.paths.record, "steps", step.id);
  await mkdir(logs, { recursive: true });
  if (step.journeys) record.journeysRun = journeysRunId(startWall, state.runId, step.id);
  const context: TemplateContext = {
    plan: options.plan,
    paths: state.paths,
    runId: state.runId,
    step,
    connection:
      step.sidecar === undefined ? null : join(stepDir(state.paths, step.id), "connection.json"),
    journeysRun: record.journeysRun
  };
  let outcome: { state: UnitState; exitCode: number | null; runningMs: number };
  if (step.kind === "prepare") {
    await prepareRun(state, record);
    outcome = { state: "done", exitCode: 0, runningMs: ports.monotonic() - startMono };
  } else if (step.kind === "read") {
    const lines = await readStep(state, step, record, steps);
    record.artifacts.push(`${lines.length} KPI lines`);
    outcome = { state: "done", exitCode: 0, runningMs: ports.monotonic() - startMono };
  } else {
    let sidecar: { stop(): Promise<void> } | null = null;
    if (step.sidecar !== undefined) {
      const base = step.clones?.[step.sidecar] as string;
      sidecar = await ports.startSidecar(
        clonePath(options.plan, state.paths, step.sidecar, base),
        context.connection as string
      );
    }
    const env = stepEnv(step, context, options.nodeBinDir, options.home);
    const argv = (step.argv ?? []).map((arg) => expandTemplate(arg, context));
    const command = expandTemplate(step.command as string, context);
    record.argvEnvSha256 = argvEnvSha256(command, argv, env);
    await writeFile(
      join(logs, "command.json"),
      `${JSON.stringify({ command, argv, env: Object.keys(env).sort() }, null, 2)}\n`
    );
    const spawned = ports.spawn({
      stepId: step.id,
      command,
      argv,
      env,
      cwd: options.worktree,
      stdout: join(logs, "stdout.log"),
      stderr: join(logs, "stderr.log")
    });
    let exit: { code: number | null; signal: string | null } | null = null;
    void spawned.exited.then((value) => {
      exit = value;
    });
    const timeoutMs = step.timeoutMinutes * 60_000;
    let lastMinute = ports.monotonic();
    let stopped: StepRecord["stoppedBy"] = null;
    while (exit === null) {
      await Promise.race([spawned.exited, ports.sleep(heartbeatMs)]);
      if (exit !== null) break;
      await heartbeat(state);
      if (ports.monotonic() - lastMinute >= 60_000) {
        lastMinute = ports.monotonic();
        minuteChecks(state);
      }
      if (ports.wall() >= state.hardEndMs) {
        stopped = "hard-end";
        state.hardEnded = true;
        state.hostEvents.push({
          kind: "hard-end",
          atMs: ports.wall(),
          evidence: `the hard end ${iso(state.hardEndMs)}`
        });
      } else if (state.f7Stopped) stopped = "f7-electron";
      else if (ports.monotonic() - startMono >= timeoutMs) stopped = "timeout";
      if (stopped !== null) {
        ports.signalGroup(spawned.pid, "SIGTERM");
        record.killed.push(`SIGTERM group ${spawned.pid} (${stopped})`);
        await waitBeating(state, stopGraceMs, () => exit !== null);
        if (exit === null) {
          ports.signalGroup(spawned.pid, "SIGKILL");
          record.killed.push(`SIGKILL group ${spawned.pid} (${stopped})`);
          await Promise.race([spawned.exited, ports.sleep(5_000)]);
        }
        break;
      }
    }
    const final = exit as { code: number | null; signal: string | null } | null;
    record.processExitCode = final?.code ?? null;
    record.signal = final?.signal ?? null;
    record.stoppedBy = stopped;
    const runningMs = ports.monotonic() - startMono;
    record.endedAt = new Date(ports.wall()).toISOString();
    if (sidecar !== null) await sidecar.stop();
    await endOfStep(state, spawned, record, stepFolders(state, step, record));
    const reported = step.exitCodeReported === true;
    if (reported)
      await writeFile(
        join(stepDir(state.paths, step.id), "exit-code"),
        `${String(final?.code ?? "")}\n`
      );
    let unitState: UnitState;
    let exitCode: number | null;
    if (stopped === "hard-end" || stopped === "f7-electron") {
      unitState = "interrupted";
      exitCode = final?.code ?? null;
    } else if (stopped === "timeout") {
      unitState = "timeout";
      exitCode = final?.code ?? null;
    } else if (final?.signal) {
      unitState = "crashed";
      exitCode = null;
    } else if (final?.code === 0 || (reported && final?.code !== null)) {
      unitState = "done";
      exitCode = 0;
    } else {
      unitState = "failed";
      exitCode = final?.code ?? null;
    }
    outcome = { state: unitState, exitCode, runningMs };
  }
  if (record.endedAt === null) record.endedAt = new Date(ports.wall()).toISOString();
  // A unit report read now (the firstrun replays, a journeys spec) decides each unit's state.
  await readUnitReports(state, step, record);
  record.units = unitsAfter(step, record, outcome);
  record.dataFolders = dataFoldersUnder(
    stepFolders(state, step, record).filter((folder) => existsSync(folder))
  );
}

// ---------------------------------------------------------------------------------------------
// KPI reads and unit reports.

interface PlaywrightJson {
  stats?: { expected?: number; unexpected?: number; flaky?: number; skipped?: number };
}

export function playwrightPassed(report: PlaywrightJson): { passed: boolean; detail: string } {
  const stats = report.stats ?? {};
  const expected = stats.expected ?? 0;
  const unexpected = stats.unexpected ?? 0;
  const flaky = stats.flaky ?? 0;
  const skipped = stats.skipped ?? 0;
  const passed = expected > 0 && unexpected === 0 && flaky === 0 && skipped === 0;
  return {
    passed,
    detail: `${expected} passed, ${unexpected} failed, ${flaky} flaky, ${skipped} skipped`
  };
}

export const journeysEvidence = (worktree: string, journeysRun: string) =>
  join(worktree, ".cache", "f6", "journeys", journeysRun);

async function readJson(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, "utf8"));
}

/** The firstrun replay folders (`--replays 2`: `<report>/replay-<i>/report.json`). */
export function firstrunReportPath(dir: string, index: number, replays: number): string {
  return replays === 1 ? join(dir, "report.json") : join(dir, `replay-${index}`, "report.json");
}

async function readUnitReports(
  state: RunState,
  step: RunPlanStep,
  record: StepRecord
): Promise<void> {
  const expand = (text: string) =>
    expandTemplate(text, {
      plan: state.options.plan,
      paths: state.paths,
      runId: state.runId,
      step,
      connection: null,
      journeysRun: record.journeysRun
    });
  for (const read of step.reads ?? []) {
    if (read.reader === "firstrun") {
      const units = step.units ?? [step.id];
      for (const [index, unit] of units.entries()) {
        try {
          const json = (await readJson(
            firstrunReportPath(expand(String(read.dir)), index + 1, units.length)
          )) as {
            report?: { passed?: unknown };
          };
          record.unitReports[unit] = {
            readable: typeof json.report?.passed === "boolean",
            passed: json.report?.passed === true,
            detail: `report passed ${String(json.report?.passed)}`
          };
        } catch (error) {
          record.unitReports[unit] = {
            readable: false,
            passed: null,
            detail: (error as Error).message.slice(0, 160)
          };
        }
      }
    }
    if (read.reader === "playwright" && record.journeysRun !== null) {
      try {
        const json = (await readJson(
          join(journeysEvidence(state.options.worktree, record.journeysRun), "report.json")
        )) as PlaywrightJson;
        const verdict = playwrightPassed(json);
        record.unitReports[step.id] = {
          readable: true,
          passed: verdict.passed,
          detail: verdict.detail
        };
      } catch (error) {
        record.unitReports[step.id] = {
          readable: false,
          passed: null,
          detail: (error as Error).message.slice(0, 160)
        };
      }
    }
  }
}

/** The KPI lines of one step's reads; a read that throws gives each of its KPIs a missing line. */
async function readStep(
  state: RunState,
  step: RunPlanStep,
  record: StepRecord,
  steps: ReadonlyMap<string, StepRecord>
): Promise<KpiLine[]> {
  const lines: KpiLine[] = [];
  const context: ReadContext = {
    plan: state.options.plan,
    step,
    stepRecord: record,
    steps,
    paths: state.paths,
    runId: state.runId,
    notBefore: new Date(state.startMs),
    expand: (text) =>
      expandTemplate(text, {
        plan: state.options.plan,
        paths: state.paths,
        runId: state.runId,
        step,
        connection: null,
        journeysRun: record.journeysRun
      })
  };
  for (const read of step.reads ?? []) {
    try {
      lines.push(...(await state.ports.readKpis(read, context)));
    } catch (error) {
      state.ports.log(`read ${read.reader} of ${step.id} failed: ${(error as Error).message}`);
    }
  }
  // Only the lines the plan gives this step enter the record (a reader may produce more, such as
  // the collector's whole tree report); the first line of an id and profile wins, a KPI without
  // one gets a missing line.
  const key = (id: string, profile: string | null) => `${id}|${profile ?? ""}`;
  const planned = new Set(step.kpis.map((kpi) => key(kpi.id, kpi.profile)));
  const kept = new Map<string, KpiLine>();
  for (const line of lines) {
    const id = key(line.id, line.profile);
    if (!planned.has(id) || line.step !== step.id) {
      state.ports.log(
        `read of ${step.id}: line ${id} (step ${line.step}) is not the plan's; not recorded`
      );
      continue;
    }
    if (!kept.has(id)) kept.set(id, line);
  }
  for (const kpi of step.kpis)
    if (!kept.has(key(kpi.id, kpi.profile)))
      kept.set(
        key(kpi.id, kpi.profile),
        missingLine(kpi.id, kpi.profile, step.id, "the step's read gave no line")
      );
  const out = [...kept.values()];
  readLines.set(state.runId, [...(readLines.get(state.runId) ?? []), ...out]);
  return out;
}

const readLines = new Map<string, KpiLine[]>();

/** The runner's own lines (spec 4.2: first run, gestures, J5, J-idle, through `measuredLine`/`missingLine`). */
export async function runnerLines(read: PlanRead, context: ReadContext): Promise<KpiLine[] | null> {
  const { step, stepRecord, steps, paths } = context;
  switch (read.reader) {
    case "firstrun": {
      const units = step.units ?? [step.id];
      const out: KpiLine[] = [];
      for (const [index, unit] of units.entries()) {
        const kpi = step.kpis.find((candidate) => candidate.gatingUnit === unit);
        if (kpi === undefined) continue;
        try {
          const json = (await readJson(
            firstrunReportPath(context.expand(String(read.dir)), index + 1, units.length)
          )) as {
            report?: { reported?: { withDownloadMs?: unknown } };
          };
          const ms = json.report?.reported?.withDownloadMs;
          out.push(
            typeof ms === "number"
              ? measuredLine(kpi.id, kpi.profile, step.id, ms / 60_000, { withDownloadMs: ms })
              : missingLine(kpi.id, kpi.profile, step.id, "the replay report has no T1 - T0 + D")
          );
        } catch (error) {
          out.push(
            missingLine(
              kpi.id,
              kpi.profile,
              step.id,
              `no replay report: ${(error as Error).message.slice(0, 120)}`
            )
          );
        }
      }
      return out;
    }
    case "gestures": {
      const kpi = step.kpis.find((candidate) => candidate.id === "import.gestures");
      if (kpi === undefined) return [];
      const j1 = steps.get(String(read.firstRunStep));
      const read1 = async (
        run: string | null | undefined,
        file: string,
        pick: (json: Record<string, unknown>) => unknown
      ) => {
        if (!run) return null;
        try {
          const value = pick(
            (await readJson(join(journeysEvidence(paths.worktree, run), file))) as Record<
              string,
              unknown
            >
          );
          return typeof value === "number" ? value : null;
        } catch {
          return null;
        }
      };
      const first = await read1(
        j1?.journeysRun,
        join("j1", "report.json"),
        (json) => (json.x1FirstRun as { fromFileChoice?: unknown } | undefined)?.fromFileChoice
      );
      const add = await read1(
        stepRecord.journeysRun,
        join("j2", "report.json"),
        (json) => (json.x1 as { fromFileChoice?: unknown } | undefined)?.fromFileChoice
      );
      if (first === null || add === null)
        return [
          missingLine(
            kpi.id,
            kpi.profile,
            step.id,
            `gestures not read (J1 ${String(first)}, J2 ${String(add)})`
          )
        ];
      return [
        measuredLine(kpi.id, kpi.profile, step.id, Math.max(first, add), { j1: first, j2: add })
      ];
    }
    case "playwright": {
      if (read.kpi === undefined) return [];
      const kpi = step.kpis.find((candidate) => candidate.id === read.kpi);
      if (kpi === undefined) return [];
      const report = stepRecord.unitReports[step.id];
      return [
        report?.readable
          ? measuredLine(kpi.id, kpi.profile, step.id, report.passed ? 1 : 0, {})
          : missingLine(
              kpi.id,
              kpi.profile,
              step.id,
              `no playwright report (${report?.detail ?? "not read"})`
            )
      ];
    }
    case "jidle": {
      const kpi = step.kpis.find((candidate) => candidate.id === "jidle.uncaused");
      if (kpi === undefined || stepRecord.journeysRun === null) return [];
      try {
        const json = (await readJson(
          join(journeysEvidence(paths.worktree, stepRecord.journeysRun), "j-idle", "report.json")
        )) as {
          reports?: { uncaused?: unknown[] }[];
        };
        if (!Array.isArray(json.reports) || json.reports.length === 0)
          return [missingLine(kpi.id, kpi.profile, step.id, "J-idle's report has no destination")];
        const total = json.reports.reduce(
          (sum, report) => sum + (Array.isArray(report.uncaused) ? report.uncaused.length : 0),
          0
        );
        return [
          measuredLine(kpi.id, kpi.profile, step.id, total, { destinations: json.reports.length })
        ];
      } catch (error) {
        return [
          missingLine(
            kpi.id,
            kpi.profile,
            step.id,
            `no J-idle report: ${(error as Error).message.slice(0, 120)}`
          )
        ];
      }
    }
    default:
      return null;
  }
}

/** The real KPI reads: the runner's own, then `scripts/kpi`'s readers (files and read-only sidecars). */
export function realReadKpis(worktree: string): RunPorts["readKpis"] {
  return async (read, context) => {
    const own = await runnerLines(read, context);
    if (own !== null) return own;
    const { step, notBefore } = context;
    const identity = (profile: string) => ({ step: step.id, profile, notBefore });
    switch (read.reader) {
      case "ratchet":
        return readRatchetLines(
          {
            output: join(context.paths.record, "steps", step.id, "stdout.log"),
            exitCode: join(stepDir(context.paths, step.id), "exit-code")
          },
          step.id
        );
      case "replay": {
        const options = {
          step: step.id,
          dir: context.expand(String(read.dir)),
          notBefore,
          configHash: configHash(defaultTopicTreeConfig)
        };
        const loaded = await loadWeeklyReports(options);
        const kinds = (read.lines as string[] | undefined) ?? ["shape"];
        return [
          ...(kinds.includes("shape") ? replayShapeLines(loaded, options) : []),
          ...(kinds.includes("undo") ? undoReplayLines(loaded, options) : []),
          ...(kinds.includes("renameDrift") ? renameDriftLines(loaded, options) : [])
        ];
      }
      case "matching":
        return readMatchingLines(context.expand(String(read.file)), identity(String(read.profile)));
      case "tpg":
        return readTpgLines(context.expand(String(read.file)), identity(String(read.profile)));
      case "omni": {
        const dir = context.expand(String(read.dir));
        const files = (await readdir(dir)).filter((name) => name.endsWith(".json")).sort();
        if (files.length === 0) throw new Error(`no omni bench JSON in ${dir}`);
        return readOmniLines(join(dir, files.at(-1) as string), identity(String(read.profile)));
      }
      case "cmdk":
        if (context.stepRecord.journeysRun === null) throw new Error("cmdk: no journeys run");
        return readCmdkLines(
          join(journeysEvidence(worktree, context.stepRecord.journeysRun), "cmdk-latency"),
          identity(String(read.profile))
        );
      case "soak-style":
        return readSoakStyleLines(context.expand(String(read.file)), {
          step: step.id,
          run: context.expand(String(read.run)),
          profile: String(read.profile),
          notBefore,
          shapeGating: context.plan.soakStyleShapeGating === true
        });
      case "tree-db": {
        const base = step.clones?.[String(read.clone)] as string;
        const clone = clonePath(context.plan, context.paths, String(read.clone), base);
        const server = await startProfileServer(clone, {
          repoRoot: worktree,
          allowIncomplete: true
        });
        const client = new pg.Client({
          connectionString: server.connectionString,
          options: "-c default_transaction_read_only=on -c statement_timeout=120000"
        });
        try {
          await client.connect();
          const report = await collectKpi(client, {
            asOf: null,
            stuckMinutes: 60,
            label: String(read.profile),
            connection: {
              host: "127.0.0.1",
              port: null,
              name: server.database,
              provenance: "scratch" as never
            },
            kpis: {
              step: step.id,
              profile: String(read.profile),
              ...(read.inboxCount === true ? { inboxCount: true } : {}),
              ...(read.stuckJobs === true ? { stuckJobs: true } : {})
            }
          });
          return report.kpis;
        } finally {
          await client.end().catch(() => undefined);
          await server.stop();
        }
      }
      default:
        throw new Error(`no reader ${read.reader}`);
    }
  };
}

// ---------------------------------------------------------------------------------------------
// The record and the line.

export interface BuiltRecord {
  record: Record<string, unknown>;
}

function refusedRecord(
  state: RunState,
  refusal: Refusal,
  observedAtStart: Observation | null
): Record<string, unknown> {
  const end = state.ports.wall();
  return {
    schema: "memora-nightly/v1",
    runId: state.runId,
    kind: state.options.kind,
    localDate: localDate(state.startMs),
    commit: state.options.commit,
    zone: zoneOf(new Date(state.startMs)),
    times: { startAt: iso(state.startMs), endAt: iso(end), hardEndAt: iso(state.hardEndMs) },
    host: { start: iso(state.startMs), end: iso(end) },
    hostEvents: [],
    stalls: [],
    refused: { condition: refusal.condition, detail: refusal.detail },
    observed: {
      commit: state.options.headAtLoad,
      atStart: observedAtStart ?? {},
      afterTally: null
    },
    steps: [],
    kpis: [],
    tally: {
      misses: 0,
      liveLocalMisses: 0,
      liveRemoteTokens: 0,
      realRemoteRows: 0,
      dollars: 0,
      unmeasured: [],
      byStep: {}
    },
    recovered: false,
    rule: null,
    verdict: null,
    reasons: []
  };
}

/** `run.md`: the record in a table (English). */
export function renderRunMarkdown(record: Record<string, unknown>): string {
  const steps = (record.steps as StepRecord[] | undefined) ?? [];
  const tally =
    (record.tally as {
      byStep?: Record<string, Record<string, number>>;
      unmeasured?: { step: string; reason: string }[];
    }) ?? {};
  const rows = steps.map((step) => {
    const counts = tally.byStep?.[step.id];
    const unmeasured = tally.unmeasured?.find((entry) => entry.step === step.id);
    const units = step.units
      .map((unit) => `${unit.id} ${unit.state}${unit.outcome ? ` ${unit.outcome}` : ""}`)
      .join("; ");
    const tallyText = unmeasured
      ? `unmeasured: ${unmeasured.reason}`
      : counts
        ? `misses ${counts.misses}, rows ${counts.realRemoteRows}, $${counts.dollars}`
        : "-";
    return `| ${step.id} | ${step.started ? "yes" : "no"} | ${step.startedAt ?? "-"} | ${step.endedAt ?? "-"} | ${units} | ${tallyText} |`;
  });
  const kpis = ((record.kpis as KpiLine[] | undefined) ?? []).map(
    (line) =>
      `| ${line.id} | ${line.profile ?? "-"} | ${line.step} | ${line.value ?? "missing"} | ${line.bar} | ${line.gating ? "yes" : "no"} | ${line.within ?? line.reason ?? "-"} |`
  );
  const refused = record.refused as { condition: string; detail: string } | null;
  return [
    `# Nightly run ${String(record.runId)} (${String(record.kind)})`,
    "",
    `Commit \`${String(record.commit)}\`, local date ${String(record.localDate)} (${String(record.zone)}).`,
    `Verdict **${String(record.verdict)}** (rule ${String(record.rule)}).`,
    "",
    ...((record.reasons as string[]) ?? []).map((reason) => `- ${reason}`),
    ...(refused ? ["", `Refused: ${refused.condition}: ${refused.detail}`] : []),
    "",
    "| Step | Started | Start | End | Units | Tally |",
    "| --- | --- | --- | --- | --- | --- |",
    ...rows,
    "",
    "| KPI | Profile | Step | Value | Bar | Gating | Within / reason |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...kpis,
    ""
  ].join("\n");
}

/** Computes the verdict from the record (the line is what `recomputeRecord` gives, S9), writes it and its line. */
async function finish(state: RunState, record: Record<string, unknown>): Promise<RunLogLine> {
  const result = recomputeRecord(record);
  const units = new Map(result.units.map((unit) => [unit.id, unit]));
  for (const step of (record.steps as StepRecord[]) ?? [])
    for (const unit of step.units) {
      const judged = units.get(unit.id);
      if (judged !== undefined) unit.outcome = judged.outcome;
    }
  record.verdict = result.verdict;
  record.rule = result.rule;
  record.reasons = result.reasons;
  const recordSha256 = await writeJsonByRename(join(state.paths.record, recordName), record);
  await writeFile(join(state.paths.record, "run.md"), renderRunMarkdown(record));
  const line: RunLogLine = {
    id: state.runId,
    kind: state.options.kind,
    commit: state.options.commit,
    startedAt: iso(state.startMs),
    endedAt: String((record.times as { endAt: string }).endAt),
    verdict: result.verdict,
    rule: result.rule,
    reasons: result.reasons,
    recovered: false,
    record: `${state.runId}/${recordName}`,
    recordSha256
  };
  appendRunLine(join(state.options.logDir, runLogName), line, liveness(state.ports));
  return line;
}

const liveness = (ports: RunPorts): LogLockLiveness => ({
  isAlive: ports.host.isAlive,
  rows: ports.host.processes(),
  bootTimeMs: ports.host.bootTimeMs(),
  now: ports.wall
});

async function refuse(
  state: RunState,
  refusal: Refusal,
  observed: Observation | null
): Promise<RunLogLine> {
  state.ports.log(`refused ${refusal.condition}: ${refusal.detail}`);
  return finish(state, refusedRecord(state, refusal, observed));
}

/**
 * One run, from its start refusals to its log line (the ports carry every machine effect). Throws
 * only on a runner defect (then the folder has no line and `recover` reads it red, 3.4).
 */
export async function runOne(options: RunOptions, ports: RunPorts): Promise<RunResult> {
  const startMs = ports.wall();
  const logPath = join(options.logDir, runLogName);
  await mkdir(options.logDir, { recursive: true });
  const before = startRefusals({ logDir: options.logDir, ownRunId: "", liveness: liveness(ports) });
  const logLock = before.find((refusal) => refusal.condition === "log-lock");
  if (logLock !== undefined) throw new StartRefused("log-lock", logLock.detail);

  // The run's id and folder, claimed under the run-log lock (two launches a second apart: the
  // second sees the first's folder with a live pid and refuses live-run).
  const claimed = await withLogLockAsync(
    logPath,
    async () => {
      const runs = runWindowsFromLog(readRunLog(logPath), loadRunFolders(options.logDir), {
        liveness: liveness(ports)
      });
      const runId = nextRunId(options.kind, options.logDir);
      const paths = runPaths(options.worktree, options.logDir, runId);
      mkdirSync(paths.record, { recursive: false });
      const progress: Progress = {
        schema: "memora-nightly-progress/v1",
        runId,
        kind: options.kind,
        commit: options.commit,
        pid: options.pid,
        startedAt: iso(startMs),
        heartbeatAt: iso(startMs),
        build: "not-started",
        locked: false,
        steps: []
      };
      await writeProgress(paths.record, progress);
      const refusals: Refusal[] = [
        ...runs.liveRuns.map((run) => ({
          condition: "live-run" as const,
          detail: `run ${run.runId} is still running (pid ${run.pid}, started ${run.startedAt})`
        })),
        ...runs.deadRuns.map((run) => ({
          condition: "unrecovered-run" as const,
          detail: `run ${run.runId} has no log line and no live runner: run \`npx tsx scripts/nightly/run.ts recover ${run.runId}\` first`
        }))
      ];
      return { runId, paths, progress, refusals };
    },
    liveness(ports)
  );
  const plan = options.plan;
  const hardEndMs =
    options.kind === "f7"
      ? Math.min(startMs + plan.hardEndHours * 3_600_000, nextLocalTime(startMs, plan.f7HardEnd))
      : startMs + plan.hardEndHours * 3_600_000;
  const state: RunState = {
    options,
    ports,
    runId: claimed.runId,
    paths: claimed.paths,
    progress: claimed.progress,
    startMs,
    hardEndMs,
    hostEvents: [],
    heartbeatSleeps: [],
    sightedConflicts: new Set(),
    onBattery: false,
    f7Stopped: false,
    hardEnded: false,
    lockLine: null,
    lockAtMs: null,
    lastProgressWrite: startMs,
    sleepDetector: createSleepDetector({ wall: ports.wall, monotonic: ports.monotonic }),
    repositoryRoots: []
  };
  readLines.set(state.runId, []);
  const first = firstRefusal(claimed.refusals);
  if (first !== null)
    return { runId: state.runId, line: await refuse(state, first, null), notLogged: null };

  // C7 and C8 at the start.
  if (options.headAtLoad !== options.commit)
    return {
      runId: state.runId,
      line: await refuse(
        state,
        {
          condition: "C7",
          detail: `the runner worktree's HEAD at load is ${options.headAtLoad}, not --commit ${options.commit}: check it out first (duty 2: git checkout --detach ${options.commit})`
        },
        null
      ),
      notLogged: null
    };
  let start: { observation: Observation; problems: string[] };
  try {
    start = await ports.observe();
  } catch (error) {
    return {
      runId: state.runId,
      line: await refuse(
        state,
        { condition: "C8", detail: `the provisioning cannot be read: ${(error as Error).message}` },
        null
      ),
      notLogged: null
    };
  }
  if (start.observation.head !== options.commit || start.observation.statusPorcelain !== "")
    return {
      runId: state.runId,
      line: await refuse(
        state,
        {
          condition: "C7",
          detail:
            start.observation.head !== options.commit
              ? `HEAD is ${start.observation.head}, not ${options.commit}`
              : `the runner worktree is not clean (git status --porcelain --untracked-files=all): ${start.observation.statusPorcelain.slice(0, 200)}`
        },
        start.observation
      ),
      notLogged: null
    };
  const c8 = [
    ...start.problems,
    ...(start.observation.newerFiles.length > 0
      ? [
          `files newer than the provisioning: ${start.observation.newerFiles.slice(0, 5).join(", ")}`
        ]
      : [])
  ];
  if (c8.length > 0)
    return {
      runId: state.runId,
      line: await refuse(
        state,
        { condition: "C8", detail: `${c8.join("; ")} (re-provision: duty 1)` },
        start.observation
      ),
      notLogged: null
    };

  // The build (C5: a failure is red), then C6.
  state.progress = { ...state.progress, build: "started" };
  await writeProgress(state.paths.record, state.progress);
  for (const [index, command] of plan.build.entries()) {
    const logs = join(state.paths.record, "build");
    await mkdir(logs, { recursive: true });
    const env = {
      PATH: `${options.nodeBinDir}:/usr/bin:/bin:/usr/sbin:/sbin`,
      HOME: options.home,
      LANG: "en_US.UTF-8"
    };
    const spawned = ports.spawn({
      stepId: `build-${index}`,
      command: command.command,
      argv: command.argv,
      env,
      cwd: options.worktree,
      stdout: join(logs, `${index}.out.log`),
      stderr: join(logs, `${index}.err.log`)
    });
    let exit: { code: number | null; signal: string | null } | null = null;
    void spawned.exited.then((value) => {
      exit = value;
    });
    const started = ports.monotonic();
    while (exit === null && ports.monotonic() - started < command.timeoutMinutes * 60_000) {
      await Promise.race([spawned.exited, ports.sleep(heartbeatMs)]);
      if (exit === null) await heartbeat(state);
    }
    if (exit === null) ports.signalGroup(spawned.pid, "SIGKILL");
    const final = exit as { code: number | null; signal: string | null } | null;
    if (final === null || final.code !== 0) {
      state.progress = { ...state.progress, build: "done" };
      await writeProgress(state.paths.record, state.progress);
      return {
        runId: state.runId,
        line: await refuse(
          state,
          {
            condition: "C5",
            detail: `the build failed: ${command.command} ${command.argv.join(" ")} ${final === null ? "timed out" : `exited ${String(final.code)}${final.signal ? ` (${final.signal})` : ""}`}; read ${join(logs, `${index}.err.log`)}`
          },
          start.observation
        ),
        notLogged: null
      };
    }
  }
  state.progress = { ...state.progress, build: "done" };
  await writeProgress(state.paths.record, state.progress);
  const builtHead = ports.gitHead(options.worktree);
  if (builtHead !== options.commit)
    return {
      runId: state.runId,
      line: await refuse(
        state,
        {
          condition: "C6",
          detail: `the worktree moved to ${builtHead} during the build of ${options.commit}`
        },
        start.observation
      ),
      notLogged: null
    };

  // The lock instant: the delegated hold (C1's holder), C1's processes, then C2-C4.
  let hold: Awaited<ReturnType<typeof acquireDelegatedHold>>;
  try {
    hold = await acquireDelegatedHold({
      lockPath: options.lockPath,
      runId: state.runId,
      pid: options.pid,
      runFolder: state.paths.record,
      rows: () => ports.host.processes(),
      isAlive: ports.host.isAlive,
      bootTimeMs: ports.host.bootTimeMs(),
      loggedRuns: new Set(readRunLog(logPath).lines.map((line) => line.id))
    });
  } catch (error) {
    if (error instanceof LockRefusal)
      return {
        runId: state.runId,
        line: await refuse(
          state,
          { condition: "C1-holder", detail: error.message },
          start.observation
        ),
        notLogged: null
      };
    throw error;
  }
  state.lockLine = hold.line;
  state.lockAtMs = ports.wall();
  const lockAt = state.lockAtMs;
  state.repositoryRoots = ports.host.repositoryRoots(options.worktree);
  const rows = ports.host.processes();
  const windows = runWindowsFromLog(readRunLog(logPath), loadRunFolders(options.logDir), {
    ownRunId: state.runId,
    liveness: liveness(ports)
  }).windows;
  const power = ports.host.power();
  const startReadings = {
    load1: ports.host.load1(),
    freeDiskGiB: ports.host.freeDiskGiB(options.worktree),
    power: power.source
  };
  const lockRefusals = [
    ...c1Refusals(
      c1Processes({
        rows,
        runnerPid: options.pid,
        runnerWorktree: options.worktree,
        repositoryRoots: state.repositoryRoots,
        runWindows: windows
      })
    ),
    ...checkStartConditions(startReadings, {
      startLoadThreshold: plan.startLoadThreshold,
      minFreeDiskGiB: plan.minFreeDiskGiB
    })
  ];
  const lockRefusal = firstRefusal(lockRefusals);
  if (lockRefusal !== null) {
    const line = await refuse(state, lockRefusal, start.observation);
    await hold.release();
    return { runId: state.runId, line, notLogged: null };
  }
  state.progress = { ...state.progress, locked: true };
  await writeProgress(state.paths.record, state.progress);
  const caffeinate = ports.caffeinate(options.pid);

  try {
    // The steps, in order.
    const steps = new Map<string, StepRecord>(plan.steps.map((step) => [step.id, emptyStep(step)]));
    const lastGating = plan.steps.map((step) => step.gating).lastIndexOf(true);
    const kpiLines: KpiLine[] = [];
    let firstStepAt: number | null = null;
    const readPhase = async (filter: (step: RunPlanStep) => boolean) => {
      for (const step of plan.steps)
        if (filter(step) && step.kind === "process" && steps.get(step.id)?.started)
          kpiLines.push(...(await readStep(state, step, steps.get(step.id) as StepRecord, steps)));
    };
    for (const [index, step] of plan.steps.entries()) {
      if (ports.wall() >= state.hardEndMs && !state.hardEnded) {
        state.hardEnded = true;
        state.hostEvents.push({
          kind: "hard-end",
          atMs: ports.wall(),
          evidence: `the hard end ${iso(state.hardEndMs)}`
        });
      }
      if (state.hardEnded || state.f7Stopped) break;
      state.progress = { ...state.progress, steps: [...state.progress.steps, step.id] };
      await writeProgress(state.paths.record, state.progress);
      firstStepAt ??= ports.wall();
      ports.log(`step ${step.id} starts`);
      await runStep(state, step, steps.get(step.id) as StepRecord, steps);
      if (step.kind === "read")
        kpiLines.push(
          ...(readLines.get(state.runId) ?? []).filter((line) => line.step === step.id)
        );
      if (index === lastGating) await readPhase((candidate) => candidate.gating);
    }
    if (
      plan.steps.findIndex((step) => !steps.get(step.id)?.started) <= lastGating &&
      plan.steps.some((step) => !steps.get(step.id)?.started)
    )
      await readPhase((candidate) => candidate.gating);
    await readPhase((candidate) => !candidate.gating);

    // The tally of every started step, with its fatal jobs and the failures it owns.
    const byStep: Record<string, Record<string, number>> = {};
    const unmeasured: { step: string; reason: string }[] = [];
    const tallies: Record<string, StepTallyResult> = {};
    for (const step of plan.steps) {
      const record = steps.get(step.id) as StepRecord;
      if (!record.started) continue;
      const copies = (step.cassettes ?? []).map((name) => ({
        name,
        dir: join(state.paths.run, "cassettes", name)
      }));
      const journeys =
        step.journeys && record.journeysRun !== null
          ? {
              copy: join(
                options.worktree,
                ".cache",
                "f6",
                "scratch",
                "journeys",
                record.journeysRun,
                "cassettes",
                step.journeys.cassette
              ),
              folder: join(
                options.worktree,
                ".cache",
                "f6",
                "scratch",
                "journeys",
                record.journeysRun
              )
            }
          : null;
      const result = await collectStepTally(
        {
          step: step.id,
          cassetteCopies: [
            ...copies,
            ...(journeys ? [{ name: step.journeys?.cassette as string, dir: journeys.copy }] : [])
          ],
          journeysRunFolders: journeys ? [journeys.folder] : [],
          reportMisses: null,
          reportLiveLocalMisses: null,
          dataFolders: record.dataFolders,
          since: new Date(Date.parse(record.startedAt as string)),
          fatalJobs: (step.fatalJobs as string[]) ?? []
        },
        ports.tally
      );
      tallies[step.id] = result;
      if (result.tally.measured) {
        byStep[step.id] = {
          misses: result.tally.misses,
          liveLocalMisses: result.tally.liveLocalMisses,
          liveRemoteTokens: result.tally.liveRemoteTokens,
          realRemoteRows: result.tally.realRemoteRows,
          dollars: result.tally.dollars
        };
      } else unmeasured.push({ step: step.id, reason: result.tally.reason });
      const last = record.units.at(-1);
      for (const unit of record.units)
        if (unit.state !== "not-started")
          unit.fatalJobs = unit === last ? result.fatalJobs : result.fatalJobs === null ? null : 0;
      if (last !== undefined && last.state !== "not-started")
        last.failures.push(...result.failures.map((reason) => ({ reason })));
      for (const unit of record.units)
        if (unit.state === "interrupted" && unit.failures.length > 0)
          unit.firstFailureAt = unit.endedAt;
    }

    // C7 and C8 again after the tally (within the run).
    let after: Observation | null = null;
    try {
      after = (await ports.observe()).observation;
    } catch (error) {
      ports.log(`C7/C8 after the tally could not be read: ${(error as Error).message}`);
    }
    const endMs = ports.wall();
    const pmset = (() => {
      try {
        return sleepEventsFromPmset(ports.host.pmsetLog(), startMs, endMs);
      } catch {
        return [];
      }
    })();
    const sleeps = mergeSleepEvents(state.heartbeatSleeps, pmset);
    const hostEvents = [
      ...state.hostEvents,
      ...sleeps.map(({ kind, atMs, evidence }) => ({ kind, atMs, evidence }))
    ].sort((a, b) => a.atMs - b.atMs);
    const totals = {
      misses: 0,
      liveLocalMisses: 0,
      liveRemoteTokens: 0,
      realRemoteRows: 0,
      dollars: 0
    };
    for (const counts of Object.values(byStep))
      for (const field of Object.keys(totals) as (keyof typeof totals)[])
        totals[field] += counts[field] ?? 0;
    const provisioning = ports.provisioning();
    const record: Record<string, unknown> = {
      schema: "memora-nightly/v1",
      runId: state.runId,
      kind: options.kind,
      localDate: localDate(startMs),
      commit: options.commit,
      zone: zoneOf(new Date(startMs)),
      times: {
        startAt: iso(startMs),
        lockAt: iso(lockAt),
        firstStepAt: firstStepAt === null ? null : iso(firstStepAt),
        registeredEndAt:
          plan.registeredLengthMinutes === null
            ? null
            : iso(startMs + plan.registeredLengthMinutes * 60_000),
        hardEndAt: iso(state.hardEndMs),
        endAt: iso(endMs)
      },
      host: {
        start: iso(startMs),
        end: iso(endMs),
        loadAvgAtStart: startReadings.load1,
        freeDiskGiB: Number(startReadings.freeDiskGiB.toFixed(1)),
        onAc: startReadings.power === "ac",
        macosBuild: provisioning.macosBuild,
        node: provisioning.node,
        slots: {
          localModel: hold.line,
          delegatedTo: plan.steps.filter((step) => step.journeys).map((step) => step.id)
        }
      },
      hostEvents: hostEvents.map((event) => ({
        kind: event.kind,
        at: iso(event.atMs),
        evidence: event.evidence
      })),
      stalls: [],
      refused: null,
      observed: { commit: options.headAtLoad, atStart: start.observation, afterTally: after },
      provisioned: {
        node_modules: provisioning.digests.node_modules ?? null,
        mlxHelper: {
          sha256: provisioning.helper.sha256,
          sources: provisioning.helper.sourcesSha256,
          metallib: provisioning.helper.metallibSha256
        },
        sidecar: provisioning.sidecar,
        provisionedAt: provisioning.provisionedAt
      },
      bases: Object.fromEntries(
        Object.entries(provisioning.bases).map(([name, base]) => [
          name,
          { preparedAt: base.preparedAt, digest: base.digest, ranker: base.ranker }
        ])
      ),
      cassettes: provisioning.cassettes,
      plan,
      steps: plan.steps.map((step) => steps.get(step.id)),
      kpis: kpiLines,
      tally: { ...totals, unmeasured, byStep },
      tallyReads: Object.fromEntries(
        Object.entries(tallies).map(([id, result]) => [id, result.reads])
      ),
      recovered: false,
      rule: null,
      verdict: null,
      reasons: []
    };
    const line = await finish(state, record);
    return { runId: state.runId, line, notLogged: null };
  } finally {
    // The line is written (or the runner died): the lock line goes, then caffeinate.
    await hold.release();
    caffeinate.stop();
  }
}

// ---------------------------------------------------------------------------------------------
// --runs, --at, --nightly.

/** Waits until the wall clock reaches `atMs`, polling each minute (the Mac may sleep meanwhile). */
export async function waitUntil(
  atMs: number,
  ports: Pick<RunPorts, "wall" | "sleep">
): Promise<void> {
  while (ports.wall() < atMs) await ports.sleep(Math.min(60_000, atMs - ports.wall()));
}

/** `--runs n`: the second run after the first's line, never after a red (exit-runs.md 6). */
export async function runSeries(
  count: number,
  one: () => Promise<RunResult>
): Promise<RunResult[]> {
  const results: RunResult[] = [];
  for (let index = 0; index < count; index += 1) {
    const result = await one();
    results.push(result);
    if (result.line?.verdict === "red") break;
    if (result.line === null) break;
  }
  return results;
}

export const nightlySkipMs = 30 * 60_000;

/**
 * `--nightly` (exit-runs.md 9): each night waits for `--at` reading the wall clock each minute; a
 * night first woken after `--at` + 30 min is skipped (a line in `skipped.txt`, no run); every run is
 * on the same commit. `nights` bounds the loop (tests; the real loop passes Infinity).
 */
export async function nightlyLoop(
  at: string,
  ports: Pick<RunPorts, "wall" | "sleep" | "log">,
  one: () => Promise<RunResult>,
  skippedPath: string,
  nights = Number.POSITIVE_INFINITY
): Promise<{ ran: number; skipped: number }> {
  let ran = 0;
  let skipped = 0;
  let target = nextLocalTime(ports.wall(), at);
  for (let night = 0; night < nights; night += 1) {
    while (ports.wall() < target) await ports.sleep(Math.min(60_000, target - ports.wall()));
    const woke = ports.wall();
    if (woke > target + nightlySkipMs) {
      skipped += 1;
      await appendFile(
        skippedPath,
        `${iso(target)} skipped: first woken at ${iso(woke)}, after --at + 30 min\n`
      );
      ports.log(`skipped the night of ${iso(target)}`);
    } else {
      await one();
      ran += 1;
    }
    target = nextLocalTime(Math.max(ports.wall(), target + 60_000), at);
  }
  return { ran, skipped };
}

// ---------------------------------------------------------------------------------------------
// The real ports.

export function realRunPorts(worktree: string): RunPorts {
  const host = realHostReaders();
  const observePorts = realObservePorts();
  let plan: RunPlan | null = null;
  const loadPlan = () =>
    (plan ??= readRunPlan(
      JSON.parse(readFileSync(join(worktree, "scripts", "nightly", "plan.json"), "utf8"))
    ));
  const binDir = join(
    worktree,
    "vendor",
    "sidecars",
    "postgres",
    `${process.platform}-${process.arch}`,
    "postgresql-18.4",
    "bin"
  );
  return {
    wall: () => Date.now(),
    monotonic: () => performance.now(),
    sleep: (ms) => new Promise((resolvePromise) => setTimeout(resolvePromise, ms)),
    host: {
      processes: host.processes,
      isAlive: host.isAlive,
      bootTimeMs: host.bootTimeMs,
      load1: host.load1,
      freeDiskGiB: host.freeDiskGiB,
      power: host.power,
      pmsetLog: host.pmsetLog,
      repositoryRoots: host.repositoryRoots
    },
    gitHead: observePorts.gitHead,
    gitStatus: observePorts.gitStatus,
    spawn: (spec) => {
      const out = openSync(spec.stdout, "a");
      const err = openSync(spec.stderr, "a");
      const child = spawn(spec.command, [...spec.argv], {
        cwd: spec.cwd,
        env: spec.env,
        detached: true,
        stdio: ["ignore", out, err]
      });
      closeSync(out);
      closeSync(err);
      return {
        pid: child.pid ?? -1,
        exited: new Promise((resolvePromise) => {
          child.once("error", () => resolvePromise({ code: 127, signal: null }));
          child.once("exit", (code, signal) => resolvePromise({ code, signal }));
        })
      };
    },
    signalGroup: (pgid, signal) => {
      try {
        process.kill(-pgid, signal);
      } catch {
        /* the group is gone */
      }
    },
    signal: (pid, signal) => {
      try {
        process.kill(pid, signal);
      } catch {
        /* gone */
      }
    },
    pgStopImmediate: async (dataDir) =>
      execFileSync(join(binDir, "pg_ctl"), ["stop", "-m", "immediate", "-D", dataDir], {
        encoding: "utf8"
      }).trim(),
    clone: async (from, to) => {
      execFileSync("cp", ["-cR", from, to]);
    },
    observe: async () =>
      observe(worktree, readProvisioningRecord(worktree), loadPlan(), observePorts),
    provisioning: () => readProvisioningRecord(worktree),
    readKpis: realReadKpis(worktree),
    startSidecar: async (clone, connectionFile) => {
      const server = await startProfileServer(clone, { repoRoot: worktree, allowIncomplete: true });
      const url = new URL(server.connectionString);
      await writeFile(
        connectionFile,
        `${JSON.stringify({ host: url.hostname, port: Number(url.port), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), database: server.database })}\n`,
        { mode: 0o600 }
      );
      return { stop: () => server.stop() };
    },
    tally: realTallyPorts(worktree),
    caffeinate: (pid) => {
      const child = spawn("caffeinate", ["-i", "-s", "-w", String(pid)], {
        stdio: "ignore",
        detached: false
      });
      return {
        stop: () => {
          try {
            child.kill("SIGTERM");
          } catch {
            /* gone */
          }
        }
      };
    },
    log: (message) => console.error(`${new Date().toISOString()} [nightly] ${message}`)
  };
}

// ---------------------------------------------------------------------------------------------
// The command line.

const worktreeOfThisFile = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
/** C7: the worktree's HEAD read when the module loads, before anything else. */
export const headAtLoad = (() => {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: worktreeOfThisFile,
      encoding: "utf8"
    }).trim();
  } catch {
    return "unreadable";
  }
})();

export const usage = `Usage:
  npx tsx scripts/nightly/run.ts --kind <informational|exit|f7> --commit <sha> [--runs <n>] [--at <hh:mm>] [--nightly] [--log-dir <dir>]
  npx tsx scripts/nightly/run.ts recover <run-id> [--assume-foreign <pid> ...] [--log-dir <dir>]
  npx tsx scripts/nightly/run.ts gate-x --commit <sha> [--log-dir <dir>]`;

async function cliRecover(args: string[], logDir: string): Promise<number> {
  const runId = args[0];
  if (runId === undefined || !runIdPattern.test(runId))
    throw new Error(`recover needs a run id\n${usage}`);
  const foreignIndex = args.indexOf("--assume-foreign");
  const assumeForeign =
    foreignIndex < 0
      ? []
      : args
          .slice(foreignIndex + 1)
          .filter((arg) => /^\d+$/u.test(arg))
          .map(Number);
  const host = realHostReaders();
  const result = await recover({
    runId,
    logDir,
    lockPath: defaultLockPath(worktreeOfThisFile),
    runnerWorktree: worktreeOfThisFile,
    processes: {
      rows: host.processes,
      isAlive: host.isAlive,
      signal: (pid, signal) => process.kill(pid, signal),
      sleep: (ms) => new Promise((resolvePromise) => setTimeout(resolvePromise, ms))
    },
    bootTimeMs: host.bootTimeMs(),
    selfPid: process.pid,
    now: () => Date.now(),
    assumeForeign
  });
  console.info(
    `${result.line.id}: ${result.line.verdict} (rule ${result.line.rule}) ${result.line.reasons.join("; ")}`
  );
  for (const killed of result.killed) console.info(`  ${killed}`);
  return 0;
}

async function cliGateX(commit: string, logDir: string): Promise<number> {
  const log = readRunLog(join(logDir, runLogName));
  const folders = loadRunFolders(logDir);
  const i01 = log.lines.find((line) => line.id === "I-01");
  if (i01 === undefined)
    throw new Error("gate X needs I-01's line (its commit's plan is the registered one)");
  const i01Plan = readPlan(
    JSON.parse(
      execFileSync("git", ["show", `${i01.commit}:scripts/nightly/plan.json`], {
        cwd: worktreeOfThisFile,
        encoding: "utf8"
      })
    ),
    "I-01 plan"
  );
  const result = gateX(log, folders, commit, registeredFromLog(i01Plan, log, folders));
  for (const [id, check] of Object.entries(result.checks))
    console.info(`(${id}) ${check.ok ? "ok  " : "FAIL"} ${check.reasons.join("; ")}`);
  console.info(result.passed ? "gate X: passed" : "gate X: not passed");
  return result.passed ? 0 : 1;
}

export async function main(argv: readonly string[]): Promise<number> {
  const [first, ...rest] = argv;
  if (first === "recover") {
    const at = rest.indexOf("--log-dir");
    const given = at >= 0 ? rest[at + 1] : undefined;
    const logDir = resolve(given ?? defaultLogDir(worktreeOfThisFile));
    return cliRecover(at >= 0 ? [...rest.slice(0, at), ...rest.slice(at + 2)] : rest, logDir);
  }
  const subcommand = first === "gate-x" ? first : null;
  const { values } = parseArgs({
    args: subcommand === null ? [...argv] : rest,
    options: {
      kind: { type: "string" },
      commit: { type: "string" },
      runs: { type: "string" },
      at: { type: "string" },
      nightly: { type: "boolean" },
      "log-dir": { type: "string" }
    },
    strict: true
  });
  const logDir = resolve(values["log-dir"] ?? defaultLogDir(worktreeOfThisFile));
  if (subcommand === "gate-x") {
    if (!/^[0-9a-f]{40}$/u.test(values.commit ?? ""))
      throw new Error(`gate-x needs --commit <full sha>\n${usage}`);
    return cliGateX(values.commit as string, logDir);
  }
  const kind = values.kind as RunKind;
  if (!["informational", "exit", "f7"].includes(kind))
    throw new Error(`--kind is informational, exit or f7\n${usage}`);
  const commit = values.commit ?? "";
  if (!/^[0-9a-f]{40}$/u.test(commit)) throw new Error(`--commit needs a full sha\n${usage}`);
  const runs = Number(values.runs ?? "1");
  if (!(Number.isInteger(runs) && runs >= 1)) throw new Error("--runs is a positive integer");
  if (values.at !== undefined && !/^\d{2}:\d{2}$/u.test(values.at))
    throw new Error("--at is hh:mm");
  if (values.nightly && values.at === undefined) throw new Error("--nightly needs --at");
  const plan = readRunPlan(
    JSON.parse(await readFile(join(worktreeOfThisFile, "scripts", "nightly", "plan.json"), "utf8"))
  );
  const ports = realRunPorts(worktreeOfThisFile);
  const options: RunOptions = {
    kind,
    commit,
    headAtLoad,
    worktree: worktreeOfThisFile,
    logDir,
    lockPath: defaultLockPath(worktreeOfThisFile),
    plan,
    pid: process.pid,
    nodeBinDir: dirname(process.execPath),
    home: homedir()
  };
  const one = async () => {
    const result = await runOne(options, ports);
    console.info(
      `${result.runId}: ${result.line?.verdict ?? "no line"} ${result.line ? `(rule ${result.line.rule}) ${result.line.reasons.slice(0, 3).join("; ")}` : (result.notLogged ?? "")}`
    );
    return result;
  };
  if (values.nightly) {
    await nightlyLoop(values.at as string, ports, one, join(logDir, "skipped.txt"));
    return 0;
  }
  if (values.at !== undefined) await waitUntil(nextLocalTime(ports.wall(), values.at), ports);
  const results = await runSeries(runs, one);
  return results.some((result) => result.line?.verdict === "red") ? 1 : 0;
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (error: unknown) => {
      if (error instanceof StartRefused) {
        console.error(`[nightly] not started (${error.condition}): ${error.message}`);
        process.exit(3);
      }
      console.error(
        `[nightly] ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`
      );
      process.exit(2);
    }
  );

export { stat };
