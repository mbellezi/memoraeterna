// The unmatched sweep (F7): MATCH for the current notes that have no match state in the active
// tree's space. A note gets its state only when the matcher decides it with a vector; a failed
// matching job of an import, a stage skipped while it waited for a decider, or a note that met no
// vector leave it without one, nothing asked again, and the Activity panel's "Conexões verificadas"
// share stayed below 100% for good. The backlog (`relation-match-backlog.ts`) covers only notes
// matched under another decider.
//
// It runs from the job supervisor's relation maintenance, when the heavy lane is idle (no import
// is running), at most every `relations.match.unmatchedSweep.intervalMs`. Nothing is queued while
// no decider can decide, or while the active tree's space is not the one the route embeds into (a
// space change re-embeds first). A note whose source still carries an import job is left to that
// import to match; a note with a MATCH job queued or running is not queued twice. Each queued job
// is a backlog job flagged as a sweep attempt: at most `maxAttempts` per version of the note,
// spaced by a doubling wait, so a note that fails every time is not asked again until it changes.
import { createRelationMatchBacklogRepository, immediateJobDebounce, type PgPool } from "@app/db";
import {
  noteFlowKinds,
  relationMatchJobType,
  relationsConfig as defaultRelationsConfig,
  type RelationsConfig
} from "@app/domain";

import { enqueueMatchJob } from "./relation-match.js";

export interface RelationMatchSweepDeps {
  getPool: () => PgPool;
  /** Whether note matching would decide now (`KnowledgeService.noteDeciderAvailable`). */
  deciderAvailable: () => Promise<boolean>;
  /** The embedding space the route writes to; absent, the active tree's space is taken as it. */
  spaceKey?: () => Promise<string | null>;
  config?: RelationsConfig;
  /** Wakes the light lane after notes were queued. */
  wake?: () => void;
  now?: () => number;
}

export type RelationMatchSweepResult =
  /** The last sweep ran less than the interval ago. */
  | { status: "not_due" }
  /** No decider can decide, no tree is active, or the route embeds into another space. */
  | { status: "waiting"; reason: "no_decider" | "no_tree" | "space_changed" }
  | { status: "swept"; queued: number };

export class RelationMatchSweep {
  private readonly config: RelationsConfig;
  private lastSweep: number | null = null;
  /** One sweep at a time: a second call while one runs waits for it and does not sweep again. */
  private running: Promise<RelationMatchSweepResult> | null = null;

  public constructor(private readonly deps: RelationMatchSweepDeps) {
    this.config = deps.config ?? defaultRelationsConfig;
  }

  /** Sweeps when the interval has passed since the last sweep (the first call always sweeps). */
  public maybeSweep(): Promise<RelationMatchSweepResult> {
    if (this.running) return this.running;
    const now = this.deps.now?.() ?? Date.now();
    const interval = this.config.match.unmatchedSweep.intervalMs;
    if (this.lastSweep !== null && now - this.lastSweep < interval)
      return Promise.resolve({ status: "not_due" });
    this.lastSweep = now;
    this.running = this.sweep().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  /** Queues the MATCH job of every note the sweep finds (see the module comment). */
  public async sweep(): Promise<RelationMatchSweepResult> {
    const available = await this.deps.deciderAvailable().catch(() => false);
    if (!available) return { status: "waiting", reason: "no_decider" };
    const pool = this.deps.getPool();
    const repository = createRelationMatchBacklogRepository(pool);
    const treeSpace = await repository.activeTreeSpaceKey();
    if (!treeSpace) return { status: "waiting", reason: "no_tree" };
    const routeSpace = this.deps.spaceKey ? await this.deps.spaceKey() : treeSpace;
    if (routeSpace !== treeSpace) return { status: "waiting", reason: "space_changed" };
    const { maxAttempts, retryBaseMs, pageSize } = this.config.match.unmatchedSweep;
    const bounds = {
      flowTypes: noteFlowKinds,
      matchType: relationMatchJobType,
      maxAttempts,
      retryBaseMs
    };
    let queued = 0;
    for (let after: string | null = null; ;) {
      const page = await repository.listUnmatched({
        ...bounds,
        afterNoteId: after,
        limit: pageSize
      });
      for (const { noteId, rootId } of page)
        await enqueueMatchJob(pool, {
          noteId,
          rootId,
          backlog: true,
          sweep: true,
          debounce: immediateJobDebounce
        });
      queued += page.length;
      const last = page.at(-1);
      if (!last || page.length < pageSize) break;
      after = last.noteId;
    }
    if (queued > 0) this.deps.wake?.();
    return { status: "swept", queued };
  }
}
