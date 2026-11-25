/* eslint-disable @typescript-eslint/no-explicit-any -- records read back from JSON are walked loosely in assertions */
// The run process (T194b): one run through `runOne` on a fake machine (run-fakes.ts), the run's
// series (`--runs`), the nightly loop (`--nightly`), templates and the step environment.
import { readFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { fakeMachine, fakePlan, observation, runnerPid, type FakeMachine } from "./run-fakes.ts";
import {
  journeysRunId,
  nextLocalTime,
  nightlyLoop,
  nightlySkipMs,
  realRunPorts,
  runOne,
  runSeries,
  StartRefused,
  type RunPlan,
  type RunResult
} from "./run.ts";
import { measuredLine } from "../kpi/lines.ts";
import { readRunLog, recover, runLogName, writeProgress, type Progress } from "./runlog.ts";
import { commitA, commitB } from "./test-fixtures.ts";

let machine: FakeMachine | null = null;
const make = async (plan?: RunPlan) => {
  machine = await fakeMachine(plan);
  return machine;
};

afterEach(async () => {
  await machine?.cleanup();
  machine = null;
});

const record = (m: FakeMachine, runId: string) =>
  JSON.parse(readFileSync(join(m.logDir, runId, "run.json"), "utf8")) as Record<string, any>;
const progressOf = (m: FakeMachine, runId: string) =>
  JSON.parse(readFileSync(join(m.logDir, runId, "progress.json"), "utf8")) as Progress;
const lines = (m: FakeMachine) => readRunLog(join(m.logDir, runLogName)).lines;
const stepOf = (saved: Record<string, any>, id: string) =>
  (saved.steps as { id: string }[]).find((step) => step.id === id) as Record<string, any>;

describe("runOne on a fake machine", () => {
  it("a passing run writes its record, its line and run.md; the line is the record's verdict", async () => {
    const m = await make();
    const result = await runOne(m.options(), m.ports);
    expect(result.runId).toBe("I-01");
    const saved = record(m, "I-01");
    expect(saved.refused).toBeNull();
    expect(result.line).toMatchObject({
      verdict: "green",
      recovered: false,
      record: "I-01/run.json"
    });
    expect(saved.verdict).toBe("green");
    expect(lines(m).map((line) => line.id)).toEqual(["I-01"]);
    expect(readFileSync(join(m.logDir, "I-01", "run.md"), "utf8")).toContain("| firstrun |");
    expect(progressOf(m, "I-01")).toMatchObject({ build: "done", locked: true });
    expect(progressOf(m, "I-01").steps).toEqual(["prepare", "ratchet", "firstrun", "j1", "cmdk"]);
    // Every started step has a tally; the gating KPI lines are read.
    expect(Object.keys(saved.tally.byStep).sort()).toEqual([
      "cmdk",
      "firstrun",
      "j1",
      "prepare",
      "ratchet"
    ]);
    expect((saved.kpis as { id: string }[]).map((line) => line.id).sort()).toEqual(
      [
        "cmdk.p95",
        "firstrun.replay1.minutes",
        "firstrun.replay2.minutes",
        "pollers",
        "rawPaletteClasses"
      ].sort()
    );
  });

  it("a throw in the first step leaves the folder without a line and progress naming the step", async () => {
    const m = await make();
    m.ports.clone = async () => {
      throw new Error("clone failed");
    };
    await expect(runOne(m.options(), m.ports)).rejects.toThrow("clone failed");
    expect(progressOf(m, "I-01").steps).toEqual(["prepare"]);
    expect(lines(m)).toEqual([]);
    // The lock line went and caffeinate stopped (finally).
    expect(m.caffeinated).toHaveLength(1);
    expect(m.caffeinated[0]?.lockAtStop).toBe(false);
  });

  it("a line-less folder blocks the next launch until it is recovered", async () => {
    const m = await make();
    const clone = m.ports.clone;
    m.ports.clone = async () => {
      throw new Error("clone failed");
    };
    await expect(runOne(m.options(), m.ports)).rejects.toThrow();
    m.ports.clone = clone;
    // The runner that died is no longer alive; the next launch has another pid.
    m.alive.delete(runnerPid);
    m.alive.add(5151);
    m.rows = [
      { pid: 5151, ppid: 1, startedAtMs: m.wallMs - 1000, command: "node scripts/nightly/run.ts" }
    ];
    const blocked = await runOne(m.options({ pid: 5151 }), m.ports);
    expect(blocked.line).toMatchObject({ id: "I-02", verdict: "inconclusive" });
    expect(record(m, "I-02").refused).toMatchObject({ condition: "unrecovered-run" });
    expect(record(m, "I-02").refused.detail).toContain("recover I-01");
    const recovered = await recover({
      runId: "I-01",
      logDir: m.logDir,
      lockPath: m.lockPath,
      runnerWorktree: m.worktree,
      processes: {
        rows: () => m.rows,
        isAlive: (pid) => m.alive.has(pid),
        signal: () => undefined,
        sleep: async () => undefined
      },
      bootTimeMs: m.wallMs - 86_400_000,
      selfPid: 5151,
      now: () => m.wallMs
    });
    expect(recovered.line).toMatchObject({ id: "I-01", verdict: "red", rule: 1, recovered: true });
    const next = await runOne(m.options({ pid: 5151 }), m.ports);
    expect(next.line).toMatchObject({ id: "I-03", verdict: "green" });
  });

  it("two launches a second apart: the second sees the first's live folder and refuses live-run", async () => {
    const m = await make();
    await writeProgress(join(m.logDir, "I-01"), {
      schema: "memora-nightly-progress/v1",
      runId: "I-01",
      kind: "informational",
      commit: commitA,
      pid: 777,
      startedAt: new Date(m.wallMs - 1000).toISOString(),
      heartbeatAt: new Date(m.wallMs - 1000).toISOString(),
      build: "started",
      locked: false,
      steps: []
    });
    m.alive.add(777);
    m.rows.push({
      pid: 777,
      ppid: 1,
      startedAtMs: m.wallMs - 2000,
      command: "node scripts/nightly/run.ts"
    });
    const result = await runOne(m.options(), m.ports);
    expect(result.runId).toBe("I-02");
    expect(record(m, "I-02").refused).toMatchObject({ condition: "live-run" });
    expect(m.spawned).toEqual([]);
  });

  it("a held run-log lock refuses before any folder (no line can be written)", async () => {
    const m = await make();
    await mkdir(m.logDir, { recursive: true });
    const { writeFile } = await import("node:fs/promises");
    await writeFile(
      join(m.logDir, `${runLogName}.lock`),
      `pid ${runnerPid + 1} ${new Date(m.wallMs).toISOString()}\n`
    );
    m.alive.add(runnerPid + 1);
    m.rows.push({ pid: runnerPid + 1, ppid: 1, startedAtMs: m.wallMs - 5000, command: "node x" });
    await expect(runOne(m.options(), m.ports)).rejects.toBeInstanceOf(StartRefused);
  });

  it("C7: a HEAD at load other than --commit refuses before the build", async () => {
    const m = await make();
    const result = await runOne(m.options({ headAtLoad: commitB }), m.ports);
    expect(record(m, "I-01").refused).toMatchObject({ condition: "C7" });
    expect(record(m, "I-01").refused.detail).toContain("git checkout --detach");
    expect(result.line?.verdict).toBe("inconclusive");
    expect(m.spawned).toEqual([]);
    expect(m.caffeinated).toEqual([]);
  });

  it("C7: a dirty worktree at the start refuses", async () => {
    const m = await make();
    m.observations = [observation(commitA, { statusPorcelain: "?? stray.txt" })];
    await runOne(m.options(), m.ports);
    expect(record(m, "I-01").refused).toMatchObject({ condition: "C7" });
  });

  it("C8: a provisioning problem or a newer file refuses with the re-provisioning duty", async () => {
    const m = await make();
    m.observeProblems = ["node_modules digest differs from the provisioning"];
    await runOne(m.options(), m.ports);
    expect(record(m, "I-01").refused).toMatchObject({ condition: "C8" });
    expect(record(m, "I-01").refused.detail).toContain("duty 1");
  });

  it("C5: a failed build is red and no step starts", async () => {
    const m = await make();
    m.behaviours["build-0"] = { durationMs: 60_000, code: 2 };
    const result = await runOne(m.options(), m.ports);
    expect(result.line).toMatchObject({ verdict: "red", rule: 1 });
    expect(record(m, "I-01").refused).toMatchObject({ condition: "C5" });
    expect(progressOf(m, "I-01").steps).toEqual([]);
    expect(m.spawned.map((spawn) => spawn.spec.stepId)).toEqual(["build-0"]);
  });

  it("C6: a worktree that moved during the build refuses", async () => {
    const m = await make();
    m.behaviours["build-0"] = {
      durationMs: 60_000,
      act: (_spec, fake) => {
        fake.head = commitB;
      }
    };
    await runOne(m.options(), m.ports);
    expect(record(m, "I-01").refused).toMatchObject({ condition: "C6" });
  });

  it("caffeinate is held from the lock to the line, never for a refusal", async () => {
    const m = await make();
    await runOne(m.options(), m.ports);
    expect(m.caffeinated).toHaveLength(1);
    const [held] = m.caffeinated;
    expect(held?.lockAtStart).toBe(true);
    expect(held?.lockAtStop).toBe(false);
    const build = m.spawned.find((spawn) => spawn.spec.stepId === "build-0");
    expect(held?.startMs).toBeGreaterThan(build?.atMs ?? Infinity);
    expect(held?.stopMs).toBeGreaterThanOrEqual(Date.parse(String(record(m, "I-01").times.endAt)));
  });

  it("a step's environment is the plan's, whatever the runner's own environment holds", async () => {
    const m = await make();
    process.env.MEMORA_AI_CASSETTE_LOCAL_MISSES = "1";
    process.env.MEMORA_RUNNER_STRAY = "x";
    try {
      await runOne(m.options(), m.ports);
    } finally {
      delete process.env.MEMORA_AI_CASSETTE_LOCAL_MISSES;
      delete process.env.MEMORA_RUNNER_STRAY;
    }
    const firstrun = m.spawned.find((spawn) => spawn.spec.stepId === "firstrun")?.spec;
    expect(Object.keys(firstrun?.env ?? {}).sort()).toEqual([
      "HOME",
      "LANG",
      "MEMORA_FAKE",
      "MEMORA_SLOT_HOLDER",
      "PATH",
      "TMPDIR"
    ]);
    expect(firstrun?.env).toMatchObject({
      PATH: "/provisioned/node/bin:/usr/bin:/bin:/usr/sbin:/sbin",
      HOME: "/Users/runner",
      MEMORA_SLOT_HOLDER: "nightly:I-01",
      MEMORA_FAKE: join(m.worktree, ".cache", "f6", "scratch", "nightly", "I-01", "fr")
    });
    expect(firstrun?.argv).toContain(
      join(
        m.worktree,
        ".cache",
        "f6",
        "scratch",
        "nightly",
        "I-01",
        "cassettes",
        "firstrun-hybrid-f6"
      )
    );
    const j1 = m.spawned.find((spawn) => spawn.spec.stepId === "j1")?.spec;
    expect(j1?.env.MEMORA_JOURNEYS_RUN).toMatch(/^\d{8}T\d{6}Z-i01j1$/u);
    expect(j1?.env.MEMORA_JOURNEYS_BASE_FROM).toBe(
      join(m.worktree, ".cache", "f6", "scratch", "nightly", "I-01", "base-j", "profiles", "base")
    );
  });

  it("a step past its timeout is stopped by its group: SIGTERM, then SIGKILL after 30 s", async () => {
    const m = await make();
    m.behaviours.ratchet = { durationMs: 60 * 60_000, ignoresTerm: true };
    const result = await runOne(m.options(), m.ports);
    const ratchet = stepOf(record(m, "I-01"), "ratchet");
    expect(ratchet.units[0]).toMatchObject({ state: "timeout" });
    expect(m.signals.filter((signal) => signal.startsWith("group"))[0]).toMatch(/SIGTERM$/u);
    expect(m.signals.some((signal) => /group \d+ SIGKILL/u.test(signal))).toBe(true);
    expect(result.line?.verdict).toBe("red");
  });

  it("--kind f7: the owner's Memora stops the run as at the hard end (exit-runs.md 9)", async () => {
    const m = await make();
    m.behaviours.firstrun = {
      ...m.behaviours.firstrun,
      act: (_spec, fake) => {
        fake.rows.push({
          pid: 999,
          ppid: 1,
          startedAtMs: fake.wallMs,
          command: "/Applications/Memora Eterna.app/Contents/MacOS/Memora Eterna"
        });
      }
    };
    const result = await runOne(m.options({ kind: "f7" }), m.ports);
    expect(result.runId).toBe("F7-01");
    const saved = record(m, "F7-01");
    expect(stepOf(saved, "firstrun").stoppedBy).toBe("f7-electron");
    expect(stepOf(saved, "firstrun").units[0].state).toBe("interrupted");
    expect(stepOf(saved, "j1").started).toBe(false);
    expect((saved.hostEvents as { kind: string }[]).map((event) => event.kind)).toContain(
      "slot-conflict"
    );
    // The owner's process is never signalled.
    expect(m.signals.some((signal) => signal.startsWith("999 "))).toBe(false);
    expect(Date.parse(saved.times.hardEndAt)).toBe(
      Math.min(
        Date.parse(saved.times.startAt) + 9 * 3_600_000,
        nextLocalTime(Date.parse(saved.times.startAt), "08:00")
      )
    );
  });

  it("an informational run keeps going past the owner's Memora (h* decides)", async () => {
    const m = await make();
    m.behaviours.firstrun = {
      ...m.behaviours.firstrun,
      act: async (spec, fake) => {
        await m.behaviours.ratchet?.act?.(spec, fake);
        fake.rows.push({
          pid: 999,
          ppid: 1,
          startedAtMs: fake.wallMs,
          command: "/Applications/Memora Eterna.app/Contents/MacOS/Memora Eterna"
        });
      }
    };
    await runOne(m.options(), m.ports);
    expect(stepOf(record(m, "I-01"), "j1").started).toBe(true);
  });

  it("only the plan's lines of a step enter the record; a missing one is a missing line", async () => {
    const m = await make();
    const read = m.ports.readKpis;
    m.ports.readKpis = async (planRead, context) => {
      const own = [...(await read(planRead, context))];
      if (context.step.id === "ratchet")
        return [
          ...own.filter((line) => line.id !== "pollers"),
          measuredLine("unsorted.tree", "tree", "ratchet", 0.5, {})
        ];
      return own;
    };
    await runOne(m.options(), m.ports);
    const kpis = record(m, "I-01").kpis as { id: string; status: string }[];
    expect(kpis.map((line) => line.id)).not.toContain("unsorted.tree");
    expect(kpis.find((line) => line.id === "pollers")?.status).toBe("missing");
    expect(lines(m)[0]?.verdict).toBe("red");
  });
});

describe("--runs and --nightly", () => {
  const result = (verdict: string | null): RunResult => ({
    runId: "X-01",
    line: verdict === null ? null : ({ verdict } as RunResult["line"]),
    notLogged: null
  });

  it("--runs 2 skips the second run after a red, runs it after an inconclusive", async () => {
    const red = [result("red"), result("green")];
    expect(await runSeries(2, async () => red.shift() as RunResult)).toHaveLength(1);
    const inconclusive = [result("inconclusive"), result("green")];
    expect(await runSeries(2, async () => inconclusive.shift() as RunResult)).toHaveLength(2);
  });

  it("--nightly runs once per night on the same commit and skips a night first woken after --at + 30 min", async () => {
    let wall = nextLocalTime(Date.parse("2026-12-01T12:00:00.000Z"), "21:00");
    const start = wall;
    const nightTwo = nextLocalTime(start + 3_600_000, "02:00") + 86_400_000;
    let slept = false;
    const ports = {
      wall: () => wall,
      sleep: async (ms: number) => {
        // The Mac sleeps through the second night's --at and wakes 45 min later.
        if (!slept && wall < nightTwo && wall + ms >= nightTwo) {
          slept = true;
          wall = nightTwo + 45 * 60_000;
          return;
        }
        wall += ms;
      },
      log: () => undefined
    };
    const ranAt: number[] = [];
    const commits: string[] = [];
    const m = await make();
    const skipped = join(m.logDir, "skipped.txt");
    await mkdir(m.logDir, { recursive: true });
    const outcome = await nightlyLoop(
      "02:00",
      ports,
      async () => {
        ranAt.push(wall);
        commits.push(commitA);
        wall += 7 * 3_600_000;
        return result("green");
      },
      skipped,
      3
    );
    expect(outcome).toEqual({ ran: 2, skipped: 1 });
    expect(new Set(commits)).toEqual(new Set([commitA]));
    expect(
      ranAt.every((at) => new Date(at).getHours() === 2 && new Date(at).getMinutes() === 0)
    ).toBe(true);
    expect(ranAt[1] as number).toBeGreaterThan(nightTwo + nightlySkipMs);
    expect(readFileSync(skipped, "utf8").trim().split("\n")).toHaveLength(1);
  });
});

describe("ids and templates", () => {
  it("a journeys run id fits the harness's pattern", () => {
    expect(journeysRunId(Date.parse("2026-12-03T01:02:03.000Z"), "X-02", "j-idle")).toBe(
      "20261203T010203Z-x02jidle"
    );
    expect(journeysRunId(Date.parse("2026-12-03T01:02:03.000Z"), "F7-123", "cmdk")).toMatch(
      /^\d{8}T\d{6}Z(-[a-z0-9]{1,24})?$/u
    );
  });

  it("the fake plan is a valid run plan", () => {
    expect(fakePlan().steps.map((step) => step.id)).toEqual([
      "prepare",
      "ratchet",
      "firstrun",
      "j1",
      "cmdk"
    ]);
  });
});

describe("the real spawn port", () => {
  it("runs a step in its own process group, so one group signal stops its children too", async () => {
    const m = await make();
    const ports = realRunPorts(m.worktree);
    const out = join(m.root, "out.log");
    const spawned = ports.spawn({
      stepId: "group",
      command: "/bin/sh",
      argv: ["-c", "sleep 30 & echo $!; wait"],
      env: { PATH: "/usr/bin:/bin" },
      cwd: m.root,
      stdout: out,
      stderr: join(m.root, "err.log")
    });
    let child = Number.NaN;
    for (let tries = 0; tries < 50 && !Number.isInteger(child); tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      const text = readFileSync(out, "utf8").trim();
      if (text !== "") child = Number(text);
    }
    expect(Number.isInteger(child)).toBe(true);
    ports.signalGroup(spawned.pid, "SIGTERM");
    expect(await spawned.exited).toMatchObject({ signal: "SIGTERM" });
    let alive = true;
    for (let tries = 0; tries < 50 && alive; tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      try {
        process.kill(child, 0);
      } catch {
        alive = false;
      }
    }
    expect(alive).toBe(false);
  });
});
