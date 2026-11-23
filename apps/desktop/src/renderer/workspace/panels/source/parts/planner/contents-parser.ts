import type { ContentsPlanEntry } from "@app/domain";

import { parsePartNumber } from "../../../import/composer/part-rules";

/**
 * The contents parser of "Planejar pelo sumário" (D47 "The contents first", frames 5a-5c): a pasted
 * table of contents, one line at a time, into the plan's rows. Pure. The rules, as written:
 *
 * 1. A chapter word and a number ("Capítulo 3", "Chapter IX:", "cap.12") always number the line; a
 *    line that is only that ("Capítulo 7") is a numbered row with no title of its own.
 * 2. Digits followed by "." or ")" (not by another digit) number the line ("1. Título", "2) Título").
 * 3. Digits followed by ":", a spaced dash, a tab or spaces number it only inside a plausible run:
 *    the number before or after it among the numbered lines is 1 to 3 away, in order ("1  Intro" over
 *    "2  Métodos"). Alone, "2022 foi um ano difícil" or "1984 revisitado" is a title.
 * 4. A number of 1000 or more is never a chapter number without a chapter word (it is a year).
 * 5. A roman numeral numbers the line only in one case ("IX", "ix", never "Lix") and followed by
 *    "." , ")" or a spaced dash.
 * 6. "1.2 Escopo" is a deeper level (unknown); "1.000 dias" is a number with a thousands point, a title.
 * 7. A trailing number is a page only after a leader (dots, an ellipsis, a tab, two or more spaces) or
 *    "p."/"pp."/"página"; otherwise it is part of the title ("Fahrenheit 451", "Os 300").
 * 8. In a list with numbers, a line without one is unknown; a list with none is read in order, its
 *    front and back matter unknown. A title over 1,000 characters is unknown and says it would be cut.
 * 9. A title keeps its own punctuation ("E então..."); only a separator left dangling comes off, and
 *    a leader with no page after it ("1. Um ......", "Bibliografia ........"): dots after a space, or
 *    four or more.
 * 10. A chapter word, its number, then a leader and a page ("CAPÍTULO 1 ..... 13", the usual
 *    sumário line) is that chapter with no title of its own, on that page.
 */

export type UnknownReason =
  /** The list is numbered and this line carries no number (a preface, a note, an index). */
  | "unnumbered"
  /** A part heading over chapters ("Parte I", "Part II"): the plan is one level. */
  | "part"
  /** A deeper level ("1.2 Escopo"): a section of a chapter. */
  | "level"
  /** Front or back matter in a list without numbers ("Prefácio", "Index", "Copyright"). */
  | "matter"
  /** The contents' own heading ("Sumário", "Contents"). */
  | "heading"
  /** A number or a page with no words. */
  | "noTitle"
  /** A title longer than the plan keeps (1,000 characters): kept, it is cut, and the row says so. */
  | "tooLong";

export interface PlanPages {
  start: string;
  end?: string;
}

export type ParsedLine =
  | {
      kind: "entry";
      /** The line's index in the pasted text (blank lines counted). */
      index: number;
      /** The line as pasted, trimmed. */
      raw: string;
      /** The number as written ("7", "IX"), or null in a list read in order. */
      number: string | null;
      title: string;
      /**
       * False for a line that is only its number ("Capítulo 7"): its title is the line as written,
       * since a plan row needs one.
       */
      ownTitle: boolean;
      pages?: PlanPages;
    }
  | {
      kind: "unknown";
      index: number;
      raw: string;
      reason: UnknownReason;
      /** What the line would be kept as: its words without a leader or a page (at most 1,000). */
      title: string;
      /** The number the line carries when it has one the plan cannot take as it stands. */
      number: string | null;
      pages?: PlanPages;
    };

export interface ParsedContents {
  lines: ParsedLine[];
  /** How many non-blank lines were pasted. */
  pasted: number;
  /** The list carries numbers (a line without one is unknown) or is read in order. */
  numbered: boolean;
}

const fold = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLocaleLowerCase("en")
    .replace(/[’']/gu, "'")
    .trim();

/** The words a chapter number may follow, folded, in the five content languages. */
const chapterWords =
  "capitulo|cap|chapter|chap|ch|chapitre|capitolo|secao|seccao|seccion|section|sect|sec|sezione|§";
/** The words a part (a group of chapters) starts with. */
const partWords = "parte|part|partie|livro|book|libro|livre|tomo|volume|vol";
/** The ordinals a part heading may spell out ("Parte primeira", "Part One"). */
const ordinalWords = [
  "um|uma|dois|duas|tres|quatro|cinco",
  "primeira|segunda|terceira|quarta|quinta|primeiro|segundo|terceiro",
  "one|two|three|four|five|first|second|third|fourth|fifth",
  "premiere|deuxieme|troisieme|prima|seconda|terza"
].join("|");

/** A roman numeral token (I to C) in one case. */
const romanToken = "(?:[ivxlc]{1,8}|[IVXLC]{1,8})";
const pageToken = `(?:\\d{1,5}|${romanToken})`;

/** Leaders before a page: dots, ellipses, middle dots, underscores, a tab, two or more spaces. */
const leader = "(?:\\s*(?:[.·•_]{2,}|…+|\\.\\s(?:\\.\\s?){1,})\\s*|\\t+\\s*|\\s{2,})";
const pagePrefix = "(?:pp?\\.|pag\\.|pág\\.|pg\\.|page|pages|página|páginas)\\s*";
const rangeDash = "\\s*[-–—]\\s*";

/** A page or a range at the end of a line, after a leader or "p." (rule 7). */
const pageAtEnd = new RegExp(
  `(?:${leader}(?:${pagePrefix})?|\\s+${pagePrefix})(${pageToken})(?:${rangeDash}(${pageToken}))?\\s*$`,
  "u"
);

/** List markers and Markdown headings a copied list may carry. */
const marker = /^\s*(?:#{1,6}\s+|[-*+•▪◦‣]\s+|>\s*)/u;

/** A leader left after the page came off ("Title ....", "Title —"). */
const leaderLeft = /(?:\s*(?:[.·•_]{2,}|…+)|\s*[—–:\-|]\s*)$/u;
/** A separator left dangling at a title's end ("Título —", "Título:"); dots stay (rule 9). */
const dangling = /(?:\s+[—–\-|]|:)\s*$/u;
/** A separator between a chapter word's number and its title ("Capítulo 3:", "IX —"). */
const separator = /^(?:[.):]|\s*[—–-](?=\s)|\s*[:|])\s*/u;

const matterWords = [
  "sumario",
  "indice",
  "indice remissivo",
  "contents",
  "table of contents",
  "contenido",
  "contenidos",
  "table des matieres",
  "sommaire",
  "sommario",
  "title page",
  "folha de rosto",
  "copyright",
  "creditos",
  "credits",
  "colofao",
  "colophon",
  "dedicatoria",
  "dedication",
  "epigrafe",
  "epigraph",
  "prefacio",
  "preface",
  "prefazione",
  "foreword",
  "apresentacao",
  "nota do autor",
  "nota do tradutor",
  "nota da edicao",
  "author's note",
  "translator's note",
  "agradecimentos",
  "acknowledgments",
  "acknowledgements",
  "agradecimientos",
  "remerciements",
  "ringraziamenti",
  "notas",
  "notes",
  "note",
  "bibliografia",
  "bibliography",
  "bibliographie",
  "referencias",
  "references",
  "index",
  "glossario",
  "glossary",
  "sobre o autor",
  "sobre a autora",
  "about the author",
  "also by",
  "cover",
  "capa",
  "posfacio",
  "afterword",
  "apendice",
  "appendix",
  "anexo",
  "anexos"
];

const headingWords = new Set([
  "sumario",
  "contents",
  "table of contents",
  "indice",
  "contenido",
  "table des matieres",
  "sommaire",
  "sommario"
]);

function isMatter(title: string): boolean {
  const folded = fold(title).replace(/[.:]+$/u, "");
  // The word itself, or the word and a colon ("Notas: capítulo 3"); "Notas sobre arte" is a title.
  return matterWords.some((word) => folded === word || folded.startsWith(`${word}:`));
}

/** A page token as written: digits, or a roman numeral in its own case (front matter's "xi"). */
function pageOf(token: string): string | null {
  if (/^\d+$/u.test(token)) return String(Number(token));
  return parsePartNumber(token) ? token : null;
}

/**
 * Takes the page or page range off the end of a line (rule 7). Words must stay before it, unless
 * `alone` (rule 10: after a chapter word's number, the rest may be only a leader and a page).
 */
function takePages(text: string, alone = false): { rest: string; pages?: PlanPages } {
  const match = pageAtEnd.exec(alone ? ` ${text}` : text);
  if (!match) return { rest: text };
  const rest = (alone ? ` ${text}` : text).slice(0, match.index).replace(leaderLeft, "").trim();
  if (!rest && !alone) return { rest: text };
  const start = pageOf(match[1]!);
  const end = match[2] ? pageOf(match[2]) : null;
  if (!start) return { rest: text };
  return { rest, pages: end && end !== start ? { start, end } : { start } };
}

/** How sure a leading number is: a chapter word, a "." or ")", or a weaker mark that needs a run. */
type Strength = "word" | "strong" | "weak";

type Head =
  | { kind: "number"; number: string; value: number; strength: Strength; rest: string }
  | { kind: "part"; rest: string }
  | { kind: "level"; rest: string }
  | { kind: "none"; rest: string };

const yearFloor = 1000;

/** What a line starts with: a part number, a part heading, a deeper level, or words. */
function readHead(text: string): Head {
  // Folding keeps an NFC text's length, so a match in the folded text slices the original.
  const folded = fold(text);
  // "Parte I", "Part Two", "Livro 1": a group of chapters.
  const part = new RegExp(
    `^(?:${partWords})\\.?\\s+(\\d{1,3}|${romanToken}|${ordinalWords})(?=[\\s.:)—–-]|$)`,
    "u"
  ).exec(folded);
  if (part && (!/^[ivxlc]+$/u.test(part[1]!) || parsePartNumber(part[1]!)))
    return { kind: "part", rest: text };
  // Rule 1: "Capítulo 3", "Chapter IX:", "cap. 12 —": digits may touch the word, a roman may not.
  const word = new RegExp(
    `^(?:${chapterWords})(?:\\.?\\s*(\\d{1,4})|\\.?\\s+([ivxlc]{1,8}))(?=[\\s.:)—–-]|$)`,
    "u"
  ).exec(folded);
  const token = word ? (word[1] ?? word[2])! : null;
  if (word && token) {
    const end = word[0].length;
    // The number as written in the original (its case kept: "IX", "ix").
    const number = text.slice(end - token.length, end);
    const parsed = parsePartNumber(number);
    if (parsed && (/^\d+$/u.test(number) || /^(?:[ivxlc]+|[IVXLC]+)$/u.test(number))) {
      const after = text.slice(end).replace(separator, "").trim();
      return { kind: "number", number, value: parsed.value, strength: "word", rest: after };
    }
  }
  // Rule 6: "1.000 dias" is a thousands point, not a level.
  if (/^\d{1,3}\.\d{3}(?![.\d])/u.test(text)) return { kind: "none", rest: text };
  // "1.2 Escopo", "1.2.3": a deeper level.
  if (/^\d{1,3}\.\d{1,3}(?:\.\d{1,3})*\.?(?:\s|$)/u.test(text))
    return { kind: "level", rest: text };
  // Rule 2: "1. Title", "1) Title".
  const strong = /^(\d{1,4})[.)](?!\d)\s*(?=\S)/u.exec(text);
  if (strong) {
    const value = Number(strong[1]);
    return {
      kind: "number",
      number: strong[1]!,
      value,
      strength: value >= yearFloor ? "weak" : "strong",
      rest: text.slice(strong[0].length)
    };
  }
  // Rule 3: "12 Title", "3 — Title", "2: Title", "1\tTitle".
  const weak = /^(\d{1,4})(?::\s+|\s*[—–-]\s+|\s+)(?=\S)/u.exec(text);
  if (weak)
    return {
      kind: "number",
      number: weak[1]!,
      value: Number(weak[1]),
      strength: "weak",
      rest: text.slice(weak[0].length)
    };
  // Rule 5: "IX. Title", "IV — Title", "ii) Title".
  const roman = new RegExp(`^(${romanToken})(?:[.)]\\s*|\\s+[—–-]\\s+)(?=\\S)`, "u").exec(text);
  const romanNumber = roman ? parsePartNumber(roman[1]!) : null;
  if (roman && romanNumber)
    return {
      kind: "number",
      number: roman[1]!,
      value: romanNumber.value,
      strength: "strong",
      rest: text.slice(roman[0].length)
    };
  return { kind: "none", rest: text };
}

export const titleMax = 1000;

/** A leader with no page after it (rule 9): dots, middle dots or an ellipsis after a space, or 4+. */
const trailingLeader = /(?:\s+(?:[.·•_]{2,}|…+)|[.·•_]{4,})$/u;

function cleanTitle(text: string): string {
  return text
    .replace(/\s+/gu, " ")
    .trim()
    .replace(trailingLeader, "")
    .trim()
    .replace(dangling, "")
    .trim();
}

/**
 * Rules 3 and 4: a weak number stands when the numbered line before or after it (any strength) is
 * 1 to 3 away in order; a number of 1000 or more never stands on its own.
 */
function settleWeak(heads: readonly Head[]): Head[] {
  const at = heads.flatMap((head, index) => (head.kind === "number" ? [index] : []));
  return heads.map((head, index) => {
    if (head.kind !== "number" || head.strength !== "weak") return head;
    const none: Head = { kind: "none", rest: "" };
    if (head.value >= yearFloor) return none;
    const place = at.indexOf(index);
    const before = place > 0 ? heads[at[place - 1]!] : undefined;
    const after = place < at.length - 1 ? heads[at[place + 1]!] : undefined;
    const near = (other: Head | undefined, step: (other: number) => number) =>
      other?.kind === "number" &&
      other.value < yearFloor &&
      step(other.value) >= 1 &&
      step(other.value) <= 3;
    return near(before, (other) => head.value - other) || near(after, (other) => other - head.value)
      ? head
      : none;
  });
}

/** Parses a pasted table of contents (the rules are at the top of this file). */
export function parseContents(text: string): ParsedContents {
  const raws = text.replace(/\r\n?/gu, "\n").split("\n");
  const kept: { index: number; raw: string; line: string }[] = [];
  raws.forEach((raw, index) => {
    const line = raw
      .normalize("NFC")
      .replace(marker, "")
      .replace(/\u00a0/gu, " ")
      .trim();
    if (line) kept.push({ index, raw: raw.trim(), line });
  });
  const heads = settleWeak(kept.map(({ line }) => readHead(line))).map((head, at) =>
    head.kind === "none" && !head.rest ? { kind: "none" as const, rest: kept[at]!.line } : head
  );
  const numbered = heads.some((head) => head.kind === "number");
  const lines = kept.map(({ index, raw, line }, at): ParsedLine => {
    const head = heads[at]!;
    const { rest, pages } = takePages(
      head.rest,
      head.kind === "number" && head.strength === "word"
    );
    const title = cleanTitle(rest);
    const base = { index, raw, ...(pages ? { pages } : {}) };
    const number = head.kind === "number" ? head.number : null;
    const unknown = (reason: UnknownReason, words = title): ParsedLine => ({
      kind: "unknown",
      ...base,
      reason,
      number,
      title: words.slice(0, titleMax)
    });
    if (headingWords.has(fold(title).replace(/[.:]+$/u, "")) && !pages) return unknown("heading");
    if (head.kind === "part") return unknown("part");
    if (head.kind === "level") return unknown("level");
    if (head.kind === "number") {
      // Rule 1: a line that is only its number keeps the line, as written, for its title.
      if (!title)
        return head.strength === "word"
          ? {
              kind: "entry",
              ...base,
              number: head.number,
              title: cleanTitle(takePages(line).rest),
              ownTitle: false
            }
          : unknown("noTitle", raw);
      if (title.length > titleMax) return unknown("tooLong");
      return { kind: "entry", ...base, number: head.number, title, ownTitle: true };
    }
    if (!title || /^[\d\s.,;:–—-]+$/u.test(title)) return unknown("noTitle", title || raw);
    if (title.length > titleMax) return unknown("tooLong");
    if (numbered) return unknown("unnumbered");
    if (isMatter(title)) return unknown("matter");
    return { kind: "entry", ...base, number: null, title, ownTitle: true };
  });
  return { lines, pasted: kept.length, numbered };
}

/** A page range as the plan's text writes it ("29", "29–42"). */
export function pagesLabel(pages: { start: string; end?: string | undefined } | undefined): string {
  if (!pages) return "";
  return pages.end ? `${pages.start}–${pages.end}` : pages.start;
}

/**
 * One saved row as a line of text ("1. Title .... 29–42"), for "Editar texto". A line left as it is
 * comes back as that row exactly (`plan-rows.ts` matches it): it is never parsed again.
 */
export function planLine(entry: ContentsPlanEntry): string {
  const head = entry.number ? `${entry.number}. ` : "";
  const pages = entry.pages ? ` .... ${pagesLabel(entry.pages)}` : "";
  return `${head}${entry.title}${pages}`;
}

/** A saved plan as text, one line per row. */
export function planText(entries: readonly ContentsPlanEntry[]): string {
  return entries.map(planLine).join("\n");
}
