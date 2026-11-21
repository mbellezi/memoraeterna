import type { ComponentPropsWithoutRef, ReactElement, ReactNode } from "react";
import { Tooltip as TooltipPrimitive } from "radix-ui";
import { cn } from "../../lib/cn";

export const tooltipDelayMs = 500;

/**
 * The name and shortcut of an icon-only or non-obvious control. The control keeps its own
 * accessible name (`aria-label`); the tooltip adds the label sighted people see, on hover and on
 * keyboard focus. `children` is the one control that triggers it.
 */
export function Tooltip({
  label,
  shortcut,
  children,
  side = "bottom",
  align = "center",
  collisionBoundary,
  avoidCollisions = true,
  tone = "inverse",
  portal = true,
  className,
  ...rootProps
}: {
  label: ReactNode;
  /** The shortcut written as text ("⌘K"). */
  shortcut?: string;
  children: ReactElement;
  side?: ComponentPropsWithoutRef<typeof TooltipPrimitive.Content>["side"];
  align?: ComponentPropsWithoutRef<typeof TooltipPrimitive.Content>["align"];
  /** The element the tooltip stays inside (it flips to the side that fits); the viewport by default. */
  collisionBoundary?: Element | null;
  /** False keeps the tooltip on `side` even where it would collide (the caller chose a side that fits). */
  avoidCollisions?: boolean;
  /**
   * "inverse" (default): the dark-on-light chip for a control's name. "raised": the app's raised
   * surface with its border, for a longer text that belongs to the content (a chart's cut label).
   */
  tone?: "inverse" | "raised";
  portal?: boolean;
  className?: string;
} & Omit<ComponentPropsWithoutRef<typeof TooltipPrimitive.Root>, "children">) {
  const content = (
    <TooltipPrimitive.Content
      side={side}
      align={align}
      sideOffset={6}
      collisionPadding={8}
      avoidCollisions={avoidCollisions}
      {...(collisionBoundary ? { collisionBoundary } : {})}
      className={cn(
        "z-50 flex items-center gap-2 rounded-md text-xs font-medium shadow-[var(--shadow-pop)]",
        tone === "raised"
          ? "max-w-[17.5rem] border border-border-strong bg-surface px-3 py-2 text-foreground"
          : "max-w-64 bg-foreground px-2 py-1 text-background",
        "data-[state=delayed-open]:animate-[ui-pop-in_var(--motion-fast)_var(--ease-out)_both]",
        "data-[state=instant-open]:animate-[ui-pop-in_var(--motion-fast)_var(--ease-out)_both]",
        className
      )}
    >
      <span className="min-w-0 [text-wrap:pretty]">{label}</span>
      {shortcut ? <span className="shrink-0 font-semibold tabular-nums">{shortcut}</span> : null}
    </TooltipPrimitive.Content>
  );
  return (
    <TooltipPrimitive.Provider delayDuration={tooltipDelayMs} skipDelayDuration={200}>
      <TooltipPrimitive.Root {...rootProps}>
        <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
        {portal ? <TooltipPrimitive.Portal>{content}</TooltipPrimitive.Portal> : content}
      </TooltipPrimitive.Root>
    </TooltipPrimitive.Provider>
  );
}
