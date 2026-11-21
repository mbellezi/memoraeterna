import { writerFixtures } from "../../add/add-screen-fixtures";
import type { ScreenModule } from "../../surfaces";
import { Composer } from "./Composer";
import { FramedImportNext, ScreenGate, screenT as t } from "./screen-frame";
import { lectureNote } from "./screen-fixtures";

export const surface = "import-compose-next";

const address = "memora://import";
const noop = () => undefined;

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

function ComposeScreen() {
  return (
    <FramedImportNext surface={surface} address={address} title={t("import.composer.panelTitle")}>
      {(report) => (
        <ScreenGate
          report={report}
          probe={() => window.app.settings.getApp()}
          stateOf={(settings) => (settings.metadataEnrichmentEnabled ? "success" : "empty")}
          render={(settings) =>
            settings.metadataEnrichmentEnabled ? (
              <Composer
                t={t}
                enrichmentEnabled
                modeName={t("addFlow.modes.secondBrain.name")}
                initialContent={lectureNote}
                initialValues={{
                  title: "Aula 7 — Memória de trabalho e atenção",
                  creators: "author: Helena Duarte",
                  language: "pt-BR",
                  tags: "psicologia, memória"
                }}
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
        />
      )}
    </FramedImportNext>
  );
}

export function render() {
  return <ComposeScreen />;
}
