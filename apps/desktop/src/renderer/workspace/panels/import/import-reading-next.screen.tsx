import { useState } from "react";

import type { ScreenModule } from "../../surfaces";
import { FileImportFailed, FileReadError, FileReading } from "./FileReading";
import { FramedImportNext, ScreenGate, screenT as t } from "./screen-frame";
import { alienistaFile, readingProgress } from "./screen-fixtures";
import { screenVariant } from "./screen-variant";

export const surface = "import-reading-next";

const address = "memora://import";
const noop = () => undefined;

/**
 * The variants this module draws in its success mode (see `screen-variant.ts`):
 * - "committed": the read is over and the import is under way, nothing to do (frame 2c's default
 *   path: the file goes in and is processed in the mode, "Fechar (a importação continua)");
 * - "importFailed": the file was read but its import failed at a stage: the cause, "Tentar de novo"
 *   on the source main left in the Library (processed again, never chosen again), and "Abrir".
 */
const variant = screenVariant;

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
  const reading =
    variant === "committed" ? (
      <FileReading
        t={t}
        progress={readingProgress}
        modeName={modeName}
        file={alienistaFile}
        committed
        reviewRequested={false}
        onReview={noop}
        onClose={noop}
      />
    ) : variant === "importFailed" ? (
      <FileImportFailed
        t={t}
        message="errors.common.unknown"
        file={alienistaFile}
        stored={{ id: "00000000-0000-4000-8000-000000000601", title: "O Alienista" }}
        stage="converting_document"
        onRetry={noop}
        onChooseAgain={noop}
        onOpenSource={noop}
        onClose={noop}
      />
    ) : (
      <FileReading
        t={t}
        progress={readingProgress}
        modeName={modeName}
        reviewRequested={review}
        onReview={() => setReview(!review)}
        onClose={noop}
      />
    );
  return (
    <FramedImportNext surface={surface} address={address} title={t("import.flow.panelTitle")}>
      {(report) => (
        <ScreenGate
          report={report}
          probe={() => window.app.settings.getApp()}
          stateOf={(settings) => (settings.metadataEnrichmentEnabled ? "success" : "empty")}
          render={(settings) =>
            settings.metadataEnrichmentEnabled ? (
              reading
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
