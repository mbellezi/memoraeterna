import { z } from "zod";

import { NoteRelationDirectionSchema } from "./knowledge.js";
import { BacklinkAnchorSchema, objectPreviewMaxLength } from "./objects.js";
import { ObjectNeighborhoodEdgeStateSchema } from "./object-neighborhood.js";
import { notePageLimits, withinCharacters } from "./note-page.js";
import { relationConfidenceWords } from "./relation-confidence.js";
import { topicReadLimits } from "./topics.js";

/**
 * `objects.relationDetail` (F6 T186, ND14; spec 3.3): what the evidence card of one relation, the
 * Inbox relation item and the dial's readout need, read for up to `relationDetailLimits.ids`
 * relations at once. Every field is stored or derived from stored rows: nothing is generated here,
 * and no model is asked. A relation is answered only while it is shown (applied, kept or
 * suggested, between two current notes; `note-relation-sql.ts` decides); any other id is listed in
 * `missing`.
 */
export const relationDetailLimits = {
  /** Relations one call answers. */
  ids: 20,
  /** A passage excerpt, plain text (the objects layer's preview bound). */
  excerptCharacters: objectPreviewMaxLength,
  /** The stored explanation, as the Note page reads it (the written text, note references expanded). */
  explanationCharacters: notePageLimits.explanationCharacters,
  /** A topic title of `otherPath`. */
  pathTitleCharacters: 200,
  /** The longest decider key: a model's key is a hash, so it is cut, never a sentence. */
  deciderKeyCharacters: 120,
  /** The longest model name of the writer. */
  modelCharacters: 120
} as const;

const boundedText = (max: number) => z.string().refine((value) => withinCharacters(value, max));

/** An id as the store keeps it: lower case, so `A1` and `a1` are one id (as `parseObjectAddress` reads it). */
const lowerUuid = z
  .string()
  .uuid()
  .transform((value) => value.toLowerCase());

/**
 * The stored relation type, bounded as the Note page's relation rows bound it
 * (`NotePageRelationSchema`), so the two reads cannot disagree. The database holds only the closed
 * vocabulary (a check on `relation_type`), every value of which is within the bound.
 */
export const RelationDetailTypeSchema = z.string().min(1).max(40);

export const RelationDetailInputSchema = z
  .object({
    relationIds: z
      .array(lowerUuid)
      .min(1)
      .max(relationDetailLimits.ids)
      .refine((ids) => new Set(ids).size === ids.length, {
        message: "Relation IDs must be unique."
      }),
    /**
     * The note the card is read from (optional): `otherPath` is the path of the endpoint that is
     * not this note. Without it, or when it is no endpoint of the relation, `otherPath` is null.
     */
    noteId: lowerUuid.optional()
  })
  .strict();
export type RelationDetailInput = z.input<typeof RelationDetailInputSchema>;

/** The evidence passage of one endpoint: its primary chunk, with the address anchor to open it. */
export const RelationPassageRefSchema = z
  .object({
    sourceId: z.string().uuid(),
    chunkId: z.string().uuid(),
    excerpt: boundedText(relationDetailLimits.excerptCharacters),
    /** `passage=<chunkId>`, the anchor of the object address that opens the passage. */
    anchor: BacklinkAnchorSchema
  })
  .strict();
export type RelationPassageRef = z.infer<typeof RelationPassageRefSchema>;

/**
 * Who decided the relation: the owner (a kept or removed verdict is final), a model decider (its
 * key is the stored decider key, cut), a rule, or nobody on record (a relation from before the
 * decider was recorded; key `unknown`).
 */
export const relationDeciderKinds = ["owner", "model", "rule", "unknown"] as const;
export const RelationDeciderSchema = z
  .object({
    key: z.string().min(1).max(relationDetailLimits.deciderKeyCharacters),
    kind: z.enum(relationDeciderKinds)
  })
  .strict();

/** Who wrote the stored explanation: the local model, a remote one or the owner. */
export const relationWriterKinds = ["local", "remote", "owner"] as const;
export const RelationWriterSchema = z
  .object({
    kind: z.enum(relationWriterKinds),
    model: z.string().min(1).max(relationDetailLimits.modelCharacters).nullable(),
    writtenAt: z.string().datetime()
  })
  .strict();

export const RelationDetailSchema = z
  .object({
    id: z.string().uuid(),
    kind: z.enum(["note"]),
    /** The canonical pair, sorted by ID (`lo < hi`); the direction says how it reads. */
    lo: z.string().uuid(),
    hi: z.string().uuid(),
    /** The direction it may be shown in (decision 31b): a typer's guess reads as `unknown`. */
    direction: NoteRelationDirectionSchema,
    /** The stored type; a relation with none reads `related`. */
    type: RelationDetailTypeSchema,
    state: ObjectNeighborhoodEdgeStateSchema,
    /** `confidenceBand(probability)`: `unknown` when no probability is stored. */
    confidence: z.enum(relationConfidenceWords),
    /** The stored calibrated probability, shown only as a rounded percentage; null when none. */
    probability: z.number().min(0).max(1).nullable(),
    decider: RelationDeciderSchema,
    /** The latest time the owner kept or removed this relation; null when the owner never did. */
    ownerVerdictAt: z.string().datetime().nullable(),
    /** The evidence on both endpoints (`lo` is the lower ID's note); null when a note has none. */
    passages: z
      .object({
        lo: RelationPassageRefSchema.nullable(),
        hi: RelationPassageRefSchema.nullable()
      })
      .strict(),
    /** The stored explanation while it is current for the notes' text; never generated here. */
    explanation: boundedText(relationDetailLimits.explanationCharacters).nullable(),
    /** Who wrote `explanation` and when; null when none is stored or its provenance is unknown. */
    writer: RelationWriterSchema.nullable(),
    /** True when the shown direction is an arrow: the owner or the decider gave it (or a legacy row). */
    directionShown: z.boolean(),
    /**
     * The topics from the first level down to the primary topic of the other endpoint (`noteId`'s
     * counterpart); null without `noteId` or when that note has no place in the tree.
     */
    otherPath: z
      .array(boundedText(relationDetailLimits.pathTitleCharacters))
      .max(topicReadLimits.shapeDepthMax)
      .nullable()
  })
  .strict();
export type RelationDetail = z.infer<typeof RelationDetailSchema>;

export const RelationDetailResultSchema = z
  .object({
    relations: z.array(RelationDetailSchema).max(relationDetailLimits.ids),
    /** Ids that are no shown relation (unknown, removed, withdrawn or between notes no longer current). */
    missing: z.array(z.string().uuid()).max(relationDetailLimits.ids)
  })
  .strict();
export type RelationDetailResult = z.infer<typeof RelationDetailResultSchema>;
