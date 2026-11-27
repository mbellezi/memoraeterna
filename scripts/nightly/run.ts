// The run process of the nightly runner (F6 D25, D26, D48, `exit-runs.md` 2, 3, 5, 6 and 9; T194b).
// One run builds one commit in the runner worktree (`memoraeterna-f6-nightly`), runs every step of
// that commit's `plan.json` in order on fresh APFS clones of the provisioned bases, replays the F6
// cassettes with misses failing, reads the KPI lines and the tally, and writes one record
// (`memora-nightly/v1`) and one line of the append-only run log. The verdict is T194a's
// (`verdict.ts`): this file only observes and records; it never decides a row itself.
//
//   npx tsx scripts/nightly/run.ts --kind <informational|exit|f7> --commit <sha> [--runs <n>]
//       [--at <hh:mm>] [--hard-end <hh:mm>] [--nightly] [--log-dir <dir>]
//   npx tsx scripts/nightly/run.ts recover <run-id> [--assume-foreign <pid>…] [--log-dir <dir>]
//   npx tsx scripts/nightly/run.ts gate-x --commit <sha> [--log-dir <dir>]
//
// Every module is imported statically, so the whole runner is loaded before its first step, and its
// worktree's HEAD is read at load: a HEAD other than `--commit` refuses (C7), so the code that
// judges a run is the commit's own. Each step runs in its own process group with an environment made
// from the plan alone (an empty base plus the step's `env` and `MEMORA_SLOT_HOLDER`), whatever this
// process inherited. Every refusal is a typed record with the reason a person can act on; the runner
// deletes nothing, and a run's scratch folder is its alone (an existing one refuses the start); a
// step is stopped by its process group, and what outlived it is listed, then stopped only when the
// step can be shown to have started it (`pg_ctl stop -m immediate` for a PostgreSQL in the run's
// folders, never a signal). The hard end (start + 9 h, at most 08:30, F7 08:00) bounds every phase.
import { execFile, execFileSync, spawn } from "node:child_process";
import {
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
  writeFileSync
} from "node:fs";
import { appendFile, mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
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
  readThroughServer,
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
  sleepLeadMs,
  zoneOf,
  type HostProcess,
  type HostReaders,
  type Refusal,
  type SleepEvent
} from "./host.ts";
import {
  acquireDelegatedHold,
  defaultLockPath,
  LockRefusal,
  stepEnvironment,
  type DelegatedHold,
  type HoldOptions
} from "./lock.ts";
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
  /** The wall-clock hard end of `informational` and `exit` runs (local hh:mm; the earlier of it and start + hardEndHours). */
  nightHardEnd: string;
  /** The wall-clock hard end of `f7` runs (local hh:mm). */
  f7HardEnd: string;
  /** The bound of one KPI read of a process step (a read step uses its own timeout). */
  readTimeoutMinutes: number;
  /** The bound of C7/C8's observation (the digests), at the start and after the tally. */
  observeTimeoutMinutes: number;
  /**
   * The budget after the hard end (minutes from its instant) for everything the runner still does:
   * the step's end, KPI reads, the tally, the observation, the record. Past it, a read is
   * unmeasured (`past the hard end's budget`) and the record and the line are written.
   */
  postHardEndMinutes: number;
  /**
   * The local hh:mm from which a run may start without `--hard-end`: a start between the kind's
   * wall-clock end and this time is refused (a working day's run).
   */
  nightStart: string;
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

/** A step id or clone alias: a plain folder name (no `/`, no `..`, not hidden). */
export const stepIdPattern = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/u;
/** The run folder's own entries: a clone alias never takes one (its target would exist). */
const reservedAliases = new Set(["tmp", "cassettes", "steps", "soak"]);

/** A local wall-clock time `hh:mm` (00:00-23:59). */
export function isLocalTime(value: unknown): value is string {
  return typeof value === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/u.test(value);
}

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
  for (const field of [
    "hardEndHours",
    "startLoadThreshold",
    "minFreeDiskGiB",
    "readTimeoutMinutes",
    "observeTimeoutMinutes",
    "postHardEndMinutes"
  ] as const)
    if (!(typeof raw[field] === "number" && raw[field] > 0))
      bad(`${field} must be a positive number`);
  for (const field of ["f7HardEnd", "nightHardEnd", "nightStart"] as const)
    if (!isLocalTime(raw[field])) bad(`${field} must be a local time hh:mm (00:00-23:59)`);
  if (raw.registeredLengthMinutes !== null && !(typeof raw.registeredLengthMinutes === "number"))
    bad("registeredLengthMinutes must be a number or null");
  if (!Array.isArray(raw.build) || raw.build.length === 0) bad("build must list its commands");
  if (raw.steps[0]?.kind !== "prepare") bad("the first step is prepare");
  const ids = new Set(raw.steps.map((step) => step.id));
  let seenReported = false;
  for (const step of raw.steps) {
    const where = `step ${step.id}`;
    // A step id names folders ({step}, the step's logs): no `/`, no `..`, nothing hidden.
    if (!stepIdPattern.test(step.id))
      bad(
        `${where}: a step id is lower-case letters, digits and inner dashes (${stepIdPattern.source})`
      );
    if (!["prepare", "process", "read"].includes(step.kind))
      bad(`${where}: kind ${String(step.kind)}`);
    // The fatal-job declaration (registered before I-01): ["any"], job types, or [] (none).
    const fatal = step.fatalJobs as unknown;
    if (
      !Array.isArray(fatal) ||
      fatal.some((type) => typeof type !== "string" || !/^[a-z][a-z0-9-]*$/u.test(type)) ||
      (fatal.includes("any") && fatal.length !== 1) ||
      new Set(fatal).size !== fatal.length
    )
      bad(`${where}: fatalJobs is ["any"], a list of job types, or []`);
    if (step.kind === "prepare" && (fatal as string[]).length > 0)
      bad(`${where}: a prepare step declares no fatal jobs`);
    for (const alias of Object.keys(step.clones ?? {}))
      if (reservedAliases.has(alias) || !stepIdPattern.test(alias))
        bad(`${where}: clone alias ${alias} is reserved or not a folder name`);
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
      // The Cmd-K report names the folder of the library it measured: the read's `profile` is
      // that clone's alias (the lines themselves are BASE-J's; the first real run read every
      // Cmd-K line missing because the plan said "base-j" here).
      const measured = /^\{clone:([^}]+)\}$/u.exec(step.env?.MEMORA_CMDK_PROFILE ?? "")?.[1];
      if (read.reader === "cmdk" && measured !== undefined && read.profile !== measured)
        bad(
          `${where}: the cmdk read names profile ${String(read.profile)}, the step measures {clone:${measured}}`
        );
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
  /**
   * `<worktree>/.cache/f6/tmp/<run-id>`: the steps' `TMPDIR`. Outside `run` only to be short:
   * `tsx` listens on a Unix socket under `TMPDIR` (`tsx-<uid>/<pid>.pipe`) and macOS bounds a
   * socket path at 103 bytes; under `run` the first real run's `tsx` steps died at `listen EINVAL`.
   */
  tmp: string;
  /** `<log dir>/<run-id>`: the record, progress, step logs. */
  record: string;
  logDir: string;
}

export function runPaths(worktree: string, logDir: string, runId: string): RunPaths {
  return {
    worktree,
    run: join(worktree, ".cache", "f6", "scratch", "nightly", runId),
    tmp: join(worktree, ".cache", "f6", "tmp", runId),
    record: join(logDir, runId),
    logDir
  };
}

/**
 * A step sidecar's connection file (`{connection}`, mode 0600): `connectionString` is what the
 * step's tool reads (`resolveEvaluationConnection` in `scripts/golden/matching-evaluation-db.ts`
 * accepts nothing else; the first real run's `s0-evaluate` refused a file without it), the parts
 * beside it are for a reader that wants them.
 */
export function connectionFileText(server: { connectionString: string; database: string }): string {
  const url = new URL(server.connectionString);
  return `${JSON.stringify({
    connectionString: server.connectionString,
    host: url.hostname,
    port: Number(url.port),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: server.database
  })}\n`;
}

/** The longest path of a Unix socket on macOS (`sun_path` is 104 bytes with its terminator). */
export const macSocketPathBytes = 103;

/**
 * Why a run's `TMPDIR` is too long for a tool's socket under it, or null: the longest one known
 * is `tsx`'s `tsx-<uid>/<pid>.pipe` (a uid and a pid of up to seven digits each are allowed for).
 */
export function tmpTooLong(tmp: string, maxBytes: number): string | null {
  const longest = join(tmp, "tsx-9999999", "9999999.pipe");
  const bytes = Buffer.byteLength(longest);
  return bytes <= maxBytes
    ? null
    : `the steps' TMPDIR ${tmp} leaves no room for a Unix socket under it (${bytes} bytes for ${longest}, the limit is ${maxBytes}): tsx could not listen and every tsx step would fail; use a runner worktree with a shorter path`;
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
 * folder first on PATH, HOME, TMPDIR the run's own short folder, LANG), the step's own variables expanded, and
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
    TMPDIR: context.paths.tmp,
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
    const fatal = (step.fatalJobs as readonly string[] | undefined) ?? [];
    const fatalCell =
      step.kind === "prepare" ? "-" : fatal.length === 0 ? "none" : fatal.join(", ");
    const kind = `${step.kind === "prepare" ? "prepare" : step.gating ? "gating" : "reported"}${step.timing ? ", timing" : ""}${step.exitCodeReported ? ", exit code reported" : ""}`;
    return `| ${step.id} | ${kind} | ${command} | ${cell(
      Object.keys(step.env ?? {}).join(", ")
    )} | ${step.timeoutMinutes} | ${fatalCell} | ${cell(cassettes.join(", "))} | ${cell(clones.join(", "))} | ${cell(kpis.join(", "))} |`;
  });
  return [
    "| Step | Kind | Command (argv) | Environment (an empty base plus) | Timeout (min) | Fatal jobs | Cassettes | Bases (clones) | KPI lines |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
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
  /**
   * `cp -cR <from> <to>` (APFS clone): a missing source fails; an existing `<to>` directory gets
   * the copy nested inside it (which the runner never asks for: an existing target is a defect).
   * The signal stops the copy (a prepare stopped at its timeout or the hard end).
   */
  clone(from: string, to: string, signal?: AbortSignal): Promise<void>;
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
  /** The lock instant's hold (`lock.ts`); absent, `acquireDelegatedHold` (a test wraps its release). */
  acquireHold?: (options: HoldOptions) => Promise<DelegatedHold>;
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
  /** Aborted when the runner stops waiting for the read (its timeout, the hard end, the budget): stop its server. */
  signal?: AbortSignal;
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
  stoppedBy: "timeout" | "hard-end" | "f7-electron" | "budget" | null;
  journeysRun: string | null;
  units: UnitRecord[];
  survivors: string[];
  killed: string[];
  artifacts: string[];
  dataFolders: string[];
  /**
   * The step's start on the file system's clock (the mtime of `{step}/.started`, written before
   * the step's process): a report or KPI file older than it is not this step's (M1).
   */
  fileClockStartMs: number | null;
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
  /**
   * The longest Unix socket path of the host (`macSocketPathBytes` on the real machine): a run
   * whose `TMPDIR` leaves no room for one is refused before any step. Unset: not checked.
   */
  socketPathBytes?: number;
  /** `--hard-end hh:mm`: replaces the kind's wall-clock end (08:30, F7 08:00); start + 9 h still bounds it. */
  hardEnd?: string | null;
}

/**
 * A defect of the runner itself (exit 2): the run folder keeps no line and `recover` reads it red.
 * Never a refusal: something the runner was built to rule out happened.
 */
export class RunnerDefect extends Error {
  public constructor(message: string) {
    super(message);
    this.name = "RunnerDefect";
  }
}

/** The run's hard end (M4): the earlier of start + `hardEndHours` and the kind's wall-clock end. */
export function hardEndOf(
  plan: RunPlan,
  kind: RunKind,
  startMs: number,
  override: string | null = null
): number {
  const wallEnd = override ?? (kind === "f7" ? plan.f7HardEnd : plan.nightHardEnd);
  if (!isLocalTime(wallEnd)) throw new PlanError(`the hard end ${wallEnd} is not hh:mm`);
  return Math.min(startMs + plan.hardEndHours * 3_600_000, nextLocalTime(startMs, wallEnd));
}

/**
 * A start past the kind's wall-clock end (round 3): without `--hard-end`, a start between that end
 * (08:30, F7 08:00) and the plan's `nightStart` (20:00) local is a working day's run and is refused
 * before its folder (exit 3); `hardEndOf` would give it start + 9 h. With `--hard-end` given, that
 * time is the wall-clock end (the 9 h cap still applies). Returns why, or null.
 */
export function pastWallEndRefusal(
  plan: RunPlan,
  kind: RunKind,
  startMs: number,
  override: string | null = null
): string | null {
  if (override !== null) return null;
  const wallEnd = kind === "f7" ? plan.f7HardEnd : plan.nightHardEnd;
  const minutes = (hhmm: string) => {
    const [hours, mins] = hhmm.split(":").map(Number) as [number, number];
    return hours * 60 + mins;
  };
  const date = new Date(startMs);
  const now = date.getHours() * 60 + date.getMinutes();
  const end = minutes(wallEnd);
  const night = minutes(plan.nightStart);
  const inside = end <= night ? now >= end && now < night : now >= end || now < night;
  if (!inside) return null;
  return `the start ${iso(startMs)} lies between the ${kind} run's wall-clock end ${wallEnd} and ${plan.nightStart} local: a working day's run is not started (give --hard-end hh:mm to run now with that end)`;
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
    public readonly condition: RefusalCondition | "past-wall-end",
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
    fileClockStartMs: null,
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
  /** The budget's awake clock (round 4): its last sample and the awake time after the hard end. */
  awake: { lastWall: number; lastMono: number; afterHardEndMs: number | null };
  budgetLogged: boolean;
  /**
   * What the runner asked to start and has not seen settle (round 5): a sidecar still starting, a
   * KPI or tally read (its server), a prepare clone. Every ending path ends each one before the
   * lock line and `caffeinate` go (`endInFlight`).
   */
  inFlight: Set<InFlight>;
  /** A signal to the runner (SIGTERM, SIGINT, SIGHUP): no new step or process starts. */
  signalled: string | null;
  /** The signal's end of the run (its step, its read in flight): the run's own path awaits it. */
  signalEnding: Promise<void> | null;
  lockLine: string | null;
  lockAtMs: number | null;
  lastProgressWrite: number;
  sleepDetector: { beat(): SleepEvent | null };
  repositoryRoots: string[];
  /** The process step that runs now: on an exception its group is ended before the lock goes. */
  current: {
    step: RunPlanStep;
    record: StepRecord;
    /** Null from the sidecar's start to the step's spawn. */
    spawned: Spawned | null;
    startWall: number;
    sidecar: { stop(): Promise<void> } | null;
  } | null;
}

/**
 * One thing the runner asked to start and has not seen settle (round 5): a sidecar still starting,
 * a KPI or tally read in flight (round 4: its server may be starting), a prepare clone (`cp -cR`).
 * Registered from the moment it is asked for; `endInFlight` cancels it, waits for it to settle
 * (bounded: `inFlightSettleMs`) and stops what its server left under the three-condition `pg_ctl`
 * rule, before the lock line and `caffeinate` go.
 */
interface InFlight {
  what: string;
  /** Cancels it: aborts a read or a clone; a sidecar still starting is stopped once it is up. */
  abort(): void;
  /** Settles (never rejects) when it has ended: a cancelled sidecar, once it is up and stopped. */
  settled: Promise<void>;
  record: StepRecord;
  folders: string[];
  /** The roots `pg_ctl` may act in (none for a clone: it starts no server). */
  roots: string[];
  notBeforeMs: number;
  /** What it may leave in the run's folder once ended (a half clone), named in the record. */
  leftover?: () => string | null;
}

/** Registers `work` as in flight until it settles. */
function track(state: RunState, entry: Omit<InFlight, "settled">, work: Promise<unknown>) {
  const full: InFlight = {
    ...entry,
    settled: work.then(
      () => undefined,
      () => undefined
    )
  };
  state.inFlight.add(full);
  void full.settled.then(() => state.inFlight.delete(full));
  return full;
}

/**
 * Ends one thing in flight: cancels it, waits for it to settle (bounded, the heartbeat beating),
 * stops what its server left under the three conditions and names what it left (a half clone) in
 * its step's record. Returns a note when it did not settle in its bound. Never throws on a `pg_ctl`
 * failure (that is listed); a process table read may throw (the caller lists it).
 */
async function endInFlight(state: RunState, entry: InFlight, why: string): Promise<string[]> {
  const notes: string[] = [];
  entry.abort();
  entry.record.killed.push(`${entry.what} aborted (${why})`);
  const settled = await beatWhile(state, entry.settled, {
    deadlineMono: state.ports.monotonic() + inFlightSettleMs,
    stopAtHardEnd: false,
    stopAtBudget: false
  });
  if (settled.kind === "stopped") {
    const note = `${entry.what} did not settle in ${inFlightSettleMs / 1000} s after its abort`;
    entry.record.killed.push(note);
    notes.push(note);
  }
  if (entry.roots.length > 0)
    await stopOwnPostmasters(state, entry.record, entry.folders, entry.roots, entry.notBeforeMs);
  const left = entry.leftover?.() ?? null;
  if (left !== null) entry.record.survivors.push(left);
  // Ended once: one that did not settle in its bound is named above and never waited for again.
  state.inFlight.delete(entry);
  return notes;
}

/** A started server whose `stop` runs once, whoever calls it first (a signal's end, the step's). */
function stopOnce(server: { stop(): Promise<void> }): { stop(): Promise<void> } {
  let stopping: Promise<void> | null = null;
  return { stop: () => (stopping ??= server.stop()) };
}

/** A signal ends the run: no read starts and none goes on after an aborted one. */
function throwIfSignalled(state: RunState, what: string): void {
  if (state.signalled !== null) throw new Error(`the runner received ${state.signalled}: ${what}`);
}

async function heartbeat(state: RunState): Promise<void> {
  sampleAwake(state);
  const event = state.sleepDetector.beat();
  if (event !== null) {
    state.heartbeatSleeps.push(event);
    state.ports.log(`sleep: ${event.evidence}`);
  }
  // Both clocks (3.1): the wall instant and the monotonic reading the sleep rule compares it with.
  state.progress = {
    ...state.progress,
    heartbeatAt: new Date(state.ports.wall()).toISOString(),
    heartbeatMonotonicMs: Math.max(0, Math.round(state.ports.monotonic()))
  };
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

/**
 * Whether the hard end has come (M4), read on the wall clock in every phase; its first observation
 * is the recorded event (ruling 6: the event's instant, not the planned one).
 */
function hardEndReached(state: RunState): boolean {
  if (state.hardEnded) return true;
  const now = state.ports.wall();
  if (now < state.hardEndMs) return false;
  state.hardEnded = true;
  state.hostEvents.push({
    kind: "hard-end",
    atMs: now,
    evidence: `the hard end ${iso(state.hardEndMs)}`
  });
  state.ports.log(`the hard end ${iso(state.hardEndMs)} reached at ${iso(now)}`);
  return true;
}

/** The reason a read not done after the budget gives (its KPI, its tally). */
export const pastBudgetReason = "past the hard end's budget";

/**
 * One sample of the budget's awake clock (round 4). The budget after the hard end bounds the time
 * the runner keeps the machine awake and busy, so it counts awake time only: each interval between
 * two samples counts its monotonic time, except an interval in which the wall clock ran ahead of
 * the monotonic one by the sleep lead (`sleepLeadMs`, the heartbeat's own sleep rule), which is a
 * sleep and counts nothing; the interval that holds the hard end counts only its part after it.
 * The code does NOT rely on what the monotonic clock does during a sleep (macOS's stops, a
 * boot-time clock would run on): a detected sleep's interval counts zero, never its monotonic
 * delta, and the awake part of that interval (at most one sample's gap) is given back to the run.
 * Nor does it rely on the wall clock being steady: a wall set back, or stepped forward by less than
 * the lead, changes nothing, as awake intervals count monotonic time.
 */
function sampleAwake(state: RunState): void {
  const wall = state.ports.wall();
  const mono = state.ports.monotonic();
  const wallDelta = wall - state.awake.lastWall;
  const monoDelta = mono - state.awake.lastMono;
  state.awake.lastWall = wall;
  state.awake.lastMono = mono;
  if (!state.hardEnded) return;
  const awake = wallDelta - monoDelta >= sleepLeadMs ? 0 : Math.max(0, monoDelta);
  state.awake.afterHardEndMs =
    state.awake.afterHardEndMs === null
      ? Math.max(0, Math.min(awake, wall - state.hardEndMs))
      : state.awake.afterHardEndMs + awake;
}

/**
 * Whether the budget after the hard end (`postHardEndMinutes`) is spent: the awake time after the
 * hard end (`sampleAwake`) across everything the runner still does (the step's end, KPI reads, the
 * tally, the observation, the record). A run that wakes after a long sleep past the hard end still
 * has its whole budget; the sleep it recorded makes it inconclusive unless a red rule applies.
 */
function budgetSpent(state: RunState): boolean {
  if (!hardEndReached(state)) return false;
  sampleAwake(state);
  const spent = (state.awake.afterHardEndMs ?? 0) >= state.options.plan.postHardEndMinutes * 60_000;
  if (spent && !state.budgetLogged) {
    state.budgetLogged = true;
    state.ports.log(
      `the budget after the hard end (${state.options.plan.postHardEndMinutes} awake min) is spent at ${iso(state.ports.wall())}: what is not read is unmeasured`
    );
  }
  return spent;
}

type StopReason = "hard-end" | "f7-electron" | "timeout" | "budget";

interface Limits {
  deadlineMono: number | null;
  stopAtHardEnd: boolean;
  /** Stop when the budget after the hard end is spent (default true; `pg_ctl` keeps its own bound). */
  stopAtBudget?: boolean;
}

/** What stops a bounded phase now: the hard end, F7's owner, the budget after the hard end, or its own deadline (monotonic). */
function stopReason(state: RunState, limits: Limits): StopReason | null {
  if (limits.stopAtHardEnd && hardEndReached(state)) return "hard-end";
  if (limits.stopAtHardEnd && state.f7Stopped) return "f7-electron";
  if (limits.stopAtBudget !== false && budgetSpent(state)) return "budget";
  if (limits.deadlineMono !== null && state.ports.monotonic() >= limits.deadlineMono)
    return "timeout";
  return null;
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

type Bounded<T> =
  | { kind: "value"; value: T }
  | { kind: "error"; error: unknown }
  | { kind: "stopped"; by: StopReason };

/**
 * Awaits `work` with the heartbeat and the minute checks running (M4: heartbeats continue during
 * prepare, reads and the tally), and stops waiting at the hard end (when the phase stops there)
 * or at its own deadline. A stopped wait aborts the work when it can (`abort`).
 */
async function beatWhile<T>(
  state: RunState,
  work: Promise<T>,
  limits: Limits,
  abort?: () => void
): Promise<Bounded<T>> {
  const box: { settled: Bounded<T> | null } = { settled: null };
  const done = work.then(
    (value) => {
      box.settled = { kind: "value", value };
    },
    (error: unknown) => {
      box.settled = { kind: "error", error };
    }
  );
  // Work that settles at once (a file read) is taken without a heartbeat's wait.
  for (let tick = 0; tick < 5 && box.settled === null; tick += 1)
    await new Promise((resolveTick) => setImmediate(resolveTick));
  let lastMinute = state.ports.monotonic();
  while (box.settled === null) {
    const stop = stopReason(state, limits);
    if (stop !== null) {
      abort?.();
      return { kind: "stopped", by: stop };
    }
    await Promise.race([done, state.ports.sleep(heartbeatMs)]);
    if (box.settled !== null) break;
    await heartbeat(state);
    if (state.ports.monotonic() - lastMinute >= 60_000) {
      lastMinute = state.ports.monotonic();
      minuteChecks(state);
    }
  }
  return box.settled;
}

/** A pid or process group the runner may signal: a real one (a failed spawn's -1 never reaches kill). */
const signallable = (pid: number) => Number.isInteger(pid) && pid > 1;

function signalGroup(
  state: RunState,
  record: StepRecord,
  pgid: number,
  signal: "SIGTERM" | "SIGKILL",
  why = ""
) {
  if (!signallable(pgid)) {
    record.killed.push(`not signalled: group ${pgid} is no process group (a failed spawn)`);
    return;
  }
  state.ports.signalGroup(pgid, signal);
  record.killed.push(`${signal} group ${pgid}${why}`);
}

/**
 * A folder's PostgreSQL data directories (`postmaster.pid`), walked without following a symbolic
 * link (lstat): a link inside a run folder never leads `pg_ctl` outside it.
 */
function postmasterDirs(root: string, depth = 6): string[] {
  const out: string[] = [];
  const walk = (dir: string, level: number) => {
    if (level > depth) return;
    let names: string[];
    try {
      if (!lstatSync(dir).isDirectory()) return;
      names = readdirSync(dir);
    } catch {
      return;
    }
    if (names.includes("postmaster.pid")) out.push(dir);
    for (const name of names)
      if (!name.startsWith(".") && name !== "node_modules") walk(join(dir, name), level + 1);
  };
  walk(root, 0);
  return out;
}

/**
 * Whether `dir` lies inside one of `roots` with no symbolic link on the way from that root (lstat
 * of every component) and the same answer from `realpath` (M3: `pg_ctl` only on the run's own).
 */
export function provenInside(dir: string, roots: readonly string[]): boolean {
  for (const root of roots) {
    const rel = relative(root, dir);
    if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) continue;
    let path = root;
    let linked = false;
    try {
      if (lstatSync(root).isSymbolicLink()) continue;
      for (const part of rel.split(sep)) {
        path = join(path, part);
        if (lstatSync(path).isSymbolicLink()) {
          linked = true;
          break;
        }
      }
      if (linked) continue;
      const realRoot = realpathSync(root);
      const realDir = realpathSync(dir);
      if (realDir.startsWith(`${realRoot}${sep}`)) return true;
    } catch {
      /* gone: not proven */
    }
  }
  return false;
}

/** Profile-shaped data folders (`<folder>/database/postgres-data`) under the given roots, links not followed. */
export function dataFoldersUnder(roots: readonly string[], depth = 5): string[] {
  const out = new Set<string>();
  const isDir = (path: string) => {
    try {
      return lstatSync(path).isDirectory();
    } catch {
      return false;
    }
  };
  const walk = (dir: string, level: number) => {
    if (level > depth || !isDir(dir)) return;
    if (isDir(join(dir, "database")) && isDir(join(dir, "database", "postgres-data"))) {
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

/** The same directory by `realpath` (a path that cannot be resolved is never the same). */
function sameDirectory(a: string, b: string): boolean {
  try {
    return realpathSync(a) === realpathSync(b);
  } catch {
    return false;
  }
}

/** The data directory a `postgres` command line shows (`-D <dir>`), or null when it shows none. */
export function dataDirOfCommand(command: string): string | null {
  const match = /(?:^|\s)-D\s+(.+?)(?=\s+-[A-Za-z]\b|\s*$)/u.exec(command);
  return match?.[1] ?? null;
}

/**
 * Which `postmaster.pid` files under the folders the runner may `pg_ctl stop` (M3, round 3). A
 * file is the run's own server only when all three hold: (1) the process row of its pid is a
 * `postgres` started at or after `notBeforeMs` (the step's start, or the runner's own read or tally
 * server's start); (2) the start epoch on the file's line 3 equals that row's start within one
 * second; (3) the data directory on its line 2, and the row's `-D` when it shows one, is the file's
 * own directory by `realpath`, which lies inside `roots` with no link on the way. Otherwise the
 * file is stale (a SIGKILLed server's, its pid perhaps reused by a foreign PostgreSQL): it is
 * listed, and nothing is signalled.
 */
export function postmasterVerdicts(
  folders: readonly string[],
  rows: readonly HostProcess[],
  roots: readonly string[],
  notBeforeMs: number
): { stop: { dir: string; pid: number }[]; stale: string[] } {
  const stop: { dir: string; pid: number }[] = [];
  const stale: string[] = [];
  const seen = new Set<string>();
  for (const folder of folders)
    for (const dir of postmasterDirs(folder)) {
      if (seen.has(dir)) continue;
      seen.add(dir);
      let lines: string[];
      try {
        lines = readFileSync(join(dir, "postmaster.pid"), "utf8").split("\n");
      } catch {
        continue;
      }
      const pid = Number(lines[0]);
      const fileDir = lines[1] ?? "";
      const epochMs = Number(lines[2]) * 1000;
      const row = rows.find((candidate) => candidate.pid === pid);
      const why: string[] = [];
      if (!provenInside(dir, roots))
        why.push("not proven inside the run's folders (a link, or outside)");
      if (row === undefined || !isPostgres(row))
        why.push(`pid ${String(lines[0])} is no running postgres`);
      else {
        if (row.startedAtMs === null || row.startedAtMs < notBeforeMs)
          why.push(
            `pid ${pid} started ${row.startedAtMs === null ? "at an unreadable time" : iso(row.startedAtMs)}, before ${iso(notBeforeMs)}`
          );
        if (
          !Number.isFinite(epochMs) ||
          row.startedAtMs === null ||
          Math.abs(epochMs - row.startedAtMs) > 1000
        )
          why.push(`the file's start (line 3: ${String(lines[2])}) is not pid ${pid}'s start`);
        const shown = dataDirOfCommand(row.command);
        if (shown !== null && !sameDirectory(shown, dir))
          why.push(`pid ${pid} runs on ${shown}, not on this directory`);
      }
      if (!sameDirectory(fileDir, dir)) why.push(`the file's line 2 names ${fileDir}`);
      if (why.length === 0) stop.push({ dir, pid });
      else stale.push(`${staleMark} ${dir} (${why.join("; ")}): left alone, nothing signalled`);
    }
  return { stop, stale };
}

/** The record's mark of a `postmaster.pid` the runner may not show is its own server's. */
export const staleMark = "stale postmaster.pid";

/** `pg_ctl stop`'s own bound (`-t`, seconds) and the bound of the call around it. */
export const pgStopWaitSeconds = 60;
const pgStopCallMs = (pgStopWaitSeconds + 30) * 1000;

/**
 * The bound of the wait for one thing in flight to settle after its cancel: a sidecar or a read's
 * server starts within `startProfileServer`'s 30 s startup bound and then stops; an aborted `cp`
 * ends at once. The `pg_ctl` call's own bound, so a stuck one never holds the run longer than that.
 */
export const inFlightSettleMs = pgStopCallMs;

/**
 * Stops the run's own PostgreSQL servers under `folders` (`postmasterVerdicts`), each `pg_ctl` call
 * awaited with the heartbeat beating and bounded; stale files are listed in `record`.
 */
async function stopOwnPostmasters(
  state: RunState,
  record: StepRecord,
  folders: readonly string[],
  roots: readonly string[],
  notBeforeMs: number
): Promise<void> {
  const verdicts = postmasterVerdicts(folders, state.ports.host.processes(), roots, notBeforeMs);
  record.survivors.push(...verdicts.stale);
  for (const { dir } of verdicts.stop) {
    const result = await beatWhile(state, state.ports.pgStopImmediate(dir), {
      deadlineMono: state.ports.monotonic() + pgStopCallMs,
      stopAtHardEnd: false,
      stopAtBudget: false
    });
    const detail =
      result.kind === "value"
        ? result.value
        : result.kind === "error"
          ? `failed: ${(result.error as Error).message}`
          : `not answered in ${pgStopCallMs / 1000} s`;
    record.killed.push(`pg_ctl stop -m immediate ${dir}: ${detail}`);
  }
}

/** The folders a step's servers may lie in, and its journeys run folder (the roots `pg_ctl` may act in). */
function runRoots(state: RunState, record: StepRecord): string[] {
  return [
    state.paths.run,
    state.paths.tmp,
    ...(record.journeysRun === null
      ? []
      : [join(state.options.worktree, ".cache", "f6", "scratch", "journeys", record.journeysRun)])
  ];
}

const isPostgres = (row: HostProcess) =>
  /(?:^|\/)postgres$/u.test(row.command.split(/\s+/u)[0] ?? "");

/** `ps lstart` has whole seconds: a step's own process may read up to a second before its start. */
const startResolutionFloor = (ms: number) => Math.floor(ms / 1000) * 1000;

/**
 * A step's end (3.1, M3). The runner signals only what it can show it started: the step's own
 * process group, and processes that run the provisioned worktree's code with a readable start at or
 * after the step's start. Anything else running worktree code is listed as a survivor and left
 * alone. 30 s after the main process, what is the step's and still alive is listed (a Memora
 * Electron of the worktree is a survivor that fails the last unit); then SIGTERM to the group and
 * to those processes; after 30 s a PostgreSQL still running on a data directory proven inside the
 * run's folders gets `pg_ctl stop -m immediate` (a PostgreSQL is never signalled), and only then
 * the group and what is left with the same pid AND start get SIGKILL.
 */
async function endOfStep(
  state: RunState,
  spawned: Spawned | null,
  record: StepRecord,
  folders: string[],
  stepStartWall: number
) {
  const { ports, options } = state;
  const notBefore = startResolutionFloor(stepStartWall);
  const classify = () => {
    const rows = ports.host.processes();
    const own = runnerOwn(rows, options.pid);
    const worktreeRows = rows.filter(
      (row) =>
        !own.has(row.pid) && signallable(row.pid) && runsFromWorktree(row.command, options.worktree)
    );
    const started = (row: HostProcess) => row.startedAtMs !== null && row.startedAtMs >= notBefore;
    return {
      ours: worktreeRows.filter(started),
      others: worktreeRows.filter((row) => !started(row))
    };
  };
  let found = classify();
  if (found.ours.length > 0) {
    await waitBeating(state, survivorWindowMs);
    found = classify();
  }
  for (const row of found.ours) {
    const electron = isMemoraElectron(row.command, [options.worktree]);
    record.survivors.push(`${identity(row)}${electron ? survivorElectronMark : ""}`);
  }
  for (const row of found.others) record.survivors.push(`${identity(row)}${notTheStepsMark}`);
  if (spawned !== null) signalGroup(state, record, spawned.pid, "SIGTERM");
  const toKill = found.ours.filter((row) => !isPostgres(row));
  for (const row of toKill) {
    ports.signal(row.pid, "SIGTERM");
    record.killed.push(`SIGTERM ${identity(row)}`);
  }
  // The same process: its pid AND its start (a reused pid is another process, never signalled).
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
  const roots = runRoots(state, record);
  // pg_ctl only on the step's own server: the three conditions of `postmasterVerdicts`.
  const ownServers = () =>
    postmasterVerdicts(folders, ports.host.processes(), roots, notBefore).stop.length;
  if (stillThere().length > 0 || ownServers() > 0) await waitBeating(state, stopGraceMs);
  await stopOwnPostmasters(state, record, folders, roots, notBefore);
  for (const row of stillThere()) {
    ports.signal(row.pid, "SIGKILL");
    record.killed.push(`SIGKILL ${identity(row)}`);
  }
  if (spawned !== null && signallable(spawned.pid)) ports.signalGroup(spawned.pid, "SIGKILL");
  record.survivors = [...new Set(record.survivors)];
}

/** A Memora Electron of the worktree that outlived its step (fails the step's last unit). */
const survivorElectronMark = " (Memora Electron: survivor)";
/** Worktree code the step cannot be shown to have started: listed, never signalled. */
const notTheStepsMark = " (not shown started by this step: left alone)";

/** The step's folders that may hold a database or a server (its clones, its outputs, the run's `TMPDIR`, its journeys run). */
function stepFolders(state: RunState, step: RunPlanStep, record: StepRecord): string[] {
  const out = [stepDir(state.paths, step.id), state.paths.tmp];
  for (const [alias, base] of Object.entries(step.clones ?? {}))
    out.push(clonePath(state.options.plan, state.paths, alias, base));
  if (record.journeysRun !== null)
    out.push(
      join(state.options.worktree, ".cache", "f6", "scratch", "journeys", record.journeysRun)
    );
  return out;
}

/**
 * The prepare step: the run's clones of every base, the soak corpus and every cassette. A clone
 * target that exists is a runner defect (the run folder is the run's alone and new). Bounded by
 * the step's timeout and the hard end; a stopped clone is aborted.
 */
async function prepareRun(
  state: RunState,
  record: StepRecord,
  deadlineMono: number
): Promise<StopReason | null> {
  const { plan } = state.options;
  const provisioning = state.ports.provisioning();
  await mkdir(state.paths.tmp, { recursive: true });
  await mkdir(join(state.paths.run, "cassettes"), { recursive: true });
  const bases = join(state.options.worktree, ".cache", "f6", "scratch", "nightly-bases");
  const aliases = new Map<string, string>();
  for (const step of plan.steps)
    for (const [alias, base] of Object.entries(step.clones ?? {})) aliases.set(alias, base);
  const clones: { from: string; to: string }[] = [];
  for (const [alias, base] of [...aliases].sort()) {
    if (!(base in provisioning.bases)) throw new Error(`base ${base} is not provisioned (duty 1)`);
    clones.push({ from: join(bases, base), to: clonePath(plan, state.paths, alias, base) });
  }
  if (Object.values(plan.bases).some((base) => base.layout === "soak"))
    clones.push({
      from: join(state.options.worktree, ".cache", "corpus", "wikipedia"),
      to: join(state.paths.run, "soak", "corpus", "wikipedia")
    });
  const cassettes = new Set(plan.steps.flatMap((step) => step.cassettes ?? []));
  for (const name of [...cassettes].sort()) {
    const root = plan.cassettes[name]?.root as string;
    clones.push({
      from: join(state.options.worktree, root, name),
      to: join(state.paths.run, "cassettes", name)
    });
  }
  for (const { from, to } of clones) {
    const stop = stopReason(state, { deadlineMono, stopAtHardEnd: true });
    if (stop !== null) return stop;
    if (existsSync(to))
      throw new RunnerDefect(
        `the clone target ${to} exists before its clone: cp -cR would nest the copy inside it (the run folder is the run's alone)`
      );
    await mkdir(dirname(to), { recursive: true });
    const controller = new AbortController();
    const work = state.ports.clone(from, to, controller.signal);
    // In flight until it settles (round 5): a signal aborts it too, and what it left is named.
    const entry = track(
      state,
      {
        what: `the clone of ${from}`,
        abort: () => controller.abort(),
        record,
        folders: [to],
        roots: [],
        notBeforeMs: 0,
        leftover: () =>
          existsSync(to)
            ? `half clone ${to} left inside the run's folder (its cp -cR was aborted)`
            : null
      },
      work
    );
    const result = await beatWhile(state, work, { deadlineMono, stopAtHardEnd: true }, () =>
      controller.abort()
    );
    if (result.kind === "error") throw result.error;
    if (result.kind === "stopped") {
      record.killed.push(`the clone of ${from} stopped (${result.by})`);
      await endInFlight(state, entry, `stopped (${result.by})`);
      return result.by;
    }
    record.artifacts.push(to);
  }
  return null;
}

/**
 * The units of a finished step. A unit with a readable report takes its state from it (passed:
 * done, exit 0; not passed: failed, exit 1) when the process ended by itself, and keeps `done` when
 * it passed before a stop; a unit without one takes the process's outcome. 3.1: a step exiting != 0
 * with every unit report passed observes its last unit with that exit code; a crash (a signal the
 * runner did not send) or a timeout charges the last unit whatever its report says (U3, U7). A
 * survivor is a failure of the last unit.
 */
export function unitsAfter(
  step: RunPlanStep,
  record: StepRecord,
  outcome: { state: UnitState; exitCode: number | null; runningMs: number }
): UnitRecord[] {
  const ids = step.units ?? [step.id];
  const ended = outcome.state === "done" || outcome.state === "failed";
  const charged = outcome.state === "crashed" || outcome.state === "timeout";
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
      } else if (report.readable && report.passed === true && !(last && charged)) {
        state = "done";
        exitCode = 0;
      }
    }
    if (last && charged) {
      state = outcome.state;
      exitCode = outcome.exitCode;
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
          .filter((text) => text.endsWith(survivorElectronMark))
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

/** The outcome of a stopped or ended phase as a unit state (prepare, a read step). */
function stoppedOutcome(stop: StopReason | null): UnitState {
  return stop === null ? "done" : stop === "timeout" ? "timeout" : "interrupted";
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
  const deadlineMono = startMono + step.timeoutMinutes * 60_000;
  record.started = true;
  record.startedAt = new Date(startWall).toISOString();
  await mkdir(stepDir(state.paths, step.id), { recursive: true });
  // The step's start on the file system's clock: reports older than this stamp are not the step's.
  const stamp = join(stepDir(state.paths, step.id), ".started");
  writeFileSync(stamp, `${record.startedAt}\n`);
  record.fileClockStartMs = statSync(stamp).mtimeMs;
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
    const stop = await prepareRun(state, record, deadlineMono);
    record.stoppedBy = stop;
    outcome = {
      state: stoppedOutcome(stop),
      exitCode: stop === null ? 0 : null,
      runningMs: ports.monotonic() - startMono
    };
  } else if (step.kind === "read") {
    const { lines, stop } = await readStep(state, step, record, steps, {
      deadlineMono,
      stopAtHardEnd: true
    });
    record.stoppedBy = stop;
    record.artifacts.push(`${lines.length} KPI lines`);
    outcome = {
      state: stoppedOutcome(stop),
      exitCode: stop === null ? 0 : null,
      runningMs: ports.monotonic() - startMono
    };
  } else {
    let sidecar: { stop(): Promise<void> } | null = null;
    if (step.sidecar !== undefined) {
      const base = step.clones?.[step.sidecar] as string;
      // In flight from the ask (round 5): an end while it starts waits for it to be up, then stops it.
      let cancelled = false;
      const sidecarStart = ports.wall();
      const up = ports
        .startSidecar(
          clonePath(options.plan, state.paths, step.sidecar, base),
          context.connection as string
        )
        .then(stopOnce);
      track(
        state,
        {
          what: `the sidecar of ${step.id} (starting)`,
          abort: () => {
            cancelled = true;
          },
          record,
          folders: stepFolders(state, step, record),
          roots: runRoots(state, record),
          notBeforeMs: startResolutionFloor(sidecarStart)
        },
        up.then(async (server) => {
          if (cancelled) await server.stop();
        })
      );
      sidecar = await up;
      // Up: the step holds it from here (no await in between), so every end stops it.
      state.current = { step, record, spawned: null, startWall, sidecar };
    }
    let spawned: Spawned;
    try {
      // From the sidecar's start to the spawn, a throw (the environment, the command file, the
      // spawn, a signal) stops the sidecar before it goes up.
      throwIfSignalled(state, "the step does not start");
      const env = stepEnv(step, context, options.nodeBinDir, options.home);
      const argv = (step.argv ?? []).map((arg) => expandTemplate(arg, context));
      const command = expandTemplate(step.command as string, context);
      record.argvEnvSha256 = argvEnvSha256(command, argv, env);
      await writeFile(
        join(logs, "command.json"),
        `${JSON.stringify({ command, argv, env: Object.keys(env).sort() }, null, 2)}\n`
      );
      // A signal during the write: no process starts after it.
      throwIfSignalled(state, "the step does not start");
      spawned = ports.spawn({
        stepId: step.id,
        command,
        argv,
        env,
        cwd: options.worktree,
        stdout: join(logs, "stdout.log"),
        stderr: join(logs, "stderr.log")
      });
    } catch (error) {
      // No process to end, but the step's sidecar is the run's: it stops before the defect goes up.
      if (sidecar !== null) await sidecar.stop().catch(() => undefined);
      throw error;
    }
    state.current = { step, record, spawned, startWall, sidecar };
    let exit: { code: number | null; signal: string | null } | null = null;
    void spawned.exited.then((value) => {
      exit = value;
    });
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
      if (hardEndReached(state)) stopped = "hard-end";
      else if (state.f7Stopped) stopped = "f7-electron";
      else if (ports.monotonic() >= deadlineMono) stopped = "timeout";
      if (stopped !== null) {
        signalGroup(state, record, spawned.pid, "SIGTERM", ` (${stopped})`);
        await waitBeating(state, stopGraceMs, () => exit !== null);
        if (exit === null) {
          signalGroup(state, record, spawned.pid, "SIGKILL", ` (${stopped})`);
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
    state.current = { step, record, spawned, startWall, sidecar: null };
    await endOfStep(state, spawned, record, stepFolders(state, step, record), startWall);
    state.current = null;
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
      // A signal the runner did not send (it sent none before this point): an app crash, an OS kill.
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

/**
 * A report's JSON, only when the file was written at or after its step's start on the file
 * system's clock (`fileClockStartMs`): an older file is an earlier run's, never this step's (M1).
 */
export async function readFreshJson(path: string, notBeforeMs: number | null): Promise<unknown> {
  const info = await stat(path);
  if (notBeforeMs === null || info.mtimeMs < notBeforeMs)
    throw new Error(
      `written ${new Date(info.mtimeMs).toISOString()}, before its step started (${notBeforeMs === null ? "no start stamp" : new Date(notBeforeMs).toISOString()}): not this run's: ${path}`
    );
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
          const json = (await readFreshJson(
            firstrunReportPath(expand(String(read.dir)), index + 1, units.length),
            record.fileClockStartMs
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
        const json = (await readFreshJson(
          join(journeysEvidence(state.options.worktree, record.journeysRun), "report.json"),
          record.fileClockStartMs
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
/**
 * The KPI lines of one step's reads, each read bounded (M4): a read step by its own timeout and the
 * hard end (it stops there, `interrupted`); the KPI reads of a process step by
 * `readTimeoutMinutes` each, also after the hard end (as the tally, ruling 12: they read what was
 * done, and a done unit left unread would fail by the runner's choice). A read that throws or is
 * stopped gives each of its KPIs a missing line.
 */
async function readStep(
  state: RunState,
  step: RunPlanStep,
  record: StepRecord,
  steps: ReadonlyMap<string, StepRecord>,
  bound: { deadlineMono: number; stopAtHardEnd: boolean } | null = null
): Promise<{ lines: KpiLine[]; stop: StopReason | null }> {
  const lines: KpiLine[] = [];
  let stop: StopReason | null = null;
  const context: ReadContext = {
    plan: state.options.plan,
    step,
    stepRecord: record,
    steps,
    paths: state.paths,
    runId: state.runId,
    // Files older than the step's start on the file system's clock are not this run's (M1).
    notBefore: new Date(record.fileClockStartMs ?? state.startMs),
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
  let readStopped: StopReason | null = null;
  for (const read of step.reads ?? []) {
    throwIfSignalled(state, `the read ${read.reader} of ${step.id} does not start`);
    // Past the budget after the hard end no read starts: its KPIs are unmeasured.
    if (budgetSpent(state)) {
      readStopped = "budget";
      if (bound !== null) stop = "budget";
      state.ports.log(`read ${read.reader} of ${step.id} not started: ${pastBudgetReason}`);
      break;
    }
    const limits = bound ?? {
      deadlineMono: state.ports.monotonic() + state.options.plan.readTimeoutMinutes * 60_000,
      stopAtHardEnd: false
    };
    const controller = new AbortController();
    const readStartWall = state.ports.wall();
    const work = state.ports.readKpis(read, { ...context, signal: controller.signal });
    const entry = track(
      state,
      {
        what: `the read ${read.reader} of ${step.id}`,
        abort: () => controller.abort(),
        record,
        folders: stepFolders(state, step, record),
        roots: runRoots(state, record),
        notBeforeMs: startResolutionFloor(readStartWall)
      },
      work
    );
    const result = await beatWhile(state, work, limits, () => controller.abort());
    throwIfSignalled(state, `the read ${read.reader} of ${step.id} was aborted`);
    if (result.kind === "value") lines.push(...result.value);
    else if (result.kind === "error")
      state.ports.log(
        `read ${read.reader} of ${step.id} failed: ${(result.error as Error).message}`
      );
    else {
      // A read stopped for any reason (its timeout included) is aborted and awaited (bounded:
      // a server still starting is stopped once up), and a server it started is stopped under the
      // three conditions (its own start bounds it), before the next read (round 5).
      state.ports.log(`read ${read.reader} of ${step.id} stopped (${result.by}): aborted`);
      readStopped = result.by;
      await endInFlight(state, entry, `stopped (${result.by})`);
      if (bound !== null) {
        stop = result.by;
        break;
      }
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
        missingLine(
          kpi.id,
          kpi.profile,
          step.id,
          readStopped === "budget"
            ? pastBudgetReason
            : readStopped === null
              ? "the step's read gave no line"
              : `the step's read stopped (${readStopped})`
        )
      );
  const out = [...kept.values()];
  readLines.set(state.runId, [...(readLines.get(state.runId) ?? []), ...out]);
  return { lines: out, stop };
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
          const json = (await readFreshJson(
            firstrunReportPath(context.expand(String(read.dir)), index + 1, units.length),
            stepRecord.fileClockStartMs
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
        owner: StepRecord | undefined,
        file: string,
        pick: (json: Record<string, unknown>) => unknown
      ) => {
        const run = owner?.journeysRun;
        if (!run) return null;
        try {
          const value = pick(
            (await readFreshJson(
              join(journeysEvidence(paths.worktree, run), file),
              owner?.fileClockStartMs ?? null
            )) as Record<string, unknown>
          );
          return typeof value === "number" ? value : null;
        } catch {
          return null;
        }
      };
      const first = await read1(
        j1,
        join("j1", "report.json"),
        (json) => (json.x1FirstRun as { fromFileChoice?: unknown } | undefined)?.fromFileChoice
      );
      const add = await read1(
        stepRecord,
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
        const json = (await readFreshJson(
          join(journeysEvidence(paths.worktree, stepRecord.journeysRun), "j-idle", "report.json"),
          stepRecord.fileClockStartMs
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
          // The report names the soak plan's profile it ran (`MEMORA_SOAK_PROFILE` of the soak
          // step), which is not the KPI lines' label: `soakProfile` says it.
          profile: String(read.soakProfile ?? read.profile),
          notBefore,
          shapeGating: context.plan.soakStyleShapeGating === true
        });
      case "tree-db": {
        const base = step.clones?.[String(read.clone)] as string;
        const clone = clonePath(context.plan, context.paths, String(read.clone), base);
        // An aborted read (the runner stopped waiting) ends its connection and its server now; a
        // server still starting at the abort is stopped once it is up (round 4).
        return readThroughServer(
          () => startProfileServer(clone, { repoRoot: worktree, allowIncomplete: true }),
          context.signal,
          async (server, onEnd) => {
            const client = new pg.Client({
              connectionString: server.connectionString,
              options: "-c default_transaction_read_only=on -c statement_timeout=120000"
            });
            onEnd(() => client.end());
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
          }
        );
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

/**
 * Computes the verdict from the record (the line is what `recomputeRecord` gives, S9), writes it and
 * its line. Every return of a run (a line, a refusal) comes through here, so first everything still
 * in flight (a read stopped by its timeout or the budget whose server is still starting) is ended,
 * awaited (bounded) and swept under the three conditions, and named in its step's record (round 5).
 */
async function finish(state: RunState, record: Record<string, unknown>): Promise<RunLogLine> {
  for (const entry of [...state.inFlight])
    for (const note of await endInFlight(state, entry, "the run ends")) state.ports.log(note);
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
 * After an exception inside a run: the process step that runs (its sidecar, its group and the
 * processes the step can be shown to have started) is ended as at a step's end, else its group
 * gets SIGTERM and SIGKILL at once; everything in flight (a sidecar still starting, a KPI or tally
 * read, a prepare clone) is cancelled, awaited (bounded) and what its server left is stopped under
 * the three conditions, a half clone named (round 5); what was done is written to `defect.json` in
 * the run's record folder and to the log. Never throws.
 */
async function endAfterException(state: RunState, error: unknown): Promise<void> {
  const current = state.current;
  state.current = null;
  const done: { step: string | null; survivors: string[]; killed: string[]; notes: string[] } = {
    step: current?.step.id ?? null,
    survivors: [],
    killed: [],
    notes: []
  };
  /** What each touched record gained during this end, in the order it was touched. */
  const touched = new Map<StepRecord, { survivors: number; killed: number }>();
  const touch = (record: StepRecord) => {
    if (!touched.has(record))
      touched.set(record, { survivors: record.survivors.length, killed: record.killed.length });
  };
  if (current !== null) {
    // The step's own lists go whole into the defect (what its end did and what it found).
    touched.set(current.record, { survivors: 0, killed: 0 });
    if (current.sidecar !== null) {
      const stopped = await beatWhile(state, current.sidecar.stop(), {
        deadlineMono: state.ports.monotonic() + inFlightSettleMs,
        stopAtHardEnd: false,
        stopAtBudget: false
      });
      if (stopped.kind === "error")
        done.notes.push(`sidecar stop failed: ${(stopped.error as Error).message}`);
      else if (stopped.kind === "stopped")
        done.notes.push(`sidecar stop not answered in ${inFlightSettleMs / 1000} s`);
    }
    try {
      await endOfStep(
        state,
        current.spawned,
        current.record,
        stepFolders(state, current.step, current.record),
        current.startWall
      );
    } catch (inner) {
      done.notes.push(
        `the step's end failed (${(inner as Error).message}): its group is signalled at once`
      );
      if (current.spawned !== null)
        for (const signal of ["SIGTERM", "SIGKILL"] as const)
          try {
            signalGroup(
              state,
              current.record,
              current.spawned.pid,
              signal,
              " (after an exception)"
            );
          } catch (again) {
            done.notes.push(`${signal} failed: ${(again as Error).message}`);
          }
    }
  }
  for (const entry of [...state.inFlight]) {
    done.step ??= entry.record.id;
    touch(entry.record);
    try {
      done.notes.push(...(await endInFlight(state, entry, "after an exception")));
    } catch (inner) {
      done.notes.push(`${entry.what}: its end failed: ${(inner as Error).message}`);
    }
  }
  for (const [record, before] of touched) {
    done.survivors.push(...record.survivors.slice(before.survivors));
    done.killed.push(...record.killed.slice(before.killed));
  }
  const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
  state.ports.log(
    `runner defect in ${state.runId}${done.step === null ? "" : ` during ${done.step}`}: ${message.split("\n")[0] ?? ""}; ended: ${done.killed.join("; ") || "nothing running"}`
  );
  try {
    await writeFile(
      join(state.paths.record, "defect.json"),
      `${JSON.stringify({ at: iso(state.ports.wall()), error: message.slice(0, 4000), ...done }, null, 2)}\n`
    );
  } catch {
    /* the log line above holds it */
  }
}

/**
 * One run, from its start refusals to its log line (the ports carry every machine effect). Throws
 * only on a runner defect (then the folder has no line and `recover` reads it red, 3.4).
 */
/**
 * The runs in flight in this process, from the claim of the run's folder to the end of `runOne`:
 * a signal to the runner ends them through `endOnSignal`.
 */
interface ActiveRun {
  state: RunState | null;
  buildPid: number | null;
  release: (() => Promise<unknown>) | null;
  caffeinate: { stop(): void } | null;
}
const activeRuns = new Set<ActiveRun>();

/** The exit code of a signal (128 + its number). */
export const signalExitCode = (signal: "SIGTERM" | "SIGINT" | "SIGHUP") =>
  128 + (signal === "SIGTERM" ? 15 : signal === "SIGINT" ? 2 : 1);

/**
 * SIGTERM, SIGINT or SIGHUP to the runner, in every mode (round 3): the same path as an exception.
 * Each run in flight is marked (no new step starts), its build's group or its running step (group,
 * sidecar, the processes the step can be shown to have started) is ended, and everything still in
 * flight (a sidecar still starting, a read and its server, a prepare clone: round 5) is cancelled
 * and awaited, each wait bounded, and listed in `defect.json`; only after that end (awaited, never
 * fired and forgotten) is its lock line released and `caffeinate` stopped; then `exit` with 128 +
 * the signal's number. The folder keeps no line: `recover` reads it.
 */
export async function endOnSignal(
  signal: RunnerSignal,
  log: (message: string) => void,
  exit: (code: number) => void
): Promise<void> {
  for (const run of [...activeRuns]) {
    activeRuns.delete(run);
    const state = run.state;
    if (state !== null) {
      state.signalled = signal;
      // The run's own path (an aborted read wakes it) waits for this end before its lock line and
      // caffeinate go: a read's server is stopped first (round 4).
      state.signalEnding = (async () => {
        if (run.buildPid !== null && signallable(run.buildPid)) {
          state.ports.signalGroup(run.buildPid, "SIGTERM");
          state.ports.signalGroup(run.buildPid, "SIGKILL");
        }
        await endAfterException(state, new Error(`the runner received ${signal}`));
      })();
      try {
        await state.signalEnding;
      } catch (error) {
        log(`on ${signal}: the run's end failed: ${(error as Error).message}`);
      }
    }
    try {
      await run.release?.();
    } catch (error) {
      log(`on ${signal}: the lock line was not released: ${(error as Error).message}`);
    }
    try {
      run.caffeinate?.stop();
    } catch {
      /* gone */
    }
  }
  log(`the runner ends on ${signal}`);
  exit(signalExitCode(signal));
}

type RunnerSignal = "SIGTERM" | "SIGINT" | "SIGHUP";

/**
 * The most data directories one cleanup is bounded for (a step's clones, its journeys run, a read's
 * server): each may take one `pg_ctl` call (`pgStopCallMs`).
 */
const cleanupDataDirs = 6;

/**
 * The bound of the one cleanup a signal starts (round 5), the sum of its bounded waits: the step's
 * sidecar stop (`inFlightSettleMs`), the step's end windows (`survivorWindowMs` + `stopGraceMs`),
 * two things in flight at once (`inFlightSettleMs` each: a read and its step's sidecar never
 * overlap, so two is the most), a `pg_ctl` call per data directory (`pgStopCallMs` each, up to
 * `cleanupDataDirs`), and one minute for `defect.json`, the lock line and `caffeinate`: 15.5 min.
 * Past it the runner exits with the first signal's code whatever is left.
 */
export const signalCleanupBoundMs =
  inFlightSettleMs +
  survivorWindowMs +
  stopGraceMs +
  2 * inFlightSettleMs +
  cleanupDataDirs * pgStopCallMs +
  60_000;

/**
 * Installs the signal handlers for SIGTERM, SIGINT and SIGHUP (every mode: `--nightly`, `--at`, a
 * plain run), for the life of the process (round 5: never `once`, so no later signal falls back to
 * Node's default and kills the runner mid-cleanup). The first signal starts the one cleanup
 * (`endOnSignal`); any later one, of any kind, is logged and otherwise ignored until that cleanup
 * ends or its bound (`signalCleanupBoundMs`) expires; then `exit` runs once, with the first
 * signal's code.
 */
export function installSignalHandlers(
  log: (message: string) => void,
  exit: (code: number) => void,
  on: (signal: RunnerSignal, handler: () => void) => void = (signal, handler) =>
    void process.on(signal, handler),
  {
    boundMs = signalCleanupBoundMs,
    end = endOnSignal
  }: { boundMs?: number; end?: typeof endOnSignal } = {}
): void {
  let first: RunnerSignal | null = null;
  let exited = false;
  const exitOnce = (code: number) => {
    if (exited) return;
    exited = true;
    exit(code);
  };
  for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const)
    on(signal, () => {
      if (first !== null) {
        log(
          `${signal} during the cleanup of ${first}: ignored (the cleanup goes on, bounded at ${boundMs / 1000} s)`
        );
        return;
      }
      first = signal;
      const code = signalExitCode(signal);
      const timer = setTimeout(() => {
        log(
          `the cleanup on ${signal} did not end within its bound (${boundMs / 1000} s): the runner exits`
        );
        exitOnce(code);
      }, boundMs);
      end(signal, log, (endCode) => {
        clearTimeout(timer);
        exitOnce(endCode);
      }).catch((error: unknown) => {
        clearTimeout(timer);
        log(`the cleanup on ${signal} failed: ${(error as Error).message}`);
        exitOnce(code);
      });
    });
}

export async function runOne(options: RunOptions, ports: RunPorts): Promise<RunResult> {
  const active: ActiveRun = { state: null, buildPid: null, release: null, caffeinate: null };
  activeRuns.add(active);
  try {
    return await runOneInner(options, ports, active);
  } finally {
    activeRuns.delete(active);
  }
}

async function runOneInner(
  options: RunOptions,
  ports: RunPorts,
  active: ActiveRun
): Promise<RunResult> {
  const startMs = ports.wall();
  const logPath = join(options.logDir, runLogName);
  await mkdir(options.logDir, { recursive: true });
  const before = startRefusals({ logDir: options.logDir, ownRunId: "", liveness: liveness(ports) });
  const logLock = before.find((refusal) => refusal.condition === "log-lock");
  if (logLock !== undefined) throw new StartRefused("log-lock", logLock.detail);
  const pastWallEnd = pastWallEndRefusal(
    options.plan,
    options.kind,
    startMs,
    options.hardEnd ?? null
  );
  if (pastWallEnd !== null) throw new StartRefused("past-wall-end", pastWallEnd);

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
      // M1: the run's scratch folder is the run's alone. One that exists at the claim (an earlier
      // run with this id under another --log-dir, a reset log) is never reused and never deleted
      // by the runner: the start is refused with where it lies.
      // The steps' TMPDIR is the run's alone as well, and must leave room for a socket under it.
      const tooLong =
        options.socketPathBytes === undefined
          ? null
          : tmpTooLong(paths.tmp, options.socketPathBytes);
      if (refusals.length === 0 && tooLong !== null)
        refusals.push({ condition: "no-step-started", detail: tooLong });
      if (refusals.length === 0 && existsSync(paths.tmp))
        refusals.push({
          condition: "no-step-started",
          detail: `the run's temporary folder ${paths.tmp} exists already (an earlier run with the id ${runId}, another --log-dir or a reset log): it is the run's alone; read it, move it to ~/.Trash, and launch again`
        });
      if (refusals.length === 0) {
        mkdirSync(dirname(paths.run), { recursive: true });
        try {
          mkdirSync(paths.run, { recursive: false });
          mkdirSync(paths.tmp, { recursive: true });
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
          refusals.push({
            condition: "no-step-started",
            detail: `the run's scratch folder ${paths.run} exists already (an earlier run with the id ${runId}, another --log-dir or a reset log): a run's scratch folder is its alone; read it, move it to ~/.Trash, and launch again`
          });
        }
      }
      return { runId, paths, progress, refusals };
    },
    liveness(ports)
  );
  const plan = options.plan;
  const hardEndMs = hardEndOf(plan, options.kind, startMs, options.hardEnd ?? null);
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
    awake: { lastWall: startMs, lastMono: ports.monotonic(), afterHardEndMs: null },
    budgetLogged: false,
    inFlight: new Set(),
    signalled: null,
    signalEnding: null,
    lockLine: null,
    lockAtMs: null,
    lastProgressWrite: startMs,
    sleepDetector: createSleepDetector({ wall: ports.wall, monotonic: ports.monotonic }),
    repositoryRoots: [],
    current: null
  };
  readLines.set(state.runId, []);
  active.state = state;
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
  const observed = await beatWhile(state, ports.observe(), {
    deadlineMono: ports.monotonic() + plan.observeTimeoutMinutes * 60_000,
    stopAtHardEnd: false
  });
  if (observed.kind === "value") start = observed.value;
  else
    return {
      runId: state.runId,
      line: await refuse(
        state,
        {
          condition: "C8",
          detail:
            observed.kind === "error"
              ? `the provisioning cannot be read: ${(observed.error as Error).message}`
              : `the provisioning was not read in ${plan.observeTimeoutMinutes} min (observeTimeoutMinutes)`
        },
        null
      ),
      notLogged: null
    };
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
    active.buildPid = spawned.pid;
    let exit: { code: number | null; signal: string | null } | null = null;
    void spawned.exited.then((value) => {
      exit = value;
    });
    const started = ports.monotonic();
    let hardEndInBuild = false;
    while (exit === null && ports.monotonic() - started < command.timeoutMinutes * 60_000) {
      if (hardEndReached(state)) {
        hardEndInBuild = true;
        break;
      }
      await Promise.race([spawned.exited, ports.sleep(heartbeatMs)]);
      if (exit === null) await heartbeat(state);
    }
    if (exit === null && signallable(spawned.pid)) ports.signalGroup(spawned.pid, "SIGKILL");
    active.buildPid = null;
    const final = exit as { code: number | null; signal: string | null } | null;
    if (hardEndInBuild && final === null) {
      state.progress = { ...state.progress, build: "done" };
      await writeProgress(state.paths.record, state.progress);
      return {
        runId: state.runId,
        line: await refuse(
          state,
          {
            condition: "no-step-started",
            detail: `the hard end ${iso(state.hardEndMs)} came during the build (${command.command} ${command.argv.join(" ")}): no step started`
          },
          start.observation
        ),
        notLogged: null
      };
    }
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
    hold = await (ports.acquireHold ?? acquireDelegatedHold)({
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
  active.release = hold.release;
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
  active.caffeinate = caffeinate;

  try {
    // The steps, in order.
    const steps = new Map<string, StepRecord>(plan.steps.map((step) => [step.id, emptyStep(step)]));
    const lastGating = plan.steps.map((step) => step.gating).lastIndexOf(true);
    const kpiLines: KpiLine[] = [];
    let firstStepAt: number | null = null;
    const readPhase = async (filter: (step: RunPlanStep) => boolean) => {
      for (const step of plan.steps)
        if (filter(step) && step.kind === "process" && steps.get(step.id)?.started)
          kpiLines.push(
            ...(await readStep(state, step, steps.get(step.id) as StepRecord, steps)).lines
          );
    };
    for (const [index, step] of plan.steps.entries()) {
      if (state.signalled !== null)
        throw new Error(`the runner received ${state.signalled}: no step starts`);
      if (hardEndReached(state) || state.f7Stopped) break;
      state.progress = { ...state.progress, steps: [...state.progress.steps, step.id] };
      await writeProgress(state.paths.record, state.progress);
      firstStepAt ??= ports.wall();
      ports.log(`step ${step.id} starts`);
      await runStep(state, step, steps.get(step.id) as StepRecord, steps);
      // A prepare that did not finish leaves the steps without their clones: none starts.
      if (step.kind === "prepare" && steps.get(step.id)?.stoppedBy !== null) break;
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
    // The tally's own ports (M4): its waits beat and end at the hard end, after which a failed read
    // is not retried (ruling 12: the tally still runs, its first tries included); each database
    // read beats while it runs.
    // The step whose tally runs (its record lists what a stopped read's server left).
    let tallied: StepRecord | null = null;
    const tallyPorts: TallyPorts = {
      ...ports.tally,
      readDatabase: async (folder, since, fatalJobs) => {
        throwIfSignalled(state, `the tally's read of ${folder} does not start`);
        if (budgetSpent(state))
          throw new Error(`${pastBudgetReason}: the read of ${folder} is not started`);
        const readStartWall = ports.wall();
        const controller = new AbortController();
        const work = ports.tally.readDatabase(folder, since, fatalJobs, controller.signal);
        const entry =
          tallied === null
            ? null
            : track(
                state,
                {
                  what: `the tally's read of ${folder}`,
                  abort: () => controller.abort(),
                  record: tallied,
                  folders: [folder],
                  roots: runRoots(state, tallied),
                  notBeforeMs: startResolutionFloor(readStartWall)
                },
                work
              );
        const read = await beatWhile(
          state,
          work,
          { deadlineMono: null, stopAtHardEnd: false },
          () => controller.abort()
        );
        throwIfSignalled(state, `the tally's read of ${folder} was aborted`);
        if (read.kind === "value") return read.value;
        if (read.kind === "error") throw read.error;
        // Aborted: awaited (bounded), and the server it started is stopped under the three
        // conditions (round 5).
        if (entry !== null) await endInFlight(state, entry, `stopped (${read.by})`);
        throw new Error(
          `${read.by === "budget" ? `${pastBudgetReason}: ` : ""}the read of ${folder} stopped (${read.by})`
        );
      },
      sleep: (ms) =>
        waitBeating(state, ms, () => hardEndReached(state) || state.signalled !== null),
      retryAllowed: () =>
        state.signalled !== null
          ? `the runner received ${state.signalled}: no retry`
          : hardEndReached(state)
            ? `the hard end ${iso(state.hardEndMs)} has come: no retry after it`
            : null
    };
    for (const step of plan.steps) {
      const record = steps.get(step.id) as StepRecord;
      if (!record.started) continue;
      await heartbeat(state);
      // Past the budget after the hard end the tally still counts its files (no wait), but reads
      // no database: each one is unmeasured (`past the hard end's budget`).
      tallied = record;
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
        tallyPorts
      );
      // The tally takes a failed read as unmeasured: after a signal the run ends here instead.
      throwIfSignalled(state, `the tally of ${step.id} ends`);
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
    // Bounded by its own timeout; it still runs after the hard end (ruling 12). Not read: the
    // record has no observation after the tally, so every started tally is unmeasured (row 1).
    let after: Observation | null = null;
    const repeated: Bounded<{ observation: Observation; problems: string[] }> = budgetSpent(state)
      ? { kind: "stopped", by: "budget" }
      : await beatWhile(state, ports.observe(), {
          deadlineMono: ports.monotonic() + plan.observeTimeoutMinutes * 60_000,
          stopAtHardEnd: false
        });
    if (repeated.kind === "value") after = repeated.value.observation;
    else
      ports.log(
        `C7/C8 after the tally could not be read: ${repeated.kind === "error" ? (repeated.error as Error).message : repeated.by === "budget" ? pastBudgetReason : `not read in ${plan.observeTimeoutMinutes} min`}`
      );
    const endMs = ports.wall();
    // An unreadable `pmset -g log` is not "no sleep" (3.1, ruling 5): sleeps the heartbeat did not
    // see are unmeasured from the run's start, recorded as a sleep host event at the start, so the
    // run cannot be green on it: row 4 (inconclusive) unless row 1 applies first.
    let pmset: SleepEvent[] = [];
    const unmeasuredSleep: HostEvent[] = [];
    try {
      pmset = sleepEventsFromPmset(ports.host.pmsetLog(), startMs, endMs);
    } catch (error) {
      const reason = (error as Error).message.split("\n")[0]?.slice(0, 160) ?? "error";
      unmeasuredSleep.push({
        kind: "sleep",
        atMs: startMs,
        evidence: `unmeasured: pmset -g log unreadable (${reason}); a sleep the heartbeat did not see cannot be ruled out from the run's start (rule 4, inconclusive)`
      });
      ports.log(`pmset -g log unreadable: ${reason}`);
    }
    const sleeps = mergeSleepEvents(state.heartbeatSleeps, pmset);
    const hostEvents = [
      ...state.hostEvents,
      ...unmeasuredSleep,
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
    throwIfSignalled(state, "no record and no line are written");
    const line = await finish(state, record);
    return { runId: state.runId, line, notLogged: null };
  } catch (error) {
    // A runner defect inside the run: the step that runs is ended and listed before the lock line
    // and caffeinate go (the finally below), and the folder keeps no line (recover reads it). After
    // a signal, its own end does that: it is awaited instead.
    if (state.signalEnding !== null) await state.signalEnding.catch(() => undefined);
    else await endAfterException(state, error);
    throw error;
  } finally {
    // The line is written (or the runner died): the lock line goes, then caffeinate.
    await hold.release();
    caffeinate.stop();
  }
}

// ---------------------------------------------------------------------------------------------
// --runs, --at, --nightly.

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
 * Waits for the next local `at` reading the wall clock each minute; the first wake after it is
 * late when it comes after `at` + 30 min (the Mac slept through the start): the night is skipped.
 */
export async function waitForAt(
  at: string,
  ports: Pick<RunPorts, "wall" | "sleep">,
  fromMs: number = ports.wall()
): Promise<{ targetMs: number; wokeMs: number; late: boolean }> {
  const targetMs = nextLocalTime(fromMs, at);
  while (ports.wall() < targetMs) await ports.sleep(Math.min(60_000, targetMs - ports.wall()));
  const wokeMs = ports.wall();
  return { targetMs, wokeMs, late: wokeMs > targetMs + nightlySkipMs };
}

const skippedLine = (targetMs: number, why: string) => `${iso(targetMs)} ${why}\n`;

/**
 * `--at` without `--nightly` (M4): the same late-wake rule as a night of `--nightly`. A first wake
 * after `--at` + 30 min starts nothing: a line in `skipped.txt`, and the caller exits 3.
 */
export async function atOnce(
  at: string,
  ports: Pick<RunPorts, "wall" | "sleep" | "log">,
  skippedPath: string
): Promise<{ late: boolean }> {
  const { targetMs, wokeMs, late } = await waitForAt(at, ports);
  if (late) {
    await appendFile(
      skippedPath,
      skippedLine(targetMs, `skipped: first woken at ${iso(wokeMs)}, after --at + 30 min`)
    );
    ports.log(`not started: the start ${iso(targetMs)} was first woken at ${iso(wokeMs)}`);
  }
  return { late };
}

/**
 * `--nightly` (exit-runs.md 9): each night waits for `--at` reading the wall clock each minute; a
 * night first woken after `--at` + 30 min is skipped (a line in `skipped.txt`, no run); every run is
 * on the same commit. A night's refusal before its folder (`StartRefused`) or a runner defect
 * (the folder keeps no line) is logged and written to `skipped.txt`, and the loop waits for the
 * next night: it ends only on a signal or when it cannot write its own state (`skipped.txt`),
 * which it says in the log. `nights` bounds the loop (tests; the real loop passes Infinity).
 */
export async function nightlyLoop(
  at: string,
  ports: Pick<RunPorts, "wall" | "sleep" | "log">,
  one: () => Promise<RunResult>,
  skippedPath: string,
  nights = Number.POSITIVE_INFINITY
): Promise<{ ran: number; skipped: number; failed: number }> {
  let ran = 0;
  let skipped = 0;
  let failed = 0;
  let from = ports.wall();
  const note = async (targetMs: number, why: string) => {
    try {
      await appendFile(skippedPath, skippedLine(targetMs, why));
    } catch (error) {
      ports.log(
        `--nightly ends: its own state ${skippedPath} cannot be written (${(error as Error).message})`
      );
      throw error;
    }
  };
  for (let night = 0; night < nights; night += 1) {
    const { targetMs, wokeMs, late } = await waitForAt(at, ports, from);
    if (late) {
      skipped += 1;
      await note(targetMs, `skipped: first woken at ${iso(wokeMs)}, after --at + 30 min`);
      ports.log(`skipped the night of ${iso(targetMs)}`);
    } else {
      try {
        await one();
        ran += 1;
      } catch (error) {
        failed += 1;
        const why =
          error instanceof StartRefused
            ? `not started (${error.condition}): ${error.message}`
            : `runner defect: ${(error as Error).message.split("\n")[0] ?? ""} (its folder has no line: recover it)`;
        ports.log(`the night of ${iso(targetMs)}: ${why}; waiting for the next night`);
        await note(targetMs, why);
      }
    }
    from = Math.max(ports.wall(), targetMs + 60_000);
  }
  return { ran, skipped, failed };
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
      // Never -1 or -0 (every process of the user), never launchd's group.
      if (!signallable(pgid)) return;
      try {
        process.kill(-pgid, signal);
      } catch {
        /* the group is gone */
      }
    },
    signal: (pid, signal) => {
      if (!signallable(pid)) return;
      try {
        process.kill(pid, signal);
      } catch {
        /* gone */
      }
    },
    // Asynchronous and bounded (pg_ctl's own -t, and a timeout on the call): the heartbeat goes on.
    pgStopImmediate: (dataDir) =>
      new Promise<string>((resolveStop, rejectStop) => {
        execFile(
          join(binDir, "pg_ctl"),
          ["stop", "-m", "immediate", "-t", String(pgStopWaitSeconds), "-D", dataDir],
          { encoding: "utf8", timeout: pgStopCallMs - 10_000, killSignal: "SIGKILL" },
          (error, stdout) => (error ? rejectStop(error) : resolveStop(String(stdout).trim()))
        );
      }),
    clone: (from, to, signal) =>
      new Promise<void>((resolveClone, rejectClone) => {
        // Asynchronous, so the heartbeat runs during a long clone; the signal stops it.
        execFile("cp", ["-cR", from, to], { ...(signal ? { signal } : {}) }, (error) =>
          error ? rejectClone(error) : resolveClone()
        );
      }),
    observe: async () =>
      observe(worktree, readProvisioningRecord(worktree), loadPlan(), observePorts),
    provisioning: () => readProvisioningRecord(worktree),
    readKpis: realReadKpis(worktree),
    startSidecar: async (clone, connectionFile) => {
      const server = await startProfileServer(clone, { repoRoot: worktree, allowIncomplete: true });
      await writeFile(connectionFile, connectionFileText(server), { mode: 0o600 });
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
  npx tsx scripts/nightly/run.ts --kind <informational|exit|f7> --commit <sha> [--runs <n>] [--at <hh:mm>] [--hard-end <hh:mm>] [--nightly] [--log-dir <dir>]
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
      "hard-end": { type: "string" },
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
  if (values.at !== undefined && !isLocalTime(values.at))
    throw new Error("--at is a local time hh:mm (00:00-23:59)");
  if (values["hard-end"] !== undefined && !isLocalTime(values["hard-end"]))
    throw new Error("--hard-end is a local time hh:mm (00:00-23:59)");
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
    home: homedir(),
    socketPathBytes: macSocketPathBytes,
    hardEnd: values["hard-end"] ?? null
  };
  const one = async () => {
    const result = await runOne(options, ports);
    console.info(
      `${result.runId}: ${result.line?.verdict ?? "no line"} ${result.line ? `(rule ${result.line.rule}) ${result.line.reasons.slice(0, 3).join("; ")}` : (result.notLogged ?? "")}`
    );
    return result;
  };
  const skippedPath = join(logDir, "skipped.txt");
  await mkdir(logDir, { recursive: true });
  // Every mode: a signal ends the run in flight as an exception does, then the process exits.
  installSignalHandlers(ports.log, (code) => process.exit(code));
  if (values.nightly) {
    await nightlyLoop(values.at as string, ports, one, skippedPath);
    return 0;
  }
  if (values.at !== undefined && (await atOnce(values.at, ports, skippedPath)).late) return 3;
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
