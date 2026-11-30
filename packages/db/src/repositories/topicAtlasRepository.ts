// The Atlas lens's read (F7, the owner's request of 2026-11-30): what the layout `map3d-atlas/v1`
// needs of the active topic tree, in one read. Every live topic with its hue, every current note at
// its primary placement, and each such note's stored vector in the tree's embedding space. Read
// only: no AI, no write. The layout itself is presentation state and is stored nowhere.
import type { PgPool } from "../client.js";
import { currentNoteSql } from "./note-relation-sql.js";
import { topicHueSql } from "./topicHueRepository.js";
import { topicReadDefaults, topicWindowStartSql } from "./topicReadRepository.js";
import { createTopicTreeLoadRepository } from "./topicTreeLoadRepository.js";

export interface TopicAtlasTopicRow {
  id: string;
  /** Null for the tree's root. */
  parentId: string | null;
  title: string | null;
  /** 0..5 (`--graph-topic-1..6`); null for the root. */
  hue: number | null;
}

export interface TopicAtlasNoteRow {
  id: string;
  topicId: string;
  title: string;
  /** Created inside the read model's "this week" window. */
  isNew: boolean;
}

export interface TopicAtlasRows {
  treeId: string;
  generation: number;
  dimensions: number;
  topics: TopicAtlasTopicRow[];
  /** In id order. */
  notes: TopicAtlasNoteRow[];
  /** Ids of the notes that have a stored vector in the tree's space, aligned with `vectors`' rows. */
  vectorIds: string[];
  /** Unit vectors, row-major, `dimensions` wide; it owns its buffer. */
  vectors: Float32Array;
}

export const topicAtlasSql = {
  topics: `select t.id, t.parent_id as "parentId", t.title
             from topics t
            where t.tree_id = $1 and t.retired_at is null
            order by t.id`,
  /** $1 the tree, $2 now, $3 the time zone, $4 the window's days. */
  notes: `select n.id, p.topic_id as "topicId", n.title,
                 n.created_at >= ${topicWindowStartSql("$2::timestamptz", "$3::text", "$4::int")} as "isNew"
            from topic_placements p
            join topics t on t.id = p.topic_id and t.retired_at is null
            join atomic_notes n on n.id = p.note_id
           where p.tree_id = $1 and p.item_kind = 'note' and p.rank = 0 and ${currentNoteSql("n")}
           order by n.id`,
  zone: "select exists (select 1 from pg_timezone_names where name = $1) as known"
} as const;

export function createTopicAtlasRepository(pool: PgPool) {
  return {
    /** Null when the library has no active tree. */
    async readAtlasRows(options: { now: Date; timeZone?: string }): Promise<TopicAtlasRows | null> {
      const load = createTopicTreeLoadRepository(pool);
      const treeId = await load.activeTreeId();
      if (!treeId) return null;
      const skeleton = await load.loadSkeleton(treeId);
      if (!skeleton) return null;
      const space = skeleton.tree.space;
      const wanted = options.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? "UTC";
      const known = await pool.query<{ known: boolean }>(topicAtlasSql.zone, [wanted]);
      const zone = known.rows[0]?.known ? wanted : "UTC";
      const [topicRows, hueRows, noteRows] = await Promise.all([
        pool.query<{ id: string; parentId: string | null; title: string | null }>(
          topicAtlasSql.topics,
          [treeId]
        ),
        pool.query<{ topicId: string; hue: number }>(topicHueSql.hues),
        pool.query<TopicAtlasNoteRow>(topicAtlasSql.notes, [
          treeId,
          options.now.toISOString(),
          zone,
          topicReadDefaults.recentDays
        ])
      ]);
      const hues = new Map(hueRows.rows.map((row) => [row.topicId, row.hue]));
      const loaded = await load.loadItemVectors(
        space,
        noteRows.rows.map((note) => ({ kind: "note" as const, id: note.id }))
      );
      const dim = space.dimensions;
      // The loader's matrix has room for every asked note; only the rows it filled are kept.
      const vectors = loaded.matrix.data.slice(0, loaded.keys.length * dim);
      return {
        treeId,
        generation: skeleton.tree.generation,
        dimensions: dim,
        topics: topicRows.rows.map((row) => ({ ...row, hue: hues.get(row.id) ?? null })),
        notes: noteRows.rows,
        vectorIds: loaded.keys.map((key) => key.slice("note:".length)),
        vectors
      };
    }
  };
}

export type TopicAtlasRepository = ReturnType<typeof createTopicAtlasRepository>;
