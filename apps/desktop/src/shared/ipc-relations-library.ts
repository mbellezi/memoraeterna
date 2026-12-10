// The relations-library area of the IPC (F7, the owner's request of 2026-12-10): every note of the
// active tree with its topic, and the shown relations among them, for the Map › Grafo's whole-library
// views ("Todos os ramos" and "Globo 3D"). One bounded read: the most connected notes first when the
// library is larger than the limit, and the answer says so (`truncated`). Layout is presentation
// state of the renderer; nothing here places a note.
import { NoteRelationBandSchema, NoteRelationDirectionSchema } from "@app/domain";
import { z } from "zod";

import { RelationBranchStanceSchema } from "./ipc-relations-branch";

export const relationsLibraryChannels = {
  library: "app:relations:library"
} as const;

/** The bounds of a request and the defaults a request leaves out. */
export const relationsLibraryLimits = {
  noteDefault: 6000,
  noteMax: 20000,
  relationDefault: 24000,
  relationMax: 60000
} as const;

const uuid = z.string().uuid();
const count = z.number().int().min(0);

export const RelationsLibraryInputSchema = z
  .object({
    noteLimit: z
      .number()
      .int()
      .min(1)
      .max(relationsLibraryLimits.noteMax)
      .default(relationsLibraryLimits.noteDefault),
    relationLimit: z
      .number()
      .int()
      .min(1)
      .max(relationsLibraryLimits.relationMax)
      .default(relationsLibraryLimits.relationDefault)
  })
  .strict();
export type RelationsLibraryInput = z.input<typeof RelationsLibraryInputSchema>;
export type RelationsLibraryRequest = z.output<typeof RelationsLibraryInputSchema>;

export const RelationsLibraryTopicSchema = z
  .object({
    id: uuid,
    /** Null for a first-level topic (an area, a "ramo"): the root itself is not listed. */
    parentId: uuid.nullable(),
    /** 1 for an area. */
    depth: z.number().int().min(1),
    /** "" for an unnamed topic: the interface localizes the label. */
    title: z.string(),
    /** `--graph-topic-1..6`, the topic's own hue (`topics.hues`), the same every lens draws it in. */
    hue: z.number().int().min(0).max(5),
    /** The first-level ancestor (itself for an area). */
    areaId: uuid,
    /** Current notes placed in the topic and below it (the whole library's, not only those drawn). */
    notes: count
  })
  .strict();
export type RelationsLibraryTopic = z.infer<typeof RelationsLibraryTopicSchema>;

export const RelationsLibraryNoteSchema = z
  .object({
    id: uuid,
    title: z.string(),
    /** Null for a note with no place yet (Unsorted, on the root); otherwise one of `topics`. */
    topicId: uuid.nullable(),
    /** Shown relations of the note in the whole library (not only those drawn). */
    degree: count,
    /** When the note was created: ISO-8601 in UTC ("Z"), for the Grafo's time filters. */
    createdAt: z.string().datetime(),
    /**
     * The source the note was made from: its own (a sub-source's note names the sub-source, not the
     * root container); null when that source no longer exists.
     */
    sourceId: uuid.nullable()
  })
  .strict();
export type RelationsLibraryNote = z.infer<typeof RelationsLibraryNoteSchema>;

export const RelationsLibraryEdgeSchema = z
  .object({
    id: uuid,
    /** `a` and `b` as stored (lower ID first); both are in `notes`. */
    a: uuid,
    b: uuid,
    /** As `relations.branch`: `lo_to_hi` is a to b, `hi_to_lo` b to a; `unknown` has no arrow. */
    direction: NoteRelationDirectionSchema,
    type: z.string().min(1),
    stance: RelationBranchStanceSchema,
    band: NoteRelationBandSchema.nullable(),
    /** A suggestion still waiting; a kept one keeps its band but is a connection. */
    suggested: z.boolean()
  })
  .strict();
export type RelationsLibraryEdge = z.infer<typeof RelationsLibraryEdgeSchema>;

export const RelationsLibraryResultSchema = z
  .object({
    /** Every live topic of the active tree below the root: by depth, then title, then ID. */
    topics: z.array(RelationsLibraryTopicSchema),
    /** Ranked by degree, then recency, then ID. */
    notes: z.array(RelationsLibraryNoteSchema).max(relationsLibraryLimits.noteMax),
    /** Shown relations among `notes`, strongest first. */
    edges: z.array(RelationsLibraryEdgeSchema).max(relationsLibraryLimits.relationMax),
    /** Current notes of the library in all, drawn or not. */
    noteTotal: count,
    /** Shown relations among the library's current notes in all, drawn or not. */
    relationTotal: count,
    /** A note or a relation was left out by a limit. */
    truncated: z.boolean()
  })
  .strict();
export type RelationsLibraryResult = z.infer<typeof RelationsLibraryResultSchema>;

/** Null when the library has no active tree yet. */
export const RelationsLibraryAnswerSchema = RelationsLibraryResultSchema.nullable();

/** `window.app.relations.library` as this area defines it. */
export interface RelationsLibraryApi {
  library: (input?: RelationsLibraryInput) => Promise<RelationsLibraryResult | null>;
}
