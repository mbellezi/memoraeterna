import { useEffect, useState } from "react";

import { writerFixtures } from "../../add/add-screen-fixtures";
import type { ScreenModule } from "../../surfaces";
import { ImportHost } from "./ImportHost";
import { FramedImportNext, screenT as t } from "./screen-frame";

export const surface = "import-next";

const address = "memora://import";
const noop = () => undefined;

const noText = () => {
  throw new Error("errors.ingestion.noText");
};

export const fixtures: ScreenModule["fixtures"] = {
  // "Nova fonte" (frame 1b): the file offered once, the other three origins, "Mais opções" folded.
  success: {
    ...writerFixtures(true),
    "settings.getApp": { metadataEnrichmentEnabled: true, processingPresets: [] }
  },
  // A chosen file with nothing to read (2d, "Sem texto legível"): the import has nothing to make.
  // The lookup is off here, which is how the screen knows to choose a file as ⌘N would.
  empty: {
    ...writerFixtures(true),
    "settings.getApp": { metadataEnrichmentEnabled: false, processingPresets: [] },
    "ingestion.extractFileMetadata": noText
  }
  // Every call fails: the import still opens (the lookup off) and the chosen file cannot be read
  // (2d, "Arquivo danificado"), with "Escolher outro arquivo…" to try again.
};

/**
 * The rebuilt new import in its panel. Success is the start page; empty and error choose a file
 * first, as ⌘N would, and show the panel's own states (gate U2's eighth reading: never the edit
 * form's).
 */
function ImportNextScreen() {
  const [choose, setChoose] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    window.app.settings
      .getApp()
      .then((settings) => live && setChoose(!settings.metadataEnrichmentEnabled))
      .catch(() => live && setChoose(true));
    return () => {
      live = false;
    };
  }, []);
  return (
    <FramedImportNext surface={surface} address={address} title={t("import.flow.panelTitle")}>
      {(report) => (
        <ImportHost
          key={String(choose)}
          t={t}
          address={address}
          active={choose !== null}
          onState={report}
          onOpen={noop}
          onCancel={noop}
          portal={false}
          autoChooseFile={choose === true}
        />
      )}
    </FramedImportNext>
  );
}

export function render() {
  return <ImportNextScreen />;
}
