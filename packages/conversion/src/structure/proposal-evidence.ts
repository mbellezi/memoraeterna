/**
 * The evidence sheet of a structure proposal (see proposal.ts): numbered candidate lines from the
 * native navigation, the Markdown headings, the printed contents and heading-like plain lines, with
 * the detector's own readers where they exist, within the sheet's caps.
 */
import { paperSectionRole } from "./paper-lexicon.js";
import { PDF_CONTENTS_LABELS } from "./pdf-book.js";
import {
  quoteEvidenceText,
  renderEvidenceLine,
  STRUCTURE_PROPOSAL_LIMITS,
  stripMarkdownMarks,
  EVIDENCE_SOURCES,
  STRUCTURE_PROPOSAL_KINDS,
  type CandidateSource,
  type EvidenceAnchor,
  type EvidenceAutoMark,
  type EvidenceBlock,
  type EvidenceDetectedDivision,
  type EvidenceLine,
  type EvidenceSource,
  type StructureEvidence,
  type StructureEvidenceInput,
  type StructureProposalKind,
  type StructureProposalLimits
} from "./proposal.js";
import {
  canonicalHeadingText,
  markdownHeadingLines,
  similarCanonicalTitle,
  stripClosingHeadingHashes
} from "./shared.js";

interface Candidate {
  source: EvidenceSource;
  text: string;
  offset: number | null;
  page?: number;
  depth?: number;
  following?: string;
  /** The following text before any shortening for the caps. */
  fullFollowing?: string;
  count?: number;
  inContents?: boolean;
  also?: EvidenceSource[];
  runIn?: boolean;
  auto?: EvidenceAutoMark;
  untitled?: boolean;
  title?: string;
  /** The printed contents block a contents entry was read from. */
  block?: number;
  /** Lower keeps first under the caps: depth for headings and navigation, reason for lines. */
  rank: number;
  length: number;
}

// ---------------------------------------------------------------------------------------------
// Text helpers

function following(markdown: string, offset: number, max: number): string {
  const end = markdown.indexOf("\n", offset);
  const from = end < 0 ? markdown.length : end + 1;
  const raw = markdown
    .slice(from, from + max * 4)
    .replace(/<!--[^>]{0,40}-->/g, " ")
    .replace(/(^|\n)\s*#{1,6}\s+/g, "$1");
  return quoteEvidenceText(raw, max);
}

interface Line {
  offset: number;
  text: string;
}

/** Lines with their offsets (split on `\n`); a line inside a code fence is flagged. */
function splitLines(markdown: string): Array<Line & { fenced: boolean }> {
  const lines: Array<Line & { fenced: boolean }> = [];
  let fenced = false;
  for (let offset = 0; offset <= markdown.length;) {
    const end = markdown.indexOf("\n", offset);
    const stop = end < 0 ? markdown.length : end;
    const text = markdown.slice(offset, stop);
    const isFence = text.length < 64 && /^\s*(```|~~~)/.test(text);
    lines.push({ offset, text, fenced: fenced || isFence });
    if (isFence) fenced = !fenced;
    offset = stop + 1;
  }
  return lines;
}

const blank = (line: Line | undefined) => !line || line.text.trim() === "";

/** A sentence: many words ending in sentence punctuation. */
const isProse = (text: string, words: number) =>
  /[.!?…]["'”’»)]?\s*$/u.test(text) && text.trim().split(/\s+/).length >= words;

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: "'",
  apos: "'",
  nbsp: " "
};

/** HTML character references a converter left in a title ("&amp;", "&#x0002A;") as characters. */
export function decodeCharacterReferences(text: string): string {
  return text.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,5});/giu, (whole, name: string) => {
    if (name[0] !== "#") return NAMED_ENTITIES[name.toLowerCase()] ?? whole;
    const code =
      name[1] === "x" || name[1] === "X" ? parseInt(name.slice(2), 16) : Number(name.slice(1));
    return code >= 0x20 &&
      code <= 0x10ffff &&
      !(code >= 0x7f && code <= 0x9f) &&
      !(code >= 0xd800 && code <= 0xdfff)
      ? String.fromCodePoint(code)
      : " ";
  });
}

const NUMBERING = [
  /^\d+(?:\.\d+)*\.?(?:\s|$)/u,
  /^[IVXLCDM]{1,8}\.(?:\s|$)/u,
  new RegExp(
    "^(?:chapter|chap\\.|cap[ií]tulo|cap\\.|chapitre|kapitel|part|parte|partie|teil|book|livro|libro|" +
      "livre|section|se[cç][aã]o|secci[oó]n|act|acto?|scene|cena|escena|canto|appendix|ap[eê]ndice|" +
      "anexo|prologue|pr[oó]logo|epilogue|ep[ií]logo|lesson|li[cç][aã]o|sermon|serm[aã]o|letter|carta)\\b",
    "iu"
  )
];

/** Why a standalone short line reads like a heading (lower rank is stronger), or null. */
export function headingLikeLine(
  text: string,
  maxChars: number = STRUCTURE_PROPOSAL_LIMITS.plainLineMaxChars
): { reason: "bold" | "numbered" | "capitals" | "unpunctuated"; rank: number } | null {
  const value = text.trim();
  if (!value || value.length > maxChars) return null;
  if (/^(#{1,6}\s|\||!\[|<!--|[-+]\s|\*\s|>)/.test(value)) return null;
  if (/^(\*\*|__)[^*_]+(\*\*|__)$/.test(value)) return { reason: "bold", rank: 0 };
  if (NUMBERING.some((pattern) => pattern.test(value))) return { reason: "numbered", rank: 0 };
  const letters = value.replace(/[^\p{L}]/gu, "");
  if (
    letters.length >= 2 &&
    letters === letters.toLocaleUpperCase() &&
    letters !== letters.toLocaleLowerCase()
  )
    return { reason: "capitals", rank: 1 };
  if (!/[.,;:!?…"'”’»)\]]$/.test(value)) return { reason: "unpunctuated", rank: 2 };
  // A title set with emphasis whose closing period the converter set apart ("*Of* Kings .").
  const detached = /^(.*\S)\s+\.$/u.exec(value)?.[1];
  if (detached && /[*_]\p{L}/u.test(value) && !/[.,;:!?…"'”’»)\]]$/.test(detached))
    return { reason: "unpunctuated", rank: 2 };
  return null;
}

const CONTENTS_LABELS = new Set(PDF_CONTENTS_LABELS.map((label) => label.replace(/ /g, "")));

/** Whether a line reads as a contents label ("Contents", "Sumário", "Índice"...). */
export function isContentsLabel(text: string, maxChars: number): boolean {
  if (text.length > maxChars) return false;
  return CONTENTS_LABELS.has(canonicalHeadingText(stripMarkdownMarks(text)).replace(/ /g, ""));
}

const DIVISION_WORD = new RegExp(
  "^(?:chapter|chap|capitulo|cap|chapitre|part|parte|partie|book|livro|libro|section|secao|act|" +
    "ato|acto|scene|cena|canto|lesson|licao|sermon|sermao|letter|carta|appendix|apendice|anexo|" +
    "volume|vol)$"
);

/**
 * A heading or line that is only a division's number ("II", "12.", "Chapter 4", "CAPÍTULO XII"),
 * printed bare: a decorated page number ("≈ 77 ≈") is not one.
 */
export function isBareOrdinal(text: string): boolean {
  const match = /^(?:(\p{L}+)\.?\s+)?(\d{1,3}|[ivxlcdm]{1,7})\.?$/iu.exec(stripMarkdownMarks(text));
  if (!match) return false;
  return match[1] === undefined || DIVISION_WORD.test(canonicalHeadingText(match[1]));
}

const RUN_IN_LABEL = /^[*_]{0,2}([\p{L}][\p{L} ]{1,40}?)[*_]{0,2}\s*[:.][*_]{0,2}\s+(?=\S)/u;

/**
 * A paragraph opening with a section label run into its text ("Abstract: ...", "RESUMO. ...",
 * "Acknowledgements. We thank..."): the label, read with the paper lexicon, and its length.
 */
export function runInLabel(text: string): { label: string; length: number } | null {
  const match = RUN_IN_LABEL.exec(text.slice(0, 60));
  if (!match) return null;
  const role = paperSectionRole(match[1]!).role;
  if (role === "unknown" || role === "metadata" || role === "toc") return null;
  return { label: match[1]!.trim(), length: match[0].length };
}

/**
 * A printed contents entry as a title: cells of a table row joined, dot leaders and a trailing
 * page number dropped. A number after a division word ("Chapter 12") is the title's own.
 */
export function contentsEntryTitle(line: string): string {
  let text = decodeCharacterReferences(line.trim().replace(/<!--[^>]{0,200}-->/g, " "));
  if (/^\|.*\|$/.test(text)) {
    if (/^\|[\s:|-]+\|$/.test(text)) return "";
    // A row the converter repeated across columns keeps each cell once.
    text = [
      ...new Set(
        text
          .slice(1, -1)
          .split("|")
          .map((cell) => cell.trim())
          .filter((cell) => cell && !/^[\divxlcdm.\s-]+$/i.test(cell))
      )
    ].join(" ");
  }
  text = stripMarkdownMarks(text)
    .replace(/^\[(.*)\]$/u, "$1")
    .replace(/(?:\s*[.·…_]\s*){2,}\s*(?:\d+|[ivxlcdm]+)?\s*$/i, "")
    // A page glued to its title by one dot ("Epistola.11", "Tapera (soneto)-.53").
    .replace(/(?<=[\p{L})])\s*[-–—]?\.\s*\d{1,4}$/u, "")
    .replace(/(?<=\S)\s*[-–—]+$/u, "")
    .trim();
  const trailing = /^(.*\S)\s+(\d{1,4}|[ivxlc]{1,6})$/.exec(text);
  if (trailing) {
    const before = canonicalHeadingText(trailing[1]!);
    const lastWord = before.split(" ").at(-1) ?? "";
    const isLowerRoman = /^[ivxlc]+$/.test(trailing[2]!);
    if (
      /\p{L}{2}/u.test(trailing[1]!) &&
      !DIVISION_WORD.test(lastWord) &&
      (isLowerRoman || /^\d+$/.test(trailing[2]!))
    )
      text = trailing[1]!;
  }
  return text.trim();
}

/** Where lines open with a footnote number ("1 Narrativa...", "[2] See...", "^3 Ibid."), by number. */
export function footnoteLineIndex(markdown: string, maxEntries: number): Map<string, number[]> {
  const index = new Map<string, number[]>();
  const pattern = /(?:^|\n)[ \t]*(?:\[\^?(\d{1,3})\]|\^?(\d{1,3}))[ \t]+(?=\p{L})/gu;
  let count = 0;
  for (const match of markdown.matchAll(pattern)) {
    if (count >= maxEntries) break;
    const number = String(Number(match[1] ?? match[2]));
    const list = index.get(number) ?? [];
    list.push(match.index);
    index.set(number, list);
    count += 1;
  }
  return index;
}

/**
 * A title without the footnote mark printed after it: a bracketed, caret or superscript mark
 * always ("[A CHINELA TURCA [1]](#Footnote12)", "Title^2", "Title¹"); a bare number ("Um apólogo
 * 1") only when it follows two words or more, no division word ("Chapter 1"), and a line opening
 * with that number comes within `window` characters after the title.
 */
export function withoutFootnoteMark(
  text: string,
  offset: number,
  notes: ReadonlyMap<string, readonly number[]>,
  window: number
): string {
  const value = text.trim();
  const linked = /^\[(.*\S)\s*\[\^?\d{1,3}\]\]\([^)\s]{0,300}\)$/u.exec(value)?.[1];
  if (linked && /\p{L}{2}/u.test(linked)) return linked;
  const marked = /^(.*\p{L}.*?)\s*(?:\[\^?\d{1,3}\]|\^\d{1,3}|[¹²³⁴⁵⁶⁷⁸⁹⁰]{1,3})$/u.exec(
    value
  )?.[1];
  if (marked && /\p{L}{2}/u.test(marked)) return marked.trim();
  const bare = /^(.*\S)\s+(\d{1,3})$/u.exec(value);
  if (!bare) return value;
  const words = canonicalHeadingText(stripMarkdownMarks(bare[1]!)).split(" ");
  if (words.length < 2 || !/\p{L}{2}/u.test(bare[1]!) || DIVISION_WORD.test(words.at(-1)!))
    return value;
  const positions = notes.get(String(Number(bare[2]!))) ?? [];
  let low = 0;
  let high = positions.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (positions[middle]! <= offset) low = middle + 1;
    else high = middle;
  }
  const after = positions[low];
  return after !== undefined && after - offset <= window ? bare[1]! : value;
}

const FIGURE_LIST_LABEL =
  /^(?:list of )?(?:figures?|tables?|illustrations?|figuras?|tabelas?|quadros?|ilustracoes|cuadros?)$/;

/** The page a contents row ends with ("| Title | 12 |", "Title .... 12", "Title.12"), or null. */
export function contentsRowPage(row: string): number | null {
  const cells = [
    ...new Set(
      row
        .trim()
        .replace(/^\||\|$/g, "")
        .split("|")
        .map((cell) => cell.trim())
        .filter(Boolean)
    )
  ];
  if (!cells.length || cells.length > 3 || !cells.some((cell) => /\p{L}{3}/u.test(cell)))
    return null;
  const last = cells.at(-1)!;
  const page =
    /^[\s.·…_-]*(\d{1,3}|[ivxlc]{1,6})$/i.exec(last)?.[1] ??
    /(?:(?:\s*[.·…_]\s*){2,}|(?<=[\p{L})])\.)\s*(\d{1,3}|[ivxlc]{1,6})$/iu.exec(last)?.[1];
  if (page === undefined || (cells.length === 1 && !/\p{L}/u.test(last))) return null;
  return /^\d+$/.test(page) ? Number(page) : 0;
}

/**
 * The line after a table that reads as a printed contents with no label (rows of at most three
 * cells holding a title and ending in a page, pages never going back), or null. A table under a
 * list-of-figures label is not one.
 */
function contentsTableEnd(
  lines: ReadonlyArray<Line & { fenced: boolean }>,
  index: number,
  limits: StructureProposalLimits
): number | null {
  const isRow = (line: Line | undefined) => !!line && /^\s*\|.*\|\s*$/.test(line.text);
  if (!isRow(lines[index]) || isRow(lines[index - 1])) return null;
  for (let back = index - 1; back >= Math.max(0, index - 4); back -= 1) {
    const text = lines[back]!.text.trim();
    if (!text) continue;
    if (FIGURE_LIST_LABEL.test(canonicalHeadingText(stripMarkdownMarks(text)))) return null;
    break;
  }
  let end = index;
  let rows = 0;
  let paged = 0;
  let last = 0;
  for (; end < lines.length && isRow(lines[end]); end += 1) {
    if (/^\s*\|[\s:|-]+\|\s*$/.test(lines[end]!.text)) continue;
    rows += 1;
    const page = contentsRowPage(lines[end]!.text);
    if (page === null) continue;
    paged += 1;
    if (page > 0 && page < last) return null;
    last = Math.max(last, page);
  }
  return rows >= limits.contentsTableMinRows && paged >= rows * limits.contentsTableMinPagedShare
    ? end
    : null;
}

// ---------------------------------------------------------------------------------------------
// Locating

interface AnchorIndex {
  anchors: EvidenceAnchor[];
  canonical: string[];
  byCanonical: Map<string, number[]>;
  /** The same keys without spaces: words a converter ran together ("UMAPÓLOGO"). */
  bySquashed: Map<string, number[]>;
}

function anchorIndex(anchors: EvidenceAnchor[]): AnchorIndex {
  const canonical = anchors.map((anchor) => canonicalHeadingText(stripMarkdownMarks(anchor.text)));
  const byCanonical = new Map<string, number[]>();
  const bySquashed = new Map<string, number[]>();
  const add = (map: Map<string, number[]>, key: string, index: number) => {
    const list = map.get(key) ?? [];
    list.push(index);
    map.set(key, list);
  };
  canonical.forEach((key, index) => {
    if (!key) return;
    add(byCanonical, key, index);
    for (const variant of squashedKeys(key)) add(bySquashed, variant, index);
  });
  return { anchors, canonical, byCanonical, bySquashed };
}

/**
 * An anchor's canonical title without spaces, and also without a trailing number that follows no
 * division word (a footnote mark printed on a heading, "Um apólogo 1"): the forms a title searched
 * without its spaces ("UMAPÓLOGO") is looked up in.
 */
function squashedKeys(key: string): string[] {
  const squashed = key.replace(/ /g, "");
  const match = /^(.*\p{L}{2}.*?) \d{1,3}$/u.exec(key);
  const lastWord = match?.[1]!.split(" ").at(-1) ?? "";
  if (!match || DIVISION_WORD.test(lastWord)) return [squashed];
  return [squashed, match[1]!.replace(/ /g, "")];
}

/**
 * The first anchor at or after `from` (and before `to`) whose canonical title equals the title's,
 * else the first similar one within the comparison budget; anchors in `used` are skipped.
 */
export function locateTitle(
  index: AnchorIndex,
  title: string,
  window: { from: number; to?: number },
  used: ReadonlySet<number>,
  budget: { comparisons: number }
): number | null {
  const key = canonicalHeadingText(stripMarkdownMarks(title));
  if (!key) return null;
  const to = window.to ?? Infinity;
  const inside = (position: number) => {
    const offset = index.anchors[position]!.offset;
    return offset >= window.from && offset < to && !used.has(position);
  };
  const exact =
    index.byCanonical.get(key)?.find(inside) ??
    index.bySquashed.get(key.replace(/ /g, ""))?.find(inside);
  if (exact !== undefined) return exact;
  let low = 0;
  let high = index.anchors.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (index.anchors[middle]!.offset < window.from) low = middle + 1;
    else high = middle;
  }
  for (let position = low; position < index.anchors.length; position += 1) {
    if (index.anchors[position]!.offset >= to || budget.comparisons <= 0) break;
    budget.comparisons -= 1;
    const other = index.canonical[position]!;
    if (other && inside(position) && similarCanonicalTitle(key, other)) return position;
  }
  return null;
}

/**
 * The first anchor in the window whose whole title, of `openingTitleMinLetters` letters or more,
 * opens the given title at a word boundary: a contents entry that runs on into its summary.
 */
export function locateOpeningTitle(
  index: AnchorIndex,
  title: string,
  window: { from: number; to?: number },
  used: ReadonlySet<number>,
  budget: { comparisons: number },
  limits: Pick<StructureProposalLimits, "openingTitleMinLetters"> = STRUCTURE_PROPOSAL_LIMITS
): number | null {
  const key = canonicalHeadingText(stripMarkdownMarks(title));
  if (!key) return null;
  const to = window.to ?? Infinity;
  let low = 0;
  let high = index.anchors.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (index.anchors[middle]!.offset < window.from) low = middle + 1;
    else high = middle;
  }
  for (let position = low; position < index.anchors.length; position += 1) {
    if (index.anchors[position]!.offset >= to || budget.comparisons <= 0) break;
    budget.comparisons -= 1;
    const other = index.canonical[position]!;
    if (
      other &&
      !used.has(position) &&
      key.startsWith(`${other} `) &&
      other.replace(/[^\p{L}]/gu, "").length >= limits.openingTitleMinLetters
    )
      return position;
  }
  return null;
}

/** Locates anchors for applying a proposal (exported for proposal-apply.ts). */
export function evidenceAnchorIndex(evidence: StructureEvidence): AnchorIndex {
  return anchorIndex(evidence.anchors);
}

// ---------------------------------------------------------------------------------------------
// Building the evidence

/** The numbered candidate lines of a document, within the sheet's caps. */
export function buildStructureEvidence(input: StructureEvidenceInput): StructureEvidence {
  const limits = { ...STRUCTURE_PROPOSAL_LIMITS, ...input.limits };
  const { markdown } = input;
  const pageAt = pageLookup(input.blocks ?? []);
  const lines = splitLines(markdown);
  const perSource = limits.maxCandidatesPerSource;

  // Printed contents: entries after a contents label, or the rows of a table that reads as one,
  // until prose, a title an earlier entry listed (the body begins) or the window ends. The window
  // counts the text without a table's padding; image marks are skipped.
  const contentsRanges: Array<[number, number]> = [];
  const contents: Candidate[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < lines.length; index += 1) {
    if (contentsRanges.length >= limits.maxContentsBlocks) break;
    const line = lines[index]!;
    if (line.fenced || !line.text.trim()) continue;
    const isHeading = /^ {0,3}#{1,6}\s/.test(line.text);
    const labelled =
      (isHeading || (blank(lines[index - 1]) && blank(lines[index + 1]))) &&
      isContentsLabel(line.text, limits.contentsLabelMaxChars);
    const tableEnd = labelled ? null : contentsTableEnd(lines, index, limits);
    if (!labelled && tableEnd === null) continue;
    const stop = tableEnd ?? lines.length;
    const start = labelled ? line.offset + line.text.length : line.offset;
    let end = start;
    let used = 0;
    let listed = 0;
    let next = labelled ? index + 1 : index;
    for (; next < stop; next += 1) {
      const entry = lines[next]!;
      const compact = entry.text.replace(/\s+/g, " ").trim();
      used += compact.length + 1;
      if (used > limits.contentsWindowChars || listed >= limits.maxContentsEntries) break;
      if (!compact || /^<!--[^>]{0,200}-->$/.test(compact)) continue;
      const isRow = /^\|.*\|$/.test(compact);
      if (!isRow && isProse(compact, limits.contentsProseWords)) break;
      if (isContentsLabel(entry.text, limits.contentsLabelMaxChars)) continue;
      const title = contentsEntryTitle(entry.text);
      if ((isRow ? title.length : compact.length) > limits.contentsEntryMaxChars) break;
      const key = canonicalHeadingText(title);
      if (!key) {
        end = entry.offset + entry.text.length;
        continue;
      }
      // The body begins: a title listed already, or one that opened a listed entry.
      if (seen.has(key) || [...seen].some((other) => other.startsWith(`${key} `))) break;
      seen.add(key);
      listed += 1;
      end = entry.offset + entry.text.length;
      contents.push({
        source: "contents",
        text: title,
        offset: null,
        block: contentsRanges.length,
        rank: 0,
        length: 0
      });
    }
    contentsRanges.push([start, end]);
    index = Math.max(index, next - 1);
  }
  const insideContents = (offset: number) =>
    contentsRanges.some(([start, end]) => offset >= start && offset <= end);

  // Markdown headings, through the detector's own reader.
  const notes = footnoteLineIndex(markdown, perSource);
  const unmarked = (text: string, offset: number) =>
    withoutFootnoteMark(text, offset, notes, limits.footnoteWindowChars);
  let headings: Candidate[] = [];
  for (const heading of markdownHeadingLines(markdown)) {
    if (headings.length >= perSource) break;
    const text = unmarked(
      decodeCharacterReferences(stripClosingHeadingHashes(heading.title)).trim(),
      heading.offset
    );
    if (!/[\p{L}\p{N}]/u.test(text)) continue;
    headings.push({
      source: "heading",
      text,
      offset: heading.offset,
      depth: heading.depth,
      ...withPage(pageAt(heading.offset)),
      following: following(markdown, heading.offset, limits.followingChars),
      ...(insideContents(heading.offset) ? { inContents: true } : {}),
      rank: heading.depth,
      length: 0
    });
  }

  // Short standalone lines that read like headings, and section labels run into a paragraph,
  // outside the printed contents.
  let plain: Candidate[] = [];
  for (let index = 0; index < lines.length && plain.length < perSource; index += 1) {
    const line = lines[index]!;
    if (line.fenced || !blank(lines[index - 1]) || insideContents(line.offset)) continue;
    const standalone = blank(lines[index + 1]) && line.text.length <= limits.plainLineMaxChars + 8;
    const like = standalone ? headingLikeLine(line.text, limits.plainLineMaxChars) : null;
    if (like) {
      plain.push({
        source: "line",
        text: unmarked(decodeCharacterReferences(line.text).trim(), line.offset),
        offset: line.offset,
        ...withPage(pageAt(line.offset)),
        following: following(markdown, line.offset, limits.followingChars),
        rank: like.rank,
        length: 0
      });
      continue;
    }
    const runIn = /^[*_]{0,2}\p{L}/u.test(line.text) ? runInLabel(line.text) : null;
    if (!runIn) continue;
    plain.push({
      source: "line",
      text: runIn.label,
      offset: line.offset,
      ...withPage(pageAt(line.offset)),
      following: quoteEvidenceText(
        line.text.slice(runIn.length, runIn.length + limits.followingChars * 4),
        limits.followingChars
      ),
      runIn: true,
      rank: 1,
      length: 0
    });
  }

  // A number line followed by its title line ("II" then "TORRENTE DE LOUCOS") is one candidate.
  const consumed = joinOrdinalTitles([...headings, ...plain], markdown, limits);
  headings = headings.filter((candidate) => !consumed.has(candidate));
  plain = plain.filter((candidate) => !consumed.has(candidate));

  const anchors = [...headings, ...plain]
    .filter((candidate) => !candidate.inContents)
    .map((candidate) => ({ offset: candidate.offset!, text: candidate.text }))
    .sort((left, right) => left.offset - right.offset)
    .slice(0, limits.maxAnchors);
  const index = anchorIndex(anchors);
  const budget = { comparisons: limits.maxLocateComparisons };

  // Contents entries are placed at the first heading or line of the same title after their block,
  // in order; one the text after it does not hold (a contents printed at the end) before the
  // block; then at a title that opens the entry ("INTO MY OWN" for "INTO MY OWN The youth...").
  const usedByContents = new Set<number>();
  let cursor = 0;
  const before = contentsRanges.map(() => 0);
  for (const entry of contents) {
    const block = entry.block!;
    const [blockStart, blockEnd] = contentsRanges[block]!;
    cursor = Math.max(cursor, blockEnd + 1);
    const atEnd = blockStart > markdown.length * limits.backContentsShare;
    const windows = [
      { from: cursor },
      ...(atEnd ? [{ from: before[block]!, to: blockStart }] : [])
    ];
    let found: number | null = null;
    let inFront = false;
    const locators = [
      (window: { from: number; to?: number }) =>
        locateTitle(index, entry.text, window, usedByContents, budget),
      (window: { from: number; to?: number }) =>
        locateOpeningTitle(index, entry.text, window, usedByContents, budget, limits)
    ];
    for (const locate of locators) {
      for (const [position, window] of windows.entries()) {
        found = locate(window);
        inFront = position === 1;
        if (found !== null) break;
      }
      if (found !== null) break;
    }
    if (found === null) continue;
    usedByContents.add(found);
    entry.offset = anchors[found]!.offset;
    entry.following = following(markdown, entry.offset, limits.followingChars);
    if (inFront) before[block] = entry.offset + 1;
    else cursor = entry.offset + 1;
  }

  // Navigation: offsets as given; an unplaced entry is searched on its page, else after the last.
  const navigation: Candidate[] = [];
  const usedByNavigation = new Set<number>();
  let navigationCursor = 0;
  const pageRanges = pageRangeLookup(input.blocks ?? []);
  for (const entry of (input.native?.entries ?? []).slice(0, limits.maxNavigationEntries)) {
    const text = quoteEvidenceText(entry.title, limits.maxTextChars);
    if (!/[\p{L}\p{N}]/u.test(text)) continue;
    let offset =
      entry.markdownOffset !== null &&
      entry.markdownOffset >= 0 &&
      entry.markdownOffset < markdown.length
        ? entry.markdownOffset
        : null;
    if (offset === null) {
      const range = entry.page !== null ? pageRanges(entry.page) : null;
      const found =
        (range && locateTitle(index, text, range, usedByNavigation, budget)) ??
        locateTitle(index, text, { from: navigationCursor }, usedByNavigation, budget);
      if (found !== null) {
        usedByNavigation.add(found);
        offset = anchors[found]!.offset;
      }
    }
    if (offset !== null) navigationCursor = offset + 1;
    const level = Math.max(1, Math.min(9, Math.round(entry.level)));
    navigation.push({
      source: "navigation",
      text,
      offset,
      depth: level,
      ...withPage(entry.page ?? (offset !== null ? pageAt(offset) : null)),
      ...(offset !== null ? { following: following(markdown, offset, limits.followingChars) } : {}),
      rank: level,
      length: 0
    });
  }

  const candidates = {
    navigation: navigation.length,
    heading: headings.length,
    contents: contents.length,
    line: plain.length
  };
  const merged = mergeSameOffset({ navigation, heading: headings, contents, line: plain });
  const groups: Record<CandidateSource, Candidate[]> = {
    navigation: mergeAdjacent(merged.navigation, limits),
    heading: mergeAdjacent(merged.heading, limits),
    contents: mergeAdjacent(merged.contents, limits),
    line: mergeAdjacent(merged.line, limits)
  };

  // Review mode: the detector's divisions marked on the lines they start at, or lines of their own.
  const review = input.detected
    ? markDetected(groups, input.detected.divisions, markdown, pageAt, limits)
    : null;
  const detectedLines = review?.lines ?? [];
  const marks = review !== null;
  const all = [...Object.values(groups).flat(), ...detectedLines];
  const measure = () => {
    for (const candidate of all)
      candidate.length =
        renderEvidenceLine(lineOf(candidate, limits.maxLines), limits, { marks }).length + 1;
  };
  for (const candidate of all)
    if (candidate.following) candidate.fullFollowing = candidate.following;
  measure();
  const sheetLimits = marks
    ? { ...limits, headerReserveChars: limits.headerReserveChars + limits.reviewHeaderReserveChars }
    : limits;
  let { kept, cuts, reserved } = selectCandidates(groups, detectedLines, sheetLimits);
  // Over the caps, a shorter following text comes before leaving lines out.
  if ((cuts.length > 0 || reserved.cut > 0) && limits.shortFollowingChars < limits.followingChars) {
    for (const candidate of all)
      if (candidate.fullFollowing)
        candidate.following = quoteEvidenceText(
          candidate.fullFollowing,
          limits.shortFollowingChars
        );
    measure();
    ({ kept, cuts, reserved } = selectCandidates(groups, detectedLines, sheetLimits));
    cuts.unshift(`following text cut to ${limits.shortFollowingChars} characters`);
  }
  // Still over with the marked lines alone, theirs goes: the reading's own lines come first.
  if (reserved.cut > 0) {
    for (const candidate of all) if (candidate.auto) delete candidate.following;
    measure();
    ({ kept, cuts, reserved } = selectCandidates(groups, detectedLines, sheetLimits));
    cuts.unshift("following text of the marked lines left out");
  }

  const body = [...kept.heading, ...kept.line, ...reserved.detected].sort(
    (left, right) => left.offset! - right.offset!
  );
  const ordered = [...kept.navigation, ...kept.contents, ...body];
  const sheetLines = ordered.map((candidate, position) => lineOf(candidate, position + 1));
  if (!review)
    return {
      markdownLength: markdown.length,
      nativeKind: input.native?.kind ?? "none",
      lines: sheetLines,
      anchors,
      candidates,
      cuts
    };
  const marked = sheetLines.filter((line) => line.auto);
  const codes = [...new Set((input.detected?.warnings ?? []).slice(0, limits.maxAnchors))];
  return {
    markdownLength: markdown.length,
    nativeKind: input.native?.kind ?? "none",
    lines: sheetLines,
    anchors,
    candidates,
    cuts,
    review: {
      marked: marked.length,
      units: marked.filter((line) => line.auto!.unit).length,
      detectedLines: marked.filter((line) => line.source === "detected").length,
      unmarked: review.unmarked + reserved.cut,
      warnings: codes.slice(0, limits.maxWarningCodes).map(String),
      moreWarnings: Math.max(0, codes.length - limits.maxWarningCodes)
    }
  };
}

const PROPOSAL_KINDS: ReadonlySet<string> = new Set(STRUCTURE_PROPOSAL_KINDS);

/** A detector kind in the answer's terms: an article is a chapter, an unknown one goes by level. */
export function proposalKindOf(kind: string, level: number): StructureProposalKind {
  if (PROPOSAL_KINDS.has(kind)) return kind as StructureProposalKind;
  if (kind === "article") return "chapter";
  return level === 1 ? "section" : "subsection";
}

/**
 * Marks each detected division on a line: the unmarked line of its own title at its exact offset,
 * else the nearest one within `detectedMatchWindowChars`, else a line of its own (source detected,
 * with the detector's title). A division under no
 * heading is always a line of its own. A division deeper than level 3 that is not a unit, or with
 * no position in the Markdown, is left unmarked and counted.
 */
function markDetected(
  groups: Record<CandidateSource, Candidate[]>,
  divisions: readonly EvidenceDetectedDivision[],
  markdown: string,
  pageAt: (offset: number) => number | null,
  limits: StructureProposalLimits
): { lines: Candidate[]; unmarked: number } {
  const pool = SOURCE_ORDER.flatMap((source) => groups[source]).filter(
    (candidate) => candidate.offset !== null
  );
  const sorted = pool.toSorted((left, right) => left.offset! - right.offset!);
  const budget = { comparisons: limits.maxLocateComparisons };
  const lines: Candidate[] = [];
  let unmarked = Math.max(0, divisions.length - limits.maxAnchors);
  for (const division of divisions.slice(0, limits.maxAnchors)) {
    const start = division.markdownStart;
    const depth = Math.round(Number(division.level)) + 1;
    if (
      typeof start !== "number" ||
      !Number.isInteger(start) ||
      start < 0 ||
      start >= markdown.length ||
      !Number.isFinite(depth) ||
      (depth > 3 && !division.isProcessable)
    ) {
      unmarked += 1;
      continue;
    }
    const level = Math.max(1, Math.min(3, depth)) as 1 | 2 | 3;
    const auto: EvidenceAutoMark = {
      level,
      kind: proposalKindOf(String(division.kind), level),
      unit: division.isProcessable === true
    };
    const full = quoteEvidenceText(String(division.title), limits.detectedTitleMaxChars);
    const key = canonicalHeadingText(stripMarkdownMarks(full));
    const title = cutTitleAtWord(full, limits.maxTextChars);
    let found: Candidate | undefined;
    if (!division.untitled) {
      found = key ? nearestSameTitle(sorted, start, key, budget, limits) : undefined;
    }
    if (found) {
      found.auto = auto;
      continue;
    }
    lines.push({
      source: "detected",
      text: /[\p{L}\p{N}]/u.test(title) ? title : "(untitled)",
      ...(title !== full && /[\p{L}\p{N}]/u.test(full) ? { title: full } : {}),
      offset: start,
      ...withPage(pageAt(start)),
      following: division.untitled
        ? quoteEvidenceText(
            markdown.slice(start, start + limits.followingChars * 4),
            limits.followingChars
          )
        : following(markdown, start, limits.followingChars),
      ...(division.untitled ? { untitled: true } : {}),
      auto,
      rank: 0,
      length: 0
    });
  }
  return { lines, unmarked };
}

/**
 * Whether a line carries a detected division's own title: the same once canonical. A merely
 * similar line (a shortened outline entry, a garbled or run-together copy) is not marked: the
 * division gets a line of its own, so its title survives the review.
 */
export function sameDetectedTitle(key: string, text: string): boolean {
  return key.length > 0 && canonicalHeadingText(stripMarkdownMarks(text)) === key;
}

/** A title within `max` characters, cut at a word when it is longer (no ellipsis: it stays a prefix). */
export function cutTitleAtWord(title: string, max: number): string {
  const clean = quoteEvidenceText(title, Number.MAX_SAFE_INTEGER);
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return (space > max / 2 ? cut.slice(0, space) : cut).trim();
}

/**
 * The unmarked line of the division's own title nearest to its offset (at it, else within the
 * match window), lines of a stronger source first at one offset.
 */
function nearestSameTitle(
  sorted: readonly Candidate[],
  offset: number,
  key: string,
  budget: { comparisons: number },
  limits: Pick<StructureProposalLimits, "detectedMatchWindowChars">
): Candidate | undefined {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (sorted[middle]!.offset! < offset - limits.detectedMatchWindowChars) low = middle + 1;
    else high = middle;
  }
  let best: Candidate | undefined;
  for (let at = low; at < sorted.length && budget.comparisons > 0; at += 1) {
    const candidate = sorted[at]!;
    const distance = candidate.offset! - offset;
    if (distance > limits.detectedMatchWindowChars) break;
    budget.comparisons -= 1;
    if (candidate.auto || !sameDetectedTitle(key, candidate.text)) continue;
    if (
      !best ||
      Math.abs(distance) < Math.abs(best.offset! - offset) ||
      (distance === best.offset! - offset &&
        sourceOrder(candidate.source) < sourceOrder(best.source))
    )
      best = candidate;
  }
  return best;
}

function withPage(page: number | null | undefined): { page?: number } {
  return typeof page === "number" && Number.isInteger(page) && page > 0 ? { page } : {};
}

function lineOf(candidate: Candidate, n: number): EvidenceLine {
  return {
    n,
    source: candidate.source,
    text: candidate.text,
    offset: candidate.offset,
    ...(candidate.page !== undefined ? { page: candidate.page } : {}),
    ...(candidate.depth !== undefined ? { depth: candidate.depth } : {}),
    ...(candidate.following ? { following: candidate.following } : {}),
    ...(candidate.count && candidate.count > 1 ? { count: candidate.count } : {}),
    ...(candidate.inContents ? { inContents: true } : {}),
    ...(candidate.also?.length ? { also: candidate.also } : {}),
    ...(candidate.runIn ? { runIn: true } : {}),
    ...(candidate.untitled ? { untitled: true } : {}),
    ...(candidate.title !== undefined ? { title: candidate.title } : {}),
    ...(candidate.auto ? { auto: candidate.auto } : {})
  };
}

const BARE_ORDINAL_GAP = /^\s*$/;

/**
 * Joins each bare number line to the title line right after it (only blank lines between, the
 * title short, not itself a number): the number line takes the joined text and the title's
 * following text. Returns the title candidates it consumed.
 */
function joinOrdinalTitles(
  list: Candidate[],
  markdown: string,
  limits: StructureProposalLimits
): Set<Candidate> {
  const consumed = new Set<Candidate>();
  const ordered = list.toSorted((left, right) => left.offset! - right.offset!);
  for (let index = 0; index + 1 < ordered.length; index += 1) {
    const number = ordered[index]!;
    const title = ordered[index + 1]!;
    if (consumed.has(number) || number.inContents || title.inContents) continue;
    if (!isBareOrdinal(number.text) || isBareOrdinal(title.text)) continue;
    if (title.text.length > limits.plainLineMaxChars) continue;
    const lineEnd = markdown.indexOf("\n", number.offset!);
    if (lineEnd < 0 || !BARE_ORDINAL_GAP.test(markdown.slice(lineEnd, title.offset!))) continue;
    number.text = `${stripMarkdownMarks(number.text)} ${stripMarkdownMarks(title.text)}`;
    if (title.following) number.following = title.following;
    consumed.add(title);
  }
  return consumed;
}

const SOURCE_ORDER: readonly CandidateSource[] = ["navigation", "heading", "line", "contents"];
const sourceOrder = (source: EvidenceSource) =>
  (SOURCE_ORDER as readonly EvidenceSource[]).indexOf(source);

/**
 * One line per place: a heading, line or contents entry at the offset of a stronger line of a
 * similar title (navigation, then heading or line, then contents) is folded into it, which
 * records the other source in `also`.
 */
function mergeSameOffset(
  groups: Record<CandidateSource, Candidate[]>
): Record<CandidateSource, Candidate[]> {
  const byOffset = new Map<number, Candidate[]>();
  for (const source of SOURCE_ORDER)
    for (const candidate of groups[source]) {
      if (candidate.offset === null) continue;
      const list = byOffset.get(candidate.offset) ?? [];
      list.push(candidate);
      byOffset.set(candidate.offset, list);
    }
  const dropped = new Set<Candidate>();
  for (const list of byOffset.values()) {
    if (list.length < 2) continue;
    for (const candidate of list) {
      if (candidate.source === "navigation") continue;
      const key = canonicalHeadingText(stripMarkdownMarks(candidate.text));
      const keeper = list.find(
        (other) =>
          other !== candidate &&
          !dropped.has(other) &&
          sourceOrder(other.source) < sourceOrder(candidate.source) &&
          similarTitle(key, canonicalHeadingText(stripMarkdownMarks(other.text)))
      );
      if (!keeper) continue;
      dropped.add(candidate);
      keeper.also = [...new Set([...(keeper.also ?? []), candidate.source])];
    }
  }
  const keep = (list: Candidate[]) => list.filter((candidate) => !dropped.has(candidate));
  return {
    navigation: keep(groups.navigation),
    heading: keep(groups.heading),
    contents: keep(groups.contents),
    line: keep(groups.line)
  };
}

/**
 * Same title once canonical: equal, similar, equal without spaces (or a footnote number), or one a
 * word-boundary prefix of the other.
 */
function similarTitle(left: string, right: string): boolean {
  if (!left || !right) return false;
  if (left === right || similarCanonicalTitle(left, right)) return true;
  const [leftSquashed, rightSquashed] = [left.replace(/ /g, ""), right.replace(/ /g, "")];
  if (squashedKeys(right).includes(leftSquashed) || squashedKeys(left).includes(rightSquashed))
    return true;
  const [short, long] = left.length <= right.length ? [left, right] : [right, left];
  return long.startsWith(`${short} `);
}

/** Merges identical adjacent candidates of one source into the first, with a count. */
function mergeAdjacent(list: Candidate[], limits: StructureProposalLimits): Candidate[] {
  const output: Candidate[] = [];
  for (const candidate of list) {
    candidate.text = quoteEvidenceText(candidate.text, limits.maxTextChars);
    const last = output.at(-1);
    if (last && last.text === candidate.text) last.count = (last.count ?? 1) + 1;
    else output.push(candidate);
  }
  return output;
}

function pageLookup(blocks: readonly EvidenceBlock[]): (offset: number) => number | null {
  const paged = blocks
    .filter((block) => typeof block.page === "number")
    .toSorted((left, right) => left.markdownStart - right.markdownStart);
  return (offset) => {
    let low = 0;
    let high = paged.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (paged[middle]!.markdownStart <= offset) low = middle + 1;
      else high = middle;
    }
    return low > 0 ? (paged[low - 1]!.page ?? null) : null;
  };
}

/** The Markdown range of a page's blocks. */
function pageRangeLookup(
  blocks: readonly EvidenceBlock[]
): (page: number) => { from: number; to: number } | null {
  const ranges = new Map<number, { from: number; to: number }>();
  for (const block of blocks) {
    if (typeof block.page !== "number") continue;
    const range = ranges.get(block.page);
    if (!range) ranges.set(block.page, { from: block.markdownStart, to: block.markdownEnd + 1 });
    else {
      range.from = Math.min(range.from, block.markdownStart);
      range.to = Math.max(range.to, block.markdownEnd + 1);
    }
  }
  return (page) => ranges.get(page) ?? null;
}

// ---------------------------------------------------------------------------------------------
// Caps

const FLOOR_OF: Record<CandidateSource, keyof StructureProposalLimits> = {
  navigation: "navigationFloor",
  heading: "headingFloor",
  contents: "contentsFloor",
  line: "lineFloor"
};

/** Evenly spaced members of a list, first and last kept. */
function evenSample<T>(items: readonly T[], count: number): T[] {
  if (count >= items.length) return [...items];
  if (count <= 0) return [];
  if (count === 1) return [items[0]!];
  return Array.from(
    { length: count },
    (_, index) => items[Math.round((index * (items.length - 1)) / (count - 1))]!
  );
}

const total = (items: readonly Candidate[]) => items.reduce((sum, item) => sum + item.length, 0);

/**
 * The candidates of one source within a count and a character budget: whole ranks first (shallow
 * headings, strong lines), the first rank that does not fit thinned evenly, deeper ranks left out.
 */
function thin(
  items: readonly Candidate[],
  maxCount: number,
  maxChars: number
): { kept: Candidate[]; note: string | null } {
  if (items.length <= maxCount && total(items) <= maxChars) return { kept: [...items], note: null };
  const ranks = [...new Set(items.map((item) => item.rank))].sort((left, right) => left - right);
  const kept = new Set<Candidate>();
  let count = 0;
  let chars = 0;
  let note = "thinned evenly";
  for (const rank of ranks) {
    const members = items.filter((item) => item.rank === rank);
    const size = total(members);
    if (count + members.length <= maxCount && chars + size <= maxChars) {
      for (const member of members) kept.add(member);
      count += members.length;
      chars += size;
      continue;
    }
    let low = 0;
    let high = Math.min(members.length, maxCount - count);
    while (low < high) {
      const middle = (low + high + 1) >>> 1;
      if (chars + total(evenSample(members, middle)) <= maxChars) low = middle;
      else high = middle - 1;
    }
    for (const member of evenSample(members, low)) kept.add(member);
    if (rank !== ranks.at(-1))
      note = `rank ${rank} thinned evenly, deeper or weaker ranks left out`;
    break;
  }
  return { kept: items.filter((item) => kept.has(item)), note };
}

/**
 * The lines of the sheet: each source first gets its floor (in priority order, within what is
 * left); then each in priority order grows into the rest of the budget, first with its
 * `unitDepthRanks` shallowest ranks only, then with every rank: subsection-depth lines are the
 * first left out.
 */
function selectCandidates(
  allGroups: Record<CandidateSource, Candidate[]>,
  detected: readonly Candidate[],
  limits: StructureProposalLimits
): {
  kept: Record<CandidateSource, Candidate[]>;
  cuts: string[];
  reserved: { detected: Candidate[]; cut: number };
} {
  let lines = limits.maxLines;
  let chars = Math.max(0, limits.maxSheetChars - limits.headerReserveChars);
  // Review mode: the lines the automatic reading chose come first, thinned evenly only when they
  // alone exceed the caps (a hostile detection).
  const marked = [...EVIDENCE_SOURCES.flatMap((source) => allGroups[source]), ...detected]
    .filter((candidate) => candidate.auto)
    .sort((left, right) => left.offset! - right.offset!);
  let low = 0;
  let high = Math.min(marked.length, lines);
  while (low < high) {
    const middle = (low + high + 1) >>> 1;
    if (total(evenSample(marked, middle)) <= chars) low = middle;
    else high = middle - 1;
  }
  const reserved = new Set(evenSample(marked, low));
  lines -= reserved.size;
  chars -= total([...reserved]);
  const groups = {} as Record<CandidateSource, Candidate[]>;
  for (const source of EVIDENCE_SOURCES)
    groups[source] = allGroups[source].filter((candidate) => !candidate.auto);

  const kept = {} as Record<CandidateSource, Candidate[]>;
  for (const source of EVIDENCE_SOURCES) {
    const floor = Math.min(lines, limits[FLOOR_OF[source]]);
    kept[source] = thin(groups[source], floor, chars).kept;
    lines -= kept[source].length;
    chars -= total(kept[source]);
  }
  const notes = {} as Record<CandidateSource, string | null>;
  for (const depth of [limits.unitDepthRanks, Infinity]) {
    for (const source of EVIDENCE_SOURCES) {
      const own = kept[source];
      const ranks = [...new Set(groups[source].map((item) => item.rank))]
        .sort((left, right) => left - right)
        .slice(0, depth);
      const allowed = groups[source].filter((item) => ranks.includes(item.rank));
      const result = thin(allowed, lines + own.length, chars + total(own));
      if (result.kept.length < own.length) continue;
      kept[source] = result.kept;
      notes[source] = result.note;
      lines += own.length - result.kept.length;
      chars += total(own) - total(result.kept);
    }
  }
  const cuts: string[] = [];
  for (const source of EVIDENCE_SOURCES) {
    const free = new Set(kept[source]);
    kept[source] = allGroups[source].filter(
      (candidate) => free.has(candidate) || reserved.has(candidate)
    );
    if (kept[source].length < allGroups[source].length)
      cuts.push(
        `${source}: ${kept[source].length} of ${allGroups[source].length} kept (${notes[source] ?? "thinned evenly"})`
      );
  }
  return {
    kept,
    cuts,
    reserved: {
      detected: detected.filter((candidate) => reserved.has(candidate)),
      cut: marked.length - reserved.size
    }
  };
}
