import { createTopicTreeRepository, topicTreeRecordsDump, type PgPool } from "@app/db";
import {
  TopicShapeInputSchema,
  topicReadLimits,
  type TopicMutation,
  type TopicMutationResult,
  type TopicShape,
  type TopicUndoInput,
  type TopicUndoResult
} from "@app/domain";

import { seededUnit } from "./fake-remote-core.js";
import { SoakActionFailure, type ActionDetail, type SoakPorts } from "./soak-driver.js";
import type { SoakEndStateSpec } from "./soak-plan-style.js";
import type { EndStateRecord } from "./soak-records.js";

/**
 * The two reads a soak-style run adds to the driver's ports (F6 T195, plan section 8): the exact-undo
 * drill, a step of the timeline, and the end-state read of the active topic tree's shape. Both go
 * through the topic services the app already has, handed in by the caller (`index.ts` passes
 * `topicTreeServices.service` and `topicTreeServices.read`), so nothing here writes around them and
 * a test gives it fakes. Counts only reach the records: never a topic's title.
 */

export interface SoakStyleDeps {
  topics: {
    mutate(mutation: TopicMutation): Promise<TopicMutationResult>;
    undo(input: TopicUndoInput): Promise<TopicUndoResult>;
    shape(input: unknown): Promise<TopicShape | null>;
  };
  /**
   * The stored records of the active tree as one canonical string, with the tree's generation (one
   * per commit); null when no tree is active.
   */
  digest(): Promise<{ treeId: string; digest: string; generation: number } | null>;
  /** Waits; tests inject an instant one. */
  sleep?: (milliseconds: number) => Promise<void>;
}

/** What `repositoryDigest` reads through: the product's repository and dump; tests give fakes. */
type TopicRepository = ReturnType<typeof createTopicTreeRepository>;
export interface DigestSeams {
  repositoryOf?: (pool: PgPool) => Pick<TopicRepository, "activeTree" | "readTreeRecords">;
  dump?: (records: Awaited<ReturnType<TopicRepository["readTreeRecords"]>>) => string;
}

/**
 * The digest of the active tree's stored records, with the tree's generation. Both are read in ONE
 * `REPEATABLE READ READ ONLY` transaction on one client, so the generation and the records are of the
 * same snapshot: a write landing between the two reads (a PLACE queued behind the drill's undo) can
 * no longer leave a generation that says "no other change" beside records that hold one.
 */
export function repositoryDigest(pool: PgPool, seams: DigestSeams = {}): SoakStyleDeps["digest"] {
  const repositoryOf = seams.repositoryOf ?? createTopicTreeRepository;
  const dump = seams.dump ?? topicTreeRecordsDump;
  return async () => {
    const client = await pool.connect();
    try {
      await client.query("begin isolation level repeatable read read only");
      const repository = repositoryOf(pool);
      const tree = await repository.activeTree(client);
      const result = tree
        ? {
            treeId: tree.id,
            digest: dump(await repository.readTreeRecords(tree.id, client)),
            generation: tree.generation
          }
        : null;
      await client.query("commit");
      return result;
    } catch (error) {
      await client.query("rollback").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  };
}

const failureText = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).replace(/\s+/gu, " ").slice(0, 200);

/**
 * The shape of the tree as the end-state record counts it, the way the product's own shape metric
 * does (`scripts/topics/audit-core.ts` 570-582 and `packages/domain/src/topic-tree/metrics.ts`):
 * fan-out is read over the internal topics below the root (the root is apart, D12), and a
 * single-child topic is any internal topic with one child, the root included. The cells are
 * `topics.shape`'s, which list every topic to the node limit.
 */
export function endStateOf(shape: TopicShape | null, at: string, error?: string): EndStateRecord {
  if (shape === null) return { type: "end_state", at, shape: null, ...(error ? { error } : {}) };
  const internal = shape.nodes.filter((node) => node.children > 0);
  const belowRoot = internal.filter((node) => node.parentId !== null);
  return {
    type: "end_state",
    at,
    shape: {
      items: shape.summary.items,
      topics: shape.summary.topics,
      meanDepth: shape.summary.meanDepth,
      unsortedShare: shape.summary.unsortedShare,
      internalNodes: belowRoot.length,
      internalAt4to9: belowRoot.filter((node) => node.children >= 4 && node.children <= 9).length,
      singleChildChains: internal.filter((node) => node.children === 1).length,
      truncated: shape.truncated
    }
  };
}

/**
 * How long the drill waits before its next attempt: the plan's seconds, spread by a draw that is a
 * function of the seed, the drill and the attempt (never of a clock).
 */
export function retrySpacingMs(
  drill: SoakEndStateSpec["undoDrill"],
  seed: number,
  index: number,
  attempt: number
): number {
  const spread = 0.75 + 0.5 * seededUnit(seed, "undo-drill", index, String(attempt));
  return Math.round(drill.retrySeconds * 1_000 * spread);
}

export interface StylePortOptions {
  now?: () => number;
  /** The plan's `endState.undoDrill`: attempts in all and the seconds between them. */
  drill?: SoakEndStateSpec["undoDrill"];
  /** The plan's seed: the spacing of the retries is a function of it, never of a clock. */
  seed?: number;
}

/** The ports of a soak-style run; the driver plays them where its plan asks. */
export function createStylePorts(
  deps: SoakStyleDeps,
  options: StylePortOptions = {}
): Required<Pick<SoakPorts, "undoDrill" | "endState">> {
  const now = options.now ?? Date.now;
  const drill = options.drill ?? { attempts: 3, retrySeconds: 20 };
  const seed = options.seed ?? 0;
  const sleep =
    deps.sleep ??
    ((milliseconds: number) => new Promise<void>((done) => setTimeout(done, milliseconds)));

  /** The id of the topic a failed drill left in the tree, by its title; null when it cannot be told. */
  async function leftTopic(index: number): Promise<string | null> {
    try {
      const shape = await deps.topics.shape(
        TopicShapeInputSchema.parse({ depth: 1, nodeLimit: topicReadLimits.shapeNodesMax })
      );
      return shape?.nodes.find((node) => node.title === drillTitle(index))?.id ?? null;
    } catch {
      return null;
    }
  }

  /**
   * One apply and undo. The records compare only when this drill's two commits were the only ones:
   * the generation read before is one below the apply's, the undo's is one above it, and the read
   * after equals the undo's. Another commit anywhere in the window (the engine places an imported
   * article's notes in the same turn queue) makes the drill inconclusive, never exact or failed.
   */
  async function once(
    index: number,
    attempt: number
  ): Promise<ActionDetail | "no_tree" | "no_topic"> {
    const before = await deps.digest();
    if (!before) return "no_tree";
    const shape = await deps.topics.shape(
      TopicShapeInputSchema.parse({ depth: 1, nodeLimit: topicReadLimits.shapeNodesMax })
    );
    const root = shape?.nodes.find((node) => node.parentId === null);
    if (!root) return "no_topic";
    const began = now();
    const created = await deps.topics.mutate({
      op: "create",
      parentId: root.id,
      title: drillTitle(index)
    });
    const applied = now();
    // An undo that throws leaves the created topic in the tree, like a blocked one: say which.
    const undone = await deps.topics
      .undo({ changeSetId: created.changeSetId })
      .catch(async (error: unknown) => {
        throw new SoakActionFailure(
          failureText(error),
          {
            attempt: attempt + 1,
            outcome: "error",
            changeSetId: created.changeSetId,
            createdTopicId: await leftTopic(index)
          },
          { cause: error }
        );
      });
    const ended = now();
    const base = { attempt: attempt + 1, applyMs: applied - began, undoMs: ended - applied };
    if (undone.status !== "undone")
      throw new SoakActionFailure("The undo of the drill's change-set was blocked", {
        ...base,
        outcome: "blocked",
        blockers: undone.blockers.length,
        changeSetId: created.changeSetId,
        createdTopicId: await leftTopic(index)
      });
    const after = await deps.digest();
    const comparable =
      after !== null &&
      created.generation === before.generation + 1 &&
      undone.generation === created.generation + 1 &&
      after.generation === undone.generation;
    if (!comparable) return { ...base, outcome: "inconclusive", exact: null, comparable: false };
    if (after.digest === before.digest)
      return { ...base, outcome: "exact", exact: true, comparable: true };
    throw new SoakActionFailure("The undo did not restore the stored records of the tree", {
      ...base,
      outcome: "not_exact",
      exact: false,
      comparable: true,
      changeSetId: created.changeSetId,
      createdTopicId: await leftTopic(index)
    });
  }

  return {
    /**
     * Applies one human operation (a topic created under the tree's root) and undoes it, then
     * compares the stored records with those before (see `once`). An inconclusive drill runs again,
     * up to the plan's attempts, spaced by a seeded draw around the plan's seconds, inside its slot.
     * A blocked undo and a difference fail the action, which the report's drill check gates on; a
     * failure names the topic it left in the tree.
     */
    async undoDrill(index): Promise<ActionDetail> {
      let last: ActionDetail = { outcome: "inconclusive" };
      for (let attempt = 0; attempt < drill.attempts; attempt += 1) {
        try {
          const result = await once(index, attempt);
          if (result === "no_tree" || result === "no_topic") return { outcome: result };
          last = { ...result, attempts: attempt + 1 };
          if (result.outcome !== "inconclusive") return last;
        } catch (error) {
          if (error instanceof SoakActionFailure) throw error;
          throw new SoakActionFailure(failureText(error), { outcome: "error" }, { cause: error });
        }
        if (attempt + 1 < drill.attempts) {
          await sleep(retrySpacingMs(drill, seed, index, attempt));
        }
      }
      return last;
    },

    /** The tree's shape at the end of the run; a failed read is a record that says so, not a throw. */
    async endState(): Promise<EndStateRecord> {
      const at = new Date(now()).toISOString();
      try {
        return endStateOf(
          await deps.topics.shape(
            TopicShapeInputSchema.parse({
              depth: topicReadLimits.shapeDepthMax,
              nodeLimit: topicReadLimits.shapeNodesMax
            })
          ),
          at
        );
      } catch (error) {
        return endStateOf(null, at, failureText(error));
      }
    }
  };
}

const drillTitle = (index: number) => `Undo drill ${index + 1}`;
