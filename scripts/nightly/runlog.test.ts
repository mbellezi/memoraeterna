import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { HostProcess } from "./host.ts";
import {
  appendRunLine,
  exitPassed,
  gateX,
  loadRunFolders,
  readRunLog,
  recover,
  registeredPart,
  repairTornTail,
  RunLogError,
  runLogName,
  soakStyleShapeGatingFromRecord,
  tornName,
  validateLine,
  writeJsonByRename,
  writeProgress,
  type ProcessApi,
  type RegisteredAtI01,
  type RunLogLine
} from "./runlog.ts";
import {
  commitA,
  commitB,
  commitI01,
  isoAt,
  planFixture,
  recordFixture,
  t0,
  type RecordOptions
} from "./test-fixtures.ts";
import { recomputeRecord, type PlanJson, type Verdict } from "./verdict.ts";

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

/** Writes a record (its verdict recomputed, unless forced) and appends its line. */
async function logRun(
  options: RecordOptions,
  force?: { verdict: Verdict; rule: 1 | 2 | 3 | 4 | 5 }
): Promise<RunLogLine> {
  const record = recordFixture(options);
  const result = recomputeRecord(record);
  record.verdict = force?.verdict ?? result.verdict;
  record.rule = force?.rule ?? result.rule;
  record.reasons = result.reasons;
  const sha = await writeJsonByRename(join(logDir, options.runId, "run.json"), record);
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

const i01Record = () =>
  recordFixture({
    runId: "I-01",
    commit: commitI01,
    plan: planFixture({ soakStyleShapeGating: null })
  });
const registeredAtI01 = (): RegisteredAtI01 => ({
  plan: planFixture({ soakStyleShapeGating: null }),
  soakStyleShapeGating: soakStyleShapeGatingFromRecord(i01Record())
});
const gate = () =>
  gateX(readRunLog(logPath).lines, loadRunFolders(logDir), commitA, registeredAtI01());
const failedChecks = (result: ReturnType<typeof gateX>) =>
  Object.entries(result.checks)
    .filter(([, check]) => !check.ok)
    .map(([id]) => id);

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

    expect(repairTornTail(logPath)).not.toBeNull();
    expect(await readFile(logPath, "utf8")).toBe(`${good}\n`);
    expect(await readFile(join(logDir, tornName))).toEqual(
      Buffer.concat([tornBytes, Buffer.from("\n")])
    );
    expect(repairTornTail(logPath)).toBeNull();
    appendRunLine(logPath, bareLine("X-03", commitA, "green"));
    expect(readRunLog(logPath).lines.map((line) => line.id)).toEqual(["X-01", "X-03"]);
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

describe("gateX(lines, records, commit, registeredAtI01)", () => {
  it("passes two greens of the commit with one provisioning, recomputed records and I-01's registered plan", async () => {
    await logRun({ runId: "X-01", commit: commitA });
    await logRun({ runId: "X-02", commit: commitA });
    const result = gate();
    expect(failedChecks(result)).toEqual([]);
    expect(result.passed).toBe(true);
  });

  it("I-01's record gives soakStyleShapeGating by 5.1's margin", () => {
    expect(soakStyleShapeGatingFromRecord(i01Record())).toBe(true);
    const deep = recordFixture({
      runId: "I-01",
      commit: commitI01,
      kpis: { "soak.meanDepth": { value: 4.06 } }
    });
    expect(soakStyleShapeGatingFromRecord(deep)).toBe(false);
    const unsorted = recordFixture({
      runId: "I-01",
      commit: commitI01,
      kpis: { "soak.unsorted": { value: 1.9 } }
    });
    expect(soakStyleShapeGatingFromRecord(unsorted)).toBe(false);
    const unfinished = recordFixture({
      runId: "I-01",
      commit: commitI01,
      units: { "soak-style": { state: "interrupted" } }
    });
    expect(soakStyleShapeGatingFromRecord(unfinished)).toBe(false);
    const missing = recordFixture({
      runId: "I-01",
      commit: commitI01,
      kpis: { "soak.internal4to9": { status: "missing" } }
    });
    expect(soakStyleShapeGatingFromRecord(missing)).toBe(false);
    expect(() =>
      soakStyleShapeGatingFromRecord(recordFixture({ runId: "I-02", commit: commitI01 }))
    ).toThrow(RunLogError);
  });

  it("(a) fails with one green", async () => {
    await logRun({ runId: "X-01", commit: commitA });
    expect(failedChecks(gate())).toEqual(expect.arrayContaining(["a", "c"]));
  });

  it("(e) fails on an exit run folder of the commit without its line", async () => {
    await logRun({ runId: "X-01", commit: commitA });
    await logRun({ runId: "X-02", commit: commitA });
    await writeProgress(join(logDir, "X-03"), {
      schema: "memora-nightly-progress/v1",
      runId: "X-03",
      kind: "exit",
      commit: commitA,
      pid: 999_999,
      startedAt: isoAt(0),
      locked: true,
      steps: ["prepare"]
    });
    await mkdir(join(logDir, "X-04"));
    const result = gate();
    expect(failedChecks(result)).toEqual(["e"]);
    expect(result.checks.e.reasons).toEqual([
      expect.stringContaining("X-03: an exit run folder of the commit without its line"),
      expect.stringContaining("X-04: an exit run folder whose commit cannot be read")
    ]);
  });

  it("(d) fails on two greens with different provisioning records", async () => {
    await logRun({ runId: "X-01", commit: commitA });
    await logRun({ runId: "X-02", commit: commitA, provisioned: { node_modules: "9".repeat(64) } });
    expect(failedChecks(gate())).toEqual(["d"]);
  });

  it("(d) accepts the pair after a re-provisioning (restart of the pair)", async () => {
    await logRun({ runId: "X-01", commit: commitA });
    await logRun({ runId: "X-02", commit: commitA, provisioned: { node_modules: "9".repeat(64) } });
    await logRun({ runId: "X-03", commit: commitA, provisioned: { node_modules: "9".repeat(64) } });
    expect(gate().passed).toBe(true);
  });

  it("(f) fails on any red line of any kind on the commit", async () => {
    await logRun({ runId: "X-01", commit: commitA });
    await logRun({ runId: "X-02", commit: commitA });
    await logRun({
      runId: "I-05",
      commit: commitA,
      units: { j1: { state: "failed", exitCode: 1 } }
    });
    expect(failedChecks(gate())).toEqual(expect.arrayContaining(["a", "f"]));
    expect(gate().checks.f.reasons[0]).toContain("I-05 (informational) is red");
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

  it("(b) fails on a line whose verdict its record does not recompute", async () => {
    await logRun({ runId: "X-01", commit: commitA });
    await logRun(
      { runId: "X-02", commit: commitA, units: { j1: { state: "failed", exitCode: 1 } } },
      { verdict: "green", rule: 5 }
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

  it("(c) fails when a green's record built another commit", async () => {
    await logRun({ runId: "X-01", commit: commitA });
    const record = recordFixture({ runId: "X-02", commit: commitA });
    (record.observed as Record<string, unknown>).commit = commitB;
    const result = recomputeRecord(record);
    Object.assign(record, { verdict: result.verdict, rule: result.rule, reasons: result.reasons });
    const sha = await writeJsonByRename(join(logDir, "X-02", "run.json"), record);
    appendRunLine(logPath, {
      ...bareLine("X-02", commitA, "green"),
      reasons: result.reasons,
      recordSha256: sha
    });
    expect(failedChecks(gate())).toEqual(["c"]);
  });

  const variants: [string, (plan: PlanJson) => void][] = [
    ["a gating flag", (plan) => Object.assign(plan.steps[1]!, { gating: false })],
    ["a timing flag", (plan) => Object.assign(plan.steps[1]!, { timing: true })],
    ["a bar", (plan) => Object.assign(plan.steps[1]!.kpis[0]!, { bar: "<=3" })],
    ["a KPI gating flag", (plan) => Object.assign(plan.steps[2]!.kpis[0]!, { gating: true })],
    [
      "a fatal-job declaration",
      (plan) => Object.assign(plan.steps[0]!, { fatalJobs: ["topic-naming"] })
    ],
    ["a gating step id", (plan) => Object.assign(plan.steps[1]!, { id: "j1b" })],
    ["a profile", (plan) => Object.assign(plan.steps[1]!, { profile: "env-c" })],
    ["a KPI id", (plan) => Object.assign(plan.steps[1]!.kpis[0]!, { id: "j1.gesture-count" })],
    [
      "the units of a gating step",
      (plan) => Object.assign(plan.steps[0]!, { units: ["firstrun.replay1"] })
    ],
    ["hardEndOverrunFactor", (plan) => Object.assign(plan, { hardEndOverrunFactor: 2 })]
  ];

  it.each(variants)("(g) fails on %s that differs from I-01's commit", async (_name, change) => {
    const plan = planFixture();
    change(plan);
    if (plan.steps[0]!.units?.length === 1)
      Object.assign(plan.steps[0]!, {
        kpis: plan.steps[0]!.kpis.filter((kpi) => kpi.gatingUnit === "firstrun.replay1")
      });
    await logRun({ runId: "X-01", commit: commitA, plan });
    await logRun({ runId: "X-02", commit: commitA, plan });
    const result = gate();
    expect(failedChecks(result)).toEqual(["g"]);
  });

  it("(g) fails on soakStyleShapeGating other than what I-01's record gives", async () => {
    await logRun({ runId: "X-01", commit: commitA });
    await logRun({ runId: "X-02", commit: commitA });
    const result = gateX(readRunLog(logPath).lines, loadRunFolders(logDir), commitA, {
      plan: planFixture({ soakStyleShapeGating: null }),
      soakStyleShapeGating: false
    });
    expect(failedChecks(result)).toEqual(["g"]);
    expect(result.checks.g.reasons[0]).toContain(
      "soakStyleShapeGating true, but I-01's record gives false"
    );
  });

  it("(g) passes when only calibrated values or a step's command, argv, environment or timeout differ", async () => {
    const plan = planFixture({
      registeredLengthMinutes: 455,
      startLoadThreshold: 6,
      minFreeDiskGiB: 66
    });
    Object.assign(plan.steps[0]!, {
      command: "node",
      argv: ["scripts/firstrun-e2e/run.ts", "--replays", "2", "--keep"],
      env: { MEMORA_RELATIONS_DRAIN: "1", NODE_OPTIONS: "--max-old-space-size=8192" },
      timeoutMinutes: 200
    });
    Object.assign(plan.steps[1]!, { timeoutMinutes: 45, computes: ["e2e/journeys/j1.spec.ts"] });
    await logRun({ runId: "X-01", commit: commitA, plan });
    await logRun({ runId: "X-02", commit: commitA, plan });
    expect(failedChecks(gate())).toEqual([]);
  });

  it("the registered part leaves out commands, argv, environments, timeouts and calibrated values", () => {
    const part = registeredPart(planFixture());
    expect(Object.keys(part)).toEqual(["steps", "kpis", "hardEndOverrunFactor"]);
    expect(Object.keys(part.steps.firstrun as object).sort()).toEqual([
      "fatalJobs",
      "gating",
      "kpiIds",
      "profile",
      "timing",
      "units"
    ]);
  });
});

describe("recover <run-id>", () => {
  const worktree = "/w/memoraeterna-f6-nightly";
  const boot = t0 - 24 * 3_600_000;

  async function deadRun(steps: string[]): Promise<void> {
    await writeProgress(join(logDir, "X-01"), {
      schema: "memora-nightly-progress/v1",
      runId: "X-01",
      kind: "exit",
      commit: commitA,
      pid: 812,
      startedAt: new Date(t0).toISOString(),
      locked: true,
      steps
    });
  }

  function fakeProcesses(rows: HostProcess[], survivesTerm: number[] = []) {
    const calls: string[] = [];
    let alive = [...rows];
    const api: ProcessApi = {
      rows: () => alive,
      signal: (pid, signal) => {
        calls.push(`${signal} ${pid}`);
        if (signal === "SIGKILL" || !survivesTerm.includes(pid))
          alive = alive.filter((row) => row.pid !== pid);
      },
      sleep: async () => undefined
    };
    return { api, calls };
  }

  it("a dead run with a started step: kills C1's leftovers, removes its lock line, appends red rule 1", async () => {
    await deadRun(["prepare", "firstrun"]);
    const lockPath = join(logDir, "LOCAL_MODEL_BUSY");
    await writeFile(lockPath, "nightly:X-01 pid 812 run X-01\n");
    const { api, calls } = fakeProcesses(
      [
        {
          pid: 2000,
          ppid: 1,
          startedAtMs: t0 + 60_000,
          command: `${worktree}/vendor/sidecars/postgres -D ${worktree}/.cache/x`
        },
        {
          pid: 2001,
          ppid: 1,
          startedAtMs: t0 + 60_000,
          command: `${worktree}/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron .`
        },
        { pid: 3000, ppid: 1, startedAtMs: t0, command: "/Users/x/other/thing" },
        { pid: 812, ppid: 1, startedAtMs: t0 + 3_600_000, command: "a pid reused later" },
        {
          pid: 5000,
          ppid: 1,
          startedAtMs: t0 + 7_200_000,
          command: `${worktree}/node_modules/.bin/tsx scripts/nightly/run.ts recover X-01`
        }
      ],
      [2001]
    );
    const result = await recover({
      runId: "X-01",
      logDir,
      lockPath,
      runnerWorktree: worktree,
      processes: api,
      bootTimeMs: boot,
      selfPid: 5000,
      now: () => t0 + 8 * 3_600_000
    });
    expect(calls).toEqual(["SIGTERM 2000", "SIGTERM 2001", "SIGKILL 2001"]);
    expect(result.lock).toBe("removed");
    await expect(readFile(lockPath, "utf8")).rejects.toThrow();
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
    expect(record).toMatchObject({ recovered: true, startedStep: "firstrun" });
    expect(recomputeRecord(record)).toMatchObject({ verdict: "red", rule: 1 });
  });

  it("a dead run without a started step is inconclusive no-step-started, and leaves a foreign lock alone", async () => {
    await deadRun([]);
    const lockPath = join(logDir, "LOCAL_MODEL_BUSY");
    await writeFile(lockPath, "journeys:r9 pid 1 run r9\n");
    const { api } = fakeProcesses([]);
    const result = await recover({
      runId: "X-01",
      logDir,
      lockPath,
      runnerWorktree: worktree,
      processes: api,
      bootTimeMs: boot,
      selfPid: 5000,
      now: () => t0 + 60_000
    });
    expect(result.line).toMatchObject({ verdict: "inconclusive", rule: 2, recovered: true });
    expect(result.line.reasons[0]).toContain("no-step-started");
    expect(result.lock).toBe("not-ours");
    expect(await readFile(lockPath, "utf8")).toBe("journeys:r9 pid 1 run r9\n");
  });

  it("refuses a run that already has its line, or whose runner is live", async () => {
    await deadRun(["prepare"]);
    const live = fakeProcesses([
      { pid: 812, ppid: 1, startedAtMs: t0 - 1000, command: "node run.ts" }
    ]);
    const base = {
      runId: "X-01",
      logDir,
      lockPath: join(logDir, "LOCK"),
      runnerWorktree: worktree,
      bootTimeMs: boot,
      selfPid: 5000,
      now: () => t0 + 60_000
    };
    await expect(recover({ ...base, processes: live.api })).rejects.toThrow(/is live/u);
    await recover({ ...base, processes: fakeProcesses([]).api });
    await expect(recover({ ...base, processes: fakeProcesses([]).api })).rejects.toThrow(
      /already has its line/u
    );
  });

  it("moves a torn last line aside first, then recovers its run", async () => {
    await deadRun(["prepare"]);
    await writeFile(logPath, '{"id":"X-01","kind":"ex');
    const result = await recover({
      runId: "X-01",
      logDir,
      lockPath: join(logDir, "LOCK"),
      runnerWorktree: worktree,
      processes: fakeProcesses([]).api,
      bootTimeMs: boot,
      selfPid: 5000,
      now: () => t0 + 60_000
    });
    expect(result.tornMoved).toBe('{"id":"X-01","kind":"ex');
    expect(readRunLog(logPath).lines.map((line) => line.id)).toEqual(["X-01"]);
  });

  it("needs the commit and start when the folder has no progress", async () => {
    const base = {
      runId: "X-07",
      logDir,
      lockPath: join(logDir, "LOCK"),
      runnerWorktree: worktree,
      processes: fakeProcesses([]).api,
      bootTimeMs: boot,
      selfPid: 5000,
      now: () => t0 + 60_000
    };
    await expect(recover(base)).rejects.toThrow(/progress/u);
    const result = await recover({
      ...base,
      fallback: { commit: commitA, startedAt: new Date(t0).toISOString() }
    });
    expect(result.line).toMatchObject({ verdict: "inconclusive", rule: 2 });
  });

  it("kills a real leftover the test spawned, by its pid only", async () => {
    await deadRun(["prepare"]);
    const child = spawn(
      process.execPath,
      ["-e", "setInterval(() => {}, 1000)", `${worktree}/leftover-marker`],
      {
        stdio: "ignore"
      }
    );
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
                startedAtMs: t0 + 60_000,
                command: `${process.execPath} -e x ${worktree}/leftover-marker`
              }
            ],
      signal: (target, signal) => {
        if (target !== pid) throw new Error(`refusing to signal ${target}`);
        process.kill(target, signal);
      },
      sleep: async () => {
        await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 5000))]);
      }
    };
    const result = await recover({
      runId: "X-01",
      logDir,
      lockPath: join(logDir, "LOCK"),
      runnerWorktree: worktree,
      processes: api,
      bootTimeMs: boot,
      selfPid: process.pid,
      now: () => t0 + 3_600_000
    });
    await exited;
    expect(gone).toBe(true);
    expect(result.killed).toEqual([expect.stringMatching(new RegExp(`^SIGTERM ${pid} `, "u"))]);
  });
});
