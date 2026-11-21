// The verdict of a nightly run (F6 `exit-runs.md` section 3, D26; T194a). Pure and total: every
// observation maps to exactly one unit row (U1-U7) and one run row (1-5), the first matching row
// winning. Nothing here defaults to green: green is the last row and is asserted, and an input the
// tables cannot read (an unknown state, a malformed number, a unit the plan does not name) throws
// `VerdictInputError`, so the run dies without a line and `recover` writes it red (rule 1).

/** Unit states (`exit-runs.md` 3.1). */
export const unitStates = [
  "done",
  "failed",
  "crashed",
  "timeout",
  "interrupted",
  "not-started"
] as const;
export type UnitState = (typeof unitStates)[number];

/** Host events (3.1): instants with evidence. A boot, an OS kill, a stall or a survivor is none. */
export const hostEventKinds = [
  "sleep",
  "battery",
  "slot-lost",
  "slot-conflict",
  "hard-end"
] as const;
export type HostEventKind = (typeof hostEventKinds)[number];

/**
 * Why a run did not run (2, start conditions). C5 (the build failed) and C1's leftover of the
 * runner worktree are red (3.3 row 1); every other refusal is inconclusive (row 2).
 */
export const refusalConditions = [
  "C1-holder",
  "C1-electron",
  "C1-leftover",
  "C2",
  "C3",
  "C4",
  "C5",
  "C6",
  "C7",
  "C8",
  "no-step-started"
] as const;
export type RefusalCondition = (typeof refusalConditions)[number];
const redRefusals: ReadonlySet<RefusalCondition> = new Set(["C1-leftover", "C5"]);

export type Verdict = "green" | "red" | "inconclusive";
export type RunRule = 1 | 2 | 3 | 4 | 5;
export type UnitRow = "U1" | "U2" | "U3" | "U4" | "U5" | "U6" | "U7";
export type UnitOutcome = "pass" | "fail" | "unfinished";

/** The verdict each run rule gives (3.3). */
export const ruleVerdict: Readonly<Record<RunRule, Verdict>> = {
  1: "red",
  2: "inconclusive",
  3: "red",
  4: "inconclusive",
  5: "green"
};

export class VerdictInputError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = "VerdictInputError";
  }
}

/**
 * One gating KPI of a unit as the collector gave it (T193's `KpiLine`: `status` and `within`).
 * In bar only when measured with `within === true`; out of bar only when measured with
 * `within === false`; anything else (missing, or measured without a boolean) is unmeasured.
 */
export interface KpiReading {
  id: string;
  status: "measured" | "missing";
  within: boolean | null;
  reason?: string;
}

export interface UnitObservation {
  id: string;
  state: UnitState;
  /** null: the process gave none. */
  exitCode: number | null;
  /** null: not read (a pass needs 0, read). */
  fatalJobs: number | null;
  /** The unit's gating KPIs, each once. */
  kpis: readonly KpiReading[];
  reportReadable: boolean;
  /**
   * Failures read beside the exit code (3.1): a survivor, a `waiting_for_decider` skip, a
   * `rankerNotValidated` row, a miss a replay launch left. Any one fails the unit.
   */
  failures: readonly string[];
  /** For an interrupted unit with a fatal job, an out-of-bar KPI or a failure: the first such instant. */
  firstFailureAtMs: number | null;
  startedAtMs: number | null;
  endedAtMs: number | null;
  /** Monotonic running time. */
  runningMs: number | null;
  /** null: none, U1 does not apply. */
  longestInformationalMs: number | null;
  /** A never-started unit's tEnd is its step's end, or the hard end when the step never ran. */
  stepEndedAtMs: number | null;
}

export interface MeasuredTally {
  measured: true;
  misses: number;
  liveLocalMisses: number;
  liveRemoteTokens: number;
  realRemoteRows: number;
  dollars: number;
}
export interface UnmeasuredTally {
  measured: false;
  reason: string;
}
export type StepTally = MeasuredTally | UnmeasuredTally;

export interface HostEvent {
  kind: HostEventKind;
  atMs: number;
  evidence: string;
}

export type RunObservations =
  | { outcome: "refused"; condition: RefusalCondition; detail: string }
  | { outcome: "recovered"; startedStep: string | null }
  | {
      outcome: "ran";
      hardEndAtMs: number;
      /** Every gating unit of the plan: the units must be exactly these. */
      plannedUnits: readonly string[];
      units: readonly UnitObservation[];
      /** Every started step, gating or reported. */
      startedSteps: readonly string[];
      tally: Readonly<Record<string, StepTally>>;
      /** C7 and C8 repeated after the tally found no difference (2); false: every tally unmeasured. */
      afterTallyClean: boolean;
      afterTallyDetail: string;
      hostEvents: readonly HostEvent[];
    };

export interface UnitResult {
  id: string;
  row: UnitRow;
  outcome: UnitOutcome;
  /** tEnd(u) in ms (3.2). */
  tEndMs: number;
  valid: boolean;
}

export interface VerdictResult {
  verdict: Verdict;
  rule: RunRule;
  reasons: string[];
  units: UnitResult[];
  /** h* in ms; null = ∞. */
  hStarMs: number | null;
}

const fail = (message: string): never => {
  throw new VerdictInputError(message);
};

const isInstant = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);
const isCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0;

export const iso = (ms: number): string => new Date(ms).toISOString();

function validateUnit(unit: UnitObservation): void {
  const where = `unit ${String(unit.id)}`;
  if (typeof unit.id !== "string" || unit.id === "") fail("a unit needs an id");
  if (!(unitStates as readonly string[]).includes(unit.state))
    fail(`${where}: unknown state ${JSON.stringify(unit.state)}`);
  if (unit.exitCode !== null && !Number.isInteger(unit.exitCode))
    fail(`${where}: exit code ${String(unit.exitCode)} is not an integer or null`);
  if (unit.fatalJobs !== null && !isCount(unit.fatalJobs))
    fail(`${where}: fatal jobs ${String(unit.fatalJobs)} is not a count or null`);
  if (typeof unit.reportReadable !== "boolean") fail(`${where}: reportReadable is not a boolean`);
  if (!Array.isArray(unit.failures) || unit.failures.some((item) => typeof item !== "string"))
    fail(`${where}: failures must be strings`);
  if (!Array.isArray(unit.kpis)) fail(`${where}: kpis must be an array`);
  const seen = new Set<string>();
  for (const kpi of unit.kpis) {
    if (typeof kpi.id !== "string" || kpi.id === "") fail(`${where}: a KPI needs an id`);
    if (seen.has(kpi.id)) fail(`${where}: KPI ${kpi.id} appears twice`);
    seen.add(kpi.id);
    if (kpi.status !== "measured" && kpi.status !== "missing")
      fail(`${where}: KPI ${kpi.id} has unknown status ${JSON.stringify(kpi.status)}`);
    if (kpi.within !== null && typeof kpi.within !== "boolean")
      fail(`${where}: KPI ${kpi.id} has a non-boolean within`);
  }
  if (
    unit.longestInformationalMs !== null &&
    !(isInstant(unit.longestInformationalMs) && unit.longestInformationalMs > 0)
  )
    fail(`${where}: longestInformationalMs must be positive or null`);
  if (unit.stepEndedAtMs !== null && !isInstant(unit.stepEndedAtMs))
    fail(`${where}: stepEndedAtMs must be an instant or null`);
  if (unit.firstFailureAtMs !== null && !isInstant(unit.firstFailureAtMs))
    fail(`${where}: firstFailureAtMs must be an instant or null`);

  if (unit.state === "not-started") {
    if (unit.startedAtMs !== null || unit.endedAtMs !== null)
      fail(`${where}: a not-started unit has no start or end`);
    if (unit.runningMs !== null && unit.runningMs !== 0)
      fail(`${where}: a not-started unit has no running time`);
    if (unit.exitCode !== null) fail(`${where}: a not-started unit has no exit code`);
    if (unit.fatalJobs !== null && unit.fatalJobs !== 0)
      fail(`${where}: a not-started unit has no fatal job`);
    if (unit.kpis.some((kpi) => kpi.status === "measured"))
      fail(`${where}: a not-started unit measured no KPI`);
    if (unit.failures.length > 0) fail(`${where}: a not-started unit has no failure`);
    return;
  }
  if (!isInstant(unit.startedAtMs) || !isInstant(unit.endedAtMs))
    fail(`${where}: a started unit needs startedAtMs and endedAtMs`);
  if ((unit.endedAtMs as number) < (unit.startedAtMs as number))
    fail(`${where}: ends before it starts`);
  if (!(isInstant(unit.runningMs) && unit.runningMs >= 0))
    fail(`${where}: a started unit needs a non-negative runningMs`);
  if (unit.firstFailureAtMs !== null) {
    if (
      unit.firstFailureAtMs < (unit.startedAtMs as number) ||
      unit.firstFailureAtMs > (unit.endedAtMs as number)
    )
      fail(`${where}: firstFailureAtMs lies outside the unit`);
  }
}

/** Fatal jobs above 0, a KPI measured out of bar, or a failure: what keeps a stopped unit from U2. */
function failureEvidence(unit: UnitObservation): string[] {
  const evidence: string[] = [];
  if (unit.fatalJobs !== null && unit.fatalJobs > 0)
    evidence.push(`${unit.fatalJobs} fatal job(s)`);
  for (const kpi of unit.kpis)
    if (kpi.status === "measured" && kpi.within === false) evidence.push(`${kpi.id} out of bar`);
  for (const failure of unit.failures) evidence.push(failure);
  return evidence;
}

/**
 * The unit table (3.2), first matching row. `tEndMs`: U1 the overrun instant (start + factor ×
 * longest: exact up to the first host event, the only instant it is compared with); an
 * interrupted unit failed by U4/U5/U7 its first failure; a never-started unit its step's end or
 * the hard end; otherwise its end.
 */
export function unitOutcome(
  unit: UnitObservation,
  hardEndOverrunFactor: number,
  hardEndAtMs: number
): { row: UnitRow; outcome: UnitOutcome; tEndMs: number; why: string } {
  validateUnit(unit);
  const evidence = failureEvidence(unit);
  const stoppedFailureAt = (): number =>
    unit.firstFailureAtMs ??
    fail(`unit ${unit.id}: an interrupted unit that failed needs firstFailureAtMs (3.2 tEnd)`);

  if (
    unit.state === "interrupted" &&
    unit.longestInformationalMs !== null &&
    (unit.runningMs as number) > hardEndOverrunFactor * unit.longestInformationalMs
  ) {
    const overrun = hardEndOverrunFactor * unit.longestInformationalMs;
    return {
      row: "U1",
      outcome: "fail",
      tEndMs: (unit.startedAtMs as number) + overrun,
      why: `interrupted after ${unit.runningMs} ms, over ${hardEndOverrunFactor} × ${unit.longestInformationalMs} ms`
    };
  }
  if ((unit.state === "interrupted" || unit.state === "not-started") && evidence.length === 0)
    return {
      row: "U2",
      outcome: "unfinished",
      tEndMs:
        unit.state === "interrupted"
          ? (unit.endedAtMs as number)
          : (unit.stepEndedAtMs ?? hardEndAtMs),
      why: unit.state
    };
  const failedAt = (): number =>
    unit.state === "interrupted" ? stoppedFailureAt() : (unit.endedAtMs as number);
  if (unit.state === "crashed")
    return { row: "U3", outcome: "fail", tEndMs: failedAt(), why: "crashed" };
  if (unit.fatalJobs !== null && unit.fatalJobs > 0)
    return {
      row: "U4",
      outcome: "fail",
      tEndMs: failedAt(),
      why: `${unit.fatalJobs} fatal job(s)`
    };
  const outOfBar = unit.kpis.filter((kpi) => kpi.status === "measured" && kpi.within === false);
  if (outOfBar.length > 0)
    return {
      row: "U5",
      outcome: "fail",
      tEndMs: failedAt(),
      why: `out of bar: ${outOfBar.map((kpi) => kpi.id).join(", ")}`
    };
  const unmeasured = unit.kpis.filter((kpi) => !(kpi.status === "measured" && kpi.within === true));
  if (
    unit.state === "done" &&
    unit.exitCode === 0 &&
    unit.fatalJobs === 0 &&
    unit.reportReadable &&
    unit.failures.length === 0 &&
    unmeasured.length === 0
  )
    return { row: "U6", outcome: "pass", tEndMs: unit.endedAtMs as number, why: "pass" };
  const why: string[] = [];
  if (unit.state !== "done") why.push(unit.state);
  if (unit.exitCode !== 0) why.push(`exit ${unit.exitCode === null ? "none" : unit.exitCode}`);
  if (unit.fatalJobs === null) why.push("fatal jobs not read");
  if (!unit.reportReadable) why.push("no readable report");
  why.push(...unit.failures);
  for (const kpi of unmeasured)
    why.push(`${kpi.id} unmeasured${kpi.reason ? ` (${kpi.reason})` : ""}`);
  return { row: "U7", outcome: "fail", tEndMs: failedAt(), why: why.join("; ") };
}

const tallyFields = [
  "misses",
  "liveLocalMisses",
  "liveRemoteTokens",
  "realRemoteRows",
  "dollars"
] as const;

function validateRan(observations: Extract<RunObservations, { outcome: "ran" }>): void {
  if (!isInstant(observations.hardEndAtMs)) fail("hardEndAtMs must be an instant");
  if (!Array.isArray(observations.plannedUnits) || observations.plannedUnits.length === 0)
    fail("a run needs at least one planned gating unit");
  const planned = new Set(observations.plannedUnits);
  if (planned.size !== observations.plannedUnits.length) fail("a planned unit is named twice");
  const ids = observations.units.map((unit) => unit.id);
  if (new Set(ids).size !== ids.length) fail("a unit is observed twice");
  const missing = observations.plannedUnits.filter((id) => !ids.includes(id));
  const extra = ids.filter((id) => !planned.has(id));
  if (missing.length > 0) fail(`planned units without an observation: ${missing.join(", ")}`);
  if (extra.length > 0) fail(`observed units the plan does not name: ${extra.join(", ")}`);
  if (typeof observations.afterTallyClean !== "boolean") fail("afterTallyClean must be a boolean");
  const started = new Set(observations.startedSteps);
  for (const [step, tally] of Object.entries(observations.tally)) {
    if (tally.measured === true) {
      for (const field of tallyFields)
        if (!(isInstant(tally[field]) && tally[field] >= 0))
          fail(`tally of ${step}: ${field} must be a non-negative number`);
      if (!started.has(step) && tallyFields.some((field) => tally[field] > 0))
        fail(`tally of ${step}: a step that never started has a tally above 0`);
    } else if (tally.measured !== false) fail(`tally of ${step}: measured must be a boolean`);
  }
  for (const event of observations.hostEvents) {
    if (!(hostEventKinds as readonly string[]).includes(event.kind))
      fail(`unknown host event ${JSON.stringify(event.kind)}`);
    if (!isInstant(event.atMs)) fail(`host event ${event.kind} needs an instant`);
  }
  for (const unit of observations.units)
    if (
      unit.state === "interrupted" &&
      !observations.hostEvents.some(
        (event) =>
          (event.kind === "hard-end" || event.kind === "slot-conflict") &&
          event.atMs <= (unit.endedAtMs ?? Number.POSITIVE_INFINITY)
      )
    )
      fail(`unit ${unit.id} is interrupted, but no hard end or stopping conflict precedes its end`);
}

/** Row 1's tally reasons: every started step's tally above 0 or unmeasured. */
function tallyReasons(observations: Extract<RunObservations, { outcome: "ran" }>): string[] {
  const reasons: string[] = [];
  for (const step of observations.startedSteps) {
    if (!observations.afterTallyClean) {
      reasons.push(
        `tally of ${step} unmeasured: ${observations.afterTallyDetail || "C7/C8 differ after the tally"}`
      );
      continue;
    }
    const tally = observations.tally[step];
    if (tally === undefined) reasons.push(`tally of ${step} unmeasured: no tally read`);
    else if (!tally.measured) reasons.push(`tally of ${step} unmeasured: ${tally.reason}`);
    else
      for (const field of tallyFields)
        if (tally[field] > 0) reasons.push(`tally of ${step}: ${field} ${tally[field]} > 0`);
  }
  return reasons;
}

/**
 * h* (3.2): the first host event at which a gating unit had not ended (a unit ending at the very
 * instant of the event had not ended; a unit not yet started had not ended). null = ∞.
 */
export function firstHostEvent(
  units: readonly UnitObservation[],
  hostEvents: readonly HostEvent[]
): HostEvent | null {
  const sorted = [...hostEvents].sort((one, two) => one.atMs - two.atMs);
  for (const event of sorted)
    if (units.some((unit) => unit.endedAtMs === null || unit.endedAtMs >= event.atMs)) return event;
  return null;
}

/** `verdict(observations, hardEndOverrunFactor)` (3): the run table, first matching row. */
export function verdict(
  observations: RunObservations,
  hardEndOverrunFactor: number
): VerdictResult {
  if (!(isInstant(hardEndOverrunFactor) && hardEndOverrunFactor > 0))
    fail(`hardEndOverrunFactor ${String(hardEndOverrunFactor)} must be a positive number`);
  switch (observations.outcome) {
    case "refused": {
      if (!(refusalConditions as readonly string[]).includes(observations.condition))
        fail(`unknown refusal ${JSON.stringify(observations.condition)}`);
      const reason = `${observations.condition}: ${observations.detail}`;
      return redRefusals.has(observations.condition)
        ? { verdict: "red", rule: 1, reasons: [reason], units: [], hStarMs: null }
        : { verdict: "inconclusive", rule: 2, reasons: [reason], units: [], hStarMs: null };
    }
    case "recovered":
      if (observations.startedStep !== null && typeof observations.startedStep !== "string")
        fail("a recovered run's startedStep must be a step id or null");
      return observations.startedStep !== null
        ? {
            verdict: "red",
            rule: 1,
            reasons: [`recovered: the run died after step ${observations.startedStep} started`],
            units: [],
            hStarMs: null
          }
        : {
            verdict: "inconclusive",
            rule: 2,
            reasons: ["no-step-started: recovered before any step started"],
            units: [],
            hStarMs: null
          };
    case "ran":
      return ranVerdict(observations, hardEndOverrunFactor);
    default:
      return fail(
        `unknown run outcome ${JSON.stringify((observations as { outcome: unknown }).outcome)}`
      );
  }
}

function ranVerdict(
  observations: Extract<RunObservations, { outcome: "ran" }>,
  factor: number
): VerdictResult {
  validateRan(observations);
  const hStar = firstHostEvent(observations.units, observations.hostEvents);
  const hStarMs = hStar?.atMs ?? Number.POSITIVE_INFINITY;
  const results = observations.units.map((unit) => {
    const result = unitOutcome(unit, factor, observations.hardEndAtMs);
    const valid =
      result.outcome === "fail" || (result.outcome === "unfinished" && result.tEndMs < hStarMs);
    return { unit, result, valid };
  });
  const units: UnitResult[] = results.map(({ unit, result, valid }) => ({
    id: unit.id,
    row: result.row,
    outcome: result.outcome,
    tEndMs: result.tEndMs,
    valid
  }));
  const hStarOut = hStar === null ? null : hStar.atMs;

  if (observations.startedSteps.length === 0)
    return {
      verdict: "inconclusive",
      rule: 2,
      reasons: ["no-step-started: the run started no step"],
      units,
      hStarMs: hStarOut
    };
  const rule1 = tallyReasons(observations);
  if (rule1.length > 0)
    return { verdict: "red", rule: 1, reasons: rule1, units, hStarMs: hStarOut };

  const before = results.filter(({ valid, result }) => valid && result.tEndMs < hStarMs);
  if (before.length > 0)
    return {
      verdict: "red",
      rule: 3,
      reasons: before.map(
        ({ unit, result }) =>
          `${unit.id}: ${result.row} ${result.outcome} at ${iso(result.tEndMs)} (${result.why})` +
          (hStar === null ? "" : `, before ${hStar.kind} at ${iso(hStar.atMs)}`)
      ),
      units,
      hStarMs: hStarOut
    };
  if (hStar !== null) {
    const affected = results
      .filter(({ result }) => result.outcome !== "pass")
      .map(
        ({ unit, result }) => `${unit.id}: ${result.row} ${result.outcome} at ${iso(result.tEndMs)}`
      );
    return {
      verdict: "inconclusive",
      rule: 4,
      reasons: [`${hStar.kind} at ${iso(hStar.atMs)}: ${hStar.evidence}`, ...affected],
      units,
      hStarMs: hStarOut
    };
  }
  const notPassed = results.filter(({ result }) => result.outcome !== "pass");
  if (notPassed.length > 0)
    fail(
      `internal: no row before 5 matched with units not passed: ${notPassed.map(({ unit }) => unit.id).join(", ")}`
    );
  return {
    verdict: "green",
    rule: 5,
    reasons: ["every gating unit passed, the tally is 0, no host event"],
    units,
    hStarMs: null
  };
}

// ---------------------------------------------------------------------------------------------
// Bars (a minimal reader for plan bars: T193's parser stays the authority for KPI lines).

export interface Bar {
  op: "<=" | ">=" | "<" | ">" | "=";
  value: number;
}

/** `<=10`, `>=80`, `=0`, `<2`, `>1` (spaces allowed, `==` read as `=`). Anything else throws. */
export function parseBar(text: string): Bar {
  const match = /^\s*(<=|>=|==|=|<|>)\s*(-?\d+(?:\.\d+)?)\s*$/u.exec(text);
  if (match === null) throw new VerdictInputError(`unreadable bar ${JSON.stringify(text)}`);
  const op = match[1] === "==" ? "=" : (match[1] as Bar["op"]);
  return { op, value: Number(match[2]) };
}

export function withinBar(bar: Bar, value: number): boolean {
  switch (bar.op) {
    case "<=":
      return value <= bar.value;
    case ">=":
      return value >= bar.value;
    case "<":
      return value < bar.value;
    case ">":
      return value > bar.value;
    case "=":
      return value === bar.value;
  }
}

/**
 * In bar with a relative margin (`exit-runs.md` 5.1: 10 %): `<=b` needs ≤ b × 0.9, `>=b` needs
 * ≥ b × 1.1, `=b` needs b. Strict bars keep their strictness on the tightened bound.
 */
export function withinBarWithMargin(bar: Bar, value: number, margin: number): boolean {
  // Rounded to 1e-9 so that 80 × 1.1 is 88, not 88.00000000000001.
  const bound = (factor: number) => Math.round(bar.value * factor * 1e9) / 1e9;
  switch (bar.op) {
    case "<=":
      return value <= bound(1 - margin);
    case "<":
      return value < bound(1 - margin);
    case ">=":
      return value >= bound(1 + margin);
    case ">":
      return value > bound(1 + margin);
    case "=":
      return value === bar.value;
  }
}

// ---------------------------------------------------------------------------------------------
// The record (`memora-nightly/v1`, spec 3.8) as the verdict reads it, so that `gateX` recomputes
// each line from its `run.json`. T194b writes these records; the fields below are the contract.

export type RunKind = "informational" | "exit" | "f7";
/** `I-01` … informational, `X-01` … exit, `F7-01` … F7 (`exit-runs.md` 1). */
export const runIdPattern = /^(?:I|X|F7)-\d{2,}$/u;

export function kindOfRunId(id: string): RunKind {
  if (!runIdPattern.test(id)) throw new VerdictInputError(`not a run id: ${JSON.stringify(id)}`);
  return id.startsWith("X-") ? "exit" : id.startsWith("F7-") ? "f7" : "informational";
}

/** A KPI a step produces. `gating: "soakStyleShapeGating"` resolves to the plan's calibrated flag. */
export interface PlanKpi {
  id: string;
  bar: string;
  gating: boolean | "soakStyleShapeGating";
  /** The gating unit it belongs to; may be left out when its step has one unit. */
  gatingUnit?: string;
}

export interface PlanStep {
  id: string;
  profile: string;
  gating: boolean;
  timing: boolean;
  /** The fatal-job declaration, compared as written. */
  fatalJobs: unknown;
  /** The step's gating units (default: one unit named as the step). */
  units?: readonly string[];
  kpis: readonly PlanKpi[];
  [field: string]: unknown;
}

export interface PlanJson {
  steps: readonly PlanStep[];
  hardEndOverrunFactor: number;
  /** null until I-01's record gives it (5.1). */
  soakStyleShapeGating: boolean | null;
  [field: string]: unknown;
}

/** T193's KpiReport v2 line (`scripts/kpi/collect.ts`), defined here until T193 lands on this base. */
export interface KpiLine {
  id: string;
  profile: string;
  step: string;
  unit: string;
  bar: string;
  gating: boolean;
  status: "measured" | "missing";
  value: number | null;
  within: boolean | null;
  reason: string | null;
  detail?: unknown;
}

/** Recursively key-sorted JSON: equal values give equal text. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object")
    return `{${Object.keys(value)
      .sort()
      .map(
        (key) => `${JSON.stringify(key)}:${canonicalJson((value as Record<string, unknown>)[key])}`
      )
      .join(",")}}`;
  return JSON.stringify(value) ?? "null";
}

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const objectAt = (value: unknown, where: string): Json =>
  isObject(value) ? value : fail(`${where} must be an object`);
const arrayAt = (value: unknown, where: string): unknown[] =>
  Array.isArray(value) ? value : fail(`${where} must be an array`);
const stringAt = (value: unknown, where: string): string =>
  typeof value === "string" && value !== "" ? value : fail(`${where} must be a non-empty string`);
const instantAt = (value: unknown, where: string): number => {
  const ms = typeof value === "string" ? Date.parse(value) : Number.NaN;
  return Number.isFinite(ms) ? ms : fail(`${where} must be an ISO instant`);
};
const instantOrNull = (value: unknown, where: string): number | null =>
  value === null || value === undefined ? null : instantAt(value, where);
const numberOrNull = (value: unknown, where: string): number | null =>
  value === null || value === undefined
    ? null
    : typeof value === "number" && Number.isFinite(value)
      ? value
      : fail(`${where} must be a number or null`);

/** The plan as the verdict and gate X read it; throws on a plan they cannot read. */
export function readPlan(value: unknown, where = "plan"): PlanJson {
  const plan = objectAt(value, where);
  const steps = arrayAt(plan.steps, `${where}.steps`).map((raw, index) => {
    const step = objectAt(raw, `${where}.steps[${index}]`);
    const id = stringAt(step.id, `${where}.steps[${index}].id`);
    if (typeof step.gating !== "boolean") fail(`${where} step ${id}: gating must be a boolean`);
    if (typeof step.timing !== "boolean") fail(`${where} step ${id}: timing must be a boolean`);
    stringAt(step.profile, `${where} step ${id}: profile`);
    if (step.units !== undefined) {
      const units = arrayAt(step.units, `${where} step ${id}: units`);
      if (units.length === 0) fail(`${where} step ${id}: units must not be empty`);
      units.forEach((unit, at) => stringAt(unit, `${where} step ${id}: units[${at}]`));
      if (new Set(units).size !== units.length) fail(`${where} step ${id}: a unit appears twice`);
    }
    arrayAt(step.kpis, `${where} step ${id}: kpis`).forEach((rawKpi, at) => {
      const kpi = objectAt(rawKpi, `${where} step ${id}: kpis[${at}]`);
      const kpiId = stringAt(kpi.id, `${where} step ${id}: kpis[${at}].id`);
      parseBar(stringAt(kpi.bar, `${where} kpi ${kpiId}: bar`));
      if (typeof kpi.gating !== "boolean" && kpi.gating !== "soakStyleShapeGating")
        fail(`${where} kpi ${kpiId}: gating must be a boolean or "soakStyleShapeGating"`);
      if (kpi.gatingUnit !== undefined)
        stringAt(kpi.gatingUnit, `${where} kpi ${kpiId}: gatingUnit`);
    });
    return step as PlanStep;
  });
  const ids = steps.map((step) => step.id);
  if (new Set(ids).size !== ids.length) fail(`${where}: a step id appears twice`);
  const kpiIds = steps.flatMap((step) => step.kpis.map((kpi) => kpi.id));
  if (new Set(kpiIds).size !== kpiIds.length) fail(`${where}: a KPI id appears twice`);
  if (!(isInstant(plan.hardEndOverrunFactor) && plan.hardEndOverrunFactor > 0))
    fail(`${where}.hardEndOverrunFactor must be a positive number`);
  if (plan.soakStyleShapeGating !== null && typeof plan.soakStyleShapeGating !== "boolean")
    fail(`${where}.soakStyleShapeGating must be a boolean or null`);
  return plan as PlanJson;
}

export function resolvedGating(kpi: PlanKpi, plan: PlanJson): boolean {
  return kpi.gating === "soakStyleShapeGating" ? plan.soakStyleShapeGating === true : kpi.gating;
}

export interface GatingUnitPlan {
  step: PlanStep;
  unit: string;
  kpis: PlanKpi[];
}

/** Each gating step's units, and each unit's gating KPIs (throws on an ambiguous assignment). */
export function gatingUnitsOf(plan: PlanJson): GatingUnitPlan[] {
  const out: GatingUnitPlan[] = [];
  for (const step of plan.steps) {
    if (!step.gating) continue;
    const units = step.units ?? [step.id];
    const byUnit = new Map(units.map((unit) => [unit, [] as PlanKpi[]]));
    for (const kpi of step.kpis) {
      if (!resolvedGating(kpi, plan)) continue;
      const unit = kpi.gatingUnit ?? (units.length === 1 ? units[0] : undefined);
      const list = unit === undefined ? undefined : byUnit.get(unit);
      if (list === undefined)
        fail(`plan step ${step.id}: gating KPI ${kpi.id} names no unit of the step`);
      list?.push(kpi);
    }
    for (const unit of units) out.push({ step, unit, kpis: byUnit.get(unit) ?? [] });
  }
  return out;
}

function kpiReading(kpi: PlanKpi, kpiLines: readonly Json[]): KpiReading {
  const lines = kpiLines.filter((line) => line.id === kpi.id);
  if (lines.length > 1) fail(`record KPI ${kpi.id} appears ${lines.length} times`);
  const line = lines[0];
  if (line === undefined)
    return { id: kpi.id, status: "missing", within: null, reason: "no KPI line" };
  if (line.status !== "measured" && line.status !== "missing")
    fail(`record KPI ${kpi.id}: unknown status ${JSON.stringify(line.status)}`);
  if (line.bar !== kpi.bar)
    return {
      id: kpi.id,
      status: "missing",
      within: null,
      reason: `the line's bar ${JSON.stringify(line.bar)} is not the plan's ${JSON.stringify(kpi.bar)}`
    };
  return {
    id: kpi.id,
    status: line.status as "measured" | "missing",
    within: typeof line.within === "boolean" ? line.within : null,
    ...(typeof line.reason === "string" ? { reason: line.reason } : {})
  };
}

function unitFromRecord(
  unitPlan: GatingUnitPlan,
  stepRecord: Json,
  kpiLines: readonly Json[]
): UnitObservation {
  const { step, unit: unitId, kpis } = unitPlan;
  const unitRecords = arrayAt(stepRecord.units, `record step ${step.id}: units`).map((raw) =>
    objectAt(raw, `record step ${step.id}: unit`)
  );
  const matches = unitRecords.filter((raw) => raw.id === unitId);
  if (matches.length !== 1)
    fail(`record step ${step.id}: unit ${unitId} appears ${matches.length} times`);
  const unit = matches[0] as Json;
  const where = `record unit ${unitId}`;
  const failures = (
    unit.failures === undefined ? [] : arrayAt(unit.failures, `${where}: failures`)
  ).map((raw) => stringAt(objectAt(raw, `${where}: failure`).reason, `${where}: failure reason`));
  if (typeof unit.reportReadable !== "boolean") fail(`${where}: reportReadable must be a boolean`);
  return {
    id: unitId,
    state: stringAt(unit.state, `${where}: state`) as UnitState,
    exitCode: numberOrNull(unit.exitCode, `${where}: exitCode`),
    fatalJobs: numberOrNull(unit.fatalJobs, `${where}: fatalJobs`),
    kpis: kpis.map((kpi) => kpiReading(kpi, kpiLines)),
    reportReadable: unit.reportReadable as boolean,
    failures,
    firstFailureAtMs: instantOrNull(unit.firstFailureAt, `${where}: firstFailureAt`),
    startedAtMs: instantOrNull(unit.startedAt, `${where}: startedAt`),
    endedAtMs: instantOrNull(unit.endedAt, `${where}: endedAt`),
    runningMs: numberOrNull(unit.runningMs, `${where}: runningMs`),
    longestInformationalMs: numberOrNull(
      unit.longestInformationalMs,
      `${where}: longestInformationalMs`
    ),
    stepEndedAtMs: instantOrNull(stepRecord.endedAt, `record step ${step.id}: endedAt`)
  };
}

function tallyFromRecord(
  value: unknown,
  startedSteps: readonly string[]
): Record<string, StepTally> {
  const tallyRecord = objectAt(value, "record.tally");
  const byStep = objectAt(tallyRecord.byStep, "record.tally.byStep");
  const unmeasured = new Map<string, string>();
  for (const raw of arrayAt(tallyRecord.unmeasured, "record.tally.unmeasured")) {
    const entry = objectAt(raw, "record.tally.unmeasured[]");
    unmeasured.set(
      stringAt(entry.step, "record.tally.unmeasured[].step"),
      typeof entry.reason === "string" ? entry.reason : "unmeasured"
    );
  }
  const tally: Record<string, StepTally> = {};
  for (const step of new Set([...startedSteps, ...Object.keys(byStep), ...unmeasured.keys()])) {
    const reason = unmeasured.get(step);
    if (reason !== undefined) {
      tally[step] = { measured: false, reason };
      continue;
    }
    const entry = byStep[step];
    if (entry === undefined) continue;
    const counts = objectAt(entry, `record.tally.byStep.${step}`);
    const absent = tallyFields.filter((field) => !isInstant(counts[field]));
    tally[step] =
      absent.length > 0
        ? { measured: false, reason: `tally fields not read: ${absent.join(", ")}` }
        : {
            measured: true,
            misses: counts.misses as number,
            liveLocalMisses: counts.liveLocalMisses as number,
            liveRemoteTokens: counts.liveRemoteTokens as number,
            realRemoteRows: counts.realRemoteRows as number,
            dollars: counts.dollars as number
          };
  }
  return tally;
}

function changedKeys(before: unknown, after: Json): string[] {
  const start = isObject(before) ? before : {};
  const keys = new Set([...Object.keys(start), ...Object.keys(after)]);
  return [...keys].filter((key) => canonicalJson(start[key]) !== canonicalJson(after[key])).sort();
}

/** The verdict's input from a record: `run.json` (v1) or a `recovered.json`. */
export function observationsFromRecord(value: unknown): {
  observations: RunObservations;
  hardEndOverrunFactor: number;
} {
  const record = objectAt(value, "record");
  if (record.schema !== "memora-nightly/v1")
    fail(`record schema ${JSON.stringify(record.schema)} is not memora-nightly/v1`);
  if (record.recovered === true) {
    const startedStep = record.startedStep;
    if (startedStep !== null && typeof startedStep !== "string")
      fail("a recovered record's startedStep must be a step id or null");
    // A recovered run reads no plan and no tally (3.4); no row it can reach reads the factor.
    return {
      observations: { outcome: "recovered", startedStep: startedStep as string | null },
      hardEndOverrunFactor: 1
    };
  }
  if (record.recovered !== false) fail("record.recovered must be a boolean");
  const plan = readPlan(record.plan, "record.plan");
  if (record.refused !== null) {
    const refused = objectAt(record.refused, "record.refused");
    return {
      observations: {
        outcome: "refused",
        condition: stringAt(refused.condition, "record.refused.condition") as RefusalCondition,
        detail: typeof refused.detail === "string" ? refused.detail : ""
      },
      hardEndOverrunFactor: plan.hardEndOverrunFactor
    };
  }
  const times = objectAt(record.times, "record.times");
  const hardEndAtMs = instantAt(times.hardEndAt, "record.times.hardEndAt");
  const steps = arrayAt(record.steps, "record.steps").map((raw, index) =>
    objectAt(raw, `record.steps[${index}]`)
  );
  const stepById = new Map<string, Json>();
  for (const step of steps) {
    const id = stringAt(step.id, "record step id");
    if (stepById.has(id)) fail(`record step ${id} appears twice`);
    if (typeof step.started !== "boolean") fail(`record step ${id}: started must be a boolean`);
    // A step whose unit ran is a started step, so its tally is read (row 1).
    const ranUnit = Array.isArray(step.units)
      ? step.units.some((unit) => isObject(unit) && unit.state !== "not-started")
      : false;
    if (ranUnit && step.started !== true)
      fail(`record step ${id}: a unit ran, but the step is not marked started`);
    stepById.set(id, step);
  }
  const kpiLines = arrayAt(record.kpis, "record.kpis").map((raw, index) =>
    objectAt(raw, `record.kpis[${index}]`)
  );
  const unitPlans = gatingUnitsOf(plan);
  const units = unitPlans.map((unitPlan) =>
    unitFromRecord(
      unitPlan,
      stepById.get(unitPlan.step.id) ?? fail(`record has no step ${unitPlan.step.id} of the plan`),
      kpiLines
    )
  );
  const startedSteps = steps
    .filter((step) => step.started === true)
    .map((step) => step.id as string);

  const observed = objectAt(record.observed, "record.observed");
  const { atStart, afterTally } = observed;
  const afterTallyClean =
    isObject(atStart) &&
    isObject(afterTally) &&
    canonicalJson(atStart) === canonicalJson(afterTally);
  const afterTallyDetail = afterTallyClean
    ? ""
    : !isObject(afterTally)
      ? "C7/C8 were not repeated after the tally"
      : `C7/C8 after the tally differ from the run's start: ${changedKeys(atStart, afterTally).join(", ")}`;

  const hostEvents: HostEvent[] = arrayAt(record.hostEvents, "record.hostEvents").map(
    (raw, index) => {
      const event = objectAt(raw, `record.hostEvents[${index}]`);
      return {
        kind: stringAt(event.kind, `record.hostEvents[${index}].kind`) as HostEventKind,
        atMs: instantAt(event.at, `record.hostEvents[${index}].at`),
        evidence: typeof event.evidence === "string" ? event.evidence : ""
      };
    }
  );

  return {
    observations: {
      outcome: "ran",
      hardEndAtMs,
      plannedUnits: unitPlans.map((unitPlan) => unitPlan.unit),
      units,
      startedSteps,
      tally: tallyFromRecord(record.tally, startedSteps),
      afterTallyClean,
      afterTallyDetail,
      hostEvents
    },
    hardEndOverrunFactor: plan.hardEndOverrunFactor
  };
}

/** The verdict a record gives (gate X (b)). */
export function recomputeRecord(value: unknown): VerdictResult {
  const { observations, hardEndOverrunFactor } = observationsFromRecord(value);
  return verdict(observations, hardEndOverrunFactor);
}

/**
 * A real remote row (3.1): an `ai_task_runs` row on a `remote:<id>` lane with a non-loopback base
 * URL, not `cassette-replay`, without a `cassette.replayed` mark, and succeeded or with tokens or
 * a cost above 0. T194b's tally counts these; a replayed row never counts. A base URL that is
 * absent or unreadable is not proven loopback, so it counts.
 */
export interface RemoteRow {
  lane: string;
  baseUrl: string | null;
  provider: string | null;
  marks: readonly string[];
  status: string;
  tokens: number;
  costEstimate: number;
}

function isLoopback(baseUrl: string): boolean {
  let host: string;
  try {
    host = new URL(baseUrl).hostname.replace(/^\[|\]$/gu, "");
  } catch {
    return false;
  }
  return (
    host === "localhost" || host === "::1" || /^127\./u.test(host) || host.endsWith(".localhost")
  );
}

export function isRealRemoteRow(row: RemoteRow): boolean {
  if (!/^remote:\S+$/u.test(row.lane)) return false;
  if (row.provider === "cassette-replay" || row.marks.includes("cassette.replayed")) return false;
  if (row.baseUrl !== null && isLoopback(row.baseUrl)) return false;
  return row.status === "succeeded" || row.tokens > 0 || row.costEstimate > 0;
}

/** A tally read (3.1): three tries over 10 minutes; a folder still unreadable is unmeasured. */
export const tallyReadTries = 3;

export type TallyReadAttempt =
  { ok: true; tally: Omit<MeasuredTally, "measured"> } | { ok: false; error: string };

export function tallyFromReadAttempts(attempts: readonly TallyReadAttempt[]): StepTally {
  if (attempts.length === 0 || attempts.length > tallyReadTries)
    fail(`a tally read takes 1 to ${tallyReadTries} tries, not ${attempts.length}`);
  for (const attempt of attempts) if (attempt.ok) return { measured: true, ...attempt.tally };
  if (attempts.length < tallyReadTries) fail(`a failed tally read needs ${tallyReadTries} tries`);
  return {
    measured: false,
    reason: `unreadable after ${tallyReadTries} tries: ${attempts
      .map((attempt) => (attempt.ok ? "" : attempt.error))
      .join("; ")}`
  };
}
