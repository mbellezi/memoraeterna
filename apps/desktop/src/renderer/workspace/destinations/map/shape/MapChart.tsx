import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent
} from "react";

import {
  baselineOf,
  cell,
  round1,
  SvgFocusRing,
  vizTextStyle,
  type VizFont
} from "../../../../components/viz";
import {
  arvorePad,
  arvorePillFont,
  arvoreMove,
  cellStepOf,
  type ArvInk,
  type ArvLayout,
  type ArvLine,
  type ArvPart
} from "./map-icicle";

/**
 * The Árvore's drawing (F6 D9, design §5.2): an SVG of the laid-out parts (`layoutArvore`). Every
 * word was fitted from the committed metrics table before it is drawn here, so the drawing adds no
 * text of its own and two renders of one layout are one picture. Fills are `--viz-cell-0/1/2`, the
 * step of each part's own share of notes that arrived in 7 days; the direct notes are a dashed
 * `--text-secondary` outline; the selected part a 2 px `--accent` inset; the way to where the person
 * was a 3 px `--accent` bar and the "aqui" pill; a warning the ⚠ in `--state-warning`.
 *
 * One tab stop: the arrows move along the structure (↑↓ siblings, → first child, ← parent, Home and
 * End), Space or a click selects, Enter opens a branch. Hover and focus write the readout (through
 * `onHover`); the frame's live region speaks focus and selection (`onFocusPart`).
 */
export interface MapChartProps {
  layout: ArvLayout;
  /** The chart's accessible name and its "how to move" sentence. */
  label: string;
  /** The column heads ("Áreas · 5"), one per column drawn. */
  heads: readonly string[];
  /** The ruler's head ("notas"). */
  rulerHead: string;
  /** The accessible name of each focusable part. */
  partLabel: (part: ArvPart) => string;
  /** The full name of a part, shown on hover when it was cut. */
  partTitle: (part: ArvPart) => string;
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** Enter on a row with children: open it alone. */
  onOpen: (id: string) => void;
  /** Pointer over a part, or off the chart (null). */
  onHover: (id: string | null) => void;
  /** The keyboard cursor moved to a part. */
  onFocusPart: (id: string) => void;
}

const inkToken: Readonly<Record<ArvInk, string>> = {
  primary: "--text-primary",
  secondary: "--text-secondary",
  tertiary: "--text-tertiary"
};

const headFont: VizFont = { family: "ui", size: 12, weight: 500 };
const tickFont: VizFont = { family: "ui", size: 11, weight: 400 };

function Line({ line }: { line: ArvLine }) {
  const font = line.runs[0]?.font;
  if (!font) return null;
  return (
    <text
      x={line.x}
      y={round1(baselineOf(line.top, line.lh, font))}
      textAnchor={line.anchor}
      data-w={round1(line.width)}
    >
      {line.runs.map((run, index) => (
        <tspan key={index} style={{ ...vizTextStyle(run.font), fill: `var(${inkToken[run.ink]})` }}>
          {run.text}
        </tspan>
      ))}
    </text>
  );
}

/** The ⚠ of a part with a warning: a triangle and its "!" in `--state-warning`. */
function WarnMark({ x, y, w }: { x: number; y: number; w: number }) {
  const h = w * 0.9;
  const top = y + (w - h) / 2;
  const cx = x + w / 2;
  return (
    <g aria-hidden="true" data-mark="warn" style={{ color: "var(--state-warning)" }}>
      <path
        d={`M${round1(cx)} ${round1(top + 0.8)} L${round1(x + w - 0.6)} ${round1(top + h - 0.6)} L${round1(x + 0.6)} ${round1(top + h - 0.6)} Z`}
        style={{ fill: "none", stroke: "currentColor", strokeWidth: 1.4, strokeLinejoin: "round" }}
      />
      <path
        d={`M${round1(cx)} ${round1(top + h * 0.38)} V${round1(top + h * 0.66)}`}
        style={{ stroke: "currentColor", strokeWidth: 1.4, strokeLinecap: "round" }}
      />
      <circle
        cx={round1(cx)}
        cy={round1(top + h * 0.8)}
        r={0.85}
        style={{ fill: "currentColor" }}
      />
    </g>
  );
}

function AquiPill({
  x,
  y,
  w,
  h,
  text
}: {
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
}) {
  return (
    <g aria-hidden="true" data-mark="aqui">
      <rect x={x} y={y} width={w} height={h} rx={h / 2} style={{ fill: "var(--accent)" }} />
      <text
        x={round1(x + w / 2)}
        y={round1(baselineOf(y, h, arvorePillFont))}
        textAnchor="middle"
        style={{ ...vizTextStyle(arvorePillFont), fill: "var(--text-on-solid)" }}
      >
        {text}
      </text>
    </g>
  );
}

/** Where a part sits in the tree, for a screen reader: level, place among its siblings, open or not. */
interface PartAria {
  level: number;
  setsize: number;
  posinset: number;
  expanded: boolean | null;
}

/**
 * Under a row whose subtopics are not drawn (the hoisted view's other topics), a 6 px strip split by
 * its subtopics' notes, each filled with its own step: the row's inside at a glance (round 2, §3 b).
 */
function SubtopicStrip({ part }: { part: ArvPart }) {
  const node = part.node;
  if (part.kind !== "row" || !node || part.folded === 0) return null;
  const kids = node.children.filter((child) => child.kind === "topic" && child.notes > 0);
  const bottom = Math.max(part.y, ...part.lines.map((line) => line.top + line.lh));
  const y = part.y + part.h - 9;
  if (kids.length < 2 || y - bottom < 2) return null;
  const x0 = part.x + arvorePad;
  const width = part.w - 2 * arvorePad;
  const total = kids.reduce((sum, child) => sum + child.notes, 0);
  const starts = kids.map(
    (_, index) =>
      x0 + (kids.slice(0, index).reduce((sum, child) => sum + child.notes, 0) / total) * width
  );
  return (
    <g aria-hidden="true" data-mark="strip">
      {kids.map((child, index) => {
        const w = (child.notes / total) * width;
        const x = starts[index]!;
        if (w < 2) return null;
        return (
          <rect
            key={child.key}
            x={round1(x)}
            y={round1(y)}
            width={round1(Math.max(1, w - 1))}
            height={6}
            style={{
              fill: `var(${cell(cellStepOf(child.grow, child.notes))})`,
              // Outlined: a no-growth segment has the block's own fill, so its edge is what shows.
              stroke: "var(--border-strong)",
              strokeWidth: 1
            }}
          />
        );
      })}
    </g>
  );
}

function Part({
  part,
  here,
  focusable,
  focused,
  label,
  title,
  aria,
  selected
}: {
  part: ArvPart;
  here: string;
  focusable: boolean;
  focused: boolean;
  label: string;
  title: string;
  aria: PartAria | undefined;
  selected: boolean;
}) {
  const direct = part.kind === "direct";
  return (
    <g
      data-part={part.id}
      data-kind={part.kind}
      data-step={part.step}
      {...(selected ? { "data-selected": "" } : {})}
      {...(part.here ? { "data-here": "" } : {})}
      {...(focusable
        ? {
            role: "treeitem",
            "aria-label": label,
            "aria-selected": selected,
            ...(aria
              ? {
                  "aria-level": aria.level,
                  "aria-setsize": aria.setsize,
                  "aria-posinset": aria.posinset,
                  ...(aria.expanded === null ? {} : { "aria-expanded": aria.expanded })
                }
              : {}),
            tabIndex: focused ? 0 : -1
          }
        : { "aria-hidden": true })}
      className={focusable ? "group cursor-pointer outline-none" : undefined}
    >
      {part.cut ? <title>{title}</title> : null}
      <rect
        x={part.x}
        y={part.y}
        width={part.w}
        height={part.h}
        rx={3}
        // A 1 px edge, so two blocks of one step never read as one (light mode above all); under
        // the pointer it darkens, the part the readout now describes.
        className={
          direct ? undefined : "[stroke:var(--thread)] group-hover:[stroke:var(--text-secondary)]"
        }
        style={{ fill: `var(${cell(part.step)})`, strokeWidth: direct ? 0 : 1 }}
      />
      <SubtopicStrip part={part} />
      {direct ? (
        <rect
          x={round1(part.x + 0.5)}
          y={round1(part.y + 0.5)}
          width={round1(Math.max(0, part.w - 1))}
          height={round1(Math.max(0, part.h - 1))}
          rx={2.5}
          style={{
            fill: "none",
            stroke: "var(--text-secondary)",
            strokeWidth: 1,
            strokeDasharray: "4 3"
          }}
        />
      ) : null}
      {part.path ? (
        <rect
          x={part.x}
          y={part.y}
          width={3}
          height={part.h}
          style={{ fill: "var(--accent)" }}
          data-mark="path"
        />
      ) : null}
      {selected ? (
        <rect
          x={round1(part.x + 1)}
          y={round1(part.y + 1)}
          width={round1(Math.max(0, part.w - 2))}
          height={round1(Math.max(0, part.h - 2))}
          rx={2}
          style={{ fill: "none", stroke: "var(--accent)", strokeWidth: 2 }}
          data-mark="selected"
        />
      ) : null}
      {part.lines.map((line, index) => (
        <Line key={index} line={line} />
      ))}
      {part.plus ? <Line line={part.plus} /> : null}
      {part.marks.map((mark, index) =>
        mark.kind === "warn" ? (
          <WarnMark key={index} x={mark.x} y={mark.y} w={mark.w} />
        ) : (
          <AquiPill key={index} x={mark.x} y={mark.y} w={mark.w} h={mark.h} text={here} />
        )
      )}
    </g>
  );
}

export function MapChart({
  layout,
  label,
  heads,
  rulerHead,
  partLabel,
  partTitle,
  selectedId,
  onSelect,
  onOpen,
  onHover,
  onFocusPart,
  here
}: MapChartProps & { here: string }) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const first = layout.order[0] ?? null;
  const [cursor, setCursor] = useState<string | null>(null);
  const [ring, setRing] = useState(false);
  const current =
    cursor !== null && layout.byId.has(cursor)
      ? cursor
      : selectedId !== null && layout.byId.has(selectedId) && layout.order.includes(selectedId)
        ? selectedId
        : first;

  // The drift between each measured line and its drawn width (the screens tool reads it).
  useLayoutEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    let drift = 0;
    for (const text of svg.querySelectorAll<SVGTextElement>("text[data-w]")) {
      const measured = Number(text.dataset.w);
      const drawn =
        typeof text.getComputedTextLength === "function" ? text.getComputedTextLength() : 0;
      if (drawn > 0) drift = Math.max(drift, drawn - measured);
    }
    svg.setAttribute("data-label-drift-px", String(round1(Math.max(0, drift))));
  }, [layout]);

  // B2: a new layout (Enter opened a part, Esc went back, a zoom read arrived, the band's button)
  // drops the old cursor and ring; when the focus was in the chart, or fell to the page because its
  // part is gone, it moves to the new current part, so Esc and the arrows keep working.
  const hadFocus = useRef(false);
  const shownLayout = useRef(layout);
  useLayoutEffect(() => {
    if (shownLayout.current === layout) return;
    shownLayout.current = layout;
    setCursor(null);
    setRing(false);
    const svg = svgRef.current;
    if (!svg || !hadFocus.current) return;
    const active = document.activeElement;
    if (active !== null && active !== document.body && !svg.contains(active)) return;
    const target =
      selectedId !== null && layout.order.includes(selectedId) ? selectedId : layout.order[0];
    if (target) svg.querySelector<SVGGElement>(`[data-part="${CSS.escape(target)}"]`)?.focus();
  }, [layout, selectedId]);

  const aria = useMemo(() => {
    const byParent = new Map<string | null, ArvPart[]>();
    const focusable = layout.parts.filter((part) => part.kind !== "direct");
    for (const part of focusable) {
      const list = byParent.get(part.parentId);
      if (list) list.push(part);
      else byParent.set(part.parentId, [part]);
    }
    const out = new Map<string, PartAria>();
    for (const part of focusable) {
      const siblings = byParent.get(part.parentId)!;
      const drawnKids = byParent.has(part.id);
      const hasKids = part.node?.children.some((child) => child.kind === "topic") ?? false;
      out.set(part.id, {
        level: part.column + 1,
        setsize: siblings.length,
        posinset: siblings.indexOf(part) + 1,
        expanded: drawnKids ? true : hasKids ? false : null
      });
    }
    return out;
  }, [layout]);

  const moveTo = (id: string) => {
    setCursor(id);
    setRing(true);
    onFocusPart(id);
    svgRef.current?.querySelector<SVGGElement>(`[data-part="${CSS.escape(id)}"]`)?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<SVGSVGElement>) => {
    if (current === null) return;
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === "Enter") {
      event.preventDefault();
      onOpen(current);
      return;
    }
    if (event.key === " ") {
      event.preventDefault();
      onSelect(current);
      return;
    }
    const next = arvoreMove(layout, current, event.key);
    if (next === null) return;
    event.preventDefault();
    moveTo(next);
  };

  const partAt = (event: ReactPointerEvent<SVGSVGElement>) =>
    (event.target as Element).closest<SVGGElement>("[data-part]")?.dataset.part ?? null;

  const focusedPart = current !== null && ring ? layout.byId.get(current) : undefined;
  const height = Math.ceil(layout.y1 + 2);
  const used = layout.columns.filter((column) => column.used);
  return (
    <svg
      ref={svgRef}
      role="tree"
      aria-label={label}
      width={layout.x1}
      height={height}
      viewBox={`0 0 ${layout.x1} ${height}`}
      className="block max-w-full select-none"
      data-arvore=""
      data-area-size={layout.areaSize}
      onKeyDown={onKeyDown}
      onFocus={(event) => {
        hadFocus.current = true;
        const id = (event.target as Element).closest<SVGGElement>("[data-part]")?.dataset.part;
        if (id && id !== current) setCursor(id);
        // The ring shows for the keyboard only (focus-visible), never after a click.
        setRing((event.target as Element).matches(":focus-visible"));
      }}
      onBlur={(event) => {
        const next = event.relatedTarget as Node | null;
        if (!svgRef.current?.contains(next)) setRing(false);
        // Focus that went elsewhere on purpose stays there; a part that vanished drops it to null.
        if (next !== null && !svgRef.current?.contains(next)) hadFocus.current = false;
      }}
      onPointerMove={(event) => onHover(partAt(event))}
      onPointerLeave={() => onHover(null)}
      onClick={(event) => {
        const id = (event.target as Element).closest<SVGGElement>("[data-part]")?.dataset.part;
        if (!id || layout.byId.get(id)?.kind === "direct") return;
        setCursor(id);
        onSelect(id);
      }}
    >
      <g aria-hidden="true" data-heads="">
        {used.map((column, index) => (
          <text
            key={column.x}
            x={round1(column.x + 10)}
            y={round1(baselineOf(2, 16, headFont))}
            style={{ ...vizTextStyle(headFont), fill: "var(--text-secondary)" }}
          >
            {heads[index] ?? ""}
          </text>
        ))}
        <text
          x={round1(layout.x0 - 12)}
          y={round1(baselineOf(2, 16, headFont))}
          textAnchor="end"
          style={{ ...vizTextStyle(headFont), fill: "var(--text-tertiary)" }}
        >
          {rulerHead}
        </text>
      </g>
      <g aria-hidden="true" data-ruler="">
        <line
          x1={layout.x0 - 6}
          x2={layout.x0 - 6}
          y1={layout.y0}
          y2={layout.y1}
          style={{ stroke: "var(--border-strong)", strokeWidth: 1 }}
        />
        {layout.ticks.map((tick, index) => (
          <g key={index}>
            <line
              x1={tick.major ? layout.x0 - 11 : layout.x0 - 9}
              x2={layout.x0 - 6}
              y1={tick.y + 0.5}
              y2={tick.y + 0.5}
              style={{ stroke: "var(--border-strong)", strokeWidth: 1 }}
            />
            {tick.label ? (
              <text
                x={layout.x0 - 14}
                y={round1(
                  baselineOf(
                    Math.min(Math.max(tick.y - 8, layout.y0 - 2), layout.y1 - 14),
                    16,
                    tickFont
                  )
                )}
                textAnchor="end"
                style={{ ...vizTextStyle(tickFont), fill: "var(--text-tertiary)" }}
              >
                {tick.label}
              </text>
            ) : null}
          </g>
        ))}
      </g>
      <g role="group" data-parts="">
        {layout.parts.map((part) => (
          <Part
            key={part.id}
            part={part}
            here={here}
            focusable={part.kind !== "direct"}
            focused={part.id === current}
            label={partLabel(part)}
            title={partTitle(part)}
            aria={aria.get(part.id)}
            selected={part.id === selectedId}
          />
        ))}
      </g>
      {focusedPart ? (
        <SvgFocusRing
          shape={{
            kind: "rect",
            x: focusedPart.x,
            y: focusedPart.y,
            width: focusedPart.w,
            height: focusedPart.h,
            rx: 3
          }}
        />
      ) : null}
    </svg>
  );
}
