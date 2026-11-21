import type { ScreenModule } from "../../surfaces";
import "./CatalogueBlock";
import { Composer } from "./Composer";
import { FramedImportNext, ScreenGate, screenT as t } from "./screen-frame";
import { brasCubasOther, brasCubasRecord, coverDataUrl } from "./screen-fixtures";
import { screenVariant } from "./screen-variant";

export const surface = "import-catalogue-next";

const address = "memora://import";
const isbn = "978-85-8285-035-0";
const noop = () => undefined;

/**
 * The variants this module draws in its success mode (see `screen-variant.ts`):
 * - "staged": "Livro, revista ou artigo" just opened: the entry is the page (frame 4a's start);
 * - "rows": a title with two records to choose from (frame 4a);
 * - "off": the lookup is off in Ajustes, so nothing goes out and the fields are filled by hand
 *   (frame 4c).
 * Null: an ISBN with one record, applied, "Detalhes" open with the globe marks (frame 4b).
 */
const variant = screenVariant;
const lookupOn = variant !== "off";

export const fixtures: ScreenModule["fixtures"] = {
  success: {
    "settings.getApp": { metadataEnrichmentEnabled: lookupOn },
    "ingestion.enrichMetadata":
      variant === "rows" ? [brasCubasRecord, brasCubasOther] : [brasCubasRecord],
    "ingestion.applyEnrichmentCover": {
      assetId: "00000000-0000-4000-8000-000000000501",
      mimeType: "image/jpeg"
    },
    "knowledge.getAssetDataUrl": coverDataUrl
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
  const entry =
    variant === "staged" || variant === "off"
      ? undefined
      : variant === "rows"
        ? "Memórias póstumas de Brás Cubas"
        : isbn;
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
              enrichmentEnabled={lookupOn}
              modeName={t("addFlow.modes.secondBrain.name")}
              {...(variant === "staged" ? { initialFocus: "catalogue" as const } : {})}
              {...(entry ? { initialCatalogueEntry: entry } : {})}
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
