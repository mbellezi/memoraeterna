import { useState } from "react";
import type { ProcessingPlanRequest } from "@app/domain";

import { writerFixtures } from "../../add/add-screen-fixtures";
import type { ImportMode } from "../../add/add-model";
import type { ScreenModule } from "../../surfaces";
import { ImportStart } from "./ImportStart";
import { MoreOptions } from "./MoreOptions";
import { SideSheet } from "./page-parts";
import { useRecentImports } from "./RecentImports";
import { FramedImportNext, ScreenGate, screenT as t } from "./screen-frame";
import { estimateFixture, recentLibraryRows, recentProgress } from "./screen-fixtures";
import { screenVariant } from "./screen-variant";

export const surface = "import-options-next";

const address = "memora://import";
const noop = () => undefined;

/**
 * The variant this module draws in its success mode (see `screen-variant.ts`):
 * - "1e": "Personalizar etapas" open and the confirmation that removes a saved plan;
 * - the cost line under the modes (EST, owner question 33): "metered" (an amount cannot be said before
 *   a file is read, so the line says its size is not known), "local", "none", "storeOnly" (the mode
 *   that calls no model: no line), "estimateLoading" and "estimateError" (with its retry).
 * Null: the sheet as frame 1d draws it, the review ticked and the stages folded, the cost line for a
 * subscription route ("not metered").
 */
const variant = screenVariant;

const savedPlans = [
  {
    id: "00000000-0000-4000-8000-000000000601",
    name: "Aulas: resumo e notas",
    requestedStages: ["chunking", "embedding", "summarization", "atomicNotes"]
  },
  {
    id: "00000000-0000-4000-8000-000000000602",
    name: "Livros: só busca",
    requestedStages: ["chunking", "embedding"]
  }
];

const start = {
  ...writerFixtures(true),
  "budget.estimateImport": estimateFixture(variant),
  "library.rows": recentLibraryRows,
  "library.sourceProgress": recentProgress
};

export const fixtures: ScreenModule["fixtures"] = {
  // "Mais opções" open over the start (frames 1d and 1e): the mode, the review, this import's
  // destination and stages, and two saved plans.
  success: {
    ...start,
    "settings.getApp": { metadataEnrichmentEnabled: true, processingPresets: savedPlans }
  },
  // No plan saved yet.
  empty: {
    ...start,
    "settings.getApp": { metadataEnrichmentEnabled: true, processingPresets: [] }
  }
};

function OptionsScreen() {
  const [mode, setMode] = useState<ImportMode>(
    variant === "storeOnly" ? "storeOnly" : "secondBrain"
  );
  const [review, setReview] = useState(true);
  const [customPlan, setCustomPlan] = useState<ProcessingPlanRequest | null>(null);
  const recents = useRecentImports(true);
  const modeName = t(`addFlow.modes.${mode}.name`);
  return (
    <FramedImportNext surface={surface} address={address} title={t("import.flow.panelTitle")}>
      {(report) => (
        <ScreenGate
          report={report}
          probe={() => window.app.settings.getApp()}
          stateOf={(settings) => ((settings.processingPresets ?? []).length ? "success" : "empty")}
          render={(settings) => (
            <ImportStart
              t={t}
              modeName={modeName}
              optionsDetail={t("import.flow.optionsDetail", { values: { mode: modeName } })}
              optionsOpen
              reviewStructure={review}
              recents={recents}
              onToggleOptions={noop}
              onChooseFile={noop}
              onOrigin={noop}
              onCancel={noop}
              sheet={
                <SideSheet
                  t={t}
                  title={t("import.options.title")}
                  labelledBy="import-options"
                  onClose={noop}
                >
                  <MoreOptions
                    t={t}
                    mode={mode}
                    writerRouteReady
                    onMode={setMode}
                    reviewStructure={review}
                    onReviewStructure={setReview}
                    customPlan={customPlan}
                    onCustomPlan={setCustomPlan}
                    portal={false}
                    initialCustomizeOpen={variant === "1e" || !settings.processingPresets?.length}
                    {...(variant === "1e" ? { initialRemovingId: savedPlans[1]!.id } : {})}
                  />
                </SideSheet>
              }
            />
          )}
        />
      )}
    </FramedImportNext>
  );
}

export function render() {
  return <OptionsScreen />;
}
