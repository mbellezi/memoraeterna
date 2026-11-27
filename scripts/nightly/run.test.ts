/* eslint-disable @typescript-eslint/no-explicit-any -- records read back from JSON are walked loosely in assertions */
// The run process (T194b): one run through `runOne` on a fake machine (run-fakes.ts), the run's
// series (`--runs`), the nightly loop (`--nightly`), templates and the step environment.
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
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
  writeJourneys,
  type FakeMachine
} from "./run-fakes.ts";
import { heartbeatMs } from "./host.ts";
import {
  atOnce,
  connectionFileText,
  dataDirOfCommand,
  endOnSignal,
  hardEndOf,
  inFlightSettleMs,
  installSignalHandlers,
  pastBudgetReason,
  pastWallEndRefusal,
  postmasterVerdicts,
  staleMark,
  isLocalTime,
  journeysRunId,
  macSocketPathBytes,
  nextLocalTime,
  nightlyLoop,
  nightlySkipMs,
  realRunPorts,
  runOne,
  runPaths,
  tmpTooLong,
  provenInside,
  RunnerDefect,
  runSeries,
  signalCleanupBoundMs,
  StartRefused,
  type RunPlan,
  type RunPlanStep,
  type RunResult
} from "./run.ts";
import { resolveEvaluationConnection } from "../golden/matching-evaluation-db.ts";
import { measuredLine } from "../kpi/lines.ts";
import { acquireDelegatedHold } from "./lock.ts";
import { readRunLog, recover, runLogName, writeProgress, type Progress } from "./runlog.ts";
import { commitA, commitB } from "./test-fixtures.ts";

// The local-time rules (`hardEndOf`, `pastWallEndRefusal`) and the fake machine's clock (`fakeT0`,
// 00:30Z, a night start only where it is evening or night locally) read the machine's zone, which
// follows the owner's travel: the file pins its zone (round 4). TZ rather than an injected
// local-time port: the cases below exercise the real local-time arithmetic (`setHours`, `getHours`)
// through which a zone and a daylight-saving change act, which a port would replace. Node re-reads
// TZ when it is assigned, and vitest's forks pool gives the file its own process. `fakeT0` is
// parsed from UTC, so no import reads the zone before this line.
const pinnedZone = "America/Sao_Paulo";
process.env.TZ = pinnedZone;
const inZone = <T>(zone: string, body: () => T): T => {
  process.env.TZ = zone;
  try {
    return body();
  } finally {
    process.env.TZ = pinnedZone;
  }
};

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
/** A `postmaster.pid` as PostgreSQL writes it: pid, data directory, start epoch (s), port. */
const pidFile = (pid: number, dir: string, startedAtMs: number) =>
  `${pid}\n${dir}\n${Math.floor(startedAtMs / 1000)}\n5432\n`;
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
  it("a step sidecar's connection file is one the matching evaluator resolves (the first real run's s0-evaluate refused it)", async () => {
    const m = await make();
    const file = join(m.root, "connection.json");
    const connectionString = "postgresql://memora:s%40cret@127.0.0.1:54329/memora_eterna";
    await writeFile(file, connectionFileText({ connectionString, database: "memora_eterna" }), {
      mode: 0o600
    });
    const resolved = await resolveEvaluationConnection(file);
    expect(resolved.connectionString).toBe(connectionString);
    expect(resolved.description).not.toContain("s%40cret");
    expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({
      host: "127.0.0.1",
      port: 54329,
      user: "memora",
      password: "s@cret",
      database: "memora_eterna"
    });
  });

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
const tmpDir = (m: FakeMachine, id = "I-01") => join(m.worktree, ".cache", "f6", "tmp", id);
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
        // One start for the row and the file (the clock moves while the files are written).
        const startedAt = fake.wallMs;
        await pass?.act?.(spec, fake);
        const report = spec.argv[spec.argv.indexOf("--report") + 1] as string;
        dataDir = join(report, "..", "work", "profile", "database", "postgres-data");
        await writeFile(join(dataDir, "postmaster.pid"), pidFile(7777, dataDir, startedAt));
        fake.rows.push({
          pid: 7777,
          ppid: 1,
          startedAtMs: startedAt,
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
    await writeFile(join(outside, "postmaster.pid"), pidFile(7778, outside, m.wallMs));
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

  it("the steps' TMPDIR is the run's own short folder, made before the first step", async () => {
    const m = await make();
    await runOne(m.options(), m.ports);
    const envs = m.spawned
      .filter((spawn) => !spawn.spec.stepId.startsWith("build-"))
      .map((spawn) => spawn.spec.env.TMPDIR);
    expect(envs.length).toBeGreaterThan(0);
    expect(new Set(envs)).toEqual(new Set([tmpDir(m)]));
    expect(existsSync(tmpDir(m))).toBe(true);
  });

  it("the first real run's defect: a socket under the old {run}/tmp did not fit, one under the short folder does", () => {
    const worktree = "/Users/marcosbellezi/Projetos/memoraeterna-f6-nightly";
    const paths = runPaths(worktree, "/log", "I-01");
    expect(tmpTooLong(join(paths.run, "tmp"), macSocketPathBytes)).toContain("no room");
    expect(tmpTooLong(paths.tmp, macSocketPathBytes)).toBeNull();
    // The limit itself: a path of exactly the limit fits, one byte more does not.
    const tail = join("/", "tsx-9999999", "9999999.pipe").length;
    expect(
      tmpTooLong("/" + "a".repeat(macSocketPathBytes - tail - 1), macSocketPathBytes)
    ).toBeNull();
    expect(
      tmpTooLong("/" + "a".repeat(macSocketPathBytes - tail), macSocketPathBytes)
    ).not.toBeNull();
  });

  it("a TMPDIR too long for a socket refuses the start before any step, and makes neither folder", async () => {
    const m = await make();
    const result = await runOne({ ...m.options(), socketPathBytes: 20 }, m.ports);
    const saved = record(m, "I-01");
    expect(saved.refused).toMatchObject({ condition: "no-step-started" });
    expect(saved.refused.detail).toContain("no room for a Unix socket");
    expect(result.line?.verdict).toBe("inconclusive");
    expect(m.spawned).toEqual([]);
    expect(existsSync(runDir(m))).toBe(false);
    expect(existsSync(tmpDir(m))).toBe(false);
  });

  it("an existing TMPDIR of the run id refuses the start, and the runner neither reuses nor deletes it", async () => {
    const m = await make();
    await mkdir(join(tmpDir(m), "left"), { recursive: true });
    const result = await runOne(m.options(), m.ports);
    const saved = record(m, "I-01");
    expect(saved.refused).toMatchObject({ condition: "no-step-started" });
    expect(saved.refused.detail).toContain(tmpDir(m));
    expect(result.line?.verdict).toBe("inconclusive");
    expect(m.spawned).toEqual([]);
    expect(existsSync(join(tmpDir(m), "left"))).toBe(true);
    expect(existsSync(runDir(m))).toBe(false);
  });

  it("a PostgreSQL left in the run's TMPDIR is stopped at the step's end", async () => {
    const m = await make();
    m.behaviours.ratchet = {
      durationMs: 60_000,
      act: async (_spec, fake) => {
        const startedAt = fake.wallMs;
        const data = join(tmpDir(fake), "pg");
        await mkdir(data, { recursive: true });
        await writeFile(join(data, "postmaster.pid"), pidFile(7779, data, startedAt));
        fake.rows.push({
          pid: 7779,
          ppid: 1,
          startedAtMs: startedAt,
          command: `${fake.worktree}/vendor/sidecars/postgres/bin/postgres -D ${data}`
        });
      }
    };
    await runOne(m.options(), m.ports);
    expect(m.pgStops).toEqual([join(tmpDir(m), "pg")]);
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

  it("the hard end east of UTC and across a daylight-saving change inside the night (round 4)", () => {
    const plan = fakePlan();
    const utc = (text: string) => Date.parse(text);
    inZone("Asia/Tokyo", () => {
      // 01:00 local on 12-03 is 16:00Z on 12-02; 08:30 local is 23:30Z.
      const late = utc("2026-12-02T16:00:00Z");
      expect(hardEndOf(plan, "exit", late)).toBe(utc("2026-12-02T23:30:00Z"));
      expect(hardEndOf(plan, "f7", late)).toBe(utc("2026-12-02T23:00:00Z"));
      const evening = utc("2026-12-02T12:30:00Z"); // 21:30 local
      expect(hardEndOf(plan, "informational", evening)).toBe(evening + 9 * 3_600_000);
    });
    inZone("Europe/London", () => {
      // Spring forward (2027-03-28, 01:00 GMT -> 02:00 BST): 00:30 GMT to 08:30 BST is 7 h.
      const spring = utc("2027-03-28T00:30:00Z");
      expect(hardEndOf(plan, "exit", spring)).toBe(utc("2027-03-28T07:30:00Z"));
      // Fall back (2026-10-25, 02:00 BST -> 01:00 GMT): 00:30 BST to 07:15 GMT is 7 h 45.
      const fall = utc("2026-10-24T23:30:00Z");
      expect(hardEndOf(plan, "exit", fall, "07:15")).toBe(utc("2026-10-25T07:15:00Z"));
      expect(hardEndOf(plan, "exit", fall)).toBe(fall + 9 * 3_600_000);
    });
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

  it("a 10-hour sleep from inside a step past hard end + budget reads inconclusive, its tally measured (round 4)", async () => {
    const m = await make();
    const pass = m.behaviours.firstrun;
    m.behaviours.firstrun = {
      ...pass,
      act: async (spec, fake) => {
        await pass?.act?.(spec, fake);
        fake.wallMs += 10 * 3_600_000;
      }
    };
    const result = await runOne(m.options(), m.ports);
    const saved = record(m, "I-01");
    const hardEnd = hardEndOf(m.plan, "informational", fakeT0);
    expect(Date.parse(saved.times.endAt)).toBeGreaterThan(
      hardEnd + m.plan.postHardEndMinutes * 60_000
    );
    expect(stepOf(saved, "firstrun").stoppedBy).toBe("hard-end");
    expect(kindsOf(saved)).toEqual(expect.arrayContaining(["sleep", "hard-end"]));
    expect(saved.tally.unmeasured).toEqual([]);
    expect(Object.keys(saved.tally.byStep)).toContain("firstrun");
    expect(
      (saved.kpis as { reason?: string }[]).some((line) => line.reason === pastBudgetReason)
    ).toBe(false);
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
      // A 10-hour sleep: it wakes past the hard end and its budget on the wall clock (round 4:
      // the budget counts awake time, so the tally is still read and the run is inconclusive).
      m.wallMs += 10 * 3_600_000;
      return neverSettles();
    };
    const result = await runOne(m.options(), m.ports);
    const saved = record(m, "I-01");
    expect(saved.tally.unmeasured).toEqual([]);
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

describe("T194b round 3", () => {
  const sidecarPlan = () =>
    fakePlan({}, [
      ...fakePlan().steps.map((step) =>
        step.id === "firstrun" ? { ...step, sidecar: "fr" } : step
      )
    ]);
  const missingReason = (saved: Record<string, any>, id: string) =>
    (saved.kpis as { id: string; status: string; reason?: string }[]).find(
      (line) => line.id === id
    );

  it("P1: a stale postmaster.pid whose pid is now a foreign PostgreSQL is listed and never pg_ctl-stopped", async () => {
    const m = await make();
    const foreign = join(m.root, "Application Support", "Memora", "postgres-data");
    await mkdir(foreign, { recursive: true });
    const data = join(tmpDir(m), "pg");
    m.behaviours.ratchet = {
      durationMs: 60_000,
      act: async (_spec, fake) => {
        // The step's own server was SIGKILLed: its postmaster.pid stays, naming its start.
        const startedAt = fake.wallMs;
        await mkdir(data, { recursive: true });
        await writeFile(join(data, "postmaster.pid"), pidFile(6000, data, startedAt));
        // Its pid now belongs to the owner's PostgreSQL, started three hours before the run.
        fake.rows.push({
          pid: 6000,
          ppid: 1,
          startedAtMs: fakeT0 - 3 * 3_600_000,
          command: `/Applications/Memora.app/Contents/Resources/postgres/bin/postgres -D ${foreign}`
        });
      }
    };
    await runOne(m.options(), m.ports);
    expect(m.pgStops).toEqual([]);
    expect(m.signals.some((signal) => signal.startsWith("6000 "))).toBe(false);
    const survivors = (stepOf(record(m, "I-01"), "ratchet").survivors as string[]).join("\n");
    expect(survivors).toContain(`${staleMark} ${data}`);
    expect(survivors).toContain("left alone, nothing signalled");
  });

  it("P1's mirror: the step's own server (start after the step's, the file's start, its directory) is pg_ctl-stopped", async () => {
    const m = await make();
    const data = join(tmpDir(m), "pg");
    m.behaviours.ratchet = {
      durationMs: 60_000,
      act: async (_spec, fake) => {
        const startedAt = fake.wallMs + 400;
        await mkdir(data, { recursive: true });
        await writeFile(join(data, "postmaster.pid"), pidFile(6001, data, startedAt));
        fake.rows.push({
          pid: 6001,
          ppid: 1,
          startedAtMs: startedAt,
          command: `${fake.worktree}/vendor/sidecars/postgres/bin/postgres -D ${data} -p 5432`
        });
      }
    };
    await runOne(m.options(), m.ports);
    expect(m.pgStops).toEqual([data]);
    expect(m.signals.some((signal) => signal.startsWith("6001 "))).toBe(false);
  });

  it("the journeys run folder stays allowed under the same three conditions", async () => {
    const m = await make();
    let data = "";
    m.behaviours.j1 = {
      durationMs: 5 * 60_000,
      act: async (spec, fake) => {
        const startedAt = fake.wallMs;
        const run = spec.env.MEMORA_JOURNEYS_RUN as string;
        data = join(fake.worktree, ".cache", "f6", "scratch", "journeys", run, "profile", "pg");
        await mkdir(data, { recursive: true });
        await writeFile(join(data, "postmaster.pid"), pidFile(6002, data, startedAt));
        fake.rows.push({
          pid: 6002,
          ppid: 1,
          startedAtMs: startedAt,
          command: `${fake.worktree}/vendor/sidecars/postgres/bin/postgres -D ${data}`
        });
        await writeJourneys(fake, spec, { passed: true });
      }
    };
    await runOne(m.options(), m.ports);
    expect(m.pgStops).toEqual([data]);
  });

  it("pg_ctl needs all three conditions: each one failing alone leaves the file alone", async () => {
    const m = await make();
    const dir = join(m.root, "run", "pg");
    const other = join(m.root, "run", "other");
    await mkdir(dir, { recursive: true });
    await mkdir(other, { recursive: true });
    const notBefore = fakeT0;
    const start = fakeT0 + 5_000;
    const postgres = (extra = ` -D ${dir}`) => `/x/bin/postgres${extra}`;
    const verdict = (
      file: string,
      row: { startedAtMs: number | null; command: string } | null,
      roots = [join(m.root, "run")]
    ) => {
      writeFileSync(join(dir, "postmaster.pid"), file);
      return postmasterVerdicts(
        [join(m.root, "run")],
        row === null ? [] : [{ pid: 7100, ppid: 1, ...row }],
        roots,
        notBefore
      );
    };
    const ok = verdict(pidFile(7100, dir, start), { startedAtMs: start, command: postgres() });
    expect(ok.stop).toEqual([{ dir, pid: 7100 }]);
    // The row shows no -D: the file's own line 2 still has to hold.
    expect(
      verdict(pidFile(7100, dir, start), { startedAtMs: start, command: postgres("") }).stop
    ).toHaveLength(1);
    const left = [
      // (1) the row started before the step (a reused pid), or is no postgres, or is gone.
      verdict(pidFile(7100, dir, notBefore - 1_000), {
        startedAtMs: notBefore - 1_000,
        command: postgres()
      }),
      verdict(pidFile(7100, dir, start), { startedAtMs: start, command: "/x/bin/node -D " + dir }),
      verdict(pidFile(7100, dir, start), null),
      // (2) the file's start is not the row's (beyond one second).
      verdict(pidFile(7100, dir, start - 2_000), { startedAtMs: start, command: postgres() }),
      // (3) line 2 names another directory, or the row runs on another one.
      verdict(`7100\n${other}\n${Math.floor(start / 1000)}\n`, {
        startedAtMs: start,
        command: postgres()
      }),
      verdict(pidFile(7100, dir, start), { startedAtMs: start, command: postgres(` -D ${other}`) }),
      // ... and the directory lies inside the run's folders.
      verdict(pidFile(7100, dir, start), { startedAtMs: start, command: postgres() }, [other])
    ];
    for (const result of left) {
      expect(result.stop).toEqual([]);
      expect(result.stale[0]).toContain(staleMark);
    }
    expect(dataDirOfCommand("/a/postgres -D /x/Application Support/pg -p 5432")).toBe(
      "/x/Application Support/pg"
    );
    expect(dataDirOfCommand("/a/postgres -p 5432")).toBeNull();
  });

  it("P2: after the hard end one budget bounds the reads and the tally; caffeinate ends with it", async () => {
    const plan = fakePlan({ readTimeoutMinutes: 30 });
    const m = await make(plan);
    const hardEnd = hardEndOf(plan, "informational", fakeT0);
    // A sleep across the hard end wakes 3 min past it: the budget is 45 awake minutes from there
    // (round 4: the sleep consumes none of it).
    const budgetEnd = hardEnd + 3 * 60_000 + plan.postHardEndMinutes * 60_000;
    m.behaviours.firstrun = {
      durationMs: 4 * 3_600_000,
      act: async (spec, fake) => {
        await passingBehaviours().firstrun?.act?.(spec, fake);
        // A sleep across the hard end: the wall clock jumps, the monotonic one does not.
        fake.wallMs = hardEnd + 3 * 60_000;
      }
    };
    let aborted = 0;
    m.ports.readKpis = (_read, context) => {
      context.signal?.addEventListener("abort", () => {
        aborted += 1;
      });
      return neverSettles();
    };
    let observed = 0;
    const observe = m.ports.observe;
    m.ports.observe = () => {
      observed += 1;
      return observe();
    };
    const result = await runOne(m.options(), m.ports);
    const saved = record(m, "I-01");
    const endAt = Date.parse(saved.times.endAt);
    // The ratchet's read times out (30 min), the first run's runs into the budget: aborted both.
    // Round 5: an aborted read is awaited before the next thing, bounded by `inFlightSettleMs`;
    // these never settle, so the one stopped by the budget adds that bound past it.
    expect(endAt).toBeGreaterThanOrEqual(budgetEnd);
    expect(endAt).toBeLessThanOrEqual(budgetEnd + inFlightSettleMs + heartbeatMs);
    expect(m.caffeinated[0]?.stopMs).toBeLessThanOrEqual(
      budgetEnd + inFlightSettleMs + heartbeatMs
    );
    expect(aborted).toBe(2);
    expect(missingReason(saved, "firstrun.replay1.minutes")).toMatchObject({
      status: "missing",
      reason: pastBudgetReason
    });
    expect(missingReason(saved, "pollers")?.reason).toContain("timeout");
    const unmeasured = saved.tally.unmeasured as { step: string; reason: string }[];
    expect(unmeasured.find((entry) => entry.step === "firstrun")?.reason).toContain(
      pastBudgetReason
    );
    expect(observed).toBe(1);
    expect(result.line?.verdict).toBe("red");
  });

  it("the budget counts awake time: a sleep in its middle does not consume it, a wall set back does not lengthen it", async () => {
    for (const shift of [2 * 3_600_000, -2 * 3_600_000]) {
      const plan = fakePlan({ readTimeoutMinutes: 60 });
      const m = await fakeMachine(plan);
      try {
        const hardEnd = hardEndOf(plan, "informational", fakeT0);
        let monoAtHardEnd = 0;
        m.behaviours.firstrun = {
          durationMs: 4 * 3_600_000,
          act: (_spec, fake) => {
            fake.wallMs = hardEnd + 60_000;
            monoAtHardEnd = fake.monoMs;
          }
        };
        m.ports.readKpis = () => neverSettles();
        // 20 awake minutes into the budget the wall clock moves by `shift` while the monotonic
        // clock stands: a 2-hour sleep (forward), or a wall clock set back (backward).
        const sleep = m.ports.sleep;
        let shifted = false;
        m.ports.sleep = async (ms) => {
          await sleep(ms);
          if (!shifted && monoAtHardEnd > 0 && m.monoMs - monoAtHardEnd >= 20 * 60_000) {
            shifted = true;
            m.wallMs += shift;
          }
        };
        let monoAtStop = 0;
        const caffeinate = m.ports.caffeinate;
        m.ports.caffeinate = (pid) => {
          const held = caffeinate(pid);
          return {
            stop: () => {
              monoAtStop = m.monoMs;
              held.stop();
            }
          };
        };
        await runOne(m.options(), m.ports);
        const saved = record(m, "I-01");
        const monoAfter = monoAtStop - monoAtHardEnd;
        expect(shifted).toBe(true);
        expect(missingReason(saved, "pollers")?.reason).toBe(pastBudgetReason);
        expect(monoAfter).toBeGreaterThanOrEqual(plan.postHardEndMinutes * 60_000);
        // Plus the bounded wait for the read the budget aborted (it never settles; round 5).
        expect(monoAfter).toBeLessThanOrEqual(
          plan.postHardEndMinutes * 60_000 + inFlightSettleMs + 2 * heartbeatMs
        );
      } finally {
        await m.cleanup();
      }
    }
  });

  it("a read that times out before the hard end is aborted and the server it started is stopped", async () => {
    const m = await make();
    const data = join(runDir(m), "steps", "ratchet", "read-server", "pg");
    let aborted = false;
    const read = m.ports.readKpis;
    m.ports.readKpis = async (planRead, context) => {
      if (context.step.id !== "ratchet") return read(planRead, context);
      context.signal?.addEventListener("abort", () => {
        aborted = true;
      });
      const startedAt = m.wallMs;
      await mkdir(data, { recursive: true });
      await writeFile(join(data, "postmaster.pid"), pidFile(7200, data, startedAt));
      m.rows.push({
        pid: 7200,
        ppid: 1,
        startedAtMs: startedAt,
        command: `${m.worktree}/vendor/sidecars/postgres/bin/postgres -D ${data}`
      });
      return neverSettles();
    };
    await runOne(m.options(), m.ports);
    const saved = record(m, "I-01");
    expect(kindsOf(saved)).not.toContain("hard-end");
    expect(aborted).toBe(true);
    expect(m.pgStops).toEqual([data]);
    expect(missingReason(saved, "pollers")?.reason).toContain("timeout");
  });

  it("a start past the wall-clock end and before 20:00 is refused before its folder; --hard-end lets it run", async () => {
    const plan = fakePlan();
    const at = (hours: number, minutes: number) => new Date(2026, 11, 3, hours, minutes).getTime();
    expect(pastWallEndRefusal(plan, "informational", at(8, 31))).toContain("08:30");
    expect(pastWallEndRefusal(plan, "exit", at(8, 30))).not.toBeNull();
    expect(pastWallEndRefusal(plan, "exit", at(19, 59))).not.toBeNull();
    expect(pastWallEndRefusal(plan, "exit", at(8, 29))).toBeNull();
    expect(pastWallEndRefusal(plan, "exit", at(20, 0))).toBeNull();
    expect(pastWallEndRefusal(plan, "exit", at(0, 30))).toBeNull();
    expect(pastWallEndRefusal(plan, "f7", at(8, 0))).not.toBeNull();
    expect(pastWallEndRefusal(plan, "f7", at(7, 59))).toBeNull();
    expect(pastWallEndRefusal(plan, "exit", at(8, 31), "17:00")).toBeNull();
    // --hard-end is the wall-clock end; start + 9 h still caps it.
    expect(hardEndOf(plan, "exit", at(8, 31), "23:00")).toBe(at(8, 31) + 9 * 3_600_000);
    const m = await make();
    m.wallMs = at(8, 31);
    await expect(runOne(m.options(), m.ports)).rejects.toMatchObject({
      name: "StartRefused",
      condition: "past-wall-end"
    });
    expect(existsSync(join(m.logDir, "I-01"))).toBe(false);
    expect(m.spawned).toEqual([]);
    const result = await runOne(m.options({ hardEnd: "17:00" }), m.ports);
    expect(result.line?.verdict).toBe("green");
    expect(record(m, "I-01").times.hardEndAt).toBe(new Date(at(17, 0)).toISOString());
  });

  it("the start refusal east of UTC and across a daylight-saving change (round 4)", () => {
    const plan = fakePlan();
    const utc = (text: string) => Date.parse(text);
    inZone("Asia/Tokyo", () => {
      // fakeT0 (00:30Z) is 09:30 in Tokyo: a working day's start there.
      expect(pastWallEndRefusal(plan, "exit", fakeT0)).toContain("08:30");
      expect(pastWallEndRefusal(plan, "exit", utc("2026-12-02T12:30:00Z"))).toBeNull(); // 21:30
      expect(pastWallEndRefusal(plan, "exit", utc("2026-12-02T23:29:00Z"))).toBeNull(); // 08:29
      expect(pastWallEndRefusal(plan, "exit", utc("2026-12-02T23:31:00Z"))).not.toBeNull(); // 08:31
    });
    inZone("Europe/London", () => {
      // 2027-03-28 springs forward: 07:45Z is 08:45 BST (refused), 19:30Z is 20:30 BST (a night).
      expect(pastWallEndRefusal(plan, "exit", utc("2027-03-28T07:45:00Z"))).not.toBeNull();
      expect(pastWallEndRefusal(plan, "exit", utc("2027-03-28T19:30:00Z"))).toBeNull();
      // 2026-10-25 falls back: 08:15Z is 08:15 GMT (a night's end), 19:30Z is 19:30 GMT (refused).
      expect(pastWallEndRefusal(plan, "exit", utc("2026-10-25T08:15:00Z"))).toBeNull();
      expect(pastWallEndRefusal(plan, "exit", utc("2026-10-25T19:30:00Z"))).not.toBeNull();
    });
  });

  it("R1: a report written one second before its step's start stamp is not this run's", async () => {
    const m = await make();
    const pass = m.behaviours.firstrun;
    m.behaviours.firstrun = {
      ...pass,
      act: async (spec, fake) => {
        await pass?.act?.(spec, fake);
        const report = spec.argv[spec.argv.indexOf("--report") + 1] as string;
        const stamp = statSync(join(runDir(fake), "steps", "firstrun", ".started")).mtimeMs;
        const before = (stamp - 1000) / 1000;
        for (const index of [1, 2])
          await utimes(join(report, `replay-${index}`, "report.json"), before, before);
      }
    };
    const result = await runOne(m.options(), m.ports);
    const saved = record(m, "I-01");
    expect(unitsOf(saved, "firstrun").map((unit) => unit.reportReadable)).toEqual([false, false]);
    expect(missingReason(saved, "firstrun.replay1.minutes")?.status).toBe("missing");
    expect(result.line?.verdict).toBe("red");
  });

  it("R4: a worktree process started two seconds before the step is listed and left alone", async () => {
    const m = await make();
    m.behaviours.ratchet = {
      durationMs: 60_000,
      act: (_spec, fake) => {
        fake.rows.push({
          pid: 55_557,
          ppid: 1,
          startedAtMs: fake.wallMs - 2_000,
          command: `node ${fake.worktree}/scripts/nightly/provision.ts --check`
        });
      }
    };
    await runOne(m.options(), m.ports);
    expect(m.signals.some((signal) => signal.startsWith("55557 "))).toBe(false);
    expect(stepOf(record(m, "I-01"), "ratchet").survivors[0]).toContain("left alone");
  });

  it("SIGTERM in a run takes the exception's path: sidecar and group ended, lock line and caffeinate released, then exit 143", async () => {
    const m = await fakeMachine(sidecarPlan());
    try {
      const order: string[] = [];
      const lock = () => existsSync(m.lockPath);
      m.ports.startSidecar = async () => ({
        stop: async () => {
          order.push(`sidecar stop lock:${lock()}`);
        }
      });
      const signalGroup = m.ports.signalGroup;
      m.ports.signalGroup = (pgid, signal) => {
        order.push(`${signal} group lock:${lock()}`);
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
      let defect: Record<string, any> | null = null;
      const sleep = m.ports.sleep;
      let fired = false;
      m.ports.sleep = async (ms) => {
        await sleep(ms);
        if (fired || !m.spawned.some((spawned) => spawned.spec.stepId === "firstrun")) return;
        fired = true;
        order.length = 0; // the earlier steps' own ends are not this signal's
        await endOnSignal(
          "SIGTERM",
          () => undefined,
          (code) => order.push(`exit ${code} lock:${lock()}`)
        );
        defect = JSON.parse(readFileSync(join(m.logDir, "I-01", "defect.json"), "utf8"));
        throw new Error("the process has exited"); // process.exit: nothing runs after it
      };
      await expect(runOne(m.options(), m.ports)).rejects.toThrow();
      expect(order[0]).toBe("sidecar stop lock:true");
      expect(order).toContain("SIGTERM group lock:true");
      const exit = order.findIndex((entry) => entry.startsWith("exit"));
      expect(order[exit]).toBe("exit 143 lock:false");
      expect(order.indexOf("caffeinate stop")).toBeLessThan(exit);
      expect(defect).toMatchObject({ step: "firstrun" });
      expect((defect as unknown as { error: string }).error).toContain("SIGTERM");
      expect(lines(m)).toEqual([]);
    } finally {
      await m.cleanup();
    }
  });

  it("the signal handlers cover SIGTERM, SIGINT and SIGHUP in every mode; with no run in flight they exit at once", async () => {
    const handlers = new Map<string, () => void>();
    const codes: number[] = [];
    installSignalHandlers(
      () => undefined,
      (code) => codes.push(code),
      (signal, handler) => handlers.set(signal, handler)
    );
    expect([...handlers.keys()]).toEqual(["SIGTERM", "SIGINT", "SIGHUP"]);
    handlers.get("SIGHUP")?.();
    // Round 5: a later signal is ignored (the first one's cleanup, here empty, decides the exit).
    handlers.get("SIGINT")?.();
    await new Promise((resolveTick) => setImmediate(resolveTick));
    expect(codes).toEqual([129]);
    expect(readFileSync(new URL("./run.ts", import.meta.url), "utf8")).toMatch(
      /installSignalHandlers\(ports\.log, \(code\) => process\.exit\(code\)\);\n {2}if \(values\.nightly\)/u
    );
  });

  it("a throw between the sidecar's start and the step's registration (the command file) stops the sidecar", async () => {
    const m = await fakeMachine(sidecarPlan());
    try {
      let stopped = 0;
      m.ports.startSidecar = async () => ({
        stop: async () => {
          stopped += 1;
        }
      });
      m.behaviours.ratchet = {
        durationMs: 60_000,
        act: async (_spec, fake) => {
          // The step's command.json cannot be written: a directory holds its name.
          await mkdir(join(fake.logDir, "I-01", "steps", "firstrun", "command.json"), {
            recursive: true
          });
        }
      };
      await expect(runOne(m.options(), m.ports)).rejects.toThrow(/EISDIR|directory/u);
      expect(stopped).toBe(1);
    } finally {
      await m.cleanup();
    }
  });
});

describe("T194b round 4: a signal while a read is in flight", () => {
  /** Records the order of the ends: pg_ctl, caffeinate and the exit, each with the lock's state. */
  const watchEnds = (m: FakeMachine) => {
    const order: string[] = [];
    const lock = () => existsSync(m.lockPath);
    const pgStop = m.ports.pgStopImmediate;
    m.ports.pgStopImmediate = async (dir) => {
      order.push(`pg_ctl ${dir} lock:${lock()}`);
      return pgStop(dir);
    };
    const caffeinate = m.ports.caffeinate;
    m.ports.caffeinate = (pid) => {
      const held = caffeinate(pid);
      return {
        stop: () => {
          order.push(`caffeinate stop lock:${lock()}`);
          held.stop();
        }
      };
    };
    const signalled: { done: Promise<void> | null } = { done: null };
    const fire = () => {
      setImmediate(() => {
        signalled.done = endOnSignal(
          "SIGTERM",
          () => undefined,
          (code) => order.push(`exit ${code} lock:${lock()}`)
        );
      });
    };
    return { order, signalled, fire };
  };
  /** A server as the read's port starts it: its postmaster.pid and its process row. */
  const serverUp = (m: FakeMachine, data: string, pid: number) => {
    const startedAt = m.wallMs;
    mkdirSync(data, { recursive: true });
    writeFileSync(join(data, "postmaster.pid"), pidFile(pid, data, startedAt));
    m.rows.push({
      pid,
      ppid: 1,
      startedAtMs: startedAt,
      command: `${m.worktree}/vendor/sidecars/postgres/bin/postgres -D ${data}`
    });
  };

  it("SIGTERM aborts a KPI read whose server is still starting; it is stopped once up, before the lock and caffeinate go", async () => {
    const m = await make();
    const ends = watchEnds(m);
    const data = join(runDir(m), "steps", "ratchet", "read-server", "pg");
    let aborted = false;
    const read = m.ports.readKpis;
    m.ports.readKpis = (planRead, context) => {
      if (context.step.id !== "ratchet") return read(planRead, context);
      ends.fire();
      // The server is still starting at the abort: it comes up a moment later, then the read ends.
      return new Promise<never>((_resolve, reject) => {
        context.signal?.addEventListener("abort", () => {
          aborted = true;
          setImmediate(() => {
            serverUp(m, data, 7300);
            reject(new Error("aborted"));
          });
        });
      });
    };
    await expect(runOne(m.options(), m.ports)).rejects.toThrow(/SIGTERM/u);
    await ends.signalled.done;
    expect(aborted).toBe(true);
    expect(m.pgStops).toEqual([data]);
    const { order } = ends;
    expect(order[0]).toBe(`pg_ctl ${data} lock:true`);
    const exit = order.findIndex((entry) => entry.startsWith("exit"));
    expect(order[exit]).toBe("exit 143 lock:false");
    expect(order.indexOf("caffeinate stop lock:false")).toBeLessThan(exit);
    const defect = JSON.parse(readFileSync(join(m.logDir, "I-01", "defect.json"), "utf8"));
    expect(defect.step).toBe("ratchet");
    expect((defect.killed as string[]).join("\n")).toContain("the read");
    expect((defect.killed as string[]).join("\n")).toContain(`pg_ctl stop -m immediate ${data}`);
    expect(lines(m)).toEqual([]);
  });

  it("SIGTERM aborts a tally read in flight through its signal and stops its server, before the lock and caffeinate go", async () => {
    const m = await make();
    const ends = watchEnds(m);
    let folderRead = "";
    let signal: AbortSignal | undefined;
    const readDatabase = m.ports.tally.readDatabase;
    m.ports.tally = {
      ...m.ports.tally,
      readDatabase: async (folder, since, fatal, abort) => {
        if (folderRead !== "") return readDatabase(folder, since, fatal, abort);
        folderRead = folder;
        signal = abort;
        serverUp(m, folder, 7301);
        ends.fire();
        return new Promise<never>((_resolve, reject) => {
          abort?.addEventListener("abort", () => reject(new Error("aborted")));
        });
      }
    };
    await expect(runOne(m.options(), m.ports)).rejects.toThrow(/SIGTERM/u);
    await ends.signalled.done;
    expect(folderRead).not.toBe("");
    expect(signal?.aborted).toBe(true);
    expect(m.pgStops).toEqual([folderRead]);
    const { order } = ends;
    expect(order[0]).toBe(`pg_ctl ${folderRead} lock:true`);
    const exit = order.findIndex((entry) => entry.startsWith("exit"));
    expect(order[exit]).toBe("exit 143 lock:false");
    expect(order.indexOf("caffeinate stop lock:false")).toBeLessThan(exit);
    expect(lines(m)).toEqual([]);
  });
});

describe("T194b round 5: what the runner starts is ended before the lock line goes", () => {
  const sidecarPlan = () =>
    fakePlan(
      {},
      fakePlan().steps.map((step) => (step.id === "firstrun" ? { ...step, sidecar: "fr" } : step))
    );
  /**
   * The run's ends in order, each with the lock's state. The lock's release is recorded at its call
   * ("release": an immediate release), so the order does not hang on how slow the real one is (F4).
   */
  const watch = (m: FakeMachine) => {
    const order: string[] = [];
    const lock = () => existsSync(m.lockPath);
    m.ports.acquireHold = async (options) => {
      const hold = await acquireDelegatedHold(options);
      return {
        ...hold,
        release: () => {
          order.push("release");
          return hold.release();
        }
      };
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
    const signalGroup = m.ports.signalGroup;
    m.ports.signalGroup = (pgid, signal) => {
      order.push(`${signal} group lock:${lock()}`);
      signalGroup(pgid, signal);
    };
    const pgStop = m.ports.pgStopImmediate;
    m.ports.pgStopImmediate = async (dir) => {
      order.push(`pg_ctl ${dir} lock:${lock()}`);
      return pgStop(dir);
    };
    const exit = (code: number) => order.push(`exit ${code} lock:${lock()}`);
    const signalled: { done: Promise<void> | null } = { done: null };
    const fire = () => {
      setImmediate(() => {
        signalled.done = endOnSignal("SIGTERM", () => undefined, exit);
      });
    };
    return { order, lock, exit, signalled, fire };
  };
  /** Resolves once the runner's clock has moved `ms` past now, or after `realMs` of real time. */
  const clockOrReal = (m: FakeMachine, ms: number, realMs: number) =>
    new Promise<"clock" | "real">((resolveWhen) => {
      const from = m.monoMs;
      const until = Date.now() + realMs;
      const poll = () => {
        if (m.monoMs >= from + ms) resolveWhen("clock");
        else if (Date.now() >= until) resolveWhen("real");
        else setImmediate(poll);
      };
      poll();
    });
  const defectOf = (m: FakeMachine) =>
    JSON.parse(readFileSync(join(m.logDir, "I-01", "defect.json"), "utf8")) as {
      killed: string[];
      survivors: string[];
      notes: string[];
    };
  const serverUp = (m: FakeMachine, data: string, pid: number) => {
    mkdirSync(data, { recursive: true });
    writeFileSync(join(data, "postmaster.pid"), pidFile(pid, data, m.wallMs));
    m.rows.push({
      pid,
      ppid: 1,
      startedAtMs: m.wallMs,
      command: `${m.worktree}/vendor/sidecars/postgres/bin/postgres -D ${data}`
    });
  };

  it("F2: SIGTERM while the step's sidecar is still starting waits for it to come up and stops it before the lock line, caffeinate and the exit", async () => {
    const m = await make(sidecarPlan());
    const w = watch(m);
    m.ports.startSidecar = async () => {
      w.fire();
      // It comes up 30 s later on the runner's clock (a bounded wait beats it) or after 300 ms of
      // real time (nothing waits for it).
      await clockOrReal(m, 30_000, 300);
      w.order.push("sidecar up");
      return { stop: async () => void w.order.push(`sidecar stop lock:${w.lock()}`) };
    };
    await expect(runOne(m.options(), m.ports)).rejects.toThrow(/SIGTERM/u);
    await w.signalled.done;
    const { order } = w;
    const exit = order.findIndex((entry) => entry.startsWith("exit"));
    expect(order.filter((entry) => entry.startsWith("sidecar stop"))).toEqual([
      "sidecar stop lock:true"
    ]);
    expect(order.indexOf("sidecar stop lock:true")).toBeLessThan(order.indexOf("release"));
    expect(order.indexOf("release")).toBeLessThan(exit);
    expect(order.indexOf("caffeinate stop")).toBeLessThan(exit);
    expect(order[exit]).toBe("exit 143 lock:false");
    expect(defectOf(m).killed.join("\n")).toContain("the sidecar of firstrun (starting) aborted");
    expect(lines(m)).toEqual([]);
  });

  it("F2: SIGTERM during a prepare clone aborts its cp and names the half clone left in the run's folder, before the lock line goes", async () => {
    const m = await make();
    const w = watch(m);
    const clone = m.ports.clone;
    let half = "";
    m.ports.clone = async (from, to, signal) => {
      if (!to.endsWith("firstrun-hybrid-f6")) return clone(from, to, signal);
      half = to;
      w.fire();
      return new Promise<void>((_resolve, reject) => {
        signal?.addEventListener("abort", () => {
          mkdirSync(join(to, "partial"), { recursive: true });
          w.order.push(`cp aborted lock:${w.lock()}`);
          reject(new Error("The operation was aborted"));
        });
      });
    };
    await expect(runOne(m.options(), m.ports)).rejects.toThrow();
    await w.signalled.done;
    const { order } = w;
    const exit = order.findIndex((entry) => entry.startsWith("exit"));
    expect(half).not.toBe("");
    expect(order.indexOf("cp aborted lock:true")).toBeGreaterThanOrEqual(0);
    expect(order.indexOf("cp aborted lock:true")).toBeLessThan(order.indexOf("release"));
    expect(order[exit]).toBe("exit 143 lock:false");
    const defect = defectOf(m);
    expect(defect.survivors).toContain(
      `half clone ${half} left inside the run's folder (its cp -cR was aborted)`
    );
    expect(existsSync(half)).toBe(true); // named, never deleted
  });

  it("F3: a second signal during the cleanup is logged and ignored; the runner exits once, with the first signal's code, after the lock line goes", async () => {
    const m = await make(sidecarPlan());
    const w = watch(m);
    const handlers = new Map<string, () => void>();
    const logs: string[] = [];
    const codes: number[] = [];
    installSignalHandlers(
      (message) => logs.push(message),
      (code) => {
        codes.push(code);
        w.exit(code);
      },
      (signal, handler) => handlers.set(signal, handler)
    );
    m.ports.startSidecar = async () => ({
      stop: async () => {
        // Inside the first signal's cleanup: two more, of another kind and of the same kind.
        handlers.get("SIGINT")?.();
        handlers.get("SIGTERM")?.();
        w.order.push(`sidecar stop lock:${w.lock()}`);
      }
    });
    const sleep = m.ports.sleep;
    let fired = false;
    m.ports.sleep = async (ms) => {
      await sleep(ms);
      if (fired || !m.spawned.some((spawned) => spawned.spec.stepId === "firstrun")) return;
      fired = true;
      handlers.get("SIGTERM")?.();
    };
    await expect(runOne(m.options(), m.ports)).rejects.toThrow(/SIGTERM/u);
    for (let tick = 0; tick < 200 && codes.length === 0; tick += 1)
      await new Promise((resolveTick) => setImmediate(resolveTick));
    expect(codes).toEqual([143]);
    const exit = w.order.findIndex((entry) => entry.startsWith("exit"));
    expect(w.order[exit]).toBe("exit 143 lock:false");
    expect(w.order.indexOf("sidecar stop lock:true")).toBeLessThan(exit);
    expect(logs.filter((line) => line.includes("ignored"))).toEqual([
      expect.stringMatching(/^SIGINT during the cleanup of SIGTERM: ignored/u),
      expect.stringMatching(/^SIGTERM during the cleanup of SIGTERM: ignored/u)
    ]);
  });

  it("F3: a cleanup past its own bound is cut short: the runner exits once, with the first signal's code", async () => {
    const handlers = new Map<string, () => void>();
    const logs: string[] = [];
    const codes: number[] = [];
    installSignalHandlers(
      (message) => logs.push(message),
      (code) => codes.push(code),
      (signal, handler) => handlers.set(signal, handler),
      { boundMs: 20, end: () => new Promise<void>(() => undefined) }
    );
    handlers.get("SIGHUP")?.();
    handlers.get("SIGTERM")?.();
    await new Promise((resolveWait) => setTimeout(resolveWait, 150));
    expect(codes).toEqual([129]);
    expect(
      logs.some((line) => line.startsWith("SIGTERM during the cleanup of SIGHUP: ignored"))
    ).toBe(true);
    expect(logs.some((line) => line.includes("did not end within its bound"))).toBe(true);
    // The real bound: the sum of the cleanup's bounded waits (run.ts says which).
    expect(signalCleanupBoundMs).toBeGreaterThanOrEqual(15 * 60_000);
  });

  it("F4: the lock line goes and the runner exits only after the step's end (an immediate release)", async () => {
    const m = await make(sidecarPlan());
    const w = watch(m);
    m.ports.startSidecar = async () => ({
      stop: async () => void w.order.push(`sidecar stop lock:${w.lock()}`)
    });
    const sleep = m.ports.sleep;
    let fired = false;
    m.ports.sleep = async (ms) => {
      await sleep(ms);
      if (fired || !m.spawned.some((spawned) => spawned.spec.stepId === "firstrun")) return;
      fired = true;
      w.order.length = 0; // the earlier steps' own ends are not this signal's
      await endOnSignal("SIGTERM", () => undefined, w.exit);
      throw new Error("the process has exited"); // process.exit: nothing runs after it
    };
    await expect(runOne(m.options(), m.ports)).rejects.toThrow();
    const { order } = w;
    const release = order.indexOf("release");
    expect(order.indexOf("SIGKILL group lock:true")).toBeGreaterThan(0);
    expect(order.indexOf("SIGKILL group lock:true")).toBeLessThan(release);
    expect(order.indexOf("caffeinate stop")).toBeGreaterThan(release);
    expect(order[order.findIndex((entry) => entry.startsWith("exit"))]).toBe("exit 143 lock:false");
  });

  it("F4: the lock line goes and the runner exits only after the read's end (an immediate release)", async () => {
    const m = await make();
    const w = watch(m);
    const data = join(runDir(m), "steps", "ratchet", "read-server", "pg");
    const read = m.ports.readKpis;
    m.ports.readKpis = (planRead, context) => {
      if (context.step.id !== "ratchet") return read(planRead, context);
      w.fire();
      return new Promise<never>((_resolve, reject) => {
        context.signal?.addEventListener("abort", () => {
          setImmediate(() => {
            serverUp(m, data, 7310);
            reject(new Error("aborted"));
          });
        });
      });
    };
    await expect(runOne(m.options(), m.ports)).rejects.toThrow(/SIGTERM/u);
    await w.signalled.done;
    const { order } = w;
    expect(order.indexOf(`pg_ctl ${data} lock:true`)).toBeGreaterThanOrEqual(0);
    expect(order.indexOf(`pg_ctl ${data} lock:true`)).toBeLessThan(order.indexOf("release"));
    expect(order.indexOf("release")).toBeLessThan(order.indexOf("caffeinate stop"));
  });

  it("F5: a read stopped by its own timeout is awaited (bounded) before the record and the line, and the server it brought up after the abort is stopped", async () => {
    const m = await make(fakePlan({ readTimeoutMinutes: 1 }));
    const data = join(runDir(m), "steps", "ratchet", "read-server", "pg");
    let aborted = false;
    let settled = false;
    const read = m.ports.readKpis;
    m.ports.readKpis = (planRead, context) => {
      if (context.step.id !== "ratchet") return read(planRead, context);
      return new Promise<never>((_resolve, reject) => {
        context.signal?.addEventListener("abort", () => {
          aborted = true;
          // Its server is still starting: it is up 30 s later on the runner's clock, then the
          // read settles (nothing waits for it: it never settles).
          void clockOrReal(m, 30_000, 300).then((by) => {
            if (by === "real") return;
            serverUp(m, data, 7400);
            settled = true;
            reject(new Error("aborted"));
          });
        });
      });
    };
    const result = await runOne(m.options(), m.ports);
    expect(aborted).toBe(true);
    expect(settled).toBe(true);
    expect(m.pgStops).toEqual([data]);
    expect(stepOf(record(m, "I-01"), "ratchet").killed.join("\n")).toContain(
      `pg_ctl stop -m immediate ${data}`
    );
    expect(result.line).not.toBeNull();
  });
});
