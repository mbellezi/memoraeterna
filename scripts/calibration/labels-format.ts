import { z } from "zod";

/**
 * `memora-labels/v1` (F6 spec 3.9, D28): the owner's verdicts, read back from the stores, as ids,
 * scores and hashes only (never text). T226 writes labels into scratch clones and T227's dry run
 * reads this document; both parse it through `parseLabels`, so a change of shape is one edit here.
 */
export const labelsSchemaId = "memora-labels/v1";

/** The Inbox kinds of F4 D29 plus `suggestion` (F5 D33), one export section each. */
export const labelInboxKinds = [
  "review",
  "quarantined",
  "contradiction",
  "suggestion",
  "withdrawn",
  "duplicate",
  "obsidian_conflict",
  "budget",
  "backlog"
] as const;
export type LabelInboxKind = (typeof labelInboxKinds)[number];

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u);
const instant = z.string().datetime({ offset: true });

export const relationVerdictSchema = z.enum(["kept", "removed"]);
export const changeSetVerdictSchema = z.enum(["applied", "declined", "reverted"]);
export const findingVerdictSchema = z.enum(["declined", "resolved"]);

/** One decider's verdict on the pair (`relation_decisions`): scores per direction and the hashes. */
export const labelDecisionSchema = z
  .object({
    deciderKey: z.string().min(1),
    scoreScale: z.enum(["probability", "log_odds"]),
    scoreLoHi: z.number().nullable(),
    scoreHiLo: z.number().nullable(),
    loHash: z.string().min(1),
    hiHash: z.string().min(1)
  })
  .strict();
export type LabelDecision = z.infer<typeof labelDecisionSchema>;

/** The owner's Keep or Remove of one note relation (`relation_events` of kind `kept` / `removed`). */
export const noteRelationLabelSchema = z
  .object({
    pair: z.tuple([uuid, uuid]),
    relationId: uuid.nullable(),
    verdict: relationVerdictSchema,
    at: instant,
    /** The Inbox kind the relation was listed under when it was decided; null: inline only. */
    inboxKind: z.enum(["suggestion", "contradiction", "withdrawn"]).nullable(),
    /** The relation row the verdict replaced (band, calibrated probability, type, decider). */
    before: z
      .object({
        band: z.enum(["apply", "suggest"]).nullable(),
        probability: z.number().nullable(),
        type: z.string().nullable(),
        deciderKey: z.string().nullable()
      })
      .strict(),
    decisions: z.array(labelDecisionSchema),
    /**
     * For a calibration sample's verdict (CALSAMP), how the Inbox listed it and what the decider said:
     * the relation's `metadata.calibrationSample` (design, slice, place and slice size when listed,
     * list time and version, both directions' scores and raw types). Absent or null otherwise.
     */
    sample: z
      .record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]))
      .nullable()
      .optional()
  })
  .strict();
export type NoteRelationLabel = z.infer<typeof noteRelationLabelSchema>;

/**
 * The calibration sample's two sides for one generative decider (CALSAMP): below the pass, the
 * pairs the Inbox's rule finds eligible per slice of the pair's mean score (no per-slice limit);
 * at and above it, per bucket of the highest typed direction, the decisions, the relations stored,
 * the typer's vetoes, the pairs with no relation row (cut by the per-note cap or not linked yet) and
 * the raw types: the filters a pair above the pass went through before it could reach the owner.
 */
export const calibrationSampleCoverageSchema = z
  .object({
    deciderKey: z.string().min(1),
    lower: z.number(),
    pass: z.number(),
    sliceWidth: z.number(),
    slices: z.array(
      z
        .object({
          slice: z.number().int(),
          lower: z.number(),
          eligible: z.number().int().nonnegative()
        })
        .strict()
    ),
    abovePass: z.array(
      z
        .object({
          bucket: z.number().int(),
          lower: z.number(),
          decisions: z.number().int().nonnegative(),
          relations: z.number().int().nonnegative(),
          typerVetoes: z.number().int().nonnegative(),
          noRow: z.number().int().nonnegative(),
          rawTypes: z.record(z.string(), z.number().int().nonnegative())
        })
        .strict()
    )
  })
  .strict();
export type CalibrationSampleCoverage = z.infer<typeof calibrationSampleCoverageSchema>;

export const changeSetLabelSchema = z
  .object({
    id: uuid,
    /** The envelope's store: `topic`, `relation` or `overview`. */
    store: z.string().min(1),
    /** The store's own kind (a topic change-set's origin, a relation pass's kind). */
    kind: z.string().min(1),
    risk: z.enum(["low", "medium", "high"]),
    verdict: changeSetVerdictSchema,
    /**
     * True only for a change-set the owner dismissed and for a relation pass the owner kept
     * (`review_status = 'kept'`); false for an automatic apply, an `undo` change-set and anything the
     * engine or the Gardener closed. A kept pass that was undone later reads `reverted` (the view
     * checks the outcome first) with `ownerVerdict: true`. A topic or overview proposal the owner
     * applied is not told from an automatic apply by the stores: it reads false. Filter labels on
     * this field and `findings[].by`.
     */
    ownerVerdict: z.boolean(),
    /** When the change-set was made: the view keeps no decision time (a review stores none). */
    at: instant
  })
  .strict();
export type ChangeSetLabel = z.infer<typeof changeSetLabelSchema>;

export const findingLabelSchema = z
  .object({
    id: uuid,
    kind: z.string().min(1),
    risk: z.enum(["low", "medium", "high"]),
    verdict: findingVerdictSchema,
    /** `owner` for a dismissal; null for a finding that stopped holding. */
    by: z.literal("owner").nullable(),
    at: instant
  })
  .strict();
export type FindingLabel = z.infer<typeof findingLabelSchema>;

/**
 * One closed Inbox item, in its store's verdict words (relations `kept` / `removed`, change-sets
 * `applied` / `declined` / `reverted`, findings and quarantines `declined` / `resolved`, a vault
 * conflict `resolved`). `source` names the store; `detail` holds ids, hashes and enums only.
 */
export const inboxLabelSchema = z
  .object({
    key: z.string().min(1),
    verdict: z.string().min(1),
    at: instant,
    source: z.enum([
      "relation_events",
      "change_sets",
      "gardener_findings",
      "jobs",
      "obsidian_editorial_operations",
      "obsidian_projection_revisions"
    ]),
    /** False only for a quarantine dismissal: it holds until a newer quarantine of the subject. */
    durable: z.boolean(),
    detail: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]))
  })
  .strict();
export type InboxLabel = z.infer<typeof inboxLabelSchema>;

export const excludedSchema = z
  .object({
    source: z.string().min(1),
    reason: z.string().min(1),
    count: z.number().int().nonnegative()
  })
  .strict();

export const labelsDocumentSchema = z
  .object({
    schema: z.literal(labelsSchemaId),
    profile: z.string().min(1),
    exportedAt: instant,
    commit: z.string().min(1),
    noteRelations: z.array(noteRelationLabelSchema),
    inbox: z
      .object({
        review: z.array(inboxLabelSchema),
        quarantined: z.array(inboxLabelSchema),
        contradiction: z.array(inboxLabelSchema),
        suggestion: z.array(inboxLabelSchema),
        withdrawn: z.array(inboxLabelSchema),
        duplicate: z.array(inboxLabelSchema),
        obsidian_conflict: z.array(inboxLabelSchema),
        budget: z.array(inboxLabelSchema),
        backlog: z.array(inboxLabelSchema)
      })
      .strict(),
    changeSets: z.array(changeSetLabelSchema),
    findings: z.array(findingLabelSchema),
    /** What was read and left out, with the reason (open items, unmapped values, repeats). */
    excluded: z.array(excludedSchema),
    /** Sections that could not be read (a missing table or column), never a failed export. */
    gaps: z.array(z.string()),
    /** The calibration sample's coverage per generative decider (CALSAMP); absent in older exports. */
    calibrationSample: z.array(calibrationSampleCoverageSchema).optional()
  })
  .strict();
export type LabelsDocument = z.infer<typeof labelsDocumentSchema>;

/** Parses a `memora-labels/v1` document; throws a ZodError naming the first wrong field. */
export function parseLabels(value: unknown): LabelsDocument {
  return labelsDocumentSchema.parse(value);
}
