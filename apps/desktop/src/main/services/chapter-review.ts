import { defaultImportConfig, type DocumentDivisionCandidate } from "@app/domain";

/**
 * Whether a quick add (a picked or dropped file, imported at once as one document) stops at the
 * structure review instead: a long text in which the detector finds chapters. The person then says
 * which chapters the writing model reads now; every chapter is made and indexed either way. The
 * thresholds are the import configuration's (`chapterReview`).
 */

export type ChapterReviewType = "Book" | "AcademicPaper";

/** A text shorter than this is read whole: the detector is not even asked. */
export function longEnoughForChapterReview(characters: number): boolean {
  return characters >= defaultImportConfig.chapterReview.minCharacters;
}

/**
 * The kind the review opens on, as the import form suggests it: a DOI without an ISBN is a paper
 * with sections; an EPUB, an ISBN or anything else this long is a book with chapters. The person
 * changes it one step back, on the file's details.
 */
export function chapterReviewType(file: {
  mimeType: string;
  values: Readonly<Record<string, unknown>>;
}): ChapterReviewType {
  const filled = (value: unknown) => typeof value === "string" && value.trim() !== "";
  const { isbn13, isbn10, doi } = file.values;
  if (file.mimeType === "application/epub+zip" || filled(isbn13) || filled(isbn10)) return "Book";
  return filled(doi) ? "AcademicPaper" : "Book";
}

/** The sources a confirmed review would make: main's own rule (processable, not rejected). */
export function chapterReviewUnits(
  divisions: ReadonlyArray<Pick<DocumentDivisionCandidate, "isProcessable" | "reviewStatus">>
): number {
  return divisions.filter(
    (division) => division.isProcessable && division.reviewStatus !== "rejected"
  ).length;
}

/** Enough chapters to ask about: one unit is the whole text again, and the import goes on. */
export function enoughUnitsForChapterReview(units: number): boolean {
  return units >= defaultImportConfig.chapterReview.minUnits;
}
