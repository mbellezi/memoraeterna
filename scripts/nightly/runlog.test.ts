import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { c1Processes, c1Refusals, heartbeatMs, type HostProcess } from "./host.ts";
import {
  appendRunLine,
  decideSoakStyleShapeGating,
  exitPassed,
  gateX,
  leftoverSet,
  logLockHolder,
  runWindowsFromLog,
  loadRunFolders,
  logLockSuffix,
  readProgress,
  readRunLog,
  recover,
  RecoverAmbiguityError,
  registeredFromLog,
  registeredPart,
  repairTornTail,
  RunLogError,
  runLogName,
  soakStyleShapeGatingFromRecord,
  startRefusals,
  tornName,
  validateLine,
  writeJsonByRename,
  writeProgress,
  type Progress,
  type ProcessApi,
  type RecoverOptions,
  type RegisteredAtI01,
  type RunLogLine
} from "./runlog.ts";
import {
  commitA,
  commitB,
  commitI01,
  isoAt,
  minute,
  planFixture,
  planStepIds,
  progressFixture,
  recordFixture,
  t0,
  type RecordOptions
} from "./test-fixtures.ts";
import { canonicalJson, recomputeRecord, type PlanJson, type Verdict } from "./verdict.ts";

let logDir: string;
let logPath: string;

beforeEach(async () => {
  logDir = await mkdtemp(join(tmpdir(), "nightly-runlog-"));
  logPath = join(logDir, runLogName);
});

afterEach(async () => {
  await rm(logDir, { recursive: true, force: true });
});

const kindOf = (id: string) =>
  id.startsWith("X-") ? "exit" : id.startsWith("F7-") ? "f7" : "informational";

/** A line without a record behind it (for exitPassed, which reads lines only). */
function bareLine(id: string, commit: string, verdict: Verdict): RunLogLine {
  const rule = verdict === "green" ? 5 : verdict === "red" ? 3 : 4;
  return {
    id,
    kind: kindOf(id) as RunLogLine["kind"],
    commit,
    startedAt: isoAt(0),
    endedAt: isoAt(400),
    verdict,
    rule,
    reasons: [],
    recovered: false,
    record: `${id}/run.json`,
    recordSha256: "0".repeat(64)
  };
}

const i01Plan = () => planFixture({ soakStyleShapeGating: null });

/**
 * Writes a record (its verdict recomputed, unless forced), the progress a run of it wrote (every
 * started step; none for a refused run), and appends its line.
 */
async function logRun(
  options: RecordOptions,
  extra: {
    force?: { verdict: Verdict; rule: 1 | 2 | 3 | 4 | 5 };
    edit?: (record: Record<string, unknown>) => void;
    progress?: Progress | null;
  } = {}
): Promise<RunLogLine> {
  const record = recordFixture(options);
  extra.edit?.(record);
  const result = recomputeRecord(record);
  record.verdict = extra.force?.verdict ?? result.verdict;
  record.rule = extra.force?.rule ?? result.rule;
  record.reasons = result.reasons;
  const folder = join(logDir, options.runId);
  const sha = await writeJsonByRename(join(folder, "run.json"), record);
  const progress =
    extra.progress !== undefined
      ? extra.progress
      : options.refused
        ? null
        : progressFixture(options.runId, planStepIds(options.plan ?? planFixture()), {
            commit: options.commit
          });
  if (progress !== null) await writeProgress(folder, progress);
  const line: RunLogLine = {
    id: options.runId,
    kind: record.kind as RunLogLine["kind"],
    commit: options.commit,
    startedAt: isoAt(0),
    endedAt: isoAt(400),
    verdict: record.verdict as Verdict,
    rule: record.rule as RunLogLine["rule"],
    reasons: result.reasons,
    recovered: false,
    record: `${options.runId}/run.json`,
    recordSha256: sha
  };
  appendRunLine(logPath, line);
  return line;
}

/** I-01 on its own commit: the informational run whose record registers the flag and the bars. */
const logI01 = () => logRun({ runId: "I-01", commit: commitI01, plan: i01Plan() });
const registered = (): RegisteredAtI01 =>
  registeredFromLog(i01Plan(), readRunLog(logPath), loadRunFolders(logDir));
const gate = (overrides: Partial<RegisteredAtI01> = {}) =>
  gateX(readRunLog(logPath), loadRunFolders(logDir), commitA, { ...registered(), ...overrides });
const failedChecks = (result: ReturnType<typeof gateX>) =>
  Object.entries(result.checks)
    .filter(([, check]) => !check.ok)
    .map(([id]) => id);
const otherProvisioning = { node_modules: "9".repeat(64), mlxHelper: { sha256: "3".repeat(64) } };

describe("the run log's lines", () => {
  it("appends one complete line per run and reads it back", async () => {
    const line = await logRun({ runId: "X-01", commit: commitA });
    const text = await readFile(logPath, "utf8");
    expect(text.endsWith("\n")).toBe(true);
    expect(text.split("\n")).toHaveLength(2);
    expect(readRunLog(logPath)).toEqual({ lines: [line], torn: null });
  });

  it("writes a run's line once", async () => {
    const line = await logRun({ runId: "X-01", commit: commitA });
    expect(() => appendRunLine(logPath, line)).toThrow(/already has its line/u);
  });

  it("refuses a malformed line: a rule that is not its verdict's, an extra field, a short sha", () => {
    const line = bareLine("X-01", commitA, "green");
    expect(() => validateLine({ ...line, rule: 3 })).toThrow(RunLogError);
    expect(() => validateLine({ ...line, streak: 2 })).toThrow(RunLogError);
    expect(() => validateLine({ ...line, commit: "abc1234" })).toThrow(RunLogError);
    expect(() => validateLine({ ...line, kind: "informational" })).toThrow(RunLogError);
    expect(() => validateLine({ ...line, record: "X-02/run.json" })).toThrow(RunLogError);
  });

  it("treats an edited complete line as an error, not as torn", async () => {
    await writeFile(
      logPath,
      `${JSON.stringify(bareLine("X-01", commitA, "green"))}\n{"id": "X-02"\n`
    );
    expect(() => readRunLog(logPath)).toThrow(RunLogError);
  });

  it("reads CRLF lines", async () => {
    const one = bareLine("X-01", commitA, "green");
    const two = bareLine("X-02", commitA, "red");
    await writeFile(logPath, `${JSON.stringify(one)}\r\n${JSON.stringify(two)}\r\n`);
    expect(readRunLog(logPath)).toEqual({ lines: [one, two], torn: null });
  });

  it("S12: refuses to append while the log lock is held, and leaves the lock alone", async () => {
    await writeFile(`${logPath}${logLockSuffix}`, "pid 1 2026-12-03T00:00:00.000Z\n");
    expect(() =>
      appendRunLine(logPath, bareLine("X-01", commitA, "green"), { isAlive: () => true })
    ).toThrow(/is held/u);
    expect(await readFile(`${logPath}${logLockSuffix}`, "utf8")).toContain("pid 1");
    expect(readRunLog(logPath).lines).toEqual([]);
  });
});

describe("the torn-line rule", () => {
  it("reads a torn last line apart, refuses to append after it, moves it to runs.torn, then appends", async () => {
    const good = JSON.stringify(bareLine("X-01", commitA, "green"));
    const tornBytes = Buffer.concat([
      Buffer.from('{"id":"X-02","reasons":["caf'),
      Buffer.from("é", "utf8").subarray(0, 1)
    ]);
    await writeFile(logPath, Buffer.concat([Buffer.from(`${good}\n`), tornBytes]));
    const read = readRunLog(logPath);
    expect(read.lines.map((line) => line.id)).toEqual(["X-01"]);
    expect(read.torn).not.toBeNull();
    expect(() => appendRunLine(logPath, bareLine("X-03", commitA, "green"))).toThrow(/torn/u);

    expect(repairTornTail(logPath)).toMatchObject({ action: "moved" });
    expect(await readFile(logPath, "utf8")).toBe(`${good}\n`);
    expect(await readFile(join(logDir, tornName))).toEqual(
      Buffer.concat([tornBytes, Buffer.from("\n")])
    );
    expect(repairTornTail(logPath)).toEqual({ action: "none" });
    appendRunLine(logPath, bareLine("X-03", commitA, "green"));
    expect(readRunLog(logPath).lines.map((line) => line.id)).toEqual(["X-01", "X-03"]);
  });

  it("S5: a complete valid line lacking only its newline is kept, and gets the newline", async () => {
    const red = JSON.stringify(bareLine("X-02", commitA, "red"));
    await writeFile(logPath, `${JSON.stringify(bareLine("X-01", commitA, "green"))}\n${red}`);
    expect(repairTornTail(logPath)).toEqual({ action: "newline-added", id: "X-02" });
    expect(readRunLog(logPath).lines.map((line) => line.verdict)).toEqual(["green", "red"]);
    await expect(readFile(join(logDir, tornName))).rejects.toThrow();
  });

  it("a log with only a torn line reads as no line", async () => {
    await writeFile(logPath, '{"id":"X-0');
    expect(readRunLog(logPath)).toEqual({ lines: [], torn: '{"id":"X-0' });
  });
});

describe("exitPassed(lines, commit)", () => {
  it("green, inconclusive, green passes", () => {
    const lines = [
      bareLine("X-01", commitA, "green"),
      bareLine("X-02", commitA, "inconclusive"),
      bareLine("X-03", commitA, "green")
    ];
    expect(exitPassed(lines, commitA)).toBe(true);
  });

  it("green, red fails, and stays failed after more greens", () => {
    const lines = [bareLine("X-01", commitA, "green"), bareLine("X-02", commitA, "red")];
    expect(exitPassed(lines, commitA)).toBe(false);
    expect(
      exitPassed(
        [...lines, bareLine("X-03", commitA, "green"), bareLine("X-04", commitA, "green")],
        commitA
      )
    ).toBe(false);
  });

  it("two greens on different commits fail", () => {
    expect(
      exitPassed([bareLine("X-01", commitA, "green"), bareLine("X-02", commitB, "green")], commitA)
    ).toBe(false);
  });

  it("an informational green never counts; an informational red on the commit fails", () => {
    expect(
      exitPassed([bareLine("I-02", commitA, "green"), bareLine("X-01", commitA, "green")], commitA)
    ).toBe(false);
    expect(
      exitPassed(
        [
          bareLine("X-01", commitA, "green"),
          bareLine("X-02", commitA, "green"),
          bareLine("I-04", commitA, "red")
        ],
        commitA
      )
    ).toBe(false);
  });

  it("refuses an abbreviated commit", () => {
    expect(() => exitPassed([], "abc1234")).toThrow(RunLogError);
  });
});

describe("the shape flag (5.1, ruling 7)", () => {
  const i01 = (options: Partial<RecordOptions> = {}) =>
    recordFixture({ runId: "I-01", commit: commitI01, plan: i01Plan(), ...options });

  it("an informational ran record whose soak-style units are done gives it by 5.1's margin", () => {
    expect(soakStyleShapeGatingFromRecord(i01())).toBe(true);
    expect(soakStyleShapeGatingFromRecord(i01({ values: { "shape.soak.meanDepth": 4.06 } }))).toBe(
      false
    );
    expect(soakStyleShapeGatingFromRecord(i01({ values: { "unsorted.soak": 0.019 } }))).toBe(false);
    expect(
      soakStyleShapeGatingFromRecord(
        i01({ values: { "shape.soak.fanOutInTarget": null, "shape.soak.meanDepth": 4.3 } })
      )
    ).toBe(false);
    expect(() =>
      soakStyleShapeGatingFromRecord(recordFixture({ runId: "X-01", commit: commitI01 }))
    ).toThrow(RunLogError);
  });

  it("P13: a refused, recovered or unfinished informational run leaves it undecided (null, never false)", () => {
    expect(
      soakStyleShapeGatingFromRecord(i01({ refused: { condition: "C2", detail: "load" } }))
    ).toBeNull();
    expect(soakStyleShapeGatingFromRecord({ ...i01(), recovered: true })).toBeNull();
    expect(
      soakStyleShapeGatingFromRecord(
        i01({ units: { "soak-style": { state: "failed", exitCode: 1 } } })
      )
    ).toBeNull();
  });

  it("P13b (ruling 7): a done soak-style unit with a shape or Unsorted line missing leaves it undecided", () => {
    expect(
      soakStyleShapeGatingFromRecord(i01({ values: { "shape.soak.meanDepth": null } }))
    ).toBeNull();
    expect(
      soakStyleShapeGatingFromRecord(
        i01({
          patchLines: (lines) =>
            lines.splice(
              lines.findIndex((l) => l.id === "unsorted.soak"),
              1
            )
        })
      )
    ).toBeNull();
  });

  it("the first informational run in log order that decides it wins", async () => {
    await logRun({
      runId: "I-01",
      commit: commitI01,
      plan: i01Plan(),
      refused: { condition: "C2", detail: "load 9" }
    });
    await logRun({
      runId: "I-02",
      commit: commitI01,
      plan: i01Plan(),
      units: { "soak-style": { state: "failed", exitCode: 1 } }
    });
    await logRun({
      runId: "I-03",
      commit: commitI01,
      plan: i01Plan(),
      values: { "shape.soak.meanDepth": 4.3 }
    });
    await logRun({ runId: "I-04", commit: commitI01, plan: i01Plan() });
    expect(decideSoakStyleShapeGating(readRunLog(logPath), loadRunFolders(logDir))).toEqual({
      value: false,
      decidedBy: "I-03",
      unreadable: []
    });
    expect(registered()).toEqual({
      plan: i01Plan(),
      soakStyleShapeGating: false,
      unreadable: []
    });
  });
});

describe("gateX(log, folders, commit, registeredAtI01)", () => {
  beforeEach(async () => {
    await logI01();
  });

  it("passes two greens of the commit with one provisioning, recomputed records and I-01's registered values", async () => {
    await logRun({ runId: "X-01", commit: commitA });
    await logRun({ runId: "X-02", commit: commitA });
    const result = gate();
    expect(failedChecks(result)).toEqual([]);
    expect(result.passed).toBe(true);
  });

  it("(a) fails with one green", async () => {
    await logRun({ runId: "X-01", commit: commitA });
    expect(failedChecks(gate())).toEqual(expect.arrayContaining(["a", "c"]));
  });

  it("(e) fails on a run folder of the commit without its line, its kind from its id (P24), and on a folder it cannot read", async () => {
    await logRun({ runId: "X-01", commit: commitA });
    await logRun({ runId: "X-02", commit: commitA });
    await writeProgress(join(logDir, "X-03"), progressFixture("X-03", ["static"]));
    await writeProgress(join(logDir, "I-07"), progressFixture("I-07", []));
    await mkdir(join(logDir, "X-04"));
    const result = gate();
    expect(failedChecks(result)).toEqual(["e"]);
    expect(result.checks.e.reasons).toEqual([
      expect.stringContaining("I-07 (informational): a run folder of the commit without its line"),
      expect.stringContaining("X-03 (exit): a run folder of the commit without its line"),
      expect.stringContaining("X-04 (exit): a run folder whose commit cannot be read")
    ]);
  });

  it("P15: a progress.json naming another run is unreadable for its folder", async () => {
    await logRun({ runId: "X-01", commit: commitA });
    await logRun({ runId: "X-02", commit: commitA });
    await mkdir(join(logDir, "X-03"));
    await writeFile(
      join(logDir, "X-03", "progress.json"),
      JSON.stringify(progressFixture("X-09", []))
    );
    const folder = loadRunFolders(logDir).find((entry) => entry.runId === "X-03");
    expect(folder).toMatchObject({
      progress: null,
      progressError: expect.stringContaining("names X-09")
    });
    expect(gate().checks.e.reasons).toEqual([
      expect.stringContaining("X-03 (exit): a run folder whose commit cannot be read")
    ]);
  });

  it("(d) fails on two greens with different provisioning records", async () => {
    await logRun({ runId: "X-01", commit: commitA });
    await logRun({ runId: "X-02", commit: commitA, provisioned: otherProvisioning });
    expect(failedChecks(gate())).toEqual(["d"]);
  });

  it("(d) accepts the pair after a re-provisioning (restart of the pair)", async () => {
    await logRun({ runId: "X-01", commit: commitA });
    await logRun({ runId: "X-02", commit: commitA, provisioned: otherProvisioning });
    await logRun({ runId: "X-03", commit: commitA, provisioned: otherProvisioning });
    expect(gate().passed).toBe(true);
  });

  it("P20 (ruling 8): A, B, A has no pair: a line of another provisioning lies between the two A greens", async () => {
    await logRun({ runId: "X-01", commit: commitA });
    await logRun({ runId: "X-02", commit: commitA, provisioned: otherProvisioning });
    await logRun({ runId: "X-03", commit: commitA });
    expect(failedChecks(gate())).toEqual(["d"]);
  });

  it("(f) fails on any red line of any kind on the commit", async () => {
    await logRun({ runId: "X-01", commit: commitA });
    await logRun({ runId: "X-02", commit: commitA });
    await logRun({
      runId: "I-05",
      commit: commitA,
      units: { j1: { state: "failed", exitCode: 1 } }
    });
    const result = gate();
    expect(failedChecks(result)).toEqual(expect.arrayContaining(["a", "f"]));
    expect(result.checks.f.reasons[0]).toContain("I-05 (informational) is red");
  });

  it("(f) a red line on another commit does not count", async () => {
    await logRun({
      runId: "I-05",
      commit: commitB,
      units: { j1: { state: "failed", exitCode: 1 } }
    });
    await logRun({ runId: "X-01", commit: commitA });
    await logRun({ runId: "X-02", commit: commitA });
    expect(gate().passed).toBe(true);
  });

  it("P23: a refused run's record without a plan recomputes in (b)", async () => {
    await logRun({ runId: "X-01", commit: commitA });
    await logRun(
      { runId: "X-02", commit: commitA, refused: { condition: "C7", detail: "?? stray.txt" } },
      { edit: (record) => Object.assign(record, { plan: null, steps: [], kpis: [] }) }
    );
    await logRun({ runId: "X-03", commit: commitA });
    expect(failedChecks(gate())).toEqual([]);
  });

  it("(b) fails on a line whose verdict its record does not recompute", async () => {
    await logRun({ runId: "X-01", commit: commitA });
    await logRun(
      { runId: "X-02", commit: commitA, units: { j1: { state: "failed", exitCode: 1 } } },
      { force: { verdict: "green", rule: 5 } }
    );
    const result = gate();
    expect(failedChecks(result)).toContain("b");
    expect(result.checks.b.reasons[0]).toContain("its record gives red (rule 3)");
  });

  it("(b) fails when the record is not the one the line names (sha256)", async () => {
    await logRun({ runId: "X-01", commit: commitA });
    await logRun({ runId: "X-02", commit: commitA });
    const path = join(logDir, "X-02", "run.json");
    await writeFile(path, (await readFile(path, "utf8")).replace('"zone": "-03"', '"zone": "+00"'));
    expect(failedChecks(gate())).toContain("b");
  });

  it("S7: (b) fails when a ran record's started steps are not its progress.json's, or a refused run's progress names steps", async () => {
    await logRun({ runId: "X-01", commit: commitA });
    await logRun(
      { runId: "X-02", commit: commitA },
      { progress: progressFixture("X-02", ["static", "firstrun"], { commit: commitA }) }
    );
    await logRun(
      { runId: "X-03", commit: commitA, refused: { condition: "C2", detail: "load 9" } },
      { progress: progressFixture("X-03", ["static"], { commit: commitA }) }
    );
    const result = gate();
    expect(result.checks.b.reasons).toEqual([
      expect.stringContaining("X-02: started steps"),
      expect.stringContaining("X-03: a refused run whose progress.json names started steps")
    ]);
  });

  it("P12: a red line torn at the tail fails (b) and (e); repaired, it stays and fails (f)", async () => {
    await logRun({ runId: "X-01", commit: commitA });
    await logRun({ runId: "X-02", commit: commitA });
    const red = await logRun({
      runId: "X-03",
      commit: commitA,
      units: { j1: { state: "failed", exitCode: 1 } }
    });
    const text = await readFile(logPath, "utf8");
    await writeFile(logPath, text.slice(0, -1));
    expect(readRunLog(logPath).torn).toBe(JSON.stringify(red));
    expect(failedChecks(gate())).toEqual(expect.arrayContaining(["b", "e"]));
    expect(repairTornTail(logPath)).toEqual({ action: "newline-added", id: "X-03" });
    expect(failedChecks(gate())).toEqual(["a", "f"]);
  });

  it("(b) fails on two lines with one id", async () => {
    await logRun({ runId: "X-01", commit: commitA });
    await logRun({ runId: "X-02", commit: commitA });
    const read = readRunLog(logPath);
    const result = gateX(
      { lines: [...read.lines, read.lines[1]!], torn: null },
      loadRunFolders(logDir),
      commitA,
      registered()
    );
    expect(result.checks.b.reasons).toEqual([
      expect.stringContaining("X-01 has more than one line")
    ]);
  });

  it("(c) fails when a green's record built another commit", async () => {
    await logRun({ runId: "X-01", commit: commitA });
    await logRun(
      { runId: "X-02", commit: commitA },
      { edit: (record) => Object.assign(record.observed as object, { commit: commitB }) }
    );
    expect(failedChecks(gate())).toEqual(["c"]);
  });

  const variants: [string, (plan: PlanJson) => void][] = [
    ["a step's gating flag", (plan) => Object.assign(plan.steps[3]!, { gating: true })],
    ["a timing flag", (plan) => Object.assign(plan.steps[2]!, { timing: true })],
    [
      "a fatal-job declaration",
      (plan) => Object.assign(plan.steps[2]!, { fatalJobs: ["topic-naming"] })
    ],
    ["a gating step id", (plan) => Object.assign(plan.steps[2]!, { id: "j1b" })],
    ["a profile", (plan) => Object.assign(plan.steps[2]!, { profile: "env-c" })],
    ["a KPI key's profile", (plan) => Object.assign(plan.steps[2]!.kpis[0]!, { profile: "env-c" })],
    ["a KPI id", (plan) => Object.assign(plan.steps[0]!.kpis[1]!, { id: "jidle.uncaused" })],
    [
      "a gating unit",
      (plan) => Object.assign(plan.steps[1]!.kpis[1]!, { gatingUnit: "firstrun.replay1" })
    ],
    [
      "the units of a gating step",
      (plan) =>
        Object.assign(plan.steps[1]!, {
          units: ["firstrun.replay1"],
          longestInformationalMs: { "firstrun.replay1": 10 * minute },
          kpis: plan.steps[1]!.kpis.slice(0, 1)
        })
    ],
    ["hardEndOverrunFactor", (plan) => Object.assign(plan, { hardEndOverrunFactor: 2 })]
  ];

  it.each(variants)("(g) fails on %s that differs from I-01's commit", async (_name, change) => {
    const plan = planFixture();
    change(plan);
    await logRun({ runId: "X-01", commit: commitA, plan, values: { "jidle.uncaused": 0 } });
    await logRun({ runId: "X-02", commit: commitA, plan, values: { "jidle.uncaused": 0 } });
    const result = gate();
    expect(failedChecks(result)).toEqual(["g"]);
  });

  it("P32 (F5): I-01's partial record (it lacks the cmdk.p95 line) does not fail (g): bars come from the table", async () => {
    await rm(logPath);
    await rm(join(logDir, "I-01"), { recursive: true });
    await logRun({
      runId: "I-01",
      commit: commitI01,
      plan: i01Plan(),
      patchLines: (lines) =>
        lines.splice(
          lines.findIndex((line) => line.id === "cmdk.p95"),
          1
        )
    });
    await logRun({ runId: "X-01", commit: commitA });
    await logRun({ runId: "X-02", commit: commitA });
    expect(failedChecks(gate())).toEqual([]);
  });

  it("the logged runs' windows: a line's start and end; a folder without a line, its start to a heartbeat after its last", async () => {
    await logRun({ runId: "X-01", commit: commitA });
    await writeProgress(join(logDir, "X-02"), progressFixture("X-02", ["static"]));
    expect(
      runWindowsFromLog(readRunLog(logPath), loadRunFolders(logDir), {
        liveness: { isAlive: () => false }
      })
    ).toEqual({
      windows: [
        { runId: "I-01", startMs: Date.parse(isoAt(0)), endMs: Date.parse(isoAt(400)) },
        { runId: "X-01", startMs: Date.parse(isoAt(0)), endMs: Date.parse(isoAt(400)) },
        { runId: "X-02", startMs: t0, endMs: Date.parse(isoAt(120)) + heartbeatMs }
      ],
      liveRuns: [],
      deadRuns: [{ runId: "X-02", pid: 812, startedAt: new Date(t0).toISOString() }]
    });
  });

  it("(g) fails on soakStyleShapeGating other than what the records give, and while it is undecided", async () => {
    await logRun({ runId: "X-01", commit: commitA });
    await logRun({ runId: "X-02", commit: commitA });
    const mismatch = gate({ soakStyleShapeGating: false });
    expect(failedChecks(mismatch)).toEqual(["g"]);
    expect(mismatch.checks.g.reasons[0]).toContain(
      "soakStyleShapeGating true, but the records give false"
    );
    const undecided = gate({ soakStyleShapeGating: null });
    expect(undecided.checks.g.reasons[0]).toContain("undecided");
  });

  it("(g) passes when only calibrated values or a step's command, argv, environment or timeout differ", async () => {
    const plan = planFixture({
      registeredLengthMinutes: 455,
      startLoadThreshold: 6,
      minFreeDiskGiB: 66
    });
    Object.assign(plan.steps[1]!, {
      command: "node",
      argv: ["scripts/firstrun-e2e/run.ts", "--replays", "2", "--keep"],
      env: { MEMORA_RELATIONS_DRAIN: "1", NODE_OPTIONS: "--max-old-space-size=8192" },
      timeoutMinutes: 200,
      longestInformationalMs: { "firstrun.replay1": 11 * minute, "firstrun.replay2": 9 * minute }
    });
    Object.assign(plan.steps[2]!, { timeoutMinutes: 45, computes: ["e2e/journeys/j1.spec.ts"] });
    await logRun({ runId: "X-01", commit: commitA, plan });
    await logRun({ runId: "X-02", commit: commitA, plan });
    expect(failedChecks(gate())).toEqual([]);
  });

  it("the registered part leaves out commands, argv, environments, timeouts and calibrated values", () => {
    const part = registeredPart(planFixture());
    expect(Object.keys(part)).toEqual(["steps", "hardEndOverrunFactor"]);
    expect(Object.keys(part.steps.firstrun as object).sort()).toEqual([
      "fatalJobs",
      "gating",
      "kpis",
      "profile",
      "timing",
      "units"
    ]);
  });
});

describe("recover <run-id>", () => {
  const worktree = "/w/memoraeterna-f6-nightly";
  const boot = t0 - 24 * 3_600_000;
  const windowEnd = t0 + 2 * 3_600_000;
  const lockPath = () => join(logDir, "LOCAL_MODEL_BUSY");

  const touch = (path: string, ms: number) => utimes(path, ms / 1000, ms / 1000);

  /** A dead run's folder: its progress written at `windowEnd`. */
  async function deadRun(steps: string[], overrides: Partial<Progress> = {}): Promise<void> {
    await writeProgress(join(logDir, "X-01"), progressFixture("X-01", steps, overrides));
    await touch(join(logDir, "X-01", "progress.json"), windowEnd);
  }

  async function seedLock(text: string): Promise<void> {
    await writeFile(lockPath(), text);
    await touch(lockPath(), windowEnd);
  }

  /**
   * A process table the test controls: a SIGTERM ends a process unless it `survivesTerm`; one in
   * `reusedAfterTerm` comes back under its pid with another start (a pid reuse).
   */
  function fakeProcesses(
    rows: HostProcess[],
    behaviour: { survivesTerm?: number[]; reusedAfterTerm?: number[]; hiddenAlive?: number[] } = {}
  ) {
    const calls: string[] = [];
    let alive = [...rows];
    const api: ProcessApi = {
      rows: () => alive,
      isAlive: (pid) =>
        alive.some((row) => row.pid === pid) || (behaviour.hiddenAlive ?? []).includes(pid),
      signal: (pid, signal) => {
        calls.push(`${signal} ${pid}`);
        if (signal === "SIGTERM" && behaviour.reusedAfterTerm?.includes(pid))
          alive = alive.map((row) =>
            row.pid === pid ? { ...row, startedAtMs: (row.startedAtMs ?? 0) + 5_000 } : row
          );
        else if (signal === "SIGKILL" || !behaviour.survivesTerm?.includes(pid))
          alive = alive.filter((row) => row.pid !== pid);
      },
      sleep: async () => undefined
    };
    return { api, calls };
  }

  const options = (
    processes: ProcessApi,
    overrides: Partial<RecoverOptions> = {}
  ): RecoverOptions => ({
    runId: "X-01",
    logDir,
    lockPath: lockPath(),
    runnerWorktree: worktree,
    processes,
    bootTimeMs: boot,
    selfPid: 5000,
    now: () => t0 + 8 * 3_600_000,
    ...overrides
  });

  const self: HostProcess = {
    pid: 5000,
    ppid: 1,
    startedAtMs: t0 + 7 * 3_600_000,
    command: `${worktree}/node_modules/.bin/tsx scripts/nightly/run.ts recover X-01`
  };

  it("a dead run with a started step: kills C1's leftovers, removes its lock line, appends red rule 1", async () => {
    await deadRun(["static", "firstrun"]);
    await seedLock("nightly:X-01 pid 812 run X-01\n");
    const { api, calls } = fakeProcesses(
      [
        {
          pid: 2000,
          ppid: 1,
          startedAtMs: t0 + minute,
          command: `${worktree}/vendor/sidecars/postgres -D ${worktree}/.cache/x`
        },
        {
          pid: 2001,
          ppid: 1,
          startedAtMs: t0 + minute,
          command: `${worktree}/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron .`
        },
        { pid: 2002, ppid: 2001, startedAtMs: t0 + 2 * minute, command: "/usr/bin/some-helper" },
        { pid: 3000, ppid: 1, startedAtMs: t0, command: "/Users/x/other/thing" },
        { pid: 812, ppid: 1, startedAtMs: t0 + 3_600_000, command: "a pid reused later" },
        self
      ],
      { survivesTerm: [2001] }
    );
    const result = await recover(options(api));
    expect(calls).toEqual(["SIGTERM 2000", "SIGTERM 2001", "SIGTERM 2002", "SIGKILL 2001"]);
    expect(result.lock).toBe("removed");
    await expect(readFile(lockPath(), "utf8")).rejects.toThrow();
    expect(result.line).toMatchObject({
      id: "X-01",
      kind: "exit",
      verdict: "red",
      rule: 1,
      recovered: true,
      record: "X-01/recovered.json"
    });
    expect(readRunLog(logPath).lines).toEqual([result.line]);
    const record = JSON.parse(await readFile(join(logDir, "X-01", "recovered.json"), "utf8"));
    expect(record).toMatchObject({
      recovered: true,
      startedStep: "firstrun",
      buildInterrupted: false,
      progress: readProgress(join(logDir, "X-01"))
    });
    expect(recomputeRecord(record)).toMatchObject({ verdict: "red", rule: 1 });
    expect(await readdir(logDir)).not.toContain(`${runLogName}${logLockSuffix}`);
  });

  it("ruling 6: a runner that died with its build started is red; without a step or build, inconclusive", async () => {
    await deadRun([], { build: "started" });
    const red = await recover(options(fakeProcesses([]).api));
    expect(red.line).toMatchObject({ verdict: "red", rule: 1 });
    expect(
      JSON.parse(await readFile(join(logDir, "X-01", "recovered.json"), "utf8"))
    ).toMatchObject({
      buildInterrupted: true,
      startedStep: null
    });
  });

  it("a dead run without a started step is inconclusive no-step-started, and leaves a foreign lock alone", async () => {
    await deadRun([]);
    await seedLock("journeys:r9 pid 1 run r9\n");
    const result = await recover(options(fakeProcesses([]).api, { now: () => t0 + minute }));
    expect(result.line).toMatchObject({ verdict: "inconclusive", rule: 2, recovered: true });
    expect(result.line.reasons[0]).toContain("no-step-started");
    expect(result.lock).toBe("not-ours");
    expect(await readFile(lockPath(), "utf8")).toBe("journeys:r9 pid 1 run r9\n");
  });

  it("refuses a run that already has its line, or whose runner or lock holder is live (a pid ps hides included)", async () => {
    await deadRun(["static"]);
    const live = fakeProcesses([
      { pid: 812, ppid: 1, startedAtMs: t0 - 1000, command: "node run.ts" }
    ]);
    await expect(recover(options(live.api))).rejects.toThrow(/runner pid 812 is live/u);
    const hidden = fakeProcesses([], { hiddenAlive: [812] });
    await expect(recover(options(hidden.api))).rejects.toThrow(/runner pid 812 is live/u);
    await seedLock("nightly:X-01 pid 900 run X-01\n");
    const holder = fakeProcesses([{ pid: 900, ppid: 1, startedAtMs: t0 - 1000, command: "node" }]);
    await expect(recover(options(holder.api))).rejects.toThrow(/lock holder pid 900 is live/u);
    expect(live.calls).toEqual([]);
    await recover(options(fakeProcesses([]).api));
    await expect(recover(options(fakeProcesses([]).api))).rejects.toThrow(/already has its line/u);
  });

  it("S7: refuses a progress.json that names another run", async () => {
    await mkdir(join(logDir, "X-01"));
    await writeFile(
      join(logDir, "X-01", "progress.json"),
      JSON.stringify(progressFixture("X-02", []))
    );
    await expect(recover(options(fakeProcesses([]).api))).rejects.toThrow(/names X-02, not X-01/u);
  });

  it("moves a torn last line aside first, then recovers its run", async () => {
    await deadRun(["static"]);
    await writeFile(logPath, '{"id":"X-01","kind":"ex');
    const result = await recover(options(fakeProcesses([]).api));
    expect(result.torn).toEqual({ action: "moved", torn: '{"id":"X-01","kind":"ex' });
    expect(readRunLog(logPath).lines.map((line) => line.id)).toEqual(["X-01"]);
  });

  it("P17: a torn tail that is the run's complete red line is kept, so the run has its line and recover refuses", async () => {
    await deadRun([]);
    const c5 = {
      ...bareLine("X-01", commitA, "red"),
      rule: 1 as const,
      reasons: ["C5: build failed"]
    };
    await writeFile(logPath, JSON.stringify(c5));
    await expect(recover(options(fakeProcesses([]).api))).rejects.toThrow(/already has its line/u);
    expect(readRunLog(logPath)).toEqual({ lines: [c5], torn: null });
    await expect(readFile(join(logDir, "X-01", "recovered.json"))).rejects.toThrow();
  });

  it("S12: refuses while the log lock is held, killing and writing nothing", async () => {
    await deadRun(["static"]);
    // A live appender (pid 2000, alive in the table) holds the log lock.
    await writeFile(`${logPath}${logLockSuffix}`, `pid 2000 ${isoAt(300)}\n`);
    const leftover = fakeProcesses([
      { pid: 2000, ppid: 1, startedAtMs: t0 + minute, command: `${worktree}/bin/x` }
    ]);
    await expect(recover(options(leftover.api))).rejects.toThrow(/is held/u);
    expect(leftover.calls).toEqual([]);
    await expect(readFile(join(logDir, "X-01", "recovered.json"))).rejects.toThrow();
  });

  it.each<[string, HostProcess]>([
    [
      "an unreadable start",
      { pid: 2000, ppid: 1, startedAtMs: null, command: `${worktree}/bin/x` }
    ],
    [
      "a start before the run",
      { pid: 2000, ppid: 1, startedAtMs: t0 - 5_000, command: `${worktree}/bin/x` }
    ],
    [
      "a start after the window",
      {
        pid: 2000,
        ppid: 1,
        startedAtMs: windowEnd + heartbeatMs + 5_000,
        command: `node ${worktree}/scripts/x.ts`
      }
    ]
  ])(
    "B3: a process of the worktree with %s is ambiguous: recover lists it and stops, killing and writing nothing",
    async (_name, row) => {
      await deadRun(["static"]);
      const confirmed: HostProcess = {
        pid: 2100,
        ppid: 1,
        startedAtMs: t0 + minute,
        command: `${worktree}/bin/y`
      };
      const { api, calls } = fakeProcesses([row, confirmed]);
      const error = await recover(options(api)).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(RecoverAmbiguityError);
      expect((error as RecoverAmbiguityError).ambiguous).toEqual([
        expect.stringMatching(/^pid 2000 started /u)
      ]);
      expect((error as RecoverAmbiguityError).pids).toEqual([2000]);
      expect(calls).toEqual([]);
      expect(readRunLog(logPath).lines).toEqual([]);
      await expect(readFile(join(logDir, "X-01", "recovered.json"))).rejects.toThrow();
    }
  );

  it("P8: an editor, a pager, tail -f or git naming the worktree is never a leftover", async () => {
    await deadRun(["static"]);
    const rows = [
      `vim ${worktree}/scripts/nightly/run.ts`,
      `less ${worktree}/.cache/f6/nightly/X-01/run.log`,
      `tail -f ${worktree}/.cache/f6/nightly/X-01/run.log`,
      `git -C ${worktree} status`
    ].map((command, index) => ({ pid: 2000 + index, ppid: 1, startedAtMs: t0 + minute, command }));
    const { api, calls } = fakeProcesses(rows);
    const result = await recover(options(api));
    expect(calls).toEqual([]);
    expect(result.killed).toEqual([]);
  });

  it("B3: never SIGKILLs a pid whose start changed after the SIGTERM (a reuse)", async () => {
    await deadRun(["static"]);
    const { api, calls } = fakeProcesses(
      [{ pid: 2000, ppid: 1, startedAtMs: t0 + minute, command: `${worktree}/bin/x` }],
      { reusedAfterTerm: [2000] }
    );
    await recover(options(api));
    expect(calls).toEqual(["SIGTERM 2000"]);
  });

  it("the leftover set: a descendant with an unreadable start is ambiguous", () => {
    const result = leftoverSet({
      rows: [
        { pid: 2000, ppid: 1, startedAtMs: t0 + minute, command: `${worktree}/bin/x` },
        { pid: 2001, ppid: 2000, startedAtMs: null, command: "/usr/bin/helper" }
      ],
      runnerWorktree: worktree,
      selfPid: 5000,
      runStartMs: t0,
      windowEndMs: windowEnd
    });
    expect(result.kill.map((row) => row.pid)).toEqual([2000]);
    expect(result.ambiguous).toEqual([
      {
        row: expect.objectContaining({ pid: 2001 }),
        why: "a descendant of 2000 whose start cannot be read"
      }
    ]);
  });

  it("P33 (F3): a dead step's orphans (Electron with ppid 1, its PostgreSQL, the helper) started after the last progress write are killed while the heartbeat ran", async () => {
    const lastProgress = t0 + 300 * minute;
    await writeProgress(
      join(logDir, "X-01"),
      progressFixture("X-01", ["static", "firstrun", "j1"], {
        heartbeatAt: new Date(lastProgress + 3 * 3_600_000).toISOString()
      })
    );
    await touch(join(logDir, "X-01", "progress.json"), lastProgress);
    const { api, calls } = fakeProcesses([
      {
        pid: 4000,
        ppid: 1,
        startedAtMs: lastProgress + 15_000,
        command: `${worktree}/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron ${worktree}/out/main/index.js`
      },
      {
        pid: 4001,
        ppid: 4000,
        startedAtMs: lastProgress + 18_000,
        command: `${worktree}/vendor/sidecars/postgres/bin/postgres -D ${worktree}/.cache/x`
      },
      {
        pid: 4002,
        ppid: 4001,
        startedAtMs: lastProgress + 18_000,
        command: "postgres: checkpointer"
      },
      {
        pid: 4003,
        ppid: 4000,
        startedAtMs: lastProgress + 40_000,
        command: `${worktree}/native/mlx-helper/.build/release/memora-mlx-helper`
      },
      self
    ]);
    const result = await recover(options(api));
    expect(calls.filter((call) => call.startsWith("SIGTERM")).sort()).toEqual([
      "SIGTERM 4000",
      "SIGTERM 4001",
      "SIGTERM 4002",
      "SIGTERM 4003"
    ]);
    expect(result.window).toEqual({ fromMs: t0, toMs: lastProgress + 3 * 3_600_000 + heartbeatMs });
    expect(result.line).toMatchObject({ verdict: "red", rule: 1 });
  });

  it("P33c: a step started through npm: the tsx process of the worktree is killed, npm and sh are not worktree code", async () => {
    await deadRun(["static", "firstrun"]);
    const { api, calls } = fakeProcesses([
      {
        pid: 5100,
        ppid: 1,
        startedAtMs: t0 + 60 * minute,
        command:
          "node /Users/m/.nvm/versions/node/v24.18.0/lib/node_modules/npm/bin/npm-cli.js run firstrun:e2e -- --replays 2"
      },
      {
        pid: 5101,
        ppid: 5100,
        startedAtMs: t0 + 60 * minute + 1000,
        command: "sh -c tsx scripts/firstrun-e2e/run.ts --replays 2"
      },
      {
        pid: 5102,
        ppid: 5101,
        startedAtMs: t0 + 60 * minute + 2000,
        command: `node ${worktree}/node_modules/.bin/tsx scripts/firstrun-e2e/run.ts --replays 2`
      }
    ]);
    await recover(options(api));
    expect(calls).toEqual(["SIGTERM 5102"]);
  });

  it("F3 (c): the ambiguity message prints the window, each process and why, and the exact actions", async () => {
    await deadRun(["static"]);
    const tsserver: HostProcess = {
      pid: 6000,
      ppid: 777,
      startedAtMs: t0 - 3 * 3_600_000,
      command: `node ${worktree}/node_modules/typescript/lib/tsserver.js --useInferredProjectPerProjectRoot`
    };
    const error = (await recover(options(fakeProcesses([tsserver]).api)).catch(
      (caught: unknown) => caught
    )) as RecoverAmbiguityError;
    expect(error).toBeInstanceOf(RecoverAmbiguityError);
    expect(error.message).toContain(
      `from ${new Date(t0).toISOString()} to ${new Date(windowEnd + heartbeatMs).toISOString()}`
    );
    expect(error.message).toContain(
      `pid 6000 started ${new Date(t0 - 3 * 3_600_000).toISOString()} node ${worktree}/node_modules/typescript/lib/tsserver.js`
    );
    expect(error.message).toContain("(started before the run)");
    expect(error.message).toContain("Stop these yourself, then run `run.ts recover X-01` again");
    expect(error.message).toContain("`run.ts recover X-01 --assume-foreign 6000`");
  });

  it("P37 (F3): --assume-foreign leaves the listed pids alone, recovers, and records them", async () => {
    await deadRun(["static"]);
    const tsserver: HostProcess = {
      pid: 6000,
      ppid: 777,
      startedAtMs: t0 - 3 * 3_600_000,
      command: `node ${worktree}/node_modules/typescript/lib/tsserver.js`
    };
    const leftover: HostProcess = {
      pid: 2000,
      ppid: 1,
      startedAtMs: t0 + minute,
      command: `${worktree}/bin/x`
    };
    const { api, calls } = fakeProcesses([tsserver, leftover]);
    const result = await recover(options(api, { assumeForeign: [6000] }));
    expect(calls).toEqual(["SIGTERM 2000"]);
    expect(result.assumedForeign).toEqual([
      {
        pid: 6000,
        startedAt: new Date(t0 - 3 * 3_600_000).toISOString(),
        command: `node ${worktree}/node_modules/typescript/lib/tsserver.js`
      }
    ]);
    const record = JSON.parse(await readFile(join(logDir, "X-01", "recovered.json"), "utf8"));
    expect(record.assumedForeign).toEqual(result.assumedForeign);
    expect(record.window).toEqual({
      from: new Date(t0).toISOString(),
      to: new Date(windowEnd + heartbeatMs).toISOString()
    });
  });

  it("F4: recover does not hold the log lock across the kill grace", async () => {
    await deadRun(["static"]);
    const fake = fakeProcesses([
      { pid: 2000, ppid: 1, startedAtMs: t0 + minute, command: `${worktree}/bin/x` }
    ]);
    let lockedDuringGrace: boolean | null = null;
    const api: ProcessApi = {
      ...fake.api,
      sleep: async () => {
        lockedDuringGrace = existsSync(`${logPath}${logLockSuffix}`);
      }
    };
    await recover(options(api));
    expect(lockedDuringGrace).toBe(false);
    expect(existsSync(`${logPath}${logLockSuffix}`)).toBe(false);
  });

  it("P36b (F4): a log lock whose pid is dead is moved aside, and recover proceeds", async () => {
    await deadRun(["static"]);
    await writeFile(`${logPath}${logLockSuffix}`, "pid 424242 2026-12-03T05:00:00.000Z\n");
    const result = await recover(options(fakeProcesses([]).api));
    expect(result.line.id).toBe("X-01");
    expect(await readFile(`${logPath}${logLockSuffix}.stale-1`, "utf8")).toContain("pid 424242");
  });

  it("needs the commit and start when the folder has no progress", async () => {
    const base = options(fakeProcesses([]).api, { runId: "X-07", now: () => t0 + minute });
    await expect(recover(base)).rejects.toThrow(/progress/u);
    const result = await recover({
      ...base,
      fallback: { commit: commitA, startedAt: new Date(t0).toISOString() }
    });
    expect(result.line).toMatchObject({ verdict: "inconclusive", rule: 2 });
  });

  it("a recovered record whose progress differs from its folder's progress.json fails gate X's (b)", async () => {
    await logI01();
    await logRun({ runId: "X-02", commit: commitA });
    await logRun({ runId: "X-03", commit: commitA });
    await deadRun(["static"]);
    await recover(options(fakeProcesses([]).api));
    expect(failedChecks(gate())).toEqual(["a", "f"]);
    await writeProgress(join(logDir, "X-01"), progressFixture("X-01", ["static", "firstrun"]));
    expect(gate().checks.b.reasons).toEqual(
      expect.arrayContaining([
        expect.stringContaining("X-01: recovered.json's progress is not the folder's progress.json")
      ])
    );
  });

  it("kills a real leftover the test spawned, by its pid only", async () => {
    await deadRun(["static"]);
    const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
      stdio: "ignore"
    });
    const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
    const pid = child.pid!;
    let gone = false;
    void exited.then(() => {
      gone = true;
    });
    const api: ProcessApi = {
      rows: () =>
        gone
          ? []
          : [
              {
                pid,
                ppid: 1,
                startedAtMs: t0 + minute,
                command: `node ${worktree}/leftover-marker.js`
              }
            ],
      isAlive: (target) => target === pid && !gone,
      signal: (target, signal) => {
        if (target !== pid) throw new Error(`refusing to signal ${target}`);
        process.kill(target, signal);
      },
      sleep: async () => {
        await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 5000))]);
      }
    };
    const result = await recover(options(api, { selfPid: process.pid }));
    await exited;
    expect(gone).toBe(true);
    expect(result.killed).toEqual([expect.stringMatching(new RegExp(`^SIGTERM ${pid} `, "u"))]);
  });
});

describe("the log lock (F4)", () => {
  const lockFile = () => `${logPath}${logLockSuffix}`;
  const dead = { isAlive: () => false };
  const alive = { isAlive: () => true };

  it("logLockHolder: absent, live, dead (stale) and pid-less", async () => {
    expect(logLockHolder(logPath, alive)).toEqual({ held: false, stale: null });
    await writeFile(lockFile(), "pid 77 2026-12-03T05:00:00.000Z\n");
    expect(logLockHolder(logPath, alive)).toMatchObject({ held: true });
    expect(logLockHolder(logPath, dead)).toEqual({
      held: false,
      stale: "pid 77 2026-12-03T05:00:00.000Z\n"
    });
    expect(
      logLockHolder(logPath, {
        isAlive: () => true,
        rows: [
          { pid: 77, ppid: 1, startedAtMs: Date.parse("2026-12-03T06:00:00.000Z"), command: "x" }
        ]
      })
    ).toMatchObject({ held: false });
    await writeFile(lockFile(), "garbage\n");
    expect(logLockHolder(logPath, dead)).toMatchObject({ held: true });
  });

  it("P36: an append over a dead log lock moves it aside (never deletes it) and appends", async () => {
    await writeFile(lockFile(), "pid 424242 2026-12-03T05:00:00.000Z\n");
    await writeFile(`${lockFile()}.stale-1`, "an earlier one\n");
    appendRunLine(logPath, bareLine("X-01", commitA, "green"), dead);
    expect(readRunLog(logPath).lines.map((line) => line.id)).toEqual(["X-01"]);
    expect(await readFile(`${lockFile()}.stale-1`, "utf8")).toBe("an earlier one\n");
    expect(await readFile(`${lockFile()}.stale-2`, "utf8")).toContain("pid 424242");
    expect(existsSync(lockFile())).toBe(false);
  });

  it("N4: a pid-less log lock younger than 60 s is held, with what to check; older than 60 s or than the boot it is stale", async () => {
    const now = Date.now();
    await writeFile(lockFile(), "");
    const fresh = logLockHolder(logPath, { isAlive: () => false, now: () => now });
    expect(fresh).toMatchObject({ held: true });
    expect((fresh as { detail: string }).detail).toMatch(/names no pid and is \d+ s old/u);
    expect(() =>
      appendRunLine(logPath, bareLine("X-01", commitA, "green"), {
        isAlive: () => false,
        now: () => now
      })
    ).toThrow(/names no pid/u);
    expect(logLockHolder(logPath, { isAlive: () => false, now: () => now + 61_000 })).toEqual({
      held: false,
      stale: ""
    });
    expect(
      logLockHolder(logPath, { isAlive: () => false, now: () => now, bootTimeMs: now + 1000 })
    ).toMatchObject({ held: false });
    appendRunLine(logPath, bareLine("X-01", commitA, "green"), {
      isAlive: () => false,
      now: () => now + 61_000
    });
    expect(readRunLog(logPath).lines.map((line) => line.id)).toEqual(["X-01"]);
    expect(await readFile(`${lockFile()}.stale-1`, "utf8")).toBe("");
  });

  it("N4: the held message names the pid, the age, the file and the command to check", async () => {
    await writeFile(lockFile(), "pid 77 2026-12-03T05:00:00.000Z\n");
    const holder = logLockHolder(logPath, alive) as { held: true; detail: string };
    expect(holder.detail).toContain(lockFile());
    expect(holder.detail).toMatch(/\d+ s old/u);
    expect(holder.detail).toContain("ps -o pid,lstart,command -p 77");
    expect(() => appendRunLine(logPath, bareLine("X-01", commitA, "green"), alive)).toThrow(
      /ps -o pid,lstart,command -p 77/u
    );
  });
});

describe("round 4: windows after recover, the start checks, gate X on unreadable records", () => {
  const worktree = "/w/memoraeterna-f6-nightly";
  const repoRoots = ["/w/memoraeterna", worktree];
  const boot = t0 - 24 * 3_600_000;
  const lastHeartbeat = t0 + 120 * minute;
  const electron = `${worktree}/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron ${worktree}/out/main/index.js`;
  const nobodyAlive = { isAlive: () => false };

  function processes(rows: HostProcess[], calls: string[] = []): ProcessApi {
    return {
      rows: () => rows,
      isAlive: (pid) => rows.some((row) => row.pid === pid),
      signal: (pid, signal) => {
        calls.push(`${signal} ${pid}`);
      },
      sleep: async () => undefined
    };
  }
  const recoverX01 = (rows: HostProcess[], assumeForeign?: number[], calls: string[] = []) =>
    recover({
      runId: "X-01",
      logDir,
      lockPath: join(logDir, "LOCAL_MODEL_BUSY"),
      runnerWorktree: worktree,
      processes: processes(rows, calls),
      bootTimeMs: boot,
      selfPid: 9999,
      now: () => t0 + 480 * minute,
      ...(assumeForeign === undefined ? {} : { assumeForeign })
    });

  beforeEach(async () => {
    await writeProgress(join(logDir, "X-01"), progressFixture("X-01", ["static", "firstrun"]));
    // The file's time is the last heartbeat, as `recover <run-id>`'s dead run sets it: recover
    // reads the later of the two, so a real "now" past the fixture's date would move the window.
    const at = lastHeartbeat / 1000;
    await utimes(join(logDir, "X-01", "progress.json"), at, at);
  });

  it("N1: after `recover --assume-foreign`, the run's window is the stored one and the foreign process is no leftover of it", async () => {
    // An orphan Electron started 2 min after the dead run's last heartbeat: ambiguous, then assumed foreign.
    const orphan: HostProcess = {
      pid: 4000,
      ppid: 1,
      startedAtMs: lastHeartbeat + 2 * minute,
      command: electron
    };
    await expect(recoverX01([orphan])).rejects.toThrow(RecoverAmbiguityError);
    const result = await recoverX01([orphan], [4000]);
    expect(result.line.endedAt).toBe(isoAt(480));
    const runs = runWindowsFromLog(readRunLog(logPath), loadRunFolders(logDir), {
      liveness: nobodyAlive
    });
    expect(runs.windows).toEqual([
      {
        runId: "X-01",
        startMs: t0,
        endMs: lastHeartbeat + heartbeatMs,
        foreign: [{ pid: 4000, startedAtMs: orphan.startedAtMs }]
      }
    ]);
    const next = c1Refusals(
      c1Processes({
        rows: [orphan],
        runnerPid: 2000,
        runnerWorktree: worktree,
        repositoryRoots: repoRoots,
        runWindows: runs.windows
      })
    );
    expect(next.map((refusal) => refusal.condition)).toEqual(["C1-worktree"]);
    // A process that reuses the pid with another start inside the window is not excused.
    const reuse: HostProcess = { ...orphan, startedAtMs: t0 + 30 * minute };
    expect(
      c1Processes({
        rows: [reuse],
        runnerPid: 2000,
        runnerWorktree: worktree,
        repositoryRoots: repoRoots,
        runWindows: runs.windows
      }).leftovers
    ).toHaveLength(1);
  });

  it("N1: --assume-foreign naming a confirmed leftover is refused by name, and nothing is killed or written", async () => {
    const inWindow: HostProcess = {
      pid: 4100,
      ppid: 1,
      startedAtMs: t0 + 110 * minute,
      command: electron
    };
    const calls: string[] = [];
    await expect(recoverX01([inWindow], [4100], calls)).rejects.toThrow(
      /--assume-foreign names 4100, proven the run's/u
    );
    expect(calls).toEqual([]);
    expect(readRunLog(logPath).lines).toEqual([]);
    await expect(readFile(join(logDir, "X-01", "recovered.json"))).rejects.toThrow();
  });

  it("N3: a second start sees the first run, still running, as live-run, and leaves its own run out of the windows", async () => {
    const live = { isAlive: (pid: number) => pid === 812 };
    expect(startRefusals({ logDir, ownRunId: "X-02", liveness: live })).toEqual([
      {
        condition: "live-run",
        detail: `run X-01 is still running (pid 812, started ${new Date(t0).toISOString()})`
      }
    ]);
    const own = runWindowsFromLog(readRunLog(logPath), loadRunFolders(logDir), {
      ownRunId: "X-01",
      liveness: live
    });
    expect(own).toEqual({ windows: [], liveRuns: [], deadRuns: [] });
  });

  it("N3: a dead run without its line refuses unrecovered-run (run recover), a folder without progress too", async () => {
    await mkdir(join(logDir, "X-02"));
    const refusals = startRefusals({ logDir, ownRunId: "X-03", liveness: nobodyAlive });
    expect(refusals.map((refusal) => refusal.condition)).toEqual([
      "unrecovered-run",
      "unrecovered-run"
    ]);
    expect(refusals[0]?.detail).toContain("run `run.ts recover X-01`");
    expect(refusals[1]?.detail).toContain(
      "X-02 has no log line and no live runner (no progress.json)"
    );
  });

  it("N3: the order is the log lock first, then the line-less runs; none once recovered", async () => {
    await writeFile(`${logPath}${logLockSuffix}`, `pid 77 ${isoAt(10)}\n`);
    expect(
      startRefusals({ logDir, ownRunId: "X-02", liveness: { isAlive: (pid) => pid === 77 } }).map(
        (refusal) => refusal.condition
      )
    ).toEqual(["log-lock", "unrecovered-run"]);
    await rm(`${logPath}${logLockSuffix}`);
    await recoverX01([]);
    expect(startRefusals({ logDir, ownRunId: "X-02", liveness: nobodyAlive })).toEqual([]);
  });

  it("N6: an informational record gate X cannot read fails (g) by name instead of crashing", async () => {
    // I-01's plan writes a bar the table refuses; I-02 decides the flag.
    const record = recordFixture({ runId: "I-01", commit: commitI01, plan: i01Plan() });
    (record.plan as PlanJson).steps[1]!.kpis[1]!.bar = "<= 10";
    Object.assign(record, { verdict: "red", rule: 3, reasons: ["x"] });
    const sha = await writeJsonByRename(join(logDir, "I-01", "run.json"), record);
    await writeProgress(
      join(logDir, "I-01"),
      progressFixture("I-01", planStepIds(), { commit: commitI01 })
    );
    appendRunLine(logPath, {
      ...bareLine("I-01", commitI01, "red"),
      reasons: ["x"],
      recordSha256: sha
    });
    await rm(join(logDir, "X-01"), { recursive: true });
    await logRun({ runId: "I-02", commit: commitI01, plan: i01Plan() });
    await logRun({ runId: "X-01", commit: commitA });
    await logRun({ runId: "X-02", commit: commitA });
    const result = gate();
    expect(failedChecks(result)).toEqual(["g"]);
    expect(result.checks.g.reasons).toEqual([
      expect.stringMatching(/^I-01: its record cannot be read for the shape flag: .*bar "<= 10"/u)
    ]);
  });

  it("N2: the registered part holds each KPI's bar; a rehearsal plan of an older table fails (g) naming the KPI", async () => {
    const older = planFixture({ soakStyleShapeGating: null });
    (older.steps[1]!.kpis[1] as { bar?: string }).bar = "<=11";
    expect(canonicalJson(registeredPart(older))).not.toBe(canonicalJson(registeredPart(i01Plan())));
    await rm(join(logDir, "X-01"), { recursive: true });
    await logI01();
    await logRun({ runId: "X-01", commit: commitA });
    await logRun({ runId: "X-02", commit: commitA });
    const result = gate({ plan: older });
    expect(failedChecks(result)).toEqual(["g"]);
    expect(result.checks.g.reasons[0]).toContain(
      'I-01\'s plan cannot be read: I-01 plan kpi firstrun.replay2.minutes / fr2 / firstrun: bar "<=11"'
    );
  });
});
