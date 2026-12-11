import type { DocumentDivisionCandidate, DocumentDivisionKind } from "@app/domain";

import type { ConversionBlock } from "../types.js";
import {
  abstractLabelStage,
  isAbstractOnlyLabel,
  joinSplitAccents,
  PAPER_LEXICON_LIMITS,
  paperLabelText,
  paperLanguage,
  paperSectionRole,
  paperStageOrder,
  readPaperHeadingTitle,
  repairSplitAccents,
  UNTITLED_LEAD_TITLES,
  type PaperLanguage,
  type PaperRole
} from "./paper-lexicon.js";
import { canonicalHeadingText, foldHeadingText, isHeadingBlock, stableUuid } from "./shared.js";

/**
 * Which divisions of a paper become units (child sources processed on their own):
 * - "top-level-sections": each level-1 section (with its subsections), appendix, front and back
 *   matter division is a unit; subsections are navigation only.
 * - "every-heading": this detector's divisions (the same accepted headings, levels and kinds) with
 *   every division that has text up to the next division a unit of its own; a parent heading with
 *   no text of its own is then no unit. It is not the detector the paper path replaced.
 * Pending the owner's confirmation, the default follows the corpus gold: top-level sections.
 */
export type PaperUnitPolicy = "top-level-sections" | "every-heading";
export const PAPER_UNIT_POLICY: PaperUnitPolicy = "top-level-sections";

/**
 * The derived division that holds a body printed before its first titled section. Its title is
 * `UNTITLED_LEAD_TITLES` in the paper's language (`metadata.titleLanguage`).
 */
export const UNTITLED_LEAD = {
  /** `metadata.derivedFrom` of the derived division. */
  marker: "untitled-lead",
  confidence: 0.55
} as const;

/** A front-matter division read from a run-in label ("Resumo: ...", "ABSTRACT. ..."). */
export const RUN_IN_LABEL_NODE = {
  /** `metadata.derivedFrom` of the derived division. */
  marker: "run-in-label",
  confidence: 0.7
} as const;

/** Thresholds of the paper detector; each is tested on both sides in `paper.test.ts`. */
export const PAPER_LIMITS = {
  /** A heading line longer than this is prose the converter marked as a heading. */
  maxHeadingLength: 300,
  /** A heading followed by at most this many characters of text is empty (a parent heading). */
  emptyBodyCharacters: 40,
  /** Text between two headings that shows the body has begun (the first thematic heading). */
  proseEvidenceCharacters: 240,
  /** A paragraph is prose when it is at least this long and ends a sentence. */
  proseParagraphCharacters: 200,
  /** An untitled opening becomes a unit only with at least this much prose. */
  leadMinimumCharacters: 400,
  /** An abstract division longer than this, with no keywords line, holds the body's opening. */
  abstractMaxCharacters: 3_000,
  /** Each label of a structured abstract holds at most this much text. */
  abstractLabelMaxCharacters: 4_000,
  /** A structured abstract (all its labels) holds at most this much text. */
  structuredAbstractMaxCharacters: 9_000,
  /** The lines printed under a title (its translation, the authors) are at most this long. */
  titleBlockLineCharacters: 160,
  /** Next to an ORCID iD or an e-mail address, a sentence of at least this many words is prose. */
  sentenceMinimumWords: 3,
  /** A heading drawn at most this share of the top-level headings' height is smaller type. */
  smallerHeadingRatio: 0.9,
  /** Numbered list items ("12) ...") this many times over are a list, not sections. */
  listItemRun: 5,
  /** Indentation from a core section's heading that marks a subsection (points). */
  indentationMin: 24,
  indentationMax: 120,
  /** Most headings an outline entry is looked for ahead of the previous one. */
  outlineHeadingWindow: 300,
  /** Most lines an outline title printed as plain text is looked for ahead. */
  outlineLineWindow: 400,
  /** An outline is structure only if at least this share of its entries are printed. */
  outlineMinimumPrintedShare: 0.5,
  /** Most outline entries read; the rest are ignored. */
  maxOutlineEntries: 2_000,
  /** Top-level headings agree in height when within this share of their median... */
  headingHeightTolerance: 0.1,
  /** ...and type size is evidence only when at least this share of them agree. */
  headingHeightAgreement: 0.6,
  /** The highest Roman numeral read as a section number. */
  maxRomanSection: 40,
  /** A section number may skip at most this many numbers (a heading the converter lost). */
  maxNumberingStep: 2,
  /** The lines under a heading the title-block rule reads (the translated title, the authors). */
  titleBlockLines: 2,
  /** The confidence ceiling of a level read from layout or a parent's pattern. */
  inferredLevelConfidence: 0.74,
  /** The confidence ceiling of a division completed from a heading the outline leaves out. */
  completionConfidence: 0.84,
  /** Outline and heading titles match when one holds the other and both are longer than this. */
  outlineContainedTitleLength: 5,
  /** An outline title is looked for as a plain line only from this length. */
  outlineLineMinimumCharacters: 4,
  /** How many of the next outline entries bound an entry placed at its page. */
  outlinePageBoundEntries: 3,
  /** An outline is structure only with at least this many entries left. */
  outlineMinimumEntries: 2,
  ...PAPER_LEXICON_LIMITS
} as const;

export type PaperNumbering =
  | { style: "arabic"; parts: number[] }
  | { style: "roman"; value: number; letter: string | null }
  | { style: "bare-roman"; value: number }
  | { style: "letter"; letter: string; parts: number[] }
  | { style: "lower-letter" }
  | { style: "bullet" }
  | { style: "example" }
  | { style: "list-number" };

export interface PaperHeading {
  index: number;
  /** The heading text as the Markdown prints it (identity input). */
  rawTitle: string;
  /** The title shown: entities decoded, a leading bullet dropped. */
  title: string;
  markdownStart: number;
  headingEnd: number;
  /** Where the next heading line starts (or the Markdown ends). */
  bodyEnd: number;
  markdownLevel: number;
  block?: ConversionBlock;
  role: PaperRole;
  numbering: PaperNumbering | null;
}

/** A division before ranges and units are decided; both the Markdown and outline paths make them. */
export interface PaperNode {
  id: string;
  title: string;
  start: number;
  headingEnd: number;
  level: number;
  role: PaperRole;
  kind?: DocumentDivisionKind;
  page?: number;
  block?: ConversionBlock;
  headingIndex?: number;
  confidence: number;
  evidence: DocumentDivisionCandidate["evidence"];
  metadata: Record<string, unknown>;
  startSelector: Record<string, unknown>;
}

export interface PaperMarkdownAnalysis {
  headings: PaperHeading[];
  nodes: PaperNode[];
  rejectedCount: number;
  /** The paper's language, read from its labels. */
  language: PaperLanguage;
  /**
   * Where text starts that headings dropped before the body held and that must be in a unit
   * whatever its length: a structured abstract printed without its heading, a thematic section
   * with prose before the body's start.
   */
  coverFrom?: number;
}

interface PaperMarkdownDetection {
  divisions: DocumentDivisionCandidate[];
  headingCount: number;
  rejectedCount: number;
}

export function divisionsFromPaperMarkdown(
  markdown: string,
  blocks: ConversionBlock[],
  pageCount?: number,
  selectorFormat: "pdf" | "markdown" = "pdf",
  policy: PaperUnitPolicy = PAPER_UNIT_POLICY
): PaperMarkdownDetection {
  const analysis = analyzePaperMarkdown(markdown, blocks, selectorFormat);
  return {
    divisions: finalizePaperDivisions(analysis.nodes, {
      markdown,
      selectorFormat,
      policy,
      language: analysis.language,
      ...(analysis.coverFrom !== undefined ? { coverFrom: analysis.coverFrom } : {}),
      ...(pageCount !== undefined ? { pageCount } : {})
    }),
    headingCount: analysis.headings.length,
    rejectedCount: analysis.rejectedCount
  };
}

// ---------------------------------------------------------------------------------------------
// Headings
// ---------------------------------------------------------------------------------------------

/** Reads Markdown heading lines in one pass (no regular expression over a whole line). */
export function parsePaperHeadings(markdown: string, blocks: ConversionBlock[]): PaperHeading[] {
  const blockQueues = new Map<string, ConversionBlock[]>();
  for (const block of blocks) {
    if (!isHeadingBlock(block)) continue;
    const key = canonicalHeadingText(block.text.slice(0, PAPER_LIMITS.maxHeadingLength * 2));
    const queue = blockQueues.get(key) ?? [];
    queue.push(block);
    blockQueues.set(key, queue);
  }
  const headings: PaperHeading[] = [];
  let fence: { character: string; length: number } | null = null;
  for (let lineStart = 0; lineStart < markdown.length;) {
    let lineEnd = markdown.indexOf("\n", lineStart);
    if (lineEnd < 0) lineEnd = markdown.length;
    const fenceMatch = readFence(markdown, lineStart, lineEnd);
    if (fenceMatch) {
      if (!fence) fence = fenceMatch;
      else if (fenceMatch.character === fence.character && fenceMatch.length >= fence.length)
        fence = null;
    } else if (!fence && markdown.charCodeAt(lineStart) === 35 /* # */) {
      const heading = readHeadingLine(markdown, lineStart, lineEnd);
      if (heading) {
        const key = canonicalHeadingText(
          heading.rawTitle.slice(0, PAPER_LIMITS.maxHeadingLength * 2)
        );
        const block = blockQueues.get(key)?.shift();
        const read = readPaperHeadingTitle(displayTitle(heading.rawTitle));
        const display = read.title;
        headings.push({
          index: headings.length,
          rawTitle: heading.rawTitle,
          title: display,
          markdownStart: lineStart,
          headingEnd: lineEnd,
          bodyEnd: markdown.length,
          markdownLevel: heading.level,
          ...(block ? { block } : {}),
          role: read.role,
          numbering: BULLETS.includes(heading.rawTitle[0] ?? "")
            ? { style: "bullet" }
            : readNumbering(display)
        });
      }
    }
    lineStart = lineEnd + 1;
  }
  for (let index = 0; index + 1 < headings.length; index += 1)
    headings[index]!.bodyEnd = headings[index + 1]!.markdownStart;
  return headings;
}

function readFence(markdown: string, start: number, end: number) {
  let offset = start;
  while (offset < end && offset - start < 3 && markdown[offset] === " ") offset += 1;
  const character = markdown[offset];
  if (character !== "`" && character !== "~") return null;
  let length = 0;
  while (offset + length < end && markdown[offset + length] === character) length += 1;
  return length >= 3 ? { character, length } : null;
}

function readHeadingLine(markdown: string, start: number, end: number) {
  let level = 0;
  while (level < 7 && markdown[start + level] === "#") level += 1;
  if (level === 0 || level > 6) return null;
  const separator = markdown[start + level];
  if (separator !== " " && separator !== "\t") return null;
  let title = markdown.slice(start + level, end).trim();
  // A closing sequence of hashes ("## Title ##") is not part of the title.
  let cut = title.length;
  while (cut > 0 && title[cut - 1] === "#") cut -= 1;
  if (cut < title.length && cut > 0 && (title[cut - 1] === " " || title[cut - 1] === "\t"))
    title = title.slice(0, cut).trim();
  return title ? { level, rawTitle: title } : null;
}

const BULLETS = "·•▪◦‣⁃∙";

function displayTitle(rawTitle: string): string {
  if (rawTitle.length > PAPER_LIMITS.maxHeadingLength) return rawTitle;
  let title = repairSplitAccents(decodeEntities(rawTitle));
  let offset = 0;
  while (offset < title.length && offset < 4 && BULLETS.includes(title[offset]!)) offset += 1;
  if (offset > 0) title = title.slice(offset).trim();
  return title || rawTitle;
}

/** Decodes the character references a converter or an outline leaves in a title. */
export function decodeEntities(value: string): string {
  if (!value.includes("&")) return value;
  const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
  return value.replace(
    /&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(amp|lt|gt|quot|apos));/gi,
    (match, hex, dec, name) => {
      const code = hex ? Number.parseInt(hex as string, 16) : dec ? Number(dec) : undefined;
      if (code !== undefined)
        return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
      return named[(name as string).toLowerCase()] ?? match;
    }
  );
}

function readNumbering(title: string): PaperNumbering | null {
  const head = title.slice(0, 80);
  if (/^\(\s*\d{1,3}[a-z]?\s*\)/.test(head)) return { style: "example" };
  if (/^\d{1,3}\)\s/.test(head)) return { style: "list-number" };
  if (BULLETS.includes(head[0] ?? "") || /^[-*+]\s/.test(head)) return { style: "bullet" };
  if (/^[a-z]\)\s/.test(head)) return { style: "lower-letter" };
  // "1.INTRODUÇÃO", "2-MÉTODOS": a number glued to a capitalized title.
  const glued = /^(\d{1,3}(?:\.\d{1,3}){0,5})[.-](?=\p{Lu})/u.exec(head);
  if (glued?.[1]) return { style: "arabic", parts: glued[1].split(".").map(Number) };
  const folded = foldHeadingText(head);
  const arabic =
    /^\s*(?:(?:section|secao|seccion|sezione)\s+)?(\d{1,3}(?:\s*\.\s*\d{1,3}){0,5})(?:\s*[.)])?(?=\s)/.exec(
      folded
    );
  if (arabic?.[1])
    return { style: "arabic", parts: arabic[1].split(".").map((part) => Number(part)) };
  const bareRoman = /^([IVXLC]{1,6})$/.exec(head.trim());
  if (bareRoman?.[1]) {
    const value = romanValue(bareRoman[1]);
    if (value !== null) return { style: "bare-roman", value };
  }
  const roman = /^([IVXLCDM]{1,7})[.)]\s+\S/i.exec(head);
  if (roman?.[1]) {
    const value = romanValue(roman[1].toUpperCase());
    const letter = roman[1].length === 1 && /[A-Z]/.test(roman[1]) ? roman[1] : null;
    if (value !== null) return { style: "roman", value, letter };
  }
  const letter = /^([A-Z])((?:\.\d{1,3}){0,3})(?:[.:)]\s+\S|\s+[A-ZÀ-Ý])/.exec(head);
  if (letter?.[1]) {
    const parts = (letter[2] ?? "").split(".").filter(Boolean).map(Number);
    return { style: "letter", letter: letter[1], parts };
  }
  return null;
}

/** The value of a well-formed Roman numeral (I to MMMCMXCIX), or null. */
function romanValue(value: string): number | null {
  if (!/^M{0,3}(?:CM|CD|D?C{0,3})(?:XC|XL|L?X{0,3})(?:IX|IV|V?I{0,3})$/.test(value)) return null;
  const digits: Record<string, number> = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
  let total = 0;
  for (let index = 0; index < value.length; index += 1) {
    const current = digits[value[index]!] ?? 0;
    const next = digits[value[index + 1] ?? ""] ?? 0;
    total += current < next ? -current : current;
  }
  return total > 0 ? total : null;
}

// ---------------------------------------------------------------------------------------------
// Text measures (each reads its slice once)
// ---------------------------------------------------------------------------------------------

/** Text without HTML comments and image links, read in one pass. */
function stripNoise(text: string): string {
  let output = "";
  let offset = 0;
  while (offset < text.length) {
    const comment = text.indexOf("<!--", offset);
    if (comment < 0) {
      output += text.slice(offset);
      break;
    }
    output += text.slice(offset, comment);
    const close = text.indexOf("-->", comment + 4);
    if (close < 0) break;
    offset = close + 3;
  }
  return output.replace(/!\[[^\]\n]{0,500}\]\([^)\n]{0,500}\)/g, "");
}

/** Whether a range holds any letter or digit outside comments and image links. */
function rangeHasText(markdown: string, start: number, end: number): boolean {
  const head = stripNoise(markdown.slice(start, Math.min(end, start + 5_000)));
  if (/[\p{Letter}\p{Number}]/u.test(head)) return true;
  return (
    end > start + 5_000 && /[\p{Letter}\p{Number}]/u.test(stripNoise(markdown.slice(start, end)))
  );
}

function letterCount(text: string): number {
  let count = 0;
  for (const character of text) if (/[\p{Letter}\p{Number}]/u.test(character)) count += 1;
  return count;
}

const SENTENCE_END = /[.!?]["'”’)\]]*(?:\s|$)/u;

/** The characters of the paragraphs (lines) that read as prose: long enough, ending sentences. */
export function proseCharacters(text: string): number {
  let total = 0;
  for (const line of stripNoise(text).split("\n")) {
    const trimmed = line.trim();
    if (trimmed.startsWith("#") || trimmed.startsWith("|")) continue;
    if (trimmed.length >= PAPER_LIMITS.proseParagraphCharacters && SENTENCE_END.test(trimmed))
      total += trimmed.length;
  }
  return total;
}

function bodyText(markdown: string, heading: PaperHeading): string {
  return stripNoise(markdown.slice(heading.headingEnd, heading.bodyEnd)).trim();
}

// ---------------------------------------------------------------------------------------------
// Which headings are sections
// ---------------------------------------------------------------------------------------------

const CAPTION_LABELS = [
  "figures?",
  "figs?",
  "figura",
  "figuras",
  "abbildung",
  "abb",
  "tables?",
  "tabela",
  "tabelas",
  "tabla",
  "tablas",
  "tableau",
  "tabella",
  "quadro",
  "quadros",
  "grafico",
  "graficos",
  "chart",
  "box",
  "scheme",
  "esquema",
  "plate",
  "prancha",
  "mapa",
  "map",
  "graph",
  "imagem",
  "image",
  "foto",
  "photo",
  "ilustracao",
  "illustration",
  "exhibit",
  "equation",
  "supplementary (?:table|figure)",
  "supplemental (?:table|figure)"
];

/** A caption: a figure or table label and its number ("Figura 1", "Tabela 2 -", "Box 1."). */
const CAPTION = new RegExp(
  `^(?:${CAPTION_LABELS.join("|")})\\.?\\s*(?:s?\\d{1,3}[a-z]?|[ivxlc]{1,5})(?:\\s*$|\\s*[:.|–—-]|\\s+\\S)`
);

const STATEMENT_LABELS = [
  "theorem",
  "lemma",
  "proposition",
  "corollary",
  "definition",
  "remark",
  "claim",
  "conjecture",
  "example",
  "proof",
  "teorema",
  "lema",
  "proposicao",
  "corolario",
  "definicao",
  "observacao",
  "demonstracao",
  "prova",
  "exemplo",
  "afirmacao",
  "satz",
  "beweis",
  "lemme",
  "theoreme",
  "preuve",
  "definicion",
  "ejemplo",
  "demostracion"
];
const STATEMENT = new RegExp(
  `^(?:${STATEMENT_LABELS.join("|")})(?:\\s+(?:\\d{1,3}(?:\\.\\d{1,3}){0,3}|[a-z]))?\\s*` +
    "(?:\\([^)]{0,80}\\))?\\s*(?:[.:](?:\\s*\\S.*)?)?$"
);

/** Whether a title is a statement label alone ("Example", "Proof"): no number, mark or remark. */
const BARE_STATEMENT = new RegExp(`^(?:${STATEMENT_LABELS.join("|")})$`);

/** Why a heading is never a section on its own terms, or null. */
function staticRejection(
  markdown: string,
  heading: PaperHeading,
  listItems: number
): string | null {
  const title = heading.title.trim();
  if (title.length > PAPER_LIMITS.maxHeadingLength) return "long";
  if (/^(?:```|~~~|[-*_]{3,}|https?:\/\/)/i.test(title)) return "markup";
  if (/^#\/(?:pictures|tables)\//.test(heading.block?.parentRef ?? "")) return "picture-text";
  const folded = foldHeadingText(joinSplitAccents(title.slice(0, 120))).trim();
  if (CAPTION.test(folded)) return "caption";
  // A statement label alone titles a section when a body of prose follows it.
  if (
    STATEMENT.test(folded) &&
    !(
      BARE_STATEMENT.test(folded) && hasProseEvidence(markdown, heading.headingEnd, heading.bodyEnd)
    )
  )
    return "statement";
  if (heading.role.role === "toc") return "contents";
  if (heading.role.role === "metadata") return "metadata";
  const numbering = heading.numbering;
  if (numbering?.style === "example") return "example";
  if (
    numbering?.style === "list-number" &&
    (listItems >= PAPER_LIMITS.listItemRun || /[.?!:;]$/.test(title))
  )
    return "list-item";
  if (heading.role.role === "unknown" && !isNumbered(heading)) {
    // A sentence fragment the converter cut into a heading, or a line that introduces a quotation.
    if (/^[\p{Ll}]/u.test(title) && /[.;]$/.test(title)) return "fragment";
    if (/:$/.test(title)) return "lead-in";
  }
  return null;
}

/**
 * Text that shows the body has begun: at least `proseEvidenceCharacters` in prose paragraphs
 * (see `proseCharacters`), so author lines, affiliations and lists of captions are not.
 */
export function hasProseEvidence(markdown: string, start: number, end: number): boolean {
  if (end - start < PAPER_LIMITS.proseEvidenceCharacters) return false;
  return (
    proseCharacters(markdown.slice(start, Math.min(end, start + 20_000))) >=
    PAPER_LIMITS.proseEvidenceCharacters
  );
}

/**
 * The label of an abstract printed as text: the lexicon's exact wording alone on its line
 * ("Resumo") or run in at the start of a paragraph ("Abstract: ...", "RESUMO. ..."), or null.
 */
export function abstractLabelOf(text: string): { label: string; runIn: boolean } | null {
  const alone = /^[*_]{0,2}([\p{L}][\p{L} ]{1,40}?)[*_]{0,2}\s*:?[*_]{0,2}$/u.exec(text);
  const runIn = alone ? null : RUN_IN_LABEL.exec(text.slice(0, 60));
  const label = (alone ?? runIn)?.[1]?.trim();
  if (!label || !paperSectionRole(label).abstract) return null;
  return { label, runIn: runIn !== null };
}

/** A keywords line ("Keywords: a; b", "Palavras-chave:", "Key-words"). */
function isKeywordsLine(text: string): boolean {
  const folded = foldHeadingText(text.slice(0, 80));
  return KEYWORDS_LINE.test(folded) && (/^[^:]{0,40}:/.test(folded) || folded.length <= 40);
}

/**
 * Where the last front matter printed as text in `[start, end)` ends (an abstract label alone or
 * run in, a keywords line), or null when there is none. Reads each line once.
 */
export function frontMatterEnd(markdown: string, start: number, end: number): number | null {
  let found: number | null = null;
  for (let offset = start; offset < end;) {
    let lineEnd = markdown.indexOf("\n", offset);
    if (lineEnd < 0 || lineEnd > end) lineEnd = end;
    const text = markdown.slice(offset, Math.min(lineEnd, offset + 200)).trim();
    if (text && !text.startsWith("#") && (isKeywordsLine(text) || abstractLabelOf(text)))
      found = lineEnd;
    offset = lineEnd + 1;
  }
  return found;
}

/**
 * Headings numbered like a list ("1) Introduction" ... "5) Limitations") are the paper's sections
 * when they run 1, 2, 3... and most of them have prose up to the next one, or all are labels:
 * they read as arabic section numbers. A run that opens inside another and ends before the other
 * goes on ("1) Collect", "2) Dry them" inside "3) Methods") is a list in that section; a numbering
 * that restarts after a run ends, and a run of short unlabelled items, stay lists.
 */
function promoteListSections(markdown: string, headings: PaperHeading[]): void {
  const items = headings.filter((heading) => heading.numbering?.style === "list-number");
  if (items.length < PAPER_LIMITS.listItemRun) return;
  interface Run {
    members: PaperHeading[];
    numbers: number[];
    inner: boolean;
    closed: boolean;
    position: number;
  }
  const runs: Run[] = [];
  const open: Run[] = [];
  // The open runs by the number each expects next, the latest opened last: a lookup pops stale
  // entries once each, so a numbering that restarts many times stays linear.
  const expecting = new Map<number, Run[]>();
  const awaitNext = (run: Run) => {
    const next = run.numbers.at(-1)! + 1;
    const waiting = expecting.get(next);
    if (waiting) waiting.push(run);
    else expecting.set(next, [run]);
  };
  for (const heading of items) {
    const value = Number(/^(\d{1,3})\)/.exec(heading.title)?.[1] ?? NaN);
    const waiting = expecting.get(value);
    while (
      waiting?.length &&
      (waiting.at(-1)!.closed || waiting.at(-1)!.numbers.at(-1)! + 1 !== value)
    )
      waiting.pop();
    const found = waiting?.at(-1);
    if (found) {
      // The runs opened since are lists inside this run's last item.
      for (const inner of open.splice(found.position + 1)) {
        inner.inner = true;
        inner.closed = true;
      }
      found.members.push(heading);
      found.numbers.push(value);
      awaitNext(found);
    } else if (value === 1) {
      const run: Run = {
        members: [heading],
        numbers: [value],
        inner: false,
        closed: false,
        position: open.length
      };
      runs.push(run);
      open.push(run);
      awaitNext(run);
    }
  }
  const outer = runs.filter((run) => !run.inner && run.members.length > 1);
  if (outer.length !== 1) return;
  const [run] = outer as [Run];
  const withProse = run.members.filter((heading, index) =>
    hasProseEvidence(
      markdown,
      heading.headingEnd,
      run.members[index + 1]?.markdownStart ?? heading.bodyEnd
    )
  ).length;
  const labels = run.members.every(
    (heading) => paperSectionRole(heading.title.replace(/^\d{1,3}\)\s*/, "")).role !== "unknown"
  );
  if (run.members.length < 3 || (!labels && withProse * 2 <= run.members.length)) return;
  for (const [index, heading] of run.members.entries())
    heading.numbering = { style: "arabic", parts: [run.numbers[index]!] };
}

/** An article-type label ("Review", "Perspective") with prose under it is a section's title. */
function reviveArticleTypeTitles(markdown: string, headings: PaperHeading[]): void {
  for (const heading of headings)
    if (heading.role.articleType && hasProseEvidence(markdown, heading.headingEnd, heading.bodyEnd))
      heading.role = { role: "unknown" };
}

/**
 * A run of structured-abstract labels ("Background", "Methods", "Results", "Conclusions", the
 * questions of an author summary) starting at `from`: moving forward through the stages of an
 * article, short, and followed by more headings. The run ends where a stage goes back (the body's
 * own "Background" or "Introduction" after the abstract's "Conclusions"), at a repeated label, or
 * at a heading that is no label. It is an abstract only on positive evidence: a label found only
 * in abstracts (Design, Setting, Interpretation...), the run ending right before an opening label,
 * or its labels printed again later (the body's own sections). A run with no abstract heading over
 * it needs the opening label after it, or two of its labels printed again.
 */
function structuredAbstractRun(
  markdown: string,
  headings: PaperHeading[],
  titles: HeadingTitleIndex,
  rejected: (string | null)[],
  from: number,
  afterAbstractHeading: boolean
): number[] {
  const run: number[] = [];
  const keys: string[] = [];
  let stage = -1;
  let total = 0;
  let abstractOnly = false;
  let sawQuestion = false;
  let next = from;
  for (; next < headings.length; next += 1) {
    const candidate = headings[next]!;
    if (rejected[next] === "metadata") continue;
    // An author summary's questions follow its labels, or its heading at once.
    const question = /\?\s*$/.test(candidate.title) && (stage >= 0 || afterAbstractHeading);
    // After the questions, only questions: the body's own labels follow them.
    if (sawQuestion && !question) break;
    const labelStage = question ? Math.max(stage, 0) : abstractLabelStage(candidate.title);
    if (labelStage === null || labelStage < stage || isNumbered(candidate)) break;
    sawQuestion ||= question;
    const key = titles.keys[next]!;
    if (keys.includes(key)) break;
    const length = bodyText(markdown, candidate).length;
    if (length > PAPER_LIMITS.abstractLabelMaxCharacters) break;
    if (total + length > PAPER_LIMITS.structuredAbstractMaxCharacters) break;
    if (question || isAbstractOnlyLabel(candidate.title)) abstractOnly = true;
    keys.push(key);
    run.push(next);
    stage = labelStage;
    total += length;
  }
  if (run.length < 2 || next >= headings.length) return [];
  const endsAtOpening = headings[next]!.role.opening === true;
  let repeats = 0;
  if (!endsAtOpening) repeats = keys.filter((key) => (titles.last.get(key) ?? -1) >= next).length;
  // Without an abstract heading over it, a run needs the body's own start after it: labels such
  // as "Participants" or "Design" also title a method's parts.
  if (!afterAbstractHeading) return endsAtOpening || repeats > 1 ? run : [];
  return abstractOnly || endsAtOpening || repeats > 0 ? run : [];
}

/** Each heading's title key, and the last heading that prints each key (read once). */
interface HeadingTitleIndex {
  keys: string[];
  last: Map<string, number>;
}

function headingTitleIndex(headings: PaperHeading[]): HeadingTitleIndex {
  const keys = headings.map((heading) => canonicalHeadingText(heading.title.slice(0, 400)));
  const last = new Map<string, number>();
  for (const [index, key] of keys.entries()) last.set(key, index);
  return { keys, last };
}

/** The labels of a structured abstract printed as headings right after an empty abstract heading. */
function abstractLabelRuns(
  markdown: string,
  headings: PaperHeading[],
  titles: HeadingTitleIndex,
  rejected: (string | null)[]
) {
  for (let index = 0; index < headings.length; index += 1) {
    const heading = headings[index]!;
    if (!heading.role.abstract || rejected[index]) continue;
    if (letterCount(bodyText(markdown, heading)) > 0) continue;
    for (const member of structuredAbstractRun(
      markdown,
      headings,
      titles,
      rejected,
      index + 1,
      true
    ))
      rejected[member] = "abstract-label";
  }
}

/**
 * Whether the two lines under a heading are a title block (the title translated, the authors):
 * short and unpunctuated. Not when they read as an epigraph (a quotation mark or a year) and prose
 * follows them: that heading opens the body.
 */
function isTitleBlockAfter(markdown: string, heading: PaperHeading): boolean {
  const lines: string[] = [];
  let offset = heading.headingEnd + 1;
  while (lines.length < PAPER_LIMITS.titleBlockLines && offset < heading.bodyEnd) {
    let end = markdown.indexOf("\n", offset);
    if (end < 0 || end > heading.bodyEnd) end = heading.bodyEnd;
    const line = markdown.slice(offset, Math.min(end, offset + 400)).trim();
    if (line && !line.startsWith("<!--")) lines.push(line);
    offset = end + 1;
  }
  const short =
    lines.length === PAPER_LIMITS.titleBlockLines &&
    lines.every(
      (line) => line.length <= PAPER_LIMITS.titleBlockLineCharacters && !/[.!?;:]$/.test(line)
    );
  if (!short) return false;
  // A quotation, or an attribution ending in its year ("John Doe, 1990"); a title's own years
  // ("(1725-1773)") are no attribution.
  const epigraph = lines.some((line) =>
    /["“”«»„]|,\s*(?:1[5-9]\d\d|20\d\d)\b[^,\d]{0,20}$/u.test(line)
  );
  return !(epigraph && hasProseEvidence(markdown, heading.headingEnd, heading.bodyEnd));
}

/** A line that ends a sentence, or a list item: text no title or author block prints. */
const SENTENCE_LINE = /[.!?]["'”’)\]]*$/u;
/** An ORCID iD or an e-mail address: the text of an author block. */
const AUTHOR_CONTACT = /\b\d{4}-\d{4}-\d{4}-\d{3}[\dX]\b|[\w.+-]{1,64}@[\w-]{1,63}\.[\w.]{2,40}/u;
const LIST_LINE = /^(?:[-*+•·▪◦‣]\s|\d{1,3}[.)]\s|\(\s*[a-z0-9]{1,3}\s*\)\s)/iu;

/**
 * Whether a block that prints an ORCID iD or an e-mail address has another sentence of running
 * text (`sentenceMinimumWords` words or more, most in lower case): a section's prose, never an
 * affiliation ("Universidade de São Paulo. Ribeirão Preto, Brasil.").
 */
function hasOtherSentence(text: string): boolean {
  for (const sentence of text.replace(/\S*:\/\/\S*/g, " ").split(/(?<=[.!?])\s+/u)) {
    if (AUTHOR_CONTACT.test(sentence)) continue;
    const words = sentence.match(/\p{Letter}[\p{Letter}'’-]*/gu) ?? [];
    const lower = words.filter((word) => /^\p{Ll}/u.test(word)).length;
    if (words.length >= PAPER_LIMITS.sentenceMinimumWords && lower * 2 > words.length) return true;
  }
  return false;
}

/**
 * Whether the text under a heading could be a title or author block: at most `titleBlockLines`
 * short lines, none ending a sentence, none a list item, at least one of them with letters (no
 * text at all is one too; an image or a formula alone is not), or text that prints an author's
 * ORCID iD or e-mail address and no other sentence. A heading over such text, before the body, is
 * a title, an author or an affiliation line; any other text makes it a section.
 */
function looksLikeTitleBlock(markdown: string, heading: PaperHeading): boolean {
  const limit =
    (PAPER_LIMITS.titleBlockLines + 1) * (PAPER_LIMITS.titleBlockLineCharacters + 1) + 2_000;
  if (heading.bodyEnd - heading.headingEnd > limit) return false;
  const raw = markdown.slice(heading.headingEnd, heading.bodyEnd);
  const text = stripNoise(raw);
  if (AUTHOR_CONTACT.test(text) && !hasOtherSentence(text)) return true;
  const lines = text
    .replace(/\$\$[\s\S]*?\$\$/g, "")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => /[\p{Letter}\p{Number}]/u.test(line));
  if (raw.trim() && !lines.some((line) => /\p{Letter}/u.test(line))) return false;
  return (
    lines.length <= PAPER_LIMITS.titleBlockLines &&
    lines.every(
      (line) =>
        line.length <= PAPER_LIMITS.titleBlockLineCharacters &&
        !SENTENCE_LINE.test(line) &&
        !LIST_LINE.test(line)
    )
  );
}

/**
 * Whether the text under a heading opens with an author line before its prose: a short line, no
 * sentence end, no list item, no quotation (an epigraph opens a section).
 */
function opensWithAuthorLine(markdown: string, heading: PaperHeading): boolean {
  const head = stripNoise(
    markdown.slice(heading.headingEnd, Math.min(heading.bodyEnd, heading.headingEnd + 2_000))
  );
  const line = head
    .split("\n")
    .map((text) => text.trim())
    .find((text) => /[\p{Letter}\p{Number}]/u.test(text));
  return (
    line !== undefined &&
    line.length <= PAPER_LIMITS.titleBlockLineCharacters &&
    !SENTENCE_LINE.test(line) &&
    !LIST_LINE.test(line) &&
    !/["“”«»„]/u.test(line)
  );
}

interface Acceptance {
  rejected: (string | null)[];
  /** See `PaperMarkdownAnalysis.coverFrom`. */
  coverFrom?: number;
}

/** Rejections that are no evidence of where the body starts: the heading's gap is not body prose. */
const NOT_BODY = new Set([
  "title",
  "abstract-title",
  "title-block",
  "metadata",
  "contents",
  "markup",
  "abstract-label",
  "repeated",
  "repeated-notes"
]);

function acceptPaperHeadings(markdown: string, headings: PaperHeading[]): Acceptance {
  // Counted before the promotion: a list inside a promoted section stays a list.
  const listItems = headings.filter((heading) => heading.numbering?.style === "list-number").length;
  promoteListSections(markdown, headings);
  reviveArticleTypeTitles(markdown, headings);
  const rejected = headings.map((heading) => staticRejection(markdown, heading, listItems));
  const staticRejected = [...rejected];
  const titleIndex = headingTitleIndex(headings);
  abstractLabelRuns(markdown, headings, titleIndex, rejected);

  // The document's first heading, when it is no label and no number, is the article's title.
  const first = headings.find((heading) => staticRejected[heading.index] === null);
  const titleHeading =
    first && !rejected[first.index] && first.role.role === "unknown" && !isNumbered(first)
      ? first
      : undefined;
  rejectRepeatedTitles(headings, rejected, titleHeading);
  if (titleHeading && !rejected[titleHeading.index]) rejected[titleHeading.index] = "title";

  const open = (heading: PaperHeading) => !rejected[heading.index];
  const unknownUnnumbered = (heading: PaperHeading) =>
    heading.role.role === "unknown" && !isNumbered(heading);
  const ownProse = (heading: PaperHeading) =>
    hasProseEvidence(markdown, heading.headingEnd, heading.bodyEnd);
  // An empty unknown heading followed by a body label holds a study ("Experiment 1", "Method").
  const studyContainer = (heading: PaperHeading) => {
    if (letterCount(bodyText(markdown, heading)) > 0) return false;
    let next = heading.index + 1;
    while (next < headings.length && staticRejected[next]) next += 1;
    const role = headings[next]?.role;
    return role?.role === "core" && role.opening !== true;
  };
  // After front matter, only a heading over a title or author block is dropped before the body.
  const titleLike = (heading: PaperHeading) =>
    looksLikeTitleBlock(markdown, heading) && !studyContainer(heading);

  // A heading with no prose right before an abstract heads it: the title translated.
  for (const heading of headings) {
    if (!open(heading) || !unknownUnnumbered(heading) || ownProse(heading)) continue;
    let next = heading.index + 1;
    while (next < headings.length && staticRejected[next]) next += 1;
    if (headings[next]?.role.abstract) rejected[heading.index] = "abstract-title";
  }

  // A heading right after the abstracts and keywords, followed by two short unpunctuated lines
  // (the title translated, the authors), is the article's title printed after its abstracts.
  let sawFrontMatter = false;
  for (const heading of headings) {
    if (heading.role.abstract || heading.role.keywords) {
      sawFrontMatter = true;
      continue;
    }
    if (!open(heading)) continue;
    if (heading.role.role === "frontmatter") continue;
    if (sawFrontMatter && unknownUnnumbered(heading) && isTitleBlockAfter(markdown, heading))
      rejected[heading.index] = "title-block";
    break;
  }

  // Where front matter shows (an abstract or keywords heading, or the same printed as text in a
  // heading's body) and where body prose shows after the last front matter.
  const markers = headings.map((heading) =>
    frontMatterEnd(markdown, heading.headingEnd, heading.bodyEnd)
  );
  const leadMarker = frontMatterEnd(markdown, 0, headings[0]?.markdownStart ?? markdown.length);
  const frontBefore = new Array<boolean>(headings.length + 1).fill(false);
  frontBefore[0] = leadMarker !== null;
  for (const heading of headings)
    frontBefore[heading.index + 1] =
      frontBefore[heading.index]! ||
      heading.role.keywords === true ||
      (heading.role.abstract === true && open(heading)) ||
      markers[heading.index] !== null;
  const bodyProseBefore = () => {
    const seen = new Array<boolean>(headings.length + 1).fill(false);
    seen[0] =
      leadMarker !== null &&
      hasProseEvidence(markdown, leadMarker, headings[0]?.markdownStart ?? markdown.length);
    for (const heading of headings) {
      const reason = rejected[heading.index];
      const marker = markers[heading.index];
      const front =
        heading.role.keywords === true || (heading.role.abstract === true && open(heading));
      const carrier =
        (heading.role.role === "unknown" || heading.role.role === "core") &&
        (!reason || !NOT_BODY.has(reason));
      // Front matter starts the count again: the body begins after it.
      seen[heading.index + 1] = front
        ? false
        : marker !== null && marker !== undefined
          ? hasProseEvidence(markdown, marker, heading.bodyEnd)
          : seen[heading.index]! || (carrier && ownProse(heading));
    }
    return seen;
  };
  // Before anything shows the body has begun, a run of stage labels is an abstract printed
  // without its heading when the run carries the evidence of one.
  let proseBefore = bodyProseBefore();
  const runStart = headings.find(
    (heading) =>
      open(heading) &&
      !frontBefore[heading.index] &&
      !proseBefore[heading.index] &&
      abstractLabelStage(heading.title) !== null
  );
  let coverFrom: number | undefined;
  if (runStart) {
    const run = structuredAbstractRun(
      markdown,
      headings,
      titleIndex,
      rejected,
      runStart.index,
      false
    );
    for (const member of run) rejected[member] = "abstract-label";
    if (run.length > 0) {
      proseBefore = bodyProseBefore();
      coverFrom = headings[run[0]!]!.headingEnd;
    }
  }

  // The opening label is the body's start only when no body prose comes between the last front
  // matter and it.
  const opening = headings.find(
    (heading) => open(heading) && heading.role.opening && !proseBefore[heading.index]
  );
  if (opening) {
    // Before the Introduction come title, author and affiliation lines; after an abstract, only
    // an unknown heading can be one (a label there is a section, and has prose or the
    // Introduction would not be the opening). Prose before them is the title page's, or front
    // matter a later abstract or keywords heading closes: never the body.
    for (const heading of headings) {
      if (heading.index >= opening.index) break;
      if (!open(heading) || isNumbered(heading)) continue;
      const titleLine = frontBefore[heading.index]
        ? heading.role.role === "unknown" && titleLike(heading)
        : heading.role.role === "unknown" || heading.role.role === "core";
      if (titleLine) rejected[heading.index] = "before-introduction";
    }
  } else {
    // Before any front matter, a heading over an author line and prose is the title printed
    // again, and the heading right after a title printed with no text under it is the title
    // block's next line (an author, an institution).
    let afterTitle =
      titleHeading && letterCount(bodyText(markdown, titleHeading)) === 0
        ? titleHeading.index + 1
        : -1;
    while (afterTitle > 0 && afterTitle < headings.length && rejected[afterTitle]) afterTitle += 1;
    const dropped = rejectBeforeThematicBody(
      headings,
      rejected,
      proseBefore,
      (heading) =>
        titleLike(heading) ||
        (!frontBefore[heading.index] &&
          (heading.index === afterTitle || opensWithAuthorLine(markdown, heading)))
    );
    // Prose under a dropped heading (an opening under a title printed again) is covered.
    const withProse = dropped.find(ownProse);
    if (withProse && (coverFrom === undefined || withProse.headingEnd < coverFrom))
      coverFrom = withProse.headingEnd;
  }

  const references = headings.find((heading) => open(heading) && heading.role.references);
  if (references) {
    // After the references come back matter and appendices: lettered ones in sequence (A, B...).
    // A references heading with no text, followed at once by unknown headings, holds its
    // sub-lists ("Legislation", "Case law").
    let subLists = letterCount(bodyText(markdown, references)) === 0;
    let lastLetter: string | null = null;
    for (const heading of headings) {
      if (heading.index <= references.index || !open(heading)) continue;
      subLists &&= heading.role.role === "unknown" && heading.numbering === null;
      if (subLists || heading.role.role !== "unknown") continue;
      const numbering = heading.numbering;
      const letter =
        numbering?.style === "letter" ? numbering : numbering?.style === "roman" ? numbering : null;
      const name = letter && "letter" in letter ? letter.letter : null;
      const parts = numbering?.style === "letter" ? numbering.parts : [];
      const inSequence =
        name !== null &&
        (parts.length > 0
          ? name === lastLetter
          : lastLetter === null
            ? name === "A"
            : name.charCodeAt(0) === lastLetter.charCodeAt(0) + 1);
      if (inSequence && parts.length === 0) lastLetter = name;
      if (
        !inSequence &&
        !(numbering?.style === "arabic" || (numbering?.style === "roman" && !name))
      )
        rejected[heading.index] = "after-references";
    }
  }
  return {
    rejected,
    ...(coverFrom !== undefined ? { coverFrom } : {})
  };
}

/**
 * Running heads repeat an unknown title on every page; a notes label repeated after each section
 * is the section's own notes, not the paper's back matter. Titles are compared as printed, number
 * included: "2 Case study" and "3 Case study" are two sections. A number is set aside only for the
 * running-head shapes: the article's title with a page number, or one title whose numbers jump
 * further than a section's do ("4 Title", "48 Title").
 */
function rejectRepeatedTitles(
  headings: PaperHeading[],
  rejected: (string | null)[],
  titleHeading: PaperHeading | undefined
): void {
  const fullKey = (heading: PaperHeading) => canonicalHeadingText(heading.title.slice(0, 400));
  const counts = new Map<string, number>();
  for (const heading of headings) {
    const key = fullKey(heading);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const pageNumbered = (heading: PaperHeading) =>
    heading.role.role === "unknown" &&
    heading.numbering?.style === "arabic" &&
    heading.numbering.parts.length === 1;
  const strippedNumbers = new Map<string, number[]>();
  for (const heading of headings) {
    if (!pageNumbered(heading) || heading.numbering?.style !== "arabic") continue;
    const key = paperLabelText(heading.title.slice(0, 400));
    const numbers = strippedNumbers.get(key) ?? [];
    numbers.push(heading.numbering.parts[0]!);
    strippedNumbers.set(key, numbers);
  }
  const titleKey = titleHeading ? paperLabelText(titleHeading.title.slice(0, 400)) : null;
  const runningHead = (heading: PaperHeading) => {
    if (!pageNumbered(heading)) return false;
    const key = paperLabelText(heading.title.slice(0, 400));
    if (key === "") return false;
    if (key === titleKey) return true;
    const numbers = strippedNumbers.get(key) ?? [];
    return numbers.some(
      (value, index) =>
        index > 0 && Math.abs(value - numbers[index - 1]!) > PAPER_LIMITS.maxNumberingStep
    );
  };
  for (const heading of headings) {
    if (rejected[heading.index]) continue;
    const key = fullKey(heading);
    const repeated = key !== "" && (counts.get(key) ?? 0) > 1;
    if (runningHead(heading)) rejected[heading.index] = "repeated";
    else if (heading.role.role === "unknown" && repeated && !isNumbered(heading))
      rejected[heading.index] = "repeated";
    else if (heading.role.notes && repeated) rejected[heading.index] = "repeated-notes";
  }
}

/** A section number (arabic, roman); letters, list markers and bullets are not, on their own. */
function isNumbered(heading: PaperHeading): boolean {
  const style = heading.numbering?.style;
  return style === "arabic" || style === "roman" || style === "bare-roman";
}

/**
 * A thematic article may print no Introduction: unknown headings over a title or author block
 * (see `looksLikeTitleBlock`) before its first numbered or lexical section count only from the
 * first one that body prose precedes, or, without such a section, from the second page or the
 * second unique heading. A heading with any other text under it is a section in its own right.
 */
function rejectBeforeThematicBody(
  headings: PaperHeading[],
  rejected: (string | null)[],
  proseBefore: boolean[],
  titleLike: (heading: PaperHeading) => boolean
): PaperHeading[] {
  const open = (heading: PaperHeading) => !rejected[heading.index];
  const structural = headings.find(
    (heading) =>
      open(heading) &&
      (heading.numbering?.style === "arabic" ||
        heading.numbering?.style === "roman" ||
        heading.numbering?.style === "bare-roman" ||
        ["core", "appendix"].includes(heading.role.role))
  );
  const unknownOpen = headings.filter(
    (heading) => open(heading) && heading.role.role === "unknown" && !isNumbered(heading)
  );
  const candidates = unknownOpen.filter(titleLike);
  const proseStart = unknownOpen.find((heading) => proseBefore[heading.index])?.markdownStart;
  const fallbackPage =
    structural === undefined
      ? unknownOpen
          .map((heading) => heading.block?.page)
          .find((page): page is number => page !== undefined && page > 1)
      : undefined;
  const fallbackOffset =
    structural === undefined && fallbackPage === undefined
      ? (unknownOpen.length > 1 ? unknownOpen[1] : unknownOpen[0])?.markdownStart
      : undefined;
  const dropped: PaperHeading[] = [];
  for (const heading of candidates) {
    if (structural && heading.index > structural.index) continue;
    let keep: boolean;
    if (proseStart !== undefined && (!structural || proseStart < structural.markdownStart)) {
      keep = heading.markdownStart >= proseStart;
    } else if (structural) {
      keep =
        heading.index === structural.index - 1 &&
        isNumbered(structural) &&
        structural.markdownStart - heading.headingEnd <= PAPER_LIMITS.proseEvidenceCharacters &&
        (heading.block?.page === undefined ||
          structural.block?.page === undefined ||
          heading.block.page === structural.block.page);
    } else if (fallbackPage !== undefined) {
      keep = heading.block?.page !== undefined && heading.block.page >= fallbackPage;
    } else {
      keep = fallbackOffset !== undefined && heading.markdownStart >= fallbackOffset;
    }
    if (!keep) {
      rejected[heading.index] = "before-body";
      dropped.push(heading);
    }
  }
  return dropped;
}

// ---------------------------------------------------------------------------------------------
// Levels
// ---------------------------------------------------------------------------------------------

interface LevelContext {
  top: PaperHeading | undefined;
  topLevel: number;
  lastRoman: number;
  romanTop: boolean;
  afterReferences: boolean;
  inAppendix: boolean;
  topNumbers: Set<number>;
  childNumbers: Set<number>;
  childBase: boolean;
  topArabicSeen: boolean;
  nestedUnder: PaperHeading | undefined;
  lastAppendixLetter: string | null;
}

type LevelSource =
  | "numbering"
  | "lexicon"
  | "empty-parent"
  | "parent-pattern"
  | "markdown-depth"
  | "typography"
  | "indentation"
  | "list-marker"
  | "default";

function headingHeight(heading: PaperHeading): number | undefined {
  const box = heading.block?.boundingBox;
  if (!box) return undefined;
  const height = Math.abs(box.top - box.bottom);
  return height > 0 ? height : undefined;
}

/**
 * The height of top-level headings when the lexical ones agree (their median, if most lie within
 * 10% of it); null when type size gives no evidence.
 */
function topHeadingHeight(headings: PaperHeading[]): number | null {
  const heights = headings
    .filter(
      (heading) =>
        (heading.role.role === "core" || heading.role.role === "backmatter") &&
        (!isNumbered(heading) ||
          (heading.numbering?.style === "arabic" && heading.numbering.parts.length === 1))
    )
    .map(headingHeight)
    .filter((height): height is number => height !== undefined)
    .toSorted((left, right) => left - right);
  if (heights.length < 2) return null;
  const median = heights[Math.floor(heights.length / 2)]!;
  const close = heights.filter(
    (height) => Math.abs(height - median) <= median * PAPER_LIMITS.headingHeightTolerance
  ).length;
  return close / heights.length >= PAPER_LIMITS.headingHeightAgreement ? median : null;
}

function assignLevels(
  markdown: string,
  accepted: PaperHeading[]
): Array<{
  heading: PaperHeading;
  level: number;
  source: LevelSource;
  kind?: DocumentDivisionKind;
}> {
  const topHeight = topHeadingHeight(accepted);
  const smaller = (heading: PaperHeading) => {
    const height = headingHeight(heading);
    return (
      topHeight !== null &&
      height !== undefined &&
      height < topHeight * PAPER_LIMITS.smallerHeadingRatio
    );
  };
  const sameSizeAsTop = (heading: PaperHeading) => {
    const height = headingHeight(heading);
    return (
      topHeight !== null &&
      height !== undefined &&
      Math.abs(height - topHeight) <= topHeight * PAPER_LIMITS.headingHeightTolerance
    );
  };
  // Type size tells levels apart only when some plain unknown heading is set smaller than the top.
  const sizeShowsLevels = accepted.some(
    (heading) => heading.role.role === "unknown" && heading.numbering === null && smaller(heading)
  );
  const isEmpty = (heading: PaperHeading) =>
    bodyText(markdown, heading).length <= PAPER_LIMITS.emptyBodyCharacters;
  // A parent's own text shorter than prose evidence is a lead into its subsections.
  const shortLead = (heading: PaperHeading) =>
    bodyText(markdown, heading).length < PAPER_LIMITS.proseEvidenceCharacters;
  const acceptedIndex = new Map(accepted.map((heading, index) => [heading.index, index]));
  const nextAccepted = (heading: PaperHeading) =>
    accepted[(acceptedIndex.get(heading.index) ?? -2) + 1];
  const parentCore = (heading: PaperHeading) =>
    heading.role.role === "core" && !isNumbered(heading) && heading.role.opening !== true;
  // Inside an empty section: unknown headings, or labels of its own stage ("Parte experimental"
  // holding "Materiais e métodos").
  const subsectionOf = (parent: PaperHeading, heading: PaperHeading) =>
    !isNumbered(heading) &&
    (heading.role.role === "unknown" ||
      (heading.role.role === "core" &&
        heading.role.opening !== true &&
        heading.role.stage === parent.role.stage));
  // ...or a numbering that starts at 1 in a paper whose sections are not numbered before it.
  const firstArabic = accepted.find((heading) => heading.numbering?.style === "arabic");
  const startsNumbering = (heading: PaperHeading, next: PaperHeading) =>
    parentCore(heading) &&
    next === firstArabic &&
    next.numbering?.style === "arabic" &&
    next.numbering.parts.length === 1 &&
    next.numbering.parts[0] === 1;
  const followedBySubsection = (heading: PaperHeading) => {
    const next = nextAccepted(heading);
    return next !== undefined && (subsectionOf(heading, next) || startsNumbering(heading, next));
  };
  const nestingStages = new Set(["methods", "results", "discussion"]);
  const stageOrder = (heading: PaperHeading | undefined) =>
    heading?.role.role === "core" && heading.role.stage !== undefined
      ? paperStageOrder(heading.role.stage)
      : undefined;
  // Where the run of headings a core heading could hold ends: the first later heading that is
  // neither unknown nor an unnumbered label of its own stage. One pass from the end, so linear.
  const runEnd: number[] = Array.from({ length: accepted.length + 1 }, () => accepted.length);
  const nextKnown = [...runEnd];
  for (let position = accepted.length - 1; position >= 0; position -= 1) {
    const heading = accepted[position]!;
    nextKnown[position] = heading.role.role === "unknown" ? nextKnown[position + 1]! : position;
    const end = nextKnown[position + 1]!;
    const closer = accepted[end];
    runEnd[position] =
      closer &&
      heading.role.role === "core" &&
      closer.role.role === "core" &&
      subsectionOf(heading, closer)
        ? runEnd[end]!
        : end;
  }
  // The run is closed by a label of a later stage (Methods ... Results), or by an empty heading
  // over a label that goes back a stage (a new study): the paper is laid out in stages. A run
  // that reaches the references, an appendix or the end stays at the top.
  const closedByLaterStage = (heading: PaperHeading) => {
    const position = acceptedIndex.get(heading.index);
    const order = stageOrder(heading);
    if (position === undefined || order === undefined) return false;
    const end = runEnd[position]!;
    const closer = accepted[end];
    const closerOrder = stageOrder(closer);
    if (closerOrder === undefined || closer!.role.opening === true) return false;
    if (closerOrder > order) return true;
    const container = accepted[end - 1]!;
    return end - 1 > position && container.role.role === "unknown" && isEmpty(container);
  };
  // An opening printed empty holds the headings after it only in a paper laid out in stages: the
  // run must end at a methods, results or discussion label. Closed by the conclusion, the run is
  // the body of a thematic paper, whose sections stay at the top.
  const closedByBodyStage = (heading: PaperHeading) => {
    const position = acceptedIndex.get(heading.index);
    const order = stageOrder(heading);
    if (position === undefined || order === undefined) return false;
    const closer = accepted[runEnd[position]!];
    const closerOrder = stageOrder(closer);
    return (
      closerOrder !== undefined &&
      closerOrder > order &&
      closer!.role.opening !== true &&
      nestingStages.has(closer!.role.stage ?? "")
    );
  };
  // A body section printed empty, followed at once by unknown headings, holds them (PLOS, BMC,
  // SciELO); an empty opening or conclusion only when a body stage closes them.
  const emptyParents = new Set(
    accepted
      .filter(
        (heading) =>
          (heading.role.role === "core" || heading.role.references === true) &&
          !isNumbered(heading) &&
          isEmpty(heading) &&
          followedBySubsection(heading) &&
          (heading.role.references === true ||
            nestingStages.has(heading.role.stage ?? "") ||
            closedByBodyStage(heading))
      )
      .map((heading) => heading.index)
  );
  // A methods, results or discussion section with a short lead holds the unnumbered unknown
  // headings that follow it at once only when a later stage closes them.
  const leadHolds = (heading: PaperHeading) =>
    parentCore(heading) &&
    nestingStages.has(heading.role.stage ?? "") &&
    shortLead(heading) &&
    closedByLaterStage(heading);
  const leadParents = new Set(
    accepted
      .filter((heading) => {
        const next = nextAccepted(heading);
        return (
          !isEmpty(heading) &&
          next !== undefined &&
          subsectionOf(heading, next) &&
          leadHolds(heading)
        );
      })
      .map((heading) => heading.index)
  );
  const holds = (heading: PaperHeading) =>
    emptyParents.has(heading.index) || leadParents.has(heading.index);
  // Once a paper shows that pattern, its other methods, results and discussion sections hold the
  // unknown headings that follow them too.
  const pattern = accepted.some((heading) => holds(heading) && parentCore(heading));
  const bareRomans = new Set(
    accepted
      .map((heading) => (heading.numbering?.style === "bare-roman" ? heading.numbering.value : 0))
      .filter(Boolean)
  );

  const context: LevelContext = {
    top: undefined,
    topLevel: 0,
    lastRoman: 0,
    romanTop: false,
    afterReferences: false,
    inAppendix: false,
    topNumbers: new Set(),
    childNumbers: new Set(),
    childBase: false,
    topArabicSeen: false,
    nestedUnder: undefined,
    lastAppendixLetter: null
  };
  const result: Array<{
    heading: PaperHeading;
    level: number;
    source: LevelSource;
    kind?: DocumentDivisionKind;
  }> = [];
  const setTop = (heading: PaperHeading) => {
    context.top = heading;
    context.childNumbers = new Set();
    context.childBase =
      heading.role.role === "appendix" ||
      (parentCore(heading) &&
        !context.topArabicSeen &&
        (emptyParents.has(heading.index) ||
          (pattern && nestingStages.has(heading.role.stage ?? ""))));
    // The pattern nests only under a section whose own text is at most a short lead: one with
    // prose ends at the next heading ("Experiment 2", "General Discussion" stay at the top).
    context.nestedUnder =
      holds(heading) ||
      (pattern &&
        parentCore(heading) &&
        nestingStages.has(heading.role.stage ?? "") &&
        (isEmpty(heading) || leadHolds(heading)))
        ? heading
        : undefined;
    if (heading.role.role === "appendix") context.inAppendix = true;
    if (heading.role.references) context.afterReferences = true;
  };

  // Lettered appendices run A, B, C... after the references or an appendix heading; "A.1" belongs
  // to the last one. A letter out of sequence is a caption or a table's own label.
  const appendixLetter = (letter: string, parts: number[]) => {
    if (!context.afterReferences && !context.inAppendix) return false;
    const last = context.lastAppendixLetter;
    if (parts.length > 0) return letter === last;
    const next = last === null ? letter === "A" : letter.charCodeAt(0) === last.charCodeAt(0) + 1;
    if (next) context.lastAppendixLetter = letter;
    return next;
  };

  let lastNonBullet = -1;
  let lastNonLetter = -1;
  for (const heading of accepted) {
    const previous = result.at(-1);
    const numbering = heading.numbering;
    let level: number | null = null;
    let source: LevelSource = "default";
    let kind: DocumentDivisionKind | undefined;

    if (numbering?.style === "arabic") {
      const [first = 0] = numbering.parts;
      const depth = numbering.parts.length - 1;
      const childStart =
        context.childBase &&
        (depth === 0
          ? first === 1 || context.childNumbers.has(first - 1)
          : context.childNumbers.has(first));
      const topTrusted =
        depth === 0
          ? first <= 1 ||
            Array.from(
              { length: PAPER_LIMITS.maxNumberingStep },
              (_, step) => first - 1 - step
            ).some((previous) => context.topNumbers.has(previous))
          : context.topNumbers.has(first);
      if (childStart) {
        if (depth === 0) context.childNumbers.add(first);
        level = 1 + depth;
        source = "numbering";
      } else if (topTrusted) {
        if (depth === 0) {
          context.topNumbers.add(first);
          context.topArabicSeen = true;
        }
        level = depth;
        source = "numbering";
      }
    } else if (numbering?.style === "roman") {
      const isRoman =
        numbering.letter === null ||
        numbering.value === context.lastRoman + 1 ||
        (numbering.value === 1 && context.lastRoman === 0);
      if (isRoman && numbering.value <= PAPER_LIMITS.maxRomanSection) {
        context.lastRoman = numbering.value;
        level = 0;
        source = "numbering";
      } else if (numbering.letter && context.romanTop && !context.afterReferences) {
        level = 1;
        source = "numbering";
      } else if (numbering.letter && appendixLetter(numbering.letter, [])) {
        level = 0;
        source = "numbering";
        kind = "appendix";
      }
    } else if (numbering?.style === "bare-roman") {
      const value = numbering.value;
      if (value === 1 ? bareRomans.has(2) : bareRomans.has(value - 1)) {
        level = 0;
        source = "numbering";
      }
    } else if (numbering?.style === "letter") {
      if (context.romanTop && !context.afterReferences) {
        level = 1 + numbering.parts.length;
        source = "numbering";
      } else if (appendixLetter(numbering.letter, numbering.parts)) {
        level = numbering.parts.length;
        source = "numbering";
        if (numbering.parts.length === 0) kind = "appendix";
      }
    } else if (numbering?.style === "lower-letter" || numbering?.style === "bullet") {
      const parentLevel = numbering.style === "bullet" ? lastNonBullet : lastNonLetter;
      level = Math.min(5, parentLevel + 1);
      source = "list-marker";
    }

    if (level === null) {
      const holder = context.nestedUnder;
      if (
        holder &&
        heading.role.role === "core" &&
        holds(holder) &&
        subsectionOf(holder, heading)
      ) {
        level = 1;
        source = "empty-parent";
      } else if (heading.role.role !== "unknown") {
        level = 0;
        source = "lexicon";
      } else {
        const top = context.top;
        const delta = top ? heading.markdownLevel - top.markdownLevel : 0;
        const left = heading.block?.boundingBox?.left;
        const parentLeft = top?.block?.boundingBox?.left;
        const indentation = left !== undefined && parentLeft !== undefined ? left - parentLeft : 0;
        // An empty heading followed by a body label that goes back a stage ("Experiment 2" then
        // "Method" after the first study's Results) holds a new study: the nesting ends there.
        const next = nextAccepted(heading);
        const topStage = context.top?.role.stage;
        const container =
          isEmpty(heading) &&
          next?.role.role === "core" &&
          next.role.opening !== true &&
          next.role.stage !== undefined &&
          topStage !== undefined &&
          paperStageOrder(next.role.stage) <= paperStageOrder(topStage);
        if (container) {
          level = 0;
        } else if (context.nestedUnder && !(sizeShowsLevels && sameSizeAsTop(heading))) {
          level = 1;
          source = holds(context.nestedUnder) ? "empty-parent" : "parent-pattern";
        } else if (top && delta > 0) {
          level = Math.min(5, delta);
          source = "markdown-depth";
        } else if (top && smaller(heading) && !smaller(top)) {
          level = 1;
          source = "typography";
        } else if (
          top?.role.role === "core" &&
          !isNumbered(top) &&
          indentation >= PAPER_LIMITS.indentationMin &&
          indentation <= PAPER_LIMITS.indentationMax
        ) {
          level = 1;
          source = "indentation";
        } else {
          level = 0;
        }
      }
    }
    if (level === 0) {
      context.romanTop = numbering?.style === "roman" && kind === undefined;
      setTop(heading);
    } else if (previous === undefined) {
      level = 0;
      setTop(heading);
    }
    result.push({ heading, level, source, ...(kind ? { kind } : {}) });
    if (numbering?.style !== "bullet") lastNonBullet = level;
    if (numbering?.style !== "lower-letter") lastNonLetter = level;
  }
  return result;
}

// ---------------------------------------------------------------------------------------------
// Nodes
// ---------------------------------------------------------------------------------------------

export function analyzePaperMarkdown(
  markdown: string,
  blocks: ConversionBlock[],
  selectorFormat: "pdf" | "markdown" = "pdf"
): PaperMarkdownAnalysis {
  const headings = parsePaperHeadings(markdown, blocks);
  const { rejected, coverFrom } = acceptPaperHeadings(markdown, headings);
  const accepted = headings.filter((heading) => !rejected[heading.index]);
  const firstCore = accepted.find((heading) => heading.role.role === "core");
  const levels = assignLevels(markdown, accepted);
  const nodes = levels.map(({ heading, level, source, kind }): PaperNode => {
    // "Summary" before the body is an abstract; after it, the paper's conclusion.
    const role: PaperRole =
      heading.role.summary && firstCore && heading.markdownStart > firstCore.markdownStart
        ? { role: "core", stage: "conclusion" }
        : heading.role;
    return headingNode(heading, level, source, role, selectorFormat, kind);
  });
  return {
    headings,
    nodes,
    rejectedCount: headings.length - nodes.length,
    language: paperLanguage(headings.map((heading) => heading.role)),
    ...(coverFrom !== undefined ? { coverFrom } : {})
  };
}

function headingNode(
  heading: PaperHeading,
  level: number,
  source: LevelSource,
  role: PaperRole,
  selectorFormat: "pdf" | "markdown",
  kind?: DocumentDivisionKind
): PaperNode {
  const numberingDepth =
    heading.numbering?.style === "arabic" ? heading.numbering.parts.length : undefined;
  return {
    id: stableUuid(
      `paper-markdown:${heading.markdownStart}:${canonicalHeadingText(heading.rawTitle)}`
    ),
    title: heading.title,
    start: heading.markdownStart,
    headingEnd: heading.headingEnd,
    level,
    role,
    ...(kind ? { kind } : {}),
    ...(heading.block?.page !== undefined ? { page: heading.block.page } : {}),
    ...(heading.block ? { block: heading.block } : {}),
    headingIndex: heading.index,
    confidence: paperHeadingConfidence(heading, source),
    evidence: paperHeadingEvidence(heading, source),
    metadata: {
      paperHeadingRole: role.role,
      markdownHeadingLevel: heading.markdownLevel,
      levelFrom: source,
      ...(numberingDepth !== undefined ? { numberingDepth } : {})
    },
    startSelector:
      selectorFormat === "pdf"
        ? {
            format: "pdf",
            markdownOffset: heading.markdownStart,
            ...(heading.block ? { blockId: heading.block.id } : {})
          }
        : { format: "markdown", offset: heading.markdownStart }
  };
}

function paperHeadingConfidence(heading: PaperHeading, source: LevelSource): number {
  const structured = heading.block !== undefined;
  const base =
    heading.numbering !== null && source === "numbering"
      ? structured
        ? 0.92
        : 0.84
      : heading.role.role !== "unknown"
        ? structured
          ? 0.9
          : 0.82
        : structured
          ? 0.76
          : 0.62;
  // A level read from layout or a parent's pattern, not from the heading itself, is a proposal.
  return ["parent-pattern", "typography", "indentation", "list-marker"].includes(source)
    ? Math.min(base, PAPER_LIMITS.inferredLevelConfidence)
    : base;
}

function paperHeadingEvidence(
  heading: PaperHeading,
  source: LevelSource
): DocumentDivisionCandidate["evidence"] {
  return [
    {
      kind: "heading",
      source: "canonical-markdown",
      score: 0.72,
      metadata: { offset: heading.markdownStart, level: heading.markdownLevel }
    },
    ...(heading.block
      ? [
          {
            kind: "heading-agreement",
            source: "docling-heading",
            score: 0.86,
            metadata: {
              blockId: heading.block.id,
              ...(heading.block.page ? { page: heading.block.page } : {}),
              ...(heading.block.boundingBox ? { boundingBox: heading.block.boundingBox } : {})
            }
          }
        ]
      : []),
    ...(heading.numbering?.style === "arabic" && source === "numbering"
      ? [
          {
            kind: "section-numbering",
            source: "paper-numbering",
            score: 0.9,
            metadata: { depth: heading.numbering.parts.length }
          }
        ]
      : []),
    ...(["frontmatter", "core", "backmatter", "appendix"].includes(heading.role.role)
      ? [
          {
            kind: "lexical-heading",
            source: "multilingual-paper-lexicon",
            score: 0.82,
            metadata: { role: heading.role.role }
          }
        ]
      : []),
    ...(!["numbering", "lexicon", "default"].includes(source)
      ? [{ kind: "inferred-level", source: `paper-${source}`, score: 0.7, metadata: {} }]
      : [])
  ];
}

// ---------------------------------------------------------------------------------------------
// Divisions: untitled opening, ranges and units
// ---------------------------------------------------------------------------------------------

export interface PaperFinalizeOptions {
  markdown: string;
  selectorFormat: "pdf" | "markdown";
  policy: PaperUnitPolicy;
  pageCount?: number;
  pageLabels?: string[];
  /** The language derived titles are written in (English when absent). */
  language?: PaperLanguage;
  /** See `PaperMarkdownAnalysis.coverFrom`. */
  coverFrom?: number;
}

function paperKind(node: PaperNode, level: number): DocumentDivisionKind {
  if (node.kind) return node.kind;
  switch (node.role.role) {
    case "appendix":
      return "appendix";
    case "frontmatter":
    case "toc":
      return "frontmatter";
    case "backmatter":
      return "backmatter";
    default:
      return level === 0 ? "section" : "subsection";
  }
}

const KEYWORDS_LINE =
  /^(?:#{1,6}\s+)?[*_]*\s*(?:key[\s-]?words?|palavras[\s-]chaves?|descritores|descriptors|palabras clave|mots[\s-]cles|parole chiave|index terms|jel(?: classification| codes)?)\b/;
const ABSTRACT_LINE = /^[*_]*\s*(?:abstract|resumo|resumen|resume|summary)\s*[*_]*\s*[:.–—-]/;
/** A label run in at the start of a paragraph: "Resumo: ...", "**Abstract.** ...". */
const RUN_IN_LABEL = /^[*_]{0,2}([\p{L}][\p{L} ]{1,40}?)[*_]{0,2}\s*[:.][*_]{0,2}\s+(?=\S)/u;

interface Paragraph {
  start: number;
  end: number;
  text: string;
}

function paragraphsOf(markdown: string, start: number, end: number): Paragraph[] {
  const paragraphs: Paragraph[] = [];
  for (let offset = start; offset < end;) {
    let lineEnd = markdown.indexOf("\n", offset);
    if (lineEnd < 0 || lineEnd > end) lineEnd = end;
    const text = markdown.slice(offset, lineEnd).trim();
    if (text) paragraphs.push({ start: offset, end: lineEnd, text });
    offset = lineEnd + 1;
  }
  return paragraphs;
}

function isProseParagraph(paragraph: Paragraph): boolean {
  return (
    paragraph.text.length >= PAPER_LIMITS.proseParagraphCharacters &&
    !paragraph.text.startsWith("#") &&
    SENTENCE_END.test(stripNoise(paragraph.text))
  );
}

type LeadAfter = "nothing" | "abstract-heading" | "run-in-abstract";

/**
 * The keywords line that closes the front matter: the first one after the first prose paragraph
 * (the abstract), then each next one that only an abstract's length of prose separates from it
 * (a translated abstract and its keywords). Without one after the abstract, the last one before
 * it. A body sentence that starts with the word is no keywords line (see `isKeywordsLine`).
 */
function keywordsLineIndex(paragraphs: Paragraph[]): number {
  const firstProse = paragraphs.findIndex(isProseParagraph);
  let found = -1;
  let between = 0;
  for (let index = Math.max(0, firstProse); index < paragraphs.length; index += 1) {
    const paragraph = paragraphs[index]!;
    if (isKeywordsLine(paragraph.text)) {
      if (found >= 0 && between > PAPER_LIMITS.abstractMaxCharacters) break;
      found = index;
      between = 0;
    } else if (found >= 0 && isProseParagraph(paragraph)) {
      between += paragraph.text.length;
      if (between > PAPER_LIMITS.abstractMaxCharacters) break;
    }
  }
  if (found >= 0 || firstProse <= 0) return found;
  return paragraphs
    .slice(0, firstProse)
    .findLastIndex((paragraph) => isKeywordsLine(paragraph.text));
}

/**
 * Where an untitled opening starts inside `[from, to)`. After an abstract heading: after the
 * keywords line that closes the front matter (and its list when the label stands alone), else,
 * for an abstract too long to be one, after its first prose paragraph. After a run-in abstract
 * paragraph: after the keywords line, else right after the paragraph. With nothing before: before
 * an opening label, at the first prose paragraph (the front matter printed without a heading);
 * before a thematic body, after the keywords line, else after the run-in abstract lines that
 * open the text, else at the first prose paragraph.
 */
function untitledLeadStart(
  markdown: string,
  from: number,
  to: number,
  after: LeadAfter,
  beforeOpening: boolean
): number | null {
  const paragraphs = paragraphsOf(markdown, from, to);
  if (after === "nothing" && beforeOpening) return paragraphs.find(isProseParagraph)?.start ?? null;
  const folded = (paragraph: Paragraph) => foldHeadingText(paragraph.text.slice(0, 80));
  const keywords = keywordsLineIndex(paragraphs);
  if (keywords >= 0) {
    const label = paragraphs[keywords]!;
    // "Keywords:" alone has its list in the next paragraph; "Keywords: a; b" holds it.
    const colon = label.text.indexOf(":");
    const labelOnly =
      colon >= 0
        ? !/[\p{Letter}\p{Number}]/u.test(label.text.slice(colon + 1))
        : canonicalHeadingText(label.text).split(" ").length <= 3;
    const next = paragraphs[keywords + (labelOnly ? 2 : 1)];
    return next?.start ?? null;
  }
  if (after === "run-in-abstract") {
    const abstract = paragraphs.findIndex(isProseParagraph);
    return abstract >= 0 ? (paragraphs[abstract + 1]?.start ?? null) : null;
  }
  if (after === "abstract-heading") {
    if (to - from <= PAPER_LIMITS.abstractMaxCharacters) return null;
    const firstProse = paragraphs.findIndex(isProseParagraph);
    return firstProse >= 0 ? (paragraphs[firstProse + 1]?.start ?? null) : null;
  }
  let runIn = paragraphs.findIndex((paragraph) => ABSTRACT_LINE.test(folded(paragraph)));
  if (runIn >= 0) {
    while (paragraphs[runIn + 1] && ABSTRACT_LINE.test(folded(paragraphs[runIn + 1]!))) runIn += 1;
    return paragraphs[runIn + 1]?.start ?? null;
  }
  return paragraphs.find(isProseParagraph)?.start ?? null;
}

function isFrontNode(node: PaperNode): boolean {
  return ["frontmatter", "toc", "metadata"].includes(node.role.role);
}

function firstBodyIndexOf(nodes: PaperNode[]): number {
  return nodes.findIndex((node) => node.level === 0 && !isFrontNode(node));
}

/** The language an abstract label is written in, or the label itself when no language says. */
function abstractLanguageKey(label: string): string {
  return paperSectionRole(label).language ?? `label:${paperLabelText(label)}`;
}

/**
 * Abstracts printed as text before the body: a run-in label ("Resumo: ...", "ABSTRACT. ..."), the
 * lexicon's exact wording at the very start of a prose paragraph then a colon or a full stop, or
 * that wording alone on the line before a prose paragraph. Each is a front-matter division from
 * its label to the next such label or division. They are read only as the front run that opens
 * the text: the first one within an abstract's length of prose (a citation line, a copyright
 * notice), each next one close after another abstract (an abstract heading's first paragraph is
 * that heading's own) or its keywords, and never two in a row in one language. Two unlabelled
 * prose paragraphs in a row end the run: the body has begun. A paper with no division at all is
 * read to its end.
 */
function runInAbstractNodes(
  markdown: string,
  nodes: PaperNode[],
  selectorFormat: "pdf" | "markdown"
): PaperNode[] {
  const firstBodyIndex = firstBodyIndexOf(nodes);
  if (firstBodyIndex < 0 && nodes.length > 0) return [];
  // Never between a division and its subdivisions.
  if (nodes.slice(0, Math.max(0, firstBodyIndex)).some((node) => node.level > 0)) return [];
  const end = firstBodyIndex < 0 ? markdown.length : nodes[firstBodyIndex]!.start;
  const paragraphs = paragraphsOf(markdown, 0, end);
  const found: PaperNode[] = [];
  let lastLanguage: string | undefined;
  let consumed = -1;
  // Prose before the first abstract, and unlabelled prose paragraphs in a row after one.
  let proseBefore = 0;
  let unlabelled = 0;
  for (const [index, paragraph] of paragraphs.entries()) {
    if (index <= consumed) continue;
    if (paragraph.text.startsWith("#")) {
      const heading = paragraph.text.replace(/^#+\s*/, "");
      if (!paperSectionRole(heading).abstract) continue;
      // An abstract heading's first paragraph (a label repeated over it included) is its own.
      lastLanguage = abstractLanguageKey(heading);
      unlabelled = 0;
      const label = paragraphs[index + 1];
      const read =
        label && !label.text.startsWith("#") ? abstractLabelOf(label.text.slice(0, 200)) : null;
      consumed = index + (read && !read.runIn ? 2 : 1);
      continue;
    }
    const read = abstractLabelOf(paragraph.text.slice(0, 200));
    // A run-in label opens a prose paragraph; a label alone is followed by one.
    const prose = read ? (read.runIn ? paragraph : paragraphs[index + 1]) : undefined;
    if (read && prose && !prose.text.startsWith("#") && isProseParagraph(prose)) {
      const language = abstractLanguageKey(read.label);
      if (language === lastLanguage) break;
      lastLanguage = language;
      unlabelled = 0;
      consumed = read.runIn ? index : index + 1;
      found.push({
        id: stableUuid(`paper-run-in:${paragraph.start}:${canonicalHeadingText(read.label)}`),
        title: read.label,
        start: paragraph.start,
        headingEnd: paragraph.start,
        level: 0,
        role: { role: "frontmatter", abstract: true },
        kind: "frontmatter",
        confidence: RUN_IN_LABEL_NODE.confidence,
        evidence: [
          {
            kind: "run-in-label",
            source: "multilingual-paper-lexicon",
            score: RUN_IN_LABEL_NODE.confidence,
            metadata: { offset: paragraph.start }
          }
        ],
        metadata: { derivedFrom: RUN_IN_LABEL_NODE.marker, paperHeadingRole: "frontmatter" },
        startSelector:
          selectorFormat === "pdf"
            ? { format: "pdf", markdownOffset: paragraph.start }
            : { format: "markdown", offset: paragraph.start }
      });
      continue;
    }
    if (isKeywordsLine(paragraph.text) || !isProseParagraph(paragraph)) continue;
    // Unlabelled prose: past an abstract's length before the first, or twice in a row after one,
    // the body has begun.
    if (lastLanguage === undefined) {
      proseBefore += paragraph.text.length;
      if (proseBefore > PAPER_LIMITS.abstractMaxCharacters) break;
    } else if ((unlabelled += 1) > 1) break;
  }
  return found;
}

function leadNode(
  id: string,
  title: string,
  start: number,
  front: boolean,
  before: string,
  language: PaperLanguage,
  selectorFormat: "pdf" | "markdown"
): PaperNode {
  return {
    id,
    title,
    start,
    headingEnd: start,
    level: 0,
    role: front ? { role: "frontmatter" } : { role: "core", stage: "introduction" },
    kind: front ? "frontmatter" : "section",
    confidence: UNTITLED_LEAD.confidence,
    evidence: [
      {
        kind: "untitled-lead",
        source: "paper-body-start",
        score: UNTITLED_LEAD.confidence,
        metadata: { before }
      }
    ],
    metadata: { derivedFrom: UNTITLED_LEAD.marker, titleLanguage: language },
    startSelector:
      selectorFormat === "pdf"
        ? { format: "pdf", markdownOffset: start }
        : { format: "markdown", offset: start }
  };
}

function untitledLeadNode(
  markdown: string,
  nodes: PaperNode[],
  selectorFormat: "pdf" | "markdown",
  language: PaperLanguage,
  coverFrom: number | undefined
): PaperNode | null {
  let firstBodyIndex = firstBodyIndexOf(nodes);
  // A paper whose only divisions are abstracts printed as text: the body follows the last one.
  const onlyRunIns =
    firstBodyIndex < 0 &&
    nodes.length > 0 &&
    nodes.every((node) => node.metadata.derivedFrom === RUN_IN_LABEL_NODE.marker);
  if (firstBodyIndex < 0 && !onlyRunIns) return null;
  if (onlyRunIns) firstBodyIndex = nodes.length;
  const firstBody = nodes[firstBodyIndex];
  const bodyStart = firstBody?.start ?? markdown.length;
  const opening = firstBody?.role.opening === true;
  const before = nodes.slice(0, firstBodyIndex).findLast((node) => node.level === 0);
  // Front matter other than an abstract (a preface, highlights) keeps its own text; an abstract
  // holds everything up to an Introduction.
  if (before && (!before.role.abstract || opening)) return null;
  const after: LeadAfter = !before
    ? "nothing"
    : before.metadata.derivedFrom === RUN_IN_LABEL_NODE.marker
      ? "run-in-abstract"
      : "abstract-heading";
  const from = before ? before.headingEnd : 0;
  // Text of headings dropped before the body is covered whatever its length.
  const forced =
    !before && coverFrom !== undefined && coverFrom < bodyStart
      ? paragraphsOf(markdown, coverFrom, bodyStart).find(
          (paragraph) =>
            !paragraph.text.startsWith("#") &&
            rangeHasText(markdown, paragraph.start, paragraph.end)
        )?.start
      : undefined;
  const found = untitledLeadStart(markdown, from, bodyStart, after, opening);
  const start = forced !== undefined && (found === null || forced < found) ? forced : found;
  if (start === null || start >= bodyStart) return null;
  if (
    start !== forced &&
    proseCharacters(markdown.slice(start, bodyStart)) < PAPER_LIMITS.leadMinimumCharacters
  )
    return null;
  // Before an Introduction, the text is the front matter printed without a heading.
  return leadNode(
    stableUuid(`paper-untitled-lead:${canonicalHeadingText(firstBody?.title ?? "")}`),
    UNTITLED_LEAD_TITLES[language],
    start,
    opening,
    firstBody?.title ?? "",
    language,
    selectorFormat
  );
}

/**
 * Text printed before a first division that is front matter (an unheaded opening before a late
 * abstract heading): a front-matter lead when the text after the last heading line before that
 * division (the title's, as a rule) holds at least `leadMinimumCharacters` in prose paragraphs that
 * end a sentence; it starts at the first of them. Title, author, affiliation and journal lines stay
 * out, and so does a cover or imprint page printed before the title.
 */
function frontLeadNode(
  markdown: string,
  nodes: PaperNode[],
  selectorFormat: "pdf" | "markdown",
  language: PaperLanguage
): PaperNode | null {
  const first = nodes[0];
  if (!first || !isFrontNode(first)) return null;
  const paragraphs = paragraphsOf(markdown, 0, first.start);
  const lastHeading = paragraphs.findLastIndex((paragraph) => paragraph.text.startsWith("#"));
  // Paragraphs that end a sentence: an affiliation list ("..., Trondheim, Norway") does not.
  const sentences = paragraphs
    .slice(lastHeading + 1)
    .filter(
      (paragraph) =>
        isProseParagraph(paragraph) && SENTENCE_LINE.test(stripNoise(paragraph.text).trim())
    );
  const start = sentences[0]?.start;
  if (start === undefined) return null;
  const total = sentences.reduce((sum, paragraph) => sum + paragraph.text.length, 0);
  if (total < PAPER_LIMITS.leadMinimumCharacters) return null;
  return leadNode(
    stableUuid(`paper-front-lead:${canonicalHeadingText(first.title)}`),
    UNTITLED_LEAD_TITLES[language],
    start,
    true,
    first.title,
    language,
    selectorFormat
  );
}

/**
 * Turns ordered nodes into divisions: adds the untitled opening, nests levels without gaps, gives
 * each division the range up to the next one at its level or above, and flags units by the policy.
 * Units never overlap, keep document order, stay inside the Markdown, and leave no gap between the
 * first unit and the end of the document except the ranges of contents lists and empty headings.
 */
export function finalizePaperDivisions(
  input: PaperNode[],
  options: PaperFinalizeOptions
): DocumentDivisionCandidate[] {
  const { markdown, selectorFormat, policy } = options;
  const ordered = input
    .filter((node) => node.start >= 0 && node.start < markdown.length)
    .toSorted((left, right) => left.start - right.start);
  const nodes: PaperNode[] = [];
  for (const node of ordered) {
    if (nodes.at(-1)?.start === node.start) continue;
    const previousLevel = nodes.at(-1)?.level ?? -1;
    nodes.push({ ...node, level: Math.max(0, Math.min(node.level, previousLevel + 1)) });
  }
  const insert = (node: PaperNode) => {
    const at = nodes.findIndex((candidate) => candidate.start > node.start);
    nodes.splice(at < 0 ? nodes.length : at, 0, node);
  };
  for (const node of runInAbstractNodes(markdown, nodes, selectorFormat))
    if (!nodes.some((candidate) => candidate.start === node.start)) insert(node);
  const language = options.language ?? "en";
  const lead = untitledLeadNode(markdown, nodes, selectorFormat, language, options.coverFrom);
  if (lead) insert(lead);
  const frontLead = frontLeadNode(markdown, nodes, selectorFormat, language);
  if (frontLead && !nodes.some((node) => node.start === frontLead.start)) insert(frontLead);

  // The range of each node ends where the next node at its level or above starts (one pass from the
  // end with a stack of the nearest starts per level).
  const endNodes = new Array<number | null>(nodes.length).fill(null);
  const stack: number[] = [];
  for (let index = nodes.length - 1; index >= 0; index -= 1) {
    const node = nodes[index]!;
    while (stack.length > 0 && nodes[stack.at(-1)!]!.level > node.level) stack.pop();
    if (policy === "every-heading") endNodes[index] = index + 1 < nodes.length ? index + 1 : null;
    else endNodes[index] = stack.at(-1) ?? null;
    stack.push(index);
  }

  const parents: Array<number | null> = [];
  const open: number[] = [];
  for (const [index, node] of nodes.entries()) {
    while (open.length > 0 && nodes[open.at(-1)!]!.level >= node.level) open.pop();
    parents.push(open.at(-1) ?? null);
    open.push(index);
  }

  return nodes.map((node, index): DocumentDivisionCandidate => {
    const endIndex = endNodes[index];
    const endNode = endIndex === null || endIndex === undefined ? undefined : nodes[endIndex];
    const end = endNode?.start ?? markdown.length;
    const kind = paperKind(node, node.level);
    const hasText = rangeHasText(markdown, node.headingEnd, end);
    const unitLevel = policy === "every-heading" || node.level === 0;
    const isProcessable = unitLevel && node.role.role !== "toc" && hasText && end > node.start;
    const startPage = node.page;
    const endPageCandidate = endNode?.page ?? options.pageCount ?? startPage;
    const endPage =
      endPageCandidate !== undefined && startPage !== undefined
        ? Math.max(startPage, endPageCandidate)
        : endPageCandidate;
    const endLabel = endPage !== undefined ? options.pageLabels?.[endPage - 1] : undefined;
    const endSelector =
      selectorFormat === "pdf"
        ? {
            format: "pdf",
            markdownOffset: end,
            ...(endNode?.block ? { blockId: endNode.block.id } : {}),
            ...(node.startSelector.page !== undefined && endPage !== undefined
              ? { page: endPage }
              : {}),
            ...(node.startSelector.page !== undefined && endLabel ? { pageLabel: endLabel } : {})
          }
        : { format: "markdown", offset: end };
    const parent = parents[index];
    return {
      id: node.id,
      parentId: parent === null || parent === undefined ? null : nodes[parent]!.id,
      kind,
      title: node.title,
      level: node.level,
      position: index,
      startSelector: node.startSelector,
      endSelector,
      ...(startPage !== undefined ? { startPage } : {}),
      ...(endPage !== undefined ? { endPage } : {}),
      markdownStart: node.start,
      markdownEnd: end,
      confidence: node.confidence,
      evidence: node.evidence,
      reviewStatus: node.metadata.derivedFrom || node.confidence < 0.8 ? "proposed" : "accepted",
      isProcessable,
      metadata: { ...node.metadata, unitPolicy: policy }
    };
  });
}
