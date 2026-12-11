import { describe, expect, it } from "vitest";

import {
  editDistance,
  foldText,
  normalizeTitle,
  romanValue,
  titlesMatchExactly,
  titlesMatchFuzzily
} from "./titles.ts";

const exact = (left: string, right: string) =>
  titlesMatchExactly(normalizeTitle(left), normalizeTitle(right));
const fuzzy = (left: string, right: string) =>
  titlesMatchFuzzily(normalizeTitle(left), normalizeTitle(right));

describe("foldText", () => {
  it("drops case, accents and punctuation and collapses whitespace", () => {
    expect(foldText("  Introdução:   a  Sociedade — Civil! ")).toBe("introducao a sociedade civil");
  });
});

describe("romanValue", () => {
  it("reads canonical numerals only", () => {
    expect(romanValue("iv")).toBe(4);
    expect(romanValue("xiv")).toBe(14);
    expect(romanValue("iiii")).toBeNull();
    expect(romanValue("ic")).toBeNull();
    expect(romanValue("map")).toBeNull();
  });
});

describe("normalizeTitle", () => {
  it("strips decimal, Roman and letter numbering", () => {
    expect(normalizeTitle("1. Introduction").core).toBe("introduction");
    expect(normalizeTitle("2.1 Data Collection").core).toBe("data collection");
    expect(normalizeTitle("3) Results").core).toBe("results");
    expect(normalizeTitle("IV. Results").core).toBe("results");
    expect(normalizeTitle("ii) Methods").core).toBe("methods");
    expect(normalizeTitle("A. Proofs").core).toBe("proofs");
  });

  it("strips division words with a number and keeps the number as a key", () => {
    expect(normalizeTitle("Chapter 1: Loomings")).toEqual({
      full: "chapter 1 loomings",
      core: "loomings",
      numberKey: "chapter 1"
    });
    expect(normalizeTitle("Capítulo IV").numberKey).toBe("chapter 4");
    expect(normalizeTitle("Capítulo IV").core).toBe("");
    expect(normalizeTitle("Part Two - Return").core).toBe("return");
  });

  it("leaves titles that only start like numbering alone", () => {
    expect(normalizeTitle("A Study of Pages").core).toBe("a study of pages");
    expect(normalizeTitle("Part of the Problem").core).toBe("part of the problem");
    expect(normalizeTitle("Introduction").core).toBe("introduction");
  });
});

describe("titlesMatchExactly", () => {
  it("tolerates numbering, case, accents and punctuation on either side", () => {
    expect(exact("1 Introduction", "INTRODUCTION")).toBe(true);
    expect(exact("Chapter 3: The Storm", "The storm.")).toBe(true);
    expect(exact("Capítulo IV", "Chapter 4")).toBe(true);
    expect(exact("Chapter 4", "Capítulo IV: O Mar")).toBe(true);
    expect(exact("Introdução", "introducao")).toBe(true);
  });

  it("keeps different titles apart", () => {
    expect(exact("Chapter 4", "Chapter 5")).toBe(false);
    expect(exact("Chapter 4: The Sea", "Chapter 4: The Land")).toBe(false);
    expect(exact("Methods", "Results")).toBe(false);
  });
});

describe("titlesMatchFuzzily", () => {
  it("accepts a one-letter slip in a long title and a truncated heading", () => {
    expect(fuzzy("Data Colection Procedures", "Data Collection Procedures")).toBe(true);
    expect(
      fuzzy("Replication of the forgetting curve", "Replication of the forgetting curve in adults")
    ).toBe(true);
  });

  it("rejects short or genuinely different titles", () => {
    expect(fuzzy("Results", "Result")).toBe(false);
    expect(fuzzy("Discussion of methods", "Discussion of results")).toBe(false);
    expect(fuzzy("The Sea", "The Seat of power and money")).toBe(false);
  });
});

describe("editDistance", () => {
  it("counts insertions, deletions and substitutions", () => {
    expect(editDistance("kitten", "sitting")).toBe(3);
    expect(editDistance("", "abc")).toBe(3);
    expect(editDistance("same", "same")).toBe(0);
  });
});
