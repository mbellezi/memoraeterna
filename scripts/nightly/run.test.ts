/* eslint-disable @typescript-eslint/no-explicit-any -- records read back from JSON are walked loosely in assertions */
// The run process (T194b): one run through `runOne` on a fake machine (run-fakes.ts), the run's
// series (`--runs`), the nightly loop (`--nightly`), templates and the step environment.
import { existsSync, readFileSync } from "node:fs";
import { mkdir, symlink, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  fakeClone,
  fakeMachine,
  fakePlan,
  fakeT0,
  observation,
  passingBehaviours,
  runnerPid,
  writeFirstrunReport,
  type FakeMachine
} from "./run-fakes.ts";
import {
  atOnce,
  hardEndOf,
  isLocalTime,
  journeysRunId,
  nextLocalTime,
  nightlyLoop,
  nightlySkipMs,
  realRunPorts,
  runOne,
  provenInside,
  RunnerDefect,
  runSeries,
  StartRefused,
  type RunPlan,
  type RunPlanStep,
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
    expect(outcome).toEqual({ ran: 2, skipped: 1, failed: 0 });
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

// ---------------------------------------------------------------------------------------------
// Round 2 (the review of 60bbefe3): each test fails on that commit.

const runDir = (m: FakeMachine, id = "I-01") =>
  join(m.worktree, ".cache", "f6", "scratch", "nightly", id);
const unitsOf = (saved: Record<string, any>, id: string) => stepOf(saved, id).units as any[];
const kindsOf = (saved: Record<string, any>) =>
  (saved.hostEvents as { kind: string }[]).map((event) => event.kind);
const neverSettles = <T>() => new Promise<T>(() => undefined);
const pmsetLine = (atMs: number) =>
  `${new Date(atMs).toISOString().slice(0, 19).replace("T", " ")} +0000 Sleep               \tEntering Sleep state due to 'Clamshell Sleep':TCPKeepAlive=active Using AC (Charge:100%) 1800 secs`;

describe("M1: a run's scratch folder is its alone", () => {
  it("P1: an existing {run} at the claim refuses the start, and the runner neither reuses nor deletes it", async () => {
    const m = await make();
    const stale = join(runDir(m), "steps", "firstrun", "report");
    await writeFirstrunReport(stale, 1, true);
    await writeFirstrunReport(stale, 2, true);
    m.behaviours.firstrun = { durationMs: 60_000 };
    const result = await runOne(m.options(), m.ports);
    const saved = record(m, "I-01");
    expect(saved.refused).toMatchObject({ condition: "no-step-started" });
    expect(saved.refused.detail).toContain(runDir(m));
    expect(result.line?.verdict).toBe("inconclusive");
    expect(m.spawned).toEqual([]);
    expect(existsSync(join(stale, "replay-1", "report.json"))).toBe(true);
  });

  it("a report older than its step's start (the file system's clock) is not read: the unit fails", async () => {
    const m = await make();
    const pass = m.behaviours.firstrun;
    m.behaviours.firstrun = {
      ...pass,
      act: async (spec, fake) => {
        await pass?.act?.(spec, fake);
        const report = spec.argv[spec.argv.indexOf("--report") + 1] as string;
        const old = new Date(Date.now() - 3_600_000);
        for (const index of [1, 2])
          await utimes(join(report, `replay-${index}`, "report.json"), old, old);
      }
    };
    const result = await runOne(m.options(), m.ports);
    const saved = record(m, "I-01");
    expect(unitsOf(saved, "firstrun").map((unit) => unit.reportReadable)).toEqual([false, false]);
    expect(stepOf(saved, "firstrun").unitReports["firstrun.replay1"].detail).toContain(
      "before its step started"
    );
    expect(
      (saved.kpis as { id: string; status: string }[]).find(
        (line) => line.id === "firstrun.replay1.minutes"
      )?.status
    ).toBe("missing");
    expect(result.line?.verdict).toBe("red");
  });

  it("a clone target that exists is a runner defect (no line, recover reads it), never a merge", async () => {
    const m = await make();
    const clone = m.ports.clone;
    let first = true;
    m.ports.clone = async (from, to, signal) => {
      if (first) await mkdir(join(runDir(m), "fr"), { recursive: true });
      first = false;
      return clone(from, to, signal);
    };
    await expect(runOne(m.options(), m.ports)).rejects.toBeInstanceOf(RunnerDefect);
    expect(lines(m)).toEqual([]);
    expect(m.caffeinated[0]?.lockAtStop).toBe(false);
  });

  it("the fake clone behaves as the real cp -cR: it nests into an existing folder and fails on a missing source", async () => {
    const m = await make();
    const source = join(m.root, "src");
    await mkdir(join(source, "a"), { recursive: true });
    await writeFile(join(source, "a", "f.txt"), "x");
    for (const [label, copy] of [
      ["real", (from: string, to: string) => realRunPorts(m.worktree).clone(from, to)],
      ["fake", fakeClone]
    ] as const) {
      const fresh = join(m.root, `${label}-fresh`);
      await copy(source, fresh);
      expect(existsSync(join(fresh, "a", "f.txt"))).toBe(true);
      const existing = join(m.root, `${label}-existing`);
      await mkdir(existing);
      await copy(source, existing);
      expect(existsSync(join(existing, "src", "a", "f.txt"))).toBe(true);
      await expect(copy(join(m.root, "absent"), join(m.root, `${label}-x`))).rejects.toThrow();
    }
  });
});

describe("M3: the runner signals only what it can show it started", () => {
  const worktreeRow = (m: FakeMachine, pid: number, startedAtMs: number) => ({
    pid,
    ppid: 1,
    startedAtMs,
    command: `node ${m.worktree}/scripts/nightly/provision.ts --check`
  });

  it("P3: a worktree process started before the step is listed and left alone", async () => {
    const m = await make();
    m.behaviours.ratchet = {
      durationMs: 60_000,
      act: (_spec, fake) => {
        fake.rows.push(worktreeRow(fake, 55_555, fakeT0 - 3_600_000));
      }
    };
    await runOne(m.options(), m.ports);
    expect(m.signals.some((signal) => signal.startsWith("55555 "))).toBe(false);
    expect(stepOf(record(m, "I-01"), "ratchet").survivors[0]).toContain("left alone");
  });

  it("a SIGKILL needs the same pid AND start: a reused pid is never killed (M13)", async () => {
    const m = await make();
    m.behaviours.ratchet = {
      durationMs: 60_000,
      act: (_spec, fake) => {
        fake.rows.push(worktreeRow(fake, 55_555, fake.wallMs));
      }
    };
    const signal = m.ports.signal;
    m.ports.signal = (pid, name) => {
      signal(pid, name);
      // The process ended on SIGTERM and its pid went to a new process at once.
      if (pid === 55_555 && name === "SIGTERM")
        m.rows.push(worktreeRow(m, 55_555, m.wallMs + 5_000));
    };
    await runOne(m.options(), m.ports);
    expect(m.signals).toContain("55555 SIGTERM");
    expect(m.signals).not.toContain("55555 SIGKILL");
  });

  it("the step's own process that ignores SIGTERM gets SIGKILL after the grace", async () => {
    const m = await make();
    m.behaviours.ratchet = {
      durationMs: 60_000,
      act: (_spec, fake) => {
        fake.rows.push(worktreeRow(fake, 55_556, fake.wallMs));
      }
    };
    const signal = m.ports.signal;
    m.ports.signal = (pid, name) => {
      if (name === "SIGKILL") signal(pid, name);
      else m.signals.push(`${pid} ${name}`);
    };
    await runOne(m.options(), m.ports);
    expect(m.signals).toEqual(expect.arrayContaining(["55556 SIGTERM", "55556 SIGKILL"]));
  });

  it("a PostgreSQL of the step is never signalled: pg_ctl stops it on its data directory (M12)", async () => {
    const m = await make();
    const pass = m.behaviours.firstrun;
    let dataDir = "";
    m.behaviours.firstrun = {
      ...pass,
      act: async (spec, fake) => {
        await pass?.act?.(spec, fake);
        const report = spec.argv[spec.argv.indexOf("--report") + 1] as string;
        dataDir = join(report, "..", "work", "profile", "database", "postgres-data");
        await writeFile(join(dataDir, "postmaster.pid"), "7777\n");
        fake.rows.push({
          pid: 7777,
          ppid: 1,
          startedAtMs: fake.wallMs,
          command: `${fake.worktree}/vendor/sidecars/postgres/darwin-arm64/postgresql-18.4/bin/postgres -D ${dataDir}`
        });
      }
    };
    await runOne(m.options(), m.ports);
    expect(m.signals.some((signal) => signal.startsWith("7777 "))).toBe(false);
    expect(m.pgStops).toEqual([dataDir]);
  });

  it("pg_ctl never follows a link out of the run: a data directory reached through one is left alone", async () => {
    const m = await make();
    const outside = join(m.root, "outside", "pgdata");
    await mkdir(outside, { recursive: true });
    await writeFile(join(outside, "postmaster.pid"), "7778\n");
    m.behaviours.ratchet = {
      durationMs: 60_000,
      act: async (_spec, fake) => {
        await symlink(join(m.root, "outside"), join(runDir(fake), "steps", "ratchet", "linked"));
        fake.rows.push({
          pid: 7778,
          ppid: 1,
          startedAtMs: fake.wallMs,
          command: `${fake.worktree}/vendor/sidecars/postgres/bin/postgres -D ${outside}`
        });
      }
    };
    await runOne(m.options(), m.ports);
    expect(m.pgStops).toEqual([]);
    expect(m.signals.some((signal) => signal.startsWith("7778 "))).toBe(false);
    expect(provenInside(join(runDir(m), "steps", "ratchet", "linked", "pgdata"), [runDir(m)])).toBe(
      false
    );
    expect(provenInside(join(runDir(m), "steps", "ratchet"), [runDir(m)])).toBe(true);
    expect(provenInside(outside, [runDir(m)])).toBe(false);
  });

  it("a PostgreSQL left in {run}/tmp is stopped at the step's end", async () => {
    const m = await make();
    m.behaviours.ratchet = {
      durationMs: 60_000,
      act: async (_spec, fake) => {
        const data = join(runDir(fake), "tmp", "pg");
        await mkdir(data, { recursive: true });
        await writeFile(join(data, "postmaster.pid"), "7779\n");
        fake.rows.push({
          pid: 7779,
          ppid: 1,
          startedAtMs: fake.wallMs,
          command: `${fake.worktree}/vendor/sidecars/postgres/bin/postgres -D ${data}`
        });
      }
    };
    await runOne(m.options(), m.ports);
    expect(m.pgStops).toEqual([join(runDir(m), "tmp", "pg")]);
  });

  it("a failed spawn (pid -1) never reaches a signal", async () => {
    const m = await make();
    m.behaviours.ratchet = { durationMs: 0, code: 127, pid: -1 };
    await runOne(m.options(), m.ports);
    expect(m.signals.filter((signal) => /(?:^| )-1 |group -1/u.test(signal))).toEqual([]);
    expect(stepOf(record(m, "I-01"), "ratchet").killed.join(" ")).toContain("not signalled");
  });
});

describe("M4: the hard end, in every phase, on clocks that diverge", () => {
  it("is the earlier of start + 9 h and 08:30 (F7 08:00, or --hard-end)", () => {
    const plan = fakePlan();
    const evening = new Date(2026, 11, 2, 21, 30).getTime();
    const late = new Date(2026, 11, 3, 1, 0).getTime();
    expect(hardEndOf(plan, "informational", evening)).toBe(evening + 9 * 3_600_000);
    expect(hardEndOf(plan, "exit", late)).toBe(new Date(2026, 11, 3, 8, 30).getTime());
    expect(hardEndOf(plan, "f7", late)).toBe(new Date(2026, 11, 3, 8, 0).getTime());
    expect(hardEndOf(plan, "exit", late, "07:15")).toBe(new Date(2026, 11, 3, 7, 15).getTime());
    for (const bad of ["7:15", "24:00", "08:60", "x"]) expect(isLocalTime(bad)).toBe(false);
    expect(() => hardEndOf(plan, "exit", late, "25:00")).toThrow(/hh:mm/u);
  });

  it("inside a step: a sleep past the hard end stops it there, not at its timeout (M14)", async () => {
    const m = await make();
    m.behaviours.firstrun = {
      durationMs: 4 * 3_600_000,
      act: (_spec, fake) => {
        fake.wallMs += 9 * 3_600_000;
      }
    };
    const result = await runOne(m.options(), m.ports);
    const saved = record(m, "I-01");
    expect(stepOf(saved, "firstrun").stoppedBy).toBe("hard-end");
    expect(unitsOf(saved, "firstrun").at(-1).state).toBe("interrupted");
    expect(kindsOf(saved)).toEqual(expect.arrayContaining(["sleep", "hard-end"]));
    expect(stepOf(saved, "j1").started).toBe(false);
    expect(result.line?.verdict).toBe("inconclusive");
  });

  it("inside a read step: it stops at the hard end (interrupted), and at its own timeout otherwise", async () => {
    const plan = fakePlan({}, [
      ...fakePlan().steps.slice(0, 2),
      {
        id: "frread",
        kind: "read",
        profile: "fr2",
        gating: true,
        timing: false,
        fatalJobs: [],
        timeoutMinutes: 40,
        clones: { fr: "fr" },
        reads: [{ reader: "tree-db", clone: "fr", profile: "fr2" }],
        kpis: []
      } as RunPlanStep
    ]);
    for (const jump of [true, false]) {
      const m = await fakeMachine(plan);
      try {
        m.ports.readKpis = async () => {
          if (jump) m.wallMs += 10 * 3_600_000;
          return neverSettles();
        };
        await runOne(m.options(), m.ports);
        const saved = record(m, "I-01");
        expect(stepOf(saved, "frread").stoppedBy).toBe(jump ? "hard-end" : "timeout");
        expect(unitsOf(saved, "frread")[0].state).toBe(jump ? "interrupted" : "timeout");
        if (!jump)
          expect(unitsOf(saved, "frread")[0].runningMs).toBeGreaterThanOrEqual(40 * 60_000);
      } finally {
        await m.cleanup();
      }
    }
  });

  it("inside the tally's wait: no retry after the hard end; the read is unmeasured at once", async () => {
    const m = await make();
    m.databases.firstrun = "unreadable";
    const read = m.ports.tally.readDatabase;
    m.ports.tally = {
      ...m.ports.tally,
      readDatabase: async (folder, since, fatal) => {
        m.wallMs += 10 * 3_600_000;
        return read(folder, since, fatal);
      }
    };
    const result = await runOne(m.options(), m.ports);
    const saved = record(m, "I-01");
    expect(saved.tallyReads.firstrun[0]).toMatchObject({ tries: 1, ok: false });
    expect(
      (saved.tally.unmeasured as { step: string; reason: string }[]).find(
        (entry) => entry.step === "firstrun"
      )?.reason
    ).toContain("hard end");
    expect(kindsOf(saved)).toContain("hard-end");
    expect(result.line).toMatchObject({ verdict: "red", rule: 1 });
  });

  it("inside prepare: a clone past the hard end is aborted, the heartbeat beat meanwhile, and no step follows", async () => {
    const m = await make();
    const clone = m.ports.clone;
    let aborted = false;
    const beats = new Set<string>();
    m.ports.clone = async (from, to, signal) => {
      if (!to.endsWith("firstrun-hybrid-f6")) return clone(from, to, signal);
      signal?.addEventListener("abort", () => {
        aborted = true;
      });
      const until = m.monoMs + 5 * 60_000;
      await new Promise<void>((resolveWait) => {
        const tick = () => {
          try {
            beats.add(progressOf(m, "I-01").heartbeatAt);
          } catch {
            /* being renamed */
          }
          if (m.monoMs >= until) resolveWait();
          else setImmediate(tick);
        };
        tick();
      });
      m.wallMs += 10 * 3_600_000;
      return neverSettles();
    };
    const result = await runOne(m.options(), m.ports);
    const saved = record(m, "I-01");
    expect(stepOf(saved, "prepare").stoppedBy).toBe("hard-end");
    expect(aborted).toBe(true);
    expect(beats.size).toBeGreaterThan(3);
    expect(stepOf(saved, "ratchet").started).toBe(false);
    expect(progressOf(m, "I-01").heartbeatMonotonicMs).toBeGreaterThan(0);
    expect(result.line?.verdict).toBe("inconclusive");
  });

  it("prepare past its own timeout stops there (no step follows)", async () => {
    const m = await make();
    const clone = m.ports.clone;
    m.ports.clone = async (from, to, signal) =>
      to.endsWith("firstrun-hybrid-f6") ? neverSettles() : clone(from, to, signal);
    const result = await runOne(m.options(), m.ports);
    const saved = record(m, "I-01");
    expect(stepOf(saved, "prepare").stoppedBy).toBe("timeout");
    expect(stepOf(saved, "ratchet").started).toBe(false);
    expect(result.line?.verdict).toBe("red");
  });

  it("during the build: no step started (inconclusive), the build's group killed", async () => {
    const m = await make();
    m.behaviours["build-0"] = {
      durationMs: 15 * 60_000,
      act: (_spec, fake) => {
        fake.wallMs += 10 * 3_600_000;
      }
    };
    const result = await runOne(m.options(), m.ports);
    expect(record(m, "I-01").refused).toMatchObject({ condition: "no-step-started" });
    expect(record(m, "I-01").refused.detail).toContain("hard end");
    expect(result.line?.verdict).toBe("inconclusive");
    expect(m.signals.some((signal) => /^group \d+ SIGKILL$/u.test(signal))).toBe(true);
  });

  it("battery and a lost slot after a sleep are recorded at their wall instants; the sleep comes first", async () => {
    const m = await make();
    let jumpedTo = 0;
    m.behaviours.firstrun = {
      ...m.behaviours.firstrun,
      act: async (spec, fake) => {
        await passingBehaviours().firstrun?.act?.(spec, fake);
        fake.wallMs += 10 * 60_000;
        jumpedTo = fake.wallMs;
        fake.power = "battery";
        await writeFile(fake.lockPath, "someone pid 1 run x\n");
      }
    };
    const result = await runOne(m.options(), m.ports);
    const events = record(m, "I-01").hostEvents as { kind: string; at: string }[];
    const at = (kind: string) => Date.parse(events.find((event) => event.kind === kind)?.at ?? "");
    expect(at("battery")).toBeGreaterThanOrEqual(jumpedTo);
    expect(at("slot-lost")).toBeGreaterThanOrEqual(jumpedTo);
    expect(at("sleep")).toBeLessThan(jumpedTo);
    expect(result.line?.verdict).toBe("inconclusive");
  });

  it("a pmset Sleep line inside the heartbeat's sleep is one event at the earlier instant", async () => {
    const m = await make();
    let lineAt = 0;
    m.behaviours.firstrun = {
      ...m.behaviours.firstrun,
      act: async (spec, fake) => {
        await passingBehaviours().firstrun?.act?.(spec, fake);
        lineAt = Math.floor(fake.wallMs / 1000) * 1000 + 2000;
        fake.pmset = `${pmsetLine(lineAt)}\n`;
        fake.wallMs += 2 * 3_600_000;
      }
    };
    await runOne(m.options(), m.ports);
    const sleeps = (record(m, "I-01").hostEvents as { kind: string; evidence: string }[]).filter(
      (event) => event.kind === "sleep"
    );
    expect(sleeps).toHaveLength(1);
    expect(sleeps[0]?.evidence).toContain("pmset:");
  });

  it("--at without --nightly: a first wake after --at + 30 min starts nothing and writes skipped.txt", async () => {
    const m = await make();
    await mkdir(m.logDir, { recursive: true });
    let wall = new Date(2026, 11, 3, 0, 0).getTime();
    const target = nextLocalTime(wall, "00:30");
    const ports = {
      wall: () => wall,
      sleep: async (ms: number) => {
        wall = wall + ms >= target ? target + 45 * 60_000 : wall + ms;
      },
      log: () => undefined
    };
    const skipped = join(m.logDir, "skipped.txt");
    expect(await atOnce("00:30", ports, skipped)).toEqual({ late: true });
    expect(readFileSync(skipped, "utf8")).toContain("after --at + 30 min");
    wall = new Date(2026, 11, 4, 0, 0).getTime();
    const onTime = { ...ports, sleep: async (ms: number) => void (wall += ms) };
    expect(await atOnce("00:30", onTime, skipped)).toEqual({ late: false });
  });
});

describe("also now", () => {
  it("an unreadable pmset -g log is not 'no sleep': the run is not green (rule 4)", async () => {
    const m = await make();
    m.pmset = new Error("pmset: command failed");
    const result = await runOne(m.options(), m.ports);
    const saved = record(m, "I-01");
    const sleep = (saved.hostEvents as { kind: string; evidence: string }[]).find(
      (event) => event.kind === "sleep"
    );
    expect(sleep?.evidence).toContain("pmset -g log unreadable");
    expect(result.line).toMatchObject({ verdict: "inconclusive", rule: 4 });
  });

  it("--nightly survives a refusal and a runner defect: both in skipped.txt, the next night runs", async () => {
    const m = await make();
    await mkdir(m.logDir, { recursive: true });
    let wall = new Date(2026, 11, 3, 12, 0).getTime();
    const ports = {
      wall: () => wall,
      sleep: async (ms: number) => void (wall += ms),
      log: () => undefined
    };
    const outcomes = [
      () => {
        throw new StartRefused("log-lock", "runs.jsonl.lock is held");
      },
      () => {
        throw new RunnerDefect("the clone target exists");
      },
      () => ({ runId: "F7-03", line: null, notLogged: null }) as RunResult
    ];
    const skipped = join(m.logDir, "skipped.txt");
    const outcome = await nightlyLoop(
      "00:30",
      ports,
      async () => {
        wall += 3_600_000;
        return (outcomes.shift() as () => RunResult)();
      },
      skipped,
      3
    );
    expect(outcome).toEqual({ ran: 1, skipped: 0, failed: 2 });
    const text = readFileSync(skipped, "utf8").trim().split("\n");
    expect(text[0]).toContain("not started (log-lock)");
    expect(text[1]).toContain("runner defect");
  });

  it("on an exception the step's group is ended and listed before the lock and caffeinate go", async () => {
    const m = await make();
    const order: string[] = [];
    const signalGroup = m.ports.signalGroup;
    m.ports.signalGroup = (pgid, signal) => {
      order.push(
        `${signal} lock:${existsSync(m.lockPath)} caffeinated:${m.caffeinated[0]?.stopMs === null}`
      );
      signalGroup(pgid, signal);
    };
    const caffeinate = m.ports.caffeinate;
    m.ports.caffeinate = (pid) => {
      const held = caffeinate(pid);
      return {
        stop: () => {
          order.push("caffeinate stop");
          held.stop();
        }
      };
    };
    const power = m.ports.host.power;
    let broken = false;
    m.ports.host.power = () => {
      if (broken) throw new Error("pmset batt unreadable");
      return power();
    };
    m.behaviours.firstrun = {
      ...m.behaviours.firstrun,
      act: () => {
        broken = true;
      }
    };
    await expect(runOne(m.options(), m.ports)).rejects.toThrow("pmset batt unreadable");
    expect(order[0]).toBe("SIGTERM lock:true caffeinated:true");
    expect(order.at(-1)).toBe("caffeinate stop");
    const defect = JSON.parse(readFileSync(join(m.logDir, "I-01", "defect.json"), "utf8"));
    expect(defect).toMatchObject({ step: "firstrun" });
    expect(defect.killed.join(" ")).toContain("SIGTERM group");
    expect(lines(m)).toEqual([]);
  });

  it("progress.json records both clocks", async () => {
    const m = await make();
    await runOne(m.options(), m.ports);
    const progress = progressOf(m, "I-01");
    expect(Date.parse(progress.heartbeatAt)).toBeGreaterThan(fakeT0);
    expect(progress.heartbeatMonotonicMs).toBeGreaterThan(0);
    expect(progress.heartbeatMonotonicMs).toBeLessThanOrEqual(m.monoMs);
  });

  it("a spawn that throws stops the step's sidecar before the defect goes up", async () => {
    const plan = fakePlan({}, [
      ...fakePlan().steps.map((step) =>
        step.id === "firstrun" ? { ...step, sidecar: "fr" } : step
      )
    ]);
    const m = await fakeMachine(plan);
    try {
      let stopped = 0;
      m.ports.startSidecar = async () => ({
        stop: async () => {
          stopped += 1;
        }
      });
      m.behaviours.firstrun = { throws: "spawn EAGAIN" };
      await expect(runOne(m.options(), m.ports)).rejects.toThrow("spawn EAGAIN");
      expect(stopped).toBe(1);
    } finally {
      await m.cleanup();
    }
  });
});
