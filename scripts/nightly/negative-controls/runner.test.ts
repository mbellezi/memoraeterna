/* eslint-disable @typescript-eslint/no-explicit-any -- records read back from JSON are walked loosely in assertions */
// T194b's negative controls (exit-runs.md 8): ten faults put into one run through `run.ts`'s
// `runOne` on the fake machine. Each must leave the run not green, for the reason named: a miss
// counts, an absent copy or an unreadable database is unmeasured, a real remote row counts, a file
// changed after the lock unmeasures every tally, and a missing report, an exit 1 with passing
// replays, a SIGKILL, a crash or a timeout with passing reports and a survivor each fail their unit.
import { readFileSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  fakeMachine,
  fakePlan,
  observation,
  remoteRow,
  writeFirstrunReport,
  writeJourneys,
  type FakeMachine
} from "../run-fakes.ts";
import { runOne, type RunPlan } from "../run.ts";
import { commitA } from "../test-fixtures.ts";

// The fake machine's clock (`fakeT0`, 00:30Z) is a night start only where it is evening or night
// locally, and the start refusals read the machine's zone, which follows the owner's travel: the
// file pins its zone as `run.test.ts` does (round 5; vitest's forks pool gives it its own process).
process.env.TZ = "America/Sao_Paulo";

let machine: FakeMachine | null = null;

afterEach(async () => {
  await machine?.cleanup();
  machine = null;
});

async function run(setup: (m: FakeMachine) => void, plan?: RunPlan) {
  machine = await fakeMachine(plan);
  setup(machine);
  const result = await runOne(machine.options(), machine.ports);
  const record = JSON.parse(
    readFileSync(join(machine.logDir, result.runId, "run.json"), "utf8")
  ) as Record<string, any>;
  return { result, record, line: result.line };
}

const reportDir = (spec: { argv: readonly string[] }) =>
  spec.argv[spec.argv.indexOf("--report") + 1] as string;
const cassetteDir = (spec: { argv: readonly string[] }) =>
  spec.argv[spec.argv.indexOf("--cassette-dir") + 1] as string;
const firstrunUnits = (record: Record<string, any>) =>
  (record.steps as { id: string; units: Record<string, unknown>[] }[]).find(
    (step) => step.id === "firstrun"
  )?.units ?? [];

describe("negative controls: the runner", () => {
  it("a journeys miss counts (misses >= 1, red by rule 1)", async () => {
    const { line, record } = await run((m) => {
      m.behaviours.j1 = {
        durationMs: 60_000,
        act: (spec, fake) => writeJourneys(fake, spec, { passed: true, misses: 1 })
      };
    });
    expect(record.tally.byStep.j1.misses).toBeGreaterThanOrEqual(1);
    expect(line).toMatchObject({ verdict: "red", rule: 1 });
  });

  it("a first-run miss counts (misses >= 1, red by rule 1)", async () => {
    const { line, record } = await run((m) => {
      const pass = m.behaviours.firstrun;
      m.behaviours.firstrun = {
        ...pass,
        act: async (spec, fake) => {
          await pass?.act?.(spec, fake);
          await mkdir(join(cassetteDir(spec), "misses"), { recursive: true });
          await writeFile(join(cassetteDir(spec), "misses", "summary-1.json"), "{}");
        }
      };
    });
    expect(record.tally.byStep.firstrun.misses).toBe(1);
    expect(line).toMatchObject({ verdict: "red", rule: 1 });
  });

  it("an absent cassette copy is unmeasured (red by rule 1)", async () => {
    const { line, record } = await run((m) => {
      const pass = m.behaviours.firstrun;
      m.behaviours.firstrun = {
        ...pass,
        act: async (spec, fake) => {
          await pass?.act?.(spec, fake);
          await rename(cassetteDir(spec), `${cassetteDir(spec)}.gone`);
        }
      };
    });
    const entry = (record.tally.unmeasured as { step: string; reason: string }[]).find(
      (item) => item.step === "firstrun"
    );
    expect(entry?.reason).toContain("is absent");
    expect(line).toMatchObject({ verdict: "red", rule: 1 });
    expect(line?.reasons.join(" ")).toContain("unmeasured");
  });

  it("an unreadable database is unmeasured after three tries (red by rule 1)", async () => {
    const { line, record } = await run((m) => {
      m.databases.firstrun = "unreadable";
    });
    expect(record.tallyReads.firstrun[0]).toMatchObject({ tries: 3, ok: false });
    expect((record.tally.unmeasured as { step: string }[]).map((item) => item.step)).toContain(
      "firstrun"
    );
    expect(firstrunUnits(record).at(-1)?.fatalJobs).toBeNull();
    expect(line).toMatchObject({ verdict: "red", rule: 1 });
  });

  it("a real remote row counts (realRemoteRows >= 1, red by rule 1)", async () => {
    const { line, record } = await run((m) => {
      m.databases.firstrun = {
        remoteRows: [remoteRow],
        fatalJobs: 0,
        deciderSkips: 0,
        rankerNotValidated: 0
      };
    });
    expect(record.tally.byStep.firstrun.realRemoteRows).toBeGreaterThanOrEqual(1);
    expect(record.tally.dollars).toBeGreaterThan(0);
    expect(line).toMatchObject({ verdict: "red", rule: 1 });
  });

  it("a file changed after the lock unmeasures every started step's tally", async () => {
    const { line, record } = await run((m) => {
      m.observations = [
        observation(commitA),
        observation(commitA, { newerFiles: ["node_modules/pg/lib/client.js"] })
      ];
    });
    expect(line).toMatchObject({ verdict: "red", rule: 1 });
    const started = (record.steps as { id: string; started: boolean }[]).filter(
      (step) => step.started
    );
    for (const step of started)
      expect(
        line?.reasons.some((reason) => reason.startsWith(`tally of ${step.id} unmeasured`))
      ).toBe(true);
  });

  it("a missing unit report fails its unit", async () => {
    const { line, record } = await run((m) => {
      m.behaviours.firstrun = {
        durationMs: 20 * 60_000,
        act: (spec) => writeFirstrunReport(reportDir(spec), 1, true)
      };
    });
    expect(firstrunUnits(record)[1]).toMatchObject({
      id: "firstrun.replay2",
      reportReadable: false
    });
    expect(line?.verdict).toBe("red");
    expect(line?.reasons.join(" ")).toContain("firstrun.replay2");
  });

  it("an exit 1 with every replay passed fails the last unit with that code", async () => {
    const { line, record } = await run((m) => {
      m.behaviours.firstrun = { ...m.behaviours.firstrun, code: 1 };
    });
    expect(firstrunUnits(record)[0]).toMatchObject({ state: "done", exitCode: 0 });
    expect(firstrunUnits(record)[1]).toMatchObject({ state: "failed", exitCode: 1 });
    expect(line?.verdict).toBe("red");
  });

  it("a SIGKILL fails the step's units (crashed)", async () => {
    const { line, record } = await run((m) => {
      m.behaviours.ratchet = { durationMs: 30_000, signal: "SIGKILL" };
    });
    const ratchet = (record.steps as { id: string; units: Record<string, unknown>[] }[]).find(
      (step) => step.id === "ratchet"
    );
    expect(ratchet?.units[0]).toMatchObject({ state: "crashed", exitCode: null });
    expect(line?.verdict).toBe("red");
  });

  it("a crash with passing reports (a signal the runner did not send) fails the last unit (U3)", async () => {
    const { line, record } = await run((m) => {
      m.behaviours.firstrun = { ...m.behaviours.firstrun, signal: "SIGSEGV" };
    });
    expect(firstrunUnits(record).map((unit) => unit.state)).toEqual(["done", "crashed"]);
    expect(firstrunUnits(record)[1]).toMatchObject({ exitCode: null });
    expect(line).toMatchObject({ verdict: "red", rule: 3 });
  });

  it("a timeout with passing reports fails the last unit too", async () => {
    // The first run's timeout shortened to 25 min, so the fake clock beats fewer times.
    const plan = fakePlan({}, [
      ...fakePlan().steps.map((step) =>
        step.id === "firstrun" ? { ...step, timeoutMinutes: 25 } : step
      )
    ]);
    const { line, record } = await run((m) => {
      m.behaviours.firstrun = { ...m.behaviours.firstrun, durationMs: 60 * 60_000 };
    }, plan);
    expect(firstrunUnits(record).map((unit) => unit.state)).toEqual(["done", "timeout"]);
    expect(line?.verdict).toBe("red");
  });

  it("a Memora Electron surviving its step fails the step's last unit and is stopped", async () => {
    const { line, record, result } = await run((m) => {
      const pass = m.behaviours.firstrun;
      m.behaviours.firstrun = {
        ...pass,
        act: async (spec, fake) => {
          await pass?.act?.(spec, fake);
          fake.rows.push({
            pid: 31_337,
            ppid: 1,
            startedAtMs: fake.wallMs,
            command: `${fake.worktree}/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron ${fake.worktree}/apps/desktop`
          });
        }
      };
    });
    expect(result.runId).toBe("I-01");
    const last = firstrunUnits(record).at(-1) as { failures: { reason: string }[] };
    expect(last.failures[0]?.reason).toContain("survivor");
    expect(machine?.signals).toContain("31337 SIGTERM");
    expect(line?.verdict).toBe("red");
  });
});
