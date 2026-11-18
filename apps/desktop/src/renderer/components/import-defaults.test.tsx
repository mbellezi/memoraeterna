import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { resolveProcessingPlan } from "@app/domain";
import { createTranslator, supportedLanguageCodes } from "@app/i18n";

import { confirmedStatus } from "./ImportView";
import {
  interactiveProcessingPlan,
  ProcessingPlanPicker,
  resolveInteractivePlan
} from "./ProcessingPlanPicker";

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

  it("keeps import only one click away", () => {
    for (const language of supportedLanguageCodes) {
      const t = createTranslator(language);
      const html = renderToString(
        <ProcessingPlanPicker
          value={interactiveProcessingPlan(true)}
          onChange={() => undefined}
          t={t}
        />
      );
      // The second brain plan is the one selected; the other presets stay selectable.
      expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);
      for (const preset of ["import_only", "search_ready", "summary", "full_knowledge"] as const)
        expect(html).toContain(t(`processing.presets.${preset}.title`));
    }
  });

  it("no longer offers or promises Wiki integration with the full knowledge plan, in any locale", () => {
    for (const language of supportedLanguageCodes) {
      const html = renderToString(
        <ProcessingPlanPicker
          value={interactiveProcessingPlan(true)}
          onChange={() => undefined}
          t={createTranslator(language)}
        />
      );
      expect(html, language).not.toMatch(/wiki/i);
      expect(html, language).not.toContain("[[missing");
    }
  });

  it("explains the searchable default only when no writer route is ready", () => {
    const render = (ready: boolean | null) =>
      renderToString(
        <ProcessingPlanPicker
          value={interactiveProcessingPlan(ready)}
          onChange={() => undefined}
          writerRouteReady={ready}
          t={createTranslator("en")}
        />
      );
    expect(render(false)).toContain("No AI model is ready for writing");
    expect(render(true)).not.toContain("No AI model is ready for writing");
    expect(render(null)).not.toContain("No AI model is ready for writing");
    expect(render(true)).toContain("Second brain");
  });

  it("offers the hint and the second brain name in every locale", () => {
    for (const language of supportedLanguageCodes) {
      const html = renderToString(
        <ProcessingPlanPicker
          value={interactiveProcessingPlan(false)}
          onChange={() => undefined}
          writerRouteReady={false}
          t={createTranslator(language)}
        />
      );
      expect(html).not.toContain("[[missing");
    }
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
