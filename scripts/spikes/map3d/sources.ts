// The clone readers of the 3D map spike (§2.1), read only (the pattern of scripts/kpi/collect.ts and
// F5's scripts/spikes/atlas/sources.ts). A scratch clone is started through
// scripts/lib/profile-server.ts and read in one `repeatable read, read only` transaction:
//  - every live topic of the active tree: id, parent, title;
//  - every note's primary placement (rank 0) on a live topic, its title and creation time, and its
//    source's id and creation time (the order (a4) replays);
//  - each placed note's stored vector in the active tree's embedding space (through the topic service's
//    own load repository, which reads only vectors of exactly that space);
//  - the reference "now" (the latest placed note's creation time, unless given) and the start of the
//    "new this week" window, computed as the read model computes it (`topicWindowStartSql`: local
//    midnight six days before the reference day, in this process's time zone);
//  - facts the gate needs: live notes with no placement, the change-set history's shape (route R), and
//    the notes placed by "place" change-sets after the tree's build (the seed's held-back notes).
import type pg from "pg";

import { createTopicTreeLoadRepository, topicReadDefaults, topicWindowStartSql } from "@app/db";

import { startProfileServer } from "../../lib/profile-server.js";

export interface CloneTopic {
  id: string;
  parentId: string | null;
  title: string;
}

export interface CloneNote {
  id: string;
  topicId: string;
  title: string;
  createdAt: number;
  sourceId: string;
  sourceCreatedAt: number;
}

export interface ChangeSetFacts {
  applied: number;
  undone: number;
  origins: Record<string, number>;
  /** The generation of the last build or rebuild (the tree's bootstrap). */
  lastBootstrapGeneration: number | null;
  /** Notes the first applied change-set placed (route R: a build places nearly everything at once). */
  placedByFirstChangeSet: number;
  firstGeneration: number | null;
}

export interface CloneRead {
  dataset: string;
  treeId: string;
  treeGeneration: number;
  spaceKey: string;
  spaceDimensions: number;
  topics: CloneTopic[];
  notes: CloneNote[];
  /** Stored vectors of placed notes in the active space (unit length). */
  vectors: Map<string, Float32Array>;
  vectorsMissing: number;
  vectorsStale: number;
  /** Live notes (not rejected or archived) with no rank-0 placement on a live topic. */
  unplacedNotes: number;
  now: string;
  nowSource: "latest placed note" | "--now";
  weekStart: string;
  timeZone: string;
  /** Notes whose rank-0 placement was made by a "place" change-set after the last bootstrap. */
  placedAfterBootstrap: { generation: number; noteIds: string[] }[];
  changeSets: ChangeSetFacts;
}

const byId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

async function knownZone(pool: pg.Pool): Promise<string> {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const result = await pool.query<{ known: boolean }>(
    "select exists (select 1 from pg_timezone_names where name = $1) as known",
    [zone]
  );
  return result.rows[0]?.known ? zone : "UTC";
}

export async function readClone(
  pool: pg.Pool,
  dataset: string,
  options: { now?: string } = {}
): Promise<CloneRead> {
  const repository = createTopicTreeLoadRepository(pool);
  const treeId = await repository.activeTreeId();
  if (!treeId) throw new Error(`${dataset}: the clone has no active topic tree.`);
  const skeleton = await repository.loadSkeleton(treeId);
  if (!skeleton) throw new Error(`${dataset}: the active tree could not be read.`);
  const space = skeleton.tree.space;

  const topicRows = await pool.query<{
    id: string;
    parent_id: string | null;
    title: string | null;
  }>(
    `select id, parent_id, title from topics where tree_id = $1 and retired_at is null order by id`,
    [treeId]
  );
  const topics: CloneTopic[] = topicRows.rows.map((row) => ({
    id: row.id,
    parentId: row.parent_id,
    title: row.title ?? ""
  }));
  const noteRows = await pool.query<{
    id: string;
    topic_id: string;
    title: string;
    created_at: Date;
    source_id: string;
    source_created_at: Date | null;
  }>(
    `select n.id, p.topic_id, n.title, n.created_at, n.created_from_source_item_id as source_id,
            s.created_at as source_created_at
       from topic_placements p
       join topics t on t.id = p.topic_id and t.retired_at is null
       join atomic_notes n on n.id = p.note_id
       left join source_items s on s.id = n.created_from_source_item_id
      where p.tree_id = $1 and p.item_kind = 'note' and p.rank = 0
      order by n.id`,
    [treeId]
  );
  const notes: CloneNote[] = noteRows.rows.map((row) => ({
    id: row.id,
    topicId: row.topic_id,
    title: row.title,
    createdAt: row.created_at.getTime(),
    sourceId: row.source_id,
    sourceCreatedAt: (row.source_created_at ?? row.created_at).getTime()
  }));
  const unplaced = await pool.query<{ n: string }>(
    `select count(*)::text as n from atomic_notes n
      where n.status not in ('rejected', 'archived')
        and not exists (select 1 from topic_placements p join topics t on t.id = p.topic_id and t.retired_at is null
                         where p.tree_id = $1 and p.note_id = n.id and p.rank = 0)`,
    [treeId]
  );
  const loaded = await repository.loadItemVectors(
    space,
    notes.map((note) => ({ kind: "note" as const, id: note.id }))
  );
  const vectors = new Map<string, Float32Array>();
  const dim = space.dimensions;
  loaded.keys.forEach((key, row) => {
    vectors.set(key.slice("note:".length), loaded.matrix.data.slice(row * dim, (row + 1) * dim));
  });

  const latest = notes.reduce(
    (max, note) => Math.max(max, note.createdAt),
    Number.NEGATIVE_INFINITY
  );
  const now = options.now ?? new Date(Number.isFinite(latest) ? latest : 0).toISOString();
  const timeZone = await knownZone(pool);
  const week = await pool.query<{ since: Date }>(
    `select ${topicWindowStartSql("$1::timestamptz", "$2::text", "$3::int")} as since`,
    [now, timeZone, topicReadDefaults.recentDays]
  );

  const csRows = await pool.query<{ generation: string; origin: string; status: string }>(
    `select generation::text, origin, status from topic_change_sets where tree_id = $1 order by generation`,
    [treeId]
  );
  const origins: Record<string, number> = {};
  let applied = 0;
  let undone = 0;
  let lastBootstrap: number | null = null;
  let first: number | null = null;
  for (const row of csRows.rows) {
    if (row.status === "undone") undone += 1;
    if (row.status !== "applied") continue;
    applied += 1;
    origins[row.origin] = (origins[row.origin] ?? 0) + 1;
    const generation = Number(row.generation);
    if (first === null) first = generation;
    if (row.origin === "build" || row.origin === "rebuild") lastBootstrap = generation;
  }
  const placedFirst = await pool.query<{ n: string }>(
    `select count(*)::text as n from topic_structure_events e
       join topic_change_sets cs on cs.id = e.change_set_id
      where cs.tree_id = $1 and cs.status = 'applied' and cs.generation = $2 and e.item_kind = 'note'`,
    [treeId, first ?? -1]
  );
  const placedRows = await pool.query<{ generation: string; item_id: string }>(
    `select cs.generation::text, e.item_id from topic_structure_events e
       join topic_change_sets cs on cs.id = e.change_set_id
      where cs.tree_id = $1 and cs.status = 'applied' and cs.origin = 'place'
        and cs.generation > $2 and e.item_kind = 'note' and e.op = 'item.place'
      order by cs.generation, e.item_id`,
    [treeId, lastBootstrap ?? -1]
  );
  const placedNow = new Set(notes.map((note) => note.id));
  const groups = new Map<number, string[]>();
  for (const row of placedRows.rows) {
    if (!placedNow.has(row.item_id)) continue;
    const generation = Number(row.generation);
    const list = groups.get(generation) ?? [];
    list.push(row.item_id);
    groups.set(generation, list);
  }

  return {
    dataset,
    treeId,
    treeGeneration: skeleton.tree.generation,
    spaceKey: space.spaceKey,
    spaceDimensions: dim,
    topics,
    notes,
    vectors,
    vectorsMissing: loaded.missing.length,
    vectorsStale: loaded.stale.length,
    unplacedNotes: Number(unplaced.rows[0]?.n ?? 0),
    now,
    nowSource: options.now ? "--now" : "latest placed note",
    weekStart: week.rows[0]!.since.toISOString(),
    timeZone,
    placedAfterBootstrap: [...groups.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([generation, noteIds]) => ({ generation, noteIds: noteIds.sort(byId) })),
    changeSets: {
      applied,
      undone,
      origins,
      lastBootstrapGeneration: lastBootstrap,
      placedByFirstChangeSet: Number(placedFirst.rows[0]?.n ?? 0),
      firstGeneration: first
    }
  };
}

/** Starts a scratch clone, reads it in one read-only snapshot and stops the server before returning. */
export async function readScratchClone(
  profileDir: string,
  dataset: string,
  repoRoot: string,
  options: { now?: string } = {}
): Promise<CloneRead> {
  const pgModule = (await import("pg")).default;
  const server = await startProfileServer(profileDir, { repoRoot, allowIncomplete: true });
  const pool = new pgModule.Pool({
    connectionString: server.connectionString,
    max: 1,
    options: "-c default_transaction_read_only=on -c statement_timeout=300000"
  });
  try {
    const client = await pool.connect();
    try {
      await client.query("begin isolation level repeatable read read only");
      const single = { query: client.query.bind(client) } as unknown as pg.Pool;
      const read = await readClone(single, dataset, options);
      await client.query("commit");
      return read;
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
    await server.stop();
  }
}

/**
 * §3 (a)'s start count: the rank-0 note placements on live topics of the active tree (the rows
 * readClone takes as placed notes), on a scratch clone, read only; the server is stopped before return.
 */
export async function countScratchClone(profileDir: string, repoRoot: string): Promise<number> {
  const pgModule = (await import("pg")).default;
  const server = await startProfileServer(profileDir, { repoRoot, allowIncomplete: true });
  const pool = new pgModule.Pool({
    connectionString: server.connectionString,
    max: 1,
    options: "-c default_transaction_read_only=on -c statement_timeout=300000"
  });
  try {
    const treeId = await createTopicTreeLoadRepository(pool).activeTreeId();
    if (!treeId) throw new Error(`${profileDir}: the clone has no active topic tree.`);
    const result = await pool.query<{ n: string }>(
      `select count(*)::text as n
         from topic_placements p
         join topics t on t.id = p.topic_id and t.retired_at is null
         join atomic_notes n on n.id = p.note_id
        where p.tree_id = $1 and p.item_kind = 'note' and p.rank = 0`,
      [treeId]
    );
    return Number(result.rows[0]?.n ?? Number.NaN);
  } finally {
    await pool.end();
    await server.stop();
  }
}
