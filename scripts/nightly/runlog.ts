// The run log of the nightly runs (F6 `exit-runs.md` 3.4, 4 and 6; D48; T194a). `runs.jsonl` holds one
// line per run, written once at its end (or by `recover`) with one `O_APPEND` write and an fsync,
// never edited: no chain, fold or streak. A torn last line (no newline) goes to `runs.torn` and its
// run is recovered. `exitPassed` reads E1 off the lines; `gateX` is gate X's instrument (checks a-g).
import { createHash } from "node:crypto";
import {
  closeSync,
  constants,
  fsyncSync,
  ftruncateSync,
  openSync,
  readFileSync,
  readdirSync,
  writeSync
} from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { mainCheckoutRoot } from "../../e2e/support/slots.ts";
import { ancestors, isLive, processTree, type HostProcess } from "./host.ts";
import { parseLock, releaseLine } from "./lock.ts";
import {
  canonicalJson,
  kindOfRunId,
  parseBar,
  readPlan,
  recomputeRecord,
  ruleVerdict,
  runIdPattern,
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

/** Reads the log; a complete line that is not a valid line throws (the log was edited). */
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
        parsed = JSON.parse(raw);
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

/**
 * The torn-line rule (4): the bytes after the last newline are appended to `runs.torn` (fsynced),
 * then the log is cut back to its last newline. Returns the torn bytes, or null when none.
 */
export function repairTornTail(logPath: string): string | null {
  const split = splitLog(logPath);
  if (split === null || split.torn.length === 0) return null;
  const tornPath = join(dirname(logPath), tornName);
  const tornFd = openSync(
    tornPath,
    constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT,
    0o644
  );
  try {
    const buffer = Buffer.concat([split.torn, Buffer.from("\n")]);
    if (writeSync(tornFd, buffer) !== buffer.length)
      throw new RunLogError(`short write to ${tornPath}`);
    fsyncSync(tornFd);
  } finally {
    closeSync(tornFd);
  }
  const fd = openSync(logPath, "r+");
  try {
    ftruncateSync(fd, split.complete.length);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  return split.torn.toString("utf8");
}

/**
 * Appends one line: one `O_APPEND` write of the whole line and its newline, then fsync. Refuses a
 * torn log (repair it first) and a run id that already has its line (written once).
 */
export function appendRunLine(logPath: string, line: RunLogLine): void {
  const valid = validateLine(line);
  const ordered = Object.fromEntries(lineKeys.map((key) => [key, valid[key]]));
  const text = `${JSON.stringify(ordered)}\n`;
  if (text.slice(0, -1).includes("\n")) throw new RunLogError("a line must not contain a newline");
  const current = readRunLog(logPath);
  if (current.torn !== null)
    throw new RunLogError(
      `${logPath} ends in a torn line; move it to ${tornName} and recover its run first`
    );
  if (current.lines.some((existing) => existing.id === valid.id))
    throw new RunLogError(`${valid.id} already has its line in ${logPath}`);
  const fd = openSync(logPath, constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT, 0o644);
  try {
    const buffer = Buffer.from(text, "utf8");
    const written = writeSync(fd, buffer);
    if (written !== buffer.length)
      throw new RunLogError(
        `short write to ${logPath} (${written} of ${buffer.length} bytes): the line is torn`
      );
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  fsyncDirectory(dirname(logPath));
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
  if (typeof progress.locked !== "boolean") bad("locked is not a boolean");
  if (
    !Array.isArray(progress.steps) ||
    progress.steps.some((step) => typeof step !== "string" || step === "")
  )
    bad("steps must be step ids");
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
    let progress: Progress | null = null;
    let progressError: string | null = null;
    try {
      progress = readProgress(folder);
    } catch (error) {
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
// Gate X (6).

/**
 * The registered part of a plan (6 (g), spec 3.8): every step's id, gating and timing flags,
 * profile, units and fatal-job declaration, every KPI's id, step, bar, declared gating and unit,
 * and `hardEndOverrunFactor`. Left out, so free to change: a step's command, argv, environment
 * and timeout, the calibrated values (5.1) and documentation fields.
 */
export function registeredPart(plan: PlanJson): {
  steps: Record<string, unknown>;
  kpis: Record<string, unknown>;
  hardEndOverrunFactor: number;
} {
  const steps: Record<string, unknown> = {};
  const kpis: Record<string, unknown> = {};
  for (const step of plan.steps) {
    steps[step.id] = {
      gating: step.gating,
      timing: step.timing,
      profile: step.profile,
      units: step.units ?? [step.id],
      fatalJobs: step.fatalJobs ?? null,
      kpiIds: step.kpis.map((kpi) => kpi.id).sort()
    };
    for (const kpi of step.kpis)
      kpis[kpi.id] = {
        step: step.id,
        bar: kpi.bar,
        gating: kpi.gating,
        gatingUnit: kpi.gatingUnit ?? null
      };
  }
  return { steps, kpis, hardEndOverrunFactor: plan.hardEndOverrunFactor };
}

function registeredDifferences(final: PlanJson, i01: PlanJson): string[] {
  const one = registeredPart(final);
  const two = registeredPart(i01);
  const out: string[] = [];
  const compare = (
    label: string,
    finalMap: Record<string, unknown>,
    i01Map: Record<string, unknown>
  ) => {
    for (const id of [...new Set([...Object.keys(finalMap), ...Object.keys(i01Map)])].sort()) {
      if (!(id in finalMap)) out.push(`${label} ${id} is in I-01's plan only`);
      else if (!(id in i01Map)) out.push(`${label} ${id} is not in I-01's plan`);
      else {
        const finalEntry = finalMap[id] as Record<string, unknown>;
        const i01Entry = i01Map[id] as Record<string, unknown>;
        for (const field of Object.keys(finalEntry))
          if (canonicalJson(finalEntry[field]) !== canonicalJson(i01Entry[field]))
            out.push(
              `${label} ${id}: ${field} ${canonicalJson(i01Entry[field])} at I-01, ${canonicalJson(finalEntry[field])} now`
            );
      }
    }
  };
  compare("step", one.steps, two.steps);
  compare("KPI", one.kpis, two.kpis);
  if (one.hardEndOverrunFactor !== two.hardEndOverrunFactor)
    out.push(
      `hardEndOverrunFactor ${two.hardEndOverrunFactor} at I-01, ${one.hardEndOverrunFactor} now`
    );
  return out;
}

/** 5.1's margin: in bar with 10 % to spare. */
export const soakStyleShapeMargin = 0.1;

/**
 * `soakStyleShapeGating` from I-01's record alone (5.1): true iff I-01 ended the soak-style step
 * (every unit `done`) with each KPI its plan declares `gating: "soakStyleShapeGating"` (the shape
 * and Unsorted) measured and in bar with a 10 % margin (mean depth ≤ 4.05, internal nodes at 4-9
 * children ≥ 88 %, 0 single-child chains, Unsorted ≤ 1.8 % for the registered bars).
 */
export function soakStyleShapeGatingFromRecord(i01Record: unknown): boolean {
  const record = i01Record as Record<string, unknown>;
  if (record === null || typeof record !== "object" || record.runId !== "I-01")
    throw new RunLogError("soakStyleShapeGating comes from I-01's record alone");
  const plan = readPlan(record.plan, "I-01 record.plan");
  const shape = plan.steps.flatMap((step) =>
    step.kpis.filter((kpi) => kpi.gating === "soakStyleShapeGating").map((kpi) => ({ step, kpi }))
  );
  if (shape.length === 0) throw new RunLogError("I-01's plan declares no soakStyleShapeGating KPI");
  const stepIds = new Set(shape.map(({ step }) => step.id));
  if (stepIds.size !== 1)
    throw new RunLogError("the soakStyleShapeGating KPIs span more than one step");
  const stepId = [...stepIds][0];
  if (record.refused !== null || record.recovered !== false || !Array.isArray(record.steps))
    return false;
  const stepRecord = (record.steps as Record<string, unknown>[]).find(
    (step) => step?.id === stepId
  );
  if (stepRecord === undefined || stepRecord.started !== true || !Array.isArray(stepRecord.units))
    return false;
  const units = stepRecord.units as Record<string, unknown>[];
  if (units.length === 0 || units.some((unit) => unit?.state !== "done")) return false;
  const lines = Array.isArray(record.kpis) ? (record.kpis as Record<string, unknown>[]) : [];
  return shape.every(({ kpi }) => {
    const matches = lines.filter((line) => line?.id === kpi.id);
    const line = matches[0];
    return (
      matches.length === 1 &&
      line !== undefined &&
      line.status === "measured" &&
      typeof line.value === "number" &&
      Number.isFinite(line.value) &&
      withinBarWithMargin(parseBar(kpi.bar), line.value, soakStyleShapeMargin)
    );
  });
}

export interface RegisteredAtI01 {
  /** I-01's commit's `plan.json`. */
  plan: PlanJson;
  /** What I-01's record gives (`soakStyleShapeGatingFromRecord`). */
  soakStyleShapeGating: boolean;
}

export type GateCheckId = "a" | "b" | "c" | "d" | "e" | "f" | "g";
export interface GateCheck {
  ok: boolean;
  reasons: string[];
}
export interface GateXResult {
  passed: boolean;
  checks: Record<GateCheckId, GateCheck>;
}

const asObject = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

/**
 * Gate X (6): (a) `exitPassed`; (b) each line on the commit recomputed from its record; (c) the
 * greens built the commit; (d) two greens share one provisioning (`provisioned`, `bases`,
 * `cassettes`); (e) every exit run folder of the commit has its line; (f) no line of any kind on
 * it is red; (g) each green's registered plan equals I-01's commit's, and `soakStyleShapeGating`
 * is what I-01's record gives.
 */
export function gateX(
  lines: readonly RunLogLine[],
  records: readonly RunFolder[],
  commit: string,
  registeredAtI01: RegisteredAtI01
): GateXResult {
  if (!shaPattern.test(commit)) throw new RunLogError(`${commit} is not a full commit sha`);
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
  const ids = lines.map((line) => line.id);
  for (const id of new Set(ids.filter((value, index) => ids.indexOf(value) !== index)))
    b.push(`${id} has more than one line`);
  for (const line of onCommit) {
    const name = line.record.slice(line.id.length + 1);
    const file = folderById.get(line.id)?.records[name];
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

  const groups = new Map<string, string[]>();
  const d: string[] = [];
  for (const line of greens) {
    const record = recordOf.get(line.id);
    if (record === undefined) continue;
    if (
      record.provisioned === undefined ||
      record.bases === undefined ||
      record.cassettes === undefined
    ) {
      d.push(`${line.id}: its record lacks provisioned, bases or cassettes`);
      continue;
    }
    const key = canonicalJson({
      provisioned: record.provisioned,
      bases: record.bases,
      cassettes: record.cassettes
    });
    groups.set(key, [...(groups.get(key) ?? []), line.id]);
  }
  const shared = [...groups.values()].filter((group) => group.length >= 2);
  checks.d =
    shared.length > 0
      ? {
          ok: true,
          reasons: [`one provisioning: ${shared.map((group) => group.join(", ")).join("; ")}`]
        }
      : {
          ok: false,
          reasons: [
            ...d,
            `no two greens share one provisioning (${[...groups.values()].map((group) => group.join(", ")).join(" | ") || "none"})`
          ]
        };

  const logged = new Set(lines.map((line) => line.id));
  const e: string[] = [];
  for (const folder of records) {
    const runJson = asObject(folder.records[recordName]?.json);
    const kind =
      (runJson?.kind as string | undefined) ?? folder.progress?.kind ?? kindOfRunId(folder.runId);
    if (kind !== "exit") continue;
    const folderCommit = (runJson?.commit as string | undefined) ?? folder.progress?.commit ?? null;
    if (folderCommit === null) {
      if (!logged.has(folder.runId))
        e.push(
          `${folder.runId}: an exit run folder whose commit cannot be read (${folder.progressError ?? "no progress or record"}) and has no line`
        );
      continue;
    }
    if (folderCommit === commit && !logged.has(folder.runId))
      e.push(`${folder.runId}: an exit run folder of the commit without its line (recover it)`);
  }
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
    g.push("soakStyleShapeGating from I-01's record must be a boolean");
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
    if (plan.soakStyleShapeGating !== registeredAtI01.soakStyleShapeGating)
      g.push(
        `${line.id}: soakStyleShapeGating ${String(plan.soakStyleShapeGating)}, but I-01's record gives ${String(registeredAtI01.soakStyleShapeGating)}`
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
  /** Kind and commit when the folder has no `progress.json` (the run died before writing it). */
  fallback?: { commit: string; startedAt: string };
  /** SIGTERM, then SIGKILL after this long (3.1: 30 s). */
  killGraceMs?: number;
}

export interface RecoverResult {
  line: RunLogLine;
  killed: string[];
  lock: "removed" | "absent" | "not-ours";
  tornMoved: string | null;
}

/** `run.ts recover <run-id>` (3.4): kill C1's leftovers, remove the lock line, append the line. */
export async function recover(options: RecoverOptions): Promise<RecoverResult> {
  const { runId } = options;
  const kind = kindOfRunId(runId);
  const logPath = join(options.logDir, runLogName);
  const runFolder = join(options.logDir, runId);
  const tornMoved = repairTornTail(logPath);
  if (readRunLog(logPath).lines.some((line) => line.id === runId))
    throw new RunLogError(`${runId} already has its line: nothing to recover`);
  const progress = readProgress(runFolder);
  const commit = progress?.commit ?? options.fallback?.commit;
  const startedAt = progress?.startedAt ?? options.fallback?.startedAt;
  if (commit === undefined || startedAt === undefined)
    throw new RunLogError(`${runFolder} has no ${progressName}: pass the run's commit and start`);

  // No live process (3.4): the runner's pid, from its progress or its lock line, is gone, or now
  // belongs to a process started after the run did (a pid reused since). An unread start is live.
  const rows = options.processes.rows();
  const startMs = Date.parse(startedAt);
  const runnerLive = (pid: number) =>
    rows.some(
      (row) =>
        row.pid === pid &&
        isLive(row, options.bootTimeMs, options.now()) &&
        (row.startedAtMs === null || row.startedAtMs <= startMs)
    );
  if (progress !== null && runnerLive(progress.pid))
    throw new RunLogError(`${runId}'s runner pid ${progress.pid} is live`);
  let lockText: string | null = null;
  try {
    lockText = await readFile(options.lockPath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const lock = lockText === null ? null : parseLock(lockText);
  if (lock?.owner === `nightly:${runId}` && lock.pid !== null && runnerLive(lock.pid))
    throw new RunLogError(`${runId}'s lock holder pid ${lock.pid} is live`);

  // C1's leftover set: live processes naming the runner worktree, never this process's own.
  const own = new Set([...processTree(rows, options.selfPid), ...ancestors(rows, options.selfPid)]);
  const root = options.runnerWorktree.replace(/\/+$/u, "");
  const leftovers = rows.filter(
    (row) =>
      !own.has(row.pid) &&
      (row.command.includes(`${root}/`) || row.command.endsWith(root)) &&
      isLive(row, options.bootTimeMs, options.now())
  );
  const killed: string[] = [];
  for (const row of leftovers) {
    options.processes.signal(row.pid, "SIGTERM");
    killed.push(`SIGTERM ${row.pid} ${row.command.slice(0, 160)}`);
  }
  if (leftovers.length > 0) {
    await options.processes.sleep(options.killGraceMs ?? 30_000);
    const after = options.processes.rows();
    for (const row of leftovers) {
      // The same process (pid and start), not a pid reused since.
      if (after.some((other) => other.pid === row.pid && other.startedAtMs === row.startedAtMs)) {
        options.processes.signal(row.pid, "SIGKILL");
        killed.push(`SIGKILL ${row.pid}`);
      }
    }
  }

  const lockResult: RecoverResult["lock"] =
    lock === null
      ? "absent"
      : lock.owner === `nightly:${runId}`
        ? await releaseLine(options.lockPath, lock.first)
        : "not-ours";

  const startedStep =
    progress === null || progress.steps.length === 0 ? null : (progress.steps.at(-1) ?? null);
  const endedAt = new Date(options.now()).toISOString();
  const recordValue = {
    schema: "memora-nightly/v1",
    runId,
    kind,
    commit,
    recovered: true,
    startedStep,
    startedAt,
    recoveredAt: endedAt,
    progress,
    killed,
    lock: lockResult,
    tornMoved
  };
  const recordSha256 = await writeJsonByRename(join(runFolder, recoveredName), recordValue);
  const result = verdict({ outcome: "recovered", startedStep }, 1);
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
  appendRunLine(logPath, line);
  return { line, killed, lock: lockResult, tornMoved };
}
