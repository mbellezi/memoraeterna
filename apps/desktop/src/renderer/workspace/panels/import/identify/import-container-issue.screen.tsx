import type { PanelLoadState } from "../../../PanelFrame";
import type { ScreenModule } from "../../../surfaces";
import { ImportErrorPage } from "../page-parts";
import { FramedImportNext, ScreenGate, screenT as t } from "../screen-frame";
import { containerEntryKinds } from "./container-entry";
import { EntryComposer, ReportWhen } from "./container-screen-parts";

/** The chip's second kind: "Edição de periódico". */
const issueKind = containerEntryKinds[1];

export const surface = "import-container-issue";

const address = "memora://import";
const noop = () => undefined;
const shown = () => true;

/**
 * A magazine's issue at the container entry (T242, D47 frame 7g): the chip on "Edição de
 * periódico" with "Nome da publicação *" beside it, the title is the issue's; no catalogue goes by
 * an issue's title, and "Criar edição ⌘↵" creates it with what was typed. Empty: the publication's
 * name still empty, "Criar edição" says what it waits for when pressed. Error: the panel could not
 * open.
 */
export const fixtures: ScreenModule["fixtures"] = {
  success: {
    "settings.getApp": { metadataEnrichmentEnabled: true, processingPresets: [] },
    "budget.estimateImport": { billing: "local" }
  },
  empty: {
    "settings.getApp": { metadataEnrichmentEnabled: false, processingPresets: [] },
    "budget.estimateImport": { billing: "local" }
  }
};

function IssueScreen() {
  return (
    <FramedImportNext surface={surface} address={address} title={t("import.container.addMenu")}>
      {(report) => {
        const gate = (state: PanelLoadState) =>
          state === "loading" || state === "error" ? report(state) : undefined;
        return (
          <ScreenGate
            report={gate}
            probe={() => window.app.settings.getApp()}
            render={(settings) => (
              <ReportWhen
                report={report}
                ready={shown}
                state={settings.metadataEnrichmentEnabled ? "success" : "empty"}
              >
                <EntryComposer
                  kind={issueKind}
                  entry="Quatro Cinco Um, nº 88"
                  enrichment={settings.metadataEnrichmentEnabled}
                  values={
                    settings.metadataEnrichmentEnabled
                      ? { publicationTitle: "Quatro Cinco Um" }
                      : {}
                  }
                />
              </ReportWhen>
            )}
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
  return <IssueScreen />;
}
