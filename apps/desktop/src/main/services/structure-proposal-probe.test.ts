import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { structureProposalWireSchema } from "./structure-proposal-contract.js";
import {
  maxConsecutiveCallFailures,
  readStructureProbePlan,
  runStructureProposalProbe,
  type StructureProbePlan
} from "./structure-proposal-probe.js";

const instructions = "Choose the divisions of one document from the evidence sheet.";
const sheet =
  'Document: book.\n\nNavigation:\n1 navigation L1 @0 "One"\n2 navigation L1 @90 "Two"\n';
const answer = {
  divisions: [{ line: 1, level: 1, kind: "chapter", unit: true }],
  confidence: "high",
  note: "One chapter."
};

let root: string;
let proposals: string;
let answers: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "memora-structure-probe-"));
  proposals = join(root, ".cache", "lab", "out");
  answers = join(root, ".cache", "lab", "answers");
  await mkdir(proposals, { recursive: true });
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function promptFile(id: string, weak = true, extra: Record<string, unknown> = {}) {
  await mkdir(join(proposals, id), { recursive: true });
  await writeFile(
    join(proposals, id, "proposal-prompt.json"),
    JSON.stringify({
      id,
      instructions,
      sheet,
      schema: structureProposalWireSchema,
      meta: { kind: "book", format: "epub" },
      evidenceLines: 2,
      sheetCharacters: sheet.length,
      trigger: { weak, reasons: weak ? ["few units"] : [] },
      laterField: "ignored",
      ...extra
    })
  );
}

const plan = (extra: Partial<StructureProbePlan> = {}): StructureProbePlan => ({
  proposals,
  answers,
  only: null,
  weakOnly: false,
  force: false,
  workloadClass: "write-fast",
  ...extra
});

const execution = (output: unknown) => ({
  output,
  taskType: "structured-output",
  providerId: "openai-codex",
  modelId: "gpt-test",
  runtime: "remote",
  durationMs: 10,
  inputTokens: 1_000,
  outputTokens: 50,
  tokenUsage: { reasoningTokens: 20 },
  attempts: 1,
  schemaMode: "strict",
  profileId: "p",
  aiTaskRunId: "run",
  outputLanguage: "en"
});

function fakeAi(output: unknown = JSON.stringify(answer)) {
  return {
    runDefaultTask: vi.fn<(...args: unknown[]) => Promise<never>>(
      async () => execution(output) as never
    )
  };
}

async function json(path: string) {
  return JSON.parse(await readFile(path, "utf8")) as Record<string, unknown>;
}

describe("MEMORA_GOLDEN_STRUCTURE_*", () => {
  const workspace = "/repo";
  it("is off unless the proposals folder is set, and refuses its options alone", () => {
    expect(readStructureProbePlan({}, workspace)).toBeNull();
    expect(() =>
      readStructureProbePlan({ MEMORA_GOLDEN_STRUCTURE_ANSWERS: "/repo/.cache/a" }, workspace)
    ).toThrow("only applies with MEMORA_GOLDEN_STRUCTURE_PROPOSALS");
  });

  it("reads both folders, the selection and the class", () => {
    expect(
      readStructureProbePlan(
        {
          MEMORA_GOLDEN_STRUCTURE_PROPOSALS: "/repo/.cache/lab/out",
          MEMORA_GOLDEN_STRUCTURE_ANSWERS: "/repo/.cache/lab/answers/",
          MEMORA_GOLDEN_STRUCTURE_ONLY: "b-two, a-one,b-two",
          MEMORA_GOLDEN_STRUCTURE_WEAK_ONLY: "1",
          MEMORA_GOLDEN_STRUCTURE_FORCE: "1",
          MEMORA_GOLDEN_STRUCTURE_CLASS: "write-quality"
        },
        workspace
      )
    ).toEqual({
      proposals: "/repo/.cache/lab/out",
      answers: "/repo/.cache/lab/answers",
      only: ["b-two", "a-one"],
      weakOnly: true,
      force: true,
      workloadClass: "write-quality"
    });
  });

  it.each([
    [{ MEMORA_GOLDEN_STRUCTURE_ANSWERS: undefined }, "MEMORA_GOLDEN_STRUCTURE_ANSWERS is required"],
    [{ MEMORA_GOLDEN_STRUCTURE_PROPOSALS: ".cache/lab/out" }, "must be an absolute path"],
    [{ MEMORA_GOLDEN_STRUCTURE_ANSWERS: "/repo/answers" }, "must be a folder inside /repo/.cache"],
    [{ MEMORA_GOLDEN_STRUCTURE_ANSWERS: "/repo/.cache" }, "must be a folder inside /repo/.cache"],
    [{ MEMORA_GOLDEN_STRUCTURE_ANSWERS: "/repo/.cache/../samples" }, "must be a folder inside"],
    [{ MEMORA_GOLDEN_STRUCTURE_PROPOSALS: "/tmp/out" }, "must be a folder inside"],
    [
      { MEMORA_GOLDEN_STRUCTURE_ANSWERS: "/repo/.cache/lab/out" },
      "must not be the proposals folder"
    ],
    [{ MEMORA_GOLDEN_STRUCTURE_ONLY: "../x" }, "invalid document id"],
    [{ MEMORA_GOLDEN_STRUCTURE_WEAK_ONLY: "yes" }, "must be 1 (or unset)"],
    [{ MEMORA_GOLDEN_STRUCTURE_CLASS: "answer" }, "must be write-fast or write-quality"]
  ])("refuses %o", (change, message) => {
    expect(() =>
      readStructureProbePlan(
        {
          MEMORA_GOLDEN_STRUCTURE_PROPOSALS: "/repo/.cache/lab/out",
          MEMORA_GOLDEN_STRUCTURE_ANSWERS: "/repo/.cache/lab/answers",
          ...change
        },
        workspace
      )
    ).toThrow(message);
  });
});

describe("runStructureProposalProbe", () => {
  it("answers every prompt file in id order, writing the answer, the meta and the report", async () => {
    await promptFile("b-two");
    await promptFile("a-one", false);
    const ai = fakeAi();
    const events: Array<[string, Record<string, unknown> | undefined]> = [];
    const report = await runStructureProposalProbe(plan(), {
      ai,
      workspaceRoot: root,
      log: (event, data) => events.push([event, data])
    });
    expect(report.status).toBe("completed");
    expect(report.counts).toMatchObject({ found: 2, selected: 2, called: 2, ok: 2, failed: 0 });
    expect(report.documents.map((document) => document.id)).toEqual(["a-one", "b-two"]);
    expect(await json(join(answers, "a-one.json"))).toEqual(answer);
    expect(await json(join(answers, "b-two.meta.json"))).toMatchObject({
      id: "b-two",
      model: "openai-codex/gpt-test",
      route: "class:write-fast",
      ok: true,
      inputTokens: 1_000,
      outputTokens: 50,
      reasoningTokens: 20,
      cost: null,
      attempts: 1,
      schemaEnforced: true,
      weak: true,
      sheetSha256: expect.stringMatching(/^[0-9a-f]{64}$/u)
    });
    expect(report.tokens).toMatchObject({
      input: 2_000,
      output: 100,
      reasoning: 40,
      perDocument: { input: { min: 1_000, median: 1_000, max: 1_000 } }
    });
    expect((await json(join(answers, "run-report.json"))).status).toBe("completed");
    // The logs carry ids and counts, never the instructions, the sheet or the answer's note.
    const logged = JSON.stringify(events);
    for (const text of [instructions, '"One"', "One chapter."]) expect(logged).not.toContain(text);
    expect(ai.runDefaultTask.mock.calls[0]![2]).toMatchObject({
      operation: "structure_proposal",
      workloadClass: "write-fast",
      priority: "P2",
      budgetClass: "user",
      origin: "golden"
    });
  });

  it("skips a document that has an answer, unless forced, and asks a failed one again", async () => {
    await promptFile("a-one");
    await promptFile("b-two");
    await runStructureProposalProbe(plan({ only: ["a-one"] }), {
      ai: fakeAi(),
      workspaceRoot: root
    });
    await runStructureProposalProbe(plan({ only: ["b-two"] }), {
      ai: fakeAi("not json"),
      workspaceRoot: root
    });
    expect(await json(join(answers, "b-two.meta.json"))).toMatchObject({
      ok: false,
      error: "malformed_json"
    });
    const ai = fakeAi();
    const resumed = await runStructureProposalProbe(plan(), { ai, workspaceRoot: root });
    expect(ai.runDefaultTask).toHaveBeenCalledTimes(1);
    expect(resumed.counts).toMatchObject({ skipped: 1, called: 1, ok: 2 });
    expect(resumed.documents.find((document) => document.id === "a-one")?.skipped).toBe(true);
    const forced = fakeAi("not json");
    const again = await runStructureProposalProbe(plan({ force: true, only: ["a-one"] }), {
      ai: forced,
      workspaceRoot: root
    });
    expect(forced.runDefaultTask).toHaveBeenCalledTimes(1);
    expect(again.status).toBe("completed_with_failures");
    // A forced call that failed leaves no stale answer behind.
    await expect(readFile(join(answers, "a-one.json"), "utf8")).rejects.toThrow();
  });

  it("runs only the ids asked for, and only weak documents when asked", async () => {
    await promptFile("a-one", false);
    await promptFile("b-two", true);
    await promptFile("c-three", true);
    const only = fakeAi();
    const picked = await runStructureProposalProbe(plan({ only: ["c-three", "zz-missing"] }), {
      ai: only,
      workspaceRoot: root
    });
    expect(picked.counts).toMatchObject({ found: 3, missing: 1, selected: 1, called: 1 });
    expect(picked.documents.map((document) => document.id)).toEqual(["c-three"]);
    await rm(answers, { recursive: true });
    const weak = await runStructureProposalProbe(plan({ weakOnly: true }), {
      ai: fakeAi(),
      workspaceRoot: root
    });
    expect(weak.documents.map((document) => document.id)).toEqual(["b-two", "c-three"]);
  });

  it("never calls for an invalid prompt file and names it in the report", async () => {
    await promptFile("a-one");
    await promptFile("b-two", true, { id: "other" });
    await mkdir(join(proposals, "c-three"));
    await writeFile(join(proposals, "c-three", "proposal-prompt.json"), "{ not json");
    const ai = fakeAi();
    const report = await runStructureProposalProbe(plan(), { ai, workspaceRoot: root });
    expect(ai.runDefaultTask).toHaveBeenCalledTimes(1);
    expect(report.counts).toMatchObject({ found: 3, invalid: 2, called: 1 });
    expect(report.invalidFiles).toEqual(["b-two", "c-three"]);
  });

  it("refuses a folder that resolves outside the checkout's .cache, before any call", async () => {
    await promptFile("a-one");
    const outside = await mkdtemp(join(tmpdir(), "memora-structure-outside-"));
    try {
      await symlink(outside, join(root, ".cache", "lab", "escape"));
      const ai = fakeAi();
      const report = await runStructureProposalProbe(
        plan({ answers: join(root, ".cache", "lab", "escape") }),
        { ai, workspaceRoot: root }
      );
      expect(report.status).toBe("failed");
      expect(report.error).toContain("resolves outside");
      expect(ai.runDefaultTask).not.toHaveBeenCalled();
      expect(await readdir(outside)).toEqual([]);
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  it("stops at the cap: a refused call writes nothing, and a reached cap ends the run", async () => {
    await promptFile("a-one");
    await promptFile("b-two");
    await promptFile("c-three");
    const stats = {
      mode: "record" as const,
      liveTokens: 0,
      maxLiveTokens: 2_000,
      tokenLimitRefusals: 0
    };
    const ai = {
      runDefaultTask: vi.fn(async () => {
        if (stats.liveTokens >= stats.maxLiveTokens) {
          stats.tokenLimitRefusals += 1;
          throw new Error("AI cassette live token cap reached");
        }
        stats.liveTokens += 1_050;
        return execution(JSON.stringify(answer)) as never;
      })
    };
    const report = await runStructureProposalProbe(plan(), {
      ai,
      workspaceRoot: root,
      cassette: { stats: () => ({ ...stats }) }
    });
    // Two calls fit under 2,000 live tokens only once the second has spent them: then it stops.
    expect(report.status).toBe("token_limit");
    expect(report.counts.called).toBe(2);
    expect(ai.runDefaultTask).toHaveBeenCalledTimes(2);
    await expect(readFile(join(answers, "c-three.meta.json"), "utf8")).rejects.toThrow();

    // A call the cassette refuses (the cap file lowered meanwhile) leaves no file for it.
    await rm(answers, { recursive: true });
    stats.liveTokens = 5_000;
    stats.maxLiveTokens = 10_000;
    const refusing = {
      runDefaultTask: vi.fn(async () => {
        stats.tokenLimitRefusals += 1;
        throw new Error("AI cassette live token cap reached");
      })
    };
    const refused = await runStructureProposalProbe(plan(), {
      ai: refusing,
      workspaceRoot: root,
      cassette: { stats: () => ({ ...stats }) }
    });
    expect(refused.status).toBe("token_limit");
    expect(refused.counts.called).toBe(0);
    expect((await readdir(answers)).sort()).toEqual(["run-report.json"]);
  });

  it("stops after consecutive call failures, and at once without a route", async () => {
    for (let index = 0; index < maxConsecutiveCallFailures + 2; index += 1)
      await promptFile(`doc-${index}`);
    const failing = {
      runDefaultTask: vi.fn(async () => Promise.reject(new Error("503")))
    };
    const report = await runStructureProposalProbe(plan(), { ai: failing, workspaceRoot: root });
    expect(report.status).toBe("completed_with_failures");
    expect(failing.runDefaultTask).toHaveBeenCalledTimes(maxConsecutiveCallFailures);
    expect(report.counts.byReason).toEqual({ call_failed: maxConsecutiveCallFailures });
    await rm(answers, { recursive: true });
    const routeless = { runDefaultTask: vi.fn(async () => null) };
    const none = await runStructureProposalProbe(plan(), { ai: routeless, workspaceRoot: root });
    expect(none.status).toBe("failed");
    expect(routeless.runDefaultTask).toHaveBeenCalledTimes(1);
  });

  it("is cancelled with the caller's signal", async () => {
    await promptFile("a-one");
    await promptFile("b-two");
    const controller = new AbortController();
    const ai = {
      runDefaultTask: vi.fn(async () => {
        controller.abort();
        throw new DOMException("aborted", "AbortError");
      })
    };
    const report = await runStructureProposalProbe(plan(), {
      ai,
      workspaceRoot: root,
      signal: controller.signal
    });
    expect(report.status).toBe("cancelled");
    expect(ai.runDefaultTask).toHaveBeenCalledTimes(1);
    expect(report.counts.called).toBe(0);
  });
});
