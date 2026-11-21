// The size of a chunk (F6 D34, T190): the one place the 1,600 and 2,400 characters live. The
// conversion package cuts markdown with them and the renderer's import estimate counts chunks with
// the same target, so the chunk count it shows is the one the pipeline produces. Schema and defaults
// only: a domain module reads no environment, and the chunk size has no override.
import { z } from "zod";

export const ChunkingConfigSchema = z
  .object({
    /** A chunk is closed once it holds about this many characters. */
    targetCharacters: z.number().int().min(100).max(100_000),
    /** No chunk grows past this many characters; a longer section is split. */
    maxCharacters: z.number().int().min(100).max(200_000)
  })
  .strict()
  .refine((value) => value.targetCharacters <= value.maxCharacters, {
    message: "chunking.config.targetAboveMax"
  });
export type ChunkingConfig = z.infer<typeof ChunkingConfigSchema>;

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

/** Values unchanged since the pipeline's first chunker. A change moves every chunk boundary. */
export const defaultChunkingConfig: Readonly<ChunkingConfig> = deepFreeze(
  ChunkingConfigSchema.parse({ targetCharacters: 1_600, maxCharacters: 2_400 })
);
