import { useState } from "react";
import type { SourceDescriptor, SourceItemType } from "@app/domain";

import type { DuplicatePolicy } from "../../../../shared/ipc";
import { importChunkBasis } from "../../../components/onboarding/import-estimate";
import { planOfMode } from "../../add/add-model";
import { writerFixtures } from "../../add/add-screen-fixtures";
import type { ScreenModule } from "../../surfaces";
import { Composer, type ComposerEvent } from "./Composer";
import type { ComposerNotice, SaveOutcome } from "./composer/composer-save";
import { composerSession } from "./composer/composer-session";
import type { ComposerDraftValue } from "./composer/draft-store";
import { ModeChip } from "./composer/ModeChip";
import { ConfirmStep } from "./ConfirmStep";
import { buildDescriptor, type FormValues } from "./descriptor-values";
import { ImportEstimate } from "./ImportEstimate";
import { ComposerSkeleton, ImportErrorPage } from "./page-parts";
import { FramedImportNext, ScreenGate, screenT as t } from "./screen-frame";
import { estimateFixture, lectureNote } from "./screen-fixtures";
import { screenVariant } from "./screen-variant";

export const surface = "import-compose-next";

const address = "memora://import";
const noop = () => undefined;

/**
 * The variants this module draws in its success mode (see `screen-variant.ts`). Without one, the
 * composer of D46 (T236) with a note being written, its title following the first line (frame 5b);
 * the empty mode is "Escrever uma nota" just opened (5a). The composer's other states:
 * - "details": "Detalhes" open as a sheet (5d); "daily" and "issue": the kinds with a required
 *   field beside the chip; "parts": a book written part by part;
 * - "link" and "linkOff": "Colar link" with the page lookup on and off; "video": a YouTube link
 *   turned the chip to Vídeo, with the way back;
 * - "restored": a draft restored, with "Descartar" (its question: click that button);
 * - "similar": a save finds a similar source (click `[data-composer-save="another"]` for the band);
 * - "saved": after "Salvar e escrever outra", the status line and the session's count;
 * - "pasted": a Word paste converted, with "Colar como texto simples" (click the editor's
 *   "Visualizar" tab for the preview with the same line); "pastedPlain": a large HTML pasted as
 *   text, with "Converter formatação";
 * - "kept": "Manter existente" answered (the existing source kept, nothing saved); "discarded": the
 *   draft discarded; "keepOnly": the footer in "Só guardar", whose cost line says it uses no AI;
 * - "repeat" and "repeatSheet": "Repetir da anterior" on the meta line and at the top of the sheet
 *   (frames 11a, 11c; click `[data-composer-repeat]` for 11b and 11d).
 * The rest are the confirmation step a chosen file keeps (T202):
 * - "confirm": nothing like it in the Library;
 * - "duplicate": a source like it found, with the three choices, the new source first;
 * - "checkFailed": the duplicate check could not run, and the page says so;
 * - "meteredUnderCent": the amount rounds below a cent ("Menos de US$ 0,01");
 * - the confirmation's cost line (EST, owner question 33; "confirm" says it for a subscription route,
 *   "sem custo extra"): "metered" and "meteredEstimated" (the amount for this note, the price known or
 *   guessed), "meteredSearchable" (the same route with "Pesquisável e organizado": no writing model,
 *   no cost), "local", "none" (no writing model is ready: the footer names the searchable mode, since no
 *   notes are written, and the line offers Settings), "storeOnly" (the mode that uses no AI),
 *   "estimateLoading" and "estimateError" (with its retry).
 */
const variant = screenVariant;
const composerVariants = [
  "details",
  "daily",
  "issue",
  "parts",
  "link",
  "linkOff",
  "video",
  "restored",
  "similar",
  "saved",
  "pasted",
  "pastedPlain",
  "kept",
  "discarded",
  "keepOnly",
  "repeat",
  "repeatSheet"
] as const;
type ComposerVariant = (typeof composerVariants)[number] | null;
const composerVariant: ComposerVariant = (composerVariants as readonly string[]).includes(
  variant ?? ""
)
  ? (variant as ComposerVariant)
  : null;
const confirming =
  variant === "confirm" ||
  variant === "duplicate" ||
  variant === "checkFailed" ||
  variant === "metered" ||
  variant === "meteredUnderCent" ||
  variant === "meteredEstimated" ||
  variant === "meteredSearchable" ||
  variant === "local" ||
  variant === "none" ||
  variant === "storeOnly" ||
  variant === "estimateLoading" ||
  variant === "estimateError";

const noteValues = {
  title: "Aula 7 — Memória de trabalho e atenção",
  creators: "author: Helena Duarte",
  language: "pt-BR",
  tags: "psicologia, memória"
};

export const fixtures: ScreenModule["fixtures"] = {
  // A note being written (frame 5b): the text first, the title following its first line.
  success: {
    ...writerFixtures(variant !== "none", "gpt-4.1"),
    "budget.estimateImport": estimateFixture(variant),
    "settings.getApp": {
      metadataEnrichmentEnabled: composerVariant !== "linkOff",
      processingPresets: []
    }
  },
  // "Escrever uma nota" just opened (frame 5a): nothing written yet.
  empty: {
    ...writerFixtures(true),
    "budget.estimateImport": estimateFixture(variant),
    "settings.getApp": { metadataEnrichmentEnabled: false, processingPresets: [] }
  }
};

function Confirm() {
  const mode =
    variant === "storeOnly"
      ? "storeOnly"
      : variant === "meteredSearchable" || variant === "none"
        ? "searchable"
        : "secondBrain";
  const [policy, setPolicy] = useState<DuplicatePolicy>("version");
  const built = buildDescriptor("PersonalNote", noteValues, null);
  if (!built.success) return null;
  const descriptor: SourceDescriptor = built.data;
  return (
    <ConfirmStep
      t={t}
      descriptor={descriptor}
      words={lectureNote.split(/\s+/).length}
      duplicate={
        variant === "duplicate"
          ? {
              id: "00000000-0000-4000-8000-000000000601",
              title: "Aula 7 — Memória de trabalho",
              type: "PersonalNote"
            }
          : null
      }
      checking={false}
      checkFailed={variant === "checkFailed"}
      policy={policy}
      onPolicy={setPolicy}
      modeName={
        mode === "storeOnly"
          ? t("addFlow.modes.storeOnly.name")
          : mode === "searchable"
            ? t("addFlow.modes.searchable.name")
            : t("addFlow.modes.secondBrain.name")
      }
      estimate={{
        // No writing model: the plan still asks for the second brain, which writes nothing.
        plan: planOfMode(variant === "none" ? "secondBrain" : mode),
        model: "gpt-4.1",
        basis: importChunkBasis({ origin: "manual", content: lectureNote, file: null })
      }}
      busy={false}
      failure={null}
      onOpenAiSettings={noop}
      onBack={noop}
      onSave={noop}
      onOpenSource={noop}
    />
  );
}

const detailValues: FormValues = {
  creators: noteValues.creators,
  language: noteValues.language,
  tags: noteValues.tags
};
const previous = {
  id: "00000000-0000-4000-8000-000000000602",
  title: "Aula 6 — Memória de longo prazo"
};
const wordPaste: ComposerEvent = {
  kind: "paste",
  report: {
    kind: "converted",
    origin: "word",
    start: 0,
    markdown: lectureNote,
    plain: lectureNote.replace(/[#*]/gu, "")
  }
};
const plainPaste: ComposerEvent = {
  kind: "paste",
  report: {
    kind: "plainLarge",
    start: 0,
    plain: lectureNote.replace(/[#*]/gu, ""),
    html: `<h1>${lectureNote.split("\n")[0]?.replace(/^# /u, "") ?? ""}</h1>`
  }
};
const restoredDraft: ComposerDraftValue = {
  v: 1,
  kind: "PersonalNote",
  title: "",
  titleEdited: false,
  text: lectureNote,
  fields: { tags: noteValues.tags },
  savedAt: new Date(Date.now() - 86_400_000).toISOString()
};
const bookDraft: ComposerDraftValue = {
  v: 1,
  kind: "Book",
  title: "Os sertões",
  titleEdited: true,
  text: "",
  fields: { creators: "author: Euclides da Cunha" },
  parts: [
    { id: "p1", title: "A terra", content: "O planalto central do Brasil desce…" },
    { id: "p2", title: "O homem", content: "Preliminares. A gênese das raças…" },
    { id: "p3", title: "A luta", content: "" }
  ],
  savedAt: new Date().toISOString()
};

/** The composer's direct save as the screens show it, over a save that answers at once. */
function DirectComposer({ enrichment }: { enrichment: boolean }) {
  const v = composerVariant;
  // The session the status row and "Repetir da anterior" read, set before the composer renders.
  useState(() => {
    composerSession.reset(
      v === "saved" || v === "repeat" || v === "repeatSheet"
        ? {
            count: 3,
            last: previous,
            carry: {
              title: previous.title,
              values: {
                creators: noteValues.creators,
                tags: noteValues.tags,
                context: "Psicologia Cognitiva II"
              }
            }
          }
        : undefined
    );
    return null;
  });
  const kind: SourceItemType =
    v === "link" || v === "linkOff"
      ? "WebArticle"
      : v === "video"
        ? "Video"
        : v === "daily"
          ? "DailyNote"
          : v === "issue"
            ? "PeriodicalIssue"
            : "PersonalNote";
  const notice: ComposerNotice | null =
    v === "saved"
      ? { kind: "saved", id: previous.id, title: previous.title, note: true }
      : v === "kept"
        ? { kind: "kept", id: previous.id, title: previous.title }
        : v === "discarded"
          ? { kind: "discarded" }
          : null;
  const save = (): Promise<SaveOutcome> =>
    Promise.resolve(
      v === "similar"
        ? {
            status: "duplicate",
            candidate: {
              id: "00000000-0000-4000-8000-000000000601",
              title: "Aula 7 — Memória de trabalho",
              type: "PersonalNote"
            }
          }
        : { status: "saved" }
    );
  const content =
    v === "saved" || v === "kept" || v === "discarded" || (!enrichment && v !== "linkOff")
      ? ""
      : v === "link" || v === "linkOff" || v === "video"
        ? ""
        : v === "issue"
          ? "# Piauí nº 218 — novembro\n\n## Editorial\n\n## A memória em disputa"
          : lectureNote;
  const values: FormValues =
    v === "link"
      ? { url: "https://www.scientificamerican.com/article/working-memory/" }
      : v === "linkOff"
        ? { url: "https://www.scientificamerican.com/article/working-memory/" }
        : v === "video"
          ? { url: "https://www.youtube.com/watch?v=UWKvpFZJwcE" }
          : v === "issue"
            ? { publicationTitle: "Piauí" }
            : v === "details"
              ? detailValues
              : {};
  const mode = v === "keepOnly" ? "storeOnly" : "secondBrain";
  return (
    <Composer
      t={t}
      initialKind={kind}
      initialFocus={kind === "WebArticle" || kind === "Video" ? "link" : "text"}
      enrichmentEnabled={enrichment}
      modeName={t("addFlow.modes.secondBrain.name")}
      initialContent={content}
      initialValues={values}
      initialDetailsOpen={v === "details" || v === "repeatSheet"}
      onContinue={noop}
      direct={{
        save,
        modeChip: (
          <ModeChip
            t={t}
            mode={mode}
            modeName={t(
              mode === "storeOnly"
                ? "addFlow.modes.storeOnly.name"
                : "addFlow.modes.secondBrain.name"
            )}
            readiness={{ status: "ready", writer: true }}
            onMode={noop}
          />
        ),
        estimate: (text) => (
          <ImportEstimate
            t={t}
            variant="caption"
            note
            plan={planOfMode(mode)}
            model="gpt-4.1"
            basis={importChunkBasis({ origin: "manual", content: text, file: null })}
            onOpenAiSettings={noop}
          />
        ),
        notice,
        restore: v === "restored" ? restoredDraft : v === "parts" ? bookDraft : null,
        onDiscardDraft: noop,
        onOpenSource: noop,
        portal: false,
        ...(v === "pasted"
          ? { screenEvent: wordPaste }
          : v === "pastedPlain"
            ? { screenEvent: plainPaste }
            : v === "video"
              ? { screenEvent: { kind: "video", url: values.url ?? "" } as const }
              : v === "parts"
                ? { screenEvent: null }
                : {})
      }}
    />
  );
}

function ComposeScreen() {
  return (
    <FramedImportNext
      surface={surface}
      address={address}
      // "Colar link" opens the panel as "Novo link"; the other states were opened as a note.
      title={t(
        composerVariant === "link" || composerVariant === "linkOff" || composerVariant === "video"
          ? "import.composer.panelTitleLink"
          : "import.composer.panelTitle"
      )}
    >
      {(report) => (
        <ScreenGate
          report={report}
          probe={() => window.app.settings.getApp()}
          skeleton={confirming ? undefined : <ComposerSkeleton />}
          stateOf={(settings) =>
            settings.metadataEnrichmentEnabled || composerVariant === "linkOff"
              ? "success"
              : "empty"
          }
          render={(settings) =>
            confirming ? (
              <Confirm />
            ) : (
              <DirectComposer enrichment={settings.metadataEnrichmentEnabled} />
            )
          }
          renderError={(retry) => (
            <ImportErrorPage
              t={t}
              surface="import-compose"
              place={t("import.composer.panelTitle")}
              title={t("import.flow.openFailedTitle")}
              reason={t("import.flow.openFailed")}
              onRetry={retry}
              onClose={noop}
            />
          )}
        />
      )}
    </FramedImportNext>
  );
}

export function render() {
  return <ComposeScreen />;
}
