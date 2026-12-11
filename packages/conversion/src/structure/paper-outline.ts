/**
 * A paper's PDF outline read as its structure when it IS structure. Export debris is dropped (the
 * book detector's test), an outline whose one unlabelled top entry is the paper's title (the other
 * top entries being labels) gives its children as the sections, the labels nested under an
 * abstract and the author biographies nested under the references are dropped, entries are
 * located on the printed headings in document order, unlabelled entries before an Introduction
 * that no body prose precedes are dropped (the title and its translation), and the matter the
 * outline leaves out (abstract, acknowledgements, declarations, references, appendices) is
 * completed from the Markdown headings where that splits no outline section. An outline most of
 * whose entries are not printed (anchors a typesetting class writes) is not used: the Markdown
 * headings are.
 */
import type { ConversionBlock } from "../types.js";
import { readPaperHeadingTitle, repairSplitAccents, type PaperRole } from "./paper-lexicon.js";
import {
  decodeEntities,
  frontMatterEnd,
  hasProseEvidence,
  PAPER_LIMITS,
  type PaperHeading,
  type PaperMarkdownAnalysis,
  type PaperNode
} from "./paper.js";
import { isPdfOutlineDebris } from "./pdf-book.js";
import { foldHeadingText, stableUuid, type PdfOutlineEntry } from "./shared.js";

interface OutlineItem {
  entry: PdfOutlineEntry;
  title: string;
  role: PaperRole;
  numbered: boolean;
  parent: OutlineItem | null;
  children: OutlineItem[];
  dropped: boolean;
}

export interface PaperOutlineResult {
  nodes: PaperNode[];
  debris: number;
}

/** Null when the outline is not the paper's structure (too few entries printed in the text). */
export function paperNodesFromOutline(
  outline: PdfOutlineEntry[],
  pageLabels: string[],
  markdown: string,
  blocks: ConversionBlock[],
  analysis: PaperMarkdownAnalysis
): PaperOutlineResult | null {
  const limited = outline.slice(0, PAPER_LIMITS.maxOutlineEntries);
  const isDebris = (entry: PdfOutlineEntry) => isPdfOutlineDebris(entry, pageLabels);
  const debris = limited.filter(isDebris).length;
  const items = buildTree(limited, isDebris);
  pruneTree(items);
  const kept = flatten(items);
  if (kept.length < PAPER_LIMITS.outlineMinimumEntries) return null;

  const placed = dropTitleEntries(
    placeEntries(kept, markdown, blocks, analysis.headings),
    markdown
  );
  const printed = placed.filter((item) => item.match !== "page").length;
  if (
    placed.length < PAPER_LIMITS.outlineMinimumEntries ||
    printed < placed.length * PAPER_LIMITS.outlineMinimumPrintedShare
  )
    return null;

  const nodes: PaperNode[] = placed.map(({ item, start, headingEnd, heading, match }) => {
    const entry = item.entry;
    const pageLabel = pageLabels[entry.page - 1];
    const score = match === "heading" ? 0.97 : 0.86;
    return {
      id: stableUuid(`pdf-outline:${entry.page}:${entry.title}:${entry.position}`),
      title: item.title,
      start,
      headingEnd,
      level: depthOf(item),
      role: item.role,
      page: entry.page,
      ...(heading?.block ? { block: heading.block } : {}),
      ...(heading ? { headingIndex: heading.index } : {}),
      confidence: score,
      evidence: [
        {
          kind: "native-outline",
          source: "pdfjs-outline",
          score: 0.86,
          metadata: { page: entry.page, ...(pageLabel ? { pageLabel } : {}) }
        },
        ...(match !== "page"
          ? [
              {
                kind: "heading-agreement",
                source: match === "heading" ? "canonical-markdown" : "markdown-line",
                score,
                metadata: {
                  markdownOffset: start,
                  ...(heading?.block ? { blockId: heading.block.id, page: heading.block.page } : {})
                }
              }
            ]
          : [])
      ],
      metadata: { outlineLevel: entry.level },
      startSelector: {
        format: "pdf",
        page: entry.page,
        ...(pageLabel ? { pageLabel } : {}),
        bookmark: entry.title,
        ...(heading?.block ? { blockId: heading.block.id } : {}),
        markdownOffset: start
      }
    };
  });
  return { nodes: [...nodes, ...completion(nodes, placed, analysis)], debris };
}

function buildTree(entries: PdfOutlineEntry[], isDebris: (entry: PdfOutlineEntry) => boolean) {
  const byPosition = new Map<number, OutlineItem>();
  const items: OutlineItem[] = [];
  for (const entry of entries) {
    const read = readPaperHeadingTitle(
      repairSplitAccents(decodeEntities(entry.title.slice(0, PAPER_LIMITS.maxHeadingLength)))
        .replace(/\s+/g, " ")
        .trim()
    );
    const title = read.title;
    const parent = entry.parentIndex === null ? null : (byPosition.get(entry.parentIndex) ?? null);
    const item: OutlineItem = {
      entry,
      title,
      role: read.role,
      numbered: /^\s*(?:\d{1,3}(?:\.\d{1,3})*[.)]?|(?:[ivxlcdm]{1,6}|[a-z])[.)])\s/i.test(title),
      parent,
      children: [],
      // Debris is dropped alone: its children move up to its parent.
      dropped: isDebris(entry) || title === ""
    };
    parent?.children.push(item);
    byPosition.set(entry.position, item);
    items.push(item);
  }
  return items;
}

function depthOf(item: OutlineItem): number {
  let depth = 0;
  for (let parent = liveParent(item); parent; parent = liveParent(parent)) depth += 1;
  return depth;
}

function liveParent(item: OutlineItem): OutlineItem | null {
  let parent = item.parent;
  while (parent?.dropped) parent = parent.parent;
  return parent;
}

function dropSubtree(item: OutlineItem): void {
  item.dropped = true;
  for (const child of item.children) dropSubtree(child);
}

function pruneTree(items: OutlineItem[]): void {
  for (const item of items) {
    // An abstract's children are the labels of a structured abstract; the references' unknown
    // children are author biographies or anchors; metadata (author details, ORCID, the
    // publisher's note) is never a division. A contents entry is dropped alone, as the Markdown
    // path drops a contents heading: its text joins the unit before it.
    if (item.role.role === "toc") item.dropped = true;
    if (item.role.abstract) for (const child of item.children) dropSubtree(child);
    if (item.role.role === "backmatter")
      for (const child of item.children) if (child.role.role === "unknown") dropSubtree(child);
    if (item.role.role === "metadata") dropSubtree(item);
  }
  // The one top entry that is no label, with children, among top entries that are all labels
  // (front or back matter, appendices), is the paper's title over its sections.
  const roots = items.filter((item) => !item.dropped && liveParent(item) === null);
  const unlabelled = roots.filter((item) => item.role.role === "unknown");
  const title = unlabelled[0];
  if (
    unlabelled.length === 1 &&
    title !== undefined &&
    isTitleLike(title) &&
    title.children.length > 0 &&
    roots.every(
      (item) => item === title || ["frontmatter", "backmatter", "appendix"].includes(item.role.role)
    )
  )
    title.dropped = true;
}

/**
 * Before an Introduction that no body prose precedes, top entries that are no label are the
 * title (and its translation). An Introduction after an entry with prose under it (up to the next
 * printed heading; the first entry, the title, aside) is not the opening: the paper's thematic
 * sections come first, and stay.
 */
function dropTitleEntries(placed: PlacedEntry[], markdown: string): PlacedEntry[] {
  let opening = -1;
  for (const [index, entry] of placed.entries()) {
    if (entry.item.role.opening) {
      opening = index;
      break;
    }
    const role = entry.item.role.role;
    const end = Math.min(
      entry.heading?.bodyEnd ?? markdown.length,
      placed[index + 1]?.start ?? markdown.length
    );
    // Front matter printed as text (an abstract, keywords) is no body: count from after it.
    const from = frontMatterEnd(markdown, entry.headingEnd, end) ?? entry.headingEnd;
    if (from === entry.headingEnd && index === 0 && isTitleLike(entry.item)) continue;
    if ((role === "unknown" || role === "core") && hasProseEvidence(markdown, from, end))
      return placed;
  }
  if (opening < 0) return placed;
  for (const entry of placed.slice(0, opening))
    if (isTitleLike(entry.item) && liveParent(entry.item) === null) entry.item.dropped = true;
  return placed.filter((entry) => !entry.item.dropped);
}

function isTitleLike(item: OutlineItem): boolean {
  return item.role.role === "unknown" && !item.numbered;
}

function flatten(items: OutlineItem[]): OutlineItem[] {
  return items.filter((item) => !item.dropped);
}

interface PlacedEntry {
  item: OutlineItem;
  start: number;
  headingEnd: number;
  heading?: PaperHeading;
  match: "heading" | "line" | "page";
}

function comparable(value: string): string {
  return foldHeadingText(decodeEntities(value))
    .replace(/^\s*(?:\d{1,3}(?:\s*\.\s*\d{1,3})*|[ivxlcdm]{1,6}|[a-z])(?:\s*[.):])?\s+/i, "")
    .replace(/[^\p{Letter}\p{Number}]+/gu, " ")
    .trim();
}

function similar(left: string, right: string): boolean {
  if (!left || !right) return false;
  if (left === right) return true;
  if (left.replace(/ /g, "") === right.replace(/ /g, "")) return true;
  const minimum = PAPER_LIMITS.outlineContainedTitleLength;
  return (
    left.length > minimum &&
    right.length > minimum &&
    (left.includes(right) || right.includes(left))
  );
}

/**
 * Locates each entry, in order, on the first printed heading after the previous entry's (the
 * nearest to its page among those in a window), else on a plain line that prints its title, else
 * at its page (never past the printed heading of one of the next entries). An entry printed as a
 * plain line whose title a later heading repeats stays at its line when a heading of one of the
 * next entries comes between the two. An entry that cannot be placed after the previous one is
 * dropped.
 */
function placeEntries(
  items: OutlineItem[],
  markdown: string,
  blocks: ConversionBlock[],
  headings: PaperHeading[]
): PlacedEntry[] {
  const headingTitles = headings.map((heading) => comparable(heading.title.slice(0, 400)));
  const wantedTitles = items.map((item) => comparable(item.title));
  let lines: Array<{ start: number; end: number; text: string }> | undefined;
  const placed: PlacedEntry[] = [];
  let headingCursor = 0;
  let offsetCursor = -1;
  let lineCursor = 0;
  const pageBlocks = new Map<number, ConversionBlock[]>();
  for (const block of blocks) {
    if (block.page === undefined) continue;
    const list = pageBlocks.get(block.page) ?? [];
    list.push(block);
    pageBlocks.set(block.page, list);
  }
  const pageStarts = new Map<number, number[]>();
  for (const [page, list] of pageBlocks) {
    list.sort((left, right) => left.markdownStart - right.markdownStart);
    pageStarts.set(
      page,
      list.map((block) => block.markdownStart)
    );
  }
  // The block of the page that prints the entry's title, between the cursor and the bound.
  const printedOnPage = (page: number, wanted: string, after: number, bound: number) => {
    if (wanted.length < PAPER_LIMITS.outlineLineMinimumCharacters) return undefined;
    const list = pageBlocks.get(page) ?? [];
    const starts = pageStarts.get(page) ?? [];
    let index = firstIndexAfter(starts, after);
    const limit = Math.min(list.length, index + PAPER_LIMITS.outlineLineWindow);
    for (; index < limit; index += 1) {
      const block = list[index]!;
      if (block.markdownStart >= bound) return undefined;
      const text = comparable(block.text.slice(0, 400));
      if (similar(text, wanted) || text.startsWith(wanted)) return block.markdownStart;
    }
    return undefined;
  };
  const nextPrintedStart = (from: number, headingFrom: number, after: number) => {
    let bound = Number.POSITIVE_INFINITY;
    const last = Math.min(items.length, from + PAPER_LIMITS.outlinePageBoundEntries);
    for (let position = from; position < last; position += 1) {
      const wanted = wantedTitles[position]!;
      const limit = Math.min(headings.length, headingFrom + PAPER_LIMITS.outlineHeadingWindow);
      for (let index = headingFrom; index < limit; index += 1) {
        const heading = headings[index]!;
        if (heading.markdownStart > after && similar(headingTitles[index]!, wanted)) {
          bound = Math.min(bound, heading.markdownStart);
          break;
        }
      }
    }
    return bound;
  };
  // The printed heading nearest to the entry's page among those in the window.
  const headingFor = (position: number) => {
    const page = items[position]!.entry.page;
    const wanted = wantedTitles[position]!;
    let best: PaperHeading | undefined;
    let bestDistance = Number.POSITIVE_INFINITY;
    const limit = Math.min(headings.length, headingCursor + PAPER_LIMITS.outlineHeadingWindow);
    for (let index = headingCursor; index < limit; index += 1) {
      const heading = headings[index]!;
      if (heading.markdownStart <= offsetCursor || !similar(headingTitles[index]!, wanted))
        continue;
      const headingPage = heading.block?.page;
      const distance = headingPage === undefined ? 1_000 : Math.abs(headingPage - page);
      if (distance < bestDistance) {
        best = heading;
        bestDistance = distance;
      }
      if (distance === 0) break;
    }
    return best;
  };
  // The first line after the cursor and before `before` that prints a title (a plain line only,
  // no heading line, when `plain`).
  const lineFor = (wanted: string, before: number, plain: boolean) => {
    if (wanted.length < PAPER_LIMITS.outlineLineMinimumCharacters) return undefined;
    lines ??= lineIndex(markdown);
    while (lineCursor < lines.length && lines[lineCursor]!.start <= offsetCursor) lineCursor += 1;
    const lineLimit = Math.min(lines.length, lineCursor + PAPER_LIMITS.outlineLineWindow);
    for (let index = lineCursor; index < lineLimit; index += 1) {
      const line = lines[index]!;
      if (line.start >= before) return undefined;
      if (line.text.startsWith(wanted) && !(plain && markdown[line.start] === "#")) return line;
    }
    return undefined;
  };
  // Whether a heading of one of the next entries lies in `(from, to)`.
  const nextEntryBetween = (position: number, from: number, to: number) => {
    const last = Math.min(items.length, position + 1 + PAPER_LIMITS.outlinePageBoundEntries);
    const limit = Math.min(headings.length, headingCursor + PAPER_LIMITS.outlineHeadingWindow);
    for (let next = position + 1; next < last; next += 1)
      for (let index = headingCursor; index < limit; index += 1) {
        const heading = headings[index]!;
        if (heading.markdownStart >= to) break;
        if (heading.markdownStart > from && similar(headingTitles[index]!, wantedTitles[next]!))
          return true;
      }
    return false;
  };
  for (const [position, item] of items.entries()) {
    const wanted = wantedTitles[position]!;
    let best = headingFor(position);
    // An entry printed as a plain line whose title a later heading repeats: the heading is not
    // its own when one of the next entries' headings comes between them.
    if (best) {
      const line = lineFor(wanted, best.markdownStart, true);
      if (line && nextEntryBetween(position, line.start, best.markdownStart)) best = undefined;
    }
    let entry: PlacedEntry | undefined;
    if (best) {
      entry = {
        item,
        start: best.markdownStart,
        headingEnd: best.headingEnd,
        heading: best,
        match: "heading"
      };
      headingCursor = best.index + 1;
    } else {
      const line = lineFor(wanted, Number.POSITIVE_INFINITY, false);
      if (line) entry = { item, start: line.start, headingEnd: line.end, match: "line" };
      if (!entry) {
        // At its page, but never past the printed heading of one of the next entries.
        // At the block that prints its title on that page, else at the page's first block.
        const bound = nextPrintedStart(position + 1, headingCursor, offsetCursor);
        const blockStart =
          printedOnPage(item.entry.page, wanted, offsetCursor, bound) ??
          firstStartAfter(pageStarts.get(item.entry.page) ?? [], offsetCursor);
        if (blockStart !== undefined && blockStart < bound) {
          const start = lineStartOf(markdown, blockStart);
          if (start > offsetCursor) entry = { item, start, headingEnd: start, match: "page" };
        }
      }
    }
    if (!entry || entry.start <= offsetCursor) {
      item.dropped = true;
      continue;
    }
    placed.push(entry);
    offsetCursor = entry.start;
  }
  return placed;
}

function lineIndex(markdown: string): Array<{ start: number; end: number; text: string }> {
  const lines: Array<{ start: number; end: number; text: string }> = [];
  for (let start = 0; start < markdown.length;) {
    let end = markdown.indexOf("\n", start);
    if (end < 0) end = markdown.length;
    if (end > start) {
      const text = comparable(
        markdown.slice(start, Math.min(end, start + 200)).replace(/^#+\s*/, "")
      );
      if (text) lines.push({ start, end, text });
    }
    start = end + 1;
  }
  return lines;
}

function firstIndexAfter(sorted: number[], after: number): number {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (sorted[middle]! > after) high = middle;
    else low = middle + 1;
  }
  return low;
}

function firstStartAfter(sorted: number[], after: number): number | undefined {
  return sorted[firstIndexAfter(sorted, after)];
}

function lineStartOf(markdown: string, offset: number): number {
  const previous = markdown.lastIndexOf("\n", Math.max(0, offset - 1));
  return previous < 0 ? 0 : previous + 1;
}

/**
 * Markdown headings the outline leaves out and a reader expects: front matter (an abstract), back
 * matter (acknowledgements, declarations, references) and appendices, at the top level. Never
 * inside an outline section that has subsections after the heading: a top-level division there
 * would cut the section from its own subsections (its text stays the section's).
 */
function completion(
  outlineNodes: PaperNode[],
  placed: PlacedEntry[],
  analysis: PaperMarkdownAnalysis
): PaperNode[] {
  const usedHeadings = new Set(
    placed.map((entry) => entry.heading?.index).filter((index) => index !== undefined)
  );
  const starts = new Set(outlineNodes.map((node) => node.start));
  // Appendices the outline lists are its own; the Markdown's lettered lines may be table titles.
  const outlineHasAppendix = outlineNodes.some((node) => node.role.role === "appendix");
  const titles = new Set(outlineNodes.map((node) => comparable(node.title)));
  const ordered = outlineNodes.toSorted((left, right) => left.start - right.start);
  const splitsSection = (start: number) => {
    for (const node of ordered) {
      if (node.start <= start) continue;
      if (node.level === 0) return false;
      return true;
    }
    return false;
  };
  return analysis.nodes
    .filter(
      (node) =>
        node.headingIndex !== undefined &&
        !usedHeadings.has(node.headingIndex) &&
        !starts.has(node.start) &&
        !titles.has(comparable(node.title)) &&
        !splitsSection(node.start) &&
        (["frontmatter", "backmatter"].includes(node.role.role) ||
          (!outlineHasAppendix && (node.role.role === "appendix" || node.kind === "appendix")))
    )
    .map((node) => ({
      ...node,
      level: 0,
      confidence: Math.min(node.confidence, PAPER_LIMITS.completionConfidence),
      metadata: { ...node.metadata, completedFrom: "markdown-heading" }
    }));
}
