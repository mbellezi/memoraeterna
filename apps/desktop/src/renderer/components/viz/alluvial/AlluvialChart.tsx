import { useId, useState, type ReactNode } from "react";

import { baselineOf, vizTextStyle } from "../font-metrics";
import { useChartCursor } from "../chart-cursor";
import { SvgFocusRing } from "../focus-ring";
import type { Box } from "../label-board";
import type { AlluvialLayout, LaidBlock, LaidLine, LaidRibbon } from "./alluvial-layout";

/**
 * The alluvial as SVG (F6 T215, design §5.5): the stay ribbons, the "path" ribbons with their
 * dashed seq-3 edges, the moved ribbons over them in `--viz-seq-3` with a 1 px edge of the sheet,
 * the rails (a leaving topic hatched with a dashed outline, a new one in the selected fill with the
 * accent's outline), the labels with their leaders and the Δ bars from a zero tick. One tab stop:
 * the arrows go through the blocks, "Antes" top to bottom then "Depois" (design §4.3); Enter or
 * Space selects, Esc clears. Hover and focus write the readout (`onActive`), never a card over the
 * drawing. The block under the pointer, the cursor or the selection draws its ribbons again over
 * the others with a strong edge, so where its notes go reads at once (no opacity, D6).
 */
export interface AlluvialChartProps {
  layout: AlluvialLayout;
  /** The figure's accessible name with the keys' help. */
  label: string;
  /** A block's accessible name (its sentence). */
  describe: (key: string) => string;
  /** A block's whole name, for the hover title of a cut one. */
  fullName: (key: string) => string;
  selectedKey: string | null;
  onSelect: (key: string | null) => void;
  /** Hover and focus: the block the readout says (null: back to the selection or nothing). */
  onActive: (key: string | null, via: "pointer" | "focus") => void;
  activeKey: string | null;
  /**
   * What the Δ column's head means ("notas a mais ou a menos depois da mudança"): the head's
   * accessible description and its hover title (round 3).
   */
  deltaDescription?: string;
}

const ink = (token: string) => `var(${token})`;
const headText = (line: LaidLine) => line.runs.map((run) => run.text).join("");

function TextLine({ line }: { line: LaidLine }) {
  const first = line.runs[0];
  if (!first) return null;
  const y = baselineOf(line.top, 16, first.font);
  return (
    <text
      x={line.x}
      y={Math.round(y * 10) / 10}
      textAnchor={line.anchor}
      style={{ ...vizTextStyle(first.font), fill: ink(first.ink) }}
    >
      {line.runs.map((run, index) => (
        <tspan
          key={index}
          style={{ ...vizTextStyle(run.font), fill: ink(run.ink), whiteSpace: "pre" }}
        >
          {run.text}
        </tspan>
      ))}
    </text>
  );
}

function Rail({ block, hatch }: { block: LaidBlock; hatch: string }) {
  const { x, y, width, drawn } = block;
  if (block.kind === "leaves")
    return (
      <rect
        x={x + 0.5}
        y={y + 0.5}
        width={width - 1}
        height={Math.max(1, drawn - 1)}
        style={{
          // Under 6 px the hatch reads as noise: the dashed outline alone says "leaves" there.
          fill: drawn < 6 ? ink("--surface-raised") : `url(#${hatch})`,
          stroke: ink("--border-strong"),
          strokeWidth: 1,
          strokeDasharray: "3 2"
        }}
      />
    );
  if (block.kind === "new")
    return (
      <rect
        x={x + 0.75}
        y={y + 0.75}
        width={width - 1.5}
        height={Math.max(1, drawn - 1.5)}
        rx={1}
        style={{ fill: ink("--surface-selected"), stroke: ink("--accent"), strokeWidth: 1.5 }}
      />
    );
  if (block.kind === "none")
    return (
      <rect
        x={x + 0.5}
        y={y + 0.5}
        width={width - 1}
        height={Math.max(1, drawn - 1)}
        style={{
          fill: ink("--surface-raised"),
          stroke: ink("--border-strong"),
          strokeWidth: 1,
          strokeDasharray: "3 2"
        }}
      />
    );
  return (
    <rect
      x={x}
      y={y}
      width={width}
      height={drawn}
      rx={1}
      data-contrast-mark="rail"
      style={{ fill: ink("--border-strong") }}
    />
  );
}

function Ribbon({ ribbon, strong = false }: { ribbon: LaidRibbon; strong?: boolean }) {
  const fill = ribbon.kind === "moved" ? ink("--viz-seq-3") : ink("--viz-flow-stay");
  // Lit: its fill again and its two curves in the primary text colour; never the ends, which
  // would draw a bright line along the rails.
  if (strong)
    return (
      <g data-ribbon={ribbon.kind} data-lit="">
        <path d={ribbon.d} style={{ fill }} />
        <path
          d={ribbon.outline}
          style={{ fill: "none", stroke: ink("--text-primary"), strokeWidth: 1.5 }}
        />
      </g>
    );
  const edge = ribbon.kind === "moved" ? { stroke: ink("--surface-raised"), strokeWidth: 1 } : {};
  return (
    <g data-ribbon={ribbon.kind}>
      <path d={ribbon.d} style={{ fill, ...edge }} />
      {/* The stay fill is a ground (1.4:1 on the card): a hairline in the leader's ink draws its
          two curves, the quietest line of the chart (about 2.6:1 on the card), so a staying ribbon
          is seen and recedes behind the moved notes (round 3). */}
      {ribbon.kind === "stay" ? (
        <path
          d={ribbon.outline}
          style={{ fill: "none", stroke: ink("--viz-leader"), strokeWidth: 1 }}
        />
      ) : null}
      {ribbon.edges ? (
        <path
          d={ribbon.edges}
          style={{
            fill: "none",
            stroke: ink("--viz-seq-3"),
            strokeWidth: 1.5,
            strokeDasharray: "5 3"
          }}
        />
      ) : null}
    </g>
  );
}

const rect = (box: Box, rx = 0) => ({
  x: box.x0,
  y: box.y0,
  width: Math.round((box.x1 - box.x0) * 10) / 10,
  height: Math.round((box.y1 - box.y0) * 10) / 10,
  rx
});

export function AlluvialChart({
  layout,
  label,
  describe,
  fullName,
  selectedKey,
  onSelect,
  onActive,
  activeKey,
  deltaDescription
}: AlluvialChartProps) {
  const hatch = `${useId().replace(/[^a-zA-Z0-9_-]/gu, "")}-hatch`;
  // The layout lays the heads out as before, after and, with a Δ column, the Δ head third.
  const deltaHead = layout.deltaAxis && layout.heads.length >= 3 ? 2 : null;
  const cursor = useChartCursor({
    ids: layout.order,
    onSelect: (key) => onSelect(key === selectedKey ? null : key),
    onClear: () => onSelect(null),
    onFocus: (key) => onActive(key, "focus"),
    canClear: selectedKey !== null
  });
  const lit = activeKey ?? selectedKey;
  const litRibbons = lit
    ? layout.ribbons.filter((ribbon) => ribbon.from === lit || ribbon.to === lit)
    : [];
  // The ring marks the cursor while the chart has the focus (the keyboard's place), never after.
  const [focused, setFocused] = useState(false);
  const ringOf =
    focused && cursor.activeId ? layout.blocks.find((b) => b.key === cursor.activeId) : null;
  const selected = selectedKey ? layout.blocks.find((b) => b.key === selectedKey) : null;
  const marks: ReactNode[] = [];
  for (const block of layout.blocks) {
    if (block.leader)
      marks.push(
        <path
          key={`leader:${block.key}`}
          d={block.leader}
          style={{ fill: "none", stroke: ink("--text-tertiary"), strokeWidth: 1 }}
        />
      );
    if (block.delta) {
      const { tick, bar } = block.delta;
      if (tick)
        marks.push(
          <line
            key={`tick:${block.key}`}
            x1={tick.x}
            x2={tick.x}
            y1={tick.y0}
            y2={tick.y1}
            style={{ stroke: ink("--text-tertiary"), strokeWidth: 1 }}
          />
        );
      if (bar)
        marks.push(
          <rect
            key={`bar:${block.key}`}
            x={bar.x}
            y={bar.y}
            width={bar.width}
            height={bar.height}
            rx={1}
            data-contrast-mark="delta-bar"
            style={{ fill: ink(bar.token) }}
          />
        );
    }
  }
  return (
    <svg
      width={layout.width}
      height={layout.height}
      viewBox={`0 0 ${layout.width} ${layout.height}`}
      role="group"
      aria-label={label}
      data-alluvial={layout.form}
      data-contrast-drawing=""
      data-full-window-first=""
      className="block overflow-visible"
      onPointerLeave={() => onActive(null, "pointer")}
      onFocus={() => setFocused(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setFocused(false);
          onActive(null, "focus");
        }
      }}
    >
      <defs>
        <pattern
          id={hatch}
          width={4}
          height={4}
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(45)"
        >
          <rect width={4} height={4} style={{ fill: ink("--surface-raised") }} />
          <line
            x1={0}
            y1={0}
            x2={0}
            y2={4}
            style={{ stroke: ink("--text-tertiary"), strokeWidth: 1.5 }}
          />
        </pattern>
      </defs>
      {/* The selection: the sheet's selected tint behind the label and rail, the accent's bar. */}
      {selected ? (
        <g aria-hidden="true" data-selection="">
          <rect {...rect(selected.ring, 4)} style={{ fill: ink("--surface-selected") }} />
          <rect
            x={selected.ring.x0}
            y={selected.ring.y0}
            width={3}
            height={Math.round((selected.ring.y1 - selected.ring.y0) * 10) / 10}
            rx={1.5}
            style={{ fill: ink("--accent") }}
          />
        </g>
      ) : null}
      <g aria-hidden="true">
        {layout.ribbons.map((ribbon) => (
          <Ribbon key={ribbon.key} ribbon={ribbon} />
        ))}
        {litRibbons.map((ribbon) => (
          <Ribbon key={`lit:${ribbon.key}`} ribbon={ribbon} strong />
        ))}
        {marks}
        {layout.heads.map((line, index) =>
          index === deltaHead ? null : <TextLine key={`head:${index}`} line={line} />
        )}
      </g>
      {/* The Δ column's head is read: its name and what it counts ("Variação de notas, notas a mais
          ou a menos depois da mudança"); the hover shows the same words. */}
      {deltaHead !== null && layout.heads[deltaHead] ? (
        <g
          role="note"
          aria-label={[headText(layout.heads[deltaHead]), deltaDescription]
            .filter(Boolean)
            .join(", ")}
          data-alluvial-delta-head=""
        >
          {deltaDescription ? <title>{deltaDescription}</title> : null}
          <TextLine line={layout.heads[deltaHead]} />
        </g>
      ) : null}
      {layout.blocks.map((block) => {
        const props = cursor.itemProps(block.key);
        return (
          <g
            key={block.key}
            {...props}
            role="button"
            aria-label={describe(block.key)}
            aria-pressed={block.key === selectedKey}
            data-block={block.kind}
            data-side={block.side}
            className="cursor-pointer outline-none"
            onClick={() => onSelect(block.key === selectedKey ? null : block.key)}
            onPointerEnter={() => onActive(block.key, "pointer")}
          >
            {block.cut ? <title>{fullName(block.key)}</title> : null}
            {block.hits.map((hit, index) => (
              <rect
                key={index}
                {...rect(hit)}
                style={{ fill: "none", pointerEvents: "all" }}
                data-hit=""
              />
            ))}
            <Rail block={block} hatch={hatch} />
            {block.lines.map((line, index) => (
              <TextLine key={index} line={line} />
            ))}
            {block.delta ? <TextLine line={block.delta.number} /> : null}
          </g>
        );
      })}
      {ringOf ? <SvgFocusRing shape={{ kind: "rect", ...rect(ringOf.ring, 4) }} /> : null}
    </svg>
  );
}
