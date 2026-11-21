import type { ComponentPropsWithRef } from "react";
import { cn } from "../../lib/cn";

export type TextareaProps = ComponentPropsWithRef<"textarea"> & {
  /** The text fails its check: the boundary turns to danger and `aria-invalid` is set. Say why in text beside it. */
  invalid?: boolean;
};

/**
 * The multi-line field (D17): a native `<textarea>` with the field boundary (`--border-strong`, the
 * radius of fields), 13 px text at 1.5, four rows by default and resizable in height only. Invalid
 * swaps the boundary for `--state-danger` (the reason is the caller's text, linked with
 * `aria-describedby`). Disabled keeps the strong boundary, sits on the soft fill and shows its text in
 * `--text-secondary` (a placeholder stays `--text-tertiary`), with the not-allowed cursor and no
 * resize; read-only keeps primary text on the soft fill. The 2 px accent ring sits outside (+2). The theme's `color-scheme` gives it dark
 * scrollbars and caret in dark. Name it with a `<label htmlFor>` or `aria-label`; everything else,
 * `ref` included, reaches the `<textarea>`.
 */
export function Textarea({ className, invalid = false, rows = 4, ...props }: TextareaProps) {
  return (
    <textarea
      rows={rows}
      aria-invalid={invalid || undefined}
      {...props}
      className={cn(
        "block min-h-16 w-full min-w-0 resize-y rounded-md border bg-surface px-3 py-2 text-sm text-foreground",
        "transition-colors",
        "focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-accent",
        "read-only:bg-soft disabled:cursor-not-allowed disabled:resize-none disabled:bg-soft disabled:text-secondary-foreground",
        invalid ? "border-danger" : "border-border-strong",
        className
      )}
    />
  );
}
