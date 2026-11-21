import { describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import { fieldLabelKey, missingRequired, detailFields } from "./field-registry";
import {
  changedFields,
  isSubmitKey,
  kindOfEntry,
  readErrorKeys,
  readErrorOf,
  recogniseCatalogueEntry,
  valuesOfEntry
} from "./import-model";

const pt = createTranslator("pt-BR");
const en = createTranslator("en");

describe("why a chosen file was not read (frame 2d)", () => {
  it("maps each ingestion error to its reason, and anything else to a damaged file", () => {
    expect(readErrorOf(new Error("errors.common.fileTooLarge"))).toBe("tooLarge");
    expect(readErrorOf(new Error("errors.common.unsupportedFile"))).toBe("unsupported");
    expect(readErrorOf(new Error("errors.ingestion.noText"))).toBe("noText");
    expect(readErrorOf(new Error("pdf: bad xref table"))).toBe("damaged");
    expect(readErrorOf("not an error")).toBe("damaged");
  });

  it("says each reason in the design's words, with what to do", () => {
    expect(pt(readErrorKeys.damaged)).toBe(
      "Arquivo danificado: exporte de novo no programa de origem."
    );
    expect(pt(readErrorKeys.unsupported)).toBe(
      "Formato não aceito: PDF, EPUB, Word, Markdown e texto."
    );
    expect(pt(readErrorKeys.noText)).toBe(
      "Sem texto legível: um PDF só de imagens não tem o que ler. Passe-o por um OCR e escolha a cópia com texto."
    );
    expect(en(readErrorKeys.damaged)).toBe(
      "Damaged file: export it again from the app that made it."
    );
  });
});

describe("the fields an edit changed", () => {
  it("follows the form's order and ignores whitespace at the ends", () => {
    const initial = { title: "Aula 6", tags: "memória", subtitle: "" };
    const values = { title: "Aula 6 ", tags: "memória, testagem", subtitle: "Notas da aula" };
    expect(changedFields(initial, values, ["title", "subtitle", "tags"])).toEqual([
      "subtitle",
      "tags"
    ]);
  });
});

describe("the catalogue entry (import 4a)", () => {
  it("recognises an ISBN-13 with hyphens only when its check digit holds", () => {
    expect(recogniseCatalogueEntry("978-85-8285-035-0")).toEqual({
      kind: "isbn",
      value: "9788582850350"
    });
    expect(recogniseCatalogueEntry("978-85-8285-035-1")).toEqual({
      kind: "title",
      value: "978-85-8285-035-1"
    });
  });

  it("recognises an ISBN-10, an X check digit included", () => {
    expect(recogniseCatalogueEntry("ISBN 0-306-40615-2")).toEqual({
      kind: "isbn",
      value: "0306406152"
    });
    expect(recogniseCatalogueEntry("080442957x")).toEqual({ kind: "isbn", value: "080442957X" });
  });

  it("reads a DOI bare, with doi:, or as its doi.org address", () => {
    for (const input of [
      "10.1037/0033-295X.84.2.127",
      "doi: 10.1037/0033-295X.84.2.127",
      "https://doi.org/10.1037/0033-295X.84.2.127"
    ])
      expect(recogniseCatalogueEntry(input)).toEqual({
        kind: "doi",
        value: "10.1037/0033-295X.84.2.127"
      });
  });

  it("keeps a link a link and anything else a title", () => {
    expect(recogniseCatalogueEntry("https://example.org/a")).toEqual({
      kind: "url",
      value: "https://example.org/a"
    });
    expect(recogniseCatalogueEntry("  Dom Casmurro ")).toEqual({
      kind: "title",
      value: "Dom Casmurro"
    });
    expect(recogniseCatalogueEntry("   ")).toEqual({ kind: "empty" });
  });

  it("moves the kind for an identifier and fills the field it names", () => {
    const isbn = recogniseCatalogueEntry("9788582850350");
    expect(kindOfEntry(isbn)).toBe("Book");
    expect(valuesOfEntry(isbn)).toEqual({ isbn13: "9788582850350" });
    const doi = recogniseCatalogueEntry("10.1000/xyz");
    expect(kindOfEntry(doi)).toBe("AcademicPaper");
    expect(valuesOfEntry(doi)).toEqual({ doi: "10.1000/xyz" });
    expect(kindOfEntry(recogniseCatalogueEntry("Dom Casmurro"))).toBeNull();
  });
});

describe("the submit key", () => {
  const key = (init: Partial<Parameters<typeof isSubmitKey>[0]>) =>
    isSubmitKey({
      key: "Enter",
      metaKey: false,
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      ...init
    });
  it("is ⌘↵ or Ctrl+↵, never inside a composition or with Shift", () => {
    expect(key({ metaKey: true })).toBe(true);
    expect(key({ ctrlKey: true })).toBe(true);
    expect(key({})).toBe(false);
    expect(key({ metaKey: true, shiftKey: true })).toBe(false);
    expect(key({ metaKey: true, isComposing: true })).toBe(false);
  });
});

describe("the field registry", () => {
  it("asks a periodical issue for its publication's name, labelled with its accent", () => {
    expect(missingRequired("PeriodicalIssue", { title: "Número 218" })).toEqual([
      "publicationTitle"
    ]);
    expect(
      missingRequired("PeriodicalIssue", { title: "Número 218", publicationTitle: "Nova Escola" })
    ).toEqual([]);
    expect(pt(fieldLabelKey("publicationTitle"))).toBe("Nome da publicação");
  });

  it("gives a personal note its context field and a book its own fields", () => {
    expect(detailFields("PersonalNote").map((field) => field.name)).toContain("context");
    expect(detailFields("Book").map((field) => field.name)).toEqual(
      expect.arrayContaining(["publisher", "isbn13", "pageCount"])
    );
  });
});
