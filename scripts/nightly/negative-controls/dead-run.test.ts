// Negative control "dead run" (exit-runs.md 8, 3.4): a run that died after a step started, recovered,
// is red by rule 1, and its line is appended to the run log.
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { readRunLog, recover, runLogName, writeProgress, type Progress } from "../runlog.ts";
import { fixture } from "./support.ts";

const control = fixture<{ progress: Progress; lock: string }>("dead-run.json");
let logDir: string;

beforeEach(async () => {
  logDir = await mkdtemp(join(tmpdir(), "nightly-control-dead-"));
});

afterEach(async () => {
  await rm(logDir, { recursive: true, force: true });
});

describe("negative control: dead run", () => {
  it("recovers red, rule 1, and removes the run's lock line", async () => {
    await writeProgress(join(logDir, control.progress.runId), control.progress);
    const lockPath = join(logDir, "LOCAL_MODEL_BUSY");
    await writeFile(lockPath, control.lock);
    const startedMs = Date.parse(control.progress.startedAt);
    const result = await recover({
      runId: control.progress.runId,
      logDir,
      lockPath,
      runnerWorktree: "/w/memoraeterna-f6-nightly",
      processes: {
        rows: () => [],
        isAlive: () => false,
        signal: () => {
          throw new Error("the control has no process to signal");
        },
        sleep: async () => undefined
      },
      bootTimeMs: startedMs + 3_600_000,
      selfPid: 1,
      now: () => startedMs + 4 * 3_600_000
    });
    expect(result.line).toMatchObject({ verdict: "red", rule: 1, recovered: true });
    expect(result.line.reasons[0]).toContain("firstrun");
    expect(readRunLog(join(logDir, runLogName)).lines).toEqual([result.line]);
    await expect(readFile(lockPath, "utf8")).rejects.toThrow();
  });
});
