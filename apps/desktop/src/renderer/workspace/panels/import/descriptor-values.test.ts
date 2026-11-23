import { describe, expect, it } from "vitest";

import {
  buildDescriptor,
  creatorRoleKnown,
  creatorsFromField,
  creatorsToField,
  draftToValues,
  parseCreators,
  preserveDescriptorDetails,
  type CreatorRoleLabels
} from "./descriptor-values";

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

  it("keeps a stored list entry that holds a comma when only the title changes (review r3 B2)", () => {
    const withCommas = {
      ...storedBook,
      tags: ["brasil, sertão"],
      subjects: ["Canudos, Guerra de (1896-1897)"]
    };
    const values = { ...draftToValues(withCommas), title: "Os sertões (2ª ed.)" };
    const built = buildDescriptor("Book", values, null, {});
    if (!built.success) throw new Error(built.error.message);
    const saved = preserveDescriptorDetails(built.data, withCommas, values);
    expect(saved.tags).toEqual(["brasil, sertão"]);
    expect((saved as { subjects?: string[] }).subjects).toEqual(["Canudos, Guerra de (1896-1897)"]);
    // A list the person edited is read from the field again.
    const edited = { ...values, subjects: "Canudos, Euclides" };
    const rebuilt = buildDescriptor("Book", edited, null, {});
    if (!rebuilt.success) throw new Error(rebuilt.error.message);
    const resaved = preserveDescriptorDetails(rebuilt.data, withCommas, edited);
    expect((resaved as { subjects?: string[] }).subjects).toEqual(["Canudos", "Euclides"]);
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

describe("the creators field in the interface's language (Q1, T241 round 4)", () => {
  const pt: CreatorRoleLabels = {
    author: "autor",
    editor: "editor",
    translator: "tradutor",
    organizer: "organizador",
    channel: "canal",
    host: "apresentador",
    contributor: "colaborador"
  };

  it("writes a known role in the interface's words, an unknown one as stored, the author bare", () => {
    const value = "ilustrador: Ana Prado\nauthor: Rui\ncontributor: Lia\ntranslator: Ivo";
    expect(creatorsToField(value, pt)).toBe(
      "ilustrador: Ana Prado; Rui; colaborador: Lia; tradutor: Ivo"
    );
    // Without labels the schema's own words show.
    expect(creatorsToField(value)).toBe(
      "ilustrador: Ana Prado; Rui; contributor: Lia; translator: Ivo"
    );
  });

  it("reads the interface's words back to the schema's roles, and keeps any other word", () => {
    expect(creatorsFromField("colaborador: Lia; autor: Rui; ilustrador: Ana", pt)).toBe(
      "contributor: Lia\nRui\nilustrador: Ana"
    );
  });

  it("never reads a role word as part of a name; an unknown word is a contributor", () => {
    expect(parseCreators("ilustrador: Ana Prado")).toEqual([
      { name: "Ana Prado", role: "contributor" }
    ]);
    expect(parseCreators("tradutora: Ana")).toEqual([{ name: "Ana", role: "translator" }]);
    expect(creatorRoleKnown("colaborador")).toBe(true);
    expect(creatorRoleKnown("ilustrador")).toBe(false);
  });
});
