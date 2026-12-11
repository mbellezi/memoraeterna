// The hooks the rest of the main process calls when notes or sources change (F2 T15b): place a
// note once it has a vector, unplace it when it stops being current, place a source once its
// composite vector exists, and repair the tree when items were deleted. They sit on the trigger
// API (`topic-triggers.ts`) and add the one policy callers need: a hook never fails its caller.
// Deriving topic placements is background work; ingestion, review and deletion must not break on
// it, and the sweep (startup, every cache load, `topic-sweep`) finds whatever a hook missed. The one
// hook that is not the tree's, `notesToMatch` (F4 D16), queues MATCH for notes a person edited.
import type { Queryable } from "@app/db";

import type { TopicTriggerOptions, TopicTriggers } from "./topic-triggers.js";

/** Where a hook enqueues: in the caller's open transaction (`client`), or on its own. */
export type TopicHookOptions = TopicTriggerOptions;

/**
 * What queues the MATCH job of a note (F4 D16, `relations/relation-match.ts`): the hooks hold it
 * as a collaborator so the topic engine knows nothing of relations. Absent in scripts and tests
 * that drive the topic services alone.
 */
export interface NoteMatchRequests {
  /** Queues (debounced, one per note) the MATCH job of each of these notes that is current. */
  request(noteIds: readonly string[], options: TopicHookOptions): Promise<unknown>;
}

export interface TopicChangeHooks {
  /**
   * Notes were embedded or re-embedded, or stopped being current (rejected, archived,
   * superseded): PLACE their roots. Deleted notes send the tree to the sweep.
   */
  notesChanged(noteIds: readonly string[], options?: TopicHookOptions): Promise<void>;
  /** A source's composite vector was written: PLACE its root. */
  sourcesChanged(sourceItemIds: readonly string[], options?: TopicHookOptions): Promise<void>;
  /**
   * Notes or sources were deleted, and their placements left by cascade (D32): repair the
   * statistics and rebalance. Call it in the deleting transaction, after the delete, so the jobs
   * exist exactly when the deletion commits.
   */
  itemsRemoved(options?: TopicHookOptions): Promise<void>;
  /** A re-embedding job of a space change ended (D26): the build looks at the new space again. */
  reembeddingEnded?(options?: TopicHookOptions): Promise<void>;
  /**
   * A note-work job (an import, a note generation, a note's embedding) ended (succeeded, failed
   * for good, canceled) or was set aside: a library without topics asks its build, which makes the
   * early first tree once no note work is pending.
   */
  noteWorkEnded?(options?: TopicHookOptions): Promise<void>;
  /**
   * A person edited these notes and their vectors are current again, or accepted them (F4 D16):
   * MATCH decides them once more, unless their text and embedding space are unchanged. A no-op
   * without a MATCH task. Like every hook it never fails its caller.
   */
  notesToMatch?(noteIds: readonly string[], options?: TopicHookOptions): Promise<void>;
}

const savepoint = "topic_hook";

/**
 * In a caller's transaction a failed statement would abort the whole transaction, so the hook
 * runs inside a savepoint and rolls back to it on failure: the deletion or replacement around it
 * still commits.
 */
async function inSavepoint<T>(client: Queryable, run: () => Promise<T>): Promise<T> {
  await client.query(`savepoint ${savepoint}`);
  try {
    const result = await run();
    await client.query(`release savepoint ${savepoint}`);
    return result;
  } catch (error) {
    await client.query(`rollback to savepoint ${savepoint}`);
    throw error;
  }
}

export function createTopicChangeHooks(
  triggers: TopicTriggers,
  logger?: Pick<Console, "warn">,
  matching?: NoteMatchRequests
): TopicChangeHooks {
  async function guarded(
    name: string,
    options: TopicHookOptions,
    run: () => Promise<unknown>
  ): Promise<void> {
    try {
      if (options.client) await inSavepoint(options.client, run);
      else await run();
    } catch (error) {
      logger?.warn(`Topic hook ${name} failed; the topic sweep repairs it`, error);
    }
  }

  return {
    notesChanged: (noteIds, options = {}) =>
      guarded("notesChanged", options, () => triggers.notesChanged(noteIds, options)),
    sourcesChanged: (sourceItemIds, options = {}) =>
      guarded("sourcesChanged", options, () => triggers.sourcesChanged(sourceItemIds, options)),
    itemsRemoved: (options = {}) =>
      guarded("itemsRemoved", options, () => triggers.repair(options)),
    reembeddingEnded: (options = {}) =>
      guarded("reembeddingEnded", options, () => triggers.reembeddingEnded(options)),
    noteWorkEnded: (options = {}) =>
      guarded("noteWorkEnded", options, () => triggers.noteWorkEnded(options)),
    notesToMatch: (noteIds, options = {}) =>
      matching && noteIds.length > 0
        ? guarded("notesToMatch", options, () => matching.request(noteIds, options))
        : Promise.resolve()
  };
}
