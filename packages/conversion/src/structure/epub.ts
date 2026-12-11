import { posix } from "node:path";

import type { DocumentDivisionCandidate, DocumentDivisionKind } from "@app/domain";
import { unzipSync } from "fflate";
import { DOMParser } from "linkedom";

import type { ConversionBlock, MarkdownConversionResult } from "../types.js";
import { divisionsFromBookMarkdown } from "./book-markdown.js";
import { bookHeadingRole, classifyBookHierarchyEntries } from "./book-roles.js";
import {
  averageConfidence,
  canonicalHeadingText,
  type CanonicalMarkdownIndex,
  classifyDivision,
  createCanonicalMarkdownIndex,
  foldHeadingText,
  isCanonicalWordBoundary,
  markdownHeadingLines,
  parseRomanNumeral,
  similarCanonicalTitle,
  stableUuid,
  stripClosingHeadingHashes,
  type StructureDetectionInput,
  type StructureDetectionResult
} from "./shared.js";

const MAX_EPUB_ENTRIES = 4_000;

const MAX_EPUB_ENTRY_BYTES = 32 * 1024 * 1024;

const MAX_EPUB_TOTAL_BYTES = 512 * 1024 * 1024;

/**
 * Cut-offs of the EPUB book detector. Each is a structural bound (a count, a size or a share of the
 * book), never fitted to one document; `epub-book.test.ts` pins both sides of every one.
 */
export const EPUB_BOOK_LIMITS = {
  /** Letters of own text below which an entry only titles what follows (a title page or line). */
  ownTextFloor: 500,
  /** Share of the book an entry titled as the book spans before its tables count as its text. */
  minTableWorkShare: 0.2,
  /** A heading longer than this with nothing under it is text set as a heading (a dedication). */
  maxTitleLineLength: 100,
  /** Characters of one Markdown line (or of a blank run) read before any pattern runs on it. */
  maxLineLength: 200,
  /** Share of the book an entry without children spans before the Markdown may divide it... */
  dominantShare: 0.5,
  /** ...when it is the work itself: titled as the book, or among at most this many body entries. */
  maxWorkBodyEntries: 2,
  /** Numbered headings (1, 2, 3...) or date lines needed to read a chapter level from the text. */
  minDerivedMarkers: 3,
  /** Date lines needed to read an entry as a diary. */
  minDiaryDates: 12,
  /** The first derived marker starts within this share of the entry's range... */
  markerLeadShare: 0.1,
  /** ...or within this many characters of the end of its heading line... */
  markerLeadFloor: 2_000,
  /** ...and the last one lies past this share of the range (markers spread across it). */
  markerTailShare: 0.5,
  /** Bare ordinals (II, III...) after a titled entry needed to read them as its continuation. */
  minOrdinalRun: 2,
  /**
   * Letters of a group's own text, before its first member, that may stay outside every unit (a
   * part's title and epigraph); a group holding more gives that text a unit of its own.
   */
  maxGroupLeadLetters: 1_000,
  /** A navigation whose one repeated title names more than this share of its entries... */
  pageLocatorShare: 0.5,
  /** ...and that has at least this many entries may locate page files, not divisions... */
  pageLocatorMinEntries: 4,
  /** ...and gives way to the Markdown's divisions only when those hold this many units. */
  minFallbackUnits: 2,
  /** A title line completing a bare ordinal ("II" + "TORRENT OF MADMEN") has at least... */
  minCompletedTitleLength: 3,
  /** ...and at most this many characters. */
  maxCompletedTitleLength: 100,
  /** A title found within this many characters of its file's text start agrees with that file. */
  titleInFileWindow: 600,
  /** Characters before a file's located text searched for the heading that opens it. */
  headingLookback: 300,
  /** A located passage of a file confirms the closest title at most this many characters before. */
  titleConfirmWindow: 12_000,
  /** Occurrences of a title read in the text (a title printed everywhere anchors nothing). */
  maxTitleOccurrences: 80,
  /** Title-to-heading fuzzy comparisons for one navigation (past it, exact matches only). */
  maxFuzzyComparisons: 200_000,
  /** Positions of a title's rarest word examined when looking for the title in the text. */
  maxTitleWordScan: 20_000,
  /** Confidence of a division read from the Markdown, below every navigation entry. */
  derivedConfidence: 0.7
} as const;

export function detectEpubStructure(
  data: Uint8Array,
  documentKind: StructureDetectionInput["documentKind"] = "book",
  conversion?: MarkdownConversionResult
): StructureDetectionResult {
  const entries = readSafeEpubEntries(data);
  const container = decodeRequired(entries, "META-INF/container.xml");
  const containerDocument = parseXml(container);
  const rootfile = containerDocument.querySelector("rootfile")?.getAttribute("full-path");
  if (!rootfile) throw new Error("epub_container_missing_rootfile");
  const normalizedRootfile = safeArchivePath(rootfile);
  const opf = parseXml(decodeRequired(entries, normalizedRootfile));
  const opfDirectory = posix.dirname(normalizedRootfile);
  const manifest = new Map<string, { href: string; mediaType: string; properties: string }>();
  for (const item of opf.querySelectorAll("manifest item")) {
    const id = item.getAttribute("id");
    const href = item.getAttribute("href");
    if (!id || !href) continue;
    manifest.set(id, {
      href: resolveArchivePath(opfDirectory, href),
      mediaType: item.getAttribute("media-type") ?? "",
      properties: item.getAttribute("properties") ?? ""
    });
  }
  const spine = [...opf.querySelectorAll("spine itemref")]
    .map((item) => item.getAttribute("idref"))
    .filter((id): id is string => Boolean(id))
    .map((id) => manifest.get(id)?.href)
    .filter((href): href is string => Boolean(href));
  const navItem = [...manifest.values()].find((item) =>
    item.properties.split(/\s+/).includes("nav")
  );
  const ncxId = opf.querySelector("spine")?.getAttribute("toc");
  const ncxItem = ncxId
    ? manifest.get(ncxId)
    : [...manifest.values()].find((item) => item.mediaType === "application/x-dtbncx+xml");
  const navigation = navItem
    ? readEpub3Navigation(entries, navItem.href, opfDirectory)
    : ncxItem
      ? readNcxNavigation(entries, ncxItem.href, opfDirectory)
      : [];
  const warnings: string[] = [];
  if (documentKind === "book" && conversion) {
    const metadata = {
      rootfile: normalizedRootfile,
      spineLength: spine.length,
      navigationKind: navItem ? "epub3-nav" : ncxItem ? "epub2-ncx" : "spine"
    };
    if (navigation.length === 0)
      return detectEpubBookFromMarkdown(
        conversion,
        { ...metadata, navigationEntryCount: 0 },
        "structure.epub.navigationMissing"
      );
    const evidence = readOpfEvidence(opf);
    const files = readEpubFiles(entries, navigation);
    const pageLocatorTitle = epubPageLocatorTitle(
      navigation,
      files,
      conversion.markdown,
      evidence.title
    );
    if (pageLocatorTitle !== null) {
      const fallback = detectEpubBookFromMarkdown(
        conversion,
        { ...metadata, navigationEntryCount: navigation.length },
        "structure.epub.navigationUnusable"
      );
      const units = fallback.divisions.filter((division) => division.isProcessable).length;
      if (units >= EPUB_BOOK_LIMITS.minFallbackUnits) return fallback;
    }
    return detectEpubBookFromNavigation({
      navigation,
      spine,
      conversion,
      files,
      evidence,
      pageLocatorTitle,
      metadata
    });
  }
  let rawEntries = navigation;
  if (rawEntries.length === 0) {
    warnings.push("structure.epub.navigationMissing");
    rawEntries = spine.map((href, index) => ({
      href,
      fragment: null,
      title: fileTitle(href),
      level: 0,
      parentIndex: null,
      position: index,
      evidenceSource: "epub-spine",
      score: 0.55
    }));
  }
  const bodies = readEpubBodyText(entries, rawEntries);
  const contentByHref = bodies.text;
  const kinds = classifyEpubEntries(rawEntries, documentKind);
  const alignedOffsets = conversion
    ? alignEpubNavigationToMarkdown(rawEntries, conversion.markdown, bodies.words)
    : null;
  const boundaries = alignedOffsets
    ? epubRangeEnds(
        alignedOffsets,
        rawEntries.map((entry) => entry.level)
      ).boundary
    : null;
  let fallbackMarkdownOffset = 0;
  const ids = rawEntries.map((entry, index) =>
    stableUuid(`epub:${entry.href}#${entry.fragment ?? ""}:${index}`)
  );
  const divisions = rawEntries.map((entry, index): DocumentDivisionCandidate => {
    const href = stripFragment(entry.href);
    const text = contentByHref.get(href) ?? "";
    const fallbackStart = fallbackMarkdownOffset;
    fallbackMarkdownOffset += text.length;
    const alignedStart = alignedOffsets?.[index];
    const start = alignedOffsets ? alignedStart : fallbackStart;
    const nextBoundary = alignedStart !== undefined ? boundaries?.[index] : undefined;
    const end = alignedOffsets
      ? alignedStart === undefined
        ? undefined
        : (nextBoundary ?? conversion!.markdown.length)
      : fallbackMarkdownOffset;
    const kind = kinds[index]!;
    const processableByKind =
      kind === "chapter" || kind === "article" || kind === "section" || kind === "appendix";
    const isProcessable =
      processableByKind && start !== undefined && end !== undefined && end > start;
    if (processableByKind && !isProcessable)
      warnings.push("structure.epub.unalignedProcessableDivision");
    return {
      id: ids[index]!,
      parentId: entry.parentIndex === null ? null : (ids[entry.parentIndex] ?? null),
      kind,
      title: entry.title || fileTitle(href),
      level: entry.level,
      position: entry.position,
      startSelector: {
        format: "epub",
        href,
        ...(entry.fragment ? { fragment: entry.fragment } : {}),
        ...(start !== undefined ? { markdownOffset: start } : {})
      },
      endSelector: {
        format: "epub",
        href,
        textLength: text.length,
        ...(end !== undefined ? { markdownOffset: end } : {})
      },
      ...(start !== undefined ? { markdownStart: start } : {}),
      ...(end !== undefined ? { markdownEnd: end } : {}),
      confidence:
        alignedOffsets && alignedStart === undefined ? Math.min(entry.score, 0.58) : entry.score,
      evidence: [
        {
          kind: "native-navigation",
          source: entry.evidenceSource,
          score: entry.score,
          metadata: { href }
        },
        ...(alignedOffsets && alignedStart !== undefined
          ? [
              {
                kind: "heading-alignment",
                source: "canonical-markdown",
                score: 0.9,
                metadata: { markdownOffset: alignedStart }
              }
            ]
          : [])
      ],
      reviewStatus:
        alignedOffsets && alignedStart === undefined
          ? "proposed"
          : entry.score >= 0.6
            ? "accepted"
            : "proposed",
      isProcessable,
      metadata: {
        spineIndex: spine.indexOf(href),
        ...(alignedOffsets ? { markdownAligned: alignedStart !== undefined } : {})
      }
    };
  });
  const uniqueWarnings = [...new Set(warnings)];
  const processableKinds = divisions.filter((division) =>
    ["chapter", "article", "section", "appendix"].includes(division.kind)
  );
  const alignmentRatio =
    processableKinds.length === 0
      ? 1
      : processableKinds.filter(
          (division) =>
            division.markdownStart !== undefined && division.markdownEnd! > division.markdownStart
        ).length / processableKinds.length;
  return {
    format: "epub",
    detectorVersion: EPUB_DETECTOR_VERSION,
    overallConfidence:
      navigation.length > 0
        ? conversion
          ? 0.72 + 0.23 * alignmentRatio
          : 0.95
        : conversion
          ? 0.45 + 0.1 * alignmentRatio
          : 0.55,
    divisions,
    warnings: uniqueWarnings,
    metadata: {
      rootfile: normalizedRootfile,
      spineLength: spine.length,
      navigationKind: navItem ? "epub3-nav" : ncxItem ? "epub2-ncx" : "spine",
      ...(conversion ? { markdownAlignmentRatio: alignmentRatio } : {})
    }
  };
}

const EPUB_DETECTOR_VERSION = "epub-navigation-markdown-v3";

interface EpubFileText {
  /** The body's text, whitespace collapsed. */
  text: string;
  /** The same with a space after every block ("<h2>II</h2><p>Text" reads "II Text"). */
  words: string;
  /** The text of the file's first `h1`-`h6`, when it has one. */
  firstHeading?: string;
}

function readEpubFiles(
  entries: Record<string, Uint8Array>,
  navigation: Array<{ href: string }>
): Map<string, EpubFileText> {
  const files = new Map<string, EpubFileText>();
  for (const href of new Set(navigation.map((entry) => stripFragment(entry.href)))) {
    const bytes = entries[href];
    if (!bytes) continue;
    const document = parseXml(new TextDecoder().decode(bytes));
    document
      .querySelectorAll("script, style, iframe, object, embed")
      .forEach((element: Element) => element.remove());
    const body = document.querySelector("body");
    const heading = body
      ?.querySelector("h1, h2, h3, h4, h5, h6")
      ?.textContent?.replace(/\s+/g, " ")
      .trim();
    const text = body?.textContent?.replace(/\s+/g, " ").trim() ?? "";
    for (const block of body?.querySelectorAll(EPUB_BLOCK_ELEMENTS) ?? [])
      block.appendChild(document.createTextNode(" "));
    files.set(href, {
      text,
      words: body?.textContent?.replace(/\s+/g, " ").trim() ?? "",
      ...(heading ? { firstHeading: heading } : {})
    });
  }
  return files;
}

const EPUB_BLOCK_ELEMENTS =
  "p, div, h1, h2, h3, h4, h5, h6, li, dt, dd, td, th, br, blockquote, pre, section, article, tr";

function readEpubBodyText(
  entries: Record<string, Uint8Array>,
  navigation: Array<{ href: string }>
): { text: Map<string, string>; words: Map<string, string> } {
  const files = [...readEpubFiles(entries, navigation)];
  return {
    text: new Map(files.map(([href, file]) => [href, file.text])),
    words: new Map(files.map(([href, file]) => [href, file.words]))
  };
}

/** What the package says the book is called and who made it: title lines repeat these. */
interface OpfEvidence {
  title: string | undefined;
  /** Titles, creators and publishers, canonical. */
  names: string[];
}

function readOpfEvidence(opf: ReturnType<typeof parseXml>): OpfEvidence {
  const names: string[] = [];
  for (const tag of ["title", "creator", "publisher"]) {
    for (const name of [`dc:${tag}`, tag]) {
      for (const element of opf.getElementsByTagName(name)) {
        const value = element.textContent?.replace(/\s+/g, " ").trim() ?? "";
        if (!value) continue;
        names.push(canonicalHeadingText(value));
        if (tag !== "creator") continue;
        // "Wilde, Oscar, 1854-1900" is printed "Oscar Wilde", or by the surname alone.
        const name = value.replace(/,?\s*(?:\d{3,4}\s*-\s*(?:\d{3,4})?|\d{3,4})\s*$/, "");
        const inverted = /^([^,]+),\s*([^,]+)$/.exec(name);
        const surname =
          canonicalHeadingText(inverted ? inverted[1]! : name)
            .split(" ")
            .at(-1) ?? "";
        if (inverted) names.push(canonicalHeadingText(`${inverted[2]} ${inverted[1]}`));
        if (surname.length >= 4) names.push(surname);
      }
    }
  }
  return { title: readOpfTitle(opf), names: [...new Set(names)].filter(Boolean) };
}

function readOpfTitle(opf: ReturnType<typeof parseXml>): string | undefined {
  for (const name of ["dc:title", "title"]) {
    const value = opf.getElementsByTagName(name)[0]?.textContent?.replace(/\s+/g, " ").trim();
    if (value) return value;
  }
  return undefined;
}

/** True when an entry's title is one of the package's titles, creators or publishers, or holds one. */
function matchesOpfEvidence(title: string, evidence: OpfEvidence): boolean {
  const canonical = canonicalHeadingText(title);
  if (canonical.length < 2) return false;
  return evidence.names.some(
    (name) =>
      name.length >= 3 &&
      (name === canonical ||
        ` ${name} `.includes(` ${canonical} `) ||
        (name.length >= 4 && ` ${canonical} `.includes(` ${name} `)))
  );
}

/** Labels an export leaves on every page file: a page so labelled continues the one before. */
const EPUB_PAGE_LABEL = new RegExp(
  `^(?:${[
    "introduction",
    "introducao",
    "start",
    "begin",
    "inicio",
    "text",
    "texto",
    "page",
    "pagina",
    "section",
    "secao",
    "content",
    "body",
    "main",
    "prelims",
    "chapter",
    "capitulo"
  ].join("|")})$`
);

/** Labels of untitled pieces: each entry so labelled is a piece of its own (an untitled poem). */
const EPUB_UNTITLED_LABEL = /^(?:untitled|sem titulo|sin titulo|sans titre|senza titolo)$/;

/**
 * The repeated title of a navigation that only locates page files (every page entry of an export
 * reads "Introduction"), or null. A repeated title the book prints at its entries' files or as
 * Markdown headings ("Soneto" over every sonnet, "Hymn", "Carta") is structure, not a locator,
 * unless it is a generic label, the book's title or a file name.
 */
function epubPageLocatorTitle(
  navigation: EpubNavigationEntry[],
  files: Map<string, EpubFileText>,
  markdown: string,
  bookTitle: string | undefined
): string | null {
  const limits = EPUB_BOOK_LIMITS;
  if (navigation.length < limits.pageLocatorMinEntries) return null;
  const counts = new Map<string, number>();
  for (const entry of navigation) {
    const key = canonicalHeadingText(entry.title);
    if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const [key, count] = [...counts].reduce<[string, number]>(
    (best, item) => (item[1] > best[1] ? item : best),
    ["", 0]
  );
  if (count <= limits.pageLocatorShare * navigation.length) return null;
  const members = navigation.filter((entry) => canonicalHeadingText(entry.title) === key);
  const generic =
    EPUB_PAGE_LABEL.test(key) ||
    EPUB_UNTITLED_LABEL.test(key) ||
    key === canonicalHeadingText(bookTitle ?? "") ||
    members.some((entry) => canonicalHeadingText(fileTitle(entry.href)) === key);
  if (generic) return key;
  const printedInFiles = members.filter((entry) => {
    const text = files.get(stripFragment(entry.href))?.words ?? "";
    const opening = canonicalHeadingText(text.slice(0, key.length * 2 + 40));
    return opening === key || opening.startsWith(`${key} `);
  }).length;
  let printedAsHeadings = 0;
  for (const heading of markdownHeadingLines(markdown)) {
    const title = canonicalHeadingText(heading.title.slice(0, key.length * 2 + 40));
    if (title === key || title.startsWith(`${key} `)) printedAsHeadings += 1;
  }
  return printedInFiles * 2 >= count || printedAsHeadings * 2 >= count ? null : key;
}

/** A book EPUB without usable navigation is divided like a book without an outline. */
function detectEpubBookFromMarkdown(
  conversion: MarkdownConversionResult,
  metadata: Record<string, unknown>,
  navigationWarning: string
): StructureDetectionResult {
  const detected = divisionsFromBookMarkdown(conversion.markdown, conversion.blocks);
  // Ids come from the parent's id, the ordinal among siblings of the same title and the title,
  // never from a Markdown offset: a conversion change does not re-id them.
  const byId = new Map(detected.divisions.map((division) => [division.id, division]));
  const ids = new Map<string, string>();
  const ordinals = new Map<string, number>();
  const resolve = (id: string): string => {
    const known = ids.get(id);
    if (known) return known;
    const division = byId.get(id)!;
    const parent =
      division.parentId && byId.has(division.parentId) ? resolve(division.parentId) : null;
    const title = canonicalHeadingText(division.title);
    const key = `${parent ?? "root"}:${title}`;
    const ordinal = (ordinals.get(key) ?? 0) + 1;
    ordinals.set(key, ordinal);
    const stable = stableUuid(`epub-markdown:${key}:${ordinal}`);
    ids.set(id, stable);
    return stable;
  };
  const divisions = detected.divisions.map((division): DocumentDivisionCandidate => {
    const id = resolve(division.id);
    return {
      ...division,
      id,
      parentId: division.parentId ? (ids.get(division.parentId) ?? null) : null,
      startSelector: { ...division.startSelector, format: "epub" },
      endSelector: { ...division.endSelector, format: "epub" }
    };
  });
  return {
    format: "epub",
    detectorVersion: EPUB_DETECTOR_VERSION,
    overallConfidence: divisions.length > 0 ? Math.min(0.6, averageConfidence(divisions)) : 0.2,
    divisions,
    warnings: [
      navigationWarning,
      ...(divisions.length === 0 ? ["structure.epub.noReliableDivisions"] : [])
    ],
    metadata: {
      ...metadata,
      bookMarkdownHeadingCount: detected.headingCount,
      rejectedBookMarkdownHeadingCount: detected.rejectedCount
    }
  };
}

export interface EpubBookNode {
  id: string;
  href: string;
  fragment: string | null;
  title: string;
  /** Index of the parent node; parents always precede their children. */
  parent: number | null;
  start: number | undefined;
  textLength: number;
  evidenceSource: string;
  score: number;
  dropped: boolean;
  /** Set on a division read from the Markdown: a diary's year, a numbered chapter or entry. */
  derivedKind?: "part" | "chapter";
  /** EPUB only: the start was taken from the first aligned descendant, not found for the entry. */
  startInherited?: boolean;
  /**
   * EPUB only: a start guessed, not found: an unprinted first member starts where its group's own
   * text does, an unprinted first entry where the book does.
   */
  startGuessed?: "group-text" | "book-start";
  /**
   * EPUB only: the start is a later entry's, a fragment of the same file placed on its heading for
   * want of one of its own (a repeated title printed once): the entry's own text may lie before.
   */
  startShared?: boolean;
  /** EPUB only: where a title other than the navigation's came from. */
  titleFrom?: "markdown" | "file-heading";
  /** PDF only: the page the outline entry points at. */
  page?: number;
  /** PDF only: the Markdown heading block the entry was located on. */
  block?: ConversionBlock;
  /** PDF only: outline entries merged into this one (title, subtitle and author entries). */
  mergedEntries?: number;
}

export interface EpubBookLayout {
  /** Live node indexes in document order. */
  live: number[];
  level: number[];
  children: number[][];
  end: Array<number | undefined>;
  /** Letters and digits of a node's own text after its heading line, before the next node. */
  ownBody: Array<number | undefined>;
  /** True when the node and every descendant are aligned and hold nothing but their headings. */
  subtreeEmpty: boolean[];
  /** EPUB only: where the next node starts (the end of the node's own text). */
  ownEnd?: Array<number | undefined>;
}

type EpubBookContext = "top" | "group" | "unit" | "matter";

/** The Markdown measured once: letters before every offset, and where its lines start. */
interface EpubMarkdownText {
  markdown: string;
  /** `letters[offset]`: letters and digits in `markdown.slice(0, offset)`. */
  letters: Int32Array;
  /** Offsets at which lines begin, ascending. */
  lineStarts: number[];
}

let lastEpubMarkdownText: EpubMarkdownText | undefined;

/** 0 unknown, 1 neither a letter nor a digit, 2 a letter or a digit (BMP code units). */
const LETTER_TABLE = new Uint8Array(0x10000);

function epubMarkdownText(markdown: string): EpubMarkdownText {
  if (lastEpubMarkdownText?.markdown === markdown) return lastEpubMarkdownText;
  const letters = new Int32Array(markdown.length + 1);
  const lineStarts = [0];
  let count = 0;
  for (let offset = 0; offset < markdown.length; offset += 1) {
    const code = markdown.charCodeAt(offset);
    if (code === 10) lineStarts.push(offset + 1);
    if (isLetterOrDigitAt(markdown, offset, code)) count += 1;
    letters[offset + 1] = count;
  }
  lastEpubMarkdownText = { markdown, letters, lineStarts };
  return lastEpubMarkdownText;
}

function isLetterOrDigitAt(markdown: string, offset: number, code: number): boolean {
  if (code < 0x80) return (code >= 48 && code <= 57) || ((code | 32) >= 97 && (code | 32) <= 122);
  if (code >= 0xdc00 && code <= 0xdfff) return false;
  if (code >= 0xd800 && code <= 0xdbff)
    return /^[\p{Letter}\p{Number}]/u.test(markdown.slice(offset, offset + 2));
  let known = LETTER_TABLE[code]!;
  if (known === 0) {
    known = /[\p{Letter}\p{Number}]/u.test(String.fromCharCode(code)) ? 2 : 1;
    LETTER_TABLE[code] = known;
  }
  return known === 2;
}

function lettersBetween(text: EpubMarkdownText, from: number, to: number): number {
  const length = text.markdown.length;
  const left = Math.max(0, Math.min(length, from));
  const right = Math.max(0, Math.min(length, to));
  return right > left ? text.letters[right]! - text.letters[left]! : 0;
}

/** A Markdown link or image: `[text](target)`, `![alt](source)`. */
const EPUB_MARKDOWN_LINK = /!?\[([^\]\n]*)\]\(([^)\n]*)\)/g;

/**
 * Letters of the text lines in [from, to): headings are left out, and so are a line that holds
 * nothing but links (a contents list), every link's target and image, and table rows (a contents
 * or a catalogue table) unless `tables` is set: then a row of text counts, a row that holds a link
 * (a contents row) never does. A line of text keeps its link texts ("verse [12](#n12)").
 */
function epubProseLetters(
  text: EpubMarkdownText,
  from: number,
  to: number,
  tables = false
): number {
  let letters = 0;
  for (let line = lineIndexAt(text, from); line < text.lineStarts.length; line += 1) {
    const start = Math.max(from, text.lineStarts[line]!);
    if (start >= to) break;
    const end = Math.min(to, lineEndAt(text, start));
    if (text.markdown[start] === "#" || (!tables && text.markdown[start] === "|")) continue;
    const value = text.markdown.slice(start, end);
    if (!value.includes("](")) {
      letters += lettersBetween(text, start, end);
      continue;
    }
    if (value.startsWith("|") || !/\p{Letter}/u.test(value.replace(EPUB_MARKDOWN_LINK, "")))
      continue;
    letters += lettersBetween(text, start, end);
    for (const link of value.matchAll(EPUB_MARKDOWN_LINK)) {
      // An image counts nothing; a link counts its text only.
      const kept = link[0].startsWith("!") ? 0 : lettersIn(link[1]!);
      letters -= lettersIn(link[0]) - kept;
    }
  }
  return letters;
}

function lettersIn(value: string): number {
  let count = 0;
  for (let offset = 0; offset < value.length; offset += 1)
    if (isLetterOrDigitAt(value, offset, value.charCodeAt(offset))) count += 1;
  return count;
}

function lineIndexAt(text: EpubMarkdownText, offset: number): number {
  let low = 0;
  let high = text.lineStarts.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (text.lineStarts[middle]! <= offset) low = middle;
    else high = middle - 1;
  }
  return low;
}

/** Offset of the newline that ends the line holding `offset` (or the Markdown's length). */
function lineEndAt(text: EpubMarkdownText, offset: number): number {
  const next = text.lineStarts[lineIndexAt(text, offset) + 1];
  return next === undefined ? text.markdown.length : next - 1;
}

/**
 * Where a node's own text begins: after its first line when that line is its heading (a `#` line,
 * or a line that reads as its title), else at its start (an entry located by its file's text).
 */
function epubBodyStart(
  text: EpubMarkdownText,
  start: number,
  title: string,
  limit: number
): number {
  const markdown = text.markdown;
  const lineEnd = lineEndAt(text, start);
  let titleLine = markdown[start] === "#";
  if (!titleLine && lineEnd - start <= EPUB_BOOK_LIMITS.maxLineLength + title.length) {
    const line = canonicalHeadingText(markdown.slice(start, lineEnd));
    const canonicalTitle = canonicalHeadingText(title);
    titleLine =
      line === canonicalTitle ||
      (lineEnd - start <= EPUB_BOOK_LIMITS.maxTitleLineLength &&
        similarCanonicalTitle(line, canonicalTitle));
  }
  if (!titleLine) return start;
  return Math.min(limit, lineEnd + 1);
}

/**
 * For each position with a start: where the first later position with a greater start begins
 * (`next`), and where the first later one with a greater start and a level not deeper begins
 * (`boundary`). O(n log n): a stack for `next`; for `boundary`, a minimum-level tree over positions
 * filled in decreasing order of start.
 */
export function epubRangeEnds(
  starts: Array<number | undefined>,
  levels: number[]
): { next: Array<number | undefined>; boundary: Array<number | undefined> } {
  const count = starts.length;
  const next: Array<number | undefined> = new Array(count).fill(undefined);
  const boundary: Array<number | undefined> = new Array(count).fill(undefined);
  const stack: number[] = [];
  for (let position = count - 1; position >= 0; position -= 1) {
    const start = starts[position];
    if (start === undefined) continue;
    while (stack.length > 0 && starts[stack.at(-1)!]! <= start) stack.pop();
    if (stack.length > 0) next[position] = starts[stack.at(-1)!];
    stack.push(position);
  }
  let size = 1;
  while (size < count) size *= 2;
  const tree = new Array<number>(2 * size).fill(Number.POSITIVE_INFINITY);
  const insert = (position: number, level: number) => {
    let node = position + size;
    tree[node] = level;
    for (node >>= 1; node >= 1; node >>= 1)
      tree[node] = Math.min(tree[2 * node]!, tree[2 * node + 1]!);
  };
  // The first position at or after `from` whose level is at most `limit`.
  const firstAtMost = (from: number, limit: number, node = 1, low = 0, high = size - 1): number => {
    if (high < from || tree[node]! > limit) return -1;
    if (low === high) return low;
    const middle = (low + high) >> 1;
    const left = firstAtMost(from, limit, 2 * node, low, middle);
    return left >= 0 ? left : firstAtMost(from, limit, 2 * node + 1, middle + 1, high);
  };
  const order = starts
    .flatMap((start, position) => (start === undefined ? [] : [position]))
    .toSorted((left, right) => starts[right]! - starts[left]! || left - right);
  let inserted = 0;
  for (const position of order) {
    const start = starts[position]!;
    while (inserted < order.length && starts[order[inserted]!]! > start) {
      insert(order[inserted]!, levels[order[inserted]!]!);
      inserted += 1;
    }
    const found = firstAtMost(position + 1, levels[position]!);
    if (found >= 0) boundary[position] = starts[found];
  }
  return { next, boundary };
}

/**
 * Reads a book's navigation as the authority for where its divisions are and what they are
 * called, then decides from structure (levels, sizes, counts, position) and the multilingual
 * lexicon which level holds the chapters, what is front or back matter and what is debris. The
 * result keeps every word of the body inside a unit, or falls back to the entries themselves.
 */
function detectEpubBookFromNavigation(input: {
  navigation: EpubNavigationEntry[];
  spine: string[];
  conversion: MarkdownConversionResult;
  files: Map<string, EpubFileText>;
  evidence: OpfEvidence;
  pageLocatorTitle: string | null;
  metadata: Record<string, unknown>;
}): StructureDetectionResult {
  const { navigation, conversion } = input;
  const markdown = conversion.markdown;
  const text = epubMarkdownText(markdown);
  const contentByHref = new Map([...input.files].map(([href, file]) => [href, file.text]));
  const wordsByHref = new Map([...input.files].map(([href, file]) => [href, file.words]));
  const inherited: boolean[] = [];
  const offsets = alignEpubNavigationToMarkdown(navigation, markdown, wordsByHref, inherited, true);
  const nodes: EpubBookNode[] = navigation.map((entry, index) => {
    const href = stripFragment(entry.href);
    return {
      id: stableUuid(`epub:${entry.href}#${entry.fragment ?? ""}:${index}`),
      href,
      fragment: entry.fragment,
      title: entry.title || fileTitle(href),
      parent: entry.parentIndex,
      start: offsets[index],
      textLength: contentByHref.get(href)?.length ?? 0,
      evidenceSource: entry.evidenceSource,
      score: entry.score,
      dropped: false,
      ...(inherited[index] ? { startInherited: true } : {})
    };
  });
  markSharedEpubStarts(nodes);
  const warnings: string[] = [];
  if (input.pageLocatorTitle !== null) {
    mergeEpubPageLocators(nodes, input.files, input.pageLocatorTitle);
    warnings.push("structure.epub.navigationPageLocators");
  }
  const nativeNodes = nodes.map((node) => ({ ...node }));

  dropEpubTitleLines(nodes, markdown, input.evidence);
  mergeSplitOrdinalEntries(nodes, markdown);
  nestEpubOrdinalRuns(nodes, markdown);
  adoptEpubFlatPartChildren(nodes, markdown);
  completeEpubOrdinalTitles(nodes, markdown);
  refineDominantEpubEntries(nodes, markdown, input.evidence.title);
  startUnalignedEpubGroups(nodes, markdown);
  startUnprintedFirstEntry(nodes, markdown);
  startUnprintedFirstMembers(nodes, markdown);

  const layout = layoutEpubBookNodes(nodes, markdown);
  const kinds = classifyEpubBookNodes(nodes, layout, markdown.length, input.evidence.title, {
    contentsBodyLetters: EPUB_BOOK_LIMITS.ownTextFloor,
    titlePageLetters: (index) => {
      const node = nodes[index]!;
      const ownEnd = layout.ownEnd?.[index];
      if (node.start === undefined || ownEnd === undefined) return 0;
      // A work set as a table spans a share of the book no catalogue or contents table does.
      const tables =
        (layout.end[index] ?? markdown.length) - node.start >=
        EPUB_BOOK_LIMITS.minTableWorkShare * markdown.length;
      const bodyStart = epubBodyStart(text, node.start, node.title, ownEnd);
      return epubProseLetters(text, bodyStart, ownEnd, tables);
    },
    rangeLetters: (index) => {
      const node = nodes[index]!;
      const end = layout.end[index];
      if (node.start === undefined || end === undefined) return 0;
      return epubProseLetters(text, epubBodyStart(text, node.start, node.title, end), end);
    }
  });
  let divisions: DocumentDivisionCandidate[] = [];
  for (const index of layout.live) {
    const node = nodes[index]!;
    const kind = kinds[index] ?? "chapter";
    const start = node.start;
    const end = layout.end[index];
    const processableByKind = kind === "chapter" || kind === "appendix";
    const isProcessable =
      processableByKind && start !== undefined && end !== undefined && end > start;
    if (processableByKind && !isProcessable)
      warnings.push("structure.epub.unalignedProcessableDivision");
    divisions.push(
      epubBookDivision(node, {
        parentId: node.parent === null ? null : nodes[node.parent]!.id,
        kind,
        level: layout.level[index]!,
        start,
        end,
        isProcessable,
        spineIndex: input.spine.indexOf(node.href)
      })
    );
    const lead =
      kind === "part" && start !== undefined
        ? epubGroupLead(text, nodes, layout, index)
        : undefined;
    if (lead)
      divisions.push(
        epubBookDivision(
          {
            ...node,
            id: stableUuid(`epub-derived:${node.id}:0:${canonicalHeadingText(node.title)}`),
            derivedKind: "chapter"
          },
          {
            parentId: node.id,
            kind: "chapter",
            level: layout.level[index]! + 1,
            start: lead.start,
            end: lead.end,
            isProcessable: true,
            spineIndex: input.spine.indexOf(node.href),
            derivedFrom: "group-text"
          }
        )
      );
  }
  divisions.forEach((division, position) => (division.position = position));
  enforceDisjointProcessableDivisions(divisions, warnings);
  if (!epubBookCoverageHolds(divisions, text)) {
    warnings.push("structure.epub.bookStructureFallback");
    divisions = epubNativeUnitDivisions(nativeNodes, markdown, input.spine);
    enforceDisjointProcessableDivisions(divisions, warnings);
    if (!divisions.some((division) => division.isProcessable)) {
      divisions = [];
      warnings.push("structure.epub.noReliableDivisions");
    }
  }
  const processable = divisions.filter((division) =>
    ["chapter", "appendix"].includes(division.kind)
  );
  const alignmentRatio =
    processable.length === 0
      ? 1
      : processable.filter((division) => division.isProcessable).length / processable.length;
  return {
    format: "epub",
    detectorVersion: EPUB_DETECTOR_VERSION,
    overallConfidence: 0.72 + 0.23 * alignmentRatio,
    divisions,
    warnings: [...new Set(warnings)],
    metadata: {
      ...input.metadata,
      markdownAlignmentRatio: alignmentRatio,
      navigationEntryCount: navigation.length
    }
  };
}

function epubBookDivision(
  node: EpubBookNode,
  placement: {
    parentId: string | null;
    kind: DocumentDivisionKind;
    level: number;
    start: number | undefined;
    end: number | undefined;
    isProcessable: boolean;
    spineIndex: number;
    derivedFrom?: "markdown" | "group-text";
  }
): DocumentDivisionCandidate {
  const { start, end } = placement;
  const derived = node.derivedKind !== undefined;
  const aligned = start !== undefined && !derived && !node.startInherited && !node.startGuessed;
  const confidence = derived
    ? EPUB_BOOK_LIMITS.derivedConfidence
    : start === undefined
      ? Math.min(node.score, 0.58)
      : node.score;
  return {
    id: node.id,
    parentId: placement.parentId,
    kind: placement.kind,
    title: node.title,
    level: placement.level,
    position: 0,
    startSelector: {
      format: "epub",
      href: node.href,
      ...(node.fragment ? { fragment: node.fragment } : {}),
      ...(start !== undefined ? { markdownOffset: start } : {})
    },
    endSelector: {
      format: "epub",
      href: node.href,
      textLength: node.textLength,
      ...(end !== undefined ? { markdownOffset: end } : {})
    },
    ...(start !== undefined ? { markdownStart: start } : {}),
    ...(end !== undefined ? { markdownEnd: end } : {}),
    confidence,
    evidence: derived
      ? [
          {
            kind: "heading",
            source: "canonical-markdown",
            score: confidence,
            metadata: { markdownOffset: start }
          }
        ]
      : [
          {
            kind: "native-navigation",
            source: node.evidenceSource,
            score: node.score,
            metadata: { href: node.href }
          },
          ...(aligned
            ? [
                {
                  kind: "heading-alignment",
                  source: "canonical-markdown",
                  score: 0.9,
                  metadata: { markdownOffset: start }
                }
              ]
            : [])
        ],
    reviewStatus:
      derived || start === undefined || node.startGuessed || node.score < 0.6
        ? "proposed"
        : "accepted",
    isProcessable: placement.isProcessable,
    metadata: {
      spineIndex: placement.spineIndex,
      markdownAligned: aligned,
      ...(derived ? { derivedFrom: placement.derivedFrom ?? "markdown" } : {}),
      ...(node.startInherited && !derived ? { startFrom: "first-child" } : {}),
      ...(node.startGuessed && !derived ? { startFrom: node.startGuessed } : {}),
      ...(node.titleFrom ? { titleFrom: node.titleFrom } : {})
    }
  };
}

/** The own text of a group (before its first member) when it is too long to stay outside units. */
function epubGroupLead(
  text: EpubMarkdownText,
  nodes: EpubBookNode[],
  layout: EpubBookLayout,
  index: number
): { start: number; end: number } | undefined {
  const node = nodes[index]!;
  if (node.start === undefined) return undefined;
  // The lead ends where the first member begins; a member that shares the group's start owns it.
  const memberStarts = layout.children[index]!.flatMap((child) =>
    nodes[child]!.start === undefined ? [] : [nodes[child]!.start!]
  );
  if (memberStarts.length === 0) return undefined;
  const end = Math.min(...memberStarts);
  const start = epubBodyStart(text, node.start, node.title, end);
  if (end <= start || lettersBetween(text, start, end) <= EPUB_BOOK_LIMITS.maxGroupLeadLetters)
    return undefined;
  return { start, end };
}

/**
 * The last check of a book's divisions. Processable ranges lie inside the Markdown, in order and
 * apart, and together cover its body: every own text of a division after the first one that no
 * front or back matter holds, save a lead within `maxGroupLeadLetters` (never the lead of a group
 * whose first member, a body entry, has no start: that text may be the member's). A book with
 * text never ends with no unit.
 */
function epubBookCoverageHolds(
  divisions: DocumentDivisionCandidate[],
  text: EpubMarkdownText
): boolean {
  const length = text.markdown.length;
  const units = divisions
    .filter((division) => division.isProcessable)
    .toSorted((left, right) => left.markdownStart! - right.markdownStart!);
  const ranged = divisions.filter((division) => division.markdownStart !== undefined);
  const firstStart =
    ranged.length > 0 ? Math.min(...ranged.map((division) => division.markdownStart!)) : 0;
  if (units.length === 0) return lettersBetween(text, firstStart, length) === 0;
  let previousEnd = 0;
  for (const unit of units) {
    const start = unit.markdownStart!;
    const end = unit.markdownEnd!;
    if (start < previousEnd || end <= start || end > length) return false;
    previousEnd = end;
  }
  const byId = new Map(divisions.map((division) => [division.id, division]));
  // Groups whose first member in navigation order is a body entry without a start.
  const firstMembers = new Map<string, DocumentDivisionCandidate>();
  for (const division of divisions)
    if (division.parentId && !firstMembers.has(division.parentId))
      firstMembers.set(division.parentId, division);
  const leadHidesMember = (division: DocumentDivisionCandidate) => {
    const first = firstMembers.get(division.id);
    return (
      first !== undefined &&
      first.markdownStart === undefined &&
      first.kind !== "frontmatter" &&
      first.kind !== "backmatter"
    );
  };
  const inMatter = (division: DocumentDivisionCandidate): boolean => {
    for (let current: DocumentDivisionCandidate | undefined = division; current;) {
      if (current.kind === "frontmatter" || current.kind === "backmatter") return true;
      current = current.parentId ? byId.get(current.parentId) : undefined;
    }
    return false;
  };
  // Own text segments: from a division's start to the next greater start; at a shared start the
  // division listed last (the deepest) owns it.
  const segments = ranged
    .map((division, order) => ({ division, order }))
    .toSorted(
      (left, right) =>
        left.division.markdownStart! - right.division.markdownStart! || left.order - right.order
    );
  let cursor = 0;
  for (let index = 0; index < segments.length; index += 1) {
    const owner = segments[index]!.division;
    const segmentStart = owner.markdownStart!;
    const following = segments[index + 1]?.division.markdownStart;
    if (following === segmentStart) continue;
    const segmentEnd = following ?? length;
    if (inMatter(owner) || segmentEnd <= segmentStart) continue;
    // Measured after the owner's heading line, as a group's lead is.
    const bodyStart = epubBodyStart(text, segmentStart, owner.title, segmentEnd);
    let uncovered = lettersBetween(text, bodyStart, segmentEnd);
    while (cursor < units.length && units[cursor]!.markdownEnd! <= segmentStart) cursor += 1;
    for (
      let unit = cursor;
      unit < units.length && units[unit]!.markdownStart! < segmentEnd;
      unit += 1
    )
      uncovered -= lettersBetween(
        text,
        Math.max(bodyStart, units[unit]!.markdownStart!),
        Math.min(segmentEnd, units[unit]!.markdownEnd!)
      );
    if (uncovered > (leadHidesMember(owner) ? 0 : EPUB_BOOK_LIMITS.maxGroupLeadLetters))
      return false;
  }
  return true;
}

/**
 * The fallback when the book's structure would leave body text out of every unit: each top-level
 * entry is a unit up to the next one (front and back matter by name stay matter, unless nothing
 * else would be a unit), and every nested entry a section inside it.
 */
function epubNativeUnitDivisions(
  nodes: EpubBookNode[],
  markdown: string,
  spine: string[]
): DocumentDivisionCandidate[] {
  const live = nodes.flatMap((node, index) => (node.dropped ? [] : [index]));
  const level = new Array<number>(nodes.length).fill(0);
  for (const index of live) {
    const parent = nodes[index]!.parent;
    level[index] = parent === null ? 0 : level[parent]! + 1;
  }
  const { boundary } = epubRangeEnds(
    live.map((index) => nodes[index]!.start),
    live.map((index) => level[index]!)
  );
  const ends = live.map((index, position) =>
    nodes[index]!.start === undefined ? undefined : (boundary[position] ?? markdown.length)
  );
  const ranged = (position: number) => {
    const start = nodes[live[position]!]!.start;
    return start !== undefined && ends[position]! > start;
  };
  const isMatter = (index: number) =>
    ["frontmatter", "backmatter"].includes(epubBookHeadingRole(nodes[index]!.title));
  const topLevel = live.flatMap((index, position) =>
    nodes[index]!.parent === null && ranged(position) ? [position] : []
  );
  const unitPositions = new Set(topLevel.filter((position) => !isMatter(live[position]!)));
  if (unitPositions.size === 0) for (const position of topLevel) unitPositions.add(position);
  return live.map((index, position) => {
    const node = nodes[index]!;
    const unit = unitPositions.has(position);
    const role = epubBookHeadingRole(node.title);
    const kind: DocumentDivisionKind = unit
      ? "chapter"
      : node.parent !== null
        ? "subsection"
        : role === "unknown"
          ? "chapter"
          : role;
    const division = epubBookDivision(node, {
      parentId: node.parent === null ? null : nodes[node.parent]!.id,
      kind,
      level: level[index]!,
      start: node.start,
      end: ends[position],
      isProcessable: unit,
      spineIndex: spine.indexOf(node.href)
    });
    division.position = position;
    return division;
  });
}

function layoutEpubBookNodes(nodes: EpubBookNode[], markdown: string): EpubBookLayout {
  const text = epubMarkdownText(markdown);
  const live = nodes.flatMap((node, index) => (node.dropped ? [] : [index]));
  const level = new Array<number>(nodes.length).fill(0);
  const children: number[][] = nodes.map(() => []);
  for (const index of live) {
    const parent = nodes[index]!.parent;
    level[index] = parent === null ? 0 : level[parent]! + 1;
    if (parent !== null) children[parent]!.push(index);
  }
  const ranges = epubRangeEnds(
    live.map((index) => nodes[index]!.start),
    live.map((index) => level[index]!)
  );
  const end: Array<number | undefined> = new Array(nodes.length).fill(undefined);
  const ownEnd: Array<number | undefined> = new Array(nodes.length).fill(undefined);
  const ownBody: Array<number | undefined> = new Array(nodes.length).fill(undefined);
  for (const [position, index] of live.entries()) {
    const start = nodes[index]!.start;
    if (start === undefined) continue;
    end[index] = ranges.boundary[position] ?? markdown.length;
    ownEnd[index] = ranges.next[position] ?? end[index];
    const bodyStart = epubBodyStart(text, start, nodes[index]!.title, ownEnd[index]!);
    ownBody[index] = lettersBetween(text, bodyStart, ownEnd[index]!);
  }
  const subtreeEmpty = new Array<boolean>(nodes.length).fill(false);
  for (const index of live.toReversed()) {
    subtreeEmpty[index] =
      ownBody[index] === 0 && children[index]!.every((child) => subtreeEmpty[child]);
  }
  return { live, level, children, end, ownBody, subtreeEmpty, ownEnd };
}

function dropEpubNode(nodes: EpubBookNode[], index: number): void {
  const node = nodes[index]!;
  node.dropped = true;
  for (const candidate of nodes) if (candidate.parent === index) candidate.parent = node.parent;
}

/** Inserts nodes after `after`; their `parent` indexes are already those after the insertion. */
function insertEpubNodes(nodes: EpubBookNode[], after: number, inserted: EpubBookNode[]): void {
  for (const candidate of nodes)
    if (candidate.parent !== null && candidate.parent > after) candidate.parent += inserted.length;
  nodes.splice(after + 1, 0, ...inserted);
}

export function epubSiblingLists(nodes: EpubBookNode[], layout: EpubBookLayout): number[][] {
  const lists = new Map<number | null, number[]>();
  for (const index of layout.live) {
    const parent = nodes[index]!.parent;
    const list = lists.get(parent);
    if (list) list.push(index);
    else lists.set(parent, [index]);
  }
  return [...lists.values()];
}

/**
 * A navigation that only locates page files keeps its entries, retitled from each file's first
 * heading; a page that keeps the repeated title continues the division before it (never an
 * "Untitled" piece, which stands alone).
 */
function mergeEpubPageLocators(
  nodes: EpubBookNode[],
  files: Map<string, EpubFileText>,
  locatorTitle: string
): void {
  const merges = !EPUB_UNTITLED_LABEL.test(locatorTitle);
  let previous: { index: number; key: string } | undefined;
  for (const [index, node] of nodes.entries()) {
    const key = canonicalHeadingText(node.title);
    const heading = node.fragment === null ? files.get(node.href)?.firstHeading : undefined;
    if (heading && canonicalHeadingText(heading) && canonicalHeadingText(heading) !== key) {
      node.title = heading;
      node.titleFrom = "file-heading";
    } else if (
      merges &&
      previous &&
      previous.key === key &&
      nodes[previous.index]!.parent === node.parent &&
      !nodes.some((candidate) => candidate.parent === index)
    ) {
      dropEpubNode(nodes, index);
      continue;
    }
    previous = { index, key };
  }
}

/**
 * Lines that only carry the book's title, subtitle, author or imprint (a leading entry with no text
 * of its own, nor any below it, named as the package names the book, its creators or publisher),
 * and closing marks ("FIM", "THE END"), are page furniture, not divisions.
 */
function dropEpubTitleLines(nodes: EpubBookNode[], markdown: string, evidence: OpfEvidence): void {
  const layout = layoutEpubBookNodes(nodes, markdown);
  for (const index of layout.live) {
    if (
      EPUB_CLOSING_MARK.test(canonicalHeadingText(nodes[index]!.title)) &&
      layout.children[index]!.length === 0 &&
      layout.ownBody[index] === 0
    )
      dropEpubNode(nodes, index);
  }
  for (const index of layout.live) {
    const node = nodes[index]!;
    if (node.dropped) continue;
    // The body begins at the first entry the lexicon names or that holds text of its own.
    if (
      epubBookHeadingRole(node.title) !== "unknown" ||
      (layout.ownBody[index] ?? 0) >= EPUB_BOOK_LIMITS.ownTextFloor
    )
      break;
    if (
      !layout.subtreeEmpty[index] ||
      // A long heading with nothing under it is text set as a heading (a dedication), not a title.
      node.title.length > EPUB_BOOK_LIMITS.maxTitleLineLength ||
      !(
        matchesOpfEvidence(node.title, evidence) ||
        EPUB_BYLINE_WORD.test(canonicalHeadingText(node.title))
      )
    )
      continue;
    const subtree = [index];
    for (const member of subtree) subtree.push(...layout.children[member]!);
    for (const member of subtree.toReversed()) dropEpubNode(nodes, member);
  }
}

const EPUB_CLOSING_MARK = /^(?:fim|the end|end|fin|finis|ende|fine)$/;

/** A title line that is only the word of a byline ("POR" above the author's name). */
const EPUB_BYLINE_WORD = /^(?:by|por|par|von|di|de)$/;

const EPUB_CHAPTER_WORD = "chapter|chap|capitulo|cap|chapitre|capitolo|kapitel";

/** Plural names of collected works: an entry so named may group the works, each one a unit. */
const EPUB_COLLECTION_WORDS = [
  "poemas",
  "poems",
  "poesias",
  "poesies",
  "poesie",
  "gedichte",
  "sonetos",
  "sonnets",
  "sonetti",
  "odes",
  "odas",
  "liras",
  "cantos",
  "hinos",
  "hymns",
  "baladas",
  "ballads",
  "elegias",
  "elegies",
  "contos",
  "cuentos",
  "contes",
  "racconti",
  "erzahlungen",
  "stories",
  "short stories",
  "tales",
  "novelas",
  "novellas",
  "cronicas",
  "chroniques",
  "cartas",
  "letters",
  "lettres",
  "lettere",
  "briefe",
  "ensaios",
  "ensayos",
  "essais",
  "essays",
  "saggi",
  "sermoes",
  "sermones",
  "sermons"
] as const;

/** Words that qualify a collection's noun: "Poemas de amor", "Poems of love", "Tales by night". */
const EPUB_COLLECTION_QUALIFIERS = [
  "de",
  "do",
  "da",
  "dos",
  "das",
  "d",
  "of",
  "by",
  "des",
  "du",
  "di",
  "del",
  "della",
  "von",
  "der"
] as const;

/** The collection's noun alone, or followed by a qualifier and what it qualifies. */
const EPUB_COLLECTION_NAME = new RegExp(
  `^(?:${EPUB_COLLECTION_WORDS.join("|")})(?: (?:${EPUB_COLLECTION_QUALIFIERS.join("|")}) .+)?$`
);

interface EpubOrdinal {
  arabic?: number;
  roman?: number;
  letter?: number;
}

/**
 * "II", "12", "Chapter 3", "CAPITULO B": a title that is nothing but an ordinal. A letter counts
 * only after a chapter word (lettered chapters); a bare letter is a word ("A").
 */
export function bareEpubOrdinal(title: string): EpubOrdinal | null {
  if (title.length > EPUB_BOOK_LIMITS.maxLineLength) return null;
  const normalized = canonicalHeadingText(title);
  const match = new RegExp(`^(?:(?:${EPUB_CHAPTER_WORD}) )?(\\d{1,3}|[ivxlcdm]{1,8}|[a-z])$`).exec(
    normalized
  );
  const token = match?.[1];
  if (!token) return null;
  const ordinal: EpubOrdinal = {};
  if (/^\d+$/.test(token)) ordinal.arabic = Number(token);
  if (/^m{0,3}(?:cm|cd|d?c{0,3})(?:xc|xl|l?x{0,3})(?:ix|iv|v?i{0,3})$/.test(token)) {
    const roman = parseRomanNumeral(token);
    if (roman !== null && roman <= 200) ordinal.roman = roman;
  }
  if (token.length === 1 && /[a-z]/.test(token) && normalized !== token)
    ordinal.letter = token.charCodeAt(0) - 96;
  return Object.keys(ordinal).length > 0 ? ordinal : null;
}

/**
 * A numbered chapter split over two entries ("CAPITULO I", then its title as the only child, with
 * no text between them) is one division with both titles.
 */
export function mergeSplitOrdinalEntries(
  nodes: EpubBookNode[],
  markdown: string,
  layoutNodes: (nodes: EpubBookNode[]) => EpubBookLayout = (all) =>
    layoutEpubBookNodes(all, markdown)
): void {
  const layout = layoutNodes(nodes);
  for (const index of layout.live) {
    const node = nodes[index]!;
    const children = layout.children[index]!;
    if (!bareEpubOrdinal(node.title) || children.length !== 1) continue;
    const child = nodes[children[0]!]!;
    if (
      layout.children[children[0]!]!.length > 0 ||
      child.start === undefined ||
      layout.ownBody[index] !== 0 ||
      bareEpubOrdinal(child.title) ||
      epubBookHeadingRole(child.title) !== "unknown"
    )
      continue;
    node.title = `${node.title}: ${child.title}`;
    dropEpubNode(nodes, children[0]!);
  }
}

/**
 * A run of bare ordinals that starts at the second ("II", "CAPITULO B") right after another entry
 * continues a numbering whose first member has no entry. When that entry is a titled work with
 * almost no text before its own "I" (a story numbered in sections), the run numbers its sections.
 * Otherwise, when its text holds the first member's heading (a preface over chapter I), that
 * heading becomes a division of its own beside the run.
 */
function nestEpubOrdinalRuns(nodes: EpubBookNode[], markdown: string): void {
  const text = epubMarkdownText(markdown);
  const layout = layoutEpubBookNodes(nodes, markdown);
  const insertions: Array<{ after: number; node: EpubBookNode }> = [];
  for (const siblings of epubSiblingLists(nodes, layout)) {
    const ordinals = siblings.map((index) => bareEpubOrdinal(nodes[index]!.title));
    for (let position = 1; position < siblings.length; position += 1) {
      const head = siblings[position - 1]!;
      const headNode = nodes[head]!;
      if (ordinals[position - 1] || layout.children[head]!.length > 0) continue;
      const run = epubOrdinalRun(ordinals, position);
      if (run.length < EPUB_BOOK_LIMITS.minOrdinalRun) continue;
      const memberStart = nodes[siblings[position]!]!.start;
      const bodyStart =
        headNode.start === undefined || memberStart === undefined
          ? undefined
          : epubBodyStart(text, headNode.start, headNode.title, memberStart);
      const first =
        bodyStart === undefined
          ? undefined
          : findFirstOrdinalLine(text, bodyStart, memberStart!, run.mode);
      const lead = first ? lettersBetween(text, bodyStart!, first.offset) : 0;
      if (
        epubBookHeadingRole(headNode.title) === "unknown" &&
        lead < EPUB_BOOK_LIMITS.ownTextFloor
      ) {
        for (const member of siblings.slice(position, position + run.length))
          nodes[member]!.parent = head;
      } else if (first) {
        insertions.push({
          after: head,
          node: {
            id: stableUuid(`epub-derived:${headNode.id}:1:${canonicalHeadingText(first.title)}`),
            href: headNode.href,
            fragment: null,
            title: first.title,
            parent: headNode.parent,
            start: first.offset,
            textLength: 0,
            evidenceSource: "canonical-markdown",
            score: EPUB_BOOK_LIMITS.derivedConfidence,
            dropped: false,
            derivedKind: "chapter"
          }
        });
      }
      position += run.length;
    }
  }
  for (const { after, node } of insertions.toSorted((left, right) => right.after - left.after))
    insertEpubNodes(nodes, after, [node]);
}

/** The run of consecutive ordinals that starts at 2, at `from`, in one numbering. */
function epubOrdinalRun(
  ordinals: Array<EpubOrdinal | null>,
  from: number
): { length: number; mode: keyof EpubOrdinal } {
  let best: { length: number; mode: keyof EpubOrdinal } = { length: 0, mode: "arabic" };
  for (const mode of ["arabic", "roman", "letter"] as const) {
    let length = 0;
    while (from + length < ordinals.length && ordinals[from + length]?.[mode] === length + 2)
      length += 1;
    if (length > best.length) best = { length, mode };
  }
  return best;
}

/** The first line in [from, to) that stands alone and reads as ordinal 1 in `mode`. */
function findFirstOrdinalLine(
  text: EpubMarkdownText,
  from: number,
  to: number,
  mode: keyof EpubOrdinal
): { offset: number; title: string } | undefined {
  const markdown = text.markdown;
  const limit = EPUB_BOOK_LIMITS.maxLineLength;
  const blank = (line: number) => {
    const start = text.lineStarts[line];
    if (start === undefined) return true;
    const end =
      text.lineStarts[line + 1] === undefined ? markdown.length : text.lineStarts[line + 1]! - 1;
    return end - start <= limit && markdown.slice(start, end).trim() === "";
  };
  let line = lineIndexAt(text, from);
  if (text.lineStarts[line]! < from) line += 1;
  for (; line < text.lineStarts.length && text.lineStarts[line]! < to; line += 1) {
    const start = text.lineStarts[line]!;
    const end =
      text.lineStarts[line + 1] === undefined ? markdown.length : text.lineStarts[line + 1]! - 1;
    if (end === start || end - start > limit) continue;
    const raw = markdown.slice(start, end);
    if (!raw.startsWith("#") && !(blank(line - 1) && blank(line + 1))) continue;
    const title = raw
      .replace(/^#{1,6}\s+/, "")
      .replace(/[*_]+/g, "")
      .trim();
    if (bareEpubOrdinal(title)?.[mode] === 1) return { offset: start, title };
  }
  return undefined;
}

/**
 * A navigation that lists parts and chapters as siblings ("Part One", "Chapter 1", "Chapter 2",
 * "Part Two"...) nests each chapter under the part before it, up to the next part or the back
 * matter.
 */
export function adoptEpubFlatPartChildren(
  nodes: EpubBookNode[],
  markdown: string,
  layoutNodes: (nodes: EpubBookNode[]) => EpubBookLayout = (all) =>
    layoutEpubBookNodes(all, markdown)
): void {
  const layout = layoutNodes(nodes);
  for (const siblings of epubSiblingLists(nodes, layout)) {
    for (const [position, index] of siblings.entries()) {
      if (epubBookHeadingRole(nodes[index]!.title) !== "part") continue;
      if (layout.children[index]!.some((child) => !layout.subtreeEmpty[child])) continue;
      for (const sibling of siblings.slice(position + 1)) {
        const role = epubBookHeadingRole(nodes[sibling]!.title);
        if (role === "part" || role === "backmatter" || role === "appendix") break;
        nodes[sibling]!.parent = index;
      }
    }
  }
}

/**
 * A bare ordinal entry ("II") whose heading is followed by a title line the navigation left out
 * (a capitalised line or a heading no entry claims) takes that line into its title, marked as read
 * from the Markdown. A dateline or a salutation ("MEU CARO AMIGO,") is text, never a title.
 */
function completeEpubOrdinalTitles(nodes: EpubBookNode[], markdown: string): void {
  const limits = EPUB_BOOK_LIMITS;
  const text = epubMarkdownText(markdown);
  const layout = layoutEpubBookNodes(nodes, markdown);
  const starts = new Set(layout.live.map((index) => nodes[index]!.start));
  for (const index of layout.live) {
    const node = nodes[index]!;
    if (node.start === undefined || !bareEpubOrdinal(node.title)) continue;
    const lineEnd = lineEndAt(text, node.start);
    if (lineEnd >= markdown.length || lineEnd - node.start > limits.maxLineLength) continue;
    if (
      canonicalHeadingText(markdown.slice(node.start, lineEnd)) !== canonicalHeadingText(node.title)
    )
      continue;
    // The next non-blank line, read only within a bounded blank run.
    let nextStart = lineEnd + 1;
    let cursor = lineEnd;
    while (
      cursor < markdown.length &&
      cursor - lineEnd <= limits.maxLineLength &&
      /\s/.test(markdown[cursor]!)
    ) {
      if (markdown[cursor] === "\n") nextStart = cursor + 1;
      cursor += 1;
    }
    if (cursor - lineEnd > limits.maxLineLength || cursor >= markdown.length) continue;
    const nextEnd = lineEndAt(text, nextStart);
    if (nextEnd - nextStart > limits.maxLineLength) continue;
    const next = markdown.slice(nextStart, nextEnd);
    if (starts.has(nextStart) || nextStart >= (layout.end[index] ?? markdown.length)) continue;
    const isHeading = /^#{1,6}\s/.test(next);
    const title = next
      .replace(/^#{1,6}\s+/, "")
      .replace(/[*_]+/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (
      title.length < limits.minCompletedTitleLength ||
      title.length > limits.maxCompletedTitleLength ||
      !/\p{Letter}/u.test(title) ||
      /^[|>[!-]/.test(title) ||
      (!isHeading && /\p{Ll}/u.test(title)) ||
      /[,;:]$/.test(title) ||
      (EPUB_MONTH_WORD.test(foldHeadingText(title)) && /\d/.test(title)) ||
      /(?:^|\D)(?:1[0-9]{3}|20[0-9]{2})(?:\D|$)/.test(title) ||
      bareEpubOrdinal(title) ||
      epubBookHeadingRole(title) !== "unknown"
    )
      continue;
    node.title = `${node.title}: ${title}`;
    node.titleFrom = "markdown";
  }
}

/** True when a title reads as the book's title (alone, or opening a longer form of it). */
function epubTitleIsBookTitle(title: string, bookTitle: string | undefined): boolean {
  if (!bookTitle) return false;
  const canonical = canonicalHeadingText(title);
  const book = canonicalHeadingText(bookTitle);
  return (
    book.length >= 4 &&
    (canonical === book || canonical.startsWith(`${book} `) || book.startsWith(`${canonical} `))
  );
}

/**
 * When the work itself (an entry titled as the book, or one of at most `maxWorkBodyEntries` body
 * entries) holds most of the book without children, the navigation lacks its chapter level. The
 * Markdown supplies it when it numbers the chapters (headings 1, 2, 3... or I, II, III... at one
 * depth) or, in a diary, when many paragraphs are only a date ("9 de Janeiro.", "March 3rd") under
 * year headings ("1888"); only markers that start near the work's beginning and spread across it
 * count (a numbered block of notes, a closing chronology never do).
 */
function refineDominantEpubEntries(
  nodes: EpubBookNode[],
  markdown: string,
  bookTitle: string | undefined
): void {
  const limits = EPUB_BOOK_LIMITS;
  const text = epubMarkdownText(markdown);
  const layout = layoutEpubBookNodes(nodes, markdown);
  const bodyEntries = layout.live.filter(
    (index) =>
      nodes[index]!.parent === null &&
      !layout.subtreeEmpty[index] &&
      ["unknown", "chapter", "part", "appendix"].includes(epubBookHeadingRole(nodes[index]!.title))
  ).length;
  let headings: Array<{ depth: number; title: string; offset: number }> | undefined;
  const examined = new Set<string>();
  for (const index of layout.live.toReversed()) {
    const node = nodes[index]!;
    const start = node.start;
    const end = layout.end[index];
    if (start === undefined || end === undefined || node.derivedKind) continue;
    if (layout.children[index]!.length > 0) continue;
    if (end - start < limits.dominantShare * markdown.length) continue;
    if (!epubTitleIsBookTitle(node.title, bookTitle) && bodyEntries > limits.maxWorkBodyEntries)
      continue;
    if (examined.has(`${start}:${end}`)) continue;
    examined.add(`${start}:${end}`);
    headings ??= markdownHeadingLines(markdown).map((heading) => ({
      depth: heading.depth,
      title: stripClosingHeadingHashes(heading.title.slice(0, limits.maxLineLength))
        .replace(/[*_]+/g, "")
        .trim(),
      offset: heading.offset
    }));
    let markers: Array<{ title: string; offset: number; kind: "part" | "chapter" }> = [];
    for (const depth of new Set(headings.map((heading) => heading.depth))) {
      const sequence: typeof markers = [];
      for (const heading of headings) {
        if (heading.depth !== depth || heading.offset < start || heading.offset >= end) continue;
        const ordinal = leadingEpubOrdinal(heading.title);
        if (ordinal === sequence.length + 1) sequence.push({ ...heading, kind: "chapter" });
      }
      if (sequence.length > markers.length) markers = sequence;
    }
    if (markers.length < limits.minDerivedMarkers)
      markers = diaryEpubMarkers(markdown, start, end, headings);
    if (markers.length < limits.minDerivedMarkers) continue;
    const bodyStart = epubBodyStart(text, start, node.title, end);
    const lead = Math.max(0, markers[0]!.offset - bodyStart);
    if (
      lead > Math.max(limits.markerLeadShare * (end - start), limits.markerLeadFloor) ||
      markers.at(-1)!.offset - start < limits.markerTailShare * (end - start)
    )
      continue;
    let year: number | null = null;
    const derived = markers.map((marker, position): EpubBookNode => {
      if (marker.kind === "part") year = index + 1 + position;
      return {
        id: stableUuid(
          `epub-derived:${node.id}:${position + 1}:${canonicalHeadingText(marker.title)}`
        ),
        href: node.href,
        fragment: null,
        title: marker.title,
        parent: marker.kind === "chapter" && year !== null ? year : index,
        start: marker.offset,
        textLength: 0,
        evidenceSource: "canonical-markdown",
        score: limits.derivedConfidence,
        dropped: false,
        derivedKind: marker.kind
      };
    });
    insertEpubNodes(nodes, index, derived);
  }
}

function epubMonthAlternation(): string {
  return [...EPUB_MONTHS, ...EPUB_MONTH_ABBREVIATIONS.map((month) => `${month}\\.`)].join("|");
}

const EPUB_MONTHS = [
  "janeiro",
  "fevereiro",
  "marco",
  "abril",
  "maio",
  "junho",
  "julho",
  "agosto",
  "setembro",
  "septembro",
  "outubro",
  "novembro",
  "dezembro",
  "enero",
  "febrero",
  "marzo",
  "mayo",
  "junio",
  "julio",
  "septiembre",
  "setiembre",
  "octubre",
  "noviembre",
  "diciembre",
  "janvier",
  "fevrier",
  "mars",
  "avril",
  "mai",
  "juin",
  "juillet",
  "aout",
  "septembre",
  "octobre",
  "novembre",
  "decembre",
  "gennaio",
  "febbraio",
  "aprile",
  "maggio",
  "giugno",
  "luglio",
  "settembre",
  "ottobre",
  "dicembre",
  "januar",
  "februar",
  "marz",
  "juni",
  "juli",
  "august",
  "september",
  "oktober",
  "november",
  "dezember",
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "october",
  "december"
] as const;

/** Abbreviated months, read only with their full stop ("Jan.", "Sept.", "Fev."). */
const EPUB_MONTH_ABBREVIATIONS = [
  "jan",
  "fev",
  "feb",
  "fevr",
  "mar",
  "abr",
  "apr",
  "avr",
  "jun",
  "jul",
  "juil",
  "ago",
  "aug",
  "set",
  "sep",
  "sept",
  "out",
  "oct",
  "nov",
  "dez",
  "dec",
  "dic"
] as const;

/** Weekdays as `foldHeadingText` leaves them (it keeps the hyphen of "segunda-feira"). */
const EPUB_WEEKDAYS = [
  "domingo",
  "segunda[- ]feira",
  "terca[- ]feira",
  "quarta[- ]feira",
  "quinta[- ]feira",
  "sexta[- ]feira",
  "sabado",
  "lunes",
  "martes",
  "miercoles",
  "jueves",
  "viernes",
  "lundi",
  "mardi",
  "mercredi",
  "jeudi",
  "vendredi",
  "samedi",
  "dimanche",
  "lunedi",
  "martedi",
  "mercoledi",
  "giovedi",
  "venerdi",
  "montag",
  "dienstag",
  "mittwoch",
  "donnerstag",
  "freitag",
  "samstag",
  "sonntag",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday"
] as const;

/**
 * A line that is only a date, as `foldHeadingText` leaves it: "9 de janeiro.", "1.o de maio",
 * "segunda-feira, 3 de marco", "march 3rd", "3 sept. 1890".
 */
export const EPUB_DATE_LINE = new RegExp(
  [
    `^(?:(?:${EPUB_WEEKDAYS.join("|")}),? )?`,
    `(?:\\d{1,2}(?:\\.?(?:st|nd|rd|th|er|o|a|º))?\\.? (?:(?:de|do|of|di) )?(?:${epubMonthAlternation()})`,
    `|(?:${epubMonthAlternation()}) \\d{1,2}(?:st|nd|rd|th)?)`,
    `(?=[\\s.,;:]|$)`
  ].join("")
);

/** A month named in a line: datelines ("LISBOA, 3 DE MAIO DE 1890.") never title a chapter. */
const EPUB_MONTH_WORD = new RegExp(
  `(?:^|[^\\p{Letter}])(?:${epubMonthAlternation()})(?=[^\\p{Letter}]|$)`,
  "u"
);

/**
 * A diary's entries: short paragraphs that are only a date, at least `minDiaryDates` of them,
 * nested under the year headings that precede them.
 */
function diaryEpubMarkers(
  markdown: string,
  start: number,
  end: number,
  headings: Array<{ title: string; offset: number }>
): Array<{ title: string; offset: number; kind: "part" | "chapter" }> {
  const dates: Array<{ title: string; offset: number; kind: "part" | "chapter" }> = [];
  for (const match of markdown.slice(start, end).matchAll(/(?:^|\n\n)([^\n]{4,60})(?=\n\n|$)/g)) {
    const title = match[1]!
      .replace(/^#{1,6}\s+/, "")
      .replace(/[*_]+/g, "")
      .trim();
    if (!EPUB_DATE_LINE.test(foldHeadingText(title))) continue;
    dates.push({
      title,
      offset: start + match.index + match[0].length - match[1]!.length,
      kind: "chapter"
    });
  }
  if (dates.length < EPUB_BOOK_LIMITS.minDiaryDates) return [];
  const years = headings.filter(
    (heading) =>
      heading.offset > start &&
      heading.offset < end &&
      /^(?:1[0-9]{3}|20[0-9]{2})\.?$/.test(heading.title) &&
      dates.some((date) => date.offset > heading.offset)
  );
  const markers = [
    ...dates,
    ...years.map((heading) => ({
      title: heading.title,
      offset: heading.offset,
      kind: "part" as const
    }))
  ].toSorted((left, right) => left.offset - right.offset);
  // A year heading with no dated entry before the next year heading is not a diary year.
  return markers.filter(
    (marker, position) => marker.kind === "chapter" || markers[position + 1]?.kind === "chapter"
  );
}

/**
 * An entry the Markdown does not show starts where its first aligned descendant does; the start
 * is marked as inherited, never as found.
 */
function startUnalignedEpubGroups(nodes: EpubBookNode[], markdown: string): void {
  const layout = layoutEpubBookNodes(nodes, markdown);
  for (const index of layout.live.toReversed()) {
    if (nodes[index]!.start !== undefined) continue;
    const first = layout.children[index]!.find((child) => nodes[child]!.start !== undefined);
    if (first === undefined) continue;
    nodes[index]!.start = nodes[first]!.start;
    nodes[index]!.startInherited = true;
  }
}

/** Marks entries placed on a later entry's start: another fragment of their file, not nested. */
function markSharedEpubStarts(nodes: EpubBookNode[]): void {
  const byStart = new Map<number, number[]>();
  for (const [index, node] of nodes.entries()) {
    if (node.start === undefined || node.startInherited) continue;
    const list = byStart.get(node.start);
    if (list) list.push(index);
    else byStart.set(node.start, [index]);
  }
  const ancestor = (upper: number, lower: number) => {
    for (let parent = nodes[lower]!.parent; parent !== null; parent = nodes[parent]!.parent)
      if (parent === upper) return true;
    return false;
  };
  for (const list of byStart.values()) {
    for (const [position, index] of list.entries()) {
      const node = nodes[index]!;
      if (
        list
          .slice(position + 1)
          .some(
            (later) =>
              nodes[later]!.href === node.href &&
              nodes[later]!.fragment !== node.fragment &&
              !ancestor(index, later)
          )
      )
        node.startShared = true;
    }
  }
}

/**
 * The book's first entry, when the Markdown does not show it (it has no start, or one inherited
 * from a member), holds the text before the first entry located: it starts where the book does.
 */
function startUnprintedFirstEntry(nodes: EpubBookNode[], markdown: string): void {
  const first = nodes.findIndex((node) => !node.dropped);
  const node = nodes[first];
  if (!node || node.parent !== null) return;
  if (node.start !== undefined && !node.startInherited && !node.startShared) return;
  let located = markdown.length;
  for (const candidate of nodes)
    if (!candidate.dropped && candidate.start !== undefined)
      located = Math.min(located, candidate.start);
  if (located === markdown.length || lettersBetween(epubMarkdownText(markdown), 0, located) === 0)
    return;
  node.start = 0;
  node.startGuessed = "book-start";
  delete node.startInherited;
  delete node.startShared;
}

/**
 * A group whose first member (in navigation order) the Markdown does not show, a poem whose title
 * is not printed (or one placed on a later fragment's heading), holds that member's text between
 * its own heading and its first other located member, or up to its end when none is located. The member starts where the group's own text does,
 * marked as not found, so a group's lead never hides a member's text.
 */
function startUnprintedFirstMembers(nodes: EpubBookNode[], markdown: string): void {
  const text = epubMarkdownText(markdown);
  const layout = layoutEpubBookNodes(nodes, markdown);
  for (const index of layout.live) {
    const node = nodes[index]!;
    const first = layout.children[index]![0];
    if (node.start === undefined || node.startInherited || first === undefined) continue;
    const member = nodes[first]!;
    if (
      (member.start !== undefined && !member.startShared) ||
      !EPUB_CONTENT_ROLES.has(epubBookHeadingRole(member.title))
    )
      continue;
    const memberStarts = layout.children[index]!.flatMap((child) =>
      child === first || nodes[child]!.start === undefined ? [] : [nodes[child]!.start!]
    );
    const end = memberStarts.length > 0 ? Math.min(...memberStarts) : layout.end[index];
    if (end === undefined) continue;
    const start = epubBodyStart(text, node.start, node.title, end);
    if (lettersBetween(text, start, end) === 0) continue;
    member.start = start;
    member.startGuessed = "group-text";
    delete member.startShared;
  }
}

/** Roles of entries that hold the work's text (never front or back matter by name). */
const EPUB_CONTENT_ROLES: ReadonlySet<string> = new Set(["unknown", "chapter", "part", "appendix"]);

/** The chapter number a heading opens with: "7", "VII", "Chapter 7", "7 - Title", "VII. Title". */
function leadingEpubOrdinal(title: string): number | null {
  const bare = bareEpubOrdinal(title);
  if (bare) return bare.arabic ?? bare.roman ?? null;
  const match = new RegExp(
    `^\\s*(?:(?:${EPUB_CHAPTER_WORD})\\s+)?(\\d{1,3}|[ivxlcdm]{1,8})\\s*[-–—.:]\\s*\\p{Letter}`,
    "u"
  ).exec(foldHeadingText(title.slice(0, EPUB_BOOK_LIMITS.maxLineLength)));
  if (!match?.[1]) return null;
  return /^\d+$/.test(match[1]) ? Number(match[1]) : (bareEpubOrdinal(match[1])?.roman ?? null);
}

/** Book-format hooks for `classifyEpubBookNodes`; EPUB passes only `contentsBodyLetters`. */
interface BookNodeClassification {
  /** The lexicon that names front matter, back matter, parts and chapters. */
  role?: (title: string) => DocumentDivisionKind | "unknown";
  /** Extra evidence that an entry groups units (its children are numbered as a series). */
  groupsUnits?: (index: number, contentChildren: number[]) => boolean;
  /**
   * When set, a contents entry makes the entries before it front matter only if none of them holds
   * this many letters of its own text (a contents list printed at the end of a book).
   */
  contentsBodyLetters?: number;
  /** Letters that judge a title page's size (EPUB: its text, without headings or contents lists). */
  titlePageLetters?: (index: number) => number;
  /**
   * EPUB: letters of an entry's whole range (its members' too) as `titlePageLetters` reads them,
   * that judge whether an entry before the first explicit one or a contents list is front matter.
   */
  rangeLetters?: (index: number) => number;
}

/** A contents list's label. */
const EPUB_CONTENTS_WORDS = [
  "contents",
  "table of contents",
  "sumario",
  "indice geral",
  "sommaire",
  "inhaltsverzeichnis",
  "table des matieres"
] as const;

const EPUB_CONTENTS_LABEL = new RegExp(`^(${EPUB_CONTENTS_WORDS.join("|")})(\\b|$)`);

/** Matter named by what it is that stands at the front before the first unit, else at the back. */
const EPUB_POSITIONAL_MATTER = new RegExp(
  `^(?:${["errata", "cronologia", "chronology", "chronologie", ...EPUB_CONTENTS_WORDS].join("|")})(?:\\b|$)`
);

export function classifyEpubBookNodes(
  nodes: EpubBookNode[],
  layout: EpubBookLayout,
  markdownLength: number,
  bookTitle: string | undefined,
  options: BookNodeClassification = {}
): Array<DocumentDivisionKind | undefined> {
  const kinds: Array<DocumentDivisionKind | undefined> = new Array(nodes.length).fill(undefined);
  const roles = nodes.map((node) => (options.role ?? epubBookHeadingRole)(node.title));
  const hasContent = (index: number) => !layout.subtreeEmpty[index];
  const contentCache = new Map<number, number[]>();
  const contentChildren = (index: number) => {
    let content = contentCache.get(index);
    if (!content) {
      content = layout.children[index]!.filter(
        (child) =>
          ["unknown", "chapter", "part", "appendix"].includes(roles[child]!) && hasContent(child)
      );
      contentCache.set(index, content);
    }
    return content;
  };
  const topLevel = layout.live.filter((index) => nodes[index]!.parent === null);
  const siblingsOf = (index: number) => {
    const parent = nodes[index]!.parent;
    return parent === null ? topLevel : layout.children[parent]!;
  };
  const span = (index: number) =>
    nodes[index]!.start === undefined
      ? 0
      : (layout.end[index] ?? markdownLength) - nodes[index]!.start!;
  const titleIsBookTitle = (index: number) => epubTitleIsBookTitle(nodes[index]!.title, bookTitle);
  // A title page is the book's title over little text of its own, judged by its size (never by
  // its share of the book: a story named like its collection is a story).
  const isTitlePage = (index: number) =>
    titleIsBookTitle(index) &&
    (options.titlePageLetters ?? ((entry: number) => layout.ownBody[entry] ?? 0))(index) <
      EPUB_BOOK_LIMITS.ownTextFloor &&
    contentChildren(index).length === 0;
  // Children that carry running numbers ("I", "2.", "Chapter 3") are chapters.
  const hasNumberedChildren = (index: number) => {
    const children = contentChildren(index);
    return (
      children.filter(
        (child) => leadingEpubOrdinal(nodes[child]!.title) !== null || roles[child] === "chapter"
      ).length *
        2 >
      children.length
    );
  };
  // Children numbered "1.1", "1.2"... are a chapter's sections, never chapters of a group.
  const hasDecimalChildren = (index: number) => {
    const children = contentChildren(index);
    return (
      children.filter((child) => /^\s*\d+\.\d+/.test(nodes[child]!.title)).length * 2 >=
      children.length
    );
  };
  // An entry named as a collection of works ("Poemas de amor", "Short stories") groups them when
  // more than half of its siblings that hold sections are so named too, or at least half of them
  // and two or more: one "Cartas na mesa" among chapters with sections is a chapter (EPUB; a PDF
  // keeps "at least half").
  const collectionNamed = (index: number) =>
    EPUB_COLLECTION_NAME.test(canonicalHeadingText(nodes[index]!.title));
  const isCollection = (index: number) => {
    if (!collectionNamed(index)) return false;
    const sectioned = siblingsOf(index).filter((sibling) => contentChildren(sibling).length > 0);
    const named = sectioned.filter(collectionNamed).length;
    if (options.role !== undefined) return named * 2 >= sectioned.length;
    return named * 2 > sectioned.length || (named >= 2 && named * 2 >= sectioned.length);
  };
  // An entry groups units when it names a collection of works or when it holds most of the book
  // as the work itself (the book's title, or numbered chapters under it).
  const groups = new Map<number, boolean>();
  const isGroup = (index: number): boolean => {
    const known = groups.get(index);
    if (known !== undefined) return known;
    const content = contentChildren(index);
    let result: boolean;
    if (content.length === 0) result = false;
    // Chapters read from the Markdown under an entry make it their group.
    else if (content.some((child) => nodes[child]!.derivedKind !== undefined)) result = true;
    else if (hasDecimalChildren(index)) result = false;
    else if (options.groupsUnits?.(index, content) || isCollection(index)) result = true;
    else if (
      content.length >= 2 &&
      span(index) >= EPUB_BOOK_LIMITS.dominantShare * markdownLength &&
      (titleIsBookTitle(index) || hasNumberedChildren(index))
    )
      result = true;
    // An entry above a group (a book title over its parts) groups too.
    else
      result = content.some(
        (child) => roles[child] === "part" || (roles[child] === "unknown" && isGroup(child))
      );
    groups.set(index, result);
    return result;
  };

  const visit = (siblings: number[], context: EpubBookContext): void => {
    if (context === "unit" || context === "matter") {
      for (const index of siblings) {
        const role = roles[index]!;
        const kind: DocumentDivisionKind =
          role === "backmatter"
            ? "backmatter"
            : context === "matter" && (role === "frontmatter" || role === "part")
              ? role
              : "subsection";
        kinds[index] = kind;
        visit(
          layout.children[index]!,
          kind === "part" ? "group" : kind === "subsection" ? "unit" : "matter"
        );
      }
      return;
    }
    const firstExplicit =
      context === "top"
        ? siblings.findIndex((index) => roles[index] === "chapter" || roles[index] === "part")
        : -1;
    let contentsIndex =
      context === "top"
        ? siblings.findIndex((index) =>
            EPUB_CONTENTS_LABEL.test(canonicalHeadingText(nodes[index]!.title))
          )
        : -1;
    if (
      options.contentsBodyLetters !== undefined &&
      contentsIndex > 0 &&
      siblings
        .slice(0, contentsIndex)
        .some((index) => (layout.ownBody[index] ?? 0) >= options.contentsBodyLetters!)
    )
      contentsIndex = -1;
    let unitSeen = false;
    const epub = options.role === undefined;
    const ownLetters = (index: number) => layout.ownBody[index] ?? 0;
    for (const [position, index] of siblings.entries()) {
      const role = roles[index]!;
      const content = contentChildren(index);
      let kind: DocumentDivisionKind;
      const derivedKind = nodes[index]!.derivedKind;
      const isMatterByName = role === "frontmatter" || role === "backmatter";
      if (derivedKind) {
        kind = derivedKind;
      } else if (role === "part") {
        // A part with its own text and no chapters under it is the unit.
        kind = content.length === 0 && hasContent(index) ? "chapter" : "part";
      } else if (
        isMatterByName &&
        epub &&
        span(index) >= EPUB_BOOK_LIMITS.dominantShare * markdownLength &&
        // Parts under matter (a contents entry over the whole book) already group their units.
        !content.some((child) => roles[child] === "part")
      ) {
        // Matter by name that holds most of the book is the work (an "Introduction" over the
        // text of entries that could not be placed), or groups it when the work's entries are
        // nested under it (a "Preface" over every chapter); EPUB only.
        kind = content.length === 0 ? "chapter" : "part";
      } else if (
        role === "frontmatter" &&
        epub &&
        content.length === 0 &&
        ownLetters(index) >= EPUB_BOOK_LIMITS.ownTextFloor &&
        holdsUnplacedFirstMember(siblings, position)
      ) {
        // Front matter by name whose text holds the entry after it: an entry the Markdown does
        // not show, or chapter I of a run that starts at II, printed without its own heading.
        kind = "chapter";
      } else if (role !== "unknown") {
        kind =
          role === "frontmatter" &&
          unitSeen &&
          options.role === undefined &&
          EPUB_POSITIONAL_MATTER.test(canonicalHeadingText(nodes[index]!.title))
            ? "backmatter"
            : role;
      } else if (isGroup(index)) {
        kind = "part";
      } else if (
        !unitSeen &&
        context === "top" &&
        ((((contentsIndex >= 0 && position < contentsIndex) ||
          (firstExplicit >= 0 && position < firstExplicit)) &&
          // EPUB: an entry before them that holds text, its own or its members', is no front matter
          // (a catalogue or contents table, a list of links, do not count).
          (options.rangeLetters?.(index) ?? 0) < EPUB_BOOK_LIMITS.ownTextFloor) ||
          isTitlePage(index))
      ) {
        kind = "frontmatter";
      } else if (!hasContent(index)) {
        // A heading with no text: the title of what follows it, unless it opens its group or is
        // an empty member of a series whose siblings share its first word ("Libellus XV" between
        // "Libellus XIV" and "Libellus XVI").
        const firstWord = (sibling: number | undefined) =>
          sibling === undefined ? "" : canonicalHeadingText(nodes[sibling]!.title).split(" ")[0];
        const word = firstWord(index);
        kind =
          (position === 0 && context === "group") ||
          word === firstWord(siblings[position - 1]) ||
          word === firstWord(siblings[position + 1])
            ? "subsection"
            : "part";
      } else {
        kind = "chapter";
      }
      if ((kind === "chapter" || kind === "appendix") && nodes[index]!.start !== undefined)
        unitSeen = true;
      kinds[index] = kind;
      visit(
        layout.children[index]!,
        kind === "part"
          ? "group"
          : kind === "frontmatter" || kind === "backmatter"
            ? "matter"
            : "unit"
      );
      // EPUB: a group that holds units (the work divided into chapters) is past the front.
      if (kind === "part" && epub && holdsUnit(index)) unitSeen = true;
    }
  };
  const holdsUnit = (index: number): boolean =>
    layout.children[index]!.some(
      (child) =>
        ((kinds[child] === "chapter" || kinds[child] === "appendix") &&
          nodes[child]!.start !== undefined) ||
        holdsUnit(child)
    );
  // The entry after `position` is one the Markdown does not show (nor its heading: a part that
  // starts at its first member), or the siblings after it number a run from II: either way text of
  // what follows may lie in this entry's range.
  const holdsUnplacedFirstMember = (siblings: number[], position: number) => {
    // Past matter the Markdown does not show either, up to the first entry placed by its own.
    for (const next of siblings.slice(position + 1)) {
      const node = nodes[next]!;
      const placed = node.start !== undefined && !node.startInherited && !node.startShared;
      if (EPUB_CONTENT_ROLES.has(roles[next]!) && !placed) return true;
      if (placed || node.start !== undefined) break;
    }
    const ordinals = siblings
      .slice(position + 1, position + 1 + EPUB_BOOK_LIMITS.minOrdinalRun)
      .map((sibling) => bareEpubOrdinal(nodes[sibling]!.title));
    return epubOrdinalRun(ordinals, 0).length >= EPUB_BOOK_LIMITS.minOrdinalRun;
  };
  visit(topLevel, "top");
  return kinds;
}

/** Processable divisions never overlap: a later one inside an earlier one's range stays navigation. */
export function enforceDisjointProcessableDivisions(
  divisions: DocumentDivisionCandidate[],
  warnings: string[],
  warning = "structure.epub.overlappingProcessableDivision"
): void {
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
      warnings.push(warning);
      continue;
    }
    lastEnd = division.markdownEnd!;
  }
}

interface EpubAlignmentCandidate {
  offset: number;
  score: number;
}

/** Anchors at or above this score are placed first and bound every entry before them. */
const STRONG_ANCHOR_SCORE = 0.96;

/**
 * Places each navigation entry in the Markdown. Strong anchors (an entry's heading, or the text of
 * the file it owns) are placed first, last entry first, each one before the next; two entries that
 * point at different files never share an offset. Weaker candidates then fill the gaps, and an
 * entry still unplaced takes its first placed descendant's offset (`inherited` marks it).
 */
function alignEpubNavigationToMarkdown(
  entries: EpubNavigationEntry[],
  markdown: string,
  contentByHref: Map<string, string>,
  inherited: boolean[] = [],
  /** Books only: two fragments of one file never share an offset (other kinds keep v3's rule). */
  fragmentsApart = false
): Array<number | undefined> {
  // Link targets ("](../Text/chapter.html)") are addresses, not text: blanked (offsets kept), a
  // title never anchors on a file name and a file's text is found across its footnote links.
  const index = createCanonicalMarkdownIndex(
    markdown.replace(/\]\([^)\n]*\)/g, (target) => `](${" ".repeat(target.length - 3)})`)
  );
  const text = epubMarkdownText(markdown);
  const headings = epubHeadingAnchors(markdown);
  const hrefCounts = new Map<string, number>();
  for (const entry of entries) {
    const href = stripFragment(entry.href);
    hrefCounts.set(href, (hrefCounts.get(href) ?? 0) + 1);
  }
  const titleCandidates = epubTitleCandidateFinder(markdown, index, text, headings);
  const candidates = entries.map((entry) => {
    const href = stripFragment(entry.href);
    const ownsFile = hrefCounts.get(href) === 1 && entry.fragment === null;
    return epubAlignmentCandidates(
      titleCandidates(canonicalHeadingText(entry.title)),
      canonicalHeadingText(entry.title),
      index,
      text,
      hrefCounts.get(href) === 1 || entry.fragment === null ? contentByHref.get(href) : undefined,
      ownsFile
    );
  });
  const hrefs = entries.map((entry) => stripFragment(entry.href));
  const selected: Array<number | undefined> = new Array(entries.length).fill(undefined);
  // Two entries share an offset only when they point at one file, or when one contains the other
  // (a group starts where its first member does): different files never collapse onto one place.
  // In a book two fragments of one file share an offset only when neither finds a place of its own
  // (repeated titles, one heading each, never collapse onto the last one).
  const nested = (ancestor: number, descendant: number) => {
    for (let parent = entries[descendant]!.parentIndex; parent !== null;) {
      if (parent === ancestor) return true;
      parent = entries[parent]!.parentIndex;
    }
    return false;
  };
  const samePlace = (left: number, right: number, loose: boolean) => {
    const leftFragment = entries[left]!.fragment;
    const rightFragment = entries[right]!.fragment;
    return (
      hrefs[left] === hrefs[right] && (loose || !fragmentsApart || leftFragment === rightFragment)
    );
  };
  const mayShare = (left: number | undefined, right: number, loose: boolean) =>
    left !== undefined &&
    (samePlace(left, right, loose) || nested(left, right) || nested(right, left));
  const fits = (
    offset: number,
    entry: number,
    bound: number,
    boundEntry: number | undefined,
    loose: boolean
  ) => offset < bound || (offset === bound && mayShare(boundEntry, entry, loose));
  // The candidates a test keeps with fragments apart, else (none kept) with fragments sharing.
  const keep = (
    list: EpubAlignmentCandidate[],
    test: (candidate: EpubAlignmentCandidate, loose: boolean) => boolean
  ) => {
    const strict = list.filter((candidate) => test(candidate, false));
    return strict.length > 0 || !fragmentsApart
      ? strict
      : list.filter((candidate) => test(candidate, true));
  };
  const best = (available: EpubAlignmentCandidate[]) => {
    const bestScore = Math.max(...available.map((candidate) => candidate.score));
    return available
      .filter((candidate) => candidate.score === bestScore)
      .toSorted((left, right) => right.offset - left.offset)[0];
  };

  // First establish only strong XHTML-body/Markdown-heading anchors. Missing titles are skipped
  // here so that one lossy conversion cannot drag every earlier entry back into the printed TOC.
  let upperBound = markdown.length + 1;
  let upperEntry: number | undefined;
  for (let entryIndex = entries.length - 1; entryIndex >= 0; entryIndex -= 1) {
    const available = keep(
      candidates[entryIndex]!,
      (candidate, loose) =>
        candidate.score >= STRONG_ANCHOR_SCORE &&
        fits(candidate.offset, entryIndex, upperBound, upperEntry, loose)
    );
    if (available.length === 0) continue;
    const chosen = best(available);
    if (!chosen) continue;
    selected[entryIndex] = chosen.offset;
    upperBound = chosen.offset;
    upperEntry = entryIndex;
  }

  // Fill each interval bounded by strong anchors with weaker candidates, each entry taking the
  // latest suitable occurrence (which skips titles repeated in a printed contents). Filled first
  // to last, an entry may take the occurrence a later one needed (a repeated "Summary"); filled
  // last to first, a later one may take an early occurrence an earlier entry needed. Both are
  // tried; the one that places more entries wins (then the higher total score, then first-to-last).
  for (let first = 0; first < entries.length; first += 1) {
    if (selected[first] !== undefined) continue;
    let last = first;
    while (last + 1 < entries.length && selected[last + 1] === undefined) last += 1;
    const floor = {
      offset: first > 0 ? selected[first - 1]! : -1,
      entry: first > 0 ? first - 1 : undefined
    };
    const ceiling = {
      offset: last + 1 < entries.length ? selected[last + 1]! : markdown.length + 1,
      entry: last + 1 < entries.length ? last + 1 : undefined
    };
    const above = (
      offset: number,
      entry: number,
      bound: { offset: number; entry: number | undefined },
      loose: boolean
    ) => offset > bound.offset || (offset === bound.offset && mayShare(bound.entry, entry, loose));
    const fill = (order: number[], forward: boolean) => {
      const placed = new Map<number, EpubAlignmentCandidate>();
      let bound = forward ? floor : ceiling;
      for (const entry of order) {
        const available = keep(candidates[entry]!, (candidate, loose) =>
          forward
            ? above(candidate.offset, entry, bound, loose) &&
              fits(candidate.offset, entry, ceiling.offset, ceiling.entry, loose)
            : above(candidate.offset, entry, floor, loose) &&
              fits(candidate.offset, entry, bound.offset, bound.entry, loose)
        );
        const chosen = available.length > 0 ? best(available) : undefined;
        if (!chosen) continue;
        placed.set(entry, chosen);
        bound = { offset: chosen.offset, entry };
      }
      const score = [...placed.values()].reduce((total, candidate) => total + candidate.score, 0);
      return { placed, score };
    };
    const run = Array.from({ length: last - first + 1 }, (_, offset) => first + offset);
    const forward = fill(run, true);
    const backward = fill(run.toReversed(), false);
    const chosen =
      backward.placed.size > forward.placed.size ||
      (backward.placed.size === forward.placed.size && backward.score > forward.score)
        ? backward
        : forward;
    for (const [entry, candidate] of chosen.placed) selected[entry] = candidate.offset;
    first = last;
  }
  for (let entryIndex = entries.length - 1; entryIndex >= 0; entryIndex -= 1) {
    if (selected[entryIndex] !== undefined) continue;
    for (
      let descendant = entryIndex + 1;
      descendant < entries.length && entries[descendant]!.level > entries[entryIndex]!.level;
      descendant += 1
    ) {
      if (selected[descendant] !== undefined) {
        selected[entryIndex] = selected[descendant];
        inherited[entryIndex] = true;
        break;
      }
    }
  }
  return selected;
}

interface EpubHeadingAnchor {
  offset: number;
  canonical: string;
  /** The heading and the next one read as one title ("CHAPTER I" over "THE BEGINNING"). */
  combined: string;
}

function epubHeadingAnchors(markdown: string): EpubHeadingAnchor[] {
  const headings = markdownHeadingLines(markdown).map((heading) => ({
    offset: heading.offset,
    title: stripClosingHeadingHashes(heading.title).trim()
  }));
  return headings.map((heading, position) => {
    const next = headings[position + 1];
    return {
      offset: heading.offset,
      canonical: canonicalHeadingText(heading.title),
      combined: next ? canonicalHeadingText(`${heading.title} ${next.title}`) : ""
    };
  });
}

/**
 * Where a title is printed: as a heading (1), close to one (0.96), as a heading followed by its
 * subtitle heading (0.97), as a line of its own (0.94) or inside text (0.72). Memoized per title,
 * and fuzzy heading comparisons stop at `maxFuzzyComparisons` for the whole navigation.
 */
function epubTitleCandidateFinder(
  markdown: string,
  index: CanonicalMarkdownIndex,
  text: EpubMarkdownText,
  headings: EpubHeadingAnchor[]
): (canonicalTitle: string) => Map<number, number> {
  const limits = EPUB_BOOK_LIMITS;
  const exact = new Map<string, number[]>();
  const exactCombined = new Map<string, number[]>();
  const push = (map: Map<string, number[]>, key: string, offset: number) => {
    const list = map.get(key);
    if (list) list.push(offset);
    else map.set(key, [offset]);
  };
  for (const heading of headings) {
    push(exact, heading.canonical, heading.offset);
    if (heading.combined) push(exactCombined, heading.combined, heading.offset);
  }
  // Words of the headings (as `similarCanonicalTitle` compares them) and of the whole text.
  const headingWords = epubWordPostings(headings.map((heading) => heading.canonical));
  const combinedWords = epubWordPostings(headings.map((heading) => heading.combined));
  const textWords = new Map<string, number[]>();
  for (let start = 0, cursor = 0; cursor <= index.text.length; cursor += 1) {
    if (cursor < index.text.length && index.text.charCodeAt(cursor) !== 32) continue;
    if (cursor > start) push(textWords, index.text.slice(start, cursor), start);
    start = cursor + 1;
  }
  let fuzzyBudget: number = limits.maxFuzzyComparisons;
  const cache = new Map<string, Map<number, number>>();
  return (canonicalTitle) => {
    const cached = cache.get(canonicalTitle);
    if (cached) return cached;
    const byOffset = new Map<number, number>();
    cache.set(canonicalTitle, byOffset);
    if (!canonicalTitle) return byOffset;
    const add = (offset: number, score: number) => {
      if (offset < 0 || offset >= markdown.length) return;
      byOffset.set(offset, Math.max(score, byOffset.get(offset) ?? 0));
    };
    for (const offset of exact.get(canonicalTitle) ?? []) add(offset, 1);
    for (const offset of exactCombined.get(canonicalTitle) ?? []) add(offset, 0.97);
    // Only headings that share one of the title's rarest words can be similar to it.
    for (const [postings, score, field] of [
      [headingWords, 0.96, "canonical"],
      [combinedWords, 0.97, "combined"]
    ] as const) {
      const candidates = epubFuzzyCandidates(canonicalTitle, postings);
      if (candidates.length > fuzzyBudget) continue;
      fuzzyBudget -= candidates.length;
      for (const candidate of candidates) {
        const heading = headings[candidate]![field];
        if (heading && heading !== canonicalTitle && similarCanonicalTitle(heading, canonicalTitle))
          add(headings[candidate]!.offset, score);
      }
    }
    if (canonicalTitle.length < 4) return byOffset;
    // Occurrences start at a word: walk the positions of the title's rarest word.
    const titleWords = canonicalTitle.split(" ");
    let rarest = 0;
    for (let word = 1; word < titleWords.length; word += 1)
      if (
        (textWords.get(titleWords[word]!)?.length ?? 0) <
        (textWords.get(titleWords[rarest]!)?.length ?? 0)
      )
        rarest = word;
    const lead = rarest === 0 ? 0 : titleWords.slice(0, rarest).join(" ").length + 1;
    let matchCount = 0;
    let scanned = 0;
    let searchFrom = 0;
    for (const position of textWords.get(titleWords[rarest]!) ?? []) {
      if (matchCount >= limits.maxTitleOccurrences || scanned >= limits.maxTitleWordScan) break;
      scanned += 1;
      const match = position - lead;
      if (match < searchFrom || !index.text.startsWith(canonicalTitle, match)) continue;
      if (!isCanonicalWordBoundary(index.text, match, canonicalTitle.length)) continue;
      searchFrom = match + canonicalTitle.length;
      const sourceOffset = index.sourceOffsets[match];
      if (sourceOffset === undefined) continue;
      const line = lineIndexAt(text, sourceOffset);
      const lineStart = text.lineStarts[line]!;
      const lineEnd = lineEndAt(text, sourceOffset);
      // A title inside a link's text ("[Chapter 2](ch2.xhtml)") or a table row refers to the
      // division from a contents list; it never opens it.
      if (
        (markdown[sourceOffset - 1] === "[" && markdown[lineStart] !== "#") ||
        markdown[lineStart] === "|"
      )
        continue;
      const readable = lineEnd - lineStart <= limits.maxLineLength + 4 * canonicalTitle.length;
      const canonicalLine = readable
        ? canonicalHeadingText(markdown.slice(lineStart, lineEnd))
        : "";
      const standalone =
        readable &&
        (canonicalLine === canonicalTitle ||
          (canonicalLine.startsWith(`${canonicalTitle} `) &&
            /^\d+$/.test(canonicalLine.slice(canonicalTitle.length + 1))));
      add(standalone ? lineStart : sourceOffset, standalone ? 0.94 : 0.72);
      matchCount += 1;
    }
    return byOffset;
  };
}

/**
 * A word as `similarCanonicalTitle` compares it: "12xox" is 12, a Greek or Cyrillic i is i. Only
 * significant words count there (two letters or more, or a number).
 */
function epubFuzzyWord(word: string): string | undefined {
  const normalized = word.replace(/^(\d+)x[oh]x$/, "$1").replace(/[\u03b9\u0456]/gu, "i");
  return normalized.length > 1 || /^\d+$|^[ivxlcdm]+$/.test(normalized) ? normalized : undefined;
}

function epubWordPostings(titles: string[]): Map<string, number[]> {
  const postings = new Map<string, number[]>();
  for (const [position, title] of titles.entries()) {
    for (const word of new Set(title.split(" ").map(epubFuzzyWord))) {
      if (word === undefined) continue;
      const list = postings.get(word);
      if (list) list.push(position);
      else postings.set(word, [position]);
    }
  }
  return postings;
}

/**
 * The headings that may be similar to a title. `similarCanonicalTitle` needs at least
 * `SIMILAR_TITLE_SHARE` of the larger word set in common, so a similar heading holds at least one
 * of any `n - ceil(share * n) + 1` of the title's n words: the rarest ones are taken.
 */
function epubFuzzyCandidates(title: string, postings: Map<string, number[]>): number[] {
  const words = [...new Set(title.split(" ").map(epubFuzzyWord))].filter(
    (word): word is string => word !== undefined
  );
  if (words.length === 0) return [];
  const needed = words.length - Math.ceil(SIMILAR_TITLE_SHARE * words.length) + 1;
  const rarest = words
    .map((word) => postings.get(word) ?? [])
    .toSorted((left, right) => left.length - right.length)
    .slice(0, needed);
  return [...new Set(rarest.flat())];
}

/** The share of common words `similarCanonicalTitle` (shared.ts) requires. */
const SIMILAR_TITLE_SHARE = 0.72;

/**
 * Where a file's text begins in the Markdown: its first eight words found once, or a later passage
 * found once whose preceding words match the file's back to its start, save the few words of an
 * unprinted title. The start must open a line (or follow only markup on it): a passage is never
 * cut mid-text. A heading just before that line opens the file.
 */
function epubFileOpening(
  tokens: string[],
  canonicalTitle: string,
  index: CanonicalMarkdownIndex,
  text: EpubMarkdownText
): number | undefined {
  const limits = EPUB_BOOK_LIMITS;
  const markdown = text.markdown;
  const unprintedAllowance = canonicalTitle.split(" ").length + 2;
  for (const windowStart of [0, 6, 14, 28, 48]) {
    if (windowStart + 8 > tokens.length) break;
    const phrase = tokens.slice(windowStart, windowStart + 8).join(" ");
    const match = index.text.indexOf(phrase);
    if (match < 0 || index.text.indexOf(phrase, match + phrase.length) >= 0) continue;
    if (match > 0 && index.text[match - 1] !== " ") continue;
    // Walk back over the Markdown's words while they repeat the file's.
    let position = match;
    let matched = windowStart;
    while (matched > 0 && position > 0) {
      const previousEnd = position - 1;
      const previousStart = index.text.lastIndexOf(" ", previousEnd - 1) + 1;
      if (index.text.slice(previousStart, previousEnd) !== tokens[matched - 1]) break;
      position = previousStart;
      matched -= 1;
    }
    if (matched > unprintedAllowance || (matched > 0 && windowStart === 0)) continue;
    const sourceOffset = index.sourceOffsets[position];
    if (sourceOffset === undefined) continue;
    const lineStart = text.lineStarts[lineIndexAt(text, sourceOffset)]!;
    if (lineStart < sourceOffset - limits.maxLineLength) continue;
    if (
      /[\p{Letter}\p{Number}]/u.test(
        markdown.slice(lineStart, sourceOffset).replace(/\]\([^)\n]*\)/g, "")
      )
    )
      continue;
    if (markdown[lineStart] === "#") return lineStart;
    const heading = epubHeadingBefore(markdown, lineStart);
    return heading ?? lineStart;
  }
  return undefined;
}

/** The start of a heading line within `headingLookback` before `lineStart`, blank lines between. */
function epubHeadingBefore(markdown: string, lineStart: number): number | undefined {
  const from = Math.max(0, lineStart - EPUB_BOOK_LIMITS.headingLookback);
  // The window must not open inside a line ("## Title" cut to "# Title").
  const pattern =
    from === 0 || markdown[from - 1] === "\n"
      ? /(?:^|\n)(#{1,6}[ \t][^\n]*)\n\s*$/
      : /\n(#{1,6}[ \t][^\n]*)\n\s*$/;
  const heading = pattern.exec(markdown.slice(from, lineStart));
  return heading
    ? lineStart - heading[0].length + (heading[0].startsWith("\n") ? 1 : 0)
    : undefined;
}

/**
 * An entry's candidates: where its title is printed and, from the text of the file it points at,
 * where that text is. An entry that alone points at a whole file starts where that file's opening
 * words are found, once, in the Markdown (or at the heading just before them): that is its only
 * candidate. Later passages of a file only confirm the title printed closest before them.
 */
function epubAlignmentCandidates(
  titleCandidates: Map<number, number>,
  canonicalTitle: string,
  index: CanonicalMarkdownIndex,
  text: EpubMarkdownText,
  bodyText: string | undefined,
  ownsFile: boolean
): EpubAlignmentCandidate[] {
  if (!canonicalTitle) return [];
  const limits = EPUB_BOOK_LIMITS;
  const candidates = new Map(titleCandidates);
  const canonicalBody = canonicalHeadingText(bodyText ?? "");
  const tokens = canonicalBody.split(" ").filter(Boolean);
  if (tokens.length >= 8) {
    const windows = [0, 6, 14, 28, 48]
      .filter((start) => start + 8 <= tokens.length)
      .map((start) => tokens.slice(start, start + 8).join(" "));
    const unique = (phrase: string) => {
      const match = index.text.indexOf(phrase);
      return match < 0 || index.text.indexOf(phrase, match + phrase.length) >= 0
        ? undefined
        : index.sourceOffsets[match];
    };
    if (ownsFile) {
      const opening = epubFileOpening(tokens, canonicalTitle, index, text);
      if (opening !== undefined) return [{ offset: opening, score: 0.995 }];
    }
    const titleTokenCount = canonicalTitle.split(" ").length;
    const bodyPrefix = tokens.slice(0, titleTokenCount).join(" ");
    const exactTitleOffset = canonicalBody.indexOf(canonicalTitle);
    const hrefAgreesWithTitle =
      (exactTitleOffset >= 0 && exactTitleOffset <= limits.titleInFileWindow) ||
      similarCanonicalTitle(bodyPrefix, canonicalTitle);
    if (canonicalTitle.length >= 4 && hrefAgreesWithTitle) {
      for (const phrase of windows) {
        const sourceOffset = unique(phrase);
        if (sourceOffset === undefined) continue;
        const precedingTitle = [...candidates]
          .filter(
            ([offset]) =>
              offset <= sourceOffset && sourceOffset - offset <= limits.titleConfirmWindow
          )
          .toSorted(([left], [right]) => right - left)[0]?.[0];
        if (precedingTitle !== undefined) {
          candidates.set(precedingTitle, Math.max(0.995, candidates.get(precedingTitle) ?? 0));
          continue;
        }
        const lineStart = text.lineStarts[lineIndexAt(text, sourceOffset)]!;
        candidates.set(lineStart, Math.max(0.98, candidates.get(lineStart) ?? 0));
      }
    }
  }
  return [...candidates].map(([offset, score]) => ({ offset, score }));
}

function classifyEpubEntries(
  entries: EpubNavigationEntry[],
  documentKind: StructureDetectionInput["documentKind"]
): DocumentDivisionKind[] {
  if (documentKind === "book") return classifyBookHierarchyEntries(entries);
  const kinds: DocumentDivisionKind[] = [];
  for (const entry of entries) {
    kinds.push(classifyDivision(entry.title, documentKind, entry.level));
  }
  return kinds;
}

const alternation = (words: readonly string[]) => words.join("|");

/** Ordinal words that number a part, a chapter, an act or a scene ("Livro Primeiro"). */
const EPUB_ORDINAL_WORDS = [
  "primeiro",
  "primeira",
  "segundo",
  "segunda",
  "terceiro",
  "terceira",
  "quarto",
  "quarta",
  "quinto",
  "quinta",
  "sexto",
  "sexta",
  "setimo",
  "setima",
  "oitavo",
  "oitava",
  "nono",
  "nona",
  "decimo",
  "decima",
  "unico",
  "unica",
  "first",
  "second",
  "third",
  "fourth",
  "fifth",
  "sixth",
  "seventh",
  "eighth",
  "ninth",
  "tenth"
] as const;

const EPUB_FRONT_MATTER_PREFIXES = [
  "page de couverture",
  "ficha tecnica",
  "front matter",
  "elementos pre textuais",
  "paginas iniciales",
  "epistle dedicatory",
  "epistola dedicatoria",
  "introductory note",
  "nota introdutoria",
  "note liminaire",
  "advertencia",
  "avertissement",
  "(?:editor s|editors|publisher s|translator s) note",
  "nota d[oa] (?:editor|editora|tradutor|tradutora)",
  "nota del (?:editor|traductor)",
  "note de l (?:editeur|editrice|traducteur)"
] as const;

/** Front matter the shared lexicon lacks (pt/fr), and matter placed by position. */
const EPUB_FRONT_MATTER_ADDITIONS = [
  "ao leitor",
  "aos leitores",
  "nota previa",
  "proemio",
  "prefacao",
  "table des matieres",
  "errata",
  "cronologia",
  "chronology",
  "chronologie"
] as const;

const EPUB_TITLE_PAGE_WORDS = ["title", "titulo", "titre", "titel", "titolo"] as const;

const EPUB_BACK_MATTER_PREFIXES = [
  "footnotes",
  "about the (?:editors?|work|book)",
  "sobre (?:a|as|o|os) (?:organizador(?:a|as|es)?|editor(?:a|as|es)?|tradutor(?:a|as|es)?|obra|livro)",
  "authors",
  "autores",
  "auteurs",
  "contributors",
  "colaboradores",
  "biographical (?:study|sketch|note)",
  "estudo biografico",
  "nota biografica",
  "notice biographique",
  "contracapa",
  "back cover",
  "quarta capa",
  "(?:the )?(?:full )?project gutenberg(?:tm)?",
  "licen[cs]e",
  "licenca",
  "licencia",
  "about this (?:digital )?edition",
  "sobre esta edicao",
  "a propos de cette edition",
  "acerca de esta edicion"
] as const;

const EPUB_ABOUT_WORDS = ["about", "sobre", "a propos", "acerca"] as const;

const EPUB_ACT_WORDS = ["act", "acto", "ato", "acte", "atto", "akt", "aufzug"] as const;

const EPUB_ACT_NUMBERS = [
  "\\d+",
  "[ivxlcdm]+",
  "one",
  "two",
  "three",
  "four",
  "five",
  "unico",
  "unique",
  "primeiro",
  "segundo",
  "terceiro",
  "quarto",
  "quinto",
  "premier",
  "deuxieme",
  "second",
  "troisieme",
  "quatrieme",
  "cinquieme",
  "primo",
  "secondo",
  "terzo"
] as const;

const EPUB_ACT_ORDINALS_BEFORE = [
  "first",
  "second",
  "third",
  "fourth",
  "fifth",
  "primeiro",
  "segundo",
  "terceiro",
  "quarto",
  "quinto",
  "premier",
  "deuxieme",
  "troisieme",
  "quatrieme",
  "cinquieme",
  "primo",
  "secondo",
  "terzo",
  "erster",
  "zweiter",
  "dritter",
  "vierter",
  "funfter"
] as const;

const EPUB_SCENE_WORDS = ["scene", "cena", "scena", "escena", "szene", "auftritt"] as const;

const EPUB_SCENE_NUMBERS = [
  "\\d+",
  "[ivxlcdm]+",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "primeira",
  "unica",
  "premiere",
  "unique"
] as const;

const EPUB_FRONT_MATTER = new RegExp(
  `^(?:${alternation([...EPUB_FRONT_MATTER_PREFIXES, ...EPUB_FRONT_MATTER_ADDITIONS])})(?:\\b|$)` +
    `|^(?:${alternation(EPUB_TITLE_PAGE_WORDS)})$`
);

const EPUB_BACK_MATTER = new RegExp(
  `^(?:${alternation(EPUB_BACK_MATTER_PREFIXES)})(?:\\b|$)|^(?:${alternation(EPUB_ABOUT_WORDS)})$`
);

const EPUB_ACT = new RegExp(
  `^(?:(?:${alternation(EPUB_ACT_WORDS)})\\s+(?:${alternation(EPUB_ACT_NUMBERS)})` +
    `|(?:${alternation(EPUB_ACT_ORDINALS_BEFORE)})\\s+(?:${alternation(EPUB_ACT_WORDS)})` +
    `|(?:${alternation(EPUB_ACT_WORDS)}) the (?:${alternation(EPUB_ORDINAL_WORDS)})` +
    `|(?:capitulo|chapter|chapitre|capitolo) (?:the )?(?:${alternation(EPUB_ORDINAL_WORDS)}))(?:\\b|$)`
);

const EPUB_SCENE = new RegExp(
  `^(?:(?:${alternation(EPUB_SCENE_WORDS)})\\s+(?:${alternation(EPUB_SCENE_NUMBERS)})` +
    `|(?:${alternation(EPUB_SCENE_WORDS)}) (?:the )?(?:${alternation(EPUB_ORDINAL_WORDS)}))(?:\\b|$)`
);

/** "Livro Primeiro", "Parte Segunda", "Book the First", "Tomo II", "Volume 3". */
const EPUB_PART = new RegExp(
  `^(?:(?:livro|libro|book|parte|part|partie|tomo|volume|vol) (?:the )?(?:${alternation(EPUB_ORDINAL_WORDS)})` +
    `|(?:tomo|volume|vol) (?:\\d+|[ivxlcdm]+))(?:\\b|$)`
);

/**
 * The book lexicon as EPUB navigation reads it: the shared roles plus distributor pages, editors'
 * notes, plays' acts and scenes, ordinal words, and the "about" pages of exports (Wikisource,
 * Project Gutenberg).
 */
export function epubBookHeadingRole(title: string): DocumentDivisionKind | "unknown" {
  const role = bookHeadingRole(title);
  if (role !== "unknown") return role;
  const normalized = canonicalHeadingText(title);
  if (EPUB_PART.test(normalized)) return "part";
  if (EPUB_FRONT_MATTER.test(normalized)) return "frontmatter";
  if (EPUB_BACK_MATTER.test(normalized)) return "backmatter";
  if (EPUB_ACT.test(normalized)) return "chapter";
  if (EPUB_SCENE.test(normalized)) return "subsection";
  return "unknown";
}

interface EpubNavigationEntry {
  href: string;
  fragment: string | null;
  title: string;
  level: number;
  parentIndex: number | null;
  position: number;
  evidenceSource: string;
  score: number;
}

function readEpub3Navigation(
  entries: Record<string, Uint8Array>,
  navPath: string,
  opfDirectory: string
): EpubNavigationEntry[] {
  const document = parseXml(decodeRequired(entries, navPath));
  const nav =
    [...document.querySelectorAll("nav")].find((element) =>
      (element.getAttribute("epub:type") ?? element.getAttribute("type") ?? "")
        .split(/\s+/)
        .includes("toc")
    ) ?? document.querySelector("nav");
  if (!nav) return [];
  const output: EpubNavigationEntry[] = [];
  const visit = (list: Element, level: number, parentIndex: number | null) => {
    for (const item of list.children) {
      if (item.localName !== "li") continue;
      const anchor = [...item.children].find((child) => child.localName === "a");
      const nested = [...item.children].find((child) => child.localName === "ol");
      let currentParent = parentIndex;
      if (anchor) {
        const rawHref = anchor.getAttribute("href") ?? "";
        const [pathPart, fragment] = rawHref.split("#", 2);
        const href = resolveArchivePath(posix.dirname(navPath), pathPart || navPath);
        output.push({
          href,
          fragment: fragment ?? null,
          title: anchor.textContent?.replace(/\s+/g, " ").trim() ?? "",
          level,
          parentIndex,
          position: output.length,
          evidenceSource: "epub3-nav",
          score: 0.98
        });
        currentParent = output.length - 1;
      }
      if (nested) visit(nested, level + 1, currentParent);
    }
  };
  const list = nav.querySelector("ol");
  if (list) visit(list, 0, null);
  void opfDirectory;
  return output;
}

function readNcxNavigation(
  entries: Record<string, Uint8Array>,
  ncxPath: string,
  opfDirectory: string
): EpubNavigationEntry[] {
  const document = parseXml(decodeRequired(entries, ncxPath));
  const output: EpubNavigationEntry[] = [];
  const visit = (points: Element[], level: number, parentIndex: number | null) => {
    for (const point of points) {
      const src = point.querySelector("content")?.getAttribute("src") ?? "";
      const [pathPart, fragment] = src.split("#", 2);
      output.push({
        href: resolveArchivePath(posix.dirname(ncxPath), pathPart ?? ""),
        fragment: fragment ?? null,
        title: point.querySelector("navLabel text")?.textContent?.replace(/\s+/g, " ").trim() ?? "",
        level,
        parentIndex,
        position: output.length,
        evidenceSource: "epub2-ncx",
        score: 0.94
      });
      const current = output.length - 1;
      visit(
        [...point.children].filter((child) => child.localName === "navPoint"),
        level + 1,
        current
      );
    }
  };
  visit([...document.querySelectorAll("navMap > navPoint")], 0, null);
  void opfDirectory;
  return output;
}

function readSafeEpubEntries(data: Uint8Array): Record<string, Uint8Array> {
  let count = 0;
  let total = 0;
  return unzipSync(data, {
    filter: (file) => {
      count += 1;
      if (count > MAX_EPUB_ENTRIES) throw new Error("epub_entry_limit_exceeded");
      safeArchivePath(file.name);
      if (
        !Number.isSafeInteger(file.originalSize) ||
        file.originalSize < 0 ||
        file.originalSize > MAX_EPUB_ENTRY_BYTES
      )
        throw new Error("epub_entry_size_limit_exceeded");
      total += file.originalSize;
      if (!Number.isSafeInteger(total) || total > MAX_EPUB_TOTAL_BYTES)
        throw new Error("epub_total_size_limit_exceeded");
      return true;
    }
  });
}

function parseXml(value: string) {
  return new DOMParser().parseFromString(value, "text/xml");
}

function decodeRequired(entries: Record<string, Uint8Array>, path: string): string {
  const value = entries[safeArchivePath(path)];
  if (!value) throw new Error(`epub_entry_missing:${path}`);
  return new TextDecoder().decode(value);
}

function resolveArchivePath(directory: string, value: string): string {
  return safeArchivePath(
    posix.normalize(posix.join(directory === "." ? "" : directory, decodeURIComponent(value)))
  );
}

function safeArchivePath(value: string): string {
  const normalized = posix.normalize(value.replace(/\\/g, "/"));
  if (
    !normalized ||
    normalized.startsWith("/") ||
    normalized === ".." ||
    normalized.startsWith("../")
  ) {
    throw new Error("epub_path_traversal_rejected");
  }
  return normalized;
}

function stripFragment(value: string): string {
  return value.split("#", 1)[0]!;
}

function fileTitle(value: string): string {
  return posix
    .basename(stripFragment(value))
    .replace(/\.[^.]+$/, "")
    .replace(/[-_]+/g, " ")
    .trim();
}
