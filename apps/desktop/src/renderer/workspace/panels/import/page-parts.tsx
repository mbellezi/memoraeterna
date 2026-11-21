import type { ReactNode, Ref } from "react";
import { X } from "lucide-react";
import type { Translator } from "@app/i18n";

import { cn } from "../../../lib/cn";
import { ScrollArea } from "../../../components/ui/scroll-area";
import { Skeleton } from "../../../components/ui/skeleton";

/**
 * The parts every rebuilt import page shares (design `final/notes.md`, "Direction"): the Source
 * page's anatomy (place line, serif `h1`, meta line, body) in the object pages' grid (600 of text,
 * a 48 gap, a 264 margin, left anchored, so the text column never moves), a raised sheet over the
 * right gutter that becomes a drawer from the bottom edge in a narrow panel, and a two-row footer
 * on the panel's bottom edge (status over actions).
 */

/**
 * The page in its panel: the body scrolls on its own, the sheet floats over the gutter and the
 * footer sits on the panel's bottom edge. The frame's body pads its sides and ends; this box takes
 * that padding back, so the scroll bar is at the panel's edge and nothing renders below the footer.
 */
export function ImportPageFrame({
  children,
  footer,
  sheet,
  viewportRef,
  surface = "import"
}: {
  children: ReactNode;
  footer?: ReactNode;
  /** A sheet open over the page (Detalhes, Mais opções, Trecho). */
  sheet?: ReactNode;
  viewportRef?: Ref<HTMLDivElement>;
  surface?: string;
}) {
  return (
    <div
      data-import-page={surface}
      className="@container/import relative -mx-(--top-pl) -mb-12 -mt-5 flex h-[calc(100%+4.25rem)] min-h-0 flex-col"
    >
      {/* The sheet sits over the page and ends at the footer, however tall the footer grows. */}
      <div className="relative flex min-h-0 flex-1 flex-col">
        <ScrollArea
          className="min-h-0 flex-1"
          viewportClassName="[&>div]:block!"
          {...(viewportRef ? { viewportRef } : {})}
        >
          <div className="px-(--top-pl) pb-8 pt-6">{children}</div>
        </ScrollArea>
        {sheet}
      </div>
      {footer}
    </div>
  );
}

/** Text column and margin: side by side when the panel holds both, the margin under it otherwise. */
export function PageGrid({ main, margin }: { main: ReactNode; margin?: ReactNode }) {
  return (
    <div className="grid min-w-0 gap-10 @min-[57rem]/import:grid-cols-[minmax(0,37.5rem)_16.5rem] @min-[57rem]/import:gap-12">
      <div className="min-w-0 max-w-[37.5rem]">{main}</div>
      {margin ? <aside className="min-w-0 max-w-[37.5rem]">{margin}</aside> : null}
    </div>
  );
}

/** The place line above the `h1`: a glyph and a quiet sentence (the file, the destination). */
export function PlaceLine({ icon, children }: { icon?: ReactNode; children: ReactNode }) {
  return (
    <p className="m-0 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm text-secondary-foreground [&_svg]:size-3.5 [&_svg]:shrink-0">
      {icon}
      {children}
    </p>
  );
}

/** The page's serif title. */
export function PageTitle({ children, id }: { children: ReactNode; id?: string }) {
  return (
    <h1
      id={id}
      className="m-0 font-reading text-2xl font-semibold leading-snug text-foreground [text-wrap:balance]"
    >
      {children}
    </h1>
  );
}

/** The meta line under the title: chips and short facts; "·" only between two text items. */
export function MetaLine({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 text-sm text-secondary-foreground">
      {children}
    </div>
  );
}

/** A small caps section label ("ESTRUTURA DO SUMÁRIO", "OU COMECE POR", "DETALHES"). */
export function SectionLabel({ children, id }: { children: ReactNode; id?: string }) {
  return (
    <h2
      id={id}
      className="m-0 text-xs font-semibold uppercase tracking-[0.08em] text-secondary-foreground"
    >
      {children}
    </h2>
  );
}

/** A tag after a title or a chip ("dos metadados do PDF", "confiança baixa"). */
export function QuietTag({
  children,
  tone = "neutral"
}: {
  children: ReactNode;
  tone?: "neutral" | "warning";
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 text-xs leading-5",
        tone === "warning"
          ? "border-warning text-warning"
          : "border-border-strong text-secondary-foreground"
      )}
    >
      {children}
    </span>
  );
}

/**
 * The footer on the panel's bottom edge: an optional status row (what happened, or why the primary
 * waits) over the actions row (a quiet note or hint on the left, the buttons on the right).
 */
export function ImportFooter({
  status,
  statusTone = "neutral",
  note,
  actions
}: {
  status?: ReactNode;
  statusTone?: "neutral" | "warning";
  note?: ReactNode;
  actions: ReactNode;
}) {
  return (
    <footer className="shrink-0 border-t border-border bg-background">
      {status ? (
        <p
          role="status"
          className={cn(
            "m-0 flex min-w-0 items-center gap-2 border-b border-border px-(--top-pl) py-2 text-sm [&_svg]:size-4 [&_svg]:shrink-0",
            statusTone === "warning"
              ? "bg-warning-soft text-foreground [&_svg]:text-warning"
              : "text-secondary-foreground"
          )}
        >
          {status}
        </p>
      ) : null}
      <div className="flex min-h-14 flex-wrap items-center justify-between gap-x-4 gap-y-2 px-(--top-pl) py-2.5">
        <div className="min-w-0 flex-1 text-sm text-secondary-foreground [&_strong]:font-semibold [&_strong]:text-foreground">
          {note}
        </div>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">{actions}</div>
      </div>
    </footer>
  );
}

/**
 * A sheet over the right gutter (1440: raised, with its edge and shadow; the text column keeps its
 * x) or a drawer from the bottom edge in a narrow panel. Non-modal: the page stays usable, Esc and
 * the close button shut it.
 */
export function SideSheet({
  t,
  title,
  detail,
  onClose,
  children,
  labelledBy
}: {
  t: Translator;
  title: ReactNode;
  detail?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  labelledBy: string;
}) {
  return (
    <section
      role="region"
      aria-labelledby={labelledBy}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          onClose();
        }
      }}
      className={cn(
        "absolute inset-x-0 bottom-0 z-20 flex max-h-[55%] flex-col border-t border-border-strong bg-surface shadow-[var(--shadow-pop)]",
        "@min-[57rem]/import:inset-x-auto @min-[57rem]/import:right-0 @min-[57rem]/import:top-0",
        "@min-[57rem]/import:bottom-0 @min-[57rem]/import:max-h-none @min-[57rem]/import:w-[23rem] @min-[57rem]/import:border-l @min-[57rem]/import:border-t-0"
      )}
    >
      <header className="flex shrink-0 items-center gap-2 border-b border-border px-5 py-3">
        <h2 id={labelledBy} className="m-0 text-sm font-semibold text-foreground">
          {title}
        </h2>
        {detail ? (
          <span className="min-w-0 flex-1 text-sm text-secondary-foreground">· {detail}</span>
        ) : (
          <span className="flex-1" />
        )}
        <button
          type="button"
          aria-label={t("ui.close")}
          onClick={onClose}
          className={cn(
            "inline-flex size-7 items-center justify-center rounded-md text-secondary-foreground",
            "hover:bg-surface-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent [&>svg]:size-4"
          )}
        >
          <X aria-hidden="true" />
        </button>
      </header>
      <div className="min-h-0 flex-1 overflow-auto px-5 py-4">{children}</div>
    </section>
  );
}

/** The page's shape while its first read is out: place line, title, meta, and the body's rows. */
export function ImportPageSkeleton() {
  return (
    <div className="grid max-w-[37.5rem] gap-4" aria-hidden="true">
      <Skeleton className="h-4 w-2/5" />
      <Skeleton className="h-8 w-3/5" />
      <Skeleton className="h-6 w-1/2" />
      <Skeleton className="mt-4 h-28 rounded-xl" />
      <div className="grid grid-cols-3 gap-3">
        <Skeleton className="h-20 rounded-lg" />
        <Skeleton className="h-20 rounded-lg" />
        <Skeleton className="h-20 rounded-lg" />
      </div>
    </div>
  );
}
