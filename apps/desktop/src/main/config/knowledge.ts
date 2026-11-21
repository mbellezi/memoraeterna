// The clocks and page sizes of the knowledge services (F6 D34, T190): the Ask's time and its one
// rate-limit wait, how often an idle heavy loop looks for relation maintenance, and the Obsidian
// delivery pages. Values unchanged; no environment override exists for them.
import { z } from "zod";

const positive = (max: number) => z.number().int().min(1).max(max);
const ms = positive(86_400_000);

export const KnowledgeConfigSchema = z
  .object({
    /** Time an Ask may spend working; waiting for the AI queue does not count. */
    askTimeoutMs: ms,
    /**
     * The one wait an Ask makes when the provider's rate limit names a reset (owner Q2): it waits
     * when the reset is no later than `maxWaitMs` and at least `reserveMs` of the Ask's time remain
     * after the wait.
     */
    askRateLimitWait: z.object({ maxWaitMs: ms, reserveMs: ms }).strict(),
    /** How often an idle heavy loop looks for relation maintenance (decider waits, the daily sweep). */
    relationMaintenanceIntervalMs: ms,
    /** The largest image the Ask inlines into an answer as an asset. */
    maxInlineAssetBytes: positive(1024 * 1024 * 1024),
    /** The Obsidian delivery pages (`obsidian-wiki-projection.ts`). */
    obsidianDelivery: z
      .object({
        /** Targets rendered by one page. */
        pageTargets: positive(100_000),
        /** The bytes one page may hold. */
        pageBytes: positive(1024 * 1024 * 1024),
        /** The time one page may take. */
        pageMs: ms,
        /** The largest file a page reads. */
        fileBytes: positive(1024 * 1024 * 1024),
        /** Targets rendered at once inside a page. */
        renderBatch: positive(10_000),
        /** Failed files a page result names (the count is always exact). */
        reportedFailures: positive(10_000),
        /** Kept files the retirement report lists (the total is always exact). */
        reportedKeptLimit: positive(100_000)
      })
      .strict()
  })
  .strict();
export type KnowledgeConfig = z.infer<typeof KnowledgeConfigSchema>;

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

export const knowledgeConfig: Readonly<KnowledgeConfig> = deepFreeze(
  KnowledgeConfigSchema.parse({
    askTimeoutMs: 120_000,
    askRateLimitWait: { maxWaitMs: 30_000, reserveMs: 15_000 },
    relationMaintenanceIntervalMs: 30_000,
    maxInlineAssetBytes: 5 * 1024 * 1024,
    obsidianDelivery: {
      pageTargets: 200,
      pageBytes: 4_000_000,
      pageMs: 1_000,
      fileBytes: 2_000_000,
      renderBatch: 8,
      reportedFailures: 50,
      reportedKeptLimit: 200
    }
  })
);
