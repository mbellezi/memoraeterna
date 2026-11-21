import { AlertTriangle, FileText, Laptop, ListTree } from "lucide-react";
import type { MessageKey, Translator } from "@app/i18n";

import type { FileImportProgress } from "../../../../shared/ipc";
import { Button } from "../../../components/ui/button";
import { Kbd } from "../../../components/ui/kbd";
import { Skeleton } from "../../../components/ui/skeleton";
import { readErrorKeys, type ReadError } from "./import-model";
import { ImportFooter, ImportPageFrame, PageTitle, PlaceLine } from "./page-parts";
import { cn } from "../../../lib/cn";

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

/**
 * The file being read (frames 2a, 2c): the import already started on the choice and does not stop
 * (D20). The page says what is read and how far; the footer says what will happen when the reading
 * ends; "Revisar estrutura" is a quiet action that, pressed while reading, opens the structure
 * editor instead of importing at once.
 */
export function FileReading({
  t,
  progress,
  modeName,
  reviewRequested,
  onReview
}: {
  t: Translator;
  progress: FileImportProgress | null;
  modeName: string;
  reviewRequested: boolean;
  onReview: () => void;
}) {
  const percent = Math.round((progress?.progress ?? 0) * 100);
  const pages =
    progress?.totalPages !== undefined && progress.completedPages !== undefined
      ? t("import.flow.readingPages", {
          values: { completed: progress.completedPages, total: progress.totalPages }
        })
      : null;
  return (
    <ImportPageFrame
      surface="import-reading"
      footer={
        <ImportFooter
          note={
            reviewRequested ? (
              t("import.flow.readingThenReview")
            ) : (
              <span>
                {t("import.flow.readingNext")} <strong>{modeName}</strong>.{" "}
                {t("import.flow.nothingToDo")}
              </span>
            )
          }
          actions={
            <Button variant="ghost" aria-pressed={reviewRequested} onClick={onReview}>
              <ListTree aria-hidden="true" />
              {t("import.flow.reviewStructure")}
            </Button>
          }
        />
      }
    >
      <div className="grid max-w-[37.5rem] gap-3">
        <PlaceLine icon={<Laptop aria-hidden="true" />}>{t("import.flow.readHere")}</PlaceLine>
        <PageTitle>{t("import.flow.readingTitle")}</PageTitle>
        <div className="mt-3 grid gap-2">
          <p className="m-0 flex flex-wrap items-baseline justify-between gap-2 text-sm">
            <span className="text-foreground">
              <strong className="font-semibold">
                {t(progress ? stageKeys[progress.stage] : "import.progress.stages.selectingFile")}
              </strong>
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
        <div className="mt-6 grid gap-0 border-t border-border" aria-hidden="true">
          {[0.6, 0.45, 0.5].map((width, index) => (
            <div key={index} className="flex items-center gap-4 border-b border-border py-3.5">
              <Skeleton className="h-3 w-6" />
              <Skeleton className="h-3" style={{ width: `${width * 100}%` }} />
              <Skeleton className="ml-auto h-3 w-10" />
            </div>
          ))}
        </div>
        <p className="m-0 mt-2 text-sm text-secondary-foreground">
          {t("import.progress.keepOpen")}
        </p>
      </div>
    </ImportPageFrame>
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
              <Button variant="primary" autoFocus onClick={onChooseAgain}>
                {t("import.readError.chooseAnother")}
                <Kbd tone="on-solid">⌘N</Kbd>
              </Button>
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
        <p
          role={reason === "noText" ? "status" : "alert"}
          className={cn(
            "m-0 mt-3 flex items-start gap-2.5 rounded-lg border border-border border-l-2",
            "border-l-danger bg-surface px-4 py-3 text-sm text-foreground [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-danger"
          )}
        >
          <AlertTriangle aria-hidden="true" />
          <span>
            <strong className="font-semibold">{t("import.readError.lead")}</strong>{" "}
            {t(readErrorKeys[reason])}
          </span>
        </p>
      </div>
    </ImportPageFrame>
  );
}
