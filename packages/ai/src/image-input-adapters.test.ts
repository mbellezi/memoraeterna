import { createHash } from "node:crypto";

import { describe, expect, it } from "vitest";

import { aiCassetteRequestKey } from "./cassette.js";
import { aiImageInputSchema, type AiTaskRequest } from "./contracts.js";
import { ocrFormulaFixture, readsOcrFixture } from "./fixtures/ocr-formula.js";
import { GoogleGeminiAdapter } from "./google.js";
import { OpenAiCodexAdapter } from "./openai-codex.js";
import { OpenAiCompatibleAdapter, readImages, readText } from "./openai-compatible.js";
import {
  aiWorkloadClass,
  defaultAiRuntimeConfig,
  remoteTotalDeadlineMs
} from "./remote-execution.js";
import { defaultAiLaneRuntimeConfig, localDeadlineMs } from "./runtime-config.js";

/**
 * Formula OCR sends a crop with its prompt (F7): the three remote adapters put the images beside
 * the text in their own wire format, and a text-only request keeps the payload it had before.
 */
const image = { mediaType: "image/png" as const, base64: "iVBORw0KGgo=" };
const request = (input: unknown): AiTaskRequest => ({
  taskType: "document-ocr",
  input,
  requiredCapabilities: [],
  parameters: {},
  metadata: {},
  workloadClass: "ocr"
});
const events = (...payloads: unknown[]) =>
  payloads.map((payload) => `data: ${JSON.stringify(payload)}\n\n`).join("");
const sse = (body: string) =>
  new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
const payloadOf = (init: RequestInit | undefined) =>
  JSON.parse(String(init?.body)) as Record<string, unknown>;

/** The payloads one adapter sends for a call, captured from its fetch. */
async function payloadsOf(
  make: (fetch: typeof globalThis.fetch) => { run(request: AiTaskRequest): Promise<unknown> },
  answer: () => Response,
  input: unknown
) {
  const payloads: Array<Record<string, unknown>> = [];
  await make(async (_url, init) => {
    payloads.push(payloadOf(init));
    return answer();
  }).run(request(input));
  return payloads[0]!;
}

const codex = (fetch: typeof globalThis.fetch) =>
  new OpenAiCodexAdapter({
    accessToken: "oauth-access",
    accountId: "account-1",
    modelId: "gpt-5.6-luna",
    capabilities: ["text-generation", "structured-output", "streaming"],
    baseUrl: "https://images.example.test/codex",
    fetch,
    random: () => 0.5
  });
const codexAnswer = () =>
  sse(
    events(
      { type: "response.output_text.delta", delta: "x = 1" },
      { type: "response.completed", response: { usage: { input_tokens: 2, output_tokens: 1 } } }
    )
  );
const compatible = (fetch: typeof globalThis.fetch) =>
  new OpenAiCompatibleAdapter({
    baseUrl: "https://images.example.test/v1",
    apiKey: "secret-key",
    modelId: "model",
    capabilities: ["text-generation", "structured-output"],
    fetch,
    random: () => 0.5
  });
const compatibleAnswer = () =>
  Response.json({ choices: [{ message: { content: "x = 1" } }], usage: { prompt_tokens: 1 } });
const gemini = (fetch: typeof globalThis.fetch) =>
  new GoogleGeminiAdapter({
    apiKey: "google-secret-key",
    modelId: "gemini-test",
    capabilities: ["text-generation", "structured-output"],
    fetch,
    random: () => 0.5
  });
const geminiAnswer = () =>
  Response.json({ candidates: [{ content: { parts: [{ text: "x = 1" }] } }] });

describe("the image input", () => {
  it("is the text and at least one PNG or JPEG, read back by the adapters' helpers", () => {
    expect(aiImageInputSchema.safeParse({ text: "t", images: [image] }).success).toBe(true);
    expect(aiImageInputSchema.safeParse({ text: "t", images: [] }).success).toBe(false);
    expect(
      aiImageInputSchema.safeParse({ text: "t", images: [{ ...image, mediaType: "image/gif" }] })
        .success
    ).toBe(false);
    expect(
      aiImageInputSchema.safeParse({ text: "t", images: [{ ...image, base64: "data:x" }] }).success
    ).toBe(false);
    expect(readImages({ text: "t", images: [image] })).toEqual([image]);
    expect(readImages("t")).toEqual([]);
    expect(readText({ text: "t", images: [image] })).toBe("t");
  });

  it("goes to Codex as input_image parts with a data URL after the text", async () => {
    const payload = await payloadsOf(codex, codexAnswer, { text: "read", images: [image] });
    expect(payload.input).toEqual([
      {
        role: "user",
        content: [
          { type: "input_text", text: "read" },
          { type: "input_image", image_url: "data:image/png;base64,iVBORw0KGgo=" }
        ]
      }
    ]);
  });

  it("goes to an OpenAI-compatible chat as image_url parts after the text", async () => {
    const payload = await payloadsOf(compatible, compatibleAnswer, {
      text: "read",
      images: [image, { mediaType: "image/jpeg", base64: "/9j/" }]
    });
    expect(payload.messages).toEqual([
      {
        role: "user",
        content: [
          { type: "text", text: "read" },
          { type: "image_url", image_url: { url: "data:image/png;base64,iVBORw0KGgo=" } },
          { type: "image_url", image_url: { url: "data:image/jpeg;base64,/9j/" } }
        ]
      }
    ]);
  });

  it("goes to Gemini as inlineData parts after the text", async () => {
    const payload = await payloadsOf(gemini, geminiAnswer, { text: "read", images: [image] });
    expect(payload.contents).toEqual([
      {
        role: "user",
        parts: [{ text: "read" }, { inlineData: { mimeType: "image/png", data: "iVBORw0KGgo=" } }]
      }
    ]);
  });

  it("leaves a text-only request's payload as it was", async () => {
    expect((await payloadsOf(codex, codexAnswer, "read")).input).toEqual([
      { role: "user", content: [{ type: "input_text", text: "read" }] }
    ]);
    expect((await payloadsOf(compatible, compatibleAnswer, "read")).messages).toEqual([
      { role: "user", content: "read" }
    ]);
    expect((await payloadsOf(gemini, geminiAnswer, "read")).contents).toEqual([
      { role: "user", parts: [{ text: "read" }] }
    ]);
  });
});

describe("the cassette key of an image input", () => {
  const descriptor = {
    providerId: "openai-codex",
    modelId: "gpt-5.6-luna",
    runtime: "remote" as const,
    capabilities: [],
    parameterCapabilities: {},
    limits: {},
    requirements: {}
  };

  it("names each image by its hash, follows the image, and keeps text keys as they were", () => {
    const key = aiCassetteRequestKey(descriptor, request({ text: "read", images: [image] }));
    expect(key.canonical).not.toContain(image.base64);
    expect(key.canonical).toContain(
      createHash("sha256").update(Buffer.from(image.base64, "base64")).digest("hex")
    );
    const other = aiCassetteRequestKey(
      descriptor,
      request({ text: "read", images: [{ ...image, base64: "iVBORw0KGgoA" }] })
    );
    expect(other.key).not.toBe(key.key);
    // A text input is keyed by the text itself, as before images existed.
    expect(aiCassetteRequestKey(descriptor, request("read")).canonical).toContain('"input":"read"');
  });
});

describe("the ocr class", () => {
  it("is the class of a document-ocr task, with its own local and remote deadlines", () => {
    expect(aiWorkloadClass("document-ocr")).toBe("ocr");
    expect(localDeadlineMs(defaultAiLaneRuntimeConfig.localDeadlines, "ocr")).toBe(60_000);
    expect(remoteTotalDeadlineMs(defaultAiRuntimeConfig, "ocr", false)).toBe(90_000);
  });

  it("ships a small formula fixture and accepts a LaTeX answer only", () => {
    const bytes = Buffer.from(ocrFormulaFixture.base64, "base64");
    expect(bytes.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    expect(bytes.length).toBeLessThan(40_000);
    expect(aiImageInputSchema.safeParse({ text: "t", images: [ocrFormulaFixture] }).success).toBe(
      true
    );
    expect(readsOcrFixture("h'(M) = \\frac{\\partial h(MN)}{\\partial M}")).toBe(true);
    expect(readsOcrFixture("\\dfrac{a}{b}")).toBe(true);
    expect(readsOcrFixture("")).toBe(false);
    expect(readsOcrFixture("A picture of letters")).toBe(false);
  });
});
