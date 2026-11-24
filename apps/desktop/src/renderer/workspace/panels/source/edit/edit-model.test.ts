import { describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";
import type { EnrichmentCandidate, SourceDetail } from "../../../../../shared/ipc";
import { lossItem } from "./EditFooter";
import { consequenceText } from "./EditStrips";
import { sourceFixture } from "../source-panel-fixtures";
import { metadataEntries } from "../source-parts";
import { detailFields } from "../../import/field-registry";
import { preserveDescriptorDetails } from "../../import/descriptor-values";
import {
  baseValues,
  catalogueChanges,
  changedNames,
  cleanDescriptor,
  descriptorFor,
  expectedStamp,
  fieldOrder,
  formFields,
  flaggedFields,
  keptValues,
  lookupQuery,
  lossesFor,
  lossKey,
  reloadKeeping,
  reloadText,
  saveInput,
  shownValues,
  staleText,
  typeValue
} from "./edit-model";

/**
 * The panel's paper, its descriptor as the store holds one: valid for its kind (the screens'
 * fixture carries a volume and a page count for the meta line, which a paper's schema refuses).
 */
const paper = (): SourceDetail => {
  const detail = sourceFixture(Date.parse("2026-11-20T12:00:00.000Z"));
  const descriptor = { ...(detail.metadata.descriptor as Record<string, unknown>) };
  delete descriptor.volume;
  delete descriptor.pageCount;
  return {
    ...detail,
    metadata: {
      ...detail.metadata,
      descriptor: {
        ...descriptor,
        creators: [
          { name: "R. Andrade", role: "author" },
          { name: "L. Quispe", role: "author" }
        ]
      }
    }
  };
};

/** The paper with a cover, a contents plan and an identifier the form never shows. */
const withHidden = (): SourceDetail => {
  const detail = paper();
  const descriptor = detail.metadata.descriptor as Record<string, unknown>;
  return {
    ...detail,
    metadata: {
      ...detail.metadata,
      descriptor: {
        ...descriptor,
        cover: { assetId: "00000000-0000-4000-8000-0000000000c1" },
        tableOfContents: [{ number: "1", title: "Introduction" }],
        creators: [
          { name: "R. Andrade", role: "author", externalIds: { orcid: "0000-0001" } },
          { name: "L. Quispe", role: "author" }
        ]
      }
    }
  };
};

describe("the stamp a save sends", () => {
  it("is the read's updatedAt to the millisecond, as the main process compares it", () => {
    expect(expectedStamp("2026-11-20T12:00:00.123456+00:00")).toBe("2026-11-20T12:00:00.123Z");
    expect(expectedStamp("2026-11-20T09:00:00.5-03:00")).toBe("2026-11-20T12:00:00.500Z");
  });

  it("goes in every request, with the text only when the text is what changed", () => {
    const detail = { ...paper(), updatedAt: "2026-11-20T12:00:00.123456Z" };
    const descriptor = descriptorFor(detail, baseValues(detail), []);
    expect(descriptor.ok).toBe(true);
    if (!descriptor.ok) return;
    const form = saveInput(detail, descriptor.descriptor);
    expect(form.expectedUpdatedAt).toBe("2026-11-20T12:00:00.123Z");
    expect(form).not.toHaveProperty("content");
    const text = saveInput(detail, descriptor.descriptor, "New text");
    expect(text.content).toEqual({ documentId: detail.documents[0]?.id, markdown: "New text" });
  });
});

describe("what the form holds", () => {
  it("forgets a field typed back to its read value", () => {
    const base = baseValues(paper());
    const typed = typeValue(base, {}, "venue", "Urban Review");
    expect(changedNames(base, typed, fieldOrder(paper()))).toEqual(["venue"]);
    const back = typeValue(base, typed, "venue", base.venue ?? "");
    expect(back).toEqual({});
  });

  it("lists the changed fields in the form's order, the title first", () => {
    const detail = paper();
    const base = baseValues(detail);
    let typed = typeValue(base, {}, "pageStart", "13");
    typed = typeValue(base, typed, "title", "Complete streets");
    expect(changedNames(base, typed, fieldOrder(detail))).toEqual(["title", "pageStart"]);
    expect(shownValues(base, typed).pageStart).toBe("13");
  });

  it("is the registry's Details of the kind", () => {
    const names = formFields(paper()).map((field) => field.name);
    expect(names.slice(0, 4)).toEqual(["subtitle", "creators", "language", "tags"]);
    expect(names).toContain("venue");
  });
});

describe("the descriptor one save writes", () => {
  it("keeps the stored descriptor whole on a title-only save", () => {
    const detail = withHidden();
    const result = descriptorFor(detail, { ...baseValues(detail), title: "New title" }, ["title"]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const stored = detail.metadata.descriptor as Record<string, unknown>;
    expect(result.descriptor.title).toBe("New title");
    expect(result.descriptor).toMatchObject({
      cover: stored.cover,
      tableOfContents: stored.tableOfContents
    });
    expect(result.descriptor.creators[0]?.externalIds).toEqual({ orcid: "0000-0001" });
  });

  it("keeps the cover, the contents plan and creator identifiers on a form save", () => {
    const detail = withHidden();
    const values = { ...baseValues(detail), venue: "Urban Review" };
    const result = descriptorFor(detail, values, ["venue"]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const descriptor = result.descriptor as Record<string, unknown>;
    expect(descriptor.venue).toBe("Urban Review");
    expect(descriptor.cover).toEqual({ assetId: "00000000-0000-4000-8000-0000000000c1" });
    expect(descriptor.tableOfContents).toEqual([{ number: "1", title: "Introduction" }]);
    expect(result.descriptor.creators[0]?.externalIds).toEqual({ orcid: "0000-0001" });
    expect(result.descriptor.provenance?.venue).toMatchObject({ source: "manual" });
  });

  it("refuses a form a descriptor cannot be built from, by the field's name", () => {
    const detail = paper();
    const result = descriptorFor(detail, { ...baseValues(detail), year: "not a year" }, ["year"]);
    expect(result).toEqual({ ok: false, problem: { field: "year", reason: "invalid" } });
  });
});

describe("a stored descriptor the schema refuses (B1)", () => {
  const legacy = (descriptor: Record<string, unknown>, extra: Partial<SourceDetail> = {}) => {
    const detail = paper();
    return {
      ...detail,
      ...extra,
      metadata: {
        ...detail.metadata,
        descriptor: { ...(detail.metadata.descriptor as Record<string, unknown>), ...descriptor }
      }
    } as SourceDetail;
  };

  it("drops only what its kind refuses, and keeps every value it accepts as written", () => {
    const detail = legacy({
      legacyField: "x",
      year: "c. 1990",
      tags: ["Rio, RJ", "Mobility", ""],
      creators: [
        { name: "R. Andrade", role: "author", sortName: "Andrade, R.", nickname: "Rafa" },
        { name: "L. Quispe", role: "autor" },
        { name: "Someone", role: "reviewer" },
        { role: "author" }
      ],
      cover: { sourceUrl: "https://example.org/c.jpg", width: 300 },
      provenance: { venue: { source: "enriched" }, year: { source: "guessed" } },
      tableOfContents: [{ number: "1", title: "Introduction" }, { title: "" }]
    });
    const { descriptor, losses } = cleanDescriptor(detail);
    // Every value that goes is named (N1), but an empty entry and the app's own provenance.
    expect(losses.map(({ field, reason, value }) => `${field}:${reason}:${value}`).sort()).toEqual([
      'creators:invalid:{"role":"author"}',
      "creators:role:reviewer",
      "creators:unknown:Rafa",
      "legacyField:unknown:x",
      "year:invalid:c. 1990"
    ]);
    expect(descriptor).toMatchObject({
      tags: ["Rio, RJ", "Mobility"],
      creators: [
        { name: "R. Andrade", role: "author", sortName: "Andrade, R." },
        { name: "L. Quispe", role: "author" },
        { name: "Someone", role: "contributor" }
      ],
      cover: { sourceUrl: "https://example.org/c.jpg" },
      provenance: { venue: { source: "enriched" } },
      tableOfContents: [{ number: "1", title: "Introduction" }],
      venue: "Journal of Urban Studies"
    });
    expect(descriptor.creators).toHaveLength(3);
    expect(descriptor).not.toHaveProperty("legacyField");
  });

  it("takes the source's language and a part's parent from its columns", () => {
    const detail = legacy({ language: undefined }, { language: "pt-BR" });
    expect(baseValues(detail).language).toBe("pt-BR");
    const chapter = {
      ...paper(),
      type: "BookChapter",
      parentSourceItemId: "00000000-0000-4000-8000-0000000000bb",
      metadata: {
        descriptor: {
          type: "BookChapter",
          title: "Chapter",
          parentSourceItemId: "00000000-0000-4000-8000-0000000000aa"
        }
      }
    } as SourceDetail;
    const result = descriptorFor(chapter, baseValues(chapter), []);
    expect(result.ok && result.descriptor).toMatchObject({
      parentSourceItemId: "00000000-0000-4000-8000-0000000000bb"
    });
  });

  it("refuses a save whose required value is missing, by name, and never rebuilds it", () => {
    const note = {
      ...paper(),
      type: "DailyNote",
      metadata: { descriptor: { type: "DailyNote", title: "Monday" } }
    } as SourceDetail;
    expect(descriptorFor(note, { ...baseValues(note), title: "Tuesday" }, ["title"])).toEqual({
      ok: false,
      problem: { field: "noteDate", reason: "required" }
    });
  });

  it("drops only the carried keys the schema refuses when a form save merges them", () => {
    const built = descriptorFor(paper(), { ...baseValues(paper()), venue: "Urban Review" }, [
      "venue"
    ]);
    if (!built.ok) throw new Error("the paper builds");
    const merged = preserveDescriptorDetails(
      built.descriptor,
      {
        ...(paper().metadata.descriptor as Record<string, unknown>),
        tableOfContents: [{ number: "1", title: "Introduction" }],
        legacyField: "x"
      },
      { ...baseValues(paper()), venue: "Urban Review" }
    ) as Record<string, unknown>;
    expect(merged.tableOfContents).toEqual([{ number: "1", title: "Introduction" }]);
    expect(merged).not.toHaveProperty("legacyField");
    expect(merged.venue).toBe("Urban Review");
  });

  it("reads an author line typed back to the stored one as no change (m2)", () => {
    const detail = paper();
    const base = baseValues(detail);
    const typed = typeValue(base, {}, "creators", "R. Andrade\nL. Quispe");
    expect(typed).toEqual({});
    expect(changedNames(base, { creators: "R. Andrade\nL. Quispe" }, fieldOrder(detail))).toEqual(
      []
    );
    expect(typeValue(base, {}, "tags", "streets,  mobility")).toEqual({});
  });
});

/** A book an older import stored (the round-3 probe): over the tag cap, and values its kind refuses. */
const oldBook = (): SourceDetail => {
  const detail = paper();
  return {
    ...detail,
    type: "Book",
    title: "O livro",
    metadata: {
      ...detail.metadata,
      descriptor: {
        type: "Book",
        title: "O livro",
        language: "pt-BR",
        creators: [
          { name: "Ana", role: "ilustrador" },
          { name: "Rui", role: "autor", externalIds: { orcid: "x" } }
        ],
        tags: ["Rio, RJ", ...Array.from({ length: 200 }, (_, index) => `t${index}`)],
        provenance: {},
        isbn13: "9780306406158",
        publicationDate: "199",
        url: "not a url",
        edition: "2"
      }
    }
  } as SourceDetail;
};

describe("stored values a save would drop (N1)", () => {
  const said = (detail: SourceDetail, typed: string[] = []) =>
    lossesFor(detail, typed).map(({ field, reason, value, count, cap }) =>
      [field, reason, value, count, cap].filter((part) => part !== undefined).join(":")
    );

  it("names each one: the overflow past a list's cap, a refused value, a role read as contributor", () => {
    expect(said(oldBook()).sort()).toEqual([
      "creators:role:ilustrador",
      "isbn13:invalid:9780306406158",
      "publicationDate:invalid:199",
      "tags:overflow:t199:1:200",
      // A key a book does not hold: named by its stored name.
      "url:unknown:not a url"
    ]);
  });

  it("keeps a creator's losses named while the person keeps that creator in a typed field (Q1)", () => {
    // The round-4 probe: a role outside the list and an old detail, then the person adds a line.
    const detail = {
      ...paper(),
      type: "Book",
      title: "O livro",
      metadata: {
        descriptor: {
          type: "Book",
          title: "O livro",
          language: "pt-BR",
          creators: [{ name: "Ana", role: "ilustrador", nickname: "Aninha", sortName: "" }]
        }
      }
    } as SourceDetail;
    const base = baseValues(detail);
    // The field shows what is stored: the role word as stored, never the role a save makes of it.
    expect(base.creators).toBe("ilustrador: Ana");
    const lost = (creators: string) =>
      lossesFor(detail, ["creators"], { ...base, creators }).map(
        ({ reason, value, subject }) => `${reason}:${value}:${subject ?? ""}`
      );
    expect(lost("ilustrador: Ana\nauthor: Zé")).toEqual([
      "role:ilustrador:Ana",
      "unknown:Aninha:Ana"
    ]);
    // A role the person rewrote is theirs; the old detail stays named while Ana is kept.
    expect(lost("editor: Ana\nZé")).toEqual(["unknown:Aninha:Ana"]);
    // A blank stored detail is no loss.
    expect(lost("ilustrador: Ana").some((line) => line.includes("sortName"))).toBe(false);
    // A new set of losses has a new name: a save asked over one set asks again over another (Q3).
    expect(lossKey(lossesFor(detail, []))).not.toBe(
      lossKey(lossesFor(detail, ["creators"], { ...base, creators: "editor: Ana" }))
    );
  });

  it("names every detail of a stored creator no line is any more: Zé in Ana's place is new (A1)", () => {
    const detail = {
      ...paper(),
      type: "Book",
      title: "O livro",
      metadata: {
        descriptor: {
          type: "Book",
          title: "O livro",
          language: "pt-BR",
          creators: [
            {
              name: "Ana",
              role: "ilustrador",
              nickname: "Aninha",
              sortName: "Prado, Ana",
              externalIds: { orcid: "A-1" }
            }
          ]
        }
      }
    } as SourceDetail;
    const base = baseValues(detail);
    const lost = (creators: string) =>
      lossesFor(detail, ["creators"], { ...base, creators }).map(
        ({ reason, value, subject }) => `${reason}:${value}:${subject ?? ""}`
      );
    // Her nickname, sort name and ORCID, each with her name; her role goes with her.
    expect(lost("author: Zé")).toEqual(["unknown:Aninha:Ana", "details:Prado, Ana, A-1:Ana"]);
    const saved = descriptorFor(detail, { ...base, creators: "author: Zé" }, ["creators"]);
    expect(saved.ok && saved.descriptor.creators).toEqual([{ name: "Zé", role: "author" }]);
  });

  it("keeps a stored legacy role word on a renamed creator: the role is named, the ORCID kept (A2)", () => {
    const detail = {
      ...paper(),
      type: "Book",
      title: "O livro",
      metadata: {
        descriptor: {
          type: "Book",
          title: "O livro",
          language: "pt-BR",
          creators: [{ name: "Ana", role: "ilustrador", externalIds: { orcid: "A-1" } }]
        }
      }
    } as SourceDetail;
    const base = baseValues(detail);
    const values = { ...base, creators: "ilustrador: Ana Maria" };
    // "Ana Maria" keeps Ana's ORCID under a longer name: named for a check too (D1).
    expect(
      lossesFor(detail, ["creators"], values).map(({ reason, value }) => `${reason}:${value}`)
    ).toEqual(["role:ilustrador", "carried:A-1"]);
    const saved = descriptorFor(detail, values, ["creators"]);
    expect(saved.ok && saved.descriptor.creators).toEqual([
      { name: "Ana Maria", role: "contributor", externalIds: { orcid: "A-1" } }
    ]);
    // The field after the save reads what was saved.
    const after = {
      ...detail,
      metadata: {
        descriptor: {
          ...(detail.metadata.descriptor as Record<string, unknown>),
          creators: saved.ok ? saved.descriptor.creators : []
        }
      }
    } as SourceDetail;
    expect(baseValues(after).creators).toBe("contributor: Ana Maria");
  });

  describe("details a written creator keeps under another name (D1)", () => {
    const withCreators = (creators: unknown[]): SourceDetail => {
      const detail = paper();
      return {
        ...detail,
        metadata: {
          descriptor: { ...(detail.metadata.descriptor as Record<string, unknown>), creators }
        }
      } as SourceDetail;
    };
    const person = (name: string, orcid?: string, sortName?: string) => ({
      name,
      role: "author",
      ...(sortName ? { sortName } : {}),
      ...(orcid ? { externalIds: { orcid } } : {})
    });
    const carried = (detail: SourceDetail, creators: string) =>
      lossesFor(detail, ["creators"], { ...baseValues(detail), creators })
        .filter((loss) => loss.reason === "carried")
        .map(({ subject, from, details }) => ({ subject, from, details }));

    it("(a) a near name keeps the ORCID and the sort name, both named", () => {
      const detail = withCreators([person("Ana Lima", "A-1", "Lima, Ana")]);
      expect(carried(detail, "Ana Lira")).toEqual([
        {
          subject: "Ana Lira",
          from: "Ana Lima",
          details: [
            ["sortName", "Lima, Ana"],
            ["orcid", "A-1"]
          ]
        }
      ]);
    });

    it("(b) an initial changed keeps the ORCID, named", () => {
      const detail = withCreators([person("J. Silva", "J-1")]);
      expect(carried(detail, "M. Silva")).toEqual([
        { subject: "M. Silva", from: "J. Silva", details: [["orcid", "J-1"]] }
      ]);
    });

    it("(c) a surname alone given to one of two written names, named", () => {
      const detail = withCreators([person("Silva", "S-1")]);
      expect(carried(detail, "Maria Silva\nJoão Silva")).toEqual([
        { subject: "Maria Silva", from: "Silva", details: [["orcid", "S-1"]] }
      ]);
    });

    it("(d) a letter changed in each of three names: each carried detail named", () => {
      const detail = withCreators([
        person("Ana Lima", "1"),
        person("Bruno Reis", "2"),
        person("Caio Melo", "3")
      ]);
      expect(carried(detail, "Ana Luma\nBruna Reis\nCaia Melo")).toEqual([
        { subject: "Ana Luma", from: "Ana Lima", details: [["orcid", "1"]] },
        { subject: "Bruna Reis", from: "Bruno Reis", details: [["orcid", "2"]] },
        { subject: "Caia Melo", from: "Caio Melo", details: [["orcid", "3"]] }
      ]);
    });

    it("asks nothing for case, accents or spaces, nor for a near name with no details", () => {
      const detail = withCreators([person("Ana Souza", "A-1", "Souza, Ana"), person("Bia Reis")]);
      expect(
        lossesFor(detail, ["creators"], { ...baseValues(detail), creators: "ANA  SOUZÁ\nBia Reis" })
      ).toEqual([]);
      expect(
        lossesFor(detail, ["creators"], { ...baseValues(detail), creators: "Ana Souza\nBia Rios" })
      ).toEqual([]);
    });

    it("pairs with the creators the save reads: a refused name carries nothing, and is named once (M2)", () => {
      const long = "x".repeat(301);
      const detail = withCreators([
        { name: "   ", role: "author", externalIds: { orcid: "Z" } },
        person(long, "LONG"),
        person("R. Andrade", "O-1")
      ]);
      const values = { ...baseValues(detail), creators: `${"x".repeat(299)}\nR. Andreda` };
      const losses = lossesFor(detail, ["creators"], values).map(
        ({ reason, subject, detailKey }) => `${reason}:${subject ?? ""}:${detailKey ?? ""}`
      );
      // The blank entry once, as having no name; the long one once, as too long; only Andrade's
      // ORCID is carried, and the save carries exactly that.
      expect(losses).toEqual(["invalid::", "invalid::name", "carried:R. Andreda:"]);
      const saved = descriptorFor(detail, values, ["creators"]);
      expect(saved.ok && saved.descriptor.creators).toEqual([
        { name: "x".repeat(299), role: "author" },
        { name: "R. Andreda", role: "author", externalIds: { orcid: "O-1" } }
      ]);
    });

    it("names the identifiers and sort name a removed invalid entry takes along (T243)", () => {
      const long = "x".repeat(301);
      const detail = withCreators([
        { name: "   ", role: "author", sortName: "Lima, Ana", externalIds: { orcid: "Z-1" } },
        { name: long, role: "author", externalIds: { isni: "I-2" } },
        { name: "", role: "author" },
        person("R. Andrade", "O-1")
      ]);
      // Untyped: any save names them; typed: the entries were never lines, so they stay named.
      for (const losses of [
        lossesFor(detail, []),
        lossesFor(detail, ["creators"], { ...baseValues(detail), creators: "R. Andrade" })
      ])
        expect(
          losses
            .filter((loss) => loss.reason === "invalid")
            .map(({ detailKey, details }) => [detailKey ?? "", details ?? []])
        ).toEqual([
          [
            "",
            [
              ["sortName", "Lima, Ana"],
              ["orcid", "Z-1"]
            ]
          ],
          ["name", [["isni", "I-2"]]],
          ["", []]
        ]);
      // The lines name each one by its label, never inside a cut stored form.
      const t = createTranslator("pt-BR");
      const lines = lossesFor(detail, [])
        .filter((loss) => loss.reason === "invalid")
        .map((loss) => lossItem(t, loss));
      expect(lines[0]).toBe(
        "Entrada de Autoria sem nome: é removida, com o ORCID Z-1 e o nome de ordenação “Lima, Ana”."
      );
      expect(lines[1]).toContain("o nome passa de 300 caracteres; é removida, com o ISNI I-2.");
      expect(lines[2]).toBe(
        t("sourcePage.inPlaceEdit.lossItemCreatorNoName", {
          values: { field: "Autoria", value: '{"name":"","role":"author"}' }
        })
      );
    });

    it("is another set when the typed name changes again, so the save asks again", () => {
      const detail = withCreators([person("Ana Lima", "A-1")]);
      const key = (creators: string) =>
        lossKey(lossesFor(detail, ["creators"], { ...baseValues(detail), creators }));
      expect(key("Ana Lira")).not.toBe(key("Ana Lyra"));
      expect(key("Ana Lira")).toBe(key("Ana Lira"));
    });
  });

  it("names a stored title the save would replace with the source's own (minor 4)", () => {
    const detail = paper();
    const descriptor = detail.metadata.descriptor as Record<string, unknown>;
    const renamed = {
      ...detail,
      title: "The column title",
      metadata: { ...detail.metadata, descriptor: { ...descriptor, title: "The stored title" } }
    } as SourceDetail;
    expect(lossesFor(renamed, [])[0]).toMatchObject({
      field: "title",
      reason: "title",
      value: "The stored title",
      to: "The column title"
    });
    // A rename types the title: its own act, nothing named.
    expect(lossesFor(renamed, ["title"])).toEqual([]);
    // The same title in both places is no loss.
    expect(lossesFor({ ...renamed, title: "The stored title" }, [])).toEqual([]);
  });

  it("a list over its cap keeps its first entries up to the cap: only the overflow leaves", () => {
    const { descriptor } = cleanDescriptor(oldBook());
    const tags = descriptor.tags as string[];
    expect(tags).toHaveLength(200);
    expect(tags[0]).toBe("Rio, RJ");
    expect(tags[199]).toBe("t198");
    // An alias names the same role ("autor"): no loss; its identifier stays.
    expect(descriptor.creators).toEqual([
      { name: "Ana", role: "contributor" },
      { name: "Rui", role: "author", externalIds: { orcid: "x" } }
    ]);
  });

  it("a rename and a one-field form save still drop them (the page asks first); a typed field is the person's own act", () => {
    const detail = oldBook();
    const base = baseValues(detail);
    const typed = typeValue(base, {}, "edition", "3");
    const names = changedNames(base, { ...base, ...typed }, fieldOrder(detail));
    expect(names).toEqual(["edition"]);
    expect(said(detail, names)).toHaveLength(5);
    const saved = descriptorFor(detail, { ...base, ...typed }, names);
    expect(saved.ok ? "ok" : JSON.stringify(saved.problem)).toBe("ok");
    if (!saved.ok) return;
    expect(saved.descriptor).toMatchObject({ edition: "3", title: "O livro" });
    expect(saved.descriptor).not.toHaveProperty("isbn13");
    expect(saved.descriptor).not.toHaveProperty("publicationDate");
    expect(saved.descriptor).not.toHaveProperty("url");
    expect((saved.descriptor.tags as string[]).length).toBe(200);
    // Typing a valid ISBN replaces the refused one: that loss is no longer asked about.
    const isbn = typeValue(base, {}, "isbn13", "9780306406157");
    const isbnNames = changedNames(base, { ...base, ...isbn }, fieldOrder(detail));
    expect(said(detail, isbnNames).some((line) => line.startsWith("isbn13"))).toBe(false);
    const fixed = descriptorFor(detail, { ...base, ...isbn }, isbnNames);
    expect(fixed.ok && (fixed.descriptor as Record<string, unknown>).isbn13).toBe("9780306406157");
  });

  it("the form shows a refused value in its field, flagged, and what it keeps is the valid rest", () => {
    const detail = oldBook();
    const flagged = flaggedFields(detail);
    // The form has no field for a key the kind does not hold ("url" on a book): the line names it.
    expect([...flagged.keys()].sort()).toEqual(["creators", "isbn13", "publicationDate", "tags"]);
    const shown = baseValues(detail);
    expect(shown.isbn13).toBe("9780306406158");
    expect(shown.publicationDate).toBe("199");
    expect(keptValues(detail).isbn13 ?? "").toBe("");
  });

  it("asks nothing when nothing would be dropped", () => {
    expect(said(paper())).toEqual([]);
  });
});

describe("a refused save's recovery", () => {
  it("keeps each typed field, drops one the newer version already holds, rings the both-sides ones", () => {
    const before = { title: "A", venue: "J1", volume: "1", year: "2020" };
    const fresh = { title: "A", venue: "J2", volume: "2", year: "2020" };
    const typed = { venue: "J3", volume: "2", year: "2021" };
    expect(reloadKeeping({ before, fresh, typed })).toEqual({
      typed: { venue: "J3", year: "2021" },
      ringed: ["venue"]
    });
  });

  it("keeps the text and says it replaces the newer one only when the other side changed it", () => {
    expect(reloadText({ before: "a", fresh: "b", mine: "c" })).toEqual({
      text: "c",
      overNewer: true
    });
    expect(reloadText({ before: "a", fresh: "a", mine: "c" })).toEqual({
      text: "c",
      overNewer: false
    });
    expect(reloadText({ before: "a", fresh: "c", mine: "c" })).toEqual({
      text: null,
      overNewer: false
    });
  });
});

describe("the catalogue's change list", () => {
  const candidate: EnrichmentCandidate = {
    id: "c1",
    provider: "crossref",
    title: "Complete streets",
    creators: [],
    year: 2024,
    values: { venue: "Journal of Urban Studies", pageStart: "14", doi: "10.1000/streets" },
    provenance: {}
  };

  it("lists the fields that differ, the same ones apart, a typed one marked", () => {
    const detail = paper();
    const base = baseValues(detail);
    const typed = typeValue(base, {}, "pageStart", "13");
    const { changes, same } = catalogueChanges({
      candidate,
      fields: formFields(detail),
      shown: shownValues(base, typed),
      typed
    });
    expect(changes.map((change) => change.name).sort()).toEqual(["doi", "pageStart"]);
    expect(changes.find((change) => change.name === "pageStart")).toMatchObject({
      from: "13",
      to: "14",
      typed: true
    });
    expect(changes.find((change) => change.name === "doi")?.typed).toBe(false);
    expect(same).toContain("venue");
    expect(changes.map((change) => change.name)).not.toContain("title");
  });

  it("sends the identifier before the title, and nothing for a kind without a catalogue", () => {
    const detail = paper();
    expect(lookupQuery(detail, { ...baseValues(detail), doi: " 10.1/x " })).toEqual({
      kind: "doi",
      value: "10.1/x"
    });
    expect(lookupQuery(detail, baseValues(detail))).toEqual({
      kind: "title",
      value: detail.title
    });
    const note = { ...detail, type: "PersonalNote" as const };
    expect(lookupQuery(note, baseValues(note))).toBeNull();
  });
});

describe("the persistent line", () => {
  const marked = (metadata: Record<string, unknown>) => ({
    ...paper(),
    metadata: { ...paper().metadata, ...metadata }
  });

  it("reads summaryStale and contentChangedAt", () => {
    expect(
      staleText(marked({ summaryStale: true, contentChangedAt: "2026-11-15T10:00:00Z" }), false)
    ).toEqual({ changedAt: "2026-11-15T10:00:00Z" });
    expect(staleText(marked({ summaryStale: true }), false)).toEqual({ changedAt: null });
    expect(staleText(marked({ summaryStale: true, contentChangedAt: "soon" }), false)).toEqual({
      changedAt: null
    });
  });

  it("is absent once the notes follow the text, and on a source with parts", () => {
    expect(staleText(marked({ contentChangedAt: "2026-11-15T10:00:00Z" }), false)).toBeNull();
    expect(staleText(marked({ summaryStale: true }), true)).toBeNull();
  });
});

describe("the Details read list after a save (B1)", () => {
  it("shows every field an edit form can hold when it has a value, the pages as one row", () => {
    const kinds = [
      "PersonalNote",
      "DailyNote",
      "WebArticle",
      "Book",
      "BookChapter",
      "PeriodicalIssue",
      "AcademicPaper",
      "DocumentSection",
      "StandaloneArticle",
      "Video",
      "GenericDocument"
    ] as const;
    for (const kind of kinds) {
      const names = detailFields(kind).map((field) => field.name);
      const descriptor = Object.fromEntries(
        names.map((name) => [name, name === "creators" ? [{ name: "Ana", role: "author" }] : "x"])
      ) as Record<string, unknown>;
      if (names.includes("pageStart")) {
        delete descriptor.pageStart;
        delete descriptor.pageEnd;
        descriptor.pages = { start: "41", end: "66" };
      }
      const shown = new Map(metadataEntries({ descriptor }));
      for (const name of names)
        if (name === "pageStart" || name === "pageEnd")
          expect(shown.get("pages"), kind).toBe("41–66");
        else expect(shown.has(name), `${kind} ${name}`).toBe(true);
    }
  });
});

describe("the update's consequence line, with its numbers (T243)", () => {
  it("says how many generated notes are archived and how many of the person's move, then that nothing is deleted", () => {
    const t = createTranslator("pt-BR");
    expect(consequenceText(t, { archived: 3, kept: 2 })).toBe(
      "Atualizar arquiva as 3 notas geradas antes e gera notas novas. As 2 notas que você editou ou aprovou passam para “Notas do texto anterior” e saem do Perguntar e da busca. Nada é apagado."
    );
    expect(consequenceText(t, { archived: 1, kept: 1 })).toBe(
      "Atualizar arquiva a nota gerada antes e gera notas novas. A nota que você editou ou aprovou passa para “Notas do texto anterior” e sai do Perguntar e da busca. Nada é apagado."
    );
    expect(consequenceText(t, { archived: 0, kept: 0 })).toBe(
      "Atualizar gera notas novas. Nada é apagado."
    );
    // Without numbers, T241's line.
    expect(consequenceText(t, undefined)).toBe(t("sourcePage.inPlaceEdit.updateConsequence"));
    for (const language of ["en", "es", "fr", "it"])
      expect(consequenceText(createTranslator(language), { archived: 4, kept: 2 })).not.toMatch(
        /sourcePage\.|\{/u
      );
  });
});
