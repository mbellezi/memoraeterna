import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { resolveProcessingPlan } from "@app/domain";
import { createTranslator, supportedLanguageCodes } from "@app/i18n";

import { interactiveProcessingPlan, resolveInteractivePlan } from "../workspace/add/plan-options";
import { importModes, planOfMode } from "../workspace/add/add-model";
import { confirmedStatus } from "../workspace/panels/import/ImportPanelNext";
import { MoreOptions } from "../workspace/panels/import/MoreOptions";

const stages = (plan: ReturnType<typeof interactiveProcessingPlan>) =>
  resolveProcessingPlan(plan).effectiveStages;
describe("interactive processing defaults", () => {
  it("defaults to the second brain plan when a writer route is ready", () => {
    const plan = interactiveProcessingPlan(true);
    expect(plan.preset).toBe("full_knowledge");
    expect(stages(plan)).toEqual(
      expect.arrayContaining(["embedding", "summarization", "atomicNotes", "knowledgeGraph"])
    );
  });

  it("defaults to searchable processing, with no generative AI stage, otherwise", () => {
    for (const readiness of [false, null]) {
      const plan = interactiveProcessingPlan(readiness);
      expect(plan.preset).toBe("search_ready");
      expect(stages(plan)).toEqual(expect.arrayContaining(["chunking", "embedding"]));
      expect(stages(plan)).not.toContain("summarization");
      expect(stages(plan)).not.toContain("atomicNotes");
    }
  });

  // The import options sheet draws the modes the plan is made from (one per preset the default
  // can be), so the old picker's guards hold over it: every mode stays selectable, one is chosen.
  it("keeps import only one click away: every mode is offered and the chosen one is marked", () => {
    for (const language of supportedLanguageCodes) {
      const t = createTranslator(language);
      for (const writerRouteReady of [true, false, null]) {
        const html = renderToString(
          <MoreOptions
            t={t}
            mode="secondBrain"
            writerRouteReady={writerRouteReady}
            onMode={() => undefined}
            reviewStructure={false}
            onReviewStructure={() => undefined}
            customPlan={null}
            onCustomPlan={() => undefined}
            portal={false}
          />
        );
        const radios = html.match(/<button[^>]*role="radio"[^>]*>/g) ?? [];
        expect(radios.filter((radio) => radio.includes('aria-checked="true"'))).toHaveLength(1);
        for (const mode of importModes)
          expect(html, `${language} ${mode}`).toContain(t(`addFlow.modes.${mode}.name`));
      }
    }
  });

  it("no longer offers or promises Wiki integration with the full knowledge plan, in any locale", () => {
    for (const language of supportedLanguageCodes) {
      const html = renderToString(
        <MoreOptions
          t={createTranslator(language)}
          mode="secondBrain"
          writerRouteReady
          onMode={() => undefined}
          reviewStructure={false}
          onReviewStructure={() => undefined}
          customPlan={planOfMode("secondBrain")}
          onCustomPlan={() => undefined}
          portal={false}
          initialCustomizeOpen
        />
      );
      expect(html, language).not.toMatch(/wiki/i);
      expect(html, language).not.toContain("[[missing");
    }
  });

  it("names the mode that needs a model only when no writer route is ready", () => {
    const render = (ready: boolean | null) =>
      renderToString(
        <MoreOptions
          t={createTranslator("en")}
          mode="searchable"
          writerRouteReady={ready}
          onMode={() => undefined}
          reviewStructure={false}
          onReviewStructure={() => undefined}
          customPlan={null}
          onCustomPlan={() => undefined}
          portal={false}
        />
      );
    expect(render(false)).toContain("needs a model");
    expect(render(true)).not.toContain("needs a model");
    expect(render(null)).not.toContain("needs a model");
    expect(render(true)).toContain("Second brain");
  });
});

describe("an explicit plan choice", () => {
  it("wins over the default, whatever readiness says later", () => {
    const chosen = interactiveProcessingPlan(false);
    for (const readiness of [null, false, true])
      expect(resolveInteractivePlan(chosen, readiness)).toBe(chosen);
    const importOnly = { ...chosen, preset: "import_only" as const };
    expect(resolveInteractivePlan(importOnly, true).preset).toBe("import_only");
  });

  it("follows readiness until a plan is chosen", () => {
    expect(resolveInteractivePlan(null, null).preset).toBe("search_ready");
    expect(resolveInteractivePlan(null, false).preset).toBe("search_ready");
    expect(resolveInteractivePlan(null, true).preset).toBe("full_knowledge");
  });
});

describe("import outcome", () => {
  it("reports queued children only when a job started", () => {
    expect(confirmedStatus([{ jobId: null }, { jobId: undefined }])).toBe(
      "import.status.savedChildren"
    );
    expect(confirmedStatus([{ jobId: null }, { jobId: "job" }])).toBe(
      "import.status.queuedChildren"
    );
    expect(confirmedStatus([])).toBe("import.status.savedChildren");
  });
});
