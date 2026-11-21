import { describe, expect, it } from "vitest";

import { ChunkingConfigSchema, defaultChunkingConfig } from "./chunking-config.js";

describe("the chunk size (F6 D34, T190)", () => {
  it("parses its defaults, unchanged: 1,600 target and 2,400 maximum", () => {
    expect(ChunkingConfigSchema.parse(defaultChunkingConfig)).toEqual({
      targetCharacters: 1_600,
      maxCharacters: 2_400
    });
  });

  it("is frozen and refuses a target above the maximum, a stray key or a non-integer", () => {
    expect(Object.isFrozen(defaultChunkingConfig)).toBe(true);
    const refused = (value: unknown) => !ChunkingConfigSchema.safeParse(value).success;
    expect(refused({ targetCharacters: 3_000, maxCharacters: 2_400 })).toBe(true);
    expect(refused({ ...defaultChunkingConfig, extra: 1 })).toBe(true);
    expect(refused({ targetCharacters: 1_600.5, maxCharacters: 2_400 })).toBe(true);
  });
});
