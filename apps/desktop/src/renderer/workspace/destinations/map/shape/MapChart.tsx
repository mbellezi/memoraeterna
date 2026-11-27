import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent
} from "react";

import { Tooltip } from "../../../../components/ui/tooltip";
import {
  baselineOf,
  cell,
  round1,
  SvgFocusRing,
  vizTextStyle,
  type VizFont
} from "../../../../components/viz";
import {
  arvorePillFont,
  arvoreMove,
  arvoreStripBottom,
  arvoreStripHeight,
  arvoreStripInset,
  arvoreStripTrack,
  stripSegments,
  tipSideOf,
  type TipSide,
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
 * `--text-secondary` outline; the selected part a 2 px `--accent` inset line with a
 * `--surface-selected` tint inside it (the fill keeps its step); the keyboard's focus a 2 px ring
 * outside the block with a gap; the way to where the person was a 3 px `--accent` bar and the "aqui"
 * pill; a warning the ⚠ in `--state-warning`.
 *
 * One tab stop: the arrows move along the structure (↑↓ siblings, → first child, ← parent, Home and
 * End), Space or a click selects, Enter opens a branch. Hover never writes the readout (round 3,
 * §3): it darkens the block's edge, and a roll shows its members in the app's tooltip.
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
  /** A roll's tooltip: one member a line, its count and "+N" ("Replicações de Ebbinghaus 11 +2"). */
  rollTip: (part: ArvPart) => readonly string[];
  /** Where the person was: its segment of a subtopic strip is outlined. */
  originKey: string | null;
  /**
   * Asked when a new layout is drawn (or the chart mounts): true when the person's last keyboard
   * action changed the view and the focus should land on the new current part (S9, a server zoom
   * remounts the chart).
   */
  takeFocus: () => boolean;
  /**
   * When the fill scale has one step (T233 round 3): each part's group colour (`--graph-topic-*`),
   * or null for a part no one group holds. The blocks then take the neutral fill and a 6 px bar of
   * their group's colour on the left edge; the strips' segments take it too.
   */
  hueOf?: ((part: ArvPart) => string | null) | undefined;
}

const inkToken: Readonly<Record<ArvInk, string>> = {
  primary: "--text-primary",
  secondary: "--text-secondary",
  tertiary: "--text-tertiary"
};

/** The group-colour bar of the one-step state: 6 px, inside the 10 px the words keep from the edge. */
const arvoreHueBar = 6;

const headFont: VizFont = { family: "ui", size: 12, weight: 500 };
const tickFont: VizFont = { family: "ui", size: 11, weight: 400 };

function Line({ line }: { line: ArvLine }) {
  const font = line.runs[0]?.font;
  if (!font) return null;
  return (
    <>
      <text
        x={line.x}
        y={round1(baselineOf(line.top, line.lh, font))}
        textAnchor={line.anchor}
        data-w={round1(line.width)}
      >
        {line.runs.map((run, index) => (
          <tspan
            key={index}
            style={{ ...vizTextStyle(run.font), fill: `var(${inkToken[run.ink]})` }}
          >
            {run.text}
          </tspan>
        ))}
      </text>
      {/* Inline direct notes: the dashed mini-swatch in the room the words kept for it. */}
      {(line.swatches ?? []).map((x, index) => (
        <rect
          key={`s${index}`}
          aria-hidden="true"
          data-mark="direct-swatch"
          x={round1(x + 2)}
          y={round1(line.top + (line.lh - 8) / 2)}
          width={10}
          height={8}
          rx={1.5}
          style={{
            fill: "none",
            stroke: "var(--text-secondary)",
            strokeWidth: 1,
            strokeDasharray: "2.5 1.5"
          }}
        />
      ))}
    </>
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
 * On a folded row 24 px or taller, a strip of its subtopics (round 6, §1): an 8 px track in
 * `--surface-canvas` across the strip's width, 8 px inside the row's sides and 4 px above its
 * bottom, and in it one 6 px segment per subtopic, its width by its notes, its fill by its own step
 * (`--viz-cell-1/2`; a subtopic with no growth `--thread`, since `--viz-cell-0` is under 1.25:1 on
 * the track), 2 px apart, no stroke anywhere. Segments narrower than 4 px merge into one tail; the
 * origin's segment is never merged (at least 4 px, filled in `--accent`).
 */
function SubtopicStrip({
  part,
  originKey,
  hue
}: {
  part: ArvPart;
  originKey: string | null;
  hue: string | null;
}) {
  const segments = stripSegments(part, originKey);
  if (segments.length === 0) return null;
  const top = part.y + part.h - arvoreStripBottom - arvoreStripTrack;
  const inner = top + (arvoreStripTrack - arvoreStripHeight) / 2;
  return (
    <g aria-hidden="true" data-mark="strip">
      <rect
        x={round1(part.x + arvoreStripInset)}
        y={round1(top)}
        width={round1(Math.max(0, part.w - 2 * arvoreStripInset))}
        height={arvoreStripTrack}
        rx={2}
        data-part-track=""
        style={{ fill: "var(--surface-canvas)" }}
      />
      {segments.map((segment) =>
        segment.w < 0.5 ? null : (
          <rect
            key={segment.key}
            x={round1(segment.x)}
            y={round1(inner)}
            width={round1(segment.w)}
            height={arvoreStripHeight}
            rx={1}
            data-step={segment.step}
            {...(segment.origin ? { "data-origin": "" } : {})}
            style={{
              fill: segment.origin
                ? "var(--accent)"
                : hue
                  ? `var(${hue})`
                  : segment.step === 0
                    ? "var(--thread)"
                    : `var(${cell(segment.step)})`
            }}
          />
        )
      )}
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
  selected,
  originKey,
  tip,
  tipSide,
  hovered,
  hue
}: {
  part: ArvPart;
  here: string;
  focusable: boolean;
  focused: boolean;
  label: string;
  title: string;
  aria: PartAria | undefined;
  selected: boolean;
  originKey: string | null;
  /** A roll's tooltip words; shown while the pointer is on it. */
  tip: readonly string[] | null;
  /** Where the tooltip opens: below the roll, else above, never over a protected cell. */
  tipSide: { side: TipSide; fixed: boolean };
  hovered: boolean;
  /** The part's group colour in the one-step state (null: the fill scale's step). */
  hue: string | null | undefined;
}) {
  const direct = part.kind === "direct";
  // One step everywhere: the fill says nothing, so every block takes the neutral step and its
  // group's colour is the bar on its left edge (T233 round 3).
  const fill = hue === undefined ? cell(part.step) : cell(0);
  const block = (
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
        style={{ fill: `var(${fill})`, strokeWidth: direct ? 0 : 1 }}
      />
      {hue ? (
        <rect
          x={part.x}
          y={part.y}
          width={arvoreHueBar}
          height={part.h}
          data-mark="hue"
          data-hue={hue}
          style={{ fill: `var(${hue})` }}
        />
      ) : null}
      <SubtopicStrip part={part} originKey={originKey} hue={hue ?? null} />
      {direct ? (
        <rect
          x={round1(part.x + 0.5)}
          y={round1(part.y + 0.5)}
          width={round1(Math.max(0, part.w - 1))}
          height={round1(Math.max(0, part.h - 1))}
          rx={2.5}
          data-contrast-mark="direct-outline"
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
          data-contrast-mark="path-bar"
          data-mark="path"
        />
      ) : null}
      {selected ? (
        <g data-mark="selected">
          {/* The tint inside the line: the block's fill keeps its step, so the colour still reads. */}
          <rect
            x={round1(part.x + 3)}
            y={round1(part.y + 3)}
            width={round1(Math.max(0, part.w - 6))}
            height={round1(Math.max(0, part.h - 6))}
            rx={1}
            style={{ fill: "none", stroke: "var(--surface-selected)", strokeWidth: 2 }}
          />
          <rect
            x={round1(part.x + 1)}
            y={round1(part.y + 1)}
            width={round1(Math.max(0, part.w - 2))}
            height={round1(Math.max(0, part.h - 2))}
            rx={2}
            data-contrast-mark="selected-inset"
            style={{ fill: "none", stroke: "var(--accent)", strokeWidth: 2 }}
          />
        </g>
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
  if (tip === null) return block;
  // The app's tooltip, opened by the pointer on the roll (never by the keyboard's focus: the
  // part's label says the same).
  return (
    <Tooltip
      label={
        <span className="grid gap-0.5" data-roll-tip="">
          {tip.map((each, index) => (
            <span key={index} className="tabular-nums">
              {each}
            </span>
          ))}
        </span>
      }
      side={tipSide.side}
      align="start"
      // A side chosen inside the drawing stays there: a flip could land on a protected cell.
      avoidCollisions={!tipSide.fixed}
      tone="raised"
      open={hovered}
    >
      {block}
    </Tooltip>
  );
}

/** Whether the focus is the keyboard's (a page without the selector says no). */
function focusVisible(element: Element): boolean {
  try {
    return element.matches(":focus-visible");
  } catch {
    return false;
  }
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
  rollTip,
  originKey,
  takeFocus,
  here,
  hueOf
}: MapChartProps & { here: string }) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const first = layout.order[0] ?? null;
  const [cursor, setCursor] = useState<string | null>(null);
  const [ring, setRing] = useState(false);
  const [hoverId, setHoverId] = useState<string | null>(null);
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
  // A focus moved by code never scrolls the page (round 3, §3).
  const focusPart = (id: string) =>
    svgRef.current
      ?.querySelector<SVGGElement>(`[data-part="${CSS.escape(id)}"]`)
      ?.focus({ preventScroll: true });
  const hadFocus = useRef(false);
  const shownLayout = useRef<ArvLayout | null>(null);
  useLayoutEffect(() => {
    if (shownLayout.current === layout) return;
    const mounted = shownLayout.current === null;
    shownLayout.current = layout;
    if (!mounted) {
      setCursor(null);
      setRing(false);
    }
    const svg = svgRef.current;
    // The view's intent (a keyboard action changed the view: Enter, Esc, a zoom read that remounts
    // the chart) or focus that was in the chart and fell with its part.
    const intent = takeFocus();
    if (!svg || (!hadFocus.current && !intent)) return;
    const active = document.activeElement;
    // A detached element (its part unmounted) counts as lost focus.
    const lost = active === null || active === document.body || !active.isConnected;
    if (!intent && !lost && !svg.contains(active)) return;
    const target =
      selectedId !== null && layout.order.includes(selectedId) ? selectedId : layout.order[0];
    if (target) focusPart(target);
  }, [layout, selectedId, takeFocus]);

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
    focusPart(id);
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
      data-contrast-drawing=""
      data-full-window-first=""
      data-area-size={layout.areaSize}
      onKeyDown={onKeyDown}
      onFocus={(event) => {
        hadFocus.current = true;
        const id = (event.target as Element).closest<SVGGElement>("[data-part]")?.dataset.part;
        if (id && id !== current) setCursor(id);
        // The ring shows for the keyboard only (focus-visible), never after a click.
        setRing(focusVisible(event.target as Element));
      }}
      onBlur={(event) => {
        const next = event.relatedTarget as Node | null;
        if (svgRef.current?.contains(next)) return;
        setRing(false);
        // A real blur (a click on the page, Tab away) leaves the chart: a later refresh never pulls
        // the focus back. A part that unmounts fires no blur, so its focus is found lost above.
        hadFocus.current = false;
      }}
      onPointerMove={(event) => setHoverId(partAt(event))}
      onPointerLeave={() => setHoverId(null)}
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
            originKey={originKey}
            hue={hueOf ? hueOf(part) : undefined}
            tip={part.kind === "roll" ? rollTip(part) : null}
            tipSide={
              part.kind === "roll"
                ? tipSideOf(layout, part, rollTip(part).length)
                : { side: "bottom", fixed: false }
            }
            hovered={part.id === hoverId}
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
          token="--text-primary"
        />
      ) : null}
    </svg>
  );
}
