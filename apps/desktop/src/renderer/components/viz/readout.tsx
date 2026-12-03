import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "../../lib/cn";
import { useHasVizLiveRegion, VizAnnouncer, type VizAnnouncement } from "./announcer";

/**
 * The readout (F6 T200, D17; design §4.3 and §4.6): the inspector block of a chart, one per view.
 * Hover and focus write it (never a floating card over the chart); a click selects and syncs its list
 * twin. It shows the selection's title, its path, its sentences and numbers, and the same numbers as
 * the chart in a list: the chart's twin, so nothing on the drawing is only on the drawing (A4). Its
 * live region speaks on focus and selection only, never on pointer moves (A11): the chart passes the
 * sentence when one of those changes and nothing otherwise.
 */
export interface ReadoutFact {
  id: string;
  label: string;
  /** The number as printed, in the locale's digits. */
  value: string;
  /** A small line under the value ("(21 %)"). */
  note?: string;
}

export interface ReadoutProps {
  /** The region's accessible name ("Leitura do gráfico"). */
  label: string;
  /** A small line over the title ("área", "nota selecionada"). */
  kicker?: string;
  /** The selection's full title: wrapped, never cut. */
  title?: string;
  /** Where it sits, root first; joined with " › ". */
  path?: readonly string[];
  /** Sentences, each one text run ("apoia esta nota · confiança alta (88%)"). */
  lines?: readonly string[];
  facts?: readonly ReadoutFact[];
  actions?: ReactNode;
  /**
   * What the live region says now (focus and selection only): a sentence, or `{id, text}` so the
   * same sentence for a new event is spoken again. Inside a `ChartFrame` the readout mounts no
   * region of its own (`VizLiveRegionContext`): pass the sentence to the frame, whose region is
   * mounted in every state. Outside a frame the readout's region speaks it.
   */
  announcement?: VizAnnouncement | string | null;
  /** Sections: the list twin, bars, a meter. */
  children?: ReactNode;
  /** The figures' labels on one line each, so the values share one baseline (default: they wrap). */
  nowrapLabels?: boolean;
  className?: string;
}

export function Readout({
  label,
  kicker,
  title,
  path,
  lines,
  facts,
  actions,
  announcement,
  children,
  nowrapLabels = false,
  className
}: ReadoutProps) {
  const framed = useHasVizLiveRegion();
  return (
    <section
      aria-label={label}
      data-viz-readout=""
      className={cn("grid min-w-0 content-start gap-4", className)}
    >
      {kicker || title || (path && path.length > 0) ? (
        <header className="grid min-w-0 gap-1">
          {kicker ? <p className="m-0 text-xs text-muted-foreground">{kicker}</p> : null}
          {title ? (
            <h2 className="m-0 font-reading text-lg font-semibold text-foreground [overflow-wrap:break-word]">
              {title}
            </h2>
          ) : null}
          {path && path.length > 0 ? (
            <p className="m-0 text-xs text-secondary-foreground">{path.join(" › ")}</p>
          ) : null}
        </header>
      ) : null}
      {lines && lines.length > 0 ? (
        <div className="grid min-w-0 gap-1 text-sm text-secondary-foreground">
          {lines.map((line, index) => (
            <p key={index} className="m-0">
              {line}
            </p>
          ))}
        </div>
      ) : null}
      {facts && facts.length > 0 ? (
        <dl className="m-0 grid grid-cols-[repeat(auto-fill,minmax(7rem,1fr))] gap-3">
          {facts.map((fact) => (
            // Packed at the top: a fact with a note never pushes its neighbours' values down.
            <div key={fact.id} className="grid min-w-0 content-start gap-0.5">
              <dt
                className={cn("text-xs text-muted-foreground", nowrapLabels && "whitespace-nowrap")}
              >
                {fact.label}
              </dt>
              <dd className="m-0 text-xl font-semibold tabular-nums text-foreground">
                {fact.value}
              </dd>
              {fact.note ? (
                <dd className="m-0 text-xs tabular-nums text-secondary-foreground">{fact.note}</dd>
              ) : null}
            </div>
          ))}
        </dl>
      ) : null}
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      {children}
      {announcement === undefined || framed ? null : <VizAnnouncer announcement={announcement} />}
    </section>
  );
}

/** A section of the readout: its heading and count are one run ("Sugestões no desenho · 5"). */
export function ReadoutSection({
  title,
  count,
  children,
  className
}: {
  title: string;
  /** Printed after the title as " · N", already formatted. */
  count?: string;
  children?: ReactNode;
  /** More classes for the section (a host that gives it a bounded height). */
  className?: string;
}) {
  return (
    <section className={cn("grid min-w-0 gap-2", className)}>
      <h3 className="m-0 text-xs font-semibold text-secondary-foreground">
        {count === undefined ? title : `${title} · ${count}`}
      </h3>
      {children}
    </section>
  );
}

export interface ReadoutRow {
  id: string;
  /** The full title: wraps, never cut (design §5.1 readout). */
  title: string;
  /** A glyph or swatch before the title (decorative; the row's words carry the meaning). */
  lead?: ReactNode;
  /** A short word at the right ("alta", "sugerida · baixa", "+9"). */
  trailing?: string;
  meta?: string;
  /**
   * A longer line under the meta (a connection's written explanation): folded to two lines, whole
   * in its tooltip and to assistive technology.
   */
  detail?: string;
}

/** The chart's list twin: the same items, the same numbers. Selecting a row selects the mark. */
export function ReadoutList({
  label,
  rows,
  selectedId,
  onSelect,
  chevron = false
}: {
  label: string;
  rows: readonly ReadoutRow[];
  selectedId?: string | null;
  onSelect?: (id: string) => void;
  /** Rows that act (open or select something elsewhere) end in a chevron, so they read as buttons. */
  chevron?: boolean;
}) {
  return (
    <ul aria-label={label} className="m-0 grid min-w-0 list-none gap-0.5 p-0">
      {rows.map((row) => {
        const selected = row.id === selectedId;
        const body = (
          <>
            {row.lead ? (
              <span aria-hidden="true" className="mt-0.5 flex shrink-0">
                {row.lead}
              </span>
            ) : null}
            <span className="grid min-w-0 flex-1 gap-0.5">
              <span className="text-sm text-foreground [overflow-wrap:break-word]">
                {row.title}
              </span>
              {row.meta ? <span className="text-xs text-muted-foreground">{row.meta}</span> : null}
              {row.detail ? (
                <span
                  title={row.detail}
                  data-readout-detail=""
                  className="line-clamp-2 text-xs leading-snug text-secondary-foreground [overflow-wrap:break-word]"
                >
                  {row.detail}
                </span>
              ) : null}
            </span>
            {row.trailing ? (
              // 16 px from the title (8 px of row gap and 8 here), so a word never runs into it.
              <span className="ml-2 shrink-0 text-xs tabular-nums text-secondary-foreground">
                {row.trailing}
              </span>
            ) : null}
            {chevron && onSelect ? (
              <ChevronRight
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0 text-muted-foreground group-hover:text-foreground"
              />
            ) : null}
          </>
        );
        const rowClass = cn(
          "flex w-full min-w-0 items-start gap-2 rounded-md px-2 py-1 text-left",
          selected && "bg-surface-selected [box-shadow:inset_3px_0_0_var(--accent)]"
        );
        return (
          <li key={row.id} className="min-w-0">
            {onSelect ? (
              <button
                type="button"
                aria-pressed={selected}
                className={cn(
                  rowClass,
                  "hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-accent",
                  chevron && "group cursor-pointer [&:hover_.text-sm]:underline"
                )}
                onClick={() => onSelect(row.id)}
              >
                {body}
              </button>
            ) : (
              <div className={rowClass} aria-current={selected ? "true" : undefined}>
                {body}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export interface ReadoutBar {
  id: string;
  label: string;
  value: number;
  /** The number as printed ("+60"). */
  text: string;
}

/**
 * Bars on one scale, each with its printed number (design §5.2 "Notas novas por área": `--viz-seq-4`
 * bars). The bar is drawn; the number is the value.
 */
export function ReadoutBars({
  label,
  bars,
  max,
  token = "--viz-seq-4",
  width = 116
}: {
  label: string;
  bars: readonly ReadoutBar[];
  /** The scale's top; default the largest value. */
  max?: number;
  token?: string;
  /** The longest bar, in CSS pixels. */
  width?: number;
}) {
  const top = max ?? Math.max(0, ...bars.map((bar) => bar.value));
  return (
    <ul aria-label={label} className="m-0 grid min-w-0 list-none gap-1 p-0">
      {bars.map((bar) => {
        const length = top > 0 ? Math.round((Math.max(0, bar.value) / top) * width * 10) / 10 : 0;
        return (
          <li
            key={bar.id}
            className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-3 text-sm"
          >
            <span className="min-w-0 text-foreground [overflow-wrap:break-word]">{bar.label}</span>
            <span className="flex items-center gap-2">
              <svg
                aria-hidden="true"
                width={width}
                height={8}
                className="block"
                data-contrast-drawing=""
              >
                <rect
                  x={0}
                  y={1}
                  width={length}
                  height={6}
                  rx={1}
                  style={{ fill: `var(${token})` }}
                  {...(length > 0 ? { "data-contrast-mark": "readout-bar" } : {})}
                />
              </svg>
              <span className="min-w-8 text-right text-xs tabular-nums text-secondary-foreground">
                {bar.text}
              </span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}
