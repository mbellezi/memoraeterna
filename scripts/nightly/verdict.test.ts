import { describe, expect, it } from "vitest";

import {
  c1Processes,
  c1Refusals,
  checkStartConditions,
  createSleepDetector,
  firstRefusal,
  pmsetSleepLines,
  sightSlotConflicts
} from "./host.ts";
import {
  at,
  hardEnd,
  minute,
  notStartedUnit,
  passUnit,
  planFixture,
  ran,
  recordFixture,
  t0,
  zeroTally,
  commitA
} from "./test-fixtures.ts";
import {
  firstHostEvent,
  isRealRemoteRow,
  observationsFromRecord,
  parseBar,
  recomputeRecord,
  refusalConditions,
  tallyFromReadAttempts,
  unitOutcome,
  unitStates,
  verdict,
  VerdictInputError,
  withinBar,
  withinBarWithMargin,
  type HostEvent,
  type KpiReading,
  type RunObservations,
  type UnitObservation
} from "./verdict.ts";

const factor = 1.5;
const v = (observations: RunObservations) => verdict(observations, factor);
const hardEndEvent: HostEvent = { kind: "hard-end", atMs: hardEnd, evidence: "hard end" };
/** A unit interrupted at the hard end after `runningMinutes` of a 12-minute longest informational run. */
const interrupted = (
  id: string,
  runningMinutes: number,
  overrides: Partial<UnitObservation> = {}
) =>
  passUnit({
    id,
    state: "interrupted",
    exitCode: null,
    kpis: [{ id: `${id}.kpi`, status: "missing", within: null }],
    reportReadable: false,
    startedAtMs: hardEnd - runningMinutes * minute,
    endedAtMs: hardEnd,
    runningMs: runningMinutes * minute,
    longestInformationalMs: 12 * minute,
    stepEndedAtMs: hardEnd,
    ...overrides
  });

describe("the unit table (exit-runs.md 3.2), one case per row", () => {
  it("U1: interrupted past hardEndOverrunFactor × its longest informational duration fails at the overrun", () => {
    const unit = interrupted("j-idle", 20);
    expect(unitOutcome(unit, factor, hardEnd)).toMatchObject({
      row: "U1",
      outcome: "fail",
      tEndMs: hardEnd - 20 * minute + 18 * minute
    });
  });

  it("U1 does not apply without a longest informational duration", () => {
    const unit = interrupted("j-idle", 20, { longestInformationalMs: null });
    expect(unitOutcome(unit, factor, hardEnd).row).toBe("U2");
  });

  it("U2: interrupted within the factor, or never started, with no failure observed is unfinished", () => {
    expect(unitOutcome(interrupted("j5", 15), factor, hardEnd)).toMatchObject({
      row: "U2",
      outcome: "unfinished",
      tEndMs: hardEnd
    });
    expect(unitOutcome(notStartedUnit("j2"), factor, hardEnd)).toMatchObject({
      row: "U2",
      tEndMs: hardEnd
    });
    expect(
      unitOutcome(notStartedUnit("j2", { stepEndedAtMs: at(100) }), factor, hardEnd).tEndMs
    ).toBe(at(100));
  });

  it("U3: crashed fails", () => {
    expect(
      unitOutcome(passUnit({ state: "crashed", exitCode: null }), factor, hardEnd)
    ).toMatchObject({
      row: "U3",
      outcome: "fail",
      tEndMs: at(20)
    });
  });

  it("U4: fatal jobs above 0 fail, even with exit 0", () => {
    expect(unitOutcome(passUnit({ fatalJobs: 2 }), factor, hardEnd)).toMatchObject({
      row: "U4",
      outcome: "fail"
    });
  });

  it("U5: a gating KPI measured out of bar fails", () => {
    const unit = passUnit({ kpis: [{ id: "tpg.minutes", status: "measured", within: false }] });
    expect(unitOutcome(unit, factor, hardEnd)).toMatchObject({ row: "U5", outcome: "fail" });
  });

  it("U6: done, exit 0, no fatal job and every gating KPI measured in bar passes", () => {
    expect(unitOutcome(passUnit(), factor, hardEnd)).toMatchObject({
      row: "U6",
      outcome: "pass",
      tEndMs: at(20)
    });
    expect(unitOutcome(passUnit({ kpis: [] }), factor, hardEnd).row).toBe("U6");
  });

  it.each<[string, Partial<UnitObservation>]>([
    ["exit 1", { exitCode: 1 }],
    ["no exit code", { exitCode: null }],
    ["failed", { state: "failed", exitCode: 1 }],
    ["timeout", { state: "timeout", exitCode: null }],
    ["a gating KPI missing", { kpis: [{ id: "k", status: "missing", within: null }] }],
    [
      "a gating KPI measured without a within",
      { kpis: [{ id: "k", status: "measured", within: null }] }
    ],
    ["no readable report", { reportReadable: false }],
    ["fatal jobs not read", { fatalJobs: null }],
    ["a survivor", { failures: ["survivor: 4242 Electron alive 30 s after exit"] }]
  ])("U7: anything else fails (%s)", (_name, overrides) => {
    expect(unitOutcome(passUnit(overrides), factor, hardEnd)).toMatchObject({
      row: "U7",
      outcome: "fail"
    });
  });

  it("an interrupted unit failed by a fatal job ends at its first failure", () => {
    const unit = interrupted("j5", 15, { fatalJobs: 1, firstFailureAtMs: hardEnd - 5 * minute });
    expect(unitOutcome(unit, factor, hardEnd)).toMatchObject({
      row: "U4",
      tEndMs: hardEnd - 5 * minute
    });
  });
});

describe("the run table (exit-runs.md 3.3), one case per row", () => {
  it("row 1: a failed build, C1's own leftover, a tally above 0 or unmeasured are red", () => {
    expect(v({ outcome: "refused", condition: "C5", detail: "build failed" })).toMatchObject({
      verdict: "red",
      rule: 1
    });
    expect(v({ outcome: "refused", condition: "C1-leftover", detail: "x" })).toMatchObject({
      verdict: "red",
      rule: 1
    });
    const unit = passUnit();
    expect(
      v(ran([unit], { tally: { prepare: zeroTally, u1: { ...zeroTally, dollars: 0.01 } } }))
    ).toMatchObject({
      verdict: "red",
      rule: 1
    });
    expect(
      v(ran([unit], { tally: { prepare: zeroTally, u1: { measured: false, reason: "no copy" } } }))
    ).toMatchObject({
      verdict: "red",
      rule: 1
    });
    expect(v(ran([unit], { tally: { prepare: zeroTally } }))).toMatchObject({
      verdict: "red",
      rule: 1
    });
  });

  it.each(
    refusalConditions.filter((condition) => condition !== "C5" && condition !== "C1-leftover")
  )("row 2: refused %s is inconclusive", (condition) => {
    expect(v({ outcome: "refused", condition, detail: "x" })).toMatchObject({
      verdict: "inconclusive",
      rule: 2
    });
  });

  it("row 3: a gating unit failing before the first host event is red", () => {
    const failed = passUnit({ exitCode: 1 });
    expect(v(ran([failed]))).toMatchObject({ verdict: "red", rule: 3, hStarMs: null });
    expect(
      v(ran([failed], { hostEvents: [{ kind: "sleep", atMs: at(30), evidence: "z" }] }))
    ).toMatchObject({
      verdict: "red",
      rule: 3
    });
  });

  it("row 3: a never-started unit with no host event is valid unfinished, so red", () => {
    expect(v(ran([passUnit(), notStartedUnit("u2")]))).toMatchObject({ verdict: "red", rule: 3 });
  });

  it("row 4: a host event with no valid unit before it is inconclusive", () => {
    const failed = passUnit({ exitCode: 1 });
    expect(
      v(ran([failed], { hostEvents: [{ kind: "battery", atMs: at(15), evidence: "b" }] }))
    ).toMatchObject({
      verdict: "inconclusive",
      rule: 4,
      hStarMs: at(15)
    });
  });

  it("row 5: every unit passed, tally 0, no host event is green", () => {
    expect(
      v(ran([passUnit(), passUnit({ id: "u2", startedAtMs: at(20), endedAtMs: at(30) })]))
    ).toMatchObject({
      verdict: "green",
      rule: 5,
      hStarMs: null
    });
  });

  it("a recovered run is red with a started step, else inconclusive no-step-started", () => {
    expect(v({ outcome: "recovered", startedStep: "firstrun" })).toMatchObject({
      verdict: "red",
      rule: 1
    });
    expect(v({ outcome: "recovered", startedStep: null })).toMatchObject({
      verdict: "inconclusive",
      rule: 2,
      reasons: [expect.stringContaining("no-step-started")]
    });
  });

  it("a run that started no step is inconclusive no-step-started", () => {
    expect(v(ran([notStartedUnit("u1")], { startedSteps: [], tally: {} }))).toMatchObject({
      verdict: "inconclusive",
      rule: 2
    });
  });
});

describe("h*", () => {
  it("is the first host event at which a gating unit had not ended; a unit ending at that instant had not", () => {
    const unit = passUnit();
    expect(firstHostEvent([unit], [{ kind: "sleep", atMs: at(21), evidence: "" }])).toBeNull();
    expect(firstHostEvent([unit], [{ kind: "sleep", atMs: at(20), evidence: "" }])?.atMs).toBe(
      at(20)
    );
    expect(
      firstHostEvent(
        [unit],
        [
          { kind: "battery", atMs: at(15), evidence: "" },
          { kind: "sleep", atMs: at(5), evidence: "" }
        ]
      )?.atMs
    ).toBe(at(5));
  });

  it("a failure at the very instant of h* is not before it: inconclusive", () => {
    const failed = passUnit({ exitCode: 1 });
    expect(
      v(ran([failed], { hostEvents: [{ kind: "sleep", atMs: at(20), evidence: "" }] })).rule
    ).toBe(4);
  });
});

describe("table-driven cases (exit-runs.md 3.5)", () => {
  describe("red, rule 1", () => {
    it("a miss: hard end during J5", () => {
      const j5 = interrupted("j5", 15);
      const result = v(
        ran([j5], {
          hostEvents: [hardEndEvent],
          tally: { prepare: zeroTally, j5: { ...zeroTally, misses: 1 } }
        })
      );
      expect(result).toMatchObject({ verdict: "red", rule: 1 });
    });

    it("a miss in a reported step", () => {
      const result = v(
        ran([passUnit()], {
          startedSteps: ["prepare", "u1", "cmdk"],
          tally: { prepare: zeroTally, u1: zeroTally, cmdk: { ...zeroTally, misses: 1 } }
        })
      );
      expect(result).toMatchObject({
        verdict: "red",
        rule: 1,
        reasons: [expect.stringContaining("cmdk")]
      });
    });

    it("a database unreadable after three tries", () => {
      const tally = tallyFromReadAttempts([
        { ok: false, error: "ECONNREFUSED" },
        { ok: false, error: "ECONNREFUSED" },
        { ok: false, error: "ECONNREFUSED" }
      ]);
      expect(tally.measured).toBe(false);
      expect(v(ran([passUnit()], { tally: { prepare: zeroTally, u1: tally } }))).toMatchObject({
        verdict: "red",
        rule: 1
      });
    });

    it("a named cassette copy or a journeys run folder missing", () => {
      for (const reason of ["cassette copy journeys-f6 absent", "journeys run folder absent"])
        expect(
          v(ran([passUnit()], { tally: { prepare: zeroTally, u1: { measured: false, reason } } }))
        ).toMatchObject({ verdict: "red", rule: 1, reasons: [expect.stringContaining(reason)] });
    });

    it("a file written into .cache/models or the worktree during the run", () => {
      const record = recordFixture({
        runId: "X-01",
        commit: commitA,
        afterTally: {
          headAtLoad: commitA,
          statusPorcelain: "?? .cache/models/new.bin",
          nodeModules: "1".repeat(64)
        }
      });
      expect(recomputeRecord(record)).toMatchObject({
        verdict: "red",
        rule: 1,
        reasons: expect.arrayContaining([expect.stringContaining("statusPorcelain")])
      });
    });

    it("a recovered run that started a step (reboot, panic, throw, a hang)", () => {
      expect(v({ outcome: "recovered", startedStep: "soak-style" })).toMatchObject({
        verdict: "red",
        rule: 1
      });
    });

    it("a failed build", () => {
      expect(
        v({ outcome: "refused", condition: "C5", detail: "npm run build exited 2" }).verdict
      ).toBe("red");
    });

    it("the runner's own leftover", () => {
      const findings = c1Processes({
        rows: [
          {
            pid: 900,
            ppid: 1,
            startedAtMs: t0 - 60 * minute,
            command: "/w/nightly/node_modules/.bin/tsx x"
          }
        ],
        runnerPid: 1000,
        runnerWorktree: "/w/nightly",
        bootTimeMs: t0 - 600 * minute,
        lockAtMs: t0
      });
      const refusal = firstRefusal(c1Refusals(findings));
      expect(refusal?.condition).toBe("C1-leftover");
      expect(
        v({ outcome: "refused", condition: refusal!.condition, detail: refusal!.detail })
      ).toMatchObject({
        verdict: "red",
        rule: 1
      });
    });
  });

  describe("red, rule 3", () => {
    it("the S0 app a survivor", () => {
      expect(v(ran([passUnit({ id: "s0", failures: ["survivor: 777 Electron"] })]))).toMatchObject({
        verdict: "red",
        rule: 3
      });
    });

    it("the first run exiting 1 with both replays passed", () => {
      const replay1 = passUnit({ id: "firstrun.replay1" });
      const replay2 = passUnit({
        id: "firstrun.replay2",
        startedAtMs: at(20),
        endedAtMs: at(30),
        exitCode: 1
      });
      expect(v(ran([replay1, replay2]))).toMatchObject({ verdict: "red", rule: 3 });
    });

    it("exit 0 with no report", () => {
      expect(v(ran([passUnit({ reportReadable: false })])).rule).toBe(3);
    });

    it("TP-G at 4.4 min under agent load (a timing failure is red at any load)", () => {
      const tpg = passUnit({
        id: "tpg",
        kpis: [{ id: "tpg.minutes", status: "measured", within: false }]
      });
      expect(v(ran([tpg]))).toMatchObject({ verdict: "red", rule: 3 });
    });

    it("a replay at its timeout; J2's test timeout", () => {
      expect(
        v(ran([passUnit({ id: "firstrun.replay1", state: "timeout", exitCode: null })])).rule
      ).toBe(3);
      expect(v(ran([passUnit({ id: "j2", state: "timeout", exitCode: 1 })])).rule).toBe(3);
    });

    it("J-idle past the factor at the hard end", () => {
      expect(v(ran([interrupted("j-idle", 20)], { hostEvents: [hardEndEvent] }))).toMatchObject({
        verdict: "red",
        rule: 3
      });
    });

    it("J2's partial report with 3 gestures", () => {
      const j2 = passUnit({
        id: "j2",
        state: "timeout",
        exitCode: 1,
        kpis: [{ id: "j2.gestures", status: "measured", within: false }]
      });
      expect(v(ran([j2]))).toMatchObject({ verdict: "red", rule: 3 });
    });

    it("a stall then a J1 failure (a stall is not a host event)", () => {
      const record = recordFixture({
        runId: "X-01",
        commit: commitA,
        units: { j1: { exitCode: 1, state: "failed" } }
      });
      record.stalls = [{ at: new Date(at(25)).toISOString(), minutes: 12 }];
      expect(recomputeRecord(record)).toMatchObject({ verdict: "red", rule: 3 });
    });

    it("a SlotRefusal naming an unreadable pid", () => {
      const sighting = sightSlotConflicts(
        [{ pid: 4242, ppid: 1, startedAtMs: at(30), command: "(Electron)" }],
        { pid: 1000, worktree: "/w/nightly" },
        at(31)
      );
      expect(sighting).toEqual({ events: [], unreadable: [4242], runnerOrphans: [] });
      const j5 = passUnit({ id: "j5", exitCode: 1, startedAtMs: at(30), endedAtMs: at(31) });
      expect(v(ran([j5], { hostEvents: sighting.events }))).toMatchObject({
        verdict: "red",
        rule: 3
      });
    });

    it("a KPI unmeasured", () => {
      expect(
        v(ran([passUnit({ kpis: [{ id: "k", status: "missing", within: null }] })])).rule
      ).toBe(3);
    });
  });

  describe("inconclusive, rule 2", () => {
    it("load 9", () => {
      const refusals = checkStartConditions(
        { load1: 9, freeDiskGiB: 151, power: "ac" },
        { startLoadThreshold: 8, minFreeDiskGiB: 40 }
      );
      expect(refusals.map((refusal) => refusal.condition)).toEqual(["C2"]);
      expect(v({ outcome: "refused", ...refusals[0]! })).toMatchObject({
        verdict: "inconclusive",
        rule: 2
      });
    });

    it("a foreign Electron at the lock", () => {
      const findings = c1Processes({
        rows: [
          {
            pid: 500,
            ppid: 1,
            startedAtMs: t0 - minute,
            command:
              "/Users/x/memoraeterna/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron scripts/screens/capture.cjs"
          }
        ],
        runnerPid: 1000,
        runnerWorktree: "/w/nightly",
        bootTimeMs: t0 - 600 * minute,
        lockAtMs: t0
      });
      const refusal = firstRefusal(c1Refusals(findings))!;
      expect(refusal.condition).toBe("C1-electron");
      expect(v({ outcome: "refused", ...refusal })).toMatchObject({
        verdict: "inconclusive",
        rule: 2
      });
    });

    it("a dirty worktree", () => {
      expect(v({ outcome: "refused", condition: "C7", detail: "?? stray.txt" })).toMatchObject({
        verdict: "inconclusive",
        rule: 2
      });
    });

    it("a recovered run with no step", () => {
      expect(v({ outcome: "recovered", startedStep: null })).toMatchObject({
        verdict: "inconclusive",
        rule: 2
      });
    });
  });

  describe("inconclusive, rule 4", () => {
    it("a canceled replayed call at the hard end with J5 unfinished within the factor", () => {
      expect(
        v(ran([passUnit(), interrupted("j5", 15)], { hostEvents: [hardEndEvent] }))
      ).toMatchObject({
        verdict: "inconclusive",
        rule: 4
      });
    });

    it("J-idle within the factor at the hard end", () => {
      expect(v(ran([interrupted("j-idle", 17)], { hostEvents: [hardEndEvent] })).rule).toBe(4);
    });

    it("a 2 h sleep (a Sleep line); a closed lid alone is not a host event", () => {
      let wall = at(40);
      let mono = 1_000;
      const detector = createSleepDetector({ wall: () => wall, monotonic: () => mono });
      wall += 120 * minute + 30_000;
      mono += 30_000;
      const sleep = detector.beat();
      expect(sleep).toMatchObject({ kind: "sleep", atMs: at(40) });
      const units = [passUnit(), passUnit({ id: "u2", startedAtMs: at(30), endedAtMs: at(200) })];
      expect(v(ran(units, { hostEvents: [sleep!] }))).toMatchObject({
        verdict: "inconclusive",
        rule: 4
      });

      const lidOnly = [
        "2026-12-03 00:41:00 -0300 Notification        \tDisplay is turned off",
        "2026-12-03 00:41:02 -0300 Assertions          \tPID 88(Amphetamine) ClamshellSleep held"
      ].join("\n");
      expect(pmsetSleepLines(lidOnly, at(0) - 600 * minute, at(600))).toEqual([]);
      expect(v(ran(units))).toMatchObject({ verdict: "green" });
    });

    it("a sleep, or battery, then a J1 failure", () => {
      const j1 = passUnit({ id: "j1", exitCode: 1, startedAtMs: at(50), endedAtMs: at(60) });
      for (const kind of ["sleep", "battery"] as const)
        expect(
          v(ran([j1], { hostEvents: [{ kind, atMs: at(55), evidence: kind }] }))
        ).toMatchObject({
          verdict: "inconclusive",
          rule: 4
        });
    });

    it("a foreign Electron then J5 refused", () => {
      const sighting = sightSlotConflicts(
        [
          {
            pid: 4242,
            ppid: 1,
            startedAtMs: at(29),
            command: "/Applications/Memora Eterna.app/Contents/MacOS/Memora Eterna"
          }
        ],
        { pid: 1000, worktree: "/w/nightly" },
        at(30)
      );
      expect(sighting.events).toHaveLength(1);
      expect(sighting.events[0]?.evidence).toContain("4242 started");
      const j5 = passUnit({ id: "j5", exitCode: 1, startedAtMs: at(31), endedAtMs: at(31.5) });
      expect(v(ran([j5], { hostEvents: sighting.events }))).toMatchObject({
        verdict: "inconclusive",
        rule: 4
      });
    });
  });

  describe("green, rule 5", () => {
    it("only replayed remote rows", () => {
      const rows = [
        {
          lane: "remote:codex",
          baseUrl: "https://api.example",
          provider: "cassette-replay",
          marks: [],
          status: "succeeded",
          tokens: 900,
          costEstimate: 0.1
        },
        {
          lane: "remote:codex",
          baseUrl: "https://api.example",
          provider: "openai",
          marks: ["cassette.replayed"],
          status: "succeeded",
          tokens: 900,
          costEstimate: 0
        },
        {
          lane: "remote:codex",
          baseUrl: "http://127.0.0.1:4010",
          provider: "openai",
          marks: [],
          status: "succeeded",
          tokens: 1,
          costEstimate: 0
        },
        {
          lane: "local:mlx",
          baseUrl: null,
          provider: "mlx",
          marks: [],
          status: "succeeded",
          tokens: 5,
          costEstimate: 0
        }
      ];
      const realRemoteRows = rows.filter(isRealRemoteRow).length;
      expect(realRemoteRows).toBe(0);
      expect(
        v(
          ran([passUnit()], { tally: { prepare: zeroTally, u1: { ...zeroTally, realRemoteRows } } })
        ).verdict
      ).toBe("green");
      expect(isRealRemoteRow({ ...rows[0]!, provider: "openai" })).toBe(true);
      expect(
        isRealRemoteRow({
          ...rows[0]!,
          provider: "openai",
          status: "failed",
          tokens: 0,
          costEstimate: 0
        })
      ).toBe(false);
      expect(
        isRealRemoteRow({
          ...rows[0]!,
          provider: "openai",
          baseUrl: null,
          status: "failed",
          tokens: 3
        })
      ).toBe(true);
    });

    it("a database read on its second try", () => {
      const tally = tallyFromReadAttempts([
        { ok: false, error: "ECONNREFUSED" },
        {
          ok: true,
          tally: {
            misses: 0,
            liveLocalMisses: 0,
            liveRemoteTokens: 0,
            realRemoteRows: 0,
            dollars: 0
          }
        }
      ]);
      expect(v(ran([passUnit()], { tally: { prepare: zeroTally, u1: tally } })).verdict).toBe(
        "green"
      );
    });

    it("a reported step failed", () => {
      const record = recordFixture({
        runId: "X-01",
        commit: commitA,
        units: { cmdk: { state: "failed", exitCode: 1 } }
      });
      expect(recomputeRecord(record)).toMatchObject({ verdict: "green", rule: 5 });
    });
  });
});

describe("the enumeration state × exit × KPI × fatal jobs × failures × time", () => {
  type KpiCase = "none" | "in" | "out" | "missing" | "measured-null";
  type TimeCase = "none" | "event-before-end" | "event-after-end";
  const kpiCases: Record<KpiCase, KpiReading[]> = {
    none: [],
    in: [{ id: "k", status: "measured", within: true }],
    out: [{ id: "k", status: "measured", within: false }],
    missing: [{ id: "k", status: "missing", within: null }],
    "measured-null": [{ id: "k", status: "measured", within: null }]
  };

  /** The tables restated from the text of 3.2-3.3, independently of verdict.ts's code. */
  function expected(unit: UnitObservation, events: HostEvent[]) {
    const out = unit.kpis.some((kpi) => kpi.status === "measured" && kpi.within === false);
    const fatal = (unit.fatalJobs ?? 0) > 0;
    const stopped = unit.state === "interrupted" || unit.state === "not-started";
    let row: string;
    if (
      unit.state === "interrupted" &&
      unit.longestInformationalMs !== null &&
      unit.runningMs! > factor * unit.longestInformationalMs
    )
      row = "U1";
    else if (stopped && !fatal && !out && unit.failures.length === 0) row = "U2";
    else if (unit.state === "crashed") row = "U3";
    else if (fatal) row = "U4";
    else if (out) row = "U5";
    else if (
      unit.state === "done" &&
      unit.exitCode === 0 &&
      unit.fatalJobs === 0 &&
      unit.reportReadable &&
      unit.failures.length === 0 &&
      unit.kpis.every((kpi) => kpi.status === "measured" && kpi.within === true)
    )
      row = "U6";
    else row = "U7";
    const outcome = row === "U6" ? "pass" : row === "U2" ? "unfinished" : "fail";
    let tEnd: number;
    if (row === "U1") tEnd = unit.startedAtMs! + factor * unit.longestInformationalMs!;
    else if (unit.state === "not-started") tEnd = unit.stepEndedAtMs ?? hardEnd;
    else if (unit.state === "interrupted" && row !== "U2") tEnd = unit.firstFailureAtMs!;
    else tEnd = unit.endedAtMs!;
    const hStar = Math.min(
      ...events
        .filter((event) => unit.endedAtMs === null || unit.endedAtMs >= event.atMs)
        .map((event) => event.atMs),
      Number.POSITIVE_INFINITY
    );
    const valid = outcome === "fail" || (outcome === "unfinished" && tEnd < hStar);
    const rule = valid && tEnd < hStar ? 3 : hStar < Number.POSITIVE_INFINITY ? 4 : 5;
    return { row, rule };
  }

  it("maps every valid combination to exactly the row and rule the tables give, and throws on the rest", () => {
    let checked = 0;
    let refusedAsInput = 0;
    const mismatches: string[] = [];
    for (const state of unitStates)
      for (const exitCode of [null, 0, 1])
        for (const kpiCase of Object.keys(kpiCases) as KpiCase[])
          for (const fatalJobs of [null, 0, 2])
            for (const failures of [[], ["survivor"]])
              for (const time of ["none", "event-before-end", "event-after-end"] as TimeCase[])
                for (const runningMinutes of state === "interrupted" ? [15, 20] : [10]) {
                  const label = `${state} exit=${exitCode} kpi=${kpiCase} fatal=${fatalJobs} failures=${failures.length} ${time} running=${runningMinutes}`;
                  const unit: UnitObservation =
                    state === "not-started"
                      ? notStartedUnit("u", {
                          exitCode,
                          fatalJobs,
                          kpis: kpiCases[kpiCase],
                          failures
                        })
                      : state === "interrupted"
                        ? interrupted("u", runningMinutes, {
                            exitCode,
                            fatalJobs,
                            kpis: kpiCases[kpiCase],
                            failures,
                            firstFailureAtMs: hardEnd - minute
                          })
                        : passUnit({
                            id: "u",
                            state,
                            exitCode,
                            fatalJobs,
                            kpis: kpiCases[kpiCase],
                            failures
                          });
                  const end = unit.endedAtMs ?? hardEnd;
                  const events: HostEvent[] =
                    state === "interrupted" || state === "not-started" ? [hardEndEvent] : [];
                  if (time === "event-before-end")
                    events.push({
                      kind: "sleep",
                      atMs: (unit.startedAtMs ?? at(5)) + 1,
                      evidence: ""
                    });
                  if (time === "event-after-end")
                    events.push({ kind: "battery", atMs: end + minute, evidence: "" });
                  const observations = ran([unit], { hostEvents: events });
                  let result: ReturnType<typeof verdict>;
                  try {
                    result = v(observations);
                  } catch (error) {
                    if (!(error instanceof VerdictInputError)) throw error;
                    // Only the impossible not-started combinations may be refused as input.
                    if (state !== "not-started")
                      mismatches.push(`${label}: threw ${error.message}`);
                    refusedAsInput += 1;
                    continue;
                  }
                  checked += 1;
                  const want = expected(unit, events);
                  const got = { row: result.units[0]?.row, rule: result.rule };
                  if (got.row !== want.row || got.rule !== want.rule)
                    mismatches.push(
                      `${label}: got ${got.row}/rule ${got.rule}, want ${want.row}/rule ${want.rule}`
                    );
                  if (result.verdict === "green" && result.units[0]?.outcome !== "pass")
                    mismatches.push(`${label}: green without a pass`);
                }
    expect(mismatches).toEqual([]);
    expect(checked).toBeGreaterThan(1500);
    expect(refusedAsInput).toBeGreaterThan(0);
  });
});

describe("inputs the tables cannot read throw instead of defaulting", () => {
  const throwsInput = (observations: RunObservations, f = factor) =>
    expect(() => verdict(observations, f)).toThrow(VerdictInputError);

  it("an unknown state, refusal, host event or outcome", () => {
    throwsInput(ran([passUnit({ state: "paused" as never })]));
    throwsInput({ outcome: "refused", condition: "C9" as never, detail: "" });
    throwsInput(
      ran([passUnit()], {
        hostEvents: [{ kind: "earthquake" as never, atMs: at(1), evidence: "" }]
      })
    );
    throwsInput({ outcome: "skipped" } as never);
  });

  it("a unit the plan does not name, a planned unit not observed, a unit twice, no planned unit", () => {
    throwsInput(ran([passUnit()], { plannedUnits: ["u1", "u2"] }));
    throwsInput(ran([passUnit()], { plannedUnits: ["other"] }));
    throwsInput(ran([passUnit(), passUnit()], { plannedUnits: ["u1"] }));
    throwsInput(ran([], { plannedUnits: [] }));
  });

  it("malformed numbers and times", () => {
    throwsInput(ran([passUnit({ exitCode: 0.5 })]));
    throwsInput(ran([passUnit({ fatalJobs: -1 })]));
    throwsInput(ran([passUnit({ endedAtMs: at(5) })]));
    throwsInput(ran([passUnit({ runningMs: Number.NaN })]));
    throwsInput(
      ran([passUnit()], { tally: { prepare: zeroTally, u1: { ...zeroTally, misses: Number.NaN } } })
    );
    throwsInput(ran([passUnit()]), 0);
  });

  it("an interrupted unit with no hard end before its end, or failed without its first failure", () => {
    throwsInput(ran([interrupted("j5", 15)]));
    throwsInput(ran([interrupted("j5", 15, { fatalJobs: 1 })], { hostEvents: [hardEndEvent] }));
  });

  it("a never-started unit with an exit code, a measured KPI or a tally above 0", () => {
    throwsInput(ran([notStartedUnit("u", { exitCode: 0 })]));
    throwsInput(
      ran([notStartedUnit("u", { kpis: [{ id: "k", status: "measured", within: true }] })])
    );
    throwsInput(
      ran([passUnit(), notStartedUnit("u2")], {
        tally: { prepare: zeroTally, u1: zeroTally, u2: { ...zeroTally, misses: 1 } }
      })
    );
  });
});

describe("the record as the verdict reads it", () => {
  it("recomputes a green record of the plan fixture", () => {
    const record = recordFixture({ runId: "X-01", commit: commitA });
    const { observations } = observationsFromRecord(record);
    expect(observations).toMatchObject({
      outcome: "ran",
      plannedUnits: ["firstrun.replay1", "firstrun.replay2", "j1", "soak-style"]
    });
    expect(recomputeRecord(record)).toMatchObject({ verdict: "green", rule: 5 });
  });

  it("resolves soakStyleShapeGating: the shape gates when true and is reported when false", () => {
    const outOfBar = { kpis: { "soak.meanDepth": { value: 4.8, within: false } } };
    expect(
      recomputeRecord(recordFixture({ runId: "X-01", commit: commitA, ...outOfBar })).verdict
    ).toBe("red");
    const reported = planFixture({ soakStyleShapeGating: false });
    expect(
      recomputeRecord(
        recordFixture({ runId: "X-01", commit: commitA, plan: reported, ...outOfBar })
      ).verdict
    ).toBe("green");
  });

  it("a KPI line missing, or written against another bar, is unmeasured", () => {
    const record = recordFixture({
      runId: "X-01",
      commit: commitA,
      kpis: { "j1.gestures": { bar: "<=3" } }
    });
    expect(recomputeRecord(record)).toMatchObject({
      verdict: "red",
      rule: 3,
      reasons: [expect.stringContaining("bar")]
    });
    const missing = recordFixture({ runId: "X-01", commit: commitA });
    missing.kpis = (missing.kpis as { id: string }[]).filter((line) => line.id !== "j1.gestures");
    expect(recomputeRecord(missing)).toMatchObject({ verdict: "red", rule: 3 });
  });

  it("a record without a gating step of its plan, or with an unknown schema, throws", () => {
    const record = recordFixture({ runId: "X-01", commit: commitA });
    record.steps = (record.steps as { id: string }[]).filter((step) => step.id !== "j1");
    expect(() => recomputeRecord(record)).toThrow(VerdictInputError);
    expect(() =>
      recomputeRecord({ ...recordFixture({ runId: "X-01", commit: commitA }), schema: "v0" })
    ).toThrow(VerdictInputError);
  });

  it("a step tally missing a field is unmeasured, so red", () => {
    const record = recordFixture({ runId: "X-01", commit: commitA });
    delete (
      (record.tally as { byStep: Record<string, Record<string, number>> }).byStep.cmdk as Record<
        string,
        number
      >
    ).dollars;
    expect(recomputeRecord(record)).toMatchObject({ verdict: "red", rule: 1 });
  });

  it("a step whose unit ran but that is not marked started throws (its tally would go unread)", () => {
    const record = recordFixture({ runId: "X-01", commit: commitA });
    const cmdk = (record.steps as { id: string; started: boolean }[]).find(
      (step) => step.id === "cmdk"
    )!;
    cmdk.started = false;
    expect(() => recomputeRecord(record)).toThrow(VerdictInputError);
  });
});

describe("bars", () => {
  it("parses the plan's bars and refuses anything else", () => {
    expect(parseBar("<=10")).toEqual({ op: "<=", value: 10 });
    expect(parseBar(">= 80")).toEqual({ op: ">=", value: 80 });
    expect(parseBar("==0")).toEqual({ op: "=", value: 0 });
    expect(() => parseBar("≤10:00")).toThrow(VerdictInputError);
    expect(withinBar(parseBar("<=200"), 201)).toBe(false);
  });

  it("5.1's 10 % margin gives mean depth ≤ 4.05, ≥ 88 % at 4-9 children, 0 chains, Unsorted ≤ 1.8 %", () => {
    expect(withinBarWithMargin(parseBar("<=4.5"), 4.05, 0.1)).toBe(true);
    expect(withinBarWithMargin(parseBar("<=4.5"), 4.06, 0.1)).toBe(false);
    expect(withinBarWithMargin(parseBar(">=80"), 88, 0.1)).toBe(true);
    expect(withinBarWithMargin(parseBar(">=80"), 87.9, 0.1)).toBe(false);
    expect(withinBarWithMargin(parseBar("=0"), 0, 0.1)).toBe(true);
    expect(withinBarWithMargin(parseBar("=0"), 1, 0.1)).toBe(false);
    expect(withinBarWithMargin(parseBar("<=2"), 1.8, 0.1)).toBe(true);
    expect(withinBarWithMargin(parseBar("<=2"), 1.81, 0.1)).toBe(false);
  });
});
