import { useId, type Ref } from "react";
import type { Translator } from "@app/i18n";

import { cn } from "../../../lib/cn";
import { formatCount } from "../headline";
import { SwatchBox, type HowToReadItem } from "../how-to-read";
import { delta } from "../scales";
import { changeWord, provenanceForms, blockName } from "./alluvial-copy";
import type { AlluvialModel, AlluvialRow } from "./alluvial-model";

/**
 * The alluvial's key and its table twin (F6 T215, design §5.5): "Como ler" draws every mark it
 * names (round 3), and "O que muda" holds every topic with the same numbers as the drawing (A4),
 * the folded ones too, and the provenance the compact forms leave to it.
 */

/** A ribbon swatch whose two edges are the "path" ribbon's dashed seq-3 lines. */
function SwatchPath() {
  return (
    <svg width={18} height={10} viewBox="0 0 18 10" className="block">
      <rect x={0} y={1} width={18} height={8} rx={1} style={{ fill: "var(--viz-flow-stay)" }} />
      <path
        d="M0 1.75h18M0 8.25h18"
        style={{ stroke: "var(--viz-seq-3)", strokeWidth: 1.5, strokeDasharray: "5 3" }}
      />
    </svg>
  );
}

/** The leaving block's hatch in the key: the same strokes and dashed outline as the rail. */
function SwatchLeaves() {
  const id = `${useId().replace(/[^a-zA-Z0-9_-]/gu, "")}-key-hatch`;
  return (
    <svg width={14} height={14} viewBox="0 0 14 14" className="block">
      <defs>
        <pattern
          id={id}
          width={4}
          height={4}
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(45)"
        >
          <rect width={4} height={4} style={{ fill: "var(--surface-raised)" }} />
          <line
            x1={0}
            y1={0}
            x2={0}
            y2={4}
            style={{ stroke: "var(--text-tertiary)", strokeWidth: 1.5 }}
          />
        </pattern>
      </defs>
      <rect
        x={0.5}
        y={0.5}
        width={13}
        height={13}
        style={{
          fill: `url(#${id})`,
          stroke: "var(--border-strong)",
          strokeDasharray: "3 2"
        }}
      />
    </svg>
  );
}

function SwatchNew() {
  return (
    <svg width={14} height={14} viewBox="0 0 14 14" className="block">
      <rect
        x={0.75}
        y={0.75}
        width={12.5}
        height={12.5}
        rx={1}
        style={{ fill: "var(--surface-selected)", stroke: "var(--accent)", strokeWidth: 1.5 }}
      />
    </svg>
  );
}

/** The key's items, those the drawing has: the scale, moved, stay, path, leaving and new. */
export function alluvialKeyItems(
  t: Translator,
  model: AlluvialModel,
  /** Two balanced lines (the compact card): the break falls at a separator, never in an item. */
  twoLines = false
): HowToReadItem[] {
  const has = (kind: string) => model.ribbons.some((ribbon) => ribbon.kind === kind);
  const renamedOnly = model.impact.relocated === 0;
  const items: HowToReadItem[] = [{ id: "height", text: t("inbox.structure.key.height") }];
  if (has("moved"))
    items.push({
      id: "moved",
      mark: <SwatchBox token="--viz-seq-3" width={18} height={10} />,
      text: t("inbox.structure.key.moved")
    });
  if (has("stay"))
    items.push({
      id: "stay",
      mark: <SwatchBox token="--viz-flow-stay" outlined width={18} height={10} />,
      text: t("inbox.structure.key.stay")
    });
  if (has("path"))
    items.push({
      id: "path",
      mark: <SwatchPath />,
      text: t(renamedOnly ? "inbox.structure.key.renamed" : "inbox.structure.key.path")
    });
  if (model.before.some((block) => block.kind === "leaves"))
    items.push({ id: "leaves", mark: <SwatchLeaves />, text: t("inbox.structure.key.leaves") });
  if (model.after.some((block) => block.kind === "new"))
    items.push({ id: "new", mark: <SwatchNew />, text: t("inbox.structure.key.new") });
  if (!twoLines || items.length < 4) return items;
  const half = Math.ceil(items.length / 2);
  return items.map((item, index) => (index === half ? { ...item, breakBefore: true } : item));
}

/**
 * "O que muda": one row per topic, in the drawing's order (the folded topics last), with its
 * notes before and after, the change as a signed number and, under the name, what happened to it in
 * words. A row selects its block (the selection is the chart's and the table's at once).
 */
export function AlluvialTable({
  t,
  model,
  selectedKey,
  onSelect,
  tableRef
}: {
  t: Translator;
  model: AlluvialModel;
  selectedKey: string | null;
  onSelect: (key: string | null) => void;
  tableRef?: Ref<HTMLTableElement>;
}) {
  const number = (value: number | null) => (value === null ? "–" : formatCount(t.locale, value));
  const selectedOf = (row: AlluvialRow) =>
    selectedKey !== null && row.blockKeys.includes(selectedKey);
  const fold = model.after.find((block) => block.kind === "fold") ?? null;
  return (
    <table
      ref={tableRef}
      tabIndex={-1}
      data-alluvial-table=""
      className="w-full border-collapse text-left text-xs focus-visible:outline-2 focus-visible:outline-accent"
    >
      <caption className="pb-2 text-left text-xs font-semibold text-secondary-foreground">
        {t("inbox.structure.table.caption")}
      </caption>
      <thead>
        <tr className="text-secondary-foreground">
          <th scope="col" className="py-1 pr-3 font-semibold">
            {t("inbox.structure.table.topic")}
          </th>
          <th scope="col" className="py-1 pr-3 text-right font-semibold">
            {t("inbox.structure.table.before")}
          </th>
          <th scope="col" className="py-1 pr-3 text-right font-semibold">
            {t("inbox.structure.table.after")}
          </th>
          <th
            scope="col"
            className="py-1 pr-2 text-right font-semibold"
            title={t("inbox.structure.heads.deltaDescription")}
          >
            {/* "Δ" to the eye; read as the chart's head says it, with what it counts (round 3). */}
            <span aria-hidden="true">{t("inbox.structure.table.delta")}</span>
            <span className="sr-only">
              {`${t("inbox.structure.heads.delta")}, ${t("inbox.structure.heads.deltaDescription")}`}
            </span>
          </th>
        </tr>
      </thead>
      <tbody>
        {model.rows.map((row) => {
          const selected = selectedOf(row);
          const target = row.blockKeys.at(-1) ?? null;
          const change = delta(row.delta, { locale: t.locale });
          const word = changeWord(t, row);
          const from = provenanceForms(t, row)[0];
          return (
            <tr
              key={row.key}
              data-selected={selected ? "" : undefined}
              className={cn(
                "border-t border-border align-top",
                selected && "bg-surface-selected [box-shadow:inset_3px_0_0_var(--accent)]"
              )}
            >
              <th scope="row" className="py-1.5 pr-3 pl-2 text-left font-normal">
                <button
                  type="button"
                  aria-pressed={selected}
                  disabled={target === null}
                  onClick={() => onSelect(selected ? null : target)}
                  className="cursor-pointer rounded-sm border-0 bg-transparent p-0 text-left text-sm font-medium text-foreground [overflow-wrap:break-word] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  {row.name}
                </button>
                <span className="block text-secondary-foreground">{word}</span>
                {/* An unchanged topic's provenance is its change word ("sem mudança"): said once. */}
                {from && from !== word ? (
                  <span className="block text-muted-foreground [text-wrap:pretty]">{from}</span>
                ) : null}
              </th>
              <td className="py-1.5 pr-3 text-right tabular-nums text-secondary-foreground">
                {number(row.before)}
              </td>
              <td className="py-1.5 pr-3 text-right tabular-nums text-foreground">
                {number(row.after)}
              </td>
              <td className="py-1.5 pr-2 text-right font-semibold tabular-nums text-foreground">
                {change.text}
              </td>
            </tr>
          );
        })}
        {model.hiddenSiblings.topics > 0 && fold ? (
          <tr className="border-t border-border align-top">
            <th
              scope="row"
              className="py-1.5 pr-3 pl-2 text-left font-normal text-secondary-foreground"
            >
              {blockName(t, { ...fold, topics: model.hiddenSiblings.topics })}
            </th>
            <td className="py-1.5 pr-3 text-right tabular-nums text-secondary-foreground">
              {formatCount(t.locale, model.hiddenSiblings.items)}
            </td>
            <td className="py-1.5 pr-3 text-right tabular-nums text-foreground">
              {formatCount(t.locale, model.hiddenSiblings.items)}
            </td>
            <td className="py-1.5 pr-2 text-right font-semibold tabular-nums text-foreground">0</td>
          </tr>
        ) : null}
      </tbody>
    </table>
  );
}
