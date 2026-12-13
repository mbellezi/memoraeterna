import { defaultImportConfig } from "@app/domain";
import { describe, expect, it } from "vitest";

import {
  chapterReviewType,
  chapterReviewUnits,
  enoughUnitsForChapterReview,
  longEnoughForChapterReview
} from "./chapter-review.js";

const { minCharacters, minUnits } = defaultImportConfig.chapterReview;

describe("a quick add that stops at the structure review", () => {
  it("asks only about a long text", () => {
    expect(longEnoughForChapterReview(minCharacters - 1)).toBe(false);
    expect(longEnoughForChapterReview(minCharacters)).toBe(true);
  });

  it("asks only when the detector finds more than the whole text again", () => {
    expect(enoughUnitsForChapterReview(minUnits - 1)).toBe(false);
    expect(enoughUnitsForChapterReview(minUnits)).toBe(true);
  });

  it("counts the sources a confirm would make: processable and not rejected", () => {
    expect(
      chapterReviewUnits([
        { isProcessable: true, reviewStatus: "proposed" },
        { isProcessable: true, reviewStatus: "accepted" },
        { isProcessable: false, reviewStatus: "proposed" },
        { isProcessable: true, reviewStatus: "rejected" }
      ])
    ).toBe(2);
  });

  it("opens on a book, and on a paper only for a DOI with no ISBN", () => {
    expect(chapterReviewType({ mimeType: "application/pdf", values: {} })).toBe("Book");
    expect(chapterReviewType({ mimeType: "application/epub+zip", values: { doi: "10.1/x" } })).toBe(
      "Book"
    );
    expect(chapterReviewType({ mimeType: "application/pdf", values: { doi: "10.1/x" } })).toBe(
      "AcademicPaper"
    );
    expect(
      chapterReviewType({
        mimeType: "application/pdf",
        values: { doi: "10.1/x", isbn13: "9788535902778" }
      })
    ).toBe("Book");
    expect(chapterReviewType({ mimeType: "application/pdf", values: { doi: "  " } })).toBe("Book");
  });
});
