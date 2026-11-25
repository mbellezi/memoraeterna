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

  it("shows a string byte for byte, also when it holds JSON (it is what main returned)", () => {
    // Keys out of order, a number a double cannot hold, duplicate keys, a code fence, odd spacing:
    // none of it is rewritten.
    for (const text of [
      '{"2":"b","1":"a"}',
      '{"big":12345678901234567890,"small":1.0}',
      '{"a":1,"a":2}',
      '```json\n{"a":1}\n```',
      '{ "a" :   1 }',
      "[1,2,\n3]",
      '  {"a":1}  '
    ])
      expect(payloadOf(text)).toEqual({ text, format: "text" });
    expect(payloadOf("Resuma o texto.")).toEqual({ text: "Resuma o texto.", format: "text" });
    expect(payloadOf("{ not json")).toEqual({ text: "{ not json", format: "text" });
  });

  it("pretty-prints only a value main returned as a structure (its jsonb)", () => {
    expect(payloadOf({ a: 1 })).toEqual({ text: '{\n  "a": 1\n}', format: "json" });
    expect(payloadOf([1, 2])).toEqual({ text: "[\n  1,\n  2\n]", format: "json" });
    expect(payloadOf(12)).toEqual({ text: "12", format: "json" });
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
    [...view.call, ...view.usage, ...view.technicalFacts].find((entry) => entry.id === id);
  const ids = (facts: { id: string }[]) => facts.map((entry) => entry.id);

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
    expect(fact(view, "job")?.value).toBe("write-fast");
    expect(fact(view, "model")?.value).toBe("gpt-5.6-luna");
    expect(fact(view, "duration")?.value).toBe("1,2 s");
    expect(fact(view, "inputTokens")?.value).toBe("1.200");
    expect(fact(view, "totalTokens")?.value).toBe("1.840");
    expect(fact(view, "cost")?.value).toContain("0,0042");
    expect(fact(view, "started")?.label).toBe("Início");
    expect(fact(view, "runtime")?.label).toBe("Onde rodou");
    expect(view.usageNote).toBeNull();
  });

  it("puts identifiers and internals in one place, under Technical data, and nothing else there", () => {
    const view = callDetailView(
      detail({
        aiTaskRunId: "80000000-0000-4000-8000-000000000001",
        profileId: "default",
        provider: "openai-codex",
        sources: [{ id: "70000000-0000-4000-8000-000000000001", title: "Streets" }],
        status: "failed",
        error: "errors.common.timeout"
      }),
      en
    );
    expect(ids(view.technicalFacts)).toEqual([
      "id",
      "audit",
      "stage",
      "profile",
      "providerValue",
      "runtimeValue",
      "source-70000000-0000-4000-8000-000000000001",
      "errorCode"
    ]);
    expect(fact(view, "audit")?.value).toBe("80000000-0000-4000-8000-000000000001");
    expect(fact(view, "errorCode")?.value).toBe("errors.common.timeout");
    for (const internal of ["id", "audit", "stage", "profile", "errorCode"])
      expect(view.call.some((entry) => entry.id === internal)).toBe(false);
  });

  it("says where it ran and which provider in words, keeping the recorded value under Technical data", () => {
    const remote = callDetailView(detail({ provider: "openai-codex", runtime: "remote" }), ptBR);
    expect(fact(remote, "runtime")?.value).toBe("Na nuvem");
    expect(fact(remote, "provider")?.value).toBe("Assinatura ChatGPT");
    expect(fact(remote, "runtimeValue")?.value).toBe("remote");
    expect(fact(remote, "providerValue")?.value).toBe("openai-codex");
    for (const runtime of ["mlx", "gguf", "local", "sidecar"])
      expect(fact(callDetailView(detail({ runtime }), ptBR), "runtime")?.value).toBe("Neste Mac");
    // Anything main is not known to send is shown as it is, once.
    const unknown = callDetailView(detail({ provider: "acme", runtime: "quantum" }), ptBR);
    expect(fact(unknown, "runtime")?.value).toBe("quantum");
    expect(fact(unknown, "provider")?.value).toBe("acme");
    expect(fact(unknown, "runtimeValue")).toBeUndefined();
    expect(fact(unknown, "providerValue")).toBeUndefined();
  });

  it("says one fact once: the job once when the operation and the job type are one name", () => {
    expect(ids(callDetailView(detail(), en).call)).toContain("job");
    const same = callDetailView(detail(), en);
    expect(ids(same.call)).not.toContain("operation");
    expect(ids(same.call)).not.toContain("taskType");
    const apart = callDetailView(
      detail({ operation: "local_model_test", taskType: "reranking" }),
      en
    );
    expect(ids(apart.call)).toEqual(expect.arrayContaining(["operation", "taskType"]));
    expect(ids(apart.call)).not.toContain("job");
    const bare = callDetailView(detail({ taskType: null }), en);
    expect(fact(bare, "job")?.value).toBe("write-fast");
  });

  it("leaves out a fact main did not return instead of writing that it is missing", () => {
    const view = callDetailView(
      detail({
        modelId: null,
        provider: null,
        runtime: null,
        durationMs: null,
        finishedAt: null,
        costEstimate: null,
        tokenUsage: {}
      }),
      en
    );
    expect(ids(view.call)).toEqual(["started", "job"]);
    expect(view.usage).toEqual([]);
    const text = JSON.stringify([view.call, view.usage, view.technicalFacts]);
    expect(text).not.toMatch(/Not recorded|Not reported|null|undefined/u);
    // A reported zero is a zero.
    const free = callDetailView(detail({ costEstimate: 0, tokenUsage: { totalTokens: 0 } }), en);
    expect(fact(free, "cost")?.value).toBe("$0.00");
    expect(fact(free, "totalTokens")?.value).toBe("0");
  });

  it('says "not yet" once for the usage of a call that still runs, and the person\'s words in pt-BR', () => {
    const running = detail({
      status: "running",
      finishedAt: null,
      durationMs: null,
      tokenUsage: {},
      costEstimate: null
    });
    const view = callDetailView(running, en);
    expect(view.usage.map((entry) => [entry.id, entry.label, entry.value])).toEqual([
      ["usagePending", "Tokens and cost", "Not yet"]
    ]);
    expect(callDetailView(running, ptBR).usage[0]?.value).toBe("Ainda não");
    // Nothing says "not yet" for a call that ended without usage, and a running call that has some shows it.
    expect(callDetailView(detail(), en).usage).toEqual([]);
    const partial = callDetailView({ ...running, tokenUsage: { inputTokens: 5 } }, en);
    expect(ids(partial.usage)).toEqual(["inputTokens"]);
  });

  it("explains the parts of the total only when a part is shown, and keeps a count it does not know by its name", () => {
    const view = callDetailView(
      detail({ tokenUsage: { totalTokens: 10, cachedInputTokens: 4, toolTokens: 2 } }),
      en
    );
    expect(view.usageNote).toContain("already counted in the total");
    expect(fact(view, "toolTokens")).toMatchObject({ label: "toolTokens", value: "2" });
  });

  it("shows the end only when it is known and differs from the start at the precision shown", () => {
    const at = (second: number, ms = 0) => new Date(2026, 10, 12, 10, 42, second, ms).toISOString();
    const apart = callDetailView(
      detail({ startedAt: at(3, 200), finishedAt: at(4, 440), durationMs: 1_240 }),
      en
    );
    expect(fact(apart, "started")?.value).toContain("10:42:03");
    expect(fact(apart, "finished")?.value).toContain("10:42:04");
    // The same second: the duration says the rest.
    const quick = callDetailView(
      detail({ startedAt: at(3, 100), finishedAt: at(3, 138), durationMs: 38 }),
      en
    );
    expect(fact(quick, "finished")).toBeUndefined();
    expect(fact(quick, "duration")?.value).toBe("38 ms");
    const running = detail({ status: "running", finishedAt: null, durationMs: null });
    expect(fact(callDetailView(running, en), "finished")).toBeUndefined();
  });

  it("gives a failure the message the table row shows, and keeps the raw code for Technical data", () => {
    const keyed = callDetailView(detail({ status: "failed", error: "errors.common.timeout" }), en);
    expect(fact(keyed, "message")?.value).toBe(en("errors.common.timeout"));
    expect(fact(keyed, "message")?.label).toBe("Reason");
    expect(view_has(keyed.call, "errorCode")).toBe(false);
    expect(fact(keyed, "errorCode")?.value).toBe("errors.common.timeout");
    // A text that is no message key is its own message: the code is not repeated.
    const plain = callDetailView(detail({ status: "failed", error: "connection reset" }), en);
    expect(fact(plain, "message")?.value).toBe("connection reset");
    expect(fact(plain, "errorCode")).toBeUndefined();
    // A call that did not fail has no message.
    expect(fact(callDetailView(detail(), en), "message")).toBeUndefined();
  });

  it("lists the stored prompt and answer only as main returns them, and says what is absent", () => {
    const none = callDetailView(detail(), en);
    expect(none.input).toBeNull();
    expect(none.output).toBeNull();
    expect(none.textKept).toBeNull();
    expect(none.textNotes).toEqual([en("diagnostics.detail.text.none")]);

    const both = callDetailView(detail({ input: "p", output: "a", hasPayload: true }), en);
    expect(both.input?.text).toBe("p");
    expect(both.output?.text).toBe("a");
    expect(both.textKept).toBe(en("diagnostics.detail.text.kept"));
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

  it("says of a call with no text what is true of both ways it can have none: not kept, not recoverable, and how to keep it", () => {
    // A payload prune and a call made with the switch off both reach the renderer as input and output null.
    const note = callDetailView(detail(), ptBR).textNotes[0] ?? "";
    expect(note).not.toMatch(/não foram guardados|não foi guardado/u);
    expect(note).toContain("não está guardado");
    expect(note).toContain("não dá para recuperá-lo");
    expect(note).toContain("“Prompts e respostas completos” ligado");
    expect(note).toContain("nesta página");
    expect(note).not.toContain("Avançado");
    expect(note).toContain("“Apagar registros antigos…”");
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

  it("lists the sources by title, with their ids under Technical data", () => {
    const view = callDetailView(
      detail({ sources: [{ id: "70000000-0000-4000-8000-000000000001", title: "Streets" }] }),
      en
    );
    expect(view.sources).toEqual([
      { id: "70000000-0000-4000-8000-000000000001", title: "Streets" }
    ]);
    expect(fact(view, "source-70000000-0000-4000-8000-000000000001")?.label).toBe("Source id");
  });
});

const view_has = (facts: { id: string }[], id: string) => facts.some((entry) => entry.id === id);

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
