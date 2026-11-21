import { useEffect, useState } from "react";

import { writerFixtures } from "../../add/add-screen-fixtures";
import type { ScreenModule } from "../../surfaces";
import { kind, title } from "../import.panel";
import { ImportHost } from "./ImportHost";
import { reviewStructureStorageKey } from "./import-options";
import { FramedImportNext, screenT as t } from "./screen-frame";
import { alienistaFile, recentLibraryRows, recentProgress } from "./screen-fixtures";
import { screenVariant } from "./screen-variant";

export const surface = kind;

const address = "memora://import";
const noop = () => undefined;

const noText = () => {
  throw new Error("errors.ingestion.noText");
};

/**
 * The variants this module draws in its success mode (see `screen-variant.ts`):
 * - "review": the start page with "Revisar a estrutura antes de importar" kept on (its footer);
 * - "fileDetails": that review asked, a file read: its details before the structure (frame 2b);
 * - "dragOver": a file dragged over the page, the zone lit (frame 1c).
 */
const variant = screenVariant;
const reviewOn = variant === "review" || variant === "fileDetails";
const choosesFile = variant === "fileDetails";

const start = {
  ...writerFixtures(true),
  "settings.getApp": { metadataEnrichmentEnabled: true, processingPresets: [] },
  "library.rows": recentLibraryRows,
  "library.sourceProgress": recentProgress
};

export const fixtures: ScreenModule["fixtures"] = {
  // "Nova fonte" (frame 1b): the file offered once, the other three origins, "Mais opções" folded,
  // and "Adicionadas hoje e ontem" with one import still generating notes.
  success: choosesFile
    ? {
        ...start,
        // An ISBN in the metadata makes it a book, so the primary is "Revisar estrutura" (2b).
        "ingestion.extractFileMetadata": {
          ...alienistaFile,
          draft: {
            ...alienistaFile.draft,
            values: { ...alienistaFile.draft.values, isbn13: "9788535911664" }
          }
        },
        "ingestion.findDuplicate": null
      }
    : start,
  // A chosen file with nothing to read (2d, "Sem texto legível"): the import has nothing to make.
  // The lookup is off here, which is how the screen knows to choose a file as ⌘N would.
  empty: {
    ...writerFixtures(true),
    "settings.getApp": { metadataEnrichmentEnabled: false, processingPresets: [] },
    "library.rows": { rows: [], total: 0 },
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
/** Frame 1c: a file held over the drop zone once the page is there, as a drag would. */
function useDragOver() {
  useEffect(() => {
    if (variant !== "dragOver") return undefined;
    const over = () => {
      const zone = document.querySelector("[data-drop-zone]");
      if (!zone) return false;
      zone.dispatchEvent(new Event("dragover", { bubbles: true, cancelable: true }));
      return true;
    };
    if (over()) return undefined;
    const observer = new MutationObserver(() => over() && observer.disconnect());
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);
}

function ImportNextScreen() {
  useDragOver();
  const [choose, setChoose] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    try {
      if (reviewOn) localStorage.setItem(reviewStructureStorageKey, "true");
      else localStorage.removeItem(reviewStructureStorageKey);
    } catch {
      // No storage: the review stays off, as the app would have it.
    }
    window.app.settings
      .getApp()
      .then((settings) => live && setChoose(choosesFile || !settings.metadataEnrichmentEnabled))
      .catch(() => live && setChoose(true));
    return () => {
      live = false;
    };
  }, []);
  return (
    <FramedImportNext surface={surface} address={address} title={title(null, t, address)}>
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
