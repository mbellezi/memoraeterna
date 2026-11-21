import { useState } from "react";

import type { ScreenModule } from "../../surfaces";
import { FileReadError, FileReading } from "./FileReading";
import { FramedImportNext, ScreenGate, screenT as t } from "./screen-frame";
import { readingProgress } from "./screen-fixtures";

export const surface = "import-reading-next";

const address = "memora://import";
const noop = () => undefined;

export const fixtures: ScreenModule["fixtures"] = {
  // The file being read (frame 2a): stage, pages, and "Revisar estrutura" in the footer.
  success: { "settings.getApp": { metadataEnrichmentEnabled: true } },
  // The file had nothing to read (frame 2d, "Sem texto legível").
  empty: { "settings.getApp": { metadataEnrichmentEnabled: false } }
  // Every call fails: the file could not be read (frame 2d, "Arquivo danificado").
};

function ReadingScreen() {
  const [review, setReview] = useState(false);
  const modeName = t("addFlow.modes.secondBrain.name");
  return (
    <FramedImportNext surface={surface} address={address} title={t("import.flow.panelTitle")}>
      {(report) => (
        <ScreenGate
          report={report}
          probe={() => window.app.settings.getApp()}
          stateOf={(settings) => (settings.metadataEnrichmentEnabled ? "success" : "empty")}
          render={(settings) =>
            settings.metadataEnrichmentEnabled ? (
              <FileReading
                t={t}
                progress={readingProgress}
                modeName={modeName}
                reviewRequested={review}
                onReview={() => setReview(!review)}
              />
            ) : (
              <FileReadError
                t={t}
                reason="noText"
                fileName="digitalizado-1987.pdf"
                onChooseAgain={noop}
                onClose={noop}
              />
            )
          }
          renderError={() => (
            <FileReadError
              t={t}
              reason="damaged"
              fileName="o-alienista.pdf"
              onChooseAgain={noop}
              onClose={noop}
            />
          )}
        />
      )}
    </FramedImportNext>
  );
}

export function render() {
  return <ReadingScreen />;
}
