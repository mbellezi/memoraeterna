// One topic, one hue, on every screen (T233 round 3, finding 1). A topic's hue is a property of the
// topic, read here once for the whole active tree, so no lens ranks the part of the tree it holds.
// The rank is by creation (then id), not by title: renaming a topic recolours nothing, and a new
// sibling takes the next hue without moving the others. A retired topic has no hue but keeps its
// place in the rank, so retiring one (a merge, a split) recolours none of its siblings.
import type { PgPool } from "../client.js";

/** The number of topic hues (`--graph-topic-1..6`). */
export const topicHueCount = 6;

export interface TopicHue {
  topicId: string;
  /** 0..5: the topic's rank among its siblings (retired ones included), by creation, modulo `topicHueCount`. */
  hue: number;
}

export const topicHueSql = {
  /** Every live non-root topic of the active tree with its hue, in one set-based statement. */
  hues: `select ranked.id as "topicId", ranked.hue
           from (select t.id, t.retired_at,
                        ((row_number() over (partition by t.parent_id order by t.created_at, t.id) - 1)
                           % ${topicHueCount})::int as hue
                   from topics t
                   join topic_trees tr on tr.id = t.tree_id and tr.status = 'active'
                  where t.role = 'topic') ranked
          where ranked.retired_at is null`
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
