/**
 * The schema source of the note replay's narrowed arm (SOAK24B repair R7): the grammar schema the
 * product's MLX adapter derives for a note call that states its batch's own chunk ids
 * (`atomicNotesCallSchema`, the `callContract` of `generateAtomicNoteCandidates`), with the chunk ids
 * read from the request file's `callInputs.chunkIds`. A request that is not a note call, or has no
 * chunk ids, keeps the product's static grammar, so the arm differs from `--schema product` only
 * where R7 differs.
 *
 *   npx tsx scripts/bench/clone-replay/run.ts <inputs>/notes --arm n2-narrowed \
 *     --schema scripts/bench/grammar-schema-notes-call.ts ...
 */
import { grammarSchemaForContract, type AiOutputContract, type AiOutputSchema } from "@app/domain";

import { atomicNotesCallSchema } from "../../apps/desktop/src/main/services/knowledge-processing.js";

/** The part of a clone-replay request file this module reads. */
interface NoteRequest {
  callInputs?: Record<string, unknown>;
}

export function chunkIdsOf(request: NoteRequest | undefined): string[] {
  const ids = request?.callInputs?.chunkIds;
  return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
}

export function schemaForContract(
  _contract: string,
  answer: AiOutputContract,
  request?: NoteRequest
): AiOutputSchema | null {
  const callContract =
    answer.name === "atomic_notes" ? atomicNotesCallSchema(chunkIdsOf(request)) : null;
  return grammarSchemaForContract(callContract ? { ...answer, callContract } : answer);
}
