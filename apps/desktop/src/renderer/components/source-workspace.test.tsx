import { describe, expect, it } from "vitest";
import { SourceDescriptorSchema } from "@app/domain";
import { preserveDescriptorDetails } from "../workspace/panels/import/descriptor-values";
import { savedProcessingPresetSchema, sourceEditInputSchema } from "../../shared/ipc";

const id = "00000000-0000-4000-8000-000000000001";
describe("source workspace", () => {
  it("never stores targets or destructive policy in a preset", () => {
    expect(
      savedProcessingPresetSchema.safeParse({
        id,
        name: "Summary",
        requestedStages: ["summarization"],
        forceRegeneration: true
      }).success
    ).toBe(false);
    expect(sourceEditInputSchema.safeParse({ sourceItemId: id }).success).toBe(false);
  });

  it("preserves creator identifiers when editing unrelated metadata", () => {
    const original = {
      type: "Book",
      title: "Book",
      creators: [{ name: "Author", role: "author", externalIds: { orcid: "test" } }]
    };
    const next = SourceDescriptorSchema.parse({
      ...original,
      creators: [{ name: "Author", role: "author" }]
    });
    expect(
      preserveDescriptorDetails(next, original, { creators: "author: Author" }).creators[0]
        ?.externalIds
    ).toEqual({ orcid: "test" });
  });
  // "Opens the editor from a catalog container without requiring a document" moved with the form to
  // the Source page (D47, T241): `workspace/panels/source/edit/source-edit.dom.test.tsx`.
});
