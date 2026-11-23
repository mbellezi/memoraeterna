import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import {
  atLeast,
  atMost,
  exactly,
  map3dCriterion,
  milestonePassed,
  reported,
  stage1Verdict
} from "./criterion.js";

// The pin: every threshold of the frozen record, as registered before the first run. A failing line
// here is a re-registration, which the record forbids for thresholds (§7.3).
const pinned = {
  decision: "D49",
  card: "T249",
  registeredOn: "2026-11-20",
  recordSha256: "fbf6e7c5416c4ffc58c46e8e8a1abb42a7ecbf6c7475e0f837cba43208c8b1de",
  layoutVersion: "map3d-atlas/v1",
  seeds: [1, 2, 3],
  definitions: {
    neighbourMinSharedBoundary: 0.001,
    vertexTolerance: 1e-9,
    initialFitPxAt1440: 1065
  },
  a1: {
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
    localMinTopics: 10
  },
  a2: {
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
  },
  a4: {
    startShare: 0.1,
    batchGrowth: 0.1,
    medianDisplacement: 0.01,
    p95Displacement: 0.03,
    topicNeighbourChangeShare: 0.1,
    levelOneNeighbourChanges: 0,
    levelOneJudgedMaxOperationDepth: 2,
    localDisplacementMedian: 0.25,
    localDisplacementP95: 0.6,
    rhoMedian: 0.9,
    rhoP5: 0.6,
    polygonsNestedShare: 1,
    areaDriftP95: 0.25,
    areaDriftMinNotes: 10,
    noteSpacingRatio: 0.5,
    operations: {
      sourceSplit: { batch: 6, notes: 200, splitAbove: 45, notesPerChild: 15 },
      merge: { batch: 10 },
      areaChange: { batch: 14 },
      dissolve: { batch: 18, depth: 3, minChildren: 2, maxChildren: 6 },
      pushDown: { batch: 20, minChildren: 8, take: 3 }
    }
  },
  b: { shuffledMaxDifference: 1e-9, shuffles: 3, rendererMaxDifference: 1e-9 },
  c: {
    neighbours: 10,
    levelOneContiguity: 0.958,
    islandsPerArea: 1,
    polygonsNestedShare: 1,
    topicIslandMinNotes: 10,
    topicSingleIslandShare: 0.95,
    thinnessMaxDepth: 2,
    thinnessMin: 0.45,
    thinnessShare: 0.9,
    siblingAgreementMinDirect: 20,
    siblingAgreementNeighbours: 5,
    legibleTerritoryPx: 24
  },
  d: {
    repeats: 3,
    sample3k: 3000,
    layout3kSeconds: 1,
    layout30kSeconds: 10,
    noteInsertions: 200,
    noteInsertP95Ms: 16,
    topicInsertions: 50,
    topicInsertP95Ms: 100,
    relief30kSeconds: 1,
    reportedEvents: 30,
    frameP95Ms: 16.7,
    memoryBytes: 100_000_000,
    networkRequests: 0,
    loadRule: { sampleSeconds: 10, minHidIdleSeconds: 60, rerunAfterMinutes: 10, maxOtherAgents: 2 }
  },
  e: {
    widths: [1440, 960],
    tilts: [0, 30, 45, 60],
    overlappingLabels: 0,
    level2CoverageMinBoxPx: { width: 120, height: 40 },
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
  },
  f: {
    minScore: 8,
    axes: ["intuitive", "beautiful", "professional"],
    flatCaptures: [1, 2, 3, 6, 7, 9, 10, 11],
    reliefCaptures: [4, 5, 8],
    uauCaptures: [4, 5, 8],
    minUau: 8,
    critics: 2
  }
};

describe("map3dCriterion", () => {
  it("is pinned to the frozen record's thresholds", () => {
    expect(map3dCriterion).toEqual(pinned);
    expect(Object.isFrozen(map3dCriterion)).toBe(true);
    expect(Object.isFrozen(map3dCriterion.a4.operations.sourceSplit)).toBe(true);
  });

  it("names the frozen record by its committed hash", () => {
    const record = readFileSync(resolve(import.meta.dirname, "../../../docs/spikes/map3d-f6.md"));
    const gate = record.toString("utf8");
    // The record may grow a disclosures section before the run and a results section after it; the
    // gate text it starts with never changes.
    const ends = ["\n## Deviations and disclosures", "\n## Results"]
      .map((heading) => gate.indexOf(heading))
      .filter((index) => index >= 0);
    const frozenEnd = ends.length === 0 ? -1 : Math.min(...ends);
    // The added heading follows a blank line: the gate text ends at the line before it.
    const text = frozenEnd < 0 ? gate : gate.slice(0, frozenEnd + 1).replace(/\n\n$/u, "\n");
    expect(createHash("sha256").update(text, "utf8").digest("hex")).toBe(
      map3dCriterion.recordSha256
    );
  });

  it("judges bars at their edges", () => {
    expect(atMost("x", "whole", 0.005, 0.005).outcome).toBe("met");
    expect(atMost("x", "whole", 0.0051, 0.005).outcome).toBe("missed");
    expect(atLeast("x", "whole", 0.958, 0.958).outcome).toBe("met");
    expect(atLeast("x", "whole", Number.NaN, 0.958).outcome).toBe("not-measured");
    expect(exactly("x", "whole", 1, 1).outcome).toBe("met");
    expect(exactly("x", "whole", 2, 1).outcome).toBe("missed");
  });

  it("applies the stage-1 rule and the milestone's early stop", () => {
    const whole = atMost("w", "whole", 1, 2);
    const relief = atMost("r", "relief", 3, 2);
    const unmeasured = atMost("u", "whole", null, 2);
    expect(stage1Verdict([whole, reported("rep", 9)])).toBe("GO");
    expect(stage1Verdict([whole, relief])).toBe("NO-GO FOR 2.5D, FLAT ATLAS FEASIBLE");
    expect(stage1Verdict([whole, unmeasured])).toBe("NO-GO");
    expect(milestonePassed([whole, relief])).toBe(true);
    expect(milestonePassed([whole, unmeasured])).toBe(false);
    expect(milestonePassed([reported("rep", 1)])).toBe(false);
    // A bar taken out by a named cut of §7.2 leaves the judged set.
    const cut = { ...unmeasured, outcome: "cut" as const };
    expect(stage1Verdict([whole, cut])).toBe("GO");
    expect(milestonePassed([whole, cut])).toBe(true);
  });
});
