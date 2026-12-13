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
  sertoesAiReadingOf,
  sertoesAiReadingSeveral,
  sertoesKeptAiReading,
  sertoesMissingParent,
  sertoesSameReading,
  sertoesStructure,
  sertoesWithProblem
} from "./screen-fixtures";
import { screenVariant } from "./screen-variant";
import { StructureEditor } from "./StructureEditor";
import { setNotesLater, toCandidate, type Division } from "./structure-model";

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
 *   priced route's amount shows; the file's preview was cut, so the amount reads "pelo menos");
 * - "notesLater": three chapters keep their notes for later ("Notas depois"): their tags, the
 *   line over the tree counting whose notes the AI writes now, and the footer's sentence.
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
 * - "aiKept": a draft kept from the AI's reading and opened again ("Atual", read by the AI);
 * - "aiMerge", "aiRetitle", "aiOtherStart", "aiSkip", "aiParts": a reading that differs at one point
 *   of that kind (two chapters joined, another title, another start, a unit skipped, only the parts);
 *   "aiPartsSplit": the parts moved together with a split (two points);
 * - "aiNavigate": the four-point reading with "Próxima diferença" pressed once (the line names the
 *   point it went to, its rows marked);
 * - "aiPending": the AI tab opened and asked again, a row moved while the new reading ran: the new
 *   reading kept aside in a line, with "Substituir a aba IA" and "Descartar";
 * - "aiSameKept": asked again with an AI tab there, and the new reading is the automatic one: the
 *   AI tab stays, and a line says so.
 * Choosing point by point (each point's "… como a IA" / "… como a automática", ⌘J):
 * - "aiTakeAi": the four-point reading's AI tab at its second difference, its take offered;
 *   ("aiNavigate" shows the same on the first tab);
 * - "aiTaken": the first tab right after taking the AI's version at one point;
 * - "aiTakenSeveral": the first tab after three takes (one difference left);
 * - "aiTakeProblem": the AI tab after including "Nota preliminar" like the automatic reading,
 *   exactly as the row's own "Incluir": its text overlaps "Preliminares", and the editor's own
 *   problem line and fix follow (a take is never refused for that).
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
  "aiFailed",
  "aiMerge",
  "aiRetitle",
  "aiOtherStart",
  "aiSkip",
  "aiParts",
  "aiNavigate",
  "aiPending",
  "aiPartsSplit",
  "aiSameKept",
  "aiTakeAi",
  "aiTaken",
  "aiTakenSeveral",
  "aiTakeProblem"
].includes(aiVariant ?? "");
const oneKind = {
  aiMerge: "merge",
  aiRetitle: "retitle",
  aiOtherStart: "otherStart",
  aiSkip: "skip",
  aiParts: "parts",
  aiPartsSplit: "partsSplit",
  aiTakeProblem: "skipOverlap"
} as const;
let requests = 0;
/** "aiPending": the second reading answers once a row of the AI tab has moved. */
let answerPending: (() => void) | null = null;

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
const requestAnswer = () => {
  requests += 1;
  if (aiVariant && aiVariant in oneKind)
    return sertoesAiReadingOf(oneKind[aiVariant as keyof typeof oneKind]);
  // The second reading of "aiPending" answers once a row moved while it ran.
  if (aiVariant === "aiPending" && requests > 1)
    return new Promise((resolve) => {
      answerPending = () => resolve(sertoesAiReadingSeveral());
    });
  if (aiVariant === "aiSameKept" && requests > 1) return sertoesSameReading();
  return aiVariant === "aiReading"
    ? new Promise<never>(() => undefined)
    : aiVariant === "aiSame"
      ? sertoesSameReading()
      : aiVariant === "aiFailed"
        ? { ok: false, reason: "call_failed", cause: "rate_limited", usage: null }
        : aiVariant === "aiSeveral" ||
            aiVariant === "aiNavigate" ||
            aiVariant === "aiTakeAi" ||
            aiVariant === "aiTaken" ||
            aiVariant === "aiTakenSeveral"
          ? sertoesAiReadingSeveral()
          : sertoesAiReading();
};

/** One pressed step of a variant's script: done when it found what to press. */
type ScriptStep = (element: HTMLElement) => boolean;
const points = (element: HTMLElement) =>
  Number(element.querySelector("[data-reading-compare]")?.getAttribute("data-points") ?? -1);
const pressIn = (element: HTMLElement, selector: string) => {
  const target = element.querySelector<HTMLElement>(selector);
  if (!target) return false;
  target.click();
  return true;
};
const nextDifference: ScriptStep = (element) => pressIn(element, "[data-next-difference]");
/** The take on the line, once a step named the difference (the count is `left` before it). */
const takeAt =
  (left: number): ScriptStep =>
  (element) =>
    points(element) === left &&
    element.querySelector("[data-difference-position]") !== null &&
    pressIn(element, "[data-reading-compare] [data-reading-take]");
const after =
  (left: number, then: ScriptStep): ScriptStep =>
  (element) =>
    points(element) === left && then(element);
const aiTab: ScriptStep = (element) => pressIn(element, '[data-reading-tab="ai"]');
const scripts: Partial<Record<string, ScriptStep[]>> = {
  aiTakeAi: [
    aiTab,
    (element) =>
      element.querySelector('[data-reading-tab="ai"][aria-selected="true"]') !== null &&
      nextDifference(element)
  ],
  aiTaken: [nextDifference, takeAt(4)],
  aiTakenSeveral: [
    nextDifference,
    takeAt(4),
    after(3, nextDifference),
    takeAt(3),
    after(2, nextDifference),
    takeAt(2)
  ],
  aiTakeProblem: [
    aiTab,
    (element) => {
      if (!element.querySelector('[data-reading-tab="ai"][aria-selected="true"]')) return false;
      const row = [...element.querySelectorAll<HTMLElement>('[role="treeitem"]')].find(
        (candidate) => candidate.textContent?.includes("Nota preliminar")
      );
      row?.click();
      return Boolean(row);
    },
    (element) => pressIn(element, "[data-reading-compare] [data-reading-take]")
  ]
};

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
    // Each mount (a theme, a width) asks its own first reading.
    requests = 0;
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
      } else if (
        step.current === 2 &&
        (aiVariant === "aiArrivedAiTab" || aiVariant === "aiPending")
      ) {
        const tab = element.querySelector<HTMLButtonElement>('[data-reading-tab="ai"]');
        if (!tab) return;
        step.current = 3;
        tab.click();
      } else if (step.current >= 2 && aiVariant && scripts[aiVariant]) {
        const script = scripts[aiVariant]!;
        const at = step.current - 2;
        if (at >= script.length || !element.querySelector("[data-reading-tab]")) return;
        if (script[at]!(element)) step.current += 1;
      } else if (step.current === 2 && aiVariant === "aiSameKept") {
        const again = element.querySelector<HTMLButtonElement>(
          '[data-ai-reading="arrived"] [data-ai-reading-trigger][aria-expanded="false"]'
        );
        if (!again) return;
        step.current = 4;
        again.click();
      } else if (step.current === 2 && aiVariant === "aiNavigate") {
        const next = element.querySelector<HTMLButtonElement>("[data-next-difference]");
        if (!next) return;
        step.current = 3;
        next.click();
      } else if (step.current === 3 && aiVariant === "aiPending") {
        const again = element.querySelector<HTMLButtonElement>(
          '[data-ai-reading="arrived"] [data-ai-reading-trigger][aria-expanded="false"]'
        );
        if (!again) return;
        step.current = 4;
        again.click();
      } else if (step.current === 4 && (aiVariant === "aiPending" || aiVariant === "aiSameKept")) {
        const send = element.querySelector<HTMLButtonElement>("[data-ai-reading-send]");
        if (!send || send.getAttribute("aria-disabled") === "true") return;
        step.current = 5;
        send.click();
      } else if (step.current === 5 && aiVariant === "aiPending") {
        if (!element.querySelector('[data-ai-reading="reading"]')) return;
        // The chosen row's own actions are the only ones shown.
        const down = element.querySelector<HTMLButtonElement>(
          `button[aria-label="${t("import.structureEditor.moveDown")}"]`
        );
        if (!down) return;
        step.current = 6;
        down.click();
        window.setTimeout(() => answerPending?.(), 0);
      }
    };
    press();
    const observer = new MutationObserver(press);
    observer.observe(element, { childList: true, subtree: true, attributes: true });
    return () => observer.disconnect();
  }, [host]);
}

/** "notesLater": three chapters keep their notes for later (the first of them the chosen row). */
const someNotesLater = (divisions: Division[]): Division[] =>
  ["Capítulo II", "Capítulo III", "Capítulos IV e V"].reduce(
    (list, title) =>
      setNotesLater(list, list.find((division) => division.title === title)?.id ?? "", true),
    divisions
  );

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
                // Segundo cérebro writes notes, so each chapter's may be kept for later.
                notesChoice
                {...(variant === "notesLater"
                  ? { initialDivisions: someNotesLater(structure.divisions.map(toCandidate)) }
                  : {})}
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
