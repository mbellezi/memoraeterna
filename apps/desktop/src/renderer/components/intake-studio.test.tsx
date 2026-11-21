import { describe, expect, it } from "vitest";

import { fileMetadataExtractionResultSchema } from "../../shared/ipc";
import {
  parseCreators,
  suggestedFileType,
  suggestSourceTitle
} from "../workspace/panels/import/descriptor-values";

// What the intake path decides from a file or a text, over the rebuilt import's models (D20: the
// old wizard's components are gone; the rebuilt panels have their own DOM tests).
describe("intake studio", () => {
  it("suggests hierarchical types from actual file metadata", () => {
    const base = {
      fileToken: "00000000-0000-4000-8000-000000000001",
      fileName: "file.pdf",
      mimeType: "application/pdf",
      draft: { sourceType: "GenericDocument" as const, values: {}, provenance: {}, warnings: [] }
    };
    expect(suggestedFileType(base)).toBe("GenericDocument");
    expect(suggestedFileType({ ...base, mimeType: "application/epub+zip" })).toBe("Book");
    expect(
      suggestedFileType({ ...base, draft: { ...base.draft, values: { isbn13: "9780306406157" } } })
    ).toBe("Book");
    expect(
      suggestedFileType({ ...base, draft: { ...base.draft, values: { doi: "10.5555/example" } } })
    ).toBe("AcademicPaper");
  });
  it("suggests a bounded title from the first nonempty line", () => {
    expect(suggestSourceTitle("\n## A useful idea\n\nDetails")).toBe("A useful idea");
    expect(suggestSourceTitle("  \n ")).toBe("");
    expect(suggestSourceTitle("x".repeat(300))).toHaveLength(160);
  });
  it("retains creator roles and affiliations in the lines a field is read from", () => {
    expect(parseCreators("editor: Ana Costa | University\nBruno Lima\nauthor: ")).toEqual([
      { name: "Ana Costa", role: "editor", affiliation: "University" },
      { name: "Bruno Lima", role: "author" }
    ]);
  });
  it("validates and bounds previews at the IPC boundary", () => {
    const data = {
      fileToken: "00000000-0000-4000-8000-000000000001",
      fileName: "sample.md",
      mimeType: "text/markdown",
      draft: { sourceType: "GenericDocument", values: {}, provenance: {}, warnings: [] }
    };
    expect(
      fileMetadataExtractionResultSchema.parse({
        ...data,
        preview: { text: "start", truncated: false }
      }).preview?.text
    ).toBe("start");
    expect(() =>
      fileMetadataExtractionResultSchema.parse({
        ...data,
        preview: { text: "x".repeat(20_001), truncated: true }
      })
    ).toThrow();
    expect(() =>
      fileMetadataExtractionResultSchema.parse({
        ...data,
        preview: { text: "start", truncated: false, path: "/private/file" }
      })
    ).toThrow();
  });
});
