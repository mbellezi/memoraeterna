import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  AiCassette,
  type AiModelAdapter,
  type AiModelDescriptor,
  type AiTaskRequest,
  type AiTaskResult
} from "@app/ai";
import { promptDefinition } from "@app/domain";

import {
  ArmRunnerError,
  abFolder,
  armExitCodes,
  armRecordSchema,
  cumulativeTokens,
  findGoldenSummary,
  planArm,
  readRunRecord,
  runArm,
  runRecordSchema,
  scratchFolder,
  takeLock,
  type ArmRequest,
  type RunDeps
} from "./ingestion-ab-arm-runner.ts";
import type { ArmName } from "./ingestion-ab-registration.ts";

const commit = "9207f945".padEnd(40, "0");
const otherCommit = "deadbeef".padEnd(40, "0");
const helper = "20153469".padEnd(64, "a");
const run = "ab-fixture";

let root = "";
let lockFile = "";

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "memora-ab-arm-"));
  lockFile = join(root, "main", ".cache", "f2", "LOCAL_MODEL_BUSY");
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function writeRun(overrides: Record<string, unknown> = {}) {
  const folder = abFolder(root, run);
  await mkdir(folder, { recursive: true });
  await writeFile(
    join(folder, "run.json"),
    JSON.stringify({
      format: "memora-ab-run",
      version: 1,
      run,
      commit,
      createdAt: "2026-11-23T20:00:00.000Z",
      helperSha256: helper,
      floorThreshold: 0.85,
      floorSource: "0.85 (O1 found no pair)",
      noLeverDryRun: 27.4,
      cumulativeStopTokens: 3_500_000,
      ...overrides
    })
  );
}

const descriptor: AiModelDescriptor = {
  providerId: "openai-codex",
  modelId: "gpt-test",
  runtime: "remote",
  capabilities: ["knowledge-graph-generation", "summarization", "embedding"],
  parameterCapabilities: {},
  limits: {},
  requirements: {}
};
class Fake implements AiModelAdapter {
  public calls: string[] = [];
  public describe() {
    return descriptor;
  }
  public canHandle() {
    return true;
  }
  public async run(request: AiTaskRequest): Promise<AiTaskResult> {
    this.calls.push(request.taskType);
    return {
      taskType: request.taskType,
      output: request.taskType === "embedding" ? [0.5] : "answer",
      providerId: descriptor.providerId,
      modelId: descriptor.modelId,
      runtime: "remote",
      durationMs: 3
    };
  }
}

const preamble = "Produce all natural-language response text in English. x\n\n";
const body = (id: string) => {
  const template = promptDefinition(id).fields.find((field) => field.id === "body")!.template;
  return preamble + template.replaceAll("%input_kind%", "source excerpts");
};

/** A CA1: an extraction pair, a note generation and an embedding, recorded live. */
async function recordCa1(directory: string, stripCount = 2) {
  const cassette = new AiCassette({ mode: "record", directory });
  const adapter = cassette.wrap(new Fake());
  const request = (taskType: AiTaskRequest["taskType"], input: string): AiTaskRequest => ({
    taskType,
    input,
    modelId: "gpt-test",
    requiredCapabilities: [],
    parameters: {},
    metadata: {}
  });
  const stripped = [
    request("summarization", body("summary.short")),
    request("knowledge-graph-generation", body("graph.source_chunks"))
  ].slice(0, stripCount);
  for (const call of [
    ...stripped,
    request("atomic-note-generation", body("notes.extract")),
    request("embedding", "Concept: A")
  ])
    await adapter.run(call);
}

async function makeScratch(arm: ArmName, attempt: 1 | 2 = 1) {
  const path = scratchFolder(root, run, arm, attempt);
  await mkdir(path, { recursive: true });
  return path;
}

const requestFor = (arm: ArmName, extra: Partial<ArmRequest> = {}): ArmRequest => ({
  root,
  run,
  arm,
  profile: scratchFolder(root, run, arm, 1),
  helperSha256: helper,
  attestRankerValidated: true,
  attestCredentialSynced: true,
  head: commit,
  lockFile,
  ...extra
});

/** Files an A1 attempt that is valid (or not) with the cassette `recordCa1` made. */
async function fileA1(valid: boolean, reasons: Array<{ kind: string }> = []) {
  const folder = join(abFolder(root, run), "A1");
  await mkdir(folder, { recursive: true });
  await recordCa1(join(folder, "cassette"));
  await writeFile(join(folder, "arm.json"), JSON.stringify(await fakeRecord("A1", 1, folder)));
  await writeFile(join(folder, "validity.json"), JSON.stringify({ valid, reasons }));
  await writeFile(
    join(folder, "golden-summary.json"),
    JSON.stringify({
      status: valid ? "completed" : "token_limit",
      cassette: { liveTokens: 700_000 }
    })
  );
}

async function fakeRecord(arm: ArmName, attempt: 1 | 2, folder: string) {
  const plan = await planArmUnchecked(arm, attempt);
  return {
    ...plan,
    finishedAt: "2026-11-23T21:00:00.000Z",
    exitCode: 0,
    summary: "golden-summary.json",
    startedAt: "2026-11-23T20:00:00.000Z",
    cassette: join(".cache", "f6", "ab", run, basename(folder), "cassette")
  };
}

async function planArmUnchecked(arm: ArmName, attempt: 1 | 2) {
  // A record with the fields the schema wants, for attempts filed by hand.
  return {
    format: "memora-ab-arm",
    version: 1,
    run,
    arm,
    attempt,
    capDoubled: false,
    commit,
    root,
    profile: scratchFolder(root, run, arm, attempt),
    env: { MEMORA_AI_CASSETTE: "record" },
    cap: 1_200_000,
    graphWindow: "off",
    ca1: null,
    helperSha256: helper,
    attestations: { rankerValidated: true, credentialSynced: true },
    cumulativeBefore: 0,
    cumulativeStopTokens: 3_500_000
  };
}

describe("planning an arm writes and starts nothing", () => {
  it("plans A1: an empty CA1, the registered cap, the window off and every golden knob", async () => {
    await writeRun();
    await makeScratch("A1");
    const plan = await planArm(requestFor("A1"));
    expect(plan.record).toMatchObject({
      arm: "A1",
      attempt: 1,
      cap: 1_200_000,
      graphWindow: "off",
      ca1: null,
      cassette: ".cache/f6/ab/ab-fixture/A1/cassette",
      capDoubled: false
    });
    expect(plan.env).toEqual({
      MEMORA_USER_DATA_DIR: scratchFolder(root, run, "A1", 1),
      MEMORA_WORKSPACE_ROOT: root,
      MEMORA_WINDOW_BACKGROUND: "1",
      MEMORA_AI_CASSETTE: "record",
      MEMORA_GOLDEN_RESET: "1",
      MEMORA_GOLDEN_PIN: "off",
      MEMORA_GOLDEN_TOPICS: "deterministic",
      MEMORA_GOLDEN_RELATIONS: "live",
      MEMORA_AI_LANES: "product",
      MEMORA_GOLDEN_EXIT: "1",
      MEMORA_AI_CASSETTE_DIR: ".cache/f6/ab/ab-fixture/A1/cassette",
      MEMORA_GOLDEN_RUN: "scripts/golden/manifest.json",
      MEMORA_GOLDEN_MAX_TOKENS: "1200000",
      MEMORA_GRAPH_WINDOW: "off"
    });
    expect(plan.command).toContain("npm run dev -w @app/desktop");
    expect(plan.strip).toBeNull();
    expect(plan.checks.join("\n")).toMatch(/helper 20153469 is the run's/);
    // Nothing exists yet: no arm folder, no cassette.
    expect(existsSync(plan.folder)).toBe(false);
  });

  it("plans the stripped arms: the caps, the windows and CA1's extraction strip as a dry run", async () => {
    await writeRun();
    await fileA1(true);
    for (const [arm, window, cap] of [
      ["A2", "off", "900000"],
      ["B1", "10500", "900000"],
      ["B2", "10500", "900000"],
      ["A3", "off", "900000"],
      ["L2a", "7000", "900000"]
    ] as const) {
      await makeScratch(arm);
      const plan = await planArm(requestFor(arm));
      expect(plan.env.MEMORA_GRAPH_WINDOW, arm).toBe(window);
      expect(plan.env.MEMORA_GOLDEN_MAX_TOKENS, arm).toBe(cap);
      expect(plan.env.MEMORA_AI_CASSETTE, arm).toBe("record");
      expect(plan.record.ca1).toBe(".cache/f6/ab/ab-fixture/A1/cassette");
      expect(plan.strip).toMatchObject({
        rule: "extraction-strip-v1",
        entries: { base: 4, kept: 2, stripped: 2 }
      });
      expect(plan.strip!.stripped).toEqual({ graph_source_chunks: 1, summary: 1 });
      expect(existsSync(plan.cassetteAbsolute)).toBe(false);
    }
  });
});

describe("what the runner refuses before an arm spends a token", () => {
  const refuses = async (request: ArmRequest, reason: RegExp, exitCode?: number) => {
    const error = await planArm(request).then(
      () => null,
      (caught: unknown) => caught
    );
    expect(error).toBeInstanceOf(ArmRunnerError);
    expect((error as ArmRunnerError).message).toMatch(reason);
    if (exitCode !== undefined) expect((error as ArmRunnerError).exitCode).toBe(exitCode);
  };

  it("a run without run.json, a bad run id and a run record of another shape", async () => {
    await refuses(requestFor("A1"), /no run\.json/);
    await refuses(requestFor("A1", { run: "../escape" }), /--run must match/);
    await mkdir(abFolder(root, run), { recursive: true });
    await writeFile(join(abFolder(root, run), "run.json"), JSON.stringify({ format: "other" }));
    await refuses(requestFor("A1"), /is not a run record/);
  });

  it("a helper that is not named, not the run's, and attestations nobody gives", async () => {
    await writeRun();
    await makeScratch("A1");
    await refuses(requestFor("A1", { helperSha256: "20153469" }), /64 hex characters/);
    await refuses(requestFor("A1", { helperSha256: "b".repeat(64) }), /not the run's registered/);
    await refuses(requestFor("A1", { attestRankerValidated: false }), /--ranker-validated/);
    await refuses(requestFor("A1", { attestCredentialSynced: false }), /--credential-synced/);
  });

  it("a worktree on another commit: one build commit for every arm", async () => {
    await writeRun();
    await makeScratch("A1");
    await refuses(requestFor("A1", { head: otherCommit }), /not the run's build commit/);
  });

  it("a profile that is not the arm's own fresh scratch clone, or does not exist", async () => {
    await writeRun();
    await refuses(requestFor("A1"), /does not exist/);
    await makeScratch("A1");
    await refuses(
      requestFor("A1", { profile: scratchFolder(root, run, "A2", 1) }),
      /own scratch clone/
    );
    await refuses(
      requestFor("A1", { profile: join(root, ".cache", "profiles", "env-g") }),
      /own scratch clone/
    );
  });

  it("a stripped arm without a valid A1: none classified, or none valid", async () => {
    await writeRun();
    await makeScratch("A2");
    await refuses(requestFor("A2"), /A1 has no classified record/);
    await fileA1(false, [{ kind: "provider_incident" }]);
    await refuses(requestFor("A2"), /A1 is not valid/);
  });

  it("A1 again after a valid A1 does not run: the first attempt stands", async () => {
    await writeRun();
    await fileA1(true);
    await mkdir(scratchFolder(root, run, "A1", 2), { recursive: true });
    await refuses(
      requestFor("A1", { profile: scratchFolder(root, run, "A1", 2) }),
      /first attempt is valid: it does not run again/
    );
  });

  it("a stripped arm strips the cassette of A1's valid attempt, also when A1 ran again (A1.2)", async () => {
    await writeRun();
    const first = join(abFolder(root, run), "A1");
    await mkdir(first, { recursive: true });
    await writeFile(join(first, "arm.json"), JSON.stringify(await fakeRecord("A1", 1, first)));
    await writeFile(join(first, "validity.json"), JSON.stringify({ valid: false, reasons: [] }));
    await writeFile(
      join(first, "golden-summary.json"),
      JSON.stringify({ status: "completed", cassette: { liveTokens: 100_000 } })
    );
    const second = join(abFolder(root, run), "A1.2");
    await mkdir(second, { recursive: true });
    await recordCa1(join(second, "cassette"));
    await writeFile(join(second, "arm.json"), JSON.stringify(await fakeRecord("A1", 2, second)));
    await writeFile(join(second, "validity.json"), JSON.stringify({ valid: true, reasons: [] }));
    await writeFile(
      join(second, "golden-summary.json"),
      JSON.stringify({ status: "completed", cassette: { liveTokens: 700_000 } })
    );
    await makeScratch("B1");
    const plan = await planArm(requestFor("B1"));
    expect(plan.record.ca1).toBe(".cache/f6/ab/ab-fixture/A1.2/cassette");
    expect(plan.strip?.entries.stripped).toBe(2);
  });

  it("a CA1 that holds none of the six operations: nothing to strip", async () => {
    await writeRun();
    const folder = join(abFolder(root, run), "A1");
    await mkdir(folder, { recursive: true });
    await recordCa1(join(folder, "cassette"), 0);
    await writeFile(join(folder, "arm.json"), JSON.stringify(await fakeRecord("A1", 1, folder)));
    await writeFile(join(folder, "validity.json"), JSON.stringify({ valid: true, reasons: [] }));
    await makeScratch("A2");
    await refuses(requestFor("A2"), /none of the six extraction operations/);
  });

  it("an arm folder that already exists", async () => {
    await writeRun();
    await fileA1(true);
    await makeScratch("A2");
    await mkdir(join(abFolder(root, run), "A2"), { recursive: true });
    await refuses(requestFor("A2"), /already exists: every arm starts from a fresh folder/);
  });

  it("the cumulative stop: refused at 3.5M with exit 3, raised only upward and only by the orchestrator", async () => {
    await writeRun();
    await fileA1(true);
    await makeScratch("A2");
    await writeFile(
      join(abFolder(root, run), "A1", "golden-summary.json"),
      JSON.stringify({ status: "completed", cassette: { liveTokens: 3_500_000 } })
    );
    await refuses(requestFor("A2"), /cumulative stop is reached/, armExitCodes.cumulativeStop);
    expect(await cumulativeTokens(root, run)).toBe(3_500_000);
    // Raised: the arm may start. A "raise" below the registered stop does not lower it.
    await expect(planArm(requestFor("A2", { cumulativeStop: 4_000_000 }))).resolves.toBeDefined();
    await refuses(
      requestFor("A2", { cumulativeStop: 1_000_000 }),
      /cumulative stop is reached/,
      armExitCodes.cumulativeStop
    );
  });
});

describe("a rerun after a void", () => {
  async function voidFirst(arm: ArmName, reasons: Array<{ kind: string }>) {
    const folder = join(abFolder(root, run), arm);
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, "arm.json"), JSON.stringify(await fakeRecord(arm, 1, folder)));
    await writeFile(join(folder, "validity.json"), JSON.stringify({ valid: false, reasons }));
    await writeFile(
      join(folder, "golden-summary.json"),
      JSON.stringify({ status: "completed", cassette: { liveTokens: 100_000 } })
    );
  }

  it("is attempt 2, in its own folder and its own clone, after a void first attempt", async () => {
    await writeRun();
    await fileA1(true);
    await voidFirst("B1", [{ kind: "provider_incident" }]);
    await mkdir(scratchFolder(root, run, "B1", 2), { recursive: true });
    const plan = await planArm(requestFor("B1", { profile: scratchFolder(root, run, "B1", 2) }));
    expect(plan.record).toMatchObject({ attempt: 2, capDoubled: false, cap: 900_000 });
    expect(plan.folder.endsWith("B1.2")).toBe(true);
  });

  it("runs with the cap doubled after a token_limit stop, and not after a provider incident", async () => {
    await writeRun();
    await fileA1(true);
    await voidFirst("B1", [{ kind: "token_limit" }]);
    await mkdir(scratchFolder(root, run, "B1", 2), { recursive: true });
    const plan = await planArm(requestFor("B1", { profile: scratchFolder(root, run, "B1", 2) }));
    expect(plan.record).toMatchObject({ attempt: 2, capDoubled: true, cap: 1_800_000 });
    expect(plan.env.MEMORA_GOLDEN_MAX_TOKENS).toBe("1800000");
  });

  it("is refused after a valid first attempt, an unclassified one and a second rerun", async () => {
    await writeRun();
    await fileA1(true);
    await mkdir(scratchFolder(root, run, "A2", 2), { recursive: true });
    const withFirst = async (state: object | null) => {
      const folder = join(abFolder(root, run), "A2");
      await rm(folder, { recursive: true, force: true });
      await mkdir(folder, { recursive: true });
      await writeFile(join(folder, "arm.json"), JSON.stringify(await fakeRecord("A2", 1, folder)));
      await writeFile(
        join(folder, "golden-summary.json"),
        JSON.stringify({ status: "completed", cassette: {} })
      );
      if (state) await writeFile(join(folder, "validity.json"), JSON.stringify(state));
    };
    const request = requestFor("A2", { profile: scratchFolder(root, run, "A2", 2) });
    await withFirst({ valid: true, reasons: [] });
    await expect(planArm(request)).rejects.toThrow(/first attempt is valid: it does not run again/);
    await withFirst(null);
    await expect(planArm(request)).rejects.toThrow(/is not classified/);
    // A second attempt exists: an arm runs again once at most.
    await withFirst({ valid: false, reasons: [] });
    const second = join(abFolder(root, run), "A2.2");
    await mkdir(second, { recursive: true });
    await writeFile(join(second, "arm.json"), JSON.stringify(await fakeRecord("A2", 2, second)));
    await expect(planArm(request)).rejects.toThrow(/has run twice/);
  });
});

describe("running an arm", () => {
  /** A fake app: what the real one does to the folders around it. */
  function deps(
    options: {
      summary?: object | null;
      exitCode?: number;
      seen?: { env?: Record<string, string>; armJson?: unknown; lock?: string };
    } = {}
  ): RunDeps {
    return {
      now: (() => {
        let tick = 0;
        return () => new Date(Date.UTC(2026, 10, 23, 23, 0, tick++));
      })(),
      pid: () => 4242,
      startApp: async ({ env, logPath }) => {
        const seen = options.seen;
        if (seen) {
          seen.env = env;
          seen.armJson = JSON.parse(
            await readFile(
              join(
                env.MEMORA_WORKSPACE_ROOT!,
                ".cache/f6/ab",
                run,
                env.MEMORA_GRAPH_WINDOW === "off" && env.MEMORA_AI_CASSETTE_DIR!.includes("A1")
                  ? "A1"
                  : "A2",
                "arm.json"
              ),
              "utf8"
            )
          );
          seen.lock = (await readFile(lockFile, "utf8")).trim();
        }
        await writeFile(logPath, "AI cassette: record x\n");
        if (options.summary !== null) {
          const directory = join(
            env.MEMORA_WORKSPACE_ROOT!,
            ".cache",
            "golden",
            "runs",
            "2026-11-23T23-00-05-000Z"
          );
          await mkdir(directory, { recursive: true });
          await writeFile(
            join(directory, "summary.json"),
            JSON.stringify(
              options.summary ?? {
                format: "memora-golden-run",
                startedAt: "2026-11-23T23:00:05.000Z",
                status: "completed"
              }
            )
          );
        }
        return { exitCode: options.exitCode ?? 0 };
      }
    };
  }

  it("runs A1: record before start, lock held during it and released after, summary copied", async () => {
    await writeRun();
    await makeScratch("A1");
    const seen: { env?: Record<string, string>; armJson?: unknown; lock?: string } = {};
    const result = await runArm(requestFor("A1"), deps({ seen }));
    expect(result.exitCode).toBe(armExitCodes.ok);
    expect(seen.lock).toBe("AB-ab-fixture-A1 pid 4242 run AB-ab-fixture-A1");
    // The record was on disk before the app started, with no finish yet.
    expect(seen.armJson).toMatchObject({
      arm: "A1",
      finishedAt: null,
      cap: 1_200_000,
      startedAt: "2026-11-23T23:00:00.000Z"
    });
    // The lock is released afterwards: moved aside, not left.
    expect(existsSync(lockFile)).toBe(false);
    const folder = join(abFolder(root, run), "A1");
    const finished = armRecordSchema.parse(
      JSON.parse(await readFile(join(folder, "arm.json"), "utf8"))
    );
    expect(finished).toMatchObject({
      exitCode: 0,
      summary: "golden-summary.json",
      helperSha256: helper
    });
    expect(finished.finishedAt).not.toBeNull();
    expect(JSON.parse(await readFile(join(folder, "golden-summary.json"), "utf8")).status).toBe(
      "completed"
    );
    expect(await readFile(join(folder, "app.log"), "utf8")).toContain("AI cassette: record");
    // The record parses back with its env lines: nothing secret in them.
    expect(Object.keys(finished.env).every((name) => name.startsWith("MEMORA_"))).toBe(true);
    expect(Object.values(finished.env).join(" ")).not.toMatch(/Bearer|sk-|\.env/u);
  });

  it("makes A2's cassette: a stripped copy of CA1, the extraction entries gone, CA1 untouched", async () => {
    await writeRun();
    await fileA1(true);
    await makeScratch("A2");
    const ca1 = join(abFolder(root, run), "A1", "cassette");
    const before = (await readdir(join(ca1, "entries"), { recursive: true })).sort();
    const result = await runArm(requestFor("A2"), deps());
    expect(result.exitCode).toBe(0);
    const copy = join(abFolder(root, run), "A2", "cassette");
    const kept = (await readdir(join(copy, "entries"), { recursive: true })).filter((name) =>
      name.endsWith(".json")
    );
    expect(kept).toHaveLength(2);
    expect(JSON.parse(await readFile(join(copy, "nonreg.json"), "utf8")).rule).toBe(
      "extraction-strip-v1"
    );
    expect((await readdir(join(ca1, "entries"), { recursive: true })).sort()).toEqual(before);
  });

  it("is exit 4, with a record that says so, when the app leaves no golden summary", async () => {
    await writeRun();
    await makeScratch("A1");
    const result = await runArm(requestFor("A1"), deps({ summary: null, exitCode: 1 }));
    expect(result.exitCode).toBe(armExitCodes.appFailed);
    expect(result.message).toMatch(/left no golden summary/);
    const record = JSON.parse(await readFile(join(abFolder(root, run), "A1", "arm.json"), "utf8"));
    expect(record).toMatchObject({ exitCode: 1, summary: null });
    expect(existsSync(lockFile)).toBe(false);
  });

  it("is refused, writing nothing, while the machine lock is held by anyone else", async () => {
    await writeRun();
    await makeScratch("A1");
    await mkdir(join(root, "main", ".cache", "f2"), { recursive: true });
    await writeFile(lockFile, "T245 pid 34056\n");
    const error = await runArm(requestFor("A1"), deps()).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ArmRunnerError);
    expect((error as ArmRunnerError).exitCode).toBe(armExitCodes.lockHeld);
    expect((error as ArmRunnerError).message).toContain("T245 pid 34056");
    expect(existsSync(join(abFolder(root, run), "A1"))).toBe(false);
    // The other holder's lock is untouched.
    expect((await readFile(lockFile, "utf8")).trim()).toBe("T245 pid 34056");
  });

  it("releases only its own lock line", async () => {
    const release = await takeLock(lockFile, "AB-x", 1);
    await writeFile(lockFile, "someone-else pid 9\n");
    await release();
    expect((await readFile(lockFile, "utf8")).trim()).toBe("someone-else pid 9");
  });
});

describe("finding the golden summary of an arm", () => {
  it("takes the newest summary that started at or after the arm, and none when there is none", async () => {
    expect(await findGoldenSummary(root, new Date("2026-11-23T23:00:00Z"))).toBeNull();
    const runs = join(root, ".cache", "golden", "runs");
    for (const [name, startedAt] of [
      ["old", "2026-11-23T20:00:00.000Z"],
      ["new", "2026-11-23T23:10:00.000Z"],
      ["newer", "2026-11-23T23:20:00.000Z"]
    ] as const) {
      await mkdir(join(runs, name), { recursive: true });
      await writeFile(join(runs, name, "summary.json"), JSON.stringify({ startedAt }));
    }
    expect(await findGoldenSummary(root, new Date("2026-11-23T23:00:00Z"))).toBe(
      join(runs, "newer", "summary.json")
    );
    expect(await findGoldenSummary(root, new Date("2026-11-23T23:30:00Z"))).toBeNull();
  });

  it("reads the run record and refuses a malformed one", async () => {
    await writeRun();
    expect(runRecordSchema.parse(await readRunRecord(root, run))).toMatchObject({
      commit,
      helperSha256: helper
    });
    await writeRun({ commit: "abc" });
    await expect(readRunRecord(root, run)).rejects.toThrow(/is not a run record/);
  });
});
