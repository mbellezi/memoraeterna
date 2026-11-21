import type { ComponentPropsWithRef, ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "../../lib/cn";

export type DisclosureProps = Omit<
  ComponentPropsWithRef<"details">,
  "open" | "onToggle" | "children" | "title"
> & {
  /** The always-visible line that opens and closes it ("Detalhes", "Mais opções"). */
  summary: ReactNode;
  /** Quiet words after the summary (a count, "3 alterados"); part of the summary's name. */
  meta?: ReactNode;
  /** Controlled: whether it is open. Pair it with `onOpenChange`; leave both out for the native state. */
  open?: boolean;
  /** Uncontrolled: open on first render. */
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Classes for the revealed content's box. */
  contentClassName?: string;
  children?: ReactNode;
};

/**
 * The disclosure (D17): a native `<details>`/`<summary>`, so Enter and Space toggle it, find-in-page
 * opens it and assistive technology reads it as expanded or collapsed with no script. The summary is
 * a 13 px medium line with a chevron that turns when open; it takes only its own width, so the 2 px
 * accent ring sits outside it (+2) and is never clipped. The content is indented to the summary's
 * words.
 */
export function Disclosure({
  summary,
  meta,
  open,
  defaultOpen,
  onOpenChange,
  className,
  contentClassName,
  children,
  ...props
}: DisclosureProps) {
  const openProps = open !== undefined ? { open } : defaultOpen ? { open: true } : {};
  return (
    <details
      {...props}
      {...openProps}
      onToggle={(event) => onOpenChange?.(event.currentTarget.open)}
      className={cn("group min-w-0", className)}
    >
      <summary
        className={cn(
          // The tint reaches past the chevron and the words by 6 px each side; the negative margin keeps the chevron on the content's edge.
          "-ml-1.5 inline-flex min-h-7 max-w-full cursor-pointer list-none items-center gap-1.5 rounded-md px-1.5 py-0.5 text-sm font-medium text-foreground",
          "transition-colors hover:bg-surface-hover [&::-webkit-details-marker]:hidden",
          "focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-accent"
        )}
      >
        <ChevronRight
          aria-hidden="true"
          className="size-4 shrink-0 text-secondary-foreground transition-transform group-open:rotate-90"
        />
        <span className="min-w-0 [text-wrap:pretty]">{summary}</span>
        {meta !== undefined ? (
          <span className="shrink-0 text-xs font-normal text-muted-foreground tabular-nums">
            {meta}
          </span>
        ) : null}
      </summary>
      <div className={cn("grid min-w-0 gap-2 pb-1 pl-5.5 pt-2", contentClassName)}>{children}</div>
    </details>
  );
}
