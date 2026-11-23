import type { ContentsPlanEntry, SourceItemType } from "@app/domain";

import type { PartUnit } from "../ComposerParts";
import type { FormValues } from "../descriptor-values";

export type { PartUnit } from "../ComposerParts";

/**
 * The part rules of the repeated act (D47, spec "The repeated act"): what a new part of a container
 * is before the person writes a word. The kind follows the container's type; the number is the
 * siblings' highest numeric value plus one, in the last one's style (a lower plan slot without a
 * part first, the count plus one when none is numeric, none for an article); the title follows a
 * heading or a short first line, else the number's label; the first page follows the previous part's
 * last; the book's authors, date and language are inherited and marked so. Pure: the part context
 * (`part-context.ts`) reads the container and its parts, these rules decide.
 */

/** The kinds that hold parts, and the part each one holds. */
export type ContainerType = "Book" | "PeriodicalIssue" | "AcademicPaper";
export type PartKind = "BookChapter" | "StandaloneArticle" | "DocumentSection";

export function isContainerKind(type: SourceItemType | string): type is ContainerType {
  return type === "Book" || type === "PeriodicalIssue" || type === "AcademicPaper";
}

/** A part's kind under its container: a book's chapter, an issue's article, a paper's section. */
export function partKindOf(type: SourceItemType): PartKind | null {
  return type === "Book"
    ? "BookChapter"
    : type === "AcademicPaper"
      ? "DocumentSection"
      : type === "PeriodicalIssue"
        ? "StandaloneArticle"
        : null;
}

export function partUnitOf(type: ContainerType): PartUnit {
  return type === "Book" ? "chapters" : type === "AcademicPaper" ? "sections" : "articles";
}

/** The descriptor field that holds a part's number; an article has none. */
export function numberFieldOf(kind: PartKind): "chapterNumber" | "sectionNumber" | null {
  return kind === "BookChapter"
    ? "chapterNumber"
    : kind === "DocumentSection"
      ? "sectionNumber"
      : null;
}

/** How a number is written: digits, or a roman numeral in capitals or in small letters. */
export type NumberStyle = "arabic" | "roman" | "romanLower";

export interface PartNumber {
  value: number;
  style: NumberStyle;
}

/**
 * A slot: a value in its sequence (T242 K5, L4c). Roman numerals and digits are two sequences only
 * in a list that really holds both (`twoSequences`: "i" to "iii" before "1" to "5"): there "I" and
 * "1" are two slots. In a list of one style a value is one slot whatever its style: a written "9"
 * fills the plan's "IX" and clashes with a part numbered "IX". "I" and "i" are always one.
 */
export const slotKey = (number: PartNumber, mixed: boolean): string =>
  mixed ? `${number.style === "arabic" ? "arabic" : "roman"}:${number.value}` : `${number.value}`;

/** The slot of a written label, or null when it is not a number ("Prefácio"). */
export const slotOf = (label: string | null | undefined, mixed: boolean): string | null => {
  const number = parsePartNumber(label);
  return number ? slotKey(number, mixed) : null;
};

/**
 * Whether roman numerals and digits are two sequences (T242 L4c): a plan that numbers its rows
 * decides alone (`mixedSequences` of its numbers); without one, the written parts do.
 */
export function twoSequences(
  plan: ReadonlyArray<string | null | undefined>,
  parts: ReadonlyArray<string | null | undefined>
): boolean {
  return plan.some((label) => parsePartNumber(label) !== null)
    ? mixedSequences(plan)
    : mixedSequences(parts);
}

/**
 * Where a number sorts: its value, roman front matter before the digits when a list has both (T242
 * K5: "i" to "iii", then "1" to "5"); null for a label that is not a number.
 */
export function sortValue(number: PartNumber | null, mixed: boolean): number | null {
  if (!number) return null;
  return mixed && number.style !== "arabic" ? number.value - 100_000 : number.value;
}

/** Whether labels hold both sequences, roman and digits. */
export function mixedSequences(labels: ReadonlyArray<string | null | undefined>): boolean {
  let roman = false;
  let arabic = false;
  for (const label of labels) {
    const number = parsePartNumber(label);
    if (!number) continue;
    if (number.style === "arabic") arabic = true;
    else roman = true;
    if (roman && arabic) return true;
  }
  return false;
}

/** The largest roman numeral the rules read and write (I to C). */
const romanMax = 100;

const fold = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLocaleLowerCase("en")
    .trim();

/**
 * The words a number may follow ("Capítulo 8", "Chapter IX", "§ 3"), folded (no accents, lower
 * case), in the five content languages; a trailing dot is part of an abbreviation.
 */
const numberPrefixes = [
  "capitulo",
  "cap",
  "chapter",
  "chap",
  "ch",
  "chapitre",
  "capitolo",
  "secao",
  "seccao",
  "seccion",
  "section",
  "sect",
  "sec",
  "sezione",
  "parte",
  "part",
  "partie",
  "§"
];

const romanPattern = /^(?:C|(?:XC|XL|L?X{0,3})(?:IX|IV|V?I{0,3}))$/u;
const romanValues: Record<string, number> = { I: 1, V: 5, X: 10, L: 50, C: 100 };

function romanValue(token: string): number | null {
  const upper = token.toUpperCase();
  if (!upper || !romanPattern.test(upper)) return null;
  let total = 0;
  for (let index = 0; index < upper.length; index += 1) {
    const value = romanValues[upper[index]!]!;
    const next = romanValues[upper[index + 1] ?? ""] ?? 0;
    total += value < next ? -value : value;
  }
  return total >= 1 && total <= romanMax ? total : null;
}

export function toRoman(value: number): string {
  const table: Array<[number, string]> = [
    [100, "C"],
    [90, "XC"],
    [50, "L"],
    [40, "XL"],
    [10, "X"],
    [9, "IX"],
    [5, "V"],
    [4, "IV"],
    [1, "I"]
  ];
  let rest = value;
  let out = "";
  for (const [amount, letters] of table)
    while (rest >= amount) {
      out += letters;
      rest -= amount;
    }
  return out;
}

/**
 * A part's number as written ("8", "IX", "Capítulo 8", "cap. xii"), or null for a label that is not
 * a number ("Prefácio", "8a", "Capítulo D"). Roman numerals are read from I to C; a bare "I" is one.
 */
export function parsePartNumber(label: string | null | undefined): PartNumber | null {
  if (!label) return null;
  // A pure reading, asked again for every sibling of every row a long paste numbers (T242).
  if (readings.has(label)) return readings.get(label)!;
  if (readings.size > 5000) readings.clear();
  const number = readPartNumber(label);
  readings.set(label, number);
  return number;
}

const readings = new Map<string, PartNumber | null>();
const prefixPatterns = numberPrefixes.map(
  (prefix) => new RegExp(`^${prefix}\\.?(?=\\s|\\d|$)`, "u")
);

function readPartNumber(label: string): PartNumber | null {
  // NFC first: a decomposed "Capítulo" folds to as many characters as it has, so the prefix's
  // length slices the label where it ends.
  let rest = label.normalize("NFC").trim();
  const folded = fold(rest);
  for (const pattern of prefixPatterns) {
    const match = pattern.exec(folded);
    if (match) {
      rest = rest.slice(match[0].length).trim();
      break;
    }
  }
  const token = rest.replace(/[.:)]$/u, "").trim();
  if (/^\d{1,6}$/u.test(token)) {
    const value = Number(token);
    return value >= 0 ? { value, style: "arabic" } : null;
  }
  if (/^[ivxlc]+$/iu.test(token)) {
    const value = romanValue(token);
    if (value === null) return null;
    return { value, style: token === token.toUpperCase() ? "roman" : "romanLower" };
  }
  return null;
}

/** A number written in a style; a roman style past C is written in digits. */
export function formatPartNumber(number: PartNumber): string {
  if (number.style === "arabic" || number.value < 1 || number.value > romanMax)
    return String(number.value);
  const roman = toRoman(number.value);
  return number.style === "roman" ? roman : roman.toLowerCase();
}

/** A sibling as the rules read it: its number as written, its title, its first page. */
export interface SiblingPart {
  id: string;
  title: string;
  number: string | null;
  firstPage: string | null;
}

/** The slot a new part takes: its number (none for an article), and the plan's row when it has one. */
export interface PartSlot {
  /** The number as the chip shows it ("9", "IX"); null for an article. */
  number: string | null;
  /** The plan's row for this slot, when the container has a plan and the row is free. */
  plan: ContentsPlanEntry | null;
}

/**
 * The next part's number (D47): the highest numeric value among the siblings plus one, written in
 * the style of the sibling that holds it ("IX" after "VIII"); a plan slot without a part wins when
 * it is lower; with no numeric number at all, the count of parts plus one; labels that are not
 * numbers are ignored. An article takes no number: the plan's first row with no article of its title
 * gives the title and pages.
 */
export function nextPartSlot(input: {
  kind: PartKind;
  siblings: readonly SiblingPart[];
  plan?: readonly ContentsPlanEntry[] | null;
}): PartSlot {
  const plan = input.plan ?? [];
  if (numberFieldOf(input.kind) === null) {
    const written = new Set(input.siblings.map((part) => fold(part.title)));
    return { number: null, plan: plan.find((row) => !written.has(fold(row.title))) ?? null };
  }
  const numbers = input.siblings
    .map((part) => parsePartNumber(part.number))
    .filter((number): number is PartNumber => number !== null);
  // Roman front matter beside digits (T242 K5): two sequences, only when the list really holds both
  // (L4c). Then the next part continues the digits; a list of one style continues its highest value.
  const sequences = twoSequences(
    plan.map((row) => row.number),
    input.siblings.map((part) => part.number)
  );
  const digits = numbers.filter((number) => number.style === "arabic");
  const pool = sequences ? digits : numbers;
  const highest = pool.reduce<PartNumber | null>(
    (best, number) => (best === null || number.value >= best.value ? number : best),
    null
  );
  const candidate: PartNumber = highest
    ? { value: highest.value + 1, style: highest.style }
    : {
        value: pool === digits && numbers.length > 0 ? 1 : input.siblings.length + 1,
        style: "arabic"
      };
  const rank = (number: PartNumber) => sortValue(number, sequences) ?? number.value;
  const taken = new Set(numbers.map((number) => slotKey(number, sequences)));
  // A numbered plan row is written when a part holds its number (two rows may share a title, as
  // two "Interlúdio" do); a row the plan left unnumbered also when a part has its title.
  const written = new Set(input.siblings.map((part) => fold(part.title)));
  // A plan row's slot is its own number; a row the plan left unnumbered takes its place in the list,
  // unless the plan numbers other rows: then it was kept "sem número" and has no slot (T242 G2).
  const mixed = plan.some((row) => Boolean(row.number));
  const slots = plan
    .flatMap((row, index) =>
      !row.number && mixed
        ? []
        : [
            {
              row,
              number: parsePartNumber(row.number) ?? { value: index + 1, style: "arabic" as const }
            }
          ]
    )
    .filter(
      (slot) =>
        !taken.has(slotKey(slot.number, sequences)) &&
        (Boolean(slot.row.number) || !written.has(fold(slot.row.title)))
    );
  const lowest = slots.reduce<(typeof slots)[number] | null>(
    (best, slot) => (best === null || rank(slot.number) < rank(best.number) ? slot : best),
    null
  );
  if (lowest && rank(lowest.number) < rank(candidate))
    return { number: formatPartNumber(lowest.number), plan: lowest.row };
  const same = slots.find(
    (slot) => slotKey(slot.number, sequences) === slotKey(candidate, sequences)
  );
  // A plan row on the candidate's value gives its own writing ("3" in a plan of digits after "II").
  return {
    number: formatPartNumber(same?.row.number ? same.number : candidate),
    plan: same?.row ?? null
  };
}

/**
 * The slot of one plan row (the workbench's "Escrever" on a planned row): its number (its own, or
 * its place in the plan when it has none; none for an article) and the row. Null when the plan has
 * no such row, or when a written part (`siblings`) already holds it: its number for a numbered kind,
 * its title for an article (an address kept from before a save never makes a second chapter 7).
 */
export function planSlotAt(input: {
  kind: PartKind;
  plan?: readonly ContentsPlanEntry[] | null;
  index: number;
  siblings?: readonly SiblingPart[];
}): PartSlot | null {
  const row = input.plan?.[input.index];
  if (!row) return null;
  const siblings = input.siblings ?? [];
  // An article, or a row kept "sem número" in a numbered plan (T242 G2): written when a part has its title.
  if (
    numberFieldOf(input.kind) === null ||
    (!row.number && input.plan!.some((each) => Boolean(each.number)))
  ) {
    const title = fold(row.title);
    return siblings.some((part) => fold(part.title) === title) ? null : { number: null, plan: row };
  }
  const number = parsePartNumber(row.number) ?? {
    value: input.index + 1,
    style: "arabic" as const
  };
  const sequences = twoSequences(
    input.plan!.map((each) => each.number),
    siblings.map((part) => part.number)
  );
  if (siblings.some((part) => slotOf(part.number, sequences) === slotKey(number, sequences)))
    return null;
  return { number: formatPartNumber(number), plan: row };
}

/** The longest first line that becomes a part's title without being a heading (D47). */
export const partTitleLineMax = 80;

/** A code fence's line ("```js", "~~~"). */
const fenceLine = /^\s{0,3}(`{3,}|~{3,})/u;
/** A list item's or a quote's marker ("- ", "* ", "1. ", "> "), which is not part of a title. */
const lineMarker = /^\s{0,3}(?:>\s?)*(?:[-*+]\s+|\d{1,9}[.)]\s+)?/u;

/**
 * The title a part's text gives (D47): its first non-empty line outside a code fence, without a
 * list's or a quote's marker, when it is a Markdown heading, or when it has at most 80 characters and
 * no final period; otherwise null (the title stays the planned title or the number's label). A
 * fence and the code in it are never a title.
 */
export function partTitleFromText(text: string): string | null {
  let fence: string | null = null;
  let line: string | undefined;
  for (const each of text.split("\n")) {
    const opens = fenceLine.exec(each)?.[1];
    if (fence !== null) {
      if (opens && opens[0] === fence[0] && opens.length >= fence.length) fence = null;
      continue;
    }
    if (opens) {
      fence = opens;
      continue;
    }
    if (each.trim()) {
      line = each;
      break;
    }
  }
  if (!line) return null;
  const heading = /^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/u.exec(line);
  if (heading) return heading[1]?.trim().slice(0, 160) || null;
  const plain = line.replace(lineMarker, "").trim();
  if (!plain) return null;
  return plain.length <= partTitleLineMax && !plain.endsWith(".") ? plain : null;
}

/** The first page a new part suggests: the previous part's last page plus one, when it is a number. */
export function nextFirstPage(previousEnd: string | null | undefined): string | null {
  const end = previousEnd?.trim();
  if (!end || !/^\d{1,6}$/u.test(end)) return null;
  return String(Number(end) + 1);
}

/** The fields a part takes from its container: an issue's articles never take its authors. */
export function inheritableFields(container: ContainerType): readonly string[] {
  return container === "PeriodicalIssue"
    ? ["publicationDate", "language"]
    : ["creators", "publicationDate", "language"];
}

/** What a container gives its new part, read from the container's descriptor values. */
export interface Inherited {
  /** The fields copied from the container, in the form's names (`creators`, `publicationDate`, `language`). */
  values: FormValues;
  /** The names of the inherited fields that hold a value. */
  fields: string[];
}

/**
 * What a part inherits (D47): the book's (or paper's) authors, date and language; an issue's
 * articles inherit its date and language, never its authors. A language the container does not
 * know ("und") is not inherited: the part guesses its own.
 */
export function inheritedValues(container: ContainerType, values: FormValues): Inherited {
  const out: FormValues = {};
  for (const name of inheritableFields(container)) {
    const value = values[name]?.trim();
    if (!value || (name === "language" && value === "und")) continue;
    out[name] = value;
  }
  return { values: out, fields: Object.keys(out) };
}

/** The provenance a prefilled field is saved with: inherited, derived and guessed values are `extracted`. */
export const prefilledProvenance = { source: "extracted" } as const;
