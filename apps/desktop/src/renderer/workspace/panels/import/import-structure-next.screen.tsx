import { useEffect, useRef, type RefObject } from "react";

import type { ScreenModule } from "../../surfaces";
import { ImportErrorPage } from "./page-parts";
import { FramedImportNext, ScreenGate, screenT as t } from "./screen-frame";
import { sertoesMissingParent, sertoesStructure, sertoesWithProblem } from "./screen-fixtures";
import { screenVariant } from "./screen-variant";
import { StructureEditor } from "./StructureEditor";

export const surface = "import-structure-next";

const address = "memora://import";
const fileToken = "00000000-0000-4000-8000-000000000301";
const noop = () => undefined;

/**
 * The variants this module draws in its success mode (see `screen-variant.ts`):
 * - "3b": the chosen pair split at "V. A seca" with "Dividir aqui", as a person would press it;
 * - "stored": a structure kept on its source (a saved book, or "Continuar depois"): no file, the
 *   authorship on the place line, "Continuar depois" beside the import;
 * - "missingParent": a row whose parent is not in the list, with "Mover para o nível principal".
 */
const variant = screenVariant;

const preview =
  variant === "3b" || variant === "stored"
    ? sertoesStructure
    : variant === "missingParent"
      ? sertoesMissingParent
      : sertoesWithProblem;

/** The design's chosen row: the low-confidence pair, with a boundary inside it. */
const pairId = (structure: { divisions: Array<{ id: string; title: string }> }) =>
  structure.divisions.find((division) => division.title === "Capítulos IV e V")?.id ?? "";

export const fixtures: ScreenModule["fixtures"] = {
  // "Revisar estrutura" (frame 3a): parts nest, a figure skipped, a low-confidence row, a problem
  // that blocks the import, and the "Trecho" sheet at the chosen row's boundary.
  success: { "ingestion.previewFileStructure": preview },
  // A file with no structure to review: it goes in as one document, from the page's own footer.
  empty: {
    "ingestion.previewFileStructure": { rootMarkdown: "", boundaries: [], divisions: [] }
  }
};

/** Frame 3b: "Dividir aqui" pressed once the page is there, as the person would. */
function useSplitOnce(host: RefObject<HTMLDivElement | null>) {
  const done = useRef(false);
  useEffect(() => {
    const element = host.current;
    if (variant !== "3b" || !element) return undefined;
    const press = () => {
      if (done.current) return;
      const button = [...element.querySelectorAll("button")].find(
        (candidate) => candidate.textContent?.trim() === t("import.structureEditor.splitHere")
      );
      if (!button) return;
      done.current = true;
      button.click();
    };
    press();
    const observer = new MutationObserver(press);
    observer.observe(element, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [host]);
}

function StructureScreen() {
  const host = useRef<HTMLDivElement>(null);
  useSplitOnce(host);
  const stored = variant === "stored";
  return (
    <div ref={host} className="contents">
      <FramedImportNext
        surface={surface}
        address={address}
        title={t("import.structureEditor.title")}
      >
        {(report) => (
          <ScreenGate
            report={report}
            probe={() =>
              window.app.ingestion.previewFileStructure({ fileToken, sourceType: "Book" })
            }
            stateOf={(structure) => (structure.divisions.length === 0 ? "empty" : "success")}
            render={(structure) => (
              <StructureEditor
                t={t}
                structure={structure}
                {...(structure.divisions.length > 0
                  ? { initialSelectedId: pairId(structure) }
                  : {})}
                sourceTitle="Os sertões"
                {...(stored
                  ? { byline: ["Euclides da Cunha", "1902"], onLater: noop }
                  : { fileName: "os-sertoes.pdf" })}
                modeName={t("addFlow.modes.secondBrain.name")}
                onImport={noop}
                onBack={noop}
              />
            )}
            renderError={(retry) => (
              <ImportErrorPage
                t={t}
                surface="import-structure"
                place={t("import.structureEditor.title")}
                title={t("import.structureEditor.openFailedTitle")}
                reason={t("import.flow.openFailed")}
                onRetry={retry}
                onClose={noop}
              />
            )}
          />
        )}
      </FramedImportNext>
    </div>
  );
}

export function render() {
  return <StructureScreen />;
}
