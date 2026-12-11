/**
 * The pages of a Markdown's offsets, read from the conversion's blocks by their text.
 *
 * A converter's block offsets cannot be trusted as positions in the Markdown: the Docling sidecar
 * places each block with `markdown.find(text, cursor)` and, when a text is not found verbatim (page
 * furniture the Markdown leaves out, spacing or escapes the export changed), puts it at the cursor
 * and moves the cursor past it; one miss or one later duplicate shifts every block after it. The
 * detectors never read those offsets for pages (they match a heading to its block by text), so the
 * structure reading and the chunks (`chunking.ts`) must not either: here each block is found again
 * in the Markdown by its letters and digits, the blocks kept in reading order, and only the blocks
 * found give pages. A block without text (a run a stored draft kept, already placed this way) is
 * taken as it is. Pure.
 */
import type { EvidenceBlock } from "./proposal.js";

/** Furniture the Markdown export leaves out: never searched. */
const FURNITURE = new Set(["page_header", "page_footer"]);
/** A text shorter than this ("iii", "12") is not searched: it occurs everywhere. */
const MIN_KEY = 4;
/** A text found more often than this is left out: it cannot say where it is. */
const MAX_OCCURRENCES = 16;
/** The prefix and suffix a long block is found by (its middle may differ: hyphens, formulas). */
const LONG_KEY = 96;
const TAIL_KEY = 48;

/** The letters and digits of a text, lowercased, with the offset each comes from. */
function squash(text: string): { key: string; at: number[] } {
  let key = "";
  const at: number[] = [];
  for (const match of text.matchAll(/[\p{L}\p{N}]/gu)) {
    const lower = match[0].toLowerCase();
    key += lower;
    for (let index = 0; index < lower.length; index += 1) at.push(match.index);
  }
  return { key, at };
}

/**
 * Where the Markdown line of an offset starts when only marks come before it on the line (`## `,
 * `**`, `> `, `- `): a heading's line is on its block's page from its first character.
 */
function lineStart(markdown: string, offset: number): number {
  let start = offset;
  while (start > 0 && markdown[start - 1] !== "\n" && !/[\p{L}\p{N}]/u.test(markdown[start - 1]!))
    start -= 1;
  return start > 0 && markdown[start - 1] !== "\n" ? offset : start;
}

/** A place a block's text is found at, in the squashed Markdown. */
interface Candidate {
  block: number;
  first: number;
  last: number;
  weight: number;
}

/**
 * Where a squashed text occurs in the squashed Markdown (its first and last letter), or null when
 * it occurs more than `MAX_OCCURRENCES` times.
 */
function occurrences(target: string, text: string): Array<{ first: number; last: number }> | null {
  const key = text.length <= LONG_KEY ? text : text.slice(0, LONG_KEY);
  const found: Array<{ first: number; last: number }> = [];
  for (let at = target.indexOf(key); at >= 0; at = target.indexOf(key, at + 1)) {
    if (found.length === MAX_OCCURRENCES) return null;
    let last = at + key.length - 1;
    if (key.length < text.length) {
      // The block's end: where its last letters are nearest to where they would be verbatim, no
      // further than the block could reach (a phrase the block repeats is not taken for its end).
      const tail = text.slice(-TAIL_KEY);
      const expected = at + text.length - tail.length;
      let nearest = -1;
      for (
        let end = target.indexOf(tail, last + 1);
        end >= 0 && end + tail.length <= at + text.length * 2;
        end = target.indexOf(tail, end + 1)
      ) {
        if (nearest < 0 || Math.abs(end - expected) < Math.abs(nearest - expected)) nearest = end;
        if (end > expected) break;
      }
      if (nearest >= 0) last = nearest + tail.length - 1;
    }
    found.push({ first: at, last });
  }
  return found;
}

/** Where a block was found: its index in the list given and its range in the Markdown. */
export interface PlacedBlock {
  index: number;
  markdownStart: number;
  markdownEnd: number;
}

/**
 * The blocks placed where their text is in the Markdown, in Markdown order. Every place each
 * block's text occurs is a candidate; the placement kept is the chain of candidates in reading
 * order and in Markdown order, without overlap, that covers the most text (a block found too often,
 * out of order, or not at all is left out). A greedy search would follow the first occurrence after
 * its cursor and lose every block after one wrong jump, the sidecar's own failure. A block without
 * text (a page run a stored draft kept) keeps its own range; furniture is never searched.
 */
export function placeBlocksInMarkdown(
  markdown: string,
  blocks: ReadonlyArray<Pick<EvidenceBlock, "type" | "text" | "markdownStart" | "markdownEnd">>
): PlacedBlock[] {
  const kept: PlacedBlock[] = [];
  const target = squash(markdown);
  const size = target.key.length;
  // Best chain value among candidates ending at or before an index (a Fenwick tree of maxima).
  const tree = new Float64Array(size + 2);
  const owner = new Int32Array(size + 2).fill(-1);
  const best = (end: number): { value: number; candidate: number } => {
    let value = 0;
    let candidate = -1;
    for (let index = end + 1; index > 0; index -= index & -index)
      if (tree[index]! > value) {
        value = tree[index]!;
        candidate = owner[index]!;
      }
    return { value, candidate };
  };
  const raise = (end: number, value: number, candidate: number) => {
    for (let index = end + 1; index <= size + 1; index += index & -index)
      if (value > tree[index]!) {
        tree[index] = value;
        owner[index] = candidate;
      }
  };
  const candidates: Candidate[] = [];
  const previous: number[] = [];
  blocks.forEach((block, index) => {
    if (block.text === undefined) {
      kept.push({ index, markdownStart: block.markdownStart, markdownEnd: block.markdownEnd });
      return;
    }
    if (FURNITURE.has(block.type)) return;
    const text = squash(block.text).key;
    if (text.length < MIN_KEY) return;
    const found = occurrences(target.key, text);
    if (!found) return;
    // All of a block's candidates read the chains before it, so a chain holds a block once.
    const scored = found.map((place) => {
      const before = best(place.first - 1);
      return {
        place,
        value: before.value + (place.last - place.first + 1),
        from: before.candidate
      };
    });
    for (const { place, value, from } of scored) {
      const id = candidates.length;
      candidates.push({ block: index, first: place.first, last: place.last, weight: value });
      previous.push(from);
      raise(place.last, value, id);
    }
  });
  for (let id = best(size).candidate; id >= 0; id = previous[id]!) {
    const candidate = candidates[id]!;
    kept.push({
      index: candidate.block,
      markdownStart: lineStart(markdown, target.at[candidate.first]!),
      markdownEnd: target.at[candidate.last]! + 1
    });
  }
  return kept.toSorted((left, right) => left.markdownStart - right.markdownStart);
}

/**
 * The blocks with a page placed where their text is in the Markdown (`placeBlocksInMarkdown`), in
 * Markdown order, each with its page.
 */
export function alignBlocksToMarkdown(
  markdown: string,
  blocks: readonly EvidenceBlock[]
): EvidenceBlock[] {
  const paged = blocks.filter((block) => typeof block.page === "number");
  return placeBlocksInMarkdown(markdown, paged).map((placed) => {
    const block = paged[placed.index]!;
    return block.text === undefined
      ? block
      : {
          type: block.type,
          page: block.page,
          markdownStart: placed.markdownStart,
          markdownEnd: placed.markdownEnd
        };
  });
}

/**
 * The conversion's blocks, found again in the Markdown, folded into runs of one page (in Markdown
 * order, the first start and the last end of each run): the only part of the blocks the evidence
 * reads, small enough to keep with a stored structure. The page of every offset and the Markdown
 * range of every page read the same from the runs as from the placed blocks.
 */
export function pageRunsOfBlocks(
  markdown: string,
  blocks: readonly EvidenceBlock[]
): EvidenceBlock[] {
  const runs: EvidenceBlock[] = [];
  for (const block of alignBlocksToMarkdown(markdown, blocks)) {
    const last = runs.at(-1);
    if (last && last.page === block.page)
      last.markdownEnd = Math.max(last.markdownEnd, block.markdownEnd);
    else
      runs.push({
        type: "page",
        page: block.page,
        markdownStart: block.markdownStart,
        markdownEnd: block.markdownEnd
      });
  }
  return runs;
}

/**
 * The page an offset is on: the page of the run it is inside; between two runs, the page of the
 * next one (a heading leads the text after it, and a heading found too often to be placed by its
 * own text, such as a title the running heads repeat, sits in such a gap); after the last run, the
 * last page.
 */
export function pageOfOffset(runs: readonly EvidenceBlock[]): (offset: number) => number | null {
  const paged = runs
    .filter((run) => typeof run.page === "number")
    .toSorted((left, right) => left.markdownStart - right.markdownStart);
  return (offset) => {
    let low = 0;
    let high = paged.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (paged[middle]!.markdownStart <= offset) low = middle + 1;
      else high = middle;
    }
    if (low === 0) return null;
    const run = paged[low - 1]!;
    const next = paged[low];
    return offset >= run.markdownEnd && next ? next.page! : run.page!;
  };
}
