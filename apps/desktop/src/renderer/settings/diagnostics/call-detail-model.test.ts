import { describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import { monitoringDetailSchema } from "../../../shared/monitoring";
import {
  callDetailView,
  formatCost,
  openCallAfter,
  payloadOf,
  payloadSlice,
  payloadStep
} from "./call-detail-model";

const en = createTranslator("en");
const ptBR = createTranslator("pt-BR");

const detail = (over: Record<string, unknown> = {}) =>
  monitoringDetailSchema.parse({
    id: "50000000-0000-4000-8000-000000000001",
    kind: "ai",
    operation: "write-fast",
    taskType: "write-fast",
    stage: "run",
    context: {},
    sources: [],
    provider: "openai",
    modelId: "gpt-5.6-luna",
    runtime: "remote",
    profileId: null,
    aiTaskRunId: null,
    status: "succeeded",
    startedAt: new Date(2026, 10, 12, 10, 42).toISOString(),
    finishedAt: new Date(2026, 10, 12, 10, 43).toISOString(),
    durationMs: 1_240,
    tokenUsage: {},
    costEstimate: null,
    debugRecorded: false,
    hasPayload: false,
    error: null,
    parameters: {},
    details: {},
    input: null,
    output: null,
    ...over
  });

describe("the reading of a stored prompt or answer", () => {
  it("is nothing for what main did not store", () => {
    expect(payloadOf(null)).toBeNull();
    expect(payloadOf(undefined)).toBeNull();
    expect(payloadOf("")).toBeNull();
    expect(payloadOf("  \n ")).toBeNull();
  });

  it("pretty-prints JSON, also inside a fenced block, and leaves any other text as it is", () => {
    expect(payloadOf({ a: 1 })).toEqual({ text: '{\n  "a": 1\n}', format: "json" });
    expect(payloadOf('{"a":1}')).toEqual({ text: '{\n  "a": 1\n}', format: "json" });
    expect(payloadOf('```json\n{"a":1}\n```')?.format).toBe("json");
    expect(payloadOf("Resuma o texto.")).toEqual({ text: "Resuma o texto.", format: "text" });
    // Text that only begins like JSON is the text it is.
    expect(payloadOf("{ not json")).toEqual({ text: "{ not json", format: "text" });
  });

  it("cuts a long text at a step without splitting a character in two", () => {
    expect(payloadSlice("abc", 10)).toBe("abc");
    expect(payloadSlice("abcdef", 3)).toBe("abc");
    const emoji = `${"a".repeat(payloadStep - 1)}😀tail`;
    expect(payloadSlice(emoji, payloadStep)).toBe("a".repeat(payloadStep - 1));
  });
});

describe("the facts of a found call", () => {
  const fact = (view: ReturnType<typeof callDetailView>, id: string) =>
    [...view.call, ...view.usage].find((entry) => entry.id === id);

  it("takes each fact from its field of the record, in the person's language", () => {
    const view = callDetailView(
      detail({
        aiTaskRunId: "80000000-0000-4000-8000-000000000001",
        profileId: "default",
        tokenUsage: { inputTokens: 1_200, outputTokens: 640, totalTokens: 1_840 },
        costEstimate: 0.0042
      }),
      ptBR
    );
    expect(fact(view, "operation")?.value).toBe("write-fast");
    expect(fact(view, "model")?.value).toBe("gpt-5.6-luna");
    expect(fact(view, "provider")?.value).toBe("openai");
    expect(fact(view, "runtime")?.value).toBe("remote");
    expect(fact(view, "duration")?.value).toBe("1,2 s");
    expect(fact(view, "audit")?.value).toBe("80000000-0000-4000-8000-000000000001");
    expect(fact(view, "profile")?.value).toBe("default");
    expect(fact(view, "inputTokens")?.value).toBe("1.200");
    expect(fact(view, "totalTokens")?.value).toBe("1.840");
    expect(fact(view, "cost")?.value).toContain("0,0042");
    expect(fact(view, "started")?.label).toBe("Início");
    expect(view.usageNote).toBeNull();
  });

  it("leaves out an identifier the record does not have and says a count it lacks is not reported, never zero", () => {
    const view = callDetailView(detail(), en);
    expect(fact(view, "audit")).toBeUndefined();
    expect(fact(view, "profile")).toBeUndefined();
    expect(view.usage.map((entry) => [entry.id, entry.value])).toEqual([
      ["tokens", "Not reported"],
      ["cost", "Not reported"]
    ]);
    // A reported zero is a zero.
    const free = callDetailView(detail({ costEstimate: 0, tokenUsage: { totalTokens: 0 } }), en);
    expect(fact(free, "cost")?.value).toBe("$0.00");
    expect(fact(free, "totalTokens")?.value).toBe("0");
  });

  it("explains the parts of the total only when a part is shown, and keeps a count it does not know by its name", () => {
    const view = callDetailView(
      detail({ tokenUsage: { totalTokens: 10, cachedInputTokens: 4, toolTokens: 2 } }),
      en
    );
    expect(view.usageNote).toContain("already counted in the total");
    expect(fact(view, "toolTokens")).toMatchObject({ label: "toolTokens", value: "2" });
  });

  it("says when it finished, or that it still runs, or that it was not recorded", () => {
    expect(fact(callDetailView(detail(), en), "finished")?.value).toContain("2026");
    const running = detail({ status: "running", finishedAt: null, durationMs: null });
    expect(fact(callDetailView(running, en), "finished")?.value).toBe("Still running");
    const lost = detail({ status: "interrupted", finishedAt: null });
    expect(fact(callDetailView(lost, en), "finished")?.value).toBe("Not recorded");
  });

  it("adds the stored code of a failure only when the table shows it in words", () => {
    const keyed = callDetailView(detail({ status: "failed", error: "errors.common.timeout" }), en);
    expect(fact(keyed, "errorCode")?.value).toBe("errors.common.timeout");
    const plain = callDetailView(detail({ status: "failed", error: "connection reset" }), en);
    expect(fact(plain, "errorCode")).toBeUndefined();
  });

  it("lists the stored prompt and answer only as main returns them, and says what is absent", () => {
    const none = callDetailView(detail(), en);
    expect(none.input).toBeNull();
    expect(none.output).toBeNull();
    expect(none.textNotes).toEqual([en("diagnostics.detail.text.none")]);

    const both = callDetailView(detail({ input: "p", output: "a", hasPayload: true }), en);
    expect(both.input?.text).toBe("p");
    expect(both.output?.text).toBe("a");
    expect(both.textNotes).toEqual([]);

    const running = callDetailView(detail({ status: "running", input: "p" }), en);
    expect(running.textNotes).toEqual([en("diagnostics.detail.text.noAnswerRunning")]);
    const failed = callDetailView(detail({ status: "failed", input: "p" }), en);
    expect(failed.textNotes).toEqual([en("diagnostics.detail.text.noAnswerEnded")]);
    const kept = callDetailView(detail({ input: "p" }), en);
    expect(kept.textNotes).toEqual([en("diagnostics.detail.text.noAnswerKept")]);
    const noPrompt = callDetailView(detail({ output: "a" }), en);
    expect(noPrompt.textNotes).toEqual([en("diagnostics.detail.text.noPrompt")]);
  });

  it("puts only the technical data the call has under Technical data", () => {
    expect(callDetailView(detail(), en).technical).toEqual([]);
    const view = callDetailView(
      detail({ context: { origin: "job" }, parameters: { temperature: 0.2 }, details: {} }),
      en
    );
    expect(view.technical.map((block) => block.id)).toEqual(["context", "parameters"]);
    expect(view.technical[1]?.payload.text).toContain('"temperature": 0.2');
  });

  it("lists the sources with their ids", () => {
    const view = callDetailView(
      detail({ sources: [{ id: "70000000-0000-4000-8000-000000000001", title: "Streets" }] }),
      en
    );
    expect(view.sources).toEqual([
      { id: "70000000-0000-4000-8000-000000000001", title: "Streets" }
    ]);
  });
});

describe("the cost and the open row", () => {
  it("says a cost in dollars with the digits a fraction of a cent needs", () => {
    expect(formatCost(0, "en")).toBe("$0.00");
    expect(formatCost(1.5, "en")).toBe("$1.50");
    expect(formatCost(0.0042, "en")).toBe("$0.0042");
    expect(formatCost(0.000_004_2, "en")).toBe("$0.000004");
  });

  it("keeps a call open only while it is listed", () => {
    const listed = [{ id: "a" }, { id: "b" }];
    expect(openCallAfter("a", listed)).toBe("a");
    expect(openCallAfter("c", listed)).toBeNull();
    expect(openCallAfter(null, listed)).toBeNull();
  });
});
