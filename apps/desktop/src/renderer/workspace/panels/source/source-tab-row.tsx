import { useId, type ReactNode } from "react";

import { cn } from "../../../lib/cn";

/**
 * The tab row of the Source panel: a tablist whose current tab is marked by the accent colour and a
 * 2 px bar, with arrow keys, Home and End. Labels never shrink or cut, and the row never wraps
 * (T241 round 2, D2): it is one line at every width, and when the tabs do not fit it scrolls
 * sideways inside its own row, the chosen tab brought into view. The rule under the row is drawn
 * inside it, so the scroll never clips it. The panel owns the choice (`value`); the row owns no
 * state.
 */
export interface TabItem<T extends string> {
  id: T;
  label: string;
  /** A count after the label ("Notas 18"), formatted or not; absent for tabs that hold no list. */
  count?: number | string;
  /** Words after the count that count something else ("· 235 sugestões"), never added to it. */
  aside?: string;
}

export function SourceTabRow<T extends string>({
  label,
  value,
  items,
  onChange,
  children
}: {
  label: string;
  value: T;
  items: readonly TabItem<T>[];
  onChange: (value: T) => void;
  children: ReactNode;
}) {
  const id = useId();
  const focusTab = (index: number) => {
    const next = items[index];
    if (!next) return;
    onChange(next.id);
    const tab = document.getElementById(`${id}-${next.id}`);
    tab?.focus();
    tab?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  };
  return (
    <div className="min-w-0">
      <div
        role="tablist"
        aria-label={label}
        className="mb-5 flex flex-nowrap gap-x-3 overflow-x-auto overflow-y-hidden px-1 [scrollbar-width:none] [box-shadow:inset_0_-1px_0_var(--color-border)] -mx-1"
      >
        {items.map((item, index) => {
          const current = item.id === value;
          return (
            <button
              key={item.id}
              id={`${id}-${item.id}`}
              type="button"
              role="tab"
              aria-selected={current}
              aria-controls={`${id}-panel`}
              tabIndex={current ? 0 : -1}
              data-tab={item.id}
              onClick={() => onChange(item.id)}
              onKeyDown={(event) => {
                const last = items.length - 1;
                const target =
                  event.key === "ArrowRight"
                    ? (index + 1) % items.length
                    : event.key === "ArrowLeft"
                      ? (index + last) % items.length
                      : event.key === "Home"
                        ? 0
                        : event.key === "End"
                          ? last
                          : null;
                if (target === null) return;
                event.preventDefault();
                focusTab(target);
              }}
              className={cn(
                "inline-flex shrink-0 items-baseline first:-ml-1 gap-1.5 rounded-sm border-b-2 px-1 py-2 text-sm whitespace-nowrap",
                // Inside the edge: the row scrolls, so an outline outside it would be clipped.
                "focus-ring-inset",
                current
                  ? // A focused current tab keeps the outline and loses its underline: no two lines.
                    "border-accent font-semibold text-accent focus-visible:border-transparent"
                  : "border-transparent font-medium text-secondary-foreground hover:text-foreground"
              )}
            >
              {item.label}
              {item.count !== undefined ? (
                <span
                  className={cn(
                    "text-xs font-normal tabular-nums",
                    current ? "text-accent" : "text-muted-foreground"
                  )}
                >
                  {item.count}
                </span>
              ) : null}
              {item.aside ? (
                <span className="text-xs font-normal text-muted-foreground tabular-nums">
                  · {item.aside}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
      <div
        role="tabpanel"
        id={`${id}-panel`}
        aria-labelledby={`${id}-${value}`}
        className="min-w-0 outline-none"
      >
        {children}
      </div>
    </div>
  );
}
