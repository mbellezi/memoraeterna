import { createHash } from "node:crypto";

import { estimateImagesInputTokens, ocrFormulaFixture } from "@app/ai";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AiService } from "./ai-service.js";

const repository = vi.hoisted(() => ({
  getDefaultTask: vi.fn(),
  recordTaskRun: vi.fn(),
  listProfiles: vi.fn(),
  listProviders: vi.fn(),
  listProfileTasks: vi.fn(),
  listTaskRoutes: vi.fn(),
  setTaskRoute: vi.fn(),
  setProfileTask: vi.fn(),
  seedTaskRoute: vi.fn(),
  getRoutedLocalModelStatus: vi.fn()
}));
vi.mock("@app/db", async () => ({
  ...(await vi.importActual("@app/db")),
  createAiConfigRepository: () => repository,
  createLocalModelRepository: () => ({ findById: async () => null })
}));

const profileId = "00000000-0000-4000-8000-000000000001";
const sha256 = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const prompt = "Transcribe the formula.";
const input = { text: prompt, images: [ocrFormulaFixture] };
const context = {
  operation: "formula_ocr",
  workloadClass: "ocr" as const,
  priority: "P2" as const
};

const selection = (routeKey: string, provider = "openai-codex") => ({
  routeKey,
  profileId,
  providerConfigId: "provider-1",
  localModelId: null,
  provider,
  modelId: "gpt-test",
  runtime: "remote",
  revision: null,
  repository: null,
  quantization: null,
  baseUrl: null,
  credentialRef: null,
  managedPath: null,
  parameters: {},
  modelDefaultParameters: {},
  providerMetadata: {},
  outputLanguage: "ui",
  requiredCapabilities: ["text-generation", "structured-output"]
});

/** A service whose routed remote model (of `providerId`) answers every call with LaTeX. */
function routedService(providerId = "openai-codex") {
  const ai = new AiService({
    userDataPath: "/tmp/ai-image-task-tests",
    getPool: () => ({}) as never,
    workspaceRoot: "/tmp",
    resourcesPath: "/tmp",
    isPackaged: false
  });
  const run = vi.fn(async (request: { taskType: string }) => ({
    taskType: request.taskType,
    output: "h'(M) = \\frac{\\partial h(MN)}{\\partial M}",
    providerId,
    modelId: "gpt-test",
    runtime: "remote",
    durationMs: 1
  }));
  const adapter = {
    describe: () => ({
      providerId,
      modelId: "gpt-test",
      runtime: "remote",
      capabilities: ["text-generation", "structured-output"],
      parameterCapabilities: {}
    }),
    canHandle: () => true,
    run
  };
  const internals = ai as unknown as {
    createAdapter: () => Promise<unknown>;
    registerAdapter: (adapter: unknown) => unknown;
  };
  vi.spyOn(internals, "createAdapter").mockImplementation(async () =>
    internals.registerAdapter(adapter)
  );
  return { ai, run };
}

beforeEach(() => {
  for (const mock of Object.values(repository)) mock.mockReset();
  repository.listProfiles.mockResolvedValue([]);
  repository.listProfileTasks.mockResolvedValue([]);
  repository.listTaskRoutes.mockResolvedValue([]);
  repository.seedTaskRoute.mockResolvedValue(true);
  repository.recordTaskRun.mockResolvedValue("run-id");
  repository.getRoutedLocalModelStatus.mockResolvedValue(null);
});

describe("an image task (formula OCR)", () => {
  it("sends the images with the text to the class route's remote writer, without a language instruction", async () => {
    const { ai, run } = routedService();
    repository.getDefaultTask.mockResolvedValue(selection("class:ocr"));
    const result = await ai.runImageTask("document-ocr", input, context);
    expect(result.output).toContain("\\frac");
    expect(repository.getDefaultTask).toHaveBeenCalledWith("document-ocr", undefined, [
      "op:formula_ocr",
      "class:ocr",
      "document-ocr"
    ]);
    const request = run.mock.calls[0]![0] as Record<string, unknown>;
    expect(request).toMatchObject({
      taskType: "document-ocr",
      workloadClass: "ocr",
      operation: "formula_ocr",
      // A remote writer reads formulas by the routing rule; no `document-ocr` is written for it.
      requiredCapabilities: ["structured-output"],
      input: { text: prompt, images: [ocrFormulaFixture] }
    });
  });

  it("audits the images by their hash and never stores their bytes", async () => {
    const { ai } = routedService();
    repository.getDefaultTask.mockResolvedValue(selection("class:ocr"));
    await ai.runImageTask("document-ocr", input, context);
    const audit = repository.recordTaskRun.mock.calls[0]![0] as Record<string, unknown>;
    expect(audit).toMatchObject({ taskType: "document-ocr", workloadClass: "ocr" });
    expect(JSON.stringify(audit)).not.toContain(ocrFormulaFixture.base64.slice(0, 64));
    expect(audit.inputHash).toBe(
      sha256(
        JSON.stringify({
          text: prompt,
          images: [
            {
              mediaType: "image/png",
              sha256: sha256(Buffer.from(ocrFormulaFixture.base64, "base64"))
            }
          ]
        })
      )
    );
    expect(audit.inputHash).not.toBe(sha256(prompt));
  });

  it("fails visibly on an empty route, seeding nothing", async () => {
    const { ai, run } = routedService();
    repository.getDefaultTask.mockResolvedValue(null);
    await expect(ai.runImageTask("document-ocr", input, context)).rejects.toThrow(
      "errors.ai.ocrRouteEmpty"
    );
    expect(repository.seedTaskRoute).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });

  it("never runs on the default profile's own task when no route names OCR", async () => {
    const { ai, run } = routedService();
    repository.getDefaultTask.mockResolvedValue(selection("document-ocr"));
    await expect(ai.runImageTask("document-ocr", input, context)).rejects.toThrow(
      "errors.ai.ocrRouteEmpty"
    );
    expect(run).not.toHaveBeenCalled();
  });

  it("refuses a remote model whose adapter sends no images", async () => {
    const { ai, run } = routedService("openai-decisions");
    repository.getDefaultTask.mockResolvedValue(selection("class:ocr", "openai-decisions"));
    await expect(ai.runImageTask("document-ocr", input, context)).rejects.toThrow(
      "errors.ai.noCompatibleModel"
    );
    expect(run).not.toHaveBeenCalled();
  });

  it("refuses an input that is not one", async () => {
    const { ai } = routedService();
    await expect(
      ai.runImageTask(
        "document-ocr",
        { text: prompt, images: [{ mediaType: "image/gif" as never, base64: "R0lG" }] },
        context
      )
    ).rejects.toThrow();
    await expect(
      ai.runImageTask("document-ocr", { text: prompt, images: [] }, context)
    ).rejects.toThrow();
    expect(repository.getDefaultTask).not.toHaveBeenCalled();
  });
});

describe("an image task (figure description, F7)", () => {
  const describeContext = {
    operation: "figure_description",
    workloadClass: "write-quality" as const,
    priority: "P1" as const
  };

  it("sends the images with the text to the quality writer's route", async () => {
    const { ai, run } = routedService();
    repository.getDefaultTask.mockResolvedValue(selection("class:write-quality"));
    await ai.runImageTask("text-generation", input, describeContext);
    expect(repository.getDefaultTask.mock.calls[0]![2]).toContain("class:write-quality");
    expect(run.mock.calls[0]![0]).toMatchObject({
      taskType: "text-generation",
      workloadClass: "write-quality",
      operation: "figure_description",
      // A description is written in the content language: the service adds its instruction.
      input: {
        text: expect.stringMatching(/in English[\s\S]*Transcribe the formula\.$/u),
        images: [ocrFormulaFixture]
      }
    });
  });

  it("never sends the images to a remote writer whose adapter drops them", async () => {
    const { ai, run } = routedService("openai-decisions");
    repository.getDefaultTask.mockResolvedValue(
      selection("class:write-quality", "openai-decisions")
    );
    await expect(ai.runImageTask("text-generation", input, describeContext)).rejects.toThrow(
      "errors.ai.noCompatibleModel"
    );
    expect(run).not.toHaveBeenCalled();
  });

  it("never sends the images to a local writer", async () => {
    const { ai, run } = routedService();
    repository.getDefaultTask.mockResolvedValue({
      ...selection("class:write-quality", "local"),
      providerConfigId: null,
      localModelId: "local-writer",
      runtime: "mlx"
    });
    await expect(ai.runImageTask("text-generation", input, describeContext)).rejects.toThrow(
      "errors.ai.noCompatibleModel"
    );
    expect(run).not.toHaveBeenCalled();
  });

  it("fails visibly when no route serves the writer", async () => {
    const { ai, run } = routedService();
    repository.getDefaultTask.mockResolvedValue(null);
    await expect(ai.runImageTask("text-generation", input, describeContext)).rejects.toThrow(
      "errors.ai.noCompatibleModel"
    );
    expect(run).not.toHaveBeenCalled();
  });
});

describe("an image task's planned tokens", () => {
  it("counts the images against the route's context window", async () => {
    const prompt = Buffer.byteLength(input.text, "utf8");
    // An OpenAI-compatible model may price images either way: the fixture plans as 258 tokens.
    const images = estimateImagesInputTokens(input.images, "openai-compatible");
    expect(images).toBe(258);
    const fits = prompt + images + 100 + 1024;
    for (const [contextWindow, refused] of [
      [fits, false],
      [fits - 1, true]
    ] as const) {
      const { ai, run } = routedService("openai-compatible");
      repository.getDefaultTask.mockResolvedValue({
        ...selection("class:ocr", "openai-compatible"),
        parameters: { contextWindow, maxTokens: 100 }
      });
      const call = ai.runImageTask("document-ocr", input, context);
      if (refused) await expect(call).rejects.toThrow("errors.ai.contextWindowLimit");
      else await expect(call).resolves.toBeDefined();
      expect(run).toHaveBeenCalledTimes(refused ? 0 : 1);
    }
  });
});
