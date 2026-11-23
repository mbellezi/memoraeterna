import { useEffect, useRef, type ComponentPropsWithRef, type CSSProperties } from "react";
import { cn } from "../../lib/cn";
import { interfaceLanguage } from "../../lib/document-language";

export type SliderProps = Omit<
  ComponentPropsWithRef<"input">,
  "type" | "value" | "defaultValue" | "onChange" | "min" | "max" | "step" | "size" | "className"
> & {
  value: number;
  /** The value moved (on every step of a drag or a key): for the live readout. */
  onValueChange: (value: number) => void;
  /**
   * The value was let go (pointer up, key up, leaving the control) and differs from the last one
   * committed: for a save. It is not called when nothing changed.
   */
  onValueCommit?: (value: number) => void;
  min: number;
  max: number;
  step?: number;
  /** The value in words, shown beside the bar and spoken as its value text ("0,35", "45 s"). Default: the number in the interface language's format (`<html lang>`). */
  format?: (value: number) => string;
  /** Classes for the whole control (its width: the bar fills what the readout leaves). */
  className?: string;
};

/** The number in the interface language ("0,35" in pt-BR), never the operating system's. */
const defaultFormat = (value: number): string =>
  new Intl.NumberFormat(interfaceLanguage()).format(value);

/** The share of the range, 0-100, drawn as the accent fill. */
export const sliderFill = (value: number, min: number, max: number): number =>
  max > min ? Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100)) : 0;

/**
 * The slider (D17), for a number the person tunes by eye (a threshold, a temperature): a native
 * `<input type="range">`, so the arrow keys, Home, End, Page Up and Down, the pointer and assistive
 * technology work as the platform's own, drawn on the tokens: a 6 px `--surface-soft` track with a
 * solid `--accent` fill up to the thumb, a 16 px thumb ringed with the raised surface, and the value
 * always in text beside it (an `<output>`, also the spoken value text), never the position alone.
 * Focus is the app's 2 px accent ring around the bar (`focus-ring`, drawn on the input, so a scan reads it) with the
 * thumb ringed too. Disabled has no opacity: the fill and the thumb
 * turn to the neutral `--border-strong`, the not-allowed cursor shows and the words step down to
 * secondary ink; say why in a description the caller links. Name it with a `Field`'s label or
 * `aria-label`; `ref`, `id`, `name` and `aria-*` reach the input.
 */
export function Slider({
  value,
  onValueChange,
  onValueCommit,
  min,
  max,
  step = 1,
  format = defaultFormat,
  disabled,
  className,
  onPointerUp,
  onKeyUp,
  onBlur,
  id,
  ...props
}: SliderProps) {
  // The last value the person let go of, and the last one they moved to: a value that arrives from
  // outside (a reset, a load) is neither, so it becomes the committed one at once, and focusing then
  // leaving the slider saves nothing the person never moved.
  const committed = useRef(value);
  const moved = useRef<number | null>(null);
  useEffect(() => {
    if (moved.current !== value) committed.current = value;
  }, [value]);
  const settle = (next: number) => {
    if (next === committed.current) return;
    committed.current = next;
    onValueCommit?.(next);
  };
  const fill = { "--slider-fill": `${sliderFill(value, min, max)}%` } as CSSProperties;
  return (
    <span className={cn("inline-flex h-9 min-w-0 items-center gap-3", className)}>
      <input
        {...props}
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        aria-valuetext={format(value)}
        style={fill}
        onChange={(event) => {
          const next = Number(event.currentTarget.value);
          moved.current = next;
          onValueChange(next);
        }}
        onPointerUp={(event) => {
          settle(Number(event.currentTarget.value));
          onPointerUp?.(event);
        }}
        onKeyUp={(event) => {
          settle(Number(event.currentTarget.value));
          onKeyUp?.(event);
        }}
        onBlur={(event) => {
          settle(Number(event.currentTarget.value));
          onBlur?.(event);
        }}
        className={cn(
          "focus-ring m-0 h-5 min-w-0 flex-1 appearance-none rounded-full bg-transparent p-0 outline-none",
          disabled ? "cursor-not-allowed" : "cursor-pointer",
          "[--slider-on:var(--accent)] disabled:[--slider-on:var(--border-strong)]",
          // The classes are written out whole: Tailwind finds them by reading this file's text.
          "[&::-webkit-slider-runnable-track]:h-1.5 [&::-webkit-slider-runnable-track]:rounded-full",
          "[&::-webkit-slider-runnable-track]:[background:linear-gradient(to_right,var(--slider-on)_var(--slider-fill),var(--surface-soft)_var(--slider-fill))]",
          "[&::-webkit-slider-thumb]:-mt-[5px] [&::-webkit-slider-thumb]:size-4 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full",
          "[&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-solid [&::-webkit-slider-thumb]:border-surface [&::-webkit-slider-thumb]:bg-[var(--slider-on)]",
          "[&::-webkit-slider-thumb]:[box-shadow:0_0_0_1px_var(--slider-on)]",
          "[&:focus-visible::-webkit-slider-thumb]:[box-shadow:0_0_0_1px_var(--slider-on),0_0_0_3px_var(--surface-raised),0_0_0_5px_var(--accent)]"
        )}
      />
      {/* The value is already announced through `aria-valuetext`: the visible words are not read twice. */}
      <output
        htmlFor={id}
        aria-hidden="true"
        className={cn(
          "min-w-10 shrink-0 text-right text-sm tabular-nums",
          disabled ? "text-secondary-foreground" : "text-foreground"
        )}
      >
        {format(value)}
      </output>
    </span>
  );
}
