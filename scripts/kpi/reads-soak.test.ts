import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { topicNamingRepairs } from "../soak/report.js";

import type { KpiLine } from "./lines.js";
import { parseSoakStyleReport, readSoakStyleLines, soakStyleLines } from "./reads-soak.js";

const byId = (lines: readonly KpiLine[]) => new Map(lines.map((line) => [line.id, line]));

const check = (id: string, status: string, rest: object = {}) => ({
  id,
  title: id,
  bar: "",
  status,
  value: "",
  details: [],
  ...rest
});

/** A soak report as `scripts/soak/report.ts` writes it, reduced to the checks the reads use. */
const report = (checks: object[]) => ({
  run: "nightly2h",
  profile: "soak-style",
  verdict: "pass",
  checks
});

const namingEvents = [
  {
    type: "job_done",
    naming: {
      calls: 10,
      asked: 30,
      rejectedFirst: { duplicate: 2, tooLong: 1 },
      rejectedFinal: { duplicate: 1 },
      sameAsParentHidden: 3,
      reasksBy: { shape: 1, bounds: 2, quality: 4 },
      reasksWithLaterLevel: 5
    }
  },
  {
    type: "job_done",
    naming: {
      calls: 4,
      asked: 8,
      rejectedFirst: { duplicate: 1 },
      rejectedFinal: {},
      sameAsParentHidden: 0,
      reasksBy: { shape: 0, bounds: 0, quality: 1 },
      reasksWithLaterLevel: 0
    }
  }
];

const full = report([
  check("undo-drill", "pass"),
  check("e1-blocked", "pass", {
    value: "0 events; exposure 90, 80 lane-minutes a day",
    data: { events: 0, lockEvents: 0, exposureLaneMinutes: 170 }
  }),
  check("jobs-stuck", "pass", { data: { count: 0 } }),
  check("e2-quarantine", "pass", { data: { quarantined: 3, inputs: 400 } }),
  check("repairs", "pass", {
    data: { countLocalWriter: 1, ...topicNamingRepairs(namingEvents as never)?.data }
  })
]);

describe("parseSoakStyleReport", () => {
  it("reads every fact from its check, and R4's counts under the keys the soak report writes", () => {
    expect(parseSoakStyleReport(full)).toEqual({
      undoDrill: "pass",
      e1: { blocked: 0, lockWaits: 0, exposureLaneMinutes: 170 },
      stuckJobs: 0,
      quarantine: { quarantined: 3, inputs: 400 },
      naming: expect.objectContaining({
        firstCalls: 14,
        reasks: 8,
        "reasksBy.shape": 1,
        "reasksBy.bounds": 2,
        "reasksBy.quality": 5,
        sameAsParentHidden: 3,
        "rejectedFirst.duplicate": 3,
        "rejectedFirst.tooLong": 1,
        "rejectedFinal.duplicate": 1
      })
    });
  });

  it("reads the report as it stands on the base: no data on E1 and quarantine, only their lines", () => {
    const base = parseSoakStyleReport(
      report([
        check("e1-blocked", "fail", { value: "2 blocked task(s), 1 lock wait(s) of 15 min" }),
        check("e2-quarantine", "fail", {
          value: "6 quarantined of 120 input(s) = 5.00 %; 1 injected-only input(s) left out"
        })
      ])
    );
    expect(base?.e1).toEqual({ blocked: 2, lockWaits: null, exposureLaneMinutes: null });
    expect(base?.quarantine).toEqual({ quarantined: 6, inputs: 120 });
    const quiet = parseSoakStyleReport(
      report([
        check("e1-blocked", "review", {
          value: "not exercised: 1 of 1 day(s) below 60 lane-minutes (45)"
        })
      ])
    );
    // A review means no event (an event is a fail): nothing was blocked, the exposure is unknown.
    expect(quiet?.e1).toEqual({ blocked: 0, lockWaits: null, exposureLaneMinutes: null });
  });

  it("returns what is not there as null and a file that is not a soak report as null", () => {
    expect(parseSoakStyleReport(report([]))).toEqual({
      undoDrill: null,
      e1: null,
      stuckJobs: null,
      quarantine: null,
      naming: null
    });
    expect(parseSoakStyleReport({ nothing: 1 })).toBeNull();
    expect(parseSoakStyleReport("text")).toBeNull();
  });

  it("does not read naming counts from a repairs check that recorded none", () => {
    const noNaming = parseSoakStyleReport(
      report([check("repairs", "pass", { data: { countLocalWriter: 1 } })])
    );
    expect(noNaming?.naming).toBeNull();
  });
});

describe("soakStyleLines", () => {
  it("measures every line of a complete report, with its step, profile, bar and gating", () => {
    const lines = byId(soakStyleLines(parseSoakStyleReport(full), "soak-style"));
    expect(lines.get("undoDrill")).toMatchObject({
      value: 1,
      within: true,
      gating: true,
      bar: "pass"
    });
    expect(lines.get("e1.blocked")).toMatchObject({ value: 0, within: true, gating: true });
    expect(lines.get("e1.exposure")).toMatchObject({ value: 170, within: null, gating: false });
    expect(lines.get("jobs.stuck")).toMatchObject({ value: 0, within: true, gating: true });
    expect(lines.get("quarantine.share")).toMatchObject({
      value: 0.75,
      unit: "percent",
      within: true,
      gating: true,
      detail: { quarantined: 3, inputs: 400 }
    });
    for (const line of lines.values())
      expect(line).toMatchObject({ step: "soak-style", profile: "soak-style", status: "measured" });
  });

  it("reports R4's naming counts, by kind too, with no bar and never gating", () => {
    const lines = byId(soakStyleLines(parseSoakStyleReport(full), "soak-style"));
    const expected: Record<string, number> = {
      "naming.firstCalls": 14,
      "naming.reasks": 8,
      "naming.reasksBy.shape": 1,
      "naming.reasksBy.bounds": 2,
      "naming.reasksBy.quality": 5,
      "naming.sameAsParentHidden": 3,
      "naming.rejectedFirst.duplicate": 3,
      "naming.rejectedFirst.tooLong": 1,
      "naming.rejectedFinal.duplicate": 1
    };
    for (const [id, value] of Object.entries(expected))
      expect(lines.get(id), id).toMatchObject({
        value,
        within: null,
        gating: false,
        bar: "reported"
      });
  });

  it("fails what the report says failed", () => {
    const failing = report([
      check("undo-drill", "fail"),
      check("e1-blocked", "fail", { data: { events: 2, lockEvents: 1 } }),
      check("jobs-stuck", "fail", { data: { count: 3 } }),
      check("e2-quarantine", "fail", { data: { quarantined: 6, inputs: 120 } })
    ]);
    const lines = byId(soakStyleLines(parseSoakStyleReport(failing), "soak-style"));
    expect(lines.get("undoDrill")).toMatchObject({ value: 0, within: false });
    expect(lines.get("e1.blocked")).toMatchObject({
      value: 2,
      within: false,
      detail: { lockWaits: 1 }
    });
    expect(lines.get("jobs.stuck")).toMatchObject({ value: 3, within: false });
    expect(lines.get("quarantine.share")).toMatchObject({ value: 5, within: false });
    // No exposure was recorded: that line is missing, not 0.
    expect(lines.get("e1.exposure")).toMatchObject({ status: "missing", value: null });
  });

  it("is MISSING, never a pass and never 0, for everything an empty report does not hold", () => {
    const lines = soakStyleLines(parseSoakStyleReport(report([])), "soak-style");
    expect(lines.map((line) => line.id).sort()).toEqual([
      "e1.blocked",
      "e1.exposure",
      "jobs.stuck",
      "naming.reasks",
      "quarantine.share",
      "undoDrill"
    ]);
    for (const line of lines) {
      expect(line, line.id).toMatchObject({
        status: "missing",
        value: null,
        within: null,
        step: "soak-style"
      });
      expect(line.reason).toContain("soak-style report has no");
    }
    expect(lines.find((line) => line.id === "undoDrill")).toMatchObject({ gating: true });
  });

  it("says an undecided drill did not decide, and a day with no input has no quarantine share", () => {
    const lines = byId(
      soakStyleLines(
        parseSoakStyleReport(
          report([
            check("undo-drill", "review"),
            check("e2-quarantine", "review", { data: { quarantined: 0, inputs: 0 } })
          ])
        ),
        "soak-style"
      )
    );
    expect(lines.get("undoDrill")).toMatchObject({
      status: "missing",
      reason: "the undo drill check did not decide (neither pass nor fail)"
    });
    expect(lines.get("quarantine.share")).toMatchObject({
      status: "missing",
      reason: "the soak-style day made no input with a non-skipped attempt"
    });
  });

  it("is MISSING for every line when there is no report, with the reason", () => {
    const lines = soakStyleLines(null, "soak-style");
    expect(lines).toHaveLength(6);
    expect(
      lines.every(
        (line) => line.status === "missing" && line.reason === "the soak-style report was not found"
      )
    ).toBe(true);
  });
});

describe("readSoakStyleLines", () => {
  let directory: string;
  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), "kpi-soak-"));
  });
  afterAll(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it("reads a report file, and says why when it cannot", async () => {
    await writeFile(join(directory, "report.json"), JSON.stringify(full));
    const lines = byId(await readSoakStyleLines(join(directory, "report.json"), "soak-style"));
    expect(lines.get("quarantine.share")?.status).toBe("measured");

    const absent = await readSoakStyleLines(join(directory, "absent.json"), "soak-style");
    expect(absent[0]?.reason).toBe("the soak-style report was not found");
    await writeFile(join(directory, "broken.json"), "{ nope");
    expect(
      (await readSoakStyleLines(join(directory, "broken.json"), "soak-style"))[0]?.reason
    ).toBe("the soak-style report is not valid JSON");
    await writeFile(join(directory, "other.json"), JSON.stringify({ checks: "none" }));
    expect((await readSoakStyleLines(join(directory, "other.json"), "soak-style"))[0]?.reason).toBe(
      "the file is not a soak report (no checks list)"
    );
  });
});
