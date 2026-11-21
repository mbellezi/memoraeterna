import { detectEpubStructure } from "@app/conversion";
import { unzipSync } from "fflate";
import { describe, expect, it } from "vitest";

import { handbookChapters, handbookEpub } from "./handbook-epub.js";

// The EPUB J2 imports through "Mais opções" must be one the app's own detector reads as a book with
// its three chapters, or the structure editor never opens in the journey (checked here, offline).
describe("the journeys' handbook EPUB", () => {
  it("is a zip whose first entry is the stored mimetype", () => {
    const entries = unzipSync(handbookEpub());
    expect(Object.keys(entries)[0]).toBe("mimetype");
    expect(new TextDecoder().decode(entries.mimetype)).toBe("application/epub+zip");
  });

  it("is read by the structure detector as three chapters of a book", () => {
    const result = detectEpubStructure(handbookEpub(), "book");
    expect(result.divisions.map((division) => division.title)).toEqual([...handbookChapters]);
    expect(result.divisions.every((division) => division.kind === "chapter")).toBe(true);
  });
});
