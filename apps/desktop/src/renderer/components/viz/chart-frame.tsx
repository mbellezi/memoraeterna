import { useId, type ReactNode } from "react";
import type { Translator } from "@app/i18n";

import { cn } from "../../lib/cn";
import { Button } from "../ui/button";
import { EmptyState } from "../ui/empty-state";
import { ErrorState } from "../ui/error-state";
import { LoadingState, Skeleton } from "../ui/skeleton";
import { VizAnnouncer, VizLiveRegionContext, type VizAnnouncement } from "./announcer";

/**
 * The chart frame (F6 T200, D17; design §1, §4.2 and §4.5): every chart is a figure on the sheet.
 * A tracked-caps kicker, a serif headline that states the finding (two lines at most), an optional
 * standfirst, the chart, one "Como ler" line, and the switch to its list or table twin ("Ver como
 * lista"), with a truncation note when the drawing holds fewer items than the data. It owns the
 * chart's four states: loading (bars in the chart's own shape, in a busy status region), empty (why,
 * and what to do), error (the sentence and "Tentar de novo") and success; and the zoomed-out band
 * ("Você está vendo …. Esc volta para …"). The frame reports its state as `data-viz-state`; the
 * surface around it (a panel, a destination) reports `data-state` for the screens tool.
 */
export type ChartState =
  | { status: "loading" }
  | { status: "empty"; headline: string; body?: string; action?: ReactNode }
  | { status: "error"; message: string; kept?: string; details?: string; onRetry: () => void }
  | { status: "ready" };

export type ChartView = "chart" | "table";

export interface ChartZoomOut {
  /** "Você está vendo Memória e aprendizagem. Esc volta para a árvore inteira." */
  text: string;
  /** The button's words ("Ver a árvore inteira"). */
  action: string;
  onAction: () => void;
}

export interface ChartFrameProps {
  t: Translator;
  /** The figure's accessible name. */
  label: string;
  /**
   * Drawn in capitals (uppercased in code, in the interface language). Empty while loading; kept in
   * empty and error, so the person knows which chart is empty or failed (T200 review C2-12).
   */
  kicker: string;
  /**
   * The finding, from the chart's own numbers (`headline.ts`). Empty while loading; in empty and
   * error, what the chart is about (the note's title), since there is no finding.
   */
  headline: string;
  standfirst?: string;
  /** A quiet action ending the standfirst's sentence on the same line (the Grafo's "Mostrar só as sugestões"). */
  standfirstAction?: ReactNode;
  /** A line under the standfirst, in success only (the dial's selection when its inspector is below). */
  subhead?: ReactNode;
  state: ChartState;
  /** The drawing, shown in success with `view` "chart". */
  chart: ReactNode;
  /** The twin with the same numbers, shown with `view` "table". */
  table: ReactNode;
  /** Whether the twin is a list or a table (the switch's words). */
  twin: "list" | "table";
  view: ChartView;
  onViewChange: (view: ChartView) => void;
  /** The "Como ler" line (`<HowToRead>`), under the drawing. */
  howToRead?: ReactNode;
  /** "As 40 conexões mais fortes de 63. …": the drawing holds fewer than the data. */
  truncation?: string;
  zoomOut?: ChartZoomOut;
  /**
   * A control at the right of the kicker's line (the Árvore's "← Voltar a … · Esc" when the whole
   * tree shows, so it takes no row of its own). Ready state only.
   */
  kickerAside?: ReactNode;
  /**
   * Whether the footer carries the switch to the twin ("Ver como tabela"); false when the page has
   * its own control for it (the Map's header toggle). True by default.
   */
  switchLink?: boolean;
  /** Bars in the chart's own shape for the loading state (rings and two label columns; tree rows). */
  skeleton?: ReactNode;
  /** A short line before the switch ("11 conexões, 3 delas sugeridas"). */
  footer?: string;
  /**
   * What the chart's live region says now (focus and selection only; `{id, text}` speaks a repeated
   * sentence again). The region is mounted in every state, so the first selection is spoken.
   */
  announcement?: VizAnnouncement | string | null;
  /**
   * The height the caller reserves for the frame, in CSS px, kept in all four states, so the frame
   * does not jump when a load ends in empty or error (T200 review round 4, item 3). It is the
   * frame's minimum height, not the body's alone: a ready frame has a standfirst and a footer that
   * empty and error have not, so one body minimum would still leave them about 110 px apart. The
   * body takes what the header and footer leave (the grid's 1fr row): empty and error sit at its
   * top left, a ready chart may centre itself in it (`flex-1`). None by default.
   */
  reservedHeight?: number;
  /**
   * The chart's bare shape (the dial's band discs and rings, no data), drawn faintly behind the
   * empty and error states, `aria-hidden` (T200 review round 5, C1): with a reserved height the
   * state's block then sits centred over the drawing it stands for, on a plate of the sheet, instead
   * of at the top of an empty card. Without it the block sits at the body's left, as before.
   */
  backdrop?: ReactNode;
  /** The widest the empty or error block stands over the backdrop (CSS length; default 32rem). */
  stateMaxWidth?: string;
  className?: string;
}

function HeaderSkeleton() {
  return (
    <div className="grid gap-2" aria-hidden="true">
      <Skeleton className="w-40" />
      <Skeleton className="h-5 w-3/4" />
    </div>
  );
}

export function ChartFrame({
  t,
  label,
  kicker,
  headline,
  standfirst,
  standfirstAction,
  subhead,
  state,
  chart,
  table,
  twin,
  view,
  onViewChange,
  howToRead,
  truncation,
  zoomOut,
  kickerAside,
  switchLink = true,
  skeleton,
  footer,
  announcement,
  reservedHeight,
  backdrop,
  stateMaxWidth = "32rem",
  className
}: ChartFrameProps) {
  const bodyId = useId();
  const ready = state.status === "ready";
  const stateBlock =
    state.status === "empty" ? (
      <EmptyState
        headline={state.headline}
        action={state.action}
        {...(backdrop ? { className: "bg-surface" } : {})}
      >
        {state.body}
      </EmptyState>
    ) : state.status === "error" ? (
      <ErrorState
        t={t}
        message={state.message}
        kept={state.kept}
        onRetry={state.onRetry}
        retryLabel={t("shell.actions.retry")}
        {...(backdrop ? { className: "rounded-lg border border-border bg-surface p-4" } : {})}
        {...(state.details === undefined ? {} : { details: state.details })}
      />
    ) : null;
  const showsTable = ready && view === "table";
  const switchText = showsTable
    ? t("viz.chart.showChart")
    : twin === "list"
      ? t("viz.chart.showList")
      : t("viz.chart.showTable");
  return (
    <figure
      aria-label={label}
      data-viz-state={state.status}
      className={cn("m-0 grid min-w-0 grid-rows-[auto_auto_minmax(0,1fr)_auto] gap-4", className)}
      {...(reservedHeight === undefined ? {} : { style: { minHeight: reservedHeight } })}
    >
      {/* The frame's live region is the chart's only one: a Readout inside mounts none (B5). */}
      <VizLiveRegionContext.Provider value={true}>
        <header className="grid min-w-0 gap-2">
          {kicker && kickerAside && ready ? (
            <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <p className="m-0 text-xs font-semibold tracking-[0.06em] text-muted-foreground">
                {kicker.toLocaleUpperCase(t.locale)}
              </p>
              {kickerAside}
            </div>
          ) : kicker ? (
            <p className="m-0 text-xs font-semibold tracking-[0.06em] text-muted-foreground">
              {kicker.toLocaleUpperCase(t.locale)}
            </p>
          ) : null}
          {headline ? (
            <h2 className="m-0 font-reading text-xl font-semibold text-foreground [text-wrap:balance]">
              {headline}
            </h2>
          ) : null}
          {standfirst ? (
            <p className="m-0 text-base text-secondary-foreground [text-wrap:pretty]">
              {standfirst}
              {standfirstAction && ready ? <> {standfirstAction}</> : null}
            </p>
          ) : null}
          {subhead && ready ? subhead : null}
        </header>
        {zoomOut && ready ? (
          <div className="flex min-w-0 flex-wrap items-center gap-3 rounded-md bg-soft px-3 py-2 text-sm text-secondary-foreground">
            {/* A sentence keeps 26 rem before it shares its line: in a narrow frame the button goes
                under it, so the sentence takes two lines rather than three (T213 round 5). */}
            <span className="min-w-0 flex-1 basis-[26rem] [text-wrap:pretty]">{zoomOut.text}</span>
            <Button variant="secondary" size="sm" onClick={zoomOut.onAction}>
              {zoomOut.action}
            </Button>
          </div>
        ) : (
          <div aria-hidden="true" />
        )}
        <div id={bodyId} className="flex min-h-0 min-w-0 flex-col" data-viz-frame-body="">
          {state.status === "loading" ? (
            <LoadingState t={t}>
              {kicker || headline ? null : <HeaderSkeleton />}
              {skeleton ?? <Skeleton className="h-48 w-full" />}
            </LoadingState>
          ) : stateBlock && backdrop ? (
            // Centred over the bare drawing it stands for (round 5, C1).
            <div className="relative grid min-h-0 flex-1 place-items-center" data-viz-state-body="">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 grid place-items-center overflow-hidden"
                data-viz-backdrop=""
              >
                {backdrop}
              </div>
              <div className="relative w-full" style={{ maxWidth: stateMaxWidth }}>
                {stateBlock}
              </div>
            </div>
          ) : stateBlock ? (
            stateBlock
          ) : showsTable ? (
            table
          ) : (
            chart
          )}
        </div>
        {ready ? (
          <footer className="grid min-w-0 gap-2">
            {howToRead && !showsTable ? howToRead : null}
            {truncation ? (
              <p className="m-0 text-xs text-secondary-foreground">{truncation}</p>
            ) : null}
            {switchLink ? (
              <p className="m-0 flex min-w-0 flex-wrap items-center gap-x-1 text-xs text-muted-foreground">
                {footer ? <span>{`${footer} ·`}</span> : null}
                <Button
                  variant="link"
                  size="sm"
                  aria-controls={bodyId}
                  onClick={() => onViewChange(showsTable ? "chart" : "table")}
                >
                  {switchText}
                </Button>
              </p>
            ) : footer ? (
              <p className="m-0 text-xs text-muted-foreground">{footer}</p>
            ) : null}
          </footer>
        ) : (
          <div aria-hidden="true" />
        )}
      </VizLiveRegionContext.Provider>
      <VizAnnouncer announcement={announcement} />
    </figure>
  );
}
