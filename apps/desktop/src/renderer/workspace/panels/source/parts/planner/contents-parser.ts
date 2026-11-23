import {
  ContentsPlanEntrySchema,
  contentsPlanMaxEntries,
  type ContentsPlanEntry
} from "@app/domain";

import { parsePartNumber } from "../../../import/composer/part-rules";

/**
 * The contents parser of "Planejar pelo sumário" (D47 "The contents first", frames 5a-5c): a pasted
 * table of contents, one line at a time, into the plan's rows. A line is a planned part when it
 * carries a part number ("1.", "IX —", "Capítulo 3", "Chapter 2:"); its page or page range at the
 * end comes off (after leaders, a tab, two spaces or "p."). A list with no number at all is read in
 * order. Every other line is an unknown line, kept in its place and shown with its reason: the
 * person decides it ("Manter como parte sem número", a typed number, "Deixar de fora"), and left
 * alone it stays out of the plan. Blank lines alone are skipped. Pure.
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
  /** A number or a page with no title, or a line too long to be a title. */
  | "noTitle";

export interface PlanPages {
  start: string;
  end?: string;
}

export type ParsedLine =
  | {
      kind: "entry";
      /** The line's index in the pasted text (blank lines counted). */
      index: number;
      raw: string;
      /** The number as written ("7", "IX"), or null in a list read in order. */
      number: string | null;
      title: string;
      pages?: PlanPages;
    }
  | {
      kind: "unknown";
      index: number;
      raw: string;
      reason: UnknownReason;
      /** What the line would be kept as: its words without a leader or a page. */
      title: string;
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

/** A roman numeral token (I to C, either case). */
const romanToken = "[ivxlcIVXLC]{1,8}";
const pageToken = `(?:\\d{1,5}|${romanToken})`;

/** Leaders before a page: dots, ellipses, middle dots, underscores, a tab, two or more spaces. */
const leader = "(?:\\s*(?:[.·•_]{2,}|…+|\\.\\s(?:\\.\\s?){1,})\\s*|\\t+\\s*|\\s{2,})";
const pagePrefix = "(?:p{1,2}\\.|pag\\.|pág\\.|pg\\.|page|pages|página|páginas)\\s*";
const rangeDash = "\\s*[-–—]\\s*";

/** A page or a range at the end of a line, after a leader or "p.". */
const pageAfterLeader = new RegExp(
  `(?:${leader}(?:${pagePrefix})?|\\s+${pagePrefix})(${pageToken})(?:${rangeDash}(${pageToken}))?\\s*$`,
  "u"
);
/** A page in digits after one space (only on a numbered line: "1 Introduction 3"). */
const pageAfterSpace = new RegExp(`\\s+(\\d{1,5})(?:${rangeDash}(\\d{1,5}))?\\s*$`, "u");

/** List markers and Markdown headings a copied list may carry. */
const marker = /^\s*(?:#{1,6}\s+|[-*+•▪◦‣]\s+|>\s*)/u;

/** A trailing leader or separator left after the page came off ("Title ....", "Title —"). */
const trailing = /(?:\s*(?:[.·•_]{2,}|…+)|\s*[—–:\-|]\s*)$/u;
/** A separator between a number and its title ("1.", "IX —", "3:", "2)"). */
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
  return matterWords.some(
    (word) => folded === word || folded.startsWith(`${word} `) || folded.startsWith(`${word}:`)
  );
}

/** A page token as written: digits, or a roman numeral in its own case (front matter's "xi"). */
function pageOf(token: string): string | null {
  if (/^\d+$/u.test(token)) return String(Number(token));
  return parsePartNumber(token) ? token : null;
}

/** Takes the page or page range off the end of a line; `loose` also accepts it after one space. */
function takePages(text: string, loose: boolean): { rest: string; pages?: PlanPages } {
  const strict = pageAfterLeader.exec(text);
  const match = strict ?? (loose ? pageAfterSpace.exec(text) : null);
  if (!match) return { rest: text };
  const rest = text.slice(0, match.index).replace(trailing, "").trim();
  if (!rest) return { rest: text };
  const start = pageOf(match[1]!);
  const end = match[2] ? pageOf(match[2]) : null;
  if (!start) return { rest: text };
  return { rest, pages: end && end !== start ? { start, end } : { start } };
}

type Head =
  | { kind: "number"; number: string; rest: string }
  | { kind: "part"; rest: string }
  | { kind: "level"; rest: string }
  | { kind: "none"; rest: string };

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
  // "Capítulo 3", "Chapter IX:", "cap. 12 —": digits may touch the word, a roman numeral may not.
  const word = new RegExp(
    `^(?:${chapterWords})(?:\\.?\\s*(\\d{1,4})|\\.?\\s+(${romanToken}))(?=[\\s.:)—–-]|$)`,
    "u"
  ).exec(folded);
  const token = word ? (word[1] ?? word[2])! : null;
  if (word && token && parsePartNumber(token)) {
    const end = word[0].length;
    // The number as written in the original (its case kept: "IX", "ix").
    const number = text.slice(end - token.length, end);
    const after = text.slice(end).replace(separator, "").trim();
    return { kind: "number", number, rest: after };
  }
  // "1.2 Escopo", "1.2.3": a deeper level.
  if (/^\d{1,3}\.\d{1,3}(?:\.\d{1,3})*\.?(?:\s|$)/u.test(text))
    return { kind: "level", rest: text };
  // "1. Title", "1) Title", "12 Title", "1 — Title".
  const digits = /^(\d{1,4})(?:[.):]\s*|\s*[—–-]\s+|\s+)(?=\S)/u.exec(text);
  if (digits) return { kind: "number", number: digits[1]!, rest: text.slice(digits[0].length) };
  // "IX. Title", "IV — Title", "ii) Title": a roman numeral needs its separator.
  const roman = new RegExp(`^(${romanToken})(?:[.):]\\s*|\\s+[—–-]\\s+)(?=\\S)`, "u").exec(text);
  if (roman && parsePartNumber(roman[1]!)) {
    return { kind: "number", number: roman[1]!, rest: text.slice(roman[0].length) };
  }
  return { kind: "none", rest: text };
}

const titleMax = 1000;

function cleanTitle(text: string): string {
  return text.replace(trailing, "").replace(/\s+/gu, " ").trim();
}

/**
 * Parses a pasted table of contents. A list with numbers keeps its numbers as written and makes every
 * line without one unknown; a list with none is read in order (its parts take their place's number
 * when written), its front and back matter unknown.
 */
export function parseContents(text: string): ParsedContents {
  const raws = text.replace(/\r\n?/gu, "\n").split("\n");
  type Read = { index: number; raw: string; head: Head; pages?: PlanPages; title: string };
  const reads: Read[] = [];
  raws.forEach((raw, index) => {
    const line = raw
      .normalize("NFC")
      .replace(marker, "")
      .replace(/\u00a0/gu, " ")
      .trim();
    if (!line) return;
    const head = readHead(line);
    const { rest, pages } = takePages(head.rest, head.kind === "number");
    reads.push({
      index,
      raw: raw.trim(),
      head,
      ...(pages ? { pages } : {}),
      title: cleanTitle(rest)
    });
  });
  const numbered = reads.some((read) => read.head.kind === "number");
  const lines = reads.map((read): ParsedLine => {
    const base = { index: read.index, raw: read.raw, ...(read.pages ? { pages: read.pages } : {}) };
    const unknown = (reason: UnknownReason, title = read.title): ParsedLine => ({
      kind: "unknown",
      ...base,
      reason,
      title: title.slice(0, titleMax)
    });
    if (headingWords.has(fold(read.title).replace(/[.:]+$/u, "")) && !read.pages)
      return unknown("heading");
    if (read.head.kind === "part") return unknown("part");
    if (read.head.kind === "level") return unknown("level");
    if (!read.title || read.title.length > titleMax || /^[\d\s.,;:–—-]+$/u.test(read.title))
      return unknown("noTitle", read.title || read.raw);
    if (read.head.kind === "number")
      return { kind: "entry", ...base, number: read.head.number, title: read.title };
    if (numbered) return unknown("unnumbered");
    if (isMatter(read.title)) return unknown("matter");
    return { kind: "entry", ...base, number: null, title: read.title };
  });
  return { lines, pasted: reads.length, numbered };
}

/** What the person decided for an unknown line: left out (the default), kept without a number, or numbered. */
export type LineDecision = { kind: "out" } | { kind: "keep" } | { kind: "number"; value: string };

export type PlanProblem =
  | { kind: "empty" }
  | { kind: "tooMany"; count: number }
  | { kind: "sharedNumber"; number: string }
  | { kind: "badNumber"; index: number };

export interface PlanOutcome {
  entries: ContentsPlanEntry[];
  /** The unknown lines left out. */
  leftOut: number;
  problem: PlanProblem | null;
}

/**
 * The plan the preview saves: the recognised lines and the kept unknown lines, in the pasted order.
 * A typed number must be a number or a short label; two rows on one number, no row, or more than the
 * plan holds stop the save with the reason.
 */
export function planOf(
  parsed: ParsedContents,
  decisions: Readonly<Record<number, LineDecision>>
): PlanOutcome {
  const entries: ContentsPlanEntry[] = [];
  let leftOut = 0;
  let problem: PlanProblem | null = null;
  for (const line of parsed.lines) {
    const decision: LineDecision =
      line.kind === "entry" ? { kind: "keep" } : (decisions[line.index] ?? { kind: "out" });
    if (decision.kind === "out") {
      leftOut += 1;
      continue;
    }
    const number =
      line.kind === "entry"
        ? line.number
        : decision.kind === "number"
          ? decision.value.trim() || null
          : null;
    const entry = {
      ...(number ? { number } : {}),
      title: line.title,
      ...(line.pages ? { pages: line.pages } : {})
    };
    const valid = ContentsPlanEntrySchema.safeParse(entry);
    if (!valid.success) {
      problem ??= { kind: "badNumber", index: line.index };
      continue;
    }
    entries.push(valid.data);
  }
  if (!problem) {
    const seen = new Map<number, string>();
    for (const entry of entries) {
      const value = parsePartNumber(entry.number)?.value;
      if (value === undefined) continue;
      if (seen.has(value)) {
        problem = { kind: "sharedNumber", number: entry.number! };
        break;
      }
      seen.set(value, entry.number!);
    }
  }
  if (!problem && entries.length === 0) problem = { kind: "empty" };
  if (!problem && entries.length > contentsPlanMaxEntries)
    problem = { kind: "tooMany", count: entries.length };
  return { entries, leftOut, problem };
}

/** A page range as the plan's text writes it ("29", "29–42"). */
export function pagesLabel(pages: { start: string; end?: string | undefined } | undefined): string {
  if (!pages) return "";
  return pages.end ? `${pages.start}–${pages.end}` : pages.start;
}

/**
 * A saved plan as text, one line per row ("1. Title .... 29–42"), so "Editar plano" opens on what is
 * saved and parses back to it (a row without a number in a numbered plan comes back as an unknown
 * line, kept by `keptByPlan`).
 */
export function planText(entries: readonly ContentsPlanEntry[]): string {
  return entries
    .map((entry) => {
      const head = entry.number ? `${entry.number}. ` : "";
      const pages = entry.pages ? ` .... ${pagesLabel(entry.pages)}` : "";
      return `${head}${entry.title}${pages}`;
    })
    .join("\n");
}

/**
 * The decisions that keep a saved plan's rows without a number when its text is parsed again: an
 * unknown line whose title is such a row starts kept, so editing a plan never drops one unasked.
 */
export function keptByPlan(
  parsed: ParsedContents,
  plan: readonly ContentsPlanEntry[] | null | undefined
): Record<number, LineDecision> {
  if (!plan) return {};
  const unnumbered = new Set(
    plan.filter((entry) => !entry.number).map((entry) => fold(entry.title))
  );
  const out: Record<number, LineDecision> = {};
  for (const line of parsed.lines)
    if (line.kind === "unknown" && unnumbered.has(fold(line.title)))
      out[line.index] = { kind: "keep" };
  return out;
}
