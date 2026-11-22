import type { KeyboardEvent } from "react";
import type { Translator } from "@app/i18n";

import { formatCount } from "../../../../components/viz";
import { cn } from "../../../../lib/cn";
import { HealthMark } from "./health-marks";
import type { ArvTableRow } from "./shape-model";

export interface MapTableProps {
  t: Translator;
  rows: readonly ArvTableRow[];
  /** The selected part's key: its row is the selected one. */
  selectedKey: string | null;
  /** The previous panel's table: names and notes only, the open topic's row marked. */
  compact?: boolean;
  /** The row of the topic the panel beside the table shows (`aria-current`). */
  currentKey?: string | null;
  /** The "7 dias" column (the compact tier's narrow inspector drops it). */
  growthColumn?: boolean;
  /** A line under the table ("Todas as 300 linhas da árvore estão em Só tabela."). */
  footer?: string;
  /** The column heads stay at the top of the scroller the table sits in (the inspector's, F6 OVF). */
  stickyHead?: boolean;
  /** The whole tree's root row ("Árvore inteira"): selected, it carries the 2 px accent outline. */
  rootRow?: { key: string; name: string; notes: number; grow: number } | null;
  onSelect: (key: string) => void;
}

/** The indent of a row by its level below the table's first rows: 8, 20, 32, 44 px. */
export const rowIndent = (level: number): number => 8 + 12 * Math.min(Math.max(level, 0), 3);

const head = "px-2 py-1.5 text-xs font-semibold text-secondary-foreground whitespace-nowrap";
// The selected row: 2 px accent inset all round, as the chart's selected block (never a left bar,
// which is the path's mark). The outline means the selection only (round 3, §3): the keyboard's
// focus is the hover fill and a 2 px accent underline under the row's name.
const selectedRow = "bg-surface-selected [box-shadow:inset_0_0_0_2px_var(--accent)]";
const focusRing = [
  "has-[:focus-visible]:bg-surface-hover",
  "[&_button:focus-visible_[data-row-name]]:underline",
  "[&_button:focus-visible_[data-row-name]]:decoration-accent",
  "[&_button:focus-visible_[data-row-name]]:decoration-2",
  "[&_button:focus-visible_[data-row-name]]:underline-offset-4"
].join(" ");

const growthText = (t: Translator, grow: number) =>
  grow > 0 ? `+${formatCount(t.locale, grow)}` : formatCount(t.locale, 0);

/**
 * "Mesmos números em tabela" (design §5.2): the chart's numbers beside it, in step with it (the
 * selected row is the selected part). Columns: Área, tópico ou subtópico (indented by level, the
 * health glyph and "aqui" after the name), Notas, and 7 dias (its header says what it counts on
 * hover). ↑↓ move between rows; a row's button selects it.
 */
export function MapTable({
  t,
  rows,
  selectedKey,
  compact = false,
  currentKey = null,
  growthColumn = true,
  footer,
  stickyHead = false,
  rootRow = null,
  onSelect
}: MapTableProps) {
  const showGrowth = growthColumn && !compact;
  // A head that stays: its own ground, and its rule as an inset line (a collapsed border would not move).
  const headCell = stickyHead
    ? cn(head, "sticky top-0 z-10 bg-background [box-shadow:inset_0_-1px_0_var(--border)]")
    : head;
  // One tab stop: the selected row, else the first; ↑↓ move between rows.
  const keys = [...(rootRow ? [rootRow.key] : []), ...rows.map((each) => each.key)];
  const stop = selectedKey !== null && keys.includes(selectedKey) ? selectedKey : (keys[0] ?? null);
  const onKeyDown = (event: KeyboardEvent<HTMLTableSectionElement>) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const buttons = [
      ...event.currentTarget.querySelectorAll<HTMLButtonElement>("button[data-row]")
    ];
    const at = buttons.indexOf(event.target as HTMLButtonElement);
    if (at < 0) return;
    const next = buttons[at + (event.key === "ArrowDown" ? 1 : -1)];
    if (!next) return;
    event.preventDefault();
    next.focus();
  };
  const row = (
    key: string,
    name: string,
    notes: number,
    grow: number,
    level: number,
    extra: { here?: boolean; health?: ArvTableRow["health"]; root?: boolean }
  ) => {
    const selected = key === selectedKey;
    return (
      <tr
        key={key}
        data-row-key={key}
        className={cn(
          "border-t border-border first:border-t-0",
          selected && selectedRow,
          focusRing
        )}
        {...(key === currentKey ? { "aria-current": "true" as const } : {})}
      >
        <td className="min-w-0 p-0">
          <button
            type="button"
            data-row={key}
            tabIndex={key === stop ? 0 : -1}
            aria-pressed={selected}
            className="flex w-full min-w-0 items-center gap-1.5 py-1.5 pr-2 text-left text-sm text-foreground outline-none hover:bg-surface-hover focus-ring-inset"
            style={{ paddingLeft: rowIndent(level) }}
            onClick={() => onSelect(key)}
          >
            <span
              data-row-name=""
              className={cn("min-w-0 [overflow-wrap:anywhere]", extra.root && "font-semibold")}
            >
              {name}
              <span className="sr-only">{`, ${t("map.shape.table.level", { values: { level: formatCount(t.locale, level + 1) } })}`}</span>
            </span>
            {extra.health && extra.health !== "good" ? (
              <HealthMark t={t} health={extra.health} short glyphOnly className="shrink-0" />
            ) : null}
            {extra.here ? (
              <span className="shrink-0 rounded-full bg-accent px-1.5 text-xs font-semibold text-accent-foreground">
                {t("map.chart.here")}
              </span>
            ) : null}
          </button>
        </td>
        <td className="px-2 py-1.5 text-right text-sm tabular-nums text-secondary-foreground">
          {formatCount(t.locale, notes)}
        </td>
        {showGrowth ? (
          <td className="px-2 py-1.5 text-right text-sm tabular-nums text-secondary-foreground">
            {growthText(t, grow)}
          </td>
        ) : null}
      </tr>
    );
  };
  return (
    <div className="grid min-w-0 gap-2">
      <table className="w-full min-w-0 table-fixed border-collapse" data-map-table="">
        <caption className="sr-only">{t("map.shape.table.caption")}</caption>
        <colgroup>
          <col />
          <col className="w-16" />
          {showGrowth ? <col className="w-16" /> : null}
        </colgroup>
        <thead>
          <tr className={stickyHead ? undefined : "border-b border-border"}>
            <th scope="col" className={cn(headCell, "text-left")}>
              {t("map.shape.table.name")}
            </th>
            <th scope="col" className={cn(headCell, "text-right")}>
              {t("map.shape.table.notes")}
            </th>
            {showGrowth ? (
              <th
                scope="col"
                className={cn(headCell, "text-right")}
                title={t("map.shape.table.growthTip")}
              >
                <abbr className="no-underline" title={t("map.shape.table.growthTip")}>
                  {t("map.shape.table.growth")}
                </abbr>
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody onKeyDown={onKeyDown}>
          {rootRow
            ? row(rootRow.key, rootRow.name, rootRow.notes, rootRow.grow, 0, { root: true })
            : null}
          {rows.map((each) =>
            row(each.key, each.name, each.notes, each.grow, each.level + (rootRow ? 1 : 0), {
              here: each.here,
              health: each.health
            })
          )}
        </tbody>
      </table>
      {footer ? <p className="m-0 text-xs text-muted-foreground">{footer}</p> : null}
    </div>
  );
}
