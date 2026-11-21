import type { ComponentPropsWithRef } from "react";
import { cn } from "../../lib/cn";

export type InputProps = ComponentPropsWithRef<"input"> & {
  /** The text fails its check: the boundary turns to danger and `aria-invalid` is set. Say why in text beside it (`FieldError`). */
  invalid?: boolean;
};

/**
 * The single-line field (D17), aligned with the form primitives of `Select` and `Textarea`: 36 px
 * tall (the height of the default `Button`, so a field and a button share a row), 13 px text, the
 * field boundary `--border-strong` and the 2 px accent outline 2 px outside for focus. Invalid swaps
 * the boundary for `--state-danger`. Read-only keeps primary text and a solid edge on the soft fill;
 * `disabled` has no opacity: the soft fill, a dashed strong edge and secondary text (a placeholder stays
 * tertiary), with the not-allowed cursor, and says why in a description the caller links. Prefer
 * `TextField` for a labelled field; `Input` stays for a bare control inside a row or a custom field.
 * `ref` and every native attribute reach the `<input>`.
 */
export function Input({ className, invalid = false, ...props }: InputProps) {
  return (
    <input
      aria-invalid={invalid || undefined}
      {...props}
      className={cn(
        "h-9 min-w-0 w-full rounded-md border bg-surface px-3 text-sm text-foreground transition-colors",
        "focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-accent",
        "read-only:bg-soft disabled:cursor-not-allowed disabled:border-dashed disabled:bg-soft disabled:text-secondary-foreground",
        invalid ? "border-danger" : "border-border-strong",
        className
      )}
    />
  );
}
