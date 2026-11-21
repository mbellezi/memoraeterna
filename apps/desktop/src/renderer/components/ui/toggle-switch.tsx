import { type ComponentPropsWithRef } from "react";
import { cn } from "../../lib/cn";

export type SwitchProps = Omit<
  ComponentPropsWithRef<"button">,
  "role" | "aria-checked" | "aria-label" | "children" | "onChange" | "type"
> & {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  /** The accessible name: the setting it turns on or off ("Pausar a análise"). */
  label: string;
  /** The words for each state ("Ligado", "Desligado"): the state is always said, never only drawn. */
  onLabel: string;
  offLabel: string;
};

/**
 * The switch (D17; the file is `toggle-switch.tsx` because F5 retired the path `ui/switch.tsx`, which the
 * legacy scope keeps retired), for a setting that takes effect at once (a checkbox is for a choice made with a
 * form's submit): role `switch` on a button, `aria-checked`, Space and Enter toggle it. The state is
 * said three ways: the word beside the track, the thumb's side and the track's fill (accent when on,
 * the soft well with the strong boundary when off). Disabled has no opacity: the track keeps the
 * strong boundary, drawn dashed, an "on" fill turns neutral (`--border-strong`) and the word steps
 * down to secondary ink; say why in a description the caller links with `aria-describedby`. The 2 px
 * accent ring (+2) goes around the word and the track. `ref`, `id`, `name` and `aria-*` reach the button.
 */
export function Switch({
  checked,
  onCheckedChange,
  label,
  onLabel,
  offLabel,
  disabled,
  className,
  onClick,
  ...props
}: SwitchProps) {
  return (
    <button
      {...props}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={(event) => {
        onClick?.(event);
        if (!event.defaultPrevented && !disabled) onCheckedChange(!checked);
      }}
      className={cn(
        "group inline-flex items-center gap-2.5 rounded-lg border-0 bg-transparent p-1 text-sm",
        "focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-accent",
        disabled ? "cursor-not-allowed text-secondary-foreground" : "text-foreground",
        className
      )}
    >
      <span className="min-w-[4.5ch] text-right">{checked ? onLabel : offLabel}</span>
      <span
        aria-hidden="true"
        className={cn(
          "relative inline-block h-5 w-9 shrink-0 rounded-full border transition-colors",
          disabled
            ? cn("border-dashed border-border-strong", checked ? "bg-border-strong" : "bg-soft")
            : checked
              ? "border-accent bg-accent group-hover:bg-accent-hover"
              : "border-border-strong bg-soft group-hover:bg-surface-hover"
        )}
      >
        <span
          className={cn(
            "absolute left-0.5 top-0.5 size-3.5 rounded-full transition-transform",
            checked ? "translate-x-4" : "translate-x-0",
            disabled
              ? checked
                ? "bg-surface"
                : "bg-border-strong"
              : checked
                ? "bg-accent-foreground"
                : "bg-secondary-foreground"
          )}
        />
      </span>
    </button>
  );
}
