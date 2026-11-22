import type { ProcessingRequest } from "../../../../../shared/ipc";

/**
 * "Atualizar resumo do livro" (D47 A2, T240's code reading): the container alone, `source_only`,
 * `missing_stages`, asking for the summary only. The planner queues no child
 * (`M/services/hierarchical-ingestion-service.ts:142-156`, `:344-361`), never reuses an aggregate
 * root's summary (`:209-212`, `:281`, `:340-342`), and the job writes the root's summary from its
 * parts' current summaries (`M/services/job-supervisor.ts:1305-1311`, `:1340-1352`;
 * `M/services/knowledge-service.ts:735-789`, regenerated when they changed, `:837-847`), which
 * clears the stale mark (`packages/db/src/repositories/sourceSummaryRepository.ts:100`). A
 * container with no text of its own queues nothing (`hierarchical-ingestion-service.ts:199`) and
 * never has a summary (`knowledge-service.ts:751`), so the action is offered only where the
 * container has its own text.
 */
export function summaryRefreshRequest(containerId: string): ProcessingRequest {
  return {
    plan: {
      preset: "custom",
      requestedStages: ["summarization"],
      scope: "source_only",
      targetSourceItemIds: [containerId],
      forceRegeneration: false,
      previousArtifactPolicy: "reuse_valid"
    },
    runKind: "missing_stages",
    trigger: "library_action"
  };
}
