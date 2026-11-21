import { useState } from "react";
import type { SourceDescriptor } from "@app/domain";

import type { DuplicatePolicy } from "../../../../shared/ipc";
import { writerFixtures } from "../../add/add-screen-fixtures";
import type { ScreenModule } from "../../surfaces";
import { Composer } from "./Composer";
import { ConfirmStep } from "./ConfirmStep";
import { buildDescriptor } from "./descriptor-values";
import { ImportErrorPage } from "./page-parts";
import { FramedImportNext, ScreenGate, screenT as t } from "./screen-frame";
import { lectureNote } from "./screen-fixtures";
import { screenVariant } from "./screen-variant";

export const surface = "import-compose-next";

const address = "memora://import";
const noop = () => undefined;

/**
 * The variants this module draws in its success mode (see `screen-variant.ts`), all the interim
 * confirmation step T202 keeps until T236's direct save:
 * - "confirm": nothing like it in the Library;
 * - "duplicate": a source like it found, with the three choices, the new source first;
 * - "checkFailed": the duplicate check could not run, and the page says so.
 */
const variant = screenVariant;
const confirming = variant === "confirm" || variant === "duplicate" || variant === "checkFailed";

const noteValues = {
  title: "Aula 7 — Memória de trabalho e atenção",
  creators: "author: Helena Duarte",
  language: "pt-BR",
  tags: "psicologia, memória"
};

export const fixtures: ScreenModule["fixtures"] = {
  // A note written (frames 5b and 5d): the text first, the kind chip, "Detalhes" open as a sheet.
  success: {
    ...writerFixtures(true),
    "settings.getApp": { metadataEnrichmentEnabled: true, processingPresets: [] }
  },
  // "Escrever uma nota" just opened (frame 5a): nothing written yet.
  empty: {
    ...writerFixtures(true),
    "settings.getApp": { metadataEnrichmentEnabled: false, processingPresets: [] }
  }
};

function Confirm() {
  const [policy, setPolicy] = useState<DuplicatePolicy>("version");
  const built = buildDescriptor("PersonalNote", noteValues, null);
  if (!built.success) return null;
  const descriptor: SourceDescriptor = built.data;
  return (
    <ConfirmStep
      t={t}
      descriptor={descriptor}
      words={lectureNote.split(/\s+/).length}
      duplicate={
        variant === "duplicate"
          ? {
              id: "00000000-0000-4000-8000-000000000601",
              title: "Aula 7 — Memória de trabalho",
              type: "PersonalNote"
            }
          : null
      }
      checking={false}
      checkFailed={variant === "checkFailed"}
      policy={policy}
      onPolicy={setPolicy}
      modeName={t("addFlow.modes.secondBrain.name")}
      busy={false}
      failure={null}
      onBack={noop}
      onSave={noop}
      onOpenSource={noop}
    />
  );
}

function ComposeScreen() {
  return (
    <FramedImportNext surface={surface} address={address} title={t("import.composer.panelTitle")}>
      {(report) => (
        <ScreenGate
          report={report}
          probe={() => window.app.settings.getApp()}
          stateOf={(settings) => (settings.metadataEnrichmentEnabled ? "success" : "empty")}
          render={(settings) =>
            confirming ? (
              <Confirm />
            ) : settings.metadataEnrichmentEnabled ? (
              <Composer
                t={t}
                enrichmentEnabled
                modeName={t("addFlow.modes.secondBrain.name")}
                initialContent={lectureNote}
                initialValues={noteValues}
                initialDetailsOpen
                onContinue={noop}
                onCancel={noop}
              />
            ) : (
              <Composer
                t={t}
                enrichmentEnabled={false}
                modeName={t("addFlow.modes.secondBrain.name")}
                onContinue={noop}
                onCancel={noop}
              />
            )
          }
          renderError={(retry) => (
            <ImportErrorPage
              t={t}
              surface="import-compose"
              place={t("import.composer.panelTitle")}
              title={t("import.flow.openFailedTitle")}
              reason={t("import.flow.openFailed")}
              onRetry={retry}
              onClose={noop}
            />
          )}
        />
      )}
    </FramedImportNext>
  );
}

export function render() {
  return <ComposeScreen />;
}
