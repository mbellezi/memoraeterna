import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { abFolder, scratchFolder, type RunDeps } from "./ingestion-ab-arm-runner.ts";
import { exportQueries, type Db } from "./ingestion-ab-export.ts";
import { armExportFixture, summaryFixture } from "./ingestion-ab-fixtures.ts";
import { ingestionAbUsage, runIngestionAb, type IngestionAbIo } from "./ingestion-ab.ts";

const commit = "9207f945".padEnd(40, "2");
const helper = "20153469".padEnd(64, "c");
let root = "";

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "memora-ab-cli-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const cli = (args: string[], io: IngestionAbIo = {}) =>
  runIngestionAb(["--root", root, ...args], {
    env: { PATH: "/usr/bin" },
    commitHasLevers: async () => true,
    commitHasLanes: async () => true,
    commitHasCapFile: async () => true,
    ...io
  });

describe("usage", () => {
  it("prints every mode and exits 0 on --help", async () => {
    const result = await cli(["--help"]);
    expect(result).toMatchObject({ exitCode: 0, stderr: "" });
    for (const mode of [
      "--o1",
      "--init-run",
      "--arm",
      "--raise-cap",
      "--export",
      "--arm-report",
      "--panel-pages",
      "--panel-verdict",
      "--report"
    ])
      expect(result.stdout).toContain(mode);
    expect(ingestionAbUsage).toContain("Exit 0 filed, 1 refused");
  });

  it("exits 2, with the reason and the help hint, on a usage error", async () => {
    for (const args of [
      [],
      ["--report", "--o1"],
      ["--bogus"],
      ["--panel-pages"],
      ["--arm", "Z9", "--run", "r"],
      ["--arm-report", "A2", "--run", "r", "--attempt", "3"],
      [
        "--init-run",
        "--run",
        "r",
        "--commit",
        commit,
        "--helper-sha256",
        helper,
        "--floor-threshold",
        "-1"
      ]
    ]) {
      const result = await cli(args);
      expect(result.exitCode, args.join(" ")).toBe(2);
      expect(result.stderr).toContain("--help");
      expect(result.stdout).toBe("");
    }
  });
});

describe("--o1", () => {
  const writeReference = async () => {
    const path = join(root, "reference.json");
    await writeFile(path, JSON.stringify(armExportFixture("A1")));
    return path;
  };

  const writeReferenceSummary = async (overrides: Record<string, unknown> = {}) => {
    const path = join(root, "reference-summary.json");
    await writeFile(
      path,
      JSON.stringify({
        ...summaryFixture("A1"),
        manifest: { name: "golden-small" },
        pin: "extraction",
        ...overrides
      })
    );
    return path;
  };

  it("refuses a reference summary that is not golden-small with pinned extraction, and names the one it was given", async () => {
    const reference = await writeReference();
    const off = await cli([
      "--o1",
      "--reference-export",
      reference,
      "--reference-summary",
      await writeReferenceSummary({ pin: "off" })
    ]);
    expect(off.exitCode).toBe(1);
    expect(off.stderr).toContain("pin off, not extraction");
    const other = await cli([
      "--o1",
      "--reference-export",
      reference,
      "--reference-summary",
      await writeReferenceSummary({ manifest: { name: "other" } })
    ]);
    expect(other.stderr).toContain("manifest other, not golden-small");
    expect((await cli(["--o1", "--reference-export", reference])).exitCode).toBe(2);
    const ok = await cli([
      "--o1",
      "--reference-export",
      reference,
      "--reference-summary",
      await writeReferenceSummary()
    ]);
    expect(ok.exitCode).toBe(0);
    const report = JSON.parse(
      await readFile(join(root, ".cache", "f6", "ab", "o1", "o1.json"), "utf8")
    );
    expect(report.reference.summary).toMatchObject({ manifest: "golden-small", pin: "extraction" });
    expect(report.dryRun.named).toContain("reference-summary.json");
  });

  it("writes o1.json and o1.md with the forecast, the dry run and 'none' for the floor, and exits 0", async () => {
    const result = await cli([
      "--o1",
      "--reference-export",
      await writeReference(),
      "--reference-summary",
      await writeReferenceSummary()
    ]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("## R30 forecast of L1 + L2b");
    expect(result.stdout).toContain("pair: **none**");
    expect(result.stdout).toContain("T184 is skipped");
    const out = join(root, ".cache", "f6", "ab", "o1");
    const report = JSON.parse(await readFile(join(out, "o1.json"), "utf8"));
    expect(report).toMatchObject({
      format: "memora-ab-o1",
      floor: { pair: null, threshold: 0.85 }
    });
    expect(report.dryRun.r30).toBeCloseTo(33);
    expect(await readFile(join(out, "o1.md"), "utf8")).toContain("# O1");
  });

  it("names the pair, the pre-estimate and the threshold when two recordings qualify", async () => {
    const files: string[] = [];
    for (const [name, shape] of [
      ["first", { startOffsetMs: 0 }],
      ["second", { startOffsetMs: 1000, dropTotal: 28 }]
    ] as const) {
      const summary = join(root, `${name}-summary.json`);
      const exported = join(root, `${name}-export.json`);
      await writeFile(summary, JSON.stringify(summaryFixture("A1", shape)));
      await writeFile(exported, JSON.stringify(armExportFixture("A1", shape)));
      files.push(`${summary}:${exported}`);
    }
    const out = join(root, "o1-out");
    const result = await cli([
      "--o1",
      "--reference-export",
      await writeReference(),
      "--reference-summary",
      await writeReferenceSummary(),
      "--recording",
      files[0]!,
      "--recording",
      files[1]!,
      "--out",
      out,
      "--window",
      "7000"
    ]);
    expect(result.exitCode).toBe(0);
    const report = JSON.parse(await readFile(join(out, "o1.json"), "utf8"));
    expect(report.floor.preEstimate).toBeCloseTo(112 / 140);
    expect(report.floor.threshold).toBeCloseTo(0.75);
    expect(report.toRecord.floor).toMatch(
      /floor pre-estimate: 0\.8000 between .*first-summary\.json and .*second-summary\.json/
    );
    expect(report.forecast.assumptions[0]).toContain("windows of 7000 characters");
  });

  it("refuses a missing reference, a reference of another shape and a malformed recording", async () => {
    const missing = await cli([
      "--o1",
      "--reference-export",
      join(root, "none.json"),
      "--reference-summary",
      await writeReferenceSummary()
    ]);
    expect(missing.exitCode).toBe(1);
    expect(missing.stderr).toContain("the reference export is missing");
    const wrong = join(root, "wrong.json");
    await writeFile(wrong, JSON.stringify({ format: "other" }));
    expect(
      (
        await cli([
          "--o1",
          "--reference-export",
          wrong,
          "--reference-summary",
          await writeReferenceSummary()
        ])
      ).stderr
    ).toContain("is not an arm export");
    const reference = await writeReference();
    const bad = await cli([
      "--o1",
      "--reference-export",
      reference,
      "--reference-summary",
      await writeReferenceSummary(),
      "--recording",
      "only-one-part"
    ]);
    expect(bad.exitCode).toBe(2);
    expect(bad.stderr).toContain("--recording is <summary.json>:<export.json>");
    expect((await cli(["--o1"])).exitCode).toBe(2);
  });
});

describe("--init-run and --arm", () => {
  const initArgs = ["--run", "r1", "--commit", commit, "--helper-sha256", helper];

  it("registers the run once and plans an arm without writing or starting anything", async () => {
    const init = await cli(["--init-run", ...initArgs, "--floor-threshold", "0.85"]);
    expect(init.exitCode).toBe(0);
    expect(init.stdout).toContain(`build commit ${commit}`);
    expect((await cli(["--init-run", ...initArgs, "--floor-threshold", "0.85"])).stderr).toContain(
      "already has a run.json"
    );

    await mkdir(scratchFolder(root, "r1", "A1", 1), { recursive: true });
    const plan = await cli(
      [
        "--arm",
        "A1",
        "--run",
        "r1",
        "--profile",
        scratchFolder(root, "r1", "A1", 1),
        "--helper-sha256",
        helper,
        "--ranker-validated",
        "--credential-synced"
      ],
      { head: commit }
    );
    expect(plan.exitCode).toBe(0);
    expect(plan.stdout).toContain("Plan for A1 (attempt 1), nothing written, nothing started");
    expect(plan.stdout).toContain("MEMORA_GOLDEN_MAX_TOKENS=1200000");
    expect(plan.stdout).toContain("MEMORA_GRAPH_WINDOW=off");
    expect(plan.stdout).toContain("Add --launch to run it.");
    expect(existsSync(join(abFolder(root, "r1"), "A1"))).toBe(false);
  });

  it("refuses a plan while the shell holds a knob the arm does not set, naming the name and not the value", async () => {
    await cli(["--init-run", ...initArgs, "--floor-threshold", "0.85"]);
    await mkdir(scratchFolder(root, "r1", "A1", 1), { recursive: true });
    const result = await cli(
      [
        "--arm",
        "A1",
        "--run",
        "r1",
        "--profile",
        scratchFolder(root, "r1", "A1", 1),
        "--helper-sha256",
        helper,
        "--ranker-validated",
        "--credential-synced"
      ],
      { head: commit, env: { PATH: "/usr/bin", OPENAI_API_KEY: "sk-secret-value" } }
    );
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("the launching shell holds OPENAI_API_KEY");
    expect(result.stderr).not.toContain("sk-secret-value");
  });

  it("files an arm whose runner died with --arm-finish, void when it left no summary", async () => {
    await cli(["--init-run", ...initArgs, "--floor-threshold", "0.85"]);
    const profile = scratchFolder(root, "r1", "A1", 1);
    await mkdir(profile, { recursive: true });
    const failed = await cli(
      [
        "--arm",
        "A1",
        "--run",
        "r1",
        "--profile",
        profile,
        "--helper-sha256",
        helper,
        "--ranker-validated",
        "--credential-synced",
        "--launch",
        "--lock-file",
        join(root, "lock-finish")
      ],
      {
        head: commit,
        runDeps: {
          now: () => new Date("2026-11-23T23:00:00.000Z"),
          pid: () => 7,
          startApp: async ({ logPath }) => {
            await writeFile(logPath, "log\n");
            return { exitCode: null, stoppedBy: "signal:SIGINT" };
          }
        }
      }
    );
    expect(failed.exitCode).toBe(4);
    expect(failed.stderr).toContain("ended by signal:SIGINT");
    expect(
      JSON.parse(await readFile(join(abFolder(root, "r1"), "A1", "validity.json"), "utf8"))
        .noSummary
    ).toBe(true);
    // Nothing is unfinished, so there is nothing to finish.
    const again = await cli(["--arm-finish", "A1", "--run", "r1"]);
    expect(again.exitCode).toBe(1);
    expect(again.stderr).toContain("already finished");
  });

  it("refuses with a named reason: no attestation, another commit", async () => {
    await cli(["--init-run", ...initArgs, "--floor-threshold", "0.85"]);
    await mkdir(scratchFolder(root, "r1", "A1", 1), { recursive: true });
    const base = [
      "--arm",
      "A1",
      "--run",
      "r1",
      "--profile",
      scratchFolder(root, "r1", "A1", 1),
      "--helper-sha256",
      helper
    ];
    const unattested = await cli(base, { head: commit });
    expect(unattested.exitCode).toBe(1);
    expect(unattested.stderr).toContain("refused: --ranker-validated is required");
    const off = await cli([...base, "--ranker-validated", "--credential-synced"], {
      head: "f".repeat(40)
    });
    expect(off.stderr).toContain("not the run's build commit");
  });

  it("launches through the injected app and exits by what happened: 0, 4 and 5", async () => {
    await cli(["--init-run", ...initArgs, "--floor-threshold", "0.85"]);
    const profile = scratchFolder(root, "r1", "A1", 1);
    await mkdir(profile, { recursive: true });
    const lock = join(root, "lock", "LOCAL_MODEL_BUSY");
    const args = [
      "--arm",
      "A1",
      "--run",
      "r1",
      "--profile",
      profile,
      "--helper-sha256",
      helper,
      "--ranker-validated",
      "--credential-synced",
      "--launch",
      "--lock-file",
      lock
    ];
    const deps = (writeSummary: boolean): RunDeps => ({
      now: () => new Date("2026-11-23T23:00:00.000Z"),
      pid: () => 7,
      startApp: async ({ cwd, logPath }) => {
        await writeFile(logPath, "log\n");
        if (writeSummary) {
          const folder = join(cwd, ".cache", "golden", "runs", "run-a");
          await mkdir(folder, { recursive: true });
          await writeFile(
            join(folder, "summary.json"),
            JSON.stringify({ startedAt: "2026-11-23T23:00:01.000Z" })
          );
        }
        return { exitCode: 0 };
      }
    });
    // Lock held by someone else: exit 5, nothing filed.
    await mkdir(join(root, "lock"), { recursive: true });
    await writeFile(lock, "T245 pid 1\n");
    const held = await cli(args, { head: commit, runDeps: deps(true) });
    expect(held.exitCode).toBe(5);
    expect(held.stderr).toContain("T245 pid 1");
    await rm(lock);
    // The app leaves no summary: exit 4.
    const failed = await cli(args, { head: commit, runDeps: deps(false) });
    expect(failed.exitCode).toBe(4);
    expect(failed.stderr).toContain("left no golden summary");
  });

  it("launches and files an arm when the app leaves its summary: exit 0", async () => {
    await cli(["--init-run", ...initArgs, "--floor-threshold", "0.85"]);
    const profile = scratchFolder(root, "r1", "A1", 1);
    await mkdir(profile, { recursive: true });
    const result = await cli(
      [
        "--arm",
        "A1",
        "--run",
        "r1",
        "--profile",
        profile,
        "--helper-sha256",
        helper,
        "--ranker-validated",
        "--credential-synced",
        "--launch",
        "--lock-file",
        join(root, "lock-ok")
      ],
      {
        head: commit,
        runDeps: {
          now: () => new Date("2026-11-23T23:00:00.000Z"),
          pid: () => 7,
          startApp: async ({ cwd, logPath }) => {
            await writeFile(logPath, "log\n");
            const folder = join(cwd, ".cache", "golden", "runs", "run-b");
            await mkdir(folder, { recursive: true });
            await writeFile(
              join(folder, "summary.json"),
              JSON.stringify({ startedAt: "2026-11-23T23:00:01.000Z" })
            );
            return { exitCode: 0 };
          }
        }
      }
    );
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("filed under .cache/f6/ab/r1/A1");
    expect(existsSync(join(abFolder(root, "r1"), "A1", "golden-summary.json"))).toBe(true);
  });

  it("raises a running arm's cap with --raise-cap and refuses what it must (F6 D54)", async () => {
    await cli(["--init-run", ...initArgs, "--floor-threshold", "0.85"]);
    const profile = scratchFolder(root, "r1", "A1", 1);
    await mkdir(profile, { recursive: true });
    const raiseCap = (tokens: string, io: IngestionAbIo = {}) =>
      cli(["--raise-cap", "A1", "--run", "r1", "--tokens", tokens], {
        now: () => new Date("2026-11-25T22:00:00.000Z"),
        ...io
      });
    const during: Array<Awaited<ReturnType<typeof raiseCap>>> = [];
    const launched = await cli(
      [
        "--arm",
        "A1",
        "--run",
        "r1",
        "--profile",
        profile,
        "--helper-sha256",
        helper,
        "--ranker-validated",
        "--credential-synced",
        "--launch",
        "--lock-file",
        join(root, "lock-raise")
      ],
      {
        head: commit,
        runDeps: {
          now: () => new Date("2026-11-25T21:00:00.000Z"),
          pid: () => 7,
          startApp: async ({ cwd, logPath, env }) => {
            await writeFile(logPath, "log\n");
            expect(env.MEMORA_GOLDEN_MAX_TOKENS_FILE).toBe(".cache/f6/ab/r1/A1/cap");
            during.push(await raiseCap("1800000"));
            during.push(await raiseCap("1800000"));
            during.push(await raiseCap("lots"));
            during.push(await raiseCap("2400000", { commitHasCapFile: async () => false }));
            during.push(await raiseCap("4000000"));
            const folder = join(cwd, ".cache", "golden", "runs", "run-c");
            await mkdir(folder, { recursive: true });
            await writeFile(
              join(folder, "summary.json"),
              JSON.stringify({ startedAt: "2026-11-25T21:00:01.000Z" })
            );
            return { exitCode: 0 };
          }
        }
      }
    );
    expect(launched.exitCode).toBe(0);
    const [raised, again, malformed, preTcap, pastStop] = during;
    expect(raised).toMatchObject({ exitCode: 0, stderr: "" });
    expect(raised!.stdout).toContain("cap raised from 1200000 to 1800000 live tokens");
    expect(raised!.stdout).toContain("filed in cap-raises.json");
    expect(again!.exitCode).toBe(1);
    expect(again!.stderr).toContain("is not above A1's cap in force 1800000");
    expect(malformed!.exitCode).toBe(2);
    expect(malformed!.stderr).toContain("--tokens must be a positive integer");
    expect(preTcap!.exitCode).toBe(1);
    expect(preTcap!.stderr).toContain(
      "this run's build cannot read a cap file; the registered doubling rule applies"
    );
    // A raise past the cumulative stop is filed, with a WARNING line above the message.
    expect(pastStop).toMatchObject({ exitCode: 0, stderr: "" });
    expect(pastStop!.stdout.split("\n")[0]).toMatch(
      /^WARNING: .* above the run's cumulative stop 3500000/
    );
    expect(pastStop!.stdout).toContain("cap raised from 1800000 to 4000000 live tokens");
    const folder = join(abFolder(root, "r1"), "A1");
    expect(await readFile(join(folder, "cap"), "utf8")).toBe("4000000\n");
    expect(JSON.parse(await readFile(join(folder, "cap-raises.json"), "utf8")).raises).toEqual([
      { at: "2026-11-25T22:00:00.000Z", from: 1_200_000, to: 1_800_000 },
      { at: "2026-11-25T22:00:00.000Z", from: 1_800_000, to: 4_000_000 }
    ]);
    // --raise-cap never writes arm.json.
    expect(JSON.parse(await readFile(join(folder, "arm.json"), "utf8"))).not.toHaveProperty(
      "capRaises"
    );
    // The arm has finished: a raise resumes nothing.
    const late = await raiseCap("4800000");
    expect(late.exitCode).toBe(1);
    expect(late.stderr).toContain("is finished: a raise does not resume");
    expect(late.stderr).toContain("can itself be raised with --raise-cap");
    expect((await cli(["--raise-cap", "A1", "--run", "r1"])).exitCode).toBe(2);
  });
});

describe("--export", () => {
  /** A database of the summary's ten roots and nothing else. */
  function emptyDb(): Db {
    const roots = summaryFixture("A1").sources.map((source) => ({
      id: source.sourceItemId,
      parentId: null,
      title: source.key,
      rootId: source.sourceItemId,
      chunks: 1,
      chunkChars: [100]
    }));
    return {
      async query(text: string) {
        return { rows: (text === exportQueries.tree ? roots : []) as never[] };
      }
    };
  }
  const fileSummary = async () => {
    const folder = join(abFolder(root, "r1"), "A1");
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, "golden-summary.json"), JSON.stringify(summaryFixture("A1")));
    return folder;
  };

  it("refuses a connection file that is not inside the arm's own clone", async () => {
    const folder = await fileSummary();
    await writeFile(
      join(folder, "arm.json"),
      JSON.stringify({ profile: scratchFolder(root, "r1", "A1", 1) })
    );
    const result = await cli(
      ["--export", "A1", "--run", "r1", "--db", join(root, "other-clone", "dev-connection.json")],
      {
        openDb: async () => {
          throw new Error("must not connect");
        }
      }
    );
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toMatch(/is not inside A1's clone/);
  });

  it("reads the arm's database into export.json, once", async () => {
    const folder = await fileSummary();
    let closed = false;
    const io: IngestionAbIo = {
      openDb: async () => ({
        db: emptyDb(),
        close: async () => {
          closed = true;
        },
        info: { host: "127.0.0.1", port: 64700, name: "a1" }
      }),
      now: () => new Date("2026-11-24T01:00:00.000Z")
    };
    const result = await cli(
      ["--export", "A1", "--run", "r1", "--db", "postgres://u:p@127.0.0.1:64700/a1"],
      io
    );
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("Exported A1");
    expect(closed).toBe(true);
    const exported = JSON.parse(await readFile(join(folder, "export.json"), "utf8"));
    expect(exported).toMatchObject({
      format: "memora-ab-arm-export",
      database: { name: "a1" },
      exportedAt: "2026-11-24T01:00:00.000Z"
    });
    expect(exported.tree).toHaveLength(10);
    const again = await cli(["--export", "A1", "--run", "r1", "--db", "x"], io);
    expect(again.exitCode).toBe(1);
    expect(again.stderr).toContain("never overwritten");
  });

  it("reads an arm again only with --replace: the old export stays beside it, and the new one names both tools", async () => {
    const folder = await fileSummary();
    const tools = [
      { commit: "a".repeat(40), dirty: false },
      { commit: "b".repeat(40), dirty: false },
      { commit: "c".repeat(40), dirty: true }
    ];
    let read = 0; // the tool that reads next
    const session = (fail = false): IngestionAbIo => ({
      openDb: async () => {
        if (fail) throw new Error("no database");
        return {
          db: emptyDb(),
          close: async () => undefined,
          info: { host: "127.0.0.1", port: 64700, name: "a1" }
        };
      },
      toolCommit: async () => tools[read]!,
      now: () => new Date(`2026-11-2${4 + read}T01:00:00.000Z`)
    });
    const args = ["--export", "A1", "--run", "r1", "--db", "postgres://u:p@127.0.0.1:64700/a1"];
    expect((await cli(args, session())).exitCode).toBe(0);
    const original = await readFile(join(folder, "export.json"), "utf8");
    expect(JSON.parse(original).tool).toEqual(tools[0]);
    expect(JSON.parse(original)).not.toHaveProperty("replaces");

    // Without the flag the arm is refused, and the message says how to read it again.
    const refused = await cli(args, session());
    expect(refused.exitCode).toBe(1);
    expect(refused.stderr).toMatch(/never overwritten.*--replace/);
    read = 1;

    // A database that cannot be opened leaves the filed export where it is.
    expect((await cli([...args, "--replace"], session(true))).exitCode).toBe(1);
    expect(await readFile(join(folder, "export.json"), "utf8")).toBe(original);
    expect(existsSync(join(folder, "export.1.json"))).toBe(false);

    const replaced = await cli([...args, "--replace"], session());
    expect(replaced.exitCode).toBe(0);
    expect(replaced.stdout).toContain(
      `The earlier export is kept as ${join(folder, "export.1.json")}`
    );
    expect(await readFile(join(folder, "export.1.json"), "utf8")).toBe(original);
    const second = JSON.parse(await readFile(join(folder, "export.json"), "utf8"));
    expect(second.tool).toEqual(tools[1]);
    expect(second.replaces).toEqual({
      file: "export.1.json",
      exportedAt: JSON.parse(original).exportedAt,
      tool: tools[0]
    });

    // A third reading keeps both earlier files.
    read = 2;
    expect((await cli([...args, "--replace"], session())).exitCode).toBe(0);
    expect(await readFile(join(folder, "export.1.json"), "utf8")).toBe(original);
    expect(JSON.parse(await readFile(join(folder, "export.2.json"), "utf8")).tool).toEqual(
      tools[1]
    );
    const third = JSON.parse(await readFile(join(folder, "export.json"), "utf8"));
    expect(third.replaces).toMatchObject({ file: "export.2.json", tool: tools[1] });
    expect(third.tool).toEqual(tools[2]);
  });

  it("--replace on an arm with no export yet is a plain first export, and --out takes none", async () => {
    const folder = await fileSummary();
    const io: IngestionAbIo = {
      openDb: async () => ({
        db: emptyDb(),
        close: async () => undefined,
        info: { host: "127.0.0.1", port: 64700, name: "a1" }
      }),
      toolCommit: async () => ({ commit: "d".repeat(40), dirty: false })
    };
    const args = ["--export", "A1", "--run", "r1", "--db", "postgres://u:p@127.0.0.1:64700/a1"];
    expect((await cli([...args, "--replace"], io)).exitCode).toBe(0);
    expect(JSON.parse(await readFile(join(folder, "export.json"), "utf8"))).not.toHaveProperty(
      "replaces"
    );
    expect(existsSync(join(folder, "export.1.json"))).toBe(false);
    const summary = join(root, "s.json");
    await writeFile(summary, JSON.stringify(summaryFixture("A1")));
    const standalone = await cli(
      [
        "--export",
        "x",
        "--summary",
        summary,
        "--db",
        "x",
        "--out",
        join(root, "o.json"),
        "--replace"
      ],
      io
    );
    expect(standalone.exitCode).toBe(2);
  });

  it("exports a recorded run outside any A/B run beside its summary, for O1", async () => {
    const summary = join(root, "goldn2-summary.json");
    await writeFile(summary, JSON.stringify(summaryFixture("A1")));
    const out = join(root, "o1", "goldn2-export.json");
    const io: IngestionAbIo = {
      openDb: async () => ({
        db: emptyDb(),
        close: async () => undefined,
        info: { host: "127.0.0.1", port: 64701, name: "goldn2" }
      })
    };
    const args = ["--export", "goldn2", "--summary", summary, "--db", "x", "--out", out];
    const result = await cli(args, io);
    expect(result.exitCode).toBe(0);
    expect(JSON.parse(await readFile(out, "utf8")).database.name).toBe("goldn2");
    expect((await cli(args, io)).stderr).toContain("never overwritten");
    expect(
      (await cli(["--export", "goldn2", "--summary", summary, "--db", "x"], io)).exitCode
    ).toBe(2);
  });

  it("refuses without the arm's golden summary, and hides a password in a driver error", async () => {
    const missing = await cli(["--export", "A1", "--run", "r1", "--db", "x"]);
    expect(missing.exitCode).toBe(1);
    expect(missing.stderr).toContain("golden summary is missing");
    await fileSummary();
    const failing = await cli(
      ["--export", "A1", "--run", "r1", "--db", "postgres://127.0.0.1:1/a1"],
      {
        openDb: async () => {
          throw new Error("connect failed for postgres://memora:hunter2@127.0.0.1:64700/a1");
        }
      }
    );
    expect(failing.exitCode).toBe(1);
    expect(failing.stderr).toContain("postgres://***");
    expect(failing.stderr).not.toContain("hunter2");
  });
});

describe("--report with no run named (the registered E2 command)", () => {
  const register = (run: string) =>
    cli([
      "--init-run",
      "--run",
      run,
      "--commit",
      commit,
      "--helper-sha256",
      helper,
      "--floor-threshold",
      "0.85"
    ]);

  it("reads the only registered run, and refuses none or several without picking one", async () => {
    const none = await cli(["--report"]);
    expect(none.exitCode).toBe(1);
    expect(none.stderr).toContain("no run is registered");
    await register("only");
    const one = await cli(["--report"]);
    expect(one.exitCode).toBe(0);
    expect(one.stdout.split("\n")[0]).toBe("PENDING: run A1");
    await register("second");
    const several = await cli(["--report"]);
    expect(several.exitCode).toBe(1);
    expect(several.stderr).toContain("2 runs are registered (only, second)");
    // Other modes never guess a run.
    expect((await cli(["--arm-report", "A1"])).exitCode).toBe(2);
  });
});

describe("--report, --arm-report and the panel without a run", () => {
  it("refuse a run that was never registered, naming the first step", async () => {
    for (const args of [
      ["--report", "--run", "r9"],
      ["--arm-report", "A1", "--run", "r9"],
      ["--panel-pages", "--run", "r9", "--round", "B1:A2"]
    ]) {
      const result = await cli(args);
      expect(result.exitCode, args.join(" ")).toBe(1);
      expect(result.stderr).toMatch(/no run\.json|not filed|is missing/);
    }
  });
});
