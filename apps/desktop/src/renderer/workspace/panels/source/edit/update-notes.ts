import type { ProcessingPlanRequest } from "@app/domain";

import { interactiveProcessingPlan } from "../../../add/plan-options";

/**
 * "Atualizar notas com o texto novo" (D47): the plan an import chooses with a ready writing route
 * (`interactiveProcessingPlan`, M3), on this source only, over the edited text (`reingestion`).
 * Notes the person edited stay; the other generated notes of the source are archived, not deleted,
 * and only in the step that makes the new ones current, so a run that fails or is cancelled leaves
 * them as they were (`preserve_reviewed_archive_pending`, MNOTES). It is asked only with a ready
 * writing route: without one the button is unavailable and names where the route is chosen.
 */
export function updateNotesRequest(sourceId: string) {
  const plan: ProcessingPlanRequest = {
    ...interactiveProcessingPlan(true),
    targetSourceItemIds: [sourceId],
    scope: "source_only",
    previousArtifactPolicy: "preserve_reviewed_archive_pending"
  };
  return { plan, runKind: "reingestion" as const, trigger: "library_action" as const };
}
