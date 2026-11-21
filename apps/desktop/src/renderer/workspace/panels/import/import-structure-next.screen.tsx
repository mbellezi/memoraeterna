import { useEffect, useRef, type RefObject } from "react";

import type { ScreenModule } from "../../surfaces";
import { planOfMode } from "../../add/add-model";
import { ImportEstimate } from "./ImportEstimate";
import { ImportErrorPage, StructureSkeleton } from "./page-parts";
import { FramedImportNext, ScreenGate, screenT as t } from "./screen-frame";
import {
  estimateFixture,
  sertoesMissingParent,
  sertoesStructure,
  sertoesWithProblem
} from "./screen-fixtures";
import { screenVariant } from "./screen-variant";
import { StructureEditor } from "./StructureEditor";

export const surface = "import-structure-next";

const address = "memora://import";
const fileToken = "00000000-0000-4000-8000-000000000301";
const noop = () => undefined;

/**
 * The variants this module draws in its success mode (see `screen-variant.ts`):
 * - "3b": frame 3a's problem fixed ("Começar na p. 598") and the chosen pair split at "V. A seca"
 *   ("Dividir"), pressed as a person would; the new row opens for renaming;
 * - "stored": a structure kept on its source (a saved book, or "Continuar depois"): no file, the
 *   authorship on the place line, "Continuar depois" beside the import;
 * - "missingParent": a row whose parent is not in the list, with "Mover para o nível principal";
 * - "estimate": a book file's review with the cost line in the footer (EST: the review is where a
 *   priced route's amount shows; the file's preview was cut, so the amount reads "pelo menos").
 */
const variant = screenVariant;

const preview =
  variant === "stored"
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
  success: {
    "ingestion.previewFileStructure": preview,
    "budget.estimateImport": estimateFixture("metered")
  },
  // A file with no structure to review: it goes in as one document, from the page's own footer.
  empty: {
    "ingestion.previewFileStructure": { rootMarkdown: "", boundaries: [], divisions: [] }
  }
};

/**
 * Frame 3b: the problem's fix pressed, the pair chosen again and "Dividir" pressed, once the page
 * is there, as the person would (each step waits for the one before to render).
 */
function useSplitOnce(host: RefObject<HTMLDivElement | null>) {
  const step = useRef(0);
  useEffect(() => {
    const element = host.current;
    if (variant !== "3b" || !element) return undefined;
    const buttonNamed = (name: string) =>
      [...element.querySelectorAll("button")].find(
        (candidate) => candidate.textContent?.trim().startsWith(name) ?? false
      );
    const press = () => {
      if (step.current === 0) {
        const fix = buttonNamed(
          t("import.structureEditor.problem.overlapFix", { values: { page: 598 } })
        );
        if (!fix) return;
        step.current = 1;
        fix.click();
      } else if (step.current === 1) {
        const row = [...element.querySelectorAll<HTMLElement>('[role="treeitem"]')].find(
          (candidate) => candidate.textContent?.includes("Capítulos IV e V")
        );
        if (!row) return;
        step.current = 2;
        row.click();
      } else if (step.current === 2) {
        const split = buttonNamed(t("import.structureEditor.split"));
        if (!split || split.disabled) return;
        step.current = 3;
        split.click();
      }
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
            skeleton={<StructureSkeleton />}
            render={(structure) => (
              <StructureEditor
                t={t}
                structure={structure}
                {...(structure.divisions.length > 0
                  ? { initialSelectedId: pairId(structure) }
                  : {})}
                sourceTitle="Os sertões"
                {...(stored
                  ? { byline: ["Euclides da Cunha", "1902"] }
                  : { fileName: "os-sertoes.pdf" })}
                onLater={noop}
                modeName={t("addFlow.modes.secondBrain.name")}
                {...(variant === "estimate"
                  ? {
                      estimate: (
                        <ImportEstimate
                          t={t}
                          variant="row"
                          plan={planOfMode("secondBrain")}
                          basis={{ kind: "atLeast", chunks: 13 }}
                          model="gpt-4.1"
                        />
                      )
                    }
                  : {})}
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
