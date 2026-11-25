// The tally of one step (T194b, 3.1): miss files, real remote rows, fatal jobs, three tries.
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  collectStepTally,
  countMissFiles,
  readDatabaseFacts,
  readThroughServer,
  remoteFigures,
  TallyTablesMissing,
  tallyRetryWaitMs,
  type DatabaseFacts,
  type StepTallySources,
  type TallyPorts
} from "./cassette-stats.ts";
import { remoteRow } from "./run-fakes.ts";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nightly-tally-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const facts = (overrides: Partial<DatabaseFacts> = {}): DatabaseFacts => ({
  remoteRows: [],
  fatalJobs: 0,
  deciderSkips: 0,
  rankerNotValidated: 0,
  ...overrides
});

function sources(overrides: Partial<StepTallySources> = {}): StepTallySources {
  return {
    step: "firstrun",
    cassetteCopies: [{ name: "firstrun-hybrid-f6", dir: join(dir, "copy") }],
    journeysRunFolders: [],
    reportMisses: null,
    reportLiveLocalMisses: null,
    dataFolders: [join(dir, "profile")],
    since: new Date(0),
    fatalJobs: ["any"],
    ...overrides
  };
}

function ports(read: (attempt: number) => DatabaseFacts, slept: number[] = []): TallyPorts {
  let attempt = 0;
  return {
    countMissFiles,
    exists: async () => true,
    readDatabase: async () => read((attempt += 1)),
    sleep: async (ms) => {
      slept.push(ms);
    }
  };
}

describe("collectStepTally", () => {
  it("a clean step: every field 0, its fatal jobs read", async () => {
    await mkdir(join(dir, "copy"), { recursive: true });
    const result = await collectStepTally(
      sources(),
      ports(() => facts())
    );
    expect(result.tally).toEqual({
      measured: true,
      misses: 0,
      liveLocalMisses: 0,
      liveRemoteTokens: 0,
      realRemoteRows: 0,
      dollars: 0
    });
    expect(result.fatalJobs).toBe(0);
  });

  it("counts miss files and takes the larger of them and the report's", async () => {
    await mkdir(join(dir, "copy", "misses"), { recursive: true });
    await writeFile(join(dir, "copy", "misses", "a.json"), "{}");
    await writeFile(join(dir, "copy", "misses", "b.json"), "{}");
    await writeFile(join(dir, "copy", "misses", "notes.txt"), "");
    expect(
      (
        await collectStepTally(
          sources(),
          ports(() => facts())
        )
      ).tally
    ).toMatchObject({ misses: 2 });
    expect(
      (
        await collectStepTally(
          sources({ reportMisses: 5 }),
          ports(() => facts())
        )
      ).tally
    ).toMatchObject({ misses: 5 });
  });

  it("an absent copy is unmeasured", async () => {
    const result = await collectStepTally(
      sources(),
      ports(() => facts())
    );
    expect(result.tally).toMatchObject({ measured: false });
    expect(result.tally.measured === false && result.tally.reason).toContain("absent");
  });

  it("a database read three times with five minutes between, then unmeasured with fatal jobs not read", async () => {
    await mkdir(join(dir, "copy"), { recursive: true });
    const slept: number[] = [];
    const result = await collectStepTally(
      sources(),
      ports(() => {
        throw new Error("connection refused");
      }, slept)
    );
    expect(slept).toEqual([tallyRetryWaitMs, tallyRetryWaitMs]);
    expect(result.reads[0]).toMatchObject({ tries: 3, ok: false });
    expect(result.tally.measured).toBe(false);
    expect(result.fatalJobs).toBeNull();
  });

  it("a second try that reads counts", async () => {
    await mkdir(join(dir, "copy"), { recursive: true });
    const result = await collectStepTally(
      sources(),
      ports((attempt) => {
        if (attempt === 1) throw new Error("starting up");
        return facts({ fatalJobs: 2 });
      })
    );
    expect(result.tally.measured).toBe(true);
    expect(result.fatalJobs).toBe(2);
    expect(result.reads[0]?.tries).toBe(2);
  });

  it("real remote rows count with tokens and dollars; a replayed or loopback row does not", async () => {
    await mkdir(join(dir, "copy"), { recursive: true });
    const replayed = { ...remoteRow, marks: ["cassette.replayed"] };
    const loopback = { ...remoteRow, baseUrl: "http://127.0.0.1:4010/v1" };
    const result = await collectStepTally(
      sources(),
      ports(() => facts({ remoteRows: [remoteRow, replayed, loopback] }))
    );
    expect(result.tally).toMatchObject({
      realRemoteRows: 1,
      liveRemoteTokens: remoteRow.tokens,
      dollars: 0.01
    });
    expect(remoteFigures([replayed, loopback]).realRemoteRows).toBe(0);
  });

  it("decider skips and unvalidated rankers fail the step's last unit; [] fatal jobs reads none", async () => {
    await mkdir(join(dir, "copy"), { recursive: true });
    const result = await collectStepTally(
      sources({ fatalJobs: [] }),
      ports(() => facts({ fatalJobs: 3, deciderSkips: 1, rankerNotValidated: 2 }))
    );
    expect(result.fatalJobs).toBe(0);
    expect(result.failures).toHaveLength(2);
  });

  it("an absent journeys run folder is unmeasured", async () => {
    const result = await collectStepTally(
      sources({ cassetteCopies: [], dataFolders: [], journeysRunFolders: [join(dir, "gone")] }),
      { ...ports(() => facts()), exists: async () => false }
    );
    expect(result.tally.measured).toBe(false);
  });
});

describe("a database the tally cannot count (T194b round 2)", () => {
  const query =
    (tables: readonly string[]) =>
    async (sql: string, params: unknown[]): Promise<{ rows: Record<string, unknown>[] }> => {
      if (sql.includes("to_regclass"))
        return { rows: [{ t: tables.includes(String(params[0])) ? String(params[0]) : null }] };
      if (sql.includes("from ai_task_runs r")) return { rows: [] };
      return { rows: [{ n: 0 }] };
    };

  it("without ai_task_runs or jobs it is unmeasured, never 0, and not retried", async () => {
    for (const tables of [["jobs"], ["ai_task_runs"], []]) {
      await expect(
        readDatabaseFacts(query(tables), "/clone", new Date(0), ["any"])
      ).rejects.toBeInstanceOf(TallyTablesMissing);
    }
    await expect(
      readDatabaseFacts(query(["ai_task_runs", "jobs"]), "/clone", new Date(0), ["any"])
    ).resolves.toMatchObject({ remoteRows: [], fatalJobs: 0, deciderSkips: 0 });
    const slept: number[] = [];
    const result = await collectStepTally(sources(), {
      ...ports(() => facts(), slept),
      readDatabase: (folder, since, fatal) =>
        readDatabaseFacts(query(["jobs"]), folder, since, fatal)
    });
    expect(result.tally).toMatchObject({ measured: false });
    expect((result.tally as { reason: string }).reason).toContain("no ai_task_runs");
    expect(result.reads[0]).toMatchObject({ tries: 1, ok: false });
    expect(result.fatalJobs).toBeNull();
    expect(slept).toEqual([]);
  });

  it("a failed read is not retried once retries are refused (the run's hard end)", async () => {
    const slept: number[] = [];
    const result = await collectStepTally(sources(), {
      ...ports(() => {
        throw new Error("connection refused");
      }, slept),
      retryAllowed: () => "the hard end has come: no retry after it"
    });
    expect(result.reads[0]).toMatchObject({ tries: 1, ok: false });
    expect((result.tally as { reason: string }).reason).toContain("no retry after it");
    expect(slept).toEqual([]);
  });
});

describe("a read through its own server, aborted (T194b round 4)", () => {
  const server = () => {
    const events: string[] = [];
    let up: (() => void) | null = null;
    const start = () =>
      new Promise<{ stop(): Promise<void> }>((resolveStart) => {
        events.push("starting");
        up = () => {
          events.push("up");
          resolveStart({
            stop: async () => {
              events.push("stopped");
            }
          });
        };
      });
    return { events, start, up: () => up?.() };
  };
  const tick = () => new Promise((resolveTick) => setImmediate(resolveTick));

  it("a server still starting at the abort is stopped once it is up, and the read never runs", async () => {
    const fake = server();
    const controller = new AbortController();
    let used = false;
    const read = readThroughServer(fake.start, controller.signal, async () => {
      used = true;
      return 1;
    });
    const settled = read.then(
      () => "value",
      (error: Error) => error.message
    );
    await tick();
    controller.abort();
    await tick();
    expect(fake.events).toEqual(["starting"]);
    fake.up();
    expect(await settled).toMatch(/aborted/u);
    expect(fake.events).toEqual(["starting", "up", "stopped"]);
    expect(used).toBe(false);
  });

  it("an abort during the read closes its connection and stops its server once; a read that ends stops it too", async () => {
    const fake = server();
    const controller = new AbortController();
    const read = readThroughServer(fake.start, controller.signal, (_server, onEnd) => {
      onEnd(async () => {
        fake.events.push("closed");
      });
      return new Promise<number>((_resolve, reject) => {
        controller.signal.addEventListener("abort", () => {
          setImmediate(() => reject(new Error("connection ended")));
        });
      });
    });
    const settled = read.then(
      () => "value",
      (error: Error) => error.message
    );
    fake.up();
    await tick();
    controller.abort();
    expect(await settled).toBe("connection ended");
    expect(fake.events).toEqual(["starting", "up", "closed", "stopped"]);

    const plain = server();
    const value = readThroughServer(plain.start, undefined, async () => 7);
    plain.up();
    expect(await value).toBe(7);
    expect(plain.events).toEqual(["starting", "up", "stopped"]);
  });
});
