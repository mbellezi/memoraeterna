// The Atlas lens's read of the IPC (F7, the owner's request of 2026-11-30): the whole active tree as
// a geography. Territories come from the tree (a weighted Voronoi treemap, `map3d-atlas/v1`, the
// layout of `docs/spikes/map3d-f6.md` §2.2), each note sits inside its own topic's territory by its
// embedding, and the relief is the notes' semantic density. The layout is computed whole on every
// read and stored nowhere: it is presentation state, and it changes when the tree does (the owner
// accepted that for now; the spike's stability verdict stands).
import { z } from "zod";

/** The channels of the area, `app:topics:*`. */
export const topicsAtlasChannels = {
  topicsAtlas: "app:topics:atlas"
} as const;

const coordinate = z.number().finite();

export const TopicsAtlasTopicSchema = z
  .object({
    id: z.string().uuid(),
    /** Null for a first-level topic (an area): the root itself is not listed. */
    parentId: z.string().uuid().nullable(),
    /** 1 for an area. */
    depth: z.number().int().min(1),
    title: z.string().nullable(),
    /** `--graph-topic-1..6`, the topic's own hue (`topics.hues`). */
    hue: z.number().int().min(0).max(5),
    /** The first-level ancestor (itself for an area). */
    areaId: z.string().uuid(),
    /** Current notes placed in the topic and below it. */
    notes: z.number().int().min(0),
    /** Of `notes`, those created this week. */
    newNotes: z.number().int().min(0),
    /** The territory: one simple polygon, flat x, y pairs, nested inside its parent's. */
    polygon: z.array(coordinate),
    /** A point well inside the territory, for its name. */
    anchor: z.tuple([coordinate, coordinate]),
    /** The radius of the largest circle that fits in the territory around `anchor`. */
    reach: z.number().min(0)
  })
  .strict();
export type TopicsAtlasTopic = z.infer<typeof TopicsAtlasTopicSchema>;

export const TopicsAtlasNoteSchema = z
  .object({
    id: z.string().uuid(),
    topicId: z.string().uuid(),
    title: z.string(),
    x: coordinate,
    y: coordinate,
    /**
     * How closely the note agrees with its nearest siblings in its own topic, ranked over the map:
     * 0 the loosest note of the library, 1 the tightest (the relief's variable).
     */
    density: z.number().min(0).max(1),
    isNew: z.boolean()
  })
  .strict();
export type TopicsAtlasNote = z.infer<typeof TopicsAtlasNoteSchema>;

export const TopicsAtlasSchema = z
  .object({
    /** The tree's generation the map was drawn from. */
    generation: z.number().int().min(0),
    /** The square the map lives in: [minX, minY, side]. */
    frame: z.tuple([coordinate, coordinate, z.number().positive()]),
    /** The map's outline (the root's polygon), flat x, y pairs. */
    outline: z.array(coordinate),
    /** Every live topic but the root, parents before children. */
    topics: z.array(TopicsAtlasTopicSchema),
    notes: z.array(TopicsAtlasNoteSchema),
    /** Heights in [0, 1] on a `size` × `size` grid over `frame`, row-major (y rows, x columns). */
    relief: z
      .object({
        size: z.number().int().min(2).max(512),
        heights: z.array(z.number().min(0).max(1))
      })
      .strict()
  })
  .strict();
export type TopicsAtlas = z.infer<typeof TopicsAtlasSchema>;

/** Null: the library has no tree yet, or the tree has no topic or no note to draw. */
export const TopicsAtlasAnswerSchema = TopicsAtlasSchema.nullable();
export type TopicsAtlasAnswer = z.infer<typeof TopicsAtlasAnswerSchema>;

/** The member `window.app.topics.atlas` as this area defines it. */
export interface TopicsAtlasApi {
  /** The whole tree as a map, computed off the main thread; read only, no AI. */
  atlas: () => Promise<TopicsAtlasAnswer>;
}
