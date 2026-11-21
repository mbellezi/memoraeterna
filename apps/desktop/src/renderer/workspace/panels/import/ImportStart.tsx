import { useState, type ReactNode } from "react";
import { BookOpen, ChevronRight, Laptop, Link2, PencilLine, Upload } from "lucide-react";
import type { Translator } from "@app/i18n";

import { cn } from "../../../lib/cn";
import { Button } from "../../../components/ui/button";
import { Kbd } from "../../../components/ui/kbd";
import { ImportFooter, ImportPageFrame, PageTitle, PlaceLine, SectionLabel } from "./page-parts";
import { RecentImports, type RecentImport } from "./RecentImports";

export type StartOrigin = "note" | "link" | "catalogue";

/**
 * The drop zone (frames 1b, 1c; F5 §7.7's on the first run): the file offered once, by a drop or
 * by "Escolher arquivo… ⌘N", which starts the import on the choice. On drag-over the zone takes the
 * accent and says what happens on the drop; the drop itself reaches the window's drop handler,
 * which imports with the current mode.
 */
export function DropZone({
  t,
  onChooseFile,
  busy,
  after,
  headline
}: {
  t: Translator;
  onChooseFile: () => void;
  busy?: boolean;
  /** The line under the formats: what happens after the drop. */
  after?: ReactNode;
  headline?: string;
}) {
  const [over, setOver] = useState(false);
  return (
    <div
      data-drop-zone=""
      onDragOver={(event) => {
        event.preventDefault();
        if (!over) setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={() => setOver(false)}
      className={cn(
        "flex flex-wrap items-center gap-x-5 gap-y-3 rounded-xl border border-dashed px-6 py-6",
        over ? "border-accent bg-accent-soft" : "border-border-strong bg-surface"
      )}
    >
      <Upload
        aria-hidden="true"
        className={cn("size-6 shrink-0", over ? "text-accent" : "text-secondary-foreground")}
      />
      <div className="grid min-w-0 flex-1 basis-64 gap-1">
        <p className="m-0 font-reading text-xl font-semibold text-foreground [text-wrap:balance]">
          {over ? t("import.flow.dropRelease") : (headline ?? t("import.flow.dropHere"))}
        </p>
        <p className="m-0 text-xs text-secondary-foreground">
          {t("import.flow.formatsList")}{" "}
          <span className="whitespace-nowrap">· {t("import.flow.formatsWhere")}</span>
        </p>
        {after ? <p className="m-0 text-sm text-secondary-foreground">{after}</p> : null}
      </div>
      <Button variant="primary" disabled={busy} onClick={onChooseFile}>
        {t("import.flow.chooseFile")}
        <Kbd tone="on-solid">⌘N</Kbd>
      </Button>
    </div>
  );
}

/** One of "Ou comece por": a neutral card with a glyph, its name and a quiet second line. */
function OriginCard({
  icon,
  label,
  hint,
  shortcut,
  onClick
}: {
  icon: ReactNode;
  label: string;
  hint: string;
  shortcut?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "grid min-w-0 gap-1 rounded-lg border border-border-strong bg-surface",
        "px-3.5 py-3 text-left hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      )}
    >
      <span className="flex items-center justify-between gap-2 text-secondary-foreground [&>svg]:size-4">
        {icon}
        {shortcut ? <Kbd>{shortcut}</Kbd> : null}
      </span>
      <span className="mt-2 text-sm font-semibold text-foreground">{label}</span>
      <span className="text-xs text-secondary-foreground">{hint}</span>
    </button>
  );
}

/**
 * "Nova fonte" (frame 1b): the file offered once, the three other origins as neutral cards, and
 * "Mais opções" behind a disclosure that opens its sheet. The default path never stops (D20):
 * choosing a file starts the import.
 */
export function ImportStart({
  t,
  modeName,
  optionsDetail,
  optionsOpen,
  reviewStructure = false,
  recents = [],
  onToggleOptions,
  onChooseFile,
  onOrigin,
  onOpenSource,
  onCancel,
  sheet,
  busy
}: {
  t: Translator;
  modeName: string;
  /** "Segundo cérebro · fonte nova", after the disclosure. */
  optionsDetail: string;
  optionsOpen: boolean;
  /** "Revisar a estrutura antes de importar" is ticked: the footer says the file waits (1d). */
  reviewStructure?: boolean;
  /** "Adicionadas hoje e ontem": null while read, empty to leave the section out. */
  recents?: readonly RecentImport[] | null;
  onToggleOptions: () => void;
  onChooseFile: () => void;
  onOrigin: (origin: StartOrigin) => void;
  onOpenSource?: (sourceId: string) => void;
  onCancel?: () => void;
  sheet?: ReactNode;
  busy?: boolean;
}) {
  return (
    <ImportPageFrame
      surface="import-start"
      sheet={sheet}
      footer={
        <ImportFooter
          note={
            reviewStructure ? (
              <span>
                {t("import.flow.startNextReviewBefore")}{" "}
                <strong>{t("import.flow.startNextReviewStrong")}</strong>{" "}
                {t("import.flow.startNextReviewAfter")}
              </span>
            ) : (
              <span>
                {t("import.flow.startNext")} <strong>{modeName}</strong>.
              </span>
            )
          }
          actions={
            onCancel ? (
              <Button variant="ghost" onClick={onCancel}>
                {t("shell.actions.cancel")}
                <Kbd>Esc</Kbd>
              </Button>
            ) : null
          }
        />
      }
    >
      <div className="grid max-w-[37.5rem] gap-5">
        <div className="grid gap-2">
          <PlaceLine icon={<Laptop aria-hidden="true" />}>{t("import.flow.localOnly")}</PlaceLine>
          <PageTitle>{t("import.flow.title")}</PageTitle>
          <button
            type="button"
            aria-expanded={optionsOpen}
            onClick={onToggleOptions}
            className="inline-flex min-h-7 w-fit max-w-full items-center gap-1.5 rounded-md text-left text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            <ChevronRight
              aria-hidden="true"
              className={cn(
                "size-3.5 text-secondary-foreground transition-transform",
                optionsOpen && "rotate-90"
              )}
            />
            <span className="font-semibold text-foreground">{t("import.flow.moreOptions")}</span>
            <span className="min-w-0 text-secondary-foreground">{optionsDetail}</span>
          </button>
        </div>
        <div className="border-t border-border pt-5">
          <DropZone t={t} onChooseFile={onChooseFile} busy={busy ?? false} />
        </div>
        <section aria-labelledby="start-origins" className="grid gap-2.5">
          <SectionLabel id="start-origins">{t("import.flow.orStartWith")}</SectionLabel>
          <div className="grid grid-cols-1 gap-2.5 @min-[40rem]/import:grid-cols-3">
            <OriginCard
              icon={<PencilLine aria-hidden="true" />}
              label={t("import.flow.originNote")}
              hint={t("import.flow.originNoteHint")}
              onClick={() => onOrigin("note")}
            />
            <OriginCard
              icon={<Link2 aria-hidden="true" />}
              label={t("import.flow.originLink")}
              hint={t("import.flow.originLinkHint")}
              onClick={() => onOrigin("link")}
            />
            <OriginCard
              icon={<BookOpen aria-hidden="true" />}
              label={t("import.flow.originCatalogue")}
              hint={t("import.flow.originCatalogueHint")}
              onClick={() => onOrigin("catalogue")}
            />
          </div>
        </section>
        <RecentImports
          t={t}
          recents={recents}
          {...(onOpenSource ? { onOpen: onOpenSource } : {})}
        />
      </div>
    </ImportPageFrame>
  );
}
