import type { PoolClient, QueryResultRow } from "pg";

import type { PgPool } from "../client.js";
import {
  currentNoteJoinSql,
  noteRelationDirectionSql,
  noteRelationStateSql,
  shownNoteRelationSql
} from "./note-relation-sql.js";
import {
  relationGraphTypeSql,
  relationStrengthOrderSql,
  type RelationBranchEdge
} from "./relationBranchRepository.js";
import { topicHueSql } from "./topicHueRepository.js";

/**
 * Read model of `relations.library` (F7, the owner's request of 2026-12-10, Map › Grafo "Todos os
 * ramos" and "Globo 3D"): the note graph of the whole library in one read-only snapshot without AI.
 *
 *   topics      every live topic of the active tree below the root, reached from the root through
 *               live parents: its parent (null for an area, a first-level topic), depth (1 for an
 *               area), area, the hue `topics.hues` gives it (the one every lens draws it in) and the
 *               current notes primarily placed in it and below it; by depth, title (code units, an
 *               unnamed topic as "") and ID
 *   notes       every current note of the library, each with its primary topic in the active tree
 *               (null for a note the tree has not placed yet or that waits in Unsorted on the root,
 *               as in a source scope of `relations.branch`), ranked by degree (its shown relations in
 *               the whole library), then recency (`created_at`), then ID; at most `noteLimit`; each also
 *               carries its creation instant (UTC) and the source it was made from
 *               (`created_from_source_item_id`), for the Grafo's filters
 *   edges       the shown relations among the kept notes, strongest first (the order of
 *               `relations.branch`), at most `relationLimit`
 *   totals      `noteTotal` the library's current notes, `relationTotal` the shown relations among
 *               them, kept or not; `truncated` when a limit left a note or a relation out
 *
 * Which relations are shown, and their `direction`, `type`, `band` and `suggested`, are those of
 * `relations.branch` (the same predicates of `note-relation-sql.ts`, D9, D11, decision 31b), so the
 * two scopes of the Grafo draw the same edge between the same two notes. The library is read whole
 * (a sequential pass over notes, placements and relations, joined by hash), so its cost follows the
 * library's size, never one probe per note.
 */

export interface RelationLibraryRequest {
  noteLimit: number;
  relationLimit: number;
}

export interface RelationLibraryTopic {
  id: string;
  /** Null for an area (a first-level topic): the root itself is not listed. */
  parentId: string | null;
  /** 1 for an area. */
  depth: number;
  /** "" for an unnamed topic: the interface localizes the label. */
  title: string;
  /** 0..5 (`--graph-topic-1..6`), as `topics.hues` gives it. */
  hue: number;
  /** The first-level ancestor (itself for an area). */
  areaId: string;
  /** Current notes primarily placed in the topic and below it, in the whole library. */
  notes: number;
}

export interface RelationLibraryNote {
  id: string;
  title: string;
  /** The note's primary topic; null when the tree has not placed it or it waits on the root. */
  topicId: string | null;
  /** Shown relations of the note in the whole library. */
  degree: number;
  /** When the note was created (`created_at`): ISO-8601 in UTC, milliseconds, "Z". */
  createdAt: string;
  /**
   * The source the note was made from (`created_from_source_item_id`: its own, a sub-source's note
   * names the sub-source, not the root container); null when that source no longer exists.
   */
  sourceId: string | null;
}

/** The edge of `relations.branch`, read under the same predicates. */
export type RelationLibraryEdge = RelationBranchEdge;

export interface RelationLibraryRead {
  topics: RelationLibraryTopic[];
  notes: RelationLibraryNote[];
  edges: RelationLibraryEdge[];
  noteTotal: number;
  relationTotal: number;
  truncated: boolean;
}

/** A live topic of the active tree as `relationLibrarySql.topics` reads it. */
export interface RelationLibraryTopicRow extends QueryResultRow {
  id: string;
  parentId: string | null;
  title: string | null;
  role: string;
}

interface GraphRow extends QueryResultRow {
  noteTotal: number;
  relationTotal: number;
  topicCounts: { topicId: string; n: number }[];
  notes: RelationLibraryNote[];
  edges: RelationLibraryEdge[];
}

const current = currentNoteJoinSql("n");

export const relationLibrarySql = {
  activeTree: `select tree.id from topic_trees tree where tree.status = 'active'`,
  /** $1 the active tree: its live topics, the root included (the walk starts there). */
  topics: `select t.id, t.parent_id as "parentId", t.title, t.role
             from topics t where t.tree_id = $1::uuid and t.retired_at is null`,
  /**
   * $1 the active tree, $2 notes kept, $3 edges read (the limit plus one). One row. The notes'
   * currency is tested by joins (`currentNoteJoinSql`): every note is tested at once, where a
   * subquery per row would probe the chunks and documents once per note.
   */
  graph: `
with notes as materialized (
  select n.id, n.title, n.created_at, src.id as source_id, t.id as topic_id, true as current
    from atomic_notes n
    ${current.joins}
    -- The source the note was made from (its own, not the root container); none once deleted.
    left join source_items src on src.id = n.created_from_source_item_id
    -- The primary placement in the active tree (one per note, the rank index); a placement on the
    -- root (Unsorted) or a retired topic names no listed topic: none, as in a source scope.
    left join topic_placements p
      on p.note_id = n.id and p.tree_id = $1::uuid and p.item_kind = 'note' and p.rank = 0
    left join topics t on t.id = p.topic_id and t.role <> 'root' and t.retired_at is null
   where ${current.current}
),
-- Every shown relation between two current notes, once (as stored), with what an edge carries.
shown as materialized (
  select r.id, r.source_atomic_note_id as lo, r.target_atomic_note_id as hi,
         ${relationGraphTypeSql("r")} as type, r.band, r.probability, r.final_score,
         ${noteRelationDirectionSql("r")} as direction,
         ${noteRelationStateSql.suggested("r")} as suggested
    from atomic_note_relations r
    join notes a on a.id = r.source_atomic_note_id
    join notes b on b.id = r.target_atomic_note_id
   where ${shownNoteRelationSql("r", [
     { alias: "a", current: "a.current" },
     { alias: "b", current: "b.current" }
   ])}
),
degree as (
  select x.id, count(*)::int as n
    from (select lo as id from shown union all select hi from shown) x group by x.id
),
chosen as materialized (
  select s.id, s.title, s.topic_id, coalesce(d.n, 0) as degree, s.created_at, s.source_id,
         row_number() over (order by coalesce(d.n, 0) desc, s.created_at desc, s.id) as ord
    from notes s left join degree d on d.id = s.id
   order by coalesce(d.n, 0) desc, s.created_at desc, s.id
   limit $2::int
),
drawn as (
  select e.* from shown e
   where e.lo in (select id from chosen) and e.hi in (select id from chosen)
   order by ${relationStrengthOrderSql("e")}
   limit $3::int
)
select
  (select count(*)::int from notes) as "noteTotal",
  (select count(*)::int from shown) as "relationTotal",
  coalesce((select json_agg(json_build_object('topicId', c.topic_id, 'n', c.n))
              from (select topic_id, count(*)::int as n from notes
                     where topic_id is not null group by topic_id) c), '[]'::json) as "topicCounts",
  -- \`createdAt\` is written in UTC with a "Z" (a timestamptz in JSON carries the session's offset).
  coalesce((select json_agg(json_build_object('id', c.id, 'title', c.title, 'topicId', c.topic_id,
                                              'degree', c.degree,
                                              'createdAt', to_char(c.created_at at time zone 'UTC',
                                                'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
                                              'sourceId', c.source_id) order by c.ord)
              from chosen c), '[]'::json) as notes,
  coalesce((select json_agg(json_build_object('id', d.id, 'a', d.lo, 'b', d.hi, 'direction', d.direction,
                                              'type', d.type, 'band', d.band, 'suggested', d.suggested)
                            order by ${relationStrengthOrderSql("d")})
              from drawn d), '[]'::json) as edges`
} as const;

/** Code-unit order: the same on every machine and runtime, as `relations.branch` sorts titles. */
function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * The listed topics: the root's live descendants with depth, area, hue and subtree note count, by
 * depth, title and ID. A topic no live path from the root reaches is left out (it holds no listed
 * note either). Pure, for the tests.
 */
export function relationLibraryTopics(
  rows: readonly RelationLibraryTopicRow[],
  hues: ReadonlyMap<string, number>,
  directCounts: ReadonlyMap<string, number>
): RelationLibraryTopic[] {
  const root = rows.find((row) => row.role === "root");
  if (!root) return [];
  const children = new Map<string, RelationLibraryTopicRow[]>();
  for (const row of rows) {
    if (row.parentId === null || row.role === "root") continue;
    const list = children.get(row.parentId) ?? [];
    list.push(row);
    children.set(row.parentId, list);
  }
  const topics: RelationLibraryTopic[] = [];
  // Iterative, parents first; the subtree counts are summed bottom-up afterwards.
  const stack: {
    row: RelationLibraryTopicRow;
    depth: number;
    areaId: string;
    parentId: string | null;
  }[] = (children.get(root.id) ?? []).map((row) => ({
    row,
    depth: 1,
    areaId: row.id,
    parentId: null
  }));
  const seen = new Set<string>([root.id]);
  while (stack.length > 0) {
    const { row, depth, areaId, parentId } = stack.pop()!;
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    topics.push({
      id: row.id,
      parentId,
      depth,
      title: row.title ?? "",
      hue: hues.get(row.id) ?? 0,
      areaId,
      notes: directCounts.get(row.id) ?? 0
    });
    for (const child of children.get(row.id) ?? [])
      stack.push({ row: child, depth: depth + 1, areaId, parentId: row.id });
  }
  const byId = new Map(topics.map((topic) => [topic.id, topic]));
  for (const topic of [...topics].sort((x, y) => y.depth - x.depth)) {
    const parent = topic.parentId ? byId.get(topic.parentId) : undefined;
    if (parent) parent.notes += topic.notes;
  }
  return topics.sort(
    (x, y) => x.depth - y.depth || compareText(x.title, y.title) || compareText(x.id, y.id)
  );
}

/** Runs `work` in one repeatable-read, read-only snapshot on its own connection. */
async function inSnapshot<T>(pool: PgPool, work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("begin transaction isolation level repeatable read, read only");
    const result = await work(client);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export function createRelationLibraryRepository(pool: PgPool) {
  return {
    /** Null when the library has no active tree. One snapshot: repeatable read, read only. */
    read(request: RelationLibraryRequest): Promise<RelationLibraryRead | null> {
      return inSnapshot(pool, async (client) => {
        const tree = (await client.query<{ id: string }>(relationLibrarySql.activeTree)).rows[0];
        if (!tree) return null;
        const topicRows = (
          await client.query<RelationLibraryTopicRow>(relationLibrarySql.topics, [tree.id])
        ).rows;
        const hueRows = (await client.query<{ topicId: string; hue: number }>(topicHueSql.hues))
          .rows;
        const { noteLimit, relationLimit } = request;
        const row = (
          await client.query<GraphRow>(relationLibrarySql.graph, [
            tree.id,
            noteLimit,
            relationLimit + 1
          ])
        ).rows[0]!;
        const topics = relationLibraryTopics(
          topicRows,
          new Map(hueRows.map((hue) => [hue.topicId, hue.hue])),
          new Map(row.topicCounts.map((count) => [count.topicId, count.n]))
        );
        // A note in a topic no live path reaches has no listed place: it reads as unplaced.
        const listed = new Set(topics.map((topic) => topic.id));
        const notes = row.notes.map((note) =>
          note.topicId === null || listed.has(note.topicId) ? note : { ...note, topicId: null }
        );
        return {
          topics,
          notes,
          edges: row.edges.slice(0, relationLimit),
          noteTotal: row.noteTotal,
          relationTotal: row.relationTotal,
          truncated: row.noteTotal > notes.length || row.edges.length > relationLimit
        };
      });
    },

    /** The executed plan (`explain (analyze, format json)`) of the graph statement; null without a tree. */
    explain(request: RelationLibraryRequest): Promise<unknown> {
      return inSnapshot(pool, async (client) => {
        const tree = (await client.query<{ id: string }>(relationLibrarySql.activeTree)).rows[0];
        if (!tree) return null;
        return (
          await client.query<{ "QUERY PLAN": unknown }>(
            `explain (analyze, format json) ${relationLibrarySql.graph}`,
            [tree.id, request.noteLimit, request.relationLimit + 1]
          )
        ).rows[0]!["QUERY PLAN"];
      });
    }
  };
}

export type RelationLibraryRepository = ReturnType<typeof createRelationLibraryRepository>;
