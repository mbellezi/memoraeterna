// The verdict of a nightly run (F6 `exit-runs.md` section 3, D26; T194a). Pure and total: every
// observation maps to exactly one unit row (U1-U7) and one run row (1-5), the first matching row
// winning. Nothing here defaults to green: green is the last row and is asserted, and an input the
// tables cannot read (an unknown state, a malformed number, a unit the plan does not name, a KPI
// line the collector's schema refuses) throws `VerdictInputError`, so the run dies without a line
// and `recover` writes it red (rule 1).
//
// Bars and gating belong to the KPI collector (`scripts/kpi/lines.ts`, T193): its `kpiTable`, its
// line schema and its `gatingProblems`; its bar parser is `scripts/kpi/bar.ts`. This module parses
// the record's lines through that schema and maps the collector's problems onto the unit table.
import { evaluateBar, type Bar } from "../kpi/bar.ts";
import {
  KpiLineSchema,
  gatingProblems,
  isNotApplicable,
  lineKeyOf,
  tableRow,
  type KpiLine,
  type LineKey
} from "../kpi/lines.ts";

export type { Bar, KpiLine, LineKey };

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
 * runner worktree are red (3.3 row 1); every other refusal is inconclusive (row 2). `C1-leftover`
 * is a process running worktree code whose readable start lies inside a logged run's window (F2);
 * `C1-worktree` is any other process running worktree code at the lock instant (an editor's
 * language server, an unread start): it refuses, inconclusive, never red. Before the machine lock
 * (N3, `startRefusals` in `runlog.ts`): `log-lock` (a live `runs.jsonl.lock`), `live-run` (a run
 * folder without its line whose runner is live) and `unrecovered-run` (one whose runner is dead:
 * run `recover`), all inconclusive.
 */
export const refusalConditions = [
  "log-lock",
  "live-run",
  "unrecovered-run",
  "C1-holder",
  "C1-electron",
  "C1-leftover",
  "C1-worktree",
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

/**
 * 3.1: a survivor is sighted 30 s after a step's main process exits, and SIGKILL follows SIGTERM
 * after 30 s. A first failure may lie up to this long after its unit's end (the survivor window),
 * and the event that stopped an interrupted unit may be stamped up to this long after its end
 * (the runner records it before the kill, but its clock read may land after the exit).
 */
export const survivorWindowMs = 30_000;
export const stopGraceMs = 30_000;

export class VerdictInputError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = "VerdictInputError";
  }
}

/**
 * One gating KPI of a unit as the collector judged it. In bar only when measured with
 * `within === true`; out of bar only when measured with `within === false`; anything else is
 * unmeasured. `id` is the line key's label (`id / profile / step`).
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
  /** The unit's gating KPIs, each once (a not-applicable line is left out). */
  kpis: readonly KpiReading[];
  reportReadable: boolean;
  /**
   * Failures read beside the exit code (3.1): a survivor, a `waiting_for_decider` skip, a
   * `rankerNotValidated` row, a miss a replay launch left, a gating KPI line nobody expected.
   * Any one fails the unit.
   */
  failures: readonly string[];
  /** For an interrupted unit with a fatal job, an out-of-bar KPI or a failure: the first such instant. */
  firstFailureAtMs: number | null;
  startedAtMs: number | null;
  endedAtMs: number | null;
  /** Monotonic running time. */
  runningMs: number | null;
  /** The plan's calibrated longest informational duration; null: none, U1 does not apply. */
  longestInformationalMs: number | null;
  /** A never-started unit's tEnd is its step's end, else the hard-end event, else the run's end. */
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
  | {
      outcome: "recovered";
      startedStep: string | null;
      /** The runner died with the build started and not done (ruling 6: a failed build is red). */
      buildInterrupted: boolean;
    }
  | {
      outcome: "ran";
      /** The run's end (the record's `times.endAt`): a never-started unit's last resort tEnd. */
      runEndedAtMs: number;
      /** Every gating unit of the plan: the units must be exactly these. */
      plannedUnits: readonly string[];
      units: readonly UnitObservation[];
      /** Every started step, gating or reported. */
      startedSteps: readonly string[];
      /** Every started step's tally (a started step without one is an input error). */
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
  const startedAt = unit.startedAtMs as number;
  const endedAt = unit.endedAtMs as number;
  if (endedAt < startedAt) fail(`${where}: ends before it starts`);
  if (!(isInstant(unit.runningMs) && unit.runningMs >= 0))
    fail(`${where}: a started unit needs a non-negative runningMs`);
  if (unit.firstFailureAtMs !== null) {
    if (unit.firstFailureAtMs < startedAt || unit.firstFailureAtMs > endedAt + survivorWindowMs)
      fail(`${where}: firstFailureAtMs lies outside the unit and its survivor window`);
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
 * interrupted unit failed by U4/U5/U7 its first failure; an interrupted unfinished unit the later
 * of its end and the event that stopped it; a never-started unit its step's end, or the later
 * stopping event within `stopGraceMs` after it (F1), else `notStartedEndMs` (the hard-end event,
 * else the run's end); otherwise its end.
 */
export function unitOutcome(
  unit: UnitObservation,
  hardEndOverrunFactor: number,
  notStartedEndMs: number,
  stoppedAtMs: number | null = null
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
          ? Math.max(unit.endedAtMs as number, stoppedAtMs ?? Number.NEGATIVE_INFINITY)
          : Math.max(
              unit.stepEndedAtMs ?? notStartedEndMs,
              stoppedAtMs ?? Number.NEGATIVE_INFINITY
            ),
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

export const tallyFields = [
  "misses",
  "liveLocalMisses",
  "liveRemoteTokens",
  "realRemoteRows",
  "dollars"
] as const;

type Ran = Extract<RunObservations, { outcome: "ran" }>;

/**
 * The event that stopped a unit: for an interrupted unit, measured from its end; for a never-started
 * unit whose step ended, from the step's end (F1: the step ends a moment before the hard-end event
 * is stamped). The latest hard end or stopping conflict up to `stopGraceMs` after that end.
 */
function stoppingEvent(unit: UnitObservation, hostEvents: readonly HostEvent[]): HostEvent | null {
  const end =
    unit.state === "interrupted"
      ? unit.endedAtMs
      : unit.state === "not-started"
        ? unit.stepEndedAtMs
        : null;
  if (end === null) return null;
  return (
    [...hostEvents]
      .filter(
        (event) =>
          (event.kind === "hard-end" || event.kind === "slot-conflict") &&
          event.atMs <= end + stopGraceMs
      )
      .sort((one, two) => two.atMs - one.atMs)[0] ?? null
  );
}

function validateRan(observations: Ran): void {
  if (!isInstant(observations.runEndedAtMs)) fail("runEndedAtMs must be an instant");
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
  for (const step of observations.startedSteps)
    if (observations.tally[step] === undefined)
      fail(
        `started step ${step} has no tally entry: every started step needs tally.byStep or tally.unmeasured`
      );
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
    if (unit.state === "interrupted" && stoppingEvent(unit, observations.hostEvents) === null)
      fail(
        `unit ${unit.id} is interrupted, but no hard end or stopping conflict precedes its end (by up to ${stopGraceMs} ms)`
      );
}

/** Row 1's tally reasons: every started step's tally above 0 or unmeasured. */
function tallyReasons(observations: Ran): string[] {
  const reasons: string[] = [];
  for (const step of observations.startedSteps) {
    if (!observations.afterTallyClean) {
      reasons.push(
        `tally of ${step} unmeasured: ${observations.afterTallyDetail || "C7/C8 differ after the tally"}`
      );
      continue;
    }
    const tally = observations.tally[step] as StepTally;
    if (!tally.measured) reasons.push(`tally of ${step} unmeasured: ${tally.reason}`);
    else
      for (const field of tallyFields)
        if (tally[field] > 0) reasons.push(`tally of ${step}: ${field} ${tally[field]} > 0`);
  }
  return reasons;
}

/**
 * h* (3.2): the first host event at which a gating unit had not ended. A unit ending at the very
 * instant of the event had not ended; a unit not yet started had not ended; an interrupted unit
 * had not ended at the event that stopped it. null = ∞.
 */
export function firstHostEvent(
  units: readonly UnitObservation[],
  hostEvents: readonly HostEvent[]
): HostEvent | null {
  const effectiveEnd = (unit: UnitObservation): number | null => {
    if (unit.endedAtMs === null) return null;
    const stop = stoppingEvent(unit, hostEvents);
    return stop === null ? unit.endedAtMs : Math.max(unit.endedAtMs, stop.atMs);
  };
  const sorted = [...hostEvents].sort((one, two) => one.atMs - two.atMs);
  for (const event of sorted)
    if (
      units.some((unit) => {
        const end = effectiveEnd(unit);
        return end === null || end >= event.atMs;
      })
    )
      return event;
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
    case "recovered": {
      if (observations.startedStep !== null && typeof observations.startedStep !== "string")
        fail("a recovered run's startedStep must be a step id or null");
      if (typeof observations.buildInterrupted !== "boolean")
        fail("a recovered run's buildInterrupted must be a boolean");
      const reasons: string[] = [];
      if (observations.buildInterrupted)
        reasons.push("recovered: the run died during its build (a failed build is red)");
      if (observations.startedStep !== null)
        reasons.push(`recovered: the run died after step ${observations.startedStep} started`);
      return reasons.length > 0
        ? { verdict: "red", rule: 1, reasons, units: [], hStarMs: null }
        : {
            verdict: "inconclusive",
            rule: 2,
            reasons: ["no-step-started: recovered before any step started"],
            units: [],
            hStarMs: null
          };
    }
    case "ran":
      return ranVerdict(observations, hardEndOverrunFactor);
    default:
      return fail(
        `unknown run outcome ${JSON.stringify((observations as { outcome: unknown }).outcome)}`
      );
  }
}

function ranVerdict(observations: Ran, factor: number): VerdictResult {
  validateRan(observations);
  const hStar = firstHostEvent(observations.units, observations.hostEvents);
  const hStarMs = hStar?.atMs ?? Number.POSITIVE_INFINITY;
  const hardEndEvent = [...observations.hostEvents]
    .filter((event) => event.kind === "hard-end")
    .sort((one, two) => one.atMs - two.atMs)[0];
  const notStartedEnd = hardEndEvent?.atMs ?? observations.runEndedAtMs;
  const results = observations.units.map((unit) => {
    const stop = stoppingEvent(unit, observations.hostEvents);
    const result = unitOutcome(unit, factor, notStartedEnd, stop?.atMs ?? null);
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
// The 5.1 margin on the collector's bar type.

/**
 * In bar with a relative margin (`exit-runs.md` 5.1: 10 %), on a bar parsed by the collector's
 * `parseBar`: `<=b` needs ≤ b × 0.9, `>=b` ≥ b × 1.1, `=b` exactly b (the collector's tolerance).
 * Any other bar form has no margin rule and throws.
 */
export function withinBarWithMargin(bar: Bar, value: number, margin: number): boolean {
  if (bar.kind !== "compare") return fail(`no margin rule for a ${bar.kind} bar`);
  // Rounded to 1e-9 so that 80 × 1.1 is 88, not 88.00000000000001.
  const bound = (factor: number) => Math.round(bar.limit * factor * 1e9) / 1e9;
  const tightened: Bar =
    bar.op === "<=" || bar.op === "<"
      ? { ...bar, limit: bound(1 - margin) }
      : bar.op === ">=" || bar.op === ">"
        ? { ...bar, limit: bound(1 + margin) }
        : bar;
  return evaluateBar(tightened, value) === true;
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

/**
 * The shape and Unsorted ids whose gating the plan's `soakStyleShapeGating` decides. Mirrors the
 * collector's `shapeOverrideIds` (not exported by `scripts/kpi/lines.ts`); a test proves each id
 * here is one the collector's schema lets carry either flag.
 */
export const shapeGatedIds: ReadonlySet<string> = new Set([
  "unsorted.tree",
  "shape.tree.meanDepth",
  "shape.tree.fanOutInTarget",
  "shape.tree.singleChildChains",
  "unsorted.soak",
  "shape.soak.meanDepth",
  "shape.soak.fanOutInTarget",
  "shape.soak.singleChildChains"
]);
/** The soak-style end's shape and Unsorted: the lines 5.1's shape flag is decided on. */
export const soakShapeIds: ReadonlySet<string> = new Set([
  "unsorted.soak",
  "shape.soak.meanDepth",
  "shape.soak.fanOutInTarget",
  "shape.soak.singleChildChains"
]);

/**
 * A KPI line a step produces, keyed `(id, profile, step)` as the collector keys lines. Bars and
 * gating come from the collector's `kpiTable`; a plan that also writes them must write the table's.
 */
export interface PlanKpi {
  id: string;
  profile: string | null;
  /** The gating unit it belongs to; may be left out when its step has one unit. */
  gatingUnit?: string;
  /** Required by `readPlan` (N2): the table's bar, so gate X (g) compares it. */
  bar?: string;
  /** Required by `readPlan` (N2): the table's flag, or `"soakStyleShapeGating"` for a shape id. */
  gating?: boolean | "soakStyleShapeGating";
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
  /** Calibrated (5.1), per unit: U1's longest informational duration. Absent before I-01. */
  longestInformationalMs?: Readonly<Record<string, number>>;
  [field: string]: unknown;
}

export interface PlanJson {
  steps: readonly PlanStep[];
  hardEndOverrunFactor: number;
  /** null until an informational run's record gives it (5.1, ruling 7). */
  soakStyleShapeGating: boolean | null;
  [field: string]: unknown;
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

export const keyLabel = (key: LineKey): string => `${key.id} / ${key.profile ?? "-"} / ${key.step}`;

/** The plan as the verdict and gate X read it; throws on a plan they cannot read. */
export function readPlan(value: unknown, where = "plan"): PlanJson {
  const plan = objectAt(value, where);
  if (plan.soakStyleShapeGating !== null && typeof plan.soakStyleShapeGating !== "boolean")
    fail(`${where}.soakStyleShapeGating must be a boolean or null`);
  const keys = new Set<string>();
  const steps = arrayAt(plan.steps, `${where}.steps`).map((raw, index) => {
    const step = objectAt(raw, `${where}.steps[${index}]`);
    const id = stringAt(step.id, `${where}.steps[${index}].id`);
    if (typeof step.gating !== "boolean") fail(`${where} step ${id}: gating must be a boolean`);
    if (typeof step.timing !== "boolean") fail(`${where} step ${id}: timing must be a boolean`);
    stringAt(step.profile, `${where} step ${id}: profile`);
    let units: unknown[] = [id];
    if (step.units !== undefined) {
      units = arrayAt(step.units, `${where} step ${id}: units`);
      if (units.length === 0) fail(`${where} step ${id}: units must not be empty`);
      units.forEach((unit, at) => stringAt(unit, `${where} step ${id}: units[${at}]`));
      if (new Set(units).size !== units.length) fail(`${where} step ${id}: a unit appears twice`);
    }
    if (step.longestInformationalMs !== undefined) {
      const longest = objectAt(
        step.longestInformationalMs,
        `${where} step ${id}: longestInformationalMs`
      );
      for (const [unit, ms] of Object.entries(longest)) {
        if (!units.includes(unit))
          fail(`${where} step ${id}: longestInformationalMs names ${unit}, not a unit of the step`);
        if (!(isInstant(ms) && ms > 0))
          fail(`${where} step ${id}: longestInformationalMs.${unit} must be positive`);
      }
    }
    arrayAt(step.kpis, `${where} step ${id}: kpis`).forEach((rawKpi, at) => {
      const kpi = objectAt(rawKpi, `${where} step ${id}: kpis[${at}]`);
      const kpiId = stringAt(kpi.id, `${where} step ${id}: kpis[${at}].id`);
      if (kpi.profile !== null && typeof kpi.profile !== "string")
        fail(`${where} kpi ${kpiId}: profile must be a string or null`);
      let row;
      try {
        row = tableRow(kpiId);
      } catch (error) {
        return fail(`${where} kpi ${kpiId}: ${(error as Error).message}`);
      }
      const label = keyLabel({ id: kpiId, profile: kpi.profile as string | null, step: id });
      if (keys.has(label)) fail(`${where}: KPI ${label} appears twice`);
      keys.add(label);
      // N2: the plan writes each KPI's bar and gating, so gate X (g) compares them; both must be
      // the table's of the commit being read (a shape or Unsorted id may gate by the flag).
      if (kpi.bar === undefined)
        fail(`${where} kpi ${label}: no bar (the plan writes the table's)`);
      if (kpi.bar !== row.bar)
        fail(
          `${where} kpi ${label}: bar ${JSON.stringify(kpi.bar)} is not the table's ${JSON.stringify(row.bar)}`
        );
      if (kpi.gating === undefined)
        fail(`${where} kpi ${label}: no gating (the plan writes the table's)`);
      {
        const symbolic = kpi.gating === "soakStyleShapeGating";
        if (symbolic && !shapeGatedIds.has(kpiId))
          fail(`${where} kpi ${label}: only a shape or Unsorted id gates by soakStyleShapeGating`);
        if (!symbolic && kpi.gating !== row.gating)
          fail(
            `${where} kpi ${label}: gating ${String(kpi.gating)} is not the table's ${String(row.gating)}`
          );
      }
      if (kpi.gatingUnit !== undefined) {
        const unit = stringAt(kpi.gatingUnit, `${where} kpi ${label}: gatingUnit`);
        if (!units.includes(unit))
          fail(`${where} kpi ${label}: gatingUnit ${unit} is not a unit of the step`);
      }
    });
    return step as PlanStep;
  });
  const ids = steps.map((step) => step.id);
  for (const step of steps) {
    const units = step.units ?? [step.id];
    for (const kpi of step.kpis) {
      if (!resolvedGating(kpi, plan as PlanJson)) continue;
      const label = keyLabel({ id: kpi.id, profile: kpi.profile, step: step.id });
      if (!step.gating)
        fail(`${where} kpi ${label}: a gating KPI under the non-gating step ${step.id}`);
      if (kpi.gatingUnit === undefined && units.length !== 1)
        fail(
          `${where} kpi ${label}: a gating KPI of a step of ${units.length} units names no gatingUnit`
        );
    }
  }
  if (new Set(ids).size !== ids.length) fail(`${where}: a step id appears twice`);
  if (!(isInstant(plan.hardEndOverrunFactor) && plan.hardEndOverrunFactor > 0))
    fail(`${where}.hardEndOverrunFactor must be a positive number`);
  return plan as PlanJson;
}

/** A plan KPI's gating: the table's, or for a shape or Unsorted id the plan's calibrated flag. */
export function resolvedGating(kpi: PlanKpi, plan: PlanJson): boolean {
  if (shapeGatedIds.has(kpi.id)) return plan.soakStyleShapeGating === true;
  return tableRow(kpi.id).gating;
}

export interface GatingUnitPlan {
  step: PlanStep;
  unit: string;
  kpis: LineKey[];
  longestInformationalMs: number | null;
}

/** Each gating step's units, and each unit's gating KPI keys (throws on an ambiguous assignment). */
export function gatingUnitsOf(plan: PlanJson): GatingUnitPlan[] {
  const out: GatingUnitPlan[] = [];
  for (const step of plan.steps) {
    if (!step.gating) continue;
    const units = step.units ?? [step.id];
    const byUnit = new Map(units.map((unit) => [unit, [] as LineKey[]]));
    for (const kpi of step.kpis) {
      if (!resolvedGating(kpi, plan)) continue;
      const unit = kpi.gatingUnit ?? (units.length === 1 ? units[0] : undefined);
      const list = unit === undefined ? undefined : byUnit.get(unit);
      if (list === undefined)
        fail(`plan step ${step.id}: gating KPI ${kpi.id} names no unit of the step`);
      list?.push({ id: kpi.id, profile: kpi.profile, step: step.id });
    }
    for (const unit of units)
      out.push({
        step,
        unit,
        kpis: byUnit.get(unit) ?? [],
        longestInformationalMs: step.longestInformationalMs?.[unit] ?? null
      });
  }
  return out;
}

/** The record's KPI lines through the collector's schema (a line it refuses is an input error). */
export function recordLines(value: unknown): KpiLine[] {
  return arrayAt(value, "record.kpis").map((raw, index) => {
    const parsed = KpiLineSchema.safeParse(raw);
    if (!parsed.success)
      fail(
        `record.kpis[${index}] is not a KPI line: ${parsed.error.issues
          .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
          .join("; ")}`
      );
    return parsed.data as KpiLine;
  });
}

/** The keys C7 and C8 observe at the start and again after the tally (2; S1). */
export const observedKeys = [
  "head",
  "statusPorcelain",
  "newerFiles",
  "lockfileSha256",
  "helperSourcesSha256",
  "provisioningDigests"
] as const;

function unitFromRecord(
  unitPlan: GatingUnitPlan,
  stepRecord: Json,
  readings: KpiReading[],
  failures: string[]
): UnitObservation {
  const { step, unit: unitId } = unitPlan;
  const unitRecords = arrayAt(stepRecord.units, `record step ${step.id}: units`).map((raw) =>
    objectAt(raw, `record step ${step.id}: unit`)
  );
  const matches = unitRecords.filter((raw) => raw.id === unitId);
  if (matches.length !== 1)
    fail(`record step ${step.id}: unit ${unitId} appears ${matches.length} times`);
  const unit = matches[0] as Json;
  const where = `record unit ${unitId}`;
  const recorded = (
    unit.failures === undefined ? [] : arrayAt(unit.failures, `${where}: failures`)
  ).map((raw) => stringAt(objectAt(raw, `${where}: failure`).reason, `${where}: failure reason`));
  if (typeof unit.reportReadable !== "boolean") fail(`${where}: reportReadable must be a boolean`);
  return {
    id: unitId,
    state: stringAt(unit.state, `${where}: state`) as UnitState,
    exitCode: numberOrNull(unit.exitCode, `${where}: exitCode`),
    fatalJobs: numberOrNull(unit.fatalJobs, `${where}: fatalJobs`),
    kpis: readings,
    reportReadable: unit.reportReadable as boolean,
    failures: [...recorded, ...failures],
    firstFailureAtMs: instantOrNull(unit.firstFailureAt, `${where}: firstFailureAt`),
    startedAtMs: instantOrNull(unit.startedAt, `${where}: startedAt`),
    endedAtMs: instantOrNull(unit.endedAt, `${where}: endedAt`),
    runningMs: numberOrNull(unit.runningMs, `${where}: runningMs`),
    longestInformationalMs: unitPlan.longestInformationalMs,
    stepEndedAtMs: instantOrNull(stepRecord.endedAt, `record step ${step.id}: endedAt`)
  };
}

function tallyFromRecord(value: unknown): Record<string, StepTally> {
  const tallyRecord = objectAt(value, "record.tally");
  const byStep = objectAt(tallyRecord.byStep, "record.tally.byStep");
  const unmeasured = new Map<string, string>();
  for (const raw of arrayAt(tallyRecord.unmeasured, "record.tally.unmeasured")) {
    const entry = objectAt(raw, "record.tally.unmeasured[]");
    const step = stringAt(entry.step, "record.tally.unmeasured[].step");
    if (unmeasured.has(step)) fail(`record.tally.unmeasured names ${step} twice`);
    unmeasured.set(step, stringAt(entry.reason, `record.tally.unmeasured ${step}: reason`));
  }
  const tally: Record<string, StepTally> = {};
  const totals = Object.fromEntries(tallyFields.map((field) => [field, 0])) as Record<
    (typeof tallyFields)[number],
    number
  >;
  for (const [step, entry] of Object.entries(byStep)) {
    if (unmeasured.has(step)) fail(`record.tally: ${step} is both counted and unmeasured`);
    const counts = objectAt(entry, `record.tally.byStep.${step}`);
    const absent = tallyFields.filter((field) => !(isInstant(counts[field]) && counts[field] >= 0));
    if (absent.length > 0)
      fail(
        `record.tally.byStep.${step} lacks ${absent.join(", ")}: an unread tally goes in tally.unmeasured`
      );
    for (const field of tallyFields) totals[field] += counts[field] as number;
    tally[step] = {
      measured: true,
      misses: counts.misses as number,
      liveLocalMisses: counts.liveLocalMisses as number,
      liveRemoteTokens: counts.liveRemoteTokens as number,
      realRemoteRows: counts.realRemoteRows as number,
      dollars: counts.dollars as number
    };
  }
  for (const [step, reason] of unmeasured) tally[step] = { measured: false, reason };
  for (const field of tallyFields) {
    const top = tallyRecord[field];
    if (!isInstant(top)) fail(`record.tally.${field} must be a number (the sum of byStep)`);
    if (Math.abs((top as number) - totals[field]) > 1e-9)
      fail(`record.tally.${field} is ${String(top)}, but byStep sums to ${totals[field]}`);
  }
  return tally;
}

const sha256Hex = /^[0-9a-f]{64}$/u;

/**
 * C7 and C8 on one observation (2, F6): C7 HEAD is the commit and `git status --porcelain` is
 * empty; C8 the newer-file scan is empty, the lockfile and helper-source digests are sha256 hex,
 * and the provisioning digests a non-empty object of sha256 hex. Returns the first violation as a
 * refusal (the runner refuses with it at the start), or null.
 */
export function observedRefusal(
  value: unknown,
  commit: string
): { condition: "C7" | "C8"; detail: string } | null {
  if (!isObject(value)) return { condition: "C7", detail: "no C7/C8 observation" };
  const absent = observedKeys.filter((key) => value[key] === undefined);
  if (absent.length > 0)
    return { condition: "C7", detail: `the observation lacks ${absent.join(", ")}` };
  if (value.head !== commit)
    return { condition: "C7", detail: `HEAD ${String(value.head)} is not ${commit}` };
  if (value.statusPorcelain !== "")
    return {
      condition: "C7",
      detail:
        typeof value.statusPorcelain === "string"
          ? `git status --porcelain is not empty: ${value.statusPorcelain.slice(0, 160)}`
          : "git status --porcelain was not read"
    };
  if (!Array.isArray(value.newerFiles) || value.newerFiles.length > 0)
    return {
      condition: "C8",
      detail: Array.isArray(value.newerFiles)
        ? `newer files: ${value.newerFiles.slice(0, 5).map(String).join(", ")}`
        : "the newer-file scan was not read"
    };
  for (const key of ["lockfileSha256", "helperSourcesSha256"] as const)
    if (typeof value[key] !== "string" || !sha256Hex.test(value[key]))
      return { condition: "C8", detail: `${key} is not a sha256` };
  const digests = value.provisioningDigests;
  if (
    !isObject(digests) ||
    Object.keys(digests).length === 0 ||
    Object.values(digests).some((digest) => typeof digest !== "string" || !sha256Hex.test(digest))
  )
    return { condition: "C8", detail: "provisioningDigests is not a non-empty object of sha256" };
  return null;
}

function observedClean(value: unknown, commit: string): { clean: boolean; detail: string } {
  const observed = objectAt(value, "record.observed");
  const atStart = objectAt(observed.atStart, "record.observed.atStart");
  const startRefusal = observedRefusal(atStart, commit);
  if (startRefusal !== null)
    fail(
      `record.observed.atStart: ${startRefusal.condition} ${startRefusal.detail}: a run that ran must have passed C7/C8 at its start`
    );
  const afterTally = observed.afterTally;
  if (!isObject(afterTally))
    return { clean: false, detail: "C7/C8 were not repeated after the tally" };
  const afterRefusal = observedRefusal(afterTally, commit);
  if (afterRefusal !== null)
    return {
      clean: false,
      detail: `C7/C8 after the tally: ${afterRefusal.condition} ${afterRefusal.detail}`
    };
  const changed = observedKeys.filter(
    (key) => canonicalJson(atStart[key]) !== canonicalJson(afterTally[key])
  );
  return changed.length === 0
    ? { clean: true, detail: "" }
    : {
        clean: false,
        detail: `C7/C8 after the tally differ from the run's start: ${changed.join(", ")}`
      };
}

/** Under 50 items the Unsorted target does not apply (5.1); the shape targets always do. */
export const unsortedMinItems = 50;

/**
 * Whether a not-applicable line stays not applicable under the plan's shape flag (F7): with the
 * flag true, only an Unsorted line whose `detail.items` is under 50; with the flag not true, any.
 */
export function applicableUnderFlag(line: KpiLine, shapeGating: boolean): boolean {
  if (!shapeGating || !shapeGatedIds.has(line.id)) return true;
  const items = (line.detail as Record<string, unknown> | undefined)?.items;
  return line.id.startsWith("unsorted.") && typeof items === "number" && items < unsortedMinItems;
}

/** The KPI readings of each gating unit, and the failures of lines nobody expected (B5). */
function kpiJudgement(
  plan: PlanJson,
  unitPlans: readonly GatingUnitPlan[],
  lines: readonly KpiLine[]
): { readings: Map<string, KpiReading[]>; failures: Map<string, string[]> } {
  const expected = unitPlans.flatMap((unitPlan) => unitPlan.kpis);
  let problems;
  try {
    problems = gatingProblems(lines, expected, plan.soakStyleShapeGating === true);
  } catch (error) {
    return fail(`record.kpis: ${(error as Error).message}`);
  }
  const absent = new Set(problems.absent.map(lineKeyOf));
  const missing = new Map(problems.missing.map((line) => [lineKeyOf(line), line]));
  const outOfBar = new Set(problems.outOfBar.map(lineKeyOf));
  // F7: under a true flag a shape line is never "not applicable", and an Unsorted line only when
  // its detail says the tree held fewer than 50 items; any other is a missing gating line.
  const notApplicable = new Set<string>();
  for (const line of problems.notApplicable) {
    if (!(isNotApplicable(line) && applicableUnderFlag(line, plan.soakStyleShapeGating === true)))
      missing.set(lineKeyOf(line), line);
    else notApplicable.add(lineKeyOf(line));
  }
  const readings = new Map<string, KpiReading[]>();
  for (const unitPlan of unitPlans) {
    const list: KpiReading[] = [];
    for (const key of unitPlan.kpis) {
      const k = lineKeyOf(key);
      const id = keyLabel(key);
      if (notApplicable.has(k)) continue;
      if (absent.has(k)) list.push({ id, status: "missing", within: null, reason: "no KPI line" });
      else if (missing.has(k))
        list.push({
          id,
          status: "missing",
          within: null,
          reason: missing.get(k)?.reason ?? "missing"
        });
      else if (outOfBar.has(k)) list.push({ id, status: "measured", within: false });
      else list.push({ id, status: "measured", within: true });
    }
    readings.set(unitPlan.unit, list);
  }
  const failures = new Map<string, string[]>();
  const place = (line: KpiLine, why: string) => {
    const owners = unitPlans.filter((unitPlan) => unitPlan.step.id === line.step);
    const owner = owners.at(-1);
    if (owner === undefined)
      fail(`record.kpis: ${keyLabel(line)} is ${why}, and no gating unit of its step can carry it`);
    failures.set(owner!.unit, [...(failures.get(owner!.unit) ?? []), `${keyLabel(line)} ${why}`]);
  };
  for (const line of problems.unexpected)
    place(line, "is a gating line nobody expected, not within its bar");
  for (const line of problems.unregistered)
    place(line, "is measured as reported although soakStyleShapeGating makes it gate");
  return { readings, failures };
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
    if (typeof record.buildInterrupted !== "boolean")
      fail("a recovered record's buildInterrupted must be a boolean");
    // A recovered run reads no plan and no tally (3.4); no row it can reach reads the factor.
    return {
      observations: {
        outcome: "recovered",
        startedStep: startedStep as string | null,
        buildInterrupted: record.buildInterrupted as boolean
      },
      hardEndOverrunFactor: 1
    };
  }
  if (record.recovered !== false) fail("record.recovered must be a boolean");
  if (!("refused" in record))
    fail(
      "record.refused must be present: null for a run that ran, {condition, detail} for a refusal"
    );
  if (record.refused !== null) {
    // A refusal reads no plan (S6): it may come before the plan is read.
    const refused = objectAt(record.refused, "record.refused");
    return {
      observations: {
        outcome: "refused",
        condition: stringAt(refused.condition, "record.refused.condition") as RefusalCondition,
        detail: typeof refused.detail === "string" ? refused.detail : ""
      },
      hardEndOverrunFactor: 1
    };
  }
  const plan = readPlan(record.plan, "record.plan");
  const times = objectAt(record.times, "record.times");
  const runEndedAtMs = instantAt(times.endAt, "record.times.endAt");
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
  for (const step of plan.steps)
    if (!stepById.has(step.id)) fail(`record.steps has no step ${step.id} of the plan (S2)`);
  const lines = recordLines(record.kpis);
  const unitPlans = gatingUnitsOf(plan);
  const { readings, failures } = kpiJudgement(plan, unitPlans, lines);
  const units = unitPlans.map((unitPlan) =>
    unitFromRecord(
      unitPlan,
      stepById.get(unitPlan.step.id) as Json,
      readings.get(unitPlan.unit) ?? [],
      failures.get(unitPlan.unit) ?? []
    )
  );
  const startedSteps = steps
    .filter((step) => step.started === true)
    .map((step) => step.id as string);
  const { clean, detail } = observedClean(
    record.observed,
    stringAt(record.commit, "record.commit")
  );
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
      runEndedAtMs,
      plannedUnits: unitPlans.map((unitPlan) => unitPlan.unit),
      units,
      startedSteps,
      tally: tallyFromRecord(record.tally),
      afterTallyClean: clean,
      afterTallyDetail: detail,
      hostEvents
    },
    hardEndOverrunFactor: plan.hardEndOverrunFactor
  };
}

/** The verdict a record gives (gate X (b); the runner computes its own line with it, S9). */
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
