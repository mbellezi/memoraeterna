// Negative control "stall" (exit-runs.md 8, 3.1): a stall is not a host event, so it gives no h*, and a
// failure after it is red (rule 3), never inconclusive.
import { describe, expect, it } from "vitest";

import { createSleepDetector } from "../host.ts";
import { commitA, recordFixture } from "../test-fixtures.ts";
import { recomputeRecord } from "../verdict.ts";
import { fixture } from "./support.ts";

const control = fixture<{
  stallMinutes: number;
  stall: Record<string, unknown>;
  failingUnit: string;
  failure: Record<string, unknown>;
}>("stall.json");

describe("negative control: stall", () => {
  it("the heartbeat sees no sleep when both clocks advance through the stall", () => {
    const clock = { wall: Date.parse(control.stall.at as string), mono: 0 };
    const detector = createSleepDetector({ wall: () => clock.wall, monotonic: () => clock.mono });
    clock.wall += control.stallMinutes * 60_000;
    clock.mono += control.stallMinutes * 60_000;
    expect(detector.beat()).toBeNull();
  });

  it("gives no h*, and the failure after it is red", () => {
    const record = recordFixture({
      runId: "X-01",
      commit: commitA,
      units: { [control.failingUnit]: control.failure }
    });
    record.stalls = [control.stall];
    const result = recomputeRecord(record);
    expect(result.hStarMs).toBeNull();
    expect(result).toMatchObject({ verdict: "red", rule: 3 });
  });
});
