// Reads one library's snapshot from a scratch clone, read-only (the pattern of scripts/kpi/collect.ts
// and the F5 spike's sources.ts): the active tree's topics, note placements, the notes' source
// groups and stored vectors, and the structure events of every applied change-set.
import type pg from "pg";

import { createTopicTreeLoadRepository } from "@app/db";

import type {
  LoadedSnapshot,
  SnapshotChangeSet,
  SnapshotEvent,
  SnapshotNote,
  SnapshotPlacement,
  SnapshotTopic
} from "./snapshot.js";

const byId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export async function readLibrary(pool: pg.Pool, name: string): Promise<LoadedSnapshot> {
  const repository = createTopicTreeLoadRepository(pool);
  const treeId = await repository.activeTreeId();
  if (!treeId) throw new Error(`${name}: the clone has no active topic tree.`);
  const skeleton = await repository.loadSkeleton(treeId);
  if (!skeleton) throw new Error(`${name}: the active tree could not be read.`);
  const space = skeleton.tree.space;

  const topicRows = await pool.query<{
    id: string;
    parent_id: string | null;
    position: number;
    role: "root" | "topic";
    title: string | null;
    retired: boolean;
  }>(
    `select id, parent_id, position, role, title, retired_at is not null as retired
       from topics where tree_id = $1 order by id`,
    [treeId]
  );
  const topics: SnapshotTopic[] = topicRows.rows.map((r) => ({
    id: r.id,
    parentId: r.parent_id,
    position: r.position,
    role: r.role,
    title: r.title,
    retired: r.retired
  }));

  const placementRows = await pool.query<{ note_id: string; rank: number; topic_id: string }>(
    `select note_id, rank, topic_id from topic_placements
      where tree_id = $1 and item_kind = 'note' order by note_id, rank`,
    [treeId]
  );
  const placements: SnapshotPlacement[] = placementRows.rows.map((r) => ({
    noteId: r.note_id,
    rank: r.rank,
    topicId: r.topic_id
  }));

  const placedIds = [...new Set(placements.map((p) => p.noteId))].sort(byId);
  const noteRows = await pool.query<{ id: string; group_id: string }>(
    `select id, created_from_source_item_id as group_id from atomic_notes where id = any($1::uuid[])`,
    [placedIds]
  );
  const groupOf = new Map(noteRows.rows.map((r) => [r.id, r.group_id] as const));

  const loaded = await repository.loadItemVectors(
    space,
    placedIds.map((id) => ({ kind: "note" as const, id }))
  );
  const rowOf = new Map(loaded.keys.map((key, row) => [key.slice("note:".length), row] as const));
  const dim = space.dimensions;
  const vectors = loaded.matrix.data.slice(0, loaded.keys.length * dim);
  const notes: SnapshotNote[] = placedIds.map((id) => ({
    id,
    groupId: groupOf.get(id) ?? id,
    vectorRow: rowOf.get(id) ?? -1
  }));

  const rebuild = await pool.query<{ g: string | null }>(
    `select coalesce(
       (select max(generation) from topic_change_sets
         where tree_id = $1 and status = 'applied' and origin = 'rebuild'),
       (select max(generation) from topic_change_sets
         where tree_id = $1 and status = 'applied' and origin = 'build')) as g`,
    [treeId]
  );
  const changeSetRows = await pool.query<{ generation: string; origin: string }>(
    `select generation, origin from topic_change_sets
      where tree_id = $1 and status = 'applied' order by generation`,
    [treeId]
  );
  const changeSets: SnapshotChangeSet[] = changeSetRows.rows.map((r) => ({
    generation: Number(r.generation),
    origin: r.origin
  }));
  const undone = await pool.query<{ n: string }>(
    `select count(*) as n from topic_change_sets where tree_id = $1 and status = 'undone'`,
    [treeId]
  );
  if (Number(undone.rows[0]!.n) > 0)
    throw new Error(`${name}: undone change-sets exist; the replay does not model them.`);
  const eventRows = await pool.query<{
    generation: string;
    seq: number;
    op: string;
    topic_id: string | null;
    item_id: string | null;
    before: Record<string, unknown> | null;
    after: Record<string, unknown> | null;
  }>(
    `select cs.generation, e.seq, e.op, e.topic_id, e.item_id, e.before, e.after
       from topic_structure_events e
       join topic_change_sets cs on cs.id = e.change_set_id
      where cs.tree_id = $1 and cs.status = 'applied'
        and (e.item_kind = 'note'
             or e.op in ('topic.create', 'topic.retire', 'topic.restore', 'topic.move'))
      order by cs.generation, e.seq`,
    [treeId]
  );
  const events: SnapshotEvent[] = eventRows.rows.map((r) => ({
    generation: Number(r.generation),
    seq: r.seq,
    op: r.op,
    topicId: r.topic_id,
    itemId: r.item_id,
    before: r.before,
    after: r.after
  }));

  return {
    snapshot: {
      name,
      treeId,
      treeGeneration: skeleton.tree.generation,
      spaceKey: space.spaceKey,
      dimensions: dim,
      rebuildGeneration: Number(rebuild.rows[0]!.g ?? 0),
      topics,
      placements,
      notes,
      changeSets,
      events
    },
    vectors
  };
}
