import { useState, type CSSProperties, type ReactNode } from "react";
import type { ContentsPlanEntry } from "@app/domain";

import { importChunkBasis } from "../../../components/onboarding/import-estimate";
import { planOfMode } from "../../add/add-model";
import { writerFixtures } from "../../add/add-screen-fixtures";
import type { ScreenModule } from "../../surfaces";
import { PanelFrame } from "../../PanelFrame";
import { layoutCustomProperties } from "../../shell-model";
import { useViewportWidth } from "../../use-workspace";
import { Composer, type ComposerEvent } from "./Composer";
import type { ComposerNotice, SaveOutcome } from "./composer/composer-save";
import { composerSession } from "./composer/composer-session";
import type { ComposerDraftValue } from "./composer/draft-store";
import { ModeChip } from "./composer/ModeChip";
import {
  advancePartContext,
  buildPartContext,
  languageOffered,
  type PartContainer,
  type PartContext
} from "./composer/part-context";
import { panelTitleKeys } from "./composer/PartFields";
import type { SiblingPart } from "./composer/part-rules";
import { ImportEstimate } from "./ImportEstimate";
import { estimateFixture } from "./screen-fixtures";
import { ComposerSkeleton, ImportErrorPage } from "./page-parts";
import { FramedImportNext, ScreenGate, screenT as t } from "./screen-frame";
import { screenVariant } from "./screen-variant";

export const surface = "import-part";

const noop = () => undefined;
const bookId = "00000000-0000-4000-8000-0000000000b1";
const issueId = "00000000-0000-4000-8000-0000000000c1";
const partId = (n: number) => `00000000-0000-4000-8000-0000000001${String(n).padStart(2, "0")}`;

/**
 * The part composer of D47 (T239), `memora://import?parent=<id>`: a chapter written from its book.
 * Without a variant, chapter 6 of a book with five chapters and a plan, its text being written
 * (frame 3a); the empty mode is the composer just opened, filled in from the book, with nothing
 * written ("Salvar" disabled). The variants of its success mode (`screen-variant.ts`):
 * - "plan": the plan's lower free slot (4, "Raios cósmicos") comes before the highest number + 1;
 * - "roman": a book numbered I–VIII, the next is IX;
 * - "sibling": the text's heading is a title the book already has, with "Abrir";
 * - "advanced": after ⌘⇧↵, the status line "Capítulo 6 salvo · Abrir" and chapter 7 next;
 * - "language": a book with no language, the text in Portuguese, the once-only offer;
 * - "article": an article of a periodical issue (no number, its own authors);
 * - "restored": the chapter's draft restored, with "Descartar";
 * - "details": "Detalhes" open, the "Herdado do livro" group marked;
 * - "overcap": a book with more than 1,000 parts: no number proposed, and the line that says so;
 * - "pair": a note's composer beside this part's (D46/D47's "two composers"), each with its own ids.
 */
const variant = screenVariant;

const plan: ContentsPlanEntry[] = [
  { number: "1", title: "Nossa imagem do universo" },
  { number: "2", title: "Espaço e tempo" },
  { number: "3", title: "O universo em expansão" },
  { number: "4", title: "Raios cósmicos" },
  { number: "5", title: "Partículas elementares" },
  { number: "6", title: "Buracos negros" },
  { number: "7", title: "Buracos negros não são tão negros" },
  { number: "8", title: "A origem e o destino do universo" }
];

const bookDescriptor = {
  type: "Book",
  title: "Uma breve história do tempo",
  creators: [{ name: "Stephen Hawking", role: "author" }],
  publisher: "Intrínseca",
  publishedYear: 2015,
  language: "pt-BR",
  tags: ["física", "cosmologia"],
  tableOfContents: plan
};

const book = (patch: Partial<PartContainer> = {}): PartContainer => ({
  id: bookId,
  title: "Uma breve história do tempo",
  type: "Book",
  language: "pt-BR",
  updatedAt: "2026-11-20T18:00:00.000Z",
  descriptor: bookDescriptor,
  plan,
  ...patch
});

const chapter = (n: number, number = String(n), firstPage = String(1 + (n - 1) * 18)) => ({
  id: partId(n),
  title: plan[n - 1]?.title ?? `Capítulo ${number}`,
  number,
  firstPage
});
const five: SiblingPart[] = [1, 2, 3, 4, 5].map((n) => chapter(n));
const roman = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII"];

function contextOf(): PartContext {
  switch (variant) {
    case "plan":
      return buildPartContext(
        book(),
        five.filter((part) => part.number !== "4"),
        "72"
      );
    case "roman":
      return buildPartContext(
        book({ plan: null, descriptor: { ...bookDescriptor, tableOfContents: undefined } }),
        roman.map((number, index) => ({ ...chapter(index + 1, number), title: `Parte ${number}` })),
        "160"
      );
    case "language":
      return buildPartContext(
        book({ language: "und", descriptor: { ...bookDescriptor, language: undefined } }),
        five,
        "90"
      );
    case "article":
      return buildPartContext(
        {
          id: issueId,
          title: "Piauí nº 218",
          type: "PeriodicalIssue",
          language: "pt-BR",
          updatedAt: "2026-11-20T18:00:00.000Z",
          descriptor: {
            type: "PeriodicalIssue",
            title: "Piauí nº 218",
            publicationTitle: "Piauí",
            issueNumber: "218",
            language: "pt-BR"
          },
          plan: null
        },
        [
          { id: partId(1), title: "A memória em disputa", number: null, firstPage: "12" },
          { id: partId(2), title: "O arquivo que ninguém lê", number: null, firstPage: "24" }
        ],
        "31"
      );
    case "overcap":
      return buildPartContext(book(), five, "90", true);
    case "advanced":
      return advancePartContext(buildPartContext(book(), five, "90"), {
        id: partId(6),
        number: "6",
        title: "Buracos negros",
        firstPage: "91",
        lastPage: "108"
      });
    default:
      return buildPartContext(book(), five, "90");
  }
}

const chapterSix = [
  "# Buracos negros",
  "",
  "O termo buraco negro é de origem muito recente. Foi cunhado em 1969 pelo cientista americano " +
    "John Wheeler como uma descrição gráfica de uma ideia que remonta a pelo menos duzentos anos, " +
    "a uma época em que havia duas teorias sobre a luz."
].join("\n");
const plainPortuguese =
  "O termo buraco negro é de origem muito recente e foi cunhado em 1969 pelo cientista americano " +
  "John Wheeler como uma descrição gráfica de uma ideia que remonta a pelo menos duzentos anos, a " +
  "uma época em que havia duas teorias sobre a luz: uma delas, que Newton defendia, era a de que a " +
  "luz era composta de partículas; a outra era a de que ela era feita de ondas.";

function contentOf(empty: boolean): string {
  if (empty || variant === "advanced" || variant === "restored") return "";
  switch (variant) {
    case "plan":
      return "Quando a Terra é atingida por partículas vindas do espaço, a atmosfera as detém.";
    case "roman":
      return "A teoria da relatividade geral de Einstein parece governar a estrutura do universo.";
    case "sibling":
      return "# Espaço e tempo\n\nNossas ideias atuais sobre o movimento dos corpos remontam a Galileu e Newton.";
    case "language":
      return plainPortuguese;
    case "article":
      return "# A cidade que esquece\n\nNo centro de São Paulo, um prédio guarda o arquivo de três jornais.";
    default:
      return chapterSix;
  }
}

const restoredDraft: ComposerDraftValue = {
  kind: "BookChapter",
  title: "Buracos negros",
  titleEdited: false,
  text: chapterSix,
  fields: { chapterNumber: "6", pageStart: "91" },
  savedAt: new Date(Date.now() - 86_400_000).toISOString()
};

const screenEvent = (): ComposerEvent | undefined =>
  variant === "language" ? { kind: "languageOffer", language: "pt-BR" } : undefined;

const notice = (): ComposerNotice | null =>
  variant === "advanced"
    ? { kind: "partSaved", id: partId(6), number: "6", title: "Buracos negros" }
    : null;

export const fixtures: ScreenModule["fixtures"] = {
  success: {
    ...writerFixtures(true, "gpt-4.1"),
    "budget.estimateImport": estimateFixture(null),
    "settings.getApp": { metadataEnrichmentEnabled: true, processingPresets: [] }
  },
  // The composer just opened from its book: filled in, nothing written yet.
  empty: {
    ...writerFixtures(true),
    "budget.estimateImport": estimateFixture(null),
    "settings.getApp": { metadataEnrichmentEnabled: false, processingPresets: [] }
  }
};

function PartComposer({ empty }: { empty: boolean }) {
  // The session's count and the once-only language offer, set before the composer renders.
  useState(() => {
    composerSession.reset(
      variant === "advanced"
        ? { count: 1, last: { id: partId(6), title: "Buracos negros" }, carry: null }
        : undefined
    );
    languageOffered.clear();
    return null;
  });
  const [context] = useState(contextOf);
  const save = (): Promise<SaveOutcome> => Promise.resolve({ status: "saved" });
  const event = screenEvent();
  return (
    <Composer
      t={t}
      initialKind={context.kind}
      initialFocus="text"
      enrichmentEnabled={false}
      modeName={t("addFlow.modes.secondBrain.name")}
      initialContent={contentOf(empty)}
      initialDetailsOpen={variant === "details"}
      onContinue={noop}
      part={{
        context,
        onOpenSibling: noop,
        onUseLanguage: () => Promise.resolve(true),
        languageOffered: () => languageOffered.has(context.container.id),
        onLanguageOffered: () => languageOffered.add(context.container.id),
        onLanguageDeclined: noop
      }}
      direct={{
        save,
        modeChip: (
          <ModeChip
            t={t}
            mode="secondBrain"
            modeName={t("addFlow.modes.secondBrain.name")}
            readiness={{ status: "ready", writer: true }}
            onMode={noop}
          />
        ),
        estimate: (text) => (
          <ImportEstimate
            t={t}
            variant="caption"
            note
            subject="text"
            plan={planOfMode("secondBrain")}
            model="gpt-4.1"
            basis={importChunkBasis({ origin: "manual", content: text, file: null })}
            onOpenAiSettings={noop}
          />
        ),
        notice: notice(),
        restore: variant === "restored" && !empty ? restoredDraft : null,
        onDiscardDraft: noop,
        onOpenSource: noop,
        portal: false,
        ...(event ? { screenEvent: event } : {})
      }}
    />
  );
}

function PartScreen() {
  const unit = variant === "article" ? "articles" : "chapters";
  return (
    <FramedImportNext
      surface={surface}
      address={`memora://import?parent=${variant === "article" ? issueId : bookId}`}
      title={t(panelTitleKeys[unit])}
    >
      {(report) => (
        <ScreenGate
          report={report}
          probe={() => window.app.settings.getApp()}
          skeleton={<ComposerSkeleton />}
          stateOf={(settings) => (settings.metadataEnrichmentEnabled ? "success" : "empty")}
          render={(settings) => <PartComposer empty={!settings.metadataEnrichmentEnabled} />}
          renderError={(retry) => (
            <ImportErrorPage
              t={t}
              surface="import"
              place={t(panelTitleKeys[unit])}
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

/** A note's composer, as Escrever uma nota opens it, for the "pair" frame. */
function NoteComposer() {
  return (
    <Composer
      t={t}
      initialKind="PersonalNote"
      initialFocus="text"
      enrichmentEnabled={false}
      modeName={t("addFlow.modes.secondBrain.name")}
      initialContent={
        "A recuperação ativa fortalece o traço de memória mais do que reler.\n\n" +
        "Testar-se cedo, antes de dominar o assunto, ajuda mais do que parece."
      }
      onContinue={noop}
      direct={{
        save: () => Promise.resolve({ status: "saved" }),
        modeChip: (
          <ModeChip
            t={t}
            mode="secondBrain"
            modeName={t("addFlow.modes.secondBrain.name")}
            readiness={{ status: "ready", writer: true }}
            onMode={noop}
          />
        ),
        estimate: (text) => (
          <ImportEstimate
            t={t}
            variant="caption"
            note
            plan={planOfMode("secondBrain")}
            model="gpt-4.1"
            basis={importChunkBasis({ origin: "manual", content: text, file: null })}
            onOpenAiSettings={noop}
          />
        ),
        notice: null,
        restore: null,
        onDiscardDraft: noop,
        onOpenSource: noop,
        portal: false
      }}
    />
  );
}

/** One of the pair's panels: the real frame, already answered. */
function PairPanel({
  address,
  title,
  top,
  children
}: {
  address: string;
  title: string;
  top: boolean;
  children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-1">
      <PanelFrame
        t={t}
        surface={surface}
        address={address}
        kind={null}
        kindLabel={title}
        title={title}
        mode="full"
        top={top}
        state="success"
        canBack={false}
        canForward={false}
        onBack={noop}
        onForward={noop}
        onClose={noop}
        focusMode={false}
        onToggleFocusMode={noop}
        onOpen={noop}
      >
        {children}
      </PanelFrame>
    </div>
  );
}

/** A note being written beside chapter 6: two composers, each its own (T239 r2, A1). */
function PairScreen() {
  const width = useViewportWidth();
  return (
    <div
      className="flex h-full bg-background"
      style={layoutCustomProperties(width) as CSSProperties}
    >
      <div className="w-(--spine-w) shrink-0 border-r border-border" aria-hidden="true" />
      <div className="flex min-w-0 flex-1">
        <PairPanel
          address="memora://import?kind=PersonalNote"
          title={t("import.composer.panelTitle")}
          top={false}
        >
          <NoteComposer />
        </PairPanel>
        <PairPanel
          address={`memora://import?parent=${bookId}`}
          title={t(panelTitleKeys.chapters)}
          top
        >
          <PartComposer empty={false} />
        </PairPanel>
      </div>
    </div>
  );
}

export function render() {
  return variant === "pair" ? <PairScreen /> : <PartScreen />;
}
