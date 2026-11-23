import type { PanelLoadState } from "../../../PanelFrame";
import type { ScreenModule } from "../../../surfaces";
import { ImportErrorPage } from "../page-parts";
import { FramedImportNext, ScreenGate, screenT as t } from "../screen-frame";
import {
  brasCubasAntofagica,
  brasCubasOther,
  brasCubasRecord,
  coverDataUrl
} from "../screen-fixtures";
import { EntryComposer, ReportWhen } from "./container-screen-parts";

export const surface = "import-container";

const address = "memora://import";
const noop = () => undefined;

/**
 * The container entry (T242, D47 frames 7a, 7b, 7e) as Add's "Novo livro, revista ou artigo…"
 * opens it: "Título, ISBN, DOI ou link" with the kind chip under it and "Texto do livro inteiro"
 * folded. Success: a title typed, sent once the typing settled, and the catalogue's records to
 * choose from ("Usar estes dados ↵"), "Criar livro ⌘↵" beside them as the quiet way. Empty: the
 * lookup is off in Ajustes: nothing is sent, the line says where to switch it on, and "Criar livro"
 * creates from the title alone. Error: the import panel could not open.
 */
export const fixtures: ScreenModule["fixtures"] = {
  success: {
    "settings.getApp": { metadataEnrichmentEnabled: true, processingPresets: [] },
    // I2: one provider's answer, as main gives it (Google Books only when Open Library has none),
    // so no ISBN comes twice: three editions of the work.
    "ingestion.enrichMetadata": [
      brasCubasRecord,
      { ...brasCubasOther, provider: "open-library" },
      brasCubasAntofagica
    ],
    "ingestion.applyEnrichmentCover": {
      assetId: "00000000-0000-4000-8000-000000000501",
      mimeType: "image/jpeg"
    },
    "knowledge.getAssetDataUrl": coverDataUrl,
    "budget.estimateImport": { billing: "local" }
  },
  empty: {
    "settings.getApp": { metadataEnrichmentEnabled: false, processingPresets: [] },
    "budget.estimateImport": { billing: "local" }
  }
};

const listed = (box: HTMLElement) => box.querySelector("li") !== null;
const shown = () => true;

function ContainerScreen() {
  return (
    <FramedImportNext surface={surface} address={address} title={t("import.container.addMenu")}>
      {(report) => {
        // The page reports its own success and empty once drawn; the gate, its loading and error.
        const gate = (state: PanelLoadState) =>
          state === "loading" || state === "error" ? report(state) : undefined;
        return (
          <ScreenGate
            report={gate}
            probe={() => window.app.settings.getApp()}
            render={(settings) =>
              settings.metadataEnrichmentEnabled ? (
                <ReportWhen report={report} ready={listed} state="success">
                  <EntryComposer entry="Memórias póstumas de Brás Cubas" enrichment />
                </ReportWhen>
              ) : (
                <ReportWhen report={report} ready={shown} state="empty">
                  <EntryComposer entry="Vidas secas" enrichment={false} />
                </ReportWhen>
              )
            }
            renderError={(retry) => (
              <ImportErrorPage
                t={t}
                surface="import-compose"
                place={t("import.container.addMenu")}
                title={t("import.flow.openFailedTitle")}
                reason={t("import.flow.openFailed")}
                onRetry={retry}
                onClose={noop}
              />
            )}
          />
        );
      }}
    </FramedImportNext>
  );
}

export function render() {
  return <ContainerScreen />;
}
