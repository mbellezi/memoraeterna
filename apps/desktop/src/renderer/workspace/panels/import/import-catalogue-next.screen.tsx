import type { ScreenModule } from "../../surfaces";
import "./CatalogueBlock";
import { Composer } from "./Composer";
import { FramedImportNext, ScreenGate, screenT as t } from "./screen-frame";
import { brasCubasRecord } from "./screen-fixtures";

export const surface = "import-catalogue-next";

const address = "memora://import";
const isbn = "978-85-8285-035-0";
const noop = () => undefined;

export const fixtures: ScreenModule["fixtures"] = {
  // An ISBN with one record (frames 4a and 4b): the kind went to Livro, the empty fields filled.
  success: {
    "settings.getApp": { metadataEnrichmentEnabled: true },
    "ingestion.enrichMetadata": [brasCubasRecord],
    "ingestion.applyEnrichmentCover": {
      assetId: "00000000-0000-4000-8000-000000000501",
      mimeType: "image/jpeg"
    }
  },
  // The catalogue has no record for it (frame 4d).
  empty: {
    "settings.getApp": { metadataEnrichmentEnabled: true },
    "ingestion.enrichMetadata": []
  },
  // The lookup fails (frame 4e): the ISBN still recognised, "Tentar de novo" on the line.
  error: {
    "settings.getApp": { metadataEnrichmentEnabled: true }
  }
};

type Lookup = "records" | "none" | "failed";

function CatalogueScreen() {
  return (
    <FramedImportNext
      surface={surface}
      address={address}
      title={t("import.composer.panelTitleBook")}
    >
      {(report) => (
        <ScreenGate
          report={report}
          probe={async (): Promise<Lookup> => {
            await window.app.settings.getApp();
            try {
              const records = await window.app.ingestion.enrichMetadata({
                sourceType: "Book",
                isbn: isbn.replace(/-/g, "")
              });
              return records.length ? "records" : "none";
            } catch {
              return "failed";
            }
          }}
          stateOf={(lookup) =>
            lookup === "records" ? "success" : lookup === "none" ? "empty" : "error"
          }
          render={() => (
            <Composer
              t={t}
              initialKind="Book"
              enrichmentEnabled
              modeName={t("addFlow.modes.secondBrain.name")}
              initialCatalogueEntry={isbn}
              onContinue={noop}
              onCancel={noop}
            />
          )}
        />
      )}
    </FramedImportNext>
  );
}

export function render() {
  return <CatalogueScreen />;
}
