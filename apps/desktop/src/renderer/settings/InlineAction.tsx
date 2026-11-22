import type { ComponentPropsWithRef } from "react";

import { cn } from "../lib/cn";

/**
 * An action that reads as a link inside a line of text ("Restore default", "Clear the search"): the
 * accent colour, medium weight, an underline on hover and a focus ring. The ring stands 1 px off the
 * text, so it clears the space or the full stop beside a link inside a sentence. Settings uses it
 * where a 34 px button would break the rhythm of a help line. Its baseline is its text's, also with an
 * icon before it, so a link ends a line of text without sitting a pixel off it.
 */
export function InlineAction({
  className,
  size = "sm",
  tone = "accent",
  type = "button",
  ...props
}: ComponentPropsWithRef<"button"> & {
  /** The type size follows the line it sits in; one class, never two for the same property. */
  size?: "sm" | "xs";
  /** "muted" reads as the line's own text and turns accent on hover: a disclosure inside a sentence. */
  tone?: "accent" | "muted";
}) {
  const off = props.disabled === true;
  return (
    <button
      type={type}
      className={cn(
        "inline-flex min-w-0 items-baseline gap-1 rounded-sm border-0 bg-transparent p-0 text-left font-medium",
        // One colour each, never two that win by stylesheet order: a link that is not available takes the
        // secondary ink (and a dashed underline, the not-allowed cursor), the form primitives' disabled
        // language for a link, never the accent of the links that work.
        off
          ? "cursor-not-allowed text-secondary-foreground underline decoration-dashed underline-offset-4"
          : tone === "muted"
            ? "text-secondary-foreground hover:text-accent hover:underline hover:underline-offset-[3px]"
            : "text-accent hover:text-accent-hover hover:underline hover:underline-offset-[3px]",
        size === "xs" ? "text-xs" : "text-sm",
        "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent",
        "[&>svg]:size-3.5 [&>svg]:shrink-0 [&>svg]:translate-y-[2px]",
        className
      )}
      {...props}
    />
  );
}
