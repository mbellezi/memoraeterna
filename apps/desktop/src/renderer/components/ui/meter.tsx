import { useId, type ReactNode } from "react";
import { cn } from "../../lib/cn";
import { RunningRing, SolidCheck, SolidTriangle } from "./solid-glyphs";

export interface MeterProps {
  /** What is measured ("Tópicos diretos", "Importando"): names the meter for everyone. */
  label: string;
  /** The label is already on the page (a row heading): it stays the accessible name, unseen. */
  hideLabel?: boolean;
  /** The measure now. Out of range it is drawn clamped; the words say the true figure. */
  value: number;
  /** The scale's start (default 0) and end (default 100). For a measure with a limit, end past the limit. */
  min?: number;
  max?: number;
  /**
   * A limit on the scale: draws the tick (`--text-primary`) and makes this a `meter` (a measure
   * against a limit) rather than a `progressbar`. The part of the value past it is solid `--warning`,
   * with the warning triangle, so "over" is a shape and a word, never a colour alone.
   */
  limit?: number;
  /**
   * A healthy band on the scale (a measure with a least and a most, "2-12 tópicos"): the track is
   * drawn darker between them and the band's start gets a tick too, so a value below it reads as
   * short and one past the limit as over. `labels`, when given, are the band's two ends in the
   * person's language ("2", "12"), set under the track at their places (the value words say it all
   * for assistive technology, so they are hidden from it).
   */
  band?: { min: number; max: number; labels?: readonly [string, string] };
  /**
   * The value in text, always ("7 · limite 6", "42 %", "3 de 12"). The caller writes it in the
   * person's language; it is also the accessible value text. A bar never stands alone.
   */
  valueText: string;
  /**
   * The state as a word ("Acima do limite", "Concluído", "Em andamento"), after the value. Say it
   * whenever the meter is over its limit or done: the glyph beside it only repeats the word.
   */
  stateWord?: string;
  /** Progress that reached its end: the check glyph in front of the word (never the colour alone). */
  done?: boolean;
  /** Progress with no known share (counting): the running ring and the words, an empty track, no `aria-valuenow`. */
  indeterminate?: boolean;
  /** Which role it has: `progress` (a `progressbar`, work moving to its end) or `measure` (a `meter`). Default by `limit`. */
  kind?: "progress" | "measure";
  id?: string;
  "aria-describedby"?: string;
  className?: string;
}

/** Where each part of the bar sits, as percentages of the track (0-100). A pure function for tests and charts. */
export interface MeterGeometry {
  /** The accent fill's width: the value, up to the limit. */
  fill: number;
  /** The solid `--warning` part's width, which starts at the limit; 0 when the value is within it. */
  over: number;
  /** The limit tick's position, or null without a limit. */
  tick: number | null;
  /** The value is past the limit. */
  isOver: boolean;
}

const share = (at: number, min: number, max: number): number =>
  max > min && Number.isFinite(at)
    ? Math.min(100, Math.max(0, ((at - min) / (max - min)) * 100))
    : 0;

export function meterGeometry({
  value,
  min = 0,
  max = 100,
  limit
}: Pick<MeterProps, "value" | "min" | "max" | "limit">): MeterGeometry {
  const now = share(value, min, max);
  if (limit === undefined || !Number.isFinite(limit))
    return { fill: now, over: 0, tick: null, isOver: false };
  const tick = share(limit, min, max);
  const isOver = Number.isFinite(value) && value > limit;
  return {
    fill: isOver ? tick : now,
    over: isOver ? Math.max(0, now - tick) : 0,
    tick,
    isOver
  };
}

/**
 * The one meter (D17), for progress and for a measure against a limit: a 6 px `--surface-soft` track,
 * a hairline of `--border-subtle` so an empty track still shows its length, a solid `--accent` fill (8.4:1 on the track in dark, 5.1:1 in light), an optional limit tick in
 * `--text-primary` that stands 3 px above and below the track, and the value always in words
 * on the label's line, with the state as a word. Role `progressbar` without a limit and `meter` with
 * one (or `kind`), except that an indeterminate meter is always a `progressbar` with no `aria-valuenow`;
 * a value that is not a number, or `max <= min`, omits `aria-valuenow` and draws an empty track; `aria-valuenow`, the range and `aria-valuetext` (the value words, then the state
 * word) are set for assistive technology. Past the limit the extra is solid `--warning` beside the
 * triangle and the word, so no state leans on colour. No opacity and no animation: the bar is
 * redrawn to the new value, and the only motion is the running ring of an indeterminate one (still
 * under reduced motion). Replaces the hand-rolled bars (T217); the caller owns every word.
 */
export function Meter({
  label,
  hideLabel = false,
  value,
  min = 0,
  max = 100,
  limit,
  band,
  valueText,
  stateWord,
  done = false,
  indeterminate = false,
  kind,
  id,
  className,
  "aria-describedby": describedBy
}: MeterProps) {
  const ownId = useId();
  const meterId = id ?? ownId;
  const labelId = `${meterId}-label`;
  // An unknown share is work in progress, whatever `limit` or `kind` say: always a progressbar.
  const role =
    !indeterminate && (kind ?? (limit === undefined ? "progress" : "measure")) === "measure"
      ? "meter"
      : "progressbar";
  // A value that is not a number, or a scale with no width, has no `aria-valuenow` and draws an empty track.
  const known =
    !indeterminate &&
    Number.isFinite(value) &&
    Number.isFinite(min) &&
    Number.isFinite(max) &&
    max > min;
  const geometry = indeterminate
    ? { fill: 0, over: 0, tick: null, isOver: false }
    : meterGeometry({ value, min, max, ...(limit === undefined ? {} : { limit }) });
  const spoken = stateWord ? `${valueText}, ${stateWord}` : valueText;
  let glyph: ReactNode = null;
  if (indeterminate) glyph = <RunningRing className="size-3.5" />;
  else if (geometry.isOver) glyph = <SolidTriangle className="size-3 text-warning" />;
  else if (done) glyph = <SolidCheck className="size-3 text-success" />;
  return (
    <div className={cn("grid min-w-0 gap-1.5", className)}>
      <div className="flex min-w-0 items-center justify-between gap-3">
        <span
          id={labelId}
          className={
            hideLabel ? "sr-only" : "min-w-0 text-xs font-medium text-secondary-foreground"
          }
        >
          {label}
        </span>
        <span className="flex min-w-0 shrink-0 items-center gap-1.5 text-xs text-foreground tabular-nums">
          {glyph}
          <span className="min-w-0 [text-wrap:pretty]">
            {valueText}
            {stateWord ? <span className="font-medium"> · {stateWord}</span> : null}
          </span>
        </span>
      </div>
      <div className="relative h-1.5 min-w-0">
        <div
          id={meterId}
          role={role}
          aria-labelledby={labelId}
          {...(Number.isFinite(min) ? { "aria-valuemin": min } : {})}
          {...(Number.isFinite(max) ? { "aria-valuemax": max } : {})}
          {...(known ? { "aria-valuenow": Math.min(max, Math.max(min, value)) } : {})}
          aria-valuetext={spoken}
          {...(describedBy ? { "aria-describedby": describedBy } : {})}
          data-over={geometry.isOver ? "true" : undefined}
          className="relative h-full overflow-hidden rounded-full bg-soft [box-shadow:inset_0_0_0_1px_var(--border-subtle)]"
        >
          {band && known ? (
            <span
              data-part="band"
              className="absolute inset-y-0 bg-border-strong"
              style={{
                left: `${share(band.min, min, max)}%`,
                width: `${Math.max(0, share(band.max, min, max) - share(band.min, min, max))}%`
              }}
            />
          ) : null}
          <span
            data-part="fill"
            className="absolute inset-y-0 left-0 bg-accent"
            style={{ width: `${geometry.fill}%` }}
          />
          {geometry.over > 0 && geometry.tick !== null ? (
            <span
              data-part="over"
              className="absolute inset-y-0 bg-warning"
              style={{ left: `${geometry.tick}%`, width: `${geometry.over}%` }}
            />
          ) : null}
        </div>
        {band && known && band.min > min ? (
          <span
            aria-hidden="true"
            data-part="band-start"
            className="absolute -top-0.75 h-3 w-0.5 rounded-full bg-foreground"
            style={{
              left: `clamp(0px, calc(${share(band.min, min, max)}% - 1px), calc(100% - 2px))`
            }}
          />
        ) : null}
        {geometry.tick !== null ? (
          <span
            aria-hidden="true"
            data-part="limit"
            className="absolute -top-0.75 h-3 w-0.5 rounded-full bg-foreground"
            style={{ left: `clamp(0px, calc(${geometry.tick}% - 1px), calc(100% - 2px))` }}
          />
        ) : null}
      </div>
      {band?.labels && known ? (
        <div aria-hidden="true" data-part="band-labels" className="relative h-4 min-w-0">
          {([band.min, band.max] as const).map((at, index) => (
            <span
              key={index}
              className="absolute top-0 -translate-x-1/2 text-xs leading-4 text-muted-foreground tabular-nums"
              style={{ left: `${share(at, min, max)}%` }}
            >
              {band.labels![index]}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}
