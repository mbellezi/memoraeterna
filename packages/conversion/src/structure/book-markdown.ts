import type { DocumentDivisionCandidate, DocumentDivisionKind } from "@app/domain";

import type { ConversionBlock } from "../types.js";
import { bookHeadingRole, isGenericChapterMarker } from "./book-roles.js";
import {
  canonicalHeadingText,
  type CanonicalMarkdownHeading,
  createCanonicalMarkdownIndex,
  foldHeadingText,
  isCanonicalWordBoundary,
  parseCanonicalMarkdownHeadings,
  parseRomanNumeral,
  stableUuid
} from "./shared.js";

interface BookMarkdownDetection {
  divisions: DocumentDivisionCandidate[];
  headingCount: number;
  rejectedCount: number;
}

interface SelectedBookHeading extends CanonicalMarkdownHeading {
  kind: DocumentDivisionKind;
  displayTitle: string;
}

export function divisionsFromBookMarkdown(
  markdown: string,
  blocks: ConversionBlock[],
  pageCount?: number
): BookMarkdownDetection {
  const headings = parseCanonicalMarkdownHeadings(markdown, blocks);
  const sessionRich =
    headings.filter((heading) => /^sess(?:ao|ão)\b/i.test(foldHeadingText(heading.title))).length >=
    8;
  const selected = sessionRich
    ? selectSessionBookHeadings(headings)
    : selectExplicitBookHeadings(headings, markdown, blocks);
  const ids = selected.map((heading) =>
    stableUuid(
      `book-markdown:${heading.markdownStart}:${canonicalHeadingText(heading.displayTitle)}`
    )
  );
  const resolved = selected.map((heading, index) => {
    let parentIndex: number | null = null;
    let level = 0;
    if (heading.kind === "chapter") {
      for (let candidate = index - 1; candidate >= 0; candidate -= 1) {
        if (selected[candidate]!.kind === "part") {
          parentIndex = candidate;
          level = 1;
          break;
        }
      }
    }
    return { heading, parentIndex, level };
  });
  const divisions = resolved.map(
    ({ heading, parentIndex, level }, index): DocumentDivisionCandidate => {
      const nextIndex = resolved.findIndex(
        (candidate, candidateIndex) => candidateIndex > index && candidate.level <= level
      );
      const next = nextIndex >= 0 ? resolved[nextIndex] : undefined;
      const end = next?.heading.markdownStart ?? markdown.length;
      const startPage = heading.block?.page;
      const nextPage = next?.heading.block?.page;
      const endPage =
        nextPage !== undefined ? Math.max(startPage ?? 1, nextPage - 1) : (pageCount ?? startPage);
      const confidence = heading.kind === "chapter" || heading.kind === "appendix" ? 0.9 : 0.82;
      return {
        id: ids[index]!,
        parentId: parentIndex === null ? null : ids[parentIndex]!,
        kind: heading.kind,
        title: heading.displayTitle,
        level,
        position: index,
        startSelector: {
          format: "pdf",
          markdownOffset: heading.markdownStart,
          ...(heading.block ? { blockId: heading.block.id } : {})
        },
        endSelector: {
          format: "pdf",
          markdownOffset: end,
          ...(next?.heading.block ? { blockId: next.heading.block.id } : {})
        },
        ...(startPage !== undefined ? { startPage } : {}),
        ...(endPage !== undefined ? { endPage } : {}),
        markdownStart: heading.markdownStart,
        markdownEnd: end,
        confidence,
        evidence: [
          {
            kind: "heading",
            source: "canonical-markdown",
            score: 0.82,
            metadata: { offset: heading.markdownStart, level: heading.markdownLevel }
          },
          ...(heading.block
            ? [
                {
                  kind: "heading-agreement",
                  source: "docling-heading",
                  score: 0.88,
                  metadata: {
                    blockId: heading.block.id,
                    ...(heading.block.page ? { page: heading.block.page } : {})
                  }
                }
              ]
            : [])
        ],
        reviewStatus: confidence >= 0.9 ? "accepted" : "proposed",
        isProcessable:
          ["chapter", "appendix"].includes(heading.kind) && end > heading.markdownStart,
        metadata: { bookHeadingHeuristic: sessionRich ? "session-chapters" : "explicit-chapters" }
      };
    }
  );
  return {
    divisions,
    headingCount: headings.length,
    rejectedCount: headings.length - selected.length
  };
}

function selectExplicitBookHeadings(
  headings: CanonicalMarkdownHeading[],
  markdown: string,
  blocks: ConversionBlock[]
): SelectedBookHeading[] {
  const roles = headings.map((heading) => bookHeadingRole(heading.title));
  const openingFrontIndex = headings.findLastIndex((heading) =>
    /^(preface|prefacio|foreword|avant propos|premessa|presentation|apresentacao|prologue|prologo|introduction|introducao|introduccion|introduzione|einleitung|explanatory note|nota ?explic\w*)$/.test(
      canonicalHeadingText(heading.title)
    )
  );
  const firstUnboundedCore = roles.findIndex(
    (role, index) => ["chapter", "part", "appendix"].includes(role) && index > openingFrontIndex
  );
  const terminalBackmatterIndex = roles.findIndex((role, index) => {
    if (role !== "backmatter" || index <= firstUnboundedCore) return false;
    const nextCore = roles.findIndex(
      (candidate, candidateIndex) =>
        candidateIndex > index && ["chapter", "part", "appendix"].includes(candidate)
    );
    const nextBackmatter = roles.findIndex(
      (candidate, candidateIndex) => candidateIndex > index && candidate === "backmatter"
    );
    return nextCore < 0 || (nextBackmatter >= 0 && nextBackmatter < nextCore);
  });
  const coreIndexes = roles.flatMap((role, index) =>
    ["chapter", "part", "appendix"].includes(role) &&
    index > openingFrontIndex &&
    (terminalBackmatterIndex < 0 || index < terminalBackmatterIndex)
      ? [index]
      : []
  );
  if (coreIndexes.length === 0) return [];
  const firstCore = coreIndexes[0]!;
  const lastChapter = coreIndexes.findLast((index) => roles[index] === "chapter") ?? -1;
  const selected: SelectedBookHeading[] = [];
  for (const [index, heading] of headings.entries()) {
    const role = roles[index]!;
    const structural =
      (["chapter", "part", "appendix"].includes(role) &&
        index > openingFrontIndex &&
        (terminalBackmatterIndex < 0 || index < terminalBackmatterIndex)) ||
      (role === "frontmatter" && index < firstCore) ||
      (role === "backmatter" && index > lastChapter);
    if (!structural) continue;
    let displayTitle = normalizeOcrBookChapterTitle(heading.title);
    if (role === "chapter" && isGenericChapterMarker(heading.title)) {
      const subtitle = headings[index + 1];
      if (
        subtitle &&
        subtitle.block?.page === heading.block?.page &&
        bookHeadingRole(subtitle.title) === "unknown" &&
        !isBookHeadingNoise(subtitle.title)
      ) {
        displayTitle = `${heading.title}: ${subtitle.title}`;
      }
    }
    selected.push({ ...heading, kind: role, displayTitle });
  }
  return supplementMissingOrdinalChapters(
    markdown,
    headings,
    supplementNumberedBookHeadings(markdown, blocks, selected)
  );
}

function supplementMissingOrdinalChapters(
  markdown: string,
  headings: CanonicalMarkdownHeading[],
  selected: SelectedBookHeading[]
): SelectedBookHeading[] {
  const numbered = selected
    .flatMap((heading) => {
      const ordinal = bookChapterOrdinal(heading.displayTitle);
      return ordinal === null || heading.kind !== "chapter" ? [] : [{ ordinal, heading }];
    })
    .toSorted((left, right) => left.heading.markdownStart - right.heading.markdownStart);
  for (let index = 0; index + 1 < numbered.length; index += 1) {
    const current = numbered[index]!;
    const next = numbered[index + 1]!;
    if (next.ordinal - current.ordinal !== 2) continue;
    const between = headings.filter(
      (heading) =>
        heading.markdownStart > current.heading.markdownStart &&
        heading.markdownStart < next.heading.markdownStart
    );
    const summaryIndex = between.findIndex((heading) =>
      /^(summary|resumo|resumen|resume)$/.test(canonicalHeadingText(heading.title))
    );
    const boundary = summaryIndex >= 0 ? between[summaryIndex + 1] : undefined;
    if (!boundary) continue;
    const missingOrdinal = current.ordinal + 1;
    const tocTitle = findRomanTocTitle(
      markdown.slice(0, current.heading.markdownStart),
      missingOrdinal
    );
    selected.push({
      ...boundary,
      kind: "chapter",
      displayTitle: tocTitle ?? `${romanNumeral(missingOrdinal)}: ${boundary.title}`
    });
  }
  return selected.toSorted((left, right) => left.markdownStart - right.markdownStart);
}

function bookChapterOrdinal(title: string): number | null {
  const normalized = canonicalHeadingText(title);
  const match =
    /^(?:(?:chapter|capitulo|chapitre|capitolo|kapitel)\s+)?(\d{1,3}|[ivxlcdm]+|[一二三四五六七八九十])(?=\s|$)/u.exec(
      normalized
    );
  if (!match?.[1]) return null;
  if (/^\d+$/.test(match[1])) return Number(match[1]);
  const cjk = "一二三四五六七八九十".indexOf(match[1]);
  if (cjk >= 0) return cjk + 1;
  return parseRomanNumeral(match[1]);
}

function romanNumeral(value: number): string {
  const numerals: Array<[number, string]> = [
    [10, "X"],
    [9, "IX"],
    [5, "V"],
    [4, "IV"],
    [1, "I"]
  ];
  let remaining = value;
  let output = "";
  for (const [amount, numeral] of numerals) {
    while (remaining >= amount) {
      output += numeral;
      remaining -= amount;
    }
  }
  return output;
}

function findRomanTocTitle(markdownPrefix: string, ordinal: number): string | undefined {
  const numeral = romanNumeral(ordinal);
  const matches = [
    ...markdownPrefix.matchAll(
      new RegExp(`^\\s*(?:#{1,6}\\s*)?${numeral}\\s*[-–—]\\s*([^\\n]{3,100})$`, "gmi")
    )
  ];
  const title = matches.at(-1)?.[1]?.replace(/\s+/g, " ").trim();
  return title ? `${numeral} - ${title}` : undefined;
}

function supplementNumberedBookHeadings(
  markdown: string,
  blocks: ConversionBlock[],
  selected: SelectedBookHeading[]
): SelectedBookHeading[] {
  const represented = new Set(
    selected.flatMap((heading) => {
      const match = /^\s*(\d{1,3})\s*[-–—:]/.exec(foldHeadingText(heading.title));
      return match?.[1] ? [Number(match[1])] : [];
    })
  );
  if (represented.size < 5) return selected;
  const numberedSelected = selected.flatMap((heading) => {
    const match = /^\s*(\d{1,3})\s*[-–—:]/.exec(foldHeadingText(heading.title));
    return match?.[1] ? [{ number: Number(match[1]), heading }] : [];
  });
  const searchIndex = createCanonicalMarkdownIndex(markdown);
  const prefix = markdown.slice(0, Math.min(markdown.length, 50_000));
  for (const match of prefix.matchAll(
    /(?:^|\s)(\d{1,3})\s*[-–—]\s*([\p{Letter}][\s\S]{2,100}?)(?=\s+\d{1,3}\s*[-–—]|\n{2}|$)/gu
  )) {
    const number = Number(match[1]);
    const title = match[2]!.replace(/\s+/g, " ").trim();
    if (represented.has(number) || title.length < 3 || title.length > 100) continue;
    const canonicalTitle = canonicalHeadingText(title);
    const lowerHeading = numberedSelected
      .filter((candidate) => candidate.number < number)
      .toSorted((left, right) => right.number - left.number)[0]?.heading;
    const upperHeading = numberedSelected
      .filter((candidate) => candidate.number > number)
      .toSorted((left, right) => left.number - right.number)[0]?.heading;
    const lowerOffset = lowerHeading?.markdownStart ?? prefix.length;
    const upperOffset = upperHeading?.markdownStart ?? markdown.length;
    const occurrences: Array<{ offset: number; standalone: boolean }> = [];
    let searchFrom = 0;
    while (searchFrom < searchIndex.text.length) {
      const canonicalMatch = searchIndex.text.indexOf(canonicalTitle, searchFrom);
      if (canonicalMatch < 0) break;
      searchFrom = canonicalMatch + canonicalTitle.length;
      if (!isCanonicalWordBoundary(searchIndex.text, canonicalMatch, canonicalTitle.length))
        continue;
      const offset = searchIndex.sourceOffsets[canonicalMatch];
      if (offset === undefined || offset <= lowerOffset || offset >= upperOffset) continue;
      const lineStart = markdown.lastIndexOf("\n", Math.max(0, offset - 1)) + 1;
      const lineEndMatch = markdown.indexOf("\n", offset);
      const lineEnd = lineEndMatch < 0 ? markdown.length : lineEndMatch;
      occurrences.push({
        offset,
        standalone: canonicalHeadingText(markdown.slice(lineStart, lineEnd)) === canonicalTitle
      });
    }
    const sourceOffset = occurrences.toSorted(
      (left, right) =>
        Number(right.standalone) - Number(left.standalone) || left.offset - right.offset
    )[0]?.offset;
    if (sourceOffset === undefined) continue;
    const lineStart = markdown.lastIndexOf("\n", Math.max(0, sourceOffset - 1)) + 1;
    const lowerPage = lowerHeading?.block?.page ?? 1;
    const upperPage = upperHeading?.block?.page ?? Number.MAX_SAFE_INTEGER;
    const block = blocks.find((candidate) => {
      const candidateTitle = canonicalHeadingText(candidate.text);
      return (
        (candidateTitle === canonicalTitle || candidateTitle.endsWith(` ${canonicalTitle}`)) &&
        candidate.page !== undefined &&
        candidate.page >= lowerPage &&
        candidate.page <= upperPage
      );
    });
    selected.push({
      title: `${number} - ${title}`,
      displayTitle: `${number} - ${title}`,
      kind: "chapter",
      markdownStart: lineStart,
      headingEnd: sourceOffset + title.length,
      markdownLevel: 2,
      ...(block ? { block } : {})
    });
    represented.add(number);
  }
  return selected.toSorted((left, right) => left.markdownStart - right.markdownStart);
}

function selectSessionBookHeadings(headings: CanonicalMarkdownHeading[]): SelectedBookHeading[] {
  const partIndexes = headings.flatMap((heading, index) =>
    bookHeadingRole(heading.title) === "part" ? [index] : []
  );
  const firstSessionIndex = headings.findIndex((heading) => isSessionHeading(heading.title));
  const contentPartIndex = partIndexes.findLast((index) => index < firstSessionIndex) ?? -1;
  const appendixIndex = headings.findIndex(
    (heading, index) => index > contentPartIndex && bookHeadingRole(heading.title) === "appendix"
  );
  const selected: SelectedBookHeading[] = [];
  const introductionIndex = headings.findLastIndex(
    (heading, index) =>
      index < contentPartIndex &&
      /^(introduction|introducao|introduccion|introduzione|einleitung)$/.test(
        canonicalHeadingText(heading.title)
      )
  );
  if (introductionIndex >= 0) {
    const heading = headings[introductionIndex]!;
    selected.push({ ...heading, kind: "frontmatter", displayTitle: heading.title });
  }
  if (contentPartIndex >= 0) {
    const heading = headings[contentPartIndex]!;
    selected.push({ ...heading, kind: "part", displayTitle: heading.title });
  }

  const end = appendixIndex >= 0 ? appendixIndex : headings.length;
  for (let index = Math.max(0, contentPartIndex + 1); index < end; index += 1) {
    const heading = headings[index]!;
    if (
      isSessionHeading(heading.title) ||
      isBookHeadingNoise(heading.title) ||
      isGenericChapterMarker(heading.title)
    )
      continue;
    const sessionMatch = /\s+sess(?:ao|ão)\b/i.exec(foldHeadingText(heading.title));
    const nextSessionIndex = headings.findIndex(
      (candidate, candidateIndex) => candidateIndex > index && isSessionHeading(candidate.title)
    );
    const nextSession = nextSessionIndex >= 0 ? headings[nextSessionIndex] : undefined;
    const page = heading.block?.page;
    const closeToSession =
      nextSession?.block?.page !== undefined &&
      page !== undefined &&
      nextSession.block.page - page >= 0 &&
      nextSession.block.page - page <= 8;
    if (!sessionMatch && !closeToSession) continue;

    const titleParts = [
      sessionMatch ? heading.title.slice(0, sessionMatch.index).trim() : heading.title
    ];
    while (index + 1 < end) {
      const following = headings[index + 1]!;
      if (
        following.block?.page !== heading.block?.page ||
        isSessionHeading(following.title) ||
        isBookHeadingNoise(following.title) ||
        isGenericChapterMarker(following.title)
      )
        break;
      titleParts.push(following.title);
      index += 1;
    }
    const displayTitle = titleParts.join(" ").replace(/\s+/g, " ").trim();
    if (canonicalHeadingText(displayTitle).length < 5) continue;
    selected.push({ ...heading, kind: "chapter", displayTitle });
  }

  if (appendixIndex >= 0) {
    const heading = headings[appendixIndex]!;
    selected.push({ ...heading, kind: "appendix", displayTitle: heading.title });
  }
  const aboutIndex = headings.findIndex(
    (heading, index) => index > appendixIndex && bookHeadingRole(heading.title) === "backmatter"
  );
  if (aboutIndex >= 0) {
    const heading = headings[aboutIndex]!;
    selected.push({ ...heading, kind: "backmatter", displayTitle: heading.title });
  }
  return selected.toSorted((left, right) => left.markdownStart - right.markdownStart);
}

function isSessionHeading(title: string): boolean {
  return /^sess(?:ao|ão)\b/i.test(foldHeadingText(title));
}

function normalizeOcrBookChapterTitle(title: string): string {
  const unicode = /^((?:chapter|cap[ií]tulo|chapitre|capitolo|kapitel)\s*)([Ⅰ-Ⅻ]+)[ivx]?$/iu.exec(
    title.trim()
  );
  if (unicode?.[1] && unicode[2]) return `${unicode[1].trim()} ${unicode[2].normalize("NFKC")}`;
  const concatenated =
    /^((?:chapter|cap[ií]tulo|chapitre|capitolo|kapitel))\s*([ivxlcdm]+|\d{1,3})$/iu.exec(
      title.trim()
    );
  return concatenated?.[1] && concatenated[2] ? `${concatenated[1]} ${concatenated[2]}` : title;
}

function isBookHeadingNoise(title: string): boolean {
  const normalized = canonicalHeadingText(title);
  return (
    normalized.length < 2 ||
    /^\d{1,2}h\d{0,2}\b/.test(normalized) ||
    /^\(.+\)$/.test(title.trim()) ||
    /^[qa]\s*:/i.test(title.trim()) ||
    /^_{3,}$/.test(title.trim()) ||
    /^(contents?|conteudo|sumario)$/.test(normalized)
  );
}
