import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AiService } from "./ai-service.js";
import { buildFigureDescriptionPrompt, createFigureDescriber } from "./figure-describer.js";

const figures = {
  maxDescriptions: 40,
  concurrency: 3,
  maxOutputTokens: 900,
  callTimeoutMs: 120_000,
  maxDescriptionChars: 1_600,
  maxTextChars: 1_200
};

let root: string;
let picture: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "memora-figures-"));
  picture = join(root, "crops-1", "picture-00000.png");
  await mkdir(join(root, "crops-1"), { recursive: true });
  await writeFile(picture, "png-bytes");
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function fakeAi(
  route: { locality: "local" | "remote"; provider: string } | null,
  answer: () => Promise<{ output: unknown }> = async () => ({ output: "A flowchart." })
) {
  const runImageTask = vi.fn(answer);
  const ai = {
    taskRouteModel: vi.fn(async () =>
      route ? { ...route, modelId: "gpt-5.6-luna", lane: "remote" } : null
    ),
    runImageTask
  } as unknown as AiService;
  return { ai, runImageTask };
}

function describer(ai: AiService | null, language = "pt-BR") {
  return createFigureDescriber({
    getAi: () => ai,
    getContentLanguage: async () => language,
    conversionDirectory: root,
    figures
  });
}

const figure = () => ({
  imagePath: picture,
  label: "flow_chart",
  caption: "Figure 3: Flowchart.",
  text: "Integral Forms\nBn1 = Bn2"
});

describe("the figure describer", () => {
  it("titles the notes in the content language and describes nothing without an image-reading writer", async () => {
    for (const ai of [
      null,
      fakeAi(null).ai,
      fakeAi({ locality: "local", provider: "local" }).ai,
      fakeAi({ locality: "remote", provider: "openai-decisions" }).ai
    ]) {
      const begun = await describer(ai).begin({ data: new Uint8Array() });
      expect(begun.titles).toEqual({
        description: "Descrição da figura (gerada por IA)",
        text: "Texto da figura"
      });
      expect(begun.describe).toBeNull();
      expect(begun.writer).toBeNull();
    }
  });

  it("sends each picture with its prompt to the quality writer, P1 for the person", async () => {
    const { ai, runImageTask } = fakeAi({ locality: "remote", provider: "openai-codex" });
    const begun = await describer(ai, "en").begin({ data: new Uint8Array() });
    expect(begun.titles.description).toBe("Figure description (AI-generated)");
    expect(begun.writer).toEqual({
      provider: "openai-codex",
      modelId: "gpt-5.6-luna",
      operation: "figure_description"
    });
    expect(await begun.describe!(figure())).toEqual({ kind: "description", text: "A flowchart." });
    const [task, input, context, , limits] = runImageTask.mock.calls[0] as unknown as [
      string,
      { text: string; images: Array<{ mediaType: string; base64: string }> },
      Record<string, unknown>,
      AbortSignal,
      { maxOutputTokens: number }
    ];
    expect(task).toBe("text-generation");
    expect(input.text).toBe(buildFigureDescriptionPrompt(figure()));
    expect(input.text).toContain("flow chart");
    expect(input.text).toContain("Figure 3: Flowchart.");
    expect(input.text).toContain("Integral Forms · Bn1 = Bn2");
    expect(input.images).toEqual([
      { mediaType: "image/png", base64: Buffer.from("png-bytes").toString("base64") }
    ]);
    expect(context).toMatchObject({
      operation: "figure_description",
      workloadClass: "write-quality",
      origin: "import",
      priority: "P1",
      budgetClass: "user"
    });
    expect(limits).toEqual({ maxOutputTokens: 900 });
  });

  it("reads no file outside the conversion folder", async () => {
    const { ai, runImageTask } = fakeAi({ locality: "remote", provider: "openai-codex" });
    const begun = await describer(ai).begin({ data: new Uint8Array() });
    expect(await begun.describe!({ ...figure(), imagePath: join(root, "..", "x.png") })).toEqual({
      kind: "failed"
    });
    expect(runImageTask).not.toHaveBeenCalled();
  });

  it("stops on a refusal that holds for the next picture, and only skips one on another failure", async () => {
    const cases: Array<[Error, string]> = [
      [Object.assign(new Error("Unauthorized"), { status: 401 }), "unavailable"],
      [Object.assign(new Error("Too many"), { status: 429 }), "unavailable"],
      [new Error("errors.ai.noCompatibleModel"), "unavailable"],
      [Object.assign(new Error("Bad gateway"), { status: 502 }), "failed"],
      [new Error("socket hang up"), "failed"]
    ];
    for (const [error, kind] of cases) {
      const { ai } = fakeAi({ locality: "remote", provider: "openai-codex" }, async () => {
        throw error;
      });
      const begun = await describer(ai).begin({ data: new Uint8Array() });
      expect(await begun.describe!(figure())).toEqual({ kind });
    }
    const { ai } = fakeAi({ locality: "remote", provider: "openai-codex" }, async () => ({
      output: "  "
    }));
    const begun = await describer(ai).begin({ data: new Uint8Array() });
    expect(await begun.describe!(figure())).toEqual({ kind: "failed" });
  });
});
