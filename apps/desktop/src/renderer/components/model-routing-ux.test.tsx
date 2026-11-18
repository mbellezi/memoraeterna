import { describe, expect, it } from "vitest";
import { ConsultationInputSchema, ProcessingPlanRequestSchema } from "@app/domain";

const id = "00000000-0000-4000-8000-000000000001";

describe("router-first model controls", () => {
  it("accepts routed consultation and batch requests without an override", () => {
    expect(
      ConsultationInputSchema.parse({ requestId: id, question: "What is this?" }).profileId
    ).toBeUndefined();
    expect(
      ProcessingPlanRequestSchema.parse({ preset: "custom", requestedStages: ["atomicNotes"] })
    ).not.toHaveProperty("profileId");
  });
});
