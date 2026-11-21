import { existsSync } from "node:fs";
import { EventEmitter } from "node:events";
import {
  link,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  symlink,
  utimes,
  writeFile
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  AiCassette,
  defaultDecisionsLimits,
  type AiModelAdapter,
  type AiModelDescriptor,
  type AiTaskRequest,
  type AiTaskResult
} from "@app/ai";
import { promptDefinition } from "@app/domain";

import {
  ArmRunnerError,
  abFolder,
  armCapInForce,
  armExitCodes,
  armRecordSchema,
  cassetteSpent,
  childEnvironment,
  cumulativeTokens,
  assertNoPaidRoute,
  finishArm,
  findGoldenSummary,
  findPaidRoute,
  ownAppLeader,
  planArm,
  raiseArmCap,
  readCapRaises,
  superviseChild,
  readRunRecord,
  runArm,
  runRecordSchema,
  scratchFolder,
  takeLock,
  type ArmRequest,
  type RunDeps
} from "./ingestion-ab-arm-runner.ts";
import { armExportFixture } from "./ingestion-ab-fixtures.ts";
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
  parentEnv: { PATH: "/usr/bin", HOME: "/home/test" },
  commitHasCapFile: async () => true,
  ...extra
});

/** Files an A1 attempt that is valid (or not) with the cassette `recordCa1` made. */
async function fileA1(valid: boolean, reasons: Array<{ kind: string }> = []) {
  const folder = join(abFolder(root, run), "A1");
  await mkdir(folder, { recursive: true });
  await recordCa1(join(folder, "cassette"));
  await writeA1Export(folder);
  await writeFile(join(folder, "arm.json"), JSON.stringify(await fakeRecord("A1", 1, folder)));
  await writeFile(join(folder, "validity.json"), JSON.stringify({ valid, reasons }));
  if (valid) await writeFile(join(folder, "report.json"), "{}");
  await writeFile(
    join(folder, "golden-summary.json"),
    JSON.stringify({
      status: valid ? "completed" : "token_limit",
      cassette: { liveTokens: 700_000 }
    })
  );
}

/** A1's export, with the two kinds `recordCa1` strips (one live graph row and one live summary row). */
async function writeA1Export(folder: string, operations = ["graph_source_chunks", "summary"]) {
  const exported = armExportFixture("A1");
  const calls = operations.map((operation) => {
    const found = exported.calls.find((call) => call.operation === operation) ?? {
      ...exported.calls.find((call) => call.operation === "summary")!,
      operation
    };
    return found;
  });
  await writeFile(join(folder, "export.json"), JSON.stringify({ ...exported, calls }));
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
      MEMORA_RELATIONS_DECISIONS: "off",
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
      // The arm's cap file (F6 D54): absent until --raise-cap writes it.
      MEMORA_GOLDEN_MAX_TOKENS_FILE: ".cache/f6/ab/ab-fixture/A1/cap",
      MEMORA_GRAPH_WINDOW: "off"
    });
    expect(plan.childEnv.MEMORA_GOLDEN_MAX_TOKENS_FILE).toBe(".cache/f6/ab/ab-fixture/A1/cap");
    expect(plan.record.childEnvironment).toContain("MEMORA_GOLDEN_MAX_TOKENS_FILE");
    expect(plan.record.lanes).toBe("product+record-breaker");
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

  it("a stripped arm needs A1's report, and names why an A1 an input guard refused is void (round 2, item 2)", async () => {
    await writeRun();
    await fileA1(true);
    await makeScratch("A2");
    await rm(join(abFolder(root, run), "A1", "report.json"));
    await refuses(requestFor("A2"), /A1 has no report\.json: run --arm-report A1 first/);
    await writeFile(
      join(abFolder(root, run), "A1", "validity.json"),
      JSON.stringify({
        valid: false,
        reasons: [
          { kind: "refused_input", detail: "A1 has 3 unresolved generative rows (limit 0)" }
        ]
      })
    );
    await refuses(
      requestFor("A2"),
      /A1 is not valid.*A1 has 3 unresolved generative rows \(limit 0\)/
    );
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
    await writeA1Export(second);
    await writeFile(join(second, "arm.json"), JSON.stringify(await fakeRecord("A1", 2, second)));
    await writeFile(join(second, "validity.json"), JSON.stringify({ valid: true, reasons: [] }));
    await writeFile(join(second, "report.json"), "{}");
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
    await writeFile(join(folder, "report.json"), "{}");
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
    // The plan names the cap the failed attempt stopped under next to the rerun's (D54).
    expect(plan.checks.join("\n")).toContain(
      "B1 attempt 2, the cap doubled after a token_limit: the failed attempt had its registered cap 1200000; this rerun starts at 1800000 (2 × the registered 900000)"
    );
    await writeFile(
      join(abFolder(root, run), "B1", "cap-raises.json"),
      JSON.stringify({
        format: "memora-ab-cap-raises",
        version: 1,
        raises: [{ at: "x", from: 1_200_000, to: 1_300_000 }]
      })
    );
    const raised = await planArm(requestFor("B1", { profile: scratchFolder(root, run, "B1", 2) }));
    expect(raised.checks.join("\n")).toContain(
      "the failed attempt had its registered cap 1200000, raised to 1300000; this rerun starts at 1800000"
    );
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

  it("treats a truncated or half-written summary as not there yet, and finds the whole one beside it", async () => {
    const runs = join(root, ".cache", "golden", "runs");
    await mkdir(join(runs, "half"), { recursive: true });
    await writeFile(join(runs, "half", "summary.json"), '{"startedAt": "2026-11-23T23:10:00.0');
    expect(await findGoldenSummary(root, new Date("2026-11-23T23:00:00Z"))).toBeNull();
    await mkdir(join(runs, "whole"), { recursive: true });
    await writeFile(
      join(runs, "whole", "summary.json"),
      JSON.stringify({ startedAt: "2026-11-23T23:05:00.000Z" })
    );
    expect(await findGoldenSummary(root, new Date("2026-11-23T23:00:00Z"))).toBe(
      join(runs, "whole", "summary.json")
    );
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

describe("the app's environment is an allowlist (review M2)", () => {
  it("passes the allowlist and the arm's own lines, and nothing else of the shell", () => {
    const env = childEnvironment(
      {
        PATH: "/usr/bin",
        HOME: "/home/test",
        LC_ALL: "en_GB.UTF-8",
        LANG: "en_GB.UTF-8",
        SECRET_TOKEN: "t0p",
        npm_config_cache: "/x",
        NODE_OPTIONS: "--require /x.js",
        ELECTRON_RUN_AS_NODE: "1",
        MEMORA_GRAPH_WINDOW: "7000"
      },
      { MEMORA_GRAPH_WINDOW: "off", MEMORA_AI_CASSETTE: "record" }
    );
    expect(env).toEqual({
      PATH: "/usr/bin",
      HOME: "/home/test",
      LC_ALL: "en_GB.UTF-8",
      LANG: "en_GB.UTF-8",
      MEMORA_GRAPH_WINDOW: "off",
      MEMORA_AI_CASSETTE: "record"
    });
  });

  it("refuses, naming them and never their values, a MEMORA_*, OPENAI* or OPENAPI* name the arm does not set", async () => {
    await writeRun();
    await makeScratch("A1");
    const error = await planArm(
      requestFor("A1", {
        parentEnv: {
          PATH: "/usr/bin",
          MEMORA_RELATIONS_DECISIONS: "on",
          MEMORA_RELATIONS_DECISIONS_KEY_FILE: "/secret/key/file",
          OPENAI_API_KEY: "sk-live-123",
          OPENAPI_KEY: "ak-456",
          MEMORA_GRAPH_WINDOW: "7000"
        }
      })
    ).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ArmRunnerError);
    const message = (error as ArmRunnerError).message;
    expect(message).toContain(
      "the launching shell holds MEMORA_RELATIONS_DECISIONS_KEY_FILE, OPENAI_API_KEY, OPENAPI_KEY"
    );
    // MEMORA_RELATIONS_DECISIONS and MEMORA_GRAPH_WINDOW are lines the arm sets itself (the first off, the second its own).
    expect(message).not.toContain("holds MEMORA_GRAPH_WINDOW");
    expect(message).not.toMatch(/sk-live|ak-456|\/secret\/key/u);
  });

  it("records every name of the child's environment in arm.json, the paid route off in every arm", async () => {
    await writeRun();
    await makeScratch("A1");
    const plan = await planArm(
      requestFor("A1", {
        parentEnv: { PATH: "/usr/bin", HOME: "/h", SECRET: "x", MEMORA_RELATIONS_DECISIONS: "on" }
      })
    );
    // The shell's MEMORA_RELATIONS_DECISIONS=on is overridden by the arm's own explicit off.
    expect(plan.childEnv.MEMORA_RELATIONS_DECISIONS).toBe("off");
    expect(plan.childEnv.SECRET).toBeUndefined();
    expect(plan.record.childEnvironment).toEqual(Object.keys(plan.childEnv).sort());
    expect(plan.record.childEnvironment).toContain("HOME");
    expect(plan.record.childEnvironment).not.toContain("SECRET");
  });
});

describe("the clone is a real folder with no link on the way (review M1)", () => {
  it("refuses a symbolic link as the clone itself, to another profile or to another arm's clone", async () => {
    await writeRun();
    const other = join(root, ".cache", "profiles", "env-g");
    await mkdir(other, { recursive: true });
    const leaf = scratchFolder(root, run, "A1", 1);
    await mkdir(dirname(leaf), { recursive: true });
    await symlink(other, leaf);
    await expect(planArm(requestFor("A1"))).rejects.toThrow(/A1 is a symbolic link/);
    await rm(leaf);
    await makeScratch("A2");
    await symlink(scratchFolder(root, run, "A2", 1), leaf);
    await expect(planArm(requestFor("A1"))).rejects.toThrow(/A1 is a symbolic link/);
  });

  it("refuses a link higher up (the run's folder, a trailing slash included)", async () => {
    await writeRun();
    const base = join(root, ".cache", "f6", "scratch", "ab");
    await mkdir(base, { recursive: true });
    await mkdir(join(root, "elsewhere", "A1"), { recursive: true });
    await symlink(join(root, "elsewhere"), join(base, run));
    await expect(planArm(requestFor("A1"))).rejects.toThrow(/ab-fixture is a symbolic link/);
    await expect(
      planArm(requestFor("A1", { profile: `${scratchFolder(root, run, "A1", 1)}/` }))
    ).rejects.toThrow(/is a symbolic link/);
  });

  it("refuses a link inside the clone: its top level or its database folder", async () => {
    await writeRun();
    const clone = await makeScratch("A1");
    const other = join(root, "somebody-elses-database");
    await mkdir(other, { recursive: true });
    await symlink(other, join(clone, "database"));
    await expect(planArm(requestFor("A1"))).rejects.toThrow(
      /database is a symbolic link inside the clone/
    );
    await rm(join(clone, "database"));
    await mkdir(join(clone, "database"), { recursive: true });
    await symlink(other, join(clone, "database", "data"));
    await expect(planArm(requestFor("A1"))).rejects.toThrow(
      /data is a symbolic link inside the clone/
    );
  });

  it("refuses a hard-linked database file and a symlinked WAL folder; a database of its own files passes (round 2, item 8)", async () => {
    await writeRun();
    const clone = await makeScratch("A1");
    const data = join(clone, "database", "postgres-data");
    await mkdir(join(data, "global"), { recursive: true });
    await mkdir(join(data, "pg_wal"), { recursive: true });
    await writeFile(join(data, "global", "pg_control"), "control");
    // Its own files, link count 1 (what an APFS clone or a full copy gives): accepted.
    await expect(planArm(requestFor("A1"))).resolves.toBeDefined();
    // Hard-linked to a file somewhere else: the second name makes the count 2.
    const elsewhere = join(root, "source-profile-pg_control");
    await link(join(data, "global", "pg_control"), elsewhere);
    await expect(planArm(requestFor("A1"))).rejects.toThrow(/pg_control has 2 hard links/);
    await rm(elsewhere);
    await expect(planArm(requestFor("A1"))).resolves.toBeDefined();
    // The WAL folder as a link to another folder.
    await rm(join(data, "pg_wal"), { recursive: true });
    await mkdir(join(root, "other-wal"));
    await symlink(join(root, "other-wal"), join(data, "pg_wal"));
    await expect(planArm(requestFor("A1"))).rejects.toThrow(/pg_wal is a symbolic link/);
  });

  it("refuses a root that sits under .cache/profiles/", async () => {
    const outer = root;
    root = join(outer, ".cache", "profiles", "env-x");
    await mkdir(root, { recursive: true });
    lockFile = join(root, "main", ".cache", "f2", "LOCAL_MODEL_BUSY");
    await writeRun();
    await makeScratch("A1");
    await expect(planArm(requestFor("A1"))).rejects.toThrow(
      /never an arm's|under \/\.cache\/profiles\//
    );
    root = outer;
  });

  it("accepts a real clone when the root itself is reached through a symbolic link (macOS /tmp)", async () => {
    await writeRun();
    await makeScratch("A1");
    const link = join(dirname(root), `${basename(root)}-link`);
    await symlink(root, link);
    try {
      const plan = await planArm(
        requestFor("A1", { root: link, profile: scratchFolder(link, run, "A1", 1) })
      );
      expect(plan.checks.join("\n")).toMatch(/a real folder under real folders/);
    } finally {
      await rm(link);
    }
  });
});

describe("the strip is cross-checked against A1's export (review S5)", () => {
  it("refuses when a kind A1 made live is not the kind the strip removes, or A1 has no export", async () => {
    await writeRun();
    await fileA1(true);
    await makeScratch("A2");
    const folder = join(abFolder(root, run), "A1");
    await writeA1Export(folder, ["graph_source_chunks"]);
    await expect(planArm(requestFor("A2"))).rejects.toThrow(
      /disagree on summary \(summary: 0 rows, 1 entries stripped\)/
    );
    await writeA1Export(folder, ["graph_source_chunks", "summary", "hierarchy_summary"]);
    await expect(planArm(requestFor("A2"))).rejects.toThrow(/disagree on hierarchy_summary/);
    await rm(join(folder, "export.json"));
    await expect(planArm(requestFor("A2"))).rejects.toThrow(/A1 has no export\.json/);
  });
});

describe("the cumulative stop counts what was recorded, not only what was summarised (review S3)", () => {
  const entry = async (dir: string, name: string, responses: object[]) => {
    await mkdir(join(dir, "entries", "00"), { recursive: true });
    await writeFile(join(dir, "entries", "00", `${name}.json`), JSON.stringify({ responses }));
  };

  it("reads the remote tokens of responses recorded since the start, the Decisions route's apart", async () => {
    const dir = join(root, "cassette");
    const response = (extra: object) => ({
      runtime: "remote",
      providerId: "openai-codex",
      inputTokens: 100,
      outputTokens: 20,
      recordedAt: "2026-11-23T21:00:00.000Z",
      ...extra
    });
    await entry(dir, "a", [
      response({}),
      response({ recordedAt: "2026-11-23T10:00:00.000Z" }),
      response({ providerId: defaultDecisionsLimits.providerId, inputTokens: 50, outputTokens: 0 }),
      response({ runtime: "local" })
    ]);
    expect(await cassetteSpent(dir, new Date("2026-11-23T20:00:00.000Z"))).toEqual({
      live: 120,
      decisions: 50
    });
  });

  it("counts an attempt that left no summary by its cassette, and the Decisions tokens of one that did", async () => {
    await writeRun();
    const crashed = join(abFolder(root, run), "B1");
    await mkdir(crashed, { recursive: true });
    await writeFile(
      join(crashed, "arm.json"),
      JSON.stringify({
        ...(await fakeRecord("B1", 1, crashed)),
        finishedAt: null,
        summary: null,
        exitCode: null
      })
    );
    await entry(join(crashed, "cassette"), "x", [
      {
        runtime: "remote",
        providerId: "openai-codex",
        inputTokens: 700_000,
        outputTokens: 100_000,
        recordedAt: "2026-11-23T20:30:00.000Z"
      }
    ]);
    expect(await cumulativeTokens(root, run)).toBe(800_000);
    await mkdir(join(abFolder(root, run), "A1"), { recursive: true });
    await fileA1(true);
    await writeFile(
      join(abFolder(root, run), "A1", "golden-summary.json"),
      JSON.stringify({
        status: "completed",
        cassette: { liveTokens: 700_000, liveDecisionsTokens: 40_000 }
      })
    );
    expect(await cumulativeTokens(root, run)).toBe(800_000 + 740_000);
  });

  it("refuses another arm while an attempt never finished, and names the command that files it", async () => {
    await writeRun();
    await fileA1(true);
    const folder = join(abFolder(root, run), "A2");
    await mkdir(folder, { recursive: true });
    await writeFile(
      join(folder, "arm.json"),
      JSON.stringify({
        ...(await fakeRecord("A2", 1, folder)),
        finishedAt: null,
        exitCode: null,
        summary: null
      })
    );
    await makeScratch("B1");
    await expect(planArm(requestFor("B1"))).rejects.toThrow(
      /A2 never finished.*--arm-finish A2 --run ab-fixture/
    );
  });
});

describe("running an arm: the lifecycle (review S2, S4)", () => {
  const deps = (extra: Partial<RunDeps> = {}): RunDeps => ({
    now: () => new Date(Date.UTC(2026, 10, 23, 23, 0, 0)),
    pid: () => 4242,
    startApp: async ({ logPath }) => {
      await writeFile(logPath, "log\n");
      return { exitCode: 0 };
    },
    ...extra
  });

  it("refuses, exit 5 and nothing written, while another local-model process or Memora app runs", async () => {
    await writeRun();
    await makeScratch("A1");
    const error = await runArm(
      requestFor("A1"),
      deps({ otherModelJobs: () => ["123 /x/memora-mlx-helper --serve"] })
    ).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ArmRunnerError);
    expect((error as ArmRunnerError).exitCode).toBe(armExitCodes.lockHeld);
    expect((error as ArmRunnerError).message).toContain("123 /x/memora-mlx-helper");
    expect(existsSync(join(abFolder(root, run), "A1"))).toBe(false);
    expect(existsSync(lockFile)).toBe(false);
  });

  it("hands the app exactly the child environment and files the wall-clock limit", async () => {
    await writeRun();
    await makeScratch("A1");
    let seen: { env: Record<string, string>; maxWallMs: number } | null = null;
    await runArm(
      requestFor("A1", { maxWallMinutes: 90, parentEnv: { PATH: "/usr/bin", SECRET: "x" } }),
      deps({
        startApp: async (input) => {
          seen = { env: input.env, maxWallMs: input.maxWallMs };
          await writeFile(input.logPath, "log\n");
          return { exitCode: 0, stoppedBy: "exit" };
        }
      })
    );
    expect(seen!.maxWallMs).toBe(90 * 60_000);
    expect(seen!.env.SECRET).toBeUndefined();
    expect(seen!.env.PATH).toBe("/usr/bin");
    const record = armRecordSchema.parse(
      JSON.parse(await readFile(join(abFolder(root, run), "A1", "arm.json"), "utf8"))
    );
    expect(record).toMatchObject({ maxWallMinutes: 90, stoppedBy: "exit" });
    expect(record.childEnvironment).toContain("PATH");
  });

  it("files an app that left no summary as void (no summary), also when the app threw, and the arm runs again", async () => {
    await writeRun();
    await fileA1(true);
    await makeScratch("B1");
    const result = await runArm(
      requestFor("B1"),
      deps({
        startApp: async () => {
          throw new Error("spawn npm ENOENT");
        }
      })
    );
    expect(result.exitCode).toBe(armExitCodes.appFailed);
    const folder = join(abFolder(root, run), "B1");
    expect(JSON.parse(await readFile(join(folder, "arm.json"), "utf8"))).toMatchObject({
      summary: null,
      stoppedBy: "error:spawn npm ENOENT"
    });
    expect(JSON.parse(await readFile(join(folder, "validity.json"), "utf8"))).toMatchObject({
      valid: false,
      noSummary: true
    });
    expect(existsSync(lockFile)).toBe(false);
    // A rerun is attempt 2, with no report needed in between: the classification is on file.
    await mkdir(scratchFolder(root, run, "B1", 2), { recursive: true });
    const again = await planArm(requestFor("B1", { profile: scratchFolder(root, run, "B1", 2) }));
    expect(again.record.attempt).toBe(2);
  });

  it("names a stale lock's process as gone, and never breaks the lock", async () => {
    await writeRun();
    await makeScratch("A1");
    await mkdir(dirname(lockFile), { recursive: true });
    await writeFile(lockFile, "AB-old-A1 pid 2147483000 run AB-old-A1\n");
    await expect(runArm(requestFor("A1"), deps())).rejects.toThrow(
      /its process is gone: a stale lock/
    );
    expect(existsSync(lockFile)).toBe(true);
  });
});

describe("supervising the app's process group (review S2)", () => {
  const node = process.execPath;
  const options = (script: string, extra: Record<string, unknown> = {}) => ({
    file: node,
    args: ["-e", script],
    cwd: root,
    env: { PATH: process.env.PATH ?? "" },
    logPath: join(root, "child.log"),
    maxWallMs: 60_000,
    pollMs: 40,
    doneGraceMs: 120,
    killGraceMs: 800,
    summaryReady: async () => false,
    ...extra
  });

  it("returns the exit code of a child that ends by itself", async () => {
    expect(await superviseChild(options("console.log('hello'); process.exit(3)"))).toEqual({
      exitCode: 3,
      stoppedBy: "exit"
    });
    expect(await readFile(join(root, "child.log"), "utf8")).toContain("hello");
  });

  it("stops the group at the wall-clock limit", async () => {
    const outcome = await superviseChild(
      options("setInterval(() => {}, 1000)", { maxWallMs: 250 })
    );
    expect(outcome.stoppedBy).toBe("wall-clock");
  });

  it("stops a child that stays up after the summary stood for the grace period", async () => {
    const outcome = await superviseChild(
      options("setInterval(() => {}, 1000)", { summaryReady: async () => true })
    );
    expect(outcome.stoppedBy).toBe("done");
  });

  it("passes SIGINT to the group, files how it ended and removes its handlers", async () => {
    const host = new EventEmitter();
    setTimeout(() => host.emit("SIGINT"), 300);
    const outcome = await superviseChild(
      options("setInterval(() => {}, 1000)", { host: host as never })
    );
    expect(outcome.stoppedBy).toBe("signal:SIGINT");
    for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"])
      expect(host.listenerCount(signal)).toBe(0);
  });

  it("goes on when the poll itself throws (a summary file that cannot be read)", async () => {
    let polls = 0;
    const outcome = await superviseChild(
      options("setInterval(() => {}, 1000)", {
        maxWallMs: 400,
        summaryReady: async () => {
          polls += 1;
          throw new Error("Unexpected end of JSON input");
        }
      })
    );
    expect(polls).toBeGreaterThan(1);
    expect(outcome.stoppedBy).toBe("wall-clock");
  });

  it("kills a child that ignores the stop after the grace period", async () => {
    const outcome = await superviseChild(
      options("process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)", {
        maxWallMs: 200,
        killGraceMs: 400
      })
    );
    expect(outcome.stoppedBy).toBe("wall-clock");
  });
});

describe("--arm-finish: an arm whose runner died (review S2)", () => {
  async function unfinished() {
    await writeRun();
    const folder = join(abFolder(root, run), "A1");
    await mkdir(folder, { recursive: true });
    await writeFile(
      join(folder, "arm.json"),
      JSON.stringify({
        ...(await planArmUnchecked("A1", 1)),
        cassette: ".cache/f6/ab/ab-fixture/A1/cassette",
        startedAt: "2026-11-23T20:00:00.000Z",
        finishedAt: null,
        exitCode: null,
        summary: null
      })
    );
    await mkdir(dirname(lockFile), { recursive: true });
    await writeFile(lockFile, "AB-ab-fixture-A1 pid 4242 run AB-ab-fixture-A1\n");
    return folder;
  }

  it("refuses while the runner's process is alive and leaves the lock", async () => {
    await unfinished();
    await expect(
      finishArm({ root, run, arm: "A1", attempt: 1, lockFile, alive: () => true })
    ).rejects.toThrow(/runner \(pid 4242\) is still alive/);
    expect(existsSync(lockFile)).toBe(true);
  });

  it("copies the summary the app left, sets the end and moves its own lock aside", async () => {
    const folder = await unfinished();
    const summaries = join(root, ".cache", "golden", "runs", "x");
    await mkdir(summaries, { recursive: true });
    await writeFile(
      join(summaries, "summary.json"),
      JSON.stringify({ startedAt: "2026-11-23T20:30:00.000Z", status: "completed" })
    );
    const result = await finishArm({
      root,
      run,
      arm: "A1",
      attempt: 1,
      lockFile,
      alive: () => false,
      otherJobs: () => []
    });
    expect(result.summary).toBe(true);
    const record = armRecordSchema.parse(
      JSON.parse(await readFile(join(folder, "arm.json"), "utf8"))
    );
    expect(record).toMatchObject({ summary: "golden-summary.json", stoppedBy: "arm-finish" });
    expect(record.finishedAt).not.toBeNull();
    expect(existsSync(lockFile)).toBe(false);
    await expect(
      finishArm({
        root,
        run,
        arm: "A1",
        attempt: 1,
        lockFile,
        alive: () => false,
        otherJobs: () => []
      })
    ).rejects.toThrow(/already finished/);
  });

  it("refuses while the app's process group lives after the runner died, and files it once the group is gone (round 2, item 5)", async () => {
    const folder = await unfinished();
    const armPath = join(folder, "arm.json");
    await writeFile(
      armPath,
      JSON.stringify({ ...JSON.parse(await readFile(armPath, "utf8")), pgid: 5151 })
    );
    const base = {
      root,
      run,
      arm: "A1" as const,
      attempt: 1 as const,
      lockFile,
      alive: () => false
    };
    await expect(
      finishArm({
        ...base,
        groupAlive: () => true,
        leaderCommand: () => "npm run dev -w @app/desktop"
      })
    ).rejects.toThrow(/process group 5151, leader .* is still running and spending/);
    expect(JSON.parse(await readFile(armPath, "utf8")).finishedAt).toBeNull();
    const seen: number[] = [];
    await finishArm({
      ...base,
      groupAlive: (pgid) => {
        seen.push(pgid);
        return false;
      }
    });
    expect(seen).toEqual([5151]);
  });

  it("without a filed group id it falls back to the other-Memora-app probe", async () => {
    await unfinished();
    await expect(
      finishArm({
        root,
        run,
        arm: "A1",
        attempt: 1,
        lockFile,
        alive: () => false,
        otherJobs: () => ["99 /x/memoraeterna/node_modules/electron/dist/Electron"]
      })
    ).rejects.toThrow(/names no process group and another Memora app/);
  });

  it("the runner files the group id the moment the app exists, and keeps it in the finished record", async () => {
    await writeRun();
    await makeScratch("A1");
    let filedWhileRunning: unknown = null;
    await runArm(requestFor("A1"), {
      now: () => new Date(Date.UTC(2026, 10, 23, 23, 0, 0)),
      pid: () => 4242,
      startApp: async ({ logPath, onSpawn }) => {
        await onSpawn?.(4321);
        filedWhileRunning = JSON.parse(
          await readFile(join(abFolder(root, run), "A1", "arm.json"), "utf8")
        ).pgid;
        await writeFile(logPath, "log\n");
        return { exitCode: 0 };
      }
    });
    expect(filedWhileRunning).toBe(4321);
    expect(
      JSON.parse(await readFile(join(abFolder(root, run), "A1", "arm.json"), "utf8")).pgid
    ).toBe(4321);
  });

  it("files the arm void when no summary was left, and never touches another holder's lock", async () => {
    const folder = await unfinished();
    await writeFile(lockFile, "T245 pid 1\n");
    const result = await finishArm({
      root,
      run,
      arm: "A1",
      attempt: 1,
      lockFile,
      alive: () => false,
      otherJobs: () => []
    });
    expect(result.summary).toBe(false);
    expect(JSON.parse(await readFile(join(folder, "validity.json"), "utf8"))).toMatchObject({
      valid: false,
      noSummary: true
    });
    expect((await readFile(lockFile, "utf8")).trim()).toBe("T245 pid 1");
  });
});

describe("the paid Decisions route stops every arm of the run (round 3, item 1, D53 R8)", () => {
  const refusesPaid = async (arm: ArmName, extra: Partial<ArmRequest> = {}) => {
    const error = await planArm(requestFor(arm, extra)).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ArmRunnerError);
    expect((error as ArmRunnerError).exitCode).toBe(armExitCodes.paidRoute);
    expect((error as ArmRunnerError).message).toMatch(
      /HARD STOP of the whole A\/B \(D53 R8\).*no flag clears it/
    );
    return (error as ArmRunnerError).message;
  };

  it("a paid-route.json refuses A1 and every other arm, with no flag that clears it", async () => {
    await writeRun();
    await makeScratch("A1");
    await makeScratch("B1");
    await fileA1(true);
    await writeFile(join(abFolder(root, run), "paid-route.json"), "{}");
    expect(await refusesPaid("A1")).toContain("paid-route.json is filed");
    expect(await refusesPaid("B1")).toContain("by hand only after that");
    // The stop is the file's presence: it is moved aside by hand, and then the plan reads on.
    await rename(join(abFolder(root, run), "paid-route.json"), join(root, "looked-at.json"));
    await expect(planArm(requestFor("B1"))).resolves.toBeDefined();
  });

  it("a filed summary that counts Decisions tokens blocks a different arm", async () => {
    await writeRun();
    await fileA1(true);
    await makeScratch("A2");
    await writeFile(
      join(abFolder(root, run), "A1", "golden-summary.json"),
      JSON.stringify({ status: "completed", cassette: { liveTokens: 1, liveDecisionsTokens: 77 } })
    );
    expect(await refusesPaid("A2")).toContain("A1's golden summary counts 77 Decisions tokens");
  });

  it("a cassette that recorded Decisions tokens, and an export row on the Decisions route, block as well", async () => {
    await writeRun();
    await fileA1(true);
    await makeScratch("A2");
    const dir = join(abFolder(root, run), "A1");
    await mkdir(join(dir, "cassette", "entries", "00"), { recursive: true });
    await writeFile(
      join(dir, "cassette", "entries", "00", "k.json"),
      JSON.stringify({
        responses: [
          {
            runtime: "remote",
            providerId: defaultDecisionsLimits.providerId,
            inputTokens: 40,
            outputTokens: 0,
            recordedAt: "2026-11-23T21:00:00.000Z"
          }
        ]
      })
    );
    expect(await refusesPaid("A2")).toContain("A1's cassette recorded 40 Decisions tokens");
    await rm(join(dir, "cassette", "entries", "00", "k.json"));
    const exported = armExportFixture("A1");
    await writeFile(
      join(dir, "export.json"),
      JSON.stringify({
        ...exported,
        calls: [{ ...exported.calls[0]!, provider: defaultDecisionsLimits.providerId }]
      })
    );
    expect(await findPaidRoute(root, run)).toContain(
      "A1's export holds 1 rows on the Decisions route"
    );
    await expect(assertNoPaidRoute(root, run)).rejects.toMatchObject({ exitCode: 6 });
  });

  it("a run whose app left a summary with Decisions tokens exits 6 and files paid-route.json", async () => {
    await writeRun();
    await makeScratch("A1");
    const result = await runArm(requestFor("A1"), {
      now: () => new Date(Date.UTC(2026, 10, 23, 23, 0, 0)),
      pid: () => 4242,
      startApp: async ({ env, logPath }) => {
        await writeFile(logPath, "log\n");
        const directory = join(env.MEMORA_WORKSPACE_ROOT!, ".cache", "golden", "runs", "r");
        await mkdir(directory, { recursive: true });
        await writeFile(
          join(directory, "summary.json"),
          JSON.stringify({
            startedAt: "2026-11-23T23:00:05.000Z",
            status: "completed",
            cassette: { liveTokens: 10, liveDecisionsTokens: 500 }
          })
        );
        return { exitCode: 0 };
      }
    });
    expect(result.exitCode).toBe(armExitCodes.paidRoute);
    expect(result.message).toMatch(/HARD STOP of the whole A\/B/);
    expect(
      JSON.parse(await readFile(join(abFolder(root, run), "paid-route.json"), "utf8"))
    ).toMatchObject({ arm: "A1", attempt: 1, tokens: 500 });
    // And the next plan, of any arm, is refused with the same code.
    await makeScratch("A2");
    await refusesPaid("A2");
  });
});

describe("a rerun is not offered for a property of the base (round 3, item 3)", () => {
  it("refuses attempt 2 of an arm void with refused_base", async () => {
    await writeRun();
    await fileA1(true);
    const folder = join(abFolder(root, run), "A2");
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, "arm.json"), JSON.stringify(await fakeRecord("A2", 1, folder)));
    await writeFile(
      join(folder, "validity.json"),
      JSON.stringify({
        valid: false,
        reasons: [{ kind: "refused_base", detail: "the export is not the registered subject" }]
      })
    );
    await writeFile(
      join(folder, "golden-summary.json"),
      JSON.stringify({ status: "completed", cassette: { liveTokens: 1 } })
    );
    await mkdir(scratchFolder(root, run, "A2", 2), { recursive: true });
    await expect(
      planArm(requestFor("A2", { profile: scratchFolder(root, run, "A2", 2) }))
    ).rejects.toThrow(/base is not the registered subject.*a rerun cannot fix it/);
  });
});

describe("--arm-finish after a reboot or with a reused group id (round 3, item 5)", () => {
  async function filed(extra: Record<string, unknown>) {
    await writeRun();
    const folder = join(abFolder(root, run), "A1");
    await mkdir(folder, { recursive: true });
    await writeFile(
      join(folder, "arm.json"),
      JSON.stringify({
        ...(await planArmUnchecked("A1", 1)),
        cassette: ".cache/f6/ab/ab-fixture/A1/cassette",
        startedAt: "2026-11-23T20:00:00.000Z",
        finishedAt: null,
        exitCode: null,
        summary: null,
        pgid: 5151,
        bootTime: 1_763_000_000,
        ...extra
      })
    );
    return folder;
  }
  const base = () => ({
    root,
    run,
    arm: "A1" as const,
    attempt: 1 as const,
    lockFile,
    alive: () => false,
    otherJobs: () => []
  });

  it("a group id filed under an earlier boot counts as gone, whatever the number is now", async () => {
    await filed({});
    const probed: number[] = [];
    await finishArm({
      ...base(),
      bootTime: () => 1_763_999_999,
      groupAlive: (pgid) => {
        probed.push(pgid);
        return true;
      }
    });
    expect(probed).toEqual([]);
  });

  it("in the same boot a live group whose leader is the arm's own is refused with the stop command", async () => {
    await filed({});
    await expect(
      finishArm({
        ...base(),
        bootTime: () => 1_763_000_000,
        groupAlive: () => true,
        leaderCommand: () => "npm run dev -w @app/desktop"
      })
    ).rejects.toThrow(
      /leader "npm run dev -w @app\/desktop"\) is still running and spending: stop it \(kill -TERM -5151\)/
    );
  });

  it("a live group whose leader is gone is refused with no stop command at all, only what was found", async () => {
    await filed({});
    const error = await finishArm({
      ...base(),
      bootTime: () => 1_763_000_000,
      groupAlive: () => true,
      leaderCommand: () => null
    }).catch((caught: unknown) => caught);
    expect((error as Error).message).toMatch(
      /still has a live member and its leader is gone.*ps -g 5151/
    );
    expect((error as Error).message).not.toMatch(/kill/);
  });

  it("a group id that another process now leads is not the app's: the arm is finished, nothing is killed", async () => {
    await filed({});
    await expect(
      finishArm({
        ...base(),
        bootTime: () => 1_763_000_000,
        groupAlive: () => true,
        leaderCommand: () => "/Applications/Safari.app/Contents/MacOS/Safari"
      })
    ).resolves.toMatchObject({ summary: false });
  });
});

describe("the group id's write is finished before the final record (round 3, notes)", () => {
  it("awaits a slow onSpawn write before the outcome is returned", async () => {
    let written = false;
    const outcome = await superviseChild({
      file: process.execPath,
      args: ["-e", "process.exit(0)"],
      cwd: root,
      env: { PATH: process.env.PATH ?? "" },
      logPath: join(root, "spawn.log"),
      maxWallMs: 60_000,
      pollMs: 40,
      summaryReady: async () => false,
      onSpawn: async () => {
        await new Promise((done) => setTimeout(done, 300));
        written = true;
      }
    });
    expect(outcome.stoppedBy).toBe("exit");
    expect(written).toBe(true);
  });
});

describe("the leader's start time proves the app, whatever title npm gives it (round 4, item 1)", () => {
  const start = "Sat Nov 21 02:00:00 2026";
  async function filedWith(extra: Record<string, unknown>) {
    await writeRun();
    const folder = join(abFolder(root, run), "A1");
    await mkdir(folder, { recursive: true });
    await writeFile(
      join(folder, "arm.json"),
      JSON.stringify({
        ...(await planArmUnchecked("A1", 1)),
        cassette: ".cache/f6/ab/ab-fixture/A1/cassette",
        startedAt: "2026-11-23T20:00:00.000Z",
        finishedAt: null,
        exitCode: null,
        summary: null,
        pgid: 5151,
        bootTime: 1_763_000_000,
        ...extra
      })
    );
  }
  const base = () => ({
    root,
    run,
    arm: "A1" as const,
    attempt: 1 as const,
    lockFile,
    alive: () => false,
    otherJobs: () => [],
    bootTime: () => 1_763_000_000,
    groupAlive: () => true,
    // What ps really shows for npm's leader: the title is rewritten to `npm run dev`.
    leaderCommand: () => "npm run dev"
  });

  it("the same start time is our app, whatever its title says: refused with the stop command", async () => {
    await filedWith({ leaderStart: start, leaderCommand: "npm run dev" });
    await expect(finishArm({ ...base(), leaderStart: () => start })).rejects.toThrow(
      /leader "npm run dev"\) is still running and spending: stop it \(kill -TERM -5151\)/
    );
  });

  it("a different start time is a reused id, even when the title looks like npm's: the arm is finished", async () => {
    await filedWith({ leaderStart: start });
    await expect(
      finishArm({ ...base(), leaderStart: () => "Sat Nov 21 03:30:00 2026" })
    ).resolves.toMatchObject({ summary: false });
  });

  it("a record that lacks the new fields falls back to the pattern, now /\\brun dev\\b/ (npm's title)", async () => {
    await filedWith({});
    await expect(finishArm(base())).rejects.toThrow(/is still running and spending/);
    expect(ownAppLeader.test("npm run dev")).toBe(true);
    expect(ownAppLeader.test("npm run dev -w @app/desktop")).toBe(true);
    expect(ownAppLeader.test("/Applications/Safari.app/Contents/MacOS/Safari")).toBe(false);
    await expect(
      finishArm({
        ...base(),
        leaderCommand: () => "/Applications/Safari.app/Contents/MacOS/Safari"
      })
    ).resolves.toMatchObject({ summary: false });
  });

  it("the runner files the leader's start time and command next to the group id", async () => {
    await writeRun();
    await makeScratch("A1");
    await runArm(requestFor("A1"), {
      now: () => new Date(Date.UTC(2026, 10, 23, 23, 0, 0)),
      pid: () => 4242,
      leaderInfo: () => ({ start, command: "npm run dev" }),
      startApp: async ({ logPath, onSpawn }) => {
        await onSpawn?.(4321);
        await writeFile(logPath, "log\n");
        return { exitCode: 0 };
      }
    });
    expect(
      JSON.parse(await readFile(join(abFolder(root, run), "A1", "arm.json"), "utf8"))
    ).toMatchObject({ pgid: 4321, leaderStart: start, leaderCommand: "npm run dev" });
  });
});

describe("a configuration refusal has a way back that the tool states (round 4, item 2)", () => {
  async function refusedA2(tokens: number, name = "A2", marker = true) {
    const folder = join(abFolder(root, run), name);
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, "arm.json"), JSON.stringify(await fakeRecord("A2", 1, folder)));
    await writeFile(
      join(folder, "golden-summary.json"),
      JSON.stringify({ status: "completed", cassette: { liveTokens: tokens } })
    );
    if (marker)
      await writeFile(
        join(folder, "config-refused.json"),
        JSON.stringify({ arm: "A2", attempt: 1, reason: "lanes none stated", tokens })
      );
    return folder;
  }
  const deps = (): RunDeps => ({
    now: () => new Date(Date.UTC(2026, 10, 23, 23, 0, 0)),
    pid: () => 4242,
    startApp: async ({ logPath }) => {
      await writeFile(logPath, "log\n");
      return { exitCode: 0 };
    }
  });

  it("plans the same attempt number again, moves the refused folder aside when the arm starts, and keeps its tokens", async () => {
    await writeRun();
    await fileA1(true);
    const refused = await refusedA2(123_000);
    await makeScratch("A2");
    const plan = await planArm(requestFor("A2"));
    expect(plan.record.attempt).toBe(1);
    expect(plan.moveAside).toEqual([refused]);
    expect(plan.checks.join("\n")).toMatch(
      /refused for its configuration: it is moved aside to A2\.refused-<n>/
    );
    // Planning moved nothing.
    expect(existsSync(join(refused, "config-refused.json"))).toBe(true);
    const before = await cumulativeTokens(root, run);
    await runArm(requestFor("A2"), deps());
    // The refused attempt is kept, never deleted, under its own name, and its tokens still count.
    const moved = join(abFolder(root, run), "A2.refused-1");
    expect(existsSync(join(moved, "config-refused.json"))).toBe(true);
    expect(existsSync(join(abFolder(root, run), "A2", "arm.json"))).toBe(true);
    expect(await cumulativeTokens(root, run)).toBe(before);
    expect(before).toBeGreaterThanOrEqual(700_000 + 123_000);
  });

  it("stops after two configuration refusals of the same arm, with a message for the orchestrator", async () => {
    await writeRun();
    await fileA1(true);
    await refusedA2(1_000, "A2.refused-1", false);
    await refusedA2(2_000);
    await makeScratch("A2");
    await expect(planArm(requestFor("A2"))).rejects.toThrow(
      /A2 was refused for its configuration 2 times \(A2, A2\.refused-1\).*the orchestrator must look/
    );
  });

  it("one refusal still plans", async () => {
    await writeRun();
    await fileA1(true);
    await refusedA2(1_000, "A2.refused-1", false);
    await makeScratch("A2");
    await expect(planArm(requestFor("A2"))).resolves.toBeDefined();
  });
});

describe("an app that ended with no summary but a Decisions spend is still the hard stop (round 4, item 3)", () => {
  it("exits 6 and files paid-route.json from the cassette alone", async () => {
    await writeRun();
    await makeScratch("A1");
    const result = await runArm(requestFor("A1"), {
      now: () => new Date(Date.UTC(2026, 10, 23, 23, 0, 0)),
      pid: () => 4242,
      startApp: async ({ env, logPath }) => {
        await writeFile(logPath, "log\n");
        const entries = join(
          env.MEMORA_WORKSPACE_ROOT!,
          env.MEMORA_AI_CASSETTE_DIR!,
          "entries",
          "00"
        );
        await mkdir(entries, { recursive: true });
        await writeFile(
          join(entries, "k.json"),
          JSON.stringify({
            responses: [
              {
                runtime: "remote",
                providerId: defaultDecisionsLimits.providerId,
                inputTokens: 90,
                outputTokens: 0,
                recordedAt: "2026-11-23T23:00:30.000Z"
              }
            ]
          })
        );
        return { exitCode: 1 };
      }
    });
    expect(result.exitCode).toBe(armExitCodes.paidRoute);
    expect(result.message).toMatch(/the app left no summary\): HARD STOP of the whole A\/B/);
    expect(
      JSON.parse(await readFile(join(abFolder(root, run), "paid-route.json"), "utf8"))
    ).toMatchObject({ arm: "A1", tokens: 90 });
  });
});

describe("raising a running arm's cap (F6 D54, TCAP)", () => {
  const at = () => new Date(Date.UTC(2026, 10, 25, 22, 0, 0));
  const folderOf = (arm: ArmName = "A1") => join(abFolder(root, run), arm);
  const raise = (tokens: number, extra: Partial<Parameters<typeof raiseArmCap>[0]> = {}) =>
    raiseArmCap({
      root,
      run,
      arm: "A1",
      attempt: 1,
      tokens,
      now: at,
      commitHasCapFile: async () => true,
      ...extra
    });
  const recordOf = async (arm: ArmName = "A1") =>
    JSON.parse(await readFile(join(folderOf(arm), "arm.json"), "utf8")) as Record<string, unknown>;

  /** Launches A1 with a fake app that runs `during` while it is alive, then leaves a summary. */
  async function launchA1(during: (env: Record<string, string>) => Promise<void>) {
    await writeRun();
    await makeScratch("A1");
    return runArm(requestFor("A1"), {
      now: (() => {
        let tick = 0;
        return () => new Date(Date.UTC(2026, 10, 25, 21, 0, tick++));
      })(),
      pid: () => 4242,
      startApp: async ({ env, logPath, onSpawn }) => {
        await onSpawn?.(9100);
        await writeFile(logPath, "log\n");
        await during(env);
        const directory = join(root, ".cache", "golden", "runs", "2026-11-25T21-00-05-000Z");
        await mkdir(directory, { recursive: true });
        await writeFile(
          join(directory, "summary.json"),
          JSON.stringify({
            format: "memora-golden-run",
            startedAt: "2026-11-25T21:00:05.000Z",
            status: "completed"
          })
        );
        return { exitCode: 0 };
      },
      leaderInfo: () => ({ start: "Wed Nov 25 21:00:00 2026", command: "npm run dev" })
    });
  }

  it("writes the cap file atomically and files two raises in sequence in cap-raises.json, never in arm.json", async () => {
    const seen: {
      env?: Record<string, string>;
      first?: unknown;
      second?: unknown;
      during?: string;
    } = {};
    const result = await launchA1(async (env) => {
      seen.env = env;
      const before = await readFile(join(folderOf(), "arm.json"), "utf8");
      seen.first = await raise(1_500_000);
      seen.second = await raise(2_400_000);
      // The raises leave the running record byte for byte as the runner filed it.
      seen.during = await readFile(join(folderOf(), "arm.json"), "utf8");
      expect(seen.during).toBe(before);
    });
    expect(result.exitCode).toBe(armExitCodes.ok);
    // The child read the file through its environment: the arm's own folder, relative to the root.
    expect(seen.env!.MEMORA_GOLDEN_MAX_TOKENS_FILE).toBe(".cache/f6/ab/ab-fixture/A1/cap");
    expect(seen.first).toMatchObject({ from: 1_200_000, to: 1_500_000, warnings: [] });
    expect(seen.second).toMatchObject({ from: 1_500_000, to: 2_400_000 });
    expect(await readFile(join(folderOf(), "cap"), "utf8")).toBe("2400000\n");
    expect(JSON.parse(await readFile(join(folderOf(), "cap-raises.json"), "utf8"))).toEqual({
      format: "memora-ab-cap-raises",
      version: 1,
      raises: [
        { at: "2026-11-25T22:00:00.000Z", from: 1_200_000, to: 1_500_000 },
        { at: "2026-11-25T22:00:00.000Z", from: 1_500_000, to: 2_400_000 }
      ]
    });
    expect(await readCapRaises(folderOf())).toHaveLength(2);
    // No temporary file and no lock are left beside them.
    expect(
      (await readdir(folderOf())).filter((name) => name.includes(".tmp-") || name.endsWith(".lock"))
    ).toEqual([]);
    const finished = await recordOf();
    expect(finished).not.toHaveProperty("capRaises");
    expect(armRecordSchema.parse(finished)).toMatchObject({
      pgid: 9100,
      cap: 1_200_000,
      exitCode: 0,
      summary: "golden-summary.json"
    });
    expect(finished.finishedAt).not.toBeNull();
  });

  it("leaves the runner's final record intact when a raise runs while it is written", async () => {
    let pending: Promise<{ ok?: unknown; error?: unknown }> | undefined;
    const result = await launchA1(async () => {
      // Not awaited: the runner files its final record while the raise reads, locks and writes.
      pending = raise(1_800_000).then(
        (ok) => ({ ok }),
        (error: unknown) => ({ error })
      );
    });
    const outcome = await pending!;
    expect(result.exitCode).toBe(armExitCodes.ok);
    const finished = await recordOf();
    expect(finished).not.toHaveProperty("capRaises");
    expect(armRecordSchema.parse(finished)).toMatchObject({
      pgid: 9100,
      bootTime: expect.anything(),
      leaderStart: "Wed Nov 25 21:00:00 2026",
      exitCode: 0,
      summary: "golden-summary.json",
      stoppedBy: expect.any(String)
    });
    expect(finished.finishedAt).not.toBeNull();
    // Whichever came first, the raise and its files agree: filed with the cap file, or refused with nothing written.
    if (outcome.ok) {
      expect(await readFile(join(folderOf(), "cap"), "utf8")).toBe("1800000\n");
      expect((await readCapRaises(folderOf())).map((entry) => entry.to)).toEqual([1_800_000]);
    } else {
      expect(String(outcome.error)).toMatch(/is finished: a raise does not resume/);
      expect(existsSync(join(folderOf(), "cap"))).toBe(false);
      expect(await readCapRaises(folderOf())).toEqual([]);
    }
  });

  it("refuses a second caller while the lock is held, and reports a stale lock without taking it over", async () => {
    await launchA1(async () => {
      const lock = join(folderOf(), "cap-raises.lock");
      await writeFile(lock, "999 held\n");
      const live = () => new Date();
      await expect(raise(1_500_000, { now: live })).rejects.toThrow(
        /another --raise-cap holds A1's cap-raises\.lock \(taken \d+ s ago\): nothing written; raise again once it ends/
      );
      const old = new Date(Date.now() - 120_000);
      await utimes(lock, old, old);
      await expect(raise(1_500_000, { now: live })).rejects.toThrow(
        /cap-raises\.lock has been held for 1[12]\d s \(more than 60 s\): its holder probably died\. Nothing written and the lock is not taken over/
      );
      // Neither refusal wrote anything, and the held lock is still there.
      expect(existsSync(lock)).toBe(true);
      expect(existsSync(join(folderOf(), "cap"))).toBe(false);
      expect(existsSync(join(folderOf(), "cap-raises.json"))).toBe(false);
      await rm(lock);
      await expect(raise(1_500_000, { now: live })).resolves.toMatchObject({ to: 1_500_000 });
      expect(existsSync(lock)).toBe(false);
    });
  });

  it("refuses a value not above the cap in force, and writes nothing", async () => {
    await launchA1(async () => {
      for (const tokens of [1_200_000, 900_000])
        await expect(raise(tokens)).rejects.toThrow(/is not above A1's cap in force 1200000/);
      expect(existsSync(join(folderOf(), "cap"))).toBe(false);
      await raise(2_000_000);
      await expect(raise(1_500_000)).rejects.toThrow(/cap in force 2000000/);
      // A larger value already in the file (written by hand) is the cap in force too.
      await writeFile(join(folderOf(), "cap"), "3000000");
      await expect(raise(2_500_000)).rejects.toThrow(/cap in force 3000000/);
      await expect(raise(Number.NaN)).rejects.toThrow("--tokens must be a positive integer");
    });
    expect((await readCapRaises(folderOf())).map((entry) => entry.to)).toEqual([2_000_000]);
  });

  it("warns, without refusing, when the new cap could pass the run's cumulative stop", async () => {
    await launchA1(async () => {
      const result = await raise(4_000_000);
      expect(result.warnings).toEqual([
        expect.stringMatching(
          /^WARNING: 0 live tokens spent before this arm plus its new cap 4000000 is 4000000, above the run's cumulative stop 3500000/
        )
      ]);
      expect(await readFile(join(folderOf(), "cap"), "utf8")).toBe("4000000\n");
    });
  });

  it("says a raise comes too late once app.log shows a token_limit stop", async () => {
    await launchA1(async () => {
      const log = join(folderOf(), "app.log");
      await writeFile(log, 'GOLDEN_RUN {"event":"token_limit_near","percent":90}\n', { flag: "a" });
      expect((await raise(1_500_000)).message).toMatch(/the app takes it at its next check/);
      await writeFile(log, 'GOLDEN_RUN {"event":"token_limit","limit":1500000}\n', { flag: "a" });
      const late = await raise(1_800_000);
      expect(late.message).toMatch(
        /but the raise comes too late: app\.log already shows a token_limit stop, which is final; a rerun after a token_limit starts at 2 × the registered cap \(2400000 live tokens\) and can itself be raised with --raise-cap/
      );
      expect(late.message).not.toMatch(/next check/);
    });
  });

  it("refuses an arm that is not filed, has finished, or was launched without a cap file", async () => {
    await writeRun();
    await expect(raise(2_000_000)).rejects.toThrow(/is not filed under ab-fixture/);
    await launchA1(async () => undefined);
    // A stop already taken is final: a raise resumes nothing, and the refusal names the rerun rule.
    await expect(raise(2_000_000)).rejects.toThrow(
      /is finished: a raise does not resume a stopped arm; a rerun after a token_limit starts at 2 × the registered cap \(2400000 live tokens\) and can itself be raised with --raise-cap/
    );
    expect(existsSync(join(folderOf(), "cap"))).toBe(false);
    // A record filed before TCAP names no cap file (and an old record with capRaises still parses).
    const old = await planArmUnchecked("A2", 1);
    await mkdir(folderOf("A2"), { recursive: true });
    await writeFile(
      join(folderOf("A2"), "arm.json"),
      JSON.stringify({
        ...old,
        startedAt: "2026-11-21T20:00:00.000Z",
        finishedAt: null,
        exitCode: null,
        summary: null,
        cassette: ".cache/f6/ab/ab-fixture/A2/cassette",
        capRaises: [{ at: "x", from: 1, to: 2 }]
      })
    );
    expect(armRecordSchema.parse(await recordOf("A2"))).not.toHaveProperty("capRaises");
    await expect(raise(2_000_000, { arm: "A2" })).rejects.toThrow(
      /launched without a cap file \(a build before TCAP\)/
    );
  });

  it("refuses every raise on a run whose build cannot read a cap file, and writes nothing", async () => {
    await launchA1(async () => {
      await expect(raise(2_000_000, { commitHasCapFile: async () => false })).rejects.toThrow(
        "this run's build cannot read a cap file; the registered doubling rule applies"
      );
      expect(existsSync(join(folderOf(), "cap"))).toBe(false);
      expect(existsSync(join(folderOf(), "cap-raises.json"))).toBe(false);
    });
  });

  it("names no cap file in the plan of a build without the cap-file module, and says so", async () => {
    await writeRun();
    await makeScratch("A1");
    const asked: string[] = [];
    const without = await planArm(
      requestFor("A1", {
        commitHasCapFile: async (_root, asks) => {
          asked.push(asks);
          return false;
        }
      })
    );
    expect(asked).toEqual([commit]);
    expect(without.env).not.toHaveProperty("MEMORA_GOLDEN_MAX_TOKENS_FILE");
    expect(without.childEnv).not.toHaveProperty("MEMORA_GOLDEN_MAX_TOKENS_FILE");
    expect(without.record.childEnvironment).not.toContain("MEMORA_GOLDEN_MAX_TOKENS_FILE");
    expect(without.env.MEMORA_GOLDEN_MAX_TOKENS).toBe("1200000");
    expect(without.checks.join("\n")).toMatch(
      /does not hold apps\/desktop\/src\/main\/services\/golden-token-cap\.ts: no cap file is named \(MEMORA_GOLDEN_MAX_TOKENS_FILE omitted\), the cap cannot be raised while the arm runs and the registered doubling rule applies/
    );
    const withFile = await planArm(requestFor("A1"));
    expect(withFile.env.MEMORA_GOLDEN_MAX_TOKENS_FILE).toBe(".cache/f6/ab/ab-fixture/A1/cap");
    expect(withFile.checks.join("\n")).toMatch(
      /the arm's cap file is named and --raise-cap can raise/
    );
  });

  it("cannot lift the paid-route stop: exit 6 and nothing written", async () => {
    await launchA1(async () => {
      await writeFile(join(abFolder(root, run), "paid-route.json"), "{}");
      const error = await raise(2_000_000).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(ArmRunnerError);
      expect((error as ArmRunnerError).exitCode).toBe(armExitCodes.paidRoute);
      expect(existsSync(join(folderOf(), "cap"))).toBe(false);
    });
  });

  it("reads the cap in force from the record, cap-raises.json and a larger file", async () => {
    const record = armRecordSchema.parse({
      ...(await planArmUnchecked("A1", 1)),
      env: { MEMORA_GOLDEN_MAX_TOKENS_FILE: ".cache/f6/ab/ab-fixture/A1/cap" },
      cassette: "c",
      startedAt: "",
      finishedAt: null,
      exitCode: null,
      summary: null
    });
    await mkdir(folderOf(), { recursive: true });
    expect(await armCapInForce(root, folderOf(), record)).toBe(1_200_000);
    await writeFile(
      join(folderOf(), "cap-raises.json"),
      JSON.stringify({
        format: "memora-ab-cap-raises",
        version: 1,
        raises: [{ at: "x", from: 1_200_000, to: 1_800_000 }]
      })
    );
    expect(await armCapInForce(root, folderOf(), record)).toBe(1_800_000);
    await writeFile(join(folderOf(), "cap"), "not a number");
    expect(await armCapInForce(root, folderOf(), record)).toBe(1_800_000);
    await writeFile(join(folderOf(), "cap"), " 2500000\n");
    expect(await armCapInForce(root, folderOf(), record)).toBe(2_500_000);
    // A raises file that does not parse is refused, never read as no raise.
    await writeFile(join(folderOf(), "cap-raises.json"), "{}");
    await expect(armCapInForce(root, folderOf(), record)).rejects.toThrow(
      /A1\/cap-raises\.json is not a cap raises file/
    );
  });
});
