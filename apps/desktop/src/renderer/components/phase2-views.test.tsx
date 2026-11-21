import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import { AiParameterFields } from "../settings/sections/ai/AiParameterFields";

const t = createTranslator("en");

describe("phase 2 renderer views", () => {
  it.each(["en", "pt-BR", "es", "fr", "it"] as const)(
    "labels inherited context independently of OS number formatting in %s",
    (locale) => {
      const html = renderToString(
        <AiParameterFields
          remote
          value={{}}
          inheritedContextWindow={64000}
          onChange={() => {}}
          capabilities={{ contextWindow: { min: 128, max: 2000000 } }}
          t={createTranslator(locale)}
        />
      );
      expect(html).toContain('placeholder="64000"');
      expect(html).toContain("aria-describedby=");
      expect(html).toContain("for=");
      expect(html).not.toContain("64.000");
      const local = renderToString(
        <AiParameterFields
          planningContext
          value={{}}
          onChange={() => {}}
          capabilities={{ contextWindow: { min: 128, max: 2000000 } }}
          t={createTranslator(locale)}
        />
      );
      expect(local).not.toContain("placeholder=");
      expect(local).not.toContain("128000");
    }
  );

  it("renders only the reasoning controls declared by the model", () => {
    const qwen = renderToString(
      <AiParameterFields
        value={{}}
        onChange={() => undefined}
        capabilities={{ reasoning: { levels: ["off", "on"] } }}
        t={t}
      />
    );
    expect(qwen).toContain("Off");
    expect(qwen).toContain("On");
    expect(qwen).not.toContain("Minimal");
    expect(qwen).not.toContain("Maximum reasoning tokens");

    const budget = renderToString(
      <AiParameterFields
        value={{ reasoningLevel: "on", reasoningMaxTokens: 4_096 }}
        onChange={() => undefined}
        capabilities={{
          reasoning: {
            levels: ["off", "on"],
            maxTokens: { min: 1, max: 24_576, step: 1 }
          }
        }}
        t={t}
      />
    );
    expect(budget).toContain("Maximum reasoning tokens");
    expect(budget).toContain('max="24576"');
  });

  it("does not clamp a numeric field while the user is still typing", () => {
    const html = renderToString(
      <AiParameterFields
        value={{ contextWindow: 8 }}
        onChange={() => undefined}
        capabilities={{ contextWindow: { min: 128, max: 32_768, step: 1 } }}
        t={t}
      />
    );

    expect(html).toContain('value="8"');
    expect(html).not.toContain('value="128"');
  });

  it("renders sampling controls only when the model declares them", () => {
    const supported = renderToString(
      <AiParameterFields
        value={{ temperature: 1, topP: 0.95, topK: 20, presencePenalty: 1.5 }}
        onChange={() => undefined}
        capabilities={{
          temperature: { min: 0, max: 2, step: 0.1 },
          topP: { min: 0, max: 1, step: 0.05 },
          topK: { min: 1, step: 1 },
          presencePenalty: { min: 0, max: 2, step: 0.1 }
        }}
        t={t}
      />
    );
    const unsupported = renderToString(
      <AiParameterFields
        value={{}}
        onChange={() => undefined}
        capabilities={{ temperature: { min: 0, max: 2, step: 0.1 } }}
        t={t}
      />
    );

    expect(supported).toContain("Temperature");
    expect(supported).toContain("Top P");
    expect(supported).toContain("Top K");
    expect(supported).toContain("Presence penalty");
    expect(unsupported).not.toContain("Top K");
    expect(unsupported).not.toContain("Presence penalty");
  });
});
