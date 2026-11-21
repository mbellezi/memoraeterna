// Builders shared by the nightly runner's tests and negative controls (T194a). Synthetic only.
import type { MeasuredTally, PlanJson, RunObservations, UnitObservation } from "./verdict.ts";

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
    hardEndAtMs: hardEnd,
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

/** A small registered plan: a gating timing step with two units, a gating journey, a reported step, the soak. */
export function planFixture(overrides: Partial<PlanJson> = {}): PlanJson {
  return {
    schema: "memora-nightly-plan/v1",
    hardEndOverrunFactor: 1.5,
    soakStyleShapeGating: true,
    registeredLengthMinutes: 420,
    startLoadThreshold: 8,
    minFreeDiskGiB: 40,
    steps: [
      {
        id: "firstrun",
        profile: "fr2",
        gating: true,
        timing: true,
        fatalJobs: ["topic-naming", "relations"],
        units: ["firstrun.replay1", "firstrun.replay2"],
        command: "npm",
        argv: ["run", "firstrun:e2e", "--", "--replays", "2"],
        env: { MEMORA_RELATIONS_DRAIN: "1" },
        timeoutMinutes: 180,
        kpis: [
          {
            id: "firstrun.replay1.minutes",
            bar: "<=10",
            gating: true,
            gatingUnit: "firstrun.replay1"
          },
          {
            id: "firstrun.replay2.minutes",
            bar: "<=10",
            gating: true,
            gatingUnit: "firstrun.replay2"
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
        kpis: [{ id: "j1.gestures", bar: "<=2", gating: true }]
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
        kpis: [{ id: "cmdk.p95", bar: "<=150", gating: false }]
      },
      {
        id: "soak-style",
        profile: "soak",
        gating: true,
        timing: false,
        fatalJobs: ["any"],
        command: "npx",
        argv: ["tsx", "scripts/soak/run.ts"],
        env: {},
        timeoutMinutes: 170,
        kpis: [
          { id: "soak.stuck", bar: "=0", gating: true },
          { id: "soak.meanDepth", bar: "<=4.5", gating: "soakStyleShapeGating" },
          { id: "soak.internal4to9", bar: ">=80", gating: "soakStyleShapeGating" },
          { id: "soak.singleChildChains", bar: "=0", gating: "soakStyleShapeGating" },
          { id: "soak.unsorted", bar: "<=2", gating: "soakStyleShapeGating" }
        ]
      }
    ],
    ...overrides
  };
}

export interface RecordOptions {
  runId: string;
  commit: string;
  plan?: PlanJson;
  provisioned?: unknown;
  /** Overrides applied to unit records by id. */
  units?: Record<string, Record<string, unknown>>;
  kpis?: Record<
    string,
    Partial<{ value: number; within: boolean | null; status: string; bar: string }>
  >;
  hostEvents?: { kind: string; at: string; evidence: string }[];
  byStep?: Record<string, Record<string, number>>;
  afterTally?: unknown;
  refused?: { condition: string; detail: string } | null;
}

const kpiValues: Record<string, number> = {
  "firstrun.replay1.minutes": 7.9,
  "firstrun.replay2.minutes": 8.1,
  "j1.gestures": 2,
  "cmdk.p95": 90,
  "soak.stuck": 0,
  "soak.meanDepth": 3.9,
  "soak.internal4to9": 91,
  "soak.singleChildChains": 0,
  "soak.unsorted": 1.2
};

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
        longestInformationalMs: 10 * minute,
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
  const kpis = plan.steps.flatMap((step) =>
    step.kpis.map((kpi) => ({
      id: kpi.id,
      profile: step.profile,
      step: step.id,
      unit: "",
      bar: kpi.bar,
      gating:
        kpi.gating === true ||
        (kpi.gating === "soakStyleShapeGating" && plan.soakStyleShapeGating === true),
      status: "measured",
      value: kpiValues[kpi.id] ?? 0,
      within: true,
      reason: null,
      ...(options.kpis?.[kpi.id] ?? {})
    }))
  );
  const digests = { headAtLoad: options.commit, statusPorcelain: "", nodeModules: "1".repeat(64) };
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
      hardEndAt: new Date(hardEnd).toISOString()
    },
    host: { loadAvgAtStart: 1.2, freeDiskGiB: 151, onAc: true },
    hostEvents: options.hostEvents ?? [],
    stalls: [],
    refused: options.refused ?? null,
    observed: {
      commit: options.commit,
      atStart: digests,
      afterTally: options.afterTally === undefined ? digests : options.afterTally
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
    tally: {
      misses: 0,
      liveLocalMisses: 0,
      liveRemoteTokens: 0,
      realRemoteRows: 0,
      dollars: 0,
      unmeasured: [],
      byStep: Object.fromEntries(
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
      )
    },
    rule: null,
    verdict: null,
    reasons: [],
    recovered: false
  };
}
