import { useEffect, useState } from "react";

import { writerFixtures } from "../../add/add-screen-fixtures";
import { screenTranslator } from "../../screen-locale";
import type { ScreenModule } from "../../surfaces";
import { FirstImportStep } from "./FirstImportStep";

export const surface = "first-import-step";

const t = screenTranslator();
const noop = () => undefined;

const noText = () => {
  throw new Error("errors.ingestion.noText");
};

export const fixtures: ScreenModule["fixtures"] = {
  // Step 3 of the first run (#empty, f5-workspace §7.7): the drop zone, the mode, the promises.
  success: {
    ...writerFixtures(true),
    "settings.getApp": { metadataEnrichmentEnabled: true }
  },
  // The chosen file had nothing to read: the step says so and stays.
  empty: {
    ...writerFixtures(true),
    "settings.getApp": { metadataEnrichmentEnabled: false },
    "ingestion.extractFileMetadata": noText
  }
  // Every call fails: the chosen file could not be read.
};

/**
 * The first run's third step in its column, under the first run's own heading. Success is the step
 * as it opens; empty and error choose a file first, as "Escolher arquivo" would.
 */
function FirstImportScreen() {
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
    <div className="h-full overflow-auto bg-background px-5 py-8">
      <div className="mx-auto grid w-full max-w-2xl gap-5">
        <h1 className="font-reading text-2xl font-semibold text-foreground">
          {t("import.firstStep.title")}
        </h1>
        <FirstImportStep
          key={String(choose)}
          t={t}
          onSaved={noop}
          onLink={noop}
          onNote={noop}
          autoChooseFile={choose === true}
        />
      </div>
    </div>
  );
}

export function render() {
  return <FirstImportScreen />;
}
