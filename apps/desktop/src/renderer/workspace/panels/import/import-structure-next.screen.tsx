import { useEffect, useRef, type RefObject } from "react";

import type { ScreenModule } from "../../surfaces";
import { planOfMode } from "../../add/add-model";
import { ImportEstimate } from "./ImportEstimate";
import { ImportErrorPage, StructureSkeleton } from "./page-parts";
import { FramedImportNext, ScreenGate, screenT as t } from "./screen-frame";
import {
  estimateFixture,
  readingDescription,
  sertoesAiReading,
  sertoesAiReadingSeveral,
  sertoesKeptAiReading,
  sertoesMissingParent,
  sertoesSameReading,
  sertoesStructure,
  sertoesWithProblem
} from "./screen-fixtures";
import { screenVariant } from "./screen-variant";
import { StructureEditor } from "./StructureEditor";

export const surface = "import-structure-next";

const address = "memora://import";
const fileToken = "00000000-0000-4000-8000-000000000301";
const structureId = "00000000-0000-4000-8000-000000000302";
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
 * The structure reading (F7), on the clean sample, one story with the owner's reader (gpt-5.6-luna
 * on the ChatGPT subscription; the default success shows its offer), each pressed as a person would:
 * - "aiDisclosure": "Pedir leitura da IA" opened; "aiDisclosurePerToken",
 *   "aiDisclosureUnknownPrice" and "aiDisclosureLocal": the same on a priced route, on one whose
 *   price the app does not know, and on a model on this Mac;
 * - "aiNoWriter", "aiOversized": the offer unavailable, with the way to fix it and without one;
 * - "aiReading": asked, the AI still reading;
 * - "aiArrived": its reading arrived, the first tab still open with its differences tagged;
 *   "aiArrivedAiTab": the AI's tab opened after it; "aiSeveral": a reading that differs at four
 *   points, with "Próxima diferença";
 * - "aiSame": it read exactly the automatic reading; "aiFailed": the call failed, to ask again;
 * - "aiKept": a draft kept from the AI's reading and opened again ("Atual", read by the AI).
 */
const variant = screenVariant;
const aiVariant = variant?.startsWith("ai") ? variant : null;
/** The variants that press "Pedir leitura da IA", and those that then send it. */
const opens = aiVariant !== null && !["aiNoWriter", "aiOversized", "aiKept"].includes(aiVariant);
const sends = [
  "aiReading",
  "aiArrived",
  "aiArrivedAiTab",
  "aiSeveral",
  "aiSame",
  "aiFailed"
].includes(aiVariant ?? "");

const preview =
  aiVariant === "aiKept"
    ? sertoesKeptAiReading
    : variant === "stored" || aiVariant
      ? sertoesStructure
      : variant === "missingParent"
        ? sertoesMissingParent
        : sertoesWithProblem;

const describeAnswer =
  aiVariant === "aiDisclosurePerToken"
    ? readingDescription("per_token")
    : aiVariant === "aiDisclosureUnknownPrice"
      ? readingDescription("per_token_unknown")
      : aiVariant === "aiDisclosureLocal"
        ? readingDescription("local")
        : aiVariant === "aiNoWriter"
          ? { available: false, reason: "no_writer", reader: null }
          : aiVariant === "aiOversized"
            ? {
                available: false,
                reason: "oversized",
                reader: readingDescription("subscription").reader
              }
            : readingDescription("subscription");

/** The answer to "Pedir leitura": still reading (never answers), arrived, the same, or failed. */
const requestAnswer = () =>
  aiVariant === "aiReading"
    ? new Promise<never>(() => undefined)
    : aiVariant === "aiSame"
      ? sertoesSameReading()
      : aiVariant === "aiFailed"
        ? { ok: false, reason: "call_failed", usage: null }
        : aiVariant === "aiSeveral"
          ? sertoesAiReadingSeveral()
          : sertoesAiReading();

/** The design's chosen row: the low-confidence pair, with a boundary inside it. */
const pairId = (structure: { divisions: Array<{ id: string; title: string }> }) =>
  structure.divisions.find((division) => division.title === "Capítulos IV e V")?.id ?? "";

export const fixtures: ScreenModule["fixtures"] = {
  // "Revisar estrutura" (frame 3a): parts nest, a figure skipped, a low-confidence row, a problem
  // that blocks the import, and the "Trecho" sheet at the chosen row's boundary.
  success: {
    "ingestion.previewFileStructure": preview,
    "budget.estimateImport": estimateFixture("metered"),
    "ingestion.describeStructureReading": describeAnswer,
    "ingestion.requestStructureReading": requestAnswer,
    "ingestion.cancelStructureReading": true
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

/**
 * The structure reading's variants: "Pedir leitura da IA" pressed once the offer is ready, then
 * "Pedir leitura" in its disclosure where the variant sends it.
 */
function useAskOnce(host: RefObject<HTMLDivElement | null>) {
  const step = useRef(0);
  useEffect(() => {
    const element = host.current;
    if (!opens || !element) return undefined;
    const press = () => {
      if (step.current === 0) {
        const ask = element.querySelector<HTMLButtonElement>(
          '[data-ai-reading="offer"] button[aria-expanded="false"]'
        );
        if (!ask || ask.getAttribute("aria-disabled") === "true") return;
        step.current = 1;
        ask.click();
      } else if (step.current === 1 && sends) {
        const send = element.querySelector<HTMLButtonElement>("[data-ai-reading-send]");
        if (!send || send.getAttribute("aria-disabled") === "true") return;
        step.current = 2;
        send.click();
      } else if (step.current === 2 && aiVariant === "aiArrivedAiTab") {
        const tab = element.querySelector<HTMLButtonElement>('[data-reading-tab="ai"]');
        if (!tab) return;
        step.current = 3;
        tab.click();
      }
    };
    press();
    const observer = new MutationObserver(press);
    observer.observe(element, { childList: true, subtree: true, attributes: true });
    return () => observer.disconnect();
  }, [host]);
}

function StructureScreen() {
  const host = useRef<HTMLDivElement>(null);
  useSplitOnce(host);
  useAskOnce(host);
  const stored = variant === "stored" || aiVariant === "aiKept";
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
                reading={{
                  origin: stored
                    ? { kind: "stored", structureId }
                    : { kind: "file", fileToken, sourceType: "Book" },
                  plan: planOfMode("secondBrain"),
                  current: aiVariant === "aiKept",
                  onOpenSetting: noop
                }}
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
