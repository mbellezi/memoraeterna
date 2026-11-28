// One topic, one hue, on every screen (T233 round 3, finding 1). A topic's hue is a property of the
// topic, read here once for the whole active tree, so no lens ranks the part of the tree it holds.
// The rank is by creation (then id), not by title: renaming a topic recolours nothing, and a new
// sibling takes the next hue without moving the others. A retired topic has no hue but keeps its
// place in the rank, so retiring one (a merge, a split) recolours none of its siblings.
// A child never takes its parent's hue (T233 round 4): a first-level topic takes `rank % 6`; a deeper
// one takes `(parent's hue + 1 + rank % 5) % 6`, so a parent and its first five children show six
// different hues, and a child's hue moves only when its parent's does.
import type { PgPool } from "../client.js";

/** The number of topic hues (`--graph-topic-1..6`). */
export const topicHueCount = 6;

export interface TopicHue {
  topicId: string;
  /** 0..5: see `topicHueOf`. */
  hue: number;
}

/**
 * The rule `topics.hues` states in SQL, in one function (the renderer's fallback and the fixture
 * screens' fake mirror it): `rank` is the topic's place among its siblings (retired ones included)
 * by creation, from 0; `parentHue` is null for a first-level topic (a child of the root).
 */
export function topicHueOf(parentHue: number | null, rank: number): number {
  return parentHue === null
    ? rank % topicHueCount
    : (parentHue + 1 + (rank % (topicHueCount - 1))) % topicHueCount;
}

export const topicHueSql = {
  /** Every live non-root topic of the active tree with its hue, in one read-only statement. */
  hues: `with recursive ranked as (
           select t.id, t.parent_id, t.retired_at,
                  (row_number() over (partition by t.parent_id order by t.created_at, t.id) - 1)::int as rank
             from topics t
             join topic_trees tr on tr.id = t.tree_id and tr.status = 'active'
            where t.role = 'topic'
         ), hued as (
           select r.id, r.retired_at, (r.rank % ${topicHueCount})::int as hue
             from ranked r
             join topics p on p.id = r.parent_id and p.role = 'root'
           union all
           select r.id, r.retired_at,
                  ((h.hue + 1 + r.rank % ${topicHueCount - 1}) % ${topicHueCount})::int as hue
             from ranked r
             join hued h on h.id = r.parent_id
         )
         select hued.id as "topicId", hued.hue
           from hued
          where hued.retired_at is null`
} as const;

export function createTopicHueRepository(pool: PgPool) {
  return {
    /** `topics.hues`: read only; no AI, no write. */
    async readHues(): Promise<TopicHue[]> {
      return (await pool.query<TopicHue>(topicHueSql.hues)).rows;
    }
  };
}

export type TopicHueRepository = ReturnType<typeof createTopicHueRepository>;
