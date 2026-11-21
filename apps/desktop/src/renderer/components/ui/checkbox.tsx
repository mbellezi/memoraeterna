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
  /** A quieter line under the label, linked by `aria-describedby`. */
  description?: ReactNode;
  /** The box fails its check (a required consent): the boundary turns to danger and `aria-invalid` is set. */
  invalid?: boolean;
};

/**
 * The checkbox (D17), on Radix's vendored primitive (F5 D2): role `checkbox` with `aria-checked`
 * true, false or mixed; Space toggles it and Enter does not (WAI-ARIA); the label is a `<label>`, so a
 * click on the words toggles it too. A 16 px box on `--border-strong`; checked and mixed fill with
 * `--accent` and draw the mark in `--text-on-solid`; invalid rings it in `--state-danger`; disabled is
 * visibly off, words included. The 2 px accent ring sits outside the box (+2). `ref`, `id`, `name`
 * and `aria-*` reach the box.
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
  ...props
}: CheckboxProps) {
  const ownId = useId();
  const boxId = id ?? ownId;
  const descriptionId = `${boxId}-description`;
  const box = (
    <CheckboxPrimitive.Root
      {...props}
      id={boxId}
      checked={checked}
      disabled={disabled}
      aria-invalid={invalid || undefined}
      {...(description ? { "aria-describedby": descriptionId } : {})}
      onCheckedChange={(next) => onCheckedChange(next === true)}
      className={cn(
        "peer inline-flex size-4 shrink-0 items-center justify-center rounded-sm border bg-surface text-accent-foreground",
        "transition-colors",
        "focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-accent",
        "data-[state=checked]:border-accent data-[state=checked]:bg-accent",
        "data-[state=indeterminate]:border-accent data-[state=indeterminate]:bg-accent",
        "disabled:cursor-not-allowed",
        invalid ? "border-danger" : "border-border-strong enabled:hover:border-accent",
        // With a label the whole row rests at half strength (below); alone, the box does.
        label === undefined ? cn("disabled:opacity-50", className) : null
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
  if (label === undefined) return box;
  return (
    <span
      className={cn(
        "inline-grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-start gap-x-2",
        disabled ? "cursor-not-allowed opacity-50" : null,
        className
      )}
    >
      {/* The box sits on the first line's centre: 20 px line, 16 px box. */}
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
