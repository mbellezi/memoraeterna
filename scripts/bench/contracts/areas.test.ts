import { grammarSchemaForContract, toGrammarJsonSchema } from "@app/domain";
import { describe, expect, it } from "vitest";

import {
  buildTopicAreasPrompt,
  buildTopicAreasRepairPrompt
} from "../../../apps/desktop/src/main/services/topic-tree/topic-prompts.js";
import { recorded } from "../test-fixtures.ts";
import { areasItemFromPrompt, areasSubsetBodies, defaultAreasBounds } from "./areas.ts";
import {
  classifyRecordedCall,
  type PreparedItem,
  type ReplayCall,
  type ReplayCaller
} from "./index.ts";

// The Areas contract of the prompt-replay harness (SOAK24B repair R1): a recorded first prompt is
// put back into its units, the flow is the product's ask loop, and every call states the call's own
// contract, which the per-call schema source turns into the narrowed grammar.

type Json = Record<string, unknown>;
const aliases = (from: number, to: number): string[] =>
  Array.from({ length: to - from + 1 }, (_, index) => `T${from + index}`);

function areasBody(units: number, pinned: Array<{ alias: string; title: string }> = []): string {
  return buildTopicAreasPrompt({
    contentLanguage: "pt-BR",
    areas: defaultAreasBounds,
    pinned: pinned.map((area) => ({ ...area, description: null })),
    topics: aliases(1, units).map((alias, index) => ({
      alias,
      titles: [`Nota ${index + 1}`, index % 2 === 0 ? `Ideia ${index}` : ""]
    }))
  });
}

/** Seven new Areas over T1..T20 (3 topics each, 2 in the last). */
const sevenAreas = JSON.stringify({
  areas: Array.from({ length: 7 }, (_, area) => ({
    new: { title: `Área ${area + 1}`, description: "O que ela reúne." },
    members: aliases(area * 3 + 1, area === 6 ? 20 : area * 3 + 3)
  }))
});

function scripted(answers: readonly string[]) {
  const calls: ReplayCall[] = [];
  const caller: ReplayCaller = async (call) => {
    calls.push(call);
    const answer = answers[calls.length - 1];
    if (answer === undefined) throw new Error("no_answer_scripted");
    return { output: answer, durationMs: 10 };
  };
  return { caller, calls };
}

function itemOf(body: string): PreparedItem {
  const classified = classifyRecordedCall(
    recorded({ taskType: "structured-output", body, output: sevenAreas, language: "pt-BR" })
  );
  if (classified.kind !== "item") throw new Error(`not an item: ${classified.kind}`);
  return classified.item;
}

describe("the Areas contract of the replay harness", () => {
  it("classifies a first Areas prompt as today's prompt, and a recorded repair apart", () => {
    const body = areasBody(20);
    const item = itemOf(body);
    expect(item).toMatchObject({
      contract: "areas",
      fidelity: "product-pure",
      taskType: "structured-output",
      operation: "topic_areas"
    });
    expect(item.current).toBe(body);
    expect(item.answerContract?.name).toBe("topic_areas");
    const repair = buildTopicAreasRepairPrompt(body, "pt-BR", "Topics in no Area: T3");
    expect(
      classifyRecordedCall(
        recorded({ taskType: "structured-output", body: repair, output: "{}", language: "pt-BR" })
      )
    ).toEqual({ kind: "recorded_repair", contract: "areas" });
    expect(item.digestOf(sevenAreas)).toMatchObject({ groups: expect.any(Array) });
    expect(item.digestOf("not json")).toBeNull();
  });

  it("asks once more for an unreadable answer, each call under the call's own grammar", async () => {
    const item = itemOf(areasBody(20));
    const { caller, calls } = scripted(["not json", sevenAreas]);
    const outcome = await item.run(caller, "current");
    expect(outcome).toMatchObject({ ok: true, error: null, salvagedItems: 0 });
    expect(outcome.digest).toMatchObject({ calls: 2, repairReason: "unreadable" });
    expect(calls.map((call) => [call.attempt, call.isRepair, call.operation])).toEqual([
      [0, false, "topic_areas"],
      [1, true, "topic_areas"]
    ]);
    expect(calls[1]!.prompt.startsWith(item.current)).toBe(true);
    expect(calls[1]!.prompt).toContain("not valid JSON of the required shape");
    for (const call of calls) {
      const grammar = grammarSchemaForContract(call.answerContract!)!.schema as Json;
      const areas = (grammar.properties as Json).areas as Json;
      const members = ((areas.items as Json).properties as Json).members as Json;
      expect((members.items as Json).enum).toEqual(aliases(1, 20));
      // The baseline arm reads the static grammar of the same contract.
      expect(toGrammarJsonSchema(call.answerContract!.contract, "topic_areas")).not.toBeNull();
    }
  });

  it("counts the soak's alias entries as unknown Areas and asks again", async () => {
    const item = itemOf(areasBody(20));
    const aliasEntries = JSON.stringify({
      areas: Array.from({ length: 7 }, (_, area) => ({
        alias: `T${area * 3 + 1}`,
        members: aliases(area * 3 + 1, area === 6 ? 20 : area * 3 + 3)
      }))
    });
    const { caller, calls } = scripted([aliasEntries, sevenAreas]);
    const outcome = await item.run(caller, "recorded");
    expect(outcome.ok).toBe(true);
    expect(calls).toHaveLength(2);
    // Alias entries are no new Areas: the one-topic bar does not read them.
    expect(outcome.digest).toMatchObject({
      calls: 2,
      firstAreas: 0,
      firstOneTopicAreas: 0,
      firstIssues: { "unknown-area": 7 }
    });
    expect(calls[1]!.prompt).toContain("was rejected");
  });

  it("counts only new Areas for the one-topic bar, not the grammar's pinned entries", async () => {
    const body = areasBody(20, [
      { alias: "A1", title: "Memória" },
      { alias: "A2", title: "Oceanos" }
    ]);
    const prepared = areasItemFromPrompt(body, "pt-BR");
    if (prepared.kind !== "item") throw new Error(prepared.kind);
    // Two pinned entries (one empty, one with a single topic) and seven new Areas, two of them with
    // one topic: 2/7, not 2/9 (nor 3/9).
    const fresh = (n: number, members: string[]) => ({
      new: { title: `Área ${n}`, description: "O que ela reúne." },
      members
    });
    const answer = JSON.stringify({
      areas: [
        { alias: "A1", members: [] },
        { alias: "A2", members: ["T20"] },
        fresh(1, ["T1"]),
        fresh(2, ["T2"]),
        fresh(3, aliases(3, 5)),
        fresh(4, aliases(6, 8)),
        fresh(5, aliases(9, 11)),
        fresh(6, aliases(12, 15)),
        fresh(7, aliases(16, 19))
      ]
    });
    const outcome = await prepared.item.run(scripted([answer]).caller, "current");
    expect(outcome).toMatchObject({ ok: true });
    expect(outcome.digest).toMatchObject({ calls: 1, firstAreas: 7, firstOneTopicAreas: 2 });
  });

  it("uses a valid first answer as it is, and reports a call that failed", async () => {
    const item = itemOf(areasBody(20));
    const clean = scripted([sevenAreas]);
    const outcome = await item.run(clean.caller, "current");
    expect(outcome).toMatchObject({ ok: true, salvagedItems: 0 });
    expect(outcome.digest).toMatchObject({
      calls: 1,
      repairReason: "none",
      firstModelPlacedShare: 1
    });
    expect(clean.calls).toHaveLength(1);
    const failed = await item.run(scripted([]).caller, "current");
    expect(failed).toMatchObject({ ok: false, error: "no_answer_scripted", digest: null });
  });

  it("compares two groupings pair by pair", () => {
    const item = itemOf(areasBody(20));
    const digest = item.digestOf(sevenAreas)!;
    expect(item.compare(digest, digest)).toEqual({ pairAgreement: 1, areaCountRatio: 1 });
  });

  it("gives a pinned Area its room from the kept counts a caller passes", () => {
    const body = areasBody(20, [
      { alias: "A1", title: "Memória" },
      { alias: "A2", title: "Oceanos" }
    ]);
    const prepared = areasItemFromPrompt(body, "pt-BR", { kept: { A1: 16, A2: 3 } });
    if (prepared.kind !== "item") throw new Error(prepared.kind);
    const grammar = grammarSchemaForContract(prepared.item.answerContract!)!.schema as Json;
    const areas = (grammar.properties as Json).areas as Json;
    // A1 is full: only A2 has an entry, first, with its room of 13 topics.
    const [pinned, ...others] = areas.prefixItems as Json[];
    expect(others).toEqual([]);
    expect((pinned!.properties as Json).alias).toEqual({ type: "string", const: "A2" });
    expect((pinned!.properties as Json).members).toMatchObject({ maxItems: 13 });
    // Two fixed Areas: 5 to 14 new Areas after A2's entry.
    expect(areas).toMatchObject({ minItems: 6, maxItems: 15 });
  });

  it("builds two 40-topic subsets, odd and even aliases, re-aliased from T1", () => {
    const subsets = areasSubsetBodies(areasBody(82), "pt-BR");
    expect(subsets?.map((subset) => subset.name)).toEqual(["odd", "even"]);
    for (const subset of subsets!) {
      const prepared = areasItemFromPrompt(subset.body, "pt-BR");
      if (prepared.kind !== "item") throw new Error(prepared.kind);
      expect(prepared.item.current).toBe(subset.body);
      expect(subset.body).toContain('{"alias":"T40",');
      expect(subset.body).not.toContain('{"alias":"T41",');
    }
    // The odd subset starts with the recording's T1, the even one with its T2.
    expect(subsets![0]!.body).toContain('{"alias":"T1","titles":["Nota 1"');
    expect(subsets![1]!.body).toContain('{"alias":"T1","titles":["Nota 2"');
    expect(areasSubsetBodies(areasBody(60), "pt-BR")).toBeNull();
  });
});
