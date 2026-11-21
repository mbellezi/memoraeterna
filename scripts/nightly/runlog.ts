// The run log of the nightly runs (F6 `exit-runs.md` 3.4, 4 and 6; D48; T194a). `runs.jsonl` holds one
// line per run, written once at its end (or by `recover`) with one `O_APPEND` write and an fsync,
// never edited: no chain, fold or streak. Reading, the duplicate check and the append happen under
// an exclusive lock file (`runs.jsonl.lock`, `wx`). A torn last line (no newline) that is a complete
// valid line gets its newline; any other torn tail goes to `runs.torn` and its run is recovered.
// `exitPassed` reads E1 off the lines; `gateX` is gate X's instrument (checks a-g).
//
// Durability: Node's `fsync` is libuv's `uv_fs_fsync`, which on macOS issues `fcntl(F_FULLFSYNC)`
// (falling back to `F_BARRIERFSYNC`, then `fsync`), so the drive's cache is flushed too.
import { createHash } from "node:crypto";
import {
  closeSync,
  constants,
  fsyncSync,
  ftruncateSync,
  openSync,
  readFileSync,
  readdirSync,
  unlinkSync,
  writeSync
} from "node:fs";
import { lstat, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { mainCheckoutRoot } from "../../e2e/support/slots.ts";
import { parseBar } from "../kpi/bar.ts";
import {
  ancestors,
  identity,
  pidLive,
  processTree,
  runsFromWorktree,
  startResolutionMs,
  type HostProcess
} from "./host.ts";
import { parseLock, releaseLine } from "./lock.ts";
import {
  canonicalJson,
  keyLabel,
  kindOfRunId,
  readPlan,
  recomputeRecord,
  recordLines,
  ruleVerdict,
  runIdPattern,
  shapeGatedIds,
  soakShapeIds,
  verdict,
  withinBarWithMargin,
  type PlanJson,
  type RunKind,
  type RunRule,
  type Verdict
} from "./verdict.ts";

export const runLogName = "runs.jsonl";
export const tornName = "runs.torn";
export const progressName = "progress.json";
export const recordName = "run.json";
export const recoveredName = "recovered.json";

/** `<main checkout>/.cache/f6/nightly` (4: `run.ts`'s default `--log-dir`). */
export function defaultLogDir(cwd: string): string {
  return join(mainCheckoutRoot(cwd), ".cache", "f6", "nightly");
}

export interface RunLogLine {
  id: string;
  kind: RunKind;
  commit: string;
  startedAt: string;
  endedAt: string;
  verdict: Verdict;
  rule: RunRule;
  reasons: string[];
  recovered: boolean;
  /** The record's path relative to the log dir (`X-01/run.json`, `X-01/recovered.json`). */
  record: string;
  recordSha256: string;
}

export class RunLogError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = "RunLogError";
  }
}

const shaPattern = /^[0-9a-f]{40}$/u;
const sha256Pattern = /^[0-9a-f]{64}$/u;
const lineKeys = [
  "id",
  "kind",
  "commit",
  "startedAt",
  "endedAt",
  "verdict",
  "rule",
  "reasons",
  "recovered",
  "record",
  "recordSha256"
] as const;

export function sha256(bytes: string | Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

const isIso = (value: unknown): value is string =>
  typeof value === "string" && Number.isFinite(Date.parse(value));

/** Throws unless `value` is a well-formed line (4's fields, nothing else). */
export function validateLine(value: unknown): RunLogLine {
  const bad = (why: string): never => {
    throw new RunLogError(`run-log line ${JSON.stringify(value).slice(0, 160)}: ${why}`);
  };
  if (value === null || typeof value !== "object" || Array.isArray(value))
    return bad("not an object");
  const line = value as Record<string, unknown>;
  const keys = Object.keys(line).sort();
  if (canonicalJson(keys) !== canonicalJson([...lineKeys].sort()))
    bad(`fields ${keys.join(",")} are not ${[...lineKeys].join(",")}`);
  if (typeof line.id !== "string" || !runIdPattern.test(line.id)) bad("id is not a run id");
  if (line.kind !== kindOfRunId(line.id as string))
    bad(`kind ${String(line.kind)} does not match the id`);
  if (typeof line.commit !== "string" || !shaPattern.test(line.commit))
    bad("commit is not a full sha");
  if (!isIso(line.startedAt) || !isIso(line.endedAt))
    bad("startedAt and endedAt must be ISO instants");
  if (![1, 2, 3, 4, 5].includes(line.rule as number)) bad("rule is not 1-5");
  if (line.verdict !== ruleVerdict[line.rule as RunRule])
    bad(`verdict ${String(line.verdict)} is not rule ${String(line.rule)}'s`);
  if (!Array.isArray(line.reasons) || line.reasons.some((reason) => typeof reason !== "string"))
    bad("reasons must be strings");
  if (typeof line.recovered !== "boolean") bad("recovered must be a boolean");
  if (typeof line.record !== "string" || !line.record.startsWith(`${String(line.id)}/`))
    bad("record must be a path inside the run's folder");
  if (typeof line.recordSha256 !== "string" || !sha256Pattern.test(line.recordSha256))
    bad("recordSha256 is not a sha256");
  return line as unknown as RunLogLine;
}

export interface RunLogRead {
  lines: RunLogLine[];
  /** The bytes after the last newline, when the last line is torn. */
  torn: string | null;
}

/** The log's bytes split at its last newline (bytes, so a line torn inside a character is cut exactly). */
function splitLog(logPath: string): { complete: Buffer; torn: Buffer } | null {
  let bytes: Buffer;
  try {
    bytes = readFileSync(logPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  const end = bytes.lastIndexOf(0x0a);
  return { complete: bytes.subarray(0, end + 1), torn: bytes.subarray(end + 1) };
}

/** Reads the log; a complete line that is not a valid line throws (the log was edited). CRLF is read. */
export function readRunLog(logPath: string): RunLogRead {
  const split = splitLog(logPath);
  if (split === null) return { lines: [], torn: null };
  const text = split.complete.toString("utf8");
  const torn = split.torn.length === 0 ? null : split.torn.toString("utf8");
  const lines = text === "" ? [] : text.slice(0, -1).split("\n");
  return {
    lines: lines.map((raw, index) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw.replace(/\r$/u, ""));
      } catch {
        throw new RunLogError(`${logPath}:${index + 1} is not JSON: ${raw.slice(0, 120)}`);
      }
      return validateLine(parsed);
    }),
    torn
  };
}

function fsyncDirectory(path: string): void {
  const fd = openSync(path, "r");
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function appendBytes(path: string, buffer: Buffer): void {
  const fd = openSync(path, constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT, 0o644);
  try {
    const written = writeSync(fd, buffer);
    if (written !== buffer.length)
      throw new RunLogError(`short write to ${path} (${written} of ${buffer.length} bytes)`);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

/**
 * The torn-line rule (4; S5). A tail that is a complete valid line lacking only its newline gets
 * the newline (the line stays: dropping a red line would hide it). Any other tail is appended to
 * `runs.torn` (fsynced), then the log is cut back to its last newline. Returns what was done.
 */
export function repairTornTail(
  logPath: string
):
  { action: "none" } | { action: "newline-added"; id: string } | { action: "moved"; torn: string } {
  const split = splitLog(logPath);
  if (split === null || split.torn.length === 0) return { action: "none" };
  const text = split.torn.toString("utf8");
  let complete: RunLogLine | null;
  try {
    complete = validateLine(JSON.parse(text.replace(/\r$/u, "")));
  } catch {
    complete = null;
  }
  if (complete !== null) {
    appendBytes(logPath, Buffer.from("\n"));
    return { action: "newline-added", id: complete.id };
  }
  appendBytes(join(dirname(logPath), tornName), Buffer.concat([split.torn, Buffer.from("\n")]));
  const fd = openSync(logPath, "r+");
  try {
    ftruncateSync(fd, split.complete.length);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  return { action: "moved", torn: text };
}

/** `runs.jsonl.lock`: held (created with `wx`) while the log is read, checked and appended (S12). */
export const logLockSuffix = ".lock";

function takeLogLock(logPath: string): () => void {
  const lockPath = `${logPath}${logLockSuffix}`;
  let fd: number;
  try {
    fd = openSync(lockPath, "wx", 0o644);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      let holder: string;
      try {
        holder = readFileSync(lockPath, "utf8").trim();
      } catch {
        holder = "unreadable";
      }
      throw new RunLogError(
        `${lockPath} is held (${holder}); another append or recover is running, or one died: remove it only when none is live`
      );
    }
    throw error;
  }
  try {
    writeSync(fd, `pid ${process.pid} ${new Date().toISOString()}\n`);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  return () => unlinkSync(lockPath);
}

export function withLogLock<T>(logPath: string, body: () => T): T {
  const release = takeLogLock(logPath);
  try {
    return body();
  } finally {
    release();
  }
}

export async function withLogLockAsync<T>(logPath: string, body: () => Promise<T>): Promise<T> {
  const release = takeLogLock(logPath);
  try {
    return await body();
  } finally {
    release();
  }
}

/** The append itself, for a caller that already holds the log lock. */
function appendUnlocked(logPath: string, line: RunLogLine): void {
  const valid = validateLine(line);
  const ordered = Object.fromEntries(lineKeys.map((key) => [key, valid[key]]));
  const text = `${JSON.stringify(ordered)}\n`;
  if (text.slice(0, -1).includes("\n")) throw new RunLogError("a line must not contain a newline");
  const current = readRunLog(logPath);
  if (current.torn !== null)
    throw new RunLogError(
      `${logPath} ends in a torn line; repair it (repairTornTail) and recover its run first`
    );
  if (current.lines.some((existing) => existing.id === valid.id))
    throw new RunLogError(`${valid.id} already has its line in ${logPath}`);
  appendBytes(logPath, Buffer.from(text, "utf8"));
  fsyncDirectory(dirname(logPath));
}

/**
 * Appends one line under the log lock: one `O_APPEND` write of the whole line and its newline,
 * then fsync. Refuses a torn log and a run id that already has its line (written once).
 */
export function appendRunLine(logPath: string, line: RunLogLine): void {
  withLogLock(logPath, () => appendUnlocked(logPath, line));
}

/** E1 on the lines (4): two green exit runs on `commit` and no red line of any kind on it. */
export function exitPassed(lines: readonly RunLogLine[], commit: string): boolean {
  return exitTally(lines, commit).passed;
}

export function exitTally(
  lines: readonly RunLogLine[],
  commit: string
): { passed: boolean; greens: string[]; reds: string[] } {
  if (!shaPattern.test(commit)) throw new RunLogError(`${commit} is not a full commit sha`);
  const onCommit = lines.filter((line) => line.commit === commit);
  const reds = onCommit.filter((line) => line.verdict === "red").map((line) => line.id);
  const greens = [
    ...new Set(
      onCommit
        .filter((line) => line.kind === "exit" && line.verdict === "green")
        .map((line) => line.id)
    )
  ];
  return { passed: reds.length === 0 && greens.length >= 2, greens, reds };
}

// ---------------------------------------------------------------------------------------------
// Run folders: progress and records.

export interface Progress {
  schema: "memora-nightly-progress/v1";
  runId: string;
  kind: RunKind;
  commit: string;
  pid: number;
  startedAt: string;
  /** Ruling 6: the build's state; a runner that died with it `started` is red when recovered. */
  build: "not-started" | "started" | "done";
  locked: boolean;
  /** Each step's id, written before it starts (3.4). */
  steps: string[];
}

function validateProgress(value: unknown, where: string): Progress {
  const bad = (why: string): never => {
    throw new RunLogError(`${where}: ${why}`);
  };
  if (value === null || typeof value !== "object" || Array.isArray(value))
    return bad("not an object");
  const progress = value as Record<string, unknown>;
  if (progress.schema !== "memora-nightly-progress/v1")
    bad("schema is not memora-nightly-progress/v1");
  if (typeof progress.runId !== "string" || !runIdPattern.test(progress.runId))
    bad("runId is not a run id");
  if (progress.kind !== kindOfRunId(progress.runId as string))
    bad("kind does not match the run id");
  if (typeof progress.commit !== "string" || !shaPattern.test(progress.commit))
    bad("commit is not a full sha");
  if (!Number.isInteger(progress.pid) || (progress.pid as number) <= 0) bad("pid is not a pid");
  if (!isIso(progress.startedAt)) bad("startedAt is not an ISO instant");
  if (!["not-started", "started", "done"].includes(progress.build as string))
    bad("build must be not-started, started or done");
  if (typeof progress.locked !== "boolean") bad("locked is not a boolean");
  if (
    !Array.isArray(progress.steps) ||
    progress.steps.some((step) => typeof step !== "string" || step === "")
  )
    bad("steps must be step ids");
  if (progress.build !== "done" && (progress.steps as string[]).length > 0)
    bad("a step started before the build was done");
  return progress as unknown as Progress;
}

/** Writes JSON by rename (temporary file, fsync, rename, directory fsync); returns its sha256. */
export async function writeJsonByRename(path: string, value: unknown): Promise<string> {
  await mkdir(dirname(path), { recursive: true });
  const text = `${JSON.stringify(value, null, 2)}\n`;
  const temporary = `${path}.tmp-${process.pid}`;
  await writeFile(temporary, text);
  const fd = openSync(temporary, "r");
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  await rename(temporary, path);
  fsyncDirectory(dirname(path));
  return sha256(text);
}

/** `progress.json` (3.4), by rename. */
export async function writeProgress(runFolder: string, progress: Progress): Promise<void> {
  validateProgress(progress, join(runFolder, progressName));
  await writeJsonByRename(join(runFolder, progressName), progress);
}

/** null when the folder has none; a malformed one throws. */
export function readProgress(runFolder: string): Progress | null {
  const path = join(runFolder, progressName);
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new RunLogError(`${path} is not JSON`);
  }
  return validateProgress(parsed, path);
}

export interface RecordFile {
  sha256: string;
  json: unknown;
  /** Set when the file is not JSON. */
  error: string | null;
}

export interface RunFolder {
  runId: string;
  progress: Progress | null;
  progressError: string | null;
  /** `run.json` and `recovered.json`, by file name. */
  records: Record<string, RecordFile>;
}

/** Every run folder of a log dir (named like a run id), with its progress and records. */
export function loadRunFolders(logDir: string): RunFolder[] {
  let names: string[];
  try {
    names = readdirSync(logDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && runIdPattern.test(entry.name))
      .map((entry) => entry.name)
      .sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  return names.map((runId) => {
    const folder = join(logDir, runId);
    let progress: Progress | null;
    let progressError: string | null = null;
    try {
      progress = readProgress(folder);
      if (progress !== null && progress.runId !== runId)
        throw new RunLogError(`${folder}/${progressName} names ${progress.runId}, not ${runId}`);
    } catch (error) {
      progress = null;
      progressError = (error as Error).message;
    }
    const records: Record<string, RecordFile> = {};
    for (const name of [recordName, recoveredName]) {
      let bytes: Buffer;
      try {
        bytes = readFileSync(join(folder, name));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
        throw error;
      }
      let json: unknown = null;
      let parseError: string | null = null;
      try {
        json = JSON.parse(bytes.toString("utf8"));
      } catch (error) {
        parseError = (error as Error).message;
      }
      records[name] = { sha256: sha256(bytes), json, error: parseError };
    }
    return { runId, progress, progressError, records };
  });
}

// ---------------------------------------------------------------------------------------------
// The shape flag and the registered part (5.1, 6 (g)).

/** 5.1's margin: in bar with 10 % to spare. */
export const soakStyleShapeMargin = 0.1;

const asObject = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

/**
 * What one informational record says of `soakStyleShapeGating` (5.1, ruling 7): null (undecided)
 * unless the run ran and its soak-style step's units are all `done`; then true iff each soak-style
 * shape and Unsorted line its plan places is measured and in bar with a 10 % margin (mean depth ≤
 * 4.05, internal nodes at 4-9 children ≥ 88 %, 0 single-child chains, Unsorted ≤ 1.8 %), judged on
 * the collector's bar type.
 */
export function soakStyleShapeGatingFromRecord(record: unknown): boolean | null {
  const value = asObject(record);
  if (
    value === null ||
    typeof value.runId !== "string" ||
    kindOfRunId(value.runId) !== "informational"
  )
    throw new RunLogError("the shape flag comes from an informational run's record");
  if (value.recovered !== false || value.refused !== null) return null;
  const plan = readPlan(value.plan, `${value.runId} record.plan`);
  const shape = plan.steps.flatMap((step) =>
    step.kpis.filter((kpi) => soakShapeIds.has(kpi.id)).map((kpi) => ({ step, kpi }))
  );
  if (shape.length === 0)
    throw new RunLogError(`${value.runId}'s plan places no soak-style shape or Unsorted KPI`);
  const stepIds = new Set(shape.map(({ step }) => step.id));
  if (stepIds.size !== 1)
    throw new RunLogError("the soak-style shape KPIs span more than one step");
  const stepId = [...stepIds][0];
  const steps = Array.isArray(value.steps) ? (value.steps as unknown[]).map(asObject) : [];
  const stepRecord = steps.find((step) => step?.id === stepId);
  if (!stepRecord || stepRecord.started !== true || !Array.isArray(stepRecord.units)) return null;
  const units = (stepRecord.units as unknown[]).map(asObject);
  if (units.length === 0 || units.some((unit) => unit?.state !== "done")) return null;
  const lines = recordLines(value.kpis);
  return shape.every(({ step, kpi }) => {
    const line = lines.find(
      (candidate) =>
        candidate.id === kpi.id && candidate.profile === kpi.profile && candidate.step === step.id
    );
    return (
      line !== undefined &&
      line.status === "measured" &&
      withinBarWithMargin(parseBar(line.bar), line.value, soakStyleShapeMargin)
    );
  });
}

function recordOfLine(
  line: RunLogLine,
  folders: readonly RunFolder[]
): Record<string, unknown> | null {
  const file = folders.find((folder) => folder.runId === line.id)?.records[
    line.record.slice(line.id.length + 1)
  ];
  if (file === undefined || file.error !== null || file.sha256 !== line.recordSha256) return null;
  return asObject(file.json);
}

/** Ruling 7: the first informational run in log order whose record decides the flag; null if none yet. */
export function decideSoakStyleShapeGating(
  log: RunLogRead,
  folders: readonly RunFolder[]
): { value: boolean | null; decidedBy: string | null } {
  for (const line of log.lines) {
    if (line.kind !== "informational") continue;
    const record = recordOfLine(line, folders);
    if (record === null) continue;
    const value = soakStyleShapeGatingFromRecord(record);
    if (value !== null) return { value, decidedBy: line.id };
  }
  return { value: null, decidedBy: null };
}

/**
 * The bar, unit and table gating of every KPI line of a record, by key. A shape or Unsorted id's
 * gating is left out: `soakStyleShapeGating` decides it, and gate X compares that apart.
 */
export function lineBars(record: unknown): Record<string, string> {
  const value = asObject(record);
  const out: Record<string, string> = {};
  for (const line of recordLines(value?.kpis))
    out[keyLabel(line)] =
      `${line.bar} ${line.unit}${shapeGatedIds.has(line.id) ? "" : ` gating=${line.gating}`}`;
  return out;
}

/**
 * The registered part of a plan (6 (g), spec 3.8, ruling 10): every step's id, gating and timing
 * flags, profile, units and fatal-job declaration, every KPI key it places with its unit and its
 * declared gating, and `hardEndOverrunFactor`. Left out, so free to change: a step's command,
 * argv, environment and timeout, the calibrated values (5.1, `longestInformationalMs` included)
 * and documentation fields. Bars and table gating are compared on the records' lines (`lineBars`).
 */
export function registeredPart(plan: PlanJson): {
  steps: Record<string, unknown>;
  hardEndOverrunFactor: number;
} {
  const steps: Record<string, unknown> = {};
  for (const step of plan.steps)
    steps[step.id] = {
      gating: step.gating,
      timing: step.timing,
      profile: step.profile,
      units: step.units ?? [step.id],
      fatalJobs: step.fatalJobs ?? null,
      kpis: step.kpis
        .map(
          (kpi) =>
            `${kpi.id}|${kpi.profile ?? "-"}|${kpi.gatingUnit ?? "-"}|${kpi.gating === undefined ? "-" : String(kpi.gating)}`
        )
        .sort()
    };
  return { steps, hardEndOverrunFactor: plan.hardEndOverrunFactor };
}

function registeredDifferences(final: PlanJson, i01: PlanJson): string[] {
  const one = registeredPart(final);
  const two = registeredPart(i01);
  const out: string[] = [];
  for (const id of [...new Set([...Object.keys(one.steps), ...Object.keys(two.steps)])].sort()) {
    if (!(id in one.steps)) out.push(`step ${id} is in I-01's plan only`);
    else if (!(id in two.steps)) out.push(`step ${id} is not in I-01's plan`);
    else {
      const finalEntry = one.steps[id] as Record<string, unknown>;
      const i01Entry = two.steps[id] as Record<string, unknown>;
      for (const field of Object.keys(finalEntry))
        if (canonicalJson(finalEntry[field]) !== canonicalJson(i01Entry[field]))
          out.push(
            `step ${id}: ${field} ${canonicalJson(i01Entry[field])} at I-01, ${canonicalJson(finalEntry[field])} now`
          );
    }
  }
  if (one.hardEndOverrunFactor !== two.hardEndOverrunFactor)
    out.push(
      `hardEndOverrunFactor ${two.hardEndOverrunFactor} at I-01, ${one.hardEndOverrunFactor} now`
    );
  return out;
}

function barDifferences(final: Record<string, string>, i01: Record<string, string>): string[] {
  const out: string[] = [];
  for (const key of [...new Set([...Object.keys(final), ...Object.keys(i01)])].sort())
    if (final[key] !== i01[key])
      out.push(`KPI ${key}: ${i01[key] ?? "absent"} at I-01, ${final[key] ?? "absent"} now`);
  return out;
}

export interface RegisteredAtI01 {
  /** I-01's commit's `plan.json`. */
  plan: PlanJson;
  /** Ruling 7: what the first informational run with a done soak-style unit gives; null = undecided. */
  soakStyleShapeGating: boolean | null;
  /** The bars, units and table gating of the first informational ran record's lines (`lineBars`). */
  lineBars: Record<string, string>;
}

/** The registered values from the log: I-01's commit's plan, the decided flag, the first ran informational record's bars. */
export function registeredFromLog(
  i01Plan: PlanJson,
  log: RunLogRead,
  folders: readonly RunFolder[]
): RegisteredAtI01 {
  const decided = decideSoakStyleShapeGating(log, folders);
  let bars: Record<string, string> = {};
  for (const line of log.lines) {
    if (line.kind !== "informational") continue;
    const record = recordOfLine(line, folders);
    if (record === null || record.recovered !== false || record.refused !== null) continue;
    bars = lineBars(record);
    break;
  }
  return { plan: i01Plan, soakStyleShapeGating: decided.value, lineBars: bars };
}

// ---------------------------------------------------------------------------------------------
// Gate X (6).

export type GateCheckId = "a" | "b" | "c" | "d" | "e" | "f" | "g";
export interface GateCheck {
  ok: boolean;
  reasons: string[];
}
export interface GateXResult {
  passed: boolean;
  checks: Record<GateCheckId, GateCheck>;
}

/** S7: a record's started steps against its folder's `progress.json`. */
function progressProblems(
  line: RunLogLine,
  record: Record<string, unknown>,
  folder: RunFolder | undefined
): string[] {
  const progress = folder?.progress ?? null;
  if (record.recovered === true) {
    if (progress === null)
      return record.progress === null
        ? []
        : [`${line.id}: recovered.json names a progress its folder lacks`];
    const out: string[] = [];
    if (canonicalJson(record.progress) !== canonicalJson(progress))
      out.push(`${line.id}: recovered.json's progress is not the folder's progress.json`);
    if ((record.startedStep ?? null) !== (progress.steps.at(-1) ?? null))
      out.push(`${line.id}: recovered.json's startedStep is not progress.json's last step`);
    if (record.buildInterrupted !== (progress.build === "started"))
      out.push(
        `${line.id}: recovered.json's buildInterrupted disagrees with progress.json's build`
      );
    return out;
  }
  if (record.refused !== null && record.refused !== undefined)
    return progress !== null && progress.steps.length > 0
      ? [
          `${line.id}: a refused run whose progress.json names started steps (${progress.steps.join(", ")})`
        ]
      : [];
  if (progress === null)
    return [
      `${line.id}: a run that ran has no readable progress.json (${folder?.progressError ?? "absent"})`
    ];
  const started = (Array.isArray(record.steps) ? (record.steps as unknown[]) : [])
    .map(asObject)
    .filter((step) => step?.started === true)
    .map((step) => String(step?.id));
  if (
    canonicalJson([...new Set(started)].sort()) !==
    canonicalJson([...new Set(progress.steps)].sort())
  )
    return [
      `${line.id}: started steps ${started.join(", ")} are not progress.json's ${progress.steps.join(", ")}`
    ];
  return [];
}

const provisioningOf = (record: Record<string, unknown> | undefined): string | null =>
  record === undefined ||
  record.provisioned === undefined ||
  record.bases === undefined ||
  record.cassettes === undefined
    ? null
    : canonicalJson({
        provisioned: record.provisioned,
        bases: record.bases,
        cassettes: record.cassettes
      });

/**
 * Gate X (6) on the whole read log (ruling 9): (a) `exitPassed`; (b) every line on the commit
 * recomputed from its record (sha256, run, kind, commit, the record's own verdict, its progress),
 * no duplicate id, no torn tail; (c) the greens built the commit; (d) two greens share one
 * provisioning with no line of another provisioning between them; (e) every run folder of the
 * commit has its line; (f) no line of any kind on it is red; (g) each green's registered plan and
 * line bars equal I-01's, and `soakStyleShapeGating` is decided and equals what the records give.
 */
export function gateX(
  log: RunLogRead,
  records: readonly RunFolder[],
  commit: string,
  registeredAtI01: RegisteredAtI01
): GateXResult {
  if (!shaPattern.test(commit)) throw new RunLogError(`${commit} is not a full commit sha`);
  const { lines } = log;
  const checks = {} as Record<GateCheckId, GateCheck>;
  const onCommit = lines.filter((line) => line.commit === commit);
  const tally = exitTally(lines, commit);
  checks.a = {
    ok: tally.passed,
    reasons: tally.passed
      ? [`greens ${tally.greens.join(", ")}`]
      : [
          `${tally.greens.length} green exit run(s) on the commit (${tally.greens.join(", ") || "none"})` +
            (tally.reds.length > 0 ? `; red: ${tally.reds.join(", ")}` : "")
        ]
  };

  const folderById = new Map(records.map((folder) => [folder.runId, folder]));
  const recordOf = new Map<string, Record<string, unknown>>();
  const b: string[] = [];
  if (log.torn !== null)
    b.push(`the log ends in a torn line (${log.torn.slice(0, 80)}): repair it and recover its run`);
  const ids = lines.map((line) => line.id);
  for (const id of new Set(ids.filter((value, index) => ids.indexOf(value) !== index)))
    b.push(`${id} has more than one line`);
  for (const line of onCommit) {
    const name = line.record.slice(line.id.length + 1);
    const folder = folderById.get(line.id);
    const file = folder?.records[name];
    if (file === undefined) {
      b.push(`${line.id}: its record ${line.record} is missing`);
      continue;
    }
    if (file.sha256 !== line.recordSha256) {
      b.push(`${line.id}: ${line.record} is not the record the line names (sha256 differs)`);
      continue;
    }
    if (file.error !== null) {
      b.push(`${line.id}: ${line.record} is not JSON (${file.error})`);
      continue;
    }
    const record = asObject(file.json);
    if (
      record === null ||
      record.runId !== line.id ||
      record.commit !== line.commit ||
      record.kind !== line.kind
    ) {
      b.push(`${line.id}: ${line.record} names another run, kind or commit`);
      continue;
    }
    try {
      const result = recomputeRecord(record);
      const problems = progressProblems(line, record, folder);
      if (result.verdict !== line.verdict || result.rule !== line.rule)
        b.push(
          `${line.id}: the line reads ${line.verdict} (rule ${line.rule}); its record gives ${result.verdict} (rule ${result.rule})`
        );
      else if (record.recovered !== line.recovered)
        b.push(
          `${line.id}: recovered ${String(record.recovered)} in the record, ${String(line.recovered)} in the line`
        );
      else if (
        record.recovered === false &&
        (record.verdict !== line.verdict || record.rule !== line.rule)
      )
        b.push(`${line.id}: the record's own verdict differs from its line`);
      else if (problems.length > 0) b.push(...problems);
      else recordOf.set(line.id, record);
    } catch (error) {
      b.push(`${line.id}: its record cannot be recomputed: ${(error as Error).message}`);
    }
  }
  checks.b = { ok: b.length === 0, reasons: b };

  const greens = onCommit.filter((line) => line.kind === "exit" && line.verdict === "green");
  const c: string[] = [];
  for (const line of greens) {
    const record = recordOf.get(line.id);
    const observed = asObject(record?.observed);
    if (record === undefined) c.push(`${line.id}: no recomputed record`);
    else if (record.commit !== commit || observed?.commit !== commit)
      c.push(
        `${line.id}: built ${String(record.commit)} with HEAD ${String(observed?.commit)}, not ${commit}`
      );
  }
  if (greens.length < 2) c.push(`${greens.length} green exit run(s): two must have built it`);
  checks.c = { ok: c.length === 0, reasons: c };

  // (d), ruling 8: two greens of one provisioning with no line of another provisioning between them.
  const pairs: string[] = [];
  for (let i = 0; i < greens.length; i += 1) {
    const first = greens[i] as RunLogLine;
    const key = provisioningOf(recordOf.get(first.id));
    if (key === null) continue;
    for (let j = i + 1; j < greens.length; j += 1) {
      const second = greens[j] as RunLogLine;
      if (provisioningOf(recordOf.get(second.id)) !== key) continue;
      const from = lines.indexOf(first);
      const to = lines.indexOf(second);
      const between = lines.slice(from + 1, to).filter((line) => line.commit === commit);
      const other = between.find((line) => {
        const record = recordOf.get(line.id) ?? recordOfLine(line, records) ?? undefined;
        const theirs = provisioningOf(record);
        return theirs !== null && theirs !== key;
      });
      if (other === undefined) pairs.push(`${first.id}, ${second.id}`);
    }
  }
  checks.d =
    pairs.length > 0
      ? { ok: true, reasons: [`one provisioning: ${pairs.join("; ")}`] }
      : {
          ok: false,
          reasons: [
            "no two greens share one provisioning without a line of another provisioning between them"
          ]
        };

  // (e), ruling 9: every run folder of the commit has its line; a folder whose commit cannot be read fails.
  const logged = new Set(lines.map((line) => line.id));
  const e: string[] = [];
  for (const folder of records) {
    if (logged.has(folder.runId)) continue;
    const json =
      asObject(folder.records[recordName]?.json) ?? asObject(folder.records[recoveredName]?.json);
    const folderCommit =
      (typeof json?.commit === "string" ? json.commit : undefined) ??
      folder.progress?.commit ??
      null;
    const kind = kindOfRunId(folder.runId);
    if (folderCommit === null)
      e.push(
        `${folder.runId} (${kind}): a run folder whose commit cannot be read (${folder.progressError ?? "no progress or record"}) and has no line`
      );
    else if (folderCommit === commit)
      e.push(`${folder.runId} (${kind}): a run folder of the commit without its line (recover it)`);
  }
  if (log.torn !== null) e.push("the torn last line is a run without its line");
  checks.e = { ok: e.length === 0, reasons: e };

  const reds = onCommit.filter((line) => line.verdict === "red");
  checks.f = {
    ok: reds.length === 0,
    reasons: reds.map((line) => `${line.id} (${line.kind}) is red: ${line.reasons.join("; ")}`)
  };

  const g: string[] = [];
  let i01Plan: PlanJson | null = null;
  try {
    i01Plan = readPlan(registeredAtI01.plan, "I-01 plan");
  } catch (error) {
    g.push(`I-01's plan cannot be read: ${(error as Error).message}`);
  }
  if (typeof registeredAtI01.soakStyleShapeGating !== "boolean")
    g.push(
      "soakStyleShapeGating is undecided: no informational run has ended its soak-style step yet"
    );
  if (Object.keys(registeredAtI01.lineBars ?? {}).length === 0)
    g.push("no informational ran record gives the registered bars");
  for (const line of greens) {
    const record = recordOf.get(line.id);
    if (record === undefined || i01Plan === null) continue;
    let plan: PlanJson;
    try {
      plan = readPlan(record.plan, `${line.id} plan`);
    } catch (error) {
      g.push(`${line.id}: ${(error as Error).message}`);
      continue;
    }
    for (const difference of registeredDifferences(plan, i01Plan))
      g.push(`${line.id}: ${difference}`);
    if (Object.keys(registeredAtI01.lineBars ?? {}).length > 0)
      for (const difference of barDifferences(lineBars(record), registeredAtI01.lineBars))
        g.push(`${line.id}: ${difference}`);
    if (plan.soakStyleShapeGating !== registeredAtI01.soakStyleShapeGating)
      g.push(
        `${line.id}: soakStyleShapeGating ${String(plan.soakStyleShapeGating)}, but the records give ${String(registeredAtI01.soakStyleShapeGating)}`
      );
  }
  if (greens.length === 0) g.push("no green exit run to compare");
  checks.g = { ok: g.length === 0, reasons: g };

  return { passed: Object.values(checks).every((check) => check.ok), checks };
}

// ---------------------------------------------------------------------------------------------
// Recovery (3.4): a run folder with no log line and no live process.

export interface ProcessApi {
  rows: () => readonly HostProcess[];
  /** `process.kill(pid, 0)`: EPERM is alive (`realIsAlive`). */
  isAlive: (pid: number) => boolean;
  signal: (pid: number, signal: "SIGTERM" | "SIGKILL") => void;
  sleep: (ms: number) => Promise<void>;
}

export interface RecoverOptions {
  runId: string;
  logDir: string;
  lockPath: string;
  runnerWorktree: string;
  processes: ProcessApi;
  bootTimeMs: number;
  /** The recovering process (its tree and launchers are never killed). */
  selfPid: number;
  now: () => number;
  /** Commit and start when the folder has no `progress.json` (the run died before writing it). */
  fallback?: { commit: string; startedAt: string };
  /** SIGTERM, then SIGKILL after this long (3.1: 30 s). */
  killGraceMs?: number;
}

export interface RecoverResult {
  line: RunLogLine;
  killed: string[];
  lock: "removed" | "absent" | "not-ours" | "extra-lines";
  torn: ReturnType<typeof repairTornTail>;
}

/** `recover` found processes it cannot prove the run's or not: it killed nothing and wrote nothing. */
export class RecoverAmbiguityError extends RunLogError {
  public readonly ambiguous: string[];
  public constructor(ambiguous: string[]) {
    super(
      `recover stopped: ${ambiguous.length} process(es) run code of the runner worktree but cannot be proven the run's (an unreadable start, or one outside the run's window); nothing was killed or written:\n  ${ambiguous.join("\n  ")}`
    );
    this.name = "RecoverAmbiguityError";
    this.ambiguous = ambiguous;
  }
}

/**
 * C1's leftover set of a dead run (B3): processes running code of the runner worktree (its
 * executable, or an interpreter's script, inside it), outside the recovering process's tree, with
 * a readable start between the run's start (minus 1 s) and the later of its lock line's and its
 * progress's mtime (plus 1 s), and their descendants with a readable start. Anything else running
 * code of the worktree is ambiguous.
 */
export function leftoverSet(input: {
  rows: readonly HostProcess[];
  runnerWorktree: string;
  selfPid: number;
  runStartMs: number;
  windowEndMs: number;
}): { kill: HostProcess[]; ambiguous: string[] } {
  const own = new Set([
    ...processTree(input.rows, input.selfPid),
    ...ancestors(input.rows, input.selfPid)
  ]);
  const lower = input.runStartMs - startResolutionMs;
  const upper = input.windowEndMs + startResolutionMs;
  const candidates = input.rows.filter(
    (row) => !own.has(row.pid) && runsFromWorktree(row.command, input.runnerWorktree)
  );
  const confirmed = candidates.filter(
    (row) => row.startedAtMs !== null && row.startedAtMs >= lower && row.startedAtMs <= upper
  );
  const kill = new Map<number, HostProcess>(confirmed.map((row) => [row.pid, row]));
  const ambiguous = new Map<number, string>();
  for (const row of confirmed)
    for (const pid of processTree(input.rows, row.pid)) {
      if (own.has(pid) || kill.has(pid)) continue;
      const child = input.rows.find((candidate) => candidate.pid === pid) as HostProcess;
      if (child.startedAtMs !== null && child.startedAtMs >= lower) kill.set(pid, child);
      else ambiguous.set(pid, identity(child));
    }
  for (const row of candidates) if (!kill.has(row.pid)) ambiguous.set(row.pid, identity(row));
  return { kill: [...kill.values()], ambiguous: [...ambiguous.values()] };
}

async function mtimeOrNull(path: string): Promise<number | null> {
  try {
    return (await lstat(path)).mtimeMs;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

/**
 * `run.ts recover <run-id>` (3.4): refuses a live run; under the log lock, repairs a torn tail,
 * refuses a run that has its line, stops on an ambiguous process, kills the leftover set, removes
 * the run's lock line and appends the line: red (rule 1) if a step started or the build was
 * started and not done, else inconclusive `no-step-started`; it reads no tally.
 */
export async function recover(options: RecoverOptions): Promise<RecoverResult> {
  const { runId } = options;
  const kind = kindOfRunId(runId);
  const logPath = join(options.logDir, runLogName);
  const runFolder = join(options.logDir, runId);
  const progress = readProgress(runFolder);
  if (progress !== null && progress.runId !== runId)
    throw new RunLogError(`${runFolder}/${progressName} names ${progress.runId}, not ${runId}`);
  const commit = progress?.commit ?? options.fallback?.commit;
  const startedAt = progress?.startedAt ?? options.fallback?.startedAt;
  if (commit === undefined || startedAt === undefined)
    throw new RunLogError(`${runFolder} has no ${progressName}: pass the run's commit and start`);
  if (!shaPattern.test(commit)) throw new RunLogError(`${commit} is not a full commit sha`);
  const startMs = Date.parse(startedAt);

  // No live process (3.4): the runner's pid, from its progress or its lock line, is gone, or its
  // readable start proves it reused. A pid `ps` hides but `kill -0` finds is live.
  const rows = options.processes.rows();
  const live = (pid: number) =>
    pidLive(pid, {
      rows,
      isAlive: options.processes.isAlive,
      bootTimeMs: options.bootTimeMs,
      notAfterMs: startMs
    });
  if (progress !== null && live(progress.pid))
    throw new RunLogError(`${runId}'s runner pid ${progress.pid} is live`);
  const lockStatus = await mtimeOrNull(options.lockPath);
  let lock: ReturnType<typeof parseLock> | null = null;
  if (lockStatus !== null && !(await lstat(options.lockPath)).isSymbolicLink())
    lock = parseLock(await readFile(options.lockPath, "utf8"));
  const ownsLock = lock?.owner === `nightly:${runId}`;
  if (ownsLock && lock?.pid !== null && lock?.pid !== undefined && live(lock.pid))
    throw new RunLogError(`${runId}'s lock holder pid ${lock.pid} is live`);

  return withLogLockAsync(logPath, async () => {
    const torn = repairTornTail(logPath);
    if (readRunLog(logPath).lines.some((line) => line.id === runId))
      throw new RunLogError(`${runId} already has its line: nothing to recover`);

    const progressMtime = await mtimeOrNull(join(runFolder, progressName));
    const windowEndMs = Math.max(
      startMs,
      ownsLock && lockStatus !== null ? lockStatus : Number.NEGATIVE_INFINITY,
      progressMtime ?? Number.NEGATIVE_INFINITY
    );
    const { kill, ambiguous } = leftoverSet({
      rows,
      runnerWorktree: options.runnerWorktree,
      selfPid: options.selfPid,
      runStartMs: startMs,
      windowEndMs
    });
    if (ambiguous.length > 0) throw new RecoverAmbiguityError(ambiguous);
    const killed: string[] = [];
    for (const row of kill) {
      options.processes.signal(row.pid, "SIGTERM");
      killed.push(`SIGTERM ${identity(row)}`);
    }
    if (kill.length > 0) {
      await options.processes.sleep(options.killGraceMs ?? 30_000);
      const after = options.processes.rows();
      for (const row of kill) {
        // The same process: same pid and the same readable start (never SIGKILL on an unread start).
        if (
          row.startedAtMs !== null &&
          after.some((other) => other.pid === row.pid && other.startedAtMs === row.startedAtMs)
        ) {
          options.processes.signal(row.pid, "SIGKILL");
          killed.push(`SIGKILL ${row.pid}`);
        }
      }
    }

    const lockResult: RecoverResult["lock"] =
      lock === null
        ? "absent"
        : ownsLock
          ? await releaseLine(options.lockPath, lock.first)
          : "not-ours";

    const startedStep =
      progress === null || progress.steps.length === 0 ? null : (progress.steps.at(-1) ?? null);
    const buildInterrupted = progress?.build === "started";
    const endedAt = new Date(options.now()).toISOString();
    const recordValue = {
      schema: "memora-nightly/v1",
      runId,
      kind,
      commit,
      recovered: true,
      startedStep,
      buildInterrupted,
      startedAt,
      recoveredAt: endedAt,
      progress,
      killed,
      lock: lockResult,
      torn
    };
    const recordSha256 = await writeJsonByRename(join(runFolder, recoveredName), recordValue);
    const result = verdict({ outcome: "recovered", startedStep, buildInterrupted }, 1);
    const line: RunLogLine = {
      id: runId,
      kind,
      commit,
      startedAt,
      endedAt,
      verdict: result.verdict,
      rule: result.rule,
      reasons: result.reasons,
      recovered: true,
      record: `${runId}/${recoveredName}`,
      recordSha256
    };
    appendUnlocked(logPath, line);
    return { line, killed, lock: lockResult, torn };
  });
}
