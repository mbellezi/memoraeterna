import { describe, expect, it } from "vitest";

import { localOcrDefaults, MlxOcrAdapter } from "./local-ocr-adapter.js";
import type { MlxOcrInput } from "./mlx-helper-host.js";

const options = {
  modelId: "lightonocr",
  modelPath: "/models/lightonocr",
  capabilities: ["document-ocr" as const, "offline" as const, "local-files" as const],
  helperPath: "/helper",
  timeoutMs: 5_000
};

const request = (images: Array<{ mediaType: "image/png"; base64: string }>) => ({
  taskType: "document-ocr" as const,
  workloadClass: "ocr" as const,
  input: { text: "", images },
  requiredCapabilities: [],
  parameters: {},
  metadata: {}
});

describe("MlxOcrAdapter", () => {
  it("reads one image with the model's own empty prompt and a bounded encoder", async () => {
    const sent: Array<{ input: MlxOcrInput; timeoutMs?: number }> = [];
    const adapter = new MlxOcrAdapter(options, async (input, callOptions) => {
      sent.push({ input, ...(callOptions.timeoutMs ? { timeoutMs: callOptions.timeoutMs } : {}) });
      return {
        protocolVersion: 1,
        requestId: "00000000-0000-4000-8000-000000000000",
        kind: "result",
        ok: true,
        output: "```latex\nx^2\n```",
        durationMs: 120,
        outputTokens: 9
      };
    });
    const result = await adapter.run(request([{ mediaType: "image/png", base64: "aW1n" }]));
    expect(sent).toEqual([
      {
        input: {
          modelPath: "/models/lightonocr",
          image: "aW1n",
          prompt: "",
          maxPixels: localOcrDefaults.maxPixels,
          maxTokens: localOcrDefaults.maxTokens
        },
        timeoutMs: 5_000
      }
    ]);
    expect(result).toMatchObject({
      taskType: "document-ocr",
      output: "```latex\nx^2\n```",
      providerId: "local-mlx",
      modelId: "lightonocr",
      runtime: "local",
      durationMs: 120,
      outputTokens: 9
    });
    expect(adapter.describe()).toMatchObject({
      runtime: "local",
      requirements: { adapter: "mlx-swift-lm", kind: "ocr" }
    });
  });

  it("takes only document OCR, with exactly one image", async () => {
    const adapter = new MlxOcrAdapter(options, async () => {
      throw new Error("never called");
    });
    expect(adapter.canHandle({ ...request([]), taskType: "text-generation" })).toBe(false);
    expect(adapter.canHandle(request([]))).toBe(true);
    await expect(adapter.run(request([]))).rejects.toThrow("errors.common.validationFailed");
    await expect(
      adapter.run(
        request([
          { mediaType: "image/png", base64: "YQ==" },
          { mediaType: "image/png", base64: "Yg==" }
        ])
      )
    ).rejects.toThrow("errors.common.validationFailed");
    const writer = new MlxOcrAdapter(
      { ...options, capabilities: ["text-generation"] },
      async () => {
        throw new Error("never called");
      }
    );
    expect(writer.canHandle(request([]))).toBe(false);
  });
});
