import { useId, type ComponentPropsWithRef, type ReactNode } from "react";
import { Checkbox as CheckboxPrimitive } from "radix-ui";
import { Check, Minus } from "lucide-react";
import { cn } from "../../lib/cn";

export type CheckboxProps = Omit<
  ComponentPropsWithRef<typeof CheckboxPrimitive.Root>,
  "checked" | "defaultChecked" | "onCheckedChange" | "children" | "asChild"
> & {
  /** `"indeterminate"` marks a parent whose children are partly checked; a press then checks it. */
  checked: boolean | "indeterminate";
  onCheckedChange: (checked: boolean) => void;
  /** The visible name beside the box (a `<label>` for it). Without it, pass `aria-label`. */
  label?: ReactNode;
  /** A quieter line under the label, linked by `aria-describedby` after the caller's own ids. */
  description?: ReactNode;
  /**
   * The box fails its check (a required consent): the boundary turns to danger, also when checked or
   * mixed, and `aria-invalid` is set. The reason is the caller's text, linked with `aria-describedby`.
   */
  invalid?: boolean;
  /** Classes for the outermost element: the row with its label, or the 20 px cell around a bare box. */
  className?: string;
};

/**
 * The checkbox (D17), on Radix's vendored primitive (F5 D2): role `checkbox` with `aria-checked`
 * true, false or mixed; Space toggles it and Enter does not (WAI-ARIA); the label is a `<label>`, so a
 * click on the words toggles it too. A 16 px box on `--border-strong`; checked and mixed fill with
 * `--accent` and draw the mark in `--text-on-solid`; invalid rings it in `--state-danger`; disabled
 * rests at half strength once, words included. The 2 px accent ring sits outside the box (+2).
 * `ref`, `id`, `name` and `aria-*` reach the box; a caller's `aria-describedby` (its error sentence)
 * is kept and read before the description.
 */
export function Checkbox({
  checked,
  onCheckedChange,
  label,
  description,
  invalid = false,
  disabled,
  id,
  className,
  "aria-describedby": callerDescribedBy,
  ...props
}: CheckboxProps) {
  const ownId = useId();
  const boxId = id ?? ownId;
  const descriptionId = `${boxId}-description`;
  const describedBy =
    [callerDescribedBy, description ? descriptionId : null].filter(Boolean).join(" ") || undefined;
  const box = (
    <CheckboxPrimitive.Root
      {...props}
      id={boxId}
      checked={checked}
      disabled={disabled}
      aria-invalid={invalid || undefined}
      aria-describedby={describedBy}
      onCheckedChange={(next) => onCheckedChange(next === true)}
      className={cn(
        "peer inline-flex size-4 shrink-0 items-center justify-center rounded-sm border bg-surface text-accent-foreground",
        "transition-colors",
        "focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-accent",
        "data-[state=checked]:bg-accent data-[state=indeterminate]:bg-accent",
        "disabled:cursor-not-allowed",
        // The state variants weigh more than a plain class, so invalid names them too.
        invalid
          ? "border-danger data-[state=checked]:border-danger data-[state=indeterminate]:border-danger"
          : "border-border-strong enabled:hover:border-accent data-[state=checked]:border-accent data-[state=indeterminate]:border-accent"
      )}
    >
      <CheckboxPrimitive.Indicator>
        {checked === "indeterminate" ? (
          <Minus aria-hidden="true" strokeWidth={3} className="size-3" />
        ) : (
          <Check aria-hidden="true" strokeWidth={3} className="size-3" />
        )}
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );
  // The whole control rests at half strength once (box and words), on its outermost element.
  const off = disabled ? "cursor-not-allowed opacity-50" : null;
  // The box sits on the first line's centre: 20 px line, 16 px box.
  if (label === undefined)
    return <span className={cn("inline-flex h-5 items-center", off, className)}>{box}</span>;
  return (
    <span
      className={cn(
        "inline-grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-start gap-x-2",
        off,
        className
      )}
    >
      <span className="flex h-5 items-center">{box}</span>
      <label
        htmlFor={boxId}
        className={cn(
          "min-w-0 text-sm text-foreground [text-wrap:pretty]",
          disabled ? "cursor-not-allowed" : "cursor-pointer"
        )}
      >
        {label}
      </label>
      {description ? (
        <span
          id={descriptionId}
          className="col-start-2 min-w-0 text-xs text-secondary-foreground [text-wrap:pretty]"
        >
          {description}
        </span>
      ) : null}
    </span>
  );
}
