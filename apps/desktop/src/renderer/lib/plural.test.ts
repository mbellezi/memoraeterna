import { createTranslator } from "@app/i18n";
import { describe, expect, it } from "vitest";

import { countKey } from "../workspace/ObjectLinkModel";
import { sourcesCount } from "../workspace/destinations/library/LibraryBars";
import { isSingular } from "./plural";

describe("isSingular", () => {
  it("reads zero as plural in pt-BR, es, it and en, and as singular in fr", () => {
    expect(isSingular("pt-BR", 0)).toBe(false);
    expect(isSingular("es", 0)).toBe(false);
    expect(isSingular("it", 0)).toBe(false);
    expect(isSingular("en", 0)).toBe(false);
    expect(isSingular("fr", 0)).toBe(true);
  });

  it("reads one as singular and two as plural in every locale", () => {
    for (const locale of ["pt-BR", "es", "it", "en", "fr"]) {
      expect(isSingular(locale, 1)).toBe(true);
      expect(isSingular(locale, 2)).toBe(false);
    }
  });

  it("decides the counts that used to compare with 1 by hand", () => {
    expect(sourcesCount(createTranslator("pt-BR"), 0)).toBe("0 fontes");
    expect(sourcesCount(createTranslator("fr"), 0)).toBe("0 source");
    expect(countKey({ name: "notes", count: 0 }, "fr")).toBe("preview.counts.notes.one");
    expect(countKey({ name: "notes", count: 0 }, "pt-BR")).toBe("preview.counts.notes.other");
  });
});
