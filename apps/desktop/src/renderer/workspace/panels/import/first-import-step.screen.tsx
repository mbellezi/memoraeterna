import { useEffect, useState } from "react";

import { writerFixtures } from "../../add/add-screen-fixtures";
import { screenTranslator } from "../../screen-locale";
import type { ScreenModule } from "../../surfaces";
import { FirstImportStep } from "./FirstImportStep";
import { screenVariant } from "./screen-variant";

export const surface = "first-import-step";

const t = screenTranslator();
const noop = () => undefined;

/**
 * The variant this module draws in its success mode (see `screen-variant.ts`): "importing", the
 * chosen file being read at 42 % (the step after "Escolher arquivo", before the app lands).
 */
const importing = screenVariant === "importing";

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
          {...(importing
            ? {
                initialProgress: {
                  requestId: "00000000-0000-4000-8000-000000000001",
                  stage: "processing_pages",
                  progress: 0.42,
                  completedPages: 21,
                  totalPages: 50
                }
              }
            : {})}
        />
      </div>
    </div>
  );
}

export function render() {
  return <FirstImportScreen />;
}
