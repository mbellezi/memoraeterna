import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import {
  renderPromptTemplate,
  validatePromptGraph,
  promptDefinitions,
  promptDefinition,
  PromptVariableSchema,
  PromptDefinitionSchema,
  promptVariablesUsed,
  PromptTemplateError,
  promptCandidate
} from "@app/domain";
import {
  defaultPromptPin,
  withPromptPin,
  renderPrompt,
  promptAudit,
  promptFingerprint,
  promptPinWithCandidate,
  embeddingPromptIdentity,
  legacyStagePromptFingerprints,
  stagePromptFingerprints,
  windowedGraphPromptIds
} from "./prompt-runtime.js";
import {
  defaultIngestionConfig,
  ingestionConfigForRun,
  type IngestionConfig
} from "../config/ingestion-levers.js";

// 0.18 s for the file alone; the default five seconds failed it in three builders' runs under load.
vi.setConfig({ testTimeout: 30_000 });
const locales = {
  en: "Synthetic input",
  "pt-BR": "Entrada sintética",
  it: "Input sintetico",
  fr: "Entrée synthétique",
  es: "Entrada sintética"
};
const variables = [
  ["question", "text", true, null],
  ["max_sections", "integer", true, null],
  ["related_knowledge", "list", false, "[]"]
].map(([key, valueType, required, emptyRepresentation]) =>
  PromptVariableSchema.parse({
    key,
    description: locales,
    valueType,
    scope: "run",
    required,
    originResolver: key,
    example: valueType === "integer" ? 3 : valueType === "list" ? [] : "Synthetic question",
    sensitivity: "source_content",
    serialization: valueType === "list" ? "json" : "text",
    applicablePromptIds: ["sample"],
    emptyRepresentation
  })
);
describe("prompt catalog deterministic renderer", () => {
  const cases = JSON.parse(
    readFileSync(
      new URL(
        "../../../../../scripts/fixtures/automatic-wiki/prompt-variables.json",
        import.meta.url
      ),
      "utf8"
    )
  ) as Array<{
    case: string;
    template: string;
    values: Record<string, unknown>;
    expected?: string;
    error?: string;
    requiredContracts?: string[];
    fragments?: Record<string, string[]>;
  }>;
  for (const fixture of cases)
    it(fixture.case, () => {
      const run = () => {
        validatePromptGraph(fixture.fragments ?? {});
        return renderPromptTemplate(
          fixture.template,
          variables,
          fixture.values,
          fixture.requiredContracts
        );
      };
      if (fixture.error) {
        try {
          run();
          throw new Error("Expected failure");
        } catch (e) {
          expect(e).toBeInstanceOf(PromptTemplateError);
          expect((e as PromptTemplateError).code).toBe(fixture.error);
        }
      } else expect(run()).toBe(fixture.expected);
    });
  it("validates every definition, declared variable, localized description and actual field token", () => {
    expect(new Set(promptDefinitions.map((d) => d.id)).size).toBe(promptDefinitions.length);
    for (const d of promptDefinitions) {
      for (const metadata of [d.title, d.purpose, ...d.variables.map((v) => v.description)])
        for (const value of Object.values(metadata)) {
          expect(value).not.toContain("[[missing:");
          expect(value).not.toContain("promptCatalogMetadata.");
        }
      expect(PromptDefinitionSchema.safeParse(d).success, d.id).toBe(true);
      for (const f of d.fields) {
        expect(
          promptVariablesUsed(f.template).every((key) => d.variables.some((v) => v.key === key)),
          `${d.id}:${f.id}`
        ).toBe(true);
      }
      for (const v of d.variables)
        for (const value of Object.values(v.description))
          expect(value).not.toContain("promptCatalogMetadata.");
    }
    validatePromptGraph(Object.fromEntries(promptDefinitions.map((d) => [d.id, d.fragmentIds])));
  });
  it("renders structured data once and rejects removing enforced contracts in every structured family", () => {
    const pin = defaultPromptPin();
    for (const d of promptDefinitions.filter((d) =>
      d.fields.some((f) => f.requiredContractIds.length)
    )) {
      const entry = pin.entries.find((e) => e.id === d.id)!;
      entry.fields.body = "No output contract";
      expect(() => withPromptPin(pin, () => renderPrompt(d.id, {})), d.id).toThrow(
        "prompts.errors.missing_contract"
      );
    }
    const d = promptDefinition("graph.relation_identity");
    expect(d.variables.find((v) => v.key === "candidates")).toMatchObject({
      valueType: "object",
      serialization: "json"
    });
  });
  it("pins exact revisions across activations and keeps provenance isolated for identical text", async () => {
    const a = defaultPromptPin(),
      b = defaultPromptPin();
    b.entries
      .find((e) => e.id === "summary.reduce")!
      .revisions.push({ id: "summary.reduce", revisionId: "different-revision" });
    let release!: () => void;
    const wait = new Promise<void>((r) => (release = r));
    const first = withPromptPin(a, async () => {
      const input = renderPrompt("summary.reduce", { partial_summaries: "Synthetic text" });
      await wait;
      return promptAudit(input);
    });
    const second = withPromptPin(b, () => {
      const input = renderPrompt("summary.reduce", { partial_summaries: "Synthetic text" });
      for (let i = 0; i < 5000; i++) renderPrompt("embedding.query", { query: String(i) });
      return promptAudit(input);
    });
    release();
    expect((await first)[0]!.revisions.some((r) => r.revisionId === "different-revision")).toBe(
      false
    );
    expect(second[0]!.revisions.some((r) => r.revisionId === "different-revision")).toBe(true);
  });
  it("keeps shipped embedding identity and ignores unrelated generative edits, but changes compatible spaces for real input edits", () => {
    const pin = defaultPromptPin();
    expect(embeddingPromptIdentity(pin)).toBeNull();
    const original = stagePromptFingerprints(pin);
    pin.entries.find((e) => e.id === "shared.output_language")!.fields.body +=
      " Use concise sentences.";
    expect(embeddingPromptIdentity(pin)).toBeNull();
    expect(stagePromptFingerprints(pin).embedding).toBe(original.embedding);
    expect(stagePromptFingerprints(pin).summarization).not.toBe(original.summarization);
    pin.entries.find((e) => e.id === "embedding.query_instruction")!.fields.body +=
      " Prioritize exact definitions.";
    expect(embeddingPromptIdentity(pin)).toMatch(/^[a-f0-9]{64}$/);
  });
});

/**
 * The knowledgeGraph stage fingerprints of 237691b0, before the windowed extraction's two prompts
 * were registered (F6 D15, T183 review FP-1). Every graph receipt and ingestion run stores this
 * value and the reuse decision compares it, so neither lever may move it: the window prompts are
 * left out of the family (`windowedGraphPromptIds`) and fingerprinted in the receipt's window block.
 */
describe("the knowledgeGraph stage fingerprints with the windowed extraction's prompts registered", () => {
  const today = {
    codexOrUnset: "edc237587c832f87148212c62cbf883ce2acae6d4a3ee4e8e8cc7c05aa84f627",
    otherProvider: "e855fbd201ccc92c4a77d9338f87d5816bf69ac042b4e266e5cf55305cb89a94",
    legacy: "766fec8c060f644ee615f7a81bcf0723ffdc02b2f9a811ee7ecb942c25f1ac8d",
    legacyOtherProvider: "a554f365d27603e5c6d878f7c97fdf2b64fd2d539bee193b03c1a4da381b7859"
  };
  const levers: Record<string, IngestionConfig> = {
    off: defaultIngestionConfig,
    on: ingestionConfigForRun({ MEMORA_GRAPH_WINDOW: "10500" }, { isPackaged: false })
  };

  it.each(Object.keys(levers))("keeps today's five values with the levers %s", (arm) => {
    expect(levers[arm]!.levers.windowedExtraction.enabled).toBe(arm === "on");
    const pin = defaultPromptPin();
    expect(stagePromptFingerprints(pin).knowledgeGraph).toBe(today.codexOrUnset);
    expect(stagePromptFingerprints(pin, false, ["openai-codex"]).knowledgeGraph).toBe(
      today.codexOrUnset
    );
    expect(stagePromptFingerprints(pin, false, "local").knowledgeGraph).toBe(today.otherProvider);
    expect(legacyStagePromptFingerprints().knowledgeGraph).toBe(today.legacy);
    expect(
      legacyStagePromptFingerprints({ "knowledge-graph-generation": "local" }).knowledgeGraph
    ).toBe(today.legacyOtherProvider);
  });

  it("registers the window prompts and fingerprints them apart from the stage", () => {
    const ids = promptDefinitions.map((definition) => definition.id);
    for (const id of windowedGraphPromptIds) expect(ids).toContain(id);
    const pin = defaultPromptPin();
    const graphIds = ids.filter((id) => id.startsWith("graph."));
    expect(promptFingerprint(graphIds, pin)).not.toBe(today.codexOrUnset);
    expect(
      promptFingerprint(
        graphIds.filter((id) => !(windowedGraphPromptIds as readonly string[]).includes(id)),
        pin
      )
    ).toBe(today.codexOrUnset);
    expect(promptFingerprint(windowedGraphPromptIds, pin)).toMatch(/^[a-f0-9]{64}$/);
  });

  it("moves the stage on a batch prompt edit and leaves it on a window prompt edit", () => {
    const edit = (pin: ReturnType<typeof defaultPromptPin>, id: string) => {
      const fields = pin.entries.find((entry) => entry.id === id)!.fields;
      expect(typeof fields.body).toBe("string");
      fields.body += " Be brief.";
      return pin;
    };
    const pin = edit(defaultPromptPin(), "graph.source_chunks");
    expect(stagePromptFingerprints(pin).knowledgeGraph).not.toBe(today.codexOrUnset);
    const windowEdit = edit(defaultPromptPin(), "graph.source_window");
    // A window prompt edit leaves the stage alone; the receipt's window fingerprint records it.
    expect(stagePromptFingerprints(windowEdit).knowledgeGraph).toBe(today.codexOrUnset);
    expect(promptFingerprint(windowedGraphPromptIds, windowEdit)).not.toBe(
      promptFingerprint(windowedGraphPromptIds, defaultPromptPin())
    );
  });
});

it("only applicable provider wording changes artifact strategy fingerprints", () => {
  const old = defaultPromptPin(),
    next = defaultPromptPin();
  next.entries.find((e) => e.id === "shared.codex_adapter_instruction")!.fields.body +=
    " Extra provider guidance.";
  expect(stagePromptFingerprints(old, false, "local")).toEqual(
    stagePromptFingerprints(next, false, "local")
  );
  expect(stagePromptFingerprints(old, false, "openai-codex").summarization).not.toBe(
    stagePromptFingerprints(next, false, "openai-codex").summarization
  );
  expect(stagePromptFingerprints(old, false, "openai-codex").embedding).toBe(
    stagePromptFingerprints(next, false, "openai-codex").embedding
  );
});

it("every shipped field has usable typed synthetic examples", () => {
  for (const d of promptDefinitions) {
    const values = Object.fromEntries(d.variables.map((v) => [v.key, v.example]));
    expect(
      () => withPromptPin(defaultPromptPin(), () => renderPrompt(d.id, values)),
      d.id
    ).not.toThrow();
  }
});

it("a candidate revision replaces one prompt's wording in a pin and is audited as itself", () => {
  const base = defaultPromptPin();
  const pin = promptPinWithCandidate(base, "relations.type", "candidate-shipped-1");
  expect(pin.entries.filter((entry) => entry.id !== "relations.type")).toEqual(
    base.entries.filter((entry) => entry.id !== "relations.type")
  );
  const values = { relation_pairs: [{ p: "p1", a: "Synthetic A", b: "Synthetic B" }] };
  const render = (with_: typeof base) =>
    withPromptPin(with_, () => {
      const rendered = renderPrompt("relations.type", values);
      return { rendered, audit: promptAudit(rendered) };
    });
  const shipped = render(base);
  const candidate = render(pin);
  const previousNone = promptCandidate("relations.type", "candidate-shipped-1")
    .fields.body.split("\n")
    .find((line) => line.startsWith("- none:"))!;
  expect(candidate.rendered).not.toBe(shipped.rendered);
  expect(candidate.rendered).toContain(previousNone);
  expect(shipped.rendered).not.toContain(previousNone);
  expect(shipped.audit[0]?.revisions).toContainEqual({
    id: "relations.type",
    revisionId: "shipped-2"
  });
  expect(candidate.audit[0]?.promptId).toBe("relations.type");
  expect(candidate.audit[0]?.revisions).toContainEqual({
    id: "relations.type",
    revisionId: "candidate-shipped-1"
  });
  expect(promptFingerprint(["relations.type"], pin)).not.toBe(
    promptFingerprint(["relations.type"], base)
  );
  expect(() => promptPinWithCandidate(base, "relations.type", "candidate-missing")).toThrow(
    "prompts.errors.unknown"
  );
});
