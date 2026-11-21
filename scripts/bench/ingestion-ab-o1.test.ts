import { describe, expect, it } from "vitest";

import { R30InputError } from "../golden/r30.ts";
import { summaryBudget } from "../../apps/desktop/src/main/services/summary-batching.ts";
import { armExportFixture, summaryFixture, type ArmShape } from "./ingestion-ab-fixtures.ts";
import {
  buildO1Report,
  defaultSummaryBudgetCharacters,
  checkReferenceSummary,
  floorEstimate,
  floorIneligibility,
  floorThresholdFor,
  forecastR30,
  pickFloorPair,
  renderO1Markdown,
  windowsOf,
  type FloorCandidate
} from "./ingestion-ab-o1.ts";
import { ArmInputError } from "./ingestion-ab-validity.ts";

describe("windows at chunk boundaries", () => {
  it("fills a window up to its limit and starts the next at a chunk boundary", () => {
    expect(windowsOf([2000, 2000, 2000, 2000, 2000], 10_500)).toBe(1);
    expect(windowsOf([2000, 2000, 2000, 2000, 2000, 2000], 10_500)).toBe(2);
    // Exactly at the limit still fits; one character over starts a new window.
    expect(windowsOf([5000, 5500], 10_500)).toBe(1);
    expect(windowsOf([5000, 5501], 10_500)).toBe(2);
  });

  it("gives a chunk larger than the window a window of its own, and an empty source none", () => {
    expect(windowsOf([12_000], 10_500)).toBe(1);
    expect(windowsOf([100, 12_000, 100], 10_500)).toBe(3);
    expect(windowsOf([], 10_500)).toBe(0);
    expect(() => windowsOf([1], 0)).toThrow(R30InputError);
  });
});

/** A recording of golden-small: 2,000-character chunks, so today's 3,500 batch is one call per chunk. */
const recording = (shape: ArmShape = {}) => armExportFixture("A1", shape);

describe("the R30 forecast of L1 + L2b", () => {
  it("replaces the summaries by one call and the graph calls by windows of 10,500 characters", () => {
    const forecast = forecastR30(recording(), { summaryBudgetCharacters: null });
    // Per chapter: one note call kept, one summary, ceil(chunks / 5) windows (5 x 2,000 = 10,000): about 8 at 30.
    expect(forecast.r30).toBeGreaterThan(7.5);
    expect(forecast.r30).toBeLessThan(9.5);
    expect(forecast.identityRegroup).toEqual({ threshold: 14.5, needed: false });
    const row = forecast.perSource.find((item) => item.chunks === 10)!;
    expect(row).toMatchObject({ windows: 2, summaryCalls: 1, repairCalls: 0 });
    expect(row.forecast).toBe(1 + 1 + 2);
    expect(row.recorded).toBe(10 + 2 + 1);
  });

  it("takes the writer's summary budget from the product's own function by default, so the forecast is not optimistic (N7)", () => {
    expect(defaultSummaryBudgetCharacters).toBe(summaryBudget(null).bytes);
    const byDefault = forecastR30(recording());
    const unbounded = forecastR30(recording(), { summaryBudgetCharacters: null });
    // A 30-chunk chapter of 2,000-character chunks (60,000) exceeds the budget: map and reduce, not one call.
    expect(byDefault.r30).toBeGreaterThan(unbounded.r30);
    expect(byDefault.assumptions.join(" ")).toContain("the product's summaryBudget fallback");
    // The flag stays an override.
    const given = forecastR30(recording(), { summaryBudgetCharacters: 1_000_000 });
    expect(given.r30).toBeCloseTo(unbounded.r30);
    expect(given.assumptions.join(" ")).toContain("(given)");
  });

  it("checks its own model against the recorded calls: today's batch gives the recorded graph calls", () => {
    const { modelCheck } = forecastR30(recording());
    expect(modelCheck).toMatchObject({
      todayCharacters: 3500,
      modelledFirstCalls: 197,
      recordedFirstCalls: 197,
      recordedRepairRate: 0
    });
  });

  it("calls for T184 when the forecast stays above 14.5", () => {
    // Windows no larger than today's batch change nothing in the graph calls: only the summaries shrink.
    const forecast = forecastR30(recording(), { windowCharacters: 3500 });
    expect(forecast.r30).toBeGreaterThan(14.5);
    expect(forecast.identityRegroup.needed).toBe(true);
  });

  it("puts the recorded repair rate on each window, and a writer budget into the summary calls", () => {
    const repaired = forecastR30(recording({ repairRows: 1 }));
    expect(repaired.modelCheck.recordedRepairRate).toBeCloseTo(28 / 197);
    const row = repaired.perSource.find((item) => item.chunks === 10)!;
    expect(row.repairCalls).toBeCloseTo((28 / 197) * 2);
    expect(repaired.r30).toBeGreaterThan(forecastR30(recording()).r30);
    // A chapter of 10 chunks is 20,000 characters: a 12,000-character budget makes it a map of two and a reduce.
    const budgeted = forecastR30(recording(), { summaryBudgetCharacters: 12_000 });
    expect(budgeted.perSource.find((item) => item.chunks === 10)!.summaryCalls).toBe(3);
    expect(budgeted.assumptions.join(" ")).toMatch(/within 12000 characters/);
  });

  it("refuses an export with no chunk sizes: the forecast would be a guess", () => {
    const exported = recording();
    const stripped = {
      ...exported,
      tree: exported.tree.map(({ chunkChars: _chunkChars, ...node }) => {
        void _chunkChars;
        return node;
      })
    };
    expect(() => forecastR30(stripped)).toThrow(/carries no chunk sizes/);
  });
});

describe("the floor pre-estimate", () => {
  const candidate = (id: string, shape: ArmShape = {}): FloorCandidate => ({
    id,
    summary: summaryFixture("A1", shape),
    export: armExportFixture("A1", shape)
  });

  it("is eligible when golden-small, live, unpinned and of one graph prompt fingerprint", () => {
    expect(floorIneligibility(candidate("ok"))).toEqual([]);
    expect(floorIneligibility(candidate("pinned", { pin: "extraction" }))).toEqual([
      "pinned (extraction)"
    ]);
    const replayOnly = candidate("replay");
    replayOnly.summary.cassette.mode = "replay";
    expect(floorIneligibility(replayOnly)).toEqual(["not a live recording (no recorded call)"]);
    const other = candidate("other");
    (other.summary as { manifest?: unknown }).manifest = { name: "x7-ref" };
    expect(floorIneligibility(other)[0]).toMatch(/not golden-small/);
    const two = candidate("two");
    two.export.graphPromptFingerprints = ["a", "b"];
    expect(floorIneligibility(two)).toEqual(["2 graph prompt fingerprints"]);
    const unrecorded = candidate("nopin");
    delete (unrecorded.summary as { pin?: string }).pin;
    expect(floorIneligibility(unrecorded)).toEqual(["its pin is not recorded"]);
  });

  it("picks the two most recent recordings of one fingerprint, the later against the earlier", () => {
    const pair = pickFloorPair([
      candidate("old", { startOffsetMs: 0 }),
      candidate("mid", { startOffsetMs: 1000 }),
      candidate("new", { startOffsetMs: 2000 }),
      candidate("other-print", { startOffsetMs: 3000, fingerprint: "another" })
    ]);
    expect(pair.kind).toBe("pair");
    if (pair.kind === "pair") {
      expect(pair.later.id).toBe("new");
      expect(pair.earlier.id).toBe("mid");
      expect(pair.fingerprint).toBe("graph-fingerprint-1");
    }
  });

  it("reports none, with the reasons, when no two eligible recordings share a fingerprint", () => {
    const none = pickFloorPair([
      candidate("a", { fingerprint: "one" }),
      candidate("b", { fingerprint: "two" }),
      candidate("pinned", { pin: "extraction" })
    ]);
    expect(none).toMatchObject({
      kind: "none",
      reason: "no two eligible recordings share a graph prompt fingerprint"
    });
    if (none.kind === "none")
      expect(none.rejected).toEqual([{ id: "pinned", reasons: ["pinned (extraction)"] }]);
    expect(pickFloorPair([])).toMatchObject({
      kind: "none",
      reason: "0 eligible recordings: a pair needs two"
    });
  });

  it("is rec(later|earlier) by the arms' rule, and the threshold follows the registration", () => {
    const pair = pickFloorPair([
      candidate("first", { startOffsetMs: 0 }),
      // The later recording keeps 130 of the earlier one's 140 mentions: rec 0.9286.
      candidate("second", { startOffsetMs: 1000, dropTotal: 10 })
    ]);
    const estimate = floorEstimate(pair);
    expect(estimate.pair).toMatchObject({ earlier: "first", later: "second" });
    expect(estimate.preEstimate).toBeCloseTo(130 / 140);
    expect(estimate.precision).toBe(1);
    // The reverse direction has the earlier's extra mentions as misses: rec 1.0.
    expect(estimate.reverseRecall).toBe(1);
    expect(estimate.threshold).toBe(0.85);
    expect(estimate.note).toMatch(/stays 0.85/);
  });

  it("lowers the threshold to the pre-estimate - 0.05 when the pre-estimate is below 0.85", () => {
    const pair = pickFloorPair([
      candidate("first", { startOffsetMs: 0 }),
      candidate("second", { startOffsetMs: 1000, dropTotal: 28 })
    ]);
    const estimate = floorEstimate(pair);
    expect(estimate.preEstimate).toBeCloseTo(112 / 140);
    expect(estimate.threshold).toBeCloseTo(0.8 - 0.05);
    expect(floorThresholdFor(0.84)).toBeCloseTo(0.79);
    expect(floorThresholdFor(0.85)).toBe(0.85);
    expect(floorThresholdFor(0.95)).toBe(0.85);
    expect(floorThresholdFor(null)).toBe(0.85);
  });

  it("keeps 0.85 for none and reports the cassette-only figure without using it", () => {
    const none = floorEstimate(pickFloorPair([]));
    expect(none).toMatchObject({ pair: null, preEstimate: null, threshold: 0.85 });
    expect(none.note).toMatch(/^none:/);
    const pair = pickFloorPair([
      candidate("first", { startOffsetMs: 0 }),
      candidate("second", { startOffsetMs: 1000, dropTotal: 10 })
    ]);
    const estimate = floorEstimate(pair, {
      earlier: [
        { name: "A", type: "x" },
        { name: "B", type: "x" }
      ],
      later: [{ name: "a", type: "x" }]
    });
    expect(estimate.cassetteOnly).toEqual({ recall: 0.5, reference: 2, candidate: 1 });
    // The figure moved nothing: the threshold is the arms' rule's.
    expect(estimate.threshold).toBe(0.85);
  });

  it("refuses two recordings that are not of one library", () => {
    const first = candidate("first", { startOffsetMs: 0 });
    const second = candidate("second", { startOffsetMs: 1000 });
    second.export.tree = second.export.tree.slice(0, -1);
    expect(() =>
      floorEstimate({ kind: "pair", earlier: first, later: second, fingerprint: "f" })
    ).toThrow(ArmInputError);
  });
});

const recorded = {
  id: "ref-summary.json",
  startedAt: "2026-11-16T06:54:41.531Z",
  manifest: "golden-small",
  pin: "extraction"
};

describe("the reference summary of the dry run (review S4)", () => {
  it("is accepted only for golden-small recorded with pinned extraction, and named in the report", () => {
    expect(
      checkReferenceSummary({ manifest: { name: "golden-small" }, pin: "extraction" })
    ).toEqual({
      manifest: "golden-small",
      pin: "extraction"
    });
    expect(() =>
      checkReferenceSummary({ manifest: { name: "golden-large" }, pin: "extraction" })
    ).toThrow(/manifest golden-large, not golden-small/);
    expect(() => checkReferenceSummary({ manifest: { name: "golden-small" }, pin: "off" })).toThrow(
      /pin off, not extraction/
    );
    expect(() => checkReferenceSummary({ manifest: { name: "golden-small" } })).toThrow(/pin none/);
    expect(() => checkReferenceSummary({})).toThrow(/manifest none/);
    const report = buildO1Report({
      referenceId: "ref",
      referenceSummary: recorded,
      reference: armExportFixture("A1"),
      floor: floorEstimate(pickFloorPair([]))
    });
    expect(report.dryRun.named).toBe(
      "no-lever R30 of a recorded golden-small run (pin extraction; ref-summary.json, started 2026-11-16T06:54:41.531Z), not an arm"
    );
    expect(report.reference.summary).toEqual(recorded);
  });
});

describe("the O1 report", () => {
  it("holds the dry run, the forecast and the floor, and the lines to record", () => {
    const reference = armExportFixture("A1");
    const floor = floorEstimate(pickFloorPair([]));
    const report = buildO1Report({
      referenceId: "golden-small run (fixture)",
      referenceSummary: recorded,
      reference,
      floor,
      now: () => new Date("2026-11-22T10:00:00.000Z")
    });
    expect(report).toMatchObject({
      format: "memora-ab-o1",
      version: 1,
      createdAt: "2026-11-22T10:00:00.000Z",
      reference: { chunks: 197, items: 30, sources: 28 }
    });
    // The no-lever R30 of the recording: 33 (a = 3, b = 1: graph per chunk, two summaries and a note call).
    expect(report.dryRun.r30).toBeCloseTo(33);
    expect(report.dryRun.named).toMatch(/no-lever R30 of a recorded golden-small run/);
    expect(report.toRecord.t184).toMatch(/T184 is skipped/);
    expect(report.toRecord.floor).toBe(
      "floor pre-estimate: none (none: 0 eligible recordings: a pair needs two; the threshold stays 0.85); floor threshold in force 0.85"
    );
    const markdown = renderO1Markdown(report);
    expect(markdown).toContain("## R30 forecast of L1 + L2b");
    expect(markdown).toContain("pair: **none**");
    expect(markdown).toContain("threshold in force: **0.8500**");
  });

  it("names the pair when there is one", () => {
    const pair = pickFloorPair([
      {
        id: "r1",
        summary: summaryFixture("A1", { startOffsetMs: 0 }),
        export: armExportFixture("A1")
      },
      {
        id: "r2",
        summary: summaryFixture("A1", { startOffsetMs: 1000 }),
        export: armExportFixture("A1", { dropTotal: 10 })
      }
    ]);
    const report = buildO1Report({
      referenceId: "ref",
      referenceSummary: recorded,
      reference: armExportFixture("A1"),
      floor: floorEstimate(pair)
    });
    expect(report.toRecord.floor).toMatch(/floor pre-estimate: 0\.9286 between r1 and r2/);
    expect(report.toRecord.floor).toMatch(/floor threshold in force 0\.8500/);
  });
});
