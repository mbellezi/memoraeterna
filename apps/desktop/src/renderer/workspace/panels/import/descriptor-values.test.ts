import { describe, expect, it } from "vitest";

import { buildDescriptor, draftToValues, preserveDescriptorDetails } from "./descriptor-values";

/** A stored Book with what the edit form never shows: a contents plan, a URL-only cover, ids. */
const storedBook = {
  type: "Book",
  title: "Os sertões",
  subtitle: "Campanha de Canudos",
  language: "pt-BR",
  creators: [
    {
      name: "Euclides da Cunha",
      role: "author",
      sortName: "Cunha, Euclides da",
      externalIds: { wikidata: "Q379939" }
    }
  ],
  tags: ["história"],
  publisher: "Laemmert",
  subjects: [],
  cover: { sourceUrl: "https://covers.example.org/sertoes.jpg", mimeType: "image/jpeg" },
  tableOfContents: [
    { number: "I", title: "A terra", pages: { start: "11", end: "96" } },
    { number: "II", title: "O homem", pages: { start: "97" } }
  ],
  provenance: {
    title: { source: "extracted" },
    cover: { source: "enriched", provider: "open-library" },
    tableOfContents: { source: "extracted" }
  }
};

function save(values: Record<string, string>) {
  const built = buildDescriptor("Book", values, null, {});
  if (!built.success) throw new Error(built.error.message);
  return preserveDescriptorDetails(built.data, storedBook, values);
}

describe("an edit keeps what the form does not show (code F2)", () => {
  const start = draftToValues(storedBook);

  it("keeps the contents plan and a URL-only cover byte-equal when only the title changes", () => {
    const saved = save({ ...start, title: "Os sertões (edição crítica)" });
    expect(saved.title).toBe("Os sertões (edição crítica)");
    expect(JSON.stringify((saved as { tableOfContents?: unknown }).tableOfContents)).toBe(
      JSON.stringify(storedBook.tableOfContents)
    );
    expect(JSON.stringify(saved.cover)).toBe(JSON.stringify(storedBook.cover));
    expect(saved.provenance.tableOfContents).toEqual({ source: "extracted" });
    expect(saved.provenance.cover).toEqual({ source: "enriched", provider: "open-library" });
    expect(saved.creators[0]).toEqual(storedBook.creators[0]);
  });

  it("keeps a cleared field cleared", () => {
    const saved = save({ ...start, subtitle: "" });
    expect(saved.subtitle).toBeUndefined();
  });

  it("keeps a creator's sort name and identifiers when the line changes but the name stays", () => {
    const saved = save({
      ...start,
      creators: `${start.creators}\neditor: Walnice Nogueira Galvão`
    });
    expect(saved.creators).toHaveLength(2);
    expect(saved.creators[0]).toEqual(storedBook.creators[0]);
    expect(saved.creators[1]).toEqual({ name: "Walnice Nogueira Galvão", role: "editor" });
  });
});
