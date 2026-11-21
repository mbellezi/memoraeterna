import { describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { SourceDescriptorSchema } from "@app/domain";
import { createTranslator } from "@app/i18n";
import { preserveDescriptorDetails } from "../workspace/panels/import/descriptor-values";
import { SourceEditForm } from "../workspace/panels/import/SourceEditForm";
import {
  savedProcessingPresetSchema,
  sourceDetailSchema,
  sourceEditInputSchema
} from "../../shared/ipc";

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

  it("opens the editor from a catalog container without requiring a document", () => {
    const detail = sourceDetailSchema.parse({
      id,
      type: "Book",
      title: "Catalog book",
      subtitle: null,
      sourceUri: null,
      language: "en",
      summary: null,
      metadata: { descriptor: { type: "Book", title: "Catalog book" } },
      updatedAt: new Date().toISOString(),
      assets: [],
      documents: [],
      summaries: [],
      atomicNotes: [],
      relations: []
    });
    const html = renderToString(
      <SourceEditForm t={createTranslator("en")} source={detail} onSaved={() => undefined} />
    );
    expect(html).toContain("Catalog book");
  });
});
