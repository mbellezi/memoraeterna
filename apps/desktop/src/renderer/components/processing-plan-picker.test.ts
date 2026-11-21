import { describe, expect, it } from "vitest";
import { ProcessingPlanRequestSchema, resolveProcessingPlan } from "@app/domain";

import {
  defaultProcessingPlan,
  planUsesModels,
  planWithPreset,
  planWithStageToggled,
  toProcessingPlanRequest,
  processingPlanReady
} from "../workspace/add/plan-options";

describe("processing plan picker", () => {
  it("offers full knowledge without the retired legacy wiki stage (F2 D14)", () => {
    const plan = defaultProcessingPlan("full_knowledge");
    expect(resolveProcessingPlan(plan).effectiveStages).not.toContain("organizeKnowledge");
    expect(plan).not.toHaveProperty("organization");
    expect(plan).not.toHaveProperty("integrateWiki");
    expect(processingPlanReady(plan)).toBe(true);
  });
  it("keeps resolved-only fields out of renderer state and IPC requests", () => {
    const resolved = resolveProcessingPlan({
      ...defaultProcessingPlan(),
      preset: "custom",
      requestedStages: ["atomicNotes"]
    });

    expect(toProcessingPlanRequest(resolved)).toEqual({
      preset: "custom",
      requestedStages: ["atomicNotes"],
      scope: "source_only",
      targetSourceItemIds: [],
      forceRegeneration: false,
      previousArtifactPolicy: "reuse_valid"
    });
    expect(() =>
      ProcessingPlanRequestSchema.parse(toProcessingPlanRequest(resolved))
    ).not.toThrow();
  });
  it("switches a stage off with what needs it, and a preset keeps the plan's scope", () => {
    const full = defaultProcessingPlan("full_knowledge");
    const withoutEmbedding = planWithStageToggled(full, "embedding");
    const effective = resolveProcessingPlan(withoutEmbedding).effectiveStages;
    expect(withoutEmbedding.preset).toBe("custom");
    expect(effective).not.toContain("embedding");
    const scoped = { ...full, forceRegeneration: true };
    expect(planWithPreset(scoped, "import_only").forceRegeneration).toBe(true);
    expect(planUsesModels(defaultProcessingPlan("import_only"))).toBe(false);
    expect(planUsesModels(full)).toBe(true);
  });
});
