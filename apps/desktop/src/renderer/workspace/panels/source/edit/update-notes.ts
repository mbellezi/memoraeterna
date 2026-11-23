import type { ProcessingPlanRequest } from "@app/domain";

import { interactiveProcessingPlan } from "../../../add/plan-options";

/**
 * "Atualizar notas com o texto novo" (D47): the plan an import would choose by the writing route's
 * readiness (`interactiveProcessingPlan`, M3), on this source only, over the edited text
 * (`reingestion`). With a writing route it makes notes again: notes the person edited stay, the
 * other generated notes of the source are archived, not deleted
 * (`preserve_reviewed_archive_pending`). Without one it only makes the new text searchable and
 * leaves every note as it is (`reuse_valid`): nothing would replace what an archive took away.
 */
export function updateNotesRequest(sourceId: string, writerReady: boolean) {
  const plan: ProcessingPlanRequest = {
    ...interactiveProcessingPlan(writerReady),
    targetSourceItemIds: [sourceId],
    scope: "source_only",
    previousArtifactPolicy: writerReady ? "preserve_reviewed_archive_pending" : "reuse_valid"
  };
  return { plan, runKind: "reingestion" as const, trigger: "library_action" as const };
}
