import { describe, expect, it } from "vitest";

import { parseArmExport } from "./ingestion-ab-export.ts";
import { armFactsFixture, type ArmShape } from "./ingestion-ab-fixtures.ts";
import type { PanelRound } from "./ingestion-ab-panel.ts";
import { armSpecs, type ArmName } from "./ingestion-ab-registration.ts";
import {
  compare,
  decideAb,
  entitiesByPath,
  metricsOf,
  panelPairs,
  proveWindow,
  requireSameWriterRoute,
  resolveSlot,
  verdictOf,
  type AbDecision,
  type AbEvidence,
  type ArmAttempt,
  type SlotAttempt,
  type VoidPlaceholder
} from "./ingestion-ab-verdict.ts";
import { ArmInputError, classifyArm, voidValidity } from "./ingestion-ab-validity.ts";
import { entityCount, scoreAgainstReference } from "../golden/mention-recall.ts";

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
  windowAnswers?: number;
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
      unrecognized: build.unrecognized ?? 0,
      // A lever arm's extraction answers are all to the windowed prompt, a control's none (T183's receipts agree).
      windowAnswers:
        build.windowAnswers ?? (armSpecs[name].graphWindow === "off" ? 0 : succeededFirst)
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
    unpaired: missing.map((item) => ({ item, missingIn: "B1" as const })),
    items: Array.from({ length: count }, (_, index) => ({
      item: `item-${index}`,
      candidateWorse: index < candidateWorse,
      controlWorse: index >= count - controlWorse
    }))
  };
}

const evidence = (
  slots: Partial<Record<ArmName, SlotAttempt[]>>,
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

interface Fault {
  name: string;
  evidence: AbEvidence;
  /** The fault sits in A1 or a control, so no follow-up arm can clear it. */
  persistent: boolean;
  leverFault: boolean;
}

const deadlineFault = {
  extraCalls: [
    {
      id: "d",
      status: "succeeded",
      deadlineOutcome: "aborted",
      error: "errors.ai.deadlineExceeded"
    }
  ] as never
};

/** Every registered condition as a single fault, in the lever, the control or the reference. */
function faults(): Fault[] {
  const inLever = (
    name: string,
    b1: Build,
    rounds = [round("B1", "A2")],
    a2: Build = {}
  ): Fault => ({
    name,
    evidence: evidence({ ...clean, A2: [arm("A2", a2)], B1: [arm("B1", lever(b1))] }, rounds),
    persistent: false,
    leverFault: true
  });
  const reference = (name: string, a1: Build, a2: Build): Fault => ({
    name,
    evidence: evidence({ A1: [arm("A1", a1)], A2: [arm("A2", a2)], B1: [arm("B1", lever())] }, [
      round("B1", "A2")
    ]),
    persistent: true,
    leverFault: false
  });
  return [
    inLever("near bar", { dropTotal: 6 }),
    inLever("recall", { dropTotal: 20 }),
    inLever("precision", { extra: 1 }),
    inLever("entities above 1.25", { extra: 3 }),
    inLever("entities below 0.8", { kept: 3 }),
    inLever("salvage", { repairRows: 1 }),
    inLever("digest", { notesDigest: "x" }),
    inLever("graph stage", { failedGraphStages: 2 }),
    inLever("deadline", deadlineFault),
    inLever("panel fail", {}, [round("B1", "A2", 20)]),
    inLever("panel inconclusive", {}, [round("B1", "A2", 4)]),
    inLever("summary missing from the lever", {}, [round("B1", "A2", 0, 0, ["item-99"])]),
    inLever("R30 above 15", { graph: (chunks: number) => Math.ceil(chunks / 2) }),
    inLever("floor", { kept: 4 }, [round("B1", "A2")], { kept: 4 }),
    reference("A2 failed graph stage", {}, { failedGraphStages: 1 }),
    reference("A2 deadline", {}, deadlineFault),
    reference("A1 failed graph stage", { failedGraphStages: 1 }, {}),
    reference("A1 deadline", deadlineFault, {})
  ];
}

/** Files the follow-up arms and panels the decision asks for, clean, until it is final. */
function drive(start: AbEvidence): AbDecision {
  let current = start;
  for (let step = 0; step < 8; step += 1) {
    const decision = decideAb(current);
    if (decision.status === "final") return decision;
    const slots = { ...current.slots };
    const rounds = [...current.panelRounds];
    for (const need of decision.needs) {
      if (need.kind === "panel") rounds.push(round(need.candidate, need.control));
      else {
        const attempt = need.kind === "rerun" ? 2 : 1;
        const clean = arm(need.arm, need.arm.startsWith("A") ? { attempt } : lever({ attempt }));
        slots[need.arm] = [...(slots[need.arm] ?? []), clean];
      }
    }
    current = { ...current, slots, panelRounds: rounds };
  }
  throw new Error("the decision never became final");
}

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
    expect(b1.share).toMatchObject({ firstCalls: 77, repairCalls: 0, value: 0 });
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
    // 140 entities in A1: dropping n of them puts B1's recall at (140 - n) / 140, the bar at 0.95.
    for (const [dropped, expected] of [
      [6, "inconclusive"],
      [7, "inconclusive"],
      [8, "inconclusive"],
      [5, "pass"],
      [9, "fail"],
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
    expect(decision.comparisons[0]!.e3.reasons.join(" ")).toMatch(
      /1 summaries are missing from one arm of a pair: item-99 \(B1\)/
    );
  });

  it("is never a pass: every single fault leaves the first decision short of green", () => {
    for (const fault of faults()) {
      const decision = decideAb(fault.evidence);
      expect(decision.verdict === "green" && decision.e2?.status === "met", fault.name).toBe(false);
    }
    // Without a panel there is no decision at all.
    const unjudged = decideAb(evidence(clean, []));
    expect(unjudged.status).toBe("pending");
    expect(unjudged.needs).toEqual([
      expect.objectContaining({ kind: "panel", candidate: "B1", control: "A2" })
    ]);
  });

  it("is driven to its final decision: a fault in A1 or a control never ends met, and a fault in a lever never ends met with that arm in the step", () => {
    for (const fault of faults()) {
      const final = drive(fault.evidence);
      expect(final.status, fault.name).toBe("final");
      const met = final.e2?.status === "met";
      if (fault.persistent) expect(met, `${fault.name}: ${final.e2?.text}`).toBe(false);
      // A met result reached by clean follow-up arms never names the faulted lever arm.
      if (met && fault.leverFault) expect(final.e2!.step, fault.name).not.toBe("B1");
    }
  }, 60_000);

  it("combines faults across the reserves: B1 inside the band plus a B2 guard fault never passes on the means", () => {
    const final = drive(
      evidence(
        {
          ...clean,
          B1: [arm("B1", lever({ dropTotal: 6 }))],
          B2: [arm("B2", lever({ dropTotal: 6, failedGraphStages: 1 }))],
          A3: [arm("A3")]
        },
        [round("B1", "A2"), round("B2", "A3")]
      )
    );
    expect(final.status).toBe("final");
    // The faulted B2 is in the pooled step, which fails; only the clean L2a of the ladder may end met.
    if (final.e2?.status === "met") expect(final.e2.step).toBe("L2a");
    expect(final.comparisons.some((c) => c.levers.includes("B2") && c.outcome === "fail")).toBe(
      true
    );
    // B1 failing recall while the B1/B2 mean holds: the means decide nothing when a guard fails on B2's side.
    const mean = drive(
      evidence(
        {
          ...clean,
          B1: [arm("B1", lever({ dropTotal: 9 }))],
          B2: [arm("B2", lever())],
          A3: [arm("A3")]
        },
        [round("B1", "A2"), round("B2", "A3")]
      )
    );
    expect(mean.status).toBe("final");
  });
});

describe("a void placeholder keeps its place in a slot (round 2, item 1) and the writer route reads valid attempts only (item 7)", () => {
  const placeholder = (name: ArmName, attempt: 1 | 2): VoidPlaceholder => ({
    placeholder: true,
    facts: { arm: name, attempt },
    validity: voidValidity(name, attempt, [
      { kind: "no_golden_summary", detail: "the app left none" }
    ])
  });

  it("an attempt with no summary and a valid rerun is a valid slot; two are a doubly void one; one is void once", () => {
    expect(resolveSlot("B1", [placeholder("B1", 1), arm("B1", lever({ attempt: 2 }))]).state).toBe(
      "valid"
    );
    expect(resolveSlot("B1", [placeholder("B1", 1), placeholder("B1", 2)]).state).toBe(
      "void_twice"
    );
    expect(resolveSlot("B1", [placeholder("B1", 1)]).state).toBe("void_once");
    expect(() => resolveSlot("B1", [arm("B1", lever({ attempt: 2 }))])).toThrow(
      /not numbered 1, 2/
    );
  });

  it("A1 with no summary then a valid A1.2 decides normally; A1 void twice by no summary is the no-control rule", () => {
    const decision = decideAb(
      evidence(
        {
          A1: [placeholder("A1", 1), arm("A1", { attempt: 2 })],
          A2: [arm("A2")],
          B1: [arm("B1", lever())]
        },
        [round("B1", "A2")]
      )
    );
    expect(decision.verdict).toBe("green");
    const twice = decideAb(
      evidence({ A1: [placeholder("A1", 1), placeholder("A1", 2)] }, [], { noLeverDryRun: 27.4 })
    );
    expect(twice.e2?.status).toBe("not_met_no_valid_control");
  });

  it("the writer route is read from A1's valid attempt, and a void attempt of any arm is not compared", () => {
    const fellBack = arm("A2", { attempt: 1, extraCalls: [] });
    fellBack.validity = { ...fellBack.validity, valid: false, remoteRoutes: ["other-provider/m"] };
    // A void A2 on another route, a valid A2 rerun on the registered one: fine.
    expect(() =>
      requireSameWriterRoute({ A1: [arm("A1")], A2: [fellBack, arm("A2", { attempt: 2 })] })
    ).not.toThrow();
    // A1's void first attempt on another route does not become the reference of the valid second one.
    const a1Void = arm("A1");
    a1Void.validity = {
      ...a1Void.validity,
      valid: false,
      remoteRoutes: ["openai-codex/other-model"]
    };
    expect(() =>
      requireSameWriterRoute({
        A1: [a1Void, arm("A1", { attempt: 2 })],
        A2: [arm("A2")]
      })
    ).not.toThrow();
    // A valid arm on another route still refuses.
    const wrong = arm("A2");
    wrong.validity = { ...wrong.validity, remoteRoutes: ["openai-codex/another-model"] };
    expect(() => requireSameWriterRoute({ A1: [arm("A1")], A2: [wrong] })).toThrow(
      /must share one writer route and model/
    );
    // A1's second (valid) attempt is checked against the registered provider.
    const bad = arm("A1", { attempt: 2 });
    bad.validity = { ...bad.validity, remoteRoutes: ["somebody-else/m"] };
    expect(() => requireSameWriterRoute({ A1: [a1Void, bad] })).toThrow(
      /not the registered openai-codex/
    );
  });
});

describe("a fault of the reference or the control does not fail the lever (D53 R2)", () => {
  const deadline = {
    extraCalls: [
      {
        id: "d",
        status: "succeeded",
        deadlineOutcome: "aborted",
        error: "errors.ai.deadlineExceeded"
      }
    ] as never
  };

  it.each<[string, Build, Build, Build, RegExp]>([
    [
      "a failed graph stage in A2 only",
      {},
      { failedGraphStages: 1 },
      {},
      /failed graph stages in A2 1/
    ],
    [
      "a failed graph stage in A1 only",
      { failedGraphStages: 1 },
      {},
      {},
      /failed graph stages in A1 1/
    ],
    ["a remote deadline failure in A2 only", {}, deadline, {}, /deadline failures .* in A2 1/],
    ["a remote deadline failure in A1 only", deadline, {}, {}, /deadline failures .* in A1 1/]
  ])(
    "%s: the comparison is inconclusive, with the arm named, and the reserves run",
    (_name, a1, a2, b1, reason) => {
      const decision = decideAb(
        evidence({ A1: [arm("A1", a1)], A2: [arm("A2", a2)], B1: [arm("B1", lever(b1))] }, [
          round("B1", "A2")
        ])
      );
      const comparison = decision.comparisons[0]!;
      expect(comparison.outcome).toBe("inconclusive");
      expect(comparison.e3.reasons.join(" ")).toMatch(reason);
      expect(comparison.e3.reasons.join(" ")).toMatch(
        /reference or control arm is faulty, not the lever/
      );
      expect(decision.status).toBe("pending");
      expect(decision.needs.map((need) => (need.kind === "panel" ? need.kind : need.arm))).toEqual([
        "B2",
        "A3"
      ]);
      expect(decision.e2).toBeNull();
    }
  );

  it("a faulty control decides nothing else: its broken entity total cannot fail the lever, and L2a is not judged against it (round 2, item 3)", () => {
    // A2 has a failed graph stage and so fewer entities: B1/A2 would read over 1.25 and fail on the entity guard.
    const broken = arm("A2", { failedGraphStages: 1, kept: 3 });
    const decision = decideAb(
      evidence({ A1: [arm("A1")], A2: [broken], B1: [arm("B1", lever())] }, [round("B1", "A2")])
    );
    const comparison = decision.comparisons[0]!;
    expect(comparison.entities.holds).toBe(false);
    expect(comparison.outcome).toBe("inconclusive");
    expect(comparison.e3.state).toBe("inconclusive");
    const text = comparison.e3.reasons.join(" | ");
    expect(text).toMatch(/failed graph stages in A2 1/);
    expect(text).toMatch(
      /listed as information, not decisive because of that fault: entities per source/
    );
    expect(decision.verdict).toBe("inconclusive");
    // Not "fail", so the ladder never reaches L2a against that A2.
    expect(decision.needs.map((need) => (need.kind === "panel" ? need.kind : need.arm))).toEqual([
      "B2",
      "A3"
    ]);
    expect(decision.comparisons.some((item) => item.label.startsWith("L2a"))).toBe(false);
  });

  it("a lever with its own fault is still guilty when the control is faulty too", () => {
    const decision = decideAb(
      evidence(
        {
          A1: [arm("A1")],
          A2: [arm("A2", { failedGraphStages: 1 })],
          B1: [arm("B1", lever({ failedGraphStages: 1 }))]
        },
        [round("B1", "A2")]
      )
    );
    expect(decision.comparisons[0]!.outcome).toBe("fail");
  });

  it("still fails a lever whose own graph stage or deadline fails, and names it", () => {
    for (const build of [{ failedGraphStages: 1 }, deadline] as Build[]) {
      const decision = decideAb(
        evidence({ ...clean, B1: [arm("B1", lever(build))] }, [round("B1", "A2")])
      );
      expect(decision.comparisons[0]!.outcome).toBe("fail");
      expect(decision.comparisons[0]!.e3.reasons.join(" ")).toMatch(/in B1/);
    }
  });

  it("does not let the control's fault decide the ladder: after the reserves a clean pooled reading can pass", () => {
    const decision = decideAb(
      evidence(
        {
          A1: [arm("A1")],
          A2: [arm("A2", { failedGraphStages: 1 })],
          A3: [arm("A3")],
          B1: [arm("B1", lever())],
          B2: [arm("B2", lever())]
        },
        [round("B1", "A2"), round("B2", "A3")]
      )
    );
    // A2 stays faulty in the pooled reading too: the whole comparison is inconclusive and resolves, never to L2a.
    expect(decision.comparisons.at(-1)!.outcome).toBe("inconclusive");
    expect(decision.needs).toEqual([]);
    expect(decision.e2?.status).not.toBe("met");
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
    // A2 recall 120/140 = 0.857: the floor holds, B1 equals it, and a 4-of-40 panel is inconclusive.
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

describe("L1 alone is read through the Transinformacao check (review M2)", () => {
  it("records the larger of the fit and the direct count when the check fails, not the bare fit", () => {
    const outlier = {
      extraCalls: Array.from({ length: 8 }, (_, index) => ({
        id: `t-${index}`,
        sources: ["transinformacao-esquecimento-destruicao-2025"]
      })) as never
    };
    const decision = decideAb(
      evidence(
        {
          A1: [arm("A1")],
          A2: [arm("A2", outlier)],
          A3: [arm("A3", outlier)],
          B1: [arm("B1", lever({ dropTotal: 6 }))],
          B2: [arm("B2", lever({ dropTotal: 6 }))]
        },
        [round("B1", "A2", 0), round("B2", "A3", 0)]
      )
    );
    expect(decision.e2).toMatchObject({ step: "L1-alone", status: "not_met_rebased" });
    const l1 = decision.l1Alone!;
    expect(l1.check.within).toBe(false);
    expect(decision.e2!.r30).toBeCloseTo(l1.e2Reading.value);
    expect(decision.e2!.r30).toBeGreaterThan(l1.r30);
    expect(decision.e2!.basis).toMatch(/the larger of the fit and the direct count/);
    expect(decision.log.join(" ")).toMatch(/L1 alone: fit .*OUTSIDE/);
  });
});

describe("the premise that summaries do not depend on the window (review S8)", () => {
  it("is not violated by a retried summary request: only succeeded, non-repair requests are compared", () => {
    const retried = {
      extraCalls: [
        {
          id: "s-fail",
          operation: "summary",
          taskType: "summarization",
          status: "failed",
          error: "summary output rejected"
        }
      ] as never
    };
    const decision = decideAb(
      evidence(
        {
          A1: [arm("A1")],
          A2: [arm("A2")],
          A3: [arm("A3")],
          B1: [arm("B1", lever({ dropTotal: 6 }))],
          B2: [arm("B2", lever({ dropTotal: 6, ...retried }))]
        },
        [round("B1", "A2", 0), round("B2", "A3", 0)]
      )
    );
    expect(decision.summaryIndependence).toMatchObject({ checked: true, independent: true });
    expect(decision.e2?.step).toBe("L1-alone");
  });
});

describe("each arm proves its window: lever arms windowed at their size, controls not (review S6)", () => {
  it("accepts a lever arm with receipts at its registered size and a control with none", () => {
    for (const name of ["A1", "A2", "A3"] as const)
      expect(() => metricsOf(arm(name))).not.toThrow();
    expect(() => metricsOf(arm("B1", lever()))).not.toThrow();
    expect(() => metricsOf(arm("B2", lever()))).not.toThrow();
    expect(() => metricsOf(arm("L2a", lever()))).not.toThrow();
  });

  it("refuses a lever arm that shows no windowed extraction: the build may not know MEMORA_GRAPH_WINDOW", () => {
    expect(() => metricsOf(arm("B1", lever({ noWindowReceipts: true })))).toThrow(
      /B1 should have run windowed \(MEMORA_GRAPH_WINDOW=10500\).*0 window receipts.*the build may not know the knob/
    );
    expect(() => metricsOf(arm("B1", lever({ windowAnswers: 0 })))).toThrow(/0 window answers/);
  });

  it("refuses receipts that name another prompt version than T183's", () => {
    expect(() =>
      metricsOf(
        arm(
          "B1",
          lever({
            noWindowReceipts: true,
            windowReceipts: [
              { path: "x", maxInputCharacters: 10500, promptVersion: "knowledge-graph-window-v0" }
            ]
          })
        )
      )
    ).toThrow(/prompt version knowledge-graph-window-v0, not knowledge-graph-window-v1/);
  });

  it("refuses L2a at another size than 7000 and B1 at another size than 10500", () => {
    expect(() => metricsOf(arm("L2a", lever({ windowSize: 10500 })))).toThrow(
      /L2a ran windows of 10500 characters, not the registered 7000/
    );
    expect(() => metricsOf(arm("B1", lever({ windowSize: 7000 })))).toThrow(
      /B1 ran windows of 7000 characters, not the registered 10500/
    );
  });

  it("reads the coverage from the receipts: summed windows equal the window answers, every receipt carries a block", () => {
    // The fixture's receipts carry a coverage block each and sum to the first graph answers: valid, with no
    // monitoring operation anywhere (the export has no field for one).
    const valid = arm("B1", lever());
    expect(valid.facts.export.windowCoverage.receiptsWithoutCoverage).toBe(0);
    expect(valid.facts.export.windowCoverage.operations).toBe(
      valid.facts.export.windowReceipts.length
    );
    expect(() => metricsOf(valid)).not.toThrow();
  });

  it("voids a lever arm with a window receipt that carries no coverage block", () => {
    expect(() => metricsOf(arm("B1", lever({ receiptsWithoutCoverage: 1 })))).toThrow(
      /B1 has 1 of 28 window receipts without a coverage block/
    );
  });

  it("voids a lever arm whose receipts sum to no windows, saying how an old export is repaired", () => {
    expect(() => metricsOf(arm("B1", lever({ coverageWindows: 0 })))).toThrow(
      /sum to 0 windows in their coverage blocks.*export the arm again with --replace/
    );
  });

  it("voids a lever arm whose summed windows are not its window answers", () => {
    const answers = arm("B1", lever()).share.windowAnswers;
    expect(() => metricsOf(arm("B1", lever({ coverageWindows: answers + 1 })))).toThrow(
      new RegExp(`sum to ${answers + 1} windows but its cassette holds ${answers} window answers`)
    );
    expect(() => metricsOf(arm("B1", lever({ windowAnswers: answers + 3 })))).toThrow(
      new RegExp(`sum to ${answers} windows but its cassette holds ${answers + 3} window answers`)
    );
  });

  it("still reads an export filed by the earlier tool: a window-off arm with no receipts and no coverage is valid", () => {
    for (const name of ["A1", "A2"] as const) {
      const filed = armFactsFixture(name).export;
      // The earlier tool's file: no per-receipt field, no tool commit, coverage counted from monitoring (none).
      const old = JSON.parse(JSON.stringify(filed)) as { windowCoverage: Record<string, unknown> };
      delete old.windowCoverage.receiptsWithoutCoverage;
      expect(old.windowCoverage).toMatchObject({ operations: 0, windows: 0 });
      const parsed = parseArmExport(old);
      expect(parsed.windowCoverage.receiptsWithoutCoverage).toBe(0);
      const attempt = { ...arm(name), facts: { ...arm(name).facts, export: parsed } };
      expect(() => proveWindow(attempt)).not.toThrow();
      expect(() => metricsOf(attempt)).not.toThrow();
    }
  });

  it("refuses a control that shows windowed extraction, by receipts or by window answers", () => {
    expect(() =>
      metricsOf(
        arm("A2", {
          windowReceipts: [{ path: "x", maxInputCharacters: 10500, promptVersion: "v" }]
        })
      )
    ).toThrow(/A2 is a control \(MEMORA_GRAPH_WINDOW=off\) but shows windowed extraction/);
    expect(() => metricsOf(arm("A3", { windowAnswers: 4 }))).toThrow(/4 window answers/);
  });
});

describe("the writer's route and the unresolved rows are checked, not assumed (review S6, S7)", () => {
  it("refuses an arm on another provider or another model than A1's, and a spend off the registered route", () => {
    const off = (provider: string, modelId: string) => ({
      extraCalls: [{ id: "x", provider, modelId }] as never
    });
    const run = (b1: Build) =>
      decideAb(evidence({ ...clean, B1: [arm("B1", lever(b1))] }, [round("B1", "A2")]));
    expect(() => run(off("openai-codex", "gpt-other"))).toThrow(
      /ran on .* A1 on openai-codex\/gpt-test/
    );
    expect(() => run(off("another-provider", "gpt-test"))).toThrow(
      /not the registered openai-codex sign-in route/
    );
    expect(() => run({})).not.toThrow();
  });

  it("refuses an arm whose generative rows resolve to no source: its R30 is unreadable", () => {
    const stray = {
      extraCalls: Array.from({ length: 3 }, (_, index) => ({
        id: `n-${index}`,
        sources: [],
        jobSourceItemId: null
      })) as never
    };
    expect(() => metricsOf(arm("B1", lever(stray)))).toThrow(
      /3 generative calls resolve to no source \(3 no_sources_and_no_job\)/
    );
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

describe("mention-match-v1 rule 1: a relation endpoint is not a mention (review M1)", () => {
  it("leaves the mention set, the entity count and recall untouched by a relation endpoint with no mention in its source", () => {
    const plain = armFactsFixture("A1").export;
    const withRelation = armFactsFixture("A1").export;
    // An entity mentioned only in another source, and a relation filed under a source that never mentions it.
    withRelation.entities.push({
      id: "outsider",
      type: "concept",
      canonicalName: "an outsider",
      normalizedName: null,
      aliases: []
    });
    withRelation.mentions.push({ path: "wikipedia-en-forgetting-curve", entityId: "outsider" });
    plain.entities.push({ ...withRelation.entities.at(-1)! });
    plain.mentions.push({ path: "wikipedia-en-forgetting-curve", entityId: "outsider" });
    const subject = withRelation.entities.find((item) =>
      item.id.endsWith(":machado-a-cartomante:0")
    )!;
    withRelation.entityRelations.push({
      path: "machado-a-cartomante",
      subjectEntityId: subject.id,
      predicate: "mentions",
      objectEntityId: "outsider"
    });
    const before = entitiesByPath(plain).get("machado-a-cartomante")!;
    const after = entitiesByPath(withRelation).get("machado-a-cartomante")!;
    expect(after.entities.map((item) => item.id)).toEqual(before.entities.map((item) => item.id));
    expect(after.entities).toHaveLength(5);
    expect(after.relations).toHaveLength(1);
    const paths = [...entitiesByPath(plain).keys()];
    expect(entityCount(entitiesByPath(withRelation), paths).total).toBe(
      entityCount(entitiesByPath(plain), paths).total
    );
    const candidate = armFactsFixture("B1").export;
    expect(
      scoreAgainstReference(entitiesByPath(withRelation), entitiesByPath(candidate), paths).mentions
    ).toEqual(
      scoreAgainstReference(entitiesByPath(plain), entitiesByPath(candidate), paths).mentions
    );
  });

  it("still matches a relation whose endpoints are mentioned, and resolves an endpoint through the whole database", () => {
    const build = (arm: "A1" | "B1") => {
      const exported = armFactsFixture(arm).export;
      const ids = exported.entities
        .filter((item) => item.id.includes(":machado-a-cartomante:"))
        .map((item) => item.id);
      // One endpoint is a mention of the source; the other is mentioned only in another source.
      const other = exported.entities.find((item) =>
        item.id.includes(":turing-way-fair-principles:0")
      )!;
      exported.entityRelations.push({
        path: "machado-a-cartomante",
        subjectEntityId: ids[0]!,
        predicate: "relates_to",
        objectEntityId: other.id
      });
      return exported;
    };
    const paths = ["machado-a-cartomante"];
    const score = scoreAgainstReference(
      entitiesByPath(build("A1")),
      entitiesByPath(build("B1")),
      paths
    );
    expect(score.relations).toMatchObject({ reference: 1, candidate: 1, matched: 1, recall: 1 });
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
