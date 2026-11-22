import {
  createAtomicNoteRelationRepository,
  createAtomicNoteRepository,
  createCalibrationSampleRepository,
  createJobRepository,
  createRelationMatchRunRepository,
  immediateJobDebounce,
  withTransaction,
  type CalibrationSampleRow,
  type NoteRelationWriteResult,
  type PgPool
} from "@app/db";
import type {
  AtomicNoteRelationType,
  RelationReviewInput,
  RelationReviewResult
} from "@app/domain";

import {
  linkRootOf,
  relationPromoteDedupeKey,
  relationPromoteJobType
} from "./relations/relation-link.js";
import { mapGenerativeRelationType, relationMatcherVersion } from "./relations/relation-matcher.js";

type Queryable = Parameters<typeof createAtomicNoteRelationRepository>[0];

/** The review changed nothing: roll the run back and answer the verdict that stands. */
class NothingToReview extends Error {
  constructor(readonly result: RelationReviewResult | null) {
    super("The relation has nothing to review.");
  }
}

/** What a review answered, and the two notes whose pages changed (none when nothing was written). */
export interface ReviewedRelation {
  result: RelationReviewResult;
  noteIds: string[];
}

/**
 * The verdict on a locked relation in run `runId`, with its `kept` or `removed` event (D14). Throws
 * `NothingToReview` when nothing was written: the relation is gone, or another verdict stands.
 */
async function decide(
  client: Queryable,
  runId: string,
  relationId: string,
  verdict: RelationReviewInput["verdict"],
  subjectNoteId?: string | null
): Promise<{ outcome: "kept" | "removed"; written: NoteRelationWriteResult }> {
  const relations = createAtomicNoteRelationRepository(client);
  // Keep may carry the owner's direction (decision 31b); the note must be one of the pair's.
  const written = await relations.review(
    relationId,
    verdict,
    runId,
    subjectNoteId === undefined ? undefined : { subjectAtomicNoteId: subjectNoteId }
  );
  if (!written) throw new NothingToReview(null);
  // The run and its event are kept only when the verdict was written.
  if (written.change !== "updated") {
    // A row that is locked and has no human verdict is always written: anything else would
    // answer a verdict that does not stand.
    if (written.relation.status === "pending_review")
      throw new Error("The relation changed while it was reviewed.");
    throw new NothingToReview({
      relationId,
      outcome: written.relation.status === "accepted" ? "kept" : "removed",
      changed: false
    });
  }
  return { outcome: written.relation.status === "accepted" ? "kept" : "removed", written };
}

/**
 * Closes a review run that wrote a verdict. A typed relation fed the source relations promoted from
 * it, so the roots of its two notes are promoted again in the same transaction (R14); an untyped
 * one never was promoted. Returns the two notes whose pages changed.
 */
async function finishReview(
  client: Queryable,
  runId: string,
  outcome: "kept" | "removed",
  written: NoteRelationWriteResult
): Promise<string[]> {
  await createRelationMatchRunRepository(client).finish(runId, {
    outcome: "succeeded",
    counts: { [outcome]: 1 }
  });
  const noteIds = [written.relation.sourceAtomicNoteId, written.relation.targetAtomicNoteId];
  if (written.relation.relationType !== null) {
    const notes = createAtomicNoteRepository(client);
    const homes = new Set<string>();
    for (const noteId of noteIds) {
      const home = (await notes.findById(noteId))?.createdFromSourceItemId;
      if (home) homes.add(home);
    }
    const roots = new Set<string>();
    for (const homeId of homes) roots.add(await linkRootOf(client, homeId));
    const jobs = createJobRepository(client);
    for (const rootId of [...roots].sort())
      await jobs.enqueueDeduped({
        type: relationPromoteJobType,
        lane: "light",
        dedupeKey: relationPromoteDedupeKey(rootId),
        payload: { rootId },
        debounce: immediateJobDebounce
      });
  }
  return noteIds;
}

/**
 * The owner's verdict on a note relation (F3 D15): Keep accepts it and clears any veto, Remove
 * rejects it. A Keep may carry the owner's direction, written in the same statement as the
 * owner's (decision 31b). The verdict and its `kept` or `removed` event are one statement in a run
 * of their own (D14), and the verdict is final in both directions (I-R2, I-R3): a relation that already has a
 * human verdict is left as it is and the answer says which one stands, with `changed` false. A
 * typed relation fed the source relations promoted from it, so the roots of its two notes are
 * promoted again in the same transaction (R14); an untyped one never was promoted. Resolves to null
 * when the relation is gone.
 */
export async function reviewNoteRelation(
  pool: PgPool,
  input: RelationReviewInput
): Promise<ReviewedRelation | null> {
  try {
    return await withTransaction(pool, async (client) => {
      const relations = createAtomicNoteRelationRepository(client);
      // The row first: the statement below then reads its newest committed version, so the before
      // image of the event and the verdict answered when nothing is written are the stored ones
      // even when another writer touched the row at the same moment (D14, I-R8).
      if (!(await relations.lockForReview(input.relationId))) throw new NothingToReview(null);
      const run = await createRelationMatchRunRepository(client).start({ kind: "review" });
      const { outcome, written } = await decide(
        client,
        run.id,
        input.relationId,
        input.verdict,
        input.subjectNoteId
      );
      const noteIds = await finishReview(client, run.id, outcome, written);
      return { result: { relationId: input.relationId, outcome, changed: true }, noteIds };
    });
  } catch (error) {
    if (error instanceof NothingToReview)
      return error.result ? { result: error.result, noteIds: [] } : null;
    throw error;
  }
}

// -------------------------------------------------------------------------------------------------
// The calibration sample (CALSAMP)

/** The design the sample's verdict metadata names, so a later fit reads its rule. */
export const calibrationSampleDesign = "calsamp-v2";

/** The generative decider a sample was listed under: the key its verdicts are stored by. */
export interface CalibrationSampleDecider {
  deciderKey: string;
  profileId: string;
  modelId: string;
  /** The decider's uncalibrated pass (`decide.uncalibratedPass.probability`). */
  pass: number;
}

/**
 * How the Inbox listed the sample (C1): its place and slice when the person saw it, and the
 * decision it showed (both directions' scores and raw types, and the judged end). A verdict on a
 * pair whose decision no longer says this is refused: the person judged what was listed.
 */
export interface CalibrationSampleListing {
  slice: number;
  ord: number;
  eligible: number;
  /** When the list that held it was read (ISO). */
  listedAt: string;
  /** The Inbox's list version: one per read of the sample. */
  listVersion: number;
  loToHiScore: number | null;
  hiToLoScore: number | null;
  loToHiType: string | null;
  hiToLoType: string | null;
  subjectEnd: "lo" | "hi";
}

/** Whether the decision read again under the lock is still the one the Inbox listed. */
function listedDecisionHolds(
  row: CalibrationSampleRow,
  listing: CalibrationSampleListing
): boolean {
  return (
    row.loToHiScore === listing.loToHiScore &&
    row.hiToLoScore === listing.hiToLoScore &&
    row.loToHiType === listing.loToHiType &&
    row.hiToLoType === listing.hiToLoType &&
    row.subjectEnd === listing.subjectEnd
  );
}

export interface CalibrationSampleVerdictInput {
  pairKey: string;
  verdict: RelationReviewInput["verdict"];
  decider: CalibrationSampleDecider;
  /** The sample's rule (`RelationsConfig.calibrationSample`): the re-check reads with it. */
  rule: { lowerScore: number; sliceWidth: number };
  listing: CalibrationSampleListing;
}

/** The type a sample is stored with: its judged direction's verdict in the write vocabulary, else none. */
export function calibrationSampleType(
  row: Pick<CalibrationSampleRow, "subjectEnd" | "loToHiType" | "hiToLoType">
) {
  const raw = row.subjectEnd === "hi" ? row.hiToLoType : row.loToHiType;
  return {
    raw,
    write: raw === null ? null : mapGenerativeRelationType(raw as AtomicNoteRelationType)
  };
}

/**
 * The owner's verdict on a calibration sample (CALSAMP): a pair the decider scored below its pass,
 * which has no relation row until now. In one transaction, under the pair's link lock (the lock of
 * `relation-link.ts`), the pair is checked again with the rule it was listed by; a pair that is no
 * longer eligible (a link job stored it, a note changed or left) answers null, as a gone item. Else a
 * `review` run creates the relation through the canonical writer, as the link step stores a pair
 * (typed: `upsertDecided` from the judged direction's subject; untyped: `upsert` with no direction,
 * D20's fallback; band `suggest`, no probability, the decider's score and identity, and the sample's
 * facts in `metadata.calibrationSample`), then writes the verdict with the ordinary review
 * transition. A review run never shows in Activity; the resolved list reads it as a suggestion the
 * owner decided. No AI call is made: a kept untyped sample stays untyped (X4).
 */
export async function reviewCalibrationSample(
  pool: PgPool,
  input: CalibrationSampleVerdictInput
): Promise<ReviewedRelation | null> {
  try {
    return await withTransaction(pool, async (client) => {
      await client.query("select pg_advisory_xact_lock(hashtext('relation-link:' || $1::text))", [
        input.pairKey
      ]);
      const [row] = await createCalibrationSampleRepository(client).list({
        deciderKey: input.decider.deciderKey,
        lower: input.rule.lowerScore,
        pass: input.decider.pass,
        width: input.rule.sliceWidth,
        perSlice: 1,
        limit: 1,
        pairKey: input.pairKey
      });
      if (!row || !listedDecisionHolds(row, input.listing)) throw new NothingToReview(null);
      const run = await createRelationMatchRunRepository(client).start({ kind: "review" });
      const type = calibrationSampleType(row);
      const subject = row.subjectEnd === "hi" ? row.hiId : row.loId;
      const directionScore =
        (row.subjectEnd === "hi" ? row.hiToLoScore : row.loToHiScore) ?? row.score;
      const base = {
        band: "suggest" as const,
        probability: null,
        deciderKey: input.decider.deciderKey,
        vectorScore: null,
        graphScore: null,
        rerankScore: directionScore,
        finalScore: directionScore,
        explanation: "knowledge.relations.explanations.reranked",
        matchingProfileId: input.decider.profileId,
        matchingModel: input.decider.modelId,
        metadata: {
          version: relationMatcherVersion,
          decisionSource: "cache",
          calibration: "uncalibrated",
          score: directionScore,
          calibrationSample: {
            design: calibrationSampleDesign,
            deciderKey: input.decider.deciderKey,
            pass: input.decider.pass,
            lower: input.rule.lowerScore,
            sliceWidth: input.rule.sliceWidth,
            // The listed decision (the re-check found the same one).
            score: row.score,
            slice: row.slice,
            loToHiScore: input.listing.loToHiScore,
            hiToLoScore: input.listing.hiToLoScore,
            loToHiType: input.listing.loToHiType,
            hiToLoType: input.listing.hiToLoType,
            subjectEnd: input.listing.subjectEnd,
            rawType: type.raw,
            listedSlice: input.listing.slice,
            ord: input.listing.ord,
            eligible: input.listing.eligible,
            listedAt: input.listing.listedAt,
            listVersion: input.listing.listVersion
          }
        },
        runId: run.id
      };
      const relations = createAtomicNoteRelationRepository(client);
      const created = type.write
        ? await relations.upsertDecided({
            ...base,
            subjectAtomicNoteId: subject,
            objectAtomicNoteId: subject === row.loId ? row.hiId : row.loId,
            relationType: type.write
          })
        : await relations.upsert({
            ...base,
            loAtomicNoteId: row.loId,
            hiAtomicNoteId: row.hiId,
            direction: "symmetric",
            relationType: null
          });
      // The re-check under the lock saw no row, so the write creates it; anything else is not ours.
      if (created.change !== "created") throw new NothingToReview(null);
      const { outcome, written } = await decide(client, run.id, created.relation.id, input.verdict);
      const noteIds = await finishReview(client, run.id, outcome, written);
      return { result: { relationId: created.relation.id, outcome, changed: true }, noteIds };
    });
  } catch (error) {
    if (error instanceof NothingToReview)
      return error.result ? { result: error.result, noteIds: [] } : null;
    throw error;
  }
}
