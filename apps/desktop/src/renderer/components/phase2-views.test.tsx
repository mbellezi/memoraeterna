import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import { AiParameterFields } from "../settings/sections/ai/AiParameterFields";
import { FileImportProgressCard, ImportView, wizardStepAvailability } from "./ImportView";

const t = createTranslator("en");

describe("phase 2 renderer views", () => {
  it("asks for the origin before showing source types", () => {
    const html = renderToString(<ImportView t={t} />);
    expect(html).toContain("How would you like to start?");
    expect(html).toContain("Manual content");
    expect(html).toContain("Local file");
    expect(html).not.toContain('id="source-type"');
    expect(html).toContain('aria-current="step"');
  });

  it("allows writing before metadata but gates confirmation", () => {
    expect(
      wizardStepAvailability({
        busy: false,
        canChooseOrigin: true,
        studioReady: true,
        descriptorReady: false,
        contentReady: false
      })
    ).toEqual({ origin: true, file: true, content: true, confirm: false, structure: false });
    expect(
      wizardStepAvailability({
        busy: false,
        canChooseOrigin: false,
        studioReady: true,
        descriptorReady: true,
        contentReady: true
      })
    ).toEqual({ origin: false, file: false, content: true, confirm: true, structure: false });
    expect(
      wizardStepAvailability({
        busy: true,
        canChooseOrigin: true,
        studioReady: true,
        descriptorReady: true,
        contentReady: true,
        structureReady: true
      })
    ).toEqual({ origin: false, file: false, content: false, confirm: false, structure: false });
  });

  it("renders real file page progress with the time the run started", () => {
    const html = renderToString(
      <FileImportProgressCard
        progress={{
          requestId: "00000000-0000-4000-8000-000000000001",
          stage: "processing_pages",
          progress: 0.37,
          completedPages: 37,
          totalPages: 100
        }}
        startedAt={new Date(2026, 10, 11, 9, 5, 30).getTime()}
        t={t}
      />
    );
    expect(html).toContain("37 of 100 pages processed");
    expect(html).toContain("37%");
    expect(html).toContain("Started at 09:05");
    expect(html).not.toContain("Elapsed");
    expect(html).toContain('role="progressbar"');
  });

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
