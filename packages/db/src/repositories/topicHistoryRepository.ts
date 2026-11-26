// The growth of topics over the last days (F5 D20, T134): how many new items each topic holds now,
// per day of their arrival. "New" is the one definition of `topicNewItemsSql` (topicReadRepository),
// which "new this week" on the Shape cells, the topic pages and Home also count: an item that
// arrived in the library in the window (a current note created, a source imported) and that the
// active tree holds now, counted once under the topic of its current primary placement, whatever
// engine step placed or moved it. So the series of a topic sums, over the days, to what it holds
// that is new, and a parent's growth is the sum of its subtree. The day is the one in the time zone
// of the caller, as the other reads of "today" are.
import { topicReadLimits } from "@app/domain";

import type { PgPool } from "../client.js";
import { readTimeZone } from "./read-time-zone.js";
import { topicNewItemsSql, topicWindowStartSql } from "./topicReadRepository.js";

export interface TopicHistoryInput {
  /** Up to `topicReadLimits.historyTopicsMax` topics; a repeated ID is answered once. */
  topicIds: readonly string[];
  /** Days counted back from today, today included: 1 to `topicReadLimits.historyDaysMax`. */
  days: number;
}

export interface TopicHistoryDay {
  /** The local day, `YYYY-MM-DD`. */
  day: string;
  arrivals: number;
}

export interface TopicHistorySeries {
  topicId: string;
  /** Exactly `days` entries, oldest first; a day without arrivals is listed with 0. */
  daily: TopicHistoryDay[];
}

export interface TopicHistoryOptions {
  /** The clock (default now). */
  now?: Date;
  /** An IANA zone for the day boundaries (default the process's own zone; see `readTimeZone`). */
  timeZone?: string;
}

export class TopicHistoryError extends Error {
  override readonly name = "TopicHistoryError";
}

/**
 * `days`: $1 now, $2 zone, $3 days: the local days of the window, oldest first. The calendar
 * arithmetic is done on timestamps without a zone, so a day with a clock change is still one day.
 */
export const topicHistorySql = {
  days: `select to_char(g, 'YYYY-MM-DD') as day
      from generate_series(
        date_trunc('day', $1::timestamptz at time zone $2) - ($3::int - 1) * interval '1 day',
        date_trunc('day', $1::timestamptz at time zone $2),
        interval '1 day') as g
     order by g`,
  /**
   * $1 topic IDs without repeats, $2 now, $3 zone, $4 days: the new notes per topic and day of the
   * window, of the active tree, read over those topics only (`topicNewItemsSql` picks the window's
   * placements or the topics' own, whichever is smaller). Notes only: the Map draws these as its
   * notes' growth, beside `topics.shape`'s `newNotesThisWeek` (a placed source is not a note).
   */
  arrivals: `with w as (
      select ${topicWindowStartSql("$2::timestamptz", "$3", "$4::int")} as start,
             ((date_trunc('day', $2::timestamptz at time zone $3)
                 + interval '1 day') at time zone $3) as stop
    )
    select r.topic_id as "topicId", to_char(r.at at time zone $3, 'YYYY-MM-DD') as day,
           count(*)::int as arrivals
      from (${topicNewItemsSql(
        "(select t.id from topic_trees t where t.status = 'active')",
        "(select w.start from w)",
        "$1::uuid[]"
      )}) r
     where r.at < (select w.stop from w) and r.item_kind = 'note'
     group by r.topic_id, day`
} as const;

export function createTopicHistoryRepository(pool: PgPool) {
  return {
    /** `topics.history`: one series per requested topic, in the order asked, zeros included. */
    async readHistory(
      input: TopicHistoryInput,
      options: TopicHistoryOptions = {}
    ): Promise<TopicHistorySeries[]> {
      const { days } = input;
      if (!Number.isInteger(days) || days < 1 || days > topicReadLimits.historyDaysMax) {
        throw new TopicHistoryError(`days must be 1 to ${topicReadLimits.historyDaysMax}`);
      }
      const topicIds = [...new Set(input.topicIds)];
      if (topicIds.length > topicReadLimits.historyTopicsMax) {
        throw new TopicHistoryError(`at most ${topicReadLimits.historyTopicsMax} topics`);
      }
      if (topicIds.length === 0) return [];

      const now = options.now ?? new Date();
      const zone = await readTimeZone(pool, options.timeZone);
      const window = (
        await pool.query<{ day: string }>(topicHistorySql.days, [now, zone, days])
      ).rows.map((row) => row.day);
      const counted = new Map<string, Map<string, number>>();
      const rows = await pool.query<{ topicId: string; day: string; arrivals: number }>(
        topicHistorySql.arrivals,
        [topicIds, now, zone, days]
      );
      for (const row of rows.rows) {
        const byDay = counted.get(row.topicId) ?? new Map<string, number>();
        byDay.set(row.day, row.arrivals);
        counted.set(row.topicId, byDay);
      }
      return topicIds.map((topicId) => ({
        topicId,
        daily: window.map((day) => ({ day, arrivals: counted.get(topicId)?.get(day) ?? 0 }))
      }));
    }
  };
}

export type TopicHistoryRepository = ReturnType<typeof createTopicHistoryRepository>;
