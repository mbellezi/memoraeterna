// Negative control "out of bar" (exit-runs.md 8): a gating KPI measured out of its bar fails its unit
// (U5) and turns the run red (rule 3).
import { describe, expect, it } from "vitest";

import { commitA, recordFixture } from "../test-fixtures.ts";
import { recomputeRecord } from "../verdict.ts";
import { fixture } from "./support.ts";

const control = fixture<{
  runId: string;
  kpi: string;
  unit: string;
  value: number;
  within: boolean;
}>("out-of-bar.json");

describe("negative control: out of bar", () => {
  it("fails the unit (U5) and turns the run red", () => {
    const record = recordFixture({
      runId: control.runId,
      commit: commitA,
      kpis: { [control.kpi]: { value: control.value, within: control.within } }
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
      kpis: { [control.kpi]: { value: 9.5, within: true } }
    });
    expect(recomputeRecord(record).verdict).toBe("green");
  });
});
