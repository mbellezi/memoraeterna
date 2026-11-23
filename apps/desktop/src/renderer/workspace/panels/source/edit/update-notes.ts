import type { ProcessingPlanRequest } from "@app/domain";

import { defaultProcessingPlan } from "../../../add/plan-options";

/**
 * "Atualizar notas com o texto novo" (D47): the "Gerar notas" plan on this source only, run again
 * over the edited text (`reingestion`); notes the person edited stay, the other generated notes of
 * the source are archived, not deleted (`preserve_reviewed_archive_pending`).
 */
export function updateNotesRequest(sourceId: string) {
  const plan: ProcessingPlanRequest = {
    ...defaultProcessingPlan("full_knowledge"),
    targetSourceItemIds: [sourceId],
    scope: "source_only",
    previousArtifactPolicy: "preserve_reviewed_archive_pending"
  };
  return { plan, runKind: "reingestion" as const, trigger: "library_action" as const };
}
