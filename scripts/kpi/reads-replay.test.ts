import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { evaluationSeeds } from "../topics/datasets.js";
import {
  writeReport,
  type ShapeSummary,
  type WeekRow,
  type WeeklyReport
} from "../topics/report-data.js";

import {
  loadWeeklyReports,
  renameDriftLines,
  replayShapeLines,
  undoReplayLines
} from "./reads-replay.js";
import type { KpiLine } from "./lines.js";

const shape = (overrides: Partial<ShapeSummary> = {}): ShapeSummary => ({
  items: 18_000,
  topics: 1_400,
  leaves: 1_200,
  internalTopics: 200,
  rootChildren: 12,
  depthMean: 3.7,
  depthP95: 5,
  fanOutInTarget: 0.85,
  fanOutInRange: 0.99,
  leafInRange: 0.99,
  singleChildTopics: 0,
  reachability: 1,
  unsortedShare: 0.001,
  hardViolations: 0,
  softViolations: {},
  coherenceLeafWeighted: 0.7,
  coherenceLeafP10: 0.6,
  ...overrides
});

const week = (n: number, naming?: WeekRow["naming"]): WeekRow => ({
  week: n,
  arrivals: 100,
  itemsAtStart: 1000,
  itemsAtEnd: 1100,
  growth: 0.1,
  churn: 0.01,
  changedItems: 10,
  operations: {},
  skippedFrozen: 0,
  skippedBudget: 0,
  ambiguous: 0,
  unadmitted: 0,
  rebuild: null,
  ...(naming ? { naming } : {}),
  topics: 100,
  rootChildren: 12,
  depthMean: 3.7,
  fanOutInTarget: 0.85,
  hardViolations: 0,
  ms: 5
});

interface Fixture {
  seed: number;
  maxChurn?: number;
  final?: Partial<ShapeSummary>;
  engineChecks?: WeeklyReport["engineChecks"];
  weeks?: WeekRow[];
  createdAt?: string;
  dataset?: string;
  arrival?: string;
}

function weekly(fixture: Fixture): WeeklyReport {
  const final = shape(fixture.final);
  return {
    schema: "topics-report/v1",
    createdAt: fixture.createdAt ?? "2026-11-27T01:00:00.000Z",
    dataset: {
      name: fixture.dataset ?? "corpus-notitle",
      rows: 18_000,
      dim: 256,
      model: "m",
      runtime: "r",
      spaceKey: null
    },
    seed: fixture.seed,
    seedRole: "evaluation",
    configHash: "a".repeat(64),
    engine: "t07-t08/gate-baseline",
    kind: "weekly-replay",
    arrival: fixture.arrival ?? "chronological",
    gate: "baseline",
    schedule: { baseRows: 10_000, weeks: 8, weeklyShare: 0.05, daysPerWeek: 7, frozenTopics: 50 },
    base: { shape: shape(), timings: { knnMs: 1, communitiesMs: 1, repairMs: 1, totalMs: 3 } },
    weeks: fixture.weeks ?? [week(1)],
    maxChurn: fixture.maxChurn ?? 0.02,
    medianChurn: 0.01,
    final: { shape: final, truth: null },
    ...(fixture.engineChecks === undefined ? {} : { engineChecks: fixture.engineChecks }),
    checks: [],
    passes: true
  };
}

const step = "replay";
const byId = (lines: readonly KpiLine[]) => new Map(lines.map((line) => [line.id, line]));

describe("the replay reads", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "kpi-replay-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  async function writeAll(
    overrides: (seed: number, index: number) => Partial<Fixture> = () => ({})
  ) {
    for (const [index, seed] of evaluationSeeds.entries())
      await writeReport(dir, weekly({ seed, ...overrides(seed, index) }), "chronological");
  }

  describe("shape, Unsorted, reachability and churn", () => {
    it("takes the median over the six evaluation seeds, as the replay's own aggregate does", async () => {
      // Depths 3.1 .. 3.6, shares 0.81 .. 0.86, churn 1 .. 6 %: the replay's median of six is the
      // upper one (`distribution(...).p50`, index 3 of the sorted six).
      await writeAll((_, index) => ({
        maxChurn: (index + 1) / 100,
        final: {
          depthMean: Number((3.1 + index / 10).toFixed(1)),
          fanOutInTarget: Number((0.81 + index / 100).toFixed(2)),
          unsortedShare: (index + 1) / 1000
        }
      }));
      const lines = byId(replayShapeLines(await loadWeeklyReports({ step, dir }), { step, dir }));
      expect(lines.get("shape.replay.meanDepth")).toMatchObject({
        status: "measured",
        value: 3.4,
        within: true,
        gating: true,
        step: "replay",
        profile: "replay"
      });
      expect(lines.get("shape.replay.fanOutInTarget")).toMatchObject({
        value: 84,
        within: true,
        detail: { lowestSeed: 81 }
      });
      expect(lines.get("unsorted.replay")).toMatchObject({ value: 0.4, within: true });
      expect(lines.get("churn.replay")).toMatchObject({
        value: 4,
        within: false,
        gating: true,
        detail: { medianSeed: evaluationSeeds[3], lowestSeed: 1, highestSeed: 6 }
      });
      expect(lines.get("reachability.replay")).toMatchObject({
        value: 100,
        within: true,
        gating: false
      });
    });

    it("takes the most single-child chains of any seed: every seed must have none", async () => {
      await writeAll((seed) => ({ final: { singleChildTopics: seed === 3 ? 2 : 0 } }));
      const lines = byId(replayShapeLines(await loadWeeklyReports({ step, dir }), { step, dir }));
      expect(lines.get("shape.replay.singleChildChains")).toMatchObject({
        value: 2,
        within: false,
        detail: { seedsWithChains: 1 }
      });
    });

    it("takes the lowest reachability, so one broken seed fails the bar", async () => {
      await writeAll((seed) => ({ final: { reachability: seed === 2 ? 0.9995 : 1 } }));
      const lines = byId(replayShapeLines(await loadWeeklyReports({ step, dir }), { step, dir }));
      expect(lines.get("reachability.replay")).toMatchObject({ value: 99.95, within: false });
    });

    it("is MISSING for every line, naming the seeds, when one seed has no report", async () => {
      for (const seed of evaluationSeeds.filter((entry) => entry !== 4))
        await writeReport(dir, weekly({ seed }), "chronological");
      const lines = replayShapeLines(await loadWeeklyReports({ step, dir }), { step, dir });
      expect(lines.map((line) => line.id).sort()).toEqual([
        "churn.replay",
        "reachability.replay",
        "shape.replay.fanOutInTarget",
        "shape.replay.meanDepth",
        "shape.replay.singleChildChains",
        "unsorted.replay"
      ]);
      for (const line of lines) {
        expect(line).toMatchObject({
          status: "missing",
          value: null,
          within: null,
          step: "replay"
        });
        expect(line.reason).toContain("seed(s) 4");
      }
    });

    it("is MISSING when the directory is not there", async () => {
      const options = { step, dir: join(dir, "absent") };
      const lines = replayShapeLines(await loadWeeklyReports(options), options);
      expect(lines).toHaveLength(6);
      expect(lines.every((line) => line.status === "missing")).toBe(true);
      expect(lines[0]?.reason).toContain("not there");
    });

    it("reads only the dataset, order and seeds asked for, and ignores stale and foreign files", async () => {
      await writeAll();
      await writeReport(
        dir,
        weekly({ seed: 20261014, arrival: "shuffled", maxChurn: 0.5 }),
        "shuffled"
      );
      await writeReport(dir, weekly({ seed: 99, maxChurn: 0.5 }), "chronological");
      await writeFile(join(dir, "weekly-replay-broken.json"), "{ not json");
      await writeFile(join(dir, "notes.json"), "{}");
      const loaded = await loadWeeklyReports({ step, dir });
      expect(loaded.reports.map((report) => report.seed)).toEqual([...evaluationSeeds]);
      expect(loaded.reports.every((report) => report.maxChurn === 0.02)).toBe(true);

      const stale = await loadWeeklyReports({
        step,
        dir,
        notBefore: new Date("2026-11-28T00:00:00Z")
      });
      expect(stale.reports).toHaveLength(0);
      expect(stale.missingSeeds).toEqual([...evaluationSeeds]);
      const other = await loadWeeklyReports({ step, dir, dataset: "corpus-other" });
      expect(other.reports).toHaveLength(0);
    });

    it("is MISSING for Unsorted, not a pass, when an end tree is under 50 items", async () => {
      await writeAll((seed) => ({ final: { items: seed === 1 ? 49 : 18_000 } }));
      const lines = byId(replayShapeLines(await loadWeeklyReports({ step, dir }), { step, dir }));
      expect(lines.get("unsorted.replay")).toMatchObject({ status: "missing", value: null });
      expect(lines.get("unsorted.replay")?.reason).toContain("49 items");
      expect(lines.get("shape.replay.meanDepth")?.status).toBe("measured");
    });
  });

  describe("the undo rate of the second, reported replay", () => {
    it("pools the undo-checked change-sets of the six seeds", async () => {
      await writeAll((_, index) => ({
        engineChecks: {
          audits: 10,
          reparentCandidates: 0,
          driftedTopics: 0,
          undoChecked: 50,
          undoExact: index === 0 ? 49 : 50
        }
      }));
      const [line] = undoReplayLines(await loadWeeklyReports({ step: "replay-undo", dir }), {
        step: "replay-undo",
        dir
      });
      expect(line).toMatchObject({
        id: "undo.replay.exactShare",
        step: "replay-undo",
        status: "measured",
        gating: false,
        within: null,
        detail: { undoChecked: 300, undoExact: 299 }
      });
      expect((line as { value: number }).value).toBeCloseTo(99.666667, 5);
    });

    it("is MISSING when the replay ran without --undo-check", async () => {
      await writeAll();
      const options = { step: "replay-undo", dir };
      const [line] = undoReplayLines(await loadWeeklyReports(options), options);
      expect(line).toMatchObject({ status: "missing", value: null, step: "replay-undo" });
      expect(line?.reason).toContain("--undo-check");
    });

    it("is MISSING when nothing was undo-checked", async () => {
      await writeAll(() => ({
        engineChecks: {
          audits: 1,
          reparentCandidates: 0,
          driftedTopics: 0,
          undoChecked: 0,
          undoExact: 0
        }
      }));
      const options = { step: "replay-undo", dir };
      const [line] = undoReplayLines(await loadWeeklyReports(options), options);
      expect(line).toMatchObject({ status: "missing" });
    });
  });

  describe("rename drift", () => {
    const naming = (renamed: number, topics: number, key = "0.5") => ({
      named: 0,
      renamed: { [key]: renamed },
      calls: { [key]: 0 },
      staleness: { [key]: 0 },
      topics
    });

    it("takes each seed's largest week, then the median seed", async () => {
      // The largest week of seed i is (i + 1) * 2 % of 100 topics.
      await writeAll((_, index) => ({
        weeks: [
          week(1, naming(1, 100)),
          week(2, naming((index + 1) * 2, 100)),
          week(3, naming(0, 100))
        ]
      }));
      const [line] = renameDriftLines(await loadWeeklyReports({ step: "replay-undo", dir }), {
        step: "replay-undo",
        dir
      });
      expect(line).toMatchObject({
        id: "renameDrift.replay",
        status: "measured",
        value: 8,
        gating: false,
        within: null,
        detail: { threshold: "0.5", highestSeed: 12 }
      });
    });

    it("is MISSING when the replay ran without --naming", async () => {
      await writeAll();
      const options = { step: "replay-undo", dir };
      const [line] = renameDriftLines(await loadWeeklyReports(options), options);
      expect(line).toMatchObject({ status: "missing", value: null });
      expect(line?.reason).toContain("--naming");
    });

    it("is MISSING when the simulated naming has no such threshold", async () => {
      await writeAll(() => ({ weeks: [week(1, naming(1, 100, "0.3"))] }));
      const options = { step: "replay-undo", dir };
      const [line] = renameDriftLines(await loadWeeklyReports(options), options);
      expect(line).toMatchObject({ status: "missing" });
      expect(line?.reason).toContain("0.5");
      const [other] = renameDriftLines(await loadWeeklyReports(options), {
        ...options,
        threshold: 0.3
      });
      expect(other).toMatchObject({ status: "measured", value: 1 });
    });
  });
});
