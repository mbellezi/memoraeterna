import { describe, expect, it } from "vitest";

import { parseBar } from "../kpi/bar.ts";
import { KpiLineSchema, measured, missing } from "../kpi/lines.ts";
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
  commitA,
  commitB,
  digests,
  hardEnd,
  minute,
  notStartedUnit,
  passUnit,
  planFixture,
  planKpi,
  ran,
  recordFixture,
  t0,
  zeroTally
} from "./test-fixtures.ts";
import {
  firstHostEvent,
  isRealRemoteRow,
  observationsFromRecord,
  observedKeys,
  observedRefusal,
  readPlan,
  recomputeRecord,
  refusalConditions,
  shapeGatedIds,
  stopGraceMs,
  survivorWindowMs,
  tallyFromReadAttempts,
  unitOutcome,
  unitStates,
  verdict,
  VerdictInputError,
  withinBarWithMargin,
  type HostEvent,
  type KpiReading,
  type RunObservations,
  type UnitObservation,
  type UnitRow,
  type UnitState
} from "./verdict.ts";

const factor = 1.5;
const v = (observations: RunObservations) => verdict(observations, factor);
const repo = "/Users/x/memoraeterna";
const npmElectron = `${repo}/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron`;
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
const throwsInput = (fn: () => unknown) => expect(fn).toThrow(VerdictInputError);

describe("the unit table (exit-runs.md 3.2), one case per row", () => {
  it("U1: interrupted past hardEndOverrunFactor × its longest informational duration fails at the overrun", () => {
    expect(unitOutcome(interrupted("j-idle", 20), factor, hardEnd)).toMatchObject({
      row: "U1",
      outcome: "fail",
      tEndMs: hardEnd - 20 * minute + 18 * minute
    });
  });

  it("U1 does not apply without a longest informational duration", () => {
    expect(
      unitOutcome(interrupted("j-idle", 20, { longestInformationalMs: null }), factor, hardEnd).row
    ).toBe("U2");
  });

  it("U2: interrupted within the factor, or never started, with no failure observed is unfinished", () => {
    expect(unitOutcome(interrupted("j5", 15), factor, hardEnd)).toMatchObject({
      row: "U2",
      outcome: "unfinished",
      tEndMs: hardEnd
    });
    expect(unitOutcome(notStartedUnit("j2"), factor, hardEnd + 5)).toMatchObject({
      row: "U2",
      tEndMs: hardEnd + 5
    });
    expect(
      unitOutcome(notStartedUnit("j2", { stepEndedAtMs: at(100) }), factor, hardEnd).tEndMs
    ).toBe(at(100));
    expect(unitOutcome(interrupted("j5", 15), factor, hardEnd, hardEnd + 40).tEndMs).toBe(
      hardEnd + 40
    );
  });

  it("U3: crashed fails", () => {
    expect(
      unitOutcome(passUnit({ state: "crashed", exitCode: null }), factor, hardEnd)
    ).toMatchObject({ row: "U3", outcome: "fail", tEndMs: at(20) });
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
    ["no readable report", { reportReadable: false }],
    ["fatal jobs not read", { fatalJobs: null }],
    ["a survivor", { failures: ["survivor: 4242 Electron alive 30 s after exit"] }]
  ])("U7: anything else fails (%s)", (_name, overrides) => {
    expect(unitOutcome(passUnit(overrides), factor, hardEnd)).toMatchObject({
      row: "U7",
      outcome: "fail"
    });
  });

  it("ruling 5: an interrupted unit with failure evidence fails at its first failure", () => {
    const fatal = interrupted("j5", 15, { fatalJobs: 1, firstFailureAtMs: hardEnd - 5 * minute });
    expect(unitOutcome(fatal, factor, hardEnd)).toMatchObject({
      row: "U4",
      tEndMs: hardEnd - 5 * minute
    });
    const survivor = interrupted("j5", 15, {
      failures: ["survivor"],
      firstFailureAtMs: hardEnd - minute
    });
    expect(unitOutcome(survivor, factor, hardEnd)).toMatchObject({ row: "U7", outcome: "fail" });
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
    ).toMatchObject({ verdict: "red", rule: 1 });
    expect(
      v(ran([unit], { tally: { prepare: zeroTally, u1: { measured: false, reason: "no copy" } } }))
    ).toMatchObject({ verdict: "red", rule: 1 });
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
    ).toMatchObject({ verdict: "red", rule: 3 });
  });

  it("row 3: a never-started unit with no host event is valid unfinished, so red", () => {
    expect(v(ran([passUnit(), notStartedUnit("u2")]))).toMatchObject({ verdict: "red", rule: 3 });
  });

  it("row 4: a host event with no valid unit before it is inconclusive", () => {
    const failed = passUnit({ exitCode: 1 });
    expect(
      v(ran([failed], { hostEvents: [{ kind: "battery", atMs: at(15), evidence: "b" }] }))
    ).toMatchObject({ verdict: "inconclusive", rule: 4, hStarMs: at(15) });
  });

  it("row 5: every unit passed, tally 0, no host event is green", () => {
    expect(
      v(ran([passUnit(), passUnit({ id: "u2", startedAtMs: at(20), endedAtMs: at(30) })]))
    ).toMatchObject({ verdict: "green", rule: 5, hStarMs: null });
  });

  it("a recovered run is red with a started step or an unfinished build, else inconclusive", () => {
    expect(
      v({ outcome: "recovered", startedStep: "firstrun", buildInterrupted: false })
    ).toMatchObject({ verdict: "red", rule: 1 });
    expect(v({ outcome: "recovered", startedStep: null, buildInterrupted: true })).toMatchObject({
      verdict: "red",
      rule: 1,
      reasons: [expect.stringContaining("build")]
    });
    expect(v({ outcome: "recovered", startedStep: null, buildInterrupted: false })).toMatchObject({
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

describe("h* and ties (ruling 3)", () => {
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

  it("an interrupted unit had not ended at the event that stopped it, even stamped after its end", () => {
    const unit = interrupted("j5", 15, { endedAtMs: hardEnd + 10 });
    const late: HostEvent = { kind: "hard-end", atMs: hardEnd + 50, evidence: "" };
    expect(firstHostEvent([unit], [late])?.atMs).toBe(hardEnd + 50);
  });
});

describe("table-driven cases (exit-runs.md 3.5)", () => {
  describe("red, rule 1", () => {
    it("a miss: hard end during J5", () => {
      const j5 = interrupted("j5", 15);
      expect(
        v(
          ran([j5], {
            hostEvents: [hardEndEvent],
            tally: { prepare: zeroTally, j5: { ...zeroTally, misses: 1 } }
          })
        )
      ).toMatchObject({ verdict: "red", rule: 1 });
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
          ...(recordFixture({ runId: "X-01", commit: commitA }).observed as { atStart: object })
            .atStart,
          statusPorcelain: "?? .cache/models/new.bin"
        }
      });
      expect(recomputeRecord(record)).toMatchObject({
        verdict: "red",
        rule: 1,
        reasons: expect.arrayContaining([
          expect.stringContaining("git status --porcelain is not empty")
        ])
      });
    });

    it("a recovered run that started a step (reboot, panic, throw, a hang)", () => {
      expect(
        v({ outcome: "recovered", startedStep: "soak-style", buildInterrupted: false })
      ).toMatchObject({ verdict: "red", rule: 1 });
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
            command: "/w/nightly/node_modules/.bin/tsx scripts/x.ts"
          }
        ],
        runnerPid: 1000,
        runnerWorktree: "/w/nightly",
        repositoryRoots: [repo, "/w/nightly"],
        runWindows: [{ runId: "X-01", startMs: t0 - 120 * minute, endMs: t0 - 30 * minute }]
      });
      const refusal = firstRefusal(c1Refusals(findings));
      expect(refusal?.condition).toBe("C1-leftover");
      expect(v({ outcome: "refused", ...refusal! })).toMatchObject({ verdict: "red", rule: 1 });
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

    it("TP-G at 4.4 min under agent load (the collector judges 4.4 against <=4; red at any load)", () => {
      const line = measured("tpg.minutes", 4.4, { step: "tpg", profile: "env-g" });
      expect(line.within).toBe(false);
      const tpg = passUnit({
        id: "tpg",
        kpis: [{ id: "tpg.minutes", status: "measured", within: line.within }]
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
      const line = measured("import.gestures", 3, { step: "j2", profile: "base-j" });
      const j2 = passUnit({
        id: "j2",
        state: "timeout",
        exitCode: 1,
        kpis: [{ id: "import.gestures", status: "measured", within: line.within }]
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
        { pid: 1000, worktree: "/w/nightly", repositoryRoots: [repo] },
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
            command: `${npmElectron} ${repo}/scripts/screens/capture.cjs`
          }
        ],
        runnerPid: 1000,
        runnerWorktree: "/w/nightly",
        repositoryRoots: [repo, "/w/nightly"],
        runWindows: []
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
      expect(v({ outcome: "recovered", startedStep: null, buildInterrupted: false })).toMatchObject(
        {
          verdict: "inconclusive",
          rule: 2
        }
      );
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
        { pid: 1000, worktree: "/w/nightly", repositoryRoots: [repo] },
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
      const base = {
        lane: "remote:codex",
        baseUrl: "https://api.example",
        marks: [] as string[],
        status: "succeeded",
        tokens: 900,
        costEstimate: 0.1
      };
      const rows = [
        { ...base, provider: "cassette-replay" },
        { ...base, provider: "openai", marks: ["cassette.replayed"] },
        { ...base, provider: "openai", baseUrl: "http://127.0.0.1:4010" },
        { ...base, lane: "local:mlx", provider: "mlx", baseUrl: null }
      ];
      const realRemoteRows = rows.filter(isRealRemoteRow).length;
      expect(realRemoteRows).toBe(0);
      expect(
        v(
          ran([passUnit()], { tally: { prepare: zeroTally, u1: { ...zeroTally, realRemoteRows } } })
        ).verdict
      ).toBe("green");
      expect(isRealRemoteRow({ ...base, provider: "openai" })).toBe(true);
      expect(
        isRealRemoteRow({
          ...base,
          provider: "openai",
          status: "failed",
          tokens: 0,
          costEstimate: 0
        })
      ).toBe(false);
      expect(
        isRealRemoteRow({ ...base, provider: "openai", baseUrl: null, status: "failed", tokens: 3 })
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

describe("the enumeration, against literal tables written from exit-runs.md 3.2-3.3", () => {
  // Each case is described by facts, and the tables below are data: a row matches when every fact
  // it names has the value it names. Nothing here calls into verdict.ts's branching.
  type KpiCase = "none" | "in" | "out" | "missing";
  type TimeCase = "none" | "event-before-end" | "event-after-end";
  interface Facts {
    state: UnitState;
    overrun: boolean;
    evidence: boolean;
    fatal: boolean;
    out: boolean;
    clean: boolean;
  }
  const unitTable: {
    row: UnitRow;
    outcome: string;
    when: Partial<Record<keyof Facts, unknown>>;
  }[] = [
    { row: "U1", outcome: "fail", when: { state: ["interrupted"], overrun: true } },
    {
      row: "U2",
      outcome: "unfinished",
      when: { state: ["interrupted", "not-started"], evidence: false }
    },
    { row: "U3", outcome: "fail", when: { state: ["crashed"] } },
    { row: "U4", outcome: "fail", when: { fatal: true } },
    { row: "U5", outcome: "fail", when: { out: true } },
    { row: "U6", outcome: "pass", when: { state: ["done"], clean: true } },
    { row: "U7", outcome: "fail", when: {} }
  ];
  const matches = (facts: Facts, when: Partial<Record<keyof Facts, unknown>>) =>
    Object.entries(when).every(([key, value]) =>
      Array.isArray(value)
        ? value.includes(facts[key as keyof Facts])
        : facts[key as keyof Facts] === value
    );
  const runTable: {
    rule: number;
    when: (f: { tallyBad: boolean; validBefore: boolean; hStar: boolean }) => boolean;
  }[] = [
    { rule: 1, when: (f) => f.tallyBad },
    { rule: 3, when: (f) => f.validBefore },
    { rule: 4, when: (f) => f.hStar },
    { rule: 5, when: () => true }
  ];
  const siblingStepEnd = hardEnd + 500;
  const siblingHardEnd: HostEvent = { kind: "hard-end", atMs: hardEnd + 800, evidence: "late" };
  const kpiCases: Record<KpiCase, KpiReading[]> = {
    none: [],
    in: [{ id: "k", status: "measured", within: true }],
    out: [{ id: "k", status: "measured", within: false }],
    missing: [{ id: "k", status: "missing", within: null }]
  };

  it("maps every combination to the tables' row and rule, with a second unit beside it, and throws only on impossible inputs", () => {
    let checked = 0;
    let refusedAsInput = 0;
    const mismatches: string[] = [];
    for (const state of unitStates)
      for (const exitCode of [null, 0, 1])
        for (const kpiCase of Object.keys(kpiCases) as KpiCase[])
          for (const fatalJobs of [null, 0, 2])
            for (const failures of [[], ["survivor"]])
              for (const time of ["none", "event-before-end", "event-after-end"] as TimeCase[])
                for (const tallyBad of [false, true])
                  for (const runningMinutes of state === "interrupted" ? [15, 20] : [10])
                    for (const sibling of state === "not-started" ? [false, true] : [false]) {
                      const label = `${state} exit=${exitCode} kpi=${kpiCase} fatal=${fatalJobs} failures=${failures.length} ${time} tally=${tallyBad} running=${runningMinutes} sibling=${sibling}`;
                      const firstFailure = hardEnd - minute;
                      const unit: UnitObservation =
                        state === "not-started"
                          ? notStartedUnit("u", {
                              exitCode,
                              fatalJobs,
                              kpis: kpiCases[kpiCase],
                              failures,
                              // F1's sibling: its step (an interrupted unit before it) ended at H+0.5 s.
                              ...(sibling ? { stepEndedAtMs: siblingStepEnd } : {})
                            })
                          : state === "interrupted"
                            ? interrupted("u", runningMinutes, {
                                exitCode,
                                fatalJobs,
                                kpis: kpiCases[kpiCase],
                                failures,
                                firstFailureAtMs: firstFailure
                              })
                            : passUnit({
                                id: "u",
                                state,
                                exitCode,
                                fatalJobs,
                                kpis: kpiCases[kpiCase],
                                failures,
                                startedAtMs: at(30),
                                endedAtMs: at(40)
                              });
                      const other = passUnit({ id: "other" });
                      const start = unit.startedAtMs ?? at(25);
                      const end = unit.endedAtMs ?? hardEnd;
                      const events: HostEvent[] = sibling
                        ? [siblingHardEnd]
                        : state === "interrupted" || state === "not-started"
                          ? [hardEndEvent]
                          : [];
                      if (time === "event-before-end")
                        events.push({ kind: "sleep", atMs: start + 1, evidence: "" });
                      if (time === "event-after-end")
                        events.push({ kind: "battery", atMs: end + minute, evidence: "" });
                      const observations = ran([other, unit], {
                        hostEvents: events,
                        tally: {
                          prepare: zeroTally,
                          other: zeroTally,
                          ...(state === "not-started" ? {} : { u: zeroTally }),
                          ...(tallyBad ? { prepare: { ...zeroTally, misses: 1 } } : {})
                        }
                      });
                      let result: ReturnType<typeof verdict>;
                      try {
                        result = v(observations);
                      } catch (error) {
                        if (!(error instanceof VerdictInputError)) throw error;
                        if (state !== "not-started")
                          mismatches.push(`${label}: threw ${error.message}`);
                        refusedAsInput += 1;
                        continue;
                      }
                      checked += 1;
                      const facts: Facts = {
                        state,
                        overrun:
                          state === "interrupted" && runningMinutes * minute > factor * 12 * minute,
                        evidence: (fatalJobs ?? 0) > 0 || kpiCase === "out" || failures.length > 0,
                        fatal: (fatalJobs ?? 0) > 0,
                        out: kpiCase === "out",
                        clean:
                          exitCode === 0 &&
                          fatalJobs === 0 &&
                          failures.length === 0 &&
                          (kpiCase === "in" || kpiCase === "none")
                      };
                      const row = unitTable.find((candidate) => matches(facts, candidate.when))!;
                      // tEnd (3.2) and h* from the text: U1 the overrun; a stopped failure its first
                      // failure; an unfinished interrupted unit its stop; never started, its step's
                      // end or the hard end stamped within 30 s after it, the later (F1); with no
                      // step end, the hard end.
                      const tEnd =
                        row.row === "U1"
                          ? start + factor * 12 * minute
                          : state === "not-started"
                            ? sibling
                              ? Math.max(siblingStepEnd, siblingHardEnd.atMs)
                              : hardEnd
                            : state === "interrupted" && row.outcome === "fail"
                              ? firstFailure
                              : end;
                      const notEnded = (event: HostEvent) =>
                        state === "not-started" || end >= event.atMs;
                      const hStar = Math.min(
                        ...events.filter(notEnded).map((event) => event.atMs),
                        Number.POSITIVE_INFINITY
                      );
                      const validBefore =
                        (row.outcome === "fail" || row.outcome === "unfinished") && tEnd < hStar;
                      const rule = runTable.find((candidate) =>
                        candidate.when({
                          tallyBad,
                          validBefore,
                          hStar: hStar < Number.POSITIVE_INFINITY
                        })
                      )!.rule;
                      const got = result.units.find((entry) => entry.id === "u");
                      if (got?.row !== row.row || result.rule !== rule)
                        mismatches.push(
                          `${label}: got ${got?.row}/rule ${result.rule}, want ${row.row}/rule ${rule}`
                        );
                      if (result.units.find((entry) => entry.id === "other")?.outcome !== "pass")
                        mismatches.push(`${label}: the other unit did not pass`);
                    }
    expect(mismatches).toEqual([]);
    expect(checked).toBeGreaterThan(2600);
    expect(refusedAsInput).toBeGreaterThan(0);
  });

  it("an interrupted unit stopped by a slot conflict beside units that passed and one never started", () => {
    const conflict: HostEvent = { kind: "slot-conflict", atMs: at(100), evidence: "4000 Memora" };
    const j5 = passUnit({
      id: "j5",
      state: "interrupted",
      exitCode: null,
      kpis: [],
      reportReadable: false,
      startedAtMs: at(95),
      endedAtMs: at(100) + 2_000,
      runningMs: 5 * minute
    });
    const jidle = notStartedUnit("jidle");
    const result = v(
      ran([passUnit(), j5, jidle], { hostEvents: [conflict], runEndedAtMs: at(101) })
    );
    expect(result).toMatchObject({ verdict: "inconclusive", rule: 4, hStarMs: at(100) });
    expect(result.units.map((unit) => unit.row)).toEqual(["U6", "U2", "U2"]);
  });
});

describe("inputs the tables cannot read throw instead of defaulting", () => {
  it("an unknown state, refusal, host event or outcome", () => {
    throwsInput(() => v(ran([passUnit({ state: "paused" as never })])));
    throwsInput(() => v({ outcome: "refused", condition: "C9" as never, detail: "" }));
    throwsInput(() =>
      v(
        ran([passUnit()], {
          hostEvents: [{ kind: "earthquake" as never, atMs: at(1), evidence: "" }]
        })
      )
    );
    throwsInput(() => v({ outcome: "skipped" } as never));
  });

  it("a unit the plan does not name, a planned unit not observed, a unit twice, no planned unit", () => {
    throwsInput(() => v(ran([passUnit()], { plannedUnits: ["u1", "u2"] })));
    throwsInput(() => v(ran([passUnit()], { plannedUnits: ["other"] })));
    throwsInput(() => v(ran([passUnit(), passUnit()], { plannedUnits: ["u1"] })));
    throwsInput(() => v(ran([], { plannedUnits: [] })));
  });

  it("malformed numbers and times, and a started step without a tally entry (S9)", () => {
    throwsInput(() => v(ran([passUnit({ exitCode: 0.5 })])));
    throwsInput(() => v(ran([passUnit({ fatalJobs: -1 })])));
    throwsInput(() => v(ran([passUnit({ endedAtMs: at(5) })])));
    throwsInput(() => v(ran([passUnit({ runningMs: Number.NaN })])));
    throwsInput(() =>
      v(
        ran([passUnit()], {
          tally: { prepare: zeroTally, u1: { ...zeroTally, misses: Number.NaN } }
        })
      )
    );
    throwsInput(() => v(ran([passUnit()], { tally: { prepare: zeroTally } })));
    throwsInput(() => verdict(ran([passUnit()]), 0));
  });

  it("an interrupted unit with no stopping event within the stop grace, or failed without its first failure", () => {
    throwsInput(() => v(ran([interrupted("j5", 15)])));
    throwsInput(() =>
      v(
        ran([interrupted("j5", 15, { endedAtMs: hardEnd - stopGraceMs - 1 })], {
          hostEvents: [hardEndEvent]
        })
      )
    );
    throwsInput(() =>
      v(ran([interrupted("j5", 15, { fatalJobs: 1 })], { hostEvents: [hardEndEvent] }))
    );
  });

  it("a never-started unit with an exit code, a measured KPI or a tally above 0; a first failure past the survivor window", () => {
    throwsInput(() => v(ran([notStartedUnit("u", { exitCode: 0 })])));
    throwsInput(() =>
      v(ran([notStartedUnit("u", { kpis: [{ id: "k", status: "measured", within: true }] })]))
    );
    throwsInput(() =>
      v(
        ran([passUnit(), notStartedUnit("u2")], {
          tally: { prepare: zeroTally, u1: zeroTally, u2: { ...zeroTally, misses: 1 } }
        })
      )
    );
    throwsInput(() =>
      v(ran([passUnit({ exitCode: 1, firstFailureAtMs: at(20) + survivorWindowMs + 1 })]))
    );
  });
});

describe("the record as the verdict reads it (B5: the collector's schema, table and gatingProblems)", () => {
  it("recomputes a green record of the plan fixture", () => {
    const record = recordFixture({ runId: "X-01", commit: commitA });
    expect(observationsFromRecord(record).observations).toMatchObject({
      outcome: "ran",
      plannedUnits: ["static", "firstrun.replay1", "firstrun.replay2", "j1", "soak-style"]
    });
    expect(recomputeRecord(record)).toMatchObject({ verdict: "green", rule: 5 });
  });

  it("U1 reads the plan's calibrated longest duration, not the unit record (S13)", () => {
    const record = recordFixture({
      runId: "X-01",
      commit: commitA,
      units: {
        "firstrun.replay1": {
          state: "interrupted",
          exitCode: null,
          runningMs: 16 * minute,
          longestInformationalMs: 60 * minute,
          endedAt: new Date(hardEnd).toISOString(),
          startedAt: new Date(hardEnd - 16 * minute).toISOString()
        }
      },
      hostEvents: [{ kind: "hard-end", at: new Date(hardEnd).toISOString(), evidence: "" }]
    });
    const result = recomputeRecord(record);
    expect(result.units.find((unit) => unit.id === "firstrun.replay1")?.row).toBe("U1");
  });

  it("the shape gates when soakStyleShapeGating is true and is reported when false", () => {
    const deep = { "shape.soak.meanDepth": 4.8 };
    expect(
      recomputeRecord(recordFixture({ runId: "X-01", commit: commitA, values: deep })).verdict
    ).toBe("red");
    const reported = planFixture({ soakStyleShapeGating: false });
    expect(
      recomputeRecord(
        recordFixture({ runId: "X-01", commit: commitA, plan: reported, values: deep })
      ).verdict
    ).toBe("green");
  });

  it("P3: a line whose bar is not canonical is refused by the collector's schema", () => {
    const record = recordFixture({
      runId: "X-01",
      commit: commitA,
      patchLines: (lines) => {
        lines.find((line) => line.id === "import.gestures")!.bar = "<= 2";
      }
    });
    throwsInput(() => recomputeRecord(record));
  });

  it("P4: empty observed objects are not a clean repeat of C7/C8 (S1)", () => {
    const record = recordFixture({ runId: "X-01", commit: commitA });
    Object.assign(record.observed as object, { atStart: {}, afterTally: {} });
    throwsInput(() => recomputeRecord(record));
    const after = recordFixture({ runId: "X-01", commit: commitA, afterTally: {} });
    expect(recomputeRecord(after)).toMatchObject({ verdict: "red", rule: 1 });
  });

  it("P5: a refused record needs no plan; P5b: a record without `refused` throws a clear error (S6)", () => {
    const refused = recordFixture({
      runId: "X-01",
      commit: commitA,
      refused: { condition: "C7", detail: "dirty" }
    });
    refused.plan = null;
    expect(recomputeRecord(refused)).toMatchObject({ verdict: "inconclusive", rule: 2 });
    const bare = recordFixture({ runId: "X-01", commit: commitA });
    delete bare.refused;
    expect(() => recomputeRecord(bare)).toThrow(/record\.refused must be present/u);
  });

  it("P6: top-level tally totals that disagree with byStep throw (S3)", () => {
    const record = recordFixture({ runId: "X-01", commit: commitA });
    Object.assign(record.tally as object, { misses: 3, dollars: 1.5 });
    expect(() => recomputeRecord(record)).toThrow(/byStep sums to 0/u);
  });

  it("P7: a plan step missing from record.steps throws (S2)", () => {
    const record = recordFixture({ runId: "X-01", commit: commitA });
    record.steps = (record.steps as { id: string }[]).filter((step) => step.id !== "cmdk");
    delete (record.tally as { byStep: Record<string, unknown> }).byStep.cmdk;
    expect(() => recomputeRecord(record)).toThrow(/no step cmdk/u);
  });

  it("P9: a line whose within disagrees with its value is refused", () => {
    const record = recordFixture({
      runId: "X-01",
      commit: commitA,
      patchLines: (lines) => {
        Object.assign(
          lines.find((line) => line.id === "firstrun.replay1.minutes")!,
          {
            value: 12.4,
            within: true
          }
        );
      }
    });
    expect(() => recomputeRecord(record)).toThrow(/within/u);
  });

  it("P10: a line of another profile or step does not answer the plan's key; another unit is refused", () => {
    const moved = recordFixture({
      runId: "X-01",
      commit: commitA,
      patchLines: (lines) => {
        Object.assign(
          lines.find((line) => line.id === "import.gestures")!,
          {
            profile: "env-c",
            step: "cmdk"
          }
        );
      }
    });
    expect(recomputeRecord(moved)).toMatchObject({
      verdict: "red",
      rule: 3,
      reasons: expect.arrayContaining([
        expect.stringContaining("import.gestures / base-j / j1 unmeasured")
      ])
    });
    const otherUnit = recordFixture({
      runId: "X-01",
      commit: commitA,
      patchLines: (lines) => {
        lines.find((line) => line.id === "import.gestures")!.unit = "other";
      }
    });
    throwsInput(() => recomputeRecord(otherUnit));
  });

  it("P11: a survivor sighted within 30 s after an interrupted unit's end reads, inconclusive", () => {
    const unit = interrupted("j5", 15, {
      kpis: [],
      endedAtMs: hardEnd + 1000,
      failures: ["survivor: 4242 Electron alive 30 s after exit"],
      firstFailureAtMs: hardEnd + 31_000
    });
    expect(v(ran([unit], { hostEvents: [hardEndEvent] }))).toMatchObject({
      verdict: "inconclusive",
      rule: 4
    });
  });

  it("P16: a hard-end event stamped 50 ms after the interrupted unit's end reads, inconclusive", () => {
    const unit = interrupted("j5", 15, { kpis: [], endedAtMs: hardEnd + 10 });
    expect(
      v(ran([unit], { hostEvents: [{ kind: "hard-end", atMs: hardEnd + 50, evidence: "" }] }))
    ).toMatchObject({ verdict: "inconclusive", rule: 4 });
  });

  it("P25: reaching the hard end with a unit never started is inconclusive, the event on time or late (B4)", () => {
    const j2 = interrupted("j2", 10, {
      kpis: [],
      endedAtMs: hardEnd + 1500,
      stepEndedAtMs: hardEnd + 1500
    });
    for (const lateMs of [0, 200])
      expect(
        v(
          ran([passUnit(), j2, notStartedUnit("j5")], {
            hostEvents: [{ kind: "hard-end", atMs: hardEnd + lateMs, evidence: "" }]
          })
        )
      ).toMatchObject({ verdict: "inconclusive", rule: 4 });
  });

  it("P26: a KPI id on two steps (two keys) is accepted; the same key twice is not", () => {
    const plan = planFixture();
    (plan.steps[2]!.kpis as unknown[]).push(planKpi("reachability.tree", "base-j"));
    (plan.steps[4]!.kpis as unknown[]).push(planKpi("reachability.tree", "soak-style"));
    expect(() => readPlan(plan)).not.toThrow();
    (plan.steps[4]!.kpis as unknown[]).push(planKpi("reachability.tree", "soak-style"));
    throwsInput(() => readPlan(plan));
  });

  it("P27: the collector parses its canonical gating bars", () => {
    for (const bar of ["pass", "=100%", ">=80%", "<=2%", "<=10"])
      expect(() => parseBar(bar)).not.toThrow();
  });

  it("P28: a not-applicable line (missing, not gating) for an expected KPI is no problem", () => {
    const plan = planFixture();
    (plan.steps[2]!.kpis as unknown[]).push(planKpi("reachability.tree", "base-j"));
    const record = recordFixture({
      runId: "X-01",
      commit: commitA,
      plan,
      patchLines: (lines) => {
        Object.assign(
          lines.find((line) => line.id === "reachability.tree")!,
          {
            status: "missing",
            gating: false,
            value: null,
            within: null,
            reason: "a tree with no item: the target does not apply"
          }
        );
      }
    });
    expect(recomputeRecord(record)).toMatchObject({ verdict: "green" });
  });

  it("P29: a started step without a tally entry is a clear error (S9)", () => {
    const record = recordFixture({ runId: "X-01", commit: commitA });
    (record.steps as unknown[]).unshift({
      id: "prepare",
      profile: "none",
      started: true,
      units: [],
      endedAt: new Date(at(5)).toISOString()
    });
    expect(() => recomputeRecord(record)).toThrow(/started step prepare has no tally entry/u);
  });

  it("a plan bar or gating that is not the table's, or an id the table lacks, is refused (ruling 12)", () => {
    const bar = planFixture();
    (bar.steps[2]!.kpis[0] as { bar?: string }).bar = "<=3";
    throwsInput(() => readPlan(bar));
    const gating = planFixture();
    (gating.steps[3]!.kpis[0] as { gating?: boolean }).gating = true;
    throwsInput(() => readPlan(gating));
    const unknown = planFixture();
    (unknown.steps[2]!.kpis as unknown[]).push({ id: "j1.gestures", profile: "base-j" });
    throwsInput(() => readPlan(unknown));
  });

  it("a gating line nobody expected, not within its bar, fails the unit of its step", () => {
    const record = recordFixture({
      runId: "X-01",
      commit: commitA,
      patchLines: (lines) => {
        lines.push(measured("jobs.stuck", 3, { step: "soak-style", profile: "env-c" }) as never);
      }
    });
    expect(recomputeRecord(record)).toMatchObject({
      verdict: "red",
      rule: 3,
      reasons: [expect.stringContaining("nobody expected")]
    });
  });

  it("a step whose unit ran but that is not marked started throws (its tally would go unread)", () => {
    const record = recordFixture({ runId: "X-01", commit: commitA });
    (record.steps as { id: string; started: boolean }[]).find(
      (step) => step.id === "cmdk"
    )!.started = false;
    throwsInput(() => recomputeRecord(record));
  });

  it("every id here is one the collector's schema lets carry either gating flag", () => {
    for (const id of shapeGatedIds) {
      const line = measured(id, id.startsWith("shape") && id.endsWith("meanDepth") ? 3 : 0, {
        step: "s",
        profile: null,
        gating: true
      });
      expect(KpiLineSchema.safeParse(line).success).toBe(true);
    }
  });
});

describe("the 5.1 margin on the collector's bar type", () => {
  it("gives mean depth ≤ 4.05, ≥ 88 % at 4-9 children, 0 chains, Unsorted ≤ 1.8 %", () => {
    expect(withinBarWithMargin(parseBar("<=4.5"), 4.05, 0.1)).toBe(true);
    expect(withinBarWithMargin(parseBar("<=4.5"), 4.06, 0.1)).toBe(false);
    expect(withinBarWithMargin(parseBar(">=80%"), 88, 0.1)).toBe(true);
    expect(withinBarWithMargin(parseBar(">=80%"), 87.9, 0.1)).toBe(false);
    expect(withinBarWithMargin(parseBar("=0"), 0, 0.1)).toBe(true);
    expect(withinBarWithMargin(parseBar("=0"), 1, 0.1)).toBe(false);
    expect(withinBarWithMargin(parseBar("<=2%"), 1.8, 0.1)).toBe(true);
    expect(withinBarWithMargin(parseBar("<=2%"), 1.81, 0.1)).toBe(false);
  });

  it("P21: computed edges (4.5 × 0.9, 81 / 20, 0.8 × 1.1) read as in", () => {
    expect(withinBarWithMargin(parseBar("<=4.5"), 4.5 * 0.9, 0.1)).toBe(true);
    expect(withinBarWithMargin(parseBar("<=4.5"), 81 / 20, 0.1)).toBe(true);
    expect(withinBarWithMargin(parseBar(">=0.8"), 0.8 * 1.1, 0.1)).toBe(true);
    throwsInput(() => withinBarWithMargin(parseBar("4..9"), 5, 0.1));
  });
});

describe("F1: a never-started unit ends at its step's end or the stopping event just after it", () => {
  const replay1 = interrupted("replay1", 10, {
    kpis: [],
    endedAtMs: hardEnd + 500,
    stepEndedAtMs: hardEnd + 500
  });
  const replay2 = notStartedUnit("replay2", { stepEndedAtMs: hardEnd + 500 });

  it("P30: the step ends at H+0.5 s and the hard end is stamped at H+0.8 s: inconclusive, not red", () => {
    const result = v(
      ran([passUnit(), replay1, replay2], {
        hostEvents: [{ kind: "hard-end", atMs: hardEnd + 800, evidence: "" }]
      })
    );
    expect(result).toMatchObject({ verdict: "inconclusive", rule: 4, hStarMs: hardEnd + 800 });
    expect(result.units.find((unit) => unit.id === "replay2")).toMatchObject({
      row: "U2",
      tEndMs: hardEnd + 800,
      valid: false
    });
  });

  it("a slot conflict stamped within the grace after the step's end stops it the same way", () => {
    expect(
      v(
        ran([passUnit(), replay1, replay2], {
          hostEvents: [{ kind: "slot-conflict", atMs: hardEnd + 800, evidence: "4000 Memora" }]
        })
      )
    ).toMatchObject({ verdict: "inconclusive", rule: 4 });
  });

  it("a step that ended long before the hard end with a unit never started is red", () => {
    const early = notStartedUnit("replay2", { stepEndedAtMs: at(100) });
    expect(v(ran([passUnit(), early], { hostEvents: [hardEndEvent] }))).toMatchObject({
      verdict: "red",
      rule: 3
    });
  });
});

describe("F6: the C7/C8 values", () => {
  const nulls = () => Object.fromEntries(observedKeys.map((key) => [key, null]));

  it("P35: all six keys null at the start contradict a run that ran (throws); after the tally they are unclean (red)", () => {
    const record = recordFixture({ runId: "X-01", commit: commitA });
    Object.assign(record.observed as object, { atStart: nulls(), afterTally: nulls() });
    expect(() => recomputeRecord(record)).toThrow(/C7 HEAD null/u);
    const after = recordFixture({ runId: "X-01", commit: commitA, afterTally: nulls() });
    expect(recomputeRecord(after)).toMatchObject({
      verdict: "red",
      rule: 1,
      reasons: expect.arrayContaining([expect.stringContaining("C7/C8 after the tally: C7")])
    });
  });

  it.each<[string, Record<string, unknown>, "C7" | "C8" | null]>([
    ["a clean observation", {}, null],
    ["HEAD another commit", { head: commitB }, "C7"],
    ["a dirty status", { statusPorcelain: "?? stray.txt" }, "C7"],
    ["an unread status", { statusPorcelain: null }, "C7"],
    ["a newer file", { newerFiles: ["node_modules/x/index.js"] }, "C8"],
    ["an unread newer-file scan", { newerFiles: null }, "C8"],
    ["a short lockfile digest", { lockfileSha256: "abc" }, "C8"],
    ["no helper digest", { helperSourcesSha256: null }, "C8"],
    ["no provisioning digest", { provisioningDigests: {} }, "C8"],
    ["a provisioning digest that is not sha256", { provisioningDigests: { models: "x" } }, "C8"]
  ])("observedRefusal: %s", (_name, change, condition) => {
    const refusal = observedRefusal({ ...digests(commitA), ...change }, commitA);
    expect(refusal?.condition ?? null).toBe(condition);
  });
});

describe("F7: not applicable under a true shape flag", () => {
  const swap = (line: Record<string, unknown>) => (lines: Record<string, unknown>[]) => {
    lines[lines.findIndex((candidate) => candidate.id === line.id)] = line;
  };
  const soak = { step: "soak-style", profile: "soak-style" };

  it("P31: a missing shape line flagged not gating fails the soak-style unit", () => {
    const line = missing("shape.soak.meanDepth", { ...soak, gating: false }, "report unreadable");
    const record = recordFixture({
      runId: "X-01",
      commit: commitA,
      patchLines: swap(line as never)
    });
    expect(recomputeRecord(record)).toMatchObject({ verdict: "red", rule: 3 });
    const reported = recordFixture({
      runId: "X-01",
      commit: commitA,
      plan: planFixture({ soakStyleShapeGating: false }),
      patchLines: swap(line as never)
    });
    expect(recomputeRecord(reported).verdict).toBe("green");
  });

  it("P31b: an Unsorted line is not applicable only when its detail says under 50 items", () => {
    const line = (detail: Record<string, number>) =>
      missing("unsorted.soak", { ...soak, gating: false }, "target does not apply", detail);
    const of = (detail: Record<string, number>) =>
      recomputeRecord(
        recordFixture({ runId: "X-01", commit: commitA, patchLines: swap(line(detail) as never) })
      ).verdict;
    expect(of({ items: 30 })).toBe("green");
    expect(of({ items: 50 })).toBe("red");
    expect(of({})).toBe("red");
  });

  it("P41: under a true flag a shape line out of bar fails whether it is flagged gating or not", () => {
    for (const gating of [true, false]) {
      const line = measured("shape.soak.meanDepth", 4.8, { ...soak, gating });
      const record = recordFixture({
        runId: "X-01",
        commit: commitA,
        patchLines: swap(line as never)
      });
      expect(recomputeRecord(record).verdict).toBe("red");
    }
    const reported = recordFixture({
      runId: "X-01",
      commit: commitA,
      plan: planFixture({ soakStyleShapeGating: false }),
      patchLines: swap(measured("shape.soak.meanDepth", 4.8, { ...soak, gating: false }) as never)
    });
    expect(recomputeRecord(reported).verdict).toBe("green");
  });
});

describe("readPlan (P39, P40)", () => {
  it.each(["<=10:00", "≤10", "<= 10"])("P39: refuses the plan bar %s (not the table's)", (bar) => {
    const plan = planFixture();
    (plan.steps[1]!.kpis[1] as { bar?: string }).bar = bar;
    throwsInput(() => readPlan(plan));
  });

  it("P40: refuses a table-gating KPI under a non-gating step, or with no unit in a step of several", () => {
    const reported = planFixture();
    (reported.steps[3]!.kpis as unknown[]).push(planKpi("import.gestures", "base-j"));
    expect(() => readPlan(reported)).toThrow(/non-gating step cmdk/u);
    const unitless = planFixture();
    delete (unitless.steps[1]!.kpis[0] as { gatingUnit?: string }).gatingUnit;
    expect(() => readPlan(unitless)).toThrow(/names no gatingUnit/u);
  });

  it("a shape KPI under a non-gating step is refused only while the flag makes it gate", () => {
    const plan = planFixture({ soakStyleShapeGating: false });
    (plan.steps[3]!.kpis as unknown[]).push(planKpi("unsorted.tree", "base-j"));
    expect(() => readPlan(plan)).not.toThrow();
    throwsInput(() => readPlan({ ...plan, soakStyleShapeGating: true }));
  });

  it("P40: a gating line of a reported step in a record is an input error; a reported line nobody expected is ignored", () => {
    const stray = recordFixture({
      runId: "X-01",
      commit: commitA,
      patchLines: (lines) => {
        lines.push(measured("import.gestures", 5, { step: "cmdk", profile: "base-j" }) as never);
      }
    });
    expect(() => recomputeRecord(stray)).toThrow(/no gating unit of its step/u);
    const reported = recordFixture({
      runId: "X-01",
      commit: commitA,
      patchLines: (lines) => {
        lines.push(measured("cmdk.p95", 99_999, { step: "j1", profile: "base-j" }) as never);
      }
    });
    expect(recomputeRecord(reported).verdict).toBe("green");
  });
});

describe("N2: the plan writes every KPI's bar and gating", () => {
  it("refuses a KPI with no bar or no gating, and one whose bar is not this commit's table's", () => {
    const noBar = planFixture();
    delete (noBar.steps[2]!.kpis[0] as { bar?: string }).bar;
    expect(() => readPlan(noBar)).toThrow(/import\.gestures \/ base-j \/ j1: no bar/u);
    const noGating = planFixture();
    delete (noGating.steps[2]!.kpis[0] as { gating?: unknown }).gating;
    expect(() => readPlan(noGating)).toThrow(/no gating/u);
    // A rehearsal's plan written under an older table (bar <=11) read under this one.
    const older = planFixture();
    (older.steps[1]!.kpis[1] as { bar?: string }).bar = "<=11";
    expect(() => readPlan(older, "I-01 plan")).toThrow(
      /I-01 plan kpi firstrun\.replay2\.minutes \/ fr2 \/ firstrun: bar "<=11" is not the table's "<=10"/u
    );
  });
});

describe("the latest stopping event cannot soften a real red (probe 6, F1a-F1d)", () => {
  const replay1 = (overrides: Partial<UnitObservation> = {}) =>
    interrupted("replay1", 9, {
      kpis: [],
      endedAtMs: hardEnd + 500,
      stepEndedAtMs: hardEnd + 500,
      longestInformationalMs: 10 * minute,
      ...overrides
    });
  const replay2 = notStartedUnit("replay2", { stepEndedAtMs: hardEnd + 500 });
  const event = (kind: "hard-end" | "slot-conflict", late: number): HostEvent => ({
    kind,
    atMs: hardEnd + late,
    evidence: kind
  });

  it.each<[string, UnitObservation[], HostEvent[]]>([
    [
      "F1a: a crash 5 s before the hard end, then a hard end and a later slot conflict",
      [
        passUnit({
          id: "j1",
          state: "crashed",
          exitCode: null,
          startedAtMs: hardEnd - minute,
          endedAtMs: hardEnd - 5000,
          runningMs: 55_000,
          stepEndedAtMs: hardEnd - 5000
        }),
        replay1(),
        replay2
      ],
      [event("hard-end", 800), event("slot-conflict", 20_000)]
    ],
    [
      "F1b: a failure stamped 0.1 s after the hard end, before the event's stamp",
      [
        passUnit({
          id: "j1",
          state: "failed",
          exitCode: 1,
          startedAtMs: hardEnd - minute,
          endedAtMs: hardEnd + 100,
          runningMs: 60_100,
          stepEndedAtMs: hardEnd + 100
        }),
        replay1(),
        replay2
      ],
      [event("hard-end", 800)]
    ],
    [
      "F1c: an interrupted unit with a fatal job first seen 2 s before the hard end",
      [replay1({ fatalJobs: 1, firstFailureAtMs: hardEnd - 2000 }), replay2],
      [event("hard-end", 800), event("slot-conflict", 25_000)]
    ],
    [
      "F1d: a step that crashed hours before, with a sibling never started",
      [
        passUnit({
          id: "a",
          state: "crashed",
          exitCode: null,
          endedAtMs: at(60),
          stepEndedAtMs: at(60)
        }),
        notStartedUnit("b", { stepEndedAtMs: at(60) }),
        replay1({ id: "c" })
      ],
      [event("hard-end", 800)]
    ]
  ])("%s: red, rule 3", (_name, units, hostEvents) => {
    expect(v(ran(units, { hostEvents }))).toMatchObject({ verdict: "red", rule: 3 });
  });
});
