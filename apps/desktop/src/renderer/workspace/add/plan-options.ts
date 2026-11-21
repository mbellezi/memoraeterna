import {
  ProcessingPlanRequestSchema,
  ProcessingStages,
  defaultInteractivePreset,
  processingStageDependencies,
  resolveProcessingPlan,
  type ProcessingPlanRequest,
  type ProcessingPreset,
  type ProcessingStage
} from "@app/domain";

/**
 * The processing plan of an import, as data (D20: the helpers of the old plan picker, moved here so
 * Add, the Source panel and the rebuilt import read one module). Nothing here renders or reads the
 * window.
 */

/** The stages a person may switch on or off in "Personalizar etapas"; the rest follow the preset. */
export const optionalStages: readonly ProcessingStage[] = ProcessingStages.filter(
  (stage) =>
    ![
      "conversion",
      "structureDetection",
      "structureReview",
      "materialization",
      "aggregateSummarization",
      "obsidianProjection"
    ].includes(stage)
);

/** The stages that ask a model for something (the profile's notice names them). */
const modelStages: readonly ProcessingStage[] = [
  "embedding",
  "summarization",
  "atomicNotes",
  "knowledgeGraph",
  "atomicNoteMatching",
  "sourceMatching"
];

export function defaultProcessingPlan(
  preset: ProcessingPreset = "import_only"
): ProcessingPlanRequest {
  return toProcessingPlanRequest(
    resolveProcessingPlan({
      preset,
      requestedStages: [],
      scope: "source_only",
      targetSourceItemIds: [],
      forceRegeneration: false,
      previousArtifactPolicy: "reuse_valid"
    })
  );
}

/**
 * Default plan of an interactive import or Library processing: full knowledge when a writer route
 * is ready, otherwise searchable. Unknown readiness (still loading) never promises generative AI.
 */
export function interactiveProcessingPlan(writerRouteReady: boolean | null): ProcessingPlanRequest {
  return defaultProcessingPlan(defaultInteractivePreset(writerRouteReady === true));
}

/**
 * The plan an interactive import uses. An explicit choice always wins, even when route readiness
 * arrives afterwards; until one is made the default follows readiness.
 */
export function resolveInteractivePlan(
  chosen: ProcessingPlanRequest | null,
  writerRouteReady: boolean | null
): ProcessingPlanRequest {
  return chosen ?? interactiveProcessingPlan(writerRouteReady);
}

export function toProcessingPlanRequest(plan: ProcessingPlanRequest): ProcessingPlanRequest {
  return {
    preset: plan.preset,
    requestedStages: plan.requestedStages,
    scope: plan.scope,
    targetSourceItemIds: plan.targetSourceItemIds,
    forceRegeneration: plan.forceRegeneration,
    previousArtifactPolicy: plan.previousArtifactPolicy
  };
}

export function processingPlanReady(value: ProcessingPlanRequest): boolean {
  return ProcessingPlanRequestSchema.safeParse(value).success;
}

/** A preset chosen over a plan: the preset's stages, the plan's scope and policies kept. */
export function planWithPreset(
  plan: ProcessingPlanRequest,
  preset: Exclude<ProcessingPreset, "custom">
): ProcessingPlanRequest {
  return {
    ...defaultProcessingPlan(preset),
    scope: plan.scope,
    targetSourceItemIds: plan.targetSourceItemIds,
    forceRegeneration: plan.forceRegeneration,
    previousArtifactPolicy: plan.previousArtifactPolicy
  };
}

/** Whether `stage` needs `dependency`, directly or through another stage. */
export function stageDependsOn(
  stage: ProcessingStage,
  dependency: ProcessingStage,
  seen = new Set<ProcessingStage>()
): boolean {
  if (seen.has(stage)) return false;
  seen.add(stage);
  return processingStageDependencies[stage].some(
    (candidate) => candidate === dependency || stageDependsOn(candidate, dependency, seen)
  );
}

/**
 * One stage switched in a custom plan: switching a stage off also switches off every stage that
 * needs it; switching one on brings what it needs (the resolver adds those).
 */
export function planWithStageToggled(
  plan: ProcessingPlanRequest,
  stage: ProcessingStage
): ProcessingPlanRequest {
  const resolved = resolveProcessingPlan(plan);
  const selected = new Set(resolved.requestedStages);
  if (resolved.effectiveStages.includes(stage)) {
    selected.delete(stage);
    for (const candidate of ProcessingStages) {
      if (stageDependsOn(candidate, stage) && selected.has(candidate)) selected.delete(candidate);
    }
  } else {
    selected.add(stage);
  }
  return toProcessingPlanRequest(
    resolveProcessingPlan({ ...plan, preset: "custom", requestedStages: [...selected] })
  );
}

/** Whether the plan asks a model for anything (the sheet then names the profile that pays). */
export function planUsesModels(plan: ProcessingPlanRequest): boolean {
  return resolveProcessingPlan(plan).effectiveStages.some((stage) => modelStages.includes(stage));
}
