import { useState } from "react";
import type { ProcessingPlanRequest } from "@app/domain";

import { writerFixtures } from "../../add/add-screen-fixtures";
import type { ImportMode } from "../../add/add-model";
import type { ScreenModule } from "../../surfaces";
import { ImportStart } from "./ImportStart";
import { MoreOptions } from "./MoreOptions";
import { SideSheet } from "./page-parts";
import { FramedImportNext, ScreenGate, screenT as t } from "./screen-frame";

export const surface = "import-options-next";

const address = "memora://import";
const noop = () => undefined;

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

export const fixtures: ScreenModule["fixtures"] = {
  // "Mais opções" open over the start (frames 1d and 1e): the mode, the review, this import's
  // destination and stages, and two saved plans.
  success: {
    ...writerFixtures(true),
    "settings.getApp": { metadataEnrichmentEnabled: true, processingPresets: savedPlans }
  },
  // No plan saved yet.
  empty: {
    ...writerFixtures(true),
    "settings.getApp": { metadataEnrichmentEnabled: true, processingPresets: [] }
  }
};

function OptionsScreen() {
  const [mode, setMode] = useState<ImportMode>("secondBrain");
  const [review, setReview] = useState(false);
  const [customPlan, setCustomPlan] = useState<ProcessingPlanRequest | null>(null);
  const modeName = t(`addFlow.modes.${mode}.name`);
  return (
    <FramedImportNext surface={surface} address={address} title={t("import.flow.panelTitle")}>
      {(report) => (
        <ScreenGate
          report={report}
          probe={() => window.app.settings.getApp()}
          stateOf={(settings) => ((settings.processingPresets ?? []).length ? "success" : "empty")}
          render={() => (
            <ImportStart
              t={t}
              modeName={modeName}
              optionsDetail={t("import.flow.optionsDetail", { values: { mode: modeName } })}
              optionsOpen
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
                    initialCustomizeOpen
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
