import { describe, expect, it } from "vitest";

import {
  CreatorSchema,
  SourceDescriptorSchema,
  isbn10To13,
  isValidIsbn10,
  isValidIsbn13,
  mergeDescriptorFields
} from "./source-descriptor.js";

describe("source descriptors", () => {
  it("validates structured creators", () => {
    expect(CreatorSchema.parse({ name: "Ursula K. Le Guin", role: "author" })).toEqual({
      name: "Ursula K. Le Guin",
      role: "author"
    });
    expect(CreatorSchema.safeParse({ name: "", role: "writer" }).success).toBe(false);
  });

  it("validates type-specific descriptors", () => {
    const book = SourceDescriptorSchema.parse({
      type: "Book",
      title: "The Dispossessed",
      language: "en",
      creators: [{ name: "Ursula K. Le Guin", role: "author" }],
      isbn10: "0061054887",
      tags: [],
      subjects: [],
      provenance: { title: { source: "manual" } }
    });
    expect(book.type).toBe("Book");
    expect(SourceDescriptorSchema.safeParse({ ...book, isbn13: "9780000000000" }).success).toBe(
      false
    );
    expect(
      SourceDescriptorSchema.safeParse({
        type: "DailyNote",
        title: "Today",
        noteDate: "15/07/2026"
      }).success
    ).toBe(false);
  });

  it("normalizes and validates ISBN-10 and ISBN-13", () => {
    expect(isValidIsbn10("0-306-40615-2")).toBe(true);
    expect(isbn10To13("0-306-40615-2")).toBe("9780306406157");
    expect(isValidIsbn13("978-0-306-40615-7")).toBe(true);
  });

  it("preserves manual fields and requires acceptance before enrichment replaces extraction", () => {
    const current = {
      title: "Extracted title",
      publisher: "Manual publisher",
      provenance: {
        title: { source: "extracted" as const },
        publisher: { source: "manual" as const }
      }
    };
    const incoming = {
      title: "Enriched title",
      publisher: "Enriched publisher",
      provenance: {
        title: { source: "enriched" as const },
        publisher: { source: "enriched" as const }
      }
    };
    expect(mergeDescriptorFields(current, incoming).title).toBe("Extracted title");
    const accepted = mergeDescriptorFields(current, incoming, {
      acceptEnrichedOverExtracted: true
    });
    expect(accepted.title).toBe("Enriched title");
    expect(accepted.publisher).toBe("Manual publisher");
    expect(accepted.provenance.publisher?.source).toBe("manual");
  });
});

describe("the contents plan (tableOfContents)", () => {
  const containers = [
    { type: "Book", title: "The Dispossessed" },
    { type: "PeriodicalIssue", title: "Issue 4", publicationTitle: "The Journal" },
    { type: "AcademicPaper", title: "A paper" }
  ] as const;
  const entry = (index: number) => ({ title: `Chapter ${index}` });
  const plan = (count: number) => Array.from({ length: count }, (_, index) => entry(index + 1));

  it.each(containers)("$type accepts a 500-entry plan and refuses 501", (container) => {
    const accepted = SourceDescriptorSchema.safeParse({ ...container, tableOfContents: plan(500) });
    expect(accepted.success).toBe(true);
    if (accepted.success && "tableOfContents" in accepted.data)
      expect(accepted.data.tableOfContents).toHaveLength(500);
    expect(
      SourceDescriptorSchema.safeParse({ ...container, tableOfContents: plan(501) }).success
    ).toBe(false);
  });

  it.each(containers)("$type refuses an empty title and an unknown key", (container) => {
    for (const bad of [
      { title: "" },
      { title: "   " },
      { number: "", title: "One" },
      { title: "One", unknown: true },
      { title: "One", pages: { start: "" } }
    ]) {
      expect(
        SourceDescriptorSchema.safeParse({ ...container, tableOfContents: [bad] }).success
      ).toBe(false);
    }
  });

  it.each(containers)("$type keeps number, title and pages of an entry", (container) => {
    const parsed = SourceDescriptorSchema.parse({
      ...container,
      tableOfContents: [
        { number: " IV ", title: " Four ", pages: { start: "12", end: "30" } },
        { title: "Preface" }
      ]
    });
    expect("tableOfContents" in parsed && parsed.tableOfContents).toEqual([
      { number: "IV", title: "Four", pages: { start: "12", end: "30" } },
      { title: "Preface" }
    ]);
  });

  it.each(containers)("$type without the field parses unchanged", (container) => {
    const parsed = SourceDescriptorSchema.parse(container);
    expect("tableOfContents" in parsed).toBe(false);
    expect(SourceDescriptorSchema.parse(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed);
  });

  it("is not accepted on any other type", () => {
    const parentSourceItemId = "00000000-0000-4000-8000-000000000001";
    const others = [
      { type: "PersonalNote" },
      { type: "DailyNote", noteDate: "2026-11-20" },
      { type: "WebArticle" },
      { type: "BookChapter", parentSourceItemId },
      { type: "DocumentSection", parentSourceItemId },
      { type: "StandaloneArticle", parentSourceItemId },
      { type: "Video" },
      { type: "GenericDocument" }
    ];
    // Every non-container type of the schema is listed here.
    expect(others).toHaveLength(SourceDescriptorSchema.options.length - containers.length);
    for (const other of others) {
      const base = { ...other, title: "Title" };
      expect(SourceDescriptorSchema.safeParse(base).success, `${other.type} without a plan`).toBe(
        true
      );
      expect(
        SourceDescriptorSchema.safeParse({ ...base, tableOfContents: plan(1) }).success,
        `${other.type} with a plan`
      ).toBe(false);
    }
  });

  it.each(containers)("$type bounds the page range of an entry", (container) => {
    const entryWith = (pages: { start: string; end?: string }) => ({
      ...container,
      tableOfContents: [{ title: "One", pages }]
    });
    expect(
      SourceDescriptorSchema.safeParse(entryWith({ start: "x".repeat(50), end: "y".repeat(50) }))
        .success
    ).toBe(true);
    expect(SourceDescriptorSchema.safeParse(entryWith({ start: "x".repeat(51) })).success).toBe(
      false
    );
    expect(
      SourceDescriptorSchema.safeParse(entryWith({ start: "1", end: "y".repeat(51) })).success
    ).toBe(false);
  });

  it.each(containers)(
    "$type refuses an empty plan: absent is the only empty state",
    (container) => {
      expect(SourceDescriptorSchema.safeParse({ ...container, tableOfContents: [] }).success).toBe(
        false
      );
      expect(SourceDescriptorSchema.safeParse(container).success).toBe(true);
    }
  );
});
