/**
 * Title normalization and matching, for the import lab's score step (a detected division matches a
 * gold division) and for placing a document's native navigation on the structure reading's evidence
 * sheet (`proposal-input.ts`). Two titles match when they say the same thing once case, accents,
 * punctuation, whitespace and leading numbering ("1.", "2.1", "I.", "A)", "Chapter 1", "Capítulo IV", "Part II") are set
 * aside. A title that is nothing but its numbering ("Chapter 4") is kept as a canonical number key
 * ("chapter 4"), so "Capítulo IV" and "Chapter 4" still match.
 */

const divisionWords: Record<string, string> = {
  chapter: "chapter",
  chap: "chapter",
  ch: "chapter",
  capitulo: "chapter",
  cap: "chapter",
  chapitre: "chapter",
  kapitel: "chapter",
  capitolo: "chapter",
  part: "part",
  parte: "part",
  partie: "part",
  teil: "part",
  book: "book",
  livro: "book",
  libro: "book",
  livre: "book",
  section: "section",
  secao: "section",
  seccion: "section",
  sezione: "section",
  appendix: "appendix",
  apendice: "appendix",
  anexo: "appendix",
  annexe: "appendix",
  anhang: "appendix"
};

const numberWords: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  um: 1,
  dois: 2,
  tres: 3,
  quatro: 4,
  cinco: 5,
  seis: 6,
  sete: 7,
  oito: 8,
  nove: 9,
  dez: 10,
  first: 1,
  second: 2,
  third: 3,
  primeiro: 1,
  primeira: 1,
  segundo: 2,
  segunda: 2,
  terceiro: 3,
  terceira: 3
};

export interface NormalizedTitle {
  /** The whole title, folded: lower case, no accents, punctuation as spaces, single spaces. */
  full: string;
  /** The title without its leading numbering; empty when the title is only its numbering. */
  core: string;
  /** "chapter 4" style key when the title starts with a division word and a number. */
  numberKey: string | null;
}

/** Lower case, accents removed, every run of non letters/digits as one space. */
export function foldText(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** Arabic value of a Roman numeral (lower case), or null when it is not one. */
export function romanValue(value: string): number | null {
  if (!/^[ivxlcdm]+$/.test(value)) return null;
  const digits: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1000 };
  let total = 0;
  for (let index = 0; index < value.length; index += 1) {
    const current = digits[value[index]!]!;
    const next = digits[value[index + 1] ?? ""] ?? 0;
    total += current < next ? -current : current;
  }
  // Canonical numerals only ("iiii" or "ic" are words, not numbers).
  return toRoman(total) === value ? total : null;
}

function toRoman(value: number): string {
  const table: Array<[number, string]> = [
    [1000, "m"],
    [900, "cm"],
    [500, "d"],
    [400, "cd"],
    [100, "c"],
    [90, "xc"],
    [50, "l"],
    [40, "xl"],
    [10, "x"],
    [9, "ix"],
    [5, "v"],
    [4, "iv"],
    [1, "i"]
  ];
  let rest = value;
  let result = "";
  for (const [amount, numeral] of table) {
    while (rest >= amount) {
      result += numeral;
      rest -= amount;
    }
  }
  return result;
}

function numberToken(token: string): string | null {
  if (/^\d+(\.\d+)*$/.test(token)) return token.replace(/^0+(?=\d)/, "");
  const roman = romanValue(token);
  if (roman !== null) return String(roman);
  if (token in numberWords) return String(numberWords[token]);
  if (/^[a-z]$/.test(token)) return token;
  return null;
}

/** Splits a title into its folded forms; see {@link NormalizedTitle}. */
export function normalizeTitle(title: string): NormalizedTitle {
  // Accents and case go first; punctuation stays until the numbering is read.
  const raw = title
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
  const full = foldText(raw);
  let rest = raw;
  let numberKey: string | null = null;

  // "Chapter 1", "Capítulo IV:", "Part Two -", "§ 3".
  const worded =
    /^(?:§\s*)?([\p{L}]+)\.?\s+([0-9]+(?:\.[0-9]+)*|[ivxlcdm]+|[a-z]+)\b\s*[.:)\-–—]?\s*/u.exec(
      rest
    );
  const word = worded ? divisionWords[worded[1]!] : undefined;
  const wordedNumber = worded ? numberToken(worded[2]!) : null;
  if (worded && word && wordedNumber !== null) {
    numberKey = `${word} ${wordedNumber}`;
    rest = rest.slice(worded[0].length);
  } else {
    const numbered =
      // "1 Introduction", "2.1. Data", "3) Results"
      /^(?:§\s*)?\d+(?:\.\d+)*\.?\)?\s+(?=\S)/.exec(rest) ??
      // "IV. Results", "ii) Methods", "IV - Results"
      /^[ivxlcdm]+(?:[.)]\s*|\s+[-–—:]\s+)(?=\S)/.exec(rest) ??
      // "A. Proofs", "b) Notes"
      /^[a-z][.)]\s+(?=\S)/.exec(rest);
    if (
      numbered &&
      (!/^[ivxlcdm]/.test(numbered[0]) || romanValue(numbered[0].replace(/[^a-z]/g, "")) !== null)
    )
      rest = rest.slice(numbered[0].length);
  }
  const core = foldText(rest);
  return { full, core, numberKey };
}

/** Levenshtein distance, two rows. */
export function editDistance(left: string, right: string): number {
  if (left === right) return 0;
  if (!left.length) return right.length;
  if (!right.length) return left.length;
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 1; i <= left.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= right.length; j += 1) {
      const cost = left[i - 1] === right[j - 1] ? 0 : 1;
      current[j] = Math.min(previous[j]! + 1, current[j - 1]! + 1, previous[j - 1]! + cost);
    }
    previous = current;
  }
  return previous[right.length]!;
}

/** Whether two titles are the same once normalized (no fuzziness). */
export function titlesMatchExactly(left: NormalizedTitle, right: NormalizedTitle): boolean {
  if (left.core && left.core === right.core) return true;
  if (left.full && left.full === right.full) return true;
  // "Chapter 4" against "Capítulo IV: The Sea": the bare number key decides.
  if (left.numberKey && left.numberKey === right.numberKey && (!left.core || !right.core))
    return true;
  return false;
}

/**
 * The conservative fuzzy fallback: near-identical cores (similarity >= 0.9 over at least 8
 * characters, the typical OCR slip or hyphenation), or one core a prefix of the other on a word
 * boundary covering at least 60 % of the longer one and 12 characters (a truncated heading).
 */
export function titlesMatchFuzzily(left: NormalizedTitle, right: NormalizedTitle): boolean {
  const a = left.core || left.full;
  const b = right.core || right.full;
  if (!a || !b) return false;
  const longer = Math.max(a.length, b.length);
  const shorter = Math.min(a.length, b.length);
  if (shorter >= 8 && 1 - editDistance(a, b) / longer >= 0.9) return true;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  return (
    short.length >= 12 &&
    short.length / long.length >= 0.6 &&
    long.startsWith(short) &&
    long[short.length] === " "
  );
}
