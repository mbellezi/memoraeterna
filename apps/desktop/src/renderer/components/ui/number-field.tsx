import {
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
  type ComponentPropsWithRef,
  type KeyboardEvent
} from "react";
import { cn } from "../../lib/cn";
import { interfaceLanguage } from "../../lib/document-language";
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
  /**
   * Whether the step keys write at once (default). `false` is for a setting that is saved only when
   * the person confirms: Up, Down, Page Up and Page Down step the number in the box (clamped to the
   * range, written in the field's own format) but report nothing, Home and End move the caret as in
   * any text box, and the number is committed on Enter or on leaving the field.
   */
  commitOnKeys?: boolean;
  /**
   * Whether an emptied box is a value (default: it commits `null`). `false` reads the empty text as any
   * other text, through `parse`, so a field that must hold a number says so (`parse` answers `null`) or
   * puts the committed number back (`parse` answers it) and keeps the focus either way.
   */
  allowEmpty?: boolean;
  /** The value fails a check of the caller's (a required number): the boundary turns to danger; link the caller's own sentence with `aria-describedby`. */
  invalid?: boolean;
  /** Classes for the box (its width: it is 8 rem by default). */
  className?: string;
};

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");

/**
 * Reads a number the way `locale` writes it: its decimal mark, and its group mark only in groups of
 * three ("1.000" and "1.234,5" in pt-BR; "1,234.5" in en; "12 345,6" in fr, whose group mark is a narrow
 * no-break space, also accepted as a plain space or a no-break space). A minus is `-`, U+2212 or the
 * locale's own; a leading `+` is allowed. Anything else, including the other language's decimal mark ("12.5"
 * in pt-BR), is not a number: the caller says so. `locale` defaults to the interface language (`<html lang>`), never the operating system's.
 */
export function parseNumber(text: string, locale?: string): number | null {
  const parts = new Intl.NumberFormat(locale).formatToParts(-12345.6);
  const mark = (type: string, fallback: string) =>
    parts.find((part) => part.type === type)?.value ?? fallback;
  const group = mark("group", ",");
  const decimal = escapeRegExp(mark("decimal", "."));
  const minus = escapeRegExp(mark("minusSign", "-"));
  const groupClass = /^[\s\u00a0\u202f]$/u.test(group)
    ? "[\\s\\u00a0\\u202f]"
    : escapeRegExp(group);
  const pattern = new RegExp(
    `^([-+\\u2212${minus}])?(\\d{1,3}(?:${groupClass}\\d{3})+|\\d+)?(?:${decimal}(\\d*))?$`,
    "u"
  );
  const match = pattern.exec(text.trim());
  if (!match) return null;
  const whole = (match[2] ?? "").replace(/\D/gu, "");
  const fraction = match[3] ?? "";
  if (whole === "" && fraction === "") return null;
  const negative = match[1] !== undefined && match[1] !== "+";
  const value = Number(`${negative ? "-" : ""}${whole === "" ? "0" : whole}.${fraction || "0"}`);
  return Number.isFinite(value) ? value : null;
}

/** The decimals a step needs, also for a step written in exponent form (`1e-7`). */
function decimalPlaces(step: number): number {
  const [mantissa = "", exponent = "0"] = String(Math.abs(step)).split("e");
  const places = (mantissa.split(".")[1] ?? "").length - Number(exponent);
  return Math.min(100, Math.max(0, places));
}

const clamp = (value: number, min: number | undefined, max: number | undefined): number =>
  Math.min(max ?? Infinity, Math.max(min ?? -Infinity, value));

/**
 * The number field (D17): a text box that holds a number (`role="spinbutton"`, so assistive
 * technology reads the value, the range and the unit, and the arrow keys step it), for pages,
 * budgets and limits. It commits on Enter and on leaving, steps with Up and Down (Shift or
 * Page Up and Down: ten steps; Home and End: the range's ends), puts the last committed number back on
 * Escape while it holds a draft (a capture listener on the window, so a dialog around it does not close
 * and lose the draft first; with no draft Escape reaches the dialog), reads numbers in `locale`'s own
 * marks (`parseNumber`), ignores Enter that ends an IME composition, and says in place when the text is
 * not a number. It has the field's look (36 px, 13 px text, `--border-strong`,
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
  parse: parseText,
  locale: localeProp,
  invalidMessage,
  invalid = false,
  commitOnKeys = true,
  allowEmpty = true,
  disabled,
  readOnly,
  className,
  onBlur,
  onKeyDown,
  ref: forwardedRef,
  "aria-describedby": callerDescribedBy,
  ...props
}: NumberFieldProps) {
  // The interface language (`<html lang>`) unless the caller says another: never the operating system's.
  const locale = localeProp ?? interfaceLanguage();
  const write =
    format ??
    ((number: number) =>
      new Intl.NumberFormat(locale, { maximumFractionDigits: 20, useGrouping: false }).format(
        number
      ));
  const parse = parseText ?? ((text: string) => parseNumber(text, locale));
  const show = (number: number | null) => (number === null ? "" : write(number));
  const inputRef = useRef<HTMLInputElement | null>(null);
  const setInput = (node: HTMLInputElement | null) => {
    inputRef.current = node;
    if (typeof forwardedRef === "function") forwardedRef(node);
    else if (forwardedRef) forwardedRef.current = node;
  };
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
  // While the field holds a draft, Escape puts the committed number back. A dialog around the field
  // listens for Escape on the document in the capture phase, so the field listens on the window, which
  // is earlier, and stops the key: the first Escape restores the draft, the next one reaches the dialog.
  const holdsDraft = !readOnly && !disabled && (draft !== show(value) || unreadable);
  const restoreOnEscape = useEffectEvent((event: globalThis.KeyboardEvent) => {
    if (event.key !== "Escape" || event.target !== inputRef.current) return;
    event.preventDefault();
    event.stopPropagation();
    setDraft(show(value));
    setUnreadable(false);
  });
  useEffect(() => {
    if (!holdsDraft) return undefined;
    window.addEventListener("keydown", restoreOnEscape, true);
    return () => window.removeEventListener("keydown", restoreOnEscape, true);
  }, [holdsDraft]);
  const commit = (text: string) => {
    if (allowEmpty && text.trim() === "") {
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
    // Round to the step's own precision or the number's, whichever has more decimals (7,50 steps to
    // 8,50, never to 9), so 0.1 + 0.2 never reads 0.30000000000000004.
    const places = Math.max(decimalPlaces(step), decimalPlaces(from));
    const next = clamp(
      Number((from + direction * step * (tens ? 10 : 1)).toFixed(places)),
      min,
      max
    );
    setUnreadable(false);
    setDraft(write(next));
    if (commitOnKeys && next !== value) onValueChange(next);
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
          ref={setInput}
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
            // A key that ends or moves an IME composition is the composition's, not the field's.
            if (event.nativeEvent?.isComposing || event.keyCode === 229) return;
            if (event.key === "Enter") {
              event.preventDefault();
              commit(draft);
            } else if (event.key === "ArrowUp") stepBy(event, 1, event.shiftKey);
            else if (event.key === "ArrowDown") stepBy(event, -1, event.shiftKey);
            else if (event.key === "PageUp") stepBy(event, 1, true);
            else if (event.key === "PageDown") stepBy(event, -1, true);
            else if (event.key === "Home" && commitOnKeys && min !== undefined) {
              event.preventDefault();
              setDraft(write(min));
              if (min !== value) onValueChange(min);
            } else if (event.key === "End" && commitOnKeys && max !== undefined) {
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
