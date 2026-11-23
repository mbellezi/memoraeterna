import { describe, expect, it } from "vitest";
import { createTranslator, type LanguageCode, type MessageKey } from "@app/i18n";

import {
  buildDescriptor,
  creatorRoleKnown,
  creatorsFromField,
  creatorsToField,
  draftToValues,
  matchStoredCreators,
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

  it("reads a known role word as a role, and a stored creator's own word as that creator's role", () => {
    expect(parseCreators("tradutora: Ana")).toEqual([{ name: "Ana", role: "translator" }]);
    const stored = [{ name: "Ana Prado", role: "ilustrador" }];
    expect(parseCreators("ilustrador: Ana Prado", stored)).toEqual([
      { name: "Ana Prado", role: "contributor" }
    ]);
    expect(creatorRoleKnown("colaborador")).toBe(true);
    expect(creatorRoleKnown("ilustrador")).toBe(false);
  });

  it("reads any other leading word as part of the name (R1)", () => {
    // Without a stored creator of that role, "ilustrador:" is the name's own start, as "Platão:" is.
    expect(parseCreators("Platão: Diálogos")).toEqual([
      { name: "Platão: Diálogos", role: "author" }
    ]);
    expect(parseCreators("ilustrador: Ana Prado")).toEqual([
      { name: "ilustrador: Ana Prado", role: "author" }
    ]);
    // A role word stored for any creator of the record reads as a role (A2): the app wrote it.
    expect(parseCreators("ilustrador: Bia", [{ name: "Ana", role: "ilustrador" }])).toEqual([
      { name: "Bia", role: "contributor" }
    ]);
    // A word no creator of the record has as its role stays part of the name.
    expect(parseCreators("Platão: Bia", [{ name: "Ana", role: "ilustrador" }])).toEqual([
      { name: "Platão: Bia", role: "author" }
    ]);
  });

  const en: CreatorRoleLabels = {
    author: "author",
    editor: "editor",
    translator: "translator",
    organizer: "organizer",
    channel: "channel",
    host: "host",
    contributor: "contributor"
  };

  for (const [locale, labels, author] of [
    ["pt-BR", pt, "autor"],
    ["en", en, "author"]
  ] as const) {
    it(`round-trips a name that starts with "word:" in ${locale}, and keeps a typed one whole (R1)`, () => {
      const stored = [
        { name: "Who: The Doctor", role: "author" },
        { name: "Silva, Ana", role: "editor", sortName: "Silva", externalIds: { orcid: "1" } },
        { name: "Ana Prado", role: "contributor", affiliation: "USP" }
      ];
      const lines = draftToValues({ creators: stored }).creators!;
      const field = creatorsToField(lines, labels);
      // The author's role is written out when the name itself reads as a role.
      expect(field.startsWith(`${author}: Who: The Doctor; `)).toBe(true);
      const back = creatorsFromField(field, labels);
      expect(parseCreators(back, stored).map(({ name, role }) => ({ name, role }))).toEqual([
        { name: "Who: The Doctor", role: "author" },
        { name: "Silva, Ana", role: "editor" },
        { name: "Ana Prado", role: "contributor" }
      ]);
      // Typed in the field: "Platão: Diálogos" is one author, never a contributor "Diálogos".
      expect(parseCreators(creatorsFromField("Platão: Diálogos", labels))).toEqual([
        { name: "Platão: Diálogos", role: "author" }
      ]);
      // And the field shows it as typed.
      expect(creatorsToField(creatorsFromField("Platão: Diálogos", labels), labels)).toBe(
        "Platão: Diálogos"
      );
    });
  }

  it("keeps a bare role word as typed: the field does not empty (R3)", () => {
    expect(creatorsFromField("autor:", pt)).toBe("autor:");
    expect(creatorsFromField("author:")).toBe("author:");
    expect(creatorsToField(creatorsFromField("autor:", pt), pt)).toBe("autor:");
  });

  it("knows every locale's role labels as roles", () => {
    const roles = ["author", "editor", "translator", "organizer", "channel", "host", "contributor"];
    for (const locale of ["pt-BR", "en", "es", "fr", "it"] as LanguageCode[]) {
      const t = createTranslator(locale);
      for (const role of roles)
        expect(
          creatorRoleKnown(t(`import.creatorRoles.${role}` as MessageKey)),
          `${locale} ${role}`
        ).toBe(true);
    }
  });
});

describe("which stored creator a typed line is: an identifier never moves to another person (A1)", () => {
  const three = [
    { name: "Ana Souza", role: "author", sortName: "Souza, Ana", externalIds: { orcid: "A-1" } },
    { name: "Bruno Lima", role: "author", externalIds: { orcid: "B-2" } },
    { name: "Caio Reis", role: "author", externalIds: { orcid: "C-3" } }
  ];
  const saveWith = (creators: string, storedCreators: unknown[] = three) => {
    const stored = { ...storedBook, creators: storedCreators };
    const values = { ...draftToValues(stored), creators };
    const built = buildDescriptor("Book", values, null, {}, storedCreators);
    if (!built.success) throw new Error(built.error.message);
    return preserveDescriptorDetails(built.data, stored, values).creators;
  };
  const orcids = (creators: ReturnType<typeof saveWith>) =>
    creators.map((creator) => creator.externalIds?.orcid ?? null);

  it("deleting the first and adding one last: the new one carries nothing", () => {
    const saved = saveWith("Bruno Lima\nCaio Reis\nDavi Nunes");
    expect(orcids(saved)).toEqual(["B-2", "C-3", null]);
    expect(saved[2]).toEqual({ name: "Davi Nunes", role: "author" });
  });

  it("deleting the middle and adding one last", () => {
    expect(orcids(saveWith("Ana Souza\nCaio Reis\nDavi Nunes"))).toEqual(["A-1", "C-3", null]);
  });

  it("a pure swap, and a swap with a typo in each name, keep each person's own", () => {
    expect(orcids(saveWith("Caio Reis\nBruno Lima\nAna Souza"))).toEqual(["C-3", "B-2", "A-1"]);
    const typos = saveWith("Bruno Lyma\nAna Sousa\nCaio Reis");
    expect(orcids(typos)).toEqual(["B-2", "A-1", "C-3"]);
    // A near pairing keeps the sort name as stored.
    expect(typos[1]?.sortName).toBe("Souza, Ana");
  });

  it("a case-only rename, and a name grown by a word, are the same person", () => {
    expect(orcids(saveWith("ana souza\nBruno Lima\nCaio Reis"))).toEqual(["A-1", "B-2", "C-3"]);
    expect(
      orcids(
        saveWith("Ana Maria", [{ name: "Ana", role: "author", externalIds: { orcid: "A-1" } }])
      )
    ).toEqual(["A-1"]);
  });

  it("two stored creators of one name are told apart by role, and a third of it pairs with none", () => {
    const twins = [
      { name: "Ana", role: "author", externalIds: { orcid: "A-1" } },
      { name: "Ana", role: "editor", externalIds: { orcid: "A-2" } }
    ];
    expect(orcids(saveWith("editor: Ana\nAna", twins))).toEqual(["A-2", "A-1"]);
    expect(orcids(saveWith("Ana", twins))).toEqual(["A-1"]);
    // Two typed authors named Ana for one stored: nothing tells which is she.
    expect(orcids(saveWith("Ana\nAna", [twins[0]!]))).toEqual([null, null]);
  });

  it("place alone never pairs: a different name in a stored creator's place is new", () => {
    expect(
      orcids(saveWith("Zé", [{ name: "Ana", role: "author", externalIds: { orcid: "A-1" } }]))
    ).toEqual([null]);
    expect(
      orcids(
        saveWith("Bia\nCarla", [
          { name: "Ana", role: "author", externalIds: { orcid: "A-1" } },
          { name: "Bia", role: "author", externalIds: { orcid: "B-1" } }
        ])
      )
    ).toEqual(["B-1", null]);
    // Short names two letters apart are two people.
    expect(matchStoredCreators([{ name: "Bia", role: "author" }], [{ name: "Ana" }])).toEqual([
      null
    ]);
  });
});

describe("a stored legacy role word on a renamed creator (A2)", () => {
  it("reads as the role, so the creator stays a contributor and pairs by name", () => {
    const stored = [{ name: "Ana", role: "ilustrador", externalIds: { orcid: "A-1" } }];
    expect(parseCreators("ilustrador: Ana Maria", stored)).toEqual([
      { name: "Ana Maria", role: "contributor" }
    ]);
    // Without the record that stored it, the word is part of the name (R1).
    expect(parseCreators("ilustrador: Ana Maria")).toEqual([
      { name: "ilustrador: Ana Maria", role: "author" }
    ]);
  });
});
