import type { ReactNode } from "react";
import { AlertTriangle, FileText, Laptop, ListTree } from "lucide-react";
import type { MessageKey, Translator } from "@app/i18n";

import type { FileImportProgress, FileMetadataExtractionResult } from "../../../../shared/ipc";
import { cn } from "../../../lib/cn";
import { Button } from "../../../components/ui/button";
import { Kbd } from "../../../components/ui/kbd";
import { creatorsToField, draftToValues } from "./descriptor-values";
import { readErrorKeys, type ReadError } from "./import-model";
import {
  FooterPrimary,
  ImportFooter,
  ImportPageFrame,
  MetaLine,
  PageTitle,
  PlaceLine,
  QuietTag
} from "./page-parts";

const stageKeys = {
  selecting_file: "import.progress.stages.selectingFile",
  inspecting_file: "import.progress.stages.inspectingFile",
  loading_engine: "import.progress.stages.loadingEngine",
  converting_document: "import.progress.stages.convertingDocument",
  processing_pages: "import.progress.stages.processingPages",
  serializing: "import.progress.stages.serializing",
  extracting_metadata: "import.progress.stages.extractingMetadata",
  storing_cover: "import.progress.stages.storingCover",
  completed: "import.progress.stages.completed"
} satisfies Record<FileImportProgress["stage"], MessageKey>;

/** What a read file says about itself: the title the import uses, where it came from, the facts. */
export function fileFacts(t: Translator, file: FileMetadataExtractionResult) {
  const values = draftToValues(file.draft.values);
  const fromMetadata =
    Boolean(values.title?.trim()) && file.draft.provenance.title?.source !== "manual";
  const title = values.title?.trim() || file.fileName.replace(/\.[^.]+$/, "");
  const pages = Number(values.pageCount ?? file.draft.values.pageCount ?? 0);
  const meta = [
    creatorsToField(values.creators ?? "")
      .split("; ")
      .filter(Boolean)
      .join(", "),
    pages > 0 ? t("import.flow.pagesCount", { values: { count: pages } }) : ""
  ].filter(Boolean);
  const tag = fromMetadata
    ? t(
        file.mimeType === "application/pdf"
          ? "import.flow.titleFromPdf"
          : "import.flow.titleFromFile"
      )
    : t("import.flow.titleFromName");
  return { title, tag, meta };
}

/**
 * The file being read (frames 2a, 2c): the import already started on the choice and does not stop
 * (D20). The page says what is read and how far; once the file's metadata is in, it names the
 * title the import uses, where that title came from, the authorship and the pages, and the footer
 * says what will be made. "Revisar estrutura" is a quiet action that, pressed while the file is
 * read, opens the structure editor instead of importing at once; once the import is under way it
 * leaves. There is no cancel in main yet: "Fechar" closes the page and the import goes on.
 */
export function FileReading({
  t,
  progress,
  modeName,
  file = null,
  committed = false,
  reviewRequested,
  onReview,
  onClose
}: {
  t: Translator;
  progress: FileImportProgress | null;
  modeName: string;
  file?: FileMetadataExtractionResult | null;
  committed?: boolean;
  reviewRequested: boolean;
  onReview: () => void;
  onClose?: () => void;
}) {
  const percent = committed ? 100 : Math.round((progress?.progress ?? 0) * 100);
  const pages =
    !committed && progress?.totalPages !== undefined && progress.completedPages !== undefined
      ? t("import.flow.readingPages", {
          values: { completed: progress.completedPages, total: progress.totalPages }
        })
      : null;
  const facts = file ? fileFacts(t, file) : null;
  const stage = committed
    ? t("import.flow.creatingStage")
    : t(progress ? stageKeys[progress.stage] : "import.progress.stages.selectingFile");
  return (
    <ImportPageFrame
      surface="import-reading"
      footer={
        <ImportFooter
          note={
            committed && facts ? (
              <span>
                {t("import.flow.creatingBefore")} <strong>{facts.title}</strong>{" "}
                {t("import.flow.creatingAfter")} <strong>{modeName}</strong>.{" "}
                {t("import.flow.nothingToDo")}
              </span>
            ) : reviewRequested ? (
              t("import.flow.readingThenReview")
            ) : (
              <span>
                {t("import.flow.readingNext")} <strong>{modeName}</strong>.{" "}
                {t("import.flow.nothingToDo")}
              </span>
            )
          }
          actions={
            <>
              {committed ? null : (
                <Button variant="ghost" aria-pressed={reviewRequested} onClick={onReview}>
                  <ListTree aria-hidden="true" />
                  {t("import.flow.reviewStructure")}
                </Button>
              )}
              {onClose ? (
                <Button variant="ghost" onClick={onClose}>
                  {t("import.flow.closeContinues")}
                </Button>
              ) : null}
            </>
          }
        />
      }
    >
      <div className="grid max-w-[37.5rem] gap-3">
        <PlaceLine icon={file ? <FileText aria-hidden="true" /> : <Laptop aria-hidden="true" />}>
          {file ? (
            <>
              <span className="min-w-0 [overflow-wrap:anywhere]">{file.fileName}</span>
              <span aria-hidden="true">·</span>
            </>
          ) : null}
          <span>{t("import.flow.readingHere")}</span>
        </PlaceLine>
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <PageTitle>{facts ? facts.title : t("import.flow.readingTitle")}</PageTitle>
          {facts ? <QuietTag>{facts.tag}</QuietTag> : null}
        </div>
        {facts && facts.meta.length > 0 ? (
          <MetaLine>
            <span>{facts.meta.join(" · ")}</span>
          </MetaLine>
        ) : null}
        <div className="mt-3 grid gap-2">
          <p
            role="status"
            aria-live="polite"
            className="m-0 flex flex-wrap items-baseline justify-between gap-2 text-sm"
          >
            <span className="text-foreground">
              <strong className="font-semibold">{stage}</strong>
              {pages ? <span className="text-secondary-foreground"> {pages}</span> : null}
            </span>
            <span className="tabular-nums text-secondary-foreground">
              {t("import.progress.percent", { values: { percent } })}
            </span>
          </p>
          <div
            role="progressbar"
            aria-label={t("import.flow.readingTitle")}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            aria-valuetext={pages ?? t("import.progress.percent", { values: { percent } })}
            className="h-1.5 overflow-hidden rounded-full bg-soft"
          >
            <div
              className="h-full rounded-full bg-accent transition-[width] duration-(--motion-slow)"
              style={{ width: `${Math.max(2, percent)}%` }}
            />
          </div>
        </div>
      </div>
    </ImportPageFrame>
  );
}

function ErrorBox({ children, role }: { children: ReactNode; role: "status" | "alert" }) {
  return (
    <p
      role={role}
      className={cn(
        "m-0 mt-3 flex items-start gap-2.5 rounded-lg border border-border border-l-2",
        "border-l-danger bg-surface px-4 py-3 text-sm text-foreground [text-wrap:pretty] [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-danger"
      )}
    >
      <AlertTriangle aria-hidden="true" />
      <span>{children}</span>
    </p>
  );
}

/**
 * A file that could not be read (frame 2d): the reason and what to do in one line; nothing was
 * made and the original did not change. "Escolher outro arquivo… ⌘N" tries again.
 */
export function FileReadError({
  t,
  reason,
  fileName,
  onChooseAgain,
  onClose
}: {
  t: Translator;
  reason: ReadError;
  fileName: string | null;
  onChooseAgain: () => void;
  onClose?: () => void;
}) {
  return (
    <ImportPageFrame
      surface="import-read-error"
      footer={
        <ImportFooter
          note={t("import.readError.nothingMade")}
          actions={
            <>
              {onClose ? (
                <Button variant="ghost" onClick={onClose}>
                  {t("shell.actions.close")}
                  <Kbd>Esc</Kbd>
                </Button>
              ) : null}
              <FooterPrimary shortcut="⌘N" onClick={onChooseAgain} autoFocus>
                {t("import.readError.chooseAnother")}
              </FooterPrimary>
            </>
          }
        />
      }
    >
      <div className="grid max-w-[37.5rem] gap-3">
        <PlaceLine icon={<FileText aria-hidden="true" />}>
          {fileName ? <span>{fileName}</span> : null}
          {fileName ? <span aria-hidden="true">·</span> : null}
          <span>{t("import.readError.nothingLeft")}</span>
        </PlaceLine>
        <PageTitle>{fileName ?? t("import.readError.title")}</PageTitle>
        <ErrorBox role={reason === "noText" ? "status" : "alert"}>
          <strong className="font-semibold">{t("import.readError.lead")}</strong>{" "}
          {t(readErrorKeys[reason])}
        </ErrorBox>
      </div>
    </ImportPageFrame>
  );
}

/**
 * The file was read but its import failed (a queue that did not start, a store that refused): the
 * page names the file and the failure in its own words and never says nothing was made, since main
 * may have stored the source before the failure.
 */
export function FileImportFailed({
  t,
  message,
  file,
  onChooseAgain,
  onClose
}: {
  t: Translator;
  message: MessageKey;
  file: FileMetadataExtractionResult;
  onChooseAgain: () => void;
  onClose?: () => void;
}) {
  const facts = fileFacts(t, file);
  return (
    <ImportPageFrame
      surface="import-failed"
      footer={
        <ImportFooter
          note={t("import.flow.importFailedNote")}
          actions={
            <>
              {onClose ? (
                <Button variant="ghost" onClick={onClose}>
                  {t("shell.actions.close")}
                </Button>
              ) : null}
              <FooterPrimary shortcut="⌘N" onClick={onChooseAgain} autoFocus>
                {t("import.readError.chooseAnother")}
              </FooterPrimary>
            </>
          }
        />
      }
    >
      <div className="grid max-w-[37.5rem] gap-3">
        <PlaceLine icon={<FileText aria-hidden="true" />}>
          <span className="min-w-0 [overflow-wrap:anywhere]">{file.fileName}</span>
        </PlaceLine>
        <PageTitle>{facts.title}</PageTitle>
        <ErrorBox role="alert">
          <strong className="font-semibold">{t("import.flow.importFailedLead")}</strong>{" "}
          {t(message)}
        </ErrorBox>
      </div>
    </ImportPageFrame>
  );
}
