import { AiProviderError } from "@app/ai";
import { grammarSchemaForContract, outputSchemaForContract } from "@app/domain";
import { describe, expect, it, vi } from "vitest";

import {
  buildKnowledgeGraphWindowPrompt,
  generateKnowledgeGraphFromAtomicNotes,
  generateSummaryFromChunks,
  knowledgeGraphWindowOutputContract,
  knowledgeGraphWindowPromptVersion,
  parseKnowledgeGraphWindowOutput,
  summaryPrompt,
  type KnowledgeAiExecution,
  type KnowledgeCallContext,
  type KnowledgeGraphAtomicNoteInput,
  type KnowledgeGraphWindowOptions
} from "./knowledge-processing.js";

// The windowed extraction (F6 D15, L2b) and the one-call summaries (L1), on the functions the
// stages call; the service's own selection is proven by `knowledge-requests-windowed.test.ts`.

const source = { title: "Fonte", language: "pt-BR" };
const window = { maxInputCharacters: 10_500, maxEntities: 36, maxRelations: 36 };
const windowLimits = { maxEntities: window.maxEntities, maxRelations: window.maxRelations };

/** A source passage whose graph text (title, idea and body, as the batches count it) has `length` characters. */
const passage = (index: number, length = 3_500): KnowledgeGraphAtomicNoteInput => {
  const marker = `Marcador ${index}. `;
  return {
    id: `passage-${index}`,
    title: "T",
    ideaStatement: "",
    bodyMarkdown: (marker + "texto ".repeat(length)).slice(0, length - 3),
    evidenceChunkIds: [`chunk-${index}`]
  };
};

const execution = (output: unknown, runId: string): KnowledgeAiExecution => ({
  output,
  providerId: "codex",
  modelId: "remote-writer",
  runtime: "remote",
  profileId: "profile-1",
  aiTaskRunId: runId
});

const entity = (key: string, aliases: string[], extra: Record<string, unknown> = {}) => ({
  key,
  type: "Concept",
  identityDescription: "A concept defined in the supplied evidence.",
  canonicalName: `Name ${key}`,
  aliases: [],
  description: null,
  confidence: 0.9,
  evidenceChunkIds: aliases,
  ...extra
});
const relation = (subject: string, object: string, aliases: string[]) => ({
  subjectEntityKey: subject,
  predicate: "relates_to",
  displayLabel: "Relates to",
  definition: "The subject relates to the object.",
  objectEntityKey: object,
  confidence: 0.8,
  evidenceChunkIds: aliases
});

/** The aliases a window prompt or its repair names. */
const promptAliases = (prompt: string): string[] => {
  const match = /evidence aliases (\[[^\]]*\])/u.exec(prompt);
  return match ? (JSON.parse(match[1]!) as string[]) : [];
};

interface RecordedCall {
  prompt: string;
  context: KnowledgeCallContext;
}

/**
 * A fake remote writer: `answer` decides each call's output from its prompt and context; every call
 * is recorded in order.
 */
const remote = (answer: (call: RecordedCall, index: number) => unknown) => {
  const calls: RecordedCall[] = [];
  const run = vi.fn(async (prompt: string, context: KnowledgeCallContext) => {
    const call = { prompt, context };
    calls.push(call);
    return execution(answer(call, calls.length - 1), `run-${calls.length}`);
  });
  return { run, calls };
};

/** One entity per alias the prompt names: every passage accounted for. */
const coverAll = ({ prompt }: RecordedCall) => ({
  entities: promptAliases(prompt).map((alias) => entity(`e_${alias}`, [alias])),
  relations: [],
  empty: []
});

const extractWindows = (
  passages: KnowledgeGraphAtomicNoteInput[],
  run: Parameters<typeof generateKnowledgeGraphFromAtomicNotes>[2],
  windowOptions: KnowledgeGraphWindowOptions = { coverageRepairRounds: 1 },
  extra: Partial<Parameters<typeof generateKnowledgeGraphFromAtomicNotes>[4]> = {}
) =>
  generateKnowledgeGraphFromAtomicNotes(source, passages, run, window.maxInputCharacters, {
    inputKind: "source_chunks",
    batchLimits: windowLimits,
    checkpointNamespace: "source",
    contentLanguage: "pt-BR",
    window: windowOptions,
    ...extra
  });

describe("window grouping (F6 D15)", () => {
  it("fills a window up to 10,500 characters at passage boundaries and closes with the last window", async () => {
    const passages = Array.from({ length: 10 }, (_, index) => passage(index + 1));
    const { run, calls } = remote(coverAll);
    const result = await extractWindows(passages, run);
    expect(calls.map((call) => call.context.chunkIds)).toEqual([
      ["chunk-1", "chunk-2", "chunk-3"],
      ["chunk-4", "chunk-5", "chunk-6"],
      ["chunk-7", "chunk-8", "chunk-9"],
      ["chunk-10"]
    ]);
    expect(calls.map((call) => promptAliases(call.prompt))).toEqual([
      ["c1", "c2", "c3"],
      ["c1", "c2", "c3"],
      ["c1", "c2", "c3"],
      ["c1"]
    ]);
    // Every window is asked once under the window prompt, with the operation of the passage batches.
    for (const call of calls) {
      expect(call.context).toMatchObject({
        operation: "graph_source_chunks",
        promptVersion: knowledgeGraphWindowPromptVersion,
        outputContract: knowledgeGraphWindowOutputContract,
        attempt: 0
      });
      expect(call.prompt).toContain("at most 36 entities and 36 relations");
    }
    expect(result?.batches).toHaveLength(4);
    expect(result?.batches.flatMap((batch) => batch.entities)).toHaveLength(10);
  });

  it("closes a window before a passage that would pass the limit by one character", async () => {
    const passages = [passage(1, 3_501), passage(2, 3_501), passage(3, 3_501)];
    const { run, calls } = remote(coverAll);
    await extractWindows(passages, run);
    expect(calls.map((call) => call.context.chunkIds)).toEqual([
      ["chunk-1", "chunk-2"],
      ["chunk-3"]
    ]);
  });

  it("gives a passage larger than the window a window of its own, never cutting it", async () => {
    const large = passage(2, 12_000);
    const passages = [passage(1), large, passage(3), passage(4)];
    const { run, calls } = remote(coverAll);
    await extractWindows(passages, run);
    expect(calls.map((call) => call.context.chunkIds)).toEqual([
      ["chunk-1"],
      ["chunk-2"],
      ["chunk-3", "chunk-4"]
    ]);
    expect(calls[1]!.prompt).toContain(large.bodyMarkdown);
  });

  it("keeps the passage batches for notes and for a pinned run, even with a window asked", async () => {
    const passages = [passage(1), passage(2)];
    for (const extra of [{ inputKind: "atomic_notes" as const }, { pinned: true }]) {
      const { run, calls } = remote(() => ({
        entities: [entity("e1", ["c1"], { description: "A concept." })],
        relations: []
      }));
      await extractWindows(passages, run, { coverageRepairRounds: 1 }, extra);
      expect(calls.every((call) => call.context.promptVersion === "knowledge-graph-v8")).toBe(true);
      expect(calls.some((call) => call.prompt.includes("Account for every passage"))).toBe(false);
    }
  });
});

describe("the coverage contract (F6 D15)", () => {
  const four = () => [passage(1), passage(2), passage(3, 1_500), passage(4, 1_500)];

  it("asks nothing more when every passage is in an entity's evidence or in empty", async () => {
    const coverage = vi.fn();
    const { run, calls } = remote(() => ({
      entities: [entity("e1", ["c1", "c2"]), entity("e2", ["c3"])],
      relations: [relation("e1", "e2", ["c1"])],
      empty: ["c4"]
    }));
    const result = await extractWindows(four(), run, {
      coverageRepairRounds: 1,
      onCoverage: coverage
    });
    expect(calls).toHaveLength(1);
    expect(coverage).toHaveBeenCalledWith({
      batchIndex: 0,
      passages: 4,
      repairs: 0,
      failedRepairs: 0,
      unaccounted: 0,
      unaccountedChunkIds: [],
      droppedAtBounds: { entities: 0, relations: 0 }
    });
    expect(result?.batches[0]?.entities.map((item) => item.evidenceChunkIds)).toEqual([
      ["chunk-1", "chunk-2"],
      ["chunk-3"]
    ]);
    // A strict null description reads as no description.
    expect(result?.batches[0]?.entities[0]).not.toHaveProperty("description");
  });

  it("sends one repair naming exactly the two passages left unaccounted for", async () => {
    const coverage = vi.fn();
    const { run, calls } = remote((call, index) =>
      index === 0
        ? { entities: [entity("e1", ["c1"]), entity("e3", ["c3"])], relations: [], empty: [] }
        : {
            // The completion reuses the key e1 for another entity: it is renamed, its relation too.
            entities: [entity("e1", ["c2"], { canonicalName: "Another" }), entity("e4", ["c4"])],
            relations: [relation("e1", "e4", ["c2"])],
            empty: []
          }
    );
    const result = await extractWindows(four(), run, {
      coverageRepairRounds: 1,
      onCoverage: coverage
    });
    expect(calls).toHaveLength(2);
    const repair = calls[1]!;
    expect(repair.context).toMatchObject({
      operation: "graph_source_chunks_repair",
      promptVersion: knowledgeGraphWindowPromptVersion,
      attempt: 1,
      chunkIds: ["chunk-2", "chunk-4"]
    });
    expect(promptAliases(repair.prompt)).toEqual(["c2", "c4"]);
    expect(repair.prompt).toContain("- Passages not accounted for: c2, c4");
    // Only the missing passages are sent again, under the aliases they had in the window.
    expect(repair.prompt).toContain("Marcador 2.");
    expect(repair.prompt).toContain("Marcador 4.");
    expect(repair.prompt).not.toContain("Marcador 1.");
    expect(repair.prompt).not.toContain("Marcador 3.");
    expect(repair.prompt).toContain("evidence=c2");
    expect(repair.prompt).toContain("evidence=c4");
    expect(coverage).toHaveBeenCalledWith(
      expect.objectContaining({ repairs: 1, failedRepairs: 0, unaccounted: 0 })
    );
    // The completion follows the first answer; its clashing key is renamed with its relation.
    const batch = result!.batches[0]!;
    expect(batch.entities.map((item) => [item.key, item.evidenceChunkIds])).toEqual([
      ["e1", ["chunk-1"]],
      ["e3", ["chunk-3"]],
      ["e1_2", ["chunk-2"]],
      ["e4", ["chunk-4"]]
    ]);
    expect(batch.relations.map((item) => [item.subjectEntityKey, item.objectEntityKey])).toEqual([
      ["e1_2", "e4"]
    ]);
  });

  it("keeps the valid items and stops when the repair still leaves a passage unaccounted for", async () => {
    const coverage = vi.fn();
    const { run, calls } = remote((call, index) =>
      index === 0
        ? { entities: [entity("e1", ["c1"]), entity("e3", ["c3"])], relations: [], empty: [] }
        : { entities: [entity("e2", ["c2"])], relations: [], empty: [] }
    );
    const result = await extractWindows(four(), run, {
      coverageRepairRounds: 1,
      onCoverage: coverage
    });
    expect(calls).toHaveLength(2);
    // The passage still unaccounted for is reported by its chunk, never silently.
    expect(coverage).toHaveBeenCalledWith(
      expect.objectContaining({ repairs: 1, unaccounted: 1, unaccountedChunkIds: ["chunk-4"] })
    );
    expect(result?.batches[0]?.entities.map((item) => item.key)).toEqual(["e1", "e3", "e2"]);
  });

  it("keeps the first answer when the coverage call fails at the provider, and reports it", async () => {
    const coverage = vi.fn();
    const saved = vi.fn(async () => undefined);
    let index = 0;
    const run = vi.fn(async () => {
      if (index++ === 0)
        return execution(
          { entities: [entity("e1", ["c1"]), entity("e3", ["c3"])], relations: [], empty: [] },
          "run-1"
        );
      throw new AiProviderError("remote_deadline", { kind: "timeout", transient: true });
    });
    const result = await extractWindows(
      four(),
      run,
      { coverageRepairRounds: 1, onCoverage: coverage },
      { onBatchCompleted: saved }
    );
    expect(run).toHaveBeenCalledTimes(2);
    expect(result?.batches[0]?.entities.map((item) => item.key)).toEqual(["e1", "e3"]);
    expect(saved).toHaveBeenCalledTimes(1);
    expect(coverage).toHaveBeenCalledWith(
      expect.objectContaining({
        repairs: 1,
        failedRepairs: 1,
        unaccounted: 2,
        unaccountedChunkIds: ["chunk-2", "chunk-4"]
      })
    );
    // Only the call that answered is named.
    expect(result?.executions[0]?.aiTaskRunIds).toEqual(["run-1"]);
  });

  it("still fails the window when the coverage call fails for any other reason", async () => {
    let index = 0;
    const run = vi.fn(async () => {
      if (index++ === 0)
        return execution({ entities: [entity("e1", ["c1"])], relations: [], empty: [] }, "run-1");
      throw new Error("cassette_miss");
    });
    await expect(extractWindows(four(), run)).rejects.toThrow("cassette_miss");
  });

  it("merges a completion entity with the key, type and name of an answer entity", async () => {
    const { run } = remote((call, index) =>
      index === 0
        ? {
            entities: [entity("plato", ["c1"], { canonicalName: "Platão", aliases: ["Plato"] })],
            relations: [],
            empty: ["c3", "c4"]
          }
        : {
            entities: [
              entity("plato", ["c2"], { canonicalName: " platão ", aliases: ["Platon"] }),
              entity("idea", ["c2"])
            ],
            relations: [relation("plato", "idea", ["c2"])],
            empty: []
          }
    );
    const result = await extractWindows(four(), run);
    const batch = result!.batches[0]!;
    expect(batch.entities.map((item) => [item.key, item.evidenceChunkIds, item.aliases])).toEqual([
      ["plato", ["chunk-1", "chunk-2"], ["Plato", "Platon"]],
      ["idea", ["chunk-2"], []]
    ]);
    expect(batch.relations.map((item) => [item.subjectEntityKey, item.objectEntityKey])).toEqual([
      ["plato", "idea"]
    ]);
  });

  it("counts the completion items the bounds of one answer leave out, never silently", async () => {
    const coverage = vi.fn();
    const salvage = vi.fn();
    const many = Array.from({ length: 95 }, (_, index) => entity(`a${index}`, ["c1"]));
    const extra = Array.from({ length: 12 }, (_, index) =>
      entity(`b${index}`, [index < 6 ? "c2" : "c3"])
    );
    const chain = Array.from({ length: 10 }, (_, index) =>
      relation(`b${index}`, `b${index + 1}`, ["c2"])
    );
    const { run } = remote((call, index) =>
      index === 0
        ? { entities: many, relations: [], empty: ["c4"] }
        : { entities: extra, relations: chain, empty: [] }
    );
    const result = await extractWindows(
      four(),
      run,
      { coverageRepairRounds: 1, onCoverage: coverage },
      { onSalvage: salvage }
    );
    expect(result?.batches[0]?.entities).toHaveLength(100);
    // b0-b4 are kept; b5-b11 are left out, and with them six relations that lose an endpoint.
    expect(result?.batches[0]?.relations).toHaveLength(4);
    expect(salvage).toHaveBeenCalledWith(
      expect.objectContaining({
        repaired: true,
        salvage: expect.objectContaining({
          dropped: { over_limit: 7, unknown_entity_key: 6 },
          salvagedItems: 13
        })
      })
    );
    expect(coverage).toHaveBeenCalledWith(
      expect.objectContaining({
        droppedAtBounds: { entities: 7, relations: 6 },
        unaccounted: 1,
        unaccountedChunkIds: ["chunk-3"]
      })
    );
  });

  it("names every call of a window in its checkpoint: the first, a whole repair, a coverage call", async () => {
    const { run } = remote((call, index) =>
      index === 0
        ? "{"
        : index === 1
          ? { entities: [entity("e1", ["c1", "c2", "c3"])], relations: [], empty: [] }
          : { entities: [], relations: [], empty: ["c4"] }
    );
    const result = await extractWindows(four(), run);
    expect(result?.executions[0]).toMatchObject({
      aiTaskRunId: "run-2",
      aiTaskRunIds: ["run-1", "run-2", "run-3"]
    });
    expect(result?.checkpoints[0]?.execution.aiTaskRunIds).toEqual(["run-1", "run-2", "run-3"]);
  });

  it("keeps the first answer when the repair's answer is invalid", async () => {
    const { run, calls } = remote((call, index) =>
      index === 0
        ? { entities: [entity("e1", ["c1"]), entity("e3", ["c3"])], relations: [], empty: [] }
        : "{"
    );
    const result = await extractWindows(four(), run);
    expect(calls).toHaveLength(2);
    expect(result?.batches[0]?.entities.map((item) => item.key)).toEqual(["e1", "e3"]);
  });

  it("asks an invalid answer again whole, then checks the coverage of the repaired answer", async () => {
    const { run, calls } = remote((call, index) =>
      index === 0
        ? "{"
        : index === 1
          ? { entities: [entity("e1", ["c1", "c2", "c3"])], relations: [], empty: [] }
          : { entities: [], relations: [], empty: ["c4"] }
    );
    const result = await extractWindows(four(), run);
    expect(calls.map((call) => [call.context.operation, call.context.attempt])).toEqual([
      ["graph_source_chunks", 0],
      ["graph_source_chunks_repair", 1],
      ["graph_source_chunks_repair", 2]
    ]);
    expect(promptAliases(calls[1]!.prompt)).toEqual(["c1", "c2", "c3", "c4"]);
    expect(promptAliases(calls[2]!.prompt)).toEqual(["c4"]);
    expect(result?.batches[0]?.entities.map((item) => item.key)).toEqual(["e1"]);
  });

  it("fails the window as a batch fails when the whole repair is invalid too", async () => {
    const { run } = remote(() => "{");
    await expect(extractWindows(four(), run)).rejects.toThrow(/knowledge_graph_output_invalid/u);
  });

  it("sends no coverage repair with no rounds allowed", async () => {
    const { run, calls } = remote(() => ({
      entities: [entity("e1", ["c1"])],
      relations: [],
      empty: []
    }));
    await extractWindows(four(), run, { coverageRepairRounds: 0 });
    expect(calls).toHaveLength(1);
  });

  it("reads empty as the window's own aliases only, and drops items citing an unknown alias", () => {
    const aliases = new Map([
      ["c1", "chunk-1"],
      ["c2", "chunk-2"]
    ]);
    const answer = parseKnowledgeGraphWindowOutput(
      {
        entities: [entity("e1", ["c1"]), entity("e9", ["c9"])],
        relations: [],
        empty: ["c2", "c2", "c7", 3]
      },
      aliases
    );
    expect(answer.empty).toEqual(["c2"]);
    expect(answer.output.entities.map((item) => item.key)).toEqual(["e1"]);
    expect(answer.salvage.salvagedItems).toBeGreaterThan(0);
  });
});

describe("the window contract and prompt (F6 D15)", () => {
  it("states a strict contract to a remote writer and no grammar to a local one", () => {
    const schema = outputSchemaForContract(knowledgeGraphWindowOutputContract);
    expect(schema).not.toBeNull();
    expect(JSON.stringify(schema)).toContain('"empty"');
    expect(grammarSchemaForContract(knowledgeGraphWindowOutputContract)).toBeNull();
  });

  it("names the window's aliases, the coverage rule and the window caps", () => {
    const prompt = buildKnowledgeGraphWindowPrompt(source, [passage(1, 200), passage(2, 200)]);
    expect(promptAliases(prompt)).toEqual(["c1", "c2"]);
    expect(prompt).toContain("Account for every passage");
    expect(prompt).toContain('"empty"');
    expect(prompt).toContain("at most 36 entities and 36 relations");
  });
});

describe("summaries grouped by the writer's prompt budget (F6 D15, L1)", () => {
  const chunks = Array.from({ length: 8 }, (_, index) => ({
    id: `chunk-${index + 1}`,
    content: `Trecho ${index + 1}: ${"memória e eternidade ".repeat(70)}`
  }));
  const bytes = (text: string) => Buffer.byteLength(text, "utf8");
  const summarize = (budget: number) => {
    const calls: RecordedCall[] = [];
    const run = vi.fn(async (prompt: string, context: KnowledgeCallContext) => {
      calls.push({ prompt, context });
      return execution(
        context.operation === "summary_reduce" || context.operation === "summary"
          ? "Um resumo do texto."
          : "Um resumo parcial.",
        `run-${calls.length}`
      );
    });
    return {
      calls,
      result: generateSummaryFromChunks(chunks, run, { promptBudgetBytes: budget }, 0)
    };
  };

  it("summarizes a source that fits the budget in one call", async () => {
    const whole = bytes(summaryPrompt(chunks, true));
    const { calls, result } = summarize(whole + 64);
    expect((await result)?.mapReduce).toBe(false);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.context.operation).toBe("summary");
    expect(calls[0]!.context.chunkIds).toEqual(chunks.map((chunk) => chunk.id));
    expect(calls[0]!.prompt).toBe(summaryPrompt(chunks, false));
  });

  it("maps a source that does not fit in consecutive groups, each prompt within the budget", async () => {
    const budget = Math.floor(bytes(summaryPrompt(chunks, true)) / 3);
    const { calls, result } = summarize(budget);
    expect((await result)?.mapReduce).toBe(true);
    const maps = calls.filter((call) => call.context.operation === "summary_map");
    expect(maps.length).toBeGreaterThanOrEqual(3);
    for (const call of maps) expect(bytes(call.prompt)).toBeLessThanOrEqual(budget);
    expect(maps.flatMap((call) => call.context.chunkIds)).toEqual(chunks.map((chunk) => chunk.id));
    expect(calls.at(-1)?.context.operation).toBe("summary_reduce");
  });

  it("fills each group as far as the budget allows: one more chunk would not fit", async () => {
    const budget = Math.floor(bytes(summaryPrompt(chunks, true)) / 3);
    const { calls, result } = summarize(budget);
    await result;
    const maps = calls.filter((call) => call.context.operation === "summary_map");
    let next = 0;
    for (const call of maps.slice(0, -1)) {
      const group = chunks.slice(next, next + call.context.chunkIds!.length);
      next += group.length;
      expect(bytes(summaryPrompt([...group, chunks[next]!], true))).toBeGreaterThan(budget);
    }
  });
});
