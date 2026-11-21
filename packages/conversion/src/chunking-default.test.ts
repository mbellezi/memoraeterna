import { defaultChunkingConfig } from "@app/domain";
import { describe, expect, it } from "vitest";

import { chunkMarkdown } from "./chunking.js";

const markdown = Array.from(
  { length: 40 },
  (_, index) => `## Section ${index}\n\n${"Sentence of a paragraph. ".repeat(40)}`
).join("\n\n");

describe("the chunker's default size (F6 D34, T190)", () => {
  it("is the exported chunk config: defaults and explicit config cut the same chunks", () => {
    const byDefault = chunkMarkdown(markdown);
    const explicit = chunkMarkdown(markdown, [], {
      targetCharacters: defaultChunkingConfig.targetCharacters,
      maxCharacters: defaultChunkingConfig.maxCharacters
    });
    expect(byDefault.length).toBeGreaterThan(1);
    expect(byDefault.map((chunk) => [chunk.startOffset, chunk.endOffset])).toEqual(
      explicit.map((chunk) => [chunk.startOffset, chunk.endOffset])
    );
    expect(defaultChunkingConfig).toEqual({ targetCharacters: 1_600, maxCharacters: 2_400 });
  });

  it("closes no chunk past the maximum", () => {
    for (const chunk of chunkMarkdown(markdown))
      expect(chunk.content.length).toBeLessThanOrEqual(defaultChunkingConfig.maxCharacters);
  });
});
