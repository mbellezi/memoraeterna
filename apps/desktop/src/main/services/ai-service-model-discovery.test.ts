import { afterEach, describe, expect, it, vi } from "vitest";

import { AiService } from "./ai-service.js";

const repository = vi.hoisted(() => ({ upsertProvider: vi.fn() }));
vi.mock("@app/db", async () => ({
  ...(await vi.importActual("@app/db")),
  createAiConfigRepository: () => repository
}));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("AI model discovery", () => {
  it("discovers and normalizes models from an unsaved OpenAI-compatible provider", async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      expect(String(input)).toBe("https://example.test/v1/models");
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer transient-secret");
      return new Response(
        JSON.stringify({
          data: [{ id: "z-model" }, { id: "a-model" }, { id: "z-model" }, {}]
        })
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    const models = await createService().discoverModels({
      provider: "openai-compatible",
      baseUrl: "https://example.test/v1",
      apiKey: "transient-secret"
    });

    expect(models).toEqual(["a-model", "z-model"]);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("uses the Gemini model endpoint without requiring a saved provider", async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      expect(String(input)).toBe(
        "https://generativelanguage.googleapis.com/v1beta/models?key=gemini-secret"
      );
      return new Response(JSON.stringify({ models: [{ name: "models/gemini-test" }] }));
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      createService().discoverModels({
        provider: "google",
        apiKey: "gemini-secret"
      })
    ).resolves.toEqual(["gemini-test"]);
  });
  it("retains only explicit identity-bound discovered capacity and does not add Google input/output limits", async () => {
    const service = createService();
    repository.upsertProvider.mockImplementation(async (record: Record<string, unknown>) => ({
      id: "00000000-0000-4000-8000-000000000001",
      credentialRef: null,
      status: "configured",
      createdAt: new Date(),
      updatedAt: new Date(),
      ...record
    }));
    /** The context window a provider saved for this model would show: the discovered one, else the default. */
    const savedContext = async (
      provider: "google" | "openai-compatible",
      modelId: string,
      baseUrl?: string
    ) =>
      (
        await service.saveProvider({
          provider,
          displayName: "Probe",
          modelId,
          ...(baseUrl ? { baseUrl } : {}),
          capabilities: ["structured-output"],
          defaultParameters: {}
        } as never)
      ).parameterCapabilities.contextWindow!.max;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          models: [{ name: "models/gemini-test", inputTokenLimit: 32000, outputTokenLimit: 8192 }]
        })
      )
    );
    await service.discoverModels({ provider: "google", apiKey: "synthetic" });
    expect(await savedContext("google", "gemini-test")).toBe(32000);
    expect(await savedContext("google", "other")).toBe(2000000);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ data: [{ id: "explicit-model", context_window: 24000 }] }))
    );
    await service.discoverModels({
      provider: "openai-compatible",
      baseUrl: "https://one.test/v1",
      apiKey: "synthetic"
    });
    expect(await savedContext("openai-compatible", "explicit-model", "https://one.test/v1")).toBe(
      24000
    );
    expect(await savedContext("openai-compatible", "explicit-model", "https://two.test/v1")).toBe(
      2000000
    );
  });
});

function createService(): AiService {
  return new AiService({
    userDataPath: "/tmp/memora-ai-discovery-test",
    getPool: () => ({}) as never,
    workspaceRoot: "/tmp",
    resourcesPath: "/tmp",
    isPackaged: false
  });
}
