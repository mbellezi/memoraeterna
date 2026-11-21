// Negative control "stall" (exit-runs.md 8, 3.1): a stall is not a host event, so it gives no h*, and a
// failure after it is red (rule 3), never inconclusive. The verdict depends on the stall (S16): the
// same interval, read by the heartbeat as a sleep (the monotonic clock stopped), makes the same
// failure inconclusive.
import { describe, expect, it } from "vitest";

import { createSleepDetector, type SleepEvent } from "../host.ts";
import { commitA, recordFixture } from "../test-fixtures.ts";
import { recomputeRecord } from "../verdict.ts";
import { fixture } from "./support.ts";

const control = fixture<{
  stallMinutes: number;
  stall: Record<string, unknown>;
  failingUnit: string;
  failure: Record<string, unknown>;
}>("stall.json");

/** The heartbeat across the control's interval: the monotonic clock advancing with the wall (a stall) or not (a sleep). */
function beatAcross(monotonicAdvances: boolean): SleepEvent | null {
  const clock = { wall: Date.parse(control.stall.at as string), mono: 0 };
  const detector = createSleepDetector({ wall: () => clock.wall, monotonic: () => clock.mono });
  clock.wall += control.stallMinutes * 60_000;
  if (monotonicAdvances) clock.mono += control.stallMinutes * 60_000;
  return detector.beat();
}

function verdictAfter(event: SleepEvent | null) {
  const record = recordFixture({
    runId: "X-01",
    commit: commitA,
    units: { [control.failingUnit]: control.failure },
    hostEvents:
      event === null
        ? []
        : [{ kind: event.kind, at: new Date(event.atMs).toISOString(), evidence: event.evidence }]
  });
  record.stalls = [control.stall];
  return recomputeRecord(record);
}

describe("negative control: stall", () => {
  it("the heartbeat sees no sleep when both clocks advance through the stall", () => {
    expect(beatAcross(true)).toBeNull();
  });

  it("gives no h*, and the failure after it is red", () => {
    const result = verdictAfter(beatAcross(true));
    expect(result.hStarMs).toBeNull();
    expect(result).toMatchObject({ verdict: "red", rule: 3 });
  });

  it("the same interval read as a sleep gives h* at its start, and the same failure is inconclusive", () => {
    const sleep = beatAcross(false);
    expect(sleep).toMatchObject({ kind: "sleep", atMs: Date.parse(control.stall.at as string) });
    const result = verdictAfter(sleep);
    expect(result).toMatchObject({ verdict: "inconclusive", rule: 4, hStarMs: sleep?.atMs });
  });
});
