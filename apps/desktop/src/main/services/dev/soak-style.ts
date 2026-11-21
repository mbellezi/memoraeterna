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

import { SoakActionFailure, type ActionDetail, type SoakPorts } from "./soak-driver.js";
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
  /** The stored records of the active tree as one canonical string; null when no tree is active. */
  digest(): Promise<{ treeId: string; digest: string } | null>;
}

/** The digest of the active tree's stored records: equal strings are an equal persistent structure. */
export function repositoryDigest(pool: PgPool): SoakStyleDeps["digest"] {
  return async () => {
    const repository = createTopicTreeRepository(pool);
    const tree = await repository.activeTree();
    if (!tree) return null;
    return {
      treeId: tree.id,
      digest: topicTreeRecordsDump(await repository.readTreeRecords(tree.id))
    };
  };
}

const failureText = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).replace(/\s+/gu, " ").slice(0, 200);

/**
 * The shape of the tree as the end-state record counts it. A topic is internal when it has a child;
 * the 4 to 9 band and the single-child topics are counted among those (the plan's shape bars, from
 * the `topics.shape` cells, which list every topic to the node limit).
 */
export function endStateOf(shape: TopicShape | null, at: string, error?: string): EndStateRecord {
  if (shape === null) return { type: "end_state", at, shape: null, ...(error ? { error } : {}) };
  const internal = shape.nodes.filter((node) => node.children > 0);
  return {
    type: "end_state",
    at,
    shape: {
      items: shape.summary.items,
      topics: shape.summary.topics,
      meanDepth: shape.summary.meanDepth,
      unsortedShare: shape.summary.unsortedShare,
      internalNodes: internal.length,
      internalAt4to9: internal.filter((node) => node.children >= 4 && node.children <= 9).length,
      singleChildChains: internal.filter((node) => node.children === 1).length,
      truncated: shape.truncated
    }
  };
}

/** The ports of a soak-style run; the driver plays them where its plan asks. */
export function createStylePorts(
  deps: SoakStyleDeps,
  now: () => number = Date.now
): Required<Pick<SoakPorts, "undoDrill" | "endState">> {
  return {
    /**
     * Applies one human operation (a topic created under the tree's root) and undoes it, then
     * compares the stored records with those before. The comparison counts only when nothing else
     * committed to the tree in between (the two generations follow one another): a tree that moved
     * meanwhile reads `inconclusive`, never `exact`. A blocked undo and a difference both fail the
     * action, which is what the report's drill check gates on.
     */
    async undoDrill(index): Promise<ActionDetail> {
      const before = await deps.digest();
      if (!before) return { outcome: "no_tree" };
      const shape = await deps.topics.shape(
        TopicShapeInputSchema.parse({ depth: 1, nodeLimit: topicReadLimits.shapeNodesMax })
      );
      const root = shape?.nodes.find((node) => node.parentId === null);
      if (!root) return { outcome: "no_topic" };
      const began = now();
      try {
        const created = await deps.topics.mutate({
          op: "create",
          parentId: root.id,
          title: `Undo drill ${index + 1}`
        });
        const applied = now();
        const undone = await deps.topics.undo({ changeSetId: created.changeSetId });
        const ended = now();
        if (undone.status !== "undone")
          throw new SoakActionFailure("The undo of the drill's change-set was blocked", {
            outcome: "blocked",
            blockers: undone.blockers.length,
            applyMs: applied - began
          });
        const after = await deps.digest();
        // Apply and undo are two commits, one generation each: another between them voids the read.
        const concurrent = undone.generation !== created.generation + 1;
        const same = after !== null && after.digest === before.digest;
        const detail: ActionDetail = {
          outcome: same ? "exact" : concurrent ? "inconclusive" : "not_exact",
          exact: same ? true : concurrent ? null : false,
          concurrent,
          applyMs: applied - began,
          undoMs: ended - applied
        };
        if (!same && !concurrent)
          throw new SoakActionFailure(
            "The undo did not restore the stored records of the tree",
            detail
          );
        return detail;
      } catch (error) {
        if (error instanceof SoakActionFailure) throw error;
        throw new SoakActionFailure(failureText(error), { outcome: "error" }, { cause: error });
      }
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
