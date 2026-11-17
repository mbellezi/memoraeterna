import { grammarSchemaForContract, outputSchemaForContract } from "@app/domain";
import type { AiOutputContract } from "@app/domain";
import { defaultTopicTreeConfig } from "@app/domain/topic-tree";
import type { AreaGroupingInput } from "@app/domain/topic-tree";
import { describe, expect, it, vi } from "vitest";

import type { AiTaskLogContext } from "../ai-service.js";
import { TopicAreasService, topicAreasRepairRevision } from "./topic-areas.js";
import { topicAreasOutputContract } from "./topic-prompts.js";

// The Areas job's model calls without a database (SOAK24B repair R1): the first turn's result is
// handed in, the model is a script, and the second turn is a stub. What is checked is what each
// call states: the call's own contract, the same on both attempts, and the static remote schema.

const uuid = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const treeId = uuid(9);
const job = { id: uuid(77), payload: { treeId } } as never;
type Json = Record<string, unknown>;

function groupingInput(units: number, fixed: number[] = []): AreaGroupingInput {
  return {
    rootId: uuid(1),
    units: Array.from({ length: units }, (_, index) => ({
      alias: `T${index + 1}`,
      topicId: uuid(10_000 + index),
      areaId: uuid(100),
      depth: 2 as const,
      title: null
    })),
    fixed: fixed.map((kept, index) => ({
      alias: `A${index + 1}`,
      topicId: uuid(200 + index),
      title: `Área fixa ${index + 1}`,
      description: null,
      kept: Array.from({ length: kept }, (_, child) => uuid(50_000 + index * 100 + child)),
      reason: "protected" as const
    })),
    areas: [uuid(100)]
  };
}

/** Seven new Areas over T1..T20 (3 topics each, 2 in the last). */
function sevenAreas(): Json {
  return {
    areas: Array.from({ length: 7 }, (_, area) => ({
      new: { title: `Área ${area + 1}`, description: "O que ela reúne." },
      members: Array.from({ length: area === 6 ? 2 : 3 }, (_, k) => `T${area * 3 + k + 1}`)
    }))
  };
}

function harness(input: AreaGroupingInput, answers: unknown[]) {
  const calls: Array<{ prompt: string; context: AiTaskLogContext }> = [];
  const runDefaultTask = vi.fn(
    async (_task: string, prompt: string, context: AiTaskLogContext = {}) => {
      calls.push({ prompt, context });
      return {
        output: answers[calls.length - 1],
        aiTaskRunId: `run-${calls.length}`,
        inputTokens: 100,
        outputTokens: 50
      };
    }
  );
  const prepared = {
    kind: "prompt",
    treeId,
    signature: "signature",
    bootstrap: true,
    build: null,
    prompt: "Group the numbered topics.",
    contentLanguage: "pt-BR",
    units: input.units.length,
    fixed: input.fixed.length,
    sourceItemIds: [],
    input,
    vectors: new Map(),
    config: defaultTopicTreeConfig
  };
  // The first turn returns what `prepare` read; the second (the regroup) is not under test.
  const runOnTree = vi
    .fn()
    .mockResolvedValueOnce(prepared)
    .mockResolvedValueOnce({ status: "no_change" });
  const warn = vi.fn();
  const areas = new TopicAreasService({
    getPool: () => null,
    service: { runOnTree } as never,
    ai: { runDefaultTask } as never,
    getContentLanguage: async () => "pt-BR",
    budget: { reserve: async () => true, release: async () => undefined } as never,
    aiMode: "full",
    triggers: {} as never,
    changes: {} as never,
    isRegistered: () => false,
    logger: { info: () => undefined, warn, error: () => undefined }
  });
  return {
    calls,
    warn,
    run: () => areas.runAreas(job, new AbortController().signal)
  };
}

const contractOf = (context: AiTaskLogContext): AiOutputContract => {
  if (!context.outputContract) throw new Error("no contract stated");
  return context.outputContract;
};

describe("the Areas job's calls (SOAK24B repair R1)", () => {
  it("states the call's own contract on both attempts, with the static remote schema", async () => {
    const { calls, warn, run } = harness(groupingInput(20), ["not json", sevenAreas()]);
    const result = await run();
    expect(result).toMatchObject({
      status: "no_change",
      calls: 2,
      repairRevision: topicAreasRepairRevision
    });
    expect(calls).toHaveLength(2);
    const [first, second] = calls as [(typeof calls)[number], (typeof calls)[number]];
    expect(first.context).toMatchObject({ attempt: 0, isRepair: false });
    expect(second.context).toMatchObject({ attempt: 1, isRepair: true });
    // One contract for the job: the repair is constrained exactly like the first call.
    expect(contractOf(second.context)).toBe(contractOf(first.context));
    const contract = contractOf(first.context);
    expect(contract.name).toBe("topic_areas");
    expect(contract.callContract).toBeDefined();
    const grammar = grammarSchemaForContract(contract)!.schema as Json;
    const areas = (grammar.properties as Json).areas as Json;
    expect(areas).toMatchObject({ minItems: 7, maxItems: 16 });
    const members = ((areas.items as Json).properties as Json).members as Json;
    expect((members.items as Json).enum).toEqual(
      Array.from({ length: 20 }, (_, index) => `T${index + 1}`)
    );
    // A remote provider is sent what it was sent before.
    expect(outputSchemaForContract(contract)).toEqual(
      outputSchemaForContract(topicAreasOutputContract)
    );
    expect(warn).not.toHaveBeenCalled();
  });

  it("records the revision that asks an older invalid result once more", () => {
    // Revision 1 was the code repair; 2 adds the call's own grammar (`requestIfNeeded`).
    expect(topicAreasRepairRevision).toBe(2);
  });

  it("says once when the call's grammar is too large and the static one is sent", async () => {
    const input = groupingInput(
      5_000,
      Array.from({ length: 20 }, () => 0)
    );
    const { calls, warn, run } = harness(input, ["not json", "still not json"]);
    const result = await run();
    expect(result).toMatchObject({ status: "invalid_output", calls: 2 });
    expect(calls).toHaveLength(2);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain("too large for 5000 topics");
    for (const call of calls)
      expect(grammarSchemaForContract(contractOf(call.context))).toEqual(
        grammarSchemaForContract(topicAreasOutputContract)
      );
  });
});
