import { grammarSchemaForContract } from "@app/domain";
import type { NamingCall } from "@app/domain/topic-tree";
import { afterEach, describe, expect, it, vi } from "vitest";

import { renderPrompt } from "../../../apps/desktop/src/main/services/prompt-runtime.js";
import { buildTopicNamePrompt } from "../../../apps/desktop/src/main/services/topic-tree/topic-prompts.js";
import { topicNamingCallGrammar } from "../../../apps/desktop/src/main/services/topic-tree/topic-naming.js";
import { defaultTopicTreeConfig } from "@app/domain/topic-tree";
import { classifyRecordedCall, type PreparedItem, type ReplayCall } from "./index.ts";
import {
  guardBoundStrings,
  heldParentInputs,
  heldParentsNamed,
  namingComponentsOf,
  namingOutputLimit,
  type NamingFlowFacts
} from "./topic-names.ts";
import { namingCall, recorded } from "../test-fixtures.ts";

/** The fixture's call with its parent shown as null, as a recording showed a held parent. */
const nullParentCall: NamingCall = {
  groups: namingCall.groups.map((group) => ({ ...group, parentTitle: null }))
};
const firstBody = buildTopicNamePrompt(nullParentCall, {
  contentLanguage: "en",
  config: defaultTopicTreeConfig.naming
});
const repairBody = (errors: string) =>
  `${firstBody}\n\n${renderPrompt("topic.name.repair", { validation_errors: errors })}`;
const heldLine = 'T2: the title "Memory" repeats the parent title "Memory"';

const nameItem = (alias: string, title: string, extra: Record<string, unknown> = {}) => ({
  alias,
  title,
  description: "A sentence about the topic.",
  aliases: [],
  language: "en",
  ...extra
});
const answer = (...items: object[]) => JSON.stringify({ topics: items });

function classify(body: string, env: Record<string, string> = {}) {
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  return classifyRecordedCall(recorded({ taskType: "structured-output", body, output: "{}" }));
}
function itemOf(body: string, env: Record<string, string> = {}): PreparedItem {
  const classified = classify(body, env);
  if (classified.kind !== "item") throw new Error(`not an item: ${classified.kind}`);
  return classified.item;
}
function scripted(answers: ReadonlyArray<{ output: string; outputTokens?: number }>) {
  const calls: ReplayCall[] = [];
  return {
    calls,
    caller: async (call: ReplayCall) => {
      calls.push(call);
      const next = answers[calls.length - 1];
      if (!next) throw new Error("no_answer_scripted");
      return { ...next, durationMs: 1 };
    }
  };
}
const factsOf = (digest: unknown) => (digest as { naming: NamingFlowFacts }).naming;

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("R5's replay arms", () => {
  it("reads the components an arm names, the product's when unset", () => {
    expect(namingComponentsOf(undefined)).toEqual(
      topicNamingCallGrammar ? ["bound", "parent", "shape"] : ["bound", "parent"]
    );
    expect(namingComponentsOf("none")).toEqual([]);
    expect(namingComponentsOf("shape, parent,shape")).toEqual(["parent", "shape"]);
    expect(() => namingComponentsOf("parent,tone")).toThrow(/unknown "tone"/u);
    expect(heldParentInputs("1")).toBe(true);
    expect(heldParentInputs(undefined)).toBe(false);
  });

  it("finds the held parents a re-ask's reason lines name", () => {
    expect(
      heldParentsNamed(
        [
          "The answer you gave for the topics above was rejected.",
          'T3: the title "Marés" repeats the parent title "Oceanografia"',
          'T4: the title "Vulcões" is already used by a sibling topic',
          'T12: the title "a "quoted" one" repeats the parent title "Mente"'
        ].join("\n")
      )
    ).toEqual(
      new Map([
        ["T3", "Oceanografia"],
        ["T12", "Mente"]
      ])
    );
  });

  it("keeps the description bound of the arm: 200 before R5, 300 with `bound`", async () => {
    const long =
      `${"A long sentence about spaced practice and recall. ".repeat(5)}`.slice(0, 249) + ".";
    const scriptedLong = () =>
      scripted([
        {
          output: answer(
            nameItem("T1", "Spaced practice", { description: long }),
            nameItem("T2", "Test feedback")
          )
        },
        { output: answer(nameItem("T1", "Spaced practice")) }
      ]);
    const before = scriptedLong();
    const old = await itemOf(firstBody, { MEMORA_REPLAY_NAMING_COMPONENTS: "none" }).run(
      before.caller,
      "recorded"
    );
    expect(old.digest).toMatchObject({ rejectedFirstBy: { description_length: 1 } });
    expect(before.calls).toHaveLength(2);
    const after = scriptedLong();
    const now = await itemOf(firstBody, { MEMORA_REPLAY_NAMING_COMPONENTS: "bound" }).run(
      after.caller,
      "recorded"
    );
    expect(now).toMatchObject({ ok: true, digest: { rejectedFirstBy: {} } });
    expect(after.calls).toHaveLength(1);
    expect(factsOf(now.digest).components).toEqual(["bound"]);
  });

  it("states the call's own grammar with `shape`, over the retried aliases on the re-ask", async () => {
    const run = scripted([
      { output: answer(nameItem("T1", "Spaced practice"), nameItem("T2", "Miscellaneous")) },
      { output: answer(nameItem("T2", "Test feedback")) }
    ]);
    await itemOf(firstBody, { MEMORA_REPLAY_NAMING_COMPONENTS: "shape" }).run(
      run.caller,
      "recorded"
    );
    const aliasesOf = (call: ReplayCall) => {
      const schema = grammarSchemaForContract(call.answerContract!)!.schema as {
        properties: {
          topics: { prefixItems: Array<{ properties: { alias: { const: string } } }> };
        };
      };
      return schema.properties.topics.prefixItems.map((item) => item.properties.alias.const);
    };
    expect(aliasesOf(run.calls[0]!)).toEqual(["T1", "T2"]);
    expect(aliasesOf(run.calls[1]!)).toEqual(["T2"]);
    const plain = scripted([
      { output: answer(nameItem("T1", "Spaced practice"), nameItem("T2", "Test feedback")) }
    ]);
    await itemOf(firstBody, { MEMORA_REPLAY_NAMING_COMPONENTS: "none" }).run(
      plain.caller,
      "recorded"
    );
    expect(plain.calls[0]!.answerContract?.callContract).toBeUndefined();
  });

  it("records token-limit stops and strings at a grammar guard", async () => {
    const limit = namingOutputLimit(namingCall);
    expect(limit).toBe(300 + 220 * 2);
    const run = scripted([
      { output: '{"topics":[{"alias":"T1"', outputTokens: limit },
      {
        output: answer(nameItem("T1", "x".repeat(120)), nameItem("T2", "Test feedback")),
        outputTokens: 90
      }
    ]);
    const outcome = await itemOf(firstBody).run(run.caller, "recorded");
    expect(outcome.digest).toMatchObject({ rejectedFirstBy: { malformed: 2 } });
    expect(factsOf(outcome.digest)).toMatchObject({
      atTokenLimit: [true, false],
      guardBoundStrings: 1
    });
    expect(guardBoundStrings("not json")).toBe(0);
    expect(
      guardBoundStrings(
        answer(
          nameItem("T1", "Short", { description: "d".repeat(400), aliases: ["a".repeat(120)] })
        )
      )
    ).toBe(2);
  });
});

describe("R5's held-parent inputs (C)", () => {
  const held = { MEMORA_REPLAY_NAMING_HELD_PARENT: "1" };

  it("reads only a re-ask that names a parent the first prompt showed as null", () => {
    expect(classify(firstBody, held)).toMatchObject({
      kind: "unreconstructable",
      reason: "not_a_held_parent_reask"
    });
    expect(
      classify(repairBody('T2: the title "X" is already used by a sibling topic'), held)
    ).toMatchObject({
      kind: "unreconstructable",
      reason: "no_held_parent"
    });
    // Outside the (C) arm a re-ask stays a recorded repair, as before.
    vi.unstubAllEnvs();
    expect(classify(repairBody(heldLine))).toMatchObject({ kind: "recorded_repair" });
  });

  it("before R5, shows the parent as null and rejects a child repeating it as a held parent", async () => {
    const item = itemOf(repairBody(heldLine), { ...held, MEMORA_REPLAY_NAMING_COMPONENTS: "none" });
    expect(item.body).toBe(firstBody);
    expect(item.current).toContain('"parent":null');
    const run = scripted([
      { output: answer(nameItem("T1", "Spaced practice"), nameItem("T2", "Memory")) },
      { output: answer(nameItem("T2", "Test feedback")) }
    ]);
    const outcome = await item.run(run.caller, "current");
    expect(outcome).toMatchObject({ ok: true, digest: { rejectedFirstBy: { same_as_parent: 1 } } });
    expect(factsOf(outcome.digest)).toMatchObject({
      heldTopics: 2,
      heldParentRejectedFirst: 1,
      heldCases: 1,
      heldCasesRejectedFirst: 1,
      finalHeldRepeats: 0
    });
    // The re-ask names the held parent in its reason line, and its prompt still shows null.
    expect(run.calls[1]!.prompt).toContain('repeats the parent title "Memory"');
    expect(run.calls[1]!.prompt).toContain('"parent":null');
  });

  it("with `parent`, shows the held title as the parent, first ask and re-ask alike", async () => {
    const item = itemOf(repairBody(heldLine), {
      ...held,
      MEMORA_REPLAY_NAMING_COMPONENTS: "parent"
    });
    expect(item.current).toContain('"parent":"Memory"');
    const run = scripted([
      { output: answer(nameItem("T1", "Memory"), nameItem("T2", "Test feedback")) },
      { output: answer(nameItem("T1", "Spaced practice")) }
    ]);
    const outcome = await item.run(run.caller, "current");
    expect(run.calls[0]!.prompt).toContain('"parent":"Memory"');
    expect(run.calls[1]!.prompt).toContain('"parent":"Memory"');
    // T1 repeats the held title too, but the recorded case was T2's.
    expect(factsOf(outcome.digest)).toMatchObject({
      heldParentRejectedFirst: 1,
      heldCases: 1,
      heldCasesRejectedFirst: 0,
      finalHeldRepeats: 0
    });
  });

  it("counts a final answer that still repeats its held parent (the validator refuses it)", async () => {
    const item = itemOf(repairBody(heldLine), {
      ...held,
      MEMORA_REPLAY_NAMING_COMPONENTS: "parent"
    });
    const run = scripted([
      { output: answer(nameItem("T1", "Spaced practice"), nameItem("T2", "Memory")) },
      { output: answer(nameItem("T2", "memory")) }
    ]);
    const outcome = await item.run(run.caller, "current");
    expect(outcome).toMatchObject({ ok: false, error: "naming_rejected" });
    expect(factsOf(outcome.digest)).toMatchObject({
      heldCasesRejectedFirst: 1,
      finalHeldRepeats: 1
    });
  });
});
