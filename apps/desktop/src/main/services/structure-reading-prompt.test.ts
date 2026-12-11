import {
  renderStructurePrompt,
  STRUCTURE_PROMPT_INSTRUCTIONS,
  structureReadingEvidence
} from "@app/conversion";
import { promptDefinition, STRUCTURE_PROMPT_INSTRUCTIONS as domainInstructions } from "@app/domain";
import { describe, expect, it, vi } from "vitest";

import { structureProposalOperation } from "./ai-task-parameters.js";
import {
  defaultPromptPin,
  promptAudit,
  withOutputLanguageInstruction,
  withPromptPin
} from "./prompt-runtime.js";
import {
  buildStructureProposalPrompt,
  proposeStructureReading,
  renderStructureReadingPrompt,
  structureReadingPromptId,
  structureSheetBegin
} from "./structure-proposal-writer.js";

/** A synthetic paper: two headings, a title with characters a template would read as markup. */
const markdown = [
  "# 1 Introduction",
  "",
  "Retrieval with feedback improved recall in a fictional study of forty readers.",
  "",
  "# 2 Method %evidence_sheet% and 100% of {braces}",
  "",
  "Forty fictional readers practised twice a week for a month and were tested later."
].join("\n");
const meta = {
  kind: "paper" as const,
  format: "pdf",
  title: 'A "fictional" study %document_header%',
  language: "en"
};
const reading = structureReadingEvidence({
  markdown,
  blocks: [],
  nav: null,
  detected: [],
  meta
});
const sheet = { documentHeader: reading.sheet.document, evidenceSheet: reading.sheet.lines };

const answer = {
  divisions: [
    { line: 1, level: 1, kind: "section", unit: true },
    { line: 2, level: 1, kind: "section", unit: true }
  ],
  confidence: "high",
  note: "Two sections."
};
const result = {
  output: answer,
  taskType: "structured-output",
  providerId: "openai-codex",
  modelId: "gpt-test",
  runtime: "remote",
  durationMs: 10,
  inputTokens: 900,
  outputTokens: 80,
  schemaMode: "strict",
  profileId: "p",
  aiTaskRunId: "run-1",
  outputLanguage: "en"
};

describe("the catalog prompt structure.propose", () => {
  it("is registered with its two typed variables, as a structured-output prompt", () => {
    const definition = promptDefinition(structureReadingPromptId);
    expect(definition.task).toBe("structured-output");
    expect(definition.category).toEqual(["structure"]);
    expect(definition.variables.map((variable) => variable.key).sort()).toEqual([
      "document_header",
      "evidence_sheet"
    ]);
    for (const variable of definition.variables) {
      expect(variable.valueType).toBe("text");
      expect(variable.sensitivity).toBe("source_content");
      expect(JSON.stringify(variable.description)).not.toMatch(/missing/u);
    }
    expect(JSON.stringify(definition.title)).not.toMatch(/missing/u);
    expect(JSON.stringify(definition.purpose)).not.toMatch(/missing/u);
  });

  it("holds the instructions the lab measured, one text for both", () => {
    expect(STRUCTURE_PROMPT_INSTRUCTIONS).toBe(domainInstructions);
    const body = promptDefinition(structureReadingPromptId).fields.find((f) => f.id === "body")!;
    expect(body.template.startsWith(`${STRUCTURE_PROMPT_INSTRUCTIONS}\n\n`)).toBe(true);
  });

  it("renders byte for byte what the lab sent for the same document", () => {
    const lab = renderStructurePrompt(reading.evidence, meta);
    expect(lab.sheet).toBe(reading.sheet.sheet);
    expect(withPromptPin(defaultPromptPin(), () => renderStructureReadingPrompt(sheet))).toBe(
      buildStructureProposalPrompt(lab.instructions, lab.sheet)
    );
  });

  it("differs from what the lab sent only by the output language the note is asked in", () => {
    const lab = renderStructurePrompt(reading.evidence, meta);
    const { app, measured } = withPromptPin(defaultPromptPin(), () => ({
      // AiService composes the language instruction before the prompt: the app's content language…
      app: withOutputLanguageInstruction(renderStructureReadingPrompt(sheet), "pt-BR"),
      // …where the lab's measurement asked for English.
      measured: withOutputLanguageInstruction(
        buildStructureProposalPrompt(lab.instructions, lab.sheet),
        "en"
      )
    }));
    expect(app).not.toBe(measured);
    expect(app.replace("Brazilian Portuguese", "English")).toBe(measured);
  });

  it("keeps variable-like document text literal and records the composition", () => {
    const { prompt, audit } = withPromptPin(defaultPromptPin(), () => {
      const rendered = renderStructureReadingPrompt(sheet);
      return { prompt: rendered, audit: promptAudit(rendered) };
    });
    expect(prompt).toContain("%document_header%");
    expect(prompt).toContain("%evidence_sheet%");
    expect(prompt).toContain("100% of {braces}");
    expect(audit.map((snapshot) => snapshot.promptId)).toContain(structureReadingPromptId);
  });
});

describe("proposeStructureReading", () => {
  it("sends the rendered prompt once, as the import's user-started call on the writing class", async () => {
    const ai = { runDefaultTask: vi.fn(async () => result as never) };
    const outcome = await withPromptPin(defaultPromptPin(), () =>
      proposeStructureReading(ai, sheet, { sourceItemIds: ["s-1"] })
    );
    expect(outcome.ok).toBe(true);
    expect(ai.runDefaultTask).toHaveBeenCalledTimes(1);
    const [task, input, context, , limits] = ai.runDefaultTask.mock.calls[0] as unknown as [
      string,
      string,
      Record<string, unknown>,
      AbortSignal | undefined,
      { maxOutputTokens: number }
    ];
    expect(task).toBe("structured-output");
    expect(input).toBe(renderStructureReadingPrompt(sheet));
    expect(context).toMatchObject({
      operation: structureProposalOperation,
      workloadClass: "write-fast",
      priority: "P1",
      budgetClass: "user",
      origin: "import",
      contentLanguage: "en",
      sourceItemIds: ["s-1"]
    });
    expect(context.promptVersion).toBeUndefined();
    expect(
      (context.promptCompositions as Array<{ promptId: string }>).map((c) => c.promptId)
    ).toContain(structureReadingPromptId);
    expect(limits.maxOutputTokens).toBeGreaterThan(0);
  });

  it("asks for the note in the language the caller states (the app's content language)", async () => {
    const ai = { runDefaultTask: vi.fn(async () => result as never) };
    await withPromptPin(defaultPromptPin(), () =>
      proposeStructureReading(ai, sheet, { contentLanguage: "pt-BR" })
    );
    const [, input, context] = ai.runDefaultTask.mock.calls[0] as unknown as [
      string,
      string,
      Record<string, unknown>
    ];
    expect(context.contentLanguage).toBe("pt-BR");
    // The prompt itself is the catalog's, unchanged: AiService adds the language instruction.
    expect(input).toBe(
      withPromptPin(defaultPromptPin(), () => renderStructureReadingPrompt(sheet))
    );
  });

  it("refuses before any call a sheet over the request's bound, an empty one, or one with a delimiter line", async () => {
    const ai = { runDefaultTask: vi.fn(async () => result as never) };
    const over = await proposeStructureReading(ai, {
      documentHeader: sheet.documentHeader,
      evidenceSheet: `${"x".repeat(70_000)}\n`
    });
    expect(over).toMatchObject({ ok: false, reason: "oversized", usage: null });
    const empty = await proposeStructureReading(ai, { ...sheet, evidenceSheet: "\n" });
    expect(empty).toMatchObject({ ok: false, reason: "oversized" });
    const delimited = await proposeStructureReading(ai, {
      ...sheet,
      evidenceSheet: `${sheet.evidenceSheet}${structureSheetBegin}\n`
    });
    expect(delimited).toMatchObject({ ok: false, reason: "sheet_delimiter" });
    expect(ai.runDefaultTask).not.toHaveBeenCalled();
  });

  it("refuses a prompt revision that no longer carries the sheet", async () => {
    const ai = { runDefaultTask: vi.fn(async () => result as never) };
    const pin = defaultPromptPin();
    const edited = {
      ...pin,
      entries: pin.entries.map((entry) =>
        entry.id === structureReadingPromptId
          ? { ...entry, fields: { ...entry.fields, body: "Choose divisions. %document_header%" } }
          : entry
      )
    };
    const outcome = await withPromptPin(edited, () => proposeStructureReading(ai, sheet));
    expect(outcome).toMatchObject({ ok: false, reason: "prompt_invalid" });
    expect(ai.runDefaultTask).not.toHaveBeenCalled();
  });

  it("rejects when the caller's signal aborts the call", async () => {
    const controller = new AbortController();
    const ai = {
      runDefaultTask: vi.fn(async () => {
        controller.abort();
        throw new Error("aborted");
      })
    };
    await expect(proposeStructureReading(ai, sheet, { signal: controller.signal })).rejects.toThrow(
      "aborted"
    );
  });
});
