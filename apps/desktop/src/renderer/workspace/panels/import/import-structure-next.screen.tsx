import { EmptyState } from "../../../components/ui/empty-state";
import type { ScreenModule } from "../../surfaces";
import { FramedImportNext, ScreenGate, screenT as t } from "./screen-frame";
import { sertoesWithProblem } from "./screen-fixtures";
import { StructureEditor } from "./StructureEditor";

export const surface = "import-structure-next";

const address = "memora://import";
const fileToken = "00000000-0000-4000-8000-000000000301";

/** The design's chosen row: the low-confidence pair, with a boundary inside it. */
const pairId = (structure: { divisions: Array<{ id: string; title: string }> }) =>
  structure.divisions.find((division) => division.title === "Capítulos IV e V")?.id ?? "";

export const fixtures: ScreenModule["fixtures"] = {
  // "Revisar estrutura" (frame 3a): parts nest, a figure skipped, a low-confidence row, a problem
  // that blocks the import, and the "Trecho" sheet at the chosen row's boundary.
  success: { "ingestion.previewFileStructure": sertoesWithProblem },
  // A file with no structure to review: it goes in as one document.
  empty: {
    "ingestion.previewFileStructure": { rootMarkdown: "", boundaries: [], divisions: [] }
  }
};

function StructureScreen() {
  return (
    <FramedImportNext surface={surface} address={address} title={t("import.structureEditor.title")}>
      {(report) => (
        <ScreenGate
          report={report}
          probe={() => window.app.ingestion.previewFileStructure({ fileToken, sourceType: "Book" })}
          stateOf={(structure) => (structure.divisions.length === 0 ? "empty" : "success")}
          render={(structure) =>
            structure.divisions.length === 0 ? (
              <EmptyState
                className="max-w-(--measure)"
                headline={t("import.structureEditor.noneTitle")}
              >
                {t("import.structureEditor.noneBody")}
              </EmptyState>
            ) : (
              <StructureEditor
                t={t}
                structure={structure}
                initialSelectedId={pairId(structure)}
                sourceTitle="Os sertões"
                fileName="os-sertoes.pdf"
                modeName={t("addFlow.modes.secondBrain.name")}
                onImport={() => undefined}
                onBack={() => undefined}
              />
            )
          }
        />
      )}
    </FramedImportNext>
  );
}

export function render() {
  return <StructureScreen />;
}
