import { describe, expect, it } from "vitest";

import { chunkMarkdown } from "./chunking.js";
import { driftedPaper, sidecarBlocks } from "./test-fixtures/drifted-paper.js";

describe("the page of a chunk", () => {
  it("is the page of the block that holds its start, never the block the sidecar's offsets name", () => {
    const { items, markdown } = driftedPaper();
    const blocks = sidecarBlocks(items, markdown);
    // Small chunks: about one paragraph each, so most start on a page of their own.
    const chunks = chunkMarkdown(markdown, blocks, { targetCharacters: 200, maxCharacters: 800 });
    expect(chunks.length).toBeGreaterThan(10);
    const truePage = (offset: number) => {
      // The item whose Markdown holds the chunk's first character.
      let at = 0;
      for (const item of items) {
        if (item.markdown === null) continue;
        const start = markdown.indexOf(item.markdown, at);
        if (start <= offset && offset < start + item.markdown.length) return item.page;
        at = start + item.markdown.length;
      }
      return undefined;
    };
    // The old reading (the sidecar's offsets hold the start) is wrong for some chunks here.
    const oldPage = (offset: number) =>
      blocks.find((block) => block.markdownStart <= offset && block.markdownEnd >= offset)?.page;
    let oldWrong = 0;
    for (const chunk of chunks) {
      const first = chunk.startOffset + (markdown.slice(chunk.startOffset).search(/\S/u) || 0);
      const page = truePage(first);
      expect(page, chunk.content.slice(0, 40)).toBeDefined();
      expect(chunk.page, chunk.content.slice(0, 40)).toBe(page);
      if (oldPage(chunk.startOffset) !== page) oldWrong += 1;
      // The block, its selector and its box are the ones whose text the chunk starts with.
      const block = blocks.find((candidate) => candidate.id === chunk.sourceBlockId);
      expect(block, chunk.content.slice(0, 40)).toBeDefined();
      expect(block!.page).toBe(page);
      expect(chunk.selector).toBe(`/blocks/${blocks.indexOf(block!)}`);
      expect(chunk.boundingBox).toEqual(block!.boundingBox);
      expect(chunk.content.replace(/^#+\s*/u, "").startsWith(block!.text.slice(0, 20))).toBe(true);
    }
    expect(oldWrong).toBeGreaterThan(0);
  });

  it("takes the page of the nearest placed block before an unplaced start, and no block or box", () => {
    const markdown = [
      "First page paragraph with enough words to be found again by its letters.",
      "",
      "An orphan paragraph the converter never gave a block of its own.",
      "",
      "Second page paragraph with enough words to be found again as well."
    ].join("\n");
    const blocks = [
      {
        id: "a",
        type: "text",
        text: "First page paragraph with enough words to be found again by its letters.",
        page: 1,
        boundingBox: { left: 0, top: 1, right: 1, bottom: 0 },
        markdownStart: 0,
        markdownEnd: 5
      },
      {
        id: "b",
        type: "text",
        text: "Second page paragraph with enough words to be found again as well.",
        page: 2,
        boundingBox: { left: 0, top: 2, right: 1, bottom: 1 },
        markdownStart: 5,
        markdownEnd: 10
      }
    ];
    const chunks = chunkMarkdown(markdown, blocks, { targetCharacters: 10, maxCharacters: 400 });
    expect(
      chunks.map((chunk) => [chunk.page, chunk.sourceBlockId, chunk.boundingBox?.top])
    ).toEqual([
      [1, "a", 1],
      [1, undefined, undefined],
      [2, "b", 2]
    ]);
    // Without blocks, no page at all.
    expect(chunkMarkdown(markdown, [], { targetCharacters: 10 })[0]!.page).toBeUndefined();
  });
});
