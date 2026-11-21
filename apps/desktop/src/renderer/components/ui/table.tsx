import {
  useRef,
  useState,
  type ComponentPropsWithRef,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode
} from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { cn } from "../../lib/cn";

/**
 * The data table (D17): header, row and cell classes on the tokens, as plain exports so a table
 * that cannot use these components (a virtualized list laid out in a grid) draws the same look.
 * The header is the quiet 12 px medium line on a `--border-strong` rule; rows are separated by the
 * subtle line (decorative: the words carry the structure), take `--surface-hover` under the pointer and
 * `--surface-selected` with a 3 px accent bar on their first cell when selected (`aria-current="true"`:
 * `aria-selected` is not announced on the row of a plain table). A row the person can
 * act on shows its focus as an accent outline drawn 2 px inside (`-outline-offset-2`) BY DESIGN, not for want
 * of a ring: a row has no room around it for the +2 ring that fields and buttons draw. A header cell
 * that sorts and one that does not share one baseline (the sort button's padding is on the plain one too).
 */
export const tableHeadClass =
  "border-b border-border-strong px-3 py-2 text-left align-middle text-xs font-medium text-secondary-foreground";
export const tableRowClass = cn(
  "border-b border-border last:border-b-0 transition-colors",
  "hover:bg-surface-hover aria-[current=true]:bg-accent-soft",
  "aria-[current=true]:[&>:first-child]:[box-shadow:inset_3px_0_0_var(--accent)]"
);
export const tableRowFocusClass =
  "cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-solid focus-visible:outline-accent";
export const tableCellClass = "px-3 py-2 align-top text-sm text-foreground";

export function Table({
  caption,
  captionVisible = false,
  className,
  children,
  ...props
}: ComponentPropsWithRef<"table"> & {
  /** The table's name for assistive technology, and for the eye with `captionVisible`. */
  caption: ReactNode;
  captionVisible?: boolean;
}) {
  return (
    <table {...props} className={cn("w-full min-w-0 border-collapse text-sm", className)}>
      <caption
        className={
          captionVisible
            ? "pb-2 text-left text-xs font-medium text-secondary-foreground"
            : "sr-only"
        }
      >
        {caption}
      </caption>
      {children}
    </table>
  );
}

export function TableHeader(props: ComponentPropsWithRef<"thead">) {
  return <thead {...props} />;
}

export function TableBody(props: ComponentPropsWithRef<"tbody">) {
  return <tbody {...props} />;
}

export type TableRowProps = Omit<ComponentPropsWithRef<"tr">, "onClick"> & {
  /** The row is the chosen one: `aria-current="true"`, the selected surface and the accent bar. */
  selected?: boolean;
  /**
   * The row opens or chooses something: a click, Enter or Space calls it, and the row takes the inset
   * focus outline. A click on a button, a link or a field inside the row is that control's, not the
   * row's. A row with this and no `tabIndex` is a tab stop of its own: in a table of more than a few
   * rows take the props of `useRovingRows`, which leave one tab stop for all of them.
   */
  onActivate?: () => void;
};

/** What inside a row is a control of its own: a click there does not activate the row. */
const ownControl =
  'a[href], button, input, select, textarea, summary, [role="button"], [role="link"], [role="checkbox"], [role="switch"], [role="menuitem"]';

export function TableRow({
  selected,
  onActivate,
  className,
  onKeyDown,
  tabIndex,
  ...props
}: TableRowProps) {
  const keyed = (event: KeyboardEvent<HTMLTableRowElement>) => {
    onKeyDown?.(event);
    if (event.defaultPrevented || !onActivate || event.target !== event.currentTarget) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onActivate();
    }
  };
  const clicked = (event: MouseEvent<HTMLTableRowElement>) => {
    const control = (event.target as Element | null)?.closest?.(ownControl);
    if (control && control !== event.currentTarget && event.currentTarget.contains(control)) return;
    onActivate?.();
  };
  return (
    <tr
      {...props}
      {...(selected ? { "aria-current": "true" as const } : {})}
      {...(onActivate ? { onClick: clicked, tabIndex: tabIndex ?? 0 } : {})}
      {...(!onActivate && tabIndex !== undefined ? { tabIndex } : {})}
      onKeyDown={keyed}
      className={cn(tableRowClass, onActivate ? tableRowFocusClass : null, className)}
    />
  );
}

/**
 * One tab stop for the rows of a table, and the arrow keys between them: Down and Up move to the next
 * and the previous row, Home and End to the first and the last (the key is the row's own, never one
 * pressed inside a control in it). Spread `getRowProps(index)` on each `TableRow`; the row last focused
 * keeps the tab stop, so Shift+Tab and Tab return to it.
 */
export function useRovingRows(count: number) {
  const rows = useRef<Array<HTMLTableRowElement | null>>([]);
  const [active, setActive] = useState(0);
  const current = Math.min(active, Math.max(0, count - 1));
  const getRowProps = (index: number) => ({
    ref: (node: HTMLTableRowElement | null) => {
      rows.current[index] = node;
    },
    tabIndex: index === current ? 0 : -1,
    onFocus: () => setActive(index),
    onKeyDown: (event: KeyboardEvent<HTMLTableRowElement>) => {
      if (event.target !== event.currentTarget || event.altKey) return;
      const next =
        event.key === "ArrowDown"
          ? Math.min(count - 1, index + 1)
          : event.key === "ArrowUp"
            ? Math.max(0, index - 1)
            : event.key === "Home"
              ? 0
              : event.key === "End"
                ? count - 1
                : null;
      if (next === null) return;
      event.preventDefault();
      setActive(next);
      rows.current[next]?.focus();
    }
  });
  return { getRowProps, active: current };
}

export type TableHeadProps = Omit<ComponentPropsWithRef<"th">, "aria-sort"> & {
  /** The column is sorted: `aria-sort` and an arrow glyph beside the name (never colour alone). */
  sort?: "ascending" | "descending";
  /** The column can be sorted: its name becomes a button that calls this. */
  onSort?: () => void;
  /** Numbers sit at the right edge, and never wrap. */
  numeric?: boolean;
  /**
   * The column holds short values (a date, a size, a status word): its header and cells never wrap,
   * so a row never goes ragged ("2 horas / atrás"). Use it on every column of short values that is not
   * a number; leave free text (names, titles) to wrap. Pair it with `nowrap` on the column's cells.
   */
  nowrap?: boolean;
};

export function TableHead({
  sort,
  onSort,
  numeric,
  nowrap,
  className,
  children,
  ...props
}: TableHeadProps) {
  const glyph =
    sort === "ascending" ? (
      <ArrowUp aria-hidden="true" className="size-3 shrink-0" />
    ) : sort === "descending" ? (
      <ArrowDown aria-hidden="true" className="size-3 shrink-0" />
    ) : null;
  return (
    <th
      scope="col"
      {...props}
      {...(sort ? { "aria-sort": sort } : {})}
      className={cn(
        tableHeadClass,
        numeric ? "text-right" : null,
        numeric || nowrap ? "whitespace-nowrap" : null,
        className
      )}
    >
      {onSort ? (
        <button
          type="button"
          onClick={onSort}
          className={cn(
            "-mx-1.5 inline-flex items-center gap-1 rounded-sm px-1.5 py-0.5 font-medium",
            "hover:bg-surface-hover hover:text-foreground",
            "focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-accent",
            sort ? "text-foreground" : null
          )}
        >
          {children}
          {glyph}
        </button>
      ) : (
        <span className="inline-flex items-center gap-1 py-0.5">
          {children}
          {glyph}
        </span>
      )}
    </th>
  );
}

export function TableCell({
  numeric,
  nowrap,
  className,
  ...props
}: ComponentPropsWithRef<"td"> & {
  /** A number: right edge, tabular figures, never wraps. */
  numeric?: boolean;
  /** A short value that is not a number (a date): never wraps; see `TableHead`'s `nowrap`. */
  nowrap?: boolean;
}) {
  return (
    <td
      {...props}
      className={cn(
        tableCellClass,
        numeric ? "text-right tabular-nums" : null,
        numeric || nowrap ? "whitespace-nowrap" : null,
        className
      )}
    />
  );
}
