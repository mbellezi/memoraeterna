import { describe, expect, it } from "vitest";

import { armFactsFixture, type ArmShape } from "./ingestion-ab-fixtures.ts";
import type { PanelRound } from "./ingestion-ab-panel.ts";
import type { ArmName } from "./ingestion-ab-registration.ts";
import {
  compare,
  decideAb,
  entitiesByPath,
  metricsOf,
  panelPairs,
  resolveSlot,
  verdictOf,
  type AbEvidence,
  type ArmAttempt
} from "./ingestion-ab-verdict.ts";
import { ArmInputError, classifyArm } from "./ingestion-ab-validity.ts";

// --- Arms -----------------------------------------------------------------------------------------------------------

interface Build extends ArmShape {
  attempt?: 1 | 2;
  cap?: number;
  capDoubled?: boolean;
  /** First answers kept only by salvage in the arm's cassette. */
  salvageKept?: number;
  /** Cassette answers that disagree with the call rows (a stale cassette). */
  cassetteSkew?: number;
  unrecognized?: number;
}

/** An arm as the tools read it: facts, classification and what its cassette says of its extraction answers. */
function arm(name: ArmName, build: Build = {}): ArmAttempt {
  const facts = armFactsFixture(name, build, {
    attempt: build.attempt ?? 1,
    ...(build.cap ? { cap: build.cap } : {}),
    ...(build.capDoubled ? { capDoubled: true } : {})
  });
  const validity = classifyArm(facts);
  const succeededFirst = facts.export.calls.filter(
    (call) =>
      call.operation === "graph_source_chunks" && !call.isRepair && call.status === "succeeded"
  ).length;
  return {
    facts,
    validity,
    share: {
      cassetteFirstAnswers: succeededFirst + (build.cassetteSkew ?? 0),
      salvageKeptFirstAnswers: build.salvageKept ?? 0,
      unrecognized: build.unrecognized ?? 0
    }
  };
}

/** A void arm: a stall voids it. */
const voidArm = (name: ArmName, attempt: 1 | 2 = 1, build: Build = {}) =>
  arm(name, {
    ...build,
    attempt,
    extraCalls: [
      {
        id: `stall-${name}-${attempt}`,
        status: "failed",
        error: "AI provider stream stalled for 20000 ms."
      }
    ]
  });

/** The windowed arms make fewer graph calls and one summary call: R30 about 12. */
const lever = (extra: Build = {}): Build => ({
  graph: (chunks) => Math.ceil(chunks / 3),
  summaryCalls: 1,
  ...extra
});

/** R30 above 15: the windows barely help. */
const heavyLever = (extra: Build = {}): Build => ({
  graph: (chunks) => Math.ceil(chunks / 2),
  summaryCalls: 1,
  ...extra
});

// --- The panel's rounds ---------------------------------------------------------------------------------------------

function round(
  candidate: ArmName,
  control: ArmName,
  candidateWorse = 0,
  controlWorse = 0,
  missing: string[] = [],
  count = 40
): PanelRound {
  return {
    candidate,
    control,
    candidateMissing: missing,
    items: Array.from({ length: count }, (_, index) => ({
      item: `item-${index}`,
      candidateWorse: index < candidateWorse,
      controlWorse: index >= count - controlWorse
    }))
  };
}

const evidence = (
  slots: Partial<Record<ArmName, ArmAttempt[]>>,
  panelRounds: PanelRound[] = [],
  extra: Partial<AbEvidence> = {}
): AbEvidence => ({ slots, floorThreshold: 0.85, panelRounds, noLeverDryRun: null, ...extra });

const clean = {
  A1: [arm("A1")],
  A2: [arm("A2")],
  B1: [arm("B1", lever())]
};

const green = (extra: Partial<Record<ArmName, ArmAttempt[]>> = {}) =>
  evidence({ ...clean, ...extra }, [round("B1", "A2")]);

// --- Tests ----------------------------------------------------------------------------------------------------------

describe("pass", () => {
  it("passes when recall, precision, entities, the panel and every guard hold and R30 is at most 15", () => {
    const decision = decideAb(green());
    expect(decision.status).toBe("final");
    expect(decision.verdict).toBe("green");
    expect(decision.e3).toBe("holds");
    expect(decision.e2).toMatchObject({ status: "met", step: "B1", basis: "measured" });
    expect(decision.e2!.r30).toBeLessThanOrEqual(15);
    const [comparison] = decision.comparisons;
    expect(comparison).toMatchObject({
      outcome: "pass",
      recall: { state: "holds", lever: 1, control: 1 },
      floor: { low: false, threshold: 0.85 },
      guards: { notesDigest: { equal: true } }
    });
    expect(verdictOf(comparison!)).toBe("green");
  });

  it("reads A2's R30 and B1's from the same registered fit (A2 about 33, B1 about 12)", () => {
    const a2 = metricsOf(clean.A2[0]!);
    const b1 = metricsOf(clean.B1[0]!);
    expect(a2.r30.r30).toBeCloseTo(33);
    expect(b1.r30.r30).toBeGreaterThan(11);
    expect(b1.r30.r30).toBeLessThan(15);
    expect(b1.share).toMatchObject({ firstCalls: 75, repairCalls: 0, value: 0 });
  });
});

describe("each condition that fails the comparison", () => {
  const failing = (build: Build, rounds = [round("B1", "A2")], a2: Build = {}) =>
    decideAb(evidence({ ...clean, A2: [arm("A2", a2)], B1: [arm("B1", lever(build))] }, rounds));

  it.each<[string, Build, RegExp, PanelRound[] | undefined, Build | undefined]>([
    [
      "recall more than a point below its bar",
      { kept: 5 * 0 + 4 },
      /rec\(B\|A1\)/,
      undefined,
      undefined
    ],
    [
      "precision below the control's - 0.05",
      { kept: 5, extra: 1 },
      /precision/,
      undefined,
      undefined
    ],
    [
      "entities per source above 1.25 x the control's",
      { kept: 5, extra: 2 },
      /entities per source/,
      undefined,
      undefined
    ],
    [
      "a repair and salvage share above A1's + 2 points",
      { repairRows: 1 },
      /repair and salvage share/,
      undefined,
      undefined
    ],
    [
      "notes digests that differ",
      { notesDigest: "another-digest" },
      /notes digests differ/,
      undefined,
      undefined
    ],
    ["a failed graph stage", { failedGraphStages: 1 }, /failed graph stages/, undefined, undefined],
    [
      "a remote deadline failure without an incident",
      {
        extraCalls: [
          {
            id: "d",
            status: "failed",
            deadlineOutcome: "aborted",
            error: "errors.ai.deadlineExceeded"
          }
        ]
      },
      /deadline failures/,
      undefined,
      undefined
    ],
    ["a summary panel that fails", {}, /summary panel failed/, [round("B1", "A2", 20)], undefined]
  ])("fails on %s", (_name, build, reason, rounds, a2) => {
    const decision = failing(build, rounds, a2);
    const comparison = decision.comparisons[0]!;
    expect(comparison.outcome).toBe("fail");
    expect(comparison.e3.state).toBe("fails");
    expect(comparison.e3.reasons.join(" | ")).toMatch(reason);
    expect(verdictOf(comparison)).toBe("red");
    // A failure sends the ladder on: L2a is the next arm, and nothing passed.
    expect(decision.status).toBe("pending");
    expect(decision.needs).toEqual([expect.objectContaining({ kind: "run", arm: "L2a" })]);
    expect(decision.e2).toBeNull();
  });

  it("fails on R30 alone as red, skips L2a and reads B1's R30 (d)", () => {
    const decision = decideAb(
      evidence({ ...clean, B1: [arm("B1", heavyLever())] }, [round("B1", "A2")])
    );
    expect(decision.comparisons[0]).toMatchObject({ outcome: "fail_r30_only" });
    expect(decision.status).toBe("final");
    expect(decision.verdict).toBe("red");
    expect(decision.e3).toBe("holds");
    expect(decision.e2).toMatchObject({ status: "not_met_rebased", step: "B1" });
    expect(decision.e2!.r30).toBeGreaterThan(15);
    expect(decision.needs).toEqual([]);
    expect(decision.ownerTold).toBe(true);
  });

  it("puts the guards of the recall-free kind ahead of an inconclusive reading", () => {
    // A failed graph stage with a floor-low control still fails: the guard needs no control.
    const decision = decideAb(
      evidence(
        {
          ...clean,
          A2: [arm("A2", { kept: 4 })],
          B1: [arm("B1", lever({ failedGraphStages: 1, kept: 4 }))]
        },
        [round("B1", "A2")]
      )
    );
    expect(decision.comparisons[0]!.outcome).toBe("fail");
  });
});

describe("each condition that makes the comparison inconclusive", () => {
  const inconclusive = (b1: Build, a2: Build = {}, rounds = [round("B1", "A2")]) =>
    decideAb(evidence({ ...clean, A2: [arm("A2", a2)], B1: [arm("B1", lever(b1))] }, rounds));

  it("when the control does not reproduce itself: rec(A2|A1) under the floor threshold", () => {
    const decision = inconclusive({ kept: 4 }, { kept: 4 });
    const comparison = decision.comparisons[0]!;
    expect(comparison.floor).toMatchObject({ low: true, recControl: 0.8 });
    expect(comparison.outcome).toBe("inconclusive");
    expect(comparison.e3.reasons[0]).toMatch(/under the floor threshold 0\.85/);
    expect(decision.status).toBe("pending");
    expect(decision.needs.map((need) => (need.kind === "panel" ? need.kind : need.arm))).toEqual([
      "B2",
      "A3"
    ]);
  });

  it("takes the floor threshold from O1's pre-estimate when it is lower", () => {
    const lowered = decideAb(
      evidence(
        { ...clean, A2: [arm("A2", { kept: 4 })], B1: [arm("B1", lever({ kept: 4 }))] },
        [round("B1", "A2")],
        {
          floorThreshold: 0.75
        }
      )
    );
    // 0.8 is above 0.75: the floor holds, B1 equals A2 (margin 0.05 above the bar) and everything else holds.
    expect(lowered.comparisons[0]!.floor.low).toBe(false);
    expect(lowered.comparisons[0]!.outcome).toBe("pass");
  });

  it("when recall is within 1 point of its bar, on either side, the edge included", () => {
    // 150 entities in A1: dropping n of them puts B1's recall at (150 - n) / 150, the bar at 0.95.
    for (const [dropped, expected] of [
      [6, "inconclusive"],
      [7, "inconclusive"],
      [9, "inconclusive"],
      [5, "pass"],
      [10, "fail"],
      [15, "fail"]
    ] as const) {
      const comparison = inconclusive({ dropTotal: dropped }).comparisons[0]!;
      expect(comparison.outcome, `${dropped} dropped`).toBe(expected);
    }
    expect(inconclusive({ dropTotal: 6 }).comparisons[0]!.recall).toMatchObject({ state: "near" });
  });

  it("when the summary panel is neither pass nor fail", () => {
    const decision = inconclusive({}, {}, [round("B1", "A2", 4)]);
    expect(decision.comparisons[0]!.outcome).toBe("inconclusive");
    expect(decision.comparisons[0]!.panel?.state).toBe("inconclusive");
    expect(decision.needs.map((need) => (need.kind === "panel" ? need.kind : need.arm))).toEqual([
      "B2",
      "A3"
    ]);
  });

  it("when the lever arm lacks summaries its control has", () => {
    const decision = inconclusive({}, {}, [round("B1", "A2", 0, 0, ["item-99"])]);
    expect(decision.comparisons[0]!.outcome).toBe("inconclusive");
    expect(decision.comparisons[0]!.e3.reasons.join(" ")).toMatch(/lacks 1 summaries/);
  });

  it("is never a pass: every single fault leaves the verdict short of green", () => {
    const faults: Array<[string, Build, Build, PanelRound[]]> = [
      ["floor", { kept: 4 }, { kept: 4 }, [round("B1", "A2")]],
      ["near bar", { dropTotal: 6 }, {}, [round("B1", "A2")]],
      ["recall", { dropTotal: 20 }, {}, [round("B1", "A2")]],
      ["precision", { extra: 1 }, {}, [round("B1", "A2")]],
      ["entities", { extra: 3 }, {}, [round("B1", "A2")]],
      ["salvage", { repairRows: 1 }, {}, [round("B1", "A2")]],
      ["digest", { notesDigest: "x" }, {}, [round("B1", "A2")]],
      ["graph stage", { failedGraphStages: 2 }, {}, [round("B1", "A2")]],
      ["panel fail", {}, {}, [round("B1", "A2", 20)]],
      ["panel inconclusive", {}, {}, [round("B1", "A2", 4)]]
    ];
    for (const [name, b1, a2, rounds] of faults) {
      const decision = decideAb(
        evidence({ ...clean, A2: [arm("A2", a2)], B1: [arm("B1", lever(b1))] }, rounds)
      );
      expect(decision.verdict === "green" && decision.e2?.status === "met", name).toBe(false);
    }
    // Without a panel there is no decision at all.
    const unjudged = decideAb(evidence(clean, []));
    expect(unjudged.status).toBe("pending");
    expect(unjudged.needs).toEqual([
      expect.objectContaining({ kind: "panel", candidate: "B1", control: "A2" })
    ]);
  });
});

describe("the reserves and the means", () => {
  const afterFloor = (extra: Partial<Record<ArmName, ArmAttempt[]>>, rounds: PanelRound[]) =>
    decideAb(
      evidence(
        {
          A1: [arm("A1")],
          A2: [arm("A2", { dropTotal: 20 })],
          B1: [arm("B1", lever({ dropTotal: 20 }))],
          ...extra
        },
        rounds
      )
    );

  it("asks for B2 and A3 once and decides on the means and the pooled pairs", () => {
    // A2 recall 130/150 = 0.867: the floor holds, B1 equals it, and a 4-of-40 panel is inconclusive.
    const first = afterFloor({}, [round("B1", "A2", 4)]);
    expect(first.status).toBe("pending");
    expect(first.needs.map((need) => (need.kind === "panel" ? need.kind : need.arm))).toEqual([
      "B2",
      "A3"
    ]);
    const pooled = afterFloor(
      { B2: [arm("B2", lever({ dropTotal: 20 }))], A3: [arm("A3", { dropTotal: 20 })] },
      [round("B1", "A2", 4), round("B2", "A3", 0)]
    );
    // 4 worse of 80 pooled: m = 0.05, a pass.
    expect(pooled.status).toBe("final");
    expect(pooled.comparisons.at(-1)).toMatchObject({
      outcome: "pass",
      levers: ["B1", "B2"],
      controls: ["A2", "A3"]
    });
    expect(pooled.comparisons.at(-1)!.panel).toMatchObject({ n: 80, state: "pass" });
    expect(pooled.e2).toMatchObject({ status: "met", step: "B1+B2" });
    // R30 is the mean of the lever arms'.
    const byArm = pooled.comparisons.at(-1)!.r30.byArm;
    expect(pooled.comparisons.at(-1)!.r30.value).toBeCloseTo((byArm.B1! + byArm.B2!) / 2);
  });

  it("asks for the rerun of a void reserve once, and goes on without one that is void twice", () => {
    const rerun = afterFloor({ B2: [voidArm("B2", 1)] }, [round("B1", "A2", 4)]);
    expect(rerun.needs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "rerun", arm: "B2" }),
        expect.objectContaining({ kind: "run", arm: "A3" })
      ])
    );
    const without = afterFloor(
      {
        B2: [voidArm("B2", 1), voidArm("B2", 2)],
        A3: [arm("A3", { dropTotal: 20 })]
      },
      [round("B1", "A2", 4), round("B1", "A3", 4)]
    );
    // With no second lever arm the pooled pairs are B1's against each control; still inconclusive: resolution.
    expect(without.status).toBe("final");
    expect(without.e2?.status).toBe("not_met_rebased");
  });

  it("is still inconclusive after the reserves: the resolution reads the best E3-holding step, never held", () => {
    const decision = afterFloor(
      { B2: [arm("B2", lever({ dropTotal: 20 }))], A3: [arm("A3", { dropTotal: 20 })] },
      [round("B1", "A2", 4), round("B2", "A3", 5)]
    );
    expect(decision.status).toBe("final");
    expect(decision.comparisons.at(-1)!.outcome).toBe("inconclusive");
    // The panel did not pass, so L1 alone does not hold: no lever, at the control's R30 (the A2/A3 mean).
    expect(decision.e2).toMatchObject({ status: "not_met_rebased", step: "none" });
    expect(decision.e2!.r30).toBeCloseTo(33);
    expect(decision.ownerTold).toBe(true);
  });

  it("reads L1 alone when a pooled panel passed and recall stayed within a point of its bar", () => {
    // Clean controls (recall 1.0, bar 0.95); both lever arms at 144 of 150 (0.96): the edge of the band.
    const decision = decideAb(
      evidence(
        {
          A1: [arm("A1")],
          A2: [arm("A2")],
          A3: [arm("A3")],
          B1: [arm("B1", lever({ dropTotal: 6 }))],
          B2: [arm("B2", lever({ dropTotal: 6 }))]
        },
        [round("B1", "A2", 0), round("B2", "A3", 0)]
      )
    );
    const pooled = decision.comparisons.at(-1)!;
    expect(pooled).toMatchObject({ outcome: "inconclusive", recall: { state: "near" } });
    expect(pooled.panel?.state).toBe("pass");
    // The panel passed (c), so L1 alone holds: A2's calls outside the summaries plus B1's summaries.
    expect(decision.e2).toMatchObject({ status: "not_met_rebased", step: "L1-alone" });
    expect(decision.e2!.r30).toBeCloseTo(32);
    // B1 and B2 make one summary call per chapter whatever the window, so the premise is checked and holds.
    expect(decision.summaryIndependence).toMatchObject({
      checked: true,
      independent: true,
      against: "B2"
    });
    expect(decision.ownerTold).toBe(true);
  });
});

describe("the ladder", () => {
  /** B1 loses on recall (130 of 150 entities kept against a clean A2). */
  const lost = (b1: Build = { dropTotal: 20 }): Partial<Record<ArmName, ArmAttempt[]>> => ({
    ...clean,
    B1: [arm("B1", lever(b1))]
  });

  it("asks for L2a after a lost comparison, and for its rerun when it is void", () => {
    const base = evidence(lost(), [round("B1", "A2")]);
    expect(decideAb(base).needs).toEqual([expect.objectContaining({ kind: "run", arm: "L2a" })]);
    expect(decideAb({ ...base, slots: { ...base.slots, L2a: [voidArm("L2a", 1)] } }).needs).toEqual(
      [expect.objectContaining({ kind: "rerun", arm: "L2a" })]
    );
  });

  it("passes at L2a when its comparison holds, and reads its R30 when only R30 fails", () => {
    const passing = decideAb(
      evidence({ ...lost(), L2a: [arm("L2a", lever())] }, [round("B1", "A2"), round("L2a", "A2")])
    );
    expect(passing.status).toBe("final");
    expect(passing.verdict).toBe("green");
    expect(passing.e2).toMatchObject({ status: "met", step: "L2a" });
    const heavy = decideAb(
      evidence({ ...lost(), L2a: [arm("L2a", heavyLever())] }, [
        round("B1", "A2"),
        round("L2a", "A2")
      ])
    );
    expect(heavy.e2).toMatchObject({ status: "not_met_rebased", step: "L2a" });
  });

  it("goes on to L1 alone when L2a loses or is inconclusive and a panel passed, computed from A2 and B1", () => {
    for (const l2a of [lever({ dropTotal: 20 }), lever({ dropTotal: 6 })]) {
      const decision = decideAb(
        evidence({ ...lost(), L2a: [arm("L2a", l2a)] }, [round("B1", "A2"), round("L2a", "A2")])
      );
      expect(decision.status).toBe("final");
      expect(decision.e2).toMatchObject({
        status: "not_met_rebased",
        step: "L1-alone",
        basis: "computed (L1 alone)"
      });
      // A2's calls outside the summary operations (chunks + 1 note call) plus B1's one summary call: 2 + chunks.
      expect(decision.l1Alone!.r30).toBeCloseTo(32);
      expect(decision.e2!.r30).toBeCloseTo(32);
      // B1 and L2a make the same summary calls whatever the window: L1 alone's premise is checked and holds.
      expect(decision.summaryIndependence).toMatchObject({
        checked: true,
        independent: true,
        against: "L2a"
      });
    }
  });

  it("does not use L1 alone when B1's summary calls depend on the window", () => {
    const decision = decideAb(
      evidence({ ...lost(), L2a: [arm("L2a", lever({ dropTotal: 20, summaryCalls: 2 }))] }, [
        round("B1", "A2"),
        round("L2a", "A2")
      ])
    );
    expect(decision.summaryIndependence).toMatchObject({ checked: true, independent: false });
    expect(decision.e2).toMatchObject({ step: "none" });
    expect(decision.log.join(" ")).toMatch(/depend on the window/);
  });

  it("holds no lever when no panel passed: E2 at the no-lever R30 (A2's)", () => {
    const decision = decideAb(
      evidence(
        {
          ...clean,
          B1: [arm("B1", lever({ dropTotal: 20 }))],
          L2a: [arm("L2a", lever({ dropTotal: 20 }))]
        },
        [round("B1", "A2", 20), round("L2a", "A2", 20)]
      )
    );
    expect(decision.e2).toMatchObject({ status: "not_met_rebased", step: "none" });
    expect(decision.e2!.r30).toBeCloseTo(33);
    expect(decision.l1Alone).toBeNull();
  });

  it("counts an L2a that is void twice as not holding E3", () => {
    const decision = decideAb(
      evidence({ ...lost(), L2a: [voidArm("L2a", 1), voidArm("L2a", 2)] }, [round("B1", "A2")])
    );
    expect(decision.status).toBe("final");
    expect(decision.log.join(" ")).toMatch(/L2a is void twice/);
    expect(decision.e2!.step).toBe("L1-alone");
  });
});

describe("a void arm and the no-control rule", () => {
  it("asks for A1, then for its rerun, and never judges without a valid one", () => {
    expect(decideAb(evidence({}, [])).needs).toEqual([
      expect.objectContaining({ kind: "run", arm: "A1" })
    ]);
    expect(decideAb(evidence({ A1: [voidArm("A1")] }, [])).needs).toEqual([
      expect.objectContaining({ kind: "rerun", arm: "A1" })
    ]);
  });

  it("records 'no valid control' at the dry run's no-lever R30 when A1 is void twice (a)", () => {
    const slots = { A1: [voidArm("A1", 1), voidArm("A1", 2)] };
    const decision = decideAb(evidence(slots, [], { noLeverDryRun: 27.4 }));
    expect(decision.status).toBe("final");
    expect(decision.e2).toMatchObject({
      status: "not_met_no_valid_control",
      r30: 27.4,
      step: "no-valid-control"
    });
    expect(decision.e2!.text).toContain("no valid control");
    expect(decision.ownerTold).toBe(true);
    expect(decision.e3).toBe("unresolved");
    expect(() => decideAb(evidence(slots, []))).toThrow(
      /no-lever R30 of F4's recorded golden-small run/
    );
  });

  it("makes the comparison inconclusive when A2 or B1 is void twice, and runs the reserves", () => {
    const decision = decideAb(evidence({ ...clean, A2: [voidArm("A2", 1), voidArm("A2", 2)] }, []));
    expect(decision.status).toBe("pending");
    expect(decision.needs.map((need) => (need.kind === "panel" ? need.kind : need.arm))).toEqual([
      "B2",
      "A3"
    ]);
    expect(decision.log.join(" ")).toMatch(/A2 is void twice/);
  });

  it("asks for the rerun of a void A2 or B1 before comparing", () => {
    expect(decideAb(evidence({ ...clean, B1: [voidArm("B1")] }, [])).needs).toEqual([
      expect.objectContaining({ kind: "rerun", arm: "B1" })
    ]);
    expect(
      decideAb(evidence({ A1: [arm("A1")] }, [])).needs.map((need) =>
        need.kind === "panel" ? "panel" : need.arm
      )
    ).toEqual(["A2", "B1"]);
  });

  it("reads a rerun after a token_limit that ran with the cap doubled", () => {
    const first = arm("B1", lever({ status: "token_limit" }));
    expect(first.validity.reasons).toEqual([{ kind: "token_limit" }]);
    const rerun = arm("B1", lever({ attempt: 2, cap: 1_800_000, capDoubled: true }));
    const decision = decideAb(evidence({ ...clean, B1: [first, rerun] }, [round("B1", "A2")]));
    expect(decision.e2).toMatchObject({ status: "met", step: "B1" });
  });
});

describe("a record the tools cannot trust is refused", () => {
  it("refuses a rerun after a valid arm, a third attempt and attempts out of order or under another arm", () => {
    expect(() => resolveSlot("B1", [arm("B1", lever()), arm("B1", lever({ attempt: 2 }))])).toThrow(
      /rerun although its first attempt was valid/
    );
    expect(() => resolveSlot("B1", [voidArm("B1", 1), voidArm("B1", 2), voidArm("B1", 2)])).toThrow(
      /at most/
    );
    expect(() => resolveSlot("B1", [voidArm("B1", 2)])).toThrow(/numbered 1, 2/);
    expect(() => resolveSlot("B1", [arm("A2")])).toThrow(/A2's/);
  });

  it("refuses a cassette that is not of the arm's run, and extraction entries no prompt id claims", () => {
    expect(() => metricsOf(arm("B1", lever({ cassetteSkew: 1 })))).toThrow(
      /first extraction answers .* succeeded ones/
    );
    expect(() => metricsOf(arm("B1", lever({ unrecognized: 2 })))).toThrow(/match no prompt id/);
  });

  it("refuses to measure recall when A1 holds no entity", () => {
    const empty = arm("A1", { entitiesPerSource: 0, kept: 0 });
    expect(() => decideAb(evidence({ ...clean, A1: [empty] }, [round("B1", "A2")]))).toThrow(
      ArmInputError
    );
  });

  it("refuses a mention of an entity the export does not hold", () => {
    const broken = armFactsFixture("A1").export;
    broken.mentions.push({ path: "root-0/c0", entityId: "ghost" });
    expect(() => entitiesByPath(broken)).toThrow(/ghost/);
  });
});

describe("the panel pairs", () => {
  it("pairs each lever with the control of its index, else the first control", () => {
    expect(panelPairs(["B1", "B2"], ["A2", "A3"])).toEqual([
      { candidate: "B1", control: "A2" },
      { candidate: "B2", control: "A3" }
    ]);
    expect(panelPairs(["B1", "B2"], ["A2"])).toEqual([
      { candidate: "B1", control: "A2" },
      { candidate: "B2", control: "A2" }
    ]);
    expect(panelPairs(["B1"], [])).toEqual([]);
  });
});

describe("comparing two arms directly", () => {
  it("refuses a comparison with no lever or no control arm", () => {
    const a1 = metricsOf(arm("A1"));
    expect(() =>
      compare({ label: "x", a1, levers: [], controls: [a1], floorThreshold: 0.85, rounds: [] })
    ).toThrow(/needs a lever arm and a control arm/);
  });
});
