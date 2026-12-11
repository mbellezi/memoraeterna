import { randomUUID } from "node:crypto";

import { defaultChunkingConfig } from "@app/domain";
import { sha256 } from "./markdown-normalizer.js";
import { placeBlocksInMarkdown } from "./structure/page-alignment.js";
import type { ConversionBlock } from "./types.js";

export interface MarkdownChunk {
  id: string;
  sourceSpanId: string;
  chunkIndex: number;
  content: string;
  tokenCount: number;
  contentHash: string;
  startOffset: number;
  endOffset: number;
  page?: number;
  sourceBlockId?: string;
  boundingBox?: ConversionBlock["boundingBox"];
  selector?: string;
}

export interface ChunkMarkdownOptions {
  targetCharacters?: number;
  maxCharacters?: number;
}

export function chunkMarkdown(
  markdown: string,
  blocks: ConversionBlock[] = [],
  options: ChunkMarkdownOptions = {}
): MarkdownChunk[] {
  const target = options.targetCharacters ?? defaultChunkingConfig.targetCharacters;
  const maximum = options.maxCharacters ?? defaultChunkingConfig.maxCharacters;
  const sections = splitSections(markdown, maximum);
  const holderOf = blockHolder(markdown, blocks);
  const chunks: MarkdownChunk[] = [];
  let pending: typeof sections = [];
  let size = 0;
  const flush = () => {
    if (pending.length === 0) return;
    const startOffset = pending[0]?.start ?? 0;
    const endOffset = pending.at(-1)?.end ?? startOffset;
    const content = markdown.slice(startOffset, endOffset).trim();
    if (!content) return;
    const { block: sourceBlock, page } = holderOf(
      firstTextOffset(markdown, startOffset, endOffset)
    );
    chunks.push({
      id: randomUUID(),
      sourceSpanId: randomUUID(),
      chunkIndex: chunks.length,
      content,
      tokenCount: Math.ceil(content.length / 4),
      contentHash: sha256(content),
      startOffset,
      endOffset,
      ...(page ? { page } : {}),
      ...(sourceBlock
        ? { sourceBlockId: sourceBlock.id, selector: `/blocks/${blocks.indexOf(sourceBlock)}` }
        : {}),
      ...(sourceBlock?.boundingBox ? { boundingBox: sourceBlock.boundingBox } : {})
    });
    pending = [];
    size = 0;
  };
  for (const section of sections) {
    if (size > 0 && size + section.text.length > target) flush();
    pending.push(section);
    size += section.text.length;
  }
  flush();
  return chunks;
}

function splitSections(
  markdown: string,
  maximum: number
): Array<{ text: string; start: number; end: number }> {
  const parts: Array<{ text: string; start: number; end: number }> = [];
  const boundary = /(?=^#{1,6}\s)|\n{2,}/gm;
  let start = 0;
  for (const match of markdown.matchAll(boundary)) {
    const index = match.index;
    if (index > start) addSizedPart(markdown, start, index, maximum, parts);
    start = index;
  }
  if (start < markdown.length) addSizedPart(markdown, start, markdown.length, maximum, parts);
  return parts;
}

function addSizedPart(
  markdown: string,
  start: number,
  end: number,
  maximum: number,
  output: Array<{ text: string; start: number; end: number }>
): void {
  let cursor = start;
  while (cursor < end) {
    const candidateEnd = Math.min(end, cursor + maximum);
    const splitAt =
      candidateEnd < end
        ? Math.max(cursor + 1, markdown.lastIndexOf(" ", candidateEnd))
        : candidateEnd;
    output.push({ text: markdown.slice(cursor, splitAt), start: cursor, end: splitAt });
    cursor = splitAt;
  }
}

/** Where a chunk's text begins: its first character that is not white space. */
function firstTextOffset(markdown: string, start: number, end: number): number {
  let offset = start;
  while (offset < end && /\s/u.test(markdown[offset]!)) offset += 1;
  return offset;
}

/**
 * The block that holds an offset, read where each block's text is found in the Markdown
 * (`placeBlocksInMarkdown`): a converter's own block offsets drift (the Docling sidecar puts a
 * block it cannot find at its cursor), so a chunk would take the page, selector and bounding box of
 * another block. An offset no placed block holds gets no block and the page of the nearest placed
 * block before it, the page it most likely continues; never a bounding box.
 */
function blockHolder(
  markdown: string,
  blocks: ConversionBlock[]
): (offset: number) => { block?: ConversionBlock; page?: number } {
  if (blocks.length === 0) return () => ({});
  const placed = placeBlocksInMarkdown(markdown, blocks);
  return (offset) => {
    let low = 0;
    let high = placed.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (placed[middle]!.markdownStart <= offset) low = middle + 1;
      else high = middle;
    }
    const at = placed[low - 1];
    if (at && offset < at.markdownEnd) {
      const block = blocks[at.index]!;
      return { block, ...(block.page ? { page: block.page } : {}) };
    }
    for (let index = low - 1; index >= 0; index -= 1) {
      const page = blocks[placed[index]!.index]!.page;
      if (page) return { page };
    }
    return {};
  };
}
