import type { QueryResultRow } from "pg";

import {
  changeSetCountMax,
  changeSetReadLimits,
  type ChangeSetKind,
  type ChangeSetRisk,
  type ChangeSetStatus,
  type ChangeSetSummary,
  type OverviewDiffSide,
  type OverviewDivergence,
  type RelationDiffItem,
  type TopicDiffChange,
  type TopicDiffFlow,
  type TopicDiffNode,
  topicReadLimits,
  type TopicMessageParams,
  type TopicUndoAvailability
} from "@app/domain";

import type { PgPool } from "../client.js";
import { topicReadSql } from "./topicReadRepository.js";
import type { Queryable } from "./types.js";

// The change-set read model (F4 D10, spec 3.4): reads of the `change_sets` view over the topic
// engine's change-sets, the relation passes and the overview writes, and a bounded diff of one
// change-set for the icicle and its table alternative. Read only: every store keeps its own writer
// and its own undo (`topicTreeRepository`, `relationEventRepository`, `topicOverviewRepository`).

/** Bounds of the repository's own reads. */
export const changeSetRepositoryLimits = {
  /** Structure events a topic diff reads of one change-set (topic events; items are counted). */
  topicEvents: 2_000,
  /** Relation events a pass diff reads (its relations are grouped from them). */
  relationEvents: 2_000,
  /**
   * Ancestors walked above a touched topic, and levels walked below one: the ceiling of the tree's
   * depth cap, so a chain or a subtree is never cut (the root is level 0).
   */
  ancestorDepth: topicReadLimits.depthCeiling
} as const;

/**
 * The primary slot of an item (`topic_placements.rank = 0`) as an event leaves it: the topic it was
 * in before the event and the topic it is in after it, each null when the event does not touch the
 * primary slot on that side (a place has no `before`, an unplace no `after`, a secondary placement
 * no primary topic). One item's events collapse to its first `before` and its last `after`: a move
 * and back, or a place and an unplace, is no net move. `$1` is the change-set; the primary-count
 * statements below read every event of it through the primary key (`change_set_id, seq`).
 */
const netItemsSql = `ev as (
    select e.item_kind, e.item_id, e.seq,
           case when (e.before ->> 'rank') = '0' then (e.before ->> 'topicId')::uuid end as pb,
           case when (e.after ->> 'rank') = '0' then (e.after ->> 'topicId')::uuid end as pa
      from topic_structure_events e
     where e.change_set_id = $1::uuid and e.op in ('item.place', 'item.unplace', 'item.move')
       and e.item_id is not null
       and ((e.before ->> 'rank') = '0' or (e.after ->> 'rank') = '0')
  ), net as (
    select item_kind, item_id,
           (array_agg(pb order by seq))[1] as from_topic,
           (array_agg(pa order by seq desc))[1] as to_topic
      from ev group by item_kind, item_id
  )`;

export interface ChangeSetListInput {
  kind?: ChangeSetKind;
  status?: ChangeSetStatus;
  risk?: ChangeSetRisk;
  cursor?: string | null;
  limit: number;
}

export interface ChangeSetPage {
  items: ChangeSetSummary[];
  nextCursor: string | null;
}

export type ChangeSetDiff =
  | {
      kind: "topic";
      summary: ChangeSetSummary;
      nodes: TopicDiffNode[];
      hidden: number;
      flows: TopicDiffFlow[];
      flowsHidden: number;
      countsClamped: boolean;
      siblingsHidden: { topics: number; items: number };
    }
  | { kind: "relation"; summary: ChangeSetSummary; relations: RelationDiffItem[]; hidden: number }
  | {
      kind: "overview";
      summary: ChangeSetSummary;
      topic: { id: string; title: string | null };
      before: OverviewDiffSide | null;
      after: OverviewDiffSide | null;
    };

/** A cursor that does not decode is refused, never read as the first page. */
export class ChangeSetCursorError extends Error {
  override readonly name = "ChangeSetCursorError";
}

export interface ChangeSetViewRow extends QueryResultRow {
  kind: ChangeSetKind;
  id: string;
  titleKey: string;
  titleParams: unknown;
  risk: ChangeSetRisk;
  status: ChangeSetStatus;
  origin: string;
  subjectId: string | null;
  jobId: string | null;
  at: string;
  undoneAt: string | null;
  undo: TopicUndoAvailability;
  /** The discovery coverage of the relation-link job of a pass, when it has a notice to carry. */
  coverage?: {
    judgedPairs: number;
    candidatePairs: number;
    budgetExhausted: boolean;
    undecidedPairs: number;
  } | null;
}

const utc = (column: string) =>
  `to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

/**
 * The discovery coverage that a relation-link job stored (`result.discovery.coverage`), for the rows
 * of its link and discovery passes, when the input budget stopped it or pairs were left undecided
 * (R2); null for every other row. The result is the job's own JSON, so it is read defensively: a
 * result that is not an object, or a coverage that is not, reads as none; a count that is not a number
 * reads as 0 and one out of range is clamped, so one bad row never fails a whole change-set list.
 */
/** A stored count as an integer between 0 and the contract's maximum; anything else reads as 0. */
const coverageCount = (field: string) =>
  `case when jsonb_typeof(cov.c -> '${field}') = 'number'
        then greatest(0, least((cov.c ->> '${field}')::numeric, ${changeSetCountMax}))::int
        else 0 end`;

const linkCoverageSql = `(select jsonb_build_object(
      'judgedPairs', ${coverageCount("judgedPairs")},
      'candidatePairs', ${coverageCount("candidatePairs")},
      'budgetExhausted', (cov.c -> 'budgetExhausted') = 'true'::jsonb,
      'undecidedPairs', ${coverageCount("undecidedPairs")})
    from jobs j cross join lateral (select j.result #> '{discovery,coverage}' as c) cov
   where j.id = change_sets.job_id and j.type = 'relation-link'
     and change_sets.kind = 'relation' and change_sets.origin in ('link', 'discover')
     and jsonb_typeof(cov.c) = 'object'
     and ((cov.c -> 'budgetExhausted') = 'true'::jsonb or ${coverageCount("undecidedPairs")} > 0))`;

export const changeSetViewColumns = `kind, id, title_key as "titleKey", title_params as "titleParams", risk, status,
  origin, subject_id as "subjectId", job_id as "jobId", ${utc("at")} as at,
  ${utc("undone_at")} as "undoneAt", undo, ${linkCoverageSql} as coverage`;

export const changeSetSql = {
  /**
   * $1 kind, $2 status, $3 risk (each null for any), $4 cursor time, $5 cursor kind, $6 cursor id
   * (null: the first page), $7 rows: newest first, then by kind and id.
   */
  list: `select ${changeSetViewColumns} from change_sets
     where ($1::text is null or kind = $1) and ($2::text is null or status = $2)
       and ($3::text is null or risk = $3)
       and ($4::timestamptz is null or at < $4::timestamptz
            or (at = $4::timestamptz and (kind > $5 or (kind = $5 and id > $6::uuid))))
     order by at desc, kind, id
     limit $7::int`,
  /** $1 kind, $2 id. */
  get: `select ${changeSetViewColumns} from change_sets where kind = $1 and id = $2::uuid`,
  /**
   * $1 object kind (topic, note or source), $2 its ID, $3 rows: the change-sets that touched the
   * object, newest first. Each arm starts from an index: the structure events by topic, by the
   * topics they reference and by item; the overview writes by topic; the relation events through the
   * relations the object stands at the end of (by relation ID). A pass can leave no row at the
   * object (a reverted pass deleted its rows, a promote pass retired a pending one or re-pointed a
   * relation to its roots), so the events are also read by the end points of both images.
   */
  forObject: `with hits(kind, id) as (
      select 'topic', e.change_set_id from topic_structure_events e
       where $1::text = 'topic' and e.topic_id = $2::uuid
      union
      select 'topic', e.change_set_id from topic_structure_events e
       where $1::text = 'topic' and e.ref_topic_ids @> array[$2::uuid]
      union
      select 'topic', e.change_set_id from topic_structure_events e
       where $1::text in ('note', 'source') and e.item_kind = $1::text and e.item_id = $2::uuid
      union
      select 'overview', v.id from topic_overview_versions v
       where $1::text = 'topic' and v.topic_id = $2::uuid
      union
      select 'relation', e.run_id from relation_events e
       where $1::text = 'note' and e.relation_kind = 'note'
         and e.relation_id in (select r.id from atomic_note_relations r
                                where r.source_atomic_note_id = $2::uuid or r.target_atomic_note_id = $2::uuid)
      union
      select 'relation', e.run_id from relation_events e
       where $1::text = 'source' and e.relation_kind = 'source'
         and e.relation_id in (select r.id from source_relations r
                                where r.source_item_id = $2::uuid or r.target_source_item_id = $2::uuid)
      union
      select 'relation', e.run_id from relation_events e
       where $1::text = 'note' and e.relation_kind = 'note'
         and ($2::text in (e.before ->> 'source_atomic_note_id', e.before ->> 'target_atomic_note_id',
                           e.after ->> 'source_atomic_note_id', e.after ->> 'target_atomic_note_id'))
      union
      select 'relation', e.run_id from relation_events e
       where $1::text = 'source' and e.relation_kind = 'source'
         and ($2::text in (e.before ->> 'source_item_id', e.before ->> 'target_source_item_id',
                           e.after ->> 'source_item_id', e.after ->> 'target_source_item_id'))
    )
    select ${changeSetViewColumns} from change_sets
     where (kind, id) in (select kind, id from hits)
     order by at desc, kind, id
     limit $3::int`,
  /** $1 kinds, $2 IDs, pair by pair. */
  getMany: `select ${changeSetViewColumns} from change_sets
     where (kind, id) in (select * from unnest($1::text[], $2::uuid[]))`,
  /**
   * $1 run IDs: those a later run, not reverted, changed one of the relations of (by ID: the
   * revert's own check also follows a re-created pair; it names every blocker when it runs).
   */
  laterRuns: `select distinct m.run_id as id
      from relation_events m
      join relation_events e
        on e.relation_kind = m.relation_kind and e.relation_id = m.relation_id
       and e.seq > m.seq and e.run_id <> m.run_id
      join relation_match_runs lr on lr.id = e.run_id and lr.outcome is distinct from 'reverted'
     where m.run_id = any($1::uuid[]) and m.relation_id is not null`,
  /** $1 change-set, $2 rows: its topic events in order. */
  topicEvents: `select op, topic_id as "topicId", before, after from topic_structure_events
     where change_set_id = $1::uuid and item_id is null
     order by seq limit $2::int`,
  /** $1 change-set: primary placements moved into and out of each topic. */
  topicItems: `select t.topic_id as "topicId", sum(t.inn)::int as "in", sum(t.out)::int as "out"
      from (
        select (after ->> 'topicId')::uuid as topic_id, 1 as inn, 0 as out
          from topic_structure_events
         where change_set_id = $1::uuid and op in ('item.place', 'item.move')
           and (after ->> 'rank') = '0'
           and (op = 'item.place' or (before ->> 'topicId') is distinct from (after ->> 'topicId'))
        union all
        select (before ->> 'topicId')::uuid, 0, 1
          from topic_structure_events
         where change_set_id = $1::uuid and op in ('item.unplace', 'item.move')
           and (before ->> 'rank') = '0'
           and (op = 'item.unplace' or (before ->> 'topicId') is distinct from (after ->> 'topicId'))
      ) t
     group by t.topic_id`,
  /**
   * $1 change-set, $2 pairs kept, $3 the listed topics: the items whose primary topic differs after
   * the change-set, one row per (from, to) pair whose ends (a null end is no topic) are both listed,
   * most items first, then `from`, then `to` (nothing first), as one row: `flows` (a JSON array),
   * `hidden`, the number of items in the pairs not returned (past the cap or with an end that is not
   * listed; a row even when no pair is returned), and `net`, the items that flow into and out of each
   * listed topic over every pair, listed or not (one pass over the change-set's events for both).
   */
  topicFlows: `with ${netItemsSql},
    pairs as (
      select from_topic, to_topic, count(*)::int as items,
             coalesce(from_topic = any($3::uuid[]), true) and coalesce(to_topic = any($3::uuid[]), true) as listed
        from net
       where from_topic is distinct from to_topic group by from_topic, to_topic
    ), ranked as (
      select p.*, case when p.listed then row_number() over (
               partition by p.listed order by p.items desc, p.from_topic nulls first, p.to_topic nulls first) end as rn
        from pairs p
    ), by_topic as (
      select u.topic_id, sum(u.inn)::int as inn, sum(u.out)::int as out from (
        select to_topic as topic_id, items as inn, 0 as out from pairs where to_topic = any($3::uuid[])
        union all
        select from_topic, 0, items from pairs where from_topic = any($3::uuid[])
      ) u group by u.topic_id
    )
    select coalesce((select jsonb_agg(jsonb_build_object('from', r.from_topic, 'to', r.to_topic, 'items', r.items)
                                       order by r.rn)
                        from ranked r where r.rn <= $2::int), '[]'::jsonb) as flows,
           (select coalesce(sum(x.items) filter (where x.rn is null or x.rn > $2::int), 0) from ranked x)::int as hidden,
           coalesce((select jsonb_agg(jsonb_build_object('topicId', b.topic_id, 'in', b.inn, 'out', b.out)) from by_topic b),
                    '[]'::jsonb) as net`,
  /** $1 topics: the items placed first (rank 0) in each, now, directly and not through its subtree. */
  topicPrimary: `select topic_id as "topicId", count(*)::int as n from topic_placements
     where topic_id = any($1::uuid[]) and role = 'primary' group by topic_id`,
  /**
   * $1 change-set, $2 topics: what the change-sets applied after it did to the primary count of each
   * topic (an item entering minus one leaving), event by event through the references index. Only
   * applied and undone change-sets of the same tree later in apply order (`generation`) count.
   */
  topicLaterDelta: `with me as (select tree_id, generation from topic_change_sets where id = $1::uuid),
    later as (
      select case when (e.before ->> 'rank') = '0' then (e.before ->> 'topicId')::uuid end as pb,
             case when (e.after ->> 'rank') = '0' then (e.after ->> 'topicId')::uuid end as pa
        from topic_structure_events e
        join topic_change_sets c on c.id = e.change_set_id
        join me on c.tree_id = me.tree_id and c.generation > me.generation
       where e.ref_topic_ids && $2::uuid[] and e.op in ('item.place', 'item.unplace', 'item.move')
         and c.status in ('applied', 'undone')
    )
    select d.topic_id as "topicId", sum(d.delta)::int as delta
      from later l
      cross join lateral (values (l.pb, -1), (l.pa, 1)) as d(topic_id, delta)
     where l.pb is distinct from l.pa and d.topic_id = any($2::uuid[])
     group by d.topic_id`,
  /**
   * $1 change-set, $2 the listed topics, $3 topics whose own path changed (renamed or moved), $4 the
   * depth walked, $5 and $6 (topic, parent after the change-set) pairs, so a proposal that is not
   * applied yet still rolls its notes up through the parents it would give: for each listed topic,
   * the notes of its subtree whose path changes. A note's path changes when its primary topic does
   * (a placed or moved note, nothing for one that left the tree) or when a topic of its path was
   * renamed or moved. Each note is counted once, at its topic, and rolled up to the listed
   * ancestors; the subtree of a topic of the third list is read by the children index (the tree
   * first, then the parent) and its notes by the placements' topic index.
   */
  topicPathChanged: `with recursive ${netItemsSql},
    net_notes as (
      select item_id as note_id, to_topic from net
       where item_kind = 'note' and from_topic is distinct from to_topic
    ), psub(id, depth) as (
      select p, 0 from unnest($3::uuid[]) as p
      union all
      select c.id, s.depth + 1 from psub s
        join topics c on c.tree_id = (select x.tree_id from topic_change_sets x where x.id = $1::uuid)
                     and c.parent_id = s.id
       where c.retired_at is null and s.depth < $4::int
    ), under as (
      select pl.note_id, pl.topic_id from topic_placements pl
       where pl.role = 'primary' and pl.item_kind = 'note'
         and pl.topic_id in (select id from psub)
         and pl.note_id not in (select note_id from net_notes)
    ), changed as (
      select note_id, to_topic as topic_id from net_notes where to_topic is not null
      union all
      select note_id, topic_id from under
    ), direct as (
      select topic_id, count(*)::int as n from changed group by topic_id
    ), ov as (
      select o.id, o.parent_id from unnest($5::uuid[], $6::uuid[]) as o(id, parent_id)
    ), up(origin, id, step) as (
      select d.topic_id, d.topic_id, 0 from direct d
      union all
      select up.origin, case when ov.id is not null then ov.parent_id else t.parent_id end, up.step + 1
        from up
        left join topics t on t.id = up.id
        left join ov on ov.id = up.id
       where up.step < $4::int
         and (case when ov.id is not null then ov.parent_id else t.parent_id end) is not null
    )
    select up.id as "topicId", sum(d.n)::int as n
      from up join direct d on d.topic_id = up.origin
     where up.id = any($2::uuid[])
     group by up.id`,
  /**
   * $1 change-set, $2 parents, $3 topics already listed, $4 rows: the children of those parents in
   * the change-set's tree (the topics children index) that the diff does not list, taken round
   * robin: the first child of every parent in tree order, then the second of every parent, and so
   * on (parents by ID), so no parent takes the room of the others.
   */
  topicSiblings: `select s.id, s.parent_id as "parentId", s.title
      from (
        select t.id, t.parent_id, t.title, t.position,
               row_number() over (partition by t.parent_id order by t.position, t.id) as rk
          from topics t
         where t.tree_id = (select c.tree_id from topic_change_sets c where c.id = $1::uuid)
           and t.parent_id = any($2::uuid[]) and t.retired_at is null and t.id <> all($3::uuid[])
      ) s
     order by s.rk, s.parent_id, s.position, s.id
     limit $4::int`,
  /**
   * $1 change-set, $2 parents, $3 topics already listed: every child of those parents the diff does
   * not list, how many and how many primary placements they hold directly now (for the fold line).
   */
  topicSiblingTotals: `select count(*)::int as topics, coalesce(sum(c.n), 0)::int as items
      from topics t
      left join lateral (select count(*) as n from topic_placements p
                          where p.topic_id = t.id and p.role = 'primary') c on true
     where t.tree_id = (select x.tree_id from topic_change_sets x where x.id = $1::uuid)
       and t.parent_id = any($2::uuid[]) and t.retired_at is null and t.id <> all($3::uuid[])`,
  /**
   * $1 topics, $2 depth, $3 extra context topics: the topics with their current parent, title and
   * depth below the root, and their ancestors (`context`), walking up at most $2 steps. The third
   * list (the parents a moved topic left) is read as context too, with its own ancestors.
   */
  topicContext: `with recursive up as (
      select t.id, t.parent_id, 0 as step, true as touched from topics t where t.id = any($1::uuid[])
      union
      select t.id, t.parent_id, 0, false from topics t where t.id = any($3::uuid[])
      union
      select p.id, p.parent_id, up.step + 1, false from up
        join topics p on p.id = up.parent_id
       where up.step < $2::int
    ), nodes as (
      select u.id, t.parent_id, bool_or(u.touched) as touched
        from up u join topics t on t.id = u.id group by u.id, t.parent_id
    ), levels(id, depth) as (
      -- The depth below the root, top down over the nodes alone (each node once), not a walk up
      -- from every node counted per node.
      -- A chain deeper than the ceiling (corrupt data only) is not reached from the root within it and
      -- reads 0 (the earlier per-node count read ceiling + 1).
      select n.id, 0 from nodes n where n.parent_id is null
      union all
      select n.id, l.depth + 1 from levels l join nodes n on n.parent_id = l.id
       where l.depth < ${topicReadLimits.depthCeiling}
    )
    select t.id, t.parent_id as "parentId", t.title, t.retired_at is not null as retired,
           n.touched, coalesce(l.depth, 0)::int as depth
      from nodes n
      join topics t on t.id = n.id
      left join levels l on l.id = n.id`,
  /** $1 run, $2 rows: its events in order, with the images' endpoints and visible fields. */
  relationEvents: `select relation_kind as "relationKind", relation_id as "relationId",
         pair_key as "pairKey", kind,
         case when before is null then null else jsonb_build_object(
           'from', coalesce(before ->> 'source_atomic_note_id', before ->> 'source_item_id'),
           'to', coalesce(before ->> 'target_atomic_note_id', before ->> 'target_source_item_id'),
           'status', before ->> 'status', 'band', before ->> 'band', 'type', before ->> 'relation_type')
         end as before,
         case when after is null then null else jsonb_build_object(
           'from', coalesce(after ->> 'source_atomic_note_id', after ->> 'source_item_id'),
           'to', coalesce(after ->> 'target_atomic_note_id', after ->> 'target_source_item_id'),
           'status', after ->> 'status', 'band', after ->> 'band', 'type', after ->> 'relation_type')
         end as after
      from relation_events where run_id = $1::uuid
     order by seq limit $2::int`,
  /** $1 note IDs, $2 source IDs, $3 title length: the titles relation ends show. */
  endTitles: `select 'note' as kind, n.id, left(n.title, $3::int) as title
      from atomic_notes n where n.id = any($1::uuid[])
    union all
    select 'source', s.id, left(s.title, $3::int) from source_items s where s.id = any($2::uuid[])`,
  /** $1 overview change-set: the write, its topic and the overview stored now. */
  overviewVersion: `select v.topic_id as "topicId", v.status, v.base_version as "baseVersion",
         v.version, v.previous, v.proposed, t.title, o.version as "currentVersion",
         case when o.topic_id is null then null else jsonb_build_object(
           'paragraphs', o.paragraphs, 'divergences', o.divergences, 'version', o.version) end as current
      from topic_overview_versions v
      join topics t on t.id = v.topic_id
      left join topic_overviews o on o.topic_id = v.topic_id
     where v.id = $1::uuid`,
  /** $1 topic, $2 version: the text of that version, kept by the write that replaced it. */
  overviewReplaced: `select previous from topic_overview_versions
     where topic_id = $1::uuid and base_version = $2::int and previous is not null
       and status in ('applied', 'undone')
     order by created_at limit 1`
} as const;

/**
 * A string clipped to `max` UTF-16 units, the unit the contract's `max` counts, without splitting a
 * character: a title parameter of emoji never makes a whole `changes.list` page fail its schema.
 */
function clipUnits(text: string, max: number): string {
  if (text.length <= max) return text;
  let clipped = "";
  for (const character of text) {
    if (clipped.length + character.length > max) break;
    clipped += character;
  }
  return clipped;
}

/** Message parameters: scalars only, bounded (the stores may keep more in their params). */
export function changeSetMessageParams(value: unknown): TopicMessageParams {
  const output: TopicMessageParams = {};
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (const [key, entry] of Object.entries(value)) {
      if (key.length === 0 || key.length > 60) continue;
      if (entry === null || typeof entry === "boolean") output[key] = entry;
      else if (typeof entry === "number" && Number.isFinite(entry)) output[key] = entry;
      else if (typeof entry === "string") output[key] = clipUnits(entry, 300);
    }
  }
  return output;
}

function summaryOf(
  row: ChangeSetViewRow,
  undo: TopicUndoAvailability = row.undo
): ChangeSetSummary {
  return {
    kind: row.kind,
    id: row.id,
    titleKey: row.titleKey,
    titleParams: changeSetMessageParams(row.titleParams),
    risk: row.risk,
    status: row.status,
    origin: row.origin.slice(0, changeSetReadLimits.originMax),
    subjectId: row.subjectId,
    jobId: row.jobId,
    at: row.at,
    undoneAt: row.undoneAt,
    undo,
    ...(row.coverage ? { coverage: row.coverage } : {})
  };
}

/** An opaque keyset cursor: the last row's time, kind and id. */
export function encodeChangeSetCursor(row: Pick<ChangeSetSummary, "at" | "kind" | "id">): string {
  return Buffer.from(JSON.stringify([row.at, row.kind, row.id]), "utf8").toString("base64url");
}

export function decodeChangeSetCursor(cursor: string): { at: string; kind: string; id: string } {
  try {
    const value: unknown = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (
      Array.isArray(value) &&
      value.length === 3 &&
      value.every((part) => typeof part === "string") &&
      !Number.isNaN(Date.parse(value[0] as string)) &&
      /^[0-9a-f-]{36}$/iu.test(value[2] as string)
    )
      return { at: value[0] as string, kind: value[1] as string, id: value[2] as string };
  } catch {
    // Falls through to the refusal.
  }
  throw new ChangeSetCursorError("Invalid change-set cursor");
}

/**
 * Refines the view's `available` to `blocked` where a later change-set touched the same objects:
 * the topic engine's dependency rule (per tree) and, for relation passes, a later run on one of
 * their relations. The undo itself checks again and names every blocker.
 */
async function refineUndo(
  db: Queryable,
  rows: readonly ChangeSetViewRow[]
): Promise<Map<string, TopicUndoAvailability>> {
  const output = new Map<string, TopicUndoAvailability>();
  const topicByTree = new Map<string, string[]>();
  const runs: string[] = [];
  for (const row of rows) {
    if (row.undo !== "available") continue;
    if (row.kind === "topic" && row.subjectId) {
      const ids = topicByTree.get(row.subjectId) ?? [];
      ids.push(row.id);
      topicByTree.set(row.subjectId, ids);
    } else if (row.kind === "relation") runs.push(row.id);
  }
  for (const [treeId, ids] of topicByTree) {
    const blocked = await db.query<{ id: string }>(topicReadSql.blocked, [treeId, ids]);
    for (const { id } of blocked.rows) output.set(`topic:${id}`, "blocked");
  }
  if (runs.length > 0) {
    const blocked = await db.query<{ id: string }>(changeSetSql.laterRuns, [runs]);
    for (const { id } of blocked.rows) output.set(`relation:${id}`, "blocked");
  }
  return output;
}

/**
 * The summaries of rows read from the view, with the undo refined as `changes.list` reports it.
 * Every reader of the view (the Inbox, Home's Gardener column) goes through here, so none offers
 * an undo the store would refuse.
 */
export async function summarizeChangeSetRows(
  db: Queryable,
  rows: readonly ChangeSetViewRow[]
): Promise<ChangeSetSummary[]> {
  const refined = await refineUndo(db, rows);
  return rows.map((row) => summaryOf(row, refined.get(`${row.kind}:${row.id}`) ?? row.undo));
}

// ---------------------------------------------------------------------------
// Topic diff (pure: the events and the current rows in, the bounded node list out)

/** A topic event of a change-set, as the diff reads it. */
export interface TopicDiffEvent {
  op: string;
  topicId: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
}

/** A topic as it stands now, with its depth below the root. */
export interface TopicDiffCurrent {
  id: string;
  parentId: string | null;
  title: string | null;
  retired: boolean;
  touched: boolean;
  depth: number;
}

const changeRank: Record<TopicDiffChange, number> = {
  added: 0,
  removed: 1,
  moved: 2,
  renamed: 3,
  changed: 4,
  items: 5,
  context: 6
};

const stringOrNull = (value: unknown): string | null =>
  typeof value === "string" && value.length > 0 ? value : null;

/**
 * The nodes of a structural diff: each touched topic with its parent and title before and after
 * the change-set (from its events; the current row where it did not change them), the placements
 * it moved in and out, and the ancestors that hang it from the root. Bounded to `limit` nodes, the
 * shallowest first (ancestors precede their descendants); the rest is counted in `hidden`.
 */
export function topicDiffNodes(
  events: readonly TopicDiffEvent[],
  current: readonly TopicDiffCurrent[],
  items: ReadonlyMap<string, { in: number; out: number }>,
  limit: number = changeSetReadLimits.diffNodesMax
): { nodes: TopicDiffNode[]; hidden: number } {
  const now = new Map(current.map((row) => [row.id, row]));
  const nodes = new Map<string, TopicDiffNode>();
  const depthOf = (id: string): number => now.get(id)?.depth ?? 0;
  const node = (id: string): TopicDiffNode => {
    let entry = nodes.get(id);
    if (!entry) {
      const row = now.get(id);
      entry = {
        id,
        change: row?.touched === false ? "context" : "items",
        existedBefore: true,
        existsAfter: true,
        parentBefore: row?.parentId ?? null,
        parentAfter: row?.parentId ?? null,
        titleBefore: row?.title ?? null,
        titleAfter: row?.title ?? null,
        itemsIn: items.get(id)?.in ?? 0,
        itemsOut: items.get(id)?.out ?? 0,
        itemsBefore: 0,
        itemsAfter: 0,
        pathChanged: 0
      };
      nodes.set(id, entry);
    }
    return entry;
  };
  const mark = (entry: TopicDiffNode, change: TopicDiffChange) => {
    if (changeRank[change] < changeRank[entry.change]) entry.change = change;
  };
  // Every touched or context topic, then each event in order: the first `before` and the last
  // `after` of a field are the two sides.
  for (const row of current) node(row.id);
  for (const topicId of items.keys()) node(topicId);
  const seenBefore = new Set<string>();
  for (const event of events) {
    if (!event.topicId) continue;
    const entry = node(event.topicId);
    const first = (field: string) => !seenBefore.has(`${event.topicId}:${field}`);
    const sawBefore = (field: string) => seenBefore.add(`${event.topicId}:${field}`);
    switch (event.op) {
      case "topic.create":
        if (event.before === null) {
          if (first("exists")) entry.existedBefore = false;
          entry.existsAfter = true;
          entry.parentAfter = stringOrNull(event.after?.parentId);
          entry.titleAfter = stringOrNull(event.after?.title);
          if (first("parent")) entry.parentBefore = null;
          if (first("title")) entry.titleBefore = null;
          mark(entry, "added");
        } else {
          if (first("exists")) {
            entry.existedBefore = true;
            entry.parentBefore = stringOrNull(event.before.parentId);
            entry.titleBefore = stringOrNull(event.before.title);
          }
          entry.existsAfter = false;
          mark(entry, "removed");
        }
        sawBefore("exists");
        sawBefore("parent");
        sawBefore("title");
        break;
      case "topic.retire":
        // A redirect re-point (F4 D19) leaves a retired topic retired: it is no removal.
        if (event.before?.retiredAt != null && event.after?.retiredAt != null) {
          mark(entry, "changed");
          break;
        }
        if (first("exists")) entry.existedBefore = true;
        entry.existsAfter = false;
        sawBefore("exists");
        mark(entry, "removed");
        break;
      case "topic.restore":
        if (first("exists")) entry.existedBefore = false;
        entry.existsAfter = true;
        sawBefore("exists");
        mark(entry, "added");
        break;
      case "topic.move":
        if (first("parent")) entry.parentBefore = stringOrNull(event.before?.parentId);
        entry.parentAfter = stringOrNull(event.after?.parentId);
        sawBefore("parent");
        mark(entry, "moved");
        break;
      case "topic.rename":
        if (first("title")) entry.titleBefore = stringOrNull(event.before?.title);
        entry.titleAfter = stringOrNull(event.after?.title);
        sawBefore("title");
        mark(entry, "renamed");
        break;
      case "topic.describe":
      case "topic.manage":
        mark(entry, "changed");
        break;
      default:
        break;
    }
  }
  const ordered = [...nodes.values()].sort(diffNodeOrder(depthOf));
  const kept = ordered.slice(0, Math.max(0, limit));
  return {
    nodes: kept,
    hidden: ordered.length - kept.length
  };
}

/** The shallowest first (ancestors precede their descendants), then by change, items moved and ID. */
function diffNodeOrder(depthOf: (id: string) => number) {
  return (a: TopicDiffNode, b: TopicDiffNode): number =>
    depthOf(a.id) - depthOf(b.id) ||
    changeRank[a.change] - changeRank[b.change] ||
    b.itemsIn + b.itemsOut - (a.itemsIn + a.itemsOut) ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/** A topic the diff does not list because the change-set left it alone: a child of a listed parent. */
export interface TopicDiffSibling {
  id: string;
  parentId: string;
  title: string | null;
}

/**
 * The parents whose other children the alluvial keeps as "stay" blocks: the parent each changed
 * topic stands under after the change-set and the one it stood under before it (a moved topic has
 * both; a topic that is gone, only the second), `context` ancestors left out. Sorted, so the read is
 * the same twice.
 */
export function siblingParentIds(nodes: readonly TopicDiffNode[]): string[] {
  const parents = new Set<string>();
  for (const node of nodes) {
    if (node.change === "context") continue;
    if (node.existsAfter && node.parentAfter) parents.add(node.parentAfter);
    if (node.existedBefore && node.parentBefore) parents.add(node.parentBefore);
  }
  return [...parents].sort();
}

/** The parents the topic moves of a change-set left: read as context so their other children can stand as "stay" blocks. */
export function leftParentIds(events: readonly TopicDiffEvent[]): string[] {
  const parents = new Set<string>();
  for (const event of events)
    if (event.op === "topic.move") {
      const parent = stringOrNull(event.before?.parentId);
      if (parent) parents.add(parent);
    }
  return [...parents].sort();
}

/**
 * Appends the unchanged siblings (`includeSiblings`) as `context` nodes with `itemsBefore =
 * itemsAfter`, in the room the changed topics leave under `limit` and only under a parent that is
 * listed (so the tree stays whole); the list is then in the diff's order again. They are not
 * touched topics, so `hidden` does not count them.
 */
export function addSiblingNodes(
  nodes: readonly TopicDiffNode[],
  siblings: readonly TopicDiffSibling[],
  depthOf: (id: string) => number,
  limit: number = changeSetReadLimits.diffNodesMax
): TopicDiffNode[] {
  const listed = new Map(nodes.map((node) => [node.id, depthOf(node.id)]));
  const extra: TopicDiffNode[] = [];
  const depths = new Map(listed);
  for (const sibling of siblings) {
    if (nodes.length + extra.length >= limit) break;
    const parentDepth = listed.get(sibling.parentId);
    if (parentDepth === undefined || depths.has(sibling.id)) continue;
    depths.set(sibling.id, parentDepth + 1);
    extra.push({
      id: sibling.id,
      change: "context",
      existedBefore: true,
      existsAfter: true,
      parentBefore: sibling.parentId,
      parentAfter: sibling.parentId,
      titleBefore: sibling.title,
      titleAfter: sibling.title,
      itemsIn: 0,
      itemsOut: 0,
      itemsBefore: 0,
      itemsAfter: 0,
      pathChanged: 0
    });
  }
  return [...nodes, ...extra].sort(diffNodeOrder((id) => depths.get(id) ?? 0));
}

/**
 * The topics whose own path changed: they existed on both sides and stand under another parent or
 * carry another title. The notes below them change path with them.
 */
export function pathAffectingTopicIds(nodes: readonly TopicDiffNode[]): string[] {
  return nodes
    .filter(
      (node) =>
        node.existedBefore &&
        node.existsAfter &&
        (node.parentBefore !== node.parentAfter || node.titleBefore !== node.titleAfter)
    )
    .map((node) => node.id)
    .sort();
}

const byTopic = <T extends { topicId: string }, V>(rows: readonly T[], pick: (row: T) => V) =>
  new Map<string, V>(rows.map((row) => [row.topicId, pick(row)]));

/** What the counts of a topic diff are made of (each map by topic ID; a topic missing from one reads 0). */
export interface TopicDiffCounts {
  /** The items placed first in each topic now (`topicPrimary`). */
  current: ReadonlyMap<string, number>;
  /** The items that flow into and out of each topic, net per item (`topicFlows`' `net`). */
  net: ReadonlyMap<string, { in: number; out: number }>;
  /** Later applied change-sets' effect on each topic's count (`topicLaterDelta`). */
  later: ReadonlyMap<string, number>;
  /** Notes whose path changes in each topic's subtree (`topicPathChanged`). */
  pathChanged: ReadonlyMap<string, number>;
  /** True for a change-set that was applied (or applied and undone): its counts are those of its time. */
  applied: boolean;
}

/**
 * `itemsBefore`, `itemsAfter` and `pathChanged` of every node. A change-set not applied (pending or
 * dismissed) leaves the tree as it is: the count before is the count now and the count after adds
 * what flows in and subtracts what flows out. An applied one is read back: the count after is the
 * count now less what later change-sets added (so it is the count at its own apply time) and the
 * count before subtracts its own net flow. Counts come from the live placements, so an item deleted
 * since (its placement leaves without an event) shows as drift; a count never goes below zero, and
 * `clamped` says that one was held there (the flow invariant does not hold for it).
 */
export function fillTopicCounts(
  nodes: readonly TopicDiffNode[],
  counts: TopicDiffCounts
): { nodes: TopicDiffNode[]; clamped: boolean } {
  let clamped = false;
  const atLeastZero = (value: number): number => {
    if (value >= 0) return value;
    clamped = true;
    return 0;
  };
  const filled = nodes.map((node) => {
    const now = counts.current.get(node.id) ?? 0;
    const flow = counts.net.get(node.id);
    const netIn = (flow?.in ?? 0) - (flow?.out ?? 0);
    const itemsAfter = counts.applied
      ? atLeastZero(now - (counts.later.get(node.id) ?? 0))
      : atLeastZero(now + netIn);
    const itemsBefore = counts.applied ? atLeastZero(itemsAfter - netIn) : now;
    return { ...node, itemsBefore, itemsAfter, pathChanged: counts.pathChanged.get(node.id) ?? 0 };
  });
  return { nodes: filled, clamped };
}

// ---------------------------------------------------------------------------
// Relation diff (pure)

/** A relation event as the diff reads it: the visible fields of each image. */
export interface RelationDiffEvent {
  relationKind: "note" | "source";
  relationId: string | null;
  pairKey: string;
  kind: string;
  before: {
    from: string | null;
    to: string | null;
    status: string | null;
    band: string | null;
    type: string | null;
  } | null;
  after: {
    from: string | null;
    to: string | null;
    status: string | null;
    band: string | null;
    type: string | null;
  } | null;
}

/**
 * The relations a pass changed, grouped from its events in order: the first `before` and the last
 * `after` are the two sides. A relation the pass created and deleted again shows nothing and is
 * counted in `hidden`, as are relations past `limit`.
 */
export function relationDiffItems(
  events: readonly RelationDiffEvent[],
  titles: ReadonlyMap<string, string>,
  limit: number = changeSetReadLimits.diffRelationsMax
): { relations: RelationDiffItem[]; hidden: number } {
  const groups = new Map<
    string,
    { first: RelationDiffEvent; last: RelationDiffEvent; kinds: string[] }
  >();
  for (const event of events) {
    const key = `${event.relationKind}:${event.relationId ?? event.pairKey}`;
    const group = groups.get(key);
    if (group) {
      group.last = event;
      group.kinds.push(event.kind);
    } else groups.set(key, { first: event, last: event, kinds: [event.kind] });
  }
  const side = (image: RelationDiffEvent["before"]) =>
    image ? { status: image.status, band: image.band, type: image.type } : null;
  const end = (kind: "note" | "source", id: string | null) => ({
    id,
    title: id === null ? null : (titles.get(`${kind}:${id}`) ?? null)
  });
  const relations: RelationDiffItem[] = [];
  let hidden = 0;
  for (const { first, last, kinds } of groups.values()) {
    const before = first.before;
    const after = last.after;
    if (before === null && after === null) {
      hidden += 1;
      continue;
    }
    if (relations.length >= limit) {
      hidden += 1;
      continue;
    }
    const ends = after ?? before;
    relations.push({
      relationKind: first.relationKind,
      relationId: first.relationId,
      change: before === null ? "created" : after === null ? "removed" : "changed",
      events: kinds.slice(0, changeSetReadLimits.diffEventsPerRelationMax),
      from: end(first.relationKind, ends?.from ?? null),
      to: end(first.relationKind, ends?.to ?? null),
      before: side(before),
      after: side(after)
    });
  }
  return { relations, hidden };
}

// ---------------------------------------------------------------------------
// Overview diff (pure)

interface StoredOverviewSide {
  paragraphs?: unknown;
  divergences?: unknown;
  version?: unknown;
}

/** A stored overview text as a diff side (bounded); null when there is none. */
export function overviewDiffSide(
  value: StoredOverviewSide | null,
  version: number
): OverviewDiffSide | null {
  if (!value) return null;
  const paragraphs = Array.isArray(value.paragraphs)
    ? value.paragraphs
        .filter(
          (paragraph): paragraph is { text: string; citations: unknown } =>
            typeof paragraph === "object" &&
            paragraph !== null &&
            typeof (paragraph as { text?: unknown }).text === "string" &&
            (paragraph as { text: string }).text.length > 0
        )
        .slice(0, changeSetReadLimits.overviewParagraphsMax)
        .map((paragraph) => ({
          text: paragraph.text.slice(0, 4_000),
          citations: Array.isArray(paragraph.citations)
            ? paragraph.citations
                .filter((n): n is number => Number.isInteger(n) && (n as number) >= 1)
                .slice(0, 40)
            : []
        }))
    : [];
  const divergences = Array.isArray(value.divergences)
    ? (value.divergences as unknown[])
        .filter(
          (item): item is OverviewDivergence =>
            typeof item === "object" &&
            item !== null &&
            typeof (item as OverviewDivergence).existing === "string" &&
            typeof (item as OverviewDivergence).new === "string" &&
            typeof (item as OverviewDivergence).summary === "string" &&
            (item as OverviewDivergence).summary.length > 0
        )
        .slice(0, changeSetReadLimits.divergencesMax)
        .map((item) => ({
          existing: item.existing.slice(0, 8),
          new: item.new.slice(0, 8),
          summary: [...item.summary].slice(0, changeSetReadLimits.divergenceSummaryMax).join("")
        }))
    : [];
  return { version: Math.max(0, version), paragraphs, divergences };
}

// ---------------------------------------------------------------------------

export function createChangeSetRepository(pool: PgPool) {
  /** One consistent snapshot for a read of several statements. */
  async function snapshot<T>(read: (db: Queryable) => Promise<T>): Promise<T> {
    const client = await pool.connect();
    try {
      await client.query("begin transaction isolation level repeatable read, read only");
      const result = await read(client);
      await client.query("commit");
      return result;
    } catch (error) {
      await client.query("rollback").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  const summaries = summarizeChangeSetRows;

  async function getRow(
    db: Queryable,
    kind: ChangeSetKind,
    id: string
  ): Promise<ChangeSetViewRow | null> {
    if (!/^[0-9a-f-]{36}$/iu.test(id)) return null;
    return (await db.query<ChangeSetViewRow>(changeSetSql.get, [kind, id])).rows[0] ?? null;
  }

  return {
    /** A page of change-sets, newest first (`changes.list`). */
    async list(input: ChangeSetListInput): Promise<ChangeSetPage> {
      const cursor = input.cursor ? decodeChangeSetCursor(input.cursor) : null;
      const limit = Math.max(1, Math.min(input.limit, changeSetReadLimits.pageMax));
      return snapshot(async (db) => {
        const rows = (
          await db.query<ChangeSetViewRow>(changeSetSql.list, [
            input.kind ?? null,
            input.status ?? null,
            input.risk ?? null,
            cursor?.at ?? null,
            cursor?.kind ?? null,
            cursor?.id ?? null,
            limit + 1
          ])
        ).rows;
        const page = rows.slice(0, limit);
        const items = await summaries(db, page);
        const last = items.at(-1);
        return {
          items,
          nextCursor: rows.length > limit && last ? encodeChangeSetCursor(last) : null
        };
      });
    },

    /**
     * The change-sets that touched one object, newest first (`changes.forObject`, the History tab).
     * An entity or a question is touched by no change-set: the answer is empty without a read.
     */
    async forObject(input: {
      kind: string;
      id: string;
      limit: number;
    }): Promise<ChangeSetSummary[]> {
      if (!["topic", "note", "source"].includes(input.kind) || !/^[0-9a-f-]{36}$/iu.test(input.id))
        return [];
      const limit = Math.max(1, Math.min(input.limit, changeSetReadLimits.objectMax));
      return snapshot(async (db) => {
        const rows = (
          await db.query<ChangeSetViewRow>(changeSetSql.forObject, [input.kind, input.id, limit])
        ).rows;
        return summaries(db, rows);
      });
    },

    /** One change-set; null when it is not in the view (gone, open, empty or a human pass). */
    async get(kind: ChangeSetKind, id: string): Promise<ChangeSetSummary | null> {
      return snapshot(async (db) => {
        const row = await getRow(db, kind, id);
        return row ? ((await summaries(db, [row]))[0] ?? null) : null;
      });
    },

    /** These change-sets (those in the view), in no particular order: the Inbox lists a page at once. */
    async getMany(
      refs: ReadonlyArray<{ kind: ChangeSetKind; id: string }>
    ): Promise<ChangeSetSummary[]> {
      const valid = refs.filter((ref) => /^[0-9a-f-]{36}$/iu.test(ref.id));
      if (valid.length === 0) return [];
      return snapshot(async (db) => {
        const rows = (
          await db.query<ChangeSetViewRow>(changeSetSql.getMany, [
            valid.map((ref) => ref.kind),
            valid.map((ref) => ref.id)
          ])
        ).rows;
        return summaries(db, rows);
      });
    },

    /** A bounded diff of one change-set (`changes.diff`); null when it is not in the view. */
    async diff(
      kind: ChangeSetKind,
      id: string,
      options: { includeSiblings?: boolean } = {}
    ): Promise<ChangeSetDiff | null> {
      return snapshot(async (db): Promise<ChangeSetDiff | null> => {
        const row = await getRow(db, kind, id);
        if (!row) return null;
        const summary = (await summaries(db, [row]))[0]!;
        if (row.kind === "topic") {
          const events = (
            await db.query<TopicDiffEvent>(changeSetSql.topicEvents, [
              id,
              changeSetRepositoryLimits.topicEvents
            ])
          ).rows;
          const items = new Map(
            (
              await db.query<{ topicId: string | null; in: number; out: number }>(
                changeSetSql.topicItems,
                [id]
              )
            ).rows
              .filter((entry): entry is { topicId: string; in: number; out: number } =>
                Boolean(entry.topicId)
              )
              .map((entry) => [entry.topicId, { in: entry.in, out: entry.out }])
          );
          const touched = [
            ...new Set([
              ...events.flatMap((event) => (event.topicId ? [event.topicId] : [])),
              ...items.keys()
            ])
          ];
          // The parents a moved topic left are read only for the siblings' stay blocks.
          const left = options.includeSiblings ? leftParentIds(events) : [];
          const current =
            touched.length > 0
              ? (
                  await db.query<TopicDiffCurrent>(changeSetSql.topicContext, [
                    touched,
                    changeSetRepositoryLimits.ancestorDepth,
                    left
                  ])
                ).rows
              : [];
          const base = topicDiffNodes(events, current, items);
          const depths = new Map(current.map((entry) => [entry.id, entry.depth]));
          let listed = base.nodes;
          const baseIds = new Set(listed.map((node) => node.id));
          const siblingTotals = { topics: 0, items: 0 };
          if (options.includeSiblings) {
            // Only under a parent the diff lists, so the tree stays whole.
            const siblingParents = siblingParentIds(listed).filter((parent) => baseIds.has(parent));
            const room = changeSetReadLimits.diffNodesMax - listed.length;
            if (siblingParents.length > 0) {
              const listedNow = listed.map((node) => node.id);
              if (room > 0) {
                const siblings = (
                  await db.query<TopicDiffSibling>(changeSetSql.topicSiblings, [
                    id,
                    siblingParents,
                    listedNow,
                    room
                  ])
                ).rows;
                listed = addSiblingNodes(listed, siblings, (nodeId) => depths.get(nodeId) ?? 0);
              }
              const totals = (
                await db.query<{ topics: number; items: number }>(changeSetSql.topicSiblingTotals, [
                  id,
                  siblingParents,
                  listedNow
                ])
              ).rows[0];
              siblingTotals.topics = totals?.topics ?? 0;
              siblingTotals.items = totals?.items ?? 0;
            }
          }
          const listedIds = listed.map((node) => node.id);
          const applied = summary.status === "applied" || summary.status === "undone";
          const currentCounts = (
            await db.query<{ topicId: string; n: number }>(changeSetSql.topicPrimary, [listedIds])
          ).rows;
          const flowRow = (
            await db.query<{
              flows: TopicDiffFlow[];
              hidden: number;
              net: Array<{ topicId: string; in: number; out: number }>;
            }>(changeSetSql.topicFlows, [id, changeSetReadLimits.diffFlowsMax, listedIds])
          ).rows[0];
          const netRows = flowRow?.net ?? [];
          const laterRows = applied
            ? (
                await db.query<{ topicId: string; delta: number }>(changeSetSql.topicLaterDelta, [
                  id,
                  listedIds
                ])
              ).rows
            : [];
          const affecting = pathAffectingTopicIds(listed);
          const pathRows = (
            await db.query<{ topicId: string; n: number }>(changeSetSql.topicPathChanged, [
              id,
              listedIds,
              affecting,
              changeSetRepositoryLimits.ancestorDepth,
              listed.filter((node) => node.existsAfter).map((node) => node.id),
              listed.filter((node) => node.existsAfter).map((node) => node.parentAfter)
            ])
          ).rows;
          const filled = fillTopicCounts(listed, {
            current: byTopic(currentCounts, (row) => row.n),
            net: byTopic(netRows, (row) => ({ in: row.in, out: row.out })),
            later: byTopic(laterRows, (row) => row.delta),
            pathChanged: byTopic(pathRows, (row) => row.n),
            applied
          });
          const siblingNodes = filled.nodes.filter((node) => !baseIds.has(node.id));
          // Today's items of the siblings shown, the same base as the total (not the rebuilt counts).
          const todayOf = byTopic(currentCounts, (row) => row.n);
          const siblingItems = siblingNodes.reduce(
            (sum, node) => sum + (todayOf.get(node.id) ?? 0),
            0
          );
          return {
            kind: "topic",
            summary,
            nodes: filled.nodes,
            hidden: base.hidden,
            flows: flowRow?.flows ?? [],
            flowsHidden: flowRow?.hidden ?? 0,
            countsClamped: filled.clamped,
            siblingsHidden: {
              topics: Math.max(0, siblingTotals.topics - siblingNodes.length),
              items: Math.max(0, siblingTotals.items - siblingItems)
            }
          };
        }
        if (row.kind === "relation") {
          const events = (
            await db.query<RelationDiffEvent>(changeSetSql.relationEvents, [
              id,
              changeSetRepositoryLimits.relationEvents
            ])
          ).rows;
          const ids = { note: new Set<string>(), source: new Set<string>() };
          for (const event of events)
            for (const image of [event.before, event.after])
              for (const end of [image?.from, image?.to]) if (end) ids[event.relationKind].add(end);
          const titles = new Map(
            (
              await db.query<{ kind: string; id: string; title: string | null }>(
                changeSetSql.endTitles,
                [[...ids.note], [...ids.source], 300]
              )
            ).rows.flatMap((entry) =>
              entry.title ? [[`${entry.kind}:${entry.id}`, entry.title] as const] : []
            )
          );
          const { relations, hidden } = relationDiffItems(events, titles);
          return { kind: "relation", summary, relations, hidden };
        }
        const version = (
          await db.query<{
            topicId: string;
            status: ChangeSetStatus;
            baseVersion: number;
            version: number | null;
            previous: StoredOverviewSide | null;
            proposed: StoredOverviewSide | null;
            title: string | null;
            currentVersion: number | null;
            current: StoredOverviewSide | null;
          }>(changeSetSql.overviewVersion, [id])
        ).rows[0];
        if (!version) return null;
        let before: OverviewDiffSide | null;
        let after: OverviewDiffSide | null;
        if (version.version === null) {
          // A proposal: the overview stored now against the proposed text.
          before = overviewDiffSide(version.current, version.currentVersion ?? 0);
          after = overviewDiffSide(version.proposed, version.baseVersion + 1);
        } else {
          before = overviewDiffSide(version.previous, version.baseVersion);
          const produced =
            version.currentVersion === version.version
              ? version.current
              : ((
                  await db.query<{ previous: StoredOverviewSide }>(changeSetSql.overviewReplaced, [
                    version.topicId,
                    version.version
                  ])
                ).rows[0]?.previous ?? null);
          after = overviewDiffSide(produced, version.version);
        }
        return {
          kind: "overview",
          summary,
          topic: { id: version.topicId, title: version.title },
          before,
          after
        };
      });
    },

    statements: changeSetSql
  };
}

export type ChangeSetRepository = ReturnType<typeof createChangeSetRepository>;
