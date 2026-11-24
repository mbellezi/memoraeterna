import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";
import { SourceDescriptorSchema } from "@app/domain";
import type { EnrichmentCandidate, SourceDetail } from "../../../../../shared/ipc";
import { cutLoss, cutLossValue, LossList, lossCounts, lossItem } from "./EditFooter";
import { bookDetail } from "../source-workbench-fixtures";
import { consequenceLines } from "./EditStrips";
import { sourceFixture } from "../source-panel-fixtures";
import { metadataEntries } from "../source-parts";
import { detailFields } from "../../import/field-registry";
import {
  creatorRoleKnown,
  creatorRoleOf,
  preserveDescriptorDetails
} from "../../import/descriptor-values";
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
    // Every value that goes is named (N1), but an empty entry and the app's own provenance; a
    // cover kept names the detail it drops too (T243 R3), and an entry is said as stored keys.
    expect(losses.map(({ field, reason, value }) => `${field}:${reason}:${value}`).sort()).toEqual([
      "cover:invalid:“width”: 300",
      "creators:invalid:“role”: author",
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
              ["role", "author"],
              ["sortName", "Lima, Ana"],
              ["externalIds.orcid", "Z-1"]
            ]
          ],
          [
            "name",
            [
              ["role", "author"],
              ["externalIds.isni", "I-2"]
            ]
          ],
          ["", [["role", "author"]]]
        ]);
      // The lines name each one by its label, never inside a cut stored form.
      const t = createTranslator("pt-BR");
      const lines = lossesFor(detail, [])
        .filter((loss) => loss.reason === "invalid")
        .map((loss) => lossItem(t, loss));
      expect(lines[0]).toBe(
        "Entrada de Autoria sem nome: é removida, com o ORCID Z-1, o nome de ordenação “Lima, Ana” e o papel “author”."
      );
      expect(lines[1]).toContain(
        "o nome passa de 300 caracteres; é removida, com o ISNI I-2 e o papel “author”."
      );
      // T243 R3: the name whole (301 characters), never cut inside the stored form.
      expect(lines[1]).toContain(long);
      expect(lines[2]).toBe("Entrada de Autoria sem nome: é removida, com o papel “author”.");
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
    ).toMatchObject({ changedAt: "2026-11-15T10:00:00Z" });
    expect(staleText(marked({ summaryStale: true }), false)).toEqual({
      changedAt: null,
      textPending: false
    });
    expect(staleText(marked({ summaryStale: true, contentChangedAt: "soon" }), false)).toEqual({
      changedAt: null,
      textPending: false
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

describe("the update's list, with its numbers (T243, A4)", () => {
  const said = (lines: ReturnType<typeof consequenceLines>) => lines.map((line) => line.text);
  it("lists each group on its own line, one verb per act, the counts adding up to the tab's", () => {
    const t = createTranslator("pt-BR");
    expect(said(consequenceLines(t, { archived: 3, kept: 2, others: 2 }))).toEqual([
      "3 notas geradas pelo app: saem das listas, do Perguntar e da busca, sem ser apagadas",
      "2 notas que você editou ou aprovou: passam para “Notas do texto anterior”",
      "2 outras notas: ficam como estão"
    ]);
    expect(said(consequenceLines(t, { archived: 1, kept: 1, others: 1 }))).toEqual([
      "1 nota gerada pelo app: sai das listas, do Perguntar e da busca, sem ser apagada",
      "1 nota que você editou ou aprovou: passa para “Notas do texto anterior”",
      "1 outra nota: fica como está"
    ]);
    // T243 r3: what archiving does in the person's terms, as main does it
    // (`atomicNoteRepository.replaceGeneratedForSource`: status "archived", nothing deleted; the
    // Source page lists only current notes and the kept previous ones, Ask and search only current
    // ones), never a place where they could be read again.
    // An empty group is no line; with no notes at all, what the update does.
    expect(said(consequenceLines(t, { archived: 0, kept: 2 }))).toEqual([
      "2 notas que você editou ou aprovou: passam para “Notas do texto anterior”"
    ]);
    expect(said(consequenceLines(t, { archived: 0, kept: 0 }))).toEqual([
      "Atualizar gera notas novas."
    ]);
    // Without numbers, T241's sentence.
    expect(said(consequenceLines(t, undefined))).toEqual([
      t("sourcePage.inPlaceEdit.updateConsequence")
    ]);
    for (const language of ["en", "es", "fr", "it"])
      for (const line of consequenceLines(createTranslator(language), {
        archived: 4,
        kept: 2,
        others: 1
      }))
        expect(line.text).not.toMatch(/sourcePage\.|\{/u);
  });

  it("says the person's notes move only while a saved text is pending, never on a part's mark (R6)", () => {
    const t = createTranslator("pt-BR");
    const base = paper();
    const marked = (metadata: Record<string, unknown>, summaries: string[] = []) =>
      ({
        ...base,
        metadata: { ...base.metadata, ...metadata },
        summaries: summaries.map((generatedAt, index) => ({
          id: `00000000-0000-4000-8000-0000000005${String(index).padStart(2, "0")}`,
          summary: "s",
          provider: "p",
          model: "m",
          promptVersion: "v",
          generatedAt
        }))
      }) as SourceDetail;
    // A text saved, no summary made since: the notes the person edited move.
    expect(
      staleText(marked({ summaryStale: true, contentChangedAt: "2026-11-20T10:00:00.000Z" }), false)
    ).toEqual({ changedAt: "2026-11-20T10:00:00.000Z", textPending: true });
    // The mark alone (main's `markAncestorSummariesStale` writes no date): no text to supersede.
    expect(staleText(marked({ summaryStale: true }), false)?.textPending).toBe(false);
    // A change older than the newest summary: the mark is a later part's, not the text's.
    expect(
      staleText(
        marked({ summaryStale: true, contentChangedAt: "2026-11-20T10:00:00.000Z" }, [
          "2026-11-21T10:00:00.000Z"
        ]),
        false
      )?.textPending
    ).toBe(false);
    // With no text to supersede, the person's notes stay as the others do: two groups.
    expect(said(consequenceLines(t, { archived: 3, kept: 2, others: 1 }, false))).toEqual([
      "3 notas geradas pelo app: saem das listas, do Perguntar e da busca, sem ser apagadas",
      "3 outras notas: ficam como estão"
    ]);
    expect(said(consequenceLines(t, undefined, false)).join(" ")).not.toContain(
      "Notas do texto anterior"
    );
  });
});

/**
 * T243 R3: a removed stored entry is named whole. The ORACLE is the leaf-by-leaf difference of the
 * stored descriptor and `cleanDescriptor`'s output, made here apart from `lossesFor`: every leaf
 * value the save drops or changes must be in the full text of the loss list (the lines uncut).
 */
describe("every stored value a save drops is named, whole (T243 R3)", () => {
  const t = createTranslator("pt-BR");
  const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);
  const isBlank = (value: unknown): boolean =>
    value === undefined ||
    value === null ||
    (typeof value === "string" && value.trim() === "") ||
    (Array.isArray(value) && value.every(isBlank)) ||
    (isObject(value) && Object.values(value).every(isBlank));
  const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);
  /** Every non-blank leaf the stored value holds and the cleaned one no longer holds as it was. */
  const droppedLeaves = (stored: unknown, cleaned: unknown, path: string, out: string[][]) => {
    if (isBlank(stored)) return;
    if (Array.isArray(stored)) {
      const left = Array.isArray(cleaned) ? [...cleaned] : [];
      for (const entry of stored) {
        // An entry kept is the first one left equal to it, or (an entry rebuilt, a creator) with its name.
        let at = left.findIndex((each) => same(each, entry));
        if (at < 0 && isObject(entry))
          at = left.findIndex((each) => isObject(each) && same(each.name, entry.name));
        const match = at >= 0 ? left.splice(at, 1)[0] : undefined;
        droppedLeaves(entry, match, `${path}[]`, out);
      }
      return;
    }
    if (isObject(stored)) {
      for (const [key, entry] of Object.entries(stored))
        droppedLeaves(entry, isObject(cleaned) ? cleaned[key] : undefined, `${path}.${key}`, out);
      return;
    }
    // A role written in another spelling of a listed role ("autor") names the same role: unchanged.
    if (
      path.endsWith("creators[].role") &&
      typeof stored === "string" &&
      creatorRoleKnown(stored) &&
      cleaned === creatorRoleOf(stored)
    )
      return;
    if (!same(stored, cleaned)) out.push([path, String(stored)]);
  };

  // Seeded (mulberry32, seed 243): the same descriptors on every run.
  let state = 243;
  const random = () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
  const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!;
  const words = ["Lima", "Ana", "São Paulo", "“aspas”", "a; b", "x: y", "0000-0002", "ç", "Rui"];
  const text = (long = false): string => {
    const count =
      long && random() < 0.4 ? 40 + Math.floor(random() * 30) : 1 + Math.floor(random() * 4);
    return Array.from({ length: count }, () => pick(words)).join(" ");
  };
  const keyName = () => pick(["nickname", "affiliation", "note", "x", "old", "legacyId", "orcid"]);
  const scalar = (): unknown =>
    pick([
      () => text(true),
      () => Math.floor(random() * 1e9),
      () => random() < 0.5,
      () => null,
      () => "  "
    ])();
  const value = (depth = 0): unknown => {
    const roll = random();
    if (depth > 1 || roll < 0.55) return scalar();
    if (roll < 0.8)
      return Array.from({ length: 1 + Math.floor(random() * 3) }, () => value(depth + 1));
    return Object.fromEntries(
      Array.from({ length: 1 + Math.floor(random() * 3) }, () => [keyName(), value(depth + 1)])
    );
  };
  const creator = (): unknown => {
    const entry: Record<string, unknown> = {};
    const name = random();
    entry.name = name < 0.6 ? text() : name < 0.75 ? "" : name < 0.85 ? "N".repeat(301) : scalar();
    if (random() < 0.7) entry.role = pick(["author", "autor", "translator", "ilustrador", 5, ""]);
    if (random() < 0.4) entry.sortName = random() < 0.8 ? text() : scalar();
    if (random() < 0.4) entry.affiliation = random() < 0.8 ? text(true) : scalar();
    if (random() < 0.4)
      entry.externalIds =
        random() < 0.6
          ? { [pick(["orcid", "isni", "scopus"])]: random() < 0.7 ? text() : scalar() }
          : scalar();
    if (random() < 0.3) entry[keyName()] = value(1);
    return random() < 0.05 ? scalar() : entry;
  };
  const descriptorOf = (): Record<string, unknown> => {
    const base = { ...(paper().metadata.descriptor as Record<string, unknown>) };
    base.creators = Array.from({ length: Math.floor(random() * 4) }, creator);
    for (let extra = Math.floor(random() * 3); extra > 0; extra -= 1) base[keyName()] = value();
    if (random() < 0.3)
      base.tags = Array.from({ length: 1 + Math.floor(random() * 4) }, () =>
        random() < 0.8 ? text() : scalar()
      );
    if (random() < 0.15) base.tags = Array.from({ length: 203 }, (_, index) => `tag ${index}`);
    if (random() < 0.2)
      base.cover = {
        assetId: random() < 0.5 ? "00000000-0000-4000-8000-000000000a01" : text(),
        [keyName()]: scalar()
      };
    if (random() < 0.2) base.doi = scalar();
    if (random() < 0.1) base.title = scalar();
    return base;
  };

  it("seed 243: every leaf the save drops or changes is in the loss list's full text", () => {
    let dropped = 0;
    let lines = 0;
    let long = 0;
    for (let round = 0; round < 400; round += 1) {
      const stored = descriptorOf();
      const detail = paper();
      const sample = {
        ...detail,
        metadata: { ...detail.metadata, descriptor: stored }
      } as SourceDetail;
      const cleaned = cleanDescriptor(sample).descriptor;
      const losses = lossesFor(sample, []);
      const full = losses.map((loss) => lossItem(t, loss)).join("\n");
      lines += losses.length;
      long += losses.filter((loss) => cutLoss(loss) !== null).length;
      const out: string[][] = [];
      for (const [key, entry] of Object.entries(stored)) {
        // The kind is the record's own; the provenance is the app's record of where values came from.
        if (key === "type" || key === "provenance") continue;
        droppedLeaves(entry, cleaned[key], key, out);
      }
      dropped += out.length;
      for (const [path, leaf] of out)
        expect(full, `round ${round}: “${path}” = ${leaf} is dropped unnamed`).toContain(leaf);
    }
    expect(dropped).toBeGreaterThan(400);
    expect(lines).toBeGreaterThan(400);
    expect(long).toBeGreaterThan(20);
  });

  it("an entry removed whole names every detail, with the app's label or else its stored key in quotes", () => {
    const detail = paper();
    const entry = {
      name: "",
      role: "translator",
      sortName: "Lima, Ana",
      affiliation: "Universidade de São Paulo",
      nickname: "Aninha",
      externalIds: { orcid: 18250097, scopus: "S-1" }
    };
    const sample = {
      ...detail,
      metadata: {
        ...detail.metadata,
        descriptor: {
          ...(detail.metadata.descriptor as Record<string, unknown>),
          creators: [entry, { name: "R. Andrade", role: "author" }]
        }
      }
    } as SourceDetail;
    const said = lossesFor(sample, []).map((loss) => lossItem(t, loss));
    expect(said).toEqual([
      "Entrada de Autoria sem nome: é removida, com o ORCID 18250097, o “scopus” S-1, o nome de ordenação “Lima, Ana”, o papel “translator”, a afiliação “Universidade de São Paulo” e o campo “nickname”: “Aninha”."
    ]);
  });

  it("a value over 200 characters is cut at a word, whole on “ver tudo”; up to 200 it is whole", () => {
    const short = "a ".repeat(100).trim();
    expect(short.length).toBeLessThanOrEqual(200);
    expect(cutLossValue(short)).toBeNull();
    const long = `${"palavra ".repeat(40)}fim`;
    const cut = cutLossValue(long)!;
    expect(cut.length).toBeLessThanOrEqual(200);
    expect(cut.endsWith("palavra…")).toBe(true);
    expect(long.startsWith(cut.slice(0, -1))).toBe(true);
  });

  /** The paper with one stored creator and extra stored keys (the verifier's probe, V6). */
  const paperWith = (extra: Record<string, unknown>): SourceDetail => {
    const detail = paper();
    return {
      ...detail,
      metadata: {
        ...detail.metadata,
        descriptor: {
          ...(detail.metadata.descriptor as Record<string, unknown>),
          creators: [{ name: "R. Andrade", role: "author" }],
          ...extra
        }
      }
    } as SourceDetail;
  };

  it("V6: the 200-character rule is on the value: a 180-character value is whole in a longer line", () => {
    const value = `${"palavra ".repeat(22)}fim`.slice(0, 176).padEnd(180, "x");
    expect(value.length).toBe(180);
    const loss = lossesFor(paperWith({ nota: value }), []).find((each) => each.key === "nota")!;
    const line = lossItem(t, loss);
    expect(line.length).toBeGreaterThan(200);
    expect(cutLoss(loss)).toBeNull();
    // A value of 201 characters is cut, and the line keeps its wording whole around it.
    const over = lossesFor(paperWith({ nota: `${value} ${"y".repeat(20)}` }), []).find(
      (each) => each.key === "nota"
    )!;
    const shown = lossItem(t, cutLoss(over)!);
    expect(shown).toContain("…");
    expect(shown.startsWith("nota “palavra")).toBe(true);
    expect(shown.endsWith(lossItem(t, over).slice(-20))).toBe(true);
  });

  it("V6: a cut never splits a surrogate pair, and counts code points", () => {
    const text = `${"a".repeat(198)}😀${"b".repeat(20)}`;
    const cut = cutLossValue(text)!;
    const lone = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u;
    expect(lone.test(cut), JSON.stringify(cut.slice(-3))).toBe(false);
    expect(cut.endsWith("😀…")).toBe(true);
    // 200 emoji are 200 characters for the rule (400 UTF-16 units): whole.
    expect(cutLossValue("😀".repeat(200))).toBeNull();
  });

  it("ruling (V6): an identifier the save rewrites to the same identifier in canonical form is no loss and stays unnamed", () => {
    // The schema stores a DOI given as a doi.org URL as the bare DOI and an ISBN without its
    // hyphens: the same identifier, so no line names it. Pinned here, so a change is a decision.
    const doiPaper = paperWith({ doi: "https://doi.org/10.1000/ABC.123" });
    const sent = descriptorFor(doiPaper, { title: "Novo título" }, ["title"]);
    expect(sent.ok).toBe(true);
    const stored = SourceDescriptorSchema.parse(sent.ok ? sent.descriptor : {}); // main's parse
    const book = bookDetail("pt-BR", Date.parse("2026-11-20T12:00:00.000Z"));
    const isbnBook = {
      ...book,
      metadata: {
        ...book.metadata,
        descriptor: {
          ...(book.metadata.descriptor as Record<string, unknown>),
          isbn13: "978-0-306-40615-7"
        }
      }
    } as SourceDetail;
    const bookSent = descriptorFor(isbnBook, { title: "Outro" }, ["title"]);
    expect({
      doi: (stored as { doi?: string }).doi,
      doiNamed: lossesFor(doiPaper, ["title"]).some((loss) => loss.key === "doi"),
      isbn: bookSent.ok ? (bookSent.descriptor as { isbn13?: string }).isbn13 : "refused",
      isbnNamed: lossesFor(isbnBook, ["title"]).some((loss) => loss.key === "isbn13")
    }).toEqual({
      doi: "10.1000/ABC.123",
      doiNamed: false,
      isbn: "9780306406157",
      isbnNamed: false
    });
  });

  it("recorded for a later phase: two identifier keys of one creator equal once trimmed collapse into one, unnamed", () => {
    // A known gap, pinned as it is so that nothing here claims otherwise: the stored keys "orcid"
    // and " orcid" reach main's parse as one key; one of the two values is not sent, and no line
    // names it. (Decision of T243's last round: left for a later phase.)
    const sample = paperWith({
      creators: [
        { name: "Ana Lima", role: "author", externalIds: { orcid: "A-1", " orcid": "B-2" } }
      ]
    });
    const sent = descriptorFor(sample, { title: "Novo" }, ["title"]);
    const ids = sent.ok
      ? (sent.descriptor.creators[0] as { externalIds?: Record<string, string> }).externalIds
      : null;
    const kept = JSON.stringify(ids);
    const lost = ["A-1", "B-2"].filter((id) => !kept.includes(id));
    const named = lossesFor(sample, ["title"])
      .map((loss) => lossItem(t, loss))
      .join("\n");
    expect(lost).toHaveLength(1);
    expect(named).not.toContain(lost[0]);
  });

  /** Every number a count line says, added up ("remove 3 valores antigos e ajusta 1" → 4). */
  const said = (text: string) =>
    [...text.matchAll(/\d+/gu)].reduce((sum, match) => sum + Number(match[0]), 0);

  it("V7: the count is of values: 203 tags over a cap of 200 remove 3, before the click and in the ask", () => {
    const sample = paperWith({ tags: Array.from({ length: 203 }, (_, index) => `tag ${index}`) });
    const losses = lossesFor(sample, []);
    expect(lossCounts(t, losses, "ahead")).toBe(
      "Salvar pede confirmação: remove 3 valores antigos."
    );
    const html = renderToStaticMarkup(createElement(LossList, { t, losses }));
    expect(html).toContain("Este salvamento remove 3 valores antigos.");
    expect(html.match(/<li/gu)).toHaveLength(1);
  });

  /**
   * The values a loss list names, counted from the dropped leaves (never by the page's formula): one
   * per line, but a line past a list's cap names each entry it drops, which are the leaves the save
   * drops under that key less the ones its other lines name.
   */
  const valuesNamed = (
    losses: ReturnType<typeof lossesFor>,
    stored: Record<string, unknown>,
    cleaned: Record<string, unknown>,
    items: number
  ) => {
    const overflowKeys = [
      ...new Set(losses.filter((loss) => loss.reason === "overflow").map((loss) => loss.key))
    ];
    return overflowKeys.reduce((sum, key) => {
      const out: string[][] = [];
      droppedLeaves(stored[key], cleaned[key], key, out);
      const others = losses.filter((loss) => loss.key === key && loss.reason !== "overflow");
      return sum + out.length - others.length - 1;
    }, items);
  };

  /**
   * The written creators of a seeded record: each kept one by its name, the first one with a sort
   * name or an identifier under a near name (a letter less), so the save keeps its details under
   * another name and the ask asks to check them (D1, "conferir").
   */
  const nearLines = (cleaned: Record<string, unknown>): string | null => {
    const creators = Array.isArray(cleaned.creators) ? cleaned.creators.filter(isObject) : [];
    const at = creators.findIndex(
      (creator) =>
        String(creator.name).trim().length > 3 &&
        (typeof creator.sortName === "string" ||
          (isObject(creator.externalIds) && !isBlank(creator.externalIds)))
    );
    if (at < 0) return null;
    return creators
      .map((creator, index) => {
        const name = String(creator.name).trim();
        return index === at ? name.slice(0, -1) : name;
      })
      .join("\n");
  };

  it("seed 243: the count before the click, the ask's headline and the values listed agree", () => {
    state = 243;
    let overflowed = 0;
    let checked = 0;
    for (let round = 0; round < 400; round += 1) {
      const stored = descriptorOf();
      const detail = paper();
      const sample = {
        ...detail,
        metadata: { ...detail.metadata, descriptor: stored }
      } as SourceDetail;
      const cleaned = cleanDescriptor(sample).descriptor;
      const typedLines = nearLines(cleaned);
      // Each record saved untouched, and (when it has a creator with details) with its creators
      // written under a near name: the ask then counts what it asks to check too.
      const cases: Array<ReturnType<typeof lossesFor>> = [lossesFor(sample, [])];
      if (typedLines !== null)
        cases.push(lossesFor(sample, ["creators"], { creators: typedLines }));
      for (const losses of cases) {
        if (losses.length === 0) continue;
        const aheadText = lossCounts(t, losses, "ahead");
        const ahead = said(aheadText);
        const html = renderToStaticMarkup(createElement(LossList, { t, losses }));
        const lead = /data-loss-lead=""[^>]*>([^<]*)</u.exec(html)?.[1] ?? "";
        const items = html.match(/<li/gu)?.length ?? 0;
        expect(said(lead), `round ${round}: ${lead}`).toBe(ahead);
        expect(ahead, `round ${round}: ${aheadText}`).toBe(
          valuesNamed(losses, stored, cleaned, items)
        );
        const carried = losses.filter((loss) => loss.reason === "carried").length;
        if (carried > 0) {
          checked += 1;
          const part = t(
            carried === 1
              ? "sourcePage.inPlaceEdit.lossCountCheckOne"
              : "sourcePage.inPlaceEdit.lossCountCheck",
            { values: { count: carried } }
          );
          expect(lead, `round ${round}: the headline's check part`).toContain(part);
          expect(aheadText).toContain(part);
        }
        if (losses.some((loss) => loss.reason === "overflow")) overflowed += 1;
      }
    }
    expect(overflowed).toBeGreaterThan(10);
    expect(checked, "rounds whose ask asks to check a creator's details").toBeGreaterThan(10);
  });

  it("V6: a cut point inside a word moves back to the word's start", () => {
    // 199 characters end one letter into the 23rd "palavras": the cut drops that letter.
    const long = "palavras ".repeat(30);
    expect(long.slice(0, 199).endsWith(" p")).toBe(true);
    expect(cutLossValue(long)).toBe(`${"palavras ".repeat(22).trimEnd()}…`);
  });

  it("V6: a cut never splits a grapheme: a letter keeps its combining accent, a flag both halves", () => {
    // 150 “é” written as e + U+0301: 300 code points, cut by code points between two graphemes.
    const accented = "é".repeat(150);
    const cut = cutLossValue(accented)!;
    expect(cut.endsWith("é…")).toBe(true);
    expect(Array.from(cut).length).toBeLessThanOrEqual(200);
    const flag = "\u{1F1E7}\u{1F1F7}";
    const flagged = cutLossValue(`${"a".repeat(198)}${flag}${"b".repeat(10)}`)!;
    expect(flagged).toBe(`${"a".repeat(198)}…`);
    expect(cutLossValue(`${"a".repeat(197)}${flag}${"b".repeat(10)}`)).toBe(
      `${"a".repeat(197)}${flag}…`
    );
  });

  it("V6: a stored key over 200 characters is cut too, whole on “ver tudo”", () => {
    const key = `k${"y".repeat(599)}`;
    const loss = lossesFor(paperWith({ [key]: "v" }), []).find((each) => each.key === key)!;
    expect(lossItem(t, loss)).toContain(key);
    const shown = lossItem(t, cutLoss(loss)!);
    expect(shown.length).toBeLessThan(400);
    expect(shown).toContain(`k${"y".repeat(150)}`);
    // A creator's detail key and a removed entry's detail keys follow the same rule.
    const creatorKey = `apelido${"z".repeat(300)}`;
    const creatorLoss = lossesFor(
      paperWith({ creators: [{ name: "Ana", role: "author", [creatorKey]: "Aninha" }] }),
      []
    ).find((each) => each.detailKey === creatorKey)!;
    expect(cutLoss(creatorLoss)?.detailKey?.length).toBeLessThanOrEqual(200);
    const entryLoss = lossesFor(
      paperWith({ creators: [{ name: "", [creatorKey]: "Aninha" }] }),
      []
    ).find((each) => each.key === "creators")!;
    const entryShown = lossItem(t, cutLoss(entryLoss)!);
    expect(entryShown).not.toContain(creatorKey);
    expect(lossItem(t, entryLoss)).toContain(creatorKey);
  });

  it("ruling (T243 r3): an identifier rewrite that drops more than separators is named as an adjustment", () => {
    const book = bookDetail("pt-BR", Date.parse("2026-11-20T12:00:00.000Z"));
    const bookWith = (extra: Record<string, unknown>) =>
      ({
        ...book,
        metadata: {
          ...book.metadata,
          descriptor: { ...(book.metadata.descriptor as Record<string, unknown>), ...extra }
        }
      }) as SourceDetail;
    const qualified = bookWith({
      isbn13: "978-0-306-40615-7 (pbk.)",
      isbn10: "0-306-40615-2 hardcover"
    });
    const sent = descriptorFor(qualified, { title: "Outro" }, ["title"]);
    const written = SourceDescriptorSchema.parse(sent.ok ? sent.descriptor : {}) as {
      isbn13?: string;
      isbn10?: string;
    };
    const losses = lossesFor(qualified, ["title"]);
    const rewrites = losses.filter((loss) => loss.reason === "rewrite");
    // Named before the click with the stored value and what main's parse writes instead.
    expect(rewrites.map((loss) => [loss.value, loss.to])).toEqual([
      ["978-0-306-40615-7 (pbk.)", written.isbn13],
      ["0-306-40615-2 hardcover", written.isbn10]
    ]);
    expect(rewrites.map((loss) => lossItem(t, loss))).toEqual([
      "ISBN-13 “978-0-306-40615-7 (pbk.)”: o app guarda só o identificador; passa a “9780306406157”.",
      "ISBN-10 “0-306-40615-2 hardcover”: o app guarda só o identificador; passa a “0306406152”."
    ]);
    // Counted as adjustments by the line before the click and the ask's headline (V7).
    expect(lossCounts(t, losses, "ahead")).toBe("Salvar pede confirmação: ajusta 2.");
    // Typed by the person, the identifier is theirs: nothing is named.
    expect(lossesFor(qualified, ["title", "isbn13", "isbn10"])).toEqual([]);
    // Separators, a doi.org URL or "doi:" alone stay unnamed (the earlier ruling).
    const spaced = bookWith({ isbn13: " 978 0 306 40615 7 " });
    expect(lossesFor(spaced, ["title"])).toEqual([]);
    expect(lossesFor(paperWith({ doi: "doi: 10.1000/ABC.123" }), ["title"])).toEqual([]);
  });
});
