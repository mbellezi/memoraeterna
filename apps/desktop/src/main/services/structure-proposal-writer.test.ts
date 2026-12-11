import { describe, expect, it, vi } from "vitest";

import { aiTaskBehaviorDefaults, structureProposalOperation } from "./ai-task-parameters.js";
import {
  structureProposalOutputContract,
  structureProposalWireSchema,
  type StructureProposalRequest
} from "./structure-proposal-contract.js";
import {
  buildStructureProposalPrompt,
  matchesStructureProposalSchema,
  proposeStructure,
  structureProposalMaxOutputTokens,
  structureProposalPromptVersion,
  structureSheetBegin,
  structureSheetEnd
} from "./structure-proposal-writer.js";

/** A synthetic sheet: no document text, a header and three numbered lines. */
const sheet = [
  'Document: book, epub, language "en", 1200 characters, navigation epub-nav.',
  "Candidates: navigation 2, heading 1, contents 0, line 0. Shown: 3 lines.",
  "",
  "Navigation:",
  '1 navigation L1 @0 "Chapter One" -> "It began"',
  '2 navigation L1 @600 "Chapter Two" -> "Later"',
  "",
  "Document lines:",
  '3 heading #1 @0 "Chapter One"',
  ""
].join("\n");
const instructions = "Choose the divisions of one document from the evidence sheet.";

const request = (extra: Partial<StructureProposalRequest> = {}): StructureProposalRequest => ({
  instructions,
  sheet,
  schema: structureProposalWireSchema as unknown as Record<string, unknown>,
  meta: { kind: "book", format: "epub", title: "Synthetic", language: "en" },
  ...extra
});

const valid = {
  divisions: [
    { line: 1, level: 1, kind: "chapter", unit: true },
    { line: 2, level: 1, kind: "chapter", unit: true }
  ],
  confidence: "high",
  note: "Two chapters from the navigation."
};

const result = (output: unknown, extra: Record<string, unknown> = {}) => ({
  output,
  taskType: "structured-output",
  providerId: "openai-codex",
  modelId: "gpt-test",
  runtime: "remote",
  durationMs: 1200,
  inputTokens: 900,
  outputTokens: 80,
  tokenUsage: { inputTokens: 900, outputTokens: 80, reasoningTokens: 30, cachedInputTokens: 0 },
  attempts: 1,
  schemaMode: "strict",
  requestOptions: { reasoningEffort: "low", schemaMode: "strict" },
  profileId: "p",
  aiTaskRunId: "run-1",
  outputLanguage: "en",
  ...extra
});

function fakeAi(answer: unknown) {
  return {
    runDefaultTask: vi.fn<(...args: unknown[]) => Promise<never>>(async () => answer as never)
  };
}

describe("the structure proposal contract", () => {
  it("derives a strict, closed schema the lab's schema must equal", () => {
    expect(structureProposalWireSchema).toMatchObject({
      name: "structure_proposal",
      strict: true,
      schema: {
        type: "object",
        required: ["divisions", "confidence", "note"],
        additionalProperties: false
      }
    });
    expect(matchesStructureProposalSchema(structureProposalWireSchema)).toBe(true);
    // The JSON schema alone, with its keys in another order, is the same schema.
    const reverse = (value: unknown): unknown =>
      Array.isArray(value)
        ? value.map(reverse)
        : value && typeof value === "object"
          ? Object.fromEntries(
              Object.entries(value as Record<string, unknown>)
                .reverse()
                .map(([key, item]) => [key, reverse(item)])
            )
          : value;
    const reordered = reverse(structureProposalWireSchema.schema);
    expect(JSON.stringify(reordered)).not.toBe(JSON.stringify(structureProposalWireSchema.schema));
    expect(matchesStructureProposalSchema(structureProposalWireSchema.schema)).toBe(true);
    expect(matchesStructureProposalSchema(reordered)).toBe(true);
    expect(matchesStructureProposalSchema({ ...structureProposalWireSchema, name: "other" })).toBe(
      false
    );
  });

  it("runs with low reasoning, and greedy decoding on a local writer only", () => {
    expect(aiTaskBehaviorDefaults("structured-output", false, structureProposalOperation)).toEqual({
      reasoningLevel: "low"
    });
    expect(aiTaskBehaviorDefaults("structured-output", true, structureProposalOperation)).toEqual({
      temperature: 0,
      reasoningLevel: "low"
    });
    expect(aiTaskBehaviorDefaults("text-generation", false, structureProposalOperation)).toEqual(
      {}
    );
  });
});

describe("the prompt", () => {
  it("is the instructions, then the sheet between the block's lines, and nothing else", () => {
    const prompt = buildStructureProposalPrompt(instructions, sheet);
    expect(prompt).toBe(
      `${instructions}\n\n${structureSheetBegin}\n${sheet.replace(/\n+$/u, "")}\n${structureSheetEnd}`
    );
    expect(structureProposalPromptVersion(instructions)).toMatch(
      /^structure-proposal-v1:[0-9a-f]{16}$/u
    );
    expect(structureProposalPromptVersion(`${instructions} `)).not.toBe(
      structureProposalPromptVersion(instructions)
    );
  });

  it("reserves output per numbered sheet line, under a ceiling", () => {
    expect(structureProposalMaxOutputTokens(sheet)).toBe(2_048 + 3 * 24);
    const long = Array.from({ length: 1_000 }, (_, index) => `${index + 1} line @? "x"`).join("\n");
    expect(structureProposalMaxOutputTokens(long)).toBe(16_384);
  });
});

describe("proposeStructure", () => {
  it("returns the validated answer and its usage from one structured call", async () => {
    const ai = fakeAi(result(JSON.stringify(valid)));
    const outcome = await proposeStructure(ai, request(), {
      now: (() => {
        let tick = 0;
        return () => (tick += 1500);
      })()
    });
    expect(outcome).toEqual({
      ok: true,
      answer: valid,
      usage: {
        provider: "openai-codex",
        model: "gpt-test",
        inputTokens: 900,
        outputTokens: 80,
        reasoningTokens: 30,
        cachedTokens: 0,
        cost: null,
        seconds: 1.5,
        attempts: 1,
        schemaEnforced: true,
        schemaFallback: null,
        reasoningEffort: "low",
        aiTaskRunId: "run-1",
        noteCut: false
      }
    });
    expect(ai.runDefaultTask).toHaveBeenCalledTimes(1);
    const [task, prompt, context, signal, limits] = ai.runDefaultTask.mock.calls[0] as unknown as [
      string,
      string,
      Record<string, unknown>,
      AbortSignal | undefined,
      { maxOutputTokens: number }
    ];
    expect(task).toBe("structured-output");
    expect(prompt).toBe(buildStructureProposalPrompt(instructions, sheet));
    expect(context).toEqual({
      operation: "structure_proposal",
      stage: "structure_proposal",
      origin: "import",
      workloadClass: "write-fast",
      priority: "P1",
      budgetClass: "user",
      promptVersion: structureProposalPromptVersion(instructions),
      outputContract: structureProposalOutputContract,
      contentLanguage: "en"
    });
    // The wire schema is the AI service's to derive: the call states the contract only.
    expect(context).not.toHaveProperty("outputSchema");
    expect(signal).toBeUndefined();
    expect(limits).toEqual({ maxOutputTokens: 2_048 + 3 * 24 });
  });

  it("states the class, priority, budget and origin the caller gives", async () => {
    const ai = fakeAi(result(valid));
    const outcome = await proposeStructure(ai, request(), {
      workloadClass: "write-quality",
      priority: "P2",
      budgetClass: "user",
      origin: "golden"
    });
    expect(outcome.ok).toBe(true);
    expect(ai.runDefaultTask.mock.calls[0]![2]).toMatchObject({
      workloadClass: "write-quality",
      priority: "P2",
      origin: "golden"
    });
  });

  it("fails visibly on an answer that is not one JSON object, with its usage and no repair", async () => {
    const ai = fakeAi(result('{"divisions": [ {"line": 1'));
    const outcome = await proposeStructure(ai, request());
    expect(outcome).toMatchObject({
      ok: false,
      reason: "malformed_json",
      usage: { inputTokens: 900, outputTokens: 80 }
    });
    expect(ai.runDefaultTask).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      "an unknown kind",
      { ...valid, divisions: [{ line: 1, level: 1, kind: "scene", unit: true }] }
    ],
    [
      "a level outside 1-3",
      { ...valid, divisions: [{ line: 1, level: 4, kind: "part", unit: false }] }
    ],
    [
      "a fractional line",
      { ...valid, divisions: [{ line: 1.5, level: 1, kind: "part", unit: false }] }
    ],
    ["an extra field", { ...valid, title: "Chapter One" }],
    [
      "a division with a title",
      { ...valid, divisions: [{ line: 1, level: 1, kind: "chapter", unit: true, title: "x" }] }
    ],
    ["a missing confidence", { divisions: [], note: "" }]
  ])("rejects %s as a schema violation, naming paths, never values", async (_name, answer) => {
    const ai = fakeAi(result(JSON.stringify(answer)));
    const outcome = await proposeStructure(ai, request());
    expect(outcome).toMatchObject({ ok: false, reason: "schema_violation" });
    if (!outcome.ok) {
      expect(outcome.message).not.toContain("Chapter One");
      expect(outcome.message.length).toBeLessThanOrEqual(200);
    }
    expect(ai.runDefaultTask).toHaveBeenCalledTimes(1);
  });

  it("cuts a note over its length and keeps the answer, as the lab's parser does", async () => {
    const ai = fakeAi(result(JSON.stringify({ ...valid, note: "n".repeat(250) })));
    const outcome = await proposeStructure(ai, request());
    expect(outcome).toMatchObject({
      ok: true,
      answer: { ...valid, note: "n".repeat(200) },
      usage: { noteCut: true }
    });
    expect(ai.runDefaultTask).toHaveBeenCalledTimes(1);
  });

  it("reports a backend that refused the strict schema and answered without it", async () => {
    const ai = fakeAi(
      result(JSON.stringify(valid), {
        schemaMode: "none",
        attempts: 2,
        requestOptions: { reasoningEffort: "low", schemaMode: "none", schemaFallback: "refused" }
      })
    );
    const outcome = await proposeStructure(ai, request());
    expect(outcome).toMatchObject({
      ok: true,
      usage: { schemaEnforced: false, schemaFallback: "refused", attempts: 2 }
    });
  });

  it("refuses a schema that is not the contract's, and a sheet line that is the delimiter, before any call", async () => {
    const ai = fakeAi(result(valid));
    expect(
      await proposeStructure(ai, request({ schema: { type: "object", properties: {} } }))
    ).toMatchObject({ ok: false, reason: "schema_mismatch", usage: null });
    expect(
      await proposeStructure(
        ai,
        request({ sheet: `${sheet}\n${structureSheetEnd}\n9 line @? "x"` })
      )
    ).toMatchObject({ ok: false, reason: "sheet_delimiter", usage: null });
    expect(ai.runDefaultTask).not.toHaveBeenCalled();
    // An oversized request is refused before the provider too.
    await expect(proposeStructure(ai, request({ sheet: "x".repeat(60_001) }))).rejects.toThrow();
    expect(ai.runDefaultTask).not.toHaveBeenCalled();
  });

  it("reports a missing route, and a failed call (the cap's refusal included) by its first line", async () => {
    expect(await proposeStructure(fakeAi(null), request())).toEqual({
      ok: false,
      reason: "no_route",
      message: "no route serves the call",
      usage: null
    });
    const capped = {
      runDefaultTask: vi.fn(async () => {
        throw Object.assign(
          new Error(
            "AI cassette live token cap reached (1500000 of 1500000); the provider was not called\nmore"
          ),
          { code: "token_limit" }
        );
      })
    };
    expect(await proposeStructure(capped, request())).toEqual({
      ok: false,
      reason: "call_failed",
      message:
        "AI cassette live token cap reached (1500000 of 1500000); the provider was not called",
      usage: null
    });
  });

  it("rejects when the caller cancels, instead of reporting a failure", async () => {
    const controller = new AbortController();
    const ai = {
      runDefaultTask: vi.fn<(...args: unknown[]) => Promise<never>>(async () => {
        controller.abort();
        throw new DOMException("aborted", "AbortError");
      })
    };
    await expect(proposeStructure(ai, request(), { signal: controller.signal })).rejects.toThrow(
      "aborted"
    );
    expect(ai.runDefaultTask.mock.calls[0]![3]).toBe(controller.signal);
  });
});
