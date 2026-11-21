import type { ComponentPropsWithRef } from "react";
import { ChevronDown, Lock } from "lucide-react";
import { cn } from "../../lib/cn";

/** One choice of a `Select`. */
export interface SelectOption<T extends string = string> {
  readonly value: T;
  readonly label: string;
  readonly disabled?: boolean;
}

/** A named run of choices (`<optgroup>`). */
export interface SelectOptionGroup<T extends string = string> {
  readonly label: string;
  readonly options: readonly SelectOption<T>[];
}

export type SelectProps<T extends string = string> = Omit<
  ComponentPropsWithRef<"select">,
  "value" | "defaultValue" | "onChange" | "children" | "multiple" | "size"
> & {
  /** The chosen value; `null` shows `placeholder` (nothing chosen yet). */
  value: T | null;
  onValueChange: (value: T) => void;
  options: readonly (SelectOption<T> | SelectOptionGroup<T>)[];
  /** What the closed control says while nothing is chosen; it cannot be chosen back. */
  placeholder?: string;
  /** The value fails its check: the boundary turns to danger and `aria-invalid` is set. Say why in text beside it. */
  invalid?: boolean;
  /** Classes for the wrapper, which sizes the control (it fills the wrapper; full width by default). */
  className?: string;
};

const isGroup = <T extends string>(
  entry: SelectOption<T> | SelectOptionGroup<T>
): entry is SelectOptionGroup<T> => "options" in entry;

/**
 * The select (D17): a native `<select>` on the tokens, so the list, typing to jump and the keyboard
 * are the platform's own and the popup follows the theme (`color-scheme`). The field boundary is
 * `--border-strong`; invalid swaps it for `--state-danger` (the reason is the caller's text, linked
 * with `aria-describedby`). Disabled keeps the strong boundary and sits on the soft fill with its
 * value in `--text-secondary`, so a locked value never reads as the quieter placeholder
 * (`--text-tertiary`), and a tertiary lock takes the chevron's place: it cannot open. The lock is the
 * form primitives' sign for "set elsewhere, not editable here", and means nothing else inside a field
 * (a select that only waits for its options is not that case). The 2 px
 * accent ring sits outside (+2). Name it with a `<label htmlFor>` or `aria-label`; `ref`, `id`, `name` and `aria-*` reach
 * the `<select>`.
 */
export function Select<T extends string = string>({
  value,
  onValueChange,
  options,
  placeholder,
  invalid = false,
  className,
  disabled,
  ...props
}: SelectProps<T>) {
  const renderOption = (option: SelectOption<T>) => (
    <option key={option.value} value={option.value} disabled={option.disabled}>
      {option.label}
    </option>
  );
  return (
    <span
      className={cn(
        "relative inline-flex w-full min-w-0",
        disabled ? "cursor-not-allowed" : null,
        className
      )}
    >
      <select
        {...props}
        disabled={disabled}
        value={value ?? ""}
        aria-invalid={invalid || undefined}
        onChange={(event) => onValueChange(event.currentTarget.value as T)}
        className={cn(
          "h-9 w-full min-w-0 appearance-none truncate rounded-md border bg-surface py-0 pl-3 pr-8 text-sm",
          "transition-colors hover:bg-surface-hover",
          "focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-accent",
          "disabled:pointer-events-none disabled:bg-soft",
          invalid ? "border-danger" : "border-border-strong",
          // One colour each, never two that win by stylesheet order: placeholder, locked value, value.
          value === null
            ? "text-muted-foreground"
            : disabled
              ? "text-secondary-foreground"
              : "text-foreground"
        )}
      >
        {placeholder !== undefined || value === null ? (
          <option value="" disabled>
            {placeholder ?? ""}
          </option>
        ) : null}
        {options.map((entry) =>
          isGroup(entry) ? (
            <optgroup key={`group:${entry.label}`} label={entry.label}>
              {entry.options.map(renderOption)}
            </optgroup>
          ) : (
            renderOption(entry)
          )
        )}
      </select>
      {/* A locked select cannot open: the chevron that promises a list gives way to a lock. */}
      {disabled ? (
        <Lock
          aria-hidden="true"
          className="pointer-events-none absolute right-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
        />
      ) : (
        <ChevronDown
          aria-hidden="true"
          className="pointer-events-none absolute right-2.5 top-1/2 size-4 -translate-y-1/2 text-secondary-foreground"
        />
      )}
    </span>
  );
}
