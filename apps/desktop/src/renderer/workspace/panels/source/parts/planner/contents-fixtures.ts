/**
 * Tables of contents as people copy them (T242's four fixtures), for the parser's tests and the
 * planner's screens. Synthetic or public-domain titles only.
 */

/** A pt-BR novel: roman numbers with a dash, no pages (Dom Casmurro's first chapters). */
export const novelContents = [
  "Sumário",
  "I — Do título",
  "II — Do livro",
  "III — A denúncia",
  "IV — Um dever amaríssimo!",
  "V — O agregado",
  "VI — Tio Cosme",
  "VII — D. Glória",
  "VIII — É tempo!",
  "IX — A ópera"
].join("\n");

/** An English textbook with parts, pages after two spaces, roman front matter, a deeper level. */
export const textbookContents = [
  "Contents",
  "Preface  xi",
  "Part I  Foundations",
  "1  Introduction  3",
  "1.1  Why linear algebra  4",
  "2  Vectors and Matrices  17",
  "Part II  Methods",
  "3  Linear Systems  45",
  "4  Eigenvalues  81",
  "Bibliography  395",
  "Index  401"
].join("\n");

/** A Kindle "Contents" copy: words before each number, no pages, the e-book's own pages around. */
export const kindleContents = [
  "Contents",
  "Title Page",
  "Copyright",
  "Dedication",
  "Chapter 1: The Lighthouse Keeper",
  "Chapter 2: A Storm in March",
  "Chapter 3: Letters Nobody Sent",
  "Acknowledgments",
  "About the Author"
].join("\n");

/** A PDF outline copied with its leaders and page ranges (Raízes do Brasil, frame 5b). */
export const pdfContents = [
  "Prefácio — Antonio Candido .......... 9",
  "1. Fronteiras da Europa .......... 29–42",
  "2. Trabalho & aventura .......... 43–72",
  "3. Herança rural .......... 73",
  "4. O semeador e o ladrilhador .......... 95",
  "5. O homem cordial .......... 139",
  "6. Novos tempos .......... 153",
  "7. Nossa revolução .......... 167",
  "Notas .......... 187"
].join("\n");

/** The same book in English, for the en screens. */
export const pdfContentsEn = [
  "Preface — Antonio Candido .......... 9",
  "1. Frontiers of Europe .......... 29–42",
  "2. Work and Adventure .......... 43–72",
  "3. Rural Heritage .......... 73",
  "4. The Sower and the Tiler .......... 95",
  "5. The Cordial Man .......... 139",
  "6. New Times .......... 153",
  "7. Our Revolution .......... 167",
  "Notes .......... 187"
].join("\n");

/** The planner's screens: the book as one read, since the save's guard compares the instant the planner opened on. */
export function stableReads<T extends Record<string, unknown>>(all: T): T {
  const read = all["knowledge.getSourceDetail"] as (id: string) => unknown;
  const seen = new Map<string, unknown>();
  return {
    ...all,
    "knowledge.getSourceDetail": (id: string) => {
      if (!seen.has(id)) seen.set(id, read(id));
      return seen.get(id);
    }
  };
}
