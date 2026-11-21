import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { topicNamingRepairs } from "../soak/report.js";

import type { KpiLine } from "./lines.js";
import {
  parseSoakStyleReport,
  readSoakStyleLines,
  soakStyleLines,
  soakStyleReportSchema,
  type SoakStyleOptions
} from "./reads-soak.js";

const byId = (lines: readonly KpiLine[]) => new Map(lines.map((line) => [line.id, line]));

const notBefore = new Date("2026-11-27T00:00:00Z");
const during = "2026-11-27T04:30:00.000Z";
const options: SoakStyleOptions = {
  step: "soak-style",
  run: "nightly2h-I01",
  profile: "env-g-local-m2b",
  notBefore,
  shapeGating: false
};

interface CheckInit {
  status?: string;
  gating?: boolean;
  value?: string;
  data?: Record<string, number | string | null>;
}
const check = (id: string, init: CheckInit = {}) => ({
  id,
  title: id,
  bar: "",
  status: init.status ?? "pass",
  gating: init.gating ?? true,
  value: init.value ?? `${id} value`,
  details: [],
  data: init.data ?? {}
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
const namingData = (): Record<string, number> =>
  topicNamingRepairs(namingEvents as never)?.data as Record<string, number>;

type Overrides = Record<string, CheckInit | null>;

/** A soak-style report in the format of card T195's last round: eight checks, a header and R4's `repairs`. */
function style(overrides: Overrides = {}, header: Record<string, unknown> = {}) {
  const defaults: Record<string, CheckInit> = {
    "style-complete": {
      value: `ended by duration at ${during}`,
      data: { endReason: "duration", endedAt: during, endState: "read" }
    },
    "style-stuck": { data: { count: 0, thresholdMinutes: 60 } },
    "style-quarantine": { data: { quarantined: 3, inputs: 400 } },
    "style-e1": { data: { blocked: 0, lockEvents: 0, exposure: 170 } },
    "style-undo-drill": {
      data: { scheduled: 6, recorded: 6, exact: 5, failed: 0, inconclusive: 1 }
    },
    "style-unsorted": { gating: false, data: { share: 0.004, items: 900 } },
    "style-shape": {
      gating: false,
      data: { meanDepth: 3.4, fanOutInTarget: 0.86, singleChildChains: 0, internalNodes: 40 }
    },
    "host-sleep": { data: { sleepLines: 0, firstSleepAt: null, recordEndsAt: during } }
  };
  const checks = Object.entries(defaults).flatMap(([id, init]) => {
    const override = overrides[id];
    if (override === null) return [];
    return [check(id, { ...init, ...override })];
  });
  return {
    run: "nightly2h-I01",
    profile: "env-g-local-m2b",
    generatedAt: during,
    styleVerdict: "pass",
    checks: [
      ...checks,
      check("repairs", { gating: false, data: { countLocalWriter: 1, ...namingData() } })
    ],
    ...header
  };
}

const lines = (report: unknown, extra: Partial<SoakStyleOptions> = {}) =>
  byId(soakStyleLines(parseSoakStyleReport(report), { ...options, ...extra }));

describe("parseSoakStyleReport", () => {
  it("reads every fact from its check under the names T195 writes", () => {
    const parsed = parseSoakStyleReport(style());
    if (!("facts" in parsed)) throw new Error(parsed.problem);
    const f = parsed.facts;
    expect(f).toMatchObject({
      run: "nightly2h-I01",
      profile: "env-g-local-m2b",
      styleVerdict: "pass",
      complete: { present: true, gating: true, status: "pass" },
      hostSleep: { sleepLines: 0, firstSleepAt: null, recordEndsAt: during },
      stuck: { count: 0, thresholdMinutes: 60 },
      quarantine: { quarantined: 3, inputs: 400 },
      e1: { blocked: 0, lockEvents: 0, exposure: 170 },
      undo: { scheduled: 6, recorded: 6, exact: 5, failed: 0, inconclusive: 1 },
      unsorted: { share: 0.004, items: 900 },
      shape: { meanDepth: 3.4, fanOutInTarget: 0.86, singleChildChains: 0, internalNodes: 40 }
    });
    expect(f.generatedAt.toISOString()).toBe(during);
    expect(f.naming).toEqual(
      expect.objectContaining({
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
    );
  });

  it("returns what is not there as absent or null, never a number", () => {
    const parsed = parseSoakStyleReport(style({ "style-e1": null, "style-stuck": { data: {} } }));
    if (!("facts" in parsed)) throw new Error(parsed.problem);
    expect(parsed.facts.e1).toMatchObject({ present: false, blocked: null, exposure: null });
    expect(parsed.facts.stuck).toMatchObject({
      present: true,
      count: null,
      thresholdMinutes: null
    });
    const noNaming = parseSoakStyleReport({
      ...style(),
      checks: style().checks.filter((entry) => entry.id !== "repairs")
    });
    expect("facts" in noNaming && noNaming.facts.naming).toBeNull();
  });

  it("is the local schema's: a header and checks, and nothing of the old report's format", () => {
    expect(soakStyleReportSchema.safeParse(style()).success).toBe(true);
    for (const field of ["run", "profile", "generatedAt", "styleVerdict"])
      expect(
        soakStyleReportSchema.safeParse({ ...style(), [field]: undefined }).success,
        field
      ).toBe(false);
    expect(soakStyleReportSchema.safeParse({ ...style(), styleVerdict: "green" }).success).toBe(
      false
    );
    expect(parseSoakStyleReport({ nothing: 1 })).toMatchObject({
      problem: expect.stringContaining("not a soak-style report")
    });
    expect(parseSoakStyleReport("text")).toHaveProperty("problem");
    expect(parseSoakStyleReport({ ...style(), generatedAt: "tomorrow" })).toMatchObject({
      problem: "the soak-style report's generatedAt is not a time"
    });
  });
});

describe("a complete, conclusive day", () => {
  it("measures every gating line with its step, profile, bar and gating", () => {
    const l = lines(style());
    expect(l.get("undoDrill")).toMatchObject({ value: 1, within: true, gating: true, bar: "pass" });
    expect(l.get("e1.blocked")).toMatchObject({ value: 0, within: true, gating: true });
    expect(l.get("jobs.stuck")).toMatchObject({
      value: 0,
      within: true,
      gating: true,
      detail: { source: "soak report", thresholdMinutes: 60 }
    });
    expect(l.get("quarantine.share")).toMatchObject({
      value: 0.75,
      unit: "percent",
      within: true,
      gating: true,
      detail: { quarantined: 3, inputs: 400 }
    });
    for (const id of ["undoDrill", "e1.blocked", "jobs.stuck", "quarantine.share"])
      expect(l.get(id), id).toMatchObject({
        step: "soak-style",
        profile: "soak-style",
        status: "measured"
      });
  });

  it("reports the exposure, the exact share of the drills and the host's sleeps", () => {
    const l = lines(style());
    expect(l.get("e1.exposure")).toMatchObject({ value: 170, within: null, gating: false });
    expect(l.get("undoDrill.exactShare")).toMatchObject({
      value: 100,
      gating: false,
      detail: { exact: 5, failed: 0, inconclusive: 1 }
    });
    expect(l.get("soakStyle.hostSleeps")).toMatchObject({
      value: 0,
      within: null,
      gating: false,
      detail: { firstSleepAt: null, recordEndsAt: during }
    });
  });

  it("reads the exact share as exact over exact and failed", () => {
    const l = lines(
      style({
        "style-undo-drill": {
          status: "fail",
          data: { scheduled: 6, recorded: 6, exact: 3, failed: 1, inconclusive: 2 }
        }
      })
    );
    expect(l.get("undoDrill")).toMatchObject({ value: 0, within: false });
    expect(l.get("undoDrill.exactShare")).toMatchObject({ value: 75 });
    const none = lines(style({ "style-undo-drill": { data: { exact: 0, failed: 0 } } }));
    expect(none.get("undoDrill.exactShare")).toMatchObject({
      status: "missing",
      reason: "no drill was read exact or failed"
    });
  });

  it("reports R4's naming counts, by kind too, with no bar and never gating", () => {
    const l = lines(style());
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
      expect(l.get(id), id).toMatchObject({ value, within: null, gating: false, bar: "reported" });
  });

  it("is MISSING, not 0, for a naming count the report lacks", () => {
    const report = style();
    const repairs = report.checks.find((entry) => entry.id === "repairs");
    delete (repairs?.data as Record<string, unknown>)["naming.reasks.bounds"];
    const l = lines(report);
    expect(l.get("naming.reasksBy.bounds")).toMatchObject({ status: "missing", value: null });
    expect(l.get("naming.reasksBy.shape")).toMatchObject({ status: "measured", value: 1 });
    const none = lines({
      ...style(),
      checks: style().checks.filter((entry) => entry.id !== "repairs")
    });
    expect(none.get("naming.reasks")).toMatchObject({
      status: "missing",
      reason: expect.stringContaining("no naming counts")
    });
  });
});

describe("only pass and fail decide a gating line", () => {
  it("makes a review, n/a or unknown status missing, with the check's value as the reason", () => {
    for (const status of ["review", "n/a", "unknown-status", ""]) {
      const l = lines(
        style({
          "style-e1": { status, value: "not exercised: 1 of 1 day(s) below 60 lane-minutes" },
          "style-stuck": { status, value: "no sample" },
          "style-quarantine": { status, value: "no input" },
          "style-undo-drill": { status, value: "3 unrecorded of 6 scheduled" }
        })
      );
      expect(l.get("e1.blocked"), status).toMatchObject({
        status: "missing",
        value: null,
        within: null,
        gating: true
      });
      expect(l.get("e1.blocked")?.reason).toContain(
        "not exercised: 1 of 1 day(s) below 60 lane-minutes"
      );
      expect(l.get("jobs.stuck")?.reason).toContain("no sample");
      expect(l.get("quarantine.share")?.reason).toContain("no input");
      expect(l.get("undoDrill")?.reason).toContain("3 unrecorded of 6 scheduled");
    }
  });

  it("never reads an unexercised E1 day as 0 blocked, whatever the data says", () => {
    const l = lines(
      style({ "style-e1": { status: "review", data: { blocked: 0, lockEvents: 0, exposure: 12 } } })
    );
    expect(l.get("e1.blocked")).toMatchObject({ status: "missing", value: null });
    // The exposure is reported and has its data: it is still read.
    expect(l.get("e1.exposure")).toMatchObject({ status: "measured", value: 12, gating: false });
  });

  it("does not read the value text for a count: a fail with no data is missing", () => {
    const l = lines(
      style({
        "style-e1": {
          status: "fail",
          value: "2 blocked task(s), 1 lock wait(s) of 15 min",
          data: {}
        },
        "style-quarantine": {
          status: "fail",
          value: "6 quarantined of 120 input(s) = 5.00 %",
          data: {}
        }
      })
    );
    expect(l.get("e1.blocked")).toMatchObject({
      status: "missing",
      reason: "the style-e1 check has no blocked and lockEvents counts"
    });
    expect(l.get("quarantine.share")).toMatchObject({ status: "missing" });
    expect(l.get("quarantine.share")?.reason).toContain("no quarantined and inputs counts");
  });

  it("is MISSING for a check that is not there", () => {
    const l = lines(style({ "style-e1": null, "style-undo-drill": null }));
    expect(l.get("e1.blocked")).toMatchObject({
      status: "missing",
      reason: "the soak-style report has no style-e1 check"
    });
    expect(l.get("undoDrill")).toMatchObject({ status: "missing", gating: true });
  });

  it("keeps a failing value measured", () => {
    const l = lines(
      style({
        "style-e1": { status: "fail", data: { blocked: 2, lockEvents: 1, exposure: 90 } },
        "style-stuck": { status: "fail", data: { count: 3, thresholdMinutes: 60 } },
        "style-quarantine": { status: "fail", data: { quarantined: 6, inputs: 120 } }
      })
    );
    // The check fails on a blocked task or a lock wait: the line counts both.
    expect(l.get("e1.blocked")).toMatchObject({
      value: 3,
      within: false,
      detail: { blocked: 2, lockEvents: 1 }
    });
    expect(l.get("jobs.stuck")).toMatchObject({ value: 3, within: false });
    expect(l.get("quarantine.share")).toMatchObject({ value: 5, within: false });
  });

  it("counts lock waits as blocked: a failing check with 0 blocked and 2 lock waits is not 0", () => {
    const l = lines(
      style({ "style-e1": { status: "fail", data: { blocked: 0, lockEvents: 2, exposure: 90 } } })
    );
    expect(l.get("e1.blocked")).toMatchObject({
      status: "measured",
      value: 2,
      within: false,
      detail: { blocked: 0, lockEvents: 2 }
    });
    const noLocks = lines(style({ "style-e1": { data: { blocked: 0, exposure: 1 } } }));
    expect(noLocks.get("e1.blocked")).toMatchObject({ status: "missing", value: null });
  });

  it("never lets a failed check read as a pass, whatever its data says", () => {
    const l = lines(
      style({
        "style-e1": {
          status: "fail",
          value: "1 blocked task(s)",
          data: { blocked: 0, lockEvents: 0, exposure: 5 }
        },
        "style-stuck": {
          status: "fail",
          value: "2 of 9 listed job(s)",
          data: { count: 0, thresholdMinutes: 60 }
        },
        "style-quarantine": { status: "fail", value: "q", data: { quarantined: 0, inputs: 10 } },
        "style-undo-drill": { status: "fail", value: "1 failed", data: { exact: 5, failed: 0 } }
      })
    );
    for (const id of ["e1.blocked", "jobs.stuck", "quarantine.share"]) {
      expect(l.get(id), id).toMatchObject({ status: "missing", value: null, gating: true });
      expect(l.get(id)?.reason, id).toContain("check failed:");
    }
    expect(l.get("jobs.stuck")?.reason).toContain("2 of 9 listed job(s)");
    // The drill's own line is 0 for a fail: out of its bar, never a pass.
    expect(l.get("undoDrill")).toMatchObject({ status: "measured", value: 0, within: false });
    // Reported lines of the failed check keep their data.
    expect(l.get("e1.exposure")).toMatchObject({ status: "measured", value: 5 });
  });

  it("carries firstFailureAt from the undo drill and E1 into the line's detail", () => {
    const at = "2026-11-27T02:05:00.000Z";
    const l = lines(
      style({
        "style-e1": {
          status: "fail",
          data: { blocked: 1, lockEvents: 0, exposure: 5, firstFailureAt: at }
        },
        "style-undo-drill": {
          status: "fail",
          data: { exact: 2, failed: 1, scheduled: 6, recorded: 3, firstFailureAt: at }
        }
      })
    );
    expect(l.get("e1.blocked")?.detail).toMatchObject({ firstFailureAt: at });
    expect(l.get("undoDrill")?.detail).toMatchObject({ firstFailureAt: at });
    expect(l.get("undoDrill")).toMatchObject({ status: "measured", value: 0, within: false });
    expect(l.get("undoDrill")?.detail).toMatchObject({ firstFailureAt: at });
    const quiet = lines(style());
    expect(quiet.get("e1.blocked")?.detail).toMatchObject({ firstFailureAt: null });
  });

  it("is MISSING when the day made no input with an attempt, or the stuck threshold is not 60", () => {
    const l = lines(
      style({
        "style-quarantine": { data: { quarantined: 0, inputs: 0 } },
        "style-stuck": { data: { count: 0, thresholdMinutes: 15 } }
      })
    );
    expect(l.get("quarantine.share")?.reason).toBe(
      "the soak-style day made no input with a non-skipped attempt"
    );
    expect(l.get("jobs.stuck")).toMatchObject({
      status: "missing",
      reason: "the style-stuck threshold is 15 minutes, not 60"
    });
    expect(
      lines(style({ "style-stuck": { data: { count: 0 } } })).get("jobs.stuck")?.reason
    ).toContain("unknown minutes");
  });
});

describe("an incomplete or inconclusive day", () => {
  it("turns every gating line that would pass into missing when style-complete fails; failing values stay", () => {
    const l = lines(
      style({
        "style-complete": { status: "fail", value: "the run did not complete" },
        "style-stuck": { status: "fail", data: { count: 2, thresholdMinutes: 60 } }
      })
    );
    for (const id of ["undoDrill", "e1.blocked", "quarantine.share"])
      expect(l.get(id), id).toMatchObject({ status: "missing", value: null, gating: true });
    expect(l.get("undoDrill")?.reason).toContain("soak-style day incomplete");
    expect(l.get("jobs.stuck")).toMatchObject({ status: "measured", value: 2, within: false });
    // Reported lines are not demoted.
    expect(l.get("e1.exposure")?.status).toBe("measured");
  });

  it("treats a style-complete that did not decide, or is absent, as an incomplete day", () => {
    expect(
      lines(style({ "style-complete": { status: "n/a", value: "in progress" } })).get("jobs.stuck")
        ?.status
    ).toBe("missing");
    const absent = lines(style({ "style-complete": null }));
    expect(absent.get("jobs.stuck")).toMatchObject({ status: "missing" });
    expect(absent.get("jobs.stuck")?.reason).toContain("no style-complete check");
  });

  it("turns gating lines that would pass into missing, naming host-sleep, when the verdict is inconclusive", () => {
    const report = style(
      {
        "host-sleep": {
          status: "review",
          data: { sleepLines: 2, firstSleepAt: "2026-11-27T02:10:00.000Z", recordEndsAt: during }
        }
      },
      { styleVerdict: "inconclusive" }
    );
    const l = lines(report);
    for (const id of ["undoDrill", "e1.blocked", "jobs.stuck", "quarantine.share"]) {
      expect(l.get(id), id).toMatchObject({
        status: "missing",
        value: null,
        within: null,
        gating: true
      });
      expect(l.get(id)?.reason).toContain("host-sleep");
    }
    // The runner registers the host event from this line.
    expect(l.get("soakStyle.hostSleeps")).toMatchObject({
      status: "measured",
      value: 2,
      gating: false,
      detail: { firstSleepAt: "2026-11-27T02:10:00.000Z", recordEndsAt: during }
    });
    // A value that fails stays measured.
    const failing = lines(
      style(
        {
          "host-sleep": {
            status: "review",
            data: { sleepLines: 1, firstSleepAt: during, recordEndsAt: during }
          },
          "style-e1": { status: "fail", data: { blocked: 1, lockEvents: 0, exposure: 5 } }
        },
        { styleVerdict: "inconclusive" }
      )
    );
    expect(failing.get("e1.blocked")).toMatchObject({
      status: "measured",
      value: 1,
      within: false
    });
  });

  it("is inconclusive when the report has no host-sleep record: no record, no claim of a quiet host", () => {
    const l = lines(style({ "host-sleep": null }));
    expect(l.get("jobs.stuck")).toMatchObject({ status: "missing" });
    expect(l.get("jobs.stuck")?.reason).toContain("no host-sleep check");
    expect(l.get("soakStyle.hostSleeps")).toMatchObject({ status: "missing" });
  });

  it("reads a fail verdict as it is: failing values measured, passing ones still pass", () => {
    const l = lines(
      style(
        { "style-stuck": { status: "fail", data: { count: 1, thresholdMinutes: 60 } } },
        { styleVerdict: "fail" }
      )
    );
    expect(l.get("jobs.stuck")).toMatchObject({ value: 1, within: false });
    expect(l.get("e1.blocked")).toMatchObject({ within: true });
  });
});

describe("registration: the table is the authority", () => {
  it("makes the lines of a check missing when its gating flag disagrees with the table", () => {
    const l = lines(style({ "style-stuck": { gating: false }, "style-e1": { gating: false } }));
    expect(l.get("jobs.stuck")).toMatchObject({ status: "missing", gating: true });
    expect(l.get("jobs.stuck")?.reason).toBe(
      "registration mismatch: style-stuck says gating false, the table says true"
    );
    expect(l.get("e1.blocked")?.reason).toContain("registration mismatch");
    expect(l.get("e1.exposure")?.reason).toContain("registration mismatch");
    expect(l.get("quarantine.share")?.status).toBe("measured");
  });

  it("does the same for a check with no flag, and for style-complete and host-sleep", () => {
    const report = style();
    delete (
      report.checks.find((entry) => entry.id === "style-quarantine") as Record<string, unknown>
    ).gating;
    expect(lines(report).get("quarantine.share")?.reason).toContain("says gating null");
    const l = lines(style({ "style-complete": { gating: false } }));
    for (const id of ["undoDrill", "e1.blocked", "jobs.stuck", "quarantine.share"])
      expect(l.get(id)?.reason, id).toContain("registration mismatch: style-complete");
    expect(lines(style({ "host-sleep": { gating: false } })).get("jobs.stuck")?.reason).toContain(
      "registration mismatch: host-sleep"
    );
  });

  it("expects shape and Unsorted to be registered as the plan's flag says", () => {
    const reported = lines(
      style({ "style-shape": { gating: false }, "style-unsorted": { gating: false } }),
      { shapeGating: false }
    );
    expect(reported.get("shape.soak.meanDepth")).toMatchObject({
      status: "measured",
      gating: false,
      value: 3.4
    });
    const mismatch = lines(style({ "style-shape": { gating: false } }), { shapeGating: true });
    expect(mismatch.get("shape.soak.meanDepth")).toMatchObject({ status: "missing", gating: true });
    expect(mismatch.get("shape.soak.meanDepth")?.reason).toContain("registration mismatch");
    const back = lines(style({ "style-shape": { gating: true } }), { shapeGating: false });
    expect(back.get("shape.soak.meanDepth")?.reason).toContain("registration mismatch");
  });
});

describe("Unsorted and shape at the soak-style end", () => {
  it("reports them when the plan does not gate on them, whatever the check's status", () => {
    const l = lines(
      style({
        "style-shape": { gating: false, status: "review" },
        "style-unsorted": { gating: false, status: "review" }
      }),
      { shapeGating: false }
    );
    expect(l.get("unsorted.soak")).toMatchObject({
      status: "measured",
      value: 0.4,
      gating: false,
      bar: "<=2%"
    });
    expect(l.get("shape.soak.fanOutInTarget")).toMatchObject({ value: 86, gating: false });
    expect(l.get("shape.soak.singleChildChains")).toMatchObject({ value: 0, gating: false });
  });

  it("gates on them when the plan says so, deciding by the checks' status", () => {
    const gated = { "style-shape": { gating: true }, "style-unsorted": { gating: true } };
    const pass = lines(style(gated), { shapeGating: true });
    expect(pass.get("unsorted.soak")).toMatchObject({ gating: true, within: true });
    expect(pass.get("shape.soak.meanDepth")).toMatchObject({ gating: true, within: true });
    const undecided = lines(
      style({
        ...gated,
        "style-shape": { gating: true, status: "review", value: "tree never grouped" }
      }),
      { shapeGating: true }
    );
    expect(undecided.get("shape.soak.meanDepth")).toMatchObject({
      status: "missing",
      gating: true
    });
    expect(undecided.get("shape.soak.meanDepth")?.reason).toContain("tree never grouped");
    const failing = lines(
      style({
        "style-shape": {
          gating: true,
          status: "fail",
          data: { meanDepth: 5.2, fanOutInTarget: 0.5, singleChildChains: 1, internalNodes: 9 }
        }
      }),
      { shapeGating: true }
    );
    expect(failing.get("shape.soak.meanDepth")).toMatchObject({ value: 5.2, within: false });
    expect(failing.get("shape.soak.fanOutInTarget")).toMatchObject({ value: 50, within: false });
    expect(failing.get("shape.soak.singleChildChains")).toMatchObject({ value: 1, within: false });
  });

  it("is MISSING with no gating under 50 items: the target does not apply, so it cannot redden a run", () => {
    const l = lines(
      style({ "style-unsorted": { gating: true, status: "n/a", data: { items: 12 } } }),
      { shapeGating: true }
    );
    expect(l.get("unsorted.soak")).toMatchObject({
      status: "missing",
      gating: false,
      reason: "target does not apply under 50 items",
      detail: { items: 12 }
    });
  });

  it("is MISSING for a tree with no internal node (no fan-out share)", () => {
    const l = lines(
      style({
        "style-shape": {
          data: { meanDepth: 0.4, fanOutInTarget: null, singleChildChains: 0, internalNodes: 0 }
        }
      })
    );
    expect(l.get("shape.soak.fanOutInTarget")).toMatchObject({ status: "missing" });
    expect(l.get("shape.soak.meanDepth")?.status).toBe("measured");
  });
});

describe("the producer's real shape", () => {
  const fixture = async (name: string) =>
    JSON.parse(await readFile(join(import.meta.dirname, "fixtures", name), "utf8")) as unknown;

  it("parses a report with every extra field the producer writes, and reads the same lines", async () => {
    const report = await fixture("soak-style-report-full.json");
    expect(soakStyleReportSchema.safeParse(report).success).toBe(true);
    const parsed = parseSoakStyleReport(report);
    if (!("facts" in parsed)) throw new Error(parsed.problem);
    expect(parsed.facts.shape).toMatchObject({ internalNodes: 40, meanDepth: 3.4 });
    expect(parsed.facts.e1).toMatchObject({
      blocked: 0,
      lockEvents: 0,
      exposure: 170,
      firstFailureAt: null
    });
    const l = lines(report);
    for (const id of ["undoDrill", "e1.blocked", "jobs.stuck", "quarantine.share"])
      expect(l.get(id), id).toMatchObject({ status: "measured", within: true, gating: true });
    expect(l.get("unsorted.soak")).toMatchObject({ value: 0.4, gating: false });
    expect(l.get("shape.soak.fanOutInTarget")).toMatchObject({ value: 86 });
    expect(l.get("naming.reasksBy.quality")).toMatchObject({ value: 5 });
    expect(l.get("naming.rejectedFirst.duplicate")).toMatchObject({ value: 3 });
    expect([...l.values()].filter((line) => line.status === "missing")).toEqual([]);
  });

  it("reads host-sleep as review with no data: every would-pass gating line is missing", async () => {
    const report = await fixture("soak-style-report-sleep-review.json");
    const l = lines(report);
    for (const id of ["undoDrill", "e1.blocked", "jobs.stuck", "quarantine.share"]) {
      expect(l.get(id), id).toMatchObject({ status: "missing", value: null, gating: true });
      expect(l.get(id)?.reason, id).toContain("host-sleep review");
    }
    expect(l.get("soakStyle.hostSleeps")).toMatchObject({ status: "missing" });
    // Nothing is left as a pass.
    expect([...l.values()].some((line) => line.gating && line.within === true)).toBe(false);
  });

  it("reads a small tree as the producer writes it: no share, only items, and never gating", () => {
    // Under 50 items the producer sends { items } and no share, and its check is `n/a`.
    for (const gating of [false, true]) {
      const l = lines(style({ "style-unsorted": { gating, status: "n/a", data: { items: 12 } } }), {
        shapeGating: gating
      });
      expect(l.get("unsorted.soak"), String(gating)).toMatchObject({
        status: "missing",
        gating: false,
        reason: "target does not apply under 50 items",
        detail: { items: 12 }
      });
    }
  });
});

describe("whose report it is", () => {
  const allMissing = (report: unknown, reason: string) => {
    const l = soakStyleLines(parseSoakStyleReport(report), options);
    expect(l.length).toBeGreaterThan(10);
    for (const line of l) {
      expect(line, line.id).toMatchObject({ status: "missing", value: null, within: null });
      expect(line.reason, line.id).toContain(reason);
    }
  };

  it("refuses another run, another profile, and a report older than the run's start", () => {
    allMissing(
      style({}, { run: "nightly2h-I00" }),
      'is of run "nightly2h-I00", not "nightly2h-I01"'
    );
    allMissing(style({}, { profile: "env-c" }), 'is of profile "env-c", not "env-g-local-m2b"');
    allMissing(style({}, { generatedAt: "2026-11-26T23:00:00.000Z" }), "before the run started");
  });

  it("refuses the old format as a soak-style report (the F4 soak7-tail2 report)", async () => {
    const old = JSON.parse(
      await readFile(
        join(import.meta.dirname, "fixtures", "soak7-tail2-report-old-format.json"),
        "utf8"
      )
    );
    expect(old.checks.map((entry: { id: string }) => entry.id)).toContain("jobs-stuck");
    allMissing(old, "not a soak-style report");
  });

  it("keeps the shape lines' gating at the plan's flag even when everything is missing", () => {
    const l = byId(soakStyleLines({ problem: "x" }, { ...options, shapeGating: true }));
    expect(l.get("unsorted.soak")?.gating).toBe(true);
    expect(l.get("jobs.stuck")?.gating).toBe(true);
    expect(l.get("e1.exposure")?.gating).toBe(false);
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
    await mkdir(join(directory, "run"), { recursive: true });
    await writeFile(join(directory, "run", "report.json"), JSON.stringify(style()));
    const l = byId(await readSoakStyleLines(join(directory, "run", "report.json"), options));
    expect(l.get("quarantine.share")?.status).toBe("measured");

    const absent = await readSoakStyleLines(join(directory, "absent.json"), options);
    expect(absent[0]?.reason).toBe("the soak-style report was not found");
    await writeFile(join(directory, "broken.json"), "{ nope");
    expect((await readSoakStyleLines(join(directory, "broken.json"), options))[0]?.reason).toBe(
      "the soak-style report is not valid JSON"
    );
    await writeFile(join(directory, "other.json"), JSON.stringify({ checks: "none" }));
    expect((await readSoakStyleLines(join(directory, "other.json"), options))[0]?.reason).toContain(
      "not a soak-style report"
    );
  });
});
