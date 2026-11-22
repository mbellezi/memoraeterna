// The 3D map spike's thresholds (F6 T249, D49), transcribed from the frozen record
// `docs/spikes/map3d-f6.md` (§3 stage 1 criteria, §5 instruments, §7 verdict rule; stage 2's §6 is
// T250's and lives in its own criterion). Registered in the commit that adds this file, after the gate
// commit and before any run of an instrument. A change after the first run is a re-registration; the
// record allows one per stage and only of the layout's free parameters (layout/config.ts): no
// threshold, statistic or dataset here ever changes. `criterion.test.ts` pins every value.
//
// Units: displacement and boundary lengths are shares of D, the longer side of the earlier layout's
// axis-aligned bounding box; local displacement is a share of the topic's equivalent radius
// √(area / π) after the delta; times are seconds or milliseconds as named.

export const map3dCriterion = Object.freeze({
  decision: "D49",
  card: "T249",
  registeredOn: "2026-11-20",
  /** SHA-256 of the frozen record as committed (the gate commit). */
  recordSha256: "fbf6e7c5416c4ffc58c46e8e8a1abb42a7ecbf6c7475e0f837cba43208c8b1de",
  layoutVersion: "map3d-atlas/v1",
  /** mulberry32 seeds; where a criterion runs on several seeds, the worst seed is judged. */
  seeds: Object.freeze([1, 2, 3] as const),

  definitions: Object.freeze({
    /** Two same-depth topics are neighbours when their polygons share at least this × D of boundary. */
    neighbourMinSharedBoundary: 0.001,
    /** Vertices are coincident within this × D. */
    vertexTolerance: 1e-9,
    /** The mockup's map width at 1440 (px per D at the initial fit), for the px-based reports. */
    initialFitPxAt1440: 1065
  }),

  /** (a1) Notes grow by 5 % (a check of the construction, not evidence). */
  a1: Object.freeze({
    removedShare: 0.05,
    medianDisplacement: 0.005,
    p95Displacement: 0.02,
    disparity: 0.01,
    levelOneNeighbourChanges: 0,
    topicNeighbourChangeShare: 0.02,
    reinsertedInsideShare: 1,
    localDisplacementMedian: 0.25,
    localDisplacementP95: 0.6,
    rhoMedian: 0.9,
    rhoP5: 0.6,
    /** Fewer judged topics than this: the local statistics are reported, not judged. */
    localMinTopics: 10
  }),

  /** (a2) New leaf topics arrive with their own notes, 5 % of the topics (leaves at depth >= 2). */
  a2: Object.freeze({
    removedShare: 0.05,
    minDepth: 2,
    medianDisplacement: 0.01,
    p95Displacement: 0.03,
    disparity: 0.02,
    levelOneNeighbourChanges: 0,
    topicNeighbourChangeShare: 0.1,
    newTopicsNestedShare: 1,
    localDisplacementMedian: 0.25,
    localDisplacementP95: 0.6,
    rhoMedian: 0.9,
    rhoP5: 0.6
  }),

  /** (a4) A growth trajectory with the tree's operations (judged on ENV-C). */
  a4: Object.freeze({
    startShare: 0.1,
    batchGrowth: 0.1,
    medianDisplacement: 0.01,
    p95Displacement: 0.03,
    topicNeighbourChangeShare: 0.1,
    /** Judged only on batches whose events hold no operation at depth <= 2; reported otherwise. */
    levelOneNeighbourChanges: 0,
    levelOneJudgedMaxOperationDepth: 2,
    localDisplacementMedian: 0.25,
    localDisplacementP95: 0.6,
    rhoMedian: 0.9,
    rhoP5: 0.6,
    polygonsNestedShare: 1,
    /** End state: p95 over topics with at least `areaDriftMinNotes` subtree notes. */
    areaDriftP95: 0.25,
    areaDriftMinNotes: 10,
    /** End state: p5 nearest-note distance >= this × the full layout's of the same notes. */
    noteSpacingRatio: 0.5,
    /** The registered operation mix (route S): batch number → operation. */
    operations: Object.freeze({
      sourceSplit: Object.freeze({ batch: 6, notes: 200, splitAbove: 45, notesPerChild: 15 }),
      merge: Object.freeze({ batch: 10 }),
      areaChange: Object.freeze({ batch: 14 }),
      dissolve: Object.freeze({ batch: 18, depth: 3, minChildren: 2, maxChildren: 6 }),
      pushDown: Object.freeze({ batch: 20, minChildren: 8, take: 3 })
    })
  }),

  /** (b) Global determinism. */
  b: Object.freeze({
    /** (b2) Shuffled input rows: maximum absolute coordinate difference, × D. */
    shuffledMaxDifference: 1e-9,
    shuffles: 3,
    /** (b4) The lens's worker against the Node instrument, × D (measured at M2). */
    rendererMaxDifference: 1e-9
  }),

  /** (c) Local quality (judged on ENV-C's full layout, (a2)'s L100 and (a4)'s end state). */
  c: Object.freeze({
    neighbours: 10,
    levelOneContiguity: 0.958,
    islandsPerArea: 1,
    polygonsNestedShare: 1,
    topicIslandMinNotes: 10,
    topicSingleIslandShare: 0.95,
    thinnessMaxDepth: 2,
    thinnessMin: 0.45,
    thinnessShare: 0.9,
    /** Reported only. */
    siblingAgreementMinDirect: 20,
    siblingAgreementNeighbours: 5,
    legibleTerritoryPx: 24
  }),

  /** (d) Cost on this Mac, under the load rule. */
  d: Object.freeze({
    repeats: 3,
    sample3k: 3000,
    layout3kSeconds: 1,
    layout30kSeconds: 10,
    noteInsertions: 200,
    noteInsertP95Ms: 16,
    topicInsertions: 50,
    topicInsertP95Ms: 100,
    relief30kSeconds: 1,
    /** Reported: p95 of a leaf split, a 1.5 × re-place, a level-1 local re-layout, a root rebalance. */
    reportedEvents: 30,
    frameP95Ms: 16.7,
    memoryBytes: 100_000_000,
    networkRequests: 0,
    loadRule: Object.freeze({
      sampleSeconds: 10,
      minHidIdleSeconds: 60,
      rerunAfterMinutes: 10,
      maxOtherAgents: 2
    })
  }),

  /** (e) Legibility (measured at M2 and M3 in the worktree). */
  e: Object.freeze({
    widths: Object.freeze([1440, 960] as const),
    tilts: Object.freeze([0, 30, 45, 60] as const),
    overlappingLabels: 0,
    level2CoverageMinBoxPx: Object.freeze({ width: 120, height: 40 }),
    level2CoverageShare: 0.75,
    minGlyphHeightPx: 8,
    visibilityDeltaE2000: 10,
    visibilityShare: 0.8,
    contrastNormal: 4.5,
    contrastLarge: 3,
    largeTextPx: 24,
    largeBoldTextPx: 18.66,
    reducedMotionMaxAnimationMs: 200,
    reducedMotionRecordSeconds: 3
  }),

  /** (f) Design: two critics, each critic's minimum per axis over a group's captures. */
  f: Object.freeze({
    minScore: 8,
    axes: Object.freeze(["intuitive", "beautiful", "professional"] as const),
    flatCaptures: Object.freeze([1, 2, 3, 6, 7, 9, 10, 11] as const),
    reliefCaptures: Object.freeze([4, 5, 8] as const),
    uauCaptures: Object.freeze([4, 5, 8] as const),
    minUau: 8,
    critics: 2
  })
});

export type Map3dCriterion = typeof map3dCriterion;

// ---------------------------------------------------------------------------------------------------
// Judgement. A bar is met, missed, or not measured; a not-measured whole-spike bar counts as missed.

export type BarScope = "whole" | "relief";
/** "cut": a bar the record removed by a named cut of §7.2 (cuts 3 and 5); it leaves the judged set. */
export type BarOutcome = "met" | "missed" | "not-measured" | "reported" | "cut";

export interface BarResult {
  id: string;
  scope: BarScope;
  outcome: BarOutcome;
  value: number | null;
  bar: string;
  note?: string;
}

const finite = (value: number | null | undefined): value is number =>
  typeof value === "number" && Number.isFinite(value);

export function atMost(
  id: string,
  scope: BarScope,
  value: number | null | undefined,
  limit: number,
  note?: string
): BarResult {
  const outcome: BarOutcome = !finite(value) ? "not-measured" : value <= limit ? "met" : "missed";
  return {
    id,
    scope,
    outcome,
    value: finite(value) ? value : null,
    bar: `<= ${limit}`,
    ...(note ? { note } : {})
  };
}

export function atLeast(
  id: string,
  scope: BarScope,
  value: number | null | undefined,
  limit: number,
  note?: string
): BarResult {
  const outcome: BarOutcome = !finite(value) ? "not-measured" : value >= limit ? "met" : "missed";
  return {
    id,
    scope,
    outcome,
    value: finite(value) ? value : null,
    bar: `>= ${limit}`,
    ...(note ? { note } : {})
  };
}

export function exactly(
  id: string,
  scope: BarScope,
  value: number | null | undefined,
  target: number,
  note?: string
): BarResult {
  const outcome: BarOutcome = !finite(value) ? "not-measured" : value === target ? "met" : "missed";
  return {
    id,
    scope,
    outcome,
    value: finite(value) ? value : null,
    bar: `= ${target}`,
    ...(note ? { note } : {})
  };
}

export function reported(id: string, value: number | null | undefined, note?: string): BarResult {
  return {
    id,
    scope: "whole",
    outcome: "reported",
    value: finite(value) ? value : null,
    bar: "reported",
    ...(note ? { note } : {})
  };
}

export type Stage1Verdict = "GO" | "NO-GO FOR 2.5D, FLAT ATLAS FEASIBLE" | "NO-GO";

/** §7.1: GO = every bar met; the middle verdict = every whole bar met and a relief bar missed. */
export function stage1Verdict(bars: readonly BarResult[]): Stage1Verdict {
  const judged = bars.filter((bar) => bar.outcome !== "reported" && bar.outcome !== "cut");
  const wholeOk = judged.filter((b) => b.scope === "whole").every((b) => b.outcome === "met");
  if (!wholeOk) return "NO-GO";
  const reliefOk = judged.filter((b) => b.scope === "relief").every((b) => b.outcome === "met");
  return reliefOk ? "GO" : "NO-GO FOR 2.5D, FLAT ATLAS FEASIBLE";
}

/**
 * §7.2: a milestone passes when every whole-spike bar of its block is met; a missed or unmeasured one
 * is the early stop ((a), (b), (c) or the layout costs at M1). A relief-only bar of the block (the
 * relief's cost at M1) does not stop the stage: it is carried to the stage verdict.
 */
export function milestonePassed(bars: readonly BarResult[]): boolean {
  const whole = bars.filter(
    (bar) => bar.outcome !== "reported" && bar.outcome !== "cut" && bar.scope === "whole"
  );
  return whole.length > 0 && whole.every((bar) => bar.outcome === "met");
}
