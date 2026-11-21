import { currentNoteSql } from "./note-relation-sql.js";
import type { Queryable } from "./types.js";

/**
 * The live successor of a note that is no longer current (F6 ND5): the note it was merged or split
 * into, read from `atomic_note_evolution` (`previous_id` -> `next_id`, one row per handover).
 *
 * A note has a successor when it is not current and its handover names exactly one next note
 * (a split into several notes has none to point at: the Note page lists them apart) and that
 * handover is a merge (`kind = 'merge'`): the line "foi juntada a ..." is said only when it is
 * true, so any other kind of handover (an evolution, a split of one) has no entry here and the
 * Note page keeps its plain superseded line. The walk follows a successor that is itself
 * superseded, through its own single merge, up to `noteSuccessorDepthMax` hops, and answers only a
 * chain of merges that ends at a current note within that bound (a longer chain has none).
 * `mergedAt` is the time of the first handover, the one that took this note out of use. A current
 * note, a note with no handover and a chain that ends elsewhere (or loops) have no entry. Every step is a lookup
 * by the table's primary key prefix (`previous_id`), so the cost follows the notes asked about.
 */
export const noteSuccessorDepthMax = 8;

/** $1 note IDs. One row per note with a live successor: `id`, `successorId`, `mergedAt`. */
const noteSuccessorsSql = `
with recursive origin as (
  select n.id from atomic_notes n where n.id = any($1::uuid[]) and not ${currentNoteSql("n")}
),
walk(origin_id, id, depth, merged_at) as (
  select o.id, o.id, 0, null::timestamptz from origin o
  union all
  select w.origin_id, hand.next_id, w.depth + 1, coalesce(w.merged_at, hand.at)
    from walk w
    join atomic_notes cur on cur.id = w.id
    cross join lateral (
      select min(x.next_id::text)::uuid as next_id, min(x.created_at) as at, count(*) as handovers,
             min(x.kind) as kind
        from atomic_note_evolution x where x.previous_id = w.id) hand
   -- Only a merge is followed: any other kind of handover ends the walk without an entry.
   where w.depth < ${noteSuccessorDepthMax} and hand.handovers = 1 and hand.kind = 'merge'
     and not ${currentNoteSql("cur")}
)
select distinct on (w.origin_id) w.origin_id as id, w.id as "successorId", w.merged_at as "mergedAt"
  from walk w join atomic_notes t on t.id = w.id
 where w.depth > 0 and ${currentNoteSql("t")}
 order by w.origin_id, w.depth`;

export interface NoteSuccessor {
  successorId: string;
  mergedAt: Date;
}

/** The live successor of each note in `ids` that has one; the others have no entry. */
export async function readNoteSuccessors(
  db: Queryable,
  ids: readonly string[]
): Promise<Map<string, NoteSuccessor>> {
  const found = new Map<string, NoteSuccessor>();
  if (ids.length === 0) return found;
  const result = await db.query<{ id: string; successorId: string; mergedAt: Date }>(
    noteSuccessorsSql,
    [[...ids]]
  );
  for (const row of result.rows)
    found.set(row.id, { successorId: row.successorId, mergedAt: row.mergedAt });
  return found;
}
