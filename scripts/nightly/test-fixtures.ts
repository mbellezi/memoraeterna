// Builders shared by the nightly runner's tests and negative controls (T194a). Synthetic only.
import { measured, missing, tableRow, type KpiLine } from "../kpi/lines.ts";
import type { Progress } from "./runlog.ts";
import {
  shapeGatedIds,
  type MeasuredTally,
  type PlanJson,
  type PlanKpi,
  type RunObservations,
  type UnitObservation
} from "./verdict.ts";

export const minute = 60_000;
export const t0 = Date.parse("2026-12-03T00:30:00.000Z");
export const at = (minutes: number): number => t0 + minutes * minute;
export const isoAt = (minutes: number): string => new Date(at(minutes)).toISOString();
export const hardEnd = at(9 * 60);

export const commitA = "a".repeat(40);
export const commitB = "b".repeat(40);
export const commitI01 = "c".repeat(40);

export const zeroTally: MeasuredTally = {
  measured: true,
  misses: 0,
  liveLocalMisses: 0,
  liveRemoteTokens: 0,
  realRemoteRows: 0,
  dollars: 0
};

/** A unit that passed: done, exit 0, no fatal job, its KPI in bar, from minute 10 to 20. */
export function passUnit(overrides: Partial<UnitObservation> = {}): UnitObservation {
  return {
    id: "u1",
    state: "done",
    exitCode: 0,
    fatalJobs: 0,
    kpis: [{ id: "u1.kpi", status: "measured", within: true }],
    reportReadable: true,
    failures: [],
    firstFailureAtMs: null,
    startedAtMs: at(10),
    endedAtMs: at(20),
    runningMs: 10 * minute,
    longestInformationalMs: 12 * minute,
    stepEndedAtMs: at(20),
    ...overrides
  };
}

export function notStartedUnit(
  id: string,
  overrides: Partial<UnitObservation> = {}
): UnitObservation {
  return {
    id,
    state: "not-started",
    exitCode: null,
    fatalJobs: null,
    kpis: [{ id: `${id}.kpi`, status: "missing", within: null }],
    reportReadable: false,
    failures: [],
    firstFailureAtMs: null,
    startedAtMs: null,
    endedAtMs: null,
    runningMs: null,
    longestInformationalMs: 12 * minute,
    stepEndedAtMs: null,
    ...overrides
  };
}

export type Ran = Extract<RunObservations, { outcome: "ran" }>;

/** A run of the given units, each in its own started step named like the unit, tally 0. */
export function ran(units: UnitObservation[], overrides: Partial<Ran> = {}): Ran {
  const started = units.filter((unit) => unit.state !== "not-started").map((unit) => unit.id);
  const startedSteps = ["prepare", ...started];
  return {
    outcome: "ran",
    runEndedAtMs: hardEnd + 10 * minute,
    plannedUnits: units.map((unit) => unit.id),
    units,
    startedSteps,
    tally: Object.fromEntries(startedSteps.map((step) => [step, zeroTally])),
    afterTallyClean: true,
    afterTallyDetail: "",
    hostEvents: [],
    ...overrides
  };
}

/** A plan KPI with the table's bar and gating written out (N2), plus `extra`. */
export function planKpi(id: string, profile: string | null, extra: Partial<PlanKpi> = {}): PlanKpi {
  const row = tableRow(id);
  return { id, profile, bar: row.bar, gating: row.gating, ...extra };
}

/** A small registered plan with the collector's KPI ids, every KPI's bar and gating written out. */
export function planFixture(overrides: Partial<PlanJson> = {}): PlanJson {
  const plan = basePlan(overrides);
  return {
    ...plan,
    steps: plan.steps.map((step) => ({
      ...step,
      kpis: step.kpis.map((kpi) => planKpi(kpi.id, kpi.profile, kpi))
    }))
  };
}

function basePlan(overrides: Partial<PlanJson>): PlanJson {
  return {
    schema: "memora-nightly-plan/v1",
    hardEndOverrunFactor: 1.5,
    soakStyleShapeGating: true,
    registeredLengthMinutes: 420,
    startLoadThreshold: 8,
    minFreeDiskGiB: 40,
    steps: [
      {
        id: "static",
        profile: "tree",
        gating: true,
        timing: false,
        fatalJobs: [],
        command: "node",
        argv: ["scripts/quality-ratchet.mjs"],
        env: {},
        timeoutMinutes: 10,
        kpis: [
          { id: "rawPaletteClasses", profile: null },
          { id: "pollers", profile: null }
        ]
      },
      {
        id: "firstrun",
        profile: "fr2",
        gating: true,
        timing: true,
        fatalJobs: ["topic-naming", "relations"],
        units: ["firstrun.replay1", "firstrun.replay2"],
        longestInformationalMs: {
          "firstrun.replay1": 10 * minute,
          "firstrun.replay2": 10 * minute
        },
        command: "npm",
        argv: ["run", "firstrun:e2e", "--", "--replays", "2"],
        env: { MEMORA_RELATIONS_DRAIN: "1" },
        timeoutMinutes: 180,
        kpis: [
          { id: "firstrun.replay1.minutes", profile: "fr2", gatingUnit: "firstrun.replay1" },
          {
            id: "firstrun.replay2.minutes",
            profile: "fr2",
            gatingUnit: "firstrun.replay2",
            bar: "<=10"
          }
        ]
      },
      {
        id: "j1",
        profile: "base-j",
        gating: true,
        timing: false,
        fatalJobs: [],
        command: "npx",
        argv: ["playwright", "test", "e2e/journeys/j1.spec.ts"],
        env: {},
        timeoutMinutes: 30,
        kpis: [{ id: "import.gestures", profile: "base-j" }]
      },
      {
        id: "cmdk",
        profile: "base-j",
        gating: false,
        timing: false,
        fatalJobs: [],
        command: "npx",
        argv: ["playwright", "test", "e2e/cmdk-latency.spec.ts"],
        env: {},
        timeoutMinutes: 20,
        kpis: [{ id: "cmdk.p95", profile: "base-j" }]
      },
      {
        id: "soak-style",
        profile: "soak-style",
        gating: true,
        timing: false,
        fatalJobs: ["any"],
        command: "npx",
        argv: ["tsx", "scripts/soak/run.ts"],
        env: {},
        timeoutMinutes: 170,
        kpis: [
          { id: "jobs.stuck", profile: "soak-style" },
          { id: "shape.soak.meanDepth", profile: "soak-style", gating: "soakStyleShapeGating" },
          {
            id: "shape.soak.fanOutInTarget",
            profile: "soak-style",
            gating: "soakStyleShapeGating"
          },
          {
            id: "shape.soak.singleChildChains",
            profile: "soak-style",
            gating: "soakStyleShapeGating"
          },
          { id: "unsorted.soak", profile: "soak-style", gating: "soakStyleShapeGating" }
        ]
      }
    ],
    ...overrides
  };
}

/** Values given to the collector's constructors (percent ids take a share 0 to 1). */
export const kpiValues: Record<string, number> = {
  rawPaletteClasses: 150,
  pollers: 0,
  "firstrun.replay1.minutes": 7.9,
  "firstrun.replay2.minutes": 8.1,
  "import.gestures": 2,
  "cmdk.p95": 90,
  "jobs.stuck": 0,
  "shape.soak.meanDepth": 3.9,
  "shape.soak.fanOutInTarget": 0.91,
  "shape.soak.singleChildChains": 0,
  "unsorted.soak": 0.012
};

export const digests = (commit: string) => ({
  head: commit,
  statusPorcelain: "",
  newerFiles: [],
  lockfileSha256: "1".repeat(64),
  helperSourcesSha256: "2".repeat(64),
  provisioningDigests: { models: "3".repeat(64), cassettes: "4".repeat(64) }
});

export interface RecordOptions {
  runId: string;
  commit: string;
  plan?: PlanJson;
  provisioned?: unknown;
  /** Overrides applied to unit records by id. */
  units?: Record<string, Record<string, unknown>>;
  /** A value per KPI id (null: a missing line). */
  values?: Record<string, number | null>;
  /** Edits the built lines (to make one the collector refuses). */
  patchLines?: (lines: Record<string, unknown>[]) => void;
  hostEvents?: { kind: string; at: string; evidence: string }[];
  byStep?: Record<string, Record<string, number>>;
  afterTally?: unknown;
  refused?: { condition: string; detail: string } | null;
}

/** The record's KPI lines for a plan, through the collector's constructors. */
export function linesFor(plan: PlanJson, values: Record<string, number | null> = {}): KpiLine[] {
  return plan.steps.flatMap((step) =>
    step.kpis.map((kpi) => {
      const value = kpi.id in values ? values[kpi.id] : kpiValues[kpi.id];
      const context = {
        step: step.id,
        profile: kpi.profile,
        ...(shapeGatedIds.has(kpi.id) ? { gating: plan.soakStyleShapeGating === true } : {})
      };
      return value === null || value === undefined
        ? missing(kpi.id, context, "not produced")
        : measured(kpi.id, value, context);
    })
  );
}

/**
 * A `memora-nightly/v1` record of a green run of `planFixture()`; its `verdict`/`rule`/`reasons`
 * are left for the caller to fill from `recomputeRecord`.
 */
export function recordFixture(options: RecordOptions): Record<string, unknown> {
  const plan = options.plan ?? planFixture();
  const kind = options.runId.startsWith("X-")
    ? "exit"
    : options.runId.startsWith("F7-")
      ? "f7"
      : "informational";
  let minuteAt = 10;
  const steps = plan.steps.map((step) => {
    const units = (step.units ?? [step.id]).map((id) => {
      const start = minuteAt;
      minuteAt += 10;
      return {
        id,
        state: "done",
        outcome: "pass",
        exitCode: 0,
        fatalJobs: 0,
        startedAt: isoAt(start),
        endedAt: isoAt(start + 9),
        runningMs: 9 * minute,
        reportReadable: true,
        failures: [],
        firstFailureAt: null,
        ...(options.units?.[id] ?? {})
      };
    });
    return {
      id: step.id,
      profile: step.profile,
      started: true,
      startedAt: units[0]?.startedAt,
      endedAt: units.at(-1)?.endedAt,
      argvEnvSha256: "0".repeat(64),
      units,
      killed: [],
      artifacts: []
    };
  });
  const kpis = linesFor(plan, options.values) as unknown as Record<string, unknown>[];
  options.patchLines?.(kpis);
  const byStep = Object.fromEntries(
    plan.steps.map((step) => [
      step.id,
      {
        misses: 0,
        liveLocalMisses: 0,
        liveRemoteTokens: 0,
        realRemoteRows: 0,
        dollars: 0,
        ...(options.byStep?.[step.id] ?? {})
      }
    ])
  );
  const totals = Object.fromEntries(
    ["misses", "liveLocalMisses", "liveRemoteTokens", "realRemoteRows", "dollars"].map((field) => [
      field,
      Object.values(byStep).reduce(
        (sum, entry) => sum + (entry as Record<string, number>)[field]!,
        0
      )
    ])
  );
  return {
    schema: "memora-nightly/v1",
    runId: options.runId,
    kind,
    localDate: "2026-12-03",
    commit: options.commit,
    zone: "-03",
    times: {
      startAt: isoAt(0),
      lockAt: isoAt(1),
      firstStepAt: isoAt(5),
      registeredEndAt: isoAt(420),
      hardEndAt: new Date(hardEnd).toISOString(),
      endAt: isoAt(400)
    },
    host: { loadAvgAtStart: 1.2, freeDiskGiB: 151, onAc: true },
    hostEvents: options.hostEvents ?? [],
    stalls: [],
    refused: options.refused ?? null,
    observed: {
      commit: options.commit,
      atStart: digests(options.commit),
      afterTally: options.afterTally === undefined ? digests(options.commit) : options.afterTally
    },
    provisioned: options.provisioned ?? {
      node_modules: "2".repeat(64),
      mlxHelper: { sha256: "3".repeat(64) }
    },
    bases: { "env-g": { preparedAt: commitI01, digest: "4".repeat(64) } },
    cassettes: { "firstrun-hybrid-f6": "5".repeat(64), "journeys-f6": "6".repeat(64) },
    plan,
    steps,
    kpis,
    tally: { ...totals, unmeasured: [], byStep },
    rule: null,
    verdict: null,
    reasons: [],
    recovered: false
  };
}

/** A progress file of a run whose build is done, whose steps started in order, last beating at minute 120. */
export function progressFixture(
  runId: string,
  steps: string[],
  overrides: Partial<Progress> = {}
): Progress {
  return {
    schema: "memora-nightly-progress/v1",
    runId,
    kind: runId.startsWith("X-") ? "exit" : runId.startsWith("F7-") ? "f7" : "informational",
    commit: commitA,
    pid: 812,
    startedAt: new Date(t0).toISOString(),
    // The last heartbeat: two hours into the run.
    heartbeatAt: isoAt(120),
    build: "done",
    locked: true,
    steps,
    ...overrides
  };
}

/** The steps a `recordFixture` run started (its progress must name the same). */
export const planStepIds = (plan: PlanJson = planFixture()) => plan.steps.map((step) => step.id);
