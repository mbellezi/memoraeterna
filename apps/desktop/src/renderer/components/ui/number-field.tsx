import { useId, useState, type ComponentPropsWithRef, type KeyboardEvent } from "react";
import { cn } from "../../lib/cn";
import { FieldError } from "./text-field";

export type NumberFieldProps = Omit<
  ComponentPropsWithRef<"input">,
  | "value"
  | "defaultValue"
  | "onChange"
  | "type"
  | "size"
  | "min"
  | "max"
  | "step"
  | "prefix"
  | "role"
  | "className"
> & {
  /** The committed number; `null` while the field is empty. */
  value: number | null;
  /**
   * The number was committed: on Enter, on leaving the field, or by a step key. An empty field
   * commits `null`. The change is never reported while the person is still typing.
   */
  onValueChange: (value: number | null) => void;
  /** The range. A typed or stepped number outside it is put at the nearest end when committed. */
  min?: number;
  max?: number;
  /** One arrow-key step (default 1); Shift and Page Up or Down move ten at a time. */
  step?: number;
  /** The unit before ("R$") or after ("%", "páginas") the number, drawn inside the box and part of its spoken value. */
  prefix?: string;
  suffix?: string;
  /** How a number is written in the box and how the text is read back. Default: `locale`'s decimal mark, no grouping. */
  format?: (value: number) => string;
  parse?: (text: string) => number | null;
  locale?: string;
  /**
   * The sentence under the field when what was typed is not a number ("Escreva só números."). It
   * is required: an invalid field always says why. The field is invalid, and linked to it, until the
   * text changes.
   */
  invalidMessage: string;
  /** The value fails a check of the caller's (a required number): the boundary turns to danger; link the caller's own sentence with `aria-describedby`. */
  invalid?: boolean;
  /** Classes for the box (its width: it is 8 rem by default). */
  className?: string;
};

/** Reads `12`, `12.5` and `12,5` (a comma is a decimal mark in many languages); anything else is not a number. */
export function parseDecimal(text: string): number | null {
  const compact = text.trim().replace(/\s/gu, "");
  if (!/^[-+]?(?:\d+(?:[.,]\d*)?|[.,]\d+)$/u.test(compact)) return null;
  const value = Number(compact.replace(",", "."));
  return Number.isFinite(value) ? value : null;
}

const clamp = (value: number, min: number | undefined, max: number | undefined): number =>
  Math.min(max ?? Infinity, Math.max(min ?? -Infinity, value));

/**
 * The number field (D17): a text box that holds a number (`role="spinbutton"`, so assistive
 * technology reads the value, the range and the unit, and the arrow keys step it), for pages,
 * budgets and limits. It commits on Enter and on leaving, steps with Up and Down (Shift or
 * Page Up and Down: ten steps; Home and End: the range's ends), puts the last committed number back on
 * Escape (and lets Escape through when nothing was changed, so a dialog still closes), and says in
 * place when the text is not a number. It has the field's look (36 px, 13 px text, `--border-strong`,
 * the outline focus, dashed and soft when disabled, soft with a solid edge when read-only) around
 * an unframed input, with the unit inside the box. Name it with a `Field`'s label, `aria-label` or
 * `aria-labelledby`; `ref`, `id`, `name`, `placeholder` and `aria-*` reach the `<input>`.
 */
export function NumberField({
  value,
  onValueChange,
  min,
  max,
  step = 1,
  prefix,
  suffix,
  format,
  parse = parseDecimal,
  locale,
  invalidMessage,
  invalid = false,
  disabled,
  readOnly,
  className,
  onBlur,
  onKeyDown,
  "aria-describedby": callerDescribedBy,
  ...props
}: NumberFieldProps) {
  const write =
    format ??
    ((number: number) =>
      new Intl.NumberFormat(locale, { maximumFractionDigits: 20, useGrouping: false }).format(
        number
      ));
  const show = (number: number | null) => (number === null ? "" : write(number));
  const [draft, setDraft] = useState(show(value));
  const [unreadable, setUnreadable] = useState(false);
  // A value set from outside (saved, restored) replaces the text being edited.
  const [seen, setSeen] = useState(value);
  if (seen !== value) {
    setSeen(value);
    setDraft(show(value));
    setUnreadable(false);
  }
  const messageId = useId();
  const commit = (text: string) => {
    if (text.trim() === "") {
      setUnreadable(false);
      setDraft("");
      if (value !== null) onValueChange(null);
      return;
    }
    const parsed = parse(text);
    if (parsed === null) {
      setUnreadable(true);
      return;
    }
    const next = clamp(parsed, min, max);
    setUnreadable(false);
    setDraft(write(next));
    if (next !== value) onValueChange(next);
  };
  const stepBy = (event: KeyboardEvent<HTMLInputElement>, direction: 1 | -1, tens: boolean) => {
    event.preventDefault();
    const parsed = parse(draft);
    const from = parsed ?? value ?? clamp(0, min, max);
    // Round to the step's own precision, so 0.1 + 0.2 never reads 0.30000000000000004.
    const places = (String(step).split(".")[1] ?? "").length;
    const next = clamp(
      Number((from + direction * step * (tens ? 10 : 1)).toFixed(places)),
      min,
      max
    );
    setUnreadable(false);
    setDraft(write(next));
    if (next !== value) onValueChange(next);
  };
  const spoken =
    value === null
      ? undefined
      : `${prefix ?? ""}${write(value)}${suffix ? (/^[%‰°\s]/u.test(suffix) ? suffix : ` ${suffix}`) : ""}`;
  const isInvalid = invalid || unreadable;
  const describedBy =
    [unreadable ? messageId : null, callerDescribedBy].filter(Boolean).join(" ") || undefined;
  return (
    <span className="inline-grid min-w-0 content-start gap-1.5">
      <span
        className={cn(
          "inline-flex h-9 w-32 min-w-0 items-center gap-1.5 rounded-md border px-3 text-sm",
          "focus-within:outline-2 focus-within:outline-solid focus-within:outline-offset-2 focus-within:outline-accent",
          "transition-colors",
          disabled
            ? "cursor-not-allowed border-dashed bg-soft text-secondary-foreground"
            : readOnly
              ? "bg-soft text-foreground"
              : "bg-surface text-foreground",
          isInvalid ? "border-danger" : "border-border-strong",
          className
        )}
      >
        {prefix ? (
          <span aria-hidden="true" className="shrink-0 text-secondary-foreground">
            {prefix}
          </span>
        ) : null}
        <input
          {...props}
          type="text"
          role="spinbutton"
          inputMode={Number.isInteger(step) && (min ?? 0) >= 0 ? "numeric" : "decimal"}
          autoComplete="off"
          spellCheck={false}
          value={draft}
          disabled={disabled}
          readOnly={readOnly}
          aria-invalid={isInvalid || undefined}
          aria-describedby={describedBy}
          {...(min === undefined ? {} : { "aria-valuemin": min })}
          {...(max === undefined ? {} : { "aria-valuemax": max })}
          {...(value === null || unreadable ? {} : { "aria-valuenow": value })}
          {...(spoken === undefined || unreadable ? {} : { "aria-valuetext": spoken })}
          onChange={(event) => {
            setDraft(event.currentTarget.value);
            setUnreadable(false);
          }}
          onBlur={(event) => {
            if (!readOnly) commit(draft);
            onBlur?.(event);
          }}
          onKeyDown={(event) => {
            onKeyDown?.(event);
            if (event.defaultPrevented || readOnly || disabled) return;
            if (event.key === "Enter") {
              event.preventDefault();
              commit(draft);
            } else if (event.key === "Escape") {
              // Nothing to put back: let the key reach a dialog around the field.
              if (draft === show(value) && !unreadable) return;
              event.preventDefault();
              event.stopPropagation();
              setDraft(show(value));
              setUnreadable(false);
            } else if (event.key === "ArrowUp") stepBy(event, 1, event.shiftKey);
            else if (event.key === "ArrowDown") stepBy(event, -1, event.shiftKey);
            else if (event.key === "PageUp") stepBy(event, 1, true);
            else if (event.key === "PageDown") stepBy(event, -1, true);
            else if (event.key === "Home" && min !== undefined) {
              event.preventDefault();
              setDraft(write(min));
              if (min !== value) onValueChange(min);
            } else if (event.key === "End" && max !== undefined) {
              event.preventDefault();
              setDraft(write(max));
              if (max !== value) onValueChange(max);
            }
          }}
          className="h-full min-w-0 flex-1 appearance-none border-0 bg-transparent p-0 text-right tabular-nums text-inherit outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed"
        />
        {suffix ? (
          <span
            aria-hidden="true"
            // A bare symbol ("%") hugs the number ("80%"); a word or a suffix that starts with its own space keeps the gap.
            className={cn(
              "shrink-0 text-secondary-foreground",
              /^[%‰°]/u.test(suffix) && "-ml-1.5"
            )}
          >
            {suffix}
          </span>
        ) : null}
      </span>
      {unreadable ? <FieldError id={messageId}>{invalidMessage}</FieldError> : null}
    </span>
  );
}
