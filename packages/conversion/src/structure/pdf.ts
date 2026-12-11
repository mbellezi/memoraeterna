import { stripControlCharacters, type DocumentDivisionCandidate } from "@app/domain";
import { getDocument, type PDFDocumentProxy } from "pdfjs-dist/legacy/build/pdf.mjs";

import type { ConversionBlock, MarkdownConversionResult } from "../types.js";
import { classifyBookHierarchyEntries, isGenericChapterMarker } from "./book-roles.js";
import {
  analyzePaperMarkdown,
  finalizePaperDivisions,
  PAPER_UNIT_POLICY,
  type PaperUnitPolicy
} from "./paper.js";
import { paperNodesFromOutline } from "./paper-outline.js";
import { detectPdfBookStructure } from "./pdf-book.js";
import {
  averageConfidence,
  type CanonicalMarkdownHeading,
  classifyDivision,
  divisionsFromBlocks,
  isDefaultProcessable,
  isHeadingBlock,
  parseCanonicalMarkdownHeadings,
  type PdfNavigation,
  type PdfOutlineEntry,
  stableUuid,
  type StructureDetectionInput,
  type StructureDetectionResult
} from "./shared.js";

/** Papers have their own detector version; periodicals and other PDFs keep v6. */
export const PAPER_PDF_DETECTOR_VERSION = "pdf-paper-outline-markdown-v7";

export async function detectPdfStructure(
  conversion: MarkdownConversionResult,
  documentKind: StructureDetectionInput["documentKind"] = "other",
  data?: Uint8Array,
  sourcePath?: string
): Promise<StructureDetectionResult> {
  if (documentKind === "book") {
    let navigation: PdfNavigation | null = null;
    if (data?.byteLength || sourcePath) {
      try {
        navigation = await readPdfNavigation(sourcePath ?? data!);
      } catch {
        navigation = null;
      }
    }
    return detectPdfBookStructure(conversion, navigation);
  }
  let native: Awaited<ReturnType<typeof readPdfNavigation>> | null = null;
  if (data?.byteLength || sourcePath) {
    try {
      native = await readPdfNavigation(sourcePath ?? data!);
    } catch {
      native = null;
    }
  }
  if (documentKind === "paper") return detectPaperPdfStructure(conversion, native);
  const headingBlocks = conversion.blocks.filter(isHeadingBlock);
  const doclingDivisions = divisionsFromBlocks(
    headingBlocks,
    conversion.markdown.length,
    documentKind,
    "docling-heading"
  );
  const divisions = native?.outline.length
    ? divisionsFromPdfOutline(
        native.outline,
        native.pageCount,
        native.pageLabels,
        headingBlocks,
        conversion.markdown,
        documentKind
      )
    : doclingDivisions;
  const warnings = divisions.length === 0 ? ["structure.pdf.noReliableDivisions"] : [];
  return {
    format: "pdf",
    detectorVersion: "pdf-outline-canonical-markdown-v6",
    overallConfidence: native?.outline.length
      ? 0.88
      : divisions.length > 0
        ? averageConfidence(divisions)
        : 0.2,
    divisions,
    warnings,
    metadata: {
      blockCount: conversion.blocks.length,
      headingCount: headingBlocks.length,
      outlineCount: native?.outline.length ?? 0,
      pageCount: native?.pageCount ?? conversion.documentStructure?.pageCount,
      pageLabels: native?.pageLabels ?? []
    }
  };
}

/**
 * A paper: its outline when the outline is its structure (completed from the Markdown headings),
 * else its Markdown headings; units follow `PAPER_UNIT_POLICY`.
 */
export function detectPaperPdfStructure(
  conversion: MarkdownConversionResult,
  native: PdfNavigation | null,
  policy: PaperUnitPolicy = PAPER_UNIT_POLICY
): StructureDetectionResult {
  const headingBlocks = conversion.blocks.filter(isHeadingBlock);
  const markdown = conversion.markdown;
  const analysis = analyzePaperMarkdown(markdown, headingBlocks);
  const outline = native?.outline.length
    ? paperNodesFromOutline(
        native.outline,
        native.pageLabels,
        markdown,
        conversion.blocks,
        analysis
      )
    : null;
  const pageCount = native?.pageCount ?? conversion.documentStructure?.pageCount;
  const divisions = finalizePaperDivisions(outline?.nodes ?? analysis.nodes, {
    markdown,
    selectorFormat: "pdf",
    policy,
    language: analysis.language,
    // Text the Markdown path dropped before the body is covered on both paths; an outline places
    // the rest, so there only the text before its first division.
    ...(analysis.coverFrom !== undefined &&
    (!outline || outline.nodes.every((node) => analysis.coverFrom! < node.start))
      ? { coverFrom: analysis.coverFrom }
      : {}),
    ...(pageCount !== undefined ? { pageCount } : {}),
    ...(native?.pageLabels.length ? { pageLabels: native.pageLabels } : {})
  });
  const warnings = [
    ...(divisions.length === 0 ? ["structure.pdf.noReliableDivisions"] : []),
    ...(outline?.debris ? ["structure.pdf.outlineDebrisDropped"] : []),
    ...(native?.outline.length && !outline ? ["structure.pdf.outlineNotPrinted"] : [])
  ];
  return {
    format: "pdf",
    detectorVersion: PAPER_PDF_DETECTOR_VERSION,
    overallConfidence: outline ? 0.88 : divisions.length > 0 ? averageConfidence(divisions) : 0.2,
    divisions,
    warnings,
    metadata: {
      blockCount: conversion.blocks.length,
      headingCount: headingBlocks.length,
      markdownHeadingCount: analysis.headings.length,
      rejectedMarkdownHeadingCount: analysis.rejectedCount,
      outlineCount: native?.outline.length ?? 0,
      outlineUsed: outline !== null,
      outlineDebrisCount: outline?.debris ?? 0,
      unitPolicy: policy,
      pageCount,
      pageLabels: native?.pageLabels ?? []
    }
  };
}

export async function readPdfPageCount(input: Uint8Array | string): Promise<number> {
  const loadingTask = createPdfLoadingTask(input);
  const document = await loadingTask.promise;
  try {
    return document.numPages;
  } finally {
    await loadingTask.destroy();
  }
}

async function readPdfNavigation(input: Uint8Array | string) {
  const loadingTask = createPdfLoadingTask(input);
  const document = await loadingTask.promise;
  try {
    const [outline, pageLabels] = await Promise.all([
      document.getOutline(),
      document.getPageLabels()
    ]);
    const flattened: PdfOutlineEntry[] = [];
    const visit = async (
      items: Awaited<ReturnType<PDFDocumentProxy["getOutline"]>>,
      level: number,
      parentIndex: number | null
    ) => {
      for (const item of items) {
        const page = await resolvePdfDestinationPage(document, item.dest);
        // Outline titles are UTF-16 strings that producers often NUL pad.
        const title = stripControlCharacters(item.title).trim();
        let currentParent = parentIndex;
        if (page !== null && title) {
          flattened.push({
            title,
            page,
            level,
            parentIndex,
            position: flattened.length
          });
          currentParent = flattened.length - 1;
        }
        if (item.items.length > 0) await visit(item.items, level + 1, currentParent);
      }
    };
    await visit(outline, 0, null);
    return {
      outline: flattened,
      pageLabels: (pageLabels ?? []).map(stripControlCharacters),
      pageCount: document.numPages
    };
  } finally {
    await loadingTask.destroy();
  }
}

function createPdfLoadingTask(input: Uint8Array | string) {
  return getDocument(
    typeof input === "string"
      ? { url: input, useSystemFonts: false }
      : { data: new Uint8Array(input), useSystemFonts: false }
  );
}

async function resolvePdfDestinationPage(
  document: PDFDocumentProxy,
  destination: string | unknown[] | null
): Promise<number | null> {
  const resolved =
    typeof destination === "string" ? await document.getDestination(destination) : destination;
  const reference = resolved?.[0];
  if (typeof reference === "number") return reference + 1;
  if (reference && typeof reference === "object" && "num" in reference && "gen" in reference) {
    return (await document.getPageIndex(reference as { num: number; gen: number })) + 1;
  }
  return null;
}

function divisionsFromPdfOutline(
  outline: PdfOutlineEntry[],
  pageCount: number,
  pageLabels: string[],
  blocks: ConversionBlock[],
  markdown: string,
  documentKind: StructureDetectionInput["documentKind"]
): DocumentDivisionCandidate[] {
  const ids = outline.map((entry) =>
    stableUuid(`pdf-outline:${entry.page}:${entry.title}:${entry.position}`)
  );
  const headingAnchors = parseCanonicalMarkdownHeadings(markdown, blocks);
  const kinds =
    documentKind === "book"
      ? classifyBookHierarchyEntries(outline)
      : outline.map((entry) => classifyDivision(entry.title, documentKind, entry.level));
  const starts = outline.map((entry) =>
    resolvePdfOutlineMarkdownStart(entry, headingAnchors, markdown.length)
  );
  return outline.map((entry, index) => {
    const start = starts[index]!;
    const nextIndex = outline.findIndex(
      (candidate, candidateIndex) =>
        candidateIndex > index && candidate.level <= entry.level && starts[candidateIndex]! > start
    );
    const nextPage = nextIndex >= 0 ? outline[nextIndex]!.page : undefined;
    const matchingHeading = findMatchingPdfHeading(entry, headingAnchors);
    const followingOffset = nextIndex >= 0 ? starts[nextIndex] : undefined;
    const end =
      followingOffset !== undefined && followingOffset > start ? followingOffset : markdown.length;
    const score = matchingHeading ? 0.97 : 0.86;
    const kind = kinds[index]!;
    const hasChildren = outline.some((candidate) => candidate.parentIndex === index);
    const isProcessable =
      documentKind === "book"
        ? ["chapter", "appendix"].includes(kind) && end > start
        : documentKind === "paper"
          ? entry.level > 0 && !hasChildren && end > start
          : isDefaultProcessable(kind, entry.level) && end > start;
    return {
      id: ids[index]!,
      parentId: entry.parentIndex === null ? null : (ids[entry.parentIndex] ?? null),
      kind,
      title: entry.title,
      level: entry.level,
      position: entry.position,
      startSelector: {
        format: "pdf",
        page: entry.page,
        ...(pageLabels[entry.page - 1] ? { pageLabel: pageLabels[entry.page - 1] } : {}),
        bookmark: entry.title,
        ...(matchingHeading?.block ? { blockId: matchingHeading.block.id } : {}),
        markdownOffset: start
      },
      endSelector: {
        format: "pdf",
        page: nextPage ? nextPage - 1 : pageCount,
        ...(pageLabels[(nextPage ? nextPage - 1 : pageCount) - 1]
          ? { pageLabel: pageLabels[(nextPage ? nextPage - 1 : pageCount) - 1] }
          : {}),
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
        ...(matchingHeading
          ? [
              {
                kind: "heading-agreement",
                source: "canonical-markdown",
                score: 0.97,
                metadata: {
                  markdownOffset: matchingHeading.markdownStart,
                  ...(matchingHeading.block
                    ? { blockId: matchingHeading.block.id, page: matchingHeading.block.page }
                    : {})
                }
              }
            ]
          : [])
      ],
      reviewStatus: score >= 0.9 ? "accepted" : "proposed",
      isProcessable,
      metadata: {}
    } satisfies DocumentDivisionCandidate;
  });
}

function findMatchingPdfHeading(
  entry: PdfOutlineEntry,
  headings: CanonicalMarkdownHeading[]
): CanonicalMarkdownHeading | undefined {
  const candidates = headings.filter((heading, index) => {
    if (similarTitle(heading.title, entry.title)) return true;
    const next = headings[index + 1];
    return (
      next !== undefined &&
      isGenericChapterMarker(heading.title) &&
      heading.block?.page === next.block?.page &&
      similarTitle(`${heading.title} ${next.title}`, entry.title)
    );
  });
  return candidates.toSorted((left, right) => {
    const leftDistance =
      left.block?.page === undefined
        ? Number.MAX_SAFE_INTEGER
        : Math.abs(left.block.page - entry.page);
    const rightDistance =
      right.block?.page === undefined
        ? Number.MAX_SAFE_INTEGER
        : Math.abs(right.block.page - entry.page);
    return leftDistance - rightDistance || left.markdownStart - right.markdownStart;
  })[0];
}

function resolvePdfOutlineMarkdownStart(
  entry: PdfOutlineEntry,
  headings: CanonicalMarkdownHeading[],
  markdownLength: number
): number {
  const matching = findMatchingPdfHeading(entry, headings);
  if (matching) return matching.markdownStart;
  const onOrAfterPage = headings.find(
    (heading) => heading.block?.page !== undefined && heading.block.page >= entry.page
  );
  if (onOrAfterPage) return onOrAfterPage.markdownStart;
  const preceding = headings.findLast(
    (heading) => heading.block?.page !== undefined && heading.block.page <= entry.page
  );
  return preceding?.markdownStart ?? markdownLength;
}

function similarTitle(left: string, right: string): boolean {
  const normalize = (value: string) =>
    value
      .normalize("NFD")
      .replace(/\p{Diacritic}/gu, "")
      .replace(/\W+/g, " ")
      .trim()
      .toLowerCase();
  const a = normalize(left);
  const b = normalize(right);
  return a === b || (a.length > 5 && b.length > 5 && (a.includes(b) || b.includes(a)));
}
