import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  gatingProblems,
  KpiLineSchema,
  kpiTable,
  lineHolds,
  measured,
  measuredLine,
  missing,
  missingLine,
  parseKpiLines,
  readKpiLines,
  tableRow,
  writeKpiLines,
  type KpiLine
} from "./lines.js";
import { parseKpiReport, readKpiReport, writeKpiReport } from "./report-file.js";
import type { KpiReport } from "./report.js";

const where = { step: "replay", profile: "replay" };

/**
 * Section 4.2 of the spec, written out here by hand (and the rows 3.8 and the run record add):
 * `[id, bar as the spec writes it, gating]`. Nothing below is computed from `kpiTable` or through
 * the bar parser's formatter, so a bar or a flag that drifts from the spec fails here.
 */
const specGating: ReadonlyArray<readonly [string, string]> = [
  ["firstrun.replay1.minutes", "<=10"], // 4.2: First run, each of two replays, <= 10:00
  ["firstrun.replay2.minutes", "<=10"],
  ["reachability.tree", "=100%"], // 4.2: Reachability 100 %, every profile with a tree
  ["topicsOnPath.tree", "=0"], // 4.2: ... every topic on a path
  ["unsorted.replay", "<=2%"], // 4.2: Unsorted share <= 2 %
  ["shape.replay.meanDepth", "<=4.5"], // 4.2: mean depth <= 4.5
  ["shape.replay.fanOutInTarget", ">=80%"], // 4.2: >= 80 % of internal nodes at 4-9
  ["shape.replay.fanOutLowestSeed", ">=75%"], // F2's bar: no seed under 75 % (docs/kpi-f2.md:178)
  ["shape.replay.singleChildChains", "=0"], // 4.2: 0 single-child chains
  ["churn.replay", "<=3%"], // 4.2: weekly churn <= 3 %
  ["undoDrill", "pass"], // 4.2: exact-undo drill, pass
  ["matching.heldOutFound", ">=27"], // 4.2: 27/28 held-out found
  ["matching.forbiddenFound", "=0"], // 4.2: 0/35 forbidden found
  ["tpg.minutes", "<=4"], // 4.2: 200 notes related <= 4.0 min
  ["e1.blocked", "=0"], // 4.2: tasks blocked by another task, 0
  ["import.gestures", "<=2"], // 4.2: import to notes, path gestures <= 2
  ["j5.verdict", "pass"], // 4.2: J5 verdict journey, pass
  ["jidle.uncaused", "=0"], // 4.2: idle invocations without a cause, 0
  ["pollers", "=0"], // 4.2: pollers 0
  ["rawPaletteClasses", "<=200"], // 4.2: rawPaletteClasses <= 200
  ["tally.misses", "=0"], // 4.2: the tally: cassette misses 0
  ["tally.liveLocalMisses", "=0"], // 4.2: (local misses too)
  ["tally.liveRemoteTokens", "=0"], // 4.2: live remote tokens 0
  ["tally.realRemoteRows", "=0"], // 4.2: real remote rows 0
  ["tally.dollars", "=0"], // 4.2: dollars $0
  ["jobs.stuck", "=0"], // 4.2: stuck jobs 0
  ["quarantine.share", "<=1%"] // 4.2: quarantine share <= 1 %
];

/** Reported, never gating: 4.2's last row and 4.5, and the shape of a tree or the soak end unless the plan says. */
const specReported: readonly string[] = [
  "reachability.replay",
  "unsorted.tree",
  "shape.tree.meanDepth",
  "shape.tree.fanOutInTarget",
  "shape.tree.singleChildChains",
  "unsorted.soak",
  "shape.soak.meanDepth",
  "shape.soak.fanOutInTarget",
  "shape.soak.singleChildChains",
  "undo.tree.rate",
  "undo.replay.exactShare",
  "renameDrift.replay",
  "undoDrill.exactShare",
  "e1.exposure",
  "jobs.stuck.db",
  "soakStyle.hostSleeps",
  "ratchet.exitCode",
  "omni.question.p95",
  "omni.search.worstKind.p95",
  "cmdk.p95",
  "cmdk.longestInterKeyWait",
  "cmdk.keysWaitedOver1s",
  "inbox.countMs",
  "naming.firstCalls",
  "naming.reasks",
  "naming.reasksBy.shape",
  "naming.reasksBy.bounds",
  "naming.reasksBy.quality",
  "naming.sameAsParentHidden",
  "naming.rejectedFirst",
  "naming.rejectedFinal"
];

describe("the KPI table is section 4.2's table", () => {
  it("gates exactly the spec's gating rows, with the spec's bars", () => {
    const gating = Object.entries(kpiTable)
      .filter(([, row]) => row.gating)
      .map(([id, row]) => [id, row.bar]);
    expect(gating).toEqual(expect.arrayContaining(specGating.map((entry) => [...entry])));
    expect(gating).toHaveLength(specGating.length);
    expect(Object.keys(kpiTable).sort()).toEqual(
      [...specGating.map(([id]) => id), ...specReported].sort()
    );
  });

  it("reports everything else with no gating", () => {
    for (const id of specReported)
      expect(kpiTable[id as keyof typeof kpiTable].gating, id).toBe(false);
  });

  it("gives every row the card that produces it, and every line a bar that judges when it gates", () => {
    for (const [id, row] of Object.entries(kpiTable)) {
      expect(row.producer, id).toMatch(/^T\d+[a-z]?$/u);
      if (row.gating) expect(row.bar, id).not.toBe("reported");
    }
    expect(kpiTable["tally.dollars"].producer).toBe("T194b");
    expect(kpiTable["churn.replay"].producer).toBe("T193");
  });

  it("finds the row of a kind-suffixed id and refuses an unknown one", () => {
    expect(tableRow("naming.rejectedFirst.shape")).toBe(kpiTable["naming.rejectedFirst"]);
    expect(tableRow("naming.rejectedFinal.quality")).toBe(kpiTable["naming.rejectedFinal"]);
    expect(() => tableRow("nothing.here")).toThrow("not a KPI of the table");
    expect(() => tableRow("wiki.orphans")).toThrow("not a KPI of the table");
    expect(() => tableRow("omni.ask.p95")).toThrow("not a KPI of the table");
  });
});

describe("measured and missing lines", () => {
  it("carry id, value, unit, bar, gating and the step, and judge by the one parser", () => {
    expect(measured("churn.replay", 0.0255, where, { seeds: 6 })).toEqual({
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
    expect(measured("churn.replay", 0.034, where)).toMatchObject({ within: false });
    expect(measured("cmdk.p95", 4000, { step: "base-j" })).toMatchObject({
      within: null,
      profile: null
    });
  });

  it("take a percent KPI as a share and convert it in this one place", () => {
    expect(measured("quarantine.share", 0.01, where)).toMatchObject({ value: 1, within: true });
    expect(measured("quarantine.share", 0.0101, where)).toMatchObject({
      value: 1.01,
      within: false
    });
    // A share of 0.05 against <=2% must not read green, and a figure already in percent points
    // (5 for 5 %) is not a share: it is refused rather than compared.
    expect(measured("unsorted.replay", 0.05, where)).toMatchObject({ value: 5, within: false });
    for (const wrong of [5, 100, -0.1, 1.0001]) {
      const line = measured("unsorted.replay", wrong, where);
      expect(line, String(wrong)).toMatchObject({ status: "missing", value: null, gating: true });
      expect(line.reason).toContain("not a share between 0 and 1");
    }
    // A count is not converted.
    expect(measured("jobs.stuck", 3, where)).toMatchObject({ value: 3 });
  });

  it("give one missing line, not a thrown batch, for a value that is not finite", () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])
      expect(measured("jobs.stuck", bad, where)).toMatchObject({
        status: "missing",
        value: null,
        within: null,
        reason: "the value is not a finite number"
      });
    expect(measured("churn.replay", Number.NaN, where).status).toBe("missing");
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
    expect(measured("unsorted.tree", 0.01, { step: "s", gating: true }).gating).toBe(true);
    expect(measured("unsorted.tree", 0.01, { step: "s" }).gating).toBe(false);
  });

  it("are what the producers outside this folder call: bar and gating come from the table", () => {
    expect(measuredLine("tally.misses", "run", "firstrun", 0)).toMatchObject({
      id: "tally.misses",
      profile: "run",
      step: "firstrun",
      bar: "=0",
      gating: true,
      within: true,
      value: 0
    });
    expect(measuredLine("firstrun.replay1.minutes", "fr2", "firstrun", 7.9)).toMatchObject({
      bar: "<=10",
      unit: "minutes",
      gating: true,
      within: true
    });
    expect(measuredLine("firstrun.replay2.minutes", "fr2", "firstrun", 10.5)).toMatchObject({
      within: false
    });
    expect(measuredLine("j5.verdict", "base-j", "j5", 1)).toMatchObject({
      bar: "pass",
      within: true
    });
    expect(measuredLine("import.gestures", "base-j", "j1", 3)).toMatchObject({ within: false });
    expect(measuredLine("tally.dollars", null, "run", 0)).toMatchObject({
      unit: "dollars",
      profile: null
    });
    expect(
      missingLine("jidle.uncaused", "base-j", "jidle", "the journey did not run")
    ).toMatchObject({
      status: "missing",
      gating: true,
      value: null,
      step: "jidle"
    });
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
    expect(() => parseKpiLines([{ ...good, id: "wiki.orphans" }])).toThrow("not a KPI");
  });

  it("checks the bar with the one parser: it must parse, be canonical and be the table's", () => {
    expect(KpiLineSchema.safeParse({ ...good, bar: "≤4" }).success).toBe(false);
    expect(KpiLineSchema.safeParse({ ...good, bar: "fast" }).success).toBe(false);
    expect(KpiLineSchema.safeParse({ ...good, bar: "<=4" }).success).toBe(true);
    // An edited bar: still a bar, still canonical, still consistent with `within`, but not the table's.
    const edited = KpiLineSchema.safeParse({ ...good, bar: "<=5" });
    expect(edited.success).toBe(false);
    expect(JSON.stringify(edited.error?.issues)).toContain("not the table's");
    expect(KpiLineSchema.safeParse({ ...good, bar: "<=10", value: 8, within: true }).success).toBe(
      false
    );
  });

  it("checks `within` against the value and the bar", () => {
    expect(KpiLineSchema.safeParse({ ...good, within: false }).success).toBe(false);
    expect(KpiLineSchema.safeParse({ ...good, value: 4.5 }).success).toBe(false);
    expect(KpiLineSchema.safeParse({ ...good, value: 4.5, within: false }).success).toBe(true);
  });

  it("checks the gating flag against the table, except the registered overrides", () => {
    const edited = KpiLineSchema.safeParse({ ...good, gating: false });
    expect(edited.success).toBe(false);
    expect(JSON.stringify(edited.error?.issues)).toContain("gating");
    const reported = measured("cmdk.p95", 10, { step: "base-j" });
    expect(KpiLineSchema.safeParse({ ...reported, gating: true }).success).toBe(false);
    // Shape and Unsorted take the plan's flag, either way.
    const shape = measured("shape.soak.meanDepth", 3.4, { step: "soak-style", gating: true });
    expect(KpiLineSchema.safeParse(shape).success).toBe(true);
    expect(KpiLineSchema.safeParse({ ...shape, gating: false }).success).toBe(true);
    // A target that does not apply is a missing line that does not gate; a value cannot.
    const notApplicable = missing(
      "unsorted.replay",
      { step: "replay", gating: false },
      "under 50 items"
    );
    expect(KpiLineSchema.safeParse(notApplicable).success).toBe(true);
    expect(
      KpiLineSchema.safeParse({ ...measured("unsorted.replay", 0.01, where), gating: false })
        .success
    ).toBe(false);
    expect(
      KpiLineSchema.safeParse({ ...missing("pollers", { step: "static" }, "x"), gating: false })
        .success
    ).toBe(false);
  });

  it("refuses a gating line whose bar does not judge", () => {
    const loose = { ...good, bar: "reported", within: null };
    const result = KpiLineSchema.safeParse(loose);
    expect(result.success).toBe(false);
    expect(JSON.stringify(result.error?.issues)).toContain("judges");
    expect(KpiLineSchema.safeParse({ ...good, bar: "", within: null }).success).toBe(false);
  });

  it("needs the percent unit for a percent bar, and the table's unit", () => {
    const percent = measured("churn.replay", 0.02, where);
    expect(KpiLineSchema.safeParse({ ...percent, unit: "count" }).success).toBe(false);
  });

  it("gives a missing line a reason and no value", () => {
    const gap = missing("pollers", { step: "static" }, "no output");
    expect(KpiLineSchema.safeParse({ ...gap, reason: "" }).success).toBe(false);
    expect(KpiLineSchema.safeParse({ ...gap, value: 0 }).success).toBe(false);
    expect(KpiLineSchema.safeParse({ ...gap, within: true }).success).toBe(false);
  });
});

describe("gatingProblems", () => {
  const key = (id: string, profile: string | null, step: string) => ({ id, profile, step });
  const good = measuredLine("jobs.stuck", "soak-style", "soak", 0);
  const other = measuredLine("pollers", "tree", "static", 0);

  it("is ok when every expected line is measured and within its bar", () => {
    const problems = gatingProblems(
      [good, other],
      [key("jobs.stuck", "soak-style", "soak"), key("pollers", "tree", "static")]
    );
    expect(problems).toEqual({
      absent: [],
      missing: [],
      outOfBar: [],
      unexpected: [],
      unregistered: [],
      notApplicable: [],
      ok: true
    });
  });

  it("names the absent, the missing and the out-of-bar lines apart", () => {
    const stuck = measuredLine("jobs.stuck", "soak-style", "soak", 2);
    const gap = missingLine("pollers", "tree", "static", "no output");
    const problems = gatingProblems(
      [stuck, gap],
      [
        key("jobs.stuck", "soak-style", "soak"),
        key("pollers", "tree", "static"),
        key("tpg.minutes", "env-g", "tpg")
      ]
    );
    expect(problems.ok).toBe(false);
    expect(problems.outOfBar).toEqual([stuck]);
    expect(problems.missing).toEqual([gap]);
    expect(problems.absent).toEqual([key("tpg.minutes", "env-g", "tpg")]);
  });

  it("keys a line by id, profile and step, since ids repeat per profile", () => {
    const envC = measuredLine("reachability.tree", "env-c", "envc", 1);
    const envG = measuredLine("reachability.tree", "env-g", "envg", 0.9);
    const problems = gatingProblems(
      [envC, envG],
      [key("reachability.tree", "env-c", "envc"), key("reachability.tree", "env-g", "envg")]
    );
    expect(problems.outOfBar).toEqual([envG]);
    expect(problems.absent).toEqual([]);
    // The same id for another profile or step does not answer the expectation.
    expect(
      gatingProblems([envC], [key("reachability.tree", "env-c", "another-step")]).absent
    ).toHaveLength(1);
    expect(gatingProblems([envC], [key("reachability.tree", null, "envc")]).absent).toHaveLength(1);
  });

  it("is an error, not a choice, when two lines share a key", () => {
    expect(() =>
      gatingProblems(
        [good, measuredLine("jobs.stuck", "soak-style", "soak", 5)],
        [key("jobs.stuck", "soak-style", "soak")]
      )
    ).toThrow("share the key");
  });

  it("reports a gating line nobody expected when it is not ok, and ignores one that is", () => {
    const stray = measuredLine("jobs.stuck", "env-c", "envc", 2);
    const strayMissing = missingLine("pollers", "env-c", "envc", "no output");
    const fine = measuredLine("tally.misses", "run", "firstrun", 0);
    const reported = measuredLine("cmdk.p95", "base-j", "base-j", 9);
    const problems = gatingProblems(
      [good, stray, strayMissing, fine, reported],
      [key("jobs.stuck", "soak-style", "soak")]
    );
    expect(problems.unexpected).toEqual([stray, strayMissing]);
    expect(problems.ok).toBe(false);
    expect(
      gatingProblems([good, fine, reported], [key("jobs.stuck", "soak-style", "soak")]).ok
    ).toBe(true);
  });

  it("does not count a legitimate not-applicable line as a problem, but lists it", () => {
    const small = missing(
      "unsorted.tree",
      { step: "envg", profile: "env-g", gating: false },
      "target does not apply under 50 items"
    );
    const gap = missingLine("reachability.tree", "env-g", "envg", "no output");
    const none = missing(
      "reachability.tree",
      { step: "envg", profile: "env-c", gating: false },
      "target does not apply: the tree has no current item to reach"
    );
    const problems = gatingProblems(
      [small, gap, none],
      [
        key("unsorted.tree", "env-g", "envg"),
        key("reachability.tree", "env-g", "envg"),
        key("reachability.tree", "env-c", "envg")
      ]
    );
    expect(problems.notApplicable).toEqual([small, none]);
    expect(problems.missing).toEqual([gap]);
    expect(problems.absent).toEqual([]);
    expect(problems.ok).toBe(false);
    const only = gatingProblems([small], [key("unsorted.tree", "env-g", "envg")]);
    expect(only).toMatchObject({ ok: true, notApplicable: [small], missing: [] });
    // An id that may not drop its flag is never not-applicable.
    const wrong = { ...missingLine("jobs.stuck", "soak-style", "soak", "x"), gating: false };
    expect(gatingProblems([wrong], [key("jobs.stuck", "soak-style", "soak")]).missing).toEqual([
      wrong
    ]);
  });

  it("flags a shape line measured as reported when the plan makes shape gate", () => {
    const soak = { step: "soak", profile: "soak-style" };
    const reportedShape = measured("shape.soak.meanDepth", 3.4, soak);
    const gatedShape = measured("unsorted.soak", 0.01, { ...soak, gating: true });
    const lines = [reportedShape, gatedShape];
    expect(gatingProblems(lines, [], false).ok).toBe(true);
    expect(gatingProblems(lines, []).ok).toBe(true);
    const problems = gatingProblems(lines, [], true);
    expect(problems.unregistered).toEqual([reportedShape]);
    expect(problems.ok).toBe(false);
    // A missing shape line is not "measured as reported".
    const gone = missing("shape.soak.meanDepth", soak, "x");
    expect(gatingProblems([gone], [], true).unregistered).toEqual([]);
  });

  it("treats a measured line with no verdict as a problem", () => {
    const reported = measuredLine("cmdk.p95", "base-j", "base-j", 20);
    expect(gatingProblems([reported], [key("cmdk.p95", "base-j", "base-j")]).outOfBar).toEqual([
      reported
    ]);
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
    measured("churn.replay", 0.0255, where, { seeds: 6, medianSeed: 2 }),
    measured("jobs.stuck", 0, { step: "soak-style", profile: "soak-style" }),
    missing("tpg.minutes", { step: "tpg", profile: "env-g" }, "the re-match summary not found"),
    measured("cmdk.p95", 87.5, { step: "base-j", profile: "base-j" })
  ];

  it("writes and reads a list of lines as the same objects", async () => {
    const path = join(directory, "lines.json");
    await writeKpiLines(path, lines);
    expect(await readKpiLines(path)).toEqual(lines);
  });

  it("refuses a file whose line was edited out of its bar or its gating flag", async () => {
    const path = join(directory, "edited.json");
    await writeKpiLines(path, lines);
    const original = await readFile(path, "utf8");
    await writeFile(path, original.replace('"within": true', '"within": false'));
    await expect(readKpiLines(path)).rejects.toThrow();
    await writeFile(path, original.replace('"bar": "<=3%"', '"bar": "<=30%"'));
    await expect(readKpiLines(path)).rejects.toThrow("not the table's");
    await writeFile(path, original.replace('"gating": true', '"gating": false'));
    await expect(readKpiLines(path)).rejects.toThrow("gating");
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

  it("refuses a v1 report with a clear message, and a line the bar parser would not read", () => {
    expect(() => parseKpiReport({ ...report, schemaVersion: 1 })).toThrow(
      "schemaVersion 1: this report predates the KPI lines (v2); re-run kpi.ts"
    );
    expect(() => parseKpiReport({ ...report, kpis: [{ ...lines[0], bar: "about 3" }] })).toThrow();
  });
});
