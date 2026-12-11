import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type Ref
} from "react";
import { AlertTriangle, X } from "lucide-react";
import type { Translator } from "@app/i18n";

import { cn } from "../../../lib/cn";
import { Button } from "../../../components/ui/button";
import { Kbd } from "../../../components/ui/kbd";
import { ScrollArea } from "../../../components/ui/scroll-area";
import { Skeleton } from "../../../components/ui/skeleton";
import { isSaveAnotherKey, isSubmitKey } from "./import-model";

/**
 * The parts every rebuilt import page shares (design `final/notes.md`, "Direction"): the Source
 * page's anatomy (place line, serif `h1`, meta line, body) in the object pages' grid (600 of text,
 * a 48 gap, a 300 margin as frame 9a draws it, left anchored, so the text column never moves), a
 * raised sheet over the right gutter that becomes a drawer from the bottom edge in a narrow panel,
 * and a two-row footer on the panel's bottom edge (status over actions).
 */

/**
 * The page in its panel: the body scrolls on its own, the sheet floats over the gutter and the
 * footer sits on the panel's bottom edge. The frame's body pads its sides and ends; this box takes
 * that padding back, so the scroll bar is at the panel's edge and nothing renders below the footer.
 * While a drawer covers the bottom of a narrow panel, the body gets room under it and the row
 * marked `data-reveal` scrolls above it. ⌘↵ anywhere in the page (the footer included) calls
 * `onSubmit`, after the render the key caused: a field that commits what is typed on that key (a
 * tag being written) is saved with it, never left behind.
 */
const dialogSelector = '[role="dialog"], [role="alertdialog"]';
/** Whether a key comes from inside a dialog, or lands while one is open in the document. */
function dialogOpen(target: EventTarget | null): boolean {
  if (target instanceof Element && target.closest(dialogSelector)) return true;
  return Boolean(
    globalThis.document?.querySelector(
      '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]'
    )
  );
}

export function ImportPageFrame({
  children,
  footer,
  sheet,
  viewportRef,
  surface = "import",
  onSubmit,
  onSubmitAnother,
  onKeyDown
}: {
  children: ReactNode;
  footer?: ReactNode;
  /** A sheet open over the page (Detalhes, Mais opções, Trecho). */
  sheet?: ReactNode;
  viewportRef?: Ref<HTMLDivElement>;
  surface?: string;
  onSubmit?: () => void;
  /** ⌘⇧↵ anywhere in the page, after the render the key caused, as ⌘↵ (the composer's "Salvar e escrever outra"). */
  onSubmitAnother?: () => void;
  /**
   * The page's own keys, anywhere in it (the footer and a sheet included), before ⌘↵: the
   * structure editor's ⌘Z and ⌘⇧Z. A key it handles (`preventDefault`) does not submit.
   */
  onKeyDown?: (event: ReactKeyboardEvent<HTMLDivElement>) => void;
}) {
  const sheetSlot = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const [drawer, setDrawer] = useState(0);
  const open = Boolean(sheet);
  const submit = useRef(onSubmit);
  const submitAnother = useRef(onSubmitAnother);
  const [submits, setSubmits] = useState<{ count: number; another: boolean }>({
    count: 0,
    another: false
  });
  useLayoutEffect(() => {
    submit.current = onSubmit;
    submitAnother.current = onSubmitAnother;
  });
  useEffect(() => {
    if (submits.count === 0) return;
    if (submits.another) submitAnother.current?.();
    else submit.current?.();
  }, [submits]);
  useLayoutEffect(() => {
    const element = sheetSlot.current?.lastElementChild;
    if (!open || !(element instanceof HTMLElement) || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      const height = element.offsetLeft <= 0 ? element.offsetHeight : 0;
      setDrawer(height);
      if (height > 0)
        window.requestAnimationFrame(() =>
          root.current
            ?.querySelector<HTMLElement>("[data-reveal='true']")
            ?.scrollIntoView?.({ block: "nearest" })
        );
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [open]);
  const room = open ? drawer : 0;
  return (
    <div
      ref={root}
      data-import-page={surface}
      style={{ "--import-drawer": `${room}px` } as CSSProperties}
      onKeyDown={(event) => {
        // A dialog of the page owns its keys: a key from inside one (a portal's key still bubbles
        // here through React) or pressed while one is open never submits or undoes the page.
        if (dialogOpen(event.target)) return;
        onKeyDown?.(event);
        if (event.defaultPrevented) return;
        if (onSubmit && isSubmitKey(event.nativeEvent)) {
          event.preventDefault();
          setSubmits((current) => ({ count: current.count + 1, another: false }));
        } else if (onSubmitAnother && isSaveAnotherKey(event.nativeEvent)) {
          event.preventDefault();
          setSubmits((current) => ({ count: current.count + 1, another: true }));
        }
      }}
      className="@container/import relative -mx-(--top-pl) -mb-12 -mt-5 flex h-[calc(100%+4.25rem)] min-h-0 flex-col"
    >
      {/* The sheet sits over the page and ends at the footer, however tall the footer grows. */}
      <div ref={sheetSlot} className="relative flex min-h-0 flex-1 flex-col">
        <ScrollArea
          className="min-h-0 flex-1"
          viewportClassName="[&>div]:block!"
          {...(viewportRef ? { viewportRef } : {})}
        >
          <div className="px-(--top-pl) pt-6" style={{ paddingBottom: `calc(2rem + ${room}px)` }}>
            {children}
          </div>
        </ScrollArea>
        {room > 0 ? (
          // The text under an open drawer fades into the page's colour over 14 px instead of being
          // cut through a line (the drawer's top edge).
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 h-3.5 bg-linear-to-t from-background to-transparent"
            style={{ bottom: room }}
          />
        ) : null}
        {sheet}
      </div>
      {footer}
    </div>
  );
}

/**
 * Text column and margin: side by side when the panel holds both (600 + 48 + a margin of 300 that
 * grows to 400 where there is room, so a detail field is 220 px or more beside its label; frame
 * 9a), the margin under the text otherwise. The text column keeps its 600 whenever they sit side by
 * side.
 */
export function PageGrid({ main, margin }: { main: ReactNode; margin?: ReactNode }) {
  return (
    <div className="grid min-w-0 gap-10 @min-[62.5rem]/import:grid-cols-[37.5rem_minmax(18.75rem,25rem)] @min-[62.5rem]/import:gap-12">
      <div className="min-w-0 max-w-[37.5rem]">{main}</div>
      {margin ? <aside className="min-w-0 max-w-[37.5rem]">{margin}</aside> : null}
    </div>
  );
}

/** The place line above the `h1`: a glyph and a quiet sentence (the file, the destination). */
export function PlaceLine({ icon, children }: { icon?: ReactNode; children: ReactNode }) {
  return (
    // The icon stays on the first line when a long name wraps (it never sits alone on a line).
    <p className="m-0 flex min-w-0 items-start gap-2 text-sm text-secondary-foreground [&_svg]:size-3.5 [&_svg]:shrink-0">
      {icon ? <span className="mt-[3px] inline-flex shrink-0">{icon}</span> : null}
      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">{children}</span>
    </p>
  );
}

/** The page's serif title. */
export function PageTitle({ children, id }: { children: ReactNode; id?: string }) {
  return (
    <h1
      id={id}
      className="m-0 font-reading text-2xl font-semibold leading-snug text-foreground [overflow-wrap:anywhere] [text-wrap:balance]"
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
 * The footer's primary. Enabled, the accent button with its on-solid keycap; disabled, the kit's
 * disabled look (T236 round 2), never a faded accent that reads as a weak live button.
 */
export function FooterPrimary({
  children,
  shortcut = "⌘↵",
  disabled = false,
  onClick,
  autoFocus
}: {
  children: ReactNode;
  shortcut?: string | null;
  disabled?: boolean;
  onClick: () => void;
  autoFocus?: boolean;
}) {
  // The kit's one disabled look (dashed strong edge, soft well, secondary ink, the muted keycap), as
  // every other button that cannot be used: an outline would read as the enabled secondary beside it.
  if (disabled)
    return (
      <Button variant="primary" disabled>
        {children}
        {shortcut ? <Kbd>{shortcut}</Kbd> : null}
      </Button>
    );
  return (
    <Button variant="primary" onClick={onClick} {...(autoFocus ? { autoFocus } : {})}>
      {children}
      {shortcut ? <Kbd tone="on-solid">{shortcut}</Kbd> : null}
    </Button>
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
  actions,
  column
}: {
  status?: ReactNode;
  statusTone?: "neutral" | "warning";
  note?: ReactNode;
  actions: ReactNode;
  /**
   * The page's content column (its max-width class), when the footer's words and buttons keep to it
   * (T243: the new book's catalogue step, whose buttons sat at the panel's far edge, away from the
   * column they act on). The ground still spans the panel.
   */
  column?: string;
}) {
  return (
    <footer className="shrink-0 border-t border-border bg-background">
      {status ? (
        <p
          role="status"
          className={cn(
            "m-0 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-border px-(--top-pl) py-2 text-sm [&_svg]:size-4 [&_svg]:shrink-0",
            statusTone === "warning"
              ? "bg-warning-soft text-foreground [&_svg]:text-warning"
              : "text-secondary-foreground"
          )}
        >
          {status}
        </p>
      ) : null}
      <div className="px-(--top-pl)">
        <div
          className={cn(
            "flex min-h-14 flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2.5",
            column
          )}
        >
          <div className="min-w-0 flex-1 text-sm text-secondary-foreground [text-wrap:pretty] [&_strong]:font-semibold [&_strong]:text-foreground">
            {note}
          </div>
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">{actions}</div>
        </div>
      </div>
    </footer>
  );
}

/**
 * A sheet over the right gutter (1440: raised, with its edge and shadow; the text column keeps its
 * x) or a drawer from the bottom edge in a narrow panel. Non-modal: the page stays usable, Esc and
 * the close button shut it. Opened by a person (`takeFocus`), it moves the focus to its heading;
 * closed, it gives the focus back to what had it.
 */
export function SideSheet({
  t,
  title,
  detail,
  onClose,
  children,
  labelledBy,
  takeFocus = false,
  footnote
}: {
  t: Translator;
  title: ReactNode;
  detail?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  labelledBy: string;
  takeFocus?: boolean;
  /** A quiet line under the body ("Os mesmos campos que a página da fonte mostra depois."). */
  footnote?: ReactNode;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (takeFocus) heading.current?.focus();
    const sheet = heading.current?.closest("section");
    return () => {
      const active = document.activeElement;
      const lost = !active || active === document.body || Boolean(sheet?.contains(active));
      if (lost && opener?.isConnected) opener.focus();
    };
    // Where the sheet opens and closes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <section
      role="region"
      aria-labelledby={labelledBy}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          onClose();
        }
      }}
      className={cn(
        "absolute inset-x-0 bottom-0 z-20 flex max-h-[55%] flex-col border-t border-border-strong bg-surface shadow-[var(--shadow-pop)]",
        "@min-[57rem]/import:inset-x-auto @min-[57rem]/import:right-0 @min-[57rem]/import:top-0",
        "@min-[57rem]/import:bottom-0 @min-[57rem]/import:max-h-none @min-[57rem]/import:w-[23rem] @min-[66rem]/import:w-[26rem] @min-[57rem]/import:border-l @min-[57rem]/import:border-t-0"
      )}
    >
      <header className="flex shrink-0 items-center gap-2 border-b border-border px-5 py-3">
        <h2
          ref={heading}
          id={labelledBy}
          tabIndex={-1}
          className="m-0 shrink-0 text-sm font-semibold text-foreground outline-none"
        >
          {title}
        </h2>
        {detail ? (
          <span className="flex min-w-0 flex-1 items-center gap-1.5 truncate text-sm text-secondary-foreground [&>svg]:size-3.5 [&>svg]:shrink-0">
            <span aria-hidden="true">·</span>
            {detail}
          </span>
        ) : (
          <span className="flex-1" />
        )}
        <button
          type="button"
          aria-label={t("ui.close")}
          onClick={onClose}
          className={cn(
            "inline-flex size-7 shrink-0 items-center justify-center rounded-md text-secondary-foreground",
            "hover:bg-surface-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent [&>svg]:size-4"
          )}
        >
          <X aria-hidden="true" />
        </button>
      </header>
      <div className="min-h-0 flex-1 overflow-auto px-5 py-4">
        {children}
        {footnote ? (
          <p className="m-0 mt-4 text-sm leading-6 text-secondary-foreground">{footnote}</p>
        ) : null}
      </div>
    </section>
  );
}

/**
 * A part of the import that could not open (the structure, the edit form), in the page's anatomy:
 * place line, serif title, the reason in the same bordered box as a read error, and a footer with
 * "Fechar Esc" and "Tentar de novo".
 */
export function ImportErrorPage({
  t,
  surface,
  place,
  title,
  reason,
  onRetry,
  onClose
}: {
  t: Translator;
  surface: string;
  /** Where the page sits ("Editar fonte", "Revisar estrutura"). */
  place: string;
  title: string;
  reason: string;
  onRetry: () => void;
  onClose?: () => void;
}) {
  // The footer prints "Esc", so Esc closes, unless a dialog or menu above took it first.
  useEffect(() => {
    if (!onClose) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <ImportPageFrame
      surface={surface}
      footer={
        <ImportFooter
          note={t("import.flow.nothingChanged")}
          actions={
            <>
              {onClose ? (
                <Button variant="ghost" onClick={onClose}>
                  {t("shell.actions.close")}
                  <Kbd>Esc</Kbd>
                </Button>
              ) : null}
              <FooterPrimary shortcut={null} onClick={onRetry} autoFocus>
                {t("shell.actions.retry")}
              </FooterPrimary>
            </>
          }
        />
      }
    >
      <div className="grid max-w-[37.5rem] gap-3">
        <PlaceLine>
          <span>{place}</span>
        </PlaceLine>
        <PageTitle>{title}</PageTitle>
        <p
          role="alert"
          className={cn(
            "m-0 mt-3 flex items-start gap-2.5 rounded-lg border border-border border-l-2 border-l-danger",
            "bg-surface px-4 py-3 text-sm text-foreground [text-wrap:pretty] [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-danger"
          )}
        >
          <AlertTriangle aria-hidden="true" />
          <span>{reason}</span>
        </p>
      </div>
    </ImportPageFrame>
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

/**
 * The composer while the import's first read is out (W3T L30: within the 600 text column): the
 * place line, the title, the meta line's chips, the toolbar and the text's first lines.
 */
export function ComposerSkeleton() {
  return (
    <div className="grid max-w-[37.5rem] gap-3" aria-hidden="true">
      <Skeleton className="h-4 w-2/5" />
      <Skeleton className="h-8 w-3/5" />
      <div className="flex gap-3">
        <Skeleton className="h-8 w-32 rounded-full" />
        <Skeleton className="h-8 w-24" />
        <Skeleton className="h-8 w-28" />
      </div>
      <Skeleton className="mt-2 h-7 w-full" />
      {["w-full", "w-11/12", "w-4/5", "w-2/3"].map((width) => (
        <Skeleton key={width} className={cn("h-4", width)} />
      ))}
    </div>
  );
}

/** The skeleton of the page an import address opens: the start page, the composer or the edit form. */
export function ImportSkeleton({ variant }: { variant: "start" | "compose" | "edit" }) {
  return variant === "edit" ? (
    <EditFormSkeleton />
  ) : variant === "compose" ? (
    <ComposerSkeleton />
  ) : (
    <ImportPageSkeleton />
  );
}

/** The structure editor while its structure is read: the place line, the title, the tools, rows. */
export function StructureSkeleton() {
  return (
    <div className="grid max-w-[37.5rem] gap-3" aria-hidden="true">
      <Skeleton className="h-4 w-3/5" />
      <div className="flex items-baseline gap-3">
        <Skeleton className="h-8 w-40" />
        <Skeleton className="h-5 w-36 rounded-full" />
      </div>
      <div className="mt-2 flex gap-2">
        <Skeleton className="h-8 w-44" />
        <Skeleton className="h-8 w-16" />
        <Skeleton className="h-8 w-16" />
      </div>
      <div className="mt-2 grid gap-0 border-t border-border">
        {["w-2/5", "w-1/3", "w-1/2", "w-2/5", "w-3/5", "w-1/2", "w-1/3", "w-2/5"].map(
          (width, index) => (
            <div key={index} className="flex h-9 items-center gap-3 border-b border-border">
              <Skeleton className="h-3 w-6" />
              <Skeleton className={cn("h-4", width)} />
              <span className="flex-1" />
              <Skeleton className="h-3 w-12" />
            </div>
          )
        )}
      </div>
    </div>
  );
}

/** "Editar fonte" while the source is read: the title, the chip line, the editor and the margin. */
export function EditFormSkeleton() {
  return (
    <div
      className="grid min-w-0 gap-10 @min-[62.5rem]/import:grid-cols-[37.5rem_minmax(18.75rem,25rem)] @min-[62.5rem]/import:gap-12"
      aria-hidden="true"
    >
      <div className="grid max-w-[37.5rem] content-start gap-4">
        <Skeleton className="h-3 w-16" />
        <Skeleton className="h-8 w-3/5" />
        <div className="flex gap-3">
          <Skeleton className="h-8 w-32 rounded-full" />
          <Skeleton className="h-8 w-24" />
        </div>
        <Skeleton className="mt-2 h-80 rounded-lg" />
      </div>
      <div className="grid content-start gap-2.5">
        <Skeleton className="h-3 w-20" />
        {[0.7, 0.9, 0.5, 0.8, 0.6, 0.75].map((width, index) => (
          <div key={index} className="grid grid-cols-[6rem_minmax(0,1fr)] items-center gap-3">
            <Skeleton className="h-3" style={{ width: `${width * 100}%` }} />
            <Skeleton className="h-9" />
          </div>
        ))}
      </div>
    </div>
  );
}
