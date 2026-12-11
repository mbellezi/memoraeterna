import type { DocumentDivisionCandidate, DocumentDivisionKind } from "@app/domain";

import type { ConversionBlock, MarkdownConversionResult } from "../types.js";
import { divisionsFromBookMarkdown } from "./book-markdown.js";
import {
  bookHeadingRole,
  classifyBookHierarchyEntries,
  isGenericChapterMarker
} from "./book-roles.js";
import { classifyEpubBookNodes, type EpubBookLayout, type EpubBookNode } from "./epub.js";
import {
  averageConfidence,
  canonicalHeadingText,
  type CanonicalMarkdownIndex,
  createCanonicalMarkdownIndex,
  foldHeadingText,
  isHeadingBlock,
  parseCanonicalMarkdownHeadings,
  parseRomanNumeral,
  type PdfNavigation,
  type PdfOutlineEntry,
  sectionNumberLevel,
  similarCanonicalTitle,
  stableUuid,
  type StructureDetectionResult
} from "./shared.js";

// ------------------------------------------------------------------------------------------------
// PDF books: the outline when it is structure; otherwise the printed contents and the Markdown.
// ------------------------------------------------------------------------------------------------

/**
 * Cut-offs of the PDF book detector. Each is a structural bound (a count, a size or a share of the
 * book), never fitted to one document; the unit tests pin both sides of every one that decides a
 * result. One constant per rule.
 */
export const PDF_BOOK_LIMITS = {
  // Bounds against hostile input.
  /** Outline entries read from a file; past it the deepest levels are dropped first. */
  maxOutlineEntries: 2_000,
  /** Heading and standalone lines kept as candidates. */
  maxCandidateLines: 8_000,
  /** Characters of a line read before any pattern runs on it. */
  maxLineLength: 240,
  /** Entries read from one printed contents, continuations included. */
  maxContentsEntries: 400,
  /** Contents labels ("Contents", "Sumário") read as the start of a printed contents, at most. */
  maxContentsLabels: 32,
  /** Characters after a contents label that may hold its entries. */
  contentsWindow: 16_000,
  /** Characters of one contents line (a table row) read before it is split. */
  maxContentsLineLength: 1_200,
  /** Pairs of title and line compared in one detection, at most (contents and outline together). */
  maxContentsComparisons: 200_000,
  /** Searches for where a page's text begins, at most (entries the Markdown does not title). */
  maxPageSearches: 64,
  /** Title comparisons of the plain outline reading the final guard measures against, at most. */
  maxPlainOutlineComparisons: 4_000_000,

  // Lines and titles.
  /** A standalone plain line longer than this is prose, never a title. */
  maxTitleLength: 120,
  /** A line of more words is prose: never a title completing an ordinal, never a series member. */
  maxTitleWords: 16,
  /** A line ending in a comma, period or semicolon with this many words is a sentence. */
  minSentenceWords: 6,
  /** Characters of a title read for its number. */
  seriesTitleChars: 80,
  /** Characters of a line read for a contents label. */
  contentsLabelChars: 60,

  // Printed contents.
  /** Lines looked at past an unnumbered contents line for a numbered one that carries it on. */
  contentsPeekLines: 16,
  /** Lines looked at past a heading inside a contents for the entries it continues. */
  contentsHeadingPeekLines: 4,
  /** A contents label past this share of the Markdown lists what precedes it. */
  contentsAtEndShare: 0.75,
  /** Printed contents entries located in the body needed to trust the contents. */
  minContentsMatches: 3,
  /** ...and their share of the entries read. */
  minContentsShare: 0.4,

  // Numbered series.
  /** A numbered series (Lição 1, 2, 3...; I., II., III.) needs at least this many members. */
  minSeriesMembers: 3,
  /** A series starts at 1 or at most at this number (the first marker lost). */
  maxSeriesStart: 2,
  /** Largest step between consecutive numbers of a series (markers the converter lost). */
  maxSeriesStep: 3,
  /** Share of the numbers 1..last that the members found must cover. */
  minSeriesCoverage: 0.6,
  /** Largest roman numeral read as a number. */
  maxRomanValue: 200,
  /** Letters of a series word ("Lição", "Sermon"). */
  minSeriesWordLetters: 2,
  maxSeriesWordLetters: 14,
  /** Median letters of own text a series member needs (a contents set as headings has none). */
  seriesMemberTextFloor: 200,
  /** Share of members whose next text goes on in lowercase above which they cut sentences. */
  maxBrokenMemberShare: 0.5,
  /** Share of plain-line members whose number keeps one distance to their page: page numbers. */
  pageTrackingShare: 0.6,
  /** Markers must spread over at least this share of the text they divide. */
  minSpreadShare: 0.3,

  // Running heads.
  /** A title printed this many times in a row, each close to the previous, is a running head. */
  minRunningHeadRepeats: 3,
  /** ...close: at most this many characters from the previous print. */
  runningHeadWindow: 6_000,

  // Outline.
  /** An outline entry without children holding more than this share of the book lacks the chapter level. */
  dominantShare: 0.5,
  /** ...only when it is the work itself: at most this many body entries beside it. */
  maxWorkBodyEntries: 2,
  /** Markers derived inside an outline entry must start within this share of its range... */
  markerLeadShare: 0.15,
  /** ...or within this many letters of its start. */
  markerLeadFloor: 4_000,
  /** ...and the last marker must lie past this share of the range. */
  markerTailShare: 0.5,
  /** Text before the first outline entry past this share of the letters is read from the Markdown. */
  outlinePrefixShare: 0.5,
  /**
   * ...or, whatever its share, when the Markdown finds at least this many units in it and it holds
   * more than `markerLeadFloor` letters or this share of the book.
   */
  outlinePrefixUnits: 2,
  outlinePrefixMinShare: 0.15,
  /** An outline entry whose title repeats in the outline is looked for this many pages around its page. */
  pageSlack: 2,
  /** A plain (non-heading) line prints an entry's title only this many pages from its corrected page. */
  plainLinePageSlack: 0,
  /** A line's page is read from the block before it only within this many characters of its end. */
  pageAnchorChars: 1_200,
  /** Bare-number entries are page labels only when at least this share of them equal their pages. */
  pageNumberEntryShare: 0.9,
  /** Text blocks of a page whose opening words locate where that page begins. */
  pageStartBlocks: 3,
  /** ...each with at least this many words... */
  pageStartMinWords: 6,
  /** ...of which this many are searched... */
  pageStartWords: 8,
  /** ...read from this many characters. */
  pageStartChars: 160,

  // Text floors, one per rule.
  /** Letters of a part's own text above which that text gets a unit of its own (an epigraph does not). */
  groupTextFloor: 500,
  /** Letters before an outline contents entry above which the contents closes the book. */
  contentsBodyLetters: 200,

  // Final guard.
  /** Units covering less non-matter text than the plain outline reading, by more than this share, fall back to it. */
  coverageMargin: 0.1,
  /**
   * ...as do units that keep less than this share of the letters of any one chapter of the plain
   * reading (one holding more than `groupTextFloor` letters): one lost chapter of many.
   */
  minChapterKeptShare: 0.5,
  /** Confidence of divisions derived from the Markdown or the printed contents. */
  derivedConfidence: 0.74
} as const;

/** A heading line or a short line standing alone between blank lines. */
interface PdfBookLine {
  start: number;
  end: number;
  heading: boolean;
  /** Number of `#` marks; 0 for a plain line. */
  depth: number;
  title: string;
  canonical: string;
  /** Canonical text without spaces nor trailing footnote numbers. */
  key: string;
  block?: ConversionBlock;
}

interface PdfBookText {
  markdown: string;
  lines: PdfBookLine[];
  lineByStart: Map<number, PdfBookLine>;
  lineStarts: number[];
  /** Letters and digits before each line start (one more entry: the total). */
  lettersBefore: number[];
  /** Page of the conversion block at or before an offset, when the blocks carry pages. */
  pageAt: (offset: number) => number | undefined;
  /**
   * Whether that page is the offset's own: the block ends close before it (`pageAnchorChars`) and
   * its text is printed at its offset.
   */
  pageKnown: (offset: number) => boolean;
  /**
   * Later prints of a title printed again and again close together (running heads). Set again
   * once the printed contents are known, from the lines outside them.
   */
  repeats: Set<PdfBookLine>;
}

/** Comparisons left for the whole detection (printed contents and outline placement). */
interface PdfBudget {
  comparisons: number;
}

function scanPdfBookText(markdown: string, blocks: ConversionBlock[]): PdfBookText {
  const limits = PDF_BOOK_LIMITS;
  const blockQueues = new Map<string, ConversionBlock[]>();
  for (const block of blocks) {
    if (!isHeadingBlock(block)) continue;
    const key = squashedTitle(block.text.slice(0, limits.maxLineLength));
    const queue = blockQueues.get(key) ?? [];
    queue.push(block);
    blockQueues.set(key, queue);
  }
  const lineStarts: number[] = [];
  const lineEnds: number[] = [];
  const lettersBefore: number[] = [];
  const blank: boolean[] = [];
  let letters = 0;
  for (let offset = 0; ;) {
    const newline = markdown.indexOf("\n", offset);
    const end = newline < 0 ? markdown.length : newline;
    lineStarts.push(offset);
    lineEnds.push(end);
    lettersBefore.push(letters);
    let lineLetters = 0;
    let visible = false;
    // An HTML comment line (an image placeholder) holds no text.
    const comment = /^\s*<!--.*-->\s*$/.test(markdown.slice(offset, Math.min(end, offset + 200)));
    for (let index = comment ? end : offset; index < end; index += 1) {
      const code = markdown.charCodeAt(index);
      if ((code >= 48 && code <= 57) || ((code | 32) >= 97 && (code | 32) <= 122) || code >= 0xc0)
        lineLetters += 1;
      if (!visible && code > 32 && code !== 0xa0) visible = true;
    }
    letters += lineLetters;
    blank.push(!visible && !comment);
    if (newline < 0) break;
    offset = newline + 1;
  }
  lettersBefore.push(letters);
  const lines: PdfBookLine[] = [];
  for (
    let index = 0;
    index < lineStarts.length && lines.length < limits.maxCandidateLines;
    index += 1
  ) {
    if (blank[index]) continue;
    const start = lineStarts[index]!;
    const end = lineEnds[index]!;
    const raw = markdown.slice(start, Math.min(end, start + limits.maxLineLength));
    const marks = /^(#{1,6})[ \t]/.exec(raw);
    if (!marks) {
      const standalone =
        (index === 0 || blank[index - 1]!) &&
        (index === lineStarts.length - 1 || blank[index + 1]!) &&
        end - start <= limits.maxTitleLength;
      if (!standalone || /^\s*(?:[|!>]|<!--|```|[-*+]\s)/.test(raw)) continue;
    }
    const title = cleanPdfLineTitle(raw);
    const canonical = canonicalHeadingText(title);
    const key = pdfMatchKey(canonical);
    if (!key) continue;
    const block = marks ? blockQueues.get(squashedTitle(title))?.shift() : undefined;
    lines.push({
      start,
      end,
      heading: marks !== null,
      depth: marks?.[1]!.length ?? 0,
      title,
      canonical,
      key,
      ...(block ? { block } : {})
    });
  }
  return {
    markdown,
    lines,
    lineByStart: new Map(lines.map((line) => [line.start, line])),
    lineStarts,
    lettersBefore,
    ...pdfPageLookup(markdown, blocks),
    repeats: pdfRunningHeadRepeats(lines)
  };
}

/**
 * The page of the last block that starts at or before an offset (none when offsets saturate), and
 * whether that block ends close enough before the offset for its page to be the offset's own (the
 * converter may give offsets to the first blocks only: past them that page is stale).
 */
function pdfPageLookup(
  markdown: string,
  blocks: ConversionBlock[]
): Pick<PdfBookText, "pageAt" | "pageKnown"> {
  const paged = blocks
    .filter(
      (block) =>
        block.page !== undefined &&
        block.markdownStart >= 0 &&
        block.markdownStart < markdown.length
    )
    .toSorted((left, right) => left.markdownStart - right.markdownStart);
  const none = { pageAt: () => undefined, pageKnown: () => false };
  if (paged.length === 0) return none;
  // Offsets that saturate (most blocks at one offset) carry no position.
  const last = paged.at(-1)!.markdownStart;
  if (paged.filter((block) => block.markdownStart === last).length * 2 > paged.length) return none;
  const before = (offset: number) => {
    let low = 0;
    let high = paged.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (paged[middle]!.markdownStart <= offset) low = middle + 1;
      else high = middle;
    }
    return low === 0 ? undefined : paged[low - 1];
  };
  // A block is where its offset says only when its text is printed there.
  const squash = (value: string) => canonicalHeadingText(value).replace(/ /g, "");
  const anchored = new Map<ConversionBlock, boolean>();
  const printedAt = (block: ConversionBlock) => {
    let known = anchored.get(block);
    if (known === undefined) {
      const head = squash(block.text.slice(0, 60)).slice(0, 12);
      known =
        head.length > 0 &&
        squash(markdown.slice(block.markdownStart, block.markdownStart + 120)).startsWith(head);
      anchored.set(block, known);
    }
    return known;
  };
  return {
    pageAt: (offset) => before(offset)?.page,
    pageKnown: (offset) => {
      const block = before(offset);
      return (
        block !== undefined &&
        offset <=
          Math.max(block.markdownEnd, block.markdownStart) + PDF_BOOK_LIMITS.pageAnchorChars &&
        printedAt(block)
      );
    }
  };
}

/**
 * Running heads: a title printed again and again, each print close to the previous one. The first
 * heading (else the first print) of each such cluster stays a candidate; the others are repeats. Numbered titles
 * ("Capítulo 3") are grouped by their whole text, so a series is never its own running head.
 */
function pdfRunningHeadRepeats(lines: PdfBookLine[]): Set<PdfBookLine> {
  const limits = PDF_BOOK_LIMITS;
  const groups = new Map<string, PdfBookLine[]>();
  for (const line of lines) {
    const key = pdfSeriesNumber(line.title) ? `#${line.canonical}` : line.key;
    const group = groups.get(key) ?? [];
    group.push(line);
    groups.set(key, group);
  }
  const repeats = new Set<PdfBookLine>();
  for (const group of groups.values()) {
    if (group.length < limits.minRunningHeadRepeats) continue;
    let cluster: PdfBookLine[] = [];
    // The opening is the cluster's first heading, else its first print: a title quoted as a plain
    // line before its own heading never turns that heading into a repeat.
    const close = () => {
      if (cluster.length < limits.minRunningHeadRepeats) return;
      const opening = cluster.find((line) => line.heading) ?? cluster[0];
      for (const line of cluster) if (line !== opening) repeats.add(line);
    };
    for (const line of group) {
      const previous = cluster.at(-1);
      if (previous && line.start - previous.start > limits.runningHeadWindow) {
        close();
        cluster = [];
      }
      cluster.push(line);
    }
    close();
  }
  return repeats;
}

function cleanPdfLineTitle(raw: string): string {
  return raw
    .replace(/^#{1,6}[ \t]+/, "")
    .replace(/[*_]{1,3}/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .replace(/ #+$/, "")
    .trim();
}

function squashedTitle(value: string): string {
  return canonicalHeadingText(value).replace(/ /g, "");
}

/** Canonical text without spaces, a trailing footnote number set aside ("Um apólogo 1"). */
function pdfMatchKey(canonical: string): string {
  const trimmed = /\p{Letter}/u.test(canonical)
    ? canonical.replace(/(?: \d{1,4})+$/, "")
    : canonical;
  return trimmed.replace(/ /g, "");
}

/** Letters and digits in the lines that start in [from, to). */
function pdfLettersBetween(text: PdfBookText, from: number, to: number): number {
  if (to <= from) return 0;
  return (
    text.lettersBefore[pdfLineIndex(text, to)]! - text.lettersBefore[pdfLineIndex(text, from)]!
  );
}

/** Index of the first line that starts at or after the offset. */
function pdfLineIndex(text: PdfBookText, offset: number): number {
  let low = 0;
  let high = text.lineStarts.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (text.lineStarts[middle]! < offset) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** Letters of a line's own text: after its line, before the next offset. */
function pdfOwnLetters(text: PdfBookText, line: { end: number }, next: number): number {
  return pdfLettersBetween(text, line.end + 1, next);
}

/** End of the Markdown line that starts at or contains an offset. */
function pdfLineEnd(markdown: string, offset: number): number {
  const newline = markdown.indexOf("\n", offset);
  return newline < 0 ? markdown.length : newline;
}

/**
 * Where a division's own text begins: after its first line when that line is a title (a heading,
 * a line in capitals, or one printing the division's title); at its start otherwise (an entry
 * whose heading the converter lost, placed where its page begins on a paragraph of its text).
 */
function pdfBodyStart(text: PdfBookText, start: number, title: string): number {
  const line = text.lineByStart.get(start);
  if (!line) return start;
  if (line.heading || isPdfTitleLine(line)) return pdfLineEnd(text.markdown, start) + 1;
  const canonical = canonicalHeadingText(title.slice(0, PDF_BOOK_LIMITS.maxLineLength));
  const entry = { canonical, key: pdfMatchKey(canonical), depth: 0 };
  return pdfContentsEntryMatches(entry, line) ? pdfLineEnd(text.markdown, start) + 1 : start;
}

// ------------------------------------------------------------------------------------------------
// Lexicon: contents labels, front and back matter by whole title, structural roles, ordinals.
// ------------------------------------------------------------------------------------------------

/** A comma-separated list of phrases (patterns are built from lists, one short line each). */
function phrases(...lists: string[]): string[] {
  return lists
    .join(",")
    .split(",")
    .map((phrase) => phrase.trim())
    .filter(Boolean);
}

function wordSet(...lists: string[]): Set<string> {
  return new Set(lists.join(" ").split(/\s+/).filter(Boolean));
}

/** Contents labels, read on the title with its spaces removed. */
export const PDF_CONTENTS_LABELS = phrases(
  "contents, table of contents, tabela de conteudo, tabela de conteudos, conteudo, conteudos",
  "sumario, indice, indice geral, indice general, sommaire, sommario, table des matieres, matieres",
  "contenido, contenidos, tabla de contenido, tabla de contenidos, inhalt, inhaltsverzeichnis",
  "indice dei contenuti, chapters, book chapters, capitulos, chapitres"
);

const PDF_CONTENTS_LABEL = new RegExp(
  `^(?:${PDF_CONTENTS_LABELS.map((label) => label.replace(/ /g, "")).join("|")})$`
);

function isPdfContentsLabel(title: string): boolean {
  return PDF_CONTENTS_LABEL.test(
    squashedTitle(pdfDisplayTitle(title.slice(0, PDF_BOOK_LIMITS.contentsLabelChars)))
  );
}

/** Front matter, by whole canonical title (an edition qualifier aside). */
export const PDF_FRONT_MATTER_TITLES = phrases(
  "cover, capa, couverture, copertina, umschlag, page de couverture, back cover",
  "title page, title, titulo, titre, titel, titolo, half title, folha de rosto, pagina de titulo",
  "copyright, copyright page, direitos autorais, credits, credit, creditos",
  "ficha catalografica, ficha tecnica, dados internacionais de catalogacao na publicacao",
  "dedication, dedicatoria, epigraph, epigrafe, epistle dedicatory, epistola dedicatoria",
  "list of illustrations, illustrations tables and diagrams, list of figures, list of tables",
  "lista de ilustracoes, lista de figuras, lista de tabelas, lista de quadros",
  "preface, prefacio, prefacao, foreword, avant propos, premessa, presentation, apresentacao",
  "presentacion, prologue, prologo, proemio, introduction, introducao, introduccion, introduzione",
  "einleitung, explanatory note, nota explicativa, nota previa, nota preliminar, introductory note",
  "nota introdutoria, note liminaire, advertencia, avertissement, ao leitor, aos leitores",
  "to the reader, al lector, au lecteur, front matter, elementos pre textuais, paginas iniciales",
  "editor s note, editors note, publisher s note, translator s note, nota do editor",
  "nota da editora, nota do tradutor, nota da tradutora, nota del editor, nota del traductor",
  "note de l editeur, note de l editrice, note du traducteur, note de l traducteur",
  "executive summary, resumo executivo, sumario executivo, resumen ejecutivo, synthese",
  "abbreviations, acronyms, list of abbreviations, list of acronyms, abbreviations and acronyms",
  "acronyms and abbreviations, siglas, acronimos, abreviaturas, lista de siglas",
  "lista de abreviaturas, siglas e abreviaturas, lista de siglas e abreviaturas",
  // An event's committees, by their role or by the event's dated name ("ABC 2023 Committees").
  "(?:program|programme|organizing|organising|scientific|steering|advisory|review) committees?",
  "(?:[a-z0-9]+ )*[a-z]*[0-9][a-z0-9]* committees?, committees",
  "(?:workshop|conference|symposium) (?:program|programme), cronologia, chronology"
);

/** Back matter, by whole canonical title. A conclusion is never one: it closes the work itself. */
export const PDF_BACK_MATTER_TITLES = phrases(
  "afterword, posfacio, postface, epilogue, epilogo, errata",
  "acknowledgements, acknowledgments, acknowledgement, acknowledgment",
  "agradecimentos, agradecimento, agradecimientos, remerciements",
  "bibliography, bibliografia, bibliographie, bibliografia consultada, selected bibliography",
  "references, referencias, referencias bibliograficas, works cited, obras citadas",
  "sources, fontes, fuentes, notes, notas, endnotes, footnotes, biographical notes",
  "notas biograficas, glossary, glossario, glosario, glossaire, index, indice remissivo",
  "indice onomastico, indice analitico, index of names, subject index, general index",
  "about the author, about the authors, about the editor, about the editors",
  "about the contributors, notes on contributors, notes on the contributors",
  "list of contributors, contributors, authors, autores, auteurs, colaboradores",
  "sobre (?:a|as|o|os) (?:autor(?:a|as|es)?|organizador(?:a|as|es)?|editor(?:a|as|es)?)",
  "sobre (?:a|as|o|os) (?:tradutor(?:a|as|es)?|obra|livro), sobre os colaboradores",
  "about the book, about the work, about this edition, about this digital edition",
  "about the publisher, sobre esta edicao, a propos de cette edition, acerca de esta edicion",
  "biographical sketch, biographical note, biographical study, nota biografica",
  "estudo biografico, notice biographique, also by, by the same author, by the same writer",
  "other books by, other titles, outras obras, do mesmo autor, colophon, colofao",
  "other titles in this series, also available, also published, outros titulos",
  "titulos lancados, titulos publicados, numeros publicados",
  "(?:selected|further|suggested|recommended|additional) (?:readings?|references|bibliography)",
  "(?:selected|further|suggested|recommended|additional) (?:web ?sites?|videos?|resources)",
  "(?:selected|further|suggested|recommended|additional) (?:sources|films)(?: and [a-z]+)*",
  "(?:selected|suggested|recommended) (?:readings?|web ?sites?|videos?)(?: and [a-z]+)+",
  "leituras recomendadas, leituras sugeridas, leituras complementares, lecturas recomendadas",
  "definitions of terms, definition of terms, definicao de termos, definicoes de termos",
  "licence, license, licenca, licencia, contracapa, quarta capa",
  "project gutenberg, the project gutenberg, e mail sign up, email sign up",
  "conheca outros titulos, informacoes sobre os proximos lancamentos, saiba mais",
  "fourth way centers, centros do quarto caminho"
);

/** "Preface to the second edition", "Prólogo (da 1ª edição)", "Foreword by Jane Doe". */
const PDF_MATTER_QUALIFIER =
  "(?:(?: [a-z0-9]+){1,3} (?:edition|edicao|edicion|edizione)| (?:by|por|par) [a-z][a-z ]{0,80})?";
const PDF_FRONT_MATTER = new RegExp(
  `^(?:${PDF_FRONT_MATTER_TITLES.join("|")})${PDF_MATTER_QUALIFIER}$`
);
const PDF_BACK_MATTER = new RegExp(
  `^(?:${PDF_BACK_MATTER_TITLES.join("|")})${PDF_MATTER_QUALIFIER}$`
);

/**
 * Back matter that closes the book, never a unit's own section: only such a heading, printed
 * after the last unit's start, ends that unit.
 */
export const PDF_CLOSING_TITLES = phrases(
  "index, indice remissivo, indice onomastico, indice analitico, index of names, subject index",
  "general index, bibliography, bibliografia, bibliographie, selected bibliography, references",
  "referencias, referencias bibliograficas, works cited, obras citadas, sources, fontes, fuentes",
  "glossary, glossario, glosario, glossaire, notes, notas, endnotes, about the author",
  "about the authors, sobre o autor, sobre a autora, sobre os autores, colophon, colofao",
  "also by, by the same author, other titles, outras obras, do mesmo autor, licence, license",
  "other titles in this series, also available, also published, outros titulos",
  "titulos lancados, titulos publicados, numeros publicados",
  "acknowledgements, acknowledgments, agradecimentos, e mail sign up, email sign up"
);
const PDF_CLOSING = new RegExp(`^(?:${PDF_CLOSING_TITLES.join("|")})$`);

/** A unit's own references or notes ("Referencias", "Notes"): the whole heading is that name. */
const PDF_UNIT_REFERENCES = new RegExp(
  `^(?:${phrases(
    "references, reference, bibliography, works cited, notes, endnotes, sources, referencias",
    "referencia, referencias bibliograficas, bibliografia, bibliografia consultada, notas",
    "fontes, fuentes"
  ).join("|")})$`
);

/** Acknowledgements printed before the body are front matter. */
const PDF_ACKNOWLEDGEMENTS =
  /^(?:acknowledg(?:e)?ments?|agradecimentos?|agradecimientos?|remerciements)$/;

const PDF_PART_WORDS = wordSet("part parte partie teil livro libro book tomo");
const PDF_CHAPTER_WORDS = wordSet(
  "chapter chap capitulo cap chapitre capitolo kapitel stanza estancia strophe strofe"
);
const PDF_ACT_WORDS = wordSet("act acto ato acte atto akt aufzug");
const PDF_SCENE_WORDS = wordSet("scene cena scena escena szene auftritt");
/** Words a leading ordinal may name ("1ª Parte", "Primeira Parte", "Second Book"). */
const PDF_DIVISION_WORDS = new Set([
  ...PDF_PART_WORDS,
  ...PDF_CHAPTER_WORDS,
  ...PDF_ACT_WORDS,
  ...PDF_SCENE_WORDS,
  ...wordSet(
    "lesson licao leccion lecon unit unidade unidad sermon sermao sermo carta letter canto"
  )
]);

/** Number words 1..19 in each list's order (cardinals and ordinals; en, pt, es, fr). */
const PDF_UNIT_NUMBER_LISTS = [
  "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen",
  "um dois tres quatro cinco seis sete oito nove dez onze doze treze catorze quinze",
  "uma duas",
  "uno dos tres cuatro cinco seis siete ocho nueve diez once doce trece catorce quince",
  "un deux trois quatre cinq six sept huit neuf dix onze douze treize quatorze quinze",
  "first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth",
  "primeiro segundo terceiro quarto quinto sexto setimo oitavo nono decimo",
  "primeira segunda terceira quarta quinta sexta setima oitava nona decima",
  "primero segundo tercero cuarto quinto sexto septimo octavo noveno decimo",
  "primera segunda tercera cuarta quinta sexta septima octava novena decima",
  "premier deuxieme troisieme quatrieme cinquieme sixieme septieme huitieme neuvieme dixieme"
];
/** Number words 16..19 and the teen ordinals, from 16 and 13 on. */
const PDF_TEEN_NUMBER_LISTS: Array<[from: number, list: string]> = [
  [16, "sixteen seventeen eighteen nineteen"],
  [16, "dezesseis dezessete dezoito dezenove"],
  [16, "dezasseis dezassete dezoito dezanove"],
  [16, "dieciseis diecisiete dieciocho diecinueve"],
  [13, "thirteenth fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth"],
  [14, "quatorze"]
];
/** Tens in each list's order from 20 (and the words that make a ten of 10: "decimo primeiro"). */
const PDF_TENS_NUMBER_LISTS = [
  "twenty thirty forty fifty sixty seventy eighty ninety",
  "vinte trinta quarenta cinquenta sessenta setenta oitenta noventa",
  "veinte treinta cuarenta cincuenta sesenta setenta ochenta noventa",
  "vingt trente quarante cinquante soixante",
  "twentieth thirtieth fortieth fiftieth sixtieth seventieth eightieth ninetieth",
  "vigesimo trigesimo quadragesimo quinquagesimo sexagesimo septuagesimo octogesimo nonagesimo",
  "vigesima trigesima quadragesima quinquagesima sexagesima septuagesima octogesima nonagesima"
];

const PDF_UNIT_NUMBERS = new Map<string, number>([
  ...PDF_UNIT_NUMBER_LISTS.flatMap((list) =>
    list.split(" ").map((word, index) => [word, index + 1] as const)
  ),
  ...PDF_TEEN_NUMBER_LISTS.flatMap(([from, list]) =>
    list.split(" ").map((word, index) => [word, from + index] as const)
  )
]);
const PDF_TENS_NUMBERS = new Map<string, number>([
  ...PDF_TENS_NUMBER_LISTS.flatMap((list) =>
    list.split(" ").map((word, index) => [word, (index + 2) * 10] as const)
  ),
  ...["decimo", "decima", "dix"].map((word) => [word, 10] as const)
]);
const PDF_NUMBER_CONNECTORS = wordSet("e y and et");

/**
 * The book lexicon for PDF books. Front and back matter only by the whole title (an edition
 * qualifier aside): "Notes from Underground", "Credit Risk Management" or "Introdução à Economia"
 * are chapters. Parts, chapters, acts, scenes and appendices by their opening words. Where the
 * matter stands decides its kind later: front matter only before the first unit, back matter only
 * after the last.
 */
export function pdfBookHeadingRole(title: string): DocumentDivisionKind | "unknown" {
  const bounded = pdfDisplayTitle(title.slice(0, PDF_BOOK_LIMITS.maxLineLength));
  if (isPdfContentsLabel(bounded)) return "frontmatter";
  const structural = pdfStructuralRole(bounded);
  if (structural !== "unknown") return structural;
  const canonical = canonicalHeadingText(bounded);
  if (PDF_FRONT_MATTER.test(canonical)) return "frontmatter";
  if (PDF_BACK_MATTER.test(canonical)) return "backmatter";
  return "unknown";
}

function pdfStructuralRole(title: string): DocumentDivisionKind | "unknown" {
  const shared = bookHeadingRole(title);
  if (shared === "part" || shared === "appendix") return shared;
  const number = pdfSeriesNumber(title);
  if (number?.word) {
    if (PDF_PART_WORDS.has(number.word)) return "part";
    if (PDF_CHAPTER_WORDS.has(number.word) || PDF_ACT_WORDS.has(number.word)) return "chapter";
    if (PDF_SCENE_WORDS.has(number.word)) return "subsection";
  }
  // "1 - Title", "IV: Title". A roman numeral followed by a plain word ("I Remember") is no role.
  if (/^\s*(?:\d{1,3}|[ivxlcdm]+)\s*[-–—:]\s*\S/i.test(foldHeadingText(title))) return "chapter";
  return "unknown";
}

interface PdfSeriesNumber {
  word: string;
  value: number;
  roman: boolean;
  /** Words after the number. */
  rest: number;
}

function readPdfNumberToken(
  token: string | undefined,
  indicator: boolean
): { value: number; roman: boolean } | null {
  if (!token) return null;
  const arabic = /^(\d{1,3})([oa]?)$/.exec(token);
  if (arabic && (arabic[2] === "" || indicator)) {
    const value = Number(arabic[1]);
    return value > 0 ? { value, roman: false } : null;
  }
  if (
    token.length <= 8 &&
    /^m{0,3}(?:cm|cd|d?c{0,3})(?:xc|xl|l?x{0,3})(?:ix|iv|v?i{0,3})$/.test(token)
  ) {
    const value = parseRomanNumeral(token);
    return value !== null && value <= PDF_BOOK_LIMITS.maxRomanValue ? { value, roman: true } : null;
  }
  return null;
}

/** A number spelled in words from tokens[from]: "five", "vinte e um", "twenty first", "decimo segundo". */
function readPdfNumberWords(
  tokens: string[],
  from: number
): { value: number; used: number } | null {
  const first = tokens[from];
  if (!first) return null;
  const tens = PDF_TENS_NUMBERS.get(first);
  if (tens !== undefined) {
    let cursor = from + 1;
    if (PDF_NUMBER_CONNECTORS.has(tokens[cursor] ?? "")) cursor += 1;
    const unit = PDF_UNIT_NUMBERS.get(tokens[cursor] ?? "");
    if (unit !== undefined && unit < 10) return { value: tens + unit, used: cursor - from + 1 };
    return { value: tens, used: 1 };
  }
  const unit = PDF_UNIT_NUMBERS.get(first);
  return unit === undefined ? null : { value: unit, used: 1 };
}

/**
 * The number a heading opens a series with: "I. Introduction", "12 - Title", "VII", "Lição 3",
 * "SERMON IV", "Theme one", "Chapter the First", "Capítulo 1º", "1ª Parte", "Primeira Parte",
 * "Chapter Twenty-One". A decimal number ("1.2") is a section, never a series member; a bare
 * roman numeral counts only in capitals, alone or before punctuation ("I Remember" and "Vi uma
 * estrela" are no numbers); "§ 3" is a paragraph sign.
 */
function pdfSeriesNumber(title: string): PdfSeriesNumber | null {
  const limits = PDF_BOOK_LIMITS;
  const raw = title.slice(0, limits.seriesTitleChars);
  const folded = foldHeadingText(raw);
  if (/^\s*\d+\s*\.\s*\d/.test(folded) || /^\s*§/.test(raw)) return null;
  const tokens = canonicalHeadingText(folded).split(" ").filter(Boolean);
  if (tokens.length === 0) return null;
  const indicator = /\d\s?[ºª]/.test(raw);
  const lead = readPdfNumberToken(tokens[0], indicator);
  if (lead) {
    const next = tokens[1];
    if (next && PDF_DIVISION_WORDS.has(next))
      return { word: next, ...lead, rest: tokens.length - 2 };
    if (lead.roman && !/^\s*[IVXLCDM]{1,8}\s*(?:[.):\-–—]|$)/.test(raw)) return null;
    return { word: "", ...lead, rest: tokens.length - 1 };
  }
  const spelled = readPdfNumberWords(tokens, 0);
  if (spelled) {
    const next = tokens[spelled.used];
    return next && PDF_DIVISION_WORDS.has(next)
      ? { word: next, value: spelled.value, roman: false, rest: tokens.length - spelled.used - 1 }
      : null;
  }
  const word = tokens[0]!;
  if (
    tokens.length < 2 ||
    word.length < limits.minSeriesWordLetters ||
    word.length > limits.maxSeriesWordLetters ||
    !/^\p{Letter}+$/u.test(word)
  )
    return null;
  const at = tokens[1] === "the" && tokens.length > 2 ? 2 : 1;
  const numbered = readPdfNumberToken(tokens[at], indicator);
  if (numbered) return { word, ...numbered, rest: tokens.length - at - 1 };
  const words = readPdfNumberWords(tokens, at);
  return words
    ? { word, value: words.value, roman: false, rest: tokens.length - at - words.used }
    : null;
}

/** A title that is nothing but an ordinal: "1", "IV.", "Capítulo 3", "Chapter the First". */
function isPdfBareOrdinal(title: string): boolean {
  return pdfSeriesNumber(title)?.rest === 0;
}

/**
 * A numbered line that reads as a sentence: a footnote ("1 Cf. Fulano, op. cit., p. 1."), a
 * dated line ("3 de janeiro de 1860"), or a long line ending in punctuation.
 */
function isPdfSentenceLike(title: string, number: PdfSeriesNumber): boolean {
  const limits = PDF_BOOK_LIMITS;
  const raw = title.slice(0, limits.maxLineLength).trim();
  if (/\b(?:pp?\.\s?\d|op\.\s?cit|ibid|cf\.|apud\b|et al\.)/i.test(raw)) return true;
  if (number.word === "" && /^[\divxlcdmIVXLCDM]+[.)]?\s+\p{Ll}/u.test(raw)) return true;
  const words = raw.split(/\s+/);
  if (words.length > limits.maxTitleWords) return true;
  // A sentence ends in punctuation after a long word ("anterior."), never after an abbreviation
  // ("Cia. Ltda."); a title set in capitals is no sentence.
  return (
    words.length >= limits.minSentenceWords &&
    raw !== raw.toUpperCase() &&
    /[.,;]$/.test(raw) &&
    words.at(-1)!.replace(/\P{Letter}/gu, "").length >= 5
  );
}

// ------------------------------------------------------------------------------------------------
// Numbered series.
// ------------------------------------------------------------------------------------------------

interface PdfSeriesRun {
  word: string;
  roman: boolean;
  members: Array<{ line: PdfBookLine; value: number }>;
}

interface PdfSeries {
  /** The members of the series that divides the text into units. */
  lines: PdfBookLine[];
  /** Members of a part series around it ("Livro 1, 2, 3" over "Capítulo 1..30"). */
  parts: PdfBookLine[];
  /** Members of finer series inside its units (continuously numbered exercises). */
  nested: PdfBookLine[];
}

/**
 * The numbered series of headings (1, 2, 3... with the same series word) that divides the text.
 * A run whose members hold no text (a contents page set as headings), whose members cut sentences
 * (page numbers left in the text) or whose numbers keep one distance to their pages is no series;
 * a word whose numbering restarts in several runs (scenes inside acts) numbers subdivisions. Of
 * competing series a worded one outranks a bare one, the one that contains another outranks it
 * (the finer one nests as sections), then the longer; a part series groups the others.
 */
function findPdfHeadingSeries(
  text: PdfBookText,
  candidates: PdfBookLine[],
  from = 0,
  to = text.markdown.length
): PdfSeries {
  const limits = PDF_BOOK_LIMITS;
  const numbered: Array<{ line: PdfBookLine; number: PdfSeriesNumber; key: string }> = [];
  // Heading depths each numbering is printed at: one printed at two depths (chapters "## 1" over
  // items "### 1") is two numberings, plain lines going with the shallowest.
  const depths = new Map<string, Set<number>>();
  for (const line of candidates) {
    if (line.start < from || line.start >= to || text.repeats.has(line)) continue;
    const number = pdfSeriesNumber(line.title);
    if (!number || isPdfSentenceLike(line.title, number)) continue;
    const key = `${number.word}|${number.roman ? "roman" : "arabic"}`;
    numbered.push({ line, number, key });
    const set = depths.get(key) ?? new Set<number>();
    if (line.heading) set.add(line.depth);
    depths.set(key, set);
  }
  const runs = new Map<string, PdfSeriesRun[]>();
  for (const { line, number, key: numbering } of numbered) {
    const levels = depths.get(numbering)!;
    const depth = line.heading ? line.depth : Math.min(...levels, 6);
    const key = levels.size > 1 ? `${numbering}|${depth}` : numbering;
    const keyRuns = runs.get(key) ?? [];
    runs.set(key, keyRuns);
    const run = keyRuns.at(-1);
    const last = run?.members.at(-1);
    if (last && number.value > last.value && number.value - last.value <= limits.maxSeriesStep)
      run!.members.push({ line, value: number.value });
    else if (number.value <= limits.maxSeriesStart && (!last || number.value <= last.value))
      keyRuns.push({
        word: number.word,
        roman: number.roman,
        members: [{ line, value: number.value }]
      });
  }
  const spread = (run: PdfSeriesRun) =>
    (run.members.at(-1)!.line.start - run.members[0]!.line.start) / Math.max(1, to - from);
  const valid: PdfSeriesRun[] = [];
  for (const keyRuns of runs.values()) {
    // Numbering that restarts inside a run (a second "1" between its members) numbers items
    // nested in its members: that run mixes two levels and is no series.
    const interleaved = (run: PdfSeriesRun) =>
      keyRuns.some(
        (other) =>
          other !== run &&
          other.members.length >= 2 &&
          other.members[0]!.line.start > run.members[0]!.line.start &&
          other.members[0]!.line.start < run.members.at(-1)!.line.start
      );
    const sturdy = keyRuns.filter(
      (run) =>
        run.members.length >= limits.minSeriesMembers &&
        run.members[0]!.value <= limits.maxSeriesStart &&
        run.members.length >= limits.minSeriesCoverage * run.members.at(-1)!.value &&
        !interleaved(run) &&
        pdfSeriesHoldsText(text, run)
    );
    if (sturdy.length !== 1) continue;
    const run = sturdy[0]!;
    if (spread(run) < limits.minSpreadShare) continue;
    if (pdfSeriesCutsSentences(text, run) || pdfSeriesTracksPages(text, run)) continue;
    valid.push(run);
  }
  const isPart = (run: PdfSeriesRun) => PDF_PART_WORDS.has(run.word);
  // A finer series that starts inside another and has at least as many members nests in it.
  const nestedIn = (inner: PdfSeriesRun, outer: PdfSeriesRun) =>
    outer.members[0]!.line.start < inner.members[0]!.line.start &&
    inner.members.length >= outer.members.length;
  const better = (left: PdfSeriesRun, right: PdfSeriesRun) => {
    if ((left.word !== "") !== (right.word !== "")) return left.word !== "";
    if (isPart(left) !== isPart(right)) return !isPart(left);
    if (nestedIn(right, left)) return true;
    if (nestedIn(left, right)) return false;
    if (left.members.length !== right.members.length)
      return left.members.length > right.members.length;
    return spread(left) > spread(right);
  };
  let best: PdfSeriesRun | undefined;
  for (const run of valid) if (!best || better(run, best)) best = run;
  if (!best) return { lines: [], parts: [], nested: [] };
  const chosen = best;
  const others = valid.filter((run) => run !== chosen);
  return {
    lines: chosen.members.map((member) => member.line),
    parts: isPart(chosen)
      ? []
      : others.filter(isPart).flatMap((run) => run.members.map((member) => member.line)),
    nested: others
      .filter((run) => !isPart(run) && nestedIn(run, chosen))
      .flatMap((run) => run.members.map((member) => member.line))
  };
}

/**
 * The median member holds text of its own (a contents set as headings does not); in a series of
 * bare numbers ("1", "IV.") every member before the last does (numbered list items do not).
 */
function pdfSeriesHoldsText(text: PdfBookText, run: PdfSeriesRun): boolean {
  const own = run.members
    .slice(0, -1)
    .map((member, index) => pdfOwnLetters(text, member.line, run.members[index + 1]!.line.start))
    .toSorted((left, right) => left - right);
  const floor = PDF_BOOK_LIMITS.seriesMemberTextFloor;
  if (own.length === 0) return false;
  return run.word === "" ? own[0]! >= floor : own[own.length >> 1]! >= floor;
}

/** Most members are followed by text going on in lowercase: page numbers cutting sentences. */
function pdfSeriesCutsSentences(text: PdfBookText, run: PdfSeriesRun): boolean {
  const broken = run.members.filter((member) => {
    const after = text.markdown
      .slice(member.line.end, member.line.end + 200)
      .replace(/<!--[^>]{0,80}-->/g, " ");
    const letter = /\p{Letter}/u.exec(after);
    return letter !== null && /\p{Ll}/u.test(letter[0]);
  }).length;
  return broken > PDF_BOOK_LIMITS.maxBrokenMemberShare * run.members.length;
}

/** Plain-line members whose numbers keep one distance to their pages: printed page numbers. */
function pdfSeriesTracksPages(text: PdfBookText, run: PdfSeriesRun): boolean {
  const distances = new Map<number, number>();
  let paged = 0;
  for (const member of run.members) {
    if (member.line.heading) continue;
    const page = text.pageAt(member.line.start);
    if (page === undefined) continue;
    paged += 1;
    const distance = member.value - page;
    distances.set(distance, (distances.get(distance) ?? 0) + 1);
  }
  if (paged < PDF_BOOK_LIMITS.minSeriesMembers) return false;
  return Math.max(...distances.values()) >= PDF_BOOK_LIMITS.pageTrackingShare * paged;
}

// ------------------------------------------------------------------------------------------------
// Printed contents.
// ------------------------------------------------------------------------------------------------

interface PdfContentsEntry {
  canonical: string;
  key: string;
  /** Depth of a decimal number ("2.1" is 1), 0 otherwise. */
  depth: number;
}

/** A contents label with the entries printed after it (continuations under later labels included). */
interface PdfContentsBlock {
  label: PdfBookLine;
  end: number;
  entries: PdfContentsEntry[];
}

interface PdfContentsMatch extends PdfContentsBlock {
  /** Body lines located, in order, with the entry each one matched. */
  matches: Array<{ line: PdfBookLine; entry: PdfContentsEntry }>;
}

/**
 * The printed contents of the book: labels read once, left to right; a label inside or right
 * after the entries of an earlier one continues it ("CONTENTS" on every page) and is never read on
 * its own. Entries and labels are capped.
 */
function readPdfContentsBlocks(text: PdfBookText): PdfContentsBlock[] {
  const limits = PDF_BOOK_LIMITS;
  const labels = text.lines.filter((line) => isPdfContentsLabel(line.title));
  const blocks: PdfContentsBlock[] = [];
  for (let index = 0; index < labels.length && blocks.length < limits.maxContentsLabels;) {
    const label = labels[index]!;
    const read = readPdfContentsEntries(text.markdown, label.end, limits.maxContentsEntries);
    let next = index + 1;
    for (; next < labels.length; next += 1) {
      const continued = labels[next]!;
      if (continued.start > read.end + limits.maxContentsLineLength) break;
      if (continued.start <= read.end || read.entries.length >= limits.maxContentsEntries) continue;
      const more = readPdfContentsEntries(
        text.markdown,
        continued.end,
        limits.maxContentsEntries - read.entries.length
      );
      read.entries.push(...more.entries);
      read.end = Math.max(read.end, more.end);
    }
    blocks.push({ label, end: read.end, entries: read.entries });
    index = next;
  }
  return blocks;
}

/** Lines printed inside a contents (after its label, up to its last entry). */
function pdfInsideContents(blocks: PdfContentsBlock[]): (line: PdfBookLine) => boolean {
  const ranges = blocks
    .filter((block) => block.entries.length >= PDF_BOOK_LIMITS.minContentsMatches)
    .map((block) => [block.label.start, block.end] as const);
  return (line) => ranges.some(([start, end]) => line.start > start && line.start <= end);
}

/** The printed contents whose entries locate, in order, the most body lines. */
function findPdfContents(
  text: PdfBookText,
  blocks: PdfContentsBlock[],
  budget: PdfBudget
): PdfContentsMatch | null {
  const limits = PDF_BOOK_LIMITS;
  let best: PdfContentsMatch | null = null;
  for (const block of blocks) {
    if (block.entries.length < limits.minContentsMatches) continue;
    const atEnd = block.label.start > text.markdown.length * limits.contentsAtEndShare;
    const candidates = text.lines.filter((line) =>
      atEnd ? line.start < block.label.start : line.start > block.end
    );
    const matches = matchPdfContents(block.entries, candidates, budget, {
      repeats: text.repeats
    });
    if (matches.length < limits.minContentsMatches) continue;
    if (matches.length < limits.minContentsShare * block.entries.length) continue;
    const span = atEnd
      ? block.label.start - matches[0]!.line.start
      : text.markdown.length - block.end;
    if (matches.at(-1)!.line.start - matches[0]!.line.start < limits.minSpreadShare * span)
      continue;
    if (!best || matches.length > best.matches.length) best = { ...block, matches };
  }
  return best;
}

/**
 * Reads the entries printed after a contents label: table rows, list items, lines with leader
 * dots or page numbers, short lines and the headings a table continues after. Page numbers and
 * leaders are set aside; text after a leader and its page number starts the next entry.
 */
function readPdfContentsEntries(
  markdown: string,
  from: number,
  cap: number
): { entries: PdfContentsEntry[]; end: number } {
  const limits = PDF_BOOK_LIMITS;
  const windowEnd = Math.min(markdown.length, from + limits.contentsWindow);
  const entries: PdfContentsEntry[] = [];
  let end = from;
  let offset = from + 1;
  const nextLine = (start: number) => {
    const newline = markdown.indexOf("\n", start);
    const lineEnd = newline < 0 || newline > windowEnd ? windowEnd : newline;
    return {
      lineEnd,
      raw: markdown.slice(start, Math.min(lineEnd, start + limits.maxContentsLineLength))
    };
  };
  const isItem = (raw: string) =>
    /^\s*\|/.test(raw) || /(?:\.\s?){3,}|…|_{3,}/.test(raw.slice(0, limits.maxLineLength));
  const isNumbered = (trimmed: string) => isItem(trimmed) || /\s\d{1,4}$/.test(trimmed.slice(-6));
  const nextFilled = (start: number) => {
    for (
      let peek = start, step = 0;
      step < limits.contentsPeekLines && peek < windowEnd;
      step += 1
    ) {
      const line = nextLine(peek);
      const trimmed = line.raw.trim();
      if (trimmed && !/^<!--.*-->$/.test(trimmed) && /[\p{L}\p{N}]/u.test(trimmed)) return trimmed;
      peek = line.lineEnd + 1;
    }
    return "";
  };
  let table: boolean | undefined;
  let numbered = false;
  while (offset < windowEnd && entries.length < cap) {
    const { lineEnd, raw } = nextLine(offset);
    const trimmed = raw.trim();
    // Image placeholders between the pages of a contents table, and bullets or rules standing
    // alone, are blank lines here.
    if (trimmed && !/^<!--.*-->$/.test(trimmed) && /[\p{L}\p{N}]/u.test(trimmed)) {
      const row = trimmed.startsWith("|");
      // Contents printed as a table end with the table (a lone page number aside).
      if (table === true && !row && !/^#{1,6}[ \t]/.test(trimmed) && !/^\d{1,4}$/.test(trimmed))
        break;
      if (/^#{1,6}[ \t]/.test(trimmed)) {
        // A heading belongs to the contents only when the contents go on right after it.
        let peek = lineEnd + 1;
        let following = "";
        for (
          let step = 0;
          step < limits.contentsHeadingPeekLines && peek < windowEnd && !following;
          step += 1
        ) {
          const line = nextLine(peek);
          following = line.raw.trim();
          peek = line.lineEnd + 1;
        }
        if (!isItem(following) || isPdfContentsLabel(cleanPdfLineTitle(trimmed))) break;
      } else if (
        !isItem(trimmed) &&
        !/^[-*+]\s/.test(trimmed) &&
        !/\s\d{1,4}$/.test(trimmed.slice(-6)) &&
        trimmed.length > limits.maxTitleLength
      ) {
        break;
      } else if (!row && numbered && !isNumbered(trimmed) && !isNumbered(nextFilled(lineEnd + 1))) {
        // After numbered entries, an unnumbered line not carried on by the next one is body text.
        break;
      }
      if (!/^#{1,6}[ \t]/.test(trimmed) && isNumbered(trimmed)) numbered = true;
      if (!/^#{1,6}[ \t]/.test(trimmed)) table ??= row;
      for (const entry of pdfContentsLineEntries(raw)) {
        if (entries.length < cap) entries.push(entry);
      }
      end = lineEnd;
    }
    offset = lineEnd + 1;
  }
  return { entries, end };
}

function pdfContentsLineEntries(raw: string): PdfContentsEntry[] {
  let cells: string[];
  if (/^\s*\|/.test(raw)) {
    if (/^[\s|:-]*$/.test(raw)) return [];
    cells = [
      ...new Set(
        raw
          .split("|")
          .map((cell) => cell.trim())
          .filter(Boolean)
      )
    ];
  } else {
    cells = [raw.replace(/^\s*(?:#{1,6}|[-*+])\s+/, "")];
  }
  // A contents entry printed as a link keeps its text.
  cells = cells.map((cell) => cell.replace(/\[([^\]]{0,200})\]\([^)]{0,500}\)/g, "$1"));
  const texts: string[] = [];
  for (const cell of cells) {
    const tokens = markPdfLeaders(cell).split(/\s+/).filter(Boolean);
    let current: string[] = [];
    let afterLeader = false;
    const flush = () => {
      if (current.length > 0) texts.push(current.join(" "));
      current = [];
    };
    for (const [index, token] of tokens.entries()) {
      if (token === "\u0001") {
        flush();
        afterLeader = true;
        continue;
      }
      const last = index === tokens.length - 1;
      // A title glued to its page number by a period ("Nuvens.3"), never a decimal ("2.3").
      const glued = /^(.*\D)\.(\d{1,4})$/.exec(token.slice(0, 120));
      if (glued) {
        current.push(glued[1]!);
        flush();
        afterLeader = false;
        continue;
      }
      if (/^\.?\d{1,4}\.?$/.test(token) || (last && /^[ivxlc]{1,6}"?$/i.test(token))) {
        if (afterLeader || last) {
          flush();
          afterLeader = false;
          continue;
        }
      }
      afterLeader = false;
      current.push(token);
    }
    flush();
  }
  return texts.flatMap((value) => {
    const cleaned = value.replace(/\([^()]{0,40}\)/g, " ");
    const canonical = canonicalHeadingText(cleaned);
    const key = pdfMatchKey(canonical);
    if (
      key.length < 3 ||
      /^\d+$/.test(key) ||
      readPdfNumberToken(key, false) ||
      PDF_CONTENTS_LABEL.test(key)
    )
      return [];
    return [{ canonical, key, depth: sectionNumberLevel(cleaned) ?? 0 }];
  });
}

/** Replaces leader runs ("....", ". . .", "…", "___") with a \u0001 token, in one pass. */
function markPdfLeaders(value: string): string {
  let output = "";
  for (let index = 0; index < value.length;) {
    const character = value[index]!;
    if (character === "." || character === "…" || character === "_" || character === "·") {
      let cursor = index;
      let count = 0;
      while (cursor < value.length) {
        const current = value[cursor]!;
        if (current === "." || current === "…" || current === "_" || current === "·") {
          count += current === "…" ? 3 : 1;
          cursor += 1;
        } else if (current === " " && /[.…_·]/.test(value[cursor + 1] ?? "")) {
          cursor += 1;
        } else break;
      }
      output += count >= 3 ? " \u0001 " : value.slice(index, cursor);
      index = cursor;
    } else {
      output += character;
      index += 1;
    }
  }
  return output;
}

function pdfContentsEntryMatches(entry: PdfContentsEntry, line: PdfBookLine): boolean {
  const entryKey = entry.key;
  const lineKey = line.key;
  // "Capítulo 2" never matches "Capítulo 3", though both keys read "capitulo".
  const entryNumber = pdfSeriesNumber(entry.canonical);
  const lineNumber = entryNumber ? pdfSeriesNumber(line.canonical) : null;
  if (entryNumber && lineNumber && entryNumber.word === lineNumber.word)
    return entryNumber.value === lineNumber.value;
  if (entryKey === lineKey) return true;
  // The entry carries a gloss or an author after the title, or the heading a dedication.
  if (lineKey.length >= 5 && entryKey.startsWith(lineKey)) return true;
  if (entryKey.length >= 8 && lineKey.startsWith(entryKey)) return true;
  // "A UM ADOLESCENTE I": the heading of the first of numbered parts.
  const withoutOrdinal = line.canonical.replace(/ [ivxlc\d]{1,6}$/, "").replace(/ /g, "");
  if (withoutOrdinal.length >= 5 && withoutOrdinal !== lineKey && withoutOrdinal === entryKey)
    return true;
  return (
    entry.canonical.includes(" ") &&
    line.canonical.includes(" ") &&
    similarCanonicalTitle(entry.canonical, line.canonical)
  );
}

/**
 * The best in-order pairing of titles (contents or outline entries) with body lines: the most
 * pairs, then the longest titles, then the pages closest to the entries' own, then the earliest
 * lines (a maximum-weight increasing chain over the matching pairs, with a Fenwick tree), so an
 * opening is chosen over a later running head. Lines are compared only within the bucket of their
 * first four letters and within the detection's comparison budget; an entry that matches a heading
 * never takes a plain line; an entry printed more than once (an author of several chapters, a
 * section title every chapter repeats) is never a title unless `keepRepeated`; an entry printed
 * once never takes a running head's repeat.
 */
function matchPdfContents(
  entries: PdfContentsEntry[],
  lines: PdfBookLine[],
  budget: PdfBudget,
  options: {
    keepRepeated?: boolean;
    accept?: (entryIndex: number, line: PdfBookLine) => boolean;
    distance?: (entryIndex: number, line: PdfBookLine) => number;
    repeats?: Set<PdfBookLine>;
    /** Whether an entry's title is printed once (default: its key is). */
    unique?: (entryIndex: number) => boolean;
  } = {}
): Array<{ line: PdfBookLine; entry: PdfContentsEntry; entryIndex: number }> {
  const keyCounts = new Map<string, number>();
  for (const entry of entries) keyCounts.set(entry.key, (keyCounts.get(entry.key) ?? 0) + 1);
  const buckets = new Map<string, number[]>();
  for (const [index, line] of lines.entries()) {
    const bucket = line.key.slice(0, 4);
    const list = buckets.get(bucket) ?? [];
    list.push(index);
    buckets.set(bucket, list);
  }
  // Fenwick tree over line indexes (1-based) holding the best chain ending at or before an index.
  const treeWeight = new Float64Array(lines.length + 1);
  const treePair = new Int32Array(lines.length + 1).fill(-1);
  const query = (position: number) => {
    let weight = 0;
    let pair = -1;
    for (let cursor = position; cursor > 0; cursor -= cursor & -cursor) {
      if (treeWeight[cursor]! > weight) {
        weight = treeWeight[cursor]!;
        pair = treePair[cursor]!;
      }
    }
    return { weight, pair };
  };
  const update = (position: number, weight: number, pair: number) => {
    for (let cursor = position; cursor <= lines.length; cursor += cursor & -cursor) {
      if (weight > treeWeight[cursor]!) {
        treeWeight[cursor] = weight;
        treePair[cursor] = pair;
      }
    }
  };
  // Below one key letter over a whole chain: page closeness, then earliness, break ties.
  const share = 1 / (entries.length + 1);
  const earliness = (lineIndex: number) =>
    ((lines.length - lineIndex) / (lines.length + 1)) * share;
  const pairs: Array<{ entry: number; line: number; previous: number; weight: number }> = [];
  let best = -1;
  for (const [entryIndex, entry] of entries.entries()) {
    const once = options.unique?.(entryIndex) ?? keyCounts.get(entry.key) === 1;
    if (!options.keepRepeated && !once) continue;
    const candidates: number[] = [];
    for (const lineIndex of buckets.get(entry.key.slice(0, 4)) ?? []) {
      if (budget.comparisons <= 0) break;
      budget.comparisons -= 1;
      const line = lines[lineIndex]!;
      if (once && options.repeats?.has(line)) continue;
      if (!pdfContentsEntryMatches(entry, line)) continue;
      if (options.accept && !options.accept(entryIndex, line)) continue;
      candidates.push(lineIndex);
    }
    const headings = candidates.filter((lineIndex) => lines[lineIndex]!.heading);
    const chosen = headings.length > 0 ? headings : candidates;
    // Query every candidate before updating, so one entry never chains onto itself.
    const found = chosen.map((lineIndex) => {
      const before = query(lineIndex);
      const distance = options.distance?.(entryIndex, lines[lineIndex]!);
      return {
        lineIndex,
        weight:
          before.weight +
          1_000 +
          Math.min(entry.key.length, 60) +
          (distance === undefined ? 0 : (0.5 / (1 + distance)) * share) +
          earliness(lineIndex) * share,
        previous: before.pair
      };
    });
    for (const { lineIndex, weight, previous } of found) {
      pairs.push({ entry: entryIndex, line: lineIndex, previous, weight });
      update(lineIndex + 1, weight, pairs.length - 1);
      if (best < 0 || weight > pairs[best]!.weight) best = pairs.length - 1;
    }
  }
  const matches: Array<{ line: PdfBookLine; entry: PdfContentsEntry; entryIndex: number }> = [];
  for (let pair = best; pair >= 0; pair = pairs[pair]!.previous)
    matches.push({
      line: lines[pairs[pair]!.line]!,
      entry: entries[pairs[pair]!.entry]!,
      entryIndex: pairs[pair]!.entry
    });
  return matches.toReversed();
}

// ------------------------------------------------------------------------------------------------
// Books without a usable outline: the numbered series or the printed contents.
// ------------------------------------------------------------------------------------------------

/** A division the PDF book detector derives from the Markdown, before ranges are set. */
interface PdfBookItem {
  start: number;
  /** End of the heading line. */
  lineEnd: number;
  title: string;
  kind: DocumentDivisionKind;
  /** True for a section inside a unit. */
  sub: boolean;
  derivedFrom: "printed-contents" | "heading-series" | "markdown-heading" | "group-text";
  titleFrom?: "markdown" | "printed-contents";
  block?: ConversionBlock;
}

interface PdfBookMarkdownDetection {
  items: PdfBookItem[];
  mode: "heading-series" | "printed-contents";
}

/**
 * A line that can complete an ordinal's title: a short line in capitals, or a heading with most
 * long words capitalised; never a salutation or a sentence (a trailing comma or period), a
 * dateline, nor a plain line in mixed case (the first verse or sentence of the text).
 */
function isPdfTitleLine(line: PdfBookLine): boolean {
  const title = line.title;
  if (/[,;.]$/.test(title)) return false;
  if (/\b(?:1[5-9]|20)\d{2}\b/.test(title)) return false;
  const words = title.split(" ").filter((word) => /\p{Letter}/u.test(word));
  if (words.length === 0 || words.length > PDF_BOOK_LIMITS.maxTitleWords) return false;
  if (title === title.toUpperCase()) return true;
  // A plain line in mixed case may be the first verse or sentence of the text: only a heading.
  if (!line.heading) return false;
  const long = words.filter((word) => word.replace(/\P{Letter}/gu, "").length >= 4);
  const capitalised = long.filter((word) => /^\P{Letter}*\p{Lu}/u.test(word)).length;
  return long.length > 0 && capitalised * 2 >= long.length;
}

/** A derived title without the page number a running head or contents line glued to it. */
function pdfDerivedTitle(line: PdfBookLine, entry?: PdfContentsEntry): string {
  if (!entry || !/\p{Letter}/u.test(line.title)) return line.title;
  const trailing = /(?:\s+\d{1,4})+$/.exec(line.title);
  if (!trailing || entry.canonical.endsWith(trailing[0].trim())) return line.title;
  return line.title.slice(0, trailing.index).trim();
}

/**
 * A book without usable outline: a numbered series of headings (Lição 1, 2, 3...; I., II., III.)
 * or, failing it, the printed contents whose entries locate headings in the body decide the units.
 * Contents entries inside a unit become its sections; headings named as front or back matter
 * before the first unit or after the last one become navigation.
 */
function detectPdfBookFromMarkdown(
  text: PdfBookText,
  blocks: PdfContentsBlock[],
  budget: PdfBudget
): PdfBookMarkdownDetection | null {
  const contents = findPdfContents(text, blocks, budget);
  const insideContents = (line: PdfBookLine) =>
    contents !== null && line.start >= contents.label.start && line.start <= contents.end;
  const matched = new Map((contents?.matches ?? []).map((match) => [match.line, match.entry]));
  const series = findPdfHeadingSeries(
    text,
    text.lines.filter((line) => (line.heading || matched.has(line)) && !insideContents(line))
  );
  const seriesSet = new Set([...series.lines, ...series.parts, ...series.nested]);
  const items: PdfBookItem[] = [];
  const consumed = new Set<PdfBookLine>();
  const titled = (line: PdfBookLine, entry: PdfContentsEntry | undefined) => {
    const title = pdfDerivedTitle(line, entry);
    const next = nextPdfTitleLine(text, line);
    if (
      !next ||
      consumed.has(next) ||
      matched.has(next) ||
      seriesSet.has(next) ||
      pdfBookHeadingRole(next.title) !== "unknown"
    )
      return { title };
    const joined = line.key + next.key;
    const completes = entry
      ? entry.key.length > line.key.length &&
        (entry.key.startsWith(joined) || joined.startsWith(entry.key))
      : isPdfBareOrdinal(line.title) && !pdfSeriesNumber(next.title) && isPdfTitleLine(next);
    if (!completes) return { title };
    consumed.add(next);
    return { title: `${title}: ${next.title}`, titleFrom: "markdown" as const };
  };
  if (series.lines.length > 0) {
    for (const line of series.parts)
      items.push({
        start: line.start,
        lineEnd: line.end,
        ...titled(line, matched.get(line)),
        kind: "part",
        sub: false,
        derivedFrom: "heading-series",
        ...(line.block ? { block: line.block } : {})
      });
    for (const line of series.lines)
      items.push({
        start: line.start,
        lineEnd: line.end,
        ...titled(line, matched.get(line)),
        kind: pdfBookHeadingRole(line.title) === "appendix" ? "appendix" : "chapter",
        sub: false,
        derivedFrom: "heading-series",
        ...(line.block ? { block: line.block } : {})
      });
    const first = series.lines[0]!.start;
    for (const line of series.nested)
      if (line.start > first)
        items.push({
          start: line.start,
          lineEnd: line.end,
          title: line.title,
          kind: "subsection",
          sub: true,
          derivedFrom: "heading-series",
          ...(line.block ? { block: line.block } : {})
        });
    const taken = new Set(items.map((item) => item.start));
    for (const [line, entry] of matched) {
      if (taken.has(line.start) || consumed.has(line)) continue;
      const role = pdfBookHeadingRole(line.title);
      const before = line.start < first;
      items.push({
        start: line.start,
        lineEnd: line.end,
        title: pdfDerivedTitle(line, entry),
        kind: before
          ? role === "unknown" || role === "chapter" || role === "backmatter"
            ? "frontmatter"
            : role
          : role === "backmatter" || role === "appendix"
            ? role
            : "subsection",
        sub: !before && role !== "appendix" && !(role === "backmatter" && entry.depth === 0),
        derivedFrom: "printed-contents",
        ...(line.block ? { block: line.block } : {})
      });
    }
    items.sort((left, right) => left.start - right.start);
  } else if (contents) {
    const matches = contents.matches;
    for (const [index, { line, entry }] of matches.entries()) {
      if (consumed.has(line)) continue;
      const role = pdfBookHeadingRole(line.title);
      const previous = items.at(-1);
      // Of two lines with no text between them, the second is the first one's byline or
      // subtitle, unless only the second is a heading (the first then signs what precedes it).
      if (
        previous &&
        previous.kind !== "part" &&
        index > 0 &&
        matches[index - 1]!.line.start === previous.start &&
        pdfLettersBetween(text, previous.lineEnd + 1, line.start) === 0
      ) {
        if (matches[index - 1]!.line.heading || !line.heading) {
          consumed.add(line);
          continue;
        }
        items.pop();
      }
      const unitSeen = items.some((item) => item.kind === "chapter" || item.kind === "appendix");
      const sub = entry.depth > 0 && unitSeen;
      const kind: DocumentDivisionKind = sub
        ? role === "backmatter"
          ? "backmatter"
          : "subsection"
        : role === "unknown" || role === "chapter" || (role === "frontmatter" && unitSeen)
          ? "chapter"
          : role;
      items.push({
        start: line.start,
        lineEnd: line.end,
        ...titled(line, entry),
        kind,
        sub,
        derivedFrom: "printed-contents",
        ...(line.block ? { block: line.block } : {})
      });
    }
    // Matter by where it stands: front matter only before the first unit, back matter only after
    // the last; a contents entry named as matter between units is one of them.
    const tops = items.filter((item) => !item.sub);
    const unitPositions = tops.flatMap((item, position) =>
      item.kind === "chapter" || item.kind === "appendix" ? [position] : []
    );
    for (const [position, item] of tops.entries()) {
      if (item.kind !== "backmatter" && item.kind !== "frontmatter") continue;
      if (unitPositions.length === 0) continue;
      if (position < unitPositions[0]!) item.kind = "frontmatter";
      else if (position > unitPositions.at(-1)!) item.kind = "backmatter";
      else item.kind = "chapter";
    }
  } else {
    return null;
  }
  if (!items.some((item) => item.kind === "chapter" || item.kind === "appendix")) return null;
  addPdfMatterHeadings(text, items, contents);
  return { items, mode: series.lines.length > 0 ? "heading-series" : "printed-contents" };
}

/** The next heading or standalone line when nothing but blank lines stands between them. */
function nextPdfTitleLine(text: PdfBookText, line: PdfBookLine): PdfBookLine | undefined {
  let low = 0;
  let high = text.lines.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (text.lines[middle]!.start <= line.start) low = middle + 1;
    else high = middle;
  }
  const next = text.lines[low];
  return next && pdfLettersBetween(text, line.end + 1, next.start) === 0 ? next : undefined;
}

/**
 * Whether a back matter heading printed inside the last unit closes the book there: only a
 * closing-only title (index, bibliography, notes, about the author...), never one the earlier units
 * also print (then every unit has its own), and never deeper than the unit's own heading.
 */
function pdfClosesBook(line: PdfBookLine, innerKeys: Set<string>, unitDepth: number): boolean {
  return (
    PDF_CLOSING.test(line.canonical) &&
    !innerKeys.has(line.key) &&
    line.depth <= (unitDepth > 0 ? unitDepth : 6)
  );
}

/**
 * Headings named as front matter before the first unit, back matter that closes the book after
 * the last unit's start (see `pdfClosesBook`; any other stays inside the last unit), appendices
 * after it, and the contents label itself, become navigation divisions.
 */
function addPdfMatterHeadings(
  text: PdfBookText,
  items: PdfBookItem[],
  contents: PdfContentsMatch | null
): void {
  const units = items.filter(
    (item) => !item.sub && (item.kind === "chapter" || item.kind === "appendix")
  );
  const first = Math.min(...units.map((unit) => unit.start));
  const last = Math.max(...units.map((unit) => unit.start));
  const lastDepth = text.lineByStart.get(last)?.depth ?? 0;
  const taken = new Set(items.map((item) => item.start));
  const frontKeys = new Set<string>();
  const innerKeys = new Set<string>();
  for (const line of text.lines)
    if (line.heading && line.start > first && line.start < last) innerKeys.add(line.key);
  let closed = false;
  const starts = [...taken];
  for (const line of text.lines) {
    if (taken.has(line.start)) continue;
    const isLabel = contents?.label === line;
    if (!line.heading && !isLabel) continue;
    const role = pdfBookHeadingRole(line.title);
    if (role === "backmatter" && pdfContinuesTitle(text, starts, line)) continue;
    const base = {
      start: line.start,
      lineEnd: line.end,
      title: pdfDisplayTitle(line.title),
      derivedFrom: "markdown-heading" as const,
      ...(line.block ? { block: line.block } : {})
    };
    if (line.start < first) {
      if (role !== "frontmatter" || frontKeys.has(line.key)) continue;
      frontKeys.add(line.key);
      items.push({ ...base, kind: "frontmatter", sub: false });
    } else if (line.start < last) {
      // A unit's own notes or references (every unit closes with them): a section of it.
      if (role === "backmatter") items.push({ ...base, kind: "backmatter", sub: true });
    } else if (line.start > last && role === "appendix") {
      const labelOnly = /^(?:appendix|apendice|appendice|anexo|annexe|anhang)$/.test(
        canonicalHeadingText(base.title)
      );
      const next = labelOnly ? nextPdfTitleLine(text, line) : undefined;
      const completed =
        next && !taken.has(next.start) && pdfBookHeadingRole(next.title) === "unknown"
          ? { title: `${base.title}: ${next.title}`, titleFrom: "markdown" as const }
          : {};
      if (next && completed.title) taken.add(next.start);
      items.push({ ...base, ...completed, kind: "appendix", sub: false });
    } else if (line.start > last && (isLabel || role === "backmatter")) {
      if (isLabel || closed || pdfClosesBook(line, innerKeys, lastDepth)) {
        closed = true;
        items.push({ ...base, kind: "backmatter", sub: false });
      } else {
        items.push({ ...base, kind: "backmatter", sub: true });
      }
    }
  }
  items.sort((left, right) => left.start - right.start);
}

/**
 * A matter heading printed right under a division's title line, with no letters between them
 * ("Capítulo 4" over "Notas"): the second line of that title, never a cut.
 */
function pdfContinuesTitle(text: PdfBookText, starts: number[], line: PdfBookLine): boolean {
  let previous = -1;
  for (const start of starts) if (start < line.start && start > previous) previous = start;
  return (
    previous >= 0 &&
    pdfLettersBetween(text, pdfLineEnd(text.markdown, previous) + 1, line.start) === 0
  );
}

/** "A P P E N D I X" reads "APPENDIX": a title printed with spaced letters is one word. */
function pdfDisplayTitle(title: string): string {
  const tokens = title.split(" ");
  return tokens.length >= 4 && tokens.every((token) => token.length === 1)
    ? tokens.join("")
    : title;
}

/**
 * Lays derived items out as divisions: parts take the units after them (up to the next part or
 * matter), sections nest in their unit, each division ends where the next one at its level or
 * above starts. A part with text of its own before its first unit gives that text a unit of its
 * own. Ids come from the parent id, the canonical title and its occurrence among its siblings.
 */
function pdfBookItemsToDivisions(
  text: PdfBookText,
  items: PdfBookItem[],
  pageCount: number | undefined,
  rootKey: string
): DocumentDivisionCandidate[] {
  const markdown = text.markdown;
  const laid: Array<PdfBookItem & { depth: number }> = [];
  let inPart = false;
  for (const [index, item] of items.entries()) {
    if (item.kind === "part") {
      laid.push({ ...item, depth: 0 });
      inPart = true;
      const firstChild = items.slice(index + 1).find((candidate) => !candidate.sub);
      const ownEnd = firstChild?.start ?? markdown.length;
      if (
        firstChild &&
        (firstChild.kind === "chapter" || firstChild.kind === "appendix") &&
        pdfLettersBetween(text, item.lineEnd + 1, ownEnd) > PDF_BOOK_LIMITS.groupTextFloor
      ) {
        laid.push({
          ...item,
          start: Math.min(item.lineEnd + 1, markdown.length),
          kind: "chapter",
          derivedFrom: "group-text",
          depth: 1
        });
      }
      continue;
    }
    if (!item.sub && item.kind !== "chapter" && item.kind !== "appendix") inPart = false;
    const containerDepth = item.sub
      ? (laid.findLast((candidate) => !candidate.sub)?.depth ?? -1)
      : inPart
        ? 0
        : -1;
    laid.push({ ...item, depth: containerDepth + 1 });
  }
  const ids: string[] = [];
  const occurrences = new Map<string, number>();
  const divisions = laid.map((item, index): DocumentDivisionCandidate => {
    let parent: number | null = null;
    for (let candidate = index - 1; candidate >= 0; candidate -= 1) {
      if (laid[candidate]!.depth < item.depth) {
        parent = candidate;
        break;
      }
    }
    const seed = `${parent === null ? rootKey : ids[parent]!}:${canonicalHeadingText(item.title)}`;
    const occurrence = occurrences.get(seed) ?? 0;
    occurrences.set(seed, occurrence + 1);
    ids.push(stableUuid(`${seed}:${occurrence}`));
    const next = laid.slice(index + 1).find((candidate) => candidate.depth <= item.depth);
    const end = next?.start ?? markdown.length;
    const startPage = item.block?.page;
    const nextPage = next?.block?.page;
    const endPage =
      nextPage !== undefined ? Math.max(startPage ?? 1, nextPage - 1) : (pageCount ?? startPage);
    return {
      id: ids[index]!,
      parentId: parent === null ? null : ids[parent]!,
      kind: item.kind,
      title: item.title,
      level: item.depth,
      position: index,
      startSelector: {
        format: "pdf",
        markdownOffset: item.start,
        ...(item.block ? { blockId: item.block.id } : {})
      },
      endSelector: { format: "pdf", markdownOffset: end },
      ...(startPage !== undefined ? { startPage } : {}),
      ...(endPage !== undefined ? { endPage } : {}),
      markdownStart: item.start,
      markdownEnd: end,
      confidence: PDF_BOOK_LIMITS.derivedConfidence,
      evidence: [
        {
          kind: item.derivedFrom === "printed-contents" ? "printed-contents" : "heading",
          source: "canonical-markdown",
          score: PDF_BOOK_LIMITS.derivedConfidence,
          metadata: { markdownOffset: item.start, ...(startPage ? { page: startPage } : {}) }
        }
      ],
      reviewStatus: "proposed",
      isProcessable: (item.kind === "chapter" || item.kind === "appendix") && end > item.start,
      metadata: {
        derivedFrom: item.derivedFrom,
        ...(item.titleFrom ? { titleFrom: item.titleFrom } : {})
      }
    };
  });
  return divisions;
}

// ------------------------------------------------------------------------------------------------
// Entry point and final guard.
// ------------------------------------------------------------------------------------------------

const PDF_BOOK_DETECTOR_VERSION = "pdf-outline-canonical-markdown-v8";

function processableCount(divisions: DocumentDivisionCandidate[]): number {
  return divisions.filter((division) => division.isProcessable).length;
}

/**
 * Divides a PDF book: its outline when the outline is structure (text before its first entry, when
 * it holds most of the book, read from the Markdown), else the Markdown: explicit chapter headings,
 * a numbered heading series or the printed contents, whichever finds the units. A final guard keeps
 * processable ranges disjoint, inside the Markdown and holding more than a heading line, and falls
 * back to the plain outline reading (each entry from its start to the next) when the units cover
 * clearly less of the text that is not front or back matter.
 */
export function detectPdfBookStructure(
  conversion: MarkdownConversionResult,
  navigation: PdfNavigation | null
): StructureDetectionResult {
  const markdown = conversion.markdown;
  const headingBlocks = conversion.blocks.filter(isHeadingBlock);
  const pageCount = navigation?.pageCount ?? conversion.documentStructure?.pageCount;
  const warnings: string[] = [];
  const outline = navigation
    ? usablePdfOutline(navigation.outline, navigation.pageLabels)
    : { entries: [], debris: 0, truncated: false };
  if (outline.debris > 0) warnings.push("structure.pdf.outlineDebrisDropped");
  if (outline.truncated) warnings.push("structure.pdf.outlineTruncated");
  const text = scanPdfBookText(markdown, conversion.blocks);
  const budget: PdfBudget = { comparisons: PDF_BOOK_LIMITS.maxContentsComparisons };
  const contentsBlocks = readPdfContentsBlocks(text);
  // A contents entry is no print of its title: running heads are read outside the contents.
  const insideContents = pdfInsideContents(contentsBlocks);
  text.repeats = pdfRunningHeadRepeats(text.lines.filter((line) => !insideContents(line)));
  const explicit = divisionsFromBookMarkdown(
    markdown,
    conversion.blocks,
    conversion.documentStructure?.pageCount
  );
  const derived = detectPdfBookFromMarkdown(text, contentsBlocks, budget);
  const derivedDivisions = derived
    ? pdfBookItemsToDivisions(text, derived.items, pageCount, "pdf-book")
    : [];
  judgePdfMarkdownMatter(explicit.divisions);
  const useDerived = preferDerivedPdfDivisions(explicit.divisions, derivedDivisions);
  const fromMarkdown = useDerived ? derivedDivisions : explicit.divisions;
  let source: string = useDerived ? derived!.mode : "explicit-headings";
  let divisions = fromMarkdown;
  if (outline.entries.length > 0 && navigation) {
    const outlineWarnings: string[] = [];
    const fromOutline = detectPdfBookFromOutline(
      outline.entries,
      navigation,
      text,
      conversion.blocks,
      contentsBlocks,
      budget,
      outlineWarnings
    );
    if (processableCount(fromOutline) === 0 && processableCount(fromMarkdown) >= 2) {
      warnings.push("structure.pdf.outlineNotStructure");
    } else {
      const completed = completePdfOutlinePrefix(fromOutline, fromMarkdown, text);
      if (completed) warnings.push("structure.pdf.outlinePrefixFromMarkdown");
      divisions = completed ?? fromOutline;
      warnings.push(...outlineWarnings);
      source = "outline";
    }
    const plain = plainPdfOutlineDivisions(
      outline.entries,
      navigation,
      markdown,
      conversion.blocks
    );
    if (plain) {
      guardPdfDivisions(plain, text, []);
      guardPdfDivisions(divisions, text, warnings);
      if (pdfReadingLosesText(text, divisions, plain)) {
        warnings.push("structure.pdf.outlineCoverageFallback");
        divisions = plain;
        source = "outline-plain";
      }
    } else {
      // Past its comparison budget the plain reading is not built: the invariants below still run.
      warnings.push("structure.pdf.outlineGuardSkipped");
    }
  }
  guardPdfDivisions(divisions, text, warnings);
  if (divisions.length > 0 && processableCount(divisions) === 0) {
    warnings.push("structure.pdf.noProcessableDivisions");
    divisions = [];
  }
  if (divisions.length === 0) warnings.push("structure.pdf.noReliableDivisions");
  return {
    format: "pdf",
    detectorVersion: PDF_BOOK_DETECTOR_VERSION,
    overallConfidence: source.startsWith("outline")
      ? 0.88
      : divisions.length > 0
        ? averageConfidence(divisions)
        : 0.2,
    divisions,
    warnings: [...new Set(warnings)],
    metadata: {
      blockCount: conversion.blocks.length,
      headingCount: headingBlocks.length,
      bookMarkdownHeadingCount: explicit.headingCount,
      rejectedBookMarkdownHeadingCount: explicit.rejectedCount,
      bookStructureSource: divisions.length > 0 ? source : "none",
      outlineCount: navigation?.outline.length ?? 0,
      outlineDebrisCount: outline.debris,
      pageCount,
      pageLabels: navigation?.pageLabels ?? []
    }
  };
}

/**
 * The final guard: a processable division lies inside the Markdown with its end after its start,
 * holds letters past its title line (`pdfBodyStart`: from its start when it starts on its text),
 * and overlaps no earlier processable division (the later one
 * becomes navigation). Each correction leaves a warning.
 */
function guardPdfDivisions(
  divisions: DocumentDivisionCandidate[],
  text: PdfBookText,
  warnings: string[]
): void {
  const length = text.markdown.length;
  for (const division of divisions) {
    if (!division.isProcessable) continue;
    const start = division.markdownStart;
    const end = division.markdownEnd;
    if (start === undefined || end === undefined || start < 0 || end > length || end <= start) {
      division.isProcessable = false;
      warnings.push("structure.pdf.invalidProcessableRange");
    } else if (pdfLettersBetween(text, pdfBodyStart(text, start, division.title), end) === 0) {
      division.isProcessable = false;
      warnings.push("structure.pdf.headingOnlyUnit");
    }
  }
  const processable = divisions
    .filter((division) => division.isProcessable)
    .toSorted(
      (left, right) =>
        left.markdownStart! - right.markdownStart! || right.markdownEnd! - left.markdownEnd!
    );
  let lastEnd = -1;
  for (const division of processable) {
    if (division.markdownStart! < lastEnd) {
      division.isProcessable = false;
      warnings.push("structure.pdf.overlappingProcessableDivision");
      continue;
    }
    lastEnd = division.markdownEnd!;
  }
}

/** The final guard's measure on a Markdown text (see `pdfReadingLosesText`). */
export function pdfOutlineReadingLosesText(
  markdown: string,
  divisions: DocumentDivisionCandidate[],
  plain: DocumentDivisionCandidate[]
): boolean {
  return pdfReadingLosesText(scanPdfBookText(markdown, []), divisions, plain);
}

/**
 * Whether a reading loses text the plain outline reading keeps: it covers less of the letters
 * outside the matter, by more than `coverageMargin`, or keeps less than `minChapterKeptShare` of
 * one plain chapter holding more than `groupTextFloor` letters (unless the reading names that very
 * entry as matter: a naming the coverage judges). The matter set aside: the plain reading's; back
 * matter that closes the book (a closing title after the reading's last unit starts); and outline
 * entries the reading names as matter, unless one holds more than `dominantShare` of the book (it
 * is then the work). Any other matter only the reading names (a heading it cut a unit at) is text
 * it left out.
 */
function pdfReadingLosesText(
  text: PdfBookText,
  divisions: DocumentDivisionCandidate[],
  plain: DocumentDivisionCandidate[]
): boolean {
  const limits = PDF_BOOK_LIMITS;
  const isMatter = (division: DocumentDivisionCandidate) =>
    division.kind === "frontmatter" || division.kind === "backmatter";
  const lastUnit = Math.max(
    -1,
    ...divisions.flatMap((division) =>
      division.isProcessable && division.markdownStart !== undefined ? [division.markdownStart] : []
    )
  );
  const entries = new Set(plain.map((division) => division.id));
  const book = text.lettersBefore.at(-1)!;
  const settled = divisions.filter((division) => {
    if (!isMatter(division) || division.markdownStart === undefined) return false;
    if (entries.has(division.id))
      return (
        pdfLettersBetween(
          text,
          division.markdownStart,
          division.markdownEnd ?? division.markdownStart
        ) <=
        limits.dominantShare * book
      );
    return (
      division.kind === "backmatter" &&
      division.markdownStart > lastUnit &&
      PDF_CLOSING.test(canonicalHeadingText(division.title.slice(0, limits.maxLineLength)))
    );
  });
  const matter = [...plain.filter(isMatter), ...settled];
  const namedMatter = new Set(divisions.filter(isMatter).map((division) => division.id));
  const reading = pdfCountedLetters(text, divisions, matter);
  const baseline = pdfCountedLetters(text, plain, matter);
  const share = (counted: typeof reading, from: number, to: number) => {
    const total = counted.total[to]! - counted.total[from]!;
    return total === 0 ? 1 : (counted.inside[to]! - counted.inside[from]!) / total;
  };
  const lines = text.lineStarts.length;
  if (share(reading, 0, lines) < share(baseline, 0, lines) - limits.coverageMargin) return true;
  return plain.some((chapter) => {
    if (!chapter.isProcessable || namedMatter.has(chapter.id)) return false;
    const from = pdfLineIndex(text, chapter.markdownStart!);
    const to = pdfLineIndex(text, chapter.markdownEnd!);
    if (reading.total[to]! - reading.total[from]! <= limits.groupTextFloor) return false;
    return share(reading, from, to) < limits.minChapterKeptShare;
  });
}

/**
 * Letters before each line outside the matter ranges (`total`), and those of them inside a
 * processable division (`inside`): prefix sums over the lines, one more entry than lines.
 */
function pdfCountedLetters(
  text: PdfBookText,
  divisions: DocumentDivisionCandidate[],
  matter: DocumentDivisionCandidate[]
): { total: Float64Array; inside: Float64Array } {
  const count = text.lineStarts.length;
  const covered = new Int32Array(count + 1);
  const excluded = new Int32Array(count + 1);
  const mark = (array: Int32Array, division: DocumentDivisionCandidate) => {
    if (division.markdownStart === undefined || division.markdownEnd === undefined) return;
    const from = pdfLineIndex(text, division.markdownStart);
    const to = pdfLineIndex(text, division.markdownEnd);
    if (to <= from) return;
    array[from]! += 1;
    array[to]! -= 1;
  };
  for (const division of divisions) if (division.isProcessable) mark(covered, division);
  for (const division of matter) mark(excluded, division);
  const total = new Float64Array(count + 1);
  const inside = new Float64Array(count + 1);
  let coveredDepth = 0;
  let excludedDepth = 0;
  for (let index = 0; index < count; index += 1) {
    coveredDepth += covered[index]!;
    excludedDepth += excluded[index]!;
    const letters =
      excludedDepth > 0 ? 0 : text.lettersBefore[index + 1]! - text.lettersBefore[index]!;
    total[index + 1] = total[index]! + letters;
    inside[index + 1] = inside[index]! + (coveredDepth > 0 ? letters : 0);
  }
  return { total, inside };
}

/**
 * When the text before the outline's first entry holds most of the book (an unbookmarked critical
 * introduction, lessons before bookmarked exercises), or the Markdown reading finds at least
 * `outlinePrefixUnits` units in it and it is long (`markerLeadFloor` letters or
 * `outlinePrefixMinShare` of the book), the outline stays and the Markdown reading divides only
 * that text: its divisions that start before the first entry, cut at it, all proposed.
 */
function completePdfOutlinePrefix(
  fromOutline: DocumentDivisionCandidate[],
  fromMarkdown: DocumentDivisionCandidate[],
  text: PdfBookText
): DocumentDivisionCandidate[] | null {
  const starts = fromOutline.flatMap((division) =>
    division.markdownStart === undefined || division.metadata?.derivedFrom !== undefined
      ? []
      : [division.markdownStart]
  );
  if (starts.length === 0) return null;
  const limits = PDF_BOOK_LIMITS;
  const firstStart = Math.min(...starts);
  const letters = pdfLettersBetween(text, 0, firstStart);
  const book = pdfLettersBetween(text, 0, text.markdown.length);
  const prefix = fromMarkdown
    .filter(
      (division) => division.markdownStart !== undefined && division.markdownStart < firstStart
    )
    .map((division): DocumentDivisionCandidate => {
      const end = Math.min(division.markdownEnd ?? firstStart, firstStart);
      const { endPage, ...rest } = division;
      return {
        ...rest,
        ...(end === division.markdownEnd && endPage !== undefined ? { endPage } : {}),
        markdownEnd: end,
        endSelector: { ...division.endSelector, markdownOffset: end },
        reviewStatus: "proposed",
        isProcessable: division.isProcessable && end > division.markdownStart!,
        metadata: { ...division.metadata, outlinePrefix: true }
      };
    });
  const prefixUnits = prefix.filter(
    (division) =>
      division.isProcessable &&
      pdfLettersBetween(
        text,
        pdfBodyStart(text, division.markdownStart!, division.title),
        division.markdownEnd!
      ) > 0
  ).length;
  const most = letters > limits.outlinePrefixShare * book && prefixUnits >= 1;
  const enough =
    prefixUnits >= limits.outlinePrefixUnits &&
    (letters > limits.markerLeadFloor || letters > limits.outlinePrefixMinShare * book);
  if (!most && !enough) return null;
  const kept = fromOutline.filter(
    (division) =>
      !(
        division.metadata?.derivedFrom === "markdown-heading" &&
        division.parentId === null &&
        division.markdownStart !== undefined &&
        division.markdownStart < firstStart
      )
  );
  return [...prefix, ...kept].map((division, position) => ({ ...division, position }));
}

/**
 * The explicit Markdown reading judged by the rules the outline and series readings follow:
 * matter only by its whole title (PDF lexicon) and by position. A top-level matter division the
 * PDF lexicon does not name ("Conclusion") that starts where the unit before it ends is that
 * unit's own section; one named as matter between the first and the last unit is a chapter.
 */
function judgePdfMarkdownMatter(divisions: DocumentDivisionCandidate[]): void {
  const byId = new Map(divisions.map((division) => [division.id, division]));
  const sorted = divisions
    .filter(
      (division) => division.markdownStart !== undefined && division.markdownEnd !== undefined
    )
    .toSorted((left, right) => left.markdownStart! - right.markdownStart!);
  const units = sorted.filter((division) => division.isProcessable);
  if (units.length === 0) return;
  const first = units[0]!.markdownStart!;
  const last = units.at(-1)!.markdownStart!;
  const shift = (parentId: string, by: number) => {
    for (const child of divisions)
      if (child.parentId === parentId) {
        child.level += by;
        shift(child.id, by);
      }
  };
  for (const division of sorted) {
    if (division.parentId !== null || division.isProcessable) continue;
    if (division.kind !== "frontmatter" && division.kind !== "backmatter") continue;
    const start = division.markdownStart!;
    const role = pdfBookHeadingRole(division.title);
    if (role === "frontmatter" || role === "backmatter") {
      if (start > first && start < last && !isPdfContentsLabel(division.title)) {
        division.kind = "chapter";
        division.isProcessable = true;
      }
      continue;
    }
    const owner = units.findLast((unit) => unit.markdownEnd === start);
    if (!owner || owner.markdownStart! >= start) continue;
    division.parentId = owner.id;
    division.kind = "subsection";
    const by = owner.level + 1 - division.level;
    division.level = owner.level + 1;
    shift(division.id, by);
    for (let cursor: DocumentDivisionCandidate | undefined = owner; cursor;) {
      cursor.markdownEnd = Math.max(cursor.markdownEnd!, division.markdownEnd!);
      cursor = cursor.parentId === null ? undefined : byId.get(cursor.parentId);
    }
  }
}

/**
 * Divisions derived from a heading series or the printed contents replace the explicit chapter
 * headings only when those find fewer than two units, or when the derived units are more and
 * include every explicit one.
 */
function preferDerivedPdfDivisions(
  explicit: DocumentDivisionCandidate[],
  derived: DocumentDivisionCandidate[]
): boolean {
  const derivedUnits = derived.filter((division) => division.isProcessable);
  if (derivedUnits.length < 2) return false;
  const explicitUnits = explicit.filter((division) => division.isProcessable);
  if (explicitUnits.length < 2) return true;
  const starts = new Set(derivedUnits.map((division) => division.markdownStart));
  return (
    derivedUnits.length > explicitUnits.length &&
    explicitUnits.every((division) => starts.has(division.markdownStart))
  );
}

/**
 * The plain outline reading the final guard measures against (the detector before outline
 * refinement): each entry placed on the Markdown heading that carries its title nearest its page
 * (else the first heading on or after its page), running to the next entry at its level or above;
 * kinds from the shared book hierarchy. Null when the comparison budget runs out.
 */
export function plainPdfOutlineDivisions(
  outline: PdfOutlineEntry[],
  navigation: PdfNavigation,
  markdown: string,
  blocks: ConversionBlock[]
): DocumentDivisionCandidate[] | null {
  const limits = PDF_BOOK_LIMITS;
  const { pageCount, pageLabels } = navigation;
  const headings = parseCanonicalMarkdownHeadings(markdown, blocks);
  const normalize = (value: string) =>
    value
      .slice(0, limits.maxLineLength)
      .normalize("NFD")
      .replace(/\p{Diacritic}/gu, "")
      .replace(/\W+/g, " ")
      .trim()
      .toLowerCase();
  const similar = (left: string, right: string) =>
    left === right ||
    (left.length > 5 && right.length > 5 && (left.includes(right) || right.includes(left)));
  const titles = headings.map((heading) => normalize(heading.title));
  const combined = headings.map((heading, index) => {
    const next = headings[index + 1];
    return next !== undefined &&
      isGenericChapterMarker(heading.title) &&
      heading.block?.page === next.block?.page
      ? normalize(`${heading.title} ${next.title}`)
      : undefined;
  });
  let comparisons = 0;
  const matching: Array<number | undefined> = [];
  for (const entry of outline) {
    const target = normalize(entry.title);
    let best: number | undefined;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (let index = 0; index < headings.length; index += 1) {
      comparisons += 1;
      if (comparisons > limits.maxPlainOutlineComparisons) return null;
      const pair = combined[index];
      if (!similar(titles[index]!, target) && !(pair !== undefined && similar(pair, target)))
        continue;
      const page = headings[index]!.block?.page;
      const distance = page === undefined ? Number.MAX_SAFE_INTEGER : Math.abs(page - entry.page);
      if (distance < bestDistance) {
        best = index;
        bestDistance = distance;
      }
    }
    matching.push(best);
  }
  const starts = outline.map((entry, index) => {
    const match = matching[index];
    if (match !== undefined) return headings[match]!.markdownStart;
    const after = headings.find(
      (heading) => heading.block?.page !== undefined && heading.block.page >= entry.page
    );
    if (after) return after.markdownStart;
    const before = headings.findLast(
      (heading) => heading.block?.page !== undefined && heading.block.page <= entry.page
    );
    return before?.markdownStart ?? markdown.length;
  });
  const ids = outline.map((entry) =>
    stableUuid(`pdf-outline:${entry.page}:${entry.title}:${entry.position}`)
  );
  const kinds = classifyBookHierarchyEntries(outline);
  return outline.map((entry, index): DocumentDivisionCandidate => {
    const start = starts[index]!;
    const nextIndex = outline.findIndex(
      (candidate, candidateIndex) =>
        candidateIndex > index && candidate.level <= entry.level && starts[candidateIndex]! > start
    );
    const nextPage = nextIndex >= 0 ? outline[nextIndex]!.page : undefined;
    const following = nextIndex >= 0 ? starts[nextIndex] : undefined;
    const end = following !== undefined && following > start ? following : markdown.length;
    const matchIndex = matching[index];
    const match = matchIndex === undefined ? undefined : headings[matchIndex];
    const score = match ? 0.97 : 0.86;
    const kind = kinds[index]!;
    const endPage = nextPage ? nextPage - 1 : pageCount;
    return {
      id: ids[index]!,
      parentId: entry.parentIndex === null ? null : (ids[entry.parentIndex] ?? null),
      kind,
      title: entry.title,
      level: entry.level,
      position: index,
      startSelector: {
        format: "pdf",
        page: entry.page,
        ...(pageLabels[entry.page - 1] ? { pageLabel: pageLabels[entry.page - 1] } : {}),
        bookmark: entry.title,
        ...(match?.block ? { blockId: match.block.id } : {}),
        markdownOffset: start
      },
      endSelector: {
        format: "pdf",
        page: endPage,
        ...(pageLabels[endPage - 1] ? { pageLabel: pageLabels[endPage - 1] } : {}),
        markdownOffset: end
      },
      startPage: entry.page,
      endPage: nextPage ? Math.max(entry.page, nextPage - 1) : pageCount,
      markdownStart: start,
      markdownEnd: end,
      confidence: score,
      evidence: [
        {
          kind: "native-outline",
          source: "pdfjs-outline",
          score: 0.86,
          metadata: {
            page: entry.page,
            ...(pageLabels[entry.page - 1] ? { pageLabel: pageLabels[entry.page - 1] } : {})
          }
        },
        ...(match
          ? [
              {
                kind: "heading-agreement",
                source: "canonical-markdown",
                score: 0.97,
                metadata: { markdownOffset: match.markdownStart }
              }
            ]
          : [])
      ],
      reviewStatus: score >= 0.9 ? "accepted" : "proposed",
      isProcessable: (kind === "chapter" || kind === "appendix") && end > start,
      metadata: { plainOutlineReading: true }
    };
  });
}

// ------------------------------------------------------------------------------------------------
// The outline.
// ------------------------------------------------------------------------------------------------

/**
 * Outline entries that are export debris, not structure: Word bookmarks ("_GoBack", "_Hlk123",
 * "_Toc45"), file names, equation placeholders, and page labels ("Página 1", "Page 12", or a bare
 * number equal to the entry's page). Children of a dropped entry move up to its parent. Past the
 * entry cap the deepest levels are dropped first, the last one kept only as far as needed; a bare
 * number is debris only when `pageNumberEntryShare` of the outline's number-only entries match
 * their pages (numbered poems one per page stay).
 */
function usablePdfOutline(
  outline: PdfOutlineEntry[],
  pageLabels: string[]
): { entries: PdfOutlineEntry[]; debris: number; truncated: boolean } {
  const limits = PDF_BOOK_LIMITS;
  const depth: number[] = [];
  for (const [index, entry] of outline.entries())
    depth.push(
      entry.parentIndex !== null && entry.parentIndex < index ? depth[entry.parentIndex]! + 1 : 0
    );
  const inScope = new Array<boolean>(outline.length).fill(true);
  const truncated = outline.length > limits.maxOutlineEntries;
  if (truncated) {
    const counts: number[] = [];
    for (const level of depth) counts[level] = (counts[level] ?? 0) + 1;
    let total = 0;
    let deepest = -1;
    for (let level = 0; level < counts.length; level += 1) {
      total += counts[level] ?? 0;
      if (total > limits.maxOutlineEntries) break;
      deepest = level;
    }
    // Every level down to `deepest` is kept whole; of the next one, as many entries as still fit,
    // in document order (an entry whose parent is out stays out).
    let room = limits.maxOutlineEntries;
    for (let level = 0; level <= deepest; level += 1) room -= counts[level] ?? 0;
    for (const [index, level] of depth.entries()) {
      const parent = outline[index]!.parentIndex;
      const parentIn = parent === null || parent >= index || inScope[parent]!;
      if (level <= deepest) inScope[index] = true;
      else if (level === deepest + 1 && parentIn && room > 0) {
        inScope[index] = true;
        room -= 1;
      } else inScope[index] = false;
    }
  }
  const numberOnly = outline.filter(
    (entry, index) => inScope[index] && /^\d{1,4}$/.test(canonicalHeadingText(entry.title))
  );
  // Bare numbers are page labels only when (nearly) all of them equal their pages: numbered
  // poems some of which happen to sit on their own page numbers stay.
  const numbersArePages =
    numberOnly.length > 0 &&
    numberOnly.filter((entry) => isPdfPageNumberEntry(entry, pageLabels)).length >=
      limits.pageNumberEntryShare * numberOnly.length;
  const kept = new Map<number, number>();
  const entries: PdfOutlineEntry[] = [];
  let scoped = 0;
  for (const [index, entry] of outline.entries()) {
    if (!inScope[index]) continue;
    scoped += 1;
    if (isPdfOutlineDebris(entry, pageLabels, numbersArePages)) continue;
    let parent = entry.parentIndex;
    while (parent !== null && !kept.has(parent)) parent = outline[parent]?.parentIndex ?? null;
    const parentIndex = parent === null ? null : kept.get(parent)!;
    kept.set(index, entries.length);
    entries.push({
      ...entry,
      level: parentIndex === null ? 0 : entries[parentIndex]!.level + 1,
      parentIndex
    });
  }
  return { entries, debris: scoped - entries.length, truncated };
}

function isPdfPageNumberEntry(entry: PdfOutlineEntry, pageLabels: string[]): boolean {
  const title = entry.title.trim().slice(0, PDF_BOOK_LIMITS.maxLineLength);
  const canonical = canonicalHeadingText(title);
  return (
    /^\d{1,4}$/.test(canonical) &&
    (Number(canonical) === entry.page || pageLabels[entry.page - 1] === title)
  );
}

/**
 * Export debris in an outline entry. `numbersArePages`: whether a bare number equal to its page
 * is a page label (when most number-only entries of the outline are).
 */
export function isPdfOutlineDebris(
  entry: PdfOutlineEntry,
  pageLabels: string[],
  numbersArePages = true
): boolean {
  const title = entry.title.trim().slice(0, PDF_BOOK_LIMITS.maxLineLength);
  if (/^_[A-Za-z0-9_]{2,}$/.test(title)) return true;
  if (/^(?:MTBlankEqn|blank page|página em branco|pagina em branco)$/i.test(title)) return true;
  if (/\.(?:pdf|docx?|odt|rtf|indd|idml|tex|txt|x?html?)$/i.test(title)) return true;
  const canonical = canonicalHeadingText(title);
  if (/^(?:pagina|page|pag|p|seite|pg)\s?\d{1,4}$/.test(canonical)) return true;
  return numbersArePages && isPdfPageNumberEntry(entry, pageLabels);
}

/**
 * Reads a PDF book's outline as its structure: entries are located on the Markdown lines that
 * print their titles (repeated titles near their pages, unique ones ranked by page distance);
 * title, subtitle and author entries printed one after the other become one division; a chapter
 * entry nested under front matter moves up beside it; an entry that is the work itself and holds
 * most of the book without children gets the numbered chapters it contains; then the book
 * classifier (shared with EPUB) decides parts, units and matter, and matter is placed by where it
 * stands.
 */
function detectPdfBookFromOutline(
  outline: PdfOutlineEntry[],
  navigation: PdfNavigation,
  text: PdfBookText,
  blocks: ConversionBlock[],
  contentsBlocks: PdfContentsBlock[],
  budget: PdfBudget,
  warnings: string[]
): DocumentDivisionCandidate[] {
  const markdown = text.markdown;
  const trims = pdfAuthorTrims(outline);
  const located = locatePdfOutlineEntries(
    outline,
    trims,
    text,
    blocks,
    budget,
    pdfInsideContents(contentsBlocks)
  );
  const nodes: EpubBookNode[] = outline.map((entry, index) => {
    const place = located[index];
    const trimmed = trims[index];
    return {
      id: stableUuid(`pdf-outline:${entry.page}:${entry.title}:${entry.position}`),
      href: "",
      fragment: null,
      title: trimmed !== undefined && place?.byTitle !== "full" ? trimmed : entry.title,
      parent: entry.parentIndex,
      start: place?.start,
      textLength: 0,
      evidenceSource: "pdfjs-outline",
      score: place?.heading ? 0.97 : place ? 0.86 : 0.58,
      dropped: false,
      page: entry.page,
      ...(place?.block ? { block: place.block } : {})
    };
  });
  const outlineTitles = new Map(nodes.map((node, index) => [node.id, outline[index]!.title]));
  mergePdfTitleRuns(nodes, text);
  liftPdfChaptersFromMatter(nodes);
  mergePdfSplitOrdinals(nodes, text);
  adoptPdfFlatPartChildren(nodes, text);
  refineDominantPdfEntries(nodes, text);
  startPdfGroupsAtFirstChild(nodes);
  const layout = layoutPdfBookNodes(nodes, text);
  // The classifier judges a contents entry closing the book on the whole text before it.
  const subtreeLetters = nodes.map((node, index) =>
    node.start === undefined || layout.end[index] === undefined
      ? undefined
      : pdfLettersBetween(text, pdfBodyStart(text, node.start, node.title), layout.end[index])
  );
  const kinds = classifyEpubBookNodes(
    nodes,
    { ...layout, ownBody: subtreeLetters },
    markdown.length,
    undefined,
    {
      role: pdfBookHeadingRole,
      groupsUnits: (index, children) =>
        pdfChildrenFormSeries(nodes, children) ||
        (children.length >= 2 &&
          PDF_COLLECTION_TITLE.test(canonicalHeadingText(nodes[index]!.title))),
      contentsBodyLetters: PDF_BOOK_LIMITS.contentsBodyLetters
    }
  );
  placePdfMatterByPosition(nodes, layout, kinds);
  const divisions: DocumentDivisionCandidate[] = [];
  const idsByNode = new Map<number, string>();
  for (const index of layout.live) {
    const node = nodes[index]!;
    const kind = kinds[index] ?? "chapter";
    const start = node.start;
    const end = layout.end[index];
    const derived = node.derivedKind !== undefined;
    const page = node.page ?? node.block?.page;
    const label = page !== undefined ? navigation.pageLabels[page - 1] : undefined;
    const parentId = node.parent === null ? null : (idsByNode.get(node.parent) ?? null);
    idsByNode.set(index, node.id);
    const unit = kind === "chapter" || kind === "appendix";
    divisions.push({
      id: node.id,
      parentId,
      kind,
      title: node.title,
      level: layout.level[index]!,
      position: divisions.length,
      startSelector: {
        format: "pdf",
        ...(page !== undefined ? { page } : {}),
        ...(label ? { pageLabel: label } : {}),
        ...(derived ? {} : { bookmark: node.title }),
        ...(node.block ? { blockId: node.block.id } : {}),
        ...(start !== undefined ? { markdownOffset: start } : {})
      },
      endSelector: { format: "pdf", ...(end !== undefined ? { markdownOffset: end } : {}) },
      ...(page !== undefined ? { startPage: page } : {}),
      ...(start !== undefined ? { markdownStart: start } : {}),
      ...(end !== undefined ? { markdownEnd: end } : {}),
      confidence: derived ? PDF_BOOK_LIMITS.derivedConfidence : node.score,
      evidence: derived
        ? [
            {
              kind: "heading-series",
              source: "canonical-markdown",
              score: PDF_BOOK_LIMITS.derivedConfidence,
              metadata: { markdownOffset: start }
            }
          ]
        : [
            {
              kind: "native-outline",
              source: "pdfjs-outline",
              score: 0.86,
              metadata: {
                ...(node.page ? { page: node.page } : {}),
                ...(label ? { pageLabel: label } : {})
              }
            },
            ...(start !== undefined
              ? [
                  {
                    kind: node.score >= 0.9 ? "heading-agreement" : "page-placement",
                    source: "canonical-markdown",
                    score: node.score,
                    metadata: { markdownOffset: start }
                  }
                ]
              : [])
          ],
      reviewStatus: derived || node.score < 0.9 || node.mergedEntries ? "proposed" : "accepted",
      isProcessable: unit && start !== undefined && end !== undefined && end > start,
      metadata: {
        ...(derived ? { derivedFrom: "markdown" } : {}),
        ...(node.mergedEntries ? { mergedOutlineEntries: node.mergedEntries } : {}),
        ...(!derived && outlineTitles.get(node.id) !== node.title
          ? { outlineTitle: outlineTitles.get(node.id) }
          : {}),
        markdownAligned: start !== undefined
      }
    });
  }
  givePdfGroupTextAUnit(divisions, text);
  addPdfOutlineMatterHeadings(divisions, text);
  guardPdfDivisions(divisions, text, warnings);
  return divisions;
}

interface PdfPlacement {
  start: number;
  heading: boolean;
  block?: ConversionBlock;
  /** Which title the line printed: the outline's own, or the one without an author prefix. */
  byTitle?: "full" | "trimmed";
}

interface PdfOutlineTitle extends PdfContentsEntry {
  trimmed?: PdfContentsEntry;
}

/**
 * Places outline entries on the Markdown (contents pages left out): the best in-order pairing of
 * entry titles with heading and standalone lines. An entry whose title the outline repeats is
 * looked for within `pageSlack` pages of its page; a unique title anywhere, the page distance
 * ranking its prints. An entry left unplaced is looked for between its placed neighbours (also by
 * its title without an author prefix; a repeated title near its page shifted by the offset the
 * unique titles show, or anywhere between them when those pages disagree), then starts at the
 * first heading on or after its page, else where the text of its page begins.
 */
function locatePdfOutlineEntries(
  outline: PdfOutlineEntry[],
  trims: Array<string | undefined>,
  text: PdfBookText,
  blocks: ConversionBlock[],
  budget: PdfBudget,
  insideContents: (line: PdfBookLine) => boolean
): Array<PdfPlacement | undefined> {
  const limits = PDF_BOOK_LIMITS;
  const titleEntry = (title: string): PdfContentsEntry => {
    const canonical = canonicalHeadingText(title.slice(0, limits.maxLineLength));
    return { canonical, key: pdfMatchKey(canonical), depth: 0 };
  };
  const entries: PdfOutlineTitle[] = outline.map((item, index) => {
    const trimmed = trims[index];
    return {
      ...titleEntry(item.title),
      ...(trimmed !== undefined ? { trimmed: titleEntry(trimmed) } : {})
    };
  });
  // Outline titles carry no page numbers: a title is unique by its whole text ("Chapter 4").
  const titleCounts = new Map<string, number>();
  for (const item of entries)
    titleCounts.set(item.canonical, (titleCounts.get(item.canonical) ?? 0) + 1);
  const unique = (index: number) => titleCounts.get(entries[index]!.canonical) === 1;
  const lines = text.lines.filter((line) => !insideContents(line));
  // A line without a page of its own lies between the pages of the nearest lines that have one.
  const lineIndex = new Map(lines.map((line, index) => [line.start, index]));
  const pageBefore: number[] = [];
  const pageAfter: number[] = [];
  const pageOf = (line: PdfBookLine) => line.block?.page ?? text.pageAt(line.start);
  // A page the offsets of the outline are measured on: a heading's own block, or a known page.
  const knownPage = (line: PdfBookLine) =>
    line.block?.page ?? (text.pageKnown(line.start) ? text.pageAt(line.start) : undefined);
  let known = 1;
  for (const line of lines) {
    known = pageOf(line) ?? known;
    pageBefore.push(known);
  }
  known = Number.POSITIVE_INFINITY;
  for (const line of lines.toReversed()) {
    known = pageOf(line) ?? known;
    pageAfter.push(known);
  }
  pageAfter.reverse();
  const distance = (page: number, line: PdfBookLine) => {
    const index = lineIndex.get(line.start)!;
    return page < pageBefore[index]!
      ? pageBefore[index]! - page
      : page > pageAfter[index]!
        ? page - pageAfter[index]!
        : 0;
  };
  // "Authors. Title" never lands on the line that prints only its authors.
  const authorsOnly = (index: number, line: PdfBookLine) => {
    const { key, trimmed } = entries[index]!;
    return (
      trimmed !== undefined &&
      key.startsWith(line.key) &&
      line.key.length <= key.length - trimmed.key.length
    );
  };
  // How often each title is printed, and the offset of the outline's pages that the titles printed
  // once show (estimated before matching, for the plain lines).
  const printCounts = new Map<string, number>();
  for (const line of lines) printCounts.set(line.key, (printCounts.get(line.key) ?? 0) + 1);
  const printedOnce = new Map<string, PdfBookLine>();
  for (const line of lines) if (printCounts.get(line.key) === 1) printedOnce.set(line.key, line);
  const early = pdfPageOffset(
    outline.flatMap((item, index) => {
      const line = unique(index) ? printedOnce.get(entries[index]!.key) : undefined;
      const page = line ? knownPage(line) : undefined;
      return page === undefined ? [] : [page - item.page];
    })
  );
  // A line that opens its page and prints a title printed more than once is a running head.
  const opensPage = (line: PdfBookLine) => {
    const page = text.pageAt(line.start);
    return page !== undefined && line.start > 0 && text.pageAt(line.start - 1) !== page;
  };
  // A plain line (a quotation, a running head, a title in the text) prints an entry's title only
  // on the entry's page, corrected by the offset, and never as a running head; a heading anywhere.
  // Where the line's page is not known (stale block offsets), the rule cannot be applied.
  const plainPrints = (
    index: number,
    line: PdfBookLine,
    shift: { offset: number; hold: boolean }
  ) => {
    if (line.heading || !text.pageKnown(line.start)) return true;
    if (opensPage(line) && (printCounts.get(line.key) ?? 0) > 1) return false;
    return (
      !shift.hold ||
      distance(outline[index]!.page + shift.offset, line) <= limits.plainLinePageSlack
    );
  };
  // The page an entry's title is printed on, by the offset the titles printed once show.
  const printedPage = (index: number) => outline[index]!.page + (early.hold ? early.offset : 0);
  const accept = (index: number, line: PdfBookLine) =>
    !authorsOnly(index, line) &&
    plainPrints(index, line, early) &&
    (unique(index) || distance(printedPage(index), line) <= limits.pageSlack);
  const matches = matchPdfContents(entries, lines, budget, {
    keepRepeated: true,
    repeats: text.repeats,
    unique,
    accept,
    distance: (index, line) => distance(printedPage(index), line)
  });
  const located: Array<PdfPlacement | undefined> = new Array(outline.length).fill(undefined);
  const placeOn = (line: PdfBookLine, byTitle: "full" | "trimmed"): PdfPlacement => ({
    start: line.start,
    heading: line.heading,
    byTitle,
    ...(line.block ? { block: line.block } : {})
  });
  for (const match of matches) {
    // A line that also prints the title without its authors is that title's.
    const trimmed = entries[match.entryIndex]!.trimmed;
    located[match.entryIndex] = placeOn(
      match.line,
      trimmed && pdfContentsEntryMatches(trimmed, match.line) ? "trimmed" : "full"
    );
  }
  // The pages the unique titles were found on tell whether the outline's pages can be trusted
  // (hand-made bookmarks, broken page numbers) and by how much they are off.
  const shift = pdfPageOffset(
    matches.flatMap((match) => {
      const page = knownPage(match.line);
      return unique(match.entryIndex) && page !== undefined
        ? [page - outline[match.entryIndex]!.page]
        : [];
    })
  );
  const { offset, hold: pagesHold } = shift;
  const acceptBetween = (index: number, line: PdfBookLine) =>
    !authorsOnly(index, line) &&
    plainPrints(index, line, shift) &&
    (unique(index) ||
      !pagesHold ||
      distance(outline[index]!.page + offset, line) <= limits.pageSlack);
  const used = new Set(matches.map((match) => match.line.start));
  const titleOf = (index: number, line: PdfBookLine) => {
    const title = entries[index]!;
    if (title.trimmed && pdfContentsEntryMatches(title.trimmed, line)) return "trimmed";
    return pdfContentsEntryMatches(title, line) ? "full" : undefined;
  };
  // An entry of the previous entry's page printed among the title lines right under that entry's
  // line, with nothing between them (a subtitle or an author line listed as an entry of its own):
  // that entry's title block, whatever the page the line reads.
  for (const [index, item] of outline.entries()) {
    const before = located[index - 1];
    if (located[index] || !before || outline[index - 1]!.page !== item.page) continue;
    let line = text.lineByStart.get(before.start);
    for (let step = 0; line && step < limits.contentsHeadingPeekLines; step += 1) {
      line = nextPdfTitleLine(text, line);
      if (!line || used.has(line.start) || authorsOnly(index, line)) continue;
      const byTitle = titleOf(index, line);
      if (!byTitle) continue;
      located[index] = placeOn(line, byTitle);
      used.add(line.start);
      break;
    }
  }
  // Entries listed side by side on one page may print in either order: look for each one left
  // unplaced between the entries placed on earlier and on later pages.
  const byPage = outline
    .map((item, index) => ({ page: item.page, start: located[index]?.start }))
    .filter((value): value is { page: number; start: number } => value.start !== undefined)
    .toSorted((left, right) => left.page - right.page);
  const bounds = (page: number) => {
    let lower = -1;
    let upper = text.markdown.length + 1;
    for (const value of byPage) {
      if (value.page < page) lower = Math.max(lower, value.start);
      else if (value.page > page) upper = Math.min(upper, value.start);
    }
    return { lower, upper };
  };
  for (const [index, item] of outline.entries()) {
    if (located[index]) continue;
    const { lower, upper } = bounds(item.page);
    for (let cursor = pdfLineAfter(lines, lower); cursor < lines.length; cursor += 1) {
      const line = lines[cursor]!;
      if (line.start >= upper || budget.comparisons <= 0) break;
      budget.comparisons -= 1;
      if (used.has(line.start) || !acceptBetween(index, line)) continue;
      if (unique(index) && text.repeats.has(line)) continue;
      const title = entries[index]!;
      const byTitle =
        title.trimmed && pdfContentsEntryMatches(title.trimmed, line)
          ? "trimmed"
          : pdfContentsEntryMatches(title, line)
            ? "full"
            : undefined;
      if (!byTitle) continue;
      located[index] = placeOn(line, byTitle);
      used.add(line.start);
      break;
    }
  }
  // Still unplaced: the first heading printed on or after its page, else where the text of its
  // page begins (the first text block of that page found in the Markdown).
  const headings = lines.filter((line) => line.heading && line.block?.page !== undefined);
  const nextLocated: Array<number | undefined> = new Array(outline.length).fill(undefined);
  for (let index = outline.length - 2; index >= 0; index -= 1)
    nextLocated[index] = located[index + 1]?.start ?? nextLocated[index + 1];
  const pageStart = pdfPageStartFinder(text, blocks);
  let previous = -1;
  // Where the previous entry's own text begins, when it was placed on its title: an entry placed
  // by its page never takes all of it (unless it is that entry's child: a group's own text may be
  // nothing but its heading).
  let previousBody: number | undefined;
  let previousEntry = -1;
  const descends = (index: number, ancestor: number) => {
    for (let parent = outline[index]!.parentIndex; parent !== null;) {
      if (parent === ancestor) return true;
      parent = parent < index ? (outline[parent]?.parentIndex ?? null) : null;
    }
    return false;
  };
  for (const [index, item] of outline.entries()) {
    const place = located[index];
    if (place) {
      if (place.start > previous) {
        previous = place.start;
        previousEntry = index;
        previousBody = place.byTitle ? pdfBodyStart(text, place.start, item.title) : undefined;
      }
      continue;
    }
    const next = nextLocated[index];
    // The page the entry's text is printed on: its outline page, corrected by the offset.
    const page = pagesHold ? item.page + offset : item.page;
    const leavesText = (start: number) =>
      previousBody === undefined ||
      descends(index, previousEntry) ||
      pdfLettersBetween(text, previousBody, start) > 0;
    const placed = headings.find(
      (line) =>
        line.block!.page! >= page &&
        line.start > previous &&
        (next === undefined || line.start < next)
    );
    if (placed && placed.block!.page! <= page + limits.pageSlack && leavesText(placed.start)) {
      located[index] = { start: placed.start, heading: false, block: placed.block! };
      previous = placed.start;
      previousBody = undefined;
      continue;
    }
    const start = pageStart(page, previous + 1, next ?? text.markdown.length);
    if (start === undefined || !leavesText(start)) continue;
    located[index] = { start, heading: false };
    previous = start;
    previousBody = undefined;
  }
  return located;
}

/**
 * The offset of an outline's pages from the pages its titles are printed on (the median), and
 * whether the pages hold: too few to tell, or most within `pageSlack` of the median.
 */
function pdfPageOffset(offsets: number[]): { offset: number; hold: boolean } {
  const limits = PDF_BOOK_LIMITS;
  const offset = offsets.toSorted((left, right) => left - right)[offsets.length >> 1] ?? 0;
  const hold =
    offsets.length < limits.minContentsMatches ||
    offsets.filter((value) => Math.abs(value - offset) <= limits.pageSlack).length * 2 >=
      offsets.length;
  return { offset, hold };
}

/** Index of the first line that starts after the offset. */
function pdfLineAfter(lines: PdfBookLine[], offset: number): number {
  let low = 0;
  let high = lines.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (lines[middle]!.start <= offset) low = middle + 1;
    else high = middle;
  }
  return low;
}

/**
 * Finds where a page's text begins in the Markdown: the offset of its first block when the blocks'
 * offsets agree with their pages, else the opening words of the first text blocks of that page,
 * searched in the canonical Markdown between two offsets. The canonical index is built once, and
 * only a bounded number of searches run.
 */
function pdfPageStartFinder(
  text: PdfBookText,
  blocks: ConversionBlock[]
): (page: number, from: number, to: number) => number | undefined {
  const limits = PDF_BOOK_LIMITS;
  let index: CanonicalMarkdownIndex | undefined;
  let searches = 0;
  const byPage = new Map<number, ConversionBlock[]>();
  // The first offset of each page, from blocks whose offsets agree with the page lookup.
  const firstOffset = new Map<number, number>();
  for (const block of blocks) {
    if (
      block.page !== undefined &&
      block.markdownStart !== undefined &&
      text.pageAt(block.markdownStart) === block.page &&
      block.markdownStart < (firstOffset.get(block.page) ?? Number.POSITIVE_INFINITY)
    )
      firstOffset.set(block.page, block.markdownStart);
    if (
      block.page === undefined ||
      !/^(?:text|paragraph|list_item|section_header|title)$/.test(block.type)
    )
      continue;
    const list = byPage.get(block.page) ?? [];
    if (list.length < limits.pageStartBlocks) list.push(block);
    byPage.set(block.page, list);
  }
  return (page, from, to) => {
    const known = firstOffset.get(page);
    if (known !== undefined && known >= from && known < to)
      return text.markdown.lastIndexOf("\n", Math.max(0, known - 1)) + 1;
    for (const block of byPage.get(page) ?? []) {
      const words = canonicalHeadingText(block.text.slice(0, limits.pageStartChars))
        .split(" ")
        .slice(0, limits.pageStartWords);
      if (words.length < limits.pageStartMinWords || searches >= limits.maxPageSearches) continue;
      searches += 1;
      index ??= createCanonicalMarkdownIndex(text.markdown);
      const snippet = words.join(" ");
      let low = 0;
      let high = index.sourceOffsets.length;
      while (low < high) {
        const middle = (low + high) >> 1;
        if (index.sourceOffsets[middle]! < from) low = middle + 1;
        else high = middle;
      }
      const found = index.text.indexOf(snippet, low);
      const offset = found < 0 ? undefined : index.sourceOffsets[found];
      if (offset === undefined || offset >= to) continue;
      return text.markdown.lastIndexOf("\n", Math.max(0, offset - 1)) + 1;
    }
    return undefined;
  };
}

/** Book-node layout for PDF books, with own text read from the letter counts. */
function layoutPdfBookNodes(nodes: EpubBookNode[], text: PdfBookText): EpubBookLayout {
  const markdown = text.markdown;
  const live = nodes.flatMap((node, index) => (node.dropped ? [] : [index]));
  const level = new Array<number>(nodes.length).fill(0);
  const children: number[][] = nodes.map(() => []);
  for (const index of live) {
    const parent = nodes[index]!.parent;
    level[index] = parent === null ? 0 : level[parent]! + 1;
    if (parent !== null) children[parent]!.push(index);
  }
  const end: Array<number | undefined> = new Array(nodes.length).fill(undefined);
  const ownBody: Array<number | undefined> = new Array(nodes.length).fill(undefined);
  for (const [position, index] of live.entries()) {
    const start = nodes[index]!.start;
    if (start === undefined) continue;
    let ownEnd: number | undefined;
    let boundary: number | undefined;
    for (let cursor = position + 1; cursor < live.length; cursor += 1) {
      const candidate = live[cursor]!;
      const candidateStart = nodes[candidate]!.start;
      if (candidateStart === undefined || candidateStart <= start) continue;
      ownEnd ??= candidateStart;
      if (level[candidate]! <= level[index]!) {
        boundary = candidateStart;
        break;
      }
    }
    end[index] = boundary ?? markdown.length;
    ownBody[index] = pdfLettersBetween(
      text,
      pdfBodyStart(text, start, nodes[index]!.title),
      ownEnd ?? end[index]!
    );
  }
  const subtreeEmpty = new Array<boolean>(nodes.length).fill(false);
  for (const index of live.toReversed()) {
    subtreeEmpty[index] =
      ownBody[index] === 0 && children[index]!.every((child) => subtreeEmpty[child]);
  }
  return { live, level, children, end, ownBody, subtreeEmpty };
}

function pdfSiblingLists(nodes: EpubBookNode[], layout: EpubBookLayout): number[][] {
  const lists = new Map<number | null, number[]>();
  for (const index of layout.live) {
    const parent = nodes[index]!.parent;
    const list = lists.get(parent) ?? [];
    list.push(index);
    lists.set(parent, list);
  }
  return [...lists.values()];
}

function dropPdfNode(nodes: EpubBookNode[], index: number): void {
  const node = nodes[index]!;
  node.dropped = true;
  for (const candidate of nodes) if (candidate.parent === index) candidate.parent = node.parent;
}

const PDF_NAME_CONNECTORS = wordSet(
  "de da do dos das del della di du van von der den la le st and e y et und &"
);

/** Abbreviations whose period never ends an author list ("Dr. Jekyll", "St. Augustine"). */
const PDF_HONORIFICS = wordSet(
  "dr dra mr mrs ms mme mlle st sta sto sr sra srta jr prof profa rev fr pe vol no nr ed eds"
);

/**
 * Proceedings list each paper as "Authors. Title": the division is the title (author names are
 * never divisions). Only a prefix that reads as a list of names is set aside, never at the period
 * of an honorific or an initial.
 */
function withoutPdfAuthorPrefix(title: string): string {
  const bounded = title.slice(0, PDF_BOOK_LIMITS.maxLineLength);
  for (let dot = bounded.indexOf(". "); dot > 0; dot = bounded.indexOf(". ", dot + 2)) {
    const rest = bounded.slice(dot + 2).trim();
    if (rest.split(/\s+/).length < 3) break;
    const prefix = bounded.slice(0, dot);
    const lastWord = prefix.split(/\s+/).at(-1) ?? "";
    if (PDF_HONORIFICS.has(lastWord.toLowerCase()) || /^\p{Letter}$/u.test(lastWord)) continue;
    if (
      isPdfPersonNameLine(prefix) &&
      pdfSeriesNumber(prefix) === null &&
      pdfBookHeadingRole(prefix) === "unknown"
    )
      return title.slice(dot + 2).trim();
  }
  return title;
}

/**
 * Titles without their author prefix, only where the outline lists papers: under an entry named as
 * a collection of works, or when most siblings share the "Authors. Title" shape.
 */
function pdfAuthorTrims(outline: PdfOutlineEntry[]): Array<string | undefined> {
  const trimmed = outline.map((entry) => {
    const title = withoutPdfAuthorPrefix(entry.title);
    return title === entry.title ? undefined : title;
  });
  const siblings = new Map<number | null, number[]>();
  for (const [index, entry] of outline.entries()) {
    const list = siblings.get(entry.parentIndex) ?? [];
    list.push(index);
    siblings.set(entry.parentIndex, list);
  }
  return outline.map((entry, index) => {
    if (trimmed[index] === undefined) return undefined;
    const parent = entry.parentIndex;
    if (
      parent !== null &&
      PDF_COLLECTION_TITLE.test(canonicalHeadingText(outline[parent]?.title ?? ""))
    )
      return trimmed[index];
    const group = siblings.get(parent)!;
    const shaped = group.filter((sibling) => trimmed[sibling] !== undefined).length;
    return shaped >= 2 && shaped * 2 > group.length ? trimmed[index] : undefined;
  });
}

/** "Anne Barton", "Charles Tennyson Turner (1808–1879)", "Mehita Iqani and Wamuwi Mbao". */
function isPdfPersonNameLine(title: string): boolean {
  const cleaned = title
    .slice(0, PDF_BOOK_LIMITS.maxLineLength)
    .replace(/\([^()]{0,30}\)/g, " ")
    .trim();
  if (cleaned.length > 200 || /\d/.test(cleaned)) return false;
  const tokens = cleaned.split(/[\s,]+/).filter(Boolean);
  return (
    tokens.length >= 2 &&
    tokens.length <= 24 &&
    tokens.every(
      (token) =>
        PDF_NAME_CONNECTORS.has(token) ||
        /^\p{Lu}\.$/u.test(token) ||
        (token.length > 1 && /^\p{Lu}[\p{L}'’.-]*$/u.test(token))
    )
  );
}

/**
 * Sibling entries on one page printed one right after the other, with nothing between them (a
 * title, its subtitle and its author listed as separate entries), are one division: the titles
 * joined in print order. Only placed members without children; the first never names a part or an
 * appendix, the others never carry any role (a chapter entry is never swallowed). An author line (a
 * plain line read as names) is left out of the title only where the outline lists papers: under a
 * collection entry, or where at least two such runs end with one; there, front or back matter
 * ("Foreword") also takes the names that sign it, and nothing else, and an author entry of the
 * run's page that the Markdown does not print as a line of its own goes with the run.
 */
function mergePdfTitleRuns(nodes: EpubBookNode[], text: PdfBookText): void {
  const layout = layoutPdfBookNodes(nodes, text);
  const lineOf = (index: number) => {
    const start = nodes[index]!.start;
    return start === undefined ? undefined : text.lineByStart.get(start);
  };
  for (const siblings of pdfSiblingLists(nodes, layout)) {
    const runs: Array<{ members: number[]; signed: boolean; dropped: number }> = [];
    // Author entries the Markdown does not print as a line of their own, beside a run.
    const unplacedNames: Array<{ index: number; run: number }> = [];
    let position = 0;
    while (position < siblings.length) {
      const group = [siblings[position]!];
      for (let next = position + 1; next < siblings.length; next += 1) {
        const candidate = siblings[next]!;
        if (
          nodes[candidate]!.page !== nodes[group[0]!]!.page ||
          layout.children[candidate]!.length > 0 ||
          layout.children[group.at(-1)!]!.length > 0
        )
          break;
        group.push(candidate);
      }
      position += group.length;
      if (group.length < 2) continue;
      const runsBefore = runs.length;
      const placed = group
        .filter((index) => lineOf(index) !== undefined && layout.children[index]!.length === 0)
        .toSorted((left, right) => nodes[left]!.start! - nodes[right]!.start!);
      let run: number[] = [];
      const flush = () => {
        const first = run[0] === undefined ? "unknown" : pdfBookHeadingRole(nodes[run[0]]!.title);
        const signed = first === "frontmatter" || first === "backmatter";
        if (run.length >= 2 && (signed || first === "unknown" || first === "chapter"))
          runs.push({ members: run, signed, dropped: 0 });
        run = [];
      };
      for (const index of placed) {
        const previous = run.at(-1);
        if (previous !== undefined) {
          const next = nextPdfTitleLine(text, lineOf(previous)!);
          const first = pdfBookHeadingRole(nodes[run[0]!]!.title);
          // Matter ("Foreword") only takes its signature: the names printed under it.
          const signs =
            (first !== "frontmatter" && first !== "backmatter") ||
            isPdfPersonNameLine(nodes[index]!.title);
          // The next title line, or the very line of the previous member (placed on its page).
          const adjacent =
            next?.start === nodes[index]!.start || nodes[previous]!.start === nodes[index]!.start;
          if (adjacent && pdfBookHeadingRole(nodes[index]!.title) === "unknown" && signs) {
            run.push(index);
            continue;
          }
          flush();
        }
        run = [index];
      }
      flush();
      if (runs.length > runsBefore)
        for (const index of group)
          if (
            lineOf(index) === undefined &&
            layout.children[index]!.length === 0 &&
            isPdfPersonNameLine(nodes[index]!.title)
          )
            unplacedNames.push({ index, run: runs.length - 1 });
    }
    const parent = nodes[siblings[0]!]!.parent;
    const endsWithAuthor = (members: number[]) =>
      !lineOf(members.at(-1)!)!.heading && isPdfPersonNameLine(nodes[members.at(-1)!]!.title);
    const papers =
      (parent !== null && PDF_COLLECTION_TITLE.test(canonicalHeadingText(nodes[parent]!.title))) ||
      runs.filter((run) => !run.signed && endsWithAuthor(run.members)).length >= 2;
    if (papers)
      for (const { index, run } of unplacedNames) {
        nodes[index]!.dropped = true;
        runs[run]!.dropped += 1;
      }
    for (const { members, signed, dropped } of runs) {
      if (signed && !papers) continue;
      const titles = members.map((index) => nodes[index]!.title);
      if (signed) titles.length = 1;
      else if (papers && endsWithAuthor(members)) titles.pop();
      const keep = nodes[members[0]!]!;
      keep.title = titles.join(": ");
      keep.mergedEntries = members.length + dropped;
      for (const index of members.slice(1)) nodes[index]!.dropped = true;
    }
  }
}

/**
 * An entry named as a chapter ("Capítulo 1") nested under front or back matter ("Introducción")
 * is misnested: it moves up beside that entry, with the siblings after it.
 */
function liftPdfChaptersFromMatter(nodes: EpubBookNode[]): void {
  for (const [index, node] of nodes.entries()) {
    if (node.dropped || node.parent === null) continue;
    const parent = nodes[node.parent]!;
    const parentRole = pdfBookHeadingRole(parent.title);
    if (parentRole !== "frontmatter" && parentRole !== "backmatter") continue;
    if (pdfBookHeadingRole(node.title) !== "chapter") continue;
    const parentIndex = node.parent;
    for (const sibling of nodes.slice(index))
      if (sibling.parent === parentIndex) sibling.parent = parent.parent;
  }
}

/**
 * A numbered chapter split over two entries ("CAPITULO I", then its title as the only child, with
 * no text between them) is one division with both titles.
 */
function mergePdfSplitOrdinals(nodes: EpubBookNode[], text: PdfBookText): void {
  const layout = layoutPdfBookNodes(nodes, text);
  for (const index of layout.live) {
    const node = nodes[index]!;
    const children = layout.children[index]!;
    if (node.dropped || !isPdfBareOrdinal(node.title) || children.length !== 1) continue;
    const child = nodes[children[0]!]!;
    if (
      layout.children[children[0]!]!.length > 0 ||
      child.start === undefined ||
      layout.ownBody[index] !== 0 ||
      isPdfBareOrdinal(child.title) ||
      pdfBookHeadingRole(child.title) !== "unknown"
    )
      continue;
    node.title = `${node.title}: ${child.title}`;
    dropPdfNode(nodes, children[0]!);
  }
}

/**
 * An outline that lists parts and chapters as siblings ("Part One", "Chapter 1", "Chapter 2",
 * "Part Two"...) nests each chapter under the part before it, up to the next part, back matter
 * or appendix.
 */
function adoptPdfFlatPartChildren(nodes: EpubBookNode[], text: PdfBookText): void {
  const layout = layoutPdfBookNodes(nodes, text);
  for (const siblings of pdfSiblingLists(nodes, layout)) {
    for (const [position, index] of siblings.entries()) {
      if (pdfBookHeadingRole(nodes[index]!.title) !== "part") continue;
      if (layout.children[index]!.some((child) => !layout.subtreeEmpty[child])) continue;
      for (const sibling of siblings.slice(position + 1)) {
        const role = pdfBookHeadingRole(nodes[sibling]!.title);
        if (role === "part" || role === "backmatter" || role === "appendix") break;
        nodes[sibling]!.parent = index;
      }
    }
  }
}

/**
 * A title that is only the plural name of collected works, optionally with a generic qualifier
 * ("Long Papers", "Contos", "Selected Essays"): the entry groups them, each one a unit. The whole
 * title must be that name, never a prefix ("Papers on Method" is a chapter).
 */
const PDF_COLLECTION_TITLE = new RegExp(
  `^(?:(?:${phrases("long, short, full, selected, collected, invited, regular, research").join(
    "|"
  )}) )?(?:${phrases(
    "papers, articles, artigos, articulos, contributions, contribuicoes, contribuciones",
    "essays, ensaios, ensayos, stories, short stories, tales, contos, cuentos, poems, poemas",
    "lectures, conferencias, palestras, sermons, sermoes, sermones, letters, cartas"
  ).join("|")})$`
);

/** Content children that carry one series' numbers (Lesson 1, Lesson 2...): units of a group. */
function pdfChildrenFormSeries(nodes: EpubBookNode[], children: number[]): boolean {
  if (children.length < PDF_BOOK_LIMITS.minSeriesMembers) return false;
  const numbers = children.map((child) => pdfSeriesNumber(nodes[child]!.title));
  const word = numbers[0]?.word;
  if (!word) return false;
  return numbers.every(
    (number, position) => number?.word === word && number.value === position + 1
  );
}

/**
 * When an outline entry without children holds most of the book and is the work itself (at most
 * `maxWorkBodyEntries` body entries beside it) or front or back matter the unbookmarked work
 * follows (a "Prologue" over the whole novel), the outline lacks the chapter level: a numbered
 * series of headings or of lines that are nothing but an ordinal inside it (1, 2, 3... with a few
 * lost by the converter) supplies it, if the series starts near the entry's start and spreads
 * across it. The markers follow a front or back matter entry as its siblings; they nest under any
 * other entry. Their ids come from the entry, the title and its occurrence.
 */
function refineDominantPdfEntries(nodes: EpubBookNode[], text: PdfBookText): void {
  const limits = PDF_BOOK_LIMITS;
  const markdown = text.markdown;
  const layout = layoutPdfBookNodes(nodes, text);
  const bodyEntries = (parent: number | null) =>
    layout.live.filter((index) => {
      if (nodes[index]!.parent !== parent || layout.subtreeEmpty[index]) return false;
      const role = pdfBookHeadingRole(nodes[index]!.title);
      return role === "unknown" || role === "chapter";
    }).length;
  for (const index of layout.live.toReversed()) {
    const node = nodes[index]!;
    const start = node.start;
    const end = layout.end[index];
    if (start === undefined || end === undefined || layout.children[index]!.length > 0) continue;
    if (end - start <= limits.dominantShare * markdown.length) continue;
    const role = pdfBookHeadingRole(node.title);
    const beside = role === "frontmatter" || role === "backmatter";
    // A front or back matter entry never holds the work: the unbookmarked work follows it.
    if (!beside && bodyEntries(node.parent) > limits.maxWorkBodyEntries) continue;
    const { lines: series } = findPdfHeadingSeries(
      text,
      text.lines.filter(
        (line) =>
          // A member on the entry's own line counts unless it is the entry's title.
          (line.start > start ||
            (line.start === start && line.canonical !== canonicalHeadingText(node.title))) &&
          line.start < end &&
          (line.heading || isPdfBareOrdinal(line.title))
      ),
      start,
      end
    );
    if (series.length === 0) continue;
    const lead = pdfLettersBetween(text, start, series[0]!.start);
    const total = pdfLettersBetween(text, start, end);
    if (lead > Math.max(limits.markerLeadFloor, limits.markerLeadShare * total)) continue;
    if (series.at(-1)!.start - start < limits.markerTailShare * (end - start)) continue;
    const occurrences = new Map<string, number>();
    const derived = series.map((line): EpubBookNode => {
      const canonical = canonicalHeadingText(line.title);
      const occurrence = occurrences.get(canonical) ?? 0;
      occurrences.set(canonical, occurrence + 1);
      return {
        id: stableUuid(`${node.id}:${canonical}:${occurrence}`),
        href: "",
        fragment: null,
        title: line.title,
        parent: beside ? node.parent : index,
        start: line.start,
        textLength: 0,
        evidenceSource: "canonical-markdown",
        score: limits.derivedConfidence,
        dropped: false,
        derivedKind: "chapter",
        ...(line.block ? { block: line.block } : {}),
        ...(line.block?.page !== undefined ? { page: line.block.page } : {})
      };
    });
    for (const candidate of nodes)
      if (candidate.parent !== null && candidate.parent > index) candidate.parent += derived.length;
    nodes.splice(index + 1, 0, ...derived);
  }
}

/** An entry the Markdown does not show starts where its first placed descendant does. */
function startPdfGroupsAtFirstChild(nodes: EpubBookNode[]): void {
  for (let index = nodes.length - 1; index >= 0; index -= 1) {
    const node = nodes[index]!;
    if (node.dropped || node.start !== undefined) continue;
    const first = nodes.find(
      (candidate) =>
        !candidate.dropped && candidate.parent === index && candidate.start !== undefined
    );
    if (first) node.start = first.start;
  }
}

/**
 * Matter by where it stands: among the top-level entries and the members of a part, an entry
 * named as front or back matter is front matter before the first unit (or part), back matter after
 * the last and a chapter between them (its sections then read as a unit's). A contents label
 * between units keeps its kind.
 */
function placePdfMatterByPosition(
  nodes: EpubBookNode[],
  layout: EpubBookLayout,
  kinds: Array<DocumentDivisionKind | undefined>
): void {
  const demote = (index: number) => {
    for (const child of layout.children[index]!) {
      if (kinds[child] === "frontmatter" || kinds[child] === "part") kinds[child] = "subsection";
      demote(child);
    }
  };
  for (const siblings of pdfSiblingLists(nodes, layout)) {
    const parent = nodes[siblings[0]!]!.parent;
    if (parent !== null && kinds[parent] !== "part") continue;
    const named = (index: number) => {
      const role = pdfBookHeadingRole(nodes[index]!.title);
      return role === "frontmatter" || role === "backmatter" ? role : undefined;
    };
    const unitStarts = siblings.flatMap((index) =>
      (kinds[index] === "chapter" || kinds[index] === "appendix" || kinds[index] === "part") &&
      nodes[index]!.start !== undefined &&
      (kinds[index] !== "chapter" || named(index) === undefined)
        ? [nodes[index]!.start!]
        : []
    );
    if (unitStarts.length === 0) continue;
    const first = Math.min(...unitStarts);
    const last = Math.max(...unitStarts);
    for (const index of siblings) {
      const kind = kinds[index];
      const start = nodes[index]!.start;
      const role = named(index);
      if (role === undefined || start === undefined) continue;
      if (kind === "chapter") {
        // A leaf entry named as matter that the classifier read as a chapter is matter when it
        // stands before the first unit or after the last.
        if (layout.children[index]!.length > 0) continue;
        if (start < first) kinds[index] = "frontmatter";
        else if (start > last) kinds[index] = "backmatter";
        continue;
      }
      if (kind !== "frontmatter" && kind !== "backmatter") continue;
      if (start < first) kinds[index] = "frontmatter";
      else if (start > last) kinds[index] = "backmatter";
      else if (
        start > first &&
        start < last &&
        !isPdfContentsLabel(nodes[index]!.title) &&
        !layout.subtreeEmpty[index]
      ) {
        kinds[index] = "chapter";
        demote(index);
      }
    }
  }
}

/**
 * Completes an outline with the matter its bookmarks leave out, read from Markdown headings named
 * as matter: front matter printed before the first bookmarked division, a unit's own references or
 * notes inside it (a sub-division of that unit), and back matter that closes the book after the
 * last unit's start (`pdfClosesBook`: the last unit then ends there; any other heading stays inside
 * it). Only non-processable divisions are added, each marked derived and proposed, with ids from
 * the parent, the title and its occurrence.
 */
function addPdfOutlineMatterHeadings(
  divisions: DocumentDivisionCandidate[],
  text: PdfBookText
): void {
  const located = divisions.filter((division) => division.markdownStart !== undefined);
  const units = located
    .filter((division) => division.isProcessable && division.markdownEnd !== undefined)
    .toSorted((left, right) => left.markdownStart! - right.markdownStart!);
  if (units.length === 0) return;
  const firstStart = Math.min(...located.map((division) => division.markdownStart!));
  const lastUnit = units.at(-1)!;
  const lastDepth = text.lineByStart.get(lastUnit.markdownStart!)?.depth ?? 0;
  const starts = new Set(located.map((division) => division.markdownStart!));
  const startList = [...starts];
  const titleKeys = new Set(
    divisions.map((division) => pdfMatchKey(canonicalHeadingText(division.title)))
  );
  const unitOf = (offset: number) => {
    let low = 0;
    let high = units.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (units[middle]!.markdownStart! < offset) low = middle + 1;
      else high = middle;
    }
    const unit = units[low - 1];
    return unit && offset < unit.markdownEnd! ? unit : undefined;
  };
  // A heading printed inside an earlier unit too is every unit's own, even in the last one.
  const innerKeys = new Set<string>();
  for (const line of text.lines) {
    if (!line.heading) continue;
    const unit = unitOf(line.start);
    if (unit && unit !== lastUnit) innerKeys.add(line.key);
  }
  const added: DocumentDivisionCandidate[] = [];
  const occurrences = new Map<string, number>();
  const derive = (
    line: PdfBookLine,
    kind: DocumentDivisionKind,
    parent: DocumentDivisionCandidate | null
  ): DocumentDivisionCandidate => {
    const seed = `${parent?.id ?? "pdf-book-matter"}:${line.canonical}`;
    const occurrence = occurrences.get(seed) ?? 0;
    occurrences.set(seed, occurrence + 1);
    return {
      id: stableUuid(`${seed}:${occurrence}`),
      parentId: parent?.id ?? null,
      kind,
      title: pdfDisplayTitle(line.title),
      level: parent ? parent.level + 1 : 0,
      position: 0,
      startSelector: {
        format: "pdf",
        ...(line.block?.page !== undefined ? { page: line.block.page } : {}),
        ...(line.block ? { blockId: line.block.id } : {}),
        markdownOffset: line.start
      },
      endSelector: { format: "pdf" },
      ...(line.block?.page !== undefined ? { startPage: line.block.page } : {}),
      markdownStart: line.start,
      // Set below, once every added division is known.
      markdownEnd: line.end,
      confidence: PDF_BOOK_LIMITS.derivedConfidence,
      evidence: [
        {
          kind: "heading",
          source: "canonical-markdown",
          score: PDF_BOOK_LIMITS.derivedConfidence,
          metadata: { markdownOffset: line.start }
        }
      ],
      reviewStatus: "proposed",
      isProcessable: false,
      metadata: { derivedFrom: "markdown-heading" }
    };
  };
  let trailing: number | undefined;
  for (const line of text.lines) {
    if (!line.heading || starts.has(line.start) || titleKeys.has(line.key)) continue;
    const role = pdfBookHeadingRole(line.title);
    if (line.start < firstStart) {
      if (role !== "frontmatter" && !PDF_ACKNOWLEDGEMENTS.test(line.canonical)) continue;
      added.push(derive(line, "frontmatter", null));
      continue;
    }
    if (role !== "backmatter" || pdfContinuesTitle(text, startList, line)) continue;
    const unit = unitOf(line.start);
    if (trailing !== undefined && line.start > trailing) {
      added.push(derive(line, "backmatter", null));
    } else if (unit === lastUnit && pdfClosesBook(line, innerKeys, lastDepth)) {
      // Back matter after the last unit: it closes that unit and every division running over it.
      trailing = line.start;
      added.push(derive(line, "backmatter", null));
    } else if (unit && PDF_UNIT_REFERENCES.test(line.canonical)) {
      added.push(derive(line, "backmatter", unit));
    }
  }
  if (added.length === 0) return;
  if (trailing !== undefined)
    for (const division of divisions)
      if (
        division.markdownStart !== undefined &&
        division.markdownEnd !== undefined &&
        division.markdownStart < trailing &&
        division.markdownEnd > trailing
      ) {
        division.markdownEnd = trailing;
        division.endSelector = { ...division.endSelector, markdownOffset: trailing };
      }
  // An added division ends where the next division (added or not) starts, inside its parent.
  const allStarts = [...located, ...added].map((division) => division.markdownStart!);
  for (const division of added) {
    const parentEnd =
      division.parentId === null
        ? text.markdown.length
        : (divisions.find((other) => other.id === division.parentId)?.markdownEnd ??
          text.markdown.length);
    const end = Math.min(
      parentEnd,
      ...allStarts.filter((start) => start > division.markdownStart!)
    );
    division.markdownEnd = end;
    division.endSelector = { format: "pdf", markdownOffset: end };
  }
  // Each added division goes before the first outline division that starts after it.
  for (const division of added) {
    const before = divisions.findIndex(
      (other) => other.markdownStart !== undefined && other.markdownStart > division.markdownStart!
    );
    divisions.splice(before < 0 ? divisions.length : before, 0, division);
  }
  divisions.forEach((division, position) => {
    division.position = position;
  });
}

/**
 * A part whose own text before its first child is more than an epigraph (`groupTextFloor`) gives
 * that text a unit of its own (marked derived), so no such text falls out of every unit.
 */
function givePdfGroupTextAUnit(divisions: DocumentDivisionCandidate[], text: PdfBookText): void {
  for (let index = divisions.length - 1; index >= 0; index -= 1) {
    const group = divisions[index]!;
    if (group.kind !== "part" || group.markdownStart === undefined) continue;
    const firstChild = divisions.find(
      (candidate) => candidate.parentId === group.id && candidate.markdownStart !== undefined
    );
    if (!firstChild || firstChild.markdownStart! <= group.markdownStart) continue;
    if (
      pdfLettersBetween(
        text,
        pdfBodyStart(text, group.markdownStart, group.title),
        firstChild.markdownStart!
      ) <= PDF_BOOK_LIMITS.groupTextFloor
    )
      continue;
    divisions.splice(index + 1, 0, {
      id: stableUuid(`${group.id}:0:${canonicalHeadingText(group.title)}`),
      parentId: group.id,
      kind: "chapter",
      title: group.title,
      level: group.level + 1,
      position: 0,
      startSelector: { format: "pdf", markdownOffset: group.markdownStart },
      endSelector: { format: "pdf", markdownOffset: firstChild.markdownStart! },
      ...(group.startPage !== undefined ? { startPage: group.startPage } : {}),
      markdownStart: group.markdownStart,
      markdownEnd: firstChild.markdownStart!,
      confidence: PDF_BOOK_LIMITS.derivedConfidence,
      evidence: [
        {
          kind: "group-text",
          source: "canonical-markdown",
          score: PDF_BOOK_LIMITS.derivedConfidence,
          metadata: { markdownOffset: group.markdownStart }
        }
      ],
      reviewStatus: "proposed",
      isProcessable: true,
      metadata: { derivedFrom: "group-text" }
    });
  }
  divisions.forEach((division, position) => {
    division.position = position;
  });
}
