import { performance } from "node:perf_hooks";

import { createInboxRepository, type PgPool } from "@app/db";

import { measured, missing, type KpiLine, type LineContext } from "./lines.js";
import type { Db } from "./db.js";
import type { Section, StuckJobsKpi, TopicsKpi } from "./report.js";

/** The threshold of the stuck-jobs KPI (F4 soak bar: stuck over an hour). */
export const stuckJobsMinutes = 60;

/**
 * The reads over a Memora database: what the active topic tree's audit says (reachability,
 * Unsorted, shape, the undo rate), the jobs left stuck at a run's end, and what the Inbox count
 * costs (Q38). The tree and jobs reads work over the sections `collectKpi` already reads, so
 * they add no query; the Inbox read times the product's own count.
 */

export interface TreeReadOptions {
  /** The step of `plan.json` that leaves the database. */
  readonly step: string;
  /** The profile read (`env-c`, `env-g`, `env-f`, `soak-style`, `fr2`, `base-j`). */
  readonly profile: string;
  /**
   * Whether shape and Unsorted gate on this database: only the soak-style end state, and only when
   * the plan's `soakStyleShapeGating` (set once, by the rehearsal I-01) says so.
   */
  readonly shapeGating?: boolean;
}

const treeIds = [
  "reachability.tree",
  "topicsOnPath.tree",
  "unsorted.tree",
  "shape.tree.meanDepth",
  "shape.tree.fanOutInTarget",
  "shape.tree.singleChildChains",
  "undo.tree.rate"
] as const;

/** Reachability, topics on a path, Unsorted, shape and the undo rate of the audited active tree. */
export function treeLines(topics: Section<TopicsKpi>, options: TreeReadOptions): KpiLine[] {
  const base: LineContext = { step: options.step, profile: options.profile };
  const shape: LineContext = {
    ...base,
    ...(options.shapeGating === undefined ? {} : { gating: options.shapeGating })
  };
  if (!topics.available) {
    // Shape and Unsorted take the plan's gating flag, the others the table's.
    const flagged = (id: string) => id.startsWith("shape.") || id.startsWith("unsorted.");
    return treeIds.map((id) => missing(id, flagged(id) ? shape : base, topics.reason));
  }
  const audit = topics.data;
  const lines: KpiLine[] = [];

  lines.push(
    audit.items.reachability === null
      ? missing(
          "reachability.tree",
          { ...base, gating: false },
          "target does not apply: the tree has no current item to reach"
        )
      : measured("reachability.tree", audit.items.reachability, base, {
          expected: audit.items.expected,
          reachable: audit.items.reachable,
          itemsWithoutPrimary: audit.orphans.itemsWithoutPrimary
        }),
    measured("topicsOnPath.tree", audit.orphans.unreachableTopics, base, {
      liveTopics: audit.topics.live
    })
  );

  const unsorted = audit.unsorted;
  lines.push(
    unsorted.share === null || audit.items.expected < unsorted.minItems
      ? missing(
          "unsorted.tree",
          { ...shape, gating: false },
          `target does not apply under ${unsorted.minItems} items: the tree has ${audit.items.expected}`
        )
      : measured("unsorted.tree", unsorted.share, shape, {
          rootItems: unsorted.rootItems,
          waitingAtAncestor: unsorted.waitingAtAncestor,
          items: audit.items.expected
        })
  );

  const { itemDepth, fanOut } = audit.shape;
  lines.push(
    itemDepth === null
      ? missing("shape.tree.meanDepth", shape, "the tree has no placed item")
      : measured("shape.tree.meanDepth", itemDepth.mean, shape, {
          maxDepth: audit.topics.maxDepth
        }),
    fanOut === null
      ? missing("shape.tree.fanOutInTarget", shape, "the tree has no internal topic below the root")
      : measured("shape.tree.fanOutInTarget", fanOut.inTarget, shape, {
          internalBelowRoot: fanOut.count
        }),
    measured("shape.tree.singleChildChains", audit.shape.singleChildTopics, shape)
  );

  lines.push(
    audit.undo.rate === null
      ? missing(
          "undo.tree.rate",
          base,
          `no automatic change-set was applied in the last ${audit.undo.windowDays} days`
        )
      : measured("undo.tree.rate", audit.undo.rate, base, {
          automatic: audit.undo.automatic,
          undone: audit.undo.undone,
          windowDays: audit.undo.windowDays
        })
  );
  return lines;
}

/**
 * Stuck jobs at a database's end state: jobs running, or queued past their due time, for longer
 * than the threshold, relative to the report's as-of instant. The soak-style report's own
 * `jobs-stuck` check (`soakStyleLines`) reads the run's log; this one reads the kept database.
 */
export function stuckJobsLine(
  stuck: StuckJobsKpi | null,
  options: Omit<TreeReadOptions, "shapeGating">
): KpiLine {
  const ctx: LineContext = { step: options.step, profile: options.profile };
  const id = "jobs.stuck.db";
  if (stuck === null)
    return missing(id, ctx, "the jobs table cannot tell stuck jobs (missing table or columns)");
  if (stuck.thresholdMinutes !== stuckJobsMinutes)
    return missing(
      id,
      ctx,
      `the read used ${stuck.thresholdMinutes} minutes, not ${stuckJobsMinutes}`
    );
  return measured(id, stuck.stuckRunning + stuck.queuedOverdue, ctx, {
    source: "database",
    stuckRunning: stuck.stuckRunning,
    queuedOverdue: stuck.queuedOverdue,
    thresholdMinutes: stuck.thresholdMinutes
  });
}

export interface InboxCountOptions {
  readonly step: string;
  readonly profile?: string;
  /** Timed reads after one untimed warm-up read (default 5). */
  readonly repeats?: number;
  /** Milliseconds, monotonic (tests pass a fake). */
  readonly clock?: () => number;
}

const median = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] as number;
};

/**
 * The cost of the Inbox count (Q38: it stays linear, and each run reports what it costs on ENV-C):
 * the product's `createInboxRepository(...).counts()`, one warm-up read and then the timed ones;
 * the median in milliseconds, the slowest and the number of open items beside it.
 */
export async function inboxCountLines(db: Db, options: InboxCountOptions): Promise<KpiLine[]> {
  const ctx: LineContext = { step: options.step, profile: options.profile ?? "env-c" };
  const clock = options.clock ?? (() => performance.now());
  const repeats = Math.max(1, options.repeats ?? 5);
  try {
    // `Db` is a pg client or pool: the repository only needs its `query`.
    const repository = createInboxRepository(db as unknown as PgPool);
    await repository.counts();
    const timings: number[] = [];
    let items = 0;
    for (let index = 0; index < repeats; index += 1) {
      const started = clock();
      const counts = await repository.counts();
      timings.push(clock() - started);
      items = Object.values(counts.byKind).reduce((sum, value) => sum + (value ?? 0), 0);
    }
    return [
      measured("inbox.countMs", Number(median(timings).toFixed(3)), ctx, {
        repeats,
        slowestMs: Number(Math.max(...timings).toFixed(3)),
        openItems: items
      })
    ];
  } catch {
    return [missing("inbox.countMs", ctx, "the Inbox count could not be read on this database")];
  }
}
