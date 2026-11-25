import { z } from "zod";

/**
 * Knowledge-graph extraction batches by writer locality (F3 D36). Extraction stays once per source
 * over its chunks. D36 gave remote writers 7,000-character batches with 24/24 caps; on X7-REF at M2
 * that kept 85% of F1a's entity yield (bar 90%), so by Q8 remote writers keep F1a's 3,500 with 12/12,
 * like local ones (owner, 2026-10-18). The split stays so a later measurement can change one side.
 */
const batchSchema = z
  .object({
    /** Characters of source text per extraction call. */
    maxInputCharacters: z.number().int().min(2_000).max(60_000),
    /** Hard caps the prompt states for one call. */
    maxEntities: z.number().int().min(1).max(100),
    maxRelations: z.number().int().min(1).max(200)
  })
  .strict();

export const knowledgeGraphBatchingSchema = z
  .object({
    remote: batchSchema,
    /**
     * The window of the windowed extraction on a remote writer (F6 D15, L2b): consecutive passages
     * up to this many characters per call, with the per-passage coverage contract. Read only while
     * `windowedExtraction` is on; a local writer and a pinned run never take it.
     */
    remoteWindowed: batchSchema,
    local: batchSchema
  })
  .strict();
export type KnowledgeGraphBatching = z.infer<typeof knowledgeGraphBatchingSchema>;
export type KnowledgeGraphBatch = z.infer<typeof batchSchema>;

export const defaultKnowledgeGraphBatching: KnowledgeGraphBatching =
  knowledgeGraphBatchingSchema.parse({
    remote: { maxInputCharacters: 3_500, maxEntities: 12, maxRelations: 12 },
    remoteWindowed: { maxInputCharacters: 10_500, maxEntities: 36, maxRelations: 36 },
    local: { maxInputCharacters: 3_500, maxEntities: 12, maxRelations: 12 }
  });

/**
 * The ladder's second window (D16, L2a): F3 D36's 7,000 characters with 24/24 caps, with the coverage
 * contract. Only the A/B's DEV tooling selects it (`MEMORA_GRAPH_WINDOW=7000`, applied by
 * `ingestionConfigForRun` in tests and scripts); no product path does.
 */
export const ladderKnowledgeGraphWindow: KnowledgeGraphBatch = batchSchema.parse({
  maxInputCharacters: 7_000,
  maxEntities: 24,
  maxRelations: 24
});

const leverSchema = z.object({ enabled: z.boolean() }).strict();

/**
 * The lean-ingestion levers (F6 D15) as gate AB settled them (D55, T211): `summaryOneCallOnRemote` on,
 * `windowedExtraction` and `identityRegroup` off (the windowed extraction failed the gate's entity bars).
 * `windowedExtraction` (L2b) extracts a remote writer's passages in windows of `remoteWindowed`
 * under the window prompt; `summaryOneCallOnRemote` (L1) groups a remote writer's summary by its
 * prompt budget instead of the fixed 12,000 characters, so a source that fits is one call. Both leave
 * local writers and pinned runs as they are. `coverageRepair.maxRounds` bounds the calls that ask a
 * window again for the passages its answer left unaccounted for (only those, `rules/ai.md`).
 * `identityRegroup` (T184) lets a remote writer's identity calls carry `regroupedRemoteIdentityGroup`
 * instead of 24 rows; a local writer and a pinned run never take it.
 */
export const ingestionLeversSchema = z
  .object({
    windowedExtraction: leverSchema,
    summaryOneCallOnRemote: leverSchema,
    identityRegroup: leverSchema,
    coverageRepair: z.object({ maxRounds: z.number().int().min(0).max(3) }).strict()
  })
  .strict();
export type IngestionLevers = z.infer<typeof ingestionLeversSchema>;

export const defaultIngestionLevers: IngestionLevers = ingestionLeversSchema.parse({
  windowedExtraction: { enabled: false },
  summaryOneCallOnRemote: { enabled: true },
  identityRegroup: { enabled: false },
  coverageRepair: { maxRounds: 1 }
});

/**
 * The batch recorded fixtures were extracted with. Under `MEMORA_GOLDEN_PIN=extraction` every writer
 * uses it, so each recorded graph call, and each recorded repair, replays (D5).
 */
export const pinnedKnowledgeGraphBatch: KnowledgeGraphBatch = batchSchema.parse({
  maxInputCharacters: 3_500,
  maxEntities: 12,
  maxRelations: 12
});

/**
 * The batch for a writer. A pinned run, a writer that runs on this machine and a task with no route
 * (nothing is known about it) take the small batch: larger batches are only for a writer that is
 * known to be remote, and the window only when the caller extracts in windows.
 */
export function knowledgeGraphBatchFor(
  locality: "local" | "remote" | null,
  options: { pinned: boolean; windowed?: boolean },
  config: KnowledgeGraphBatching = defaultKnowledgeGraphBatching
): KnowledgeGraphBatch {
  if (options.pinned) return pinnedKnowledgeGraphBatch;
  if (locality !== "remote") return config.local;
  return options.windowed ? config.remoteWindowed : config.remote;
}

/** The most rows one identity call may ask about: the confirmation answer's contract allows this many. */
export const maxIdentityGroupRows = 24;

/**
 * The most rows and characters a regrouped remote identity call may carry (F6 T184). The answer
 * contract above (`maxIdentityGroupRows`) stays 24: it is the static grammar of local and pinned
 * calls, and a remote writer is never sent it (its tuple answer stays prompt-level); the row reader
 * `parseRelationMatchesTolerant` has no row limit.
 */
export const maxRegroupedIdentityGroupRows = 48;
export const maxRegroupedIdentityGroupCharacters = 48_000;

const identityGroupSchema = z
  .object({
    /** Rows (an entity or relation type with at least one candidate) one identity call asks about. */
    maxRows: z.number().int().min(1).max(maxIdentityGroupRows),
    /** Characters of one identity prompt; a single row always fits. */
    maxCharacters: z.number().int().min(2_000).max(24_000)
  })
  .strict();
export type IdentityGroupLimits = z.infer<typeof identityGroupSchema>;

/**
 * Identity groups by writer locality (F4 D20). Extraction checkpoints every raw batch first; entity
 * identity, then relation types, resolve a source's rows in groups across its batches. Remote writers
 * take 24 rows and 24,000 characters per call; local ones 12 and 12,000, where the stored
 * `confirmationBatchSize` and `confirmationMaxCharacters` (Advanced › Matching) may only lower them.
 */
export const identityGroupingSchema = z
  .object({ remote: identityGroupSchema, local: identityGroupSchema })
  .strict();
export type IdentityGrouping = z.infer<typeof identityGroupingSchema>;

export const defaultIdentityGrouping: IdentityGrouping = identityGroupingSchema.parse({
  remote: { maxRows: 24, maxCharacters: 24_000 },
  local: { maxRows: 12, maxCharacters: 12_000 }
});

/**
 * The remote identity group with the regroup lever on (F6 T184, D15): twice the rows and twice the
 * characters, so the row cap can bind before the character cap does on rows of the usual size.
 */
export const regroupedRemoteIdentityGroup: IdentityGroupLimits = z
  .object({
    maxRows: z.number().int().min(1).max(maxRegroupedIdentityGroupRows),
    maxCharacters: z.number().int().min(2_000).max(maxRegroupedIdentityGroupCharacters)
  })
  .strict()
  .parse({
    maxRows: maxRegroupedIdentityGroupRows,
    maxCharacters: maxRegroupedIdentityGroupCharacters
  });

/**
 * The identity group of a writer (Q4's reading with D20). A remote writer takes the typed remote group
 * whatever is stored; a local writer, or one nothing is known about, takes the stored values capped
 * at the typed local group, so a stored 24,000 characters still gives local groups of 12,000. With
 * `regrouped` (the T184 lever) a remote writer takes `regroupedRemoteIdentityGroup`; every other
 * writer is unchanged.
 */
export function identityGroupFor(
  locality: "local" | "remote" | null,
  stored: { confirmationBatchSize: number; confirmationMaxCharacters: number },
  config: IdentityGrouping = defaultIdentityGrouping,
  options: { regrouped?: boolean } = {}
): IdentityGroupLimits {
  if (locality === "remote")
    return options.regrouped ? regroupedRemoteIdentityGroup : config.remote;
  return {
    maxRows: Math.max(1, Math.min(config.local.maxRows, Math.floor(stored.confirmationBatchSize))),
    maxCharacters: Math.min(
      config.local.maxCharacters,
      Math.floor(stored.confirmationMaxCharacters)
    )
  };
}
