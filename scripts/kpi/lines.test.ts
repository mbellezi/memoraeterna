import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  KpiLineSchema,
  kpiTable,
  lineHolds,
  measured,
  missing,
  parseKpiLines,
  readKpiLines,
  tableRow,
  writeKpiLines,
  type KpiLine
} from "./lines.js";
import { parseKpiReport, readKpiReport, writeKpiReport } from "./report-file.js";
import type { KpiReport } from "./report.js";

const where = { step: "replay", profile: "replay" };

describe("the KPI table (spec 4.2)", () => {
  it("gates exactly what the spec says gates", () => {
    const gating = Object.entries(kpiTable)
      .filter(([, row]) => row.gating)
      .map(([id]) => id)
      .sort();
    expect(gating).toEqual(
      [
        "reachability.tree",
        "topicsOnPath.tree",
        "unsorted.replay",
        "shape.replay.meanDepth",
        "shape.replay.fanOutInTarget",
        "shape.replay.singleChildChains",
        "churn.replay",
        "undoDrill",
        "matching.heldOutFound",
        "matching.forbiddenFound",
        "tpg.minutes",
        "e1.blocked",
        "jobs.stuck",
        "quarantine.share",
        "pollers",
        "rawPaletteClasses"
      ].sort()
    );
  });

  it("states the bars of section 4.2", () => {
    expect(kpiTable["unsorted.replay"].bar).toBe("<=2%");
    expect(kpiTable["shape.replay.meanDepth"].bar).toBe("<=4.5");
    expect(kpiTable["shape.replay.fanOutInTarget"].bar).toBe(">=80%");
    expect(kpiTable["shape.replay.singleChildChains"].bar).toBe("=0");
    expect(kpiTable["churn.replay"].bar).toBe("<=3%");
    expect(kpiTable["matching.heldOutFound"].bar).toBe(">=27");
    expect(kpiTable["matching.forbiddenFound"].bar).toBe("=0");
    expect(kpiTable["tpg.minutes"].bar).toBe("<=4");
    expect(kpiTable["quarantine.share"].bar).toBe("<=1%");
    expect(kpiTable.pollers.bar).toBe("=0");
    expect(kpiTable.rawPaletteClasses.bar).toBe("<=200");
  });

  it("reports the rest with no bar, and the Cmd-K reads never gate", () => {
    for (const id of [
      "undo.replay.exactShare",
      "renameDrift.replay",
      "omni.ask.p95",
      "omni.locate.p95",
      "cmdk.p95",
      "cmdk.longestInterKeyWait",
      "cmdk.keysWaitedOver1s",
      "inbox.countMs",
      "ratchet.exitCode",
      "e1.exposure"
    ] as const) {
      expect(kpiTable[id].bar, id).toBe("reported");
      expect(kpiTable[id].gating, id).toBe(false);
    }
  });

  it("finds the row of a kind-suffixed id and refuses an unknown one", () => {
    expect(tableRow("naming.rejectedFirst.shape")).toBe(kpiTable["naming.rejectedFirst"]);
    expect(tableRow("naming.rejectedFinal.quality")).toBe(kpiTable["naming.rejectedFinal"]);
    expect(() => tableRow("nothing.here")).toThrow("not a KPI of the table");
    expect(() => tableRow("wiki.orphans")).toThrow("not a KPI of the table");
  });
});

describe("measured and missing lines", () => {
  it("carry id, value, unit, bar, gating and the step, and judge by the one parser", () => {
    expect(measured("churn.replay", 2.55, where, { seeds: 6 })).toEqual({
      id: "churn.replay",
      profile: "replay",
      step: "replay",
      unit: "percent",
      bar: "<=3%",
      gating: true,
      status: "measured",
      value: 2.55,
      within: true,
      reason: null,
      detail: { seeds: 6 }
    });
    expect(measured("churn.replay", 3.4, where).within).toBe(false);
    expect(measured("cmdk.p95", 4000, { step: "base-j" }).within).toBeNull();
    expect(measured("cmdk.p95", 4000, { step: "base-j" }).profile).toBeNull();
  });

  it("never turn a missing input into a value, a pass or a 0", () => {
    const line = missing(
      "tpg.minutes",
      { step: "tpg", profile: "env-g" },
      "the re-match summary not found"
    );
    expect(line).toMatchObject({
      status: "missing",
      value: null,
      within: null,
      gating: true,
      step: "tpg",
      reason: "the re-match summary not found"
    });
    expect(lineHolds(line)).toBe(false);
    expect(missing("tpg.minutes", { step: "tpg" }, "  ").reason).toBe("no reason recorded");
  });

  it("holds when measured and in bar or without a bar", () => {
    expect(lineHolds(measured("jobs.stuck", 0, where))).toBe(true);
    expect(lineHolds(measured("jobs.stuck", 1, where))).toBe(false);
    expect(lineHolds(measured("inbox.countMs", 9, where))).toBe(true);
  });

  it("let the plan's flag decide only the gating of shape and Unsorted", () => {
    expect(measured("unsorted.tree", 1, { step: "s", gating: true }).gating).toBe(true);
    expect(measured("unsorted.tree", 1, { step: "s" }).gating).toBe(false);
  });

  it("refuse a value that is not a finite number", () => {
    expect(() => measured("jobs.stuck", Number.NaN, where)).toThrow("finite");
  });
});

describe("the line schema", () => {
  const good = measured("tpg.minutes", 2.72, { step: "tpg", profile: "env-g" });

  it("accepts what the builders make, and nothing the builders could not", () => {
    expect(parseKpiLines([good, missing("pollers", { step: "static" }, "no output")])).toHaveLength(
      2
    );
    expect(() => parseKpiLines([{ ...good, extra: 1 }])).toThrow();
    expect(() => parseKpiLines([{ ...good, step: "" }])).toThrow();
    expect(() => parseKpiLines([{ ...good, value: null }])).toThrow();
  });

  it("checks the bar with the one parser: it must parse and be canonical", () => {
    expect(KpiLineSchema.safeParse({ ...good, bar: "≤4" }).success).toBe(false);
    expect(KpiLineSchema.safeParse({ ...good, bar: "fast" }).success).toBe(false);
    expect(KpiLineSchema.safeParse({ ...good, bar: "<=4" }).success).toBe(true);
  });

  it("checks `within` against the value and the bar", () => {
    expect(KpiLineSchema.safeParse({ ...good, within: false }).success).toBe(false);
    expect(KpiLineSchema.safeParse({ ...good, value: 4.5 }).success).toBe(false);
    expect(KpiLineSchema.safeParse({ ...good, value: 4.5, within: false }).success).toBe(true);
  });

  it("needs the percent unit for a percent bar", () => {
    const percent = measured("churn.replay", 2, where);
    expect(KpiLineSchema.safeParse({ ...percent, unit: "count" }).success).toBe(false);
  });

  it("gives a missing line a reason and no value", () => {
    const gap = missing("pollers", { step: "static" }, "no output");
    expect(KpiLineSchema.safeParse({ ...gap, reason: "" }).success).toBe(false);
    expect(KpiLineSchema.safeParse({ ...gap, value: 0 }).success).toBe(false);
    expect(KpiLineSchema.safeParse({ ...gap, within: true }).success).toBe(false);
  });
});

describe("round trips", () => {
  let directory: string;
  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), "kpi-lines-"));
  });
  afterAll(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  const lines: KpiLine[] = [
    measured("churn.replay", 2.55, where, { seeds: 6, medianSeed: 2 }),
    measured("jobs.stuck", 0, { step: "soak-style", profile: "soak-style" }),
    missing("tpg.minutes", { step: "tpg", profile: "env-g" }, "the re-match summary not found"),
    measured("cmdk.p95", 87.5, { step: "base-j", profile: "base-j" })
  ];

  it("writes and reads a list of lines as the same objects", async () => {
    const path = join(directory, "lines.json");
    await writeKpiLines(path, lines);
    expect(await readKpiLines(path)).toEqual(lines);
  });

  it("refuses a file whose line was edited out of its bar", async () => {
    const path = join(directory, "edited.json");
    await writeKpiLines(path, lines);
    const text = (await readFile(path, "utf8")).replace('"within": true', '"within": false');
    await writeFile(path, text);
    await expect(readKpiLines(path)).rejects.toThrow();
  });

  const report: KpiReport = {
    schemaVersion: 2,
    generatedAt: "2026-11-21T00:00:00.000Z",
    asOf: { value: null, basis: "latest-activity" },
    database: {
      host: "127.0.0.1",
      port: 5432,
      name: "kpi",
      label: null,
      provenance: null,
      migrations: { applied: 70, latestAt: null },
      instrumentation: {
        stageAttempts: true,
        aiQueueMs: true,
        aiAttempt: true,
        aiLanes: true,
        monitoring: true
      }
    },
    library: { available: false, reason: "missing table source_items" },
    processing: { available: false, reason: "missing table ingestion_run_stages" },
    ai: { available: false, reason: "missing table ai_task_runs" },
    matching: { available: false, reason: "missing table ai_task_runs" },
    topics: { available: false, reason: "missing table topic_trees" },
    jobs: { available: false, reason: "missing table jobs" },
    kpis: lines,
    gaps: ["topics: missing table topic_trees"]
  };

  it("writes a KpiReport v2 and reads back the same object", async () => {
    const path = join(directory, "nested", "report.json");
    await writeKpiReport(path, report);
    expect(await readKpiReport(path)).toEqual(report);
  });

  it("refuses a v1 report and a line the bar parser would not read", () => {
    expect(() => parseKpiReport({ ...report, schemaVersion: 1 })).toThrow();
    expect(() => parseKpiReport({ ...report, kpis: [{ ...lines[0], bar: "about 3" }] })).toThrow();
  });
});
