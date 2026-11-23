import { describe, expect, it } from "vitest";

import { recogniseCatalogueEntry } from "../import-model";
import {
  containerEntryKinds,
  entryCreateGate,
  entryCreateValues,
  identifierDropped,
  identifierHeld,
  kindAfterEntry
} from "./container-entry";

/**
 * The container entry's rules (T242, D47 frames 7a-7g): what the one entry holds, where an
 * identifier moves the kind chip, and what "Criar livro" creates with or waits for.
 */

describe("the identifiers the entry recognises, offline", () => {
  it.each([
    ["978-85-359-2798-6", { kind: "isbn", value: "9788535927986" }],
    ["ISBN 978 0 306 40615 7", { kind: "isbn", value: "9780306406157" }],
    ["0-306-40615-2", { kind: "isbn", value: "0306406152" }],
    ["080442957x", { kind: "isbn", value: "080442957X" }],
    [
      "10.1111/j.1745-6916.2006.00012.x",
      { kind: "doi", value: "10.1111/j.1745-6916.2006.00012.x" }
    ],
    ["https://doi.org/10.1038/nature12373", { kind: "doi", value: "10.1038/nature12373" }],
    ["doi: 10.1038/nature12373", { kind: "doi", value: "10.1038/nature12373" }],
    [
      "https://piaui.folha.uol.com.br/materia/x",
      { kind: "url", value: "https://piaui.folha.uol.com.br/materia/x" }
    ],
    ["Raízes do Brasil", { kind: "title", value: "Raízes do Brasil" }],
    ["   ", { kind: "empty" }]
  ])("reads %j", (input, expected) => {
    expect(recogniseCatalogueEntry(input)).toEqual(expected);
  });

  it("refuses a check digit that does not add up: the digits are a title", () => {
    expect(recogniseCatalogueEntry("978-85-359-2798-7").kind).toBe("title");
    expect(recogniseCatalogueEntry("0-306-40615-3").kind).toBe("title");
    // An X only ends an ISBN-10.
    expect(recogniseCatalogueEntry("X306406152").kind).toBe("title");
    // A number of a magazine is not an ISBN.
    expect(recogniseCatalogueEntry("Quatro Cinco Um, nº 88").kind).toBe("title");
  });
});

describe("the kind chip", () => {
  const isbn = recogniseCatalogueEntry("9788535927986");
  const doi = recogniseCatalogueEntry("10.1038/nature12373");
  const title = recogniseCatalogueEntry("Raízes do Brasil");

  it("offers a book, a magazine's issue and a paper", () => {
    expect(containerEntryKinds).toEqual(["Book", "PeriodicalIssue", "AcademicPaper"]);
  });

  it("moves to a book on an ISBN and to a paper on a DOI", () => {
    expect(kindAfterEntry({ current: "AcademicPaper", entry: isbn, byHand: false })).toBe("Book");
    expect(kindAfterEntry({ current: "Book", entry: doi, byHand: false })).toBe("AcademicPaper");
    expect(identifierHeld({ current: "Book", entry: doi, byHand: false })).toBe(false);
  });

  it("stays where the person set it, and says the identifier was held", () => {
    expect(kindAfterEntry({ current: "PeriodicalIssue", entry: isbn, byHand: true })).toBe(
      "PeriodicalIssue"
    );
    expect(identifierHeld({ current: "PeriodicalIssue", entry: isbn, byHand: true })).toBe(true);
    // Set by hand to the kind the identifier names: nothing to say.
    expect(identifierHeld({ current: "Book", entry: isbn, byHand: true })).toBe(false);
  });

  it("is not moved by a title or a link", () => {
    expect(kindAfterEntry({ current: "PeriodicalIssue", entry: title, byHand: false })).toBe(
      "PeriodicalIssue"
    );
    expect(
      kindAfterEntry({
        current: "Book",
        entry: recogniseCatalogueEntry("https://example.org/a"),
        byHand: false
      })
    ).toBe("Book");
  });
});

describe("what “Criar livro” creates with", () => {
  it("takes the entry's title when no record gave one", () => {
    expect(entryCreateValues(recogniseCatalogueEntry("Vidas secas"), { language: "und" })).toEqual({
      language: "und",
      title: "Vidas secas"
    });
  });

  it("keeps a title a record or the person wrote, and puts a typed identifier in its empty field", () => {
    const values = { title: "Raízes do Brasil", isbn13: "" };
    expect(entryCreateValues(recogniseCatalogueEntry("978-85-359-2798-6"), values)).toEqual({
      title: "Raízes do Brasil",
      isbn13: "9788535927986"
    });
    expect(
      entryCreateValues(recogniseCatalogueEntry("Outro título"), values).title,
      "the record's title is never replaced"
    ).toBe("Raízes do Brasil");
    expect(
      entryCreateValues(recogniseCatalogueEntry("0306406152"), { isbn10: "0000000000" }).isbn10,
      "a typed identifier never replaces a stored one"
    ).toBe("0000000000");
    expect(entryCreateValues(recogniseCatalogueEntry("10.1038/nature12373"), {}).doi).toBe(
      "10.1038/nature12373"
    );
  });

  it("waits for a title, an issue's publication, and never makes a link a container", () => {
    const title = recogniseCatalogueEntry("Quatro Cinco Um, nº 88");
    const values = entryCreateValues(title, {});
    expect(entryCreateGate("Book", title, values)).toEqual({ ready: true });
    expect(entryCreateGate("PeriodicalIssue", title, values)).toEqual({
      ready: false,
      reason: "publicationTitle"
    });
    expect(
      entryCreateGate("PeriodicalIssue", title, { ...values, publicationTitle: "Quatro Cinco Um" })
    ).toEqual({ ready: true });
    const isbn = recogniseCatalogueEntry("9788535927986");
    expect(entryCreateGate("Book", isbn, entryCreateValues(isbn, {}))).toEqual({
      ready: false,
      reason: "title"
    });
    const link = recogniseCatalogueEntry("https://example.org/a");
    expect(entryCreateGate("Book", link, { title: "x" })).toEqual({ ready: false, reason: "link" });
    const empty = recogniseCatalogueEntry("");
    expect(entryCreateGate("Book", empty, {})).toEqual({ ready: false, reason: "title" });
  });
});

describe("an identifier the kind set by hand cannot keep", () => {
  it("is said, never dropped silently: an issue keeps no ISBN, a book no DOI", () => {
    const isbn = recogniseCatalogueEntry("9788582850350");
    const doi = recogniseCatalogueEntry("10.1111/j.1745-6916.2006.00012.x");
    expect(identifierDropped("PeriodicalIssue", isbn)).toBe(true);
    expect(identifierDropped("Book", isbn)).toBe(false);
    expect(identifierDropped("Book", doi)).toBe(true);
    expect(identifierDropped("AcademicPaper", doi)).toBe(false);
    expect(identifierDropped("PeriodicalIssue", recogniseCatalogueEntry("Piauí, nº 200"))).toBe(
      false
    );
  });
});
