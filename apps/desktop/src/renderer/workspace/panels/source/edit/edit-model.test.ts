import { describe, expect, it } from "vitest";
import type { EnrichmentCandidate, SourceDetail } from "../../../../../shared/ipc";
import { sourceFixture } from "../source-panel-fixtures";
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
  lookupQuery,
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
    const { descriptor, dropped } = cleanDescriptor(detail);
    expect(dropped.sort()).toEqual(["legacyField", "year"]);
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
