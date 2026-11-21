import { useEffect, useRef, type ReactNode } from "react";

import type { PanelLoadState } from "../../PanelFrame";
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

/**
 * A title search waits for the typing to settle before it goes out, so frame 4a reports success
 * only once the records are listed (the panel's frame shows nothing else meanwhile).
 */
function ReportWhenListed({
  report,
  children
}: {
  report: (state: PanelLoadState) => void;
  children: ReactNode;
}) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = host.current;
    if (!element) return undefined;
    report("loading");
    const check = () => {
      if (element.querySelector("li")) report("success");
    };
    check();
    const observer = new MutationObserver(check);
    observer.observe(element, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [report]);
  return (
    <div ref={host} className="contents">
      {children}
    </div>
  );
}

const wrap = (report: (state: PanelLoadState) => void, node: ReactNode) =>
  variant === "rows" ? <ReportWhenListed report={report}>{node}</ReportWhenListed> : node;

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
          report={variant === "rows" ? noop : report}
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
          render={() =>
            wrap(
              report,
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
            )
          }
        />
      )}
    </FramedImportNext>
  );
}

export function render() {
  return <CatalogueScreen />;
}
