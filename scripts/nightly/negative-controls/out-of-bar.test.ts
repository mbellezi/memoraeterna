// Negative control "out of bar" (exit-runs.md 8): a gating KPI measured out of its bar fails its unit
// (U5) and turns the run red (rule 3). The value goes through the collector (`measured`), which
// judges it against the table's bar; the control never sets `within` itself (S16).
import { describe, expect, it } from "vitest";

import { measured } from "../../kpi/lines.ts";
import { commitA, recordFixture } from "../test-fixtures.ts";
import { recomputeRecord } from "../verdict.ts";
import { fixture } from "./support.ts";

const control = fixture<{
  runId: string;
  kpi: string;
  unit: string;
  value: number;
  inBarValue: number;
}>("out-of-bar.json");

describe("negative control: out of bar", () => {
  it("the collector judges the value out of the table's bar", () => {
    const context = { step: "firstrun", profile: "fr2" };
    expect(measured(control.kpi, control.value, context)).toMatchObject({
      bar: "<=10",
      within: false
    });
    expect(measured(control.kpi, control.inBarValue, context).within).toBe(true);
  });

  it("fails the unit (U5) and turns the run red", () => {
    const record = recordFixture({
      runId: control.runId,
      commit: commitA,
      values: { [control.kpi]: control.value }
    });
    const result = recomputeRecord(record);
    expect(result.units.find((unit) => unit.id === control.unit)).toMatchObject({
      row: "U5",
      outcome: "fail"
    });
    expect(result).toMatchObject({ verdict: "red", rule: 3 });
  });

  it("is green with the same KPI in bar (the control fails only through the bar)", () => {
    const record = recordFixture({
      runId: control.runId,
      commit: commitA,
      values: { [control.kpi]: control.inBarValue }
    });
    expect(recomputeRecord(record).verdict).toBe("green");
  });
});
